/**
 * analysis_overview over a test platform: which model it shows (asked, a linked local copy, or a question), the lines
 * within 24 by 80, and each part's own "not checked" or "not usable" state.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HiddenEdgeReadError, ModelExposureReadError } from '@dethernety/dt-core'
import { AnalysisOverviewTool, MODELS_LISTED, type OverviewPlatform } from '../analysis-overview.tool.js'
import { analysisOverviewTool, needsDataControls } from '../index.js'
import { TOOL_MANIFEST } from '../manifest.js'
import { exposureList, exposureRows, MODEL_ID, splitWithOutside } from '../../analysis/dossier/__tests__/fixtures.js'
import { createFindingSources } from '../../analysis/dossier/sources.js'
import { FindingsDocument } from '../../analysis/findings/document.js'
import { factDigests, factKey } from '../../analysis/findings/facts.js'
import { resetGraphPort, setGraphPort } from '../../analysis/graph/ports.js'
import { StubGraphPort } from '../../analysis/graph/stub.js'
import { clearReviewCache, type CandidateReader } from '../../analysis/review-state.js'
import { BANNER } from '../../analysis/render/fence.js'
import { OVERVIEW_LINES } from '../../analysis/render/overview.js'
import { widthOf } from '../../analysis/render/width.js'
import { kgAbsent, LOGIN_SENTENCE } from '../../triage/kg.js'
import { registerSecret } from '../../auth/redact.js'
import { GRAPH_REASON_MAX, RISKS_LISTED } from '../../analysis/overview.js'
import { failingRegister, riskRow } from '../../analysis/__tests__/risk-fixtures.js'
import { RISK_ROWS_MAX } from '../../analysis/risks.js'
import { CombinedGraphQLErrors } from '@apollo/client'

const PLATFORM = 'https://platform.example.test'
const CONTEXT = { debug: false, apolloClient: {} as never }
const LOADED = { status: 'loaded', contract: 1, moduleVersion: '0.2.0' } as const

function platform(over: Partial<OverviewPlatform> = {}): OverviewPlatform & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    exportModel: async (id) => { calls.push(`export ${id}`); return splitWithOutside() },
    listExposures: async (id) => { calls.push(`exposures ${id}`); return exposureList(exposureRows()) },
    kgProbe: async () => { calls.push('probe'); return { regime: 'kg_present' } },
    listModels: async () => { calls.push('models'); return [{ id: MODEL_ID, name: 'Shop' }, { id: 'model-2', name: 'Billing' }] },
    riskRegister: async () => [],
    ...over,
  }
}

const threeOpen: CandidateReader = async () => ({ candidates: [{}, {}, {}] }) as never

let root: string
let home: string | undefined
let fake: ReturnType<typeof platform>
let tool: AnalysisOverviewTool
const use = (p: ReturnType<typeof platform>, candidates: CandidateReader = threeOpen) => {
  fake = p
  tool = new AnalysisOverviewTool({ platform: () => fake, candidates, fingerprint: async () => null, projectRoot: () => root, baseDir: root })
}
const run = (input: Record<string, unknown> = { model_id: MODEL_ID }) => tool.run(input, CONTEXT)
const fits = (lines: string[]) => {
  expect(lines[0]).toBe(BANNER)
  expect(lines.length).toBeLessThanOrEqual(OVERVIEW_LINES)
  for (const l of lines) expect(widthOf(l), l).toBeLessThanOrEqual(80)
  expect(lines.join('\n')).toMatch(/^[\x20-\x7e\n]*$/)
}
/** The lines as one text, a wrapped line joined back, for phrases a wrap may split. */
const text = (r: { data?: { lines?: string[] } }) => (r.data?.lines ?? []).join(' ').replace(/\s+/g, ' ')
const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'overview-tool-')))
  home = process.env.HOME
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'overview-home-')))
  vi.stubEnv('DETHERNETY_URL', PLATFORM)
  setGraphPort(new StubGraphPort({ available: LOADED }))
  use(platform())
})
afterEach(() => {
  vi.unstubAllEnvs()
  resetGraphPort()
  clearReviewCache()
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = home
  fs.rmSync(root, { recursive: true, force: true })
})

/** A local copy of `modelId`, linked in the project's registry with the others given. */
function linkCopies(...copies: Array<[string, string]>): string[] {
  fs.mkdirSync(path.join(root, '.dethernety'), { recursive: true })
  fs.writeFileSync(path.join(root, '.dethernety', 'models.json'), JSON.stringify({ models: copies.map(([dir]) => ({ path: `models/${dir}` })) }))
  return copies.map(([dir, modelId]) => {
    const full = path.join(root, 'models', dir)
    fs.mkdirSync(path.join(full, '.dethereal'), { recursive: true })
    fs.writeFileSync(path.join(full, '.dethereal', 'sync.json'), JSON.stringify({ platform_model_id: modelId, platform_url: PLATFORM }))
    return full
  })
}

describe('analysis_overview: the contract', () => {
  it('stays within its manifest entry, and is served', () => {
    const entry = TOOL_MANIFEST.find((t) => t.name === 'analysis_overview')!
    expect(entry.unserved).toBeUndefined()
    expect(Object.keys(tool.inputSchema.shape).sort()).toEqual(Object.keys(entry.inputs ?? {}).sort())
  })

  it("is checked for the data items' controls before it runs: its export and exposure read select them", () => {
    expect(needsDataControls(analysisOverviewTool, {})).toBe(true)
  })
})

describe('analysis_overview: the model', () => {
  it('shows the model asked for, in at most 24 lines of 80 columns, and writes nothing', async () => {
    const before = listing(root)
    const r = await run()
    expect(r.success, r.error).toBe(true)
    fits(r.data.lines)
    expect(r.data).toMatchObject({
      model: { id: MODEL_ID, name: 'Shop', counts: { components: 5, boundaries: 2, flows: 5, data_items: 2 } },
      jewels: [{ id: 'db', name: 'Orders database' }],
      entry_points: [{ id: 'gw', name: 'API gateway' }],
      exposures: { pending: expect.any(Number), confirmed: expect.any(Number), disposed: expect.any(Number), stale: expect.any(Number) },
      hidden_edges: { accepted: 2, open: 3 },
      findings: null,
      graph: 'loaded',
      kg: 'kg_present',
      local: { state: 'none', dir: null },
    })
    expect(r.data.exposures.top_techniques[0]).toMatch(/^T\d{4}/)
    expect(r.data.questions.length).toBeGreaterThanOrEqual(2)
    expect(r.data).not.toHaveProperty('result_ref')
    expect(text(r)).toContain('Model: Shop')
    expect(text(r)).toContain('Hidden edges: 2 accepted | 3 candidates not reviewed')
    expect(text(r)).toContain('Local copy: none')
    expect(listing(root)).toEqual(before)
  })

  it('takes the one linked local copy when no model is named', async () => {
    const [dir] = linkCopies(['shop', MODEL_ID])
    const r = await run({})
    expect(r.success, r.error).toBe(true)
    expect(r.data.model.id).toBe(MODEL_ID)
    // Never pushed or pulled here: no content hash to compare.
    expect(r.data.local).toEqual({ state: 'cant_tell', dir })
    expect(text(r)).toContain("Local copy: linked: models/shop; can't tell whether it has edits not pushed")
    expect(fake.calls).not.toContain('models')
  })

  it('asks which model when none is named and none or several are linked: the linked copies first', async () => {
    const none = await run({})
    expect(none.data.codes).toEqual(['model_needed'])
    expect(none.data.models).toEqual([{ id: MODEL_ID, name: 'Shop', local_dir: null }, { id: 'model-2', name: 'Billing', local_dir: null }])
    fits(none.data.lines)

    const [, billing] = linkCopies(['shop', MODEL_ID], ['billing', 'model-2'])
    const several = await run({})
    expect(several.data.codes).toEqual(['model_needed'])
    expect(several.data.models.map((m: { id: string; local_dir: string | null }) => [m.id, m.local_dir !== null])).toEqual([['model-1', true], ['model-2', true]])
    expect(several.data.models[1].local_dir).toBe(billing)
  })

  it(`lists at most ${MODELS_LISTED} models, saying how many more there are`, async () => {
    const many = Array.from({ length: MODELS_LISTED + 4 }, (_, i) => ({ id: `m-${i}`, name: `Model ${i}` }))
    use(platform({ listModels: async () => many }))
    const r = await run({})
    expect(r.data.models).toHaveLength(MODELS_LISTED)
    expect(r.data.more).toBe(4)
  })

  it('refuses a local copy of another model, and a model the platform lacks', async () => {
    const [dir] = linkCopies(['shop', MODEL_ID])
    expect((await run({ model_id: 'model-2', directory_path: dir })).data.codes).toEqual(['model_mismatch'])
    use(platform({ listExposures: async () => { throw new ModelExposureReadError('model_not_found', 'no such model') } }))
    expect((await run()).data.codes).toEqual(['model_not_found'])
  })
})

describe('analysis_overview: what was not checked, never cut', () => {
  it('the exposures, at the read limits', async () => {
    use(platform({ listExposures: async () => { throw new ModelExposureReadError('read_timed_out', 'the read took too long') } }))
    const r = await run()
    expect(r.success, r.error).toBe(true)
    expect(r.data.exposures).toEqual({ not_checked: expect.any(String) })
    expect(text(r)).toContain('Exposures: not checked (')
    // The name still comes from the export.
    expect(r.data.model.name).toBe('Shop')
  })

  it('graph queries, when the module is absent or speaks another contract', async () => {
    setGraphPort(new StubGraphPort({ available: { status: 'module_not_loaded' } }))
    const absent = await run()
    expect(absent.data.graph).toBe('module_not_loaded')
    expect(text(absent)).toContain('Graph queries: not usable (module not loaded)')
    expect(absent.data.questions.join(' ')).not.toMatch(/reach|route|every route/i)

    setGraphPort(new StubGraphPort({ available: { status: 'incompatible', contract: 2, moduleVersion: '1.0.0' } }))
    const other = await run()
    expect(other.data).toMatchObject({ graph: 'incompatible', graph_contract: 2 })
    expect(text(other)).toContain('Graph queries: not usable (contract 2)')
  })

  it('the knowledge graph, each reason in its own words', async () => {
    const words = { module_not_loaded: 'module not loaded', not_entitled: 'not entitled', no_data: 'no knowledge-graph data' } as const
    for (const [reason, said] of Object.entries(words) as Array<[keyof typeof words, string]>) {
      use(platform({ kgProbe: async () => kgAbsent(reason) }))
      const r = await run()
      expect(r.data).toMatchObject({ kg: 'kg_absent', kg_reason: reason })
      expect(text(r)).toContain(`Knowledge graph: not available (${said})`)
    }
    use(platform({ kgProbe: async () => { throw new Error('boom') } }))
    const failed = await run()
    expect(failed.data.kg).toBe('unavailable')
    expect(text(failed)).toContain('Knowledge graph: not checked (the probe failed)')
  })

  it('the hidden-edge candidates, when the module is not loaded', async () => {
    use(platform(), async () => { throw new HiddenEdgeReadError('module_not_loaded', 'no module') })
    const r = await run()
    expect(r.data.hidden_edges).toEqual({ accepted: 2, open: null, open_reason: 'module not loaded' })
    expect(text(r)).toContain('candidates: not known (module not loaded)')
  })
})

describe('analysis_overview: the findings line', () => {
  it('counts the findings and those to recheck, by their freshness', async () => {
    const key = await factKey(true)
    const sources = createFindingSources(fake, async () => null)
    const facts = await sources.elementFacts(MODEL_ID, ['gw'])
    const entry = (rests: string, digests: Record<string, unknown> | null) => ({
      title: 't', category: 'exposure', claim: 'c', claim_class: 'local', evidence: [{ named_elements: [rests] }],
      rests_on: [{ id: rests, kind: 'element' }], facts: digests, model_fingerprint: null, exposure_ids: [], techniques: [],
      status: 'open', created: '2026-12-13T00:00:00.000Z', updated: '2026-12-13T00:00:00.000Z',
    })
    const rel = 'threat-analysis/shop/findings.yaml'
    const doc = FindingsDocument.create(MODEL_ID, rel)
    doc.add(entry('gw', { gw: factDigests(key.key!, MODEL_ID, 'gw', facts.get('gw')!) }))
    doc.add(entry('gone', null))
    fs.mkdirSync(path.join(root, 'threat-analysis', 'shop'), { recursive: true })
    fs.writeFileSync(path.join(root, rel), doc.toString())

    const r = await run()
    expect(r.data.findings).toEqual({ count: 2, to_recheck: 1, path: rel })
    expect(text(r)).toContain(`Findings: 2 (1 to recheck), ${rel}`)
  })

  it('counts only open and agreed findings toward the recheck', async () => {
    const rel = 'threat-analysis/shop/findings.yaml'
    const doc = FindingsDocument.create(MODEL_ID, rel)
    for (const status of ['open', 'agreed', 'addressed', 'withdrawn']) doc.add({ ...gone(), status })
    write(rel, doc.toString())
    expect((await run()).data.findings).toEqual({ count: 4, to_recheck: 2, path: rel })
  })

  it('shows no findings line and null when there is no findings file', async () => {
    const r = await run()
    expect(r.data.findings).toBeNull()
    expect(text(r)).not.toContain('Findings:')
  })

  it('never hides a findings file it could not read: two claiming the model', async () => {
    for (const slug of ['shop', 'shop-copy']) {
      const doc = FindingsDocument.create(MODEL_ID, `threat-analysis/${slug}/findings.yaml`)
      doc.add(gone())
      write(`threat-analysis/${slug}/findings.yaml`, doc.toString())
    }
    const r = await run()
    expect(r.data.findings).toEqual({ status: 'unreadable', reason: 'more than one findings file claims this model' })
    expect(text(r)).toContain('Findings: not checked (more than one findings file claims this model)')
    fits(r.data.lines)
  })

  it("never hides one that can't be parsed, though it may be this model's", async () => {
    write('threat-analysis/shop/findings.yaml', 'version: 1\nplatform_model_id: [unclosed\n')
    const r = await run()
    expect(r.data.findings).toEqual({ status: 'unreadable', reason: expect.stringContaining("threat-analysis/shop/findings.yaml can't be read") })
    expect(text(r)).toContain("Findings: not checked (threat-analysis/shop/findings.yaml can't be read")
  })

  it('says so without a project folder', async () => {
    tool = new AnalysisOverviewTool({ platform: () => fake, candidates: threeOpen, fingerprint: async () => null, projectRoot: () => null, baseDir: root })
    const r = await run()
    expect(r.data.findings).toEqual({ status: 'unreadable', reason: 'no project folder' })
    expect(text(r)).toContain('Findings: not checked (no project folder)')
  })

  it('says so when the facts the freshness needs could not be read', async () => {
    const rel = 'threat-analysis/shop/findings.yaml'
    const doc = FindingsDocument.create(MODEL_ID, rel)
    doc.add(gone())
    write(rel, doc.toString())
    use(platform({ listExposures: async () => { throw new ModelExposureReadError('read_timed_out', 'the read took too long') } }))
    const r = await run()
    expect(r.data.findings).toEqual({ status: 'unreadable', reason: 'the exposure read gave no result' })
    expect(text(r)).toContain('Findings: not checked (the exposure read gave no result)')
  })
})

describe('analysis_overview: refusal codes shared with the other analysis tools', () => {
  it('model_read_failed when the export fails, or the models to choose from cannot be listed', async () => {
    use(platform({ exportModel: async () => { throw new Error('the export failed') } }))
    expect((await run()).data.codes).toEqual(['model_read_failed'])
    use(platform({ listModels: async () => { throw new Error('the list failed') } }))
    expect((await run({})).data.codes).toEqual(['model_read_failed'])
  })
})

describe('analysis_overview: graph queries it could not check', () => {
  /** A graph port whose availability read fails with `error`. */
  const failing = (error: unknown) => {
    const port = new StubGraphPort({ available: LOADED })
    port.available = async () => { throw error }
    setGraphPort(port)
  }

  it('says so when the availability read fails, and gives the rest of the overview', async () => {
    failing(new TypeError('fetch failed'))
    const r = await run()
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ graph: 'not_checked', graph_reason: expect.stringContaining('fetch failed'), kg: 'kg_present' })
    expect(r.data).not.toHaveProperty('graph_contract')
    expect(text(r)).toContain('Graph queries: not checked (')
    expect(text(r)).toContain('fetch failed')
    // Only the questions an element or a technique answers, as without the module.
    expect(r.data.questions.join(' ')).not.toMatch(/reach|route|every route/i)
    expect(r.data.exposures).toMatchObject({ top_techniques: expect.any(Array) })
    expect(r.data.model.name).toBe('Shop')
    fits(r.data.lines)
  })

  it('a refused session reads as the knowledge graph reads it: not checked, the overview still given', async () => {
    failing(new CombinedGraphQLErrors({ errors: [{ message: 'Unauthorized', extensions: { code: 'UNAUTHENTICATED' } }] }))
    use(platform({ kgProbe: async () => { throw new Error(LOGIN_SENTENCE) } }))
    const r = await run()
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ kg: 'unavailable', graph: 'not_checked', graph_reason: LOGIN_SENTENCE })
    expect(text(r)).toContain('Knowledge graph: not checked')
    expect(text(r)).toContain('Graph queries: not checked (the platform refused this session.')
  })

  it('a module fault on the platform is named by its code', async () => {
    failing(new CombinedGraphQLErrors({ errors: [{ message: 'Internal server error', extensions: { code: 'MODULE_RESOLVER_TIMEOUT' } }] }))
    const r = await run()
    expect(r.data.graph_reason).toBe("the platform's graph-tools module failed (MODULE_RESOLVER_TIMEOUT)")
  })

  it('the reason is one line, redacted and capped', async () => {
    const secret = 'graph-test-bearer-0123456789abcdef'
    registerSecret(secret)
    failing(new Error(`refused Authorization: Bearer ${secret}\nat line two ${'x'.repeat(500)}`))
    const r = await run()
    const reason: string = r.data.graph_reason
    expect(reason).not.toContain(secret)
    expect(reason).toContain('[redacted]')
    expect(reason).not.toMatch(/[\r\n]/)
    expect(reason.length).toBeLessThanOrEqual(GRAPH_REASON_MAX)
    expect(r.data.lines.join('\n')).not.toContain(secret)
    fits(r.data.lines)
  })

  it("a fingerprint read that fails counts a whole-graph finding to recheck, and the overview is still given", async () => {
    const rel = 'threat-analysis/shop/findings.yaml'
    const doc = FindingsDocument.create(MODEL_ID, rel)
    doc.add({ ...gone(), rests_on: [{ id: 'gw', kind: 'element' }], claim_class: 'whole-graph', model_fingerprint: { rg1: `rg1:${'0'.repeat(64)}`, contract: 1, module_version: '0.2.0' } })
    fs.mkdirSync(path.join(root, 'threat-analysis', 'shop'), { recursive: true })
    fs.writeFileSync(path.join(root, rel), doc.toString())
    tool = new AnalysisOverviewTool({ platform: () => fake, candidates: threeOpen, fingerprint: async () => { throw new TypeError('fetch failed') }, projectRoot: () => root, baseDir: root })
    const r = await run()
    expect(r.success, r.error).toBe(true)
    expect(r.data.findings).toEqual({ count: 1, to_recheck: 1, path: rel })
    expect(r.data.graph).toBe('loaded')
  })
})

describe("analysis_overview: the platform's risk register", () => {
  it("names the open risks on the model's elements with the element, and counts every open risk", async () => {
    const register = vi.fn(async () => [
      riskRow({ refId: 'DT-S-1', eventText: 'order data read by an outsider', anchors: [['db']] }),
      riskRow({ refId: 'DT-S-2', anchors: [['gone-element']] }),
      riskRow({ refId: 'DT-S-3', status: 'closed', anchors: [['gw']] }),
    ])
    use(platform({ riskRegister: register }))
    const r = await run()
    expect(r.success, r.error).toBe(true)
    fits(r.data.lines)
    expect(register).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledWith(MODEL_ID)
    expect(text(r)).toContain(`Risks: 1 open on this model's elements: "DT-S-1" ("order data read by an outsider") on Orders database [db]`)
    expect(r.data.risks).toEqual({
      state: 'read',
      open_left_out: 0,
      open: 2,
      on_elements: [{ risk_id: expect.any(String), ref_id: 'DT-S-1', rev: 1, status: 'open', treatment: 'undecided', owner: null, event: 'order data read by an outsider', elements: [{ id: 'db', name: 'Orders database' }], more_elements: 0 }],
      more: 0,
    })
  })

  it("shows a risk on the first of the model's elements it anchors on, past an unknown id and an exposure id", async () => {
    use(platform({ riskRegister: async () => [riskRow({ refId: 'DT-S-9', eventText: 'gateway taken over', anchors: [['not-in-model'], ['x-user', 'gw'], ['db']] })] }))
    const r = await run()
    expect(text(r)).toContain(`Risks: 1 open on this model's elements: "DT-S-9" ("gateway taken over") on API gateway [gw]`)
    expect(r.data.risks.on_elements[0].elements).toEqual([{ id: 'gw', name: 'API gateway' }, { id: 'db', name: 'Orders database' }])
  })

  it('says the open risks a bounded read left out, so "none on its elements" is never taken as sure', async () => {
    // The oldest risk, the only one on an element, is the one the read leaves out.
    const rows = [riskRow({ anchors: [['db']] }), ...Array.from({ length: RISK_ROWS_MAX }, () => riskRow({ anchors: [['gone-element']] }))]
    use(platform({ riskRegister: async () => rows }))
    const r = await run()
    fits(r.data.lines)
    expect(text(r)).toContain(`Risks: ${RISK_ROWS_MAX + 1} open on this model, none on its elements`)
    expect(text(r)).toContain('Risks: 1 more open risks were not read; the lists may be short')
    expect(r.data.risks).toMatchObject({ state: 'read', open_left_out: 1, open: RISK_ROWS_MAX + 1, on_elements: [] })
  })

  it('says when risks are open on the model but none on its elements, and when none are open', async () => {
    use(platform({ riskRegister: async () => [riskRow({ anchors: [['gone-element']] })] }))
    expect(text(await run())).toContain('Risks: 1 open on this model, none on its elements')
    use(platform())
    const r = await run()
    expect(text(r)).toContain('Risks: none open on this model')
    expect(r.data.risks).toEqual({ state: 'read', open_left_out: 0, open: 0, on_elements: [], more: 0 })
  })

  it(`lists at most ${RISKS_LISTED} risks in its data and counts the rest`, async () => {
    use(platform({ riskRegister: async () => Array.from({ length: RISKS_LISTED + 3 }, () => riskRow({ anchors: [['db']] })) }))
    const r = await run()
    fits(r.data.lines)
    expect(r.data.risks.on_elements).toHaveLength(RISKS_LISTED)
    expect(r.data.risks.more).toBe(3)
    expect(text(r)).toContain(`Risks: ${RISKS_LISTED + 3} open on this model's elements`)
  })

  it('says a register it could not read is not checked, by its code, and gives the rest', async () => {
    for (const [code, reason] of [
      ['UNAUTHENTICATED', LOGIN_SENTENCE],
      ['FORBIDDEN', "your account may not read this model's risks"],
      ['NETWORK', 'NETWORK: the platform could not be reached'],
      ['GRAPHQL_VALIDATION_FAILED', 'GRAPHQL_VALIDATION_FAILED: the platform did not take the register read'],
    ] as const) {
      use(platform({ riskRegister: failingRegister(code) }))
      const r = await run()
      expect(r.success, r.error).toBe(true)
      fits(r.data.lines)
      expect(r.data.risks).toEqual({ state: 'not_checked', reason })
      expect(text(r)).toContain(`Risks: not checked (${reason}`)
      expect(text(r)).not.toContain('server-only text')
      expect(text(r)).toContain('Model: Shop')
      expect(r.data.graph).toBe('loaded')
    }
  })
})

/** A finding resting on an element the model no longer has: it always reads "evidence removed". */
function gone(): Record<string, unknown> {
  return {
    title: 't', category: 'exposure', claim: 'c', claim_class: 'local', evidence: [{ named_elements: ['gone'] }],
    rests_on: [{ id: 'gone', kind: 'element' }], facts: null, model_fingerprint: null, exposure_ids: [], techniques: [],
    status: 'open', created: '2026-12-13T00:00:00.000Z', updated: '2026-12-13T00:00:00.000Z',
  }
}

function write(rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
