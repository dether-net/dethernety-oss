import { describe, it, expect } from 'vitest'
import {
  annotateRoute,
  modeBRoutes,
  chokePoints,
  modeAReachability,
  blastRadius,
  crownJewelRouteElements,
  externalEntryIds,
  crownJewelIds,
  routeFlowIds,
  DEFAULT_MAX_HOPS,
  jewelInferredText,
} from '../lib/reachability.js'

// --- fixtures -------------------------------------------------------------
// Topology (directed flows):
//   Ext ─▶ Web ─▶ API ─▶ DB(jewel)        Ext ─▶ Web2 ─▶ API
//   API ─▶ Cyc ─▶ API  (cycle)            DB ─▶ Leaf  (directed; no reverse)
//   Vault(jewel): no inbound flow ⇒ unreachable.
// Boundaries: DMZ (Ext, Web, Web2) and App (API, DB, Vault, Cyc, Leaf) are
// siblings, so Web→API crosses EXIT DMZ + ENTER App.
const MG = {
  boundaries: [
    { id: 'dmz', name: 'DMZ', parentBoundaryId: null, positionX: 0, positionY: 0, width: 400, height: 300 },
    { id: 'app', name: 'App', parentBoundaryId: null, positionX: 450, positionY: 0, width: 400, height: 300 },
  ],
  components: [
    { id: 'ext', name: 'Ext', type: 'external_entity', boundaryId: 'dmz', crownJewel: false },
    { id: 'web', name: 'Web', type: 'process', boundaryId: 'dmz', crownJewel: false },
    { id: 'web2', name: 'Web2', type: 'process', boundaryId: 'dmz', crownJewel: false },
    { id: 'api', name: 'API', type: 'process', boundaryId: 'app', crownJewel: false },
    { id: 'db', name: 'DB', type: 'store', boundaryId: 'app', crownJewel: true },
    { id: 'vault', name: 'Vault', type: 'store', boundaryId: 'app', crownJewel: true }, // unreachable jewel
    { id: 'cyc', name: 'Cyc', type: 'process', boundaryId: 'app', crownJewel: false },
    { id: 'leaf', name: 'Leaf', type: 'process', boundaryId: 'app', crownJewel: false },
  ],
  flows: [
    { id: 'f1', name: 'ext-web', sourceId: 'ext', targetId: 'web', sensitivities: [], dataItemCount: 0 },
    { id: 'f2', name: 'web-api', sourceId: 'web', targetId: 'api', sensitivities: ['INTERNAL'], dataItemCount: 1 },
    { id: 'f2b', name: 'ext-web2', sourceId: 'ext', targetId: 'web2', sensitivities: [], dataItemCount: 0 },
    { id: 'f2c', name: 'web2-api', sourceId: 'web2', targetId: 'api', sensitivities: [], dataItemCount: 0 },
    { id: 'f3', name: 'api-db', sourceId: 'api', targetId: 'db', sensitivities: ['RESTRICTED'], dataItemCount: 1 },
    { id: 'f4', name: 'api-cyc', sourceId: 'api', targetId: 'cyc', sensitivities: [], dataItemCount: 0 },
    { id: 'f5', name: 'cyc-api', sourceId: 'cyc', targetId: 'api', sensitivities: [], dataItemCount: 0 },
    { id: 'f6', name: 'db-leaf', sourceId: 'db', targetId: 'leaf', sensitivities: [], dataItemCount: 0 },
    { id: 'fdangle', name: 'dangling', sourceId: 'web', targetId: null, sensitivities: [], dataItemCount: 0 },
  ],
  dataNodes: [
    { id: 'pan', name: 'PAN', sensitivity: 'RESTRICTED', handledBy: ['db'] },
  ],
}

const LEDGER = [
  // API: a live high + a STALE risk-accepted (fuels the Residual Risk cross-ref + worstOnRoute).
  {
    id: 'api',
    name: 'API',
    type: 'Component',
    findings: [
      { id: 'ax1', name: 'RCE', score: 8, dispositionKind: null },
      { id: 'ax2', name: 'SQLi', score: 9, dispositionKind: 'RISK_ACCEPTED', dispositionStale: true },
    ],
    supportingControls: [],
  },
  // DB jewel: live critical.
  { id: 'db', name: 'DB', type: 'Component', findings: [{ id: 'dx1', name: 'exfil', score: 9.5, dispositionKind: null }], supportingControls: [] },
  // on-flow finding (web→api).
  { id: 'f2', name: 'web-api', type: 'DataFlow', findings: [{ id: 'fx1', name: 'mitm', score: 5, dispositionKind: null }], supportingControls: [] },
  // Web: control only, no findings.
  { id: 'web', name: 'Web', type: 'Component', findings: [], supportingControls: [{ id: 'c1', name: 'WAF' }] },
]

// --- the engine underneath: routes, outcomes, parallel flows, the budget ---
const plain = (ids, edges) => ({
  boundaries: [],
  components: ids.map((id) => ({ id, name: id.toUpperCase(), type: 'process', boundaryId: null, crownJewel: false })),
  flows: edges.map(([id, sourceId, targetId]) => ({ id, name: id, sourceId, targetId, sensitivities: [], dataItemCount: 0 })),
  dataNodes: [],
})

describe('modeBRoutes — routes from the engine', () => {
  it('lists every simple route; the cycle never loops', () => {
    const r = modeBRoutes(MG, LEDGER, 'ext', 'db')
    expect(r.outcome).toBe('route')
    expect(r.total).toBe(2) // ext-web-api-db and ext-web2-api-db
    expect(r.routes.every((rt) => new Set(rt.nodes.map((n) => n.id)).size === rt.nodes.length)).toBe(true)
    expect(r.capped).toBe(false)
    expect(DEFAULT_MAX_HOPS).toBe(6)
  })

  it('a route longer than the cap is beyond_max_hops with its length, never "no route"', () => {
    const r = modeBRoutes(MG, LEDGER, 'ext', 'db', { maxHops: 2 })
    expect(r.outcome).toBe('beyond_max_hops')
    expect(r.shortestHops).toBe(3)
    expect(r.maxHops).toBe(2)
    expect(r.routes).toEqual([])
    expect(modeBRoutes(MG, LEDGER, 'ext', 'db', { maxHops: 3 }).total).toBe(2)
  })

  it('lists the k shortest, whatever the adjacency order (s→a→b→t and s→t, k = 1)', () => {
    const mg = plain(['s', 'a', 'b', 't'], [['f1', 's', 'a'], ['f2', 'a', 'b'], ['f3', 'b', 't'], ['f4', 's', 't']])
    const r = modeBRoutes(mg, [], 's', 't', { maxRoutes: 1 })
    expect(r.routes.map((x) => x.nodes.map((n) => n.id))).toEqual([['s', 't']])
    expect(r.displayed).toBe(1)
    expect(r.total).toBe(2)
    expect(r.capped).toBe(true) // "showing 1 of 2"
  })

  it('parallel flows are one hop: they never multiply routes, and the hop lists them "a, b, c (+M more)"', () => {
    const mg = plain(['s', 'm', 't'], [['p1', 's', 'm'], ['p2', 's', 'm'], ['p3', 's', 'm'], ['p4', 's', 'm'], ['q', 'm', 't']])
    const r = modeBRoutes(mg, [], 's', 't')
    expect(r.total).toBe(1)
    const hop = r.routes[0].hops[0]
    expect(hop.edges.map((e) => e.flowId)).toEqual(['p1', 'p2', 'p3'])
    expect(hop.edgeCount).toBe(4)
    expect(hop.moreEdges).toBe(1)
    expect(hop.edgeIds).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(hop.edgesLabel).toBe('p1, p2, p3 (+1 more)')
  })

  it('orders routes by hops, then component ids: names never decide, so equal names stay deterministic', () => {
    const mg = plain(['s', 'b', 'a', 't'], [['f1', 's', 'b'], ['f2', 'b', 't'], ['f3', 's', 'a'], ['f4', 'a', 't']])
    for (const c of mg.components) c.name = 'Same'
    const r = modeBRoutes(mg, [], 's', 't')
    expect(r.routes.map((x) => x.nodes.map((n) => n.id).join('>'))).toEqual(['s>a>t', 's>b>t'])
  })

  it('a budget that runs out is not_computed, never "no route"', () => {
    const r = modeBRoutes(MG, LEDGER, 'ext', 'db', { maxSteps: 3 })
    expect(r.outcome).toBe('not_computed')
    expect(r.total).toBeNull()
    expect(r.routes).toEqual([])
  })

  it('an unreachable target on a dense graph is no_route, from the distance, with no enumeration', () => {
    const N = 8
    const ids = Array.from({ length: N }, (_, i) => 'n' + i)
    const edges = []
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) edges.push([`e${i}_${j}`, 'n' + i, 'n' + j])
    // The distance check fits in a few hundred steps; listing the simple walks of this graph would not.
    const r = modeBRoutes(plain([...ids, 't'], edges), [], 'n0', 't', { maxSteps: 500 })
    expect(r.outcome).toBe('no_route')
    expect(r.total).toBe(0)
  })

  it('the same node twice, or an unknown one, lists nothing and claims nothing', () => {
    expect(modeBRoutes(MG, LEDGER, 'ext', 'ext')).toMatchObject({ sameNode: true, outcome: null, routes: [] })
    expect(modeBRoutes(MG, LEDGER, '', 'db')).toMatchObject({ outcome: null, routes: [] })
    expect(modeBRoutes(MG, LEDGER, 'ghost', 'db').outcome).toBeNull()
  })

  it('a flow without exactly one component at each end is no hop (the dangling flow)', () => {
    const r = modeBRoutes(MG, LEDGER, 'web', 'api')
    expect(r.routes[0].hops[0].edgeIds).toEqual(['f2'])
  })

  it('says when a route passes through a stand-in for another model', () => {
    const mg = plain(['s', 'x', 't'], [['f1', 's', 'x'], ['f2', 'x', 't']])
    mg.components[1].representedModelId = 'other-model'
    const r = modeBRoutes(mg, [], 's', 't')
    expect(r.routes[0].passesThroughStandIn).toBe(true)
    expect(r.routes[0].nodes.map((n) => n.standIn)).toEqual([false, true, false])
    // a stand-in at an end is the origin or the target, not passed through; the node still says what it is
    const end = plain(['s', 'x', 't'], [['f1', 's', 'x'], ['f2', 'x', 't']])
    end.components[2].representedModelId = 'other-model'
    const e = modeBRoutes(end, [], 's', 't')
    expect(e.routes[0].passesThroughStandIn).toBe(false)
    expect(e.routes[0].nodes.map((n) => n.standIn)).toEqual([false, false, true])
  })
})

// --- route annotation (subway strip) --------------------------------------
describe('annotateRoute', () => {
  it('annotates per-node posture + per-hop sensitivity, crossings and threats', () => {
    const a = annotateRoute(MG, LEDGER, ['ext', 'web', 'api', 'db'])
    expect(a.nodes.map((n) => n.id)).toEqual(['ext', 'web', 'api', 'db'])
    expect(a.hopCount).toBe(3)

    // crossings only on Web→API (EXIT DMZ + ENTER App); intra-boundary hops none.
    expect(a.hops[0].crossings).toEqual([]) // ext→web (both DMZ)
    expect(a.hops[1].crossings.map((c) => `${c.direction}:${c.boundaryId}`).sort()).toEqual(['ENTER:app', 'EXIT:dmz'])
    expect(a.hops[2].crossings).toEqual([]) // api→db (both App)
    expect(a.crossingCount).toBe(2)

    // each hop carries its DataFlow id + name (the strip renders them as a
    // drillable edge label → the flow's own Component Profile).
    expect(a.hops.map((h) => h.flowId)).toEqual(['f1', 'f2', 'f3'])
    expect(a.hops[1]).toHaveProperty('flowName')

    // carried sensitivity on api→db.
    expect(a.hops[2].maxSensitivity).toBe('RESTRICTED')

    // on-node + on-flow live threats.
    expect(a.nodes.find((n) => n.id === 'api').worstBand).toBe('high')
    expect(a.nodes.find((n) => n.id === 'db').worstBand).toBe('critical')
    expect(a.nodes.find((n) => n.id === 'db').crownJewel).toBe(true)
    expect(a.nodes.find((n) => n.id === 'db').dataHandled.map((d) => d.name)).toEqual(['PAN'])
    expect(a.hops[1].worstBand).toBe('medium') // f2 mitm
  })
})

// --- mode B ---------------------------------------------------------------
describe('modeBRoutes', () => {
  it('returns annotated routes shortest-first with honest totals', () => {
    const r = modeBRoutes(MG, LEDGER, 'ext', 'db')
    expect(r.routes).toHaveLength(2)
    expect(r.total).toBe(2)
    expect(r.capped).toBe(false)
    expect(r.routes[0].hopCount).toBeLessThanOrEqual(r.routes[1].hopCount)
  })

  it('directed: no route leaf→db (f6 is db→leaf)', () => {
    const r = modeBRoutes(MG, LEDGER, 'leaf', 'db')
    expect(r.outcome).toBe('no_route')
    expect(r.routes).toHaveLength(0)
  })
})

describe('chokePoints — s→t dominators (every route must pass through)', () => {
  it('finds the sole dominator on a fan-in (api on every ext→db route)', () => {
    const c = chokePoints(MG, LEDGER, 'ext', 'db')
    expect(c.hasOrigin).toBe(true)
    expect(c.hasTarget).toBe(true)
    expect(c.reachable).toBe(true)
    expect(c.hasDirectFlow).toBe(false)
    expect(c.chokePoints.map((p) => p.id)).toEqual(['api'])
    const api = c.chokePoints[0]
    expect(api.worstBand).toBe('high') // RCE 8 live; SQLi 9 is RISK_ACCEPTED → muted
    expect(api.liveCount).toBe(1)
    expect(api.hasControl).toBe(false)
    expect(api.crownJewel).toBe(false)
    expect(api.crossingCount).toBe(2) // EXIT DMZ + ENTER App
    expect(api.crossings.map((x) => x.direction)).toEqual(['EXIT', 'ENTER'])
    expect(api.dataHandled).toEqual([]) // PAN is handled by db, not api
  })

  it('excludes nodes on only SOME routes (web, web2) and cycle detours (cyc)', () => {
    const ids = chokePoints(MG, LEDGER, 'ext', 'db').chokePoints.map((p) => p.id)
    expect(ids).not.toContain('web') // only on the ext→web→api→db route
    expect(ids).not.toContain('web2') // only on the ext→web2→api→db route
    expect(ids).not.toContain('cyc') // in R via the cycle, but removing it leaves a route
  })

  it('orders the dominator chain origin→…→target (api before db for ext→leaf)', () => {
    const c = chokePoints(MG, LEDGER, 'ext', 'leaf')
    expect(c.reachable).toBe(true)
    expect(c.chokePoints.map((p) => p.id)).toEqual(['api', 'db'])
    const db = c.chokePoints.find((p) => p.id === 'db')
    expect(db.crownJewel).toBe(true)
  })

  it('diamond-within-chain: chain nodes are chokes, branch nodes are not', () => {
    // s → a → {b, c} → d → t : every route passes a then d; b and c are each on
    // only one branch. Hardens membership (b/c excluded) + ordering (a before d).
    const DIAMOND = {
      boundaries: [],
      components: ['s', 'a', 'b', 'c', 'd', 't'].map((id) => ({ id, name: id.toUpperCase(), type: 'process', crownJewel: false })),
      flows: [
        ['fa', 's', 'a'], ['fb', 'a', 'b'], ['fc', 'a', 'c'],
        ['fd', 'b', 'd'], ['fe', 'c', 'd'], ['ff', 'd', 't'],
      ].map(([id, sourceId, targetId]) => ({ id, name: id, sourceId, targetId, sensitivities: [] })),
      dataNodes: [],
    }
    const c = chokePoints(DIAMOND, [], 's', 't')
    expect(c.chokePoints.map((p) => p.id)).toEqual(['a', 'd'])
  })

  it('no choke point when ≥2 internally vertex-disjoint routes exist (ext→api via web/web2)', () => {
    const c = chokePoints(MG, LEDGER, 'ext', 'api')
    expect(c.reachable).toBe(true)
    expect(c.hasDirectFlow).toBe(false)
    expect(c.chokePoints).toEqual([])
  })

  it('no choke point but flags a direct flow (ext→web)', () => {
    const c = chokePoints(MG, LEDGER, 'ext', 'web')
    expect(c.reachable).toBe(true)
    expect(c.hasDirectFlow).toBe(true)
    expect(c.chokePoints).toEqual([])
  })

  it('unreachable target → reachable false, no choke points, no direct flow (leaf→db)', () => {
    const c = chokePoints(MG, LEDGER, 'leaf', 'db')
    expect(c.reachable).toBe(false)
    expect(c.hasDirectFlow).toBe(false)
    expect(c.chokePoints).toEqual([])
  })

  it('same node → sameNode flag, trivially reachable, no intermediaries', () => {
    const c = chokePoints(MG, LEDGER, 'api', 'api')
    expect(c.sameNode).toBe(true)
    expect(c.reachable).toBe(true)
    expect(c.chokePoints).toEqual([])
  })

  it('invalid origin id → hasOrigin false, empty', () => {
    const c = chokePoints(MG, LEDGER, 'nope', 'db')
    expect(c.hasOrigin).toBe(false)
    expect(c.reachable).toBe(false)
    expect(c.chokePoints).toEqual([])
  })

  it('invariant: a direct flow and choke points never coexist', () => {
    for (const [s, t] of [
      ['ext', 'db'],
      ['ext', 'leaf'],
      ['ext', 'api'],
      ['ext', 'web'],
      ['web', 'db'],
    ]) {
      const c = chokePoints(MG, LEDGER, s, t)
      expect(c.hasDirectFlow && c.chokePoints.length > 0).toBe(false)
    }
  })
})

// --- mode A (crown-jewel reachability) ------------------------------------
describe('modeAReachability — external entry origin', () => {
  const a = modeAReachability(MG, LEDGER, { kind: 'external' })

  it('labels the origin structurally (never "untrusted")', () => {
    expect(a.originKind).toBe('external')
    expect(a.originLabel).toBe('from external entry')
    expect(a.originIds).toEqual(['ext'])
  })

  it('counts reachable jewels; unreachable = "no modeled flow route"', () => {
    expect(a.jewelCount).toBe(2)
    expect(a.reachableCount).toBe(1)
    expect(a.unreachableCount).toBe(1)
    const db = a.jewels.find((j) => j.jewelId === 'db')
    const vault = a.jewels.find((j) => j.jewelId === 'vault')
    expect(db.reachable).toBe(true)
    expect(db.minHops).toBe(3)
    expect(db.crossingCount).toBe(2)
    expect(vault.reachable).toBe(false)
    expect(vault.minHops).toBeNull()
  })

  it('surfaces the worst live threat + risk-accepted on the route', () => {
    const db = a.jewels.find((j) => j.jewelId === 'db')
    expect(db.worstOnRoute.band).toBe('critical') // DB exfil
    expect(db.riskAccepted).toBe(1) // API SQLi accepted
    expect(db.staleRiskAccepted).toBe(1)
  })

  it('reachable jewels sort before unreachable', () => {
    expect(a.jewels[0].reachable).toBe(true)
    expect(a.jewels[a.jewels.length - 1].reachable).toBe(false)
  })
})

describe('modeAReachability — assumed-breach node origin (onward pivot)', () => {
  it('re-anchors the origin to a chosen node', () => {
    const a = modeAReachability(MG, LEDGER, { kind: 'node', id: 'api' })
    expect(a.originKind).toBe('node')
    expect(a.originLabel).toBe('assuming API is breached')
    const db = a.jewels.find((j) => j.jewelId === 'db')
    expect(db.reachable).toBe(true)
    expect(db.minHops).toBe(1) // api→db directly
    expect(a.jewels.find((j) => j.jewelId === 'vault').reachable).toBe(false)
  })

  it('falls back gracefully when the chosen node is unknown', () => {
    const a = modeAReachability(MG, LEDGER, { kind: 'node', id: 'ghost' })
    expect(a.originLabel).toContain('assuming the selected node')
    expect(a.hasOrigin).toBe(false)
    expect(a.reachableCount).toBe(0)
  })
})

describe('modeAReachability — a budget that runs out', () => {
  it('is not computed: no counts, every jewel not_computed, never "no route"', () => {
    const a = modeAReachability(MG, LEDGER, { kind: 'external' }, { maxSteps: 3 })
    expect(a.computed).toBe(false)
    expect(a.reachableCount).toBeNull()
    expect(a.unreachableCount).toBeNull()
    expect(a.jewels.map((j) => [j.jewelId, j.outcome])).toEqual([['db', 'not_computed'], ['vault', 'not_computed']])
    expect(a.routeElementToJewels.size).toBe(0)
  })

  it('is computed with the default budget', () => {
    const a = modeAReachability(MG, LEDGER)
    expect(a.computed).toBe(true)
    expect(a.jewels.map((j) => j.outcome)).toEqual(['route', 'no_route'])
  })
})

// --- the Residual Risk cross-ref join + Posture Summary helpers ------------------------------
describe('crownJewelRouteElements (Residual Risk join)', () => {
  it('maps every on-route element to the jewel(s) it leads to — excludes unreachable', () => {
    const a = modeAReachability(MG, LEDGER, { kind: 'external' })
    const map = crownJewelRouteElements(a)
    // API sits on the route to DB.
    expect(map.has('api')).toBe(true)
    expect([...map.get('api')]).toEqual(['db'])
    // the api→db flow is on-route too.
    expect(map.has('f3')).toBe(true)
    // Leaf is reachable but NOT on a route to a jewel (dead-ends past DB).
    expect(map.has('leaf')).toBe(false)
    // Vault is unreachable ⇒ none of its elements appear.
    expect(map.has('vault')).toBe(false)
  })
})

describe('entry/jewel id helpers (Posture Summary tile + minimap styling)', () => {
  it('externalEntryIds / crownJewelIds read the structural flags', () => {
    expect(externalEntryIds(MG)).toEqual(['ext'])
    expect(crownJewelIds(MG).sort()).toEqual(['db', 'vault'])
  })
})

// --- honest empty states --------------------------------------------------
describe('honest empty states', () => {
  it('no crown jewels ⇒ hasCrownJewels false, zero reachable (not a flattering green)', () => {
    const mg = { ...MG, components: MG.components.map((c) => ({ ...c, crownJewel: false })) }
    const a = modeAReachability(mg, LEDGER, { kind: 'external' })
    expect(a.hasCrownJewels).toBe(false)
    expect(a.jewelCount).toBe(0)
    expect(a.reachableCount).toBe(0)
  })

  it('no external entities ⇒ hasOrigin false (mode A unavailable, not silently empty)', () => {
    const mg = { ...MG, components: MG.components.map((c) => (c.type === 'external_entity' ? { ...c, type: 'process' } : c)) }
    const a = modeAReachability(mg, LEDGER, { kind: 'external' })
    expect(a.hasOrigin).toBe(false)
    expect(a.reachableCount).toBe(0)
  })
})

describe('blastRadius — forward flow-reachable set from a node', () => {
  it('full closure from ext reaches the whole forward cone with correct min-hops', () => {
    const b = blastRadius(MG, LEDGER, 'ext', { scope: 'full' })
    expect(b.hasOrigin).toBe(true)
    expect(b.scope).toBe('full')
    expect(b.componentTotal).toBe(8)
    // ext ▶ web,web2 ▶ api ▶ db,cyc ▶ leaf  (cycle cyc→api dedups; vault unreachable)
    expect(b.nodes.map((n) => n.id).sort()).toEqual(['api', 'cyc', 'db', 'leaf', 'web', 'web2'])
    expect(b.reachableCount).toBe(6)
    const hops = Object.fromEntries(b.nodes.map((n) => [n.id, n.minHops]))
    expect(hops).toMatchObject({ web: 1, web2: 1, api: 2, db: 3, cyc: 3, leaf: 4 })
  })

  it('flags crown jewels caught in the radius and aggregates the worst LIVE band', () => {
    const b = blastRadius(MG, LEDGER, 'ext', { scope: 'full' })
    expect(b.jewelsInRadius).toEqual(['DB'])
    expect(b.jewelCountInRadius).toBe(1)
    expect(b.nodes.find((n) => n.id === 'db')).toMatchObject({ crownJewel: true, worstBand: 'critical' })
    // worst across the blast: DB exfil 9.5 (critical); API RCE 8 live (high); the
    // in-cone flow f2/mitm (medium, live) also counts — SQLi is risk-accepted (muted).
    // band = critical; liveCount = API(1) + DB(1) + f2(1) = 3.
    expect(b.worstInRadius).toEqual({ band: 'critical', liveCount: 3 })
  })

  it('carries per-node NET origin→node boundary crossings (EXIT/ENTER chips) + handled data', () => {
    const b = blastRadius(MG, LEDGER, 'ext', { scope: 'full' })
    // net ext(DMZ)→api(App): EXIT DMZ + ENTER App = 2 (not the per-hop path sum).
    const api = b.nodes.find((n) => n.id === 'api')
    expect(api.crossingCount).toBe(2)
    expect(api.crossings.map((c) => `${c.direction}:${c.boundaryName}`)).toEqual(['EXIT:DMZ', 'ENTER:App'])
    // web sits in the SAME boundary as ext ⇒ no crossing to reach it.
    expect(b.nodes.find((n) => n.id === 'web').crossings).toEqual([])
    expect(b.nodes.find((n) => n.id === 'db').dataHandled.map((d) => d.name)).toEqual(['PAN'])
  })

  it('summarises the distinct trust boundaries the blast crosses into', () => {
    const b = blastRadius(MG, LEDGER, 'ext', { scope: 'full' })
    // reachable App-tier nodes are reached by EXIT DMZ + ENTER App ⇒ {App, DMZ}.
    expect(b.boundariesCrossed.map((x) => x.boundaryName)).toEqual(['App', 'DMZ'])
  })

  it('annotates each node with the FIRST hop out of the breach + its data in motion', () => {
    // From web: api is 1 hop via f2 (web-api, carries INTERNAL); db is 2 hops but
    // its FIRST hop is still f2 (web→api), so the carried sensitivity is INTERNAL.
    const b = blastRadius(MG, LEDGER, 'web', { scope: 'full' })
    const api = b.nodes.find((n) => n.id === 'api')
    expect(api.firstFlow).toMatchObject({ flowId: 'f2', flowName: 'web-api', maxSensitivity: 'INTERNAL' })
    const db = b.nodes.find((n) => n.id === 'db')
    expect(db.minHops).toBe(2)
    expect(db.firstFlow.flowId).toBe('f2') // the FIRST hop, not the inbound api→db (f3)
    // From ext, the first hop to web is f1 (ext-web), which carries nothing classified.
    const web = blastRadius(MG, LEDGER, 'ext', { scope: 'direct' }).nodes.find((n) => n.id === 'web')
    expect(web.firstFlow).toMatchObject({ flowId: 'f1', maxSensitivity: null, unclassifiedInMotion: false })
  })

  it('a radius contained within the origin’s boundary crosses nothing (containment signal)', () => {
    // From API: db, cyc, leaf are all in App with API ⇒ no boundary crossed.
    const b = blastRadius(MG, LEDGER, 'api', { scope: 'full' })
    expect(b.reachableCount).toBeGreaterThan(0)
    expect(b.boundariesCrossed).toEqual([])
    expect(b.nodes.every((n) => n.crossingCount === 0)).toBe(true)
  })

  it('net crossings are correct for NESTED boundaries (descendant = ENTER-only, ancestor = EXIT-only)', () => {
    // Outer ⊃ Inner; `out` sits in Outer, `in` sits in Inner; flows both ways.
    const nested = {
      boundaries: [
        { id: 'outer', name: 'Outer', parentBoundaryId: null },
        { id: 'inner', name: 'Inner', parentBoundaryId: 'outer' },
      ],
      components: [
        { id: 'out', name: 'Out', type: 'process', boundaryId: 'outer', crownJewel: false },
        { id: 'in', name: 'In', type: 'process', boundaryId: 'inner', crownJewel: false },
      ],
      flows: [
        { id: 'fd', name: 'down', sourceId: 'out', targetId: 'in', sensitivities: [], dataItemCount: 0 },
        { id: 'fu', name: 'up', sourceId: 'in', targetId: 'out', sensitivities: [], dataItemCount: 0 },
      ],
      dataNodes: [],
    }
    // origin Outer → node Inner (descendant): ENTER Inner only, no spurious EXIT Outer.
    const down = blastRadius(nested, [], 'out', { scope: 'direct' })
    expect(down.nodes.find((n) => n.id === 'in').crossings.map((c) => `${c.direction}:${c.boundaryName}`)).toEqual(['ENTER:Inner'])
    // origin Inner → node Outer (ancestor): EXIT Inner only, no spurious ENTER Outer.
    const up = blastRadius(nested, [], 'in', { scope: 'direct' })
    expect(up.nodes.find((n) => n.id === 'out').crossings.map((c) => `${c.direction}:${c.boundaryName}`)).toEqual(['EXIT:Inner'])
  })

  it('direct (1-hop) scope collapses to immediate downstream neighbours', () => {
    const b = blastRadius(MG, LEDGER, 'ext', { scope: 'direct' })
    expect(b.scope).toBe('direct')
    expect(b.nodes.map((n) => n.id).sort()).toEqual(['web', 'web2'])
    expect(b.nodes.every((n) => n.minHops === 1)).toBe(true)
    expect(b.jewelCountInRadius).toBe(0)
  })

  it('defaults to full scope', () => {
    expect(blastRadius(MG, LEDGER, 'ext').scope).toBe('full')
    expect(blastRadius(MG, LEDGER, 'ext').reachableCount).toBe(6)
  })

  it('is forward-only: from DB the radius is just its downstream Leaf (no reverse leakage)', () => {
    // DB has many things that can REACH it (ext, web, api…) but only Leaf downstream.
    const b = blastRadius(MG, LEDGER, 'db', { scope: 'full' })
    expect(b.nodes.map((n) => n.id)).toEqual(['leaf'])
    expect(b.reachableCount).toBe(1)
  })

  it('a sink node reaches nothing — honest empty (not a throw, not "safe")', () => {
    const b = blastRadius(MG, LEDGER, 'leaf', { scope: 'full' })
    expect(b.hasOrigin).toBe(true)
    expect(b.reachableCount).toBe(0)
    expect(b.nodes).toEqual([])
    expect(b.radiusNodeIds).toEqual(['leaf']) // origin still paints
  })

  it('an unknown origin id ⇒ hasOrigin false (no throw)', () => {
    const b = blastRadius(MG, LEDGER, 'nope')
    expect(b.hasOrigin).toBe(false)
    expect(b.reachableCount).toBe(0)
  })

  it('exposes the minimap paint sets (cone nodes + internal edges) per scope', () => {
    const full = blastRadius(MG, LEDGER, 'ext', { scope: 'full' })
    expect(full.radiusNodeIds.sort()).toEqual(['api', 'cyc', 'db', 'ext', 'leaf', 'web', 'web2'])
    // every flow whose BOTH endpoints sit in the cone (dangling fdangle excluded)
    expect(full.radiusEdgeIds.sort()).toEqual(['f1', 'f2', 'f2b', 'f2c', 'f3', 'f4', 'f5', 'f6'])
    const direct = blastRadius(MG, LEDGER, 'ext', { scope: 'direct' })
    expect(direct.radiusNodeIds.sort()).toEqual(['ext', 'web', 'web2'])
    expect(direct.radiusEdgeIds.sort()).toEqual(['f1', 'f2b']) // origin's outgoing only
  })
})

describe('inferred edges — a hidden-edge flow is a route, and is labelled', () => {
  // Leaf ─▶ Vault over a hidden-edge flow: the only route to the otherwise-unreachable Vault.
  const HIDDEN = {
    id: 'h1', name: 'reused credential', sourceId: 'leaf', targetId: 'vault',
    sensitivities: [], dataItemCount: 0, hiddenEdge: { kind: 'credential-reuse', tier: 'medium', grantedPrivilege: 'admin' },
  }
  const LABEL = 'via inferred edge (medium, grants admin)'
  const MGH = { ...MG, flows: [...MG.flows, HIDDEN] }
  // Its own Inferred Path findings: a live critical and a risk-accepted one, neither of which may count.
  const LEDGERH = [
    ...LEDGER,
    {
      id: 'h1', name: 'reused credential', type: 'DataFlow', supportingControls: [],
      findings: [
        { id: 'ip1', name: 'Valid Accounts', score: 9.8, category: 'Inferred Path', dispositionKind: null },
        { id: 'ip2', name: 'Remote Services', score: 8, category: 'Inferred Path', dispositionKind: 'RISK_ACCEPTED' },
      ],
    },
  ]

  it('keeps the flow as a hop and marks the hop inferred', () => {
    const a = annotateRoute(MGH, LEDGERH, ['leaf', 'vault'])
    expect(a.hops[0]).toMatchObject({ flowId: 'h1', inferred: true, edgeIds: ['h1'] })
    expect(a.basis).toBe('inferred')
    expect(annotateRoute(MGH, LEDGERH, ['ext', 'web']).hops[0].inferred).toBe(false)
  })

  it('a hop a modeled flow covers is declared, even with an inferred edge beside it', () => {
    const beside = { ...HIDDEN, id: 'h0', sourceId: 'db', targetId: 'leaf' }
    const a = annotateRoute({ ...MG, flows: [...MG.flows, beside] }, LEDGER, ['db', 'leaf'])
    expect(a.hops[0].inferred).toBe(false)
    expect(a.basis).toBe('flows')
    // Both flows are listed, the declared one first; the inferred one keeps its own label.
    expect(a.hops[0].edges.map((e) => [e.flowId, e.inferred])).toEqual([['f6', false], ['h0', true]])
    expect(a.hops[0].edges[1].inferredLabel).toBe('inferred edge (medium, grants admin)')
  })

  it('a jewel reachable only through it is reachable, and labelled only via inferred edge', () => {
    const a = modeAReachability(MGH, LEDGERH)
    const vault = a.jewels.find((j) => j.jewelId === 'vault')
    expect(vault.reachable).toBe(true)
    expect(vault.viaInferredEdge).toBe(true)
    expect(vault.onlyViaInferredEdge).toBe(true)
    expect(vault.shortestViaInferredEdge).toBe(true)
    expect(vault.inferredLabel).toBe(LABEL)
    expect(vault.inferredEdges).toEqual([{ flowId: 'h1', flowName: 'reused credential', kind: 'credential-reuse', tier: 'medium', grantedPrivilege: 'admin' }])
    const db = a.jewels.find((j) => j.jewelId === 'db')
    expect(db.viaInferredEdge).toBe(false)
    expect(db.onlyViaInferredEdge).toBe(false)
    expect(a.inferredOnlyCount).toBe(1)
    // Without the flow, Vault has no modeled flow route.
    expect(modeAReachability(MG, LEDGER).jewels.find((j) => j.jewelId === 'vault').reachable).toBe(false)
  })

  it('its Inferred Path finding never raises the worst band or the risk-accepted count on the route', () => {
    const withFinding = modeAReachability(MGH, LEDGERH).jewels.find((j) => j.jewelId === 'vault')
    const without = modeAReachability(MGH, LEDGER).jewels.find((j) => j.jewelId === 'vault')
    expect(withFinding.worstOnRoute).toEqual(without.worstOnRoute)
    expect(withFinding.riskAccepted).toBe(without.riskAccepted)
  })

  it('pick two: the route through it is enumerated, labelled per hop and per route', () => {
    const b = modeBRoutes(MGH, LEDGERH, 'db', 'vault')
    expect(b.routes).toHaveLength(1)
    expect(b.viaInferredEdge).toBe(true)
    expect(b.routes[0].viaInferredEdge).toBe(true)
    expect(b.routes[0].hops.map((h) => [h.flowId, h.inferred])).toEqual([['f6', false], ['h1', true]])
    expect(b.routes[0].inferredLabel).toBe(LABEL)
    expect(b.routes[0].hops[1].inferredLabel).toBe('inferred edge (medium, grants admin)')
    expect(b.routes[0].hops[0].inferredLabel).toBe('')
    expect(b.routes[0].hops[1].worstBand).toBe(null) // its Inferred Path finding is not on-flow posture
    expect(modeBRoutes(MGH, LEDGERH, 'ext', 'db').viaInferredEdge).toBe(false)
  })

  it('choke points: says when a route between the two rides one', () => {
    const c = chokePoints(MGH, LEDGERH, 'api', 'vault')
    expect(c.viaInferredEdge).toBe(true)
    expect(c.inferredLabel).toBe(LABEL)
    expect(c.chokePoints.map((x) => x.id)).toEqual(['db', 'leaf'])
    expect(c.bypassedChokePoints).toEqual([])
    expect(chokePoints(MGH, LEDGERH, 'ext', 'db').viaInferredEdge).toBe(false)
  })

  // Web ─▶ DB over an inferred edge goes around API, the declared choke point of every ext→db route.
  const AROUND = {
    id: 'h2', name: 'web-db shortcut', sourceId: 'web', targetId: 'db', sensitivities: [], dataItemCount: 0,
    hiddenEdge: { kind: 'remote-service', tier: 'high', grantedPrivilege: 'user' },
  }

  it('choke points: a declared choke point an inferred edge goes around is named, not dropped', () => {
    expect(chokePoints(MG, LEDGER, 'ext', 'db').chokePoints.map((x) => x.id)).toEqual(['api'])
    const c = chokePoints({ ...MG, flows: [...MG.flows, AROUND] }, LEDGER, 'ext', 'db')
    expect(c.chokePoints).toEqual([])
    expect(c.viaInferredEdge).toBe(true)
    expect(c.bypassedChokePoints).toEqual([expect.objectContaining({
      id: 'api',
      name: 'API',
      bypassedBy: [{ flowId: 'h2', flowName: 'web-db shortcut', kind: 'remote-service', tier: 'high', grantedPrivilege: 'user' }],
      text: 'modeled-route choke point API is bypassed by inferred edge (high, grants user) web-db shortcut',
    })])
    // The route that goes around it, as the engine's witness.
    expect(c.bypassedChokePoints[0].witness.nodes.map((n) => n.id)).toEqual(['ext', 'web', 'db'])
    expect(c.bypassedTotal).toBe(1)
  })

  it('choke points: a budget that runs out is not_computed, never "no choke point"', () => {
    const c = chokePoints(MG, LEDGER, 'ext', 'db', { maxSteps: 3 })
    expect(c.outcome).toBe('not_computed')
    expect(c.reachable).toBe(false)
    expect(c.chokePoints).toEqual([])
  })

  it('choke points: a direct inferred edge is not a direct modeled flow', () => {
    const direct = { ...AROUND, id: 'h3', name: 'ext-db shortcut', sourceId: 'ext' }
    const c = chokePoints({ ...MG, flows: [...MG.flows, direct] }, LEDGER, 'ext', 'db')
    expect(c.hasDirectFlow).toBe(false)
    expect(c.directInferredEdge).toEqual(expect.objectContaining({ flowId: 'h3', tier: 'high' }))
    expect(c.chokePoints).toEqual([])
    expect(c.bypassedChokePoints.map((b) => [b.id, b.bypassedBy.map((e) => e.flowId)])).toEqual([['api', ['h3']]])
    // A modeled direct flow stays hasDirectFlow, with no inferred one to name.
    const m = chokePoints(MG, LEDGER, 'ext', 'web')
    expect(m.hasDirectFlow).toBe(true)
    expect(m.directInferredEdge).toBe(null)
  })

  it('an edge from an earlier snapshot (hiddenEdge: true) is an inferred edge with no detail', () => {
    const b = modeBRoutes({ ...MG, flows: [...MG.flows, { ...HIDDEN, hiddenEdge: true }] }, LEDGER, 'db', 'vault')
    expect(b.routes[0].inferredLabel).toBe('via inferred edge')
  })

  it('the Residual Risk join says which jewels an element leads to only through an inferred edge', () => {
    const a = modeAReachability(MGH, LEDGERH)
    expect([...a.routeElementToJewels.get('api')].sort()).toEqual(['db', 'vault'])
    expect([...a.routeElementToJewelsViaInferredOnly.get('api')]).toEqual(['vault'])
    expect(a.routeElementToJewelsViaInferredOnly.get('h1')).toEqual(new Set(['vault']))
    expect(modeAReachability(MG, LEDGER).routeElementToJewelsViaInferredOnly.size).toBe(0)
  })

  it('blast radius: the node reached only through it is labelled, and the radius says so', () => {
    const r = blastRadius(MGH, LEDGERH, 'db')
    expect(r.nodes.map((n) => [n.id, n.viaInferredEdge])).toEqual([['leaf', false], ['vault', true]])
    expect(r.nodes.map((n) => n.inferredLabel)).toEqual(['', LABEL])
    expect(r.inferredLabel).toBe(LABEL)
    expect(r.viaInferredEdge).toBe(true)
    expect(r.inferredOnlyCount).toBe(1)
    expect(r.radiusEdgeIds).toContain('h1')
    const plain = blastRadius(MG, LEDGER, 'db')
    expect(plain.viaInferredEdge).toBe(false)
    expect(plain.inferredOnlyCount).toBe(0)
  })
})

// --- the elements between an origin and a target --------------------------------------------
const withInferred = (mg, ids) => ({
  ...mg,
  flows: mg.flows.map((f) => (ids.includes(f.id) ? { ...f, hiddenEdge: { kind: 'credential-reuse', tier: 'low', grantedPrivilege: null } } : f)),
})
const external = (mg, ids) => ({ ...mg, components: mg.components.map((c) => (ids.includes(c.id) ? { ...c, type: 'external_entity' } : c)) })
const jewel = (mg, ids) => ({ ...mg, components: mg.components.map((c) => (ids.includes(c.id) ? { ...c, crownJewel: true } : c)) })

describe('between: loops back through the target or into an origin are left out', () => {
  it('crown-jewel reachability: an inferred edge reached only through the jewel is not on a route to it', () => {
    // O → J (modeled); J → K (inferred); K → J (modeled). The only simple route is O → J.
    const mg = jewel(external(withInferred(plain(['o', 'j', 'k'], [['f1', 'o', 'j'], ['h', 'j', 'k'], ['f2', 'k', 'j']]), ['h']), ['o']), ['j'])
    const ledger = [{ id: 'k', name: 'K', type: 'Component', findings: [{ id: 'x', name: 'X', score: 9, dispositionKind: null }] }]
    const a = modeAReachability(mg, ledger)
    const j = a.jewels.find((x) => x.jewelId === 'j')
    expect(j.viaInferredEdge).toBe(false)
    expect(j.worstOnRoute.band).toBeNull()
    expect([...a.routeElementToJewels.keys()].sort()).toEqual(['f1', 'j', 'o'])
    expect(a.routeElementToJewelsViaInferredOnly.size).toBe(0)
  })

  it('choke points: an inferred edge on a loop back into the origin is not between', () => {
    // o → t (modeled); t → y (modeled); y → z (inferred); z → o (modeled).
    const mg = withInferred(plain(['o', 't', 'y', 'z'], [['f1', 'o', 't'], ['f2', 't', 'y'], ['h', 'y', 'z'], ['f3', 'z', 'o']]), ['h'])
    const c = chokePoints(mg, [], 'o', 't')
    expect(c.outcome).toBe('route')
    expect(c.viaInferredEdge).toBe(false)
    expect(c.inferredEdges).toEqual([])
  })
})

describe('a modeled route is shown when one is as short', () => {
  // O → A (inferred), O → B, A → X, B → X (modeled): by id, the inferred hop would come first.
  const mg = jewel(external(withInferred(plain(['o', 'a', 'b', 'x'], [['h', 'o', 'a'], ['f1', 'o', 'b'], ['f2', 'a', 'x'], ['f3', 'b', 'x']]), ['h']), ['o']), ['x'])

  it('blast radius: the first flow to X is the modeled one, and the inferred first hop is marked', () => {
    const r = blastRadius(mg, [], 'o')
    const byId = Object.fromEntries(r.nodes.map((n) => [n.id, n]))
    expect(byId.x.firstFlow).toMatchObject({ flowId: 'f1', inferred: false })
    expect(byId.a.firstFlow).toMatchObject({ flowId: 'h', inferred: true })
    expect(byId.x.viaInferredEdge).toBe(false)
  })

  it('crown-jewel reachability: the shortest route painted is the modeled one', () => {
    const j = modeAReachability(mg, []).jewels[0]
    expect(j.shortestPath.nodes).toEqual(['o', 'b', 'x'])
    expect(j.shortestViaInferredEdge).toBe(false)
  })

  it('blast radius: a shortest route over an inferred edge beyond the first hop is labelled, though a longer modeled one exists', () => {
    // O → A (modeled) → X (inferred); O → B → C → X (modeled, longer).
    const g = withInferred(plain(['o', 'a', 'b', 'c', 'x'], [['f1', 'o', 'a'], ['h', 'a', 'x'], ['f2', 'o', 'b'], ['f3', 'b', 'c'], ['f4', 'c', 'x']]), ['h'])
    const x = blastRadius(g, [], 'o').nodes.find((n) => n.id === 'x')
    expect(x).toMatchObject({ minHops: 2, viaInferredEdge: false, shortestViaInferredEdge: true, inferredLabel: 'via inferred edge (low)' })
    expect(x.firstFlow.inferred).toBe(false)
  })
})

describe('the Residual Risk join: a jewel reached only through an inferred edge', () => {
  it('marks the jewel itself, and every element between, as leading to it only through an inferred edge', () => {
    for (const edges of [[['h', 'o', 'j']], [['f1', 'o', 'a'], ['h', 'a', 'j']]]) {
      const ids = edges.some(([, , t]) => t === 'j') && edges.length > 1 ? ['o', 'a', 'j'] : ['o', 'j']
      const mg = jewel(external(withInferred(plain(ids, edges), ['h']), ['o']), ['j'])
      const a = modeAReachability(mg, [])
      expect(a.jewels[0]).toMatchObject({ reachable: true, onlyViaInferredEdge: true })
      for (const id of [...ids, ...edges.map(([e]) => e)]) expect([...(a.routeElementToJewelsViaInferredOnly.get(id) ?? [])], id).toEqual(['j'])
    }
  })

  it('keeps two jewels with one name apart: the join is keyed by jewel id', () => {
    // O → A → J1 (modeled); A → J2 only over an inferred edge. Both jewels are named "DB".
    const g = jewel(external(withInferred(plain(['o', 'a', 'j1', 'j2'], [['f1', 'o', 'a'], ['f2', 'a', 'j1'], ['h', 'a', 'j2']]), ['h']), ['o']), ['j1', 'j2'])
    const named = { ...g, components: g.components.map((c) => (c.id.startsWith('j') ? { ...c, name: 'DB' } : c)) }
    const a = modeAReachability(named, [])
    expect([...a.routeElementToJewels.get('a')].sort()).toEqual(['j1', 'j2'])
    expect([...a.routeElementToJewelsViaInferredOnly.get('a')]).toEqual(['j2'])
  })
})

describe('what a jewel row and a hop say', () => {
  const j = (over) => ({ viaInferredEdge: true, onlyViaInferredEdge: false, inferredLabel: 'via inferred edge (low)', ...over })

  it('the inferred-edge text says what it is about, the same for the view and the export', () => {
    expect(jewelInferredText(j({ onlyViaInferredEdge: true }), true)).toBe('only via inferred edge (low)')
    expect(jewelInferredText(j(), true)).toBe('inferred edge (low) between')
    expect(jewelInferredText(j(), false)).toBe('shortest route via inferred edge (low)')
    expect(jewelInferredText(j({ viaInferredEdge: false }), true)).toBe('')
  })

  it('a jewel whose shortest route crosses a stand-in says so; one that does not, does not', () => {
    const g = jewel(external(plain(['o', 's', 'j'], [['f1', 'o', 's'], ['f2', 's', 'j']]), ['o']), ['j'])
    const through = { ...g, components: g.components.map((c) => (c.id === 's' ? { ...c, representedModelId: 'm-sub' } : c)) }
    expect(modeAReachability(through, []).jewels[0].passesThroughStandIn).toBe(true)
    expect(modeAReachability(g, []).jewels[0].passesThroughStandIn).toBe(false)
    // the route's ends are not crossed: a jewel that is itself a stand-in is not "passed through"
    const jewelStandIn = { ...g, components: g.components.map((c) => (c.id === 'j' ? { ...c, representedModelId: 'm-sub' } : c)) }
    expect(modeAReachability(jewelStandIn, []).jewels[0].passesThroughStandIn).toBe(false)
  })

  it('a hop with more flows than it lists names them all, for "+N more"', () => {
    const g = plain(['a', 'b'], [['f1', 'a', 'b'], ['f2', 'a', 'b'], ['f3', 'a', 'b'], ['f4', 'a', 'b']])
    const hop = modeBRoutes(g, [], 'a', 'b').routes[0].hops[0]
    expect(hop.moreEdges).toBe(1)
    expect(hop.allEdgesLabel).toBe('f1, f2, f3, f4')
  })

  it('pick two says when routes exist only over inferred edges', () => {
    const g = withInferred(plain(['a', 'b'], [['h', 'a', 'b']]), ['h'])
    expect(modeBRoutes(g, [], 'a', 'b')).toMatchObject({ outcome: 'route', reachableOverFlows: false })
    expect(modeBRoutes(plain(['a', 'b'], [['f', 'a', 'b']]), [], 'a', 'b')).toMatchObject({ outcome: 'route', reachableOverFlows: true })
  })
})

describe('crown-jewel reachability: the on-route posture has a budget of its own', () => {
  it('when it runs out, the outcomes stand and the posture is unknown, never "none"', () => {
    const a = modeAReachability(MG, LEDGER, { kind: 'external' }, { postureMaxSteps: 3 })
    expect(a.computed).toBe(true)
    expect(a.postureComputed).toBe(false)
    expect(a.reachableCount).toBe(1)
    const db = a.jewels.find((j) => j.jewelId === 'db')
    expect(db).toMatchObject({ outcome: 'route', minHops: 3, riskAccepted: null, staleRiskAccepted: null })
    expect(db.worstOnRoute).toEqual({ band: null, liveCount: null })
    expect(db.shortestPath.nodes).toEqual(['ext', 'web', 'api', 'db'])
    expect(a.routeElementToJewels.size).toBe(0)
  })

  it('without the posture, a jewel reached over an inferred edge still names it, from its shortest route', () => {
    const mg = jewel(external(withInferred(plain(['x', 'j'], [['h', 'x', 'j']]), ['h']), ['x']), ['j'])
    const j = modeAReachability(mg, [], { kind: 'external' }, { postureMaxSteps: 1 }).jewels[0]
    expect(j).toMatchObject({ onlyViaInferredEdge: true, viaInferredEdge: true, shortestViaInferredEdge: true, inferredLabel: 'via inferred edge (low)' })
  })

  it('an inferred edge beside a modeled flow on the same hop is not "via inferred edge", posture or not', () => {
    const mg = jewel(external(withInferred(plain(['x', 'j'], [['f1', 'x', 'j'], ['h', 'x', 'j']]), ['h']), ['x']), ['j'])
    for (const opts of [{}, { postureMaxSteps: 1 }]) {
      const j = modeAReachability(mg, [], { kind: 'external' }, opts).jewels[0]
      expect(j).toMatchObject({ viaInferredEdge: false, onlyViaInferredEdge: false, inferredEdges: [], inferredLabel: '' })
    }
  })

  it('with the default budget, the posture is computed', () => {
    const a = modeAReachability(MG, LEDGER)
    expect(a.postureComputed).toBe(true)
    expect(a.jewels.find((j) => j.jewelId === 'db').riskAccepted).toBe(1)
  })
})

describe('routeFlowIds — the flows the minimap paints for one route', () => {
  it('every flow of each hop, parallel ones included, and nothing off the route', () => {
    const mg = plain(['a', 'b', 'c'], [['f2', 'a', 'b'], ['f1', 'a', 'b'], ['f3', 'b', 'c'], ['back', 'c', 'b'], ['off', 'a', 'c']])
    expect(routeFlowIds(mg, ['a', 'b', 'c'])).toEqual(['f1', 'f2', 'f3'])
    expect(routeFlowIds(mg, ['a'])).toEqual([])
  })

  it('an old snapshot flow without string ids or ends is not painted, and a duplicated id once', () => {
    const mg = plain(['a', '1'], [['f1', 'a', '1']])
    mg.flows.push({ id: null, sourceId: 'a', targetId: '1' }, { id: 'n', sourceId: 'a', targetId: 1 }, { id: 'f1', sourceId: 'a', targetId: '1' })
    expect(routeFlowIds(mg, ['a', '1'])).toEqual(['f1'])
  })
})

describe('blastRadius — a budget that runs out', () => {
  it('is not computed, never "reaches nothing"', () => {
    const r = blastRadius(MG, LEDGER, 'ext', { maxSteps: 3 })
    expect(r.computed).toBe(false)
    expect(r.nodes).toEqual([])
    expect(r.reachableCount).toBe(0)
  })
})
