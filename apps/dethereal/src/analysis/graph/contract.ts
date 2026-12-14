/**
 * The graph-tools query contract, contract 1: the argument, result and outcome types, transcribed word for word from
 * the `ts` blocks of `oss/docs/architecture/dethernety-graph-tools/query-contract.md` (blob
 * 979284de33fe0cf9a2e508bb95d1b8225a7f4438). A test holds every declaration here equal to that document, both ways,
 * so neither can change without the other. Only `export` is added.
 */

export interface ReachArgs {
  contract: 1
  origins: OriginSpec
  direction?: 'forward' | 'backward'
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

export type OriginSpec =
  | { kind: 'external' }                 // every external entity
  | { kind: 'entry' }                    // forward reach only: external entities + the components they reach by ONE DECLARED flow
  | { kind: 'jewels' }                   // every crown jewel (disclosure / exfiltration questions)
  | { kind: 'nodes'; ids: string[] }     // 1..50 components

export type TargetSpec =
  | { kind: 'jewels' }
  | { kind: 'external' }
  | { kind: 'nodes'; ids: string[] }     // 1..50

export interface ResultCommon {
  contract: 1
  moduleVersion: string
  modelId: string
  fingerprint: string                      // the rg1 fingerprint
  elements: Record<string, ElementRef>     // every COMPONENT the result mentions, once; everything else refers by id
  boundaries: Record<string, BoundaryRef>  // every BOUNDARY the result mentions (crossings, restsOn.boundaryIds, gaps), once
  edges: Record<string, EdgeRef>           // exactly the edges the answer lists (hops, directEdges), once
  applied: {
    origins: OriginSpec
    targets?: TargetSpec
    direction?: 'forward' | 'backward'
    maxHops: number | null
    k?: number
    limit?: number
  }
  resolved: { origins: number; targets?: number }
  direction: DirectionNote
  hiddenEdgeFlowsInModel: { id: string; kind: string | null; tier: string | null; sourceId: string; targetId: string }[]
                                           // every kept flow of a Hidden Edge class in the model, used or not; at most 2000; endpoints need not be in elements
  hiddenEdgeFlows: Record<string, HiddenEdgeFlow>   // full facts of every Hidden Edge flow listed in edges
  restsOn: { elementIds: string[]; edgeIds: string[]; boundaryIds: string[] }   // supports EXISTENCE claims only
  cutBySize: boolean                       // true exactly when the answer size cut a route from the answer
  gaps: Gaps
}

export interface ElementRef {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  type: string | null
  className: string | null
  crownJewel: boolean
  boundaryId: string | null                // the min-id parent in this model
  boundaryName: string | null
  flags: ('unclassified' | 'representedModel' | 'jewelWithoutExposures' | 'deadOrigin')[]
}

export interface BoundaryRef {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  parentBoundaryId: string | null          // the min-id parent one level up, over kept boundaries; null at the top level
  flags: ('representedModel')[]
}

export interface EdgeRef {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  basis: 'flow' | 'inferred'               // 'inferred' for a Hidden Edge flow
  sourceId: string
  targetId: string
  sensitivities: Sensitivity[]
}

export type Sensitivity = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED' | 'UNCLASSIFIED'

export interface HiddenEdgeFlow {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  sourceId: string
  targetId: string
  kind: string | null                      // matches ^[a-z0-9-]{1,32}$, or null
  tier: string | null                      // confidence, never impact; same pattern, or null
  grantedPrivilege: string | null          // same pattern, or null
  proposedBy: string | null                // same pattern, or null
  techniqueIds: string[]                   // at most 10
  sourceExposureIds: string[]              // at most 50
}

export interface Gaps {
  noOrigins: boolean                       // the origins spec resolved to nothing
  noTargets: boolean                       // the targets spec resolved to nothing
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

export interface Capped<T> { items: T[]; total: number }   // items capped per list (see Caps and defaults); total counts every member

export interface Hop {
  elementId: string
  via: null | {                            // null on hops[0]
    basis: 'flow' | 'inferred'             // 'flow' if any declared flow covers this hop, over every parallel edge
    edgeIds: string[]                      // min(3, edgeCount) ids into `edges`, in the fixed order below
    edgeCount: number                      // every parallel edge for this hop
  }
  crossings: { op: 'EXIT' | 'ENTER'; boundaryId: string }[]   // crossed on the way into this hop; names live in `boundaries`
}

export interface Route {
  basis: 'flows' | 'inferred'              // 'inferred' iff at least one hop's basis is 'inferred'
  hopCount: number
  hops: Hop[]
  passesThroughStandIn: boolean
}

export type Outcome = 'route' | 'beyond_max_hops' | 'no_route' | 'not_computed'

export interface ReachResult extends ResultCommon {
  origins: string[]
  reached: Capped<{
    elementId: string
    from: string                           // the origin of the shortest route
    hops: number
    hopsOverFlows: number | null
    basis: 'flows' | 'inferred'            // hopsOverFlows === null ? 'inferred' : 'flows'
  }>                                       // ordered by (hops, id); capped by `limit`; the origins are not listed here
  jewels: Capped<{
    elementId: string
    outcome: Outcome
    from: string | null
    hops: number | null
    hopsOverFlows: number | null
    basis: 'flows' | 'inferred' | null
    shortest: Route | null                 // null on beyond_max_hops and no_route; null on route exactly when cut by size
    targetIsOrigin: boolean
  }> & {
    byOutcome: { route: number; beyond_max_hops: number; no_route: number }   // counts over all jewels
  }                                        // at most 50 items; forward reach only
}

export interface RoutesResult extends ResultCommon {
  perTarget: {
    targetId: string
    outcome: Outcome
    targetIsOrigin: boolean
    shortestHops: number | null            // the exact distance, present also for beyond_max_hops
    reachableOverFlows: boolean            // false ⇒ every route to this target needs a Hidden Edge flow
    routes: Route[]                        // the k shortest, ordered by (hopCount, node-id sequence); fewer when cut by size
    bounds: {
      maxHops: number
      shown: number                        // the routes listed
      total: number | null                 // null ⇔ ceilingHit: "N of M or more"
      ceilingHit: boolean
      cutBySize: boolean                   // the answer size cut at least one of this target's routes
    }
  }[]
}

export interface ChokePointsResult extends ResultCommon {
  perTarget: {
    targetId: string
    outcome: Outcome
    targetIsOrigin: boolean
    chokePoints: Capped<string>            // over all edges, in chain order from the origins; at most 200 items
    outcomeOverFlows: Outcome
    overFlowsOnly: Capped<string> | null   // over declared flows only, in chain order; at most 200 items; null when the target has no flows-only route
    bypassedByInferred: Capped<{ elementId: string; witness: Route | null }>   // in overFlowsOnly but not chokePoints, in chain order; at most 200 items; witness null = cut by size
    directEdges: { fromId: string; basis: 'flow' | 'inferred'; edgeIds: string[]; edgeCount: number }[]   // one entry per origin with an edge straight into the target, ordered by fromId
  }[]
}

export interface DirectionNote {
  traversal: 'data-direction'
  text: string   // fixed text
}

export type GraphToolsOutcome<T> =
  | { status: 'ok'; result: T }
  | { status: 'module_not_loaded' }
  | { status: 'incompatible'; contract: number | null; moduleVersion: string | null }
  | { status: 'refused'; code: RefusalCode; detail?: string; ids?: string[] }

export type RefusalCode =
  | 'model_not_found'
  | 'bad_argument'
  | 'unknown_element'
  | 'model_too_large'
  | 'busy'
  | 'deadline'
  | 'answer_too_large'
  | 'bad_answer'
