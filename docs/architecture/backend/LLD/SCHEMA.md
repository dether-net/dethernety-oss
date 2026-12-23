# Graph Database Schema

This document describes the graph database schema used by Dethernety. The schema is defined in `apps/dt-ws/schema/schema.graphql` and uses the Neo4j GraphQL Library to map GraphQL types directly to graph nodes and relationships.

The database uses Bolt protocol and Cypher query language, supporting both Neo4j and Memgraph.

---

## Enums

### ComponentType

```graphql
enum ComponentType {
  PROCESS
  EXTERNAL_ENTITY
  STORE
  BOUNDARY
  SECURITY_BOUNDARY
  DATA_FLOW
}
```

### TrustLevel

Dormant/deprecated. Replaced by [`Zone`](#zone) on `SecurityBoundary` — see the deprecation note under [SecurityBoundary](#securityboundary). Retained read-only for back-compat; slated for removal once the deprecation is fully retired.

```graphql
enum TrustLevel {
  UNTRUSTED
  SEMI_TRUSTED
  TRUSTED
}
```

### Zone

Trust/exposure gradient of a `SecurityBoundary` (replaces `TrustLevel`). A `null` stored value means the boundary inherits its zone from the nearest declaring ancestor boundary; if no ancestor declares one, consumers resolve it to a default of `INTERNAL`. Inheritance is resolved by consumers — the stored field is simply nullable.

```graphql
enum Zone {
  UNTRUSTED      # open internet / hostile frontier (external)
  PUBLIC         # internet-facing (your edge)
  EXPOSED        # behind the front door (DMZ)
  INTERNAL       # trusted zones only
  RESTRICTED     # specifically-authorized paths only (CDE, secrets, DCs, security tooling)
  VENDOR         # trusted external party (vetted vendor / connected partner)
}
```

### Plane

Operational/privilege role present on a boundary. This enum is the documented value vocabulary; the `planes` field on `SecurityBoundary` stores these values as `[String!]` (see the note under [SecurityBoundary](#securityboundary)).

```graphql
enum Plane {
  WORKLOAD       # business workload (front to back)
  MANAGEMENT     # privileged control/admin infrastructure (incl. security tooling)
}
```

### AttackVector

```graphql
enum AttackVector {
  NETWORK
  ADJACENT
  LOCAL
  PHYSICAL
  UNSPECIFIED
}
```

### ValueType

```graphql
enum ValueType {
  STRING
  NUMBER
  BOOLEAN
  DATE
}
```

### ModelingDepth

Author-asserted modeling depth — an analysis-scope seed on `Model`.

```graphql
enum ModelingDepth {
  ARCHITECTURE
  DESIGN
  IMPLEMENTATION
}
```

### ModelingIntent

Author-asserted modeling intent on `Model`.

```graphql
enum ModelingIntent {
  INITIAL
  SECURITY_REVIEW
  COMPLIANCE
  INCIDENT_RESPONSE
}
```

### SensitivityLevel

Author-asserted data sensitivity on `Data`, ordered `PUBLIC` < `INTERNAL` < `CONFIDENTIAL` < `RESTRICTED`.

```graphql
enum SensitivityLevel {
  PUBLIC
  INTERNAL
  CONFIDENTIAL
  RESTRICTED
}
```

### DataOrigin

Author-asserted origin of a `Data` item's content — who can write it. Members are declared from most to least trusted; `THIRD_PARTY`, `ARBITRARY_PUBLIC` and `NOT_ASSESSED` are untrusted. GraphQL attaches no order to enum values, so the order lives in dt-core's `ORIGIN_LEVELS` (see [Domain Model](../../dt-core/DOMAIN_MODEL.md)); the meaning of each member is in the [canonical vocabulary](../../dethereal/THREAT_MODELING_WORKFLOW.md#canonical-data-origin-and-credential-vocabulary).

```graphql
enum DataOrigin {
  AUTHENTICATED_FIRST_PARTY
  CURATED_INTERNAL
  AGENT_RELAYED
  MODEL_GENERATED
  THIRD_PARTY
  ARBITRARY_PUBLIC
  NOT_ASSESSED
}
```

### DispositionKind

The structured decision a user records on a SYSTEM-generated finding (`Exposure` or `Countermeasure`) instead of deleting it. See [Disposition fields on Exposure and Countermeasure](#disposition-fields-on-exposure-and-countermeasure).

```graphql
enum DispositionKind {
  AFFIRMED
  NOT_APPLICABLE
  FALSE_POSITIVE
  COMPENSATING_CONTROL
  RISK_ACCEPTED
  WAIVED
  SUPERSEDED
}
```

`AFFIRMED` is the **only** kind that keeps the finding **live** — it records that the user reviewed and confirmed a real risk (Exposure) or confirmed a countermeasure is in place (Countermeasure). Every other kind **mutes** the finding. `COMPENSATING_CONTROL` and `RISK_ACCEPTED` are exposure-only; `WAIVED` is countermeasure-only; `SUPERSEDED` is system-set by the Supersede flow. The resolver gates the kind per node type — see [`DispositionResolverService`](./CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#8-dispositionresolverservice).

A derived finding lifecycle (`pending` | `confirmed` | `disposed`) is computed at view time from `dispositionKind` plus provenance — it is **not** a stored schema field. See [ADR-010 — finding affirmation lifecycle](../../decisions/010-finding-affirmation-lifecycle.md), which extends [ADR-007](../../decisions/007-finding-disposition-lifecycle.md).

---

## Core Modeling Elements

### Model

Represents a system model containing components, boundaries, and data flows.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Model name
- `description` (String) — Model description
- `depth` (ModelingDepth) — Author-asserted modeling depth (architecture / design / implementation)
- `modelingIntent` (ModelingIntent) — Author-asserted modeling intent
- `complianceDrivers` ([String!]) — Compliance obligations driving the model
- `exclusions` ([String!]) — Areas the author placed out of scope
- `trustAssumptions` ([String!]) — Trust assumptions the model relies on

**Relationships:**
- `(Model)-[:CONTAINS]->(SecurityBoundary)` — Default boundary for the model
- `(Model)-[:HAS_MODULE]->(Module)` — Modules associated with the model
- `(Model)<-[:SUPPORTS]-(Control)` — Controls supporting elements in the model
- `(Model)-[:CONTAINS]->(Data)` — Data elements within the model
- `(Model)<-[:REPRESENTS_MODEL]-(Element)` — Elements representing the model (for nested models)
- `(Model)-[:ANALYZED_BY]->(Analysis)` — Analyses of the model
- `(Model)-[:HAS_RISK]->(AnalyzedRisk)` — Risks of the model (not in the GraphQL schema; see [Risk Register](./RISK_REGISTER.md))
- `(Model)<-[:FOLDER_CONTAINS]-(Folder)` — Parent folder

### Component

Represents a key entity in the system (process, store, external entity).

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Component name
- `description` (String) — Component description
- `type` (ComponentType!) — Type of component
- `crownJewel` (Boolean) — Author flag marking this component a high-value asset (null ⇒ not a crown jewel)
- `positionX` (Float) — X coordinate on canvas
- `positionY` (Float) — Y coordinate on canvas
- `dimensionsWidth` (Float) — Width on canvas
- `dimensionsHeight` (Float) — Height on canvas

**Relationships:**
- `(Component)-[:BELONGS_TO]->(SecurityBoundary)` — Parent boundary
- `(Component)-[:FLOWS]->(DataFlow)` — Outgoing data flows
- `(Component)<-[:FLOWS]-(DataFlow)` — Incoming data flows
- `(Component)-[:HAS_EXPOSURE]->(Exposure)` — Exposures on this component
- `(Component)<-[:SUPPORTS]-(Control)` — Controls supporting this component
- `(Component)-[:HANDLES]->(Data)` — Data elements handled by this component
- `(Component)-[:IS_INSTANCE_OF]->(ComponentClass)` — Component class
- `(Component)-[:REPRESENTS_MODEL]->(Model)` — Model represented by this component (nested models)
- `(Component)-[:ANALYZED_BY]->(Analysis)` — Analyses of this component

### DataFlow

Represents the flow of data between two components.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Data flow name
- `description` (String) — Data flow description
- `sourceHandle` (String) — Handle for the source component
- `targetHandle` (String) — Handle for the target component
- `dataFlowTypes` ([String!]) — Types of data flow

**Relationships:**
- `(DataFlow)<-[:FLOWS]-(Component)` — Source component
- `(DataFlow)-[:FLOWS]->(Component)` — Target component
- `(DataFlow)-[:HAS_EXPOSURE]->(Exposure)` — Exposures on this data flow
- `(DataFlow)<-[:SUPPORTS]-(Control)` — Controls supporting this data flow
- `(DataFlow)-[:HANDLES]->(Data)` — Data elements carried by this flow
- `(DataFlow)-[:IS_INSTANCE_OF]->(DataFlowClass)` — Data flow class
- `(DataFlow)-[:ANALYZED_BY]->(Analysis)` — Analyses of this data flow

### SecurityBoundary

Represents a trust boundary within the system.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Boundary name
- `description` (String) — Boundary description
- `trustLevel` (TrustLevel) — **Deprecated.** Dormant trust level, replaced by `zone`. Now nullable and read-only for back-compat (see [Zoning](#zoning) below).
- `zone` (Zone) — Trust/exposure gradient. `null` = inherit from the nearest declaring ancestor boundary (see [Zoning](#zoning) below).
- `domains` ([String!]) — Open-vocabulary business-function tags this boundary serves.
- `planes` ([String!]) — Operational roles present on this boundary, drawn from the [`Plane`](#plane) vocabulary. Stored as strings (not `[Plane!]`); `null`/empty = undecided.
- `positionX` (Float) — X coordinate on canvas
- `positionY` (Float) — Y coordinate on canvas
- `dimensionsWidth` (Float) — Width on canvas
- `dimensionsHeight` (Float) — Height on canvas
- `dimensionsMinWidth` (Float) — Minimum width on canvas
- `dimensionsMinHeight` (Float) — Minimum height on canvas

**Relationships:**
- `(SecurityBoundary)<-[:CONTAINS]-(Model)` — Parent model
- `(SecurityBoundary)<-[:BELONGS_TO]-(Component)` — Components within this boundary
- `(SecurityBoundary)<-[:BELONGS_TO]-(SecurityBoundary)` — Child boundaries
- `(SecurityBoundary)-[:BELONGS_TO]->(SecurityBoundary)` — Parent boundary
- `(SecurityBoundary)-[:HAS_EXPOSURE]->(Exposure)` — Exposures on this boundary
- `(SecurityBoundary)<-[:SUPPORTS]-(Control)` — Controls supporting this boundary
- `(SecurityBoundary)-[:HANDLES]->(Data)` — Data elements handled by this boundary
- `(SecurityBoundary)-[:IS_INSTANCE_OF]->(SecurityBoundaryClass)` — Boundary class
- `(SecurityBoundary)-[:REPRESENTS_MODEL]->(Model)` — Model represented by this boundary
- `(SecurityBoundary)-[:ANALYZED_BY]->(Analysis)` — Analyses of this boundary
- `(SecurityBoundary)-[:CONDUIT {justification, controlRefs}]->(SecurityBoundary)` — Approved channel to a peer boundary. Edge direction is the approved flow direction: OUT = `outboundConduits` (egress), IN = `inboundConduits` (ingress). Edge properties carried by [`ConduitProperties`](#conduitproperties).

#### Zoning

`zone`, `domains`, `planes`, and conduits make up the boundary's security-zoning surface. `zone` carries a `null`-means-inherit semantic: when unset, consumers resolve it from the nearest ancestor boundary that declares one, falling back to a default of `INTERNAL` if none does. This inheritance is resolved by consumers; the stored field is simply nullable. A `CONDUIT` records **declared design intent** — an approved channel the modeler asserts — **not a verified or enforced verdict**. The platform does not compute conduit legality in this version.

**Cypher computed fields:**
- `allDescendantBoundaries` — All nested boundaries (recursive up to depth 50)
- `allDescendantComponents` — All components in nested boundaries
- `allDescendantDataFlows` — All data flows touching nested components

### ConduitProperties

Edge type on the `CONDUIT` relationship between two `SecurityBoundary` nodes (`@relationshipProperties`). Carries disposition metadata describing the declared intent behind an approved channel — it never asserts that the channel is legal or enforced.

```graphql
type ConduitProperties @relationshipProperties {
  justification: String
  controlRefs: [ID!]
}
```

- `justification` (String) — Optional free-text rationale, written by the modeler (e.g. "payment service to vendor X, sanctioned").
- `controlRefs` ([ID!]) — Optional reference(s) to the mediating control(s) that make the channel safe. Scalar control id(s).

### Folder

Represents a folder for organizing models and controls.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Folder name
- `description` (String) — Folder description

**Relationships:**
- `(Folder)<-[:FOLDER_CONTAINS]-(Folder)` — Parent folder
- `(Folder)-[:FOLDER_CONTAINS]->(Folder)` — Child folders
- `(Folder)-[:FOLDER_CONTAINS]->(Model)` — Models in this folder
- `(Folder)-[:FOLDER_CONTAINS]->(Control)` — Controls in this folder

---

## Data and Classification

### Data

Represents data elements within the system.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Data name
- `description` (String) — Data description
- `sensitivity` (SensitivityLevel) — Author-asserted sensitivity classification (null ⇒ unclassified)
- `regulatoryFlags` ([String!]) — Regulatory-scope tags (e.g. `PCI cardholder`, `GDPR personal`); null ⇒ none
- `origin` (DataOrigin) — Author-asserted origin of the content: who can write it (null ⇒ unclassified)
- `isCredential` (Boolean) — Author-asserted: the data is a credential (password, token, key, secret, certificate); null ⇒ unknown, `false` is an answer
- `secrecyPeriod` (SecrecyPeriod) — How long the content stays valuable to an attacker who records it, as a period; null ⇒ not recorded. Exclusive with `secretUntil`
- `secretUntil` (Int) — For a single document: the last year it must stay secret, 2000 to 2100; null ⇒ not recorded. Exclusive with `secrecyPeriod`

`secrecyPeriod` and `secretUntil` are the platform's protection facts ([Protection Facts → A Data Item's Secrecy](../../dt-core/PROTECTION_FACTS.md#a-data-items-secrecy)). Both are `@settable(onCreate: false, onUpdate: false)`: written only through `setDataProtectionFacts`, which clears one when it sets the other (see [Link Values → A data item's secrecy](./LINK_VALUES.md#a-data-items-secrecy)).

`origin` and `isCredential` are nullable properties with no default: `Data` nodes written before they existed read `null`, and no migration is needed. `@neo4j/graphql` generates their filters, e.g. `data(where: { origin: { in: [THIRD_PARTY, ARBITRARY_PUBLIC, NOT_ASSESSED] } })` for untrusted content and `data(where: { isCredential: { eq: true } })` for credentials.

**Relationships:**
- `(Data)<-[:CONTAINS]-(Model)` — Parent model
- `(Data)-[:IS_INSTANCE_OF]->(DataClass)` — Data class
- `(Data)<-[:HANDLES]-(Component)` — Components handling this data
- `(Data)<-[:HANDLES]-(DataFlow)` — Data flows carrying this data
- `(Data)<-[:HANDLES]-(SecurityBoundary)` — Boundaries handling this data
- `(Data)-[:HAS_EXPOSURE]->(Exposure)` — Exposures on this data
- `(Data)<-[:SUPPORTS]-(Control)` — Controls supporting this data element (nested `connect` / `disconnect` only)
- `(Data)-[:ANALYZED_BY]->(Analysis)` — Analyses of this data

A `HANDLES` edge from a component or a boundary can carry values that modules declare for the link (keys `dtx_<prefix>_<name>`), each with a `dethernety_recorded__<key>` time. The schema declares no edge properties, so the generated operations never reach them. They are read and written only through `linkValues` and `setLinkValues`; see [Link Values](./LINK_VALUES.md).

---

## Security Elements

### Exposure

Represents a potential security vulnerability.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Exposure name
- `description` (String) — Exposure description
- `type` (String) — Exposure type
- `category` (String) — Exposure category
- `score` (Float) — Risk score
- `references` (String) — References
- `mitigationSuggestions` ([String!]) — Suggested mitigations
- `detectionMethods` ([String!]) — Detection methods
- `tags` ([String!]) — Tags
- `techniques` ([String!]) — Related techniques
- `attackVector` (AttackVector) — CVSS v3.1-aligned attack vector (NETWORK, ADJACENT, LOCAL, PHYSICAL, UNSPECIFIED)
- `createdBy` (String) — Provenance marker, server-stamped at CREATE. See [Provenance fields on Exposure and Countermeasure](#provenance-fields-on-exposure-and-countermeasure).
- `authoredBy` (String) — Author reference, server-stamped at CREATE. See [Provenance fields on Exposure and Countermeasure](#provenance-fields-on-exposure-and-countermeasure).
- `dispositionKind` (DispositionKind), `dispositionReason` (String), `dispositionedBy` (String), `dispositionedAt` (DateTime), `dispositionStale` (Boolean) — User-recorded decision on a SYSTEM finding. See [Disposition fields on Exposure and Countermeasure](#disposition-fields-on-exposure-and-countermeasure).
- `unresolvedReferences` ([String!]) — Read-only. References the class declares for this finding that the instantiation writer could not link (not in the loaded MITRE data, or not an allowed target for their field). Cleared when every reference links. See [Reference resolution](./SET_INSTANTIATION_ATTRIBUTES.md#reference-resolution).
- `questionKey` (String) — Read-only (`@settable(onCreate: false, onUpdate: false)`). The full key of the class attribute or link field whose answer caused the finding, from its rule's `question_key`; null when the rule names none, and cleared when a later evaluation's rule names none. See [DTModule Interface → Exposure](../../modules/DT_MODULE_INTERFACE.md#exposure)
- `heldData` (Boolean) — Read-only (`@settable(onCreate: false, onUpdate: false)`). True for a finding about data a holder holds: written by the platform's held-data evaluation, attached to the holder, and bound to the data class. Null ⇒ false
- `aboutData` ([Data!]!) — `@relationship(type: "AFFECTS_DATA", direction: OUT, nestedOperations: [])`. The data items a held-data finding is about, those that still exist, in no set order; empty for any other finding. Written only by the held-data evaluation: no input writes it. Filterable, for example `aboutData: { some: { id: { eq: $dataItemId } } }`. `Data` has no inverse field
- `ofClassId` (ID) — `@cypher`. The id of the class the finding comes from (`IS_EXPOSURE_OF`). Null for a finding with no class edge, such as one authored by hand; the smallest class id for a finding bound to two classes. Readers group findings by it

**Relationships:**
- `(Exposure)<-[:HAS_EXPOSURE]-(Component|DataFlow|SecurityBoundary|Data)` — Element with this exposure
- `(Exposure)-[:IS_EXPOSURE_OF]->(class)` — The class the finding comes from (`ofClassId`); absent on a finding authored by hand
- `(Exposure)-[:AFFECTS_DATA]->(Data)` — The data items a held-data finding is about (`aboutData`). The finding also stores `aboutDataCount`, the number of items it was written for; internal, not in the GraphQL schema
- `(Exposure)-[:EXPLOITED_BY]->(MitreAttackTechnique)` — ATT&CK techniques exploiting this exposure (`exploitedBy`)
- `(Exposure)-[:EXPLOITED_BY]->(MitreAtlasTechnique)` — ATLAS techniques exploiting this exposure (`exploitedByAtlas`)

Both `EXPLOITED_BY` fields carry [`TechniqueLinkProperties`](#techniquelinkproperties) and allow only nested `connect` / `disconnect` (see [MITRE types are read-only](#mitre-types-are-read-only)).

### Control

Represents a security control.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Control name
- `description` (String) — Control description
- `type` (String) — Control type
- `category` (String) — Control category

**Relationships:**
- `(Control)-[:IS_INSTANCE_OF]->(ControlClass)` — Control class
- `(Control)-[:SUPPORTS]->(Element)` — Elements supported by this control
- `(Control)-[:HAS_COUNTERMEASURE]->(Countermeasure)` — Countermeasures for this control
- `(Control)<-[:FOLDER_CONTAINS]-(Folder)` — Parent folder
- `(Control)-[:ANALYZED_BY]->(Analysis)` — Analyses of this control

### Countermeasure

Represents a specific countermeasure implementation.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Countermeasure name
- `description` (String) — Countermeasure description
- `type` (String) — Countermeasure type
- `category` (String) — Countermeasure category
- `score` (Float) — Effectiveness score
- `references` (String) — References
- `addressedExposures` ([String!]) — Addressed exposures
- `tags` ([String!]) — Tags
- `createdBy` (String) — Provenance marker, server-stamped at CREATE. See [Provenance fields on Exposure and Countermeasure](#provenance-fields-on-exposure-and-countermeasure).
- `authoredBy` (String) — Author reference, server-stamped at CREATE. See [Provenance fields on Exposure and Countermeasure](#provenance-fields-on-exposure-and-countermeasure).
- `dispositionKind` (DispositionKind), `dispositionReason` (String), `dispositionedBy` (String), `dispositionedAt` (DateTime), `dispositionStale` (Boolean) — User-recorded decision on a SYSTEM finding. See [Disposition fields on Exposure and Countermeasure](#disposition-fields-on-exposure-and-countermeasure).
- `unresolvedReferences` ([String!]) — Read-only. References the class declares for this finding that the instantiation writer could not link (not in the loaded MITRE data, or not an allowed target for their field). Cleared when every reference links. See [Reference resolution](./SET_INSTANTIATION_ATTRIBUTES.md#reference-resolution).

**Relationships:**
- `(Countermeasure)-[:RESPONDS_WITH]->(MitreAttackMitigation)` — ATT&CK mitigations (`mitigations`)
- `(Countermeasure)-[:RESPONDS_WITH]->(MitreDefendTechnique)` — D3FEND techniques (`defendedTechniques`)
- `(Countermeasure)-[:RESPONDS_WITH]->(MitreAtlasMitigation)` — ATLAS mitigations (`mitigationsAtlas`)
- `(Countermeasure)-[:COUNTERMEASURE_MITIGATES]->(MitreAttackTechnique)` — ATT&CK techniques mitigated (`mitigates`; distinct from the `RESPONDS_WITH` Mitigation edge above)
- `(Countermeasure)-[:COUNTERMEASURE_PROTECTS_AGAINST]->(MitreAttackTechnique)` — ATT&CK techniques hardened against (`protectsAgainst`)
- `(Countermeasure)-[:COUNTERMEASURE_DETECTS]->(MitreAttackTechnique)` — ATT&CK techniques detected (`detects`)
- `(Countermeasure)-[:COUNTERMEASURE_ISOLATES]->(MitreAttackTechnique)` — ATT&CK techniques isolated (`isolates`)
- `(Countermeasure)-[:COUNTERMEASURE_DECEIVES]->(MitreAttackTechnique)` — ATT&CK techniques the countermeasure deceives the adversary about (`deceives`)
- `(Countermeasure)-[:COUNTERMEASURE_EVICTS]->(MitreAttackTechnique)` — ATT&CK techniques the countermeasure evicts the adversary from (`evicts`)
- `(Countermeasure)-[:COUNTERMEASURE_RESTORES]->(MitreAttackTechnique)` — ATT&CK techniques the countermeasure restores from (`restores`)
- `(Countermeasure)-[:COUNTERMEASURE_RESPONDS_TO]->(MitreAttackTechnique)` — ATT&CK techniques the countermeasure responds to (`respondsTo`)
- `(Countermeasure)-[:COUNTERMEASURE_<VERB>]->(MitreAtlasTechnique)` — ATLAS techniques, one sibling field per verb, named after the ATT&CK field with an `Atlas` suffix: `mitigatesAtlas`, `protectsAgainstAtlas`, `detectsAtlas`, `isolatesAtlas`, `deceivesAtlas`, `evictsAtlas`, `restoresAtlas`, `respondsToAtlas`
- `(Countermeasure)<-[:HAS_COUNTERMEASURE]-(Control)` — Parent control
- `(Countermeasure)-[:IS_COUNTERMEASURE_OF]->(ControlClass)` — Control class

All nineteen MITRE link fields carry [`TechniqueLinkProperties`](#techniquelinkproperties) and allow only nested `connect` / `disconnect`. An ATT&CK field and its ATLAS sibling share one edge type and differ only in the target label: a disconnect-all on the ATT&CK field leaves the ATLAS edges of the same type in place.

### TechniqueLinkProperties

Edge type on every relationship from an `Exposure` or `Countermeasure` to a MITRE node (`@relationshipProperties`).

```graphql
type TechniqueLinkProperties @relationshipProperties {
  justification: String
}
```

- `justification` (String) — Why the link holds, as written by the module policy or the author; null for a bare reference. A connect without edge properties stays valid.

### Provenance fields on Exposure and Countermeasure

Every `Exposure` and `Countermeasure` carries two server-stamped provenance fields:

| Field | Values | Set by |
|-------|--------|--------|
| `createdBy` | `'USER'` &#124; `'SYSTEM'` &#124; `null` (legacy data, treated as SYSTEM by cleanup paths) | CREATE-time only. USER findings: `stampCreatedByUserOnCreate` `@populatedBy` callback in [`src/gql/populated-by/authored-by.ts`](../../../../apps/dt-ws/src/gql/populated-by/authored-by.ts) fires on the auto-generated `createExposures` / `createCountermeasures` mutations. SYSTEM findings: stamped inline by the Cypher MERGE in `SetInstantiationAttributesService` / `ElementBindingService`. |
| `authoredBy` | USER: the authenticated user identifier (JWT `sub` claim). SYSTEM: optional module-provided attribution string (feed name, advisory id, researcher name) flowing through the resolver's sanitised attribute allowlist. | CREATE-time only. USER findings: `populateAuthoredByOnCreate` callback (same file). SYSTEM findings: included in the module-returned `Exposure` / `Countermeasure` object, passed through the allowlist in [`src/gql/resolver-services/shared/finding-attrs.ts`](../../../../apps/dt-ws/src/gql/resolver-services/shared/finding-attrs.ts). |

Both fields are sealed against UPDATE-path forgery: each is declared with `@populatedBy(operations: [CREATE])` **and** `@settable(onUpdate: false)`. The `@populatedBy` directive overrides any client-supplied value on the auto-generated `createExposures` / `createCountermeasures` shapes; the `@settable(onUpdate: false)` directive removes the field from the auto-generated `updateExposures` / `updateCountermeasures` input types entirely. Together they preserve `createdBy = 'USER'` as a tamper-evident marker that the destructive sweep in [`changeElementBinding`](#mutations) can trust.

The sweep predicates in `ElementBindingService` require `createdBy = 'SYSTEM' OR createdBy IS NULL` — USER findings are preserved unconditionally; legacy null-`createdBy` rows are treated as SYSTEM (covered by the legacy-null adoption suite in `test/integration/provenance.e2e-spec.ts`).

### Disposition fields on Exposure and Countermeasure

A *disposition* lets a user record a decision on a SYSTEM-generated finding instead of deleting it. Both `Exposure` (via `HAS_EXPOSURE`) and `Countermeasure` (via `HAS_COUNTERMEASURE`) carry the same five nullable fields. All five are null when the finding is active (no disposition).

| Field | Type | Set by |
|-------|------|--------|
| `dispositionKind` | `DispositionKind` | Structured argument for treating the finding differently. The auto-generated `updateExposures` / `updateCountermeasures` input exposes it as writeable (a power-user direct-GraphQL surface), but the [`disposeExposure` / `disposeCountermeasure` mutations](../GRAPHQL_API_REFERENCE.md#disposeexposure) are the preferred path and the only one the UI exercises. |
| `dispositionReason` | `String` | Free-text justification, mandatory (non-empty after trim) when `dispositionKind` is non-null. For `SUPERSEDED` dispositions authored by the Supersede flow, the default reason single-quote-wraps the superseding finding's name (`'<name>'`) — the wrapping is load-bearing for the USER-copy-delete companion flip below. |
| `dispositionedBy` | `String` | The authenticating user (JWT `sub` claim), stamped server-side by the dispose resolver. **`@settable(onCreate: false, onUpdate: false)`** — the structured mutation is the only writer (forensic attribution; no direct-GraphQL spoofing). |
| `dispositionedAt` | `DateTime` | ISO-8601 timestamp of the current disposition, stamped server-side. **`@settable(onCreate: false, onUpdate: false)`** — same forensic lock; no backdating via direct-GraphQL. |
| `dispositionStale` | `Boolean` | True when an instantiation attribute value has changed since the disposition was last authored or re-affirmed. **Deliberately NOT `@settable`-locked**, so the auto-generated update mutation can flip it — the USER-copy-delete companion (below) depends on this. Cleared back to `false` by any subsequent dispose call (re-affirm). |

**Why `dispositionStale` is unlocked while `dispositionedBy` / `dispositionedAt` stay locked.** The two attribution fields carry forensic provenance, so they share the `@settable(onCreate: false, onUpdate: false)` posture of `createdBy` / `authoredBy` — only the structured mutation writes them. `dispositionStale` is a self-affecting review flag, so it is left writeable through the generated `updateExposures` / `updateCountermeasures` mutation; the GUI approval dialogs are the guard on that surface.

**Staleness flip on attribute change.** When an instantiation attribute value actually changes, [`SetInstantiationAttributesService`](./SET_INSTANTIATION_ATTRIBUTES.md) flips `dispositionStale = true` on every dispositioned finding hanging off the element, inside the same transaction that writes the change. See [Disposition staleness](./CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#disposition-staleness) for the stale-flip Cypher detail and the `staleFlippedCount` return.

**USER-copy-delete companion.** When a USER copy of a finding is deleted, a fire-and-forget `updateExposures` / `updateCountermeasures` flips `dispositionStale = true` on any `SUPERSEDED` finding whose `dispositionReason CONTAINS "'<name>'"` (single-quote-wrapped). This works only because `dispositionStale` is not `@settable`-locked.

---

## Issue Tracking

### Issue (no generated operations)

A piece of tracked work, with links to what it is about and a log. The labels are in the graph. The GraphQL types that show them (`IssueRecord`, `IssueLink`, `IssueEntry`) are plain answer types without `@node`, so no generated operation reaches an issue. It is read and written only through the `issue*` fields below. Its properties, rules and caps are in [Issue Service](./ISSUE_RESOLVER.md).

**Relationships:**
- `(Issue)-[:IS_INSTANCE_OF]->(IssueClass)` — Issue class
- `(Issue)-[:HAS_LINK]->(IssueLink)` — One link per linked thing. The link remembers the thing's name
- `(IssueLink)-[:LINKS_TO]->(Exposure|AnalyzedRisk|Component|DataFlow|SecurityBoundary|Data|Control|Countermeasure|Analysis|Model)` — The linked thing. Gone when the thing is deleted
- `(IssueLink)-[:IN_MODEL]->(Model)` — The models the linked thing belongs to
- `(Issue)-[:HAS_ENTRY]->(IssueEntry)` — The log: notes, and what changed
- `(Issue)-[:DUPLICATE_OF]->(Issue)` — The issue this one was closed as a duplicate of

### IssueClass

Represents a class of issues, provided by a module.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Class name
- `description` (String) — Class description
- `type` (String) — Issue type
- `category` (String) — Issue category

**Relationships:**
- `(IssueClass)<-[:HAS_CLASS]-(Module)` — Parent module
- `(IssueClass)<-[:IS_INSTANCE_OF]-(Issue)` — Issues of this class. In the graph only: the type has no field for it

**Computed fields:**
- `template` — UI template (custom resolver)

---

## Risk Register

### AnalyzedRisk (not in the GraphQL schema)

A risk on a model: a statement (cause, event, impact) with a likelihood, an impact and a treatment a person assessed. The label is in the graph but not in the schema, so no generated operation reaches it. It is read and written only through the `riskRegister*` fields below; its properties, evidence edges and rules are in [Risk Register](./RISK_REGISTER.md).

**Relationships:**
- `(Model)-[:HAS_RISK]->(AnalyzedRisk)` — The model the risk belongs to
- `(AnalyzedRisk)-[:EVIDENCED_BY]->(Exposure|Component|DataFlow|SecurityBoundary|Data|Model)` — Evidence anchors; the edge carries the evidence's key, source and values

---

## Module System

### Module

Represents a module providing classes for modeling, analysis, and issue tracking.

**Mutations.** `@mutation(operations: [UPDATE])`: the generated API offers `updateModules` only, no `createModules` or `deleteModules`. Module nodes are written by the module install. `name`, `version`, `description`, `path`, `idRebindPolicy` and the `lastInstall*` fields are read-only (`@settable(onCreate: false, onUpdate: false)`); `attributes` stays settable.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Module name. Read-only
- `version` (String!) — Module version, as the last install recorded it. Read-only
- `description` (String) — Module description. Read-only
- `path` (String) — Module path. Read-only
- `attributes` (String) — Module attributes

**Class-identity admin properties** (persisted on the Module node by the install flow; read-only):
- `idRebindPolicy` (String) — `audit` \| `strict` \| `silent` (from module metadata at last install)
- `lastInstallStatus` (String) — `authoritative` \| `partial` \| `unavailable` \| `error`
- `lastAttemptedInstall` (DateTime) — Most recent install attempt
- `lastAuthoritativeInstall` (DateTime) — Most recent clean install
- `lastInstallClassIds` (String) — JSON snapshot of `[{classKind, className, declaredId}]` written at every install attempt (internal — read by the `rebindConflicts` resolver to compute the diff against current DB ids; self-healing, every install overwrites)

**Relationships:**
- `(Module)<-[:HAS_MODULE]-(Model)` — Models using this module
- `(Module)-[:HAS_CLASS]->(ComponentClass | DataFlowClass | SecurityBoundaryClass | ControlClass | DataClass | AnalysisClass | IssueClass)` — Active classes provided by this module
- `(Module)-[:HAS_ORPHANED_CLASS]->(ComponentClass | DataFlowClass | SecurityBoundaryClass | ControlClass | DataClass | AnalysisClass | IssueClass)` — Classes retired by the module that still have existing instances. The `HAS_CLASS` → `HAS_ORPHANED_CLASS` rename is what "orphaned" means at the graph level; edge properties are preserved across the rename and the inverse rename (`reviveOrphanedClass`)

**Computed fields:**
- `template` — Module template (custom resolver)
- `rebindConflicts` — Per-class strict-mode rebind conflicts from the most recent install (custom resolver — joins `lastInstallClassIds` against current DB ids; rows where they differ are surfaced as `RebindConflictDetail`)
- `constraintsHealthy` — Reflects the bootstrap result from `EnsureConstraintsService` — same value for every Module today (the safety net is a global property of the deployment, exposed per-Module for surfaceability)

### Class Types

All class types share the same base structure:

**Common Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Class name (the stable identifier across rebinds; carries the operational identity of the class)
- `description` (String) — Class description
- `type` (String or ComponentType) — Class type
- `category` (String) — Class category
- `path` (String) — Class path
- `orphanedAt` (DateTime) — Timestamp at which this class was last orphaned (HAS_CLASS → HAS_ORPHANED_CLASS rename). Null if never orphaned

**Common Relationships:**
- `(Class)<-[:HAS_CLASS]-(Module)` — Parent module (active)
- `(Class)<-[:HAS_ORPHANED_CLASS]-(Module)` — Parent module (orphaned — class is retired by the module but still attached to existing instances)
- `(Class)<-[:IS_INSTANCE_OF]-(Instance)` — Instances of this class

**Common Computed Fields:**
- `template` — UI configuration template (custom resolver)
- `guide` — Usage documentation (custom resolver)
- `incomingInstanceCount` (Int!) — Count of `:IS_INSTANCE_OF` edges (Cypher computed)
- `incomingInstancesByType` ([TypeCount!]!) — Per-parent-label breakdown of `:IS_INSTANCE_OF` edges (Cypher computed) — surfaces "this includes Analyses (user work)" warnings in the cascade-delete UI

The class types are:

| Class Type | Instance Type | Additional Properties |
|-----------|--------------|----------------------|
| `ComponentClass` | Component | `type: ComponentType!` |
| `SecurityBoundaryClass` | SecurityBoundary | `type: ComponentType!` |
| `DataFlowClass` | DataFlow | `type: ComponentType!` |
| `ControlClass` | Control | `supportedTypes: [ComponentType!]`, `supportedCategories: [String!]` |
| `DataClass` | Data | — |
| `AnalysisClass` | Analysis | — |
| `IssueClass` | Issue | — (see Issue Tracking section) |

`ControlClass` also has: `(ControlClass)<-[:IS_COUNTERMEASURE_OF]-(Countermeasure)` — countermeasures belonging to this class.

---

## Analysis System

### Analysis

Represents an analysis run on a model element.

**Properties:**
- `id` (ID!) — Unique identifier
- `name` (String!) — Analysis name
- `description` (String) — Analysis description
- `type` (String) — Analysis type
- `category` (String) — Analysis category

**Relationships:**
- `(Analysis)-[:IS_INSTANCE_OF]->(AnalysisClass)` — Analysis class
- `(Analysis)<-[:ANALYZED_BY]-(Model|Component|DataFlow|SecurityBoundary|Control|Data)` — Analyzed elements

**Computed fields:**
- `status` — Current analysis status including messages and metadata (custom resolver)
- `valueKeys` — Available result keys (custom resolver)

### AnalysisStatus

Runtime status of an analysis (not a graph relationship — resolved via custom resolver).

**Properties:**
- `createdAt` (String!) — Creation timestamp
- `updatedAt` (String!) — Last update timestamp
- `status` (String!) — Current status
- `hasDocument` (Boolean!) — True once a run has completed successfully and a viewable result exists (distinguishes a never-run analysis from a completed one, which both report `status: idle`)
- `interrupts` (JSON) — Pending interrupts
- `messages` ([JSON!]) — Analysis messages
- `metadata` (JSON) — Additional metadata

---

## MITRE Framework Integration

### ATT&CK

| Type | Properties | Key Relationships |
|------|-----------|-------------------|
| `MitreAttackTactic` | `attack_id`, `matrix_order` (0-based position in the ATT&CK matrix), `attack_version`, `stix_id`, `stix_spec_version`, `stix_type` | `-[:TACTIC_INCLUDES_TECHNIQUE]->` MitreAttackTechnique |
| `MitreAttackTechnique` | `attack_id`, `attack_spec_version`, `attack_decreased`, `attack_subtechnique`, `attack_version`, `ref_url`, `stix_id`, `stix_spec_version`, `stix_type` | `<-[:SUBTECHNIQUE_OF]-` (subtechniques), `<-[:EXPLOITED_BY]-` Exposure, `<-[:MITIGATION_DEFENDS_AGAINST_TECHNIQUE]-` MitreAttackMitigation, `<-[:COUNTERMEASURE_<VERB>]-` Countermeasure (all eight verbs), `<-[:ATLAS_TECHNIQUE_REFERENCES]-` MitreAtlasTechnique (`atlasTechniques`, the crosswalk) |
| `MitreAttackMitigation` | `attack_id`, `attack_deprecated`, `ref_url`, `attack_spec_version`, `stix_spec_version`, `stix_modified`, `stix_id`, `attack_version`, `stix_created`, `stix_revoked`, `stix_type` | `-[:MITIGATION_DEFENDS_AGAINST_TECHNIQUE]->` MitreAttackTechnique, `<-[:RESPONDS_WITH]-` Countermeasure |

### D3FEND

| Type | Properties | Key Relationships |
|------|-----------|-------------------|
| `MitreDefendTactic` | `attack_id`, `uri` | `<-[:ENABLES]-` MitreDefendTechnique |
| `MitreDefendTechnique` | `d3fendId`, `uri` | `-[:ENABLES]->` MitreDefendTactic, `<-[:SUB_TECHNIQUE_OF]-` (subtechniques), `<-[:RESPONDS_WITH]-` Countermeasure |

### ATLAS

MITRE ATLAS (attacks on AI-enabled systems) is a third framework with its own labels and its own key, `atlas_id`; no ATLAS node carries `attack_id`. ATLAS is its own matrix: its tactic ids and names overlap ATT&CK's but are other tactics. See [ADR-012](../../decisions/012-mitre-atlas-third-framework.md).

| Type | Properties | Key Relationships |
|------|-----------|-------------------|
| `MitreAtlasTactic` | `atlas_id` (e.g. `AML.TA0000`), `atlas_shortname`, `matrix_order` (0-based position in the ATLAS matrix), `ref_url`, `stix_id` | `-[:TACTIC_INCLUDES_TECHNIQUE]->` MitreAtlasTechnique |
| `MitreAtlasTechnique` | `atlas_id` (e.g. `AML.T0051`, `AML.T0051.000`), `atlas_subtechnique`, `atlas_platforms`, `atlas_deprecated`, `ref_url`, `stix_id`, `stix_created`, `stix_modified`, `stix_revoked` | `<-[:SUBTECHNIQUE_OF]-` (subtechniques), `<-[:TACTIC_INCLUDES_TECHNIQUE]-` MitreAtlasTactic, `<-[:MITIGATION_DEFENDS_AGAINST_TECHNIQUE]-` MitreAtlasMitigation, `<-[:CAMPAIGN_USES_TECHNIQUE]-` MitreAtlasCaseStudy, `-[:ATLAS_TECHNIQUE_REFERENCES]->` MitreAttackTechnique (`attackTechniques`, the crosswalk), `<-[:EXPLOITED_BY]-` Exposure |
| `MitreAtlasMitigation` | `atlas_id` (e.g. `AML.M0015`), `atlas_deprecated`, `ref_url`, `stix_id` | `-[:MITIGATION_DEFENDS_AGAINST_TECHNIQUE]->` MitreAtlasTechnique, `<-[:RESPONDS_WITH]-` Countermeasure |
| `MitreAtlasCaseStudy` | `atlas_id` (e.g. `AML.CS0000`), `ref_url`, `stix_id` | `-[:CAMPAIGN_USES_TECHNIQUE]->` MitreAtlasTechnique |

The crosswalk edge carries `AtlasCrosswalkProperties { cited_attack_id }`: the ATT&CK id the ATLAS object cites. It differs from the edge's target only where ATT&CK revoked the cited technique and the crosswalk follows the revocation to its successor.

All MITRE types implement the `Element` interface (`id`, `name`, `description`).

### MITRE types are read-only

MITRE reference data (ATT&CK, ATLAS, D3FEND) is loaded by the `mitre-frameworks` data module and shared by every model, so the API never writes it:

- Every MITRE type is declared with `@mutation(operations: [])`: no generated `create*` / `update*` / `delete*` mutations.
- The MITRE types' own relationship fields allow no nested operation (`nestedOperations: []`).
- Every field that points at a MITRE type, or at the `Element` interface that MITRE types implement, allows only `CONNECT` and `DISCONNECT`. A nested create, update or delete would otherwise write the shared nodes.

Clients link a finding to a MITRE node with a nested `connect` on the finding's field and unlink it with `disconnect`.

### Technique matching

The [`matchMitreTechniques`](#queries) query resolves user-typed text to candidates from one of five corpora, selected by `MitreKind`. It returns a structured envelope rather than raw nodes — see [`MatchMitreTechniquesResolverService`](./CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#9-matchmitretechniquesresolverservice) for the five-tier cascade and vector-tier mechanics.

**Enums:**

```graphql
enum MitreKind { ATTACK_TECHNIQUE, DEFEND_TECHNIQUE, ATTACK_MITIGATION, ATLAS_TECHNIQUE, ATLAS_MITIGATION }
enum MitreMatchType { EXACT_ID, PREFIX_ID, NAME_MATCH, DESCRIPTION_MATCH, VECTOR_SIMILARITY }
enum VectorDisabledReason { EMBEDDING_DISABLED, NO_VECTORS, MODEL_MISMATCH, EMBEDDER_BUSY }
```

`MitreMatchType` is a distinct vocabulary from the `MatchType` enum used by `matchClasses`.

**Input** — `MatchMitreTechniquesInput`:

| Field | Type | Description |
|-------|------|-------------|
| `queries` | `[TechniqueQueryInput!]!` | Batch of `{ query: String! }`. The picker sends single-element arrays. Clamped to 25 server-side; each query capped at 500 chars. |
| `kind` | `MitreKind!` | Corpus to match against. |
| `topN` | `Int` | Per-query result cap. Clamped to `[1, 50]`; defaults to 3. |

**Result** — `MatchMitreTechniquesResult`:

| Field | Type | Description |
|-------|------|-------------|
| `matches` | `[TechniqueQueryMatch!]!` | Parallel to `queries` (same order, same length). Each carries the echoed `query` and a `[MitreCandidate!]!` list. |
| `unmatched` | `[String!]!` | Queries that produced no candidates. |
| `vectorAvailable` | `Boolean!` | False when the embedder is disabled or not ready, the database cannot run vector search, the corpus lacks vectors of the active embedding model, or the embedder was too busy to embed the queries in time (`EMBEDDER_BUSY`). Also false (`NO_VECTORS`) for a kind whose framework is not loaded, while the other kinds keep the vector tier. |
| `vectorDisabledReason` | `VectorDisabledReason` | Set when `vectorAvailable` is false; null otherwise. |

`MitreCandidate` carries `mitreId`, `name`, `description`, `tactic`, `tacticOrder`, `kind`, `matchType`, and `similarityScore` (`Float`, a cosine in -1..1, populated only for `VECTOR_SIMILARITY` matches; null for the deterministic tiers). `mitreId` reads from `attack_id` (ATT&CK), `d3fendId` (D3FEND) or `atlas_id` (ATLAS). `tactic` is the tactic name in the candidate's own framework — for a multi-tactic technique, the earliest in matrix order — and null for mitigations. `tacticOrder` is that tactic's 0-based matrix position (ATT&CK and ATLAS); it is null for D3FEND tactics, for mitigations, and for a corpus ingested without matrix positions. Order tactic facets by `tacticOrder`, never by name.

---

## GraphQL Operations

### Queries

| Query | Parameters | Returns | Description |
|-------|-----------|---------|-------------|
| `getExposuresForElement` | `elementId` | `[Exposure!]!` | Get exposures for any element |
| `dataInRegulatoryScope` | `flag` | `[Data!]!` | Find `Data` whose `regulatoryFlags` contains `flag` (exact, case-sensitive; intentional full `:Data` scan, direct handlers only). Producers must emit the canonical casing — see [THREAT_MODELING_WORKFLOW](../../dethereal/THREAT_MODELING_WORKFLOW.md). |
| `getAttributesFromClassRel` | `componentId`, `classId` | `JSON` | Get attributes from an IS_INSTANCE_OF relationship |
| `getNotRepreseningModels` | `modelId` | `[Model!]` | Get models not already represented by components in the given model |
| `getAnalysisValues` | `analysisId`, `valueKey` | `JSON!` | Get analysis result values by key |
| `getDocument` | `analysisId`, `filter` | `JSON!` | Get a document from an analysis |
| `getFrontendModuleManifest` | — | `[FrontendModuleManifest!]!` | The module frontends the UI can load: one entry per module on the module allow-list with a frontend, sorted by name — `name`, `version`, `available`, `hash`, `size`, `url`, `components`, `hostApi { min, max }`. No bundle text; the bundle is served at `GET /module-bundles/:name/:hash/bundle.js` (REST, see [Dynamic Module System](../../frontend/LLD/MODULE_SYSTEM.md#the-bundle-route)). |
| `matchMitreTechniques` | `input: MatchMitreTechniquesInput` | `MatchMitreTechniquesResult!` | Resolve user text to MITRE technique / mitigation candidates via a five-tier cascade. See [Technique matching](#technique-matching). |
| `classIdentityEvents` | `kind?`, `moduleName?`, `since?` | `[ClassIdentityEvent!]!` | Admin: read the in-memory class-identity event ring buffer (max 1000 events, process-local) |
| `linkFieldContributions` | — | `[LinkFieldContribution!]!` | The accepted link-field contributions of the loaded modules, in prefix order. See [Link Values](./LINK_VALUES.md) |
| `linkValues` | `modelId`, `holderId?` | `[LinkValue!]!` | Every holder–data-item link of the model, or of one holder, with its values read as one value per key. See [Link Values](./LINK_VALUES.md#reading-linkvalues) |
| `linkItemFieldValues` | `modelId` | `LinkItemFieldValues!` | The data item fields the holding views show, and each classified item's values of them. See [Link Values](./LINK_VALUES.md#a-data-items-own-fields) |
| `findingEvaluationContext` | `exposureId` | `FindingEvaluationContext` | How a system-written finding is evaluated now, for evidence: its class, the class's policy hash and the inputs; null for a finding authored by hand and other cases. See [Held-Data Evaluation → findingEvaluationContext](./HELD_EVALUATION.md#findingevaluationcontext) |
| `riskRegister` | `modelId` | `String` | One model's risks with their evidence, as JSON. See [Risk Register](./RISK_REGISTER.md#reading-a-models-register) |
| `riskRegisterAll` | `modelIds?` | `String` | Risks across models with an evidence summary, as JSON `{ risks, truncated, limit }`. See [Risk Register](./RISK_REGISTER.md#risks-across-models-riskregisterall) |
| `issueList` | `modelId?` | `IssueList!` | The issues of one model or of all, with their links and `truncated`. See [Issue Service](./ISSUE_RESOLVER.md#reading-the-list) |
| `issueDetail` | `id` | `IssueDetail` | One issue with its log and its duplicates |
| `issueLinkTargets` | `ids` | `[IssueLinkTarget!]!` | What each id names, for a client about to link it |
| `issueModelDeleteCount` | `modelId` | `IssueModelDeleteCount!` | How many issues a delete of the model would delete: `total` and `unfinished` |

### Mutations

| Mutation | Parameters | Returns | Description |
|----------|-----------|---------|-------------|
| `setInstantiationAttributes` | `componentId`, `classId`, `attributes` | `Boolean!` | Set attributes on an IS_INSTANCE_OF relationship |
| `setLinkValues` | `modelId`, `links: [LinkValuesInput!]!` | `SetLinkValuesResult!` | Set or clear module-declared values on holder–data-item links, all or nothing. See [Link Values](./LINK_VALUES.md#writing-setlinkvalues) |
| `setDataProtectionFacts` | `dataItemId`, `secrecyPeriod?`, `secretUntil?` | `ProtectionFactsResult!` | Record a data item's secrecy, as a period or as a year; left out stays, `null` clears, setting one clears the other. See [Link Values → A data item's secrecy](./LINK_VALUES.md#a-data-items-secrecy) |
| `reconcileHeldFindings` | `modelId` | `ReconcileResult!` | Evaluates every holding in the model's holders found out of date (a held-data stamp missing or old), and deletes held-data findings whose items are no longer held. See [Held-Data Evaluation → reconcileHeldFindings](./HELD_EVALUATION.md#reconcileheldfindings) |
| `changeElementBinding` | `elementId`, `target: ElementBindingInput` | `ChangeElementBindingResult!` | Atomically change an element's `IS_INSTANCE_OF` / `REPRESENTS_MODEL` binding. Single sanctioned write path: destructive sweep of stale SYSTEM-derived findings → rewire → constructive upsert, all in one `executeWrite`. See [Atomic binding mutation](#atomic-binding-mutation-changeelementbinding) below. |
| `deleteModel` | `modelId` | `DeletionStats!` | Delete a model, all contained elements, its risks, and the issues that belong to no other model. See [Issue Service → Deleting a model](./ISSUE_RESOLVER.md#deleting-a-model) |
| `riskRegisterCreate` | `modelId`, `input: JSON!` | `String` | Create a risk, with optional seed evidence; the new risk's id. See [Risk Register](./RISK_REGISTER.md) |
| `riskRegisterUpdate` | `riskId`, `expectedRev`, `input: JSON!` | `Boolean` | Change a risk's fields, revision-guarded |
| `riskRegisterSetStatus` | `riskId`, `status`, `expectedRev` | `Boolean` | Open or close a risk, revision-guarded |
| `riskRegisterDelete` | `riskId`, `expectedRev` | `Boolean` | Delete a risk and its evidence links, revision-guarded |
| `riskRegisterLink` | `riskId`, `evidence: JSON!` | `Boolean` | Link evidence to a risk |
| `riskRegisterUnlink` | `riskId`, `evidenceKey` | `Boolean` | Remove a piece of evidence from a risk |
| `riskRegisterRelink` | `riskId`, `evidence: JSON!` | `Boolean` | Replace a piece of evidence the risk carries |
| `runAnalysis` | `analysisId`, `additionalParams?` | `Session!` | Start an analysis run |
| `startChat` | `analysisId`, `userQuestion`, `additionalParams?` | `Session!` | Start a chat session with an analysis |
| `resumeAnalysis` | `analysisId`, `userInput` | `Session!` | Resume an analysis with user input |
| `deleteAnalysis` | `analysisId` | `Boolean!` | Delete an analysis |
| `resetModule` | `moduleId` | `Boolean!` | Reset a module's state |
| `issueCreate` | `input: IssueRecordCreateInput!` | `ID!` | Create an issue with its links, all or nothing; the new issue's id. See [Issue Service](./ISSUE_RESOLVER.md) |
| `issueUpdate` | `id`, `expectedRev`, `input: IssueRecordUpdateInput!` | `Boolean!` | Change an issue's fields, revision-guarded |
| `issueSetStatus` | `id`, `expectedRev`, `status`, `closeReason?`, `note?` | `Boolean!` | Set the status, with a close reason and a note, revision-guarded |
| `issueCloseAsDuplicates` | `survivorId`, `duplicates: [IssueRevInput!]!` | `Boolean!` | Close issues as duplicates of one that stays, which gains their links. See [Duplicates](./ISSUE_RESOLVER.md#duplicates) |
| `issueLink` | `id`, `targetIds` | `Boolean!` | Link things to an issue |
| `issueUnlink` | `id`, `linkId` | `Boolean!` | Remove a link from an issue |
| `issueAddNote` | `id`, `text` | `ID` | Add a note to the log |
| `issueUpdateNote` | `id`, `entryId`, `text` | `Boolean!` | Change a note; its author only |
| `issueDeleteNote` | `id`, `entryId` | `Boolean!` | Delete a note; its author only |
| `issueDelete` | `id`, `expectedRev` | `Boolean!` | Delete an issue with its links and log, revision-guarded |
| `disposeExposure` | `exposureId`, `kind`, `reason` | `DispositionMutationResult!` | Author, modify, or re-affirm the disposition on an Exposure. See [Disposition fields](#disposition-fields-on-exposure-and-countermeasure). |
| `clearDisposition` | `exposureId` | `DispositionMutationResult!` | Clear the disposition from an Exposure (nulls all five fields; idempotent). |
| `disposeCountermeasure` | `countermeasureId`, `kind`, `reason` | `DispositionMutationResult!` | Author, modify, or re-affirm the disposition on a Countermeasure. |
| `clearCountermeasureDisposition` | `countermeasureId` | `DispositionMutationResult!` | Clear the disposition from a Countermeasure (idempotent). |
| `migrateClassId` | `moduleName`, `className`, `classKind`, `newId` | `Boolean!` | Admin: align a `(Module, *Class)` pair to a new id (audit-mode rebind) |
| `reviveOrphanedClass` | `classId`, `classKind` | `Boolean!` | Admin: flip `HAS_ORPHANED_CLASS` → `HAS_CLASS` |
| `deleteOrphanedClass` | `classId`, `classKind`, `cascade` | `Boolean!` | Admin: hard-delete an orphaned class (cascade gated, capped at 1000 incidents). For an issue class the cascade deletes the issues with their links and logs, which count against the cap |
| `runIdentityMigration` | `dryRun` | `IdentityMigrationReport!` | Admin: re-run the idempotent class-identity cleanup |
| `sweepOrphans` | `dryRun = true` | `OrphanSweepReport!` | Admin: one-time sweep of pre-existing orphan nodes. `dryRun=true` (default) counts per label on a read tx (preview); `dryRun=false` deletes on a write tx. Sweeps risks no model holds (`AnalyzedRisk`), issue links and log entries no issue holds, and issues of an earlier format (see [Issue Service → Orphan sweep](./ISSUE_RESOLVER.md#orphan-sweep)), then core `Data`/`Exposure`, and dispatches the orphan-sweep hook to every loaded module, aggregating per-label counts. Idempotent. |

> **Admin mutations** (`migrateClassId`, `reviveOrphanedClass`, `deleteOrphanedClass`, `runIdentityMigration`, `sweepOrphans`) and the `classIdentityEvents` admin query are gated at resolver entry via `requireAdmin(ctx)` — see [`ClassIdentityResolverService`](../../../../apps/dt-ws/src/gql/resolver-services/class-identity-resolver.service.ts) (and [`OrphanSweepResolverService`](../../../../apps/dt-ws/src/gql/resolver-services/orphan-sweep-resolver.service.ts) for `sweepOrphans`). The schema directive on these operations is `@authentication` (token validity); the role check happens in TypeScript, not in the schema, to keep the admin contract role-aware without introducing a new schema directive. Every admin mutation emits a `Logger.warn` audit entry capturing operator identity before performing the work.

### Atomic binding mutation (`changeElementBinding`)

`changeElementBinding` is the **only** sanctioned write path for the `IS_INSTANCE_OF` and `REPRESENTS_MODEL` edges. Direct `@cypher` edits, ad-hoc `MERGE (a)-[:IS_INSTANCE_OF]->(b)` from custom resolvers, and auto-generated `connect` / `disconnect` operations on these edges are excluded by convention — every binding transition routes through this mutation to keep the destructive sweep, rewire, and constructive upsert atomic.

**Input shape.** Discriminated by `ElementBindingInput.kind`:

| Kind | Required field | Effect |
|------|----------------|--------|
| `CLASS` | `classIds: [ID!]!` (length 1 for non-Controls; 0+ for Controls) | Bind to one class (single-class elements) or N control classes |
| `REPRESENTED_MODEL` | `modelId: ID!` | Bind a Component or SecurityBoundary to a model via `REPRESENTS_MODEL` |
| `NONE` | (neither) | Unbind; sweeps all SYSTEM-derived findings |

GraphQL has no native input unions, so the `kind` enum is the discriminator — the resolver validates the combination per the comments on each field of `ElementBindingInput` in [`schema.graphql`](../../../../apps/dt-ws/schema/schema.graphql).

**Output shape.** `ChangeElementBindingResult` carries:
- `success` — `false` only when an error path fired before the `executeWrite`; `true` for both real transitions and identity short-circuits.
- `targetBinding` — a real GraphQL union (`ClassBinding | RepresentedModelBinding | NoBinding`) echoing the binding that landed. Consumers should branch on `__typename`.
- `deltas: ElementBindingDeltas` — six counters split by finding kind (Exposure / Countermeasure) and disposition (deleted-derived / instantiated-derived / preserved-custom). All zero on identity short-circuit or any error path.
- `errorCode: ElementBindingErrorCode` — null on success. The 8-value enum is structured for UI branching: `VALIDATION_ERROR`, `ELEMENT_NOT_FOUND`, `CLASS_NOT_FOUND`, `MODEL_NOT_FOUND`, `ORPHAN_CLASS_REFUSED`, `REPRESENTED_MODEL_NOT_ALLOWED`, `MODULE_ERROR`, `DATABASE_ERROR`.
- `errorMessage: String` — sanitised human-readable string suitable for snackbar display.

**Transaction discipline.** The resolver runs validation and a preflight read outside the transaction, then opens a single `session.executeWrite(...)` block that takes the element's database lock, then performs an **in-tx authoritative re-read** of the current binding, identity short-circuit, destructive sweep, rewire, and constructive upsert. The in-tx read is authoritative — the preflight is an optimisation that lets the resolver call module SDKs (to produce module-supplied exposure / countermeasure data) before opening the write transaction. On any database error inside the transaction, Bolt rolls back the entire write — no partial graph state can persist.

**Authorization.** Enforced by `@authentication` on the mutation and by dt-ws's root-field gate, which both require a verified user. The service does no in-resolver authz checks (per the project convention: module and resolver code never owns authz — the JWT guard and Neo4j session scoping do).

Service: [`ElementBindingService`](../../../../apps/dt-ws/src/gql/resolver-services/element-binding.service.ts). It reuses the public tx-bound helpers `upsertExposuresInTx` / `upsertCountermeasuresInTx` from [`SetInstantiationAttributesService`](SET_INSTANTIATION_ATTRIBUTES.md) so both write paths share one upsert implementation. Module-supplied attributes flow through the shared positive allowlist in [`src/gql/resolver-services/shared/finding-attrs.ts`](../../../../apps/dt-ws/src/gql/resolver-services/shared/finding-attrs.ts).

### Subscriptions

| Subscription | Parameters | Returns | Description |
|-------------|-----------|---------|-------------|
| `streamResponse` | `sessionId` | `AIResponse!` | Stream analysis/chat responses |

> Note: `@authentication` is not supported on Subscription types by the Neo4j GraphQL Library. Subscription authentication is enforced by the JwtAuthGuard on the controller.

---

## Element Interface

All core types implement the `Element` interface:

```graphql
interface Element @query(read: false, aggregate: false) {
  id: ID!
  name: String!
  description: String
}
```

The interface has no top-level read or aggregate query: read elements through their own types or through a relationship field.

Types implementing Element: Model, Component, DataFlow, SecurityBoundary, Data, Control, Module, Exposure, Countermeasure, Analysis, AnalysisClass, ComponentClass, DataFlowClass, SecurityBoundaryClass, ControlClass, DataClass, IssueClass, Folder, and all MITRE types.

**Filtering a relationship to `Element`, or to any interface or union: use `some`, not `single`.** The API refuses a `single` filter (and the deprecated `<field>_SINGLE` / `<field>Connection_SINGLE` fields) on such a relationship, with an error that says to use `some`. Neo4j cannot plan the XOR across every member type that `single` renders as. Ids are unique, so `some` on an `id` matches the same nodes:

```graphql
query {
  analyses(where: { element: { some: { id: { eq: "<element-id>" } } } }) {
    id
  }
}
```

`all` and `none` are allowed too, within the request's filter budget of 300: each filter on `Element` costs 28 (one per member type), `all` twice that, and a filter on a concrete type 1. Everything nested under a filter on `Element` counts 28 times against the request's limits, so a filter nested inside one costs 28 times its own price: a `some` on `Element` inside another costs 784, past the budget. See the [Security Model](../../../SECURITY_MODEL.md#query-limits).
