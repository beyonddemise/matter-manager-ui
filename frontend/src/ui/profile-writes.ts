import type { CachedProfile, LocalCache } from '../data/local-cache.js'
import { withProfileLock } from './db/db-lock.js'

/**
 * Writes one answer to the cached profile, in its turn.
 *
 * Resolves `'written'`, or `'skipped'` when, at its turn, an answer to a later request is
 * already cached (the cache is newer than this answer), the ticket's `wanted` says no, or the
 * stored session is not the answer's account. Rejects when the cache refuses the write or the
 * stored session cannot be read.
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
   *   the write, and later writes wait for the answer. The shell passes "still the same session"
   *   in this tab. A rejection rejects the write. The ordering checks the stored session itself
   *   (see {@link orderedProfileWrites}), so `wanted` is only for what a caller knows beyond it.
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
 * A write also lands only beside its own account's session: at its turn it is skipped unless the
 * stored refresh token is the answer's account (#507, #522, #524). An answer asked for before a
 * sign-out, or before another account signed in, in this tab or any other, would otherwise be
 * cached for the newcomer, who would then see and stamp new projects as the previous account's.
 * The check and the write hold the profile lock that storing and removing the token also hold
 * (`withProfileLock`), so neither can land between them.
 *
 * @param cache read at write time, not here, so a store injected after construction is used
 * @param isSession whether the stored session (the refresh token's `sub`) is `account`; false
 *   when signed out. Rejects when the token cannot be read, and the write rejects with it.
 */
export function orderedProfileWrites(
  cache: () => Pick<LocalCache, 'writeProfile'>,
  isSession: (account: string) => Promise<boolean>,
): ProfileWrites {
  let taken = 0
  let written = 0
  let turn: Promise<unknown> = Promise.resolve()

  return {
    ticket(wanted = () => true): ProfileTicket {
      const number = ++taken
      return (profile) => {
        const write = turn.then(async () => {
          // Asked before the lock: `wanted` answers for this tab alone and may take its time, and
          // the lock holds every tab's sign-in and sign-out back while it is held.
          if (number < written || !(await wanted())) return 'skipped' as const
          return withProfileLock(async () => {
            if (!(await isSession(profile.sub))) return 'skipped' as const
            await cache().writeProfile(profile)
            // Only once written: a newer answer that failed to land must not drop an older one
            // that is still fresher than what the cache holds.
            written = number
            return 'written' as const
          })
        })
        // The next write waits for this one, whether or not it succeeded.
        turn = write.catch(() => undefined)
        return write
      }
    },
  }
}
