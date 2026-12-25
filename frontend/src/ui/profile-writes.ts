import type { CachedProfile, LocalCache } from '../data/local-cache.js'

/**
 * Writes one answer to the cached profile, in its turn.
 *
 * Resolves `'written'`, or `'skipped'` when, at its turn, an answer to a later request is
 * already cached (the cache is newer than this answer) or the ticket's `wanted` says no.
 * Rejects when the cache refuses the write.
 */
export type ProfileTicket = (profile: CachedProfile) => Promise<'written' | 'skipped'>

/** Hands out {@link ProfileTicket}s. See {@link orderedProfileWrites}. */
export interface ProfileWrites {
  /**
   * A ticket for one answer. Take it when the request starts, so that anything asked later
   * outranks it; for an answer that is authoritative from the moment it arrives (a change's own
   * reply), take it then instead.
   *
   * @param wanted asked at the write's turn, which can come well after the answer: false skips
   *   the write, and later writes wait for the answer. Sign-out destroys the cache, and an answer
   *   written after it would be cached for whoever signs in next. So the shell passes "still the
   *   same session", and `resolveAccount`, which has no session of its own to compare, passes
   *   "the stored session is still this profile's account" (#507). A rejection rejects the write.
   */
  ticket(wanted?: () => boolean | Promise<boolean>): ProfileTicket
}

/**
 * One ordering for every write of the cached profile (#500, #501).
 *
 * Why: several requests answer with the profile, and they can overlap. Startup reads it, the
 * account page rereads it, a refused change rereads it, a waitlist change returns it. Written
 * as each answered, the older answer could land last, or two writes could read the same `_rev`
 * and one of them lose the conflict. The person then saw a plan that was no longer true, or
 * "Press Keep first" beside no Keep.
 *
 * So each request takes a numbered ticket as it starts. Writes take turns, never two at once,
 * and a write whose number is below the last one written is skipped. The requests
 * themselves still run side by side: the profile fetch has no timeout, and one that stalls must
 * not hold later ones behind it (L55).
 *
 * @param cache read at write time, not here, so a store injected after construction is used
 */
export function orderedProfileWrites(cache: () => Pick<LocalCache, 'writeProfile'>): ProfileWrites {
  let taken = 0
  let written = 0
  let turn: Promise<unknown> = Promise.resolve()

  return {
    ticket(wanted = () => true): ProfileTicket {
      const number = ++taken
      return (profile) => {
        const write = turn.then(async () => {
          if (number < written || !(await wanted())) return 'skipped' as const
          await cache().writeProfile(profile)
          // Only once written: a newer answer that failed to land must not drop an older one
          // that is still fresher than what the cache holds.
          written = number
          return 'written' as const
        })
        // The next write waits for this one, whether or not it succeeded.
        turn = write.catch(() => undefined)
        return write
      }
    },
  }
}
