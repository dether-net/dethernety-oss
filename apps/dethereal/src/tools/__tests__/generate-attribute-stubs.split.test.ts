import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { flattenStructure } from '@dethernety/dt-core'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { readChecked } from '../../utils/state-store.js'
import { readDataFlows, readDataItems, readStructure } from '../../utils/directory-utils.js'
import { withInterviewLock } from '../../interview/record/index.js'
import type { ToolContext } from '../base-tool.js'

const { mockGetClassById } = vi.hoisted(() => ({ mockGetClassById: vi.fn() }))
vi.mock('@dethernety/dt-core', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>
  return {
    ...actual,
    DtClass: class MockDtClass {
      constructor(_apolloClient: unknown) {}
      getClassById = mockGetClassById
    },
  }
})

const { classifiedElementsOf, generateAttributeStubsTool, stubFiles, stubListBytes, stubLookup, stubTemplates, TEMPLATE_FIELDS_MAX } = await import('../generate-attribute-stubs.tool.js')
type El = Parameters<typeof stubFiles>[1]

const client = {} as never
const context: ToolContext = { debug: false, apolloClient: client }
const base = process.cwd()
const realHome = process.env.HOME
const NOW = '2026-12-01T00:00:00.000Z'

const cls = (id: string, name: string, props: Record<string, unknown>, guide?: unknown) => ({ id, name, type: 'PROCESS', template: { schema: { properties: props } }, ...(guide ? { guide } : {}) })
const API = cls('cls-api', 'API', { auth_type: { type: 'string', default: 'oauth' }, mfa_enabled: { type: 'boolean' } }, { summary: 'ok', security_impact: 'canary-impact-7c1' })
const DB = cls('cls-db', 'DB', { encryption_at_rest: { type: 'boolean' } })
const OLD = cls('cls-old', 'Old', { legacy_flag: { type: 'boolean' } })
const EMPTY = cls('cls-empty', 'Empty', {})
const CLASSES: Record<string, unknown> = { 'cls-api': API, 'cls-db': DB, 'cls-old': OLD, 'cls-empty': EMPTY }

let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-stubs-split-'))
  home = await fs.mkdtemp(path.join(base, '.test-stubs-split-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  mockGetClassById.mockReset()
  mockGetClassById.mockImplementation(async ({ classId }: { classId: string }) => CLASSES[classId] ?? null)
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

/** A model with one element for each case the merge has, a data flow and a data item among them. */
async function model(): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  for (const sub of ['components', 'dataFlows', 'dataItems']) await fs.mkdir(path.join(dir, 'attributes', sub), { recursive: true })
  await fs.mkdir(path.join(dir, '.dethereal', 'template-fields'), { recursive: true })
  const components = [
    { id: 'c-new', name: 'New', classData: { id: 'cls-api', name: 'API' } },
    { id: 'c-kept', name: 'Kept', classData: { id: 'cls-api', name: 'API' } },
    { id: 'c-flat', name: 'Flat', classData: { id: 'cls-db', name: 'DB' } },
    { id: 'c-moved', name: 'Moved', classData: { id: 'cls-db', name: 'DB' } },
    { id: 'c-broken', name: 'Broken', classData: { id: 'cls-db', name: 'DB' } },
    { id: 'c-gone', name: 'Gone', classData: { id: 'cls-missing', name: 'Missing' } },
    { id: 'c-empty', name: 'Empty', classData: { id: 'cls-empty', name: 'Empty' } },
  ]
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T', defaultBoundaryId: 'b-root' } }))
  await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components } }))
  await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [{ id: 'f-1', name: 'Flow', source: { id: 'c-new' }, target: { id: 'c-kept' }, classData: { id: 'cls-db', name: 'DB' } }] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [{ id: 'd-1', name: 'Item', classData: { id: 'cls-api', name: 'API' } }] }))
  const attr = (id: string, body: unknown) => fs.writeFile(path.join(dir, 'attributes', 'components', `${id}.json`), JSON.stringify(body))
  await attr('c-kept', { elementId: 'c-kept', elementType: 'component', elementName: 'Kept', classData: { id: 'cls-api', name: 'API' }, attributes: { mfa_enabled: true } })
  await attr('c-flat', { encryption_at_rest: false, extra: 'x', name: 'Flat' })
  await attr('c-moved', { elementId: 'c-moved', elementType: 'component', elementName: 'Moved', classData: { id: 'cls-old', name: 'Old' }, attributes: { legacy_flag: null, note: 'kept' } })
  await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-broken.json'), '{not json')
  await fs.writeFile(path.join(dir, '.dethereal', 'template-fields', 'c-moved.json'), JSON.stringify({ classId: 'cls-old', className: 'Old', templateFields: ['legacy_flag'], generatedAt: NOW }))
  return dir
}

async function elementsOf(dir: string) {
  const structure = await readStructure(dir)
  const dataFlows = await readDataFlows(dir)
  const dataItems = await readDataItems(dir)
  const { boundaries, components } = flattenStructure(structure)
  return { elements: classifiedElementsOf(boundaries, components, dataFlows, dataItems), lookup: stubLookup(boundaries, components, dataFlows, dataItems) }
}

const SUBDIR: Record<string, string> = { component: 'components', boundary: 'boundaries', dataFlow: 'dataFlows', dataItem: 'dataItems' }
const TYPE: Record<string, string> = { component: 'component', boundary: 'boundary', dataFlow: 'dataflow', dataItem: 'data' }
const classesOf = (els: El[]) => els.map((e) => ({ classId: e.classData.id, classType: TYPE[e.elementType]! }))
const readOf = (dir: string) => async (rel: string, max: number) => readChecked(path.join(dir, rel), rel, max)

/** A file's JSON with its times taken out. */
const timeless = (text: string) => {
  const o = JSON.parse(text)
  delete o.modifiedAt
  delete o.generatedAt
  return o
}

describe('the split stubs', () => {
  it('write what the tool writes, with the same failures, counts and warnings', async () => {
    const [a, b] = [await model(), await model()]
    const tool = (await generateAttributeStubsTool.run({ directory_path: a }, context)) as any
    expect(tool.success).toBe(true)

    const { elements, lookup } = await elementsOf(b)
    const fetched = await stubTemplates(client, b, classesOf(elements))
    const warnings = [...fetched.warnings]
    const failed: Array<{ element_id: string; reason: string }> = []
    const counts = { generated: 0, skipped: 0, reclassified: 0 }
    const written: string[] = []
    for (const el of elements) {
      const reason = fetched.failed.get(el.classData.id)
      if (reason) {
        failed.push({ element_id: el.id, reason })
        continue
      }
      const attrRel = `attributes/${SUBDIR[el.elementType]}/${el.id}.json`
      const listRel = `.dethereal/template-fields/${el.id}.json`
      const r = stubFiles(fetched.templates.get(el.classData.id)!, el, await readOf(b)(attrRel, 1 << 20), await readOf(b)(listRel, 4 << 20), { now: NOW, touchUnchanged: true, lookup })
      warnings.push(...r.warnings)
      if (r.outcome === 'failed') {
        failed.push({ element_id: el.id, reason: r.reason! })
        continue
      }
      counts[r.outcome === 'generated' ? 'generated' : r.outcome === 'reclassified' ? 'reclassified' : 'skipped']++
      for (const [rel, content] of [[attrRel, r.attribute], [listRel, r.templateFields]] as const) {
        if (content === null) continue
        written.push(rel)
        expect(timeless(content), rel).toEqual(timeless(readFileSync(path.join(a, rel), 'utf8')))
      }
    }
    expect(counts).toEqual({ generated: tool.data.generated, skipped: tool.data.skipped, reclassified: tool.data.reclassified })
    // The tool lists class failures first, as it always has; the entries are the same.
    const byId = (xs: Array<{ element_id: string }>) => [...xs].sort((x, y) => (x.element_id < y.element_id ? -1 : 1))
    expect(byId(failed)).toEqual(byId(tool.data.failed))
    expect(fetched.templates.size).toBe(tool.data.cached_classes)
    expect(warnings).toEqual(tool.data.warnings.slice(tool.data.warnings.length - warnings.length))
    expect(written.sort()).toEqual([
      '.dethereal/template-fields/c-flat.json', '.dethereal/template-fields/c-kept.json', '.dethereal/template-fields/c-moved.json', '.dethereal/template-fields/c-new.json',
      '.dethereal/template-fields/d-1.json', '.dethereal/template-fields/f-1.json',
      'attributes/components/c-flat.json', 'attributes/components/c-kept.json', 'attributes/components/c-moved.json', 'attributes/components/c-new.json',
      'attributes/dataFlows/f-1.json', 'attributes/dataItems/d-1.json',
    ])
    expect(failed.map((f) => f.element_id).sort()).toEqual(['c-broken', 'c-gone'])
  })

  it('merges as the tool always has: null seeds, existing values kept, the old class\'s null fields removed', () => {
    const moved = stubFiles(DB as never, { id: 'c-moved', name: 'Moved', elementType: 'component', classData: { id: 'cls-db', name: 'DB' } } as El,
      Buffer.from(JSON.stringify({ elementId: 'c-moved', attributes: { legacy_flag: null, note: 'kept' } })),
      Buffer.from(JSON.stringify({ classId: 'cls-old', className: 'Old', templateFields: ['legacy_flag'] })), { now: NOW })
    expect(moved.outcome).toBe('reclassified')
    expect(JSON.parse(moved.attribute!).attributes).toEqual({ note: 'kept', encryption_at_rest: null })
  })

  it('leaves a file alone whose attributes are not an object, and reads a malformed list as absent', () => {
    const el = { id: 'c-1', name: 'One', elementType: 'component', classData: { id: 'cls-db', name: 'DB' } } as El
    for (const body of [{ attributes: 'x' }, { attributes: 5 }, [1, 2], 'text']) {
      expect(stubFiles(DB as never, el, Buffer.from(JSON.stringify(body)), null, { now: NOW }).outcome).toBe('failed')
    }
    const r = stubFiles(DB as never, el, null, Buffer.from(JSON.stringify({ classId: 'cls-old', className: 'Old', templateFields: 5 })), { now: NOW })
    expect(r.outcome).toBe('generated')
    expect(r.templateFields).not.toBeNull()
  })

  it('takes no prototype from a file\'s keys', () => {
    const el = { id: 'c-1', name: 'One', elementType: 'component', classData: { id: 'cls-db', name: 'DB' } } as El
    const r = stubFiles(DB as never, el, Buffer.from('{"elementId":"c-1","attributes":{"__proto__":{"polluted":true},"x":1}}'), null, { now: NOW })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(JSON.parse(r.attribute!).attributes).toMatchObject({ x: 1, encryption_at_rest: null })
  })

  it('refuses a path-unsafe element id', () => {
    const r = stubFiles(DB as never, { id: '../x', name: 'X', elementType: 'component', classData: { id: 'cls-db', name: 'DB' } } as El, null, null, { now: NOW })
    expect(r.outcome).toBe('failed')
    expect(r.attribute).toBeNull()
  })

  it('writes nothing for an unchanged element unless asked to touch it, and rewrites one whose metadata moved', async () => {
    const el = { id: 'c-1', name: 'One', elementType: 'component', classData: { id: 'cls-db', name: 'DB' } } as El
    const first = stubFiles(DB as never, el, null, null, { now: NOW })
    const again = (e: El, touchUnchanged: boolean) => stubFiles(DB as never, e, Buffer.from(first.attribute!), Buffer.from(first.templateFields!), { now: NOW, touchUnchanged })
    expect(again(el, false)).toMatchObject({ outcome: 'unchanged', attribute: null, templateFields: null })
    expect(again(el, true).outcome).toBe('skipped')
    const renamed = again({ ...el, name: 'Renamed' } as El, false)
    expect(renamed.outcome).toBe('skipped')
    expect(JSON.parse(renamed.attribute!).elementName).toBe('Renamed')
  })

  it('never replaces a list that is not a regular file, and says so', () => {
    const el = { id: 'c-1', name: 'One', elementType: 'component', classData: { id: 'cls-db', name: 'DB' } } as El
    const r = stubFiles(DB as never, el, null, { refused: 'hardlinked' }, { now: NOW })
    expect(r.templateFields).toBeNull()
    expect(r.attribute).not.toBeNull()
    expect(r.warnings).toContain('.dethereal/template-fields/c-1.json was not updated (hardlinked)')
    for (const odd of [{ refused: '' }, { refused: 5 }, {}] as never[]) expect(stubFiles(DB as never, el, null, odd, { now: NOW }).templateFields).toBeNull()
  })

  it('reads a list for a transaction as refused on any error but absence, and for the tool replaces one too large', async () => {
    const tooLarge = async () => { throw Object.assign(new (await import('../../utils/state-store.js')).StateFileError('too_large', 'x'), {}) }
    expect(await stubListBytes(tooLarge, 'c-1')).toEqual({ refused: 'too_large' })
    expect(await stubListBytes(tooLarge, 'c-1', { replaceTooLarge: true })).toBeNull()
    expect(await stubListBytes(async () => null, 'c-1')).toBeNull()
    await expect(stubListBytes(async () => null, '../x')).rejects.toThrow()
  })

  it('caches what it fetches without the guide\'s security impact, and falls back to the cache only when the platform does not answer', async () => {
    const dir = await model()
    const { elements } = await elementsOf(dir)
    const first = await stubTemplates(client, dir, classesOf(elements))
    expect(first.templates.get('cls-api')).toBeTruthy()
    expect(readFileSync(path.join(dir, '.dethereal/class-cache/cls-api.json'), 'utf8')).not.toContain('canary-impact-7c1')
    expect(first.failed.get('cls-missing')).toBe('Class cls-missing not found via getClassById(component) and no cache available')
    expect(first.classTypes.get('cls-api')).toBe('component')

    // The platform client answers no class alike for an error and for a class it does not have: the cache is used.
    for (const fail of [() => mockGetClassById.mockRejectedValue(new Error('down')), () => mockGetClassById.mockResolvedValue(undefined)]) {
      fail()
      const second = await stubTemplates(client, dir, classesOf(elements))
      expect(second.templates.get('cls-db')!.name).toBe('DB')
      expect(second.warnings.some((w) => w.includes('loaded from cache'))).toBe(true)
    }
    // Only as the type it was cached as.
    expect((await stubTemplates(client, dir, [{ classId: 'cls-db', classType: 'dataflow' }])).failed.has('cls-db')).toBe(true)

    const bad = await stubTemplates(client, dir, [{ classId: '../evil', classType: 'component' }])
    expect(bad.failed.has('../evil')).toBe(true)
    expect(existsSync(path.join(dir, '.dethereal/evil.json'))).toBe(false)
  })

  it('takes a template only with at most 512 well-spelt fields, and a clean class name', async () => {
    const dir = await model()
    const many = Object.fromEntries(Array.from({ length: TEMPLATE_FIELDS_MAX + 1 }, (_, i) => [`f${i}`, {}]))
    const answers: Record<string, unknown> = {
      'cls-many': cls('cls-many', 'Many', many),
      'cls-badkey': cls('cls-badkey', 'Bad', { 'a b': {} }),
      'cls-proto': { id: 'cls-proto', name: 'P', template: { schema: { properties: JSON.parse('{"__proto__":{}}') } } },
      'cls-name': cls('cls-name', `N\u0007${'x'.repeat(400)}`, { ok: {} }),
    }
    mockGetClassById.mockImplementation(async ({ classId }: { classId: string }) => answers[classId] ?? null)
    const got = await stubTemplates(client, dir, Object.keys(answers).map((classId) => ({ classId, classType: 'component' })))
    expect([...got.failed.keys()].sort()).toEqual(['cls-badkey', 'cls-many', 'cls-proto'])
    expect(got.templates.get('cls-name')!.name).toBe(`N${'x'.repeat(255)}`)
  })

  it('stops waiting for the platform at the deadline and takes the cache', async () => {
    const dir = await model()
    await stubTemplates(client, dir, [{ classId: 'cls-db', classType: 'component' }])
    mockGetClassById.mockImplementation(() => new Promise(() => {}))
    const started = Date.now()
    const got = await stubTemplates(client, dir, [{ classId: 'cls-db', classType: 'component' }], { deadline: Date.now() + 100 })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(got.templates.get('cls-db')!.name).toBe('DB')
    expect(got.warnings.some((w) => w.includes('loaded from cache'))).toBe(true)
  })

  it('stages its output in a transaction, folders and all', async () => {
    const dir = path.join(root, 'fresh')
    await fs.mkdir(dir)
    await fs.writeFile(path.join(dir, 'manifest.json'), '{"name":"f"}')
    const el = { id: 'c-1', name: 'One', elementType: 'component', classData: { id: 'cls-api', name: 'API' } } as El
    const fetched = await stubTemplates(client, dir, classesOf([el]))
    await withInterviewLock(dir, null, async (tx) => {
      const attrRel = 'attributes/components/c-1.json'
      const listRel = '.dethereal/template-fields/c-1.json'
      const r = stubFiles(fetched.templates.get('cls-api')!, el, await tx.read(attrRel), await tx.read(listRel), { now: NOW })
      tx.stage(attrRel, r.attribute!, null)
      tx.stage(listRel, r.templateFields!, null)
      await tx.commit({})
    })
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes/components/c-1.json'), 'utf8')).attributes).toEqual({ auth_type: null, mfa_enabled: null })
    expect(JSON.parse(readFileSync(path.join(dir, '.dethereal/template-fields/c-1.json'), 'utf8')).classId).toBe('cls-api')
  })

  it('in the tool: replaces a list too large to read, and leaves a linked one', async () => {
    const dir = await model()
    await fs.writeFile(path.join(dir, '.dethereal/template-fields/c-new.json'), 'x'.repeat(5 * 1024 * 1024))
    const outside = path.join(root, 'outside.json')
    await fs.writeFile(outside, 'theirs')
    await fs.symlink(outside, path.join(dir, '.dethereal/template-fields/c-kept.json'))
    const tool = (await generateAttributeStubsTool.run({ directory_path: dir }, context)) as any
    expect(tool.success).toBe(true)
    expect(JSON.parse(readFileSync(path.join(dir, '.dethereal/template-fields/c-new.json'), 'utf8')).classId).toBe('cls-api')
    expect(readFileSync(outside, 'utf8')).toBe('theirs')
    expect(tool.data.warnings).toContain('.dethereal/template-fields/c-kept.json was not updated (symlink)')
  })
})
