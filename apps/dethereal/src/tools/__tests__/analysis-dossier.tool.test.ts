/**
 * The dossier's hop, exposure and technique actions over a test platform: paging and caps, the disposition case, the
 * knowledge graph's chain and evaluation (remembered for the term check, written nowhere), and the local join.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnalysisDossierTool, clearClassFields, DOSSIER_PAGE, type DossierPlatform } from '../analysis-dossier.tool.js'
import { TOOL_MANIFEST } from '../manifest.js'
import { clearResults, lookupResult, storeResult } from '../../analysis/refs.js'
import { FINGERPRINT, reachAnswer, routesAnswer } from '../../analysis/graph/__tests__/fixtures.js'
import type { Hop, Route, RoutesResult } from '../../analysis/graph/contract.js'
import { evidenceOf } from '../../analysis/dossier/evidence.js'
import { clearShown, shownTerms } from '../../analysis/dossier/kg-shown.js'
import { modelFacts, recordedFacts } from '../../analysis/dossier/facts.js'
import { exposureList, exposureRows, MODEL_ID, row, splitModel } from '../../analysis/dossier/__tests__/fixtures.js'
import { widthOf } from '../../analysis/render/width.js'
import { BANNER } from '../../analysis/render/fence.js'
import { kgAbsent, type RawKgRule } from '../../triage/kg.js'
import type { ModelExposureRow } from '@dethernety/dt-core'
import { failingRegister, riskRow } from '../../analysis/__tests__/risk-fixtures.js'
import { RISK_ROWS_MAX } from '../../analysis/risks.js'

const PLATFORM = 'https://platform.example.test'
const CONTEXT = { debug: false, apolloClient: {} as never }

const RULE: RawKgRule = {
  id: 'kg:rule:1', ruleId: 'r-1', name: 'Cleartext transport', kind: 'exposure', criticality: null, score: null, attackVector: null,
  conditionGroups: JSON.stringify([[{ attribute: 'authentication_type', operator: 'eq', value: 'oauth2' }, { attribute: 'kg_internal_flag', operator: 'eq', value: true }]]),
  mitreRefs: null,
  reads: [{ name: 'authentication_type', title: 'Authentication', category: null }],
  addresses: [{ id: 'kg:threat:1', slug: 'sniffing', name: 'Network sniffing', description: 'Reads traffic.', attackSurface: null, techniqueIds: ['T1040'], techniqueProvenance: null, derivedFrom: [] }],
}

function platform(over: Partial<DossierPlatform> = {}, rows: ModelExposureRow[] = exposureRows()): DossierPlatform & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    exportModel: async () => { calls.push('export'); return splitModel() },
    listExposures: async () => { calls.push('list'); return exposureList(rows) },
    exposureEvidence: async (id) => { calls.push(`evidence ${id}`); return { id, references: 'https://example.test/advisory', mitigationSuggestions: 'Use TLS.', detectionMethods: null, tags: ['network'] } },
    kgProbe: async () => { calls.push('probe'); return { regime: 'kg_present' } },
    kgRules: async (classId) => { calls.push(`rules ${classId}`); return [RULE] },
    classFields: async (classId, classType) => { calls.push(`fields ${classId} ${classType}`); return ['authentication_type'] },
    riskRegister: async () => [],
    ...over,
  }
}

let root: string
let tool: AnalysisDossierTool
let fake: ReturnType<typeof platform>
const run = (input: Record<string, unknown>) => tool.run({ model_id: MODEL_ID, ...input }, CONTEXT)
const use = (p: ReturnType<typeof platform>) => {
  fake = p
  tool = new AnalysisDossierTool({ platform: () => fake, projectRoot: () => root, baseDir: root })
}
const fits = (lines: string[]) => {
  expect(lines[0]).toBe(BANNER)
  for (const l of lines) expect(widthOf(l), l).toBeLessThanOrEqual(80)
  expect(lines.join('\n')).toMatch(/^[\x20-\x7e\n]*$/)
}
const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dossier-tool-')))
  vi.stubEnv('DETHERNETY_URL', PLATFORM)
  use(platform())
})
afterEach(() => {
  vi.unstubAllEnvs()
  clearResults()
  clearShown()
  clearClassFields()
  fs.rmSync(root, { recursive: true, force: true })
})

/** A linked local copy of the model, with its scope and discovery. */
function linkCopy(): string {
  const dir = path.join(root, 'models', 'shop')
  fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify({ platform_model_id: MODEL_ID, platform_url: PLATFORM }))
  fs.writeFileSync(path.join(dir, '.dethereal', 'scope.json'), JSON.stringify({ crown_jewel_elements: { 'Customer accounts': ['gw'] } }))
  fs.writeFileSync(path.join(dir, '.dethereal', 'discovery.json'), JSON.stringify({
    elements: [{ suggestedType: 'component', suggestedName: 'API gateway', sources: [{ file: 'gw/server.ts', line: 12 }, { file: '.env' }, { file: '../up.ts', line: 1 }] }],
  }))
  fs.mkdirSync(path.join(root, '.dethernety'))
  fs.writeFileSync(path.join(root, '.dethernety', 'models.json'), JSON.stringify({ models: [{ path: 'models/shop' }] }))
  return dir
}

describe('analysis_dossier: the contract', () => {
  it('stays within its manifest entry, and is served', () => {
    const entry = TOOL_MANIFEST.find((t) => t.name === 'analysis_dossier')!
    expect(entry.unserved).toBeUndefined()
    expect(entry.status).toBe('conformant')
    const keys = Object.keys((tool.inputSchema as unknown as { shape: Record<string, unknown> }).shape)
    expect(keys.sort()).toEqual(Object.keys(entry.inputs).sort())
  })

  it("asks for each action's subject, and takes no other action's", async () => {
    // The validation error lists the issues as JSON, so its quotes come escaped.
    const error = async (input: Record<string, unknown>) => (await tool.run(input, CONTEXT)).error?.replace(/\\"/g, '"')
    expect(await error({ model_id: MODEL_ID, action: 'hop' })).toContain('"element_id" is required')
    expect(await error({ model_id: MODEL_ID, action: 'exposure' })).toContain('"exposure_id" is required')
    expect(await error({ model_id: MODEL_ID, action: 'technique' })).toContain('"technique" is required')
    expect(await error({ model_id: MODEL_ID, action: 'technique', technique: 'T1040; rm' })).toContain('ATT&CK')
    expect(await error({ model_id: MODEL_ID, action: 'hop', element_id: 'gw', exposure_id: 'x-pend' })).toContain('"exposure_id" applies only')
    expect(await error({ model_id: MODEL_ID, action: 'exposure', exposure_id: 'x-pend', offset: 15 })).toContain('"offset" applies only')
    expect(await error({ action: 'hop', element_id: 'gw' })).toContain('"model_id" is required')
    expect(await error({ model_id: MODEL_ID, action: 'route', index: 0 })).toContain('"result_ref" is required')
    expect(await error({ model_id: MODEL_ID, action: 'route', result_ref: 'r-1' })).toContain('"index" is required')
    expect(await error({ model_id: MODEL_ID, action: 'elements' })).toContain('"element_ids" is required')
    expect(await error({ model_id: MODEL_ID, action: 'elements', element_ids: [] })).toContain('element_ids')
    expect(await error({ model_id: MODEL_ID, action: 'elements', element_ids: Array.from({ length: 13 }, (_, i) => `e${i}`) })).toContain('element_ids')
    expect(await error({ model_id: MODEL_ID, action: 'hop', element_id: 'gw', index: 0 })).toContain('"index" applies only')
    expect(await error({ model_id: MODEL_ID, action: 'route', result_ref: 'r-1', index: 0, element_ids: ['gw'] })).toContain('"element_ids" applies only')
  })
})

describe('analysis_dossier: hop', () => {
  const many = (): ModelExposureRow[] => Array.from({ length: 20 }, (_, i) => row({ id: `x-${String(i).padStart(2, '0')}`, name: `Exposure ${String(i).padStart(2, '0')}`, attackIds: ['T1040'], ...(i === 3 ? { createdBy: 'USER', lifecycle: 'confirmed' as const } : {}) }))

  it(`lists one element's exposures ${DOSSIER_PAGE} at a time, the header naming the page`, async () => {
    use(platform({}, many()))
    const first = await run({ action: 'hop', element_id: 'gw' })
    expect(first.success, first.error).toBe(true)
    expect(first.data.rows).toHaveLength(DOSSIER_PAGE)
    expect(first.data).toMatchObject({ total: 20, offset: 0, next_offset: DOSSIER_PAGE })
    expect(first.data.lines[2]).toBe('Move 6 exposures on API gateway [gw] | showing 15 of 20, pending first')
    fits(first.data.lines)
    const rest = await run({ action: 'hop', element_id: 'gw', offset: DOSSIER_PAGE })
    expect(rest.data.rows).toHaveLength(5)
    expect(rest.data.next_offset).toBeUndefined()
    expect(rest.data.lines[2]).toBe('Move 6 exposures on API gateway [gw] | showing 5 of 20 from 16, pending first')
    expect(rest.data.lines.join('\n')).toContain('created by a person')
    const past = await run({ action: 'hop', element_id: 'gw', offset: 40 })
    expect(past.data.rows).toEqual([])
  })

  it('holds the page as a citable result that rests on the element', async () => {
    const r = await run({ action: 'hop', element_id: 'gw' })
    const found = lookupResult(MODEL_ID, r.data.result_ref, { tool: 'analysis_dossier', actions: ['hop'] })
    expect(found.ok).toBe(true)
    if (!found.ok) return
    expect(found.held).toMatchObject({ move: '6', fingerprint: null, contract: null, moduleVersion: null, params: { element_id: 'gw', offset: 0 } })
    expect(r.data.lines.some((l: string) => l.startsWith('  1  ') && l.includes('[x-pend]'))).toBe(true)
    expect(evidenceOf(found.held, 1)).toEqual({ restsOn: [{ id: 'gw', kind: 'element' }], exposureIds: ['x-pend'], techniques: ['T1040', 'T1557.002'] })
  })

  it('a later page is cited by the row numbers its lines print', async () => {
    use(platform({}, many()))
    const rest = await run({ action: 'hop', element_id: 'gw', offset: DOSSIER_PAGE })
    const first = rest.data.rows[0].exposure_id as string
    const printed = rest.data.lines.find((l: string) => l.includes(`[${first}]`))
    expect(printed.startsWith(`  ${DOSSIER_PAGE + 1}  `)).toBe(true)
    const found = lookupResult(MODEL_ID, rest.data.result_ref, { tool: 'analysis_dossier', actions: ['hop'] })
    if (!found.ok) throw new Error('not held')
    expect(evidenceOf(found.held, DOSSIER_PAGE + 1)).toMatchObject({ exposureIds: [first] })
    expect(evidenceOf(found.held, 1)).toEqual({ problem: 'this result lists 5 exposures: give index 16 to 20, or none for all of them', code: 'index_out_of_range' })
  })

  it('marks a hidden-edge flow as inferred, reading the export and the exposures once each', async () => {
    expect(fake.calls).toEqual([])
    await run({ action: 'hop', element_id: 'gw' })
    expect([...fake.calls].sort()).toEqual(['export', 'list'])
    const r = await run({ action: 'hop', element_id: 'he1' })
    expect(r.data.lines.join('\n')).toContain('hidden-edge flow')
    const found = lookupResult(MODEL_ID, r.data.result_ref)
    expect(found.ok && evidenceOf(found.held, undefined)).toMatchObject({ restsOn: [{ id: 'he1', kind: 'inferred' }] })
  })

  it('says when an element has no exposures, and refuses one the model lacks', async () => {
    const empty = await run({ action: 'hop', element_id: 'db' })
    expect(empty.data.lines.join('\n')).toContain('no exposures on this element')
    const gone = await run({ action: 'hop', element_id: 'nope' })
    expect(gone.data.codes).toEqual(['unknown_element'])
  })

  it('holds the facts the page was computed on, for the element it rests on', async () => {
    const r = await run({ action: 'hop', element_id: 'gw' })
    const found = lookupResult(MODEL_ID, r.data.result_ref)
    expect(found.ok).toBe(true)
    if (!found.ok) return
    const rows = exposureRows().filter((x) => x.element.id === 'gw')
    expect(found.held.facts).toEqual({ byId: { gw: recordedFacts(modelFacts(splitModel()).get('gw')!, rows) }, unread: [] })
  })

  it('still answers when the export fails, holding no facts', async () => {
    use(platform({ exportModel: async () => { throw new Error('the export failed') } }))
    const r = await run({ action: 'hop', element_id: 'gw' })
    expect(r.success, r.error).toBe(true)
    const found = lookupResult(MODEL_ID, r.data.result_ref)
    expect(found.ok && found.held.facts).toBeNull()
  })

  it('passes on a typed read failure as its code', async () => {
    const { ModelExposureReadError } = await import('@dethernety/dt-core')
    use(platform({ listExposures: async () => { throw new ModelExposureReadError('read_timed_out', 'the read took too long') } }))
    expect((await run({ action: 'hop', element_id: 'gw' })).data.codes).toEqual(['read_timed_out'])
  })
})

describe('analysis_dossier: technique', () => {
  it(`lists the elements and flows with live exposures carrying it, at most ${DOSSIER_PAGE}`, async () => {
    const rows = Array.from({ length: 20 }, (_, i) => row({ id: `x-${i}`, attackIds: ['T1190.001'], element: { id: `c-${String(i).padStart(2, '0')}`, name: `Service ${String(i).padStart(2, '0')}`, kind: 'component', class: null } }))
    const list = exposureList(rows)
    list.elements.push(...rows.map((r) => ({ id: r.element.id, name: r.element.name, kind: 'component' as const })))
    use(platform({ listExposures: async () => list }))
    const r = await run({ action: 'technique', technique: 't1190' })
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ technique: 'T1190', total: 20, next_offset: DOSSIER_PAGE })
    expect(r.data.elements).toHaveLength(DOSSIER_PAGE)
    expect(r.data.lines[2]).toBe('Move 8 where T1190 applies | showing 15 of 20 elements and flows')
    fits(r.data.lines)
  })

  it('a later page is cited by the row numbers its lines print', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => row({ id: `x-${i}`, attackIds: ['T1190.001'], element: { id: `c-${String(i).padStart(2, '0')}`, name: `Service ${String(i).padStart(2, '0')}`, kind: 'component', class: null } }))
    const list = exposureList(rows)
    list.elements.push(...rows.map((r) => ({ id: r.element.id, name: r.element.name, kind: 'component' as const })))
    use(platform({ listExposures: async () => list }))
    const rest = await run({ action: 'technique', technique: 'T1190', offset: DOSSIER_PAGE })
    expect(rest.success, rest.error).toBe(true)
    const first = rest.data.elements[0].id as string
    const printed = rest.data.lines.find((l: string) => l.includes(`[${first}]`))
    expect(printed.startsWith(`  ${DOSSIER_PAGE + 1}  `)).toBe(true)
    const found = lookupResult(MODEL_ID, rest.data.result_ref, { tool: 'analysis_dossier', actions: ['technique'] })
    if (!found.ok) throw new Error('not held')
    expect(evidenceOf(found.held, DOSSIER_PAGE + 1)).toMatchObject({ restsOn: [{ id: first, kind: 'element' }] })
    expect(evidenceOf(found.held, 1)).toEqual({ problem: 'this result lists 5 elements: give index 16 to 20, or none for all of them', code: 'index_out_of_range' })
  })

  it('names the flows, and holds a result citable per element', async () => {
    const r = await run({ action: 'technique', technique: 'T1040' })
    expect(r.data.elements.map((e: { id: string }) => e.id)).toEqual(['gw', 'f1'])
    const found = lookupResult(MODEL_ID, r.data.result_ref, { tool: 'analysis_dossier', actions: ['technique'] })
    expect(found.ok && evidenceOf(found.held, 2)).toEqual({ restsOn: [{ id: 'f1', kind: 'flow' }], exposureIds: ['x-flow'], techniques: ['T1040'] })
    expect(found.ok && found.held.move).toBe('8')
    // The facts of every element listed, so any one cited is covered.
    expect(found.ok && Object.keys(found.held.facts?.byId ?? {})).toEqual(['gw', 'f1'])
  })

  it('says when no live exposure carries it', async () => {
    const r = await run({ action: 'technique', technique: 'T1078' })
    expect(r.data.elements.map((e: { id: string }) => e.id)).toEqual(['he1'])
    const none = await run({ action: 'technique', technique: 'T9999' })
    expect(none.data.lines.join('\n')).toContain('No live exposure carries T9999')
  })
})

describe('analysis_dossier: exposure', () => {
  it('gives the evidence, the disposition and the case; with no local copy, row 1', async () => {
    const r = await run({ action: 'exposure', exposure_id: 'x-conf' })
    expect(r.success, r.error).toBe(true)
    expect(r.data.exposure).toMatchObject({ id: 'x-conf', lifecycle: 'confirmed', disposition: { kind: 'AFFIRMED', by: 'ana' }, element: { id: 'gw', kind: 'component' } })
    expect(r.data.evidence).toMatchObject({ references: 'https://example.test/advisory', mitigation_suggestions: 'Use TLS.' })
    expect(r.data.case.row).toBe(1)
    expect(r.data.local).toBeNull()
    fits(r.data.lines)
  })

  it('with a linked local copy: the case of its row, the jewel reason and the locators that pass', async () => {
    linkCopy()
    const copy = await run({ action: 'exposure', exposure_id: 'x-copy' })
    expect(copy.data.case).toMatchObject({ row: 4, copy_of: 'x-copy is the live copy of x-sup; disposing it leaves neither live.' })
    const r = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(r.data.case.row).toBe(3)
    expect(r.data.local).toEqual({ jewel_reasons: ['Customer accounts'], locators: ['gw/server.ts:12'], locators_left_out: 2 })
    const text = r.data.lines.join('\n')
    expect(text).toContain('crown jewel: Customer accounts')
    expect(text).toContain('sources: gw/server.ts:12')
    expect(text).toContain('2 locators left out')
    fits(r.data.lines)
  })

  it('names the local copy given as directory_path, and refuses one of another model', async () => {
    const dir = linkCopy()
    const r = await tool.run({ action: 'exposure', exposure_id: 'x-sup', directory_path: dir }, CONTEXT)
    expect(r.data.case.row).toBe(5)
    const other = await run({ action: 'exposure', exposure_id: 'x-sup', model_id: 'model-9', directory_path: dir })
    expect(other.data.codes).toEqual(['model_mismatch'])
  })

  it('with the knowledge graph: the rule, its threats and its evaluation on the platform values, remembered and written nowhere', async () => {
    linkCopy()
    const before = listing(root)
    const r = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(r.data.knowledge_graph).toMatchObject({
      regime: 'kg_present', rule_found: true, rule: { ruleId: 'r-1', name: 'Cleartext transport' },
      threats: [{ slug: 'sniffing', name: 'Network sniffing', techniqueIds: ['T1040'] }],
      evaluation: { satisfied: [] },
    })
    expect(fake.calls).toContain('rules cls-gw')
    const shown = shownTerms(MODEL_ID)
    expect([...shown.threatNames]).toEqual(['Network sniffing'])
    expect([...shown.conditionKeys]).toEqual(['kg_internal_flag'])
    expect([...shown.exposureNames]).toEqual(['Cleartext transport'])
    expect(listing(root)).toEqual(before)
  })

  // A rule reading a field of the class the platform has no value for (as on a model never filled in locally), and one
  // of the knowledge graph's own.
  const UNANSWERED: RawKgRule = {
    ...RULE,
    conditionGroups: JSON.stringify([[{ attribute: 'tls_version', operator: 'eq', value: '1.0' }, { attribute: 'kg_internal_flag', operator: 'eq', value: true }]]),
  }

  it("counts the class's own fields as the element's, an unanswered one included, reading each class once", async () => {
    use(platform({ kgRules: async () => [UNANSWERED], classFields: async (classId, classType) => { fake.calls.push(`fields ${classId} ${classType}`); return ['authentication_type', 'tls_version'] } }))
    const first = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(first.data.knowledge_graph).toMatchObject({ rule_found: true })
    expect(first.warnings ?? []).toEqual([])
    expect([...shownTerms(MODEL_ID).conditionKeys]).toEqual(['kg_internal_flag'])
    await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(fake.calls.filter((c) => c.startsWith('fields '))).toEqual(['fields cls-gw component'])
  })

  it("falls back to the element's recorded attributes and the floor keys when its class can't be read, and warns", async () => {
    for (const unreadable of [async () => null, async () => { throw new Error('boom') }]) {
      clearShown()
      clearClassFields()
      use(platform({ kgRules: async () => [UNANSWERED], classFields: unreadable }))
      const r = await run({ action: 'exposure', exposure_id: 'x-pend' })
      expect(r.data.knowledge_graph).toMatchObject({ rule_found: true })
      expect([...shownTerms(MODEL_ID).conditionKeys].sort()).toEqual(['kg_internal_flag', 'tls_version'])
      expect(r.warnings).toEqual([expect.stringContaining("the fields of class cls-gw couldn't be read")])
    }
  })

  it('without the knowledge graph, or when it fails, says so and remembers nothing', async () => {
    use(platform({ kgProbe: async () => kgAbsent('not_entitled') }))
    const absent = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(absent.data.knowledge_graph).toMatchObject({ regime: 'kg_absent', reason: 'not_entitled' })
    use(platform({ kgRules: async () => { throw new Error('boom') } }))
    const failed = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(failed.data.knowledge_graph).toMatchObject({ regime: 'unavailable' })
    expect(failed.data.lines.join('\n')).toContain('knowledge graph: not checked')
    expect(shownTerms(MODEL_ID).threatNames.size).toBe(0)
  })

  it('refuses an exposure the model lacks, and holds a citable result', async () => {
    expect((await run({ action: 'exposure', exposure_id: 'nope' })).data.codes).toEqual(['exposure_not_found'])
    const r = await run({ action: 'exposure', exposure_id: 'x-flow' })
    const found = lookupResult(MODEL_ID, r.data.result_ref, { tool: 'analysis_dossier', actions: ['exposure'] })
    expect(found.ok && evidenceOf(found.held, undefined)).toEqual({ restsOn: [{ id: 'f1', kind: 'flow' }], exposureIds: ['x-flow'], techniques: ['T1040'] })
    const rows = exposureRows().filter((x) => x.element.id === 'f1')
    expect(found.ok && found.held.facts).toEqual({ byId: { f1: recordedFacts(modelFacts(splitModel()).get('f1')!, rows) }, unread: [] })
  })
})

/** Two routes over the fixture model: the gateway to the app over f1, and to the database over the hidden edge. */
function routesOverFixture(): RoutesResult {
  const result = routesAnswer()
  const into = (elementId: string, edge: { id: string; name: string; basis: 'flow' | 'inferred' }): Hop => {
    result.edges[edge.id] = { ...edge, sourceId: 'gw', targetId: elementId, sensitivities: [] }
    return {
      elementId,
      via: { basis: edge.basis, edgeIds: [edge.id], edgeCount: 1 },
      crossings: [{ op: 'EXIT', boundaryId: 'dmz' }, { op: 'ENTER', boundaryId: 'internal' }],
    }
  }
  const start: Hop = { elementId: 'gw', via: null, crossings: [] }
  const target = (targetId: string, route: Route) => ({
    targetId, outcome: 'route' as const, targetIsOrigin: false, shortestHops: 1, reachableOverFlows: route.basis === 'flows',
    routes: [route], bounds: { maxHops: 6, shown: 1, total: 1, ceilingHit: false, cutBySize: false },
  })
  result.edges = {}
  result.perTarget = [
    target('app', { basis: 'flows', hopCount: 1, passesThroughStandIn: false, hops: [start, into('app', { id: 'f1', name: 'Orders API', basis: 'flow' })] }),
    target('db', { basis: 'inferred', hopCount: 1, passesThroughStandIn: false, hops: [start, into('db', { id: 'he1', name: 'Hidden edge: gateway credentials', basis: 'inferred' })] }),
  ]
  return result
}

const GRAPH_PARAMS = { origins: 'external', targets: 'jewels' }
const graphRef = (result: unknown = routesOverFixture(), action = 'routes') =>
  storeResult(MODEL_ID, { tool: 'analysis_graph', action, move: '1', params: GRAPH_PARAMS, result, fingerprint: FINGERPRINT, contract: 1, moduleVersion: '0.1.0' })

const TOO_LARGE = 'the model is too large to read at once'

describe('analysis_dossier: route', () => {
  it('shows a route element by element, each hop with its edges and the boundaries it crosses', async () => {
    const r = await run({ action: 'route', result_ref: graphRef(), index: 1 })
    expect(r.success, r.error).toBe(true)
    const lines: string[] = r.data.lines
    fits(lines)
    const text = lines.join('\n')
    expect(lines[2]).toBe('Move 5 Route 1, 1 hop | API gateway [gw] to Orders database [db]')
    expect(text.replace(/\s+/g, ' ')).toContain('Attack path through hidden edge Hidden edge: gateway credentials [he1] (credential-reuse; not known whether reviewed)')
    expect(text.replace(/\s+/g, ' ')).toContain("Coverage is not checked per element: the platform's gap read leaves out the exposures of an element with a control.")
    expect(text).toMatch(/0 {2}API gateway \[gw\] {2}API Gateway\n {7}exposures: 1 pending, 3 confirmed, 1 disposed, 1 stale \| T1190 T1040/)
    expect(text.replace(/\s+/g, ' ')).toContain('controls assigned: 2 | coverage: not checked per element | monitoring: Datadog, Splunk')
    expect(text).toMatch(/-> HIDDEN EDGE Hidden edge: gateway credentials \[he1\]/)
    expect(text).toContain('EXIT DMZ [dmz]  ENTER Internal [internal]')
    expect(text).toContain('techniques T1078 T1021.001')
    expect(text).toContain('boundary exposures: DMZ [dmz] none; Internal [internal] none')
    expect(text).toMatch(/1 {2}Orders database \[db\] {2}Relational Database {2}CROWN JEWEL/)
    await expect(text).toMatchFileSnapshot('./goldens-dossier/route.txt')
  })

  it("shows a declared flow's values, a stand-in or empty value as not recorded", async () => {
    const r = await run({ action: 'route', result_ref: graphRef(), index: 0 })
    const text = r.data.lines.join('\n')
    expect(text).toMatch(/-> flow Orders API \[f1\] {2}exposures: 1 pending \| T1040/)
    expect(text).toContain('encryption: TLS 1.3  auth: not recorded')
    expect(text).toContain('sensitivity: confidential')
    expect(r.data.edges).toEqual([{ id: 'f1', kind: 'flow', exposures: { pending: 1, confirmed: 0, disposed: 0, stale: 0 } }])
  })

  it('returns the route, its elements, edges and boundaries as data, under move 5', async () => {
    const ref = graphRef()
    const r = await run({ action: 'route', result_ref: ref, index: 1 })
    expect(r.data).toMatchObject({
      model_id: MODEL_ID, move: 5, source: { result_ref: ref, index: 1 },
      route: { basis: 'inferred', hops: 1, path: ['gw', 'db'] },
      edges: [{ id: 'he1', kind: 'hidden', accepted: false }],
      boundaries: [{ id: 'dmz', exposures: { pending: 0 } }, { id: 'internal', exposures: { pending: 0 } }],
    })
    expect(r.data.elements.map((e: { id: string }) => e.id)).toEqual(['gw', 'db'])
    expect(r.data.elements[0]).toMatchObject({ class_name: 'API Gateway', crown_jewel: false, coverage: { assigned: 2 }, monitoring: ['Datadog', 'Splunk'] })
    expect(r.data.exposures_not_checked).toBeUndefined()
  })

  it('holds the route as one citable result, resting on its elements, edges and boundaries', async () => {
    const r = await run({ action: 'route', result_ref: graphRef(), index: 1 })
    const found = lookupResult(MODEL_ID, r.data.result_ref, { tool: 'analysis_dossier', actions: ['route'] })
    expect(found.ok).toBe(true)
    if (!found.ok) return
    // It keeps the graph state the route was computed on, and the question it came from, so a recheck can ask again.
    expect(found.held).toMatchObject({ move: '5', fingerprint: FINGERPRINT, contract: 1, moduleVersion: '0.1.0', params: { index: 1 } })
    expect((found.held.result as { source: unknown }).source).toEqual({ result_ref: r.data.source.result_ref, index: 1, action: 'routes', params: GRAPH_PARAMS })
    // The facts of every part it rests on, as they were when it was shown: a finding citing it later is checked against them.
    expect(Object.keys(found.held.facts!.byId)).toEqual(['gw', 'he1', 'dmz', 'internal', 'db'])
    expect(found.held.facts!.unread).toEqual([])
    expect(found.held.facts!.byId.he1).toMatchObject({ kind: 'hidden_flow' })
    const evidence = evidenceOf(found.held, undefined)
    expect(evidence).toMatchObject({
      restsOn: [{ id: 'gw', kind: 'element' }, { id: 'he1', kind: 'inferred' }, { id: 'dmz', kind: 'boundary' }, { id: 'internal', kind: 'boundary' }, { id: 'db', kind: 'element' }],
      exposureIds: ['x-pend', 'x-stale', 'x-user', 'x-conf', 'x-fp', 'x-edge'],
    })
    // The hidden edge's sub-technique is kept whole, as the graph module gave it.
    expect('techniques' in evidence && [...evidence.techniques].sort()).toEqual(['T1021.001', 'T1040', 'T1059', 'T1078', 'T1190', 'T1539', 'T1557.002'])
    expect(evidenceOf(found.held, 0)).toEqual(evidence)
    expect(evidenceOf(found.held, 1)).toEqual({ problem: 'this result is one route: cite it without an index', code: 'index_out_of_range' })
  })

  it('refuses an unknown ref, a result of another kind, and a route number past the last, before any read', async () => {
    expect((await run({ action: 'route', result_ref: 'r-0000000000000000', index: 0 })).data.codes).toEqual(['result_ref_unknown'])
    expect((await run({ action: 'route', result_ref: graphRef(reachAnswer(), 'reach'), index: 0 })).data.codes).toEqual(['result_ref_wrong_kind'])
    const hop = storeResult(MODEL_ID, { tool: 'analysis_dossier', action: 'hop', move: '6', params: {}, result: {}, fingerprint: null, contract: null, moduleVersion: null })
    expect((await run({ action: 'route', result_ref: hop, index: 0 })).data.codes).toEqual(['result_ref_wrong_kind'])
    const past = await run({ action: 'route', result_ref: graphRef(), index: 2 })
    expect(past.data).toMatchObject({ codes: ['index_out_of_range'], routes: 2 })
    expect(past.error).toContain('0 to 1')
    expect(fake.calls).toEqual([])
  })

  it('still shows the route when the exposure read fails, every count not checked with the reason', async () => {
    const { ModelExposureReadError } = await import('@dethernety/dt-core')
    use(platform({ listExposures: async () => { throw new ModelExposureReadError('model_too_large', 'too large') } }))
    const r = await run({ action: 'route', result_ref: graphRef(), index: 0 })
    expect(r.success, r.error).toBe(true)
    const text = r.data.lines.join('\n').replace(/\s+/g, ' ')
    expect(text).toContain(`Exposures: not checked (${TOO_LARGE}).`)
    expect(text).toContain(`0 API gateway [gw] API Gateway exposures: not checked (${TOO_LARGE})`)
    expect(text).toContain(`-> flow Orders API [f1] exposures: not checked (${TOO_LARGE})`)
    expect(text).toContain(`boundary exposures: DMZ [dmz] not checked (${TOO_LARGE})`)
    expect(r.data.exposures_not_checked).toBe(TOO_LARGE)
    expect(r.data.elements[0].exposures).toBeNull()
    const found = lookupResult(MODEL_ID, r.data.result_ref)
    expect(found.ok && evidenceOf(found.held, undefined)).toMatchObject({ exposureIds: [] })
    // The facts held say the exposures were not read, rather than holding none.
    expect(found.ok && found.held.facts).toMatchObject({ unread: ['exposures'], byId: { gw: { values: { exposures: null } } } })
  })

  it("refuses when the model can't be read, pointing to analysis_graph's own route lines", async () => {
    use(platform({ exportModel: async () => { throw new Error('the export failed') } }))
    const r = await run({ action: 'route', result_ref: graphRef(), index: 0 })
    expect(r.data.codes).toEqual(['model_read_failed'])
    expect(r.error).toContain("analysis_graph's route lines show the route itself")
  })

  it('refuses a route the model no longer holds as changed, naming what is gone', async () => {
    const result = routesOverFixture()
    result.perTarget[0]!.routes[0]!.hops[1]!.elementId = 'gone'
    const r = await run({ action: 'route', result_ref: graphRef(result), index: 0 })
    // The hop's flow f1 runs to the app, not to the element that is gone, so it no longer joins the hop either.
    expect(r.data).toMatchObject({ codes: ['model_changed'], missing: ['gone'], moved: ['f1'] })
    expect(r.error).toContain('Run the routes query again')
  })

  it('refuses a route whose flow was redrawn, or whose hidden-edge flow is gone, as changed', async () => {
    const redrawn = splitModel()
    redrawn.dataFlows[0]!.target = { id: 'db' }
    use(platform({ exportModel: async () => redrawn }))
    const moved = await run({ action: 'route', result_ref: graphRef(), index: 0 })
    expect(moved.data).toMatchObject({ codes: ['model_changed'], missing: [], moved: ['f1'] })
    expect(moved.error).toContain('f1 no longer joins its hop')

    const without = splitModel()
    without.dataFlows = without.dataFlows.filter((f) => f.id !== 'he1')
    use(platform({ exportModel: async () => without }))
    const gone = await run({ action: 'route', result_ref: graphRef(), index: 1 })
    expect(gone.data).toMatchObject({ codes: ['model_changed'], missing: ['he1'], moved: [] })
  })
})

describe('analysis_dossier: elements', () => {
  it('shows each element once, numbered, under move 6', async () => {
    const r = await run({ action: 'elements', element_ids: ['gw', 'db', 'gw', 'dmz'] })
    expect(r.success, r.error).toBe(true)
    fits(r.data.lines)
    const text = r.data.lines.join('\n')
    expect(r.data.lines[2]).toBe('Move 6 elements | 3 shown')
    expect(text).toMatch(/ {2}0 {2}API gateway \[gw\]/)
    expect(text).toMatch(/ {2}1 {2}Orders database \[db\] {2}Relational Database {2}CROWN JEWEL\n {7}exposures: none/)
    expect(text).toMatch(/ {2}2 {2}DMZ \[dmz\] {2}Network Zone/)
    expect(r.data).toMatchObject({ move: 6, elements: [{ id: 'gw' }, { id: 'db' }, { id: 'dmz', coverage: { assigned: 1 } }] })
    await expect(text).toMatchFileSnapshot('./goldens-dossier/elements.txt')
  })

  it('holds the elements as a citable list, one picked by its number', async () => {
    const r = await run({ action: 'elements', element_ids: ['app', 'dmz'] })
    const found = lookupResult(MODEL_ID, r.data.result_ref, { tool: 'analysis_dossier', actions: ['elements'] })
    expect(found.ok).toBe(true)
    if (!found.ok) return
    expect(found.held).toMatchObject({ move: '6', params: { element_ids: ['app', 'dmz'] } })
    expect(Object.keys(found.held.facts!.byId)).toEqual(['app', 'dmz'])
    expect(found.held.facts!.unread).toEqual([])
    expect(evidenceOf(found.held, 0)).toEqual({ restsOn: [{ id: 'app', kind: 'element' }], exposureIds: ['x-sup', 'x-copy'], techniques: ['T1557'] })
    expect(evidenceOf(found.held, 1)).toEqual({ restsOn: [{ id: 'dmz', kind: 'boundary' }], exposureIds: [], techniques: [] })
    expect(evidenceOf(found.held, 2)).toEqual({ problem: 'this result lists 2 elements: give index 0 to 1, or none for all of them', code: 'index_out_of_range' })
  })

  it('refuses ids the model lacks, and flows or data items, naming them', async () => {
    const unknown = await run({ action: 'elements', element_ids: ['gw', 'nope', 'gone'] })
    expect(unknown.data).toMatchObject({ codes: ['unknown_element'], ids: ['nope', 'gone'] })
    const flows = await run({ action: 'elements', element_ids: ['gw', 'f1', 'd1'] })
    expect(flows.data).toMatchObject({ codes: ['not_an_element'], ids: ['f1', 'd1'] })
    expect(flows.error).toContain("'hop' lists a flow's exposures")
  })

  it('marks every count not checked when the exposure read fails', async () => {
    const { ModelExposureReadError } = await import('@dethernety/dt-core')
    use(platform({ listExposures: async () => { throw new ModelExposureReadError('read_timed_out', 'slow') } }))
    const r = await run({ action: 'elements', element_ids: ['gw'] })
    expect(r.success, r.error).toBe(true)
    expect(r.data.lines.join('\n')).toContain('exposures: not checked (the exposure read timed out)')
    expect(r.data.exposures_not_checked).toBe('the exposure read timed out')
    const found = lookupResult(MODEL_ID, r.data.result_ref)
    expect(found.ok && found.held.facts).toMatchObject({ unread: ['exposures'], byId: { gw: { values: { exposures: null } } } })
  })
})

describe("analysis_dossier: the platform's risk register", () => {
  const onDb = () => riskRow({ refId: 'DT-S-1', eventText: 'order data read by an outsider', anchors: [['db']] })
  const onGwExposure = () => riskRow({ refId: 'DT-S-2', eventText: 'admin panel taken over', anchors: [['x-user', 'gw']] })
  const block = (r: { data?: { lines?: string[] } }) => (r.data?.lines ?? []).join(' ').replace(/\s+/g, ' ')

  it("names the open risks on a hop's element, with the risk data, and reads the register once", async () => {
    const register = vi.fn(async () => [onDb(), onGwExposure(), riskRow({ status: 'closed', anchors: [['db']] })])
    use(platform({ riskRegister: register }))
    const r = await run({ action: 'hop', element_id: 'db' })
    expect(r.success, r.error).toBe(true)
    fits(r.data.lines)
    expect(register).toHaveBeenCalledTimes(1)
    expect(block(r)).toContain('open risks: "DT-S-1" ("order data read by an outsider")')
    expect(block(r)).not.toContain('DT-S-2')
    expect(r.data.open_risks).toEqual({
      risks: [{ risk_id: expect.any(String), ref_id: 'DT-S-1', rev: 1, status: 'open', treatment: 'undecided', owner: null, event: 'order data read by an outsider', elements: [{ id: 'db', name: 'Orders database' }], more_elements: 0 }],
      more: 0,
    })
    expect(r.data.risks).toEqual({ state: 'read', open_left_out: 0 })
    expect(Object.keys(r.data).slice(0, 3)).toEqual(['model_id', 'lines', 'risks'])
  })

  it("names the open risks on the exposure's element under the exposure, and under each element in the technique's list", async () => {
    use(platform({ riskRegister: async () => [onGwExposure()] }))
    const exposure = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(block(exposure)).toContain('open risks on its element only: "DT-S-2" ("admin panel taken over")')
    expect(block(exposure)).not.toContain('carrying this exposure')
    expect(exposure.data.open_risks.risks.map((x: { ref_id: string }) => x.ref_id)).toEqual(['DT-S-2'])
    const technique = await run({ action: 'technique', technique: 'T1190' })
    fits(technique.data.lines)
    expect(block(technique)).toContain('open risks: "DT-S-2" ("admin panel taken over")')
    expect(technique.data.elements.find((e: { id: string }) => e.id === 'gw').open_risks.risks).toHaveLength(1)
  })

  it('under one exposure, marks the risks that carry it apart from those on its element only, and says what of their evidence is no longer live', async () => {
    const carrying = riskRow({ refId: 'DT-S-3', eventText: 'gateway abused', anchors: [['x-pend', 'gw']] })
    carrying.evidence = carrying.evidence.map((e) => ({ ...e, live: { state: 'dispositioned' as const, disposition: null } }))
    use(platform({ riskRegister: async () => [onGwExposure(), carrying] }))
    const exposure = await run({ action: 'exposure', exposure_id: 'x-pend' })
    expect(block(exposure)).toContain('open risks carrying this exposure: "DT-S-3" ("gateway abused"; 1 of its evidence dispositioned)')
    expect(block(exposure)).toContain('open risks on its element only: "DT-S-2" ("admin panel taken over")')
  })

  it('adds the line to an element block only when the element has open risks', async () => {
    use(platform({ riskRegister: async () => [onDb()] }))
    const r = await run({ action: 'elements', element_ids: ['db', 'gw'] })
    fits(r.data.lines)
    expect(r.data.lines.filter((l: string) => l.includes('open risks:'))).toHaveLength(1)
    expect(r.data.elements.map((e: { open_risks: { risks: unknown[] } }) => e.open_risks.risks.length)).toEqual([1, 0])
    const route = await run({ action: 'route', result_ref: graphRef(), index: 1 })
    expect(block(route)).toContain('open risks: "DT-S-1" ("order data read by an outsider")')
    expect(route.data.elements.map((e: { open_risks: { risks: unknown[] } }) => e.open_risks.risks.length)).toEqual([0, 1])
  })

  it('lists at most three risks per element in its data, as its line names, counting the rest', async () => {
    use(platform({ riskRegister: async () => Array.from({ length: 5 }, () => riskRow({ anchors: [['db']] })) }))
    const r = await run({ action: 'elements', element_ids: ['db'] })
    const [db] = r.data.elements
    expect(db.open_risks.risks).toHaveLength(3)
    expect(db.open_risks.more).toBe(2)
    expect(block(r)).toContain('and 2 more')
  })

  it('says the open risks a bounded read left out, in its lines and its data', async () => {
    use(platform({ riskRegister: async () => [riskRow({ anchors: [['db']] }), ...Array.from({ length: RISK_ROWS_MAX }, () => riskRow({ anchors: [['gw']] }))] }))
    const r = await run({ action: 'hop', element_id: 'db' })
    expect(r.data.lines.at(-2)).toBe('  Risks: 1 more open risks were not read; the lists may be short')
    expect(r.data.risks).toEqual({ state: 'read', open_left_out: 1 })
    expect(r.data.open_risks).toEqual({ risks: [], more: 0 })
  })

  it('ends with one line when the register is not checked, and gives the rest', async () => {
    for (const [code, line] of [
      ['GRAPHQL_VALIDATION_FAILED', 'Risks: not checked (GRAPHQL_VALIDATION_FAILED: the platform did not take the register read)'],
      ['NETWORK', 'Risks: not checked (NETWORK: the platform could not be reached)'],
      ['FORBIDDEN', "Risks: not checked (your account may not read this model's risks)"],
    ] as const) {
      use(platform({ riskRegister: failingRegister(code) }))
      for (const input of [{ action: 'hop', element_id: 'db' }, { action: 'elements', element_ids: ['db'] }, { action: 'route', result_ref: graphRef(), index: 1 }]) {
        const r = await run(input)
        expect(r.success, r.error).toBe(true)
        fits(r.data.lines)
        // The last lines before the fence closes, a long reason wrapped.
        expect(r.data.lines.slice(-4, -1).join(' ').replace(/\s+/g, ' ')).toContain(line)
        expect(r.data.lines.at(-2)).toMatch(/^ {2}/)
        expect(block(r)).not.toContain('server-only text')
        expect(block(r)).toContain('Orders database [db]')
        // Not read is never "none".
        const open = 'elements' in r.data ? r.data.elements.map((e: { open_risks: unknown }) => e.open_risks) : [r.data.open_risks]
        expect(open.every((x: unknown) => x === null)).toBe(true)
      }
    }
  })
})
