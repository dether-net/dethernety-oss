/**
 * The query contract's client validation, for tests: an answer as the module sends it (parsed JSON) becomes the
 * outcome `DtGraphTools` would give. The contract version first, then exact keys with closed vocabularies, then the
 * binding to the model asked, the route, edge, total, cut, id and choke-point rules. A failure is `refused` with
 * `bad_answer`, its `detail` naming the check. The stub's fixtures must pass it, so no test stands on an answer a real
 * client would refuse. The binding of `applied` to the request is the real client's to check: the fixtures carry no
 * request.
 */

import { z } from 'zod'
import { TECHNIQUE_ID_PATTERN } from '@dethernety/dt-core/graph-routes'
import type { ChokePointsResult, EdgeRef, GraphToolsOutcome, Hop, ReachResult, Route, RoutesResult } from '../contract.js'

export type Query = 'reach' | 'routes' | 'chokePoints'
type ResultOf<Q extends Query> = Q extends 'reach' ? ReachResult : Q extends 'routes' ? RoutesResult : ChokePointsResult

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const count = z.number().int().min(0)
const text = z.string()
const fact = z.string().regex(/^[a-z0-9-]{1,32}$/)
const distinct = (list: readonly string[]) => new Set(list).size === list.length
const capped = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item), total: count })
const basis = z.enum(['flow', 'inferred'])

const origins = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('external') }),
  z.strictObject({ kind: z.literal('entry') }),
  z.strictObject({ kind: z.literal('jewels') }),
  z.strictObject({ kind: z.literal('nodes'), ids: z.array(id) }),
])
const targets = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('jewels') }),
  z.strictObject({ kind: z.literal('external') }),
  z.strictObject({ kind: z.literal('nodes'), ids: z.array(id) }),
])

const elementRef = z.strictObject({
  id, name: text, type: text.nullable(), className: text.nullable(), crownJewel: z.boolean(),
  boundaryId: id.nullable(), boundaryName: text.nullable(),
  flags: z.array(z.enum(['unclassified', 'representedModel', 'jewelWithoutExposures', 'deadOrigin'])),
})
const boundaryRef = z.strictObject({ id, name: text, parentBoundaryId: id.nullable(), flags: z.array(z.enum(['representedModel'])) })
const edgeRef = z.strictObject({
  id, name: text, basis, sourceId: id, targetId: id,
  sensitivities: z.array(z.enum(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED', 'UNCLASSIFIED'])),
})
const hiddenEdgeFlow = z.strictObject({
  id, name: text, sourceId: id, targetId: id, kind: fact.nullable(), tier: fact.nullable(),
  grantedPrivilege: fact.nullable(), proposedBy: fact.nullable(),
  techniqueIds: z.array(z.string().regex(TECHNIQUE_ID_PATTERN)).max(10).refine(distinct),
  sourceExposureIds: z.array(id).max(50),
})
const gaps = z.strictObject({
  noOrigins: z.boolean(), noTargets: z.boolean(),
  unconnected: capped(id), deadOrigins: capped(id), unclassified: capped(id), representedModels: capped(id),
  jewelsWithoutExposures: capped(id), externalsWithoutCrossing: capped(id), multiParent: capped(id),
  droppedFlows: count, droppedElements: count, boundaryDepthCut: count,
})
const hop = z.strictObject({
  elementId: id,
  via: z.strictObject({ basis, edgeIds: z.array(id), edgeCount: count }).nullable(),
  crossings: z.array(z.strictObject({ op: z.enum(['EXIT', 'ENTER']), boundaryId: id })),
})
const route = z.strictObject({ basis: z.enum(['flows', 'inferred']), hopCount: count, hops: z.array(hop).min(1), passesThroughStandIn: z.boolean() })
const outcome = z.enum(['route', 'beyond_max_hops', 'no_route', 'not_computed'])

const common = {
  contract: z.literal(1),
  moduleVersion: text,
  modelId: id,
  fingerprint: z.string().regex(/^rg1:[0-9a-f]{64}$/),
  elements: z.record(id, elementRef),
  boundaries: z.record(id, boundaryRef),
  edges: z.record(id, edgeRef),
  direction: z.strictObject({ traversal: z.literal('data-direction'), text }),
  hiddenEdgeFlowsInModel: z.array(z.strictObject({ id, kind: fact.nullable(), tier: fact.nullable(), sourceId: id, targetId: id })),
  hiddenEdgeFlows: z.record(id, hiddenEdgeFlow),
  restsOn: z.strictObject({ elementIds: z.array(id), edgeIds: z.array(id), boundaryIds: z.array(id) }),
  cutBySize: z.boolean(),
  gaps,
}

// The keys of `applied` and `resolved` per query: a key outside its query is absent, never null.
const SCHEMAS: Record<Query, z.ZodType> = {
  reach: z.strictObject({
    ...common,
    applied: z.strictObject({ origins, direction: z.enum(['forward', 'backward']), maxHops: count.nullable(), limit: count }),
    resolved: z.strictObject({ origins: count }),
    origins: z.array(id),
    reached: capped(z.strictObject({ elementId: id, from: id, hops: count, hopsOverFlows: count.nullable(), basis: z.enum(['flows', 'inferred']) })),
    jewels: z.strictObject({
      items: z.array(z.strictObject({
        elementId: id, outcome, from: id.nullable(), hops: count.nullable(), hopsOverFlows: count.nullable(),
        basis: z.enum(['flows', 'inferred']).nullable(), shortest: route.nullable(), targetIsOrigin: z.boolean(),
      })).max(50),
      total: count,
      byOutcome: z.strictObject({ route: count, beyond_max_hops: count, no_route: count }),
    }),
  }),
  routes: z.strictObject({
    ...common,
    applied: z.strictObject({ origins, targets, maxHops: count, k: count }),
    resolved: z.strictObject({ origins: count, targets: count }),
    perTarget: z.array(z.strictObject({
      targetId: id, outcome, targetIsOrigin: z.boolean(), shortestHops: count.nullable(), reachableOverFlows: z.boolean(),
      routes: z.array(route),
      bounds: z.strictObject({ maxHops: count, shown: count, total: count.nullable(), ceilingHit: z.boolean(), cutBySize: z.boolean() }),
    })),
  }),
  chokePoints: z.strictObject({
    ...common,
    applied: z.strictObject({ origins, targets, maxHops: z.null() }),
    resolved: z.strictObject({ origins: count, targets: count }),
    perTarget: z.array(z.strictObject({
      targetId: id, outcome, targetIsOrigin: z.boolean(), chokePoints: capped(id), outcomeOverFlows: outcome,
      overFlowsOnly: capped(id).nullable(),
      bypassedByInferred: capped(z.strictObject({ elementId: id, witness: route.nullable() })),
      directEdges: z.array(z.strictObject({ fromId: id, basis, edgeIds: z.array(id), edgeCount: count })).max(50),
    })),
  }),
}

const refusal = z.strictObject({
  contract: z.literal(1),
  moduleVersion: text,
  refusal: z.strictObject({
    code: z.enum(['model_not_found', 'bad_argument', 'unknown_element', 'model_too_large', 'busy', 'deadline', 'answer_too_large']),
    detail: text.optional(),
    ids: z.array(id).max(5).optional(),
  }),
})

const badAnswer = (detail: string) => ({ status: 'refused', code: 'bad_answer', detail }) as const

type Common = ReachResult | RoutesResult | ChokePointsResult
type Via = NonNullable<Hop['via']>

/** The routes a result lists: reach's jewel routes, routes' routes, choke points' witnesses; a cut one is not listed. */
function routesOf(query: Query, result: Common): Route[] {
  if (query === 'reach') return (result as ReachResult).jewels.items.flatMap((j) => (j.shortest ? [j.shortest] : []))
  if (query === 'routes') return (result as RoutesResult).perTarget.flatMap((t) => t.routes)
  return (result as ChokePointsResult).perTarget.flatMap((t) => t.bypassedByInferred.items.flatMap((b) => (b.witness ? [b.witness] : [])))
}

/** The edge entries a result lists: each listed hop's and each direct edge entry's, with the ends they must join. */
function listedEdges(query: Query, result: Common, routes: readonly Route[]): Array<{ via: Via; from: string; to: string }> {
  const out: Array<{ via: Via; from: string; to: string }> = []
  for (const r of routes) r.hops.forEach((h, i) => { if (i > 0 && h.via) out.push({ via: h.via, from: r.hops[i - 1]!.elementId, to: h.elementId }) })
  if (query === 'chokePoints') {
    for (const t of (result as ChokePointsResult).perTarget) {
      for (const d of t.directEdges) out.push({ via: { basis: d.basis, edgeIds: d.edgeIds, edgeCount: d.edgeCount }, from: d.fromId, to: t.targetId })
    }
  }
  return out
}

/** The listed edges in the contract's fixed order: the min-id declared flow, the min-id hidden edge, then the rest. */
function fixedOrder(edges: readonly EdgeRef[]): string[] {
  const byId = (a: EdgeRef, b: EdgeRef) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const flows = edges.filter((e) => e.basis === 'flow').sort(byId)
  const hidden = edges.filter((e) => e.basis === 'inferred').sort(byId)
  return [...flows.slice(0, 1), ...hidden.slice(0, 1), ...flows.slice(1), ...hidden.slice(1)].map((e) => e.id)
}

/** The component ids the result uses, outside `hiddenEdgeFlowsInModel`. */
function componentIds(query: Query, result: Common, routes: readonly Route[]): string[] {
  const g = result.gaps
  const ids = [
    ...routes.flatMap((r) => r.hops.map((h) => h.elementId)),
    ...result.restsOn.elementIds,
    ...Object.values(result.edges).flatMap((e) => [e.sourceId, e.targetId]),
    ...[g.unconnected, g.deadOrigins, g.unclassified, g.jewelsWithoutExposures, g.externalsWithoutCrossing].flatMap((c) => c.items),
  ]
  if (query === 'reach') {
    const r = result as ReachResult
    ids.push(...r.origins, ...r.reached.items.flatMap((x) => [x.elementId, x.from]), ...r.jewels.items.flatMap((j) => [j.elementId, ...(j.from ? [j.from] : [])]))
  } else if (query === 'routes') {
    ids.push(...(result as RoutesResult).perTarget.map((t) => t.targetId))
  } else {
    for (const t of (result as ChokePointsResult).perTarget) {
      ids.push(
        t.targetId, ...t.chokePoints.items, ...(t.overFlowsOnly?.items ?? []), ...t.bypassedByInferred.items.map((b) => b.elementId),
        ...t.directEdges.map((e) => e.fromId),
      )
    }
  }
  return ids
}

/** Every `Capped` list of the result, gaps included. */
function cappedLists(query: Query, result: Common): Array<{ items: unknown[]; total: number }> {
  const g = result.gaps
  const lists: Array<{ items: unknown[]; total: number }> = [
    g.unconnected, g.deadOrigins, g.unclassified, g.representedModels, g.jewelsWithoutExposures, g.externalsWithoutCrossing, g.multiParent,
  ]
  if (query === 'reach') lists.push((result as ReachResult).reached, (result as ReachResult).jewels)
  if (query === 'chokePoints') {
    for (const t of (result as ChokePointsResult).perTarget) lists.push(t.chokePoints, ...(t.overFlowsOnly ? [t.overFlowsOnly] : []), t.bypassedByInferred)
  }
  return lists
}

const RANK = { route: 0, beyond_max_hops: 1, no_route: 2, not_computed: 3 } as const

/** Whether some route of the result was cut by the answer size. */
function anyCut(query: Query, result: Common): boolean {
  if (query === 'reach') return (result as ReachResult).jewels.items.some((j) => j.outcome === 'route' && j.shortest === null)
  if (query === 'routes') return (result as RoutesResult).perTarget.some((t) => t.bounds.cutBySize)
  return (result as ChokePointsResult).perTarget.some((t) => t.bypassedByInferred.items.some((b) => b.witness === null))
}

/** The routes rule of a cut: the listed routes are a prefix of the rank-major order across the targets. */
function routesCutBroken(r: RoutesResult): string | null {
  for (const t of r.perTarget) {
    const b = t.bounds
    if (b.shown !== t.routes.length) return 'cut.shown'
    if (b.cutBySize && t.outcome !== 'route') return 'cut.outcome'
    const k = r.applied.k ?? 0
    if (!b.cutBySize && t.outcome === 'route' && b.shown !== (b.total === null ? k : Math.min(k, b.total))) return 'cut.shown'
  }
  const cut = r.perTarget.filter((t) => t.bounds.cutBySize).map((t) => t.bounds.shown)
  if (!cut.length) return null
  const m = Math.min(...cut)
  const first = r.perTarget.findIndex((t) => t.bounds.cutBySize && t.bounds.shown === m)
  for (const [i, t] of r.perTarget.entries()) {
    if (t.bounds.shown > m + 1 || (i >= first && t.bounds.shown > m)) return 'cut.prefix'
  }
  return null
}

/** The first rule the parsed result breaks, by name; null when it keeps them all. */
function brokenRule(query: Query, result: Common, sent: { modelId: string } | undefined): string | null {
  if (sent && result.modelId !== sent.modelId) return 'binding.modelId'

  const routes = routesOf(query, result)
  for (const r of routes) {
    if (r.hopCount !== r.hops.length - 1) return 'route.hopCount'
    if (r.hops[0]!.via !== null) return 'route.firstHop'
    for (const h of r.hops.slice(1)) {
      if (!h.via || h.via.edgeIds.length === 0) return 'route.via'
      const first = result.edges[h.via.edgeIds[0]!]
      if (first && h.via.basis !== first.basis) return 'hop.basis'
    }
    if (r.basis !== (r.hops.some((h) => h.via?.basis === 'inferred') ? 'inferred' : 'flows')) return 'route.basis'
  }

  const listed = listedEdges(query, result, routes)
  for (const { via, from, to } of listed) {
    if (via.edgeIds.some((x) => !(x in result.edges))) return 'edges.ids'
    const edges = via.edgeIds.map((x) => result.edges[x]!)
    if (via.edgeIds.length !== Math.min(3, via.edgeCount) || new Set(via.edgeIds).size !== via.edgeIds.length) return 'edges.count'
    if (fixedOrder(edges).join() !== via.edgeIds.join()) return 'edges.order'
    if (via.basis !== edges[0]!.basis || (via.basis === 'inferred' && edges.some((e) => e.basis !== 'inferred'))) return 'hop.basis'
    if (edges.some((e) => e.sourceId !== from || e.targetId !== to)) return 'edges.ends'
  }

  if (query === 'routes') {
    for (const t of (result as RoutesResult).perTarget) if ((t.bounds.total === null) !== t.bounds.ceilingHit) return 'bounds.total'
  }
  if (cappedLists(query, result).some((c) => c.total < c.items.length)) return 'capped.total'
  if (query === 'reach') {
    const j = (result as ReachResult).jewels
    const key = (x: (typeof j.items)[number]) => [RANK[x.outcome], x.hops ?? Infinity, x.elementId] as const
    for (let i = 1; i < j.items.length; i++) {
      const [a, b] = [key(j.items[i - 1]!), key(j.items[i]!)]
      if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) return 'jewels.order'
    }
    if (j.byOutcome.route + j.byOutcome.beyond_max_hops + j.byOutcome.no_route !== j.total) return 'jewels.byOutcome'
  }

  if (result.cutBySize !== anyCut(query, result)) return 'cut.result'
  if (query === 'routes') {
    const broken = routesCutBroken(result as RoutesResult)
    if (broken) return broken
  }

  if (componentIds(query, result, routes).some((x) => !(x in result.elements))) return 'ids.elements'
  const crossed = routes.flatMap((r) => r.hops.flatMap((h) => h.crossings.map((c) => c.boundaryId)))
  if ([...crossed, ...result.restsOn.boundaryIds].some((x) => !(x in result.boundaries))) return 'ids.boundaries'
  const oneMap = (x: string) => (x in result.elements) !== (x in result.boundaries)
  if (!result.gaps.representedModels.items.every(oneMap) || !result.gaps.multiParent.items.every(oneMap)) return 'ids.representedModels'
  const referenced = new Set(listed.flatMap((l) => l.via.edgeIds))
  if (Object.keys(result.edges).some((x) => !referenced.has(x))) return 'ids.edges'
  const inferred = Object.values(result.edges).filter((e) => e.basis === 'inferred')
  if (Object.keys(result.hiddenEdgeFlows).length !== inferred.length) return 'ids.hiddenEdgeFlows'
  for (const e of inferred) {
    const f = result.hiddenEdgeFlows[e.id]
    if (!f || f.sourceId !== e.sourceId || f.targetId !== e.targetId) return 'ids.hiddenEdgeFlows'
  }
  const rests = { elements: new Set(result.restsOn.elementIds), edges: new Set(result.restsOn.edgeIds), boundaries: new Set(result.restsOn.boundaryIds) }
  for (const r of routes) {
    for (const h of r.hops) {
      if (!rests.elements.has(h.elementId)) return 'ids.restsOn'
      if ((h.via?.edgeIds ?? []).some((e) => !rests.edges.has(e))) return 'ids.restsOn'
      if (h.crossings.some((c) => !rests.boundaries.has(c.boundaryId))) return 'ids.restsOn'
    }
  }

  if (query === 'chokePoints') {
    for (const t of (result as ChokePointsResult).perTarget) {
      if ((t.overFlowsOnly === null) !== (t.outcomeOverFlows !== 'route')) return 'choke.overFlowsOnly'
      const flowsCut = t.overFlowsOnly !== null && t.overFlowsOnly.total > t.overFlowsOnly.items.length
      for (const b of t.bypassedByInferred.items) {
        if (t.chokePoints.items.includes(b.elementId)) return 'choke.bypassed'
        if (!flowsCut && !t.overFlowsOnly?.items.includes(b.elementId)) return 'choke.bypassed'
      }
    }
  }
  return null
}

/** The outcome a client gives for `answer`, the module's answer to `query` about `sent.modelId`, as parsed JSON. */
export function validateAnswer<Q extends Query>(query: Q, answer: unknown, sent?: { modelId: string }): GraphToolsOutcome<ResultOf<Q>> {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return badAnswer('shape')
  const raw = answer as Record<string, unknown>
  if (raw.contract !== 1) {
    return {
      status: 'incompatible',
      contract: typeof raw.contract === 'number' ? raw.contract : null,
      moduleVersion: typeof raw.moduleVersion === 'string' ? raw.moduleVersion : null,
    }
  }
  if ('refusal' in raw) {
    const parsed = refusal.safeParse(raw)
    if (!parsed.success) return badAnswer('refusal')
    const { code, detail, ids } = parsed.data.refusal
    return { status: 'refused', code, ...(detail !== undefined ? { detail } : {}), ...(ids !== undefined ? { ids } : {}) }
  }
  const parsed = SCHEMAS[query].safeParse(raw)
  if (!parsed.success) return badAnswer('keys')
  const broken = brokenRule(query, parsed.data as Common, sent)
  if (broken) return badAnswer(broken)
  return { status: 'ok', result: parsed.data as ResultOf<Q> }
}
