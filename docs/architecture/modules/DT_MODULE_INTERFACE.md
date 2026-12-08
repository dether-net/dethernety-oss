# DTModule Interface

## Table of Contents
- [Overview](#overview)
- [DTModule Interface](#dtmodule-interface-1)
- [DTMetadata Interface](#dtmetadata-interface)
- [Class Identity Contract](#class-identity-contract)
- [Class Metadata Interfaces](#class-metadata-interfaces)
- [Exposure and Countermeasure Interfaces](#exposure-and-countermeasure-interfaces)
- [Analysis Interfaces](#analysis-interfaces)
- [Asset-context fields exposed to modules](#asset-context-fields-exposed-to-modules)
- [Method Details](#method-details)
- [Lifecycle Hooks (Optional)](#lifecycle-hooks-optional)
- [Platform-served operation fields](#platform-served-operation-fields)
- [Module frontend](#module-frontend)

## Overview

The `DTModule` interface is the core contract that all Dethernety modules must implement. It defines the methods for retrieving module metadata, class templates, and security evaluation (exposures/countermeasures).

**Source File:** `packages/dt-module/src/interfaces/module-interface.ts`

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          DTModule Interface                             │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                    Required Methods                             │    │
│  │  • getMetadata(): DTMetadata                                    │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                    Template Methods (Optional)                  │    │
│  │  • getModuleTemplate(): string                                  │    │
│  │  • getClassTemplate(id, token): string                          │    │
│  │  • getClassGuide(id, token): string                             │    │
│  │  • isContentCallerVariant(): boolean                            │    │
│  │      └ declares template/guide content may vary by caller       │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                  Security Evaluation (Optional)                 │    │
│  │  • getExposures(id, classId, token): Exposure[]                 │    │
│  │  • getCountermeasures(id, classId, token): Countermeasure[]     │    │
│  │  • getPolicyHash(classId): string | undefined                   │    │
│  │  • evaluatesWithCallerTokenOnly(): boolean                      │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                   Analysis Methods (Optional)                   │    │
│  │  • runAnalysis(id, classId, scope, pubSub, params, token)       │    │
│  │  • startChat(id, classId, scope, question, pubSub, params)      │    │
│  │  • resumeAnalysis(id, classId, input, pubSub)                   │    │
│  │  • getAnalysisStatus(id): AnalysisStatus                        │    │
│  │  • getAnalysisValueKeys(id): string[]                           │    │
│  │  • getAnalysisValues(id, valueKey): object                      │    │
│  │  • getDocument(id, classId, scope, filter): object              │    │
│  │  • deleteAnalysis(id): boolean                                  │    │
│  │  • stopAnalysis(id): boolean                                    │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                   Issue Sync Methods (Optional)                 │    │
│  │  • getSyncedIssueAttributes(issueId, attributes, lastSyncAt)    │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                 Schema Extension (Optional)                     │    │
│  │  • getSchemaExtension(): string                                 │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │              Custom Resolvers (Optional)                        │    │
│  │  • getResolvers(context): ResolverMap                           │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │              Lifecycle Hooks (Optional)                         │    │
│  │  • onModelDeleted(tx, modelId, analysisIds)                     │    │
│  │  • onOrphanSweep(tx, { apply })                                 │    │
│  │  • afterInstall(ctx)                                            │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## DTModule Interface

```typescript
// packages/dt-module/src/interfaces/module-interface.ts

export interface ExtendedPubSubEngine extends PubSubEngine {
  asyncIterator<T>(triggers: string | string[]): AsyncIterator<T>;
}

// Context handed to the post-commit afterInstall hook. Unlike the in-transaction
// hooks, this carries the raw driver — the hook opens its own session.
export interface ModuleInstallContext {
  driver: any;          // Raw neo4j-driver Driver (typed `any` to keep neo4j out of the base lib)
  moduleName: string;   // This module's name — equals its `:Module {name}` in the graph
  databaseName: string; // The database installed into — for `driver.session({ database })`
}

export interface DTModule {
  // Required - Module metadata
  getMetadata(): DTMetadata | Promise<DTMetadata>;

  // Optional - Lifecycle. Called by the platform before an instance is discarded
  // (reload, replacement, failed load). Must be idempotent and never throw in
  // normal operation. DtFileOpaModule uses it to free its in-process Rego engines:
  // the WASM heap is not reclaimed by garbage collection, so a discarded instance
  // that is not disposed permanently strands its policy set.
  dispose?(): void;

  // Optional - Configuration templates
  getModuleTemplate?(): Promise<string>;
  getClassTemplate?(id: string, token?: string): Promise<string>;
  getClassGuide?(id: string, token?: string): Promise<string>;

  // Optional - Declares whether template/guide content varies by caller (default false)
  isContentCallerVariant?(): boolean;

  // Optional - Security evaluation
  getExposures?(id: string, classId: string, token?: string): Promise<Exposure[]>;
  getCountermeasures?(id: string, classId: string, token?: string): Promise<Countermeasure[]>;

  // Optional - The policyHash this instance evaluates classId with right now
  getPolicyHash?(classId: string): Promise<string | undefined>;

  // Optional - Declares that evaluation needs the caller's token (default false)
  evaluatesWithCallerTokenOnly?(): boolean;

  // Optional - Analysis methods (for modules providing analysis capabilities)
  runAnalysis?(
    id: string,
    analysisClassId: string,
    scope: string,
    pubSub: ExtendedPubSubEngine,
    additionalParams?: object,
    token?: string
  ): Promise<AnalysisSession>;

  startChat?(
    id: string,
    analysisClassId: string,
    scope: string,
    userQuestion: string,
    pubSub: ExtendedPubSubEngine,
    additionalParams?: object
  ): Promise<AnalysisSession>;

  resumeAnalysis?(
    id: string,
    analysisClassId: string,
    input: any,
    pubSub: ExtendedPubSubEngine
  ): Promise<AnalysisSession>;

  getAnalysisStatus?(id: string): Promise<AnalysisStatus>;
  getAnalysisValueKeys?(id: string): Promise<string[]>;
  getAnalysisValues?(id: string, valueKey: string): Promise<object>;
  getDocument?(
    id: string,
    analysisClassId: string,
    scope: string,
    filter: object
  ): Promise<object>;
  deleteAnalysis?(id: string): Promise<boolean>;
  stopAnalysis?(id: string): Promise<boolean>;

  // Optional - Issue synchronization
  getSyncedIssueAttributes?(
    issueId: string,
    attributes: string,
    lastSyncAt: string
  ): Promise<string>;

  // Optional - GraphQL schema extension
  getSchemaExtension?(): string | Promise<string | undefined> | undefined;

  // Optional - Custom GraphQL resolvers for fields declared in getSchemaExtension()
  getResolvers?(context: ModuleResolverContext): ResolverMap | Promise<ResolverMap>;

  // Optional - Pre-computed class embeddings (install without running the embedder)
  getEmbedding?(className: string, embeddingModel: string): number[] | null;

  // Optional - Lifecycle hooks (see Lifecycle Hooks section below)
  onModelDeleted?(
    tx: any,
    modelId: string,
    analysisIds: string[],
  ): Promise<{ nodesDeleted: number; relationshipsDeleted: number } | void>;
  onOrphanSweep?(
    tx: any,
    opts: { apply: boolean },
  ): Promise<{
    byLabel: Record<string, number>;
    nodesDeleted: number;
    relationshipsDeleted: number;
  } | void>;
  afterInstall?(ctx: ModuleInstallContext): Promise<void>;
}
```

### `getEmbedding?(className, embeddingModel)`

Returns a pre-computed embedding vector for `className` under the slugified
`embeddingModel`, or `null` if no vector is available. The platform asks
under the slug of its active embedding profile's id and uses a vector of
the profile's dimensions that can be stored (finite values, a non-zero
norm) instead of embedding the class itself. The vector
must have been made with that profile (its document prompt, with the class
name as the title); the platform cannot tell otherwise.

- `embeddingModel` is the **slugified** model identifier (produced by
  `slugifyModelName()` in `@dethernety/dt-module/embedding`), so it is
  always safe to use as a filename segment. A model like
  `sentence-transformers/all-MiniLM-L6-v2` is slugified to
  `sentence-transformers-all-MiniLM-L6-v2`.
- The base class `DtFileOpaModule` implements this by reading
  `{classDir}/embeddings/{slug}.json`. See
  [Pre-Computed Embeddings Spec](./PRE_COMPUTED_EMBEDDINGS_SPEC.md).
- The `module-manager embed` CLI makes these files with the platform's own
  embedder and default profile, as
  `{classDir}/embeddings/embeddinggemma-300m-retrieval-v1.json`; see
  [Development Guide → Pre-computed Embeddings](./DEVELOPMENT_GUIDE.md#pre-computed-embeddings-optional).

---

## DTMetadata Interface

The `DTMetadata` interface defines the structure returned by `getMetadata()`. It contains the module identity and all class definitions.

**Source File:** `packages/dt-module/src/interfaces/module-metadata-interface.ts`

```typescript
export interface DTMetadata {
  name: string;                                    // Module identifier
  description?: string;                            // Human-readable description
  icon?: string;                                   // Icon identifier for UI
  version?: string;                                // Semantic version
  author?: string;                                 // Module author

  // Class definitions
  componentClasses?: ComponentClassMetadata[];     // System components
  dataFlowClasses?: DataFlowClassMetadata[];       // Data flow types
  securityBoundaryClasses?: SecurityBoundaryClassMetadata[];  // Trust zones
  dataClasses?: DataClassMetadata[];               // Data classifications
  controlClasses?: ControlClassMetadata[];         // Security controls
  analysisClasses?: AnalysisClassMetadata[];       // AI analysis types
  issueClasses?: IssueClassMetadata[];             // Issue tracking types
}
```

### Metadata Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        Metadata Registration Flow                       │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  Module Registry Service                                                │
│       │                                                                 │
│       │  1. Loads module                                                │
│       │                                                                 │
│       ▼                                                                 │
│  ┌─────────────────┐                                                    │
│  │ module.getMetadata()                                                 │
│  └────────┬────────┘                                                    │
│           │                                                             │
│           │  2. Returns DTMetadata                                      │
│           ▼                                                             │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │  DTMetadata                                                     │    │
│  │  {                                                              │    │
│  │    name: "dethernety-general",                                  │    │
│  │    version: "1.0.0",                                            │    │
│  │    componentClasses: [...],                                     │    │
│  │    dataFlowClasses: [...],                                      │    │
│  │    securityBoundaryClasses: [...],                              │    │
│  │    ...                                                          │    │
│  │  }                                                              │    │
│  └────────┬────────────────────────────────────────────────────────┘    │
│           │                                                             │
│           │  3. Store in graph database                                 │
│           ▼                                                             │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │  Graph Database                                                 │    │
│  │                                                                 │    │
│  │  (DTModule {name: "dethernety-general"})                        │    │
│  │       │                                                         │    │
│  │       ├──[:MODULE_PROVIDES_CLASS]──>(DTComponentClass)          │    │
│  │       ├──[:MODULE_PROVIDES_CLASS]──>(DTDataFlowClass)           │    │
│  │       ├──[:MODULE_PROVIDES_CLASS]──>(DTSecurityBoundaryClass)   │    │
│  │       └──[:MODULE_PROVIDES_CLASS]──>(DTControlClass)            │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Class Identity Contract

Every class metadata entry (`ComponentClassMetadata`, `AnalysisClassMetadata`, …) carries an optional `id`. That id is the **stable, operational identity** of the class within the deployment — it survives renames, is referenced by exported models, and is what `:IS_INSTANCE_OF` edges in the graph store.

### Stable ids

Module authors should set `id` to a deployment-stable value (UUID or any opaque string) and **not change it across versions**. The `name` is the human-readable identifier and is allowed to drift; the id is what the platform uses for instance edges, control library entries, and export references.

If the module omits `id`, the platform mints one at install time. That auto-minted id is then re-used on subsequent installs as long as the same `(module, className)` pair is present — the install flow uses `name` as the match key when reconciling existing classes.

### Rebind behaviour

When a module's declared id for a class diverges from the DB-resident id (typical cause: an author changed the source `id` after the first install), the install flow follows the module's `idRebindPolicy`:

| Policy | Behaviour |
|--------|-----------|
| `audit` (default) | Rebind the DB id to the module-declared id; emit a `rebind` event into the class-identity log |
| `silent` | Same as `audit` but suppresses the event emission |
| `strict` | Refuse to rebind; mark the install as `unavailable` (or `partial` if only some classes conflict) and surface the conflict via `Module.rebindConflicts` for operator resolution |

Set the policy in your module's `DTMetadata` if your module is source-controlled and you'd rather catch unintended id changes than have them silently applied. Most first-party modules use the default (`audit`).

### Orphaned classes

A class that exists in the DB but is no longer declared by the module's metadata is **orphaned**, not deleted. At the graph level this is the rename `HAS_CLASS` → `HAS_ORPHANED_CLASS` on the `(Module)→(Class)` edge — instance edges (`:IS_INSTANCE_OF`) are preserved, so existing analyses, components, etc. that reference the class continue to work.

Operators can revive (un-orphan) or hard-delete orphaned classes through the admin Operations tab in the modules page. Module authors should not delete a class outright from metadata without first confirming there are no live instances — the platform's safe default is to orphan rather than break references.

### Cross-references

- Backend admin surface: [`ClassIdentityResolverService`](../backend/LLD/CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#6-classidentityresolverservice)
- Frontend Operations tab: [Frontend Architecture → Modules Page](../frontend/FRONTEND_ARCHITECTURE.md#6-modules-page)
- Conflict resolution helper API: [`DtClassIdentity`](../dt-core/GRAPHQL_OPERATIONS.md#dtclassidentity)
- Graph schema: [Module + class types](../backend/LLD/SCHEMA.md#module-system)

---

## Class Metadata Interfaces

All class metadata interfaces share a common structure with slight variations for specific class types.

### ComponentClassMetadata

**Source File:** `packages/dt-module/src/interfaces/component-class-metadata-interface.ts`

```typescript
export interface ComponentClassMetadata {
  id?: string;              // Unique identifier (auto-generated if not provided)
  policyHash?: string;      // Hash of what the class's evaluation compiles (see Policy hash below)
  name: string;             // Display name
  description?: string;     // Description for tooltips/documentation
  type: string;             // Component type: PROCESS, EXTERNAL_ENTITY, STORE
  category: string;         // Grouping category (e.g., "Web", "Database", "API")
  icon?: string;            // Icon identifier
  properties?: object;      // Additional metadata
}
```

**Component Types:**
- `PROCESS` - Internal system processes
- `EXTERNAL_ENTITY` - External actors or systems
- `STORE` - Data stores (databases, file systems)

### DataFlowClassMetadata

**Source File:** `packages/dt-module/src/interfaces/dataflow-class-metadata-interface.ts`

```typescript
export interface DataFlowClassMetadata {
  id?: string;
  policyHash?: string;
  name: string;
  description?: string;
  type: string;                    // Flow type (e.g., "HTTP", "gRPC", "TCP")
  category: string;                // Grouping category
  compatibleTypes?: string[];      // Component types this can connect
  compatibleCategories?: string[]; // Component categories this can connect
  icon?: string;
  properties?: object;
}
```

### SecurityBoundaryClassMetadata

**Source File:** `packages/dt-module/src/interfaces/securityboundary-class-metadata-interface.ts`

```typescript
export interface SecurityBoundaryClassMetadata {
  id?: string;
  policyHash?: string;
  name: string;
  description?: string;
  type: string;             // Boundary type: BOUNDARY, SECURITY_BOUNDARY
  category: string;         // Trust level (e.g., "Internal", "DMZ", "External")
  icon?: string;
  properties?: object;
}
```

### DataClassMetadata

**Source File:** `packages/dt-module/src/interfaces/data-class-metadata-interface.ts`

```typescript
export interface DataClassMetadata {
  id?: string;
  policyHash?: string;
  name: string;
  description?: string;
  type: string;             // Data type classification
  category: string;         // Sensitivity category (e.g., "PII", "Credentials")
  icon?: string;
  properties?: object;
}
```

### ControlClassMetadata

**Source File:** `packages/dt-module/src/interfaces/control-class-metadata-interface.ts`

```typescript
export interface ControlClassMetadata {
  id?: string;
  policyHash?: string;
  name: string;
  description?: string;
  type: string;                    // Control type (e.g., "Authentication", "Encryption")
  category: string;                // Control framework category
  compatibleTypes?: string[];      // Element types this control applies to
  compatibleCategories?: string[]; // Element categories this control applies to
  icon?: string;
  properties?: object;
}
```

### AnalysisClassMetadata

**Source File:** `packages/dt-module/src/interfaces/analysis-class-metadata-interface.ts`

```typescript
export interface AnalysisClassMetadata {
  id?: string;              // Identifies the analysis workflow (e.g., LangGraph assistant_id when using DtLgModule)
  name: string;             // Analysis name
  description?: string;     // Analysis description
  type: string;             // Analysis type (e.g., "model_analysis")
  category: string;         // Category (e.g., "attack_scenario", "threat")
  icon?: string;
  properties?: object;
}
```

### IssueClassMetadata

**Source File:** `packages/dt-module/src/interfaces/issue-class-metadata-interface.ts`

```typescript
export interface IssueClassMetadata {
  id?: string;
  name: string;
  description?: string;
  type: string;             // Issue type (e.g., "vulnerability", "finding")
  category: string;         // Issue category
  icon?: string;
  properties?: object;
}
```

### Policy hash (`policyHash`)

The component, data flow, security boundary, data and control class metadata types declare an optional `policyHash`: a string naming the policy that evaluations of the class compile; it changes whenever the class's findings could. The install writes it on the class node, and every save of an element records on the element the hash it evaluated. After an install, the platform re-evaluates every element whose recorded hash differs from its class's, so its findings follow the current policy (see [Module Management Service → Class policy hash](../backend/LLD/MODULE_MANAGEMENT_SERVICE.md#class-policy-hash)).

- **`DtFileOpaModule`** sets it for you: `policySourceHash` of the class's `policies.rego` (the sha256 of its trimmed, decoded source; see [Utility classes → Policy Hash](./UTILITY_CLASSES.md#policy-hash-policy-hash)), `NO_POLICY_HASH` for a class with no policy, and none for an issue class or a policy that failed to register.
- **A module written in code** may set it to any string that changes whenever what the class's evaluation answers changes. A class without one is never re-evaluated: its elements' findings change only when they are saved. A module that holds `policies.rego` sources should report `policySourceHash` of each, so its hashes compare with those other producers compute.
- **A remote module's** classes carry the hashes its catalog serves for its pinned version, and none when the catalog serves none (see [Remote content modules → Policy hashes](#policy-hashes)). Its elements record the hash at their next save; the background re-evaluation does not evaluate them, as its evaluation needs a caller's token.
- **`getPolicyHash(classId)`** (optional, [below](#getpolicyhashclassid)) lets the platform check that the instance evaluating a class holds the policy the class node names; a save records the hash only when the two agree, and otherwise removes the element's earlier record for the class. `DtFileOpaModule` and `DtRemoteModule` implement it; a module written in code that sets `policyHash` should implement it too.
- **Re-evaluation runs with no caller token.** The sweep after an install and the one at start call `getExposures` / `getCountermeasures` without a `token`. A module that reports a `policyHash` must therefore evaluate without a token, or throw, or declare [`evaluatesWithCallerTokenOnly()`](#evaluateswithcallertokenonly) so the sweep leaves its elements out. It must never answer an empty result because the token is missing: the re-evaluation would take that as the policy emitting nothing, and delete the class's SYSTEM findings on those elements along with their dispositions. A thrown error leaves the element's findings as they were.

---

## Exposure and Countermeasure Interfaces

### MitreRef

A reference from a finding (`Exposure` / `Countermeasure`) to a MITRE node. `label` + `property` + `value` self-describe the target node and its key (e.g. `MitreAttackTechnique` / `attack_id` / `T1078`). The relationship type (edge name) is decided by the field the ref sits under, not by the ref itself. `attributes` is free-form provenance (e.g. `justification`) copied onto the graph edge — values must be primitives.

**Source File:** `packages/dt-module/src/interfaces/mitre-ref-interface.ts`

```typescript
export interface MitreRef {
  label: string;
  property: string;
  value: string;
  attributes?: Record<string, string | number | boolean>;
}
```

**Allowed targets.** The platform links a reference only if its `label` / `property` pair is allowed for the field it sits under. `exploitedBy` and the verb fields accept ATT&CK or ATLAS techniques. `respondsWith` accepts ATT&CK or ATLAS mitigations, D3FEND techniques or regulatory requirements. A bare-string id is mapped by its shape (`T…`, `AML.T…`, `M…`, `AML.M…`, `D3-…`). A reference that is not allowed, or whose node is not in the loaded MITRE data, is not linked. It does not fail the save: the platform records it on the finding as `unresolvedReferences`, and the UI shows it as an "unlinked" chip. See [Reference resolution](../backend/LLD/SET_INSTANTIATION_ATTRIBUTES.md#reference-resolution).

### Exposure

Represents a security vulnerability or weakness detected for a model element.

**Source File:** `packages/dt-module/src/interfaces/exposure-interface.ts`

```typescript
import { MitreRef } from './mitre-ref-interface';

export interface Exposure {
  id?: string;
  name: string;                  // Exposure name
  description?: string;          // Detailed description
  type: string;                  // Exposure type
  category: string;              // Exposure category
  score?: number;                // Severity score (0-10)
  reference?: string;            // External reference (e.g., CVE, CWE)
  attackVector?: string;         // CVSS v3.1 attack vector (NETWORK, ADJACENT, LOCAL, PHYSICAL, UNSPECIFIED)
  mitigationTechniques?: string[]; // Recommended mitigations
  detectionTechniques?: string[];  // Detection methods
  tags?: string[];               // Classification tags

  // → EXPLOITED_BY edges to the MITRE node(s) that exploit this exposure.
  // MitreRef form may carry edge `attributes`; the bare-string fallback is preserved.
  exploitedBy?: MitreRef[] | string[];
}
```

### Countermeasure

Represents a security control that addresses exposures.

**Source File:** `packages/dt-module/src/interfaces/countermeasure-interface.ts`

```typescript
import { MitreRef } from './mitre-ref-interface';

export interface Countermeasure {
  id?: string;
  name: string;                   // Countermeasure name
  description?: string;           // Detailed description
  type: string;                   // Countermeasure type
  category: string;               // Countermeasure category
  score?: number;                 // Effectiveness score (0-10)
  reference?: string;             // External reference
  addressedExposures?: string[];  // Exposures this countermeasure addresses
  tags?: string[];                // Classification tags

  // Identity block → RESPONDS_WITH edges (the ATT&CK Mitigation + D3FEND technique
  // this control implements). MitreRef form may carry edge `attributes`; bare-string preserved.
  respondsWith?: MitreRef[] | string[];

  // Verb blocks → COUNTERMEASURE_<VERB> edges to MitreAttackTechnique (how this control
  // counters each technique). Each countermeasure populates only the verbs its policy emits.
  // The first four are surfaced as GraphQL fields; the last four are written ahead but not yet queryable.
  mitigates?: MitreRef[];
  protectsAgainst?: MitreRef[];
  detects?: MitreRef[];
  isolates?: MitreRef[];
  deceives?: MitreRef[];
  evicts?: MitreRef[];
  restores?: MitreRef[];
  respondsTo?: MitreRef[];
}
```

### Exposure/Countermeasure Evaluation Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Exposure Evaluation Flow                            │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  User configures component attributes in UI                             │
│       │                                                                 │
│       │  1. Attributes saved to graph database                          │
│       ▼                                                                 │
│  ┌───────────────────────────────────────────────────────────┐          │
│  │  Component Instance                                       │          │
│  │  {                                                        │          │
│  │    id: "comp-123",                                        │          │
│  │    classId: "class-456",                                  │          │
│  │    attributes: {                                          │          │
│  │      "authentication_enabled": false,                     │          │
│  │      "encryption_at_rest": false                          │          │
│  │    }                                                      │          │
│  │  }                                                        │          │
│  └─────────────────────────┬─────────────────────────────────┘          │
│                            │                                            │
│                            │  2. module.getExposures(id, classId)       │
│                            ▼                                            │
│  ┌───────────────────────────────────────────────────────────┐          │
│  │  In-Process Rego Policy Evaluation                        │          │
│  │                                                           │          │
│  │  package dethernety.webserver                             │          │
│  │                                                           │          │
│  │  exposures[exp] {                                         │          │
│  │    not input.authentication_enabled                       │          │
│  │    exp := {                                               │          │
│  │      "name": "Missing Authentication",                    │          │
│  │      "type": "vulnerability",                             │          │
│  │      "score": 8                                           │          │
│  │    }                                                      │          │
│  │  }                                                        │          │
│  └─────────────────────────┬─────────────────────────────────┘          │
│                            │                                            │
│                            │  3. Return exposures                       │
│                            ▼                                            │
│  ┌───────────────────────────────────────────────────────────┐          │
│  │  Exposure[]                                               │          │
│  │  [                                                        │          │
│  │    {                                                      │          │
│  │      name: "Missing Authentication",                      │          │
│  │      type: "vulnerability",                               │          │
│  │      category: "access_control",                          │          │
│  │      score: 8,                                            │          │
│  │      exploitedBy: ["T1078"]                               │          │
│  │    }                                                      │          │
│  │  ]                                                        │          │
│  └───────────────────────────────────────────────────────────┘          │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Analysis Interfaces

### LgGraphConfig

Configuration for a single LangGraph analysis graph.

**Source File:** `packages/dt-module/src/interfaces/lg-analysis-config-interface.ts`

```typescript
export interface LgGraphConfig {
  description?: string;        // Human-readable description
  type?: string;               // Analysis type classification
  category?: string;           // Category for grouping

  // Document storage location
  index_document?: (
    scope: string,
    analysisId?: string
  ) => Promise<{ namespace: string[]; key: string }>;

  // Input payload builder (required)
  input: (
    scope: string,
    analysisId?: string,
    driver?: any,
    additionalParams?: any
  ) => Promise<any>;

  // Optional post-processing
  post_process?: (result: any) => Promise<any>;
}
```

### LgAnalysisConfig

Maps graph names to their configurations.

```typescript
export interface LgAnalysisConfig {
  graphs: {
    [graphName: string]: LgGraphConfig;
  };
}
```

### LgModuleMetadata

Static metadata for LangGraph modules.

```typescript
export interface LgModuleMetadata {
  description: string;
  version: string;
  author: string;
  icon?: string;
}
```

### LgModuleOptions

Constructor options for `DtLgModule`.

```typescript
export interface LgModuleOptions {
  langgraphApiUrl?: string;         // LangGraph API URL
  langgraphTimeoutMs?: number;      // Control-plane request timeout (default 30000; the run stream is exempt)
  analysisConfig: LgAnalysisConfig; // Graph configurations
  metadata: LgModuleMetadata;       // Module metadata
}
```

---

## Asset-context fields exposed to modules

Analysis modules read the model graph through the per-request `GraphQLContext` (the `driver` + `sessionConfig` available in `getResolvers`/analysis). Alongside structure, classes, controls, and exposures, the graph carries **author-asserted asset context** — what the modeller declared about scope, value, data sensitivity, and the trust of data content. These are *inputs* to analysis, not computed verdicts: treat the model-level fields as **seeds for the analysis-phase scope, not direct risk-math inputs**, and the per-element fields as evidence to weigh.

No module-API change is required — these are ordinary node properties on `Model`, `Component`, and `Data`, selectable in any module query.

### Model scope (five flat fields on `Model`)

| Field | Type | Meaning |
|-------|------|---------|
| `depth` | `ModelingDepth` — `ARCHITECTURE` \| `DESIGN` \| `IMPLEMENTATION` | How deep the model reasons (architecture, design, or implementation fidelity). |
| `modelingIntent` | `ModelingIntent` — `INITIAL` \| `SECURITY_REVIEW` \| `COMPLIANCE` \| `INCIDENT_RESPONSE` | Why the model exists; frames which findings matter. |
| `complianceDrivers` | `[String!]` | Regulatory/standards obligations in scope (e.g. `PCI-DSS`, `HIPAA`). Free-text. |
| `exclusions` | `[String!]` | What the modeller deliberately put out of scope; analysis should not fault their absence. |
| `trustAssumptions` | `[String!]` | What the model treats as trusted (e.g. "cloud control plane"); analysis may surface these as assumptions to test. |

### Per-element fields

- **`Component.crownJewel: Boolean`** — the modeller marked this component a high-value asset. Crown-jewel marks exist on **components only**.
- **`Data.sensitivity: SensitivityLevel`** (`PUBLIC` < `INTERNAL` < `CONFIDENTIAL` < `RESTRICTED`) — author-asserted classification. Rank an element by the **maximum sensitivity of the data it handles** (but see the coalescing contract below: `null`-sensitivity data is excluded from that max and surfaced separately, never treated as `PUBLIC`).
- **`Data.regulatoryFlags: [String!]`** — free-text compliance labels; see the [canonical vocabulary](../dethereal/THREAT_MODELING_WORKFLOW.md#canonical-sensitivity-and-regulatory-flag-vocabulary) for the recommended set and casing.
- **`Data.origin: DataOrigin`** (`AUTHENTICATED_FIRST_PARTY`, `CURATED_INTERNAL`, `AGENT_RELAYED`, `MODEL_GENERATED`, `THIRD_PARTY`, `ARBITRARY_PUBLIC`, `NOT_ASSESSED`, declared most to least trusted) — author-asserted: who can write the data's content. `THIRD_PARTY`, `ARBITRARY_PUBLIC`, and `NOT_ASSESSED` are untrusted. GraphQL attaches no order to enum values; the order and the untrusted set are dt-core's `ORIGIN_LEVELS` / `UNTRUSTED_ORIGINS` (local lowercase tokens — uppercase them to compare). Meanings are in the [canonical data-origin and credential vocabulary](../dethereal/THREAT_MODELING_WORKFLOW.md#canonical-data-origin-and-credential-vocabulary).
- **`Data.isCredential: Boolean`** — author-asserted: the data is a credential (password, token, key, secret, certificate). `false` is an answer, distinct from `null`.

### Coalescing contract (legacy + un-set nodes)

All asset-context fields are **nullable** — legacy nodes and un-classified elements read `null`. Coalesce consistently:

| Field | `null` means |
|-------|--------------|
| `crownJewel` | not a crown jewel (treat as `false`) |
| `regulatoryFlags` | none declared (treat as `[]`) |
| `sensitivity` | **unclassified — not `public`** |
| `origin` | **unclassified — not `NOT_ASSESSED`** (nobody has answered) |
| `isCredential` | **unknown — not `false`** |

Treat `sensitivity: null` as **unknown, surfaced separately** — never as a `public` floor. An element handling only `null`-sensitivity data is *unrated*, not *low-risk*; folding it into a max-sensitivity aggregation as `public` would silently under-rate genuinely-sensitive-but-unclassified data. Report the unclassified gap rather than scoring through it. The same holds for `origin: null` and `isCredential: null`: an unanswered origin is not a trust level, and an unanswered credential flag is not a "no". `NOT_ASSESSED`, by contrast, is an answer and counts as untrusted.

### `dataInRegulatoryScope(flag: String!): [Data!]!`

Returns every `Data` node whose `regulatoryFlags` contains `flag`. For module authors:

- **Exact, case-sensitive match** — a producer typo (`"phi"` vs `"PHI"`) returns `[]` silently, not an error. Query with the [canonical casing](../dethereal/THREAT_MODELING_WORKFLOW.md#canonical-sensitivity-and-regulatory-flag-vocabulary).
- **O(|Data|) full scan** — `regulatoryFlags` is a list and is not indexable on Memgraph, so cost is linear in the number of `Data` nodes. Fine for analysis-phase use; don't call it in a tight loop.
- **Direct handlers only** — it finds the data items *carrying* the flag, not the components/flows adjacent to them. Cardholder-data-environment (CDE) adjacency — which components touch regulated data — is an analysis-phase traversal you compose on top, not something this query does.

### Not available (deliberately, in this version)

- No `crownJewel` on `Data`, `SecurityBoundary`, or `DataFlow` — crown-jewel marks on those live only in local plugin files and are not synced to the platform.
- No persisted **adversary classes** / threat-actor model on the graph.
- **Monitoring-coverage** and **credential-handling** asset context (which credentials a flow requires or a store yields) are not yet first-class graph fields — they remain local enrichment pending separate node authoring. Only the per-data `isCredential` flag above is first-class.

---

## Method Details

### getMetadata()

**Required.** Returns the module's metadata including all class definitions.

```typescript
async getMetadata(): Promise<DTMetadata>
```

**Called by:** Module Registry Service at startup

**Returns:** `DTMetadata` containing module identity and all class arrays

---

### getModuleTemplate()

**Optional.** Returns a JSON string containing the JSON Schema and UI Schema for module-wide configuration. A module implements it only if it has genuine module-wide settings to expose; when a module does not define it, the platform's template resolver returns its documented fallback.

`DtFileOpaModule` does **not** implement `getModuleTemplate()`: Rego policies evaluate in-process and need no configuration, so there is no module-wide setting to surface. `DtLgModule` likewise does not: its only conceivable module-wide setting (the LangGraph API URL) is resolved from constructor options/environment, not from a template.

```typescript
getModuleTemplate?(): Promise<string>
```

**Returns:** JSON string with `schema` and `uischema` properties

**Example Response:**
```json
{
  "schema": {
    "type": "object",
    "properties": {
      "report_verbosity": {
        "type": "string",
        "enum": ["summary", "detailed"]
      }
    }
  },
  "uischema": {
    "type": "VerticalLayout",
    "elements": [
      { "type": "Control", "scope": "#/properties/report_verbosity" }
    ]
  }
}
```

---

### getClassTemplate(id, token?)

Returns the JSON Schema template for a specific class's attributes.

```typescript
async getClassTemplate(id: string, token?: string): Promise<string>
```

**Parameters:**
- `id` - The class instance ID (component, dataflow, boundary, etc.)
- `token?` - The **raw bearer token** of the calling request: an opaque credential to forward to an upstream service on the caller's behalf. **Never decode it for identity, and never log it.** Absent (`undefined`) in dev/NOAUTH or when the request carries no bearer — the implementation must tolerate absence.

**Returns:** JSON string with `schema` and `uischema` for class configuration

For a component or security-boundary class, the base implementations append the [platform-served operation fields](#platform-served-operation-fields) to the class's own template.

---

### getClassGuide(id, token?)

Returns usage guidance for configuring a specific class.

```typescript
async getClassGuide(id: string, token?: string): Promise<string>
```

**Parameters:**
- `id` - The class instance ID
- `token?` - Same as `getClassTemplate` — the raw bearer token to forward upstream; opaque, never decoded for identity, never logged; `undefined` when absent.

**Returns:** YAML or JSON string with configuration guidance

For a component or security-boundary class, the base implementations append one entry per [platform-served operation field](#platform-served-operation-fields) to a JSON guide array.

---

### getExposures(id, classId, token?)

Evaluates and returns exposures for a model element based on its attributes.

```typescript
async getExposures(id: string, classId: string, token?: string): Promise<Exposure[]>
```

**Parameters:**
- `id` - The element instance ID
- `classId` - The class ID assigned to the element
- `token?` - The raw bearer token to forward upstream; opaque, never decoded for identity, never logged; `undefined` when absent. Unlike the template/guide methods, results here are persisted to the **shared** model graph, so they must **not** vary by caller (see `isContentCallerVariant`).

**Returns:** Array of `Exposure` objects

---

### getCountermeasures(id, classId, token?)

Evaluates and returns countermeasures for a model element.

```typescript
async getCountermeasures(id: string, classId: string, token?: string): Promise<Countermeasure[]>
```

**Parameters:**
- `id` - The element instance ID
- `classId` - The class ID assigned to the element
- `token?` - The raw bearer token to forward upstream; opaque, never decoded for identity, never logged; `undefined` when absent. As with `getExposures`, results persist to the shared graph and must **not** vary by caller.

**Returns:** Array of `Countermeasure` objects

---

### getPolicyHash(classId)

Optional. Reports the `policyHash` of the policy this instance evaluates class `classId` with right now, as its metadata reports it.

```typescript
async getPolicyHash(classId: string): Promise<string | undefined>
```

**Parameters:**
- `classId` - The class ID the module just evaluated

**Returns:** The hash, or `undefined` when the module cannot say.

After a save or a binding change, the platform records on the element the class's stored `policyHash`, read before the evaluation, only when this method returns the same hash. An instance still holding an older policy, on a rolling or multi-instance deployment, therefore never marks an element current, and a later re-evaluation picks the element up. A module without the method is taken at the stored hash. An `undefined` answer, another hash or a throw records no hash, and removes the hash the element recorded for the class at an earlier save, if it holds one, so that record does not go on vouching for findings evaluated under another policy; the element's findings and their dispositions are not touched (see [SetInstantiationAttributes → The policy stamp](../backend/LLD/SET_INSTANTIATION_ATTRIBUTES.md#the-policy-stamp)). `DtFileOpaModule` implements it (see [Base classes → getPolicyHash()](./BASE_CLASSES.md#getpolicyhash)), and so does `DtRemoteModule` (see [Remote content modules → Policy hashes](#policy-hashes)).

A module that reports a hash is re-evaluated with no caller token: its evaluation must work without one, or throw, and never answer an empty result for a missing token (see [Policy hash](#policy-hash-policyhash)). A module whose evaluation always needs the caller's token declares [`evaluatesWithCallerTokenOnly()`](#evaluateswithcallertokenonly) instead.

---

### evaluatesWithCallerTokenOnly()

Optional. Declares that this module evaluates only on behalf of a caller: `getExposures` and `getCountermeasures` need the caller's `token`, and refuse a call made without one.

```typescript
evaluatesWithCallerTokenOnly?(): boolean
```

**Returns:** `true` if evaluation needs the caller's token; **absent or `false` (the default)** means the module evaluates without one.

The platform's background re-evaluation after a class's policy changes runs with no caller (see [Policy hash](#policy-hash-policyhash)). It leaves out every binding of a module that returns `true`, rather than fail each one, and counts them as `skipped` (see [SetInstantiationAttributes → Re-evaluation after a class policy change](../backend/LLD/SET_INSTANTIATION_ATTRIBUTES.md#re-evaluation-after-a-class-policy-change)). Those elements follow the new policy at their next save, which carries the caller's token. `DtRemoteModule` returns `true`.

---

### isContentCallerVariant()

Declares whether this module's **template/guide** output may depend on the calling
user (the `token` passed to `getClassTemplate`/`getClassGuide`).

```typescript
isContentCallerVariant?(): boolean
```

**Returns:** `true` if template/guide content is caller-dependent; **absent or `false`
(the default)** means caller-independent and freely cacheable — the case for every
module that answers from static, on-disk content.

**When to return `true`.** Only when `getClassTemplate`/`getClassGuide` genuinely
produce different content for different callers. The platform then **bypasses its
template cache** for this module, so no caller ever receives content generated for
another.

**Invariant — template/guide only.** `getExposures`/`getCountermeasures` must **never**
vary by caller regardless of this predicate: their results are persisted to the shared
model graph and read back by every caller of that element, so a per-caller value would
leak across callers (a durable leak the cache bypass cannot prevent). Returning `true`
licenses per-caller *template/guide* content and nothing else.

---

### runAnalysis(...)

Starts an analysis workflow. `DtLgModule` delegates this to a LangGraph server; direct implementations handle execution themselves.

```typescript
async runAnalysis(
  id: string,
  analysisClassId: string,
  scope: string,
  pubSub: ExtendedPubSubEngine,
  additionalParams?: object,
  token?: string
): Promise<AnalysisSession>
```

**Parameters:**
- `id` - Analysis session ID
- `analysisClassId` - The analysis class ID
- `scope` - Analysis scope (usually model ID)
- `pubSub` - GraphQL subscription engine for streaming results
- `additionalParams` - Optional parameters to pass to the graph
- `token` - The caller's bearer, for a module whose analysis reaches an entitled service. Passed as its own argument rather than inside `additionalParams`, because that object is caller-supplied and is merged into the module's attributed parameters — not somewhere a credential may go. Modules that ignore it are unaffected.

**Returns:** `AnalysisSession` with `sessionId`

---

### startChat(...)

Starts an interactive chat session with an analysis module.

```typescript
async startChat(
  id: string,
  analysisClassId: string,
  scope: string,
  userQuestion: string,
  pubSub: ExtendedPubSubEngine,
  additionalParams?: object
): Promise<AnalysisSession>
```

**Parameters:**
- `id` - Chat session ID
- `analysisClassId` - The analysis class ID
- `scope` - Analysis scope
- `userQuestion` - User's question
- `pubSub` - Subscription engine
- `additionalParams` - Optional parameters

**Returns:** `AnalysisSession` with `sessionId`

---

### resumeAnalysis(...)

Resumes a paused or interrupted analysis.

```typescript
async resumeAnalysis(
  id: string,
  analysisClassId: string,
  input: any,
  pubSub: ExtendedPubSubEngine
): Promise<AnalysisSession>
```

**Parameters:**
- `id` - Analysis session ID
- `analysisClassId` - The analysis class ID
- `input` - Input to provide for resumption (e.g., human feedback)
- `pubSub` - Subscription engine

**Returns:** `AnalysisSession`

---

### getAnalysisStatus(id)

Gets the current status of an analysis session.

```typescript
async getAnalysisStatus(id: string): Promise<AnalysisStatus>
```

**Returns:** `AnalysisStatus` with `status`, `hasDocument`, `messages`, `interrupts`, `metadata`

`hasDocument` (optional on the interface, defaulted to `false` at the GraphQL resolver) should be `true` once a run has completed successfully and a viewable result exists, so the UI can tell a never-run analysis from a completed one (both report `status: idle`).

---

### deleteAnalysis(id) / stopAnalysis(id)

Deletes or stops an analysis session.

```typescript
async deleteAnalysis(id: string): Promise<boolean>
async stopAnalysis(id: string): Promise<boolean>
```

**Returns:** `true` if successful

---

### getSchemaExtension()

Returns a GraphQL SDL string that extends the platform's base schema. The `ModuleRegistryService` calls this on each loaded module at startup and stores the result in `ModuleEntry.schemaFragment`. The `SchemaService` merges all valid fragments into the base schema before constructing the `Neo4jGraphQL` instance.

```typescript
getSchemaExtension?(): string | Promise<string | undefined> | undefined
```

**Called by:** Module Registry Service at startup

**Returns:** GraphQL SDL string, or `undefined` if the module does not extend the schema

**Rules:**
- Define new types only. Do not redefine existing platform types.
- Invalid fragments (those that fail `graphql.parse()`) are skipped at startup with a warning.

**Example Return Value:**
```graphql
type ThreatIntel {
  id: ID!
  name: String!
  severity: String
  source: String
}
```

`DtLgModule` provides a default implementation that reads `schema.graphql` from the compiled module directory using the `readSchemaExtension()` utility. See [BASE_CLASSES.md](./BASE_CLASSES.md) for details.

---

### getResolvers(context)

Returns custom GraphQL resolver functions for fields declared in this module's schema extension. This allows modules to back their SDL types with non-Cypher logic (external API calls, procedural operations, policy evaluation) without hardcoding resolver services in the platform.

**Source File:** `packages/dt-module/src/interfaces/module-interface.ts`

```typescript
getResolvers?(context: ModuleResolverContext): ResolverMap | Promise<ResolverMap>
```

**Called by:** Module Registry Service at startup (once, not per-request)

**Parameters:**
- `context` — A `ModuleResolverContext` providing shared resources for constructing resolver closures

**Returns:** A `ResolverMap` mapping `TypeName.fieldName` to resolver functions, or a Promise thereof

**Contract rules:**
- Only called if `getSchemaExtension()` returned a non-empty SDL fragment
- The returned resolver map must only contain fields that appear in the module's SDL
- Resolvers for undeclared fields are silently rejected at startup
- Subscription resolvers are not supported — any `Subscription` key is rejected
- If `getResolvers()` throws, the module remains healthy; resolvers are a best-effort addition
- Resolver functions are closures — capture shared resources from `context` at construction time; per-request data (auth token, user) arrives via the standard resolver function signature `(parent, args, context, info)`

**Security:**
- All module resolvers are wrapped with auth enforcement — a valid JWT is required even if the module's SDL omits `@authentication`
- All module resolvers are wrapped with a 30-second timeout
- Module errors are sanitized before reaching clients (internal details hidden in production)
- Hardcoded platform resolvers always take precedence over module resolvers on conflict

For detailed architecture and security model, see [MODULE_CUSTOM_RESOLVERS.md](../backend/LLD/MODULE_CUSTOM_RESOLVERS.md).

### ModuleResolverContext

**Source File:** `packages/dt-module/src/interfaces/module-resolver-interface.ts`

Context passed to `getResolvers()` at startup. Use this to construct resolver functions that close over shared resources. This is NOT a per-request context.

```typescript
export interface ModuleResolverContext {
  /** Neo4j/Memgraph driver -- same driver the module received at construction time */
  driver: any;
  /** Logger scoped to the module */
  logger: Logger;
  /** Database name for session creation; `undefined` means the server's default database */
  databaseName?: string;
  /**
   * The graph engine behind `driver`; rejects when it cannot be determined.
   * Optional because older platforms do not supply it: call
   * `resolveEngine(context)`, which probes the driver when it is absent.
   */
  getEngine?: () => Promise<EngineInfo>;
}
```

### ResolverMap / ResolverFunction

**Source File:** `packages/dt-module/src/interfaces/module-resolver-interface.ts`

```typescript
export interface ResolverMap {
  [typeName: string]: {
    [fieldName: string]: ResolverFunction;
  };
}

export interface ResolverFunction {
  (parent: any, args: any, context: any, info: any): any;
}
```

The `context` parameter in `ResolverFunction` is typed as `any` intentionally — modules must not depend on platform-internal types. At runtime, it is the per-request `GraphQLContext` containing `token`, `jwt`, `driver`, `sessionConfig`, etc.

---

## Lifecycle Hooks (Optional)

Lifecycle hooks are **push-style** callbacks: the platform invokes them on a platform event or a maintenance operation, rather than the module pulling state on a user request.

They split into two kinds by **when** they run relative to the platform's transaction:

- **In-transaction hooks** — `onModelDeleted` and `onOrphanSweep`. The platform hands the hook a live `tx` and the module's writes commit or roll back **together** with the platform's.
- **Post-commit hook** — `afterInstall`. The platform hands the hook the raw `driver` (not a `tx`) **after** its write transaction has committed; the hook opens its own session and the platform does **not** roll back its writes. See [afterInstall(ctx)](#afterinstallctx) for the carve-out that follows from this timing.

The division of responsibility is by **label ownership**. The platform owns the core/structural labels (`Model`, `SecurityBoundary`, `Component`, `DataFlow`, `Data`, `Exposure`) and removes them itself. Each module owns — and is the only participant that removes — the labels *it* defines. A hook is the seam through which the platform tells a module "a model was deleted" or "remove your orphans" without the platform surface ever naming a module's labels.

The **in-transaction** hooks (`onModelDeleted`, `onOrphanSweep`) share the same discipline (`afterInstall` deliberately differs — see its subsection):

- **Transaction-bound.** Perform graph operations **only** on the passed `tx`. Do not open your own session or transaction — a rollback must be able to revert the hook's writes.
- **Idempotent.** The platform runs the work inside a managed transaction that may re-run the whole callback (and therefore the hook) on a retriable error. Re-running `DETACH DELETE`-style graph operations is safe; a second invocation on already-clean data is a no-op.
- **Side-effect-free.** No event emit, external call, counter increment, or any off-`tx` write. A non-transactional side effect would be doubled on a retry and never rolled back.
- **Throw-to-abort.** A throw from any hook aborts the whole operation — the transaction rolls back and the throw surfaces as an error. Invocation order across modules is unspecified, so each implementation must be self-contained from its arguments and must not depend on another module's hook running first.

### onModelDeleted(tx, modelId, analysisIds)

```typescript
onModelDeleted?(
  tx: any,
  modelId: string,
  analysisIds: string[],
): Promise<{ nodesDeleted: number; relationshipsDeleted: number } | void>
```

Removes the module's own model-scoped nodes when the platform deletes a model.

**Called by:** the platform's model-delete path, inside the single write transaction that also runs the structural delete. The platform pre-enumerates the model's owned analysis ids and dispatches this hook to every loaded module before running the structural delete; everything commits or rolls back together.

**Parameters:**
- `tx` — the active write transaction. Typed `any` to match this package's transaction-callback convention (so the base library carries no driver dependency). All of the hook's graph operations must run on this `tx`.
- `modelId` — the id of the model being deleted.
- `analysisIds` — the model's owned analysis ids, pre-collected by the platform so the hook need not re-enumerate them: the analyses bound to the model, its structural elements and their exposures. An analysis bound only to a control or countermeasure is not the model's (controls live in folders) and is not passed.

**Returns:** `{ nodesDeleted, relationshipsDeleted }` for the platform to fold into its deletion stats, or `void`.

**Contract rules:**
- Operate only on the passed `tx` — open no session or transaction of your own.
- Be idempotent: the managed transaction may re-run the callback, and therefore this hook, on a retriable error.
- Perform no non-transactional side effects (no event emit, external call, counter, or off-`tx` write).
- Be self-contained from `{ modelId, analysisIds }` — invocation order across modules is unspecified, so do not depend on another module's nodes already being gone.
- A throw aborts the whole delete: the transaction rolls back and the error propagates.

### onOrphanSweep(tx, opts)

```typescript
onOrphanSweep?(
  tx: any,
  opts: { apply: boolean },
): Promise<{
  byLabel: Record<string, number>;
  nodesDeleted: number;
  relationshipsDeleted: number;
} | void>
```

Counts or removes the module's own orphaned nodes during an admin-run, graph-wide sweep of pre-existing orphans (nodes whose owner was deleted before the delete path cascaded fully).

**Called by:** the admin orphan-sweep operation, on a single transaction shared with the platform's core sweep. The platform aggregates each module's per-label counts into one operator-facing report; it never names a module's labels itself.

**Parameters:**
- `tx` — the active transaction. Typed `any` per this package's transaction-callback convention. Read transaction on dry-run, write transaction on apply.
- `opts.apply`:
  - `false` (dry-run) — **count only**. Must not mutate the graph; the platform runs this on a read transaction. Return the would-delete counts so an operator can preview the blast radius.
  - `true` — **delete** the orphans and return actual counts. The platform runs this on a write transaction.

**Returns:** `{ byLabel, nodesDeleted, relationshipsDeleted }` to fold into the platform's report, or `void`. `byLabel` maps each of the module's own labels to its node count.

**Contract rules:**
- Operate only on the passed `tx`; respect the mode — never mutate the graph when `apply` is `false`.
- Report node counts only on the dry-run; the dry-run count and the apply count for the same graph state must agree per label (the sweep's self-consistency contract).
- Be idempotent: a second sweep over already-clean data is a no-op (`{}`), and the managed transaction may re-run the callback on a retriable error.
- Perform no non-transactional side effects.
- A throw aborts the whole sweep — for example, a violated data-integrity precondition that would make deletion risk live data. The throw rolls the transaction back and surfaces as an error.

### afterInstall(ctx)

```typescript
afterInstall?(ctx: ModuleInstallContext): Promise<void>
```

Runs graph work that must reference the module's **own** committed `:Module` node — for example, a module that links a bespoke node it seeds to its `(:Module {name})`.

**Unlike the in-transaction hooks above, this one runs *post-commit* on a session the module opens itself.** It fires **once per install/reinstall**, strictly **after** the multi-module write transaction commits — the first (and only) lifecycle point at which the module's own `:Module` node is committed and visible to a fresh session. Every other module hook fires *before* that node is written. Because the platform hands over the raw `driver` rather than a `tx`, the module's writes are **not** part of a platform transaction and are **not** rolled back by the platform.

**Called by:** the platform's post-commit install step, once the module upsert transaction has committed. It runs on both freshly-installed modules and content-hash-skipped (unchanged) modules — an unchanged module still re-runs its hook on each boot. See [ModuleManagementService → afterInstall invocation](../backend/LLD/MODULE_MANAGEMENT_SERVICE.md#afterinstall-post-commit-hook-invocation) for the mechanism.

**Parameters:**
- `ctx` — a `ModuleInstallContext` with exactly three fields:
  - `driver` — the raw neo4j-driver `Driver`. Typed `any` to keep a neo4j-driver dependency out of the base library. The hook opens its **own** session from it (`ctx.driver.session({ database: ctx.databaseName })`); this is **not** a `tx`.
  - `moduleName` — this module's name, equal to its `:Module {name}` in the graph. Use it to `MATCH` the module's own node.
  - `databaseName` — the database the platform installed into, for opening the session.

**Returns:** `Promise<void>`.

**Contract rules:**
- **Open your own session** from `ctx.driver` and close it before returning — do not hold it open beyond the call. (This is the deliberate opposite of the in-transaction hooks, which forbid opening a session.)
- **Be idempotent — MERGE, not CREATE.** The hook re-runs on every boot for an unchanged module, and it re-runs after a self-heal reinstall, so it may execute more than once for the same logical state.
- **Failure is isolated and self-healing.** A throw — or exceeding the module-load timeout (`MODULE_LOAD_TIMEOUT`, default 30 000 ms) — is caught and logged, and downgrades **only this module** (`SET m.lastInstallStatus = 'partial'`) so the content-hash skip gate reinstalls and re-invokes it on the next boot. Sibling modules in the same batch are unaffected, and the install itself never fails.
- **The platform does not roll back the hook's writes.** Because it runs post-commit on your own session, a partial write survives a later throw; idempotent MERGE-based writes keep re-runs safe.

**Example** — link the module's own `:Module` node to a node it seeds, proving post-commit visibility:

```typescript
import type { ModuleInstallContext } from '@dethernety/dt-module';

async afterInstall(ctx: ModuleInstallContext): Promise<void> {
  const session = ctx.driver.session({ database: ctx.databaseName });
  try {
    await session.executeWrite((tx: any) =>
      tx.run(
        `MATCH (m:Module {name: $name})
         MERGE (m)-[:AFTER_INSTALL_MARKER]->(:ReferenceData {n: $name})`,
        { name: ctx.moduleName },
      ),
    );
  } finally {
    await session.close();
  }
}
```

The `MATCH (m:Module {name})` succeeds only because the hook runs post-commit — this is the guarantee no earlier hook can offer. The `MERGE` keeps the write idempotent across the re-runs described above.

---

## Remote content modules (DtRemoteModule)

`DtRemoteModule` is a sibling of `DtFileOpaModule` that implements the same `DTModule` contract, but serves metadata, class templates, guides, embeddings, and evaluation from an HTTP content service over the module content wire protocol instead of from a local data directory. Every difference from a file-backed module (network, caching, denial, not-evaluated) is expressed *through* the `DTModule` contract — a returned template, a returned finding list, or a thrown error — never a new platform hook, so the platform (and dt-ui) stay unaware that the module is remote.

**Source file:** `packages/dt-module/src/dt-remote-module.ts`

### Mounting

An operator mounts a remote module with a trivial stub whose default export constructs a `DtRemoteModule` for one module key at one pinned content version:

```typescript
import { DtRemoteModule } from '@dethernety/dt-module';

export default class MyRemoteModule extends DtRemoteModule {
  constructor(driver, logger) {
    super({ moduleKey: 'my-module', pin: 'sha256:…' }, driver, logger);
  }
}
```

### Configuration

| Setting | Scope | Meaning |
|---------|-------|---------|
| `MODULE_CONTENT_BASE_URL` | Deployment (env) | The content service base URL. **No default** — an unset value leaves the module inert (it registers nothing and reports unavailable). |
| `MODULE_CONTENT_CACHE_DIR` | Deployment (env) | Where the metadata/content caches live. **Must be co-durable with the graph database** — the caches and the classes they protect have to survive a restart together. An unset or ephemeral directory logs a loud boot warning; see below. |
| `DEPLOYMENT_TEAM_ID` | Deployment (env) | Which team this deployment belongs to, so the content service can scope what it serves. Sent as a request header **if and only if a bearer token is** — the credential-free catalog calls carry neither — and it is a filter, never a grant: it can only narrow what the caller already holds. **No default**; a malformed value is ignored rather than thrown, and logged. Unset leaves every call naming no team. The content service still answers such a call today, while it establishes that every deployment has been told its team; once it enforces, an unset value fails every entitled call rather than widening one. |
| `moduleKey` + `pin` | Per module (stub literal) | Which module, at which immutable content-hash version. |

### Boot, caching, and the pin

- **Boot is credential-free** and completes offline from cache. Registration (the first successful `getMetadata()`) fetches the module document, its embeddings and its policy hashes, and returns the document's metadata with each class's `policyHash` set from those hashes (see [Policy hashes](#policy-hashes)); `getEmbedding()` answers synchronously from vectors prefetched at registration.
- The metadata cache is placed **co-durable with the graph database** so that a warm deployment boots offline and a registered module never has to fail its load. A remote module that failed to load would be swept along with its classes' bindings; the client's rule is therefore to **never throw once it has registered** — on an offline pin-miss it serves the newest cached document for the module, keeping ids stable. This is why the cache directory placement is a correctness concern, not just a latency one, and why an ephemeral/unset directory warns loudly.
- **Once registered, `getMetadata()` never waits on the network.** It answers from the entry it registered, so a slow or unreachable content service cannot fail the platform's health probe. Pinning the portal origin and fetching the document at a pin that was not cached run in the background, at most once a minute. A module registered from another pin keeps serving that entry until the background fetch of its own pin succeeds; an install made before then installs that entry, and the next install after it (at the latest the next start) installs its own pin's classes. Concurrent calls share one registration, and a failed registration is answered again for a minute without the network.
- The **pin** is an immutable content hash. All reads serve at that pin; an assessment can state exactly what content produced it. The operator advances a version by editing the stub's `pin` and restarting — registration re-registers the *same* class ids at the new content (ids are stable across versions), so an upgrade never orphans or rebinds.

### Entitlement, denial, and not-evaluated

- Template/guide calls forward the caller's bearer token. A caller who is **not entitled** (or a deployment with no cloud credential) receives valid, self-sanitized read-only fallback content — the platform renders it like any other module template. Server-authored denial text is escaped to inert plain text and length-bounded before it is embedded, and any action URL is honoured only on the service-declared portal origin.
- A content service that does not answer within `REMOTE_MODULE_CALL_TIMEOUT_MS` (15 s), or cannot be reached, also yields the read-only fallback; a host that limits how long it waits for a template or guide must allow longer than that. Fallbacks served are logged as a warning naming the reason (`no-credential`, `denied` or `unavailable`), at most once a minute for each reason, with a count of those not logged.
- Evaluation reads the element's attributes locally, sends only the class-schema-declared keys to the service (payload minimization), and returns the findings. A denied or unavailable evaluation **throws a typed error** — never an empty result, which would masquerade as evaluated-clean and overwrite prior findings. A recalled content version (`410`) surfaces the operator reason and stops serving that pin's cached content.
- Evaluation needs the caller's token, so `evaluatesWithCallerTokenOnly()` returns `true` (see [evaluatesWithCallerTokenOnly()](#evaluateswithcallertokenonly)).

### Policy hashes

A remote module's classes report a [`policyHash`](#policy-hash-policyhash) from a per-version policy hash file the catalog serves beside the module document, not from the document itself.

- **Where it comes from.** `GET /v1/catalog/modules/{key}/versions/{pin}/policy-hashes`, credential-free like the document. The body names the module key, the version, the algorithm, and each class's hash:

  ```json
  {
    "moduleKey": "my-module",
    "version": "sha256:…",
    "algorithm": "policy-source-sha256/1",
    "policyHashes": { "<classId>": "<64 lowercase hex characters>" }
  }
  ```

  `policy-source-sha256/1` is the computation `policySourceHash` performs on a class's `policies.rego` (see [Utility classes → Policy Hash](./UTILITY_CLASSES.md#policy-hash-policy-hash)), so a remote class reports the hash a file-backed module would report for the same policy.
- **When it is read.** Together with the document and the embeddings, when the module fetches its configured pin, and when it registers from a cached entry of its pin with no cached hashes. Either way it waits at most 3 s for the file. A file that checks out is cached beside the cached document, written once and not replaced by a later fetch. A cached file that does not check out (it cannot be parsed, or names another module, version or algorithm, or holds a malformed hash) is removed and the file is fetched again, under the same 3 s bound.
- **What it reports.** `getMetadata()` answers a copy of the document's metadata in which each served class carries the hash the file names for it. `getPolicyHash(classId)` answers the same hash. Both report a hash only while the module is registered from its configured pin, the version it evaluates with: a module serving the newest cached document of another pin, offline, reports none until its own pin is fetched. A `policyHash` the module document carries itself, in any of its class arrays (analysis and issue classes included), is removed from the answer and never reported.
- **Missing or bad means none.** A `403` or `404` (a version published without the file), an outage, a timeout, and a body that does not check out all leave the classes reporting no hash. A body checks out only when it names this module key, this pin and `policy-source-sha256/1`, and every hash is 64 lowercase hex characters; one bad value rejects the whole body. A hash for a class the document does not serve is dropped. None of these is cached, so a file published later is read at the next start. A wrong hash would mark elements as current under a policy they were not evaluated with; no hash only leaves them unstamped: a save then removes the element's earlier stamp for the class rather than keep it.
- **What the platform does with it.** The install writes the hashes on the class nodes, and a save records the class's hash on the element when `getPolicyHash` agrees, and otherwise removes the element's earlier record for the class (see [getPolicyHash(classId)](#getpolicyhashclassid)). The background re-evaluation after an install leaves a remote module's elements out, so an element bound to one of its classes is stamped at its next save; an element saved before its module reported hashes is stamped only when it is saved again.

`DtRemoteModule` implements the catalog, content, and evaluation surfaces of the wire protocol; other surfaces are separate modules.

---

## Platform-served operation fields

The two module base implementations, `DtFileOpaModule` and `DtRemoteModule`, add **operation fields** to every component and security-boundary class template they serve, and one class-guide entry per field. The fields record who runs an element and which software it is. They are added when the content is served: no class content file needs to declare them, and no module needs a change or a rebuild to carry them. The platform API and dt-ui do not add them; they render the fields from the template, and store their values like any other class attribute on the element's class binding, so removing the class removes them.

**Source file:** `packages/dt-module/src/operation-fields.ts`

### The fields

| Key | Title | Value | On a component | On a security boundary |
|-----|-------|-------|----------------|------------------------|
| `dethernety_operated_by` | Operated by | `CUSTOMER` (*You (your organisation)*) or `VENDOR` (*A vendor*); no default | Who builds or runs the element's own software | Who runs the execution environment of what is drawn directly in the boundary |
| `dethernety_product` | Product | Free text, at most 200 characters | The vendor and product name | The vendor and product name |
| `dethernety_product_version` | Version | Free text, at most 64 characters | The version run; hidden in the form while **Operated by** is `VENDOR` | Not served |

### How a template and a guide are extended

The platform owns the reserved prefix (see below): it drops what a class's own content declares under it in `schema.properties`, `required`, uischema elements and guide entries, and serves its own. The exception is a template without `schema.properties` or without a root `Categorization`, which keeps its schema and gets no fields (see **Template** below). Other schema keywords that mention a reserved key, such as combinators, `patternProperties` or `if`/`then`, are not rewritten, so module authors must not use the prefix anywhere in a class.

- **Template.** `withOperationFields` first drops every property whose key starts with `dethernety_` and every such `required` entry. A uischema element that has a `scope`, of any type, stays only when the scope is a plain chain of `#/properties/<key>`, with no key under the prefix and no path syntax in a key (`/ ~ . [ ] " ' \`). Any other element with a scope is dropped: one with a combinator, brackets, a root scope or a scope that is not a string. An element whose `elements` is present but is not a list is dropped as well. The rule applies at any depth under `elements` and in every option whose value is an object, which it reads as a uischema element; `options.detail` is the usual one. A layout or category this leaves empty goes too. An option left with nothing is removed from `options`, and its element stays. It then appends the platform's properties after the class's own, and puts one `Category` before the root `Categorization`'s own categories: **Operation & version** on a component, **Operation** on a boundary. `required` keeps its other entries; every platform field is optional. Applying it twice gives the same result as applying it once. A template without `schema.properties` or without a root `Categorization` gets no fields and keeps its schema, but its uischema is held to the same scope rule; a uischema with nothing left becomes an empty `VerticalLayout`.
- **Guide.** `withOperationGuide` drops the guide's own entries whose `option_name` starts with `dethernety_`, then appends one entry per platform field, in the same shape as a class's own entries (`option_name`, `option_description`, `security_impact`, `how_to_obtain`, `typical_values`, `value_type`). Each appended entry's `option_description` ends with the sentence *Leave this field empty unless you know the answer: never enter "unknown" or a guess.* A tool that fills every empty field would otherwise write "unknown" or a guess, and that reads as an answer.
- **Left as served.** Content comes back unchanged for a class type without fields, a template without a `uischema`, a guide that is not a list, and text that does not parse. A template that parses but cannot be extended fails the read rather than being served unread. For guides and for remote-served content, text the fields leave unchanged keeps its exact bytes; a file module re-serializes its templates, as before. Fallback content carries no fields: a file-backed class without `schema.json` or `guide.json`, and a remote module's read-only fallback.
- **Class type.** `DtFileOpaModule` reads it from the class's `path` attribute (`<module>/<typeDir>/<class>`). `DtRemoteModule` builds a class-id-to-type map when it adopts a module document, keyed by the served class id, or by the id the platform stamps on an entry without one. Its response cache keeps the text as the content service served it, and the fields are added on each serve, from a fetch and from the cache alike. The served guide (`GuideResponse.guide`) is passed on as the published list of entries, typed `unknown`.

The extended content is a deterministic function of the class's own content, so the platform's template cache is unaffected; see [TemplateResolverService](../backend/LLD/TEMPLATE_RESOLVER.md).

### Reserved prefix and evaluation input

Every attribute key that starts with **`dethernety_`** (exact case) is reserved for platform-served fields. A class must not define attributes under the prefix; on a component or boundary class the platform drops any it finds and serves its own, except in a template without `schema.properties` or without a root `Categorization`, which keeps its schema and gets no fields.

No class policy reads the reserved attributes. Before a class policy is evaluated, both implementations remove every `dethernety_` key from the element's attributes (`withoutReservedAttributes`, which also drops a key's flattened list forms). `DtRemoteModule` removes them before it applies the class-schema allowlist, so they are never sent to the content service, even if a served schema declared one.

### Exports

`@dethernety/dt-module` exports these from its package barrel. The constants are frozen.

| Export | Meaning |
|--------|---------|
| `OPERATION_OPERATOR_KEY`, `OPERATION_PRODUCT_KEY`, `OPERATION_VERSION_KEY` | The three field keys |
| `RESERVED_ATTRIBUTE_PREFIX` | `'dethernety_'`, matched in exact case |
| `OPERATOR_VALUES` | `['CUSTOMER', 'VENDOR']` |
| `OPERATION_FIELD_KEYS` | The keys served per class type (`component`, `securityBoundary`) |
| `OPERATION_CATEGORY_LABEL` | The category label per class type |
| `OperatedClassType` (type) | `'component' \| 'securityBoundary'` |
| `withOperationFields(template, classType)` | The parsed template without its own reserved entries and without uischema elements whose scope is not a plain chain, with the class type's fields and category added. A template without `schema.properties` or a root `Categorization` only loses those elements. The input unchanged for a class type without fields or a template without a `uischema` |
| `withOperationGuide(guide, classType)` | The parsed guide without its own reserved entries, with the class type's entries appended, or the input unchanged |
| `withoutReservedAttributes(attributes)` | The attributes without any `dethernety_` key |

`@dethernety/dt-core` holds the same frozen constants in a pure module with no I/O, on the subpath `@dethernety/dt-core/operation-determination` and in the package barrel. It adds the types `OperatorValue`, `OperationParty` and `OperationAttributeBag`, and helpers for a consumer that resolves who runs an element. An attribute bag is the attribute map of one of an element's class edges; an absent, `null` or empty-string value is unanswered.

| Function | Meaning |
|----------|---------|
| `readOperator(bags): OperatorReading \| null` | `null` when no bag answers. A valid value read the same on every bag that answers is `declared`. A value outside `OPERATOR_VALUES`, a list or object value (stored as is, or flattened as `dethernety_operated_by[0]` or `dethernety_operated_by.x`), or bags that disagree yield `CUSTOMER` with source `invalid`. |
| `operatorOf({ bags, effectiveZone }): OperatorResolution` | The element's own reading; else `VENDOR` (source `zone`) when its effective zone is `VENDOR`; else `CUSTOMER` (source `default`). A boundary's value never becomes the operator of what is drawn in it. |
| `hostingOf(parent): HostingResolution` | The direct parent boundary's reading, with its `boundaryId`, when the parent is classed and answers. No parent, the model's default boundary, an unclassed parent or one without a value yield `CUSTOMER` with source `undeclared`. |
| `resolveFlowOperator(ends): OperatorResolution` | `VENDOR` when the flow has ends and every end resolves `VENDOR`, else `CUSTOMER`; the source is the weakest of the ends' sources. No ends yield `CUSTOMER` (`default`). |
| `sideHolder({ kind, operator, hosting?, side }): OperationParty` | Who holds one side (`configuration`, `build`, `runtime`) of an element; `kind` is an `AttributeElementType` (`'component' \| 'boundary' \| 'dataFlow' \| 'dataItem'`). Configuration, and every side of a `dataItem`, is `customer`. A `dataFlow`'s build and runtime, and a component's or boundary's build, follow its operator; a component's or boundary's runtime follows a `declared` hosting boundary, else its operator. |

For effective zones, see [Zone Determination](../dt-core/ZONE_DETERMINATION.md).

---

## Remote knowledge-graph modules (DtRemoteKnowledgeGraphModule)

`DtRemoteKnowledgeGraphModule` is a sibling of `DtRemoteModule` that implements the same `DTModule` contract, but answers knowledge-graph queries — rules, the threats they address, and the attributes they read — from a service instead of from nodes ingested into the deployment's own graph. It contributes a schema fragment and resolvers, and nothing else: everything below them is the `KgClient`, where the choice between a local graph and a service already lives. As with a remote content module, every difference from a locally-served knowledge graph is expressed *through* the module contract — a returned payload or a thrown error — never a new platform hook.

**Source file:** `packages/dt-module/src/kg/remote-kg-module.ts`

### Mounting

An operator mounts it with a trivial stub whose default export extends the class from `@dethernety/dt-module` 0.12.0 or later, and which carries no per-module value at all:

```typescript
import { DtRemoteKnowledgeGraphModule } from '@dethernety/dt-module';

export default class KnowledgeGraphModule extends DtRemoteKnowledgeGraphModule {
  constructor(driver, logger) {
    super(driver, logger);
  }
}
```

### Configuration

| Setting | Scope | Meaning |
|---------|-------|---------|
| `MODULE_KG_BASE_URL` | Deployment (env) | The knowledge-graph service origin. **No default** — an unset value selects the local mode, so an unconfigured deployment never points itself at a host. |
| `MODULE_KG_VERSION` | Deployment (env) | The pinned knowledge-graph version: a `sha256:` content digest and nothing else. **No default, and no fallback to "latest"** — see below. |
| `DEPLOYMENT_TEAM_ID` | Deployment (env) | Which team this deployment belongs to, so the service can scope what it answers — the knowledge graph is one of the paths that scoping is decided on, not only the content surface, so a deployment that omits it here leaves part of the scoping unable to apply. Sent as a request header **if and only if a bearer token is**: the entitled calls (capability and every query) carry both, the credential-free named-query registry carries neither. It is a filter over what the caller already holds, never a grant. **No default**; a malformed value is ignored rather than thrown, and logged. Unset leaves every call naming no team. The content service still answers such a call today, while it establishes that every deployment has been told its team; once it enforces, an unset value fails every entitled call rather than widening one. |
| *(none)* | Per module (stub literal) | Nothing. Unlike a content mount, the stub names no module and pins no version; every value above is deployment-global. |

Which implementation a deployment gets follows `MODULE_KG_BASE_URL` and `MODULE_KG_VERSION` alone — the team identifier scopes what the service answers, never which client is constructed, and the module's resolver context carries a driver, a logger and a database name, and has no view of what else is loaded:

| `MODULE_KG_BASE_URL` | `MODULE_KG_VERSION` | Result |
|---|---|---|
| set | a valid digest | Remote — queries are answered by the service |
| set | absent or malformed | Unavailable — queries are refused, and the misconfiguration is logged once at construction |
| unset | — | Local — answered from the deployment's own graph, and reported unavailable when that graph holds no knowledge-graph nodes |

### Mode selection and the pin

- **This module and a locally-installed knowledge-graph module are mutually exclusive, and keeping them apart is the mounter's job — not this module's.** Both would declare the same types and the same `kgCapability` field, which is a schema conflict rather than a merge. Nothing here detects the other: the module registers under the name `knowledge-graph`, deliberately *not* the name a locally-installed one uses, so a deployment carrying both presents as two modules answering one question rather than as an upgrade of one into the other. That makes the conflict legible; it does not prevent it. Mount one or the other.
- **Neither variable has a default, and a missing pin never falls back to "latest."** The service publishes a newest version, and taking it would silently advance the knowledge graph under a deployment that pinned deliberately — so a half-configured remote mode is exactly as inert as an unconfigured one. This makes the pin a correctness concern rather than a freshness one: an answer nobody can attribute to a stated version is worse than no answer.
- **A base URL with no usable pin is logged once, at construction, as a misconfiguration.** That is the only moment an operator can be told, because every later symptom is an absence — the deployment named a service and then never asked it anything. The configured value itself is not logged.
- **The pin is deployment-global, not per-module.** Where `DtRemoteModule` carries its pin as a stub literal — one module, one content version — a knowledge-graph version describes the whole corpus the deployment answers from, so it belongs to the deployment rather than to a mount. One value, one writer. For how a console-driven deployment chooses and writes that pair, see [the knowledge-graph connection](../byodt/CONSOLE.md#the-knowledge-graph-connection).

### The interface, entitlement, and the answer shape

- **A consumer sits above `KgClient` and is never told which implementation it holds.** The same queries return the same keyed maps, carrying the same payload objects, in either mode — that property is what the whole design exists to provide, and it is why mode selection is configuration rather than something every caller re-implements. `packages/dt-module/src/interfaces/kg-client-interface.ts` is the contract; the implementations sit behind `createKgClient`.
- **A client names the knowledge-graph version it is pinned to.** `KgClient.version` (`string | null`) lets a consumer say which version answered, the attribution the [pin](#mode-selection-and-the-pin) exists to make possible:

  | Mode | `version` |
  |---|---|
  | Remote | The pinned `sha256:` content digest from `MODULE_KG_VERSION` |
  | Local (`LocalKgClient`) | `null`: the graph is the deployment's own, so nothing is pinned |
  | Unavailable | `null`: a service is configured but its pin is absent or malformed, so no knowledge graph is reached. A rejected value is configuration, not a version, and is never echoed. |

  The field reports the pin, not the mode: `null` does not tell a local graph from an unavailable one, and `capability()` remains the way to ask whether a knowledge graph is reachable. A consumer that may run against an older `@dethernety/dt-module` without the field reads it defensively and treats a missing `version` as `null`, for example `client.version ?? null`.
- **Every requested key is present in the returned map.** A key that matched nothing carries an empty array rather than being absent, so a caller may treat a missing key as a bug instead of as an answer, and "no matches" never has to be inferred from omission.
- **Being unentitled is never an empty result.** A caller the service refuses gets a typed denial (`EvaluationNotEntitledError`), and a call with no bearer at all gets the session error that same request would have produced — never an empty map, which at the call site is indistinguishable from a knowledge graph that genuinely holds no matches. A deployment with no knowledge graph to reach is likewise explicit: `capability()` reports `available: false` and never throws, and the queries raise `KgUnavailableError` rather than returning empty.
- **A key inside a slice the caller does not hold comes back present, with no matches.** That is deliberate, and it pulls the opposite way from the bullet above: the caller-level refusal is loud, while the key-level absence is silent and indistinguishable from a key that matches nothing anywhere. The seeded key is a structural guarantee about the map, not a statement about the corpus — `capability()` is the sanctioned way to ask what this caller may reach, and it answers with `entitled` and `sliceCount` before any query is issued.
- **Rules and their threats are fetched in one pass, not one request per rule.** Left as an ordinary field resolver, `addresses` would turn a single question about a class into one round trip per rule it has. Batching is what keeps the two modes comparable rather than merely correct: a locally-served schema resolves the same selection in a single traversal.
- **`kgRules` requires `where.classId.eq`.** A call naming no class is refused rather than answered empty — no named query resolves rules by rule id alone, and an empty list would be a silent wrong answer rather than a small one.
- **The GraphQL surface is deliberately narrower than a locally-generated one.** Fields the access contract does not carry are absent rather than declared-and-null, because a consumer selecting an absent field fails at query validation with the field named, while a declared field with nothing behind it returns a null that reads as missing information. `KG_REMOTE_SDL` is exported for exactly this reason — so a consumer can prove its document validates against the surface a remote-mode deployment serves before shipping it. `KG_CAPABILITY_SDL` is exported separately, and included by both modules, so a `kgCapability` selection validates in either mode.
- **A rule carries the policy it was derived from, and each attribute it reads carries a side.** `KgRule.policyHash` is the [`policyHash`](#policy-hash-policyhash) of the class policy the rule was derived from, in the format a class's metadata reports it, so a consumer can tell whether the rule follows the class's current policy; it is `null` for a rule recorded without one. `KgAttribute.side` says which side of a deployment the attribute describes:

  | `side` | The attribute describes |
  |---|---|
  | `null` (not marked) | Configuration: a setting offered to whoever deploys or uses the element |
  | `'build'` | The element's own software: how it is made, what it is given, its dependencies, its patch level |
  | `'runtime'` | The environment the element runs in, below its own software: isolation, the platform's own limits, logging and network |

  Both keys are always present on every rule and every read, `null` when there is no value, in local and remote mode alike and in `KG_REMOTE_SDL`. A stored `side` other than `runtime` or `build` reads as `null`. A rule's `reads` names each attribute once, however many edges reach it.

`DtRemoteKnowledgeGraphModule` implements the knowledge-graph surface of the wire protocol; the catalog, content, and evaluation surfaces are `DtRemoteModule`.

---

## Module frontend

A module can ship Vue components for dt-ui. The frontend is not part of the `DTModule` class: it is two files in the module directory, `frontend/bundle.js` and `frontend/frontend-manifest.json`. The host loads a module frontend **only through its manifest**; a bundle without a valid manifest is not loaded, and dt-ws logs the refusal by module name. dt-ws also refuses a `frontend/` that is not a directory, one file without the other, a file that is not a regular file (a symlink is not followed), and a manifest over 64 KiB or a bundle over 32 MiB; the module itself still loads.

**Source file:** `packages/dt-module/src/frontend-manifest.ts`; the JSON schema is `packages/dt-module/src/frontend-manifest.schema.json`.

### The manifest

```json
{
  "manifestVersion": 1,
  "components": ["my_report_view"],
  "hostApi": { "min": 2, "max": 2 }
}
```

| Field | Rule |
|-------|------|
| `manifestVersion` | `1` |
| `components` | The component keys `install()` registers, **exactly**. 1–256 unique strings, each matching `^[A-Za-z][A-Za-z0-9_-]{0,127}$` |
| `hostApi` | `{ min, max }`: the inclusive range of host dependency versions the bundle works with. Integers from 1 to 1000, `min` ≤ `max` |
| `$schema` | Optional string, for editors |

No other field is allowed, at the top level or in `hostApi`.

### The host API range

dt-ui gives `install()` a set of host dependencies (the host's Vue runtime, its JSONForms engine, `useHostContext`, the component registry, the app context, the report kit), and a module's templates render with the host's Vuetify components and styles. `HOST_API_VERSION` versions both, currently **2**: `1` was Vuetify 3, `2` is Vuetify 4. The host raises it when either changes incompatibly. A module whose `hostApi` range does not include the host's version is refused before its bundle is fetched, and the view that needed it reports that the app and the module do not match. A frontend built against today's host declares `{ "min": 2, "max": 2 }` and follows Vuetify 4's select slot props, MD3 typography class names, elevations 0–5 and utility classes that are no longer `!important`; see [Dynamic Module System → Host Vuetify](../frontend/LLD/MODULE_SYSTEM.md#host-vuetify).

### What `install()` may register

`install(hostDependencies)` receives `services.componentRegistry` **scoped to the keys this module owns**: the keys its manifest declares that no other module frontend on the deployment also declares.

- `register()` of any other key is refused, logged, and ignored.
- A key two modules declare belongs to neither; a view that needs it fails with a visible error.
- `install()` must register every declared key. A declared key left unregistered fails the view that needs it.

The scoping prevents accidental collisions. It is not isolation: a module frontend runs with full page privilege. See [Dynamic Module System → Scoped registry](../frontend/LLD/MODULE_SYSTEM.md#scoped-registry).

### Report kit

A module that exports a report can use the host's report kit, at `window.__HOST_DEPENDENCIES__.reporting` or `useHostContext().reporting` (the same object). It brands the export, frames the module's sections for printing, draws the model diagram, reads the analysis's report details, and saves the file. The kit is optional: check `kit && kit.version >= 1`, and keep your own export when it is missing. Adding it did not change `HOST_API_VERSION`.

`renderModelDiagram` returns the drawing as `svg` and, ready for a section, as `figure`. A drawing taller than a printed page is cut into several figures, so `figure` may hold several `<figure>` elements; `svg` is always the whole drawing.

Report details (the client a report is prepared for, its author, its project and the user's custom fields) reach a report only through the kit at export. **Never put them, or anything else that identifies a client, in the object `getDocument()` returns**: agents read that payload.

To print them, pass what `kit.reportDetails.get()` returned to `buildReport` as `meta.reportDetails`. A module that already prints the client passes the same `details` object on as `meta.reportDetails`; keep passing `clientName` as well, for a host whose kit predates it.

The members, the rules for a module's report, and an example are in [Dynamic Module System → Report Kit](../frontend/LLD/MODULE_SYSTEM.md#report-kit).

### Linking to an element

A module view can send the user to one element of a model in the editor, optionally on a settings tab, with the host's router (`useHostContext().router`):

```javascript
router.push({ path: '/dataflow', query: { id: modelId, element: elementId, tab: 'exposures' } })
```

The editor reads the link when its page opens, so a link followed while the editor is already open is not applied. A tab the element does not show only selects, silently; an element that is not in that model selects nothing, and the editor shows a short warning ("The linked element is not in this model."). The parameters and rules are in [Frontend Architecture → Linking to an element](../frontend/FRONTEND_ARCHITECTURE.md#linking-to-an-element).

### Validation API

`@dethernety/dt-module` exports:

| Export | Purpose |
|--------|---------|
| `validateFrontendManifest(value)` | Validates a parsed manifest and returns a fresh, frozen copy holding only the declared fields. Throws `FrontendManifestError` naming the problems (the first 20) |
| `parseFrontendManifest(text)` | Parses the file's text (a UTF-8 BOM is ignored) and validates it. A JSON syntax error is a `FrontendManifestError` too |
| `FrontendManifestError` | `problems: string[]` |
| `FRONTEND_MANIFEST_FILE`, `FRONTEND_MANIFEST_VERSION` | `'frontend-manifest.json'`, `1` |
| `FrontendManifest`, `HostApiRange` | Types |

The JSON schema is exported as `@dethernety/dt-module/frontend-manifest.schema.json`. The schema cannot express `min` ≤ `max`; the validator enforces it.

### Contract test

`assertFrontendManifest(frontend, manifest)`, on the `@dethernety/dt-module/frontend-manifest` subpath only, validates the manifest, runs the frontend's `install()` against a recording registry, and throws unless `install()` registered exactly the declared keys, each once. It reports keys registered twice, declared but not registered, and registered but not declared. The recording registry refuses a non-string key or a missing component, as the host's does. It throws on any mismatch, so it works under any test runner, and returns the validated manifest.

```javascript
// frontend/__tests__/frontendManifest.test.js
import { describe, it } from 'vitest'
import { assertFrontendManifest } from '@dethernety/dt-module/frontend-manifest'
import frontend from '../index.js'
import manifest from '../frontend-manifest.json'

describe('frontend-manifest.json', () => {
  it('declares exactly the components install() registers', async () => {
    await assertFrontendManifest(frontend, manifest)
  })
})
```

`dethernety-threat-report` runs this test over its real `install()`.

### Packaging and loading

The packager copies both files into the package and refuses a `frontend/` missing either; see [Module Package Design → Module frontend](./MODULE_PACKAGE_DESIGN.md#module-frontend). dt-ws reads them when it loads or reloads the module, and dt-ui fetches the bundle the first time one of its keys is needed; see [Dynamic Module System](../frontend/LLD/MODULE_SYSTEM.md).

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [BASE_CLASSES.md](./BASE_CLASSES.md) | Implementation patterns for DTModule |
| [UTILITY_CLASSES.md](./UTILITY_CLASSES.md) | Helper classes (DbOps, LangGraph ops) |
| [DEVELOPMENT_GUIDE.md](./DEVELOPMENT_GUIDE.md) | Step-by-step development guide |
| [MODULE_CUSTOM_RESOLVERS.md](../backend/LLD/MODULE_CUSTOM_RESOLVERS.md) | Custom resolver architecture (LLD) |
| [MODULE_MANAGEMENT_SERVICE.md](../backend/LLD/MODULE_MANAGEMENT_SERVICE.md) | Module upsert + `afterInstall` invocation mechanism (LLD) |
| [MODULE_SYSTEM.md](../frontend/LLD/MODULE_SYSTEM.md) | How dt-ui loads module frontends (LLD) |
