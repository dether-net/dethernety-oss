/**
 * The save as a journaled step machine, against a simulated platform: a save lands once whatever retries, replays,
 * crashes and deadlines come; a retry returns the outcome; only a dead owner is taken over; `unpushed` is cleared
 * only when nothing changed during the save on a record this machine vouches for; the server's clears are sent as
 * nulls on the field's stored keys only while the platform still holds the value the server wrote.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.setConfig({ testTimeout: 30_000 })
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DtUtils, type SplitModel } from '@dethernety/dt-core'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'
import { fakeControls } from './fake-controls.js'

// The push gate has its own tests; here every model passes it unless a test says otherwise.
const gate = vi.hoisted(() => ({ refusal: null as string | null }))
vi.mock('../../../utils/gates.js', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../../../utils/gates.js')
  return { ...actual, pushRefusalDetail: async () => (gate.refusal === null ? null : { text: gate.refusal, codes: ['some_check'] }) }
})

const { writeModelDirectory } = await import('../../../utils/directory-utils.js')
const { writeSyncJson } = await import('../../../utils/sync-utils.js')
const { initProjectRoot, resetProjectRoot } = await import('../../../utils/project-root.js')
const { fingerprintSplitModel, signPlatformBaseline } = await import('../../../utils/platform-baseline.js')
const { withInterviewLock, emptyRecord, SIDECAR_REL } = await import('../../record/index.js')
const { coversClass } = await import('../../changes/unpushed.js')
const { saveBusy, resetSavesForTest, beginSave, endSave } = await import('../../changes/push-state.js')
const { runSave, waitSave, resetRunningForTest, saveEnded, stopSaves, RUN_ID } = await import('../steps.js')
const { deletionsOf, deletionsDigest, refusalField } = await import('../update.js')
const { readEntry, entryBody } = await import('../entry.js')
const { parseFault, faultHook } = await import('../fault.js')
const { runTurn, shownOutcome, waitingOutcome } = await import('../../turn/turn.js')
const { classIdsOf } = await import('../answers.js')
type SavePlatform = import('../platform.js').SavePlatform
type UpdatePushOptions = import('../platform.js').UpdatePushOptions
type SaveDeps = import('../steps.js').SaveDeps
type FaultHook = import('../steps.js').FaultHook

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const BINDING = { origin: 'https://platform-save.example', sub: 'sub-save' }

function platformModel(): any {
  const m = clone(richExport()) as any
  m.attributes.dataFlows['f-1'].classData = { id: 'cls-flow', name: 'Flow' }
  m.dataFlows[0].classData = { id: 'cls-flow', name: 'Flow' }
  m.attributes.dataItems['d-1'].classData = { id: 'cls-data', name: 'Data' }
  m.dataItems[0].classData = { id: 'cls-data', name: 'Data' }
  return m
}

/** A simulated platform: its model, the answers it stores per element (flat keys), and every update sent. */
function fakePlatform(dir: () => string) {
  const controls = fakeControls()
  const state = {
    model: platformModel(),
    answers: {} as Record<string, Record<string, unknown>>,
    updates: [] as SplitModel[],
    /** The options each update was sent with. */
    updateOpts: [] as Array<UpdatePushOptions | undefined>,
    liveFails: false,
    /** The live read carries no classes (as a platform adapter that does not read them). */
    liveWithoutClasses: false,
    /** The export after the push fails (the check's read still answers). */
    exportFails: false,
    update: null as null | ((split: SplitModel) => Promise<{ success: boolean }>),
    /** Each call checks that no lock is held across it: a short transaction must get both locks. */
    assertNoLock: true,
  }
  const noLock = async () => {
    if (!state.assertNoLock) return
    await withInterviewLock(dir(), BINDING, async () => undefined, { lockDeadline: Date.now() + 200 })
  }
  const platform: SavePlatform = {
    ...controls.methods,
    async liveModel() {
      await noLock()
      if (state.liveFails) return null
      const model = clone(state.model)
      return {
        prints: fingerprintSplitModel(model),
        defaultBoundaryId: state.model.structure.defaultBoundary.id,
        ...(state.liveWithoutClasses ? {} : { classes: classIdsOf(model) }),
      }
    },
    async liveAttributes(elementId) {
      await noLock()
      return clone(state.answers[elementId] ?? {})
    },
    folder: async () => ({ id: 'f-unused' }),
    importModel: async () => ({ success: false }),
    async update(_modelId, split, opts) {
      await noLock()
      state.updates.push(clone(split))
      state.updateOpts.push(opts)
      if (state.update) {
        const r = await state.update(split)
        return { success: r.success }
      }
      // The platform applies the sent answers as dt-ws does: a null removes its key, a key not sent is kept.
      for (const group of ['components', 'boundaries', 'dataFlows', 'dataItems'] as const) {
        for (const [id, entry] of Object.entries((split.attributes as any)[group] ?? {})) {
          const flat = flatten((entry as any).attributes ?? {})
          const stored = { ...(state.answers[id] ?? {}) }
          for (const [k, v] of Object.entries(flat)) {
            if (v === null) delete stored[k]
            else stored[k] = v
          }
          state.answers[id] = stored
        }
      }
      // The platform now holds the model as pushed, its answers as it stores them.
      const held = clone(split) as any
      for (const group of ['components', 'boundaries', 'dataFlows', 'dataItems'] as const) {
        for (const [id, entry] of Object.entries(held.attributes?.[group] ?? {})) {
          (entry as any).attributes = DtUtils.unflattenProperties(clone(state.answers[id] ?? {}))
        }
      }
      delete held.manifest.model.scope
      state.model = held
      return { success: true, idMapping: new Map() }
    },
    async exportModel() {
      await noLock()
      if (state.liveFails || state.exportFails) return null
      // The answers the platform stores, where it holds any for an element.
      const held = clone(state.model) as any
      for (const group of ['components', 'boundaries', 'dataFlows', 'dataItems'] as const) {
        for (const [id, entry] of Object.entries(held.attributes?.[group] ?? {})) {
          if (state.answers[id]) (entry as any).attributes = DtUtils.unflattenProperties(clone(state.answers[id]))
        }
      }
      return held
    },
  }
  return { state, platform, controls }
}

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (Array.isArray(v)) v.forEach((item, i) => (item && typeof item === 'object' ? flatten(item as Record<string, unknown>, `${key}[${i}]`, out) : (out[`${key}[${i}]`] = item)))
    else if (v && typeof v === 'object') flatten(v as Record<string, unknown>, key, out)
    else out[key] = v
  }
  return out
}

describe('the save', () => {
  let tmp: string
  let dir: string
  let fake: ReturnType<typeof fakePlatform>
  const savedHome = process.env.HOME

  const recordBaseline = async () => {
    const signed = await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(clone(fake.state.model)))
    expect(signed.record).not.toBeNull()
    await writeSyncJson(dir, { platform_model_id: 'm-1', platform_url: 'x', platform_baseline: signed.record })
  }
  /** The interview's record and server keys, as the server writes them. */
  const seed = async (record: Record<string, unknown> = {}, unpushed: unknown[] = [{ element: 'component:c-web', all: true }]) => {
    await withInterviewLock(dir, BINDING, (tx) => tx.commit({
      record: { ...emptyRecord(), unpushed_gen: 3, ...record } as never,
      server: { unpushed, platform_ids: {}, asked: [] },
    }))
  }
  const entry = async () => withInterviewLock(dir, BINDING, async (tx) => (tx.push.status === 'ok' ? readEntry(tx.push.body) : null))
  const sidecar = () => JSON.parse(fs.readFileSync(path.join(dir, SIDECAR_REL), 'utf8'))
  const record = () => JSON.parse(fs.readFileSync(path.join(dir, '.dethereal', 'interview-record.json'), 'utf8'))
  const deps = (extra: Partial<SaveDeps> = {}): SaveDeps => ({ platform: fake.platform, binding: BINDING, ...extra })
  const save = (saveId = 'save-1', extra: Partial<SaveDeps> = {}, deletions = 0) => runSave({ dir, saveId, deletions }, deps(extra))
  /** The platform's export as dt-core's: no answer entry for an element without answers. */
  const platformDropsEmptyAnswers = () => {
    const exportAll = fake.platform.exportModel
    fake.platform.exportModel = async (id) => {
      const m = await exportAll(id)
      for (const group of Object.values((m?.attributes ?? {}) as Record<string, Record<string, { attributes?: Record<string, unknown> }> | undefined>)) {
        for (const [el, entry] of Object.entries(group ?? {})) if (!Object.values(entry?.attributes ?? {}).some((v) => v !== null)) delete group![el]
      }
      return m
    }
  }

  beforeEach(async () => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-save-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    gate.refusal = null
    fake = fakePlatform(() => dir)
    await writeModelDirectory(dir, clone(fake.state.model))
    await recordBaseline()
    await seed()
    resetSavesForTest()
    resetRunningForTest()
  })
  afterEach(() => {
    resetProjectRoot()
    process.env.HOME = savedHome
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  describe('a save that lands', () => {
    it('pushes once, records the outcome, and clears unpushed', async () => {
      const r = await save()
      expect(r).toMatchObject({ kind: 'outcome', outcome: { status: 'saved', code: 'saved', model_id: 'm-1' } })
      expect(fake.state.updates).toHaveLength(1)
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'done', outcome: { status: 'saved' } })
      expect(sidecar().unpushed).toEqual([])
      expect(await saveBusy(dir)).toBe(false)
    })

    it('an element with a class and no answers is no edit, and the next save is not refused', async () => {
      platformDropsEmptyAnswers()
      // Classified, nothing answered yet: the file holds the stub's empty answers, the platform none.
      fake.state.model.attributes.components['c-web'].attributes = {}
      fake.state.answers['c-web'] = {}
      await writeModelDirectory(dir, clone(fake.state.model))
      const file = path.join(dir, 'attributes', 'components', 'c-web.json')
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), attributes: { tls: null } }, null, 2))
      await recordBaseline()
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'saved', edits_seen: { count: 0 } } })
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', code: 'saved', edits_seen: { count: 0 } } })
    })

    it('names what it added and removed, in its reply, its retry and its outcome as a later turn or read shows it', async () => {
      // Two parts new in the files (one name with a control character, shown without it), one the platform holds
      // that the files no longer do.
      const local = clone(fake.state.model)
      const bell = String.fromCodePoint(7)
      local.structure.defaultBoundary.components.push({ id: 'c-queue', name: 'Queue', type: 'STORE', positionX: 7, positionY: 8 })
      local.structure.defaultBoundary.components.push({ id: 'c-jobs', name: `Job${bell}runner`, type: 'PROCESS', positionX: 9, positionY: 9 })
      await writeModelDirectory(dir, local)
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      const names = { added: ['Job runner', 'Queue'], removed: ['Only there'], added_total: 2, removed_total: 1 }
      expect(await save('save-1', {}, 1)).toMatchObject({ kind: 'outcome', outcome: { status: 'saved', code: 'saved' }, ...names })
      expect(record().last_save).toEqual({ save_id: 'save-1', ...names })
      const shown = () => withInterviewLock(dir, BINDING, async (tx) => {
        const w = waitingOutcome(tx)
        return w ? shownOutcome(w.outcome, w.names) : undefined
      })
      expect(await shown()).toEqual({ status: 'saved', code: 'saved', model_id: 'm-1', ...names })
      expect(await save('save-1', {}, 1)).toMatchObject({ kind: 'outcome', save_id: 'save-1', ...names })
      // A save that adds and removes nothing says so: empty lists, never the last one's names.
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' }, added: [], removed: [], added_total: 0, removed_total: 0 })
      expect(await shown()).toMatchObject({ status: 'saved', added: [], removed: [], added_total: 0, removed_total: 0 })
    })

    it('names nothing removed that the platform still holds after the push', async () => {
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      // The platform takes the push but keeps the part it left out.
      fake.state.update = async (split) => {
        const held = clone(split) as any
        held.dataItems.push({ id: 'd-gone', name: 'Only there' })
        delete held.manifest.model.scope
        fake.state.model = held
        return { success: true }
      }
      expect(await save('save-1', {}, 1)).toMatchObject({ outcome: { status: 'saved' }, removed: [], removed_total: 0 })
    })

    it('returns the recorded outcome on a retry, without pushing again', async () => {
      await save()
      const again = await save()
      expect(again).toMatchObject({ kind: 'outcome', outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('returns an earlier save\'s outcome not yet shown alongside a new one, and two saves run without one between', async () => {
      await save('save-1')
      const second = await save('save-2')
      expect(second).toMatchObject({ kind: 'outcome', save_id: 'save-2', earlier: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(2)
    })

    it('sends the derived module list and the model as the files hold it', async () => {
      await save()
      const sent = fake.state.updates[0]!
      expect(Object.keys(sent.attributes.components ?? {})).toContain('c-web')
      expect(Array.isArray(sent.manifest.modules)).toBe(true)
    })
  })

  describe('answers the platform already holds', () => {
    const skipped = (n = 0) => [...(fake.state.updateOpts[n]?.unchangedAnswers ?? [])].sort()
    const writeFiles = async (edit: (m: any) => void) => {
      const local = clone(fake.state.model)
      edit(local)
      await writeModelDirectory(dir, local)
    }

    it('are not written again: every element whose class and answers the platform holds', async () => {
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(skipped()).toEqual(['b-dmz', 'c-web', 'd-1', 'f-1'])
    })

    it('an element whose answer changed is written', async () => {
      await writeFiles((m) => { m.attributes.components['c-web'].attributes = { tls: false } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(skipped()).toEqual(['b-dmz', 'd-1', 'f-1'])
    })

    it('an element whose class changed is written', async () => {
      await writeFiles((m) => {
        m.structure.defaultBoundary.boundaries[0].components[0].classData = { id: 'cls-api', name: 'API' }
        m.attributes.components['c-web'].classData = { id: 'cls-api', name: 'API' }
      })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(skipped()).toEqual(['b-dmz', 'd-1', 'f-1'])
    })

    it('a new element is written', async () => {
      await writeFiles((m) => {
        m.structure.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 1, positionY: 1, classData: { id: 'cls-web', name: 'Web server' } })
        m.attributes.components['c-new'] = { elementId: 'c-new', elementType: 'component', classData: { id: 'cls-web', name: 'Web server' }, attributes: { tls: true } }
      })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(skipped()).toEqual(['b-dmz', 'c-web', 'd-1', 'f-1'])
    })

    it('a live read without the classes skips nothing', async () => {
      fake.state.liveWithoutClasses = true
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
      expect(skipped()).toEqual([])
    })

    it('a read before the write that fails sends nothing', async () => {
      const realLive = fake.platform.liveModel
      let reads = 0
      fake.platform.liveModel = async (id) => (++reads === 2 ? null : realLive(id))
      expect(await save()).toMatchObject({ outcome: { status: 'failed', code: 'platform_unreachable' } })
      expect(reads).toBe(2)
      expect(fake.state.updates).toHaveLength(0)
    })
  })

  describe('refusals before anything is sent', () => {
    it('reads a value set on a holder link on the platform since the last read as a platform change', async () => {
      const web = fake.state.model.structure.defaultBoundary.boundaries[0].components[0]
      expect(web.id).toBe('c-web')
      web.dataItemLinkValues = { 'd-1': { dtx_example_level: 'high' } }
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC', refusal: { changed_ids: ['c-web'], changes_total: 1 } } })
      expect(fake.state.updates).toHaveLength(0)
    })

    it('records a platform change as a typed refusal and keeps unpushed: the all entry still covers the class', async () => {
      fake.state.model.attributes.components['c-web'].attributes = { tls: 'colleague' }
      const r = await save()
      expect(r).toMatchObject({
        kind: 'outcome',
        outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC', refusal: { code: 'PLATFORM_CHANGED_SINCE_SYNC', baseline: 'verified', changed_ids: ['c-web'], changes_total: 1 } },
      })
      expect((r as any).outcome.refusal.revision).toMatch(/^[0-9a-f]{64}$/)
      expect(fake.state.updates).toHaveLength(0)
      const kept = sidecar().unpushed
      expect(kept).toEqual([{ element: 'component:c-web', all: true }])
      expect(coversClass(kept, 'component:c-web', 'attributes')).toBe(true)
      // The next save starts from it: the refused save's id is recorded for its read backup.
      fake.state.model = platformModel()
      await recordBaseline()
      await save('save-2')
      expect(await entry()).toMatchObject({ save_id: 'save-2', refused_save_id: 'save-1' })
    })

    it('refuses a deletions count that differs from what the update would delete, with the real count', async () => {
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      const r = await save('save-1', {}, 0)
      expect(r).toMatchObject({ kind: 'outcome', outcome: { status: 'refused', code: 'deletions_mismatch', deletions_counted: 1 } })
      // The reply names them, from the platform's read; the journal keeps the count only.
      expect(r).toMatchObject({ deleting: [{ id: 'd-gone', kind: 'data_item', name: 'Only there' }] })
      expect(JSON.stringify(await entry())).not.toContain('Only there')
      expect(fake.state.updates).toHaveLength(0)
      const ok = await save('save-2', {}, 1)
      expect(ok).toMatchObject({ outcome: { status: 'saved' } })
    })

    it('deletes only the set the approval named: the same count of other elements is refused, sending nothing', async () => {
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      const other = await runSave({ dir, saveId: 'save-1', deletions: 1, deletionsDigest: deletionsDigest(['d-other']) }, deps())
      expect(other).toMatchObject({ kind: 'outcome', outcome: { status: 'refused', code: 'deletions_set_changed', deletions_counted: 1 }, deleting: [{ id: 'd-gone', kind: 'data_item', name: 'Only there' }] })
      expect(fake.state.updates).toHaveLength(0)
      // The set it names: saved.
      const same = await runSave({ dir, saveId: 'save-2', deletions: 1, deletionsDigest: deletionsDigest(['d-gone']) }, deps())
      expect(same).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a save that deletes nothing never fails on a digest: a wrong one or an empty one is not kept, and it saves', async () => {
      // A real-size run sent deletions 0 with a zero digest, and was refused deletions_set_changed for a save that
      // deleted nothing; the count, checked first, allows only the empty set.
      const zero = await runSave({ dir, saveId: 'save-1', deletions: 0, deletionsDigest: '0000000000000000' }, deps())
      expect(zero).toMatchObject({ outcome: { status: 'saved' } })
      expect(await entry()).not.toHaveProperty('deletions_digest')
      const empty = await runSave({ dir, saveId: 'save-2', deletions: 0, deletionsDigest: '' }, deps())
      expect(empty).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(2)
    })

    it('a save that deletes something still holds its count: a digest is no way around it', async () => {
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      const r = await runSave({ dir, saveId: 'save-1', deletions: 0, deletionsDigest: deletionsDigest(['d-gone']) }, deps())
      expect(r).toMatchObject({ outcome: { status: 'refused', code: 'deletions_mismatch', deletions_counted: 1 } })
      // An empty digest with a count is the count alone, as a save without one.
      expect(await runSave({ dir, saveId: 'save-2', deletions: 1, deletionsDigest: '' }, deps())).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a takeover keeps the set its save started with', async () => {
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      class Crash extends Error {}
      const crash: FaultHook = faultHook(parseFault('crash_at:started')!, () => { throw new Crash() })
      const digest = deletionsDigest(['d-gone'])
      await expect(runSave({ dir, saveId: 'save-1', deletions: 1, deletionsDigest: digest }, deps({ fault: crash }))).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      expect(await save('save-2')).toMatchObject({ kind: 'save_unfinished', save_id: 'save-1', deletions: 1, deletions_digest: digest })
      expect(await runSave({ dir, saveId: 'save-1', deletions: 1 }, deps())).toEqual({ kind: 'refused', code: 'deletions_changed' })
      expect(await runSave({ dir, saveId: 'save-1', deletions: 1, deletionsDigest: digest }, deps())).toMatchObject({ outcome: { status: 'saved' } })
    })

    it('refuses what the push gate refuses, with its text in the reply only', async () => {
      gate.refusal = 'Push refused: something the gate says.'
      const r = await save()
      expect(r).toMatchObject({ kind: 'outcome', outcome: { status: 'refused', code: 'push_refused', gate_failed: ['some_check'] }, gate: 'Push refused: something the gate says.' })
      expect(JSON.stringify(await entry())).not.toContain('gate says')
      expect(fake.state.updates).toHaveLength(0)
    })

    it('records an unreadable platform as unreachable', async () => {
      fake.state.liveFails = true
      expect(await save()).toMatchObject({ outcome: { status: 'failed', code: 'platform_unreachable' } })
    })

    it('records a platform that answered without its holding details as such, at the check and at the read before the write, and sends nothing', async () => {
      const realLive = fake.platform.liveModel
      fake.platform.liveModel = async () => 'holding_details_unread'
      expect(await save()).toMatchObject({ outcome: { status: 'failed', code: 'holding_details_unread' } })
      expect(fake.state.updates).toHaveLength(0)
      let reads = 0
      fake.platform.liveModel = async (id) => (++reads === 2 ? 'holding_details_unread' : realLive(id))
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'failed', code: 'holding_details_unread' } })
      expect(reads).toBe(2)
      expect(fake.state.updates).toHaveLength(0)
    })

    it('refuses while a read of the platform model runs into the folder', async () => {
      const token = await beginSave(dir, 'reading')
      expect(await save()).toEqual({ kind: 'refused', code: 'read_running' })
      await endSave(dir, token)
    })

    it('refuses with no identity, and a folder that is not a model', async () => {
      expect(await save('save-1', { binding: null })).toEqual({ kind: 'refused', code: 'no_identity' })
      fs.writeFileSync(path.join(dir, 'manifest.json'), '{"name":"web-app"}')
      expect(await save()).toEqual({ kind: 'refused', code: 'not_model_dir' })
    })
  })

  describe('unpushed', () => {
    it('is kept whole when a change set committed during the save', async () => {
      fake.state.update = async () => {
        await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: { ...tx.record, unpushed_gen: (tx.record.unpushed_gen ?? 0) + 1 } }))
        return { success: true }
      }
      fake.state.assertNoLock = false
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })

    it('is kept whole on a record this machine cannot vouch for', async () => {
      const file = path.join(dir, '.dethereal', 'interview-record.json')
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"unpushed_gen": 3', '"unpushed_gen": 4'))
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })

    it('is kept when the push fails', async () => {
      fake.state.update = async () => ({ success: false })
      expect(await save()).toMatchObject({ outcome: { status: 'failed', code: 'push_failed' } })
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })
  })

  describe('owners, retries and replays', () => {
    const plant = async (body: Record<string, unknown>) => {
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({ push: body }))
    }
    const unfinished = (owner: { pid: number; run_id: string }, step = 'pushing', saveId = 'save-1') => entryBody({
      save_id: saveId, kind: 'update', owner, step_at: Date.now(), step: step as never, deletions: 0,
      gen: 3, model_id: 'm-1',
    })

    it('says still_saving while another live process owns the save, and takes over a dead one\'s', async () => {
      await plant(unfinished({ pid: 424242, run_id: 'a'.repeat(32) }))
      expect(await save('save-1', { alive: () => true })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      expect(fake.state.updates).toHaveLength(0)
      const r = await save('save-1', { alive: () => false })
      expect(r).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('says save_unfinished for a new save while a dead owner\'s save is unfinished, still_saving while it lives', async () => {
      await plant(unfinished({ pid: 424242, run_id: 'a'.repeat(32) }, 'clearing', 'save-old'))
      expect(await save('save-new', { alive: () => true })).toEqual({ kind: 'still_saving', save_id: 'save-old' })
      expect(await save('save-new', { alive: () => false })).toEqual({ kind: 'save_unfinished', save_id: 'save-old', deletions: 0, deleting: [], deleting_count: 0 })
      expect(fake.state.updates).toHaveLength(0)
    })

    it('names no deletions for an unfinished save that already pushed: they are done', async () => {
      await plant(unfinished({ pid: 424242, run_id: 'a'.repeat(32) }, 'pushed', 'save-old'))
      expect(await save('save-new', { alive: () => false })).toEqual({ kind: 'save_unfinished', save_id: 'save-old', deletions: 0 })
    })

    it('names an unfinished save with the deletions it started with, and the elements by name, so its retry can send them', async () => {
      // The files no longer hold the flow: a save deletes it.
      const flows = path.join(dir, 'dataflows.json')
      fs.writeFileSync(flows, JSON.stringify({ dataFlows: [] }, null, 2))
      fs.rmSync(path.join(dir, 'attributes', 'dataFlows', 'f-1.json'), { force: true })
      class Crash extends Error {}
      const crash: FaultHook = faultHook(parseFault('crash_at:started')!, () => { throw new Crash() })
      await expect(save('save-1', { fault: crash }, 1)).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      // Another save, after a compaction lost the first's inputs: the count, and what it deletes by the baseline.
      const r = await save('save-2')
      expect(r).toEqual({ kind: 'save_unfinished', save_id: 'save-1', deletions: 1, deleting: [{ id: 'f-1', kind: 'flow', name: 'Query' }], deleting_count: 1 })
      // Retried as named: taken over (not refused deletions_changed), and it saves.
      expect(await save('save-1', {}, 1)).toMatchObject({ kind: 'outcome', save_id: 'save-1', outcome: { status: 'saved' } })
    })

    for (const step of ['started', 'clearing', 'pushing', 'pushed'] as const) {
      it(`lands exactly once after a crash at ${step}`, async () => {
        class Crash extends Error {}
        const crash: FaultHook = faultHook(parseFault(`crash_at:${step}`)!, () => { throw new Crash() })
        await expect(save('save-1', { fault: crash })).rejects.toBeInstanceOf(Crash)
        expect((await entry())?.step).toBe(step)
        // The next run (its owner's run no longer runs the save) takes it over and finishes it.
        const r = await save('save-1')
        expect(r).toMatchObject({ outcome: { status: 'saved' } })
        expect(fake.state.updates).toHaveLength(1)
      })
    }

    it('refuses to take over a save whose model the manifest no longer names: finished as refused, the folder free again', async () => {
      await plant(unfinished({ pid: 424242, run_id: 'a'.repeat(32) }))
      const file = path.join(dir, 'manifest.json')
      const m = JSON.parse(fs.readFileSync(file, 'utf8'))
      m.model.id = 'm-2'
      fs.writeFileSync(file, JSON.stringify(m, null, 2))
      const refusedTakeover = { kind: 'outcome', save_id: 'save-1', outcome: { status: 'refused', code: 'model_changed', model_id: 'm-1' } }
      expect(await save('save-1', { alive: () => false })).toEqual(refusedTakeover)
      expect(fake.state.updates).toHaveLength(0)
      expect(await entry()).toMatchObject({ step: 'done', model_id: 'm-1', outcome: { code: 'model_changed' } })
      // Asked again, the same answer; a new save is not held up by it.
      expect(await save('save-1')).toEqual(refusedTakeover)
      // (The new save runs on the manifest's model, so whatever it ends with is its own outcome, not the old save's.)
      expect(await save('save-2')).toMatchObject({ kind: 'outcome', save_id: 'save-2' })
      expect(await entry()).toMatchObject({ save_id: 'save-2' })
    })

    it('a save another sign-in made refuses every save here, an import\'s too, and nothing is committed over it', async () => {
      await plant(unfinished({ pid: 424242, run_id: 'a'.repeat(32) }))
      const other = { ...BINDING, sub: 'sub-someone-else' }
      expect(await save('save-2', { binding: other, alive: () => false })).toEqual({ kind: 'refused', code: 'other_sign_in' })
      expect(await save('save-1', { binding: other, alive: () => false })).toEqual({ kind: 'refused', code: 'other_sign_in' })
      const file = path.join(dir, 'manifest.json')
      const m = JSON.parse(fs.readFileSync(file, 'utf8'))
      m.model.id = null
      fs.writeFileSync(file, JSON.stringify(m, null, 2))
      expect(await save('save-3', { binding: other })).toEqual({ kind: 'refused', code: 'other_sign_in' })
      expect(fake.state.updates).toHaveLength(0)
      expect(await entry()).toMatchObject({ save_id: 'save-1', owner: { pid: 424242 } })
    })

    it('a save another sign-in finished does not hold this one: its entry is replaced, its outcome never shown', async () => {
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({ push: entryBody({ ...readEntry(unfinished({ pid: 424242, run_id: 'a'.repeat(32) }))!, step: 'done', outcome: { status: 'saved', code: 'saved', model_id: 'm-1' } }) }))
      const other = { ...BINDING, sub: 'sub-someone-else' }
      const r = await save('save-b', { binding: other })
      expect(r).toMatchObject({ kind: 'outcome', save_id: 'save-b', outcome: { status: 'saved' } })
      expect(r).not.toHaveProperty('earlier')
      expect(fake.state.updates).toHaveLength(1)
      // The first sign-in now sees the other's finished save, and its next save replaces that in turn.
      expect(await save('save-a2')).toMatchObject({ kind: 'outcome', save_id: 'save-a2' })
    })

    it('refuses a save where this machine\'s state folder would put the journal inside the project, writing nothing', async () => {
      process.env.HOME = path.join(dir, '..', 'home-in-project')
      fs.mkdirSync(process.env.HOME, { recursive: true })
      expect(await save('save-1')).toEqual({ kind: 'refused', code: 'journal_in_project' })
      expect(fake.state.updates).toHaveLength(0)
    })

    it('two runs of one save push once', async () => {
      const [a, b] = await Promise.all([save('save-1'), save('save-1')])
      expect(fake.state.updates).toHaveLength(1)
      const kinds = [a.kind, b.kind].sort()
      expect(kinds).toContain('outcome')
    })
  })

  describe('the fence', () => {
    const turn = (turnId: string) => runTurn({
      directory_path: dir, turn_id: turnId,
      changes: [{ op: 'element.upsert', id: 'c-new', kind: 'component', name: 'New', component_type: 'PROCESS', parent: 'b-root', position: { x: 600, y: 600 } }],
    } as never, { client: null, identityToken: `x.${Buffer.from(JSON.stringify({ sub: BINDING.sub })).toString('base64url')}.y`, platformUrl: BINDING.origin })
    const plantAt = async (owner: { pid: number; run_id: string }, outcome?: Record<string, unknown>) => {
      const t = Date.now()
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({ push: entryBody({
        save_id: 'save-x', kind: 'update', owner, step_at: t, step: outcome ? 'done' : 'pushing', deletions: 0,
        gen: 3, model_id: 'm-1', ...(outcome ? { outcome } : {}),
      } as never) }))
    }
    beforeEach(() => {
      // The model as the interview writes it.
      const J = (v: unknown) => JSON.stringify(v, null, 2)
      fs.writeFileSync(path.join(dir, 'manifest.json'), J({ schemaVersion: '2.0.0', format: 'split', model: { id: 'm-1', name: 'T', defaultBoundaryId: 'b-root' }, modules: [] }))
      fs.writeFileSync(path.join(dir, 'structure.json'), J({ defaultBoundary: { id: 'b-root', name: 'T', components: [{ id: 'c-api', name: 'API', type: 'PROCESS', positionX: 0, positionY: 0 }], boundaries: [] } }))
      fs.writeFileSync(path.join(dir, 'dataflows.json'), J({ dataFlows: [] }))
      fs.writeFileSync(path.join(dir, 'data-items.json'), J({ dataItems: [] }))
      fs.rmSync(path.join(dir, 'attributes'), { recursive: true, force: true })
    })

    it('refuses a change set while another process runs a save, and as save_unfinished once that owner is gone', async () => {
      await plantAt({ pid: process.ppid, run_id: 'b'.repeat(32) })
      expect(await turn('t-1')).toMatchObject({ ok: false, code: 'push_running' })
      // This process, under a run that is not this one: the owner is gone.
      await plantAt({ pid: process.pid, run_id: 'c'.repeat(32) })
      expect(await turn('t-2')).toMatchObject({ ok: false, code: 'save_unfinished' })
      // Finished, the save fences nothing.
      await plantAt({ pid: process.ppid, run_id: 'b'.repeat(32) }, { status: 'saved', code: 'saved' })
      expect(await turn('t-3')).toMatchObject({ ok: true })
    })
  })

  describe('the dev fault hook', () => {
    it('reads its kinds and refuses anything else', () => {
      expect(parseFault('delay:pushing:65000')).toEqual({ kind: 'delay', step: 'pushing', ms: 65000 })
      expect(parseFault('timeout_after:pushed')).toEqual({ kind: 'timeout_after', step: 'pushed' })
      for (const bad of ['delay:pushing', 'delay:pushing:120001', 'crash_at:nowhere', 'throw_at:pushing:5', 'boom:pushing']) {
        expect(parseFault(bad), bad).toBeNull()
      }
    })

    it('a platform edit that lands after the check, before the write, refuses the save, and nothing is sent', async () => {
      // As a delay at `pushing` widens it: the person renames an element on the platform while the push waits.
      const editMeanwhile: FaultHook = {
        call: async (step, run) => {
          if (step === 'pushing') fake.state.model.structure.defaultBoundary.boundaries[0].components[0].name = 'Renamed on the platform'
          return run()
        },
        committed: () => undefined,
      }
      const r = await save('save-1', { fault: editMeanwhile })
      expect(r).toMatchObject({ outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC' } })
      expect((r as any).outcome.refusal.changed_ids.length).toBeGreaterThan(0)
      expect(fake.state.updates).toHaveLength(0)
      expect(fake.state.model.structure.defaultBoundary.boundaries[0].components[0].name).toBe('Renamed on the platform')
    })

    it('with no platform edit since the check, the read before the write lets the update run as before', async () => {
      const reads: string[] = []
      const realLive = fake.platform.liveModel
      fake.platform.liveModel = async (id) => {
        reads.push(id)
        return realLive(id)
      }
      const passThrough: FaultHook = { call: async (_step, run) => run(), committed: () => undefined }
      expect(await save('save-1', { fault: passThrough })).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
      // The check's read, then the one right before the write.
      expect(reads).toEqual(['m-1', 'm-1'])
    })

    it('fires once per process: the retry after it runs clean', async () => {
      const hook = faultHook(parseFault('throw_at:pushing')!)
      expect(await save('save-1', { fault: hook })).toMatchObject({ outcome: { status: 'failed', code: 'push_failed' } })
      expect(await save('save-2', { fault: hook })).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })
  })

  describe('the deadline', () => {
    it('replies still_saving with the push in flight, writes its result when it lands, and ends the registration then', async () => {
      let land!: (v: { success: boolean }) => void
      // Held until released; created now, so a release before the push arrives is not lost.
      const landing = new Promise<{ success: boolean }>((resolve) => { land = resolve })
      fake.state.update = () => landing
      const r = await save('save-1', { budgetMs: 1_500 })
      expect(r).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      expect(await saveBusy(dir)).toBe(true)
      // A retry meanwhile waits for it, within its own time: the owner (this run) still runs it.
      expect(await save('save-1', { budgetMs: 300 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      land({ success: true })
      await saveEnded(dir)
      expect(await saveBusy(dir)).toBe(false)
      // The continuation wrote the push's result, then read the platform and wrote `done` (no platform write after it).
      expect(await entry()).toMatchObject({ step: 'done', outcome: { status: 'saved' } })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('records a push that fails after the call\'s time as failed, and nothing after its step once the session changed', async () => {
      let land!: (v: { success: boolean }) => void
      // Held until released; created now, so a release before the push arrives is not lost.
      const landing = new Promise<{ success: boolean }>((resolve) => { land = resolve })
      fake.state.update = () => landing
      await save('save-1', { budgetMs: 1_500 })
      land({ success: false })
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ step: 'done', outcome: { status: 'failed', code: 'push_failed' } })

      let land2!: (v: { success: boolean }) => void
      // Held until released; created now, so a release before the push arrives is not lost.
      const land2ing = new Promise<{ success: boolean }>((resolve) => { land2 = resolve })
      let arrived!: () => void
      const pushArrived = new Promise<void>((resolve) => { arrived = resolve })
      fake.state.update = () => { arrived(); return land2ing }
      let signedIn = true
      await save('save-2', { budgetMs: 1_500, session: async () => (signedIn ? fake.platform : null) })
      // Signed out while the push runs on: its step is recorded, nothing after it.
      await pushArrived
      signedIn = false
      land2({ success: true })
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-2', step: 'pushed' })
    })

    it('a continuation whose own commit fails never reaches the process', async () => {
      let land!: (v: { success: boolean }) => void
      // Held until released; created now, so a release before the push arrives is not lost.
      const landing = new Promise<{ success: boolean }>((resolve) => { land = resolve })
      fake.state.update = () => landing
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        await save('save-1', { budgetMs: 1_500 })
        fs.rmSync(path.join(dir, '.dethereal'), { recursive: true, force: true })
        fs.writeFileSync(path.join(dir, '.dethereal'), 'not a folder')
        land({ success: true })
        await saveEnded(dir)
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(unhandled).not.toHaveBeenCalled()
        expect(await saveBusy(dir)).toBe(false)
      } finally {
        process.off('unhandledRejection', unhandled)
      }
    })

    it('a thrown platform call records failed', async () => {
      const thrown = faultHook(parseFault('throw_at:pushing')!)
      expect(await save('save-1', { fault: thrown })).toMatchObject({ outcome: { status: 'failed', code: 'push_failed' } })
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })
  })

  describe('the facts\' controls', () => {
    /** A confirmed, seen fact with one control placed on the web server. */
    const fwFact = (control: Record<string, unknown> = {}, fact: Record<string, unknown> = {}) => ({
      id: 'f-fw', kind: 'reach', words: 'a firewall in front of it', certainty: 'seen', state: 'confirmed',
      confirmed: [{ elementId: 'c-web', how: 'named' }], shown: [], exceptions: [], likely_different: [],
      controls: [{ key: 'k-fw', classId: 'cls-fw', name: 'k-fw', class: { name: 'Firewall' }, fields: { default_action: 'deny' }, supports: ['c-web'], pushed: 'none', ...control }],
      ...fact,
    })
    const ops = () => fake.controls.calls.map((c) => c.op)
    const control = () => record().facts[0].controls[0]
    const filesControls = (id: string): Array<{ id: string }> => {
      const find = (b: any): any => b.id === id ? b : (b.components ?? []).find((c: any) => c.id === id) ?? (b.boundaries ?? []).map(find).find(Boolean)
      return find(JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).defaultBoundary)?.controls ?? []
    }
    /** The platform takes an attachment into its model, as an export then shows it. */
    const attachOnPlatform = () => {
      fake.controls.set.onSupport = (controlId, ids) => {
        const find = (b: any): any => b.id === ids[0] ? b : (b.components ?? []).find((c: any) => c.id === ids[0]) ?? (b.boundaries ?? []).map(find).find(Boolean)
        const node = find(fake.state.model.structure.defaultBoundary)
        node.controls = [...(node.controls ?? []), { id: controlId, name: 'k-fw' }]
      }
    }
    /** A change to the files, for the next save to push. */
    const setAnswerDirect = (id: string, values: Record<string, unknown>) => {
      const file = path.join(dir, 'attributes', 'components', `${id}.json`)
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      doc.attributes = { ...doc.attributes, ...values }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2))
    }
    const saveWith = (saveId: string, recreateControls: Array<{ fact: string; key: string }>) => runSave({ dir, saveId, deletions: 0, recreateControls }, deps())

    it('makes it, sets its fields, reads its countermeasures, then attaches it; the files take the attachment, and the next save is not refused', async () => {
      await seed({ facts: [fwFact()] })
      attachOnPlatform()
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'saved', controls: { supported: 1, awaiting: 0, unknown: 0, failed: 0 } } })
      // The attachment is the save's own write: not an edit seen.
      expect((r as any).outcome.edits_seen.items.map((i: any) => i.id)).not.toContain('c-web')
      expect(ops()).toEqual(['modelFolder', 'createControl', 'setControlAttributes', 'controlCountermeasures', 'supportControl'])
      expect(fake.controls.calls[1]!.args).toEqual(['k-fw', 'cls-fw', undefined])
      expect(fake.controls.calls[2]!.args).toEqual(['ctl-new-1', 'cls-fw', { default_action: 'deny' }])
      expect(fake.controls.calls[4]!.args).toEqual(['ctl-new-1', ['c-web']])
      expect(control()).toMatchObject({ pushed: 'supported', controlId: 'ctl-new-1' })
      expect(await entry()).not.toHaveProperty('control_creating')
      expect(filesControls('c-web').map((c) => c.id)).toContain('ctl-new-1')
      // The next save keeps the attachment (a push replaces an element's controls) and steps nothing again.
      setAnswerDirect('c-web', { tls: false })
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(fake.state.updates[1]!.structure.defaultBoundary.boundaries![0]!.components![0]!.controls!.map((c: any) => c.id)).toContain('ctl-new-1')
      expect(fake.controls.calls).toHaveLength(5)
    })

    it('makes it in the model\'s folder, read at the step; an unread folder makes nothing', async () => {
      await seed({ facts: [fwFact()] })
      fake.controls.set.folder = 'unread'
      expect(await save()).toMatchObject({ outcome: { status: 'saved', controls: { supported: 0, failed: 1 } } })
      expect(ops()).toEqual(['modelFolder'])
      expect(control()).toMatchObject({ pushed: 'none' })
      fake.controls.set.folder = 'folder-1'
      await save('save-2')
      expect(fake.controls.calls[2]!.args).toEqual(['k-fw', 'cls-fw', 'folder-1'])
    })

    it('makes nothing without a stated field, and nothing for a fact not confirmed and seen, or a control quarantined', async () => {
      await seed({
        facts: [
          fwFact({ fields: {} }),
          { ...fwFact({ key: 'k-3' }), id: 'f-open', state: 'open', confirmed: [] },
          { ...fwFact({ key: 'k-4', quarantined: true }), id: 'f-q' },
        ],
      })
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect((r as any).outcome).not.toHaveProperty('controls')
      expect(fake.controls.calls).toEqual([])
    })

    it('attaches nothing without a countermeasure: made and left, then attached by the next save without making it again', async () => {
      await seed({ facts: [fwFact()] })
      fake.controls.set.countermeasures = 0
      expect(await save()).toMatchObject({ outcome: { status: 'saved', controls: { supported: 0, awaiting: 1 } } })
      expect(ops()).not.toContain('supportControl')
      expect(control()).toMatchObject({ pushed: 'created', controlId: 'ctl-new-1' })
      fake.controls.set.countermeasures = 2
      attachOnPlatform()
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', controls: { supported: 1 } } })
      expect(ops().filter((o) => o === 'createControl')).toHaveLength(1)
      expect(control()).toMatchObject({ pushed: 'supported', controlId: 'ctl-new-1' })
    })

    it('a step that failed is taken up by the next save, and one control\'s failure does not hold another', async () => {
      await seed({ facts: [{ ...fwFact(), controls: [...fwFact().controls, { ...fwFact().controls[0]!, key: 'k-2' }] }] })
      fake.controls.set.attributes = false
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'saved', controls: { supported: 0, failed: 2 } } })
      expect(record().facts[0].controls.map((c: any) => c.pushed)).toEqual(['created', 'created'])
      fake.controls.set.attributes = true
      attachOnPlatform()
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', controls: { supported: 2, failed: 0 } } })
      expect(ops().filter((o) => o === 'createControl')).toHaveLength(2)
    })

    it('a making sent with no id is not known: never made again until the person names it', async () => {
      await seed({ facts: [fwFact()] })
      fake.controls.set.create = async () => 'unknown'
      expect(await save()).toMatchObject({ outcome: { status: 'saved', controls: { unknown: 1 } } })
      expect(control()).toEqual(expect.objectContaining({ pushed: 'unknown' }))
      expect(control()).not.toHaveProperty('controlId')
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
      expect(ops().filter((o) => o === 'createControl')).toHaveLength(1)
      // The person's word, by fact and key as the record folds them.
      fake.controls.set.create = async () => 'ctl-again'
      attachOnPlatform()
      expect(await saveWith('save-3', [{ fact: 'F-FW', key: 'K-FW' }])).toMatchObject({ outcome: { status: 'saved', controls: { supported: 1 } } })
      expect(control()).toMatchObject({ pushed: 'supported', controlId: 'ctl-again' })
    })

    it('a run stopped after sending the making leaves the control not known; its replay makes nothing, whatever the person named', async () => {
      await seed({ facts: [fwFact()] })
      class Crash extends Error {}
      fake.controls.set.create = async () => { throw new Crash() }
      await expect(saveWith('save-1', [{ fact: 'f-fw', key: 'k-fw' }])).rejects.toBeInstanceOf(Crash)
      expect(await entry()).toMatchObject({ step: 'controls', control_creating: { fact: 'f-fw', key: 'k-fw' } })
      resetRunningForTest()
      fake.controls.set.create = async () => 'ctl-twice'
      expect(await saveWith('save-1', [{ fact: 'f-fw', key: 'k-fw' }])).toMatchObject({ outcome: { status: 'saved', controls: { unknown: 1 } } })
      expect(ops().filter((o) => o === 'createControl')).toHaveLength(1)
      expect(control()).toMatchObject({ pushed: 'unknown' })
      expect(await entry()).not.toHaveProperty('control_creating')
    })

    /** The platform and the files with these controls on an element, as a read left them. */
    const withAttached = async (at: (m: any) => any, ids: string[]) => {
      const node = at(fake.state.model)
      node.controls = [...(node.controls ?? []), ...ids.map((id) => ({ id, name: id }))]
      await writeModelDirectory(dir, clone(fake.state.model))
      await recordBaseline()
    }
    const web = (m: any) => m.structure.defaultBoundary.boundaries[0].components[0]
    const dmz = (m: any) => m.structure.defaultBoundary.boundaries[0]
    const sentIds = (at: (m: any) => any, n = 0) => (at(fake.state.updates[n]!).controls ?? []).map((c: any) => c.id)

    it('a weakened value never keeps the old credit past the next save', async () => {
      const { creditedControlIds } = await import('../../../utils/control-credit.js')
      await withAttached(web, ['ctl-w'])
      // Attached and credited; then the person weakens a value (the record's control back to made).
      await seed({ facts: [fwFact({ pushed: 'supported', controlId: 'ctl-w' })] })
      expect((await creditedControlIds(dir)).has('ctl-w')).toBe(true)
      await seed({ facts: [fwFact({ pushed: 'created', controlId: 'ctl-w', fields: { default_action: 'allow' } })] })
      expect((await creditedControlIds(dir)).has('ctl-w')).toBe(false)
      fake.controls.set.countermeasures = 0
      expect(await save()).toMatchObject({ outcome: { status: 'saved', controls: { supported: 0, awaiting: 1 } } })
      expect(fake.controls.calls[0]).toEqual({ op: 'setControlAttributes', args: ['ctl-w', 'cls-fw', { default_action: 'allow' }] })
      expect(control()).toMatchObject({ pushed: 'created', controlId: 'ctl-w' })
      expect((await creditedControlIds(dir)).has('ctl-w')).toBe(false)
      // With a countermeasure from the new value, credited again.
      fake.controls.set.countermeasures = 1
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', controls: { supported: 1 } } })
      expect((await creditedControlIds(dir)).has('ctl-w')).toBe(true)
    })

    it('a library control the interview holds counts as its record says, whatever its library file says', async () => {
      const { creditedControlIds } = await import('../../../utils/control-credit.js')
      fs.mkdirSync(path.join(dir, 'controls'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'controls', 'ctl-lib.json'), JSON.stringify({
        id: 'ctl-lib', name: 'ctl-lib', source: 'declared', lifecycle: 'brownfield',
        classes: [{ classId: 'cls-fw', className: 'Firewall Policy', moduleId: 'm', attributes: { default_action: 'deny' }, platformAttributes: { default_action: 'deny' } }],
      }, null, 2))
      expect((await creditedControlIds(dir)).has('ctl-lib')).toBe(true)
      await seed({ facts: [fwFact({ pushed: 'created', controlId: 'ctl-lib', fields: {} })] })
      expect((await creditedControlIds(dir)).has('ctl-lib')).toBe(false)
    })

    it('a retraction takes the control off the elements the save attached, and writes nothing to the control', async () => {
      await withAttached(web, ['ctl-r'])
      await withAttached(dmz, ['ctl-r'])
      await seed({ facts: [{ ...fwFact({ pushed: 'supported', controlId: 'ctl-r', supports: [], attached: ['b-dmz', 'c-web'].filter((id) => [web, dmz].some((at) => at(fake.state.model).id === id)) }), state: 'retracted', confirmed: [] }] })
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(sentIds(web)).not.toContain('ctl-r')
      // The control itself, and any other model's elements, untouched: no call on it.
      expect(fake.controls.calls).toEqual([])
      expect(control()).not.toHaveProperty('attached')
    })

    it('a placement that shrank without an exception: the save takes the control off what it no longer gives', async () => {
      // A customers entity added into a staff-only part: the placement drops the part; the person excepted nothing.
      await withAttached(web, ['ctl-s'])
      await withAttached((m: any) => m.structure.defaultBoundary.components[0], ['ctl-s'])
      await seed({ facts: [fwFact({ pushed: 'supported', controlId: 'ctl-s', supports: ['c-db'], attached: ['c-db', 'c-web'] }, { confirmed: [{ elementId: 'c-db', how: 'named' }] })] })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(sentIds(web)).not.toContain('ctl-s')
      expect(control()).toMatchObject({ pushed: 'supported', attached: ['c-db'] })
    })

    it('an element excepted after attachment is detached at the next save, and an editor attachment on another element is kept', async () => {
      const flow = (m: any) => m.dataFlows[0]
      await withAttached(web, ['ctl-e'])
      await withAttached(flow, ['ctl-e'])
      await seed({ facts: [fwFact({ pushed: 'supported', controlId: 'ctl-e', supports: ['c-db'], attached: ['c-db', 'c-web'] }, { confirmed: [{ elementId: 'c-db', how: 'named' }], exceptions: [{ elementId: 'C-WEB', words: 'not the web server' }] })] })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(sentIds(web)).not.toContain('ctl-e')
      expect(sentIds(flow)).toContain('ctl-e')
      expect(control()).toMatchObject({ pushed: 'supported' })
    })

    it('a control upserted again, then an element excepted: the next save takes the control off that element', async () => {
      const { applyFactOps, refreshControls } = await import('../../facts/ops.js')
      const { factModel } = await import('../../facts/model-view.js')
      const cdb = (m: any) => m.structure.defaultBoundary.components[0]
      await withAttached(web, ['ctl-u'])
      await withAttached(cdb, ['ctl-u'])
      // Attached by an earlier save on both parts the person confirmed.
      await seed({ facts: [fwFact({ pushed: 'supported', controlId: 'ctl-u', supports: ['c-db', 'c-web'], attached: ['c-db', 'c-web'] }, { confirmed: [{ elementId: 'c-db', how: 'named' }, { elementId: 'c-web', how: 'named' }] })] })
      const FW = { id: 'cls-fw', name: 'Firewall', category: 'Network Security', template: { schema: { properties: { default_action: { type: 'string', enum: ['allow', 'deny'] } } } } }
      const files = { structure: JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')), flows: JSON.parse(fs.readFileSync(path.join(dir, 'dataflows.json'), 'utf8')) }
      const model = factModel(files.structure, Array.isArray(files.flows) ? files.flows : files.flows.dataFlows)
      const ok = (r: any) => { expect(r.ok, JSON.stringify(r.errors)).toBe(true); return r.record }
      // The person's turns, through the real ops: the control restated, then the web server excepted.
      const restated = ok(applyFactOps(record(), model, { turnId: 't-restate', facts: [{ op: 'control.upsert', fact_id: 'f-fw', key: 'k-fw', class_id: 'cls-fw', name: 'k-fw', fields: { default_action: 'deny' } }], controlClasses: new Map([['cls-fw', FW as never]]) }))
      const excepted = refreshControls(ok(applyFactOps(restated, model, { turnId: 't-except', facts: [{ op: 'except', id: 'f-fw', element: 'c-web', words: 'not the web server' }] })), model)
      expect(excepted.facts![0]!.controls![0]).toMatchObject({ supports: ['c-db'], attached: ['c-db', 'c-web'] })
      await seed({ ...excepted })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(sentIds(web)).not.toContain('ctl-u')
      expect(sentIds(cdb)).toContain('ctl-u')
      expect(control()).toMatchObject({ attached: ['c-db'] })
    })

    it('a boundary leaving the placement comes off; an element confirmed later is attached', async () => {
      await withAttached(dmz, ['ctl-b'])
      const dmzId = dmz(fake.state.model).id
      // Placed again on its elements (sent back to made, as the turn does when its elements change).
      await seed({ facts: [fwFact({ pushed: 'created', controlId: 'ctl-b', supports: ['c-db', 'c-web'], attached: [dmzId] }, { confirmed: [{ elementId: 'c-db', how: 'named' }, { elementId: 'c-web', how: 'named' }] })] })
      expect(await save()).toMatchObject({ outcome: { status: 'saved', controls: { supported: 1 } } })
      expect(sentIds(dmz)).not.toContain('ctl-b')
      expect(fake.controls.calls.at(-1)).toEqual({ op: 'supportControl', args: ['ctl-b', ['c-db', 'c-web']] })
      expect(control()).toMatchObject({ pushed: 'supported', controlId: 'ctl-b', attached: ['c-db', 'c-web'] })
    })

    it('a record edited while a making runs: the made control is recorded, quarantined, and never made again', async () => {
      await seed({ facts: [fwFact()] })
      const file = path.join(dir, '.dethereal', 'interview-record.json')
      fake.controls.set.create = async () => {
        // Edited outside the server mid-run: the journal no longer vouches for it.
        const r = JSON.parse(fs.readFileSync(file, 'utf8'))
        r.facts[0].words = 'edited by hand'
        fs.writeFileSync(file, JSON.stringify(r, null, 2))
        return 'ctl-once'
      }
      await save()
      // The fact is quarantined until restated; its control keeps the id this save recorded.
      expect(record().facts[0]).toMatchObject({ quarantined: true })
      expect(control()).toMatchObject({ pushed: 'created', controlId: 'ctl-once' })
      expect(ops().filter((o) => o === 'createControl')).toHaveLength(1)
      await save('save-2')
      expect(ops().filter((o) => o === 'createControl')).toHaveLength(1)
    })

    it('a local change to an attached element during the save keeps the platform\'s attachment in the files', async () => {
      await seed({ facts: [fwFact()] })
      attachOnPlatform()
      const onPlatform = fake.controls.set.onSupport
      fake.controls.set.onSupport = (controlId, ids) => {
        onPlatform(controlId, ids)
        // A turn renames the web server while the save runs.
        const s = JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8'))
        s.defaultBoundary.boundaries[0].components[0].name = 'Web, renamed'
        fs.writeFileSync(path.join(dir, 'structure.json'), JSON.stringify(s, null, 2))
      }
      await save()
      const web = JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).defaultBoundary.boundaries[0].components[0]
      expect(web.name).toBe('Web, renamed')
      expect(web.controls.map((c: any) => c.id)).toContain('ctl-new-1')
    })
  })

  describe('the background chain, the queue and the lifetime', () => {
    const setAnswer = (id: string, values: Record<string, unknown>) => {
      const file = path.join(dir, 'attributes', id.startsWith('f-') ? 'dataFlows' : 'components', `${id}.json`)
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      doc.attributes = { ...doc.attributes, ...values }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2))
    }
    /** The platform's next update waits until released; `reached` settles once it has arrived (the push runs). */
    let reached: Promise<void> = Promise.resolve()
    const holdNextUpdate = () => {
      const realUpdate = fake.platform.update
      let release!: () => void
      let arrived!: () => void
      const held = new Promise<void>((resolve) => { release = resolve })
      reached = new Promise<void>((resolve) => { arrived = resolve })
      let first = true
      fake.platform.update = async (id, split) => {
        if (first) {
          first = false
          arrived()
          await held
        }
        return realUpdate(id, split)
      }
      return () => release()
    }
    const part = (saveId: string, extra: Partial<SaveDeps> = {}) => runSave({ dir, saveId, deletions: 0, background: true }, deps(extra))
    /** Wait for a state, not a time: bounded only by the test's own timeout, so a loaded machine is merely slower. */
    const until = async (holds: () => boolean | Promise<boolean>) => {
      while (!(await holds())) await new Promise((r) => setTimeout(r, 10))
    }
    /** The held push has arrived at the platform (with `holdNextUpdate`), or `n` updates have landed. */
    const untilUpdates = (n: number) => (n === 1 ? reached : until(() => fake.state.updates.length >= n))
    const idle = () => until(async () => !(await saveBusy(dir)))

    it('a part-end save answers saving at once; its outcome reaches the journal', async () => {
      setAnswer('c-web', { tls: false })
      expect(await part('save-1')).toEqual({ kind: 'saving', save_id: 'save-1' })
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'done', outcome: { status: 'saved', code: 'saved' } })
      expect(fake.state.answers['c-web']).toMatchObject({ tls: false })
    })

    it('another save while one runs is busy, and its changes go with the next save', async () => {
      const release = holdNextUpdate()
      setAnswer('c-web', { tls: false })
      expect(await part('save-1')).toEqual({ kind: 'saving', save_id: 'save-1' })
      await untilUpdates(1)
      // A change made while the first push runs.
      setAnswer('f-1', { encrypted: false })
      expect(await part('save-2')).toEqual({ kind: 'busy', save_id: 'save-2' })
      release()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'done', outcome: { status: 'saved' } })
      await idle()
      // The next save takes it.
      expect(await save('save-3')).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(2)
      expect(fake.state.answers['c-web']).toMatchObject({ tls: false })
      expect(fake.state.answers['f-1']).toMatchObject({ encrypted: false })
      expect(sidecar().unpushed).toEqual([])
    })

    it('a waiting save behind a running one waits for it, then runs its own', async () => {
      const release = holdNextUpdate()
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      const waiting = save('save-2')
      setTimeout(release, 50)
      expect(await waiting).toMatchObject({ kind: 'outcome', save_id: 'save-2', outcome: { status: 'saved' } })
      expect(await entry()).toMatchObject({ save_id: 'save-2', outcome: { status: 'saved' } })
    })

    it('a waiting save whose time runs out behind a running one is busy, with nothing of it started', async () => {
      const release = holdNextUpdate()
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      expect(await save('save-2', { budgetMs: 300 })).toEqual({ kind: 'busy', save_id: 'save-2' })
      expect(await entry()).toMatchObject({ save_id: 'save-1' })
      release()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-1', outcome: { status: 'saved' } })
    })

    it('a waiting retry of the running save waits for it and returns its outcome, never busy', async () => {
      const release = holdNextUpdate()
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      expect(await save('save-1', { budgetMs: 300 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      const retry = save('save-1')
      setTimeout(release, 50)
      expect(await retry).toMatchObject({ kind: 'outcome', save_id: 'save-1', outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a wait-only call waits for the running save and returns its outcome, starting no push of its own', async () => {
      const release = holdNextUpdate()
      expect(await save('save-1', { budgetMs: 300 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      await untilUpdates(1)
      expect(await waitSave(dir, 'save-1', BINDING, { budgetMs: 300 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      const waited = waitSave(dir, 'save-1', BINDING)
      setTimeout(release, 50)
      expect(await waited).toMatchObject({ kind: 'outcome', save_id: 'save-1', outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a wait-only call refuses a save not running here, unknown, another or ended, and touches no platform', async () => {
      const release = holdNextUpdate()
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      const touched: string[] = []
      const platform = fake.platform as unknown as Record<string, unknown>
      const real = { ...platform }
      for (const [name, fn] of Object.entries(real)) if (typeof fn === 'function') platform[name] = async (...args: unknown[]) => { touched.push(name); return (fn as (...a: unknown[]) => unknown)(...args) }
      expect(await waitSave(dir, 'save-2', BINDING)).toEqual({ kind: 'refused', code: 'save_not_running' })
      // The running save, asked by another sign-in or none: never shown its outcome.
      expect(await waitSave(dir, 'save-1', { ...BINDING, sub: 'someone-else' })).toEqual({ kind: 'refused', code: 'other_sign_in' })
      expect(await waitSave(dir, 'save-1', { ...BINDING, origin: 'https://other.example' })).toEqual({ kind: 'refused', code: 'other_sign_in' })
      expect(await waitSave(dir, 'save-1', null)).toEqual({ kind: 'refused', code: 'no_identity' })
      // The same save sent again under another sign-in is refused too, never waited on.
      expect(await save('save-1', { binding: { ...BINDING, sub: 'someone-else' } })).toEqual({ kind: 'refused', code: 'other_sign_in' })
      expect(touched).toEqual([])
      Object.assign(platform, real)
      release()
      await saveEnded(dir)
      await idle()
      for (const name of Object.keys(real)) if (typeof real[name] === 'function') platform[name] = async () => { touched.push(name); throw new Error('touched') }
      // Ended: its outcome is in the journal, and a wait neither shows it nor takes the save up.
      expect(await waitSave(dir, 'save-1', BINDING)).toEqual({ kind: 'refused', code: 'save_not_running' })
      expect(await waitSave(dir, 'never', BINDING)).toEqual({ kind: 'refused', code: 'save_not_running' })
      expect(touched).toEqual([])
      expect(await entry()).toMatchObject({ save_id: 'save-1', outcome: { status: 'saved' } })
      Object.assign(platform, real)
    })

    it('a waiting save past its time is still_saving, and its run lands it', async () => {
      const release = holdNextUpdate()
      expect(await save('save-1', { budgetMs: 800 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      release()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-1', outcome: { status: 'saved' } })
    })

    it('a throw before the push records the save failed, and the next save runs fresh; no unhandled rejection', async () => {
      const unhandled: unknown[] = []
      const listener = (e: unknown) => { unhandled.push(e) }
      process.on('unhandledRejection', listener)
      try {
        // A fault that repeats (a bug, a file it cannot read): every run of it throws.
        fake.platform.liveModel = async () => { throw new Error('an unexpected platform error') }
        expect(await part('save-1')).toMatchObject({ kind: 'saving' })
        await saveEnded(dir)
        await new Promise((r) => setTimeout(r, 20))
        expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'done', outcome: { status: 'failed', code: 'push_failed' } })
        expect(unhandled).toEqual([])
        // Nothing holds the next save: it opens fresh (and fails the same way, recorded again, never stuck).
        expect(await save('save-2')).toMatchObject({ kind: 'outcome', save_id: 'save-2', outcome: { status: 'failed', code: 'push_failed' } })
        expect(fake.state.updates).toHaveLength(0)
      } finally {
        process.off('unhandledRejection', listener)
      }
    })

    it('a shutdown waits for the running save, within its bound', async () => {
      const release = holdNextUpdate()
      setAnswer('c-web', { tls: false })
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      let stoppedYet = false
      const stopped = stopSaves(5_000).then(() => { stoppedYet = true })
      await new Promise((r) => setTimeout(r, 50))
      expect(stoppedYet).toBe(false)
      release()
      await stopped
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'done', outcome: { status: 'saved' } })
    })

    it('a SIGTERM mid-push exits once the save has ended, within the bound', async () => {
      const { installShutdown } = await import('../../../shutdown.js')
      const { EventEmitter } = await import('node:events')
      const release = holdNextUpdate()
      setAnswer('c-web', { tls: false })
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      const signals = new EventEmitter()
      let exited!: () => void
      const exit = new Promise<void>((resolve) => { exited = resolve })
      installShutdown({ stop: [() => stopSaves(5_000)], exit: () => exited(), signals })
      signals.emit('SIGTERM')
      release()
      await exit
      // Its push committed (and here the rest of the save too) before the exit.
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'done', outcome: { status: 'saved' } })
    })

    it('a push that takes long is waited for, and the steps after it get their own time', async () => {
      // The clock jumps ten minutes while the push runs: past the run's own time.
      let t = Date.now()
      const realUpdate = fake.platform.update
      fake.platform.update = async (id, split) => {
        const r = await realUpdate(id, split)
        t += 10 * 60_000
        return r
      }
      setAnswer('c-web', { tls: false })
      expect(await save('save-1', { now: () => t })).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a part-end save whose folder is locked answers busy within its time', async () => {
      let unlock!: () => void
      const held = withInterviewLock(dir, BINDING, () => new Promise<void>((resolve) => { unlock = resolve }))
      await new Promise((r) => setTimeout(r, 20))
      const t0 = Date.now()
      expect(await part('save-1', { budgetMs: 500 })).toEqual({ kind: 'refused', code: 'busy' })
      expect(Date.now() - t0).toBeLessThan(5_000)
      unlock()
      await held
      await saveEnded(dir)
    })

    it('a run that throws before it opens is thrown to the part-end call too', async () => {
      fs.rmSync(path.join(dir, 'manifest.json'))
      fs.mkdirSync(path.join(dir, 'manifest.json'))
      await expect(part('save-1')).rejects.toThrow()
      await saveEnded(dir)
    })

    it('a shutdown waits no longer than its bound', async () => {
      holdNextUpdate()
      expect(await part('save-1')).toMatchObject({ kind: 'saving' })
      await untilUpdates(1)
      const t0 = Date.now()
      await stopSaves(200)
      expect(Date.now() - t0).toBeLessThan(2_000)
    })

    it('a sign-out or another identity between steps stops the save where it is, writing nothing more', async () => {
      let calls = 0
      // Signed in when the save opens and at its first step; signed out at the next.
      const session = async () => (++calls <= 2 ? fake.platform : null)
      expect(await save('save-1', { session })).toEqual({ kind: 'refused', code: 'session_changed' })
      // Stopped before the push: the entry waits at it.
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'pushing' })
      expect(await entry()).not.toHaveProperty('outcome')
      expect(fake.state.updates).toHaveLength(0)
      // Signed in again: the same save goes on from there.
      resetRunningForTest()
      expect(await save('save-1', { session: async () => fake.platform })).toMatchObject({ outcome: { status: 'saved' } })
    })

    it('each step gets its platform from the session as it is then', async () => {
      const used: string[] = []
      const tagged = (tag: string): typeof fake.platform => new Proxy(fake.platform, { get: (t, k) => (typeof (t as any)[k] === 'function' ? (...a: unknown[]) => { used.push(`${tag}:${String(k)}`); return (t as any)[k](...a) } : (t as any)[k]) })
      let n = 0
      expect(await save('save-1', { session: async () => tagged(`s${++n}`) })).toMatchObject({ outcome: { status: 'saved' } })
      expect(new Set(used.map((u) => u.split(':')[0])).size).toBeGreaterThan(1)
    })

    it('a throw after the push landed leaves the entry for the replay, never a failed outcome', async () => {
      setAnswer('c-web', { tls: false })
      const thrown: FaultHook = faultHook(parseFault('throw_at:pushed')!)
      expect(await part('save-1', { fault: thrown })).toMatchObject({ kind: 'saving' })
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-1', step: 'controls' })
      expect(await entry()).not.toHaveProperty('outcome')
      // The retry of that save finishes it, without a second push.
      resetRunningForTest()
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a clean save removes the backup a refusal read left, named by the record', async () => {
      await seed({ unpushed_gen: 3, refusal_read: 'save-0' })
      const removed: string[] = []
      expect(await save('save-1', { removeReadBackup: async (_d, id) => { removed.push(id); return 'removed' as never } })).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(removed).toEqual(['save-0'])
    })
  })

  describe('the server\'s clears', () => {
    const sha = async (v: unknown) => {
      const { sha256Hex } = await import('../../../utils/hash.js')
      const { canonicalJson } = await import('../../../utils/canonical-json.js')
      return sha256Hex(canonicalJson(v))
    }
    /** A cleared `tags` on c-web, as the turn leaves it: null in the file, the written value's hash in the record. */
    const cleared = async (written: unknown) => {
      const file = path.join(dir, 'attributes', 'components', 'c-web.json')
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      doc.attributes = { ...doc.attributes, tags: null }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2))
      fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: null }
      await recordBaseline()
      await seed({ values: { 'c-web': { tags: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await sha(written) } } }, unpushed_gen: 4 })
    }
    const sentAnswers = () => fake.state.updates[0]!.attributes.components!['c-web']!.attributes as Record<string, unknown>

    it('an element whose last answer is cleared is no edit, and the next save is not refused', async () => {
      platformDropsEmptyAnswers()
      await cleared(['a'])
      // The clear is the element's only answer: nothing is left on it once it lands.
      const file = path.join(dir, 'attributes', 'components', 'c-web.json')
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), attributes: { tags: null } }, null, 2))
      fake.state.answers['c-web'] = { 'tags[0]': 'a' }
      const r = await save('save-1')
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'saved', clears: { sent: 1, not_landed: 0 }, edits_seen: { count: 0 } } })
      expect(fake.state.answers['c-web']).toEqual({})
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', code: 'saved', edits_seen: { count: 0 } } })
    })

    it('sends a null for each stored key of a list the platform still holds as written, then drops the clear', async () => {
      await cleared(['a', 'b'])
      fake.state.answers['c-web'] = { tls: true, 'tags[0]': 'a', 'tags[1]': 'b', tags2: 'keep', tags_x: 'keep' }
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'saved', clears: { sent: 1, not_landed: 0 } } })
      expect(sentAnswers()).toMatchObject({ 'tags[0]': null, 'tags[1]': null })
      expect(sentAnswers()).not.toHaveProperty('tags')
      expect(sentAnswers()).not.toHaveProperty('tags2')
      expect(fake.state.answers['c-web']).toEqual({ tls: true, tags2: 'keep', tags_x: 'keep' })
      expect(record().values['c-web']).toBeUndefined()
    })

    it('reads the elements\' live answers together, and a value changed on one never holds back another\'s clear', async () => {
      await cleared(['a'])
      // A second clear, on the zone: its value as the platform still holds it.
      const zone = path.join(dir, 'attributes', 'boundaries', 'b-dmz.json')
      const doc = JSON.parse(fs.readFileSync(zone, 'utf8'))
      doc.attributes = { ...doc.attributes, ingress: null }
      fs.writeFileSync(zone, JSON.stringify(doc, null, 2))
      fake.state.model.attributes.boundaries['b-dmz'].attributes = { ingress: null }
      await recordBaseline()
      await withInterviewLock(dir, BINDING, async (tx) => tx.commit({ record: { ...tx.record, values: { ...tx.record.values, 'b-dmz': { ingress: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await sha('waf') } } } } as never }))
      // c-web's value was changed by someone since; the zone's is as written.
      fake.state.answers['c-web'] = { 'tags[0]': 'changed' }
      fake.state.answers['b-dmz'] = { ingress: 'waf' }
      let inFlight = 0
      let most = 0
      const real = fake.platform.liveAttributes
      fake.platform.liveAttributes = async (id, cls) => {
        inFlight++
        most = Math.max(most, inFlight)
        await new Promise((r) => setTimeout(r, 30))
        inFlight--
        return real(id, cls)
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved', clears: { sent: 1 } } })
      expect(most).toBe(2)
      const sent = fake.state.updates[0]!.attributes
      expect(sent.boundaries!['b-dmz']!.attributes).toMatchObject({ ingress: null })
      expect(sent.components!['c-web']!.attributes).not.toHaveProperty('tags[0]')
    })

    it('sends nulls for an object, a list stored whole, and both forms at once', async () => {
      await cleared({ min: '1.2', cipher: 'x' })
      fake.state.answers['c-web'] = { 'tags.min': '1.2', 'tags.cipher': 'x' }
      await save('s-obj')
      expect(sentAnswers()).toMatchObject({ 'tags.min': null, 'tags.cipher': null })

      fake.state.updates = []
      await cleared(['a'])
      fake.state.answers['c-web'] = { tags: ['a'] }
      await save('s-whole')
      expect(sentAnswers()).toMatchObject({ tags: null })

      fake.state.updates = []
      await cleared(['a'])
      fake.state.answers['c-web'] = { tags: ['a'], 'tags[0]': 'a' }
      await save('s-mixed')
      expect(sentAnswers()).toMatchObject({ tags: null, 'tags[0]': null })
    })

    it('leaves the field out when a person answered it on the platform; the answer survives, and the clear is over', async () => {
      await cleared(['a', 'b'])
      fake.state.answers['c-web'] = { 'tags[0]': 'edited there' }
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved' } })
      expect((r as any).outcome.clears).toBeUndefined()
      expect(sentAnswers()).not.toHaveProperty('tags')
      expect(Object.keys(sentAnswers()).filter((k) => k.startsWith('tags'))).toEqual([])
      expect(fake.state.answers['c-web']).toEqual({ tls: true, 'tags[0]': 'edited there' })
      // The files take the person's answer, and the record no longer holds the clear.
      const file = JSON.parse(fs.readFileSync(path.join(dir, 'attributes', 'components', 'c-web.json'), 'utf8'))
      expect(JSON.stringify(file.attributes)).toContain('edited there')
      expect(record().values['c-web']?.tags).toBeUndefined()
      // No null is left in the files for a later save to send over it.
      expect(Object.entries(file.attributes).filter(([k, v]) => k.startsWith('tags') && v === null)).toEqual([])
    })

    it('a takeover at pushing checks the clears again: an answer a person gave meanwhile survives', async () => {
      await cleared(['a'])
      fake.state.answers['c-web'] = { tls: true, 'tags[0]': 'a' }
      class Crash extends Error {}
      const crash: FaultHook = faultHook(parseFault('crash_at:pushing')!, () => { throw new Crash() })
      await expect(save('save-1', { fault: crash })).rejects.toBeInstanceOf(Crash)
      expect((await entry())?.step).toBe('pushing')
      // A person answers the cleared field on the platform after the takeover's check read the model (before it, the
      // check itself refuses the save: the platform changed).
      const realLive = fake.platform.liveModel
      fake.platform.liveModel = async (id) => {
        const live = await realLive(id)
        fake.state.answers['c-web'] = { tls: true, 'tags[0]': 'their answer' }
        return live
      }
      const taken = await save('save-1')
      expect(taken).toMatchObject({ outcome: { status: 'saved' } })
      expect((taken as any).outcome.clears).toBeUndefined()
      expect(Object.keys(sentAnswers()).filter((k) => k.startsWith('tags'))).toEqual([])
      expect(fake.state.answers['c-web']).toMatchObject({ 'tags[0]': 'their answer' })
    })

    it('a takeover at pushing sends the clear on each stored key, and the clear ends', async () => {
      await cleared(['a'])
      fake.state.answers['c-web'] = { tls: true, 'tags[0]': 'a' }
      class Crash extends Error {}
      const crash: FaultHook = faultHook(parseFault('crash_at:pushing')!, () => { throw new Crash() })
      await expect(save('save-1', { fault: crash })).rejects.toBeInstanceOf(Crash)
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'saved', clears: { sent: 1, not_landed: 0 } } })
      expect(sentAnswers()).toMatchObject({ 'tags[0]': null })
      expect(fake.state.answers['c-web']).toEqual({ tls: true })
      expect(record().values['c-web']?.tags).toBeUndefined()
    })

    it('reports a clear still there after the push as not landed, and keeps it', async () => {
      await cleared(['a'])
      fake.state.answers['c-web'] = { 'tags[0]': 'a' }
      fake.state.update = async () => ({ success: true })
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'clear_not_landed', clears: { sent: 1, not_landed: 1 } } })
      expect(record().values['c-web'].tags.basis).toBe('cleared')
    })

    it('sends no null from a record this machine cannot vouch for', async () => {
      await cleared(['a'])
      fake.state.answers['c-web'] = { 'tags[0]': 'a' }
      const file = path.join(dir, '.dethereal', 'interview-record.json')
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"unpushed_gen": 4', '"unpushed_gen": 5'))
      await save()
      expect(Object.keys(sentAnswers())).not.toContain('tags[0]')
    })
  })

  describe('what a save never does', () => {
    const plantUnfinished = async (extra: Record<string, unknown> = {}) => {
      const t = Date.now()
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({ push: entryBody({
        save_id: 'save-1', kind: 'update', owner: { pid: 424242, run_id: 'a'.repeat(32) }, step_at: t, step: 'pushing', deletions: 0,
        gen: 3, model_id: 'm-1', ...extra,
      } as never) }))
    }

    it('writes on after another run took the save over: the compare-and-set stops it', async () => {
      fake.state.assertNoLock = false
      fake.state.update = async () => {
        // Another process takes the save over while this run's push is in flight.
        await withInterviewLock(dir, BINDING, async (tx) => {
          const e = readEntry((tx.push as { body: unknown }).body)!
          await tx.commit({ push: entryBody({ ...e, owner: { pid: 424242, run_id: 'f'.repeat(32) } }) })
        })
        return { success: true }
      }
      const r = await save()
      expect(r).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      expect(await entry()).toMatchObject({ step: 'pushing', owner: { run_id: 'f'.repeat(32) } })
      expect(await entry()).not.toHaveProperty('outcome')
      expect(fake.state.updates).toHaveLength(1)
    })

    it('clears unpushed on a record it cannot vouch for, even when its counter looks unchanged', async () => {
      const file = path.join(dir, '.dethereal', 'interview-record.json')
      // Tampered so the counter reads as the snapshot an unverified record gets (0).
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"unpushed_gen": 3', '"unpushed_gen": 0'))
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })

    it('clears unpushed in a sidecar edited outside the server', async () => {
      const file = path.join(dir, SIDECAR_REL)
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '\n')
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })

    it('sends a push again on a replay at pushing after it landed: the platform\'s change refuses it', async () => {
      fake.state.model.dataItems.push({ id: 'd-gone', name: 'Only there' })
      await recordBaseline()
      await plantUnfinished({ deletions: 1 })
      // The push had landed: the platform no longer holds the item it deleted.
      fake.state.model.dataItems = fake.state.model.dataItems.filter((d: { id: string }) => d.id !== 'd-gone')
      const r = await save('save-1', { alive: () => false }, 1)
      expect(r).toMatchObject({ outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC', refusal: { changed_ids: ['d-gone'] } } })
      expect(fake.state.updates).toHaveLength(0)
    })

    it('takes over an unfinished save under another deletion count than it started with', async () => {
      await plantUnfinished({ step: 'clearing' })
      expect(await save('save-1', { alive: () => false }, 1)).toEqual({ kind: 'refused', code: 'deletions_changed' })
      expect(fake.state.updates).toHaveLength(0)
    })

    it('an unfinished save of nothing an earlier version kept with a digest: not echoed, and taken over without it', async () => {
      await plantUnfinished({ step: 'clearing', deletions_digest: '0000000000000000' })
      // Another save is told of it with no digest to send back.
      const told = await save('save-2', { alive: () => false })
      expect(told).toMatchObject({ kind: 'save_unfinished', save_id: 'save-1', deletions: 0 })
      expect(told).not.toHaveProperty('deletions_digest')
      // Sent again as told (no digest): the same save, not deletions_changed, and the set check does not refuse it.
      expect(await save('save-1', { alive: () => false })).toMatchObject({ outcome: { status: 'saved' } })
    })

    it('counts an element the payload holds as another kind as deleted', () => {
      const split = clone(platformModel()) as SplitModel
      const live = { prints: fingerprintSplitModel(clone(platformModel())), defaultBoundaryId: 'b-root' }
      expect(deletionsOf(live.prints, live.defaultBoundaryId, split).count).toBe(0)
      // The DMZ boundary held locally as a component under the same id: the platform's boundary is deleted.
      const s2 = clone(split) as any
      const dmz = s2.structure.defaultBoundary.boundaries[0]
      s2.structure.defaultBoundary.boundaries = []
      s2.structure.defaultBoundary.components.push({ id: dmz.id, name: 'DMZ', type: 'PROCESS', positionX: 0, positionY: 0 }, ...dmz.components)
      expect(deletionsOf(live.prints, live.defaultBoundaryId, s2).count).toBeGreaterThanOrEqual(1)
    })

    it('records a refusal\'s ids only while they fit, the count always', () => {
      const ids = Array.from({ length: 5000 }, (_, i) => `${'x'.repeat(200)}-${i}`)
      const r = refusalField({ baseline: { state: 'verified', elements: null }, refusal: { message: '', data: { code: 'PLATFORM_CHANGED_SINCE_SYNC', baseline: 'verified', revision: 'e'.repeat(64), changes_total: 5000, changed_ids: ids } } } as never)
      expect(r).toMatchObject({ changed_ids: [], changes_total: 5000 })
    })
  })

  describe('clears the save leaves alone', () => {
    const shaOf = async (v: unknown) => {
      const { sha256Hex } = await import('../../../utils/hash.js')
      const { canonicalJson } = await import('../../../utils/canonical-json.js')
      return sha256Hex(canonicalJson(v))
    }
    const clearOn = async (fileValue: unknown) => {
      const file = path.join(dir, 'attributes', 'components', 'c-web.json')
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      doc.attributes = { ...doc.attributes, tags: fileValue }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2))
      fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: fileValue }
      await recordBaseline()
      await seed({ values: { 'c-web': { tags: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await shaOf(['a']) } } }, unpushed_gen: 4 })
      fake.state.answers['c-web'] = { 'tags[0]': 'a' }
    }
    const sent = () => fake.state.updates[0]!.attributes.components!['c-web']!.attributes as Record<string, unknown>

    it('never nulls a value the file holds again since the clear', async () => {
      await clearOn(['newer'])
      const r = await save()
      expect(sent()).toMatchObject({ tags: ['newer'] })
      expect(Object.keys(sent())).not.toContain('tags[0]')
      expect(r).toMatchObject({ outcome: { status: 'saved' } })
      expect((r as any).outcome.clears).toBeUndefined()
    })

  })

})
