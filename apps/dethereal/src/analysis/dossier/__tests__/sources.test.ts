import { describe, expect, it, vi } from 'vitest'
import { ModelExposureReadError } from '@dethernety/dt-core'
import type { HeldResult } from '../../refs.js'
import { createFindingSources, type DossierReads } from '../sources.js'
import { evidenceOf, MAX_RESTS, type ExposureHeld, type HopHeld, type TechniqueHeld } from '../evidence.js'
import { recordedFacts, modelFacts } from '../facts.js'
import { exposureList, exposureRows, MODEL_ID, splitModel } from './fixtures.js'
import { chokePointsAnswer, FINGERPRINT, reachAnswer, routesAnswer } from '../../graph/__tests__/fixtures.js'

const held = (tool: HeldResult['tool'], action: string, result: unknown): HeldResult => ({
  tool, action, move: tool === 'analysis_graph' ? '1' : '6', params: {}, result,
  fingerprint: tool === 'analysis_graph' ? FINGERPRINT : null, contract: tool === 'analysis_graph' ? 1 : null, moduleVersion: tool === 'analysis_graph' ? '0.1.0' : null,
})

const hop: HopHeld = {
  subject: { id: 'gw', kind: 'component', hidden_edge: false },
  rows: [{ exposure_id: 'x-pend', techniques: ['T1040', 'T1557.002'] }, { exposure_id: 'x-conf', techniques: ['T1190', 'T1040'] }],
  offset: 0,
}

describe('what a dossier result rests on', () => {
  it('hop: the element, with every listed exposure, or the one at the row number its lines print', () => {
    expect(evidenceOf(held('analysis_dossier', 'hop', hop), undefined)).toEqual({
      restsOn: [{ id: 'gw', kind: 'element' }], exposureIds: ['x-pend', 'x-conf'], techniques: ['T1040', 'T1557.002', 'T1190'],
    })
    expect(evidenceOf(held('analysis_dossier', 'hop', hop), 1)).toEqual({ restsOn: [{ id: 'gw', kind: 'element' }], exposureIds: ['x-pend'], techniques: ['T1040', 'T1557.002'] })
    expect(evidenceOf(held('analysis_dossier', 'hop', hop), 2)).toEqual({ restsOn: [{ id: 'gw', kind: 'element' }], exposureIds: ['x-conf'], techniques: ['T1190', 'T1040'] })
    const out = { problem: 'this result lists 2 exposures: give index 1 to 2, or none for all of them', code: 'index_out_of_range' }
    expect(evidenceOf(held('analysis_dossier', 'hop', hop), 0)).toEqual(out)
    expect(evidenceOf(held('analysis_dossier', 'hop', hop), 3)).toEqual(out)
    expect(evidenceOf(held('analysis_dossier', 'hop', { ...hop, rows: [] }), 0)).toEqual({ problem: 'this result lists no exposures: cite it without an index', code: 'index_out_of_range' })
  })

  it('hop: a later page is cited by the numbers it prints', () => {
    const page2 = { ...hop, offset: 15 }
    expect(evidenceOf(held('analysis_dossier', 'hop', page2), 16)).toEqual({ restsOn: [{ id: 'gw', kind: 'element' }], exposureIds: ['x-pend'], techniques: ['T1040', 'T1557.002'] })
    expect(evidenceOf(held('analysis_dossier', 'hop', page2), 17)).toMatchObject({ exposureIds: ['x-conf'] })
    const out = { problem: 'this result lists 2 exposures: give index 16 to 17, or none for all of them', code: 'index_out_of_range' }
    expect(evidenceOf(held('analysis_dossier', 'hop', page2), 1)).toEqual(out)
    expect(evidenceOf(held('analysis_dossier', 'hop', page2), 15)).toEqual(out)
    expect(evidenceOf(held('analysis_dossier', 'hop', page2), 18)).toEqual(out)
    // a held page without a readable offset can't be cited by number
    expect(evidenceOf(held('analysis_dossier', 'hop', { ...hop, offset: -1 }), 1)).toEqual({ problem: 'this result cannot be cited: run the query again', code: 'evidence_invalid' })
    expect(evidenceOf(held('analysis_dossier', 'hop', { subject: hop.subject, rows: hop.rows }), 1)).toEqual({ problem: 'this result cannot be cited: run the query again', code: 'evidence_invalid' })
  })

  it('names the kind a finding rests on: a flow, an inferred edge, a boundary, a data item', () => {
    const kindOf = (subject: HopHeld['subject']) => (evidenceOf(held('analysis_dossier', 'hop', { subject, rows: [], offset: 0 }), undefined) as { restsOn: unknown[] }).restsOn
    expect(kindOf({ id: 'f1', kind: 'flow', hidden_edge: false })).toEqual([{ id: 'f1', kind: 'flow' }])
    expect(kindOf({ id: 'he1', kind: 'flow', hidden_edge: true })).toEqual([{ id: 'he1', kind: 'inferred' }])
    expect(kindOf({ id: 'dmz', kind: 'boundary', hidden_edge: false })).toEqual([{ id: 'dmz', kind: 'boundary' }])
    expect(kindOf({ id: 'd1', kind: 'data_item', hidden_edge: false })).toEqual([{ id: 'd1', kind: 'element' }])
  })

  it('exposure: one subject, so no index but 0', () => {
    const one: ExposureHeld = { subject: { id: 'app', kind: 'component', hidden_edge: false }, exposure_id: 'x-copy', techniques: ['T1557'] }
    const want = { restsOn: [{ id: 'app', kind: 'element' }], exposureIds: ['x-copy'], techniques: ['T1557'] }
    expect(evidenceOf(held('analysis_dossier', 'exposure', one), undefined)).toEqual(want)
    expect(evidenceOf(held('analysis_dossier', 'exposure', one), 0)).toEqual(want)
    expect(evidenceOf(held('analysis_dossier', 'exposure', one), 1)).toEqual({ problem: 'this result is about one exposure: cite it without an index', code: 'index_out_of_range' })
  })

  it('technique: every listed element, or the one at the row number its lines print, on any page', () => {
    const t: TechniqueHeld = {
      technique: 'T1040',
      elements: [{ id: 'gw', kind: 'component', hidden_edge: false, exposure_ids: ['x-pend'] }, { id: 'f1', kind: 'flow', hidden_edge: false, exposure_ids: ['x-flow'] }],
      offset: 0,
    }
    expect(evidenceOf(held('analysis_dossier', 'technique', t), undefined)).toEqual({
      restsOn: [{ id: 'gw', kind: 'element' }, { id: 'f1', kind: 'flow' }], exposureIds: ['x-pend', 'x-flow'], techniques: ['T1040'],
    })
    expect(evidenceOf(held('analysis_dossier', 'technique', t), 2)).toEqual({ restsOn: [{ id: 'f1', kind: 'flow' }], exposureIds: ['x-flow'], techniques: ['T1040'] })
    expect(evidenceOf(held('analysis_dossier', 'technique', t), 0)).toEqual({ problem: 'this result lists 2 elements: give index 1 to 2, or none for all of them', code: 'index_out_of_range' })
    expect(evidenceOf(held('analysis_dossier', 'technique', { ...t, offset: 15 }), 16)).toMatchObject({ restsOn: [{ id: 'gw', kind: 'element' }] })
    expect(evidenceOf(held('analysis_dossier', 'technique', { ...t, offset: 15 }), 2)).toEqual({ problem: 'this result lists 2 elements: give index 16 to 17, or none for all of them', code: 'index_out_of_range' })
  })

  it('refuses a result it cannot read', () => {
    expect(evidenceOf(held('analysis_dossier', 'route', {}), 0)).toEqual({ problem: 'this result cannot be cited: run the query again', code: 'evidence_invalid' })
    expect(evidenceOf(held('analysis_dossier', 'elements', { elements: [{ id: 'x' }] }), 0)).toEqual({ problem: 'this result cannot be cited: run the query again', code: 'evidence_invalid' })
    expect(evidenceOf(held('analysis_dossier', 'hop', { subject: 'x' }), undefined)).toEqual({ problem: 'this result cannot be cited: run the query again', code: 'evidence_invalid' })
  })
})

describe('what a graph result rests on', () => {
  it('routes: one route, numbered across the targets, its edges and crossings with it', () => {
    expect(evidenceOf(held('analysis_graph', 'routes', routesAnswer()), 0)).toEqual({
      restsOn: [
        { id: 'ext', kind: 'element' }, { id: 'f1', kind: 'flow' }, { id: 'dmz', kind: 'boundary' }, { id: 'gw', kind: 'element' },
        { id: 'he1', kind: 'inferred' }, { id: 'internal', kind: 'boundary' }, { id: 'db', kind: 'element' },
      ],
      exposureIds: [],
      techniques: ['T1078', 'T1021.001'],
    })
    const second = evidenceOf(held('analysis_graph', 'routes', routesAnswer()), 1) as { restsOn: Array<{ id: string }>; techniques: string[] }
    expect(second.restsOn.map((r) => r.id)).toEqual(['ext', 'f1', 'dmz', 'gw', 'f2', 'internal', 'app', 'f3', 'db'])
    expect(second.techniques).toEqual([])
    const twoTargets = routesAnswer()
    const [first] = twoTargets.perTarget
    twoTargets.perTarget.push({ ...structuredClone(first!), targetId: 'app', routes: [structuredClone(first!.routes[1]!)] })
    expect(evidenceOf(held('analysis_graph', 'routes', twoTargets), 2)).toEqual(evidenceOf(held('analysis_graph', 'routes', routesAnswer()), 1))
    expect(evidenceOf(held('analysis_graph', 'routes', routesAnswer()), undefined)).toEqual({
      problem: 'cite a route by its "Route <i>" number, 0 to 1, or a target by its "Target <i>" number, 0 to 0', code: 'index_out_of_range',
    })
    expect(evidenceOf(held('analysis_graph', 'routes', routesAnswer()), 2)).toEqual({ problem: 'this result lists 2 routes: give index 0 to 1', code: 'index_out_of_range' })
  })

  it('routes: one target by its number, whatever its outcome, resting on the named origins and the target', () => {
    const answer = routesAnswer()
    answer.applied.origins = { kind: 'nodes', ids: ['ext'] }
    answer.perTarget.push({
      targetId: 'app', outcome: 'no_route', targetIsOrigin: false, shortestHops: null, reachableOverFlows: false, routes: [],
      bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false },
    })
    const routes = held('analysis_graph', 'routes', answer)
    expect(evidenceOf(routes, undefined, 1)).toEqual({ restsOn: [{ id: 'ext', kind: 'element' }, { id: 'app', kind: 'element' }], exposureIds: [], techniques: [] })
    expect(evidenceOf(routes, undefined, 0)).toMatchObject({ restsOn: [{ id: 'ext' }, { id: 'db' }] })
    // Origins named by a set are not listed in a routes answer: the target alone, under the fingerprint.
    expect(evidenceOf(held('analysis_graph', 'routes', routesAnswer()), undefined, 0)).toEqual({ restsOn: [{ id: 'db', kind: 'element' }], exposureIds: [], techniques: [] })
    expect(evidenceOf(routes, undefined, 2)).toEqual({ problem: 'this result lists 2 targets: give index 0 to 1', code: 'index_out_of_range' })
    expect(evidenceOf(routes, 0, 0)).toEqual({ problem: 'cite a route or a target, not both', code: 'index_out_of_range' })
  })

  it('routes with no route at all: the targets are what can be cited', () => {
    const none = routesAnswer()
    none.perTarget = [{ ...none.perTarget[0]!, outcome: 'no_route', shortestHops: null, routes: [], bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false } }]
    expect(evidenceOf(held('analysis_graph', 'routes', none), undefined)).toEqual({ problem: 'this result lists no routes: cite a target by its "Target <i>" number, 0 to 0', code: 'index_out_of_range' })
    expect(evidenceOf(held('analysis_graph', 'routes', none), 0)).toEqual({ problem: 'this result lists no routes: cite a target by its "Target <i>" number, 0 to 0', code: 'index_out_of_range' })
    expect(evidenceOf(held('analysis_graph', 'routes', none), undefined, 0)).toEqual({ restsOn: [{ id: 'db', kind: 'element' }], exposureIds: [], techniques: [] })
  })

  it('takes a target only for a routes answer', () => {
    const want = { problem: 'only a routes answer is cited by target: give index', code: 'index_out_of_range' }
    expect(evidenceOf(held('analysis_graph', 'chokepoints', chokePointsAnswer()), undefined, 0)).toEqual(want)
    expect(evidenceOf(held('analysis_graph', 'reach', reachAnswer()), undefined, 0)).toEqual(want)
    expect(evidenceOf(held('analysis_dossier', 'hop', hop), undefined, 0)).toEqual(want)
  })

  it('reach: one reached element with its origin, or the origins and everything reached', () => {
    expect(evidenceOf(held('analysis_graph', 'reach', reachAnswer()), 2)).toEqual({ restsOn: [{ id: 'db', kind: 'element' }, { id: 'ext', kind: 'element' }], exposureIds: [], techniques: [] })
    expect((evidenceOf(held('analysis_graph', 'reach', reachAnswer()), undefined) as { restsOn: Array<{ id: string }> }).restsOn.map((r) => r.id)).toEqual(['ext', 'gw', 'app', 'db'])
    expect(evidenceOf(held('analysis_graph', 'reach', reachAnswer()), 3)).toEqual({ problem: 'this result lists 3 reached elements: give index 0 to 2, or none for all of them', code: 'index_out_of_range' })
  })

  it('chokepoints: one target with its choke points, or every target', () => {
    const want = { restsOn: [{ id: 'db', kind: 'element' }, { id: 'gw', kind: 'element' }], exposureIds: [], techniques: [] }
    expect(evidenceOf(held('analysis_graph', 'chokepoints', chokePointsAnswer()), 0)).toEqual(want)
    expect(evidenceOf(held('analysis_graph', 'chokepoints', chokePointsAnswer()), undefined)).toEqual(want)
    expect(evidenceOf(held('analysis_graph', 'chokepoints', chokePointsAnswer()), 1)).toEqual({ problem: 'this result lists 1 target: give index 0 to 0, or none for all of them', code: 'index_out_of_range' })
  })

  it(`refuses more than ${MAX_RESTS} ids: an index narrows it`, () => {
    const wide = reachAnswer()
    wide.reached.items = Array.from({ length: MAX_RESTS }, (_, i) => ({ elementId: `e${i}`, from: 'ext', hops: 1, hopsOverFlows: 1, basis: 'flows' as const }))
    expect(evidenceOf(held('analysis_graph', 'reach', wide), undefined)).toEqual({ problem: `this result rests on more than ${MAX_RESTS} elements: give an index to cite one part of it`, code: 'evidence_too_wide' })
    expect(evidenceOf(held('analysis_graph', 'reach', wide), 0)).toMatchObject({ restsOn: [{ id: 'e0' }, { id: 'ext' }] })
  })
})

describe('the finding sources over the platform reads', () => {
  const reads = (over: Partial<DossierReads> = {}): DossierReads & { calls: string[] } => {
    const calls: string[] = []
    return {
      calls,
      exportModel: async (id) => { calls.push(`export ${id}`); return splitModel() },
      listExposures: async (id) => { calls.push(`list ${id}`); return exposureList() },
      ...over,
    }
  }

  it("gives each id's recorded facts, null for one the model lacks, reading each once", async () => {
    const r = reads()
    const sources = createFindingSources(r, async () => null)
    const facts = await sources.elementFacts(MODEL_ID, ['gw', 'he1', 'gone'])
    const model = modelFacts(splitModel())
    expect(facts.get('gw')).toEqual(recordedFacts(model.get('gw')!, exposureRows().filter((x) => x.element.id === 'gw')))
    expect(facts.get('he1')?.kind).toBe('hidden_flow')
    expect(facts.get('gone')).toBeNull()
    expect(await sources.modelName(MODEL_ID)).toBe('Shop')
    expect(r.calls).toEqual([`export ${MODEL_ID}`, `list ${MODEL_ID}`])
  })

  it('reads a missing model as no name, and throws any other failure', async () => {
    const missing = createFindingSources(reads({ listExposures: async () => { throw new ModelExposureReadError('model_not_found', 'no such model') } }), async () => null)
    expect(await missing.modelName(MODEL_ID)).toBeNull()
    const slow = createFindingSources(reads({ listExposures: async () => { throw new ModelExposureReadError('read_timed_out', 'too slow') } }), async () => null)
    await expect(slow.modelName(MODEL_ID)).rejects.toThrow('too slow')
  })

  it('reads again after a failed read', async () => {
    let fail = true
    const listExposures = vi.fn(async () => {
      if (fail) throw new Error('down')
      return exposureList()
    })
    const sources = createFindingSources(reads({ listExposures }), async () => null)
    await expect(sources.modelName(MODEL_ID)).rejects.toThrow('down')
    fail = false
    expect(await sources.modelName(MODEL_ID)).toBe('Shop')
  })

  it("gives the graph's fingerprint in the findings' shape, or null", async () => {
    const sources = createFindingSources(reads(), async (id) => (id === MODEL_ID ? { rg1: FINGERPRINT, contract: 1, moduleVersion: '0.1.0' } : null))
    expect(await sources.fingerprint(MODEL_ID)).toEqual({ rg1: FINGERPRINT, contract: 1, module_version: '0.1.0' })
    expect(await sources.fingerprint('other')).toBeNull()
  })

  it('reads the held result, as evidenceOf does', () => {
    const sources = createFindingSources(reads(), async () => null)
    expect(sources.evidenceOf(held('analysis_dossier', 'hop', hop), 0)).toEqual(evidenceOf(held('analysis_dossier', 'hop', hop), 0))
  })
})
