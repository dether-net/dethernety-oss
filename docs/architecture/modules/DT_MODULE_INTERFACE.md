# DTModule Interface

## Table of Contents
- [Overview](#overview)
- [DTModule Interface](#dtmodule-interface-1)
- [DTMetadata Interface](#dtmetadata-interface)
- [Class Identity Contract](#class-identity-contract)
- [Class Metadata Interfaces](#class-metadata-interfaces)
- [Exposure and Countermeasure Interfaces](#exposure-and-countermeasure-interfaces)
- [Held-data rules](#held-data-rules)
- [Analysis Interfaces](#analysis-interfaces)
- [Asset-context fields exposed to modules](#asset-context-fields-exposed-to-modules)
- [Method Details](#method-details)
- [Lifecycle Hooks (Optional)](#lifecycle-hooks-optional)
- [Platform-served operation fields](#platform-served-operation-fields)
- [Contributed attribute fields](#contributed-attribute-fields)
- [Link fields](#link-fields)
- [Risk evidence](#risk-evidence)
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
│  │  • getAttributeContributions()                                  │    │
│  │      └ adds attribute fields to other modules' classes          │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                  Security Evaluation (Optional)                 │    │
│  │  • getExposures(id, classId, token): Exposure[]                 │    │
│  │  • getCountermeasures(id, classId, token): Countermeasure[]     │    │
│  │  • getHeldExposures(input, classId, token): Exposure[]          │    │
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
│  │              Risk Evidence (Optional, both or neither)          │    │
│  │  • getRiskEvidenceDeclaration(): RiskEvidenceDeclaration        │    │
│  │  • validateRiskEvidence(evidence, ctx): values to store         │    │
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

// Fields a module adds to other modules' classes of the given types
// (see Contributed attribute fields below)
export interface AttributeContribution {
  classTypes: ContributableClassType[]; // from CONTRIBUTABLE_CLASS_TYPES
  properties: Record<string, object>;   // JSON Schema properties; every key is dtx_<prefix>_<name>
  category: { type: 'Category'; label: string; elements: object[] }; // one JSONForms Category
  guide?: object[];                      // guide entries for the same keys
}

export interface AttributeContributions {
  prefix: string;                        // the <prefix> of every contributed key
  contributions: AttributeContribution[];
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

  // Optional - Attribute fields this module adds to other modules' classes.
  // Static per loaded module version; local modules only. Null: no contributions.
  getAttributeContributions?(): AttributeContributions | null | Promise<AttributeContributions | null>;

  // Optional - Security evaluation
  getExposures?(id: string, classId: string, token?: string): Promise<Exposure[]>;
  getCountermeasures?(id: string, classId: string, token?: string): Promise<Countermeasure[]>;

  // Optional - Held-data rules of data class classId, for one data item held by one
  // component or boundary (see Held-data rules below)
  getHeldExposures?(input: HeldInput, classId: string, token?: string): Promise<Exposure[]>;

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

  // Optional - GraphQL schema extension
  getSchemaExtension?(): string | Promise<string | undefined> | undefined;

  // Optional - Custom GraphQL resolvers for fields declared in getSchemaExtension()
  getResolvers?(context: ModuleResolverContext): ResolverMap | Promise<ResolverMap>;

  // Optional - Pre-computed class embeddings (install without running the embedder)
  getEmbedding?(className: string, embeddingModel: string): number[] | null;

  // Optional, both or neither - Evidence this module judges in the platform's risk register
  // (see Risk evidence below). Synchronous; local modules only.
  getRiskEvidenceDeclaration?(): RiskEvidenceDeclaration;
  validateRiskEvidence?(evidence: RiskEvidenceInput, ctx: RiskEvidenceContext): Record<string, RiskEvidenceValue>;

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

  // The full key of the class attribute or link field whose answer caused the finding
  // (a definition's `question_key`), so an editor can open that field. Read-only once stored.
  questionKey?: string;
}
```

**`question_key`** (also accepted as `questionKey`) in a policy output names the question whose answer caused the finding: the full key of a class attribute or of a link field, for example `dtx_example_state`. The mapping (`mapExposureFinding`) keeps it only when it matches `^[A-Za-z_][A-Za-z0-9_]{0,127}$`; any other value is dropped and the finding is kept. The platform stores it as `Exposure.questionKey`, a read-only field, and checks its shape again when it writes the finding (`isQuestionKey`, exported by `@dethernety/dt-module`). Each write sets it: a stored key is cleared (`null`) when the rule no longer names one, or names one of another shape. It is optional, on exposures only, and applies to element rules and [held rules](#held-data-rules) alike.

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

## Held-data rules

A data class can carry **held rules**: findings about one copy of a data item, held by one component or boundary. The platform evaluates them once per holder and data item (a **pair**), merges the results per holder and data class, and writes them as **held findings** on the holder: `Exposure.heldData = true`, related to the items each is about (`Exposure.aboutData`, an `AFFECTS_DATA` relationship). How the platform plans, writes, stamps and reconciles them is in [Held-Data Evaluation](../backend/LLD/HELD_EVALUATION.md).

**Source files:** `packages/dt-module/src/policy-input.ts` (the held input and its exports), `packages/dt-module/src/dt-file-opa-module.ts` (`getHeldExposures`).

### The `held_exposures` rule

In a `DtFileOpaModule`, a data class's held rules are the `held_exposures` rule of its own `policies.rego`, beside its `exposures` rule. Each output has the shape of an `exposures` output (`name`, `description`, `type`, `category`, `score`, `attack_vector`, `exploited_by`, and an optional [`question_key`](#exposure)) and is mapped the same way.

```rego
held_exposures contains finding if {
    input.holding.example.state == "PLAIN"
    finding := {
        "name": "Copy readable through the holder",
        "description": "The copy held here is kept in plain form, so whoever reads the holder reads the item.",
        "type": "weakness",
        "category": "Data protection",
        "score": 6.5,
        "attack_vector": "NETWORK",
        "question_key": "dtx_example_state"
    }
}
```

`input.holding.example.state` is a [judged link field](#judged-link-fields), here `dtx_example_state` of a module with the prefix `example`.

**Pairs the platform decides itself.** A pair has no held finding, and `getHeldExposures` is **not called** for it, when either of these holds:

- the item's `secrecy_period` is `not_secret`: there is nothing secret to expose;
- a [judged link field](#judged-link-fields)'s value is one of that field's `noFinding` answers. This holds for every data class at that holding, whichever module declared the field.

This is the platform's decision, not a condition a rule must repeat. A rule may still test these values; it does no harm, but the rule is never asked about such a pair. So a module cannot rely on seeing every holding: only the pairs left after this check reach it. The values are still in the input of every pair that does reach it.

**Conventions:**

- **Test values, never absence.** Every key in the [field table](#the-held-input-heldinput) is present; a module's judged fields are present while that module is loaded. A fact nobody recorded is `"unrecorded"`, or `null` where the table says so. Test the value (`input.holding.example.state == "unrecorded"`), never its absence (`not input.holding.example.state`).
- **One finding per name.** All items of one holder and data class that return the same name become one finding. It takes the definition of the output with the highest score (a tie goes to the smallest item id), the union of the techniques, and the list of those items. Give a finding the same name and meaning whichever item fires it.
- **No ids, no caller.** The input carries no ids. The rule is evaluated without a caller's token, and its result must never vary by caller.
- **No rule, no findings.** A data class without a `held_exposures` rule, or without a policy, gives none.
- **Name the question, optionally.** `question_key` takes the full key of the field whose answer caused the finding (for a judged link field, `dtx_<prefix>_<name>`), so an editor can open it. When several items return the same name, the merged finding keeps the `question_key` of the highest-scored output.

### The held input (`HeldInput`)

The input of one evaluation: one data item, held by one holder. It has three parts: `holding` (what modules recorded about this copy), `item` and `holder`. `holding` is an empty object when no loaded module declares judged fields.

| Field | Values | Meaning |
|-------|--------|---------|
| `holding.<prefix>.<name>` | one of the field's answers, `unrecorded`, or `null` | A loaded module's [judged link field](#judged-link-fields): present for every loaded module that declares judged fields |
| `item.attributes` | object | The item's answers for this data class, with list and object keys rebuilt from their flat form, and without platform-owned keys (`dethernety_`, `dtx_`). The only free text in the input |
| `item.sensitivity` | `public`, `internal`, `confidential`, `restricted`, `unrecorded` | The item's sensitivity, lower-cased |
| `item.is_credential` | `true`, `false`, or `null` | Whether the item is a credential; `null` when unanswered |
| `item.regulatory_flags` | list of strings | The item's regulatory flags; `[]` when none |
| `item.secrecy_period` | `not_secret`, `up_to_1y`, `up_to_5y`, `up_to_10y`, `up_to_25y`, `over_25y`, `unrecorded` | How long the item must stay secret ([A Data Item's Secrecy](../dt-core/PROTECTION_FACTS.md#a-data-items-secrecy)) |
| `item.secret_until` | integer or `null` | The last year the item must stay secret, 2000 to 2100; `null` when absent or out of range. Exclusive with a recorded `secrecy_period` |
| `holder.type` | `STORE`, `PROCESS`, `EXTERNAL_ENTITY`, `BOUNDARY` | The holder's kind. A component of any other type is not evaluated |

**Exactly these keys reach the policy.** `DtFileOpaModule` rebuilds the input key by key and strips the item's attributes again before it evaluates, so a key a caller adds, such as an id, never reaches a policy. Under `holding` it passes only keys of prefix shape holding objects whose keys are of name shape and whose values are strings or `null`. It also refuses a `classId` that is not one of its own data classes.

### Judged link fields

A module can let held rules read some of its [link fields](#link-fields): it lists their keys in the link contribution's `judged` member. Every other contributed key never reaches a rule.

- **Where a rule reads it.** `input.holding.<prefix>.<name>`, where `<name>` is the key without `dtx_<prefix>_`. For `dtx_example_state`, a rule reads `input.holding.example.state`.
- **Its value.** One of the field's declared answers. `"unrecorded"` when nothing is recorded, or when the stored value is not one of its answers. `null` when the field does not count on the link (its `showWhen` is not met; see [Keys that do not count](#keys-that-do-not-count)). Parallel edges are read weakest first by the contribution's `weakestFirst` order.
- **Present for every loaded module that declares judged fields,** whatever the data class, so test the value, never its absence.
- **`noFinding`** maps a judged key to answers that mean there is nothing to judge: a pair whose value is one of them gets no held finding, and no rule is asked about it (see [above](#the-held_exposures-rule)).
- **What the registry checks** is in [What the registry accepts on a link](#what-the-registry-accepts-on-a-link): enumeration keys only, a name that starts with a letter and is not a Rego keyword, no answer named `unrecorded`, a `showWhen` controlling key that is judged too, and `noFinding` answers at the strongest end of `weakestFirst`. The prefix itself may not be `constructor` or a Rego keyword.

The platform's side, including what holds held evaluation back while a declaring module is not loaded as installed (a failed `getAttributeContributions()` included), is in [Held-Data Evaluation → Judged link fields](../backend/LLD/HELD_EVALUATION.md#judged-link-fields).

### Policy input exports

`@dethernety/dt-module` exports these from its package barrel:

| Export | Meaning |
|--------|---------|
| `HeldInput` (type) | The [held input](#the-held-input-heldinput) |
| `HeldJudgedValues` (type) | The values of one module's judged link fields on a holding, by name: a string or `null` |
| `canonicalInputHash(input)` | The sha256 hex of `input` as canonical JSON: the input as the policy engine serialises it (`JSON.stringify` of `input ?? {}`), then object keys sorted at every depth and array order kept. Equal inputs hash equal whatever their key order. The platform stamps each held pair with the hash of its input |
| `HELD_EVALUATION_REVISION` | The revision of the platform's held evaluation (now `3`: since revision 2 the platform decides that a `not_secret` item has no held finding, without calling the rules; since revision 3 judged link fields reach the held input, and a `noFinding` answer is decided the same way). Every held stamp names it, so raising it re-evaluates every held finding once, and an instance on an older platform leaves alone what a newer revision stamped. Raised with a platform change to how the held input is built, the rules are called or the findings are written that no module version shows |

### Module versions

Every held stamp names the version of the module that evaluated it, as the loaded module reports it. A new module version therefore re-evaluates the module's held findings once. An instance running another version than the one the last install recorded (during a rolling deployment) leaves the module's held findings as they are, for an instance on the recorded version. A module that reports no version is evaluated again at every reconcile, so report one. Every held stamp also names a hash of the loaded judged link field declarations, so changing any module's judged fields re-evaluates every held finding once.

### Remote modules and held rules

`DtRemoteModule` has no `getHeldExposures` in this version. The platform evaluates its data classes' pairs to no findings, as for a class without held rules.

A module that implements `getHeldExposures` and declares [`evaluatesWithCallerTokenOnly()`](#evaluateswithcallertokenonly) is not evaluated for held rules: the platform evaluates without a caller, and leaves that module's held findings as they are.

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

**Returns:** JSON string with `schema` and `uischema` for class configuration. A data flow class can mark its connection questions in the `uischema`: see [Connection questions of a data flow class](./DEVELOPMENT_GUIDE.md#connection-questions-of-a-data-flow-class).

For a component or security-boundary class, the base implementations append the [platform-served operation fields](#platform-served-operation-fields) to the class's own template. The platform's template resolver then adds the fields other modules contribute to the class type, after the module answers (see [Contributed attribute fields](#contributed-attribute-fields)).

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

For a component or security-boundary class, the base implementations append one entry per [platform-served operation field](#platform-served-operation-fields) to a JSON guide array. The template resolver then appends the guide entries of the [contributed attribute fields](#contributed-attribute-fields).

**Guidance on a data item's secrecy.** A data class's guide can add its own guidance to the platform's [secrecy fields](../dt-core/PROTECTION_FACTS.md#a-data-items-secrecy) with an entry whose `option_name` is `secrecyPeriod` or `secretUntil`. The editor shows such an entry after the platform's text, under `For <class name>`. For guidance on a module's link field, see [A class's own guidance on a link field](#the-contract).

**Guidance on the flows that touch a component.** A component class's guide (`guide.json`) can carry entries for the questions of the data flows that touch the element. `<question>` is the flow class's own attribute key, and the other fields are those of any guide entry:

| `option_name` | Shown on |
|---------------|----------|
| `flow.in.<question>` | A flow that ends at the element |
| `flow.out.<question>` | A flow that starts at the element |

```json
[
  {
    "option_name": "flow.in.min_version",
    "option_description": "For the connection from a client to Example Load Balancer: the listener's policy sets the lowest TLS version.",
    "how_to_obtain": [{ "type": "command", "instruction": "Read the listener's policy.", "command": "example-lb listener show" }]
  },
  {
    "option_name": "flow.out.min_version",
    "option_description": "For the connection from Example Load Balancer to a backend: the backend pool's settings set the lowest TLS version."
  }
]
```

- **Where it shows.** In the expanded view of the flow's attributes, with the flow class's own guide entry for the question; a question without such an entry shows none. The component's own form never shows these entries. See [Element Settings Window → Help from the flow's ends](../frontend/LLD/SETTINGS_WINDOW.md#help-from-the-flows-ends).
- **Component classes only.** A flow starts and ends only at components, so no other class type carries them.
- **Passed through unchanged.** The platform neither checks nor rewrites these entries. A platform version without this feature ignores them.
- **Plain text.** The text is never rendered as HTML.
- **Start each text with the hop it is for.** The arrow follows the data, and a flow that pulls data can be drawn either way, so the direction alone does not say who connects to whom.
- **One role, both names.** A product that only ever serves, or only ever calls, gives its text under both `flow.in.<question>` and `flow.out.<question>`.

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

### getHeldExposures(input, classId, token?)

Optional. Evaluates the held rules of data class `classId` on one held item's input.

```typescript
async getHeldExposures(input: HeldInput, classId: string, token?: string): Promise<Exposure[]>
```

**Parameters:**
- `input` - The [held input](#the-held-input-heldinput) of one pair, built by the platform; it carries no ids
- `classId` - The data class whose rules to evaluate
- `token?` - Not passed by the platform, which evaluates held rules with no caller. The result must **not** vary by caller

**Returns:** Array of `Exposure` objects; `[]` for a class without held rules. A module without the method is treated the same way.

`DtFileOpaModule` implements it over the `held_exposures` rule of the class's `policies.rego` (see [Held-data rules](#held-data-rules)). An evaluation error must throw: the platform then keeps the unit's held findings as they were, as it does for an element evaluation that throws.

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

### getAttributeContributions()

Optional. Returns the attribute fields this module adds to the classes of every loaded module, its own included, for the class types it names.

```typescript
getAttributeContributions?(): AttributeContributions | null | Promise<AttributeContributions | null>
```

**Called by:** Module Registry Service, once for each loaded module after the module load loop, and again for a module when it is reloaded

**Returns:** `{ prefix, contributions, linkContributions? }`, where each contribution names its class types, its JSON Schema properties, one JSONForms `Category`, optional guide entries and an optional `holdingFields` flag, and each link contribution declares fields on the link between a holder and a data item (see [Link fields](#link-fields)). Or `null`: the module contributes nothing, and the registry logs nothing for it.

**Contract rules:**
- The answer may be synchronous or a Promise.
- `DtFileOpaModule` implements it from an optional file in its data, for link fields only (see [Link fields from a file module's data](#link-fields-from-a-file-modules-data)). A subclass that overrides it must keep its Promise return type (declare the override `async`), and must call it (`super.getAttributeContributions()`) and merge the answers, or the file is ignored.
- It must be static for the loaded module version and the same for every caller: the platform reads it once and serves it to everyone.
- Local modules only. `DtRemoteModule` does not implement it, so a remote module contributes no fields.
- An answer the registry rejects is logged and leaves the module without contributions; the module itself still loads.

The keys, the validation and the merge are in [Contributed attribute fields](#contributed-attribute-fields).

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
- Do not declare a field the platform already defines in `extend type Query` or `extend type Mutation`, such as the risk register's `riskRegister*` fields. The duplicate-definition filter does not catch a field in a type extension. With a different return type, composition fails and the platform serves the base schema, without **any** module's types and resolvers. With the same return type, the module's arguments are merged into the platform field's signature without an error. See [Risk Register → Composition](../backend/LLD/RISK_REGISTER.md#composition-a-module-must-not-define-a-platform-field).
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
  /**
   * The link-field contributions the platform accepted from its loaded modules, each
   * with its module's prefix, as the platform serves them to clients. Read-only and
   * deeply frozen. Optional because older platforms do not supply it.
   */
  linkFieldContributions?: () => readonly LinkFieldContributionEntry[];
}

/** One accepted link-field contribution: its module's prefix and the contribution. */
export interface LinkFieldContributionEntry {
  readonly prefix: string;
  readonly contribution: LinkAttributeContribution;
}
```

**`linkFieldContributions`** answers the list the `linkFieldContributions` query serves: the accepted [link contributions](#link-fields), in prefix order, each guide entry ending with the platform's sentence. It is deeply frozen, so it is read-only. The platform reads it at each call, so call it when you need it rather than once at `getResolvers()`: a module reload changes it. A module reads another module's link values with it, passing the entries' `contribution` to `aggregateLinkEdges` and `hiddenLinkKeys` (see [Keys that do not count](#keys-that-do-not-count)). A platform that predates it does not supply it, so check for it before calling.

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

The division of responsibility is by **label ownership**. The platform owns the core/structural labels (`Model`, `SecurityBoundary`, `Component`, `DataFlow`, `Data`, `Exposure`) and the risk register's `AnalyzedRisk`, and removes them itself: a model delete removes the model's risks before it dispatches `onModelDeleted` (see [Risk Register → Model delete](../backend/LLD/RISK_REGISTER.md#model-delete-and-the-orphan-sweep)). Each module owns — and is the only participant that removes — the labels *it* defines. A hook is the seam through which the platform tells a module "a model was deleted" or "remove your orphans" without the platform surface ever naming a module's labels.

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
- **No held rules in this version.** It has no `getHeldExposures`, so its data classes give no held findings (see [Remote modules and held rules](#remote-modules-and-held-rules)).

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
- **Guide.** `withOperationGuide` drops the guide's own entries whose `option_name` starts with `dethernety_`, then appends one entry per platform field, in the same shape as a class's own entries (`option_name`, `option_description`, `security_impact`, `how_to_obtain`, `typical_values`, `value_type`). Each appended entry's `option_description` ends with the sentence *Leave this field empty until you know the answer; never enter a guess.* A tool that fills every empty field would otherwise write a guess, and that reads as an answer.
- **Left as served.** Content comes back unchanged for a class type without fields, a template without a `uischema`, a guide that is not a list, and text that does not parse. A template that parses but cannot be extended fails the read rather than being served unread. For guides and for remote-served content, text the fields leave unchanged keeps its exact bytes; a file module re-serializes its templates, as before. Fallback content carries no fields: a file-backed class without `schema.json` or `guide.json`, and a remote module's read-only fallback.
- **Class type.** `DtFileOpaModule` reads it from the class's `path` attribute (`<module>/<typeDir>/<class>`). `DtRemoteModule` builds a class-id-to-type map when it adopts a module document, keyed by the served class id, or by the id the platform stamps on an entry without one. Its response cache keeps the text as the content service served it, and the fields are added on each serve, from a fetch and from the cache alike. The served guide (`GuideResponse.guide`) is passed on as the published list of entries, typed `unknown`.

The extended content is a deterministic function of the class's own content, so the platform's template cache is unaffected; see [TemplateResolverService](../backend/LLD/TEMPLATE_RESOLVER.md).

### Reserved prefix and evaluation input

Every attribute key that starts with **`dethernety_`** (exact case) is reserved for platform-served fields. A class must not define attributes under the prefix; on a component or boundary class the platform drops any it finds and serves its own, except in a template without `schema.properties` or without a root `Categorization`, which keeps its schema and gets no fields.

No class policy reads the reserved attributes. Before a class policy is evaluated, both implementations remove every `dethernety_` key, and every [contributed](#contributed-attribute-fields) `dtx_` key, from the element's attributes (`withoutPlatformAttributes`, which also drops a key's flattened list forms). `DtRemoteModule` removes them before it applies the class-schema allowlist, so they are never sent to the content service, even if a served schema declared one.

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
| `withoutPlatformAttributes(attributes)` | The attributes without any `dethernety_` key or contributed `dtx_` key, flattened list forms included; the input itself when it holds none |
| `withoutReservedAttributes(attributes)` | Deprecated: the same function under its earlier name, which does not say it removes contributed keys too. Use `withoutPlatformAttributes` |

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

## Contributed attribute fields

A module can add attribute fields to the classes of every loaded module through the optional [`getAttributeContributions()`](#getattributecontributions) hook. The registry reads and validates each module's answer at startup. The template resolver then merges the accepted fields into every class template and guide it serves for the class types a contribution names. dt-ui renders a contributed field like any other class attribute, and its value is stored with the class attributes. No class policy reads it, so a contributed field never changes findings.

**Source files:** `packages/dt-module/src/contributed-fields.ts` (the merge), `apps/dt-ws/src/gql/module-management-services/attribute-contributions.ts` (validation), `apps/dt-ws/src/gql/module-management-services/module-registry.service.ts` (collection), `apps/dt-ws/src/gql/resolver-services/template-resolver.service.ts` (serving)

```mermaid
graph LR
  H["Contributing module<br/>getAttributeContributions()"] --> R["Module registry<br/>collect, validate"]
  R --> A["Accepted contributions<br/>prefix order, frozen"]
  C["Owning module<br/>getClassTemplate / getClassGuide"] --> T["Template resolver<br/>merge, then cache"]
  A --> T
  T --> U["Served template and guide"]
```

### The hook

```typescript
// ['component', 'securityBoundary', 'dataFlow', 'data', 'control'], frozen
export const CONTRIBUTABLE_CLASS_TYPES: readonly ContributableClassType[];
export type ContributableClassType = 'component' | 'securityBoundary' | 'dataFlow' | 'data' | 'control';

export interface AttributeContribution {
  classTypes: ContributableClassType[];
  properties: Record<string, object>;
  category: { type: 'Category'; label: string; elements: object[] };
  guide?: object[];
  holdingFields?: true;
}

export interface AttributeContributions {
  prefix: string;
  contributions: AttributeContribution[];
  linkContributions?: LinkAttributeContribution[];
}
```

| Field | Rule |
|-------|------|
| `prefix` | The `<prefix>` of every key the module contributes, link fields included; unique among loaded modules |
| `contributions` | One or more contributions, or an empty list beside a non-empty `linkContributions` |
| `linkContributions` | Optional fields on the link between a holder and a data item, under the same prefix (see [Link fields](#link-fields)) |
| `classTypes` | One or more `ContributableClassType` values, the types listed in `CONTRIBUTABLE_CLASS_TYPES`: `component`, `securityBoundary`, `dataFlow`, `data` and `control`. Issue classes are not offered |
| `properties` | JSON Schema properties, keyed `dtx_<prefix>_<name>`. An enumeration uses `oneOf` with titles. At no depth a `default`, a reference (`$ref`, `$dynamicRef`, `$recursiveRef`) or an identity keyword (`$id`, `$anchor`, `$dynamicAnchor`, `$schema`, `$defs`, `definitions`). The schema keywords the registry checks must be well formed (see [Schema keywords](#what-the-registry-accepts) in the validation table) |
| `category` | One JSONForms `Category` whose scopes and rules bind only this contribution's keys |
| `guide` | Optional entries for this contribution's keys, in the class guide shape (`option_name`, `option_description`, `security_impact`, `how_to_obtain`, `typical_values`, `value_type`) |
| `holdingFields` | Optional, only `true`, only on a contribution whose `classTypes` include `'data'`: the data holding views show its fields beside the link fields (see [A data item's own fields in the holding views](#a-data-items-own-fields-in-the-holding-views)) |

The hook may answer synchronously or with a Promise, or answer `null` for no contributions. Its answer must be static for the loaded module version and the same for every caller. Only local modules contribute: `DtRemoteModule` does not implement the hook. `DtFileOpaModule` implements it from its data, for link fields only (see [Link fields from a file module's data](#link-fields-from-a-file-modules-data)); class contributions need code.

### Keys and the prefix

- **Every contributed key is `dtx_<prefix>_<name>`.** A contributing module with the prefix `example` adds keys such as `dtx_example_level`.
- **The prefix** matches `CONTRIBUTION_PREFIX_PATTERN`, `/^[a-z][a-z0-9]{1,15}$/`: 2 to 16 characters, a lowercase letter followed by lowercase letters or digits.
- **The name** after `dtx_<prefix>_` matches `[a-z0-9_]{1,64}`.
- **The platform owns `dtx_`** (`CONTRIBUTED_ATTRIBUTE_PREFIX`, exact case), as it owns the reserved `dethernety_` prefix. Whatever a class itself declares or binds under `dtx_` is removed when the class is served, and each module's fields appear only under its own prefix. A class must not define attributes under `dtx_`. `RESERVED_ATTRIBUTE_PREFIX` is still `'dethernety_'`; the two prefixes are separate constants.

### What the registry accepts

**Collection.** After the module load loop, the registry calls the hook on every loaded module at once, each call raced against the module load timeout. It keeps a JSON copy of each answer, taken when the hook returns (`snapshotAnswer`), so a module cannot change its answer afterwards. A `null` answer leaves the module without contributions and is not logged. A throw, a rejected Promise, an answer that is not plain JSON data, an answer over the size limits, or no answer within the timeout is logged and leaves that module without contributions. An answer that arrives after the timeout is ignored. The module itself stays loaded and healthy.

**Size limits.** An answer is refused when it holds more than 10000 values (objects, lists and primitives; a shared subobject counts each time it is reached) or more than 262144 characters (its strings and keys as the walk reaches them, then its JSON text). The walk stops as soon as it passes either limit, so its cost is bounded whatever the answer's shape. The reasons are `not plain JSON data: more than 10000 values` and `not plain JSON data: larger than 262144 characters`. The same limits apply at collection and again in validation.

**Validation.** Each module's answer is accepted whole or rejected whole, with the first reason found:

| Check | Rejected when |
|-------|---------------|
| Plain data | The answer holds anything but `null`, booleans, strings, finite numbers, arrays and plain objects, holds a cycle, nests deeper than 32 levels, holds more than 10000 values, or takes more than 262144 characters (see [Size limits](#what-the-registry-accepts)) |
| Shape | The answer is not an object; `linkContributions` is present and not a list; or `contributions` is not a list, or is empty while `linkContributions` is absent or empty |
| Prefix | `prefix` is not a string matching `CONTRIBUTION_PREFIX_PATTERN`, or is `constructor` or a Rego keyword (`prefix "<prefix>" is reserved`) |
| Class types | `classTypes` is empty, or names a type outside `CONTRIBUTABLE_CLASS_TYPES` |
| Keys | `properties` is empty; a key is not `dtx_<prefix>_` followed by `[a-z0-9_]{1,64}`; a property is not an object; or a property holds, at any depth, a key named `default`, `$ref`, `$dynamicRef`, `$recursiveRef`, `$id`, `$anchor`, `$dynamicAnchor`, `$schema`, `$defs` or `definitions` (`REFUSED_KEYS`). The check matches the key's name at any position, schema keyword or not, so a nested property *named* `default` or `definitions` is rejected too. The reason says which: `has a default value`, `has a schema reference (<key>)` or `has a schema identity keyword (<key>)` |
| Schema keywords | Read at the property itself and at every subschema position under `properties`, `patternProperties`, `dependentSchemas`, `items`, `prefixItems`, `additionalItems`, `additionalProperties`, `contains`, `propertyNames`, `not`, `if`, `then`, `else`, `allOf`, `anyOf`, `oneOf`, `unevaluatedItems` and `unevaluatedProperties` (`schemaMistake`). Rejected there: a subschema that is neither an object nor a boolean; a `type` outside JSON Schema's seven (`string`, `number`, `integer`, `boolean`, `object`, `array`, `null`), an empty `type` list, or a list holding one outside the seven; a `minLength`, `maxLength`, `minItems`, `maxItems`, `minProperties` or `maxProperties` that is not a non-negative integer; a `required` that is not a list of strings; an `enum` that is not a list; an `items` that is neither a schema object nor a boolean, so a list-valued `items` too; a `pattern` that is not a string compiling as a JavaScript `RegExp` with the `u` flag; a `patternProperties` key that does not compile so. Only schema positions are read, so a property named `type` or `required` is not taken for the keyword. The checks target the mistakes the schema compiler JSONForms uses (AJV, through JSONForms' `createAjv`) throws on, which would break the form. The reason names the keyword and its position from the property's root, for example `contribution 0: property "dtx_example_level" has a schema the form cannot compile (pattern at #/properties/sub)` |
| Duplicate keys | Two contributions of the module give one key to the same class type |
| Category | `type` is not `Category`, `label` is missing or empty, or `elements` is missing or empty |
| Guide | `guide` is present and not a list, or holds an entry that is not an object whose `option_name` is one of the contribution's own keys |
| Served as declared | The registry runs the merge on a minimal template for each of the contribution's class types. It rejects the contribution unless the result holds exactly its properties and exactly its category. In practice: every scope in the category is a plain `#/properties/<key>` chain whose first key is one of the contribution's keys, and every rule condition binds such a chain. There is no `Label` element, no empty layout and no `Control` without a scope, and the category carries only `type`, `label` and `elements` |
| Holding fields | A contribution sets `holdingFields` and breaks one of the [holding field rules](#holding-field-rules) |
| Link contributions | A link contribution breaks one of the rules in [What the registry accepts on a link](#what-the-registry-accepts-on-a-link) |

Then the answers are checked together:

- **A prefix two modules claim is rejected for both**, when both answers pass on their own, so the outcome does not depend on the order the modules loaded in. The reason is `prefix "<prefix>" is claimed by another module too`. The rule is `uniquelyClaimed`, the function the merge uses to decide which modules count, so the registry rejects exactly the prefixes the merge would leave out.
- **Accepted contributions are ordered by prefix** and deeply frozen.
- **Every rejection is logged** as a warning, `Attribute contributions rejected`, with the module name, the prefix when the module named one, and a reason that names keys and positions but never values. A rejection never fails the module load.

**Reload.** Reloading a module collects that module's answer again, validates the whole set again (a reload can start or end a prefix clash), and clears the whole template cache, because one module's fields appear in other modules' classes. A failed reload, or hot reload being off, changes nothing.

**Scope.** The accepted set is held in memory by each platform instance, built at startup.

### How a template and a guide are merged

The template resolver passes the class type to the merge: the `ComponentClass`, `DataFlowClass`, `SecurityBoundaryClass`, `ControlClass` and `DataClass` field resolvers pass `component`, `dataFlow`, `securityBoundary`, `control` and `data`. `IssueClass` passes none, so an issue class gets no fields. The merge runs after the owning module answers (on a component or boundary class, after the base implementation added the [operation fields](#platform-served-operation-fields)) and before the resolver caches the result. See [TemplateResolverService → Contributed attribute fields](../backend/LLD/TEMPLATE_RESOLVER.md#contributed-attribute-fields).

**Template** (`withContributedFields`):

- **Served as it is**: text that does not parse, and a template that is not an object or has no `uischema` object.
- **Always removed from the class's own part:**
  - its properties whose key starts with `dtx_`, and such `required` entries;
  - every uischema element whose scope, or whose rule's condition, could bind a `dtx_` key or the root, at any depth under `elements` and in every option whose value is an object. A `Control` without a scope counts as bound to the root. A layout or category this leaves empty goes too;
  - the root's own `scope` when it could bind either, and the root's `rule` when its condition could.

  A scope could bind a `dtx_` key or the root (`scopeCouldBind`) in four cases:

  - **(A) The root.** The data path JSONForms derives from the scope is empty. At the root JSONForms generates a control for every property, contributed ones included.
  - **(B) A plain chain.** After JSONForms' own single pass of splice removal (combinator `anyOf`/`allOf`/`oneOf` `/<n>/` and `then/`, `else/`), the scope is a plain `#/properties/<key>` chain, and its **first** key starts with `dtx_`. Contributed keys are top-level, so a chain whose first key does not start with `dtx_` reaches none: `#/properties/sdtx_count` and `#/properties/a/properties/dtx_b` are kept.
  - **(C) Anything else.** The scope is not a plain chain after that pass, and its text, with splices and backslashes removed repeatedly until none are left, contains `dtx_`. This is checked conservatively: the text covers every path JSONForms and lodash could read from the scope.
  - **(D) Not a string.** JSONForms reads such a scope, in a rule condition, as the element's own path.

  Matching is exact case: `Dtx_x` does not start with the prefix. Unlike the operation merge, a class scope that is not a plain chain is kept when it could reach neither.
- **Fields are added** only to a template with `schema.properties`, a root `Categorization` with an `elements` list, and no root schema keyword that reaches other properties: `$ref`, `$dynamicRef`, `$recursiveRef`, `patternProperties`, `propertyNames`, `unevaluatedProperties`, `dependencies`, `dependentRequired`, `dependentSchemas`, `if`, `then`, `else`, `allOf`, `anyOf`, `oneOf`, `not`, `maxProperties`, `minProperties`, or an `additionalProperties` other than `true`. Any other template is only cleaned and keeps its own schema keywords; a uischema with nothing left becomes an empty `VerticalLayout`.
- **Placement.** Contributed properties go after the class's own. Each contribution that applies adds one `Category` before the class's own categories, at the top of the list, in prefix order, then in the order the module lists its contributions. On a component or boundary class, the contributed categories come before the operation category too: they are listed first, then the operation category, then the class's own categories. A template that already holds contributed categories after its own is reordered in the same pass; applying the merge twice gives the same result.
- **When fields are added,** the root's `rule` and its `readonly` and `readOnly` options are removed too, as they would reach the contributed categories.

**Guide** (`withContributedContent('guide', …)`):

- A guide that is not a list is served as it is.
- The class's own entries whose `option_name` starts with `dtx_` are dropped.
- Each applying contribution's entries for its own keys are appended, in the same order as the categories. Each appended entry's `option_description` ends with this sentence, which the platform appends exactly once:

  > Leave this field empty until you know the answer; never enter a guess.

  An entry with no description gets the sentence alone. The sentence is not exported, and a contributor never writes it. A contributed field that offers its own "unknown" value keeps it as a real answer, once someone has looked: the sentence asks only that no guess is entered.

**Stability.**

- Content the merge leaves unchanged is served with its exact bytes, and applying the merge twice gives the same result as applying it once.
- A merge that throws is logged as an error (`Failed to merge contributed attribute fields; serving the class unmerged`). The resolver serves the module's own content and does not cache it, so the error shows on every request until it is fixed.
- The classes of a [caller-variant](#iscontentcallervariant) module are merged on every call and never cached.

**Where values live.** A contributed value is stored with the class attributes on the element's class binding (`IS_INSTANCE_OF`). The merge adds no core schema property and no GraphQL type.

### Saving a contributed value

A save goes through `setInstantiationAttributes` as any other.

- **No stale flip.** When every changed key is a `dtx_` key and every class key keeps its value on every binding row, the save stores the values and does not flip dispositioned findings stale.
- **No evaluation while current.** If the element's policy stamp for the class is also current, the save also skips evaluation, link reconciliation and the stamp. Every other save evaluates and stamps as before.

See [SetInstantiationAttributes → Saves that change only contributed fields](../backend/LLD/SET_INSTANTIATION_ATTRIBUTES.md#saves-that-change-only-contributed-fields).

### Evaluation input

`withoutPlatformAttributes` removes every `dtx_` key, flattened list forms included, together with the reserved `dethernety_` keys (see [Reserved prefix and evaluation input](#reserved-prefix-and-evaluation-input)). No class policy sees a contributed value, and `DtRemoteModule` never sends one to the content service. A contributed field cannot change findings.

A module that evaluates attributes itself, rather than through `DtFileOpaModule` or `DtRemoteModule`, must skip every `dtx_` key in its evaluation input, for example with `withoutPlatformAttributes`. Otherwise its findings can depend on a contributed value, and a save that changes only contributed fields while the element's policy stamp for the class is current does not evaluate again (see [Saving a contributed value](#saving-a-contributed-value)), so those findings stay derived from the earlier value.

### Reading attribute bags

Contributed keys belong to the module that contributed them. Code that reads an element's attribute bags for its own purpose, such as an analysis, a report or a consumer of the operation fields, skips every key that starts with `dtx_`, unless it is the contributing module reading its own `dtx_<prefix>_` keys. A module's own evaluation of its class attributes is such a reader: it skips every `dtx_` key, its own included (see [Evaluation input](#evaluation-input)).

The model export is not such a reader: it carries an element's whole attribute bag, `dtx_` keys included, so a contributed value survives an export and an import, as the link values on holdings do (see [Import/Export → Link Values](../dt-core/IMPORT_EXPORT.md#link-values)).

### Effect on Dethereal's Gate 3

Dethereal's Gate 3 criterion C2 rates the share of class template fields answered on Tier 1–2 components, and it counts every field of the cached template. A module that contributes component fields therefore lowers C2 until those fields are answered.

### Known limits

- **An unclassified element has no template,** so it holds no contributed field. A consumer reads a missing value as "not recorded", never as a default.
- **Reclassifying an element drops its contributed values** together with its other class attributes, as they live on the class binding.
- **Removing a module deletes its classes,** and with them every element's `IS_INSTANCE_OF` binding to those classes and the contributed `dtx_` values held on those bindings, other modules' included. The holding details on `HANDLES` edges stay, as they are not on a class binding.
- **A contribution only adds.** It cannot change another module's own properties, `required` list or categories.
- **Some classes get no fields:** a template without `schema.properties`, without a root `Categorization`, or with a root keyword that reaches other properties is only cleaned (see [How a template and a guide are merged](#how-a-template-and-a-guide-are-merged)).
- **The registry does not check JSON Schema's meta-schema in full,** only the schema keywords in the [validation table](#what-the-registry-accepts). A schema mistake outside them can pass the registry and still fail JSONForms' schema compile in dt-ui. A contributing module compiles its contributions with JSONForms' `createAjv` in its own tests (see [Development Guide → Contributing fields to other modules' classes](./DEVELOPMENT_GUIDE.md#contributing-fields-to-other-modules-classes)).

### Exports

`@dethernety/dt-module` exports these from its package barrel.

| Export | Meaning |
|--------|---------|
| `AttributeContribution`, `AttributeContributions` (types) | The hook's answer |
| `CONTRIBUTED_ATTRIBUTE_PREFIX` | `'dtx_'`, matched in exact case |
| `CONTRIBUTION_PREFIX_PATTERN` | `/^[a-z][a-z0-9]{1,15}$/`, the rule for a prefix; the registry validates with the same pattern |
| `CONTRIBUTABLE_CLASS_TYPES` | The frozen list `['component', 'securityBoundary', 'dataFlow', 'data', 'control']`, the class types a contribution may name; the registry validates against it |
| `ContributableClassType` (type) | One of `CONTRIBUTABLE_CLASS_TYPES`; the type of `AttributeContribution.classTypes` entries and of the template resolver's `classType` |
| `uniquelyClaimed(items, prefixOf)` | The items whose prefix (`prefixOf(item)`) is a string matching `CONTRIBUTION_PREFIX_PATTERN` and claimed by exactly one item, sorted by prefix. A prefix two or more items claim is left out for all of them, so the result does not depend on their order. The merge and the registry both use it |
| `withContributedFields(template, classType, contributions)` | The parsed template cleaned of the class's own `dtx_` entries and bindings, with the fields of the contributions that apply to `classType` added. The input itself when nothing changes |
| `withContributedContent(kind, content, classType, contributions)` | Served text merged: with `kind` `'template'`, as `withContributedFields` does; with `'guide'`, the guide without its own `dtx_` entries and with the applying contributions' entries appended (see **Guide** above). Text that does not parse, or that the merge leaves unchanged, keeps its exact bytes |

Both merges leave out a module whose prefix is invalid or is claimed twice in the list (`uniquelyClaimed`), skip a contribution that does not name the class type or has no `properties` object, and drop each property whose key is not under `dtx_<prefix>_` (or is `dtx_<prefix>_` alone), skipping a contribution left with no key, so an unvalidated list cannot add fields outside its own prefix.

---

## Link fields

A module can also declare fields on the **link between a holder and a data item**, through `linkContributions` in the same [`getAttributeContributions()`](#getattributecontributions) answer, or, for a file module, in a [file in its data](#link-fields-from-a-file-modules-data). A holder is a component of type `STORE`, `PROCESS` or `EXTERNAL_ENTITY`, or a security boundary. One holder–data-item link is a **holding**. A link field records something about how one holder holds one data item, so its value, a **link value** (the UI calls them *holding details*), belongs to the holding, not to either element. The registry validates link contributions with the rest of the answer. dt-ui shows the values as columns on a holder's Data tab and edits them in the holding views (see [Element Settings Window → Link columns](../frontend/LLD/SETTINGS_WINDOW.md#link-columns)), and a module page can link into those views (see [Module System → Editor links](../frontend/LLD/MODULE_SYSTEM.md#editor-links)).

**Source files:** `packages/dt-module/src/link-fields.ts` (the contract and the shared read rules), `apps/dt-ws/src/gql/module-management-services/attribute-contributions.ts` (validation), `apps/dt-ws/src/gql/resolver-services/link-values.service.ts` (read and write), `packages/dt-core/src/dt-link-values/dt-link-values.ts` (client)

### The contract

```typescript
export type LinkHolderType = 'STORE' | 'PROCESS' | 'EXTERNAL_ENTITY' | 'BOUNDARY'

export interface LinkAttributeContribution {
  target: 'dataItemHolder'
  label: string
  properties: Record<string, object>
  columns: string[]
  shortLabels: Record<string, Record<string, string>>
  gapHolderTypes: LinkHolderType[]
  optionalHint?: string
  weakestFirst: Record<string, string[]>
  incompleteWhen?: { key: string; equals: string[]; missing?: string; note: string }[]
  showWhen?: Record<string, { key: string; equals: string[] }>
  suggestions?: Record<string, { codeKey: string; otherCode: string; items: { text: string; code: string }[] }>
  guide?: object[]
  judged?: string[]
  noFinding?: Record<string, string[]>
}
```

| Member | Required | Meaning |
|--------|----------|---------|
| `target` | Yes | The link the fields are on; `'dataItemHolder'`, the only one today |
| `label` | Yes | The section heading, and the prefix of a cell's tooltip |
| `properties` | Yes | Scalar and enumeration JSON Schema properties, keyed `dtx_<prefix>_<name>` |
| `columns` | Yes | Enumeration keys shown as read-only columns |
| `shortLabels` | Yes | For each column key, a short label for each of its values |
| `gapHolderTypes` | Yes | The holder types on which a missing column value counts as a gap |
| `optionalHint` | No | Shown where a value is optional: the tooltip of the cell's dashed *Not recorded*, and the form's note on other holders |
| `weakestFirst` | Yes | For every enumeration key, its values from weakest to strongest; decides which value is shown when a link's edges disagree |
| `incompleteWhen` | No | A value of `key` that counts as incomplete until `missing` is filled, with the note shown for it. Without `missing`, the value itself counts as incomplete, whatever else is recorded |
| `showWhen` | No | A field shown only while another key holds one of the given values. Rules are one level deep: the key a rule names has no rule of its own (see [Keys that do not count](#keys-that-do-not-count)) |
| `suggestions` | No | Text templates for a string key, each with the code it sets on an enumeration key; `otherCode` marks typed text |
| `guide` | No | Guide entries for the same keys, in the class guide shape |
| `judged` | No | Keys of this contribution that data classes' held rules read, as `input.holding.<prefix>.<name>` (see [Judged link fields](#judged-link-fields)) |
| `noFinding` | No | For judged keys, the answers that mean there is nothing to judge: a pair with such a value gets no held finding (see [Judged link fields](#judged-link-fields)) |

**A question with follow-ups.** List only the first question in `columns`: an empty column is a gap on a `gapHolderTypes` holder whatever its `showWhen` rule says. Declare a missing follow-up with an `incompleteWhen` entry instead: `key` and `equals` name the first question's answers that ask it, `missing` names the follow-up.

**A class's own guidance on a link field.** A holder's class or a data class can add guidance to a module's link field with a guide entry named `holding.<prefix>.<name>`, the path a held rule reads a judged field by (`holding.example.level` for `dtx_example_level`). The editor shows it after the field's own guide, under `For <class name>`. An entry named after the key itself is dropped, as any class entry under `dtx_` is.

### Keys and where values live

- **Keys follow the class contribution rules.** Every key is `dtx_<prefix>_<name>`, under the module's one prefix (see [Keys and the prefix](#keys-and-the-prefix)). `CONTRIBUTED_KEY_PATTERN`, `/^dtx_[a-z][a-z0-9]{1,15}_[a-z0-9_]{1,64}$/`, is the shape every reader checks before it looks a key up.
- **Values live on the holder's `HANDLES` edge to the data item.** Each key is an edge property, and beside it the platform keeps when the value was recorded, under `dethernety_recorded__<key>` (`recordedAtKey`). One holder and one item may be joined by more than one edge: a write sets the same value on every edge, and a read treats the edges as one link.
- **Reading a link.** Where every edge agrees, that is the value. Where they disagree, the key is a conflict and the weakest recorded value is shown: an enumeration key by its `weakestFirst` order, any other key the latest recorded. A value outside `weakestFirst` counts as weaker than every listed one, so an unknown value never reads safer than a known one. A missing value never wins while another edge holds one (`aggregateLinkEdges`).
- **Not in the generated API.** The `HANDLES` edge has no properties in the GraphQL schema, so no generated query, filter or connect reaches the values. They are read and written only through the operations below.

### What the registry accepts on a link

A link contribution is part of its module's answer, so one problem in it rejects the **whole answer**, class contributions included, with the first reason found. Its rules:

| Check | Rejected when |
|-------|---------------|
| Members | A member outside the closed list in [The contract](#the-contract) (`LINK_MEMBERS`), or a required member missing. `target` is not `'dataItemHolder'` |
| Keys | `properties` is empty; a key is not the module's `dtx_<prefix>_<name>`; or another link contribution of the module already declares the key |
| Field kind | Each property is one of four kinds, and holds only that kind's keywords (`FIELD_KEYWORDS`). **Enumeration**: `type: 'string'` with a non-empty `oneOf` of exactly `{ const, title }` entries; keywords `type`, `title`, `description`, `oneOf`. **String**: `maxLength` an integer from 1 to 2000; keywords `type`, `title`, `description`, `maxLength`. **Number**: `type` `number` or `integer`, with optional finite `minimum` and `maximum`, `minimum` not above `maximum`; keywords `type`, `title`, `description`, `minimum`, `maximum`. **Boolean**: keywords `type`, `title`, `description`. `oneOf` on any type but `string` is rejected |
| Enumeration values | A `const` is blank, longer than 64 code points, changed by text normalisation, or given twice |
| Display text | Text is empty, holds a character that cannot be shown (`FORBIDDEN_CONTRIBUTED_TEXT_CHARS`), or is longer than its limit in code points: `label` 48, short label 24, field `title` 120, option `title` 200, `description`, `optionalHint` and `incompleteWhen` note 200, each guide string 2000 |
| Columns | A column is given twice or is not an enumeration key of this contribution |
| Short labels | `shortLabels` does not have exactly the columns' keys, or a column's labels do not cover exactly its values |
| Weakest first | `weakestFirst` does not have exactly the contribution's enumeration keys, or a key's list does not order exactly its values |
| Gap holder types | An entry is not a `LinkHolderType`, or is given twice |
| `incompleteWhen` | An entry has a member outside `{ key, equals, missing, note }`, or lacks `key`, `equals` or `note`; `key` is not an enumeration key with `equals` a non-empty list of its values; `missing`, when present, is not a string naming a key of this contribution other than `key` |
| `showWhen` | An entry is not exactly `{ key, equals }`; the field it hides is not a key of this contribution; `key` is not an enumeration key with `equals` a non-empty list of its values; or `key` has a rule of its own, with the reason `showWhen "<key>" names "<other>", which has a rule of its own: rules are one level deep`. That last check also refuses a field that depends on itself, and every cycle. Several rules may name the same key |
| `judged` | It is not a non-empty list of distinct enumeration keys of this contribution; a key's name (the key without `dtx_<prefix>_`) does not start with a letter or is a Rego keyword (`REGO_KEYWORDS`), with the reason `judged "<key>" must have a name that starts with a letter and is not a Rego keyword`; one of those keys has a value named `unrecorded`; or a judged key has a `showWhen` rule whose controlling key is not judged (`judged "<key>" depends on "<other>", which is not judged`) |
| `noFinding` | It is not an object mapping keys to lists; it names a key that is not in `judged`; a key's list is empty, repeats a value, or holds a value that is not one of the key's values; or its answers are not the strongest end of the key's `weakestFirst` (`noFinding of "<key>" must be the strongest answers in its weakestFirst`), since disagreeing parallel links read as the weakest value |
| `suggestions` | An entry is not exactly `{ codeKey, otherCode, items }` with items exactly `{ text, code }`; the target is not a string key of this contribution; `codeKey` is not an enumeration key; `otherCode` or an item's `code` is not one of its values; or an item's text fails the display-text check within the target's `maxLength` |
| Guide | `guide` is not a list, or an entry is not an object whose `option_name` is one of this contribution's keys |

**All loaded modules together** declare at most 32 link keys (`MAX_KEYS_PER_LINK`), the most one link of a `setLinkValues` request may name, so a save or an import of every field always fits one request entry. The answers that pass the checks above are taken in prefix order, and an answer whose link keys would take the total past 32 is rejected whole, with the reason `its link fields would take the loaded modules past 32 link keys`. Because the order is by prefix, which answer is left out does not depend on the order the modules load in.

The accepted link contributions are served in prefix order by the `linkFieldContributions` query, each guide entry ending with the platform's sentence, as a class guide's contributed entries do.

### Reading and writing values

| Operation | Kind | What it does |
|-----------|------|--------------|
| `linkFieldContributions` | Query | The accepted link contributions: `[LinkFieldContribution!]!`, each `{ prefix, contribution }` |
| `linkValues(modelId, holderId?)` | Query | Every holding of the model, or of one holder, as `[LinkValue!]!`: `holderId`, `dataItemId`, `values`, `recordedAt`, `conflicts` and `edgeCount`. Keys of modules no longer loaded are included |
| `linkItemFieldValues(modelId)` | Query | A data item's own fields for the holding views (see [A data item's own fields in the holding views](#a-data-items-own-fields-in-the-holding-views)) |
| `setLinkValues(modelId, links)` | Mutation | Sets or clears link values on the model's holdings, all or nothing |

`setLinkValues` takes at most 500 links, each with a `holderId`, a `dataItemId` (at most 128 characters each) and at most 32 keys. A value is set only on a key a loaded module declares, and must fit its field after text normalisation. The `showWhen` rules of every loaded contribution hold on every write: a key set while it does not [count](#keys-that-do-not-count) is refused, and a stored one that no longer counts is cleared when the write names its rule's key (see [Link Values → Cross-field rules](../backend/LLD/LINK_VALUES.md#cross-field-rules)). `null`, or text that is empty once normalised and trimmed, clears the key; a key left out stays as it is. Any problem refuses the whole request, with one refusal per link and code (`TOO_MANY`, `INVALID_INPUT`, `DUPLICATE_PAIR`, `BAD_KEY`, `UNREGISTERED_KEY`, `INVALID_VALUE`, `NOT_IN_MODEL`, `NO_LINK`, `NOT_A_HOLDER`, `INCONSISTENT_VALUE`), naming keys but never values. `linkValues`, `linkItemFieldValues` and `setLinkValues` check the caller's access to the model.

How the platform checks and writes them is in [Link Values](../backend/LLD/LINK_VALUES.md). From TypeScript, `DtLinkValues` in `@dethernety/dt-core` wraps the four operations and splits a large write into requests the platform takes; see [GraphQL Operations → DtLinkValues](../dt-core/GRAPHQL_OPERATIONS.md#dtlinkvalues).

### Keys that do not count

A key with a `showWhen` rule **counts** on a link only while the key its rule names holds one of the rule's values. A key without a rule always counts. Whatever a key that does not count stores is not an answer.

`hiddenLinkKeys(values, contribution): Set<string>`, exported by both `@dethernety/dt-module` and `@dethernety/dt-core`, gives the keys of a contribution that do not count on a link with these values. A reader is meant to show such a key as hidden. `setLinkValues` uses it to decide its cross-field refusals and clears.

### Link fields from a file module's data

A `DtFileOpaModule` declares link fields without code, in an optional file `data/<module name>/link-fields.json` (`LINK_FIELDS_FILE`):

```json
{
  "prefix": "example",
  "linkContributions": [ { "target": "dataItemHolder", "label": "Example handling", "...": "as in the Example above" } ]
}
```

- **Exactly two members,** `prefix` and `linkContributions`. `getAttributeContributions()` serves them as `{ prefix, contributions: [], linkContributions }`, which the registry then validates like any answer.
- **No file:** only a missing file (`ENOENT`) makes the hook answer `null`, and the module contributes nothing. Any other read error throws `link-fields.json cannot be read (<error code>)`.
- **Read at each call,** so a reload of the module serves a changed file.
- **A file that cannot be read, does not parse (`link-fields.json does not parse`), or has any other member,** makes the hook throw. The registry logs it as `Attribute contributions rejected`, and the module contributes nothing.
- **Link fields only.** Class contributions cannot come from this file; a module that needs them overrides the hook in code. The override must call `super.getAttributeContributions()` and merge the answers, or the file is ignored.
- **Part of the content hash.** The file sits under `data/<module name>/`, which `scripts/hash-module.mjs` hashes, so changing it changes the module's content hash (`module.json`'s `contentHash`, once the script is run again), and the module is installed again rather than skipped (see [Module Management Service → Content-hash skip gate](../backend/LLD/MODULE_MANAGEMENT_SERVICE.md#content-hash-skip-gate)).

### Example

A module with the prefix `example` that records, per holding, how the item is kept, with a note shown only for one of the values:

```typescript
const handling: LinkAttributeContribution = {
  target: 'dataItemHolder',
  label: 'Example handling',
  properties: {
    dtx_example_state: {
      type: 'string',
      title: 'Kept as',
      oneOf: [
        { const: 'PLAIN', title: 'Plain' },
        { const: 'ENCRYPTED', title: 'Encrypted' },
      ],
    },
    dtx_example_note: { type: 'string', title: 'Why plain', maxLength: 200 },
  },
  columns: ['dtx_example_state'],
  shortLabels: { dtx_example_state: { PLAIN: 'Plain', ENCRYPTED: 'Enc.' } },
  gapHolderTypes: ['STORE'],
  weakestFirst: { dtx_example_state: ['PLAIN', 'ENCRYPTED'] },
  showWhen: { dtx_example_note: { key: 'dtx_example_state', equals: ['PLAIN'] } },
}

getAttributeContributions(): AttributeContributions {
  return { prefix: 'example', contributions: [], linkContributions: [handling] }
}
```

A store with no `dtx_example_state` on one of its links shows a gap; on any other holder a missing value is not a gap.

### A data item's own fields in the holding views

Some values belong to the data item itself, whichever holder handles it. A module shows them in the holding views by setting `holdingFields: true` on a data contribution: an `AttributeContribution` whose `classTypes` include `'data'`. The views then show every property of that contribution beside the link fields, in declaration order. The same fields stay in the data item's class form, as any contributed field does.

#### Holding field rules

The registry checks a contribution that has the member, and rejects the whole answer when one rule fails:

- `holdingFields` is `true`; no other value is accepted.
- The contribution's `classTypes` include `'data'`.
- The same answer has at least one link contribution.
- The answer shows at most 4 fields, summed over all its `holdingFields` contributions.
- The category label passes the display-text checks: not empty, at most 48 code points, no character that cannot be shown.
- Each property is either a string enumeration (`oneOf` of `{ const, title }`) or an `integer` or `number` with both `minimum` and `maximum`. It passes the same field checks as a link field: keywords, titles, option titles and values (see [What the registry accepts on a link](#what-the-registry-accepts-on-a-link)).

The contribution is otherwise checked as any class contribution (see [What the registry accepts](#what-the-registry-accepts)).

#### Where the values live

- **Per item, not per holding.** The values are the data item's own attributes, on the item's `IS_INSTANCE_OF` edge to its class, with its other class attributes. Every holder of the item shows the same value.
- **Written through the attribute write.** The views save through `setInstantiationAttributes`, as the item's class form does. A write that changes only contributed keys flips no finding stale (see [Saving a contributed value](#saving-a-contributed-value)).
- **Checked in the view.** The attribute write checks value shapes only, so the view checks each value against its field before saving: a whole number for an `integer`, a number within the bounds, a choice from the enumeration.

#### Reading them: `linkItemFieldValues`

`linkItemFieldValues(modelId)` answers `LinkItemFieldValues`:

```graphql
type LinkItemFieldValues {
  fields: [LinkItemField!]!   # { key, schema, label }
  items: [LinkItemValues!]!   # { dataItemId, classId, values, writable }
}
```

- **`fields`** are the declared fields, in prefix order and then declaration order, each with its schema and its contribution's category label.
- **`items`** hold, for each classified data item of the model, its class and the declared values it holds; a field with no value is absent. An item with no class is absent.
- **`writable`** is `false` for an item bound to two classes, or to a class no loaded module holds: the views show its values but do not edit them.
- **With nothing declared,** the answer is empty: `{ fields: [], items: [] }`.

The `linkFieldContributions` query is unchanged: it serves link contributions only.

#### In the holding views

- **Grouped by data item,** the item's fields are edited once per item, under its group head.
- **Elsewhere** (grouped by holder, the detail pane, a holder's expanded view) they are read-only, with **Edit on the item**.
- **An item with no class** asks to be classified first: its fields come with its class.

#### Older platforms

The registry does not check a data contribution's members against a closed list, so a platform that predates `holdingFields` ignores it and serves the contribution as an ordinary class contribution. A module can declare it without a platform version floor.

#### Example

The `handling` link contribution from [Example](#example), with a data contribution that shows two of the item's own fields in the holding views:

```typescript
getAttributeContributions(): AttributeContributions {
  return {
    prefix: 'example',
    contributions: [
      {
        classTypes: ['data'],
        holdingFields: true,
        properties: {
          dtx_example_level: {
            type: 'string',
            title: 'Level',
            oneOf: [
              { const: 'LOW', title: 'Low' },
              { const: 'HIGH', title: 'High' },
            ],
          },
          dtx_example_until: { type: 'integer', title: 'Keep until (year)', minimum: 2000, maximum: 2100 },
        },
        category: {
          type: 'Category',
          label: 'Example',
          elements: [
            { type: 'Control', scope: '#/properties/dtx_example_level' },
            { type: 'Control', scope: '#/properties/dtx_example_until' },
          ],
        },
      },
    ],
    linkContributions: [handling],
  }
}
```

---

## Risk evidence

The platform keeps a **risk register** on each model: risks people state and assess, each with **evidence** linking it to what grounds it. The platform judges two evidence kinds itself, `element:` and `exposure:`. A module can add evidence of its own **key kinds**, such as a finding it produced, and **risk origins** of its own. It does so with two members, implemented together:

- `getRiskEvidenceDeclaration()` names the key kinds the module judges and the origins it adds;
- `validateRiskEvidence(evidence, ctx)` judges each piece of evidence of those kinds before the platform writes it.

The platform owns everything else: the risk fields, the storage, the anchors, the revision guard and the reads. How it calls the hook, what it checks around it, and the error codes are in [Risk Register → Module evidence](../backend/LLD/RISK_REGISTER.md#module-evidence-the-hook).

**Source files:** `packages/dt-module/src/risk-register.ts` (the contract: types, vocabularies, caps, error codes and the two checks), `packages/dt-module/src/testing/contract/risk-evidence.contract.ts` (the contract suite), `packages/dt-module/src/testing/fixtures/risk-evidence.ts` (a reference judge and its cases), `apps/dt-ws/src/gql/module-management-services/risk-evidence-declarations.ts` (how the registry validates declarations)

### The contract

```typescript
// @dethernety/dt-module (also the pure subpath @dethernety/dt-module/risk-register)

export type RiskEvidenceValue = string | number | boolean | null
export type RiskEvidenceOp = 'create' | 'link' | 'relink'

export interface RiskEvidenceDeclaration {
  keyKinds: readonly string[]   // the kinds this module judges: keys '<kind>:…'. 1 to 32
  origins: readonly string[]    // the risk origins this module adds. 0 to 16
}

export interface RiskEvidenceInput {
  readonly evidenceKey: string
  readonly kind: string                 // the text before the key's first ':'
  readonly source: string               // this module's name
  readonly label: string                // '' when not sent
  readonly evidenceSentence: string     // '' when not sent
  readonly anchors: ReadonlyArray<{ readonly label: string; readonly id: string }> // validated, deduplicated
  readonly values: Readonly<Record<string, unknown>> // every other key the client sent, unvalidated
}

export interface RiskEvidenceContext {
  readonly op: RiskEvidenceOp
  readonly origin: string | null    // create: the requested origin; link, relink: the risk's stored origin
  readonly treatment: string | null // create: the requested treatment ('undecided' when none); link, relink: the stored one
  readonly stored: ReadonlyArray<Readonly<Record<string, RiskEvidenceValue>>> | null // relink: the stored edges; else null
}

interface DTModule {
  getRiskEvidenceDeclaration?(): RiskEvidenceDeclaration
  validateRiskEvidence?(evidence: RiskEvidenceInput, ctx: RiskEvidenceContext): Record<string, RiskEvidenceValue>
}
```

### Declaring key kinds and origins

The registry reads `getRiskEvidenceDeclaration()` once after the module loads, and again after a reload. It must answer synchronously with a static value; the platform keeps a copy. Then it validates every loaded module's declaration together.

- **A word** (a kind or an origin) is a letter followed by up to 31 letters, digits or `-` (`RISK_WORD`).
- **The platform's words** `element`, `exposure` and `manual` are reserved, in any case. A module cannot be named `platform`, the source the platform stores on its own evidence.
- **No word twice** within a list, compared case-insensitively.
- **No overlap with another module.** A kind or an origin another module also declares, compared case-insensitively, refuses **both** modules (every module in the overlap), whatever order they load in.
- **Both members or neither.** A module that implements only one is refused.

A refused module stays loaded and healthy, but judges nothing and adds no origin; the registry logs the reason. The platform's remote module classes do not implement the members, so only a local module judges evidence.

**Origins.** `manual`, `element` and `exposure` are the platform's. A risk created with one of **your** origins must be created with seed evidence **your** module judges, in the same `riskRegisterCreate`; otherwise the platform refuses it. Any rule beyond that, such as which kinds go with which origin or the treatment such a risk starts with, is yours to enforce in the hook, from `ctx`.

### Judging evidence: `validateRiskEvidence`

The platform calls the hook for every create (with seed evidence), link and relink of a key of your kinds:

- **After its own checks.** The key, `label`, `evidenceSentence` and `anchors` are already validated: at most 8 anchors, each label one of `Exposure`, `Component`, `DataFlow`, `SecurityBoundary`, `Data`, `Model`. The platform also proves, itself, that every anchor is inside the risk's model, after your hook answers. You need not and cannot check that.
- **Before the write transaction, once per request.** Never inside it, so a driver retry never calls the hook twice.
- **On frozen copies.** `evidence` and `ctx` are deep copies with every object frozen (`riskFrozenClone`). A write to them throws, and could not change what the platform writes anyway.

What the hook does:

1. **Check the key and the values** your module owns. `evidence.values` holds every key the client sent outside the shared ones (`evidenceKey`, `source`, `label`, `evidenceSentence`, `anchors`), as sent and unvalidated.
2. **Use `ctx`** for rules that depend on the risk: `ctx.op`, the risk's `origin` and `treatment`, and on a relink `ctx.stored`, the stored edges' values, to refuse a change your module does not allow.
3. **Return the values to store**, or **throw** to refuse.

The answer is checked again (`checkRiskEvidenceAnswer`):

- a plain object, returned synchronously (a promise is refused);
- at most 16 keys, each matching `^[a-z][A-Za-z0-9]{0,47}$`, none of them a platform field (`RISK_EVIDENCE_PLATFORM_FIELDS`: `evidenceKey`, `source`, `label`, `evidenceSentence`, `anchors`, `kind`, `linkedBy`, `linkedAt`, `scoreAtLink`, `live`, `anchorIds`);
- each value a string of at most 1000 characters with no control character, a finite number, a boolean, or `null`;
- at most 4096 bytes as UTF-8 JSON;
- **every value key the client sent is in the answer.** Return each key you accept, even unchanged; a key you leave out is refused as unknown input. That is how unknown keys are refused: the platform never drops a key silently.

You may return keys the client did not send, such as a default or a constant. The platform adds its own fields (`evidenceKey`, `source`, `label`, `evidenceSentence`, `linkedBy`, `linkedAt`) to every edge.

**A refusal.** A throw reaches the caller as `RISK_EVIDENCE_REFUSED`, with your message on one line and clipped to 300 characters. In production only the code reaches the client, so a client cannot tell refusal reasons apart by message. An answer that fails the checks above is also `RISK_EVIDENCE_REFUSED`, and the platform logs a warning naming your module.

**Synchronous and pure.** No database, no network, no clock, no state. The same inputs must give the same answer.

### What a client sends

Evidence of your kind is a JSON object: the shared keys, and your values beside them.

```json
{
  "evidenceKey": "ex:item-1",
  "label": "Item 1",
  "evidenceSentence": "Item 1 was seen on the checkout service",
  "anchors": [{ "label": "Component", "id": "<component id>" }],
  "weight": 3,
  "note": "seen twice"
}
```

`source` may be sent too; it must then be your module's name. A read returns your values flat on the evidence row, as stored, with `source` set to your module's name. dt-ui shows them as *at link* values and offers only **Unlink** on such a row; it never relinks module evidence.

### Example

`@dethernety/dt-module/testing/risk-evidence` ships a reference judge, with fictional names: a module `example-judge` that judges keys `ex:<itemId>` and adds the origin `sample`.

```typescript
import type {
  DTModule,
  RiskEvidenceContext,
  RiskEvidenceDeclaration,
  RiskEvidenceInput,
  RiskEvidenceValue,
} from '@dethernety/dt-module'

class ExampleJudge implements DTModule {
  getMetadata() {
    return { name: 'example-judge', version: '1.0.0' }
  }

  getRiskEvidenceDeclaration(): RiskEvidenceDeclaration {
    return { keyKinds: ['ex'], origins: ['sample'] }
  }

  validateRiskEvidence(evidence: RiskEvidenceInput, ctx: RiskEvidenceContext): Record<string, RiskEvidenceValue> {
    const item = evidence.evidenceKey.slice('ex:'.length)
    if (item.length === 0 || item.includes(':')) throw new Error('an ex: key names exactly one item')
    const { weight, note, pinned } = evidence.values
    if (typeof weight !== 'number' || !Number.isInteger(weight) || weight < 0 || weight > 10) {
      throw new Error('weight must be an integer from 0 to 10')
    }
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 200)) {
      throw new Error('note must be text of at most 200 characters')
    }
    if (pinned !== undefined && typeof pinned !== 'boolean') throw new Error('pinned must be a boolean')
    // A rule of this module's origin: a risk born from a sample starts undecided.
    if (ctx.op === 'create' && ctx.origin === 'sample' && ctx.treatment !== 'undecided') {
      throw new Error('a risk born from a sample starts undecided')
    }
    // A rule that reads the stored evidence: a relink cannot change `pinned`.
    const isPinned = pinned === true
    if (ctx.op === 'relink' && (ctx.stored ?? []).some((edge) => (edge.pinned === true) !== isPinned)) {
      throw new Error('a relink cannot change pinned')
    }
    // Every value key this module accepts is returned, so any other key the client sent is refused.
    return { weight, note: typeof note === 'string' ? note : null, pinned: isPinned, scale: 10 }
  }
}
```

The same judge is exported as `exampleRiskEvidenceModule`, with `exampleRiskEvidenceAccepts` and `exampleRiskEvidenceRefuses` as its cases.

### The contract suite

`runRiskEvidenceContractSuite` runs the hook against your own cases under vitest. It checks what the platform relies on:

- both members are implemented;
- the declaration is answered synchronously and passes `checkRiskEvidenceDeclaration`;
- there is at least one accepted case, and every case's key is of a declared kind (and its `kind` matches the key);
- each accepted case gets a synchronous answer that `checkRiskEvidenceAnswer` accepts, including every value key the case sent;
- each refused case throws, on unfrozen inputs as well as frozen ones, so a throw that comes only from writing to a frozen input does not count as a refusal;
- the hook changes none of its inputs;
- the hook answers the same thing twice for the same inputs.

The accepted cases run on inputs frozen with `riskFrozenClone`, the function the platform freezes them with.

```typescript
// src/__tests__/risk-evidence.contract.test.ts
import { runRiskEvidenceContractSuite } from '@dethernety/dt-module/testing'
import { riskEvidenceContext, riskEvidenceInput } from '@dethernety/dt-module/testing/risk-evidence'
import { MyModule } from '../my-module'

const input = (overrides: Parameters<typeof riskEvidenceInput>[0] = {}) =>
  riskEvidenceInput({ evidenceKey: 'ex:item-1', kind: 'ex', source: 'my-module', ...overrides })

runRiskEvidenceContractSuite({
  module: new MyModule(),
  accepts: [
    { name: 'a link with a weight', evidence: input({ values: { weight: 3 } }), ctx: riskEvidenceContext() },
  ],
  refuses: [
    { name: 'no weight', evidence: input({ values: {} }), ctx: riskEvidenceContext() },
  ],
})
```

| Export | Subpath | What it is |
|--------|---------|------------|
| `runRiskEvidenceContractSuite`, `RiskEvidenceContractHarness` | `@dethernety/dt-module/testing` | The suite and its harness `{ module, accepts, refuses }`. It imports vitest |
| `riskEvidenceInput(overrides?)`, `riskEvidenceContext(overrides?)`, `RiskEvidenceCase` | `@dethernety/dt-module/testing/risk-evidence` (also `./testing`) | Builders of a full hook input (an `ex:item-1` key anchored on one component, `weight` 3) and of a context (a link to a `manual`, `undecided` risk), and the case type `{ name, evidence, ctx }` |
| `exampleRiskEvidenceModule`, `exampleValidateRiskEvidence`, `exampleRiskEvidenceAccepts`, `exampleRiskEvidenceRefuses`, `EXAMPLE_RISK_*` | `@dethernety/dt-module/testing/risk-evidence` (also `./testing`) | The reference judge and its cases |
| `RISK_*` constants, `evidenceKeyKind`, `checkRiskEvidenceDeclaration`, `checkRiskEvidenceAnswer`, `riskFrozenClone` and the types above | `@dethernety/dt-module/risk-register` (also the package root) | The contract. Pure: it imports nothing. dt-core serves a byte-identical copy as `@dethernety/dt-core/risk-register` for clients |

`./testing/risk-evidence` holds the fixtures alone: unlike `./testing`, it does not import vitest.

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

Kit version 2 adds the `flowMarks` option to `renderModelDiagram`: a line pattern (`solid`, `dashed`, `dotted` or `double`) and an optional short label for chosen flows, keyed by flow id. Check `kit.version >= 2` before passing it; a version-1 kit ignores the option and draws the flows unmarked. See [Dynamic Module System → The model diagram](../frontend/LLD/MODULE_SYSTEM.md#the-model-diagram).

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
