// DtGraphTools against a mocked Apollo client: the request it sends, each outcome, the module-not-loaded and
// incompatible decision, and errors passing through.
import { describe, expect, it, vi } from 'vitest'
import * as Apollo from '@apollo/client'
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors'
import { project, UNLIMITED } from '../../dt-graph-routes/graph.js'
import { prepareRoutes, reach, routesForTarget } from '../../dt-graph-routes/queries.js'
import type { ReachArgs, RoutesArgs } from '../../dt-graph-routes/types.js'
import { assembleReach, assembleRoutes } from '../../dt-graph-routes/__tests__/assemble.js'
import { makeGraph } from '../../dt-graph-routes/__tests__/fixtures.js'
import { DtGraphTools } from '../dt-graph-tools.js'
import { GRAPH_CHOKE_POINTS, GRAPH_REACH, GRAPH_ROUTES, GRAPH_TOOLS_INFO } from '../dt-graph-tools-gql.js'

const MODEL = 'model-1'
const p = project(makeGraph({ nodes: ['A', 'B', 'C'], edges: [{ from: 'A', to: 'B', id: 'e1' }, { from: 'B', to: 'C', id: 'e2' }] }))

const reachArgs: ReachArgs = { contract: 1, origins: { kind: 'nodes', ids: ['A'] } }
const reachAnswer = () => JSON.stringify(assembleReach(p, MODEL, reach(p, ['A'], 'forward', null, UNLIMITED), null, 50))

const routesArgs: RoutesArgs = { contract: 1, origins: { kind: 'nodes', ids: ['A'] }, targets: { kind: 'nodes', ids: ['C'] } }
const routesAnswer = () =>
  JSON.stringify(assembleRoutes(p, MODEL, ['A'], [routesForTarget(p, prepareRoutes(p, ['A'], UNLIMITED), 'C', 5, 6, UNLIMITED)], 5, 6, ['C']))

const refusal = (refusal: Record<string, unknown>) => JSON.stringify({ contract: 1, moduleVersion: '0.1.0', refusal })
const INFO = JSON.stringify({ contract: 1, moduleVersion: '0.1.0' })

const graphQLError = (code: string) => new CombinedGraphQLErrors({ errors: [{ message: 'x', extensions: { code } }] })
const httpError = (code: string, status = 400) => {
  const bodyText = JSON.stringify({ errors: [{ message: 'x', extensions: { code } }] })
  return new ServerError(`Response not successful: Received status code ${status}`, { response: new Response(bodyText, { status }), bodyText })
}
const VALIDATION = () => graphQLError('GRAPHQL_VALIDATION_FAILED')

/** A client whose `query` answers by operation: a value is the field's data, an Error is thrown. */
function harness(answers: Partial<Record<'graphReach' | 'graphRoutes' | 'graphChokePoints' | 'graphToolsInfo', unknown>>) {
  const query = vi.fn(async ({ query: document }: { query: Apollo.DocumentNode }) => {
    const field = ((document.definitions[0] as unknown as { selectionSet: { selections: { name: { value: string } }[] } }).selectionSet.selections[0]).name.value
    const answer = answers[field as keyof typeof answers]
    if (answer instanceof Error) throw answer
    return { data: { [field]: answer } }
  })
  return { tools: new DtGraphTools({ query } as unknown as Apollo.ApolloClient), query }
}

describe('DtGraphTools: the request', () => {
  it('sends each query in its own operation, the model and the arguments as variables, with no cache', async () => {
    const { tools, query } = harness({ graphReach: reachAnswer(), graphRoutes: routesAnswer(), graphChokePoints: refusal({ code: 'busy' }) })
    await tools.reach(MODEL, reachArgs)
    await tools.routes(MODEL, routesArgs)
    await tools.chokePoints(MODEL, { contract: 1, origins: { kind: 'entry' }, targets: { kind: 'jewels' } })
    expect(query.mock.calls.map(([o]) => o.query)).toEqual([GRAPH_REACH, GRAPH_ROUTES, GRAPH_CHOKE_POINTS])
    for (const [o] of query.mock.calls) expect(o).toMatchObject({ fetchPolicy: 'no-cache', errorPolicy: 'none', variables: { modelId: MODEL } })
    expect(JSON.parse((query.mock.calls[0][0] as unknown as { variables: { args: string } }).variables.args)).toEqual(reachArgs)
  })

  it('always asks in contract 1, whatever the caller passed', async () => {
    const { tools, query } = harness({ graphReach: reachAnswer() })
    await tools.reach(MODEL, { ...reachArgs, contract: 7 } as unknown as ReachArgs)
    expect(JSON.parse((query.mock.calls[0][0] as unknown as { variables: { args: string } }).variables.args).contract).toBe(1)
  })

  it('sends the model id as given, unchecked', async () => {
    const { tools, query } = harness({ graphReach: refusal({ code: 'model_not_found' }) })
    expect(await tools.reach('', reachArgs)).toEqual({ status: 'refused', code: 'model_not_found' })
    expect(query.mock.calls[0][0]).toMatchObject({ variables: { modelId: '' } })
  })

  it('available() sends no model and no arguments', async () => {
    const { tools, query } = harness({ graphToolsInfo: INFO })
    await tools.available()
    expect(query.mock.calls[0][0]).toEqual({ query: GRAPH_TOOLS_INFO, fetchPolicy: 'no-cache', errorPolicy: 'none' })
  })
})

describe('DtGraphTools: the outcomes', () => {
  it('ok: a valid answer is typed', async () => {
    const { tools } = harness({ graphReach: reachAnswer(), graphRoutes: routesAnswer() })
    const r = await tools.reach(MODEL, reachArgs)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') expect(r.result.modelId).toBe(MODEL)
    expect((await tools.routes(MODEL, routesArgs)).status).toBe('ok')
  })

  it('ok: the answer is bound to the request as sent, so a key the caller left undefined does not count', async () => {
    const { tools } = harness({ graphReach: reachAnswer() })
    const loose = { ...reachArgs, origins: { kind: 'nodes', ids: ['A'], extra: undefined }, limit: undefined } as unknown as ReachArgs
    expect((await tools.reach(MODEL, loose)).status).toBe('ok')
  })

  it('refused: the module refusal, with its detail and ids', async () => {
    const { tools } = harness({ graphReach: refusal({ code: 'unknown_element', detail: 'origins', ids: ['zz'] }) })
    expect(await tools.reach(MODEL, reachArgs)).toEqual({ status: 'refused', code: 'unknown_element', detail: 'origins', ids: ['zz'] })
  })

  it('bad_answer: an answer bound to another model, another request, or no JSON at all', async () => {
    const other = harness({ graphReach: reachAnswer() })
    expect(await other.tools.reach('model-2', reachArgs)).toEqual({ status: 'refused', code: 'bad_answer', detail: 'binding.modelId' })
    expect(await other.tools.reach(MODEL, { ...reachArgs, limit: 7 })).toMatchObject({ status: 'refused', code: 'bad_answer', detail: 'binding.applied' })
    for (const raw of ['{', null, 42, '[]']) {
      const h = harness({ graphReach: raw })
      expect(await h.tools.reach(MODEL, reachArgs)).toMatchObject({ status: 'refused', code: 'bad_answer' })
    }
  })

  it('bad_answer: a module never answers bad_answer itself', async () => {
    const { tools } = harness({ graphReach: refusal({ code: 'bad_answer' }) })
    expect(await tools.reach(MODEL, reachArgs)).toEqual({ status: 'refused', code: 'bad_answer', detail: 'vocab.refusal' })
  })

  it('incompatible: an answer in another contract', async () => {
    const { tools } = harness({ graphReach: JSON.stringify({ contract: 2, moduleVersion: '9.0.0' }) })
    expect(await tools.reach(MODEL, reachArgs)).toEqual({ status: 'incompatible', contract: 2, moduleVersion: '9.0.0' })
  })
})

describe('DtGraphTools: module not loaded, or incompatible', () => {
  it('a query field that fails validation, and graphToolsInfo too: module_not_loaded', async () => {
    const { tools, query } = harness({ graphRoutes: VALIDATION(), graphToolsInfo: VALIDATION() })
    expect(await tools.routes(MODEL, routesArgs)).toEqual({ status: 'module_not_loaded' })
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('reads a validation failure from an HTTP error body as well', async () => {
    const { tools } = harness({ graphReach: httpError('GRAPHQL_VALIDATION_FAILED'), graphToolsInfo: httpError('GRAPHQL_VALIDATION_FAILED') })
    expect(await tools.reach(MODEL, reachArgs)).toEqual({ status: 'module_not_loaded' })
  })

  it('a query field that fails validation while graphToolsInfo answers: incompatible, with what it says', async () => {
    const { tools } = harness({ graphChokePoints: VALIDATION(), graphToolsInfo: INFO })
    expect(await tools.chokePoints(MODEL, { contract: 1, origins: { kind: 'entry' }, targets: { kind: 'jewels' } })).toEqual({
      status: 'incompatible',
      contract: 1,
      moduleVersion: '0.1.0',
    })
  })

  it('available(): loaded, incompatible, or module_not_loaded', async () => {
    expect(await harness({ graphToolsInfo: INFO }).tools.available()).toEqual({ status: 'loaded', contract: 1, moduleVersion: '0.1.0' })
    expect(await harness({ graphToolsInfo: JSON.stringify({ contract: 2, moduleVersion: '2.0.0' }) }).tools.available()).toEqual({
      status: 'incompatible',
      contract: 2,
      moduleVersion: '2.0.0',
    })
    expect(await harness({ graphToolsInfo: JSON.stringify({ contract: 1, moduleVersion: '0.1.0', extra: true }) }).tools.available()).toMatchObject({
      status: 'incompatible',
    })
    expect(await harness({ graphToolsInfo: 'not json' }).tools.available()).toEqual({ status: 'incompatible', contract: null, moduleVersion: null })
    expect(await harness({ graphToolsInfo: VALIDATION() }).tools.available()).toEqual({ status: 'module_not_loaded' })
  })
})

describe('DtGraphTools: errors outside the answer pass through', () => {
  it.each(['UNAUTHENTICATED', 'MODULE_RESOLVER_ERROR', 'MODULE_RESOLVER_TIMEOUT'])('%s', async (code) => {
    const error = graphQLError(code)
    await expect(harness({ graphReach: error }).tools.reach(MODEL, reachArgs)).rejects.toBe(error)
    await expect(harness({ graphToolsInfo: error }).tools.available()).rejects.toBe(error)
  })

  it('a transport error, and one while telling not-loaded from incompatible', async () => {
    const down = new Error('fetch failed')
    await expect(harness({ graphRoutes: down }).tools.routes(MODEL, routesArgs)).rejects.toBe(down)
    await expect(harness({ graphRoutes: VALIDATION(), graphToolsInfo: down }).tools.routes(MODEL, routesArgs)).rejects.toBe(down)
  })

  it('an expired session on a platform without the module reads module_not_loaded: validation runs first', async () => {
    // The contract states both are true; the class cannot see the session behind a validation failure.
    expect(await harness({ graphReach: VALIDATION(), graphToolsInfo: VALIDATION() }).tools.reach(MODEL, reachArgs)).toEqual({
      status: 'module_not_loaded',
    })
  })
})
