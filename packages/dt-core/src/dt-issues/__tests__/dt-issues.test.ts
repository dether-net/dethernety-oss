/**
 * The issue client: the documents and variables it sends, what it answers, and the code every failure carries; and the
 * rule for a settled exposure.
 */
import { describe, it, expect, vi } from 'vitest'
import * as Apollo from '@apollo/client'
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors'

import { DtIssues, IssueRequestError } from '../dt-issues.js'
import * as documents from '../dt-issues-gql.js'
import { ISSUE_ERROR_CODES, isExposureLinkSettled } from '../issues.js'

const harness = () => {
  const query = vi.fn()
  const mutate = vi.fn()
  return { dt: new DtIssues({ query, mutate } as unknown as Apollo.ApolloClient), query, mutate }
}

const graphQLError = (code?: string) =>
  new CombinedGraphQLErrors({ errors: [{ message: 'refused', ...(code ? { extensions: { code } } : {}) }] })

const codeOf = async (p: Promise<unknown>) => {
  const error = await p.then(() => undefined, (e: unknown) => e)
  expect(error).toBeInstanceOf(IssueRequestError)
  return (error as IssueRequestError).code
}

describe('DtIssues reads', () => {
  it('never uses the cache, and sends modelId only when given', async () => {
    const { dt, query } = harness()
    const answer = { issues: [], truncated: false, limit: 2000 }
    query.mockResolvedValue({ data: { issueList: answer } })
    expect(await dt.list()).toEqual(answer)
    await dt.list('m-1')
    expect(query.mock.calls.map((c) => c[0])).toEqual([
      { query: documents.ISSUE_LIST, variables: {}, fetchPolicy: 'no-cache' },
      { query: documents.ISSUE_LIST, variables: { modelId: 'm-1' }, fetchPolicy: 'no-cache' },
    ])
  })

  it('reads one issue, null for none, the link targets, and what goes with a model', async () => {
    const { dt, query } = harness()
    query.mockResolvedValueOnce({ data: { issueDetail: null } })
    expect(await dt.detail('i-1')).toBeNull()
    query.mockResolvedValueOnce({ data: { issueLinkTargets: [{ id: 'c' }] } })
    expect(await dt.linkTargets(['c'])).toEqual([{ id: 'c' }])
    query.mockResolvedValueOnce({ data: { issueModelDeleteCount: { total: 3, unfinished: 1 } } })
    expect(await dt.modelDeleteCount('m-1')).toEqual({ total: 3, unfinished: 1 })
    expect(query.mock.calls.map((c) => c[0].variables)).toEqual([{ id: 'i-1' }, { ids: ['c'] }, { modelId: 'm-1' }])
  })

  it('reads the classes with their templates, each with its one module', async () => {
    const { dt, query } = harness()
    const cls = { id: 'c', name: 'C', description: null, category: 'General', template: '{"schema":{}}' }
    query.mockResolvedValue({
      data: { issueClasses: [{ ...cls, module: [{ id: 'm', name: 'M' }] }, { ...cls, id: 'd', template: '', module: [] }] },
    })
    expect(await dt.classes()).toEqual([
      { ...cls, module: { id: 'm', name: 'M' } },
      { ...cls, id: 'd', template: '', module: null },
    ])
    expect(query).toHaveBeenCalledWith({ query: documents.ISSUE_CLASSES, variables: {}, fetchPolicy: 'no-cache' })
  })

  it('reads a missing answer as BAD_ANSWER', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: undefined })
    for (const read of [dt.list(), dt.detail('i'), dt.classes(), dt.linkTargets(['c']), dt.modelDeleteCount('m')]) {
      expect(await codeOf(read)).toBe('BAD_ANSWER')
    }
    for (const issueModelDeleteCount of [{ total: 3 }, { total: null, unfinished: 0 }, { total: 3, unfinished: '1' }]) {
      query.mockResolvedValue({ data: { issueModelDeleteCount } })
      expect(await codeOf(dt.modelDeleteCount('m'))).toBe('BAD_ANSWER')
    }
  })
})

describe('DtIssues writes', () => {
  it('sends each mutation once, with its variables', async () => {
    const { dt, mutate } = harness()
    const fields = ['issueUpdate', 'issueSetStatus', 'issueLink', 'issueUnlink', 'issueUpdateNote', 'issueDeleteNote', 'issueCloseAsDuplicates', 'issueDelete']
    mutate.mockResolvedValue({ data: { ...Object.fromEntries(fields.map((f) => [f, true])), issueCreate: 'i-9', issueAddNote: 'e-9' } })
    const input = { classId: 'c', name: 'n', targetIds: ['x'] }
    expect(await dt.create(input)).toBe('i-9')
    expect(await dt.update('i', 3, { owner: null })).toBe(true)
    expect(await dt.setStatus('i', 3, { status: 'closed', closeReason: 'wont_do', note: 'why' })).toBe(true)
    expect(await dt.setStatus('i', 4, { status: 'open' })).toBe(true)
    expect(await dt.link('i', ['x'])).toBe(true)
    expect(await dt.unlink('i', 'l')).toBe(true)
    expect(await dt.addNote('i', 't')).toBe('e-9')
    expect(await dt.updateNote('i', 'e', 't')).toBe(true)
    expect(await dt.deleteNote('i', 'e')).toBe(true)
    expect(await dt.closeAsDuplicates('s', [{ id: 'i', expectedRev: 2 }])).toBe(true)
    expect(await dt.delete('i', 3)).toBe(true)
    expect(mutate.mock.calls.map((c) => [c[0].mutation, c[0].variables])).toEqual([
      [documents.ISSUE_CREATE, { input }],
      [documents.ISSUE_UPDATE, { id: 'i', expectedRev: 3, input: { owner: null } }],
      [documents.ISSUE_SET_STATUS, { id: 'i', expectedRev: 3, status: 'closed', closeReason: 'wont_do', note: 'why' }],
      [documents.ISSUE_SET_STATUS, { id: 'i', expectedRev: 4, status: 'open' }],
      [documents.ISSUE_LINK, { id: 'i', targetIds: ['x'] }],
      [documents.ISSUE_UNLINK, { id: 'i', linkId: 'l' }],
      [documents.ISSUE_ADD_NOTE, { id: 'i', text: 't' }],
      [documents.ISSUE_UPDATE_NOTE, { id: 'i', entryId: 'e', text: 't' }],
      [documents.ISSUE_DELETE_NOTE, { id: 'i', entryId: 'e' }],
      [documents.ISSUE_CLOSE_AS_DUPLICATES, { survivorId: 's', duplicates: [{ id: 'i', expectedRev: 2 }] }],
      [documents.ISSUE_DELETE, { id: 'i', expectedRev: 3 }],
    ])
  })

  it('gives false and null as answered: a stale revision, and a note on an unknown issue', async () => {
    const { dt, mutate } = harness()
    mutate.mockResolvedValue({ data: { issueAddNote: null, issueLink: false } })
    expect(await dt.addNote('i', 't')).toBeNull()
    expect(await dt.link('i', ['x'])).toBe(false)
  })

  it.each([[undefined], [null], [{}], [{ issueUpdate: null, issueSetStatus: 'true', issueLink: 1, issueUnlink: null, issueAddNote: 1, issueCreate: null }]])('reads the answer %j as BAD_ANSWER', async (data) => {
    const { dt, mutate } = harness()
    mutate.mockResolvedValue({ data })
    const writes = [
      dt.create({ classId: 'c', name: 'n' }),
      dt.update('i', 0, { name: 'n' }),
      dt.setStatus('i', 0, { status: 'open' }),
      dt.link('i', ['x']),
      dt.unlink('i', 'l'),
      dt.addNote('i', 't'),
      dt.updateNote('i', 'e', 't'),
      dt.deleteNote('i', 'e'),
      dt.closeAsDuplicates('s', [{ id: 'i', expectedRev: 0 }]),
      dt.delete('i', 0),
    ]
    for (const write of writes) expect(await codeOf(write)).toBe('BAD_ANSWER')
  })
})

describe('DtIssues failure codes', () => {
  it.each([...Object.values(ISSUE_ERROR_CODES), 'FORBIDDEN', 'UNAUTHENTICATED', 'GRAPHQL_VALIDATION_FAILED'])('keeps %s', async (code) => {
    const { dt, mutate, query } = harness()
    mutate.mockRejectedValue(graphQLError(code))
    expect(await codeOf(dt.link('i', ['x']))).toBe(code)
    query.mockResolvedValue({ data: undefined, error: graphQLError(code) })
    expect(await codeOf(dt.list())).toBe(code)
  })

  it('reads another code as UNKNOWN, a failure without one as NETWORK, and never retries', async () => {
    const { dt, mutate } = harness()
    mutate.mockRejectedValueOnce(graphQLError('INTERNAL_SERVER_ERROR'))
    expect(await codeOf(dt.unlink('i', 'l'))).toBe('UNKNOWN')
    mutate.mockRejectedValueOnce(graphQLError())
    expect(await codeOf(dt.unlink('i', 'l'))).toBe('UNKNOWN')
    mutate.mockRejectedValueOnce(new ServerError('502', { response: new Response('<html>', { status: 502 }), bodyText: '<html>' }))
    expect(await codeOf(dt.unlink('i', 'l'))).toBe('NETWORK')
    mutate.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await codeOf(dt.unlink('i', 'l'))).toBe('NETWORK')
    expect(mutate).toHaveBeenCalledTimes(4)
  })
})

describe('isExposureLinkSettled', () => {
  const link = (over: object) => ({ kind: 'exposure', state: 'dispositioned', dispositionKind: 'RISK_ACCEPTED', needsReview: false, ...over })

  it.each(['NOT_APPLICABLE', 'FALSE_POSITIVE', 'COMPENSATING_CONTROL', 'RISK_ACCEPTED'])('%s settles unless it is outdated', (dispositionKind) => {
    expect(isExposureLinkSettled(link({ dispositionKind }))).toBe(true)
    expect(isExposureLinkSettled(link({ dispositionKind, needsReview: true }))).toBe(false)
  })

  it('gone settles; present, affirmed, superseded and an unknown disposition do not', () => {
    expect(isExposureLinkSettled(link({ state: 'gone', dispositionKind: null }))).toBe(true)
    expect(isExposureLinkSettled(link({ state: 'present', dispositionKind: null }))).toBe(false)
    expect(isExposureLinkSettled(link({ state: 'present', dispositionKind: 'AFFIRMED' }))).toBe(false)
    expect(isExposureLinkSettled(link({ state: 'superseded', dispositionKind: 'SUPERSEDED' }))).toBe(false)
    expect(isExposureLinkSettled(link({ dispositionKind: null }))).toBe(false)
  })

  it('a link of another kind never is', () => {
    expect(isExposureLinkSettled(link({ kind: 'component', state: 'gone' }))).toBe(false)
  })
})
