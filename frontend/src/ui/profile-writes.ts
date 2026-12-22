import type { CachedProfile, LocalCache } from '../data/local-cache.js'

/**
 * Writes one answer to the cached profile, in its turn.
 *
 * Resolves `'written'`, or `'skipped'` when, at its turn, an answer to a later request is
 * already cached (the cache is newer than this answer) or `wanted` says no (the account signed
 * out meanwhile, and its answer must not be cached for whoever comes next). Rejects when the
 * cache refuses the write.
 *
 * @param wanted asked at the write's turn, not when the answer arrived: a write can wait
 */
export type ProfileTicket = (
  profile: CachedProfile,
  wanted?: () => boolean,
) => Promise<'written' | 'skipped'>

/** Hands out {@link ProfileTicket}s. See {@link orderedProfileWrites}. */
export interface ProfileWrites {
  /** A ticket for one request: take it when the request starts, not when it answers. */
  ticket(): ProfileTicket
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
    ticket(): ProfileTicket {
      const number = ++taken
      return (profile, wanted = () => true) => {
        const write = turn.then(async () => {
          if (number < written || !wanted()) return 'skipped' as const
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
