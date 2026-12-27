# GraphQL Operations

## Table of Contents
- [Overview](#overview)
- [Shared Write Contracts](#shared-write-contracts)
- [Domain Classes](#domain-classes)
- [DtModel](#dtmodel)
- [DtComponent](#dtcomponent)
- [DtBoundary](#dtboundary)
- [DtDataflow](#dtdataflow)
- [DtDataItem](#dtdataitem)
- [DtLinkValues](#dtlinkvalues)
- [DtRiskRegister](#dtriskregister)
- [DtClass](#dtclass)
- [DtModule](#dtmodule)
- [DtClassIdentity](#dtclassidentity)
- [DtControl](#dtcontrol)
- [DtFolder](#dtfolder)
- [DtAnalysis](#dtanalysis)
- [DtReportDetails](#dtreportdetails)
- [DtIssues](#dtissues)
- [MITRE Framework Classes](#mitre-framework-classes)
- [DtExposure](#dtexposure)
- [DtCountermeasure](#dtcountermeasure)
- [DtMitre](#dtmitre)
- [DtGraphTools](#dtgraphtools)
- [Disposition Operations](#disposition-operations)
- [Supersede Orchestration Helpers](#supersede-orchestration-helpers)

## Overview

Each domain area in dt-core has a dedicated class that encapsulates GraphQL operations. Classes follow a consistent pattern:

1. **Constructor** - Accepts an ApolloClient instance
2. **Query methods** - Read operations (get*, find*, dump*)
3. **Mutation methods** - Write operations (create*, update*, delete*)
4. **Helper methods** - Domain-specific utilities

**File Naming Convention:**
- `dt-{domain}.ts` - Class implementation
- `dt-{domain}-gql.ts` - GraphQL definitions

---

## Shared Write Contracts

Two contracts govern the element update writers — `DtModel.updateModel`, `DtComponent.updateComponent`,
`DtBoundary.updateBoundaryNode`, `DtDataflow.updateDataFlow`, and `DtDataItem.updateDataItem`. They are
what lets a caller send only the fields a user actually edited instead of the whole element it last
loaded, and they are what stops one person's save from rewriting a field somebody else just changed.
**Presence gating** holds for all five; **link deltas** apply to the `controls` / `dataItems` lists
each of them carries, and to the `controls` of `DtDataItem.createDataItem`, which on a fresh node can
only connect.

The caller's half of the same story — how a store decides what counts as edited, and why the
relationship baseline must be captured **before** the optimistic merge — is in
[Flow Store — Narrowing the Write](../frontend/LLD/FLOW_STORE.md#narrowing-the-write). This section is
the writer's half: what dt-core does with the input it is handed.

### Presence gating — a field the element does not define is not written

**Source:** `packages/dt-core/src/dt-component/dt-component.ts` → `updateComponent`

Every key of an update input is emitted only when the field it carries is **defined** on the element.
`updateComponent` is the clearest example:

```typescript
const controlsInput = linkInput(updatedNode.data?.controls, baselineLinks, 'controls')
const dataItemsInput = linkInput(updatedNode.data?.dataItems, baselineLinks, 'dataItems')

const variables = {
  componentId: updatedNode.id,
  input: {
    ...(updatedNode.data?.label !== undefined && { name: { set: updatedNode.data.label } }),
    ...(updatedNode.data?.description !== undefined && { description: { set: updatedNode.data.description } }),
    ...(updatedNode.position !== undefined && {
      positionX: { set: updatedNode.position.x },
      positionY: { set: updatedNode.position.y },
    }),
    ...(updatedNode.type !== undefined && { type: { set: updatedNode.type } }),
    ...crownJewelInput,
    ...(controlsInput !== undefined && { controls: controlsInput }),
    ...(dataItemsInput !== undefined && { dataItems: dataItemsInput }),
  },
}
```

Two details in that block are load-bearing rather than stylistic:

- **The two position axes are one compound value and are gated together.** A node carrying no
  `position` at all would otherwise throw on `.x`; reading the axes *inside* the guard is what makes
  that safe, because the object literal is never evaluated when the guard is false.
- **The parent guard is a different kind of guard.** `parentBoundary.connect` filters on an `eq` built
  from `parentNode`, and an undefined one produces a filter with **no condition** — which does not match
  nothing, it matches every boundary, after the unconditional `disconnect` beside it has already run. An
  *empty* parent is the other case and is a real edit meaning "put me at the root", i.e. the default
  boundary. That can only be honoured while the root is known, so an unresolved default boundary refuses
  rather than emitting a filter that matches nothing. `DtBoundary.updateBoundaryNode` builds its parent
  input the same way, and `DtDataflow.updateDataFlow` gates its `source` / `target` endpoints on the same
  reasoning — with no root to fall back to, a named-but-empty endpoint refuses outright.

The id validation behind those filters lives in `packages/dt-core/src/dt-utils/connect-id.ts`
(`isConnectId`, `connectIds`, `assertConnectId`, `UnresolvedIdError`). The rule it enforces is that a
relationship operation is built from a validated non-empty id or it is not built at all, with two
answers because the two situations differ: a **scalar** *is* the edit, so it refuses; an **array
element** names one item among many, so it is dropped and the rest of the write stands.

### Link deltas — `controls` and `dataItems`

**Source:** `packages/dt-core/src/dt-utils/link-delta.ts` → `linkInput`, `buildLinkOps`, `idOperands`

The writers that carry link lists (`updateComponent`, `updateBoundaryNode`, `updateDataFlow` for
`controls` + `dataItems`; `updateModel` and `updateDataItem` for `controls`) all route them through `linkInput`, which decides
the shape of one link key from the list and the caller's `baselineLinks`. There are two different
absences, and collapsing them is the one mistake that turns a bulk write into a delta against nothing:

| List | Baseline | Shape emitted |
|------|----------|---------------|
| absent | — | **Key omitted.** The element does not define this list, so it was not edited and must not be written. The conduit and import "safe node" passes rely on this to preserve associations. |
| present | absent | **Replace:** `{ disconnect: {}, connect: idOperands(ids) }`. The caller is asserting the whole list — correct for an import or a bulk write. |
| present | present | **Delta:** `buildLinkOps(current, baselines[key] ?? [])` — connect only what was added, disconnect only what was removed, and omit the key entirely when nothing changed. A baseline holding nothing for the key is a delta against an empty list, not a missing baseline. |

`DtDataItem.createDataItem` routes its `controls` through `linkInput` too, against an empty baseline:
a fresh node has no controls, so the list becomes a **connect-only** delta — the one operation the
create input offers — and an empty list sends no key. Both data-item writers take the list as ids or
as the `{ id, name }` objects the platform returns, and map objects to their ids before `linkInput`
sees them: the builder drops every entry that is not a string with something other than whitespace
in it, so a whole-list replace left with nothing usable would disconnect every control the item has.

**A `dataItems` link can carry values.** Modules can record values on the `HANDLES` edge from a component or a boundary to a data item (see [Link Values](../backend/LLD/LINK_VALUES.md)). A delta leaves an unchanged link's edge, and so its values, in place. A replace disconnects every edge and connects fresh ones that carry no values. That is why the editor and `DtUpdate` send an existing element's `dataItems` with its baseline.

The replace shape's `disconnect` stays **unconditional** on purpose: `connect` compiles to a bare
relationship `CREATE`, so a disconnect that spared the incoming ids would re-create every
already-attached pair — one extra parallel edge per element per save. It is safe because the translator
emits `disconnect` before `connect` for the same field.

The delta's cost is the mirror of that, and it is taken deliberately: two clients adding the **same** id
at the same moment produce a duplicate edge. A duplicate is additive and invisible on read; a destroyed
attachment is neither. Both sides of the delta are de-duplicated and id-validated first — an unusable id
in the *baseline* would otherwise build a `disconnect` with no condition, clearing every edge of that
type on the element.

Boundary **conduits** get the identical treatment through a different builder — see
[`updateBoundaryNode` — zoning and conduit reconcile](#updateboundarynode--zoning-and-conduit-reconcile)
and [`buildConduitOps`](./DATA_ACCESS_LAYER.md#buildconduitops--baseline-delta-reconcile).

`updateModel`'s asymmetry is worth naming: its `controls` take the delta treatment, its `modules` are
**always** a replace. Nothing edits a model's modules except the push path, which asserts them whole and
has no earlier state to compare against.

**One operand per relationship, the ids in an `in` list.** `idOperands` turns a list of ids into a single
`{ where: { node: { id: { in: [...] } } } }` operand (none for an empty list). Every link write that
carries nothing but its target sends its ids that way: `buildLinkOps` and `linkInput` for both halves,
so the element `controls` / `dataItems` links and the technique-link deltas of `updateExposure` and
`updateCountermeasure`; `createModel` / `updateModel` for `modules` and `controls`; and
`assignControlToElements`, which builds the same shape for each typed path. dt-ws translates each
operand into subqueries of its own and holds a request to 640 relationship operands (see
[Query limits](../../SECURITY_MODEL.md#query-limits)), so one operand per id would grow the write with
the list; one `in` operand keeps it the same size however long the list is. Links that carry an edge
`justification` (technique links on `createExposure` / `createCountermeasure`, boundary conduits) stay
one operand per id, since each carries its own edge properties.

---

## Domain Classes

### Class Hierarchy

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Domain Class Structure                          │
├────────────────────────────────────────────────────────────────────────┤
│                                                                        │
│  ┌─────────────────┐                                                   │
│  │    DtUtils      │ ◀── Base utility class                            │
│  └────────┬────────┘                                                   │
│           │                                                            │
│           │ uses                                                       │
│           │                                                            │
│  ┌────────┴────────────────────────────────────────────────────────┐   │
│  │                                                                 │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐         │   │
│  │  │ DtModel  │  │DtCompone.│  │DtBoundary│  │DtDataflow│         │   │
│  │  └──────────┘  └──────────┘  └──────────┘  └──────────┘         │   │
│  │                                                                 │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐         │   │
│  │  │DtDataItem│  │ DtClass  │  │ DtModule │  │ DtControl│         │   │
│  │  └──────────┘  └──────────┘  └──────────┘  └──────────┘         │   │
│  │                                                                 │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐                       │   │
│  │  │ DtFolder │  │DtAnalysis│  │ DtExport │                       │   │
│  │  └──────────┘  └──────────┘  └──────────┘                       │   │
│  │                                                                 │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐         │   │
│  │  │ DtImport │  │DtMitreAt.│  │DtMitreDe.│  │DtExposure│         │   │
│  │  └──────────┘  └──────────┘  └──────────┘  └──────────┘         │   │
│  │                                                                 │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐         │   │
│  │  │DtCounter.│  │DtClassId.│  │ DtMitre  │  │DtCtrlLib.│         │   │
│  │  └──────────┘  └──────────┘  └──────────┘  └──────────┘         │   │
│  │                                                                 │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐                       │   │
│  │  │DtMitreAtl│  │DtLinkVal.│  │DtRptDet. │                       │   │
│  │  └──────────┘  └──────────┘  └──────────┘                       │   │
│  │                                                                 │   │
│  └─────────────────────────────────────────────────────────────────┘   │
│                                                                        │
└────────────────────────────────────────────────────────────────────────┘
```

`DtExport` and `DtImport` appear above to place them in the hierarchy, but they — together with
`DtUpdate` and the `*Split` siblings of all three — are the model file round-trip and are documented in
[Import & Export](./IMPORT_EXPORT.md) rather than here. `DtControlLibrary` (`DtCtrlLib.` above) has no
section in this document yet. `DtMitreAt.` is `DtMitreAttack`, `DtMitreAtl` is `DtMitreAtlas`, `DtLinkVal.` is `DtLinkValues`, and
`DtRptDet.` is [`DtReportDetails`](#dtreportdetails). [`DtGraphTools`](#dtgraphtools),
[`DtRiskRegister`](#dtriskregister) and [`DtIssues`](#dtissues) are not drawn: they call their Apollo client directly, without `DtUtils`.

---

## DtModel

**Source:** `packages/dt-core/src/dt-model/`

Manages threat model lifecycle and data retrieval.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getModels` | Get models in a folder (no `folderId` → models with no folder) | `{ folderId?: string }` | `Promise<Model[]>` |
| `getModel` | Get a single model by ID | `{ modelId: string }` | `Promise<Model \| null>` |
| `getNotRepresentingModels` | Get models not linked as represented | `{ modelId: string }` | `Promise<Model[]>` |
| `dumpModelData` | Export complete model structure, mapped to canvas nodes / edges. A data flow missing its source or target is left out, with a warning | `{ modelId: string }` | `Promise<{ currentModel, components, boundaries, dataFlows, dataItems, modules, defaultBoundary }>` |
| `getModelData` | Raw model payload from the same `DUMP_MODEL_DATA` query, unmapped | `{ modelId: string }` | `Promise<any>` |
| `createModel` | Create new model | `{ name, description, modules, folderId, scope?, controls? }` | `Promise<Model>` |
| `updateModel` | Update model properties — presence-gated; `controls` delta, `modules` replace | `{ id, name?, description?, modules?, controls?, folderId?, scope?, baselineLinks? }` | `Promise<Model>` |
| `deleteModel` | Delete model | `{ modelId: string }` | `Promise<{ nodesDeleted, relationshipsDeleted } \| null>` |

> **`updateModel` input.** Only `id` is required; a field that is not supplied is not written (see
> [Shared Write Contracts](#shared-write-contracts)). `folderId` carries three meanings: absent leaves
> the model where it is, a named id moves it, and the **empty string** means the root — which for a model
> is the *absence* of a folder, so it emits `{ disconnect: {} }` and connects nothing. `baselineLinks`
> is what the caller knew `controls` to be before this edit; supplying it turns the control write into a
> delta instead of a whole-list replace.

### Example Usage

```typescript
const dtModel = new DtModel(apolloClient)

// Get all models in a folder
const models = await dtModel.getModels({ folderId: 'folder-123' })

// Create new model with modules
const newModel = await dtModel.createModel({
  name: 'My Threat Model',
  description: 'API security analysis',
  modules: ['module-1', 'module-2'],
  folderId: 'folder-123'
})

// Dump complete model data for export
const modelData = await dtModel.dumpModelData({ modelId: 'model-123' })
```

### GraphQL Definitions

```typescript
// dt-model-gql.ts exports:
GET_MODELS                   // Query models with a folder filter (also backs getModel)
GET_NOT_REPRESENTING_MODELS  // Find models not linked
DUMP_MODEL_DATA              // Full model export query (backs dumpModelData + getModelData)
CREATE_MODEL                 // Create with modules
UPDATE_MODEL                 // Update properties
DELETE_MODEL                 // Delete by ID
```

`dt-model-gql.ts` also exports `GET_MODEL_BOUNDARIES`, `GET_MODEL_DATAFLOWS`, and `GET_MODEL_DATAITEMS`. No
`DtModel` method issues them today.

`DUMP_MODEL_DATA` selects each data item's [secrecy](./PROTECTION_FACTS.md#a-data-items-secrecy): `secrecyPeriod`
and `secretUntil`.

---

## DtComponent

**Source:** `packages/dt-core/src/dt-component/`

Manages system components (processes, services, databases, external entities).

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `createComponentNode` | Create new component in the node's parent boundary (`parentNode`; `''` → `defaultBoundaryId`). Throws (`assertConnectId`) when neither is a usable id | `{ newNode: ModelNode, classId: string, defaultBoundaryId: string }` | `Promise<ModelNode \| null>` |
| `updateComponent` | Update component properties, parent boundary, and control / data-item links | `{ updatedNode: ModelNodeEdit, defaultBoundaryId: string, baselineLinks?: LinkBaselines }` | `Promise<ComponentData \| null>` |
| `getComponentRepresentedModel` | Get linked model | `{ componentId }` | `Promise<Model \| null>` |
| `deleteComponent` | Delete the component, its data flows (every flow from or to it), and the exposures and analyses of the component and of those flows | `{ componentId }` | `Promise<boolean>` |

> **`updateComponent` takes the node, not a field bag.** There are no `componentId` / `name` / `x` / `y`
> arguments: the caller passes the component **as a `ModelNodeEdit`** and the writer reads `id`, `data.label`,
> `data.description`, `data.crownJewel`, `position`, `type`, `parentNode`, `data.controls`, and
> `data.dataItems` off it. Every one of those is presence-gated, so a node carrying only the fields the
> user edited writes only those fields, and `baselineLinks` turns the two link lists into a delta. This
> writer is the reference implementation of both contracts — see
> [Shared Write Contracts](#shared-write-contracts). `defaultBoundaryId` is what an empty `parentNode`
> resolves to.

> **Class / model binding changes** for components, boundaries, data flows, data items, and controls all flow through [`DtClass.changeElementBinding`](#dtclass) — the atomic single-mutation surface that owns destructive-sweep + rewire + constructive-upsert. The legacy per-type wrappers (`updateComponentClass`, `updateComponentRepresentedModel`, `updateBoundaryClass`, `updateBoundaryRepresentedModel`, `updateDataFlowClass`) were removed in the atomic class-change consolidation.

### Example Usage

```typescript
const dtComponent = new DtComponent(apolloClient)

// Create component node
const node = await dtComponent.createComponentNode({
  newNode: {
    id: 'temp-123',
    type: 'PROCESS',
    position: { x: 100, y: 200 },
    data: { label: 'API Server', description: 'Main API' }
  },
  classId: 'class-web-server',
  defaultBoundaryId: 'boundary-123'
})

// Rename a component and move it. Only the fields named on the node are written:
// no `data.controls` key means the control association is left untouched.
await dtComponent.updateComponent({
  updatedNode: {
    id: 'comp-123',
    position: { x: 150, y: 250 },
    data: { label: 'Updated Name' },
  },
  defaultBoundaryId: 'root-boundary-123',
})

// Attach one control without disturbing a control another client attached
// concurrently: pass the list plus the baseline this client loaded, and the
// write becomes `connect ctrl-new` rather than disconnect-all + connect-all.
await dtComponent.updateComponent({
  updatedNode: {
    id: 'comp-123',
    data: { controls: ['ctrl-existing', 'ctrl-new'] },
  },
  defaultBoundaryId: 'root-boundary-123',
  baselineLinks: { controls: ['ctrl-existing'] },
})

// Link component to another model (composition) — routes through DtClass.changeElementBinding.
await dtClass.changeElementBinding({
  elementId: 'comp-123',
  target: { kind: 'REPRESENTED_MODEL', modelId: 'other-model-456' },
})
```

---

## DtBoundary

**Source:** `packages/dt-core/src/dt-boundary/`

Manages security boundaries and trust zones.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `createBoundaryNode` | Create new boundary in the node's parent boundary (`parentNode`; `''` → `defaultBoundaryId`). Throws (`assertConnectId`) when neither is a usable id | `{ newNode: ModelNode, classId: string, defaultBoundaryId: string }` | `Promise<ModelNode \| null>` |
| `updateBoundaryNode` | Update boundary properties, zoning, conduits, and control / data-item links | `{ updatedNode: ModelNodeEdit, defaultBoundaryId: string, baselineConduits?: Conduit[], baselineLinks?: LinkBaselines }` | `Promise<BoundaryData \| null>` |
| `getBoundaryRepresentedModel` | Get linked model | `{ boundaryId }` | `Promise<Model \| null>` |
| `getDescendants` | Get direct children | `{ boundaryId }` | `Promise<{ components: DirectDescendant[], securityBoundaries: DirectDescendant[] } \| null>` |
| `deleteBoundary` | Delete boundary | `{ boundaryId }` | `Promise<boolean>` |

> Class / model binding changes route through [`DtClass.changeElementBinding`](#dtclass) — see the DtComponent block above.

#### `updateBoundaryNode` — zoning and conduit reconcile

Like `updateComponent`, this writer takes the boundary **as a `ModelNodeEdit`** and presence-gates every field it
reads off it, including the parent guard; and it routes `data.controls` / `data.dataItems` through the
same `linkInput` delta against `baselineLinks`. See [Shared Write Contracts](#shared-write-contracts) for
both. What follows is what is specific to boundaries.

Beyond the position/dimension properties, `updateBoundaryNode` also persists the boundary's **zoning** fields and reconciles its **conduit** edges in the same `updateSecurityBoundaries` mutation. The values are read off `updatedNode.data` and pass through the [boundary zoning utilities](./DATA_ACCESS_LAYER.md#boundary-zoning-utilities) before being sent:

- `zone` — sanitized via `sanitizeZone` (invalid/garbage → `null`).
- `domains` — sanitized via `sanitizeDomains` (trim, drop empties, case-insensitive de-dupe, length/count caps).
- `planes` — normalized via `normalizePlanes` (valid members only, de-duped, canonical order). Persisted as a `[String!]` field — the values are constrained to the `Plane` union app-side, not by a GraphQL enum.

**Conduit reconcile (baseline delta).** Conduits are reconciled **only when** `updatedNode.data.conduits` is present; an `undefined` buffer leaves the edges untouched (the same convention `linkInput` applies to `controls` / `dataItems` — see [Link deltas](#link-deltas--controls-and-dataitems)). When present, the method calls `buildConduitOps('OUTBOUND', …)` and `buildConduitOps('INBOUND', …)` to compute a **delta against `baselineConduits`** — peers added are `connect`-ed, peers removed are `disconnect`-ed, and justification-only changes become `update` ops. This is deliberately a delta and not a connect-all: the graph `CONDUIT` `connect` is **not idempotent**, so re-connecting an existing peer would create a duplicate parallel edge. See [`buildConduitOps`](./DATA_ACCESS_LAYER.md#buildconduitops--baseline-delta-reconcile) for the full rationale.

`baselineConduits` is the boundary's conduits **as they were on the server before the optimistic edit** — the caller snapshots them and passes them in (defaults to `[]`). On success the method re-derives `conduits` from the server response via `flattenConduits` so the caller can re-pin its baseline to server truth.

The `ADD_BOUNDARY` / `UPDATE_BOUNDARY` selections both return `zone`, `domains`, and `planes`; `UPDATE_BOUNDARY` additionally returns the `outboundConduitsConnection` / `inboundConduitsConnection` edge reads that `flattenConduits` consumes.

### Example Usage

```typescript
const dtBoundary = new DtBoundary(apolloClient)

// Create nested boundary
const boundary = await dtBoundary.createBoundaryNode({
  newNode: {
    id: 'temp-456',
    type: 'BOUNDARY',
    position: { x: 50, y: 50 },
    data: { label: 'DMZ', description: 'Demilitarized zone' }
  },
  classId: 'class-network-zone',
  defaultBoundaryId: 'root-boundary-123'
})

// Update boundary dimensions + zoning + conduits.
// `baselineConduits` is the server-truth snapshot taken before the optimistic edit;
// buildConduitOps diffs updatedNode.data.conduits against it (delta, not connect-all).
await dtBoundary.updateBoundaryNode({
  updatedNode: {
    id: 'boundary-456',
    position: { x: 50, y: 50 },
    width: 500,
    height: 400,
    data: {
      label: 'DMZ',
      zone: 'EXPOSED',
      domains: ['payments'],
      planes: ['WORKLOAD'],
      conduits: [
        { peerId: 'boundary-internal', direction: 'OUTBOUND', justification: 'app → db' },
      ],
    },
  },
  defaultBoundaryId: 'root-boundary-123',
  baselineConduits: serverConduitsBeforeEdit,
})

// Get child elements
const children = await dtBoundary.getDescendants({ boundaryId: 'boundary-456' })
```

---

## DtDataflow

**Source:** `packages/dt-core/src/dt-dataflow/`

Manages data flow edges between components.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `createDataFlow` | Create new data flow | `{ newEdge: ModelEdge, classId: string }` | `Promise<ModelEdge \| null>` |
| `updateDataFlow` | Update data flow properties, endpoints, and control / data-item links | `{ edge: ModelEdgeEdit, updates: object, baselineLinks?: LinkBaselines }` | `Promise<DataFlowData \| null>` |
| `deleteDataFlow` | Delete data flow | `{ dataFlowId }` | `Promise<boolean>` |

> Class binding changes route through [`DtClass.changeElementBinding`](#dtclass) — see the DtComponent block above.

> **Both methods take the edge, not a field bag.** `createDataFlow` reads `label`, `data.description`,
> `source`, `target`, `sourceHandle`, and `targetHandle` off `newEdge`, and on success writes the
> server-assigned id back onto that same edge before returning it. `updateDataFlow` **deep-merges
> `updates` into `edge` first**, then builds a presence-gated input from the merged edge — so a caller
> that has already merged passes `updates: {}` and the edge stands as the whole of the input. The two
> endpoints are gated for the same reason a parent boundary is, but with one difference: a data flow has
> no root to fall back to, so a named-but-empty `source` / `target` refuses rather than resolving to a
> default. See [Shared Write Contracts](#shared-write-contracts).

### Example Usage

```typescript
const dtDataflow = new DtDataflow(apolloClient)

// Create data flow between components. The edge comes back with the server's id
// written onto it (the same object, mutated in place).
const flow = await dtDataflow.createDataFlow({
  newEdge: {
    id: 'temp-789',
    source: 'component-api',
    target: 'component-database',
    sourceHandle: 'right',
    targetHandle: 'left',
    label: 'Database Queries',
    data: { description: 'SQL queries from API to DB' },
  },
  classId: 'class-sql-query',
})

// Rename the flow. `updates` is merged into `edge` first, so an already-merged
// caller passes `updates: {}`; nothing but `id` and `label` is named here, so
// nothing else is written.
await dtDataflow.updateDataFlow({
  edge: { id: flow.id, label: 'Database Queries (TLS)' },
  updates: {},
})

// Update flow classification — routes through DtClass.changeElementBinding.
await dtClass.changeElementBinding({
  elementId: flow.id,
  target: { kind: 'CLASS', classIds: ['class-encrypted-connection'] },
})
```

---

## DtDataItem

**Source:** `packages/dt-core/src/dt-dataitem/`

Manages data classification entities.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `createDataItem` | Create new data item, attached to an element and a model, optionally with controls (connect only) | `{ name, description, elementId, classId: string \| null, modelId, sensitivity?, regulatoryFlags?, origin?, isCredential?, controls? }` | `Promise<DataItem \| null>` |
| `updateDataItem` | Update data item — bundled binding + residual write. When `classId` is supplied the call routes the binding portion through `DtClass.changeElementBinding` and the residual property update through the auto-generated `updateData` mutation. `controls` follow the [link-delta](#link-deltas--controls-and-dataitems) contract against `baselineLinks`. | `{ dataItemId, name?, description?, classId?, sensitivity?, regulatoryFlags?, origin?, isCredential?, attributes?, controls?, baselineLinks? }` | `Promise<UpdateDataItemResult>` |
| `deleteDataItem` | Delete data item | `{ dataItemId }` | `Promise<boolean>` |
| `setDataProtectionFacts` | Record how long the item must stay secret, as a period or as the last year (`setDataProtectionFacts`) | `{ dataItemId, secrecyPeriod?: SecrecyPeriod \| null, secretUntil?: number \| null }` | `Promise<ProtectionFactsResult>` |

> **`setDataProtectionFacts` sends what it is given, and logs no value.** An argument left out is left out of
> the request, and the platform leaves that field as it is; `null` is sent, and clears it. The platform
> keeps the two exclusive: setting one clears the other, and a value for both is refused
> (`INCONSISTENT_VALUE`). The request is sent with no deduplication, and a failure's log line leaves the
> variables out. A refusal comes back as `{ success: false, errorCode, errorMessage }`
> (`ProtectionFactsResult`); a failure to reach the platform is thrown. The values and the platform's rules
> are in [Protection Facts → A Data Item's Secrecy](./PROTECTION_FACTS.md#a-data-items-secrecy) and
> [Link Values → A data item's secrecy](../backend/LLD/LINK_VALUES.md#a-data-items-secrecy).

> **`updateDataItem` return shape.** `UpdateDataItemResult` is `{ dataItem: DataItem \| null, bindingResult: ChangeElementBindingResult \| null, residualOk: boolean }`. The bundled return surfaces both halves so callers can render partial-failure UX: if the class binding committed but the residual property update failed, `bindingResult.success` is `true`, `dataItem` is `null`, and `residualOk` is `false`. The frontend uses this to fire a separate "settings could not be saved" toast in addition to the class-change delta-receipt snackbar.

> **Asset context is presence-gated, and `null` is not `undefined`.** The residual input emits `name`,
> `description`, `sensitivity`, `regulatoryFlags`, `origin`, and `isCredential` only when the caller
> supplies them. The asset-context fields are the expensive half of that contract: `sensitivity: null`,
> `regulatoryFlags: []`, `origin: null`, or `isCredential: null` is a **clear** and has to be said,
> whereas leaving a field out leaves the platform value alone. `isCredential: false` is an answer, not a
> clear. An unrecognised `sensitivity` or `origin` (checked against `SENSITIVITY_LEVELS` /
> [`ORIGIN_LEVELS`](./DOMAIN_MODEL.md#dataitem), then uppercased) drops to `null` with a warning rather
> than failing the save — the value typically comes from a file somebody hand-edited. `attributes` is accepted in the argument
> type but is not read by the writer; nothing in the residual mutation writes it.

> **Create sets present fields only.** `createDataItem` writes `sensitivity`, `regulatoryFlags`, `origin`,
> and `isCredential` only when given (a fresh node has nothing to clear); `isCredential: false` is written.
> An unrecognised `sensitivity` or `origin` is dropped with a warning and the field stays unset.

> **The model push is a full sync.** When `DtUpdate` pushes `data-items.json` onto existing data items, a
> field the file omits is sent as an explicit clear (`sensitivity`, `origin`, and `isCredential` as `null`,
> `regulatoryFlags` as `[]`), so the platform matches the file. Interactive callers such as the Data
> dialog send only what the user edited. `controls` are the exception: a file that lists them replaces
> the item's controls, and a file with no `controls` key leaves them as they are — see
> [Import/Export — Data Item Controls](./IMPORT_EXPORT.md#data-item-controls).

> **Three states for `classId`.** Truthy targets `CLASS`, explicit `null` targets `NONE` (sweeping
> SYSTEM-derived findings), and **omitted** attempts no binding change at all — `bindingResult` comes
> back `null`. A falsy `dataItemId` short-circuits to `{ dataItem: null, bindingResult: null, residualOk: false }`
> without a round trip.

> **The deduplication key names the fields.** `update-dataitem-<id>-<sorted input keys>` rather than
> `update-dataitem-<id>`: a class pick fires a save without awaiting it, and an id-only key would let a
> **Save** pressed during that flight join it and never be written. `DtModel.updateModel` keys the same way.

> **Every DataItem selection that feeds a client cache carries `controls { id name }`.** That is
> `ADD_DATA_ITEM`, `UPDATE_DATA_ITEM`, the `dataItems` of `UPDATE_COMPONENT` / `UPDATE_BOUNDARY` /
> `UPDATE_DATA_FLOW`, and the model `dataItems` of `DUMP_MODEL_DATA`; `DataItem.controls` is typed
> `Control[]`. A client cache that replaces a data item wholesale with whatever a response returned
> would otherwise strip the item's controls whenever the response came from a selection that left the
> field out — an element save returns its data items too. An exposure's `aboutData` (in `GET_EXPOSURES`
> and `GET_HELD_EXPOSURES_ABOUT`) carries its items' controls as ids only, `controls { id }`.

---

## DtLinkValues

**Source:** `packages/dt-core/src/dt-link-values/`

Reads and writes **link values**: the values of the link fields modules declare on a **holding**, one link between a holder (a component or a boundary) and a data item. The platform side, the rules and the refusal codes are in [Link Values](../backend/LLD/LINK_VALUES.md). The contract a module declares the fields with is in [DTModule Interface → Link fields](../modules/DT_MODULE_INTERFACE.md#link-fields).

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getLinkFieldContributions` | The link fields of the loaded modules, as served (`linkFieldContributions`) | — | `Promise<LinkFieldContributionEntry[]>` |
| `getLinkValues` | Every holding of the model, or of one holder, each read as one value per key, with its recorded times, conflicts and edge count (`linkValues`) | `modelId, holderId?` | `Promise<LinkValue[]>` |
| `getLinkItemFieldValues` | The data item fields the holding views show, and each classified item's values of them (`linkItemFieldValues`) | `modelId` | `Promise<LinkItemFieldValues>` |
| `setLinkValues` | Sets or clears values on many links, in requests of at most 500 links and 900,000 bytes, sent one after another (`setLinkValues`) | `modelId, links: LinkValuesEntry[]` | `Promise<LinkValuesRunResult>` |
| `reconcileHeldFindings` | Asks the platform to reconcile the model's held-data findings: every holding whose evaluation stamp is missing or old is evaluated, and the findings about items no longer held are deleted (`reconcileHeldFindings`) | `modelId` | `Promise<ReconcileResult>` (`{ pairsEvaluated, findingsWritten, findingsDeleted }`) |

The three reads use `fetchPolicy: 'network-only'`. `setLinkValues` sends each request with no deduplication and without its variables in a failure's log line, so no value is logged.

`reconcileHeldFindings` throws when it fails, for the caller to decide what that means: a model file import or update reports it as a warning (see [Import/Export → Held-data findings](./IMPORT_EXPORT.md#held-data-findings)).

`LinkValuesRunResult` is `{ written, refused, unsent, stopCode? }`:
- **`refused`:** each refused link by its index in the caller's list, with its ids, its code and its keys. A link refused for several reasons appears once per reason.
- **`unsent`:** the indexes of links neither written nor refused (see rules 3–5 below).

**Sending rules.**

1. **Before sending,** a holding given twice is refused (`DUPLICATE_PAIR`), and so is a link too large for any request (`TOO_LARGE`).
2. **Requests.** The rest go in requests of at most 500 links and 900,000 bytes, sent one after another.
3. **Partial refusals.** The platform writes each request all or nothing. So when it refuses some links of a request, those are recorded as refused, and the rest of the request is sent again without them, at most twice. If the second resend is refused in part too, the links left after taking out the refused ones are unsent.
4. **A request refused as a whole** (a refusal at index `-1`, or at an index outside the request) leaves its links unsent, and the run goes on with the next request.
5. **A request that fails,** or answers with an error and no refusals, stops the run. Its links and every later request's links are unsent, and `stopCode` holds the platform's error code when it answered with one.

The model file's values go through the same method; see [Import/Export → Link Values](./IMPORT_EXPORT.md#link-values).

### GraphQL Definitions

`GET_LINK_FIELD_CONTRIBUTIONS`, `GET_LINK_VALUES`, `GET_LINK_ITEM_FIELD_VALUES`, `SET_LINK_VALUES` and `RECONCILE_HELD_FINDINGS`, in `dt-link-values-gql.ts`.

---

## DtRiskRegister

**Source:** `packages/dt-core/src/dt-risk-register/`; types in `packages/dt-core/src/interfaces/risk-register-interface.ts`

The client of the platform's **risk register**: one method per GraphQL field. The platform side, the fields' rules and the refusal codes are in [Risk Register](../backend/LLD/RISK_REGISTER.md).

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `read` | One model's register, every risk with its evidence (`riskRegister`). A model that does not exist reads as `[]` | `modelId` | `Promise<RiskRow[]>` |
| `readAll` | Risks across models with an evidence summary (`riskRegisterAll`). No `modelIds` reads every model | `modelIds?` | `Promise<RiskRegisterAllAnswer>` |
| `create` | Creates a risk (`riskRegisterCreate`); `null` when the model does not exist | `modelId, input: RiskCreateInput` | `Promise<string \| null>` |
| `update` | Changes a risk's fields (`riskRegisterUpdate`) | `riskId, expectedRev, changes: RiskUpdateChanges` | `Promise<boolean>` |
| `setStatus` | Opens or closes a risk (`riskRegisterSetStatus`) | `riskId, status: 'open' \| 'closed', expectedRev` | `Promise<boolean>` |
| `delete` | Deletes a risk and its evidence links (`riskRegisterDelete`) | `riskId, expectedRev` | `Promise<boolean>` |
| `link` | Links evidence (`riskRegisterLink`) | `riskId, evidence` | `Promise<boolean>` |
| `unlink` | Removes the evidence of one key (`riskRegisterUnlink`) | `riskId, evidenceKey` | `Promise<boolean>` |
| `relink` | Replaces the evidence of one key (`riskRegisterRelink`) | `riskId, evidence` | `Promise<boolean>` |

**`false` is not an error.** `update`, `setStatus` and `delete` answer `false` for a stale revision, a lost race or a risk that does not exist; reload and show what won. `link`, `unlink` and `relink` answer `false` when the risk or the key is not there, and `relink` also when the evidence changed meanwhile.

**No cache, no retries.** Reads use `fetchPolicy: 'no-cache'`, so a stale answer never hides a revision. Writes are sent once.

**Answers are checked.** `parseRiskRegister` and `parseRiskRegisterAll` (both exported) parse the JSON answers and check the shape: every risk has a string `riskId` and a numeric `rev`; in `read`, every risk has an `evidence` array and every evidence row an `anchorIds` array; `readAll` has `risks`, `truncated` and `limit`. An answer that fails is a `BAD_ANSWER` error.

### Errors

Every failure is a `RiskRegisterRequestError` with a `code` to branch on (`riskRegisterErrorCode`). The message is for the console: in production the server sends only the code.

| `code` | When |
|--------|------|
| `RISK_INPUT_INVALID`, `RISK_EVIDENCE_UNJUDGED`, `RISK_EVIDENCE_REFUSED`, `RISK_ANCHOR_NOT_FOUND`, `RISK_REFID_COLLISION` | The register refused the request. See [Risk Register → Errors](../backend/LLD/RISK_REGISTER.md#errors) |
| `FORBIDDEN`, `UNAUTHENTICATED`, `GRAPHQL_VALIDATION_FAILED` | Kept as the server sent them |
| `UNKNOWN` | Any other GraphQL error |
| `NETWORK` | A failure with no GraphQL error: the request did not get an answer |
| `BAD_ANSWER` | The answer is not the JSON the field returns |

The vocabularies, caps and error codes the client shares with the platform are exported from the package root and from the subpath `@dethernety/dt-core/risk-register` (see [README → Risk register subpath](./README.md#risk-register-subpath)).

### GraphQL Definitions

`RISK_REGISTER`, `RISK_REGISTER_ALL`, `RISK_REGISTER_CREATE`, `RISK_REGISTER_UPDATE`, `RISK_REGISTER_LINK`, `RISK_REGISTER_UNLINK`, `RISK_REGISTER_RELINK`, `RISK_REGISTER_SET_STATUS` and `RISK_REGISTER_DELETE`, in `dt-risk-register-gql.ts`.

---

## DtClass

**Source:** `packages/dt-core/src/dt-class/`

Manages entity classifications, templates, and atomic class / model binding.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `changeElementBinding` | Atomically change an element's class / representedModel / none binding (destructive sweep + rewire + constructive upsert). The single sanctioned write path for `IS_INSTANCE_OF` and `REPRESENTS_MODEL` edges. | `{ elementId, target: ClassBinding \| RepresentedModelBinding \| NoBinding }` | `Promise<ChangeElementBindingResult>` |
| `getComponentClass` | Get component's classification | `{ componentId }` | `Promise<Class \| undefined>` |
| `getBoundaryClass` | Get boundary's classification | `{ boundaryId }` | `Promise<Class \| undefined>` |
| `getDataFlowClass` | Get data flow's classification | `{ dataFlowId }` | `Promise<Class \| undefined>` |
| `getDataClass` | Get data class by ID | `{ dataClassId }` | `Promise<Class \| undefined>` |
| `getClassById` | Get any class by ID, routed on `classType` (`component` \| `boundary` \| `dataflow` \| `data` \| `control`); an unrecognised type returns `undefined` without a round trip | `{ classId, classType }` | `Promise<Class \| undefined>` |
| `getControlClasses` | Get control classes, filtered by raw module / class `where` conditions | `{ moduleWhere, classWhere }` | `Promise<Module[]>` — modules with their `controlClasses` flattened |
| `getControlClassById` | Get specific control class | `{ classId }` | `Promise<Class \| null>` |
| `matchClasses` | Match element names / descriptions against a class corpus | `{ elements, classLabel, componentType?, moduleIds?, topN?, fields? }` | `Promise<{ matches, unmatched, vectorAvailable }>` |
| `listClasses` | Paginated, filterable, facetted class browse | `{ classLabel, componentType?, search?, categories?, moduleIds?, offset?, limit? }` | `Promise<{ items, totalCount, facetCounts }>` |
| `setInstantiationAttributes` | Set per-instance `IS_INSTANCE_OF` edge attributes | `{ componentId, classId, attributes }` | `Promise<boolean>` |
| `setInstantiationAttributesWithStaleCount` | Same write, with the disposition-staleness count the picker needs | `{ componentId, classId, attributes }` | `Promise<{ success, staleFlippedCount, errorMessage }>` |
| `getAttributesFromClassRelationship` | Get instantiation attributes for one (element, class) pair | `{ componentId, classId }` | `Promise<object>` (empty object when none) |

> **`componentId` names any element.** The two instantiation-attribute writers and the reader take a
> parameter called `componentId`, but it carries the id of whichever element holds the `IS_INSTANCE_OF`
> edge — `DtControl.setInstantiationAttributes` passes a Control id straight through. There is no
> `elementType` argument; the class id disambiguates.

> **Two instantiation writers, one mutation.** `setInstantiationAttributes` selects only `{ success }`
> from `SetInstantiationAttributesResult` so its callers keep binding a boolean.
> `setInstantiationAttributesWithStaleCount` selects `{ success, staleFlippedCount, errorCode, errorMessage }`
> and is what the frontend picker save path uses, because it needs `staleFlippedCount` and propagates
> `errorMessage`. The model update (`DtUpdate`, `DtUpdateSplit`) uses it too, for `errorMessage` alone,
> so a refused answer write names the platform's reason. Neither selects the result's
> `unresolvedReferences`: the UI reads that marker on the exposures and countermeasures themselves.

### `changeElementBinding` — atomic class / model binding

Single mutation that replaces five legacy per-type wrappers (`updateComponentClass`, `updateBoundaryClass`, `updateDataFlowClass`, `updateControlClass`, `updateBoundaryRepresentedModel`). Every binding transition — class → class, class → none, none → class, class → represented-model, represented-model → class — runs in one Bolt transaction with destructive sweep of stale derived findings, idempotent rewire, and scoped exposure / countermeasure upsert.

```typescript
const result = await dtClass.changeElementBinding({
  elementId: 'comp-1',
  target: { kind: 'CLASS', classIds: ['cc-webserver'] },
})

if (result.success) {
  // result.deltas: instantiatedDerivedExposures, deletedDerivedExposures,
  //                instantiatedDerivedCountermeasures, deletedDerivedCountermeasures,
  //                preservedCustomExposures, preservedCustomCountermeasures
  console.log(result.deltas)
} else {
  // result.errorCode is one of:
  //   VALIDATION_ERROR | ELEMENT_NOT_FOUND | CLASS_NOT_FOUND | MODEL_NOT_FOUND
  //   ORPHAN_CLASS_REFUSED | REPRESENTED_MODEL_NOT_ALLOWED | MODULE_ERROR | DATABASE_ERROR
  console.error(result.errorCode, result.errorMessage)
}
```

Target shapes:
- `{ kind: 'CLASS', classIds: string[] }` — bind to one or more classes (Controls allow multi-class; other elements take a single id)
- `{ kind: 'REPRESENTED_MODEL', modelId: string }` — bind to a model (Components / Security Boundaries only)
- `{ kind: 'NONE' }` — unbind; sweeps all SYSTEM-derived findings, preserves USER-authored ones

Identity transitions (target equals current) short-circuit server-side with zero deltas — safe to retry.

**Mutex scope.** Calls are serialised on a `binding_<elementId>` key, but only **within one `DtClass`
instance**. Cross-store / cross-instance races fall through to the backend `executeWrite` — the
client-side mutex is a latency hedge, not a distributed coordination primitive.

**Cancel-on-replace.** `matchClasses` and `listClasses` route through `dtUtils.withCancellableLatest`
keyed by `matchClasses:<classLabel>:<componentType>` / `listClasses:<classLabel>:<componentType>`, so
a newer call for one kind of class supersedes an earlier one while calls for other kinds proceed in parallel —
the same pattern [`DtMitre.matchTechniques`](#dtmitre) uses.

### Special Handling

The DtClass implementation includes special handling for:
- Base64-encoded YAML guides — automatically decoded and parsed
- Malformed data — logs warnings and returns partial results
- Template schema extraction — parses JSONForms schema/uischema

---

## DtModule

**Source:** `packages/dt-core/src/dt-module/`

Manages the module registry and lists module frontends.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getModules` | Get all modules | `none` | `Promise<Module[]>` |
| `getModuleById` | Get module by ID | `moduleId: string` (positional) | `Promise<Module>` |
| `getModuleByName` | Get module by name | `moduleName: string` (positional) | `Promise<Module>` |
| `saveModule` | Save a module's attributes (serialised JSON) | `{ moduleId, attributes }` | `Promise<Module>` |
| `resetModule` | Reset module to defaults | `moduleId: string` (positional) | `Promise<boolean>` |
| `getFrontendModuleManifest` | The module frontends the UI can load (`network-only`): name, version, `available`, bundle `hash`, `size` and `url`, `components`, `hostApi`. No bundle text | `none` | `Promise<FrontendModuleManifest[]>` |

> **Argument style is not uniform here.** `getModuleById`, `getModuleByName`, and `resetModule` take a
> bare positional string; `saveModule` takes an options object. `saveModule` throws when either
> `moduleId` or `attributes` is missing, rather than returning a null result.

The bundle itself is not a GraphQL operation: dt-ui fetches it from the manifest entry's `url`
(`/module-bundles/<name>/<hash>/bundle.js`). See [Dynamic Module System](../frontend/LLD/MODULE_SYSTEM.md#module-loading-flow).

---

## DtClassIdentity

**Source:** [`packages/dt-core/src/dt-class-identity/`](../../../packages/dt-core/src/dt-class-identity/)

Class-identity admin surface — modules with install lifecycle + orphaned-class lists, the in-memory event log, and the four admin mutations that back the **Operations** tab of the modules page. Every method targets an admin-gated server operation; calls fail with `ForbiddenException` if the caller does not have the admin role.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getModulesWithIdentity` | Modules augmented with `idRebindPolicy`, `lastInstallStatus`, `lastAttemptedInstall`, `lastAuthoritativeInstall`, `rebindConflicts`, `constraintsHealthy`, and the seven `orphaned*Classes` lists | `none` | `Promise<Module[]>` |
| `getClassIdentityEvents` | Events from the in-memory ring buffer (max 1000, drop-oldest, process-local) | `{ kind?, moduleName?, since? }` | `Promise<ClassIdentityEvent[]>` |
| `migrateClassId` | Admin: align the DB id of a `(Module, *Class)` pair to a new id. Server-side: `requireAdmin(ctx)`; emits audit log + `kind: 'rebind', policy: 'audit'` event | `{ moduleName, className, classKind, newId }` | `Promise<boolean>` |
| `reviveOrphanedClass` | Admin: revive an orphaned class (HAS_ORPHANED_CLASS → HAS_CLASS). Idempotent. Server-side: `requireAdmin(ctx)`; emits audit log + `kind: 'revive'` event | `{ classId, classKind }` | `Promise<boolean>` |
| `deleteOrphanedClass` | Admin: hard-delete an orphaned class. `cascade` is required; `cascade=false` (the operator default in the UI) refuses with a non-zero incident count. `cascade=true` DETACH DELETEs the class AND every incident instance — capped at 1000 server-side. Server-side: `requireAdmin(ctx)` | `{ classId, classKind, cascade }` | `Promise<boolean>` |
| `runIdentityMigration` | Admin: re-run the idempotent class-identity cleanup. `dryRun=true` reports planned actions without writing. Server-side: `requireAdmin(ctx)` | `{ dryRun }` | `Promise<IdentityMigrationReport>` |

**Authz model.** Every method maps to a server operation gated by `requireAdmin(ctx)` at resolver entry — UI gating in the Modules page is defence-in-depth, the server gate is the only enforcement. See the backend [`ClassIdentityResolverService`](../backend/LLD/CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#6-classidentityresolverservice) for the audit-log + admin-check details.

### Example Usage

```typescript
import { DtClassIdentity } from '@dethernety/dt-core'

const dtClassIdentity = new DtClassIdentity(apolloClient)

// Fetch modules with the admin surface populated
const modules = await dtClassIdentity.getModulesWithIdentity()
const blocked = modules.filter(m => m.lastInstallStatus === 'unavailable')

// Resolve a strict-mode rebind conflict by adopting the module-declared id
for (const conflict of blocked[0].rebindConflicts ?? []) {
  await dtClassIdentity.migrateClassId({
    moduleName: blocked[0].name,
    className: conflict.className,
    classKind: conflict.classKind,
    newId: conflict.moduleDeclaredId,
  })
}

// Re-run the cleanup migration (dry-run first)
const plan = await dtClassIdentity.runIdentityMigration({ dryRun: true })
console.log(`${plan.totalActions} actions planned`)
```

---

## DtControl

**Source:** `packages/dt-core/src/dt-control/`

Manages security controls.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getControls` | Get all controls | `{ folderId?: string }` | `Promise<Control[]>` |
| `getControl` | Get a single control by ID | `{ controlId }` | `Promise<Control \| null>` |
| `getControlsByIds` | Batched control + class metadata fetch (de-duplicates input; no round trip on an empty list) | `{ ids: string[] }` | `Promise<Control[]>` |
| `createControl` | Create new control, bound to zero or more control classes | `{ newControl: Control, classIds: string[] \| null, folderId }` | `Promise<Control \| null>` |
| `updateControl` | Update control — bundled binding + residual write. The binding portion routes through `DtClass.changeElementBinding` and the residual property update through the auto-generated `updateControls` mutation. | `{ controlId, name, description, controlClasses: string[], folderId }` | `Promise<UpdateControlResult>` |
| `deleteControl` | Delete control | `{ controlId }` | `Promise<boolean>` |
| `findControls` | Filtered control search; an `elementIds` filter takes a Cypher-helper path instead of the polymorphic interface query | `{ controlId?, name?, classId?, classType?, elementIds?, moduleId?, moduleName? }` | `Promise<Control[]>` |
| `assignControlToElements` | Attach a control to components, boundaries, data flows and data items, read-before-write so an already-attached pair is not re-created | `{ controlId, elementIds }` | `Promise<Control \| null>` |
| `getControlsAssignedModels` | Which models each control supports | `{ ids: string[] }` | `Promise<Map<string, string[]>>` |
| `getControlInstantiationAttributes` | Per-`(Control, ControlClass)` edge attributes | `{ controlIds: string[] }` | `Promise<{ controlId, classId, attributes }[]>` |
| `controlGaps` | Control-gap analysis over the MITRE framework chain — unmitigated / unaddressable exposures, recommended controls, coverage summary | `{ modelId, topN?, limit? }` | `Promise<ControlGapsResult>` |
| `controlCandidatesForType` | Controls whose classes support the given element types, with per-class fit detail | `{ elementTypes, moduleIds? }` | `Promise<ControlCandidate[]>` |
| `setInstantiationAttributes` | Set the control's per-instance class-edge attributes | `{ controlId, classId, attributes }` | `Promise<{ success, errorMessage }>` |

> **`updateControl` return shape.** `UpdateControlResult` is `{ control: Control \| null, bindingResult: ChangeElementBindingResult \| null, residualOk: boolean }` — the same bundled shape as `updateDataItem` above, so callers can render two distinct snackbars when the binding committed but the residual property update failed. See [`changeElementBinding`](#dtclass) for the binding-portion contract.

> **`controlClasses` is required, and its emptiness is meaningful.** Unlike `updateDataItem`'s optional
> `classId`, `updateControl` always attempts a binding change: a non-empty list targets `CLASS` (Controls
> are the one element type that may hold several), an **empty** list targets `NONE`. The backend
> identity-short-circuits when the target already matches. A falsy `controlId` short-circuits client-side
> to `{ control: null, bindingResult: null, residualOk: false }`.

> **`assignControlToElements` reads before it writes.** `connect` compiles to a bare relationship
> `CREATE`, so connecting an already-attached pair appends a parallel `SUPPORTS` edge. The method reads
> the current set and connects only the difference — the same non-idempotence that drives the
> [link deltas](#link-deltas--controls-and-dataitems) and the conduit reconcile. The difference goes as
> one `in` operand on each of the four typed paths — `supportedComponents`, `supportedBoundaries`,
> `supportedDataFlows`, `supportedData` — so the write stays the same size however many elements it
> names. `FIND_CONTROLS` reads exactly those four, and the read has to cover every path the write
> connects on: a path the read missed would get a duplicate edge on every repeat call. The returned
> control's synthesized `elements` joins the elements of all four paths, data items included.

> **`setInstantiationAttributes` delegates.** It calls `DtClass.setInstantiationAttributesWithStaleCount`
> with the control id as `componentId` and narrows the result to `{ success, errorMessage }`.

---

## DtFolder

**Source:** `packages/dt-core/src/dt-folder/`

Manages organizational folders.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getFolders` | Get every folder, each with its `parentFolder` flattened to a single object | `none` | `Promise<Folder[]>` |
| `getContentIndex` | Get every model and control in every folder, with only its id, name and folder id (`GET_CONTENT_INDEX`, `network-only`) | `none` | `Promise<ContentIndex>` |
| `createFolder` | Create new folder | `folder: Folder` (positional) | `Promise<Folder>` |
| `updateFolder` | Update folder | `folder: Folder` (positional) | `Promise<boolean>` |
| `deleteFolder` | Delete folder | `folderId: string` (positional) | `Promise<boolean>` |

> **Positional arguments, and the whole folder.** Like three of the `DtModule` methods and unlike the
> rest of dt-core, `DtFolder` takes bare positional arguments rather than an options object.
> `createFolder` and `updateFolder` take the folder
> itself and read `name`, `description`, and `parentFolder.id` off it. `updateFolder` does **not**
> presence-gate: it always writes `name` and `description` (empty-string-coalesced), and rebinds
> `parentFolder` whenever the folder names one. It returns a boolean, not the updated folder — callers
> that need the new state re-read through `getFolders`. The hierarchy is not a query argument; it is
> reconstructed from the `parentFolder` on each returned folder.

> **The content index is for a search over the folders.** `getContentIndex` reads all models and
> controls in one light query instead of the full model and control queries per folder. It resolves
> `ContentIndex` (`{ models, controls }`, both `ContentIndexEntry[]`), where each entry is
> `{ id, name, folderId? }`: `name` is an empty string when the item has none, and `folderId` is
> absent for an item at the root (Home), whose folder relation (a list of at most one) is empty. A failed
> query throws; dt-ui's `folderStore.fetchContentIndex` catches it, for the
> [Browser search](../frontend/FRONTEND_ARCHITECTURE.md#browser-search) and its other readers.

---

## DtAnalysis

**Source:** `packages/dt-core/src/dt-analysis/`

Manages AI-powered security analysis workflows.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `findAnalysisClasses` | Get available analysis types | `{ classType?, moduleId?, classId?, className? }` | `Promise<AnalysisClass[] \| null>` |
| `findAnalyses` | Find analyses by criteria | `{ name?, analysisId?, classId?, elementId?, classType?, moduleId? }` | `Promise<Analysis[] \| null>` |
| `createAnalysis` | Create an analysis on an element | `{ id, elementId, name, description, type?, category?, analysisClassId }` | `Promise<Analysis \| null>` |
| `updateAnalysis` | Update analysis properties | `{ analysisId, name, description, type?, category? }` | `Promise<Analysis \| null>` |
| `deleteAnalysis` | Delete analysis | `{ analysisId }` | `Promise<boolean>` |
| `runAnalysis` | Execute analysis; resolves the **session id** | `{ analysisId, additionalParams? }` | `Promise<string \| null>` |
| `resumeAnalysis` | Continue a paused analysis with user input | `{ analysisId, userInput }` | `Promise<string \| null>` |
| `getAnalysisValues` | Read one keyed value off an analysis | `{ analysisId, valueKey }` | `Promise<object \| null>` |
| `getDocument` | Read a filtered document produced by an analysis | `{ analysisId, filter }` | `Promise<object \| null>` |
| `subscribeToStream` | Real-time updates — returns the raw Apollo observable | `{ sessionId }` | `Observable<FetchResult<any>> \| null` |
| `startChat` | Interactive chat against an analysis | `{ analysisId, userQuestion }` | `Promise<{ sessionId } \| null>` |

> **The caller supplies the analysis id.** `createAnalysis` takes a client-generated `id` so retries are
> idempotent end to end: both the deduplication key (`create-analysis-<id>`) and the server-side `MERGE`
> key on it. A wrapper-generated id would defeat that.

> **`runAnalysis` and `resumeAnalysis` resolve a session id string,** not a session object — the value to
> hand to `subscribeToStream`. Both return `null` when a required argument is missing, without a round
> trip, and both pass `deduplicationKey: false` — as does `startChat` — so a second invocation never
> joins an in-flight one.

### Subscription Pattern

`subscribeToStream` hands back the Apollo observable directly; there is no callback argument and no
wrapper subscription object. The caller subscribes and owns the teardown.

```typescript
const dtAnalysis = new DtAnalysis(apolloClient)

// Start the analysis — the result IS the session id
const sessionId = await dtAnalysis.runAnalysis({ analysisId: 'analysis-123' })
if (!sessionId) return

const observable = dtAnalysis.subscribeToStream({ sessionId })
const subscription = observable?.subscribe({
  next: (result) => {
    console.log('Analysis update:', result.data)
  },
})

// Later: cleanup
subscription?.unsubscribe()
```

---

## DtReportDetails

**Source:** `packages/dt-core/src/dt-report-details/`; types in `packages/dt-core/src/interfaces/report-details-interface.ts`

An analysis's report details: the client a report is prepared for, its author, its project and the user's custom fields. dt-ui's report kit (`reportDetails.get`) and its Report details dialog read and save them through this class.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `get` | The analysis's report details, read live (`reportDetails`). `null` when the analysis is bound to no element | `analysisId` | `Promise<ReportDetails \| null>` |
| `suggest` | The newest report details among the other analyses of the same element(s) (`suggestReportDetails`). `null` when none has any | `analysisId` | `Promise<ReportDetails \| null>` |
| `set` | Writes the keys given: a value writes it, `null` clears it, a key left out stays as it is; `customFields` replaces the whole list (`setReportDetails`). Returns the details as stored | `analysisId, changes: ReportDetailsChanges` | `Promise<ReportDetails \| null>` |

**Answers are in the shape a report reads.** A key is present only when it holds a non-empty string; a custom field without a text label and value is dropped, and an empty list leaves `customFields` out. Reads use `network-only`, since the details can change in the dialog at any time. Reads retry transport failures through `DtUtils`; `set` is not retried and not deduplicated, and its failure log leaves out the variables (the details are the user's text).

### Errors

Every failure is a `DtRequestError` whose `code` is the server's first `extensions.code` (for example `REPORT_DETAILS_TOO_LARGE`, `ANALYSIS_NOT_BOUND`, `FORBIDDEN`), or `null` when none carries one. Callers choose their text by the code: in production the server sends only the code.

### GraphQL Definitions

`REPORT_DETAILS`, `SUGGEST_REPORT_DETAILS` and `SET_REPORT_DETAILS`, in `dt-report-details-gql.ts`. dt-ws's `dt-core-documents.spec.ts` checks that each sends every argument as the schema types it and selects every field of `ReportDetails` and `ReportDetailField`.

---

## DtIssues

**Source:** `packages/dt-core/src/dt-issues/`; types in `packages/dt-core/src/interfaces/issues-interface.ts`

The client of the platform's **issue service**: one method per GraphQL field, and one that reads the issue classes. The platform side, the fields' rules and the refusal codes are in [Issue Service](../backend/LLD/ISSUE_RESOLVER.md).

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `list` | Issues with their links, unfinished first (`issueList`). No `modelId` reads every model | `modelId?` | `Promise<IssueListAnswer>` |
| `detail` | One issue with its log and its duplicates (`issueDetail`) | `id` | `Promise<IssueDetail \| null>` |
| `classes` | The issue classes, each with the template of its own fields | — | `Promise<IssueClassRecord[]>` |
| `linkTargets` | What each id names (`issueLinkTargets`). An id that names nothing is left out | `ids` | `Promise<IssueLinkTarget[]>` |
| `modelDeleteCount` | How many issues a delete of the model would delete (`issueModelDeleteCount`) | `modelId` | `Promise<IssueModelDeleteCount>` |
| `create` | Creates an issue with its links, all or nothing (`issueCreate`) | `input: IssueInput` | `Promise<string>` |
| `update` | Changes fields: one left out stays, `null` clears it (`issueUpdate`) | `id, expectedRev, changes: IssueChanges` | `Promise<boolean>` |
| `setStatus` | Sets the status, and replaces the close reason and the note (`issueSetStatus`) | `id, expectedRev, change: IssueStatusChange` | `Promise<boolean>` |
| `closeAsDuplicates` | Closes issues as duplicates of the one that stays, all or none (`issueCloseAsDuplicates`) | `survivorId, duplicates: IssueRev[]` | `Promise<boolean>` |
| `delete` | Deletes an issue with its links and log (`issueDelete`) | `id, expectedRev` | `Promise<boolean>` |
| `link` | Links things to an issue (`issueLink`) | `id, targetIds` | `Promise<boolean>` |
| `unlink` | Removes a link (`issueUnlink`) | `id, linkId` | `Promise<boolean>` |
| `addNote` | Adds a note (`issueAddNote`); `null` when the issue does not exist | `id, text` | `Promise<string \| null>` |
| `updateNote` | Changes one of the user's own notes (`issueUpdateNote`) | `id, entryId, text` | `Promise<boolean>` |
| `deleteNote` | Deletes one of the user's own notes (`issueDeleteNote`) | `id, entryId` | `Promise<boolean>` |

**`false` is not an error.** `update`, `setStatus`, `closeAsDuplicates` and `delete` answer `false` for a stale revision, a lost race or an issue that does not exist: reload and show what won. `link`, `unlink`, `updateNote` and `deleteNote` answer `false` when the issue, the link or the user's own note is not there.

**No cache, no retries.** Reads use `fetchPolicy: 'no-cache'`, so a stale answer never hides a revision. Writes are sent once.

### Errors

Every failure is an `IssueRequestError` with a `code` to branch on. The message is for the console: in production the server sends only the code.

| `code` | When |
|--------|------|
| `ISSUE_INPUT_INVALID`, `ISSUE_CLASS_NOT_FOUND`, `ISSUE_TARGET_NOT_FOUND`, `ISSUE_DUPLICATE_INVALID` | The service refused the request. See [Issue Service → Errors](../backend/LLD/ISSUE_RESOLVER.md#errors) |
| `FORBIDDEN`, `UNAUTHENTICATED`, `GRAPHQL_VALIDATION_FAILED` | Kept as the server sent them |
| `UNKNOWN` | Any other GraphQL error |
| `NETWORK` | The request did not get an answer |
| `BAD_ANSWER` | The answer does not have the expected shape |

### GraphQL Definitions

In `dt-issues-gql.ts`. The vocabularies, caps, error codes and `isExposureLinkSettled` are in `issues.ts`.

---

## MITRE Framework Classes

### DtMitreAttack

**Source:** `packages/dt-core/src/dt-mitreattack/`

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getMitreAttackTactics` | Get all ATT&CK tactics, in matrix order (`matrix_order`; a tactic without one sorts last) | `none` | `Promise<MitreAttackTactic[]>` |
| `getMitreAttackTechniquesByTactic` | Get the techniques of one tactic | `{ tacticId }` | `Promise<MitreAttackTechnique[]>` |
| `getMitreAttackTechnique` | Get one technique by its ATT&CK id | `{ attackId }` | `Promise<MitreAttackTechnique \| null>` |
| `findMitreAttackTechniques` | Search techniques with a raw GraphQL filter object | `{ query: object }` | `Promise<MitreAttackTechnique[]>` |
| `getMitreAttackMitigations` | Get all mitigations | `none` | `Promise<MitreAttackMitigation[]>` |
| `getMitreAttackMitigation` | Get one mitigation by its ATT&CK id | `{ attackId }` | `Promise<MitreAttackMitigation \| null>` |

The `attackId` parameters carry an ATT&CK id (`T1566`, `M1049`) and are sent as the schema's `attack_id`
variable, not the node's internal id.

The matrix order is the `matrix_order` the ingest stamps on each tactic from the ATT&CK bundle's own ordered
tactic list, so a new ATT&CK release reorders the matrix without a code change.

### DtMitreAtlas

**Source:** `packages/dt-core/src/dt-mitreatlas/`

Read access to the MITRE ATLAS reference data. ATLAS is its own framework, keyed by `atlas_id`, with its own
matrix ordered by `matrix_order` as ATT&CK's is.

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `findMitreAtlasTechniques` | Search techniques with a raw `MitreAtlasTechniqueWhere` filter object; each technique's `tactics` come back in matrix order | `{ query: object }` | `Promise<MitreAtlasTechnique[]>` |
| `getMitreAtlasTechnique` | Get one technique by its ATLAS id, with its related entries (parent, sub-techniques, mitigations, cited ATT&CK techniques) and its `tactics` in matrix order | `{ atlasId }` | `Promise<MitreAtlasTechnique \| null>` |
| `getMitreAtlasMitigation` | Get one mitigation by its ATLAS id, with the techniques it works against | `{ atlasId }` | `Promise<MitreAtlasMitigation \| null>` |
| `getMitreAtlasMitigations` | Get all ATLAS mitigations | `none` | `Promise<MitreAtlasMitigation[]>` |
| `getMitreAtlasTactics` | Get all ATLAS tactics, in ATLAS matrix order (a tactic without a position sorts last) | `none` | `Promise<MitreAtlasTactic[]>` |

### DtMitreDefend

**Source:** `packages/dt-core/src/dt-mitredefend/`

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `fetchMitreDefendTactics` | Get all D3FEND tactics | `none` | `Promise<MitreDefendTactic[] \| null>` |
| `getMitreDefendTechniquesByTactic` | Get the techniques of one tactic | `{ tacticId }` | `Promise<MitreDefendTechnique[]>` |
| `getMitreDefendTechnique` | Get one technique by its D3FEND id | `{ d3fendId }` | `Promise<MitreDefendTechnique \| null>` |

None of these classes exposes a keyword search of its own — `findMitreAttackTechniques` and
`findMitreAtlasTechniques` take a raw GraphQL filter rather than a search string, and D3FEND has no
equivalent. Free-text matching against any corpus goes through [`DtMitre.matchTechniques`](#dtmitre).

---

## DtExposure

**Source:** `packages/dt-core/src/dt-exposure/`

Manages exposures (security weaknesses) attached to model elements, plus their disposition lifecycle.

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getExposures` | Get all exposures for an element | `{ elementId }` | `Promise<Exposure[]>` |
| `getExposure` | Get exposure by ID | `{ exposureId }` | `Promise<Exposure>` |
| `getHeldExposuresAbout` | The held-data findings about one data item, at every holder of it, each with the holder it is attached to (a component or a boundary) as `holder: { id, name }` | `{ dataItemId }` | `Promise<HeldExposureAbout[]>` |
| `getExposureTechniqueLinks` | The ATT&CK and ATLAS techniques that exploit an exposure, with each `EXPLOITED_BY` edge's `justification` (what a supersede copies) | `{ exposureId }` | `Promise<{ exploitedBy, exploitedByAtlas } \| null>` (`ExposureTechniqueLinks`; null when the exposure does not exist) |
| `createExposure` | Create exposure on an element. `attackTechniqueLinks`, when given, replaces `attackTechniqueIds` and carries each edge's justification; `atlasTechniqueLinks` connects ATLAS techniques (`exploitedByAtlas`) | `{ exposure, elementId, attackTechniqueIds, attackTechniqueLinks?, atlasTechniqueLinks? }` | `Promise<Exposure>` |
| `updateExposure` | Update exposure properties + technique links (written as a delta, see below) | `{ exposureId, exposure, attackTechniqueIds, atlasTechniqueIds? }` | `Promise<Exposure>` |
| `deleteExposure` | Delete exposure; fires the SUPERSEDED-staleness companion when `exposureName` is supplied | `{ exposureId, exposureName? }` | `Promise<boolean>` |
| `disposeExposure` | Author or replace a disposition | `{ exposureId, kind, reason }` | `Promise<DispositionMutationResult>` |
| `clearDisposition` | Clear a disposition (idempotent) | `{ exposureId }` | `Promise<DispositionMutationResult>` |
| `reAffirmDisposition` | Thin alias for `disposeExposure` (caller-narrative clarity; identical wire call) | `{ exposureId, kind, reason }` | `Promise<DispositionMutationResult>` |

> **Technique links are written as a delta.** `updateExposure` reads the exposure's current links and writes only the change: an id that left a list is disconnected and a new id is connected, so a link the user kept keeps its edge and the `justification` on it. `attackTechniqueIds` is the full ATT&CK list. `atlasTechniqueIds` is the full ATLAS list; when it is omitted, the ATLAS links are left as they are. `updateExposure` throws when the exposure does not exist.

> **Held-data findings.** `getHeldExposuresAbout` reads the exposures with `heldData: true` related to the item, filtering by `aboutData: { some: { id: { eq: $dataItemId } } }` (the variable is an `ID!`), with `fetchPolicy: 'network-only'`. Each row carries the `GET_EXPOSURES` fields and `ofClassId`, the class the finding comes from. `holder` is the finding's component, else its boundary, else `null`.

> **Disposition return contract.** `disposeExposure` / `clearDisposition` resolve a [`DispositionMutationResult`](#disposition-operations) envelope. Domain errors (validation, not-found, database) return `success: false` with `errorCode` + `errorMessage` set rather than throwing; only transport / network errors propagate as exceptions.

> **USER-copy-delete companion.** When `deleteExposure` is called with `exposureName`, it fires a fire-and-forget `updateExposures` (`FLIP_SUPERSEDED_STALE`) that sets `dispositionStale: true` on any `SUPERSEDED` exposure whose `dispositionReason` contains the single-quote-wrapped name (`'<name>'`). The companion swallows its own errors and never blocks the delete return. When `exposureName` is omitted the companion is skipped — without a name a bare-substring match could flip unrelated dispositions.

### Example Usage

```typescript
const dtExposure = new DtExposure(apolloClient)

// Dispose a SYSTEM-generated exposure instead of deleting it
const result = await dtExposure.disposeExposure({
  exposureId: 'exp-123',
  kind: 'RISK_ACCEPTED',
  reason: 'Accepted by security review board, ticket SEC-...',
})
if (!result.success) {
  console.error(result.errorCode, result.errorMessage)
}

// Clear a disposition (idempotent — no-op clear still returns success: true)
await dtExposure.clearDisposition({ exposureId: 'exp-123' })

// Delete a USER copy and flip staleness on the SYSTEM original it superseded
await dtExposure.deleteExposure({ exposureId: 'exp-456', exposureName: 'SQL Injection (custom)' })
```

### GraphQL Definitions

```typescript
// dt-exposure-gql.ts exports:
GET_EXPOSURES         // Exposures for an element (incl. 5 disposition fields)
GET_EXPOSURE          // Single exposure by ID (incl. 5 disposition fields)
GET_HELD_EXPOSURES_ABOUT // Held-data findings about one data item, with their component or boundary
ADD_EXPOSURE          // createExposures
UPDATE_EXPOSURE       // updateExposures (selection includes disposition fields)
DELETE_EXPOSURE       // deleteExposures
DISPOSE_EXPOSURE      // disposeExposure custom mutation → DispositionMutationResult
CLEAR_DISPOSITION     // clearDisposition custom mutation → DispositionMutationResult
FLIP_SUPERSEDED_STALE // updateExposures companion (staleness flip by name)
GET_EXPOSURE_TECHNIQUE_LINKS // exploitedBy + exploitedByAtlas connections with edge justification
```

The `GET_*` / `UPDATE_EXPOSURE` selections include `dispositionKind`, `dispositionReason`, `dispositionedBy`, `dispositionedAt`, and `dispositionStale` so post-save refetches render disposition state correctly without a second round trip. The `GET_*`, `ADD_EXPOSURE` and `UPDATE_EXPOSURE` selections read both `exploitedBy` (ATT&CK, `attack_id`) and `exploitedByAtlas` (ATLAS, `atlas_id`). `GET_EXPOSURES`, `GET_EXPOSURE` and `GET_HELD_EXPOSURES_ABOUT` (the element and data-item reads, which share one field list) also select the held-data fields: `heldData` (`true` for a finding about data a holder holds) and `aboutData { id name controls { id } }` (the items the finding is related to, `AFFECTS_DATA`, in no set order). They also select `questionKey`, the key of the question whose answer caused the finding (`null` when its rule names none). `LIST_MODEL_EXPOSURES` (`listModelExposures`) selects neither. `aboutData` carries each item's controls, as every data item selection does, so a client that caches data items keeps them (see [DtDataItem](#dtdataitem)).

---

## DtCountermeasure

**Source:** `packages/dt-core/src/dt-countermeasure/`

Manages countermeasures attached to Controls, plus their disposition lifecycle. Mirrors `DtExposure` method-for-method.

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `getCountermeasuresFromControl` | Get countermeasures for a Control; `withActs: true` also reads the techniques each acts on, as `actsOn` | `{ controlId, withActs? }` | `Promise<Countermeasure[] \| null>` |
| `getCountermeasure` | Get countermeasure by ID; `withActs` as above | `{ countermeasureId, withActs? }` | `Promise<Countermeasure \| null>` |
| `getCountermeasureTechniqueLinks` | Every MITRE link of a countermeasure with each edge's `justification`, by field (all of `COUNTERMEASURE_TECHNIQUE_LINK_FIELDS`) | `{ countermeasureId }` | `Promise<CountermeasureTechniqueLinks \| null>` |
| `createCountermeasure` | Create countermeasure on a Control. A field given in `techniqueLinks` replaces the countermeasure's own list for it (`mitigations`, `defendedTechniques`, `mitigationsAtlas`, or its part of `actsOn`) | `{ controlId, countermeasure, techniqueLinks? }` | `Promise<Countermeasure \| null>` |
| `updateCountermeasure` | Update countermeasure properties + framework links (`mitigations`, `defendedTechniques`, `mitigationsAtlas`, `actsOn`; written as a delta, see below) | `{ countermeasureId, countermeasure }` | `Promise<Countermeasure \| null>` |
| `deleteCountermeasure` | Delete countermeasure; fires the SUPERSEDED-staleness companion when `countermeasureName` is supplied | `{ countermeasureId, countermeasureName? }` | `Promise<boolean>` |
| `disposeCountermeasure` | Author or replace a disposition | `{ countermeasureId, kind, reason }` | `Promise<DispositionMutationResult>` |
| `clearCountermeasureDisposition` | Clear a disposition (idempotent) | `{ countermeasureId }` | `Promise<DispositionMutationResult>` |

> **Technique links.** `COUNTERMEASURE_TECHNIQUE_LINK_FIELDS` names the 19 relationship fields from a countermeasure to MITRE nodes: `mitigations`, `defendedTechniques`, the eight ATT&CK verbs (`mitigates` … `respondsTo`), and their ATLAS siblings, named with an `Atlas` suffix (`mitigationsAtlas`, `mitigatesAtlas` … `respondsToAtlas`). `getCountermeasureTechniqueLinks`, `createCountermeasure({ techniqueLinks })` and the countermeasure supersede iterate this list, so they carry the ATLAS links too. `updateCountermeasure` writes `mitigations`, `defendedTechniques`, `mitigationsAtlas` and `actsOn` as a delta against the current links, as `updateExposure` does: a kept link keeps its edge and justification, and a list the caller leaves undefined is not written. It throws when the countermeasure does not exist.

> **Techniques acted on.** [`actsOn`](./DOMAIN_MODEL.md#technique-links) gathers the sixteen verb fields into one list. Without `withActs` it is absent, not empty, because the read is large. `createCountermeasure` writes each item with its `justification`. In `updateCountermeasure` it is the whole list: a link it leaves out is removed, and an added link gets no justification.

> **Shared result envelope.** `disposeCountermeasure` / `clearCountermeasureDisposition` resolve the same [`DispositionMutationResult`](#disposition-operations) type as the exposure side. Its `exposureId` field carries the **countermeasure** id on this path (the field is reused unchanged across both finding types). Same domain-error-vs-throw contract as `DtExposure`.

> **USER-copy-delete companion.** `deleteCountermeasure` with `countermeasureName` fires a fire-and-forget `updateCountermeasures` (`FLIP_SUPERSEDED_COUNTERMEASURE_STALE`) that flips `dispositionStale: true` on any `SUPERSEDED` countermeasure whose `dispositionReason` contains `'<name>'`. Same skip-when-absent default as the exposure side.

### GraphQL Definitions

```typescript
// dt-countermeasure-gql.ts exports:
GET_COUNTERMEASURES_FROM_CONTROL      // Countermeasures for a Control (incl. disposition fields)
GET_COUNTERMEASURE                    // Single countermeasure by ID (incl. disposition fields)
CREATE_COUNTERMEASURE                 // createCountermeasures (selection includes disposition fields)
UPDATE_COUNTERMEASURE                 // updateCountermeasures (selection includes disposition fields)
DELETE_COUNTERMEASURE                 // deleteCountermeasures
DISPOSE_COUNTERMEASURE                // disposeCountermeasure custom mutation → DispositionMutationResult
CLEAR_COUNTERMEASURE_DISPOSITION      // clearCountermeasureDisposition custom mutation → DispositionMutationResult
FLIP_SUPERSEDED_COUNTERMEASURE_STALE  // updateCountermeasures companion (staleness flip by name)
GET_COUNTERMEASURE_TECHNIQUE_LINKS    // every MITRE link field's connection with edge justification
```

The `GET_*`, `CREATE_COUNTERMEASURE` and `UPDATE_COUNTERMEASURE` selections read `mitigations` (ATT&CK), `defendedTechniques` (D3FEND) and `mitigationsAtlas` (ATLAS, `atlas_id`). `GET_COUNTERMEASURE` and `GET_COUNTERMEASURES_FROM_CONTROL` also read the verb fields' connections when `$withActs` is true.

---

## DtMitre

**Source:** `packages/dt-core/src/dt-mitre/`

Vector-tier semantic match surface over the MITRE corpus. A thin façade over the `matchMitreTechniques` server query. Direct catalog access (tactics, full technique / mitigation lists) stays on [`DtMitreAttack`](#dtmitreattack), [`DtMitreAtlas`](#dtmitreatlas) and [`DtMitreDefend`](#dtmitredefend) — `DtMitre` only adds the semantic-match tier.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `matchTechniques` | Match user-typed queries against a MITRE corpus through the five-tier cascade | `{ queries: string[], kind: MitreKind, topN? }` | `Promise<MatchMitreTechniquesResult>` |

**Cascade.** The server evaluates each query through five tiers and returns at most one tier's results per query: `EXACT_ID` → `PREFIX_ID` → `NAME_MATCH` → `DESCRIPTION_MATCH` → `VECTOR_SIMILARITY`. The vector tier is an exact cosine search in the database over vectors of the active embedding model, and degrades gracefully — `vectorAvailable: false` plus a structured `vectorDisabledReason` (`EMBEDDING_DISABLED` | `NO_VECTORS` | `MODEL_MISMATCH` | `EMBEDDER_BUSY`) when the embedder or the database's vector search is unavailable, the corpus lacks vectors of the active model, or the embedder was too busy to embed the request's queries in time.

**`kind`** selects the corpus the server searches: `ATTACK_TECHNIQUE`, `DEFEND_TECHNIQUE`, `ATTACK_MITIGATION`, `ATLAS_TECHNIQUE`, or `ATLAS_MITIGATION`. A kind whose framework is not loaded reports `NO_VECTORS` while the other kinds keep the vector tier. Each candidate carries `tactic` and `tacticOrder`, the tactic's matrix position (ATT&CK and ATLAS; null for D3FEND and mitigations), for ordering tactic facets. **`topN`** caps candidates per query; the server clamps to `[1, 50]` and defaults to `3` when omitted.

**Cancellation.** `matchTechniques` routes through `dtUtils.withCancellableLatest` keyed by `matchTechniques:${kind}`, so rapid keystrokes from one picker supersede each other while mixed-kind pickers proceed in parallel. Superseded calls reject with `CancelledError` (callers exit silently).

### Example Usage

```typescript
const dtMitre = new DtMitre(apolloClient)

const result = await dtMitre.matchTechniques({
  queries: ['adversary-in-the-middle email interception'],
  kind: 'ATTACK_TECHNIQUE',
  topN: 10,
})

if (!result.vectorAvailable) {
  // Show deterministic-only tiers; surface a caption from result.vectorDisabledReason
}
for (const candidate of result.matches[0]?.candidates ?? []) {
  console.log(candidate.mitreId, candidate.matchType, candidate.similarityScore)
}
```

### GraphQL Definitions

```typescript
// dt-mitre-gql.ts exports:
MATCH_MITRE_TECHNIQUES  // matchMitreTechniques(input) → matches[] + unmatched + vectorAvailable + vectorDisabledReason
```

The server clamps `queries` to `MAX_QUERIES` (25) and `topN` to `[1, 50]`. The wrapper accepts bare query strings for ergonomics and maps each to the `TechniqueQueryInput { query }` shape the schema expects.

---

## DtGraphTools

**Source:** `packages/dt-core/src/dt-graph-tools/`

The client of the [graph-tools module](../dethernety-graph-tools/README.md): reach, the k shortest routes and choke points over one model. The fields are the module's, not the platform schema's, so a platform without the module has none of them. The class is specified in the graph-tools [query contract](../dethernety-graph-tools/query-contract.md#the-client-dtgraphtools); this section is a summary.

### Methods

| Method | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `reach` | The components reached from the origins, forward or backward | `(modelId, args: ReachArgs)` | `Promise<GraphToolsOutcome<ReachResult>>` |
| `routes` | The k shortest routes from the origins to each target | `(modelId, args: RoutesArgs)` | `Promise<GraphToolsOutcome<RoutesResult>>` |
| `chokePoints` | The components every route from the origins to each target passes | `(modelId, args: ChokePointsArgs)` | `Promise<GraphToolsOutcome<ChokePointsResult>>` |
| `available` | Whether the platform has the module, and in which contract it answers. Sends no model and reads nothing | `none` | `Promise<GraphToolsAvailability>` |

Unlike the other classes, the methods take positional arguments, and the argument and result types are exported from the package root with a `GraphTools` prefix (`GraphToolsRoutesArgs`, `GraphToolsRoutesResult`, …).

**The outcome union.** Each query method resolves to one of `{ status: 'ok', result }`, `{ status: 'refused', code, detail?, ids? }`, `{ status: 'module_not_loaded' }` or `{ status: 'incompatible', contract, moduleVersion }`. An answer that fails validation (`validateAnswer`) is `refused` with code `bad_answer`, never a half-typed object.

**No throw when the module is absent.** When the platform has no graph-tools fields, every method resolves to `module_not_loaded`. The class tells this apart from a module in another contract by asking `graphToolsInfo`, which reads nothing. Transport errors and `UNAUTHENTICATED` throw, as with other classes.

**Request shape.** Each query is its own operation, with the model id and `args` as variables, `fetchPolicy: 'no-cache'` and `errorPolicy: 'none'`. The class sets `contract: 1` in `args` and checks that the answer's `modelId` and `applied` match the request.

### Example Usage

```typescript
const dtGraphTools = new DtGraphTools(apolloClient)

const out = await dtGraphTools.chokePoints(modelId, {
  contract: 1,
  origins: { kind: 'external' },
  targets: { kind: 'jewels' },
})
if (out.status === 'ok') {
  for (const t of out.result.perTarget) console.log(t.targetId, t.outcome, t.chokePoints.items)
} else if (out.status === 'module_not_loaded') {
  // The platform does not run dethernety-graph-tools
}
```

### GraphQL Definitions

```typescript
// dt-graph-tools-gql.ts exports:
GRAPH_REACH         // graphReach(modelId, args) → JSON string
GRAPH_ROUTES        // graphRoutes(modelId, args) → JSON string
GRAPH_CHOKE_POINTS  // graphChokePoints(modelId, args) → JSON string
GRAPH_TOOLS_INFO    // graphToolsInfo → { contract, moduleVersion } as a JSON string
```

---

## Disposition Operations

Dispositions let users record a structured decision on a SYSTEM-generated finding (Exposure or Countermeasure) instead of deleting it. The four mutations — `disposeExposure`, `clearDisposition`, `disposeCountermeasure`, `clearCountermeasureDisposition` — all return the shared `DispositionMutationResult` envelope.

```typescript
interface DispositionMutationResult {
  success: boolean
  exposureId: string                    // carries the finding id for BOTH types
  dispositionKind: DispositionKind | null
  dispositionReason: string | null
  dispositionedBy: string | null
  dispositionedAt: string | null
  dispositionStale: boolean | null
  errorCode: DispositionErrorCode | null
  errorMessage: string | null
}
```

**Domain errors vs throws.** On success, `errorCode` / `errorMessage` are null and the `disposition*` fields echo the state landed on the finding (a clear lands all five null). On a domain error the server returns `success: false` with `errorCode` set and persists no graph change. Transport / network failures still propagate as exceptions through `performMutation`. This split lets callers branch on `result.success` for expected domain outcomes without a `try/catch`.

**Field reuse.** The result type names its id field `exposureId` for both finding types; on the countermeasure path it carries the countermeasure id. See [`DispositionMutationResult` in the Domain Model](../dt-core/DOMAIN_MODEL.md#disposition-fields) for the full type and `DispositionKind` enum.

---

## Supersede Orchestration Helpers

**Source:** `packages/dt-core/src/orchestration/`

Pure helpers (no Vue / Pinia dependency) that compose the two backend mutations behind a "Fork / Supersede" operation. Each takes a `DtExposure` / `DtCountermeasure` instance via args so it stays unit-testable with a mock.

| Helper | Description | Parameters | Returns |
|--------|-------------|------------|---------|
| `executeSupersedeFlow` | Clone a SYSTEM exposure into a USER copy, then dispose the original as `SUPERSEDED` | `{ systemExposureId, systemExposure, elementId, cloneNameSuffix?, dtExposure }` | `Promise<{ userCopy, systemDispositionResult }>` |
| `executeSupersedeCountermeasureFlow` | Clone a SYSTEM countermeasure into a USER copy (retaining the Control edge, dropping the class edge), then dispose the original as `SUPERSEDED` | `{ systemCountermeasureId, systemCountermeasure, controlId, cloneNameSuffix?, dtCountermeasure }` | `Promise<{ userCopy, systemDispositionResult }>` |

**Two-step composition.** Step 1 creates the USER copy (`createExposure` / `createCountermeasure`); step 2 disposes the SYSTEM original with `kind: 'SUPERSEDED'` and reason `Superseded by user-authored {exposure|countermeasure} '<cloneName>'`. The clone defaults its name to `<sourceName> (custom)` and annotates its description with a `(custom of '<sourceName>')` backreference. The copy keeps every MITRE link of the original, ATT&CK and ATLAS, with each edge's `justification`: the exposure flow reads `getExposureTechniqueLinks` and passes `attackTechniqueLinks` and `atlasTechniqueLinks`; the countermeasure flow reads `getCountermeasureTechniqueLinks` and passes `techniqueLinks`.

**Partial-failure handling.** If step 2 returns `success: false`, the USER copy already exists — the helper does **not** roll it back (the copy is a legitimate authoring artefact) and returns both halves so the caller can surface a Retry affordance. Step 1 transport failures throw before step 2 runs, so no orphaned disposition is possible.

**A finding about held data is refused.** When the exposure passed as `systemExposure` has `heldData: true`, `executeSupersedeFlow` throws before it reads or creates anything: the platform refuses to dispose such a finding, so a copy would be left behind.

**Load-bearing quote wrapping.** The single-quote wrap around `<cloneName>` in the disposition reason is the match anchor for the [USER-copy-delete companion](#dtexposure): `flipSupersededStaleByName` filters on `dispositionReason CONTAINS "'<name>'"` (with the quotes). The two sites must agree byte-for-byte.
