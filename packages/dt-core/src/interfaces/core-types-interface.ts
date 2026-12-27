import type { SecrecyPeriod } from '../dt-link-values/protection-facts.js'

export interface User {
  id: string
  email: string
  name: string
}

export interface TokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  token_type: string
}

export interface UserInfo {
  sub: string
  email: string
  name?: string
  preferred_username?: string
  roles?: string[]
  'urn:zitadel:iam:org:project:roles'?: Record<string, any>
}

export interface AuthConfig {
  issuer: string
  clientId: string
  redirectUri: string
  appUrl: string
  nodeEnv: string
}

// Configuration interface for auth store
export interface AuthStoreConfig {
  tokenRefreshThreshold?: number
  pkceCodeVerifierLength?: number
  stateLength?: number
  defaultScope?: string
  maxRetryAttempts?: number
  retryDelay?: number
  enableDebugLogging?: boolean
  roleClaimPath?: string
  permissionClaimPath?: string
}

export interface Element {
  id?: string
  name?: string
  description?: string
}


export interface Folder extends Element {
  id?: string
  name?: string
  description?: string
  parentFolder?: Folder
  childrenFolders?: Folder[]
  models?: Model[]
  controls?: Control[]
}

export interface Control extends Element {
  id?: string;
  name?: string;
  description?: string;
  type?: string;
  category?: string;
  /**
   * Origin/confirmation source for this control reference.
   * Carried on `controls[]` entries in split-file models; round-trips through
   * dt-export-split.ts. See CONTROL_LIBRARY.md and controls-enrichment.md.
   */
  source?: 'discovered' | 'declared' | 'both';
  folder?: Folder
  controlClasses?: Class[]
  /**
   * Polymorphic union of supported elements. Synthesized from the typed fields
   * below by `assignControlToElements()` and `findControls()`. The platform's
   * auto-generated resolver for the `elements` GraphQL field has correctness
   * issues against Memgraph (returns aggregated results across Controls), so
   * dt-core queries the typed fields and merges them locally.
   */
  elements?: Element[]
  supportedComponents?: Element[]
  supportedBoundaries?: Element[]
  supportedDataFlows?: Element[]
  supportedData?: Element[]
  // eslint-disable-next-line no-use-before-define
  countermeasures?: Countermeasure[]
}

export interface Class extends Element {
  id: string
  name: string
  description?: string
  category?: string
  type?: string
  supportedTypes?: string[]
  supportedCategories?: string[]
  module?: Module
  template?: {
    schema?: object | null
    uischema?: object | null
  } | null
  guide?: object | null
}

export interface Module extends Element {
  id: string
  name: string
  description?: string
  componentClasses?: Class[]
  securityBoundaryClasses?: Class[]
  dataFlowClasses?: Class[]
  dataClasses?: Class[]
  controlClasses?: Class[]
  issueClasses?: Class[]
  analysisClasses?: Class[]
  attributes?: string
  template?: string
  // Admin surface (populated by DtClassIdentity.getModulesWithIdentity; absent
  // on the basic DtModule.getModules path). Fields mirror the admin-surface schema.
  idRebindPolicy?: string
  lastInstallStatus?: string
  lastAttemptedInstall?: string
  lastAuthoritativeInstall?: string
  rebindConflicts?: RebindConflictDetail[]
  constraintsHealthy?: boolean
  orphanedComponentClasses?: OrphanedClass[]
  orphanedDataFlowClasses?: OrphanedClass[]
  orphanedSecurityBoundaryClasses?: OrphanedClass[]
  orphanedControlClasses?: OrphanedClass[]
  orphanedDataClasses?: OrphanedClass[]
  orphanedAnalysisClasses?: OrphanedClass[]
  orphanedIssueClasses?: OrphanedClass[]
}

/** A module frontend the UI can load: its bundle's hash-addressed URL and the component keys it registers. */
export interface FrontendModuleManifest {
  name: string
  version?: string | null
  /** False while the module is unhealthy; its bundle then answers 503. */
  available: boolean
  /** sha256 of the bundle, lowercase hex */
  hash: string
  /** Bundle size in bytes, uncompressed */
  size: number
  /** The bundle's path on the API server */
  url: string
  /** The component keys the bundle registers */
  components: string[]
  /** The host dependency versions the bundle works with, inclusive */
  hostApi: { min: number; max: number }
}

export interface OrphanedClass {
  id: string
  name: string
  orphanedAt?: string
  incomingInstanceCount: number
  incomingInstancesByType?: TypeCount[]
}

export interface RebindConflictDetail {
  className: string
  classKind: string
  dbId: string
  moduleDeclaredId: string
}

export interface TypeCount {
  type: string
  count: number
}

export interface IdentityMigrationReport {
  dryRun: boolean
  totalActions: number
  details: string[]
}

export interface ClassIdentityEvent {
  kind: string
  timestamp: string
  moduleName?: string
  classKind?: string
  className?: string
  // rebind / rebind-conflict
  oldId?: string
  newId?: string
  moduleDeclaredId?: string
  dbId?: string
  policy?: string
  // orphan / revive
  classId?: string
  reason?: string
  // collision
  firstModuleName?: string
  secondModuleName?: string
  collidingId?: string
}

export interface DataItem extends Element {
  id: string
  name: string
  description: string
  dataClass?: { id: string, name: string } | null
  elements?: { id: string }[] | null
  sensitivity?: string
  regulatoryFlags?: string[]
  /** Platform `DataOrigin` token (SCREAMING_SNAKE). Null ⇒ unclassified. */
  origin?: string | null
  /** Null ⇒ unknown. */
  isCredential?: boolean | null
  /** Controls applied to this data item, as the platform returns them. Writers take the ids. */
  controls?: Control[]
  /** How long the content must stay secret, as a period (`SECRECY_PERIOD_FACT`). Null ⇒ not recorded. */
  secrecyPeriod?: SecrecyPeriod | null
  /** For a single document: the last year it must stay secret (2000–2100). Null ⇒ not recorded. */
  secretUntil?: number | null
}

export interface ComponentData extends Element {
  id: string
  name: string
  description: string
  type: string
  positionX: number
  positionY: number
  parentBoundary?: { id: string }
  controls?: Control[]
  dataItems?: DataItem[]
  componentClass?: { id: string }[]
  representedModel?: { id: string }[]
  crownJewel?: boolean
}

// ── Boundary zoning ──
// Trust/exposure gradient on a boundary (replaces the dormant TrustLevel).
export type Zone = 'UNTRUSTED' | 'PUBLIC' | 'EXPOSED' | 'INTERNAL' | 'RESTRICTED' | 'VENDOR'
// Operational/privilege role of a boundary.
export type Plane = 'WORKLOAD' | 'MANAGEMENT'
// Which side of a directed CONDUIT edge a peer sits on, from this boundary's view.
export type ConduitDirection = 'OUTBOUND' | 'INBOUND'

// UI-facing flattened conduit (outbound + inbound unioned, each tagged with direction).
export interface Conduit {
  peerId: string
  peerName?: string // denormalised for display; source of truth is the peer node
  direction: ConduitDirection
  justification?: string
  controlRefs?: string[]
}

// Raw edge shape from an `outbound/inboundConduitsConnection` read, before flattening.
export interface ConduitEdge {
  properties?: { justification?: string | null; controlRefs?: string[] | null }
  node: { id: string; name?: string }
}

export interface BoundaryData extends Element {
  id: string
  name: string
  description: string
  positionX?: number
  positionY?: number
  dimensionsWidth?: number
  dimensionsHeight?: number
  dimensionsMinWidth?: number
  dimensionsMinHeight?: number
  parentBoundary?: { id: string }
  controls?: Control[]
  dataItems?: DataItem[]
  securityBoundaryClass?: { id: string }[]
  representedModel?: { id: string }[]
  // ── zoning ──
  zone?: Zone | null // null = inherit/undecided
  domains?: string[]
  planes?: Plane[]
  outboundConduitsConnection?: { edges: ConduitEdge[] } // raw read (flattened by mapBoundary/updateBoundaryNode)
  inboundConduitsConnection?: { edges: ConduitEdge[] } // raw read
  conduits?: Conduit[] // flattened union, for node.data + updateBoundaryNode return
}

export interface DataFlowData extends Element {
  id: string
  name: string
  description: string
  source: { id: string }
  target: { id: string }
  sourceHandle?: string
  targetHandle?: string
  controls?: Control[]
  dataItems?: DataItem[]
}

export interface Model extends Element {
  id: string
  name?: string
  description?: string
  controls?: Control[]
  modules?: Module[]
  folder?: Folder
  // Flat asset-context scope fields, mirroring the platform Model node.
  // The grouped/local snake_case shape is ModelScopeLocal (manifest.schema).
  depth?: string
  modelingIntent?: string
  complianceDrivers?: string[]
  exclusions?: string[]
  trustAssumptions?: string[]
}

export interface DirectDescendant {
  id: string;
  positionX: number;
  positionY: number;
  parentBoundary?: {
    id: string;
    positionX: number;
    positionY: number;
    parentBoundary?: {
      id: string;
      positionX: number;
      positionY: number;
    };
  };
}

export interface MitreAttackTactic extends Element {
  id: string
  name?: string
  description?: string
  attack_id: string
  /** 0-based position in the ATT&CK matrix (kill-chain order). */
  matrix_order?: number | null
  attack_version?: string
  stix_id: string
  stix_spec_version?: string
}

export interface MitreAttackTechnique extends Element {
  id: string
  name: string
  description: string
  attack_id: string
  attack_version?: string
  stix_id?: string
  stix_spec_version?: string
  stix_type?: string
  subTechniques?: MitreAttackTechnique[]
  /** The technique it is a sub-technique of: none or one, as a list. */
  parentTechnique?: MitreAttackTechnique[]
  tactics?: MitreAttackTactic[]
  // eslint-disable-next-line no-use-before-define
  mitigations?: MitreAttackMitigation[]
}

export interface Exposure extends Element {
  id: string
  name: string
  description?: string
  type?: string
  category?: string
  score?: number
  attackVector?: string
  /** External references (URLs, CVE ids) */
  references?: string
  mitigationSuggestions?: string[]
  detectionMethods?: string[]
  tags?: string[]
  /** MITRE ATT&CK technique ids */
  techniques?: string[]
  exploitedBy?: MitreAttackTechnique[]
  // eslint-disable-next-line no-use-before-define
  exploitedByAtlas?: MitreAtlasTechnique[]
  /** Authorship kind. SYSTEM = module-instantiated. USER = hand-authored. Nullable for legacy data. */
  createdBy?: 'SYSTEM' | 'USER'
  /** For USER findings: the authenticated user id. For SYSTEM: optional module-provided attribution. */
  authoredBy?: string

  // ---------------------------------------------------------------------------
  // Disposition fields. All five are nullable; null
  // means "no active disposition." Set via the structured disposeExposure /
  // clearDisposition mutations (the Supersede flow internally calls disposeExposure
  // with kind: SUPERSEDED). Direct-GraphQL updateExposures is also accepted for
  // the USER-copy-delete companion staleness flip.
  // ---------------------------------------------------------------------------
  /** Structured argument the user authored for treating this finding differently. */
  dispositionKind?: DispositionKind | null
  /** Free-text justification authored by the user. Mandatory when dispositionKind is non-null. */
  dispositionReason?: string | null
  /** JWT sub claim of the user who authored the current disposition. */
  dispositionedBy?: string | null
  /** ISO-8601 string — when the disposition was authored or last re-affirmed. */
  dispositionedAt?: string | null
  /** True when an instantiation attribute changed since the disposition was authored / re-affirmed. */
  dispositionStale?: boolean | null
  /**
   * Read-only. References the class declares for this finding that could not be
   * linked (not in the loaded MITRE data, or not an allowed target for their
   * field). Set by the platform when it instantiates class-derived findings.
   */
  unresolvedReferences?: string[] | null
  /**
   * Read-only. The key of the question (a class attribute or a link field) whose answer caused the finding, from its
   * rule; null when the rule names none. An editor opens that field.
   */
  questionKey?: string | null
  /** True for a finding about data a holder holds, written by the platform's held-data evaluation. Null ⇒ false. */
  heldData?: boolean | null
  /**
   * The data items a held-data finding is about, those of them that still exist, in no set order; empty for any other
   * finding. Read-only. Selected with their controls, as every data item selection is, so a client that caches data
   * items keeps them.
   */
  aboutData?: { id: string, name: string, controls?: { id: string }[] }[]
  /** The id of the class the finding comes from; null for one authored by hand. */
  ofClassId?: string | null
}

/** A held-data finding about a data item, with the holder it is attached to. */
export interface HeldExposureAbout extends Exposure {
  holder: { id: string, name: string } | null
}

/** The answer of a protection-fact write. Nothing was written when `success` is false. */
export interface ProtectionFactsResult {
  success: boolean
  /** INCONSISTENT_VALUE, OUT_OF_RANGE, NOT_FOUND or INVALID_INPUT */
  errorCode: string | null
  errorMessage: string | null
}

/** What a reconcile of a model's held-data findings did. */
export interface ReconcileResult {
  pairsEvaluated: number
  findingsWritten: number
  findingsDeleted: number
}

/** A MITRE ATLAS tactic. ATLAS is its own matrix: its ids and names overlap ATT&CK's but are other tactics. */
export interface MitreAtlasTactic extends Element {
  id: string
  name?: string
  description?: string
  atlas_id: string
  /** 0-based position in the ATLAS matrix. */
  matrix_order?: number | null
}

/** A MITRE ATLAS technique or sub-technique (AML.T0051, AML.T0051.000). */
export interface MitreAtlasTechnique extends Element {
  id: string
  name: string
  description?: string
  atlas_id: string
  ref_url?: string
  tactics?: MitreAtlasTactic[]
  subTechniques?: MitreAtlasTechnique[]
  /** The technique it is a sub-technique of: none or one, as a list. */
  parentTechnique?: MitreAtlasTechnique[]
  // eslint-disable-next-line no-use-before-define
  mitigations?: MitreAtlasMitigation[]
  /** The ATT&CK techniques it cites. */
  attackTechniques?: MitreAttackTechnique[]
}

/** A MITRE ATLAS mitigation (AML.M0015). */
export interface MitreAtlasMitigation {
  id: string
  name: string
  description?: string
  atlas_id: string
  ref_url?: string
  techniquesMitigated?: MitreAtlasTechnique[]
}

export interface MitreAttackMitigation {
  id: string;
  name: string;
  description: string;
  attack_id: string;
  attackTechniqueMitigated?: MitreAttackTechnique[];
  // eslint-disable-next-line no-use-before-define
  countermeasure?: Countermeasure;
}

export interface MitreDefendTactic extends Element {
  id: string;
  name?: string;
  description?: string;
  attack_id: string;
  d3fendId: string;
}

export interface MitreDefendTechnique extends Element {
  id: string;
  name: string;
  description: string;
  uri: string;
  d3fendId: string;
  subTechniques?: MitreDefendTechnique[];
  /** The technique it is a sub-technique of, as a list. */
  parentTechnique?: MitreDefendTechnique[];
  tactics?: MitreDefendTactic[];
  // eslint-disable-next-line no-use-before-define
  countermeasures?: Countermeasure[];
}

/**
 * The relationship fields that link a countermeasure to MITRE nodes: RESPONDS_WITH to the
 * mitigations and D3FEND techniques it implements, the eight COUNTERMEASURE_* verbs to the
 * ATT&CK techniques it acts on, and the ATLAS siblings of the mitigations and the verbs
 * (the ATT&CK field name with an `Atlas` suffix).
 */
export const COUNTERMEASURE_TECHNIQUE_LINK_FIELDS = [
  'mitigations',
  'defendedTechniques',
  'mitigates',
  'protectsAgainst',
  'detects',
  'isolates',
  'deceives',
  'evicts',
  'restores',
  'respondsTo',
  'mitigationsAtlas',
  'mitigatesAtlas',
  'protectsAgainstAtlas',
  'detectsAtlas',
  'isolatesAtlas',
  'deceivesAtlas',
  'evictsAtlas',
  'restoresAtlas',
  'respondsToAtlas',
] as const

export type CountermeasureTechniqueLinkField = (typeof COUNTERMEASURE_TECHNIQUE_LINK_FIELDS)[number]

/** One edge to a MITRE node: the target's id and the edge's justification, if the writer gave one. */
export interface TechniqueLink {
  id: string
  justification?: string | null
}

export type CountermeasureTechniqueLinks = Partial<Record<CountermeasureTechniqueLinkField, TechniqueLink[]>>

/**
 * What a countermeasure can do to a technique. Each is a relationship of its own to ATT&CK techniques, in the field of that
 * name, and to ATLAS techniques, in the field with an `Atlas` suffix.
 */
export const COUNTERMEASURE_ACTIONS = [
  'mitigates', 'protectsAgainst', 'isolates', 'detects', 'deceives', 'evicts', 'restores', 'respondsTo',
] as const

export type CountermeasureAction = (typeof COUNTERMEASURE_ACTIONS)[number]

/** One technique a countermeasure acts on, how, and the reason recorded on the link, if any. */
export interface CountermeasureAct {
  action: CountermeasureAction
  framework: 'ATTACK' | 'ATLAS'
  /** `id` is the node's id, `mitreId` its MITRE id: T1190, AML.T0051. */
  technique: { id: string, mitreId: string, name: string, description?: string | null }
  justification?: string | null
}

/** The links of an exposure to the techniques that exploit it, by framework field. */
export interface ExposureTechniqueLinks {
  exploitedBy: TechniqueLink[]
  exploitedByAtlas: TechniqueLink[]
}

/** Exposure fields that createExposure does not write: set on an exposure after it exists. */
export interface ExposureContent {
  references?: string | null
  mitigationSuggestions?: string[] | null
  detectionMethods?: string[] | null
  tags?: string[] | null
  techniques?: string[] | null
}

export interface Countermeasure extends Element {
  id: string;
  name: string;
  description: string;
  type: string;
  category: string;
  score: number;
  references: string;
  addressedExposures: string[];
  tags: string[];
  mitigations?: MitreAttackMitigation[];
  defendedTechniques?: MitreDefendTechnique[];
  mitigationsAtlas?: MitreAtlasMitigation[];
  /** The techniques it acts on: read only when asked for, and written only when given, as the whole list. */
  actsOn?: CountermeasureAct[];
  control?: Control;
  /** Authorship kind. SYSTEM = module-instantiated. USER = hand-authored. Nullable for legacy data. */
  createdBy?: 'SYSTEM' | 'USER';
  /** For USER findings: the authenticated user id. For SYSTEM: optional module-provided attribution. */
  authoredBy?: string;

  // ---------------------------------------------------------------------------
  // Disposition fields. All five are
  // nullable; null means "no active disposition." Set via the structured
  // disposeCountermeasure / clearCountermeasureDisposition mutations (the
  // Supersede flow internally calls disposeCountermeasure with kind: SUPERSEDED).
  // ---------------------------------------------------------------------------
  /** Structured argument the user authored for treating this finding differently. */
  dispositionKind?: DispositionKind | null;
  /** Free-text justification authored by the user. Mandatory when dispositionKind is non-null. */
  dispositionReason?: string | null;
  /** JWT sub claim of the user who authored the current disposition. */
  dispositionedBy?: string | null;
  /** ISO-8601 string — when the disposition was authored or last re-affirmed. */
  dispositionedAt?: string | null;
  /** True when an instantiation attribute changed since the disposition was authored / re-affirmed. */
  dispositionStale?: boolean | null;
  /**
   * Read-only. References the class declares for this finding that could not be
   * linked (not in the loaded MITRE data, or not an allowed target for their
   * field). Set by the platform when it instantiates class-derived findings.
   */
  unresolvedReferences?: string[] | null;
}


// Control Gap Analysis

export interface MitreReference {
  id: string
  name: string
}

export interface ElementReference {
  id: string
  name: string
}

export interface UnmitigatedExposure {
  elementId: string
  elementName: string
  exposureId: string
  exposureName: string
  attackTechniques: MitreReference[]
  recommendedMitigations: MitreReference[]
}

export interface UnaddressableExposure {
  elementId: string
  elementName: string
  exposureId: string
  exposureName: string
  attackTechniques: MitreReference[]
  mitreMitigations: MitreReference[]
}

export interface RecommendedControl {
  controlId?: string
  controlName?: string
  controlClassId: string
  controlClassName: string
  d3fendTechniques: MitreReference[]
  addressesCount: number
  elementsAffected: ElementReference[]
}

export interface CoverageSummary {
  totalExposures: number
  mitigated: number
  unmitigated: number
  unaddressable: number
  configuredCoverage: number
  noMitreChain: number
  coveragePct: number
}

export interface ControlGapsResult {
  unmitigatedExposures: UnmitigatedExposure[]
  unaddressableExposures: UnaddressableExposure[]
  recommendedControls: RecommendedControl[]
  coverageSummary: CoverageSummary
}

// Control Candidate Ranking

export interface ControlClassFit {
  classId: string
  className: string
  moduleId: string
  moduleName: string
  compatible: boolean
  countermeasureCount: number
}

export interface ControlCandidate {
  controlId: string
  controlName: string
  classes: ControlClassFit[]
  totalCountermeasures: number
  assignedElementIds: string[]
}


// Analysis

export interface Analysis extends Element {
  id?: string
  name?: string
  description?: string
  type?: string
  category?: string
  status?: AnalysisStatus
  analysisClass?: AnalysisClass
  model?: Model
  component?: Element
  dataFlow?: Element
  securityBoundary?: Element
  control?: Element
  data?: Element
  element?: Element
}

export interface AnalysisSession {
  sessionId: string;
}

export interface AnalysisStatus {
  createdAt: string;
  updatedAt: string;
  status: string;
  // True once a run has completed successfully and a viewable result exists.
  // Optional so modules that have not implemented it still type-check; the
  // GraphQL status resolver defaults it to false to satisfy the non-null field.
  hasDocument?: boolean;
  interrupts: object;
  messages: object[];
  metadata: object;
};

export interface AnalysisEvents {
  analysisResponse: {
    analysisResponse: any;
    sessionId: string;
  };
  [event: string]: unknown;
}

export interface AnalysisClass extends Element {
  id: string
  name?: string
  description?: string
  type?: string
  category?: string
  /** The module that provides the class, where the query selects it */
  module?: Module
}

// ============================================================================
// Disposition surface
// String-literal-union types mirror the existing `createdBy: 'SYSTEM' | 'USER'`
// convention. The GraphQL schema-side enums are DispositionKind / DispositionErrorCode.
// ============================================================================

export type DispositionKind =
  | 'NOT_APPLICABLE'
  | 'FALSE_POSITIVE'
  | 'COMPENSATING_CONTROL'
  | 'RISK_ACCEPTED'
  | 'WAIVED'
  | 'SUPERSEDED'
  // The one kind that keeps a finding LIVE (reviewed + confirmed real), not muted.
  | 'AFFIRMED'

export type DispositionErrorCode =
  | 'VALIDATION_ERROR'
  | 'EXPOSURE_NOT_FOUND'
  | 'DATABASE_ERROR'

/**
 * Result envelope returned by the disposeExposure and clearDisposition mutations.
 * On success, errorCode / errorMessage are null and the disposition-* fields
 * echo the state landed on the Exposure (cleared → all five null). On failure,
 * success = false, errorCode set, no graph change persisted.
 */
export interface DispositionMutationResult {
  success: boolean
  exposureId: string
  dispositionKind: DispositionKind | null
  dispositionReason: string | null
  dispositionedBy: string | null
  dispositionedAt: string | null
  dispositionStale: boolean | null
  errorCode: DispositionErrorCode | null
  errorMessage: string | null
}

// ============================================================================
// matchMitreTechniques surface
// MitreMatchType is distinct from the existing matchClasses MatchType enum
// (which uses lowercase values like `exact_name` / `fuzzy_name`). MITRE
// matching cascades through id / name / description / vector tiers.
// ============================================================================

export type MitreKind =
  | 'ATTACK_TECHNIQUE'
  | 'DEFEND_TECHNIQUE'
  | 'ATTACK_MITIGATION'
  | 'ATLAS_TECHNIQUE'
  | 'ATLAS_MITIGATION'

export type MitreMatchType =
  | 'EXACT_ID'
  | 'PREFIX_ID'
  | 'NAME_MATCH'
  | 'DESCRIPTION_MATCH'
  | 'VECTOR_SIMILARITY'

export type VectorDisabledReason =
  | 'EMBEDDING_DISABLED'
  | 'NO_VECTORS'
  | 'MODEL_MISMATCH'
  | 'EMBEDDER_BUSY'

/** Single query as part of a MatchMitreTechniquesInput.queries batch. */
export interface TechniqueQueryInput {
  query: string
}

/** Input envelope for the matchMitreTechniques query. */
export interface MatchMitreTechniquesInput {
  queries: TechniqueQueryInput[]
  kind: MitreKind
  /** Per-query result cap. Clamped server-side to [1, 50]; default 3. */
  topN?: number
}

/** A single MITRE candidate. Uniform shape across the MitreKind values. */
export interface MitreCandidate {
  /** T1003 / T1003.001 / D3-PMAD / M1041 / AML.T0051 / AML.M0015. */
  mitreId: string
  name: string
  description?: string | null
  /** Tactic name in the candidate's own framework (ATT&CK, ATLAS or D3FEND); null for mitigations. */
  tactic?: string | null
  /** 0-based matrix position of `tactic` (ATT&CK, ATLAS); null for D3FEND and mitigations. */
  tacticOrder?: number | null
  kind: MitreKind
  matchType: MitreMatchType
  /** Populated for VECTOR_SIMILARITY; null for the deterministic tiers. */
  similarityScore?: number | null
}

/** Candidate list returned for a single TechniqueQueryInput. */
export interface TechniqueQueryMatch {
  /** Echoes the input query string so clients can correlate batched results. */
  query: string
  candidates: MitreCandidate[]
}

/** Result envelope returned by the matchMitreTechniques query. */
export interface MatchMitreTechniquesResult {
  matches: TechniqueQueryMatch[]
  unmatched: string[]
  vectorAvailable: boolean
  /** When vectorAvailable is false, names the specific reason. Null when true. */
  vectorDisabledReason?: VectorDisabledReason | null
}