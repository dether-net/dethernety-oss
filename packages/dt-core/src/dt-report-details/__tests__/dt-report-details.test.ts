/**
 * The report details client: the documents and variables it sends, the shape a report reads (a key only when it holds
 * a value), and the server's code on every failure.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Apollo from '@apollo/client'
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors'

import { DtReportDetails } from '../dt-report-details.js'
import { REPORT_DETAILS, SET_REPORT_DETAILS, SUGGEST_REPORT_DETAILS } from '../dt-report-details-gql.js'
import { DtRequestError } from '../../dt-utils/errors.js'

const harness = () => {
  const query = vi.fn()
  const mutate = vi.fn()
  const dt = new DtReportDetails({ query, mutate } as unknown as Apollo.ApolloClient)
  return { dt, query, mutate }
}

const refused = (code: string) => new CombinedGraphQLErrors({ errors: [{ message: 'refused', extensions: { code } }] })

const failure = async (p: Promise<unknown>): Promise<DtRequestError> => {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(DtRequestError)
    return e as DtRequestError
  }
  throw new Error('the call did not reject')
}

const ROW = {
  client: null,
  author: 'A. Analyst',
  project: '2026 cloud review',
  customFields: [
    { label: 'Engagement ref', value: 'ES-2026-114' },
    { label: '', value: 'no label' },
    { label: 'No value', value: null },
    null,
    { label: 'Classification', value: 'Confidential' },
  ],
  updated: '2026-11-20T10:15:00.000Z',
}

const READ = {
  author: 'A. Analyst',
  project: '2026 cloud review',
  customFields: [
    { label: 'Engagement ref', value: 'ES-2026-114' },
    { label: 'Classification', value: 'Confidential' },
  ],
  updated: '2026-11-20T10:15:00.000Z',
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('DtReportDetails reads', () => {
  it('reads an analysis\'s details live, leaving out empty values and incomplete custom fields', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { reportDetails: ROW } })
    expect(await dt.get('an-1')).toEqual(READ)
    expect(query).toHaveBeenCalledWith({ query: REPORT_DETAILS, variables: { analysisId: 'an-1' }, fetchPolicy: 'network-only' })
  })

  it('reads an empty row as {}, no row as null, and an empty list as no custom fields', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { reportDetails: { client: null, updated: null } } })
    expect(await dt.get('an-1')).toEqual({})
    query.mockResolvedValue({ data: { reportDetails: null } })
    expect(await dt.get('an-1')).toBeNull()
    query.mockResolvedValue({ data: { reportDetails: { ...ROW, customFields: [] } } })
    expect(await dt.get('an-1')).not.toHaveProperty('customFields')
  })

  it('suggests from suggestReportDetails, in the same shape', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { suggestReportDetails: ROW } })
    expect(await dt.suggest('an-1')).toEqual(READ)
    expect(query).toHaveBeenCalledWith({
      query: SUGGEST_REPORT_DETAILS,
      variables: { analysisId: 'an-1' },
      fetchPolicy: 'network-only',
    })
    query.mockResolvedValue({ data: { suggestReportDetails: null } })
    expect(await dt.suggest('an-1')).toBeNull()
  })

  it('rejects with the server\'s code, thrown or resolved alongside no data', async () => {
    const { dt, query } = harness()
    query.mockRejectedValue(refused('ANALYSIS_NOT_FOUND'))
    expect((await failure(dt.get('an-1'))).code).toBe('ANALYSIS_NOT_FOUND')
    query.mockResolvedValue({ data: undefined, error: refused('FORBIDDEN') })
    expect((await failure(dt.suggest('an-1'))).code).toBe('FORBIDDEN')
  })
})

describe('DtReportDetails.set', () => {
  it('sends the changed keys only and returns the details as stored', async () => {
    const { dt, mutate } = harness()
    mutate.mockResolvedValue({ data: { setReportDetails: ROW } })
    const changes = { author: 'A. Analyst', client: null }
    expect(await dt.set('an-1', changes)).toEqual(READ)
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(mutate).toHaveBeenCalledWith({ mutation: SET_REPORT_DETAILS, variables: { analysisId: 'an-1', details: changes } })
  })

  it('answers null when the server stores none', async () => {
    const { dt, mutate } = harness()
    mutate.mockResolvedValue({ data: { setReportDetails: null } })
    expect(await dt.set('an-1', { client: 'x' })).toBeNull()
  })

  it('rejects with the server\'s code, and does not retry', async () => {
    const { dt, mutate } = harness()
    mutate.mockRejectedValue(refused('REPORT_DETAILS_TOO_LARGE'))
    const error = await failure(dt.set('an-1', { client: 'x' }))
    expect(error.code).toBe('REPORT_DETAILS_TOO_LARGE')
    expect(error.retryable).toBe(false)
    expect(mutate).toHaveBeenCalledTimes(1)
  })

  it('reads the code from an HTTP error\'s body', async () => {
    const { dt, mutate } = harness()
    const bodyText = JSON.stringify({ errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }] })
    mutate.mockRejectedValue(
      new ServerError('Response not successful: Received status code 401', { response: new Response(bodyText, { status: 401 }), bodyText }),
    )
    expect((await failure(dt.set('an-1', { client: 'x' }))).code).toBe('UNAUTHENTICATED')
  })

  it('keeps the variables out of the failure log', async () => {
    const { dt, mutate } = harness()
    mutate.mockRejectedValue(refused('FORBIDDEN'))
    await failure(dt.set('an-1', { client: 'Secret Client Ltd' }))
    expect(JSON.stringify((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls)).not.toContain('Secret Client Ltd')
  })
})
