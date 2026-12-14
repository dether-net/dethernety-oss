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
      components: [comp('c1', 'A'), comp('c2', 'Orphan', { boundaryId: null })],
      dataNodes: [],
    }
    const f = computeCompletenessFlags(mg, []).find((x) => x.key === 'orphan-components')
    expect(f).toBeTruthy()
    expect(f.label).toMatch(/1 component/)
  })

  it('returns no flags for a fully-analyzed, well-placed model', () => {
    const mg = { components: [comp('c1', 'Web', { crownJewel: true })], dataNodes: [], readGaps: {} }
    const ledger = [led('c1', [finding('e1')])]
    expect(computeCompletenessFlags(mg, ledger)).toEqual([])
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
    expect(flags[0].label).toMatch(/findings stay in the ledger/)
    // Only the surfaces that read the model graph lose a flow; who runs each element reads every element.
    expect(flags[0].label).toMatch(/Reachability, zones and Boundary Crossings do not include them/)
    expect(flags[0].label).not.toMatch(/who runs it/)
    // A dropped element is missing from the folded graph who-runs-it reads, so its flag names it.
    expect(flags[1].label).toMatch(/a missing or malformed id\); Reachability, zones, who runs it and Boundary Crossings do not include it/)
    // The label states the read's nesting bound as a number; it must be dt-core's.
    expect(flags[2].label.startsWith(`The model nests deeper than the ${MAX_BOUNDARY_DEPTH} levels the read follows: 3 boundaries one level past them`)).toBe(true)
    expect(flags[3].label).toMatch(/^1 element sits in several boundaries/)
    expect(flags[3].label).toMatch(/a boundary under its outermost parent, then the lowest id/)
    // The elements are named, so they can be found.
    expect(flags[3].label).toMatch(/follow that one: A$/)
  })

  it('names at most three elements in several boundaries, by name, and by id when unnamed', () => {
    const mg = {
      components: [comp('c1', 'A'), comp('c2', ''), comp('c3', 'C'), comp('c4', 'D')],
      flows: [],
      readGaps: { multiParent: ['c1', 'c2', 'c3', 'c4'] },
    }
    expect(readGapFlags(mg)[0].label).toMatch(/follow that one: A, c2, C…$/)
  })

  it('says a snapshot from before the read recorded its gaps has none recorded, never "nothing left out"', () => {
    const flags = readGapFlags({ components: [comp('c1', 'A')], flows: [] })
    expect(flags).toEqual([expect.objectContaining({ key: 'read-gaps-unrecorded', severity: 'info', label: expect.stringMatching(/before threat report 2\.6\.0/) })])
    expect(readGapFlags({ components: [], flows: [] })).toEqual([])
  })

  it('a route-gap note names what the read left out, and is empty when it left out nothing', () => {
    expect(routeGapNote({ components: [comp('c1', 'A')], flows: [], readGaps: {} })).toBe('')
    expect(routeGapNote({ components: [comp('c1', 'A')], flows: [], readGaps: { droppedFlows: 2, droppedElements: 1, boundaryDepthCut: 1 } })).toBe(
      '2 data flows, 1 element, 1 boundary too deep, with what is inside left out of the model graph, so this result may be incomplete — see the scope banner',
    )
    // multi-parent loses nothing, so it is no reason to doubt a route result
    expect(routeGapNote({ components: [comp('c1', 'A')], flows: [], readGaps: { multiParent: ['c1'] } })).toBe('')
  })

  it('flags apart a flow an older snapshot holds with an end that is not one of its components: reachability alone misses it', () => {
    const mg = { components: [comp('c1', 'A'), comp('c2', 'B')], flows: [{ id: 'f', sourceId: 'c1', targetId: null }] }
    expect(readGapFlags(mg)).toEqual([
      expect.objectContaining({ key: 'read-gaps-unrecorded' }),
      expect.objectContaining({ key: 'read-unroutable-flows', label: expect.stringMatching(/^1 data flow in this report does not join two different components of the model; Reachability does not include it/) }),
    ])
  })

  it('joins the model-wide flags, and says nothing when the read left nothing out', () => {
    const mg = { components: [comp('c1', 'A')], flows: [], readGaps: { droppedFlows: 1 } }
    expect(computeCompletenessFlags(mg, []).map((f) => f.key)).toContain('read-dropped-flows')
    expect(readGapFlags({ components: [comp('c1', 'A')], flows: [], readGaps: {} })).toEqual([])
  })
})
