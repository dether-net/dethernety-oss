import { describe, it, expect } from 'vitest'
import { MAX_BOUNDARY_DEPTH } from '@dethernety/dt-core/graph-read'
import { computeCompletenessFlags, readGapFlags, routeGapNote } from '../lib/completenessFlags.js'

const comp = (id, name, extra = {}) => ({ id, name, type: 'process', boundaryId: 'b1', crownJewel: false, ...extra })
const led = (id, findings = []) => ({ id, name: id, type: 'Component', findings, supportingControls: [] })
const finding = (id) => ({ id, name: id, score: 7, dispositionKind: null })

describe('computeCompletenessFlags — silent-green guards', () => {
  it('flags a crown jewel with NO modeled exposures (under-analyzed, not safe)', () => {
    const mg = {
      components: [comp('c1', 'Vault', { crownJewel: true }), comp('c2', 'Web')],
      dataNodes: [],
    }
    const ledger = [led('c2', [finding('e1')])] // c1 (crown jewel) has no ledger entry / no findings
    const flags = computeCompletenessFlags(mg, ledger)
    const f = flags.find((x) => x.key === 'under-analyzed-high-value')
    expect(f).toBeTruthy()
    expect(f.label).toMatch(/Vault/)
    expect(f.severity).toBe('warning')
  })

  it('does NOT flag a crown jewel that HAS exposures', () => {
    const mg = { components: [comp('c1', 'Vault', { crownJewel: true })], dataNodes: [] }
    const ledger = [led('c1', [finding('e1')])]
    expect(computeCompletenessFlags(mg, ledger).find((x) => x.key === 'under-analyzed-high-value')).toBeUndefined()
  })

  it('flags classified Data with no exposures; ignores unclassified Data', () => {
    const mg = {
      components: [],
      dataNodes: [
        { id: 'd1', name: 'PII', sensitivity: 'RESTRICTED', handledBy: ['c1'] },
        { id: 'd2', name: 'Logs', sensitivity: null, handledBy: ['c1'] },
      ],
    }
    const flags = computeCompletenessFlags(mg, [])
    const f = flags.find((x) => x.key === 'under-analyzed-high-value')
    expect(f.label).toMatch(/PII/)
    expect(f.label).not.toMatch(/Logs/) // unclassified data is not "high-value" here
  })

  it('flags orphan components (outside any boundary)', () => {
    const mg = {
      boundaries: [{ id: 'b1' }],
      components: [comp('c1', 'A'), comp('c2', 'Orphan', { boundaryId: null })],
      dataNodes: [],
    }
    const f = computeCompletenessFlags(mg, []).find((x) => x.key === 'orphan-components')
    expect(f).toBeTruthy()
    expect(f.label).toMatch(/1 component/)
  })

  it('returns no flags for a fully-analyzed, well-placed model', () => {
    const mg = { boundaries: [{ id: 'b1' }], components: [comp('c1', 'Web', { crownJewel: true })], dataNodes: [], readGaps: {} }
    const ledger = [led('c1', [finding('e1')])]
    const zoning = { effectiveZones: { b1: { zone: 'INTERNAL', source: 'declared' } } }
    const reached = { computed: true, reachableCount: 1, postureComputed: true }
    expect(computeCompletenessFlags(mg, ledger, zoning, reached)).toEqual([])
    // Each thing the report could not know is told: no zones, no boundaries, and what lies toward a crown jewel.
    const keys = (...args) => computeCompletenessFlags(...args).map((f) => f.key)
    expect(keys(mg, ledger, { effectiveZones: {} }, reached)).toEqual(['no-zones'])
    expect(keys({ ...mg, boundaries: [] }, ledger, { effectiveZones: {} }, reached)).toEqual(['no-boundaries'])
    expect(keys(mg, ledger, zoning, { ...reached, postureComputed: false })).toEqual(['between-unknown'])
  })

  it('takes public data for what it is: not valuable', () => {
    const mg = { components: [], dataNodes: [{ id: 'd1', name: 'Prices', sensitivity: 'PUBLIC', handledBy: ['c1'] }] }
    expect(computeCompletenessFlags(mg, []).map((f) => f.key)).not.toContain('under-analyzed-high-value')
  })

  it('is defensive against empty / missing input', () => {
    expect(computeCompletenessFlags(undefined, undefined)).toEqual([])
    expect(computeCompletenessFlags({}, [])).toEqual([])
  })
})

describe('readGapFlags — what the model read left out, on the banner above every view', () => {
  it('flags each kind of gap the snapshot records, with its count', () => {
    const mg = {
      components: [comp('c1', 'A')],
      flows: [],
      readGaps: { droppedFlows: 2, droppedElements: 1, boundaryDepthCut: 3, multiParent: ['c1'] },
    }
    const flags = readGapFlags(mg)
    expect(flags.map((f) => f.key)).toEqual(['read-dropped-flows', 'read-dropped-elements', 'read-boundary-depth', 'read-multi-parent'])
    // What is lost warns; a placement rule applied, with nothing lost, informs.
    expect(flags.map((f) => f.severity)).toEqual(['warning', 'warning', 'warning', 'info'])
    expect(flags[0].label).toMatch(/^2 data flows were left out/)
    // Only what reads the model graph loses a flow; the exposures and who runs an element are read for every element.
    expect(flags[0].label).toMatch(/Routes and zone rules do not include them; their exposures are listed/)
    expect(flags[0].label).not.toMatch(/who runs it/)
    // A dropped element is missing from the folded graph who-runs-it reads, so its flag names it.
    expect(flags[1].label).toMatch(/a missing or malformed id\. Routes, zone rules and who runs it do not include it/)
    // The label states the read's nesting bound as a number; it must be dt-core's.
    expect(flags[2].label.startsWith(`The model nests deeper than the ${MAX_BOUNDARY_DEPTH} levels the report reads: 3 boundaries one level below`)).toBe(true)
    // The elements are named, so they can be found.
    expect(flags[3].label).toMatch(/^1 element stands in several boundaries: A\. .* by a fixed rule/)
  })

  it('names at most three elements in several boundaries, by name, and by id when unnamed', () => {
    const mg = {
      components: [comp('c1', 'A'), comp('c2', ''), comp('c3', 'C'), comp('c4', 'D')],
      flows: [],
      readGaps: { multiParent: ['c1', 'c2', 'c3', 'c4'] },
    }
    expect(readGapFlags(mg)[0].label).toContain('4 elements stand in several boundaries: A, c2, C and 1 more.')
  })

  it('says a snapshot from before the read recorded its gaps has none recorded, never "nothing left out"', () => {
    const flags = readGapFlags({ components: [comp('c1', 'A')], flows: [] })
    expect(flags).toEqual([expect.objectContaining({ key: 'read-gaps-unrecorded', severity: 'info', label: expect.stringMatching(/before version 2\.6\.0/) })])
    expect(readGapFlags({ components: [], flows: [] })).toEqual([])
  })

  it('a route-gap note names what the read left out, and is empty when it left out nothing', () => {
    expect(routeGapNote({ components: [comp('c1', 'A')], flows: [], readGaps: {} })).toBe('')
    expect(routeGapNote({ components: [comp('c1', 'A')], flows: [], readGaps: { droppedFlows: 2, droppedElements: 1, boundaryDepthCut: 1 } })).toBe(
      '2 data flows, 1 element and 1 boundary with what is inside could not be read, so this may be incomplete',
    )
    // multi-parent loses nothing, so it is no reason to doubt a route result
    expect(routeGapNote({ components: [comp('c1', 'A')], flows: [], readGaps: { multiParent: ['c1'] } })).toBe('')
  })

  it('flags apart a flow an older snapshot holds with an end that is not one of its components: reachability alone misses it', () => {
    const mg = { components: [comp('c1', 'A'), comp('c2', 'B')], flows: [{ id: 'f', sourceId: 'c1', targetId: null }] }
    expect(readGapFlags(mg)).toEqual([
      expect.objectContaining({ key: 'read-gaps-unrecorded' }),
      expect.objectContaining({ key: 'read-unroutable-flows', label: expect.stringMatching(/^1 data flow does not join two different components of the model, so the routes do not include it/) }),
    ])
  })

  it('joins the model-wide flags, and says nothing when the read left nothing out', () => {
    const mg = { components: [comp('c1', 'A')], flows: [], readGaps: { droppedFlows: 1 } }
    expect(computeCompletenessFlags(mg, []).map((f) => f.key)).toContain('read-dropped-flows')
    expect(readGapFlags({ components: [comp('c1', 'A')], flows: [], readGaps: {} })).toEqual([])
  })
})
