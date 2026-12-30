// The report as data: its field names, which scripts read, and what it never says (a percentage, one "covered" total,
// an attack path, a segment called safe).
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { buildJsonExport } from '../lib/reportJson.js'
import { MODULE_VERSION } from '../lib/moduleInfo.js'

// --- fixtures ---------------------------------------------------------------
// Ledger / doc shapes mirror ledger.test.js; coverage shape mirrors
// coverageMatrix.test.js so the fixtures are realistic against the real joins.
const finding = (over = {}) => ({
  id: 'e1',
  name: 'A finding',
  score: 5,
  attackVector: 'NETWORK',
  createdBy: 'SYSTEM',
  dispositionKind: null,
  dispositionReason: null,
  dispositionStale: null,
  ...over,
})
const ledgerEl = (over = {}) => ({
  id: 'c1',
  name: 'C1',
  type: 'Component',
  findings: [],
  supportingControls: [],
  ...over,
})
const doc = (over = {}) => ({
  generated: true,
  modelId: 'model-xyz',
  generatedAt: '2026-06-04T00:00:00.000Z',
  fingerprint: 'abc123def456',
  ledger: [ledgerEl({ findings: [finding()] })],
  ...over,
})
// Two elements with findings: a ledger with more than one group.
const TWO_ELEMENTS = doc({
  ledger: [
    ledgerEl({ findings: [finding()] }),
    ledgerEl({ id: 'c2', name: 'C2', findings: [finding({ id: 'e2', name: 'Another finding', score: 9 })] }),
  ],
})

// coverage-tools graded-coverage facts (parsed) — same shape coverageMatrix.test.js uses.
const tier = (t, fn, cms = ['cm1'], controls = ['k1']) => ({
  tier: t, function: fn, countermeasureIds: cms, controlIds: controls,
})
// ATT&CK tactics as gradedCoverage emits them: { id, name, order } (v19 matrix positions).
const TACTIC = {
  'Initial Access': { id: 'TA0001', name: 'Initial Access', order: 2 },
  'Execution': { id: 'TA0002', name: 'Execution', order: 3 },
  'Persistence': { id: 'TA0003', name: 'Persistence', order: 4 },
  'Stealth': { id: 'TA0005', name: 'Stealth', order: 6 },
  'Defense Impairment': { id: 'TA0112', name: 'Defense Impairment', order: 7 },
  'Command and Control': { id: 'TA0011', name: 'Command and Control', order: 12 },
  'Impact': { id: 'TA0040', name: 'Impact', order: 14 },
  'Collection': { id: 'TA0009', name: 'Collection', order: 11 },
  'Exfiltration': { id: 'TA0010', name: 'Exfiltration', order: 13 },
  'Credential Access': { id: 'TA0006', name: 'Credential Access', order: 8 },
  'Discovery': { id: 'TA0007', name: 'Discovery', order: 9 },
  'Privilege Escalation': { id: 'TA0004', name: 'Privilege Escalation', order: 5 },
  'Lateral Movement': { id: 'TA0008', name: 'Lateral Movement', order: 10 },
}
const technique = (id, tactics = [TACTIC['Initial Access']], tiers = []) => ({
  techniqueId: id, tactics, covered: tiers.length > 0, tiers,
})
const exposure = (over = {}) => ({
  exposureId: 'e1', elementId: 'c1', elementKind: 'Component', soft: false, techniques: [], ...over,
})
const coverage = (exposures, over = {}) => ({
  modelId: 'model-xyz', generatedAt: '2026-06-04T00:00:00Z', exposures, meta: {}, ...over,
})

// A coverage fixture that joins to the default doc's single live exposure (e1 on c1)
// and yields one grid row (so the matrix actually renders).
const COVERAGE = coverage([
  exposure({ exposureId: 'e1', elementId: 'c1', techniques: [technique('T1190', [TACTIC['Initial Access']], [tier('DIRECT', 'PREVENT')])] }),
])

// --- 2. No coverage percentage / honesty contract in JSON -------------------
describe('buildJsonExport — honesty contract (no percentage, no rolled-up "covered")', () => {
  it('the JSON string leaks no coverage percentage / single "covered" total', () => {
    const json = buildJsonExport(doc(), COVERAGE)
    // Mirror the spirit of the honesty lint from coverageMatrix.test.js: no
    // percentage VALUE and no rolled-up numeric "covered" total. (The provenance
    // note + coverage caveat legitimately use the WORD "percentage" as a
    // disclaimer — "no coverage percentage is implied" — so the lint targets a
    // leaked number, e.g. `"coveragePct": 73` or `42%`, not the prose. A boolean
    // `"covered": true/false` per-technique fact is allowed; `"covered": N` is not.)
    expect(json).not.toMatch(/coveragePct/i)
    expect(json).not.toMatch(/\d+\s*%/) // no "73%" style figure
    expect(json).not.toMatch(/"covered"\s*:\s*\d/i) // no numeric covered rollup
  })

  it('produces the documented top-level structure', () => {
    const out = JSON.parse(buildJsonExport(doc(), COVERAGE))
    expect(Object.keys(out).sort()).toEqual([
      'boundaryCrossings',
      'completenessFlags',
      'coverage',
      'provenance',
      'reachability',
      'snapshot',
    ])
    expect(Array.isArray(out.completenessFlags)).toBe(true)
    // snapshot is the raw doc echoed back
    expect(out.snapshot.fingerprint).toBe('abc123def456')
    // provenance footer carries the honest note + counts, not a score
    expect(out.provenance.modelId).toBe('model-xyz')
    expect(out.provenance.note).toMatch(/no coverage percentage is implied/i)
    expect(out.provenance.counts.findings).toBe(1)
  })

  it('the coverage block is tier-segregated facts, never a percentage', () => {
    const out = JSON.parse(buildJsonExport(doc(), COVERAGE))
    expect(out.coverage).not.toBeNull()
    // tier-segregated buckets + per-technique tier/function, plus the honesty caveat
    expect(out.coverage.bucketsByTier).toBeTruthy()
    expect(out.coverage.caveat).toMatch(/no coverage percentage/i)
    const t = out.coverage.techniques.find((x) => x.techniqueId === 'T1190')
    expect(t.bestTier).toBe('DIRECT')
    expect(t.function).toBe('PREVENT')
  })
})

// --- 3. Coverage-absent path (coverage-tools not deployed) ------------------
describe('coverage-absent path — coverage=null omits the matrix, rest renders', () => {
  it('buildJsonExport(doc, null) succeeds with coverage:null', () => {
    let out
    expect(() => { out = JSON.parse(buildJsonExport(doc(), null)) }).not.toThrow()
    expect(out.coverage).toBeNull()
    // the rest of the report is intact
    expect(out.snapshot.modelId).toBe('model-xyz')
    expect(out.provenance.counts.findings).toBe(1)
  })

  it('coverage that resolves unavailable is treated like null (no matrix)', () => {
    // buildCoverageView returns available:false for an empty/no-op coverage object;
    // coverageForExport then yields null → no coverage section.
    expect(JSON.parse(buildJsonExport(doc(), {})).coverage).toBeNull()
  })
})

// --- 4. Empty / minimal doc robustness --------------------------------------
describe('minimal / empty docs do not throw', () => {
  it('a not-generated minimal doc builds both formats', () => {
    const minimal = { generated: false }
    expect(() => buildJsonExport(minimal)).not.toThrow()
    const out = JSON.parse(buildJsonExport(minimal))
    expect(out.provenance.counts.findings).toBe(0)
    expect(out.coverage).toBeNull()
    expect(out.reachability).toBeNull()
  })

  it('an entirely empty doc ({}) and undefined-ledger doc do not throw', () => {
    expect(() => buildJsonExport({})).not.toThrow()
    expect(() => buildJsonExport({ ledger: undefined })).not.toThrow()
  })
})

// --- 5. Flow-route labelling (verified present in source) --------------------
describe('reachability serialises as flowRoutes, never attackPaths', () => {
  const REACH_DOC = doc({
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
  })

  it('the JSON labels routes flowRoutes and contains no "attackPath" string', () => {
    const out = JSON.parse(buildJsonExport(REACH_DOC))
    expect(out.reachability.flowRoutes).toBeTruthy()
    expect(out.reachability.attackPaths).toBeUndefined()
    expect(JSON.stringify(out.reachability)).not.toMatch(/attackPath/i)
  })

  it('with no external entry-point, says reachability is not assessed, never "0 of N reachable"', () => {
    const mg = REACH_DOC.modelGraph
    const noEntry = doc({ ledger: [], modelGraph: { ...mg, components: mg.components.map((c) => ({ ...c, type: 'process' })) } })
    const out = JSON.parse(buildJsonExport(noEntry))
    expect(out.reachability).toEqual({ hasCrownJewels: true, hasExternalEntry: false, note: expect.stringMatching(/not assessed/) })
  })
})

// --- 6. Zone rules tab / declared-zone data-flow policy in the export ----
// The regression this fixes: the zoning data-flow policy reached the interactive
// view but never the shareable export. Both formats must now carry the per-flow
// verdicts, the conduit-error / dead-conduit surfaces, and the honesty caveat.
describe('boundary crossings / data-flow policy export', () => {
  // ext (UNTRUSTED) → vault (RESTRICTED): external ingress straight to the
  // crown-jewel tier = VIOLATION. A declared ext→vault conduit is itself illegal
  // (a conduit never legalizes a violation) → a conduit error + `conduit: error`
  // token on the flow. A legal-but-dead a→b conduit (no modeled flow) is dead intent.
  const ZONING_DOC = doc({
    ledger: [],
    modelGraph: {
      boundaries: [
        { id: 'ext', name: 'Edge', parentBoundaryId: null, planes: [], domains: [], conduits: [{ peerId: 'vault', direction: 'OUTBOUND', justification: 'legacy' }] },
        { id: 'vault', name: 'Vault', parentBoundaryId: null, planes: [], domains: [], conduits: [] },
        { id: 'a', name: 'AppZone', parentBoundaryId: null, planes: [], domains: [], conduits: [{ peerId: 'b', direction: 'OUTBOUND', justification: 'ratified peering' }] },
        { id: 'b', name: 'SvcZone', parentBoundaryId: null, planes: [], domains: [], conduits: [] },
      ],
      components: [
        { id: 'extC', name: 'Gateway', type: 'process', boundaryId: 'ext', crownJewel: false },
        { id: 'vaultC', name: 'Secrets DB', type: 'store', boundaryId: 'vault', crownJewel: true },
      ],
      flows: [{ id: 'f1', name: 'reach-secrets', sourceId: 'extC', targetId: 'vaultC', sensitivities: ['CONFIDENTIAL'], dataItemCount: 1 }],
      dataNodes: [],
    },
    zoning: {
      findings: [],
      effectiveZones: {
        ext: { zone: 'UNTRUSTED', source: 'declared' },
        vault: { zone: 'RESTRICTED', source: 'declared' },
        a: { zone: 'INTERNAL', source: 'default' },
        b: { zone: 'INTERNAL', source: 'default' },
      },
    },
  })

  it('JSON carries the per-flow verdict, conduit error, and dead conduit', () => {
    const out = JSON.parse(buildJsonExport(ZONING_DOC))
    const bc = out.boundaryCrossings
    expect(bc).toBeTruthy()
    expect(bc.policy.violations).toBe(1)
    expect(bc.policy.fails).toBe(true)

    const wl = bc.worklist.find((x) => x.flow === 'reach-secrets')
    expect(wl).toBeTruthy()
    expect(wl.source).toBe('Gateway')
    expect(wl.target).toBe('Secrets DB')
    expect(wl.verdict.verdict).toBe('violation')
    expect(wl.verdict.declaredZonePair).toBe('UNTRUSTED ↦ RESTRICTED')
    expect(wl.verdict.conduitClause).toBe('error')
    expect(wl.verdict.detail).toMatch(/crown-jewel|RESTRICTED/i)
    // structural membranes are EXIT/ENTER containment, not trust
    expect(wl.membranes.map((m) => `${m.direction} ${m.boundary}`)).toEqual(['EXIT Edge', 'ENTER Vault'])

    // the illegal declared conduit surfaces (live, not dead)
    expect(bc.conduitErrors).toHaveLength(1)
    expect(bc.conduitErrors[0].declaredZonePair).toBe('UNTRUSTED ↦ RESTRICTED')
    expect(bc.conduitErrors[0].dead).toBe(false)
    // the legal-but-unused a→b conduit is dead intent
    expect(bc.deadConduits).toHaveLength(1)
    expect(bc.deadConduits[0].source).toBe('AppZone')
    expect(bc.deadConduits[0].justification).toBe('ratified peering')

    // honesty contract in the export payload
    expect(bc.caveat).toMatch(/declared intent, not verified enforcement/i)
    expect(bc.caveat).toMatch(/no single risk score/i)
  })

  it('omits the section when there are no boundaries/flows, and notes an all-quiet topology honestly', () => {
    // no modelGraph → section absent (null in JSON, no <h2> in HTML)
    const bare = JSON.parse(buildJsonExport(doc()))
    expect(bare.boundaryCrossings).toBeNull()

    // boundaries + a flow that crosses NOTHING → an honest topology note, never "segmented/safe"
    const quiet = doc({
      ledger: [],
      modelGraph: {
        boundaries: [{ id: 'b1', name: 'B1', parentBoundaryId: null, planes: [], domains: [], conduits: [] }],
        components: [
          { id: 'c1', name: 'C1', type: 'process', boundaryId: 'b1', crownJewel: false },
          { id: 'c2', name: 'C2', type: 'store', boundaryId: 'b1', crownJewel: false },
        ],
        flows: [{ id: 'f', name: 'intra', sourceId: 'c1', targetId: 'c2', sensitivities: [], dataItemCount: 0 }],
        dataNodes: [],
      },
      zoning: { findings: [], effectiveZones: { b1: { zone: 'INTERNAL', source: 'default' } } },
    })
    const qout = JSON.parse(buildJsonExport(quiet)).boundaryCrossings
    expect(qout.crossingFlows).toBe(0)
    expect(qout.note).toMatch(/topology, not a segmentation assessment/i)
  })
})

describe('a finding about held data, in the HTML export', () => {
  const HELD = doc({
    ledger: [
      ledgerEl({
        findings: [
          finding({
            id: 'h1',
            name: 'Readable from stolen media',
            heldData: true,
            about: [{ id: 'd2', name: 'Orders <2024>' }, { id: 'd1', name: 'Customer records' }, { id: 'd3', name: 'Zeta' }, { id: 'd4', name: 'Yarn' }],
          }),
          finding({ id: 'e2', name: 'Weak auth', dispositionKind: 'RISK_ACCEPTED' }),
          finding({ id: 'h2', name: 'Readable through the holder', heldData: true, about: [{ id: 'd1', name: 'Customer records' }], dispositionKind: 'RISK_ACCEPTED' }),
        ],
      }),
    ],
  })
  const ABOUT = '<div class="about">about Customer records, Orders &lt;2024&gt;, Yarn and 1 more</div>'

  it('carries every item in the JSON, as stored', () => {
    const json = JSON.parse(buildJsonExport(HELD))
    const h1 = json.snapshot.ledger[0].findings.find((f) => f.id === 'h1')
    expect(h1.heldData).toBe(true)
    expect(h1.about.map((d) => d.name)).toEqual(['Orders <2024>', 'Customer records', 'Zeta', 'Yarn'])
  })
})
describe('the JSON export', () => {
  it('carries the model name the snapshot stored', () => {
    const out = JSON.parse(buildJsonExport(doc({ modelName: 'Shop' })))
    expect(out.snapshot.modelName).toBe('Shop')
  })
})

describe('MODULE_VERSION', () => {
  it('is the version in package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(MODULE_VERSION).toBe(pkg.version)
  })
})
describe('hidden edges and Inferred Path findings in the export', () => {
  // ext → db over a hidden-edge flow only, its Inferred Path finding on the flow, and one ordinary finding on db.
  const HIDDEN_DOC = doc({
    ledger: [
      ledgerEl({ id: 'db', name: 'DB', findings: [finding({ id: 'e1' })] }),
      ledgerEl({ id: 'h1', name: 'reused credential', type: 'DataFlow', findings: [finding({ id: 'ip1', score: 9.8, category: 'Inferred Path' })] }),
    ],
    modelGraph: {
      boundaries: [
        { id: 'edge', name: 'Edge', parentBoundaryId: null, planes: [], domains: [], conduits: [] },
        { id: 'core', name: 'Core', parentBoundaryId: null, planes: [], domains: [], conduits: [] },
      ],
      components: [
        { id: 'ext', name: 'Ext', type: 'external_entity', boundaryId: 'edge', crownJewel: false },
        { id: 'db', name: 'DB', type: 'store', boundaryId: 'core', crownJewel: true },
      ],
      flows: [{
        id: 'h1', name: 'reused credential', sourceId: 'ext', targetId: 'db', sensitivities: [], dataItemCount: 0,
        hiddenEdge: { kind: 'credential-reuse', tier: 'high', grantedPrivilege: 'admin' },
      }],
      dataNodes: [],
    },
    zoning: { findings: [], effectiveZones: {} },
  })

  it('the reachability rollup labels a jewel reached only via an inferred edge', () => {
    const out = JSON.parse(buildJsonExport(HIDDEN_DOC))
    expect(out.reachability.flowRoutes).toEqual([expect.objectContaining({
      jewel: 'DB', reachable: true, viaInferredEdge: true, onlyViaInferredEdge: true,
      inferredEdgeLabel: 'via inferred edge (high, grants admin)',
    })])
    expect(out.reachability.inferredOnlyCount).toBe(1)
  })

  it('boundary crossings set the hidden-edge flow apart and count it', () => {
    const out = JSON.parse(buildJsonExport(HIDDEN_DOC))
    expect(out.boundaryCrossings).toMatchObject({
      crossingFlows: 0,
      hiddenEdgeFlowsSetApart: 1,
      setApartFlows: [{ flowId: 'h1', flowName: 'reused credential', kind: 'credential-reuse' }],
    })
  })

  it('the coverage block leaves the Inferred Path exposure out of the grid and counts it', () => {
    const cov = coverage([
      exposure({ exposureId: 'e1', elementId: 'db', techniques: [technique('T1190')] }),
      exposure({ exposureId: 'ip1', elementId: 'h1', elementKind: 'DataFlow', techniques: [technique('T1078', undefined, [tier('DIRECT', 'PREVENT')])] }),
    ])
    const out = JSON.parse(buildJsonExport(HIDDEN_DOC, cov))
    expect(out.coverage.techniques.map((t) => t.techniqueId)).toEqual(['T1190'])
    expect(out.coverage.offGrid.inferredPathSetApart).toBe(1)
  })
})
