import { afterEach, describe, expect, it } from 'vitest'
import { clearResults, storeResult } from '../../refs.js'
import { FINGERPRINT, FLOWS_ROUTE, HIDDEN_EDGE, INFERRED_ROUTE, MODEL_ID, reachAnswer, routesAnswer } from '../../graph/__tests__/fixtures.js'
import type { RoutesResult } from '../../graph/contract.js'
import type { ElementFacts, ExposureCounts } from '../../render/dossier.js'
import { shortIdsOf } from '../../render/names.js'
import { heldRoute, joinRoute, numberedRoutes, routeBlockLines, type RouteFacts } from '../route.js'

const counts = (pending: number, confirmed = 0): ExposureCounts => ({ pending, confirmed, disposed: 0, stale: 0 })

const element = (id: string, name: string): ElementFacts => ({
  id, name, className: 'Web Server', crownJewel: id === 'db', exposures: counts(1), techniques: ['T1190'],
  coverage: { assigned: 0 } as ElementFacts['coverage'], monitoring: [],
})

const ELEMENT_FACTS: Record<string, ElementFacts> = {
  ext: element('ext', 'Internet client'),
  gw: element('gw', 'API gateway'),
  app: element('app', 'Orders service'),
  db: element('db', 'Orders database'),
}

const FLOW_FACTS: Record<string, ReturnType<RouteFacts['flow']>> = {
  f1: { id: 'f1', name: 'HTTPS requests', exposures: counts(2), topTechnique: 'T1557', encryption: 'TLS 1.3', authentication: 'mTLS', sensitivities: [] },
  f2: { id: 'f2', name: 'Order API', exposures: null, topTechnique: null, encryption: null, authentication: null, sensitivities: [] },
  f3: { id: 'f3', name: 'SQL', exposures: counts(0), topTechnique: null, encryption: 'TLS 1.2', authentication: 'password', sensitivities: ['PII'] },
}

const BOUNDARY_FACTS: Record<string, { exposures: ExposureCounts | null }> = {
  dmz: { exposures: counts(3, 1) },
  internal: { exposures: null },
}

/** Each flow's drawn ends in the model, the hidden edge's included. */
const ENDS: Record<string, { sourceId: string; targetId: string }> = {
  f1: { sourceId: 'ext', targetId: 'gw' },
  f2: { sourceId: 'gw', targetId: 'app' },
  f3: { sourceId: 'app', targetId: 'db' },
  he1: { sourceId: 'gw', targetId: 'db' },
}

function facts(over: Partial<RouteFacts> = {}): RouteFacts {
  return {
    element: (id) => ELEMENT_FACTS[id] ?? null,
    flow: (id) => FLOW_FACTS[id] ?? null,
    flowEnds: (id) => ENDS[id] ?? null,
    boundary: (id) => BOUNDARY_FACTS[id] ?? null,
    accepted: () => false,
    ...over,
  }
}

const held = (result: unknown, action = 'routes', tool: 'analysis_graph' | 'analysis_dossier' = 'analysis_graph') =>
  storeResult(MODEL_ID, { tool, action, move: '1', params: {}, result, fingerprint: FINGERPRINT, contract: 1, moduleVersion: '0.1.0' })

function linesOf(result: RoutesResult, index: number, f = facts()): string[] {
  const route = numberedRoutes(result)[index]!
  const joined = joinRoute(route, result, f)
  if (!joined.ok) throw new Error(`missing ${joined.missing.join(', ')}`)
  return routeBlockLines(joined.join, shortIdsOf(route.hops.map((h) => h.elementId)))
}

/** The lines as one text, so a wrapped line reads whole. */
const flat = (lines: string[]): string => lines.join(' ').replace(/\s+/g, ' ')

afterEach(() => clearResults())

describe('a held route', () => {
  it('numbers the routes across the targets, in order', () => {
    const result = routesAnswer()
    result.perTarget.push({ ...structuredClone(result.perTarget[0]!), targetId: 'app', routes: [structuredClone(FLOWS_ROUTE)] })
    const ref = held(result)
    const third = heldRoute(MODEL_ID, ref, 2)
    expect(third.ok && third.routes).toBe(3)
    expect(third.ok && third.route).toEqual(FLOWS_ROUTE)
    const first = heldRoute(MODEL_ID, ref, 0)
    expect(first.ok && first.route).toEqual(INFERRED_ROUTE)
  })

  it('refuses a ref of another tool or another action as the wrong kind', () => {
    expect(heldRoute(MODEL_ID, held(reachAnswer(), 'reach'), 0)).toEqual({ ok: false, error: 'result_ref_wrong_kind' })
    expect(heldRoute(MODEL_ID, held({ subject: {}, rows: [] }, 'hop', 'analysis_dossier'), 0)).toEqual({ ok: false, error: 'result_ref_wrong_kind' })
  })

  it('refuses an unknown ref, a ref of another model, and an index past the last route', () => {
    const ref = held(routesAnswer())
    expect(heldRoute(MODEL_ID, 'r-0000000000000000', 0)).toEqual({ ok: false, error: 'result_ref_unknown' })
    expect(heldRoute('model-2', ref, 0)).toEqual({ ok: false, error: 'result_ref_unknown' })
    expect(heldRoute(MODEL_ID, ref, 2)).toEqual({ ok: false, error: 'index_out_of_range', routes: 2 })
  })
})

describe('a route joined with its facts', () => {
  it('walks the elements in order, a hop before each after the first', () => {
    const joined = joinRoute(FLOWS_ROUTE, routesAnswer(), facts())
    expect(joined.ok).toBe(true)
    if (!joined.ok) return
    expect(joined.join.elements.map((e) => e.id)).toEqual(['ext', 'gw', 'app', 'db'])
    expect(joined.join.hops.map((h) => h.edges.map((e) => e.id))).toEqual([['f1'], ['f2'], ['f3']])
  })

  it('gives every crossing with that boundary\'s own exposure counts, "not checked" when unread', () => {
    const lines = linesOf(routesAnswer(), 1)
    expect(lines.some((l) => /ENTER DMZ/.test(l))).toBe(true)
    expect(lines.some((l) => /EXIT DMZ .*ENTER Internal/.test(l))).toBe(true)
    expect(flat(lines)).toMatch(/boundary exposures: DMZ \[dmz\] 3 pending, 1 confirmed; Internal \[internal\] not checked/)
    // A hop with no crossing has no boundary line.
    const last = lines.findIndex((l) => /-> flow SQL/.test(l))
    expect(lines.slice(last).some((l) => /boundary exposures/.test(l))).toBe(false)
  })

  it('shows a flow\'s encryption, auth and sensitivity, and "not recorded" for a missing value', () => {
    const lines = linesOf(routesAnswer(), 1)
    expect(lines.some((l) => /encryption: TLS 1\.3 {2}auth: mTLS/.test(l))).toBe(true)
    expect(lines.some((l) => /encryption: not recorded {2}auth: not recorded/.test(l))).toBe(true)
    expect(lines.some((l) => /sensitivity: PII/.test(l))).toBe(true)
    expect(lines.some((l) => /-> flow Order API .*exposures: not checked/.test(l))).toBe(true)
  })

  it('takes a hidden-edge flow\'s facts from the result\'s hiddenEdgeFlows, accepted only when a decision says so', () => {
    const lines = linesOf(routesAnswer(), 0)
    expect(flat(lines)).toMatch(/-> HIDDEN EDGE Hidden edge: gateway credentials \[he1\] credential-reuse not known whether reviewed/)
    expect(lines.some((l) => /confidence high {2}privilege read {2}techniques T1078/.test(l))).toBe(true)

    const seen: string[] = []
    const accepted = linesOf(routesAnswer(), 0, facts({ accepted: (f) => (seen.push(f.id), f.kind === HIDDEN_EDGE.kind) }))
    expect(seen).toEqual(['he1'])
    expect(flat(accepted)).toMatch(/\[he1\] credential-reuse accepted/)
  })

  it('shows a hidden-edge flow the result holds no facts for with every value not recorded', () => {
    const result = routesAnswer()
    result.hiddenEdgeFlows = {}
    const lines = linesOf(result, 0)
    expect(flat(lines)).toMatch(/-> HIDDEN EDGE Hidden edge: gateway credentials \[he1\] kind not recorded not known whether reviewed/)
    expect(flat(lines)).toMatch(/confidence not recorded privilege not recorded techniques none recorded/)
  })

  it('puts the listed parallel edges of a hop in its one edge block, and counts the ones not listed', () => {
    const result = routesAnswer()
    const route = result.perTarget[0]!.routes[1]!
    // Four parallel edges, three listed: the lowest flow, the hidden edge, then the next flow.
    route.hops[3]!.via = { basis: 'flow', edgeIds: ['f3', 'he1', 'f4'], edgeCount: 4 }
    result.edges.f4 = { id: 'f4', name: 'Replication', basis: 'flow', sourceId: 'app', targetId: 'db', sensitivities: [] }
    result.edges.he1 = { ...result.edges.he1!, sourceId: 'app', targetId: 'db' }
    // Parallel edges all run from the hop's start to its end: here f4 and he1 are drawn app to db as well.
    const parallel = facts({
      flow: (id) => (id === 'f4' ? { ...FLOW_FACTS.f3!, id: 'f4', name: 'Replication' } : FLOW_FACTS[id] ?? null),
      flowEnds: (id) => (id === 'f4' || id === 'he1' ? { sourceId: 'app', targetId: 'db' } : ENDS[id] ?? null),
    })
    const joined = joinRoute(route, result, parallel)
    expect(joined.ok && joined.join.hops[2]!.edges.map((e) => `${e.kind}:${e.id}`)).toEqual(['flow:f3', 'hidden:he1', 'flow:f4'])
    const lines = linesOf(result, 1, parallel)
    const block = lines.slice(lines.findIndex((l) => /-> flow SQL/.test(l)))
    expect(block.filter((l) => /->/.test(l))).toHaveLength(3)
    expect(block.join(' ')).toContain('and 1 more parallel')
    expect(block.findIndex((l) => /HIDDEN EDGE/.test(l))).toBeLessThan(block.findIndex((l) => /Orders database/.test(l)))
  })

  it('numbers each element by its place in the route', () => {
    const lines = linesOf(routesAnswer(), 1)
    expect(lines.filter((l) => /^ {2}\d {2}\S/.test(l)).map((l) => l.trim().split(/\s+/)[0])).toEqual(['0', '1', '2', '3'])
  })

  it('reports what the facts no longer hold, so nothing is shown for a changed model', () => {
    const f = facts({ flow: (id) => (id === 'f2' ? null : FLOW_FACTS[id] ?? null), element: (id) => (id === 'app' ? null : ELEMENT_FACTS[id] ?? null) })
    expect(joinRoute(FLOWS_ROUTE, routesAnswer(), f)).toEqual({ ok: false, missing: ['f2', 'app'], moved: [] })
    const noBoundary = facts({ boundary: () => null })
    expect(joinRoute(INFERRED_ROUTE, routesAnswer(), noBoundary)).toEqual({ ok: false, missing: ['dmz', 'internal'], moved: [] })
  })

  it('refuses a flow that no longer joins its hop: redrawn between other elements, or turned around', () => {
    const redrawn = facts({ flowEnds: (id) => (id === 'f2' ? { sourceId: 'gw', targetId: 'db' } : ENDS[id] ?? null) })
    expect(joinRoute(FLOWS_ROUTE, routesAnswer(), redrawn)).toEqual({ ok: false, missing: [], moved: ['f2'] })
    // Flows are followed in their drawn direction: a flow drawn the other way is no longer this route's hop.
    const turned = facts({ flowEnds: (id) => (id === 'f3' ? { sourceId: 'db', targetId: 'app' } : ENDS[id] ?? null) })
    expect(joinRoute(FLOWS_ROUTE, routesAnswer(), turned)).toEqual({ ok: false, missing: [], moved: ['f3'] })
  })

  it('refuses a route whose hidden-edge flow is gone from the model, or now joins other elements', () => {
    const gone = facts({ flowEnds: (id) => (id === 'he1' ? null : ENDS[id] ?? null) })
    expect(joinRoute(INFERRED_ROUTE, routesAnswer(), gone)).toEqual({ ok: false, missing: ['he1'], moved: [] })
    const elsewhere = facts({ flowEnds: (id) => (id === 'he1' ? { sourceId: 'app', targetId: 'db' } : ENDS[id] ?? null) })
    expect(joinRoute(INFERRED_ROUTE, routesAnswer(), elsewhere)).toEqual({ ok: false, missing: [], moved: ['he1'] })
  })
})
