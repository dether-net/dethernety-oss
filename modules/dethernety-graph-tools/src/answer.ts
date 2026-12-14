/**
 * Answer assembly under the answer cap (contract 1, "Answer size").
 *
 * 1. Everything that is not a route is placed first: the common fields, the gaps, the outcomes, distances and counts,
 *    the capped lists, and the element, boundary and edge entries they bring. That fixed part is measured piece by
 *    piece, never by one large serialization, and stops counting once it passes the cap.
 * 2. Routes are then listed in the query's one rank-major order into what is left: the cap, minus the fixed part,
 *    minus a margin. A route costs its own serialized length plus the entries it adds to the maps and the ids it adds
 *    to `restsOn`. The first route that does not fit, and every route after it, is not listed.
 * 3. Only then is the answer serialized, under the measured bound.
 */
import { createHash } from 'node:crypto';
import type {
  BoundaryRef,
  Capped,
  ChokeTargetComputed,
  EdgeRef,
  ElementFlag,
  ElementRef,
  HiddenEdgeFlow,
  Projection,
  ReachComputed,
  Route,
  RouteGraphFlow,
  RoutesTargetComputed,
} from '@dethernety/dt-core/graph-routes';
import type { ChokePointsApplied, ReachApplied, RoutesApplied } from './args';
import { ANSWER_MARGIN, ANSWER_MAX } from './bounds';
import { CONTRACT, MODULE_VERSION, Refusal, refusal } from './contract';
import type { Routes } from './load';

class OverLimit extends Error {}

/**
 * The exact length of `JSON.stringify(v)` in UTF-16 code units, computed without building the string; `Infinity` as
 * soon as it passes `limit`. Only JSON values (no `undefined`, functions or cycles) are measured.
 */
export function jsonLength(v: unknown, limit = Number.POSITIVE_INFINITY): number {
  let n = 0;
  const add = (k: number) => {
    n += k;
    if (n > limit) throw new OverLimit();
  };
  const walk = (x: unknown): void => {
    if (x === null || typeof x !== 'object') {
      add(JSON.stringify(x).length);
      return;
    }
    if (Array.isArray(x)) {
      add(2 + Math.max(0, x.length - 1));
      for (const e of x) walk(e);
      return;
    }
    const keys = Object.keys(x);
    add(2 + Math.max(0, keys.length - 1));
    for (const k of keys) {
      add(JSON.stringify(k).length + 1);
      walk((x as Record<string, unknown>)[k]);
    }
  };
  try {
    walk(v);
    return n;
  } catch (err) {
    if (err instanceof OverLimit) return Number.POSITIVE_INFINITY;
    throw err;
  }
}

/** What one call read and resolved, shared by every query's assembly. */
export interface AnswerInput {
  routes: Routes;
  p: Projection;
  /** Exposures of any lifecycle per crown jewel. */
  jewelExposureCounts: ReadonlyMap<string, number>;
  modelId: string;
  origins: string[];
  /** Resolved targets, for `routes` and `chokePoints`. */
  targets?: string[];
  direction: 'forward' | 'backward';
}

const FLAG_ORDER: readonly ElementFlag[] = ['unclassified', 'representedModel', 'jewelWithoutExposures', 'deadOrigin'];

function capped<T>(list: readonly T[], max: number): Capped<T> {
  return { items: list.slice(0, max), total: list.length };
}

/** The serialized cost of adding one entry to a map: `"id":<ref>,` (the comma counted always, as an upper bound). */
const entryCost = (id: string, ref: unknown): number => JSON.stringify(id).length + 1 + jsonLength(ref) + 1;
/** The serialized cost of adding one id to a `restsOn` list. */
const idCost = (id: string): number => JSON.stringify(id).length + 1;

class Assembly {
  readonly elements = new Map<string, ElementRef>();
  readonly boundaries = new Map<string, BoundaryRef>();
  readonly edges = new Map<string, EdgeRef>();
  readonly hidden = new Map<string, HiddenEdgeFlow>();
  readonly rests = { elements: new Set<string>(), edges: new Set<string>(), boundaries: new Set<string>() };
  private readonly flags = new Map<string, ElementFlag[]>();
  private readonly flows = new Map<string, RouteGraphFlow>();
  readonly gaps: Record<string, unknown>;
  /** Set once a route did not fit; every later route is cut too. */
  cut = false;
  private budget = 0;

  constructor(readonly input: AnswerInput) {
    const { routes, p, jewelExposureCounts, origins, targets, direction } = input;
    for (const f of p.graph.flows) this.flows.set(f.id, f);
    const sg = routes.structuralGaps(p);
    const dead = routes.deadOrigins(p, origins, direction);
    const jwe = routes.jewelsWithoutExposures(p, jewelExposureCounts);
    const member: Record<ElementFlag, Set<string>> = {
      unclassified: new Set(sg.unclassified),
      representedModel: new Set(sg.representedModels),
      jewelWithoutExposures: new Set(jwe),
      deadOrigin: new Set(dead),
    };
    const flagged = new Set([...sg.unclassified, ...sg.representedModels, ...jwe, ...dead]);
    for (const id of flagged) this.flags.set(id, FLAG_ORDER.filter((f) => member[f].has(id)));

    const listed = (list: string[]) => {
      const c = capped(list, routes.GAP_ITEMS_MAX);
      for (const id of c.items) {
        if (p.components.has(id)) this.element(id);
        else this.boundary(id);
      }
      return c;
    };
    this.gaps = {
      noOrigins: origins.length === 0,
      noTargets: targets !== undefined && targets.length === 0,
      unconnected: listed(sg.unconnected),
      deadOrigins: listed(dead),
      unclassified: listed(sg.unclassified),
      representedModels: listed(sg.representedModels),
      jewelsWithoutExposures: listed(jwe),
      externalsWithoutCrossing: listed(sg.externalsWithoutCrossing),
      multiParent: listed(sg.multiParent),
      droppedFlows: sg.droppedFlows,
      droppedElements: sg.droppedElements,
      boundaryDepthCut: sg.boundaryDepthCut,
    };
  }

  // ── Refs ──

  private elementRef(id: string): ElementRef {
    const c = this.input.p.components.get(id);
    if (!c) throw new Error('graph-tools: an answer named a component the read did not keep');
    return {
      id,
      name: c.name,
      type: c.type,
      className: c.className,
      crownJewel: c.crownJewel,
      boundaryId: c.boundaryId,
      boundaryName: c.boundaryId === null ? null : (this.input.p.boundaries.get(c.boundaryId)?.name ?? null),
      flags: this.flags.get(id) ?? [],
    };
  }

  private boundaryRef(id: string): BoundaryRef {
    const b = this.input.p.boundaries.get(id);
    if (!b) throw new Error('graph-tools: an answer named a boundary the read did not keep');
    return { id, name: b.name, parentBoundaryId: b.parentBoundaryId, flags: b.representedModelId === null ? [] : ['representedModel'] };
  }

  private edgeRef(id: string): { ref: EdgeRef; hidden: HiddenEdgeFlow | null } {
    const f = this.flows.get(id);
    if (!f) throw new Error('graph-tools: an answer named a flow the read did not keep');
    const ref: EdgeRef = {
      id,
      name: f.name,
      basis: f.hiddenEdge ? 'inferred' : 'flow',
      sourceId: f.sourceId,
      targetId: f.targetId,
      sensitivities: f.sensitivities,
    };
    const h = f.hiddenEdge;
    const hidden: HiddenEdgeFlow | null = h
      ? {
          id,
          name: f.name,
          sourceId: f.sourceId,
          targetId: f.targetId,
          kind: h.kind,
          tier: h.tier,
          grantedPrivilege: h.grantedPrivilege,
          proposedBy: h.proposedBy,
          techniqueIds: h.techniqueIds,
          sourceExposureIds: h.sourceExposureIds,
        }
      : null;
    return { ref, hidden };
  }

  // ── The fixed part: added without a budget ──

  element(id: string, rests = false): void {
    if (!this.elements.has(id)) this.elements.set(id, this.elementRef(id));
    if (rests) this.rests.elements.add(id);
  }

  boundary(id: string, rests = false): void {
    if (!this.boundaries.has(id)) this.boundaries.set(id, this.boundaryRef(id));
    if (rests) this.rests.boundaries.add(id);
  }

  edge(id: string, rests = false): void {
    if (!this.edges.has(id)) {
      const { ref, hidden } = this.edgeRef(id);
      this.edges.set(id, ref);
      if (hidden) this.hidden.set(id, hidden);
      this.element(ref.sourceId);
      this.element(ref.targetId);
    }
    if (rests) this.rests.edges.add(id);
  }

  // ── Routes: listed under the budget ──

  /**
   * Measure the fixed part of `result`, which holds every non-route piece and no route, and set the route budget.
   * Returns false when the fixed part alone passes the cap.
   */
  measureFixed(result: object): boolean {
    const fixed = jsonLength(this.result(result, false), ANSWER_MAX);
    if (!Number.isFinite(fixed)) return false;
    this.budget = ANSWER_MAX - ANSWER_MARGIN - fixed;
    return true;
  }

  /**
   * List one route if it fits in what is left of the budget, with every element, edge and boundary it rests on. Once
   * a route does not fit, this and every later call returns null.
   */
  list(nodes: readonly string[], rb: { route(nodes: readonly string[]): Route }): Route | null {
    if (this.cut) return null;
    const route = rb.route(nodes);
    let cost = jsonLength(route) + 1;
    const newElements = new Set<string>();
    const newRests = { elements: new Set<string>(), edges: new Set<string>(), boundaries: new Set<string>() };
    const newEdges = new Map<string, { ref: EdgeRef; hidden: HiddenEdgeFlow | null }>();
    const newBoundaries = new Set<string>();
    const element = (id: string) => {
      if (!this.elements.has(id) && !newElements.has(id)) {
        newElements.add(id);
        cost += entryCost(id, this.elementRef(id));
      }
    };
    for (const h of route.hops) {
      element(h.elementId);
      if (!this.rests.elements.has(h.elementId) && !newRests.elements.has(h.elementId)) {
        newRests.elements.add(h.elementId);
        cost += idCost(h.elementId);
      }
      for (const e of h.via?.edgeIds ?? []) {
        if (!this.edges.has(e) && !newEdges.has(e)) {
          const made = this.edgeRef(e);
          newEdges.set(e, made);
          cost += entryCost(e, made.ref);
          if (made.hidden) cost += entryCost(e, made.hidden);
          element(made.ref.sourceId);
          element(made.ref.targetId);
        }
        if (!this.rests.edges.has(e) && !newRests.edges.has(e)) {
          newRests.edges.add(e);
          cost += idCost(e);
        }
      }
      for (const x of h.crossings) {
        if (!this.boundaries.has(x.boundaryId) && !newBoundaries.has(x.boundaryId)) {
          newBoundaries.add(x.boundaryId);
          cost += entryCost(x.boundaryId, this.boundaryRef(x.boundaryId));
        }
        if (!this.rests.boundaries.has(x.boundaryId) && !newRests.boundaries.has(x.boundaryId)) {
          newRests.boundaries.add(x.boundaryId);
          cost += idCost(x.boundaryId);
        }
      }
    }
    if (cost > this.budget) {
      this.cut = true;
      return null;
    }
    this.budget -= cost;
    for (const id of newElements) this.elements.set(id, this.elementRef(id));
    for (const [id, made] of newEdges) {
      this.edges.set(id, made.ref);
      if (made.hidden) this.hidden.set(id, made.hidden);
    }
    for (const id of newBoundaries) this.boundaries.set(id, this.boundaryRef(id));
    for (const id of newRests.elements) this.rests.elements.add(id);
    for (const id of newRests.edges) this.rests.edges.add(id);
    for (const id of newRests.boundaries) this.rests.boundaries.add(id);
    return route;
  }

  // ── The answer ──

  /**
   * The whole answer around the query's own fields: the common fields first, lists in id order. The maps are built in
   * id order too, but JSON gives keys no order a client can rely on (and JavaScript lists integer-like keys first), so
   * the contract fixes none: clients look entries up by id.
   */
  result(own: object, cutBySize: boolean): object {
    const { routes, p, modelId } = this.input;
    const byId = <T>(m: Map<string, T>) => Object.fromEntries([...m.keys()].sort(routes.cmp).map((k) => [k, m.get(k)!]));
    const sorted = (s: Set<string>) => [...s].sort(routes.cmp);
    const { applied, resolved, ...rest } = own as { applied: object; resolved: object };
    return {
      contract: CONTRACT,
      moduleVersion: MODULE_VERSION,
      modelId,
      fingerprint: this.fingerprint,
      elements: byId(this.elements),
      boundaries: byId(this.boundaries),
      edges: byId(this.edges),
      applied,
      resolved,
      direction: { traversal: 'data-direction', text: routes.DIRECTION_TEXT },
      hiddenEdgeFlowsInModel: this.hiddenEdgeFlowsInModel,
      hiddenEdgeFlows: byId(this.hidden),
      restsOn: { elementIds: sorted(this.rests.elements), edgeIds: sorted(this.rests.edges), boundaryIds: sorted(this.rests.boundaries) },
      cutBySize,
      gaps: this.gaps,
      ...rest,
    };
  }

  private get fingerprint(): string {
    return this.memo.fingerprint ??= 'rg1:' + createHash('sha256').update(this.input.routes.routeFingerprintInput(this.input.p.graph), 'utf8').digest('hex');
  }

  private get hiddenEdgeFlowsInModel(): object[] {
    return (this.memo.slim ??= this.input.p.graph.flows
      .filter((f) => f.hiddenEdge !== null)
      .sort((a, b) => this.input.routes.cmp(a.id, b.id))
      .map((f) => ({ id: f.id, kind: f.hiddenEdge!.kind, tier: f.hiddenEdge!.tier, sourceId: f.sourceId, targetId: f.targetId })));
  }

  private readonly memo: { fingerprint?: string; slim?: object[] } = {};

  /** Serialize the answer. The bound was measured, so this never builds a string over the cap. */
  serialize(own: object): string {
    const text = JSON.stringify(this.result(own, this.cut));
    if (text.length > ANSWER_MAX) throw new Error('graph-tools: the answer passed its measured bound');
    return text;
  }
}

const tooLarge = (): Refusal => refusal('answer_too_large');

// ── reach ──

export function answerReach(input: AnswerInput, applied: ReachApplied, r: ReachComputed): string | Refusal {
  const a = new Assembly(input);
  const rb = input.routes.makeRouteBuilder(input.p);
  for (const o of r.origins) a.element(o, true);
  const reached = capped(r.reached, applied.limit);
  for (const x of reached.items) {
    a.element(x.elementId, true);
    a.element(x.from, true);
  }
  const byOutcome = { route: 0, beyond_max_hops: 0, no_route: 0 };
  for (const j of r.jewels) if (j.outcome in byOutcome) byOutcome[j.outcome as keyof typeof byOutcome]++;
  const listed = r.jewels.slice(0, input.routes.JEWELS_MAX);
  const items = listed.map((j) => {
    a.element(j.elementId, true);
    if (j.from !== null) a.element(j.from, true);
    // Written out, so the keys keep the contract's order: shortest is filled in below, before targetIsOrigin.
    return {
      elementId: j.elementId,
      outcome: j.outcome,
      from: j.from,
      hops: j.hops,
      hopsOverFlows: j.hopsOverFlows,
      basis: j.basis,
      shortest: null as Route | null,
      targetIsOrigin: j.targetIsOrigin,
    };
  });
  const own = {
    applied,
    resolved: { origins: r.origins.length },
    origins: r.origins,
    reached,
    jewels: { items, total: r.jewels.length, byOutcome },
  };
  if (!a.measureFixed(own)) return tooLarge();
  listed.forEach((j, i) => {
    if (j.outcome === 'route' && j.shortest) items[i].shortest = a.list(j.shortest, rb);
  });
  return a.serialize(own);
}

// ── routes ──

export function answerRoutes(input: AnswerInput, applied: RoutesApplied, computed: RoutesTargetComputed[]): string | Refusal {
  const a = new Assembly(input);
  const rb = input.routes.makeRouteBuilder(input.p);
  const perTarget = computed.map((t) => {
    a.element(t.targetId);
    return {
      targetId: t.targetId,
      outcome: t.outcome,
      targetIsOrigin: t.targetIsOrigin,
      shortestHops: t.shortestHops,
      reachableOverFlows: t.reachableOverFlows,
      routes: [] as Route[],
      bounds: { maxHops: applied.maxHops, shown: 0, total: t.total, ceilingHit: t.ceilingHit, cutBySize: false },
    };
  });
  const own = { applied, resolved: { origins: input.origins.length, targets: computed.length }, perTarget };
  if (!a.measureFixed(own)) return tooLarge();
  // Rank-major: every target's route 1, in target order, then every target's route 2, and so on.
  const depth = Math.max(0, ...computed.map((t) => t.routes.length));
  for (let r = 0; r < depth && !a.cut; r++) {
    computed.forEach((t, ti) => {
      if (r >= t.routes.length) return;
      const route = a.list(t.routes[r], rb);
      if (route) perTarget[ti].routes.push(route);
    });
  }
  perTarget.forEach((e, ti) => {
    e.bounds.shown = e.routes.length;
    e.bounds.cutBySize = e.routes.length < computed[ti].routes.length;
  });
  return a.serialize(own);
}

// ── chokePoints ──

export function answerChokePoints(input: AnswerInput, applied: ChokePointsApplied, computed: ChokeTargetComputed[]): string | Refusal {
  const a = new Assembly(input);
  const rb = input.routes.makeRouteBuilder(input.p);
  const max = input.routes.CHOKE_LIST_MAX;
  for (const o of input.origins) a.element(o, true);
  const list = (l: string[]) => {
    const c = capped(l, max);
    for (const id of c.items) a.element(id, true);
    return c;
  };
  const perTarget = computed.map((t) => {
    a.element(t.targetId, true);
    for (const d of t.directEdges) {
      a.element(d.fromId, true);
      for (const e of d.edgeIds) a.edge(e, true);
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
          a.element(b.elementId, true);
          return { elementId: b.elementId, witness: null as Route | null };
        }),
        total: t.bypassedTotal,
      },
      directEdges: t.directEdges.map((d) => ({ fromId: d.fromId, basis: d.basis, edgeIds: d.edgeIds, edgeCount: d.edgeCount })),
    };
  });
  const own = { applied, resolved: { origins: input.origins.length, targets: computed.length }, perTarget };
  if (!a.measureFixed(own)) return tooLarge();
  // Witnesses ranked by the bypassed component's position in its chain, across targets in target order.
  const depth = Math.max(0, ...computed.map((t) => t.bypassed.length));
  for (let pi = 0; pi < depth && !a.cut; pi++) {
    computed.forEach((t, ti) => {
      if (pi >= t.bypassed.length) return;
      perTarget[ti].bypassedByInferred.items[pi].witness = a.list(t.bypassed[pi].witness, rb);
    });
  }
  return a.serialize(own);
}
