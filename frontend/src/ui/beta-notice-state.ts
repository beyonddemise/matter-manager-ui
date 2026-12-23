/**
 * Whether the beta notice (#510) is due on this device, and putting it away.
 *
 * Kept apart from the dialog (`beta-notice.ts`) so it tests in Node, with no browser.
 *
 * The choice "Don't show this again" is kept per device in `localStorage`. It is not synced: each
 * device the reader uses holds data of its own that can be lost, so each one warns until it has
 * been told. What it stores is {@link BETA_NOTICE_REVISION}, not `true`. Bumping the revision
 * brings the notice back on every device, for a release whose risks are worth telling again.
 *
 * @module
 */
import { readStoredPreference, writeStoredPreference } from './preferences.js'

/** The `localStorage` key holding the revision of the notice this device has put away. */
export const BETA_NOTICE_KEY = 'mm-beta-notice'

/**
 * The notice's revision. Bump it to show the notice again everywhere, including on devices that
 * ticked "Don't show this again".
 */
export const BETA_NOTICE_REVISION = '1'

const PUT_AWAY: ReadonlySet<string> = new Set([BETA_NOTICE_REVISION])

/**
 * Whether the notice should open at this start. A device that cannot read its storage (private
 * browsing, a refusing origin) is warned every time: it cannot keep the choice, and losing data is
 * likelier there, not less.
 *
 * @param getStorage supplier for `localStorage`, called inside the guard (`preferences.ts`)
 */
export function betaNoticeDue(getStorage: () => Pick<Storage, 'getItem'>): boolean {
  return (
    readStoredPreference<string>(getStorage, BETA_NOTICE_KEY, PUT_AWAY, '') !== BETA_NOTICE_REVISION
  )
}

/**
 * Puts the notice away on this device until the next revision. A refused write leaves it due at
 * the next start, which is the safe way to be wrong.
 *
 * @param getStorage supplier for `localStorage`, called inside the guard (`preferences.ts`)
 */
export function rememberBetaNotice(getStorage: () => Pick<Storage, 'setItem'>): void {
  writeStoredPreference(getStorage, BETA_NOTICE_KEY, BETA_NOTICE_REVISION)
}
