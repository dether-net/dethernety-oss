/**
 * The hidden-edges candidate read: transport, bounds, the JSON parse, the top-level shape of each contract and the
 * refusal shape. The candidates themselves are left to the caller.
 */
import { describe, it, expect, vi } from 'vitest'
import * as Apollo from '@apollo/client'
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors'

import { DtHiddenEdges, HiddenEdgeReadError, HIDDEN_EDGE_CANDIDATE_LIMITS } from '../dt-hidden-edges.js'

const answer1 = () => ({
  contract: 1,
  module: 'dethernety-hidden-edges',
  version: '0.2.1',
  table_hash: 'a'.repeat(64),
  regime: { kg: 'kg_present' },
  candidates: [],
  counts: { proposed: 0 },
})

const answer2 = () => ({ ...answer1(), contract: 2, mode: 'candidates', rationale: [], limits: {} })

const answer3 = () => ({ ...answer2(), contract: 3, version: '0.3.0' })

const refusal = (contract = 1, over: Record<string, unknown> = {}) => ({
  contract,
  module: 'dethernety-hidden-edges',
  version: '0.2.1',
  refusal: { code: 'busy' },
  ...over,
})

// The answer takes the query's options, so `mock.calls[n][0]` types as them, not as an index into an empty tuple.
const harness = (answer: (options: unknown) => Promise<unknown>) => {
  const query = vi.fn(answer)
  const dt = new DtHiddenEdges({ query } as unknown as Apollo.ApolloClient)
  return { dt, query }
}

const answering = (raw: unknown) => harness(async () => ({ data: { hiddenEdgeCandidates: typeof raw === 'string' ? raw : JSON.stringify(raw) } }))

const failing = (error: unknown) => harness(async () => {
  throw error
})

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(HiddenEdgeReadError)
    return (e as HiddenEdgeReadError).code
  }
  throw new Error('the read did not reject')
}

const graphQLError = (code: string) => new CombinedGraphQLErrors({ errors: [{ message: 'refused', extensions: { code } }] })

describe('DtHiddenEdges.candidates — answers', () => {
  it('returns a contract-1 answer as parsed, and sends the options as JSON', async () => {
    const { dt, query } = answering(answer1())

    const reply = await dt.candidates('m1', { excluded: ['he:0123456789abcdef'], include_pending: true })

    expect(reply).toEqual(answer1())
    expect(query.mock.calls[0]![0]).toMatchObject({ fetchPolicy: 'no-cache', variables: { modelId: 'm1' } })
    const { options } = (query.mock.calls[0]![0] as { variables: { options: string } }).variables
    expect(JSON.parse(options)).toEqual({ excluded: ['he:0123456789abcdef'], include_pending: true })
  })

  it('returns a contract-2 answer when contract 2 is asked', async () => {
    const { dt } = answering(answer2())
    expect(await dt.candidates('m1', { contract: 2 })).toEqual(answer2())
  })

  it('returns a contract-3 answer when contract 3 is asked: contract 2\'s keys, what is new is in the candidates', async () => {
    const { dt, query } = answering(answer3())
    expect(await dt.candidates('m1', { contract: 3 })).toEqual(answer3())
    const { options } = (query.mock.calls[0]![0] as { variables: { options: string } }).variables
    expect(JSON.parse(options)).toEqual({ contract: 3 })
    expect(await codeOf(answering({ ...answer3(), extra: 1 }).dt.candidates('m1', { contract: 3 }))).toBe('bad_answer')
  })

  it('refuses an answer in another contract than the one asked', async () => {
    expect(await codeOf(answering(answer1()).dt.candidates('m1', { contract: 2 }))).toBe('contract_mismatch')
    expect(await codeOf(answering(answer2()).dt.candidates('m1', { contract: 3 }))).toBe('contract_mismatch')
    expect(await codeOf(answering(answer3()).dt.candidates('m1', { contract: 2 }))).toBe('contract_mismatch')
    expect(await codeOf(answering(answer2()).dt.candidates('m1'))).toBe('contract_mismatch')
  })

  it('returns a refusal in the contract asked, or in contract 1', async () => {
    expect(await answering(refusal(2)).dt.candidates('m1', { contract: 2 })).toEqual(refusal(2))
    expect(await answering(refusal(1, { refusal: { code: 'options_invalid', detail: 'contract' } })).dt.candidates('m1', { contract: 2 }))
      .toEqual(refusal(1, { refusal: { code: 'options_invalid', detail: 'contract' } }))
  })

  it('refuses a refusal in a contract it was not asked', async () => {
    expect(await codeOf(answering(refusal(2)).dt.candidates('m1'))).toBe('contract_mismatch')
  })
})

describe('DtHiddenEdges.candidates — a malformed answer is refused whole', () => {
  it.each<[string, unknown]>([
    ['no JSON', '{"contract": 1,'],
    ['no object', '[1]'],
    ['a missing key', (() => { const a: Record<string, unknown> = answer1(); delete a.counts; return a })()],
    ['an unknown key', { ...answer1(), extra: true }],
    ['a contract-2 key in contract 1', { ...answer1(), mode: 'candidates' }],
    ['a candidate list that is no list', { ...answer1(), candidates: {} }],
    ['a refusal with an unknown code', refusal(1, { refusal: { code: 'tired' } })],
    ['a refusal with an unknown key', refusal(1, { refusal: { code: 'busy', why: 'x' } })],
    ['a refusal whose detail is no string', refusal(1, { refusal: { code: 'busy', detail: 3 } })],
    ['a refusal that is no object', refusal(1, { refusal: 'busy' })],
    ['a refusal with a key beside it', { ...refusal(1), candidates: [] }],
    ['a refusal whose version is no string', refusal(1, { version: 2 })],
  ])('%s', async (_what, raw) => {
    expect(await codeOf(answering(raw).dt.candidates('m1'))).toBe('bad_answer')
  })
})

describe('DtHiddenEdges.candidates — failures', () => {
  it('a schema without the query: module_not_loaded', async () => {
    expect(await codeOf(failing(graphQLError('GRAPHQL_VALIDATION_FAILED')).dt.candidates('m1'))).toBe('module_not_loaded')
  })

  it('a refused session: session_refused, in a GraphQL or an HTTP error', async () => {
    expect(await codeOf(failing(graphQLError('UNAUTHENTICATED')).dt.candidates('m1'))).toBe('session_refused')
    const bodyText = JSON.stringify({ errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }] })
    const http = new ServerError('Response not successful: Received status code 401', { response: new Response(bodyText, { status: 401 }), bodyText })
    expect(await codeOf(failing(http).dt.candidates('m1'))).toBe('session_refused')
  })

  it('any other failure, or no answer: module_failed', async () => {
    expect(await codeOf(failing(graphQLError('MODULE_RESOLVER_ERROR')).dt.candidates('m1'))).toBe('module_failed')
    expect(await codeOf(failing(new Error('socket hang up')).dt.candidates('m1'))).toBe('module_failed')
    expect(await codeOf(harness(async () => ({ data: { hiddenEdgeCandidates: null } })).dt.candidates('m1'))).toBe('module_failed')
  })
})

describe('DtHiddenEdges.candidates — the bounds', () => {
  it('defaults to 40 s and 1 MiB', () => {
    expect(HIDDEN_EDGE_CANDIDATE_LIMITS).toEqual({ timeoutMs: 40_000, answerChars: 1024 * 1024 })
  })

  it('accepts an answer at the size limit and refuses one a character over', async () => {
    const raw = JSON.stringify(answer1())
    await expect(answering(raw).dt.candidates('m1', {}, { timeoutMs: 1000, answerChars: raw.length })).resolves.toEqual(answer1())
    expect(await codeOf(answering(raw).dt.candidates('m1', {}, { timeoutMs: 1000, answerChars: raw.length - 1 }))).toBe('answer_too_large')
  })

  it('accepts an answer inside the deadline', async () => {
    const { dt } = harness(() => new Promise((resolve) => setTimeout(() => resolve({ data: { hiddenEdgeCandidates: JSON.stringify(answer1()) } }), 5)))
    await expect(dt.candidates('m1', {}, { timeoutMs: 1000, answerChars: HIDDEN_EDGE_CANDIDATE_LIMITS.answerChars })).resolves.toEqual(answer1())
  })

  it('at the deadline rejects read_timed_out and aborts the request it sent', async () => {
    const { dt, query } = harness(() => new Promise(() => {}))

    expect(await codeOf(dt.candidates('m1', {}, { timeoutMs: 20, answerChars: HIDDEN_EDGE_CANDIDATE_LIMITS.answerChars }))).toBe('read_timed_out')

    const signal = (query.mock.calls[0]![0] as { context: { fetchOptions: { signal: AbortSignal } } }).context.fetchOptions.signal
    expect(signal.aborted).toBe(true)
  })
})
