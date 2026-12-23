/**
 * Which plan actions the account page's Plan card offers, per account state (#433, design #431
 * §4): one button per change, each doing exactly that change.
 *
 * A pure function over the profile's facts, so every state is tested in one table and the view
 * only renders what it is given. The order is the order on the page; the first action is the
 * loud one.
 *
 * - `free`: a Checkout for each plan on sale above it (subscribing is `POST /billing/checkout`).
 * - `renewing`: "Upgrade to" each higher plan on sale, "Change to" each lower paid plan on sale,
 *   "Cancel subscription", and the portal for the payment method and invoices. There is no
 *   "Change to Free": cancelling is that change.
 * - `changing`: "Keep {plan}", which takes the scheduled change back, and the portal. **No
 *   upgrade while a change is scheduled** (designer's call in #431): Stripe's update flow cannot
 *   run on a scheduled subscription, and dropping the schedule before the user confirms would
 *   silently lose their downgrade if they abandoned the Stripe page.
 * - `complimentary`, and a complimentary plan's scheduled end: nothing. The operator decides.
 *
 * Without a state (a backend older than #118, which has no change routes either) the card offers
 * what it did before: Subscribe while nothing can charge, and the portal home for every change.
 *
 * **No plan literals** (ADR 0009) beyond `free`, which is the plan a cancellation leads to: plans
 * come from the offer and their order from `PLANS`.
 *
 * @module
 */

import { PLANS, type Plan, plansForSale } from '../domain/plan.js'
import { type Account, isComplimentary } from './account-state.js'
import { type Billing, canCharge, grantsPlan, paymentDueOf } from './billing.js'

/** One button of the Plan card, and what it does. */
export type PlanAction =
  /** `POST /billing/checkout`: the account's first subscription, or one after an ended one. */
  | { readonly kind: 'subscribe'; readonly plan: Plan }
  /** `POST /billing/change` to a higher plan: Stripe charges the prorated difference at once. */
  | { readonly kind: 'upgrade'; readonly plan: Plan }
  /** `POST /billing/change` to a lower paid plan: it takes effect at the period end. */
  | { readonly kind: 'downgrade'; readonly plan: Plan }
  /** `POST /billing/change` to Free: the subscription ends at the period end. */
  | { readonly kind: 'cancel' }
  /** `POST /billing/undo`: the scheduled change is taken back, and `plan` renews. */
  | { readonly kind: 'keep'; readonly plan: Plan }
  /**
   * `POST /billing/portal`: the Customer Portal home, for the payment method and invoices.
   * `cancels` when it is also the only way to end the subscription (nothing on sale, #490): the
   * page then names it for cancelling, which §312k BGB expects a reader to be able to find.
   */
  | { readonly kind: 'portal'; readonly cancels?: true }

/** What the actions are decided from: the cached profile's plan and state, and the offer. */
export interface PlanActionFacts {
  /** The account's plan. */
  readonly plan: Plan
  /** The plans the deployment sells; empty when it sells nothing, `undefined` while unknown. */
  readonly offer: readonly Plan[] | undefined
  /** The Stripe subscription, as the profile reports it. */
  readonly billing: Billing | undefined
  /** The account's state; `undefined` from a backend older than #118. */
  readonly account: Account | undefined
}

const PORTAL: PlanAction = { kind: 'portal' }

/** The paid plans below `plan` that the deployment sells, highest first: "Change to" each. */
function lowerPaidPlans(plan: Plan, offer: readonly Plan[]): readonly Plan[] {
  return PLANS.slice(1, PLANS.indexOf(plan))
    .filter((lower) => offer.includes(lower))
    .reverse()
}

/**
 * The changes a paying account can make, in page order. With a failed payment (`past_due`) the
 * portal leads, because paying is the remedy, and no upgrade is offered: a higher price charged
 * at once to the card that just failed is not a way out of the problem. Lowering and cancelling
 * still are, so they stay.
 */
function paidActions(account: Account, offer: readonly Plan[], billing: Billing): PlanAction[] {
  const due = paymentDueOf(billing)
  const lower: PlanAction[] = [
    ...lowerPaidPlans(account.plan, offer).map((plan): PlanAction => ({ kind: 'downgrade', plan })),
    { kind: 'cancel' },
  ]
  if (account.state === 'changing') {
    const keep: PlanAction = { kind: 'keep', plan: account.plan }
    return due ? [PORTAL, keep] : [keep, PORTAL]
  }
  if (due) return [PORTAL, ...lower]
  const upgrades = plansForSale(account.plan, offer).map(
    (plan): PlanAction => ({ kind: 'upgrade', plan }),
  )
  return [...upgrades, ...lower, PORTAL]
}

/**
 * The Plan card's actions for the account, in page order; empty when it has none.
 *
 * **The offer gates buying, never leaving** (#490). Cancelling has to stay reachable (§312k
 * BGB), and a failed payment has to stay payable, whatever `GET /billing` said:
 *
 * - **Unknown** (`undefined`, never loaded): nothing can be bought, but a paying account keeps
 *   Cancel or Keep and the portal. The server most likely still sells its plan.
 * - **Empty** (the deployment sells nothing): `POST /billing/change` and `/undo` answer 409
 *   `no-billing-account` without a plan on sale, so the only action is the portal, which needs
 *   just the Stripe customer and can cancel and take a new card. It is offered to any account
 *   whose subscription can still charge. With billing switched off altogether it answers 404,
 *   which the page reports as unavailable: better than no way out.
 */
export function planActions(facts: PlanActionFacts): readonly PlanAction[] {
  const { plan, billing, account } = facts
  if (isComplimentary(account)) return []
  if (facts.offer?.length === 0)
    return canCharge(billing) ? [{ kind: 'portal', cancels: true }] : []
  const offer = facts.offer ?? []
  // A paid state with a subscription that grants its plan: the change routes apply. Without
  // one (an operator's plan with no subscription behind it) there is nothing to change in Stripe.
  if (account?.state === 'renewing' || account?.state === 'changing')
    return billing !== undefined && grantsPlan(billing) ? paidActions(account, offer, billing) : []
  // `free`, or no state at all: Checkout while nothing can charge, the portal while a
  // subscription exists. A second Checkout beside a live subscription would charge twice.
  const subscribe = canCharge(billing)
    ? []
    : plansForSale(plan, offer).map((above): PlanAction => ({ kind: 'subscribe', plan: above }))
  return billing === undefined ? subscribe : [...subscribe, PORTAL]
}
