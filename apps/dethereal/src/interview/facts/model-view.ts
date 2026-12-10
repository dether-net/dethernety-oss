/**
 * The model as the shared facts read it: components with their type, name, class and boundary; boundaries with their
 * parent and direct children; flows with their ends. Built from the model files and the class data (name and category):
 * as given, or else as each component's `classData` holds it (the change set writes it from the platform's class), a
 * category no copy holds taken from the class cache (the platform's export of a model has none). Never
 * throws. A model it can't read exactly (an id used twice, an entry with no id or an
 * unknown type, a flow whose ends it can't read, one class id whose class data disagree on a field both hold) is marked `unreadable`, and the split then covers nothing: each lost
 * or overwritten entry could otherwise widen what a fact clearly covers.
 */

import { isObj, type Obj } from '../util.js'
import type { ClassRefLike } from '../../utils/class-key.js'

export type ComponentType = 'PROCESS' | 'STORE' | 'EXTERNAL_ENTITY'

export interface FactComponent {
  id: string
  name: string
  type: ComponentType
  classId: string | null
  /** The boundary it sits in directly */
  parent: string
}

export interface FactBoundary {
  id: string
  parent: string | null
  components: string[]
}

export interface FactFlow {
  id: string
  source: string
  target: string
  classId?: string | null
}

/** A class as the platform describes it: only its name, category and module are read. */
export interface FactClass {
  name?: string
  category?: string
  module?: string
}

/** A data item: its name and its class as the model files hold it. */
export interface FactDataItem {
  id: string
  name: string
  classData: ClassRefLike | null
}

/** An element that keeps or carries a data item (its `dataItemIds`), with what a placement's list records of it. */
export interface DataCarrier {
  kind: 'component' | 'boundary' | 'flow'
  id: string
  /** A component's type */
  type?: ComponentType
}

export interface FactModel {
  components: ReadonlyMap<string, FactComponent>
  boundaries: ReadonlyMap<string, FactBoundary>
  flows: ReadonlyMap<string, FactFlow>
  /** The flows out of and into each element, so a split never scans every flow per element */
  outOf: ReadonlyMap<string, readonly FactFlow[]>
  into: ReadonlyMap<string, readonly FactFlow[]>
  classes: ReadonlyMap<string, FactClass>
  /** The data items, when the caller read them */
  dataItems: ReadonlyMap<string, FactDataItem>
  /** Each data item's carriers: the components, boundaries and flows that list it */
  carriers: ReadonlyMap<string, readonly DataCarrier[]>
  /** The root boundary's id */
  root: string | null
  /** The model could not be read exactly: the split covers nothing */
  unreadable: boolean
}

/** The class categories of people and their devices. */
export const PEOPLE_CATEGORIES: ReadonlySet<string> = new Set(['External Actors', 'Client Devices', 'User Devices'])
/** The class category of outside services. */
export const SERVICE_CATEGORY = 'External Services'

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const TYPES: readonly string[] = ['PROCESS', 'STORE', 'EXTERNAL_ENTITY']
/** A list key as the model files hold it: absent, null, or an array. */
const list = (v: unknown): unknown[] | null => (v === undefined || v === null ? [] : Array.isArray(v) ? v : null)

export function factModel(
  structure: unknown, dataFlows: unknown, given?: ReadonlyMap<string, FactClass>, dataItemList: unknown = [],
  /** The class cache's categories, by class id: a class whose data in the files holds none takes its category from here */
  categories?: ReadonlyMap<string, string>,
): FactModel {
  const components = new Map<string, FactComponent>()
  const read = new Map<string, FactClass>()
  const boundaries = new Map<string, FactBoundary>()
  const flows = new Map<string, FactFlow>()
  const ids = new Set<string>()
  let unreadable = false
  let root: string | null = null
  const carriers = new Map<string, DataCarrier[]>()
  /** The data items an element lists, as carriers of each. */
  const carries = (holder: Obj, carrier: DataCarrier) => {
    const listed = list(holder.dataItemIds)
    if (!listed) {
      unreadable = true
      return
    }
    for (const d of new Set(listed)) if (typeof d === 'string' && d) carriers.set(d, [...(carriers.get(d) ?? []), carrier])
  }
  /** A class as an element's `classData` holds it: one class id with two different descriptions can't be read. */
  const noteClass = (classId: string, cd: Obj) => {
    const module = isObj(cd.module) ? str(cd.module.name) : null
    const cls: FactClass = { ...(str(cd.name) ? { name: cd.name as string } : {}), ...(str(cd.category) ? { category: cd.category as string } : {}), ...(module ? { module } : {}) }
    const seen = read.get(classId)
    if (!seen) {
      read.set(classId, cls)
      return
    }
    // The platform's export and a class looked up for a stub hold the same class with different fields (the export
    // has no category): only a field both hold and disagree on is two classes. One only one holds is dropped, so the
    // class reads the same in any order, and as it will once the model is pulled back.
    const keys = ['name', 'category', 'module'] as const
    if (keys.some((k) => seen[k] !== undefined && cls[k] !== undefined && seen[k] !== cls[k])) {
      unreadable = true
      return
    }
    const both: FactClass = {}
    for (const k of keys) if (seen[k] !== undefined && seen[k] === cls[k]) both[k] = seen[k]
    read.set(classId, both)
  }
  // Ids compared case-folded, as the record compares them: two ids one case apart would be one element there.
  const claim = (id: string | null): id is string => {
    if (!id || ids.has(id.toLowerCase())) {
      unreadable = true
      return false
    }
    ids.add(id.toLowerCase())
    return true
  }

  if (structure !== null && structure !== undefined) {
    if (!isObj(structure) || !isObj(structure.defaultBoundary) || !str(structure.defaultBoundary.id)) unreadable = true
    else {
      const stack: Array<{ b: Obj; parent: string | null }> = [{ b: structure.defaultBoundary, parent: null }]
      root = structure.defaultBoundary.id as string
      while (stack.length) {
        const { b, parent } = stack.pop()!
        const id = str(b.id)
        if (!claim(id)) continue
        const boundary: FactBoundary = { id, parent, components: [] }
        boundaries.set(id, boundary)
        carries(b, { kind: 'boundary', id })
        const cs = list(b.components)
        const bs = list(b.boundaries)
        if (!cs || !bs) {
          unreadable = true
          continue
        }
        for (const c of cs) {
          const cid = isObj(c) ? str(c.id) : null
          if (!isObj(c) || !TYPES.includes(c.type as string)) unreadable = true
          if (!isObj(c) || !claim(cid)) continue
          if (!TYPES.includes(c.type as string)) continue
          const classId = isObj(c.classData) ? str(c.classData.id) : null
          if (classId && !given) noteClass(classId, c.classData as Obj)
          components.set(cid, { id: cid, name: typeof c.name === 'string' ? c.name : '', type: c.type as ComponentType, classId, parent: id })
          carries(c, { kind: 'component', id: cid, type: c.type as ComponentType })
          boundary.components.push(cid)
        }
        for (const child of bs) {
          if (!isObj(child)) unreadable = true
          else stack.push({ b: child, parent: id })
        }
      }
    }
  }

  const fl = list(dataFlows)
  if (!fl) unreadable = true
  for (const f of fl ?? []) {
    const id = isObj(f) ? str(f.id) : null
    const source = isObj(f) && isObj(f.source) ? str(f.source.id) : null
    const target = isObj(f) && isObj(f.target) ? str(f.target.id) : null
    if (!claim(id) || !source || !target) {
      unreadable = true
      continue
    }
    const classId = isObj((f as Obj).classData) ? str(((f as Obj).classData as Obj).id) : null
    if (classId && !given) noteClass(classId, (f as Obj).classData as Obj)
    flows.set(id, { id, source, target, ...(classId ? { classId } : {}) })
    carries(f as Obj, { kind: 'flow', id })
  }
  // Data items share the elements' ids space: an item one case apart from an element, or another item, is one id.
  const dataItems = new Map<string, FactDataItem>()
  const items = list(dataItemList)
  if (!items) unreadable = true
  for (const d of items ?? []) {
    const id = isObj(d) ? str(d.id) : null
    if (!claim(id)) continue
    const cd = isObj(d) && isObj(d.classData) ? (d.classData as ClassRefLike) : null
    dataItems.set(id, { id, name: isObj(d) && typeof d.name === 'string' ? d.name : '', classData: cd })
  }
  const outOf = new Map<string, FactFlow[]>()
  const into = new Map<string, FactFlow[]>()
  for (const f of flows.values()) {
    outOf.set(f.source, [...(outOf.get(f.source) ?? []), f])
    into.set(f.target, [...(into.get(f.target) ?? []), f])
  }
  // A category no element's class data holds (the platform's export leaves it out) is the class cache's, when it has one.
  if (categories) for (const [id, c] of read) if (c.category === undefined && categories.has(id)) read.set(id, { ...c, category: categories.get(id)! })
  return { components, boundaries, flows, outOf, into, classes: given ?? read, dataItems, carriers, root, unreadable }
}

/** The flows whose source is `from` and target is `to` (either may be null for any). */
export function flowsBetween(model: FactModel, from: string | null, to: string | null): FactFlow[] {
  if (from !== null) return (model.outOf.get(from) ?? []).filter((f) => to === null || f.target === to)
  if (to !== null) return [...(model.into.get(to) ?? [])]
  return [...model.flows.values()]
}

/** Each model's reach sets, by their starts: a model is read once per turn or read, and asked again per part. */
const reachCache = new WeakMap<FactModel, Map<string, ReadonlySet<string>>>()

/** The elements reached from the starts along the flows' direction, over any number of hops; the starts only when a flow comes back to them. */
export function reachedFrom(model: FactModel, starts: Iterable<string>): ReadonlySet<string> {
  const queue = [...new Set(starts)].sort()
  const key = queue.join('\u0000')
  let byStarts = reachCache.get(model)
  if (!byStarts) reachCache.set(model, (byStarts = new Map()))
  const known = byStarts.get(key)
  if (known) return known
  const reached = new Set<string>()
  byStarts.set(key, reached)
  for (let i = 0; i < queue.length; i++) {
    for (const f of model.outOf.get(queue[i]!) ?? []) {
      if (reached.has(f.target)) continue
      reached.add(f.target)
      queue.push(f.target)
    }
  }
  return reached
}

/** Whether a flow runs between the two elements, in either direction. */
export const linked = (model: FactModel, a: string, b: string): boolean =>
  flowsBetween(model, a, b).length > 0 || flowsBetween(model, b, a).length > 0

/** The boundary and its ancestors, innermost first, up to and including the root. */
export function ancestry(model: FactModel, boundaryId: string | null): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (let b = boundaryId; b && !seen.has(b); b = model.boundaries.get(b)?.parent ?? null) {
    seen.add(b)
    out.push(b)
  }
  return out
}

/** Whether a component sits in the boundary, directly or below it. */
export const within = (model: FactModel, elementId: string, boundaryId: string): boolean => {
  const c = model.components.get(elementId)
  return !!c && ancestry(model, c.parent).includes(boundaryId)
}
