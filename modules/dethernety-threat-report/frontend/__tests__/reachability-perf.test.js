// The Reachability computations on a model at the read caps (5000 components, 10000 flows, 2000 Hidden Edge flows
// and 10000 Data nodes) finish within the step budget, so their outcomes are computed, never `not_computed`, and stay
// within a main-thread time bound with room for a slower machine. Crown-jewel reachability's on-route posture costs
// jewels × cone under a budget of its own: with many interconnected crown jewels it stops (`postureComputed: false`)
// while the outcomes stand.
import { describe, it, expect } from 'vitest'
import { blastRadius, chokePoints, modeAReachability, modeBRoutes, waysToJewels } from '../lib/reachability.js'
import { computeCrossings } from '../lib/boundaryCrossings.js'
import { computeStartHere } from '../lib/startHere.js'
import { exposureRows, groupRows } from '../lib/exposures.js'

// A deterministic generator, so the model is the same on every run.
function lcg(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function modelAtCaps(jewelEvery = 100) {
  const rand = lcg(42)
  const N = 5000
  const boundaries = Array.from({ length: 50 }, (_, i) => ({ id: `b${i}`, name: `B${i}`, parentBoundaryId: i < 5 ? null : `b${i % 5}` }))
  const components = Array.from({ length: N }, (_, i) => ({
    id: `c${String(i).padStart(4, '0')}`,
    name: `C${i}`,
    type: i < 20 ? 'external_entity' : 'process',
    boundaryId: `b${i % 50}`,
    crownJewel: i % jewelEvery === jewelEvery - 1,
  }))
  const pick = () => components[Math.floor(rand() * N)].id
  const flows = []
  // A chain through every component, so the graph is connected and routes are long, then random flows.
  for (let i = 1; i < N; i++) flows.push({ id: `f${flows.length}`, name: 'f', sourceId: components[i - 1].id, targetId: components[i].id, sensitivities: [], dataItemCount: 0 })
  while (flows.length < 10_000) {
    const s = pick()
    const t = pick()
    if (s !== t) flows.push({ id: `f${flows.length}`, name: 'f', sourceId: s, targetId: t, sensitivities: ['INTERNAL'], dataItemCount: 1 })
  }
  for (let h = 0; h < 2000; h++) {
    const s = pick()
    const t = pick()
    if (s !== t) flows.push({ id: `h${h}`, name: 'h', sourceId: s, targetId: t, sensitivities: [], dataItemCount: 0, hiddenEdge: { kind: 'credential-reuse', tier: 'medium', grantedPrivilege: null } })
  }
  const dataNodes = Array.from({ length: 10_000 }, (_, i) => ({ id: `d${i}`, name: `D${i}`, sensitivity: 'INTERNAL', handledBy: [pick(), pick()] }))
  return { boundaries, components, flows, dataNodes }
}

// A finding on every component and flow, a third of them risk accepted.
const ledgerOf = (mg) => [
  ...mg.components.map((c, i) => ({ id: c.id, name: c.name, type: 'Component', findings: [{ id: `x${c.id}`, name: 'X', score: (i % 10) + 0.5, dispositionKind: i % 3 === 0 ? 'RISK_ACCEPTED' : null }] })),
  ...mg.flows.map((f, i) => ({ id: f.id, name: f.name, type: 'DataFlow', findings: [{ id: `x${f.id}`, name: 'X', score: (i % 10) + 0.5, dispositionKind: null }] })),
]

const MG = modelAtCaps()
const LEDGER = ledgerOf(MG)
// Generous for a CI machine; on a laptop each computation takes a fraction of it.
const TIME_BOUND_MS = 5000

const timed = (fn) => {
  const t0 = performance.now()
  const out = fn()
  return { out, ms: performance.now() - t0 }
}

describe('Reachability at the read caps', () => {
  it('crown-jewel reachability (50 jewels) is computed', () => {
    const { out, ms } = timed(() => modeAReachability(MG, LEDGER))
    expect(out.computed).toBe(true)
    expect(out.jewelCount).toBe(50)
    expect(out.postureComputed).toBe(true)
    expect(out.jewels.every((j) => j.outcome !== 'not_computed')).toBe(true)
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('crown-jewel reachability (250 jewels): the outcomes are computed, whatever the posture', () => {
    const mg = modelAtCaps(20)
    const { out, ms } = timed(() => modeAReachability(mg, ledgerOf(mg)))
    expect(out.computed).toBe(true)
    expect(out.jewelCount).toBe(250)
    expect(out.jewels.every((j) => j.outcome !== 'not_computed')).toBe(true)
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('a hub fed by thousands of parallel flows, with thousands of crown jewels behind it, stays within the bound', () => {
    const ids = ['e', 'h', ...Array.from({ length: 4990 }, (_, i) => `j${i}`)]
    const components = ids.map((id, i) => ({ id, name: id, type: i === 0 ? 'external_entity' : 'process', boundaryId: null, crownJewel: i > 1 }))
    const flows = [
      ...Array.from({ length: 5000 }, (_, i) => ({ id: `p${i}`, name: 'p', sourceId: 'e', targetId: 'h', sensitivities: [], dataItemCount: 0 })),
      ...ids.slice(2).map((id) => ({ id: `t${id}`, name: 't', sourceId: 'h', targetId: id, sensitivities: [], dataItemCount: 0 })),
    ]
    const mg = { boundaries: [], components, flows, dataNodes: [] }
    const { out, ms } = timed(() => modeAReachability(mg, ledgerOf(mg)))
    expect(out.computed).toBe(true)
    expect(out.reachableCount).toBe(4990)
    expect(ms).toBeLessThan(TIME_BOUND_MS)
    const radius = timed(() => blastRadius(mg, ledgerOf(mg), 'e'))
    expect(radius.out.computed).toBe(true)
    expect(radius.ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('the way from each of 20 external entities to each of 50 crown jewels is computed', () => {
    const { out, ms } = timed(() => waysToJewels(MG, LEDGER))
    expect(out.computed).toBe(true)
    expect(out.ways).toHaveLength(20 * 50)
    // The same components as for one pair by itself.
    for (const w of [out.ways[0], out.ways[523], out.ways[999]]) {
      expect(w.chokeIds).toEqual(chokePoints(MG, LEDGER, w.originId, w.jewelId).chokePoints.map((c) => c.id))
    }
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('what the first tab works out besides stays within the bound', () => {
    const reachability = modeAReachability(MG, LEDGER)
    const { out, ms } = timed(() => computeStartHere({ ledger: LEDGER, modelGraph: MG, crossings: computeCrossings(MG, LEDGER, { findings: [], effectiveZones: {} }), reachability }))
    expect(out.groups.flatMap((g) => g.places)).toHaveLength(4980)
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('the exposures are listed and grouped within the bound', () => {
    const reachability = modeAReachability(MG, LEDGER)
    const { out, ms } = timed(() => groupRows(exposureRows({ ledger: LEDGER, modelGraph: MG, reachability }), 'element'))
    expect(out.length).toBeGreaterThan(15_000)
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('pick-two routes between far components are computed', () => {
    const { out, ms } = timed(() => modeBRoutes(MG, LEDGER, 'c0000', 'c4999'))
    expect(out.outcome).not.toBe('not_computed')
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('choke points between far components are computed', () => {
    const { out, ms } = timed(() => chokePoints(MG, LEDGER, 'c0000', 'c4999'))
    expect(out.outcome).not.toBe('not_computed')
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })

  it('the blast radius of the first component is computed', () => {
    const { out, ms } = timed(() => blastRadius(MG, LEDGER, 'c0000'))
    expect(out.computed).toBe(true)
    expect(out.reachableCount).toBe(4999)
    expect(ms).toBeLessThan(TIME_BOUND_MS)
  })
})
