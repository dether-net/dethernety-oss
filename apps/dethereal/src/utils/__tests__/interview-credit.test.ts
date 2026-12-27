/**
 * A model the interview built: C8 passes when every key part is done, even with nothing assessed; the quality score
 * and the surface report credit only what the interview recorded against its classes' concept rows, never a floor key
 * or a schema default; a refused record credits nothing and fails C8.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../project-root.js'
import { keyParts, loadGateInput } from '../gates.js'
import { conceptCredit } from '../interview-credit.js'
import { hashOf } from '../../interview/util.js'
import { validateModelTool } from '../../tools/validate-model.tool.js'
import { uncheckedRisks } from '../../interview/plan-kg/count.js'
import { RECORD_REL, serializeRecord, type InterviewRecord, type RecordValue } from '../../interview/record/schema.js'
import { gateModel, writeGateModel } from './fixtures/gate-model.js'

let root = ''
let dir = ''
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-credit-')))
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  dir = path.join(root, 'model')
  // The gate model carries every floor key, hardened: built from code it is credited in full. Its gateway class asks the
  // concept fields the older catalogue's API Gateway asks.
  const m = gateModel()
  Object.assign(m.classCache['cls-gateway']!.template.schema.properties, {
    global_auth_plugin_enabled: { type: 'boolean', default: false }, access_audit_trail_enabled: { type: 'boolean', default: false },
  })
  await writeGateModel(dir, m)
})
afterEach(async () => {
  resetProjectRoot()
  await fs.rm(root, { recursive: true, force: true })
})

const recorded = (value: RecordValue['value'], over: Partial<RecordValue> = {}): RecordValue => ({ basis: 'person', value, source: 'turn:t-1', written_by_server: true, ...over })
const record = (over: Partial<InterviewRecord> = {}): InterviewRecord => ({ version: 1, ids: [], values: {}, sidecar_sha256: null, ...over })
const writeRecord = (r: InterviewRecord | string) => fs.writeFile(path.join(dir, RECORD_REL), typeof r === 'string' ? r : serializeRecord(r))
const call = async (action: string) => {
  const r = await validateModelTool.run({ action, directory_path: dir }, { debug: false }) as { success: boolean; data?: any; error?: string }
  expect(r.success, r.error).toBe(true)
  return r.data
}

describe('the credit of a recorded value', () => {
  const modules = new Map([['cls-cache', { id: 'm', name: 'dethernety-general' }]])
  const cache = { id: 'C-1', classData: { id: 'cls-cache', name: 'Cache / In-Memory Store' } }

  // The file as the stubs leave it: each field at its schema default, the secure-false one included.
  const file = { default_user_unauthenticated: false, encrypted_at_rest: false, tls_only_transport: true, access_audit_trail_enabled: true }

  it('only a recorded value the model still holds, never a default; a secure false only when recorded', () => {
    const none = conceptCredit(record(), modules, () => file)
    expect([...none.credited(cache)]).toEqual([])
    expect([...none.carries(cache)].sort()).toEqual(['at_rest', 'authentication', 'monitoring', 'transit'])
    const told = conceptCredit(record({ values: { 'c-1': {
      default_user_unauthenticated: recorded(false),
      encrypted_at_rest: recorded(false),
      tls_only_transport: recorded(true, { quarantined: true }),
      access_audit_trail_enabled: recorded(true),
    } } }), modules, () => file)
    // Ids as the record folds them; a quarantined value credits nothing until the person restates it.
    expect([...told.credited(cache)].sort()).toEqual(['authentication', 'monitoring'])
    // Changed since in the editor (the record keeps what it recorded, marked edited; the file holds the edit).
    const edited = conceptCredit(record({ values: { 'c-1': { access_audit_trail_enabled: recorded(true, { edited: true }) } } }), modules, () => ({ ...file, access_audit_trail_enabled: false }))
    expect([...edited.credited(cache)]).toEqual([])
    // A class with no concept rows, or one whose module is not known, carries nothing.
    expect([...told.credited({ id: 'c-1', classData: { id: 'cls-x', name: 'Cache / In-Memory Store' } })]).toEqual([])
  })

  it('credits only the secure value the record holds: a hand edit over another recorded value, or over a clear, credits nothing', () => {
    // The file says the control is in place for every row; only what the record says decides.
    const secure = { ...file, tls_only_transport: true, access_audit_trail_enabled: true }
    const credited = (values: Record<string, RecordValue>) => [...conceptCredit(record({ values: { 'c-1': values } }), modules, () => secure).credited(cache)].sort()
    // Recorded false, the file hand-edited to true.
    expect(credited({ access_audit_trail_enabled: recorded(false, { source: 'answer:q_aaaaaaaaaaaaaaaa' }) })).toEqual([])
    // Cleared (null), then the file set to true by hand.
    expect(credited({ access_audit_trail_enabled: recorded(null, { basis: 'cleared', source: 'turn' }) })).toEqual([])
    // Edited in the editor to the secure value: the record holds the interview's other value, so nothing.
    expect(credited({ tls_only_transport: recorded(false, { edited: true }) })).toEqual([])
    // The secure value recorded, by value or by hash, is credited while the file holds it.
    expect(credited({ access_audit_trail_enabled: recorded(true), tls_only_transport: { basis: 'person', sha256: hashOf(true), source: 'turn:t-1', written_by_server: true } })).toEqual(['monitoring', 'transit'])
  })

  it('counts a row only while the class declares its field, and reads a transit choice from the schema', () => {
    const values = { 'c-1': { tls_only_transport: recorded(true), access_audit_trail_enabled: recorded(true), encryption_in_transit: recorded('required') } }
    const secure = { ...file, encryption_in_transit: 'required' }
    // The class no longer asks tls_only_transport; it asks the transit question as a choice.
    const templates = new Map([['cls-cache', {
      fields: ['access_audit_trail_enabled', 'encryption_in_transit'],
      schema: { encryption_in_transit: { type: 'string', enum: ['none', 'optional', 'required', 'unknown'] } },
    }]])
    const now = conceptCredit(record({ values }), modules, () => secure, templates)
    expect([...now.carries(cache)].sort()).toEqual(['monitoring', 'transit'])
    expect([...now.credited(cache)].sort()).toEqual(['monitoring', 'transit'])
    // An encrypted connection that accepts null or anonymous ciphers, where the class asks about them, earns nothing.
    const weak = conceptCredit(record({ values }), modules, () => ({ ...secure, cipher_policy: 'null_or_anonymous_accepted', min_version: 'tls1_2' }), templates)
    expect([...weak.credited(cache)]).toEqual(['monitoring'])
    // Without the class read, the table's rows as they are.
    expect([...conceptCredit(record({ values }), modules, () => secure).credited(cache)].sort()).toEqual(['monitoring', 'transit'])
  })

  it('credits an answered "required" on a mail flow, and not where it accepts null or anonymous ciphers', () => {
    const mail = { id: 'f-1', classData: { id: 'cls-mail', name: 'Mail Submission' } }
    const named = new Map([['cls-mail', { id: 'm', name: 'dethernety-general' }]])
    const templates = new Map([['cls-mail', {
      fields: ['encryption_in_transit', 'min_version', 'cipher_policy'],
      schema: { encryption_in_transit: { type: 'string', enum: ['none', 'optional', 'required', 'unknown'] } },
    }]])
    const credited = (now: Record<string, unknown>) =>
      [...conceptCredit(record({ values: { 'f-1': { encryption_in_transit: recorded('required') } } }), named, () => now, templates).credited(mail)]
    expect(credited({ encryption_in_transit: 'required' })).toEqual(['transit'])
    expect(credited({ encryption_in_transit: 'required', cipher_policy: 'null_or_anonymous_accepted', min_version: 'tls1_2' })).toEqual([])
  })
})

describe('C8, quality and coverage of a model the interview built', () => {
  it('everything not assessed: C8 passes, nothing is credited, the risks are left unchecked, all of it said', async () => {
    await writeRecord(record())
    const parts = keyParts(await loadGateInput(dir))
    const c8 = (await call('gates')).gate3.criteria.C8
    expect(c8).toMatchObject({ verdict: 'PASS', value: `${parts.length}/${parts.length} key parts done, ${parts.length} not assessed` })
    // The floor keys the files still hold credit nothing.
    expect((await call('quality')).factors.control_coverage_rate.value).toBe(0)
    const inferred = (await call('coverage')).inferred_coverage
    for (const c of ['authentication', 'encryption_transit', 'monitoring']) expect(inferred[c].covered, c).toBe(0)
    expect(inferred.authentication.total).toBeGreaterThan(0)
    const kg = { mode: 'kg' as const, byClass: new Map(parts.filter((p) => p.classId).map((p) => [p.classId!, [{ ruleId: 'r', kind: 'exposure' as const, groups: [[{ attribute: 'x', operator: 'is_true' }]] }]])) }
    expect(uncheckedRisks(kg, parts.map((p) => ({ id: p.id, classId: p.classId ?? null, attributes: {} })))).toBeGreaterThan(0)
  })

  /** Set fields in an element's attribute file, as the save writes an answer. */
  async function setFile(group: string, id: string, fields: Record<string, unknown>) {
    const file = path.join(dir, 'attributes', group, `${id}.json`)
    const doc = JSON.parse(await fs.readFile(file, 'utf8'))
    Object.assign(doc.attributes, fields)
    await fs.writeFile(file, JSON.stringify(doc, null, 2))
  }

  it('a recorded concept field the model holds credits its element, in the quality score and the surface rows', async () => {
    await setFile('components', 'c-gateway', { global_auth_plugin_enabled: true, access_audit_trail_enabled: true })
    await writeRecord(record({ values: { 'c-gateway': { global_auth_plugin_enabled: recorded(true), access_audit_trail_enabled: recorded(true) } } }))
    const inferred = (await call('coverage')).inferred_coverage
    expect(inferred.authentication.covered).toBe(1)
    expect(inferred.monitoring.covered).toBe(1)
    expect(inferred.authentication.missing).not.toContain('API gateway')
    expect((await call('quality')).factors.control_coverage_rate.value).toBeGreaterThan(0)
  })

  it('transit is credited on a flow whose recorded field the model holds, and not before it is recorded', async () => {
    await writeRecord(record())
    const missing: string[] = (await call('coverage')).inferred_coverage.encryption_transit.missing
    const input = await loadGateInput(dir)
    const flow = input.dataFlows.find((f) => f.classData?.id === 'cls-query' && missing.includes(f.name))!
    await setFile('dataFlows', flow.id, { flow_tls_encrypted: true })
    expect((await call('coverage')).inferred_coverage.encryption_transit.missing).toContain(flow.name)
    await writeRecord(record({ values: { [flow.id]: { flow_tls_encrypted: recorded(true) } } }))
    const after = (await call('coverage')).inferred_coverage.encryption_transit
    expect(after.missing).not.toContain(flow.name)
    expect(after.covered).toBe(1)
  })

  it('an open check on a field since edited in the editor holds nothing open', async () => {
    const parts = keyParts(await loadGateInput(dir))
    const p = parts.find((x) => x.classId)!
    await writeRecord(record({
      answers: [{ classId: p.classId!, field: 'waf_mode', elementId: p.id, verdict: 'open' }],
      values: { [p.id]: { waf_mode: recorded('block', { edited: true }) } },
    }))
    expect((await call('gates')).gate3.criteria.C8.verdict).toBe('PASS')
  })

  it('an open check fails C8 on its element, naming the fields', async () => {
    const parts = keyParts(await loadGateInput(dir))
    const p = parts.find((x) => x.classId)!
    await writeRecord(record({ answers: [{ classId: p.classId!, field: 'waf_mode', elementId: p.id, verdict: 'open' }] }))
    const c8 = (await call('gates')).gate3.criteria.C8
    expect(c8.verdict).toBe('FAIL')
    expect(c8.failing).toEqual([expect.objectContaining({ id: p.id, missing: ['waf_mode'] })])
  })

  it('a refused record fails C8 and credits nothing; it is never read as the floor keys', async () => {
    await writeRecord('{"version": 9}')
    expect((await call('gates')).gate3.criteria.C8).toMatchObject({ verdict: 'FAIL', value: expect.stringContaining('could not be read') })
    expect((await call('quality')).factors.control_coverage_rate.value).toBe(0)
    const inferred = (await call('coverage')).inferred_coverage
    expect(inferred.authentication.covered).toBe(0)
    expect(inferred.encryption_at_rest.total).toBeGreaterThan(0)
  })
})
