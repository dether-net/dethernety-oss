// The printed report, against a stand-in report kit that records what it is asked: the platform's own kit is tested in
// the platform. What is guarded here: everything from the model is escaped, nothing is left out unsaid, and the report
// never calls anything safe or gives a percentage.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildKitReport, exportHtml, formatUtc, reportCss } from '../lib/reportHtml.js'
import { EXPOSURES, PRINT, ROUTES, START, TECHNIQUES, ZONES } from '../lib/strings.js'
import { WHO_RUNS_COPY } from '../lib/whoRunsIt.js'
import { MODULE_NAME, MODULE_VERSION } from '../lib/moduleInfo.js'

function fakeKit({ version = 1, figure = '<figure class="rk-figure">diagram</figure>' } = {}) {
  const calls = { diagram: [], build: [], download: [] }
  const kit = {
    version,
    currentUser: () => ({ displayName: 'Jane Doe' }),
    brand: vi.fn(async () => ({ name: 'Example' })),
    reportDetails: { get: vi.fn(async () => ({ client: 'Example Client' })) },
    renderModelDiagram: (graph, opts) => {
      calls.diagram.push({ graph, opts })
      return figure ? { figure } : null
    },
    buildReport: (input) => {
      calls.build.push(input)
      return 'report'
    },
    download: (report, name) => calls.download.push({ report, name }),
  }
  return { kit, calls }
}

/** The sections by id, and the whole of what the module wrote. */
function print(doc, coverage = null) {
  const { kit, calls } = fakeKit()
  buildKitReport(kit, doc, coverage, { exportedAt: 'x' })
  const { sections } = calls.build[0]
  return { ...Object.fromEntries(sections.map((s) => [s.id, s.html])), ids: sections.map((s) => s.id), all: sections.map((s) => s.html).join('') }
}

const finding = (over = {}) => ({ id: 'e1', name: 'Weak sign-in', score: 9.1, createdBy: 'SYSTEM', dispositionKind: null, dispositionStale: null, ...over })
const element = (over = {}) => ({ id: 'api', name: 'API', type: 'Component', findings: [], supportingControls: [], ...over })
const boundary = (id, name) => ({ id, name, parentBoundaryId: null, planes: [], domains: [], conduits: [] })

/** Outside → API → DB; the outside and the API are in zones that forbid the first flow. */
const GRAPH = {
  boundaries: [boundary('net', 'Internet'), boundary('app', 'App')],
  components: [
    { id: 'ext', name: 'Customer', type: 'external_entity', boundaryId: 'net', crownJewel: false },
    { id: 'api', name: 'API', type: 'process', boundaryId: 'app', crownJewel: false },
    { id: 'db', name: 'DB', type: 'store', boundaryId: 'app', crownJewel: true },
  ],
  flows: [
    { id: 'in', name: 'Requests', sourceId: 'ext', targetId: 'api', sensitivities: ['CONFIDENTIAL'], dataItemCount: 1 },
    { id: 'sql', name: 'Queries', sourceId: 'api', targetId: 'db', sensitivities: [], dataItemCount: 0 },
  ],
  dataNodes: [],
}
const ZONING = { findings: [], effectiveZones: { net: { zone: 'UNTRUSTED', source: 'declared' }, app: { zone: 'RESTRICTED', source: 'declared' } } }
const doc = (over = {}) => ({
  generated: true,
  modelId: 'model-xyz',
  modelName: 'Shop',
  generatedAt: '2026-06-04T00:00:00.000Z',
  fingerprint: 'abc',
  ledger: [element({ findings: [finding()] }), element({ id: 'db', name: 'DB', findings: [finding({ id: 'e2', score: 9.8 })] })],
  modelGraph: GRAPH,
  zoning: ZONING,
  ...over,
})

const TACTIC = { id: 'TA0001', name: 'Initial Access', order: 3 }
const coverage = (tiers = []) => ({
  status: 'ready',
  facts: {
    exposures: [
      { exposureId: 'e1', elementId: 'api', elementKind: 'Component', soft: false, techniques: [{ techniqueId: 'T1078', tactics: [TACTIC], covered: tiers.length > 0, tiers }] },
      { exposureId: 'e2', elementId: 'db', elementKind: 'Component', soft: true, techniques: [] },
    ],
    techniques: { T1078: { name: 'Valid Accounts', description: null } },
    meta: {},
  },
  notes: new Map([['T1078', { parentName: null, mitigations: [{ id: 'M1032', name: 'Multi-factor Authentication' }] }]]),
})

describe('what is handed to the report kit', () => {
  it('has the parts in the order of the tabs, the long ones on pages of their own', () => {
    const { kit, calls } = fakeKit()
    buildKitReport(kit, doc(), coverage(), { brand: { name: 'Example' }, clientName: 'Example Client', exportedAt: '2026-11-21T09:00:00.000Z', exportedBy: 'Jane Doe', stale: true })
    const input = calls.build[0]
    expect(input).toMatchObject({ kind: 'threat-report', title: 'Threat Report', brand: { name: 'Example' }, cover: { notes: [PRINT.cover] } })
    expect(input.sections.map((s) => s.id)).toEqual(['standing', 'model', 'places', 'limits', 'exposures', 'routes', 'zone-rules', 'techniques', 'who-runs'])
    expect(input.sections.filter((s) => s.pageBreakBefore).map((s) => s.id)).toEqual(['exposures', 'routes', 'zone-rules', 'techniques'])
    expect(input.meta).toEqual({
      modelName: 'Shop',
      modelId: 'model-xyz',
      clientName: 'Example Client',
      module: { name: MODULE_NAME, version: MODULE_VERSION },
      generatedAt: '2026-06-04T00:00:00.000Z',
      fingerprint: 'abc',
      stale: true,
      exportedAt: '2026-11-21T09:00:00.000Z',
      exportedBy: 'Jane Doe',
    })
  })

  it('links to every part it holds', () => {
    const out = print(doc())
    const linked = [...out.standing.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1])
    expect(linked).toEqual(out.ids.filter((id) => !['standing', 'model'].includes(id)))
  })

  it('draws the stored graph with its crown jewels, never the live model', () => {
    const { kit, calls } = fakeKit()
    buildKitReport(kit, doc(), null, { exportedAt: 'x' })
    expect(calls.diagram).toEqual([{ graph: GRAPH, opts: { caption: 'As drawn on 4 Jun 2026, 00:00 UTC', crownJewelIds: ['db'] } }])
  })

  it('says why there is no diagram, and leaves the part out when nothing can be drawn', () => {
    expect(print(doc({ modelGraph: undefined })).model).toContain(PRINT.noDiagram)
    const { kit, calls } = fakeKit({ figure: null })
    buildKitReport(kit, doc(), null, { exportedAt: 'x' })
    expect(calls.build[0].sections.some((s) => s.id === 'model')).toBe(false)
  })

  it('passes the report details to the frame and writes none of them itself', () => {
    const { kit, calls } = fakeKit()
    const reportDetails = { client: 'Example Client', author: 'A. Analyst', customFields: [{ label: 'Ref', value: 'ES-2026-114' }] }
    buildKitReport(kit, doc(), null, { exportedAt: 'x', reportDetails })
    expect(calls.build[0].meta.reportDetails).toBe(reportDetails)
    expect(JSON.stringify({ ...calls.build[0], meta: null })).not.toMatch(/A\. Analyst|ES-2026-114/)
  })

  it('keeps every style rule under its own wrapper, with no line on a table itself', () => {
    const rules = reportCss().split('\n')
    for (const rule of rules) for (const selector of rule.slice(0, rule.indexOf('{')).split(',')) expect(selector.trim()).toMatch(/^\.threat-report-report /)
    expect(rules.find((r) => r.startsWith('.threat-report-report table {'))).not.toMatch(/border(?!-collapse|-spacing)/)
  })
})

describe('what it says', () => {
  it('starts with where the model stands, in the sentences of the first tab', () => {
    const { standing, places } = print(doc())
    expect(standing).toContain('2 open exposures on 2 elements: 2 critical, 0 high. None of them has been reviewed yet.')
    expect(standing).toContain('DB, your crown jewel, can be reached from outside in 2 steps: Customer → API → DB.')
    expect(standing).toContain('1 data flow breaks your own zone rules.')
    expect(places).toContain(START.groups.outside)
    expect(places).toContain('Customer connects straight to it.')
  })

  it('tells an exposure once, with all its elements and its range of scores', () => {
    const { exposures } = print(doc(), coverage())
    expect(exposures.match(/<strong>Weak sign-in<\/strong>/g)).toHaveLength(1)
    expect(exposures).toContain('<td class="keep">9.1–9.8</td>')
    expect(exposures).toContain('DB, API')
    expect(exposures).toContain('2 exposures, 1 different one')
  })

  it('lists what was set aside with when and why, never by whom, and drops none', () => {
    const aside = finding({ dispositionKind: 'RISK_ACCEPTED', dispositionedBy: 'alice', dispositionedAt: '2026-06-03T09:00:00Z', dispositionReason: 'Low value' })
    const { exposures, standing } = print(doc({ ledger: [element({ findings: [aside] })] }))
    expect(exposures).toContain(PRINT.allAside)
    expect(exposures).toContain('Risk Accepted on 3 Jun 2026, 09:00 UTC: Low value')
    expect(standing).toContain('0 open exposures')
  })

  it('says beside the element that a decision is due again', () => {
    const confirmed = finding({ dispositionKind: 'AFFIRMED', dispositionedBy: 'alice', dispositionReason: 'It applies', dispositionStale: true })
    const { exposures, standing } = print(doc({ ledger: [element({ findings: [confirmed] })] }))
    expect(exposures).toContain(`Affirmed: It applies. ${EXPOSURES.again}`)
    expect(standing).toContain('1 decision was made before the model changed')
  })

  it('names the data an exposure is about', () => {
    const held = finding({ heldData: true, about: [{ id: 'd1', name: 'Cards' }] })
    expect(print(doc({ ledger: [element({ findings: [held] })] })).exposures).toContain('about Cards')
  })

  it('gives each way to a crown jewel, and what every route passes', () => {
    const { routes } = print(doc())
    expect(routes).toContain('Customer → API → DB')
    expect(routes).toContain('<td>API</td>')
    expect(routes).toContain(ROUTES.note)
  })

  it('puts the flows under the reason the zone rules give, with what mends it', () => {
    const zones = print(doc())['zone-rules']
    expect(zones).toContain('<h4>The internet comes straight into Restricted</h4>')
    expect(zones).toContain('Untrusted → Restricted')
    expect(zones).toContain('Customer → API')
    expect(zones).toContain(ZONES.note)
  })

  it('lists the techniques by what is recorded, then what helps', () => {
    const { techniques } = print(doc(), coverage())
    expect(techniques).toContain(TECHNIQUES.states.none)
    expect(techniques).toContain('Valid Accounts')
    expect(techniques).toContain('1 open exposure that names no technique')
    expect(techniques).toContain('Multi-factor Authentication')
  })

  it('names the control and how it is linked', () => {
    const tiers = [{ tier: 'INDIRECT_D3FEND', function: 'PREVENT', countermeasureIds: ['m'], controlIds: ['k'] }]
    const ledger = [element({ findings: [finding()], supportingControls: [{ id: 'k', name: 'MFA' }] }), element({ id: 'db', name: 'DB', findings: [finding({ id: 'e2' })] })]
    const { techniques } = print(doc({ ledger }), coverage(tiers))
    expect(techniques).toContain(TECHNIQUES.states.loose)
    expect(techniques).toContain('MFA, on API')
    expect(techniques).toContain('a loose link')
  })

  it('says why there are no techniques, instead of an empty part', () => {
    expect(print(doc(), { status: 'absent', facts: null }).techniques).toContain(TECHNIQUES.absent)
    expect(print(doc(), { status: 'failed', facts: null }).techniques).toContain(PRINT.techniquesUnread)
    expect(print(doc(), null).techniques).toContain(PRINT.techniquesUnread)
    expect(print(doc(), { ...coverage(), status: 'incompatible' }).techniques).toContain(TECHNIQUES.incompatible)
  })

  it('says when a crown jewel is reached only over an accepted inferred path, and counts its exposures apart', () => {
    const flows = [{ ...GRAPH.flows[0], targetId: 'db', category: undefined, hiddenEdge: { kind: 'credential-reuse', tier: 'high', grantedPrivilege: 'admin' } }]
    const path = element({ id: 'in', name: 'Requests', type: 'DataFlow', findings: [finding({ id: 'ip', category: 'Inferred Path' })] })
    const out = print(doc({ modelGraph: { ...GRAPH, flows }, ledger: [element({ findings: [finding()] }), path] }))
    expect(out.standing).toContain('That is only over an accepted inferred path; no drawn route leads there.')
    expect(out.routes).toContain(ROUTES.inferred)
    expect(out['zone-rules']).toContain('1 accepted inferred path is not judged by the rules: Requests.')
    expect(out.exposures).toContain(EXPOSURES.inferred(1))
    expect(out.standing).toContain('1 open exposure on 1 element')
  })

  it('says what it could not see before the first number, and beside the routes', () => {
    const out = print(doc({ modelGraph: { ...GRAPH, readGaps: { droppedFlows: 2 } } }))
    expect(out.standing.indexOf('2 data flows were left out')).toBeGreaterThan(-1)
    expect(out.standing.indexOf('2 data flows were left out')).toBeLessThan(out.standing.indexOf('2 open exposures'))
    expect(out.routes).toContain('2 data flows could not be read, so this may be incomplete.')
  })

  it('lists who runs an element, or says why it cannot', () => {
    const vendor = { operator: { party: 'VENDOR', source: 'declared' }, product: 'Mail' }
    expect(print(doc({ operation: { state: 'resolved', elements: { api: vendor } } }))['who-runs']).toContain('<td>API</td>')
    expect(print(doc({ operation: { state: 'resolved', elements: {} } }))['who-runs']).toContain(WHO_RUNS_COPY.noneDeclared)
    expect(print(doc())['who-runs']).toContain(WHO_RUNS_COPY.recreate)
    expect(print(doc({ operation: { state: 'unavailable', elements: {} } }))['who-runs']).toContain(WHO_RUNS_COPY.unavailable)
  })

  it('gives no percentage and calls nothing safe', () => {
    expect(print(doc(), coverage()).all).not.toMatch(/\d\s*%|\bsafe\b|covered/i)
  })

  it.each([['an empty report', {}], ['one that was never made', { generated: false }], ['no ledger', { ledger: undefined }]])('stands on %s', (_, empty) => {
    const out = print(empty)
    expect(out.exposures).toContain(EXPOSURES.none)
    expect(out['zone-rules']).toContain(ZONES.noBoundaries)
    expect(out.all).not.toMatch(/undefined|null|NaN|\[object/)
  })
})

describe('text from the model', () => {
  const EVIL = '<img src=x onerror=alert(1)>"&'
  const SAFE = '&lt;img src=x onerror=alert(1)&gt;&quot;&amp;'

  it('is escaped wherever it is written', () => {
    const named = (list) => list.map((x) => ({ ...x, name: EVIL }))
    const graph = {
      ...GRAPH,
      boundaries: named(GRAPH.boundaries).map((b, i) => (i === 0 ? { ...b, conduits: [{ peerId: 'app', direction: 'OUTBOUND', justification: EVIL }] } : b)),
      components: named(GRAPH.components),
      flows: named(GRAPH.flows),
    }
    const ledger = [
      element({ name: EVIL, supportingControls: [{ id: 'k', name: EVIL }], findings: [finding({ name: EVIL, description: `text ${EVIL} text`, score: EVIL })] }),
      element({ id: 'db', name: EVIL, findings: [finding({ id: 'e2', name: EVIL, dispositionKind: EVIL, dispositionedBy: EVIL, dispositionedAt: EVIL, dispositionReason: EVIL, heldData: true, about: [{ id: 'd', name: EVIL }] })] }),
    ]
    const facts = coverage([{ tier: 'DIRECT', function: 'PREVENT', countermeasureIds: ['m'], controlIds: ['k'] }])
    facts.facts.techniques.T1078.name = EVIL
    facts.notes.get('T1078').mitigations[0].name = EVIL
    const operation = { state: 'resolved', elements: { api: { operator: { party: 'VENDOR', source: 'declared' }, product: EVIL, hosting: { boundaryId: 'app', name: EVIL, party: 'VENDOR', source: 'declared' } } } }
    const out = print(doc({ modelGraph: graph, ledger, operation }), facts)
    expect(out.all).not.toContain('<img')
    for (const id of ['standing', 'places', 'exposures', 'routes', 'zone-rules', 'techniques', 'who-runs']) expect(out[id], id).toContain(SAFE)
    expect(out.all).not.toContain('&amp;amp;')
  })
})

describe('exportHtml', () => {
  afterEach(() => vi.unstubAllGlobals())
  const host = (reporting) => vi.stubGlobal('window', { __HOST_DEPENDENCIES__: { reporting } })

  it('saves it with the brand, the client and who exported it', async () => {
    const { kit, calls } = fakeKit()
    host(kit)
    await exportHtml(doc(), null, { analysisId: 'an-1' })
    expect(kit.reportDetails.get).toHaveBeenCalledWith('an-1')
    expect(calls.build[0].brand).toEqual({ name: 'Example' })
    expect(calls.build[0].meta).toMatchObject({ clientName: 'Example Client', exportedBy: 'Jane Doe', reportDetails: { client: 'Example Client' }, exportedAt: expect.stringMatching(/^\d{4}-/) })
    expect(calls.download).toEqual([{ report: 'report', name: { kind: 'threat-report', stamp: '2026-06-04T00-00-00-000Z' } }])
  })

  it('saves it without a brand or details that cannot be read', async () => {
    const { kit, calls } = fakeKit()
    kit.brand.mockRejectedValue(new Error('offline'))
    kit.reportDetails.get.mockRejectedValue(new Error('offline'))
    host(kit)
    await exportHtml(doc(), null, { analysisId: 'an-1' })
    expect(calls.build[0].brand).toBeNull()
    expect(calls.build[0].meta.clientName).toBeUndefined()
    expect(calls.download).toHaveLength(1)
  })

  it('fails without a report kit, for the tab to say so', async () => {
    host(undefined)
    await expect(exportHtml(doc(), null)).rejects.toThrow(/report kit/)
  })
})

describe('formatUtc', () => {
  it('reads an ISO timestamp as the report kit does, and passes anything else through', () => {
    expect(formatUtc('2026-11-15T10:00:00.000Z')).toBe('15 Nov 2026, 10:00 UTC')
    expect(formatUtc('2026-11-15T23:30:00+02:00')).toBe('15 Nov 2026, 21:30 UTC')
    expect(formatUtc('2026-11-15T10:00:00')).toBe('2026-11-15T10:00:00')
    expect(formatUtc('not a date')).toBe('not a date')
    expect(formatUtc(undefined)).toBe('')
  })
})
