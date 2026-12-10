/**
 * The server-derived clear. When a turn records that the person declined a field, or opens a conflict over it, a
 * value the server's own change set wrote there no longer stands: the turn clears it in the attribute file (null),
 * marks it in the record (basis `cleared`, a null value, and the hash of the value it held, so a save sends the
 * platform an explicit null only while the platform still holds that value), and counts it as unsaved.
 *
 * Only a value the change set wrote (or a provider default it wrote) is cleared: not one a person's or a fact's answer covers, not one marked edited,
 * not one in quarantine (the read-back asks first), and only while the attribute file still holds it. The triggers
 * are the turn's own `declined` and open `conflicts` entries, also those already in the sidecar, so a turn retried
 * after a commit that failed partway clears what the first attempt did not.
 */
import { elementKeys } from '../../utils/interview-counts.js'
import type { InterviewRecord, RecordValue } from '../record/schema.js'
import type { InterviewTx } from '../record/transaction.js'
import type { SidecarPatch } from './sidecar-ops.js'
import { bumpGen, hashOf, holds, isObj, type Obj } from '../util.js'
import { attributeRel, CHANGE_SET_BASIS, MODEL_FILE_MAX, PROVIDER_DEFAULT_BASIS, SMALL_FILE_MAX } from '../changes/apply.js'
import { flattenStructure } from '@dethernety/dt-core'

/** The record's basis for a value the server cleared, pushed as an explicit null and dropped after a save. */
export const CLEARED_BASIS = 'cleared'
/** The bases of the values a decline or a conflict clears: the change set's, and a provider default it wrote. */
const CLEARABLE_BASES: ReadonlySet<string> = new Set([CHANGE_SET_BASIS, PROVIDER_DEFAULT_BASIS])

/** An attribute file as this turn leaves it: the change set's staged content when it writes the file, else the file. */
export interface AttributeFile {
  rel: string
  doc: Obj
  attributes: Obj
  /** Read from disk (its bytes, for the stage's expectation), or the change set's staged content. */
  bytes: Buffer | null
  staged: boolean
}

/**
 * The element's attribute file as this turn leaves it, or null when it can't be read as one. With `seed`, a file that
 * isn't there is begun from it (as the change set begins one); without, it is null too.
 */
export async function attributeFile(tx: InterviewTx, kind: ModelElement['kind'], id: string, seed?: Obj): Promise<AttributeFile | null> {
  const rel = attributeRel(kind, id)
  const stagedContent = tx.stagedContent(rel)
  if (stagedContent === null) return null
  let text: string | null
  let bytes: Buffer | null = null
  if (stagedContent !== undefined) text = stagedContent
  else {
    try {
      bytes = await tx.read(rel, SMALL_FILE_MAX)
    } catch {
      return null
    }
    text = bytes ? bytes.toString('utf8') : null
  }
  if (text === null) return seed ? { rel, doc: { ...seed, attributes: {} }, attributes: {}, bytes: null, staged: false } : null
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(doc) || !isObj(doc.attributes)) return null
  return { rel, doc, attributes: doc.attributes, bytes, staged: stagedContent !== undefined }
}

/** Whether an element's attribute file is there (staged or on disk), readable or not. */
export async function attributeFileThere(tx: InterviewTx, kind: ModelElement['kind'], id: string): Promise<boolean> {
  const rel = attributeRel(kind, id)
  const staged = tx.stagedContent(rel)
  if (staged !== undefined) return staged !== null
  try {
    return (await tx.read(rel, SMALL_FILE_MAX)) !== null
  } catch {
    return true
  }
}

/** Stage one field of an attribute file, into the change set's staged content when it writes the file. */
export function stageField(tx: InterviewTx, file: AttributeFile, field: string, value: unknown): void {
  file.attributes = { ...file.attributes, [field]: value }
  file.doc = { ...file.doc, attributes: file.attributes }
  const next = JSON.stringify(file.doc, null, 2)
  if (file.staged) tx.restage(file.rel, next)
  else {
    tx.stage(file.rel, next, file.bytes)
    file.staged = true
  }
}

/**
 * Clear a value the server wrote: a null staged while the file still holds it, so the push sends one. Returns the
 * record's entry for the cleared value, or null when the file holds another value now: the editor's, which stays with
 * the record's word of it. With no file, or the field not in it, the clear is only marked (a retry after a partial
 * commit).
 */
export function clearHeld(tx: InterviewTx, file: AttributeFile | null, field: string, v: RecordValue): RecordValue | null {
  const current = file && Object.hasOwn(file.attributes, field) ? file.attributes[field] : undefined
  if (file && current !== undefined && current !== null) {
    if (!holds(current, v)) return null
    stageField(tx, file, field, null)
  }
  return { basis: CLEARED_BASIS, value: null, source: 'turn', written_by_server: true, was_sha256: v.sha256 ?? hashOf(v.value) }
}

/** An element of the model, by its kind as `unpushed` names it. */
export interface ModelElement {
  kind: 'component' | 'boundary' | 'flow' | 'data_item'
  id: string
}

/** An element and a field a turn's `declined` or open `conflicts` entry names. */
export interface ClearTrigger {
  element: string
  field: string
}

/** The triggers in a turn's own sidecar ops: every `declined` entry it adds or sets, and every open `conflicts` one. */
export function clearTriggers(patches: readonly SidecarPatch[]): ClearTrigger[] {
  const out: ClearTrigger[] = []
  const take = (key: string, e: unknown) => {
    if (!isObj(e) || typeof e.element !== 'string' || typeof e.field !== 'string') return
    if (key === 'conflicts' && e.status !== 'open') return
    out.push({ element: e.element, field: e.field })
  }
  for (const p of patches) {
    if (p.key !== 'declined' && p.key !== 'conflicts') continue
    if (p.op === 'add') take(p.key, p.value)
    else if (p.op === 'set' && Array.isArray(p.value)) for (const e of p.value) take(p.key, e)
  }
  return out
}

/** The model as the clear needs it. */
export interface ClearModel {
  structure: unknown
  dataFlows: unknown[]
  elements: ModelElement[]
  names: Map<string, string>
}

/**
 * The counts' element keys over the model as the turn read it. A model with no structure yet (a manifest only, before
 * Part 1's writes) has no elements: no keys. A structure that is there but doesn't parse as one gives null, never
 * an empty set that would read as no elements.
 */
export function modelElementKeys(
  structure: unknown,
  dataFlows: unknown,
  dataItems: Iterable<{ id: string; name: string }> = [],
): { keyOf: Map<string, string>; idsOf: Map<string, string[]> } | null {
  let keys: { keyOf: Map<string, string>; idsOf: Map<string, string[]> }
  if (structure === null || structure === undefined) keys = { keyOf: new Map(), idsOf: new Map() }
  else if (typeof structure !== 'object' || Array.isArray(structure)) return null
  else {
    try {
      keys = elementKeys({ structure: structure as never, dataFlows: (Array.isArray(dataFlows) ? dataFlows : []) as never })
    } catch {
      return null
    }
  }
  // A data item by its name, as the counts key it.
  for (const d of dataItems) {
    const key = `data_item:${d.name}`
    keys.keyOf.set(d.id, key)
    keys.idsOf.set(key, [...(keys.idsOf.get(key) ?? []), d.id])
  }
  return keys
}

/** A model's data items, with their names, as `modelElementKeys` takes them. */
export const dataItemsOf = (model: { elements: readonly ModelElement[]; names: ReadonlyMap<string, string> }): Array<{ id: string; name: string }> =>
  model.elements.filter((e) => e.kind === 'data_item').map((e) => ({ id: e.id, name: model.names.get(e.id) ?? '' }))

export interface ClearOutcome {
  record: InterviewRecord
  /** Each cleared value: the element, its kind and the field. */
  cleared: Array<{ elementId: string; kind: ModelElement['kind']; field: string }>
  warnings: string[]
}

/**
 * Clear the change set's own values the triggers name: each attribute file's field set to null (staged in `tx`, or
 * into the content this turn's change set already staged for it), its record entry marked `cleared`, and the record's
 * `unpushed_gen` raised. Idempotent: a value already cleared, or a file already null (a retry after a partial commit),
 * is only marked.
 */
export async function applyClears(tx: InterviewTx, record: InterviewRecord, model: ClearModel, triggers: ClearTrigger[]): Promise<ClearOutcome> {
  const warnings: string[] = []
  const cleared: ClearOutcome['cleared'] = []
  if (!triggers.length) return { record, cleared, warnings }
  // The turn refuses a structure it can't read before it gets here; a caller that doesn't clears nothing.
  const keys = modelElementKeys(model.structure, model.dataFlows, dataItemsOf(model))
  if (!keys) return { record, cleared, warnings }
  const { idsOf } = keys
  const kinds = new Map<string, ModelElement['kind'][]>()
  for (const e of model.elements) kinds.set(e.id, [...(kinds.get(e.id) ?? []), e.kind])
  const values = { ...record.values }
  const seen = new Set<string>()
  for (const t of triggers) {
    const ids = idsOf.get(t.element)
    if (ids?.length !== 1) continue
    const id = ids[0]!
    const k = kinds.get(id)
    if (k?.length !== 1) continue
    const kind = k[0]!
    if (seen.has(`${id}\u0000${t.field}`)) continue
    seen.add(`${id}\u0000${t.field}`)
    const recorded = values[id]?.[t.field]
    if (!recorded || !CLEARABLE_BASES.has(recorded.basis) || recorded.edited) continue
    if (recorded.quarantined) {
      warnings.push('clear_needs_confirmation')
      continue
    }
    const file = await attributeFile(tx, kind, id)
    if (!file || !Object.hasOwn(file.attributes, t.field)) continue
    // Already null with the value still recorded: a commit that failed after the file and before the record. Marked
    // now; nothing to write.
    const entry = clearHeld(tx, file, t.field, recorded)
    if (!entry) continue
    values[id] = { ...values[id], [t.field]: entry }
    cleared.push({ elementId: id, kind, field: t.field })
  }
  if (!cleared.length) return { record, cleared, warnings: [...new Set(warnings)] }
  return { record: bumpGen({ ...record, values }), cleared, warnings: [...new Set(warnings)] }
}

/** A model file as the change set leaves it: its staged content when it writes the file, else the file. */
export async function stagedJson(tx: InterviewTx, rel: string): Promise<{ value: unknown } | null> {
  const staged = tx.stagedContent(rel)
  let text: string | null
  if (staged !== undefined) text = staged
  else {
    const bytes = await tx.read(rel, MODEL_FILE_MAX)
    text = bytes ? bytes.toString('utf8') : null
  }
  if (text === null) return { value: null }
  try {
    return { value: JSON.parse(text) }
  } catch {
    return null
  }
}

/**
 * The attribute file each classed part and flow begins with when it has none, as the change set leaves the model: its
 * id, type, name and the class its model file holds. A pushed model is pulled back with no file for an element that
 * has no value yet, so an answer for one begins it, as a pull with a value would have written it.
 */
export async function stagedSeeds(tx: InterviewTx): Promise<Map<string, Obj> | null> {
  const structureFile = await stagedJson(tx, 'structure.json')
  const flowsFile = await stagedJson(tx, 'dataflows.json')
  if (!structureFile || !flowsFile) return null
  const seeds = new Map<string, Obj>()
  const add = (node: unknown, elementType: 'component' | 'dataFlow') => {
    if (!isObj(node) || typeof node.id !== 'string' || !isObj(node.classData) || typeof node.classData.id !== 'string') return
    seeds.set(node.id.toLowerCase(), { elementId: node.id, elementType, elementName: typeof node.name === 'string' && node.name ? node.name : node.id, classData: node.classData })
  }
  if (structureFile.value !== null) {
    try {
      for (const c of flattenStructure(structureFile.value as never).components) add(c, 'component')
    } catch {
      return null
    }
  }
  for (const f of (Array.isArray(flowsFile.value) ? flowsFile.value : isObj(flowsFile.value) && Array.isArray(flowsFile.value.dataFlows) ? flowsFile.value.dataFlows : [])) add(f, 'dataFlow')
  return seeds
}
