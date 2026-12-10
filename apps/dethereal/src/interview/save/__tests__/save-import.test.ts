/**
 * The first save of a model with no platform id: an import, never sent twice on the save's own. A crash or timeout
 * while it was being sent is resolved by finding the one model it made (by the token in its description, its name and
 * its folder, within a day); anything else is `import_unknown`, which only the person resolves.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.setConfig({ testTimeout: 30_000 })
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SplitModel } from '@dethernety/dt-core'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'
import { noControlCalls } from './fake-controls.js'

// The push gate has its own tests (and the save's are in save-gate.test.ts): every model passes it here.
vi.mock('../../../utils/gates.js', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('../../../utils/gates.js')
  return { ...actual, pushRefusalDetail: async () => null }
})

const { writeModelDirectory } = await import('../../../utils/directory-utils.js')
const { initProjectRoot, resetProjectRoot } = await import('../../../utils/project-root.js')
const { withInterviewLock, emptyRecord, SIDECAR_REL } = await import('../../record/index.js')
const { resetSavesForTest } = await import('../../changes/push-state.js')
const { runSave, resetRunningForTest, saveEnded } = await import('../steps.js')
const { readEntry, entryBody } = await import('../entry.js')
const { refusedBeforeWrite } = await import('../platform.js')
const { remapSplit } = await import('../merge.js')
const { fingerprintSplitModel } = await import('../../../utils/platform-baseline.js')
type SavePlatform = import('../platform.js').SavePlatform
type SaveDeps = import('../steps.js').SaveDeps
type SaveInput = import('../steps.js').SaveInput
type Held = { id: string; name: string; description: string; folderId: string | null }
type ImportOutcome = import('../platform.js').ImportOutcome

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const BINDING = { origin: 'https://platform-import.example', sub: 'sub-import' }

function fakePlatform() {
  const state = {
    models: [] as Held[],
    imports: [] as SplitModel[],
    folders: new Map<string, string>([['f-team', 'Team']]),
    import: null as null | ((split: SplitModel, folderId: string | undefined) => Promise<ImportOutcome>),
    /** The platform gives the imported elements ids of its own (`p-<id>`), as a real one does. */
    newIds: false,
    /** Answers the platform does not take (an attribute write that fails as a warning only), by element. */
    dropAnswers: new Set<string>(),
  }
  let n = 0
  /** Each model the platform holds, as its export gives it back. */
  const held = new Map<string, SplitModel>()
  let lastMapping = new Map<string, string>()
  const add = (split: SplitModel, folderId: string | undefined, newIds = state.newIds) => {
    const id = `plat-${++n}`
    state.models.push({ id, name: split.manifest.model.name, description: split.manifest.model.description ?? '', folderId: folderId ?? null })
    lastMapping = new Map()
    if (newIds) for (const eid of Object.keys(fingerprintSplitModel(clone(split)))) if (eid !== '@model') lastMapping.set(eid, `p-${eid}`)
    const copy = clone(remapSplit(clone(split), lastMapping)) as SplitModel
    for (const g of ['components', 'boundaries', 'dataFlows', 'dataItems'] as const) {
      for (const [eid, entry] of Object.entries((copy.attributes as any)[g] ?? {})) {
        const local = [...lastMapping].find(([, p]) => p === eid)?.[0] ?? eid
        if (state.dropAnswers.has(local)) (entry as any).attributes = {}
      }
    }
    copy.manifest.model.id = id
    delete (copy.manifest.model as { scope?: unknown }).scope
    held.set(id, copy)
    return id
  }
  const platform: SavePlatform = {
    ...noControlCalls,
    async exportModel(id) {
      const m = held.get(id)
      if (!m) return null
      const copy = clone(m)
      copy.manifest.model.description = state.models.find((x) => x.id === id)?.description ?? ''
      return copy
    },
    liveModel: async () => { throw new Error('an import reads no live model') },
    liveAttributes: async () => ({}),
    update: async () => { throw new Error('an import sends no update') },
    async folder(choice) {
      if ('id' in choice) return state.folders.has(choice.id) ? { id: choice.id } : { refusal: { code: 'folder_not_found', error: 'No folder on the platform has that folder_id; nothing was pushed' } }
      const id = `f-${state.folders.size + 1}`
      state.folders.set(id, choice.newName)
      return { id }
    },
    async importModel(split, folderId) {
      state.imports.push(clone(split))
      if (state.import) return state.import(split, folderId)
      const modelId = add(split, folderId)
      return { success: true, modelId, idMapping: new Map(lastMapping) }
    },
  }
  /** An import with errors, as the platform makes one: its elements under new ids, and their mapping (the model's too). */
  const partial = (split: SplitModel, folderId: string | undefined): ImportOutcome => {
    const modelId = add(split, folderId, true)
    return { success: false, modelId, idMapping: new Map([...lastMapping, ['__model__', modelId]]) }
  }
  return { state, platform, add, held, partial }
}

describe('the first save: an import', () => {
  let tmp: string
  let dir: string
  let fake: ReturnType<typeof fakePlatform>
  const savedHome = process.env.HOME

  const deps = (extra: Partial<SaveDeps> = {}): SaveDeps => ({ platform: fake.platform, binding: BINDING, ...extra })
  const save = (saveId = 'save-1', extra: Partial<SaveDeps> = {}, input: Partial<SaveInput> = {}) =>
    runSave({ dir, saveId, deletions: 0, folder: { id: 'f-team', name: 'Team' }, ...input }, deps(extra))
  const entry = async () => withInterviewLock(dir, BINDING, async (tx) => (tx.push.status === 'ok' ? readEntry(tx.push.body) : null))
  const manifest = () => JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const sidecar = () => JSON.parse(fs.readFileSync(path.join(dir, SIDECAR_REL), 'utf8'))
  /** The import sent, then the process gone before it heard back: its entry at `pushing`, owned by no one. */
  const crashAfterImport = async () => {
    await save('save-1', { budgetMs: 1_500 }, {})
    resetRunningForTest()
  }
  /** The import lands (whole) when released: a release before the import arrives lands it as it arrives. */
  const heldImport = (): (() => void) => {
    let released = false
    let landIt: (() => void) | null = null
    fake.state.import = (split, folderId) => new Promise((resolve) => {
      landIt = () => resolve({ success: true, modelId: fake.add(split, folderId) })
      if (released) landIt()
    })
    return () => {
      released = true
      landIt?.()
    }
  }
  const hangImport = () => {
    fake.state.import = (split, folderId) => {
      fake.add(split, folderId)
      return new Promise(() => undefined)
    }
  }

  beforeEach(async () => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-save-import-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    fake = fakePlatform()
    const model = clone(richExport()) as any
    model.manifest.model.id = null
    model.manifest.model.description = 'The shop.'
    await writeModelDirectory(dir, model)
    // The interview's turns so far: the record and the server's keys, as the server writes them.
    await withInterviewLock(dir, BINDING, (tx) => tx.commit({
      record: { ...emptyRecord(), unpushed_gen: 2 } as never,
      server: { unpushed: [{ element: 'component:c-web', all: true }], platform_ids: {}, asked: [] },
    }))
    resetSavesForTest()
    resetRunningForTest()
  })
  afterEach(() => {
    resetProjectRoot()
    process.env.HOME = savedHome
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('imports once into the folder, as the files hold the model, and records the model id', async () => {
    const r = await save()
    expect(r, JSON.stringify(r)).toMatchObject({ kind: 'outcome', outcome: { status: 'saved', code: 'saved', model_id: 'plat-1' } })
    // Everything is new to the platform: every part named as added, the default boundary and the model not among them.
    const added = (r as { added?: string[] }).added ?? []
    expect(added).toEqual(expect.arrayContaining(['DB', 'DMZ', 'Query', 'Web']))
    expect(added).not.toContain('Root')
    expect(added).not.toContain('Shop')
    expect(r).toMatchObject({ removed: [], added_total: added.length, removed_total: 0 })
    expect(fake.state.imports).toHaveLength(1)
    expect(fake.state.imports[0]!.manifest.model.description).toBe('The shop.')
    expect(fake.state.models).toEqual([{ id: 'plat-1', name: 'Shop', description: 'The shop.', folderId: 'f-team' }])
    expect(manifest().model.id).toBe('plat-1')
    expect(await entry()).toMatchObject({ kind: 'import', step: 'done', model_id: 'plat-1', landed: 'imported', folder: { id: 'f-team' } })
    expect(sidecar().unpushed).toEqual([])
    // The next save is an update; a retry of this one returns its outcome.
    expect(await save()).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
    expect(fake.state.imports).toHaveLength(1)
  })

  it('refuses a folder the platform does not have, sending nothing', async () => {
    const r = await save('save-1', {}, { folder: { id: 'f-gone', name: 'Gone' } })
    expect(r).toMatchObject({ outcome: { status: 'refused', code: 'folder_refused', folder_refused: 'folder_not_found' }, gate: expect.stringMatching(/folder_id/) })
    expect(fake.state.imports).toHaveLength(0)
    expect(manifest().model.id).toBeNull()
  })

  it('creates a new folder by name, and imports to the top level when none is chosen', async () => {
    expect(await save('save-1', {}, { folder: { newName: 'Interviews' } })).toMatchObject({ outcome: { status: 'saved' } })
    expect(fake.state.models[0]!.folderId).toBe('f-2')
  })

  it('remembers the folder the import landed in, chosen or made, and none when none was chosen', async () => {
    const remembered: string[] = []
    const rememberFolder = async (id: string) => void remembered.push(id)
    // Another model folder in the same project, as the setup makes the first.
    const another = async (name: string) => {
      const d = path.join(path.dirname(dir), name)
      fs.mkdirSync(d)
      const model = clone(richExport()) as any
      model.manifest.model.id = null
      await writeModelDirectory(d, model)
      await withInterviewLock(d, BINDING, (tx) => tx.commit({ record: { ...emptyRecord(), unpushed_gen: 1 } as never, server: { unpushed: [], platform_ids: {}, asked: [] } }))
      return d
    }
    expect(await save('save-1', { rememberFolder })).toMatchObject({ outcome: { status: 'saved' } })
    expect(remembered).toEqual(['f-team'])
    dir = await another('second')
    expect(await save('save-2', { rememberFolder }, { folder: { newName: 'Interviews' } })).toMatchObject({ outcome: { status: 'saved' } })
    expect(remembered).toEqual(['f-team', 'f-2'])
    dir = await another('third')
    expect(await save('save-3', { rememberFolder }, { folder: null })).toMatchObject({ outcome: { status: 'saved' } })
    expect(remembered).toEqual(['f-team', 'f-2'])
  })

  it('refuses deletions on a first import, and a reimport it does not need', async () => {
    expect(await save('save-1', {}, { deletions: 1 })).toEqual({ kind: 'refused', code: 'deletions_mismatch' })
    expect(await save('save-1', {}, { reimport: true })).toEqual({ kind: 'refused', code: 'reimport_not_needed' })
    expect(fake.state.imports).toHaveLength(0)
  })

  it('a first import that deletes nothing is not refused for a digest sent with it', async () => {
    expect(await save('save-1', {}, { deletionsDigest: '0000000000000000' })).toMatchObject({ kind: 'outcome', outcome: { status: 'saved' } })
    expect(fake.state.imports).toHaveLength(1)
  })

  it('a failed import is not known, never sent again by the save, and imported again only on the person\'s word', async () => {
    fake.state.import = async () => ({ success: false })
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'import_unknown', code: 'import_unknown' } })
    fake.state.import = null
    expect(await save('save-2')).toEqual({ kind: 'refused', code: 'import_unknown' })
    expect(fake.state.imports).toHaveLength(1)
    const again = await save('save-3', {}, { reimport: true })
    expect(again).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
    expect(fake.state.imports).toHaveLength(2)
  })

  it('a thrown import is not known either', async () => {
    fake.state.import = async () => { throw new Error('network') }
    expect(await save()).toMatchObject({ outcome: { status: 'import_unknown' } })
  })

  it('records an import with errors as partial: its model id, the platform\'s ids in the files, and unpushed kept', async () => {
    fake.state.import = async (split, folderId) => fake.partial(split, folderId)
    expect(await save()).toMatchObject({ outcome: { status: 'import_partial', code: 'import_partial', model_id: 'plat-1' } })
    expect(manifest().model.id).toBe('plat-1')
    const ids = JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).defaultBoundary.components.map((c: any) => c.id)
    expect(ids).toContain('p-c-db')
    expect(ids).not.toContain('c-db')
    expect(sidecar().unpushed).toEqual([{ element: 'component:p-c-web', all: true }])
    expect(fake.state.models[0]!.description).toBe('The shop.')
  })

  describe('after a crash or a timeout at pushing', () => {
    it('never imports again on its own: not known, refused so on every save, and made again only on the person\'s word', async () => {
      hangImport()
      await crashAfterImport()
      expect((await entry())?.step).toBe('pushing')
      // The takeover: it may have landed, so it is not known.
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'import_unknown', code: 'import_unknown' } })
      expect(await entry()).not.toHaveProperty('outcome.model_id')
      expect(manifest().model.id).toBeNull()
      expect(await save('save-2')).toEqual({ kind: 'refused', code: 'import_unknown' })
      expect(await save('save-3')).toEqual({ kind: 'refused', code: 'import_unknown' })
      expect(fake.state.imports).toHaveLength(1)
      fake.state.import = null
      expect(await save('save-4', {}, { reimport: true })).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-2' } })
      expect(fake.state.imports).toHaveLength(2)
      expect(manifest().model.id).toBe('plat-2')
    })
  })

  it('an import that lands after the call\'s time: the save goes on to its end, and a retry reads its outcome', async () => {
    const land = heldImport()
    expect(await save('save-1', { budgetMs: 1_500 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
    expect(await save('save-1', { budgetMs: 300 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
    land()
    await saveEnded(dir)
    expect(await entry()).toMatchObject({ step: 'done', model_id: 'plat-1', landed: 'imported', outcome: { status: 'saved' } })
    expect(manifest().model.id).toBe('plat-1')
    expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
    expect(fake.state.models[0]!.description).toBe('The shop.')
    expect(fake.state.imports).toHaveLength(1)
  })

  describe('what the reviews asked for', () => {
    it('a reimport retried with its own inputs finishes, and then returns its outcome', async () => {
      fake.state.import = async () => ({ success: false, failedSteps: ['model_creation'] })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'import_unknown' }, failed_steps: ['model_creation'] })
      const land = heldImport()
      const resolution = { reimport: true }
      expect(await save('save-2', { budgetMs: 1_500 }, resolution)).toEqual({ kind: 'still_saving', save_id: 'save-2' })
      land()
      await saveEnded(dir)
      expect(manifest().model.id).toBe('plat-1')
      expect(await save('save-2', {}, resolution)).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
      expect(await save('save-2', {}, resolution)).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
      // A new save of the imported model has nothing to make again.
      expect(await save('save-3', {}, resolution)).toEqual({ kind: 'refused', code: 'reimport_not_needed' })
    })

    it('ends not known, with the model\'s id, when the manifest took another id while the import ran', async () => {
      fake.state.import = async (split, folderId) => {
        const file = path.join(dir, 'manifest.json')
        const m = JSON.parse(fs.readFileSync(file, 'utf8'))
        m.model.id = 'plat-other'
        fs.writeFileSync(file, JSON.stringify(m, null, 2))
        return { success: true, modelId: fake.add(split, folderId) }
      }
      expect(await save()).toMatchObject({ outcome: { status: 'import_unknown', model_id: 'plat-1' } })
      expect(manifest().model.id).toBe('plat-other')
      expect(sidecar().unpushed).toEqual([{ element: 'component:c-web', all: true }])
    })

    it('refuses a manifest whose id is not a platform id', async () => {
      const file = path.join(dir, 'manifest.json')
      const m = JSON.parse(fs.readFileSync(file, 'utf8'))
      m.model.id = ''
      fs.writeFileSync(file, JSON.stringify(m, null, 2))
      expect(await save()).toEqual({ kind: 'refused', code: 'not_model_dir' })
      expect(fake.state.imports).toHaveLength(0)
    })

    it('imports a folder with no journal on a machine that never kept one for it', async () => {
      fs.mkdirSync(path.join(tmp, 'home2'))
      process.env.HOME = path.join(tmp, 'home2')
      expect(await save()).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
    })
  })

  describe('an import refused before it wrote anything', () => {
    it('is refused with its codes, and the next save imports as a first one, without a reimport', async () => {
      fake.state.import = async () => ({ success: false, failedSteps: ['validation'], refusedBeforeWrite: ['validation'] })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'refused', code: 'import_refused', import_failed: ['validation'] }, failed_steps: ['validation'] })
      fake.state.import = null
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
    })

    it('a refusal that settles after the deadline is recorded as refused, and the next save imports', async () => {
      let settle!: () => void
      const settling = new Promise<ImportOutcome>((resolve) => { settle = () => resolve({ success: false, failedSteps: ['validation'], refusedBeforeWrite: ['validation'] }) })
      fake.state.import = () => settling
      expect(await save('save-1', { budgetMs: 1_500 })).toEqual({ kind: 'still_saving', save_id: 'save-1' })
      settle()
      await saveEnded(dir)
      expect(await entry()).toMatchObject({ step: 'done', outcome: { status: 'refused', code: 'import_refused' } })
      expect(await save('save-1')).toMatchObject({ outcome: { code: 'import_refused' } })
      fake.state.import = null
      expect(await save('save-2')).toMatchObject({ outcome: { status: 'saved' } })
    })

    it('a failure that may follow a write stays not known', async () => {
      fake.state.import = async () => ({ success: false, failedSteps: ['model_creation'] })
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'import_unknown' } })
      expect(await save('save-2')).toEqual({ kind: 'refused', code: 'import_unknown' })
    })

    it('is told only from the steps before the first write, with no model', () => {
      expect(refusedBeforeWrite({ success: false, errors: [{ step: 'validation', error: 'x' }] })).toEqual(['validation'])
      expect(refusedBeforeWrite({ success: false, errors: [{ step: 'resolve_controls', code: 'control_catalog_unavailable', error: 'x' }, { step: 'validate', code: 'duplicate_element_id', error: 'y' }] }))
        .toEqual(['control_catalog_unavailable', 'duplicate_element_id'])
      expect(refusedBeforeWrite({ success: false, errors: [{ step: 'before_first_write', error: 'held' }] })).toEqual(['before_first_write'])
      // A model, a later step, a throw's 'general', or no errors at all: not provably before a write.
      expect(refusedBeforeWrite({ success: false, model: { id: 'm' }, errors: [{ step: 'validation', error: 'x' }] })).toBeNull()
      expect(refusedBeforeWrite({ success: false, errors: [{ step: 'validation', error: 'x' }, { step: 'model_creation', error: 'y' }] })).toBeNull()
      expect(refusedBeforeWrite({ success: false, errors: [{ step: 'general', error: 'x' }] })).toBeNull()
      expect(refusedBeforeWrite({ success: false, errors: [] })).toBeNull()
    })
  })


  describe('a crash while the import\'s model is recorded', () => {
    class Crash extends Error {}
    /** The model's commit landed and the manifest's was written, but its entry not (a crash before the closing write). */
    const crashInLanding = async () => {
      const crash = () => {
        const file = path.join(dir, 'manifest.json')
        const m = JSON.parse(fs.readFileSync(file, 'utf8'))
        m.model.id = fake.state.models[0]!.id
        fs.writeFileSync(file, JSON.stringify(m, null, 2))
        throw new Crash()
      }
      await expect(save('save-1', { onLanded: crash })).rejects.toBeInstanceOf(Crash)
      resetRunningForTest()
    }

    it('a whole import lands again from its entry, never looked for', async () => {
      await crashInLanding()
      expect(await entry()).toMatchObject({ step: 'pushing', model_id: 'plat-1', landed: 'imported' })
      // The payload's elements only: the import's model pair is not one.
      expect((await entry())?.ids_moved).toEqual([])
      fake.state.models[0]!.name = 'Renamed there'
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1' } })
      expect(manifest().model.id).toBe('plat-1')
      expect(fake.state.imports).toHaveLength(1)
    })

    it('refuses to take over an import whose manifest names another model since', async () => {
      await crashInLanding()
      const file = path.join(dir, 'manifest.json')
      const m = JSON.parse(fs.readFileSync(file, 'utf8'))
      m.model.id = 'plat-other'
      fs.writeFileSync(file, JSON.stringify(m, null, 2))
      expect(await save('save-1')).toMatchObject({ kind: 'outcome', outcome: { status: 'refused', code: 'model_changed', model_id: 'plat-1' } })
      expect(await entry()).toMatchObject({ step: 'done', model_id: 'plat-1', outcome: { code: 'model_changed' } })
      expect(fake.state.imports).toHaveLength(1)
    })

    it('an import with errors stays partial, and its replay places the platform\'s ids by the entry\'s mapping', async () => {
      fake.state.import = async (split, folderId) => fake.partial(split, folderId)
      await crashInLanding()
      const moved = (await entry())?.ids_moved ?? []
      expect(moved).toEqual(expect.arrayContaining([['c-db', 'p-c-db']]))
      expect(moved.map(([l]) => l)).not.toContain('__model__')
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'import_partial', model_id: 'plat-1' } })
      expect(manifest().model.id).toBe('plat-1')
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).defaultBoundary.components.map((c: any) => c.id)).toContain('p-c-db')
    })
  })


  describe('the first save\'s re-export', () => {
    const json = (rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'))
    const ids = () => json('structure.json').defaultBoundary.components.map((c: any) => c.id)
    const ids_ = ids

    it('takes the platform\'s ids into the files, and a data item\'s answers land and survive', async () => {
      fake.state.newIds = true
      const file = path.join(dir, 'attributes', 'dataItems', 'd-1.json')
      fs.writeFileSync(file, JSON.stringify({ elementId: 'd-1', elementType: 'dataItem', classData: { id: 'cls-data', name: 'Data' }, attributes: { retention: '7y' } }, null, 2))
      const items = json('data-items.json')
      items.dataItems[0].classData = { id: 'cls-data', name: 'Data' }
      fs.writeFileSync(path.join(dir, 'data-items.json'), JSON.stringify(items, null, 2))
      expect(await save()).toMatchObject({ outcome: { status: 'saved', model_id: 'plat-1', edits_seen: 'unknown' } })
      expect(ids()).toEqual(expect.arrayContaining(['p-c-db']))
      expect(json('attributes/dataItems/p-d-1.json').attributes).toEqual({ retention: '7y' })
      expect(sidecar().unpushed).toEqual([])
    })

    it('keeps answers the platform did not take, still unsaved', async () => {
      fake.state.newIds = true
      fake.state.dropAnswers = new Set(['c-web'])
      expect(await save()).toMatchObject({ outcome: { status: 'saved' } })
      expect(json('attributes/components/p-c-web.json').attributes).toMatchObject({ tls: true })
      expect(sidecar().unpushed).toEqual([{ element: 'component:p-c-web', all: true }])
    })

    it('a first import the platform made only part of: the elements it never created stay, unsaved', async () => {
      fake.state.import = async (split, folderId) => {
        const s = clone(split) as any
        s.structure.defaultBoundary.components = s.structure.defaultBoundary.components.filter((c: any) => c.id !== 'c-db')
        s.dataFlows = s.dataFlows.filter((f: any) => f.id !== 'f-1')
        return fake.partial(s, folderId)
      }
      expect(await save('save-1')).toMatchObject({ outcome: { status: 'import_partial', model_id: 'plat-1' } })
      expect(ids_()).toContain('c-db')
      expect(ids_()).not.toContain('p-c-db')
      expect(json('dataflows.json').dataFlows.map((f: any) => f.id)).toContain('f-1')
      expect(json('attributes/dataFlows/f-1.json').attributes).toEqual({ encrypted: true })
      expect(sidecar().unpushed).toEqual(expect.arrayContaining([{ element: 'component:c-db', all: true }, { element: 'flow:f-1', all: true }]))
    })

  })

})
