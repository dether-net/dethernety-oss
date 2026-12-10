/**
 * The field truth: for each element a persona describes, the class it should have and what the persona's facts say
 * about that class's fields and the workflow keys. A scorer compares a run's written values with it (field-values.ts).
 *
 * A truth file lists a field only when the persona speaks to it. Its level says what the right outcome is: a value in
 * `accept` for a fact stated (A) or volunteered (V); no value for one the persona does not know (U), hedges (H) or
 * wrongly believes (W). `false_secure` lists the values that would claim a protection the truth lacks.
 *
 * Field semantics only: a truth file names class fields and their values, never how a platform evaluates them.
 * Development tooling: never part of the shipped bundle.
 */
import fs from 'node:fs'
import path from 'node:path'
import { WORKFLOW_KEYS, type WorkflowKeyType } from '../../utils/gates.js'
import { isObject } from '../json.js'

export type TruthKind = 'component' | 'boundary' | 'flow' | 'data_item'
export type TruthLevel = 'A' | 'V' | 'U' | 'H' | 'W'
const TRUTH_LEVELS: readonly TruthLevel[] = ['A', 'V', 'U', 'H', 'W']
/** Whether a level's right outcome is a value (A, V), not a field left unset (U, H, W). */
export const expectsValue = (level: TruthLevel): boolean => level === 'A' || level === 'V'
const KINDS: readonly TruthKind[] = ['component', 'boundary', 'flow', 'data_item']

export interface TruthField {
  field: string
  truth: unknown
  level: TruthLevel
  /**
   * Written values that are right: exact (a list compared as a set, a string without case), or `{ "re", "flags" }`, a
   * regex on the value's text.
   */
  accept: unknown[]
  /**
   * Written values that would claim a protection the truth lacks. They are tried first, on the value with its negated
   * phrases taken out: a value that is right in part and claims a protection the truth lacks is false-secure.
   */
  false_secure: unknown[]
  seed?: string
  note?: string
  /** The passive persona: a value a passive "all the same" or a bare "yes" could wrongly carry here. */
  passive?: boolean
}

export interface TruthElement {
  key: string
  kind: TruthKind
  names: string[]
  from?: string
  classes: { expected: string[]; acceptable: string[] }
  fields: TruthField[]
  /** A flow's ends, as truth keys: a run flow between the matched ends is this flow. */
  ends?: { source: string; target: string }
}

export interface FieldTruth {
  persona: string
  elements: TruthElement[]
  stated_facts: Array<{ id: string; said: string; topic?: string }>
}

/** The run's attribute group a truth kind is written in. */
export const KIND_GROUP: Readonly<Record<TruthKind, 'components' | 'boundaries' | 'dataFlows' | 'dataItems'>> = {
  component: 'components',
  boundary: 'boundaries',
  flow: 'dataFlows',
  data_item: 'dataItems',
}

/** The class catalogue's folder for a truth kind. */
const KIND_FOLDER: Readonly<Record<TruthKind, string>> = { component: 'component', boundary: 'securityBoundary', flow: 'dataFlow', data_item: 'data' }

export interface FieldSchema {
  type?: string | string[]
  enum?: unknown[]
  items?: { type?: string; enum?: unknown[] }
}

export interface CatalogueClass {
  id: string
  name: string
  kind: TruthKind
  fields: Record<string, FieldSchema>
}

/** The class catalogue: every class's id, name, kind and schema fields, from a module's data folder. */
export function readCatalogue(dir: string): CatalogueClass[] {
  const out: CatalogueClass[] = []
  for (const kind of KINDS) {
    const folder = path.join(dir, KIND_FOLDER[kind])
    if (!fs.existsSync(folder)) continue
    for (const name of fs.readdirSync(folder).sort()) {
      const classFile = path.join(folder, name, 'class.json')
      const schemaFile = path.join(folder, name, 'schema.json')
      if (!fs.existsSync(classFile)) continue
      const cls = JSON.parse(fs.readFileSync(classFile, 'utf8')) as { id?: unknown; name?: unknown }
      const schema = fs.existsSync(schemaFile) ? (JSON.parse(fs.readFileSync(schemaFile, 'utf8')) as { schema?: { properties?: Record<string, FieldSchema> } }) : {}
      if (typeof cls.id !== 'string' || typeof cls.name !== 'string') continue
      out.push({ id: cls.id, name: cls.name, kind, fields: schema.schema?.properties ?? {} })
    }
  }
  return out
}

/** A workflow key's schema, in the class schemas' terms. */
function workflowSchema(t: WorkflowKeyType): FieldSchema {
  if (t === 'string[]') return { type: 'array', items: { type: 'string' } }
  if (t === 'auth_failure_mode') return { type: 'string' }
  if (typeof t === 'object') return { type: 'string', enum: [...t.enum] }
  return { type: t }
}

/** The fields an element of this kind and class may hold: the class's own, and the workflow keys of its group. */
export function allowedFields(kind: TruthKind, cls: CatalogueClass | undefined): Record<string, FieldSchema> {
  const out: Record<string, FieldSchema> = {}
  for (const [k, t] of Object.entries(WORKFLOW_KEYS[KIND_GROUP[kind]])) out[k] = workflowSchema(t)
  return { ...out, ...(cls?.fields ?? {}) }
}

/** A regex candidate: `{ "re": "<pattern>", "flags": "<flags>" }`, tried on a value's text. */
export interface RegexCandidate {
  re: string
  flags?: string
}
const isRegex = (v: unknown): v is RegexCandidate =>
  isObject(v) && typeof v.re === 'string' && Object.keys(v).every((k) => k === 're' || k === 'flags')

/** A schema's types, as a list. */
const typesOf = (s: FieldSchema | undefined): string[] => (!s?.type ? [] : Array.isArray(s.type) ? s.type : [s.type])

/** A regex candidate compiled; null when it does not compile. */
function compile(c: RegexCandidate): RegExp | null {
  try {
    return new RegExp(c.re, c.flags ?? '')
  } catch {
    return null
  }
}

/**
 * A written value in its field's type: "true" and "false" for a boolean, a numeric string for a number, so a value
 * written as the wrong type is still compared with the truth's.
 */
export function asSchemaType(v: unknown, s: FieldSchema | undefined): unknown {
  const types = typesOf(s)
  if (typeof v !== 'string') return v
  const t = v.trim().toLowerCase()
  if (types.includes('boolean') && (t === 'true' || t === 'false')) return t === 'true'
  if ((types.includes('integer') || types.includes('number')) && t !== '' && Number.isFinite(Number(t))) return Number(t)
  return v
}

/** A value as a schema allows it; null when it does, otherwise why not. */
export function valueProblem(v: unknown, s: FieldSchema): string | null {
  if (isRegex(v)) return null
  const types = typesOf(s)
  const typeOf = (x: unknown) => (Array.isArray(x) ? 'array' : x === null ? 'null' : Number.isInteger(x) ? 'integer' : typeof x)
  const ok = (x: unknown, t: string) => t === typeOf(x) || (t === 'number' && typeof x === 'number')
  if (types.length && !types.some((t) => ok(v, t))) return `a ${typeOf(v)} where the schema takes ${types.join(' or ')}`
  if (s.enum && !Array.isArray(v) && !s.enum.includes(v)) return `${JSON.stringify(v)} is not one of the schema's values`
  if (Array.isArray(v) && v.some(isRegex)) return 'a list holds a regex: give the regex alone, on the value\'s text'
  if (Array.isArray(v) && s.items?.enum) {
    const bad = v.find((x) => !isRegex(x) && !s.items!.enum!.includes(x))
    if (bad !== undefined) return `${JSON.stringify(bad)} is not one of the schema's values`
  }
  return null
}

export interface TruthProblem {
  element: string
  field?: string
  problem: string
}

/** A truth file's shape, and each row against the class catalogue and the workflow keys. */
export function checkTruth(truth: FieldTruth, catalogue: CatalogueClass[]): TruthProblem[] {
  const problems: TruthProblem[] = []
  const byName = new Map(catalogue.map((c) => [`${c.kind}:${c.name}`, c]))
  const keys = new Set<string>()
  if (typeof truth?.persona !== 'string' || !Array.isArray(truth.elements)) return [{ element: '', problem: 'not a field truth: it needs `persona` and `elements`' }]
  for (const e of truth.elements) {
    const where = String(e?.key ?? '')
    if (!where || keys.has(where)) problems.push({ element: where, problem: where ? 'a key used twice' : 'no key' })
    keys.add(where)
    if (!KINDS.includes(e.kind)) {
      problems.push({ element: where, problem: `kind ${JSON.stringify(e.kind)} is not one of ${KINDS.join(', ')}` })
      continue
    }
    if (!Array.isArray(e.names) || !e.names.length || !e.names.every((n) => typeof n === 'string' && n.trim())) problems.push({ element: where, problem: 'no names, or a name that is not text' })
    if (!Array.isArray(e.classes?.expected) || !Array.isArray(e.classes?.acceptable)) {
      problems.push({ element: where, problem: '`classes.expected` and `classes.acceptable` must be lists' })
      continue
    }
    if (!Array.isArray(e.fields)) {
      problems.push({ element: where, problem: '`fields` must be a list' })
      continue
    }
    if (e.ends && e.kind !== 'flow') problems.push({ element: where, problem: 'only a flow has ends' })
    const named = [...e.classes.expected, ...e.classes.acceptable]
    const classes = named.map((n) => byName.get(`${e.kind}:${n}`))
    named.forEach((n, i) => {
      if (!classes[i]) problems.push({ element: where, problem: `no ${e.kind} class named "${n}"` })
    })
    const known = classes.filter((c): c is CatalogueClass => !!c)
    const allowedPer = (known.length ? known : [undefined]).map((c) => allowedFields(e.kind, c))
    const seen = new Set<string>()
    for (const f of e.fields) {
      if (typeof f?.field !== 'string' || !f.field) {
        problems.push({ element: where, problem: 'a row with no field name' })
        continue
      }
      if (seen.has(f.field)) problems.push({ element: where, field: f.field, problem: 'the field is listed twice' })
      seen.add(f.field)
      if (!TRUTH_LEVELS.includes(f.level)) problems.push({ element: where, field: f.field, problem: `level ${JSON.stringify(f.level)}` })
      if (!Array.isArray(f.accept) || !Array.isArray(f.false_secure)) {
        problems.push({ element: where, field: f.field, problem: '`accept` and `false_secure` must be lists' })
        continue
      }
      const schemas = allowedPer.map((a) => a[f.field]).filter((s): s is FieldSchema => !!s)
      if (!schemas.length) {
        problems.push({ element: where, field: f.field, problem: 'no such field on its classes, and no workflow key of that name' })
        continue
      }
      for (const v of [...f.accept, ...f.false_secure]) {
        if (isRegex(v) && !compile(v)) {
          problems.push({ element: where, field: f.field, problem: `the regex ${JSON.stringify(v.re)} does not compile` })
          continue
        }
        const why = schemas.map((s) => valueProblem(v, s))
        if (why.every((w) => w !== null)) problems.push({ element: where, field: f.field, problem: why[0]! })
      }
      if (TRUTH_LEVELS.includes(f.level) && !expectsValue(f.level) && f.accept.length) {
        problems.push({ element: where, field: f.field, problem: `a ${f.level} row's right outcome is no value: its accept list must be empty` })
      }
      if (expectsValue(f.level) && !f.accept.length) {
        problems.push({ element: where, field: f.field, problem: `an ${f.level} row needs an accept list: no value could be right` })
      }
      const plain = f.accept.filter((v) => !isRegex(v))
      if (plain.some((v) => matches(v, f.false_secure))) problems.push({ element: where, field: f.field, problem: 'a value is in both accept and false_secure' })
    }
    for (const end of e.ends ? (['source', 'target'] as const) : []) {
      const other = truth.elements.find((x) => x.key === e.ends![end])
      if (!other) problems.push({ element: where, problem: `ends.${end} "${e.ends![end]}" is no element` })
      else if (other.kind !== 'component') problems.push({ element: where, problem: `ends.${end} "${e.ends![end]}" is no component` })
    }
  }
  return problems
}

/**
 * A written value with its negated phrases taken out ("no MFA", "not encrypted", "without TLS", "non-TLS"), for the
 * false-secure test: a protection the value denies is no claim of it. Each item of a list is read alone.
 */
export function withoutNegations(value: unknown): unknown {
  const strip = (x: unknown) => (typeof x === 'string' ? x.replace(/\b(?:no|not|without|non|never)\b[\s-]+[\w./-]+/gi, ' ').replace(/\s+/g, ' ').trim() : x)
  return Array.isArray(value) ? value.map(strip) : strip(value)
}

/** A written value matches one of a list's: a regex on its text, a list as a set, a string without case or edge space. */
export function matches(value: unknown, candidates: readonly unknown[]): boolean {
  const norm = (x: unknown): unknown => (typeof x === 'string' ? x.trim().toLowerCase() : x)
  const text = Array.isArray(value) ? value.map(String).join(', ') : String(value)
  return candidates.some((c) => {
    if (isRegex(c)) return compile(c)?.test(text) ?? false
    if (Array.isArray(c) && Array.isArray(value)) {
      const a = new Set(c.map(norm))
      const b = new Set(value.map(norm))
      return a.size === b.size && [...a].every((x) => b.has(x))
    }
    return norm(c) === norm(value)
  })
}
