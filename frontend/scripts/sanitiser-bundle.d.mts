/** Types for `sanitiser-bundle.mjs`, so the TypeScript tests can import it. */

/** The sanitiser as an IIFE assigning `window.PlanSanitiser`. */
export function buildSanitiserBundle(): Promise<string>

/** An IIFE that defines `<mm-plan-canvas>`. */
export function buildPlanCanvasBundle(): Promise<string>
