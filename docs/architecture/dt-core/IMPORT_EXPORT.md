# Import/Export

## Table of Contents
- [Overview](#overview)
- [Model Formats](#model-formats)
- [Schema Package](#schema-package)
- [Export Process](#export-process)
- [Import Process](#import-process)
- [ID Mapping](#id-mapping)
- [Boundary Zoning and Conduits](#boundary-zoning-and-conduits)
- [Data Item Controls](#data-item-controls)
- [Link Values](#link-values)
- [Protection Facts](#protection-facts)
- [Resolution Strategies](#resolution-strategies)
- [Progress Tracking](#progress-tracking)
- [Error Handling](#error-handling)
- [Validation](#validation)

## Overview

The import/export functionality enables threat model portability, backup, and migration between Dethernety instances.

**Source Files:**
- Monolithic Export: `packages/dt-core/src/dt-export/dt-export.ts`
- Monolithic Import: `packages/dt-core/src/dt-import/dt-import.ts`
- Split Export: `packages/dt-core/src/dt-export/dt-export-split.ts`
- Split Import: `packages/dt-core/src/dt-import/dt-import-split.ts`
- Schema definitions: `packages/dt-core/src/schemas/`

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Import/Export Data Flow                             │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  ┌─────────────────────┐                    ┌─────────────────────┐     │
│  │    Source Model     │                    │   Target Instance   │     │
│  │   (Graph Database)  │                    │   (Graph Database)  │     │
│  └──────────┬──────────┘                    └──────────▲──────────┘     │
│             │                                          │                │
│             ▼                                          │                │
│  ┌─────────────────────┐                    ┌─────────────────────┐     │
│  │  DtExport /         │                    │  DtImport /         │     │
│  │  DtExportSplit      │                    │  DtImportSplit      │     │
│  └──────────┬──────────┘                    └──────────▲──────────┘     │
│             │                                          │                │
│             ▼                                          │                │
│  ┌──────────────────────┐            ┌──────────────────────┐          │
│  │  Monolithic Format   │    OR      │  Split-File Format   │          │
│  │  (single JSON file)  │            │  (multiple files)    │          │
│  └──────────────────────┘            └──────────────────────┘          │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Model Formats

Two serialization formats are supported. Both represent the same data and can be converted between each other.

### Monolithic Format (v1 compatible)

A single JSON file containing the entire model with inline attributes. This is the original format, backward-compatible with v1 exports.

```json
{
  "name": "My Model",
  "defaultBoundary": {
    "id": "boundary-1",
    "name": "Root",
    "components": [ ... ],
    "boundaries": [ ... ],
    "attributes": { ... }
  },
  "dataFlows": [ ... ],
  "dataItems": [ ... ],
  "modules": [ ... ]
}
```

**Use `MonolithicModel` type** — see `packages/dt-core/src/schemas/model.schema.ts`.

### Split-File Format (v2)

Multiple files designed for git-friendly workflows and AI agent updates. Attributes are stored separately to reduce merge conflicts and keep diffs focused.

```
model-directory/
├── manifest.json        # Model metadata and file references
├── structure.json       # Hierarchy (boundaries + components, no attributes)
├── dataflows.json       # Data flow connections
├── data-items.json      # Data classification items
└── attributes/          # Element attributes (per-element files in type subfolders)
    ├── boundaries/
    │   └── {elementId}.json
    ├── components/
    │   └── {elementId}.json
    ├── dataFlows/
    │   └── {elementId}.json
    └── dataItems/
        └── {elementId}.json
```

**Use `SplitModel` type** — see `packages/dt-core/src/schemas/model.schema.ts`.

### Converting Between Formats

```typescript
import { monolithicToSplit, splitToMonolithic } from 'dt-core/schemas'

// Convert monolithic → split
const splitModel = monolithicToSplit(monolithicModel)

// Convert split → monolithic
const monolithicModel = splitToMonolithic(splitModel)
```

---

## Schema Package

All type definitions and validation logic live in `packages/dt-core/src/schemas/`:

| File | Purpose |
|------|---------|
| `common.schema.ts` | Shared types (`UUID`, `ComponentType`, `ClassReference`, `Attributes`, etc.) |
| `manifest.schema.ts` | `ModelManifest`, `FileReferences`, `DEFAULT_FILE_NAMES` |
| `structure.schema.ts` | `ModelStructure`, `StructureBoundary`, `StructureComponent`, hierarchy utilities |
| `dataflows.schema.ts` | `DataFlow`, validation, adjacency list builder |
| `data-items.schema.ts` | `DataItem`, usage analysis, orphan detection |
| `attributes.schema.ts` | `ConsolidatedAttributesFile`, `ElementAttributes`, merge/get/set utilities |
| `model.schema.ts` | `MonolithicModel`, `SplitModel`, conversion functions, `validateMonolithicModel` |
| `index.ts` | Re-exports all types and functions |

### Key Types

```typescript
// Monolithic format
interface MonolithicModel {
  id?: UUID | null
  name: string
  description?: string
  defaultBoundary: MonolithicBoundary
  dataFlows?: MonolithicDataFlow[]
  dataItems?: MonolithicDataItem[]
  modules?: ModuleReference[]
}

// Split format
interface SplitModel {
  manifest: ModelManifest
  structure: ModelStructure
  dataFlows: DataFlow[]
  dataItems: DataItem[]
  attributes: ConsolidatedAttributesFile
}

// Manifest (root of split format)
interface ModelManifest {
  schemaVersion: '2.0.0'
  format: 'split' | 'monolithic'
  model: ModelMetadata
  files?: FileReferences
  modules: ModuleReference[]
  checksum?: string
  exportedAt?: string
}
```

---

## Export Process

### Monolithic Export — DtExport

```typescript
class DtExport {
  constructor(apolloClient: ApolloClient<NormalizedCacheObject>)

  exportModel(modelId: string): Promise<ExportedModel>
  exportAndDownload(modelId: string, filename?: string): Promise<void>
}
```

### Split Export — DtExportSplit

```typescript
class DtExportSplit {
  constructor(apolloClient: ApolloClient<NormalizedCacheObject>)

  exportModelToSplit(modelId: string): Promise<SplitModel>
}
```

Internally, `DtExportSplit` calls `DtExport.exportModel()` to get the monolithic data, then converts it to split format using `monolithicToSplit()`.

### Export Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          Export Steps                                    │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  1. Fetch Model                                                         │
│     └── dtModel.getModelData({ modelId })                               │
│         └── Returns: model metadata, default boundary                   │
│                                                                         │
│  2. Process Data Items                                                  │
│     └── For each data item:                                             │
│         ├── Fetch class data                                            │
│         └── Fetch instantiation attributes                              │
│                                                                         │
│  3. Process Boundary Hierarchy                                          │
│     └── Recursively process defaultBoundary:                            │
│         ├── Enrich boundary with class data                             │
│         ├── Process nested components                                   │
│         │   ├── Fetch class data                                        │
│         │   ├── Fetch attributes                                        │
│         │   └── Fetch represented model (if any)                        │
│         └── Process nested boundaries (recursive)                       │
│                                                                         │
│  4. Process Data Flows                                                  │
│     └── For each data flow:                                             │
│         ├── Fetch class data                                            │
│         ├── Fetch instantiation attributes                              │
│         └── Resolve data item references                                │
│                                                                         │
│  5. Include Modules                                                     │
│     └── Add module references with IDs and names                        │
│                                                                         │
│  6. Clean Output                                                        │
│     └── Remove __typename fields                                        │
│                                                                         │
│  For split format:                                                      │
│  7. Separate attributes from structure into ConsolidatedAttributesFile  │
│  8. Build manifest with file references                                 │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Import Process

### Monolithic Import — DtImport

```typescript
class DtImport {
  constructor(apolloClient: ApolloClient<NormalizedCacheObject>)

  importModel(jsonData: any, options?: ImportOptions): Promise<ImportResult>
}

interface ImportOptions {
  folderId?: string
  onProgress?: (progress: ImportProgress) => void
  controlResolution?: 'lenient' | 'strict'  // default 'lenient'; see Strict Control Resolution
}

interface ImportResult {
  success: boolean
  model?: Model
  errors: ImportError[]
  warnings: string[]
  progress: ImportProgress
  resolvedControls?: Record<string, { id: string, name: string }[]>  // strict, on success only
  unresolvedControls?: UnresolvedControl[]  // lenient; see Control Resolution
  reconcile?: ReconcileResult  // absent when the reconcile failed; see Held-data findings
}
```

### Split Import — DtImportSplit

```typescript
class DtImportSplit {
  constructor(apolloClient: ApolloClient<NormalizedCacheObject>)

  importSplitModel(
    splitModel: SplitModel,
    options?: ImportSplitOptions
  ): Promise<ImportSplitResult>
}

interface ImportSplitOptions extends ImportOptions {
  validateBeforeImport?: boolean  // default: true
}

interface ImportSplitResult extends ImportResult {
  idMapping: Map<string, string>  // reference ID → server ID
}
```

`DtImportSplit` validates the split model, converts it to monolithic format via `splitToMonolithic()`, then delegates to `DtImport.importModel()`. It returns the ID mapping so callers (e.g., the MCP server) can update source files with server-generated IDs.

### Import Steps (8 Total)

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          Import Steps                                    │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  Step 1: Validation (12.5%)                                             │
│  └── Validate JSON structure                                            │
│      ├── Check required fields (name, defaultBoundary)                  │
│      └── Validate data types and references                             │
│                                                                         │
│  Step 2: Create Model (25%)                                             │
│  └── Create new model with resolved modules                             │
│      ├── Resolve module IDs (by ID → by name → default)                 │
│      └── dtModel.createModel({ name, description, modules, folderId })  │
│                                                                         │
│  Step 3: Setup Default Boundary (37.5%)                                 │
│  └── Configure the auto-created default boundary                        │
│      ├── Get default boundary ID from created model                     │
│      ├── Map JSON boundary ID → created boundary ID                     │
│      ├── Update boundary properties                                     │
│      └── Resolve and set boundary class                                 │
│                                                                         │
│  Step 4: Create Hierarchy (50%)                                         │
│  └── Recursively process boundaries and components                      │
│      ├── Create nested boundaries                                       │
│      │   ├── Resolve class IDs                                          │
│      │   ├── Set attributes                                             │
│      │   └── Map old ID → new ID                                        │
│      └── Create components                                              │
│          ├── Resolve class IDs                                          │
│          ├── Set attributes                                             │
│          ├── Link represented model (if any)                            │
│          └── Map old ID → new ID                                        │
│                                                                         │
│  Step 5: Create Data Flows (62.5%)                                      │
│  └── Create edges between components                                    │
│      ├── Resolve source/target IDs using mapping                        │
│      ├── Resolve class IDs                                              │
│      ├── Set attributes                                                 │
│      └── Map old ID → new ID                                            │
│                                                                         │
│  Step 6: Create Data Items (75%)                                        │
│  └── Create data classifications                                        │
│      ├── Resolve class IDs                                              │
│      ├── Resolve controls and connect them at create                    │
│      ├── Link to elements using mapped IDs                              │
│      └── Map old ID → new ID                                            │
│                                                                         │
│  Step 7: Associate Controls (87.5%)                                     │
│  └── Process deferred control associations                              │
│      ├── Lenient: id → exact name → unique case-insensitive name        │
│      ├── Strict: link from the preflight snapshot (before Step 2)       │
│      └── Link controls to elements                                      │
│                                                                         │
│  Step 8: Complete (100%)                                                │
│  └── Return result with model, errors, warnings                         │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## ID Mapping

During import, original IDs are mapped to newly created IDs:

```typescript
// Internal state
private idMapping: Map<string, string> = new Map()

// Usage during hierarchy creation
const originalBoundaryId = jsonBoundary.id      // e.g., "boundary-123"
const createdBoundary = await dtBoundary.createBoundaryNode(...)
const newBoundaryId = createdBoundary.id        // e.g., "uuid-abc-def"

this.idMapping.set(originalBoundaryId, newBoundaryId)

// Later: resolve references
const dataFlow = jsonData.dataFlows[0]
const sourceId = this.idMapping.get(dataFlow.source.id)  // Resolves to new ID
const targetId = this.idMapping.get(dataFlow.target.id)
```

### Mapping Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           ID Mapping                                     │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  JSON Data                          Created Elements                    │
│  ──────────                         ────────────────                    │
│                                                                         │
│  boundary-001 ─────────────────────▶ uuid-aaa-111                       │
│       │                                  │                              │
│       └── component-001 ───────────▶ uuid-bbb-222                       │
│       └── component-002 ───────────▶ uuid-ccc-333                       │
│       └── boundary-002 ────────────▶ uuid-ddd-444                       │
│               │                          │                              │
│               └── component-003 ───▶ uuid-eee-555                       │
│                                                                         │
│  dataflow-001 ─────────────────────▶ uuid-fff-666                       │
│    source: component-001 ──────────▶ uuid-bbb-222 (resolved)            │
│    target: component-002 ──────────▶ uuid-ccc-333 (resolved)            │
│                                                                         │
│  dataitem-001 ─────────────────────▶ uuid-ggg-777                       │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

`DtImportSplit` exposes the ID mapping in its result, enabling callers to update source files with server-generated IDs after import.

---

## Boundary Zoning and Conduits

A boundary's **zoning intent** (`zone` / `domains` / `planes`) and its declared **conduit** edges round-trip through import, update, and export **clobber-safe** — a model that carries no zoning imports and exports cleanly, and a re-sync neither invents zoning nor duplicates conduit edges. The field shapes are in [Domain Model — Boundary Zoning](./DOMAIN_MODEL.md#boundary-zoning); the trust-model semantics are in [dethereal/TRUST_ZONING.md](../dethereal/TRUST_ZONING.md); this section covers only how they are threaded through the serialization paths.

**Source files:** `dt-import/dt-import.ts`, `dt-update/dt-update.ts` (mutable re-sync), `dt-export/dt-export-split.ts`, and the `DUMP_MODEL_DATA` selection in `dt-model/dt-model-gql.ts`.

### The wire selection

`DUMP_MODEL_DATA` (used by `getModelData`, which feeds both export and the update baseline) selects `zone`, `domains`, `planes`, and the `outboundConduitsConnection` / `inboundConduitsConnection` edge reads on **both** the default boundary and every descendant boundary. Every zoning-carrying read therefore comes from the same selection.

### Zoning scalars (zone / domains / planes)

The three scalars ride the boundary create and update passes:

- On **import**, they are passed at boundary creation, and a follow-up boundary update writes them for the auto-created default boundary. Both `DtImport` and `DtUpdate` **guard** the write: a boundary that declares none of `zone` / `domains` / `planes` incurs no extra mutation (`boundaryData.zone !== undefined || domains !== undefined || planes !== undefined`), so a zoneless model produces no spurious zoning writes.
- The values reach the graph through [`DtBoundary.updateBoundaryNode`](./GRAPHQL_OPERATIONS.md#dtboundary), whose **partial-update semantics** emit a `{ set }` for a scalar only when its key is present on the node data. An absent key leaves the field untouched; an explicit `null` / `[]` still writes (a deliberate clear/inherit). This is what protects the controls/data-item association passes — which rebuild node data without zoning — from clobbering fields the boundary already carries.

### Conduits — a dedicated final pass

Conduits reference peer boundaries by `peerId`, and a peer is frequently created *later* in the hierarchy walk. So conduit writes are **not** interleaved with boundary creation; they run in a single pass (`associateConduitsWithBoundaries`) **after every boundary exists and every id is mapped**:

- **Import** runs the pass after the hierarchy, data items, and controls are in place (it is folded into the final step rather than adding a numbered step). Its baseline is empty — every surviving edge is a fresh `connect`.
- **Update** runs the pass after every boundary is created/updated/mapped and **before** orphan deletion (a conduit peer that is about to be deleted must not be connected). Its baseline is the fetched **server** state, flattened per boundary via `flattenConduits`, so an unchanged edge is **not** re-connected.

Both paths write **OUTBOUND-canonical**: `prepareConduitsForWrite` keeps only the OUTBOUND end of each physical edge (translating each `peerId` through the id mapping and dropping — with a warning — any peer that does not resolve), and the baseline is filtered to OUTBOUND before the delta so the INBOUND mirror is never disconnected. Because the graph `CONDUIT` `connect` is not idempotent, this delta-against-baseline discipline (see [`buildConduitOps`](./DATA_ACCESS_LAYER.md#buildconduitops--baseline-delta-reconcile)) is what keeps a re-sync from accumulating duplicate parallel edges. The conduit-carrying update deliberately **omits** controls / data items / zoning so the pass leaves those untouched.

### Export (split)

`DtExportSplit` re-derives conduits from the raw connection reads via `flattenConduits`, and writes each zoning field **only when it carries a value** — `zone` only when non-null, `domains` / `planes` / `conduits` only when non-empty. A zoneless boundary therefore serializes with no zoning keys at all, closing the round-trip: nothing written on export, nothing to clobber on the next import.

---

## Data Item Controls

A data item's controls — the `SUPPORTS` edges from a control to the item — round-trip through export, import, and update in `data-items.json`. The writer contract they reach the graph through is in [GraphQL Operations — Link deltas](./GRAPHQL_OPERATIONS.md#link-deltas--controls-and-dataitems).

**Source files:** `schemas/data-items.schema.ts`, `dt-export/dt-export-split.ts`, `dt-import/dt-import.ts`, `dt-update/dt-update.ts`.

### In the split format

Each item in `data-items.json` may carry `controls: ControlReference[]`, the same reference shape boundaries, components, and data flows use in `structure.json` / `dataflows.json`:

```json
{
  "id": "data-user",
  "name": "User Credentials",
  "controls": [{ "id": "ctrl-vault", "name": "Secrets Vault" }]
}
```

### Export

`DtExportSplit` writes `controls` **only when the item has at least one**, as `{ id, name }` per control (no `source`). An item with no controls serializes with no `controls` key.

### Import

`DtImport` resolves an item's `controls` through the [control resolver](#control-resolution) and passes the ids to `createDataItem`, which connects them as it creates the item rather than in a later step. A reference that does not resolve is reported in `unresolvedControls` with the data item as its owner. A [strict](#strict-control-resolution) import instead resolves the item's list from the preflight snapshot, so a reference that does not resolve refuses the whole import before anything is written and is never reported in `unresolvedControls`.

### Update (push)

On an existing data item, `DtUpdate` treats the `controls` key differently from the element files:

| `controls` in `data-items.json` | Data item | Boundary, component, data flow |
|---------------------------------|-----------|--------------------------------|
| A list (including `[]`) | **Replaces** the item's controls | Replaces |
| Absent | **Left as they are** | Cleared |
| A list, but the control catalog is incomplete or unavailable | Left as they are | Left as they are |

The absent key preserves because files written before data items carried controls have no `controls` key, and pushing one must not strip controls attached on the platform since. To remove a control from a data item, write the list without it; to remove all of them, write `[]`. Deleting the key changes nothing.

A data item the push creates gets its resolved `controls` connected at create, as on import.

---

## Link Values

Modules can declare fields on the link between a holder (a component or a boundary) and a data item. The values sit on the `HANDLES` edge, and the platform reads and writes them through `linkValues` and `setLinkValues` (see [Link Values](../backend/LLD/LINK_VALUES.md)). A model file carries them as `dataItemLinkValues` on each holder entry, and export, import and update round-trip them.

**Source files:** `schemas/common.schema.ts` (`DataItemLinkValues`), `dt-export/dt-export.ts`, `dt-export/dt-export-split.ts`, `dt-import/dt-import.ts`, `dt-update/dt-update.ts`, `dt-link-values/link-values-from-file.ts`, `dt-link-values/dt-link-values.ts`.

### In the file

`dataItemLinkValues` maps a data item id to that link's values: contributed key to a string, a number, a boolean or `null`. It sits on a component entry and on a boundary entry, the default boundary included. In the split format that is in `structure.json`; in the monolithic format it is in the same place in the one file.

```json
{
  "id": "store-orders",
  "name": "Orders DB",
  "dataItemIds": ["data-orders"],
  "dataItemLinkValues": {
    "data-orders": { "dtx_example_state": "ENCRYPTED" }
  }
}
```

The file carries **values only**. When a value was recorded, and any disagreement between a link's parallel edges, stay on the platform. A data flow carries no link values.

### Export

The export reads `linkValues` for the whole model and writes, for each holder, the values shown on its holdings:

- A holding with no value shown is left out, and a holder with none has no `dataItemLinkValues` key.
- A key whose edges disagree exports its shown value: the weakest recorded one, or for a key with no weakest-to-strongest order, the latest. So a re-imported model holds one value for the holding, not the conflict.
- Values of a module that is no longer loaded are exported like any other.
- A value for a key that a show rule hides on its holding (the key the rule names does not hold one of its values) is
  left out: it is not an answer, and the platform would refuse it on import. The rules are those of the loaded modules'
  fields. If those fields cannot be read, no rule applies and every shown value is written; a later import drops the
  hidden ones.

If the values cannot be read, the export still writes the rest of the model with no link values, and sets `linkValuesOmitted: true` on the result. In the split format the flag is a member of the returned `SplitModel` and is written to none of its files. An absent value never changes anything on a later push, so the caller decides whether a file without them is good enough.

### Import

The import writes the links first, then the values last, once every link they sit on exists. Values are not a numbered progress step. For each holder entry:

- The holder and the data item must map to elements on the platform, and the item must be among the holder's data items as this run's write of the holder returned them. Otherwise the entry is skipped, with a warning.
- A key that is not of the contributed shape, or a value that is not a scalar, is dropped and counted, and never named.
- A text is normalised as the platform stores it, and a text left empty is `null`. On a new model nothing is shown, so no `null` is sent.
- A value for a key that a show rule hides on the holding, as it will be after the write, is dropped and counted, with one warning per run. The platform would refuse the whole holding's entry for it. A `null` for such a key is still sent.
- A value for a key no loaded module declares is dropped, with one warning per prefix.

The values go through `DtLinkValues.setLinkValues` (see [Sending](#sending)). Before planning, the import reads which keys the loaded modules declare. If that read fails, nothing is sent, every holding the file's values call for is counted as unsent, and the import reports `success: false` (see [The result](#the-result)), although the model and its links are written.

### Update (push)

A push must keep the holdings it does not change, because a value lives on its edge. Two rules make sure it does:

1. **Data item links go as a delta.** Each existing component and boundary is written with its current links as the baseline. So an unchanged holding is neither disconnected nor connected again, and keeps its edge and its values (see [GraphQL Operations — Link deltas](./GRAPHQL_OPERATIONS.md#link-deltas--controls-and-dataitems)). A replace, a disconnect-all then connect, would create fresh edges with no values.
2. **The values go in a step of their own,** after every element, flow and attribute write, and before orphaned elements are deleted. That step:
   - reads the values the platform shows now, after this run's link writes;
   - sends a key only when the file's value differs from the shown one, with "not recorded" counting as `null`. A `null` the file gives for a key that has a value clears it.
   - drops a value for a key that a show rule hides on the holding as it will be after the write: the file's values over the shown ones. So a push that changes only the controlling answer, and a later push of the same file, never resend a hidden value the platform would refuse;
   - drops a value for a key no loaded module declares, while a `null` for such a key is still sent, so the platform can clear it where it is stored;
   - applies to an entry only when the item is among the holder's data items as this run's write of the holder returned them, an unchanged link included, as on import.

**An older dt-core loses them.** A client from before the delta rule sends an element's whole data item list, a disconnect-all then connect, so each push recreates the element's `HANDLES` edges without their values. Update every dt-core consumer before holding details are recorded (see [Link Values → Known limits](../backend/LLD/LINK_VALUES.md#known-limits)).

**A file without `dataItemLinkValues` leaves every value as it is:** the step reads and sends nothing. A holder entry without the key leaves that holder's values alone. Within an item entry, a key left out stays as it is.

**Conflicts.** A key whose edges disagree shows its weakest value, and an export writes that value. Pushing the same file again finds no difference and sends nothing, so the conflict stays. A file can settle a conflict only with a value that differs from the one shown: the platform then writes that value to every edge of the holding. To keep the value that is shown, choose it in the editor's holding views (**Make them all** followed by the value), which write it to every edge.

If the shown values cannot be read, nothing is sent, and every holding the file's values call for is counted as unsent.

### Sending

The values go through `DtLinkValues.setLinkValues`, which splits them into requests the platform takes and resends around partial refusals. Its rules are in [GraphQL Operations → DtLinkValues](./GRAPHQL_OPERATIONS.md#dtlinkvalues). Every link it does not write ends up counted below as refused or unsent.

### The result

`ImportResult` and `UpdateResult` carry `linkValues` when the file had any:

| Count | Meaning |
|-------|---------|
| `planned` | Holdings the file's values called for |
| `written` | Holdings the platform wrote |
| `refused` | Holdings refused, by the platform or before sending; each refusal is also a warning naming the holder and item ids (when safe to show), the code and the keys, never a value |
| `dropped` | Values left out: a key of the wrong shape, a value that is not a scalar, or a value for a key no module declares |
| `skipped` | Item entries left out: their holder or item is not on the platform, the entry is not an object, or the item is not among the holder's data items as this run's write returned them |
| `unsent` | Holdings neither written nor refused: their request failed or was refused as a whole, the run stopped, or they were left after the second resend |

Any unsent holding adds one error, step `link_values`, naming up to five holder and item pairs. The run then reports `success: false`, although everything else it wrote stays.

---

## Protection Facts

A data item's secrecy is the platform's [protection fact](./PROTECTION_FACTS.md#a-data-items-secrecy): recorded on the item itself, not on a holding, and written only through `setDataProtectionFacts` (see [GraphQL Operations → DtDataItem](./GRAPHQL_OPERATIONS.md#dtdataitem)). Export, import and update round-trip it.

**Source files:** `schemas/protection-facts-file.ts`, `dt-link-values/protection-facts-writes.ts`, `schemas/data-items.schema.ts`, `schemas/model.schema.ts`, `dt-export/dt-export-split.ts`, `dt-import/dt-import.ts`, `dt-update/dt-update.ts`.

### In the file

| File key | On | GraphQL field | Value |
|----------|----|---------------|-------|
| `secrecy_period` | A data item (`data-items.json`) | `secrecyPeriod` | One of `SECRECY_PERIOD_FACT`'s values |
| `secret_until` | A data item (`data-items.json`) | `secretUntil` | A whole year from `2000` to `2100` |

In the monolithic format the keys sit on the same entries, and `monolithicToSplit()` / `splitToMonolithic()` carry them across. A data item records **at most one** of `secrecy_period` and `secret_until`.

```json
{
  "dataItems": [
    { "id": "data-orders", "name": "Orders", "secrecy_period": "up_to_5y" },
    { "id": "data-archive", "name": "Signed Archive", "secret_until": 2040 }
  ]
}
```

### Validation of the facts

Import and update check the two keys with the same rules (`itemFactsOf`). An import checks them in `validateMonolithicModel`, which it runs (the split import too, on the converted model). An update checks them as it syncs them, one warning per problem. Each problem is a **warning**, never an error, and names the item and the field, **never the value**:

| Case | Code | Effect |
|------|------|--------|
| A non-null value outside the vocabulary, or a year that is not a whole number from 2000 to 2100 | `INVALID_PROTECTION_FACT` | The value is not sent. On update, that stored fact is kept unless a valid fact of the same item replaces it (see Update (push) below) |
| A data item gives both a valid `secrecy_period` and a valid `secret_until` | `SECRECY_PERIOD_AND_YEAR` | The year is written and the period left out; one warning |
| An explicit `null` | none | A clear, not a bad value: no warning |

A value these rules leave out is never sent.

### Export

`DtExportSplit` writes a fact **only when it is recorded**. A fact not recorded is absent from the file, never `null`.

### Import

`DtImport` writes the recorded facts on the data items it created, after the element and attribute writes and **before any holding exists**, so the platform's re-evaluation after each write has little to do. It is not a numbered progress step.

- Only a recorded fact is sent. A `null` sends nothing, since a new item has nothing to clear.
- The year is sent when the file gives one, otherwise the period.
- A refused or failed write is a **warning naming the item**, never the value (`Data item <id>: its protection facts were not written (<code>)`), and the import goes on.

### Update (push)

`DtUpdate` syncs the facts after the element and attribute writes, before the link values. The push is a **full sync of the facts**:

| The file gives… | Effect on the data item |
|-----------------|-----------------------|
| A valid value | Set |
| `null`, or leaves the key out | Cleared |
| A value outside the vocabulary or the year range | **Kept**: that stored fact stays as it is, with a [warning](#validation-of-the-facts), unless a valid fact of the same item replaces it (below) |
| What the platform already holds | Not written |

A data item's period and year exclude each other on the platform: writing one clears the other. So the item's facts are settled in this order:

1. **A valid year in the file** is written, and the stored period goes with it, even when the file also gives a valid period.
2. **Otherwise, a valid period in the file** is written, and a stored year goes with it, even when the file's year was bad.
3. **Otherwise** (no valid fact in the file), a field the file gave a bad value for keeps its stored value, and an absent or `null` field is cleared.

The result is written only when it differs from what the platform holds.

The platform's values are read at the start of the run, so a pulled file pushed back writes no fact. A refused or failed write is a warning naming the item, never the value, and the update goes on.

### Held-data findings

After the [link values](#link-values), and on update after the orphan deletion when there is one, the run asks the platform to reconcile the model's held-data findings (`DtLinkValues.reconcileHeldFindings`, see [GraphQL Operations → DtLinkValues](./GRAPHQL_OPERATIONS.md#dtlinkvalues)). The result carries what it did as `reconcile`, on `ImportResult` and `UpdateResult`, and the split variants pass it through:

```typescript
interface ReconcileResult {
  pairsEvaluated: number
  findingsWritten: number
  findingsDeleted: number
}
```

`reconcile` is **absent when the reconcile failed**. That is a warning, not an error: `success` stays as it is, and the next reconcile of the model repairs the findings.

---

## Resolution Strategies

### Module Resolution (3-level priority)

```typescript
private resolveModuleIds = async (modules: any[]): Promise<string[]> => {
  const availableModules = await this.dtModule.getModules()

  for (const moduleData of modules) {
    // Priority 1: Match by ID
    if (moduleData.id) {
      const match = availableModules.find(m => m.id === moduleData.id)
      if (match) { moduleIds.push(match.id); continue }
    }

    // Priority 2: Match by name
    if (moduleData.name) {
      const match = availableModules.find(m => m.name === moduleData.name)
      if (match) { moduleIds.push(match.id); continue }
    }

    // No match: add warning
    this.warnings.push(`Could not find module: ${moduleData.name || moduleData.id}`)
  }

  // Fallback: use first available module
  if (moduleIds.length === 0 && availableModules.length > 0) {
    moduleIds.push(availableModules[0].id)
    this.warnings.push('No matching modules found, using default module')
  }

  return moduleIds
}
```

### Class Resolution (3-level priority)

Implemented by `ClassResolver` in [`class-resolver.ts`](../../../packages/dt-core/src/dt-class/class-resolver.ts), which import (`DtImport.resolveClass`) and update (`DtUpdate`) share. Each run creates one resolver; it fetches the module catalogue once, walks three priorities in order, and returns an unresolved-class warning instead of an id if all of them miss.

```typescript
resolve = async (
  classData: ExportedClassData,
  kind: 'COMPONENT' | 'BOUNDARY' | 'DATA_FLOW' | 'DATA'
): Promise<{ id: string } | { id: null; warning: string }> => {
  const modules = await this.catalog()  // fetched once per resolver; [] if the fetch failed
  const classesOf = CLASSES_OF[kind]    // componentClasses | securityBoundaryClasses | dataFlowClasses | dataClasses

  // Priority 1: Match by ID across all modules (id lookup is enough — class
  // ids are globally unique within a deployment).
  if (classData.id && modules.some(m => classesOf(m)?.some(c => c.id === classData.id))) {
    return { id: classData.id }
  }

  // Priority 2: Match by module ID + class name. Reaches the right module
  // even when ids have been re-keyed (e.g. by `migrateClassId` or a strict-
  // mode rebind resolved with `adopt-module-id`).
  // Priority 3: Match by module name + class name. The graceful fallback
  // when both id and module id have moved.
  // (Each finds the module, then the class of that kind with that name.)

  // No match: an export's id may no longer exist here (a migrated id), and
  // Priority 2/3 are unreachable when the export omitted `module`.
  return {
    id: null,
    warning:
      `Could not resolve ${kind.toLowerCase()} class ` +
      `(id=${classData.id ?? '<missing>'}, name=${classData.name ?? '<missing>'}, ` +
      `module=${classData.module?.name ?? classData.module?.id ?? '<missing from export>'}); ` +
      `instance will be created without an IS_INSTANCE_OF edge.`,
  }
}
```

**What each caller does with a miss.** Silently dropping a class link is a real failure mode, so neither caller does:

- **Import** — `DtImport.resolveClass` adds the warning to the import result and creates the element without an `IS_INSTANCE_OF` edge and without its answers. If the catalogue cannot be fetched, every class misses and warns.
- **Update** — `DtUpdate` resolves every element's class on a copy of the update data after reading the existing model and before its first write. A class found by name replaces the id in the copy. A miss removes the element's `classData`, which leaves its current binding and answers untouched, and adds the warning prefixed with the element (`Component "Orders DB": …`) and ending `it keeps its current class binding and answers.` (for an element the update creates: `it is created without a class, and its answers are not written.`) If the catalogue cannot be fetched, update skips resolution and uses the ids as written.

For how the push paths surface these warnings and the errors that remain, see [Sync Architecture → Class Resolution on Push](../dethereal/SYNC_AND_SOURCE_OF_TRUTH.md#class-resolution-on-push).

**`ExportedClassData` shape** — the disambiguator that makes Priority 2/3 reachable:

```typescript
// packages/dt-core/src/dt-export/dt-export.ts
export interface ExportedClassData {
  id: string
  name: string
  module?: Pick<Module, 'id' | 'name'>   // origin module — required for re-keyed-id fallback
}
```

Every `classData` written by `DtExport` (and `DtExportSplit`) carries `module: { id, name }` for components, boundaries, data flows, and data items. PR #225 closed the gap where some export paths emitted `classData` without the `module` reference — without that field, an export taken before a `migrateClassId` could not be re-imported after the rebind, because Priority 1 misses on the stale id and Priority 2/3 have nothing to match against.

### Control Resolution

This is the default, `'lenient'`, mode; the dt-ui import uses it. Import and update resolve control references through one `ControlResolver` (`packages/dt-core/src/dt-control/control-resolver.ts`), which fetches the control catalog once per run:

1. **Id** — a control with that id.
2. **Exact name** — attached only when exactly one control has that name.
3. **Name ignoring case and surrounding spaces** — attached only when exactly one control matches.

There is no partial-name match: a reference to "Firewall" does not attach "Perimeter Firewall". A reference that matches no control, or a name that several controls share, attaches nothing; it is reported in the result's `unresolvedControls` (`reason: 'not_found' | 'ambiguous'`, with the candidate controls for an ambiguous one, and `owner`: the model or the boundary, component, data flow or data item it came from, by its id in the model file) and in a warning, which names the model or element and lists an ambiguous reference's candidate ids.

On update, a name several controls share never removes a control: if the element (or the model) already has one or more of the candidates, they stay attached and a warning says so, and the reference is not reported as unresolved. Only when it has none of them is the reference reported.

When the catalog could not be fetched in full (the all-folders fetch failed), an update leaves every element's controls as they are and reports one `resolve_controls` error. An import attaches only by id, since a name unique among the controls that were fetched may be shared by one in a folder; it reports every other reference with `reason: 'catalog_unavailable'`.

Dethereal does not push in this mode: its create, import and update tools always use `'strict'` (below), which resolves every controls list, a data item's included, on import and on update, so a Dethereal push never leaves a reference unresolved; it refuses instead. As a guard, its update still writes any entry of `unresolvedControls` back to the `controls[]` of its owner in `manifest.json`, `structure.json`, `dataflows.json` or `data-items.json`, as the local file has it (including fields such as `source`), when it rewrites the local model files from the platform, and names in a warning a reference whose element or data item is no longer in the model.

### Strict Control Resolution

`ImportOptions`, `UpdateOptions` and their Split variants take `controlResolution?: 'lenient' | 'strict'`. `'strict'` links an entry only to the control it names beyond doubt, and refuses the whole push, before the first write, when any entry does not resolve. The dethereal `create_threat_model`, `import_model` and `update_model` tools always push with `'strict'`.

**Source:** [`dt-control-resolution/dt-control-resolution.ts`](../../../packages/dt-core/src/dt-control-resolution/dt-control-resolution.ts)

**Rules:**

- An entry with an `id` links that id, or nothing. When the linked control's catalog name differs from the entry's `name`, a warning is added.
- An entry without an `id` links the single catalog control whose name equals the entry's `name`. Both names are NFC-normalised, stripped of zero-width characters (U+200B–U+200D, U+2060, U+FEFF) and trimmed before the comparison. Case matters; there is no case-insensitive or partial matching.

**Preflight.** Every controls list is resolved once, before the first write:

| Operation | After | Before |
|-----------|-------|--------|
| Import | validation | the model is created |
| Update | the existing model is read | model properties, modules, element writes and orphan deletion |

The preflight reads the control catalog once (the no-folder set and the all-folders set; either failing refuses), then resolves the model's own list, the default boundary, every nested boundary, every component, every data flow and every data item. No catalog is read when no entry needs one. Later writes resolve against the same snapshot, so they link exactly what the preflight checked.

**Refusals.** Any failure refuses the push and nothing is written. Each error extends `ImportError` / `UpdateError`:

```typescript
{
  step: 'resolve_controls',
  code: string,                                   // see the table below
  ref: string,                                    // the controls list (see Refs)
  index: number,                                  // the entry's position in that list
  control: { id: string | null, name: string | null },  // the entry as given
  candidates?: { id: string, name: string }[],    // at most 20
  candidates_total?: number,
  error: string
}
```

| Code | Meaning |
|------|---------|
| `control_id_not_found` | No catalog control has the entry's id. `candidates` lists the controls named as the entry is, if any. |
| `control_name_not_found` | No catalog control has the entry's name. |
| `control_name_ambiguous` | More than one catalog control has the entry's name; `candidates` lists them. The entry needs an id. |
| `control_entry_invalid` | The entry has no usable id or name. Also a `controls` value that is not a list (no `index`). |
| `control_catalog_unavailable` | The catalog could not be read. A single error with only `step`, `code` and the message. |

**Refs.** `ref` is `'@model'` for the model's own list, the element id as the input holds it, or, for an element without an id, `<group>[<n>]`. The groups are `boundaries`, `components`, `dataFlows` and `dataItems`; `<n>` is the element's position in its group in document order: the boundaries and components from the root down (a boundary, then its components, then its child boundaries, with the default boundary counted as the first boundary), then the data flows, then the data items. A data item without an id is `dataItems[<n>]`.

**Duplicate ids.** Before resolution, strict mode refuses an element id used more than once (data items included), including an id equal to `@model` or to a generated `<group>[<n>]` ref: `{ step: 'validate', code: 'duplicate_element_id', ref }`.

**Greenfield controls are deferred.** An entry whose id matches `^greenfield-[A-Za-z0-9_-]{1,120}$` (`GREENFIELD_TEMP_ID`) is a control-library Control not yet created on the platform. It is neither linked nor refused. The control library's [greenfield push](../dethereal/CONTROL_LIBRARY.md#push--greenfield-controls-idempotent) creates the Control after the model push, rewrites the temporary id and links it to the elements.

**`resolvedControls`.** A successful strict import or update returns `Record<ref, { id, name }[]>`, holding only the lists actually written, each in list order, with `name` the catalog name as linked. An element whose `controls` key is absent has no key; an explicit `[]` gives `[]`. Greenfield entries are left out. The field is absent on every `success: false` result.

**Failed writes.** In strict mode a control write that fails is an error (`step: 'associate_controls'`, with `ref`), never a warning, so the result is never `success: true` over it. On update, a write that throws keeps its element's own error step. Lenient import still reports a failed control write as a warning.

---

## Progress Tracking

### Progress Interface

```typescript
interface ImportProgress {
  currentStep: number   // 1-8
  totalSteps: number    // 8
  stepName: string      // Human-readable step description
  percentage: number    // 0-100
}
```

### Progress Callback

```typescript
const result = await dtImport.importModel(jsonData, {
  folderId: 'folder-123',
  onProgress: (progress) => {
    console.log(`[${progress.percentage}%] ${progress.stepName}`)
  }
})
```

### Step Names

| Step | Name | Percentage |
|------|------|------------|
| 1 | Validating import data | 12.5% |
| 2 | Creating model | 25% |
| 3 | Setting up default boundary | 37.5% |
| 4 | Creating boundaries and components | 50% |
| 5 | Creating data flows | 62.5% |
| 6 | Creating data items | 75% |
| 7 | Associating controls | 87.5% |
| 8 | Import completed | 100% |

---

## Error Handling

### Error Structure

```typescript
interface ImportError {
  step: string          // Which step failed
  elementName?: string  // Element being processed
  elementId?: string    // Element ID
  error: string         // Error message
  details?: any         // Additional context
  // Strict control resolution adds code, ref, index, control, candidates, candidates_total
}
```

### Error Collection

Errors are collected throughout import rather than failing immediately:

```typescript
// Non-fatal error: add to list and continue
this.errors.push({
  step: 'hierarchy_creation',
  elementName: componentData.name,
  elementId: componentData.id,
  error: 'Failed to resolve class ID'
})

// Final result includes all errors
return {
  success: this.errors.length === 0,
  model: createdModel,
  errors: this.errors,
  warnings: this.warnings,
  progress: this.progress
}
```

### Warning vs Error

| Type | When Used | Impact |
|------|-----------|--------|
| **Warning** | Non-critical issue (e.g., using default module) | Import continues, result.success = true |
| **Error** | Element creation failed; or link values left unsent (step `link_values`, see [Link Values → The result](#the-result)) | Import continues, result.success = false; everything else the run wrote stays |
| **Exception** | Critical failure (e.g., invalid JSON) | Import stops immediately |

Refused link values, and values or entries dropped or skipped, are warnings: they leave `success` as it is. So are a protection fact left out or not written, and a failed reconcile of the held-data findings (see [Protection Facts](#protection-facts)).

---

## Validation

### Monolithic Model Validation

```typescript
import { validateMonolithicModel } from 'dt-core/schemas'

const result = validateMonolithicModel(model)
if (!result.valid) {
  console.error('Errors:', result.errors)
}
if (result.warnings.length > 0) {
  console.warn('Warnings:', result.warnings)
}
```

Checks performed:
- Model name is required
- Default boundary is required with a valid ID
- Data flow source/target references must exist in the hierarchy
- Data item references are validated (orphaned refs produce warnings)
- Protection facts (`secrecy_period`, `secret_until`): a bad value, or a period beside a year, produces a warning (see [Protection Facts → Validation of the facts](#validation-of-the-facts))

### Split Model Validation

`DtImportSplit` validates before import (opt-out via `validateBeforeImport: false`):
- Manifest must exist with a model name
- Structure must exist with a default boundary ID
- Data flow source/target references must exist in the structure hierarchy

### Complete Monolithic Schema Example

```json
{
  "id": "model-123",
  "name": "E-Commerce Platform",
  "description": "Security model for online store",

  "modules": [
    { "id": "module-web", "name": "Web Application Module" }
  ],

  "defaultBoundary": {
    "id": "boundary-root",
    "name": "System Boundary",
    "description": "Root boundary",
    "positionX": 0,
    "positionY": 0,
    "dimensionsWidth": 1000,
    "dimensionsHeight": 800,
    "classData": { "id": "class-network", "name": "Network Zone" },
    "attributes": { "zone_type": "external" },

    "components": [
      {
        "id": "comp-web",
        "name": "Web Server",
        "description": "Frontend server",
        "type": "PROCESS",
        "positionX": 100,
        "positionY": 100,
        "classData": { "id": "class-web", "name": "Web Server" },
        "attributes": { "technology": "nginx" },
        "dataItemIds": ["data-user"]
      }
    ],

    "boundaries": [
      {
        "id": "boundary-dmz",
        "name": "DMZ",
        "description": "Demilitarized zone",
        "positionX": 50,
        "positionY": 50,
        "dimensionsWidth": 400,
        "dimensionsHeight": 300,
        "components": [],
        "boundaries": []
      }
    ]
  },

  "dataFlows": [
    {
      "id": "flow-1",
      "name": "HTTP Request",
      "description": "User requests",
      "source": { "id": "comp-client" },
      "target": { "id": "comp-web" },
      "classData": { "id": "class-http", "name": "HTTP Traffic" },
      "dataItemIds": ["data-request"]
    }
  ],

  "dataItems": [
    {
      "id": "data-user",
      "name": "User Credentials",
      "description": "Username and password",
      "classData": { "id": "class-pii", "name": "PII Data" }
    }
  ]
}
```
