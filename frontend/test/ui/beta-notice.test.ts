import { describe, expect, it } from 'vitest'
import {
  BETA_NOTICE_KEY,
  BETA_NOTICE_REVISION,
  betaNoticeDue,
  rememberBetaNotice,
} from '../../src/ui/beta-notice-state.js'

/** A `localStorage` stand-in holding `entries`. */
function storage(entries: Record<string, string> = {}) {
  const held = new Map(Object.entries(entries))
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    held,
  }
}

/** A storage the origin refuses outright, as Safari's private browsing can. */
const refused = () => {
  throw new DOMException('refused', 'SecurityError')
}

describe('whether the beta notice is due (#510)', () => {
  it('is due on a device that has never put it away', () => {
    expect(betaNoticeDue(() => storage())).toBe(true)
  })

  it('is not due once put away for this revision', () => {
    const store = storage({ [BETA_NOTICE_KEY]: BETA_NOTICE_REVISION })
    expect(betaNoticeDue(() => store)).toBe(false)
  })

  it('is due again when the notice has a new revision', () => {
    const store = storage({ [BETA_NOTICE_KEY]: `${BETA_NOTICE_REVISION}-older` })
    expect(betaNoticeDue(() => store)).toBe(true)
  })

  it('is due when storage cannot be read, rather than never warning', () => {
    expect(betaNoticeDue(refused)).toBe(true)
  })
})

describe('putting the beta notice away (#510)', () => {
  it('stores this revision, so the next start does not show it', () => {
    const store = storage()
    rememberBetaNotice(() => store)
    expect(store.held.get(BETA_NOTICE_KEY)).toBe(BETA_NOTICE_REVISION)
    expect(betaNoticeDue(() => store)).toBe(false)
  })

  it('does not break the page when storage refuses the write', () => {
    expect(() => rememberBetaNotice(refused)).not.toThrow()
  })
})
