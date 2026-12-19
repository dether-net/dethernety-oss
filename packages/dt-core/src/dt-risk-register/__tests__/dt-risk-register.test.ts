/**
 * The risk register client: the documents and variables it sends, the top-level parse of both reads against the
 * contract fixtures, and the code every failure carries.
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import * as path from 'path'
import * as Apollo from '@apollo/client'
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors'

import { DtRiskRegister, RiskRegisterRequestError } from '../dt-risk-register.js'
import { RISK_ERROR_CODES } from '../risk-register.js'

const fixture = (name: string): string => readFileSync(path.join(__dirname, '..', '__fixtures__', name), 'utf8')
const READ = fixture('risk-register-read.json')
const ALL = fixture('risk-register-all.json')

const harness = () => {
  const query = vi.fn()
  const mutate = vi.fn()
  const dt = new DtRiskRegister({ query, mutate } as unknown as Apollo.ApolloClient)
  return { dt, query, mutate }
}

const graphQLError = (code: string) => new CombinedGraphQLErrors({ errors: [{ message: 'refused', extensions: { code } }] })
const serverError = (status: number, body: unknown) => {
  const bodyText = typeof body === 'string' ? body : JSON.stringify(body)
  return new ServerError(`Response not successful: Received status code ${status}`, { response: new Response(bodyText, { status }), bodyText })
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(RiskRegisterRequestError)
    return (e as RiskRegisterRequestError).code
  }
  throw new Error('the call did not reject')
}

describe('DtRiskRegister reads', () => {
  it('reads one model without the cache and parses the fixture', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { riskRegister: READ } })
    const rows = await dt.read('m-1')
    expect(rows).toEqual(JSON.parse(READ))
    expect(query.mock.calls[0]![0]).toMatchObject({ fetchPolicy: 'no-cache', variables: { modelId: 'm-1' } })
  })

  it('reads across models, sending modelIds only when given', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { riskRegisterAll: ALL } })
    expect(await dt.readAll()).toEqual(JSON.parse(ALL))
    expect(query.mock.calls[0]![0].variables).toEqual({})
    expect('modelIds' in query.mock.calls[0]![0].variables).toBe(false)
    await dt.readAll(['m-1'])
    expect(query.mock.calls[1]![0]).toMatchObject({ fetchPolicy: 'no-cache', variables: { modelIds: ['m-1'] } })
  })

  it.each([
    ['not JSON', '{'],
    ['not an array', '{}'],
    ['a row without riskId', JSON.stringify([{ rev: 1, evidence: [] }])],
    ['a row without rev', JSON.stringify([{ riskId: 'r', evidence: [] }])],
    ['a row without evidence', JSON.stringify([{ riskId: 'r', rev: 1 }])],
    ['evidence that is not an object', JSON.stringify([{ riskId: 'r', rev: 1, evidence: ['x'] }])],
    ['evidence without anchor ids', JSON.stringify([{ riskId: 'r', rev: 1, evidence: [{ evidenceKey: 'element:c' }] }])],
  ])('refuses a per-model answer that is %s', async (_name, raw) => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { riskRegister: raw } })
    expect(await codeOf(dt.read('m-1'))).toBe('BAD_ANSWER')
  })

  it.each([
    ['null', null],
    ['an array', '[]'],
    ['without truncated', JSON.stringify({ risks: [], limit: 2000 })],
    ['with a malformed risk', JSON.stringify({ risks: [{ riskId: 1, rev: 1 }], truncated: false, limit: 2000 })],
  ])('refuses a cross-model answer that is %s', async (_name, raw) => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { riskRegisterAll: raw } })
    expect(await codeOf(dt.readAll())).toBe('BAD_ANSWER')
  })

  it('reads a null per-model answer as BAD_ANSWER', async () => {
    const { dt, query } = harness()
    query.mockResolvedValue({ data: { riskRegister: null } })
    expect(await codeOf(dt.read('m-1'))).toBe('BAD_ANSWER')
  })
})

describe('DtRiskRegister writes', () => {
  it('sends each mutation once, with its variables', async () => {
    const { dt, mutate } = harness()
    mutate.mockImplementation(async ({ variables }: { variables: Record<string, unknown> }) => ({
      data: Object.fromEntries(['riskRegisterCreate', 'riskRegisterUpdate', 'riskRegisterLink', 'riskRegisterUnlink', 'riskRegisterRelink', 'riskRegisterSetStatus', 'riskRegisterDelete'].map((f) => [f, f === 'riskRegisterCreate' ? 'r-9' : Boolean(variables)])),
    }))
    const input = { causeText: 'a', eventText: 'b', impactText: 'c', origin: 'manual' }
    expect(await dt.create('m-1', input)).toBe('r-9')
    expect(await dt.update('r-1', 3, { owner: null })).toBe(true)
    expect(await dt.link('r-1', { evidenceKey: 'element:c-1' })).toBe(true)
    expect(await dt.unlink('r-1', 'element:c-1')).toBe(true)
    expect(await dt.relink('r-1', { evidenceKey: 'element:c-1' })).toBe(true)
    expect(await dt.setStatus('r-1', 'closed', 3)).toBe(true)
    expect(await dt.delete('r-1', 3)).toBe(true)
    expect(mutate.mock.calls.map((c) => c[0].variables)).toEqual([
      { modelId: 'm-1', input },
      { riskId: 'r-1', expectedRev: 3, input: { owner: null } },
      { riskId: 'r-1', evidence: { evidenceKey: 'element:c-1' } },
      { riskId: 'r-1', evidenceKey: 'element:c-1' },
      { riskId: 'r-1', evidence: { evidenceKey: 'element:c-1' } },
      { riskId: 'r-1', status: 'closed', expectedRev: 3 },
      { riskId: 'r-1', expectedRev: 3 },
    ])
    expect(mutate).toHaveBeenCalledTimes(7)
  })

  it('reads null from a Boolean mutation as false, and from create as null', async () => {
    const { dt, mutate } = harness()
    mutate.mockResolvedValue({ data: { riskRegisterUpdate: null, riskRegisterCreate: null } })
    expect(await dt.update('r-1', 1, { owner: 'x' })).toBe(false)
    expect(await dt.create('m-0', { causeText: 'a', eventText: 'b', impactText: 'c', origin: 'manual' })).toBeNull()
  })

  it('does not retry a failed mutation', async () => {
    const { dt, mutate } = harness()
    mutate.mockRejectedValue(new TypeError('fetch failed'))
    expect(await codeOf(dt.delete('r-1', 1))).toBe('NETWORK')
    expect(mutate).toHaveBeenCalledTimes(1)
  })
})

describe('DtRiskRegister failure codes', () => {
  const kept = [...Object.values(RISK_ERROR_CODES), 'FORBIDDEN', 'UNAUTHENTICATED', 'GRAPHQL_VALIDATION_FAILED']

  it.each(kept)('keeps %s from a GraphQL error and from an HTTP error body', async (code) => {
    const a = harness()
    a.mutate.mockRejectedValue(graphQLError(code))
    expect(await codeOf(a.dt.link('r-1', { evidenceKey: 'element:c-1' }))).toBe(code)
    const b = harness()
    b.query.mockRejectedValue(serverError(400, { errors: [{ message: 'x', extensions: { code } }] }))
    expect(await codeOf(b.dt.read('m-1'))).toBe(code)
  })

  it('keeps a code from an error resolved alongside empty data', async () => {
    const { dt, mutate, query } = harness()
    mutate.mockResolvedValue({ data: undefined, error: graphQLError('RISK_REFID_COLLISION') })
    expect(await codeOf(dt.update('r-1', 1, { refId: 'R-1' }))).toBe('RISK_REFID_COLLISION')
    query.mockResolvedValue({ data: undefined, error: graphQLError('FORBIDDEN') })
    expect(await codeOf(dt.readAll())).toBe('FORBIDDEN')
  })

  it('reads another code as UNKNOWN, and a failure without one as NETWORK', async () => {
    const { dt, mutate } = harness()
    mutate.mockRejectedValueOnce(graphQLError('INTERNAL_SERVER_ERROR'))
    expect(await codeOf(dt.unlink('r-1', 'k:1'))).toBe('UNKNOWN')
    mutate.mockRejectedValueOnce(new CombinedGraphQLErrors({ errors: [{ message: 'no code' }] }))
    expect(await codeOf(dt.unlink('r-1', 'k:1'))).toBe('UNKNOWN')
    mutate.mockRejectedValueOnce(serverError(502, '<html>bad gateway</html>'))
    expect(await codeOf(dt.unlink('r-1', 'k:1'))).toBe('NETWORK')
    mutate.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await codeOf(dt.unlink('r-1', 'k:1'))).toBe('NETWORK')
  })

  it('caps a long message', async () => {
    const { dt, mutate } = harness()
    mutate.mockRejectedValue(new CombinedGraphQLErrors({ errors: [{ message: 'x'.repeat(5000), extensions: { code: 'RISK_INPUT_INVALID' } }] }))
    const err = await dt.update('r-1', 1, { owner: 'a' }).catch((e: unknown) => e)
    expect((err as Error).message.length).toBeLessThanOrEqual(1000)
  })
})
