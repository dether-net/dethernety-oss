import { afterEach, describe, expect, it } from 'vitest'
import type { ChokePointsResult, GraphToolsOutcome, ReachResult, RoutesResult } from '../contract.js'
import { resetGraphPort, setGraphPort } from '../ports.js'
import { BUSY_RETRY_MS, runChokePoints, runReach, runRoutes, TARGET_CAPS } from '../run.js'
import { StubGraphPort } from '../stub.js'
import { chokePointsAnswer, edgesOf, FINGERPRINT, MODEL_ID, reachAnswer, routesAnswer } from './fixtures.js'

afterEach(() => resetGraphPort())

const ok = <T>(result: T): GraphToolsOutcome<T> => ({ status: 'ok', result })
const noSleep = { sleep: async () => {} }
const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)

/** A routes answer for these targets, one route-less target entry each. */
function routesFor(targets: string[], over: Partial<RoutesResult> = {}): RoutesResult {
  const base = routesAnswer()
  return {
    ...base,
    applied: { ...base.applied, targets: { kind: 'nodes', ids: targets } },
    resolved: { origins: 1, targets: targets.length },
    edges: {},
    hiddenEdgeFlows: {},
    restsOn: { elementIds: [...targets], edgeIds: [], boundaryIds: [] },
    perTarget: targets.map((t) => ({
      targetId: t, outcome: 'no_route', targetIsOrigin: false, shortestHops: null, reachableOverFlows: false, routes: [],
      bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false },
    })),
    ...over,
  }
}

/** A forward reach naming these crown jewels, `total` counting every one. */
function naming(jewels: string[], total = jewels.length): ReachResult {
  const answer = reachAnswer()
  answer.jewels = {
    items: jewels.map((id) => ({ elementId: id, outcome: 'no_route', from: null, hops: null, hopsOverFlows: null, basis: null, shortest: null, targetIsOrigin: false })),
    total,
    byOutcome: { route: 0, beyond_max_hops: 0, no_route: total },
  }
  return answer
}

describe('one graph call at a time', () => {
  it('never runs two calls at once, however many are asked together', async () => {
    const stub = new StubGraphPort({ reach: [async () => { await new Promise((r) => setTimeout(r, 5)); return ok(reachAnswer()) }] })
    setGraphPort(stub)
    const args = { contract: 1 as const, origins: { kind: 'external' as const } }
    const runs = await Promise.all([runReach(MODEL_ID, args), runReach(MODEL_ID, args), runReach(MODEL_ID, args)])
    expect(runs.map((r) => r.outcome.status)).toEqual(['ok', 'ok', 'ok'])
    expect(stub.maxInFlight).toBe(1)
  })
})

describe('the model asked about', () => {
  it('goes with every call, the naming reach and every part included', async () => {
    const jewels = ids(TARGET_CAPS.routes + 1)
    const stub = new StubGraphPort({
      routes: [{ status: 'refused', code: 'bad_argument', detail: 'targets' }, ok(routesFor(jewels.slice(0, 10))), ok(routesFor(jewels.slice(10)))],
      reach: [ok(naming(jewels))],
    })
    setGraphPort(stub)
    await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } }, noSleep)
    expect(stub.calls.map((c) => (c.method === 'available' ? null : c.modelId))).toEqual([MODEL_ID, MODEL_ID, MODEL_ID, MODEL_ID])
  })
})

describe('busy', () => {
  it('is asked again once, after 2 s', async () => {
    const waits: number[] = []
    const stub = new StubGraphPort({ reach: [{ status: 'refused', code: 'busy' }, ok(reachAnswer())] })
    setGraphPort(stub)
    const run = await runReach(MODEL_ID, { contract: 1, origins: { kind: 'external' } }, { sleep: async (ms: number) => { waits.push(ms) } })
    expect(run.outcome.status).toBe('ok')
    expect(waits).toEqual([BUSY_RETRY_MS])
    expect(run.calls).toBe(2)
  })

  it('stays busy when the second answer is busy too: no third call', async () => {
    const stub = new StubGraphPort({ reach: [{ status: 'refused', code: 'busy' }] })
    setGraphPort(stub)
    const run = await runReach(MODEL_ID, { contract: 1, origins: { kind: 'external' } }, noSleep)
    expect(run.outcome).toEqual({ status: 'refused', code: 'busy' })
    expect(stub.calls).toHaveLength(2)
  })
})

describe('the client timeout', () => {
  it('gives up on a call with no answer and says deadline', async () => {
    setGraphPort(new StubGraphPort({ reach: [() => new Promise(() => {})] }))
    const run = await runReach(MODEL_ID, { contract: 1, origins: { kind: 'external' } }, { timeoutMs: 10 })
    expect(run.outcome).toEqual({ status: 'refused', code: 'deadline', detail: 'no answer in time' })
  })
})

describe('splitting at the caps', () => {
  it('asks for named targets over the routes cap in parts of ten, and merges them in order', async () => {
    const targets = ids(23)
    const stub = new StubGraphPort({
      routes: [ok(routesFor(targets.slice(0, 10))), ok(routesFor(targets.slice(10, 20))), ok(routesFor(targets.slice(20)))],
    })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: targets } }, noSleep)
    expect(stub.calls.map((c) => (c.method === 'routes' && c.args.targets.kind === 'nodes' ? c.args.targets.ids.length : 0))).toEqual([10, 10, 3])
    expect(run.parts).toBe(3)
    expect(run.outcome.status).toBe('ok')
    const result = (run.outcome as { result: RoutesResult }).result
    expect(result.perTarget.map((t) => t.targetId)).toEqual(targets)
    expect(result.resolved.targets).toBe(23)
    expect(result.restsOn.elementIds).toEqual(targets)
    expect(result.applied.targets).toEqual({ kind: 'nodes', ids: targets })
    expect(result.fingerprint).toBe(FINGERPRINT)
  })

  it('asks for a repeated id once, in first-given order, across the parts and in the merged answer', async () => {
    const targets = ids(12)
    const asked = [...targets.slice(0, 10), 't0', 't3', ...targets.slice(10), 't11']
    const stub = new StubGraphPort({ routes: [ok(routesFor(targets.slice(0, 10))), ok(routesFor(targets.slice(10)))] })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: asked } }, noSleep)
    expect(stub.calls.map((c) => (c.method === 'routes' && c.args.targets.kind === 'nodes' ? c.args.targets.ids : []))).toEqual([targets.slice(0, 10), targets.slice(10)])
    const result = (run.outcome as { result: RoutesResult }).result
    expect(result.perTarget.map((t) => t.targetId)).toEqual(targets)
    expect(result.resolved.targets).toBe(12)
    expect(result.applied.targets).toEqual({ kind: 'nodes', ids: targets })
  })

  it('makes one call for a list over the cap only by its repeats', async () => {
    const targets = ids(TARGET_CAPS.routes)
    const stub = new StubGraphPort({ routes: [ok(routesFor(targets))] })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: [...targets, 't0', 't9'] } }, noSleep)
    expect(run.parts).toBe(1)
    expect(stub.calls).toEqual([{ method: 'routes', modelId: MODEL_ID, args: { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: targets } } }])
  })

  it('joins the parts\' edges, and the merged answer is cut by size when any part was', async () => {
    const targets = ids(11)
    const cut = routesFor(targets.slice(10), { edges: edgesOf('f1'), cutBySize: true })
    setGraphPort(new StubGraphPort({ routes: [ok(routesFor(targets.slice(0, 10), { edges: edgesOf('he1') })), ok(cut)] }))
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: targets } }, noSleep)
    const result = (run.outcome as { result: RoutesResult }).result
    expect(Object.keys(result.edges).sort()).toEqual(['f1', 'he1'])
    expect(result.cutBySize).toBe(true)
  })

  it('names the crown jewels by a reach when the set resolves over the cap, then asks in parts', async () => {
    const jewels = ids(TARGET_CAPS.routes + 2)
    const stub = new StubGraphPort({
      routes: [{ status: 'refused', code: 'bad_argument', detail: 'targets' }, ok(routesFor(jewels.slice(0, 10))), ok(routesFor(jewels.slice(10)))],
      reach: [ok(naming(jewels))],
    })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } }, noSleep)
    expect(stub.calls.map((c) => c.method)).toEqual(['routes', 'reach', 'routes', 'routes'])
    expect(stub.calls[1]).toEqual({ method: 'reach', modelId: MODEL_ID, args: { contract: 1, origins: { kind: 'external' }, direction: 'forward', maxHops: 1, limit: 1 } })
    expect(run.parts).toBe(2)
    expect(run.calls).toBe(4)
    const result = (run.outcome as { result: RoutesResult }).result
    expect(result.perTarget.map((t) => t.targetId)).toEqual(jewels)
    expect(result.applied.targets).toEqual({ kind: 'jewels' })
  })

  it('refuses when the reach lists fewer crown jewels than there are: a short list is never asked for or merged', async () => {
    const listed = ids(50)
    const stub = new StubGraphPort({ routes: [{ status: 'refused', code: 'bad_argument', detail: 'targets' }], reach: [ok(naming(listed, 64))] })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } }, noSleep)
    expect(run.outcome).toEqual({ status: 'too_many_targets', total: 64, listed: 50 })
    expect(stub.calls.map((c) => c.method)).toEqual(['routes', 'reach'])
    expect(run.parts).toBe(0)
  })

  it('names the external entities from the reach origins, for choke points over their cap', async () => {
    const externals = ids(TARGET_CAPS.chokePoints + 1)
    const reach = { ...reachAnswer(), origins: externals }
    const part = (t: string[]): ChokePointsResult => ({
      ...chokePointsAnswer(), perTarget: t.map((id) => ({ ...chokePointsAnswer().perTarget[0]!, targetId: id })),
    })
    const stub = new StubGraphPort({
      chokePoints: [{ status: 'refused', code: 'bad_argument', detail: 'targets' }, ok(part(externals.slice(0, 50))), ok(part(externals.slice(50)))],
      reach: [ok(reach)],
    })
    setGraphPort(stub)
    const run = await runChokePoints(MODEL_ID, { contract: 1, origins: { kind: 'jewels' }, targets: { kind: 'external' } }, noSleep)
    expect(run.parts).toBe(2)
    expect((run.outcome as { result: ChokePointsResult }).result.perTarget).toHaveLength(51)
  })

  it('never merges parts computed on different model states', async () => {
    const targets = ids(11)
    setGraphPort(new StubGraphPort({ routes: [ok(routesFor(targets.slice(0, 10))), ok(routesFor(targets.slice(10), { fingerprint: `rg1:${'cd'.repeat(32)}` }))] }))
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: targets } }, noSleep)
    expect(run.outcome).toEqual({ status: 'model_changed' })
  })

  it('stops at a part that is refused, and returns that refusal', async () => {
    const targets = ids(25)
    const stub = new StubGraphPort({ routes: [ok(routesFor(targets.slice(0, 10))), { status: 'refused', code: 'deadline' }] })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'nodes', ids: targets } }, noSleep)
    expect(run.outcome).toEqual({ status: 'refused', code: 'deadline' })
    expect(stub.calls).toHaveLength(2)
  })

  it('passes any other bad_argument through, without a naming reach', async () => {
    const stub = new StubGraphPort({ routes: [{ status: 'refused', code: 'bad_argument', detail: 'origins' }] })
    setGraphPort(stub)
    const run = await runRoutes(MODEL_ID, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } }, noSleep)
    expect(run.outcome).toEqual({ status: 'refused', code: 'bad_argument', detail: 'origins' })
    expect(stub.calls.map((c) => c.method)).toEqual(['routes'])
  })
})
