/**
 * The findings tool over the findings store, with the element facts and the fingerprint from a test double: no real
 * source exists yet, and the tool is not served.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FindingsTool } from '../findings.tool.js'
import { TOOL_MANIFEST, servedToolNames } from '../manifest.js'
import { clearResults, storeResult, type HeldResult } from '../../analysis/refs.js'
import { FindingsDocument } from '../../analysis/findings/document.js'
import { findingEntryCheck } from '../../analysis/findings/schema.js'
import type { ElementFacts } from '../../analysis/findings/facts.js'
import type { EvidenceProblem, FindingSources, ResultEvidence } from '../../analysis/findings/sources.js'
import { ModelExposureReadError } from '@dethernety/dt-core'
import { ManageFindingsTool } from '../manage-findings.tool.js'
import type { ModelFingerprint } from '../../analysis/findings/schema.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { RISK_ROWS_MAX, type RegisterRead } from '../../analysis/risks.js'
import { failingRegister, riskRow } from '../../analysis/__tests__/risk-fixtures.js'
import { LOGIN_SENTENCE } from '../../triage/kg.js'

const MODEL = 'model-0001'
const CONTEXT = { debug: false }
const realHome = process.env.HOME

/** A test double: element facts and a fingerprint the test sets, and evidence read from the held result as given. */
class FakeSources implements FindingSources {
  facts = new Map<string, ElementFacts | null>()
  fp: ModelFingerprint | null = { rg1: 'rg1:aaa', contract: 1, module_version: '1.0.0' }
  name: string | null = 'Shop'
  async modelName() {
    return this.name
  }
  evidenceOf(held: HeldResult, index: number | undefined): ResultEvidence | EvidenceProblem {
    const routes = (held.result as { routes: ResultEvidence[] }).routes
    if (routes.length > 1 && index === undefined) return { problem: 'this result has several routes: give the index', code: 'index_out_of_range' }
    const route = routes[index ?? 0]
    return route ?? { problem: 'no such route', code: 'index_out_of_range' }
  }
  async elementFacts(_m: string, ids: readonly string[]) {
    return new Map(ids.map((id) => [id, this.facts.has(id) ? this.facts.get(id)! : null]))
  }
  async fingerprint() {
    return this.fp
  }
}

const component = (controls: unknown = ['ctl-1'], exposures: unknown = ['exp-1']): ElementFacts => ({
  kind: 'component',
  values: { structure: 'zone-a', controls, monitoring: null, encryption_authentication: null, exposures },
})

const held = (move: string, routes: ResultEvidence[], fingerprint = 'rg1:aaa'): HeldResult => ({
  tool: 'analysis_graph', action: 'routes', move, params: { from: 'c-1' }, result: { routes }, fingerprint, contract: 1, moduleVersion: '1.0.0',
})
const route = (...ids: string[]): ResultEvidence => ({ restsOn: ids.map((id) => ({ id, kind: id.startsWith('f-') ? 'flow' : 'element' })), exposureIds: ['exp-1'], techniques: ['T1557'] })

let tmp: string
let repo: string
let sources: FakeSources
let tool: FindingsTool
let register: RegisterRead

const run = (input: Record<string, unknown>) => tool.run({ model_id: MODEL, ...input }, CONTEXT)
const add = (extra: Record<string, unknown> = {}) =>
  run({ action: 'add', category: 'weak-crossing', title: 'Cleartext hop', claim: 'The order flow is unencrypted.', element_ids: ['c-1'], ...extra })
const file = () => path.join(repo, 'threat-analysis', 'shop', 'findings.yaml')

beforeAll(() => {
  // The digest key lives in the home directory: never the real one here.
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-home-')))
})
afterAll(() => {
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = realHome
})
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-tool-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  sources = new FakeSources()
  sources.facts.set('c-1', component())
  sources.facts.set('c-2', component())
  sources.facts.set('f-1', { kind: 'flow', values: { structure: 'c-1>c-2', controls: null, monitoring: null, encryption_authentication: 'none', exposures: null } })
  register = async () => []
  tool = new FindingsTool({ sources: () => sources, register: () => (id) => register(id), baseDir: repo, now: () => new Date('2026-12-13T10:00:00Z') })
  clearResults()
})
afterEach(() => {
  resetProjectRoot()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('findings tool: served, with the platform as its sources', () => {
  it('is served', () => {
    expect(TOOL_MANIFEST.find((t) => t.name === 'findings')?.unserved).toBeUndefined()
    expect(servedToolNames()).toContain('findings')
  })

  it('refuses when its sources are not available', async () => {
    tool = new FindingsTool({ sources: () => 'the element facts are not available yet', register: () => async () => [] })
    const r = await add()
    expect(r.success).toBe(false)
    expect(r.data.codes).toEqual(['not_available'])
  })
})

describe('findings tool: add', () => {
  it('writes the first finding with the ignore rule, and says so', async () => {
    const r = await add({ recommendation: 'set encryption_in_transit on the flow', owner: 'platform team' })
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ finding_id: 'F-001', file: 'threat-analysis/shop/findings.yaml', claim_class: 'local', rests_on: 1 })
    expect(r.data.git_notice).toMatch(/now says not committed/)
    expect(fs.readFileSync(path.join(repo, 'threat-analysis', '.gitignore'), 'utf8')).toBeTruthy()
    const doc = FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck })
    expect(doc.problems).toEqual([])
    const entry = doc.entry('F-001')!.toJSON()
    expect(entry).toMatchObject({
      status: 'open', category: 'weak-crossing', evidence: [{ named_elements: ['c-1'] }], rests_on: [{ id: 'c-1', kind: 'element' }],
      model_fingerprint: null, created: '2026-12-13T10:00:00.000Z', owner: 'platform team',
    })
    expect(Object.keys(entry.facts['c-1']).sort()).toEqual(['controls', 'encryption_authentication', 'exposures', 'monitoring', 'structure'])
    expect(JSON.stringify(entry.facts)).not.toContain('ctl-1')
  })

  it('gives no git notice on a later add to the same file', async () => {
    await add()
    const r = await add({ title: 'Second' })
    expect(r.data.finding_id).toBe('F-002')
    expect(r.data.git_notice).toBeUndefined()
  })

  it('says so when the ignore file says committed, and leaves it as it is', async () => {
    fs.mkdirSync(path.join(repo, 'threat-analysis'), { mode: 0o700 })
    const committed = (await import('../../analysis/findings/gitignore.js')).ignoreRuleText('committed')
    fs.writeFileSync(path.join(repo, 'threat-analysis', '.gitignore'), committed)
    const r = await add()
    expect(r.data.git_notice).toMatch(/committed to git/)
    expect(fs.readFileSync(path.join(repo, 'threat-analysis', '.gitignore'), 'utf8')).toBe(committed)
  })

  it('records query evidence from the server-held result, never from the agent', async () => {
    const ref = storeResult(MODEL, held('1 reachability', [route('c-1', 'f-1', 'c-2'), route('c-2')]))
    const r = await add({ evidence: [{ result_ref: ref, index: 0 }], element_ids: undefined })
    expect(r.success, r.error).toBe(true)
    expect(r.data.claim_class).toBe('whole-graph')
    const entry = FindingsDocument.parse(fs.readFileSync(file())).entry('F-001')!.toJSON()
    expect(entry.evidence).toEqual([{ tool: 'analysis_graph', action: 'routes', move: '1 reachability', params: { from: 'c-1' }, index: 0 }])
    expect(entry.rests_on).toEqual([{ id: 'c-1', kind: 'element' }, { id: 'f-1', kind: 'flow' }, { id: 'c-2', kind: 'element' }])
    expect(entry.model_fingerprint).toEqual({ rg1: 'rg1:aaa', contract: 1, module_version: '1.0.0' })
    expect(entry.exposure_ids).toEqual(['exp-1'])
    expect(entry.techniques).toEqual(['T1557'])
  })

  it('refuses a result_ref this server does not hold for the model, a missing or wrong index, and mixed model states', async () => {
    const other = storeResult('model-0002', held('5', [route('c-1')]))
    expect((await add({ evidence: [{ result_ref: other }] })).data.codes).toEqual(['result_ref_unknown'])
    expect((await add({ evidence: [{ result_ref: 'r-0000000000000000' }] })).data.codes).toEqual(['result_ref_unknown'])
    const several = storeResult(MODEL, held('1', [route('c-1'), route('c-2')]))
    expect((await add({ evidence: [{ result_ref: several }] })).data.codes).toEqual(['index_out_of_range'])
    expect((await add({ evidence: [{ result_ref: several, index: 2 }] })).data.codes).toEqual(['index_out_of_range'])
    const a = storeResult(MODEL, held('5', [route('c-1')], 'rg1:aaa'))
    const b = storeResult(MODEL, held('5', [route('c-2')], 'rg1:bbb'))
    expect((await add({ evidence: [{ result_ref: a }, { result_ref: b }] })).data.codes).toEqual(['evidence_mixed'])
    expect(fs.existsSync(file())).toBe(false)
  })

  it('refuses a finding that would rest on more than 64 ids', async () => {
    const ids = Array.from({ length: 65 }, (_, i) => `c-x${i}`)
    for (const id of ids) sources.facts.set(id, component())
    const wide = storeResult(MODEL, held('2 reach', [route(...ids)]))
    expect((await add({ evidence: [{ result_ref: wide }], element_ids: undefined })).data.codes).toEqual(['evidence_too_wide'])
    const fits = storeResult(MODEL, held('2 reach', [route(...ids.slice(0, 64))]))
    expect((await add({ evidence: [{ result_ref: fits }], element_ids: undefined })).success).toBe(true)
  })

  const dossier = (routes: ResultEvidence[]): HeldResult => ({
    tool: 'analysis_dossier', action: 'hop', move: '6', params: { element_id: 'c-1' }, result: { routes }, fingerprint: null, contract: null, moduleVersion: null,
  })

  it('records a finding on dossier results alone as local, with no graph fingerprint', async () => {
    const ref = storeResult(MODEL, dossier([route('c-1')]))
    const r = await add({ evidence: [{ result_ref: ref }], element_ids: undefined })
    expect(r.success, r.error).toBe(true)
    expect(r.data.claim_class).toBe('local')
    expect(FindingsDocument.parse(fs.readFileSync(file())).entry('F-001')!.toJSON().model_fingerprint).toBeNull()
  })

  it('takes the fingerprint from the graph result beside a dossier result, and still refuses two graph states', async () => {
    const local = storeResult(MODEL, dossier([route('c-2')]))
    const graph = storeResult(MODEL, held('1', [route('c-1')], 'rg1:aaa'))
    const r = await add({ evidence: [{ result_ref: local }, { result_ref: graph }], element_ids: undefined })
    expect(r.success, r.error).toBe(true)
    expect(FindingsDocument.parse(fs.readFileSync(file())).entry('F-001')!.toJSON().model_fingerprint).toEqual({ rg1: 'rg1:aaa', contract: 1, module_version: '1.0.0' })
    const other = storeResult(MODEL, held('1', [route('c-1')], 'rg1:bbb'))
    expect((await add({ evidence: [{ result_ref: local }, { result_ref: graph }, { result_ref: other }], element_ids: undefined })).data.codes).toEqual(['evidence_mixed'])
  })

  describe('a result the model has moved on from', () => {
    /** Facts with values distinctive enough to find in a file: none may ever be written there. */
    const RAW = ['TLS 1.3', 'Datadog', 'Splunk', 'confidential', 'cls-https', 'oauth2']
    const rich = (controls = ['oauth2']): ElementFacts => ({
      kind: 'component',
      values: { structure: { class: 'cls-https', sensitivities: ['confidential'] }, controls, monitoring: ['Datadog', 'Splunk'], encryption_authentication: { tls: 'TLS 1.3' }, exposures: ['exp-1'] },
    })
    const heldDossier = (facts: HeldResult['facts']): HeldResult => ({
      tool: 'analysis_dossier', action: 'hop', move: '6', params: { element_id: 'c-1' }, result: { routes: [route('c-1')] },
      fingerprint: null, contract: null, moduleVersion: null, facts,
    })
    const cite = (ref: string) => add({ evidence: [{ result_ref: ref }], element_ids: undefined })

    beforeEach(() => {
      sources.facts.set('c-1', rich())
    })

    it('records a finding on a dossier answer whose facts still hold, and writes no raw fact value', async () => {
      const r = await cite(storeResult(MODEL, heldDossier({ byId: { 'c-1': rich() }, unread: [] })))
      expect(r.success, r.error).toBe(true)
      expect(r.warnings ?? []).toEqual([])
      const written = fs.readFileSync(file(), 'utf8')
      for (const value of RAW) expect(written, value).not.toContain(value)
      expect(written).toMatch(/[0-9a-f]{32}/)
    })

    it('refuses a dossier answer whose facts changed since, or whose element is gone from what it held', async () => {
      const changed = storeResult(MODEL, heldDossier({ byId: { 'c-1': rich(['mtls']) }, unread: [] }))
      expect((await cite(changed)).data.codes).toEqual(['result_stale'])
      const missing = storeResult(MODEL, heldDossier({ byId: {}, unread: [] }))
      expect((await cite(missing)).data.codes).toEqual(['result_stale'])
      expect(fs.existsSync(file())).toBe(false)
    })

    it('skips a category the answer could not read, and goes ahead with a warning when it held no facts', async () => {
      const unread = rich()
      const partial = storeResult(MODEL, heldDossier({ byId: { 'c-1': { ...unread, values: { ...unread.values, exposures: null } } }, unread: ['exposures'] }))
      const r = await cite(partial)
      expect(r.success, r.error).toBe(true)
      expect(r.warnings ?? []).toEqual([])
      const blind = await cite(storeResult(MODEL, heldDossier(null)))
      expect(blind.success, blind.error).toBe(true)
      expect(blind.warnings).toContain("Can't tell whether the model changed since this answer.")
    })

    it('refuses a graph answer computed on another state of the model, and goes ahead when the state cannot be read', async () => {
      sources.fp = { rg1: 'rg1:bbb', contract: 1, module_version: '1.0.0' }
      expect((await cite(storeResult(MODEL, held('1', [route('c-1')], 'rg1:aaa')))).data.codes).toEqual(['result_stale'])
      sources.fp = null
      const r = await cite(storeResult(MODEL, held('1', [route('c-1')], 'rg1:aaa')))
      expect(r.success, r.error).toBe(true)
      expect(r.warnings).toContain("Can't tell whether the model changed since this answer.")
    })
  })

  it('refuses an element the model no longer has', async () => {
    const r = await add({ element_ids: ['c-1', 'gone'] })
    expect(r.data).toMatchObject({ codes: ['unknown_element'], ids: ['gone'] })
  })

  it('refuses text that is not one bounded line of plain characters', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ title: 'two\nlines' }, 'title must be one line'],
      [{ title: 'x'.repeat(121) }, 'title is 121 characters; at most 120'],
      [{ claim: 'hidden' + String.fromCodePoint(0x202e) + 'text' }, 'claim holds an invisible or control character'],
      [{ owner: '   ' }, 'owner is empty'],
    ]
    for (const [extra, message] of cases) {
      const r = await add(extra)
      expect(r.data.codes, message).toEqual(['text_invalid'])
      expect(r.error).toBe(message)
    }
    expect(fs.existsSync(file())).toBe(false)
  })

  it('refuses a knowledge-graph term shown in this session, and passes remediation advice', async () => {
    tool = new FindingsTool({
      sources: () => sources, register: () => async () => [], baseDir: repo,
      shownTerms: () => ({ threatNames: new Set(['Adversary-in-the-Middle']), conditionKeys: new Set(['tls_termination_mode']), exposureNames: new Set(['Cleartext transport']) }),
    })
    expect((await add({ claim: 'pasted: kg:rule/x requires tls_termination_mode = none' })).data).toMatchObject({ codes: ['kg_term'], field: 'claim' })
    expect((await add({ note: 'an adversary in the middle could read it' })).data).toMatchObject({ codes: ['kg_term'], field: 'note' })
    const ok = await add({ recommendation: 'set encryption_in_transit on F-7 to clear Cleartext transport' })
    expect(ok.success, ok.error).toBe(true)
  })

  it('refuses input meant for another action, and an add without evidence', async () => {
    expect((await run({ action: 'list', title: 'x' })).error).toMatch(/applies only to 'add'/)
    expect((await run({ action: 'add', category: 'other', title: 't', claim: 'c' })).error).toMatch(/evidence\\?" is required for/)
    expect((await run({ action: 'add', category: 'other', title: 't', claim: 'c', element_ids: ['c-1'], severity: 'high' })).error).toMatch(/Invalid input/)
  })
})

describe('findings tool: list', () => {
  it('says there are none yet', async () => {
    const r = await run({ action: 'list' })
    expect(r.data).toMatchObject({ file: null, findings: [] })
  })

  it('reads each freshness state, the git line and the lines', async () => {
    await add({ element_ids: ['c-1'] })
    await add({ element_ids: ['c-2'], title: 'Second' })
    const whole = storeResult(MODEL, held('1', [route('f-1')]))
    await add({ evidence: [{ result_ref: whole }], element_ids: undefined, title: 'Third' })
    let r = await run({ action: 'list' })
    expect(r.data.findings.map((f: { freshness: string }) => f.freshness)).toEqual(['unchanged', 'unchanged', 'unchanged'])
    expect(r.data.git).toBe('not_committed')
    expect(r.data.lines.join('\n')).toContain('F-001')

    sources.facts.set('c-1', component(['ctl-2']))
    sources.facts.set('c-2', null)
    sources.fp = { rg1: 'rg1:bbb', contract: 1, module_version: '1.0.0' }
    r = await run({ action: 'list' })
    expect(r.data.findings.map((f: { freshness: string }) => f.freshness)).toEqual(['facts_changed', 'evidence_removed', 'structure_changed'])
    expect(r.data.to_recheck).toEqual(['F-001', 'F-002', 'F-003'])
  })

  it("reads can't tell without a usable key on this machine", async () => {
    await add()
    // A HOME inside the project: the key may not be used there.
    const home = process.env.HOME
    process.env.HOME = path.join(repo, 'home')
    try {
      const r = await run({ action: 'list' })
      expect(r.data.findings[0].freshness).toBe('cant_tell')
      const added = await add({ title: 'No key' })
      expect(added.success).toBe(true)
      expect(added.warnings?.[0]).toMatch(/No usable key on this machine \(key_in_project\)/)
      expect(FindingsDocument.parse(fs.readFileSync(file())).entry('F-002')!.toJSON().facts).toBeNull()
    } finally {
      process.env.HOME = home
    }
  })

  it('refuses a file edited by hand with a key outside the closed set, by line', async () => {
    await add()
    fs.writeFileSync(file(), fs.readFileSync(file(), 'utf8').replace('    status: open\n', '    status: open\n    kg_dump: x\n'))
    const r = await run({ action: 'list' })
    expect(r.success).toBe(false)
    expect(r.data.codes).toEqual(['unparsable'])
    expect((await add({ title: 'blocked' })).data.codes).toEqual(['unparsable'])
  })

  it('counts only open and agreed findings toward "to recheck"', async () => {
    await add()
    await add({ title: 'Second', element_ids: ['c-2'] })
    await add({ title: 'Third', element_ids: ['c-2'] })
    const manage = new ManageFindingsTool({ baseDir: repo })
    expect((await manage.run({ action: 'edit', model_id: MODEL, finding_id: 'F-002', status: 'agreed' }, CONTEXT)).success).toBe(true)
    expect((await manage.run({ action: 'drop', model_id: MODEL, finding_id: 'F-003' }, CONTEXT)).success).toBe(true)
    sources.facts.set('c-1', component(['ctl-2']))
    sources.facts.set('c-2', component(['ctl-9']))
    const r = await run({ action: 'list' })
    expect(r.data.findings.map((f: { freshness: string }) => f.freshness)).toEqual(['facts_changed', 'facts_changed', 'facts_changed'])
    expect(r.data.to_recheck).toEqual(['F-001', 'F-002'])
    expect(r.data.lines.join('\n')).toContain('2 to recheck: F-001 F-002')
  })

  it("names the element whose facts changed when the read gives its name, else shows its short id", async () => {
    await add()
    await add({ title: 'Second', element_ids: ['c-2'] })
    sources.facts.set('c-1', { ...component(['ctl-2']), name: 'Orders database' })
    sources.facts.set('c-2', component(['ctl-9']))
    const text = (await run({ action: 'list' })).data.lines.join('\n')
    expect(text).toContain('facts changed: Orders database [c-1] controls')
    expect(text).toContain('facts changed: c-2 controls')
  })

  it('still lists the findings when a platform read fails, each "not checked" with the reason', async () => {
    await add()
    sources.elementFacts = async () => {
      throw new ModelExposureReadError('model_too_large', 'the model is too large to read')
    }
    let r = await run({ action: 'list' })
    expect(r.success, r.error).toBe(true)
    expect(r.data.findings[0].freshness).toBe('not_checked')
    expect(r.data.lines.join(' ')).toContain('not checked (model too large)')
    expect(r.data.to_recheck).toEqual(['F-001'])
    sources.elementFacts = async () => {
      throw new Error('export failed: 502')
    }
    r = await run({ action: 'list' })
    expect(r.data.lines.join(' ')).toContain('not checked (model read failed)')
  })
})

describe("findings tool: list, the platform's risk register", () => {
  const text = (r: { data?: { lines?: string[] } }) => (r.data?.lines ?? []).join(' ').replace(/\s+/g, ' ')
  const riskLines = (r: { data?: { lines?: string[] } }) => (r.data?.lines ?? []).filter((l) => l.includes('open risks on its elements'))

  it('names the open risks on the elements each finding rests on, lists each once in the data, reading the register once', async () => {
    await add({ element_ids: ['c-1'] })
    await add({ element_ids: ['c-2'], title: 'Second' })
    await add({ element_ids: ['c-1'], title: 'Third' })
    sources.facts.set('c-1', { ...component(), name: 'Orders database' })
    const read = vi.fn(async () => [
      riskRow({ riskId: 'r-1', refId: 'DT-S-1', eventText: 'order data read by an outsider', anchors: [['exp-9', 'c-1']] }),
      riskRow({ riskId: 'r-2', refId: 'DT-S-2', status: 'closed', anchors: [['c-1']] }),
      riskRow({ riskId: 'r-3', refId: 'DT-S-3', anchors: [['c-9']] }),
    ])
    register = read
    const r = await run({ action: 'list' })
    expect(r.success, r.error).toBe(true)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(MODEL)
    expect(text(r)).toContain('F-001 open Cleartext hop')
    expect(text(r)).toContain('open risks on its elements: "DT-S-1" ("order data read by an outsider")')
    expect(riskLines(r)).toHaveLength(2)
    expect(r.data.risks).toEqual({
      state: 'read',
      open_left_out: 0,
      listed: {
        'r-1': { risk_id: 'r-1', ref_id: 'DT-S-1', rev: 1, status: 'open', treatment: 'undecided', owner: null, event: 'order data read by an outsider', elements: [{ id: 'c-1', name: 'Orders database' }], more_elements: 0 },
      },
    })
    expect(r.data.findings.map((f: { open_risks: unknown }) => f.open_risks)).toEqual([
      { risk_ids: ['r-1'], more: 0 },
      { risk_ids: [], more: 0 },
      { risk_ids: ['r-1'], more: 0 },
    ])
    expect(Object.keys(r.data).slice(0, 3)).toEqual(['file', 'lines', 'risks'])
  })

  it('names at most three per finding and counts the rest, in the lines and the data', async () => {
    await add({ element_ids: ['c-1'] })
    register = async () => Array.from({ length: 5 }, (_, i) => riskRow({ riskId: `r-${i}`, anchors: [['c-1']] }))
    const r = await run({ action: 'list' })
    expect(text(r)).toContain('and 2 more')
    expect(r.data.findings[0].open_risks).toEqual({ risk_ids: ['r-4', 'r-3', 'r-2'], more: 2 })
    expect(Object.keys(r.data.risks.listed)).toEqual(['r-4', 'r-3', 'r-2'])
  })

  it('shows no risk line under a decided finding, and still gives its risks in the data', async () => {
    await add({ element_ids: ['c-1'] })
    const manage = new ManageFindingsTool({ baseDir: repo })
    expect((await manage.run({ action: 'edit', model_id: MODEL, finding_id: 'F-001', status: 'addressed' }, CONTEXT)).success).toBe(true)
    register = async () => [riskRow({ riskId: 'r-1', anchors: [['c-1']] })]
    const r = await run({ action: 'list' })
    expect(riskLines(r)).toHaveLength(0)
    expect(r.data.findings[0]).toMatchObject({ status: 'addressed', open_risks: { risk_ids: ['r-1'], more: 0 } })
  })

  it("lists the findings when only the read of the risks' element names fails, those elements null", async () => {
    await add({ element_ids: ['c-1'] })
    const facts = sources.elementFacts.bind(sources)
    sources.elementFacts = async (m, ids) => {
      if (ids.includes('exp-9')) throw new Error('export failed: 502')
      return facts(m, ids)
    }
    register = async () => [riskRow({ riskId: 'r-1', anchors: [['exp-9', 'c-1']] })]
    const r = await run({ action: 'list' })
    expect(r.success, r.error).toBe(true)
    expect(r.data.findings[0]).toMatchObject({ freshness: 'unchanged', open_risks: { risk_ids: ['r-1'], more: 0 } })
    expect(r.data.risks.listed['r-1'].elements).toBeNull()
    expect(text(r)).toContain('open risks on its elements: "DT-S-')
  })

  it("reads no element names when no listed risk is on a finding's elements", async () => {
    await add({ element_ids: ['c-1'] })
    const spy = vi.spyOn(sources, 'elementFacts')
    register = async () => [riskRow({ anchors: [['c-9']] })]
    const r = await run({ action: 'list' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(r.data.risks.listed).toEqual({})
  })

  it('says a register it could not read, never as none, and still lists the findings', async () => {
    await add({ element_ids: ['c-1'] })
    for (const [code, line] of [
      ['GRAPHQL_VALIDATION_FAILED', 'Risks: not checked (GRAPHQL_VALIDATION_FAILED: the platform did not take the register read)'],
      ['UNAUTHENTICATED', `Risks: not checked (${LOGIN_SENTENCE}`],
      ['NETWORK', 'Risks: not checked (NETWORK: the platform could not be reached)'],
    ] as const) {
      register = failingRegister(code)
      const r = await run({ action: 'list' })
      expect(r.success, r.error).toBe(true)
      expect(text(r)).toContain(line)
      expect(text(r)).not.toContain('server-only text')
      expect(text(r)).toContain('F-001 open Cleartext hop')
      expect(r.data.findings[0]).toMatchObject({ id: 'F-001', freshness: 'unchanged', open_risks: null })
      expect(r.data.risks).not.toHaveProperty('listed')
      expect(r.data.lines.at(-2)).toMatch(/^Git: /)
    }
  })

  it('says a register that could not be made as not checked, and still lists the findings', async () => {
    await add({ element_ids: ['c-1'] })
    tool = new FindingsTool({
      sources: () => sources,
      register: () => {
        throw new Error('server-only text')
      },
      baseDir: repo,
    })
    const r = await run({ action: 'list' })
    expect(r.success, r.error).toBe(true)
    expect(r.data.risks).toEqual({ state: 'not_checked', reason: 'the risk register read failed with an unexpected error' })
    expect(text(r)).toContain('Risks: not checked (the risk register read failed with an unexpected error)')
    expect(text(r)).not.toContain('server-only text')
    expect(r.data.findings[0].open_risks).toBeNull()
  })

  describe('the risk a finding raised', () => {
    const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e'
    /** Records a risk on the n-th finding (1-based) as the raise does. */
    const raised = (n: number, ref = 'DT-S-251219-1', id = UUID) => {
      const parts = fs.readFileSync(file(), 'utf8').split('    status: ')
      parts[n] = parts[n]!.replace(/^(\w+)\n/, `$1\n    risk:\n      id: ${id}\n      ref_id: ${JSON.stringify(ref)}\n`)
      fs.writeFileSync(file(), parts.join('    status: '))
    }
    const raisedLines = (r: { data?: { lines?: string[] } }) => (r.data?.lines ?? []).filter((l) => l.includes('raised as risk'))

    it('shows the recorded risk from the register, whatever its status and the finding’s, with the rev an edit needs', async () => {
      await add({ element_ids: ['c-1'] })
      await add({ element_ids: ['c-2'], title: 'Second' })
      raised(1)
      sources.facts.set('c-1', { ...component(), name: 'Orders database' })
      const manage = new ManageFindingsTool({ baseDir: repo })
      expect((await manage.run({ action: 'drop', model_id: MODEL, finding_id: 'F-001' }, CONTEXT)).success).toBe(true)
      const closed = riskRow({ riskId: UUID, refId: 'DT-S-251219-1', status: 'closed', treatment: 'accept', owner: 'Ops team', rev: 3, eventText: 'order data read', anchors: [['c-1']] })
      closed.evidence[0]!.evidenceKey = 'element:c-1'
      register = async () => [closed]
      const r = await run({ action: 'list' })
      expect(r.success, r.error).toBe(true)
      // one line, wrapped at the width
      expect(raisedLines(r)).toHaveLength(1)
      expect(text(r)).toContain('F-001 withdrawn Cleartext hop unchanged raised as risk "DT-S-251219-1": closed, treatment accept, owner "Ops team" (rev 3)')
      expect(r.data.findings[0].risk).toEqual({
        risk_id: UUID,
        ref_id: 'DT-S-251219-1',
        state: 'held',
        risk: { risk_id: UUID, ref_id: 'DT-S-251219-1', rev: 3, status: 'closed', treatment: 'accept', owner: 'Ops team', event: 'order data read', elements: [{ id: 'c-1', name: 'Orders database' }], more_elements: 0 },
        evidence_not_on_risk: 0,
        on_none_of_its_elements: false,
        evidence_not_live: { dispositioned: 0, gone: 0 },
      })
      expect(r.data.findings[1].risk).toBeNull()
    })

    it("finds a closed recorded risk the bounded read would leave out, and never reads it as gone", async () => {
      await add({ element_ids: ['c-1'] })
      raised(1)
      // the register answers oldest first: the recorded risk, closed, is the oldest of more than the bounded read keeps
      register = async () => [
        riskRow({ riskId: UUID, refId: 'DT-S-251219-1', status: 'closed', anchors: [['c-1']] }),
        ...Array.from({ length: RISK_ROWS_MAX }, () => riskRow({ anchors: [['c-9']] })),
      ]
      const r = await run({ action: 'list' })
      expect(r.data.findings[0].risk).toMatchObject({ state: 'held', risk: { status: 'closed' } })
      expect(raisedLines(r)[0]).toContain('raised as risk "DT-S-251219-1": closed')
    })

    it("says a recorded risk this model's register does not hold, and one it could not read is not checked", async () => {
      await add({ element_ids: ['c-1'] })
      raised(1, 'DT-OLD-1')
      register = async () => [riskRow({ riskId: 'r-other', anchors: [['c-9']] })]
      let r = await run({ action: 'list' })
      // a model the platform doesn't know reads as an empty register too: never "deleted"
      expect(raisedLines(r)).toEqual(['       raised as risk "DT-OLD-1": not in this model\'s register'])
      expect(r.data.findings[0].risk).toEqual({ risk_id: UUID, ref_id: 'DT-OLD-1', state: 'gone' })
      register = failingRegister('NETWORK')
      r = await run({ action: 'list' })
      expect(raisedLines(r)).toEqual(['       raised as risk "DT-OLD-1": not checked'])
      expect(r.data.findings[0].risk).toEqual({ risk_id: UUID, ref_id: 'DT-OLD-1', state: 'not_checked' })
      expect(text(r)).toContain('Risks: not checked (NETWORK: the platform could not be reached)')
    })

    it("names the recorded risk once under its own finding, and still among another finding's open risks", async () => {
      await add({ element_ids: ['c-1'] })
      await add({ element_ids: ['c-1'], title: 'Second' })
      raised(1)
      register = async () => [
        riskRow({ riskId: UUID, refId: 'DT-S-251219-1', anchors: [['c-1']] }),
        riskRow({ riskId: 'r-2', refId: 'DT-S-2', anchors: [['c-1']] }),
      ]
      const r = await run({ action: 'list' })
      expect(raisedLines(r)).toHaveLength(1)
      expect(riskLines(r)).toHaveLength(2)
      expect(riskLines(r)[0]).toContain('open risks on its elements: "DT-S-2" (')
      expect(riskLines(r)[0]).not.toContain('DT-S-251219-1')
      expect(r.data.findings[0].open_risks).toEqual({ risk_ids: ['r-2'], more: 0 })
      // the second finding records no risk: the first one's is an open risk on its elements like any other
      // once on the first finding's raised line, once among the second's open risks (that line may wrap)
      expect(text(r).split('"DT-S-251219-1"')).toHaveLength(3)
      expect(text(r)).toMatch(/"DT-S-251219-1" \("event \d+"\)/)
      expect(r.data.findings[1].open_risks).toEqual({ risk_ids: ['r-2', UUID], more: 0 })
      expect(Object.keys(r.data.risks.listed).sort()).toEqual([UUID, 'r-2'].sort())
    })

    it("shows the register's text, and a stored reference, neutral and quoted", async () => {
      await add({ element_ids: ['c-1'] })
      raised(1, 'stored `ref`')
      const RLO = String.fromCodePoint(0x202e)
      register = async () => [riskRow({ riskId: UUID, refId: `DT"1${RLO}\`x\``, owner: `own\`er${RLO}`, anchors: [['c-1']] })]
      let r = await run({ action: 'list' })
      expect(text(r)).toContain(`raised as risk "DT\\"1?'x'": open, treatment undecided, owner "own'er?" (rev`)
      register = async () => []
      r = await run({ action: 'list' })
      expect(raisedLines(r)).toEqual(['       raised as risk "stored \'ref\'": not in this model\'s register'])
      expect(r.data.findings[0].risk.ref_id).toBe("stored 'ref'")
    })

    it("quotes the owner, so an owner's words can't read as the risk's revision", async () => {
      await add({ element_ids: ['c-1'] })
      raised(1)
      register = async () => [riskRow({ riskId: UUID, refId: 'DT-S-251219-1', owner: 'x (rev 1)', rev: 7, anchors: [['c-1']] })]
      expect(text(await run({ action: 'list' }))).toContain('owner "x (rev 1)" (rev 7)')
    })

    it('says no owner when the risk has none', async () => {
      await add({ element_ids: ['c-1'] })
      raised(1)
      register = async () => [riskRow({ riskId: UUID, refId: 'DT-S-251219-1', owner: null, rev: 0, anchors: [['c-1']] })]
      expect(text(await run({ action: 'list' }))).toContain('raised as risk "DT-S-251219-1": open, treatment undecided, no owner (rev 0)')
    })
  })

  it('says the open risks a bounded read left out', async () => {
    await add({ element_ids: ['c-1'] })
    register = async () => [riskRow({ anchors: [['c-1']] }), ...Array.from({ length: RISK_ROWS_MAX }, () => riskRow({ anchors: [['c-9']] }))]
    const r = await run({ action: 'list' })
    expect(text(r)).toContain('Risks: 1 more open risks were not read; the lists may be short')
    expect(r.data.risks).toEqual({ state: 'read', open_left_out: 1, listed: {} })
    expect(r.data.findings[0].open_risks).toEqual({ risk_ids: [], more: 0 })
  })
})

describe('findings tools: the shared refusals', () => {
  const PLATFORM = 'https://platform.example.test'
  /** A local copy in the project: linked to `sync` when given, never pushed otherwise. */
  const copy = (name: string, sync?: Record<string, string>) => {
    const dir = path.join(repo, 'models', name)
    fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
    if (sync) fs.writeFileSync(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify(sync))
    return dir
  }
  beforeEach(() => {
    vi.stubEnv('DETHERNETY_URL', PLATFORM)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('names the model from a linked copy, and refuses a copy of another model, one not pushed, and one of another platform', async () => {
    const shop = copy('shop', { platform_model_id: MODEL, platform_url: PLATFORM })
    const draft = copy('draft')
    const elsewhere = copy('elsewhere', { platform_model_id: MODEL, platform_url: 'https://other.example.test' })
    expect((await tool.run({ action: 'list', directory_path: shop }, CONTEXT)).success).toBe(true)
    const manage = new ManageFindingsTool({ baseDir: repo })
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ model_id: 'model-0002', directory_path: shop }, 'model_mismatch'],
      [{ directory_path: draft }, 'not_synced'],
      [{ directory_path: elsewhere }, 'other_platform'],
    ]
    for (const [which, code] of cases) {
      expect((await tool.run({ action: 'list', ...which }, CONTEXT)).data.codes, `findings ${code}`).toEqual([code])
      expect((await manage.run({ action: 'drop', finding_id: 'F-001', ...which }, CONTEXT)).data.codes, `manage_findings ${code}`).toEqual([code])
    }
  })

  it("refuses an add when a platform read fails, with the read's code, and writes nothing", async () => {
    sources.elementFacts = async () => {
      throw new ModelExposureReadError('read_timed_out', 'the read took too long')
    }
    expect((await add()).data.codes).toEqual(['read_timed_out'])
    sources.elementFacts = async () => {
      throw new Error('export failed: 502')
    }
    expect((await add()).data.codes).toEqual(['model_read_failed'])
    sources.elementFacts = FakeSources.prototype.elementFacts.bind(sources)
    sources.modelName = async () => {
      throw new ModelExposureReadError('bad_answer', 'the platform answer failed its checks')
    }
    expect((await add()).data.codes).toEqual(['bad_answer'])
    expect(fs.existsSync(file())).toBe(false)
  })
})
