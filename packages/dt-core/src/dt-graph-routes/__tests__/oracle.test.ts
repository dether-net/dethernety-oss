// The engine against brute force, on seeded random small graphs. The oracle is written from the contract's words, not
// from the engine: every minimal simple route is enumerated, and each answer is derived from that list.
import { describe, expect, it } from 'vitest'
import { project, createBudget, UNLIMITED, cmpSeq, cmp } from '../graph.js'
import type { Projection } from '../graph.js'
import { BudgetExceeded } from '../types.js'
import { countRoutes, kShortestRoutes } from '../search.js'
import { chokePointsForTarget, makeRouteBuilder, prepareChokePoints, prepareRoutes, reach, routesForTarget } from '../queries.js'
import { ID_ALPHABET, makeGraph, prng } from './fixtures.js'
import type { EdgeSpec } from './fixtures.js'

interface Case {
  seed: number
  p: Projection
  nodes: string[]
  origins: string[]
  edges: EdgeSpec[]
}

function randomCase(seed: number): Case {
  const r = prng(seed)
  const n = 2 + Math.floor(r() * 8) // 2..9
  const nodes = ID_ALPHABET.slice(0, n)
  const density = [0.15, 0.3, 0.5][Math.floor(r() * 3)]
  const bidirectional = r() < 0.3
  const edges: EdgeSpec[] = []
  let eid = 0
  for (const a of nodes) {
    for (const b of nodes) {
      if (a === b || r() >= density) continue
      const parallel = 1 + Math.floor(r() * 3)
      for (let i = 0; i < parallel; i++) {
        edges.push({ from: a, to: b, inferred: r() < 0.3, id: `e${String(eid++).padStart(3, '0')}` })
      }
      if (bidirectional && r() < 0.7) edges.push({ from: b, to: a, inferred: r() < 0.3, id: `e${String(eid++).padStart(3, '0')}` })
    }
  }
  const originCount = 1 + Math.floor(r() * Math.min(3, n))
  const shuffled = [...nodes].sort(() => r() - 0.5)
  const origins = shuffled.slice(0, originCount).sort(cmp)
  const p = project(makeGraph({ nodes, edges }))
  return { seed, p, nodes, origins, edges }
}

/** Successors over all edges or declared flows only, from the projection's raw flows (not the engine's adjacency). */
function succ(c: Case, v: string, flowsOnly: boolean, exclude?: string): string[] {
  const out = new Set<string>()
  for (const e of c.edges) {
    if (e.from !== v || e.from === e.to) continue
    if (flowsOnly && e.inferred) continue
    if (e.to === exclude) continue
    out.add(e.to)
  }
  return [...out].sort(cmp)
}

/** Every minimal simple route from the origins to t: it starts at an origin and never enters another. */
function allRoutes(c: Case, t: string, maxHops: number, flowsOnly = false, exclude?: string): string[][] {
  const originSet = new Set(c.origins)
  const out: string[][] = []
  const walk = (path: string[]) => {
    const v = path[path.length - 1]
    if (v === t) {
      out.push([...path])
      return
    }
    if (path.length - 1 >= maxHops) return
    for (const w of succ(c, v, flowsOnly, exclude)) {
      if (originSet.has(w) || path.includes(w)) continue
      walk([...path, w])
    }
  }
  for (const o of c.origins) if (o !== exclude) walk([o])
  return out.sort((a, b) => a.length - b.length || cmpSeq(a, b))
}

/** Shortest distance from any origin over the full graph (origins' in-edges kept), by plain relaxation. */
function distances(c: Case, flowsOnly: boolean, reverse = false): Map<string, number> {
  const dist = new Map<string, number>(c.origins.map((o) => [o, 0]))
  for (let round = 0; round < c.nodes.length; round++) {
    for (const e of c.edges) {
      if (flowsOnly && e.inferred) continue
      const [a, b] = reverse ? [e.to, e.from] : [e.from, e.to]
      const da = dist.get(a)
      if (da === undefined) continue
      if ((dist.get(b) ?? Infinity) > da + 1) dist.set(b, da + 1)
    }
  }
  return dist
}

const SEEDS = Array.from({ length: 1500 }, (_, i) => i + 1)

describe('graph-routes engine against brute force', { timeout: 60_000 }, () => {
  it('routes: the exact k shortest, the count, the outcome and the distance', () => {
    for (const seed of SEEDS) {
      const c = randomCase(seed)
      const shared = prepareRoutes(c.p, c.origins, UNLIMITED)
      for (const t of c.nodes) {
        for (const maxHops of [1, 2, 3, 10]) {
          for (const k of [1, 3, 25]) {
            const got = routesForTarget(c.p, shared, t, k, maxHops, UNLIMITED)
            const label = `seed ${seed} t ${t} maxHops ${maxHops} k ${k}`
            if (c.origins.includes(t)) {
              expect(got.outcome, label).toBe('route')
              expect(got.routes, label).toEqual([[t]])
              continue
            }
            const unbounded = allRoutes(c, t, c.nodes.length)
            const within = allRoutes(c, t, maxHops)
            const shortest = unbounded.length ? unbounded[0].length - 1 : null
            expect(got.shortestHops, label).toBe(shortest)
            const outcome = shortest === null ? 'no_route' : shortest > maxHops ? 'beyond_max_hops' : 'route'
            expect(got.outcome, label).toBe(outcome)
            if (outcome === 'route') {
              expect(got.routes, label).toEqual(within.slice(0, k))
              expect(got.total, label).toBe(within.length)
              expect(got.ceilingHit, label).toBe(false)
            } else {
              expect(got.routes, label).toEqual([])
            }
            expect(got.reachableOverFlows, label).toBe(allRoutes(c, t, c.nodes.length, true).length > 0)
          }
        }
      }
    }
  })

  it('counting ceilings change neither the routes nor the outcome', () => {
    for (const seed of SEEDS.slice(0, 400)) {
      const c = randomCase(seed)
      const shared = prepareRoutes(c.p, c.origins, UNLIMITED)
      for (const t of c.nodes) {
        if (c.origins.includes(t)) continue
        const free = routesForTarget(c.p, shared, t, 25, 10, UNLIMITED)
        const tight = routesForTarget(c.p, shared, t, 25, 10, UNLIMITED, { routes: 2, steps: 3 })
        expect(tight.routes).toEqual(free.routes)
        expect(tight.outcome).toBe(free.outcome)
        // Fewer than k listed is every route, so the total is exact under any ceiling.
        if (free.routes.length < 25) expect(tight.total).toBe(free.routes.length)
        else if (free.total !== null && free.total > 2) {
          expect(tight.total).toBeNull()
          expect(tight.ceilingHit).toBe(true)
        }
        // A total the ceiling stopped comes only with a full list (the client's check: shown is k when total is null).
        if (tight.total === null) expect(tight.routes.length).toBe(25)
        if (!tight.ceilingHit) expect(tight.total).toBeGreaterThanOrEqual(tight.routes.length)
      }
    }
  })

  it('choke points match excision, with the origin rule per edge set, and witnesses avoid their node', () => {
    for (const seed of SEEDS) {
      const c = randomCase(seed)
      const shared = prepareChokePoints(c.p, c.origins, UNLIMITED)
      for (const t of c.nodes) {
        const got = chokePointsForTarget(c.p, shared, t, UNLIMITED)
        const label = `seed ${seed} t ${t}`
        if (c.origins.includes(t)) {
          expect(got.chokePoints, label).toEqual([])
          expect(got.overFlowsOnly, label).toEqual([])
          continue
        }
        for (const flowsOnly of [false, true]) {
          const routes = allRoutes(c, t, c.nodes.length, flowsOnly)
          const list = flowsOnly ? got.overFlowsOnly : got.chokePoints
          if (routes.length === 0) {
            if (flowsOnly) expect(got.overFlowsOnly, label).toBeNull()
            else expect(got.outcome, label).toBe('no_route')
            continue
          }
          // Every node on every route, except t: in the order of the first route.
          const onAll = routes[0].slice(0, -1).filter((n) => routes.every((r) => r.includes(n)))
          const reachT = distances({ ...c, origins: [t] }, flowsOnly, true)
          const expected = onAll.filter((n) => !c.origins.includes(n) || c.origins.some((o) => o !== n && reachT.has(o)))
          expect(list, `${label} flowsOnly ${flowsOnly}`).toEqual(expected)
        }
        for (const b of got.bypassed) {
          const around = allRoutes(c, t, c.nodes.length, false, b.elementId)
          expect(around.length, label).toBeGreaterThan(0)
          expect(b.witness, label).toEqual(around[0])
          expect(b.witness.includes(b.elementId), label).toBe(false)
        }
        const expectedBypassed = (got.overFlowsOnly ?? []).filter((n) => !got.chokePoints.includes(n))
        expect(got.bypassed.map((b) => b.elementId), label).toEqual(expectedBypassed)
        expect(got.bypassedTotal, label).toBe(expectedBypassed.length)
      }
    }
  })

  it('reach, forward and backward: hops, hops over flows and from', () => {
    for (const seed of SEEDS.slice(0, 800)) for (const direction of ['forward', 'backward'] as const) {
      const c = randomCase(seed)
      const back = direction === 'backward'
      const all = distances(c, false, back)
      const flows = distances(c, true, back)
      for (const maxHops of [null, 1, 2]) {
        const got = reach(c.p, c.origins, direction, maxHops, UNLIMITED)
        const expected = c.nodes
          .filter((n) => !c.origins.includes(n) && all.has(n) && (maxHops === null || all.get(n)! <= maxHops))
          .sort((a, b) => all.get(a)! - all.get(b)! || cmp(a, b))
        expect(got.reached.map((x) => x.elementId), `seed ${seed}`).toEqual(expected)
        for (const item of got.reached) {
          expect(item.hops).toBe(all.get(item.elementId))
          expect(item.hopsOverFlows).toBe(flows.get(item.elementId) ?? null)
          const best = c.origins.filter((o) => distances({ ...c, origins: [o] }, false, back).get(item.elementId) === item.hops)
          expect(item.from).toBe(best.sort(cmp)[0])
        }
      }
    }
  })

  it('every hop of every listed route lists its edges in the fixed order, with the basis over all of them', () => {
    for (const seed of SEEDS.slice(0, 400)) {
      const c = randomCase(seed)
      const rb = makeRouteBuilder(c.p)
      const shared = prepareRoutes(c.p, c.origins, UNLIMITED)
      for (const t of c.nodes) {
        for (const nodes of routesForTarget(c.p, shared, t, 25, 10, UNLIMITED).routes) {
          const route = rb.route(nodes)
          let anyInferred = false
          for (let i = 1; i < nodes.length; i++) {
            const par = c.edges.filter((e) => e.from === nodes[i - 1] && e.to === nodes[i])
            const declared = par.filter((e) => !e.inferred).map((e) => e.id!).sort(cmp)
            const inferred = par.filter((e) => e.inferred).map((e) => e.id!).sort(cmp)
            const head = [...declared.slice(0, 1), ...inferred.slice(0, 1)]
            const order = [...head, ...declared.slice(1), ...inferred.slice(1)]
            const basis = declared.length ? 'flow' : 'inferred'
            if (basis === 'inferred') anyInferred = true
            expect(route.hops[i].via, `seed ${seed}`).toEqual({ basis, edgeIds: order.slice(0, 3), edgeCount: par.length })
          }
          expect(route.basis).toBe(anyInferred ? 'inferred' : 'flows')
        }
      }
    }
  })

  it('a jewel’s shortest route in reach is the first of routes', () => {
    for (const seed of SEEDS.slice(0, 500)) {
      const c = randomCase(seed)
      const p = project(makeGraph({ nodes: c.nodes, edges: c.edges, jewels: c.nodes }))
      const got = reach(p, c.origins, 'forward', null, UNLIMITED)
      const shared = prepareRoutes(p, c.origins, UNLIMITED)
      for (const j of got.jewels) {
        if (j.outcome !== 'route' || j.targetIsOrigin) continue
        const r = routesForTarget(p, shared, j.elementId, 1, 10, UNLIMITED)
        expect(j.shortest, `seed ${seed} jewel ${j.elementId}`).toEqual(r.routes[0])
      }
    }
  })

  it('a budget that runs out never turns a route into no_route, and earlier targets are unchanged', () => {
    for (const seed of SEEDS.slice(0, 120)) {
      const c = randomCase(seed)
      const free = prepareRoutes(c.p, c.origins, UNLIMITED)
      const truth = c.nodes.map((t) => routesForTarget(c.p, free, t, 5, 6, UNLIMITED))
      for (const maxSteps of [1, 5, 20, 80, 300]) {
        const budget = createBudget({ maxSteps })
        let shared
        try {
          shared = prepareRoutes(c.p, c.origins, budget)
        } catch (err) {
          expect(err).toBeInstanceOf(BudgetExceeded)
          continue
        }
        for (let i = 0; i < c.nodes.length; i++) {
          try {
            expect(routesForTarget(c.p, shared, c.nodes[i], 5, 6, budget)).toEqual(truth[i])
          } catch (err) {
            expect(err).toBeInstanceOf(BudgetExceeded)
            break
          }
        }
      }
    }
  })

  it('k-shortest and count agree on tiny ceilings for a dense graph', () => {
    const nodes = ID_ALPHABET.slice(0, 6)
    const edges: EdgeSpec[] = []
    for (const a of nodes) for (const b of nodes) if (a !== b) edges.push({ from: a, to: b })
    const p = project(makeGraph({ nodes, edges }))
    const routes = kShortestRoutes(p, ['A'], '0', 25, 10, UNLIMITED)
    expect(routes.length).toBe(25)
    const counted = countRoutes(p, ['A'], '0', 10, UNLIMITED)
    expect(counted.total).toBeGreaterThanOrEqual(25)
  })
})
