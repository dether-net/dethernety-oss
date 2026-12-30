// What the tabs list and in which order: Start here, Exposures, Zone rules and Routes, over one small model.
import { describe, expect, it } from 'vitest'
import { computeStartHere } from '../lib/startHere.js'
import { anyFilter, choicesOf, exposureRows, groupRows, matches, newExposuresState } from '../lib/exposures.js'
import { channelRows, mendedByChannel, reasonOf, zoneRows } from '../lib/zoneRules.js'
import { zoneNotes } from '../lib/zoningPolicy.js'
import { betweenRows, componentTree, fromRows, jewelGroups, routeSteps } from '../lib/routes.js'
import { drawnBoundaries, modelLayout } from '../lib/modelLayout.js'
import { jewelWords, placeNext, placeWhy } from '../lib/reportWords.js'
import { computeCrossings } from '../lib/boundaryCrossings.js'
import { modeAReachability, waysToJewels } from '../lib/reachability.js'
import { ROUTES, START, ZONES } from '../lib/strings.js'

const boundary = (id, name, parentBoundaryId, over = {}) => ({ id, name, parentBoundaryId, positionX: 10, positionY: 10, width: 400, height: 300, planes: [], domains: [], conduits: [], ...over })
const component = (id, name, boundaryId, over = {}) => ({ id, name, type: 'process', boundaryId, crownJewel: false, positionX: 5, positionY: 5, width: 60, height: 40, ...over })
const flow = (id, sourceId, targetId, over = {}) => ({ id, name: `Flow ${id}`, sourceId, targetId, sensitivities: [], dataItemCount: 0, ...over })
const finding = (id, score, over = {}) => ({ id, name: `Weakness ${id}`, score, createdBy: 'SYSTEM', dispositionKind: null, dispositionStale: null, ...over })
const element = (id, name, type, findings = [], controls = []) => ({ id, name, type, findings, supportingControls: controls.map((c) => ({ id: c, name: `Control ${c}` })) })

// The model's root holds Net and App; App holds Data. Customer → Gateway → Orders → Vault (the crown jewel), Orders →
// Partner, and Batch stands by itself.
const GRAPH = {
  boundaries: [boundary('root', 'Model', null), boundary('net', 'Net', 'root'), boundary('app', 'App', 'root'), boundary('data', 'Data', 'app'), boundary('far', 'Far', 'root')],
  components: [
    component('cust', 'Customer', 'net', { type: 'external_entity' }),
    component('gate', 'Gateway', 'app'),
    component('ord', 'Orders', 'app'),
    component('vault', 'Vault', 'data', { type: 'store', crownJewel: true }),
    component('part', 'Partner', 'far', { type: 'external_entity' }),
    component('batch', 'Batch', null),
  ],
  flows: [flow('f1', 'cust', 'gate', { sensitivities: ['CONFIDENTIAL'], dataItemCount: 1 }), flow('f2', 'gate', 'ord'), flow('f3', 'ord', 'vault'), flow('f4', 'ord', 'part')],
  dataNodes: [{ id: 'd1', name: 'Cards', sensitivity: 'CONFIDENTIAL', handledBy: ['f1'] }],
}
const LEDGER = [
  element('gate', 'Gateway', 'Component', [finding('a', 9.5), finding('b', 5)]),
  element('f1', 'Flow f1', 'DataFlow', [finding('a2', 9.5, { name: 'Weakness a' })]),
  element('ord', 'Orders', 'Component', [finding('c', 7.5), finding('gone', 9, { dispositionKind: 'WAIVED' })], ['k']),
  element('vault', 'Vault', 'Component', [finding('d', 8, { dispositionKind: 'AFFIRMED', dispositionedBy: 'alice', dispositionStale: true })]),
  element('batch', 'Batch', 'Component', [finding('e', 9.9)]),
  element('cust', 'Customer', 'Component', [finding('x', 7)]),
  element('d1', 'Cards', 'Data', [finding('y', null)]),
]
const zone = (z) => ({ zone: z, source: 'declared' })
const ZONING = { findings: [], effectiveZones: { net: zone('UNTRUSTED'), app: zone('INTERNAL'), data: zone('RESTRICTED'), far: zone('VENDOR'), root: { zone: 'INTERNAL', source: 'default' } } }
const crossings = computeCrossings(GRAPH, LEDGER, ZONING)
const reachability = modeAReachability(GRAPH, LEDGER)
const { ways } = waysToJewels(GRAPH, LEDGER)
const start = computeStartHere({ ledger: LEDGER, modelGraph: GRAPH, crossings, reachability, ways })

describe('Start here', () => {
  const places = Object.fromEntries(start.groups.flatMap((g) => g.places).map((p) => [p.id, p]))

  it('groups the places by where they sit in the drawing', () => {
    expect(start.groups.map((g) => [g.key, g.places.map((p) => p.id)])).toEqual([['outside', ['gate']], ['route', ['ord', 'vault']], ['elsewhere', ['batch']]])
  })

  it('counts each flow at one place: where it goes in, or where it leaves to the outside', () => {
    expect(places.gate.elementIds).toEqual(['gate', 'f1'])
    expect(places.ord.elementIds).toEqual(['ord', 'f2', 'f4'])
    expect(places.vault.elementIds).toEqual(['vault', 'f3'])
  })

  it('counts one weakness on a component and its flow once, for the order', () => {
    expect(places.gate).toMatchObject({ criticalNames: 1, own: { critical: 1, high: 0 }, onFlows: { critical: 1, high: 0 }, openCount: 3 })
  })

  it('loses no open exposure: what is at no place is counted apart', () => {
    const atPlaces = Object.values(places).reduce((n, p) => n + p.openCount, 0)
    expect(start.apart).toEqual({ boundaries: 0, data: 1, external: 1, leftOut: 0 })
    expect(atPlaces + 2).toBe(start.standing.open)
    expect(start.standing).toMatchObject({ open: 8, setAside: 1, again: 1, claims: 0, notReviewed: 7, withControl: 1, elements: 7 })
  })

  it('says why a place is there and what to do next', () => {
    expect(placeWhy(places.gate)).toBe('Customer connects straight to it. Every drawn route from there to Vault passes here.')
    expect(placeWhy(places.vault)).toContain(START.isJewel)
    expect(placeNext(places.gate)).toBe(ZONES.mend('fromInternet'))
    expect(placeNext(places.batch)).toBe(START.nextDecide(1))
    expect(placeNext({ breaks: [], undecided: 0, hasControl: false, openCount: 2 })).toBe(START.nextControl)
    expect(placeNext({ breaks: [], undecided: 0, hasControl: true, openCount: 2 })).toBe(START.nextNone)
  })

  it('tells what is known on the crown jewels, and never takes unknown for none', () => {
    const say = (over, external = true) => jewelWords({ ...reachability, ...over }, external, (id) => id)
    expect(say({})).toEqual({ lead: 'Vault, your crown jewel, can be reached from outside in 3 steps', path: 'cust → gate → ord → vault', inferred: '', reached: true })
    expect(say({}, false).lead).toBe(START.noExternal)
    expect(say({ hasCrownJewels: false }).lead).toBe(START.noJewel)
    expect(say({ computed: false, reachableCount: null })).toMatchObject({ lead: START.jewelUnknown, reached: false })
    expect(say({ reachableCount: 0 }).lead).toMatch(/not proof/)
    expect(say({ jewelCount: 3, reachableCount: 2, inferredOnlyCount: 1 })).toMatchObject({ lead: '2 of 3 crown jewels can be reached from outside.', path: '', inferred: START.jewelInferredOnly(1, 3) })
  })
})

describe('Exposures', () => {
  const rows = exposureRows({ ledger: LEDGER, modelGraph: GRAPH, reachability, mismatchByElement: { ord: ['k'] }, techniqueIndex: { a: [{ techniqueId: 'T1190', name: 'Exploit' }] } })
  const found = (over) => rows.filter((r) => matches(r, { ...newExposuresState(), ...over })).map((r) => r.id)

  it('lists every exposure, the worst first and those set aside last', () => {
    expect(rows.map((r) => r.id)).toEqual(['e', 'a2', 'a', 'd', 'c', 'x', 'b', 'y', 'gone'])
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toMatchObject({ a: 'pending', d: 'review', gone: 'aside' })
  })

  it('knows what stands between the outside and a crown jewel, and which control helps nothing', () => {
    const of = (id) => rows.find((r) => r.id === id).element
    expect(of('a').jewels).toEqual(['Vault'])
    expect(of('e').jewels).toEqual([])
    expect(of('c').controls).toEqual([{ id: 'k', name: 'Control k', unlinked: true }])
  })

  it('filters by each of its choices, all together', () => {
    expect(found({ search: 'weakness GATEWAY' })).toEqual(['a', 'b'])
    expect(found({ search: 't1190' })).toEqual(['a'])
    expect(found({ severity: ['critical'], kinds: ['Component'] })).toEqual(['e', 'a', 'gone'])
    expect(found({ status: ['review', 'aside'] })).toEqual(['d', 'gone'])
    // Between the outside and the Vault: not Batch, which stands by itself, and not Orders, which has a control.
    expect(found({ onRoute: true, noControl: true })).toEqual(['a2', 'a', 'd', 'x', 'b'])
    expect(found({ place: { name: 'Gateway', elementIds: ['gate', 'f1'] } })).toEqual(['a2', 'a', 'b'])
    expect(found({ technique: { id: 'T1190', name: 'Exploit' } })).toEqual(['a'])
    expect(found({ technique: { id: null } })).not.toContain('a')
    expect(anyFilter(newExposuresState())).toBe(false)
    expect(anyFilter({ ...newExposuresState(), technique: { id: null } })).toBe(true)
  })

  it('counts a choice under the other filters, and keeps a chosen one that has none left', () => {
    const state = { ...newExposuresState(), severity: ['low'], kinds: ['DataFlow'] }
    expect(choicesOf(rows, state, 'severity')).toEqual([{ value: 'critical', count: 1 }, { value: 'low', count: 0 }])
  })

  it('groups by exposure and by element, those set aside in groups of their own', () => {
    const byName = groupRows(rows, 'exposure')
    expect(byName[0]).toMatchObject({ title: 'Weakness a', live: true })
    expect(byName[0].rows.map((r) => r.element.id)).toEqual(['f1', 'gate'])
    const byElement = groupRows(rows, 'element')
    expect(byElement.filter((g) => g.element.id === 'ord').map((g) => g.live)).toEqual([true, false])
    expect(byElement.flatMap((g) => g.rows)).toHaveLength(rows.length)
  })
})

describe('Zone rules', () => {
  const rows = zoneRows(crossings, GRAPH)

  it('puts what breaks a rule first, and keeps the flows of one reason together', () => {
    expect(rows.map((r) => [r.id, r.group, r.reason])).toEqual([['f1', 'break', 'fromInternet'], ['f4', 'break', 'toPartner'], ['f3', 'rest', 'allowed']])
  })

  it('says what a flow carries and which boundaries it crosses', () => {
    expect(rows[0]).toMatchObject({ data: [{ name: 'Cards', sensitivity: 'CONFIDENTIAL' }], sensitivity: 'CONFIDENTIAL', openCount: 1, worst: 'critical' })
    expect(rows[0].boundaries.map((b) => [b.name, b.enters])).toEqual([['Net', false], ['App', true]])
  })

  it('has words for each reason, and a way to mend each one that asks for it', () => {
    const verdicts = [
      [{ verdict: 'violation', srcZone: 'INTERNAL', tgtZone: 'VENDOR' }, 'toPartner', true],
      [{ verdict: 'violation', srcZone: 'INTERNAL', tgtZone: 'UNTRUSTED' }, 'toInternet', true],
      [{ verdict: 'violation', srcZone: 'VENDOR', tgtZone: 'INTERNAL' }, 'fromPartner', false],
      [{ verdict: 'violation', srcZone: 'INTERNAL', tgtZone: 'RESTRICTED', domainRel: 'cross' }, 'otherFunctionToRestricted', false],
      [{ verdict: 'violation', srcZone: 'PUBLIC', tgtZone: 'INTERNAL' }, 'skipsZone', false],
      [{ verdict: 'warning', srcZone: 'INTERNAL', tgtZone: 'UNTRUSTED' }, 'approvedToInternet', false],
      [{ verdict: 'warning', srcZone: 'UNTRUSTED', tgtZone: 'PUBLIC' }, 'internetNoChannel', true],
      [{ verdict: 'warning', srcZone: 'VENDOR', tgtZone: 'EXPOSED' }, 'partnerNoChannel', true],
      [{ verdict: 'warning', srcZone: 'INTERNAL', tgtZone: 'INTERNAL', planeClass: 'management' }, 'managementNoChannel', true],
      [{ verdict: 'warning', srcZone: 'INTERNAL', tgtZone: 'INTERNAL' }, 'functionNoChannel', true],
      [{ verdict: 'advisory', srcZone: 'INTERNAL', tgtZone: 'RESTRICTED', planeClass: 'management' }, 'managementIntoRestricted', false],
      [{ verdict: 'advisory', srcZone: 'RESTRICTED', tgtZone: 'INTERNAL' }, 'restrictedCallsOut', false],
      [{ verdict: 'allowed', conduitClause: 'required-present' }, 'allowedByChannel', false],
    ]
    for (const [verdict, key, byChannel] of verdicts) {
      expect(reasonOf(verdict), key).toBe(key)
      expect(ZONES.reason(key, verdict), key).not.toMatch(/undefined|say nothing/)
      expect(mendedByChannel(key), key).toBe(byChannel)
      expect(ZONES.mend(key) !== '', key).toBe(verdict.verdict !== 'allowed')
    }
    expect(reasonOf(null)).toBeNull()
  })

  it('lists the channels the rules do not allow, then those nothing uses', () => {
    const withChannels = { ...GRAPH, boundaries: GRAPH.boundaries.map((b) => ({ ...b, conduits: { net: [{ peerId: 'data', direction: 'OUTBOUND' }], app: [{ peerId: 'net', direction: 'OUTBOUND', justification: 'Mail' }] }[b.id] ?? [] })) }
    expect(channelRows(computeCrossings(withChannels, LEDGER, ZONING)).map((c) => [c.sourceName, c.peerName, c.allowed])).toEqual([['Net', 'Data', false], ['App', 'Net', true]])
  })

  it('has words for every kind of note the zone policy gives', () => {
    for (const g of zoneNotes(ZONING, GRAPH)) expect(ZONES.noteKinds[g.kind], g.kind).toBeTruthy()
  })
})

describe('Routes', () => {
  it('gives the way from each external entity, and names those without one', () => {
    const { computed, groups } = jewelGroups(GRAPH, LEDGER)
    expect(computed).toBe(true)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ name: 'Vault', noWay: ['Partner'], isOrigin: false })
    expect(groups[0].rows).toEqual([{ key: 'cust>vault', a: 'cust', b: 'vault', name: 'Customer', steps: 3, nodes: ['cust', 'gate', 'ord', 'vault'], inferred: false, inferredEdges: [], passes: ['Gateway', 'Orders'] }])
    expect(jewelGroups(GRAPH, LEDGER, 'ord').groups[0].rows.map((r) => r.steps)).toEqual([1])
  })

  it('marks a way that takes an accepted inferred path', () => {
    const inferred = { ...GRAPH, flows: [...GRAPH.flows, flow('h', 'part', 'vault', { hiddenEdge: { kind: 'credential-reuse', tier: 'low', grantedPrivilege: null } })] }
    const rows = jewelGroups(inferred, LEDGER).groups[0].rows
    expect(rows.map((r) => [r.name, r.steps, r.inferred])).toEqual([['Partner', 1, true], ['Customer', 3, false]])
  })

  it('lists the routes between two components and what one reaches', () => {
    const { result, rows } = betweenRows(GRAPH, LEDGER, 'gate', 'vault')
    expect(result.outcome).toBe('route')
    expect(rows).toEqual([expect.objectContaining({ via: ['Orders'], steps: 2, worst: 'critical', inferred: false })])
    expect(betweenRows(GRAPH, LEDGER, 'vault', 'gate')).toMatchObject({ result: { outcome: 'no_route' }, rows: [] })
    expect(fromRows(GRAPH, LEDGER, 'ord', 'full').rows.map((r) => r.name).sort()).toEqual(['Partner', 'Vault'])
    expect(fromRows(GRAPH, LEDGER, 'batch', 'full').rows).toEqual([])
  })

  it('follows a route step by step with every element on it', () => {
    const steps = routeSteps(GRAPH, LEDGER, ['cust', 'gate', 'ord'])
    expect(steps.elementIds).toEqual(['cust', 'gate', 'ord', 'f1', 'f2'])
  })

  it('says in its first sentence how many can reach a crown jewel', () => {
    const { groups, ways } = jewelGroups(GRAPH, LEDGER)
    expect(ROUTES.jewelsHeadline(groups, ways)).toBe('Vault, your crown jewel, can be reached from 1 of 2 external entities, the nearest in 3 steps.')
  })
})

describe('the model as it is drawn', () => {
  it('leaves out the root nobody sees, and keeps a single boundary', () => {
    expect(drawnBoundaries(GRAPH).map((b) => b.id)).toEqual(['net', 'app', 'data', 'far'])
    expect(drawnBoundaries({ boundaries: [boundary('one', 'One', null)] })).toHaveLength(1)
  })

  it('puts nested positions on one plane, and stands on nothing at all', () => {
    const layout = modelLayout(GRAPH)
    // root 10 + app 10 + data 10 + the component's own 5, and half its width
    expect(layout.components.find((c) => c.id === 'vault')).toMatchObject({ x: 65, y: 55, boundaryId: 'data' })
    expect(modelLayout({})).toMatchObject({ boundaries: [], components: [], bounds: { w: 300, h: 200 } })
  })

  it('draws a boundary without a size around what stands in it', () => {
    const sizeless = { width: null, height: null }
    const graph = { boundaries: [boundary('root', 'Model', null), boundary('a', 'A', 'root', sizeless), boundary('b', 'B', 'a', { ...sizeless, positionX: 300 })], components: [component('c', 'C', 'b', { positionX: 400, positionY: 200 })], flows: [] }
    const { boundaries, components } = modelLayout(graph)
    const [c] = components
    for (const b of boundaries) {
      expect(b.x + b.w).toBeGreaterThan(c.x)
      expect(b.y + b.h).toBeGreaterThan(c.y)
    }
    expect(boundaries.map((b) => b.id)).toEqual(['a', 'b'])
  })

  it('does not hang on boundaries that hold each other', () => {
    const loop = { boundaries: [boundary('a', 'A', 'b'), boundary('b', 'B', 'a')], components: [component('c', 'C', 'a')], flows: [] }
    expect(modelLayout(loop).components).toHaveLength(1)
    expect(componentTree(loop, 'Loose').filter((r) => !r.heading).map((r) => r.value)).toEqual(['c'])
  })

  it('lists the components under their boundaries, and each one once', () => {
    const tree = componentTree(GRAPH, 'Loose')
    expect(tree.map((r) => [r.title, r.depth, Boolean(r.heading)])).toEqual([
      ['App', 0, true], ['Gateway', 1, false], ['Orders', 1, false], ['Data', 1, true], ['Vault', 2, false],
      ['Far', 0, true], ['Partner', 1, false], ['Net', 0, true], ['Customer', 1, false], ['Loose', 0, true], ['Batch', 1, false],
    ])
    // Found by its own name and by the names around it, with the headings over it.
    const found = tree.filter((r) => r.search.includes('data')).map((r) => r.title)
    expect(found).toEqual(['App', 'Data', 'Vault'])
  })
})
