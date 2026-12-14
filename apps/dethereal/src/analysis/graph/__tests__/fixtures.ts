/**
 * Graph answers for tests, over one small model: an external client reaches a gateway in the DMZ, the gateway an app
 * in the internal zone, the app a crown-jewel database; one inferred edge runs from the gateway straight to the
 * database. Every answer here passes the contract's client validation (a test holds them to it).
 */

import type { ChokePointsResult, EdgeRef, ElementRef, HiddenEdgeFlow, Hop, ReachResult, ResultCommon, Route, RoutesResult } from '../contract.js'

/** The contract's direction text, word for word. */
export const DIRECTION_TEXT =
  'Routes follow flows in their drawn direction, which is the direction data moves: a read drawn from a database to an application is not a route to the database. Hidden Edge flows run in attack direction, from foothold to reached end, so a route that uses one chains data movement and attacker movement. Forward from an origin toward an asset, and backward from an asset, answer what can influence it. Forward from an asset outward answers where its data can go.'

export const MODEL_ID = 'model-1'
export const FINGERPRINT = `rg1:${'ab'.repeat(32)}`

const element = (id: string, name: string, over: Partial<ElementRef> = {}): ElementRef => ({
  id, name, type: 'PROCESS', className: 'Web Server', crownJewel: false, boundaryId: null, boundaryName: null, flags: [], ...over,
})

export const ELEMENTS: Record<string, ElementRef> = {
  ext: element('ext', 'Internet client', { type: 'EXTERNAL_ENTITY', className: null }),
  gw: element('gw', 'API gateway', { boundaryId: 'dmz', boundaryName: 'DMZ' }),
  app: element('app', 'Orders service', { className: 'Application Server', boundaryId: 'internal', boundaryName: 'Internal' }),
  db: element('db', 'Orders database', { type: 'STORE', className: 'Relational Database', crownJewel: true, boundaryId: 'internal', boundaryName: 'Internal' }),
}

const BOUNDARIES = {
  dmz: { id: 'dmz', name: 'DMZ', parentBoundaryId: null, flags: [] },
  internal: { id: 'internal', name: 'Internal', parentBoundaryId: null, flags: [] },
} satisfies ResultCommon['boundaries']

export const HIDDEN_EDGE: HiddenEdgeFlow = {
  id: 'he1', name: 'Hidden edge: gateway credentials', sourceId: 'gw', targetId: 'db', kind: 'credential-reuse', tier: 'high',
  grantedPrivilege: 'read', proposedBy: 'hidden-edges', techniqueIds: ['T1078', 'T1021.001'], sourceExposureIds: ['x-1'],
}

/** Every edge of the model, each drawn from its source to its target. */
export const EDGES: Record<string, EdgeRef> = {
  f1: { id: 'f1', name: 'HTTPS requests', basis: 'flow', sourceId: 'ext', targetId: 'gw', sensitivities: [] },
  f2: { id: 'f2', name: 'Order API', basis: 'flow', sourceId: 'gw', targetId: 'app', sensitivities: [] },
  f3: { id: 'f3', name: 'SQL', basis: 'flow', sourceId: 'app', targetId: 'db', sensitivities: ['CONFIDENTIAL'] },
  he1: { id: 'he1', name: HIDDEN_EDGE.name, basis: 'inferred', sourceId: 'gw', targetId: 'db', sensitivities: [] },
}

/** The `edges` map of an answer listing exactly `ids`. */
export const edgesOf = (...ids: string[]): Record<string, EdgeRef> => Object.fromEntries(ids.map((id) => [id, structuredClone(EDGES[id]!)]))

const START: Hop = { elementId: 'ext', via: null, crossings: [] }
const TO_GW: Hop = { elementId: 'gw', via: { basis: 'flow', edgeIds: ['f1'], edgeCount: 1 }, crossings: [{ op: 'ENTER', boundaryId: 'dmz' }] }

/** ext → gw → db, its last hop over the inferred edge. */
export const INFERRED_ROUTE: Route = {
  basis: 'inferred', hopCount: 2, passesThroughStandIn: false,
  hops: [
    START,
    TO_GW,
    {
      elementId: 'db',
      via: { basis: 'inferred', edgeIds: ['he1'], edgeCount: 1 },
      crossings: [{ op: 'EXIT', boundaryId: 'dmz' }, { op: 'ENTER', boundaryId: 'internal' }],
    },
  ],
}

/** ext → gw → app → db over declared flows only. */
export const FLOWS_ROUTE: Route = {
  basis: 'flows', hopCount: 3, passesThroughStandIn: false,
  hops: [
    START,
    TO_GW,
    {
      elementId: 'app', via: { basis: 'flow', edgeIds: ['f2'], edgeCount: 1 },
      crossings: [{ op: 'EXIT', boundaryId: 'dmz' }, { op: 'ENTER', boundaryId: 'internal' }],
    },
    { elementId: 'db', via: { basis: 'flow', edgeIds: ['f3'], edgeCount: 1 }, crossings: [] },
  ],
}

const none = () => ({ items: [], total: 0 })

const noGaps = (): ResultCommon['gaps'] => ({
  noOrigins: false, noTargets: false,
  unconnected: none(), deadOrigins: none(), unclassified: none(), representedModels: none(), jewelsWithoutExposures: none(),
  externalsWithoutCrossing: none(), multiParent: none(),
  droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0,
})

const common = (): Omit<ResultCommon, 'applied' | 'resolved' | 'restsOn' | 'edges'> => ({
  contract: 1,
  moduleVersion: '0.1.0',
  modelId: MODEL_ID,
  fingerprint: FINGERPRINT,
  elements: structuredClone(ELEMENTS),
  boundaries: structuredClone(BOUNDARIES),
  direction: { traversal: 'data-direction', text: DIRECTION_TEXT },
  hiddenEdgeFlowsInModel: [{ id: 'he1', kind: HIDDEN_EDGE.kind, tier: HIDDEN_EDGE.tier, sourceId: 'gw', targetId: 'db' }],
  hiddenEdgeFlows: { he1: structuredClone(HIDDEN_EDGE) },
  cutBySize: false,
  gaps: noGaps(),
})

/** Forward reach from the external entities. */
export const reachAnswer = (): ReachResult => ({
  ...common(),
  edges: edgesOf('f1', 'he1'),
  applied: { origins: { kind: 'external' }, direction: 'forward', maxHops: null, limit: 50 },
  resolved: { origins: 1 },
  restsOn: { elementIds: ['ext', 'gw', 'app', 'db'], edgeIds: ['f1', 'he1'], boundaryIds: ['dmz', 'internal'] },
  origins: ['ext'],
  reached: {
    items: [
      { elementId: 'gw', from: 'ext', hops: 1, hopsOverFlows: 1, basis: 'flows' },
      { elementId: 'app', from: 'ext', hops: 2, hopsOverFlows: 2, basis: 'flows' },
      { elementId: 'db', from: 'ext', hops: 2, hopsOverFlows: 3, basis: 'flows' },
    ],
    total: 3,
  },
  jewels: {
    items: [{ elementId: 'db', outcome: 'route', from: 'ext', hops: 2, hopsOverFlows: 3, basis: 'flows', shortest: structuredClone(INFERRED_ROUTE), targetIsOrigin: false }],
    total: 1,
    byOutcome: { route: 1, beyond_max_hops: 0, no_route: 0 },
  },
})

/** Routes from the external entities to the crown jewels. */
export const routesAnswer = (): RoutesResult => ({
  ...common(),
  edges: edgesOf('f1', 'he1', 'f2', 'f3'),
  applied: { origins: { kind: 'external' }, targets: { kind: 'jewels' }, maxHops: 6, k: 5 },
  resolved: { origins: 1, targets: 1 },
  restsOn: { elementIds: ['ext', 'gw', 'app', 'db'], edgeIds: ['f1', 'he1', 'f2', 'f3'], boundaryIds: ['dmz', 'internal'] },
  perTarget: [{
    targetId: 'db', outcome: 'route', targetIsOrigin: false, shortestHops: 2, reachableOverFlows: true,
    routes: [structuredClone(INFERRED_ROUTE), structuredClone(FLOWS_ROUTE)],
    bounds: { maxHops: 6, shown: 2, total: 2, ceilingHit: false, cutBySize: false },
  }],
})

/** Choke points from the external entities to the crown jewels: the gateway; the app only over declared flows. */
export const chokePointsAnswer = (): ChokePointsResult => ({
  ...common(),
  edges: edgesOf('f1', 'he1'),
  applied: { origins: { kind: 'external' }, targets: { kind: 'jewels' }, maxHops: null },
  resolved: { origins: 1, targets: 1 },
  restsOn: { elementIds: ['ext', 'db', 'gw'], edgeIds: ['f1', 'he1'], boundaryIds: ['dmz', 'internal'] },
  perTarget: [{
    targetId: 'db', outcome: 'route', targetIsOrigin: false, chokePoints: { items: ['gw'], total: 1 }, outcomeOverFlows: 'route',
    overFlowsOnly: { items: ['gw', 'app'], total: 2 },
    bypassedByInferred: { items: [{ elementId: 'app', witness: structuredClone(INFERRED_ROUTE) }], total: 1 },
    directEdges: [],
  }],
})

/** Every fixture answer, by query. */
export const FIXTURES = [
  ['reach', reachAnswer],
  ['routes', routesAnswer],
  ['chokePoints', chokePointsAnswer],
] as const
