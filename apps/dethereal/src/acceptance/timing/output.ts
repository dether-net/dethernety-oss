/**
 * What the timing script may write: an allow-list of keys, each with the shape of value it takes. Timings, counts,
 * class and model ids, the knowledge graph's regime, the platform version and the time; nothing else. A rule, a guide
 * or a name with a space or punctuation in it can't pass, nor can a negative number or a number written as text: the
 * check runs on every object before it is written or printed, and a failure stops the script. Ids come only from the
 * script's own input files.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/
const LABEL = /^[a-z0-9_-]{1,16}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/
const REGIMES = new Set(['module_not_loaded', 'not_entitled', 'no_data', 'kg_present', 'not_run'])
const CLASS_TYPES = new Set(['component', 'boundary', 'dataflow', 'data'])

type Check = (v: unknown) => boolean
const num: Check = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9
const bool: Check = (v) => typeof v === 'boolean'
const str = (re: RegExp): Check => (v) => typeof v === 'string' && re.test(v)
const oneOf = (set: ReadonlySet<string>): Check => (v) => typeof v === 'string' && set.has(v)

/** Each key the output may hold, and the value it takes; an object or an array is walked instead. */
const KEYS: Readonly<Record<string, Check | 'walk'>> = {
  kind: (v) => v === 'plan-timing',
  version: (v) => v === 1,
  started_at: str(ISO),
  platform_version: str(VERSION),
  regime_before: oneOf(REGIMES),
  regime_after: oneOf(REGIMES),
  plan: 'walk',
  export: 'walk',
  verdict: 'walk',
  // plan.<model>
  A3: 'walk',
  A5: 'walk',
  classes: num,
  sequential: 'walk',
  concurrent: 'walk',
  runs: 'walk',
  per_class: 'walk',
  class_id: str(ID),
  class_type: oneOf(CLASS_TYPES),
  class_ms: num,
  rules_ms: num,
  rules: num,
  sequential_ms: num,
  concurrent_ms: num,
  failed: num,
  class_failed: num,
  failures: num,
  valid: bool,
  logs_suppressed: num,
  // summaries
  n: num,
  p50_ms: num,
  p90_ms: num,
  max_ms: num,
  // export
  sizes: 'walk',
  label: str(LABEL),
  model_id: str(ID),
  elements: num,
  summary: 'walk',
  runs_ms: 'walk',
  fit: 'walk',
  a: num,
  b: num,
  budget: 'walk',
  a_ms: num,
  per_element_ms: num,
  margin: num,
  // verdict
  plan_p90_ms: num,
  under_5s: bool,
  decided_by: oneOf(new Set(['A3', 'A5'])),
}

/** Why the value can't be written, or null. Arrays hold numbers or objects only. */
export function outputRefusal(value: unknown, at = '$'): string | null {
  if (Array.isArray(value)) {
    for (const [i, x] of value.entries()) {
      const r = typeof x === 'number' ? (num(x) ? null : `${at}[${i}]`) : outputRefusal(x, `${at}[${i}]`)
      if (r) return r
    }
    return null
  }
  if (!value || typeof value !== 'object') return at
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const rule = Object.hasOwn(KEYS, k) ? KEYS[k] : undefined
    if (rule === undefined) return `${at}: a key outside the allow-list`
    if (rule === 'walk') {
      const r = outputRefusal(v, `${at}.${k}`)
      if (r) return r
    } else if (!rule(v)) return `${at}.${k}`
  }
  return null
}

/** The output as text, or a throw naming where it fails (never the value). */
export function checkedOutput(value: unknown): string {
  const refusal = outputRefusal(value)
  if (refusal) throw new Error(`timing output refused at ${refusal}`)
  return `${JSON.stringify(value, null, 2)}\n`
}
