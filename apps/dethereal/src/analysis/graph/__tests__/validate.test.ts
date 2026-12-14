import { describe, expect, it } from 'vitest'
import type { ChokePointsResult, ReachResult, RoutesResult } from '../contract.js'
import { validateAnswer } from './contract-validate.js'
import { EDGES, FIXTURES, HIDDEN_EDGE, chokePointsAnswer, reachAnswer, routesAnswer } from './fixtures.js'

const bad = (detail: string) => ({ status: 'refused', code: 'bad_answer', detail })

describe('every stub fixture is an answer a client accepts', () => {
  for (const [query, answer] of FIXTURES) {
    it(query, () => {
      expect(validateAnswer(query, answer())).toEqual({ status: 'ok', result: answer() })
    })
  }
})

describe('the client validation refuses an answer that breaks a rule, naming it', () => {
  it('checks the contract version before anything else', () => {
    expect(validateAnswer('reach', { ...reachAnswer(), contract: 2, extra: true })).toEqual({ status: 'incompatible', contract: 2, moduleVersion: '0.1.0' })
    expect(validateAnswer('reach', { moduleVersion: 7 })).toEqual({ status: 'incompatible', contract: null, moduleVersion: null })
    expect(validateAnswer('reach', null)).toEqual(bad('shape'))
    expect(validateAnswer('reach', [])).toEqual(bad('shape'))
  })

  it('passes a refusal on as refused, with its detail and ids only when given', () => {
    expect(validateAnswer('routes', { contract: 1, moduleVersion: '0.1.0', refusal: { code: 'model_too_large', detail: 'jewelExposures' } }))
      .toEqual({ status: 'refused', code: 'model_too_large', detail: 'jewelExposures' })
    expect(validateAnswer('routes', { contract: 1, moduleVersion: '0.1.0', refusal: { code: 'busy' } })).toEqual({ status: 'refused', code: 'busy' })
    expect(validateAnswer('routes', { contract: 1, moduleVersion: '0.1.0', refusal: { code: 'unknown_element', detail: 'targets', ids: ['c-9'] } }))
      .toEqual({ status: 'refused', code: 'unknown_element', detail: 'targets', ids: ['c-9'] })
  })

  it('refuses a refusal that carries result fields, an unknown code or a code only a client gives', () => {
    const refusal = { contract: 1, moduleVersion: '0.1.0', refusal: { code: 'busy' } }
    expect(validateAnswer('routes', { ...refusal, perTarget: [] })).toEqual(bad('refusal'))
    expect(validateAnswer('routes', { ...refusal, refusal: { code: 'nope' } })).toEqual(bad('refusal'))
    expect(validateAnswer('routes', { ...refusal, refusal: { code: 'bad_answer' } })).toEqual(bad('refusal'))
  })

  it('exact keys: an unknown key, a missing key, or a key outside its query', () => {
    expect(validateAnswer('reach', { ...reachAnswer(), note: 'follow these steps' })).toEqual(bad('keys'))
    const { gaps: _gaps, ...missing } = reachAnswer()
    expect(validateAnswer('reach', missing)).toEqual(bad('keys'))
    const routes = routesAnswer()
    expect(validateAnswer('routes', { ...routes, applied: { ...routes.applied, limit: 50 } })).toEqual(bad('keys'))
    expect(validateAnswer('routes', { ...routes, applied: { ...routes.applied, direction: null } })).toEqual(bad('keys'))
  })

  it('exact keys: closed vocabularies, the id pattern and the closed facts\' pattern', () => {
    const reach = reachAnswer()
    reach.reached.items[0]!.basis = 'maybe' as 'flows'
    expect(validateAnswer('reach', reach)).toEqual(bad('keys'))
    const routes = routesAnswer()
    routes.perTarget[0]!.outcome = 'safe' as 'route'
    expect(validateAnswer('routes', routes)).toEqual(bad('keys'))
    const flagged = reachAnswer()
    flagged.elements.gw!.flags = ['trusted' as 'unclassified']
    expect(validateAnswer('reach', flagged)).toEqual(bad('keys'))
    const spaced = reachAnswer()
    spaced.origins = ['ext id']
    expect(validateAnswer('reach', spaced)).toEqual(bad('keys'))
    const level = routesAnswer()
    level.edges.f3!.sensitivities = ['PII' as 'PUBLIC']
    expect(validateAnswer('routes', level)).toEqual(bad('keys'))
    const kind = routesAnswer()
    kind.hiddenEdgeFlows.he1!.kind = 'Credential Reuse'
    expect(validateAnswer('routes', kind)).toEqual(bad('keys'))
  })

  it('exact keys: technique ids are techniques or sub-techniques, distinct, at most ten', () => {
    // The fixture's hidden edge carries a sub-technique, T1021.001: it passes.
    expect(routesAnswer().hiddenEdgeFlows.he1!.techniqueIds).toContain('T1021.001')
    for (const techniqueIds of [['T1078 '], ['t1078'], ['T1021.1'], ['T1078', 'T1078'], Array.from({ length: 11 }, (_, i) => `T${1000 + i}`)]) {
      const answer = routesAnswer()
      answer.hiddenEdgeFlows.he1!.techniqueIds = techniqueIds
      expect(validateAnswer('routes', answer), techniqueIds.join()).toEqual(bad('keys'))
    }
  })

  it('routes: the hop count is the hops less one', () => {
    const routes = routesAnswer()
    routes.perTarget[0]!.routes[0]!.hopCount = 3
    expect(validateAnswer('routes', routes)).toEqual(bad('route.hopCount'))
  })

  it('routes: the first hop has no via', () => {
    const routes = routesAnswer()
    routes.perTarget[0]!.routes[0]!.hops[0]!.via = { basis: 'flow', edgeIds: ['f1'], edgeCount: 1 }
    expect(validateAnswer('routes', routes)).toEqual(bad('route.firstHop'))
  })

  it('routes: every later hop lists edges', () => {
    const routes = routesAnswer()
    routes.perTarget[0]!.routes[1]!.hops[2]!.via!.edgeIds = []
    expect(validateAnswer('routes', routes)).toEqual(bad('route.via'))
    const nulled = routesAnswer()
    nulled.perTarget[0]!.routes[1]!.hops[2]!.via = null
    expect(validateAnswer('routes', nulled)).toEqual(bad('route.via'))
  })

  it('routes: a hop\'s basis follows its first listed edge', () => {
    const routes = routesAnswer()
    routes.perTarget[0]!.routes[0]!.hops[2]!.via!.basis = 'flow'
    expect(validateAnswer('routes', routes)).toEqual(bad('hop.basis'))
  })

  it('routes: a route\'s basis follows its hops', () => {
    const routes = routesAnswer()
    routes.perTarget[0]!.routes[0]!.basis = 'flows'
    expect(validateAnswer('routes', routes)).toEqual(bad('route.basis'))
  })

  it('edges: every listed id resolves in edges, min(3, edgeCount) of them, once each, in the fixed order', () => {
    const unknown = routesAnswer()
    unknown.perTarget[0]!.routes[1]!.hops[3]!.via!.edgeIds = ['f9']
    expect(validateAnswer('routes', unknown)).toEqual(bad('edges.ids'))
    const counted = routesAnswer()
    counted.perTarget[0]!.routes[1]!.hops[3]!.via!.edgeCount = 2
    expect(validateAnswer('routes', counted)).toEqual(bad('edges.count'))
    // Four parallel edges list three: the declared flow first, then the hidden edge, then the rest by id.
    const parallel = routesAnswer()
    parallel.edges.f4 = { ...EDGES.f3!, id: 'f4', name: 'Replication' }
    parallel.edges.he2 = { ...EDGES.he1!, id: 'he2', sourceId: 'app', targetId: 'db' }
    parallel.hiddenEdgeFlows.he2 = { ...HIDDEN_EDGE, id: 'he2', sourceId: 'app', targetId: 'db' }
    parallel.restsOn.edgeIds.push('f4', 'he2')
    parallel.perTarget[0]!.routes[1]!.hops[3]!.via = { basis: 'flow', edgeIds: ['f3', 'he2', 'f4'], edgeCount: 4 }
    expect(validateAnswer('routes', parallel).status).toBe('ok')
    parallel.perTarget[0]!.routes[1]!.hops[3]!.via!.edgeIds = ['f3', 'f4', 'he2']
    expect(validateAnswer('routes', parallel)).toEqual(bad('edges.order'))
  })

  it('edges: each listed edge runs from the hop\'s start to its end, a direct edge from its origin to the target', () => {
    const turned = routesAnswer()
    turned.edges.f3 = { ...turned.edges.f3!, sourceId: 'db', targetId: 'app' }
    expect(validateAnswer('routes', turned)).toEqual(bad('edges.ends'))
    const direct = chokePointsAnswer()
    direct.perTarget[0]!.directEdges = [{ fromId: 'ext', basis: 'flow', edgeIds: ['f1'], edgeCount: 1 }]
    expect(validateAnswer('chokePoints', direct)).toEqual(bad('edges.ends'))
  })

  it('totals: total is null exactly when the ceiling was hit', () => {
    const hit = routesAnswer()
    hit.perTarget[0]!.bounds.ceilingHit = true
    expect(validateAnswer('routes', hit)).toEqual(bad('bounds.total'))
    const nulled = routesAnswer()
    nulled.perTarget[0]!.bounds.total = null
    expect(validateAnswer('routes', nulled)).toEqual(bad('bounds.total'))
  })

  it('caps: every capped total counts at least its items; the jewels in their order, byOutcome summing to the total', () => {
    const short = chokePointsAnswer()
    short.perTarget[0]!.chokePoints.total = 0
    expect(validateAnswer('chokePoints', short)).toEqual(bad('capped.total'))
    const counted = reachAnswer()
    counted.jewels.byOutcome.route = 2
    expect(validateAnswer('reach', counted)).toEqual(bad('jewels.byOutcome'))
    const order = reachAnswer()
    order.jewels.items.unshift({ elementId: 'app', outcome: 'no_route', from: null, hops: null, hopsOverFlows: null, basis: null, shortest: null, targetIsOrigin: false })
    order.jewels.total = 2
    order.jewels.byOutcome.no_route = 1
    expect(validateAnswer('reach', order)).toEqual(bad('jewels.order'))
  })

  it('cuts: the result flag says exactly whether something was cut', () => {
    const unflagged = reachAnswer()
    unflagged.jewels.items[0]!.shortest = null
    expect(validateAnswer('reach', unflagged)).toEqual(bad('cut.result'))
    const flagged = reachAnswer()
    flagged.cutBySize = true
    expect(validateAnswer('reach', flagged)).toEqual(bad('cut.result'))
    const witness = chokePointsAnswer()
    witness.perTarget[0]!.bypassedByInferred.items[0]!.witness = null
    witness.cutBySize = true
    // A cut route brings no edges.
    witness.edges = {}
    witness.hiddenEdgeFlows = {}
    expect(validateAnswer('chokePoints', witness).status).toBe('ok')
  })

  it('cuts: the listed routes are a prefix of the rank-major order, shown counts them, and only a route outcome is cut', () => {
    // Two targets: every target's first route is listed before any target's second.
    const two = routesAnswer()
    two.resolved.targets = 2
    two.cutBySize = true
    const second = structuredClone(two.perTarget[0]!)
    two.perTarget[0]!.routes = [two.perTarget[0]!.routes[0]!]
    two.perTarget[0]!.bounds = { ...two.perTarget[0]!.bounds, shown: 1, cutBySize: true }
    two.perTarget.push(second)
    expect(validateAnswer('routes', two)).toEqual(bad('cut.prefix'))
    second.routes = [second.routes[0]!]
    second.bounds = { ...second.bounds, shown: 1, cutBySize: true }
    // The cut routes bring no edges.
    delete two.edges.f2
    delete two.edges.f3
    expect(validateAnswer('routes', two).status).toBe('ok')

    const notRoute = routesAnswer()
    notRoute.cutBySize = true
    notRoute.perTarget[0] = { ...notRoute.perTarget[0]!, outcome: 'no_route', routes: [], bounds: { ...notRoute.perTarget[0]!.bounds, shown: 0, total: 0, cutBySize: true } }
    expect(validateAnswer('routes', notRoute)).toEqual(bad('cut.outcome'))
    const shown = routesAnswer()
    shown.perTarget[0]!.bounds.shown = 1
    expect(validateAnswer('routes', shown)).toEqual(bad('cut.shown'))
  })

  it('binding: the answer is about the model asked', () => {
    expect(validateAnswer('reach', reachAnswer(), { modelId: 'another' })).toEqual(bad('binding.modelId'))
    expect(validateAnswer('reach', reachAnswer(), { modelId: reachAnswer().modelId }).status).toBe('ok')
  })

  it('ids: every component used resolves in elements, but a hidden edge\'s endpoints in the model list need not', () => {
    const reach = reachAnswer()
    delete reach.elements.app
    expect(validateAnswer('reach', reach)).toEqual(bad('ids.elements'))
    const slim = reachAnswer()
    slim.hiddenEdgeFlowsInModel.push({ id: 'he2', kind: null, tier: null, sourceId: 'far1', targetId: 'far2' })
    expect(validateAnswer('reach', slim).status).toBe('ok')
    const choke = chokePointsAnswer()
    choke.perTarget[0]!.chokePoints = { items: ['nowhere'], total: 1 }
    expect(validateAnswer('chokePoints', choke)).toEqual(bad('ids.elements'))
  })

  it('ids: edges holds exactly the listed edges, and hiddenEdgeFlows exactly its inferred ones, with their ends', () => {
    const extra = routesAnswer()
    extra.edges.f9 = { ...EDGES.f1!, id: 'f9' }
    expect(validateAnswer('routes', extra)).toEqual(bad('ids.edges'))
    const routes = routesAnswer()
    routes.hiddenEdgeFlows = {}
    expect(validateAnswer('routes', routes)).toEqual(bad('ids.hiddenEdgeFlows'))
    const moved = routesAnswer()
    moved.hiddenEdgeFlows.he1 = { ...HIDDEN_EDGE, sourceId: 'app' }
    expect(validateAnswer('routes', moved)).toEqual(bad('ids.hiddenEdgeFlows'))
  })

  it('ids: every boundary crossed or rested on resolves in boundaries', () => {
    const routes = routesAnswer()
    delete routes.boundaries.internal
    expect(validateAnswer('routes', routes)).toEqual(bad('ids.boundaries'))
  })

  it('ids: a represented model or a several-parent element resolves in exactly one of the two maps', () => {
    const neither = reachAnswer()
    neither.gaps.representedModels = { items: ['other'], total: 1 }
    expect(validateAnswer('reach', neither)).toEqual(bad('ids.representedModels'))
    const both = reachAnswer()
    both.boundaries.gw = { id: 'gw', name: 'x', parentBoundaryId: null, flags: ['representedModel'] }
    both.gaps.representedModels = { items: ['gw'], total: 1 }
    expect(validateAnswer('reach', both)).toEqual(bad('ids.representedModels'))
    const one = reachAnswer()
    one.gaps.representedModels = { items: ['dmz'], total: 1 }
    expect(validateAnswer('reach', one).status).toBe('ok')
    const parents = reachAnswer()
    parents.gaps.multiParent = { items: ['nowhere'], total: 1 }
    expect(validateAnswer('reach', parents)).toEqual(bad('ids.representedModels'))
  })

  it('ids: every id on a listed route is in restsOn', () => {
    const edge = routesAnswer()
    edge.restsOn.edgeIds = ['f1', 'he1', 'f2']
    expect(validateAnswer('routes', edge)).toEqual(bad('ids.restsOn'))
    const node = reachAnswer()
    node.restsOn.elementIds = ['ext', 'app', 'db']
    expect(validateAnswer('reach', node)).toEqual(bad('ids.restsOn'))
    const boundary = routesAnswer()
    boundary.restsOn.boundaryIds = ['dmz']
    expect(validateAnswer('routes', boundary)).toEqual(bad('ids.restsOn'))
  })

  it('choke points: overFlowsOnly is null exactly when there is no flows-only route', () => {
    const missing = chokePointsAnswer()
    missing.perTarget[0]!.overFlowsOnly = null
    expect(validateAnswer('chokePoints', missing)).toEqual(bad('choke.overFlowsOnly'))
    const present = chokePointsAnswer()
    present.perTarget[0]!.outcomeOverFlows = 'no_route'
    expect(validateAnswer('chokePoints', present)).toEqual(bad('choke.overFlowsOnly'))
  })

  it('choke points: a bypassed element is a listed flows-only choke point unless that list was cut, and never an all-edges one', () => {
    const outside = chokePointsAnswer()
    outside.perTarget[0]!.overFlowsOnly = { items: ['gw'], total: 1 }
    expect(validateAnswer('chokePoints', outside)).toEqual(bad('choke.bypassed'))
    const capped = chokePointsAnswer()
    capped.perTarget[0]!.overFlowsOnly = { items: ['gw'], total: 2 }
    expect(validateAnswer('chokePoints', capped).status).toBe('ok')
    const both = chokePointsAnswer()
    both.perTarget[0]!.chokePoints = { items: ['gw', 'app'], total: 2 }
    expect(validateAnswer('chokePoints', both)).toEqual(bad('choke.bypassed'))
  })

  it('reports an ok answer with its result, typed by query', () => {
    const reach = validateAnswer('reach', reachAnswer())
    const routes = validateAnswer('routes', routesAnswer())
    const choke = validateAnswer('chokePoints', chokePointsAnswer())
    expect(reach.status === 'ok' && (reach.result as ReachResult).jewels.items.length).toBe(1)
    expect(routes.status === 'ok' && (routes.result as RoutesResult).perTarget[0]!.routes.length).toBe(2)
    expect(choke.status === 'ok' && (choke.result as ChokePointsResult).perTarget[0]!.chokePoints.items).toEqual(['gw'])
  })
})
