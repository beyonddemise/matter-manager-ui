/**
 * The account's state, as the profile's `account` reports it (#432, backend #118, design #431):
 * which of four states the account is in, what it pays next and when, and what is scheduled.
 *
 * **The backend computes the state; this client never infers it** from `plan` and `billing`, as
 * the contract asks. When `account` is absent (a backend older than #118) or unreadable, every
 * reader here answers "nothing known" and the pages behave exactly as they did before it.
 *
 * Amounts and days are formatted here, so the account page and its tests agree on one way:
 * amounts scaled by Stripe's minor units and shown by `Intl.NumberFormat`, and the days an
 * operator picks (`freeUntil`, `complimentary.endsAt`) as the UTC day they mean.
 *
 * @module
 */

import { isPlan, type Plan } from '../domain/plan.js'
import { type Billing, type PendingChange, pendingChangeOf } from './billing.js'
import { getLocale } from './i18n/localization.js'

/** The four states the contract's `Account.state` enumerates. */
export type AccountStateName = 'free' | 'renewing' | 'changing' | 'complimentary'

/** What Stripe will charge next and when (`NextPayment`). */
export interface NextPayment {
  /** The total including tax, in the currency's minor units: `900` is €9.00. */
  readonly amount: number
  /** Stripe's lowercase ISO 4217 code, e.g. `eur`. */
  readonly currency: string
  /** When Stripe will attempt the payment, ISO-8601. */
  readonly at: string
}

/** Why a `changing` account changes: a cancellation, a downgrade, or a complimentary plan's end. */
export type AccountChangeKind = 'cancel' | 'downgrade' | 'comp-end'

/** The change a `changing` account is waiting for (`AccountChange`). */
export interface AccountChange {
  /** The plan from {@link at} on. */
  readonly plan: Plan
  /** When it takes effect, ISO-8601. */
  readonly at: string
  readonly kind: AccountChangeKind
}

/** A complimentary plan's scheduled end (`AccountComplimentary`). */
export interface AccountComplimentary {
  /** The UTC day it ends on, `YYYY-MM-DD`. */
  readonly endsAt: string
  /** The plan from then on: never a higher one, so `free` or `home`. */
  readonly endsTo: Plan
}

/** The profile's `account`: the state, the plan in force, and whatever applies to the state. */
export interface Account {
  readonly state: AccountStateName
  /** The plan in force now; equal to the profile's `plan`. */
  readonly plan: Plan
  readonly nextPayment?: NextPayment
  readonly change?: AccountChange
  /** When the subscription's current period ends, ISO-8601. */
  readonly periodEnd?: string
  /** The UTC day an operator's free extension ends on, `YYYY-MM-DD`. */
  readonly freeUntil?: string
  readonly complimentary?: AccountComplimentary
}

const STATES: readonly string[] = ['free', 'renewing', 'changing', 'complimentary']
const KINDS: readonly string[] = ['cancel', 'downgrade', 'comp-end']

/** A calendar day as the contract's `format: date` writes it. */
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** An ISO 4217 code as Stripe writes it; upper case is read too, it costs nothing. */
const CURRENCY = /^[a-z]{3}$/i

const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value))

const isDay = (value: unknown): value is string =>
  typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(value))

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** Whether an optional field is absent or passes `check`. */
const optional = (value: unknown, check: (value: unknown) => boolean): boolean =>
  value === undefined || check(value)

function isNextPayment(value: unknown): boolean {
  return (
    isObject(value) &&
    Number.isSafeInteger(value.amount) &&
    typeof value.currency === 'string' &&
    CURRENCY.test(value.currency) &&
    isInstant(value.at)
  )
}

function isChange(value: unknown): boolean {
  return (
    isObject(value) &&
    isPlan(value.plan) &&
    isInstant(value.at) &&
    typeof value.kind === 'string' &&
    KINDS.includes(value.kind)
  )
}

function isComplimentaryEnd(value: unknown): boolean {
  if (!isObject(value) || !isDay(value.endsAt)) return false
  // The contract allows only a lower plan after a complimentary one: Free, or Home from Pro.
  return value.endsTo === 'free' || value.endsTo === 'home'
}

/**
 * Whether a value is an {@link Account}. Checked by shape at the trust boundary, like
 * `isBilling`, and whole: a value with any field this build cannot read is no account at all,
 * so the page falls back to what it showed before #118 rather than announcing a half-read state.
 *
 * Plans are the contract's names only: the retired `member` (#384) predates `account`, so no
 * server that sends one sends it.
 */
export function isAccount(value: unknown): value is Account {
  if (!isObject(value)) return false
  return (
    typeof value.state === 'string' &&
    STATES.includes(value.state) &&
    isPlan(value.plan) &&
    optional(value.nextPayment, isNextPayment) &&
    optional(value.change, isChange) &&
    optional(value.periodEnd, isInstant) &&
    optional(value.freeUntil, isDay) &&
    optional(value.complimentary, isComplimentaryEnd)
  )
}

/**
 * The plan change ahead, for the account page's warning and the projects page's notice (ADR
 * 0025). From the account when the backend sends one: its `change` while `changing`, whatever its
 * kind, so a complimentary plan's end is announced like a paid downgrade. From the
 * subscription's `pendingChange` (#397) only when there is no account, so an older backend keeps
 * today's notice; with an account, the subscription is never read for it.
 */
export function planChangeOf(
  account: Account | undefined,
  billing: Billing | undefined,
): PendingChange | undefined {
  if (account === undefined) return pendingChangeOf(billing)
  const change = account.state === 'changing' ? account.change : undefined
  if (change === undefined) return undefined
  const at = Math.floor(Date.parse(change.at) / 1000)
  return change.kind === 'comp-end'
    ? { plan: change.plan, at, utcDay: true }
    : { plan: change.plan, at }
}

/**
 * Whether the account pays nothing because an operator granted its plan: `complimentary`, or a
 * complimentary plan whose end is scheduled (`comp-end`), which is still complimentary until
 * then. Such an account has no payment actions (#431): Checkout would answer 409.
 */
export function isComplimentary(account: Account | undefined): boolean {
  return (
    account?.state === 'complimentary' ||
    (account?.state === 'changing' && account.change?.kind === 'comp-end')
  )
}

/**
 * Stripe's zero-decimal currencies: the amount is in whole units (`900` JPY is ¥900).
 *
 * why Stripe's lists and not `Intl`'s fraction digits: `Intl` says how a currency is *displayed*,
 * and ECMA-402 leaves that to the browser. Stripe says how its amounts are *scaled*, and the two
 * differ: HUF, ISK and UGX show no decimals, but Stripe sends them ×100 (5 ISK is `500`), so
 * they are absent here (#493). From https://docs.stripe.com/currencies, as the admin console
 * keeps them (`matter-manager-admin`, `src/ui/format.ts`): two repositories, no shared package.
 */
const STRIPE_ZERO_DECIMAL: ReadonlySet<string> = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
])

/** Stripe's three-decimal currencies; the last digit is always 0 in charges. */
const STRIPE_THREE_DECIMAL: ReadonlySet<string> = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND'])

/** The power of ten a Stripe amount in `code` is scaled by: two unless Stripe lists it. */
function stripeExponent(code: string): number {
  if (STRIPE_ZERO_DECIMAL.has(code)) return 0
  return STRIPE_THREE_DECIMAL.has(code) ? 3 : 2
}

/**
 * An amount in the reader's language: `900 eur` is "€9.00" in English, "9,00 €" in German.
 *
 * The scale is Stripe's ({@link stripeExponent}) and the display is `Intl`'s, so JPY 900 is
 * "¥900" and ISK 500 is "ISK 5". A code `Intl` does not know is shown as sent, marked as minor
 * units, rather than guessed at.
 *
 * why the fraction can be forced: `Intl` shows no decimals for HUF or ALL, though Stripe's
 * amounts carry them, and would round HUF 1,500.50 to "HUF 1,501". An amount that is not a
 * whole unit shows the digits Stripe scales by.
 */
export function amountText(
  payment: Pick<NextPayment, 'amount' | 'currency'>,
  locale: string = getLocale(),
): string {
  const code = payment.currency.toUpperCase()
  const exponent = stripeExponent(code)
  const value = payment.amount / 10 ** exponent
  const fraction = Number.isInteger(value)
    ? {}
    : { minimumFractionDigits: exponent, maximumFractionDigits: exponent }
  let format: Intl.NumberFormat
  try {
    format = new Intl.NumberFormat(locale, { style: 'currency', currency: code, ...fraction })
  } catch {
    return `${payment.amount} ${code} (minor units)`
  }
  return format.format(value)
}

/**
 * A day an operator picked (`freeUntil`, `complimentary.endsAt`) in the reader's language.
 *
 * why: `2027-04-30` means that UTC day. Parsed, it is midnight UTC, which is still the 29th
 * anywhere west of UTC, so it is formatted in UTC: the reader sees the day the operator chose.
 * A value this build cannot read is shown as it is, as the page's other dates are.
 */
export function utcDayText(day: string, locale: string = getLocale()): string {
  const time = Date.parse(day)
  if (Number.isNaN(time)) return day
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(time)
}
