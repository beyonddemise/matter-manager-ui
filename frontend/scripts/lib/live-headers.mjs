/**
 * Compares the headers a deployment serves with the ones `_headers` asks for: the logic of
 * `check-live-csp.mjs`, kept apart from its fetch so it can be tested without a network.
 *
 * A Content-Security-Policy is compared directive by directive, and each directive's sources as
 * a set, so neither order nor spacing counts as a difference. Every other header is compared as
 * a whole value, without regard to case.
 *
 * Types: `live-headers.d.mts`.
 *
 * @module
 */

import { duplicateDirectives, parsePolicy } from './headers-file.mjs'

const CSP = 'content-security-policy'

/** `x-frame-options` → `X-Frame-Options`, the way the header is usually written. */
function displayName(name) {
  return name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join('-')
}

/**
 * A source as compared: CSP keywords (`'self'`) and schemes (`data:`) are case-insensitive, so
 * those are lowercased; hosts and paths are kept as written, which may report a difference only
 * in case — a false alarm is the safe direction for a check like this.
 */
function normalSource(source) {
  return source.startsWith("'") || source.endsWith(':') ? source.toLowerCase() : source
}

/**
 * The served policy against the expected one, directive by directive.
 *
 * @param {string} expected the policy `_headers` sets
 * @param {string | null} served the policy the deployment sent, or `null` when it sent none
 */
export function comparePolicy(expected, served) {
  const header = displayName(CSP)
  if (served === null) return [{ kind: 'header-missing', header, expected }]

  const want = parsePolicy(expected)
  const got = parsePolicy(served)
  const findings = []
  for (const [directive, sources] of want) {
    const offered = got.get(directive)
    if (offered === undefined) {
      findings.push({ kind: 'directive-missing', header, directive, expected: sources })
      continue
    }
    const wanted = new Set(sources.map(normalSource))
    const have = new Set(offered.map(normalSource))
    const missing = sources.filter((source) => !have.has(normalSource(source)))
    const extra = offered.filter((source) => !wanted.has(normalSource(source)))
    if (missing.length > 0 || extra.length > 0) {
      findings.push({ kind: 'sources-differ', header, directive, missing, extra })
    }
  }
  for (const [directive, sources] of got) {
    if (!want.has(directive)) {
      findings.push({ kind: 'directive-extra', header, directive, served: sources })
    }
  }
  // Compared above by its first copy, the one browsers enforce; the repeat is named as well,
  // since a later copy that matched `_headers` is exactly what would otherwise hide it.
  for (const directive of duplicateDirectives(served)) {
    findings.push({ kind: 'directive-duplicate', header, directive })
  }
  return findings
}

/**
 * Every expected header against the served ones, in the order `_headers` lists them.
 *
 * @param {ReadonlyMap<string, string>} expected lowercased header name → value
 * @param {{ get(name: string): string | null }} served a response's headers
 */
export function compareHeaders(expected, served) {
  const findings = []
  for (const [name, value] of expected) {
    const got = served.get(name)
    if (name === CSP) {
      findings.push(...comparePolicy(value, got))
      continue
    }
    const header = displayName(name)
    if (got === null) {
      findings.push({ kind: 'header-missing', header, expected: value })
    } else if (got.trim().toLowerCase() !== value.trim().toLowerCase()) {
      findings.push({ kind: 'value-differs', header, expected: value, served: got })
    }
  }
  return findings
}

/** One finding as diff lines: `-` is what `_headers` says and is not served, `+` the reverse. */
function lines(finding) {
  switch (finding.kind) {
    case 'header-missing':
      return [`  - not served (expected: ${finding.expected})`]
    case 'value-differs':
      return [`  - ${finding.expected}`, `  + ${finding.served}`]
    case 'directive-missing':
      return [`  - ${[finding.directive, ...finding.expected].join(' ')}`]
    case 'directive-extra':
      return [`  + ${[finding.directive, ...finding.served].join(' ')}`]
    case 'directive-duplicate':
      return [`  + ${finding.directive} served more than once (browsers enforce the first)`]
    case 'sources-differ':
      return [
        ...(finding.missing.length > 0
          ? [`  - ${finding.directive} ${finding.missing.join(' ')}`]
          : []),
        ...(finding.extra.length > 0
          ? [`  + ${finding.directive} ${finding.extra.join(' ')}`]
          : []),
      ]
  }
}

/**
 * The findings as a readable diff, grouped under each header in the order they were found.
 *
 * @param {readonly object[]} findings from {@link compareHeaders} or {@link comparePolicy}
 * @returns {string[]}
 */
export function formatFindings(findings) {
  const byHeader = new Map()
  for (const finding of findings) {
    byHeader.set(finding.header, [...(byHeader.get(finding.header) ?? []), ...lines(finding)])
  }
  return [...byHeader].flatMap(([header, diff]) => [header, ...diff])
}

/**
 * Script types a browser executes: no type at all, `module`, and the JavaScript MIME type
 * essences (WHATWG MIME Sniffing §4.6). Anything else, such as `application/ld+json`, is data.
 */
const EXECUTABLE = new Set([
  '',
  'module',
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
])

/**
 * A `<script>` element: the opening tag's attributes, read so that a `>` inside a quoted value
 * does not end the tag, then the body up to `</script` followed by whitespace, `/` or `>`, as
 * HTML closes it.
 */
const SCRIPT = /<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi

/** One attribute: its name, then an optional value, quoted or not. */
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

/** The attributes of an opening tag by lowercased name; the first copy wins, as in HTML. */
function attributesOf(source) {
  const attributes = new Map()
  for (const [, name, double, single, bare] of source.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase()
    if (!attributes.has(key)) attributes.set(key, double ?? single ?? bare ?? '')
  }
  return attributes
}

/**
 * The bodies of the inline scripts in a served page: those without a `src`, of a type the
 * browser runs.
 *
 * The built shell has none, and `script-src 'self'` would block any that appeared. One showing
 * up live means something between the build and the browser edited the page. Cloudflare's
 * JavaScript Detections does that whenever the shell is served without
 * `Cache-Control: no-transform`.
 *
 * A pattern, not a parser. It reads the shell Vite writes, not arbitrary HTML, but it reads
 * attributes and closing tags the way HTML does, so a check that passes means what it says.
 *
 * @param {string} html the page as served
 * @returns {string[]}
 */
export function inlineScripts(html) {
  const found = []
  for (const [, source, body] of html.matchAll(SCRIPT)) {
    const attributes = attributesOf(source)
    if (attributes.has('src')) continue
    const type = (attributes.get('type') ?? '').trim().toLowerCase()
    if (EXECUTABLE.has(type)) found.push(body)
  }
  return found
}
