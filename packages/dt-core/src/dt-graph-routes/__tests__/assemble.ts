// A test-only answer assembler: engine output → a full contract-1 answer, without the answer-size budget. It exists
// so the validator can be exercised on real engine output; the module has its own assembler.
import type { Projection } from '../graph.js'
import { cmp } from '../graph.js'
import type { ChokePointsResult, ReachResult, Route, RoutesResult } from '../types.js'
import { makeRouteBuilder, structuralGaps } from '../queries.js'
import type { ChokeTargetComputed, ReachComputed, RoutesTargetComputed } from '../queries.js'
import { DIRECTION_TEXT } from '../validate.js'

const FINGERPRINT = 'rg1:' + '0'.repeat(64)

function capped<T>(list: T[], max: number) {
  return { items: list.slice(0, max), total: list.length }
}

class Collector {
  readonly elements = new Set<string>()
  readonly edges = new Set<string>()
  readonly boundaries = new Set<string>()
  readonly rests = { elements: new Set<string>(), edges: new Set<string>(), boundaries: new Set<string>() }
  constructor(readonly p: Projection) {}

  route(r: Route): Route {
    for (const h of r.hops) {
      this.element(h.elementId, true)
      for (const e of h.via?.edgeIds ?? []) this.edge(e, true)
      for (const x of h.crossings) {
        this.boundaries.add(x.boundaryId)
        this.rests.boundaries.add(x.boundaryId)
      }
    }
    return r
  }
  element(id: string, rests = false) {
    this.elements.add(id)
    if (rests) this.rests.elements.add(id)
  }
  edge(id: string, rests = false) {
    this.edges.add(id)
    const e = this.p.edges.get(id)!
    this.element(e.sourceId)
    this.element(e.targetId)
    if (rests) this.rests.edges.add(id)
  }

  common(modelId: string, applied: object, resolved: object) {
    const gaps = structuralGaps(this.p)
    for (const id of [...gaps.representedModels, ...gaps.multiParent]) {
      if (this.p.components.has(id)) this.element(id)
      else this.boundaries.add(id)
    }
    const listed = (l: string[]) => capped(l, 20)
    for (const k of ['unconnected', 'unclassified', 'externalsWithoutCrossing'] as const) gaps[k].slice(0, 20).forEach((id) => this.element(id))
    // Every boundary a listed element sits in, and their parents, need not resolve; only used ids do.
    const elements: Record<string, unknown> = {}
    for (const id of [...this.elements].sort(cmp)) {
      const c = this.p.components.get(id)!
      elements[id] = {
        id,
        name: c.name,
        type: c.type,
        className: c.className,
        crownJewel: c.crownJewel,
        boundaryId: c.boundaryId,
        boundaryName: c.boundaryId ? (this.p.boundaries.get(c.boundaryId)?.name ?? null) : null,
        flags: [],
      }
    }
    const boundaries: Record<string, unknown> = {}
    for (const id of [...this.boundaries].sort(cmp)) {
      const b = this.p.boundaries.get(id)!
      boundaries[id] = { id, name: b.name, parentBoundaryId: b.parentBoundaryId, flags: b.representedModelId ? ['representedModel'] : [] }
    }
    const edges: Record<string, unknown> = {}
    const hiddenEdgeFlows: Record<string, unknown> = {}
    for (const id of [...this.edges].sort(cmp)) {
      const e = this.p.edges.get(id)!
      edges[id] = { id, name: e.name, basis: e.inferred ? 'inferred' : 'flow', sourceId: e.sourceId, targetId: e.targetId, sensitivities: e.sensitivities }
      if (e.inferred) {
        hiddenEdgeFlows[id] = {
          id,
          name: e.name,
          sourceId: e.sourceId,
          targetId: e.targetId,
          kind: 'host-escape',
          tier: 'likely',
          grantedPrivilege: null,
          proposedBy: null,
          techniqueIds: [],
          sourceExposureIds: [],
        }
      }
    }
    return {
      contract: 1,
      moduleVersion: '0.0.0-test',
      modelId,
      fingerprint: FINGERPRINT,
      elements,
      boundaries,
      edges,
      applied,
      resolved,
      direction: { traversal: 'data-direction', text: DIRECTION_TEXT },
      hiddenEdgeFlowsInModel: [...this.p.edges.values()]
        .filter((e) => e.inferred)
        .map((e) => ({ id: e.id, kind: 'host-escape', tier: 'likely', sourceId: e.sourceId, targetId: e.targetId })),
      hiddenEdgeFlows,
      restsOn: {
        elementIds: [...this.rests.elements].sort(cmp),
        edgeIds: [...this.rests.edges].sort(cmp),
        boundaryIds: [...this.rests.boundaries].sort(cmp),
      },
      cutBySize: false,
      gaps: {
        noOrigins: false,
        noTargets: false,
        unconnected: listed(gaps.unconnected),
        deadOrigins: capped([], 20),
        unclassified: listed(gaps.unclassified),
        representedModels: listed(gaps.representedModels),
        jewelsWithoutExposures: capped([], 20),
        externalsWithoutCrossing: listed(gaps.externalsWithoutCrossing),
        multiParent: listed(gaps.multiParent),
        droppedFlows: gaps.droppedFlows,
        droppedElements: gaps.droppedElements,
        boundaryDepthCut: gaps.boundaryDepthCut,
      },
    }
  }
}

export function assembleRoutes(
  p: Projection,
  modelId: string,
  origins: string[],
  targets: RoutesTargetComputed[],
  k: number,
  maxHops: number,
  targetIds: string[],
): RoutesResult {
  const c = new Collector(p)
  const rb = makeRouteBuilder(p)
  origins.forEach((o) => c.element(o, true))
  const perTarget = targets.map((t) => {
    c.element(t.targetId, true)
    const routes = t.routes.map((n) => c.route(rb.route(n)))
    return {
      targetId: t.targetId,
      outcome: t.outcome,
      targetIsOrigin: t.targetIsOrigin,
      shortestHops: t.shortestHops,
      reachableOverFlows: t.reachableOverFlows,
      routes,
      bounds: { maxHops, shown: routes.length, total: t.total, ceilingHit: t.ceilingHit, cutBySize: false },
    }
  })
  const applied = { origins: { kind: 'nodes', ids: origins }, targets: { kind: 'nodes', ids: targetIds }, k, maxHops }
  return { ...c.common(modelId, applied, { origins: origins.length, targets: targets.length }), perTarget } as unknown as RoutesResult
}

export function assembleChokePoints(
  p: Projection,
  modelId: string,
  origins: string[],
  targets: ChokeTargetComputed[],
  targetIds: string[],
): ChokePointsResult {
  const c = new Collector(p)
  const rb = makeRouteBuilder(p)
  origins.forEach((o) => c.element(o, true))
  const perTarget = targets.map((t) => {
    c.element(t.targetId, true)
    const list = (l: string[]) => {
      l.forEach((id) => c.element(id, true))
      return capped(l, 200)
    }
    return {
      targetId: t.targetId,
      outcome: t.outcome,
      targetIsOrigin: t.targetIsOrigin,
      chokePoints: list(t.chokePoints),
      outcomeOverFlows: t.outcomeOverFlows,
      overFlowsOnly: t.overFlowsOnly === null ? null : list(t.overFlowsOnly),
      bypassedByInferred: {
        items: t.bypassed.map((b) => {
          c.element(b.elementId, true)
          return { elementId: b.elementId, witness: c.route(rb.route(b.witness)) }
        }),
        total: t.bypassedTotal,
      },
      directEdges: t.directEdges.map((d) => {
        c.element(d.fromId, true)
        d.edgeIds.forEach((e) => c.edge(e, true))
        return d
      }),
    }
  })
  const applied = { origins: { kind: 'nodes', ids: origins }, targets: { kind: 'nodes', ids: targetIds }, maxHops: null }
  return { ...c.common(modelId, applied, { origins: origins.length, targets: targets.length }), perTarget } as unknown as ChokePointsResult
}

export function assembleReach(p: Projection, modelId: string, r: ReachComputed, maxHops: number | null, limit: number): ReachResult {
  const c = new Collector(p)
  const rb = makeRouteBuilder(p)
  r.origins.forEach((o) => c.element(o, true))
  const reached = capped(r.reached, limit)
  reached.items.forEach((x) => {
    c.element(x.elementId, true)
    c.element(x.from, true)
  })
  const by = { route: 0, beyond_max_hops: 0, no_route: 0 }
  for (const j of r.jewels) by[j.outcome as keyof typeof by]++
  const jewels = r.jewels.slice(0, 50).map((j) => {
    c.element(j.elementId, true)
    if (j.from) c.element(j.from, true)
    return { ...j, shortest: j.shortest ? c.route(rb.route(j.shortest)) : null }
  })
  const applied = { origins: { kind: 'nodes', ids: r.origins }, direction: 'forward', maxHops, limit }
  return {
    ...c.common(modelId, applied, { origins: r.origins.length }),
    origins: r.origins,
    reached,
    jewels: { items: jewels, total: r.jewels.length, byOutcome: by },
  } as unknown as ReachResult
}
