# GraphQL API reference

> Auto-generated from [`schema.graphql`](../../../apps/dt-ws/schema/schema.graphql).
> Regenerate with `pnpm docs:api`.

> **For frontend and MCP integrations:** prefer the `dt-core` TypeScript library
> (`packages/dt-core/`) over raw GraphQL queries. dt-core wraps every call with
> retry logic, mutex protection, and request deduplication.
> See [Data Access Layer](../dt-core/DATA_ACCESS_LAYER.md).

---

## Contents

- [Enums](#enums)
- [Interfaces](#interfaces)
- [Core types](#core-types)
- [Class types](#class-types)
- [MITRE framework types](#mitre-framework-types)
- [Utility types](#utility-types)
- [Input types](#input-types)
- [Queries](#queries)
- [Mutations](#mutations)
- [Subscription](#subscription)

---

## Enums

### ComponentType

Component type (process, database, external entity, etc.).

| Value | Description |
|-------|-------------|
| `PROCESS` | A running process or service |
| `EXTERNAL_ENTITY` | An external actor or system outside the model boundary |
| `STORE` | A data store (database, file system, cache) |
| `BOUNDARY` | A logical grouping boundary |
| `SECURITY_BOUNDARY` | A trust boundary separating zones of different trust levels |
| `DATA_FLOW` | A data flow connection between components |
| `DATA` | A data class |
| `CONTROL` | A control class |

### ClassLabelEnum

Class label identifying which node type to match against.

| Value | Description |
|-------|-------------|
| `COMPONENT` | Component classes (PROCESS, STORE, EXTERNAL_ENTITY) |
| `SECURITY_BOUNDARY` | Security boundary classes |
| `DATA_FLOW` | Data flow classes |
| `DATA` | Data classes |
| `CONTROL` | Control classes |

### MatchClassFieldEnum

Optional fields to include on match candidates.

| Value | Description |
|-------|-------------|
| `description` |  |
| `category` |  |
| `type` |  |

### MatchType

How the match was determined.

| Value | Description |
|-------|-------------|
| `exact_name` |  |
| `fuzzy_name` |  |
| `vector_similarity` |  |
| `type_match` |  |

### ConfidenceLevel

Confidence level of the match.

| Value | Description |
|-------|-------------|
| `high` |  |
| `medium` |  |
| `low` |  |

### TrustLevel

Trust level assigned to a security boundary.

| Value | Description |
|-------|-------------|
| `UNTRUSTED` | No trust — external or hostile zone |
| `SEMI_TRUSTED` | Partial trust — DMZ or shared zone |
| `TRUSTED` | Full trust — internal or protected zone |

### Zone

Trust/exposure gradient of a security boundary (replaces TrustLevel).

| Value | Description |
|-------|-------------|
| `UNTRUSTED` | Open internet / hostile frontier (external) |
| `PUBLIC` | Internet-facing (your edge) |
| `EXPOSED` | Behind the front door (DMZ) |
| `INTERNAL` | Trusted zones only |
| `RESTRICTED` | Specifically-authorized paths only (CDE, secrets, DCs, security tooling) |
| `VENDOR` | Trusted external party (vetted vendor / connected partner) |

### Plane

Operational/privilege role of a boundary.

| Value | Description |
|-------|-------------|
| `WORKLOAD` | Business workload (front to back) |
| `MANAGEMENT` | Privileged control/admin infrastructure (incl. security tooling) |

### AttackVector

CVSS v3.1-aligned attack vector classification for exposures.

| Value | Description |
|-------|-------------|
| `NETWORK` | Exploitable from any network without preconditions |
| `ADJACENT` | Requires same shared physical or logical network segment |
| `LOCAL` | Requires local access (shell, code execution) |
| `PHYSICAL` | Requires physical hardware access |
| `UNSPECIFIED` | Not yet classified by the policy author |

### ValueType

Value types for dynamic attributes.

| Value | Description |
|-------|-------------|
| `STRING` | A text value |
| `NUMBER` | A numeric value (integer or float) |
| `BOOLEAN` | A true/false value |
| `DATE` | A date or datetime value |

### DispositionKind

Structured argument the user authors for treating a SYSTEM finding differently.

| Value | Description |
|-------|-------------|
| `NOT_APPLICABLE` | Finding does not apply to this element / model context |
| `FALSE_POSITIVE` | Finding is incorrect — the underlying weakness does not exist as described |
| `COMPENSATING_CONTROL` | A compensating control mitigates the finding to an acceptable residual risk |
| `RISK_ACCEPTED` | Risk has been formally accepted; finding remains documented |
| `WAIVED` | We have decided not to implement this control (control waiver). Countermeasure-only. |
| `SUPERSEDED` | Finding has been replaced by a user-authored exposure that better fits the model |
| `AFFIRMED` | Finding reviewed and confirmed as a real, live risk. The one disposition kind that keeps the finding live (not muted). |

### DispositionErrorCode

Error taxonomy for disposeExposure / clearDisposition mutations.

| Value | Description |
|-------|-------------|
| `VALIDATION_ERROR` | Input failed validation (reason empty, kind missing, exposureId malformed) |
| `EXPOSURE_NOT_FOUND` | No Exposure matched the supplied exposureId |
| `DATABASE_ERROR` | Underlying graph write failed for an infrastructure reason |

### MitreKind

MITRE corpus selector for matchMitreTechniques. Determines which corpus the match searches.

| Value | Description |
|-------|-------------|
| `ATTACK_TECHNIQUE` | MITRE ATT&CK adversary technique (T-codes; e.g. T1003, T1003.001) |
| `DEFEND_TECHNIQUE` | MITRE D3FEND defensive technique (D3-codes; e.g. D3-PMAD) |
| `ATTACK_MITIGATION` | MITRE ATT&CK mitigation (M-codes; e.g. M1041) |
| `ATLAS_TECHNIQUE` | MITRE ATLAS technique (AML.T-codes; e.g. AML.T0051, AML.T0051.000) |
| `ATLAS_MITIGATION` | MITRE ATLAS mitigation (AML.M-codes; e.g. AML.M0015) |

### MitreMatchType

How a MITRE candidate matched the user's query. Distinct vocabulary from MatchType (matchClasses): MITRE matching cascades through id / name / description / vector tiers.

| Value | Description |
|-------|-------------|
| `EXACT_ID` | Query exactly equals the MITRE id (e.g. 'T1003' → T1003) |
| `PREFIX_ID` | Query is a prefix of the MITRE id (e.g. 'T100' → T1003) |
| `NAME_MATCH` | Query substring matched the candidate's name |
| `DESCRIPTION_MATCH` | Query substring matched the candidate's description |
| `VECTOR_SIMILARITY` | Server-computed cosine similarity between the query's embedding and the candidate's |

### VectorDisabledReason

Why the vector tier of matchMitreTechniques is disabled. Drives the picker caption and lets it differentiate deployment-lacks-vector from module-misalignment.

| Value | Description |
|-------|-------------|
| `EMBEDDING_DISABLED` | The embedder is disabled or not ready (EMBEDDING_ENABLED is false, or its model is still loading or failed), or the database cannot run vector search |
| `NO_VECTORS` | No vectors of the active embedding model, or incomplete coverage of the corpus (partial install) |
| `MODEL_MISMATCH` | The corpus carries vectors of another embedding model only |
| `EMBEDDER_BUSY` | The embedder was too busy to embed this request's queries in time; the other tiers answered |

### ModelingDepth

Modeling depth the author asserts the model reaches.

| Value | Description |
|-------|-------------|
| `ARCHITECTURE` | Reasoning at the architecture level (systems and trust zones) |
| `DESIGN` | Reasoning at the design level (components and interfaces) |
| `IMPLEMENTATION` | Reasoning at the implementation level (concrete code and config) |

### ModelingIntent

Why this model is being built — drives the analysis-phase emphasis.

| Value | Description |
|-------|-------------|
| `INITIAL` | Initial pass to establish a baseline model |
| `SECURITY_REVIEW` | Focused security review of an existing system |
| `COMPLIANCE` | Driven by a compliance obligation |
| `INCIDENT_RESPONSE` | Modeling in support of an active incident response |

### SensitivityLevel

Author-asserted data sensitivity classification.

| Value | Description |
|-------|-------------|
| `PUBLIC` | Public — no confidentiality requirement |
| `INTERNAL` | Internal — restricted to the organization |
| `CONFIDENTIAL` | Confidential — limited distribution |
| `RESTRICTED` | Restricted — strict need-to-know |

### DataOrigin

Author-asserted origin of a data item's content: who can write it. Members are declared from most to least trusted;
THIRD_PARTY, ARBITRARY_PUBLIC and NOT_ASSESSED are untrusted.

| Value | Description |
|-------|-------------|
| `AUTHENTICATED_FIRST_PARTY` | Written only by the operator's own authenticated users or systems |
| `CURATED_INTERNAL` | Internal content that passed a review or curation step |
| `AGENT_RELAYED` | Produced or forwarded by another agent; at most this trusted |
| `MODEL_GENERATED` | Written by a model and later read as input; at most this trusted |
| `THIRD_PARTY` | Written by a known external party under an agreement |
| `ARBITRARY_PUBLIC` | Anyone can write it |
| `NOT_ASSESSED` | Answered as not established; treated as untrusted |

### SecrecyPeriod

How long a data item's content stays valuable to an attacker who records it. A platform protection fact: the values
and their titles are dt-core's SECRECY_PERIOD_FACT.

| Value | Description |
|-------|-------------|
| `not_secret` | Not secret (public) |
| `up_to_1y` | Up to 1 year |
| `up_to_5y` | Up to 5 years |
| `up_to_10y` | Up to 10 years |
| `up_to_25y` | Up to 25 years |
| `over_25y` | More than 25 years |

### IssueStatus

The lifecycle of an issue. An issue is born open.

| Value | Description |
|-------|-------------|
| `open` |  |
| `in_progress` |  |
| `on_hold` |  |
| `closed` |  |

### IssueCloseReason

Why an issue is closed. duplicate is set only by closing an issue as the duplicate of another.

| Value | Description |
|-------|-------------|
| `fixed` |  |
| `wont_do` |  |
| `duplicate` |  |

### IssueSeverity

How severe an issue is, as a person judged it. An issue may have none.

| Value | Description |
|-------|-------------|
| `critical` |  |
| `high` |  |
| `medium` |  |
| `low` |  |

### IssueLinkKind

What an issue can be linked to.

| Value | Description |
|-------|-------------|
| `exposure` |  |
| `risk` |  |
| `component` |  |
| `data_flow` |  |
| `boundary` |  |
| `data` |  |
| `control` |  |
| `countermeasure` |  |
| `analysis` |  |
| `model` |  |

### IssueLinkState

What a link points at now, worked out on every read.

| Value | Description |
|-------|-------------|
| `present` | The target exists. An exposure that was affirmed is present: affirming says the risk is real. |
| `superseded` | An exposure replaced by a user's own copy |
| `dispositioned` | An exposure someone disposed of; dispositionKind says how |
| `open` | A risk that is open |
| `closed` | A risk that is closed |
| `gone` | The target no longer exists, or it is an exposure whose element no longer exists. This does not mean fixed. |

### IssueEntryKind

What an entry of an issue's log records.

| Value | Description |
|-------|-------------|
| `note` | Written by hand, and the only kind that can be edited or deleted, by its author |
| `created` | The issue was made |
| `status` | The status, the reason or the status note changed |
| `changed` | The severity, the owner or the due date changed |
| `edited` | The name, the description, the external link or the class's fields changed |
| `linked` | Links were added, by hand or from issues closed as duplicates of this one |
| `unlinked` | Links were removed |
| `duplicates` | Other issues were closed as duplicates of this one |

### FindingEvaluationKind

Whether a finding comes from an element's own policy or from a data class's held-data rules

| Value | Description |
|-------|-------------|
| `element` |  |
| `held` |  |

### ElementBindingKind

Discriminator for the desired binding kind on an element.

| Value | Description |
|-------|-------------|
| `CLASS` |  |
| `REPRESENTED_MODEL` |  |
| `NONE` |  |

### ElementBindingErrorCode

Structured error codes returned from changeElementBinding. Null on
success. UI branches on the code; `errorMessage` carries a sanitised
human-readable string suitable for snackbar display.

| Value | Description |
|-------|-------------|
| `VALIDATION_ERROR` |  |
| `ELEMENT_NOT_FOUND` |  |
| `CLASS_NOT_FOUND` |  |
| `MODEL_NOT_FOUND` |  |
| `ORPHAN_CLASS_REFUSED` |  |
| `REPRESENTED_MODEL_NOT_ALLOWED` |  |
| `MODULE_ERROR` |  |
| `DATABASE_ERROR` |  |

## Interfaces

### Element

Base interface implemented by all graph-stored entities.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Display name |
| `description` | `String` | Free-text description |

## Core types

### Folder

Organizational folder for grouping models and controls.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Folder name |
| `description` | `String` | Free-text description |
| `parentFolder` | `[Folder!]!` | Parent folder (if nested) (← `FOLDER_CONTAINS`) |
| `childrenFolders` | `[Folder!]!` | Child folders (→ `FOLDER_CONTAINS`) |
| `models` | `[Model!]!` | Models in this folder (→ `FOLDER_CONTAINS`) |
| `controls` | `[Control!]!` | Controls in this folder (→ `FOLDER_CONTAINS`) |

### Model

A threat model containing components, data flows, boundaries, and analysis results. Deleted only by deleteModel, which
removes everything the model owns with it; no generated mutation deletes a model.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Model name |
| `description` | `String` | Free-text description |
| `defaultBoundary` | `[SecurityBoundary!]!` | Top-level security boundaries in this model (→ `CONTAINS`) |
| `modules` | `[Module!]!` | Modules previously attached to this model. UI-deprecated as of 2026-05 —
the class picker uses the global module catalogue via listClasses / matchClasses.
Reserved for potential future governance use cases (catalogue scoping policy).
Do not reintroduce a UI for this relationship without revisiting the
class-picker design. (→ `HAS_MODULE`) |
| `controls` | `[Control!]!` | Controls applied to this model (← `SUPPORTS`) |
| `dataItems` | `[Data!]!` | Data elements defined in this model (→ `CONTAINS`) |
| `representedBy` | `[Element!]!` | Components that represent this model (for model-in-model composition). Correct on both engines in this build via a pinned patch of @neo4j/graphql 7.2.0; `representedByConnection` is preferred for filtering and performance. (← `REPRESENTS_MODEL`) |
| `analyses` | `[Analysis!]!` | Analyses run against this model (→ `ANALYZED_BY`) |
| `folder` | `[Folder!]!` | Folder containing this model (← `FOLDER_CONTAINS`) |
| `depth` | `ModelingDepth` | Modeling depth asserted by the author (architecture / design / implementation) |
| `modelingIntent` | `ModelingIntent` | Why this model is being built (drives the analysis-phase emphasis) |
| `complianceDrivers` | `[String!]` | Compliance frameworks driving this model (free-text, e.g. PCI-DSS, HIPAA) |
| `exclusions` | `[String!]` | Areas the author explicitly declared out of scope |
| `trustAssumptions` | `[String!]` | Trust assumptions the author is making about the environment |

### Component

A modeled entity in the system (process, database, external entity, etc.).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Component name |
| `description` | `String` | Free-text description |
| `type` | `ComponentType!` | Component type (process, store, external entity, etc.) |
| `parentBoundary` | `[SecurityBoundary!]!` | Security boundary this component belongs to (→ `BELONGS_TO`) |
| `flowsFrom` | `[DataFlow!]!` | Outgoing data flows from this component (→ `FLOWS`) |
| `flowsTo` | `[DataFlow!]!` | Incoming data flows to this component (← `FLOWS`) |
| `exposures` | `[Exposure!]!` | Security exposures identified on this component (→ `HAS_EXPOSURE`) |
| `controls` | `[Control!]!` | Controls applied to this component (← `SUPPORTS`) |
| `dataItems` | `[Data!]!` | Data elements handled by this component (→ `HANDLES`) |
| `componentClass` | `[ComponentClass!]!` | Class this component is an instance of (→ `IS_INSTANCE_OF`) |
| `representedModel` | `[Model!]!` | Model represented by this component (for model-in-model composition) (→ `REPRESENTS_MODEL`) |
| `analyses` | `[Analysis!]!` | Analyses run against this component (→ `ANALYZED_BY`) |
| `positionX` | `Float` | X position on the canvas |
| `positionY` | `Float` | Y position on the canvas |
| `dimensionsWidth` | `Float` | Width on the canvas |
| `dimensionsHeight` | `Float` | Height on the canvas |
| `crownJewel` | `Boolean` | Author flag marking this component a crown jewel (high-value asset). Null ⇒ false. |

### DataFlow

A directed data flow between two components.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Data flow name |
| `description` | `String` | Free-text description |
| `source` | `[Component!]!` | Source component of this data flow (← `FLOWS`) |
| `target` | `[Component!]!` | Target component of this data flow (→ `FLOWS`) |
| `sourceHandle` | `String` | Source handle identifier (for canvas rendering) |
| `targetHandle` | `String` | Target handle identifier (for canvas rendering) |
| `dataFlowTypes` | `[String!]` | Data flow protocol or transport types (e.g., HTTP, gRPC) |
| `analyses` | `[Analysis!]!` | Analyses run against this data flow (→ `ANALYZED_BY`) |
| `exposures` | `[Exposure!]!` | Security exposures identified on this data flow (→ `HAS_EXPOSURE`) |
| `controls` | `[Control!]!` | Controls applied to this data flow (← `SUPPORTS`) |
| `dataItems` | `[Data!]!` | Data elements carried by this data flow (→ `HANDLES`) |
| `dataFlowClass` | `[DataFlowClass!]!` | Class this data flow is an instance of (→ `IS_INSTANCE_OF`) |

### SecurityBoundary

A trust boundary separating zones of different trust levels (e.g., network boundary, DMZ).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Boundary name |
| `description` | `String` | Free-text description |
| `model` | `[Model!]!` | Model this boundary belongs to (← `CONTAINS`) |
| `trustLevel` | `TrustLevel` | Dormant/deprecated trust level — replaced by `zone`. |
| `zone` | `Zone` | Trust/exposure gradient. NULL = inherit from the nearest declaring ancestor. |
| `domains` | `[String!]` | Open-vocabulary business functions this boundary serves. |
| `planes` | `[String!]` | Operational roles present on this boundary, drawn from the `Plane` vocabulary. NULL/empty = undecided. |
| `components` | `[Component!]!` | Components inside this boundary (← `BELONGS_TO`) |
| `childBoundaries` | `[SecurityBoundary!]!` | Nested child boundaries (← `BELONGS_TO`) |
| `parentBoundary` | `[SecurityBoundary!]!` | Parent boundary (if nested) (→ `BELONGS_TO`) |
| `exposures` | `[Exposure!]!` | Security exposures identified on this boundary (→ `HAS_EXPOSURE`) |
| `controls` | `[Control!]!` | Controls applied to this boundary (← `SUPPORTS`) |
| `dataItems` | `[Data!]!` | Data elements handled within this boundary (→ `HANDLES`) |
| `securityBoundaryClass` | `[SecurityBoundaryClass!]!` | Class this boundary is an instance of (→ `IS_INSTANCE_OF`) |
| `representedModel` | `[Model!]!` | Model represented by this boundary (for model-in-model composition) (→ `REPRESENTS_MODEL`) |
| `analyses` | `[Analysis!]!` | Analyses run against this boundary (→ `ANALYZED_BY`) |
| `outboundConduits` | `[SecurityBoundary!]!` | Peers this boundary is declared/intended to reach (egress) — CONDUIT edges OUT. Edge direction = approved flow direction. Declared intent, not an enforced permission. (→ `CONDUIT`) |
| `inboundConduits` | `[SecurityBoundary!]!` | Peers declared/intended to be able to reach this boundary (ingress) — CONDUIT edges IN. Declared intent, not an enforced permission. (← `CONDUIT`) |
| `positionX` | `Float` | X position on the canvas |
| `positionY` | `Float` | Y position on the canvas |
| `dimensionsWidth` | `Float` | Width on the canvas |
| `dimensionsHeight` | `Float` | Height on the canvas |
| `dimensionsMinWidth` | `Float` | Minimum width on the canvas |
| `dimensionsMinHeight` | `Float` | Minimum height on the canvas |
| `allDescendantBoundaries` | `[SecurityBoundary!]!` | All nested boundaries at any depth (computed via Cypher traversal) |
| `allDescendantComponents` | `[Component!]!` | All components inside this boundary or any nested boundary (computed) |
| `allDescendantDataFlows` | `[DataFlow!]!` | All data flows touching components in this boundary or nested boundaries (computed) |

### ConduitProperties

Disposition metadata on a CONDUIT edge. Carries intent only — never asserts legality.

| Field | Type | Description |
|-------|------|-------------|
| `justification` | `String` | Optional free-text rationale, written by the modeler (e.g. 'payment service to Stripe, sanctioned'). |
| `controlRefs` | `[ID!]` | Optional reference(s) to the mediating control(s) that make it safe. Scalar id(s) this round. |

### TechniqueLinkProperties

Properties of an edge from an exposure or countermeasure to a MITRE node (EXPLOITED_BY, RESPONDS_WITH, COUNTERMEASURE_*).

| Field | Type | Description |
|-------|------|-------------|
| `justification` | `String` | Why the link holds, as written by the module policy or the author; null for a bare reference. |

### Data

A data element handled by components and data flows (e.g., PII, credentials, API keys).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Data element name |
| `description` | `String` | Free-text description |
| `model` | `[Model!]!` | Model this data element belongs to (← `CONTAINS`) |
| `dataClass` | `[DataClass!]!` | Class this data element is an instance of (→ `IS_INSTANCE_OF`) |
| `component` | `[Component!]!` | Components that handle this data (← `HANDLES`) |
| `dataFlow` | `[DataFlow!]!` | Data flows that carry this data (← `HANDLES`) |
| `securityBoundary` | `[SecurityBoundary!]!` | Boundaries that contain this data (← `HANDLES`) |
| `elements` | `[Element!]!` | All elements that handle this data. Correct on both engines in this build via a pinned patch of @neo4j/graphql 7.2.0; the typed fields and `elementsConnection` are preferred for filtering and performance. (← `HANDLES`) |
| `exposures` | `[Exposure!]!` | Security exposures related to this data (→ `HAS_EXPOSURE`) |
| `controls` | `[Control!]!` | Controls applied to this data element. Connect and disconnect only: a nested create or delete here would mint or remove library Controls. (← `SUPPORTS`) |
| `analyses` | `[Analysis!]!` | Analyses involving this data (→ `ANALYZED_BY`) |
| `sensitivity` | `SensitivityLevel` | Author-asserted sensitivity classification of this data. Null ⇒ unclassified. |
| `regulatoryFlags` | `[String!]` | Regulatory scopes this data falls under (free-text, e.g. "PCI cardholder", "PHI"). Null ⇒ []. |
| `origin` | `DataOrigin` | Author-asserted origin of this data's content: who can write it. Null ⇒ unclassified. |
| `isCredential` | `Boolean` | Author-asserted: this data is a credential (password, token, key, secret, certificate). Null ⇒ unknown. |
| `secrecyPeriod` | `SecrecyPeriod` | How long this data's content stays valuable to an attacker who records it, as a period. Null ⇒ not recorded. Exclusive with secretUntil. Written only through setDataProtectionFacts. |
| `secretUntil` | `Int` | For a single document: the last year it must stay secret, 2000 to 2100. Null ⇒ not recorded. Exclusive with secrecyPeriod. Written only through setDataProtectionFacts. |

### Control

A security control applied to one or more elements (e.g., encryption, authentication, firewall rule).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Control name |
| `description` | `String` | Free-text description |
| `type` | `String` | Control type (e.g., technical, procedural, administrative) |
| `category` | `String` | Control category |
| `controlClasses` | `[ControlClass!]!` | Class this control is an instance of (→ `IS_INSTANCE_OF`) |
| `elements` | `[Element!]!` | Elements this control is applied to (polymorphic). Correct on both engines in this build via a pinned patch of @neo4j/graphql 7.2.0; the typed fields and `elementsConnection` are preferred for filtering and performance. (→ `SUPPORTS`) |
| `supportedComponents` | `[Component!]!` | Components this control is applied to (→ `SUPPORTS`) |
| `supportedBoundaries` | `[SecurityBoundary!]!` | Security boundaries this control is applied to (→ `SUPPORTS`) |
| `supportedDataFlows` | `[DataFlow!]!` | Data flows this control is applied to (→ `SUPPORTS`) |
| `supportedData` | `[Data!]!` | Data elements this control is applied to. Connect and disconnect only: a nested create would mint a Data element no model contains, and a nested delete would remove a model's Data element. (→ `SUPPORTS`) |
| `countermeasures` | `[Countermeasure!]!` | Countermeasures provided by this control (→ `HAS_COUNTERMEASURE`) |
| `folder` | `[Folder!]!` | Folder containing this control (← `FOLDER_CONTAINS`) |
| `analyses` | `[Analysis!]!` | Analyses involving this control (→ `ANALYZED_BY`) |

### Module

An executable module that provides component classes, analysis logic, controls, and other domain-specific functionality. Written by the platform's install; a client may update its configuration attributes only.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Module name. Read-only. |
| `version` | `String!` | Module version, as the last install recorded it. Read-only. |
| `description` | `String` | Free-text description. Read-only. |
| `model` | `[Model!]!` | Models this module is loaded in (← `HAS_MODULE`) |
| `componentClasses` | `[ComponentClass!]!` | Component classes provided by this module (→ `HAS_CLASS`) |
| `orphanedComponentClasses` | `[ComponentClass!]!` | Component classes retired by this module (still attached to existing instances) (→ `HAS_ORPHANED_CLASS`) |
| `dataFlowClasses` | `[DataFlowClass!]!` | Data flow classes provided by this module (→ `HAS_CLASS`) |
| `orphanedDataFlowClasses` | `[DataFlowClass!]!` | Data flow classes retired by this module (→ `HAS_ORPHANED_CLASS`) |
| `securityBoundaryClasses` | `[SecurityBoundaryClass!]!` | Security boundary classes provided by this module (→ `HAS_CLASS`) |
| `orphanedSecurityBoundaryClasses` | `[SecurityBoundaryClass!]!` | Security boundary classes retired by this module (→ `HAS_ORPHANED_CLASS`) |
| `controlClasses` | `[ControlClass!]!` | Control classes provided by this module (→ `HAS_CLASS`) |
| `orphanedControlClasses` | `[ControlClass!]!` | Control classes retired by this module (→ `HAS_ORPHANED_CLASS`) |
| `dataClasses` | `[DataClass!]!` | Data classes provided by this module (→ `HAS_CLASS`) |
| `orphanedDataClasses` | `[DataClass!]!` | Data classes retired by this module (→ `HAS_ORPHANED_CLASS`) |
| `analysisClasses` | `[AnalysisClass!]!` | Analysis classes provided by this module (→ `HAS_CLASS`) |
| `orphanedAnalysisClasses` | `[AnalysisClass!]!` | Analysis classes retired by this module (still attached to existing analyses) (→ `HAS_ORPHANED_CLASS`) |
| `issueClasses` | `[IssueClass!]!` | Issue classes provided by this module (→ `HAS_CLASS`) |
| `orphanedIssueClasses` | `[IssueClass!]!` | Issue classes retired by this module (still attached to existing issues) (→ `HAS_ORPHANED_CLASS`) |
| `template` | `String` | Module configuration template (resolved at runtime) (custom resolver) |
| `attributes` | `String` | Module configuration attributes (JSON string) |
| `path` | `String` | File system path to the module. Read-only. |
| `idRebindPolicy` | `String` | Effective ID rebind policy from the module's metadata at last install ('audit' | 'strict' | 'silent'). |
| `lastInstallStatus` | `String` | Status of the most recent install attempt: 'authoritative' | 'partial' | 'unavailable' | 'error'. Null if the module has never been installed. |
| `lastAttemptedInstall` | `DateTime` | ISO timestamp of the most recent install attempt (success or failure). Null if never installed. |
| `lastAuthoritativeInstall` | `DateTime` | ISO timestamp of the most recent install that completed without partial/unavailable/error markers. Null if never had a clean install. |
| `lastInstallClassIds` | `String` | JSON snapshot of `[{classKind, className, declaredId}, ...]` written at the last install attempt. Internal — used to resolve `rebindConflicts.moduleDeclaredId` after a strict-mode block. Self-healing: every install overwrites the snapshot; null until the module's first install. |
| `rebindConflicts` | `[RebindConflictDetail!]!` | Per-class strict-mode rebind conflicts from the most recent install. Resolver joins `lastInstallClassIds` against the current DB ids; rows where they differ are surfaced as conflicts. Empty list if the module has never been installed (no snapshot) or every declared id matches the DB. (custom resolver) |
| `constraintsHealthy` | `Boolean!` | True if all schema constraints required by the class-identity safety net were created at startup; false if any label was skipped due to dirty data. Reflects the bootstrap result from EnsureConstraintsService — same value for every Module today (the safety net is a global property of the deployment, exposed per-Module for surfaceability in any modules-list view). (custom resolver) |

### Exposure

A security exposure (vulnerability or weakness) identified on a model element.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Exposure name |
| `description` | `String` | Free-text description |
| `type` | `String` | Exposure type |
| `category` | `String` | Exposure category |
| `score` | `Float` | Risk score |
| `references` | `String` | External references (URLs, CVE IDs) |
| `mitigationSuggestions` | `[String!]` | Suggested mitigations |
| `detectionMethods` | `[String!]` | Detection methods |
| `tags` | `[String!]` | Tags for filtering and grouping |
| `techniques` | `[String!]` | MITRE ATT&CK technique IDs |
| `attackVector` | `AttackVector` | CVSS-aligned attack vector classification |
| `createdBy` | `String` | Authorship kind. 'SYSTEM' = module-instantiated via class binding. 'USER' = hand-authored. Null on legacy data is treated as SYSTEM by the cleanup paths. Server-enforced via @populatedBy on the auto-generated CREATE mutations — the callback overrides any client-supplied value with 'USER'. The SYSTEM write path goes via Cypher (SetInstantiationAttributesService) and bypasses this directive. |
| `authoredBy` | `String` | Creator reference, populated server-side at CREATE time. For USER findings: the authenticated user identifier (JWT sub claim) from context, set by the @populatedBy callback. For SYSTEM findings: an optional module-provided attribution string (feed name, advisory id, researcher name) that the module includes in its return; the module value flows through the resolver's sanitised \$attrs allowlist. Client-supplied values on auto-generated CREATE mutations are overridden by the @populatedBy callback. |
| `dispositionKind` | `DispositionKind` | Disposition kind. Null = active (no disposition). When non-null, the user has authored a structured argument that this finding should be treated differently from the default 'actionable' interpretation. Set via the disposeExposure / Supersede flows; cleared via clearDisposition. The @neo4j/graphql auto-generated update input shape exposes this field as writeable for legitimate operator workflows (direct-GraphQL is a power-user surface); the structured mutations are the preferred path and the only one the UI exercises. AFFIRMED is the one kind that keeps the finding live (reviewed and confirmed a real risk) rather than muting it. |
| `dispositionReason` | `String` | Free-text justification authored by the user. Mandatory (non-empty after trim) when dispositionKind is non-null. Captured at dispose time and on every modification / re-affirm. For SUPERSEDED dispositions populated via the frontend Supersede flow, defaults to "Superseded by user-authored exposure '<name>'" — user-editable after. The single-quote wrapping around the clone's name is load-bearing for the USER-copy-delete companion staleness flip. |
| `dispositionedBy` | `String` | User id (JWT sub claim) of the user who authored the current disposition. Stamped by the disposeExposure resolver from context.user.sub. Null when dispositionKind is null. Updated on every dispose call (including re-affirm — the backend treats them identically). Server-stamped via the structured mutation only — the @settable(onCreate/onUpdate: false) directives prevent direct-GraphQL spoofing of this forensic-provenance field, matching the posture of createdBy / authoredBy above. |
| `dispositionedAt` | `DateTime` | ISO-8601 timestamp when the current disposition was authored or last modified / re-affirmed. Stamped by the resolver. Null when dispositionKind is null. Updated on every dispose call. Server-stamped only — @settable directives prevent backdating via direct-GraphQL. |
| `dispositionStale` | `Boolean` | True when an instantiation attribute value has changed since the disposition was last authored or re-affirmed. Flipped by SetInstantiationAttributesService inside the same transaction that writes the attribute change, and by the USER-copy-delete companion stale-flip (via the generated update mutation). Cleared by a subsequent disposeExposure call (re-affirm). Meaningful only when dispositionKind is non-null; null / false otherwise. After clearDisposition the field is null alongside the other four; null and false are semantically equivalent across all consumers. Intentionally settable via the generated update mutation so the companion flip can write it — the GUI approval dialogs are the guard on the direct-GraphQL power-user surface (a self-affecting review flag does not warrant a backend lock; cf dispositionedBy / dispositionedAt which stay @settable-locked). |
| `unresolvedReferences` | `[String!]` | Technique references the class declares for this exposure that could not be linked: the id is not in the loaded MITRE data, or the reference is not an allowed target for its field (written `Label.key=value`). Set by the instantiation writer on every save of a class-derived exposure and cleared when every reference links. Read-only. |
| `questionKey` | `String` | The key of the question (a class attribute or a link field, as the class or module declares it) whose answer caused this finding, from its rule; null when the rule names none. An editor opens that field. Read-only. |
| `heldData` | `Boolean` | True for a finding about data a holder holds: written by the platform's held-data evaluation, attached to the holder, and bound to the data class. Null ⇒ false. Read-only. |
| `aboutData` | `[Data!]!` | The data items this held-data finding is about, those of them that still exist, in no set order (AFFECTS_DATA); empty for any other finding. Written by the platform's held-data evaluation. Read-only: no input writes it. (→ `AFFECTS_DATA`) |
| `ofClassId` | `ID` | The id of the class this finding comes from (IS_EXPOSURE_OF); null for a finding authored by hand. Readers group findings by it. (computed) |
| `component` | `[Component!]!` | Components affected by this exposure (← `HAS_EXPOSURE`) |
| `securityBoundary` | `[SecurityBoundary!]!` | Boundaries affected by this exposure (← `HAS_EXPOSURE`) |
| `dataFlow` | `[DataFlow!]!` | Data flows affected by this exposure (← `HAS_EXPOSURE`) |
| `data` | `[Data!]!` | Data elements affected by this exposure (← `HAS_EXPOSURE`) |
| `element` | `[Element!]!` | All elements affected by this exposure. Correct on both engines in this build via a pinned patch of @neo4j/graphql 7.2.0; the typed fields and `elementConnection` are preferred for filtering and performance. (← `HAS_EXPOSURE`) |
| `exploitedBy` | `[MitreAttackTechnique!]!` | ATT&CK techniques that exploit this exposure (→ `EXPLOITED_BY`) |
| `exploitedByAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques that exploit this exposure (EXPLOITED_BY) (→ `EXPLOITED_BY`) |

### AtlasCrosswalkProperties

Properties of an ATLAS_TECHNIQUE_REFERENCES crosswalk edge.

| Field | Type | Description |
|-------|------|-------------|
| `cited_attack_id` | `String` | The ATT&CK ID the ATLAS object cites; differs from the edge's target only where ATT&CK revoked the cited technique. |

### Countermeasure

A defensive countermeasure linked to MITRE ATT&CK mitigations and D3FEND techniques.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Countermeasure name |
| `description` | `String` | Free-text description |
| `type` | `String` | Countermeasure type |
| `category` | `String` | Countermeasure category |
| `score` | `Float` | Effectiveness score |
| `references` | `String` | External references |
| `addressedExposures` | `[String!]` | Exposure names this countermeasure addresses |
| `tags` | `[String!]` | Tags for filtering and grouping |
| `createdBy` | `String` | Authorship kind. 'SYSTEM' = module-instantiated via class binding. 'USER' = hand-authored. Server-enforced via @populatedBy on the auto-generated CREATE mutations — the callback overrides client input. See the matching field on Exposure for full rationale. |
| `authoredBy` | `String` | Creator reference, populated server-side at CREATE time. See the matching field on Exposure for full rationale. Client-supplied values on auto-generated CREATE mutations are overridden by the @populatedBy callback. |
| `dispositionKind` | `DispositionKind` | Disposition kind. Null = active (no disposition). When non-null, the user has authored a structured argument that this finding should be treated differently from the default 'actionable' interpretation. Set via the disposeCountermeasure / Supersede flows; cleared via clearCountermeasureDisposition. The @neo4j/graphql auto-generated update input shape exposes this field as writeable for legitimate operator workflows (direct-GraphQL is a power-user surface); the structured mutations are the preferred path and the only one the UI exercises. AFFIRMED is the one kind that keeps the finding live (reviewed and confirmed in place) rather than muting it. |
| `dispositionReason` | `String` | Free-text justification authored by the user. Mandatory (non-empty after trim) when dispositionKind is non-null. Captured at dispose time and on every modification / re-affirm. For SUPERSEDED dispositions populated via the frontend Supersede flow, defaults to "Superseded by user-authored countermeasure '<name>'" — user-editable after. The single-quote wrapping around the clone's name is load-bearing for the USER-copy-delete companion staleness flip. |
| `dispositionedBy` | `String` | User id (JWT sub claim) of the user who authored the current disposition. Stamped by the disposeCountermeasure resolver from context.user.sub. Null when dispositionKind is null. Updated on every dispose call (including re-affirm — the backend treats them identically). Server-stamped via the structured mutation only — the @settable(onCreate/onUpdate: false) directives prevent direct-GraphQL spoofing of this forensic-provenance field, matching the posture of createdBy / authoredBy above. |
| `dispositionedAt` | `DateTime` | ISO-8601 timestamp when the current disposition was authored or last modified / re-affirmed. Stamped by the resolver. Null when dispositionKind is null. Updated on every dispose call. Server-stamped only — @settable directives prevent backdating via direct-GraphQL. |
| `dispositionStale` | `Boolean` | True when an instantiation attribute value has changed since the disposition was last authored or re-affirmed. Flipped by SetInstantiationAttributesService inside the same transaction that writes the attribute change, and by the USER-copy-delete companion stale-flip (via the generated update mutation). Cleared by a subsequent disposeCountermeasure call (re-affirm). Meaningful only when dispositionKind is non-null; null / false otherwise. After clearCountermeasureDisposition the field is null alongside the other four; null and false are semantically equivalent across all consumers. Intentionally settable via the generated update mutation so the companion flip can write it — the GUI approval dialogs are the guard on the direct-GraphQL power-user surface (a self-affecting review flag does not warrant a backend lock; cf dispositionedBy / dispositionedAt which stay @settable-locked). |
| `unresolvedReferences` | `[String!]` | References the class declares for this countermeasure (mitigations, D3FEND techniques, countered techniques) that could not be linked: the id is not in the loaded MITRE data, or the reference is not an allowed target for its field (written `Label.key=value`). Set by the instantiation writer on every save of a class-derived countermeasure and cleared when every reference links. An unresolved regulatory requirement is not recorded here. Read-only. |
| `mitigations` | `[MitreAttackMitigation!]!` | ATT&CK mitigations implemented by this countermeasure (→ `RESPONDS_WITH`) |
| `defendedTechniques` | `[MitreDefendTechnique!]!` | D3FEND techniques implemented by this countermeasure (→ `RESPONDS_WITH`) |
| `mitigates` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure mitigates (COUNTERMEASURE_MITIGATES). Distinct from `mitigations` — those are the ATT&CK Mitigation nodes this countermeasure implements, via RESPONDS_WITH; these are the ATT&CK Techniques it counters. (→ `COUNTERMEASURE_MITIGATES`) |
| `protectsAgainst` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure hardens against (COUNTERMEASURE_PROTECTS_AGAINST) (→ `COUNTERMEASURE_PROTECTS_AGAINST`) |
| `detects` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure detects (COUNTERMEASURE_DETECTS) (→ `COUNTERMEASURE_DETECTS`) |
| `isolates` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure isolates (COUNTERMEASURE_ISOLATES) (→ `COUNTERMEASURE_ISOLATES`) |
| `deceives` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure deceives the adversary about (COUNTERMEASURE_DECEIVES) (→ `COUNTERMEASURE_DECEIVES`) |
| `evicts` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure evicts the adversary from (COUNTERMEASURE_EVICTS) (→ `COUNTERMEASURE_EVICTS`) |
| `restores` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure restores from (COUNTERMEASURE_RESTORES) (→ `COUNTERMEASURE_RESTORES`) |
| `respondsTo` | `[MitreAttackTechnique!]!` | ATT&CK techniques this countermeasure responds to (COUNTERMEASURE_RESPONDS_TO) (→ `COUNTERMEASURE_RESPONDS_TO`) |
| `mitigationsAtlas` | `[MitreAtlasMitigation!]!` | ATLAS mitigations implemented by this countermeasure (RESPONDS_WITH) (→ `RESPONDS_WITH`) |
| `mitigatesAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure mitigates (COUNTERMEASURE_MITIGATES) (→ `COUNTERMEASURE_MITIGATES`) |
| `protectsAgainstAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure hardens against (COUNTERMEASURE_PROTECTS_AGAINST) (→ `COUNTERMEASURE_PROTECTS_AGAINST`) |
| `detectsAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure detects (COUNTERMEASURE_DETECTS) (→ `COUNTERMEASURE_DETECTS`) |
| `isolatesAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure isolates (COUNTERMEASURE_ISOLATES) (→ `COUNTERMEASURE_ISOLATES`) |
| `deceivesAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure deceives the adversary about (COUNTERMEASURE_DECEIVES) (→ `COUNTERMEASURE_DECEIVES`) |
| `evictsAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure evicts the adversary from (COUNTERMEASURE_EVICTS) (→ `COUNTERMEASURE_EVICTS`) |
| `restoresAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure restores from (COUNTERMEASURE_RESTORES) (→ `COUNTERMEASURE_RESTORES`) |
| `respondsToAtlas` | `[MitreAtlasTechnique!]!` | ATLAS techniques this countermeasure responds to (COUNTERMEASURE_RESPONDS_TO) (→ `COUNTERMEASURE_RESPONDS_TO`) |
| `control` | `[Control!]!` | Control that provides this countermeasure (← `HAS_COUNTERMEASURE`) |
| `controlClass` | `[ControlClass!]!` | Control class this countermeasure belongs to (→ `IS_COUNTERMEASURE_OF`) |

### Analysis

An analysis instance run against model elements.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Analysis name |
| `description` | `String` | Free-text description |
| `type` | `String` | Analysis type |
| `category` | `String` | Analysis category |
| `createdAt` | `DateTime` | ISO-8601 timestamp of creation, stamped once by createAnalysisIdempotent. Null for an analysis created through the generated createAnalyses mutation, which does not stamp it, including every analysis created before createAnalysisIdempotent existed. Server-stamped; not settable through the create or update inputs. |
| `analysisClass` | `[AnalysisClass!]!` | Class this analysis is an instance of (→ `IS_INSTANCE_OF`) |
| `status` | `AnalysisStatus` | Current execution status (resolved at runtime). Its createdAt falls back to the analysis's own createdAt when the module reports none, and is empty when neither has one. (custom resolver) |
| `valueKeys` | `[String!]!` | Available value keys for retrieving analysis results (resolved at runtime) (custom resolver) |
| `model` | `[Model!]!` | Model being analyzed (← `ANALYZED_BY`) |
| `component` | `[Component!]!` | Components being analyzed (← `ANALYZED_BY`) |
| `dataFlow` | `[DataFlow!]!` | Data flows being analyzed (← `ANALYZED_BY`) |
| `securityBoundary` | `[SecurityBoundary!]!` | Security boundaries being analyzed (← `ANALYZED_BY`) |
| `control` | `[Control!]!` | Controls being analyzed (← `ANALYZED_BY`) |
| `data` | `[Data!]!` | Data elements being analyzed (← `ANALYZED_BY`) |
| `element` | `[Element!]!` | All elements being analyzed. Correct on both engines in this build via a pinned patch of @neo4j/graphql 7.2.0; the typed fields and `elementConnection` are preferred for filtering and performance. (← `ANALYZED_BY`) |
| `analysisStatus` | `String` | Analysis lifecycle status (active, complete, archived) |
| `scope_description` | `String` | Free-text scope description |
| `scope_elements` | `[String!]` | Element IDs defining the analysis scope (soft marker, not enforced) |
| `risk_mode` | `String` | Risk assessment mode (simple or graph_informed) |
| `notes` | `[String!]` | Analysis-level notes |

### IssueRef

A named thing an issue refers to. The id is null when the thing no longer exists and only its name is remembered.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID` |  |
| `name` | `String!` |  |

### IssueLink

What an issue is linked to, with the state of it now.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` |  |
| `kind` | `IssueLinkKind!` |  |
| `targetId` | `ID!` |  |
| `name` | `String!` | The target's current name; the name it had when linked, once it is gone |
| `parentKind` | `IssueLinkKind` | What the target hung off when it was linked: the element of an exposure, the control of a countermeasure, the owner of an analysis |
| `parentId` | `ID` |  |
| `parentName` | `String` |  |
| `modelIds` | `[ID!]!` | The models the target belonged to when it was linked, those deleted since left out |
| `linkedBy` | `String!` |  |
| `linkedAt` | `String!` | ISO 8601, UTC |
| `state` | `IssueLinkState!` |  |
| `dispositionKind` | `DispositionKind` | The disposition of a linked exposure that still exists, AFFIRMED included |
| `dispositionedBy` | `String` |  |
| `dispositionedAt` | `String` |  |
| `needsReview` | `Boolean!` | Whether the exposure's disposition is outdated: what it was decided on has changed since |
| `treatment` | `String` | The treatment of a linked risk that still exists |

### IssueRecord

An issue with everything it is linked to. Read and written only through the issue* fields of Query and Mutation.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` |  |
| `name` | `String!` |  |
| `description` | `String` |  |
| `severity` | `IssueSeverity` | Null when no one set one |
| `status` | `IssueStatus!` |  |
| `closeReason` | `IssueCloseReason` | Set only while the issue is closed |
| `statusNote` | `String` | The reason given with the current status |
| `closedBy` | `String` | Who closed the issue for the current reason, and when; null while it is not closed. Changing only the note keeps them. |
| `closedAt` | `String` |  |
| `owner` | `String` |  |
| `dueDate` | `String` | YYYY-MM-DD |
| `externalUrl` | `String` | An absolute http or https URL, in normalized form |
| `attributes` | `JSON` | The values of the class's own fields, a flat JSON object; null when there are none |
| `issueClass` | `IssueRef!` | The class of the issue; its id is null when the class no longer exists |
| `models` | `[IssueRef!]!` | The models the issue belongs to: every model a link of it points into |
| `links` | `[IssueLink!]!` |  |
| `noteCount` | `Int!` | How many notes the log holds |
| `duplicateOf` | `IssueRef` | The issue this one was closed as a duplicate of; its id is null when that issue no longer exists |
| `rev` | `Int!` | The revision to pass to issueUpdate and issueSetStatus |
| `createdBy` | `String!` |  |
| `createdAt` | `String!` |  |
| `updatedBy` | `String!` |  |
| `updatedAt` | `String!` |  |

### IssueEntry

An entry of an issue's log. Which fields are set depends on the kind.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` |  |
| `kind` | `IssueEntryKind!` |  |
| `text` | `String` | note: the note. status: the reason given with the status |
| `by` | `String!` |  |
| `at` | `String!` | ISO 8601, UTC |
| `editedAt` | `String` | When a note was last edited; null when it never was |
| `field` | `String` | changed: the field that changed. status: the reason the issue was closed for |
| `from` | `String` | changed: the value before. status: the status before |
| `to` | `String` | changed: the value after. status: the status after |
| `items` | `[String!]!` | edited: the names of the fields. linked, unlinked, duplicates: the names of the targets or issues. status: the name of the issue this one was closed as a duplicate of |

### IssueList

The answer of issueList.

| Field | Type | Description |
|-------|------|-------------|
| `issues` | `[IssueRecord!]!` |  |
| `truncated` | `Boolean!` | Whether issues were left out: there were more than limit, or the links of all of them came to more than 50,000 |
| `limit` | `Int!` |  |

### IssueDetail

The answer of issueDetail.

| Field | Type | Description |
|-------|------|-------------|
| `issue` | `IssueRecord!` |  |
| `entries` | `[IssueEntry!]!` | The newest 1000 entries of the log, newest first |
| `entriesTruncated` | `Boolean!` | Whether the log holds more entries |
| `duplicates` | `[IssueRef!]!` | The issues closed as duplicates of this one |

### IssueLinkTarget

What a link to a target would record.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` |  |
| `kind` | `IssueLinkKind!` |  |
| `name` | `String!` |  |
| `parentKind` | `IssueLinkKind` |  |
| `parentId` | `ID` |  |
| `parentName` | `String` |  |
| `score` | `Float` | An exposure's score; null when it has none, and for every other kind |
| `models` | `[IssueRef!]!` | The models the target belongs to; none for a control, a countermeasure or an analysis of either |

### IssueModelDeleteCount

The issues that deleting a model would delete with it.

| Field | Type | Description |
|-------|------|-------------|
| `total` | `Int!` |  |
| `unfinished` | `Int!` | Those that are not closed |

### ReportDetails

What a report needs to know about an analysis that the analysis does not hold itself. Stored with the analysis's
bindings to elements, and read and written only through reportDetails, setReportDetails and suggestReportDetails.

| Field | Type | Description |
|-------|------|-------------|
| `client` | `String` | The client the report is prepared for |
| `author` | `String` | Who wrote the report |
| `project` | `String` | The project or engagement the report belongs to |
| `customFields` | `[ReportDetailField!]` | Fields the user added, in the order given; null when there are none |
| `updated` | `String` | When the details were last set (ISO 8601, UTC) |

### ReportDetailField

A field the user added to an analysis's report details, printed in its own block on a report's cover

| Field | Type | Description |
|-------|------|-------------|
| `label` | `String!` | At most 40 characters, with at least one visible letter or digit |
| `value` | `String!` | At most 120 characters |

### LinkValue

The values on the link between a holder (a component or a boundary) and a data item, as one value per key. A link may
be more than one edge; where its edges disagree, the weakest recorded value is shown and the key is listed in conflicts.
Read and written only through linkValues and setLinkValues.

| Field | Type | Description |
|-------|------|-------------|
| `holderId` | `ID!` |  |
| `dataItemId` | `ID!` |  |
| `values` | `JSON!` | Contributed key to the value shown, keys of modules no longer loaded included |
| `recordedAt` | `JSON!` | Key to when the shown value was recorded on this platform (ISO 8601), where that is known |
| `conflicts` | `JSON!` | Key to { recorded: the distinct values recorded, shown first; missingOnSome }, for every key whose edges disagree |
| `edgeCount` | `Int!` | How many edges the link has |

### LinkValueRefusal

One problem with a setLinkValues request. Nothing is written when there is any.

| Field | Type | Description |
|-------|------|-------------|
| `index` | `Int!` | The link's place in the request, or -1 for the request as a whole |
| `code` | `String!` | TOO_MANY, INVALID_INPUT, DUPLICATE_PAIR, BAD_KEY, UNREGISTERED_KEY, INVALID_VALUE, NOT_IN_MODEL, NO_LINK, NOT_A_HOLDER or INCONSISTENT_VALUE |
| `keys` | `[String!]!` | The keys concerned, with control and invisible characters replaced; never a value |

### SetLinkValuesResult

| Field | Type | Description |
|-------|------|-------------|
| `success` | `Boolean!` |  |
| `written` | `Int!` | How many links were written |
| `refusals` | `[LinkValueRefusal!]!` |  |
| `errorCode` | `String` | Set when the request failed without refusals: INVALID_INPUT or WRITE_MISMATCH |
| `errorMessage` | `String` |  |

### ProtectionFactsResult

The answer of setDataProtectionFacts. Nothing is written when success is false.

| Field | Type | Description |
|-------|------|-------------|
| `success` | `Boolean!` |  |
| `errorCode` | `String` | INCONSISTENT_VALUE, OUT_OF_RANGE, NOT_FOUND or INVALID_INPUT |
| `errorMessage` | `String` |  |

### ReconcileResult

What a reconcile of a model's held-data findings did.

| Field | Type | Description |
|-------|------|-------------|
| `pairsEvaluated` | `Int!` | Holdings evaluated: every holding of each data class evaluated, in the holders found out of date |
| `findingsWritten` | `Int!` | Held-data findings written |
| `findingsDeleted` | `Int!` | Held-data findings deleted because their items are no longer held |

### FindingEvaluationInput

One input a finding's policy evaluated

| Field | Type | Description |
|-------|------|-------------|
| `dataItemId` | `ID` | The data item the input is about; null for an element finding |
| `input` | `JSON!` | The policy input, as the policy saw it |
| `stampedHash` | `String` | The input hash stamped when the finding was written; null where no stamp exists |

### FindingEvaluationContext

How a finding was evaluated: the class, its current policy hash and the inputs, for evidence

| Field | Type | Description |
|-------|------|-------------|
| `kind` | `FindingEvaluationKind!` |  |
| `classId` | `ID!` |  |
| `classPolicyHash` | `String` | The policy hash the graph records for the class now (not a stamp); null when none is recorded |
| `inputs` | `[FindingEvaluationInput!]!` |  |

### OrphanSweepLabelCount

One (label, count) row in an OrphanSweepReport — `count` is the number of nodes of `label` deleted (or, on a dry-run, that would be deleted).

| Field | Type | Description |
|-------|------|-------------|
| `label` | `String!` | Node label swept (e.g. 'Data', 'Exposure'). Loaded modules contribute their own label values at runtime — the platform treats them as opaque strings. |
| `count` | `Int!` | Orphan nodes of this label deleted (planned, if dryRun=true). |

### OrphanSweepReport

Result of sweepOrphans. Counts are 'planned' if dryRun=true, 'applied' otherwise. `byLabel` is the per-label breakdown aggregated across the core sweep and every module's orphan-sweep hook.

| Field | Type | Description |
|-------|------|-------------|
| `dryRun` | `Boolean!` | True if this was a dry-run (no writes performed). |
| `totalNodes` | `Int!` | Total orphan nodes deleted (or planned). |
| `totalRelationships` | `Int!` | Total relationships removed from the orphan nodes (or planned). |
| `byLabel` | `[OrphanSweepLabelCount!]!` | Per-label orphan breakdown. |

### IdentityMigrationReport

Result of runIdentityMigration. Counts are 'planned' if dryRun=true, 'applied' otherwise. `details` is the human-readable per-action log (one entry per dedup group + mutating action).

| Field | Type | Description |
|-------|------|-------------|
| `dryRun` | `Boolean!` | True if this was a dry-run (no writes performed). |
| `totalActions` | `Int!` | Sum of mutating actions performed (or planned, in dry-run). |
| `details` | `[String!]!` | Per-source breakdown — log-line strings. |

### RebindConflictDetail

Per-class strict-mode rebind conflict detail. Surfaces the diff between the module's declared id at last install and the DB-resident id, so an operator can pick the classes to update to the module's id in `ConflictResolutionDialog`.

| Field | Type | Description |
|-------|------|-------------|
| `className` | `String!` | Class name (stable identifier across rebinds). |
| `classKind` | `String!` | Class kind label ('ComponentClass' | 'AnalysisClass' | …). |
| `dbId` | `ID!` | Current id of the class in the DB. |
| `moduleDeclaredId` | `ID!` | Id the module declared at the last install attempt (resolved from `Module.lastInstallClassIds`). |

### TypeCount

Generic (parent-label, count) pair. Used by `*Class.incomingInstancesByType` to break down :IS_INSTANCE_OF edges by parent label, so `CascadeDeleteDialog` can warn when 'Analyses' (user work) are present.

| Field | Type | Description |
|-------|------|-------------|
| `type` | `String!` | Parent node label (e.g. 'Analysis', 'Component', 'Issue'). |
| `count` | `Int!` | Number of incoming :IS_INSTANCE_OF edges from nodes of this label. |

### ClassIdentityEvent

Discriminated event from the in-memory class-identity event log.
The `kind` field is the discriminant ('rebind' | 'rebind-conflict' |
'collision' | 'orphan' | 'revive' | 'rename'); per-kind fields are
nullable on the union shape and populated based on the discriminant
value.

| Field | Type | Description |
|-------|------|-------------|
| `kind` | `String!` | Discriminant: 'rebind' | 'rebind-conflict' | 'collision' | 'orphan' | 'revive' | 'rename' |
| `timestamp` | `String!` | ISO timestamp of event emission. |
| `moduleName` | `String` | Module name (null for collision events — see firstModuleName/secondModuleName). |
| `classKind` | `String` | Pluralized class-kind key from @dethernety/dt-module ('analysisClasses' | 'componentClasses' | ...). |
| `className` | `String` | Class name (the human-readable identifier). |
| `oldId` | `String` | Pre-rebind id (rebind events) or current DB id (rebind-conflict events). |
| `newId` | `String` | Post-rebind id (rebind events only). |
| `moduleDeclaredId` | `String` | Module-declared id (rebind-conflict events only). |
| `dbId` | `String` | Current DB id at time of conflict (rebind-conflict events only). |
| `policy` | `String` | Rebind policy applied: 'audit' | 'silent' | 'strict'. |
| `oldName` | `String` | Pre-rename class name (rename events only; className carries the new name). |
| `classId` | `String` | Class id (orphan / revive / rename events). |
| `reason` | `String` | Reason for orphaning ('absent-from-metadata' | 'legacy-id-superseded'). |
| `firstModuleName` | `String` | First module of a collision (the one that created the colliding id). |
| `secondModuleName` | `String` | Second module of a collision (the one whose install was rejected). |
| `collidingId` | `String` | The id that collided across modules. |

### ClassCandidate

A single candidate class match.

| Field | Type | Description |
|-------|------|-------------|
| `classId` | `ID!` | Class node ID |
| `className` | `String!` | Class name |
| `classDescription` | `String` | Class description (included when 'description' is in fields) |
| `classCategory` | `String` | Class category (included when 'category' is in fields) |
| `classType` | `String` | Class type (included when 'type' is in fields) |
| `moduleId` | `ID!` | ID of the module providing this class |
| `moduleName` | `String!` | Name of the module providing this class |
| `matchType` | `MatchType!` | How this match was determined |
| `confidence` | `ConfidenceLevel!` | Confidence level of the match |
| `similarityScore` | `Float` | Cosine similarity (-1.0–1.0, present for vector matches) |

### ElementMatch

Match results for a single element.

| Field | Type | Description |
|-------|------|-------------|
| `elementName` | `String!` | The element name from the input |
| `candidates` | `[ClassCandidate!]!` | Ordered list of candidate matches (best first) |

### MatchClassesResult

Top-level result for the matchClasses query.

| Field | Type | Description |
|-------|------|-------------|
| `matches` | `[ElementMatch!]!` | Match results per element, in input order |
| `unmatched` | `[String!]!` | Element names that nothing matched |
| `vectorAvailable` | `Boolean!` | Whether the vector tier could serve this request: the embedder is ready, the database runs vector search, and at least one class in scope has a vector of the active embedding model. False too when the embedder was too busy to embed the request's elements in time, and the name tiers answered instead. |

### ClassFacetEntry

One facet bucket for a string-valued dimension (categories, types).

| Field | Type | Description |
|-------|------|-------------|
| `value` | `String!` |  |
| `count` | `Int!` |  |

### ClassModuleFacetEntry

One facet bucket for the modules dimension — carries id (for filter input) and name (for display).

| Field | Type | Description |
|-------|------|-------------|
| `moduleId` | `ID!` |  |
| `moduleName` | `String!` |  |
| `count` | `Int!` |  |

### ClassFacetCounts

Server-aggregated facet counts over the filtered listClasses candidate set.

| Field | Type | Description |
|-------|------|-------------|
| `categories` | `[ClassFacetEntry!]!` |  |
| `modules` | `[ClassModuleFacetEntry!]!` |  |
| `types` | `[ClassFacetEntry!]!` |  |

### ListClassesResult

Top-level result for the listClasses query.

| Field | Type | Description |
|-------|------|-------------|
| `items` | `[ClassCandidate!]!` | Page of class candidates (reuses ClassCandidate shape; matchType is 'type_match', similarityScore is null) |
| `totalCount` | `Int!` | Total candidates across all pages, given the current filter |
| `facetCounts` | `ClassFacetCounts!` | Facet counts derived from the same filtered set as items |

### UnmitigatedExposure

An exposure that has MITRE mitigations but no control implements them.

| Field | Type | Description |
|-------|------|-------------|
| `elementId` | `ID!` |  |
| `elementName` | `String!` |  |
| `exposureId` | `ID!` |  |
| `exposureName` | `String!` |  |
| `attackTechniques` | `[MitreReference!]!` |  |
| `recommendedMitigations` | `[MitreReference!]!` |  |

### UnaddressableExposure

An exposure with no addressable path: none of its MITRE mitigations has
installed ControlClass coverage — or MITRE lists no mitigation for its
techniques at all (then mitreMitigations is empty).

| Field | Type | Description |
|-------|------|-------------|
| `elementId` | `ID!` |  |
| `elementName` | `String!` |  |
| `exposureId` | `ID!` |  |
| `exposureName` | `String!` |  |
| `attackTechniques` | `[MitreReference!]!` |  |
| `mitreMitigations` | `[MitreReference!]!` |  |

### RecommendedControl

A control or control class that addresses unmitigated techniques.

| Field | Type | Description |
|-------|------|-------------|
| `controlId` | `ID` |  |
| `controlName` | `String` |  |
| `controlClassId` | `ID!` |  |
| `controlClassName` | `String!` |  |
| `d3fendTechniques` | `[MitreReference!]!` |  |
| `addressesCount` | `Int!` |  |
| `elementsAffected` | `[ElementReference!]!` |  |

### ElementReference

A reference to a model element.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` |  |
| `name` | `String!` |  |

### CoverageSummary

Coverage summary for the gap analysis.

| Field | Type | Description |
|-------|------|-------------|
| `totalExposures` | `Int!` |  |
| `mitigated` | `Int!` |  |
| `unmitigated` | `Int!` |  |
| `unaddressable` | `Int!` |  |
| `configuredCoverage` | `Int!` | Count of exposures that have at least one ATT&CK technique and a control assigned (SUPPORTS) to their element, or to that element's direct parent boundary (one BELONGS_TO hop), where none of those controls has a countermeasure that responds with (RESPONDS_WITH) an ATT&CK mitigation defending against one of the exposure's techniques. Disjoint from mitigated, unmitigated, unaddressable and noMitreChain; the five sum to totalExposures. |
| `noMitreChain` | `Int!` | Exposures without ATT&CK technique links (not analyzable through MITRE chain) |
| `coveragePct` | `Float!` |  |

### ControlGapsResult

Result of the controlGaps query.

| Field | Type | Description |
|-------|------|-------------|
| `unmitigatedExposures` | `[UnmitigatedExposure!]!` |  |
| `unaddressableExposures` | `[UnaddressableExposure!]!` |  |
| `recommendedControls` | `[RecommendedControl!]!` |  |
| `coverageSummary` | `CoverageSummary!` |  |

### ControlClassFit

A control class's fit for a set of element types.

| Field | Type | Description |
|-------|------|-------------|
| `classId` | `ID!` | Class ID |
| `className` | `String!` | Class name |
| `moduleId` | `ID!` | Module ID this class belongs to |
| `moduleName` | `String!` | Module name |
| `compatible` | `Boolean!` | Whether this class's supportedTypes includes any of the queried element types, or the class sets none (then it applies to every type) |
| `countermeasureCount` | `Int!` | Number of countermeasures generated for this class (>0 means configured) |

### ControlCandidate

A control candidate with per-class fit details.

| Field | Type | Description |
|-------|------|-------------|
| `controlId` | `ID!` | Control ID |
| `controlName` | `String!` | Control name |
| `classes` | `[ControlClassFit!]!` | Per-class fit details |
| `totalCountermeasures` | `Int!` | Total countermeasures across all classes |
| `assignedElementIds` | `[ID!]!` | Element IDs this control already SUPPORTS |

### ReindexResult

Result of the reindexClassEmbeddings mutation.

| Field | Type | Description |
|-------|------|-------------|
| `reindexedCount` | `Int!` | Number of class nodes that were re-embedded |
| `moduleNames` | `[String!]!` | Names of modules whose classes were re-embedded |
| `alreadyRunning` | `Boolean!` | True when another reindex was already running: this call returned at once and re-embedded nothing |

### ControlAssignedModels

Set of Model IDs that reference a given Control via SUPPORTS edges.

Used by the control-library push pipeline to gate brownfield attribute edits
on shared Controls (shared = assigned to more than one model). See
CONTROL_LIBRARY.md §6 for the shared-ownership safety contract.

| Field | Type | Description |
|-------|------|-------------|
| `controlId` | `ID!` | Control UUID |
| `modelIds` | `[ID!]!` | Set of Model UUIDs reachable via SUPPORTS edges (deduplicated across branches) |

### ControlInstantiationAttribute

Per-(Control, ControlClass) instantiation attribute payload from the
IS_INSTANCE_OF edge. Backs the control-library pull and push-brownfield
refresh pipelines. See CONTROL_LIBRARY.md §7.

| Field | Type | Description |
|-------|------|-------------|
| `controlId` | `ID!` | Control UUID |
| `classId` | `ID` | ControlClass UUID — null if the Control has no IS_INSTANCE_OF edge to any ControlClass |
| `attributes` | `JSON` | Edge properties (the per-instance attribute payload). Null when classId is null. |

### LinkFieldContribution

Fields a module adds to the link between a holder and a data item, as the registry accepted them. The contribution
is the module's declaration: its label, scalar and enum properties, columns, short labels, gap holder types, the
weakest-first order of each enum, and its optional hints, conditions, templates and guide.

| Field | Type | Description |
|-------|------|-------------|
| `prefix` | `String!` | The contributing module's prefix: every key is dtx_<prefix>_<name> |
| `contribution` | `JSON!` | The contribution, as declared and checked |

### LinkItemField

A data item field the holding views show beside the link fields, from a module's holding fields.

| Field | Type | Description |
|-------|------|-------------|
| `key` | `String!` | The field's key, dtx_<prefix>_<name> |
| `schema` | `JSON!` | Its schema: an enumeration with titled values, or a number with both bounds |
| `label` | `String!` | The category label of the contribution that declares it |

### LinkItemValues

A classified data item's holding fields.

| Field | Type | Description |
|-------|------|-------------|
| `dataItemId` | `ID!` |  |
| `classId` | `ID!` | The class the item is bound to |
| `values` | `JSON!` | The declared fields' values the item holds; a field with no value is absent |
| `writable` | `Boolean!` | False for an item bound to two classes, or to a class no loaded module holds: shown, not edited |

### LinkItemFieldValues

The holding views' item fields, and each classified item's values of them.

| Field | Type | Description |
|-------|------|-------------|
| `fields` | `[LinkItemField!]!` |  |
| `items` | `[LinkItemValues!]!` |  |

### FrontendModuleManifest

A module frontend the UI can load.

| Field | Type | Description |
|-------|------|-------------|
| `name` | `String!` | Module name |
| `version` | `String` | Module version |
| `available` | `Boolean!` | False while the module is unhealthy; its bundle then answers 503 |
| `hash` | `String!` | sha256 of the bundle, lowercase hex |
| `size` | `Int!` | Bundle size in bytes, uncompressed |
| `url` | `String!` | The bundle's path on this server: /module-bundles/<name>/<hash>/bundle.js |
| `components` | `[String!]!` | The component keys the bundle registers |
| `hostApi` | `FrontendHostApiRange!` | The host dependency versions the bundle works with |

### FrontendHostApiRange

An inclusive range of host dependency versions.

| Field | Type | Description |
|-------|------|-------------|
| `min` | `Int!` | Lowest supported version |
| `max` | `Int!` | Highest supported version |

### ClassBinding

Class-based binding state (one or more ControlClasses, or exactly one of any other *Class).

| Field | Type | Description |
|-------|------|-------------|
| `classIds` | `[ID!]!` |  |

### RepresentedModelBinding

Represented-model binding state (Component / SecurityBoundary only).

| Field | Type | Description |
|-------|------|-------------|
| `modelId` | `ID!` |  |

### NoBinding

Empty-binding state. GraphQL union members must declare at least one
field, so `_empty` is a placeholder. Consumers should branch on
`__typename`, not read this field.

| Field | Type | Description |
|-------|------|-------------|
| `_empty` | `Boolean` |  |

### ElementBindingDeltas

Per-mutation counts of what the single executeWrite transaction touched.
All values are zero on identity-transition short-circuit or any error
path. Counts of SYSTEM findings are split between deleted and instantiated;
USER findings only ever appear in `preserved*` (cleanup never touches
them — see ElementBindingService's destructive sweep predicates, which
require `createdBy = 'SYSTEM' OR createdBy IS NULL`).

| Field | Type | Description |
|-------|------|-------------|
| `deletedDerivedExposures` | `Int!` |  |
| `instantiatedDerivedExposures` | `Int!` |  |
| `preservedCustomExposures` | `Int!` |  |
| `deletedDerivedCountermeasures` | `Int!` |  |
| `instantiatedDerivedCountermeasures` | `Int!` |  |
| `preservedCustomCountermeasures` | `Int!` |  |

### ChangeElementBindingResult

Resolver-returned envelope. On success: `errorCode` and `errorMessage`
are null, `deltas` carry the transaction counts, `targetBinding` echoes
the binding that landed. On failure: `success = false`, `errorCode` set,
all deltas zero, no graph mutation persisted.

| Field | Type | Description |
|-------|------|-------------|
| `success` | `Boolean!` |  |
| `elementId` | `ID!` |  |
| `targetBinding` | `ElementBinding!` |  |
| `deltas` | `ElementBindingDeltas!` |  |
| `errorCode` | `ElementBindingErrorCode` |  |
| `errorMessage` | `String` |  |

### SetInstantiationAttributesResult

Result envelope returned by setInstantiationAttributes. `staleFlippedCount`
is non-null when the attribute write succeeded; the value is the number of
dispositioned exposures on the element whose `dispositionStale` was flipped
to true by the second statement of the staleness Cypher. Zero on no-op saves (no value
change) or when the element has no dispositioned exposures.

On failure (`success: false`), `errorCode` and `errorMessage` carry a diagnosis
of why the write was rejected (e.g. the element or class id does not exist, or
the class id resolves to a non-Control class so no IS_INSTANCE_OF edge exists).
Both are null on success. The diagnosis is computed only on the failure path, so
the happy path stays a single round trip.

| Field | Type | Description |
|-------|------|-------------|
| `success` | `Boolean!` | True when the attribute write succeeded; false when validation or DB failure prevented the write. |
| `staleFlippedCount` | `Int` | Number of dispositioned exposures on the element whose `dispositionStale` was flipped to true. Zero on no-op saves or when the element carries no dispositions. |
| `unresolvedReferences` | `[String!]` | References of the element's class-derived findings that could not be linked (not in the loaded MITRE data, or not an allowed target for their field). They do not fail the save; each is also recorded on its finding's `unresolvedReferences`. Null when every reference linked. |
| `errorCode` | `String` | Stable failure category (e.g. DATABASE_ERROR, VALIDATION_ERROR). Null on success. |
| `errorMessage` | `String` | Human-readable diagnosis of the failure, naming the offending id and the precise reason. Null on success. |

### DispositionMutationResult

Result envelope returned by both disposeExposure and clearDisposition. On
success: errorCode and errorMessage are null; the five disposition fields
echo the state landed on the Exposure (cleared mutation returns all five
as null). On failure: success = false, errorCode set, disposition fields
mirror the pre-mutation state (no graph change persisted).

| Field | Type | Description |
|-------|------|-------------|
| `success` | `Boolean!` |  |
| `exposureId` | `ID!` |  |
| `dispositionKind` | `DispositionKind` |  |
| `dispositionReason` | `String` |  |
| `dispositionedBy` | `String` |  |
| `dispositionedAt` | `DateTime` |  |
| `dispositionStale` | `Boolean` |  |
| `errorCode` | `DispositionErrorCode` |  |
| `errorMessage` | `String` |  |

### MatchMitreTechniquesResult

Result envelope returned by matchMitreTechniques. matches[] is parallel to
input.queries (same order, same length). unmatched[] lists queries that
produced no candidates. vectorAvailable and vectorDisabledReason describe
the runtime's vector-tier health at request time so the picker can surface
the right caption.

| Field | Type | Description |
|-------|------|-------------|
| `matches` | `[TechniqueQueryMatch!]!` |  |
| `unmatched` | `[String!]!` |  |
| `vectorAvailable` | `Boolean!` | False when the embedder is disabled or not ready, the database cannot run vector search, the corpus lacks vectors of the active embedding model, or the embedder was too busy to embed the queries in time. |
| `vectorDisabledReason` | `VectorDisabledReason` | When vectorAvailable is false, names the specific reason — drives the picker caption. Null when vectorAvailable is true. |

### TechniqueQueryMatch

Candidate list returned for a single TechniqueQueryInput.

| Field | Type | Description |
|-------|------|-------------|
| `query` | `String!` | Echoes the input query string so clients can correlate batched results. |
| `candidates` | `[MitreCandidate!]!` |  |

## Class types

Class types define the categories available within modules. Components, data flows,
security boundaries, controls, data items, analyses, and issues are all instances of
their respective class types.

### ComponentClass

A component class definition provided by a module (e.g., Web Server, Database, API Gateway).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `description` | `String` | Free-text description |
| `type` | `ComponentType!` | Component type this class represents |
| `category` | `String` | Grouping category within the module |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `path` | `String` | File path within the module |
| `components` | `[Component!]!` | Components that are instances of this class (→ `IS_INSTANCE_OF`) |
| `template` | `String` | Configuration template (resolved at runtime) (custom resolver) |
| `guide` | `String` | User-facing guide content (resolved at runtime) (custom resolver) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

### SecurityBoundaryClass

A security boundary class definition provided by a module (e.g., Network Segment, Cloud VPC).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `description` | `String` | Free-text description |
| `type` | `ComponentType!` | Component type this class represents |
| `category` | `String` | Grouping category within the module |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `path` | `String` | File path within the module |
| `securityBoundaries` | `[SecurityBoundary!]!` | Security boundaries that are instances of this class (→ `IS_INSTANCE_OF`) |
| `template` | `String` | Configuration template (resolved at runtime) (custom resolver) |
| `guide` | `String` | User-facing guide content (resolved at runtime) (custom resolver) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

### DataFlowClass

A data flow class definition provided by a module (e.g., HTTP Request, Database Query).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `description` | `String` | Free-text description |
| `type` | `ComponentType!` | Component type this class represents |
| `category` | `String` | Grouping category within the module |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `path` | `String` | File path within the module |
| `dataFlows` | `[DataFlow!]!` | Data flows that are instances of this class (→ `IS_INSTANCE_OF`) |
| `template` | `String` | Configuration template (resolved at runtime) (custom resolver) |
| `guide` | `String` | User-facing guide content (resolved at runtime) (custom resolver) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

### ControlClass

A control class definition provided by a module (e.g., Encryption at Rest, MFA).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `description` | `String` | Free-text description |
| `type` | `String` | Control type |
| `category` | `String` | Grouping category within the module |
| `supportedTypes` | `[ComponentType!]` | Component types this control class can be applied to |
| `supportedCategories` | `[String!]` | Component categories this control class can be applied to |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `path` | `String` | File path within the module |
| `controls` | `[Control!]!` | Controls that are instances of this class (→ `IS_INSTANCE_OF`) |
| `countermeasures` | `[Countermeasure!]!` | Countermeasures associated with this control class (← `IS_COUNTERMEASURE_OF`) |
| `template` | `String` | Configuration template (resolved at runtime) (custom resolver) |
| `guide` | `String` | User-facing guide content (resolved at runtime) (custom resolver) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

### DataClass

A data class definition provided by a module (e.g., PII, Authentication Token, API Key).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `description` | `String` | Free-text description |
| `type` | `String` | Data type |
| `category` | `String` | Grouping category within the module |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `path` | `String` | File path within the module |
| `data` | `[Data!]!` | Data elements that are instances of this class (→ `IS_INSTANCE_OF`) |
| `template` | `String` | Configuration template (resolved at runtime) (custom resolver) |
| `guide` | `String` | User-facing guide content (resolved at runtime) (custom resolver) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

### AnalysisClass

An analysis class definition provided by a module.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `description` | `String` | Free-text description |
| `type` | `String` | Analysis type |
| `category` | `String` | Analysis category |
| `analyses` | `[Analysis!]!` | Analysis instances of this class (← `IS_INSTANCE_OF`) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

### IssueClass

An issue class definition provided by a module.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Class name |
| `module` | `[Module!]!` | Module that provides this class (← `HAS_CLASS`) |
| `description` | `String` | Free-text description |
| `type` | `String` | Issue type |
| `category` | `String` | Issue category |
| `template` | `String` | Configuration template (resolved at runtime) (custom resolver) |
| `orphanedAt` | `DateTime` | Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned. |
| `incomingInstanceCount` | `Int!` | Count of incoming :IS_INSTANCE_OF edges. Read by operators before invoking deleteOrphanedClass to decide cascade safety. (computed) |
| `incomingInstancesByType` | `[TypeCount!]!` | Breakdown of incoming :IS_INSTANCE_OF edges by parent node label. Used by CascadeDeleteDialog to surface 'this includes user work (Analyses)' warnings via the parent-label rows. (computed) |

## MITRE framework types

Types for MITRE ATT&CK techniques/tactics/mitigations and D3FEND techniques/tactics.

### MitreAttackTactic

A MITRE ATT&CK tactic (e.g., Initial Access, Persistence, Exfiltration).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Tactic name |
| `description` | `String` | Free-text description |
| `attack_id` | `String` | ATT&CK tactic ID (e.g., TA0001) |
| `matrix_order` | `Int` | 0-based position in the ATT&CK matrix (kill-chain order) |
| `attack_version` | `String` | ATT&CK version this tactic was introduced or updated in |
| `stix_id` | `String` | STIX identifier |
| `stix_spec_version` | `String` | STIX specification version |
| `stix_type` | `String` | STIX object type |
| `techniques` | `[MitreAttackTechnique!]!` | Techniques associated with this tactic (→ `TACTIC_INCLUDES_TECHNIQUE`) |

### MitreAttackTechnique

A MITRE ATT&CK technique or sub-technique (e.g., T1566 Phishing).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Technique name |
| `description` | `String` | Free-text description |
| `attack_id` | `String` | ATT&CK technique ID (e.g., T1566, T1566.001) |
| `attack_spec_version` | `String` | ATT&CK specification version |
| `attack_decreased` | `Boolean` | Whether this technique has decreased usage |
| `attack_subtechnique` | `Boolean` | Whether this is a sub-technique |
| `attack_version` | `String` | ATT&CK version this technique was introduced or updated in |
| `ref_url` | `String` | Reference URL on attack.mitre.org |
| `stix_id` | `String` | STIX identifier |
| `stix_spec_version` | `String` | STIX specification version |
| `stix_type` | `String` | STIX object type |
| `subTechniques` | `[MitreAttackTechnique!]!` | Sub-techniques of this technique (← `SUBTECHNIQUE_OF`) |
| `parentTechnique` | `[MitreAttackTechnique!]!` | Parent technique (if this is a sub-technique) (→ `SUBTECHNIQUE_OF`) |
| `exposures` | `[Exposure!]!` | Exposures that this technique can exploit (← `EXPLOITED_BY`) |
| `mitigations` | `[MitreAttackMitigation!]!` | ATT&CK mitigations that defend against this technique (← `MITIGATION_DEFENDS_AGAINST_TECHNIQUE`) |
| `tactics` | `[MitreAttackTactic!]!` | Tactics this technique belongs to (← `TACTIC_INCLUDES_TECHNIQUE`) |
| `atlasTechniques` | `[MitreAtlasTechnique!]!` | ATLAS techniques that cite this technique (the crosswalk) (← `ATLAS_TECHNIQUE_REFERENCES`) |

### MitreAttackMitigation

A MITRE ATT&CK mitigation (e.g., M1036 Account Use Policies).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Mitigation name |
| `description` | `String` | Free-text description |
| `attack_id` | `String` | ATT&CK mitigation ID (e.g., M1036) |
| `attack_deprecated` | `Boolean` | Whether this mitigation has been deprecated |
| `ref_url` | `String` | Reference URL on attack.mitre.org |
| `attack_spec_version` | `String` | ATT&CK specification version |
| `stix_spec_version` | `String` | STIX specification version |
| `stix_modified` | `String` | STIX last-modified timestamp |
| `stix_id` | `String` | STIX identifier |
| `attack_version` | `String` | ATT&CK version this mitigation was introduced or updated in |
| `stix_created` | `String` | STIX creation timestamp |
| `stix_revoked` | `Boolean` | Whether this STIX object has been revoked |
| `stix_type` | `String` | STIX object type |
| `attackTechniqueMitigated` | `[MitreAttackTechnique!]!` | Techniques this mitigation defends against (→ `MITIGATION_DEFENDS_AGAINST_TECHNIQUE`) |
| `countermeasures` | `[Countermeasure!]!` | Countermeasures that implement this mitigation (← `RESPONDS_WITH`) |

### MitreAtlasTechnique

A MITRE ATLAS technique or sub-technique: an attack on an AI-enabled system (e.g., AML.T0051 LLM Prompt Injection).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Technique name |
| `description` | `String` | Free-text description |
| `atlas_id` | `String` | ATLAS technique ID (e.g., AML.T0051, AML.T0051.000) |
| `atlas_subtechnique` | `Boolean` | Whether this is a sub-technique |
| `atlas_platforms` | `[String!]` | AI system kinds the technique applies to (e.g., Agentic AI, Generative AI) |
| `atlas_deprecated` | `Boolean` | Whether this technique has been deprecated |
| `ref_url` | `String` | Reference URL on atlas.mitre.org |
| `stix_id` | `String` | STIX identifier |
| `stix_created` | `String` | STIX creation timestamp |
| `stix_modified` | `String` | STIX last-modified timestamp |
| `stix_revoked` | `Boolean` | Whether this STIX object has been revoked |
| `subTechniques` | `[MitreAtlasTechnique!]!` | Sub-techniques of this technique (← `SUBTECHNIQUE_OF`) |
| `parentTechnique` | `[MitreAtlasTechnique!]!` | Parent technique (if this is a sub-technique) (→ `SUBTECHNIQUE_OF`) |
| `tactics` | `[MitreAtlasTactic!]!` | ATLAS tactics this technique belongs to (← `TACTIC_INCLUDES_TECHNIQUE`) |
| `mitigations` | `[MitreAtlasMitigation!]!` | ATLAS mitigations that defend against this technique (← `MITIGATION_DEFENDS_AGAINST_TECHNIQUE`) |
| `caseStudies` | `[MitreAtlasCaseStudy!]!` | ATLAS case studies (documented incidents) that used this technique (← `CAMPAIGN_USES_TECHNIQUE`) |
| `attackTechniques` | `[MitreAttackTechnique!]!` | The ATT&CK techniques this ATLAS technique cites (the crosswalk, resolved through ATT&CK revocations) (→ `ATLAS_TECHNIQUE_REFERENCES`) |
| `exposures` | `[Exposure!]!` | Exposures that this technique can exploit (← `EXPLOITED_BY`) |

### MitreAtlasTactic

A MITRE ATLAS tactic (e.g., AI Model Access, Exfiltration). ATLAS is its own matrix: tactic ids and names overlap ATT&CK's but are not the same tactics.

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Tactic name |
| `description` | `String` | Free-text description |
| `atlas_id` | `String` | ATLAS tactic ID (e.g., AML.TA0000) |
| `atlas_shortname` | `String` | Short name used by technique kill-chain phases (e.g., ai-model-access) |
| `matrix_order` | `Int` | 0-based position in the ATLAS matrix |
| `ref_url` | `String` | Reference URL on atlas.mitre.org |
| `stix_id` | `String` | STIX identifier |
| `techniques` | `[MitreAtlasTechnique!]!` | Techniques associated with this tactic (→ `TACTIC_INCLUDES_TECHNIQUE`) |

### MitreAtlasMitigation

A MITRE ATLAS mitigation (e.g., AML.M0015 Adversarial Input Detection).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Mitigation name |
| `description` | `String` | Free-text description |
| `atlas_id` | `String` | ATLAS mitigation ID (e.g., AML.M0015) |
| `atlas_deprecated` | `Boolean` | Whether this mitigation has been deprecated |
| `ref_url` | `String` | Reference URL on atlas.mitre.org |
| `stix_id` | `String` | STIX identifier |
| `techniquesMitigated` | `[MitreAtlasTechnique!]!` | Techniques this mitigation defends against (→ `MITIGATION_DEFENDS_AGAINST_TECHNIQUE`) |
| `countermeasures` | `[Countermeasure!]!` | Countermeasures that implement this mitigation (← `RESPONDS_WITH`) |

### MitreAtlasCaseStudy

A MITRE ATLAS case study: a documented attack on an AI-enabled system (e.g., AML.CS0000).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Case study name |
| `description` | `String` | Free-text description |
| `atlas_id` | `String` | ATLAS case study ID (e.g., AML.CS0000) |
| `ref_url` | `String` | Reference URL on atlas.mitre.org |
| `stix_id` | `String` | STIX identifier |
| `techniques` | `[MitreAtlasTechnique!]!` | Techniques used in this case study (→ `CAMPAIGN_USES_TECHNIQUE`) |

### MitreDefendTactic

A MITRE D3FEND tactic (e.g., Detect, Isolate, Deceive).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Tactic name |
| `description` | `String` | Free-text description |
| `attack_id` | `String` | D3FEND tactic ID |
| `uri` | `String` | D3FEND knowledge graph URI |
| `techniques` | `[MitreDefendTechnique!]!` | Techniques that enable this tactic (← `ENABLES`) |

### MitreDefendTechnique

A MITRE D3FEND defensive technique (e.g., Network Traffic Filtering).

Implements: `Element`

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` | Unique identifier |
| `name` | `String!` | Technique name |
| `d3fendId` | `String` | D3FEND technique ID |
| `description` | `String` | Free-text description |
| `uri` | `String` | D3FEND knowledge graph URI |
| `tactics` | `[MitreDefendTactic!]!` | Tactics this technique enables (→ `ENABLES`) |
| `subTechniques` | `[MitreDefendTechnique!]!` | Sub-techniques of this technique (← `SUB_TECHNIQUE_OF`) |
| `parentTechnique` | `[MitreDefendTechnique!]!` | Parent technique (if this is a sub-technique) (→ `SUB_TECHNIQUE_OF`) |
| `countermeasures` | `[Countermeasure!]!` | Countermeasures that implement this technique (← `RESPONDS_WITH`) |

### MitreReference

A reference to a MITRE ATT&CK or D3FEND entity.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `String!` |  |
| `name` | `String!` |  |

### MitreCandidate

A single MITRE candidate. Shape is uniform across the MitreKind values; mitreId reads from attack_id (ATT&CK), d3fendId (D3FEND) or atlas_id (ATLAS).

| Field | Type | Description |
|-------|------|-------------|
| `mitreId` | `String!` | T1003 / T1003.001 / D3-PMAD / M1041 / AML.T0051 / AML.M0015 — read from attack_id (ATT&CK), d3fendId (D3FEND) or atlas_id (ATLAS). |
| `name` | `String!` |  |
| `description` | `String` |  |
| `tactic` | `String` | Tactic name in the candidate's own framework (ATT&CK, ATLAS or D3FEND; distinct vocabularies). For a multi-tactic technique, the earliest in matrix order. Null for mitigations. |
| `tacticOrder` | `Int` | 0-based position of `tactic` in its framework's matrix (ATT&CK and ATLAS); null for D3FEND tactics, for mitigations, and for a corpus ingested without matrix positions. Order tactic facets by this, never by name. |
| `kind` | `MitreKind!` |  |
| `matchType` | `MitreMatchType!` |  |
| `similarityScore` | `Float` | Populated for VECTOR_SIMILARITY matches; null for the deterministic tiers (EXACT_ID, PREFIX_ID, NAME_MATCH, DESCRIPTION_MATCH). |

## Utility types

Helper types used as return values or nested structures.

### AnalysisStatus

Status of a running or completed analysis.

| Field | Type | Description |
|-------|------|-------------|
| `createdAt` | `String!` | When the analysis was started |
| `updatedAt` | `String!` | When the status was last updated |
| `status` | `String!` | Current status (e.g., running, completed, failed) |
| `hasDocument` | `Boolean!` | True once a run has completed successfully and a viewable result exists |
| `interrupts` | `JSON` | Pending human-in-the-loop interrupts |
| `messages` | `[JSON!]` | Analysis messages and log entries |
| `metadata` | `JSON` | Additional metadata |

### DeletionStats

Statistics returned after deleting a model.

| Field | Type | Description |
|-------|------|-------------|
| `nodesDeleted` | `Int!` | Number of graph nodes deleted |
| `relationshipsDeleted` | `Int!` | Number of graph relationships deleted |

### Session

An analysis session identifier.

| Field | Type | Description |
|-------|------|-------------|
| `sessionId` | `ID!` | Session ID for subscribing to analysis results via streamResponse |

### ResponseMetadata

Metadata about the AI model response.

| Field | Type | Description |
|-------|------|-------------|
| `finish_reason` | `String` | Why the model stopped generating (e.g., stop, length, tool_use) |
| `model_name` | `String` | Name of the AI model that produced the response |
| `system_fingerprint` | `String` | Backend system fingerprint for reproducibility |

### AIResponse

A streamed response from an AI analysis agent.

| Field | Type | Description |
|-------|------|-------------|
| `content` | `String` | Text content of the response |
| `additional_kwargs` | `JSON` | Provider-specific extra fields |
| `response_metadata` | `ResponseMetadata` | Model response metadata (finish reason, model name) |
| `type` | `String` | Message type (e.g., ai, human, tool) |
| `name` | `String` | Agent or tool name |
| `id` | `String` | Message identifier |
| `example` | `Boolean` | Whether this is an example message used for few-shot prompting |
| `tool_calls` | `[JSON!]` | Tool calls requested by the agent |
| `invalid_tool_calls` | `[JSON!]` | Tool calls that failed validation |
| `usage_metadata` | `JSON` | Token usage statistics |
| `tool_call_chunks` | `[JSON!]` | Partial tool call data from streaming chunks |

## Input types

Input object types passed as arguments to queries and mutations.

### IssueRevInput

An issue and the revision its caller read.

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ID!` |  |
| `expectedRev` | `Int!` |  |

### IssueRecordCreateInput

A new issue. Its id, its status, its revision and every who/when stamp are set by the server.

| Field | Type | Description |
|-------|------|-------------|
| `classId` | `ID!` |  |
| `name` | `String!` | 1 to 200 characters |
| `description` | `String` | At most 2000 characters |
| `severity` | `IssueSeverity` |  |
| `owner` | `String` | At most 200 characters |
| `dueDate` | `String` | YYYY-MM-DD |
| `externalUrl` | `String` | An absolute http or https URL without a user name or password, at most 2000 characters |
| `attributes` | `JSON` | A flat JSON object: each value a string, a number, a boolean or a list of those; at most 8000 characters in all |
| `targetIds` | `[ID!]` | What to link the issue to, by id: at most 256 |

### IssueRecordUpdateInput

The fields of an issue to change. A field left out stays as it is; null clears it, except the name.

| Field | Type | Description |
|-------|------|-------------|
| `name` | `String` | 1 to 200 characters |
| `description` | `String` | At most 2000 characters |
| `severity` | `IssueSeverity` |  |
| `owner` | `String` | At most 200 characters |
| `dueDate` | `String` | YYYY-MM-DD |
| `externalUrl` | `String` | An absolute http or https URL without a user name or password, at most 2000 characters |
| `attributes` | `JSON` | Replaces every value: a flat JSON object as at creation |

### ReportDetailsInput

The report details a set writes. A key given is written, null clears it, and a key left out stays as it is.

| Field | Type | Description |
|-------|------|-------------|
| `client` | `String` | The client the report is prepared for: at most 120 characters, with no control or text-direction character |
| `author` | `String` | Who wrote the report: at most 120 characters, with no control or text-direction character |
| `project` | `String` | The project or engagement: at most 120 characters, with no control or text-direction character |
| `customFields` | `[ReportDetailFieldInput!]` | Fields printed in their own block on a report's cover: at most 10, with labels unique as a reader sees them,
ignoring case. Replaces the whole list; null or an empty list removes it. |

### ReportDetailFieldInput

A field the user adds to an analysis's report details

| Field | Type | Description |
|-------|------|-------------|
| `label` | `String!` | At most 40 characters, with at least one visible letter or digit and no control or text-direction character |
| `value` | `String!` | At most 120 characters, with no control or text-direction character |

### LinkValuesInput

The values to set on one link. A key given a value is set; null, or a text that is empty once normalised and trimmed, clears it; a key left out stays as it is.

| Field | Type | Description |
|-------|------|-------------|
| `holderId` | `ID!` | At most 128 characters |
| `dataItemId` | `ID!` | At most 128 characters |
| `values` | `JSON!` | Key to its value: at most 32 keys. A value is set only on a key a loaded module declares. A key with a show rule (its field's showWhen) may hold a value only while the key its rule names holds one of the rule's values. |

### MatchElementInput

A single element to match against the class catalog.

| Field | Type | Description |
|-------|------|-------------|
| `name` | `String!` | Element name to match |
| `type` | `ComponentType` | Element type (for context; the componentType filter on MatchClassesInput controls catalog filtering) |
| `description` | `String` | Optional free-text description. Embedded with the element's name and type as the query of the vector-similarity tier; an element without one skips the vector tier |

### MatchClassesInput

Input for the matchClasses query.

| Field | Type | Description |
|-------|------|-------------|
| `elements` | `[MatchElementInput!]!` | Elements to match (max 100) |
| `classLabel` | `ClassLabelEnum!` | Which class node label to search |
| `componentType` | `ComponentType` | Filter ComponentClass nodes by type (only when classLabel = COMPONENT) |
| `moduleIds` | `[ID!]` | Restrict search to classes from these modules |
| `topN` | `Int` | Number of top candidates per element |
| `fields` | `[MatchClassFieldEnum!]` | Which optional fields to include on candidates |

### ListClassesInput

Input for the listClasses query — paginated, server-aggregated class catalogue.

| Field | Type | Description |
|-------|------|-------------|
| `classLabel` | `ClassLabelEnum!` | Which class node label to list |
| `componentType` | `ComponentType` | Filter ComponentClass nodes by type (only when classLabel = COMPONENT) |
| `search` | `String` | Case-insensitive substring filter on class name |
| `categories` | `[String!]` | OR within: classes matching any of these categories |
| `moduleIds` | `[ID!]` | OR within: classes provided by any of these modules |
| `offset` | `Int` | Result offset for pagination |
| `limit` | `Int` | Maximum number of items to return (clamped server-side to [1, 200]) |

### ControlGapsInput

Input for the controlGaps query.

| Field | Type | Description |
|-------|------|-------------|
| `modelId` | `ID!` | Model ID to analyze |
| `topN` | `Int` | Number of top recommended controls to return |
| `limit` | `Int` | Maximum number of unmitigated exposures to return |

### ElementBindingInput

Input shape for the desired post-mutation binding. Exactly one of
`classIds` / `modelId` must be set, gated by `kind`:
- kind = CLASS: `classIds` non-empty (length 1 for non-Controls; 0+ for Controls).
- kind = REPRESENTED_MODEL: `modelId` non-null.
- kind = NONE: both `classIds` and `modelId` null.

| Field | Type | Description |
|-------|------|-------------|
| `kind` | `ElementBindingKind!` |  |
| `classIds` | `[ID!]` |  |
| `modelId` | `ID` |  |

### MatchMitreTechniquesInput

Input envelope for matchMitreTechniques. Batch shape — the picker sends
single-element arrays today. Server clamps queries to MAX_QUERIES (25) and
topN to [1, 50].

| Field | Type | Description |
|-------|------|-------------|
| `queries` | `[TechniqueQueryInput!]!` | One or more query strings. Each becomes an entry in matches[] in result. |
| `kind` | `MitreKind!` | Corpus to match against. |
| `topN` | `Int` | Per-query result cap. Clamped to [1, 50] server-side. Defaults to 3. |

### TechniqueQueryInput

Single query as part of a MatchMitreTechniquesInput.queries batch.

| Field | Type | Description |
|-------|------|-------------|
| `query` | `String!` | User-typed text. May be a MITRE id (T1003), a partial id (T100), a name fragment, or free-form intent. Hard cap MAX_QUERY_LENGTH (500). |

## Queries

All queries require authentication (`@authentication`).

### getExposuresForElement

Get all exposures attached to a specific element

**Returns:** `[Exposure!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `elementId` | `String!` |

### dataInRegulatoryScope

All Data whose regulatoryFlags contains the given flag (exact, case-sensitive).
Intentional full :Data scan (regulatoryFlags is a list — not indexable on Memgraph);
finds direct handlers only. A producer typo ("phi" vs "PHI") returns [] silently,
so producers must emit the canonical casing — see the canonical regulatory-flag
vocabulary in docs/architecture/dethereal/THREAT_MODELING_WORKFLOW.md.

**Returns:** `[Data!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `flag` | `String!` |

### getAttributesFromClassRel

Get the instantiation attributes from a component-to-class relationship

**Returns:** `JSON`

**Arguments:**

| Argument | Type |
|----------|------|
| `componentId` | `String!` |
| `classId` | `String!` |

### getNotRepreseningModels

Get models that are not already represented by a component in the given model

**Returns:** `[Model!]`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `String!` |

### getAnalysisValues

Get analysis result values by key

**Returns:** `JSON!`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `String!` |
| `valueKey` | `String!` |

### getDocument

Get a document from the analysis document store

**Returns:** `JSON!`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `String!` |
| `filter` | `JSON!` |

### reportDetails

An analysis's report details, such as the client a report is prepared for and its author. Null for an unknown analysis or one bound to no element.

**Returns:** `ReportDetails`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `ID!` |

### suggestReportDetails

The newest report details among the other analyses of the element(s) this analysis is bound to, with the time they were set, offered as a suggestion; null when there are none

**Returns:** `ReportDetails`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `ID!` |

### riskRegister

One model's risk register as a JSON array, in a string: every risk with its evidence, ordered by creation time and
then risk id, each risk's evidence ordered by key. Each evidence row carries the ids of the elements and exposures
it is anchored on. Evidence the platform judges carries its live state (present, gone or dispositioned) and, for
an exposure, its score when linked; evidence a module judges carries the values stored when it was linked, as
stored. A model that does not exist reads as [].

**Returns:** `String`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |

### riskRegisterAll

Risks across models as a JSON object, in a string: { risks, truncated, limit }. modelIds narrows the read to those
models (at most 500); an id that names no model is left out, and an empty list reads no risk. Without modelIds
every model is read. Each risk carries its model and a summary of its evidence (counts per source and per live
state); read one model's register for the evidence itself. At most `limit` risks are returned, in creation order;
`truncated` says whether there were more.

**Returns:** `String`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelIds` | `[ID!]` |

### issueList

Issues, unfinished first, then the last changed; of one model when modelId is given. At most `limit` issues with at
most 50,000 links in all; the list ends before the first issue that no longer fits, so each one returned has all of
its links. `truncated` says whether any were left out.

**Returns:** `IssueList!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID` |

### issueDetail

One issue with its log and the issues closed as its duplicates. Null when there is none.

**Returns:** `IssueDetail`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |

### issueLinkTargets

What a link to each id would record, in the order given (at most 256 ids). An id that names nothing an issue can be linked to is left out.

**Returns:** `[IssueLinkTarget!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `ids` | `[ID!]!` |

### issueModelDeleteCount

How many issues deleteModel would delete with this model: those that belong to it and to no other.

**Returns:** `IssueModelDeleteCount!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |

### linkValues

Every holder–data-item link of the model, with its values. holderId narrows to one holder.

**Returns:** `[LinkValue!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |
| `holderId` | `ID` |

### findingEvaluationContext

How a class-derived finding was evaluated, for evidence; null for a finding authored by hand.

**Returns:** `FindingEvaluationContext`

**Arguments:**

| Argument | Type |
|----------|------|
| `exposureId` | `ID!` |

### linkItemFieldValues

The data item fields the holding views show, and each classified item's values of them; empty when no loaded module declares any.

**Returns:** `LinkItemFieldValues!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |

### getFrontendModuleManifest

List the module frontends the UI can load: allowed modules with a frontend, sorted by name

**Returns:** `[FrontendModuleManifest!]!`
### linkFieldContributions

The accepted link-field contributions, prefix order, each with the platform's guide sentence appended.

**Returns:** `[LinkFieldContribution!]!`
### matchClasses

Match elements against class catalog nodes: exact-name hits first, merged with vector-similarity hits; name containment, then a type heuristic, only when neither answers

**Returns:** `MatchClassesResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `input` | `MatchClassesInput!` |

### matchMitreTechniques

Match MITRE techniques / mitigations against user queries using the full
priority cascade (EXACT_ID → PREFIX_ID → NAME_MATCH → DESCRIPTION_MATCH →
VECTOR_SIMILARITY). Consumed by the TechniquePicker.
The server returns at most
one tier of results per query; the picker is responsible for displaying
the server's tier-5 results below client-computed tiers 1–4.

**Returns:** `MatchMitreTechniquesResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `input` | `MatchMitreTechniquesInput!` |

### listClasses

Paginated class catalogue with server-aggregated facet counts. Powers the dialog that browses all classes.

**Returns:** `ListClassesResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `input` | `ListClassesInput!` |

### controlIdsByElements

Find control IDs that have a SUPPORTS relationship to any of the given element IDs

**Returns:** `[ID!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `elementIds` | `[ID!]!` |

### controlGaps

Analyze control gaps for a model by traversing the MITRE framework chain

**Returns:** `ControlGapsResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `input` | `ControlGapsInput!` |

### controlCandidatesForType

Find control candidates whose classes support the given element types, with per-class fit details

**Returns:** `[ControlCandidate!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `elementTypes` | `[ComponentType!]!` |
| `moduleIds` | `[ID!]` |

### getControlsAssignedModels

Batched lookup of the live set of Model IDs that reference each given Control
via SUPPORTS edges. Used by the brownfield push pipeline's shared-ownership
check (CONTROL_LIBRARY.md §6). Per-label indexes on id are required for
production-scale performance (see §9 Platform / database).

Reaches Models via four branches: (1) components/boundaries the Control
supports, (2) DataFlows the Control supports (reached via FLOWS-attached
components), (3) Data elements the Control supports (via the Model that
CONTAINS them), and (4) Models the Control supports directly. A Data element
counts for the Model that CONTAINS it, the scope controlGaps reads it in; the
elements that HANDLE it are not followed. Empty modelIds is valid — the
Control has no SUPPORTS edges yet.

**Returns:** `[ControlAssignedModels!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `controlIds` | `[ID!]!` |

### getControlInstantiationAttributes

Batched lookup of per-(Control, ControlClass) instantiation attributes
(IS_INSTANCE_OF edge properties) for the given Control IDs. Backs the
control-library pull and the brownfield push Step B refresh.

A Control with no IS_INSTANCE_OF edge returns one row with classId = null
and attributes = null. A Control that is an instance of multiple
ControlClasses returns one row per (controlId, classId) pair.

**Returns:** `[ControlInstantiationAttribute!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `controlIds` | `[ID!]!` |

### classIdentityEvents

Admin: returns structured class-identity events from the in-memory ring
buffer (max 1000 events, drop-oldest, process-local — pre-restart
events are not persisted). Admin-gated to avoid surfacing per-module
operational state to non-admin authenticated users in multi-tenant
deployments. Filter by `kind` ('rebind' | 'rebind-conflict' |
'collision' | 'orphan' | 'revive' | 'rename'), `moduleName`, and/or
`since` (events at-or-after the timestamp are returned).

**Returns:** `[ClassIdentityEvent!]!`

**Arguments:**

| Argument | Type |
|----------|------|
| `kind` | `String` |
| `moduleName` | `String` |
| `since` | `String` |

## Mutations

All mutations require authentication (`@authentication`).

### createAnalysisIdempotent

Idempotently create or update an Analysis bound to its element and AnalysisClass.
MERGE-by-id throughout — re-runs produce no duplicate IS_INSTANCE_OF edges.
Caller supplies a stable `id`; the schema-level UNIQUE constraint on
Analysis.id backstops the MERGE-non-atomic edge case under concurrent execution.

An Analysis is conceptually an instance of exactly one AnalysisClass — so the
cypher defensively removes any pre-existing IS_INSTANCE_OF edges to other
classes before the MERGE. Calling with a different `analysisClassId` for the
same `id` rebinds (it does not accumulate edges to multiple classes).
ANALYZED_BY bindings to other elements are NOT pruned: an Analysis can
legitimately span multiple elements per the schema's `Analysis.element`
list-cardinality field.

**Returns:** `Analysis`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `name` | `String!` |
| `description` | `String` |
| `type` | `String` |
| `category` | `String` |
| `elementId` | `ID!` |
| `analysisClassId` | `ID!` |

### setInstantiationAttributes

Set configuration attributes on a component's class instantiation
relationship. Returns a structured result envelope: `success`
is true on the attribute write succeeding; `staleFlippedCount` is the
number of dispositioned exposures on the component whose
`dispositionStale` flipped to true as a result of an attribute value
change. Zero when no value change is detected
(no-op save), or when the component has no dispositioned exposures.

**Returns:** `SetInstantiationAttributesResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `componentId` | `String!` |
| `classId` | `String!` |
| `attributes` | `JSON!` |

### changeElementBinding

Atomically change the class or representedModel binding of an element.
Enforces class XOR representedModel mutual exclusion. Cleans up
class-derived exposures/countermeasures for any class being disconnected,
preserves user-authored findings (createdBy = USER) unconditionally, and
instantiates derived findings for newly-connected classes via the module
SDK — all in a single executeWrite transaction.

Result envelope carries structured errorCode for failure paths;
targetBinding echoes the binding that landed; deltas summarise the
transaction counts (deleted/instantiated derived; preserved custom).

**Returns:** `ChangeElementBindingResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `elementId` | `ID!` |
| `target` | `ElementBindingInput!` |

### disposeExposure

Author, modify, or re-affirm the disposition on an Exposure. Stamps
dispositionedBy and dispositionedAt from the authenticated user / current
time. Clears dispositionStale unconditionally — re-affirming a stale
disposition is a successful dispose call with prior kind and (possibly
edited) reason. If a disposition already exists, last-writer-wins.
Mandatory fields: kind, reason (non-empty after trim).

**Returns:** `DispositionMutationResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `exposureId` | `ID!` |
| `kind` | `DispositionKind!` |
| `reason` | `String!` |

### clearDisposition

Clear the disposition from an Exposure. Nulls all five disposition fields
in a single SET. Idempotent when no disposition exists.

**Returns:** `DispositionMutationResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `exposureId` | `ID!` |

### disposeCountermeasure

Author, modify, or re-affirm the disposition on a Countermeasure. Validates
kind ∈ {NOT_APPLICABLE, FALSE_POSITIVE, WAIVED} (SUPERSEDED accepted only from
the Supersede orchestrator). Stamps dispositionedBy / dispositionedAt
server-side. Clears dispositionStale unconditionally. Mandatory fields: kind,
reason (non-empty after trim). Returns the shared DispositionMutationResult —
the exposureId field carries the countermeasure id in this path.

**Returns:** `DispositionMutationResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `countermeasureId` | `ID!` |
| `kind` | `DispositionKind!` |
| `reason` | `String!` |

### clearCountermeasureDisposition

Clear the disposition from a Countermeasure. Idempotent.

**Returns:** `DispositionMutationResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `countermeasureId` | `ID!` |

### resetModule

Reset a module, clearing its cached state and reloading from disk

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `moduleId` | `ID!` |

### deleteModel

Delete a model and all its contained elements (boundaries, components, data flows, exposures), its risk register, and
the issues that belong to no other model, with their links and logs (issueModelDeleteCount says how many). An issue
that is also linked into another model stays. One linked to this model and to a control has no other model, and goes.

**Returns:** `DeletionStats!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |

### runAnalysis

Start an analysis run, returns a session ID for subscribing to results

**Returns:** `Session!`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `String!` |
| `additionalParams` | `JSON` |

### startChat

Start a chat session with an analysis agent

**Returns:** `Session!`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `String!` |
| `userQuestion` | `String!` |
| `additionalParams` | `JSON` |

### resumeAnalysis

Resume a paused analysis with user input (human-in-the-loop)

**Returns:** `Session!`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `String!` |
| `userInput` | `String!` |

### deleteAnalysis

Delete an analysis and its associated data

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `String!` |

### setReportDetails

Set an analysis's report details on every binding of the analysis. A key given is written, null clears it, and a
key left out stays as it is; `updated` is stamped by the server. Refused for an unknown analysis or one bound to no
element. Returns the details as stored.

**Returns:** `ReportDetails`

**Arguments:**

| Argument | Type |
|----------|------|
| `analysisId` | `ID!` |
| `details` | `ReportDetailsInput!` |

### riskRegisterCreate

Create a risk on a model, with its seed evidence, in one transaction. Returns the new risk id, or null when there
is no such model. input: { causeText, eventText, impactText, origin, assessedLikelihood?, assessedImpact?, owner?,
reviewBy?, notes?, treatment?, treatmentPlan?, treatmentDue?, refIdPrefix?, evidence? }. The reference id, the risk
id, the revision and every who/when stamp are set by the server; sending one is refused. Unknown keys are refused.

**Returns:** `String`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |
| `input` | `JSON!` |

### riskRegisterUpdate

Edit a risk. Pass the revision you read: true when the risk was updated; false for a stale revision, a write that
lost a race, or a risk that does not exist (told apart by no one, by design). null clears an optional field. origin
cannot change; refId can, must stay unique within the model, and cannot be cleared.

**Returns:** `Boolean`

**Arguments:**

| Argument | Type |
|----------|------|
| `riskId` | `ID!` |
| `expectedRev` | `Int!` |
| `input` | `JSON!` |

### riskRegisterLink

Link evidence to a risk. Keys element:<id> and exposure:<elementId>:<exposureId> are judged by the platform: send
the key alone, and the platform reads the name (and an exposure's score) and the anchors from the model. Any other
key is judged by the module that declares its kind. A link of a key the risk already carries writes nothing: it
answers true for a platform key, and for other evidence on the same anchors; other evidence on any other anchors
is refused (RISK_INPUT_INVALID): relink it to change it. A risk carries at most 256 evidence keys; a link of a new
key past that is refused (RISK_INPUT_INVALID). false when the risk does not exist.

**Returns:** `Boolean`

**Arguments:**

| Argument | Type |
|----------|------|
| `riskId` | `ID!` |
| `evidence` | `JSON!` |

### riskRegisterUnlink

Remove every edge carrying the key. false when the risk does not exist or carries no such evidence.

**Returns:** `Boolean`

**Arguments:**

| Argument | Type |
|----------|------|
| `riskId` | `ID!` |
| `evidenceKey` | `String!` |

### riskRegisterRelink

Replace the evidence carrying evidence.evidenceKey with evidence, in one transaction, to take the current values
(for a platform key, the model's current name and score). It never adds evidence: false when the risk does not
exist, carries no such key, or changed while you relinked.

**Returns:** `Boolean`

**Arguments:**

| Argument | Type |
|----------|------|
| `riskId` | `ID!` |
| `evidence` | `JSON!` |

### riskRegisterSetStatus

Open or close a risk (status open | closed). Revision-guarded like riskRegisterUpdate.

**Returns:** `Boolean`

**Arguments:**

| Argument | Type |
|----------|------|
| `riskId` | `ID!` |
| `status` | `String!` |
| `expectedRev` | `Int!` |

### riskRegisterDelete

Delete a risk and its evidence links for good; the linked elements stay. Revision-guarded like riskRegisterUpdate.

**Returns:** `Boolean`

**Arguments:**

| Argument | Type |
|----------|------|
| `riskId` | `ID!` |
| `expectedRev` | `Int!` |

### issueCreate

Create an issue with all its links, in one transaction. Returns its id. Refused, with nothing written, when the
class (ISSUE_CLASS_NOT_FOUND) or a target (ISSUE_TARGET_NOT_FOUND) does not exist.

**Returns:** `ID!`

**Arguments:**

| Argument | Type |
|----------|------|
| `input` | `IssueRecordCreateInput!` |

### issueUpdate

Edit the fields of an issue. Pass the revision you read: false for a stale revision, a write that lost a race, or an
issue that does not exist; read it again. An edit that changes nothing answers true and leaves the revision as it is.
The class cannot change.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `expectedRev` | `Int!` |
| `input` | `IssueRecordUpdateInput!` |

### issueSetStatus

Set the status of an issue, revision-guarded like issueUpdate. closeReason is required with closed and refused with
any other status; duplicate is refused here. note is required with wont_do. Every call replaces the reason and the
note, and an issue closed as a duplicate stops being one.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `expectedRev` | `Int!` |
| `status` | `IssueStatus!` |
| `closeReason` | `IssueCloseReason` |
| `note` | `String` |

### issueCloseAsDuplicates

Close issues (at most 50) as duplicates of the one that stays, all or none. false when one of them has another
revision than the one passed, or does not exist. Their status, close reason, status note and closing stamps are
replaced, and a duplicate of another issue moves to the new one; they keep their links, their logs and their other
fields. The one that stays gains a link for each target of theirs it lacks, with who made it and when, and its own
links gain the models theirs are recorded in. Its revision does not change. Refused with ISSUE_DUPLICATE_INVALID when
the one that stays does not exist, is in the list or is itself closed as a duplicate, and with ISSUE_INPUT_INVALID
when it would hold more than 256 links.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `survivorId` | `ID!` |
| `duplicates` | `[IssueRevInput!]!` |

### issueLink

Link an issue to each target (at most 256 links on an issue). A target it is already linked to stays as it is.
Refused, with nothing written, when a target does not exist (ISSUE_TARGET_NOT_FOUND). false when the issue does not
exist. The revision does not change.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `targetIds` | `[ID!]!` |

### issueUnlink

Remove a link from an issue. false when the issue does not exist or has no such link. The revision does not change.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `linkId` | `ID!` |

### issueAddNote

Add a note of 1 to 4000 characters to an issue's log (at most 500 notes). Returns its id; null when the issue does not exist. The revision does not change.

**Returns:** `ID`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `text` | `String!` |

### issueUpdateNote

Replace the text of a note. Its author only: false for anyone else, for an entry that is not a note, and when there is none.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `entryId` | `ID!` |
| `text` | `String!` |

### issueDeleteNote

Delete a note. Its author only: false for anyone else, for an entry that is not a note, and when there is none.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `entryId` | `ID!` |

### issueDelete

Delete an issue with its links and its log, revision-guarded like issueUpdate. What it is linked to stays. An issue
closed as its duplicate stays closed, and keeps the name.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `id` | `ID!` |
| `expectedRev` | `Int!` |

### setLinkValues

Set or clear values on the model's holder links, on every edge of each link. All or nothing: any refusal writes
nothing. At most 500 links, each named once.

**Returns:** `SetLinkValuesResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |
| `links` | `[LinkValuesInput!]!` |

### setDataProtectionFacts

Records a data item's secrecy: a period, or the last year it must stay secret (2000 to 2100). An argument left out
stays as it is; null clears it; setting one clears the other, and both at once is INCONSISTENT_VALUE. The item must
belong to exactly one model. Afterwards the model's held-data findings are reconciled.

**Returns:** `ProtectionFactsResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `dataItemId` | `ID!` |
| `secrecyPeriod` | `SecrecyPeriod` |
| `secretUntil` | `Int` |

### reconcileHeldFindings

Evaluates every holding in the model's holders found out of date (a held-data stamp missing or old), and deletes held-data findings whose items are no longer held.

**Returns:** `ReconcileResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `modelId` | `ID!` |

### reindexClassEmbeddings

Re-embed all class nodes when the embedding model changes

**Returns:** `ReindexResult!`

**Arguments:**

| Argument | Type |
|----------|------|
| `moduleIds` | `[ID!]` |

### migrateClassId

Admin: align the DB id of a (Module, *Class) pair to a new id.
Mechanically equivalent to an audit-mode rebind — emits the same
rebind event into the in-memory log so the operator-driven action
appears in the same timeline as automatic rebinds.

Recommended direction: pass the module-declared id as `newId` (the
canonical workflow — module source is authoritative for class id).
An operator may align the other way but then must also update the
module source — for source-controlled modules that means a code change;
for DtLgModule-derived classes that means renaming the underlying graph
in the LangGraph runtime.

Cross-module collision check refuses the migration if `newId` is
already owned by a different Module at the same label.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `moduleName` | `String!` |
| `className` | `String!` |
| `classKind` | `String!` |
| `newId` | `ID!` |

### reviveOrphanedClass

Admin: revive an orphaned class — flips HAS_ORPHANED_CLASS edge back to
HAS_CLASS. Idempotent: revive of an already-active class returns true
without an event emission. Edge properties are preserved across the
rename.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `classId` | `ID!` |
| `classKind` | `String!` |

### deleteOrphanedClass

Admin: hard-delete an orphaned class. With cascade=false (default),
refuses if any :IS_INSTANCE_OF edges exist — operator should query
`incomingInstanceCount` first to know the cascade scope. With
cascade=true, it deletes the class AND every incident
instance node (Analyses, Components, etc. depending on classKind; an
issue with its links and its log) — irreversible at the data layer.
Refused above 1000 instances, the links and log entries of issues
included.

**Returns:** `Boolean!`

**Arguments:**

| Argument | Type |
|----------|------|
| `classId` | `ID!` |
| `classKind` | `String!` |
| `cascade` | `Boolean!` |

### runIdentityMigration

Admin: re-runs the PR 0 idempotent class-identity cleanup against the
current DB. dryRun=true (default) reports planned changes without
writing. Safe to invoke any time — running twice produces identical
end state.

**Returns:** `IdentityMigrationReport!`

**Arguments:**

| Argument | Type |
|----------|------|
| `dryRun` | `Boolean!` |

### sweepOrphans

Admin: one-time sweep of pre-existing orphan nodes (nodes whose owner was
deleted before the delete path cascaded fully). dryRun=true (default) counts
the orphans per label without writing; dryRun=false deletes them. The
platform sweeps core labels and dispatches an orphan-sweep hook to every
loaded module for its own labels, aggregating the per-label counts. It also
removes every issue without a revision, which issueList and issueDetail do not
return: those made before this version and any still written in that shape,
however recent. With them go links and log entries that no issue holds.
Idempotent — a second apply is a no-op.

**Returns:** `OrphanSweepReport!`

**Arguments:**

| Argument | Type |
|----------|------|
| `dryRun` | `Boolean!` |

## Subscription

Subscription auth is enforced by `JwtAuthGuard` on the controller, not by
the `@authentication` directive (which `@neo4j/graphql` does not support on subscriptions).

### streamResponse

Subscribe to streamed AI responses for a given analysis session

**Returns:** `AIResponse!`

**Arguments:**

| Argument | Type |
|----------|------|
| `sessionId` | `String!` |

