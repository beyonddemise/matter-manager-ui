import { describe, expect, it } from 'vitest'
import {
  type BillingPrice,
  periodicText,
  priceText,
  readBillingPrice,
  readPlanPrices,
} from '../../src/ui/billing-price.js'

/** A Price as the contract sends it: EUR monthly, VAT included. */
const MONTHLY: BillingPrice = {
  amount: 499,
  currency: 'eur',
  interval: 'month',
  intervalCount: 1,
  taxBehavior: 'inclusive',
}
const YEARLY: BillingPrice = { ...MONTHLY, amount: 4900, interval: 'year' }

describe('priceText (#493)', () => {
  it.each<[string, BillingPrice, string]>([
    ['EUR monthly', MONTHLY, '€4.99 / month incl. VAT'],
    ['EUR yearly', YEARLY, '€49.00 / year incl. VAT'],
    [
      'USD yearly, as the deployment sells it',
      { ...YEARLY, currency: 'usd' },
      '$49.00 / year incl. VAT',
    ],
    ['a quarter', { ...MONTHLY, intervalCount: 3 }, '€4.99 / 3 months incl. VAT'],
    [
      'every two weeks',
      { ...MONTHLY, interval: 'week', intervalCount: 2 },
      '€4.99 / 2 weeks incl. VAT',
    ],
    ['VAT added at Checkout', { ...MONTHLY, taxBehavior: 'exclusive' }, '€4.99 / month plus VAT'],
    [
      'a price that says nothing of VAT',
      { ...MONTHLY, taxBehavior: 'unspecified' },
      '€4.99 / month',
    ],
    [
      'forints, which Stripe sends ×100',
      { ...MONTHLY, amount: 150000, currency: 'huf' },
      // `Intl` puts a no-break space between code and amount.
      'HUF\u00a01,500 / month incl. VAT',
    ],
  ])('writes %s', (_label, price, expected) => {
    expect(priceText(price, 'en')).toBe(expected)
  })
})

describe('periodicText', () => {
  it('puts the Price’s period after an amount', () => {
    expect(periodicText('€9.00', YEARLY)).toBe('€9.00 / year')
  })

  it('leaves the amount alone without a Price: the period is not this page’s to guess', () => {
    expect(periodicText('€9.00', undefined)).toBe('€9.00')
  })
})

describe('readBillingPrice', () => {
  it('reads a Price as the contract sends it', () => {
    expect(readBillingPrice({ ...MONTHLY })).toEqual(MONTHLY)
  })

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['a negative amount', { ...MONTHLY, amount: -1 }],
    ['a fractional amount', { ...MONTHLY, amount: 4.99 }],
    ['an amount as text', { ...MONTHLY, amount: '499' }],
    ['an upper-case currency', { ...MONTHLY, currency: 'EUR' }],
    ['an interval this build does not know', { ...MONTHLY, interval: 'fortnight' }],
    ['no interval count', { ...MONTHLY, intervalCount: 0 }],
    ['a tax behaviour this build does not know', { ...MONTHLY, taxBehavior: 'maybe' }],
  ])('refuses %s', (_label, value) => {
    expect(readBillingPrice(value)).toBeUndefined()
  })
})

describe('readPlanPrices', () => {
  it('keys each Price by its plan', () => {
    expect(
      readPlanPrices([
        { plan: 'home', price: MONTHLY },
        { plan: 'pro', price: YEARLY },
      ]),
    ).toEqual({ home: MONTHLY, pro: YEARLY })
  })

  it('reads an older server’s member as home, as the plans list does (#384)', () => {
    expect(readPlanPrices([{ plan: 'member', price: MONTHLY }])).toEqual({ home: MONTHLY })
  })

  it('leaves out an entry it cannot read, and keeps the others', () => {
    expect(
      readPlanPrices([
        { plan: 'home', price: { ...MONTHLY, interval: 'fortnight' } },
        { plan: 'enterprise', price: MONTHLY },
        null,
        { plan: 'pro', price: YEARLY },
      ]),
    ).toEqual({ pro: YEARLY })
  })

  it('reads no prices from an older server that sends none', () => {
    expect(readPlanPrices(undefined)).toEqual({})
  })
})
