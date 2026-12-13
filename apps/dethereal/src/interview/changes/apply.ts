/**
 * The change set applied in memory: the model's files as bytes in, the files to write and to remove out, in an order
 * that is safe at any break, with the `unpushed` entries, the record's updates and a summary. Pure: no I/O. The same
 * function runs as the dry run before anything is looked up or written, and again under the lock on the bytes read
 * there.
 *
 * Every op is idempotent on a partly written model: a removal runs its cascades whether or not the element is still
 * there, an upsert records its id whatever the files hold, and an unchanged file is never rewritten. So a retry after a
 * broken commit ends where a clean run does.
 */
import type { Class } from '@dethernety/dt-core'
import type { ClassifiedElement, StubListBytes, stubFiles } from '../../tools/generate-attribute-stubs.tool.js'
import { DataFlowSchema, DataItemSchema, ManifestSchema, StructureSchema } from '../../tools/validate-model.tool.js'
import type { FieldValue, InterviewRecord } from '../record/schema.js'
import {
  ChangeRefused,
  ELEMENT_ID,
  MAX_DEPTH,
  MAX_ELEMENTS,
  MAX_ERRORS,
  SYNCED_SCOPE,
  type DataItemUpsert,
  type ElementUpsert,
  type FlowUpsert,
  type Op,
  type ChangeSetRefusal,
  type OpError,
} from './ops.js'
import { elementKey, MODEL_ENTRY, type ElementKind, type FieldClass, type UnpushedEntry } from './unpushed.js'
import { tidyLayout } from './layout.js'
import { pickHandles, placesOf } from './handles.js'
import { bumpGen, fold } from '../util.js'

/** What a model file may weigh once written: the most the transaction will read back. */
export const MODEL_FILE_MAX = 8 * 1024 * 1024
/** An attribute file, a template-fields file and `scope.json`. */
export const SMALL_FILE_MAX = 1024 * 1024
/** At most this many distinct classes are looked up for one set. */
export const MAX_CLASSES = 100
/**
 * At most this many files written or removed by one part, so its commit fits the ~5 s the turn keeps for it. Measured
 * through the interview transaction, which flushes each folder once per commit: 10–12.5 ms a file at a load average of
 * 10–12, so 250 files take about 3 s at the worst measured rate. A class costs two files (its attribute file and its
 * field list).
 */
export const MAX_STAGED_FILES = 250

export const MANIFEST_REL = 'manifest.json'
export const STRUCTURE_REL = 'structure.json'
export const DATAFLOWS_REL = 'dataflows.json'
export const DATA_ITEMS_REL = 'data-items.json'
export const SCOPE_REL = '.dethereal/scope.json'
export const CORE_RELS = [MANIFEST_REL, STRUCTURE_REL, DATAFLOWS_REL, DATA_ITEMS_REL, SCOPE_REL] as const

/** The basis of a value a change set's `attributes.set` wrote: the only one a later change set may overwrite. */
export const CHANGE_SET_BASIS = 'change_set'
/** A provider's default, as a change set records one. */
export const PROVIDER_DEFAULT_BASIS = 'provider_default'
/** The bases a change set may write over: the server's own values. A person's answer, and anything edited, never. */
const OVERWRITABLE_BASES = new Set([CHANGE_SET_BASIS, 'cleared', PROVIDER_DEFAULT_BASIS, 'fact'])

/** A class's type as the platform's lookup takes it. */
export type ClassType = 'component' | 'boundary' | 'dataflow' | 'data'
/** An element's type as an attribute file names it. */
export type StubElementType = 'component' | 'boundary' | 'dataFlow' | 'dataItem'

/** A class as an element names it (`classData`). */
export type ClassData = ClassifiedElement['classData']

/**
 * One class looked up for a `class.set`: the platform's class (the stubs' template) and the `classData` the element
 * gets. A class that can't be had refuses the set before the apply (prepare.ts).
 */
export type TemplateResult = { classData: ClassData; template: Class }

/** The stubs of one element: C's pure library entry. */
export type StubFilesFn = typeof stubFiles

// Control characters and the line separators, which a class name never needs.
// eslint-disable-next-line no-control-regex -- the control characters are what it removes
const NAME_STRIP = /[\u{0}-\u{1F}\u{7F}-\u{9F}\u{2028}\u{2029}]/gu

/** Text from a class (the platform's or the cache's), as it may be written: no control characters, capped. */
const clean = (v: unknown, max = 256): string => (typeof v === 'string' ? v : '').replace(NAME_STRIP, '').slice(0, max)

/**
 * The `classData` an element gets for `classId` from the platform's class: the id asked for, and the class's name (as
 * the stub lookup cleaned and capped it), category and module cleaned and capped.
 */
export function classDataOf(classId: string, cls: Class): ClassData {
  const moduleId = cls.module?.id
  return {
    id: classId,
    name: typeof cls.name === 'string' ? cls.name : '',
    ...(typeof cls.category === 'string' ? { category: clean(cls.category, 128) } : {}),
    ...(typeof moduleId === 'string' && ELEMENT_ID.test(moduleId) ? { module: { id: moduleId, name: clean(cls.module?.name) } } : {}),
  }
}

export const lookupKey = (classType: ClassType, classId: string): string => `${classType}:${classId}`

const COMPONENT_TYPES: ReadonlySet<unknown> = new Set(['PROCESS', 'STORE', 'EXTERNAL_ENTITY'])

/**
 * A component class binds only to a component of its own type, as the platform's binding refuses otherwise: the
 * element's type as the set leaves it at this op against the class's own. Either one unknown (a cached class carries
 * none) is no mismatch here; the platform still judges it.
 */
export function componentTypeMismatch(elementType: unknown, classComponentType: unknown): { element: string; cls: string; detail: string } | null {
  if (!COMPONENT_TYPES.has(elementType) || !COMPONENT_TYPES.has(classComponentType) || elementType === classComponentType) return null
  const element = String(elementType)
  const cls = String(classComponentType)
  // PROCESS and STORE are one kind of element: its component_type may change. An outside party's kind never does.
  const a = (t: string) => (t === 'EXTERNAL_ENTITY' ? `an ${t}` : `a ${t}`)
  const retype = element !== 'EXTERNAL_ENTITY' && cls !== 'EXTERNAL_ENTITY'
    ? `; only when the person said it is ${a(cls)}, send its element.upsert with component_type ${cls} before the class.set`
    : ''
  return { element, cls, detail: `its class is ${a(cls)} class and the element ${a(element)}; set a class of the element's own type${retype}` }
}

const SUBDIR: Record<ElementKind, string> = { component: 'components', boundary: 'boundaries', flow: 'dataFlows', data_item: 'dataItems' }
const STUB_TYPE: Record<ElementKind, StubElementType> = { component: 'component', boundary: 'boundary', flow: 'dataFlow', data_item: 'dataItem' }
const CLASS_TYPE: Record<ElementKind, ClassType> = { component: 'component', boundary: 'boundary', flow: 'dataflow', data_item: 'data' }

export const attributeRel = (kind: ElementKind, id: string): string => `attributes/${SUBDIR[kind]}/${id}.json`
export const templateFieldsRel = (id: string): string => `.dethereal/template-fields/${id}.json`

/** The extra files an apply may touch for one id: its attribute file under every kind, and its template fields. */
export function filesForId(id: string): string[] {
  if (!ELEMENT_ID.test(id)) return []
  return [...(Object.keys(SUBDIR) as ElementKind[]).map((k) => attributeRel(k, id)), templateFieldsRel(id)]
}

type Json = Record<string, unknown>
interface Boundary extends Json {
  id: string
  name: string
  boundaries?: Boundary[]
  components?: Json[]
}
/** One element in the index: its kind, its node, its boundary (for a part or a boundary), and its nesting. */
type Indexed = { kind: ElementKind; node: Json; parent: Boundary | null; depth: number }

export interface ApplyInput {
  ops: Op[]
  /** Whether a stated fact excepts this element's key (the turn builds it from the facts): such a write is refused. */
  exceptedByFact?: (elementId: string, key: string) => boolean
  /** The bytes of every file the apply may read, absent ones as null: the core files, and `filesForId` of each id. */
  files: ReadonlyMap<string, Buffer | null>
  record: InterviewRecord
  /** The looked-up classes by `lookupKey`; null for the dry run, before any lookup. */
  templates: ReadonlyMap<string, TemplateResult> | null
  stubFiles: StubFilesFn | null
  /** The time the stubs record, as an ISO string. */
  now?: string
  /** A new folder's default boundary id, when there is no `structure.json` yet. */
  defaultBoundaryId?: string
  /** Ids an earlier, broken commit removed: their leftover files go too, when the model no longer holds them. */
  leftovers?: readonly string[]
}

export interface RecordUpdate {
  addIds: string[]
  dropIds: string[]
  setValues: Array<{ elementId: string; field: string; value: FieldValue; basis: string; source: string }>
  dropValuesFor: string[]
  /** The set wrote or removed a file: `unpushed_gen` is raised, so a save running meanwhile keeps `unpushed`. */
  changed?: boolean
}

export interface ApplyResult {
  /** Files to write, in the safe order. */
  writes: Array<{ rel: string; content: string }>
  /** Files to remove, after the writes. */
  removes: string[]
  /** The entries this set adds to `unpushed`. */
  unpushed: UnpushedEntry[]
  record: RecordUpdate
  /** The class lookups the set needs, by element kind at its point in the set, with the ops that need each. */
  lookups: Array<{ classId: string; classType: ClassType; indexes: number[] }>
  /** Every element of the model after the set. */
  elements: Array<{ kind: ElementKind; id: string }>
  /** `removed`: every id the set removes, cascaded flows included, whether or not an earlier commit already did. */
  /** `updated`: each element that was there before its op, with what the set changed on it, in words. */
  summary: { ops: Record<string, number>; removed: string[]; updated: Array<{ id: string; fields: string[] }>; stubs: number; files: number; warnings: string[] }
}

class Errors {
  readonly list: OpError[] = []
  add(index: number | null, code: ChangeSetRefusal, message: string, more: Pick<OpError, 'detail' | 'elements'> = {}): void {
    if (this.list.length < MAX_ERRORS) this.list.push({ index, code, message, ...more })
  }
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
/** An id from a file, for a message: never long, never anything but its charset. */
const shown = (v: unknown): string => {
  const s = String(v)
  return ELEMENT_ID.test(s) ? s : `${s.replace(/[^A-Za-z0-9_-]/g, '?').slice(0, 64)}…`
}
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function parseJson(rel: string, bytes: Buffer | null | undefined, errors: Errors): unknown {
  if (!bytes) return null
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    errors.add(null, 'file_unreadable', `${rel} is not valid JSON`)
    return null
  }
}

/** The model as the apply edits it, with an index rebuilt after every structural change. */
class Model {
  manifest: Json | null = null
  structure: { defaultBoundary: Boundary } | null = null
  flowsFile: Json = {}
  itemsFile: Json = {}
  flows: Json[] = []
  items: Json[] = []
  scope: Json | null = null
  /** Attribute and template-fields files as text, null when absent; only those read or written. */
  readonly extra = new Map<string, string | null>()
  private index: Map<string, Indexed> | null = null
  /** The case-folded ids more than one element holds, as the index's walk found them. */
  private duplicates = new Set<string>()

  /** The files' shapes are checked before any op: anything else is `file_unreadable`, never a throw. */
  constructor(input: ApplyInput, errors: Errors) {
    const bad = (rel: string) => errors.add(null, 'file_unreadable', `${rel} is not in the model file format`)
    const manifest = parseJson(MANIFEST_REL, input.files.get(MANIFEST_REL), errors)
    if (manifest !== null) {
      if (isObject(manifest) && (manifest.model === undefined || isObject(manifest.model))) this.manifest = manifest
      else bad(MANIFEST_REL)
    }
    const structure = parseJson(STRUCTURE_REL, input.files.get(STRUCTURE_REL), errors)
    if (structure !== null) {
      const root = isObject(structure) ? structure.defaultBoundary : undefined
      if (isObject(root) && typeof root.id === 'string') this.structure = structure as { defaultBoundary: Boundary }
      else bad(STRUCTURE_REL)
    }
    const flows = parseJson(DATAFLOWS_REL, input.files.get(DATAFLOWS_REL), errors)
    const flowList = Array.isArray(flows) ? flows : isObject(flows) ? (flows.dataFlows ?? []) : flows === null ? [] : null
    if (Array.isArray(flowList) && flowList.every(isObject)) {
      this.flows = flowList
      if (isObject(flows)) this.flowsFile = flows
    } else bad(DATAFLOWS_REL)
    const items = parseJson(DATA_ITEMS_REL, input.files.get(DATA_ITEMS_REL), errors)
    const itemList = Array.isArray(items) ? items : isObject(items) ? (items.dataItems ?? []) : items === null ? [] : null
    if (Array.isArray(itemList) && itemList.every(isObject)) {
      this.items = itemList
      if (isObject(items)) this.itemsFile = items
    } else bad(DATA_ITEMS_REL)
    const scope = parseJson(SCOPE_REL, input.files.get(SCOPE_REL), errors)
    if (scope !== null) {
      if (isObject(scope)) this.scope = scope
      else bad(SCOPE_REL)
    }
    for (const [rel, bytes] of input.files) {
      if (rel.startsWith('attributes/') || rel.startsWith('.dethereal/template-fields/')) this.extra.set(rel, bytes ? bytes.toString('utf8') : null)
    }
  }

  dirty(): void {
    this.index = null
  }

  /**
   * Every element by its case-folded id. The walk stops past the depth bound and counts as it goes, so a file built
   * to be deep or huge is refused, not walked to the end.
   */
  all(): Map<string, Indexed> {
    if (this.index) return this.index
    const idx = new Map<string, Indexed>()
    const duplicates = new Set<string>()
    const put = (kind: ElementKind, node: Json, parent: Boundary | null, depth: number) => {
      if (typeof node?.id !== 'string') return
      const key = fold(node.id)
      if (idx.has(key)) duplicates.add(key)
      else idx.set(key, { kind, node, parent, depth })
    }
    const walk = (b: Boundary, parent: Boundary | null, depth: number) => {
      if (depth > MAX_DEPTH || idx.size > MAX_ELEMENTS) return
      put('boundary', b, parent, depth)
      for (const c of Array.isArray(b.components) ? b.components : []) if (isObject(c)) put('component', c, b, depth)
      for (const child of Array.isArray(b.boundaries) ? b.boundaries : []) if (isObject(child)) walk(child as Boundary, b, depth + 1)
    }
    if (this.structure) walk(this.structure.defaultBoundary, null, 0)
    for (const f of this.flows) put('flow', f, null, 0)
    for (const d of this.items) put('data_item', d, null, 0)
    this.index = idx
    this.duplicates = duplicates
    return idx
  }

  /** Whether more than one element holds this case-folded id. */
  duplicated(key: string): boolean {
    this.all()
    return this.duplicates.has(key)
  }

  find(id: string): Indexed | undefined {
    return this.all().get(fold(id))
  }

  carriers(): Json[] {
    const out: Json[] = []
    for (const v of this.all().values()) if (v.kind !== 'data_item') out.push(v.node)
    return out
  }
}

const unpushedFor = (kind: ElementKind, id: string, classes: Iterable<FieldClass>): UnpushedEntry[] =>
  ELEMENT_ID.test(id) ? [...new Set(classes)].map((c) => ({ element: elementKey(kind, id), class: c })) : []

/** Remove `item` from `list` when it is there. */
function drop(list: unknown[] | undefined, item: unknown): void {
  const i = list ? list.indexOf(item) : -1
  if (i >= 0) list!.splice(i, 1)
}

/**
 * A carrier that no longer links the data item drops the values on that link, and the field when none are left. No
 * clear is sent for them: the push drops the link, and its values go with it.
 */
function dropLinkValues(carrier: Json, itemId: string): void {
  const values = carrier.dataItemLinkValues
  if (!isObject(values) || !Object.prototype.hasOwnProperty.call(values, itemId)) return
  delete values[itemId]
  if (Object.keys(values).length === 0) delete carrier.dataItemLinkValues
}

/**
 * Apply the ops to the files' bytes. Throws `ChangeRefused` with every error (≤ 20), each with its op index; nothing is
 * returned to write then.
 */
export function applyChanges(input: ApplyInput): ApplyResult {
  const errors = new Errors()
  const m = new Model(input, errors)
  if (errors.list.length > 0) throw new ChangeRefused(errors.list)
  const unpushed: UnpushedEntry[] = []
  const record: RecordUpdate = { addIds: [], dropIds: [], setValues: [], dropValuesFor: [] }
  const lookups = new Map<string, { classId: string; classType: ClassType; indexes: number[] }>()
  const counts: Record<string, number> = {}
  const removed: string[] = []
  /** What each element that was already there had changed, by its id, in words. */
  const updated = new Map<string, Set<string>>()
  const changedOf = new WeakMap<Json, Set<string>>()
  const noteUpdated = (id: string, words: Iterable<string>) => {
    const set = updated.get(id) ?? new Set<string>()
    for (const w of words) set.add(w)
    if (set.size) updated.set(id, set)
  }
  let stubs = 0
  // Warnings as counts by kind: a turn takes only short codes, and an element id would not fit one.
  let noTemplate = 0
  let stubWarnings = 0
  const recordIds = new Set(input.record.ids.map((e) => fold(e.local)))
  const touched = new Set<string>()
  const flowEnds: Array<{ index: number; id: string; ends: [string, string] }> = []
  /** Classed components whose type an op changed, by folded id: a class.set later in the set gives each its class again. */
  const retyped = new Map<string, { index: number; id: string; from: string; to: string }>()

  if (m.all().size > MAX_ELEMENTS) throw new ChangeRefused([{ index: null, code: 'model_too_large', message: `the model holds more than ${MAX_ELEMENTS} elements` }])

  // A new folder: its manifest comes from the set's `manifest.set` (the dry run sees it in memory; the server has
  // created the file before the stage), and its structure starts with the model boundary.
  const named = input.ops.find((o): o is Extract<Op, { op: 'manifest.set' }> => o.op === 'manifest.set' && o.name !== undefined)
  if (!m.manifest) {
    if (!named?.name) throw new ChangeRefused([{ index: null, code: 'manifest_required', message: 'a new model folder needs a manifest.set with a name first' }])
    m.manifest = newManifest(named.name, named.description ?? '', input.defaultBoundaryId ?? 'b-dry-run')
  }
  const newRoot = !m.structure
  if (!m.structure) {
    const model = (m.manifest.model ?? {}) as Json
    const id = typeof model.defaultBoundaryId === 'string' ? model.defaultBoundaryId : (input.defaultBoundaryId ?? 'b-dry-run')
    m.structure = { defaultBoundary: { id, name: String(model.name ?? 'Model'), description: '', boundaries: [], components: [] } }
    m.dirty()
  }
  const root = m.structure.defaultBoundary
  // Each part's place before this write: a flow whose part moves gets its handles picked again.
  const placesBefore = placesOf(root as Json)

  /** The element by its exact id; a case-only twin is a collision. */
  const exact = (id: string, index: number): Indexed | undefined | 'collision' => {
    const hit = m.find(id)
    if (hit && hit.node.id !== id) {
      errors.add(index, 'id_case_collision', `${id} differs only in letter case from ${shown(hit.node.id)}`)
      return 'collision'
    }
    return hit
  }
  const removeFiles = (id: string) => {
    for (const rel of filesForId(id)) if (m.extra.get(rel) !== undefined) m.extra.set(rel, null)
  }
  /** A local id the record lacks: added whatever the files hold, so a retry after a broken commit adds it too. */
  const recordId = (id: string) => {
    if (recordIds.has(fold(id))) return
    record.addIds.push(id)
    recordIds.add(fold(id))
  }
  // The model's own boundary, made here, is a local id like any other: the first save's mapping gives its platform id,
  // so a later turn naming it as a parent still lands.
  if (newRoot) recordId(String(root.id))
  /** The record's key for an element's values, case-folded (the first one, as the record keys it): one map for the set. */
  let valueKeys: Map<string, string> | null = null
  const valueKeyOf = (id: string): string | undefined => {
    if (!valueKeys) {
      valueKeys = new Map()
      for (const k of Object.keys(input.record.values)) if (!valueKeys.has(fold(k))) valueKeys.set(fold(k), k)
    }
    return valueKeys.get(fold(id))
  }
  /**
   * A removed element leaves the record: its id mapping too, whether the files name it by its local id or (after a
   * save) by its platform id. The save works its deletions out from the platform's ids, not from the mapping, and a
   * mapping kept would make a later element of the same local id the old platform element again.
   */
  const forgetId = (id: string) => {
    for (const e of input.record.ids) {
      if (fold(e.local) !== fold(id) && (e.platform === undefined || fold(e.platform) !== fold(id))) continue
      record.dropIds.push(e.local)
      record.dropValuesFor.push(e.local)
      recordIds.delete(fold(e.local))
    }
    record.dropValuesFor.push(id)
  }
  /** Set `key` on `node` when it differs, noting the field class it changes. */
  const setField = (node: Json, classes: Set<FieldClass>, key: string, value: unknown, cls: FieldClass) => {
    if (sameJson(node[key], value)) return
    node[key] = value
    classes.add(cls)
    const words = changedOf.get(node) ?? new Set<string>()
    words.add(FIELD_WORDS[key] ?? key)
    changedOf.set(node, words)
  }
  /** What the op just applied changed on `node`, in words, cleared for the next op. */
  const takeChanged = (node: Json): string[] => {
    const words = changedOf.get(node)
    changedOf.delete(node)
    return words ? [...words] : []
  }

  input.ops.forEach((op, index) => {
    counts[op.op] = (counts[op.op] ?? 0) + 1
    switch (op.op) {
      case 'element.upsert':
        return upsertElement(op, index)
      case 'element.remove':
        return removeElement(op.id, index)
      case 'flow.upsert':
        return upsertFlow(op, index)
      case 'flow.remove':
        return removeFlow(op.id, index)
      case 'data_item.upsert':
        return upsertItem(op, index)
      case 'data_item.remove':
        return removeItem(op.id, index)
      case 'class.set':
        return setClass(op.element_id, op.class_id, index)
      case 'attributes.set':
        return setAttribute(op.element_id, op.field, op.value, index, op.provider)
      case 'scope.set': {
        const scope = (m.scope ??= {})
        if (!sameJson(scope[op.key], op.value)) {
          scope[op.key] = op.value
          if (SYNCED_SCOPE.has(op.key)) unpushed.push(MODEL_ENTRY)
        }
        return
      }
      case 'manifest.set': {
        const model = (m.manifest!.model ??= {}) as Json
        const before = JSON.stringify(model)
        if (op.name !== undefined) model.name = op.name
        if (op.description !== undefined) model.description = op.description
        if (JSON.stringify(model) !== before) unpushed.push(MODEL_ENTRY)
        return
      }
    }
  })

  function upsertElement(op: ElementUpsert, index: number) {
    const kind: ElementKind = op.kind === 'boundary' ? 'boundary' : 'component'
    const hit = exact(op.id, index)
    if (hit === 'collision') return
    if (hit && hit.kind !== kind) return errors.add(index, 'kind_changed', `${op.id} is a ${hit.kind.replace('_', ' ')}; its kind never changes`)
    if (kind === 'boundary' && (op.crown_jewel !== undefined || op.component_type !== undefined)) {
      return errors.add(index, 'op_invalid', 'crown_jewel and component_type are for components')
    }
    if (kind === 'component' && (op.zone !== undefined || op.domains !== undefined)) return errors.add(index, 'op_invalid', 'zone and domains are for boundaries')
    if (op.kind === 'external_entity' && op.component_type !== undefined) return errors.add(index, 'op_invalid', 'an outside party has no component_type')
    if (hit && kind === 'component' && (hit.node.type === 'EXTERNAL_ENTITY') !== (op.kind === 'external_entity')) {
      const was = hit.node.type === 'EXTERNAL_ENTITY' ? 'is an outside party' : 'is a part of the system'
      return errors.add(index, 'kind_changed', `${op.id} ${was}; its kind never changes`)
    }
    const isRoot = hit?.node === root
    if (isRoot && op.parent !== undefined && op.parent !== root.id) return errors.add(index, 'op_invalid', 'the model boundary has no parent')
    let parent: Boundary | null = null
    if (!isRoot) {
      const parentId = op.parent ?? (hit?.parent?.id as string | undefined) ?? root.id
      const p = exact(parentId, index)
      if (p === 'collision') return
      // A parent is placed into at this op, so it must exist here: in the files or from an earlier op of the set.
      if (!p || p.kind !== 'boundary') return errors.add(index, 'parent_not_found', `parent ${parentId} is not a boundary`)
      parent = p.node as Boundary
      if (kind === 'boundary' && hit && (parent === hit.node || isInside(parent, hit.node as Boundary))) {
        return errors.add(index, 'boundary_cycle', `${op.id} can't go inside itself`)
      }
    }
    const classes = new Set<FieldClass>()
    const node: Json = hit?.node ?? { id: op.id, name: op.name }
    if (!hit) {
      classes.add('properties').add('structure').add('layout')
      if (kind === 'boundary') Object.assign(node, { boundaries: [], components: [] })
      else node.type = op.kind === 'external_entity' ? 'EXTERNAL_ENTITY' : (op.component_type ?? 'PROCESS')
    }
    setField(node, classes, 'name', op.name, 'properties')
    if (op.description !== undefined) setField(node, classes, 'description', op.description, 'properties')
    if (op.component_type !== undefined) {
      // A class is for one type of part: the platform keeps an element's class when its type changes, and refuses it.
      const cls = hit ? (node.classData as Json | null | undefined) : undefined
      if (hit && cls?.id && node.type !== op.component_type && !retyped.has(fold(op.id))) {
        retyped.set(fold(op.id), { index, id: op.id, from: String(node.type), to: op.component_type })
      }
      setField(node, classes, 'type', op.component_type, 'properties')
    }
    if (op.position) {
      setField(node, classes, 'positionX', op.position.x, 'layout')
      setField(node, classes, 'positionY', op.position.y, 'layout')
    }
    if (op.zone !== undefined) setField(node, classes, 'zone', op.zone, 'asset_context')
    if (op.domains !== undefined) setField(node, classes, 'domains', op.domains, 'asset_context')
    if (op.crown_jewel !== undefined) setField(node, classes, 'crownJewel', op.crown_jewel, 'asset_context')
    if (hit) noteUpdated(op.id, takeChanged(node))
    if (parent && hit?.parent !== parent) {
      if (hit?.parent) drop((kind === 'boundary' ? hit.parent.boundaries : hit.parent.components) as unknown[] | undefined, node)
      const into = kind === 'boundary' ? (parent.boundaries ??= []) : (parent.components ??= [])
      ;(into as Json[]).push(node)
      if (node.parentBoundary !== undefined) node.parentBoundary = { id: parent.id }
      if (hit) {
        classes.add('structure')
        noteUpdated(op.id, ['parent'])
        // Its old position was within its old boundary: without a new one, the layout places it in this one.
        if (!op.position) {
          delete node.positionX
          delete node.positionY
        }
      }
      m.dirty()
    }
    recordId(op.id)
    touched.add(fold(op.id))
    unpushed.push(...unpushedFor(kind, op.id, classes))
  }

  function isInside(b: Boundary, ancestor: Boundary): boolean {
    for (const child of ancestor.boundaries ?? []) if (child === b || isInside(b, child)) return true
    return false
  }

  /** The cascades of a part's removal, run whether or not the part is still there: its flows and its crown jewels. */
  function removeElement(id: string, index: number) {
    const hit = exact(id, index)
    if (hit === 'collision') return
    if (hit && hit.kind !== 'component' && hit.kind !== 'boundary') return errors.add(index, 'kind_changed', `${id} is not a part or a boundary`)
    if (hit?.node === root) return errors.add(index, 'op_invalid', "the model boundary can't be removed")
    if (hit?.kind === 'boundary') {
      const b = hit.node as Boundary
      if ((b.boundaries?.length ?? 0) > 0 || (b.components?.length ?? 0) > 0) return errors.add(index, 'boundary_not_empty', `${id} still holds parts or boundaries`)
    }
    for (const f of [...m.flows]) {
      const ends = [(f.source as Json | undefined)?.id, (f.target as Json | undefined)?.id]
      if (!ends.includes(id)) continue
      // A flow an earlier op of this set changed would be undone here: the order would decide the result.
      if (typeof f.id === 'string' && touched.has(fold(f.id))) return errors.add(index, 'removed_in_set', `flow ${f.id} goes with ${id}; send the change without it`)
      removeFlow(String(f.id), index)
    }
    if (hit) {
      drop((hit.kind === 'boundary' ? hit.parent?.boundaries : hit.parent?.components) as unknown[] | undefined, hit.node)
      m.dirty()
    }
    const jewels = m.scope?.crown_jewel_elements
    if (isObject(jewels)) {
      for (const [k, ids] of Object.entries(jewels)) if (Array.isArray(ids) && ids.includes(id)) jewels[k] = ids.filter((x) => x !== id)
    }
    removeFiles(id)
    forgetId(id)
    removed.push(id)
    if (ELEMENT_ID.test(id)) unpushed.push({ element: elementKey(hit?.kind ?? 'component', id), removed: true })
  }

  function upsertFlow(op: FlowUpsert, index: number) {
    const hit = exact(op.id, index)
    if (hit === 'collision') return
    if (hit && hit.kind !== 'flow') return errors.add(index, 'kind_changed', `${op.id} is not a flow`)
    const classes = new Set<FieldClass>()
    const node: Json = hit?.node ?? { id: op.id, name: op.name, source: { id: op.source }, target: { id: op.target } }
    if (!hit) {
      m.flows.push(node)
      m.dirty()
      classes.add('properties').add('structure')
    }
    setField(node, classes, 'name', op.name, 'properties')
    if (op.description !== undefined) setField(node, classes, 'description', op.description, 'properties')
    setField(node, classes, 'source', { id: op.source }, 'structure')
    setField(node, classes, 'target', { id: op.target }, 'structure')
    if (op.source_handle !== undefined) setField(node, classes, 'sourceHandle', op.source_handle, 'layout')
    if (op.target_handle !== undefined) setField(node, classes, 'targetHandle', op.target_handle, 'layout')
    // A flow's ends need only exist once the whole set is applied.
    flowEnds.push({ index, id: op.id, ends: [op.source, op.target] })
    if (hit) noteUpdated(op.id, takeChanged(node))
    recordId(op.id)
    touched.add(fold(op.id))
    unpushed.push(...unpushedFor('flow', op.id, classes))
  }

  function removeFlow(id: string, index: number) {
    const hit = exact(id, index)
    if (hit === 'collision') return
    if (hit && hit.kind !== 'flow') return errors.add(index, 'kind_changed', `${id} is not a flow`)
    if (hit) {
      drop(m.flows, hit.node)
      m.dirty()
    }
    removeFiles(id)
    forgetId(id)
    removed.push(id)
    if (ELEMENT_ID.test(id)) unpushed.push({ element: elementKey('flow', id), removed: true })
  }

  function upsertItem(op: DataItemUpsert, index: number) {
    const hit = exact(op.id, index)
    if (hit === 'collision') return
    if (hit && hit.kind !== 'data_item') return errors.add(index, 'kind_changed', `${op.id} is not a data item`)
    const classes = new Set<FieldClass>()
    const node: Json = hit?.node ?? { id: op.id, name: op.name }
    if (!hit) {
      m.items.push(node)
      m.dirty()
      classes.add('properties')
    }
    setField(node, classes, 'name', op.name, 'properties')
    if (op.description !== undefined) setField(node, classes, 'description', op.description, 'properties')
    if (op.sensitivity !== undefined) setField(node, classes, 'sensitivity', op.sensitivity, 'asset_context')
    if (op.regulatory_flags !== undefined) setField(node, classes, 'regulatory_flags', op.regulatory_flags, 'asset_context')
    if (op.is_credential !== undefined) setField(node, classes, 'is_credential', op.is_credential, 'asset_context')
    if (op.origin !== undefined) setField(node, classes, 'origin', op.origin, 'asset_context')
    if (op.carried_by !== undefined) {
      const want = new Set<string>()
      for (const c of op.carried_by) {
        const e = exact(c, index)
        if (e === 'collision') return
        if (!e || e.kind === 'data_item') return errors.add(index, 'carrier_not_found', `carrier ${c} is not a part, boundary or flow`)
        want.add(String(e.node.id))
      }
      for (const carrier of m.carriers()) {
        const ids = Array.isArray(carrier.dataItemIds) ? (carrier.dataItemIds as unknown[]) : []
        const should = want.has(String(carrier.id))
        if (ids.includes(op.id) === should) continue
        carrier.dataItemIds = should ? [...ids, op.id] : ids.filter((x) => x !== op.id)
        // A link removed takes its values; a link added starts without any left over from an earlier one.
        dropLinkValues(carrier, op.id)
        unpushed.push(...unpushedFor(m.find(String(carrier.id))!.kind, String(carrier.id), ['structure']))
        if (hit) noteUpdated(op.id, ['carriers'])
      }
    }
    if (hit) noteUpdated(op.id, takeChanged(node))
    recordId(op.id)
    touched.add(fold(op.id))
    unpushed.push(...unpushedFor('data_item', op.id, classes))
  }

  /** A data item leaves every carrier whether or not it is still listed itself. */
  function removeItem(id: string, index: number) {
    const hit = exact(id, index)
    if (hit === 'collision') return
    if (hit && hit.kind !== 'data_item') return errors.add(index, 'kind_changed', `${id} is not a data item`)
    if (hit) {
      drop(m.items, hit.node)
      m.dirty()
    }
    for (const carrier of m.carriers()) {
      const ids = carrier.dataItemIds
      // Values left for the item without a link to it go too, so none outlives the item.
      if (!Array.isArray(ids) || !ids.includes(id)) {
        dropLinkValues(carrier, id)
        continue
      }
      carrier.dataItemIds = ids.filter((x) => x !== id)
      dropLinkValues(carrier, id)
      unpushed.push(...unpushedFor(m.find(String(carrier.id))!.kind, String(carrier.id), ['structure']))
    }
    removeFiles(id)
    forgetId(id)
    removed.push(id)
    if (ELEMENT_ID.test(id)) unpushed.push({ element: elementKey('data_item', id), removed: true })
  }

  function setClass(elementId: string, classId: string, index: number) {
    const hit = exact(elementId, index)
    if (hit === 'collision') return
    if (!hit) return errors.add(index, 'element_not_found', `${elementId} is not in the model`)
    const classType = CLASS_TYPE[hit.kind]
    const key = lookupKey(classType, classId)
    const entry = lookups.get(key) ?? { classId, classType, indexes: [] }
    entry.indexes.push(index)
    lookups.set(key, entry)
    if (input.templates === null) {
      // The dry run: the class is taken as found, so later ops see an element with a class.
      hit.node.classData = { id: classId, name: classId }
      retyped.delete(fold(elementId))
      return
    }
    const found = input.templates.get(key)
    if (!found) return errors.add(index, 'files_changed', `${elementId} changed kind since the set was checked; send it again`)
    const mismatch = hit.kind === 'component' ? componentTypeMismatch(hit.node.type, found.template.type) : null
    if (mismatch) {
      const id = String(hit.node.id)
      return errors.add(index, 'class_type_mismatch', `class ${classId} is for a ${mismatch.cls}; ${elementId} is a ${mismatch.element}`, {
        detail: mismatch.detail,
        ...(ELEMENT_ID.test(id) ? { elements: [id] } : {}),
      })
    }
    const before = JSON.stringify(hit.node.classData)
    hit.node.classData = found.classData
    retyped.delete(fold(elementId))
    const id = String(hit.node.id)
    if (input.stubFiles) {
      const attrRel = attributeRel(hit.kind, id)
      const tfRel = templateFieldsRel(id)
      const cur = (rel: string) => {
        const v = m.extra.get(rel)
        return v === undefined || v === null ? null : Buffer.from(v)
      }
      const list: StubListBytes = cur(tfRel)
      const element: ClassifiedElement = { id, name: String(hit.node.name ?? id), elementType: STUB_TYPE[hit.kind], classData: found.classData }
      const out = input.stubFiles(found.template, element, cur(attrRel), list, { now: input.now ?? new Date().toISOString(), touchUnchanged: false })
      // Warnings leave as codes only: C's texts are free text, and a turn passes codes on.
      if (out.outcome === 'no_template') noTemplate++
      else if (out.warnings.length > 0) stubWarnings++
      if (out.outcome === 'failed') return errors.add(index, 'stub_failed', `the stubs of ${id} could not be made (${out.reason ?? 'unknown'})`)
      if (out.attribute !== null && m.extra.get(attrRel) !== out.attribute) {
        m.extra.set(attrRel, out.attribute)
        stubs++
      }
      if (out.templateFields !== null) m.extra.set(tfRel, out.templateFields)
    }
    touched.add(fold(id))
    if (before !== JSON.stringify(found.classData)) {
      unpushed.push(...unpushedFor(hit.kind, id, ['properties', 'attributes']))
      noteUpdated(id, ['class'])
    }
  }

  /** `provider`: the value is that provider's default (the parse checked the pair); none, the person's answer. */
  function setAttribute(elementId: string, field: string, value: FieldValue, index: number, provider?: string) {
    const hit = exact(elementId, index)
    if (hit === 'collision') return
    if (!hit) return errors.add(index, 'element_not_found', `${elementId} is not in the model`)
    if (!hit.node.classData) return errors.add(index, 'class_required', `${elementId} has no class yet: set its class first`)
    const id = String(hit.node.id)
    // A stated exception wins over any write, a re-apply over a server-owned value included.
    if (input.exceptedByFact?.(id, field)) return errors.add(index, 'excepted_by_fact', `${field} on ${id} is excepted by a stated fact`)
    const valueKey = valueKeyOf(id)
    const fields = valueKey === undefined ? undefined : input.record.values[valueKey]
    const prior = fields && Object.hasOwn(fields, field) ? fields[field] : undefined
    // Never over an answer, an edited value, or one the record holds in quarantine until the person confirms it.
    if (prior && (prior.edited || prior.quarantined || !OVERWRITABLE_BASES.has(prior.basis))) {
      return errors.add(index, 'value_not_server_owned', `${field} on ${id} was set by an answer, edited, or awaits confirmation; it isn't overwritten here`)
    }
    if (input.templates === null) return // the dry run doesn't read attribute files
    const rel = attributeRel(hit.kind, id)
    const text = m.extra.get(rel)
    let file: Json
    if (text === undefined || text === null) {
      file = { elementId: id, elementType: STUB_TYPE[hit.kind], elementName: String(hit.node.name ?? id), classData: hit.node.classData, attributes: {} }
    } else {
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return errors.add(index, 'file_unreadable', `${rel} is not valid JSON`)
      }
      if (!isObject(parsed) || !isObject(parsed.attributes)) return errors.add(index, 'attribute_file_legacy', `${rel} is in the old flat format; regenerate its stubs first`)
      file = parsed
    }
    const attrs = file.attributes as Json
    if (!sameJson(attrs[field], value)) {
      attrs[field] = value
      m.extra.set(rel, JSON.stringify(file, null, 2))
      unpushed.push(...unpushedFor(hit.kind, id, ['attributes']))
    }
    record.setValues.push({ elementId: id, field, value, ...(provider ? { basis: PROVIDER_DEFAULT_BASIS, source: `provider:${provider}` } : { basis: CHANGE_SET_BASIS, source: 'change_set' }) })
    touched.add(fold(id))
  }

  // Ids an earlier, broken commit removed: their files go too, once the model no longer holds them.
  for (const id of input.leftovers ?? []) if (!m.find(id)) removeFiles(id)

  // The model as a whole, after every op.
  for (const { index, id, from, to } of retyped.values()) {
    // Changed back within the set: its class is the one it had.
    if (m.find(id)?.node.type === from) continue
    errors.add(index, 'class_type_mismatch', `${id} becomes a ${to} and keeps the class it had as a ${from}`, {
      detail: `its type changes from ${from} to ${to} while it keeps its class; send a class.set of a ${to} class for it after the element.upsert, in the same set, its own class again when that is one`,
      ...(ELEMENT_ID.test(id) ? { elements: [id] } : {}),
    })
  }
  for (const { index, id, ends } of flowEnds) {
    if (!m.find(id)) continue
    for (const end of ends) {
      const e = m.find(end)
      if (!e || e.kind !== 'component' || e.node.id !== end) errors.add(index, 'flow_end_not_found', `flow end ${end} is not a part`)
    }
  }
  const idx = m.all()
  if (idx.size > MAX_ELEMENTS) errors.add(null, 'model_too_large', `the model would hold more than ${MAX_ELEMENTS} elements`)
  let deepest = 0
  for (const v of idx.values()) if (v.kind === 'boundary') deepest = Math.max(deepest, v.depth)
  if (deepest >= MAX_DEPTH) errors.add(null, 'model_too_deep', `boundaries nest ${deepest + 1} deep; at most ${MAX_DEPTH}`)
  // A touched id must be unique once case-folded across all kinds: one attribute file each on a case-insensitive disk.
  for (const id of touched) if (m.duplicated(id)) errors.add(null, 'duplicate_id', `${shown(id)} is used by more than one element`)
  if (errors.list.length > 0) throw new ChangeRefused(errors.list)

  // The map tidied: each boundary fits what it holds (the first push's import would give one without a size a fixed
  // 400×300), nothing overlaps, and a piece written without a position is placed near the pieces its flows join.
  for (const { kind, id } of tidyLayout(root, m.flows)) unpushed.push(...unpushedFor(kind, id, ['layout']))
  // The flows' handles, from where their parts now sit.
  for (const id of pickHandles(root as Json, m.flows, placesBefore)) unpushed.push(...unpushedFor('flow', id, ['layout']))

  // The files, schema-checked and sized; only those whose content changed are written.
  const out = new Map<string, string>()
  out.set(MANIFEST_REL, JSON.stringify(m.manifest, null, 2))
  out.set(STRUCTURE_REL, JSON.stringify(m.structure, null, 2))
  out.set(DATAFLOWS_REL, JSON.stringify({ ...m.flowsFile, dataFlows: m.flows }, null, 2))
  out.set(DATA_ITEMS_REL, JSON.stringify({ ...m.itemsFile, dataItems: m.items }, null, 2))
  if (m.scope) out.set(SCOPE_REL, JSON.stringify(m.scope, null, 2))
  const checks: Array<[string, { success: boolean }]> = [
    [MANIFEST_REL, ManifestSchema.safeParse(m.manifest)],
    [STRUCTURE_REL, StructureSchema.safeParse(m.structure)],
    ...m.flows.map((f): [string, { success: boolean }] => [DATAFLOWS_REL, DataFlowSchema.safeParse(f)]),
    ...m.items.map((d): [string, { success: boolean }] => [DATA_ITEMS_REL, DataItemSchema.safeParse(d)]),
  ]
  for (const [rel, r] of checks) if (!r.success) errors.add(null, 'schema_invalid', `${rel} would not match the model schema`)

  // A core file is compared as data, so formatting alone never rewrites it; an attribute or template-fields file byte
  // for byte.
  const original = (rel: string): string | null => {
    const b = input.files.get(rel)
    if (!b) return null
    if (!(CORE_RELS as readonly string[]).includes(rel)) return b.toString('utf8')
    try {
      const v = JSON.parse(b.toString('utf8')) as unknown
      if (rel === DATAFLOWS_REL && Array.isArray(v)) return JSON.stringify({ dataFlows: v }, null, 2)
      if (rel === DATA_ITEMS_REL && Array.isArray(v)) return JSON.stringify({ dataItems: v }, null, 2)
      return JSON.stringify(v, null, 2)
    } catch {
      return b.toString('utf8')
    }
  }
  const writes: Array<{ rel: string; content: string }> = []
  const removes: string[] = []
  const write = (rel: string, content: string, max: number) => {
    if (Buffer.byteLength(content, 'utf8') > max) return errors.add(null, 'file_too_large', `${rel} would be larger than ${max} bytes`)
    if (original(rel) !== content) writes.push({ rel, content })
  }
  // The safe order: attribute and template-fields files first, then the files that refer to them, removals last.
  for (const [rel, content] of [...m.extra].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (content === null) {
      if (input.files.get(rel)) removes.push(rel)
    } else write(rel, content, SMALL_FILE_MAX)
  }
  for (const rel of [DATA_ITEMS_REL, STRUCTURE_REL, DATAFLOWS_REL, MANIFEST_REL, SCOPE_REL]) {
    const content = out.get(rel)
    if (content !== undefined) write(rel, content, rel === SCOPE_REL ? SMALL_FILE_MAX : MODEL_FILE_MAX)
  }
  if (writes.length + removes.length > MAX_STAGED_FILES) {
    errors.add(null, 'part_too_large', `this part writes ${writes.length + removes.length} files; at most ${MAX_STAGED_FILES} in one turn: send it in parts`)
  }
  if (errors.list.length > 0) throw new ChangeRefused(errors.list)

  return {
    writes,
    removes,
    unpushed,
    record: { ...record, changed: writes.length + removes.length > 0 },
    lookups: [...lookups.values()],
    elements: [...idx.values()].map((v) => ({ kind: v.kind, id: String(v.node.id) })),
    summary: {
      ops: counts,
      removed,
      updated: [...updated].filter(([id]) => !removed.some((r) => fold(r) === fold(id))).map(([id, words]) => ({ id, fields: [...words] })),
      stubs,
      files: writes.length + removes.length,
      warnings: [...(noTemplate ? [`stub_no_template:${noTemplate}`] : []), ...(stubWarnings ? [`stub_warning:${stubWarnings}`] : [])],
    },
  }
}

/** A model file's key as the say-back names a change to it. */
const FIELD_WORDS: Record<string, string> = {
  positionX: 'position', positionY: 'position', crownJewel: 'crown jewel', sourceHandle: 'handles', targetHandle: 'handles',
  source: 'ends', target: 'ends', regulatory_flags: 'regulatory flags', is_credential: 'credential',
}

/** A new folder's manifest: the split format, no platform id yet, no modules (the server derives them at a push). */
export function newManifest(name: string, description: string, defaultBoundaryId: string): Json {
  return { schemaVersion: '2.0.0', format: 'split', model: { id: null, name, description, defaultBoundaryId }, modules: [] }
}

/** The record with an apply's updates: ids added and dropped, values set (server-written) and dropped. */
export function applyRecordUpdate(record: InterviewRecord, update: RecordUpdate): InterviewRecord {
  const dropped = new Set(update.dropIds.map(fold))
  const ids = record.ids.filter((e) => !dropped.has(fold(e.local)))
  const have = new Set(ids.map((e) => fold(e.local)))
  for (const id of update.addIds) if (!have.has(fold(id))) ids.push({ local: id })
  const values: InterviewRecord['values'] = {}
  const gone = new Set(update.dropValuesFor.map(fold))
  // The record keys a value by the element's id as first written: a case-only difference is the same element.
  const keyOf = new Map<string, string>()
  for (const [el, fields] of Object.entries(record.values)) {
    if (gone.has(fold(el))) continue
    values[el] = { ...fields }
    if (!keyOf.has(fold(el))) keyOf.set(fold(el), el)
  }
  for (const { elementId, field, value, basis, source } of update.setValues) {
    const key = keyOf.get(fold(elementId)) ?? elementId
    keyOf.set(fold(elementId), key)
    values[key] = { ...(values[key] ?? {}), [field]: { basis, value, source, written_by_server: true } }
  }
  // Every set that changed a file moves the counter a save compares.
  const next = { ...record, ids, values }
  return update.changed ? bumpGen(next) : next
}
