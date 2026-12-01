/**
 * A class guide without its `security_impact` text.
 *
 * A guide's `security_impact` says how a field's value bears on the findings. It is not the user's data, and it never
 * leaves the server: not to the agent, and not to the model folder. get_class_guide copies only the fields it lists;
 * every other place that passes a guide on — the class cache, get_classes — passes it through this.
 */

/** The withheld key, in any spelling: `security_impact`, `securityImpact`, `Security-Impact`. */
const isWithheld = (key: string): boolean => key.toLowerCase().replace(/[^a-z]/g, '') === 'securityimpact'

/** Most nesting a guide is walked to; anything deeper is dropped. */
const MAX_DEPTH = 32

function strip(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return null
  if (Array.isArray(value)) return value.map((v) => strip(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (isWithheld(key)) continue
    // Defined, not assigned: a `__proto__` key stays a key instead of becoming the prototype.
    Object.defineProperty(out, key, { value: strip(v, depth + 1), enumerable: true, writable: true, configurable: true })
  }
  return out
}

/**
 * A deep copy of the guide with every `security_impact` key removed, in any spelling and at any depth. A guide given
 * as text is read as JSON first; text that is not JSON is dropped (null), since what it holds cannot be checked. A
 * missing guide stays missing. The input is never changed.
 */
export function withoutSecurityImpact(guide: unknown): unknown {
  if (guide === undefined || guide === null) return guide
  if (typeof guide === 'string') {
    if (guide.trim() === '') return guide
    try {
      return strip(JSON.parse(guide), 0)
    } catch {
      return null
    }
  }
  return strip(guide, 0)
}
