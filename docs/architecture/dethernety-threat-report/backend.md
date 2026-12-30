# Threat Report — Backend

> The server-side module: how the threat report mounts, generates a snapshot, and serves it back.

The Dethernety Threat Report is a **pure `DTModule`** — a read-only, query-based reporting surface laid over an *existing* threat model. It contributes no threat-modeling classes (no components, controls, exposures, policies), runs no AI or LangGraph analysis, and edits nothing in the platform UI, backend, or core packages. Its entire footprint is a single TypeScript class that mounts through the platform's native analysis lifecycle, gathers a model snapshot at generate time, and persists that snapshot as JSON on the standing `Analysis` node so the analysis-results page can render it. Everything else — counting, the map, the routes, the zone rules — is pure client-side logic over the snapshot (see [`./frontend.md`](./frontend.md)).

**What this document covers:** the module's role and deliberate non-responsibilities; how it mounts via the analysis lifecycle; the snapshot generation path; how the model is read (dt-core's shared model read, its caps, and the report's own reads, in one read transaction); the fingerprint, the ledger and the model graph built from those reads; the additive trust-zoning computation and its degradation guard; the who-runs-it computation and when it is `unavailable`; how the snapshot is read back; the static status contract; the live staleness query; the database-portability discipline; and where MITRE coverage data comes from. Field-level shapes of the snapshot live in [`./data-model.md`](./data-model.md); the lifecycle at a glance is in [`./architecture.md`](./architecture.md).

---

## Role and shape

The module implements the `DTModule` interface directly (it does not extend any of the `dt-module` base classes). It is "pure" in the sense that it carries none of the class-and-policy machinery a modeling module carries:

| Capability a typical module provides | This module |
|---|---|
| Component / DataFlow / Boundary / Data / Control classes | **None** |
| Exposure or countermeasure evaluation (OPA/Rego) | **None** |
| AI / LangGraph analysis workflows | **None** |
| Document storage inherited from a base class | **None** — the module owns persistence itself |
| One non-AI analysis class + a snapshot read/write path | **Yes** |

Because it inherits from no base class, it also does **not** inherit the default LangGraph-backed document store. That is a deliberate consequence, not an oversight: the module owns snapshot persistence end-to-end (see [Snapshot generation](#snapshot-generation)).

### Authorization is not the module's job

The driver handed to the constructor is the platform's **secure, session-scoping driver**. Resolvers and interface methods in this module do **not** implement their own authorization. Authorization is owned upstream by the JWT guard that wraps every module resolver and by the session scoping applied to the driver — the report only ever reads the graph it is already entitled to read. The module's responsibility is to open correctly-scoped sessions (see [Database scoping](#database-scoping)), never to make access decisions.

---

## How it mounts via the analysis lifecycle

The module appears in the product without any platform edits because it speaks the platform's existing analysis contract. Five steps carry a report from "available" to "rendered".

```mermaid
sequenceDiagram
    participant User
    participant Platform as Platform (dt-ws / dt-ui)
    participant Module as Threat Report module
    participant DB as Graph DB (Bolt/Cypher)

    Note over Platform,DB: Startup
    Platform->>Module: getMetadata()
    Module-->>Platform: analysisClasses: [Threat Report] (type model_analysis)
    Platform->>DB: MERGE (:Module), create (:AnalysisClass) + HAS_CLASS edge

    Note over User,DB: Create instance
    User->>Platform: New Analysis → Threat Report
    Platform->>DB: wire (:Model)-[:ANALYZED_BY]->(:Analysis)<br/>+ (:Analysis)-[:IS_INSTANCE_OF]->(:AnalysisClass)
    Note right of DB: no document stored yet

    Note over User,DB: Generate
    User->>Platform: Generate
    Platform->>Module: runAnalysis(analysisId, classId, scope=modelId, …)
    Module->>DB: one read transaction: shared model read + the report's reads
    Module->>Module: fingerprint + ledger + modelGraph
    Module->>Module: compute zoning (declared effective zones + findings)<br/>additive, degradation-guarded
    Module->>Module: resolve who runs each element<br/>additive, degradation-guarded
    Module->>DB: atomic SET snapshot JSON on (:Analysis)
    Module-->>Platform: AnalysisSession

    Note over User,DB: View
    User->>Platform: Results
    Platform->>Module: getDocument(…, analysisId, …)
    Module->>DB: read snapshot JSON
    Module-->>Platform: { threat_report_dashboard: SnapshotDoc }
    Platform-->>User: resolve component by key, render
```

### Declaring the analysis class

`getMetadata()` returns a single analysis class with a stable id, of platform type `model_analysis`:

| Field | Value | Why it matters |
|---|---|---|
| `id` | `dethernety-threat-report-snapshot` | Stable across deployments. It anchors the `(:Module)-[:HAS_CLASS]->(:AnalysisClass)` edge **and** the document-dispatch lookup, so it must not change. |
| `name` | `Threat Report` | Display label in the **New Analysis** menu. |
| `type` | `model_analysis` | The platform contract for a **model-scoped analysis creatable from a model's Analyses dialog**. The New Analysis menu fetches only classes of this type, so this is what makes the report appear there. |
| `category` | `reporting` | Free-form; distinguishes this as a reporting analysis rather than an attack-scenario or threat workflow. |
| `icon` | `mdi-file-chart-outline` | Menu icon. |

At startup the platform's module reconciler MERGEs the module node and creates the `AnalysisClass` node plus the `HAS_CLASS` edge — so the class surfaces in the model's Analyses dialog with no UI code.

### Creating an instance stores no document

When the user picks **Threat Report**, the platform's create-instance step wires the analysis graph — `(:Model)-[:ANALYZED_BY]->(:Analysis)` and `(:Analysis)-[:IS_INSTANCE_OF]->(:AnalysisClass)` — but **writes no document field**. That is the crux of why this module owns persistence: the standing `Analysis` node exists, but it is empty until the module fills it. There is no platform-default store stepping in behind the scenes (the module inherits none), so the snapshot lives or dies by the module's own write.

---

## Snapshot generation

`runAnalysis(...)` is the "generate snapshot" step. The platform calls it with positional arguments `(analysisId, analysisClassId, scope, pubSub, additionalParams)`. For a model-scoped report, **`scope` is the model id** — that is the only argument the module needs beyond `analysisId`.

The method follows a strict **compute-before-write** ordering:

1. **Read everything first.** `gather` runs every read of the run in [one read transaction](#reading-the-model) — dt-core's shared model read, then the report's own reads keyed by the ids it returned — and builds the fingerprint, the ledger and the model graph from them. If any read throws, the model is missing, or the model is [over a read cap](#a-model-over-a-cap-fails-the-run), the method throws *before* any write — so a previously generated snapshot is left intact. A failed regeneration never destroys a good prior report.
2. **Compute trust-zoning additively.** After the reads, an additive [trust-zoning computation](#trust-zoning-computation) runs over the model graph. It is wrapped in a degradation guard: unlike a read, a zoning fault does **not** abort the run — it degrades to an empty zoning block so a zoning problem can never take down the core snapshot.
3. **Resolve who runs it, also additively.** The [who-runs-it computation](#who-runs-it-computation) reads the effective zones, so it follows zoning. It degrades to an `unavailable` block rather than aborting the run.
4. **Write atomically.** A single-statement Cypher `SET` replaces the snapshot in one operation: it serializes the assembled document to JSON and stores it alongside its `generatedAt` timestamp and structural `fingerprint` on the standing `Analysis` node.

```mermaid
flowchart TD
    A[runAnalysis: scope = modelId] --> R[gather: one read transaction<br/>shared model read + report reads]
    R --> B[fingerprint + counts, ledger, modelGraph]
    R -- over a cap --> H3[throw ModelTooLarge: prior snapshot intact]
    R -- model missing or read fails --> H2[throw: prior snapshot intact]
    B --> Z[computeZoning → declared effective zones + advisory findings]
    Z -- throws --> ZE[log + empty zoning block + operation unavailable]
    Z --> O[computeOperation → who runs each element]
    O -- rules fail to load or resolve --> OU[log + operation unavailable]
    O --> E[assemble SnapshotDoc + generatedAt]
    OU --> E
    ZE --> E
    E --> F{MATCH Analysis node}
    F -- found --> G[atomic SET doc + generatedAt + fingerprint]
    F -- not found --> H[throw: fail loud]
```

### Fail loud when the Analysis node is missing

The write `MATCH`es the `Analysis` node by id and `RETURN`s its id. If the node is absent, the `MATCH` yields zero rows and the `SET` silently no-ops — Cypher does not error on a match-less `SET`. The module guards against exactly this: it inspects the returned record count and **throws** when no row came back. Reporting success for a write that never landed would be worse than failing, so the module fails loud.

The snapshot is stored as three properties on the `Analysis` node: the JSON document, its generation timestamp, and the structural fingerprint (the fingerprint is duplicated as a top-level property so the live staleness query can read it cheaply without parsing the whole document).

---

## Reading the model

Every read of a run, and of the live fingerprint query, happens in **one read transaction**. `inReadTransaction` opens a `READ` session, runs the work inside `executeRead`, and hands it a runner that refuses any Cypher text that is not one of the declared statements: dt-core's `GRAPH_READS` and the report's own `REPORT_READS` (both in [`src/model-read.ts`](../../../modules/dethernety-threat-report/src/model-read.ts)). So the fingerprint, the ledger and the model graph are of the same model state, and the module cannot run a statement nobody reviewed.

```mermaid
flowchart LR
    M[modelId] --> SR["shared model read<br/>readGraphRows (dt-core)"]
    SR -- raw rows --> IDS["raw ids<br/>boundaryIds / componentIds / flowIds"]
    SR -- raw rows --> FOLD["foldGraphRows (dt-core)<br/>folded graph + readGaps"]
    IDS --> RR["report reads<br/>keyed by those ids"]
    FOLD --> RR
    IDS --> FP[fingerprint]
    RR --> FP
    RR --> LG[ledger]
    FOLD --> MG[modelGraph]
    RR --> MG
```

### The shared model read

The model's structure comes from dt-core's **shared model read**, `@dethernety/dt-core/graph-read` — the same read the graph tools answer with. The module loads it at run time through the same `new Function` import as the [zoning engine](#the-runtime-esm-loader-commonjs--esm), with no barrel fallback: a dt-core without the subpath fails the run.

`readGraphRows` checks that the model exists (the report then throws "model not found"; the fingerprint query returns `null`), then walks the boundary forest **one level at a time** from the model's root boundaries, keeping a visited set, up to 50 levels deep. It then reads the boundaries, their components, and the flows of those components. No statement of the report walks the boundary tree with a variable-length match any more: every other read is keyed by the ids this read returned.

Every read is capped, and asks for one row more than its cap so an over-cap model is detected rather than truncated:

| Read | Cap | Owner |
|---|---|---|
| Components | 5000 | shared read |
| Boundaries | 2000 (and 4000 parent links in total) | shared read |
| Data flows | 10000 | shared read |
| Hidden Edge flows | 2000 | shared read (counted in the fold) |
| Data nodes | 10000 (`DATA_NODES_CAP`) | the report's `dataNodes` read |

The read's rules — what it keeps, how it picks one value where the model holds several, how it makes values safe — are the engine's and are documented once, in the graph-tools [query contract, *The model read*](../dethernety-graph-tools/query-contract.md#the-model-read).

### A model over a cap fails the run

A read over its cap throws inside the transaction; the module turns it into `ModelTooLarge`, whose message names what the model has too much of:

> The model is too large for the threat report: it has more {components \| security boundaries \| data flows \| Hidden Edge flows \| data items} than the report reads. The previous report is kept.

The run throws before any write, so the previous snapshot stays. The live fingerprint query runs the fold too, so the Hidden Edge flow cap (which only the fold counts) applies there as well; it catches the same error and returns the fingerprint **`model-too-large`**: a model no report can be generated from cannot be the one a stored report was generated from, so a stored report reads **stale**, never fresh.

### The report's own reads

Each of the report's statements takes ids from the shared read; only `dataNodes` and `modelName` start from the `Model` node.

| Read (`REPORT_READS`) | Keyed by | Gives |
|---|---|---|
| `boundaryDetails` | raw boundary ids | geometry, description, class, `zone` / `planes` / `domains`, every parent |
| `componentDetails` | folded component ids | geometry, description, class description |
| `flowDetails` | folded flow ids | description, `dataItemCount`, classes |
| `dataNodes` | the model (`CONTAINS`), capped | sensitivity, regulatory flags, class, `handledBy` |
| `conduits` | raw boundary ids | declared `CONDUIT` edges, `OUTBOUND`-canonical |
| `elementSigs` | raw ids, and the model's Data | `HANDLES` pairs, exposure disposition signatures, each exposure's score and category, and each held finding's data items, for the fingerprint |
| `ledger` | raw ids, and the model's Data | findings per element |
| `ledgerControls` | raw ids, and the model's Data | supporting controls per element, and the fingerprint's control term |
| `operationRows` | raw boundary and component ids | operator and product pairs from class edges (see [Who-runs-it computation](#who-runs-it-computation)) |
| `modelName` | the model | the model's name for the export cover |

**Two id sets, on purpose.** The **raw** ids — every node the walk and its reads returned — feed the fingerprint and the ledger, so the fingerprint terms signed before the shared read keep their values, and a finding on an element the fold drops is still listed. The **folded** graph, with malformed elements and flows left out and counted, feeds the model graph, and so the map, the crossings, zoning, the operation block and the routes. What the fold leaves out is reported in [`readGaps`](./data-model.md#read-gaps), never hidden.

### `computeStructure` — the cheap structural fingerprint

`computeStructure` produces a short digest of a model's report-relevant content. It is the cheap path: the shared read plus the reads the digest needs (`boundaryDetails`, `dataNodes`, `conduits`, `elementSigs`, `operationRows`, `ledgerControls`), **scalar ids and a few signature strings only**, never the full ledger, so it is light enough to run on a live request. It also folds the shared read's rows and discards the result: the fold is what counts Hidden Edge flows against their cap, so a model a run would refuse as too large is never fingerprinted as readable.

The signatures are built in **TypeScript** from those rows. The terms the report's Cypher built before the shared read keep their values (an e2e spec proves it against the pre-change statements on Memgraph and Neo4j). The lists are sorted and SHA-256 hashed application-side, so the digest is independent of any graph-engine hash function and identical on either database. The first 16 hex characters of the digest are the fingerprint.

In 2.6.0 the digest changes:

- A flow with several sources or targets was signed by an arbitrary end and is now signed by the **min id of each end**.
- The **control term** (`ct`) is new. A model where any element has a control gains it; a model with no control does not.
- Four more terms are new, each present only when the model has any: exposure scores (`xs`), component types (`ty`), flow classes (`fc`) and stand-ins (`rm`). Every model with a component gains `ty`.

So every report generated before 2.6.0 on a model with components reads stale once after the upgrade; **Recreate** clears it.

In 2.7.0 one term is new, the held-data term (`hd`), present only when the model has a finding about held data. A model with none hashes exactly as before; a model with one reads stale once after the upgrade, and **Recreate** shows the items.

What the digest folds in determines what counts as a meaningful change:

| Signal folded in | Effect on the fingerprint |
|---|---|
| Boundary, component, data-flow, and Data ids | Adding/removing an element flips it. |
| **Exposure signature** — exposure id + `dispositionKind` + `dispositionStale`, via `HAS_EXPOSURE` across all four element types | **Disposition-aware.** Disposing or clearing a finding, or a stale-flip, flips it. |
| **Data signature** — Data id + `sensitivity` | **Sensitivity-aware.** Re-classifying a Data node (e.g. `PUBLIC` → `RESTRICTED`) flips it. |
| **HANDLES signature** — each `(element)-[:HANDLES]->(Data)` edge | **Handler-aware.** Re-wiring which element handles which data flips it. |
| **Zoning signatures** — boundary `zone` / `planes` / `domains` + nesting parent, component `crownJewel` + containing boundary + class (unclassified: name and type), Data regulatory flags, declared `CONDUIT` edges, and flow endpoints | **Zoning-aware.** Re-zoning, re-tagging, re-classifying a component, re-parenting, flag changes, or re-wiring a flow flips it, so the [zoning block](#trust-zoning-computation) never reads "fresh" against a changed model. A boundary with several parents gives one signature per parent; a flow with several ends is signed by the min id of each. |
| **Operation signatures** — each declaring element's id + operator + product, normalised, under an `op` key present only when something declares | **Declaration-aware.** Changing an operator or product flips it. A version edit does not, and a model that declares nothing gets no `op` key. See [the fingerprint contract](./data-model.md#the-fingerprint-and-staleness-contract). |
| **Control signature** — element type and id + control id for each `(Control)-[:SUPPORTS]->(element)` pair across all four element types, signed once however many edges join them, under a `ct` key present only when some element has a control | **Control-aware.** Assigning, removing, or moving a control flips it. Control names, types, and categories are not signed, and neither are countermeasures: the snapshot stores none, and the **Techniques** tab reads its coverage facts live. |
| **Exposure score signature** — `exposureId\|score\|category`, via `HAS_EXPOSURE` across all four element types, under an `xs` key present only when the model has an exposure | **Score-aware.** Re-scoring or re-categorising a finding flips it: the score bands and the Inferred Path set-apart rule read them. |
| **Component type signature** — `componentId\|type` for every component, under a `ty` key | **Type-aware.** Retyping any component flips it: the DFD type decides which components are external entry-points, the origins of crown-jewel reachability. Before 2.6.0 only an unclassified component's type was signed. |
| **Flow class signature** — `flowId\|<class tuple>` for each class of each flow, the tuple as canonical JSON: `[classId, category, kind, tier, grantedPrivilege, proposedBy, techniqueIds, sourceExposureIds]`, the last six the Hidden Edge facts on the class edge. Under an `fc` key present only when a flow has a class | **Inferred-edge-aware.** Re-classing a flow, or changing a Hidden Edge fact, flips it: they decide what is an inferred edge and how it is labelled. |
| **Stand-in signature** — `elementId\|modelId` for each `REPRESENTS_MODEL` link from a component or boundary, under an `rm` key present only when something stands in for another model | **Stand-in-aware.** Linking or unlinking a stand-in flips it. |
| **Held-data signature** — `exposureId\|dataId` for each data item (`AFFECTS_DATA`) of each finding the platform marks `heldData` that its element handles, under an `hd` key present only when the model has any | **Held-item-aware.** The platform re-evaluates which items a held finding is about under the same finding id, and the report names those its element handles, so a change of those items flips it. An `AFFECTS_DATA` edge to an item the element does not handle is not signed. |

Names and descriptions stay unsigned by design, beyond an unclassified component's name in the zoning term, so renaming an element does not flip the fingerprint.

The design intent is **accurate staleness**: a re-disposition, re-classification, or re-wiring changes the live fingerprint so an open snapshot correctly reads stale, while a no-op model save leaves the fingerprint unchanged so the snapshot stays "fresh". The same method also returns `componentCount` and `boundaryCount`, which the snapshot carries as headline figures.

> `elementSigs` collects each element's handled Data ids first, then the exposure lists (the disposition signatures, the `[id, score, category]` tuples, and `heldSigs`, `exposureId|dataId` for each held finding's `AFFECTS_DATA` item that its element handles, `ad.id IN handled`) in one aggregation. The data items add rows, which every `DISTINCT` collect folds away. The module builds the `"<elId>|<dataId>"` pairs and the score signatures from them. An element with no `HANDLES` edge contributes nothing, so the signature set holds exactly the real handler-to-data edges, no spurious entries.

### The ledger

The ledger comes from **two statements**, `ledger` (each element's findings) and `ledgerControls` (its supporting controls), each a `UNION ALL` of one branch per element type (SecurityBoundary, Component, Data, DataFlow) keyed by the raw ids, with one `OPTIONAL MATCH` per branch. They are two reads because collecting both lists in one `WITH` would multiply each element's exposures by its controls before the `DISTINCT`. `ledgerOf` joins them by element type and id, orders the elements by type and then by id, and lists each element's findings and controls by id (ties broken by the whole tuple), never in the database's order. This is the heavy read and runs only at generate time, never on the live staleness check.

For each element it collects:

- **Findings** — every `Exposure` (`HAS_EXPOSURE`) with the fields a reviewer needs: `score`, `attackVector`, the descriptive set (`description`, `type`, `category`, `references`, `mitigationSuggestions`, `detectionMethods`, `tags`) that drives the exposure details, provenance (`createdBy`, `authoredBy`), the full disposition block (`dispositionKind`, `dispositionReason`, `dispositionedBy`, `dispositionedAt`, `dispositionStale`), and, since 2.7.0, the platform's `heldData` mark with the ids of the finding's `AFFECTS_DATA` items. Those ids are collected per element and finding first (`OPTIONAL MATCH (ex)-[:AFFECTS_DATA]->(ad:Data)`, then `collect(DISTINCT ad.id) AS aboutIds`), so a duplicate `HAS_EXPOSURE` edge still makes one row per finding, and they ride in the tuple as its last two fields (20 in all), never as a key. The list-valued properties (`mitigationSuggestions` / `detectionMethods` / `tags`) are normalised to arrays; the descriptive fields are baked into the snapshot point-in-time and sit deliberately **outside** the structural fingerprint above.
- **Supporting controls** — every `(:Control)-[:SUPPORTS]->(element)`, captured as muted "controls present" context (id, name, type, category), never as a coverage claim.

Both statements are written for **JSON-safe, engine-portable** output, and their shape is load-bearing (the comment above `ledgerBranch` records the engine behaviours it avoids):

- The element's type is a literal per branch — **no nodes-in-maps**.
- Each list is collected in a `WITH` keyed by the element alone, never by a collected list.
- Neither statement builds **a map at all**: it collects scalar tuples (`collect(DISTINCT CASE WHEN … IS NULL THEN NULL ELSE [scalars…] END)`), and `ledgerOf` builds the finding and control objects from them by index.
- Timestamps are `toString()`-ed in Cypher; graph `Integer` scores are normalized to JS numbers application-side — so the assembled document `JSON.stringify`s cleanly.

`ledgerOf(rows, controlRows, dataRows)` also takes the `dataNodes` rows. A finding marked `heldData` gains `heldData: true` and `about`: its `AFFECTS_DATA` items that its element handles, by the Data read's raw `handledBy` (so it includes elements the model graph drops), each once, in id order, with the model's name (a blank name kept as `''`). Any other finding gets neither key.

The ledger keeps every element the raw read returned, including a flow the fold leaves out of the model graph, so a finding on a malformed flow is still listed. The exact field shapes are documented in [`./data-model.md`](./data-model.md).

### The model graph

`modelGraphOf` builds the **positional** model graph — the geometry, nesting, connectivity, and declared trust-zoning the client needs to redraw the model on its map, compute boundary crossings, evaluate the declared-zone data-flow policy, and compute routes. Its structure is the shared read's **fold** (`foldGraphRows`); the report adds what the fold does not carry from its own reads, joined by id. Every list is in id order.

| From the fold | From the report's reads |
|---|---|
| Boundaries: `id`, `name`, `parentBoundaryId`, `representedModelId` | `boundaryDetails`: geometry, description, class, `zone`, `planes`, `domains`; `conduits` |
| Components: `id`, `name`, lower-cased `type`, `classId`, `className`, `crownJewel`, `boundaryId`, `representedModelId`, `underStandIn` | `componentDetails`: geometry, description, class description |
| Flows: `id`, `name`, `sourceId`, `targetId`, `sensitivities`, `hiddenEdge` | `flowDetails`: description, class, `dataItemCount` |
| `readGaps` | `dataNodes`: the whole `dataNodes` list, `handledBy` kept only for elements in the model graph |

**The fold's rules** are fixed, so the same model always folds to the same graph (the full list heads [`dt-graph-read/fold.ts`](../../../packages/dt-core/src/dt-graph-read/fold.ts)):

- **One value by a fixed rule, never by row order.** A component's `boundaryId` is the min-id parent in this model. A boundary's `parentBoundaryId` is the min-id parent among those exactly one level up. Levels are counted over kept links only: first from the roots, then from the kept boundaries whose parents were all dropped (malformed id). Such a cut-off boundary is top-level (`null`) while its own subtree keeps its nesting. Last, the parent-link loops reached from neither: each loop none of whose members has a parent outside it is cut at its min-id member, which is top-level, and levels are counted from those members together. The rest of each loop and what lies under it, other loops included, keep their nesting. A parent always sits one level above its child, so the parent links always form a forest. A represented model and a class are the min id; two class tuples with the same id are ordered by the whole tuple.
- **A flow is kept only with exactly one source and one target, two different components of the model.** Any other flow — dangling, out of the model, several ends, or a self-loop — is left out and counted in `readGaps.droppedFlows`. This replaces the earlier collect-and-take-the-head endpoint rule, which signed a malformed flow by an arbitrary end.
- **Stand-in facts.** `representedModelId` marks a component or boundary that stands in for another model; `underStandIn` marks a component with any parent that is, or sits under, a stand-in boundary.
- **Every Hidden Edge fact.** A flow with any class in the category `Hidden Edge` is a Hidden Edge flow; its facts come from the min-id Hidden Edge class (`kind`, `tier`, `grantedPrivilege`, `proposedBy`, `techniqueIds`, `sourceExposureIds`), each checked against its pattern. The category alone decides; the facts only explain a route through the edge. The report names such a flow by that class (any other flow by its min-id class).
- **Sensitivities** list each level a flow's data carries once; a handled Data whose level is null or unknown is listed as `UNCLASSIFIED`.
- **Ids.** A component, boundary or flow whose id fails `^[A-Za-z0-9_-]{1,128}$` is left out and counted in `readGaps.droppedElements`.

What the fold leaves out — malformed flows and elements, boundaries past the 50-level walk, elements with several parents — is counted in [`modelGraph.readGaps`](./data-model.md#read-gaps), which the frontend turns into [completeness flags](./frontend.md#what-the-report-could-not-see).

**Why Data nodes are gathered here at all.** A Data node is already a first-class ledger element (its exposures live in the ledger), so the `dataNodes` read deliberately does **not** re-gather its exposures. It carries only what the ledger lacks: the Data's `sensitivity`, its regulatory flags, and the ids of the Component / DataFlow / SecurityBoundary elements that `HANDLES` it. The client reverse-indexes `handledBy` to attribute data-handling to the handling element.

---

## Trust-zoning computation

After the reads, `runAnalysis` computes an **additive** trust-zoning block over the model graph and folds it into the snapshot as `zoning` (shape in [`./data-model.md`](./data-model.md)). Rather than re-implement zone logic, the module **reuses the platform's shared `dt-core` zoning engine** — the same determination the modeling side uses — so the report and the model agree on what a boundary's effective zone is.

```mermaid
flowchart LR
    MG[modelGraph<br/>flat boundaries / components / flows / dataNodes] --> ADP[graphToZoningStructure<br/>pure projection]
    ADP --> STR[nested ModelStructure<br/>+ DataFlow[] + DataItem[]]
    LOAD[loadZoningEngine<br/>runtime ESM import] --> CZ
    STR --> CZ[computeZoning]
    CZ --> EZ[effectiveZones<br/>resolveEffectiveZone]
    CZ --> FN[findings<br/>computeZoningFindings]
```

### The adapter: flat graph → nested structure

The engine consumes dt-core's nested `ModelStructure`, but the report's `modelGraph` is flat (parallel arrays of boundaries, components, flows, data nodes). `graphToZoningStructure` bridges the two as a **pure** function (dt-core *types* only, no value import), so the fiddly translation is unit-testable in isolation:

- **Rebuilds the nesting tree** — each boundary is linked under its declared parent, and each component grouped under its boundary, so the engine's ancestry walks resolve.
- **Translates vocabulary** — the graph's `UPPERCASE` sensitivity is lower-cased and `camelCase` regulatory flags become the engine's `snake_case`, because a casing miss would silently zero the asset set the engine keys on.
- **Inverts the handling topology** — `HANDLES` edges are inverted into per-holder `dataItemIds`, routed by handler type.
- **Carries each component's class** — `classId` / `className` become the component's `classData`, which the engine reads to tell a forwarding hop (a load balancer, proxy, VPN gateway, firewall or router) from a component that terminates the request, so an `external-ingress` masked by such hops is found by class.
- **Guards against corrupt nesting** — the parent chain is walked with a cycle-and-depth guard (50 levels, matching the shared read's nesting bound), so a corrupt `parentBoundaryId` can never produce a self-referential object graph. Any boundary in or leading into a cycle is attached to a synthetic root instead, guaranteeing an acyclic forest.

`computeZoning` then drives the engine over the adapted structure and returns `{ findings, effectiveZones, hiddenEdgeFlowsSetApart }`. The engine is **injected** as an argument, so the pure adapter stays testable with a real engine import while production supplies the engine through the runtime loader below.

### Hidden-edge flows in the zoning input

A hidden-edge flow is an inferred attack path an operator accepted, not a declared channel, and zoning judges the model as drawn. `graphToZoningStructure` therefore leaves every flow with a truthy `hiddenEdge` out of the flows it hands the engine, before the null-endpoint check, and counts them. The count travels to the snapshot as `zoning.hiddenEdgeFlowsSetApart`, so no zoning finding is computed from a hidden edge, and the report can say how many it set apart. The degraded empty block carries no count.

### The runtime ESM loader (CommonJS → ESM)

The module compiles to **CommonJS**, but `dt-core` is **ESM-only**. A literal dynamic `import()` would be down-emitted by the TypeScript compiler into a `require()` helper under `module: commonjs`, which throws `ERR_REQUIRE_ESM` against an ESM-only package. `loadZoningEngine` sidesteps this with a `new Function('s', 'return import(s)')` indirection that preserves a **genuine runtime `import()`** the compiler will not rewrite. The specifier is a hardcoded constant — never model or user input.

It resolves against two paths, in order:

1. **Primary — the `@dethernety/dt-core/zone-determination` ESM subpath.** This reaches the self-contained, dependency-light zoning engine directly, bypassing the package barrel's heavier UI/transport dependencies.
2. **Fallback — the `@dethernety/dt-core` barrel.** A stale build whose `package.json` predates the subpath export throws `ERR_PACKAGE_PATH_NOT_EXPORTED`; the barrel re-exports the same engine functions and is always present, so the loader falls back to it. The degradation is logged, never silent.

The loader returns only the three functions the adapter drives: `buildZoningContext`, `computeZoningFindings`, and `resolveEffectiveZone`.

### Declared effective zones, not the topological proposal

The per-boundary map the snapshot carries is the **declared effective zone** — each boundary's declared `zone` resolved through nesting inheritance (`resolveEffectiveZone`, yielding `declared` / `inherited` / `default`). It is deliberately **not** the engine's separate topological zone-tier *proposal* (`determineZoneTier`), which the report does not call. The declared zone is authoritative and administrative: the report reports it, it never recomputes or overrides it. The rationale is a load-bearing design principle — see [`./design-principles.md`](./design-principles.md). Alongside the effective zones, `computeZoningFindings` produces the advisory per-boundary coherence findings the snapshot carries in `zoning.findings`.

### The degradation guard

The whole computation is **additive and non-fatal**. Where a failed read aborts the run (compute-before-write), the zoning step is wrapped in a guard that logs the fault and degrades to an empty block `{ findings: [], effectiveZones: {} }`. A zoning problem therefore never takes down the ledger or model-graph snapshot — the report still generates. Without the zones, the frontend says that it holds none and judges no flow. On the read side, a pre-zoning snapshot that carries no `zoning` field at all is handled the same way by the frontend, which defaults it.

### Staleness folds in the zoning inputs

Because the zoning block is derived from the model, the structural [fingerprint](#computestructure--the-cheap-structural-fingerprint) folds in every input the engine reads — boundary `zone` / `planes` / `domains` and nesting, component `crownJewel`, containment and class (for an unclassified component, its name and type), data regulatory flags, declared conduit edges, and flow endpoints — so a re-zoned or re-wired model correctly reads **stale** rather than leaving a now-inconsistent zoning block reading "fresh".

---

## Who-runs-it computation

After zoning, `runAnalysis` resolves who runs each component and boundary and folds the result into the snapshot as `operation` (shape in [`./data-model.md`](./data-model.md#the-operation-block)). The logic is in `src/operation-adapter.ts`, split like the zoning adapter: the reads and the digest signatures import nothing, and `resolveOperation` takes the rules as an argument.

### The query

`OPERATION_ROWS_QUERY` (the report's `operationRows` read) takes the raw boundary and component ids the shared read returned and reads each element's `IS_INSTANCE_OF` edges. It keeps only `dethernety_operated_by`, that key's flattened list and object forms, and `dethernety_product`, and returns one row per edge that holds any of them: the element's id and those keys as pairs. The filter is in the query, so `dethernety_product_version` never reaches the module.

The rows are read once, inside the [one read transaction](#reading-the-model), and serve both the `op` term of the [fingerprint](#computestructure--the-cheap-structural-fingerprint) and the `operation` block. A failed read is not guarded: like any read, it fails the run before any write, so the prior snapshot stays, and the live `threatReportFingerprint` query errors. `computeOperation` itself only resolves the rows it is handed.

### The rules

`loadOperationRules` loads dt-core's `operatorOf` and `hostingOf` the same way [`loadZoningEngine`](#the-runtime-esm-loader-commonjs--esm) loads the zoning engine: the `@dethernety/dt-core/operation-determination` subpath first, then the barrel, with the fallback logged. `resolveOperation` gives `operatorOf` each element's zone from `zoning.effectiveZones`: a boundary's own, a component's from its boundary. It treats a boundary with a `null` `parentBoundaryId` as the model's root, which never hosts.

### When the block is `unavailable`

The block is `{ state: 'unavailable', elements: {} }`, with a logged warning, when:

- **Zoning failed.** An element's operator can fall back on its zone, so without the zones it cannot be worked out. The rules do not run.
- **The rules could not load**, or the loaded package does not have them.
- **The resolution threw** inside `computeOperation`.

In each case the report is still written. Nothing is guessed: the frontend says who runs it could not be worked out.

---

## Reading the snapshot back

`getDocument(...)` serves the persisted snapshot to the analysis-results page. The document is keyed to the `Analysis` instance, so the module reads by `analysisId`, returning the parsed snapshot under the frontend component-registry key:

```
{ "threat_report_dashboard": <SnapshotDoc> }
```

The analysis-results page resolves the first non-`metadata.*` key against the component registry to pick the component to render — so returning the snapshot under `threat_report_dashboard` (the exact key the frontend bundle registers its root component under) is what makes the right component render. The key must match the frontend registration and the `components` of `frontend/frontend-manifest.json` exactly.

Two fallbacks keep the page robust:

- **Never generated** — if the `Analysis` node carries no snapshot property, the module returns `{ generated: false }` under the same key. The component still resolves and shows its empty state rather than erroring.
- **Corrupt JSON** — if the stored document fails to parse, the module falls back to the same `{ generated: false }` signal rather than throwing.

---

## Analysis status

`getAnalysisStatus(...)` returns a static `idle` status. A report is **not a long-running run** — there is no streaming progress to report. The platform's Analyses dialog enables its **Results** action when status is `idle`, so returning `idle` keeps Results available. It also reports `hasDocument` (whether a snapshot is stored) and, as `updatedAt`, that snapshot's generation time (`''` before the first report), both from one indexed lookup of the `Analysis` node. The method is cheap and side-effect-free, which matters because it is called on every analysis listing.

---

## Model delete

The platform's model delete never deletes an `Analysis` node itself: it passes the ids of the model's analyses to each module's `onModelDeleted` hook, on its own delete transaction. The module's hook (`src/model-deleted.ts`) deletes, with their edges and snapshots, those of its analyses whose class it holds or once held (`HAS_CLASS` or `HAS_ORPHANED_CLASS`), so another module's analysis is never touched. It runs nothing for an empty list, and a retried transaction matches nothing the second time.

---

## The live staleness query

The module contributes exactly **one** custom GraphQL field through `getSchemaExtension()`:

```graphql
extend type Query {
  """Structural fingerprint of a model's current threat-report-relevant
     content (counts + element ids, hashed). Cheap; used for snapshot
     staleness detection."""
  threatReportFingerprint(modelId: ID!): String
}
```

Its resolver (registered in `getResolvers()`) delegates straight to `computeStructure` and returns the live fingerprint. This is the **live counterpart** to the fingerprint baked into a snapshot: the frontend fetches the live digest and compares it to the snapshot's stored fingerprint to detect staleness. It returns `null` when no model has the id, and `model-too-large` when the model is [over a read cap](#a-model-over-a-cap-fails-the-run), so a stored report against it reads stale. Because `computeStructure` collects scalars only, this stays a light query suitable for polling. The client-side fetch seam — including the cancel/dedup discipline that keeps only the latest answer — lives in [`./frontend.md`](./frontend.md).

### Database scoping

`getResolvers()` is called **once at startup**, and the module captures `databaseName` from the resolver context there. The no-context interface methods (`runAnalysis`, `getDocument`, `getAnalysisStatus`) use that captured name to open correctly-scoped sessions via a small private `session()` helper — falling back to the driver's default database when no name was captured. This is the seam that keeps every session pointed at the right database even though those methods receive no per-request context. The reads of a run and of the fingerprint query open their session the same way, in `READ` access mode (see [Reading the model](#reading-the-model)).

---

## Database-portability discipline

Every query in the module is written to run unchanged on **both Neo4j and Memgraph**. The disciplines that achieve this:

- **No nodes-in-maps, no map literals.** Statements collect scalar tuples; the module builds every object from them by index.
- **Scalar collects.** The structural digest collects ids and signature strings, never node objects.
- **No variable-length traversal.** The shared read walks the boundary forest one level at a time with a visited set, so a `BELONGS_TO` cycle or DAG is visited once per boundary rather than enumerated as paths; every other read is keyed by the ids it returned.
- **Aggregate each `OPTIONAL MATCH` before the next**, so they never multiply rows; where the model holds several values, the fold picks one by a fixed rule (min id) instead of `head(collect())` or row order.
- **Caps as integer literals.** Each capped read writes its limit into the Cypher (cap + 1), because a Bolt parameter arrives as a float, which Memgraph refuses in `LIMIT`.
- **Application-side hashing and normalization.** SHA-256 is computed in TypeScript; `Integer` → `number` and temporal → `string` normalization happen application-side, so nothing depends on engine-specific functions or serialization.

These constraints serve the platform's database-portability goal (see the [platform architecture overview](../README.md)) and the report's honesty contracts (see [`./design-principles.md`](./design-principles.md)).

---

## Where coverage data comes from

The threat-report backend does **not** compute MITRE coverage. Richer graded-coverage data is contributed by a sibling open-source module, **`dethernety-coverage-tools`** (declared as a manifest dependency of this module), which adds its own field to the merged GraphQL schema. The report fetches that field **client-side** at view time. When the field is absent, the module is too old or the fetch fails, the **Techniques** tab says which, and never shows a made-up all-clear. The report also reads ATT&CK's own notes on the techniques client-side, from the platform's schema; the backend has no part in that either.

The dependency exists so the platform installs `dethernety-coverage-tools` whenever the threat report is installed; the threat-report backend itself stays a pure reporting surface over its own snapshot. The coverage payload contract is documented in [`./data-model.md`](./data-model.md), and [`dethernety-coverage-tools`](../dethernety-coverage-tools/README.md) is the authority on how those facts are produced.

---

## Related documentation

| Document | Description |
|---|---|
| [`./README.md`](./README.md) | Threat Report documentation index |
| [`./architecture.md`](./architecture.md) | System overview and the snapshot lifecycle at a glance |
| [`./data-model.md`](./data-model.md) | Snapshot and coverage payload contracts (field-level) |
| [`./frontend.md`](./frontend.md) | How the tabs work over the snapshot |
| [`./design-principles.md`](./design-principles.md) | The honesty/accuracy contracts the data shapes serve |
| [Graph tools query contract](../dethernety-graph-tools/query-contract.md) | The shared model read's rules and caps, and the graph-routes engine the frontend computes reachability with |
| [DTModule Interface](../modules/DT_MODULE_INTERFACE.md) | The core module contract this module implements |
| [Module System Overview](../modules/README.md) | How modules load, register, and route |
| [Platform Architecture](../README.md) | Graph-native platform overview |
