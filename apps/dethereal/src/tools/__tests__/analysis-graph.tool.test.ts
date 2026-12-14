import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ApolloClient } from '@apollo/client'
import type { HiddenEdgeCandidateReply } from '@dethernety/dt-core'
import type { ToolContext } from '../base-tool.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { candidateId } from '../../hidden-edges/contract.js'
import { signDecision, signerFor } from '../../hidden-edges/records.js'
import { PLATFORM, syncedModel } from '../../hidden-edges/__tests__/fixture.js'
import { clearResults, lookupResult } from '../../analysis/refs.js'
import { clearReviewCache, type CandidateReader } from '../../analysis/review-state.js'
import { resetGraphPort, setGraphPort } from '../../analysis/graph/ports.js'
import { StubGraphPort, type StubScript } from '../../analysis/graph/stub.js'
import type { GraphToolsOutcome, RoutesResult } from '../../analysis/graph/contract.js'
import { chokePointsAnswer, DIRECTION_TEXT, MODEL_ID, reachAnswer, routesAnswer } from '../../analysis/graph/__tests__/fixtures.js'
import { AnalysisGraphTool, moveOf } from '../analysis-graph.tool.js'

const URL_SAVED = process.env.DETHERNETY_URL
const realHome = process.env.HOME
let tmp: string
let repo: string
let seq = 0
const context: ToolContext = { apolloClient: {} as ApolloClient, debug: false }

const candidates = (n: number): CandidateReader => async () =>
  ({ contract: 1, module: 'dethernety-hidden-edges', version: '0.1.0', table_hash: 'h', regime: { kg: 'kg_absent', reason: 'no_data' }, candidates: Array.from({ length: n }, () => ({})), counts: {} }) as unknown as HiddenEdgeCandidateReply
const tool = (n = 2) => new AnalysisGraphTool({ candidates: candidates(n), run: { sleep: async () => {} } })
const ok = <T>(result: T): GraphToolsOutcome<T> => ({ status: 'ok', result })
const stub = (script: StubScript) => {
  const port = new StubGraphPort(script)
  setGraphPort(port)
  return port
}
const data = (r: { data?: any }) => r.data
const text = (r: { data?: { lines?: string[] } }) => (r.data?.lines ?? []).map((l) => l.trim()).join(' ')

beforeAll(() => {
  process.env.DETHERNETY_URL = PLATFORM
  // The signing key lives in the home directory: never the real one here.
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-home-')))
})
afterAll(() => {
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = realHome
  if (URL_SAVED === undefined) delete process.env.DETHERNETY_URL
  else process.env.DETHERNETY_URL = URL_SAVED
})
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  clearResults()
  clearReviewCache()
})
afterEach(() => {
  resetGraphPort()
  resetProjectRoot()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('the move', () => {
  it('comes from the question, never from the agent', () => {
    expect(moveOf({ action: 'reach', origins: 'entry' })).toBe(1)
    expect(moveOf({ action: 'reach', origins: 'nodes' })).toBe(2)
    expect(moveOf({ action: 'reach', origins: 'nodes', direction: 'backward' })).toBe(3)
    expect(moveOf({ action: 'reach', origins: 'jewels' })).toBe(7)
    expect(moveOf({ action: 'routes', origins: 'external', targets: 'jewels' })).toBe(1)
    expect(moveOf({ action: 'routes', origins: 'nodes', targets: 'jewels' })).toBe(2)
    expect(moveOf({ action: 'routes', origins: 'nodes', targets: 'external' })).toBe(7)
    expect(moveOf({ action: 'chokepoints', origins: 'external', targets: 'jewels' })).toBe(4)
  })
})

describe('the inputs', () => {
  it('refuses what the contract refuses, before any call', async () => {
    const port = stub({})
    const t = tool()
    for (const input of [
      { action: 'routes', model_id: MODEL_ID, origins: 'entry', targets: 'jewels' },
      { action: 'reach', model_id: MODEL_ID, origins: 'entry', direction: 'backward' },
      { action: 'reach', model_id: MODEL_ID, origins: 'external', targets: 'jewels' },
      { action: 'routes', model_id: MODEL_ID, origins: 'external' },
      { action: 'routes', model_id: MODEL_ID, origins: 'nodes', targets: 'jewels' },
      { action: 'chokepoints', model_id: MODEL_ID, origins: 'external', targets: 'jewels', max_hops: 3 },
      { action: 'reach', origins: 'external' },
    ]) {
      expect((await t.run(input, context)).success, JSON.stringify(input)).toBe(false)
    }
    expect(port.calls).toHaveLength(0)
  })
})

describe('every outcome', () => {
  const ask = { action: 'routes', model_id: MODEL_ID, origins: 'external', targets: 'jewels' }

  it('words a module that is not loaded, or speaks another contract, as not available or not usable', async () => {
    stub({})
    const missing = await tool().run(ask, context)
    expect(data(missing)).toMatchObject({ status: 'module_not_loaded' })
    expect(text(missing)).toContain('Graph queries: not available (the graph-tools module is not loaded).')
    stub({ routes: [{ status: 'incompatible', contract: 2, moduleVersion: '2.0.0' }] })
    expect(text(await tool().run(ask, context))).toContain('Graph queries: not usable (contract 2).')
  })

  it('words a bad answer as not usable, and other refusals as not checked', async () => {
    stub({ routes: [{ status: 'refused', code: 'bad_answer', detail: 'route.basis' }] })
    expect(text(await tool().run(ask, context))).toContain('Graph queries: not usable (the answer failed its checks: route.basis).')
    stub({ routes: [{ status: 'refused', code: 'unknown_element', ids: ['zz'] }] })
    const unknown = await tool().run(ask, context)
    expect(data(unknown)).toMatchObject({ status: 'refused', code: 'unknown_element', ids: ['zz'] })
    expect(text(unknown)).toContain('Not checked: an element named is not a component of this model')
    stub({ routes: [{ status: 'refused', code: 'busy' }] })
    const busy = await tool().run(ask, context)
    expect(text(busy)).toContain('Not checked: the graph module is busy; ask again in a moment')
    expect(data(busy).calls).toBe(2)
  })

  it('refuses a merge of parts computed on different model states', async () => {
    const part = (ids: string[], fingerprint?: string): RoutesResult => ({
      ...routesAnswer(), ...(fingerprint ? { fingerprint } : {}),
      perTarget: ids.map((id) => ({ ...routesAnswer().perTarget[0]!, targetId: id })),
    })
    const ids = Array.from({ length: 11 }, (_, i) => `n${i}`)
    stub({ routes: [ok(part(ids.slice(0, 10))), ok(part(ids.slice(10), `rg1:${'cd'.repeat(32)}`))] })
    const r = await tool().run({ ...ask, targets: 'nodes', target_ids: ids }, context)
    expect(data(r)).toMatchObject({ status: 'model_changed' })
    expect(text(r)).toContain('the model changed while the answer was gathered')
  })

  it('says "not checked" when the model has more crown jewels than the module names at once, and never asks for a short list', async () => {
    const naming = reachAnswer()
    naming.jewels = { ...naming.jewels, total: 64 }
    const port = stub({ routes: [{ status: 'refused', code: 'bad_argument', detail: 'targets' }], reach: [ok(naming)] })
    const r = await tool().run(ask, context)
    expect(data(r)).toMatchObject({ status: 'too_many_targets', total: 64, listed: 1 })
    expect(text(r)).toContain('Not checked: the model has 64 crown jewels, more than the 1 the graph module names at once; ask about named targets (target_ids) instead')
    expect(port.calls.map((c) => c.method)).toEqual(['routes', 'reach'])
  })

  it('passes the model asked about to the graph module', async () => {
    const port = stub({ routes: [ok(routesAnswer())] })
    await tool().run(ask, context)
    expect(port.calls[0]).toMatchObject({ method: 'routes', modelId: MODEL_ID })
  })

  it('refuses an answer about another model', async () => {
    stub({ routes: [ok({ ...routesAnswer(), modelId: 'model-2' })] })
    const r = await tool().run(ask, context)
    expect(r.success).toBe(false)
    expect(data(r).codes).toEqual(['model_mismatch'])
  })
})

describe('an answer', () => {
  it('is held under a result_ref, with the move, the params and the model state it describes', async () => {
    stub({ routes: [ok(routesAnswer())] })
    const r = await tool(3).run({ action: 'routes', model_id: MODEL_ID, origins: 'external', targets: 'jewels', k: 2 }, context)
    expect(r.success).toBe(true)
    const d = data(r)
    expect(d).toMatchObject({ status: 'ok', move: 1, calls: 1, local_copy: 'none', review: { open_candidates: 3, decisions: 'none' } })
    const held = lookupResult(MODEL_ID, d.result_ref)
    expect(held.ok).toBe(true)
    if (!held.ok) return
    expect(held.held).toMatchObject({ tool: 'analysis_graph', action: 'routes', move: '1', params: { origins: 'external', targets: 'jewels', k: 2 }, contract: 1, moduleVersion: '0.1.0' })
    expect(held.held.fingerprint).toBe(routesAnswer().fingerprint)
    expect(held.held.result).toEqual(routesAnswer())
  })

  it('numbers the routes across the targets, as the lines do, and keeps the summary compact', async () => {
    const two = routesAnswer()
    two.perTarget.push({ ...structuredClone(two.perTarget[0]!), targetId: 'app' })
    stub({ routes: [ok(two)] })
    const d = data(await tool().run({ action: 'routes', model_id: MODEL_ID, origins: 'external', targets: 'nodes', target_ids: ['db', 'app'] }, context))
    expect(d.summary.targets.flatMap((t: { routes: Array<{ index: number }> }) => t.routes.map((x) => x.index))).toEqual([0, 1, 2, 3])
    expect(d.summary.targets[0].routes[0]).toEqual({ index: 0, basis: 'inferred', hops: 2, path: ['ext', 'gw', 'db'] })
    const lines = (d.lines as string[]).join('\n')
    for (const i of [0, 1, 2, 3]) expect(lines).toContain(`Route ${i},`)
    expect(JSON.stringify(d)).not.toContain('"hiddenEdgeFlowsInModel"')
  })

  it('sums the direct edges in the choke-points summary, and counts capped lists as shown of total', async () => {
    const answer = chokePointsAnswer()
    answer.perTarget[0]!.directEdges = [{ fromId: 'ext', basis: 'flow', edgeIds: ['f1', 'f2', 'f3'], edgeCount: 5 }]
    answer.perTarget[0]!.chokePoints = { items: answer.perTarget[0]!.chokePoints.items, total: 7 }
    stub({ chokePoints: [ok(answer)] })
    const d = data(await tool().run({ action: 'chokepoints', model_id: MODEL_ID, origins: 'external', targets: 'jewels' }, context))
    expect(d.summary.targets[0]).toMatchObject({ target: 0, direct_edges: 5, choke_points: { shown: ['gw'], total: 7 } })
  })

  it('carries the header, the direction text unaltered, and the open candidates', async () => {
    stub({ routes: [ok(routesAnswer())] })
    const r = await tool(3).run({ action: 'routes', model_id: MODEL_ID, origins: 'external', targets: 'jewels' }, context)
    const lines = data(r).lines as string[]
    expect(lines[2]).toBe('Move 1 routes to the crown jewels | showing 2 of 2, shortest first')
    expect(text(r)).toContain(DIRECTION_TEXT)
    expect(text(r)).toContain('3 hidden-edge candidates not reviewed.')
    expect(text(r)).toContain('Attack path through hidden edge')
    expect(text(r)).toContain('Data can move along these declared flows. Hops are not effort.')
  })

  it('says how many calls a split answer was merged from', async () => {
    const part = (ids: string[]): RoutesResult => ({ ...routesAnswer(), perTarget: ids.map((id) => ({ ...routesAnswer().perTarget[0]!, targetId: id })) })
    const ids = Array.from({ length: 12 }, (_, i) => `n${i}`)
    stub({ routes: [ok(part(ids.slice(0, 10))), ok(part(ids.slice(10)))] })
    const r = await tool().run({ action: 'routes', model_id: MODEL_ID, origins: 'external', targets: 'nodes', target_ids: ids }, context)
    expect(data(r)).toMatchObject({ status: 'ok', calls: 2, merged_from: 2 })
    expect(text(r)).toContain('merged from 2 calls')
  })

  it('words a backward reach as influence, and choke points as choke points', async () => {
    const back = { ...reachAnswer(), applied: { ...reachAnswer().applied, origins: { kind: 'nodes' as const, ids: ['db'] }, direction: 'backward' as const }, jewels: { items: [], total: 0, byOutcome: { route: 0, beyond_max_hops: 0, no_route: 0 } } }
    stub({ reach: [ok(back)], chokePoints: [ok(chokePointsAnswer())] })
    const reach = await tool().run({ action: 'reach', model_id: MODEL_ID, origins: 'nodes', origin_ids: ['db'], direction: 'backward' }, context)
    expect(data(reach).move).toBe(3)
    expect(text(reach)).toContain('Move 3 what can influence Orders database [db]')
    expect(text(reach)).not.toMatch(/\baccess\b|who can read/)
    const choke = await tool().run({ action: 'chokepoints', model_id: MODEL_ID, origins: 'external', targets: 'jewels' }, context)
    expect(data(choke).move).toBe(4)
    expect(text(choke)).toContain('Choke points in the modelled graph: API gateway [gw]')
    expect(text(choke)).not.toMatch(/control/i)
  })
})

describe('with a linked local copy', () => {
  it('calls a hidden edge accepted only on a verified local decision, and flags edits not pushed', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    stub({ routes: [ok(routesAnswer())] })
    const ask = { action: 'routes', directory_path: dir, origins: 'external', targets: 'jewels' }
    const before = await tool().run(ask, context)
    expect(data(before)).toMatchObject({ local_copy: 'in_step', review: { decisions: 'read', accepted_decisions: 0 } })
    expect(text(before)).toContain('not known whether reviewed')

    const signer = await signerFor(dir, true)
    if (!('key' in signer)) throw new Error('no signer')
    const accept = signDecision(signer, {
      id: candidateId('credential-reuse', 'gw', 'db'), kind: 'credential-reuse', source: 'gw', target: 'db', verb: 'accepted',
      flow_id: 'he1', technique_ids: ['T1078'], exposure_ids: [], at: '2026-12-01T00:00:00.000Z',
    })
    fs.writeFileSync(path.join(dir, '.dethereal', 'hidden-edges-decisions.json'), JSON.stringify({ version: 1, decisions: [accept] }))
    const after = await tool().run(ask, context)
    expect(data(after).review.accepted_decisions).toBe(1)
    expect(text(after)).toContain('(credential-reuse, accepted)')

    fs.writeFileSync(path.join(dir, '.dethereal', 'hidden-edges-decisions.json'), JSON.stringify({ version: 1, decisions: [{ ...accept, mac: 'f'.repeat(64) }] }))
    expect(text(await tool().run(ask, context))).not.toContain('accepted)')

    fs.writeFileSync(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [{ id: 'd1', name: 'orders' }] }))
    const edited = await tool().run(ask, context)
    expect(data(edited).local_copy).toBe('unpushed')
    expect(text(edited)).toContain('Platform copy; local edits not pushed.')
  })

  it('refuses a model_id the local copy is not linked to', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    const port = stub({ routes: [ok(routesAnswer())] })
    const r = await tool().run({ action: 'routes', model_id: 'model-9', directory_path: dir, origins: 'external', targets: 'jewels' }, context)
    expect(data(r).codes).toEqual(['model_mismatch'])
    expect(port.calls).toHaveLength(0)
  })

  it('refuses a copy never pushed as not_synced, and one synced with another platform as other_platform', async () => {
    const port = stub({ routes: [ok(routesAnswer())] })
    const ask = (dir: string) => tool().run({ action: 'routes', directory_path: dir, origins: 'external', targets: 'jewels' }, context)

    const unpushed = await syncedModel(repo, `m${seq++}`)
    fs.writeFileSync(path.join(unpushed, '.dethereal', 'sync.json'), JSON.stringify({ platform_url: `${PLATFORM}/` }))
    expect(data(await ask(unpushed)).codes).toEqual(['not_synced'])

    const elsewhere = await syncedModel(repo, `m${seq++}`)
    fs.writeFileSync(path.join(elsewhere, '.dethereal', 'sync.json'), JSON.stringify({ platform_model_id: MODEL_ID, platform_url: 'https://other.example.test/' }))
    expect(data(await ask(elsewhere)).codes).toEqual(['other_platform'])
    expect(port.calls).toHaveLength(0)
  })
})
