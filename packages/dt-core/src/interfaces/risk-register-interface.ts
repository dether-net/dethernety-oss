/**
 * The platform risk register as its GraphQL fields answer and accept it: the rows `riskRegister` and
 * `riskRegisterAll` return (each a JSON string), and the inputs the mutations take. Types only; the vocabularies and
 * caps are in `risk-register.ts`, served as the `risk-register` subpath.
 */

export type RiskLikelihood = 'RARE' | 'POSSIBLE' | 'LIKELY' | 'ALMOST_CERTAIN'
export type RiskImpact = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type RiskTreatment = 'undecided' | 'accept' | 'mitigate' | 'transfer' | 'avoid'
export type RiskStatus = 'open' | 'closed'

/** The live state of evidence the platform judges itself (keys `element:` and `exposure:`). */
export interface RiskEvidenceLive {
  state: 'present' | 'gone' | 'dispositioned'
  /** Set whenever the exposure carries a disposition, AFFIRMED included. */
  disposition: { kind: string; by: string | null; at: string | null } | null
}

/** One evidence key of a risk, as the per-model read returns it. */
export interface RiskEvidenceRow {
  evidenceKey: string
  /** The key's kind (the text before the first ':'); null when the key has none. */
  kind: string | null
  /** 'platform', a module's name, or null for evidence stored without one (an unknown source). */
  source: string | null
  /** '' when none was stored. */
  label: string
  /** '' when none was stored. */
  evidenceSentence: string
  linkedBy: string | null
  linkedAt: string | null
  /** The ids of the key's anchors other than the model, deduplicated and sorted. */
  anchorIds: string[]
  /** Exposure evidence the platform judges: the exposure's score when it was linked. */
  scoreAtLink?: number | null
  /** Evidence the platform judges: what it points at now. */
  live?: RiskEvidenceLive
  /** Module-judged evidence: every other stored value, flat and as stored. */
  [moduleValue: string]: unknown
}

/** The fields every risk row carries. */
export interface RiskFields {
  riskId: string
  modelId: string
  modelName: string | null
  refId: string | null
  causeText: string
  eventText: string
  impactText: string
  origin: string | null
  assessedLikelihood: RiskLikelihood | null
  assessedImpact: RiskImpact | null
  owner: string | null
  reviewBy: string | null
  notes: string | null
  treatment: RiskTreatment
  treatmentPlan: string | null
  treatmentDue: string | null
  treatmentSetBy: string | null
  treatmentSetAt: string | null
  status: RiskStatus
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
  rev: number
}

/** A risk with its evidence, from `riskRegister(modelId)`. */
export interface RiskRow extends RiskFields {
  /** One row per key, ordered by key. */
  evidence: RiskEvidenceRow[]
}

export interface RiskEvidenceSummary {
  /** Evidence rows (distinct keys). */
  total: number
  /** Per stored source, 'platform' included. */
  bySource: Record<string, number>
  /** Rows whose evidence has no source. */
  unknownSource: number
  /** Platform-judged rows only. */
  live: { present: number; gone: number; dispositioned: number }
}

/** A risk without its evidence, from `riskRegisterAll`. */
export interface RiskSummaryRow extends RiskFields {
  evidenceSummary: RiskEvidenceSummary
}

/** The answer of `riskRegisterAll(modelIds)`. */
export interface RiskRegisterAllAnswer {
  risks: RiskSummaryRow[]
  /** Whether there were more risks than `limit`. */
  truncated: boolean
  limit: number
}

/** Evidence the platform judges: the key alone. The platform reads the name, score and anchors itself. */
export interface RiskNativeEvidenceInput {
  evidenceKey: string
}

/** `riskRegisterCreate`'s input. A field left out is not set; the server stamps ids, revisions and who/when. */
export interface RiskCreateInput {
  causeText: string
  eventText: string
  impactText: string
  origin: string
  assessedLikelihood?: RiskLikelihood | null
  assessedImpact?: RiskImpact | null
  owner?: string | null
  reviewBy?: string | null
  notes?: string | null
  treatment?: RiskTreatment
  treatmentPlan?: string | null
  treatmentDue?: string | null
  refIdPrefix?: string
  evidence?: RiskNativeEvidenceInput | Record<string, unknown>
}

/** `riskRegisterUpdate`'s input: the keys to change; null clears an optional field. */
export interface RiskUpdateChanges {
  causeText?: string
  eventText?: string
  impactText?: string
  assessedLikelihood?: RiskLikelihood | null
  assessedImpact?: RiskImpact | null
  owner?: string | null
  reviewBy?: string | null
  notes?: string | null
  treatment?: RiskTreatment
  treatmentPlan?: string | null
  treatmentDue?: string | null
  refId?: string
}

/**
 * Why a register request failed: a register refusal (`RISK_*`), an authorization or schema answer, a transport failure
 * with no code (`NETWORK`), an answer of the wrong shape (`BAD_ANSWER`), or any other code (`UNKNOWN`).
 */
export type RiskRegisterErrorCode =
  | 'RISK_INPUT_INVALID'
  | 'RISK_EVIDENCE_UNJUDGED'
  | 'RISK_EVIDENCE_REFUSED'
  | 'RISK_ANCHOR_NOT_FOUND'
  | 'RISK_REFID_COLLISION'
  | 'FORBIDDEN'
  | 'UNAUTHENTICATED'
  | 'GRAPHQL_VALIDATION_FAILED'
  | 'NETWORK'
  | 'BAD_ANSWER'
  | 'UNKNOWN'
