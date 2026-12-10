/**
 * The read after a real save, against a simulated platform that stores what is pushed: an edit a person makes on the
 * platform while the save runs reaches the next read through the save's outcome; and a refused save's backup outlives a
 * save that leaves answers unsaved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SplitModel } from '@dethernety/dt-core'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'
import { noControlCalls } from '../../save/__tests__/fake-controls.js'

vi.mock('../../../utils/gates.js', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../../../utils/gates.js')
  return { ...actual, pushRefusalDetail: async () => null }
})

const authOff = vi.hoisted(() => ({ on: false }))
vi.mock('../../../auth/platform-config.js', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../../../auth/platform-config.js')
  return { ...actual, isAuthDisabled: () => authOff.on }
})

const { writeModelDirectory } = await import('../../../utils/directory-utils.js')
const { writeSyncJson } = await import('../../../utils/sync-utils.js')
const { initProjectRoot, resetProjectRoot } = await import('../../../utils/project-root.js')
const { fingerprintSplitModel, signPlatformBaseline } = await import('../../../utils/platform-baseline.js')
const { withInterviewLock, emptyRecord, journalBinding, NO_AUTH_SUB, SIDECAR_REL } = await import('../../record/index.js')
const { resetSavesForTest } = await import('../../changes/push-state.js')
const { runSave, resetRunningForTest } = await import('../../save/steps.js')
const { runRead } = await import('../read.js')
const { readBackupRel, removeReadBackup } = await import('../backup.js')
type SavePlatform = import('../../save/platform.js').SavePlatform

vi.setConfig({ testTimeout: 30_000 })

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const ORIGIN = 'https://platform-canary-7d2.example'
const SUB = 'sub-canary-7d2'
const BINDING = { origin: ORIGIN, sub: SUB }
const token = `x.${Buffer.from(JSON.stringify({ sub: SUB })).toString('base64url')}.y`
const env = { client: {} as never, identityToken: token, platformUrl: ORIGIN }

/** A platform that holds what is pushed, as it stores it (no null answers), and changes the ids of nothing. */
function fakePlatform() {
  const state = { model: clone(richExport()) as any, afterPush: null as null | (() => void) }
  const platform: SavePlatform = {
    ...noControlCalls,
    exportModel: async () => clone(state.model),
    liveModel: async () => ({ prints: fingerprintSplitModel(clone(state.model)), defaultBoundaryId: state.model.structure.defaultBoundary.id }),
    liveAttributes: async () => ({}),
    async update(_id, split) {
      const held = clone(split) as any
      for (const bag of Object.values(held.attributes ?? {}) as Array<Record<string, any>>) {
        for (const entry of Object.values(bag ?? {})) entry.attributes = Object.fromEntries(Object.entries(entry.attributes ?? {}).filter(([, v]) => v !== null))
      }
      delete held.manifest.model.scope
      state.model = held
      state.afterPush?.()
      return { success: true, idMapping: new Map() }
    },
    folder: async () => ({ id: 'f' }),
    importModel: async () => ({ success: false }),
  }
  return { state, platform }
}

describe('the read after a save', () => {
  let tmp: string
  let dir: string
  let fake: ReturnType<typeof fakePlatform>
  const savedHome = process.env.HOME

  const json = (rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'))
  const setLocal = (rel: string, change: (doc: any) => void) => {
    const doc = json(rel)
    change(doc)
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(doc, null, 2))
  }
  const save = (saveId: string) => runSave({ dir, saveId, deletions: 0 }, {
    platform: fake.platform, binding: BINDING, removeReadBackup: (d, id) => removeReadBackup(d, id, BINDING),
  })
  const read = (input: Record<string, unknown> = {}) => runRead({ directory_path: dir, ...input }, env, { exporter: fake.platform })
  const record = () => withInterviewLock(dir, BINDING, async (tx) => tx.record)
  const backupThere = () => fs.existsSync(path.join(dir, readBackupRel('save-1')))

  beforeEach(async () => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-read-after-save-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    resetSavesForTest()
    resetRunningForTest()
    fake = fakePlatform()
    await writeModelDirectory(dir, clone(fake.state.model) as SplitModel)
    fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.dethereal', 'scope.json'), JSON.stringify({ system_name: 'Shop' }, null, 2))
    // The interview's own files first, so the machine's key exists before the baseline is signed.
    await withInterviewLock(dir, BINDING, (tx) => tx.commit({
      record: {
        ...emptyRecord(),
        unpushed_gen: 1,
        values: { 'b-dmz': { ingress: { basis: 'change_set', value: 'waf', source: 'change_set', written_by_server: true } } },
      } as never,
      server: { unpushed: [{ element: 'component:c-web', all: true }], platform_ids: {}, asked: [] },
    }))
    const signed = await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(clone(fake.state.model)))
    await writeSyncJson(dir, { platform_model_id: 'm-1', platform_url: ORIGIN, platform_baseline: signed.record })
    setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
  })
  afterEach(() => {
    resetSavesForTest()
    resetProjectRoot()
    process.env.HOME = savedHome
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('an edit made on the platform during the save reaches the next read through the save\'s outcome', async () => {
    // A person changes the zone's answer in the editor while the save runs.
    fake.state.afterPush = () => { fake.state.model.attributes.boundaries['b-dmz'].attributes = { ingress: 'none' } }
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 1, items: [{ id: 'b-dmz', fields: ['attributes'] }] } } })
    // The baseline taken over to the platform as it is now: the read's own comparison sees no edit, only the outcome does.
    const sync = JSON.parse(fs.readFileSync(path.join(dir, '.dethereal', 'sync.json'), 'utf8'))
    sync.platform_baseline = (await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(clone(fake.state.model)))).record
    fs.writeFileSync(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify(sync, null, 2))
    const r = await read()
    expect(r).toMatchObject({ ok: true, data: { status: 'read', push_outcome: { status: 'saved' }, edits_seen: { from_save: { total: 1 } } } })
    expect((await record()).values['b-dmz']!.ingress!.edited).toBe(true)
    // The files hold the platform's answer.
    expect(json('attributes/boundaries/b-dmz.json').attributes.ingress).toBe('none')
    // Shown once.
    const again = await read()
    expect(again).toMatchObject({ ok: true, data: { status: 'read' } })
    expect(again.ok && again.data.push_outcome).toBeUndefined()
  })

  it('another sign-in\'s read is not held by a save this sign-in finished, and never shows its outcome', async () => {
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
    const otherToken = `x.${Buffer.from(JSON.stringify({ sub: 'sub-someone-else' })).toString('base64url')}.y`
    const r = await runRead({ directory_path: dir }, { ...env, identityToken: otherToken }, { exporter: fake.platform })
    expect(r).toMatchObject({ ok: true, data: { status: 'read' } })
    expect(r.ok && r.data.push_outcome).toBeUndefined()
  })

  it('a refused save\'s backup outlives a save that leaves answers unsaved', async () => {
    // The platform changed since the last sync: the save is refused.
    fake.state.model.attributes.boundaries['b-dmz'].attributes = { ingress: 'none' }
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'refused' } })
    const r = await read({ after_refused_save: true })
    expect(r).toMatchObject({ ok: true, data: { status: 'read', backup_path: readBackupRel('save-1') } })
    expect(backupThere()).toBe(true)
    // The person's re-apply, saved partway: an answer written while the save runs stays unsaved.
    setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
    fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'during the save' } })
    expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
    expect(json(SIDECAR_REL).unpushed).toEqual([{ element: 'component:c-web', all: true }])
    expect(backupThere()).toBe(true)
  })

  it('a clean save after the refusal removes the backup', async () => {
    fake.state.model.attributes.boundaries['b-dmz'].attributes = { ingress: 'none' }
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'refused' } })
    expect(await read({ after_refused_save: true })).toMatchObject({ ok: true, data: { status: 'read' } })
    setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
    expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' }, backup: 'removed' })
    expect(backupThere()).toBe(false)
    expect((await record()).refusal_read).toBeUndefined()
    // The refusal is done with: the next clean save has no backup to speak of.
    setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: true } })
    const next = await save('save-3')
    expect(next).toMatchObject({ outcome: { status: 'saved' } })
    expect(next).not.toHaveProperty('backup')
    expect((await record()).refusal_read).toBeUndefined()
    // And no second read over unsaved answers: the refused save is no longer the last one.
    expect(await read({ after_refused_save: true })).toMatchObject({ ok: false, code: 'no_refusal_on_record' })
  })

  it('a clean save after a pause save removes the backup, and the refusal is done with', async () => {
    fake.state.model.attributes.boundaries['b-dmz'].attributes = { ingress: 'none' }
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'refused' } })
    expect(await read({ after_refused_save: true })).toMatchObject({ ok: true, data: { status: 'read' } })
    setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
    fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'during the save' } })
    const paused = await save('save-2')
    expect(paused).toMatchObject({ outcome: { status: 'saved' } })
    expect(paused).not.toHaveProperty('backup')
    expect(backupThere()).toBe(true)
    expect((await record()).refusal_read).toBe('save-1')
    fake.state.afterPush = null
    expect(await save('save-3')).toMatchObject({ outcome: { status: 'saved' }, backup: 'removed' })
    expect(backupThere()).toBe(false)
    expect((await record()).refusal_read).toBeUndefined()
  })

  describe('on a platform with sign-in turned off', () => {
    beforeEach(() => { authOff.on = true })
    afterEach(() => { authOff.on = false })

    it('binds a save to the platform alone, so it lands, is read and taken over; a later sign-in reads it as another\'s', async () => {
      const bound = journalBinding(undefined, ORIGIN)
      expect(bound).toEqual({ origin: ORIGIN, sub: NO_AUTH_SUB })
      const noAuth = bound as { origin: string; sub: string }
      const saveAs = (saveId: string) => runSave({ dir, saveId, deletions: 0 }, { platform: fake.platform, binding: noAuth })
      expect(await saveAs('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      // The read, with no identity, shows its outcome.
      const r = await runRead({ directory_path: dir }, { client: {} as never, identityToken: undefined, platformUrl: ORIGIN }, { exporter: fake.platform })
      expect(r).toMatchObject({ ok: true, data: { status: 'read', push_outcome: { status: 'saved' } } })
      // A next save of the same folder goes ahead over the entry.
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: true } })
      expect(await saveAs('save-2')).toMatchObject({ outcome: { status: 'saved' } })
      expect(await withInterviewLock(dir, noAuth, async (tx) => tx.push.status)).toBe('ok')
      // Seen by a real sign-in, it is another sign-in's.
      expect(await withInterviewLock(dir, BINDING, async (tx) => tx.push.status)).toBe('other_sign_in')
    })

    it('still binds to the identity when there is one', () => {
      expect(journalBinding(token, ORIGIN)).toEqual(BINDING)
      authOff.on = false
      expect(journalBinding(undefined, ORIGIN)).toEqual({ code: 'no_identity' })
    })
  })
})
