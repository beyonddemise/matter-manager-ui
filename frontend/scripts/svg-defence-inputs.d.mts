/** Types for `svg-defence-inputs.mjs`, so the TypeScript tests can import it. */

/** The repository root that {@link SVG_DEFENCE_INPUTS} and `git diff` paths are relative to. */
export const REPOSITORY_ROOT: string

/** Every file whose change can change an SVG defence's verdict, relative to the repository root. */
export const SVG_DEFENCE_INPUTS: readonly string[]

/** The changed paths that are defence inputs. */
export function defenceInputsAmong(changed: readonly string[]): string[]

/** Repository-relative paths of bundled source modules the list does not name. */
export function uncoveredModules(moduleIds: Iterable<string>, root?: string): string[]
