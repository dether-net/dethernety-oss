/**
 * One route of a held analysis_graph `routes` result, joined with what the platform holds about each part of it: the
 * element blocks in walking order, and before each element after the first, the edge block of the hop into it.
 *
 * Routes are numbered across the result's targets, in order, from 0, as the analysis_graph answer prints them.
 *
 * The join is pure: the facts come through `RouteFacts`, read once per call by the caller. An element, flow or
 * boundary the facts don't hold, or a flow that no longer runs from its hop's start to its end, means the model
 * changed after the result was computed: it is reported, and nothing is shown for the route.
 */

import { lookupResult } from '../refs.js'
import type { HiddenEdgeFlow, Hop, Route, RoutesResult } from '../graph/contract.js'
import { edgeBlock, elementBlock, type Crossing, type ElementFacts, type ExposureCounts, type FlowEdge, type HiddenEdge, type HopFacts } from '../render/dossier.js'
import { named, type ShortId } from '../render/names.js'
import type { RouteBasis } from '../render/header.js'
import type { RestKind } from '../findings/schema.js'
import type { DossierElement, ModelFacts } from './facts.js'
import { countsOf, topTechniques, type ExposureIndex } from './exposures.js'

/** The facts the join reads. Each returns null for an id the model doesn't hold. */
export interface RouteFacts {
  element(id: string): ElementFacts | null
  flow(id: string): Omit<FlowEdge, 'kind'> | null
  /** Where a flow, a hidden-edge flow included, is drawn from and to in the model now. */
  flowEnds(id: string): { sourceId: string | null; targetId: string | null } | null
  /** A boundary's own exposure counts; null when the boundary is not in the model. `exposures` null: not checked. */
  boundary(id: string): { exposures: ExposureCounts | null } | null
  /** Whether a verified local decision accepts this hidden-edge flow. */
  accepted(flow: HiddenEdgeFlow): boolean
}

/** An element's block facts: its exposures from `index`, or not checked when the exposure read failed (null). */
export function elementFactsOf(e: DossierElement, index: ExposureIndex | null): ElementFacts {
  const rows = index?.byElement.get(e.id) ?? []
  return {
    id: e.id,
    name: e.name,
    className: e.className,
    crownJewel: e.crownJewel,
    exposures: index ? countsOf(rows) : null,
    techniques: index ? topTechniques(rows, 2) : [],
    coverage: { assigned: e.controls.length },
    monitoring: e.monitoring,
  }
}

/** The join's facts from one export and one exposure read (null: the read failed, so every count is not checked). */
export function routeFactsOf(model: ModelFacts, index: ExposureIndex | null, accepted: (flow: HiddenEdgeFlow) => boolean): RouteFacts {
  const counts = (id: string): ExposureCounts | null => (index ? countsOf(index.byElement.get(id) ?? []) : null)
  return {
    element(id) {
      const e = model.get(id)
      return e && e.kind !== 'flow' && e.kind !== 'data_item' ? elementFactsOf(e, index) : null
    },
    flow(id) {
      const e = model.get(id)
      if (!e || e.kind !== 'flow') return null
      return {
        id: e.id,
        name: e.name,
        exposures: counts(id),
        topTechnique: index ? (topTechniques(index.byElement.get(id) ?? [], 1)[0] ?? null) : null,
        encryption: e.encryptionInTransit,
        authentication: e.authentication,
        sensitivities: e.sensitivities,
      }
    },
    flowEnds(id) {
      const e = model.get(id)
      return e?.kind === 'flow' ? { sourceId: e.sourceId, targetId: e.targetId } : null
    },
    boundary(id) {
      return model.get(id)?.kind === 'boundary' ? { exposures: counts(id) } : null
    },
    accepted,
  }
}

export interface RouteJoin {
  elements: ElementFacts[]
  /** hops[i] is the hop into elements[i + 1]. */
  hops: HopFacts[]
}

/** The graph question a route came from, and the model state it was computed on. */
export interface RouteSource {
  action: string
  params: Record<string, unknown>
  fingerprint: string | null
  contract: number | null
  moduleVersion: string | null
}

export type RouteLookup =
  | { ok: true; result: RoutesResult; route: Route; routes: number; source: RouteSource }
  | { ok: false; error: 'result_ref_unknown' | 'result_ref_wrong_kind' | 'index_out_of_range'; routes?: number }

/** Every route of a result, numbered across its targets in order. */
export function numberedRoutes(result: RoutesResult): Route[] {
  return result.perTarget.flatMap((t) => t.routes ?? [])
}

/** The route `index` of the routes result held under `ref`; a result of another tool or action is the wrong kind. */
export function heldRoute(modelId: string, ref: string, index: number): RouteLookup {
  const found = lookupResult(modelId, ref, { tool: 'analysis_graph', actions: ['routes'] })
  if (!found.ok) return { ok: false, error: found.error }
  const result = found.held.result as RoutesResult
  if (!Array.isArray(result?.perTarget)) return { ok: false, error: 'result_ref_wrong_kind' }
  const routes = numberedRoutes(result)
  const route = routes[index]
  if (!route) return { ok: false, error: 'index_out_of_range', routes: routes.length }
  const { action, params, fingerprint, contract, moduleVersion } = found.held
  return { ok: true, result, route, routes: routes.length, source: { action, params: params as Record<string, unknown>, fingerprint, contract, moduleVersion } }
}

/** A hidden-edge flow the result names but holds no facts for: every value not recorded. */
function bareHidden(id: string, name: string): HiddenEdgeFlow {
  return { id, name, sourceId: '', targetId: '', kind: null, tier: null, grantedPrivilege: null, proposedBy: null, techniqueIds: [], sourceExposureIds: [] }
}

const TIERS = new Set(['high', 'medium', 'low'])

/** What no longer holds: ids the model lacks, and flows that no longer run from the hop's start to its end. */
interface Changed {
  missing: Set<string>
  moved: Set<string>
}

/** A listed edge as the answer holds it; an id it does not hold is read as a declared flow of that id. */
function listedEdge(result: RoutesResult, id: string): { id: string; name: string; basis: 'flow' | 'inferred' } {
  return result.edges[id] ?? { id, name: id, basis: 'flow' }
}

function hopFacts(hop: Hop, from: string, result: RoutesResult, facts: RouteFacts, changed: Changed): HopFacts {
  const edges: Array<FlowEdge | HiddenEdge> = []
  // Only the edges the answer lists are shown and cited; the rest are counted.
  for (const edge of (hop.via?.edgeIds ?? []).map((id) => listedEdge(result, id))) {
    // Flows are followed in their drawn direction, hidden-edge flows from foothold to reached end: a flow redrawn
    // between other elements, or turned around, is no longer this hop.
    const ends = facts.flowEnds(edge.id)
    if (!ends) {
      changed.missing.add(edge.id)
      continue
    }
    if (ends.sourceId !== from || ends.targetId !== hop.elementId) {
      changed.moved.add(edge.id)
      continue
    }
    if (edge.basis === 'inferred') {
      const flow = result.hiddenEdgeFlows[edge.id] ?? bareHidden(edge.id, edge.name)
      edges.push({
        kind: 'hidden',
        id: flow.id,
        name: flow.name,
        edgeKind: flow.kind,
        tier: flow.tier && TIERS.has(flow.tier) ? (flow.tier as HiddenEdge['tier']) : null,
        privilege: flow.grantedPrivilege,
        techniques: flow.techniqueIds,
        accepted: facts.accepted(flow),
      })
      continue
    }
    const held = facts.flow(edge.id)
    if (!held) changed.missing.add(edge.id)
    else edges.push({ kind: 'flow', ...held })
  }
  const crossings: Crossing[] = []
  for (const c of hop.crossings) {
    const held = facts.boundary(c.boundaryId)
    if (!held) changed.missing.add(c.boundaryId)
    else crossings.push({ direction: c.op, boundaryId: c.boundaryId, boundaryName: result.boundaries[c.boundaryId]?.name ?? c.boundaryId, exposures: held.exposures })
  }
  const more = hop.via ? hop.via.edgeCount - hop.via.edgeIds.length : 0
  return { edges, crossings, ...(more > 0 ? { moreParallel: more } : {}) }
}

/**
 * The route joined with its facts, or what no longer holds: the ids the model lacks, and the flows (hidden-edge
 * flows included) that no longer run from their hop's start to its end.
 */
export function joinRoute(
  route: Route,
  result: RoutesResult,
  facts: RouteFacts,
): { ok: true; join: RouteJoin } | { ok: false; missing: string[]; moved: string[] } {
  const changed: Changed = { missing: new Set(), moved: new Set() }
  const elements: ElementFacts[] = []
  const hops: HopFacts[] = []
  route.hops.forEach((hop, i) => {
    if (i > 0) hops.push(hopFacts(hop, route.hops[i - 1]!.elementId, result, facts, changed))
    const element = facts.element(hop.elementId)
    if (!element) changed.missing.add(hop.elementId)
    else elements.push(element)
  })
  if (changed.missing.size || changed.moved.size) return { ok: false, missing: [...changed.missing], moved: [...changed.moved] }
  return { ok: true, join: { elements, hops } }
}

/**
 * What a route rests on, once each in walking order: each hop's listed edges, then its crossings, then its element.
 * `edges` is the answer's edge map, which says whether an edge is a hidden-edge flow.
 */
export function routeParts(route: Route, edges: RoutesResult['edges']): Array<{ id: string; kind: RestKind }> {
  const parts = new Map<string, RestKind>()
  const add = (id: string, kind: RestKind) => {
    if (!parts.has(id)) parts.set(id, kind)
  }
  for (const hop of route.hops) {
    for (const id of hop.via?.edgeIds ?? []) add(id, edges[id]?.basis === 'inferred' ? 'inferred' : 'flow')
    for (const crossing of hop.crossings) add(crossing.boundaryId, 'boundary')
    add(hop.elementId, 'element')
  }
  return [...parts].map(([id, kind]) => ({ id, kind }))
}

/** The route's basis for its header line: declared flows, or the first hidden-edge flow it goes through. */
export function routeBasisOf(route: Route, result: RoutesResult, short: ShortId, accepted: (flow: HiddenEdgeFlow) => boolean): RouteBasis {
  const id = route.basis === 'inferred' ? route.hops.flatMap((h) => h.via?.edgeIds ?? []).find((e) => result.edges[e]?.basis === 'inferred') : undefined
  const edge = id === undefined ? undefined : listedEdge(result, id)
  if (!edge) return { basis: 'flows' }
  const flow = result.hiddenEdgeFlows[edge.id]
  return { basis: 'inferred', edgeName: named(edge.name, edge.id, short, 36), edgeKind: flow?.kind ?? null, accepted: !!flow && accepted(flow) }
}

/** The route's blocks: each element numbered by its place in the route, the hop into it before it. */
export function routeBlockLines(join: RouteJoin, short: ShortId, uncheckedReason?: string): string[] {
  return join.elements.flatMap((e, i) => [
    ...(i > 0 ? edgeBlock(join.hops[i - 1]!, short, uncheckedReason) : []),
    ...elementBlock(e, short, i, uncheckedReason),
  ])
}
