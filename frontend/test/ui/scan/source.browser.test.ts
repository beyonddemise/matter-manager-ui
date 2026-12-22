import { afterEach, describe, expect, it } from 'vitest'
import { cameraSource } from '../../../src/ui/scan/source.js'

/**
 * What the scanner asks the camera for (#488), read off the request itself.
 *
 * A stub rather than a camera: the property under test is the request, and the request alone
 * decides whether a camera that cannot meet it still opens. `ideal` is advisory, so the browser
 * picks its nearest mode; `exact`, `min` and `max` are requirements, and a camera that misses
 * one rejects with `OverconstrainedError`, which `problem.ts` relies on never seeing.
 */
describe('cameraSource().open()', () => {
  const real = Object.getOwnPropertyDescriptor(navigator.mediaDevices, 'getUserMedia')

  afterEach(() => {
    if (real === undefined)
      delete (navigator.mediaDevices as { getUserMedia?: unknown }).getUserMedia
    else Object.defineProperty(navigator.mediaDevices, 'getUserMedia', real)
  })

  /** Opens the camera through a stub and returns the constraints it was asked with. */
  async function askedFor(): Promise<MediaStreamConstraints> {
    let asked: MediaStreamConstraints | undefined
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        asked = constraints
        return new MediaStream()
      },
    })
    await cameraSource().open()
    if (asked === undefined) throw new Error('open() never asked for a camera')
    return asked
  }

  /** Every requirement keyword anywhere in the video constraints, with its path. */
  function requirements(value: unknown, path = 'video'): string[] {
    if (typeof value !== 'object' || value === null) return []
    return Object.entries(value).flatMap(([key, inner]) =>
      ['exact', 'min', 'max', 'advanced'].includes(key)
        ? [`${path}.${key}`]
        : requirements(inner, `${path}.${key}`),
    )
  }

  it('asks the back camera for full HD, so a 16 mm label code fills enough pixels', async () => {
    const { video, audio } = await askedFor()

    expect(video).toMatchObject({
      facingMode: 'environment',
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    })
    expect(audio).toBe(false)
  })

  it('asks for nothing a camera can fail to meet', async () => {
    const { video } = await askedFor()

    expect(requirements(video)).toEqual([])
  })
})
