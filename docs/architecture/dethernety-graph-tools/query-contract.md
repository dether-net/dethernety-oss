# Graph Tools — Query Contract

The `dethernety-graph-tools` module answers three graph questions about one threat model: **`reach`** (which components can be reached from a set of origins, forward or backward), **`routes`** (the k shortest routes from origins to targets) and **`chokePoints`** (the components every route to a target must pass). Each is a read-only GraphQL query field that returns a JSON-encoded answer, or an in-band refusal. The dt-core class `DtGraphTools` is the one way to call them from TypeScript; it turns every answer into a typed outcome. The same engine powers the threat report's [Reachability view](../dethernety-threat-report/frontend.md#the-surfaces).

This document is the contract a client codes against. **This contract is frozen ahead of the module's first release; the implementation is built against it.** It is **contract 1**.

**What this document covers:** the four fields and their frozen signatures; the arguments and their rules; what every answer carries and the per-query results; the outcomes and what each query's result rests on; the caps and defaults; the direction note; the `rg1` fingerprint; refusals and errors; the `DtGraphTools` class and the validation a client must apply; and the rules every consumer keeps.

The calls are authenticated by the platform as any query is, and the module adds no authorization of its own: the platform's JWT guard and per-session database scoping own access. Every call is read-only.

---

## The fields

```graphql
extend type Query {
  graphReach(modelId: ID!, args: String!): String
  graphRoutes(modelId: ID!, args: String!): String
  graphChokePoints(modelId: ID!, args: String!): String
  graphToolsInfo: String
}
```

| Field | Returns |
|---|---|
| `graphReach` | A [`ReachResult`](#reach), or a refusal |
| `graphRoutes` | A [`RoutesResult`](#routes), or a refusal |
| `graphChokePoints` | A [`ChokePointsResult`](#chokepoints), or a refusal |
| `graphToolsInfo` | `{ "contract": 1, "moduleVersion": "…" }`. It touches no database. |

| Argument | Meaning |
|---|---|
| `modelId` | The id of the model to query: a string of 1 to 128 characters. Anything else, or a value that names no model, is refused as `model_not_found`. It is passed only here, never inside `args`. |
| `args` | A JSON string. See [The arguments](#the-arguments). |

The return is a `String`: the JSON-encoded answer. A client requests the field as a scalar and parses it.

**The signatures are frozen for the module's lifetime.** Evolution happens inside the JSON, under exact keys and the request-side `contract`. The argument and result types live in dt-core.

**One field per GraphQL operation.** A client sends each field in its own operation, so one field's failure cannot fail another. `DtGraphTools` does so.

---

## The arguments

### `args`

`args` is a JSON object with **exact keys**. The module applies these rules before anything else:

| Rule | Detail |
|---|---|
| Size | At most 128 KiB, checked before the string is parsed |
| Parsing | Every parse error is caught and refused as `bad_argument` with the fixed `detail` `args` |
| Keys | Exact keys, own keys only: a key the query does not read refuses the call |
| Integers | Integers only, within their range (see [Caps and defaults](#caps-and-defaults)). The minimum for `k`, `maxHops` and `limit` is 1 |
| Ids | Every id matches `^[A-Za-z0-9_-]{1,128}$`; ids are de-duplicated |
| `contract` | Required, and must be `1` |
| `modelId` | Not allowed in the JSON. It is the GraphQL argument only |

A value that breaks a rule is refused as `bad_argument`, with a `detail` that names the key, never the value (see [Refusals](#refusals)).

### Per query

```ts
interface ReachArgs {
  contract: 1
  origins: OriginSpec
  direction?: 'forward' | 'backward'
  maxHops?: number | null
  limit?: number
}

interface RoutesArgs {
  contract: 1
  origins: OriginSpec
  targets: TargetSpec
  k?: number
  maxHops?: number
}

interface ChokePointsArgs {
  contract: 1
  origins: OriginSpec
  targets: TargetSpec
}
```

| Key | Queries | Default | Meaning |
|---|---|---|---|
| `contract` | all | — | The contract version the client codes against: `1` |
| `origins` | all | — | Where the traversal starts. See [Origins and targets](#origins-and-targets) |
| `targets` | `routes`, `chokePoints` | — | Where routes end |
| `direction` | `reach` | `forward` | `forward` follows flows from the origins; `backward` follows them into the origins. See [Direction](#direction) |
| `maxHops` | `reach`, `routes` | `null` (reach), `6` (routes) | The hop bound, 1 to 10; `reach` also accepts `null`. See [`maxHops`](#maxhops) |
| `limit` | `reach` | `50` | How many `reached` items the answer lists, 1 to 200 |
| `k` | `routes` | `5` | How many shortest routes per target, 1 to 25 |

### Origins and targets

```ts
type OriginSpec =
  | { kind: 'external' }                 // every external entity
  | { kind: 'entry' }                    // forward reach only: external entities + the components they reach by ONE DECLARED flow
  | { kind: 'jewels' }                   // every crown jewel (disclosure / exfiltration questions)
  | { kind: 'nodes'; ids: string[] }     // 1..50 components

type TargetSpec =
  | { kind: 'jewels' }
  | { kind: 'external' }
  | { kind: 'nodes'; ids: string[] }     // 1..50
```

**Resolution.** Every spec resolves to component ids of the model.

- **Caps.** A resolved set over its cap is refused as `bad_argument`: origins 50; targets 10 for `routes` and 50 for `chokePoints`.
- **Membership.** A `nodes` id is checked against this model's components only, never looked up globally. An id that is not a component of the model is refused as `unknown_element`.
- **An empty set is not refused.** A spec that resolves to zero ids (a model with no external entities, or no crown jewels) gives a result whose `resolved` count is 0 and whose `gaps` carry `noOrigins` or `noTargets`. An empty answer is never left to read as "nothing reachable".

### `entry` is for forward `reach` only

`entry` resolves to the external entities and the components they reach by one **declared** flow.

- **Only forward `reach` accepts it.** For `routes` and `chokePoints` it would make the gateway an origin: the gateway's perimeter hop would leave the routes, and the gateway could never be named as a choke point. Elsewhere, and with `direction: 'backward'`, it is refused as `bad_argument` (`origins`).
- **Declared flows only.** A flow of a Hidden Edge class never makes a component an entry, so an inferred edge cannot launder a `flows` basis.

### Several origins

Several origins act as **one virtual source** that feeds every origin. Hop counts do not include the virtual source.

- **Routes are minimal:** no route has an origin inside it.
- **Choke points are for the union of the origins.** A component that is a choke point for one origin but not for another does not appear. For per-origin answers, call once per origin.
- **An origin can be a choke point** when the other origins funnel through it. It is reported only when at least one other origin reaches the target, checked in the same edge set as the list it would appear in: all edges for `chokePoints`, declared flows only for `overFlowsOnly`. "Reaches" is taken in the graph with the origins' in-edges kept. With one origin, the origin is never reported.

### A target that is also an origin

- Its `outcome` is `route`, with `targetIsOrigin: true`.
- It has one 0-hop route.
- It has no choke points: in `chokePoints`, its `chokePoints`, `overFlowsOnly` and `bypassedByInferred` are empty `Capped` lists, its `directEdges` is `[]`, and its `outcomeOverFlows` is `route`.
- No other routes are enumerated into it.

### `maxHops`

| Query | Default | Maximum | Meaning |
|---|---|---|---|
| `routes` | 6 | 10 | Routes longer than this are not listed; a target whose shortest route is longer is `beyond_max_hops`. At least 1 |
| `reach` | `null` (unbounded) | 10 | A number, at least 1, limits the radius |
| `chokePoints` | — | — | Never bounded, and not an argument. Bounded vertex cuts are NP-hard and would hide long routes. `applied.maxHops` is `null` |

---

## The answer

### What every result carries

```ts
interface ResultCommon {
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
```

| Field | Meaning |
|---|---|
| `contract`, `moduleVersion` | The contract version (`1`) and the module's version. A client checks `contract` before it reads anything else |
| `modelId` | The model queried |
| `fingerprint` | The structural fingerprint the answer was computed at. See [The fingerprint](#the-fingerprint) |
| `elements`, `boundaries` | Every component and every boundary the result mentions, once each. The rest of the answer refers to them by id |
| `edges` | Exactly the edges the answer lists, once each, no more. Hops and `directEdges` refer to them by id. See [Edges](#edges) |
| `applied` | The arguments as applied, defaults filled in. See [Keys per query](#keys-per-query) |
| `resolved` | How many ids each spec resolved to |
| `direction` | The fixed [direction note](#direction) |
| `hiddenEdgeFlowsInModel` | Every flow of a Hidden Edge class the read kept in the model, whether a listed route uses it or not: its id, kind, tier and endpoints. Its endpoint ids need not resolve in `elements` |
| `hiddenEdgeFlows` | The full facts of every Hidden Edge flow listed in `edges`, keyed by flow id. See [Hidden Edge flows](#hidden-edge-flows) |
| `restsOn` | The ids the result's existence claims rest on. See [What each result rests on](#what-each-result-rests-on) |
| `cutBySize` | `true` exactly when the answer size cut at least one route (a route, a witness or a jewel's `shortest`) from the answer. See [Answer size](#answer-size) |
| `gaps` | What the model leaves out that the result can see. See [Gaps](#gaps) |

### Keys per query

The optional keys of `applied` and `resolved` are present only for the queries that have them. A key outside its query is **absent, never `null`**.

| Key | Present for |
|---|---|
| `applied.direction`, `applied.limit` | `reach` only |
| `applied.targets`, `resolved.targets` | `routes` and `chokePoints` only |
| `applied.k` | `routes` only |
| `applied.maxHops` | Always; `null` for `chokePoints` and for unbounded `reach` |

### Element and boundary references

```ts
interface ElementRef {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  type: string | null
  className: string | null
  crownJewel: boolean
  boundaryId: string | null                // the min-id parent in this model
  boundaryName: string | null
  flags: ('unclassified' | 'representedModel' | 'jewelWithoutExposures' | 'deadOrigin')[]
}

interface BoundaryRef {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  parentBoundaryId: string | null          // the min-id parent one level up, over kept boundaries; null at the top level
  flags: ('representedModel')[]
}
```

The flags carry the full membership of the gap lists of the same name, which are capped (see [Gaps](#gaps)).

`boundaryId` and `parentBoundaryId` are single values even when the model holds several parents: the read keeps one by a fixed rule and counts the element in `gaps.multiParent` (see [The model read](#the-model-read)).

### Edges

```ts
interface EdgeRef {
  id: string
  name: string                             // cut to 256 UTF-16 code units
  basis: 'flow' | 'inferred'               // 'inferred' for a Hidden Edge flow
  sourceId: string
  targetId: string
  sensitivities: Sensitivity[]
}

type Sensitivity = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED' | 'UNCLASSIFIED'
```

- **`edges` holds exactly the edges the answer lists,** no more: the `edgeIds` of every listed hop and every `directEdges` entry. A parallel edge a hop counts but does not list is not in `edges`.
- **`sensitivities`** are the levels of the Data the flow handles: distinct, in the order of `Sensitivity` above.
  - `UNCLASSIFIED` stands for any handled Data whose level is `null` or outside the platform's levels, so an unknown level is never dropped next to a known one.
  - An empty list means the flow handles no Data. That is unknown, not "nothing sensitive".

### Hidden Edge flows

```ts
interface HiddenEdgeFlow {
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
```

A Hidden Edge flow is **a flow of a Hidden Edge class**, as the [hidden-edges analysis contract](../dethernety-hidden-edges/analysis-contract.md#what-a-hidden-edge-is-in-the-graph) defines it: either accepted by a reviewer or drawn by a person. The platform cannot tell which. It runs in attack direction, foothold → reached end, and its `tier` is confidence, never impact. Its facts may all be `null`.

- **A flow with several classes** is a Hidden Edge flow if **any** of its classes is a Hidden Edge class. The rule is conservative: such a flow cannot launder a `flows` basis or an `entry`. Its facts come from the min-id Hidden Edge class; two class tuples with that id are told apart by the whole tuple (code-unit order of its canonical JSON).
- **The facts are made safe at the read:** a closed fact that fails its pattern is `null`, and the id lists keep only well-formed ids, up to their caps (see [The model read](#the-model-read)).

Every answer carries Hidden Edge flows at two depths:

- **`hiddenEdgeFlowsInModel`** is the complete, slim list: every Hidden Edge flow the read kept in the model, with its id, kind, tier and endpoints. A flow the read dropped is counted in `gaps.droppedFlows` (or in `gaps.droppedElements`, for a malformed id), not listed. A dedicated read caps the list at 2000 flows; over that, the call is refused as `model_too_large` (`hiddenEdgeFlows`).
- **`hiddenEdgeFlows`** holds the full facts above for exactly the Hidden Edge flows listed in `edges`: every inferred entry of `edges` has one, with the same endpoints, and there is no other.

The full facts carry up to 60 ids per flow, so at the flows read cap a complete list of them could pass 1 MiB on its own. The slim list keeps every id, with kind, source and target. Its size is bounded in [Answer size](#answer-size).

### Gaps

```ts
interface Gaps {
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

interface Capped<T> { items: T[]; total: number }   // items capped per list (see Caps and defaults); total counts every member
```

Every `Capped` list in `gaps` lists at most 20 items. Where a per-element flag of the same name exists, it carries the full membership.

| Gap | Meaning |
|---|---|
| `noOrigins`, `noTargets` | The spec resolved to nothing (no external entities, no crown jewels…) |
| `unconnected` | Components with no edge at all, over all edges |
| `deadOrigins` | Origins with no outgoing edge (no incoming edge, for backward reach) |
| `unclassified` | Components with no class and no represented model |
| `representedModels` | Components and boundaries standing in for another model. Their inside is not traversed. Each id resolves in `elements` or `boundaries` |
| `jewelsWithoutExposures` | Crown jewels with zero exposures of any lifecycle: under-analysed, not safe |
| `externalsWithoutCrossing` | External entities in the same boundary as a component they flow to: crossings there are not modelled |
| `multiParent` | Components and boundaries with several parents in this model. Each keeps its min-id parent (see [The model read](#the-model-read)), so the crossings to its other parents are not modelled. Each id resolves in `elements` or `boundaries` |
| `droppedFlows` | Flows the read dropped because they do not have exactly one source and exactly one target, both components of the model and different from each other: a dangling, out-of-model or several endpoints, or a self-loop |
| `droppedElements` | Components, boundaries and flows the read dropped because their id fails `^[A-Za-z0-9_-]{1,128}$` |
| `boundaryDepthCut` | The boundaries one level past the read's nesting bound (50): the walk stops there, so they and everything under them are not read. Non-zero means the model nests deeper than the bound; deeper levels are not counted |

**Outside the fingerprint.** `gaps.jewelsWithoutExposures` and `gaps.deadOrigins` depend on exposures and on the query; the `jewelWithoutExposures` flag depends on exposures. All three are outside the fingerprint.

### Routes and hops

```ts
interface Hop {
  elementId: string
  via: null | {                            // null on hops[0]
    basis: 'flow' | 'inferred'             // 'flow' if any declared flow covers this hop, over every parallel edge
    edgeIds: string[]                      // min(3, edgeCount) ids into `edges`, in the fixed order below
    edgeCount: number                      // every parallel edge for this hop
  }
  crossings: { op: 'EXIT' | 'ENTER'; boundaryId: string }[]   // crossed on the way into this hop; names live in `boundaries`
}

interface Route {
  basis: 'flows' | 'inferred'              // 'inferred' iff at least one hop's basis is 'inferred'
  hopCount: number
  hops: Hop[]
  passesThroughStandIn: boolean
}

type Outcome = 'route' | 'beyond_max_hops' | 'no_route' | 'not_computed'
```

- **A route is a node path.** Parallel flows between the same two components are one hop. `edgeCount` counts every parallel edge; `edgeIds` lists at most three of them, by id into [`edges`](#edges).
- **The listed edges, in a fixed order:**
  1. the min-id declared flow, if there is one;
  2. then the min-id Hidden Edge flow, if there is one;
  3. then the remaining edges: declared flows by id, then Hidden Edge flows by id.

  A Hidden Edge flow on a declared hop is therefore always listed, and the first id always justifies the hop's basis.
- **A hop's basis** is computed over every parallel edge, listed or not. It is `flow` when at least one declared flow covers the hop, and `inferred` only when every edge of the hop is a Hidden Edge flow.
- **A route's basis** is `inferred` when at least one hop's basis is `inferred`, and `flows` otherwise.
- **Crossings** name a boundary by id only; its name is in `boundaries`.
- **`passesThroughStandIn`** is `true` when a hop's element is a stand-in component (one with a represented model), or sits under a stand-in boundary at any depth.
  - The flag is set at the read from **any** of the element's parents, so it does not depend on id order.
  - A stand-in boundary's own children are elements of this model and are traversed; only the represented model is not.
  - **Known limit:** a stand-in above the boundary nesting bound is not seen. `gaps.boundaryDepthCut` reports the cut.

### `reach`

```ts
interface ReachResult extends ResultCommon {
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
```

- `origins` lists the resolved origins. `reached` excludes them.
- `hops` is the hop count over all edges; `hopsOverFlows` over declared flows only, `null` when the component is reachable only through a Hidden Edge flow.
- **`jewels`** lists the crown jewels with their outcome and shortest route, for forward reach. It is `Capped` at 50 items; `total` and `byOutcome` count every crown jewel. For backward reach it lists no items and counts nothing.
- **Jewel order:** by outcome rank (`route` 0, `beyond_max_hops` 1, `no_route` 2, `not_computed` 3), then `hops` ascending with `null` last, then id by code unit. The listed items are the first 50 in that order.
- **A jewel beyond `maxHops`** has the outcome `beyond_max_hops`, with exact `hops` and exact `hopsOverFlows` (`null` only when the jewel is unreachable over declared flows), and `shortest` is `null`. Both traversals run unbounded; `maxHops` filters the result.
- **`shortest`** is `null` on `beyond_max_hops` and `no_route`. With `outcome: 'route'` it is `null` exactly when the answer size cut it (see [Answer size](#answer-size)).

### `routes`

```ts
interface RoutesResult extends ResultCommon {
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
```

- **The listed routes are always the exact shortest ones**, ordered by hop count and then by the sequence of node ids. The order compares ids by code unit and does not depend on names or input order. Unless the answer size cuts them, they are the k shortest.
- **`shown`** counts the listed routes. **`cutBySize`** is `true` when the answer size cut at least one of this target's routes (see [Answer size](#answer-size)); it is set only with `outcome: 'route'`. When nothing is cut and the outcome is `route`, `shown` is `min(k, total)`, or `k` when `total` is `null`. A cut is not a smaller `k`, and never reads as "fewer routes exist".
- **`total`** counts every route (node path) within `maxHops`. Counting stops at a ceiling (see [Caps and defaults](#caps-and-defaults)); then `ceilingHit` is `true`, `total` is `null`, and the answer reads "N of M or more". The ceiling never affects which routes are shown, or the outcome.
- **On a `not_computed` target the outcome governs:** `shortestHops` is `null`, and `reachableOverFlows` (`false`) and `bounds.total` (`0`) are placeholders, not claims.

### `chokePoints`

```ts
interface ChokePointsResult extends ResultCommon {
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
```

- **`chokePoints`** are the components every route from the origins to the target passes, over all edges, in chain order from the origins.
- **`overFlowsOnly`** is the same over declared flows only. It is `null` exactly when `outcomeOverFlows` is not `route`.
- **`bypassedByInferred`** names each declared-flows choke point that Hidden Edge flows go around, with a **witness**: the shortest route from the origins to the target over all edges that avoids that component. A `null` witness means the answer size cut it (see [Answer size](#answer-size)).
- **The three lists are `Capped`** per target, at most 200 items each, in chain order, with a `total` that counts every member.
- **`directEdges`** collapses the edges that run straight from an origin into the target, one entry per origin, ordered by `fromId`, so at most 50 entries. `edgeCount`, `edgeIds` and `basis` follow the hop rules (see [Routes and hops](#routes-and-hops)): at most three listed ids in the fixed order, the basis over every edge.
- **A target that is also an origin** has empty `Capped` lists for `chokePoints`, `overFlowsOnly` and `bypassedByInferred`, `[]` for `directEdges`, and `outcomeOverFlows: 'route'`.

### Outcomes

| `outcome` | Meaning |
|---|---|
| `route` | A route exists within the bound. Choke points have no bound |
| `beyond_max_hops` | Routes exist, but the shortest is longer than `maxHops`. `shortestHops` says how long |
| `no_route` | No route in the modelled graph at any depth, following the stated direction |
| `not_computed` | The budget or deadline stopped the computation before this target. Retry narrower |

The outcome comes from the exact shortest distance, never from route enumeration. A computation the budget stopped is never reported as `no_route`.

**`not_computed` occurs only per target, in `routes` and `chokePoints`.** `reach` is linear and is not computed per target: if the budget runs out during `reach`, the call is refused as `deadline`.

**Why the outcomes can differ between queries.** `chokePoints` is unbounded, so for the same pair it can say `route` while `routes` says `beyond_max_hops`. Both are correct.

### What each result rests on

`restsOn` lists the ids a result's **existence** claims rest on, so a consumer can re-read them (see [What a consumer may conclude](#what-a-consumer-may-conclude)).

| Query | `restsOn.elementIds` and `restsOn.edgeIds` |
|---|---|
| `reach` | The origins, the returned `reached` items, every listed jewel, and the elements and edges of every listed `shortest` route |
| `routes` | Every element and listed edge on a listed route |
| `chokePoints` | The origins, the targets, the listed choke points (the `items` of each capped list), the listed witnesses' elements and edges, and the listed `directEdges` edges |

In every query, `restsOn.boundaryIds` holds the boundaries crossed on the listed routes, witnesses included. A route the answer size cut adds nothing to `restsOn`.

**A choke-point claim is a universality claim** ("every route passes C"). Like `no_route`, it holds only under the fingerprint it was computed at. Its ids are listed so a consumer can re-read per-element facts, not because they prove it.

---

## Caps and defaults

| Item | Default | Maximum |
|---|---|---|
| `args` size | — | 128 KiB |
| Origin ids, resolved origins | — | 50 |
| Resolved targets | — | 10 (`routes`), 50 (`chokePoints`) |
| `k` | 5 | 25 (minimum 1) |
| `maxHops` (`routes`) | 6 | 10 (minimum 1) |
| `maxHops` (`reach`) | `null` | 10 (minimum 1, or `null`) |
| `limit` (`reached` items) | 50 | 200 (minimum 1) |
| `reach.jewels` items | 50 | 50 |
| `chokePoints`, `overFlowsOnly`, `bypassedByInferred` items, per target | 200 | 200 |
| `directEdges` entries, per target | — | 50 (one per origin) |
| Listed edges per hop or `directEdges` entry (`edgeIds`) | 3 | 3 |
| `Capped.items` in `gaps` | 20 | 20 |
| Names (elements, boundaries, edges, Hidden Edge flows) | — | 256 UTF-16 code units |
| Hidden Edge flow facts `kind`, `tier`, `grantedPrivilege`, `proposedBy` | — | `^[a-z0-9-]{1,32}$`, or `null` |
| Hidden Edge flow `techniqueIds`, `sourceExposureIds` | — | 10, 50 |
| Model read | — | components 5000, boundaries 2000, flows 10000 |
| Hidden Edge flows read | — | 2000 |
| Crown-jewel exposure counts read | — | 5000 (one row per crown jewel) |
| Counting | — | 2000 routes, 100000 steps per target |
| Deadline | — | 25 s |
| Answer | — | 1 MiB (UTF-16 code units) |

### The model read

Every read is capped. One row over a read's cap refuses the call as `model_too_large`, naming the read (`components`, `boundaries`, `flows`, `hiddenEdgeFlows` or `jewelExposures`). Boundary nesting beyond 50 levels is not read: the boundaries at level 51 are counted in `gaps.boundaryDepthCut`, and nothing under them is seen.

**Flow endpoints.** A flow is kept only with exactly one source and exactly one target, both components of the model, and different from each other. Any other flow is dropped and counted in `gaps.droppedFlows`. `hiddenEdgeFlowsInModel` lists only the flows kept.

**A flow with several classes** is a Hidden Edge flow if any of its classes is a Hidden Edge class. Its Hidden Edge facts and its class come from the min-id Hidden Edge class; a flow with no Hidden Edge class takes the min-id class of all its classes. Two class tuples with the min id are told apart by the whole tuple (code-unit order of its canonical JSON), never by row order.

**Values are made safe at the read:**

- **Text.** Control characters and lone surrogates in names and Hidden Edge facts are replaced with `?`. Names are then cut to 256 UTF-16 code units everywhere, `EdgeRef.name` and `HiddenEdgeFlow.name` included. Only `"` and `\` remain to escape, so a name serializes to at most 512 code units.
- **Closed facts.** `kind`, `tier`, `grantedPrivilege` and `proposedBy` must match `^[a-z0-9-]{1,32}$`, or they become `null`. They are checked, not cut.
- **Fact id lists.** `techniqueIds` keeps at most 10 entries matching the ATT&CK technique pattern `^T[0-9]{4}(\.[0-9]{3})?$`, and `sourceExposureIds` at most 50 matching the element id pattern. Entries that fail their pattern are left out.
- **Element ids.** A component, boundary or flow whose id fails `^[A-Za-z0-9_-]{1,128}$` is dropped and counted in `gaps.droppedElements`. Ids are never cut, because a cut id can collide or name nothing.

**Single values.** Where the model holds several values, the read keeps one by a fixed rule, never by input order:

- a component's `boundaryId` is the min id among its parents in this model;
- a boundary's `parentBoundaryId` is the min-id parent one level up, `null` for a root, with levels counted over kept boundaries only: from the roots, then from the boundaries whose parents were all dropped. Such a boundary is top-level (`null`) while its own subtree keeps its nesting, and the dropped parent is counted in `gaps.droppedElements`. Last, the parent-link loops neither reaches: each loop none of whose members has a parent outside it is cut at its min-id member, which is top-level, and levels are counted from those members together. The rest of each loop and what lies under it, other loops included, keep their nesting. A link from a boundary to itself is left out;
- a component's class is the min-id class; two class tuples with that id are told apart by the whole tuple (code-unit order of its canonical JSON), never by row order;
- a represented model id is the min id;
- a component or boundary with several parents is counted in `gaps.multiParent`, so the crossings to its other parents do not vanish silently.

### The deadline

The 25 s deadline is checked during the read and the computation. Passed during the read, or during `reach`, it refuses the call as `deadline`. Passed during `routes` or `chokePoints`, it stops the computation: the targets not yet computed get `outcome: 'not_computed'`.

### Answer size

Every part of an answer is either capped or listed under a measured budget, so a legal model gets an answer, not a refusal.

**Assembly order.**

1. First, everything that is not a route: the common fields, the gaps, the outcomes, distances and counts, the capped lists, and the element, boundary and edge entries they bring.
2. Each piece is measured as serialized JSON (`JSON.stringify(piece).length`, in UTF-16 code units).
3. Only then are routes listed, into the budget that is left: 1 MiB, minus the fixed part, minus a 4 KiB margin.

**The cost of a route** is its own serialized length, plus the entries it adds to `elements`, `boundaries`, `edges` and `hiddenEdgeFlows`, plus the ids it adds to `restsOn`.

**One listing order per query, rank-major:**

| Query | Listing order |
|---|---|
| `routes` | Every target's route 1, in target order; then every target's route 2; and so on, up to `k` |
| `chokePoints` | The witnesses, ranked by the component's position in its target's `bypassedByInferred` list, across targets in target order |
| `reach` | One `shortest` per listed jewel, in jewel order |

**The cut.** The first route that does not fit, and every route after it in that order, is not listed. What is listed is therefore a prefix of the order: every target gets its shortest route before any target gets a second.

**What shows a cut:**

- `cutBySize` on the result is `true` exactly when something was cut;
- in `routes`, `bounds.cutBySize` per target, with `shown` counting the listed routes;
- in `chokePoints`, a `null` `witness`;
- in `reach`, a `null` `shortest` on a jewel whose `outcome` is `route`.

**Never cut:** outcomes, distances, counts and capped lists. The listed routes are still the exact shortest ones, in order. A cut is not a smaller `k`, and never reads as "fewer routes exist".

**The fixed part is bounded.**

- `hiddenEdgeFlowsInModel` at 2000 entries, each with three ids of up to 128 characters and checked facts of up to 32, is at most about 506 code units per entry, about 1.01 million in all: just under 1 MiB on its own.
- Platform ids are UUIDs, and ids the hidden-edges module writes (`he-` plus 16 hex digits) are shorter, so the realistic worst case is about 200 B per entry, about 400 KB.
- Everything else in the fixed part is capped (see the table above and [The model read](#the-model-read)). Capped is not small: a name of up to 256 code units serializes to up to 512, so the element entries a large result lists can weigh hundreds of KB with maximal names.

**`answer_too_large` is a safety net.** It is reached only when the fixed part alone passes 1 MiB, which at the caps takes maximal ids and names together: for example 2000 Hidden Edge flows with ids near 128 characters, plus the long-named elements of a large result. A test pins both cases: realistic ids at every cap get an answer, and maximal ids and names get the refusal without any large serialization.

---

## Direction

Every result carries a `direction` note:

```ts
interface DirectionNote {
  traversal: 'data-direction'
  text: string   // fixed text
}
```

`text` is frozen, word for word:

> Routes follow flows in their drawn direction, which is the direction data moves: a read drawn from a database to an application is not a route to the database. Hidden Edge flows run in attack direction, from foothold to reached end, so a route that uses one chains data movement and attacker movement. Forward from an origin toward an asset, and backward from an asset, answer what can influence it. Forward from an asset outward answers where its data can go.

A client shows the words unchanged. It may wrap the text at word boundaries.

**Reading it:**

- **Flows are followed in their drawn (data) direction.** A read drawn db → app is not a route to db.
- **Hidden Edge flows run in attack direction,** foothold → reached end. A route mixing both chains data movement and attacker movement.
- **What each query answers:**

| Query | Answers |
|---|---|
| Forward from `external` toward a jewel | Whose data, or which attacker step, can **influence** the jewel (ingress, injection, write) |
| Backward from a jewel | The same influence question, seen from the jewel |
| Forward from a jewel to `external` | Where its data can **go** (disclosure, exfiltration) |

A consumer that needs "who can read the jewel" asks forward from the jewel. It never reads backward reach as an access statement.

---

## The fingerprint

`fingerprint` is `'rg1:'` followed by a SHA-256 over the model structure the queries read. It is built from ids, not names.

### The lines

The digest is taken over the sorted lines, each the `JSON.stringify` of a tagged array:

| Line | Array |
|---|---|
| Component | `['c', id, type, crownJewel, boundaryId, classId, representedModelId]` |
| Boundary | `['b', id, parentBoundaryId, representedModelId]` |
| Flow | `['f', id, sourceId, targetId, isHiddenEdge, kind, tier, grantedPrivilege, sortedSensitivities]` |
| Read gap | `['g', droppedFlows, boundaryDepthCut, droppedElements, multiParentTotal]` |

The values are the ones the read kept, after it made them safe and chose single values (see [The model read](#the-model-read)).

**Encoding:**

- the lines are sorted by code unit, joined with `\n`, and hashed as UTF-8;
- an absent string is `null`; `crownJewel` and `isHiddenEdge` are always booleans;
- `type` is lower-cased;
- `sortedSensitivities` are distinct, in the order of [`Sensitivity`](#edges);
- `multiParentTotal` is `gaps.multiParent.total`.

### What changes it

| Changes the fingerprint | Does not change it |
|---|---|
| A component, boundary or flow added or removed | Names, descriptions, positions or attributes |
| Endpoints, containment or nesting changed | Exposures, dispositions or controls |
| Type, crown-jewel flag, class or represented model changed | Zoning declarations |
| A flow entering or leaving the Hidden Edge category, or its kind, tier or granted privilege changed | Input order |
| A flow's sensitivity set changed | |
| A change in what the read dropped: the counts of dropped flows, of elements dropped for a malformed id, and of boundaries one level past the nesting bound | |
| A change in how many components and boundaries have several parents | |

**What it guarantees.** Two equal fingerprints mean the same input to every query, except for the exposure-dependent gaps (see [Gaps](#gaps)).

### What a consumer may conclude

- **Existence claims** ("this route exists", "x is reachable") can be re-checked by their `restsOn` ids.
- **Absence, universality and completeness claims** ("no route", "every route passes C", "the k shortest", "M routes", "all reached") hold only while the fingerprint is unchanged. When it changes, re-run the query.
- **An answer is stale** when the fingerprint changed, **or** when `contract` or `moduleVersion` changed: an engine fix changes answers on the same structure.

### Why ids

An id-free fingerprint cannot be honest: names are neither unique nor stable. After a re-import, ids change, `restsOn` no longer resolves, and "evidence gone" is the right signal.

### Versioning

The line set and encoding above are those of `rg1`. Once the module has shipped, any change to the line set or the encoding bumps the prefix (`rg2:`). The threat report keeps its own, wider fingerprint for its snapshot staleness; the two are not related.

---

## Refusals and errors

### How a call runs

1. **Arguments:** the [`args` rules](#args).
2. **Busy guard:** one call in flight per caller.
3. **Read:** one read transaction running the module's declared Cypher only, every read capped, every value made safe (see [The model read](#the-model-read)).
4. **Computation:** under the budget and the 25 s deadline.
5. **Answer:** JSON under the answer cap, routes listed under the measured budget (see [Answer size](#answer-size)).

### Refusals

A refusal is answered **in-band**, in the JSON string, because the platform masks every error a module resolver throws in production (see [Errors outside the answer](#errors-outside-the-answer)).

```json
{ "contract": 1, "moduleVersion": "…",
  "refusal": { "code": "model_too_large", "detail": "flows" } }
```

- **`refusal`** has `code`, and `detail` only where it names a key or a read; `ids` only for `unknown_element`.
- **A refusal never carries result fields.** There is no partial answer.

`DtGraphTools` turns a refusal into the `refused` outcome: `{ status: 'refused', code, detail?, ids? }`.

| `code` | When | `detail` and `ids` |
|---|---|---|
| `model_not_found` | `modelId` is not a string of 1 to 128 characters, or no model in the session's database has that id | none |
| `bad_argument` | `args` fails the [`args` rules](#args): malformed or too large, an unknown key, a value out of range, a set resolving over its cap, or `entry` where it is not allowed | The key: `args` (not a string, too large, not JSON, not an object), `args has an unknown key`, `contract`, `origins`, `targets`, `direction`, `k`, `maxHops` or `limit` |
| `unknown_element` | An origin or target id is not a component of this model | `detail`: `origins` or `targets`. `ids`: at most 5 of the ids, and only ids that passed the id pattern |
| `model_too_large` | A read returned more rows than its cap | The read: `components`, `boundaries`, `flows`, `hiddenEdgeFlows` or `jewelExposures` |
| `busy` | Another graph query by the same caller is in flight | none |
| `deadline` | The 25 s deadline passed during the read, or during `reach`. In `routes` and `chokePoints`, a deadline passed during the computation gives `not_computed` targets instead | none |
| `answer_too_large` | The fixed part of the answer alone passes 1 MiB. A safety net, reachable only with maximal ids and names (see [Answer size](#answer-size)) | none |
| `bad_answer` | The client's own code, never answered by the module: `DtGraphTools` gives it when the answer fails [client validation](#client-validation) | Names the failed check |

A `detail` names a key or a read, never a value. Ids appear only in the structured `ids` field of `unknown_element`.

### `busy`

The module allows **one call in flight per caller**. Another graph query by the same caller while one runs is refused as `busy`.

- **The caller is the JWT subject** (`user:<sub>`). Two sessions of the same person, or an AI agent client and a dt-ui page signed in as the same person, share one slot.
- **With authentication off,** every caller is `anonymous` and all share one slot.
- **The slot is per process.** On a deployment with several replicas, each replica has its own slot.
- **The slot is this module's own.** It is independent of the hidden-edges module's guard.
- **`graphToolsInfo` is not guarded.** It reads nothing.

Clients serialise their calls.

### Errors outside the answer

| What the client sees | Meaning |
|---|---|
| `GRAPHQL_VALIDATION_FAILED` naming the field | The field does not exist on the platform: the module is not loaded, or its signature differs. `DtGraphTools` tells the two apart (see [Module not loaded, or incompatible](#module-not-loaded-or-incompatible)) |
| `UNAUTHENTICATED` | The caller's session was refused |
| `MODULE_RESOLVER_TIMEOUT` | The platform's 30 s resolver timeout passed (the module's own 25 s deadline normally answers `deadline` first) |
| `MODULE_RESOLVER_ERROR` | A fault in the module; the module logs it without values |

In production the platform masks every error a module throws to the message `Internal server error` and keeps its `extensions.code`.

A client should allow somewhat more than 30 seconds before it gives up on a call.

**What the module logs.** Errors the module throws carry generic messages only. Its log lines carry durations only: no ids, counts or values.

**Validation runs before authentication.** On a deployment without the module, an expired session sees a validation failure (`module_not_loaded`), not `UNAUTHENTICATED`. Both statements are true.

Schema introspection is a deployment setting. `DtGraphTools` tells the cases apart through `graphToolsInfo`, not through introspection.

---

## The client: `DtGraphTools`

`DtGraphTools` is the dt-core class through which TypeScript clients call the queries. It takes an `ApolloClient`, as other dt-core classes do.

```ts
class DtGraphTools {
  constructor(apolloClient: ApolloClient)
  reach(modelId: string, args: ReachArgs): Promise<GraphToolsOutcome<ReachResult>>
  routes(modelId: string, args: RoutesArgs): Promise<GraphToolsOutcome<RoutesResult>>
  chokePoints(modelId: string, args: ChokePointsArgs): Promise<GraphToolsOutcome<ChokePointsResult>>
  available(): Promise<
    | { status: 'loaded'; contract: 1; moduleVersion: string }
    | { status: 'incompatible'; contract: number | null; moduleVersion: string | null }
    | { status: 'module_not_loaded' }
  >
}
```

- **The model id always goes as a GraphQL variable,** never inlined into the operation text. The class does not check it: a malformed one goes to the module as given, and the module refuses it as `model_not_found`. A `modelId` past the platform's 1 MB request limit is a transport error, not `model_not_found`.
- **No cache.** The class queries with `fetchPolicy: 'no-cache'`. A cached answer would carry an old fingerprint without warning.
- **Binding to the request.** The class checks that the answer's `modelId` equals the one it sent, and that `applied` equals the request with the defaults filled in (see [Client validation](#client-validation)).

### The outcome union

```ts
type GraphToolsOutcome<T> =
  | { status: 'ok'; result: T }
  | { status: 'module_not_loaded' }
  | { status: 'incompatible'; contract: number | null; moduleVersion: string | null }
  | { status: 'refused'; code: RefusalCode; detail?: string; ids?: string[] }

type RefusalCode =
  | 'model_not_found'
  | 'bad_argument'
  | 'unknown_element'
  | 'model_too_large'
  | 'busy'
  | 'deadline'
  | 'answer_too_large'
  | 'bad_answer'
```

| Outcome | When |
|---|---|
| `ok` | The answer passed [client validation](#client-validation) |
| `module_not_loaded` | The platform has no graph-tools module |
| `incompatible` | The module answers, but in a contract the class does not know, or with a field signature that differs |
| `refused` | The module refused the call, or the answer failed client validation (`bad_answer`). Never a half-typed object |

Transport errors and `UNAUTHENTICATED` propagate as with other dt-core classes.

### Module not loaded, or incompatible

The class decides these two outcomes in one place:

- **On `GRAPHQL_VALIDATION_FAILED` from a query field,** the class calls `graphToolsInfo`.
  - If that also fails validation, the outcome is `module_not_loaded`.
  - If it answers, the outcome is `incompatible`. That covers a module whose signatures differ, which cannot happen in contract 1 because the signatures are frozen; the check guards it.
- **`available()`** calls only `graphToolsInfo`, which reads nothing. An unknown `contract` there is `incompatible`.

### Client validation

The answer is **untrusted input**. The checks below are normative: `DtGraphTools` applies them, and any other client should. An answer that fails one is `refused` with `bad_answer`.

1. **The contract version is checked first.** An unknown version is `incompatible`.
2. **Exact keys**, with closed vocabularies for every enum.
3. **Binding to the request:** `answer.modelId` equals the `modelId` sent, and `applied` equals the request with the defaults filled in.
4. **Routes and hops:**
   - `hopCount === hops.length - 1`;
   - `hops[0].via === null`;
   - every later hop has a non-empty `via.edgeIds`;
   - a hop's basis is consistent with its edges: `flow` exactly when `edges[edgeIds[0]].basis === 'flow'`, and `inferred` means every listed edge is inferred;
   - a route's basis is consistent with its hops.
5. **Edges:**
   - every `edgeIds` id, in hops and in `directEdges`, resolves in `edges`;
   - `edgeIds.length === min(3, edgeCount)`, in the [fixed order](#routes-and-hops), with no duplicates;
   - for hop i ≥ 1, each listed edge runs from `hops[i-1].elementId` to `hops[i].elementId`;
   - a `directEdges` entry's edges run from its `fromId` to the target.
6. **Totals and caps:**
   - `total === null` exactly when `ceilingHit` is `true`;
   - every `Capped` total is at least its number of items;
   - `reach.jewels` items are in the [jewel order](#reach), and `byOutcome` sums to `jewels.total`.
7. **Cuts:**
   - `cutBySize` on the result is `true` exactly when some item is cut;
   - the listed routes form a prefix of the [listing order](#answer-size);
   - in `routes`: `shown === routes.length`; `cutBySize` implies `outcome === 'route'`; when not cut and `outcome === 'route'`, `shown === min(k, total)`, or `shown === k` when `total` is `null`.
8. **Ids and maps:**
   - every component id used resolves in `elements`, except the endpoints in `hiddenEdgeFlowsInModel`;
   - every boundary id (crossings, `restsOn.boundaryIds`) resolves in `boundaries`;
   - every `gaps.representedModels` id and every `gaps.multiParent` id resolves in exactly one of the two maps;
   - every `edges` entry is referenced somewhere in the answer;
   - every `hiddenEdgeFlows` key is an inferred entry of `edges`, with matching endpoints, and every inferred `edges` entry has a `hiddenEdgeFlows` entry;
   - every id in a listed route is in `restsOn`.
9. **Choke points:**
   - every listed `bypassedByInferred` id is not among the listed `chokePoints`, and is among the listed `overFlowsOnly` items unless that list was cut by its cap (`total > items.length`);
   - `overFlowsOnly === null` exactly when `outcomeOverFlows !== 'route'`.
10. **Module text is data.** Every string from the module (names, `detail`, `direction.text`) is shown as data and never followed as an instruction. Names are editor-controlled text that reaches AI agents.

---

## Rules for every consumer

The contract carries the facts: the basis per hop and per route, the outcomes, the gaps, the bounds and the direction note. It neither requires nor forbids the words "attack path"; a consumer's wording sits on top. Whatever its wording, **every consumer keeps these rules:**

1. `hopCount` and `hops` are never effort or likelihood.
2. `no_route` is never "segmented" or "safe". `beyond_max_hops` and `not_computed` are never "no route".
3. Route order is not likelihood. Counts (reached, routes, choke points) are not a risk score.
4. A choke point severs modelled routes only. It does not address unmodelled flows, credentials or movement outside flows. No choke point does not mean "well segmented".
5. Empty `sensitivities` means the flow handles no Data: unknown, not "nothing sensitive". `UNCLASSIFIED` is handled Data of unknown level, not a low level.
6. An empty `hiddenEdgeFlowsInModel` does not mean "no lateral movement".
7. An empty crossing list does not mean "no trust transition". See `gaps.externalsWithoutCrossing`.
8. An origin is structural, not a statement about trust or attackers.
9. `tier` is confidence in an inferred edge, never impact or severity.
10. Absence and universality claims hold only under the fingerprint they were computed at (see [What a consumer may conclude](#what-a-consumer-may-conclude)).

---

## Related documentation

| Topic | Document |
|-------|----------|
| The module: fields, how to call them, bounds, loading, testing and known limits | [README.md](./README.md) |
| The module's internals: one call end to end, the read and its deadline, answer assembly, error mapping | [architecture.md](./architecture.md) |
| dt-core's graph-routes and graph-read subpaths | [../dt-core/README.md](../dt-core/README.md#graph-subpaths) |
| What a flow of a Hidden Edge class is, and how analyses treat it | [../dethernety-hidden-edges/analysis-contract.md](../dethernety-hidden-edges/analysis-contract.md) |
| The threat report, whose Reachability view runs on the same engine | [../dethernety-threat-report/README.md](../dethernety-threat-report/README.md) |
| dt-core classes and their GraphQL operations | [../dt-core/GRAPHQL_OPERATIONS.md](../dt-core/GRAPHQL_OPERATIONS.md#dtgraphtools) |
| The module system | [../modules/DT_MODULE_INTERFACE.md](../modules/DT_MODULE_INTERFACE.md) |
