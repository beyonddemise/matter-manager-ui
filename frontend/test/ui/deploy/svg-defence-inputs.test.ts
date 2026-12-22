/**
 * Tests for `scripts/svg-defence-inputs.mjs` (#486): the list CI uses to decide whether a pull
 * request needs the SVG defences, and the check that keeps the list in step with what the probe
 * actually bundles.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPlanCanvasBundle, buildSanitiserBundle } from '../../../scripts/sanitiser-bundle.mjs'
import {
  defenceInputsAmong,
  REPOSITORY_ROOT,
  SVG_DEFENCE_INPUTS,
  uncoveredModules,
} from '../../../scripts/svg-defence-inputs.mjs'

describe('defenceInputsAmong', () => {
  it('finds nothing in a change that touches none of the inputs', () => {
    expect(defenceInputsAmong(['frontend/src/ui/views/home.ts', 'docs/README.md'])).toEqual([])
  })

  it('finds the sanitiser, the policy and the lockfile among other changes', () => {
    const changed = [
      'frontend/src/ui/views/home.ts',
      'frontend/src/ui/layouts/sanitise.ts',
      'frontend/public/_headers',
      'frontend/package-lock.json',
    ]
    expect(defenceInputsAmong(changed)).toEqual(changed.slice(1))
  })

  it('matches whole paths, not prefixes', () => {
    // A sibling in the same folder is not an input until the bundle reaches it.
    expect(defenceInputsAmong(['frontend/src/ui/layouts/weave.ts'])).toEqual([])
  })
})

describe('SVG_DEFENCE_INPUTS', () => {
  it('names only files that exist', () => {
    // A renamed file would leave a path that no diff can ever match.
    const absent = SVG_DEFENCE_INPUTS.filter((path) => !existsSync(join(REPOSITORY_ROOT, path)))
    expect(absent).toEqual([])
  })
})

describe('uncoveredModules', () => {
  const at = (path: string) => join(REPOSITORY_ROOT, path)

  it('accepts listed sources, installed packages and virtual modules', () => {
    const ids = [
      at('frontend/src/ui/layouts/sanitise.ts'),
      at('frontend/node_modules/dompurify/dist/purify.es.mjs'),
      '\0rolldown/runtime.js',
    ]
    expect(uncoveredModules(ids)).toEqual([])
  })

  it('names a source module the list does not', () => {
    const ids = [at('frontend/src/ui/layouts/plan-canvas.ts'), at('frontend/src/ui/shared/x.ts')]
    expect(uncoveredModules(ids)).toEqual(['frontend/src/ui/shared/x.ts'])
  })

  it('ignores a query string on the id', () => {
    expect(uncoveredModules([`${at('frontend/src/ui/layouts/plan-holder.ts')}?inline`])).toEqual([])
  })
})

describe('the bundles the probe builds', () => {
  // The positive control: the guard passes on the real graph, so a refusal above is a verdict
  // and not a guard that refuses everything.
  it('reach only modules the list names', async () => {
    await expect(buildSanitiserBundle()).resolves.toContain('PlanSanitiser')
    await expect(buildPlanCanvasBundle()).resolves.toContain('PlanCanvasModule')
  })
})
