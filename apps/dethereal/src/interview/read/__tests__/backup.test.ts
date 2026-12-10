import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { PER_MACHINE_FILES } from '../../../utils/settlement-writers.js'
import { withInterviewLock } from '../../record/transaction.js'
import { backupIndexOf, readBackupRel, removeReadBackup, writeReadBackup } from '../backup.js'

vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const realHome = process.env.HOME
const B = { origin: 'https://platform-canary-77a.example', sub: 'sub-canary-31d' }
let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-read-backup-'))
  home = await fs.mkdtemp(path.join(base, '.test-read-backup-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

async function model(): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
  await fs.mkdir(path.join(dir, 'attributes', 'components'), { recursive: true })
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: 'M-1', name: 'T', defaultBoundaryId: 'b-root' } }))
  await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components: [{ id: 'c-api', name: 'API', type: 'PROCESS', positionX: 0, positionY: 0 }] } }))
  await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [] }))
  await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-api.json'), JSON.stringify({ attributes: { authentication_type: 'sso' } }))
  await fs.writeFile(path.join(dir, '.dethereal', 'interview.json'), JSON.stringify({ stage: 'p2' }))
  await fs.writeFile(path.join(dir, '.dethereal', 'scope.json'), JSON.stringify({ in_scope: ['all'] }))
  return dir
}
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
/** The backup's file for a save, and its files' text by path. */
const backupFile = (dir: string, id: string) => path.join(dir, readBackupRel(id))
const backedUp = (dir: string, id: string): Record<string, string> => JSON.parse(readFileSync(backupFile(dir, id), 'utf8')).files

describe('the read backup', () => {
  it('keeps the model, the scope, the attribute files and the sidecar in one file, per machine', async () => {
    const dir = await model()
    const r = await writeReadBackup(dir, 'save-1', null)
    expect(r).toMatchObject({ ok: true, rel: readBackupRel('save-1'), reused: false })
    expect(readBackupRel('save-1')).toBe('.dethereal/read-backup/save-1.json')
    const files = backedUp(dir, 'save-1')
    expect(Object.keys(files).sort()).toEqual(['.dethereal/interview.json', '.dethereal/scope.json', 'attributes/components/c-api.json', 'dataflows.json', 'manifest.json', 'structure.json'])
    for (const [rel, text] of Object.entries(files)) expect(text, rel).toBe(readFileSync(path.join(dir, rel), 'utf8'))
    const index = backupIndexOf(readFileSync(backupFile(dir, 'save-1'), 'utf8'), 'save-1')!
    for (const f of index.files) expect(f.sha256, f.rel).toBe(sha(path.join(dir, f.rel)))
    expect(PER_MACHINE_FILES).toContain('read-backup/')
    expect(readFileSync(path.join(dir, '.dethereal', '.gitignore'), 'utf8')).toMatch(/^read-backup\/$/m)
  })

  it('refuses a traversal-shaped save id, and stops with nothing written at a file it can\'t read whole', async () => {
    const dir = await model()
    for (const id of ['../x', 'a/b', '', 'x'.repeat(65), 'a.b']) expect(await writeReadBackup(dir, id, null), id).toEqual({ ok: false, code: 'save_id_invalid' })
    await fs.symlink(path.join(dir, 'structure.json'), path.join(dir, 'attributes', 'components', 'c-link.json'))
    expect(await writeReadBackup(dir, 'save-2', null)).toEqual({ ok: false, code: 'backup_incomplete' })
    expect(existsSync(path.join(dir, readBackupRel('save-2')))).toBe(false)
  })

  it('stops at a linked attributes folder', async () => {
    const dir = await model()
    await fs.rm(path.join(dir, 'attributes'), { recursive: true })
    await fs.mkdir(path.join(root, 'elsewhere'), { recursive: true })
    await fs.symlink(path.join(root, 'elsewhere'), path.join(dir, 'attributes'))
    expect(await writeReadBackup(dir, 'save-3', null)).toEqual({ ok: false, code: 'backup_incomplete' })
  })

  it('is removed; absent and foreign backups are told apart', async () => {
    const dir = await model()
    expect(await removeReadBackup(dir, 'save-1')).toBe('absent')
    expect(await removeReadBackup(dir, '../x')).toBe('refused:save_id_invalid')
    await writeReadBackup(dir, 'save-1', null)
    expect(await removeReadBackup(dir, 'save-1')).toBe('removed')
    expect(existsSync(path.join(dir, readBackupRel('save-1')))).toBe(false)
    expect(existsSync(path.join(dir, 'structure.json'))).toBe(true)
    await writeReadBackup(dir, 'save-4', null)
    await fs.writeFile(backupFile(dir, 'save-4'), JSON.stringify({ version: 1, save_id: 'save-4', files: { '../../etc/passwd': 'x' } }))
    expect(await removeReadBackup(dir, 'save-4')).toBe('refused:index_invalid')
    expect(existsSync(backupFile(dir, 'save-4'))).toBe(true)
  })

  it('reuses a complete backup and never writes over it: the first one holds the person\'s answers', async () => {
    const dir = await model()
    await writeReadBackup(dir, 'save-5', null)
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'Changed', components: [] } }))
    expect(await writeReadBackup(dir, 'save-5', null)).toMatchObject({ ok: true, reused: true })
    expect(backedUp(dir, 'save-5')['structure.json']).not.toContain('Changed')
  })

  it('stops, writing nothing, when the model would not fit in a backup', async () => {
    const dir = await model()
    // Attribute files of 1 MiB each, past the backup's 32 MiB.
    for (let i = 0; i < 34; i++) await fs.writeFile(path.join(dir, 'attributes', 'components', `c-big-${i}.json`), JSON.stringify({ attributes: { x: 'y'.repeat(1024 * 1024 - 40) } }))
    expect(await writeReadBackup(dir, 'save-8', null)).toEqual({ ok: false, code: 'backup_incomplete' })
    expect(existsSync(backupFile(dir, 'save-8'))).toBe(false)
  })

  it('writes nothing where git could take it up: a gitignore it can\'t keep stops it first', async () => {
    const dir = await model()
    await fs.writeFile(path.join(root, 'elsewhere'), '')
    await fs.rm(path.join(dir, '.dethereal', '.gitignore'), { force: true })
    await fs.symlink(path.join(root, 'elsewhere'), path.join(dir, '.dethereal', '.gitignore'))
    expect(await writeReadBackup(dir, 'save-9', null)).toEqual({ ok: false, code: 'backup_not_ignored' })
    expect(existsSync(path.join(dir, readBackupRel('save-9')))).toBe(false)
  })

  it('the record stops naming the refusal\'s read once its backup is removed, or found gone; another save\'s stays', async () => {
    const dir = await model()
    const readOf = () => withInterviewLock(dir, null, async (tx) => tx.record.refusal_read)
    await writeReadBackup(dir, 'save-10', null)
    // The record's spelling of the id may differ; the folder is the save's own.
    await withInterviewLock(dir, null, async (tx) => tx.commit({ record: { ...tx.record, refusal_read: 'SAVE-10' } }))
    expect(await removeReadBackup(dir, 'save-11', null)).toBe('absent')
    expect(await readOf()).toBe('SAVE-10')
    expect(await removeReadBackup(dir, 'save-10', null)).toBe('removed')
    expect(await readOf()).toBeUndefined()
    await withInterviewLock(dir, null, async (tx) => tx.commit({ record: { ...tx.record, refusal_read: 'save-12' } }))
    expect(await removeReadBackup(dir, 'save-12', null)).toBe('absent')
    expect(await readOf()).toBeUndefined()
  })

  it('leaves the refusal\'s read on a record it can\'t vouch for, on a machine with a key', async () => {
    const dir = await model()
    await withInterviewLock(dir, B, async (tx) => tx.commit({ record: { ...tx.record, refusal_read: 'save-13' } }))
    const file = path.join(dir, '.dethereal', 'interview-record.json')
    // Written again outside the server: the same content, other bytes.
    await fs.writeFile(file, JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))))
    expect(await removeReadBackup(dir, 'save-13', B)).toBe('absent')
    expect(JSON.parse(readFileSync(file, 'utf8')).refusal_read).toBe('save-13')
  })

  it('refuses once the save\'s refusal was read, in any spelling, and a record it can\'t vouch for on a machine with a key', async () => {
    const dir = await model()
    await withInterviewLock(dir, B, async (tx) => tx.commit({ record: { ...tx.record, refusal_read: 'save-6' } }))
    expect(await writeReadBackup(dir, 'save-6', B)).toEqual({ ok: false, code: 'refusal_already_read' })
    expect(await writeReadBackup(dir, 'SAVE-6', B)).toEqual({ ok: false, code: 'refusal_already_read' })
    const rec = JSON.parse(readFileSync(path.join(dir, '.dethereal', 'interview-record.json'), 'utf8'))
    await fs.writeFile(path.join(dir, '.dethereal', 'interview-record.json'), JSON.stringify({ ...rec, refusal_read: undefined }))
    expect(await writeReadBackup(dir, 'save-6', B)).toEqual({ ok: false, code: 'record_unverified' })
    expect(existsSync(path.join(dir, readBackupRel('save-6')))).toBe(false)
  })

  it('is removed by a save that holds a signed entry, with its binding', async () => {
    const dir = await model()
    await writeReadBackup(dir, 'save-7', B)
    await withInterviewLock(dir, B, (tx) => tx.commit({ push: { step: 'done' } }))
    expect(await removeReadBackup(dir, 'save-7', B)).toBe('removed')
    expect(existsSync(path.join(dir, readBackupRel('save-7')))).toBe(false)
  })
})
