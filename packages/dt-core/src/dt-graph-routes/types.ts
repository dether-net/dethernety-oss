/**
 * Types of the graph-routes engine and of the dethernety-graph-tools query contract (contract 1).
 *
 * Two layers live here:
 * - the engine's input, `RouteGraph`: what a model read hands over (see `./graph-read`), already scoped to one model
 *   and made safe; and the engine's own results, which carry full node and edge lists;
 * - the wire types of the query contract (`docs/architecture/dethernety-graph-tools/query-contract.md`), which the
 *   module assembles from the engine's results and every client validates.
 *
 * No I/O, no Apollo: this file is pure types, and the subpath it belongs to runs unchanged in the browser and in Node.
 */

// ── The engine's input ──────────────────────────────────────────────────────────────────────────────

/** A data sensitivity, in this fixed order. `UNCLASSIFIED` stands for handled Data whose level is null or unknown. */
export type Sensitivity = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED' | 'UNCLASSIFIED'

/** The order sensitivities are listed in. */
export const SENSITIVITY_ORDER: readonly Sensitivity[] = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED', 'UNCLASSIFIED']

/** What a flow of a Hidden Edge class records about itself. Every value may be null or empty. */
export interface HiddenEdgeFacts {
  kind: string | null
  tier: string | null
  grantedPrivilege: string | null
  proposedBy: string | null
  techniqueIds: string[]
  sourceExposureIds: string[]
}

export interface RouteGraphComponent {
  id: string
  name: string
  /** The DFD type, lower-cased (`external_entity`, `process`, …), or null. */
  type: string | null
  classId: string | null
  className: string | null
  crownJewel: boolean
  /** The min-id parent boundary in this model, or null. */
  boundaryId: string | null
  representedModelId: string | null
  /** True when any of the component's parent boundaries is, or sits under, a stand-in boundary. */
  underStandIn: boolean
}

export interface RouteGraphBoundary {
  id: string
  name: string
  /** The min-id parent at the shallowest level of the nesting walk; null for a root. */
  parentBoundaryId: string | null
  representedModelId: string | null
}

export interface RouteGraphFlow {
  id: string
  name: string
  sourceId: string
  targetId: string
  /** Distinct, in `SENSITIVITY_ORDER`. Empty means the flow handles no Data. */
  sensitivities: Sensitivity[]
  /** Non-null exactly when the flow is a flow of a Hidden Edge class. */
  hiddenEdge: HiddenEdgeFacts | null
}

/** What the read left out, counted; part of the fingerprint. */
export interface ReadGaps {
  droppedFlows: number
  droppedElements: number
  boundaryDepthCut: number
  /** Components and boundaries with several parents in this model, sorted by id. */
  multiParent: string[]
}

/**
 * One model's structure, as the engine reads it. Every flow has exactly one source and one target, both components
 * of `components`, and different from each other; the read drops and counts anything else.
 */
export interface RouteGraph {
  components: RouteGraphComponent[]
  boundaries: RouteGraphBoundary[]
  flows: RouteGraphFlow[]
  readGaps: ReadGaps
}

// ── Budget ───────────────────────────────────────────────────────────────────────────────────────

/** Thrown by a `Budget` when it runs out. Caught only by `instanceof`; any other error is a fault. */
export class BudgetExceeded extends Error {
  constructor() {
    super('graph computation budget exceeded')
    this.name = 'BudgetExceeded'
  }
}

/** A step budget, optionally with a deadline. `step()` counts work; every 1024 steps it calls `check()`. */
export interface Budget {
  step(n?: number): void
  check(): void
}

// ── Wire types (contract 1) ─────────────────────────────────────────────────────────────────────

export type OriginSpec =
  | { kind: 'external' }
  | { kind: 'entry' }
  | { kind: 'jewels' }
  | { kind: 'nodes'; ids: string[] }

export type TargetSpec = { kind: 'jewels' } | { kind: 'external' } | { kind: 'nodes'; ids: string[] }

export type Direction = 'forward' | 'backward'

export interface ReachArgs {
  contract: 1
  origins: OriginSpec
  direction?: Direction
  maxHops?: number | null
  limit?: number
}

export interface RoutesArgs {
  contract: 1
  origins: OriginSpec
  targets: TargetSpec
  k?: number
  maxHops?: number
}

export interface ChokePointsArgs {
  contract: 1
  origins: OriginSpec
  targets: TargetSpec
}

export type Outcome = 'route' | 'beyond_max_hops' | 'no_route' | 'not_computed'

export type HopBasis = 'flow' | 'inferred'
export type RouteBasis = 'flows' | 'inferred'

export interface Capped<T> {
  items: T[]
  total: number
}

export type ElementFlag = 'unclassified' | 'representedModel' | 'jewelWithoutExposures' | 'deadOrigin'

export interface ElementRef {
  id: string
  name: string
  type: string | null
  className: string | null
  crownJewel: boolean
  boundaryId: string | null
  boundaryName: string | null
  flags: ElementFlag[]
}

export interface BoundaryRef {
  id: string
  name: string
  parentBoundaryId: string | null
  flags: 'representedModel'[]
}

export interface EdgeRef {
  id: string
  name: string
  basis: HopBasis
  sourceId: string
  targetId: string
  sensitivities: Sensitivity[]
}

export interface HiddenEdgeFlow extends HiddenEdgeFacts {
  id: string
  name: string
  sourceId: string
  targetId: string
}

export interface HiddenEdgeFlowSlim {
  id: string
  kind: string | null
  tier: string | null
  sourceId: string
  targetId: string
}

export interface Crossing {
  op: 'EXIT' | 'ENTER'
  boundaryId: string
}

export interface Hop {
  elementId: string
  via: null | { basis: HopBasis; edgeIds: string[]; edgeCount: number }
  crossings: Crossing[]
}

export interface Route {
  basis: RouteBasis
  hopCount: number
  hops: Hop[]
  passesThroughStandIn: boolean
}

export interface Gaps {
  noOrigins: boolean
  noTargets: boolean
  unconnected: Capped<string>
  deadOrigins: Capped<string>
  unclassified: Capped<string>
  representedModels: Capped<string>
  jewelsWithoutExposures: Capped<string>
  externalsWithoutCrossing: Capped<string>
  multiParent: Capped<string>
  droppedFlows: number
  droppedElements: number
  boundaryDepthCut: number
}

export interface DirectionNote {
  traversal: 'data-direction'
  text: string
}

export interface Applied {
  origins: OriginSpec
  targets?: TargetSpec
  direction?: Direction
  maxHops: number | null
  k?: number
  limit?: number
}

export interface ResultCommon {
  contract: 1
  moduleVersion: string
  modelId: string
  fingerprint: string
  elements: Record<string, ElementRef>
  boundaries: Record<string, BoundaryRef>
  edges: Record<string, EdgeRef>
  applied: Applied
  resolved: { origins: number; targets?: number }
  direction: DirectionNote
  hiddenEdgeFlowsInModel: HiddenEdgeFlowSlim[]
  hiddenEdgeFlows: Record<string, HiddenEdgeFlow>
  restsOn: { elementIds: string[]; edgeIds: string[]; boundaryIds: string[] }
  cutBySize: boolean
  gaps: Gaps
}

export interface ReachedItem {
  elementId: string
  from: string
  hops: number
  hopsOverFlows: number | null
  basis: RouteBasis
}

export interface JewelItem {
  elementId: string
  outcome: Outcome
  from: string | null
  hops: number | null
  hopsOverFlows: number | null
  basis: RouteBasis | null
  shortest: Route | null
  targetIsOrigin: boolean
}

export interface ReachResult extends ResultCommon {
  origins: string[]
  reached: Capped<ReachedItem>
  jewels: Capped<JewelItem> & { byOutcome: { route: number; beyond_max_hops: number; no_route: number } }
}

export interface RoutesTarget {
  targetId: string
  outcome: Outcome
  targetIsOrigin: boolean
  shortestHops: number | null
  reachableOverFlows: boolean
  routes: Route[]
  bounds: { maxHops: number; shown: number; total: number | null; ceilingHit: boolean; cutBySize: boolean }
}

export interface RoutesResult extends ResultCommon {
  perTarget: RoutesTarget[]
}

export interface DirectEdge {
  fromId: string
  basis: HopBasis
  edgeIds: string[]
  edgeCount: number
}

export interface ChokePointsTarget {
  targetId: string
  outcome: Outcome
  targetIsOrigin: boolean
  chokePoints: Capped<string>
  outcomeOverFlows: Outcome
  overFlowsOnly: Capped<string> | null
  bypassedByInferred: Capped<{ elementId: string; witness: Route | null }>
  directEdges: DirectEdge[]
}

export interface ChokePointsResult extends ResultCommon {
  perTarget: ChokePointsTarget[]
}

export type RefusalCode =
  | 'model_not_found'
  | 'bad_argument'
  | 'unknown_element'
  | 'model_too_large'
  | 'busy'
  | 'deadline'
  | 'answer_too_large'
  | 'bad_answer'

export interface Refusal {
  contract: 1
  moduleVersion: string
  refusal: { code: RefusalCode; detail?: string; ids?: string[] }
}

export type GraphToolsOutcome<T> =
  | { status: 'ok'; result: T }
  | { status: 'module_not_loaded' }
  | { status: 'incompatible'; contract: number | null; moduleVersion: string | null }
  | { status: 'refused'; code: RefusalCode; detail?: string; ids?: string[] }
