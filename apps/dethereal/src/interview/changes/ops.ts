/**
 * The change set's ops: what an interview turn may ask the server to write into the model's local files. Each op is a
 * flat, strict object (an unknown key is refused), and every bound is checked here, before anything is read: the op
 * count, ids, strings, positions and values. The change set arrives from an auto-approved tool, so it is untrusted
 * input throughout.
 */
import { z } from 'zod'
import { ORIGIN_LEVELS } from '@dethernety/dt-core'
import { FLOOR_KEYS } from '../../utils/gates.js'
import { fold } from '../util.js'

export const MAX_OPS = 500
export const MAX_ELEMENTS = 5000
export const MAX_DEPTH = 32
export const MAX_ERRORS = 20
const NAME_MAX = 200
const DESCRIPTION_MAX = 4000
const POSITION_MAX = 1e6
const VALUE_TEXT_MAX = 2000
const VALUE_LIST_MAX = 256
const LIST_TEXT_MAX = 500
const LIST_MAX = 50
/** At most this many carriers named by one data item op. */
const CARRIERS_MAX = 500

/** The attribute-file charset; names that are object-prototype keys are refused as ids. */
export const ELEMENT_ID = /^[A-Za-z0-9_-]{1,256}$/
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])
/** An id a file may be named by: the charset, and never a name the object prototype holds. */
export const isFileId = (id: string): boolean => ELEMENT_ID.test(id) && !RESERVED_IDS.has(id)

// Control, format, private-use and default-ignorable characters, line and paragraph separators, and lone surrogates.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{D800}-\u{DFFF}]/u
// The same, with a line feed allowed (descriptions).
// eslint-disable-next-line no-control-regex -- the control characters are what it refuses
const INVISIBLE_BUT_LF = /[\u{0}-\u{9}\u{B}-\u{1F}\u{7F}-\u{9F}\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{D800}-\u{DFFF}]/u

export const SENSITIVITY_LEVELS = ['public', 'internal', 'confidential', 'restricted'] as const
export const ZONES = ['UNTRUSTED', 'PUBLIC', 'EXPOSED', 'INTERNAL', 'RESTRICTED', 'VENDOR'] as const
export const HANDLES = ['top', 'right', 'bottom', 'left'] as const

const id = z
  .string()
  .regex(ELEMENT_ID, 'takes an id (letters, digits, _ and hyphens, at most 256)')
  .refine((s) => !RESERVED_IDS.has(s), 'is a reserved name')
const text = (max: number) => z.string().min(1).max(max).refine((s) => !INVISIBLE.test(s), 'holds a control or invisible character')
const prose = (max: number) => z.string().max(max).refine((s) => !INVISIBLE_BUT_LF.test(s), 'holds a control or invisible character')
const coordinate = z.number().finite().min(-POSITION_MAX).max(POSITION_MAX)
const textList = (items: number, each: number) => z.array(text(each)).max(items)

const elementUpsert = z.strictObject({
  op: z.literal('element.upsert'),
  id,
  kind: z.enum(['component', 'boundary', 'external_entity']),
  name: text(NAME_MAX),
  description: prose(DESCRIPTION_MAX).optional(),
  component_type: z.enum(['PROCESS', 'STORE']).optional(),
  parent: id.optional(),
  position: z.strictObject({ x: coordinate, y: coordinate }).optional(),
  zone: z.enum(ZONES).nullable().optional(),
  domains: textList(16, 64).optional(),
  crown_jewel: z.boolean().optional(),
})

const flowUpsert = z.strictObject({
  op: z.literal('flow.upsert'),
  id,
  name: text(NAME_MAX),
  source: id,
  target: id,
  description: prose(DESCRIPTION_MAX).optional(),
  source_handle: z.enum(HANDLES).optional(),
  target_handle: z.enum(HANDLES).optional(),
})

const dataItemUpsert = z.strictObject({
  op: z.literal('data_item.upsert'),
  id,
  name: text(NAME_MAX),
  description: prose(DESCRIPTION_MAX).optional(),
  sensitivity: z.enum(SENSITIVITY_LEVELS).optional(),
  regulatory_flags: textList(LIST_MAX, NAME_MAX).optional(),
  is_credential: z.boolean().optional(),
  origin: z.enum(ORIGIN_LEVELS).optional(),
  carried_by: z.array(id).max(CARRIERS_MAX).optional(),
})

/** A floor value: typed as the floor key wants it, never null or empty (clears are the server's own). */
const floorValue = z.union([text(VALUE_TEXT_MAX), z.boolean(), z.array(text(VALUE_TEXT_MAX)).min(1).max(VALUE_LIST_MAX)])

const attributesSet = z.strictObject({
  op: z.literal('attributes.set'),
  element_id: id,
  field: z.string().regex(/^[a-z_]{1,64}$/, 'not a field key'),
  value: floorValue,
  /** A provider's default, recorded as such (with `provider`); absent, the person's answer. Checked at the parse. */
  basis: z.string().max(64).optional(),
  provider: z.string().max(64).optional(),
})
/** The provider a default comes from, as a token: a change op's, and a class-check answer's. */
export const PROVIDER = /^[A-Za-z0-9_.:-]{1,64}$/

/** Each scope key a change set may write, with its own type. `activeModules` is derived by the server: never written. */
export const SCOPE_VALUES = {
  depth: z.enum(['architecture', 'design', 'implementation']),
  modeling_intent: z.enum(['initial', 'security_review', 'compliance', 'incident_response']),
  compliance_drivers: textList(LIST_MAX, LIST_TEXT_MAX),
  exclusions: textList(LIST_MAX, LIST_TEXT_MAX),
  trust_assumptions: textList(LIST_MAX, LIST_TEXT_MAX),
  system_name: text(NAME_MAX),
  description: prose(DESCRIPTION_MAX),
  crown_jewels: textList(LIST_MAX, NAME_MAX),
  adversary_classes: textList(20, 64),
  crown_jewel_elements: z
    .record(text(NAME_MAX).refine((s) => !RESERVED_IDS.has(s), 'a reserved name'), z.array(id).max(MAX_ELEMENTS))
    .refine((r) => Object.keys(r).length <= LIST_MAX, 'too many crown jewels'),
} as const
export type ScopeKey = keyof typeof SCOPE_VALUES
/** The scope keys the platform holds: a change to one is the model's own. */
export const SYNCED_SCOPE: ReadonlySet<string> = new Set(['depth', 'modeling_intent', 'compliance_drivers', 'exclusions', 'trust_assumptions'])

const scopeSet = z.strictObject({ op: z.literal('scope.set'), key: z.enum(Object.keys(SCOPE_VALUES) as [ScopeKey, ...ScopeKey[]]), value: z.unknown() })

const OPS = z.discriminatedUnion('op', [
  elementUpsert,
  z.strictObject({ op: z.literal('element.remove'), id }),
  flowUpsert,
  z.strictObject({ op: z.literal('flow.remove'), id }),
  dataItemUpsert,
  z.strictObject({ op: z.literal('data_item.remove'), id }),
  z.strictObject({ op: z.literal('class.set'), element_id: id, class_id: id }),
  attributesSet,
  scopeSet,
  z.strictObject({ op: z.literal('manifest.set'), name: text(NAME_MAX).optional(), description: prose(DESCRIPTION_MAX).optional() }),
])

export type Op = z.infer<typeof OPS>
export type ElementUpsert = z.infer<typeof elementUpsert>
export type FlowUpsert = z.infer<typeof flowUpsert>
export type DataItemUpsert = z.infer<typeof dataItemUpsert>

/** Every code a change set refuses with, for the workflow and its tests to read instead of a copy. */
export const CHANGE_SET_REFUSALS = [
  // the ops
  'changes_invalid', 'too_many_ops', 'op_invalid', 'not_a_floor_key', 'remove_and_upsert', 'removed_in_set',
  // the folder and its files
  'outside_project', 'not_model_dir', 'folder_not_allowed', 'folder_not_empty', 'folder_changed', 'folder_io', 'manifest_required',
  'file_unreadable', 'file_too_large', 'attribute_file_legacy',
  // the model
  'id_case_collision', 'kind_changed', 'parent_not_found', 'boundary_cycle', 'flow_end_not_found',
  'carrier_not_found', 'element_not_found', 'boundary_not_empty', 'duplicate_id', 'schema_invalid', 'model_too_large',
  'model_too_deep', 'part_too_large',
  // classes and values
  'class_unresolvable', 'class_type_mismatch', 'too_many_classes', 'not_signed_in', 'stub_failed', 'class_required',
  'value_not_server_owned', 'files_changed', 'excepted_by_fact', 'basis_invalid',
  // time and saves
  'deadline', 'push_running', 'save_unfinished',
] as const
export type ChangeSetRefusal = (typeof CHANGE_SET_REFUSALS)[number]

/** A refusal: the op's index (or null for the set as a whole), a code, and what to fix. */
export interface OpError {
  index: number | null
  code: ChangeSetRefusal
  message: string
  /**
   * For an op the schema refuses: its unknown, missing and expected keys, so the agent can correct it. Key names
   * only, never a value: the schema's own keys, and the input's keys shaped like names.
   */
  detail?: string
  /** The element ids the refusal is about, as the files hold them. */
  elements?: string[]
}

export class ChangeRefused extends Error {
  constructor(readonly errors: OpError[]) {
    super(errors.map((e) => `${e.index === null ? '' : `op ${e.index}: `}${e.code}`).join('; '))
    this.name = 'ChangeRefused'
  }
}

const VALUE_TYPE: Record<string, 'string' | 'boolean' | 'string[]'> = FLOOR_KEYS as Record<string, 'string' | 'boolean' | 'string[]'>

function valueTypeOf(v: unknown): 'string' | 'boolean' | 'string[]' {
  return typeof v === 'boolean' ? 'boolean' : Array.isArray(v) ? 'string[]' : 'string'
}

/** The op fields that hold one element id, and those that hold a list of them. */
const ID_FIELDS = ['id', 'parent', 'source', 'target', 'element_id'] as const
const ID_LIST_FIELDS = ['carried_by'] as const

/**
 * The raw change set with every element id it names translated (the turn maps ids the agent knows to the ones the
 * files hold after a push's remap; `translate` returns the id itself for a new element). Runs before the ops are
 * checked: anything not shaped like an op is passed on as it is, for `parseOps` to refuse. Class ids are not element
 * ids and are left alone; the scope's crown-jewel element ids are translated.
 */
export function mapOpIds(changes: unknown, translate: (id: string) => string): unknown {
  if (!Array.isArray(changes)) return changes
  const one = (v: unknown) => (typeof v === 'string' ? translate(v) : v)
  return changes.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
    const op = { ...(raw as Record<string, unknown>) }
    for (const f of ID_FIELDS) if (Object.hasOwn(op, f)) op[f] = one(op[f])
    for (const f of ID_LIST_FIELDS) if (Array.isArray(op[f])) op[f] = (op[f] as unknown[]).map(one)
    if (op.op === 'scope.set' && op.key === 'crown_jewel_elements' && op.value && typeof op.value === 'object' && !Array.isArray(op.value)) {
      op.value = Object.fromEntries(Object.entries(op.value as Record<string, unknown>).map(([k, ids]) => [k, Array.isArray(ids) ? ids.map(one) : ids]))
    }
    return op
  })
}

/** The other elements an op names (not its own id). */
function referencedIds(op: Op): string[] {
  switch (op.op) {
    case 'element.upsert':
      return op.parent ? [op.parent] : []
    case 'flow.upsert':
      return [op.source, op.target]
    case 'data_item.upsert':
      return op.carried_by ?? []
    case 'class.set':
    case 'attributes.set':
      return [op.element_id]
    default:
      return []
  }
}

/** Each op's keys as the schema defines them, the required ones first. */
const OP_KEYS: ReadonlyMap<string, { required: string[]; all: string[] }> = new Map(
  OPS.options.map((o) => {
    const shape = o.shape as Record<string, z.ZodType>
    const all = Object.keys(shape)
    const required = all.filter((k) => !shape[k]!.safeParse(undefined).success)
    return [String((shape.op as z.ZodLiteral<string>).value), { required, all: [...required, ...all.filter((k) => !required.includes(k))] }]
  }),
)
/** An input key that may be named back: a plain key name, never free text. */
const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/**
 * What an op the schema refused should change, by key name only: the keys it holds that its op does not take, the
 * required keys it lacks, and the keys its op takes. For an unknown or missing `op`, the ops there are.
 */
export function opKeyDetail(entry: unknown): string {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'an op is an object'
  const keys = Object.keys(entry)
  const op = (entry as Record<string, unknown>).op
  const known = typeof op === 'string' ? OP_KEYS.get(op) : undefined
  if (!known) return `unknown op; expected op one of ${[...OP_KEYS.keys()].join(', ')}`
  const named = (list: string[]) => list.map((k) => `'${k}'`).join(', ')
  const unknown = keys.filter((k) => !known.all.includes(k))
  const shown = unknown.filter((k) => KEY_NAME.test(k)).slice(0, 10)
  const unnamed = unknown.length - shown.length
  const missing = known.required.filter((k) => !keys.includes(k))
  const parts = [
    ...(unknown.length ? [`unknown key${unknown.length === 1 ? '' : 's'} ${[named(shown), unnamed ? `${unnamed} more` : ''].filter(Boolean).join(', ')}`] : []),
    ...(missing.length ? [`missing ${missing.join(', ')}`] : []),
    `${String(op)} takes ${known.required.join(', ')}${known.all.length > known.required.length ? ` (optional: ${known.all.filter((k) => !known.required.includes(k)).join(', ')})` : ''}`,
  ]
  return parts.join('; ')
}

/** A value the schema itself offers, as a detail may name it. */
const OFFERED = /^[A-Za-z0-9_]{1,64}$/
/** Text a detail may carry as it is: the words a turn returns (turn.ts). */
const DETAIL_SAFE = /^[A-Za-z0-9_ ,;:'().]{1,200}$/
/** What a key's refusal adds: the way out for a type the op does not take there. */
const KEY_HINT: Readonly<Record<string, string>> = {
  component_type: '; an outside party is kind external_entity, with no component_type',
}

/**
 * For an op whose keys are right but one value is not: that key, by name, and what it takes — the schema's own values,
 * type or bound, never the input's value. Null when a key is unknown or missing (`opKeyDetail` says those).
 */
export function opValueDetail(entry: unknown, issue: z.core.$ZodIssue | undefined): string | null {
  if (!issue || !entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const known = OP_KEYS.get(String((entry as Record<string, unknown>).op))
  if (!known) return null
  const keys = Object.keys(entry)
  if (keys.some((k) => !known.all.includes(k)) || known.required.some((k) => !keys.includes(k))) return null
  const path = issue.path
  if (path.length === 0 || !path.every((p) => typeof p === 'number' || (typeof p === 'string' && KEY_NAME.test(p)))) return null
  const key = path.map(String).join('.')
  const hint = KEY_HINT[String(path[0])] ?? ''
  const what = (() => {
    switch (issue.code) {
      case 'invalid_value': {
        const values = issue.values.map(String)
        return values.length > 0 && values.every((v) => OFFERED.test(v)) ? `takes ${values.length === 1 ? values[0] : `one of ${values.join(', ')}`}` : null
      }
      case 'invalid_type':
        return OFFERED.test(String(issue.expected)) ? `takes a ${String(issue.expected)}` : null
      case 'too_big':
        return `takes at most ${Number(issue.maximum)}${issue.origin === 'string' ? ' characters' : issue.origin === 'array' ? ' items' : ''}`
      case 'too_small':
        return `takes at least ${Number(issue.minimum)}${issue.origin === 'string' ? ' characters' : issue.origin === 'array' ? ' items' : ''}`
      case 'invalid_format':
      case 'custom':
        return DETAIL_SAFE.test(issue.message) ? issue.message : null
      default:
        return null
    }
  })()
  return `${key} ${what ?? 'is not a value it takes'}${hint}`
}

/** The ops, checked one by one: every error up to `MAX_ERRORS`, each with its index. */
export function parseOps(raw: unknown): Op[] {
  const errors: OpError[] = []
  const push = (e: OpError) => {
    if (errors.length < MAX_ERRORS) errors.push(e)
  }
  if (!Array.isArray(raw) || raw.length === 0) throw new ChangeRefused([{ index: null, code: 'changes_invalid', message: 'changes must be a list of 1 to 500 ops' }])
  if (raw.length > MAX_OPS) throw new ChangeRefused([{ index: null, code: 'too_many_ops', message: `at most ${MAX_OPS} ops in one turn; send a larger part in several turns` }])
  const ops: Op[] = []
  const indexes: number[] = []
  raw.forEach((entry, index) => {
    const parsed = OPS.safeParse(entry)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return push({ index, code: 'op_invalid', message: `${issue?.path.join('.') || 'op'}: ${issue?.message ?? 'invalid'}`, detail: opValueDetail(entry, issue) ?? opKeyDetail(entry) })
    }
    const op = parsed.data
    if (op.op === 'attributes.set') {
      const want = VALUE_TYPE[op.field]
      if (!Object.prototype.hasOwnProperty.call(VALUE_TYPE, op.field) || want === undefined) return push({ index, code: 'not_a_floor_key', message: `${op.field} is not a floor key` })
      if (valueTypeOf(op.value) !== want) return push({ index, code: 'op_invalid', message: `${op.field} takes a ${want}`, detail: `value of ${op.field} takes a ${want === 'string[]' ? 'list of strings' : want}` })
      if ((op.basis !== undefined || op.provider !== undefined) && (op.basis !== 'provider_default' || op.provider === undefined || !PROVIDER.test(op.provider))) {
        return push({ index, code: 'basis_invalid', message: 'a basis is provider_default, with the provider\'s token' })
      }
    }
    if (op.op === 'scope.set') {
      const checked = SCOPE_VALUES[op.key].safeParse(op.value)
      if (!checked.success) return push({ index, code: 'op_invalid', message: `scope ${op.key}: ${checked.error.issues[0]?.message ?? 'invalid'}`, detail: `value of scope key ${op.key} is not one it takes` })
      ops.push({ ...op, value: checked.data })
      indexes.push(index)
      return
    }
    ops.push(op)
    indexes.push(index)
  })
  // An id this set removes may not be upserted or named by another op of the set: the order would decide the result,
  // and a retry over a partly written set could not land where a clean run does.
  const upserted = new Set<string>()
  const removed = new Set<string>()
  for (const op of ops) {
    if (op.op.endsWith('.upsert')) upserted.add(fold((op as { id: string }).id))
    if (op.op.endsWith('.remove')) removed.add(fold((op as { id: string }).id))
  }
  ops.forEach((op, i) => {
    const index = indexes[i]!
    if (op.op.endsWith('.remove') && upserted.has(fold((op as { id: string }).id))) {
      return push({ index, code: 'remove_and_upsert', message: 'an id is both removed and upserted in this set' })
    }
    const named = referencedIds(op).filter((id) => removed.has(fold(id)))
    if (named.length > 0) push({ index, code: 'removed_in_set', message: `${named[0]} is removed by this set; send the change without it` })
  })
  if (errors.length > 0) throw new ChangeRefused(errors)
  return ops
}
