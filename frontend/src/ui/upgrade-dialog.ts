/**
 * The upgrade dialog's body (#224): the plans compared, the account's own highlighted, and the
 * free waitlist.
 *
 * Plain functions over plain values, rendered inside `<app-shell>`, like `shell-header.ts`. The
 * shell owns the state and subscribes to locale changes, so every `msg()` here follows the
 * language with it.
 *
 * **The comparison prefers the published matrix** (`GET /plans`, see `plans.ts`): the operator's
 * columns in the server's order, the operator's rows in document order, every value shown
 * verbatim — it is source copy, numbers and display strings alike, so there are no icons and no
 * translation of what the operator wrote. The dialog's own chrome (caption, "Your plan", the
 * waitlist) stays localized. Without a matrix — never fetched, nothing cached — the built-in
 * tables below render instead, without a projects row: the matrix alone says how many projects a
 * plan includes (ADR 0020).
 *
 * **No plan literals** (ADR 0009). Built-in columns come from `PLANS` and values from the plan
 * tables; a matrix column's plan is `readPlan`'s lookup. The account's column is found by comparing
 * two `Plan` values held in variables; a named tier is never compared against.
 *
 * **One layout per width.** At desktop width the comparison is a table with the plans as
 * columns. At phone width (`wa-mobile-only`, below `<wa-page>`'s breakpoint) it is one `wa-card`
 * per plan, stacked, so nothing scrolls sideways at 360 px. Only one of the two is displayed, so
 * assistive technology reads one.
 *
 * @module
 */

import { msg, str } from '@lit/localize'
import { html, type TemplateResult } from 'lit'
import { PLAN_FEATURES, PLANS, type Plan, planSyncs, plansAbove, readPlan } from '../domain/plan.js'
import { type PlanPrices, priceText } from './billing-price.js'
import { getLocale } from './i18n/localization.js'
import type { PlanMatrix } from './plans.js'
import type { PlanRequest } from './profile.js'
import type { SessionState } from './session.js'

/** Each plan's public name as the dialog shows it. A table, so no plan is named by comparison. */
const PLAN_NAMES: Readonly<Record<Plan, () => string>> = {
  free: () => msg('Free'),
  home: () => msg('Home'),
  pro: () => msg('Pro'),
}

/** A plan's name in the current language. */
export function planName(plan: Plan): string {
  return PLAN_NAMES[plan]()
}

/**
 * The price row's words when the offer gives no Price for the plan: no amount, since none is
 * known here. With a Price (#493) the row states it instead, as Checkout will charge it.
 */
const PRICES: Readonly<Record<'free' | 'subscription' | 'complimentary', () => string>> = {
  /* why: this shares its id with the plan name "Free"; a `desc` alone does not split the two
     translations, so a different German word here would need an explicit `{id: …}`. */
  free: () => msg('Free'),
  subscription: () => msg('Subscription'),
  /** A complimentary account's own plan (#432): an operator's grant, nothing to pay. */
  complimentary: () => msg('Complimentary'),
}

/**
 * The published matrix's price row, by the label the backend's plans document gives it. The
 * matrix is operator copy with no row ids, so the label is all there is to find it by; a
 * matrix that names it otherwise keeps its own words.
 */
const MATRIX_PRICE_ROW = 'price'

/**
 * The label of a price row this page adds to a matrix where no column has one: the backend's
 * own. Not localized, like the operator's other row labels beside it.
 */
const PRICE_ROW_LABEL = 'Price'

/** Whether a matrix row label is the price row: compared without regard to case or edges. */
const isPriceRow = (label: string): boolean => label.trim().toLowerCase() === MATRIX_PRICE_ROW

/** A check or a dash, labelled, so the table reads correctly to a screen reader. */
function included(yes: boolean): TemplateResult {
  return html`<wa-icon
    name=${yes ? 'check' : 'minus'}
    label=${yes ? msg('Included') : msg('Not included')}
  ></wa-icon>`
}

/** One row of the comparison: its label, and its value for each plan. */
interface Row {
  readonly id: string
  readonly label: () => string
  /**
   * The row's value for `plan`; `complimentary` when it is the account's own, granted plan, and
   * `prices` the offer's (#493).
   */
  readonly value: (
    plan: Plan,
    complimentary: boolean,
    prices: PlanPrices,
  ) => TemplateResult | string
}

/**
 * The comparison's rows, in the order the issue lists them. Every value is a table lookup.
 *
 * No projects row: how many projects a plan includes is the published matrix's to say (ADR
 * 0020), and this build has no number of its own to put in its place.
 */
const ROWS: readonly Row[] = [
  { id: 'sync', label: () => msg('Sync and sharing'), value: (plan) => included(planSyncs(plan)) },
  {
    id: 'client-name',
    label: () => msg('Client name'),
    value: (plan) => included(PLAN_FEATURES[plan].clientName),
  },
  {
    id: 'transfer',
    label: () => msg('Project transfer'),
    value: (plan) => included(PLAN_FEATURES[plan].transfer),
  },
  {
    id: 'price',
    label: () => msg('Price'),
    value: (plan, complimentary, prices) => {
      if (complimentary) return PRICES.complimentary()
      const price = prices[plan]
      return price === undefined ? PRICES[PLAN_FEATURES[plan].price]() : priceText(price)
    },
  },
]

/**
 * "Your plan", as a tag: size s, with its icon (DESIGN.md). Filled-outlined rather than filled,
 * because it sits on the brand's quiet fill, which is also a filled brand tag's fill: without the
 * edge it would read as loose text, not a tag.
 */
function yourPlan(): TemplateResult {
  return html`<wa-tag data-your-plan variant="brand" appearance="filled-outlined" size="s">
    <wa-icon name="user" class="app-status-icon"></wa-icon>
    ${msg('Your plan')}
  </wa-tag>`
}

/** The plans as columns, with the rows as row headers. Desktop only. */
function comparisonTable(
  isCurrent: (plan: Plan) => boolean,
  isGranted: (plan: Plan) => boolean,
  prices: PlanPrices,
): TemplateResult {
  const highlight = (plan: Plan) => (isCurrent(plan) ? 'app-plan-current' : '')
  return html`<table data-plan-table class="app-plan-table wa-desktop-only">
    <caption class="wa-visually-hidden">${msg('The plans compared')}</caption>
    <thead>
      <tr>
        <td></td>
        ${PLANS.map(
          (plan) =>
            html`<th scope="col" data-plan-column=${plan} class=${highlight(plan)}>
              <div class="wa-stack wa-gap-2xs wa-align-items-start">
                <span>${planName(plan)}</span>
                ${isCurrent(plan) ? yourPlan() : ''}
              </div>
            </th>`,
        )}
      </tr>
    </thead>
    <tbody>
      ${ROWS.map(
        (row) =>
          html`<tr data-row=${row.id}>
            <th scope="row" class="app-plan-label">${row.label()}</th>
            ${PLANS.map(
              (plan) =>
                html`<td data-plan=${plan} class=${highlight(plan)}>${row.value(plan, isGranted(plan), prices)}</td>`,
            )}
          </tr>`,
      )}
    </tbody>
  </table>`
}

/** One card per plan, stacked, with the rows as a description list. Phone width only. */
function comparisonCards(
  isCurrent: (plan: Plan) => boolean,
  isGranted: (plan: Plan) => boolean,
  prices: PlanPrices,
): TemplateResult {
  return html`<div data-plan-cards class="wa-stack wa-gap-s wa-mobile-only">
    ${PLANS.map(
      (plan) =>
        html`<wa-card data-plan-card=${plan} class=${isCurrent(plan) ? 'app-plan-current' : ''}>
          <div slot="header" class="wa-split wa-gap-s">
            <strong>${planName(plan)}</strong>
            ${isCurrent(plan) ? yourPlan() : ''}
          </div>
          <dl class="wa-stack wa-gap-2xs app-plan-facts">
            ${ROWS.map(
              (row) =>
                html`<div class="wa-split wa-gap-s" data-row=${row.id}>
                  <dt class="app-plan-label">${row.label()}</dt>
                  <dd>${row.value(plan, isGranted(plan), prices)}</dd>
                </div>`,
            )}
          </dl>
        </wa-card>`,
    )}
  </div>`
}

/**
 * One column of the published matrix: the marketing key names it, and the tier behind the key —
 * when this build knows one — is what "Your plan" and the highlight attach to. A column with no
 * tier still compares; it just belongs to nobody here.
 */
interface MatrixColumn {
  readonly key: string
  readonly rows: Readonly<Record<string, string | number>>
  readonly current: boolean
}

/**
 * The matrix's columns in the server's order, the account's own marked. A column whose plan has
 * a Price on offer states it in the price row (#493), over the operator's free text: the
 * amount Checkout charges is Stripe's, not copy.
 */
function matrixColumns(
  matrix: PlanMatrix,
  current: Plan,
  complimentary: boolean,
  prices: PlanPrices,
): readonly MatrixColumn[] {
  // One label for the price row across the matrix, so a cell added to a column lines up with
  // the row the operator's other columns already have.
  const label =
    Object.values(matrix)
      .flatMap((rows) => Object.keys(rows))
      .find(isPriceRow) ?? PRICE_ROW_LABEL
  return Object.entries(matrix).map(([key, rows]) => {
    // Two Plan variables compared, never a tier literal (ADR 0009): `readPlan` is the lookup.
    const plan = readPlan(key)
    const isCurrent = plan === current
    const price = plan === undefined ? undefined : prices[plan]
    return {
      key,
      rows:
        isCurrent && complimentary
          ? withPrice(rows, PRICES.complimentary(), label)
          : price === undefined
            ? rows
            : withPrice(rows, priceText(price), label),
      current: isCurrent,
    }
  })
}

/**
 * A column with its price row saying `price`; every other row stays the operator's. A
 * complimentary account's own column (#432) says the plan is granted, since the account pays
 * nothing for it; a column with a Price on offer says the Price (#493).
 *
 * A column with no price row gets one under `label`, the matrix's own price-row label when any
 * column has one, so a Price on offer is stated wherever the plans are compared and the row
 * stays one row. Columns without a Price leave its cell empty, as `matrixLabels` leaves any row a
 * column misses.
 */
function withPrice(
  rows: Readonly<Record<string, string | number>>,
  price: string,
  label: string,
): Readonly<Record<string, string | number>> {
  const entries = Object.entries(rows)
  if (!entries.some(([own]) => isPriceRow(own))) return { ...rows, [label]: price }
  return Object.fromEntries(
    entries.map(([label, value]) => [label, isPriceRow(label) ? price : value]),
  )
}

/**
 * The row labels, in the operator's document order: each column's labels as they come, first
 * seen wins. The backend pivots every column from one list of rows, so ordinarily each column
 * repeats the same labels — the union only matters when a column misses one, and its cell is
 * then empty rather than the whole row lost.
 */
function matrixLabels(columns: readonly MatrixColumn[]): readonly string[] {
  const labels: string[] = []
  for (const column of columns)
    for (const label of Object.keys(column.rows)) if (!labels.includes(label)) labels.push(label)
  return labels
}

/**
 * A marketing name as the column header: the key verbatim, capitalized by CSS
 * (`app-plan-marketing`) because the matrix stores it lowercase. Not localized — it is the
 * operator's published name, the same in every language.
 */
function matrixName(key: string): TemplateResult {
  return html`<span class="app-plan-marketing">${key}</span>`
}

/** The matrix's plans as columns, with the operator's rows as row headers. Desktop only. */
function matrixTable(columns: readonly MatrixColumn[]): TemplateResult {
  const labels = matrixLabels(columns)
  const highlight = (column: MatrixColumn) => (column.current ? 'app-plan-current' : '')
  return html`<table data-plan-table class="app-plan-table wa-desktop-only">
    <caption class="wa-visually-hidden">${msg('The plans compared')}</caption>
    <thead>
      <tr>
        <td></td>
        ${columns.map(
          (column) =>
            html`<th scope="col" data-plan-column=${column.key} class=${highlight(column)}>
              <div class="wa-stack wa-gap-2xs wa-align-items-start">
                ${matrixName(column.key)}
                ${column.current ? yourPlan() : ''}
              </div>
            </th>`,
        )}
      </tr>
    </thead>
    <tbody>
      ${labels.map(
        (label) =>
          html`<tr data-row=${label}>
            <th scope="row" class="app-plan-label">${label}</th>
            ${columns.map(
              (column) =>
                html`<td data-plan=${column.key} class=${highlight(column)}>
                  ${column.rows[label] ?? ''}
                </td>`,
            )}
          </tr>`,
      )}
    </tbody>
  </table>`
}

/** One card per matrix plan, stacked, with the rows as a description list. Phone width only. */
function matrixCards(columns: readonly MatrixColumn[]): TemplateResult {
  return html`<div data-plan-cards class="wa-stack wa-gap-s wa-mobile-only">
    ${columns.map(
      (column) =>
        html`<wa-card data-plan-card=${column.key} class=${column.current ? 'app-plan-current' : ''}>
          <div slot="header" class="wa-split wa-gap-s">
            <strong>${matrixName(column.key)}</strong>
            ${column.current ? yourPlan() : ''}
          </div>
          <dl class="wa-stack wa-gap-2xs app-plan-facts">
            ${Object.entries(column.rows).map(
              ([label, value]) =>
                html`<div class="wa-split wa-gap-s" data-row=${label}>
                  <dt class="app-plan-label">${label}</dt>
                  <dd>${value}</dd>
                </div>`,
            )}
          </dl>
        </wa-card>`,
    )}
  </div>`
}

/**
 * Whether {@link renderPlanComparison} states a Price (#493): a plan it compares has one, and is
 * not the account's own granted plan, which says Complimentary instead.
 */
export function comparisonShowsPrices(
  current: Plan,
  matrix: PlanMatrix | undefined,
  complimentary: boolean,
  prices: PlanPrices,
): boolean {
  const compared =
    matrix === undefined
      ? PLANS
      : Object.keys(matrix)
          .map(readPlan)
          .filter((p) => p !== undefined)
  return compared.some((plan) => prices[plan] !== undefined && !(complimentary && plan === current))
}

/**
 * The plans compared, `current` highlighted: the published matrix when there is one, the
 * built-in tables otherwise (see the module note).
 *
 * @param current the account's plan, from the cached profile
 * @param matrix the published matrix — fetched, or the cache's last good answer
 * @param complimentary the account's plan is an operator's grant (#432): its price row then
 *   says "Complimentary" instead of what the plan costs
 * @param prices the offer's Price for each plan on sale (#493), stated in the price row
 */
export function renderPlanComparison(
  current: Plan,
  matrix?: PlanMatrix,
  complimentary = false,
  prices: PlanPrices = {},
): TemplateResult {
  if (matrix !== undefined) {
    const columns = matrixColumns(matrix, current, complimentary, prices)
    return html`${matrixTable(columns)}${matrixCards(columns)}`
  }
  // Two variables compared, never a tier literal (ADR 0009).
  const isCurrent = (plan: Plan): boolean => plan === current
  const isGranted = (plan: Plan): boolean => complimentary && isCurrent(plan)
  return html`${comparisonTable(isCurrent, isGranted, prices)}${comparisonCards(isCurrent, isGranted, prices)}`
}

/**
 * Why the last waitlist change did not happen, or did not reach this device: the client's
 * outcomes less `done`, and `not-stored` when the server took the change but the cache refused it.
 */
export type WaitlistProblem = 'already-on-plan' | 'signed-out' | 'unavailable' | 'not-stored'

/** What the waitlist part of the dialog shows. */
export interface WaitlistState {
  /** The account's plan, from the cached profile. */
  readonly plan: Plan
  readonly session: SessionState | undefined
  readonly online: boolean
  /**
   * The cache holds an account: its profile, with an email, was heard on this device. Offline,
   * before the session is known, this is the account the dialog speaks to.
   */
  readonly cachedAccount: boolean
  /** The cached request, when the account is waiting. */
  readonly request: PlanRequest | undefined
  /** A change is on its way to the server: every action waits for it. */
  readonly busy: boolean
  /** Why the last change did not happen, until the dialog closes or another is tried. */
  readonly problem: WaitlistProblem | undefined
  /**
   * The last change left the waitlist and the dialog stayed open; until it closes or another
   * change is tried.
   */
  readonly left: boolean
}

/** What the waitlist part of the dialog calls back with. */
export interface WaitlistHandlers {
  /** Join for `plan`, or change to it. */
  readonly onJoin: (plan: Plan) => void
  readonly onLeave: () => void
  /** The shell's own sign-in. */
  readonly onSignIn: () => void
}

/** What each problem says, in DESIGN.md's error style: what happened, and what to do. */
const PROBLEMS: Readonly<Record<WaitlistProblem, () => string>> = {
  'already-on-plan': () => msg('You already have this plan.'),
  'signed-out': () => msg('Your session has ended. Please sign in again.'),
  unavailable: () => msg('The waitlist could not be reached. Please try again.'),
  'not-stored': () => msg('Saved, but this device could not store it. Reload to see it.'),
}

/**
 * Each problem's callout variant (DESIGN.md): danger for a change that failed, warning for one
 * that succeeded but left this device behind, like a sync problem.
 */
const PROBLEM_VARIANTS: Readonly<Record<WaitlistProblem, 'danger' | 'warning'>> = {
  'already-on-plan': 'danger',
  'signed-out': 'danger',
  unavailable: 'danger',
  'not-stored': 'warning',
}

/**
 * A request's date in the current language. A value this build cannot read is shown as it is:
 * `Intl.DateTimeFormat#format` throws a `RangeError` on an invalid date, which would take the
 * whole header down with it.
 */
function since(at: string): string {
  const time = Date.parse(at)
  if (Number.isNaN(time)) return at
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' }).format(time)
}

/**
 * What leaving the waitlist says: in the dialog's status region while it stays open, in the
 * shell's own live region when leaving takes the dialog away. One `msg()` for both.
 */
export function leftWaitlistText(): string {
  return msg('You left the waitlist.')
}

/**
 * Whether the dialog speaks to an account rather than asking for a sign-in: signed in, or the
 * session unconfirmed with an account in the cache. The refresher failing to reach the server
 * leaves the session unknown for the whole outage — `undefined`, or `offline-held` when a
 * refresh token is stored (#215); the cache is all there is then, and it is that account's.
 *
 * `offline-held` counts independently of `state.online`: a `/auth/token` answering 502 while
 * the browser reports online lands there too, and the stored session is then unconfirmed, not
 * absent — offering "Sign in" would be wrong about it (PR #314 review).
 */
function knownAccount(state: WaitlistState): boolean {
  if (state.session === 'signed-in') return true
  if (state.session === 'offline-held') return state.cachedAccount
  return state.session === undefined && !state.online && state.cachedAccount
}

function joinLabel(plan: Plan): string {
  const name = planName(plan)
  return msg(str`Join the waitlist for ${name}`)
}

function changeLabel(plan: Plan): string {
  const name = planName(plan)
  return msg(str`Change to ${name}`)
}

function waitingText(request: PlanRequest): string {
  const name = planName(request.plan)
  const date = since(request.at)
  return msg(str`You are on the waitlist for ${name} (since ${date}).`)
}

/**
 * The waitlist's actions for the reader's state.
 *
 * - **Signed out** (or not yet known, online): one button, the shell's sign-in.
 * - **Offline, session not yet known, an account in the cache:** that account's actions, below,
 *   all disabled.
 * - **Signed in, not waiting:** "Join the waitlist for …", for each plan above the account's.
 *   The next plan up is the one loud brand button (DESIGN.md's Commissioning Blue Rule); any
 *   further one is outlined.
 * - **Waiting:** what for and since when, "Change to …" for each other plan above the account's,
 *   and "Leave the waitlist", all outlined: nothing is the obvious next step. Leaving asks
 *   nothing first: it is not destructive and can be redone at once.
 * - **Offline:** everything that needs the server is disabled, and the reader is told why.
 * - **Just left, dialog still open:** "You left the waitlist." in the status region.
 */
export function renderWaitlist(state: WaitlistState, handlers: WaitlistHandlers): TemplateResult {
  // Offline, mid-change, or the session merely held (#215): a stored token the server has not
  // confirmed cannot authorize a waitlist change, so the actions wait for the confirmation.
  const disabled = !state.online || state.busy || state.session === 'offline-held'
  const problem =
    state.problem === undefined
      ? ''
      : html`<wa-callout variant=${PROBLEM_VARIANTS[state.problem]} data-waitlist-problem>
          <wa-icon slot="icon" name="triangle-exclamation"></wa-icon>
          ${PROBLEMS[state.problem]()}
        </wa-callout>`
  // The cached request stands until the session is known to have ended: hiding it while the
  // session is merely unknown would hide what the account waits for whenever it opens offline.
  const ended = state.session === 'signed-out' || state.session === 'expired'
  const waiting =
    !ended && state.request !== undefined
      ? html`<p data-waiting>${waitingText(state.request)}</p>`
      : ''
  const left = state.left ? html`<p data-waitlist-left>${leftWaitlistText()}</p>` : ''
  const offline = state.online
    ? ''
    : html`<p data-needs-connection data-note>${msg('Needs a connection')}</p>`

  // One outer template for every state, so the status region is the same element before and
  // after a change: a live region that arrives together with its content is not announced.
  return html`<div data-waitlist class="wa-stack wa-gap-s">
    <div data-waitlist-status role="status" class="wa-stack wa-gap-s">
      ${problem}${waiting}${left}
    </div>
    <div class="wa-cluster wa-gap-s">${actions(state, handlers, disabled)}</div>
    ${offline}
  </div>`
}

/** The buttons for the reader's state; see {@link renderWaitlist}. */
function actions(
  state: WaitlistState,
  handlers: WaitlistHandlers,
  disabled: boolean,
): TemplateResult {
  if (!knownAccount(state)) {
    return html`<wa-button
      data-sign-in-waitlist
      variant="brand"
      ?disabled=${!state.online}
      @click=${handlers.onSignIn}
    >
      ${msg('Sign in to join the waitlist')}
    </wa-button>`
  }
  const join = (plan: Plan, label: string, primary: boolean) =>
    html`<wa-button
      data-join=${plan}
      variant="brand"
      appearance=${primary ? 'accent' : 'outlined'}
      ?disabled=${disabled}
      @click=${() => handlers.onJoin(plan)}
    >
      ${label}
    </wa-button>`

  const request = state.request
  const above = plansAbove(state.plan)
  if (request === undefined) {
    return html`${above.map((plan, index) => join(plan, joinLabel(plan), index === 0))}`
  }
  // Two variables compared, never a tier literal (ADR 0009).
  const others = above.filter((plan) => plan !== request.plan)
  return html`${others.map((plan) => join(plan, changeLabel(plan), false))}
    <wa-button
      data-leave-waitlist
      appearance="outlined"
      ?disabled=${disabled}
      @click=${handlers.onLeave}
    >
      ${msg('Leave the waitlist')}
    </wa-button>`
}

/**
 * Moves focus to what a settled change left behind (WCAG 2.4.3): the waiting line when there is
 * one, else the first action that can be taken. The button that was clicked was disabled while
 * the change was on its way, and a disabled control drops focus to the page behind the dialog.
 *
 * @param root the open dialog
 */
export async function focusWaitlist(root: ParentNode): Promise<void> {
  const target =
    root.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>('[data-waiting]') ??
    root.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>(
      '[data-waitlist] wa-button:not([disabled])',
    )
  if (target === null) return
  // Made focusable only now, by script: rendered with a tabindex, the line would be what the
  // dialog itself focuses first whenever it opens.
  if (target.matches('[data-waiting]')) target.tabIndex = -1
  // A button enabled by this render has not yet enabled its inner control, which refuses focus.
  await target.updateComplete
  target.focus()
}
