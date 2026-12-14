/**
 * Client validation of a graph-tools answer (contract 1). The answer is untrusted input: every check of the contract's
 * "Client validation" list is applied here, and the function is total — it never throws. Any failure, malformed JSON
 * included, is `bad_answer` with the name of the failed check.
 *
 * `DtGraphTools` uses it on every answer, and the module's own tests run every answer it produces through it.
 */
import type {
  Applied,
  ChokePointsArgs,
  ChokePointsResult,
  OriginSpec,
  ReachArgs,
  ReachResult,
  RefusalCode,
  RoutesArgs,
  RoutesResult,
  TargetSpec,
} from './types.js'
import { SENSITIVITY_ORDER } from './types.js'
import { cmp, cmpSeq } from './graph.js'

export const CONTRACT = 1

/** The fixed direction note every result carries, word for word. */
export const DIRECTION_TEXT =
  'Routes follow flows in their drawn direction, which is the direction data moves: a read drawn from a database ' +
  'to an application is not a route to the database. Hidden Edge flows run in attack direction, from foothold to ' +
  'reached end, so a route that uses one chains data movement and attacker movement. Forward from an origin toward ' +
  'an asset, and backward from an asset, answer what can influence it. Forward from an asset outward answers where ' +
  'its data can go.'

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
/** An ATT&CK technique or sub-technique id, as a Hidden Edge flow's `techniqueIds` hold them. */
export const TECHNIQUE_ID_PATTERN = /^T[0-9]{4}(\.[0-9]{3})?$/
export const FACT_PATTERN = /^[a-z0-9-]{1,32}$/
export const NAME_MAX = 256
export const GAP_ITEMS_MAX = 20
export const JEWELS_MAX = 50
export const CHOKE_LIST_MAX = 200
export const LISTED_EDGES_MAX = 3

export const DEFAULTS = {
  reach: { direction: 'forward' as const, maxHops: null, limit: 50 },
  routes: { k: 5, maxHops: 6 },
} as const

const REFUSAL_CODES: readonly RefusalCode[] = [
  'model_not_found',
  'bad_argument',
  'unknown_element',
  'model_too_large',
  'busy',
  'deadline',
  'answer_too_large',
]

/** The `detail` each refusal code may carry; a code absent here carries none. */
export const REFUSAL_DETAILS: Partial<Record<RefusalCode, readonly string[]>> = {
  bad_argument: ['args', 'args has an unknown key', 'contract', 'origins', 'targets', 'direction', 'k', 'maxHops', 'limit'],
  unknown_element: ['origins', 'targets'],
  model_too_large: ['components', 'boundaries', 'flows', 'hiddenEdgeFlows', 'jewelExposures'],
}

export type QueryName = 'reach' | 'routes' | 'chokePoints'

type ArgsOf<Q extends QueryName> = Q extends 'reach' ? ReachArgs : Q extends 'routes' ? RoutesArgs : ChokePointsArgs
type ResultOf<Q extends QueryName> = Q extends 'reach' ? ReachResult : Q extends 'routes' ? RoutesResult : ChokePointsResult

export type Validated<T> =
  | { kind: 'ok'; result: T }
  | { kind: 'incompatible'; contract: number | null; moduleVersion: string | null }
  | { kind: 'refused'; code: RefusalCode; detail?: string; ids?: string[] }
  | { kind: 'bad_answer'; check: string }

class Fail extends Error {
  constructor(readonly check: string) {
    super(check)
  }
}

// ── Primitive checks ─────────────────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function own(o: Obj, k: string): unknown {
  return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined
}

function obj(v: unknown, check: string, required: readonly string[], optional: readonly string[] = []): Obj {
  if (!isObj(v)) throw new Fail(check)
  const keys = Object.keys(v)
  for (const k of required) if (!Object.prototype.hasOwnProperty.call(v, k)) throw new Fail(check)
  for (const k of keys) if (!required.includes(k) && !optional.includes(k)) throw new Fail(check)
  return v
}

function str(v: unknown, check: string): string {
  if (typeof v !== 'string') throw new Fail(check)
  return v
}

function strOrNull(v: unknown, check: string): string | null {
  return v === null ? null : str(v, check)
}

function name(v: unknown, check: string): string {
  const s = str(v, check)
  if (s.length > NAME_MAX) throw new Fail(check)
  return s
}

function id(v: unknown, check: string): string {
  const s = str(v, check)
  if (!ID_PATTERN.test(s)) throw new Fail(check)
  return s
}

function idOrNull(v: unknown, check: string): string | null {
  return v === null ? null : id(v, check)
}

function fact(v: unknown, check: string): string | null {
  if (v === null) return null
  const s = str(v, check)
  if (!FACT_PATTERN.test(s)) throw new Fail(check)
  return s
}

function bool(v: unknown, check: string): boolean {
  if (typeof v !== 'boolean') throw new Fail(check)
  return v
}

function int(v: unknown, check: string, min = 0): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min) throw new Fail(check)
  return v
}

function intOrNull(v: unknown, check: string, min = 0): number | null {
  return v === null ? null : int(v, check, min)
}

function arr(v: unknown, check: string, max = Number.POSITIVE_INFINITY): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw new Fail(check)
  return v
}

function oneOf<T extends string>(v: unknown, values: readonly T[], check: string): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) throw new Fail(check)
  return v as T
}

function ids(v: unknown, check: string, max?: number): string[] {
  const list = arr(v, check, max).map((x) => id(x, check))
  if (new Set(list).size !== list.length) throw new Fail(check)
  return list
}

function capped<T>(v: unknown, check: string, max: number, item: (x: unknown) => T): { items: T[]; total: number } {
  const o = obj(v, check, ['items', 'total'])
  const items = arr(o.items, check, max).map(item)
  const total = int(o.total, check)
  if (total < items.length) throw new Fail('caps.total')
  return { items, total }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]))
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).sort(cmp)
    const kb = Object.keys(b).sort(cmp)
    return deepEqual(ka, kb) && ka.every((k) => deepEqual(a[k], b[k]))
  }
  return false
}

// ── The answer ───────────────────────────────────────────────────────────────────────────────────

interface Ctx {
  elements: Map<string, Obj>
  boundaries: Map<string, Obj>
  edges: Map<string, Obj>
  hidden: Map<string, Obj>
  restsElements: Set<string>
  restsEdges: Set<string>
  restsBoundaries: Set<string>
  referencedEdges: Set<string>
  usedElements: Set<string>
  usedBoundaries: Set<string>
}

function element(c: Ctx, v: unknown, check = 'ids.elements'): string {
  const s = id(v, check)
  if (!c.elements.has(s)) throw new Fail(check)
  c.usedElements.add(s)
  return s
}

function checkSensitivities(v: unknown, check: string): void {
  const list = arr(v, check).map((x) => oneOf(x, SENSITIVITY_ORDER, check))
  const order = list.map((s) => SENSITIVITY_ORDER.indexOf(s))
  for (let i = 1; i < order.length; i++) if (order[i] <= order[i - 1]) throw new Fail(check)
}

/** The fixed listing order of a hop's edges: min declared, min inferred, then declared by id, then inferred by id. */
function checkEdgeOrder(c: Ctx, list: string[], edgeCount: number): void {
  if (list.length === 0 || list.length !== Math.min(LISTED_EDGES_MAX, edgeCount)) throw new Fail('edges.count')
  const basis = list.map((e) => c.edges.get(e)!.basis as string)
  const declared = list.filter((_, i) => basis[i] === 'flow')
  const inferred = list.filter((_, i) => basis[i] === 'inferred')
  const head: string[] = []
  if (declared.length) head.push(declared[0])
  if (inferred.length) head.push(inferred[0])
  const expected = [...head, ...declared.slice(1), ...inferred.slice(1)]
  if (!deepEqual(list, expected)) throw new Fail('edges.order')
  for (let i = 1; i < declared.length; i++) if (cmp(declared[i - 1], declared[i]) >= 0) throw new Fail('edges.order')
  for (let i = 1; i < inferred.length; i++) if (cmp(inferred[i - 1], inferred[i]) >= 0) throw new Fail('edges.order')
}

/** Check a hop's or a direct entry's edges: they resolve, run from → to, and are listed in the fixed order. */
function checkEdgeList(c: Ctx, edgeIdsRaw: unknown, edgeCountRaw: unknown, basisRaw: unknown, from: string, to: string): string[] {
  const list = ids(edgeIdsRaw, 'edges.ids', LISTED_EDGES_MAX)
  const edgeCount = int(edgeCountRaw, 'edges.count', 1)
  const basis = oneOf(basisRaw, ['flow', 'inferred'] as const, 'vocab.basis')
  for (const e of list) {
    const ref = c.edges.get(e)
    if (!ref) throw new Fail('edges.resolve')
    if (ref.sourceId !== from || ref.targetId !== to) throw new Fail('edges.connect')
    c.referencedEdges.add(e)
  }
  checkEdgeOrder(c, list, edgeCount)
  const firstIsFlow = c.edges.get(list[0])!.basis === 'flow'
  if ((basis === 'flow') !== firstIsFlow) throw new Fail('hops.basis')
  if (basis === 'inferred' && list.some((e) => c.edges.get(e)!.basis !== 'inferred')) throw new Fail('hops.basis')
  return list
}

/** Check a route and return its node ids. */
function route(c: Ctx, v: unknown): string[] {
  const r = obj(v, 'keys.route', ['basis', 'hopCount', 'hops', 'passesThroughStandIn'])
  const basis = oneOf(r.basis, ['flows', 'inferred'] as const, 'vocab.basis')
  const hopCount = int(r.hopCount, 'routes.hopCount')
  bool(r.passesThroughStandIn, 'keys.route')
  const hops = arr(r.hops, 'keys.route')
  if (hopCount !== hops.length - 1) throw new Fail('routes.hopCount')
  const nodes: string[] = []
  let anyInferred = false
  hops.forEach((hv, i) => {
    const h = obj(hv, 'keys.hop', ['elementId', 'via', 'crossings'])
    const node = element(c, h.elementId)
    if (!c.restsElements.has(node)) throw new Fail('ids.restsOn')
    nodes.push(node)
    for (const xv of arr(h.crossings, 'keys.hop')) {
      const x = obj(xv, 'keys.crossing', ['op', 'boundaryId'])
      oneOf(x.op, ['EXIT', 'ENTER'] as const, 'vocab.crossing')
      const b = id(x.boundaryId, 'ids.boundaries')
      if (!c.boundaries.has(b)) throw new Fail('ids.boundaries')
      if (!c.restsBoundaries.has(b)) throw new Fail('ids.restsOn')
      c.usedBoundaries.add(b)
    }
    if (i === 0) {
      if (h.via !== null || (h.crossings as unknown[]).length !== 0) throw new Fail('hops.first')
      return
    }
    const via = obj(h.via, 'keys.via', ['basis', 'edgeIds', 'edgeCount'])
    const list = checkEdgeList(c, via.edgeIds, via.edgeCount, via.basis, nodes[i - 1], node)
    for (const e of list) if (!c.restsEdges.has(e)) throw new Fail('ids.restsOn')
    if (via.basis === 'inferred') anyInferred = true
  })
  if ((basis === 'inferred') !== anyInferred) throw new Fail('routes.basis')
  return nodes
}

function originSpec(v: unknown, check: string, allowEntry: boolean): OriginSpec {
  const o = obj(v, check, ['kind'], ['ids'])
  const kinds = allowEntry ? (['external', 'entry', 'jewels', 'nodes'] as const) : (['external', 'jewels', 'nodes'] as const)
  const kind = oneOf(o.kind, kinds, check)
  // The request may repeat an id: the module de-duplicates, and `applied` carries the ids once each.
  if (kind === 'nodes') arr(own(o, 'ids'), check, 50).forEach((x) => id(x, check))
  else if (own(o, 'ids') !== undefined) throw new Fail(check)
  return o as unknown as OriginSpec
}

/** A spec as the module applies it: a `nodes` spec's ids once each, in the order first given. */
function asApplied<T extends OriginSpec | TargetSpec>(spec: T): T {
  return spec.kind === 'nodes' ? ({ ...spec, ids: [...new Set(spec.ids)] } as T) : spec
}

function expectedApplied(query: QueryName, args: Obj): Applied {
  if (query === 'reach') {
    return {
      origins: asApplied(args.origins as OriginSpec),
      direction: (own(args, 'direction') as 'forward' | 'backward' | undefined) ?? DEFAULTS.reach.direction,
      maxHops: (own(args, 'maxHops') as number | null | undefined) ?? DEFAULTS.reach.maxHops,
      limit: (own(args, 'limit') as number | undefined) ?? DEFAULTS.reach.limit,
    }
  }
  if (query === 'routes') {
    return {
      origins: asApplied(args.origins as OriginSpec),
      targets: asApplied(args.targets as TargetSpec),
      k: (own(args, 'k') as number | undefined) ?? DEFAULTS.routes.k,
      maxHops: (own(args, 'maxHops') as number | undefined) ?? DEFAULTS.routes.maxHops,
    }
  }
  return { origins: asApplied(args.origins as OriginSpec), targets: asApplied(args.targets as TargetSpec), maxHops: null }
}

function validateResult(query: QueryName, a: Obj, modelId: string, args: Obj): void {
  const perQuery: Record<QueryName, string[]> = {
    reach: ['origins', 'reached', 'jewels'],
    routes: ['perTarget'],
    chokePoints: ['perTarget'],
  }
  const common = [
    'contract',
    'moduleVersion',
    'modelId',
    'fingerprint',
    'elements',
    'boundaries',
    'edges',
    'applied',
    'resolved',
    'direction',
    'hiddenEdgeFlowsInModel',
    'hiddenEdgeFlows',
    'restsOn',
    'cutBySize',
    'gaps',
  ]
  obj(a, 'keys.result', [...common, ...perQuery[query]])
  str(a.moduleVersion, 'keys.result')
  if (str(a.modelId, 'binding.modelId') !== modelId) throw new Fail('binding.modelId')
  if (!/^rg1:[0-9a-f]{64}$/.test(str(a.fingerprint, 'keys.fingerprint'))) throw new Fail('keys.fingerprint')

  // Binding: applied equals the request with the defaults filled in.
  const applied = obj(a.applied, 'binding.applied', ['origins', 'maxHops'], ['targets', 'direction', 'k', 'limit'])
  if (!deepEqual(applied, expectedApplied(query, args))) throw new Fail('binding.applied')
  const resolved = obj(a.resolved, 'keys.resolved', ['origins'], query === 'reach' ? [] : ['targets'])
  int(resolved.origins, 'keys.resolved')
  if (query !== 'reach') int(own(resolved, 'targets'), 'keys.resolved')

  const dir = obj(a.direction, 'keys.direction', ['traversal', 'text'])
  if (dir.traversal !== 'data-direction' || dir.text !== DIRECTION_TEXT) throw new Fail('keys.direction')

  // Maps.
  const c: Ctx = {
    elements: new Map(),
    boundaries: new Map(),
    edges: new Map(),
    hidden: new Map(),
    restsElements: new Set(),
    restsEdges: new Set(),
    restsBoundaries: new Set(),
    referencedEdges: new Set(),
    usedElements: new Set(),
    usedBoundaries: new Set(),
  }
  const elements = obj(a.elements, 'keys.elements', [], Object.keys(isObj(a.elements) ? a.elements : {}))
  for (const k of Object.keys(elements)) {
    const e = obj(elements[k], 'keys.element', ['id', 'name', 'type', 'className', 'crownJewel', 'boundaryId', 'boundaryName', 'flags'])
    if (id(e.id, 'ids.elements') !== k) throw new Fail('ids.elements')
    name(e.name, 'keys.element')
    strOrNull(e.type, 'keys.element')
    strOrNull(e.className, 'keys.element')
    bool(e.crownJewel, 'keys.element')
    idOrNull(e.boundaryId, 'keys.element')
    if (e.boundaryName !== null) name(e.boundaryName, 'keys.element')
    const flags = arr(e.flags, 'vocab.flags').map((f) =>
      oneOf(f, ['unclassified', 'representedModel', 'jewelWithoutExposures', 'deadOrigin'] as const, 'vocab.flags'),
    )
    if (new Set(flags).size !== flags.length) throw new Fail('vocab.flags')
    c.elements.set(k, e)
  }
  const boundaries = obj(a.boundaries, 'keys.boundaries', [], Object.keys(isObj(a.boundaries) ? a.boundaries : {}))
  for (const k of Object.keys(boundaries)) {
    const b = obj(boundaries[k], 'keys.boundary', ['id', 'name', 'parentBoundaryId', 'flags'])
    if (id(b.id, 'ids.boundaries') !== k) throw new Fail('ids.boundaries')
    name(b.name, 'keys.boundary')
    idOrNull(b.parentBoundaryId, 'keys.boundary')
    const flags = arr(b.flags, 'vocab.flags', 1).map((f) => oneOf(f, ['representedModel'] as const, 'vocab.flags'))
    void flags
    c.boundaries.set(k, b)
  }
  const edges = obj(a.edges, 'keys.edges', [], Object.keys(isObj(a.edges) ? a.edges : {}))
  for (const k of Object.keys(edges)) {
    const e = obj(edges[k], 'keys.edge', ['id', 'name', 'basis', 'sourceId', 'targetId', 'sensitivities'])
    if (id(e.id, 'edges.resolve') !== k) throw new Fail('edges.resolve')
    name(e.name, 'keys.edge')
    oneOf(e.basis, ['flow', 'inferred'] as const, 'vocab.basis')
    element(c, e.sourceId)
    element(c, e.targetId)
    checkSensitivities(e.sensitivities, 'vocab.sensitivity')
    c.edges.set(k, e)
  }
  const hidden = obj(a.hiddenEdgeFlows, 'keys.hiddenEdgeFlows', [], Object.keys(isObj(a.hiddenEdgeFlows) ? a.hiddenEdgeFlows : {}))
  for (const k of Object.keys(hidden)) {
    const h = obj(hidden[k], 'keys.hiddenEdgeFlow', [
      'id',
      'name',
      'sourceId',
      'targetId',
      'kind',
      'tier',
      'grantedPrivilege',
      'proposedBy',
      'techniqueIds',
      'sourceExposureIds',
    ])
    if (id(h.id, 'maps.hiddenEdgeFlows') !== k) throw new Fail('maps.hiddenEdgeFlows')
    name(h.name, 'keys.hiddenEdgeFlow')
    for (const f of ['kind', 'tier', 'grantedPrivilege', 'proposedBy']) fact(h[f], 'keys.hiddenEdgeFlow')
    const techniques = arr(h.techniqueIds, 'keys.hiddenEdgeFlow', 10).map((x) => str(x, 'keys.hiddenEdgeFlow'))
    if (techniques.some((x) => !TECHNIQUE_ID_PATTERN.test(x)) || new Set(techniques).size !== techniques.length) {
      throw new Fail('keys.hiddenEdgeFlow')
    }
    ids(h.sourceExposureIds, 'keys.hiddenEdgeFlow', 50)
    const e = c.edges.get(k)
    if (!e || e.basis !== 'inferred' || e.sourceId !== h.sourceId || e.targetId !== h.targetId) throw new Fail('maps.hiddenEdgeFlows')
    c.hidden.set(k, h)
  }
  for (const [k, e] of c.edges) if (e.basis === 'inferred' && !c.hidden.has(k)) throw new Fail('maps.hiddenEdgeFlows')

  for (const sv of arr(a.hiddenEdgeFlowsInModel, 'keys.hiddenEdgeFlowsInModel', 2000)) {
    const s = obj(sv, 'keys.hiddenEdgeFlowsInModel', ['id', 'kind', 'tier', 'sourceId', 'targetId'])
    id(s.id, 'keys.hiddenEdgeFlowsInModel')
    fact(s.kind, 'keys.hiddenEdgeFlowsInModel')
    fact(s.tier, 'keys.hiddenEdgeFlowsInModel')
    id(s.sourceId, 'keys.hiddenEdgeFlowsInModel')
    id(s.targetId, 'keys.hiddenEdgeFlowsInModel')
  }

  const rests = obj(a.restsOn, 'keys.restsOn', ['elementIds', 'edgeIds', 'boundaryIds'])
  for (const e of ids(rests.elementIds, 'keys.restsOn')) {
    element(c, e)
    c.restsElements.add(e)
  }
  for (const e of ids(rests.edgeIds, 'keys.restsOn')) {
    if (!c.edges.has(e)) throw new Fail('edges.resolve')
    c.restsEdges.add(e)
  }
  for (const b of ids(rests.boundaryIds, 'keys.restsOn')) {
    if (!c.boundaries.has(b)) throw new Fail('ids.boundaries')
    c.restsBoundaries.add(b)
  }

  // Gaps.
  const g = obj(a.gaps, 'keys.gaps', [
    'noOrigins',
    'noTargets',
    'unconnected',
    'deadOrigins',
    'unclassified',
    'representedModels',
    'jewelsWithoutExposures',
    'externalsWithoutCrossing',
    'multiParent',
    'droppedFlows',
    'droppedElements',
    'boundaryDepthCut',
  ])
  bool(g.noOrigins, 'keys.gaps')
  bool(g.noTargets, 'keys.gaps')
  for (const k of ['unconnected', 'deadOrigins', 'unclassified', 'jewelsWithoutExposures', 'externalsWithoutCrossing']) {
    capped(g[k], 'keys.gaps', GAP_ITEMS_MAX, (x) => element(c, x))
  }
  for (const k of ['representedModels', 'multiParent']) {
    capped(g[k], 'keys.gaps', GAP_ITEMS_MAX, (x) => {
      const s = id(x, 'ids.gaps')
      const inE = c.elements.has(s)
      const inB = c.boundaries.has(s)
      if (inE === inB) throw new Fail('ids.gaps')
      if (inE) c.usedElements.add(s)
      else c.usedBoundaries.add(s)
      return s
    })
  }
  for (const k of ['droppedFlows', 'droppedElements', 'boundaryDepthCut']) int(g[k], 'keys.gaps')

  const cutBySize = bool(a.cutBySize, 'keys.result')
  let anyCut = false

  if (query === 'reach') anyCut = validateReach(c, a, applied)
  else if (query === 'routes') anyCut = validateRoutes(c, a, applied)
  else anyCut = validateChokePoints(c, a)

  if (cutBySize !== anyCut) throw new Fail('cuts.flag')
  for (const k of c.edges.keys()) if (!c.referencedEdges.has(k)) throw new Fail('maps.edges')
}

function validateReach(c: Ctx, a: Obj, applied: Obj): boolean {
  for (const o of ids(a.origins, 'keys.reach')) element(c, o)
  const maxHops = applied.maxHops as number | null
  capped(a.reached, 'keys.reach', applied.limit as number, (v) => {
    const r = obj(v, 'keys.reached', ['elementId', 'from', 'hops', 'hopsOverFlows', 'basis'])
    element(c, r.elementId)
    element(c, r.from)
    const hops = int(r.hops, 'keys.reached', 1)
    if (maxHops !== null && hops > maxHops) throw new Fail('routes.maxHops')
    const hof = intOrNull(r.hopsOverFlows, 'keys.reached', 1)
    const basis = oneOf(r.basis, ['flows', 'inferred'] as const, 'vocab.basis')
    if ((basis === 'inferred') !== (hof === null)) throw new Fail('keys.reached')
    return r
  })
  const j = obj(a.jewels, 'keys.jewels', ['items', 'total', 'byOutcome'])
  const items = capped({ items: j.items, total: j.total }, 'keys.jewels', JEWELS_MAX, (v) =>
    obj(v, 'keys.jewel', ['elementId', 'outcome', 'from', 'hops', 'hopsOverFlows', 'basis', 'shortest', 'targetIsOrigin']),
  )
  const by = obj(j.byOutcome, 'keys.jewels', ['route', 'beyond_max_hops', 'no_route'])
  const sum = int(by.route, 'keys.jewels') + int(by.beyond_max_hops, 'keys.jewels') + int(by.no_route, 'keys.jewels')
  if (sum !== items.total) throw new Fail('caps.byOutcome')
  const rank: Record<string, number> = { route: 0, beyond_max_hops: 1, no_route: 2, not_computed: 3 }
  let prev: { rank: number; hops: number; id: string } | null = null
  let cutSeen = false
  let anyCut = false
  for (const jw of items.items) {
    const outcome = oneOf(jw.outcome, ['route', 'beyond_max_hops', 'no_route'] as const, 'vocab.outcome')
    const elementId = element(c, jw.elementId)
    if (jw.from !== null) element(c, jw.from)
    const hops = intOrNull(jw.hops, 'keys.jewel')
    intOrNull(jw.hopsOverFlows, 'keys.jewel')
    if (jw.basis !== null) oneOf(jw.basis, ['flows', 'inferred'] as const, 'vocab.basis')
    bool(jw.targetIsOrigin, 'keys.jewel')
    const cur = { rank: rank[outcome], hops: hops ?? Number.POSITIVE_INFINITY, id: elementId }
    if (prev && (prev.rank - cur.rank || prev.hops - cur.hops || cmp(prev.id, cur.id)) >= 0) throw new Fail('caps.jewelOrder')
    prev = cur
    if (outcome !== 'route') {
      if (jw.shortest !== null) throw new Fail('keys.jewel')
      continue
    }
    if (jw.shortest === null) {
      cutSeen = true
      anyCut = true
      continue
    }
    if (cutSeen) throw new Fail('cuts.prefix')
    const nodes = route(c, jw.shortest)
    if (nodes[nodes.length - 1] !== elementId) throw new Fail('routes.endpoint')
  }
  return anyCut
}

function validateRoutes(c: Ctx, a: Obj, applied: Obj): boolean {
  const k = applied.k as number
  const maxHops = applied.maxHops as number
  const targets = arr(a.perTarget, 'keys.routes').map((v) =>
    obj(v, 'keys.routesTarget', ['targetId', 'outcome', 'targetIsOrigin', 'shortestHops', 'reachableOverFlows', 'routes', 'bounds']),
  )
  // Listing order is rank-major: (route index, target index). The first cut ends the listing.
  let cutPos: [number, number] | null = null
  const lastListed: [number, number][] = []
  let anyCut = false
  targets.forEach((t, ti) => {
    const targetId = element(c, t.targetId)
    const outcome = oneOf(t.outcome, ['route', 'beyond_max_hops', 'no_route', 'not_computed'] as const, 'vocab.outcome')
    bool(t.targetIsOrigin, 'keys.routesTarget')
    intOrNull(t.shortestHops, 'keys.routesTarget')
    bool(t.reachableOverFlows, 'keys.routesTarget')
    const b = obj(t.bounds, 'keys.bounds', ['maxHops', 'shown', 'total', 'ceilingHit', 'cutBySize'])
    if (int(b.maxHops, 'keys.bounds') !== maxHops) throw new Fail('keys.bounds')
    const shown = int(b.shown, 'keys.bounds')
    const total = intOrNull(b.total, 'keys.bounds')
    const ceilingHit = bool(b.ceilingHit, 'keys.bounds')
    const cut = bool(b.cutBySize, 'keys.bounds')
    if ((total === null) !== ceilingHit) throw new Fail('caps.ceiling')
    const routes = arr(t.routes, 'keys.routesTarget', k)
    if (shown !== routes.length) throw new Fail('cuts.shown')
    if (cut && outcome !== 'route') throw new Fail('cuts.outcome')
    if (!cut && outcome === 'route' && shown !== (total === null ? k : Math.min(k, total))) throw new Fail('cuts.shown')
    if (outcome !== 'route' && shown !== 0) throw new Fail('cuts.shown')
    if (total !== null && total < shown) throw new Fail('caps.total')
    let prevNodes: string[] | null = null
    for (const rv of routes) {
      const nodes = route(c, rv)
      if (nodes[nodes.length - 1] !== targetId) throw new Fail('routes.endpoint')
      if (nodes.length - 1 > maxHops) throw new Fail('routes.maxHops')
      if (prevNodes && (prevNodes.length - nodes.length || cmpSeq(prevNodes, nodes)) >= 0) throw new Fail('routes.order')
      prevNodes = nodes
    }
    if (cut) {
      anyCut = true
      const pos: [number, number] = [shown, ti]
      if (!cutPos || pos[0] < cutPos[0] || (pos[0] === cutPos[0] && pos[1] < cutPos[1])) cutPos = pos
    }
    if (shown > 0) lastListed.push([shown - 1, ti])
  })
  if (cutPos) {
    const cp = cutPos as [number, number]
    for (const [r, ti] of lastListed) if (r > cp[0] || (r === cp[0] && ti > cp[1])) throw new Fail('cuts.prefix')
  }
  return anyCut
}

function validateChokePoints(c: Ctx, a: Obj): boolean {
  const targets = arr(a.perTarget, 'keys.chokePoints').map((v) =>
    obj(v, 'keys.chokeTarget', [
      'targetId',
      'outcome',
      'targetIsOrigin',
      'chokePoints',
      'outcomeOverFlows',
      'overFlowsOnly',
      'bypassedByInferred',
      'directEdges',
    ]),
  )
  // Witness listing order: (position in the bypassed list, target index). The first cut ends the listing.
  let cutPos: [number, number] | null = null
  const listed: [number, number][] = []
  let anyCut = false
  targets.forEach((t, ti) => {
    const targetId = element(c, t.targetId)
    const outcome = oneOf(t.outcome, ['route', 'no_route', 'not_computed'] as const, 'vocab.outcome')
    const outcomeOverFlows = oneOf(t.outcomeOverFlows, ['route', 'no_route', 'not_computed'] as const, 'vocab.outcome')
    bool(t.targetIsOrigin, 'keys.chokeTarget')
    const choke = capped(t.chokePoints, 'keys.chokeTarget', CHOKE_LIST_MAX, (x) => element(c, x))
    const overFlows =
      t.overFlowsOnly === null ? null : capped(t.overFlowsOnly, 'keys.chokeTarget', CHOKE_LIST_MAX, (x) => element(c, x))
    if ((overFlows === null) !== (outcomeOverFlows !== 'route')) throw new Fail('choke.overFlowsOnly')
    const chokeSet = new Set(choke.items)
    const overSet = new Set(overFlows?.items ?? [])
    const overCut = overFlows !== null && overFlows.total > overFlows.items.length
    const bypassed = capped(t.bypassedByInferred, 'keys.chokeTarget', CHOKE_LIST_MAX, (v) =>
      obj(v, 'keys.bypassed', ['elementId', 'witness']),
    )
    bypassed.items.forEach((bv, pi) => {
      const e = element(c, bv.elementId)
      if (chokeSet.has(e)) throw new Fail('choke.bypassed')
      if (!overSet.has(e) && !overCut) throw new Fail('choke.bypassed')
      if (bv.witness === null) {
        anyCut = true
        const pos: [number, number] = [pi, ti]
        if (!cutPos || pos[0] < cutPos[0] || (pos[0] === cutPos[0] && pos[1] < cutPos[1])) cutPos = pos
        return
      }
      listed.push([pi, ti])
      const nodes = route(c, bv.witness)
      if (nodes.includes(e)) throw new Fail('choke.witness')
      if (nodes[nodes.length - 1] !== targetId) throw new Fail('routes.endpoint')
    })
    for (const dv of arr(t.directEdges, 'keys.chokeTarget', 50)) {
      const d = obj(dv, 'keys.directEdge', ['fromId', 'basis', 'edgeIds', 'edgeCount'])
      const from = element(c, d.fromId)
      const list = checkEdgeList(c, d.edgeIds, d.edgeCount, d.basis, from, targetId)
      for (const e of list) if (!c.restsEdges.has(e)) throw new Fail('ids.restsOn')
    }
    if (outcome !== 'route' && (choke.total || bypassed.total)) throw new Fail('choke.outcome')
  })
  if (cutPos) {
    const cp = cutPos as [number, number]
    for (const [p, ti] of listed) if (p > cp[0] || (p === cp[0] && ti > cp[1])) throw new Fail('cuts.prefix')
  }
  return anyCut
}

function validateRefusal(a: Obj): Validated<never> {
  const o = obj(a, 'keys.refusal', ['contract', 'moduleVersion', 'refusal'])
  str(o.moduleVersion, 'keys.refusal')
  const r = obj(o.refusal, 'keys.refusal', ['code'], ['detail', 'ids'])
  const code = oneOf(r.code, REFUSAL_CODES, 'vocab.refusal')
  const out: { kind: 'refused'; code: RefusalCode; detail?: string; ids?: string[] } = { kind: 'refused', code }
  const details = REFUSAL_DETAILS[code]
  if (own(r, 'detail') !== undefined) {
    if (!details) throw new Fail('vocab.refusal')
    out.detail = oneOf(r.detail, details, 'vocab.refusal')
  }
  if (own(r, 'ids') !== undefined) {
    if (code !== 'unknown_element') throw new Fail('keys.refusal')
    out.ids = ids(r.ids, 'keys.refusal', 5)
  }
  return out
}

/**
 * Validate one answer against the request it answers. `raw` is the field's JSON string, or the parsed value.
 * Never throws.
 */
export function validateAnswer<Q extends QueryName>(
  query: Q,
  raw: unknown,
  request: { modelId: string; args: ArgsOf<Q> },
): Validated<ResultOf<Q>> {
  try {
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!isObj(parsed)) return { kind: 'bad_answer', check: 'keys.result' }
    const contract = own(parsed, 'contract')
    if (contract !== CONTRACT) {
      const mv = own(parsed, 'moduleVersion')
      return {
        kind: 'incompatible',
        contract: typeof contract === 'number' ? contract : null,
        moduleVersion: typeof mv === 'string' ? mv : null,
      }
    }
    if (own(parsed, 'refusal') !== undefined) return validateRefusal(parsed)
    const args = request.args as unknown as Obj
    originSpec(args.origins, 'binding.applied', query === 'reach')
    validateResult(query, parsed, request.modelId, args)
    return { kind: 'ok', result: parsed as unknown as ResultOf<Q> }
  } catch (err) {
    return { kind: 'bad_answer', check: err instanceof Fail ? err.check : 'malformed' }
  }
}
