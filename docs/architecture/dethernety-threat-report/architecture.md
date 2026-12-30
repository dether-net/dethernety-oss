# Threat Report — Architecture Overview

> What the module is, how a report comes to exist, and where the deeper docs live.

The Dethernety Threat Report is a **pure, read-only reporting `DTModule`** layered over an *existing* threat model. It adds no threat-modeling classes, runs no AI or policy evaluation, and edits nothing in the platform UI, backend, or shared packages. It mounts entirely through the platform's native analysis lifecycle: it declares one non-AI analysis class, computes a point-in-time **snapshot** of the model when the analyst runs it, persists that snapshot on the standing `Analysis` node, and renders a single Vue application over that snapshot when the analyst opens the results.

This document is the orientation layer. It covers what the module is and is not, the snapshot lifecycle end to end, the backend/frontend split and the pure-compute-libraries pattern that runs through both, the snapshot-faithful stance and what happens when a live read is missing, a component responsibility map, and a "where to go next" table into the deeper documents. It summarizes and links; it does not duplicate the field-level or tab-level detail those documents own.

---

## What the module is

The threat report turns a modeled system into an analyst-facing report without changing the platform. It speaks the platform's existing analysis contract, so it appears in a model's **Analysis** tab the same way any other analysis does, with no platform code edits.

| The module **is** | The module **is not** |
|---|---|
| A pure `DTModule` implementing the analysis interface directly | A modeling module — it contributes no Component / DataFlow / Boundary / Data / Control classes |
| A read-only reporting surface over an existing model | A writer — it has no mutation of its own; a decision on an exposure goes through the host's services |
| A point-in-time snapshot generator + a viewer over it | A live dashboard — what it shows of the model comes from the snapshot, never from a live query of the model graph |
| Self-contained: one backend class plus one Vue bundle | A platform patch — it changes no `dt-ui`, `dt-ws`, or `dt-core` code |

The report describes the **modeled** system as of a moment in time — not the running system, and not a live view of the graph. That stance is deliberate and load-bearing; the honesty contracts it enables are documented in [`./design-principles.md`](./design-principles.md).

---

## The snapshot lifecycle

A report moves through four stages: an analysis instance is **created**, a **run** computes and persists a snapshot, **opening the results** renders the Vue app over that snapshot, and **staleness** is detected by comparing a live structural fingerprint against the one baked into the snapshot.

```mermaid
sequenceDiagram
    participant User
    participant Platform as Platform (dt-ws / dt-ui)
    participant Module as Threat Report module
    participant DB as Graph DB (Bolt/Cypher)

    Note over Platform,DB: Startup — the report becomes available
    Platform->>Module: getMetadata()
    Module-->>Platform: one analysis class (type model_analysis)
    Platform->>DB: register AnalysisClass + HAS_CLASS edge

    Note over User,DB: Create — the standing Analysis node, no document yet
    User->>Platform: New Analysis → Threat Report
    Platform->>DB: wire Model-[:ANALYZED_BY]->Analysis (empty)

    Note over User,DB: Run — compute and persist a point-in-time snapshot
    User->>Platform: Generate
    Platform->>Module: runAnalysis(analysisId, classId, scope = modelId, …)
    Module->>DB: one read transaction: shared model read + report reads
    Module->>Module: fingerprint + ledger + modelGraph
    Module->>Module: compute trust-zoning (additive, degradation-guarded)
    Module->>DB: atomic SET snapshot JSON + generatedAt + fingerprint on Analysis

    Note over User,DB: Open results — render the Vue app over the snapshot
    User->>Platform: Results
    Platform->>Module: getDocument(…, analysisId)
    Module->>DB: read snapshot JSON
    Module-->>Platform: { threat_report_dashboard: SnapshotDoc }
    Platform-->>User: resolve component by key, render

    Note over User,DB: Staleness — live fingerprint vs. stored fingerprint
    User->>Platform: (report open)
    Platform->>Module: threatReportFingerprint(modelId)
    Module->>DB: recompute the cheap structural digest
    Module-->>Platform: live fingerprint
    Platform-->>User: stale if it differs from the snapshot's fingerprint
```

### Create

Picking **Threat Report** from the **New Analysis** menu wires the analysis graph — `(:Model)-[:ANALYZED_BY]->(:Analysis)` and `(:Analysis)-[:IS_INSTANCE_OF]->(:AnalysisClass)` — but writes **no document**. The standing `Analysis` node exists but is empty until a run fills it. Because the module inherits no platform-default document store, the snapshot lives or dies by the module's own write.

### Run

`runAnalysis(...)` is the "generate snapshot" step. It follows a strict **compute-before-write** ordering: in **one read transaction** it reads the model's structure through `dt-core`'s **shared model read** (`@dethernety/dt-core/graph-read`, the read the graph tools use), then the report's own reads keyed by the ids that read returned, and builds the structural fingerprint, the ledger of exposures and the positional model graph from them; then an **additive trust-zoning computation** that reuses the shared `dt-core` zoning engine to derive per-boundary declared effective zones and advisory findings, then resolves who runs each component and boundary, assembles the document, and replaces the snapshot on the `Analysis` node in a single atomic `SET` alongside its `generatedAt` timestamp and a structural `fingerprint`. If any read throws, the method throws *before* any write, so a previously good snapshot is never destroyed by a failed regeneration. That includes a model **over a read cap** (5000 components, 2000 boundaries, 10000 data flows, 2000 Hidden Edge flows, 10000 data items): the run fails with "The model is too large for the threat report … The previous report is kept." The zoning step is different — it is degradation-guarded, so a zoning fault degrades to an empty block rather than aborting the run, and the who-runs-it step degrades to an `unavailable` block the same way. The model graph is the shared read's **fold**: one value by a fixed rule where the model holds several, each flow kept only with exactly one source and one target, and what it leaves out counted in `modelGraph.readGaps` rather than hidden. The reads, the caps, the zoning computation, and their portability discipline are detailed in [`./backend.md`](./backend.md); the resulting document shape is in [`./data-model.md`](./data-model.md).

### Open results

`getDocument(...)` serves the persisted snapshot to the platform's analysis-results page under the component-registry key `threat_report_dashboard` — the exact key the frontend bundle registers its root component under. The page resolves that key against the registry and mounts the report's Vue shell over the snapshot. When no snapshot has been generated (or a stored document fails to parse), the module returns `{ generated: false }` under the same key, so the component still resolves and shows its empty state rather than erroring.

### Staleness

The module contributes exactly one custom GraphQL field, `threatReportFingerprint(modelId)`, a **live** recompute of the same cheap structural digest baked into the snapshot. The frontend fetches it and compares it to the snapshot's stored fingerprint: a mismatch means the model changed since generation, and the header says so. The digest folds in element identity plus disposition, score, sensitivity, data-handling, control, component-type, flow-class, and stand-in signatures, and, since 2.7.0 and only when the model has a finding about held data, the data items such a finding is about that its element handles, so a re-triage, a re-classification, or a control assigned or removed correctly flips the report to stale while a no-op save leaves it fresh. Because 2.6.0 adds terms, every report generated before 2.6.0 on a model with components reads stale once after the upgrade; **Recreate** clears it. A model now over a read cap answers `model-too-large`, so its stored report reads stale, never fresh. The report never silently mixes a stale snapshot with live data.

---

## Backend and frontend split

The module is two cooperating halves that meet at the snapshot.

```mermaid
graph TD
    subgraph Backend["Backend — one DTModule class"]
        RA["runAnalysis: gather + atomic SET"]
        GD["getDocument: read snapshot back"]
        FP["threatReportFingerprint: live digest"]
    end
    subgraph DB["Graph DB"]
        AN["Analysis node<br/>snapshot JSON + generatedAt + fingerprint"]
    end
    subgraph Frontend["Frontend — one Vite Vue bundle"]
        SHELL["ThreatReportShell<br/>(lifecycle, header, navigation, state)"]
        LIBS["lib/*.js<br/>logic and words"]
        VIEWS["Vue components<br/>(five tabs, element window, map)"]
        EXP["exports<br/>(printed report, data)"]
    end
    COV["gradedCoverage<br/>(sibling module)"]
    MITRE["mitreAttackTechniques<br/>(platform schema)"]

    RA --> AN
    AN --> GD
    GD --> SHELL
    FP --> SHELL
    COV --> SHELL
    MITRE --> SHELL
    SHELL --> LIBS
    LIBS --> VIEWS
    LIBS --> EXP
```

- **Backend** ([`./backend.md`](./backend.md)) is a single TypeScript class implementing the `DTModule` interface directly. Its whole job is to read a model into a snapshot, persist it, serve it back, and answer the live fingerprint query. It makes no access decisions — authorization is owned upstream by the platform's JWT guard and the session-scoping driver.
- **Frontend** ([`./frontend.md`](./frontend.md)) is a single Vite-bundled Vue 3 application registered into the host UI. It renders the snapshot in five tabs and an element window, switching between them in place (the report has no routes of its own). It borrows the host's Vue runtime rather than shipping its own, and reaches the graph only through the host's single data-access seam.

### The pure-compute-libraries + thin-components pattern

The pattern that runs through both halves is the separation of **pure compute** from **thin presentation**.

- On the **backend**, the structural fingerprint is hashed in TypeScript (sorted ids, SHA-256) rather than by a graph-engine function, every query returns scalar fields only, and the model graph is folded by fixed rules in TypeScript — so the same snapshot is produced on either supported database.
- On the **frontend**, the analytical rules live in plain JavaScript libraries (`lib/*.js`): no Vue, no network, no DOM. They take the snapshot (and the live coverage facts and ATT&CK notes) and return view models. The words are in a file of their own (`strings.js`), shared by the tabs and the printed report. Routes are computed by `dt-core`'s **graph-routes engine** (`@dethernety/dt-core/graph-routes`), bundled into the frontend and run in the browser over the snapshot's model graph; `reachability.js` keeps the report's own view models around it. The Vue components render those view models and emit intents. All counting, grouping, and the honesty rules live in the libraries, where they are unit-tested against fixtures.

This is what lets the report claim its calibration is *verified* rather than merely intended: each rule is a pure function with a test, not logic scattered through markup.

---

## Snapshot-faithful, with graceful degradation

Two stances define how the report behaves at the edges.

**Snapshot-faithful.** What the tabs say about the model is computed over the persisted snapshot. The report shows the model as it stood at generation time and never presents a stale report as fresh: staleness is detected structurally (the fingerprint) and said in the header, over every tab. A decision made in the report since then is laid over the screen and counted, and exporting waits until the report is made again.

**Graceful degradation.** Two optional reads enrich the report: graded MITRE coverage facts from the sibling [`dethernety-coverage-tools`](../dethernety-coverage-tools/README.md) module, and ATT&CK's own notes on the techniques from the platform's schema. When the facts are missing, the **Techniques** tab says why: the module is not installed, it is too old, or the read failed. The rest of the report is unaffected, and no empty or all-clear table stands in for the missing data. When the notes could not be read, the tab says that too. The same rule, that missing evidence is not a failure and not good news either, covers a host without the finding services (no action is offered) and a failed fingerprint read (nothing is claimed about freshness). A trust-zoning fault at generate time leaves an empty zoning block rather than failing the run, and the report then says that it holds no zones instead of finding no broken rule. Who runs each element shows no default: an `unavailable` block, or a snapshot from before 2.2.0 with no block, says so.

**Gaps are flagged, never hidden.** What the model read left out — malformed flows and elements, boundaries deeper than 50 levels, elements in several boundaries — is counted in the snapshot (`modelGraph.readGaps`), said in the header over every tab, and carried in both exports. A route computation that the in-browser step budget stops is said to be **not worked out**, never "no route".

---

## Component and responsibility map

| Layer | Component | Responsibility | Authority doc |
|---|---|---|---|
| Backend | `DethernetyThreatReportModule` | Declare the analysis class; gather + persist the snapshot; serve it back; answer the live fingerprint query | [`./backend.md`](./backend.md) |
| Persistence | `Analysis` node properties | Hold the snapshot JSON, its `generatedAt`, and its structural `fingerprint` | [`./data-model.md`](./data-model.md) |
| Shared dt-core code | `@dethernety/dt-core/graph-read`, `@dethernety/dt-core/graph-routes` | The shared model read and its fold (backend); the graph-routes engine the routes are computed with (frontend) | [Graph tools query contract](../dethernety-graph-tools/query-contract.md) |
| Enrichment | `dethernety-coverage-tools` (`gradedCoverage`) | Produce graded, element-scoped, disposition-agnostic MITRE coverage facts | [`../dethernety-coverage-tools/README.md`](../dethernety-coverage-tools/README.md) |
| Enrichment | `mitreAttackTechniques` (platform schema) | ATT&CK's own notes on the techniques: the parent technique and the mitigations | [`./data-model.md`](./data-model.md#attcks-notes-on-the-techniques) |
| Frontend shell | `ThreatReportShell` | Normalize the document; make the report; hold the navigation, each tab's state and the decisions made since; pass decisions to the host's services | [`./frontend.md`](./frontend.md) |
| Frontend logic | `lib/*.js` | The pure, tested rules: what is open, routes, crossings, declared-zone data-flow policy, techniques, one element, completeness | [`./frontend.md`](./frontend.md) · [`./design-principles.md`](./design-principles.md) |
| Frontend tabs | Start here, Exposures, Routes, Zone rules, Techniques | Show one part of the report each | [`./frontend.md`](./frontend.md#the-tabs) |
| Shared building blocks | `ElementWindow`, `PlaceMap` | One element in a window over any tab; the model's own layout with what is selected | [`./frontend.md`](./frontend.md#the-element-window) |
| Exports | `reportHtml.js`, `reportJson.js` | The printed report, through the platform's report kit, and the data for scripts | [`./frontend.md`](./frontend.md#exports) |

### The tabs at a glance

| Tab | What it shows |
|---|---|
| **Start here** | Four statements on where the model stands (open exposures, crown jewels, broken zone rules, controls), and the places to look at first, in the order of the drawing. It gives no total score and no rank. |
| **Exposures** | Every exposure, open or set aside, with its details. This is where decisions are made. |
| **Routes** | Flow routes over the graph-routes engine: how a crown jewel can be reached, how two components are connected, and what one component can reach. Its wording rests on the **basis rule**: flow routes, never attack paths (see [Principle 6](./design-principles.md#principle-6--flow-routes-never-attack-paths)). |
| **Zone rules** | The data flows that cross a boundary. Which boundaries a flow leaves and enters comes from nesting alone; the verdict comes from the zones, domains, planes and approved channels the operator declared. |
| **Techniques** | The MITRE ATT&CK techniques the open exposures name, what is recorded against each, and what ATT&CK suggests. Needs `dethernety-coverage-tools`. |

An element's name in any of the last four tabs opens the **element window** over that tab: what the report knows about one component, data flow, boundary or data item. The **map** draws a place, a flow, a route or an element on the model's own layout; **Start here**, **Routes**, **Zone rules** and the element window share it.

---

## Where to go next

| Document | Read it for |
|---|---|
| [`./backend.md`](./backend.md) | How the module mounts, how it reads the model (the shared model read, its caps, one read transaction), the atomic snapshot write, the live fingerprint query, and the database-portability discipline. |
| [`./frontend.md`](./frontend.md) | How the bundle integrates with the host, the layers, data flow and state, each tab, the element window and the map, the routes engine, and the exports. |
| [`./data-model.md`](./data-model.md) | The field-level contracts: the `SnapshotDoc`, the ledger, the model graph, the graded coverage payload, ATT&CK's notes, and the join keys that tie them together. |
| [`./design-principles.md`](./design-principles.md) | Why the report is built to under-claim — the honesty and accuracy contracts, mapped to the code. |
| [`./README.md`](./README.md) | The documentation index and a one-glance summary of the module. |

---

## Related documentation

| Document | Description |
|---|---|
| [`../dethernety-coverage-tools/README.md`](../dethernety-coverage-tools/README.md) | The sibling module that produces the graded MITRE coverage facts |
| [Graph tools query contract](../dethernety-graph-tools/query-contract.md) | The shared model read and the graph-routes engine the report builds on |
| [Module System Overview](../modules/README.md) | How modules load, register, and route through the platform |
| [DTModule Interface](../modules/DT_MODULE_INTERFACE.md) | The core module contract this module implements |
| [Platform Architecture](../README.md) | The graph-native platform overview |
| [Glossary](../../GLOSSARY.md) | Platform-wide terminology |
