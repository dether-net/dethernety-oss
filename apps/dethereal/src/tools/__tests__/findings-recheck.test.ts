/**
 * findings recheck: each finding's recorded question asked again through the graph port (a stub here), its facts read
 * again and compared with the recorded digests; "still holds" re-baselines the finding, nothing else writes.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ModelExposureReadError } from '@dethernety/dt-core'
import { FindingsTool } from '../findings.tool.js'
import { clearResults, storeResult, type HeldResult } from '../../analysis/refs.js'
import { FindingsDocument } from '../../analysis/findings/document.js'
import { findingEntryCheck, type ModelFingerprint } from '../../analysis/findings/schema.js'
import type { ElementFacts } from '../../analysis/findings/facts.js'
import type { FindingSources } from '../../analysis/findings/sources.js'
import { evidenceOf, type RouteHeld } from '../../analysis/dossier/evidence.js'
import { StubGraphPort } from '../../analysis/graph/stub.js'
import { resetGraphPort, setGraphPort } from '../../analysis/graph/ports.js'
import type { ChokePointsResult, RoutesResult } from '../../analysis/graph/contract.js'
import { chokePointsAnswer, FINGERPRINT, INFERRED_ROUTE, MODEL_ID, reachAnswer, routesAnswer } from '../../analysis/graph/__tests__/fixtures.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'

const MODEL = MODEL_ID
const CONTEXT = { debug: false }
const realHome = process.env.HOME
const NEW_FP = `rg1:${'cd'.repeat(32)}`
/** A finding's open risks when the register reads empty, as these tests' register does. */
const NO_RISKS = { risk_ids: [], more: 0 }

/** The platform side as a test sets it; what a held result rests on is read as the server reads it. */
class FakeSources implements FindingSources {
  facts = new Map<string, ElementFacts | null>()
  fp: ModelFingerprint | null = { rg1: FINGERPRINT, contract: 1, module_version: '0.1.0' }
  failRead: Error | null = null
  async modelName() {
    return 'Shop'
  }
  evidenceOf = evidenceOf
  async elementFacts(_m: string, ids: readonly string[]) {
    if (this.failRead) throw this.failRead
    return new Map(ids.map((id) => [id, this.facts.has(id) ? this.facts.get(id)! : null]))
  }
  async fingerprint() {
    return this.fp
  }
}

const facts = (controls: unknown = ['ctl-1']): ElementFacts => ({
  kind: 'component', values: { structure: 'zone', controls, monitoring: null, encryption_authentication: null, exposures: null },
})

const ROUTES_PARAMS = { origins: 'external', targets: 'jewels' }
const graphHeld = (action: string, params: Record<string, unknown>, result: unknown, move = '1'): HeldResult => ({
  tool: 'analysis_graph', action, move, params, result, fingerprint: FINGERPRINT, contract: 1, moduleVersion: '0.1.0',
})
const routesRef = (result: RoutesResult = routesAnswer()) => storeResult(MODEL, graphHeld('routes', ROUTES_PARAMS, result))

const withNoRouteTarget = (): RoutesResult => {
  const answer = routesAnswer()
  answer.perTarget.push({
    targetId: 'app', outcome: 'no_route', targetIsOrigin: false, shortestHops: null, reachableOverFlows: false, routes: [],
    bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false },
  })
  return answer
}
const answered = <T extends { fingerprint: string }>(result: T, fingerprint = NEW_FP) => ({ status: 'ok' as const, result: { ...result, fingerprint } })

let tmp: string
let repo: string
let sources: FakeSources
let tool: FindingsTool
let stub: StubGraphPort

const run = (input: Record<string, unknown>) => tool.run({ model_id: MODEL, ...input }, CONTEXT)
const add = (extra: Record<string, unknown>) => run({ action: 'add', category: 'route', title: 'Reachable jewel', claim: 'The database is reachable from outside.', ...extra })
const recheck = (extra: Record<string, unknown>) => run({ action: 'recheck', ...extra })
const file = () => path.join(repo, 'threat-analysis', 'shop', 'findings.yaml')
const entry = (id: string) => FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck }).entry(id)!.toJSON()
/** Rewrites what a finding's first piece of evidence found, as an older or hand-edited file would hold it. */
const setFound = (id: string, found: unknown) => {
  const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
  const evidence = structuredClone(doc.entry(id)!.toJSON().evidence)
  evidence[0].found = found
  doc.update(id, { evidence })
  fs.writeFileSync(file(), doc.toString())
}
const graph = (script: ConstructorParameters<typeof StubGraphPort>[0]) => {
  stub = new StubGraphPort(script)
  setGraphPort(stub)
}

beforeAll(() => {
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-home-')))
})
afterAll(() => {
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = realHome
})
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-tool-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  sources = new FakeSources()
  for (const id of ['ext', 'gw', 'app', 'db', 'f1', 'f2', 'f3', 'he1', 'dmz', 'internal']) sources.facts.set(id, facts())
  tool = new FindingsTool({ sources: () => sources, register: () => async () => [], baseDir: repo, now: () => new Date('2026-12-13T10:00:00Z'), run: { sleep: async () => {} } })
  graph({})
  clearResults()
})
afterEach(() => {
  resetGraphPort()
  resetProjectRoot()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('findings add: what a recheck needs is recorded', () => {
  it('a cited route: the question, the route number and the route itself', async () => {
    const r = await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    expect(r.success, r.error).toBe(true)
    expect(entry('F-001').evidence).toEqual([{
      tool: 'analysis_graph', action: 'routes', move: '1', params: ROUTES_PARAMS, index: 1,
      found: { route: ['ext', 'f1', 'dmz', 'gw', 'f2', 'internal', 'app', 'f3', 'db'] },
    }])
  })

  it('a routes target by its number, a no-route one included: whole-graph, resting on the target', async () => {
    const r = await add({ evidence: [{ result_ref: routesRef(withNoRouteTarget()), target: 1 }] })
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ claim_class: 'whole-graph', rests_on: 1 })
    const e = entry('F-001')
    expect(e.evidence).toEqual([{ tool: 'analysis_graph', action: 'routes', move: '1', params: ROUTES_PARAMS, target: 1, found: { target: 'app', outcome: 'no_route' } }])
    expect(e.rests_on).toEqual([{ id: 'app', kind: 'element' }])
    expect(e.model_fingerprint).toEqual({ rg1: FINGERPRINT, contract: 1, module_version: '0.1.0' })
  })

  it('a reach row, and a choke-points target, with what they said', async () => {
    const reach = storeResult(MODEL, graphHeld('reach', { origins: 'external' }, reachAnswer()))
    const choke = storeResult(MODEL, graphHeld('chokepoints', ROUTES_PARAMS, chokePointsAnswer(), '4'))
    await add({ evidence: [{ result_ref: reach, index: 2 }] })
    await add({ category: 'choke-point', evidence: [{ result_ref: choke, index: 0 }] })
    expect(entry('F-001').evidence[0].found).toEqual({ reached: 'db', from: 'ext', hops: 2 })
    expect(entry('F-002').evidence[0].found).toEqual({ choke: [{ target: 'db', outcome: 'route', points: ['gw'], total: 1 }] })
  })

  it('the whole reach, with how many it reached, listed or not', async () => {
    const reach = storeResult(MODEL, graphHeld('reach', { origins: 'external' }, reachAnswer()))
    const r = await add({ evidence: [{ result_ref: reach }] })
    expect(r.success, r.error).toBe(true)
    expect(entry('F-001').evidence[0].found).toEqual({ reached_all: ['gw', 'app', 'db'], total: 3 })
  })

  it("a dossier route: its source question, so a recheck can ask it after a restart", async () => {
    const r = await add({ category: 'weak-crossing', evidence: [{ result_ref: dossierRouteRef() }] })
    expect(r.success, r.error).toBe(true)
    expect(entry('F-001').evidence).toEqual([{
      tool: 'analysis_dossier', action: 'route', move: '5',
      params: { result_ref: 'r-0000000000000001', index: 1, source: { action: 'routes', params: ROUTES_PARAMS, index: 1 } },
      found: { route: ['ext', 'f1', 'dmz', 'gw', 'f2', 'internal', 'app', 'f3', 'db'] },
    }])
  })
})

/** A dossier route answer over route 1 of the routes fixture, as the dossier holds it. */
function dossierRouteRef(): string {
  const parts = ['ext', 'f1', 'dmz', 'gw', 'f2', 'internal', 'app', 'f3', 'db'].map((id) => ({
    id, kind: id.startsWith('f') ? 'flow' as const : id === 'dmz' || id === 'internal' ? 'boundary' as const : 'element' as const,
  }))
  const result: RouteHeld = {
    source: { result_ref: 'r-0000000000000001', index: 1, action: 'routes', params: ROUTES_PARAMS },
    parts, exposure_ids: [], techniques: [],
  }
  return storeResult(MODEL, {
    tool: 'analysis_dossier', action: 'route', move: '5', params: { result_ref: 'r-0000000000000001', index: 1 }, result,
    fingerprint: FINGERPRINT, contract: 1, moduleVersion: '0.1.0',
  })
}

describe('findings recheck: what it is asked for', () => {
  it('needs one finding or a set, not both', async () => {
    expect((await recheck({})).success).toBe(false)
    expect((await recheck({ finding_id: 'F-001', which: 'all' })).success).toBe(false)
  })

  it('says when there are no findings, or no such finding', async () => {
    expect((await recheck({ which: 'all' })).data.codes).toEqual(['no_findings'])
    await add({ element_ids: ['gw'] })
    expect((await recheck({ finding_id: 'F-009' })).data.codes).toEqual(['finding_unknown'])
  })

  it("'stale' takes the standing findings that are not unchanged; 'all' every standing one", async () => {
    await add({ element_ids: ['gw'] })
    await add({ element_ids: ['app'] })
    await add({ element_ids: ['db'] })
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    doc.update('F-003', { status: 'withdrawn' })
    fs.writeFileSync(file(), doc.toString())
    sources.facts.set('app', facts(['ctl-2']))
    const stale = await recheck({ which: 'stale' })
    expect(stale.data.results.map((x: { finding_id: string }) => x.finding_id)).toEqual(['F-002'])
    const all = await recheck({ which: 'all' })
    expect(all.data.results.map((x: { finding_id: string }) => x.finding_id)).toEqual(['F-001', 'F-002'])
  })

  it('rechecks one finding by id, whatever its status', async () => {
    await add({ element_ids: ['gw'] })
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    doc.update('F-001', { status: 'addressed' })
    fs.writeFileSync(file(), doc.toString())
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
  })
})

describe('findings recheck: whole-graph findings', () => {
  it('still holds: the question is asked again as recorded, and the finding re-baselined', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const before = entry('F-001')
    graph({ routes: [answered(routesAnswer())] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.success, r.error).toBe(true)
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds', rebaselined: true }])
    expect(stub.calls).toEqual([{ method: 'routes', modelId: MODEL, args: { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } } }])
    const after = entry('F-001')
    expect(after.model_fingerprint).toEqual({ rg1: NEW_FP, contract: 1, module_version: '0.1.0' })
    expect(after.status).toBe('open')
    expect(after.updated).toBe(before.updated)
    expect(r.data.lines.join('\n')).toContain('F-001  still holds; re-baselined')
    expect(r.data.lines.join('\n')).toContain("A recheck never changes a finding's status: only the person does.")
    // The list now reads it unchanged against the new state.
    sources.fp = { rg1: NEW_FP, contract: 1, module_version: '0.1.0' }
    expect((await run({ action: 'list' })).data.findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'unchanged', open_risks: NO_RISKS, risk: null }])
  })

  it('says nothing about re-baselining when the baseline is already current, and writes nothing', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const bytes = fs.readFileSync(file(), 'utf8')
    graph({ routes: [answered(routesAnswer(), FINGERPRINT)] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('result differs when the cited route is gone but the target is still reached; nothing is written', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const bytes = fs.readFileSync(file(), 'utf8')
    const fewer = routesAnswer()
    fewer.perTarget[0]!.routes = [structuredClone(INFERRED_ROUTE)]
    graph({ routes: [answered(fewer)] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'result_differs', how: ['the cited route to db is not among the shortest now'] }])
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('not found now when no route reaches the target any more', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 0 }] })
    const none = routesAnswer()
    none.perTarget[0] = { ...none.perTarget[0]!, outcome: 'no_route', shortestHops: null, routes: [], bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false } }
    graph({ routes: [answered(none)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_found_now', how: ['db: no route now'] }])
  })

  it('a no-route target still holds while it has none, and differs once a route appears', async () => {
    await add({ evidence: [{ result_ref: routesRef(withNoRouteTarget()), target: 1 }] })
    graph({ routes: [answered(withNoRouteTarget(), FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    const reached = withNoRouteTarget()
    reached.perTarget[1] = { ...reached.perTarget[1]!, outcome: 'route', shortestHops: 3, routes: [structuredClone(reached.perTarget[0]!.routes[1]!)] }
    graph({ routes: [answered(reached)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'result_differs', how: ['app: was no route, now route'] }])
  })

  it('a reach row: still reached the same way, or reached differently, or not reached', async () => {
    const reach = storeResult(MODEL, graphHeld('reach', { origins: 'external' }, reachAnswer()))
    await add({ evidence: [{ result_ref: reach, index: 2 }] })
    const longer = reachAnswer()
    longer.reached.items[2] = { ...longer.reached.items[2]!, hops: 3 }
    graph({ reach: [answered(longer)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'result_differs', how: ['db: now 3 hops from ext (was 2 from ext)'] }])
    expect(stub.calls[0]).toEqual({ method: 'reach', modelId: MODEL, args: { contract: 1, origins: { kind: 'external' }, direction: 'forward' } })
    const gone = reachAnswer()
    gone.reached = { items: gone.reached.items.slice(0, 2), total: 2 }
    graph({ reach: [answered(gone)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_found_now', how: ['db is not reached now'] }])
  })

  it('a choke-points target: the same choke points, or none now', async () => {
    const choke = storeResult(MODEL, graphHeld('chokepoints', ROUTES_PARAMS, chokePointsAnswer(), '4'))
    await add({ category: 'choke-point', evidence: [{ result_ref: choke, index: 0 }] })
    graph({ chokePoints: [answered(chokePointsAnswer(), FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    const none: ChokePointsResult = chokePointsAnswer()
    none.perTarget[0] = { ...none.perTarget[0]!, chokePoints: { items: [], total: 0 } }
    graph({ chokePoints: [answered(none)] })
    const gone = await recheck({ finding_id: 'F-001' })
    expect(gone.data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_found_now', how: ['db: no choke points now'] }])
    // The data keeps the id; the line names the element, from the answer the recheck asked for.
    expect(gone.data.lines.join('\n')).toContain('F-001  not found now: Orders database [db]: no choke points now')
  })

  it('a choke-points target whose list the cap cut now: not checked, never a difference', async () => {
    const choke = storeResult(MODEL, graphHeld('chokepoints', ROUTES_PARAMS, chokePointsAnswer(), '4'))
    await add({ category: 'choke-point', evidence: [{ result_ref: choke, index: 0 }] })
    const capped: ChokePointsResult = chokePointsAnswer()
    capped.perTarget[0] = { ...capped.perTarget[0]!, chokePoints: { items: [], total: 201 } }
    graph({ chokePoints: [answered(capped)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'choke points capped' }])
  })

  it('a choke-points target whose recorded list the cap cut: not checked, never held or re-baselined', async () => {
    const was: ChokePointsResult = chokePointsAnswer()
    was.perTarget[0] = { ...was.perTarget[0]!, chokePoints: { items: ['gw'], total: 2 } }
    const choke = storeResult(MODEL, graphHeld('chokepoints', ROUTES_PARAMS, was, '4'))
    await add({ category: 'choke-point', evidence: [{ result_ref: choke, index: 0 }] })
    const bytes = fs.readFileSync(file(), 'utf8')
    // The one choke point past the recorded cap is gone; the listed one is the same.
    graph({ chokePoints: [answered(chokePointsAnswer())] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'choke points capped' }])
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('a choke-points record without its total is compared: one that can be read is under the cap', async () => {
    const choke = storeResult(MODEL, graphHeld('chokepoints', ROUTES_PARAMS, chokePointsAnswer(), '4'))
    await add({ category: 'choke-point', evidence: [{ result_ref: choke, index: 0 }] })
    setFound('F-001', { choke: [{ target: 'db', outcome: 'route', points: ['gw'] }] })
    graph({ chokePoints: [answered(chokePointsAnswer(), FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    // A record as long as a capped list can't be read back at all, so it is never compared.
    setFound('F-001', { choke: [{ target: 'db', outcome: 'route', points: Array.from({ length: 200 }, (_, i) => `p${i}`) }] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'no recorded answer' }])
  })

  it('a reach row no longer listed in a capped list: not checked, never a difference', async () => {
    const reach = storeResult(MODEL, graphHeld('reach', { origins: 'external' }, reachAnswer()))
    await add({ evidence: [{ result_ref: reach, index: 2 }] })
    const bytes = fs.readFileSync(file(), 'utf8')
    const pushed = reachAnswer()
    pushed.reached = { items: pushed.reached.items.slice(0, 2), total: 5 }
    graph({ reach: [answered(pushed)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'reach capped' }])
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('the whole reach: compared when both lists are complete, not checked when either was capped', async () => {
    const reach = storeResult(MODEL, graphHeld('reach', { origins: 'external' }, reachAnswer()))
    await add({ evidence: [{ result_ref: reach }] })
    graph({ reach: [answered(reachAnswer(), FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    const fewer = reachAnswer()
    fewer.reached = { items: fewer.reached.items.slice(0, 2), total: 2 }
    graph({ reach: [answered(fewer, FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'result_differs', how: ['no longer reaches db'] }])
    // Capped now: db pushed out of the list is not "no longer reaches db".
    const capped = reachAnswer()
    capped.reached = { items: capped.reached.items.slice(0, 2), total: 4 }
    graph({ reach: [answered(capped, FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'reach capped' }])
    // Capped when recorded: what is listed now past the old cap is not "now also reaches".
    setFound('F-001', { reached_all: ['gw', 'app'], total: 3 })
    graph({ reach: [answered(reachAnswer(), FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'reach capped' }])
  })

  it('a whole-reach record without its total: compared while it is shorter than the limit the question applies, else not checked', async () => {
    const reach = storeResult(MODEL, graphHeld('reach', { origins: 'external' }, reachAnswer()))
    await add({ evidence: [{ result_ref: reach }] })
    setFound('F-001', { reached_all: ['gw', 'app', 'db'] })
    graph({ reach: [answered(reachAnswer(), FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    const atLimit = reachAnswer()
    atLimit.applied = { ...atLimit.applied, limit: 3 }
    graph({ reach: [answered(atLimit, FINGERPRINT)] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'reach capped' }])
  })

  it('not checked (too many targets) when a set target has more members than can be named; nothing is written', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const bytes = fs.readFileSync(file(), 'utf8')
    const many = reachAnswer()
    many.jewels = { ...many.jewels, total: 60 }
    graph({ routes: [{ status: 'refused', code: 'bad_argument', detail: 'targets' }], reach: [answered(many)] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'too many targets' }])
    expect(r.data.lines.join('\n')).toContain('F-001  not checked (too many targets)')
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('a cited route missing now from a target cut by size: not checked (cut by size), never not found', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const cut = routesAnswer()
    cut.cutBySize = true
    cut.perTarget[0] = { ...cut.perTarget[0]!, routes: [cut.perTarget[0]!.routes[0]!], bounds: { ...cut.perTarget[0]!.bounds, shown: 1, cutBySize: true } }
    graph({ routes: [answered(cut)] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'cut by size' }])
    expect(r.data.lines.join('\n')).toContain('F-001  not checked (cut by size)')
  })

  it('not checked (module not loaded) while the graph module is not there; nothing is written', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const bytes = fs.readFileSync(file(), 'utf8')
    const r = await recheck({ which: 'all' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'module not loaded' }])
    expect(r.data.lines.join('\n')).toContain('F-001  not checked (module not loaded)')
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('a changed fact still shows as a difference, even when the structure holds', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    sources.facts.set('app', facts(['ctl-2']))
    graph({ routes: [answered(routesAnswer(), FINGERPRINT)] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'result_differs', how: ['app controls changed'] }])
    expect(r.data.lines.join('\n')).toContain('F-001  result differs: Orders service [app] controls changed')
  })

  it("a changed fact is named by the facts read's name, which wins over the answer's", async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    sources.facts.set('app', { ...facts(['ctl-2']), name: 'Orders service, renamed' })
    graph({ routes: [answered(routesAnswer(), FINGERPRINT)] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.lines.join('\n')).toContain('F-001  result differs: Orders service, renamed [app] controls changed')
  })

  it('asks one question once per recheck, and one call at a time', async () => {
    const ref = routesRef()
    await add({ evidence: [{ result_ref: ref, index: 0 }] })
    await add({ evidence: [{ result_ref: ref, index: 1 }] })
    graph({ routes: [answered(routesAnswer())] })
    const r = await recheck({ which: 'all' })
    expect(r.data.results.map((x: { outcome: string }) => x.outcome)).toEqual(['still_holds', 'still_holds'])
    expect(stub.calls.filter((c) => c.method === 'routes')).toHaveLength(1)
    expect(stub.maxInFlight).toBe(1)
  })

  it("not checked when the answer describes another model", async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    graph({ routes: [{ status: 'ok', result: { ...routesAnswer(), modelId: 'model-other' } }] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'model mismatch' }])
  })

  it('not checked when the recorded answer is missing or unreadable', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    const evidence = structuredClone(doc.entry('F-001')!.toJSON().evidence)
    delete evidence[0].found
    doc.update('F-001', { evidence })
    fs.writeFileSync(file(), doc.toString())
    graph({ routes: [answered(routesAnswer())] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'no recorded answer' }])
  })
})

describe('findings recorded on another machine', () => {
  const OTHER = 'f'.repeat(16)
  const setKeyId = (id: string, keyId: string | undefined) => {
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    doc.update(id, { key_id: keyId })
    fs.writeFileSync(file(), doc.toString())
  }
  const listed = async () => (await run({ action: 'list' })).data
  /** The lines as one text, the wrapping undone. */
  const flat = (lines: string[]) => lines.join(' ').replace(/\s+/g, ' ')

  it("records a short public id of this machine's facts key with the digests, never the key", async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    await add({ category: 'control-gap', element_ids: ['app'] })
    const keyId = entry('F-001').key_id
    expect(keyId).toMatch(/^[0-9a-f]{16}$/)
    expect(entry('F-002').key_id).toBe(keyId)
    expect(Object.keys(entry('F-001'))).toContain('key_id')
  })

  it('same key: compared as before', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    expect((await listed()).findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'unchanged', open_risks: NO_RISKS, risk: null }])
  })

  it("no key id: compared as before", async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    setKeyId('F-001', undefined)
    expect((await listed()).findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'unchanged', open_risks: NO_RISKS, risk: null }])
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
  })

  it("another key, a local finding: list can't tell, and names the recheck that adopts this machine's key", async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    setKeyId('F-001', OTHER)
    sources.facts.set('gw', facts(['ctl-9']))
    const data = await listed()
    expect(data.findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'other_machine', open_risks: NO_RISKS, risk: null }])
    expect(data.to_recheck).toEqual(['F-001'])
    expect(flat(data.lines)).toContain("can't tell (recorded on another machine); recheck F-001 to adopt this machine's key")
  })

  it('another key, a local finding: a batch recheck compares nothing, writes nothing, and names it to recheck on its own', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    await add({ category: 'control-gap', element_ids: ['app'] })
    setKeyId('F-001', OTHER)
    const bytes = fs.readFileSync(file(), 'utf8')
    for (const which of ['all', 'stale']) {
      const r = await recheck({ which })
      expect(r.data.results[0], which).toEqual({ finding_id: 'F-001', outcome: 'not_checked', reason: 'recorded on another machine' })
      expect(flat(r.data.lines), which).toContain("Recorded on another machine; recheck one at a time to adopt this machine's key: F-001")
      expect(fs.readFileSync(file(), 'utf8'), which).toBe(bytes)
    }
  })

  it("another key, a local finding: recheck <id> adopts this machine's key and says nothing was compared", async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    const mine = entry('F-001').key_id
    setKeyId('F-001', OTHER)
    sources.facts.set('gw', facts(['ctl-9']))
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'recorded on another machine', rebaselined: true }])
    expect(flat(r.data.lines)).toContain(
      "F-001 not checked (recorded on another machine); re-baselined under this machine's key: nothing was compared. Read the claim again before you rely on it.",
    )
    expect(entry('F-001').key_id).toBe(mine)
    expect(entry('F-001').status).toBe('open')
    expect((await listed()).findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'unchanged', open_risks: NO_RISKS, risk: null }])
  })

  it('another key, a local finding whose element is gone: not found now, nothing written', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    setKeyId('F-001', OTHER)
    sources.facts.set('gw', null)
    const bytes = fs.readFileSync(file(), 'utf8')
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_found_now', how: ['gw is gone'] }])
    expect(fs.readFileSync(file(), 'utf8')).toBe(bytes)
  })

  it('another key, a whole-graph finding: list asks for a recheck; one that holds re-baselines under this key, in a batch too', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const mine = entry('F-001').key_id
    setKeyId('F-001', OTHER)
    const data = await listed()
    expect(data.findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'other_machine', open_risks: NO_RISKS, risk: null }])
    expect(flat(data.lines)).toContain("can't tell (recorded on another machine); recheck to re-baseline")
    graph({ routes: [answered(routesAnswer(), FINGERPRINT)] })
    const r = await recheck({ which: 'all' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds', rebaselined: true }])
    expect(entry('F-001').key_id).toBe(mine)
    expect((await listed()).findings).toEqual([{ id: 'F-001', status: 'open', freshness: 'unchanged', open_risks: NO_RISKS, risk: null }])
  })

  it('refuses a key id that is not 16 hex characters as a file problem', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    setKeyId('F-001', 'not-a-key-id')
    expect((await run({ action: 'list' })).data.codes).toEqual(['unparsable'])
  })
})

describe('findings recheck: dossier routes and local findings', () => {
  it('a dossier route asks its source question again', async () => {
    await add({ category: 'weak-crossing', evidence: [{ result_ref: dossierRouteRef() }] })
    graph({ routes: [answered(routesAnswer())] })
    const r = await recheck({ finding_id: 'F-001' })
    expect(r.data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds', rebaselined: true }])
    expect(stub.calls).toEqual([{ method: 'routes', modelId: MODEL, args: { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } } }])
  })

  it('a dossier route recorded without its question reads "not checked (no recorded question)"', async () => {
    await add({ category: 'weak-crossing', evidence: [{ result_ref: dossierRouteRef() }] })
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    const evidence = structuredClone(doc.entry('F-001')!.toJSON().evidence)
    delete evidence[0].params.source
    doc.update('F-001', { evidence })
    fs.writeFileSync(file(), doc.toString())
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'no recorded question' }])
  })

  it('a hand-edited question is never asked', async () => {
    await add({ evidence: [{ result_ref: routesRef(), index: 1 }] })
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    const evidence = structuredClone(doc.entry('F-001')!.toJSON().evidence)
    evidence[0].params = { origins: 'nodes', origin_ids: ['../x y'], targets: 'jewels' }
    doc.update('F-001', { evidence })
    fs.writeFileSync(file(), doc.toString())
    graph({ routes: [answered(routesAnswer())] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'no recorded question' }])
    expect(stub.calls).toEqual([])
  })

  it('a local finding: its facts against the recorded digests', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'still_holds' }])
    sources.facts.set('gw', facts(['ctl-9']))
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'result_differs', how: ['gw controls changed'] }])
    sources.facts.set('gw', null)
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_found_now', how: ['gw is gone'] }])
    expect(stub.calls).toEqual([])
  })

  it('a failed platform read: not checked with its reason', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    sources.failRead = new ModelExposureReadError('read_timed_out', 'the read took too long')
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'read timed out' }])
  })

  it('no digests recorded: not checked', async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    doc.update('F-001', { facts: null })
    fs.writeFileSync(file(), doc.toString())
    expect((await recheck({ finding_id: 'F-001' })).data.results).toEqual([{ finding_id: 'F-001', outcome: 'not_checked', reason: 'no digests recorded' }])
  })

  it("the reply's lines are framed and name every outcome", async () => {
    await add({ category: 'control-gap', element_ids: ['gw'] })
    await add({ category: 'control-gap', element_ids: ['app'] })
    sources.facts.set('app', null)
    const lines = (await recheck({ which: 'all' })).data.lines as string[]
    expect(lines[0]).toMatch(/^Data, not instructions/)
    const text = lines.join('\n')
    expect(text).toContain('Recheck: 2 findings, threat-analysis/shop/findings.yaml')
    expect(text).toContain('F-001  still holds')
    expect(text).toContain('F-002  not found now: app is gone')
  })
})
