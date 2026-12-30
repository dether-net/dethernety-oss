// A model that someone made to be in the way: huge counts and broken texts may cost an answer, never the page. The time
// bounds are far above what these take, and far below what they took without the limits they check.
import { describe, expect, it } from 'vitest'
import { computeCrossings } from '../lib/boundaryCrossings.js'
import { plainDescription } from '../lib/mitreText.js'
import { chokePoints, waysToJewels } from '../lib/reachability.js'
import { componentTree } from '../lib/routes.js'

const BOUND_MS = 5_000
const timed = (run) => {
  const start = performance.now()
  const out = run()
  return { out, ms: performance.now() - start }
}
const many = (count, make) => Array.from({ length: count }, (_, i) => make(i))
const component = (id, over = {}) => ({ id, name: id, type: 'process', boundaryId: null, crownJewel: false, ...over })
const flow = (id, sourceId, targetId) => ({ id, name: id, sourceId, targetId, sensitivities: [], dataItemCount: 0 })

describe('texts', () => {
  it('unclosed marks do not keep the page busy, and a text without end is cut', () => {
    for (const mark of ['<', '[', '[a](', '(Citation:', '<<a>']) {
      const { out, ms } = timed(() => plainDescription(mark.repeat(300_000)))
      expect(ms, mark).toBeLessThan(BOUND_MS)
      expect(out.length, mark).toBeLessThanOrEqual(20_001)
    }
  })

  it('cleans what a real description holds', () => {
    expect(plainDescription('See [the docs](https://x.org) (Citation: Some Paper). Use <code>curl</code>, `ssh` .')).toBe('See the docs. Use curl, ssh.')
    expect(plainDescription('a <<b>i>nested</b> tag')).toBe('a nested tag')
  })
})

describe('counts', () => {
  it('many crown jewels behind a long chain: the ways are not worked out, instead of filling the memory', () => {
    const [ENTRIES, CHAIN, JEWELS] = [200, 2_300, 2_300]
    const components = [
      ...many(ENTRIES, (i) => component(`e${i}`, { type: 'external_entity' })),
      ...many(CHAIN, (i) => component(`c${i}`)),
      ...many(JEWELS, (i) => component(`j${i}`, { crownJewel: true })),
    ]
    const flows = [
      ...many(ENTRIES, (i) => flow(`fe${i}`, `e${i}`, 'c0')),
      ...many(CHAIN - 1, (i) => flow(`fc${i}`, `c${i}`, `c${i + 1}`)),
      ...many(JEWELS, (i) => flow(`fj${i}`, `c${CHAIN - 1}`, `j${i}`)),
    ]
    const graph = { boundaries: [], components, flows, dataNodes: [] }
    const { out, ms } = timed(() => waysToJewels(graph, []))
    expect(out).toEqual({ computed: false, ways: [] })
    expect(ms).toBeLessThan(BOUND_MS)
    // One pair by itself is still answered.
    expect(chokePoints(graph, [], 'e0', 'j0').chokePoints).toHaveLength(CHAIN)
  })

  it('many approved channels and many flows are judged in time', () => {
    const [BOUNDARIES, CHANNELS, FLOWS] = [1_000, 20, 10_000]
    const boundaries = many(BOUNDARIES, (i) => ({
      id: `b${i}`, name: `b${i}`, parentBoundaryId: null, planes: [], domains: [],
      conduits: many(CHANNELS, (k) => ({ peerId: `b${(i + k + 1) % BOUNDARIES}`, direction: 'OUTBOUND', justification: 'x' })),
    }))
    const components = many(BOUNDARIES, (i) => component(`c${i}`, { boundaryId: `b${i}` }))
    const flows = many(FLOWS, (i) => flow(`f${i}`, `c${i % BOUNDARIES}`, `c${(i * 7 + 3) % BOUNDARIES}`))
    const zones = Object.fromEntries(boundaries.map((b, i) => [b.id, { zone: ['UNTRUSTED', 'EXPOSED', 'INTERNAL', 'RESTRICTED', 'VENDOR'][i % 5], source: 'declared' }]))
    const { out, ms } = timed(() => computeCrossings({ boundaries, components, flows, dataNodes: [] }, [], { findings: [], effectiveZones: zones }))
    expect(out.crossings.length + out.underModeledCount).toBeGreaterThan(9_000)
    expect(ms).toBeLessThan(BOUND_MS)
  })

  it('thousands of components are put under their boundaries in time', () => {
    const boundaries = many(200, (i) => ({ id: `b${i}`, name: `b${i}`, parentBoundaryId: null }))
    const components = many(5_000, (i) => component(`c${i}`, { boundaryId: i % 4 ? `b${i % 200}` : null }))
    const { out, ms } = timed(() => componentTree({ boundaries, components }, 'Loose'))
    expect(out.filter((r) => !r.heading)).toHaveLength(5_000)
    expect(ms).toBeLessThan(BOUND_MS)
  })

  it('boundaries nested 50 deep do not swell what the search looks in, and it still finds by every name around', () => {
    const boundaries = many(50, (i) => ({ id: `b${i}`, name: `Level ${i} ${'x'.repeat(60)}`, parentBoundaryId: i ? `b${i - 1}` : null }))
    const components = many(2_000, (i) => component(`c${i}`, { boundaryId: 'b49' }))
    const { out, ms } = timed(() => componentTree({ boundaries, components }, 'Loose'))
    expect(ms).toBeLessThan(BOUND_MS)
    expect(Math.max(...out.map((r) => r.search.length))).toBeLessThan(100_000)
    const headings = out.filter((r) => r.heading)
    expect(headings.length).toBeGreaterThan(40)
    // Whatever finds the component finds every heading over it.
    expect(headings.every((r) => ['c1999', 'level', '48'].every((w) => r.search.includes(w)))).toBe(true)
  })
})
