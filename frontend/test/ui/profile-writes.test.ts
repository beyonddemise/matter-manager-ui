import { describe, expect, it } from 'vitest'
import type { CachedProfile } from '../../src/data/local-cache.js'
import { orderedProfileWrites } from '../../src/ui/profile-writes.js'

/** A stored session that is every answer's account: these tests are about the order alone. */
const anySession = async (): Promise<boolean> => true

/** A profile told apart by its plan alone, which is all these tests read. */
const answer = (plan: string) => ({ sub: 'google|1', plan }) as unknown as CachedProfile

/**
 * A cache that records what was written, and how many writes were in flight at once. Each
 * write yields twice before landing, as an IndexedDB get-then-put does.
 */
function recordingCache(fail?: (profile: CachedProfile) => boolean) {
  const written: string[] = []
  let inFlight = 0
  let mostAtOnce = 0
  return {
    written,
    mostAtOnce: () => mostAtOnce,
    async writeProfile(profile: CachedProfile): Promise<void> {
      inFlight += 1
      mostAtOnce = Math.max(mostAtOnce, inFlight)
      try {
        await Promise.resolve()
        await Promise.resolve()
        if (fail?.(profile)) throw new Error('the cache refused the write')
        written.push((profile as unknown as { plan: string }).plan)
      } finally {
        inFlight -= 1
      }
    },
  }
}

describe('orderedProfileWrites', () => {
  it('drops an answer to an earlier request that lands after a later one (#501)', async () => {
    const cache = recordingCache()
    const writes = orderedProfileWrites(() => cache, anySession)
    const earlier = writes.ticket()
    const later = writes.ticket()

    expect(await later(answer('later'))).toBe('written')
    expect(await earlier(answer('earlier'))).toBe('skipped')
    expect(cache.written).toEqual(['later'])
  })

  it('writes both, in turn, when the answers land in the order they were asked for', async () => {
    const cache = recordingCache()
    const writes = orderedProfileWrites(() => cache, anySession)
    const earlier = writes.ticket()
    const later = writes.ticket()

    expect(await earlier(answer('earlier'))).toBe('written')
    expect(await later(answer('later'))).toBe('written')
    expect(cache.written).toEqual(['earlier', 'later'])
  })

  it('never has two writes in flight, so they cannot conflict over the revision', async () => {
    const cache = recordingCache()
    const writes = orderedProfileWrites(() => cache, anySession)
    const tickets = [writes.ticket(), writes.ticket(), writes.ticket()]

    await Promise.all(tickets.map((write, index) => write(answer(`n${index}`))))

    expect(cache.mostAtOnce()).toBe(1)
    expect(cache.written).toEqual(['n0', 'n1', 'n2'])
  })

  it('keeps an older answer when a newer one failed to land, and carries on writing', async () => {
    const cache = recordingCache(
      (profile) => (profile as unknown as { plan: string }).plan === 'newer',
    )
    const writes = orderedProfileWrites(() => cache, anySession)
    const older = writes.ticket()
    const newer = writes.ticket()

    await expect(newer(answer('newer'))).rejects.toThrow('the cache refused the write')
    expect(await older(answer('older'))).toBe('written')
    expect(await writes.ticket()(answer('next'))).toBe('written')
    expect(cache.written).toEqual(['older', 'next'])
  })

  it('skips a write that is no longer wanted at its turn, and the next one still writes', async () => {
    const cache = recordingCache()
    const writes = orderedProfileWrites(() => cache, anySession)
    let signedIn = true
    const first = writes.ticket(() => signedIn)
    const second = writes.ticket()

    const pending = first(answer('mine'))
    signedIn = false
    expect(await pending).toBe('skipped')
    expect(await second(answer('next'))).toBe('written')
    expect(cache.written).toEqual(['next'])
  })

  it('reads the cache at write time, so a store injected later is the one written', async () => {
    let cache = recordingCache()
    const first = cache
    const writes = orderedProfileWrites(() => cache, anySession)
    const ticket = writes.ticket()
    cache = recordingCache()

    await ticket(answer('late'))

    expect(first.written).toEqual([])
    expect(cache.written).toEqual(['late'])
  })

  it('waits for a wanted that answers later, and skips when it says no (#507)', async () => {
    const cache = recordingCache()
    const writes = orderedProfileWrites(() => cache, anySession)
    let answerWanted: (yes: boolean) => void = () => undefined
    const unwanted = writes.ticket(
      () => new Promise<boolean>((resolve) => (answerWanted = resolve)),
    )
    const next = writes.ticket()

    const skipped = unwanted(answer('signed out'))
    const written = next(answer('next'))
    // A macrotask: every microtask the writes could run has run by then.
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The next write waits its turn behind the question, not beside it.
    expect(cache.written).toEqual([])
    answerWanted(false)

    expect(await skipped).toBe('skipped')
    expect(await written).toBe('written')
    expect(cache.written).toEqual(['next'])
  })

  it('skips an answer whose account is not the stored session, and a later one still lands', async () => {
    const cache = recordingCache()
    let session: string | undefined = 'google|2'
    const writes = orderedProfileWrites(
      () => cache,
      async (account) => account === session,
    )
    const leaver = writes.ticket()

    expect(await leaver(answer('the account that left'))).toBe('skipped')
    session = 'google|1'
    expect(await writes.ticket()(answer('signed in'))).toBe('written')
    expect(cache.written).toEqual(['signed in'])
  })

  it('rejects, writing nothing, when the stored session cannot be read', async () => {
    const cache = recordingCache()
    const writes = orderedProfileWrites(
      () => cache,
      () => Promise.reject(new Error('unreadable')),
    )

    await expect(writes.ticket()(answer('unknown session'))).rejects.toThrow('unreadable')
    expect(cache.written).toEqual([])
  })
})
