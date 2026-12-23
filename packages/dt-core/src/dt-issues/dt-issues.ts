/**
 * The issue service's client: one method per GraphQL field, and every failure told apart by its `extensions.code`,
 * which reaches the client in production while the message does not. Reads never use the cache (a stale answer would
 * hide a revision) and writes are never retried.
 */
import * as Apollo from '@apollo/client'
import type {
  IssueChanges,
  IssueClassRecord,
  IssueDetail,
  IssueInput,
  IssueLinkTarget,
  IssueListAnswer,
  IssueModelDeleteCount,
  IssueRequestErrorCode,
  IssueRev,
  IssueStatusChange,
} from '../interfaces/issues-interface.js'
import { graphQLErrorCodes } from '../dt-utils/bounded-query.js'
import { ISSUE_ERROR_CODES } from './issues.js'
import {
  ISSUE_ADD_NOTE,
  ISSUE_CLASSES,
  ISSUE_CLOSE_AS_DUPLICATES,
  ISSUE_CREATE,
  ISSUE_DELETE,
  ISSUE_DELETE_NOTE,
  ISSUE_DETAIL,
  ISSUE_LINK,
  ISSUE_LINK_TARGETS,
  ISSUE_LIST,
  ISSUE_MODEL_DELETE_COUNT,
  ISSUE_SET_STATUS,
  ISSUE_UNLINK,
  ISSUE_UPDATE,
  ISSUE_UPDATE_NOTE,
} from './dt-issues-gql.js'

const MAX_MESSAGE_LENGTH = 1000

/** The codes a failure keeps as they are; any other code reads as UNKNOWN. */
const KEPT_CODES: readonly string[] = [
  ...Object.values(ISSUE_ERROR_CODES),
  'FORBIDDEN',
  'UNAUTHENTICATED',
  'GRAPHQL_VALIDATION_FAILED',
]

/** Why an issue request failed. Callers branch on `code`; the message is for the console only. */
export class IssueRequestError extends Error {
  readonly name = 'IssueRequestError' as const

  constructor(readonly code: IssueRequestErrorCode, message: string) {
    super(message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : message)
  }
}

/** The first code it keeps, UNKNOWN for another code, NETWORK for none. */
function codeOf(error: unknown): IssueRequestErrorCode {
  const codes = graphQLErrorCodes(error)
  const kept = codes.find((code) => KEPT_CODES.includes(code))
  if (kept) return kept as IssueRequestErrorCode
  return codes.length > 0 || Apollo.CombinedGraphQLErrors.is(error) ? 'UNKNOWN' : 'NETWORK'
}

const toRequestError = (error: unknown): IssueRequestError =>
  new IssueRequestError(codeOf(error), String((error as { message?: unknown } | null)?.message ?? 'request failed'))

type Variables = Record<string, unknown>
type Response = { data?: unknown; error?: unknown }

export class DtIssues {
  private apolloClient: Apollo.ApolloClient

  constructor(apolloClient: Apollo.ApolloClient) {
    this.apolloClient = apolloClient
  }

  /** The answer of the request's one field; undefined when the server gave none. */
  private async send(request: () => Promise<unknown>, field: string): Promise<unknown> {
    let response: Response
    try {
      response = (await request()) as Response
    } catch (error) {
      throw toRequestError(error)
    }
    if (response.error) throw toRequestError(response.error)
    return (response.data as Variables | null | undefined)?.[field]
  }

  private query(query: Apollo.DocumentNode, variables: Variables, field: string): Promise<unknown> {
    return this.send(() => this.apolloClient.query({ query, variables, fetchPolicy: 'no-cache' }), field)
  }

  private mutate(mutation: Apollo.DocumentNode, variables: Variables, field: string): Promise<unknown> {
    return this.send(() => this.apolloClient.mutate({ mutation, variables, fetchPolicy: 'no-cache' }), field)
  }

  private async mutateBoolean(mutation: Apollo.DocumentNode, variables: Variables, field: string): Promise<boolean> {
    const answer = await this.mutate(mutation, variables, field)
    if (typeof answer !== 'boolean') throw new IssueRequestError('BAD_ANSWER', `${field} gave no answer`)
    return answer
  }

  /** Issues, unfinished first, then the last changed; of one model when `modelId` is given. */
  list = async (modelId?: string): Promise<IssueListAnswer> => {
    const answer = await this.query(ISSUE_LIST, modelId ? { modelId } : {}, 'issueList')
    if (!answer) throw new IssueRequestError('BAD_ANSWER', 'the issue list is missing')
    return answer as IssueListAnswer
  }

  /** One issue with its log; null when there is none. */
  detail = async (id: string): Promise<IssueDetail | null> => {
    const answer = await this.query(ISSUE_DETAIL, { id }, 'issueDetail')
    if (answer === undefined) throw new IssueRequestError('BAD_ANSWER', 'the issue is missing')
    return answer as IssueDetail | null
  }

  /** The classes an issue can be of, each with the template of its own fields. */
  classes = async (): Promise<IssueClassRecord[]> => {
    const answer = await this.query(ISSUE_CLASSES, {}, 'issueClasses')
    if (!answer) throw new IssueRequestError('BAD_ANSWER', 'the issue classes are missing')
    return (answer as (Omit<IssueClassRecord, 'module'> & { module: IssueClassRecord['module'][] })[]).map((cls) => ({
      ...cls,
      module: cls.module[0] ?? null,
    }))
  }

  /** What a link to each id would record; an id that names nothing is left out. */
  linkTargets = async (ids: string[]): Promise<IssueLinkTarget[]> => {
    const answer = await this.query(ISSUE_LINK_TARGETS, { ids }, 'issueLinkTargets')
    if (!answer) throw new IssueRequestError('BAD_ANSWER', 'the link targets are missing')
    return answer as IssueLinkTarget[]
  }

  /** How many issues deleting the model would delete with it. */
  modelDeleteCount = async (modelId: string): Promise<IssueModelDeleteCount> => {
    const answer = await this.query(ISSUE_MODEL_DELETE_COUNT, { modelId }, 'issueModelDeleteCount')
    const { total, unfinished } = (answer ?? {}) as Partial<IssueModelDeleteCount>
    if (typeof total !== 'number' || typeof unfinished !== 'number') throw new IssueRequestError('BAD_ANSWER', 'the count is missing')
    return answer as IssueModelDeleteCount
  }

  /** The new issue's id. An unknown class or target refuses the whole create. */
  create = async (input: IssueInput): Promise<string> => {
    const id = await this.mutate(ISSUE_CREATE, { input }, 'issueCreate')
    if (typeof id !== 'string') throw new IssueRequestError('BAD_ANSWER', 'the new issue has no id')
    return id
  }

  /** false for a stale revision, a lost race or an issue that does not exist. */
  update = async (id: string, expectedRev: number, changes: IssueChanges): Promise<boolean> =>
    this.mutateBoolean(ISSUE_UPDATE, { id, expectedRev, input: changes }, 'issueUpdate')

  /** Replaces the reason and the note too. false for a stale revision, a lost race or an issue that does not exist. */
  setStatus = async (id: string, expectedRev: number, change: IssueStatusChange): Promise<boolean> =>
    this.mutateBoolean(ISSUE_SET_STATUS, { id, expectedRev, ...change }, 'issueSetStatus')

  /**
   * Closes the issues as duplicates of the one that stays, all or none. false when one of them has another revision or
   * does not exist, or for a lost race.
   */
  closeAsDuplicates = async (survivorId: string, duplicates: IssueRev[]): Promise<boolean> =>
    this.mutateBoolean(ISSUE_CLOSE_AS_DUPLICATES, { survivorId, duplicates }, 'issueCloseAsDuplicates')

  /** Deletes the issue with its links and log. false for a stale revision, a lost race or an issue that does not exist. */
  delete = async (id: string, expectedRev: number): Promise<boolean> =>
    this.mutateBoolean(ISSUE_DELETE, { id, expectedRev }, 'issueDelete')

  /** false when the issue does not exist. An unknown target refuses the whole call. */
  link = async (id: string, targetIds: string[]): Promise<boolean> =>
    this.mutateBoolean(ISSUE_LINK, { id, targetIds }, 'issueLink')

  /** false when the issue has no such link. */
  unlink = async (id: string, linkId: string): Promise<boolean> =>
    this.mutateBoolean(ISSUE_UNLINK, { id, linkId }, 'issueUnlink')

  /** The new note's id; null when the issue does not exist. */
  addNote = async (id: string, text: string): Promise<string | null> => {
    const entryId = await this.mutate(ISSUE_ADD_NOTE, { id, text }, 'issueAddNote')
    if (entryId !== null && typeof entryId !== 'string') throw new IssueRequestError('BAD_ANSWER', 'the new note has no id')
    return entryId
  }

  /** false when there is no such note of the user's own. */
  updateNote = async (id: string, entryId: string, text: string): Promise<boolean> =>
    this.mutateBoolean(ISSUE_UPDATE_NOTE, { id, entryId, text }, 'issueUpdateNote')

  /** false when there is no such note of the user's own. */
  deleteNote = async (id: string, entryId: string): Promise<boolean> =>
    this.mutateBoolean(ISSUE_DELETE_NOTE, { id, entryId }, 'issueDeleteNote')
}
