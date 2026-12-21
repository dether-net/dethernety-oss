/** The answer contracts of the hidden-edges module's candidate query. */
export type HiddenEdgeCandidateContract = 1 | 2 | 3

/** One edge the module is asked to judge again. */
export interface HiddenEdgeCandidateRecheck {
  kind: string
  source: string
  target: string
  exposure_ids: readonly string[]
}

/** The `options` of the candidate query, sent as JSON. An absent `contract` asks for contract 1. */
export interface HiddenEdgeCandidateOptions {
  contract?: HiddenEdgeCandidateContract
  excluded?: readonly string[]
  include_pending?: boolean
  recheck?: readonly HiddenEdgeCandidateRecheck[]
}

/**
 * The module's answer, with its top-level keys checked: exactly the keys of the contract asked, and a candidate list.
 * The values inside are untrusted; the caller checks them against its own context.
 */
export interface HiddenEdgeCandidateAnswer {
  contract: HiddenEdgeCandidateContract
  module: unknown
  version: unknown
  table_hash: unknown
  regime: unknown
  candidates: unknown[]
  counts: unknown
  /** From contract 2 on */
  mode?: unknown
  /** From contract 2 on */
  rationale?: unknown
  /** From contract 2 on */
  limits?: unknown
}

/** Why the module refused the call. */
export type HiddenEdgeRefusalCode = 'model_not_found' | 'model_too_large' | 'options_invalid' | 'busy' | 'deadline'

/** The module's refusal, in contract 1 or in the contract asked. */
export interface HiddenEdgeCandidateRefusal {
  contract: HiddenEdgeCandidateContract
  module: string
  version: string
  refusal: { code: HiddenEdgeRefusalCode; detail?: string }
}

export type HiddenEdgeCandidateReply = HiddenEdgeCandidateAnswer | HiddenEdgeCandidateRefusal

/** How long the candidate query may take, and how long its answer may be (characters). */
export interface HiddenEdgeCandidateLimits {
  timeoutMs: number
  answerChars: number
}

/**
 * Why the candidate query gave no answer:
 * - `module_not_loaded`: the platform's schema has no candidate query;
 * - `session_refused`: the platform refused the session;
 * - `module_failed`: the query failed, or returned no answer;
 * - `read_timed_out`, `answer_too_large`: a bound was passed;
 * - `bad_answer`: the answer is no JSON, or its top-level shape or its refusal is malformed;
 * - `contract_mismatch`: the answer is in another contract than the one asked.
 */
export type HiddenEdgeReadErrorCode =
  | 'module_not_loaded'
  | 'session_refused'
  | 'module_failed'
  | 'read_timed_out'
  | 'answer_too_large'
  | 'bad_answer'
  | 'contract_mismatch'
