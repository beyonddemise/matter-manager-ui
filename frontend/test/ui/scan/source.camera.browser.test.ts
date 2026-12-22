import { describe, expect, it } from 'vitest'
import { cameraSource } from '../../../src/ui/scan/source.js'

/**
 * The scanner's camera request against a real capture pipeline (#488): Chromium's fake device,
 * which this project's browser is launched with. The request is pinned in
 * `source.browser.test.ts`; this proves that a browser given it opens a camera, and what size
 * it then delivers.
 */
describe('cameraSource() with a camera', () => {
  it('opens the camera at more than the 640×480 Chrome gives when no size is asked for', async () => {
    const source = cameraSource()
    const stream = await source.open()
    try {
      const [track] = stream.getVideoTracks()
      expect(track?.readyState).toBe('live')
      expect(track?.getSettings().width).toBeGreaterThan(640)
    } finally {
      source.close(stream)
    }
  })

  it('stops every track on close, so the camera light goes out', async () => {
    const source = cameraSource()
    const stream = await source.open()

    source.close(stream)

    expect(stream.getTracks().map((track) => track.readyState)).toEqual(
      stream.getTracks().map(() => 'ended'),
    )
    expect(stream.getTracks().length).toBeGreaterThan(0)
  })
})
