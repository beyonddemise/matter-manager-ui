/**
 * What a plan costs, as Stripe sells it (#493): the Price `GET /billing` lists for each plan it
 * sells (`BillingOffer.offers`, backend #200), and its words for the page.
 *
 * German price rules (PAngV) ask for the amount, the period it pays for and whether VAT is in
 * it, wherever a price is offered. All three come from the Price: the interval is never assumed
 * to be a month, and the tax words follow `taxBehavior`.
 */
import { msg, str } from '@lit/localize'
import { type Plan, readPlan } from '../domain/plan.js'
import { amountText } from './account-state.js'

/** The billing periods a Stripe Price recurs by. */
export type BillingInterval = 'day' | 'week' | 'month' | 'year'

/** Whether VAT is in a Price's amount (`inclusive`), added at Checkout, or not stated. */
export type TaxBehavior = 'inclusive' | 'exclusive' | 'unspecified'

/** A Stripe Price as Checkout sells it (the contract's `BillingPrice`). */
export interface BillingPrice {
  /** Per billing period, in the currency's minor units: `499` is 4.99. */
  readonly amount: number
  /** ISO 4217, lower case, as Stripe writes it. */
  readonly currency: string
  readonly interval: BillingInterval
  /** How many intervals one period lasts: `3` with `month` is a quarter. */
  readonly intervalCount: number
  readonly taxBehavior: TaxBehavior
}

/** The Price of each plan on sale; a plan without one is sold with no amount shown. */
export type PlanPrices = Readonly<Partial<Record<Plan, BillingPrice>>>

const INTERVALS: readonly string[] = ['day', 'week', 'month', 'year']
const TAX_BEHAVIORS: readonly string[] = ['inclusive', 'exclusive', 'unspecified']

/**
 * A `BillingPrice`, or `undefined` for anything that is not one. A price this build would have
 * to guess at is not shown: an amount is only stated when every part of it is known.
 */
export function readBillingPrice(value: unknown): BillingPrice | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { amount, currency, interval, intervalCount, taxBehavior } = value as Record<
    string,
    unknown
  >
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) return undefined
  if (typeof currency !== 'string' || !/^[a-z]{3}$/.test(currency)) return undefined
  if (typeof interval !== 'string' || !INTERVALS.includes(interval)) return undefined
  if (typeof intervalCount !== 'number' || !Number.isSafeInteger(intervalCount)) return undefined
  if (intervalCount < 1) return undefined
  if (typeof taxBehavior !== 'string' || !TAX_BEHAVIORS.includes(taxBehavior)) return undefined
  return {
    amount,
    currency,
    interval: interval as BillingInterval,
    intervalCount,
    taxBehavior: taxBehavior as TaxBehavior,
  }
}

/**
 * The prices of a `BillingOffer.offers` list, by plan. An entry this build cannot read, or for a
 * plan it does not know, is left out: the other plans' prices still stand. Anything but a list
 * (an older server sends none) is no prices at all.
 */
export function readPlanPrices(offers: unknown): PlanPrices {
  if (!Array.isArray(offers)) return {}
  const prices: Partial<Record<Plan, BillingPrice>> = {}
  for (const offer of offers) {
    if (typeof offer !== 'object' || offer === null) continue
    const { plan, price } = offer as Record<string, unknown>
    // `readPlan`, so an older server's `member` is priced as home, as `plans` reads it (#384).
    const known = readPlan(plan)
    const read = readBillingPrice(price)
    if (known !== undefined && read !== undefined) prices[known] = read
  }
  return prices
}

/** One period of a Price in words: "month", "year", or "3 months". */
function periodText(price: Pick<BillingPrice, 'interval' | 'intervalCount'>): string {
  const count = price.intervalCount
  if (count === 1) {
    switch (price.interval) {
      case 'day':
        return msg('day')
      case 'week':
        return msg('week')
      case 'month':
        return msg('month')
      case 'year':
        return msg('year')
    }
  }
  switch (price.interval) {
    case 'day':
      return msg(str`${count} days`)
    case 'week':
      return msg(str`${count} weeks`)
    case 'month':
      return msg(str`${count} months`)
    case 'year':
      return msg(str`${count} years`)
  }
}

/**
 * An amount with the period it pays for, when the Price is known: "$49.00 / year". Without a
 * Price the amount stands alone, since the period is the Price's to say, not this page's.
 *
 * @param amount the amount, already in words (`amountText`)
 */
export function periodicText(
  amount: string,
  price: Pick<BillingPrice, 'interval' | 'intervalCount'> | undefined,
): string {
  if (price === undefined) return amount
  const period = periodText(price)
  return msg(str`${amount} / ${period}`)
}

/**
 * A Price in the reader's language, as an offer must state it: the amount, its period and
 * whether VAT is in it. "$49.00 / year incl. VAT"; German "49,00 $ / Jahr inkl. MwSt.".
 *
 * `unspecified` says nothing about VAT, because nothing is known: Stripe then adds tax unless
 * the account's settings include it in prices, which this page cannot see.
 */
export function priceText(price: BillingPrice, locale?: string): string {
  const periodic = periodicText(amountText(price, locale), price)
  switch (price.taxBehavior) {
    case 'inclusive':
      return msg(str`${periodic} incl. VAT`)
    case 'exclusive':
      return msg(str`${periodic} plus VAT`)
    case 'unspecified':
      return periodic
  }
}
