// The reachability section of the exports when a step budget stopped the computation: the real budgets need a
// model at the read caps, so the computation's result is stubbed here and the export's handling of it is tested.
import { describe, it, expect, vi } from 'vitest'

const result = { current: null }
vi.mock('../lib/reachability.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, modeAReachability: (...args) => result.current ?? actual.modeAReachability(...args) }
})

const { buildJsonExport, buildHtmlExport } = await import('../lib/exportReport.js')

const DOC = {
  generated: true,
  modelId: 'model-xyz',
  generatedAt: '2026-06-04T00:00:00.000Z',
  fingerprint: 'abc123def456',
  ledger: [],
  modelGraph: {
    boundaries: [],
    components: [
      { id: 'ext', name: 'Ext', type: 'external_entity', boundaryId: null, crownJewel: false },
      { id: 'db', name: 'DB', type: 'store', boundaryId: null, crownJewel: true },
    ],
    flows: [{ id: 'f1', name: 'e', sourceId: 'ext', targetId: 'db', sensitivities: [], dataItemCount: 0 }],
    dataNodes: [],
  },
}

const shape = { originKind: 'external', originLabel: 'from external entry', originIds: ['ext'], jewelCount: 1, hasCrownJewels: true, hasOrigin: true, entryPointIds: ['ext'], crownJewelIds: ['db'] }
const jewel = { jewelId: 'db', jewelName: 'DB', isOrigin: false, crossingCount: 0, shortestPath: { nodes: [] }, viaInferredEdge: false, onlyViaInferredEdge: false, shortestViaInferredEdge: false, inferredEdges: [], inferredLabel: '' }

describe('the reachability export when a budget stopped the computation', () => {
  it('not computed: says so, never "0 of N reachable"', () => {
    result.current = {
      ...shape, computed: false, postureComputed: false, reachableCount: null, unreachableCount: null, inferredOnlyCount: null,
      jewels: [{ ...jewel, outcome: 'not_computed', reachable: false, minHops: null, worstOnRoute: { band: null, liveCount: null }, riskAccepted: null, staleRiskAccepted: null }],
      routeElementToJewels: new Map(), routeElementToJewelsViaInferredOnly: new Map(),
    }
    const json = JSON.parse(buildJsonExport(DOC))
    expect(json.reachability).toEqual({ hasCrownJewels: true, computed: false, note: expect.stringMatching(/not "no route"/) })
    const html = buildHtmlExport(DOC)
    expect(html).toMatch(/Crown-jewel reachability was not computed/)
    expect(html).not.toMatch(/crown jewels reachable/)
  })

  it('posture not computed: the outcomes stand, the on-route fields say "not computed", never "—"', () => {
    result.current = {
      ...shape, computed: true, postureComputed: false, reachableCount: 1, unreachableCount: 0, inferredOnlyCount: 0,
      jewels: [{ ...jewel, outcome: 'route', reachable: true, minHops: 1, worstOnRoute: { band: null, liveCount: null }, riskAccepted: null, staleRiskAccepted: null }],
      routeElementToJewels: new Map(), routeElementToJewelsViaInferredOnly: new Map(),
    }
    const json = JSON.parse(buildJsonExport(DOC))
    expect(json.reachability).toMatchObject({ computed: true, postureComputed: false, reachableCount: 1, postureNote: expect.stringMatching(/unknown, not "none"/) })
    expect(json.reachability.flowRoutes[0]).toMatchObject({ reachable: true, worstOnRoute: 'not_computed', riskAcceptedOnRoute: 'not_computed', staleRiskAcceptedOnRoute: 'not_computed' })
    const html = buildHtmlExport(DOC)
    expect(html).toMatch(/<strong>1<\/strong> of <strong>1<\/strong> crown jewels reachable/)
    expect(html).toMatch(/live findings on the routes to each crown jewel were not computed/)
    expect(html.match(/<td>not computed<\/td>/g)).toHaveLength(2)
  })

  it('posture not computed: a jewel that is itself an origin has no route, so its cells say "—"', () => {
    result.current = {
      ...shape, computed: true, postureComputed: false, reachableCount: 1, unreachableCount: 0, inferredOnlyCount: 0,
      jewels: [{ ...jewel, isOrigin: true, outcome: 'route', reachable: true, minHops: 0, worstOnRoute: { band: null, liveCount: null }, riskAccepted: null, staleRiskAccepted: null }],
      routeElementToJewels: new Map(), routeElementToJewelsViaInferredOnly: new Map(),
    }
    expect(JSON.parse(buildJsonExport(DOC)).reachability.flowRoutes[0].isOrigin).toBe(true)
    expect(buildHtmlExport(DOC)).not.toMatch(/<td>not computed<\/td>/)
  })

  it('computed in full: no posture note', () => {
    result.current = null
    const json = JSON.parse(buildJsonExport(DOC))
    expect(json.reachability).toMatchObject({ computed: true, postureComputed: true })
    expect(json.reachability.postureNote).toBeUndefined()
    expect(json.reachability.readGapNote).toBeUndefined()
  })
})

describe('the reachability export says what the view says', () => {
  it('counts the jewels reached only via an inferred edge, words each row as the view does, and marks stand-ins', () => {
    result.current = {
      ...shape, jewelCount: 2, computed: true, postureComputed: true, reachableCount: 1, unreachableCount: 1, inferredOnlyCount: 1,
      jewels: [
        { ...jewel, outcome: 'route', reachable: true, minHops: 1, viaInferredEdge: true, onlyViaInferredEdge: true, inferredLabel: 'via inferred edge (low)', passesThroughStandIn: true, worstOnRoute: { band: null, liveCount: 0 }, riskAccepted: 0, staleRiskAccepted: 0 },
        { ...jewel, jewelId: 'v', jewelName: 'Vault', outcome: 'no_route', reachable: false, minHops: null, worstOnRoute: { band: null, liveCount: 0 }, riskAccepted: 0, staleRiskAccepted: 0 },
      ],
      routeElementToJewels: new Map(), routeElementToJewelsViaInferredOnly: new Map(),
    }
    const json = JSON.parse(buildJsonExport(DOC))
    expect(json.reachability.flowRoutes[0]).toMatchObject({ inferredEdgeText: 'only via inferred edge (low)', passesThroughStandIn: true })
    const html = buildHtmlExport(DOC)
    expect(html).toMatch(/crown jewels reachable from external entry · 1 only via inferred edge · 1 unreachable \(no modeled flow route\)/)
    expect(html).toMatch(/reachable · only via inferred edge \(low\) · passes through a stand-in/)
  })

  it('carries the read-gap note when the model read left flows out', () => {
    result.current = null
    const doc = { ...DOC, modelGraph: { ...DOC.modelGraph, readGaps: { droppedFlows: 2 } } }
    expect(JSON.parse(buildJsonExport(doc)).reachability.readGapNote).toMatch(/^2 data flows left out of the model graph/)
    expect(buildHtmlExport(doc)).toMatch(/2 data flows left out of the model graph, so this result may be incomplete/)
  })

  it('puts the scope flags before the counts', () => {
    result.current = null
    const doc = { ...DOC, modelGraph: { ...DOC.modelGraph, readGaps: { droppedFlows: 2 } } }
    const html = buildHtmlExport(doc)
    expect(html.indexOf('2 data flows were left out')).toBeLessThan(html.indexOf('class="summary"'))
  })
})
