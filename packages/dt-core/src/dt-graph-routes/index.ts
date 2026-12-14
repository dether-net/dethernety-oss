/**
 * `@dethernety/dt-core/graph-routes`: the pure graph-routes engine behind the dethernety-graph-tools module and the
 * threat report's Reachability view — reach, k shortest routes and choke points over one model's structure — with
 * the `rg1` fingerprint input and the contract's client validation.
 *
 * No I/O, no Apollo, no crypto: it runs unchanged in the browser and in Node.
 */
export * from './types.js'
export {
  cmp,
  cmpSeq,
  createBudget,
  crossingsBetween,
  hopBetween,
  isStandIn,
  makeBoundaryStacks,
  neighbours,
  orderHopEdges,
  project,
  UNLIMITED,
} from './graph.js'
export type { BudgetOptions, EdgeInfo, EdgeSet, HopEdges, Projection } from './graph.js'
export { DEFAULT_COUNT_CEILINGS, SIGMA, bfs, cmpRoute, countRoutes, dominatorChain, dominatorTree, kShortestRoutes, pathTo } from './search.js'
export type { BfsOptions, BfsTree, CountCeilings, DominatorTree } from './search.js'
export {
  EXTERNAL_ENTITY_TYPE,
  ORIGIN_CAP,
  TARGET_CAP,
  chokePointsForTarget,
  cmpJewel,
  deadOrigins,
  jewelsWithoutExposures,
  makeRouteBuilder,
  notComputedChokeTarget,
  notComputedRoutesTarget,
  prepareChokePoints,
  prepareRoutes,
  reach,
  resolveSpec,
  routesForTarget,
  structuralGaps,
} from './queries.js'
export type {
  ChokeShared,
  ChokeTargetComputed,
  ReachComputed,
  ReachJewel,
  Resolution,
  RouteBuilder,
  RoutesShared,
  RoutesTargetComputed,
  StructuralGaps,
} from './queries.js'
export { FINGERPRINT_PREFIX, routeFingerprintInput, routeFingerprintLines } from './fingerprint.js'
export {
  CHOKE_LIST_MAX,
  CONTRACT,
  DEFAULTS,
  DIRECTION_TEXT,
  FACT_PATTERN,
  GAP_ITEMS_MAX,
  ID_PATTERN,
  JEWELS_MAX,
  LISTED_EDGES_MAX,
  NAME_MAX,
  REFUSAL_DETAILS,
  TECHNIQUE_ID_PATTERN,
  validateAnswer,
} from './validate.js'
export type { QueryName, Validated } from './validate.js'
