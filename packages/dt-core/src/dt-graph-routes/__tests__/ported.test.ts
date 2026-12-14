// The engine cases of the threat report's reachability tests, ported to this engine, the defects of the engine it
// replaces (each pinned by its counterexample), and edge cases the random oracle is unlikely to draw.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createBudget, project, UNLIMITED } from '../graph.js'
import { BudgetExceeded } from '../types.js'
import {
  chokePointsForTarget,
  deadOrigins,
  makeRouteBuilder,
  prepareChokePoints,
  prepareRoutes,
  reach,
  routesForTarget,
} from '../queries.js'
import { kShortestRoutes } from '../search.js'
import { makeGraph } from './fixtures.js'
import type { EdgeSpec } from './fixtures.js'

// Ext ─▶ Web ─▶ API ─▶ DB(jewel)   Ext ─▶ Web2 ─▶ API   API ─▶ Cyc ─▶ API   DB ─▶ Leaf   Vault(jewel): no inbound flow.
const MG_EDGES: EdgeSpec[] = [
  { id: 'f1', from: 'ext', to: 'web' },
  { id: 'f2', from: 'web', to: 'api' },
  { id: 'f2b', from: 'ext', to: 'web2' },
  { id: 'f2c', from: 'web2', to: 'api' },
  { id: 'f3', from: 'api', to: 'db' },
  { id: 'f4', from: 'api', to: 'cyc' },
  { id: 'f5', from: 'cyc', to: 'api' },
  { id: 'f6', from: 'db', to: 'leaf' },
]
const MG_NODES = ['ext', 'web', 'web2', 'api', 'db', 'vault', 'cyc', 'leaf']
const mg = (extra: EdgeSpec[] = []) =>
  project(
    makeGraph({
      nodes: MG_NODES,
      edges: [...MG_EDGES, ...extra],
      externals: ['ext'],
      jewels: ['db', 'vault'],
      boundaries: [{ id: 'dmz' }, { id: 'app' }],
      boundaryOf: { ext: 'dmz', web: 'dmz', web2: 'dmz', api: 'app', db: 'app', vault: 'app', cyc: 'app', leaf: 'app' },
    }),
  )

const routes = (p: ReturnType<typeof mg>, origins: string[], t: string, k = 5, maxHops = 6) =>
  routesForTarget(p, prepareRoutes(p, origins, UNLIMITED), t, k, maxHops, UNLIMITED)
const chokes = (p: ReturnType<typeof mg>, origins: string[], t: string) =>
  chokePointsForTarget(p, prepareChokePoints(p, origins, UNLIMITED), t, UNLIMITED)

describe('ported: shortest routes', () => {
  const p = mg()
  it('the min-hop route, its flows and its crossings', () => {
    const r = routes(p, ['ext'], 'db')
    expect(r.shortestHops).toBe(3)
    expect(r.routes[0]).toEqual(['ext', 'web', 'api', 'db'])
    const wire = makeRouteBuilder(p).route(r.routes[0])
    expect(wire.hops.map((h) => h.via?.edgeIds ?? [])).toEqual([[], ['f1'], ['f2'], ['f3']])
    expect(wire.hops[2].crossings).toEqual([
      { op: 'EXIT', boundaryId: 'dmz' },
      { op: 'ENTER', boundaryId: 'app' },
    ])
  })
  it('an unreachable target is no_route; direction is respected', () => {
    expect(routes(p, ['ext'], 'vault')).toMatchObject({ outcome: 'no_route', shortestHops: null, routes: [] })
    expect(routes(p, ['leaf'], 'db').outcome).toBe('no_route')
  })
  it('all simple routes are counted; the cycle never loops', () => {
    const r = routes(p, ['ext'], 'db')
    expect(r.total).toBe(2)
    expect(r.routes).toEqual([
      ['ext', 'web', 'api', 'db'],
      ['ext', 'web2', 'api', 'db'],
    ])
  })
  it('maxHops: beyond the cap is beyond_max_hops with the exact distance, never no_route', () => {
    expect(routes(p, ['ext'], 'db', 5, 2)).toMatchObject({ outcome: 'beyond_max_hops', shortestHops: 3, routes: [] })
    expect(routes(p, ['ext'], 'db', 5, 3).total).toBe(2)
  })
  it('k lists fewer than total and keeps the true count', () => {
    const r = routes(p, ['ext'], 'db', 1)
    expect(r.routes).toHaveLength(1)
    expect(r.total).toBe(2)
  })
  it('a tiny ceiling nulls the total and keeps the routes, when k routes are listed', () => {
    const r = routesForTarget(p, prepareRoutes(p, ['ext'], UNLIMITED), 'db', 2, 6, UNLIMITED, { routes: 1, steps: 100000 })
    expect(r).toMatchObject({ ceilingHit: true, total: null })
    expect(r.routes).toHaveLength(2)
  })
  it('the step ceiling stops counting on a dense graph with an unreachable target', () => {
    const nodes = Array.from({ length: 8 }, (_, i) => `n${i}`)
    const edges: EdgeSpec[] = []
    for (const a of nodes) for (const b of nodes) if (a !== b) edges.push({ from: a, to: b })
    const pd = project(makeGraph({ nodes: [...nodes, 't'], edges }))
    // No route at all: the BFS decides the outcome, and counting never starts.
    expect(routes(pd, ['n0'], 't')).toMatchObject({ outcome: 'no_route', total: 0, ceilingHit: false })
  })
})

describe('ported: choke points', () => {
  const p = mg()
  it('the sole dominator on a fan-in', () => {
    expect(chokes(p, ['ext'], 'db')).toMatchObject({ outcome: 'route', chokePoints: ['api'], directEdges: [] })
  })
  it('the chain is in order from the origins', () => {
    expect(chokes(p, ['ext'], 'leaf').chokePoints).toEqual(['api', 'db'])
  })
  it('diamond within a chain: chain nodes are choke points, branch nodes are not', () => {
    const d = project(
      makeGraph({
        nodes: ['s', 'a', 'b', 'c', 'd', 't'],
        edges: [
          { from: 's', to: 'a' },
          { from: 'a', to: 'b' },
          { from: 'a', to: 'c' },
          { from: 'b', to: 'd' },
          { from: 'c', to: 'd' },
          { from: 'd', to: 't' },
        ],
      }),
    )
    expect(chokes(d, ['s'], 't').chokePoints).toEqual(['a', 'd'])
  })
  it('two disjoint routes give no choke point; a direct flow is listed', () => {
    expect(chokes(p, ['ext'], 'api').chokePoints).toEqual([])
    const w = chokes(p, ['ext'], 'web')
    expect(w.chokePoints).toEqual([])
    expect(w.directEdges).toEqual([{ fromId: 'ext', basis: 'flow', edgeIds: ['f1'], edgeCount: 1 }])
  })
  it('an unreachable target has no choke points and no direct edge', () => {
    expect(chokes(p, ['leaf'], 'db')).toMatchObject({ outcome: 'no_route', chokePoints: [], overFlowsOnly: null, directEdges: [] })
  })
  it('a direct edge and choke points never coexist', () => {
    for (const [s, t] of [
      ['ext', 'db'],
      ['ext', 'leaf'],
      ['ext', 'api'],
      ['ext', 'web'],
      ['web', 'db'],
    ]) {
      const c = chokes(p, [s], t)
      expect(c.directEdges.length > 0 && c.chokePoints.length > 0).toBe(false)
    }
  })
})

describe('ported: reach', () => {
  it('the forward cone with minimum hops; the cycle deduplicates', () => {
    const r = reach(mg(), ['ext'], 'forward', null, UNLIMITED)
    expect(Object.fromEntries(r.reached.map((x) => [x.elementId, x.hops]))).toEqual({ web: 1, web2: 1, api: 2, db: 3, cyc: 3, leaf: 4 })
  })
  it('a sink reaches nothing, honestly', () => {
    expect(reach(mg(), ['leaf'], 'forward', null, UNLIMITED).reached).toEqual([])
  })
  it('backward from a jewel: everything that can influence it', () => {
    const r = reach(mg(), ['db'], 'backward', null, UNLIMITED)
    expect(Object.fromEntries(r.reached.map((x) => [x.elementId, x.hops]))).toEqual({ api: 1, web: 2, web2: 2, cyc: 2, ext: 3 })
    expect(r.jewels).toEqual([])
  })
})

describe('ported: inferred edges', () => {
  const HIDDEN: EdgeSpec = { id: 'h1', from: 'leaf', to: 'vault', inferred: true }
  it('a jewel reachable only through one is reached, with no flows-only distance', () => {
    const r = reach(mg([HIDDEN]), ['ext'], 'forward', null, UNLIMITED)
    expect(r.jewels.find((j) => j.elementId === 'vault')).toMatchObject({ outcome: 'route', hops: 5, hopsOverFlows: null, basis: 'inferred' })
    expect(r.jewels.find((j) => j.elementId === 'db')).toMatchObject({ basis: 'flows' })
  })
  it('the route through it is labelled per hop and per route', () => {
    const p = mg([HIDDEN])
    const r = routes(p, ['db'], 'vault')
    expect(r.reachableOverFlows).toBe(false)
    const wire = makeRouteBuilder(p).route(r.routes[0])
    expect(wire.basis).toBe('inferred')
    expect(wire.hops.map((h) => h.via?.basis ?? null)).toEqual([null, 'flow', 'inferred'])
  })
  it('choke points over all edges and over flows only, when a route rides one', () => {
    const c = chokes(mg([HIDDEN]), ['api'], 'vault')
    expect(c.chokePoints).toEqual(['db', 'leaf'])
    expect(c.outcomeOverFlows).toBe('no_route')
    expect(c.overFlowsOnly).toBeNull()
    expect(c.bypassed).toEqual([])
  })
  it('a declared choke point an inferred edge goes around is named with its witness', () => {
    const c = chokes(mg([{ id: 'h2', from: 'web', to: 'db', inferred: true }]), ['ext'], 'db')
    expect(c.chokePoints).toEqual([])
    expect(c.overFlowsOnly).toEqual(['api'])
    expect(c.bypassed).toEqual([{ elementId: 'api', witness: ['ext', 'web', 'db'] }])
  })
  it('a direct inferred edge is a direct edge with an inferred basis', () => {
    const c = chokes(mg([{ id: 'h3', from: 'ext', to: 'db', inferred: true }]), ['ext'], 'db')
    expect(c.directEdges).toEqual([{ fromId: 'ext', basis: 'inferred', edgeIds: ['h3'], edgeCount: 1 }])
    expect(c.bypassed).toEqual([{ elementId: 'api', witness: ['ext', 'db'] }])
  })
})

describe('defects of the replaced engine, pinned', () => {
  it('1. the listed routes are the k shortest, whatever the adjacency order', () => {
    // s's adjacency is [a, t]: a DFS keeping the first K routes would list s→a→b→t and never s→t.
    const p = project(
      makeGraph({
        nodes: ['s', 'a', 'b', 't'],
        edges: [
          { from: 's', to: 'a' },
          { from: 'a', to: 'b' },
          { from: 'b', to: 't' },
          { from: 's', to: 't' },
        ],
      }),
    )
    expect(routes(p, ['s'], 't', 1).routes).toEqual([['s', 't']])
  })
  it('2. parallel flows are one hop: they neither multiply routes nor hide a declared flow', () => {
    const p = project(
      makeGraph({
        nodes: ['s', 'm', 't'],
        edges: [
          { id: 'x3', from: 's', to: 'm', inferred: true },
          { id: 'x1', from: 's', to: 'm' },
          { id: 'x2', from: 's', to: 'm' },
          { id: 'y1', from: 'm', to: 't' },
        ],
      }),
    )
    const r = routes(p, ['s'], 't')
    expect(r.total).toBe(1)
    const wire = makeRouteBuilder(p).route(r.routes[0])
    expect(wire.basis).toBe('flows')
    expect(wire.hops[1].via).toEqual({ basis: 'flow', edgeIds: ['x1', 'x3', 'x2'], edgeCount: 3 })
  })
  it('3. the order depends on ids by code unit only, not on names or input order', () => {
    const edges: EdgeSpec[] = [
      { from: 'o', to: 'a-b' },
      { from: 'o', to: 'a' },
      { from: 'o', to: 'B' },
      { from: 'a-b', to: 't' },
      { from: 'a', to: 't' },
      { from: 'B', to: 't' },
    ]
    const nodes = ['o', 'a', 'a-b', 'B', 't']
    const one = routes(project(makeGraph({ nodes, edges })), ['o'], 't')
    const two = routes(project(makeGraph({ nodes: [...nodes].reverse(), edges: [...edges].reverse() })), ['o'], 't')
    // 'B' (0x42) < 'a' (0x61) < 'a-b': a prefix sorts first.
    expect(one.routes).toEqual([
      ['o', 'B', 't'],
      ['o', 'a', 't'],
      ['o', 'a-b', 't'],
    ])
    expect(two.routes).toEqual(one.routes)
  })
  it('4. beyond the cap and a stopped computation are never no_route', () => {
    const p = mg()
    expect(routes(p, ['ext'], 'leaf', 5, 3).outcome).toBe('beyond_max_hops')
    const budget = createBudget({ maxSteps: 3 })
    expect(() => routesForTarget(p, prepareRoutes(p, ['ext'], budget), 'leaf', 5, 6, budget)).toThrow(BudgetExceeded)
  })
})

describe('edge cases', () => {
  it('ids that name Object.prototype members are ordinary ids', () => {
    const nodes = ['__proto__', 'constructor', 'hasOwnProperty', 'toString']
    const p = project(
      makeGraph({
        nodes,
        edges: [
          { from: '__proto__', to: 'constructor' },
          { from: 'constructor', to: 'hasOwnProperty' },
          { from: '__proto__', to: 'toString' },
          { from: 'toString', to: 'hasOwnProperty' },
        ],
      }),
    )
    expect(routes(p, ['__proto__'], 'hasOwnProperty')).toMatchObject({ outcome: 'route', total: 2 })
    expect(chokes(p, ['__proto__'], 'hasOwnProperty').chokePoints).toEqual([])
    expect(reach(p, ['__proto__'], 'forward', null, UNLIMITED).reached).toHaveLength(3)
  })
  it('a predecessor unreachable from the origins does not disturb the dominators', () => {
    // z → m is an in-edge from a node no origin reaches.
    const p = project(
      makeGraph({
        nodes: ['o', 'm', 't', 'z'],
        edges: [
          { from: 'o', to: 'm' },
          { from: 'z', to: 'm' },
          { from: 'm', to: 't' },
        ],
      }),
    )
    expect(chokes(p, ['o'], 't').chokePoints).toEqual(['m'])
  })
  it('a dead second origin is reported and changes nothing else', () => {
    const p = mg()
    expect(deadOrigins(p, ['ext', 'vault'])).toEqual(['vault'])
    expect(routes(p, ['ext', 'vault'], 'db').routes).toEqual(routes(p, ['ext'], 'db').routes)
    expect(chokes(p, ['ext', 'vault'], 'db').chokePoints).toEqual(['api'])
  })
  it('a flows-only origin choke point that an inferred edge bypasses', () => {
    // o2 reaches t only through o1 over flows; an inferred o2 → t goes around o1.
    const p = project(
      makeGraph({
        nodes: ['o1', 'o2', 't'],
        edges: [
          { from: 'o2', to: 'o1' },
          { from: 'o1', to: 't' },
          { id: 'h', from: 'o2', to: 't', inferred: true },
        ],
      }),
    )
    const c = chokes(p, ['o1', 'o2'], 't')
    expect(c.overFlowsOnly).toEqual(['o1'])
    expect(c.chokePoints).toEqual([])
    expect(c.bypassed).toEqual([{ elementId: 'o1', witness: ['o2', 't'] }])
  })
  it('a budget that runs out while the shared work is built throws, and a fresh budget gives the full answer', () => {
    const p = mg()
    expect(() => prepareChokePoints(p, ['ext'], createBudget({ maxSteps: 2 }))).toThrow(BudgetExceeded)
    expect(() => prepareRoutes(p, ['ext'], createBudget({ maxSteps: 2 }))).toThrow(BudgetExceeded)
    expect(chokes(p, ['ext'], 'db').chokePoints).toEqual(['api'])
  })
  it('Yen’s stops at the routes that exist', () => {
    expect(kShortestRoutes(mg(), ['ext'], 'db', 25, 10, UNLIMITED)).toHaveLength(2)
  })
})

describe('packaging', () => {
  it('the subpath imports nothing outside its folder', () => {
    // tsc keeps import specifiers as written, so the source imports are the compiled ones.
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..')
    let seen = 0
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const src = readFileSync(join(dir, f), 'utf8')
      for (const m of src.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
        seen++
        expect(m[1], `${f} imports ${m[1]}`).toMatch(/^\.\/[a-z-]+\.js$/)
      }
      expect(src, f).not.toMatch(/\bimport\s*\(/)
      expect(src, f).not.toMatch(/\brequire\s*\(/)
    }
    expect(seen).toBeGreaterThan(15)
  })
})
