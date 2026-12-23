import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CachedBillingOffer, LocalCache } from '../../src/data/index.js'
import type { Plan } from '../../src/domain/plan.js'
import {
  type BillingApi,
  billingApi,
  billingReturnOf,
  canCharge,
  isBilling,
  type OfferOutcome,
  paymentDueOf,
  pendingChangeOf,
  resolveBillingOffer,
  returnNoteStands,
} from '../../src/ui/billing.js'
import { forgetTokens, rememberAccessToken } from '../../src/ui/tokens.js'

/** A `fetch` that answers every call with `response`, recording what it was asked. */
function answering(response: Response | Error) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (response instanceof Error) throw response
    return response
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const problem = (status: number, reason?: string) =>
  new Response(
    JSON.stringify({ title: 'x', status, ...(reason === undefined ? {} : { reason }) }),
    {
      status,
      headers: { 'content-type': 'application/problem+json' },
    },
  )

const headersOf = (init: RequestInit | undefined) => (init?.headers ?? {}) as Record<string, string>

beforeEach(() => rememberAccessToken({ accessToken: 'tok', expiresIn: 3600 }))
afterEach(() => forgetTokens())

describe('the billing offer', () => {
  it('reads GET /billing with the bearer token and answers the plans on sale', async () => {
    const { calls, fetchImpl } = answering(json(200, { plans: ['home', 'pro'] }))
    const outcome = await billingApi('/api/', fetchImpl).offer()
    expect(outcome).toEqual({ kind: 'offer', plans: ['home', 'pro'], prices: {} })
    expect(calls[0]?.url).toBe('/api/billing')
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET')
    expect(headersOf(calls[0]?.init)).toMatchObject({ authorization: 'Bearer tok' })
  })

  it('reads a plan an older server still calls `member` as home (#384)', async () => {
    const { fetchImpl } = answering(json(200, { plans: ['member', 'pro'] }))
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({
      kind: 'offer',
      plans: ['home', 'pro'],
      prices: {},
    })
  })

  // #493: backend #200 lists the Price Checkout sells each plan for.
  it('reads each plan’s Price beside the plans', async () => {
    const { fetchImpl } = answering(
      json(200, {
        plans: ['home', 'pro'],
        offers: [
          { plan: 'home', price: HOME_PRICE },
          { plan: 'pro', price: PRO_PRICE },
        ],
      }),
    )
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({
      kind: 'offer',
      plans: ['home', 'pro'],
      prices: { home: HOME_PRICE, pro: PRO_PRICE },
    })
  })

  it('leaves out a Price for a plan that is not on sale, which nothing could buy', async () => {
    const { fetchImpl } = answering(
      json(200, {
        plans: ['pro'],
        offers: [
          { plan: 'home', price: HOME_PRICE },
          { plan: 'pro', price: PRO_PRICE },
        ],
      }),
    )
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({
      kind: 'offer',
      plans: ['pro'],
      prices: { pro: PRO_PRICE },
    })
  })

  it('still sells a plan whose Price it cannot read, with no amount shown', async () => {
    const { fetchImpl } = answering(
      json(200, { plans: ['pro'], offers: [{ plan: 'pro', price: { amount: 'lots' } }] }),
    )
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({
      kind: 'offer',
      plans: ['pro'],
      prices: {},
    })
  })

  it('reads a 404 as nothing for sale: the deployment has no Stripe', async () => {
    const { fetchImpl } = answering(problem(404))
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({ kind: 'none' })
  })

  it('leaves out a plan this build cannot sell, rather than refusing the list', async () => {
    const { fetchImpl } = answering(json(200, { plans: ['free', 'enterprise', 'pro'] }))
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({
      kind: 'offer',
      plans: ['pro'],
      prices: {},
    })
  })

  it.each([
    ['a 401', problem(401)],
    ['a 503', problem(503)],
    ['a network failure', new TypeError('offline')],
    ['a body that is not an offer', json(200, { plans: 'pro' })],
    ['a proxy page', new Response('<html></html>', { status: 200 })],
  ])('answers unknown for %s, so the cached answer stands', async (_, response) => {
    const { fetchImpl } = answering(response)
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({ kind: 'unknown' })
  })

  it('asks nothing without a token', async () => {
    forgetTokens()
    const { calls, fetchImpl } = answering(json(200, { plans: ['pro'] }))
    expect(await billingApi('/api', fetchImpl).offer()).toEqual({ kind: 'unknown' })
    expect(calls).toHaveLength(0)
  })
})

describe('starting a checkout', () => {
  it('names Home by its own name on the wire (#384)', async () => {
    const { calls, fetchImpl } = answering(json(200, { url: 'https://checkout.stripe.com/x' }))
    await billingApi('/api', fetchImpl).checkout('home')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ plan: 'home' })
  })

  it('POSTs the plan as JSON and answers the Stripe page to go to', async () => {
    const url = 'https://checkout.stripe.com/c/pay/cs_test_1'
    const { calls, fetchImpl } = answering(json(200, { url }))
    const outcome = await billingApi('/api', fetchImpl).checkout('pro')
    expect(outcome).toEqual({ kind: 'redirect', url })
    expect(calls[0]?.url).toBe('/api/billing/checkout')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ plan: 'pro' })
    expect(headersOf(calls[0]?.init)).toMatchObject({
      authorization: 'Bearer tok',
      'content-type': 'application/json',
    })
  })

  it.each([
    [401, 'signed-out'],
    [409, 'already-subscribed'],
    [429, 'rate-limited'],
    [404, 'not-offered'],
    [400, 'not-offered'],
    [503, 'unavailable'],
    [500, 'unavailable'],
  ])('reads a %i as %s', async (status, kind) => {
    const { fetchImpl } = answering(problem(status))
    expect(await billingApi('/api', fetchImpl).checkout('home')).toEqual({ kind })
  })

  it.each([
    ['complimentary', 'complimentary'],
    ['already-subscribed', 'already-subscribed'],
    ['a reason this build does not know', 'already-subscribed'],
  ])('reads a 409 with the reason %s by that reason (#431)', async (reason, kind) => {
    const { fetchImpl } = answering(problem(409, reason))
    expect(await billingApi('/api', fetchImpl).checkout('pro')).toEqual({ kind })
  })

  it('reads a 409 whose body is not JSON as the route’s own conflict', async () => {
    const { fetchImpl } = answering(new Response('<html>', { status: 409 }))
    expect(await billingApi('/api', fetchImpl).checkout('pro')).toEqual({
      kind: 'already-subscribed',
    })
  })

  it.each([
    ['not https', { url: 'http://checkout.stripe.com/x' }],
    ['a script URL', { url: 'javascript:alert(1)' }],
    ['not a URL', { url: 'nowhere' }],
    ['no URL', {}],
  ])('refuses a session URL that is %s', async (_, body) => {
    const { fetchImpl } = answering(json(200, body))
    expect(await billingApi('/api', fetchImpl).checkout('pro')).toEqual({ kind: 'unavailable' })
  })

  it('answers unavailable for a network failure', async () => {
    const { fetchImpl } = answering(new TypeError('offline'))
    expect(await billingApi('/api', fetchImpl).checkout('pro')).toEqual({ kind: 'unavailable' })
  })

  it('answers signed-out without a token, asking nothing', async () => {
    forgetTokens()
    const { calls, fetchImpl } = answering(json(200, { url: 'https://x.example/' }))
    expect(await billingApi('/api', fetchImpl).checkout('pro')).toEqual({ kind: 'signed-out' })
    expect(calls).toHaveLength(0)
  })
})

describe('opening the portal', () => {
  it('POSTs with no body and answers the portal page', async () => {
    const url = 'https://billing.stripe.com/p/session/test_1'
    const { calls, fetchImpl } = answering(json(200, { url }))
    expect(await billingApi('/api', fetchImpl).portal()).toEqual({ kind: 'redirect', url })
    expect(calls[0]?.url).toBe('/api/billing/portal')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(calls[0]?.init?.body).toBeUndefined()
    expect(headersOf(calls[0]?.init)['content-type']).toBeUndefined()
  })

  it('reads its 409 as no billing account, not as already subscribed', async () => {
    const { fetchImpl } = answering(problem(409))
    expect(await billingApi('/api', fetchImpl).portal()).toEqual({ kind: 'no-billing-account' })
  })
})

describe('changing the plan (#433)', () => {
  it('POSTs the plan to /billing/change and answers the Portal flow to go to', async () => {
    const url = 'https://billing.stripe.com/p/session/flow_1'
    const { calls, fetchImpl } = answering(json(200, { url }))
    expect(await billingApi('/api', fetchImpl).change('pro')).toEqual({ kind: 'redirect', url })
    expect(calls[0]?.url).toBe('/api/billing/change')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ plan: 'pro' })
    expect(headersOf(calls[0]?.init)).toMatchObject({
      authorization: 'Bearer tok',
      'content-type': 'application/json',
    })
  })

  it('cancels by changing to free', async () => {
    const { calls, fetchImpl } = answering(json(200, { url: 'https://billing.stripe.com/x' }))
    await billingApi('/api', fetchImpl).change('free')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ plan: 'free' })
  })

  it.each([
    ['complimentary', 'complimentary'],
    ['no-billing-account', 'no-billing-account'],
    ['change-pending', 'change-pending'],
    ['same-plan', 'same-plan'],
    ['a reason this build does not know', 'unavailable'],
  ])('reads a 409 with the reason %s as %s', async (reason, kind) => {
    const { fetchImpl } = answering(problem(409, reason))
    expect(await billingApi('/api', fetchImpl).change('home')).toEqual({ kind })
  })

  it.each([
    [400, 'not-billable'],
    [401, 'signed-out'],
    [404, 'not-offered'],
    [429, 'rate-limited'],
    [503, 'unavailable'],
    [500, 'unavailable'],
  ])('reads a %i as %s', async (status, kind) => {
    const { fetchImpl } = answering(problem(status, 'not-a-billable-plan'))
    expect(await billingApi('/api', fetchImpl).change('home')).toEqual({ kind })
  })

  it('refuses a flow URL that is not https', async () => {
    const { fetchImpl } = answering(json(200, { url: 'javascript:alert(1)' }))
    expect(await billingApi('/api', fetchImpl).change('home')).toEqual({ kind: 'unavailable' })
  })

  it('answers signed-out without a token, asking nothing', async () => {
    forgetTokens()
    const { calls, fetchImpl } = answering(json(200, { url: 'https://x.example/' }))
    expect(await billingApi('/api', fetchImpl).change('home')).toEqual({ kind: 'signed-out' })
    expect(calls).toHaveLength(0)
  })
})

describe('keeping the plan (#433)', () => {
  it('POSTs to /billing/undo with no body, and reads a 204 as done', async () => {
    const { calls, fetchImpl } = answering(new Response(null, { status: 204 }))
    expect(await billingApi('/api', fetchImpl).undo()).toEqual({ kind: 'done' })
    expect(calls[0]?.url).toBe('/api/billing/undo')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(calls[0]?.init?.body).toBeUndefined()
    expect(headersOf(calls[0]?.init)['content-type']).toBeUndefined()
    expect(headersOf(calls[0]?.init)).toMatchObject({ authorization: 'Bearer tok' })
  })

  it.each([
    ['complimentary', 'complimentary'],
    ['no-billing-account', 'no-billing-account'],
    ['a reason this build does not know', 'unavailable'],
  ])('reads a 409 with the reason %s as %s', async (reason, kind) => {
    const { fetchImpl } = answering(problem(409, reason))
    expect(await billingApi('/api', fetchImpl).undo()).toEqual({ kind })
  })

  it.each([
    [401, 'signed-out'],
    [404, 'not-offered'],
    [429, 'rate-limited'],
    [503, 'unavailable'],
  ])('reads a %i as %s', async (status, kind) => {
    const { fetchImpl } = answering(problem(status))
    expect(await billingApi('/api', fetchImpl).undo()).toEqual({ kind })
  })

  it('answers unavailable for a network failure', async () => {
    const { fetchImpl } = answering(new TypeError('offline'))
    expect(await billingApi('/api', fetchImpl).undo()).toEqual({ kind: 'unavailable' })
  })

  it('answers signed-out without a token, asking nothing', async () => {
    forgetTokens()
    const { calls, fetchImpl } = answering(new Response(null, { status: 204 }))
    expect(await billingApi('/api', fetchImpl).undo()).toEqual({ kind: 'signed-out' })
    expect(calls).toHaveLength(0)
  })
})

describe('the return from a Stripe page (#433)', () => {
  it.each([
    ['checkout=success', { flow: 'checkout', how: 'success' }],
    ['checkout=cancel', { flow: 'checkout', how: 'cancel' }],
    ['change=success', { flow: 'change', how: 'success' }],
    ['change=cancel', { flow: 'change', how: 'cancel' }],
    ['change=success&tab=1', { flow: 'change', how: 'success' }],
    // #491: the Portal home's own way back (backend #201).
    ['portal=return', { flow: 'portal', how: 'return' }],
  ])('reads %s', (query, expected) => {
    expect(billingReturnOf(new URLSearchParams(query))).toEqual(expected)
  })

  // `unconfirmed` is the shell's own verdict after the rereads (#492): a URL cannot claim it.
  it.each([
    '',
    'change=maybe',
    'checkout=',
    'tab=1',
    'checkout=unconfirmed',
    'portal=success',
    'portal=',
  ])('reads nothing from "%s"', (query) => {
    expect(billingReturnOf(new URLSearchParams(query))).toBeUndefined()
  })
})

describe('the subscription on the profile', () => {
  it('accepts what the contract describes', () => {
    expect(isBilling({ status: 'active', cancelAtPeriodEnd: false })).toBe(true)
    expect(
      isBilling({
        status: 'past_due',
        currentPeriodEnd: '2026-12-01T00:00:00Z',
        cancelAtPeriodEnd: true,
      }),
    ).toBe(true)
  })

  it.each([
    ['no status', { cancelAtPeriodEnd: false }],
    ['an unknown status', { status: 'lapsed', cancelAtPeriodEnd: false }],
    ['no cancellation flag', { status: 'active' }],
    [
      'a date that is not a string',
      { status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: 1 },
    ],
    ['null', null],
  ])('refuses %s', (_, value) => {
    expect(isBilling(value)).toBe(false)
  })

  it('says which subscriptions can still charge, as the backend refuses a second checkout', () => {
    for (const status of [
      'active',
      'trialing',
      'past_due',
      'unpaid',
      'incomplete',
      'paused',
    ] as const)
      expect(canCharge({ status, cancelAtPeriodEnd: false })).toBe(true)
    for (const status of ['canceled', 'incomplete_expired'] as const)
      expect(canCharge({ status, cancelAtPeriodEnd: false })).toBe(false)
    expect(canCharge(undefined)).toBe(false)
  })
})

/** The slice of {@link LocalCache} the offer uses, over a variable. */
function fakeCache(initial?: CachedBillingOffer, broken?: 'read' | 'write') {
  let stored = initial
  const writes: CachedBillingOffer[] = []
  const cache = {
    async readBillingOffer() {
      if (broken === 'read') throw new Error('unreadable')
      return stored
    },
    async writeBillingOffer(next: CachedBillingOffer) {
      if (broken === 'write') throw new Error('refused')
      writes.push(next)
      stored = next
    },
  } as unknown as LocalCache
  return { cache, writes }
}

const api = (outcome: OfferOutcome): BillingApi => ({
  offer: async () => outcome,
  checkout: async () => ({ kind: 'unavailable' }),
  portal: async () => ({ kind: 'unavailable' }),
  change: async () => ({ kind: 'unavailable' }),
  undo: async () => ({ kind: 'unavailable' }),
})

const NOW = () => '2026-11-24T10:00:00.000Z'

/** Prices as the contract sends them: USD, VAT included (#214). */
const HOME_PRICE = {
  amount: 4900,
  currency: 'usd',
  interval: 'year',
  intervalCount: 1,
  taxBehavior: 'inclusive',
} as const
const PRO_PRICE = { ...HOME_PRICE, amount: 9900 } as const

/** An offer of `plans` with no prices, as an older server or cache gives it. */
const offered = (plans: readonly Plan[]) => ({ plans, prices: {} })

describe('resolveBillingOffer', () => {
  it('answers the cache first, then the server when it differs, and caches the server', async () => {
    const { cache, writes } = fakeCache({ plans: ['pro'], fetchedAt: 'then' })
    const heard: unknown[] = []
    await resolveBillingOffer(
      api({ kind: 'offer', plans: ['home', 'pro'], prices: {} }),
      cache,
      (p) => heard.push(p),
      NOW,
    )
    expect(heard).toEqual([offered(['pro']), offered(['home', 'pro'])])
    expect(writes).toEqual([{ plans: ['home', 'pro'], offers: [], fetchedAt: NOW() }])
  })

  it('caches the prices in the contract’s shape, and answers them from the cache', async () => {
    const first = fakeCache()
    await resolveBillingOffer(
      api({ kind: 'offer', plans: ['home', 'pro'], prices: { home: HOME_PRICE, pro: PRO_PRICE } }),
      first.cache,
      () => {},
      NOW,
    )
    expect(first.writes).toEqual([
      {
        plans: ['home', 'pro'],
        offers: [
          { plan: 'home', price: HOME_PRICE },
          { plan: 'pro', price: PRO_PRICE },
        ],
        fetchedAt: NOW(),
      },
    ])
    const heard: unknown[] = []
    await resolveBillingOffer(api({ kind: 'unknown' }), fakeCache(first.writes[0]).cache, (o) =>
      heard.push(o),
    )
    expect(heard).toEqual([
      { plans: ['home', 'pro'], prices: { home: HOME_PRICE, pro: PRO_PRICE } },
    ])
  })

  it('answers again when only a price changed, so the old amount is not left showing', async () => {
    const { cache } = fakeCache({
      plans: ['pro'],
      offers: [{ plan: 'pro', price: PRO_PRICE }],
      fetchedAt: 'then',
    })
    const raised = { ...PRO_PRICE, amount: 12900 }
    const heard: unknown[] = []
    await resolveBillingOffer(
      api({ kind: 'offer', plans: ['pro'], prices: { pro: raised } }),
      cache,
      (o) => heard.push(o),
    )
    expect(heard).toEqual([
      { plans: ['pro'], prices: { pro: PRO_PRICE } },
      { plans: ['pro'], prices: { pro: raised } },
    ])
  })

  it('does not repeat an answer the cache already gave', async () => {
    const { cache } = fakeCache({ plans: ['pro'], fetchedAt: 'then' })
    const heard: unknown[] = []
    await resolveBillingOffer(api({ kind: 'offer', plans: ['pro'], prices: {} }), cache, (p) =>
      heard.push(p),
    )
    expect(heard).toEqual([offered(['pro'])])
  })

  it('caches a 404 as nothing for sale, so a deployment that drops Stripe stops offering it', async () => {
    const { cache, writes } = fakeCache({ plans: ['pro'], fetchedAt: 'then' })
    const heard: unknown[] = []
    await resolveBillingOffer(api({ kind: 'none' }), cache, (p) => heard.push(p), NOW)
    expect(heard).toEqual([offered(['pro']), offered([])])
    expect(writes).toEqual([{ plans: [], offers: [], fetchedAt: NOW() }])
  })

  it('keeps the cached answer when the server cannot say', async () => {
    const { cache, writes } = fakeCache({ plans: ['pro'], fetchedAt: 'then' })
    const heard: unknown[] = []
    await resolveBillingOffer(api({ kind: 'unknown' }), cache, (p) => heard.push(p))
    expect(heard).toEqual([offered(['pro'])])
    expect(writes).toEqual([])
  })

  it('ignores a cached document another build wrote in another shape', async () => {
    const { cache } = fakeCache({ plans: 'pro', fetchedAt: 'then' })
    const heard: unknown[] = []
    await resolveBillingOffer(api({ kind: 'unknown' }), cache, (p) => heard.push(p))
    expect(heard).toEqual([])
  })

  it('never throws on a cache that cannot be read or written', async () => {
    const heard: unknown[] = []
    await resolveBillingOffer(
      api({ kind: 'offer', plans: ['pro'], prices: {} }),
      fakeCache(undefined, 'read').cache,
      (p) => heard.push(p),
    )
    await resolveBillingOffer(
      api({ kind: 'offer', plans: ['pro'], prices: {} }),
      fakeCache(undefined, 'write').cache,
      (p) => heard.push(p),
    )
    expect(heard).toEqual([offered(['pro']), offered(['pro'])])
  })
})

describe('a plan change ahead (#397)', () => {
  const billing = (pendingChange: unknown) => ({
    status: 'active' as const,
    cancelAtPeriodEnd: true,
    currentPeriodEnd: '2027-01-15T12:00:00Z',
    pendingChange,
  })

  it('reads the plan and the instant, as seconds since the epoch', () => {
    expect(pendingChangeOf(billing({ plan: 'free', at: '2027-01-15T12:00:00Z' }))).toEqual({
      plan: 'free',
      at: Date.parse('2027-01-15T12:00:00Z') / 1000,
    })
  })

  it('reads the retired tier name as the plan it now is', () => {
    expect(pendingChangeOf(billing({ plan: 'member', at: '2027-01-15T12:00:00Z' }))?.plan).toBe(
      'home',
    )
  })

  it.each([
    ['absent', undefined],
    ['null', null],
    ['an unknown plan', { plan: 'gold', at: '2027-01-15T12:00:00Z' }],
    ['no instant', { plan: 'free' }],
    ['an instant that is not one', { plan: 'free', at: 'next tuesday' }],
    ['not an object', 'free'],
  ])('is nothing when %s', (_label, value) => {
    expect(pendingChangeOf(billing(value))).toBeUndefined()
    // The rest of the subscription is still a subscription.
    expect(isBilling(billing(value))).toBe(true)
  })

  it('is nothing without a subscription', () => {
    expect(pendingChangeOf(undefined)).toBeUndefined()
  })
})

describe('a payment that did not go through (#429)', () => {
  const billing = (status: 'active' | 'past_due' | 'unpaid' | 'canceled') => ({
    status,
    cancelAtPeriodEnd: false,
  })

  it('is due while Stripe retries and the plan still holds', () => {
    expect(paymentDueOf(billing('past_due'))).toBe(true)
  })

  it('is not due once paid, lapsed, cancelled, or with no subscription', () => {
    expect(paymentDueOf(billing('active'))).toBe(false)
    expect(paymentDueOf(billing('unpaid'))).toBe(false)
    expect(paymentDueOf(billing('canceled'))).toBe(false)
    expect(paymentDueOf(undefined)).toBe(false)
  })
})

describe('whether a return note still stands (#492)', () => {
  const unconfirmed = { flow: 'checkout', how: 'unconfirmed' } as const
  it.each([
    ['no billing yet', undefined, true],
    ['an incomplete payment, which charges but grants nothing', 'incomplete', true],
    ['a paused subscription', 'paused', true],
    ['an ended one', 'canceled', true],
    ['an active subscription, so the plan is there', 'active', false],
    ['a trial, which grants the plan', 'trialing', false],
    ['past due, which still grants it', 'past_due', false],
  ] as const)('the unconfirmed warning with %s: %s', (_, status, stands) => {
    const billing = status === undefined ? undefined : { status, cancelAtPeriodEnd: false }
    expect(returnNoteStands(unconfirmed, billing)).toBe(stands)
  })

  it('keeps every other note, whatever the billing says', () => {
    const active = { status: 'active', cancelAtPeriodEnd: false } as const
    expect(returnNoteStands({ flow: 'checkout', how: 'success' }, active)).toBe(true)
    expect(returnNoteStands({ flow: 'change', how: 'cancel' }, active)).toBe(true)
  })
})
