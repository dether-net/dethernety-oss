// The engine at the read caps (5000 components, 10000 flows) with the largest argument sets. What is asserted is
// that every query finishes inside the server budget (25 s, no target left not_computed); the times themselves are
// recorded with the work, not asserted, so a slow machine does not fail the suite.
import { describe, expect, it } from 'vitest'
import { cmp, createBudget, project } from '../graph.js'
import type { Projection } from '../graph.js'
import {
  chokePointsForTarget,
  notComputedChokeTarget,
  notComputedRoutesTarget,
  prepareChokePoints,
  prepareRoutes,
  reach,
  routesForTarget,
} from '../queries.js'
import { makeGraph, perTarget, prng } from './fixtures.js'
import type { EdgeSpec } from './fixtures.js'

const N = 5000
const id = (i: number) => `n${String(i).padStart(4, '0')}`
const ALL = Array.from({ length: N }, (_, i) => id(i))

interface Fixture {
  p: Projection
  origins: string[]
  routeTargets: string[]
  chokeTargets: string[]
}

function fixture(edges: EdgeSpec[], origins: string[], routeTargets: string[], chokeTargets: string[]): Fixture {
  expect(edges.length).toBeLessThanOrEqual(10_000)
  return {
    p: project(makeGraph({ nodes: ALL, edges, jewels: ALL.slice(-200) })),
    origins: [...origins].sort(cmp),
    routeTargets,
    chokeTargets,
  }
}

const FIXTURES: Record<string, () => Fixture> = {
  // 10000 random flows, 10% inferred.
  random() {
    const r = prng(42)
    const edges: EdgeSpec[] = []
    for (let i = 0; i < 10_000; i++) {
      const a = Math.floor(r() * N)
      let b = Math.floor(r() * N)
      if (b === a) b = (b + 1) % N
      edges.push({ from: id(a), to: id(b), inferred: r() < 0.1 })
    }
    return fixture(edges, ALL.slice(0, 50), ALL.slice(-10), ALL.slice(-50))
  },
  // 100 layers of 50, two flows from each node into the next layer: the most equal-length routes, so counting hits
  // its ceiling. Layer 10 is exactly maxHops from the origins in layer 0.
  layered() {
    const r = prng(43)
    const edges: EdgeSpec[] = []
    for (let i = 0; i < N - 50; i++) {
      const next = (Math.floor(i / 50) + 1) * 50
      for (let j = 0; j < 2; j++) edges.push({ from: id(i), to: id(next + Math.floor(r() * 50)), inferred: r() < 0.1 })
    }
    return fixture(edges, ALL.slice(0, 50), ALL.slice(500, 510), ALL.slice(-50))
  },
  // One chain through every component, two parallel flows per hop: the longest dominator chains.
  chain() {
    const edges: EdgeSpec[] = []
    for (let i = 0; i < N - 1; i++) {
      edges.push({ from: id(i), to: id(i + 1) })
      edges.push({ from: id(i), to: id(i + 1), inferred: true })
    }
    return fixture(edges, ALL.slice(0, 50), ALL.slice(55, 60).concat(ALL.slice(-5)), ALL.slice(-50))
  },
  // A complete bidirectional mesh on 100 components (9900 flows): the most routes per hop count.
  mesh() {
    const edges: EdgeSpec[] = []
    for (let a = 0; a < 100; a++) for (let b = 0; b < 100; b++) if (a !== b) edges.push({ from: id(a), to: id(b), inferred: (a + b) % 7 === 0 })
    return fixture(edges, ALL.slice(0, 50), ALL.slice(90, 100), ALL.slice(50, 100))
  },
  // The witness worst case: a declared chain of 200, each node a flows-only choke point, with an inferred bypass
  // around every node, so every chain node on the shortest route needs its own search; and a side fan of 4800
  // components hanging off the head, so each search is as large as the model.
  witness() {
    const edges: EdgeSpec[] = []
    for (let i = 0; i < 199; i++) edges.push({ from: id(i), to: id(i + 1) })
    for (let i = 0; i < 198; i++) edges.push({ from: id(i), to: id(i + 2), inferred: true })
    for (let j = 200; j < N; j++) edges.push({ from: id(0), to: id(j) })
    return fixture(edges, [id(0)], ALL.slice(190, 200), ALL.slice(150, 200))
  },
  // Every component bypassed: a declared chain through all 5000 with an inferred bypass around each node. Thousands of
  // declared-flows choke points per target are bypassed; witnesses are built for the listed 200 only, so memory stays
  // linear (keeping a search tree per bypassed node once took the heap past 3 GB here).
  bypassAll() {
    const edges: EdgeSpec[] = []
    for (let i = 0; i < N - 1; i++) edges.push({ from: id(i), to: id(i + 1) })
    for (let i = 0; i < N - 2; i++) edges.push({ from: id(i), to: id(i + 2), inferred: true })
    return fixture(edges, [id(0)], ALL.slice(-10), ALL.slice(-50))
  },
}

const serverBudget = () => createBudget({ deadline: Date.now() + 25_000 })

describe.each(Object.keys(FIXTURES))('engine at the read caps: %s', { timeout: 60_000 }, (name) => {
  const f = FIXTURES[name]()

  it('reach', () => {
    const r = reach(f.p, f.origins, 'forward', null, serverBudget())
    expect(r.jewels.length).toBe(200)
  })

  it('routes, k = 25, maxHops = 10', () => {
    const budget = serverBudget()
    const shared = prepareRoutes(f.p, f.origins, budget)
    const out = perTarget(f.routeTargets, (t) => routesForTarget(f.p, shared, t, 25, 10, budget), notComputedRoutesTarget)
    expect(out.filter((x) => x.outcome === 'not_computed')).toEqual([])
    for (const x of out) if (x.outcome === 'route') expect(x.routes.length).toBe(x.total === null ? 25 : Math.min(25, x.total))
    if (name === 'layered' || name === 'mesh') expect(out.some((x) => x.ceilingHit)).toBe(true)
  })

  it('chokePoints, every choke target', () => {
    const budget = serverBudget()
    const shared = prepareChokePoints(f.p, f.origins, budget)
    const out = perTarget(f.chokeTargets, (t) => chokePointsForTarget(f.p, shared, t, budget), notComputedChokeTarget)
    expect(out.filter((x) => x.outcome === 'not_computed')).toEqual([])
    if (name === 'witness') expect(out.every((x) => x.bypassed.length > 100)).toBe(true)
    if (name === 'bypassAll') {
      expect(out.every((x) => x.bypassed.length === 200 && x.bypassedTotal > 4000)).toBe(true)
      // Measured at about 220 MiB with the test runner included.
      expect(process.memoryUsage().heapUsed).toBeLessThan(1024 ** 3)
    }
  })
})
