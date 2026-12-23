# dt-core Package Overview

## Table of Contents
- [Introduction](#introduction)
- [Package Purpose](#package-purpose)
- [Architecture](#architecture)
- [Core Responsibilities](#core-responsibilities)
- [Package Structure](#package-structure)
- [Graph Subpaths](#graph-subpaths)
- [Consumers](#consumers)
- [Related Documentation](#related-documentation)

## Introduction

The `dt-core` package provides the central data access layer for the Dethernety threat modeling framework. It abstracts GraphQL operations and provides a clean, type-safe API for interacting with the graph database (Bolt/Cypher compatible, e.g., Neo4j, Memgraph).

## Package Purpose

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        dt-core Architecture                             │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│   ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐     │
│   │   Frontend      │    │   Backend       │    │   MCP Server    │     │
│   │   (Vue.js)      │    │   (NestJS)      │    │  (TypeScript)   │     │
│   └────────┬────────┘    └────────┬────────┘    └────────┬────────┘     │
│            │                      │                      │              │
│            └──────────────────────┼──────────────────────┘              │
│                                   │                                     │
│                      ┌────────────┴────────────┐                        │
│                      │       dt-core           │                        │
│                      │     (TypeScript)        │                        │
│                      └────────────┬────────────┘                        │
│                                   │                                     │
│                      ┌────────────┴────────────┐                        │
│                      │     GraphQL API         │                        │
│                      └────────────┬────────────┘                        │
│                                   │                                     │
│                      ┌────────────┴────────────┐                        │
│                      │  Graph DB (Bolt/Cypher) │                        │
│                      └─────────────────────────┘                        │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

Applications interact with dt-core classes instead of writing GraphQL queries directly. The package is fully typed in TypeScript and includes retry, mutex, and deduplication patterns for network reliability. Because all consumers share the same implementation, a bug fix in dt-core applies everywhere.

---

## Architecture

The `dt-core` TypeScript package (`packages/dt-core`) is the shared data access layer used by the Frontend (Vue.js), Backend (NestJS), and MCP Server.

```typescript
import { DtModel, DtComponent, DtBoundary } from 'dt-core'

const dtModel = new DtModel(apolloClient)
const models = await dtModel.getModels()
```

The package provides:
- Domain interfaces — entity type definitions shared across all consumers
- Method signatures — standard operations per domain class
- GraphQL operations — shared query and mutation definitions
- Error handling — structured error logging and propagation

---

## Core Responsibilities

### 1. Domain Model Definition

Defines all entities in the threat modeling domain:

| Entity Category | Examples |
|-----------------|----------|
| **Organizational** | `Folder`, `Module`, `Control` |
| **Model Elements** | `Model`, `ComponentData`, `BoundaryData`, `DataFlowData` |
| **Security Data** | `Exposure`, `Countermeasure`, `IssueRecord` |
| **Frameworks** | `MitreAttackTechnique`, `MitreDefendTechnique` |
| **Analysis** | `Analysis`, `AnalysisClass`, `AnalysisSession` |

### 2. Data Access Operations

Each domain area has a dedicated class:

| Class | Purpose |
|-------|---------|
| `DtModel` | Model CRUD, data export |
| `DtComponent` | System component management |
| `DtBoundary` | Security boundary management, incl. trust-zone fields (`zone`/`domains`/`planes`) and conduit edges |
| `DtDataflow` | Data flow edge management |
| `DtDataItem` | Data classification management |
| `DtClass` | Entity classification and templates |
| `DtModule` | Module registry operations |
| `DtControl` | Security control management |
| `DtAnalysis` | AI analysis workflows |
| `DtReportDetails` | An analysis's report details (client, author, project, custom fields): read, suggest and set |
| `DtIssues` | Issues: fields, status, links, log and duplicates |
| `DtExport` | Model serialization to JSON |
| `DtImport` | Model deserialization from JSON |
| `DtGraphTools` | Reach, routes and choke points over a model, answered by the graph-tools module; validates every answer and resolves to a status union |

### 3. Infrastructure Patterns

Network reliability patterns provided by `DtUtils` (used via composition):

- Retry with exponential backoff for transient network failures
- Mutex protection against race conditions on concurrent operations
- Request deduplication to avoid duplicate in-flight requests
- Structured error logging and propagation

---

## Package Structure

### Directory Layout (`packages/dt-core/src/`)

```
dt-core/src/
├── index.ts                     # Package exports
├── interfaces/
│   └── core-types-interface.ts  # All domain interfaces
├── dt-utils/
│   └── dt-utils.ts              # Base utility class
├── dt-model/
│   ├── dt-model.ts              # Model operations
│   └── dt-model-gql.ts          # GraphQL definitions
├── dt-component/
│   ├── dt-component.ts
│   └── dt-component-gql.ts
├── dt-boundary/
│   ├── dt-boundary.ts
│   ├── dt-boundary-gql.ts
│   ├── boundary-zoning-utils.ts # Zoning sanitizers + conduit write reconcile
│   └── zone-determination.ts    # Pure trust-tier + findings engine (no I/O)
├── dt-dataflow/
│   ├── dt-dataflow.ts
│   └── dt-dataflow-gql.ts
├── dt-dataitem/
│   ├── dt-dataitem.ts
│   └── dt-dataitem-gql.ts
├── dt-class/
│   ├── dt-class.ts
│   └── dt-class-gql.ts
├── dt-module/
│   ├── dt-module.ts
│   └── dt-module-gql.ts
├── dt-control/
│   ├── dt-control.ts
│   └── dt-control-gql.ts
├── dt-analysis/
│   ├── dt-analysis.ts
│   └── dt-analysis-gql.ts
├── dt-report-details/
│   ├── dt-report-details.ts     # DtReportDetails; types in interfaces/report-details-interface.ts
│   └── dt-report-details-gql.ts
├── dt-issues/
│   ├── dt-issues.ts             # DtIssues; types in interfaces/issues-interface.ts
│   ├── dt-issues-gql.ts
│   └── issues.ts                # Vocabularies, caps and error codes shared with the platform
├── dt-folder/
│   ├── dt-folder.ts
│   └── dt-folder-gql.ts
├── dt-exposure/
│   ├── dt-exposure.ts
│   └── dt-exposure-gql.ts
├── dt-countermeasure/
│   ├── dt-countermeasure.ts
│   └── dt-countermeasure-gql.ts
├── dt-mitreattack/
│   ├── dt-mitreattack.ts
│   └── dt-mitreattack-gql.ts
├── dt-mitredefend/
│   ├── dt-mitredefend.ts
│   └── dt-mitredefend-gql.ts
├── dt-graph-routes/              # Pure graph-routes engine (no I/O), subpath ./graph-routes
├── dt-graph-read/               # Shared model read (caller-supplied runner), subpath ./graph-read
├── dt-graph-tools/
│   ├── dt-graph-tools.ts        # DtGraphTools, the client of the graph-tools queries
│   └── dt-graph-tools-gql.ts
├── dt-risk-register/
│   ├── dt-risk-register.ts      # DtRiskRegister, the client of the risk register
│   ├── dt-risk-register-gql.ts
│   └── risk-register.ts         # The shared contract (no imports), subpath ./risk-register
├── dt-export/
│   └── dt-export.ts
└── dt-import/
    └── dt-import.ts
```

---

## Graph Subpaths

Two parts of dt-core are published as their own subpaths in `package.json` `exports`, as `./zone-determination` is. Neither carries Apollo or a database driver, so a consumer can load one without the package root:

| Subpath | Source | What it is |
|---------|--------|------------|
| `@dethernety/dt-core/graph-routes` | `src/dt-graph-routes/` | The **graph-routes engine**: reach, the k shortest routes and choke points over one model's structure (`RouteGraph`), with budgets, the `rg1` fingerprint input and the query contract's client validation (`validateAnswer`). No I/O, no Apollo, no crypto, so it runs unchanged in the browser and in Node |
| `@dethernety/dt-core/graph-read` | `src/dt-graph-read/` | The **shared model read**: `readRouteGraph(run, modelId, opts)` reads one model's structure and folds it into a `RouteGraph`, with an exposure count per crown jewel. The caller supplies the runner, so the subpath has no driver; the runner runs only the Cypher in `GRAPH_READS`. Every read is capped (`READ_CAPS`): over a cap it throws `ReadCapExceeded`, and past its deadline `ReadDeadlineExceeded` |

Both are ES modules. A CommonJS consumer, such as a backend module, loads them with a native dynamic `import()` at run time.

**Consumers:**

- The [graph-tools module](../dethernety-graph-tools/README.md) loads both from the platform's dt-core at run time and answers the query contract with them.
- The [threat report](../dethernety-threat-report/README.md) reads the model through `./graph-read` in its backend, and bundles `./graph-routes` into its frontend `bundle.js` at build time for the Reachability view.

### Risk register subpath

`@dethernety/dt-core/risk-register` (source `src/dt-risk-register/risk-register.ts`) is the risk register's shared contract: the vocabularies (likelihoods, impacts, treatments, origins), the caps, the error codes, the evidence types and the checks on a module's declaration and answer. It imports nothing. It is a byte-identical copy of `@dethernety/dt-module/risk-register`, which the platform and modules use, so a client can import the contract without dt-module; a test keeps the two identical. Its exports are also in the package root, beside `DtRiskRegister`. See [Risk Register](../backend/LLD/RISK_REGISTER.md) and [GraphQL Operations → DtRiskRegister](./GRAPHQL_OPERATIONS.md#dtriskregister).

The engine's rules (the read's caps and fold, routes, outcomes, choke points, the fingerprint) are specified once, in the graph-tools [query contract](../dethernety-graph-tools/query-contract.md).

**On the package root.** The root exports `DtGraphTools`, and the contract's types and validation under `GraphTools`-prefixed names (`GraphToolsRoutesResult`, `GraphToolsOutcome`, `validateGraphToolsAnswer`, and so on). It also exports the read's row types (`GraphToolsGraphRows`, `GraphToolsRow`, `GraphToolsRun`) for a CommonJS consumer that loads `./graph-read` at run time. The engine functions are only on `./graph-routes`.

---

## Consumers

### Frontend (Vue.js)

The frontend uses dt-core through Pinia stores:

```typescript
// stores/flowStore.ts
import apolloClient from '@/plugins/apolloClient'
import { DtModel, DtComponent, DtBoundary, DtDataflow } from 'dt-core'

export const useFlowStore = defineStore('flow', () => {
  const dtModel = new DtModel(apolloClient)
  const dtComponent = new DtComponent(apolloClient)
  const dtBoundary = new DtBoundary(apolloClient)
  const dtDataflow = new DtDataflow(apolloClient)

  const loadModel = async (modelId: string) => {
    return dtModel.getModel({ modelId })
  }

  // ... store implementation
})
```

### Backend (NestJS)

The backend uses dt-core for validation and transformation:

```typescript
// services/model.service.ts
import { DtModel, DtExport } from 'dt-core'

@Injectable()
export class ModelService {
  private dtModel: DtModel
  private dtExport: DtExport

  constructor(apolloClient: ApolloClient) {
    this.dtModel = new DtModel(apolloClient)
    this.dtExport = new DtExport(apolloClient)
  }
}
```

### MCP Server (TypeScript)

The MCP server uses dt-core for threat model operations:

```typescript
// MCP Server tools
import { DtImport, DtExport, DtModel } from 'dt-core'

const dtImport = new DtImport(apolloClient)
const result = await dtImport.importModel(data, { folderId })
```

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [DOMAIN_MODEL.md](./DOMAIN_MODEL.md) | Core interfaces and entity relationships |
| [DATA_ACCESS_LAYER.md](./DATA_ACCESS_LAYER.md) | DtUtils patterns (retry, mutex, deduplication) and boundary zoning write utilities |
| [ZONE_DETERMINATION.md](./ZONE_DETERMINATION.md) | Pure boundary trust-tier + coherence-findings engine |
| [HOLDINGS.md](./HOLDINGS.md) | Pure holdings reader: which holders hold each data item, and flow-end hints |
| [PROTECTION_FACTS.md](./PROTECTION_FACTS.md) | The platform's protection facts: how long a data item must stay secret, as a period or as a year |
| [Graph Tools](../dethernety-graph-tools/README.md) | The module the `./graph-routes` and `./graph-read` subpaths and `DtGraphTools` serve |
| [GRAPHQL_OPERATIONS.md](./GRAPHQL_OPERATIONS.md) | Domain classes and method signatures |
| [IMPORT_EXPORT.md](./IMPORT_EXPORT.md) | Model serialization, ID mapping, and zoning/conduit threading |
| [Architecture Overview](../README.md) | Overall platform architecture |
