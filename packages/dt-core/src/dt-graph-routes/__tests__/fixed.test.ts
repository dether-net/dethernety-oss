// Fixed cases: the contract rules that brute force does not cover — hop edge order, crossings, stand-ins, spec
// resolution, gaps, the target-is-origin and beyond-maxHops shapes, and the fingerprint lines.
import { describe, expect, it } from 'vitest'
import { createBudget, project, UNLIMITED } from '../graph.js'
import { BudgetExceeded } from '../types.js'
import {
  chokePointsForTarget,
  deadOrigins,
  makeRouteBuilder,
  notComputedRoutesTarget,
  prepareChokePoints,
  prepareRoutes,
  reach,
  resolveSpec,
  routesForTarget,
  structuralGaps,
} from '../queries.js'
import { routeFingerprintInput, routeFingerprintLines } from '../fingerprint.js'
import { makeGraph, perTarget } from './fixtures.js'

describe('hops', () => {
  it('lists min declared, then min inferred, then the rest by id; the basis covers every edge', () => {
    const g = makeGraph({
      nodes: ['a', 'b'],
      edges: [
        { from: 'a', to: 'b', id: 'e5', inferred: true },
        { from: 'a', to: 'b', id: 'e4' },
        { from: 'a', to: 'b', id: 'e2', inferred: true },
        { from: 'a', to: 'b', id: 'e3' },
        { from: 'a', to: 'b', id: 'e9' },
      ],
    })
    const r = makeRouteBuilder(project(g)).route(['a', 'b'])
    expect(r.hops[1].via).toEqual({ basis: 'flow', edgeIds: ['e3', 'e2', 'e4'], edgeCount: 5 })
    expect(r.basis).toBe('flows')
    expect(r.hopCount).toBe(1)
    expect(r.hops[0]).toEqual({ elementId: 'a', via: null, crossings: [] })
  })

  it('an all-inferred hop makes the route inferred', () => {
    const g = makeGraph({
      nodes: ['a', 'b', 'c'],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c', inferred: true, id: 'x2' },
        { from: 'b', to: 'c', inferred: true, id: 'x1' },
      ],
    })
    const r = makeRouteBuilder(project(g)).route(['a', 'b', 'c'])
    expect(r.hops[2].via).toEqual({ basis: 'inferred', edgeIds: ['x1', 'x2'], edgeCount: 2 })
    expect(r.basis).toBe('inferred')
  })

  it('crossings: exits innermost first, then entries outermost first', () => {
    const g = makeGraph({
      nodes: ['a', 'b'],
      edges: [{ from: 'a', to: 'b' }],
      boundaries: [
        { id: 'root' },
        { id: 'l1', parent: 'root' },
        { id: 'l2', parent: 'l1' },
        { id: 'r1', parent: 'root' },
        { id: 'r2', parent: 'r1' },
      ],
      boundaryOf: { a: 'l2', b: 'r2' },
    })
    const r = makeRouteBuilder(project(g)).route(['a', 'b'])
    expect(r.hops[1].crossings).toEqual([
      { op: 'EXIT', boundaryId: 'l2' },
      { op: 'EXIT', boundaryId: 'l1' },
      { op: 'ENTER', boundaryId: 'r1' },
      { op: 'ENTER', boundaryId: 'r2' },
    ])
  })

  it('a boundary cycle or a dangling parent does not loop', () => {
    const g = makeGraph({
      nodes: ['a', 'b'],
      edges: [{ from: 'a', to: 'b' }],
      boundaries: [
        { id: 'x', parent: 'y' },
        { id: 'y', parent: 'x' },
        { id: 'z', parent: 'missing' },
      ],
      boundaryOf: { a: 'x', b: 'z' },
    })
    const r = makeRouteBuilder(project(g)).route(['a', 'b'])
    expect(r.hops[1].crossings).toEqual([
      { op: 'EXIT', boundaryId: 'x' },
      { op: 'EXIT', boundaryId: 'y' },
      { op: 'ENTER', boundaryId: 'z' },
    ])
  })

  it('passesThroughStandIn: a stand-in component, or one under a stand-in boundary', () => {
    const g = makeGraph({ nodes: ['a', 'b', 'c'], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], standIn: ['b'] })
    const p = project(g)
    expect(makeRouteBuilder(p).route(['a', 'b', 'c']).passesThroughStandIn).toBe(true)
    const g2 = makeGraph({ nodes: ['a', 'c'], edges: [{ from: 'a', to: 'c' }] })
    g2.components[1].underStandIn = true
    expect(makeRouteBuilder(project(g2)).route(['a', 'c']).passesThroughStandIn).toBe(true)
    expect(makeRouteBuilder(project(makeGraph({ nodes: ['a', 'c'], edges: [{ from: 'a', to: 'c' }] }))).route(['a', 'c']).passesThroughStandIn).toBe(false)
  })
})

describe('spec resolution', () => {
  const g = makeGraph({
    nodes: ['e1', 'e2', 'p', 'q', 'j'],
    externals: ['e1', 'e2'],
    jewels: ['j'],
    edges: [
      { from: 'e1', to: 'p' },
      { from: 'e2', to: 'q', inferred: true },
      { from: 'p', to: 'j' },
    ],
  })
  const p = project(g)

  it('entry is the externals and their declared-flow successors, forward reach only', () => {
    expect(resolveSpec(p, { kind: 'entry' }, 'origins', 'reach')).toEqual({ ok: true, ids: ['e1', 'e2', 'p'] })
    expect(resolveSpec(p, { kind: 'entry' }, 'origins', 'reach', 'backward')).toMatchObject({ ok: false, code: 'bad_argument' })
    expect(resolveSpec(p, { kind: 'entry' }, 'origins', 'routes')).toMatchObject({ ok: false, code: 'bad_argument' })
  })

  it('unknown ids are refused with at most five of them; duplicates collapse', () => {
    const r = resolveSpec(p, { kind: 'nodes', ids: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'p'] }, 'targets', 'routes')
    expect(r).toEqual({ ok: false, code: 'unknown_element', detail: 'targets', ids: ['u1', 'u2', 'u3', 'u4', 'u5'] })
    expect(resolveSpec(p, { kind: 'nodes', ids: ['p', 'e1', 'p'] }, 'origins', 'routes')).toEqual({ ok: true, ids: ['e1', 'p'] })
  })

  it('a resolved set over its cap is refused', () => {
    const many = Array.from({ length: 11 }, (_, i) => `n${String(i).padStart(2, '0')}`)
    const pm = project(makeGraph({ nodes: many, edges: [] }))
    expect(resolveSpec(pm, { kind: 'nodes', ids: many }, 'targets', 'routes')).toMatchObject({ ok: false, code: 'bad_argument', detail: 'targets' })
    expect(resolveSpec(pm, { kind: 'nodes', ids: many }, 'targets', 'chokePoints')).toMatchObject({ ok: true })
  })
})

describe('outcome shapes', () => {
  const g = makeGraph({
    nodes: ['o', 'a', 'b', 'c', 't'],
    jewels: ['t', 'o', 'z'],
    edges: [
      { from: 'o', to: 'a' },
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 't' },
    ],
  })
  // 'z' is not a node: the jewel list only holds components.
  const p = project(g)

  it('a jewel beyond maxHops has exact hops and no shortest route; a target that is an origin is a 0-hop route', () => {
    const r = reach(p, ['o'], 'forward', 2, UNLIMITED)
    expect(r.reached.map((x) => x.elementId)).toEqual(['a', 'b'])
    const t = r.jewels.find((j) => j.elementId === 't')!
    expect(t).toMatchObject({ outcome: 'beyond_max_hops', hops: 4, hopsOverFlows: 4, shortest: null })
    const o = r.jewels.find((j) => j.elementId === 'o')!
    expect(o).toMatchObject({ outcome: 'route', hops: 0, targetIsOrigin: true, shortest: ['o'] })
    expect(r.jewels.map((j) => j.elementId)).toEqual(['o', 't'])
  })

  it('routes: beyond_max_hops keeps the exact distance; target-is-origin', () => {
    const shared = prepareRoutes(p, ['o'], UNLIMITED)
    expect(routesForTarget(p, shared, 't', 5, 3, UNLIMITED)).toMatchObject({ outcome: 'beyond_max_hops', shortestHops: 4, routes: [] })
    expect(routesForTarget(p, shared, 'o', 5, 3, UNLIMITED)).toMatchObject({ outcome: 'route', targetIsOrigin: true, routes: [['o']] })
  })

  it('chokePoints: the chain in order from the origins; target-is-origin is empty with outcomeOverFlows route', () => {
    const shared = prepareChokePoints(p, ['o'], UNLIMITED)
    expect(chokePointsForTarget(p, shared, 't', UNLIMITED).chokePoints).toEqual(['o', 'a', 'b', 'c'].filter((n) => n !== 'o'))
    expect(chokePointsForTarget(p, shared, 'o', UNLIMITED)).toEqual({
      targetId: 'o',
      outcome: 'route',
      targetIsOrigin: true,
      chokePoints: [],
      outcomeOverFlows: 'route',
      overFlowsOnly: [],
      bypassed: [],
      bypassedTotal: 0,
      directEdges: [],
    })
  })

  it('a sole origin is not its own choke point; one is when another origin reaches the target through it', () => {
    const g2 = makeGraph({ nodes: ['o1', 'o2', 't'], edges: [{ from: 'o2', to: 'o1' }, { from: 'o1', to: 't' }] })
    const p2 = project(g2)
    const shared = prepareChokePoints(p2, ['o1', 'o2'], UNLIMITED)
    expect(chokePointsForTarget(p2, shared, 't', UNLIMITED).chokePoints).toEqual(['o1'])
    const solo = prepareChokePoints(p2, ['o1'], UNLIMITED)
    expect(chokePointsForTarget(p2, solo, 't', UNLIMITED).chokePoints).toEqual([])
  })

  it('a node bypassed only by a Hidden Edge flow is listed with a witness that avoids it', () => {
    const g3 = makeGraph({
      nodes: ['o', 'gw', 't'],
      edges: [
        { from: 'o', to: 'gw' },
        { from: 'gw', to: 't' },
        { from: 'o', to: 't', inferred: true, id: 'hx' },
      ],
    })
    const p3 = project(g3)
    const r = chokePointsForTarget(p3, prepareChokePoints(p3, ['o'], UNLIMITED), 't', UNLIMITED)
    expect(r.chokePoints).toEqual([])
    expect(r.overFlowsOnly).toEqual(['gw'])
    expect(r.bypassed).toEqual([{ elementId: 'gw', witness: ['o', 't'] }])
    expect(r.directEdges).toEqual([{ fromId: 'o', basis: 'inferred', edgeIds: ['hx'], edgeCount: 1 }])
  })

  it('a budget that runs out marks the current and later targets not_computed, never no_route', () => {
    const budget = createBudget({ maxSteps: 1 })
    const out = perTarget(
      ['a', 'b', 't'],
      (t) => {
        budget.step(5000)
        return routesForTarget(p, prepareRoutes(p, ['o'], UNLIMITED), t, 5, 6, UNLIMITED)
      },
      notComputedRoutesTarget,
    )
    expect(out.map((x) => x.outcome)).toEqual(['not_computed', 'not_computed', 'not_computed'])
    expect(() => budget.step(5000)).toThrow(BudgetExceeded)
  })

  it('a deadline stops a computation', () => {
    let now = 0
    const budget = createBudget({ deadline: 10, now: () => now })
    now = 11
    expect(() => budget.step(5000)).toThrow(BudgetExceeded)
  })
})

describe('gaps', () => {
  it('unconnected, unclassified, represented models, externals without crossing, dead origins', () => {
    const g = makeGraph({
      nodes: ['ext', 'app', 'lone', 'sub'],
      externals: ['ext'],
      edges: [{ from: 'ext', to: 'app' }],
      boundaries: [{ id: 'zone' }, { id: 'stand', represents: 'm2' }],
      boundaryOf: { ext: 'zone', app: 'zone' },
      standIn: ['sub'],
    })
    g.components.find((c) => c.id === 'lone')!.classId = null
    g.components.find((c) => c.id === 'sub')!.classId = null
    g.readGaps.multiParent = ['app', 'zone']
    const p = project(g)
    expect(structuralGaps(p)).toEqual({
      unconnected: ['lone', 'sub'],
      unclassified: ['lone'],
      representedModels: ['stand', 'sub'],
      externalsWithoutCrossing: ['ext'],
      multiParent: ['app', 'zone'],
      droppedFlows: 0,
      droppedElements: 0,
      boundaryDepthCut: 0,
    })
    expect(deadOrigins(p, ['ext', 'app'])).toEqual(['app'])
    expect(deadOrigins(p, ['ext', 'app'], 'backward')).toEqual(['ext'])
  })
})

describe('listing limits and ceilings', () => {
  // o → c1 → c2 → c3 → t declared, with an inferred bypass around each of c1..c3.
  const p = project(
    makeGraph({
      nodes: ['o', 'c1', 'c2', 'c3', 't'],
      jewels: ['c1', 'c2', 'c3', 't'],
      edges: [
        { from: 'o', to: 'c1' },
        { from: 'c1', to: 'c2' },
        { from: 'c2', to: 'c3' },
        { from: 'c3', to: 't' },
        { from: 'o', to: 'c2', inferred: true },
        { from: 'c1', to: 'c3', inferred: true },
        { from: 'c2', to: 't', inferred: true },
      ],
    }),
  )

  it('witnesses only for the listed bypassed nodes, with an exact total', () => {
    const r = chokePointsForTarget(p, prepareChokePoints(p, ['o'], UNLIMITED), 't', UNLIMITED, 2)
    expect(r.overFlowsOnly).toEqual(['c1', 'c2', 'c3'])
    expect(r.bypassed.map((b) => b.elementId)).toEqual(['c1', 'c2'])
    expect(r.bypassedTotal).toBe(3)
  })

  it('a shortest route only for the listed jewels; every jewel keeps its outcome and hops', () => {
    const r = reach(p, ['o'], 'forward', null, UNLIMITED, 2)
    expect(r.jewels.map((j) => [j.elementId, j.hops, j.shortest])).toEqual([
      ['c1', 1, ['o', 'c1']],
      ['c2', 1, ['o', 'c2']],
      ['c3', 2, null],
      ['t', 2, null],
    ])
  })

  it('a count of exactly the routes ceiling is complete', () => {
    const d = project(makeGraph({ nodes: ['o', 'a', 'b', 't'], edges: [{ from: 'o', to: 'a' }, { from: 'o', to: 'b' }, { from: 'a', to: 't' }, { from: 'b', to: 't' }] }))
    const shared = prepareRoutes(d, ['o'], UNLIMITED)
    expect(routesForTarget(d, shared, 't', 2, 6, UNLIMITED, { routes: 2, steps: 100000 })).toMatchObject({ total: 2, ceilingHit: false })
    expect(routesForTarget(d, shared, 't', 2, 6, UNLIMITED, { routes: 1, steps: 100000 })).toMatchObject({ total: null, ceilingHit: true })
  })

  it('fewer than k routes is an exact total, even where counting would pass its step ceiling', () => {
    // o → a → z is the only route; a also opens into a 50-node clique that is near z but cannot reach it without
    // passing a again, so a depth-first count wanders the clique past the step ceiling.
    const clique = Array.from({ length: 50 }, (_, i) => `c${String(i).padStart(2, '0')}`)
    const edges = [{ from: 'o', to: 'a' }, { from: 'a', to: 'z' }]
    for (const c of clique) edges.push({ from: 'a', to: c }, { from: c, to: 'a' })
    for (const c of clique) for (const d of clique) if (c !== d) edges.push({ from: c, to: d })
    const g = project(makeGraph({ nodes: ['o', 'a', 'z', ...clique], edges }))
    const r = routesForTarget(g, prepareRoutes(g, ['o'], UNLIMITED), 'z', 5, 6, UNLIMITED)
    expect(r.routes).toEqual([['o', 'a', 'z']])
    expect(r).toMatchObject({ outcome: 'route', total: 1, ceilingHit: false })
  })
})

describe('fingerprint', () => {
  const base = () =>
    makeGraph({
      nodes: ['b', 'a'],
      jewels: ['a'],
      edges: [{ from: 'b', to: 'a', id: 'f1', sensitivities: ['RESTRICTED', 'PUBLIC', 'PUBLIC'] }],
      boundaries: [{ id: 'z' }],
      boundaryOf: { a: 'z' },
    })

  it('lines are tagged arrays, sorted by code unit, with type lower-cased and sensitivities in order', () => {
    const g = base()
    g.components[0].type = 'Process'
    expect(routeFingerprintLines(g)).toEqual([
      '["b","z",null,null]',
      '["c","a","process",true,"z","class-a",null]',
      '["c","b","process",false,null,"class-b",null]',
      '["f","f1","b","a",false,null,null,null,["PUBLIC","RESTRICTED"]]',
      '["g",0,0,0,0]',
    ])
  })

  it('names and input order do not change it; structure and read gaps do', () => {
    const a = routeFingerprintInput(base())
    const renamed = base()
    renamed.components[0].name = 'other'
    renamed.flows[0].name = 'other'
    renamed.components.reverse()
    expect(routeFingerprintInput(renamed)).toBe(a)
    const moved = base()
    moved.components[1].boundaryId = null
    expect(routeFingerprintInput(moved)).not.toBe(a)
    const gap = base()
    gap.readGaps.droppedElements = 1
    expect(routeFingerprintInput(gap)).not.toBe(a)
    const hidden = base()
    hidden.flows[0].hiddenEdge = { kind: 'k', tier: 't', grantedPrivilege: null, proposedBy: 'x', techniqueIds: [], sourceExposureIds: [] }
    expect(routeFingerprintInput(hidden)).not.toBe(a)
    const proposer = base()
    proposer.flows[0].hiddenEdge = { kind: 'k', tier: 't', grantedPrivilege: null, proposedBy: 'y', techniqueIds: ['T1'], sourceExposureIds: [] }
    expect(routeFingerprintInput(proposer)).toBe(routeFingerprintInput(hidden))
  })
})
