/**
 * The save's entry in the interview journal (its signed `push` section): what a save is doing and how it ended. It is
 * read strictly: exact keys, typed values, codes from a list, ids by their charset, and no free text anywhere. The
 * writer only ever puts in values checked where they came in, within the journal's bound (entry.test.ts holds the
 * largest it can write).
 */
import { ELEMENT_ID, MAX_ELEMENTS } from '../changes/ops.js'
import { PLATFORM_ID } from '../../utils/platform-settings.js'
import { RECORD_ID } from '../record/schema.js'
import { HEX64, ID64, isObj, type Obj } from '../util.js'

export const SAVE_STEPS = ['started', 'folder', 'pushing', 'pushed', 'controls', 'clearing', 'done'] as const
export type SaveStep = (typeof SAVE_STEPS)[number]

export const OUTCOME_STATUSES = ['saved', 'refused', 'failed', 'import_unknown', 'import_partial'] as const
export type OutcomeStatus = (typeof OUTCOME_STATUSES)[number]

/** Every code an outcome may carry. */
export const OUTCOME_CODES = [
  'saved',
  'unpushed_kept',
  'PLATFORM_CHANGED_SINCE_SYNC',
  'push_failed',
  'push_refused',
  'platform_unreachable',
  'holding_details_unread',
  'import_unknown',
  'import_partial',
  'deletions_mismatch',
  'clear_not_landed',
  'folder_refused',
  'import_refused',
  'reexport_deferred',
  'mapping_too_large',
  'model_changed',
  'deletions_set_changed',
] as const
export type OutcomeCode = (typeof OUTCOME_CODES)[number]

export const BASELINES = ['verified', 'missing', 'legacy', 'unverifiable'] as const

/** How a first import's model came to be: imported whole, or imported with errors. */
export const LANDINGS = ['imported', 'partial'] as const
export type Landing = (typeof LANDINGS)[number]
/** A folder refusal's code, as the folder step names it. */
const FOLDER_CODE = /^[a-z][a-z_]{0,63}$/

const RUN_ID = /^[0-9a-f]{32}$/
/** A deletions digest: 16 hex characters. */
export const DIGEST16 = /^[0-9a-f]{16}$/
const MAX_EDITS = 500
/** The field classes an edit names (the baseline's). */
const FIELD_CLASSES = ['properties', 'structure', 'layout', 'controls', 'data_items', 'attributes', 'asset_context', 'item_attributes', 'link_values'] as const
/** A code an outcome lists (a gate check, an import's failure), and how many at most. */
export const GATE_CHECK = /^[a-z][a-z0-9_]{0,63}$/
export const MAX_GATE_CHECKS = 20

export interface RefusalField {
  code: 'PLATFORM_CHANGED_SINCE_SYNC'
  baseline: (typeof BASELINES)[number]
  revision: string
  changed_ids: string[]
  changes_total: number
}

export interface SaveOutcome {
  status: OutcomeStatus
  code: OutcomeCode
  model_id?: string
  refusal?: RefusalField
  /** Edits made on the platform during the save, taken into the files by its re-export, by element and field class. */
  edits_seen?: { count: number; items: Array<{ id: string; fields: string[] }> } | 'unknown'
  /** With `reexport_deferred`: why the re-export was not written, by its code. */
  reexport_refused?: string
  /** With `deletions_mismatch`: the deletions the push would really make. */
  deletions_counted?: number
  /** The server's clears: sent with the push, and sent but still there after it. */
  clears?: { sent: number; not_landed: number }
  /** With `push_refused`: the push gate's failing checks, by name. */
  gate_failed?: string[]
  /** With `folder_refused`: why the first import's folder could not be used, by its code. */
  folder_refused?: string
  /** With `import_refused`: the codes of the import's refusal before it wrote anything. */
  import_failed?: string[]
  /** The facts' controls this save stepped, by where each ended. */
  controls?: ControlsStepped
}

/**
 * The facts' controls a save stepped: attached to their elements; made but not attached (no countermeasure yet);
 * whose making can't be known (never made again without the person's word); and failed at a step (taken up again by the
 * next save).
 */
export interface ControlsStepped {
  supported: number
  awaiting: number
  unknown: number
  failed: number
}
const STEPPED_KEYS = ['supported', 'awaiting', 'unknown', 'failed'] as const

export interface SaveEntry {
  save_id: string
  kind: 'import' | 'update'
  owner: { pid: number; run_id: string }
  step_at: number
  step: SaveStep
  deletions: number
  /** The record's `unpushed_gen` when the save opened: a change set committed since keeps `unpushed` at `done`. */
  gen: number
  model_id?: string
  folder?: { id: string }
  /** A first import's model, once it exists: how it came to be. */
  landed?: Landing
  /** The re-export moved ids the files outside the commit name (state, decisions): redone when the next save opens. */
  after_pending?: true
  /** The deleted set the person approved, by its digest (`deletionsDigest`): the save deletes that set or nothing. */
  deletions_digest?: string
  /** The files' print as the push sent them (`filesPrint`): a replay takes them as its base only while they still match. */
  payload_print?: string
  /** The push's id mapping, local → platform, whole (none moved: empty): a replay places the files and the record with it. */
  ids_moved?: Array<[string, string]>
  /**
   * A fact's control whose making was sent and whose id is not recorded yet: a run that finds it here can't know
   * whether the control exists, and records it as not known.
   */
  control_creating?: { fact: string; key: string }
  refused_save_id?: string
  outcome?: SaveOutcome
  acknowledged_by?: string
}

const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const matches = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v)
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)

/** Exactly these keys, the optional ones allowed to be absent. */
function exactKeys(o: Obj, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(o)
  return required.every((k) => Object.hasOwn(o, k)) && keys.every((k) => required.includes(k) || optional.includes(k))
}

function refusalOf(v: unknown): RefusalField | null {
  if (!isObj(v) || !exactKeys(v, ['code', 'baseline', 'revision', 'changed_ids', 'changes_total'])) return null
  if (v.code !== 'PLATFORM_CHANGED_SINCE_SYNC' || !oneOf(v.baseline, BASELINES) || !matches(v.revision, HEX64) || !count(v.changes_total)) return null
  if (!Array.isArray(v.changed_ids)) return null
  if (!v.changed_ids.every((id) => id === '@model' || matches(id, ELEMENT_ID))) return null
  return { code: v.code, baseline: v.baseline, revision: v.revision, changed_ids: [...v.changed_ids] as string[], changes_total: v.changes_total }
}

/**
 * An outcome read strictly, as the entry reader reads one: null when anything in it is not as the server writes it (a
 * key, a code, a charset, a bound). The turn and the read run it on an entry's outcome before showing it.
 */
export function readOutcome(v: unknown): SaveOutcome | null {
  if (!isObj(v) || !exactKeys(v, ['status', 'code'], ['model_id', 'refusal', 'edits_seen', 'reexport_refused', 'deletions_counted', 'clears', 'gate_failed', 'folder_refused', 'import_failed', 'controls'])) return null
  if (!oneOf(v.status, OUTCOME_STATUSES) || !oneOf(v.code, OUTCOME_CODES)) return null
  if (v.model_id !== undefined && !matches(v.model_id, PLATFORM_ID)) return null
  let refusal: RefusalField | undefined
  if (v.refusal !== undefined) {
    const r = refusalOf(v.refusal)
    if (!r) return null
    refusal = r
  }
  let edits: SaveOutcome['edits_seen']
  if (v.edits_seen === 'unknown') edits = 'unknown'
  else if (v.edits_seen !== undefined) {
    const e = v.edits_seen
    if (!isObj(e) || !exactKeys(e, ['count', 'items']) || !count(e.count) || !Array.isArray(e.items) || e.items.length > MAX_EDITS) return null
    const items: Array<{ id: string; fields: string[] }> = []
    for (const it of e.items) {
      if (!isObj(it) || !exactKeys(it, ['id', 'fields']) || !(it.id === '@model' || matches(it.id, ELEMENT_ID))) return null
      if (!Array.isArray(it.fields) || it.fields.length > FIELD_CLASSES.length || !it.fields.every((f) => oneOf(f, FIELD_CLASSES))) return null
      items.push({ id: it.id as string, fields: [...(it.fields as string[])] })
    }
    edits = { count: e.count, items }
  }
  if (v.reexport_refused !== undefined && !matches(v.reexport_refused, FOLDER_CODE)) return null
  if (v.deletions_counted !== undefined && !count(v.deletions_counted)) return null
  let clears: SaveOutcome['clears']
  if (v.clears !== undefined) {
    const c = v.clears
    if (!isObj(c) || !exactKeys(c, ['sent', 'not_landed']) || !count(c.sent) || !count(c.not_landed)) return null
    clears = { sent: c.sent, not_landed: c.not_landed }
  }
  if (v.gate_failed !== undefined) {
    const g = v.gate_failed
    if (!Array.isArray(g) || g.length === 0 || g.length > MAX_GATE_CHECKS || !g.every((n) => matches(n, GATE_CHECK))) return null
  }
  if (v.folder_refused !== undefined && !matches(v.folder_refused, FOLDER_CODE)) return null
  if (v.import_failed !== undefined) {
    const f = v.import_failed
    if (!Array.isArray(f) || f.length === 0 || f.length > MAX_GATE_CHECKS || !f.every((n) => matches(n, GATE_CHECK))) return null
  }
  let controls: ControlsStepped | undefined
  if (v.controls !== undefined) {
    const c = v.controls
    if (!isObj(c) || !exactKeys(c, STEPPED_KEYS) || !STEPPED_KEYS.every((k) => count(c[k]))) return null
    controls = { supported: c.supported as number, awaiting: c.awaiting as number, unknown: c.unknown as number, failed: c.failed as number }
  }
  return {
    status: v.status,
    code: v.code,
    ...(v.model_id !== undefined ? { model_id: v.model_id } : {}),
    ...(refusal ? { refusal } : {}),
    ...(edits !== undefined ? { edits_seen: edits } : {}),
    ...(v.reexport_refused !== undefined ? { reexport_refused: v.reexport_refused } : {}),
    ...(v.deletions_counted !== undefined ? { deletions_counted: v.deletions_counted } : {}),
    ...(clears ? { clears } : {}),
    ...(v.gate_failed !== undefined ? { gate_failed: [...(v.gate_failed as string[])] } : {}),
    ...(v.folder_refused !== undefined ? { folder_refused: v.folder_refused } : {}),
    ...(v.import_failed !== undefined ? { import_failed: [...(v.import_failed as string[])] } : {}),
    ...(controls ? { controls } : {}),
  }
}

const ENTRY_KEYS = ['save_id', 'kind', 'owner', 'step_at', 'step', 'deletions', 'gen'] as const
const ENTRY_OPTIONAL = ['model_id', 'folder', 'landed', 'after_pending', 'deletions_digest', 'payload_print', 'ids_moved', 'control_creating', 'refused_save_id', 'outcome', 'acknowledged_by'] as const
/**
 * The most moved ids an entry carries, and their bytes: a model's whole mapping, its ids at their longest. A push
 * whose mapping could not fit is refused before it is sent (`mapping_too_large`).
 */
export const MAX_IDS_MOVED = MAX_ELEMENTS
export const IDS_MOVED_MAX_BYTES = 3 * 1024 * 1024

/** The entry, read strictly: null when anything in it is not as the server writes it. */
export function readEntry(body: unknown): SaveEntry | null {
  if (!isObj(body) || !exactKeys(body, ENTRY_KEYS, ENTRY_OPTIONAL)) return null
  const b = body
  if (!matches(b.save_id, ID64) || (b.kind !== 'import' && b.kind !== 'update') || !oneOf(b.step, SAVE_STEPS)) return null
  if (!count(b.step_at) || !count(b.deletions) || !count(b.gen)) return null
  const owner = b.owner
  if (!isObj(owner) || !exactKeys(owner, ['pid', 'run_id']) || !count(owner.pid) || !matches(owner.run_id, RUN_ID)) return null
  if (b.model_id !== undefined && !matches(b.model_id, PLATFORM_ID)) return null
  if (b.folder !== undefined && (!isObj(b.folder) || !exactKeys(b.folder, ['id']) || !matches(b.folder.id, PLATFORM_ID))) return null
  if (b.landed !== undefined && !oneOf(b.landed, LANDINGS)) return null
  if (b.after_pending !== undefined && b.after_pending !== true) return null
  if (b.payload_print !== undefined && !matches(b.payload_print, HEX64)) return null
  if (b.deletions_digest !== undefined && !matches(b.deletions_digest, DIGEST16)) return null
  if (b.ids_moved !== undefined && (!Array.isArray(b.ids_moved) || b.ids_moved.length > MAX_IDS_MOVED ||
    !b.ids_moved.every((pair) => Array.isArray(pair) && pair.length === 2 && matches(pair[0], ELEMENT_ID) && matches(pair[1], ELEMENT_ID)))) return null
  if (b.control_creating !== undefined && (!isObj(b.control_creating) || !exactKeys(b.control_creating, ['fact', 'key']) ||
    !matches(b.control_creating.fact, RECORD_ID) || !matches(b.control_creating.key, RECORD_ID))) return null
  if (b.refused_save_id !== undefined && !matches(b.refused_save_id, ID64)) return null
  if (b.acknowledged_by !== undefined && !matches(b.acknowledged_by, ID64)) return null
  let outcome: SaveOutcome | undefined
  if (b.outcome !== undefined) {
    const o = readOutcome(b.outcome)
    if (!o) return null
    outcome = o
  }
  return {
    save_id: b.save_id,
    kind: b.kind,
    owner: { pid: owner.pid, run_id: owner.run_id },
    step_at: b.step_at,
    step: b.step,
    deletions: b.deletions,
    gen: b.gen,
    ...(b.model_id !== undefined ? { model_id: b.model_id } : {}),
    ...(b.folder !== undefined ? { folder: { id: (b.folder as { id: string }).id } } : {}),
    ...(b.landed !== undefined ? { landed: b.landed } : {}),
    ...(b.after_pending === true ? { after_pending: true as const } : {}),
    ...(b.deletions_digest !== undefined ? { deletions_digest: b.deletions_digest } : {}),
    ...(b.payload_print !== undefined ? { payload_print: b.payload_print } : {}),
    ...(b.ids_moved !== undefined ? { ids_moved: (b.ids_moved as Array<[string, string]>).map(([l, p]) => [l, p] as [string, string]) } : {}),
    ...(b.control_creating !== undefined ? { control_creating: { fact: (b.control_creating as { fact: string }).fact, key: (b.control_creating as { key: string }).key } } : {}),
    ...(b.refused_save_id !== undefined ? { refused_save_id: b.refused_save_id } : {}),
    ...(outcome ? { outcome } : {}),
    ...(b.acknowledged_by !== undefined ? { acknowledged_by: b.acknowledged_by } : {}),
  }
}

/** The entry as it is committed: a plain copy. */
export function entryBody(entry: SaveEntry): Record<string, unknown> {
  return JSON.parse(JSON.stringify(entry)) as Record<string, unknown>
}

