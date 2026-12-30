// frontend/lib/routes.js: the Routes tab's rows, one shape for its three questions. Pure, over the reachability view
// models; no words here. A row is one route: where it starts and ends, its steps, and what is beside it in the table.

import { BAND_RANK } from './aggregateLedger.js'
import { drawnBoundaries } from './modelLayout.js'
import { annotateRoute, blastRadius, modeAReachability, modeBRoutes, outsideReach, waysToJewels } from './reachability.js'

/** What the tab shows and how: the shell keeps it, so a tab change loses nothing. `from` null is the outside. */
export const newRoutesState = () => ({ mode: 'jewels', from: null, a: null, b: null, root: null, scope: 'full', selectedKey: null })

/** The worst open severity on a route's components and flows. */
export const worstOf = (route) =>
  [...route.nodes, ...route.hops].reduce((worst, x) => (x.worstBand && (worst === null || BAND_RANK[x.worstBand] > BAND_RANK[worst]) ? x.worstBand : worst), null)

/** To each crown jewel, from every external entity or from one component. */
export function jewelGroups(modelGraph, ledger, from = null) {
  const { computed, ways, reachability: reach } = from
    ? { ...waysToJewels(modelGraph, ledger, [from]), reachability: modeAReachability(modelGraph, ledger, { kind: 'node', id: from }) }
    : outsideReach(modelGraph, ledger)
  const nameOf = namesOf(modelGraph)
  const groups = (reach.jewels ?? []).map((j) => {
    const own = ways.filter((w) => w.jewelId === j.jewelId)
    return {
      id: j.jewelId,
      name: j.jewelName || '(unnamed)',
      isOrigin: j.isOrigin,
      // Null where it could not be worked out: then it is not "none".
      riskAccepted: j.riskAccepted,
      staleRiskAccepted: j.staleRiskAccepted,
      noWay: own.filter((w) => !w.reachable).map((w) => nameOf(w.originId)).sort((a, b) => a.localeCompare(b)),
      rows: own
        .filter((w) => w.reachable)
        .map((w) => ({ key: `${w.originId}>${w.jewelId}`, a: w.originId, b: w.jewelId, name: nameOf(w.originId), steps: w.hops, nodes: w.nodes, inferred: w.inferredEdges.length > 0, inferredEdges: w.inferredEdges, passes: w.chokeIds.map(nameOf) }))
        .sort((x, y) => x.steps - y.steps || x.name.localeCompare(y.name)),
    }
  })
  return { computed: computed && reach.computed !== false, ways, groups }
}

/** The routes between two components, the shortest first. */
export function betweenRows(modelGraph, ledger, a, b) {
  const result = modeBRoutes(modelGraph, ledger, a, b)
  const rows = result.routes.map((r, i) => ({
    key: `${a}>${b}:${i}`,
    a,
    b,
    via: r.nodes.slice(1, -1).map((x) => x.name),
    steps: r.hopCount,
    nodes: r.nodes.map((x) => x.id),
    worst: worstOf(r),
    inferred: r.viaInferredEdge,
  }))
  return { result, rows }
}

/** What one component reaches, the nearest first. */
export function fromRows(modelGraph, ledger, root, scope) {
  const result = blastRadius(modelGraph, ledger, root, { scope })
  const rows = result.nodes.map((x) => ({ key: x.id, a: root, b: x.id, name: x.name, steps: x.minHops, nodes: x.path, worst: x.worstBand, crownJewel: x.crownJewel, inferred: x.viaInferredEdge || x.shortestViaInferredEdge }))
  return { result, rows }
}

/**
 * The model's components as an indented list: each boundary as a heading, its own components, then the boundaries in
 * it. The model's root is no heading (drawnBoundaries); what stands straight in it, or in no boundary, comes last under
 * `loose`. Each entry carries the text a search finds it by: a component by its name and the names around it, a heading
 * also by what is in it, so a match never stands without its place. A heading holds each name once: with the texts of
 * its entries instead, it would double with every level.
 */
export function componentTree(modelGraph, loose) {
  const byName = (a, b) => (a.name || '').localeCompare(b.name || '')
  const boundaries = drawnBoundaries(modelGraph).sort(byName)
  const components = [...(modelGraph?.components ?? [])].sort(byName)
  const shown = new Set(boundaries.map((b) => b.id))
  const byBoundary = new Map()
  for (const c of components) {
    if (!byBoundary.has(c.boundaryId)) byBoundary.set(c.boundaryId, [])
    byBoundary.get(c.boundaryId).push(c)
  }
  const inside = (id) => byBoundary.get(id) ?? []
  const under = (id) => boundaries.filter((b) => (shown.has(b.parentBoundaryId) ? b.parentBoundaryId : null) === id)
  const seen = new Set()
  const entry = (c, depth, around) => ({ value: c.id, title: c.name || '(unnamed)', depth, search: [c.name, ...around].join(' ').toLowerCase() })

  const walk = (b, depth, around) => {
    if (seen.has(b.id)) return []
    seen.add(b.id)
    const here = [...around, b.name || '']
    const rows = [...inside(b.id).map((c) => entry(c, depth + 1, here)), ...under(b.id).flatMap((x) => walk(x, depth + 1, here))]
    if (rows.length === 0) return []
    return [{ value: `boundary:${b.id}`, title: b.name || '(unnamed)', heading: true, depth, search: [...here, ...rows.map((r) => r.title)].join(' ').toLowerCase() }, ...rows]
  }
  const rows = under(null).flatMap((b) => walk(b, 0, []))
  const placed = new Set(rows.map((r) => r.value))
  const rest = components.filter((c) => !placed.has(c.id)).map((c) => entry(c, rows.length > 0 ? 1 : 0, []))
  if (rest.length === 0 || rows.length === 0) return [...rows, ...rest]
  return [...rows, { value: 'boundary:none', title: loose, heading: true, depth: 0, search: rest.map((r) => r.search).join(' ') }, ...rest]
}

export function namesOf(modelGraph) {
  const names = new Map((modelGraph?.components ?? []).map((c) => [c.id, c.name || '(unnamed)']))
  return (id) => names.get(id) ?? '(unnamed)'
}

/** One route step by step, with every element on it. */
export function routeSteps(modelGraph, ledger, nodes) {
  const route = annotateRoute(modelGraph, ledger, nodes)
  return { ...route, elementIds: [...route.nodes.map((x) => x.id), ...route.hops.flatMap((h) => h.edgeIds)] }
}
