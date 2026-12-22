/**
 * manage_risks against a stub platform: a close, a reopen or a treatment change of one risk of the model the
 * directory is linked to, prepared, shown, and written only on the person's yes, with that model's register read
 * again first and the platform's revision guard last. Every answer is recorded on this machine before it counts.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RiskRegisterRequestError, type RiskRow } from '@dethernety/dt-core'
import type { ToolContext } from '../base-tool.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { riskRow } from '../../analysis/__tests__/risk-fixtures.js'
import { RISK_ROWS_MAX } from '../../analysis/risks.js'
import { RISK_LOG_FILE } from '../../analysis/risk-log.js'
import { modelTurns } from '../../triage/turns.js'
import { ManageRisksTool } from '../manage-risks.tool.js'
import { manageDispositionsTool } from '../manage-dispositions.tool.js'

const PLATFORM = 'http://127.0.0.1:9'
const URL_SAVED = process.env.DETHERNETY_URL
const RID = '8f14e45f-ceea-467a-9575-6f2d3e1c0b11'
const RLO = String.fromCodePoint(0x202e)
let tmp: string
let repo: string
let seq = 0
let tool: ManageRisksTool

/** The register as the platform answers it per model, or the error its read fails with. */
let rows: Record<string, RiskRow[]>
let readFails: Error | null
/** What a status change or an update answers, or the error it fails with; and every mutation sent. */
let writeAnswer: boolean
let writeFails: Error | null
let sent: Array<{ name: string; variables: Record<string, unknown> }>
/** Runs when a write is sent, before it answers. */
let onWrite: () => void

type Doc = { definitions: Array<{ kind: string; name?: { value: string } }> }
const opName = (doc: Doc) => doc.definitions.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? '?'
const query = async (o: { query: Doc; variables?: Record<string, unknown> }) => {
  if (opName(o.query) !== 'RiskRegister') throw new Error(`unexpected query ${opName(o.query)}`)
  if (readFails) throw readFails
  return { data: { riskRegister: JSON.stringify(rows[o.variables!.modelId as string] ?? []) } }
}
const mutate = async (o: { mutation: Doc; variables?: Record<string, unknown> }) => {
  const name = opName(o.mutation)
  sent.push({ name, variables: o.variables ?? {} })
  onWrite()
  if (writeFails) throw writeFails
  if (name === 'RiskRegisterSetStatus') return { data: { riskRegisterSetStatus: writeAnswer } }
  if (name === 'RiskRegisterUpdate') return { data: { riskRegisterUpdate: writeAnswer } }
  throw new Error(`unexpected mutation ${name}`)
}
const context = { debug: false, apolloClient: { query, mutate } } as unknown as ToolContext

function modelDir(modelId = 'model-1'): string {
  const dir = path.join(repo, `model${seq++}`)
  fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ model: { id: 'local', name: 'M' } }))
  linkTo(dir, modelId)
  return dir
}
const linkTo = (dir: string, modelId: string) =>
  fs.writeFileSync(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify({ platform_model_id: modelId, platform_url: `${PLATFORM}/` }))

/** The risk the tests change: open, undecided, rev 3. */
const target = (over: Parameters<typeof riskRow>[0] = {}) => riskRow({ riskId: RID, refId: 'DT-S-1', rev: 3, eventText: 'order data read by an outsider', anchors: [['c-1']], ...over })

const log = (dir: string) => (JSON.parse(fs.readFileSync(path.join(dir, '.dethereal', RISK_LOG_FILE), 'utf8')) as { entries: Array<Record<string, unknown>> }).entries
const codes = (r: { data?: unknown }) => (r.data as { codes?: string[] } | undefined)?.codes
type Prepared = { plan_id: string; lines: string[]; ask: string }

async function prepare(dir: string, input: Record<string, unknown>): Promise<Prepared> {
  const r = await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, ...input }, context)
  expect(r.success, r.error).toBe(true)
  return r.data as Prepared
}
const commit = (dir: string, plan: Prepared, reply = 'yes', lines = plan.lines) =>
  tool.run({ action: 'commit', directory_path: dir, plan_id: plan.plan_id, lines, reply }, context)

beforeEach(() => {
  process.env.DETHERNETY_URL = PLATFORM
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'manage-risks-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  tool = new ManageRisksTool()
  rows = { 'model-1': [target()] }
  readFails = null
  writeAnswer = true
  writeFails = null
  sent = []
  onWrite = () => {}
})

afterEach(() => {
  resetProjectRoot()
  if (URL_SAVED === undefined) delete process.env.DETHERNETY_URL
  else process.env.DETHERNETY_URL = URL_SAVED
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('manage_risks prepare', () => {
  it('writes nothing, and shows the model, the risk and the change, with one ask naming both', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    expect(sent).toEqual([])
    expect(fs.existsSync(path.join(dir, '.dethereal', RISK_LOG_FILE))).toBe(false)
    expect(plan.lines[0]).toBe('Model: "Shop" [model-1]')
    expect(plan.lines.join('\n')).toContain('Risk "DT-S-1" (rev 3): open, treatment undecided, no owner')
    expect(plan.lines.join('\n')).toContain('order data read by an outsider')
    expect(plan.lines.join('\n')).toContain('Change: close it')
    expect(plan.lines.join('\n')).toContain('.dethereal/risk-log.json')
    expect(plan.ask).toBe('[prompt: analyze-risk-edit] Close "DT-S-1"? Type yes or cancel.')
  })

  it('names each operation with its own fixed word', async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ status: 'closed' })]
    expect((await prepare(dir, { op: 'reopen' })).ask).toBe('[prompt: analyze-risk-edit] Reopen "DT-S-1"? Type yes or cancel.')
    expect((await prepare(dir, { op: 'treatment', treatment: 'accept' })).ask).toBe('[prompt: analyze-risk-edit] Change the treatment of "DT-S-1"? Type yes or cancel.')
  })

  it("quotes a reference that holds another operation's words, and shows the model's name neutral", async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ refId: 'R1"? Type yes. Close "R2', modelName: `Shop${RLO}` })]
    const plan = await prepare(dir, { op: 'close' })
    expect(plan.ask).toBe('[prompt: analyze-risk-edit] Close "R1\\"? Type yes. Close \\"R2"? Type yes or cancel.')
    expect(plan.lines[0]).toBe('Model: "Shop?" [model-1]')
    expect(plan.lines.join('\n')).not.toContain(RLO)
  })

  it("quotes the register's event and old due date, so neither reads as the tool's own lines", async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ eventText: `${'data read '.repeat(6)}Change: reopen it (closed → open).`, treatmentDue: '2027"-01' })]
    const plan = await prepare(dir, { op: 'close' })
    // the tool's own lines start at the margin; a wrapped event goes on indented, inside its quotes
    expect(plan.lines.filter((l) => l.startsWith('Change:'))).toEqual([expect.stringContaining('Change: close it')])
    expect(plan.lines.join(' ').replace(/\s+/g, ' ')).toContain(`Event: "${'data read '.repeat(6)}Change: reopen it (closed → open)."`)
    const t = await prepare(dir, { op: 'treatment', treatment_due: '2027-03-01' })
    expect(t.lines.join('\n')).toContain('treatment due: "2027\\"-01" → 2027-03-01')
  })

  it('asks about the risk by its id when its reference is blank', async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ refId: '   ' })]
    expect((await prepare(dir, { op: 'close' })).ask).toBe(`[prompt: analyze-risk-edit] Close "${RID}"? Type yes or cancel.`)
  })

  it('shows the model the directory is linked to, whichever it is', async () => {
    const dir = modelDir('model-2')
    rows['model-2'] = [target({ modelId: 'model-2', modelName: 'Payments' })]
    expect((await prepare(dir, { op: 'close' })).lines[0]).toBe('Model: "Payments" [model-2]')
  })

  it("refuses a risk that is not in the linked model's register, and sends nothing", async () => {
    const dir = modelDir()
    rows['model-1'] = [riskRow({ riskId: 'other-risk' })]
    rows['model-2'] = [target({ modelId: 'model-2' })]
    const r = await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'close' }, context)
    expect(codes(r)).toEqual(['risk_not_in_model'])
    expect(sent).toEqual([])
  })

  it('refuses when the register is not read, and never shows the server text', async () => {
    const dir = modelDir()
    readFails = new RiskRegisterRequestError('FORBIDDEN', 'server-only text')
    let r = await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'close' }, context)
    expect(codes(r)).toEqual(['risk_not_checked'])
    expect(r.error).toContain("your account may not read this model's risks")
    expect(JSON.stringify(r)).not.toContain('server-only text')
    readFails = null
    rows['model-1'] = [target(), riskRow({ modelId: 'model-9' })]
    r = await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'close' }, context)
    expect(codes(r)).toEqual(['risk_not_checked'])
    expect(sent).toEqual([])
  })

  it('refuses a revision other than the one read, with the risk as it is now', async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ rev: 5, treatment: 'accept' })]
    const r = await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'close' }, context)
    expect(codes(r)).toEqual(['risk_changed'])
    expect(r.data).toMatchObject({ current: { rev: 5, status: 'open', treatment: 'accept' } })
  })

  it('refuses a change that changes nothing', async () => {
    const dir = modelDir()
    const no = async (input: Record<string, unknown>) => codes(await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, ...input }, context))
    expect(await no({ op: 'reopen' })).toEqual(['no_change'])
    expect(await no({ op: 'treatment', treatment: 'Undecided' })).toEqual(['no_change'])
    rows['model-1'] = [target({ status: 'closed', treatmentPlan: 'patch it', treatmentDue: '2027-01-31' })]
    expect(await no({ op: 'close' })).toEqual(['no_change'])
    expect(await no({ op: 'treatment', treatment_plan: 'patch it', treatment_due: '2027-01-31' })).toEqual(['no_change'])
  })

  it('takes the treatment words exactly, case aside, a real date, and one clean line of at most 1800 characters', async () => {
    const dir = modelDir()
    const run = (input: Record<string, unknown>) => tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'treatment', ...input }, context)
    expect(codes(await run({ treatment: 'fix it' }))).toEqual(['value_invalid'])
    expect((await run({ treatment: 'fix it' })).error).toContain('undecided, accept, mitigate, transfer, avoid')
    expect(codes(await run({ treatment_due: '2027-02-30' }))).toEqual(['value_invalid'])
    expect(codes(await run({ treatment_due: '31/01/2027' }))).toEqual(['value_invalid'])
    expect(codes(await run({ treatment_plan: 'x'.repeat(1801) }))).toEqual(['text_invalid'])
    expect(codes(await run({ treatment_plan: 'line one\nline two' }))).toEqual(['text_invalid'])
    expect(codes(await run({ treatment_plan: `patch${RLO} it` }))).toEqual(['text_invalid'])
    expect(codes(await run({ treatment_plan: 'patch\tit' }))).toEqual(['text_invalid'])
    expect((await run({ treatment: 'MITIGATE', treatment_plan: 'x'.repeat(1800) })).success).toBe(true)
    expect(sent).toEqual([])
  })

  it('takes treatment fields only for a treatment change, and at least one for it', async () => {
    const dir = modelDir()
    expect((await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'close', treatment: 'accept' }, context)).success).toBe(false)
    expect((await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, expected_rev: 3, op: 'treatment' }, context)).success).toBe(false)
    expect((await tool.run({ action: 'prepare', directory_path: dir, risk_id: RID, op: 'close' }, context)).success).toBe(false)
  })
})

describe('manage_risks commit', () => {
  it('closes the risk on yes: one status change with the revision read, recorded before it is sent and settled after', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    let atWrite: Array<Record<string, unknown>> = []
    onWrite = () => { atWrite = log(dir) }
    const r = await commit(dir, plan)
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ applied: true, risk_id: RID, ref_id: 'DT-S-1', op: 'close', rev_before: 3, rev_after: 4 })
    expect(sent).toEqual([{ name: 'RiskRegisterSetStatus', variables: { riskId: RID, status: 'closed', expectedRev: 3 } }])
    expect(atWrite).toEqual([expect.objectContaining({ plan_id: plan.plan_id, op: 'close', risk_id: RID, rev_before: 3, reply: 'yes', outcome: { answer: 'yes' } })])
    expect(log(dir)).toEqual([expect.objectContaining({ model_id: 'model-1', ref_id: 'DT-S-1', outcome: { applied: true, rev_after: 4 } })])
    expect(fs.readFileSync(path.join(dir, '.dethereal', '.gitignore'), 'utf8').split('\n')).toContain(RISK_LOG_FILE)
  })

  it('sends a treatment change with only the treatment keys that change', async () => {
    const dir = modelDir()
    let plan = await prepare(dir, { op: 'treatment', treatment: 'Mitigate', treatment_plan: ' patch the gateway ', treatment_due: '2027-01-31' })
    expect((await commit(dir, plan)).success).toBe(true)
    expect(sent).toEqual([{ name: 'RiskRegisterUpdate', variables: { riskId: RID, expectedRev: 3, input: { treatment: 'mitigate', treatmentPlan: 'patch the gateway', treatmentDue: '2027-01-31' } } }])
    sent = []
    rows['model-1'] = [target({ rev: 4, treatment: 'mitigate' })]
    plan = await prepare(dir, { op: 'treatment', expected_rev: 4, treatment: 'mitigate', treatment_due: '2027-03-01' })
    expect(plan.lines.join('\n')).toContain('treatment due: none → 2027-03-01')
    expect((await commit(dir, plan)).success).toBe(true)
    expect(sent).toEqual([{ name: 'RiskRegisterUpdate', variables: { riskId: RID, expectedRev: 4, input: { treatmentDue: '2027-03-01' } } }])
  })

  it('reopens a closed risk the bounded display read would leave out', async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ status: 'closed' }), ...Array.from({ length: RISK_ROWS_MAX + 10 }, () => riskRow({ anchors: [['c-9']] }))]
    const plan = await prepare(dir, { op: 'reopen' })
    expect((await commit(dir, plan)).success).toBe(true)
    expect(sent).toEqual([{ name: 'RiskRegisterSetStatus', variables: { riskId: RID, status: 'open', expectedRev: 3 } }])
  })

  it('writes nothing on cancel, records it, and spends the plan', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    const r = await commit(dir, plan, 'cancel')
    expect(r.data).toMatchObject({ cancelled: true, written: 0 })
    expect(sent).toEqual([])
    expect(log(dir)).toEqual([expect.objectContaining({ reply: 'cancel', outcome: { cancelled: true } })])
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it('refuses lines that differ by one character, and an answer that is not yes or cancel, recording both and asking again', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    const lines = [...plan.lines]
    lines[1] = `${lines[1]}.`
    expect(codes(await commit(dir, plan, 'yes', lines))).toEqual(['lines_differ'])
    const r = await commit(dir, plan, 'sure')
    expect(codes(r)).toEqual(['reply_not_answer'])
    expect(r.data).toMatchObject({ ask: plan.ask })
    expect(sent).toEqual([])
    expect(log(dir).map((e) => e.outcome)).toEqual([{ refused: 'lines_differ' }, { refused: 'reply_not_answer' }])
    // still committable
    expect((await commit(dir, plan)).success).toBe(true)
  })

  it('refuses an expired, unknown, other-directory or other-tool plan', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    expect(codes(await commit(modelDir(), plan))).toEqual(['plan_other_model'])
    expect(codes(await tool.run({ action: 'commit', directory_path: dir, plan_id: 'a'.repeat(32), lines: plan.lines, reply: 'yes' }, context))).toEqual(['plan_not_found'])
    const other = manageDispositionsTool.plans.add(dir, {} as never, null, 'f', ['x'])
    expect(codes(await tool.run({ action: 'commit', directory_path: dir, plan_id: other.id, lines: ['x'], reply: 'yes' }, context))).toEqual(['plan_not_found'])
    manageDispositionsTool.plans.clear()
    tool.plans.clockOffsetMs = 31 * 60 * 1000
    expect(codes(await commit(dir, plan))).toEqual(['plan_expired'])
    expect(sent).toEqual([])
  })

  it('writes nothing when the register changed since prepare, or the directory names another model now', async () => {
    const dir = modelDir()
    const stale = async (change: () => void) => {
      rows['model-1'] = [target()]
      linkTo(dir, 'model-1')
      const plan = await prepare(dir, { op: 'close' })
      change()
      const r = await commit(dir, plan)
      expect(codes(r)).toEqual(['plan_stale'])
      return r
    }
    expect((await stale(() => { rows['model-1'] = [target({ rev: 4 })] })).data).toMatchObject({ changed: ['rev'] })
    expect((await stale(() => { rows['model-1'] = [target({ status: 'closed' })] })).data).toMatchObject({ changed: expect.arrayContaining(['status']) })
    expect((await stale(() => { rows['model-1'] = [] })).data).toMatchObject({ changed: ['gone'] })
    expect((await stale(() => { rows['model-1'] = [target({ modelName: 'Shop 2' })] })).data).toMatchObject({ changed: ['model_name'] })
    await stale(() => { linkTo(dir, 'model-2'); rows['model-2'] = [target({ modelId: 'model-2' })] })
    expect(sent).toEqual([])
    expect(log(dir).map((e) => e.outcome)).toEqual(Array(5).fill({ refused: 'plan_stale' }))
  })

  it("binds a close or reopen to the risk's evidence, which a link changes without a new revision", async () => {
    const dir = modelDir()
    let plan = await prepare(dir, { op: 'close' })
    expect(plan.lines).toContain('  Evidence: 1 piece')
    rows['model-1'] = [target({ anchors: [['c-1'], ['e-9', 'c-1']] })]
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed: ['evidence'] })
    expect(sent).toEqual([])
    // a treatment change lifts no hold: a link since prepare leaves it as it was
    rows['model-1'] = [target()]
    plan = await prepare(dir, { op: 'treatment', treatment: 'accept' })
    expect(plan.lines.join('\n')).not.toContain('Evidence:')
    rows['model-1'] = [target({ anchors: [['c-1'], ['e-9', 'c-1']] })]
    expect((await commit(dir, plan)).success).toBe(true)
  })

  it('keeps the plan when the register cannot be read again, and writes nothing', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    readFails = new RiskRegisterRequestError('NETWORK', 'server-only text')
    expect(codes(await commit(dir, plan))).toEqual(['risk_not_checked'])
    readFails = null
    expect((await commit(dir, plan)).success).toBe(true)
    expect(sent).toHaveLength(1)
  })

  it('refuses the commit when the answer cannot be recorded, before any write', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    fs.mkdirSync(path.join(dir, '.dethereal', RISK_LOG_FILE))
    expect(codes(await commit(dir, plan))).toEqual(['record_unwritable'])
    // a cancel and an answer that is neither are taken only once recorded, too; the plan is kept
    expect(codes(await commit(dir, plan, 'cancel'))).toEqual(['record_unwritable'])
    expect(codes(await commit(dir, plan, 'sure'))).toEqual(['record_unwritable'])
    expect(sent).toEqual([])
    fs.rmSync(path.join(dir, '.dethereal', RISK_LOG_FILE), { recursive: true })
    expect((await commit(dir, plan)).success).toBe(true)
  })

  it("reads once more after the platform's revision guard says no, and never retries", async () => {
    const dir = modelDir()
    writeAnswer = false
    let plan = await prepare(dir, { op: 'close' })
    onWrite = () => { rows['model-1'] = [target({ rev: 4, treatment: 'accept' })] }
    let r = await commit(dir, plan)
    expect(codes(r)).toEqual(['risk_changed'])
    expect(r.data).toMatchObject({ current: { rev: 4, treatment: 'accept' } })
    expect(sent).toHaveLength(1)
    expect(log(dir).at(-1)!.outcome).toEqual({ risk_changed: true })
    rows['model-1'] = [target()]
    plan = await prepare(dir, { op: 'close' })
    onWrite = () => { rows['model-1'] = [] }
    r = await commit(dir, plan)
    expect(codes(r)).toEqual(['risk_gone'])
    expect(sent).toHaveLength(2)
    expect(log(dir).at(-1)!.outcome).toEqual({ risk_gone: true })
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it("answers a failed write with the tool's own words for its code, never the server's", async () => {
    const dir = modelDir()
    writeFails = new RiskRegisterRequestError('FORBIDDEN', 'server-only text')
    let r = await commit(dir, await prepare(dir, { op: 'close' }))
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.error).toContain('nothing was changed')
    expect(JSON.stringify(r)).not.toContain('server-only text')
    writeFails = new RiskRegisterRequestError('NETWORK', 'server-only text')
    r = await commit(dir, await prepare(dir, { op: 'close' }))
    expect(r.error).toContain("the platform's answer could not be read, so the change may or may not have been made")
    expect(log(dir).at(-1)!.outcome).toEqual({ write_error: 'NETWORK' })
    expect(sent).toHaveLength(2)
  })

  it('keeps the plan after a refusal that means nothing was written, and spends it when the write may have landed', async () => {
    const dir = modelDir()
    let plan = await prepare(dir, { op: 'close' })
    for (const code of ['UNAUTHENTICATED', 'FORBIDDEN', 'GRAPHQL_VALIDATION_FAILED', 'RISK_INPUT_INVALID'] as const) {
      writeFails = new RiskRegisterRequestError(code, 'server-only text')
      expect(codes(await commit(dir, plan)), code).toEqual(['write_failed'])
    }
    writeFails = null
    expect((await commit(dir, plan)).success).toBe(true)
    writeFails = new RiskRegisterRequestError('UNKNOWN', 'server-only text')
    rows['model-1'] = [target({ status: 'closed', rev: 4 })]
    plan = await prepare(dir, { op: 'reopen', expected_rev: 4 })
    expect(codes(await commit(dir, plan))).toEqual(['write_failed'])
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it("says the change may have been made when the guard said no but the risk reads as that change would leave it", async () => {
    const dir = modelDir()
    writeAnswer = false
    const plan = await prepare(dir, { op: 'close' })
    onWrite = () => { rows['model-1'] = [target({ rev: 4, status: 'closed' })] }
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.error).toContain('may or may not have been made')
    expect(log(dir).at(-1)!.outcome).toEqual({ write_error: 'UNCONFIRMED' })
  })

  it('says the change may have been made when the reload after a no fails, and spends the plan', async () => {
    const dir = modelDir()
    writeAnswer = false
    const plan = await prepare(dir, { op: 'close' })
    onWrite = () => { readFails = new RiskRegisterRequestError('NETWORK', 'server-only text') }
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.error).toContain('may or may not have been made')
    expect(r.error).not.toContain('nothing was changed')
    expect(r.data).toMatchObject({ error_code: 'UNCONFIRMED' })
    expect(log(dir).at(-1)!.outcome).toEqual({ write_error: 'UNCONFIRMED' })
    readFails = null
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it("counts a close's evidence by key, says what is no longer live, and binds it", async () => {
    const dir = modelDir()
    const live = (state: 'present' | 'dispositioned' | 'gone') => ({ state, disposition: null })
    const evidence = (states: Array<'present' | 'dispositioned' | 'gone'>) => states.map((s, i) => ({
      evidenceKey: `exposure:c-1:x-${i}`, kind: 'exposure', source: 'platform', label: '', evidenceSentence: '', linkedBy: 'u', linkedAt: null, anchorIds: ['c-1', `x-${i}`], live: live(s),
    }))
    rows['model-1'] = [target({ evidence: evidence(['present', 'dispositioned', 'dispositioned', 'gone']) })]
    const plan = await prepare(dir, { op: 'close' })
    expect(plan.lines).toContain('  Evidence: 4 pieces; 2 of its evidence dispositioned, 1 gone')
    expect(plan.lines).toContain('  Its treatment was never decided.')
    rows['model-1'] = [target({ evidence: evidence(['present', 'dispositioned', 'dispositioned', 'dispositioned']) })]
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed: ['evidence'] })
    expect(sent).toEqual([])
  })

  it('says a reopen rests on evidence that is no longer live, and a decided close says nothing of its treatment', async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ status: 'closed', evidence: [{
      evidenceKey: 'exposure:c-1:x-1', kind: 'exposure', source: 'platform', label: '', evidenceSentence: '', linkedBy: 'u', linkedAt: null, anchorIds: ['c-1', 'x-1'],
      live: { state: 'dispositioned', disposition: { kind: 'MUTED', by: null, at: null } },
    }] })]
    const reopen = await prepare(dir, { op: 'reopen' })
    expect(reopen.lines).toContain('  Evidence: 1 piece; 1 of its evidence dispositioned')
    expect(reopen.lines.join(' ')).toContain('Some of its evidence was dispositioned in triage or is gone from the model')
    rows['model-1'] = [target({ treatment: 'mitigate' })]
    const close = await prepare(dir, { op: 'close' })
    expect(close.lines.join('\n')).not.toContain('never decided')
  })

  it('gives the record\'s warning on a cancel and a refused answer too', async () => {
    const dir = modelDir()
    fs.mkdirSync(path.join(dir, '.dethereal', '.gitignore'))
    const plan = await prepare(dir, { op: 'close' })
    const refused = await commit(dir, plan, 'sure')
    expect(refused.data).toMatchObject({ warnings: [expect.stringContaining('.gitignore could not be updated')] })
    const cancelled = await commit(dir, plan, 'cancel')
    expect(cancelled.data).toMatchObject({ cancelled: true, warnings: [expect.stringContaining('.gitignore could not be updated')] })
  })

  it("waits its turn behind another write to the same model, and a second commit of the plan meanwhile is busy", async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    let release!: () => void
    const held = modelTurns.run('model-1', () => new Promise<void>((resolve) => { release = resolve }))
    const first = commit(dir, plan)
    await new Promise((r) => setTimeout(r, 50))
    expect(sent).toEqual([])
    expect(codes(await commit(dir, plan))).toEqual(['busy'])
    release()
    await held
    expect((await first).success).toBe(true)
    expect(sent).toHaveLength(1)
  })

  it('runs one commit of a plan at a time', async () => {
    const dir = modelDir()
    const plan = await prepare(dir, { op: 'close' })
    const [a, b] = await Promise.all([commit(dir, plan), commit(dir, plan)])
    expect([a.success, b.success].sort()).toEqual([false, true])
    expect(codes(a.success ? b : a)).toEqual(['busy'])
    expect(sent).toHaveLength(1)
  })

  it("takes its turn with the other tools that write a platform model, one model's writes one after another", () => {
    expect(tool.turns).toBe(modelTurns)
    expect(manageDispositionsTool.turns).toBe(modelTurns)
  })

  it('sends no mutation but a status change or a treatment update', async () => {
    const dir = modelDir()
    rows['model-1'] = [target({ status: 'closed' })]
    for (const input of [{ op: 'reopen' }, { op: 'treatment', expected_rev: 4, treatment: 'avoid', treatment_plan: 'turn it off' }]) {
      const plan = await prepare(dir, input)
      expect((await commit(dir, plan)).success).toBe(true)
      rows['model-1'] = [target({ rev: 4 })]
    }
    expect(sent.map((s) => s.name)).toEqual(['RiskRegisterSetStatus', 'RiskRegisterUpdate'])
    for (const s of sent.filter((x) => x.name === 'RiskRegisterUpdate')) {
      for (const key of Object.keys(s.variables.input as object)) expect(['treatment', 'treatmentPlan', 'treatmentDue']).toContain(key)
    }
  })
})
