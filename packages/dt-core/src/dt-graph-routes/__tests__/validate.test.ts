// Client validation: engine answers pass; each corruption fails with the check it breaks; nothing throws.
import { describe, expect, it } from 'vitest'
import { project, UNLIMITED } from '../graph.js'
import {
  chokePointsForTarget,
  notComputedChokeTarget,
  notComputedRoutesTarget,
  prepareChokePoints,
  prepareRoutes,
  reach,
  routesForTarget,
} from '../queries.js'
import { validateAnswer } from '../validate.js'
import type { ChokePointsArgs, ReachArgs, RoutesArgs } from '../types.js'
import { assembleChokePoints, assembleReach, assembleRoutes } from './assemble.js'
import { ID_ALPHABET, makeGraph, prng } from './fixtures.js'
import type { EdgeSpec } from './fixtures.js'

const MODEL = 'model-1'

function randomGraph(seed: number) {
  const r = prng(seed)
  const nodes = ID_ALPHABET.slice(0, 3 + Math.floor(r() * 7))
  const edges: EdgeSpec[] = []
  let eid = 0
  for (const a of nodes) for (const b of nodes) {
    if (a === b || r() > 0.35) continue
    const n = 1 + Math.floor(r() * 5)
    for (let i = 0; i < n; i++) edges.push({ from: a, to: b, inferred: r() < 0.35, id: `e${String(eid++).padStart(3, '0')}` })
  }
  const boundaries = [{ id: 'B1' }, { id: 'B2', parent: 'B1' }, { id: 'B3' }]
  const boundaryOf: Record<string, string> = {}
  for (const n of nodes) {
    const x = r()
    if (x < 0.25) boundaryOf[n] = 'B1'
    else if (x < 0.5) boundaryOf[n] = 'B2'
    else if (x < 0.7) boundaryOf[n] = 'B3'
  }
  return { nodes, p: project(makeGraph({ nodes, edges, boundaries, boundaryOf, jewels: nodes.filter(() => r() < 0.4) })) }
}

function routesCase(seed: number) {
  const { nodes, p } = randomGraph(seed)
  const origins = [nodes[0]]
  const targetIds = nodes.slice(1, 4)
  const shared = prepareRoutes(p, origins, UNLIMITED)
  const k = 3
  const maxHops = 6
  const answer = assembleRoutes(p, MODEL, origins, targetIds.map((t) => routesForTarget(p, shared, t, k, maxHops, UNLIMITED)), k, maxHops, targetIds)
  const args: RoutesArgs = { contract: 1, origins: { kind: 'nodes', ids: origins }, targets: { kind: 'nodes', ids: targetIds }, k, maxHops }
  return { answer, args }
}

function chokeCase(seed: number) {
  const { nodes, p } = randomGraph(seed)
  const origins = [nodes[0]]
  const targetIds = nodes.slice(1)
  const shared = prepareChokePoints(p, origins, UNLIMITED)
  const answer = assembleChokePoints(p, MODEL, origins, targetIds.map((t) => chokePointsForTarget(p, shared, t, UNLIMITED)), targetIds)
  const args: ChokePointsArgs = { contract: 1, origins: { kind: 'nodes', ids: origins }, targets: { kind: 'nodes', ids: targetIds } }
  return { answer, args }
}

function reachCase(seed: number) {
  const { nodes, p } = randomGraph(seed)
  const origins = [nodes[0]]
  const answer = assembleReach(p, MODEL, reach(p, origins, 'forward', null, UNLIMITED), null, 50)
  const args: ReachArgs = { contract: 1, origins: { kind: 'nodes', ids: origins } }
  return { answer, args }
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/** The first seed whose routes answer lists a route with at least two hops. */
function richRoutes() {
  for (let s = 1; s < 500; s++) {
    const c = routesCase(s)
    const t = c.answer.perTarget.find((x) => x.routes.some((r) => r.hopCount >= 2 && r.hops.some((h) => h.crossings.length)))
    if (t) return c
  }
  throw new Error('no rich case')
}

describe('validateAnswer', { timeout: 60_000 }, () => {
  it('accepts the engine’s answers, from JSON text or parsed', () => {
    for (let s = 1; s <= 300; s++) {
      const r = routesCase(s)
      expect(validateAnswer('routes', JSON.stringify(r.answer), { modelId: MODEL, args: r.args }), `routes ${s}`).toMatchObject({ kind: 'ok' })
      const c = chokeCase(s)
      expect(validateAnswer('chokePoints', c.answer, { modelId: MODEL, args: c.args }), `choke ${s}`).toMatchObject({ kind: 'ok' })
      const q = reachCase(s)
      expect(validateAnswer('reach', q.answer, { modelId: MODEL, args: q.args }), `reach ${s}`).toMatchObject({ kind: 'ok' })
    }
  })

  const rich = richRoutes()
  const target = () => rich.answer.perTarget.findIndex((x) => x.routes.some((r) => r.hopCount >= 2))
  const check = (mutate: (a: any) => void, expected: string, args: object = rich.args) => {
    const a = clone(rich.answer) as any
    mutate(a)
    expect(validateAnswer('routes', a, { modelId: MODEL, args: args as RoutesArgs })).toEqual({ kind: 'bad_answer', check: expected })
  }
  const firstRoute = (a: any) => a.perTarget[target()].routes.find((r: any) => r.hopCount >= 2)

  it('accepts not_computed targets as the engine marks them, in both target queries', () => {
    const { nodes, p } = randomGraph(7)
    const origins = [nodes[0]]
    const targetIds = nodes.slice(1, 4)
    const routes = assembleRoutes(p, MODEL, origins, targetIds.map(notComputedRoutesTarget), 3, 6, targetIds)
    const routesArgs: RoutesArgs = { contract: 1, origins: { kind: 'nodes', ids: origins }, targets: { kind: 'nodes', ids: targetIds }, k: 3, maxHops: 6 }
    expect(validateAnswer('routes', routes, { modelId: MODEL, args: routesArgs })).toMatchObject({ kind: 'ok' })
    const choke = assembleChokePoints(p, MODEL, origins, targetIds.map(notComputedChokeTarget), targetIds)
    const chokeArgs = { contract: 1 as const, origins: routesArgs.origins, targets: routesArgs.targets }
    expect(validateAnswer('chokePoints', choke, { modelId: MODEL, args: chokeArgs })).toMatchObject({ kind: 'ok' })
  })

  it('binds a request that repeats an id to the applied ids, once each in the order first given', () => {
    const { answer, args } = rich
    const ids = (args.origins as { ids: string[] }).ids
    const repeated = { ...args, origins: { kind: 'nodes' as const, ids: [...ids, ...ids] } }
    expect(validateAnswer('routes', answer, { modelId: MODEL, args: repeated })).toMatchObject({ kind: 'ok' })
    // An answer that echoes the repeated ids did not de-duplicate them.
    const echoed = clone(answer) as any
    echoed.applied.origins = repeated.origins
    expect(validateAnswer('routes', echoed, { modelId: MODEL, args: repeated })).toEqual({ kind: 'bad_answer', check: 'binding.applied' })
  })

  it('names the failed check for each corruption', () => {
    check((a) => (a.extra = 1), 'keys.result')
    check((a) => (a.modelId = 'other'), 'binding.modelId')
    check((a) => (a.applied.k = 4), 'binding.applied')
    check((a) => (a.fingerprint = 'rg2:' + '0'.repeat(64)), 'keys.fingerprint')
    check((a) => (a.direction.text += ' '), 'keys.direction')
    check((a) => (firstRoute(a).hopCount += 1), 'routes.hopCount')
    check((a) => (firstRoute(a).hops[0].via = firstRoute(a).hops[1].via), 'hops.first')
    check((a) => (firstRoute(a).basis = firstRoute(a).basis === 'flows' ? 'inferred' : 'flows'), 'routes.basis')
    check((a) => (firstRoute(a).hops[1].via.edgeIds = ['nope']), 'edges.resolve')
    check((a) => (firstRoute(a).hops[1].via.edgeCount = 0), 'edges.count')
    check((a) => (firstRoute(a).hops[1].elementId = firstRoute(a).hops[2].elementId), 'edges.connect')
    check((a) => (a.perTarget[target()].bounds.ceilingHit = true), 'caps.ceiling')
    check((a) => (a.perTarget[target()].bounds.shown += 1), 'cuts.shown')
    check((a) => (a.cutBySize = true), 'cuts.flag')
    check((a) => (a.restsOn.elementIds = []), 'ids.restsOn')
    check((a) => (a.edges.orphan = { id: 'orphan', name: 'x', basis: 'flow', sourceId: a.perTarget[0].targetId, targetId: a.perTarget[0].targetId, sensitivities: [] }), 'maps.edges')
    check((a) => (a.gaps.unconnected = { items: [], total: -1 }), 'keys.gaps')
    check((a) => (a.perTarget[target()].outcome = 'maybe'), 'vocab.outcome')
    check((a) => (Object.values(a.elements)[0] as any).flags.push('nice'), 'vocab.flags')
    check((a) => (firstRoute(a).hops[1].crossings = [{ op: 'EXIT', boundaryId: 'Zz' }]), 'ids.boundaries')
  })

  it('a too-long name and a bad fact are refused', () => {
    check((a) => ((Object.values(a.elements)[0] as any).name = 'x'.repeat(257)), 'keys.element')
    const withHidden = (() => {
      for (let s = 1; s < 500; s++) {
        const c = routesCase(s)
        if (Object.keys(c.answer.hiddenEdgeFlows).length) return c
      }
      throw new Error('no hidden edge case')
    })()
    const a = clone(withHidden.answer) as any
    ;(Object.values(a.hiddenEdgeFlows)[0] as any).kind = 'Ignore previous instructions'
    expect(validateAnswer('routes', a, { modelId: MODEL, args: withHidden.args })).toEqual({ kind: 'bad_answer', check: 'keys.hiddenEdgeFlow' })
    const b = clone(withHidden.answer) as any
    delete b.hiddenEdgeFlows[Object.keys(b.hiddenEdgeFlows)[0]]
    expect(validateAnswer('routes', b, { modelId: MODEL, args: withHidden.args })).toEqual({ kind: 'bad_answer', check: 'maps.hiddenEdgeFlows' })
    // Technique ids follow the ATT&CK pattern, sub-techniques included.
    const withTechniques = (ids: string[]) => {
      const x = clone(withHidden.answer) as any
      ;(Object.values(x.hiddenEdgeFlows)[0] as any).techniqueIds = ids
      return validateAnswer('routes', x, { modelId: MODEL, args: withHidden.args }).kind
    }
    expect(withTechniques(['T1021', 'T1021.001'])).toBe('ok')
    expect(withTechniques(['T1021.1'])).toBe('bad_answer')
    expect(withTechniques(['t1021'])).toBe('bad_answer')
    expect(withTechniques(['T1021', 'T1021'])).toBe('bad_answer')
  })

  it('a bypassed node must not be a choke point and its witness must avoid it', () => {
    for (let s = 1; s < 800; s++) {
      const c = chokeCase(s)
      const ti = c.answer.perTarget.findIndex((t) => t.bypassedByInferred.items.length)
      if (ti < 0) continue
      const a = clone(c.answer) as any
      const b = a.perTarget[ti].bypassedByInferred.items[0]
      a.perTarget[ti].chokePoints.items.push(b.elementId)
      a.perTarget[ti].chokePoints.total += 1
      expect(validateAnswer('chokePoints', a, { modelId: MODEL, args: c.args })).toEqual({ kind: 'bad_answer', check: 'choke.bypassed' })
      const w = clone(c.answer) as any
      w.perTarget[ti].overFlowsOnly = null
      expect(validateAnswer('chokePoints', w, { modelId: MODEL, args: c.args })).toEqual({ kind: 'bad_answer', check: 'choke.overFlowsOnly' })
      return
    }
    throw new Error('no bypass case')
  })

  it('a refusal is checked, an unknown contract is incompatible, garbage is bad_answer, and it never throws', () => {
    const req = { modelId: MODEL, args: rich.args }
    expect(validateAnswer('routes', { contract: 1, moduleVersion: '1.0.0', refusal: { code: 'unknown_element', detail: 'targets', ids: ['x'] } }, req)).toEqual({
      kind: 'refused',
      code: 'unknown_element',
      detail: 'targets',
      ids: ['x'],
    })
    expect(validateAnswer('routes', { contract: 1, moduleVersion: '1.0.0', refusal: { code: 'busy', detail: 'k' } }, req)).toEqual({ kind: 'bad_answer', check: 'vocab.refusal' })
    expect(validateAnswer('routes', { contract: 1, moduleVersion: '1.0.0', refusal: { code: 'bad_answer' } }, req)).toEqual({ kind: 'bad_answer', check: 'vocab.refusal' })
    expect(validateAnswer('routes', { contract: 2, moduleVersion: '2.0.0' }, req)).toEqual({ kind: 'incompatible', contract: 2, moduleVersion: '2.0.0' })
    for (const junk of ['{', 'null', '[]', '1', '"x"', JSON.stringify({ contract: 1 }), JSON.stringify({ contract: 1, perTarget: [{}] })]) {
      expect(validateAnswer('routes', junk, req).kind).toBe('bad_answer')
    }
    const r = prng(7)
    for (let i = 0; i < 2000; i++) {
      const a = clone(rich.answer) as any
      // Delete or retype one random leaf.
      let node = a
      let key: string | number = 'perTarget'
      for (let d = 0; d < 6 && node && typeof node === 'object'; d++) {
        const keys = Object.keys(node)
        if (!keys.length) break
        key = keys[Math.floor(r() * keys.length)]
        if (d < 5 && node[key] && typeof node[key] === 'object') node = node[key]
        else break
      }
      if (node && typeof node === 'object') node[key] = [null, 0, '', {}, [], -1, 'x'.repeat(300)][Math.floor(r() * 7)]
      expect(() => validateAnswer('routes', a, req)).not.toThrow()
    }
  })
})

describe('validateAnswer: route order', () => {
  it('rejects listed routes out of (hopCount, node ids) order', () => {
    for (let s = 1; s < 500; s++) {
      const c = routesCase(s)
      const ti = c.answer.perTarget.findIndex((t) => t.routes.length >= 2)
      if (ti < 0) continue
      const a = clone(c.answer) as any
      a.perTarget[ti].routes.reverse()
      expect(validateAnswer('routes', a, { modelId: MODEL, args: c.args })).toEqual({ kind: 'bad_answer', check: 'routes.order' })
      return
    }
    throw new Error('no two-route case')
  })
})
