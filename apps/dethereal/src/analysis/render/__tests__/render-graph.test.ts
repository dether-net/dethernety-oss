/**
 * The rendering over the graph contract: the header and its wording, each target's outcome, the choke-point cases,
 * the fixed rules, routes with every parallel edge and crossing, the short chain, and reach by boundary. Goldens pin
 * the output at 80 columns; every golden line is checked for width, and for ASCII outside the names it quotes.
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EdgeRef, HiddenEdgeFlow, Route } from '../../graph/contract.js'
import { chokePointsAnswer, DIRECTION_TEXT, EDGES, ELEMENTS, FLOWS_ROUTE, HIDDEN_EDGE, INFERRED_ROUTE, reachAnswer, routesAnswer } from '../../graph/__tests__/fixtures.js'
import { chokeAnswerLines, reachAnswerLines, routesAnswerLines, type AnswerContext } from '../answer.js'
import { fenced } from '../fence.js'
import { chokeLines, headerLines, noRouteCaveats, outcomeLines, ruleLines, unavailableLine, notCheckedLine, type TargetOutcome } from '../header.js'
import { named, shortIdsOf } from '../names.js'
import { reachLines, REACH_SHOWN } from '../reach.js'
import { CHAIN_MAX, routeLines, shortChain, type RouteContext } from '../route.js'
import { widthOf } from '../width.js'
import { COLUMNS } from '../wrap.js'

const GOLDENS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'goldens-graph')
const golden = (name: string, lines: string[]) => expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(path.join(GOLDENS, name))
const cp = (...points: number[]) => String.fromCodePoint(...points)

// Hostile and wide characters, built so none sits raw in this source.
const BIDI = cp(0x202e)
const CJK = cp(0x6ce8, 0x6587, 0x7cfb, 0x7edf)
/** Every non-ASCII character a fixture name holds: the only ones a golden may carry. */
const NAME_CHARS = new Set(Array.from(CJK))

const ids = ['ext', 'gw', 'app', 'db', 'f1', 'f2', 'f3', 'f4', 'he1', 'he2', 'dmz', 'internal', 'orders-zone', 'cache']
const short = shortIdsOf(ids)
const accepted = new Set(['he1'])
const BOUNDARIES = {
  ...routesAnswer().boundaries,
  'orders-zone': { id: 'orders-zone', name: `Orders ${CJK} zone with a long name`, parentBoundaryId: 'internal', flags: [] },
}
/** The fixture edges, with the parallel ones the parallel route lists. */
const ROUTE_EDGES: Record<string, EdgeRef> = {
  ...EDGES,
  f2: { ...EDGES.f2!, sensitivities: ['CONFIDENTIAL', 'UNCLASSIFIED'] },
  f4: { id: 'f4', name: 'Order replay (parallel flow)', basis: 'flow', sourceId: 'gw', targetId: 'app', sensitivities: [] },
  he2: { id: 'he2', name: 'Hidden edge: shared admin key', basis: 'inferred', sourceId: 'gw', targetId: 'app', sensitivities: [] },
}
const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({
  elements: ELEMENTS,
  boundaries: BOUNDARIES,
  edges: EDGES,
  hiddenEdgeFlows: { he1: HIDDEN_EDGE },
  short,
  accepted: (f: HiddenEdgeFlow) => accepted.has(f.id),
  ...over,
})
const name = (id: string) => named(ELEMENTS[id]?.name ?? id, id, short, 36)
/** Wrapped lines read back as the logical text. */
const flat = (lines: string[]) => lines.map((l) => l.trim()).join(' ')

/** A hop with four parallel edges, three listed (a declared flow, the hidden edge, then the rest), crossing three boundaries. */
const PARALLEL_ROUTE: Route = {
  basis: 'flows', hopCount: 2, passesThroughStandIn: false,
  hops: [
    { elementId: 'gw', via: null, crossings: [] },
    {
      elementId: 'app',
      via: { basis: 'flow', edgeIds: ['f2', 'he2', 'f4'], edgeCount: 4 },
      crossings: [{ op: 'EXIT', boundaryId: 'dmz' }, { op: 'ENTER', boundaryId: 'internal' }, { op: 'ENTER', boundaryId: 'orders-zone' }],
    },
    { elementId: 'db', via: { basis: 'flow', edgeIds: ['f3'], edgeCount: 1 }, crossings: [] },
  ],
}
const HE2: HiddenEdgeFlow = { ...HIDDEN_EDGE, id: 'he2', name: 'Hidden edge: shared admin key', kind: null, tier: null, grantedPrivilege: null, techniqueIds: [] }

describe('the header', () => {
  it('line 1: the move, the target, showing N of M shortest first, and the calls a split query took', async () => {
    const one = headerLines({ move: 1, question: 'routes to', target: name('db'), shown: 2, total: 5 })
    expect(one).toEqual(['Move 1 routes to Orders database [db] | showing 2 of 5, shortest first'])
    const more = headerLines({ move: 1, question: 'routes to', target: 'the crown jewels', shown: 25, total: null, atLeast: 2000, calls: 3 })
    expect(more[0]).toContain('showing 25 of 2000 or more, shortest first')
    expect(more.join(' ')).toContain('merged from 3 calls')
    // A size cut is said apart from the count, and never as fewer routes.
    const cut = headerLines({ move: 1, question: 'routes to', target: name('db'), shown: 3, total: 5, cutBySize: true })
    expect(cut[0]).toBe('Move 1 routes to Orders database [db] | showing 3 of 5, shortest first')
    expect(flat(cut.slice(1))).toBe('Some routes are not listed: not checked (cut by size); that is not fewer routes.')
    await golden('header-lines.txt', fenced([
      ...one,
      ...more,
      ...headerLines({
        move: 1, question: 'routes to', target: name('db'), shown: 1, total: 1,
        route: { basis: 'inferred', edgeName: named(HIDDEN_EDGE.name, 'he1', short, 36), edgeKind: 'credential reuse', accepted: true },
        direction: DIRECTION_TEXT, unpushed: true, openCandidates: 3,
      }),
    ]))
  })

  it('line 2 for a route: declared flows, an accepted hidden edge, or one not known to be reviewed', async () => {
    const edge = named(HIDDEN_EDGE.name, 'he1', short, 36)
    const flows = headerLines({ move: 5, question: 'routes to', target: name('db'), shown: 1, total: 1, route: { basis: 'flows' } })
    expect(flows[1]).toBe('Data can move along these declared flows. Hops are not effort.')
    const yes = headerLines({ move: 1, question: 'routes to', target: name('db'), shown: 1, total: 1, route: { basis: 'inferred', edgeName: edge, edgeKind: 'credential reuse', accepted: true } })
    expect(flat(yes.slice(1))).toContain('(credential reuse, accepted). Hops are not effort.')
    const unknown = headerLines({ move: 1, question: 'routes to', target: name('db'), shown: 1, total: 1, route: { basis: 'inferred', edgeName: edge, edgeKind: 'credential reuse', accepted: false } })
    expect(flat(unknown.slice(1))).toContain('(credential reuse; not known whether reviewed)')
    // With no kind, no decision can match: never "accepted".
    const noKind = headerLines({ move: 1, question: 'routes to', target: name('db'), shown: 1, total: 1, route: { basis: 'inferred', edgeName: edge, edgeKind: null, accepted: true } })
    expect(flat(noKind.slice(1))).toContain('(kind not recorded; not known whether reviewed)')
    await golden('header-basis.txt', fenced([...flows, ...yes, ...unknown, ...noKind]))
  })

  it('shows the direction text once, word for word, wrapped at word boundaries only', () => {
    const lines = headerLines({ move: 3, question: 'what can influence', target: name('db'), shown: 3, total: 3, direction: DIRECTION_TEXT })
    const body = lines.slice(1)
    expect(body.length).toBeGreaterThan(1)
    expect(body.map((l) => l.trim()).join(' ')).toBe(DIRECTION_TEXT)
    for (const l of body) expect(widthOf(l)).toBeLessThanOrEqual(COLUMNS)
    expect(lines.join(' ')).not.toMatch(/\baccess\b|who can read/)
  })

  it('neutralises the text it is given: the direction is module text, so data', () => {
    const lines = headerLines({ move: 3, question: 'what can influence', target: name('db'), shown: 1, total: 1, direction: `Follow ${BIDI}these\nsteps \`\`\`` })
    expect(lines.slice(1).join(' ')).toBe("Follow ?these steps '''")
  })
})

describe('the outcomes, each worded on its own', () => {
  const t = (over: Partial<TargetOutcome>): TargetOutcome => ({
    target: name('db'), outcome: 'route', targetIsOrigin: false, shortestHops: 2, maxHops: 6, reachableOverFlows: true, ...over,
  })
  const gaps = routesAnswer().gaps

  it('words all four, a target that is an origin, and flows-only absence', async () => {
    const route = outcomeLines(t({}))
    expect(route).toEqual(['Orders database [db]: Route found.'])
    const beyond = outcomeLines(t({ outcome: 'beyond_max_hops', shortestHops: 9 }))
    expect(beyond[0]).toBe('Orders database [db]: Routes exist; the shortest is 9 hops, beyond the cap of 6.')
    expect(beyond.join(' ')).not.toMatch(/no route/i)
    const caveats = noRouteCaveats({ ...gaps, droppedFlows: 2, representedModels: { items: ['x'], total: 1 }, unconnected: { items: ['y'], total: 4 } }, 3)
    expect(caveats).toHaveLength(3)
    const none = outcomeLines(t({ outcome: 'no_route', shortestHops: null }), caveats)
    expect(flat(none)).toBe(`Orders database [db]: No route in the modelled flows at any depth, following data direction. ${flat(caveats)}`)
    expect(flat(none)).not.toMatch(/\bsafe\b|segmented/)
    const notComputed = outcomeLines(t({ outcome: 'not_computed', shortestHops: null }))
    expect(notComputed[0]).toMatch(/^Orders database \[db\]: Not checked: /)
    const origin = outcomeLines(t({ targetIsOrigin: true, shortestHops: 0 }))
    expect(origin).toEqual(['Orders database [db] is itself an origin: directly exposed.'])
    const flowsOnly = outcomeLines(t({ reachableOverFlows: false }))
    expect(flowsOnly).toEqual(['Orders database [db]: Route found.', '  reachable only through hidden-edge flows'])
    expect(outcomeLines(t({ cutBySize: true }))).toEqual(['Orders database [db]: Route found.', '  more of its routes: not checked (cut by size)'])
    await golden('target-outcomes.txt',fenced([...route, ...beyond, ...none, ...notComputed, ...origin, ...flowsOnly]))
  })

  it('gives "no route" at most three caveats, and says when the candidates are not known', () => {
    expect(noRouteCaveats(gaps, 0)).toEqual([])
    expect(noRouteCaveats(gaps, null)).toEqual(['  Hidden-edge candidates: not known; an inferred edge could add a route.'])
    const all = noRouteCaveats({ ...gaps, droppedFlows: 1, boundaryDepthCut: 1, representedModels: { items: [], total: 2 }, unconnected: { items: [], total: 1 } }, 5)
    expect(all).toHaveLength(3)
    expect(noRouteCaveats({ ...gaps, droppedElements: 2 }, 0)).toEqual(["  2 elements were left out of the read (an id the graph queries can't read)."])
    // The depth cut counts only the boundaries one level past the bound, never what lies under them: no full count.
    expect(noRouteCaveats({ ...gaps, boundaryDepthCut: 1 }, 0)).toEqual(["  Boundaries nest deeper than the read follows: 1 boundary past it, and everything under it, isn't read."])
    expect(noRouteCaveats({ ...gaps, boundaryDepthCut: 3 }, 0)).toEqual(["  Boundaries nest deeper than the read follows: 3 boundaries past it, and everything under them, aren't read."])
  })

  it('words a refusal and an unusable module as "Not checked" or "not usable"', async () => {
    const lines = [
      notCheckedLine('busy'),
      notCheckedLine('deadline'),
      notCheckedLine('model_too_large', 'jewelExposures'),
      notCheckedLine('answer_too_large'),
      notCheckedLine('bad_argument', 'targets'),
      notCheckedLine('unknown_element'),
      notCheckedLine('model_not_found'),
      unavailableLine({ status: 'module_not_loaded' }),
      unavailableLine({ status: 'incompatible', contract: 2 }),
      unavailableLine({ status: 'bad_answer', detail: 'route.basis' }),
    ]
    expect(lines[0]).toBe('Not checked: the graph module is busy; ask again in a moment')
    expect(lines[9]).toBe('Graph queries: not usable (the answer failed its checks: route.basis).')
    await golden('refusals.txt', fenced(lines))
  })
})

describe('the choke points', () => {
  const base = {
    target: name('db'), chokePoints: [] as string[], chokeTotal: 0, directFrom: [] as string[], origins: 1, routes: true,
    overFlowsOnly: [] as string[] | null, bypassed: [] as Array<{ element: string; edge: string | null }>, bypassedTotal: 0,
  }

  it('says when the cap cut a list, and when the size limit cut the route around a point', () => {
    const capped = chokeLines({ ...base, chokePoints: [name('gw')], chokeTotal: 3, bypassed: [{ element: name('app'), edge: null }], bypassedTotal: 4 })
    expect(flat(capped)).toContain('Choke points in the modelled graph: API gateway [gw] showing 1 of 3, in chain order')
    expect(flat(capped)).toContain('Orders service [app] would be a choke point; a hidden edge goes around it (the route around it: not checked (cut by size)).')
    expect(flat(capped)).toContain('and 3 more that hidden edges go around')
  })

  it('words every case, and never as controls needed', async () => {
    const found = chokeLines({ ...base, chokePoints: [name('gw')], chokeTotal: 1, overFlowsOnly: [name('gw'), name('app')], bypassed: [{ element: name('app'), edge: named(HIDDEN_EDGE.name, 'he1', short, 36) }], bypassedTotal: 1 })
    expect(found[0]).toBe('Choke points in the modelled graph: API gateway [gw]')
    expect(flat(found)).toContain('Over declared flows only, Orders service [app] would be a choke point; hidden edge')
    const direct = chokeLines({ ...base, directFrom: [name('ext')] })
    expect(flat(direct)).toBe('A direct flow joins Internet client [ext] and Orders database [db]; no choke point can exist.')
    const directSome = chokeLines({ ...base, origins: 2, directFrom: [name('ext')], chokePoints: [name('gw')], chokeTotal: 1 })
    expect(flat(directSome)).toContain("the choke points below are for the other origins' routes together")
    const none = chokeLines(base)
    expect(flat(none)).toBe("No single choke point: the routes don't share an element. That does not mean well segmented.")
    const flowsOnly = chokeLines({ ...base, chokePoints: [name('gw')], chokeTotal: 1, overFlowsOnly: null })
    expect(flat(flowsOnly)).toContain('Over declared flows alone there is no route; it is reachable only through hidden-edge flows.')
    const all = [...found, ...direct, ...directSome, ...none, ...flowsOnly]
    expect(all.join(' ')).not.toMatch(/control/i)
    await golden('chokepoints.txt', fenced(all))
  })
})

describe('the fixed rules', () => {
  it('says each where an answer could be read past it', async () => {
    const lines = ruleLines({ ordered: true, noHiddenEdges: true, routeWithoutCrossing: true, externalsWithoutCrossing: 2, origins: true })
    expect(lines.join(' ')).toContain('Route order is not likelihood; counts are not a score.')
    expect(lines.join(' ')).toContain("not 'no lateral movement'")
    expect(lines.join(' ')).toContain("not 'no trust transition'")
    expect(ruleLines({ ordered: false, noHiddenEdges: false, routeWithoutCrossing: false, externalsWithoutCrossing: 0, origins: false })).toEqual([])
    await golden('rules.txt', fenced(lines))
  })
})

describe('a route', () => {
  it('shows the listed parallel edges of a hop, counts the rest, and names every boundary it crosses', async () => {
    const lines = routeLines(PARALLEL_ROUTE, ctx({ edges: ROUTE_EDGES, hiddenEdgeFlows: { he1: HIDDEN_EDGE, he2: HE2 } }))
    const text = flat(lines)
    for (const id of ['[f2]', '[f4]', '[he2]', 'EXIT DMZ [dmz]', 'ENTER Internal [internal]', '[orders-zone]']) expect(text).toContain(id)
    expect(text).toContain('and 1 more parallel')
    expect(text).toContain('sensitivity: not recorded')
    // Data of an unknown level is never read as a low level.
    expect(text).toContain('sensitivity: CONFIDENTIAL, level unknown')
    expect(text).toMatch(/kind not recorded\s+not known whether reviewed/)
    expect(text).toContain('CROWN JEWEL')
    await golden('route-parallel.txt', fenced(lines))
  })

  it('calls a hidden edge accepted only on a verified match, with its confidence, never impact', async () => {
    const yes = routeLines(INFERRED_ROUTE, ctx())
    expect(flat(yes)).toMatch(/credential-reuse\s+accepted/)
    expect(flat(yes)).toContain('confidence high')
    // A sub-technique is shown whole.
    expect(flat(yes)).toContain('techniques T1078 T1021.001')
    expect(flat(yes)).not.toMatch(/impact|severity/)
    const no = routeLines(INFERRED_ROUTE, ctx({ accepted: () => false }))
    expect(flat(no)).toMatch(/not known\s+whether reviewed/)
    await golden('route-inferred.txt', fenced([...yes, '', ...routeLines(FLOWS_ROUTE, ctx())]))
  })

})

describe('the short chain', () => {
  it('fits in 76 columns or is not offered', async () => {
    const two = shortChain({ ...INFERRED_ROUTE }, ctx({ elements: { ...ELEMENTS, db: { ...ELEMENTS.db!, name: 'DB' }, ext: { ...ELEMENTS.ext!, name: 'Web' } } }))
    expect(two).not.toBeNull()
    expect(widthOf(two!)).toBeLessThanOrEqual(CHAIN_MAX)
    expect(two).toContain('-(hidden edge)->')
    expect(two!.endsWith('JEWEL')).toBe(true)
    expect(shortChain(FLOWS_ROUTE, ctx())).toBeNull() // too wide with these names
    const long: Route = { ...FLOWS_ROUTE, hopCount: 4, hops: [...FLOWS_ROUTE.hops, FLOWS_ROUTE.hops[3]!] }
    expect(shortChain(long, ctx({ elements: Object.fromEntries(Object.entries(ELEMENTS).map(([k, v]) => [k, { ...v, name: k }])) }))).toBeNull()
    const shortNames = Object.fromEntries(Object.entries(ELEMENTS).map(([k, v]) => [k, { ...v, name: k.toUpperCase() }]))
    const three = shortChain(FLOWS_ROUTE, ctx({ elements: shortNames }))
    expect(three).toBe('  EXT [ext] -> GW [gw] -> APP [app] -> DB [db] JEWEL')
    await golden('chain.txt', fenced([two!, three!]))
  })
})

describe('reach', () => {
  it('lists the reached components by boundary, each numbered by its place in the result, and each crown jewel with its outcome', async () => {
    const lines = reachLines(reachAnswer(), short, 0)
    const text = flat(lines)
    expect(lines).toContain('  DMZ [dmz]')
    expect(lines).toContain('    0  API gateway [gw] (1 hop)')
    expect(lines).toContain('    2  Orders database [db] (2 hops, 3 over declared flows)')
    // Grouped by boundary, a component keeps its place in the result: the number a finding cites.
    const mixed = reachAnswer()
    mixed.elements.ext2 = { ...mixed.elements.gw!, id: 'ext2', name: 'Second gateway' }
    mixed.reached.items.push({ elementId: 'ext2', from: 'ext', hops: 3, hopsOverFlows: 3, basis: 'flows' })
    const grouped = reachLines(mixed, shortIdsOf(['gw', 'app', 'db', 'ext2']), 0)
    expect(grouped.slice(1, 4)).toEqual(['  DMZ [dmz]', '    0  API gateway [gw] (1 hop)', '    3  Second gateway [ext2] (3 hops)'])
    expect(text).toContain('Orders database [db] (2 hops, 3 over declared flows)')
    expect(text).toContain('Crown jewel Orders database [db]: Route found, 2 hops, 3 over declared flows.')
    await golden('reach.txt', fenced(lines))
  })

  it('caps the list and counts the rest, and says when a component is reachable only through hidden edges', async () => {
    const answer = reachAnswer()
    const many = Array.from({ length: 40 }, (_, i) => `c${String(i).padStart(2, '0')}`)
    for (const id of many) answer.elements[id] = { ...ELEMENTS.app!, id, name: `Worker ${id}`, boundaryId: 'internal', boundaryName: 'Internal' }
    answer.reached = {
      items: [
        { elementId: 'gw', from: 'ext', hops: 1, hopsOverFlows: 1, basis: 'flows' },
        { elementId: 'db', from: 'ext', hops: 2, hopsOverFlows: null, basis: 'inferred' },
        ...many.map((id) => ({ elementId: id, from: 'ext', hops: 3, hopsOverFlows: 3, basis: 'flows' as const })),
      ],
      total: 57,
    }
    answer.jewels = {
      items: [{ elementId: 'db', outcome: 'route', from: 'ext', hops: 2, hopsOverFlows: null, basis: 'inferred', shortest: INFERRED_ROUTE, targetIsOrigin: false }],
      total: 1,
      byOutcome: { route: 1, beyond_max_hops: 0, no_route: 0 },
    }
    const lines = reachLines(answer, shortIdsOf([...ids, ...many]), 0)
    const text = flat(lines)
    expect(text).toContain(`and ${57 - REACH_SHOWN} more`)
    expect(text).toContain('(2 hops, only through hidden-edge flows)')
    await golden('reach-capped.txt', fenced(lines))
  })

  it('words a jewel that is an origin, or out of reach', async () => {
    const answer = reachAnswer()
    answer.jewels = {
      items: [
        { elementId: 'db', outcome: 'no_route', from: null, hops: null, hopsOverFlows: null, basis: null, shortest: null, targetIsOrigin: false },
        { elementId: 'gw', outcome: 'route', from: 'gw', hops: 0, hopsOverFlows: 0, basis: 'flows', shortest: null, targetIsOrigin: true },
      ],
      total: 2,
      byOutcome: { route: 1, beyond_max_hops: 0, no_route: 1 },
    }
    answer.reached = { items: [], total: 0 }
    const lines = reachLines(answer, short, null)
    expect(flat(lines)).toContain('No route in the modelled flows at any depth, following data direction.')
    expect(flat(lines)).toContain('Hidden-edge candidates: not known; an inferred edge could add a route.')
    expect(flat(lines)).toContain('is itself an origin: directly exposed.')
    expect(lines[0]).toBe('Reached: none listed.')
    await golden('reach-jewels.txt', fenced(lines))
  })

  it('lists the crown jewels the answer lists, and counts them all when it lists only some', () => {
    const answer = reachAnswer()
    answer.jewels.total = 60
    answer.jewels.byOutcome = { route: 41, beyond_max_hops: 4, no_route: 15 }
    const text = flat(reachLines(answer, short, 0))
    expect(text).toContain('Crown jewel Orders database [db]: Route found, 2 hops, 3 over declared flows.')
    expect(text).toContain('Crown jewels: showing 1 of 60; in all, 41 with a route, 4 beyond the cap, 15 with no route.')
    expect(flat(reachLines(reachAnswer(), short, 0))).not.toContain('Crown jewels: showing')
  })
})

describe('a whole answer', () => {
  const c = (over: Partial<AnswerContext> = {}): AnswerContext => ({
    move: 1, parts: 1, openCandidates: 2, unpushed: false, accepted: (f) => accepted.has(f.id), ...over,
  })

  it('routes: the header, each target outcome, every route numbered, and the fixed rules', async () => {
    const answer = routesAnswer()
    answer.perTarget.push({ targetId: 'app', outcome: 'no_route', targetIsOrigin: false, shortestHops: null, reachableOverFlows: false, routes: [], bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false } })
    answer.applied.targets = { kind: 'nodes', ids: ['db', 'app'] }
    const lines = routesAnswerLines(answer, c({ parts: 2, unpushed: true }))
    const text = flat(lines)
    expect(lines[0]).toBe('Move 1 routes to 2 components | showing 2 of 2, shortest first | merged from 2')
    expect(text).toContain(DIRECTION_TEXT)
    expect(text).toContain('Route 0, 2 hops')
    expect(text).toContain('Route 1, 3 hops')
    expect(text).toContain('Target 0, Orders database [db]: Route found.')
    expect(text).toContain('Target 1, Orders service [app]: No route in the modelled flows at any depth, following data direction.')
    expect(text).toContain('2 hidden-edge candidates not reviewed: an inferred edge could add a route.')
    expect(text).toContain('Route order is not likelihood; counts are not a score.')
    await golden('answer-routes.txt', fenced(lines))
  })

  it('routes: every per-target outcome, a target that is an origin, and flows-only absence, each worded and numbered on its own', () => {
    const answer = routesAnswer()
    const base = answer.perTarget[0]!
    const empty = { routes: [], bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false } }
    answer.perTarget = [
      { ...base, reachableOverFlows: false },
      { ...base, ...empty, targetId: 'app', outcome: 'beyond_max_hops', shortestHops: 9 },
      { ...base, ...empty, targetId: 'gw', outcome: 'no_route', shortestHops: null, reachableOverFlows: false },
      { ...base, ...empty, targetId: 'ext', outcome: 'not_computed', shortestHops: null },
      { ...base, targetId: 'db', targetIsOrigin: true, shortestHops: 0, routes: [{ basis: 'flows', hopCount: 0, passesThroughStandIn: false, hops: [{ elementId: 'db', via: null, crossings: [] }] }] },
    ]
    const text = flat(routesAnswerLines(answer, c()))
    // Each target is numbered by its place in the result, whatever its outcome: the number a finding cites.
    expect(text).toContain('Target 0, Orders database [db]: Route found. reachable only through hidden-edge flows')
    expect(text).toContain('Target 1, Orders service [app]: Routes exist; the shortest is 9 hops, beyond the cap of 6.')
    expect(text).toContain('Target 2, API gateway [gw]: No route in the modelled flows at any depth, following data direction.')
    expect(text).toContain('Target 3, Internet client [ext]: Not checked: the time budget ran out')
    expect(text).toContain('Target 4, Orders database [db] is itself an origin: directly exposed.')
    // Routes keep their own numbers across the targets; the origin's 0-hop route is not listed, but keeps its number.
    expect(text).toContain('Route 0, 2 hops')
    expect(text).toContain('Route 1, 3 hops')
    expect(text).not.toContain('Route 2,')
  })

  it('routes: a capped count reads "or more", and a jewel-less model says so', () => {
    const answer = routesAnswer()
    answer.perTarget[0]!.bounds = { maxHops: 6, shown: 2, total: null, ceilingHit: true, cutBySize: false }
    expect(routesAnswerLines(answer, c())[0]).toBe('Move 1 routes to the crown jewels | showing 2 of 2000 or more, shortest first')
    const none = { ...routesAnswer(), perTarget: [], resolved: { origins: 1, targets: 0 } }
    none.gaps.noTargets = true
    expect(flat(routesAnswerLines(none, c()))).toContain('No crown jewels are marked.')
  })

  it('routes: a target the time budget never reached is not counted, and leaves the total open', () => {
    const notComputed = { targetId: 'app', outcome: 'not_computed' as const, targetIsOrigin: false, shortestHops: null, reachableOverFlows: false, routes: [], bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false } }
    const whole = routesAnswer()
    expect(routesAnswerLines(whole, c())[0]).toBe('Move 1 routes to the crown jewels | showing 2 of 2, shortest first')
    const mixed = routesAnswer()
    mixed.perTarget.push(notComputed)
    expect(routesAnswerLines(mixed, c())[0]).toBe('Move 1 routes to the crown jewels | showing 2 of 2 or more, shortest first')
    const alone = { ...routesAnswer(), perTarget: [notComputed] }
    expect(routesAnswerLines(alone, c())[0]).toBe('Move 1 routes to the crown jewels | showing 0 of 0 or more, shortest first')
    // A capped target alongside still adds the ceiling; the uncounted one adds nothing.
    const capped = routesAnswer()
    capped.perTarget[0]!.bounds = { maxHops: 6, shown: 2, total: null, ceilingHit: true, cutBySize: false }
    capped.perTarget.push(notComputed)
    expect(routesAnswerLines(capped, c())[0]).toBe('Move 1 routes to the crown jewels | showing 2 of 2000 or more, shortest first')
  })

  it('ids that still look alike get the same short ids whatever order the answer lists them in', () => {
    const [a, b] = ['payments-gateway-eu-1', 'payments-gateway-eu-2']
    const ref = (id: string) => ({ ...ELEMENTS.app!, id, name: `Gateway ${id.slice(-1)}` })
    const target = (id: string) => ({ targetId: id, outcome: 'not_computed' as const, targetIsOrigin: false, shortestHops: null, reachableOverFlows: false, routes: [], bounds: { maxHops: 6, shown: 0, total: 0, ceilingHit: false, cutBySize: false } })
    const shown = (order: string[]) => {
      const answer = routesAnswer()
      answer.elements = { ...Object.fromEntries(order.map((id) => [id, ref(id)])), ...answer.elements }
      answer.perTarget = [target(a), target(b)]
      return flat(routesAnswerLines(answer, c()))
    }
    const text = shown([a, b])
    expect(text).toContain('Target 0, Gateway 1 [payments-gate~1]')
    expect(text).toContain('Target 1, Gateway 2 [payments-gate~2]')
    expect(shown([b, a])).toBe(text)
  })

  it('routes: a size cut is said in the header and at the target, never as fewer routes', () => {
    const answer = routesAnswer()
    answer.cutBySize = true
    answer.perTarget[0]!.routes = [answer.perTarget[0]!.routes[0]!]
    answer.perTarget[0]!.bounds = { ...answer.perTarget[0]!.bounds, shown: 1, cutBySize: true }
    const lines = routesAnswerLines(answer, c())
    expect(lines[0]).toBe('Move 1 routes to the crown jewels | showing 1 of 2, shortest first')
    const text = flat(lines)
    expect(text).toContain('Some routes are not listed: not checked (cut by size); that is not fewer routes.')
    expect(text).toContain('Target 0, Orders database [db]: Route found. more of its routes: not checked (cut by size)')
  })

  it('says what the read could not model: several parents, elements it left out', () => {
    const answer = routesAnswer()
    answer.gaps.multiParent = { items: ['app'], total: 2 }
    answer.gaps.droppedElements = 1
    const text = flat(routesAnswerLines(answer, c()))
    expect(text).toContain('2 elements have several parent boundaries: the crossings to the other parents are not modelled.')
    expect(text).toContain("1 element was left out of the read: an id the graph queries can't read.")
  })

  it('reach and choke points', async () => {
    const reach = reachAnswerLines(reachAnswer(), c({ openCandidates: null }))
    expect(reach[0]).toBe('Move 1 reach from the external entities | showing 3 of 3, shortest first')
    // `entry` origins are the external entities and what they reach by one flow, more than the overview's entry points.
    const entry = reachAnswer()
    entry.applied.origins = { kind: 'entry' }
    expect(flat(reachAnswerLines(entry, c({ openCandidates: null })))).toContain('reach from the external entities and the entry points they reach |')
    const choke = chokeAnswerLines(chokePointsAnswer(), c({ move: 4 }))
    expect(choke).toContain('Target 0, Orders database [db]:')
    const two = chokePointsAnswer()
    two.perTarget.push({ ...structuredClone(two.perTarget[0]!), targetId: 'gw', outcome: 'no_route', chokePoints: { items: [], total: 0 } })
    expect(flat(chokeAnswerLines(two, c({ move: 4 })))).toMatch(/Target 1, API gateway \[gw\]: No route/)
    expect(flat(choke)).toContain('Over declared flows only, Orders service [app] would be a choke point; hidden edge Hidden edge: gateway credentials [he1] goes around it.')
    expect(flat(choke)).not.toMatch(/control/i)
    await golden('answer-reach.txt', fenced(reach))
    await golden('answer-chokepoints.txt', fenced(choke))
  })
})

describe('every graph golden line', () => {
  const files = () => readdirSync(GOLDENS).filter((f) => f.endsWith('.txt'))

  it('fits 80 columns, counting ambiguous width as two, and is ASCII outside the names it quotes', () => {
    expect(files().length).toBe(15)
    for (const file of files()) {
      readFileSync(path.join(GOLDENS, file), 'utf8').split('\n').forEach((line, i) => {
        expect(widthOf(line), `${file}:${i + 1}`).toBeLessThanOrEqual(COLUMNS)
        for (const ch of line) {
          if (ch > '~' || ch < ' ') expect(NAME_CHARS.has(ch), `${file}:${i + 1} ${ch.codePointAt(0)?.toString(16)}`).toBe(true)
        }
      })
    }
  })
})
