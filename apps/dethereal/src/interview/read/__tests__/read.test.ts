import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { awaitPushIdle, beginSave, endSave, resetSavesForTest } from '../../changes/push-state.js'
import { entryBody } from '../../save/entry.js'
import { RECORD_REL, SIDECAR_REL, withInterviewLock, type InterviewRecord } from '../../record/index.js'
import { readBackupRel } from '../backup.js'
import { runRead, type ReadEnv, type ReadInput } from '../read.js'
import { attributeFile, fakeExporter, MODEL_ID, platformModel, pulled, synced } from './fake-exporter.js'

vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const ORIGIN = 'https://platform-canary-5c1.example'
const SUB = 'sub-canary-0aa'
const BINDING = { origin: ORIGIN, sub: SUB }
const realHome = process.env.HOME
const token = `x.${Buffer.from(JSON.stringify({ sub: SUB })).toString('base64url')}.y`
const env = (over: Partial<ReadEnv> = {}): ReadEnv => ({ client: {} as never, identityToken: token, platformUrl: ORIGIN, ...over })

let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-read-'))
  home = await fs.mkdtemp(path.join(base, '.test-read-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  resetSavesForTest()
})
afterEach(async () => {
  resetSavesForTest()
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

/** A model as last pulled from the platform, with an interview sidecar. */
async function model(split = platformModel(), options: { baseline?: boolean } = {}): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
  await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p2' }))
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(split.manifest))
  // The interview's files first, so the machine's key exists before the baseline is signed.
  await withInterviewLock(dir, BINDING, (tx) => tx.commit({}))
  await pulled(dir, split, options)
  return dir
}

const read = (dir: string, deps: Parameters<typeof runRead>[2], input: Partial<ReadInput> = {}, e: ReadEnv = env()) =>
  runRead({ directory_path: dir, ...input }, e, deps)
const recordOf = async (dir: string): Promise<InterviewRecord> => withInterviewLock(dir, BINDING, async (tx) => tx.record)
const save = (over: Record<string, unknown> = {}) => {
  const t = Date.now()
  return entryBody({
    save_id: 'save-1', kind: 'update', owner: { pid: 424242, run_id: 'a'.repeat(32) }, step_at: t, step: 'pushing', deletions: 0,
    gen: 0, model_id: MODEL_ID, ...over,
  } as never)
}
const plant = (dir: string, body: Record<string, unknown>) => withInterviewLock(dir, BINDING, (tx) => tx.commit({ push: body }))
const refused = { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC', model_id: MODEL_ID, refusal: { code: 'PLATFORM_CHANGED_SINCE_SYNC', baseline: 'verified', revision: 'b'.repeat(64), changed_ids: ['P-API'], changes_total: 1 } }

describe('when there is nothing to read yet', () => {
  it('needs a sign-in, and a never-saved model has nothing to read', async () => {
    const dir = await model()
    expect(await read(dir, { exporter: fakeExporter(() => platformModel()) }, {}, env({ client: null }))).toEqual({ ok: false, code: 'not_signed_in', retryable: false })
    const fresh = path.join(root, 'fresh')
    await fs.mkdir(path.join(fresh, '.dethereal'), { recursive: true })
    await fs.writeFile(path.join(fresh, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T' } }))
    const fake = fakeExporter(() => platformModel())
    expect(await read(fresh, { exporter: fake })).toMatchObject({ ok: true, data: { status: 'not_saved_yet' } })
    expect(fake.calls).toEqual([])
    expect(await runRead({ directory_path: '/etc' }, env(), { exporter: fake })).toMatchObject({ ok: false, code: 'outside_project' })
  })

  it('brings a waiting outcome of a save refused before its import, and leaves it for the next turn', async () => {
    const fresh = path.join(root, 'refused-first')
    await fs.mkdir(path.join(fresh, '.dethereal'), { recursive: true })
    await fs.writeFile(path.join(fresh, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T' } }))
    await withInterviewLock(fresh, BINDING, (tx) => tx.commit({}))
    const outcome = { status: 'refused', code: 'push_refused', gate_failed: ['manifest_complete'] }
    await plant(fresh, save({ kind: 'import', model_id: undefined, step: 'done', outcome }))
    const fake = fakeExporter(() => platformModel())
    expect(await read(fresh, { exporter: fake })).toMatchObject({ ok: true, data: { status: 'not_saved_yet', push_outcome: outcome } })
    expect(fake.calls).toEqual([])
    // Shown, not acknowledged: a second read, like the next turn, still has it.
    expect(await read(fresh, { exporter: fake })).toMatchObject({ ok: true, data: { status: 'not_saved_yet', push_outcome: outcome } })
    const rec = await withInterviewLock(fresh, BINDING, async (tx) => tx.push)
    expect(rec.status === 'ok' && rec.body.acknowledged_by).toBeUndefined()
  })

  it('says only not_saved_yet when no outcome waits', async () => {
    const fresh = path.join(root, 'never-saved')
    await fs.mkdir(path.join(fresh, '.dethereal'), { recursive: true })
    await fs.writeFile(path.join(fresh, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T' } }))
    const r = await read(fresh, { exporter: fakeExporter(() => platformModel()) })
    expect(r).toEqual({ ok: true, data: { status: 'not_saved_yet', warnings: [] } })
  })
})

describe('a save in the way', () => {
  it('an unfinished save: nothing fetched or written', async () => {
    const dir = await model()
    await plant(dir, save())
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }))
    const before = readFileSync(path.join(dir, 'structure.json'), 'utf8')
    // What sending it again takes: its id and the deletions it started with (no digest: it had none).
    expect(await read(dir, { exporter: fake })).toEqual({ ok: true, data: { status: 'save_unfinished', save_id: 'save-1', deletions: 0, warnings: [] } })
    expect(fake.calls).toEqual([])
    expect(readFileSync(path.join(dir, 'structure.json'), 'utf8')).toBe(before)
  })

  it('an unfinished save names its deletions and their digest, found before the fetch or after it', async () => {
    const digest = 'd'.repeat(16)
    const dir = await model()
    await plant(dir, save({ save_id: 'save-cut', deletions: 2, deletions_digest: digest }))
    expect(await read(dir, { exporter: fakeExporter(() => platformModel()) })).toEqual({
      ok: true, data: { status: 'save_unfinished', save_id: 'save-cut', deletions: 2, deletions_digest: digest, warnings: [] },
    })
    // Left unfinished while the read fetched: found again under the lock, with the same fields.
    const other = await model()
    const fake = fakeExporter(() => platformModel(), { during: async () => { await plant(other, save({ save_id: 'save-late', deletions: 1, deletions_digest: digest })) } })
    expect(await read(other, { exporter: fake })).toEqual({
      ok: true, data: { status: 'save_unfinished', save_id: 'save-late', deletions: 1, deletions_digest: digest, warnings: [] },
    })
    expect(fake.calls).toEqual(['exportModel'])
    // One of nothing an earlier version kept with a digest: none to send back, since a save of nothing takes none.
    const old = await model()
    await plant(old, save({ save_id: 'save-old', deletions: 0, deletions_digest: digest }))
    expect(await read(old, { exporter: fakeExporter(() => platformModel()) })).toEqual({
      ok: true, data: { status: 'save_unfinished', save_id: 'save-old', deletions: 0, warnings: [] },
    })
  })

  it('a running save is waited for until 30 s before the deadline; a read holds off change sets and other reads', async () => {
    const dir = await model()
    const t = await beginSave(dir, 'running')
    const start = Date.now()
    const fake = fakeExporter(() => platformModel())
    // A clock that moves 5 s each time it is read: the wait ends 30 s before the deadline, and the read says to send it
    // again, having fetched nothing.
    let clock = Date.now()
    expect(await read(dir, { exporter: fake }, {}, env({ now: () => (clock += 5_000) }))).toMatchObject({ ok: true, data: { status: 'edits_not_read_yet' } })
    expect(fake.calls).toEqual([])
    expect(Date.now() - start).toBeLessThan(5_000)
    await endSave(dir, t)
    let duringFetch: Array<string> = []
    const slow = fakeExporter(() => platformModel(), {
      during: async () => {
        const second = await read(dir, { exporter: fakeExporter(() => platformModel()) })
        duringFetch = [await awaitPushIdle(dir, Date.now()), second.ok ? second.data.status : second.code]
      },
    })
    expect(await read(dir, { exporter: slow })).toMatchObject({ ok: true, data: { status: 'read' } })
    expect(duringFetch[0]).toBe('push_running')
    expect(duringFetch[1]).toBe('edits_not_read_yet')
  })
})

describe('unsaved answers', () => {
  it('reads nothing over local changes not yet saved, by the content hash', async () => {
    const dir = await model()
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: 'mfa' }))
    const fake = fakeExporter(() => platformModel())
    expect(await read(dir, { exporter: fake })).toMatchObject({ ok: true, data: { status: 'unsaved_changes' } })
    expect(fake.calls).toEqual([])
    // The interview's own sidecar is not the model: writing it leaves nothing unsaved.
    await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p3' }))
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: 'sso' }))
    expect((await read(dir, { exporter: fake })).ok).toBe(true)
    expect(fake.calls).toContain('exportModel')
  })
})

describe('the fetch', () => {
  it('refuses before fetching when the time left can\'t hold the export, and drops a fetch that ran past it', async () => {
    const dir = await model()
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }))
    expect(await read(dir, { exporter: fake, exportBudgetMs: () => 60_000 })).toMatchObject({ ok: true, data: { status: 'edits_not_read_yet' } })
    expect(fake.calls).toEqual([])
    let clock = Date.now()
    const late = fakeExporter(() => platformModel({ apiAuth: 'password' }), { during: () => { clock += 40_000 } })
    const before = readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')
    expect(await read(dir, { exporter: late }, {}, env({ now: () => clock }))).toMatchObject({ ok: true, data: { status: 'edits_not_read_yet' } })
    expect(late.calls).toEqual(['exportModel'])
    expect(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).toBe(before)
  })

  it('a failed fetch, or another model\'s, writes nothing', async () => {
    const dir = await model()
    expect(await read(dir, { exporter: fakeExporter(() => platformModel(), { fail: new Error('down') }) })).toEqual({ ok: false, code: 'platform_unavailable', retryable: true })
    expect(await read(dir, { exporter: fakeExporter(() => platformModel(), { modelId: 'M-OTHER' }) })).toMatchObject({ ok: false, code: 'model_id_mismatch', retryable: false })
    expect(existsSync(path.join(dir, RECORD_REL))).toBe(false)
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).attributes.authentication_type).toBe('sso')
  })
})

describe('the person\'s edits', () => {
  it('names a renamed element by the name it had too: which of the model\'s it is', async () => {
    const dir = await model()
    const r = await read(dir, { exporter: fakeExporter(() => platformModel({ apiName: 'API Gateway' })) })
    expect(r.ok && r.data.edits_seen!.items).toEqual([expect.objectContaining({ name: 'API Gateway', was: 'API', change: 'edited' })])
  })

  it('finds deletions, edits and additions by the platform against itself; a move alone is never an edit', async () => {
    const dir = await model()
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password', dbX: 999, extraComponent: true, withDb: true }))
    const r = await read(dir, { exporter: fake })
    expect(r.ok && r.data.status).toBe('read')
    const data = r.ok ? r.data : null
    expect(data!.edits_seen!.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'API', change: 'edited', fields: ['attributes'] }),
      expect.objectContaining({ name: 'Worker', change: 'added' }),
    ]))
    expect(data!.edits_seen!.items.some((e) => e.name === 'DB')).toBe(false)
    expect(data!.edits_seen!.items.some((e) => e.was !== undefined)).toBe(false)
    expect(data!.deleted).toBeUndefined()
    expect(data!.baseline_unavailable).toBeUndefined()
    expect(fake.calls).toEqual(['exportModel'])
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).attributes.authentication_type).toBe('password')
    expect(data!.state).toBeDefined()
    expect(data!.checks).toBeDefined()
  })

  it('a deletion is listed, and the element\'s values are kept', async () => {
    const dir = await model()
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: {
      ...tx.record,
      values: { 'P-DB': { encryption_at_rest: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } } },
    } }))
    const r = await read(dir, { exporter: fakeExporter(() => platformModel({ withDb: false })) })
    // The database and its flow went on the platform.
    expect(r).toMatchObject({ ok: true, data: { status: 'read', deleted: { total: 2 } } })
    expect(r.ok && [...r.data.deleted!.items].sort()).toEqual(['DB', 'Query'])
    const rec = await recordOf(dir)
    expect(rec.values['P-DB']!.encryption_at_rest!.value).toBe(true)
  })

  it('a server value the person changed on the platform is marked edited', async () => {
    const dir = await model()
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: {
      ...tx.record,
      values: { 'P-API': { authentication_type: { basis: 'change_set', value: 'sso', source: 'change_set', written_by_server: true } } },
    } }))
    await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'password' })) })
    expect((await recordOf(dir)).values['P-API']!.authentication_type!.edited).toBe(true)
  })

  it('with no baseline this machine can trust, every element is possibly changed', async () => {
    const dir = await model(platformModel(), { baseline: false })
    const r = await read(dir, { exporter: fakeExporter(() => platformModel()) })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', baseline_unavailable: true } })
    expect(r.ok && r.data.edits_seen!.items.every((e) => e.change === 'possibly_changed')).toBe(true)
  })
})

describe('a waiting save\'s outcome', () => {
  it('is shown once, with the edits the save took in, and acknowledged', async () => {
    const dir = await model()
    await plant(dir, save({ step: 'done', outcome: { status: 'saved', code: 'saved', model_id: MODEL_ID, edits_seen: { count: 2, items: [{ id: 'P-API', fields: ['attributes'] }, { id: 'P-DB', fields: ['attributes'] }] } } }))
    const r = await read(dir, { exporter: fakeExporter(() => platformModel()) })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', push_outcome: { status: 'saved', code: 'saved' }, edits_seen: { from_save: { total: 2 } } } })
    // By the names they have now: which of the model's elements they are.
    expect(r.ok && [...r.data.edits_seen!.from_save!.items].sort()).toEqual(['API', 'DB'])
    await synced(dir, platformModel())
    const again = await read(dir, { exporter: fakeExporter(() => platformModel()) })
    expect(again.ok && again.data.push_outcome).toBeUndefined()
  })
})

describe('the refusal mode', () => {
  it('reads once over the unsaved answers of a refused save, after a backup, and returns the refusal', async () => {
    const dir = await model()
    await plant(dir, save({ step: 'done', outcome: refused }))
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: 'mfa' }))
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }))
    // Save first, it says, and why: the last save was refused for a platform change.
    expect(await read(dir, { exporter: fake })).toMatchObject({ ok: true, data: { status: 'unsaved_changes', push_outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC', model_id: MODEL_ID } } })
    const r = await read(dir, { exporter: fake }, { after_refused_save: true })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', refusal: refused.refusal, backup_path: readBackupRel('save-1') } })
    expect(JSON.parse(JSON.parse(readFileSync(path.join(dir, readBackupRel('save-1')), 'utf8')).files['attributes/components/P-API.json']).attributes.authentication_type).toBe('mfa')
    const rec = await recordOf(dir)
    expect(rec.refusal_read).toBe('save-1')
    expect(rec.unpushed_gen).toBe(1)
    // A second time: refused, with what the first returned, so a lost reply loses nothing.
    expect(await read(dir, { exporter: fake }, { after_refused_save: true })).toEqual({ ok: false, code: 'refusal_already_read', retryable: false, refusal: refused.refusal, backup_path: readBackupRel('save-1') })
    // The person answers again: unsaved, and the refusal the read brought in is not shown again.
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: 'kerberos' }))
    const after = await read(dir, { exporter: fake })
    expect(after).toMatchObject({ ok: true, data: { status: 'unsaved_changes' } })
    expect(after.ok && after.data.push_outcome).toBeUndefined()
  })

  it('needs a refusal on record', async () => {
    const dir = await model()
    const fake = fakeExporter(() => platformModel())
    expect(await read(dir, { exporter: fake }, { after_refused_save: true })).toMatchObject({ ok: false, code: 'no_refusal_on_record' })
    await plant(dir, save({ step: 'done', outcome: { status: 'saved', code: 'saved', model_id: MODEL_ID } }))
    expect(await read(dir, { exporter: fake }, { after_refused_save: true })).toMatchObject({ ok: false, code: 'no_refusal_on_record' })
    // A save refused by its own checks (its gate, its folder, its deletions) left the platform as the answers knew it.
    for (const code of ['push_refused', 'folder_refused', 'deletions_mismatch']) {
      await plant(dir, save({ step: 'done', outcome: { status: 'refused', code, model_id: MODEL_ID } }))
      expect(await read(dir, { exporter: fake }, { after_refused_save: true }), code).toMatchObject({ ok: false, code: 'no_refusal_on_record' })
    }
    expect(fake.calls).toEqual([])
  })

  it('stops with nothing written when the backup can\'t be completed', async () => {
    const dir = await model()
    await plant(dir, save({ step: 'done', outcome: refused }))
    await fs.symlink(path.join(dir, 'structure.json'), path.join(dir, 'attributes', 'components', 'P-LINK.json'))
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }))
    expect(await read(dir, { exporter: fake }, { after_refused_save: true })).toMatchObject({ ok: false, code: 'backup_incomplete' })
    expect(fake.calls).toEqual([])
    expect((await recordOf(dir)).refusal_read).toBeUndefined()
  })
})

describe('a model this machine has no record of', () => {
  it('a clone (no sync record) reads nothing over what it can\'t tell apart, and the refusal mode brings the platform in', async () => {
    const dir = await model()
    await fs.rm(path.join(dir, '.dethereal', 'sync.json'))
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }))
    expect(await read(dir, { exporter: fake })).toMatchObject({ ok: true, data: { status: 'unsaved_changes' } })
    await plant(dir, save({ step: 'done', outcome: refused }))
    const r = await read(dir, { exporter: fake }, { after_refused_save: true })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', baseline_unavailable: true, backup_path: readBackupRel('save-1') } })
  })

  it('refuses a sync record of another model', async () => {
    const dir = await model()
    const sync = JSON.parse(readFileSync(path.join(dir, '.dethereal', 'sync.json'), 'utf8'))
    await fs.writeFile(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify({ ...sync, platform_model_id: 'M-OTHER' }))
    expect(await read(dir, { exporter: fakeExporter(() => platformModel()) })).toMatchObject({ ok: false, code: 'model_id_mismatch' })
  })
})

describe('the refusal mode, over unsaved answers', () => {
  async function refusedWithUnsaved(): Promise<string> {
    const dir = await model()
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({
      record: { ...tx.record, values: { 'P-API': { authentication_type: { basis: 'change_set', value: 'mfa', source: 'change_set', written_by_server: true } } } },
      server: { unpushed: [{ element: 'component:P-API', class: 'attributes' }], platform_ids: {}, asked: [] },
    }))
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: 'mfa' }))
    await plant(dir, save({ step: 'done', outcome: refused }))
    return dir
  }

  it('leaves this machine\'s unsaved values as they are and reports them as conflicts, never as the person\'s edits', async () => {
    const dir = await refusedWithUnsaved()
    // On the platform, the person changed the same field; a name change alone is no conflict (the re-apply wins).
    const r = await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'password' })) }, { after_refused_save: true })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', conflicts: { items: ['API'], total: 1 } } })
    expect((await recordOf(dir)).values['P-API']!.authentication_type!.edited).toBeUndefined()
  })

  it('a retry after a commit that failed partway reuses the backup and finishes; the person\'s answers stay in it', async () => {
    const dir = await refusedWithUnsaved()
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }))
    const first = await read(dir, { exporter: fake, lockOptions: { testCrashAfterStagedFiles: true } }, { after_refused_save: true })
    expect(first.ok).toBe(false)
    expect((await recordOf(dir)).refusal_read).toBeUndefined()
    const second = await read(dir, { exporter: fake }, { after_refused_save: true })
    expect(second).toMatchObject({ ok: true, data: { status: 'read', backup_path: readBackupRel('save-1') } })
    expect(JSON.parse(JSON.parse(readFileSync(path.join(dir, readBackupRel('save-1')), 'utf8')).files['attributes/components/P-API.json']).attributes.authentication_type).toBe('mfa')
  })

  it('never replaces what was written after the backup: it is not in it', async () => {
    const dir = await refusedWithUnsaved()
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }), {
      during: () => fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: 'certificate' })),
    })
    expect(await read(dir, { exporter: fake }, { after_refused_save: true })).toMatchObject({ ok: false, code: 'changed_since_backup', backup_path: readBackupRel('save-1') })
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).attributes.authentication_type).toBe('certificate')
  })

  it('never brings back a file deleted after the backup', async () => {
    const dir = await refusedWithUnsaved()
    const file = path.join(dir, 'attributes', 'components', 'P-API.json')
    const fake = fakeExporter(() => platformModel({ apiAuth: 'password' }), { during: () => fs.rm(file) })
    expect(await read(dir, { exporter: fake }, { after_refused_save: true })).toMatchObject({ ok: false, code: 'changed_since_backup' })
    expect(existsSync(file)).toBe(false)
  })
})

describe('what the record carries across the read', () => {
  it('a clear the platform did not take goes back to null locally, and its element back into unpushed', async () => {
    const dir = await model()
    const was = createHash('sha256').update(JSON.stringify('sso')).digest('hex')
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({
      record: { ...tx.record, values: { 'P-API': { authentication_type: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: was } } } },
      server: { unpushed: [], platform_ids: {}, asked: [] },
    }))
    // The turn wrote the null and the save pushed it: the files hold it, and the save left their hash.
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: null }))
    await synced(dir, platformModel())
    const r = await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'sso' })) })
    expect(r.ok && r.data.warnings).toContain('clears_not_landed:1')
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).attributes.authentication_type).toBeNull()
    expect(JSON.parse(readFileSync(path.join(dir, SIDECAR_REL), 'utf8')).unpushed).toEqual([{ element: 'component:P-API', class: 'attributes' }])
    // The kept null is not what the platform holds: it reads as a local change, saved before anything is read over it.
    expect(await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'sso' })) })).toMatchObject({ ok: true, data: { status: 'unsaved_changes' } })
  })

  /** A clear the turn wrote and the save pushed: the record's, the files' null, and the hash the save left. */
  const cleared = async (dir: string) => {
    const was = createHash('sha256').update(JSON.stringify('sso')).digest('hex')
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({
      record: { ...tx.record, values: { 'P-API': { authentication_type: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: was } } } },
      server: { unpushed: [], platform_ids: {}, asked: [] },
    }))
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'P-API.json'), attributeFile('P-API', { authentication_type: null }))
    await synced(dir, platformModel())
  }

  it('a clear the person answered on the platform is theirs: the files take their value, and no null is sent again', async () => {
    const dir = await model()
    await cleared(dir)
    const r = await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'certificate' })) })
    expect(r).toMatchObject({ ok: true, data: { status: 'read' } })
    expect(r.ok && r.data.warnings).not.toContain('clears_not_landed:1')
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).attributes.authentication_type).toBe('certificate')
    expect((await recordOf(dir)).values['P-API']!.authentication_type!.edited).toBe(true)
  })

  it('a clear that landed leaves nothing unsaved', async () => {
    const dir = await model()
    await cleared(dir)
    const landed = () => {
      const m = platformModel() as any
      delete m.attributes.components['P-API'].attributes.authentication_type
      return m
    }
    expect(await read(dir, { exporter: fakeExporter(landed) })).toMatchObject({ ok: true, data: { status: 'read' } })
    expect((await recordOf(dir)).values['P-API']).toBeUndefined()
    expect(await read(dir, { exporter: fakeExporter(landed) })).toMatchObject({ ok: true, data: { status: 'read' } })
  })

  it('edits a background save took in mark the person\'s values, even once a turn showed the outcome', async () => {
    const dir = await model()
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: { ...tx.record, values: { 'P-API': { authentication_type: { basis: 'change_set', value: 'mfa', source: 'change_set', written_by_server: true } } } } }))
    await plant(dir, save({ step: 'done', acknowledged_by: 'turn-1', outcome: { status: 'saved', code: 'saved', model_id: MODEL_ID, edits_seen: { count: 1, items: [{ id: 'P-API', fields: ['attributes'] }] } } }))
    await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'password' })) })
    expect((await recordOf(dir)).values['P-API']!.authentication_type!.edited).toBe(true)
  })

  it('takes a save\'s edits in once: a value written after it is never marked as the person\'s', async () => {
    const dir = await model()
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: { ...tx.record, values: { 'P-API': { authentication_type: { basis: 'change_set', value: 'mfa', source: 'change_set', written_by_server: true } } } } }))
    await plant(dir, save({ step: 'done', outcome: { status: 'saved', code: 'saved', model_id: MODEL_ID, edits_seen: { count: 1, items: [{ id: 'P-API', fields: ['attributes'] }] } } }))
    expect(await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'password' })) })).toMatchObject({ ok: true, data: { status: 'read', edits_seen: { from_save: { items: ['API'], total: 1 } } } })
    // A later turn writes the field again; the save's entry is still the last one.
    await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: { ...tx.record, values: { 'P-API': { authentication_type: { basis: 'change_set', value: 'kerberos', source: 'change_set', written_by_server: true } } } } }))
    const again = await read(dir, { exporter: fakeExporter(() => platformModel({ apiAuth: 'password' })) })
    expect(again).toMatchObject({ ok: true, data: { status: 'read' } })
    expect(again.ok && again.data.edits_seen).toBeUndefined()
    expect((await recordOf(dir)).values['P-API']!.authentication_type!.edited).toBeUndefined()
  })

  it('a save\'s edits listed only in part count as not known', async () => {
    const dir = await model()
    await plant(dir, save({ step: 'done', outcome: { status: 'saved', code: 'saved', model_id: MODEL_ID, edits_seen: { count: 3, items: [{ id: 'P-API', fields: ['attributes'] }] } } }))
    const r = await read(dir, { exporter: fakeExporter(() => platformModel()) })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', edits_seen: { from_save: { items: ['API'], total: 3 } } } })
    expect(r.ok && r.data.warnings).toContain('save_edits_unknown')
  })

  it('shows the platform\'s names plain and bounded', async () => {
    const dir = await model()
    const long = `API${String.fromCodePoint(7)}${'x'.repeat(500)}`
    const r = await read(dir, { exporter: fakeExporter(() => platformModel({ apiName: long, apiAuth: 'password' })) })
    const name = r.ok ? r.data.edits_seen!.items[0]!.name : ''
    expect(name.length).toBe(200)
    expect(name.startsWith('API x')).toBe(true)
  })

  it('a retried read with the same id is shown the outcome it acknowledged', async () => {
    const dir = await model()
    await plant(dir, save({ step: 'done', outcome: { status: 'saved', code: 'saved', model_id: MODEL_ID } }))
    const first = await read(dir, { exporter: fakeExporter(() => platformModel()) }, { read_id: 'r-1' })
    expect(first.ok && first.data.push_outcome).toMatchObject({ status: 'saved' })
    await synced(dir, platformModel())
    const again = await read(dir, { exporter: fakeExporter(() => platformModel()) }, { read_id: 'r-1' })
    expect(again.ok && again.data.push_outcome).toMatchObject({ status: 'saved' })
    const other = await read(dir, { exporter: fakeExporter(() => platformModel()) }, { read_id: 'r-2' })
    expect(other.ok && other.data.push_outcome).toBeUndefined()
    expect(await read(dir, { exporter: fakeExporter(() => platformModel()) }, { read_id: '../x' })).toMatchObject({ ok: false, code: 'input_invalid' })
  })
})
