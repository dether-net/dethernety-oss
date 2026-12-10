/**
 * The interview's record, `.dethereal/interview-record.json`: the element ids, the values the server wrote (keyed by
 * element id), and the person's shared facts and user groups. The server is its only writer; the file is committed with the model, so on
 * read it is untrusted input:
 * - the parse is strict: exact keys at every level, every value in its shape, ids in the attribute-file charset,
 *   strings capped and free of control characters, no duplicates (ids compared case-folded, since a case-insensitive
 *   filesystem gives two such ids one file);
 * - a refusal names the place by the schema's own keys and indices, never by an id, field or text from the file.
 *
 * It holds no question text, no grouping of questions, no time, and nothing in it is in the order it was said: every
 * list is sorted and keys are written in canonical order, so the same content always gives the same bytes.
 */
import { fold, HEX64, ID64 } from '../util.js'
import { basisSourceValid } from './basis.js'

/** The record's path in the model folder. */
export const RECORD_REL = '.dethereal/interview-record.json'
/** The record's format version. */
export const RECORD_VERSION = 1
/** The record's size cap, on the serialized bytes. */
export const RECORD_MAX_BYTES = 2 * 1024 * 1024
/** Element, flow, fact, group, class and control ids: the attribute-file charset. */
export const RECORD_ID = /^[A-Za-z0-9_-]{1,256}$/
/** The most facts not retracted, and the most groups. */
export const FACTS_MAX = 200
export const GROUPS_MAX = 50
/** The most ids one of a fact's or a group's lists holds: at least the change set's element cap. */
export const FACT_LIST_MAX = 5000
/** Hashes and similar tokens. */
const TOKEN = /^[A-Za-z0-9_.:-]{1,128}$/
/** The longest of the person's words kept (a fact's words, a group's name, an exception's words). */
const WORDS_MAX = 2000
/** The longest of any other string. */
const STRING_MAX = 256
/** The most entries an array value holds. */
const VALUE_ITEMS_MAX = 256

export const FACT_KINDS = ['sign_in', 'service_identity', 'transit', 'at_rest', 'logging', 'reach', 'mechanism'] as const
export const FACT_STATES = ['open', 'confirmed', 'retracted', 'demoted'] as const
export const CERTAINTIES = ['seen', 'told', 'hedged'] as const
/** How an element was confirmed for a fact: carried by its enforcing place, by a bare "yes", or by name. */
export const CONFIRMED_HOW = ['carried', 'bulk', 'named'] as const
/** A transit fact's hops: within one boundary, across boundaries, or with an end outside. */
export const HOP_BUCKETS = ['internal', 'crossing', 'outside'] as const
/** Where a fact's control stands on the platform: not pushed, made by a save, an existing one supported, or not known. */
export const CONTROL_PUSHED = ['none', 'created', 'supported', 'unknown'] as const
/** The most controls a fact holds, and the most fields one control states. */
export const FACT_CONTROLS_MAX = 50
export const CONTROL_FIELDS_MAX = 256
/** The longest control name kept. */
export const CONTROL_NAME_MAX = 200
/** The most class-check answers kept. */
export const ANSWERS_MAX = 5000
/**
 * A class-check line's state for one element: handed to the person and not yet answered, or the person's verdict.
 * `handed:<role>`, `enum:<option>` and `does_not_apply:<reason>` carry the role named, the option picked and the
 * person's reason.
 */
export const VERDICTS = ['open', 'holds', 'doesnt', 'dont_know', 'hedged'] as const
export const VERDICT_PREFIXES = ['handed:', 'enum:', 'does_not_apply:'] as const

export type FactKind = (typeof FACT_KINDS)[number]
export type FactState = (typeof FACT_STATES)[number]
export type Certainty = (typeof CERTAINTIES)[number]
export type ConfirmedHow = (typeof CONFIRMED_HOW)[number]
export type HopBucket = (typeof HOP_BUCKETS)[number]
export type ControlPushed = (typeof CONTROL_PUSHED)[number]

/** A control a fact's mechanism is, as the interview states it: its class, its stated fields, the elements it supports. */
export interface FactControl {
  /** The control's key within the fact */
  key: string
  classId: string
  /** The control's name, as the person gave it */
  name: string
  /** The control class's name and category, as the platform described it: where the control applies follows from them */
  class: { name: string; category?: string }
  /** The elements the save attached it to: what it detaches when `supports` no longer holds them (never an editor's) */
  attached?: string[]
  /** The control's stated fields, each in its JSON type */
  fields: Record<string, FieldValue>
  supports: string[]
  pushed: ControlPushed
  /** The platform control, once a save made or found it */
  controlId?: string
  /** Its platform reference was read from a record this machine could not vouch for: re-checked before any use. */
  quarantined?: true
}

/** A JSON scalar, or a list of them: what a class field holds. */
export type FieldValue = null | boolean | number | string | Array<boolean | number | string>

export interface IdEntry {
  local: string
  platform?: string
}

/** A shared fact: the person's statement of a mechanism, its kind, and the elements it was confirmed for. */
export interface Fact {
  id: string
  kind: FactKind
  /** The person's words, as they gave them */
  words: string
  certainty: Certainty
  state: FactState
  confirmed: Array<{ elementId: string; how: ConfirmedHow }>
  /** The clearly covered elements as the last say-back listed them: what a bare "yes" may confirm */
  shown: string[]
  /** The person's stated differences; `turn`: the turn it was said in, whose id an element's value from it carries */
  exceptions: Array<{ elementId: string; words: string; turn?: string }>
  likely_different: string[]
  /** The element that enforces it, where the person named one */
  enforcing_place?: string
  /** sign_in: the user groups it is about */
  user_groups?: string[]
  /** sign_in: the parts the person named it for, when they named them */
  elements?: string[]
  /** transit: the hops it is about */
  hop_buckets?: HopBucket[]
  /** told: the role or unit it was heard from */
  owner?: string
  /** The fact this one corrects */
  replaces?: string
  /** The controls the fact's mechanism is; omitted while there are none */
  controls?: FactControl[]
  /** Read from a record this machine could not vouch for: it confirms nothing until the person restates it. */
  quarantined?: true
}

/** People who sign in the same way to the same part, as the person names them. */
export interface Group {
  id: string
  name: string
  elements: string[]
}

/**
 * A class-check line answered, or handed out, for one element: keyed by the element and the field, under the class it
 * was asked for. No question text, no question id, no grouping: those stay in the plan, which is never written.
 */
export interface Answer {
  classId: string
  field: string
  elementId: string
  verdict: string
}

/** A value the server wrote. `value` and `sha256` are exclusive. */
export interface RecordValue {
  basis: string
  value?: FieldValue
  sha256?: string
  source: string
  written_by_server: true
  edited?: true
  /**
   * Read from a record this machine could not vouch for: never cleared without the person confirming it. Kept on
   * every later write until the server writes the field again or the person confirms it.
   */
  quarantined?: true
  /**
   * On a value the server cleared (basis `cleared`, value null): the hash of the value it held, so a save can send its
   * explicit null only while the platform still holds that value. A hash is the sha256 of the value's canonical JSON.
   */
  was_sha256?: string
}

export interface InterviewRecord {
  version: typeof RECORD_VERSION
  ids: IdEntry[]
  values: Record<string, Record<string, RecordValue>>
  /** The shared facts; omitted while there are none. */
  facts?: Fact[]
  /** The user groups; omitted while there are none. */
  groups?: Group[]
  /** The class checks handed out and answered; omitted while there are none. */
  answers?: Answer[]
  /** The turn whose fact and group ops the record holds: a retry of it after a partial commit applies them once. */
  facts_turn?: string
  /**
   * The data items whose placement the person confirmed complete: each with the places it was confirmed over (see
   * `PLACE`). A placement whose places differ from the model's now no longer stands.
   */
  placements?: Record<string, { places: string[] }>
  /** The hash of the sidecar's bytes as the server last wrote them; null before it first does. */
  sidecar_sha256: string | null
  /**
   * The interview parts (1–5) whose end turn has committed: interview progress, from which a sign-off's state follows.
   * Omitted while none has.
   */
  parts_reached?: number[]
  /**
   * The check messages put to the person: a plan made again (after a compaction, or a class change) offers only what
   * is left of the messages it announced. Omitted while none was.
   */
  check_messages?: number
  /**
   * Raised by the change set whenever it stages a file: a save clears `unpushed` only if it has not moved since the
   * save began. Server-owned.
   */
  unpushed_gen?: number
  /** The refused save whose refusal a read has already brought in: a read in the refusal mode happens once per save. */
  refusal_read?: string
  /** The save whose edits on the platform a read has taken in (once per save) */
  save_edits_read?: string
  /**
   * What the last save that landed added to the platform and removed from it, by name (the first `SAVED_NAMES_MAX`
   * of each, with their totals), for its outcome as a later turn or read shows it. Written only where the save could
   * tell: never after a replay, whose platform before the push is not known.
   */
  last_save?: LastSave
  /**
   * The parts a read-back has listed as having no flow: each is listed once, never again. Kept to the parts the model
   * still has. Omitted while none was.
   */
  no_flow_shown?: string[]
  /** The last read-back turn's list of parts with no flow, so a retry of that turn shows it again. */
  no_flow_last?: { turn_id: string; ids: string[] }
}

/** The most parts with no flow one read-back lists; the rest wait for the next. */
export const NO_FLOW_MAX = 20

/** The most names of each kind a save's additions and removals keep. */
export const SAVED_NAMES_MAX = 50
/** The longest name kept (a platform name as shown). */
const SAVED_NAME_MAX = 200

export interface LastSave {
  save_id: string
  added: string[]
  removed: string[]
  added_total: number
  removed_total: number
}

export type RecordErrorCode = 'RECORD_INVALID' | 'RECORD_TOO_LARGE'

/** A refusal of a record: a code and a place named by the schema's keys and indices only. */
export class RecordError extends Error {
  constructor(readonly code: RecordErrorCode, readonly at: string) {
    super(`${code.toLowerCase().replaceAll('_', ' ')} at ${at}`)
    this.name = 'RecordError'
  }
}

export function emptyRecord(): InterviewRecord {
  return { version: RECORD_VERSION, ids: [], values: {}, sidecar_sha256: null }
}

// =============================================================================
// The parse
// =============================================================================

type Obj = Record<string, unknown>
const invalid = (at: string): never => {
  throw new RecordError('RECORD_INVALID', at)
}
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

function object(v: unknown, at: string, required: readonly string[], optional: readonly string[] = []): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid(at)
  const o = v as Obj
  const allowed = new Set([...required, ...optional])
  for (const k of required) if (!(k in o)) invalid(`${at}.${k}`)
  let i = 0
  for (const k of Object.keys(o)) {
    if (!allowed.has(k)) invalid(`${at}.<key #${i}>`)
    i++
  }
  return o
}

function text(v: unknown, at: string, max = STRING_MAX): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max || CONTROL.test(v)) invalid(at)
  return v as string
}

function id(v: unknown, at: string): string {
  if (typeof v !== 'string' || !RECORD_ID.test(v)) invalid(at)
  return v as string
}

function token(v: unknown, at: string): string {
  if (typeof v !== 'string' || !TOKEN.test(v)) invalid(at)
  return v as string
}

function oneOf<T extends string>(v: unknown, values: readonly T[], at: string): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) invalid(at)
  return v as T
}

function list<T>(v: unknown, at: string, item: (x: unknown, at: string) => T): T[] {
  if (!Array.isArray(v)) invalid(at)
  return (v as unknown[]).map((x, i) => item(x, `${at}[${i}]`))
}

/** A list of ids, unique once case-folded. */
function idSet(v: unknown, at: string): string[] {
  const ids = list(v, at, id)
  unique(ids.map(fold), at)
  return ids
}


function unique(keys: string[], at: string): void {
  const seen = new Set<string>()
  keys.forEach((k, i) => {
    if (seen.has(k)) invalid(`${at}[${i}]`)
    seen.add(k)
  })
}

function prefixed(v: unknown, at: string, plain: Set<string>, prefixes: readonly string[], rest: (s: string, at: string) => void): string {
  if (typeof v !== 'string') invalid(at)
  const s = v as string
  if (plain.has(s)) return s
  const p = prefixes.find((x) => s.startsWith(x))
  if (!p) invalid(at)
  rest(s.slice(p!.length), at)
  return s
}

/** Whether a value is one a record value holds: a JSON scalar, or a list of them, within their caps. */
export function isFieldValue(v: unknown): v is FieldValue {
  try {
    fieldValue(v, '$')
    return true
  } catch {
    return false
  }
}

function fieldValue(v: unknown, at: string): FieldValue {
  const scalar = (x: unknown, a: string) => {
    if (typeof x === 'boolean') return x
    if (typeof x === 'number' && Number.isFinite(x)) return x
    if (typeof x === 'string' && x.length <= WORDS_MAX && !CONTROL.test(x)) return x
    return invalid(a)
  }
  if (v === null) return null
  if (Array.isArray(v)) {
    if (v.length > VALUE_ITEMS_MAX) invalid(at)
    return v.map((x, i) => scalar(x, `${at}[${i}]`))
  }
  return scalar(v, at)
}

/**
 * A place as a placement records it: a component with its type, a boundary, or a flow with its two ends, so a retyped
 * component or a rewired flow changes the list.
 */
export const PLACE = /^(component:[A-Za-z0-9_-]{1,256}:(PROCESS|STORE|EXTERNAL_ENTITY)|boundary:[A-Za-z0-9_-]{1,256}|flow:[A-Za-z0-9_-]{1,256}:[A-Za-z0-9_-]{1,256}:[A-Za-z0-9_-]{1,256})$/

/** A list of ids, unique once case-folded, at most `FACT_LIST_MAX`. */
function idList(v: unknown, at: string): string[] {
  if (Array.isArray(v) && v.length > FACT_LIST_MAX) invalid(at)
  return idSet(v, at)
}

function fact(v: unknown, at: string): Fact {
  const o = object(v, at, ['id', 'kind', 'words', 'certainty', 'state', 'confirmed', 'shown', 'exceptions', 'likely_different'],
    ['enforcing_place', 'user_groups', 'elements', 'hop_buckets', 'owner', 'replaces', 'quarantined', 'controls'])
  if (Array.isArray(o.confirmed) && o.confirmed.length > FACT_LIST_MAX) invalid(`${at}.confirmed`)
  const confirmed = list(o.confirmed, `${at}.confirmed`, (x, a) => {
    const c = object(x, a, ['elementId', 'how'])
    return { elementId: id(c.elementId, `${a}.elementId`), how: oneOf(c.how, CONFIRMED_HOW, `${a}.how`) }
  })
  unique(confirmed.map((c) => fold(c.elementId)), `${at}.confirmed`)
  if (Array.isArray(o.exceptions) && o.exceptions.length > FACT_LIST_MAX) invalid(`${at}.exceptions`)
  const exceptions = list(o.exceptions, `${at}.exceptions`, (x, a) => {
    const e = object(x, a, ['elementId', 'words'], ['turn'])
    if (e.turn !== undefined && !(typeof e.turn === 'string' && ID64.test(e.turn))) invalid(`${a}.turn`)
    return { elementId: id(e.elementId, `${a}.elementId`), words: text(e.words, `${a}.words`, WORDS_MAX), ...(e.turn !== undefined ? { turn: e.turn as string } : {}) }
  })
  unique(exceptions.map((e) => fold(e.elementId)), `${at}.exceptions`)
  if (o.quarantined !== undefined && o.quarantined !== true) invalid(`${at}.quarantined`)
  if (Array.isArray(o.controls) && o.controls.length > FACT_CONTROLS_MAX) invalid(`${at}.controls`)
  const controls = o.controls === undefined ? [] : list(o.controls, `${at}.controls`, factControl)
  unique(controls.map((c) => fold(c.key)), `${at}.controls`)
  const f: Fact = {
    id: id(o.id, `${at}.id`),
    kind: oneOf(o.kind, FACT_KINDS, `${at}.kind`),
    words: text(o.words, `${at}.words`, WORDS_MAX),
    certainty: oneOf(o.certainty, CERTAINTIES, `${at}.certainty`),
    state: oneOf(o.state, FACT_STATES, `${at}.state`),
    confirmed,
    shown: idList(o.shown, `${at}.shown`),
    exceptions,
    likely_different: idList(o.likely_different, `${at}.likely_different`),
    ...(o.enforcing_place !== undefined ? { enforcing_place: id(o.enforcing_place, `${at}.enforcing_place`) } : {}),
    ...(o.user_groups !== undefined ? { user_groups: idList(o.user_groups, `${at}.user_groups`) } : {}),
    ...(o.elements !== undefined ? { elements: idList(o.elements, `${at}.elements`) } : {}),
    ...(o.hop_buckets !== undefined ? { hop_buckets: list(o.hop_buckets, `${at}.hop_buckets`, (x, a) => oneOf(x, HOP_BUCKETS, a)) } : {}),
    ...(o.owner !== undefined ? { owner: text(o.owner, `${at}.owner`) } : {}),
    ...(o.replaces !== undefined ? { replaces: id(o.replaces, `${at}.replaces`) } : {}),
    ...(o.quarantined ? { quarantined: true as const } : {}),
    ...(controls.length ? { controls } : {}),
  }
  if (f.hop_buckets) unique(f.hop_buckets, `${at}.hop_buckets`)
  // An element is in one of the lists at most.
  unique([...f.confirmed.map((c) => c.elementId), ...f.exceptions.map((e) => e.elementId), ...f.likely_different].map(fold), `${at}.lists`)
  if (f.hop_buckets && f.kind !== 'transit') invalid(`${at}.hop_buckets`)
  if (f.user_groups && (f.kind !== 'sign_in' || f.user_groups.length === 0)) invalid(`${at}.user_groups`)
  if (f.kind === 'sign_in' && !f.user_groups) invalid(`${at}.user_groups`)
  if (f.elements && (f.kind !== 'sign_in' || f.elements.length === 0)) invalid(`${at}.elements`)
  if (f.owner !== undefined && f.certainty !== 'told') invalid(`${at}.owner`)
  if (f.certainty !== 'seen' && f.confirmed.length) invalid(`${at}.confirmed`)
  if (f.state === 'open' && f.confirmed.length) invalid(`${at}.state`)
  if (f.state === 'confirmed' && !f.confirmed.length) invalid(`${at}.state`)
  // A retracted fact keeps its words, its exceptions and what it replaced; nothing it confirmed or showed.
  if (f.state === 'retracted' && (f.confirmed.length || f.shown.length || f.likely_different.length || f.quarantined)) invalid(`${at}.state`)
  if (f.quarantined && f.shown.length) invalid(`${at}.shown`)
  if (f.replaces !== undefined && fold(f.replaces) === fold(f.id)) invalid(`${at}.replaces`)
  return f
}

function factControl(v: unknown, at: string): FactControl {
  const o = object(v, at, ['key', 'classId', 'name', 'class', 'fields', 'supports', 'pushed'], ['attached', 'controlId', 'quarantined'])
  const c = object(o.class, `${at}.class`, ['name'], ['category'])
  if (o.quarantined !== undefined && o.quarantined !== true) invalid(`${at}.quarantined`)
  if (o.fields && typeof o.fields === 'object' && !Array.isArray(o.fields) && Object.keys(o.fields).length > CONTROL_FIELDS_MAX) invalid(`${at}.fields`)
  return {
    key: id(o.key, `${at}.key`),
    classId: id(o.classId, `${at}.classId`),
    name: text(o.name, `${at}.name`, CONTROL_NAME_MAX),
    class: { name: text(c.name, `${at}.class.name`), ...(c.category !== undefined ? { category: text(c.category, `${at}.class.category`) } : {}) },
    ...(o.attached !== undefined ? { attached: idList(o.attached, `${at}.attached`) } : {}),
    fields: idMap(o.fields, `${at}.fields`, (k, ka) => text(k, ka), fieldValue),
    supports: idList(o.supports, `${at}.supports`),
    pushed: oneOf(o.pushed, CONTROL_PUSHED, `${at}.pushed`),
    ...(o.controlId !== undefined ? { controlId: id(o.controlId, `${at}.controlId`) } : {}),
    ...(o.quarantined ? { quarantined: true as const } : {}),
  }
}

function answer(v: unknown, at: string): Answer {
  const o = object(v, at, ['classId', 'field', 'elementId', 'verdict'])
  return {
    classId: id(o.classId, `${at}.classId`),
    field: text(o.field, `${at}.field`),
    elementId: id(o.elementId, `${at}.elementId`),
    verdict: prefixed(o.verdict, `${at}.verdict`, new Set(VERDICTS), VERDICT_PREFIXES, (rest, a) => text(rest, a)),
  }
}

function group(v: unknown, at: string): Group {
  const g = object(v, at, ['id', 'name', 'elements'])
  return { id: id(g.id, `${at}.id`), name: text(g.name, `${at}.name`, WORDS_MAX), elements: idList(g.elements, `${at}.elements`) }
}

function recordValue(v: unknown, at: string): RecordValue {
  const o = object(v, at, ['basis', 'source', 'written_by_server'], ['value', 'sha256', 'edited', 'quarantined', 'was_sha256'])
  if (('value' in o) === ('sha256' in o)) invalid(at)
  if (o.written_by_server !== true) invalid(`${at}.written_by_server`)
  if (o.edited !== undefined && o.edited !== true) invalid(`${at}.edited`)
  if (o.quarantined !== undefined && o.quarantined !== true) invalid(`${at}.quarantined`)
  if ('sha256' in o && (typeof o.sha256 !== 'string' || !HEX64.test(o.sha256))) invalid(`${at}.sha256`)
  if ('was_sha256' in o && (typeof o.was_sha256 !== 'string' || !HEX64.test(o.was_sha256))) invalid(`${at}.was_sha256`)
  const basis = text(o.basis, `${at}.basis`)
  const source = text(o.source, `${at}.source`)
  if (!basisSourceValid(basis, source)) invalid(`${at}.source`)
  return {
    basis,
    ...('value' in o ? { value: fieldValue(o.value, `${at}.value`) } : { sha256: o.sha256 as string }),
    source,
    written_by_server: true,
    ...(o.edited ? { edited: true as const } : {}),
    ...(o.quarantined ? { quarantined: true as const } : {}),
    ...(typeof o.was_sha256 === 'string' ? { was_sha256: o.was_sha256 } : {}),
  }
}

/** A map keyed by ids, its keys unique once case-folded; a refusal names a key by its position. */
function idMap<T>(v: unknown, at: string, keyOf: (k: string, at: string) => string, item: (x: unknown, at: string) => T): Record<string, T> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid(at)
  const out: Record<string, T> = {}
  const seen = new Set<string>()
  Object.entries(v as Obj).forEach(([k, x], i) => {
    const a = `${at}.<key #${i}>`
    // Assigned as a key, it would set the map's prototype instead.
    if (k === '__proto__') invalid(a)
    keyOf(k, a)
    if (seen.has(fold(k))) invalid(a)
    seen.add(fold(k))
    out[k] = item(x, a)
  })
  return out
}

/** Parse a record from its bytes: `null` (no file) is the empty record. Throws RecordError. */
export function parseRecord(bytes: Buffer | null): InterviewRecord {
  if (bytes === null) return emptyRecord()
  if (bytes.length > RECORD_MAX_BYTES) throw new RecordError('RECORD_TOO_LARGE', '$')
  let raw: unknown
  try {
    raw = JSON.parse(bytes.toString('utf8'))
  } catch {
    return invalid('$')
  }
  return validateRecord(raw)
}

/** Check a record object (as read, or as a writer built it). Throws RecordError. */
export function validateRecord(raw: unknown): InterviewRecord {
  const o = object(raw, '$', ['version', 'ids', 'values', 'sidecar_sha256'], ['facts', 'groups', 'answers', 'facts_turn', 'placements', 'parts_reached', 'check_messages', 'unpushed_gen', 'refusal_read', 'save_edits_read', 'last_save', 'no_flow_shown', 'no_flow_last'])
  if (o.version !== RECORD_VERSION) invalid('$.version')
  const ids = list(o.ids, '$.ids', (x, a) => {
    const e = object(x, a, ['local'], ['platform'])
    return { local: id(e.local, `${a}.local`), ...(e.platform !== undefined ? { platform: id(e.platform, `${a}.platform`) } : {}) }
  })
  unique(ids.map((e) => fold(e.local)), '$.ids')
  unique(ids.filter((e) => e.platform).map((e) => fold(e.platform!)), '$.ids')
  const values = idMap(o.values, '$.values', id, (x, a) => idMap(x, a, (k, ka) => text(k, ka), recordValue))
  const facts = o.facts === undefined ? [] : list(o.facts, '$.facts', fact)
  unique(facts.map((f) => fold(f.id)), '$.facts')
  if (facts.filter((f) => f.state !== 'retracted').length > FACTS_MAX) invalid('$.facts')
  const groups = o.groups === undefined ? [] : list(o.groups, '$.groups', group)
  unique(groups.map((g) => fold(g.id)), '$.groups')
  if (groups.length > GROUPS_MAX) invalid('$.groups')
  if (Array.isArray(o.answers) && o.answers.length > ANSWERS_MAX) invalid('$.answers')
  const answers = o.answers === undefined ? [] : list(o.answers, '$.answers', answer)
  unique(answers.map((a) => `${fold(a.elementId)}\u0000${a.field}`), '$.answers')
  const factIds = new Set(facts.map((f) => fold(f.id)))
  const groupIds = new Set(groups.map((g) => fold(g.id)))
  facts.forEach((f, i) => {
    if (f.replaces !== undefined && !factIds.has(fold(f.replaces))) invalid(`$.facts[${i}].replaces`)
    // A retracted fact may name a group since removed.
    if (f.state !== 'retracted' && (f.user_groups ?? []).some((g) => !groupIds.has(fold(g)))) invalid(`$.facts[${i}].user_groups`)
  })
  if (o.sidecar_sha256 !== null && (typeof o.sidecar_sha256 !== 'string' || !HEX64.test(o.sidecar_sha256))) invalid('$.sidecar_sha256')
  let parts: number[] | undefined
  if (o.parts_reached !== undefined) {
    parts = list(o.parts_reached, '$.parts_reached', (x, a) => (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 5 ? (x as number) : invalid(a)))
    unique(parts.map(String), '$.parts_reached')
  }
  if (o.check_messages !== undefined && !(Number.isSafeInteger(o.check_messages) && (o.check_messages as number) >= 1)) invalid('$.check_messages')
  if (o.unpushed_gen !== undefined && !(Number.isSafeInteger(o.unpushed_gen) && (o.unpushed_gen as number) >= 0)) invalid('$.unpushed_gen')
  if (o.refusal_read !== undefined && !(typeof o.refusal_read === 'string' && ID64.test(o.refusal_read))) invalid('$.refusal_read')
  if (o.save_edits_read !== undefined && !(typeof o.save_edits_read === 'string' && ID64.test(o.save_edits_read))) invalid('$.save_edits_read')
  if (o.facts_turn !== undefined && !(typeof o.facts_turn === 'string' && ID64.test(o.facts_turn))) invalid('$.facts_turn')
  const lastSave = o.last_save === undefined ? undefined : savedNames(o.last_save, '$.last_save')
  if (Array.isArray(o.no_flow_shown) && o.no_flow_shown.length > FACT_LIST_MAX) invalid('$.no_flow_shown')
  const noFlowShown = o.no_flow_shown === undefined ? [] : list(o.no_flow_shown, '$.no_flow_shown', id)
  unique(noFlowShown.map(fold), '$.no_flow_shown')
  let noFlowLast: InterviewRecord['no_flow_last']
  if (o.no_flow_last !== undefined) {
    const n = object(o.no_flow_last, '$.no_flow_last', ['turn_id', 'ids'])
    if (typeof n.turn_id !== 'string' || !ID64.test(n.turn_id)) invalid('$.no_flow_last.turn_id')
    if (Array.isArray(n.ids) && n.ids.length > NO_FLOW_MAX) invalid('$.no_flow_last.ids')
    const ids = list(n.ids, '$.no_flow_last.ids', id)
    unique(ids.map(fold), '$.no_flow_last.ids')
    noFlowLast = { turn_id: n.turn_id as string, ids }
  }
  const placements = o.placements === undefined ? {} : idMap(o.placements, '$.placements', id, (x, a) => {
    const p = object(x, a, ['places'])
    if (Array.isArray(p.places) && p.places.length > FACT_LIST_MAX) invalid(`${a}.places`)
    const places = list(p.places, `${a}.places`, (v, at2) => (typeof v === 'string' && PLACE.test(v) ? v : invalid(at2)))
    unique(places.map(fold), `${a}.places`)
    return { places }
  })
  return {
    version: RECORD_VERSION, ids, values, sidecar_sha256: o.sidecar_sha256 as string | null,
    ...(facts.length ? { facts } : {}),
    ...(groups.length ? { groups } : {}),
    ...(answers.length ? { answers } : {}),
    ...(o.facts_turn !== undefined ? { facts_turn: o.facts_turn as string } : {}),
    ...(Object.keys(placements).length ? { placements } : {}),
    ...(parts?.length ? { parts_reached: parts } : {}),
    ...(o.check_messages !== undefined ? { check_messages: o.check_messages as number } : {}),
    ...(o.unpushed_gen !== undefined ? { unpushed_gen: o.unpushed_gen as number } : {}),
    ...(o.refusal_read !== undefined ? { refusal_read: o.refusal_read as string } : {}),
    ...(o.save_edits_read !== undefined ? { save_edits_read: o.save_edits_read as string } : {}),
    ...(lastSave ? { last_save: lastSave } : {}),
    ...(noFlowShown.length ? { no_flow_shown: noFlowShown } : {}),
    ...(noFlowLast ? { no_flow_last: noFlowLast } : {}),
  }
}

/** The additions and removals the record keeps for this save, as its outcome shows them: none for any other save. */
export function savedNamesFor(record: InterviewRecord, saveId: unknown): Omit<LastSave, 'save_id'> | Record<string, never> {
  const s = record.last_save
  if (!s || s.save_id !== saveId) return {}
  return { added: [...s.added], removed: [...s.removed], added_total: s.added_total, removed_total: s.removed_total }
}

/** A save's additions and removals: its id, at most `SAVED_NAMES_MAX` names of each, and totals no smaller than them. */
function savedNames(v: unknown, at: string): LastSave {
  const o = object(v, at, ['save_id', 'added', 'removed', 'added_total', 'removed_total'])
  if (typeof o.save_id !== 'string' || !ID64.test(o.save_id)) invalid(`${at}.save_id`)
  const names = (k: 'added' | 'removed') => {
    if (Array.isArray(o[k]) && (o[k] as unknown[]).length > SAVED_NAMES_MAX) invalid(`${at}.${k}`)
    return list(o[k], `${at}.${k}`, (x, a) => text(x, a, SAVED_NAME_MAX))
  }
  const added = names('added')
  const removed = names('removed')
  const total = (k: 'added_total' | 'removed_total', shown: number) => {
    const n = o[k]
    return Number.isSafeInteger(n) && (n as number) >= shown ? (n as number) : invalid(`${at}.${k}`)
  }
  return { save_id: o.save_id as string, added, removed, added_total: total('added_total', added.length), removed_total: total('removed_total', removed.length) }
}

/**
 * A fact's lists kept to one list per element, by precedence: a stated exception over likely different over confirmed,
 * so a difference the person stated is never lost. Ids are compared case-folded, the first of each kept; `shown` keeps
 * one of each. Its state follows: a fact confirmed for nothing is open again.
 */
export function settleFact(f: Fact): Fact {
  const once = <T>(xs: readonly T[], key: (x: T) => string, taken: Set<string>): T[] =>
    xs.filter((x) => (taken.has(fold(key(x))) ? false : (taken.add(fold(key(x))), true)))
  const taken = new Set<string>()
  const exceptions = once(f.exceptions, (e) => e.elementId, taken)
  const likely_different = once(f.likely_different, (x) => x, taken)
  const confirmed = once(f.confirmed, (c) => c.elementId, taken)
  const shown = once(f.shown, (x) => x, new Set())
  const state = f.state === 'confirmed' && !confirmed.length ? 'open' : f.state === 'open' && confirmed.length ? 'confirmed' : f.state
  return { ...f, exceptions, likely_different, confirmed, shown, state }
}

// =============================================================================
// The canonical form
// =============================================================================

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byKey = <T>(key: (x: T) => string) => (a: T, b: T) => cmp(key(a), key(b))

const sortedIds = (xs: readonly string[]) => [...xs].sort(cmp)

function sortFact(f: Fact): Fact {
  return {
    ...f,
    confirmed: [...f.confirmed].sort(byKey((c) => c.elementId)),
    shown: sortedIds(f.shown),
    exceptions: [...f.exceptions].sort(byKey((e) => e.elementId)),
    likely_different: sortedIds(f.likely_different),
    ...(f.user_groups ? { user_groups: sortedIds(f.user_groups) } : {}),
    ...(f.elements ? { elements: sortedIds(f.elements) } : {}),
    ...(f.hop_buckets ? { hop_buckets: [...f.hop_buckets].sort(cmp) } : {}),
    ...(f.controls?.length ? { controls: f.controls.map((c) => ({ ...c, supports: sortedIds(c.supports), ...(c.attached ? { attached: sortedIds(c.attached) } : {}) })).sort(byKey((c) => c.key)) } : {}),
  }
}

/** Every list sorted. */
export function sortRecord(r: InterviewRecord): InterviewRecord {
  return {
    version: r.version,
    ids: [...r.ids].sort(byKey((e) => e.local)),
    values: r.values,
    ...(r.facts?.length ? { facts: r.facts.map(sortFact).sort(byKey((f) => f.id)) } : {}),
    ...(r.groups?.length ? { groups: r.groups.map((g) => ({ ...g, elements: sortedIds(g.elements) })).sort(byKey((g) => g.id)) } : {}),
    ...(r.answers?.length ? { answers: [...r.answers].sort(byKey((a) => `${a.elementId}\u0000${a.field}`)) } : {}),
    ...(r.facts_turn !== undefined ? { facts_turn: r.facts_turn } : {}),
    ...(r.placements && Object.keys(r.placements).length
      ? { placements: Object.fromEntries(Object.entries(r.placements).map(([k, v]) => [k, { places: [...v.places].sort(cmp) }])) }
      : {}),
    sidecar_sha256: r.sidecar_sha256,
    ...(r.parts_reached?.length ? { parts_reached: [...r.parts_reached].sort((a, b) => a - b) } : {}),
    ...(r.check_messages !== undefined ? { check_messages: r.check_messages } : {}),
    ...(r.unpushed_gen !== undefined ? { unpushed_gen: r.unpushed_gen } : {}),
    ...(r.refusal_read !== undefined ? { refusal_read: r.refusal_read } : {}),
    ...(r.save_edits_read !== undefined ? { save_edits_read: r.save_edits_read } : {}),
    ...(r.last_save ? { last_save: { ...r.last_save, added: [...r.last_save.added].sort(cmp), removed: [...r.last_save.removed].sort(cmp) } } : {}),
    ...(r.no_flow_shown?.length ? { no_flow_shown: sortedIds(r.no_flow_shown) } : {}),
    // In the order it was listed: a retry shows it as the first answer did.
    ...(r.no_flow_last ? { no_flow_last: { turn_id: r.no_flow_last.turn_id, ids: [...r.no_flow_last.ids] } } : {}),
  }
}

/** Object keys sorted, recursively; arrays kept in their order. */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') {
    const out: Obj = {}
    for (const k of Object.keys(v).sort(cmp)) {
      const x = (v as Obj)[k]
      if (x !== undefined) out[k] = sortKeys(x)
    }
    return out
  }
  return v
}

/**
 * The record's bytes: checked, every list sorted, keys in canonical order, two-space indented, with a final line end.
 * Throws RecordError (`RECORD_INVALID`, or `RECORD_TOO_LARGE` past the cap).
 */
export function serializeRecord(r: InterviewRecord): string {
  const checked = validateRecord(JSON.parse(JSON.stringify(r)))
  const out = `${JSON.stringify(sortKeys(sortRecord(checked)), null, 2)}\n`
  if (Buffer.byteLength(out, 'utf8') > RECORD_MAX_BYTES) throw new RecordError('RECORD_TOO_LARGE', '$')
  return out
}
