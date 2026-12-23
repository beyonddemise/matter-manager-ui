/**
 * Puts the beta notice (#510) away for every browser test file, as a reader who ticked "Don't
 * show this again" would have.
 *
 * Listed in `setupFiles` beside `isolate-databases.ts`. Without it, every test that mounts the
 * shell would open a modal dialog over the page it tests, trapping focus and covering the
 * controls the test presses. The notice's own tests take it back out (`app-shell.browser.test.ts`).
 */
import { BETA_NOTICE_KEY, BETA_NOTICE_REVISION } from '../../../src/ui/beta-notice-state.js'

localStorage.setItem(BETA_NOTICE_KEY, BETA_NOTICE_REVISION)
