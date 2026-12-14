/**
 * The three queries — reach, routes and choke points — over a projected model, with spec resolution, gaps and the
 * conversion of a node path into a contract route.
 *
 * The results here carry node paths and every edge; the module's answer assembly turns them into the contract's
 * answer, under its caps and its size budget. `routes` and `chokePoints` are computed per target, so a caller can
 * yield between targets and stop on a deadline.
 */
import type {
  Budget,
  Direction,
  DirectEdge,
  Hop,
  OriginSpec,
  Outcome,
  ReachedItem,
  Route,
  RouteBasis,
  TargetSpec,
} from './types.js'
import { CHOKE_LIST_MAX, JEWELS_MAX, LISTED_EDGES_MAX } from './validate.js'
import type { QueryName } from './validate.js'
import type { EdgeSet, Projection } from './graph.js'
import { cmp, crossingsBetween, hopBetween, isStandIn, makeBoundaryStacks, neighbours } from './graph.js'
import {
  DEFAULT_COUNT_CEILINGS,
  bfs,
  countRoutes,
  dominatorChain,
  dominatorTree,
  kShortestRoutes,
  pathTo,
} from './search.js'
import type { BfsTree, CountCeilings, DominatorTree } from './search.js'

export const EXTERNAL_ENTITY_TYPE = 'external_entity'

// ── Spec resolution ──────────────────────────────────────────────────────────────────────────────

export const ORIGIN_CAP = 50
export const TARGET_CAP: Record<'routes' | 'chokePoints', number> = { routes: 10, chokePoints: 50 }

export type Resolution =
  | { ok: true; ids: string[] }
  | { ok: false; code: 'bad_argument' | 'unknown_element'; detail: 'origins' | 'targets'; ids?: string[] }

function externals(p: Projection): string[] {
  return p.componentIds.filter((id) => p.components.get(id)!.type === EXTERNAL_ENTITY_TYPE)
}

function jewels(p: Projection): string[] {
  return p.componentIds.filter((id) => p.components.get(id)!.crownJewel)
}

/**
 * Resolve an origin or target spec to component ids of this model, in code-unit order, checking membership and the
 * resolved-set cap. `entry` is accepted only as the origins of a forward `reach`; it never follows a Hidden Edge flow.
 */
export function resolveSpec(
  p: Projection,
  spec: OriginSpec | TargetSpec,
  role: 'origins' | 'targets',
  query: QueryName,
  direction: Direction = 'forward',
): Resolution {
  let ids: string[]
  switch (spec.kind) {
    case 'external':
      ids = externals(p)
      break
    case 'jewels':
      ids = jewels(p)
      break
    case 'entry': {
      if (role !== 'origins' || query !== 'reach' || direction !== 'forward') {
        return { ok: false, code: 'bad_argument', detail: role }
      }
      const set = new Set(externals(p))
      for (const e of [...set]) for (const h of neighbours(p, e, 'flows')) set.add(h.node)
      ids = [...set].sort(cmp)
      break
    }
    case 'nodes': {
      const unknown = spec.ids.filter((id) => !p.components.has(id))
      if (unknown.length) return { ok: false, code: 'unknown_element', detail: role, ids: unknown.slice(0, 5) }
      ids = [...new Set(spec.ids)].sort(cmp)
      break
    }
  }
  const cap = role === 'origins' ? ORIGIN_CAP : TARGET_CAP[query as 'routes' | 'chokePoints']
  if (ids.length > cap) return { ok: false, code: 'bad_argument', detail: role }
  return { ok: true, ids }
}

// ── Contract routes ──────────────────────────────────────────────────────────────────────────────

export interface RouteBuilder {
  /** A contract route for a node path. */
  route(nodes: readonly string[]): Route
}

export function makeRouteBuilder(p: Projection): RouteBuilder {
  const stacks = makeBoundaryStacks(p)
  return {
    route(nodes) {
      const hops: Hop[] = [{ elementId: nodes[0], via: null, crossings: [] }]
      let inferred = false
      for (let i = 1; i < nodes.length; i++) {
        const h = hopBetween(p, nodes[i - 1], nodes[i])
        if (!h) throw new Error('route hop without an edge')
        if (h.basis === 'inferred') inferred = true
        hops.push({
          elementId: nodes[i],
          via: {
            basis: h.basis,
            edgeIds: h.edges.slice(0, LISTED_EDGES_MAX).map((e) => e.id),
            edgeCount: h.edges.length,
          },
          crossings: crossingsBetween(stacks, nodes[i - 1], nodes[i]),
        })
      }
      return {
        basis: inferred ? 'inferred' : 'flows',
        hopCount: nodes.length - 1,
        hops,
        passesThroughStandIn: nodes.some((n) => isStandIn(p, n)),
      }
    },
  }
}

// ── reach ────────────────────────────────────────────────────────────────────────────────────────

export interface ReachJewel {
  elementId: string
  outcome: Outcome
  from: string | null
  hops: number | null
  hopsOverFlows: number | null
  basis: RouteBasis | null
  /** The lexicographically smallest shortest route, as a node path; null unless the outcome is `route`. */
  shortest: string[] | null
  targetIsOrigin: boolean
}

export interface ReachComputed {
  origins: string[]
  /** Every reached component within `maxHops`, origins excluded, ordered by (hops, id). */
  reached: ReachedItem[]
  /** Every crown jewel, for forward reach; empty for backward. Ordered by (outcome rank, hops with null last, id). */
  jewels: ReachJewel[]
}

const OUTCOME_RANK: Record<Outcome, number> = { route: 0, beyond_max_hops: 1, no_route: 2, not_computed: 3 }

export function cmpJewel(a: ReachJewel, b: ReachJewel): number {
  return (
    OUTCOME_RANK[a.outcome] - OUTCOME_RANK[b.outcome] ||
    (a.hops ?? Number.POSITIVE_INFINITY) - (b.hops ?? Number.POSITIVE_INFINITY) ||
    cmp(a.elementId, b.elementId)
  )
}

/**
 * Reach from the origins, forward or backward. Both searches run unbounded; `maxHops` filters. A budget that runs out
 * throws `BudgetExceeded`: reach is not computed per target.
 *
 * Every crown jewel is listed with its outcome and hops, so totals stay exact; the `shortest` route is built only for
 * the first `listedJewels` in jewel order, the ones an answer lists.
 */
export function reach(
  p: Projection,
  origins: readonly string[],
  direction: Direction,
  maxHops: number | null,
  budget: Budget,
  listedJewels: number = JEWELS_MAX,
): ReachComputed {
  const reverse = direction === 'backward'
  const all = bfs(p, origins, budget, { set: 'all', reverse })
  const flows = bfs(p, origins, budget, { set: 'flows', reverse })
  const originSet = new Set(origins)
  const within = (h: number) => maxHops === null || h <= maxHops

  const reached: ReachedItem[] = []
  for (const [id, hops] of all.dist) {
    if (originSet.has(id) || !within(hops)) continue
    const hopsOverFlows = flows.dist.get(id) ?? null
    reached.push({ elementId: id, from: all.root.get(id)!, hops, hopsOverFlows, basis: hopsOverFlows === null ? 'inferred' : 'flows' })
  }
  reached.sort((a, b) => a.hops - b.hops || cmp(a.elementId, b.elementId))

  const jewelList: ReachJewel[] = []
  if (!reverse) {
    for (const j of jewels(p)) {
      budget.step()
      const hops = all.dist.get(j) ?? null
      const hopsOverFlows = flows.dist.get(j) ?? null
      const isOrigin = originSet.has(j)
      let outcome: Outcome
      if (hops === null) outcome = 'no_route'
      else if (within(hops)) outcome = 'route'
      else outcome = 'beyond_max_hops'
      jewelList.push({
        elementId: j,
        outcome,
        from: hops === null ? null : all.root.get(j)!,
        hops,
        hopsOverFlows,
        basis: hops === null ? null : hopsOverFlows === null ? 'inferred' : 'flows',
        shortest: null,
        targetIsOrigin: isOrigin,
      })
    }
    jewelList.sort(cmpJewel)
    for (const j of jewelList.slice(0, listedJewels)) {
      if (j.outcome !== 'route') continue
      j.shortest = pathTo(all, j.elementId)
      budget.step(j.shortest!.length)
    }
  }
  return { origins: [...origins].sort(cmp), reached, jewels: jewelList }
}

// ── routes ───────────────────────────────────────────────────────────────────────────────────────

export interface RoutesShared {
  origins: string[]
  originSet: Set<string>
  all: BfsTree
  flows: BfsTree
}

/** The work every target shares: one BFS per edge set from the origins. */
export function prepareRoutes(p: Projection, origins: readonly string[], budget: Budget): RoutesShared {
  const sorted = [...origins].sort(cmp)
  return {
    origins: sorted,
    originSet: new Set(sorted),
    all: bfs(p, sorted, budget, { set: 'all' }),
    flows: bfs(p, sorted, budget, { set: 'flows' }),
  }
}

export interface RoutesTargetComputed {
  targetId: string
  outcome: Outcome
  targetIsOrigin: boolean
  shortestHops: number | null
  reachableOverFlows: boolean
  /** The k shortest routes as node paths, in order. */
  routes: string[][]
  total: number | null
  ceilingHit: boolean
}

/**
 * A target the budget stopped before. Its distance is unknown (`null`); the other fields are placeholders the outcome
 * overrides. `total` is 0 rather than null, because the contract keeps `total === null` for "the counting ceiling was
 * hit", which a target that was never counted did not do.
 */
export function notComputedRoutesTarget(t: string): RoutesTargetComputed {
  return {
    targetId: t,
    outcome: 'not_computed',
    targetIsOrigin: false,
    shortestHops: null,
    reachableOverFlows: false,
    routes: [],
    total: 0,
    ceilingHit: false,
  }
}

/** One target of `routes`. A `BudgetExceeded` propagates; the caller marks this and later targets `not_computed`. */
export function routesForTarget(
  p: Projection,
  shared: RoutesShared,
  t: string,
  k: number,
  maxHops: number,
  budget: Budget,
  ceilings: CountCeilings = DEFAULT_COUNT_CEILINGS,
): RoutesTargetComputed {
  if (shared.originSet.has(t)) {
    return {
      targetId: t,
      outcome: 'route',
      targetIsOrigin: true,
      shortestHops: 0,
      reachableOverFlows: true,
      routes: [[t]],
      total: 1,
      ceilingHit: false,
    }
  }
  const shortestHops = shared.all.dist.get(t) ?? null
  const reachableOverFlows = shared.flows.dist.has(t)
  if (shortestHops === null) {
    return { targetId: t, outcome: 'no_route', targetIsOrigin: false, shortestHops, reachableOverFlows, routes: [], total: 0, ceilingHit: false }
  }
  if (shortestHops > maxHops) {
    return { targetId: t, outcome: 'beyond_max_hops', targetIsOrigin: false, shortestHops, reachableOverFlows, routes: [], total: 0, ceilingHit: false }
  }
  const routes = kShortestRoutes(p, shared.origins, t, k, maxHops, budget)
  // Fewer than k routes means the search listed every route within maxHops, so the count is exact without counting.
  // Counting it anyway could stop at a ceiling and report "N of M or more" for a list that is already complete.
  const { total, ceilingHit } =
    routes.length < k ? { total: routes.length, ceilingHit: false } : countRoutes(p, shared.origins, t, maxHops, budget, ceilings)
  return { targetId: t, outcome: 'route', targetIsOrigin: false, shortestHops, reachableOverFlows, routes, total, ceilingHit }
}

// ── chokePoints ──────────────────────────────────────────────────────────────────────────────────

export interface ChokeShared {
  origins: string[]
  originSet: Set<string>
  domAll: DominatorTree
  domFlows: DominatorTree
  /** The shortest routes over all edges, in the minimal graph (all origins are sources). */
  bfsAll: BfsTree
}

export function prepareChokePoints(p: Projection, origins: readonly string[], budget: Budget): ChokeShared {
  const sorted = [...origins].sort(cmp)
  return {
    origins: sorted,
    originSet: new Set(sorted),
    domAll: dominatorTree(p, sorted, 'all', budget),
    domFlows: dominatorTree(p, sorted, 'flows', budget),
    bfsAll: bfs(p, sorted, budget, { set: 'all' }),
  }
}

export interface ChokeTargetComputed {
  targetId: string
  outcome: Outcome
  targetIsOrigin: boolean
  /** In chain order from the origins. */
  chokePoints: string[]
  outcomeOverFlows: Outcome
  overFlowsOnly: string[] | null
  /** The first listed bypassed nodes in the order of `overFlowsOnly`, each with its witness route. */
  bypassed: { elementId: string; witness: string[] }[]
  /** Every declared-flows choke point that is not a choke point over all edges. */
  bypassedTotal: number
  directEdges: DirectEdge[]
}

export function notComputedChokeTarget(t: string): ChokeTargetComputed {
  return {
    targetId: t,
    outcome: 'not_computed',
    targetIsOrigin: false,
    chokePoints: [],
    outcomeOverFlows: 'not_computed',
    overFlowsOnly: null,
    bypassed: [],
    bypassedTotal: 0,
    directEdges: [],
  }
}

/** Whether another origin than `o` reaches `t` over `set`, in the graph with the origins' in-edges kept. */
function otherOriginReaches(p: Projection, shared: ChokeShared, o: string, t: string, set: EdgeSet, budget: Budget): boolean {
  const back = bfs(p, [t], budget, { set, reverse: true })
  return shared.origins.some((x) => x !== o && back.dist.has(x))
}

function chainWithOriginRule(
  p: Projection,
  shared: ChokeShared,
  chain: string[],
  t: string,
  set: EdgeSet,
  budget: Budget,
): string[] {
  return chain.filter((c) => !shared.originSet.has(c) || otherOriginReaches(p, shared, c, t, set, budget))
}

/**
 * One target of `chokePoints`. A `BudgetExceeded` propagates; the caller marks this and later targets `not_computed`.
 * Witnesses are built for the first `listedBypassed` bypassed nodes in chain order; `bypassedTotal` counts them all.
 */
export function chokePointsForTarget(
  p: Projection,
  shared: ChokeShared,
  t: string,
  budget: Budget,
  listedBypassed: number = CHOKE_LIST_MAX,
): ChokeTargetComputed {
  if (shared.originSet.has(t)) {
    return {
      targetId: t,
      outcome: 'route',
      targetIsOrigin: true,
      chokePoints: [],
      outcomeOverFlows: 'route',
      overFlowsOnly: [],
      bypassed: [],
      bypassedTotal: 0,
      directEdges: [],
    }
  }
  const chainAll = dominatorChain(shared.domAll, t)
  const chainFlows = dominatorChain(shared.domFlows, t)
  const outcome: Outcome = chainAll === null ? 'no_route' : 'route'
  const outcomeOverFlows: Outcome = chainFlows === null ? 'no_route' : 'route'
  const chokePoints = chainAll === null ? [] : chainWithOriginRule(p, shared, chainAll, t, 'all', budget)
  const overFlowsOnly = chainFlows === null ? null : chainWithOriginRule(p, shared, chainFlows, t, 'flows', budget)

  const bypassed: { elementId: string; witness: string[] }[] = []
  let bypassedTotal = 0
  if (overFlowsOnly && outcome === 'route') {
    const chokeSet = new Set(chokePoints)
    const candidates = overFlowsOnly.filter((c) => !chokeSet.has(c))
    bypassedTotal = candidates.length
    const shortest = pathTo(shared.bfsAll, t)!
    const onShortest = new Set(shortest)
    // Witnesses only for the nodes an answer lists. Each is one search that stops at the target and keeps only its
    // path, so memory stays linear in the model however many nodes are bypassed.
    for (const c of candidates.slice(0, listedBypassed)) {
      budget.step(shortest.length)
      let witness: string[] | null
      if (!onShortest.has(c)) {
        witness = shortest
      } else {
        const sources = shared.origins.filter((o) => o !== c)
        witness = pathTo(bfs(p, sources, budget, { set: 'all', blocked: new Set([c, ...shared.origins]), stopAt: t }), t)
      }
      // A node outside the all-edges choke points has a route around it by definition, so a witness always exists.
      if (!witness) throw new Error('bypassed node without a witness')
      bypassed.push({ elementId: c, witness })
    }
  }

  const directEdges: DirectEdge[] = []
  for (const h of neighbours(p, t, 'all', true)) {
    budget.step()
    if (!shared.originSet.has(h.node)) continue
    directEdges.push({
      fromId: h.node,
      basis: h.basis,
      edgeIds: h.edges.slice(0, LISTED_EDGES_MAX).map((e) => e.id),
      edgeCount: h.edges.length,
    })
  }
  directEdges.sort((a, b) => cmp(a.fromId, b.fromId))

  return { targetId: t, outcome, targetIsOrigin: false, chokePoints, outcomeOverFlows, overFlowsOnly, bypassed, bypassedTotal, directEdges }
}

// ── Gaps ─────────────────────────────────────────────────────────────────────────────────────────

export interface StructuralGaps {
  unconnected: string[]
  unclassified: string[]
  /** Components and boundaries that stand in for another model. */
  representedModels: string[]
  externalsWithoutCrossing: string[]
  multiParent: string[]
  droppedFlows: number
  droppedElements: number
  boundaryDepthCut: number
}

/** The gaps that depend on the structure only, each list in code-unit order. */
export function structuralGaps(p: Projection): StructuralGaps {
  const unconnected: string[] = []
  const unclassified: string[] = []
  const represented: string[] = []
  const externalsWithoutCrossing: string[] = []
  for (const id of p.componentIds) {
    const c = p.components.get(id)!
    if (!(p.out.get(id)?.length || p.in.get(id)?.length)) unconnected.push(id)
    if (c.classId === null && c.representedModelId === null) unclassified.push(id)
    if (c.representedModelId !== null) represented.push(id)
    if (c.type === EXTERNAL_ENTITY_TYPE && c.boundaryId !== null) {
      const same = (p.out.get(id) ?? []).some((h) => p.components.get(h.node)!.boundaryId === c.boundaryId)
      if (same) externalsWithoutCrossing.push(id)
    }
  }
  for (const b of [...p.boundaries.values()].sort((a, b) => cmp(a.id, b.id))) {
    if (b.representedModelId !== null) represented.push(b.id)
  }
  represented.sort(cmp)
  const g = p.graph.readGaps
  return {
    unconnected,
    unclassified,
    representedModels: represented,
    externalsWithoutCrossing,
    multiParent: [...g.multiParent].sort(cmp),
    droppedFlows: g.droppedFlows,
    droppedElements: g.droppedElements,
    boundaryDepthCut: g.boundaryDepthCut,
  }
}

/** Origins with no outgoing edge (no incoming edge, for backward reach), in code-unit order. */
export function deadOrigins(p: Projection, origins: readonly string[], direction: Direction = 'forward'): string[] {
  const adj = direction === 'backward' ? p.in : p.out
  return [...origins].filter((o) => !(adj.get(o)?.length)).sort(cmp)
}

/** Crown jewels with zero exposures, given the exposure count of each jewel, in code-unit order. */
export function jewelsWithoutExposures(p: Projection, counts: ReadonlyMap<string, number>): string[] {
  return jewels(p).filter((j) => (counts.get(j) ?? 0) === 0)
}
