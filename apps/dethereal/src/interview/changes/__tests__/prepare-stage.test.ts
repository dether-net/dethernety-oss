/**
 * The change set on disk: the folder rules and a new folder's manifest, the dry run before any lookup, the lookups'
 * deadline, the stage under a transaction (a fake that can break mid-commit, and C's real one), a retry after a broken
 * commit ending where a clean run does, `unpushed` from trusted keys only, and the save registry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { readChecked } from '../../../utils/state-store.js'
import { emptyRecord, withInterviewLock, type InterviewRecord } from '../../record/index.js'
import type { Class } from '@dethernety/dt-core'
import type { StubTemplates } from '../../../tools/generate-attribute-stubs.tool.js'
import type { StubFilesFn } from '../apply.js'
import { prepareChanges, type StubTemplatesFn } from '../prepare.js'
import { awaitPushIdle, beginSave, endSave, resetSavesForTest, STALE_MS } from '../push-state.js'
import { stageChanges, type ChangeTx } from '../stage.js'
import { createManifest } from '../first-write.js'

vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const realHome = process.env.HOME
let root = ''
let home = ''

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(base, '.test-changes-')))
  home = await fs.mkdtemp(path.join(base, '.test-changes-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  resetSavesForTest()
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

const J = (v: unknown) => JSON.stringify(v, null, 2)
async function model(name = 'm'): Promise<string> {
  const dir = path.join(root, name)
  await fs.mkdir(path.join(dir, 'attributes', 'components'), { recursive: true })
  await fs.writeFile(path.join(dir, 'manifest.json'), J({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'Shop', defaultBoundaryId: 'b-root' }, modules: [] }))
  await fs.writeFile(path.join(dir, 'structure.json'), J({ defaultBoundary: { id: 'b-root', name: 'Shop', boundaries: [{ id: 'b-app', name: 'App', positionX: 50, positionY: 50, dimensionsWidth: 450, dimensionsHeight: 250, components: [{ id: 'c-api', name: 'API', type: 'PROCESS', positionX: 50, positionY: 50 }, { id: 'c-old', name: 'Old', type: 'PROCESS', positionX: 250, positionY: 50 }], boundaries: [] }], components: [] } }))
  await fs.writeFile(path.join(dir, 'dataflows.json'), J({ dataFlows: [] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), J({ dataItems: [] }))
  await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-api.json'), J({ elementId: 'c-api', attributes: {} }))
  await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-old.json'), J({ elementId: 'c-old', attributes: {} }))
  return dir
}

const cls = (id: string): Class => ({ id, name: `Class ${id}`, template: { schema: { properties: { authentication_type: {} } } } }) as Class
/** C's answer shape: by class id, the first type asked winning. */
const answer = (lookups: Array<{ classId: string; classType: string }>, has: (id: string) => boolean = () => true): StubTemplates => {
  const templates = new Map<string, Class>()
  const classTypes = new Map<string, string>()
  const failed = new Map<string, string>()
  for (const l of lookups) {
    if (classTypes.has(l.classId)) continue
    classTypes.set(l.classId, l.classType)
    if (has(l.classId)) templates.set(l.classId, cls(l.classId))
    else failed.set(l.classId, 'no class')
  }
  return { templates, classTypes, failed, warnings: [] }
}
const stubTemplates = vi.fn<StubTemplatesFn>(async (_c, _d, lookups) => answer(lookups))
const stubFiles: StubFilesFn = (_t, el, cur) => ({
  outcome: 'generated',
  attribute: J({ elementId: el.id, elementType: el.elementType, elementName: el.name, classData: el.classData, attributes: { authentication_type: null, ...(cur ? JSON.parse(cur.toString()).attributes : {}) } }),
  templateFields: J({ fields: ['authentication_type'] }),
  warnings: [],
})
const client = {} as never
const later = () => Date.now() + 45_000

async function prepare(dir: string, changes: unknown[], opts: { client?: unknown; deps?: Partial<{ stubTemplates: StubTemplatesFn; now: () => number }>; deadline?: number } = {}) {
  return prepareChanges({ client: (opts.client === undefined ? client : opts.client) as never, dir, changes, deadline: opts.deadline ?? later() }, { stubTemplates, ...opts.deps })
}

/** A transaction over the disk that commits its staged writes and removals in order, and can break after `failAfter`. */
class FakeTx implements ChangeTx {
  readonly staged: Array<{ rel: string; content?: string; expected: Buffer | null }> = []
  constructor(
    private readonly dir: string,
    readonly record: InterviewRecord = emptyRecord(),
    readonly sidecar: Record<string, unknown> | null = null,
    readonly serverKeysTrusted = false,
  ) {}
  async read(rel: string): Promise<Buffer | null> {
    return fs.readFile(path.join(this.dir, rel)).catch(() => null)
  }
  stage(rel: string, content: string, expected: Buffer | null): void {
    this.staged.push({ rel, content, expected })
  }
  stageRemove(rel: string, expected: Buffer): void {
    this.staged.push({ rel, expected })
  }
  async commit(failAfter = Infinity): Promise<void> {
    let n = 0
    for (const s of this.staged) {
      if (n++ >= failAfter) throw new Error('broken commit')
      const now = await this.read(s.rel)
      if (!(now === null ? s.expected === null : s.expected !== null && now.equals(s.expected))) throw new Error(`${s.rel} changed`)
      const abs = path.join(this.dir, s.rel)
      if (s.content === undefined) await fs.unlink(abs)
      else {
        await fs.mkdir(path.dirname(abs), { recursive: true })
        await fs.writeFile(abs, s.content)
      }
    }
  }
}

async function apply(dir: string, changes: unknown[], failAfter?: number) {
  const p = await prepare(dir, changes)
  if (!p.ok) return p
  const tx = new FakeTx(dir)
  const s = await stageChanges(tx, p.value, { stubFiles })
  if (s.ok) await tx.commit(failAfter)
  return s
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const walk = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name)
      if (e.isDirectory()) await walk(abs)
      else out[path.relative(dir, abs)] = await fs.readFile(abs, 'utf8')
    }
  }
  await walk(dir)
  return out
}

// A removal with every cascade: a flow, a crown-jewel entry and a carried data item.
const CASCADE = [
  { op: 'element.upsert', id: 'c-new', kind: 'component', name: 'New', parent: 'b-app', position: { x: 3, y: 3 } },
  { op: 'element.remove', id: 'c-gone' },
  { op: 'data_item.remove', id: 'd-gone' },
]
async function cascadeModel(name: string): Promise<string> {
  const dir = await model(name)
  const s = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
  s.defaultBoundary.boundaries[0].components.push({ id: 'c-gone', name: 'Gone', type: 'STORE', positionX: 1, positionY: 1, dataItemIds: ['d-gone'] })
  s.defaultBoundary.boundaries[0].components[0].dataItemIds = ['d-gone']
  await fs.writeFile(path.join(dir, 'structure.json'), J(s))
  await fs.writeFile(path.join(dir, 'dataflows.json'), J({ dataFlows: [{ id: 'f-gone', name: 'G', source: { id: 'c-api' }, target: { id: 'c-gone' }, dataItemIds: ['d-gone'] }] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), J({ dataItems: [{ id: 'd-gone', name: 'Gone data' }] }))
  await fs.mkdir(path.join(dir, 'attributes', 'dataFlows'), { recursive: true })
  await fs.mkdir(path.join(dir, 'attributes', 'dataItems'), { recursive: true })
  await fs.mkdir(path.join(dir, '.dethereal', 'template-fields'), { recursive: true })
  await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-gone.json'), J({ elementId: 'c-gone', attributes: {} }))
  await fs.writeFile(path.join(dir, 'attributes', 'dataFlows', 'f-gone.json'), J({ elementId: 'f-gone', attributes: {} }))
  await fs.writeFile(path.join(dir, 'attributes', 'dataItems', 'd-gone.json'), J({ elementId: 'd-gone', attributes: {} }))
  await fs.writeFile(path.join(dir, '.dethereal', 'template-fields', 'f-gone.json'), J({ fields: [] }))
  await fs.writeFile(path.join(dir, '.dethereal', 'scope.json'), J({ crown_jewel_elements: { Orders: ['c-gone', 'c-api'] } }))
  return dir
}

const SET = [
  { op: 'element.upsert', id: 'c-db', kind: 'component', name: 'DB', component_type: 'STORE', parent: 'b-app', position: { x: 5, y: 5 } },
  { op: 'flow.upsert', id: 'f-1', name: 'Query', source: 'c-api', target: 'c-db' },
  { op: 'class.set', element_id: 'c-db', class_id: 'cls-db' },
  { op: 'attributes.set', element_id: 'c-db', field: 'encryption_at_rest', value: 'aes-256' },
  { op: 'element.remove', id: 'c-old' },
  { op: 'scope.set', key: 'depth', value: 'design' },
]

describe('the folder', () => {
  it('refuses a folder whose manifest.json is not a model manifest, and leaves it untouched', async () => {
    const dir = path.join(root, 'webapp')
    await fs.mkdir(dir)
    const foreign = J({ name: 'my-extension', manifest_version: 3 })
    await fs.writeFile(path.join(dir, 'manifest.json'), foreign)
    const r = await prepare(dir, [{ op: 'manifest.set', description: 'x' }])
    expect(r).toMatchObject({ ok: false, code: 'not_model_dir' })
    expect(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).toBe(foreign)
  })

  it('refuses a folder outside the project, the project root, a dot-folder, node_modules and a folder with files in it', async () => {
    const outside = await fs.mkdtemp(path.join(home, 'out-'))
    expect(await prepare(outside, [{ op: 'manifest.set', name: 'M' }])).toMatchObject({ ok: false, code: 'outside_project' })
    expect(await prepare(root, [{ op: 'manifest.set', name: 'M' }])).toMatchObject({ ok: false, code: 'folder_not_allowed' })
    for (const rel of ['.hidden/m', 'node_modules/m']) {
      await fs.mkdir(path.join(root, rel), { recursive: true })
      expect(await prepare(path.join(root, rel), [{ op: 'manifest.set', name: 'M' }]), rel).toMatchObject({ ok: false, code: 'folder_not_allowed' })
    }
    await fs.mkdir(path.join(root, 'busy'))
    await fs.writeFile(path.join(root, 'busy', 'README.md'), 'x')
    expect(await prepare(path.join(root, 'busy'), [{ op: 'manifest.set', name: 'M' }])).toMatchObject({ ok: false, code: 'folder_not_empty' })
  })
})

describe('a new folder', () => {
  it('needs a name before anything is looked up, and leaves no class cache', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
    stubTemplates.mockClear()
    const r = await prepare(dir, [{ op: 'class.set', element_id: 'b-root', class_id: 'cls-x' }])
    expect(r).toMatchObject({ ok: false, code: 'manifest_required' })
    expect(stubTemplates).not.toHaveBeenCalled()
    expect(await fs.readdir(dir)).toEqual(['.dethereal'])
  })

  it('an empty manifest a crash left between its creation and its write refuses the folder, untouched', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    await fs.writeFile(path.join(dir, 'manifest.json'), '')
    expect(await prepare(dir, [{ op: 'manifest.set', name: 'M' }])).toMatchObject({ ok: false, code: 'not_model_dir' })
    expect(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).toBe('')
  })

  it('removes a manifest it created but could not write, so the folder stays usable', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    const open = fs.open.bind(fs)
    const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const fh = await open(...args)
      if (String(args[0]).endsWith('manifest.json')) fh.writeFile = async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }) }
      return fh
    })
    try {
      await expect(createManifest(dir, 'M', '')).rejects.toMatchObject({ code: 'folder_io' })
    } finally {
      spy.mockRestore()
    }
    expect(await fs.readdir(dir)).toEqual([])
    expect(await createManifest(dir, 'M', '')).toBe(true)
  })

  it('refuses, and removes what it created, when the folder is swapped for a link before the write', async () => {
    const dir = path.join(root, 'new')
    const moved = path.join(root, 'moved')
    await fs.mkdir(dir)
    const open = fs.open.bind(fs)
    const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const fh = await open(...args)
      if (String(args[0]).endsWith('manifest.json')) {
        await fs.rename(dir, moved)
        await fs.symlink(moved, dir)
      }
      return fh
    })
    try {
      await expect(createManifest(dir, 'M', '')).rejects.toMatchObject({ code: 'folder_changed' })
    } finally {
      spy.mockRestore()
    }
    expect(await fs.readdir(moved)).toEqual([])
  })

  it('never writes through a link where the manifest goes', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    const target = path.join(root, 'target.json')
    await fs.symlink(target, path.join(dir, 'manifest.json'))
    expect((await prepare(dir, [{ op: 'manifest.set', name: 'M' }])).ok).toBe(false)
    await expect(fs.access(target)).rejects.toThrow()
  })

  it('a class the platform does not have refuses before any manifest, with every failing op', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    const none: StubTemplatesFn = async (_c, _d, lookups) => answer(lookups, () => false)
    const r = await prepare(dir, [{ op: 'manifest.set', name: 'M' }, { op: 'element.upsert', id: 'c-x', kind: 'component', name: 'X', position: { x: 0, y: 0 } }, { op: 'class.set', element_id: 'c-x', class_id: 'cls-a' }, { op: 'class.set', element_id: 'b-dry-run', class_id: 'cls-b' }], { deps: { stubTemplates: none } })
    expect(r).toMatchObject({ ok: false, code: 'class_unresolvable' })
    expect((r as { errors: Array<{ index: number }> }).errors.map((e) => e.index)).toEqual([2, 3])
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('a set the dry run refuses leaves no manifest', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    const r = await prepare(dir, [{ op: 'manifest.set', name: 'M' }, { op: 'element.upsert', id: 'c-x', kind: 'component', name: 'X', parent: 'b-none' }])
    expect(r).toMatchObject({ ok: false, code: 'parent_not_found' })
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('creates the manifest itself, then stages the model boundary and the set', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    const s = await apply(dir, [{ op: 'manifest.set', name: 'New model', description: 'D' }, { op: 'element.upsert', id: 'c-x', kind: 'component', name: 'X', position: { x: 1, y: 1 } }])
    expect(s.ok).toBe(true)
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'))
    expect(manifest).toMatchObject({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'New model', description: 'D' }, modules: [] })
    expect(manifest.model.defaultBoundaryId).toMatch(/^b-[0-9a-f]{16}$/)
    const structure = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
    expect(structure.defaultBoundary).toMatchObject({ id: manifest.model.defaultBoundaryId, name: 'New model', components: [{ id: 'c-x' }] })
    expect((await fs.readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('a first write that finds another\'s manifest made since the folder was checked takes it', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    expect(await createManifest(dir, 'M', '')).toBe(true)
    expect(await createManifest(dir, 'M', '')).toBe(false)
  })

  it('two first sets racing end with one manifest, both staged against it', async () => {
    const dir = path.join(root, 'new')
    await fs.mkdir(dir)
    const ops = [{ op: 'manifest.set', name: 'M' }]
    const [a, b] = await Promise.all([prepare(dir, ops), prepare(dir, ops)])
    expect([a.ok, b.ok], JSON.stringify([a, b])).toEqual([true, true])
    expect([a, b].filter((r) => r.ok && r.value.createdManifest)).toHaveLength(1)
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'))
    expect(manifest.model.name).toBe('M')
    expect((await fs.readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })
})

describe('prepare', () => {
  it('refuses a class.set with no session, and asks the lookups only for the distinct ids', async () => {
    const dir = await model()
    expect(await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }], { client: null })).toMatchObject({ ok: false, code: 'not_signed_in' })
    stubTemplates.mockClear()
    await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }, { op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }])
    expect(stubTemplates.mock.calls[0]![2]).toEqual([{ classId: 'cls-a', classType: 'component' }])
  })

  it('takes a class only when its own id is the one asked for, and cleans the category and module it copies', async () => {
    const dir = await model()
    const odd: StubTemplatesFn = async (_c, _d, lookups) => {
      const a = answer(lookups)
      a.templates.set('cls-a', { id: 'cls-other', name: 'X' } as Class)
      return a
    }
    expect(await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }], { deps: { stubTemplates: odd } })).toMatchObject({ ok: false, code: 'class_unresolvable' })
    const messy: StubTemplatesFn = async (_c, _d, lookups) => {
      const a = answer(lookups)
      a.templates.set('cls-a', { id: 'cls-a', name: `N\u{7}${'n'.repeat(300)}`, category: `C\u{2028}`, module: { id: '../m', name: 'M' } } as unknown as Class)
      return a
    }
    const r = await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }], { deps: { stubTemplates: messy } })
    if (!r.ok) throw new Error(r.code)
    const t = r.value.templates.get('component:cls-a')
    // The name is the stub lookup's, which cleans and caps it (generate-attribute-stubs.split.test.ts).
    expect(t).toMatchObject({ classData: { id: 'cls-a', category: 'C' } })
    expect((t as { classData: { module?: unknown } }).classData.module).toBeUndefined()
  })

  it('an untrusted sidecar\'s removals are not taken as leftovers', async () => {
    const dir = await model()
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-planted.json'), J({ attributes: {} }))
    const p = await prepare(dir, [{ op: 'manifest.set', description: 'x' }])
    if (!p.ok) throw new Error(p.code)
    const tx = new FakeTx(dir, emptyRecord(), { unpushed: [{ element: 'component:c-planted', removed: true }] }, false)
    await stageChanges(tx, p.value, { stubFiles })
    expect(tx.staged.map((s) => s.rel)).not.toContain('attributes/components/c-planted.json')
  })

  it('a class set on elements of two kinds in one set is refused for the second kind', async () => {
    const dir = await model()
    const r = await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }, { op: 'class.set', element_id: 'b-app', class_id: 'cls-a' }])
    expect(r).toMatchObject({ ok: false, code: 'class_unresolvable', errors: [{ index: 1, code: 'class_unresolvable' }] })
  })

  it('stages C\'s real stubs by default, and a second run stages nothing', async () => {
    const dir = await model()
    const ops = [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }]
    const p = await prepare(dir, ops)
    if (!p.ok) throw new Error(p.code)
    const tx = new FakeTx(dir)
    const s = await stageChanges(tx, p.value, { now: () => '2026-12-01T00:00:00.000Z' })
    expect(s.ok).toBe(true)
    await tx.commit()
    const attrs = JSON.parse(await fs.readFile(path.join(dir, 'attributes', 'components', 'c-api.json'), 'utf8'))
    expect(attrs.attributes).toHaveProperty('authentication_type', null)
    const list = JSON.parse(await fs.readFile(path.join(dir, '.dethereal', 'template-fields', 'c-api.json'), 'utf8'))
    expect(list).toMatchObject({ classId: 'cls-a', templateFields: ['authentication_type'] })
    const again = await prepare(dir, ops)
    if (!again.ok) throw new Error(again.code)
    const tx2 = new FakeTx(dir)
    await stageChanges(tx2, again.value, { now: () => '2026-12-02T00:00:00.000Z' })
    expect(tx2.staged).toEqual([])
  })

  it('refuses the set when an element\'s template-field list is a link: never trusted, never replaced', async () => {
    const dir = await model()
    const outside = path.join(dir, '..', 'elsewhere.json')
    await fs.writeFile(outside, J({ classId: 'x', templateFields: ['secret'] }))
    await fs.mkdir(path.join(dir, '.dethereal', 'template-fields'), { recursive: true })
    await fs.symlink(outside, path.join(dir, '.dethereal', 'template-fields', 'c-api.json'))
    const p = await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }])
    if (!p.ok) throw new Error(p.code)
    // Read as the interview transaction reads: through the store, which refuses a link.
    const tx = new (class extends FakeTx {
      override async read(rel: string, maxBytes = 1024 * 1024): Promise<Buffer | null> {
        return readChecked(path.join(dir, rel), rel, maxBytes)
      }
    })(dir)
    expect(await stageChanges(tx, p.value, { now: () => '2026-12-01T00:00:00.000Z' })).toMatchObject({ ok: false, code: 'file_unreadable' })
    expect(tx.staged).toEqual([])
    expect(JSON.parse(await fs.readFile(outside, 'utf8'))).toEqual({ classId: 'x', templateFields: ['secret'] })
  })

  it('a lookup that runs past the budget refuses, to be sent again', async () => {
    const dir = await model()
    let t = 0
    const slow: StubTemplatesFn = async (_c, _d, lookups) => {
      t += 41_000
      return answer(lookups)
    }
    const r = await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }], { deps: { stubTemplates: slow, now: () => t }, deadline: 45_000 })
    expect(r).toMatchObject({ ok: false, code: 'deadline' })
  })
})

describe('the stage', () => {
  it('stages every change against the bytes it read, and a retry after any broken commit ends as a clean run does', async () => {
    const clean = await model('clean')
    expect((await apply(clean, SET)).ok).toBe(true)
    const want = await snapshot(clean)
    const countDir = await model('count')
    const tx = new FakeTx(countDir)
    const p = await prepare(countDir, SET)
    if (!p.ok) throw new Error('prepare')
    const steps = await stageChanges(tx, p.value, { stubFiles })
    if (!steps.ok) throw new Error(`stage ${steps.code}`)
    expect(tx.staged.length).toBeGreaterThan(4)
    for (let k = 0; k < tx.staged.length; k++) {
      const dir = await model(`k${k}`)
      await expect(apply(dir, SET, k)).rejects.toThrow('broken commit')
      const retry = await apply(dir, SET)
      expect(retry, `after ${k}`).toMatchObject({ ok: true })
      expect(await snapshot(dir), `after ${k}`).toEqual(want)
    }
  })

  it('a retry after any break of a cascading removal ends as a clean run does, the record and the leftovers too', async () => {
    const clean = await cascadeModel('cclean')
    const tx = new FakeTx(clean)
    const p = await prepare(clean, CASCADE)
    if (!p.ok) throw new Error(`prepare ${p.code}`)
    const first = await stageChanges(tx, p.value, { stubFiles })
    if (!first.ok) throw new Error(`stage ${first.code}`)
    await tx.commit()
    const want = await snapshot(clean)
    for (let k = 0; k < tx.staged.length; k++) {
      const dir = await cascadeModel(`ck${k}`)
      const p1 = await prepare(dir, CASCADE)
      if (!p1.ok) throw new Error('prepare')
      const broken = new FakeTx(dir)
      const s1 = await stageChanges(broken, p1.value, { stubFiles })
      if (!s1.ok) throw new Error('stage')
      await expect(broken.commit(k)).rejects.toThrow('broken commit')
      // The sidecar was written ahead of the files: it names the removals.
      const sidecar = { unpushed: s1.value.unpushed }
      const p2 = await prepare(dir, CASCADE)
      if (!p2.ok) throw new Error(`retry prepare after ${k}: ${p2.code}`)
      const retry = new FakeTx(dir, emptyRecord(), sidecar, true)
      const s2 = await stageChanges(retry, p2.value, { stubFiles })
      expect(s2, `after ${k}`).toMatchObject({ ok: true })
      await retry.commit()
      expect(await snapshot(dir), `after ${k}`).toEqual(want)
      expect((s2 as { value: { record: { addIds: string[] } } }).value.record.addIds, `after ${k}`).toContain('c-new')
      // The retry reports what it found: a flow the broken commit already took out is in the sidecar, not here.
      expect((s2 as { value: { summary: { removed: string[] } } }).value.summary.removed, `after ${k}`).toEqual(expect.arrayContaining(['c-gone', 'd-gone']))
    }
  })

  it('applied twice, stages nothing the second time', async () => {
    const dir = await model()
    await apply(dir, SET)
    const p = await prepare(dir, SET)
    if (!p.ok) throw new Error('prepare')
    const tx = new FakeTx(dir)
    await stageChanges(tx, p.value, { stubFiles })
    expect(tx.staged).toEqual([])
  })

  it('refuses a set whose element changed kind since it was looked up', async () => {
    const dir = await model()
    const p = await prepare(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-a' }])
    if (!p.ok) throw new Error('prepare')
    const s = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
    s.defaultBoundary.boundaries[0].components = []
    s.defaultBoundary.boundaries[0].boundaries = [{ id: 'c-api', name: 'API', boundaries: [], components: [] }]
    await fs.writeFile(path.join(dir, 'structure.json'), J(s))
    expect(await stageChanges(new FakeTx(dir), p.value, { stubFiles })).toMatchObject({ ok: false, code: 'files_changed' })
  })

  it('unpushed: merged into a trusted list, written out in full from an untrusted one, never "all"', async () => {
    const dir = await model()
    const p = await prepare(dir, [{ op: 'manifest.set', description: 'Changed' }])
    if (!p.ok) throw new Error('prepare')
    const trusted = await stageChanges(new FakeTx(dir, emptyRecord(), { unpushed: [{ element: 'component:c-api', class: 'layout' }] }, true), p.value, { stubFiles })
    expect(trusted).toMatchObject({ ok: true, value: { unpushed: [{ element: 'component:c-api', class: 'layout' }, 'model:'] } })
    const untrusted = await stageChanges(new FakeTx(dir, emptyRecord(), { unpushed: 'all' }, false), p.value, { stubFiles })
    const list = (untrusted as { value: { unpushed: unknown[] } }).value.unpushed
    expect(list).toContain('model:')
    expect(list).toContainEqual({ element: 'component:c-api', all: true })
    expect(list).toContainEqual({ element: 'boundary:b-root', all: true })
    expect(list).not.toContain('all')
    // A trusted list with a malformed entry counts as untrusted.
    const malformed = await stageChanges(new FakeTx(dir, emptyRecord(), { unpushed: [{ element: '../x', class: 'layout' }] }, true), p.value, { stubFiles })
    expect((malformed as { value: { unpushed: unknown[] } }).value.unpushed).toContainEqual({ element: 'component:c-api', all: true })
  })

  it('runs inside C\'s real transaction and commits once', async () => {
    const dir = await model()
    const p = await prepare(dir, [{ op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API v2' }])
    if (!p.ok) throw new Error('prepare')
    await withInterviewLock(dir, null, async (tx) => {
      const view: ChangeTx = {
        get record() { return tx.record },
        get sidecar() { return tx.sidecar },
        get serverKeysTrusted() { return tx.serverKeysTrusted },
        read: (rel, max) => tx.read(rel, max),
        stage: (rel, content, expected) => tx.stage(rel, content, expected),
        stageRemove: () => { throw new Error('no removal in this set') },
      }
      const s = await stageChanges(view, p.value, { stubFiles })
      if (!s.ok) throw new Error(s.code)
      await tx.commit({ server: { unpushed: s.value.unpushed } })
    })
    const structure = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
    expect(structure.defaultBoundary.boundaries[0].components[0].name).toBe('API v2')
    const sidecar = JSON.parse(await fs.readFile(path.join(dir, '.dethereal', 'interview.json'), 'utf8'))
    // No binding, so nothing is vouched for: the list is untrusted and names the element as a whole.
    expect(sidecar.unpushed).toContainEqual({ element: 'component:c-api', all: true })
  })
})

describe('a class of another component type', () => {
  /** The model with a store and an outside party beside the API. */
  async function storeModel(): Promise<string> {
    const dir = await model()
    const s = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
    s.defaultBoundary.boundaries[0].components.push(
      { id: 'c-vault', name: 'Password vault', type: 'STORE', positionX: 50, positionY: 150 },
      { id: 'e-mail', name: 'Mail service', type: 'EXTERNAL_ENTITY', positionX: 250, positionY: 150 },
    )
    await fs.writeFile(path.join(dir, 'structure.json'), J(s))
    return dir
  }
  /** The platform's classes, each with its own component type (none: a class as the cache gives it). */
  const typed = (types: Record<string, string | undefined>): StubTemplatesFn => async (_c, _d, lookups) => {
    const a = answer(lookups)
    for (const [id, t] of a.templates) a.templates.set(id, { ...t, ...(types[id] ? { type: types[id] } : {}) } as Class)
    return a
  }
  const TYPES = { 'cls-proc': 'PROCESS', 'cls-store': 'STORE', 'cls-ext': 'EXTERNAL_ENTITY', 'cls-cached': undefined }
  async function run(dir: string, changes: unknown[]) {
    const p = await prepare(dir, changes, { deps: { stubTemplates: typed(TYPES) } })
    if (!p.ok) return p
    const tx = new FakeTx(dir)
    const s = await stageChanges(tx, p.value, { stubFiles })
    if (s.ok) await tx.commit()
    return s
  }
  const classOf = async (dir: string, id: string) => {
    const s = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
    return s.defaultBoundary.boundaries[0].components.find((c: { id: string }) => c.id === id)
  }
  /** What a turn returns of a detail (turn.ts): key names and the words around them. */
  const RETURNED_DETAIL = /^[A-Za-z0-9_ ,;:'().]{1,600}$/

  it('refuses a store given a process class, writes nothing of the set, and the set applies without it or with a store class', async () => {
    const dir = await storeModel()
    const before = await snapshot(dir)
    // The shape a fuzzy name match gave: a process class ("vault") for a store holding passwords.
    const set = [
      { op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API', description: 'the shop API' },
      { op: 'class.set', element_id: 'c-vault', class_id: 'cls-proc' },
      { op: 'class.set', element_id: 'c-api', class_id: 'cls-proc' },
    ]
    const r = await run(dir, set)
    expect(r).toMatchObject({ ok: false, code: 'class_type_mismatch', errors: [{ index: 1, code: 'class_type_mismatch', elements: ['c-vault'] }] })
    if (r.ok) throw new Error('applied')
    expect(r.errors).toHaveLength(1)
    const detail = r.errors[0]!.detail!
    expect(detail).toBe("its class is a PROCESS class and the element a STORE; set a class of the element's own type; only when the person said it is a PROCESS, send its element.upsert with component_type PROCESS before the class.set")
    expect(detail).toMatch(RETURNED_DETAIL)
    expect(await snapshot(dir)).toEqual(before)

    expect(await run(dir, [set[0], set[2]])).toMatchObject({ ok: true })
    expect((await classOf(dir, 'c-api')).classData).toMatchObject({ id: 'cls-proc' })
    expect((await classOf(dir, 'c-api')).description).toBe('the shop API')
    expect(await run(dir, [{ op: 'class.set', element_id: 'c-vault', class_id: 'cls-store' }])).toMatchObject({ ok: true })
    expect(await classOf(dir, 'c-vault')).toMatchObject({ type: 'STORE', classData: { id: 'cls-store' } })
  })

  it('takes the type the set gives the element before its class.set', async () => {
    const dir = await storeModel()
    const r = await run(dir, [
      { op: 'element.upsert', id: 'c-vault', kind: 'component', name: 'Password vault', component_type: 'PROCESS' },
      { op: 'class.set', element_id: 'c-vault', class_id: 'cls-proc' },
    ])
    expect(r).toMatchObject({ ok: true })
    expect(await classOf(dir, 'c-vault')).toMatchObject({ type: 'PROCESS', classData: { id: 'cls-proc' } })
    // After the class.set, the type change comes too late for it: the element would keep a class set before its type
    // changed (the check before any lookup takes the class as found, so it names the type change).
    const late = await run(dir, [
      { op: 'class.set', element_id: 'c-api', class_id: 'cls-store' },
      { op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API', component_type: 'STORE' },
    ])
    expect(late).toMatchObject({ ok: false, code: 'class_type_mismatch', errors: [{ index: 1, elements: ['c-api'] }] })
  })

  it('refuses a type change on a part that keeps its class, unless the set gives it a class again after', async () => {
    const dir = await storeModel()
    expect(await run(dir, [{ op: 'class.set', element_id: 'c-vault', class_id: 'cls-store' }])).toMatchObject({ ok: true })
    const before = await snapshot(dir)
    // A later turn: the person says the vault is a service after all.
    const retype = { op: 'element.upsert', id: 'c-vault', kind: 'component', name: 'Password vault', component_type: 'PROCESS' }
    const r = await run(dir, [retype])
    expect(r).toMatchObject({ ok: false, code: 'class_type_mismatch', errors: [{ index: 0, elements: ['c-vault'] }] })
    if (r.ok) throw new Error('applied')
    expect(r.errors[0]!.detail).toBe('its type changes from STORE to PROCESS while it keeps its class; send a class.set of a PROCESS class for it after the element.upsert, in the same set, its own class again when that is one')
    expect(r.errors[0]!.detail).toMatch(RETURNED_DETAIL)
    expect(await snapshot(dir)).toEqual(before)
    // Changed and changed back in one set, it keeps the type its class is for.
    const back = { ...retype, component_type: 'STORE' }
    expect(await run(dir, [retype, back])).toMatchObject({ ok: true })
    expect(await classOf(dir, 'c-vault')).toMatchObject({ type: 'STORE', classData: { id: 'cls-store' } })
    // Given a class of its new type in the same set, it applies.
    const again = await storeModel()
    expect(await run(again, [{ op: 'class.set', element_id: 'c-vault', class_id: 'cls-store' }])).toMatchObject({ ok: true })
    expect(await run(again, [retype, { op: 'class.set', element_id: 'c-vault', class_id: 'cls-proc' }])).toMatchObject({ ok: true })
    expect(await classOf(again, 'c-vault')).toMatchObject({ type: 'PROCESS', classData: { id: 'cls-proc' } })
    // A part with no class changes type freely.
    expect(await run(again, [{ op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API', component_type: 'STORE' }])).toMatchObject({ ok: true })
  })

  it('refuses an outside party given a process class, and a part given an outside party\'s class, with no type change offered', async () => {
    const dir = await storeModel()
    const ext = await run(dir, [{ op: 'class.set', element_id: 'e-mail', class_id: 'cls-proc' }])
    expect(ext).toMatchObject({ ok: false, code: 'class_type_mismatch', errors: [{ index: 0, elements: ['e-mail'] }] })
    if (ext.ok) throw new Error('applied')
    expect(ext.errors[0]!.detail).toBe("its class is a PROCESS class and the element an EXTERNAL_ENTITY; set a class of the element's own type")
    const part = await run(dir, [{ op: 'class.set', element_id: 'c-api', class_id: 'cls-ext' }])
    expect(part).toMatchObject({ ok: false, code: 'class_type_mismatch' })
    if (part.ok) throw new Error('applied')
    expect(part.errors[0]!.detail).not.toContain('component_type')
    expect(await run(dir, [{ op: 'class.set', element_id: 'e-mail', class_id: 'cls-ext' }])).toMatchObject({ ok: true })
  })

  it('leaves a class with no component type of its own to the platform', async () => {
    const dir = await storeModel()
    expect(await run(dir, [{ op: 'class.set', element_id: 'c-vault', class_id: 'cls-cached' }])).toMatchObject({ ok: true })
    expect(await classOf(dir, 'c-vault')).toMatchObject({ classData: { id: 'cls-cached' } })
  })
})

describe('the save registry', () => {
  it('a running save holds the set back until it ends; past the deadline it is push_running', async () => {
    const dir = await model()
    const token = await beginSave(dir, 'running')
    expect(await awaitPushIdle(dir, Date.now() + 50)).toBe('push_running')
    await endSave(dir, token)
    expect(await awaitPushIdle(dir, Date.now() + 50)).toBe('idle')
  })


  it('a stale registration no longer blocks', async () => {
    const dir = await model()
    await beginSave(dir, 'running', Date.now() - STALE_MS - 1)
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    expect(await awaitPushIdle(dir, Date.now() + 50)).toBe('idle')
    err.mockRestore()
  })

  it('a save begun after the wait is caught inside the lock', async () => {
    const dir = await model()
    const p = await prepare(dir, [{ op: 'manifest.set', description: 'x' }])
    if (!p.ok) throw new Error('prepare')
    const token = await beginSave(dir, 'running')
    expect(await stageChanges(new FakeTx(dir), p.value, { stubFiles })).toMatchObject({ ok: false, code: 'push_running' })
    await endSave(dir, token)
  })
})
