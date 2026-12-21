/**
 * The hidden-edges module's candidate query: bounded in time and size, its answer parsed and checked at the top
 * level (the contract asked, its exact keys, a candidate list) and its refusal checked in full. The candidates are
 * untrusted and left to the caller, which checks them against its own context.
 */
import * as Apollo from '@apollo/client'
import type {
  HiddenEdgeCandidateAnswer,
  HiddenEdgeCandidateContract,
  HiddenEdgeCandidateLimits,
  HiddenEdgeCandidateOptions,
  HiddenEdgeCandidateRefusal,
  HiddenEdgeCandidateReply,
  HiddenEdgeReadErrorCode,
  HiddenEdgeRefusalCode,
} from '../interfaces/hidden-edge-candidate-interface.js'
import { graphQLErrorCodes, queryWithin } from '../dt-utils/bounded-query.js'
import { HIDDEN_EDGE_CANDIDATES } from './dt-hidden-edges-gql.js'

/** The candidate query's default bounds: 40 s (the module's own deadline is 25 s under the platform's 30 s), 1 MiB. */
export const HIDDEN_EDGE_CANDIDATE_LIMITS: Readonly<HiddenEdgeCandidateLimits> = Object.freeze({ timeoutMs: 40_000, answerChars: 1024 * 1024 })

/** The codes a module refusal may carry. */
export const HIDDEN_EDGE_REFUSAL_CODES: readonly HiddenEdgeRefusalCode[] = Object.freeze(['model_not_found', 'model_too_large', 'options_invalid', 'busy', 'deadline'])

/** Why the candidate query gave no answer. */
export class HiddenEdgeReadError extends Error {
  constructor(readonly code: HiddenEdgeReadErrorCode, message: string) {
    super(message)
    this.name = 'HiddenEdgeReadError'
  }
}

const EXPLAINED_KEYS = ['contract', 'module', 'version', 'table_hash', 'regime', 'mode', 'candidates', 'counts', 'rationale', 'limits']
/** Contract 3 adds keys inside the candidates only, which the caller checks. */
const ANSWER_KEYS: Record<HiddenEdgeCandidateContract, readonly string[]> = {
  1: ['contract', 'module', 'version', 'table_hash', 'regime', 'candidates', 'counts'],
  2: EXPLAINED_KEYS,
  3: EXPLAINED_KEYS,
}
const REFUSAL_KEYS: readonly string[] = ['contract', 'module', 'version', 'refusal']

type Obj = Record<string, unknown>
const objectOf = (v: unknown): Obj | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const own = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const exactKeys = (o: Obj, required: readonly string[], optional: readonly string[] = []) =>
  required.every((k) => own(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k))

const bad = (what: string) => new HiddenEdgeReadError('bad_answer', `the hidden-edges answer is malformed: ${what}`)

function isRefusal(a: Obj): boolean {
  const r = objectOf(a.refusal)
  return (
    exactKeys(a, REFUSAL_KEYS) &&
    typeof a.module === 'string' &&
    typeof a.version === 'string' &&
    r !== null &&
    exactKeys(r, ['code'], ['detail']) &&
    (HIDDEN_EDGE_REFUSAL_CODES as readonly unknown[]).includes(r.code) &&
    (r.detail === undefined || typeof r.detail === 'string')
  )
}

export class DtHiddenEdges {
  private apolloClient: Apollo.ApolloClient

  constructor(apolloClient: Apollo.ApolloClient) {
    this.apolloClient = apolloClient
  }

  /**
   * Ask the hidden-edges module for the model's candidates, in the contract `options.contract` names (1 when absent).
   * Returns the parsed answer, or the module's refusal (in contract 1 or the contract asked); rejects with a
   * `HiddenEdgeReadError` otherwise.
   * @param modelId - The model's ID
   * @param options - The query's options, sent as JSON
   * @param limits - The deadline and the answer's size bound (default 40 s and 1 MiB)
   */
  candidates = async (
    modelId: string,
    options: HiddenEdgeCandidateOptions = {},
    limits: HiddenEdgeCandidateLimits = HIDDEN_EDGE_CANDIDATE_LIMITS,
  ): Promise<HiddenEdgeCandidateReply> => {
    const asked: HiddenEdgeCandidateContract = options.contract ?? 1
    let data: { hiddenEdgeCandidates?: unknown } | undefined
    try {
      const result = await queryWithin<{ hiddenEdgeCandidates?: unknown }>(
        this.apolloClient,
        { query: HIDDEN_EDGE_CANDIDATES, variables: { modelId, options: JSON.stringify(options) } },
        limits.timeoutMs,
        () => new HiddenEdgeReadError('read_timed_out', 'the hidden-edges module did not answer in time'),
      )
      data = result.data
    } catch (error) {
      if (error instanceof HiddenEdgeReadError) throw error
      const codes = graphQLErrorCodes(error)
      // Only a schema without the field refuses a valid document at validation: the module is not loaded.
      if (codes.includes('GRAPHQL_VALIDATION_FAILED')) throw new HiddenEdgeReadError('module_not_loaded', 'the platform has no hidden-edges module')
      if (codes.includes('UNAUTHENTICATED')) throw new HiddenEdgeReadError('session_refused', 'the platform refused the session')
      throw new HiddenEdgeReadError('module_failed', `the candidate query failed${codes[0] ? ` (${codes[0]})` : ''}`)
    }
    const raw = data?.hiddenEdgeCandidates
    if (typeof raw !== 'string') throw new HiddenEdgeReadError('module_failed', 'the hidden-edges module returned no answer')
    if (raw.length > limits.answerChars) throw new HiddenEdgeReadError('answer_too_large', `the hidden-edges answer is over ${limits.answerChars} characters`)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw bad('no JSON')
    }
    const a = objectOf(parsed)
    if (!a) throw bad('no object')
    // A module that cannot parse the options refuses in contract 1, so a refusal is read in 1 or the contract asked.
    if (own(a, 'refusal') && (a.contract === 1 || a.contract === asked)) {
      if (!isRefusal(a)) throw bad('the refusal')
      return a as unknown as HiddenEdgeCandidateRefusal
    }
    if (a.contract !== asked) throw new HiddenEdgeReadError('contract_mismatch', `the answer is not in contract ${asked}`)
    if (!exactKeys(a, ANSWER_KEYS[asked])) throw bad(`missing or unknown keys for contract ${asked}`)
    if (!Array.isArray(a.candidates)) throw bad('no candidate list')
    return a as unknown as HiddenEdgeCandidateAnswer
  }
}
