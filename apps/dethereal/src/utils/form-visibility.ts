/**
 * Which class-template fields the class form shows for an element's values, read from the template's uischema
 * the way the platform's form renderer (JSON Forms 3.9) reads it.
 *
 * Only the rule shapes the catalogue uses are read: a `SHOW` or `HIDE` rule on a Control, or on a VerticalLayout,
 * HorizontalLayout or Group (which then applies to every Control under it), whose condition is
 * `{ scope: "#/properties/<key>", schema: { const: v } | { enum: [v, …] } }` with plain values, and an optional
 * boolean `failWhenUndefined`. Such a condition holds when the element's own value at `<key>` equals one of the
 * values; a missing key never does, as JSON Forms' schema check never accepts it. `ENABLE`, `DISABLE`, `READONLY`
 * and `WRITABLE` change no visibility. Each rule reads the data, not whether its controlling field is itself shown.
 *
 * A rule on the root is read as on any element: a root layout's rule applies to every field under it.
 *
 * Fail-safe: a field is left to count whenever anything about its rules is not read — another rule or condition
 * shape, a rule on a Category or a Categorization, a scope that is not one plain key, a condition on null, "" or a
 * string with leading or trailing whitespace, an enum of more than 256 values, two Controls for the field or none, a
 * uischema that cannot be walked.
 * A field is only ever left out because of rules read in full.
 */

/** One rule on a field's path: the controlling key, the values that meet its condition, and what meeting it does. */
export interface FieldRule {
  key: string
  values: ReadonlyArray<string | number | boolean>
  /** True for `SHOW` (shown only while the condition holds), false for `HIDE` (hidden while it holds). */
  show: boolean
}

/** The rules of each field that has any, all read; a field not in the map is always shown. */
export type FormVisibility = ReadonlyMap<string, readonly FieldRule[]>

const VISIBILITY_LAYOUTS = new Set(['VerticalLayout', 'HorizontalLayout', 'Group'])
const NO_VISIBILITY = new Set(['ENABLE', 'DISABLE', 'READONLY', 'WRITABLE'])
const CONDITION_KEYS = new Set(['scope', 'schema', 'failWhenUndefined'])
/**
 * A scope naming one top-level key. JSON Forms reads a scope's data path split on dots, so a key holding a dot (or
 * other path syntax) is not read as that key there: such a scope is left unread here.
 */
const PLAIN_SCOPE = /^#\/properties\/([^/~.[\]"'\\]+)$/
/** Deeper than any form; a deeper uischema is not walked, and every field counts. */
const MAX_DEPTH = 32
/** More values than any rule lists; a longer enum is not read, and its fields count. */
const MAX_VALUES = 256

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/**
 * A value a condition is read with. Not null, "" or a string with leading or trailing whitespace: the review hash reads
 * null and "" as no answer and trims strings, so a rule on one of those could change the counts while the hash stays.
 */
const isPlain = (v: unknown): v is string | number | boolean =>
  (typeof v === 'string' && v !== '' && v.trim() === v) || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))

/** A rule as read: a field rule, `'none'` when it changes no visibility, or `null` when it is not read. */
function readRule(rule: unknown, elementType: unknown): FieldRule | 'none' | null {
  if (!isRecord(rule)) return null
  if (typeof rule.effect === 'string' && NO_VISIBILITY.has(rule.effect)) return 'none'
  if (rule.effect !== 'SHOW' && rule.effect !== 'HIDE') return null
  if (elementType !== 'Control' && !(typeof elementType === 'string' && VISIBILITY_LAYOUTS.has(elementType))) return null
  const c = rule.condition
  if (!isRecord(c) || !Object.keys(c).every((k) => CONDITION_KEYS.has(k))) return null
  if (c.failWhenUndefined !== undefined && typeof c.failWhenUndefined !== 'boolean') return null
  const key = typeof c.scope === 'string' ? PLAIN_SCOPE.exec(c.scope)?.[1] : undefined
  const schema = c.schema
  if (!key || !isRecord(schema) || Object.keys(schema).length !== 1) return null
  let values: Array<string | number | boolean>
  if (Object.hasOwn(schema, 'const') && isPlain(schema.const)) values = [schema.const]
  else if (Array.isArray(schema.enum) && schema.enum.length > 0 && schema.enum.length <= MAX_VALUES && schema.enum.every(isPlain)) values = schema.enum
  else return null
  return { key, values, show: rule.effect === 'SHOW' }
}

/**
 * The visibility of `fields` under `uischema`: undefined when the uischema cannot be walked or no field has a rule
 * read in full, so every field counts.
 */
export function formVisibility(uischema: unknown, fields: readonly string[]): FormVisibility | undefined {
  if (!isRecord(uischema)) return undefined
  // Each field's Controls: how many, and the rules on the first one's path (null: a rule on the path is not read).
  const controls = new Map<string, { count: number; first: FieldRule[] | null }>()
  let walkable = true
  const walk = (el: unknown, path: FieldRule[] | null, depth: number): void => {
    if (!walkable || !isRecord(el)) return
    if (depth > MAX_DEPTH) { walkable = false; return }
    let own = path
    if (own && Object.hasOwn(el, 'rule')) {
      const rule = readRule(el.rule, el.type)
      own = rule === null ? null : rule === 'none' ? own : [...own, rule]
    }
    if (el.type === 'Control' && typeof el.scope === 'string' && el.scope.startsWith('#/properties/')) {
      const key = PLAIN_SCOPE.exec(el.scope)?.[1] ?? el.scope.slice('#/properties/'.length).split('/')[0]!
      const plain = PLAIN_SCOPE.test(el.scope)
      const seen = controls.get(key)
      if (seen) seen.count++
      else controls.set(key, { count: 1, first: plain ? own : null })
    }
    if (Object.hasOwn(el, 'elements')) {
      if (!Array.isArray(el.elements)) { walkable = false; return }
      for (const child of el.elements) walk(child, own, depth + 1)
    }
  }
  walk(uischema, [], 0)
  if (!walkable) return undefined
  const out = new Map<string, readonly FieldRule[]>()
  for (const field of fields) {
    const found = controls.get(field)
    const rules = found?.count === 1 ? found.first : null
    if (rules && rules.length > 0) out.set(field, rules)
  }
  return out.size > 0 ? out : undefined
}

/** Whether a field with these rules is shown for `values`: every rule on its path leaves it shown. */
export function isShown(rules: readonly FieldRule[] | undefined, values: Record<string, unknown>): boolean {
  return !rules || rules.every((r) => (Object.hasOwn(values, r.key) && r.values.some((v) => v === values[r.key])) === r.show)
}

/** The template fields the class form shows for `values`, in template order: every field when it has no visibility. */
export function shownFields(template: { fields: readonly string[]; visibility?: FormVisibility }, values: Record<string, unknown>): string[] {
  const { visibility } = template
  return visibility ? template.fields.filter((f) => isShown(visibility.get(f), values)) : [...template.fields]
}
