import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RecordError } from '../../triage/log.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { RISK_LOG_FILE, RISK_LOG_LIMITS, recordRiskEdit, type LoggedRiskEdit } from '../risk-log.js'

let tmp: string
let dir: string

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'risk-log-')))
  dir = path.join(tmp, 'model')
  fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ model: { id: 'local', name: 'M' } }))
  initProjectRoot({ cwd: tmp, env: {} })
})

afterEach(() => {
  resetProjectRoot()
  fs.rmSync(tmp, { recursive: true, force: true })
})

const entry = (i: number, outcome: LoggedRiskEdit['outcome']): LoggedRiskEdit => ({
  at: `2026-12-21T10:00:00.${String(i).padStart(3, '0')}Z`, plan_id: `p${i}`, model_id: 'model-1', op: 'close',
  risk_id: 'r-1', ref_id: 'DT-S-1', rev_before: 1, reply: 'yes', outcome,
})
/** Put a record of these entries in place, in the shape recordRiskEdit writes: each call to it is a locked rewrite of the file. */
const seed = (entries: LoggedRiskEdit[]) =>
  fs.writeFileSync(path.join(dir, '.dethereal', RISK_LOG_FILE), JSON.stringify({ entries }, null, 2))
const kept = () => (JSON.parse(fs.readFileSync(path.join(dir, '.dethereal', RISK_LOG_FILE), 'utf8')) as { entries: LoggedRiskEdit[] }).entries

describe('the record of risk edits', () => {
  it("is this machine's own: written under .dethereal and kept out of git", async () => {
    await recordRiskEdit(dir, (entries) => entries.push(entry(1, { answer: 'yes' })))
    expect(kept()).toEqual([entry(1, { answer: 'yes' })])
    expect(fs.readFileSync(path.join(dir, '.dethereal', '.gitignore'), 'utf8').split('\n')).toContain(RISK_LOG_FILE)
  })

  it(`keeps the latest ${RISK_LOG_LIMITS.entries} entries`, async () => {
    const full = RISK_LOG_LIMITS.entries
    seed(Array.from({ length: full }, (_, i) => entry(i, { cancelled: true })))
    for (const i of [full, full + 1]) await recordRiskEdit(dir, (entries) => entries.push(entry(i, { cancelled: true })))
    const all = kept()
    expect(all).toHaveLength(full)
    expect(all[0]!.plan_id).toBe('p2')
    expect(all.at(-1)!.plan_id).toBe(`p${full + 1}`)
  })

  it('drops refused and cancelled answers before any answer that let a write through', async () => {
    const full = RISK_LOG_LIMITS.entries
    // The oldest entry let a write through; the two after it are one of each kind that did not.
    seed(Array.from({ length: full }, (_, i) =>
      entry(i, i === 0 ? { applied: true, rev_after: 2 } : i === 1 ? { cancelled: true } : { refused: 'reply_not_answer' })))
    for (const i of [full, full + 1]) await recordRiskEdit(dir, (entries) => entries.push(entry(i, { refused: 'reply_not_answer' })))
    const all = kept()
    expect(all).toHaveLength(full)
    expect(all[0]).toEqual(entry(0, { applied: true, rev_after: 2 }))
    expect(all[1]!.plan_id).toBe('p3')
    expect(all.at(-1)!.plan_id).toBe(`p${full + 1}`)
  })

  it('refuses when it cannot be written, and names what to do', async () => {
    fs.mkdirSync(path.join(dir, '.dethereal', RISK_LOG_FILE))
    const err = await recordRiskEdit(dir, (entries) => entries.push(entry(1, { answer: 'yes' }))).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RecordError)
    expect((err as RecordError).code).toBe('record_unwritable')
    fs.rmSync(path.join(dir, 'manifest.json'))
    fs.rmSync(path.join(dir, '.dethereal', RISK_LOG_FILE), { recursive: true })
    const notModel = await recordRiskEdit(dir, (entries) => entries.push(entry(1, { answer: 'yes' }))).catch((e: unknown) => e)
    expect((notModel as RecordError).code).toBe('not_model_dir')
  })
})
