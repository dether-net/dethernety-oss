/**
 * The platform risk register's client: one method per GraphQL field, the JSON answers parsed and checked at the top
 * level, and every failure told apart by its `extensions.code`, which reaches the client in production while the
 * message does not. Reads never use the cache (a stale answer would hide a revision) and writes are never retried.
 */
import * as Apollo from '@apollo/client'
import type {
  RiskCreateInput,
  RiskRegisterAllAnswer,
  RiskRegisterErrorCode,
  RiskRow,
  RiskUpdateChanges,
} from '../interfaces/risk-register-interface.js'
import { graphQLErrorCodes } from '../dt-utils/bounded-query.js'
import { RISK_ERROR_CODES } from './risk-register.js'
import {
  RISK_REGISTER,
  RISK_REGISTER_ALL,
  RISK_REGISTER_CREATE,
  RISK_REGISTER_DELETE,
  RISK_REGISTER_LINK,
  RISK_REGISTER_RELINK,
  RISK_REGISTER_SET_STATUS,
  RISK_REGISTER_UNLINK,
  RISK_REGISTER_UPDATE,
} from './dt-risk-register-gql.js'

const MAX_MESSAGE_LENGTH = 1000

/** The codes a failure keeps as they are; any other code reads as UNKNOWN. */
const KEPT_CODES: readonly string[] = [
  ...Object.values(RISK_ERROR_CODES),
  'FORBIDDEN',
  'UNAUTHENTICATED',
  'GRAPHQL_VALIDATION_FAILED',
]

/** Why a register request failed. Callers branch on `code`; the message is for the console only. */
export class RiskRegisterRequestError extends Error {
  readonly name = 'RiskRegisterRequestError' as const

  constructor(readonly code: RiskRegisterErrorCode, message: string) {
    super(message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : message)
  }
}

/** The register's code for a failed request: the first code it keeps, UNKNOWN for another code, NETWORK for none. */
export function riskRegisterErrorCode(error: unknown): RiskRegisterErrorCode {
  const codes = graphQLErrorCodes(error)
  const kept = codes.find((code) => KEPT_CODES.includes(code))
  if (kept) return kept as RiskRegisterErrorCode
  if (codes.length > 0 || Apollo.CombinedGraphQLErrors.is(error)) return 'UNKNOWN'
  return 'NETWORK'
}

const toRequestError = (error: unknown): RiskRegisterRequestError =>
  error instanceof RiskRegisterRequestError
    ? error
    : new RiskRegisterRequestError(riskRegisterErrorCode(error), (error as { message?: unknown } | null)?.message ? String((error as Error).message) : 'request failed')

const badAnswer = (what: string) => new RiskRegisterRequestError('BAD_ANSWER', `the risk register answer is malformed: ${what}`)

type Obj = Record<string, unknown>
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isRiskShaped = (v: unknown): v is Obj => isObject(v) && typeof v.riskId === 'string' && typeof v.rev === 'number'

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') throw badAnswer('no answer')
  try {
    return JSON.parse(raw)
  } catch {
    throw badAnswer('no JSON')
  }
}

const isEvidenceShaped = (v: unknown): boolean => isObject(v) && Array.isArray(v.anchorIds)

/** One model's rows: an array of risks, each with a string id, a numeric revision and an evidence array. */
export function parseRiskRegister(raw: unknown): RiskRow[] {
  const rows = parseJson(raw)
  if (!Array.isArray(rows)) throw badAnswer('not an array')
  for (const row of rows) {
    if (!isRiskShaped(row)) throw badAnswer('a risk without an id or a revision')
    if (!Array.isArray(row.evidence)) throw badAnswer('a risk without an evidence list')
    if (!row.evidence.every(isEvidenceShaped)) throw badAnswer('evidence without its anchor ids')
  }
  return rows as unknown as RiskRow[]
}

/** The cross-model answer: `{ risks, truncated, limit }`, each risk with a string id and a numeric revision. */
export function parseRiskRegisterAll(raw: unknown): RiskRegisterAllAnswer {
  const answer = parseJson(raw)
  if (!isObject(answer)) throw badAnswer('not an object')
  if (!Array.isArray(answer.risks) || !answer.risks.every(isRiskShaped)) throw badAnswer('the risk list')
  if (typeof answer.truncated !== 'boolean' || typeof answer.limit !== 'number') throw badAnswer('truncated or limit')
  return answer as unknown as RiskRegisterAllAnswer
}

export class DtRiskRegister {
  private apolloClient: Apollo.ApolloClient

  constructor(apolloClient: Apollo.ApolloClient) {
    this.apolloClient = apolloClient
  }

  private async query(query: Apollo.DocumentNode, variables: Obj, field: string): Promise<unknown> {
    let response: { data?: unknown; error?: unknown }
    try {
      response = (await this.apolloClient.query({ query, variables, fetchPolicy: 'no-cache' })) as typeof response
    } catch (error) {
      throw toRequestError(error)
    }
    if (response.error && response.data == null) throw toRequestError(response.error)
    const data = response.data as Obj | null | undefined
    return data?.[field]
  }

  private async mutate(mutation: Apollo.DocumentNode, variables: Obj, field: string): Promise<unknown> {
    let response: { data?: unknown; error?: unknown }
    try {
      response = (await this.apolloClient.mutate({ mutation, variables })) as typeof response
    } catch (error) {
      throw toRequestError(error)
    }
    if (response.error) throw toRequestError(response.error)
    const data = response.data as Obj | null | undefined
    return data?.[field] ?? null
  }

  private async mutateBoolean(mutation: Apollo.DocumentNode, variables: Obj, field: string): Promise<boolean> {
    return (await this.mutate(mutation, variables, field)) === true
  }

  /** One model's register, every risk with its evidence. A model that does not exist reads as []. */
  read = async (modelId: string): Promise<RiskRow[]> =>
    parseRiskRegister(await this.query(RISK_REGISTER, { modelId }, 'riskRegister'))

  /** Risks across models, without their evidence; `modelIds` narrows the read, absent reads every model. */
  readAll = async (modelIds?: string[]): Promise<RiskRegisterAllAnswer> =>
    parseRiskRegisterAll(await this.query(RISK_REGISTER_ALL, modelIds ? { modelIds } : {}, 'riskRegisterAll'))

  /** The new risk's id; null when the model does not exist. */
  create = async (modelId: string, input: RiskCreateInput): Promise<string | null> => {
    const id = await this.mutate(RISK_REGISTER_CREATE, { modelId, input }, 'riskRegisterCreate')
    return typeof id === 'string' ? id : null
  }

  /** false for a stale revision, a lost race or a risk that does not exist. */
  update = async (riskId: string, expectedRev: number, changes: RiskUpdateChanges): Promise<boolean> =>
    this.mutateBoolean(RISK_REGISTER_UPDATE, { riskId, expectedRev, input: changes }, 'riskRegisterUpdate')

  /** false when the risk does not exist. */
  link = async (riskId: string, evidence: Record<string, unknown>): Promise<boolean> =>
    this.mutateBoolean(RISK_REGISTER_LINK, { riskId, evidence }, 'riskRegisterLink')

  /** false when the risk does not exist or carries no such key. */
  unlink = async (riskId: string, evidenceKey: string): Promise<boolean> =>
    this.mutateBoolean(RISK_REGISTER_UNLINK, { riskId, evidenceKey }, 'riskRegisterUnlink')

  /** false when the risk does not exist, carries no such key, or changed meanwhile. */
  relink = async (riskId: string, evidence: Record<string, unknown>): Promise<boolean> =>
    this.mutateBoolean(RISK_REGISTER_RELINK, { riskId, evidence }, 'riskRegisterRelink')

  /** false for a stale revision, a lost race or a risk that does not exist. */
  setStatus = async (riskId: string, status: 'open' | 'closed', expectedRev: number): Promise<boolean> =>
    this.mutateBoolean(RISK_REGISTER_SET_STATUS, { riskId, status, expectedRev }, 'riskRegisterSetStatus')

  /** false for a stale revision, a lost race or a risk that does not exist. */
  delete = async (riskId: string, expectedRev: number): Promise<boolean> =>
    this.mutateBoolean(RISK_REGISTER_DELETE, { riskId, expectedRev }, 'riskRegisterDelete')
}
