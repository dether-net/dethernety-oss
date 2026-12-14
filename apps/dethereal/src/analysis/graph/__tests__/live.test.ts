import { afterEach, describe, expect, it, vi } from 'vitest'
import { CombinedGraphQLErrors, type ApolloClient } from '@apollo/client'
import { DtGraphTools } from '@dethernety/dt-core'
import { AUTHENTICATION_REQUIRED } from '../../../tools/base-tool.js'
import { AnalysisGraphTool } from '../../../tools/analysis-graph.tool.js'
import { currentFingerprint } from '../fingerprint.js'
import { graphPort, resetGraphPort, setGraphPort } from '../ports.js'
import { runReach } from '../run.js'
import { StubGraphPort } from '../stub.js'
import { MODEL_ID } from './fixtures.js'

type QueryOptions = { query: unknown; variables?: Record<string, unknown>; fetchPolicy?: string; errorPolicy?: string }

/** An Apollo client whose every query `answer` settles; the queries it was sent are in `query.mock.calls`. */
function fakeClient(answer: (options: QueryOptions) => Promise<unknown>) {
  const query = vi.fn(answer)
  return { client: { query } as unknown as ApolloClient, query }
}

const graphQLError = (code: string, message: string) => new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] })
/** A platform whose schema has no graph fields: it refuses every graph document at validation. */
const noModule = () => Promise.reject(graphQLError('GRAPHQL_VALIDATION_FAILED', 'Cannot query field "graphReach" on type "Query".'))
const REACH = { contract: 1, origins: { kind: 'external' } } as const

afterEach(() => resetGraphPort())

describe('the live graph port', () => {
  it("is dt-core's DtGraphTools on the call's own client, uncached and with errors thrown", async () => {
    const a = fakeClient(noModule)
    const b = fakeClient(noModule)
    expect(graphPort(a.client)).toBeInstanceOf(DtGraphTools)
    await graphPort(a.client).reach(MODEL_ID, REACH)
    expect(b.query).not.toHaveBeenCalled()
    const [first] = a.query.mock.calls[0]!
    expect(first).toMatchObject({ variables: { modelId: MODEL_ID, args: JSON.stringify(REACH) }, fetchPolicy: 'no-cache', errorPolicy: 'none' })
    await graphPort(b.client).available()
    expect(b.query).toHaveBeenCalledTimes(1)
  })

  it('is a test stub once one is set, and the live port again after a reset', () => {
    const { client } = fakeClient(noModule)
    const stub = new StubGraphPort()
    setGraphPort(stub)
    expect(graphPort(client)).toBe(stub)
    resetGraphPort()
    expect(graphPort(client)).toBeInstanceOf(DtGraphTools)
  })

  it('answers module_not_loaded on a platform whose schema has no graph fields', async () => {
    const { client } = fakeClient(noModule)
    expect((await runReach(MODEL_ID, REACH, { client })).outcome).toEqual({ status: 'module_not_loaded' })
    expect(await graphPort(client).available()).toEqual({ status: 'module_not_loaded' })
    expect(await currentFingerprint(MODEL_ID, { client })).toBeNull()
  })

  it('without a session calls nothing and fails with the sign-in message the other platform tools give', async () => {
    const port = graphPort(undefined)
    await expect(port.reach(MODEL_ID, REACH)).rejects.toThrow(AUTHENTICATION_REQUIRED)
    await expect(port.routes(MODEL_ID, { ...REACH, targets: { kind: 'jewels' } })).rejects.toThrow(AUTHENTICATION_REQUIRED)
    await expect(port.chokePoints(MODEL_ID, { ...REACH, targets: { kind: 'jewels' } })).rejects.toThrow(AUTHENTICATION_REQUIRED)
    await expect(port.available()).rejects.toThrow(AUTHENTICATION_REQUIRED)
    await expect(runReach(MODEL_ID, REACH)).rejects.toThrow(AUTHENTICATION_REQUIRED)
  })
})

describe('analysis_graph on the live port', () => {
  const tool = new AnalysisGraphTool({ run: { sleep: async () => {} } })
  const input = { action: 'reach', model_id: MODEL_ID, origins: 'external' }

  it("asks each call's own client: a new sign-in is used from the next call on", async () => {
    const before = fakeClient(noModule)
    const after = fakeClient(noModule)
    const first = await tool.run(input, { apolloClient: before.client, debug: false })
    expect(first).toMatchObject({ success: true, data: { status: 'module_not_loaded' } })
    const second = await tool.run(input, { apolloClient: after.client, debug: false })
    expect(second).toMatchObject({ success: true, data: { status: 'module_not_loaded' } })
    expect(before.query).toHaveBeenCalledTimes(2)
    expect(after.query).toHaveBeenCalledTimes(2)
  })

  it('without a session is refused before any call, as every platform tool is', async () => {
    expect(await tool.run(input, { debug: false })).toEqual({ success: false, error: AUTHENTICATION_REQUIRED })
  })

  it("fails a call the platform refuses the session for, as the other dt-core clients' calls fail", async () => {
    const refused = fakeClient(() => Promise.reject(graphQLError('UNAUTHENTICATED', 'the session was refused')))
    const r = await tool.run(input, { apolloClient: refused.client, debug: false })
    expect(r).toEqual({ success: false, error: 'the session was refused' })
    expect(refused.query).toHaveBeenCalledTimes(1)
  })
})
