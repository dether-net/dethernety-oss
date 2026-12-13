/**
 * The re-export's merge, element by element, three ways: the files as they are now (local), the payload the save
 * pushed (base), and the platform's export after it (exported). An element the files still hold as it was pushed
 * takes the platform's version; one changed since (a turn, a direct write after the payload was read) keeps the
 * local version, its ids moved to the platform's, so a local change is never overwritten. An element removed locally
 * since stays removed. A shape the merge cannot place safely is refused, and nothing is written.
 */
import type { SplitModel } from '@dethernety/dt-core'
import { canonicalJson } from '../../utils/canonical-json.js'
import type { Obj } from '../util.js'

export type UnitKind = 'boundary' | 'component' | 'flow' | 'data_item'

/** One element: its own fields (a boundary without its children), its parent, and its attribute bag. */
export interface Unit {
  kind: UnitKind
  id: string
  parent: string | null
  node: Obj
  bag: unknown
}

export const GROUP: Record<UnitKind, 'boundaries' | 'components' | 'dataFlows' | 'dataItems'> = {
  boundary: 'boundaries',
  component: 'components',
  flow: 'dataFlows',
  data_item: 'dataItems',
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const bagOf = (split: SplitModel, kind: UnitKind, id: string): unknown => {
  const bag = (split.attributes as unknown as Record<string, Record<string, unknown> | undefined> | undefined)?.[GROUP[kind]]
  return bag && Object.prototype.hasOwnProperty.call(bag, id) ? bag[id] ?? null : null
}

/** Every element of a split model as a unit, by id; the default boundary's parent is null. */
export function unitsOf(split: SplitModel): Map<string, Unit> {
  const out = new Map<string, Unit>()
  const walk = (b: Obj, parent: string | null) => {
    const id = String(b.id)
    const { components, boundaries, ...node } = b
    out.set(id, { kind: 'boundary', id, parent, node, bag: bagOf(split, 'boundary', id) })
    for (const c of (components as Obj[] | undefined) ?? []) {
      const cid = String(c.id)
      out.set(cid, { kind: 'component', id: cid, parent: id, node: { ...c }, bag: bagOf(split, 'component', cid) })
    }
    for (const child of (boundaries as Obj[] | undefined) ?? []) walk(child, id)
  }
  if (split.structure?.defaultBoundary) walk(split.structure.defaultBoundary as unknown as Obj, null)
  for (const f of (split.dataFlows ?? []) as unknown as Obj[]) out.set(String(f.id), { kind: 'flow', id: String(f.id), parent: null, node: { ...f }, bag: bagOf(split, 'flow', String(f.id)) })
  for (const d of (split.dataItems ?? []) as unknown as Obj[]) out.set(String(d.id), { kind: 'data_item', id: String(d.id), parent: null, node: { ...d }, bag: bagOf(split, 'data_item', String(d.id)) })
  return out
}

const sameUnit = (a: Unit | undefined, b: Unit | undefined): boolean =>
  !!a && !!b && a.kind === b.kind && canonicalJson({ p: a.parent, n: a.node, b: a.bag }) === canonicalJson({ p: b.parent, n: b.node, b: b.bag })

const mapList = (v: unknown, to: (id: string) => string): unknown =>
  Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? to(x) : x)) : v

/** A holder's link values with their data item ids moved; anything but an object is left as it is. */
const mapItemKeys = (v: unknown, to: (id: string) => string): unknown =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [to(k), x])) : v

/** A unit with its ids (own, parent, endpoints, data items and their link values, its bag's element id) moved to the platform's. */
export function remapUnit(u: Unit, to: (id: string) => string): Unit {
  const id = to(u.id)
  const node: Obj = { ...u.node, id }
  if ('dataItemIds' in node) node.dataItemIds = mapList(node.dataItemIds, to)
  if ('dataItemLinkValues' in node) node.dataItemLinkValues = mapItemKeys(node.dataItemLinkValues, to)
  if (Array.isArray(node.conduits)) {
    node.conduits = (node.conduits as unknown[]).map((c) => (c && typeof c === 'object' && typeof (c as Obj).peerId === 'string' ? { ...(c as Obj), peerId: to((c as Obj).peerId as string) } : c))
  }
  for (const end of ['source', 'target'] as const) {
    const e = node[end] as Obj | undefined
    if (e && typeof e === 'object' && typeof e.id === 'string') node[end] = { ...e, id: to(e.id) }
  }
  const bag = u.bag && typeof u.bag === 'object' ? { ...(u.bag as Obj), ...('elementId' in (u.bag as Obj) ? { elementId: id } : {}) } : u.bag
  return { kind: u.kind, id, parent: u.parent === null ? null : to(u.parent), node, bag }
}

/** A whole split model with its element ids moved to the platform's (for comparing a payload with an export). */
export function remapSplit(split: SplitModel, mapping: ReadonlyMap<string, string>): SplitModel {
  if (mapping.size === 0) return split
  const units = unitsOf(split)
  const to = (id: string) => mapping.get(id) ?? id
  const out = clone(split)
  const fix = (b: Obj) => {
    Object.assign(b, remapUnit(units.get(String(b.id))!, to).node)
    for (const c of (b.components as Obj[] | undefined) ?? []) Object.assign(c, remapUnit(units.get(String(c.id))!, to).node)
    for (const child of (b.boundaries as Obj[] | undefined) ?? []) fix(child)
  }
  if (out.structure?.defaultBoundary) fix(out.structure.defaultBoundary as unknown as Obj)
  out.dataFlows = (out.dataFlows ?? []).map((f) => remapUnit(units.get(f.id)!, to).node as never)
  out.dataItems = (out.dataItems ?? []).map((d) => remapUnit(units.get(d.id)!, to).node as never)
  out.attributes = remapBags(out.attributes, mapping)
  return out
}

/** The attribute bags with their element ids moved (each entry's `elementId` too): a new object, every group kept. */
export function remapBags(attributes: SplitModel['attributes'], mapping: ReadonlyMap<string, string>): SplitModel['attributes'] {
  if (mapping.size === 0 || !attributes) return attributes
  const out: Record<string, Record<string, unknown>> = {}
  for (const [group, bag] of Object.entries(attributes as unknown as Record<string, Record<string, unknown> | undefined>)) {
    out[group] = {}
    for (const [id, v] of Object.entries(bag ?? {})) {
      const p = mapping.get(id) ?? id
      out[group]![p] = v && typeof v === 'object' && 'elementId' in (v as Obj) ? { ...(v as Obj), elementId: p } : v
    }
  }
  return out as unknown as SplitModel['attributes']
}

export interface Merged {
  split: SplitModel
  /** Platform ids of the elements kept as the files hold them (changed since the payload). */
  kept: string[]
  /** Platform ids of the elements removed locally since the payload, kept out of the files. */
  removed: string[]
  /** The model's own fields kept as the files hold them. */
  modelKept: boolean
}

export type MergeRefusal = { refused: 'merge_conflict' }

/** The boundary node of a given id in a structure tree, with its parent node. */
function findBoundary(root: Obj, id: string, parent: Obj | null = null): { node: Obj; parent: Obj | null } | null {
  if (root.id === id) return { node: root, parent }
  for (const child of (root.boundaries as Obj[] | undefined) ?? []) {
    const hit = findBoundary(child, id, root)
    if (hit) return hit
  }
  return null
}

/** The boundary holding a component of a given id. */
function findComponentHolder(root: Obj, id: string): Obj | null {
  if (((root.components as Obj[] | undefined) ?? []).some((c) => c.id === id)) return root
  for (const child of (root.boundaries as Obj[] | undefined) ?? []) {
    const hit = findComponentHolder(child, id)
    if (hit) return hit
  }
  return null
}

/**
 * Merge the export with the files' changes since the payload; see the file's head. `opts.keep`: local ids kept as the
 * files hold them whatever the base says (answers the platform did not take); `opts.drop`: platform ids kept out of
 * the files (the elements the files removed since).
 */
export function mergeReexport(
  local: SplitModel,
  base: SplitModel,
  exported: SplitModel,
  mapping: ReadonlyMap<string, string>,
  /** `filesWon`: the base is the files themselves (a replay without the payload), so a local controls edit can't be told. */
  opts: { keep?: ReadonlySet<string>; drop?: ReadonlySet<string>; filesWon?: boolean } = {},
): Merged | MergeRefusal {
  const L = unitsOf(local)
  const B = unitsOf(base)
  const to = (id: string) => mapping.get(id) ?? id
  const keep = new Map<string, Unit>()
  const removed = new Set<string>(opts.drop ?? [])
  const E = unitsOf(exported)
  for (const [id, u] of L) {
    if (!opts.keep?.has(id) && sameUnit(u, B.get(id))) continue
    const kept = remapUnit(u, to)
    // Its controls as the payload had them: the platform's list stands (a control attached meanwhile, which the next
    // push would otherwise take off).
    const b = B.get(id)
    const e = E.get(to(id))
    if (!opts.filesWon && b && e && canonicalJson(u.node.controls ?? null) === canonicalJson(b.node.controls ?? null)) {
      if (e.node.controls === undefined) delete kept.node.controls
      else kept.node.controls = clone(e.node.controls)
    }
    keep.set(to(id), kept)
  }
  for (const id of B.keys()) if (!L.has(id)) removed.add(to(id))
  const pick = (m: SplitModel) => ({ name: m.manifest.model.name, description: m.manifest.model.description ?? null, controls: m.manifest.model.controls ?? null })
  const modelKept = canonicalJson(pick(local)) !== canonicalJson(pick(base))
  const out = clone(exported)
  if (modelKept) {
    out.manifest.model.name = local.manifest.model.name
    out.manifest.model.description = local.manifest.model.description
    if (local.manifest.model.controls !== undefined) out.manifest.model.controls = local.manifest.model.controls
  }
  if (keep.size === 0 && removed.size === 0) return { split: out, kept: [], removed: [], modelKept }

  const root = out.structure?.defaultBoundary as unknown as Obj | undefined
  if (!root) return { refused: 'merge_conflict' }
  const attrs = (out.attributes ??= {} as never) as unknown as Record<string, Record<string, unknown> | undefined>
  const setBag = (u: Unit) => {
    const group = (attrs[GROUP[u.kind]] ??= {})
    if (u.bag === null || u.bag === undefined) delete group[u.id]
    else group[u.id] = u.bag
  }

  // Children before their boundaries, deepest boundaries first: a boundary removed with its contents is placed.
  const depth = (id: string): number => {
    let d = 0
    for (let at = B.get([...mapping].find(([, p]) => p === id)?.[0] ?? id)?.parent; at; at = B.get(at)?.parent) d++
    return d
  }
  const order = [...removed].filter((id) => !keep.has(id))
    .sort((a, b) => {
      const ab = findBoundary(root, a) ? 1 : 0
      const bb = findBoundary(root, b) ? 1 : 0
      return ab !== bb ? ab - bb : depth(b) - depth(a)
    })
  for (const id of order) {
    const b = findBoundary(root, id)
    if (b) {
      // A boundary removed locally while the platform still holds children under it: not placed safely.
      if (!b.parent || ((b.node.components as Obj[] | undefined) ?? []).length || ((b.node.boundaries as Obj[] | undefined) ?? []).length) return { refused: 'merge_conflict' }
      b.parent.boundaries = ((b.parent.boundaries as Obj[]) ?? []).filter((x) => x.id !== id)
    }
    const holder = findComponentHolder(root, id)
    if (holder) holder.components = ((holder.components as Obj[]) ?? []).filter((x) => x.id !== id)
    out.dataFlows = (out.dataFlows ?? []).filter((f) => f.id !== id)
    out.dataItems = (out.dataItems ?? []).filter((d) => d.id !== id)
    for (const group of Object.values(GROUP)) if (attrs[group]) delete attrs[group]![id]
  }

  for (const [id, u] of keep) {
    if (u.kind === 'flow' || u.kind === 'data_item') {
      const list = (u.kind === 'flow' ? out.dataFlows : out.dataItems) as unknown as Obj[]
      const at = list.findIndex((x) => x.id === id)
      if (at >= 0) list[at] = u.node
      else list.push(u.node)
      setBag(u)
      continue
    }
    if (u.parent === null) return { refused: 'merge_conflict' }
    const parent = findBoundary(root, u.parent)
    if (!parent) return { refused: 'merge_conflict' }
    if (u.kind === 'component') {
      if (findBoundary(root, id)) return { refused: 'merge_conflict' }
      const holder = findComponentHolder(root, id)
      const list = ((holder ?? parent.node).components as Obj[] | undefined) ?? []
      if (holder && holder !== parent.node) {
        holder.components = list.filter((x) => x.id !== id)
        parent.node.components = [...((parent.node.components as Obj[]) ?? []), u.node]
      } else {
        const at = list.findIndex((x) => x.id === id)
        if (at >= 0) list[at] = u.node
        else list.push(u.node)
        parent.node.components = list
      }
    } else {
      if (findComponentHolder(root, id)) return { refused: 'merge_conflict' }
      const existing = findBoundary(root, id)
      const children = existing ? { components: existing.node.components ?? [], boundaries: existing.node.boundaries ?? [] } : { components: [], boundaries: [] }
      const node = { ...u.node, ...children }
      if (existing && existing.parent === parent.node) {
        const list = (parent.node.boundaries as Obj[]) ?? []
        list[list.findIndex((x) => x.id === id)] = node
      } else {
        if (existing?.parent) existing.parent.boundaries = ((existing.parent.boundaries as Obj[]) ?? []).filter((x) => x.id !== id)
        else if (existing) return { refused: 'merge_conflict' }
        parent.node.boundaries = [...((parent.node.boundaries as Obj[]) ?? []), node]
      }
    }
    setBag(u)
  }
  return { split: out, kept: [...keep.keys()], removed: [...removed].filter((id) => !keep.has(id)), modelKept }
}
