// What the tabs must say when a way is only inferred, when something was left out, and when something could not be
// worked out: never "drawn", never "none".
import { describe, expect, it } from 'vitest'
import { computeStartHere } from '../lib/startHere.js'
import { onlyInferred } from '../lib/exposures.js'
import { zoneRows, zonesKnown } from '../lib/zoneRules.js'
import { fromRows, jewelGroups, routeSteps } from '../lib/routes.js'
import { computeComponentProfile } from '../lib/componentProfile.js'
import { buildJsonExport } from '../lib/reportJson.js'
import { jewelWords, placeWhy, zoneFlags, zoneWords } from '../lib/reportWords.js'
import { computeCrossings } from '../lib/boundaryCrossings.js'
import { chokePoints, outsideReach, waysToJewels } from '../lib/reachability.js'
import { ROUTES, START, ZONES } from '../lib/strings.js'

const plain = (id, over = {}) => ({ id, name: id, type: 'process', boundaryId: null, crownJewel: false, ...over })
const outside = (id, over = {}) => plain(id, { type: 'external_entity', ...over })
const jewel = (id) => plain(id, { crownJewel: true })
const flow = (id, sourceId, targetId, over = {}) => ({ id, name: id, sourceId, targetId, sensitivities: [], dataItemCount: 0, ...over })
const inferredFlow = (id, a, b) => flow(id, a, b, { hiddenEdge: { kind: 'credential-reuse', tier: 'low' } })
const graphOf = (components, flows, boundaries = []) => ({ boundaries, components, flows, dataNodes: [] })
const finding = (id, over = {}) => ({ id, name: id, score: 9, createdBy: 'SYSTEM', dispositionKind: null, dispositionStale: null, ...over })
const element = (id, findings) => ({ id, name: id, type: 'Component', findings, supportingControls: [] })

const startOf = (graph, ledger = []) => {
  const { reachability, ways } = outsideReach(graph, ledger)
  return computeStartHere({ ledger, modelGraph: graph, crossings: computeCrossings(graph, ledger), reachability, ways })
}

describe('Accepted inferred paths', () => {
  it('no route is called drawn when only an inferred path leads there', () => {
    const graph = graphOf([outside('Customer'), plain('Backdoor'), jewel('Vault')], [inferredFlow('h', 'Customer', 'Backdoor'), flow('f', 'Backdoor', 'Vault')])
    const place = startOf(graph).groups.flatMap((g) => g.places).find((p) => p.id === 'Backdoor')
    expect(placeWhy(place)).toBe('Every route from Customer to Vault passes here, counting accepted inferred paths.')
    expect(place.entries).toEqual([])
    expect(chokePoints(graph, [], 'Customer', 'Vault').reachableOverFlows).toBe(false)
    expect(ROUTES.passes(['Backdoor'], false)).toBe('Every route passes Backdoor. Each of them uses an accepted inferred path.')
    expect(onlyInferred(outsideReach(graph, []).reachability, 'Backdoor')).toBe(true)
  })

  it('the drawn route is taken where it is as short, in each place that tells the way', () => {
    const graph = graphOf([outside('o'), plain('a'), plain('b'), jewel('x')], [inferredFlow('h', 'o', 'a'), flow('f1', 'o', 'b'), flow('f2', 'a', 'x'), flow('f3', 'b', 'x')])
    const { reachability, ways } = outsideReach(graph, [])
    expect(ways[0]).toMatchObject({ nodes: ['o', 'b', 'x'], inferredEdges: [], drawn: true })
    expect(reachability.jewels[0].shortestPath.nodes).toEqual(ways[0].nodes)
    expect(onlyInferred(reachability, 'b')).toBe(false)
  })

  it('the path itself tells the evidence and the privilege recorded on it, where there are any', () => {
    const graph = graphOf([outside('o'), jewel('x')], [flow('h', 'o', 'x', { hiddenEdge: { kind: 'credential-reuse', tier: 'medium', grantedPrivilege: 'admin' } })])
    const [hop] = routeSteps(graph, [], ['o', 'x']).hops
    expect(hop.inferredEdges.map(ROUTES.inferredEdge)).toEqual(['accepted inferred path, evidence medium, grants admin'])
    expect(ROUTES.inferredEdge(computeComponentProfile('h', { ledger: [], modelGraph: graph }).element.inferred)).toBe('accepted inferred path, evidence medium, grants admin')
    expect(computeComponentProfile('x', { ledger: [], modelGraph: graph }).element.inferred).toBeNull()
    // A report from before these facts were kept says only that it is one.
    const old = graphOf([outside('o'), jewel('x')], [flow('h', 'o', 'x', { hiddenEdge: true })])
    expect(routeSteps(old, [], ['o', 'x']).hops[0].inferredEdges.map(ROUTES.inferredEdge)).toEqual(['accepted inferred path'])
    expect(ROUTES.inferredEdge(computeComponentProfile('h', { ledger: [], modelGraph: old }).element.inferred)).toBe('accepted inferred path')
  })

  it('accepted risks that could not be counted are not "none"', () => {
    const row = [{ steps: 1 }]
    expect(ROUTES.accepted({ riskAccepted: null, rows: row })).toBe(ROUTES.acceptedUnknown)
    expect(ROUTES.accepted({ riskAccepted: 0, rows: row })).toBe('')
    expect(ROUTES.accepted({ riskAccepted: null, rows: [] })).toBe('')
  })

  it('what is nearest over an inferred path is marked, though a longer drawn route leads there', () => {
    const graph = graphOf([plain('a'), plain('b'), plain('d')], [inferredFlow('h', 'a', 'd'), flow('f1', 'a', 'b'), flow('f2', 'b', 'd')])
    expect(fromRows(graph, [], 'a', 'full').rows.map((x) => [x.key, x.steps, x.inferred])).toEqual([['b', 1, false], ['d', 1, true]])
  })
})

describe('What was left out or could not be worked out', () => {
  it('a model too large to work out is not one without routes', () => {
    const graph = graphOf([outside('o'), jewel('x')], [flow('f', 'o', 'x')])
    expect(waysToJewels(graph, [], null, { maxSteps: 1 })).toEqual({ computed: false, ways: [] })
  })

  it('the open exposures of an element the model graph left out are counted', () => {
    const { apart, standing } = startOf(graphOf([plain('a')], []), [element('a', [finding('1')]), element('lost', [finding('2')])])
    expect(apart.leftOut).toBe(1)
    expect(standing.open).toBe(2)
    expect(START.apart(apart)).toMatch(/1 on elements the report could not place/)
  })

  it('decisions that are due again and claims without a control are told on the first tab', () => {
    const stale = finding('1', { dispositionKind: 'AFFIRMED', dispositionedBy: 'a', dispositionStale: true })
    const claim = finding('2', { dispositionKind: 'COMPENSATING_CONTROL' })
    const { standing } = startOf(graphOf([plain('a')], []), [element('a', [stale, claim])])
    expect(standing).toMatchObject({ again: 1, claims: 1 })
    expect(START.reviewed(standing)).toBe('All of them were reviewed. 1 more was set aside. 1 decision was made before the model changed, so look at it again.')
  })

  it('a crown jewel that is outside itself is said to be just that', () => {
    const graph = graphOf([outside('Shop'), outside('Partner vault', { crownJewel: true })], [])
    const said = `${START.jewelOutside('Partner vault')}.`
    expect(jewelWords(outsideReach(graph, []).reachability, true, (id) => id)).toMatchObject({ lead: said, path: '' })
    const { groups, ways } = jewelGroups(graph, [])
    expect(ROUTES.jewelsHeadline(groups, ways)).toBe(said)
  })
})

describe('Zone rules that nothing was judged by', () => {
  const boundaries = ['out', 'data'].map((id) => ({ id, name: id, parentBoundaryId: null, planes: [], domains: [], conduits: [] }))
  const graph = graphOf([outside('c', { boundaryId: 'out' }), plain('db', { boundaryId: 'data' })], [flow('f', 'c', 'db', { sensitivities: ['RESTRICTED'], dataItemCount: 1 })], boundaries)
  const effectiveZones = { out: { zone: 'UNTRUSTED' }, data: { zone: 'RESTRICTED' } }
  const words = (mg, zones) => zoneWords(computeStartHere({ ledger: [], modelGraph: mg, crossings: computeCrossings(mg, [], { effectiveZones: zones }), reachability: {} }).standing, mg, zonesKnown({ effectiveZones: zones }, mg))

  it('the first tab says that it is not known, or that there is nothing to compare', () => {
    expect(words(graph, effectiveZones)).toMatchObject({ lead: START.breaks({ breaks: 1 }), judged: true, more: [] })
    expect(words(graph, {})).toEqual({ lead: START.zonesUnknown, judged: false, more: [] })
    expect(words({ ...graph, boundaries: [] }, {})).toEqual({ lead: ZONES.noBoundaries, judged: false, more: [] })
    // The database in no boundary: its flow is not judged, which stands beside "no data flow breaks".
    const loose = { ...graph, components: graph.components.map((c) => (c.id === 'db' ? { ...c, boundaryId: null } : c)) }
    expect(words(loose, effectiveZones)).toEqual({ lead: START.noBreaks, judged: true, more: [START.unjudged(1)] })
  })

  it('the data export holds no verdict, never "does not fail"', () => {
    const exported = (zones) => JSON.parse(buildJsonExport({ modelGraph: graph, ledger: [], zoning: { findings: [], effectiveZones: zones } })).boundaryCrossings
    expect(exported(effectiveZones)).toMatchObject({ zonesKnown: true, policy: { fails: true, violations: 1 } })
    const unknown = exported({})
    expect(unknown).toMatchObject({ zonesKnown: false, policy: null, conduitErrors: null })
    expect(unknown.worklist.map((f) => f.verdict)).toEqual([null])
  })

  it('an element whose exposures have no score is not called "unknown"', () => {
    expect(ROUTES.open(1, 'unknown')).toBe('1 open exposure, worst without a score')
    expect(ZONES.exposuresOn({ openCount: 2, worst: 'unknown' })).toBe('2 open exposures on the flow, the worst without a score.')
  })
})

describe('Zone rules', () => {
  const boundary = (id) => ({ id, name: id, parentBoundaryId: null, planes: [], domains: [], conduits: [] })
  const zoning = { findings: [], effectiveZones: { out: { zone: 'UNTRUSTED' }, app: { zone: 'INTERNAL' }, data: { zone: 'RESTRICTED' } } }
  const boundaries = ['out', 'app', 'data'].map(boundary)

  it('external entities in an inner zone are named: the rules read them as part of the system', () => {
    const at = (boundaryId) => graphOf([outside('Customer', { boundaryId })], [], boundaries)
    const flags = (graph) => zoneFlags(computeCrossings(graph, [], zoning), [], graph, zoning)
    expect(flags(at('out'))).toEqual([])
    expect(flags(at('app'))).toEqual([ZONES.innerExternals(['Customer'])])
    // In no boundary it is not judged at all; the warnings over the tabs name such components.
    expect(flags(at(null))).toEqual([])
  })

  it('flows without a sensitivity and broken nesting are told', () => {
    const crossings = { flags: [{ key: 'nesting-cycle' }], setApartFlows: [{ flowName: 'h' }] }
    expect(zoneFlags(crossings, [{ unclassified: true }], graphOf([], []), zoning)).toEqual([ZONES.unclassifiedFlows(1), ZONES.brokenNesting, ZONES.inferred(['h'])])
  })

  it('each thing is said once, over all flows it is said on', () => {
    // From outside into two zones by turns, in the order of their data.
    const into = [['app', 'RESTRICTED'], ['data', 'CONFIDENTIAL'], ['app', 'INTERNAL'], ['data', 'PUBLIC']]
    const targets = into.map(([boundaryId], i) => plain(`t${i}`, { boundaryId }))
    const flows = into.map(([, level], i) => flow(`g${i}`, 'c', `t${i}`, { sensitivities: [level], dataItemCount: 1 }))
    const graph = graphOf([outside('c', { boundaryId: 'out' }), ...targets], flows, boundaries)
    const rows = zoneRows(computeCrossings(graph, [], zoning), graph)
    expect(rows.map((r) => r.id)).toEqual(['g0', 'g2', 'g1', 'g3'])
    expect(rows[0].say).not.toBe(rows[2].say)
    // What an issue or a risk raised on the flow starts with.
    expect(ZONES.issueText(rows[0])).toBe('The internet comes straight into Internal. c → t0, from Untrusted to Internal. Change the route or the zones; an approved channel does not allow it.')
    expect(ZONES.cause(rows[0])).toBe('on g0 (c → t0), the internet comes straight into Internal')
  })
})
