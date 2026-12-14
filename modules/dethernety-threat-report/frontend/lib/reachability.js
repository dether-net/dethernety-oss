// frontend/lib/reachability.js — the Reachability view models over the graph-routes engine.
//
// The traversal is dt-core's engine (`@dethernety/dt-core/graph-routes`), the one the graph tools answer with, run
// in the browser over the snapshot's `modelGraph` through `routeGraphOf`. This file keeps what is the report's own:
// on-route posture from the RAW `ledger` (the same `postureOf`, set-apart marking and bands the Boundary Crossings
// and Component Profile views use), Data handled, names and labels, and the view models. No Vue, no network.
//
// The basis rule: these are FLOW ROUTES and the findings sitting on them, never attack paths. The model is
// topological: a hop count is proximity, never effort or likelihood, and route order is not likelihood. Outcomes are
// kept apart, and none of them is ever "safe":
//   - `no_route`: no modeled flow route (a modeling gap, tied to the scope banner), never "segmented";
//   - `beyond_max_hops`: routes exist, the shortest is longer than the cap;
//   - `not_computed`: the step budget stopped the computation; nothing is known, never "no route".
// An origin is structural (external entities, or a node assumed breached), never a statement about trust.
//
// Inferred edges: a Hidden Edge flow is an inferred edge an operator accepted, recorded as a flow. It is a route
// here, never filtered, and every route, jewel and radius that rides one says so, with what the edge records. A hop
// is declared when any modeled flow covers it; it is inferred only when inferred edges alone do. Inferred Path
// findings never raise on-route posture (postureOf leaves them out). Choke points are computed with and without
// inferred edges, so a declared choke point an inferred edge goes around is named, with the route that goes around.
//
// Parallel flows between two components are one hop: a route is a component path, its hop lists up to three of its
// flows and counts the rest.

import {
  BudgetExceeded,
  EXTERNAL_ENTITY_TYPE,
  LISTED_EDGES_MAX,
  SIGMA,
  bfs,
  chokePointsForTarget,
  cmp,
  createBudget,
  crossingsBetween,
  dominatorTree,
  hopBetween,
  isStandIn,
  makeBoundaryStacks,
  notComputedRoutesTarget,
  pathTo,
  prepareChokePoints,
  prepareRoutes,
  project,
  reach,
  routesForTarget,
} from '@dethernety/dt-core/graph-routes'
import { routeGraphOf } from '../../src/route-graph'
import { postureOf, maxSensitivity, sensitivityLabel, SENSITIVITY_RANK } from './boundaryCrossings.js'
import { isHiddenEdgeFlow, isSetApart, markSetApart } from './aggregateLedger.js'

const BAND_RANK = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 }

// ─── Bounds ──────────────────────────────────────────────────────────────────

/** Pick-two routes: the hop cap and how many routes are listed. Counting goes on past the listed ones, up to the
 *  engine's ceilings, so "N of M" is exact or says that more exist. */
export const DEFAULT_MAX_HOPS = 6
export const DEFAULT_MAX_ROUTES = 25

/** The step budget of one computation on the main thread, and of crown-jewel reachability's on-route posture apart.
 *  A computation it stops is `not_computed`. */
export const REPORT_STEP_BUDGET = 5_000_000

// ─── Inferred edges: what each one records, and its label ─────────────────────

/** The facts of an inferred edge, for its label; null for a modeled flow. A snapshot flow holding
 *  `hiddenEdge: true` (no facts kept) is an inferred edge that says nothing more about itself. */
export function inferredEdgeOf(flow) {
  if (!isHiddenEdgeFlow(flow)) return null
  const facts = typeof flow.hiddenEdge === 'object' && flow.hiddenEdge ? flow.hiddenEdge : {}
  return {
    flowId: flow.id,
    flowName: flow.name ?? '',
    kind: facts.kind ?? null,
    tier: facts.tier ?? null,
    grantedPrivilege: facts.grantedPrivilege ?? null,
  }
}

function inferredEdgeDetail(e) {
  return [e?.tier, e?.grantedPrivilege ? `grants ${e.grantedPrivilege}` : null].filter(Boolean).join(', ')
}

/** "inferred edge (<tier>, grants <privilege>)": one edge's name, the detail left out when the edge records none. */
export function inferredEdgeName(edge) {
  const d = inferredEdgeDetail(edge)
  return d ? `inferred edge (${d})` : 'inferred edge'
}

/** "via inferred edge (<tier>, grants <privilege>)" for the inferred edges a route, jewel or radius uses ('' for
 *  none); several edges list their distinct details. */
export function inferredEdgeText(edges) {
  const list = (Array.isArray(edges) ? edges : []).filter(Boolean)
  if (list.length === 0) return ''
  if (list.length === 1) return `via ${inferredEdgeName(list[0])}`
  const details = [...new Set(list.map(inferredEdgeDetail).filter(Boolean))]
  return details.length ? `via inferred edges (${details.join('; ')})` : 'via inferred edges'
}

/**
 * A crown jewel's inferred-edge text, the same in the view and the export: reached only through one; one lying
 * between the origins and the jewel (the posture walked that whole region); or, without the posture, the shortest
 * route, the only one known. Empty when no inferred edge is involved.
 */
export function jewelInferredText(jewel, postureComputed) {
  if (!jewel?.viaInferredEdge || !jewel.inferredLabel) return ''
  if (jewel.onlyViaInferredEdge) return `only ${jewel.inferredLabel}`
  return postureComputed ? `${jewel.inferredLabel.replace(/^via /, '')} between` : `shortest route ${jewel.inferredLabel}`
}

/** "a, b, c (+M more)": a hop's flows, as many as are listed, and the count of the rest. */
export function edgeListText(names, more) {
  const shown = names.map((n) => n || '(flow)').join(', ')
  return more > 0 ? `${shown} (+${more} more)` : shown
}

// ─── The shared context of one computation ───────────────────────────────────

const listOf = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])

function contextOf(modelGraph, ledger) {
  const mg = modelGraph && typeof modelGraph === 'object' ? modelGraph : {}
  const p = project(routeGraphOf(mg))
  const componentById = new Map(listOf(mg.components).map((c) => [c.id, c]))
  const flowById = new Map(listOf(mg.flows).map((f) => [f.id, f]))
  const ledgerById = new Map(markSetApart(ledger, mg).map((e) => [e.id, e]))
  const postureById = new Map([...ledgerById].map(([id, e]) => [id, postureOf(e)]))
  const stacks = makeBoundaryStacks(p)
  // Posture and risk-accepted counts per ledger element, computed once: on-route sums visit an element once per jewel.
  const riskById = new Map([...ledgerById].map(([id, e]) => [id, riskAcceptedOf(e)]))
  let dataByHandler = null
  return {
    mg,
    p,
    componentById,
    flowById,
    ledgerById,
    stacks,
    // The Data nodes each element handles, indexed on first use.
    dataHandledBy: (id) => {
      if (dataByHandler === null) dataByHandler = dataByHandlerOf(listOf(mg.dataNodes))
      return dataByHandler.get(id) ?? []
    },
    postureAt: (id) => postureById.get(id) ?? NO_POSTURE,
    riskAt: (id) => riskById.get(id) ?? NO_RISK,
    nodeName: (id) => componentById.get(id)?.name ?? ledgerById.get(id)?.name ?? '(not in snapshot)',
    boundaryName: (id) => p.boundaries.get(id)?.name ?? '(unknown boundary)',
  }
}

const NO_POSTURE = Object.freeze(postureOf(undefined))

const newBudget = (opts) => createBudget({ maxSteps: opts?.maxSteps ?? REPORT_STEP_BUDGET })

/** Run `work`; a budget that runs out gives `stopped()` instead. Any other error propagates. */
function budgeted(work, stopped) {
  try {
    return work()
  } catch (error) {
    if (error instanceof BudgetExceeded) return stopped()
    throw error
  }
}

/** The boundaries crossed from `a` into `b`: exits innermost first, then entries outermost first. */
function crossingsOf(ctx, a, b) {
  return crossingsBetween(ctx.stacks, a, b).map((c) => ({
    boundaryId: c.boundaryId,
    boundaryName: ctx.boundaryName(c.boundaryId),
    direction: c.op,
  }))
}

/** Handler id → the Data nodes it handles, most sensitive first, then by name and id in code-unit order. */
function dataByHandlerOf(dataNodes) {
  const out = new Map()
  for (const d of dataNodes) {
    if (!Array.isArray(d.handledBy)) continue
    const view = { id: d.id, name: d.name, sensitivity: d.sensitivity ?? null, sensitivityLabel: sensitivityLabel(d.sensitivity ?? null) }
    for (const h of new Set(d.handledBy)) {
      if (!out.has(h)) out.set(h, [])
      out.get(h).push(view)
    }
  }
  for (const list of out.values()) {
    list.sort(
      (a, b) =>
        (SENSITIVITY_RANK[b.sensitivity] ?? 0) - (SENSITIVITY_RANK[a.sensitivity] ?? 0) ||
        cmp(String(a.name ?? ''), String(b.name ?? '')) ||
        cmp(String(a.id), String(b.id)),
    )
  }
  return out
}

/** The Data nodes an element handles, as `dataByHandlerOf` orders them; a copy, so a view may keep it. */
const dataHandledByNode = (ctx, id) => [...ctx.dataHandledBy(id)]

function worstBandOf(ids, postureAt) {
  let worst = null
  let worstRank = -1
  let liveCount = 0
  for (const id of ids) {
    const p = postureAt(id)
    liveCount += p.liveCount
    if (p.worstBand) {
      const r = BAND_RANK[p.worstBand] ?? 0
      if (r > worstRank) {
        worstRank = r
        worst = p.worstBand
      }
    }
  }
  return { band: worst, liveCount }
}

// RISK_ACCEPTED (and stale-among-them) findings of one ledger element; the findings set apart are left out, as
// postureOf leaves them out.
function riskAcceptedOf(element) {
  let riskAccepted = 0
  let staleRiskAccepted = 0
  for (const f of element?.findings ?? []) {
    if (isSetApart(f)) continue
    if (f.dispositionKind === 'RISK_ACCEPTED') {
      riskAccepted++
      if (f.dispositionStale === true) staleRiskAccepted++
    }
  }
  return { riskAccepted, staleRiskAccepted }
}

const NO_RISK = Object.freeze(riskAcceptedOf(undefined))

/** RISK_ACCEPTED (and stale-among-them) findings across a set of elements. */
function riskAcceptedAcross(ids, riskAt) {
  let riskAccepted = 0
  let staleRiskAccepted = 0
  for (const id of ids) {
    const r = riskAt(id)
    riskAccepted += r.riskAccepted
    staleRiskAccepted += r.staleRiskAccepted
  }
  return { riskAccepted, staleRiskAccepted }
}

function edgeView(ctx, flowId) {
  const f = ctx.flowById.get(flowId)
  const inferredEdge = inferredEdgeOf(f)
  return {
    flowId,
    flowName: f?.name ?? '',
    inferred: inferredEdge !== null,
    inferredEdge,
    inferredLabel: inferredEdge ? inferredEdgeName(inferredEdge) : '',
  }
}

/** One hop a→b: its flows (listed and counted), what they carry, their posture and the boundaries crossed. */
function hopView(ctx, a, b, budget) {
  const hop = hopBetween(ctx.p, a, b)
  const all = hop ? hop.edges.map((e) => e.id) : []
  budget?.step(1 + all.length)
  const listed = all.slice(0, LISTED_EDGES_MAX).map((id) => edgeView(ctx, id))
  const flows = all.map((id) => ctx.flowById.get(id)).filter(Boolean)
  const sensitivities = [...new Set(flows.flatMap((f) => (Array.isArray(f.sensitivities) ? f.sensitivities : [])))]
  const top = maxSensitivity(sensitivities)
  const posture = worstBandOf(all, ctx.postureAt)
  const inferred = hop?.basis === 'inferred'
  const inferredEdges = inferred ? listed.map((e) => e.inferredEdge).filter(Boolean) : []
  return {
    // The first listed flow, for a single drill target; `edges` holds every listed one.
    flowId: listed[0]?.flowId ?? null,
    flowName: listed[0]?.flowName ?? '',
    edges: listed,
    edgeIds: all,
    edgeCount: all.length,
    moreEdges: all.length - listed.length,
    edgesLabel: edgeListText(listed.map((e) => e.flowName), all.length - listed.length),
    // Every flow of the hop by name, so "+N more" can say which they are.
    allEdgesLabel: all.map((id) => ctx.flowById.get(id)?.name || '(flow)').join(', '),
    sourceId: a,
    targetId: b,
    sensitivities,
    maxSensitivity: top,
    sensitivityLabel: sensitivityLabel(top),
    unclassifiedInMotion: top == null && flows.some((f) => (f.dataItemCount ?? 0) > 0),
    liveCount: posture.liveCount,
    worstBand: posture.band,
    hasControl: all.some((id) => ctx.postureAt(id).hasControl),
    crossings: crossingsOf(ctx, a, b),
    // Inferred only when inferred edges alone cover the hop.
    inferred,
    inferredEdge: inferredEdges[0] ?? null,
    // The hop's own name for its edges ("inferred edge (…)"); routes and jewels say "via …".
    inferredLabel: inferredEdgeText(inferredEdges).replace(/^via /, ''),
    inferredEdges,
  }
}

function nodeView(ctx, id) {
  const c = ctx.componentById.get(id)
  const p = ctx.postureAt(id)
  return {
    id,
    name: ctx.nodeName(id),
    type: c?.type ?? null,
    crownJewel: c?.crownJewel === true,
    standIn: isStandIn(ctx.p, id),
    liveCount: p.liveCount,
    worstBand: p.worstBand,
    hasControl: p.hasControl,
    dataHandled: dataHandledByNode(ctx, id),
  }
}

function annotate(ctx, nodes, budget) {
  budget?.step(nodes.length)
  const hops = []
  for (let i = 1; i < nodes.length; i++) hops.push(hopView(ctx, nodes[i - 1], nodes[i], budget))
  const inferredEdges = hops.flatMap((h) => h.inferredEdges)
  return {
    nodes: nodes.map((id) => nodeView(ctx, id)),
    hops,
    hopCount: hops.length,
    crossingCount: hops.reduce((n, h) => n + h.crossings.length, 0),
    basis: hops.some((h) => h.inferred) ? 'inferred' : 'flows',
    viaInferredEdge: inferredEdges.length > 0,
    inferredEdges,
    inferredLabel: inferredEdgeText(inferredEdges),
    // A component strictly between the route's ends; the ends themselves are not passed through.
    passesThroughStandIn: nodes.slice(1, -1).some((id) => isStandIn(ctx.p, id)),
  }
}

/** The subway-strip view model of one route, a component path from origin to target. */
export function annotateRoute(modelGraph, ledger, nodes) {
  return annotate(contextOf(modelGraph, ledger), Array.isArray(nodes) ? nodes : [])
}

// ─── Mode B: the routes between two chosen nodes ─────────────────────────────

/**
 * The k shortest flow routes between two chosen components, in (hop count, component ids) order, with the exact
 * count up to the engine's ceilings. The outcome comes from the shortest distance, never from the listing: a route
 * longer than the cap is `beyond_max_hops` with its `shortestHops`, and a stopped computation is `not_computed`.
 */
export function modeBRoutes(modelGraph, ledger, originId, targetId, opts = {}) {
  const maxHops = opts.maxHops ?? DEFAULT_MAX_HOPS
  const k = opts.maxRoutes ?? DEFAULT_MAX_ROUTES
  const ctx = contextOf(modelGraph, ledger)
  const base = {
    originId: originId ?? null,
    targetId: targetId ?? null,
    maxHops,
    outcome: null,
    sameNode: false,
    shortestHops: null,
    reachableOverFlows: false,
    routes: [],
    displayed: 0,
    total: 0,
    capped: false,
    ceilingHit: false,
    viaInferredEdge: false,
  }
  if (!ctx.p.components.has(originId) || !ctx.p.components.has(targetId)) return base
  if (originId === targetId) return { ...base, sameNode: true }

  const budget = newBudget(opts)
  const r = budgeted(
    () => routesForTarget(ctx.p, prepareRoutes(ctx.p, [originId], budget), targetId, k, maxHops, budget),
    () => notComputedRoutesTarget(targetId),
  )
  const routes = r.routes.map((nodes) => annotate(ctx, nodes))
  const total = r.outcome === 'not_computed' || r.ceilingHit ? null : r.total
  return {
    ...base,
    outcome: r.outcome,
    shortestHops: r.shortestHops,
    reachableOverFlows: r.reachableOverFlows,
    routes,
    displayed: routes.length,
    total,
    capped: r.ceilingHit || (total !== null && routes.length < total),
    ceilingHit: r.ceilingHit,
    viaInferredEdge: routes.some((x) => x.viaInferredEdge),
  }
}

// ─── Choke points: the components every route between two nodes passes ───────

/**
 * Dominance over the engine's dominator tree from the origins, by DFS intervals: `reached(v)` when the origins reach
 * `v`, and `dominates(a, v)` when every route from the origins to `v` passes `a` (a ≠ v). A node the origins reach
 * without passing `t` is one they reach that `t` does not dominate, so one tree answers that for every target.
 */
function dominanceOf(tree, budget) {
  const kids = new Map()
  for (const [v, d] of tree.idom) {
    if (v === SIGMA) continue
    if (!kids.has(d)) kids.set(d, [])
    kids.get(d).push(v)
  }
  const pre = new Map()
  const post = new Map()
  let clock = 0
  const stack = [{ v: SIGMA, i: 0 }]
  pre.set(SIGMA, clock++)
  while (stack.length) {
    const top = stack[stack.length - 1]
    const next = kids.get(top.v) ?? []
    budget.step()
    if (top.i < next.length) {
      const w = next[top.i++]
      pre.set(w, clock++)
      stack.push({ v: w, i: 0 })
    } else {
      post.set(top.v, clock++)
      stack.pop()
    }
  }
  return {
    reached: (v) => v !== SIGMA && pre.has(v),
    dominates: (a, v) => a !== v && pre.has(a) && pre.has(v) && pre.get(a) < pre.get(v) && post.get(v) < post.get(a),
  }
}

/**
 * The components and flows between origins and a target: a component reachable from the origins without passing
 * the target and reaching the target without passing an origin, and each flow from such a component (or an origin)
 * into one (or the target). Over the modeled flows alone with `set: 'flows'`, with `dom` the dominance over the same
 * set. Still an over-approximation of "on a simple route" (deciding that exactly is the two-disjoint-paths problem),
 * so it is worded "between", not "on"; it leaves out the loops back through the target or into an origin.
 *
 * One backward walk from the target, which never leaves the region: a predecessor of a node the origins cannot reach
 * without passing the target cannot be reached that way either, so the walk stops there, and at the origins.
 */
function betweenOf(ctx, originSet, target, set, dom, budget) {
  // A target this edge set does not reach has nothing between, not even itself.
  if (!dom.reached(target)) return { comps: [], edges: [], inferredHopEdges: [] }
  const fromOrigins = (v) => v !== target && dom.reached(v) && !dom.dominates(target, v)
  const comps = []
  const edges = []
  // The edges of the hops between that inferred edges alone cover (a hop a modeled flow covers is declared), the
  // first LISTED_EDGES_MAX of each, as a route lists them.
  const inferredHopEdges = []
  const originsBetween = new Set()
  const seen = new Set([target])
  const queue = [target]
  for (let i = 0; i < queue.length; i++) {
    const v = queue[i]
    comps.push(v)
    for (const hop of ctx.p.in.get(v) ?? []) {
      budget.step(1 + hop.edges.length)
      const u = hop.node
      if (!fromOrigins(u)) continue
      const kept = set === 'flows' ? hop.edges.filter((e) => !e.inferred) : hop.edges
      if (kept.length === 0) continue
      edges.push(...kept)
      if (kept.every((e) => e.inferred)) inferredHopEdges.push(...kept.slice(0, LISTED_EDGES_MAX))
      if (originSet.has(u)) originsBetween.add(u)
      else if (!seen.has(u)) {
        seen.add(u)
        queue.push(u)
      }
    }
  }
  return { comps: [...comps, ...originsBetween], edges, inferredHopEdges }
}

const inferredEdgeViews = (ctx, edges) =>
  edges
    .filter((e) => e.inferred)
    .sort((a, b) => cmp(a.id, b.id))
    .map((e) => inferredEdgeOf(ctx.flowById.get(e.id)))
    .filter(Boolean)

/**
 * The choke points between two chosen components: the target's dominators, the components every modeled flow
 * route from the origin passes through, in chain order. Computed by the engine's dominator trees, so complete even
 * when the route listing is capped.
 *
 * A choke point severs modeled routes only: it does not address unmodeled flows, shared credentials or movement
 * outside flows. No choke point is not "well segmented", and the count is never a risk score. A declared choke
 * point an inferred edge goes around is named in `bypassedChokePoints`, with the route that goes around it.
 */
export function chokePoints(modelGraph, ledger, originId, targetId, opts = {}) {
  const ctx = contextOf(modelGraph, ledger)
  const origin = ctx.componentById.get(originId) && ctx.p.components.has(originId)
  const target = ctx.componentById.get(targetId) && ctx.p.components.has(targetId)
  const base = {
    originId: originId ?? null,
    originName: origin ? ctx.nodeName(originId) : null,
    hasOrigin: Boolean(origin),
    targetId: targetId ?? null,
    targetName: target ? ctx.nodeName(targetId) : null,
    hasTarget: Boolean(target),
    outcome: null,
    sameNode: false,
    reachable: false,
    hasDirectFlow: false,
    directInferredEdge: null,
    viaInferredEdge: false,
    inferredEdges: [],
    inferredLabel: '',
    bypassedChokePoints: [],
    bypassedTotal: 0,
    chokePoints: [],
  }
  if (!origin || !target) return base
  if (originId === targetId) return { ...base, sameNode: true, reachable: true, outcome: 'route' }

  const budget = newBudget(opts)
  return budgeted(
    () => {
      const shared = prepareChokePoints(ctx.p, [originId], budget)
      const c = chokePointsForTarget(ctx.p, shared, targetId, budget)
      if (c.outcome !== 'route') return { ...base, outcome: c.outcome }

      const direct = c.directEdges.find((d) => d.fromId === originId)
      const between = betweenOf(ctx, new Set([originId]), targetId, 'all', dominanceOf(shared.domAll, budget), budget)
      const inferredEdges = inferredEdgeViews(ctx, between.inferredHopEdges)
      const bypassedChokePoints = c.bypassed.map(({ elementId, witness }) => {
        const route = annotate(ctx, witness, budget)
        const bypassedBy = route.inferredEdges
        const by = bypassedBy.map((e) => `${inferredEdgeName(e)} ${e.flowName || '(unnamed flow)'}`).join(', ')
        return {
          id: elementId,
          name: ctx.nodeName(elementId),
          bypassedBy,
          witness: route,
          text: `modeled-route choke point ${ctx.nodeName(elementId)} is bypassed by ${by}`,
        }
      })
      const chokeViews = c.chokePoints.map((id) => {
        budget.step()
        const comp = ctx.componentById.get(id)
        const p = ctx.postureAt(id)
        // The NET origin→choke boundary delta, the same structural crossing the Boundary Crossings and Blast
        // Radius surfaces use.
        const crossings = crossingsOf(ctx, originId, id)
        return {
          id,
          name: ctx.nodeName(id),
          type: comp?.type ?? null,
          minHops: shared.bfsAll.dist.get(id) ?? null,
          worstBand: p.worstBand,
          liveCount: p.liveCount,
          hasControl: p.hasControl,
          crownJewel: comp?.crownJewel === true,
          standIn: isStandIn(ctx.p, id),
          crossings,
          crossingCount: crossings.length,
          dataHandled: dataHandledByNode(ctx, id),
        }
      })
      return {
        ...base,
        outcome: 'route',
        reachable: true,
        hasDirectFlow: direct?.basis === 'flow',
        directInferredEdge: direct?.basis === 'inferred' ? inferredEdgeOf(ctx.flowById.get(direct.edgeIds[0])) : null,
        viaInferredEdge: inferredEdges.length > 0,
        inferredEdges,
        inferredLabel: inferredEdgeText(inferredEdges),
        bypassedChokePoints,
        bypassedTotal: c.bypassedTotal,
        chokePoints: chokeViews,
      }
    },
    () => ({ ...base, outcome: 'not_computed' }),
  )
}

// ─── Mode A: crown-jewel reachability from a (selectable) origin ─────────────

/** External-entity component ids (the default mode-A origin set + minimap entry styling). */
export function externalEntryIds(modelGraph) {
  return listOf(modelGraph?.components)
    .filter((c) => String(c.type ?? '').toLowerCase() === EXTERNAL_ENTITY_TYPE)
    .map((c) => c.id)
}

/** Crown-jewel component ids (the mode-A target set + minimap jewel styling). */
export function crownJewelIds(modelGraph) {
  return listOf(modelGraph?.components)
    .filter((c) => c.crownJewel === true)
    .map((c) => c.id)
}

/** The inferred edges a component path rides: the listed edges of each hop inferred edges alone cover. */
function inferredOnPath(ctx, nodes, budget) {
  const out = []
  for (let i = 1; i < nodes.length; i++) {
    budget.step()
    const hop = hopBetween(ctx.p, nodes[i - 1], nodes[i])
    if (hop?.basis !== 'inferred') continue
    for (const e of hop.edges.slice(0, LISTED_EDGES_MAX)) {
      const view = inferredEdgeOf(ctx.flowById.get(e.id))
      if (view) out.push(view)
    }
  }
  return out
}

/** The flows of a component path, every flow of each hop, for the one route the minimap paints. */
export function routeFlowIds(modelGraph, nodes) {
  const pairs = new Set()
  for (let i = 1; i < (nodes?.length ?? 0); i++) pairs.add(`${nodes[i - 1]}\u0000${nodes[i]}`)
  const ids = listOf(modelGraph?.flows)
    .filter((f) => typeof f?.id === 'string' && typeof f.sourceId === 'string' && typeof f.targetId === 'string')
    .filter((f) => pairs.has(`${f.sourceId}\u0000${f.targetId}`))
    .map((f) => f.id)
  return [...new Set(ids)].sort(cmp)
}

/**
 * Mode-A reachability: from a selectable origin (default: the external entities; or one node assumed breached) to
 * every crown jewel. Per jewel: its outcome, the shortest route's hops and crossings, and the worst live finding on
 * the elements between the origin and the jewel (see `betweenOf`). Reach is unbounded, so a jewel is reached or has
 * no modeled flow route. `computed: false` when the step budget stopped the outcomes, and then nothing about any jewel
 * is known; `postureComputed: false` when only the on-route posture ran out of its own budget, and then the outcomes,
 * hops and routes stand while the posture fields are null and the Residual Risk join is empty.
 */
export function modeAReachability(modelGraph, ledger, originSpec = { kind: 'external' }, opts = {}) {
  const ctx = contextOf(modelGraph, ledger)

  let origins
  let originLabel
  let originKind
  if (originSpec?.kind === 'node' && originSpec.id) {
    originKind = 'node'
    const known = ctx.p.components.has(originSpec.id)
    origins = known ? [originSpec.id] : []
    originLabel = known ? `assuming ${ctx.nodeName(originSpec.id)} is breached` : 'assuming the selected node is breached'
  } else {
    originKind = 'external'
    origins = externalEntryIds(ctx.mg).filter((id) => ctx.p.components.has(id))
    originLabel = 'from external entry'
  }
  const jewelComponents = listOf(ctx.mg.components).filter((c) => c.crownJewel === true && ctx.p.components.has(c.id))
  const shape = {
    originKind,
    originLabel,
    originIds: [...origins],
    jewelCount: jewelComponents.length,
    hasCrownJewels: jewelComponents.length > 0,
    hasOrigin: origins.length > 0,
    entryPointIds: externalEntryIds(ctx.mg),
    crownJewelIds: jewelComponents.map((j) => j.id),
  }

  // The outcomes, hops and shortest routes: one reach and at most one more BFS, under their own budget.
  const originSet = new Set(origins)
  const hasInferred = [...ctx.p.edges.values()].some((e) => e.inferred)
  const budget = newBudget(opts)
  const outcomes = budgeted(
    () => {
      if (origins.length === 0) return []
      const r = reach(ctx.p, origins, 'forward', null, budget, Number.POSITIVE_INFINITY)
      const fwdFlows = hasInferred ? bfs(ctx.p, origins, budget, { set: 'flows' }) : null
      return r.jewels.map((rj) => {
        const reachable = rj.outcome === 'route'
        const isOrigin = originSet.has(rj.elementId)
        let shortest = reachable && rj.shortest ? rj.shortest : []
        // When a modeled route is as short as the shortest, show it rather than an inferred one.
        if (fwdFlows && reachable && rj.hopsOverFlows === rj.hops && hasInferredHop(ctx, shortest)) shortest = pathTo(fwdFlows, rj.elementId) ?? shortest
        budget.step(1 + shortest.length)
        let crossingCount = 0
        // Crossings from the shortest route: one legible number, labelled "shortest route" in the view.
        for (let i = 1; i < shortest.length; i++) crossingCount += crossingsBetween(ctx.stacks, shortest[i - 1], shortest[i]).length
        return { rj, reachable, isOrigin, shortest, shortestInferred: inferredOnPath(ctx, shortest, budget), crossingCount }
      })
    },
    () => null,
  )

  if (outcomes === null) {
    return {
      ...shape,
      computed: false,
      postureComputed: false,
      reachableCount: null,
      unreachableCount: null,
      inferredOnlyCount: null,
      jewels: jewelComponents
        .map((j) => ({ jewelId: j.id, jewelName: j.name ?? '', outcome: 'not_computed', reachable: false, isOrigin: false, minHops: null, crossingCount: 0, worstOnRoute: { band: null, liveCount: null }, riskAccepted: null, staleRiskAccepted: null, shortestPath: { nodes: [] }, passesThroughStandIn: false, viaInferredEdge: false, onlyViaInferredEdge: false, shortestViaInferredEdge: false, inferredEdges: [], inferredLabel: '' }))
        .sort((a, b) => cmp(a.jewelName, b.jewelName) || cmp(a.jewelId, b.jewelId)),
      routeElementToJewels: new Map(),
      routeElementToJewelsViaInferredOnly: new Map(),
    }
  }
  // The posture on the elements between the origins and each reached jewel: a cost of jewels × cone, under a budget
  // of its own. When it runs out, the outcomes stand and the posture is marked not computed.
  const postureBudget = newBudget({ maxSteps: opts.postureMaxSteps })
  const posture = budgeted(
    () => {
      // elementId → Set(jewel id) for every element between the origin and a reached jewel (the Residual Risk
      // join), and the jewels an element leads to only through an inferred edge. Keyed by id, so two jewels with one
      // name stay apart; the ledger names them.
      const routeElementToJewels = new Map()
      const routeElementToJewelsViaInferredOnly = new Map()
      const addTo = (map, id, name) => {
        if (!map.has(id)) map.set(id, new Set())
        map.get(id).add(name)
      }
      const byJewel = new Map()
      const anyReached = outcomes.some((o) => o.reachable && !o.isOrigin)
      const domAll = anyReached ? dominanceOf(dominatorTree(ctx.p, origins, 'all', postureBudget), postureBudget) : null
      const domFlows = anyReached && hasInferred ? dominanceOf(dominatorTree(ctx.p, origins, 'flows', postureBudget), postureBudget) : null
      for (const o of outcomes) {
        if (!o.reachable || o.isOrigin) continue
        const jewelId = o.rj.elementId
        const { comps, edges, inferredHopEdges } = betweenOf(ctx, originSet, jewelId, 'all', domAll, postureBudget)
        const elementIds = [...comps, ...edges.map((e) => e.id)]
        postureBudget.step(elementIds.length)
        // On a modeled route to this jewel: the same membership over modeled flows alone. Without an inferred edge
        // between, every element between is on one (each walk through the region keeps to its flows).
        let onDeclared = null
        if (domFlows && edges.some((e) => e.inferred)) {
          const d = betweenOf(ctx, originSet, jewelId, 'flows', domFlows, postureBudget)
          onDeclared = new Set([...d.comps, ...d.edges.map((e) => e.id)])
        }
        for (const id of elementIds) {
          addTo(routeElementToJewels, id, jewelId)
          if (onDeclared && !onDeclared.has(id)) addTo(routeElementToJewelsViaInferredOnly, id, jewelId)
        }
        byJewel.set(jewelId, {
          worst: worstBandOf(elementIds, ctx.postureAt),
          risk: riskAcceptedAcross(elementIds, ctx.riskAt),
          inferredEdges: inferredEdgeViews(ctx, inferredHopEdges),
        })
      }
      return { byJewel, routeElementToJewels, routeElementToJewelsViaInferredOnly }
    },
    () => null,
  )
  const postureComputed = posture !== null

  const jewels = outcomes.map(({ rj, reachable, isOrigin, shortest, shortestInferred, crossingCount }) => {
    const on = posture?.byJewel.get(rj.elementId)
    const onlyViaInferredEdge = reachable && !isOrigin && rj.basis === 'inferred'
    // The inferred edges between; without the posture, those on the shortest route, which is all that is known.
    const inferredEdges = posture ? (on?.inferredEdges ?? []) : shortestInferred
    return {
      jewelId: rj.elementId,
      jewelName: ctx.componentById.get(rj.elementId)?.name ?? '',
      outcome: rj.outcome,
      reachable,
      isOrigin,
      minHops: reachable ? rj.hops : null,
      crossingCount,
      // Null when the posture was not computed: unknown, never "none".
      worstOnRoute: on?.worst ?? { band: null, liveCount: postureComputed ? 0 : null },
      riskAccepted: on ? on.risk.riskAccepted : postureComputed ? 0 : null,
      staleRiskAccepted: on ? on.risk.staleRiskAccepted : postureComputed ? 0 : null,
      // The components of the shortest route; `routeFlowIds` gives its flows for the one route the minimap paints.
      shortestPath: { nodes: shortest },
      // The shortest route crosses a component standing in for another model, whose routes inside are not shown; its
      // ends are not crossed.
      passesThroughStandIn: reachable && shortest.slice(1, -1).some((id) => isStandIn(ctx.p, id)),
      // A route between rides an inferred edge; without the posture, known from the shortest route alone.
      viaInferredEdge: inferredEdges.length > 0 || onlyViaInferredEdge,
      // No modeled flow route reaches it at all.
      onlyViaInferredEdge,
      shortestViaInferredEdge: shortestInferred.length > 0,
      inferredEdges,
      inferredLabel: inferredEdgeText(inferredEdges),
    }
  })
  // Reached first, then worst band, then hops, then name and id in code-unit order.
  jewels.sort((a, b) => {
    if (a.reachable !== b.reachable) return a.reachable ? -1 : 1
    return (
      (BAND_RANK[b.worstOnRoute.band] ?? -1) - (BAND_RANK[a.worstOnRoute.band] ?? -1) ||
      (a.minHops ?? Infinity) - (b.minHops ?? Infinity) ||
      cmp(a.jewelName, b.jewelName) ||
      cmp(a.jewelId, b.jewelId)
    )
  })
  const reachableCount = jewels.filter((j) => j.reachable).length
  return {
    ...shape,
    computed: true,
    postureComputed,
    reachableCount,
    unreachableCount: jewels.length - reachableCount,
    inferredOnlyCount: jewels.filter((j) => j.onlyViaInferredEdge).length,
    jewels,
    // In-memory join maps (never serialized): the Residual Risk join and the minimap. Empty when the posture was not
    // computed, which `postureComputed` says.
    routeElementToJewels: posture?.routeElementToJewels ?? new Map(),
    routeElementToJewelsViaInferredOnly: posture?.routeElementToJewelsViaInferredOnly ?? new Map(),
  }
}

/** Whether a component path takes a hop that inferred edges alone cover. */
const hasInferredHop = (ctx, nodes) => nodes.some((id, i) => i > 0 && hopBetween(ctx.p, nodes[i - 1], id)?.basis === 'inferred')

/** Every element (components and flows) between the origin and a reached crown jewel, mapped to the ids of the
 *  jewels it leads to: the Residual Risk join. */
export function crownJewelRouteElements(modeAResult) {
  return modeAResult?.routeElementToJewels ?? new Map()
}

// ─── Blast radius: the forward reach of one node ─────────────────────────────

/**
 * The components reachable from one node assumed breached: the containment lens. `scope: 'full'` is the whole
 * forward reach; `scope: 'direct'` is one hop. Forward only. A node outside the radius is not safe or isolated (it
 * may be reachable through unmodeled flows or outside flows), and the count is a reachability measure, never a risk
 * score. `computed: false` when the step budget stopped the computation.
 */
export function blastRadius(modelGraph, ledger, originId, opts = {}) {
  const scope = opts.scope === 'direct' ? 'direct' : 'full'
  const maxHops = scope === 'direct' ? 1 : null
  const ctx = contextOf(modelGraph, ledger)
  const known = ctx.componentById.has(originId) && ctx.p.components.has(originId)
  const empty = {
    originId: originId ?? null,
    originName: known ? ctx.nodeName(originId) : null,
    hasOrigin: known,
    computed: true,
    scope,
    componentTotal: ctx.p.componentIds.length,
    reachableCount: 0,
    nodes: [],
    jewelsInRadius: [],
    jewelCountInRadius: 0,
    worstInRadius: { band: null, liveCount: 0 },
    boundariesCrossed: [],
    radiusNodeIds: known ? [originId] : [],
    radiusEdgeIds: [],
    viaInferredEdge: false,
    inferredEdges: [],
    inferredLabel: '',
    inferredOnlyCount: 0,
  }
  if (!known) return empty

  const budget = newBudget(opts)
  return budgeted(
    () => {
      const r = reach(ctx.p, [originId], 'forward', maxHops, budget, 0)
      if (r.reached.length === 0) return empty
      const tree = bfs(ctx.p, [originId], budget, { set: 'all' })
      // When a modeled route to a node is as short as its shortest route, its path is taken over modeled flows.
      const hasInferred = [...ctx.p.edges.values()].some((e) => e.inferred)
      budget.step(ctx.p.edges.size)
      const flowTree = hasInferred ? bfs(ctx.p, [originId], budget, { set: 'flows' }) : null
      const inRadius = new Set([originId, ...r.reached.map((x) => x.elementId)])
      // The first hops all leave the origin: each is viewed once, however many nodes it leads to.
      const firstHops = new Map()
      const firstHop = (b) => {
        if (!firstHops.has(b)) firstHops.set(b, hopView(ctx, originId, b, budget))
        return firstHops.get(b)
      }

      const nodes = r.reached.map((item) => {
        const id = item.elementId
        const comp = ctx.componentById.get(id)
        const p = ctx.postureAt(id)
        const overFlows = flowTree && item.hopsOverFlows === item.hops ? pathTo(flowTree, id) : null
        const path = overFlows ?? pathTo(tree, id) ?? [originId, id]
        budget.step(path.length)
        // The first hop out of the origin on the shortest route to this node, and the data it carries in motion
        // (distinct from the data the node handles at rest).
        const first = firstHop(path[1])
        const firstFlow = {
          flowId: first.flowId,
          flowName: first.flowName,
          edgesLabel: first.edgesLabel,
          allEdgesLabel: first.allEdgesLabel,
          edgeCount: first.edgeCount,
          inferred: first.inferred,
          inferredLabel: first.inferredLabel,
          sensitivities: first.sensitivities,
          maxSensitivity: first.maxSensitivity,
          sensitivityLabel: first.sensitivityLabel,
          unclassifiedInMotion: first.unclassifiedInMotion,
        }
        // The NET boundary delta from the origin to this node, not the per-hop sum.
        const crossings = crossingsOf(ctx, originId, id)
        // In the radius only through an inferred edge: no modeled flow route within the scope reaches it.
        const viaInferredEdge = item.hopsOverFlows === null || (maxHops !== null && item.hopsOverFlows > maxHops)
        // The inferred edges on the route shown. A modeled route as short is taken first, so a node reached by a
        // modeled route too has some here only when its modeled route is longer.
        const inferredOnRoute = path
          .slice(1)
          .flatMap((n, i) => (hopBetween(ctx.p, path[i], n)?.basis === 'inferred' ? hopView(ctx, path[i], n, budget).inferredEdges : []))
        return {
          id,
          name: ctx.nodeName(id),
          type: comp?.type ?? null,
          minHops: item.hops,
          firstFlow,
          worstBand: p.worstBand,
          liveCount: p.liveCount,
          crownJewel: comp?.crownJewel === true,
          standIn: isStandIn(ctx.p, id),
          hasControl: p.hasControl,
          crossings,
          crossingCount: crossings.length,
          dataHandled: dataHandledByNode(ctx, id),
          viaInferredEdge,
          // Its shortest route rides an inferred edge, though a longer modeled one reaches it too.
          shortestViaInferredEdge: !viaInferredEdge && inferredOnRoute.length > 0,
          inferredLabel: inferredEdgeText(inferredOnRoute),
        }
      })
      nodes.sort(
        (a, b) =>
          a.minHops - b.minHops ||
          (BAND_RANK[b.worstBand] ?? -1) - (BAND_RANK[a.worstBand] ?? -1) ||
          cmp(a.name, b.name) ||
          cmp(a.id, b.id),
      )

      // Flows inside the radius, for the minimap and the worst band: a live finding on a flow the radius spans
      // counts, as mode A counts its on-route flows.
      const radiusEdges = [...ctx.p.edges.values()]
        .filter((e) => (scope === 'direct' ? e.sourceId === originId : inRadius.has(e.sourceId) && inRadius.has(e.targetId)))
        .sort((a, b) => cmp(a.id, b.id))
      budget.step(ctx.p.edges.size)
      const radiusEdgeIds = radiusEdges.map((e) => e.id)
      const reachedIds = nodes.map((n) => n.id)
      const inferredEdges = radiusEdges
        .filter((e) => e.inferred)
        .map((e) => inferredEdgeOf(ctx.flowById.get(e.id)))
        .filter(Boolean)

      // The distinct boundaries between the origin and the reached components. Empty means no modeled flow leaves
      // the origin's boundary: a containment signal, never proof of safety.
      const boundariesCrossed = []
      const seen = new Set()
      for (const n of nodes) {
        for (const c of n.crossings) {
          if (seen.has(c.boundaryId)) continue
          seen.add(c.boundaryId)
          boundariesCrossed.push({ boundaryId: c.boundaryId, boundaryName: c.boundaryName })
        }
      }
      boundariesCrossed.sort((a, b) => cmp(a.boundaryName, b.boundaryName) || cmp(a.boundaryId, b.boundaryId))
      const jewelsInRadius = nodes.filter((n) => n.crownJewel).map((n) => n.name)

      return {
        ...empty,
        reachableCount: nodes.length,
        nodes,
        jewelsInRadius,
        jewelCountInRadius: jewelsInRadius.length,
        worstInRadius: worstBandOf([...reachedIds, ...radiusEdgeIds], ctx.postureAt),
        boundariesCrossed,
        radiusNodeIds: [originId, ...reachedIds],
        radiusEdgeIds,
        viaInferredEdge: inferredEdges.length > 0,
        inferredEdges,
        inferredLabel: inferredEdgeText(inferredEdges),
        inferredOnlyCount: nodes.filter((n) => n.viaInferredEdge).length,
      }
    },
    () => ({ ...empty, computed: false }),
  )
}

/** Band label helper (presentation aid; never a verdict). */
export function bandLabel(band) {
  if (!band) return null
  return band.charAt(0).toUpperCase() + band.slice(1)
}
