# Threat Report — Data Model

> The field-level data contracts the Threat Report renders over.

The Threat Report renders over a single **persisted snapshot document** that is computed once, at generate time, and stored as a JSON property on the standing analysis node. Everything the report shows about *what the model contained* — every element, every finding, every disposition, the positional layout — is read from that snapshot, so the report is a faithful point-in-time record rather than a live view of the graph. Two live sources are layered on top: **graded MITRE coverage facts** contributed by the sibling `dethernety-coverage-tools` module, joined to the snapshot ledger by exposure id, and **ATT&CK's own notes** on the techniques those facts name, joined by technique id. This document is the authority for the shape and meaning of all three; other documents in this set link here rather than re-listing fields.

## What this document covers

- [The data sources](#the-data-sources) — the persisted snapshot, the live coverage facts and ATT&CK's notes, and how they relate.
- [SnapshotDoc](#snapshotdoc) — the top-level persisted document, including its empty-state form.
- [The ledger](#the-ledger) — elements, findings, and supporting controls (`LedgerElement` / `LedgerFinding` / `LedgerControl`).
- [The model graph](#the-model-graph) — positional boundaries, components, flows, and data nodes, including each boundary's declared trust-zoning, the stand-in facts, and the [read gaps](#read-gaps).
- [Hidden-edge flows and set-apart findings](#hidden-edge-flows-and-set-apart-findings) — how the snapshot marks an inferred attack path, and which findings stay out of every total.
- [The zoning block](#the-zoning-block) — the computed per-boundary declared effective zones and advisory zoning findings.
- [The operation block](#the-operation-block) — who runs each component and boundary, resolved and frozen at generate time.
- [The graded coverage payload](#the-graded-coverage-payload) — the live, disposition-agnostic coverage facts.
- [ATT&CK's notes on the techniques](#attcks-notes-on-the-techniques) — the parent and the mitigations of each technique.
- [The fingerprint and staleness contract](#the-fingerprint-and-staleness-contract) — what the structural fingerprint covers.
- [Join keys and invariants](#join-keys-and-invariants) — the identifiers that tie the shapes together.

Cross-references: snapshot gathering and persistence is in [backend.md](./backend.md); how these shapes are consumed and rendered is in [frontend.md](./frontend.md); the end-to-end lifecycle is in [architecture.md](./architecture.md); the accuracy goals these fields exist to serve are in [design-principles.md](./design-principles.md). For platform-wide terminology, see the [glossary](../../GLOSSARY.md).

---

## The data sources

Three shapes feed the report, with deliberately different freshness.

| | **Snapshot document** | **Graded coverage payload** | **ATT&CK's notes** |
|---|---|---|---|
| Origin | This module, at generate time | Sibling `dethernety-coverage-tools` module | The platform's own MITRE data |
| Freshness | Frozen point-in-time | Fetched live when the report opens and after each run | Fetched after each coverage read, cache first |
| Persistence | Stored on the analysis node | Not persisted by this module | Not persisted by this module |
| Disposition awareness | Carries each finding's disposition | Disposition-agnostic | None: the same for every model |
| Optional? | Always present once generated | Absent when the providing module is not deployed | Absent without coverage facts, or when the read failed |

The snapshot is the spine. The coverage payload is an *enrichment* joined onto it by exposure id, and the notes are joined onto that by technique id. Without the coverage payload, the **Techniques** tab says why, the **Exposures** tab names no techniques, and the rest of the report is unaffected.

```mermaid
graph LR
  subgraph SnapshotDoc["SnapshotDoc (persisted, point-in-time)"]
    L["ledger<br/>LedgerElement[]"]
    G["modelGraph<br/>boundaries / components / flows / dataNodes"]
    Z["zoning<br/>effectiveZones / findings"]
    O["operation<br/>state / elements"]
    FP["fingerprint"]
  end
  COV["gradedCoverage<br/>(live, disposition-agnostic)"]
  NOTES["mitreAttackTechniques<br/>(live, the same for every model)"]
  LIVE["threatReportFingerprint<br/>(live)"]

  G -- "element ids == ledger element ids" --> L
  COV -- "exposureId == finding.id" --> L
  G -- "dataNode.handledBy == element ids" --> L
  Z -- "effectiveZones keyed by boundary id" --> G
  O -- "elements keyed by boundary and component id" --> G
  NOTES -- "attack_id == techniqueId" --> COV
  LIVE -. "compared for staleness" .-> FP
```

---

## SnapshotDoc

The top-level persisted document. It is serialized to a JSON string and stored on the analysis node; on read it is parsed back into this shape. Every field is JSON-safe — the gathering queries normalize graph-engine integers to plain numbers and timestamps to ISO strings, so no graph-native integer or temporal objects ever reach the document.

| Field | Type | Meaning |
|---|---|---|
| `generated` | `boolean` | `true` for a real snapshot; `false` is the empty-state signal (see below). |
| `modelId` | `string?` | The model the snapshot was computed over (the analysis scope). |
| `modelName` | `string?` | The model's name when the snapshot was generated, read from the `Model` node and frozen with the snapshot; the export prints it on the cover. Not part of the [fingerprint](#the-fingerprint-and-staleness-contract), so renaming the model does not make a report stale. Absent on a snapshot from before 2.3.0 and when the name is blank; the export then shows the model id. The name is read in the run's one read transaction, so since 2.6.0 a failed read fails the run rather than leaving the name out. |
| `generatedAt` | `string?` | ISO timestamp of when the snapshot was generated. |
| `fingerprint` | `string?` | The structural digest captured at generate time. See [the fingerprint contract](#the-fingerprint-and-staleness-contract). |
| `componentCount` | `number?` | Count of components the model read returned at generate time. |
| `boundaryCount` | `number?` | Count of security boundaries the model read returned at generate time. |
| `ledger` | `LedgerElement[]?` | The ledger — every element with its findings and supporting controls. See [the ledger](#the-ledger). |
| `modelGraph` | `ModelGraph?` | The positional model graph — boundaries, components, flows, and data nodes. See [the model graph](#the-model-graph). |
| `zoning` | `{ findings: ZoningFinding[]; effectiveZones: Record<boundaryId, EffectiveZone>; hiddenEdgeFlowsSetApart?: number }?` | The computed trust-zoning block — per-boundary **declared effective zones**, advisory zoning findings, and the count of hidden-edge flows left out of the zoning input. See [the zoning block](#the-zoning-block). Absent on snapshots generated before this field existed (the frontend defaults it). |
| `operation` | `OperationBlock?` | Who runs each component and boundary, frozen at generate time. See [the operation block](#the-operation-block). Absent on a snapshot from before 2.2.0, which the frontend says rather than showing a default. |

### Empty state

An analysis instance that has never been generated yields the minimal form:

```json
{ "generated": false }
```

The reader returns this same shape whenever no snapshot has been persisted or a stored document fails to parse, so the report component always resolves and can render its empty state rather than erroring.

---

## The ledger

The ledger (`SnapshotDoc.ledger`) is the record of what is exposed: one entry per model element, each carrying its findings and its supporting controls, gathered in full at generate time. The frontend aggregates and presents it with pure functions — no further graph access — feeding **Start here**, **Exposures**, the element window, and the exposures on flows and boundaries that **Zone rules** and **Routes** show.

### LedgerElement

One model element with its findings and supporting controls.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Element id. Matches the corresponding `modelGraph` element id and the `handledBy` references. |
| `name` | `string` | Display name (empty string when unnamed). |
| `type` | `'Component' \| 'DataFlow' \| 'SecurityBoundary' \| 'Data'` | Which kind of element this is, derived from the node's label. |
| `findings` | `LedgerFinding[]` | The element's findings (exposures), in id order. Empty when the element has none. |
| `supportingControls` | `LedgerControl[]` | Controls attached to this element, in id order; read apart from the findings and joined by element. Context only — never a coverage claim. |

All four element kinds are first-class ledger entries. `Data` elements appear here with their own findings and the controls applied to them (their exposures are not duplicated into the model graph's data nodes); the model graph contributes only the sensitivity and handling topology the ledger does not carry.

### LedgerFinding

One finding (an exposure) on an element — the fields a reviewer needs, including the full disposition record.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Finding id. **This is the join key to the coverage payload** (`coverage.exposureId === finding.id`). |
| `name` | `string` | Display name (empty string when unnamed). |
| `score` | `number \| null` | The platform's 0–10 (CVSS-like) exposure score. `null` means unknown — the report treats it as `unknown`, never as low. A presentation sort/group aid only, never a single risk verdict. |
| `attackVector` | `string \| null` | The finding's attack vector, when recorded. |
| `description` | `string \| null` | The exposure's own free-text description. Shown in the exposure details and the printed report (see [frontend.md](./frontend.md#exposures)); `null` when the model records none. |
| `type` | `string \| null` | Exposure type classifier, when recorded. |
| `category` | `string \| null` | Exposure category classifier, when recorded. |
| `references` | `string \| null` | External references (URLs, CVE IDs) as free text, when recorded. Rendered as plain text, never as a clickable link. |
| `mitigationSuggestions` | `string[]` | Class-authored *suggested* mitigations for the exposure **type** — **not** controls applied to this element, and never a coverage claim. Empty array when none. |
| `detectionMethods` | `string[]` | Suggested ways this exposure would be detected. Empty array when none. |
| `tags` | `string[]` | Filtering/grouping labels. Empty array when none. |
| `createdBy` | `string \| null` | Provenance: `'USER'` or `'SYSTEM'`. **`null` is treated as `SYSTEM`** (legacy-data rule): any value other than `'USER'` resolves to `SYSTEM`. |
| `authoredBy` | `string \| null` | Identifier of the author, when recorded. |
| `dispositionKind` | `string \| null` | The structured disposition decision. `null` means undispositioned; any other value names the kind (see below). **A finding is *live* when this is `null` or `AFFIRMED`.** |
| `dispositionReason` | `string \| null` | The written reason accompanying a disposition. |
| `dispositionedBy` | `string \| null` | Who recorded the disposition. |
| `dispositionedAt` | `string \| null` | ISO timestamp of when the disposition was recorded. |
| `dispositionStale` | `boolean \| null` | `true` when the disposition is flagged for review because the element changed after the decision was set. |
| `heldData` | `true`, optional | Since 2.7.0: present, and `true`, only on a finding about data its element holds, which the platform marks `heldData`. Absent on any other finding, and on every finding before 2.7.0, which reads as not held. |
| `about` | `{ id: string; name: string }[]`, optional | Since 2.7.0, on a held finding only: the data items it is about (`AFFECTS_DATA`) that its element handles, by the Data read's raw `handledBy`, each once, in id order, named as the model names them (a blank name kept as `''`). |

**Findings about held data.** Any finding without the platform's `heldData` mark has neither `heldData` nor `about`, so its snapshot is byte-identical to 2.6.0's. The exposure details list all of a held finding's items, the printed report names up to three beside the element and counts the rest, and the search in **Exposures** finds the finding by the same line. The report offers no **Customize** on such a finding (see [frontend.md](./frontend.md#decisions)).

**Live vs. dispositioned.** A finding is *live* when `dispositionKind` is `null` or `AFFIRMED`: a person confirmed that it applies, so it stays open. Every open count, every severity and every technique state is about live findings. Dispositioned findings are never dropped: they are listed as set aside and still counted.

**Lifecycle.** The report derives it when it is shown and never stores it:

| Lifecycle | When |
|---|---|
| `pending` | No disposition on a `SYSTEM` finding, or `AFFIRMED` without a recorded actor |
| `confirmed` | `AFFIRMED` with a recorded actor, or no disposition on a `USER` finding |
| `disposed` | Any other kind |

**Disposition kinds.** `dispositionKind`, when present, takes one of the platform's disposition kinds, surfaced with these labels:

| Kind | Label |
|---|---|
| `NOT_APPLICABLE` | Not Applicable |
| `FALSE_POSITIVE` | False Positive |
| `COMPENSATING_CONTROL` | Compensating Control |
| `RISK_ACCEPTED` | Risk Accepted |
| `WAIVED` | Waived |
| `SUPERSEDED` | Superseded |
| `AFFIRMED` | Affirmed (the one kind that keeps a finding live) |

An unrecognized kind is shown verbatim rather than dropped.

**Score bands.** The report buckets `score` into presentation bands as a sort/group aid only: `critical` (≥ 9), `high` (≥ 7), `medium` (≥ 4), `low` (below 4), and `unknown` (`null` or not a number).

**Descriptive fields are snapshot-baked.** `description` / `type` / `category` / `references` / `mitigationSuggestions` / `detectionMethods` / `tags` are captured into the snapshot at generation time alongside the rest of the ledger — so the exposure details are frozen point-in-time with the report and travel into the data export, rather than being fetched live. `type` and `tags` are only in the data export; the report does not show them. A snapshot generated before these fields existed carries `null` or empty values for them, and the details leave those parts out. These fields are **not** part of the structural-staleness [fingerprint](./backend.md) (they are descriptive metadata, not a structural signal), so editing an exposure's description does not by itself flag the snapshot stale.

### LedgerControl

A control attached to an element. Shown as muted "controls present" context. It is **never** a coverage claim — whether a control actually addresses a modeled threat is determined entirely by the [graded coverage payload](#the-graded-coverage-payload), not by this presence.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Control id. |
| `name` | `string` | Display name (empty string when unnamed). |
| `type` | `string \| null` | Control type, when recorded. |
| `category` | `string \| null` | Control category, when recorded. |

---

## The model graph

The model graph (`SnapshotDoc.modelGraph`) is the positional, structural view captured at generate time — the same as-of-generation model as the ledger, read in the same transaction. It reproduces the hand-laid canvas layout for the map and supplies the structural input for the boundary-crossings engine, zoning, the operation block and the routes. These are computed by pure functions over this graph joined with the ledger, so no separate posture query is needed: the ledger already carries each element's findings and supporting controls, reused for on-flow and crossed-boundary posture.

Its structure is the **fold** of dt-core's shared model read (see [backend.md](./backend.md#the-model-graph)): where the model holds several values, one is kept by a fixed rule (the min id), never by row order; a flow is kept only with exactly one source and one target; and what is left out is counted in `readGaps`. Every list is in id order.

```
ModelGraph
├── boundaries : ModelGraphBoundary[]
├── components : ModelGraphComponent[]
├── flows      : ModelGraphFlow[]
├── dataNodes  : ModelGraphDataNode[]
└── readGaps   : ReadGaps   (absent before 2.6.0, read as none)
```

### ModelGraphBoundary

A security boundary with its canvas geometry, nesting parent, and declared trust-zoning.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Boundary id (matches the ledger element id). |
| `name` | `string` | Display name. |
| `positionX` | `number \| null` | Parent-relative X position on the canvas. |
| `positionY` | `number \| null` | Parent-relative Y position on the canvas. |
| `width` | `number \| null` | Boundary width. |
| `height` | `number \| null` | Boundary height. |
| `parentBoundaryId` | `string \| null` | The enclosing boundary, or `null` for a top-level boundary. With several parents, the min-id parent among those exactly one level up, with levels counted over kept links only, from the model's top-level boundaries and then from boundaries whose parents the read all left out (malformed id): the outermost parent, then the lowest id. A boundary whose parents were all left out is top-level, while its own subtree keeps its nesting. Last, the parent-link loops neither reaches: each loop none of whose members has a parent outside it is cut at its lowest-id member, which is top-level, and levels are counted from those members together. The rest of each loop and what lies under it, other loops included, keep their nesting. A boundary with several parents is counted in `readGaps.multiParent`. |
| `representedModelId` | `string \| null` | The model this boundary stands in for (min id when several), or `null`. Absent before 2.6.0, read as `null`. |
| `zone` | `string \| null` | The boundary's **declared** trust zone — one of `UNTRUSTED`, `PUBLIC`, `EXPOSED`, `INTERNAL`, `RESTRICTED`, `VENDOR`. **`null` means the zone is not declared here and is inherited** from the nearest ancestor that declares one (this is the raw declaration, not the resolved effective zone — see [the zoning block](#the-zoning-block)). |
| `planes` | `string[]` | The boundary's declared operational planes (`WORKLOAD`, `MANAGEMENT`). Empty when untagged. |
| `domains` | `string[]` | The boundary's declared business-domain tags (free text). Empty when untagged. |
| `conduits` | `{ peerId: string; direction: 'OUTBOUND'; justification: string \| null }[]` | The boundary's declared approved channels to peer boundaries. Gathered **`OUTBOUND`-canonical** — one record per declared crossing, on the source side (the inbound mirror is re-derived, never stored, to avoid double-counting). Empty when none is declared. |

The parent-relative geometry lets the map reproduce the layout faithfully, and `parentBoundaryId` defines the nesting forest. That same nesting drives the boundary-crossings engine, which walks each element's ancestor stack to decide which trust boundaries a flow crosses.

The four zoning fields (`zone`, `planes`, `domains`, `conduits`) are the operator's **declared** trust-zoning intent. They feed two consumers: at generate time they are projected into the dt-core zoning engine to compute the [zoning block](#the-zoning-block); at render time the frontend reads `planes`, `domains` and `conduits` raw, beside the zones of that block, to drive the per-flow declared-zone data-flow policy (see [frontend.md](./frontend.md#zone-rules)). They are declared intent, never a proven or enforced permission.

### ModelGraphComponent

A component with its canvas geometry, data-flow-diagram type, parent boundary, and crown-jewel flag.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Component id (matches the ledger element id). |
| `name` | `string` | Display name. |
| `type` | `string \| null` | The data-flow-diagram type, **lower-cased**. `external_entity` marks where outside comes in; the printed diagram gives each type its own shape (e.g. `process`, `store`, `external_entity`). |
| `positionX` | `number \| null` | Parent-relative X position. |
| `positionY` | `number \| null` | Parent-relative Y position. |
| `width` | `number \| null` | Component width. |
| `height` | `number \| null` | Component height. |
| `boundaryId` | `string \| null` | The boundary the component belongs to, or `null` for an orphan with no parent boundary. With several parents in this model, the min-id one; the component is then counted in `readGaps.multiParent`. |
| `crownJewel` | `boolean` | `true` when the component is flagged as a crown jewel (a high-value asset). Normalized so only an explicit true value is `true`. |
| `representedModelId` | `string \| null` | The model this component stands in for (min id when several), or `null`. Absent before 2.6.0, read as `null`. |
| `underStandIn` | `boolean` | `true` when any parent boundary is, or sits under, a boundary that stands in for another model. Absent before 2.6.0, read as `false`. |

A component with a `representedModelId`, or with `underStandIn`, is a **stand-in**: **Routes** marks it on a route ("stands in for another model; the routes inside it are not shown"), because what lies inside the represented model is not traversed.

### ModelGraphFlow

A flow rendered as a component-to-component edge, with the data sensitivities it carries.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Flow id (matches the ledger element id). |
| `name` | `string` | Display name. |
| `sourceId` | `string` | Source component id. |
| `targetId` | `string` | Target component id, different from `sourceId`. |
| `sensitivities` | `string[]` | The sensitivity levels of the Data the flow handles, each once, in the order `PUBLIC`, `INTERNAL`, `CONFIDENTIAL`, `RESTRICTED`, `UNCLASSIFIED`. A handled Data whose level is null or unknown is listed as `UNCLASSIFIED`. (Before 2.6.0, null levels were dropped instead.) |
| `dataItemCount` | `number` | Total count of data items carried by the flow. |
| `hiddenEdge` | `HiddenEdgeFacts \| null` | Set when the flow's class is in the category `Hidden Edge`: the flow is an inferred attack path an operator accepted, not a declared flow. `null` on an ordinary flow. See [Hidden-edge flows and set-apart findings](#hidden-edge-flows-and-set-apart-findings). |

**A flow is in the model graph only when it is well-formed:** exactly one source and one target, two different components of this model. Any other flow is left out and counted in `readGaps.droppedFlows`; its findings stay in the ledger.

**The count/sensitivity distinction matters.** `dataItemCount` and the highest *known* level in `sensitivities` together encode three states the boundary-crossings engine treats differently:

| `dataItemCount` | Known level in `sensitivities` | Meaning |
|---|---|---|
| `0` | none | No data in motion on this flow. |
| `> 0` | at least one | Classified data in motion. |
| `> 0` | none (`[]`, or only `UNCLASSIFIED`) | Data in motion, but **unclassified** — carried data exists, none of it carries a sensitivity. |

The third row is distinct from the first: it is data moving across a boundary that nobody has classified, which the engine treats as a signal rather than as "no data".

### ModelGraphDataNode

A `Data` node with its author-asserted sensitivity and the elements that handle it. This block exists to supply the sensitivity and handling topology the ledger does not carry; a `Data` node's own findings still come from its first-class ledger entry and are not duplicated here.

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | Data id (matches the ledger element id). |
| `name` | `string` | Display name. |
| `sensitivity` | `string \| null` | The author-asserted sensitivity level. **`null` means unclassified** — never coerced to a level, and not the same as the lowest level. |
| `handledBy` | `string[]` | Ids of the elements (components, flows, or boundaries) that handle this data. |

**`handledBy` powers the element window's data relations in both directions.** The frontend reverse-indexes `handledBy` so that, per element, it can list the data that element handles; and for each handled data id it joins back to that data's own ledger entry for the data's findings. That entry's `supportingControls` are the controls applied to the data node itself; they are not credited to the elements that handle it, nor are the handlers' controls credited to the data. Reading the field forward gives "which elements handle this data"; reverse-indexing it gives "which data does this element handle". Only elements in the model graph are listed.

### Read gaps

`modelGraph.readGaps` counts what the model read left out of the model graph, so the report can say so instead of presenting a partial graph as the whole model. Its shape is dt-core's `ReadGaps` (the [query contract's *Gaps*](../dethernety-graph-tools/query-contract.md#gaps) defines the same counts):

| Field | Type | Meaning |
|---|---|---|
| `droppedFlows` | `number` | Flows left out because they do not have exactly one source and one target, two different components of this model (dangling, out of the model, several ends, or a self-loop). |
| `droppedElements` | `number` | Components, boundaries and flows left out because they have no id, or an id outside `^[A-Za-z0-9_-]{1,128}$`. |
| `boundaryDepthCut` | `number` | Boundaries first seen deeper than the 50 levels the read follows. They, and everything inside them, are not read. |
| `multiParent` | `string[]` | Ids of components and boundaries with several parents in this model, sorted. Each keeps one parent by a fixed rule (a component: the boundary with the lowest id; a boundary: its outermost parent, then the lowest id), so crossings and zones follow that one. |

Zero everywhere means nothing was left out, never that the model is complete. The frontend turns each non-zero kind into a flag in the report's header (a warning; for elements in several boundaries, information, as nothing is lost) and in both exports (`readGapFlags`, see [frontend.md](./frontend.md#what-the-report-could-not-see)). The ledger and the fingerprint are built from every element the read returned, so an element counted here still has its findings listed.

### Snapshots from before 2.6.0

A snapshot generated before 2.6.0 has no `representedModelId`, `underStandIn` or `readGaps`. The frontend reads it through `routeGraphOf` ([`src/route-graph.ts`](../../../modules/dethernety-threat-report/src/route-graph.ts)) with the same rules where it can: a missing `representedModelId` is `null` and a missing `underStandIn` is `false` — so stand-ins under-report until the report is regenerated — and missing read gaps are none. A flow in such a snapshot whose ends are not two different components of the snapshot is left out of reachability, as the shared read would have done. `readGapFlags` flags such flows apart, as `read-unroutable-flows` (the dropped flows `completenessOf` counts beyond those the snapshot recorded): reachability does not see them, the boundary crossings still read them, and regenerating the report reads the model again. On such a snapshot with components, `readGapFlags` also adds the information flag `read-gaps-unrecorded`: what the read left out was not recorded, and stand-ins are not marked.

---

## Hidden-edge flows and set-apart findings

A **hidden edge** is an inferred attack path an operator accepted, recorded in the model as a data flow whose class is in the category `Hidden Edge` (see the [hidden-edges analysis contract](../dethernety-hidden-edges/analysis-contract.md)). The snapshot marks it on the flow; the report includes it in reachability, excludes it from the checks that judge the model as drawn, and sets its own findings apart from every total.

### HiddenEdgeFacts

`ModelGraphFlow.hiddenEdge` is decided by the flow's **class category alone** at generate time: a flow with any class in the category `Hidden Edge` is a hidden edge. It carries what the edge records about itself on the relation to its min-id Hidden Edge class, so a route through it can be explained. The shape is dt-core's `HiddenEdgeFacts`; the shared read keeps every fact:

| Field | Type | Meaning |
|---|---|---|
| `kind` | `string \| null` | The edge's `hidden_edge_kind` (`remote-service`, `credential-reuse`, `credential-capture`, `host-escape`) |
| `tier` | `string \| null` | The edge's `tier`: how firmly the model's facts supported it when it was proposed (`high`, `medium`, `low`) |
| `grantedPrivilege` | `string \| null` | The edge's `granted_privilege`: what an attacker holds at its target (`none`, `user`, `admin`, `system`) |
| `proposedBy` | `string \| null` | The edge's `proposed_by` |
| `techniqueIds` | `string[]` | The edge's `technique_ids`: ATT&CK technique ids (sub-technique ids included), at most 10 |
| `sourceExposureIds` | `string[]` | The edge's `source_exposure_ids`: the exposures it was inferred from, at most 50 |

`kind`, `tier`, `grantedPrivilege` and `proposedBy` are `null` when the edge does not record them or the value does not match `^[a-z0-9-]{1,32}$`; the id lists keep only entries that match their pattern (the rules are in the [query contract, *The model read*](../dethernety-graph-tools/query-contract.md#the-model-read)). The frontend reads any truthy `hiddenEdge` as a hidden edge, so a snapshot that holds `hiddenEdge: true`, or only the first three facts, is still read as one, with the missing facts as `null` or empty. A snapshot generated before the field existed has no `hiddenEdge` on any flow, so every flow in it reads as ordinary until the report is regenerated.

### The set-apart rule

A finding is **set apart** when its `category` is `Inferred Path` **and** it sits on a flow whose `hiddenEdge` is set. Both halves must hold: an `Inferred Path` finding on any other element counts like any other finding, and an ordinary finding on a hidden-edge flow counts too.

Set-apart findings describe the route the edge records, which the findings it was inferred from already count. They stay in the snapshot's `ledger` unchanged; the frontend marks them (`setApart: true`, see [frontend.md](./frontend.md#hidden-edges-in-the-report)) and leaves them out of every severity and count total, posture, and coverage count, reporting **one count**, `inferredPathSetApart`, beside those totals.

| Rule | What it covers |
|---|---|
| **Included and labelled** | Routes: a hidden-edge flow is part of the routes, and a route that uses one is marked |
| **Excluded and counted** | The boundary crossings, the declared-zone data-flow policy and the zoning block: these judge the model as drawn. `coverageMatrix.js` also leaves the controls on such a flow out of its structural gaps, defense-in-depth count and mismatches |
| **Set apart and counted** | The edge's `Inferred Path` findings, in every total |

---

## The zoning block

The zoning block (`SnapshotDoc.zoning`) is the computed trust-zoning view, produced at generate time by projecting the model graph into the shared dt-core zoning engine (see [backend.md](./backend.md)). It carries two things: a per-boundary map of **declared effective zones**, and a list of advisory zoning findings.

```
zoning
├── effectiveZones          : Record<boundaryId, EffectiveZone>
├── findings                : ZoningFinding[]
└── hiddenEdgeFlowsSetApart : number   (absent on older snapshots and on the degraded empty form)
```

**Hidden-edge flows are not zoning input.** A flow whose `hiddenEdge` is set is an inferred attack path, not a declared channel, so it is left out of the flows the zoning engine reads, and `hiddenEdgeFlowsSetApart` counts how many were left out.

The block **graceful-degrades to the empty form** `{ findings: [], effectiveZones: {} }` — a zoning fault at generate time never takes down the ledger or model graph — and is **absent entirely** on a snapshot generated before this field existed. In both cases the frontend defaults it, so the pure engines never see `undefined`. A report without zones would make every flow look allowed, so the report says that it holds none and judges no flow (`zonesKnown`, see [frontend.md](./frontend.md#zone-rules)).

### EffectiveZone

`effectiveZones` maps each boundary id to the **declared effective zone** — the operator's declared `zone` resolved through nesting inheritance. It is keyed by boundary id (the synthetic traversal root is excluded).

| Field | Type | Meaning |
|---|---|---|
| `zone` | `'UNTRUSTED' \| 'PUBLIC' \| 'EXPOSED' \| 'INTERNAL' \| 'RESTRICTED' \| 'VENDOR'` | The resolved effective zone for the boundary. |
| `source` | `'declared' \| 'inherited' \| 'default'` | How the zone was resolved: **declared** on the boundary itself, **inherited** from an ancestor, or the **default** (`INTERNAL`) when no ancestor declares one. |
| `from` | `string?` | Present only when `source === 'inherited'` — the ancestor boundary id whose declared zone was inherited. |

**Declared, not proposed.** This is deliberately the *declared* effective zone (`resolveEffectiveZone`), resolved by walking the nesting chain to the nearest declared `zone`. It is **not** the engine's separate topological zone-tier *proposal* (`determineZoneTier`), which the report does not use. The declared zone is authoritative and administrative: the report reports it, never recomputes or overrides it (see [design-principles.md](./design-principles.md)).

The distinction from `ModelGraphBoundary.zone` matters: that field is the **raw declaration** (`null` ⇒ not declared here), whereas `effectiveZones[id].zone` is the **resolved** value every boundary gets after inheritance.

### ZoningFinding

`findings` is the list of coherence findings the engine derives — each an advisory, per-boundary observation about the declared zoning, not a per-flow verdict.

| Field | Type | Meaning |
|---|---|---|
| `kind` | `'unclassified' \| 'under-protected' \| 'mgmt-plane' \| 'external-ingress' \| 'flow-channel' \| 'cross-tier-domain'` | The finding category. |
| `boundaryId` | `string` | The boundary the finding is about (matches a model-graph / ledger boundary id). |
| `detail` | `string` | Human-readable description of the observation. |
| `severity` | `'info' \| 'warning'` | Advisory severity — never a score. |
| `peerId` | `string?` | For the conduit-dependent kinds (`external-ingress`, `flow-channel`), the peer boundary id of the crossing or channel. Undefined for the conduit-independent kinds. |
| `via` | `string[]?` | For an `external-ingress` crossing reached only through forwarding hops (load balancers, proxies, VPN gateways, firewalls, routers — recognised by the component's class, or by an unclassified process's name), the forwarder names in order. Undefined otherwise. |
| `viaIds` | `string[]?` | The ids of those forwarders, in the same order. |

The frontend renders a subset of these — the four per-boundary conduit-independent kinds (`unclassified`, `under-protected`, `mgmt-plane`, `cross-tier-domain`) — as un-scored notes in the **Zone settings** list of **Zone rules**. The crossing-oriented kinds (`external-ingress`, `flow-channel`) are **not** re-rendered from the block, because the per-flow declared-zone policy (over `effectiveZones` and the planes, domains and conduits in `modelGraph`) already covers those crossings at flow granularity (see [frontend.md](./frontend.md)). A masked `external-ingress` (one with `via`) is carried in the snapshot but not rendered either; the per-flow policy judges each of its hops as its own flow.

---

## The operation block

The operation block (`SnapshotDoc.operation`) says who runs each component and boundary, as resolved at generate time by dt-core's operation rules over the operator and product each element's class edges declare (see [backend.md](./backend.md#who-runs-it-computation)). It states a declaration and how it was decided, never a judgement, and it does not hold the version.

| Field | Type | Meaning |
|---|---|---|
| `state` | `'resolved' \| 'unavailable'` | `unavailable` means who runs each element could not be worked out. `elements` is then empty and the frontend shows no operator. |
| `elements` | `Record<elementId, ElementOperation>` | One entry per boundary and component in `modelGraph` when `resolved`. |

### ElementOperation

| Field | Type | Meaning |
|---|---|---|
| `operator` | `{ party: 'CUSTOMER' \| 'VENDOR'; source: 'declared' \| 'invalid' \| 'zone' \| 'default' }` | Who runs the element's own software, and how that was decided. `zone` is `VENDOR` read from a `VENDOR` effective zone; `invalid` and `default` are `CUSTOMER`. |
| `product` | `string?` | The declared product: trimmed, in Unicode NFC, at most 200 characters. Absent when none is declared. |
| `hosting` | `{ boundaryId: string; name: string; party: 'CUSTOMER' \| 'VENDOR'; source: 'declared' \| 'invalid' }?` | Components only: the direct parent boundary, when it carries a value. The name is frozen with the report, and renaming a boundary does not make a report stale, as with other names in the snapshot: the only names the fingerprint holds are those of unclassified components. Absent when the parent declares nothing or is the model's root. |
| `drawnComponents` | `number?` | Boundaries only, when declared as `VENDOR` and not the model's root: the number of components drawn directly in it. |

**Absent versus unavailable.** A snapshot from before 2.2.0 has no `operation`, and the report asks to be recreated. `{ state: 'unavailable', elements: {} }` is a current report that could not resolve the block, and the report says that. Neither shows a default operator.

---

## The graded coverage payload

The `gradedCoverage(modelId)` query is contributed to the merged GraphQL schema by the sibling `dethernety-coverage-tools` module and returns the coverage facts as a **JSON-encoded string**. The report fetches it live, parses it, and layers its own honesty rules on top — the disposition filter, the tier-segregated bucketing, the detect-only reduction, and the no-percentage presentation all live in the report, not in the payload. The payload itself is **disposition-agnostic**: it states which techniques each exposure maps to and how well each is covered, as a fact about the exposure, regardless of any disposition.

The shape below is the contract this report consumes; [`dethernety-coverage-tools`](../dethernety-coverage-tools/README.md) is the authority on how these facts are produced (the tier queries, the element-support join, and the prevent/detect derivation).

**Absence is a normal state.** When `dethernety-coverage-tools` is not deployed the `gradedCoverage` field is not in the schema; the server refuses the query and the report reads that as `absent`. An empty answer, a parse failure or any other error is `failed`, facts from a module before version 2 are `incompatible`, and a superseded request is ignored. In each case the **Techniques** tab says which it is; the report never shows a made-up empty or all-covered table (see [frontend.md](./frontend.md#the-live-reads)).

### Parsed shape

| Field | Type | Meaning |
|---|---|---|
| `modelId` | `string` | The model the coverage was computed over. |
| `generatedAt` | `string` | When the coverage facts were produced. |
| `exposures` | `CoverageExposure[]` | Per-exposure coverage facts (see below). |
| `techniques` | `Record<string, { name, description }>` | A top-level, deduped map of ATT&CK technique id → human-readable name and description, for the **Techniques** tab and the technique dialog. Always present (it holds one entry per technique referenced anywhere in `exposures`, so the full description is not repeated per exposure). |
| `meta` | `CoverageMeta` | Producer metadata, always emitted (see below). |

#### CoverageMeta

Always present on the payload. It carries producer-side roll-up counts; the report never renders these as a coverage percentage or a single "Covered: N".

| Field | Type | Meaning |
|---|---|---|
| `exposureCount` | `number` | Number of exposures in `exposures[]`. |
| `softExposureCount` | `number` | How many of those are soft (no ATT&CK mapping). |
| `coveredPairsByTier` | `Record<'DIRECT' \| 'INDIRECT_MITIGATION' \| 'INDIRECT_D3FEND', number>` | Distinct `(exposure, technique)` pairs covered at each tier. |
| `countermeasuresByTier` | `Record<'DIRECT' \| 'INDIRECT_MITIGATION' \| 'INDIRECT_D3FEND', number>` | Distinct countermeasures contributing a covering edge at each tier. |
| `inferredPathSetApart` | `number` | Distinct `Inferred Path` exposures on hidden-edge flows the producer left out of `exposures` and every count above. The report adds any such exposure the live facts still carry, and gives the sum as one count. Absent from an older coverage module; the report reads it as `0`. |

#### CoverageExposure

| Field | Type | Meaning |
|---|---|---|
| `exposureId` | `string` | The exposure this fact is about. **Equals the ledger `finding.id`** — the join key. |
| `elementId` | `string` | The element the exposure sits on (matches a ledger / model-graph element id). |
| `elementKind` | `string` | The element's kind (`Component`, `DataFlow`, `SecurityBoundary`, or `Data`). |
| `soft` | `boolean` | `true` when the exposure has no ATT&CK mapping — nothing can be said about what is recorded against it, so it is only counted. |
| `techniques` | `CoverageTechnique[]` | The ATT&CK techniques this exposure maps to. |

#### CoverageTechnique

| Field | Type | Meaning |
|---|---|---|
| `techniqueId` | `string` | ATT&CK technique id. |
| `tactics` | `{ id, name, order }[]` | The technique's ATT&CK tactics: tactic id (e.g. `TA0005`), name, and 0-based ATT&CK matrix position (`999` when unknown), sorted by `order`, then `id`. The report groups and filters by `id`, labels by `name`, and orders by `order`; it holds no tactic list of its own. See [`Tactic`](../dethernety-coverage-tools/coverage-facts.md#tactic). |
| `covered` | `boolean` | Whether any covering edge exists for this technique. |
| `tiers` | `CoverageTier[]` | The graded covering edges (see below). Empty means uncovered. |

#### CoverageTier

A single covering edge, graded by how directly it applies and what defensive function it performs.

| Field | Type | Meaning |
|---|---|---|
| `tier` | `'DIRECT' \| 'INDIRECT_MITIGATION' \| 'INDIRECT_D3FEND'` | How directly the edge covers the technique, strongest first. |
| `function` | `'PREVENT' \| 'DETECT'` | The defensive function the edge performs. |
| `countermeasureIds` | `string[]` | Ids of the countermeasures contributing this edge. |
| `controlIds` | `string[]` | Ids of the parent controls of those countermeasures. |

The report reduces these tiers in two ways. The payload carries only the raw graded edges.

- **The Techniques tab** judges each element by itself and takes the worst one for the technique. An `INDIRECT_D3FEND` edge alone is only a loose link, whatever its function (see [frontend.md](./frontend.md#techniques)).
- **The data export** reduces a technique to its strongest tier and to `PREVENT` (any `PREVENT` edge at any tier), `DETECT_ONLY` (only other edges) or `UNCOVERED` (none).

---

## ATT&CK's notes on the techniques

The report asks the platform's schema for the techniques the coverage facts name:

```graphql
query ThreatReportTechniqueNotes($ids: [String!]!) {
  mitreAttackTechniques(where: { attack_id: { in: $ids } }) {
    attack_id
    parentTechnique { name }
    mitigations { attack_id name }
  }
}
```

`fetchTechniqueNotes` turns the answer into a map by technique id:

| Field | Type | Meaning |
|---|---|---|
| `parentName` | `string \| null` | The parent of a sub-technique, shown before its name ("Valid Accounts: Cloud Accounts"). `null` for a technique without a parent. |
| `mitigations` | `{ id, name }[]` | ATT&CK's mitigations for it, by name. The report leaves out `M1055`, "Do Not Mitigate". |

This is ATT&CK's general advice, the same for every model, and never a control in place. When it could not be read the map is `null`, and the report says so instead of showing a technique as if ATT&CK listed nothing.

---

## The fingerprint and staleness contract

The structural fingerprint is a cheap digest of a model's report-relevant content. The snapshot stores the fingerprint as of generation; the report fetches the *live* fingerprint via the `threatReportFingerprint(modelId)` query and compares the two — a mismatch means the model changed since the snapshot was generated, which drives the staleness signal.

The digest is computed in the module (sorted ids, hashed) so it is independent of any graph-engine hash function, and it folds in exactly the inputs the report renders:

- **Element identity** — the ids of every boundary, component, data flow, and data element.
- **Exposure disposition signatures** — each finding's id plus its disposition kind and stale flag, so disposing, clearing, or stale-flipping a finding changes the fingerprint while a no-op save does not.
- **Data sensitivity** — each data element's id paired with its sensitivity, so re-classifying data flips the fingerprint instead of leaving a now-misclassified snapshot reading "fresh".
- **Handling edges** — each element-handles-data relationship, so re-wiring which element handles a data element flips the fingerprint.
- **Zoning inputs** — every input the zoning engine reads: each boundary's `zone` / `planes` / `domains` and its nesting parent, each component's `crownJewel` flag, containing boundary and class (for an unclassified component, its name and type), each data element's regulatory flags, each declared conduit edge, and each flow's endpoints. Re-zoning, re-tagging, re-classifying a component (or renaming or retyping an unclassified one), re-parenting, or re-wiring the model therefore flips the fingerprint, so a re-computed zoning block never reads "fresh" against a changed model.
- **Operation signatures (conditional)** — the `op` key, present only when at least one element declares an operator or a product. See below.
- **Control signatures (conditional)** — the `ct` key, present only when at least one element has a control: one `ElementType:elementId|controlId` signature per control on each boundary, component, data flow, and data element (the element keyed as the ledger keys it), from the `SUPPORTS` edges the ledger's controls read returns. A pair is signed once, however many `SUPPORTS` edges join it, and the list is sorted. Assigning, removing, or moving a control therefore flips the fingerprint. Control names, types, and categories are not signed, as element and finding names are not. Countermeasures are not in the term: the snapshot stores none, and the [graded coverage payload](#the-graded-coverage-payload) is fetched live, so it is always current.
- **Exposure scores (conditional, since 2.6.0)** — the `xs` key, present only when the model has an exposure: one `exposureId|score|category` signature per exposure. The score bands and the Inferred Path set-apart rule read them, so re-scoring or re-categorising a finding flips the fingerprint.
- **Component types (conditional, since 2.6.0)** — the `ty` key, present when the model has a component: one `componentId|type` signature per component. The DFD type decides which components are external entry-points, the origins of crown-jewel reachability. Before 2.6.0 only an unclassified component's type was signed.
- **Flow classes (conditional, since 2.6.0)** — the `fc` key, present only when a flow has a class: one `flowId|<class tuple>` signature per class of each flow, the tuple as canonical JSON, `[classId, category, kind, tier, grantedPrivilege, proposedBy, techniqueIds, sourceExposureIds]`. The last six are the Hidden Edge facts on the class edge; they decide what is an inferred edge and how it is labelled.
- **Stand-ins (conditional, since 2.6.0)** — the `rm` key, present only when a component or boundary stands in for another model: one `elementId|modelId` signature per `REPRESENTS_MODEL` link.
- **Held-data items (conditional, since 2.7.0)** — the `hd` key, present only when the model has a finding about held data: one `exposureId|dataId` signature per data item (`AFFECTS_DATA`) of each finding the platform marks `heldData` that its element handles, the items the report names. The platform re-evaluates which items such a finding is about under the same finding id, so a change of those items flips the fingerprint; an `AFFECTS_DATA` edge to an item the element does not handle is not signed.

Names and descriptions stay unsigned by design, beyond an unclassified component's name in the zoning term, so renaming an element does not flip the fingerprint.

The `op` key holds one signature per declaring element, sorted: the JSON array `[id, operator, product]`, over **normalised values**, with `''` for the one it does not declare.

- `operator` is the value as dt-core's `readOperator` reads it: `CUSTOMER`, `VENDOR`, or `invalid`. An absent, `null`, or empty-string value is no declaration.
- `product` is trimmed, in Unicode NFC, and cut to 200 characters. A value that is only whitespace is no declaration.

| Change to the model | Effect on the fingerprint |
|---|---|
| An operator or product changes, or is cleared | Moves |
| A value is stored another way that reads the same | Does not move |
| A version changes | Does not move: the query never reads it |
| Nothing declares | No `op` key: the operation term adds nothing |

A report from before 2.2.0 reads stale once after the upgrade, on every model with components, whether or not the model declares: its digest was taken without the components' classes in the zoning term. Recreating it clears the mark and adds `operation`. The module normalises the values itself rather than importing dt-core, so the staleness query cannot fail on a dynamic import; a test holds that reading to dt-core's.

**Since 2.6.0** the signatures are built from the shared model read's raw rows — every element the read returned, including any the model graph leaves out. The terms the earlier Cypher built keep their values, but 2.6.0 adds terms, so every report generated before 2.6.0 on a model with components reads stale once after the upgrade. **Recreate** clears it.

| Case | Fingerprint |
|---|---|
| A model with components | Gains the `ty` term, and `xs`, `fc` or `rm` when it has exposures, classed flows or stand-ins. Its report reads stale once after the upgrade; recreating it clears that. |
| A flow with several sources or targets | Signed by the min id of each end, where it was signed by an arbitrary one. Such a model's report reads stale once after the upgrade; recreating it clears that. |
| A model where any element has a control | Gains the `ct` term. Its report reads stale once after the upgrade, because its stored digest was taken without the term; recreating it clears that. |
| A model with a finding about held data (since 2.7.0) | Gains the `hd` term. Its report reads stale once after the upgrade; recreating it shows the items. A model with no such finding hashes exactly as before. |
| A model over one of the [read caps](./backend.md#a-model-over-a-cap-fails-the-run) | `model-too-large`. No report can be generated from it, so a stored report reads stale, never fresh. |

The digest collects scalar ids and signatures only — never the full ledger — so the live staleness check stays light enough to poll. The query mechanics are documented in [backend.md](./backend.md); the rationale for treating freshness this way is in [design-principles.md](./design-principles.md).

---

## Join keys and invariants

These identifier relationships tie the shapes together. They hold because the ledger, the model graph, and the fingerprint all come from the same shared model read, in one read transaction, at generate time: the ledger and the fingerprint from every element it returned, the model graph from its fold.

| Join | Relationship | Used by |
|---|---|---|
| `coverage.exposures[].exposureId` ↔ `ledger.findings[].id` | One-to-one on exposure id | **Techniques**, the technique names in **Exposures**, the coverage block of the data export |
| ATT&CK notes `attack_id` ↔ `coverage.techniques` keys | At most one note per technique | The mitigations and parent names in **Techniques** |
| `modelGraph` element ids ↔ `ledger` element ids | Every model-graph element is in the ledger; the ledger may also hold elements the fold left out (counted in `readGaps`) | The routes, the map, and the exposures on flows and crossed boundaries |
| `dataNode.handledBy[]` ↔ `ledger` / `modelGraph` element ids | Many-to-many handling topology | The data relations in the element window (both directions), and what a flow carries in **Zone rules** |
| `zoning.effectiveZones` keys ↔ `modelGraph.boundaries[].id` | Keyed by boundary id | **Zone rules**, and the zone in the element window |
| `operation.elements` keys ↔ `modelGraph.boundaries[].id`, `modelGraph.components[].id` | Keyed by boundary or component id | Who runs it, in the element window, the exposure details and the printed report |

**Invariants worth relying on:**

- The model-graph element set is a subset of the ledger element set. An element in the ledger but not in the model graph was left out by the fold and is counted in `modelGraph.readGaps`; its findings are still listed, and the read-gap flags say the graph-based views do not see it.
- A coverage exposure with no matching ledger finding is newer than the snapshot, since coverage is live. **Techniques** counts it as added since the report was made; the coverage block of the data export counts it as live.
- The coverage payload is the **only** source of exposure→technique mappings; the ledger carries none. An exposure with no coverage entry therefore shows no technique information rather than a false "no techniques".
- Control *presence* in the ledger and control *coverage* in the payload are independent: a supporting control that covers none of its element's modeled threats is a real, surfaced state, not a contradiction.
