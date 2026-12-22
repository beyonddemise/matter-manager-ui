#!/usr/bin/env node
/**
 * What the SVG defences depend on, and whether a pull request touched any of it (#486).
 *
 * The defences (`probe:svg` in two engines, each with its bypass self-test, and `test:webkit`)
 * take about four minutes and can only change their verdict when one of these files changes.
 * CI runs them on a pull request only when the change touches this list, and on every push to
 * `main` regardless.
 *
 * **The list keeps itself honest.** A list of paths rots as soon as `plan-canvas.ts` imports a
 * module that is not on it, and a gate built on a stale list skips the probe for exactly the
 * change it exists to catch. So `sanitiser-bundle.mjs` checks every module in the bundles it
 * builds against {@link uncoveredModules} and fails the probe when one is missing. Adding that
 * import changes `plan-canvas.ts`, which is on the list, so the probe runs and names the new
 * module. Dependencies are covered by the lockfile and `package.json`, which are on the list.
 *
 * Usage (CI, on a pull request's merge commit):
 *   node frontend/scripts/svg-defence-inputs.mjs
 * It diffs `HEAD^1..HEAD`, which on GitHub's merge commit is exactly what the pull request
 * changes against its current base, and writes `run=true|false` to `$GITHUB_OUTPUT`. If the
 * diff cannot be computed it says so and answers `run=true`: the gate skips only when it knows
 * the skip is safe.
 */

import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository root, which `git diff` paths and {@link SVG_DEFENCE_INPUTS} are relative to. */
export const REPOSITORY_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * Every file whose change can change a defence's verdict, relative to the repository root.
 *
 * @type {readonly string[]}
 */
export const SVG_DEFENCE_INPUTS = Object.freeze([
  // What the probe bundles: the sanitiser, the holder every plan renders in, and their imports.
  // `sanitiser-bundle.mjs` refuses a bundle with a source module missing from this group.
  'frontend/src/ui/layouts/sanitise.ts',
  'frontend/src/ui/layouts/plan-canvas.ts',
  'frontend/src/ui/layouts/plan-holder.ts',
  // The policy the probe serves.
  'frontend/public/_headers',
  // The probe itself, and this file, which decides whether it runs.
  'frontend/scripts/probe-svg-rendering.mjs',
  'frontend/scripts/sanitiser-bundle.mjs',
  'frontend/scripts/svg-defence-inputs.mjs',
  // The sanitiser's suite in WebKit.
  'frontend/test/ui/layouts/sanitise.browser.test.ts',
  'frontend/vitest.webkit.config.ts',
  // DOMPurify, Playwright, Vite and Vitest, and the Node they run on.
  'frontend/package.json',
  'frontend/package-lock.json',
  '.nvmrc',
  // The steps themselves.
  '.github/workflows/ci.yml',
])

/**
 * @param {readonly string[]} changed paths relative to the repository root, as `git diff` prints them
 * @returns {string[]} the changed paths that are defence inputs
 */
export function defenceInputsAmong(changed) {
  const inputs = new Set(SVG_DEFENCE_INPUTS)
  return changed.filter((path) => inputs.has(path))
}

/**
 * The bundled source modules {@link SVG_DEFENCE_INPUTS} does not name.
 *
 * Installed packages are skipped: the lockfile stands for them. So are Rollup's virtual
 * modules (ids starting with a NUL byte), which have no file to change.
 *
 * @param {Iterable<string>} moduleIds absolute module ids, as Rollup reports them in `chunk.modules`
 * @param {string} [root] the repository root the list is relative to
 * @returns {string[]} repository-relative paths of the modules missing from the list
 */
export function uncoveredModules(moduleIds, root = REPOSITORY_ROOT) {
  const inputs = new Set(SVG_DEFENCE_INPUTS)
  const missing = []
  for (const id of moduleIds) {
    if (id.startsWith('\0')) continue
    const path = relative(root, id.split('?')[0]).split(sep).join('/')
    if (path.split('/').includes('node_modules')) continue
    if (!inputs.has(path)) missing.push(path)
  }
  return missing
}

/** The CLI: decide for the merge commit checked out, and tell the workflow. */
function main() {
  let run = true
  try {
    const diff = execFileSync('git', ['diff', '--name-only', 'HEAD^1', 'HEAD'], {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const touched = defenceInputsAmong(diff.split('\n').filter(Boolean))
    run = touched.length > 0
    console.log(
      run
        ? `The SVG defences run: this change touches ${touched.join(', ')}`
        : 'The SVG defences are skipped: this change touches none of their inputs',
    )
  } catch (error) {
    // The message carries git's own stderr, so the log says why.
    console.log(`::warning::Could not diff HEAD^1..HEAD, so the SVG defences run: ${error.message}`)
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`)
  else console.log(`run=${run}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
