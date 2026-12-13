/**
 * The re-export after a save, against a simulated platform that stores what is pushed (its answers as it stores
 * them) and can normalise: the files take the platform's content element by element, a local change made after the
 * payload is never overwritten, the ids move to the platform's with the record and the lists that name them, the
 * baseline and the content hash describe the files the commit leaves, and the edits made on the platform meanwhile are
 * named.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.setConfig({ testTimeout: 30_000 })
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DtUtils, type SplitModel } from '@dethernety/dt-core'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'
import { noControlCalls } from './fake-controls.js'

vi.mock('../../../utils/gates.js', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../../../utils/gates.js')
  return { ...actual, pushRefusalDetail: async () => null }
})

const { writeModelDirectory, renderModelFiles, readModelDirectory } = await import('../../../utils/directory-utils.js')
const { writeSyncJson, readSyncJson, computeContentHash, contentHashOfFiles } = await import('../../../utils/sync-utils.js')
const { initProjectRoot, resetProjectRoot } = await import('../../../utils/project-root.js')
const { fingerprintSplitModel, signPlatformBaseline } = await import('../../../utils/platform-baseline.js')
const { withInterviewLock, emptyRecord, SIDECAR_REL } = await import('../../record/index.js')
const { resetSavesForTest } = await import('../../changes/push-state.js')
const { runSave, resetRunningForTest, saveEnded } = await import('../steps.js')
const { readEntry, entryBody, IDS_MOVED_MAX_BYTES, MAX_IDS_MOVED } = await import('../entry.js')
const { PUSH_BODY_MAX_BYTES } = await import('../../record/journal.js')
const { parseFault, faultHook } = await import('../fault.js')
const { fetchModel, stageReexport, finalHash } = await import('../reexport.js')
const { mergeReexport, remapSplit } = await import('../merge.js')
type SavePlatform = import('../platform.js').SavePlatform
type SaveDeps = import('../steps.js').SaveDeps

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const BINDING = { origin: 'https://platform-reexport.example', sub: 'sub-reexport' }
const GROUPS = ['components', 'boundaries', 'dataFlows', 'dataItems'] as const

function platformModel(): any {
  const m = clone(richExport()) as any
  m.attributes.dataItems['d-1'].classData = { id: 'cls-data', name: 'Data' }
  m.dataItems[0].classData = { id: 'cls-data', name: 'Data' }
  return m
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

/** A platform that holds what is pushed. `normalise`: it adds a module and moves new elements, as a real one may. */
function fakePlatform() {
  const state = {
    model: platformModel(),
    updates: [] as SplitModel[],
    exportFails: false,
    normalise: false,
    /** New local ids get platform ids (`p-<id>`), as an update that creates elements does. */
    mapNew: false,
    afterPush: null as null | (() => void | Promise<void>),
    exportDelay: null as null | Promise<void>,
  }
  const platform: SavePlatform = {
    ...noControlCalls,
    async exportModel() {
      if (state.exportDelay) await state.exportDelay
      return state.exportFails ? null : clone(state.model)
    },
    async liveModel() {
      return { prints: fingerprintSplitModel(clone(state.model)), defaultBoundaryId: state.model.structure.defaultBoundary.id }
    },
    liveAttributes: async () => ({}),
    async update(_id, split) {
      state.updates.push(clone(split))
      const known = new Set(Object.keys(fingerprintSplitModel(clone(state.model))))
      const mapping = new Map<string, string>()
      if (state.mapNew) for (const id of Object.keys(fingerprintSplitModel(clone(split)))) if (!known.has(id) && id !== '@model') mapping.set(id, `p-${id}`)
      const held = clone(remapSplit(clone(split), mapping)) as any
      for (const g of GROUPS) for (const entry of Object.values(held.attributes?.[g] ?? {})) {
        // Stored as the platform stores answers: a null is no key.
        (entry as any).attributes = DtUtils.unflattenProperties(Object.fromEntries(Object.entries(flatten((entry as any).attributes ?? {})).filter(([, v]) => v !== null)))
      }
      delete held.manifest.model.scope
      if (state.normalise) {
        held.manifest.modules = [...(held.manifest.modules ?? []), { id: 'mod-default', name: 'default' }]
        for (const c of held.structure.defaultBoundary.components ?? []) c.positionX = (c.positionX ?? 0) + 1
      }
      state.model = held
      await state.afterPush?.()
      return { success: true, idMapping: mapping }
    },
    folder: async () => ({ id: 'f' }),
    importModel: async () => ({ success: false }),
  }
  return { state, platform }
}

describe('the re-export after a save', () => {
  let tmp: string
  let dir: string
  let fake: ReturnType<typeof fakePlatform>
  const savedHome = process.env.HOME

  const recordBaseline = async () => {
    const signed = await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(clone(fake.state.model)))
    await writeSyncJson(dir, { platform_model_id: 'm-1', platform_url: 'x', platform_baseline: signed.record })
  }
  const seed = async (record: Record<string, unknown> = {}, unpushed: unknown[] = [{ element: 'component:c-web', all: true }]) => {
    await withInterviewLock(dir, BINDING, (tx) => tx.commit({ record: { ...emptyRecord(), unpushed_gen: 3, ...record } as never, server: { unpushed, platform_ids: {}, asked: [] } }))
  }
  const deps = (extra: Partial<SaveDeps> = {}): SaveDeps => ({ platform: fake.platform, binding: BINDING, ...extra })
  const save = (saveId = 'save-1', extra: Partial<SaveDeps> = {}, deletions = 0) => runSave({ dir, saveId, deletions }, deps(extra))
  const entry = async () => withInterviewLock(dir, BINDING, async (tx) => (tx.push.status === 'ok' ? readEntry(tx.push.body) : null))
  const json = (rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'))
  const sidecar = () => json(SIDECAR_REL)
  const setLocal = (rel: string, change: (doc: any) => void) => {
    const doc = json(rel)
    change(doc)
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(doc, null, 2))
  }

  beforeEach(async () => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-reexport-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    fake = fakePlatform()
    await writeModelDirectory(dir, clone(fake.state.model))
    fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.dethereal', 'scope.json'), JSON.stringify({ system_name: 'Shop' }, null, 2))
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

  describe('the pure render and hash', () => {
    it('render the bytes writeModelDirectory writes, and hash as computeContentHash reads', async () => {
      const files = renderModelFiles(clone(fake.state.model))
      for (const [rel, content] of files) expect(fs.readFileSync(path.join(dir, rel), 'utf8'), rel).toBe(content)
      const map = new Map<string, Buffer>()
      for (const rel of [...files.keys(), '.dethereal/scope.json']) if (fs.existsSync(path.join(dir, rel))) map.set(rel, fs.readFileSync(path.join(dir, rel)))
      expect(contentHashOfFiles(map)).toBe(await computeContentHash(dir))
    })
  })

  describe('what the next read needs (C3)', () => {
    it('records the hash of the files as left, the pull after the push, and the save\'s own hash', async () => {
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      const sync = await readSyncJson(dir)
      const hash = await computeContentHash(dir)
      expect(sync?.pull_content_hash).toBe(hash)
      expect(sync?.push_content_hash).toBe(hash)
      expect(Date.parse(sync!.last_pull_at!)).toBeGreaterThan(Date.parse(sync!.last_push_at!))
    })

    it('removes the attribute files of elements the platform deleted, and leaves scope.json and the interview files alone', async () => {
      const scopeBefore = fs.readFileSync(path.join(dir, '.dethereal', 'scope.json'), 'utf8')
      fake.state.afterPush = () => {
        // A person deletes the flow on the platform while the save runs.
        fake.state.model.dataFlows = fake.state.model.dataFlows.filter((f: any) => f.id !== 'f-1')
        delete fake.state.model.attributes.dataFlows['f-1']
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(fs.existsSync(path.join(dir, 'attributes', 'dataFlows', 'f-1.json'))).toBe(false)
      expect(json('dataflows.json').dataFlows.map((f: any) => f.id)).not.toContain('f-1')
      expect(fs.readFileSync(path.join(dir, '.dethereal', 'scope.json'), 'utf8')).toBe(scopeBefore)
    })

    it('names an edit made on the platform during the save, with its field classes', async () => {
      fake.state.afterPush = () => { fake.state.model.structure.defaultBoundary.components[0].name = 'Renamed in the editor' }
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 1, items: [{ id: 'c-db', fields: ['properties'] }] } } })
      expect(json('structure.json').defaultBoundary.components[0].name).toBe('Renamed in the editor')
    })
  })

  describe('the merge', () => {
    it('keeps a local change made after the payload was read, still unsaved', async () => {
      fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'changed during the save' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('attributes/components/c-web.json').attributes.tls).toBe('changed during the save')
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
      // Its baseline print is the old one: the next save pushes it and passes its check.
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.updates[1]!.attributes.components!['c-web']!.attributes).toMatchObject({ tls: 'changed during the save' })
    })

    it('a data item\'s answers land through the update and survive the re-export', async () => {
      setLocal('attributes/dataItems/d-1.json', (d) => { d.attributes = { retention: '7y', owner: 'payments' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.model.attributes.dataItems['d-1'].attributes).toEqual({ retention: '7y', owner: 'payments' })
      expect(json('attributes/dataItems/d-1.json').attributes).toEqual({ retention: '7y', owner: 'payments' })
    })

    it('two plain saves on a platform that normalises both pass, and see no edits', async () => {
      fake.state.normalise = true
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false, cipher: null } })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 0 } } })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: true } })
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 0 } } })
    })

    it('moves new elements to their platform ids, with the record, the lists and the crown jewels that name them', async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      fs.mkdirSync(path.join(dir, '.dethereal', 'template-fields'), { recursive: true })
      fs.writeFileSync(path.join(dir, '.dethereal', 'template-fields', 'c-new.json'), '["tls"]')
      setLocal('.dethereal/scope.json', (d) => { d.crown_jewel_elements = { 'Orders': ['c-new', 'c-db'] } })
      await seed({ ids: [{ local: 'c-new' }], values: { 'c-new': { tls: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } } }, unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).toContain('p-c-new')
      expect(fs.existsSync(path.join(dir, 'attributes', 'components', 'p-c-new.json'))).toBe(true)
      expect(fs.existsSync(path.join(dir, 'attributes', 'components', 'c-new.json'))).toBe(false)
      expect(fs.existsSync(path.join(dir, '.dethereal', 'template-fields', 'p-c-new.json'))).toBe(true)
      expect(json('.dethereal/scope.json').crown_jewel_elements).toEqual({ Orders: ['p-c-new', 'c-db'] })
      const record = json('.dethereal/interview-record.json')
      expect(record.ids).toEqual(expect.arrayContaining([{ local: 'c-new', platform: 'p-c-new' }]))
      expect(Object.keys(record.values)).toContain('p-c-new')
      expect(sidecar().unpushed).toEqual([])
      // The next save sends the platform's id: nothing created twice.
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
      expect(Object.keys(fingerprintSplitModel(fake.state.updates[1]!))).not.toContain('c-new')
    })

    it('places a boundary removed with its contents; refuses one the platform gave a new child, and a changed default boundary', () => {
      const base = clone(fake.state.model) as SplitModel
      const local = clone(base) as any
      local.structure.defaultBoundary.boundaries = []
      local.dataFlows = local.dataFlows.filter((f: any) => f.source.id !== 'c-web' && f.target.id !== 'c-web')
      const placed = mergeReexport(local, base, clone(base), new Map())
      expect(placed).not.toHaveProperty('refused')
      expect(((placed as any).split.structure.defaultBoundary.boundaries ?? []).map((b: any) => b.id)).toEqual([])
      const exported = clone(base) as any
      exported.structure.defaultBoundary.boundaries[0].components.push({ id: 'c-added-there', name: 'Added there', type: 'PROCESS', positionX: 0, positionY: 0 })
      expect(mergeReexport(local, base, exported, new Map())).toEqual({ refused: 'merge_conflict' })
      const renamedRoot = clone(base) as any
      renamedRoot.structure.defaultBoundary.name = 'Root renamed'
      expect(mergeReexport(renamedRoot, base, clone(base), new Map())).toEqual({ refused: 'merge_conflict' })
    })
  })

  describe('when the re-export cannot be written', () => {
    it('saves, writes no file, and moves no baseline', async () => {
      fake.state.exportFails = true
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      const filesBefore = fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')
      const syncBefore = fs.readFileSync(path.join(dir, '.dethereal', 'sync.json'), 'utf8')
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'reexport_deferred', reexport_refused: 'unread' } })
      expect(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).toBe(filesBefore)
      expect(fs.readFileSync(path.join(dir, '.dethereal', 'sync.json'), 'utf8')).toBe(syncBefore)
    })

    it('a merge it cannot place defers too', async () => {
      fake.state.afterPush = () => setLocal('structure.json', (d) => { d.defaultBoundary.name = 'Root renamed meanwhile' })
      expect(await save()).toMatchObject({ outcome: { code: 'reexport_deferred', reexport_refused: 'merge_conflict' } })
    })
  })

  describe('the deadline', () => {
    it('a fetch past the call\'s time: the save goes on to done; a logout during a push stops it at its next step', async () => {
      let release!: () => void
      fake.state.exportDelay = new Promise<void>((resolve) => { release = resolve })
      expect(await save('save-1', { budgetMs: 1_500 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      release()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ step: 'done', outcome: { status: 'saved', code: 'saved' } })

      // The push runs on; the person signs out meanwhile: its step is recorded, nothing after it.
      const realUpdate = fake.platform.update
      let land!: () => void
      let arrived!: () => void
      const held = new Promise<void>((resolve) => { land = resolve })
      const pushArrived = new Promise<void>((resolve) => { arrived = resolve })
      fake.platform.update = async (id, split) => { arrived(); await held; return realUpdate(id, split) }
      let signedIn = true
      await save('save-2', { budgetMs: 1_500, session: async () => (signedIn ? fake.platform : null) })
      await pushArrived
      signedIn = false
      land()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ save_id: 'save-2', step: 'pushed' })
    })
  })

  describe('the library, as the read composes it', () => {
    it('fetch, stage, the caller\'s own restage, then the final hash: equal to the tree the commit leaves', async () => {
      fake.state.model.structure.defaultBoundary.components[0].name = 'Edited on the platform'
      const fetched = await fetchModel(fake.platform, 'm-1', { deadline: Date.now() + 10_000 })
      if (typeof fetched !== 'object') throw new Error(String(fetched))
      let hash = ''
      await withInterviewLock(dir, BINDING, async (tx) => {
        const restaged = await stageReexport(tx, dir, fetched)
        if ('refused' in restaged) throw new Error(restaged.refused)
        tx.restage('structure.json', tx.stagedContent('structure.json')!.replace('Edited on the platform', 'Edited, then the read\'s own change'))
        hash = await finalHash(tx, restaged)
        await tx.commit({})
      })
      expect(hash).toBe(await computeContentHash(dir))
      expect((await readModelDirectory(dir)).structure.defaultBoundary.components![0]!.name).toBe('Edited, then the read\'s own change')
    })

    it('a value in the files reads as the platform shows it after a push: a line break is a space, so the element is not kept as changed', async () => {
      const LEVEL = 'dtx_example_retention'
      const webOf = (structure: any) => structure.defaultBoundary.boundaries.find((b: any) => b.id === 'b-dmz').components.find((c: any) => c.id === 'c-web')
      const kept = async (shown: string): Promise<string[]> => {
        webOf(fake.state.model.structure).dataItemLinkValues = { 'd-1': { [LEVEL]: shown } }
        const fetched = await fetchModel(fake.platform, 'm-1', { deadline: Date.now() + 10_000 })
        if (typeof fetched !== 'object') throw new Error(String(fetched))
        let out: string[] = []
        await withInterviewLock(dir, BINDING, async (tx) => {
          // A replay whose files are not as pushed: an element the files print otherwise than the export is kept.
          const r = await stageReexport(tx, dir, fetched, { replay: { pushedPrint: 'not-these-files' } })
          if ('refused' in r) throw new Error(r.refused)
          expect(r.filesWon).toBe(true)
          out = r.kept
          await tx.commit({})
        })
        return out
      }
      setLocal('structure.json', (s) => { webOf(s).dataItemLinkValues = { 'd-1': { [LEVEL]: 'kept\nfor a day' } } })
      expect(await kept('kept for a day')).not.toContain('c-web')
      setLocal('structure.json', (s) => { webOf(s).dataItemLinkValues = { 'd-1': { [LEVEL]: 'kept\nfor a day' } } })
      expect(await kept('kept for a week')).toContain('c-web')
    })
  })

  describe('a crash in the middle of done\'s commit', () => {
    it('leaves the entry after the push (the entry joins the journal last), and the replay converges over the half-written files', async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      await seed({ ids: [{ local: 'c-new' }], unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      fs.writeFileSync(path.join(dir, '.dethereal', 'state.json'), JSON.stringify({ staleElements: ['c-new'] }, null, 2))
      await expect(save('save-1', { testLock: { testCrashAfterStagedFiles: true } })).rejects.toThrow()
      resetRunningForTest()
      // At the control step, the push's: it carries the push's print and mapping.
      expect(await entry()).toMatchObject({ step: 'controls' })
      expect(await entry()).not.toHaveProperty('outcome')
      // No payload in memory after the crash, and the files no longer print as pushed: the push's mapping from the entry
      // moves the record and the files outside the commit after them; nothing pushed again.
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'saved', edits_seen: 'unknown' } })
      const ids = json('structure.json').defaultBoundary.components.map((c: any) => c.id)
      expect(ids).toContain('p-c-new')
      expect(ids).not.toContain('c-new')
      expect(fake.state.updates).toHaveLength(1)
      expect(json('.dethereal/interview-record.json').ids).toEqual([{ local: 'c-new', platform: 'p-c-new' }])
      expect(json('.dethereal/state.json').staleElements).toEqual(['p-c-new'])
      expect(sidecar().unpushed).toEqual([])
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
      expect(Object.keys(fingerprintSplitModel(fake.state.updates[1]!))).not.toContain('c-new')
    })
  })


  describe('a replay after a crash at pushed', () => {
    class Crash extends Error {}
    const crashAtPushed = () => faultHook(parseFault('crash_at:pushed')!, () => { throw new Crash() })

    it('with the files as pushed: they are the base, the platform\'s edit taken in, nothing left unsaved', async () => {
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      expect(await entry()).toMatchObject({ step: 'pushed', payload_print: expect.stringMatching(/^[0-9a-f]{64}$/) })
      // A person renames the element on the platform before the replay: the files take it.
      fake.state.model.structure.defaultBoundary.components[0].name = 'DB renamed there'
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(json('structure.json').defaultBoundary.components[0].name).toBe('DB renamed there')
      expect(sidecar().unpushed).toEqual([])
      expect(fake.state.updates).toHaveLength(1)
    })

    it('a direct write after the push is kept, and stays unsaved', async () => {
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      // An editor's write, which moves no counter.
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'direct after crash' } })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('attributes/components/c-web.json').attributes.tls).toBe('direct after crash')
      expect(sidecar().unpushed).toEqual(expect.arrayContaining([{ element: 'component:c-web', all: true }]))
    })

    const sha = async (v: unknown) => {
      const { sha256Hex } = await import('../../../utils/hash.js')
      const { canonicalJson } = await import('../../../utils/canonical-json.js')
      return sha256Hex(canonicalJson(v))
    }
    it('with the files as pushed, a clear that did not land keeps its null, and still stands', async () => {
      const file = 'attributes/components/c-web.json'
      setLocal(file, (d) => { d.attributes = { ...d.attributes, tags: null } })
      fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: ['a'] }
      await recordBaseline()
      await seed({ values: { 'c-web': { tags: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await sha(['a']) } } }, unpushed_gen: 4 })
      // The platform keeps the value through the push: the clear did not land.
      const realUpdate = fake.platform.update
      fake.platform.update = async (id, split) => {
        const r = await realUpdate(id, split)
        fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: ['a'] }
        return r
      }
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(json(file).attributes.tags).toBeNull()
      expect(json('.dethereal/interview-record.json').values['c-web'].tags.basis).toBe('cleared')
    })

    /** A new element `c-new`, pushed (the platform names it `p-c-new`), then the run gone at `pushed`. */
    const newElementCrashedAtPushed = async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      await seed({ ids: [{ local: 'c-new' }], unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
    }
    /** After the push, the person answers on the new element, under its local id. */
    const answerAfterPush = async () => {
      setLocal('attributes/components/c-new.json', (d) => { d.attributes = { owner: 'ops' } })
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({
        record: { ...tx.record, unpushed_gen: 5, values: { ...tx.record.values, 'c-new': { owner: { basis: 'change_set', value: 'ops', source: 'change_set', written_by_server: true } } } } as never,
        server: { unpushed: [{ element: 'component:c-new', class: 'attributes' }], platform_ids: {}, asked: [] },
      }))
    }

    it('a replay places every element by the whole mapping the entry holds: an answer given since moves with its element', async () => {
      await newElementCrashedAtPushed()
      expect(await entry()).toMatchObject({ step: 'pushed', ids_moved: [['c-new', 'p-c-new']] })
      await answerAfterPush()
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).toEqual(expect.arrayContaining(['p-c-new']))
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).not.toContain('c-new')
      expect(json('attributes/components/p-c-new.json').attributes).toMatchObject({ owner: 'ops' })
      expect(json('.dethereal/interview-record.json').values['p-c-new']).toMatchObject({ owner: { value: 'ops' } })
      expect(json('.dethereal/interview-record.json').values).not.toHaveProperty('c-new')
      expect(sidecar().unpushed).toEqual(expect.arrayContaining([expect.objectContaining({ element: 'component:p-c-new' })]))
    })

    it('a push that moved no id records an empty mapping, so its replay keeps every id', async () => {
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      expect(await entry()).toMatchObject({ step: 'pushed', ids_moved: [] })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).toEqual(fake.state.model.structure.defaultBoundary.components.map((c: any) => c.id))
    })

    it('an entry without its mapping (edited outside the server) places nothing by a guess: the re-export is deferred', async () => {
      await newElementCrashedAtPushed()
      await withInterviewLock(dir, BINDING, async (tx) => {
        const { ids_moved: _gone, ...rest } = readEntry((tx.push as { body: unknown }).body)!
        await tx.commit({ push: entryBody(rest) })
      })
      expect(await save('save-1')).toMatchObject({ outcome: { code: 'reexport_deferred', reexport_refused: 'mapping_lost' } })
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).toContain('c-new')
    })

    it('a push whose mapping could not fit the entry is refused before it is sent', async () => {
      // More elements than a mapping holds.
      setLocal('structure.json', (d) => { for (let i = 0; i <= MAX_IDS_MOVED; i++) d.defaultBoundary.components.push({ id: `n${i}`, name: `N${i}`, type: 'PROCESS', positionX: i, positionY: 1 }) })
      await seed({ unpushed_gen: 4 }, [{ element: 'component:n0', all: true }])
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'refused', code: 'mapping_too_large' } })
      expect(fake.state.updates).toHaveLength(0)
    })

    it('a person\'s edit on the platform before a replay the files won: the next save is refused, not a silent revert', async () => {
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      setLocal('attributes/dataFlows/f-1.json', (d) => { d.attributes = { ...(d.attributes ?? {}), note: 'direct' } })
      fake.state.model.structure.defaultBoundary.components[0].name = 'DB renamed there'
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC' } })
      expect(fake.state.model.structure.defaultBoundary.components[0].name).toBe('DB renamed there')
    })

    it('a cut done on a normalising platform, then a person\'s rename: not reverted', async () => {
      fake.state.normalise = true
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      await expect(save('save-1', { testLock: { testCrashAfterStagedFiles: true } })).rejects.toThrow()
      resetRunningForTest()
      const id0 = fake.state.model.structure.defaultBoundary.components[0].id
      fake.state.model.structure.defaultBoundary.components[0].name = 'DB renamed there'
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      await save('save-2')
      expect(fake.state.model.structure.defaultBoundary.components.find((c: any) => c.id === id0)?.name).toBe('DB renamed there')
    })

    it('an element a turn removed after the push stays removed, and its deletion stays unsaved', async () => {
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      setLocal('dataflows.json', (d) => { d.dataFlows = [] })
      fs.rmSync(path.join(dir, 'attributes', 'dataFlows', 'f-1.json'))
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({ record: { ...tx.record, unpushed_gen: 5 } as never, server: { unpushed: [{ element: 'flow:f-1', removed: true }], platform_ids: {}, asked: [] } }))
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('dataflows.json').dataFlows).toEqual([])
      expect(sidecar().unpushed).toEqual(expect.arrayContaining([{ element: 'flow:f-1', removed: true }]))
    })

    it('a push past the deadline records the print and the mapping at pushed, as a live push does', async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      await seed({ ids: [{ local: 'c-new' }], unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      const realUpdate = fake.platform.update
      let release!: () => void
      const held = new Promise<void>((r) => { release = r })
      fake.platform.update = async (id, split) => { await held; return realUpdate(id, split) }
      let releaseExport!: () => void
      fake.state.exportDelay = new Promise<void>((r) => { releaseExport = r })
      expect(await save('save-1', { budgetMs: 1_500 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      release()
      for (let i = 0; i < 100 && (await entry())?.step !== 'controls'; i++) await new Promise((r) => setTimeout(r, 50))
      expect(await entry()).toMatchObject({ step: 'controls', payload_print: expect.stringMatching(/^[0-9a-f]{64}$/), ids_moved: [['c-new', 'p-c-new']] })
      releaseExport()
    })

    // Pending the journal's raised caps (its body cap below a large mapping's until then): on by itself once they land.
    it.skipIf(PUSH_BODY_MAX_BYTES < IDS_MOVED_MAX_BYTES + 256 * 1024)('a large model\'s whole mapping is recorded at pushed, and its replay places every element by it', async () => {
      fake.state.mapNew = true
      const long = (i: number) => `n${String(i).padStart(4, '0')}-${'x'.repeat(200)}`
      // Past what the journal held for an entry before (256 KiB).
      setLocal('structure.json', (d) => { for (let i = 0; i < 650; i++) d.defaultBoundary.components.push({ id: long(i), name: `New ${i}`, type: 'PROCESS', positionX: i, positionY: 9 }) })
      await seed({ unpushed_gen: 4 })
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      expect((await entry())?.ids_moved).toHaveLength(650)
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      // `done` drops what only a replay needs.
      expect(await entry()).not.toHaveProperty('ids_moved')
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).toContain(`p-${long(0)}`)
    })

    it('a new element keeps its platform id from the entry: no matching, no unmatched prompt', async () => {
      fake.state.mapNew = true
      for (const id of ['c-new', 'c-new2']) {
        setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id, name: 'Twin', type: 'STORE', positionX: 9, positionY: 9 }) })
        fs.writeFileSync(path.join(dir, 'attributes', 'components', `${id}.json`), JSON.stringify({ elementId: id, elementType: 'component', attributes: {} }, null, 2))
      }
      await seed({ ids: [{ local: 'c-new' }, { local: 'c-new2' }], unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }, { element: 'component:c-new2', all: true }])
      await expect(save('save-1', { fault: crashAtPushed() })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
      expect(await entry()).toMatchObject({ ids_moved: expect.arrayContaining([['c-new', 'p-c-new'], ['c-new2', 'p-c-new2']]) })
      // Two new siblings of one name: matching could place neither; the entry's mapping places both.
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).toEqual(expect.arrayContaining(['p-c-new', 'p-c-new2']))
      expect(sidecar().unpushed).toEqual([])
    })
  })

  describe('unpushed after a save that kept a local change', () => {
    it('an element the re-export keeps whole stays whole, though the list held a class entry of it', async () => {
      await seed({ unpushed_gen: 4 })
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      // During the save: a change set lists one class of c-web, and the files change after the payload.
      fake.state.afterPush = async () => {
        await withInterviewLock(dir, BINDING, (tx) => tx.commit({ record: { ...tx.record, unpushed_gen: 9 } as never, server: { unpushed: [{ element: 'component:c-web', class: 'attributes' }], platform_ids: {}, asked: [] } }))
        setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: true, owner: 'later' } })
      }
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(sidecar().unpushed).toContainEqual({ element: 'component:c-web', all: true })
      expect(sidecar().unpushed).not.toContainEqual({ element: 'component:c-web', class: 'attributes' })
    })
  })

  describe('what the reviews found', () => {
    const record = () => json('.dethereal/interview-record.json')
    const sha = async (v: unknown) => {
      const { sha256Hex } = await import('../../../utils/hash.js')
      const { canonicalJson } = await import('../../../utils/canonical-json.js')
      return sha256Hex(canonicalJson(v))
    }
    const newComponent = () => {
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
    }

    it('a push past the deadline keeps its mapping: the continuation remaps the record and the crown jewels', async () => {
      fake.state.mapNew = true
      newComponent()
      setLocal('.dethereal/scope.json', (d) => { d.crown_jewel_elements = { Orders: ['c-new'] } })
      await seed({ ids: [{ local: 'c-new' }], values: { 'c-new': { tls: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } } }, unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      const realUpdate = fake.platform.update
      let release!: () => void
      const held = new Promise<void>((r) => { release = r })
      fake.platform.update = async (id, split) => { await held; return realUpdate(id, split) }
      expect(await save('save-1', { budgetMs: 1_500 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      release()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ step: 'done', outcome: { status: 'saved', edits_seen: { count: 0 } } })
      expect(Object.keys(record().values)).toContain('p-c-new')
      expect(json('.dethereal/scope.json').crown_jewel_elements).toEqual({ Orders: ['p-c-new'] })
    })

    it('a new element the save creates, deleted locally during the save, stays deleted', async () => {
      fake.state.mapNew = true
      newComponent()
      fake.state.afterPush = () => {
        setLocal('structure.json', (d) => { d.defaultBoundary.components = d.defaultBoundary.components.filter((c: any) => c.id !== 'c-new') })
        fs.rmSync(path.join(dir, 'attributes', 'components', 'c-new.json'))
      }
      const r = await save()
      expect(r).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 0 } } })
      expect(json('structure.json').defaultBoundary.components.map((c: any) => c.id)).not.toContain('p-c-new')
      expect(sidecar().unpushed).toEqual([{ element: 'component:p-c-new', removed: true }])
    })

    it('a clear the platform does not reflect yet keeps the file\'s null, and is no edit', async () => {
      const file = 'attributes/components/c-web.json'
      setLocal(file, (d) => { d.attributes = { ...d.attributes, tags: null } })
      fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: ['a'] }
      await recordBaseline()
      await seed({ values: { 'c-web': { tags: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await sha(['a']) } } }, unpushed_gen: 4 })
      // A platform that keeps the keys a payload leaves out, and here the one it nulls: the clear does not land.
      const realUpdate = fake.platform.update
      fake.platform.update = async (id, split) => {
        const before = clone(fake.state.model)
        const r = await realUpdate(id, split)
        for (const g of GROUPS) for (const [eid, entry] of Object.entries(fake.state.model.attributes?.[g] ?? {})) {
          const old = (before.attributes?.[g]?.[eid] as any)?.attributes ?? {}
          const sentBag = (split.attributes as any)?.[g]?.[eid]?.attributes ?? {}
          for (const [k, v] of Object.entries(old)) if (!(k in sentBag) || sentBag[k] === null) (entry as any).attributes[k] = v
        }
        return r
      }
      const r = await save('save-1')
      expect(r).toMatchObject({ outcome: { status: 'saved', code: 'clear_not_landed', edits_seen: { count: 0, items: [] }, clears: { sent: 1, not_landed: 1 } } })
      expect(json(file).attributes.tags).toBeNull()
      expect(record().values['c-web'].tags.basis).toBe('cleared')
    })

    it('a turn during the save on an element the save changed: the next save passes its check and pushes it', async () => {
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'again' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      fake.state.afterPush = null
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
      expect(fake.state.model.attributes.components['c-web'].attributes.tls).toBe('again')
    })

    it('an element the save changed, removed locally during the save: the next save deletes it and passes its check', async () => {
      setLocal('attributes/dataFlows/f-1.json', (d) => { d.attributes = { encrypted: false } })
      fake.state.afterPush = () => {
        setLocal('dataflows.json', (d) => { d.dataFlows = [] })
        fs.rmSync(path.join(dir, 'attributes', 'dataFlows', 'f-1.json'))
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      fake.state.afterPush = null
      expect(await save('save-2', {}, 1)).toMatchObject({ outcome: { status: 'saved' } })
    })

    it('a save that deletes an element sees no edit', async () => {
      setLocal('dataflows.json', (d) => { d.dataFlows = [] })
      fs.rmSync(path.join(dir, 'attributes', 'dataFlows', 'f-1.json'))
      expect(await save('save-1', {}, 1)).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 0 } } })
    })

    it('the model renamed locally during the save stays unsaved', async () => {
      fake.state.afterPush = () => setLocal('manifest.json', (d) => { d.model.name = 'Renamed locally' })
      await save()
      expect(json('manifest.json').model.name).toBe('Renamed locally')
      expect(sidecar().unpushed).toContain('model:')
    })

    it('a turn elsewhere (the counter moved) and a direct write on another element: both stay unsaved', async () => {
      fake.state.afterPush = async () => {
        setLocal('attributes/dataFlows/f-1.json', (d) => { d.attributes = { encrypted: 'direct write' } })
        await withInterviewLock(dir, BINDING, (tx) => tx.commit({ record: { ...tx.record, unpushed_gen: 9 } as never, server: { unpushed: [{ element: 'component:c-db', all: true }], platform_ids: {}, asked: [] } }))
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'unpushed_kept' } })
      expect(sidecar().unpushed).toEqual(expect.arrayContaining([{ element: 'component:c-db', all: true }, { element: 'flow:f-1', all: true }]))
      expect(json('attributes/dataFlows/f-1.json').attributes.encrypted).toBe('direct write')
    })

    it('a boundary deleted locally with its contents during the save is placed', async () => {
      fake.state.afterPush = () => {
        setLocal('structure.json', (d) => { d.defaultBoundary.boundaries = [] })
        setLocal('dataflows.json', (d) => { d.dataFlows = [] })
        for (const f of ['boundaries/b-dmz', 'components/c-web', 'dataFlows/f-1']) fs.rmSync(path.join(dir, 'attributes', `${f}.json`))
      }
      const r = await save()
      expect((r as any).outcome.code).not.toBe('reexport_deferred')
      expect(json('structure.json').defaultBoundary.boundaries).toEqual([])
    })

    it('a kept local change to an element a person deleted on the platform: the next save is refused, not a silent re-creation', async () => {
      fake.state.afterPush = () => {
        setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'changed locally' } })
        const dmz = fake.state.model.structure.defaultBoundary.boundaries[0]
        dmz.components = dmz.components.filter((c: any) => c.id !== 'c-web')
        delete fake.state.model.attributes.components['c-web']
        fake.state.model.dataFlows = fake.state.model.dataFlows.filter((f: any) => f.source.id !== 'c-web')
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      fake.state.afterPush = null
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC' } })
    })

    it('an unreadable attribute file, and a mapping onto one id twice, defer the re-export with nothing written', async () => {
      fs.symlinkSync(path.join(dir, 'manifest.json'), path.join(dir, 'attributes', 'components', 'c-linked.json'))
      expect(await save('save-1')).toMatchObject({ outcome: { code: 'reexport_deferred', reexport_refused: 'file_unreadable' } })
      fs.rmSync(path.join(dir, 'attributes', 'components', 'c-linked.json'))
      const fetched = await fetchModel(fake.platform, 'm-1', { deadline: Date.now() + 10_000 })
      if (typeof fetched !== 'object') throw new Error(String(fetched))
      await withInterviewLock(dir, BINDING, async (tx) => {
        const r = await stageReexport(tx, dir, fetched, { mapping: new Map([['c-web', 'p-x'], ['c-db', 'p-x']]) })
        expect(r).toEqual({ refused: 'remap_collision' })
        expect(tx.stagedContent('structure.json')).toBeUndefined()
        await tx.commit({})
      })
    })
  })


  describe('the recorded content hash: the files as they match the platform', () => {
    const status = async () => (await import('../../../utils/sync-utils.js')).localChangeStatus(dir)

    it('after a clean save: no local changes', async () => {
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: false } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved', code: 'saved' } })
      expect((await status()).status).toBe('no_local_changes')
    })

    it('after a save that kept a local change: local changes, and hidden edges refuses to start', async () => {
      fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'changed during the save' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect((await status()).status).toBe('local_changes')
      // The model synced with this platform, so only the local changes stop the run.
      const { getConfig } = await import('../../../config.js')
      await writeSyncJson(dir, { platform_url: getConfig().baseUrl })
      const { openRun } = await import('../../../hidden-edges/open.js')
      await expect(openRun(dir, {} as never)).rejects.toMatchObject({ code: 'push_first' })
    })

    it('a clear kept in the files is a local change too', async () => {
      const sha = async (v: unknown) => {
        const { sha256Hex } = await import('../../../utils/hash.js')
        const { canonicalJson } = await import('../../../utils/canonical-json.js')
        return sha256Hex(canonicalJson(v))
      }
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tags: null } })
      fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: ['a'] }
      await recordBaseline()
      await seed({ values: { 'c-web': { tags: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await sha(['a']) } } }, unpushed_gen: 4 })
      const realUpdate = fake.platform.update
      fake.platform.update = async (id, split) => {
        const before = clone(fake.state.model)
        const r = await realUpdate(id, split)
        for (const g of GROUPS) for (const [eid, entry] of Object.entries(fake.state.model.attributes?.[g] ?? {})) {
          const old = (before.attributes?.[g]?.[eid] as any)?.attributes ?? {}
          const sentBag = (split.attributes as any)?.[g]?.[eid]?.attributes ?? {}
          for (const [k, v] of Object.entries(old)) if (!(k in sentBag) || sentBag[k] === null) (entry as any).attributes[k] = v
        }
        return r
      }
      await save('save-1')
      expect(json('attributes/components/c-web.json').attributes.tags).toBeNull()
      expect((await status()).status).toBe('local_changes')
    })
  })


  describe('the hash both ways: what a save kept reads as a local change, and the platform content put back clears it', () => {
    const status = async () => (await localChangeStatusP(dir)).status
    const localChangeStatusP = async (d: string) => (await import('../../../utils/sync-utils.js')).localChangeStatus(d)
    /** Write the platform's rendering of the given files (null: remove). */
    const revert = (rels: string[], removeRels: string[] = []) => {
      const exp = clone(fake.state.model)
      delete exp.manifest.model.scope
      const files = renderModelFiles(exp)
      for (const rel of rels) fs.writeFileSync(path.join(dir, rel), files.get(rel)!)
      for (const rel of removeRels) fs.rmSync(path.join(dir, rel))
    }

    it('kept attribute change: local_changes, and reverting it to the platform reads no local changes', async () => {
      fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'changed during the save' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(await status()).toBe('local_changes')
      revert(['attributes/components/c-web.json'])
      expect(await status()).toBe('no_local_changes')
    })

    it('kept element the platform deleted: local_changes; dropping it locally reads no local changes', async () => {
      fake.state.afterPush = () => {
        setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'changed locally' } })
        const dmz = fake.state.model.structure.defaultBoundary.boundaries[0]
        dmz.components = dmz.components.filter((c: any) => c.id !== 'c-web')
        delete fake.state.model.attributes.components['c-web']
        fake.state.model.dataFlows = fake.state.model.dataFlows.filter((f: any) => f.source.id !== 'c-web')
        delete fake.state.model.attributes.dataFlows['f-1']
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(fs.existsSync(path.join(dir, 'attributes/components/c-web.json'))).toBe(true)
      expect(await status()).toBe('local_changes')
      const extra = fs.existsSync(path.join(dir, 'attributes/dataFlows/f-1.json')) ? ['attributes/dataFlows/f-1.json'] : []
      revert(['structure.json', 'dataflows.json'], ['attributes/components/c-web.json', ...extra])
      expect(await status()).toBe('no_local_changes')
    })

    it('element removed locally during the save, the platform still has it: local_changes; restoring reads none', async () => {
      setLocal('attributes/dataFlows/f-1.json', (d) => { d.attributes = { encrypted: false } })
      fake.state.afterPush = () => {
        setLocal('dataflows.json', (d) => { d.dataFlows = [] })
        fs.rmSync(path.join(dir, 'attributes', 'dataFlows', 'f-1.json'))
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(await status()).toBe('local_changes')
      revert(['dataflows.json', 'attributes/dataFlows/f-1.json'])
      expect(await status()).toBe('no_local_changes')
    })

    it('model renamed during the save: local_changes; reverting the manifest reads none', async () => {
      fake.state.afterPush = () => setLocal('manifest.json', (d) => { d.model.name = 'Renamed locally' })
      await save()
      expect(await status()).toBe('local_changes')
      revert(['manifest.json'])
      expect(await status()).toBe('no_local_changes')
    })

    it('new element moved to a platform id with its crown jewel: no local changes', async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      setLocal('.dethereal/scope.json', (d) => { d.crown_jewel_elements = { 'Orders': ['c-new', 'c-db'] } })
      await seed({ ids: [{ local: 'c-new' }], values: { 'c-new': { tls: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } } }, unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('.dethereal/scope.json').crown_jewel_elements).toEqual({ Orders: ['p-c-new', 'c-db'] })
      expect(await status()).toBe('no_local_changes')
    })

    it('new element moved + another element kept: local_changes; revert reads none (scope moved stays in)', async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      setLocal('.dethereal/scope.json', (d) => { d.crown_jewel_elements = { 'Orders': ['c-new', 'c-db'] } })
      fake.state.afterPush = () => setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'changed during the save' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(await status()).toBe('local_changes')
      revert(['attributes/components/c-web.json'])
      expect(await status()).toBe('no_local_changes')
    })

    it('a new element added locally during the save (not on the platform): local_changes; removing it reads none', async () => {
      fake.state.afterPush = () => {
        setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-late', name: 'Late', type: 'PROCESS' }) })
        fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-late.json'), JSON.stringify({ elementId: 'c-late', elementType: 'component', attributes: { tls: true } }, null, 2))
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(await status()).toBe('local_changes')
      revert(['structure.json'], ['attributes/components/c-late.json'])
      expect(await status()).toBe('no_local_changes')
    })
    const keptNullSetup = async () => {
      const sha = async (v: unknown) => {
        const { sha256Hex } = await import('../../../utils/hash.js')
        const { canonicalJson } = await import('../../../utils/canonical-json.js')
        return sha256Hex(canonicalJson(v))
      }
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tags: null } })
      fake.state.model.attributes.components['c-web'].attributes = { ...fake.state.model.attributes.components['c-web'].attributes, tags: ['a'] }
      await recordBaseline()
      await seed({ values: { 'c-web': { tags: { basis: 'cleared', value: null, source: 'turn', written_by_server: true, was_sha256: await sha(['a']) } } }, unpushed_gen: 4 })
      const realUpdate = fake.platform.update
      fake.platform.update = async (id, split) => {
        const before = clone(fake.state.model)
        const r = await realUpdate(id, split)
        for (const g of GROUPS) for (const [eid, entry] of Object.entries(fake.state.model.attributes?.[g] ?? {})) {
          const old = (before.attributes?.[g]?.[eid] as any)?.attributes ?? {}
          const sentBag = (split.attributes as any)?.[g]?.[eid]?.attributes ?? {}
          for (const [k, v] of Object.entries(old)) if (!(k in sentBag) || sentBag[k] === null) (entry as any).attributes[k] = v
        }
        return r
      }
    }
    it('kept null alone: local_changes; putting the platform value back reads none', async () => {
      await keptNullSetup()
      await save('save-1')
      expect(json('attributes/components/c-web.json').attributes.tags).toBeNull()
      expect(await status()).toBe('local_changes')
      revert(['attributes/components/c-web.json'])
      expect(await status()).toBe('no_local_changes')
    })
    it('kept null plus a kept element elsewhere: revert both reads none', async () => {
      await keptNullSetup()
      const prev = fake.state.afterPush
      fake.state.afterPush = () => setLocal('attributes/dataFlows/f-1.json', (d) => { d.attributes = { ...(d.attributes ?? {}), x: 'local' } })
      await save('save-1')
      expect(json('attributes/components/c-web.json').attributes.tags).toBeNull()
      expect(await status()).toBe('local_changes')
      revert(['attributes/components/c-web.json'])
      expect(await status()).toBe('local_changes')
      const exp = clone(fake.state.model); delete exp.manifest.model.scope
      const f = renderModelFiles(exp).get('attributes/dataFlows/f-1.json')
      if (f) fs.writeFileSync(path.join(dir, 'attributes/dataFlows/f-1.json'), f); else fs.rmSync(path.join(dir, 'attributes/dataFlows/f-1.json'))
      expect(await status()).toBe('no_local_changes')
    })
    it('a scope key a turn changed during the save is a local change', async () => {
      fake.state.afterPush = () => setLocal('.dethereal/scope.json', (d) => { d.depth = 'implementation' })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('.dethereal/scope.json').depth).toBe('implementation')
      expect(fake.state.updates[0]!.manifest.model.scope?.depth).toBeUndefined()
      expect(await status()).toBe('local_changes')
    })
    it('a scope key changed and an element kept: reverting the element leaves the scope a local change', async () => {
      fake.state.afterPush = () => {
        setLocal('.dethereal/scope.json', (d) => { d.depth = 'implementation' })
        setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, tls: 'x' } })
      }
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(await status()).toBe('local_changes')
      revert(['attributes/components/c-web.json'])
      expect(await status()).toBe('local_changes')
    })
    it('local-only empty list on another element + a kept change: revert the kept change reads none', async () => {
      setLocal('attributes/components/c-web.json', (d) => { d.attributes = { ...d.attributes, monitoring_tools: [] } })
      fake.state.afterPush = () => setLocal('attributes/dataFlows/f-1.json', (d) => { d.attributes = { ...(d.attributes ?? {}), x: 'local' } })
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('attributes/components/c-web.json').attributes.monitoring_tools).toEqual([])
      expect(fake.state.model.attributes.components['c-web'].attributes.monitoring_tools).toBeUndefined()
      expect(await status()).toBe('local_changes')
      revert(['attributes/dataFlows/f-1.json'])
      expect(await status()).toBe('no_local_changes')
    })
  })

  describe('A4b on the update path', () => {
    it('an element id the object prototype holds is never staged as a file', async () => {
      // Added on the platform while the save runs.
      fake.state.afterPush = () => {
        fake.state.model.structure.defaultBoundary.components.push({ id: 'constructor', name: 'Odd', type: 'PROCESS', positionX: 3, positionY: 3 } as never)
        Object.defineProperty(fake.state.model.attributes.components, 'constructor', { value: { elementId: 'constructor', elementType: 'component', attributes: { tls: true } }, enumerable: true, writable: true, configurable: true })
      }
      expect(await save()).toMatchObject({ outcome: { code: 'reexport_deferred', reexport_refused: 'id_charset' } })
      expect(fs.existsSync(path.join(dir, 'attributes', 'components', 'constructor.json'))).toBe(false)
    })

    it('redoes an earlier save\'s after-steps when the next save opens', async () => {
      fake.state.mapNew = true
      setLocal('structure.json', (d) => { d.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 9, positionY: 9 }) })
      fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-new.json'), JSON.stringify({ elementId: 'c-new', elementType: 'component', attributes: {} }, null, 2))
      await seed({ ids: [{ local: 'c-new' }], unpushed_gen: 4 }, [{ element: 'component:c-new', all: true }])
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved' } })
      expect(await entry()).toMatchObject({ after_pending: true })
      // As if the after-steps had been cut: state.json still names the old id.
      fs.writeFileSync(path.join(dir, '.dethereal', 'state.json'), JSON.stringify({ staleElements: ['c-new'] }, null, 2))
      await save('save-2')
      expect(json('.dethereal/state.json').staleElements).toEqual(['p-c-new'])
    })
  })

})
