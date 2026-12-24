import type { BrowserContext } from '@playwright/test'
import { ACCOUNT, expect, json, problem, test } from './fixtures'

/**
 * Subscribing through Stripe (#263): the account page asks `/billing` what is for sale, Subscribe
 * starts a Checkout, and the browser leaves for the page the API answers — a top-level
 * navigation, which the built site's CSP must allow without naming Stripe. Then the return:
 * `#/account?checkout=success`, said once and taken off the URL.
 *
 * No backend runs here, so the API is answered by routes: the suite's signed-in free account
 * (`fixtures.ts`), plus an offer and a Checkout URL on a host that is itself routed, so the
 * journey never reaches the internet.
 */

const CHECKOUT = 'https://checkout.stripe.test/c/pay/cs_test_e2e'

/** Answers the API for a signed-in free account on a deployment that sells Home and Pro. */
async function signedInSelling(context: BrowserContext, checkouts: string[]): Promise<void> {
  // The suite's signed-in session (`fixtures.ts`) answers the rest of the API.
  await context.route('**/api/billing', (route) => route.fulfill(json({ plans: ['home', 'pro'] })))
  await context.route('**/api/billing/checkout', (route) => {
    checkouts.push(route.request().postData() ?? '')
    return route.fulfill(json({ url: CHECKOUT }))
  })
  await context.route('https://checkout.stripe.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Stripe Checkout</title><h1>Checkout</h1>',
    }),
  )
}

test('a free account subscribes to Pro through Stripe Checkout, and comes back', async ({
  page,
  context,
}) => {
  const checkouts: string[] = []
  await signedInSelling(context, checkouts)

  await page.goto('/#/account')
  // Upgrade leads here rather than to the waitlist once the deployment sells something.
  await expect(page.locator('[data-upgrade]')).toHaveAttribute('href', '#/account')
  const subscribe = page.locator('account-view [data-subscribe="pro"]')
  await expect(subscribe).toBeEnabled()
  await subscribe.click()

  await page.waitForURL(CHECKOUT)
  await expect(page.locator('h1')).toHaveText('Checkout')
  expect(checkouts.map((body) => JSON.parse(body))).toEqual([{ plan: 'pro' }])

  // Stripe sends the browser back to the backend's STRIPE_RETURN_URL with the query appended.
  await page.goto('/#/account?checkout=success')
  await expect(page.locator('account-view [data-checkout-return]')).toContainText('Thank you')
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/account')
})

/** A noon-UTC instant: the same calendar day in every zone from UTC-11 to UTC+11. */
const NOON = '2027-01-14T12:00:00Z'

const FREE = { plan: 'free', account: { state: 'free', plan: 'free' } }

/** What the webhook leaves behind a paid Checkout for Pro. */
const PRO = {
  plan: 'pro',
  billing: { status: 'active', currentPeriodEnd: NOON, cancelAtPeriodEnd: false },
  account: {
    state: 'renewing',
    plan: 'pro',
    nextPayment: { amount: 1900, currency: 'eur', at: NOON },
    periodEnd: NOON,
  },
}

/** A Home subscription whose last payment failed: still retried (`past_due`) or given up (`unpaid`). */
const failing = (status: 'past_due' | 'unpaid') => ({
  plan: 'home',
  billing: { status, currentPeriodEnd: NOON, cancelAtPeriodEnd: false },
  account: { state: 'renewing', plan: 'home', periodEnd: NOON },
})

/** Answers `/profile` with `profile()`, read on each request, so a test can move the account. */
async function profileOf(context: BrowserContext, profile: () => object): Promise<void> {
  await context.route('**/api/profile', (route) =>
    route.fulfill(
      json({ ...ACCOUNT, displayName: 'Ada', locale: 'en', projectLimit: 3, ...profile() }),
    ),
  )
}

test('leaving Checkout without paying says nothing was charged, and tidies the URL', async ({
  page,
  context,
}) => {
  await signedInSelling(context, [])
  await profileOf(context, () => FREE)

  await page.goto('/#/account?checkout=cancel')
  await expect(page.locator('account-view [data-checkout-return]')).toHaveText(
    'Checkout was cancelled. Nothing was charged.',
  )
  // The quiet line, not the success callout: nothing happened.
  await expect(page.locator('account-view wa-callout[data-checkout-return]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/account')
  await expect(page.locator('account-view [data-account-headline]')).toHaveText('Free plan')
})

test('after a paid Checkout the reread shows the new plan', async ({ page, context }) => {
  const checkouts: string[] = []
  await signedInSelling(context, checkouts)
  // Stripe's webhook has not arrived when the browser is back: every read finds Free until the
  // test confirms the payment, once the page's own loading reads are done.
  let confirmed = false
  await profileOf(context, () => (confirmed ? PRO : FREE))

  await page.goto('/#/account')
  await expect(page.locator('account-view [data-account-headline]')).toHaveText('Free plan')
  await page.locator('account-view [data-subscribe="pro"]').click()
  await page.waitForURL(CHECKOUT)

  await page.goto('/#/account?checkout=success')
  await expect(page.locator('account-view [data-checkout-return]')).toContainText('Thank you')
  await expect(page.locator('account-view [data-account-headline]')).toHaveText('Free plan')
  // Startup's and the plan matrix's reads are over; the shell's next reread is 3 s after the
  // return, so only it can find the payment now.
  await page.waitForLoadState('networkidle')
  confirmed = true
  await expect(page.locator('account-view [data-account-headline]')).toHaveText('Pro')
  await expect(page.locator('account-view [data-account-payment]')).toHaveText(
    'Next payment €19.00 on Jan 14, 2027',
  )
})

for (const refusal of [
  {
    status: 409,
    words: 'You already have a subscription. The page now shows how to change it.',
  },
  { status: 429, words: 'Too many attempts. Please wait a minute and try again.' },
  { status: 503, words: 'Billing could not be reached. Please try again.' },
]) {
  test(`a Checkout refused with ${refusal.status} says why, and stays on the page`, async ({
    page,
    context,
  }) => {
    await signedInSelling(context, [])
    await profileOf(context, () => FREE)
    // Laid after the suite's Checkout route, so it answers first.
    await context.route('**/api/billing/checkout', (route) =>
      route.fulfill(problem(refusal.status, 'Refused')),
    )

    await page.goto('/#/account')
    await page.locator('account-view [data-subscribe="pro"]').click()
    await expect(page.locator('account-view [data-billing-problem]')).toHaveText(refusal.words)
    expect(new URL(page.url()).hash).toBe('#/account')
  })
}

test('a payment Stripe still retries warns on the account and the projects page', async ({
  page,
  context,
}) => {
  await signedInSelling(context, [])
  await profileOf(context, () => failing('past_due'))

  await page.goto('/#/account')
  await expect(page.locator('account-view [data-billing-payment]')).toContainText(
    'Your last payment did not go through. If it stays unpaid, your plan ends',
  )
  await page.goto('/#/')
  await expect(page.locator('projects-view [data-payment-due]')).toBeVisible()
})

test('a payment Stripe gave up on warns on the account page, not as due', async ({
  page,
  context,
}) => {
  await signedInSelling(context, [])
  await profileOf(context, () => failing('unpaid'))

  await page.goto('/#/account')
  const warning = page.locator('account-view [data-billing-payment]')
  await expect(warning).toContainText('Your last payment did not go through.')
  // The plan has already lapsed, so the page promises no end that has passed.
  await expect(warning).not.toContainText('If it stays unpaid')
  await page.goto('/#/')
  await expect(page.locator('projects-view h1')).toBeVisible()
  await expect(page.locator('projects-view [data-payment-due]')).toHaveCount(0)
})
