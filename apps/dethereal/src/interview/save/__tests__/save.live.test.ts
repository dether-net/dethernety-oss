/**
 * The interview save against a running platform, the one named for it (live-platform.ts). It WRITES: it imports a
 * model of its own (no folder), saves it five more times, and deletes the model at the end. It never touches another
 * model.
 *
 * Runs only with DETHEREAL_TRIAGE_LIVE=1, DETHERNETY_URL naming the platform, and DETHEREAL_TRIAGE_LIVE_WRITE set to
 * that same URL, in a HOME the person signed in with (the kit's live verb). Once switched on, a platform it cannot use
 * fails the suite.
 *
 * What it shows on the live platform:
 * - a first save imports the model once, writes the platform's ids into the files and takes the import's token out of
 *   the description, and a data item's answers land;
 * - a save after an answer changed pushes it, and the platform's export and the files agree after it;
 * - a value the server wrote and then cleared is removed from the platform by the next save, and the clear ends;
 * - an edit made on the platform while a save runs is named in that save's `edits_seen`;
 * - two plain saves in a row both pass their check and see no edit (the platform's normalisation, the scope included,
 *   reads as no change).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DtClass, DtComponent, DtModel } from '@dethernety/dt-core'
import type { ToolContext } from '../../../tools/base-tool.js'
import { generateAttributeStubsTool } from '../../../tools/generate-attribute-stubs.tool.js'
import { modulesForPush, pushRefusalDetail } from '../../../utils/gates.js'
import { readPushPayload } from '../../../utils/push-payload.js'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { liveContext, livePlatform } from '../../../__tests__/integration/live-platform.js'
import { isBinding, journalBinding, withInterviewLock, emptyRecord } from '../../record/index.js'
import { canonicalJson } from '../../../utils/canonical-json.js'
import { sha256Hex } from '../../../utils/hash.js'
import { realPlatform, type SavePlatform } from '../platform.js'
import { runSave, type SaveDeps, type SaveInput } from '../steps.js'
import { runRead } from '../../read/read.js'

const platform = await livePlatform({ write: true })
const J = (v: unknown) => JSON.stringify(v, null, 2)
/** The stock data class the general module ships (Customer & Personal Data). */

describe.runIf(platform.enabled)('the interview save on the named platform (writes a model of its own)', () => {
  let context: ToolContext
  let deps: SaveDeps
  let real: SavePlatform
  let root = ''
  let dir = ''
  let modelId = ''
  let field = ''
  let dataField = ''
  let dataClass = { id: '', name: '' }
  const json = (rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'))
  const setLocal = (rel: string, change: (doc: any) => void) => {
    const doc = json(rel)
    change(doc)
    fs.writeFileSync(path.join(dir, rel), J(doc))
  }
  /** The first plain-string answer a class's template asks for. */
  const firstStringField = (template: unknown): string => {
    const props = (template as { schema?: { properties?: Record<string, { type?: unknown }> } } | undefined)?.schema?.properties ?? {}
    return Object.entries(props).find(([, p]) => p?.type === 'string')?.[0] ?? ''
  }
  const save = (saveId: string, extra: Partial<SaveInput> = {}) =>
    runSave({ dir, saveId, deletions: 0, ...extra }, deps)

  beforeAll(async () => {
    if (platform.problem) throw new Error(platform.problem)
    context = await liveContext()
    const b = journalBinding(context.identityToken, process.env.DETHERNETY_URL!)
    if (!isBinding(b)) throw new Error(`no session to bind the journal to: ${b.code}`)
    real = realPlatform(context.apolloClient!)
    deps = { platform: real, binding: b, settlement: 'off' }

    // A class for each component type and a data class, as the platform lists them; the first string answer of each.
    const classes = new DtClass(context.apolloClient!)
    const classFor = async (classLabel: 'COMPONENT' | 'DATA', componentType?: 'PROCESS' | 'STORE' | 'EXTERNAL_ENTITY') => {
      const listed = await classes.listClasses({ classLabel, ...(componentType ? { componentType } : {}), limit: 1 })
      const c = listed.items[0]
      if (!c) throw new Error(`the platform lists no ${componentType ?? classLabel} class`)
      return { id: c.classId, name: c.className }
    }
    const cls = await classFor('COMPONENT', 'PROCESS')
    const store = await classFor('COMPONENT', 'STORE')
    const external = await classFor('COMPONENT', 'EXTERNAL_ENTITY')
    dataClass = await classFor('DATA')
    field = firstStringField((await classes.getClassById({ classId: cls.id, classType: 'component' }))?.template)
    dataField = firstStringField((await classes.getDataClass({ dataClassId: dataClass.id }))?.template)
    if (!field || !dataField) throw new Error('no string answer to set on the classes found')

    root = fs.realpathSync(fs.mkdtempSync(path.join(process.env.DMH_SCRATCH_REAL ?? os.tmpdir(), 'dmh-a-save-smoke-')))
    initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
    dir = path.join(root, 'model')
    fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
    const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)
    fs.writeFileSync(path.join(dir, 'manifest.json'), J({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: `dmh-a-save-smoke-${stamp}`, description: 'A model the save smoke test makes and deletes.', defaultBoundaryId: 'b-root' }, modules: [] }))
    fs.writeFileSync(path.join(dir, 'structure.json'), J({ defaultBoundary: { id: 'b-root', name: 'Smoke', positionX: 0, positionY: 0, components: [
      { id: 'c-api', name: 'API', type: 'PROCESS', positionX: 40, positionY: 40, classData: { id: cls.id, name: cls.name }, dataItemIds: ['d-orders'] },
      { id: 'c-db', name: 'Orders DB', type: 'STORE', positionX: 300, positionY: 40, classData: store },
    ], boundaries: [{ id: 'b-out', name: 'Outside parties', positionX: 40, positionY: 300, components: [{ id: 'x-user', name: 'Customer', type: 'EXTERNAL_ENTITY', positionX: 20, positionY: 20, classData: external }], boundaries: [] }] } }))
    fs.writeFileSync(path.join(dir, 'dataflows.json'), J({ dataFlows: [
      { id: 'f-order', name: 'Order', source: { id: 'x-user' }, target: { id: 'c-api' } },
      { id: 'f-save', name: 'Save order', source: { id: 'c-api' }, target: { id: 'c-db' } },
    ] }))
    fs.writeFileSync(path.join(dir, 'data-items.json'), J({ dataItems: [{ id: 'd-orders', name: 'Orders', classData: dataClass }] }))
    fs.writeFileSync(path.join(dir, '.dethereal', 'scope.json'), J({ system_name: 'Smoke' }))
    // The stubs and the class cache, as an interview's class step writes them; then one answer on each.
    const stubs = await generateAttributeStubsTool.run({ directory_path: dir }, context)
    if (!stubs.success) throw new Error(`stubs: ${stubs.error}`)
    setLocal('attributes/components/c-api.json', (d) => { d.attributes = { ...d.attributes, [field]: 'smoke one' } })
    setLocal('attributes/dataItems/d-orders.json', (d) => { d.attributes = { ...d.attributes, [dataField]: 'smoke data' } })
    // The push gate as the save runs it, before anything is written: a model it refuses stops the suite here.
    const payload = await readPushPayload(dir)
    if (payload.error !== undefined) throw new Error(`payload: ${payload.error}`)
    payload.splitModel.manifest.modules = (await modulesForPush(dir, payload.splitModel)).modules
    const gate = await pushRefusalDetail(dir, payload.splitModel, { settlement: 'off' })
    if (gate) throw new Error(`the push gate refuses the smoke model: ${gate.codes.join(', ')}`)
    // The record and the server's keys as an interview's turns leave them: vouched for, every element unpushed.
    await withInterviewLock(dir, deps.binding!, (tx) => tx.commit({
      record: { ...emptyRecord(), unpushed_gen: 1 },
      server: { unpushed: ['c-api', 'c-db', 'x-user', 'b-root', 'b-out', 'f-order', 'f-save', 'd-orders'].map((id) => ({ element: `${id.startsWith('f-') ? 'flow' : id.startsWith('d-') ? 'data_item' : id.startsWith('b-') ? 'boundary' : 'component'}:${id}`, all: true as const })), platform_ids: {}, asked: [] },
    }))
  }, 120_000)

  afterAll(async () => {
    if (modelId) await new DtModel(context.apolloClient!).deleteModel({ modelId }).catch(() => undefined)
    resetProjectRoot()
    if (root) fs.rmSync(root, { recursive: true, force: true })
  })

  it('imports once, with the platform\'s ids in the files and no token left, and the data item\'s answer lands', async () => {
    const r = await save('smoke-1')
    // Kept before the checks: the later tests use the model, and the suite deletes it after.
    modelId = (r as { outcome?: { model_id?: string } }).outcome?.model_id ?? ''
    expect(r, JSON.stringify(r)).toMatchObject({ kind: 'outcome', outcome: { status: 'saved', code: 'saved' } })
    expect(json('manifest.json').model.id).toBe(modelId)
    const ids = JSON.stringify(json('structure.json'))
    for (const local of ['c-api', 'c-db', 'x-user', 'b-out']) expect(ids).not.toContain(`"${local}"`)
    const exported = await real.exportModel(modelId)
    expect(exported?.manifest.model.description ?? '').not.toContain('[dethereal:')
    const item = Object.values(exported!.attributes.dataItems ?? {})[0] as { attributes?: Record<string, unknown> }
    expect(item?.attributes?.[dataField]).toBe('smoke data')
  }, 120_000)

  it('pushes a changed answer; the export and the files agree after it', async () => {
    const apiId = json('structure.json').defaultBoundary.components.find((c: any) => c.name === 'API').id
    setLocal(`attributes/components/${apiId}.json`, (d) => { d.attributes = { ...d.attributes, [field]: 'smoke two' } })
    const r = await save('smoke-2')
    expect(r, JSON.stringify(r)).toMatchObject({ outcome: { status: 'saved', code: 'saved', edits_seen: { count: 0 } } })
    const exported = await real.exportModel(modelId)
    expect((exported!.attributes.components as any)[apiId].attributes[field]).toBe('smoke two')
    expect(json(`attributes/components/${apiId}.json`).attributes[field]).toBe('smoke two')
  }, 120_000)

  it('removes a value the server wrote and then cleared, and the clear ends', async () => {
    const apiId = json('structure.json').defaultBoundary.components.find((c: any) => c.name === 'API').id
    setLocal(`attributes/components/${apiId}.json`, (d) => { d.attributes = { ...d.attributes, [field]: null } })
    // As a turn leaves a clear: null in the file, the written value's hash in the record, the counter moved.
    await withInterviewLock(dir, deps.binding!, (tx) => tx.commit({
      record: { ...(tx.integrity === 'verified' ? tx.record : emptyRecord()), unpushed_gen: (tx.record.unpushed_gen ?? 0) + 1, values: { ...tx.record.values, [apiId]: { [field]: { basis: 'cleared' as const, value: null, source: 'turn', written_by_server: true as const, was_sha256: sha256Hex(canonicalJson('smoke two')) } } } },
      server: { unpushed: [{ element: `component:${apiId}`, class: 'attributes' }], platform_ids: {}, asked: [] },
    }))
    const r = await save('smoke-clear')
    expect(r, JSON.stringify(r)).toMatchObject({ outcome: { status: 'saved', code: 'saved', clears: { sent: 1, not_landed: 0 } } })
    const exported = await real.exportModel(modelId)
    const held = (exported!.attributes.components as any)[apiId]?.attributes ?? {}
    expect(Object.keys(held).filter((k) => k === field || k.startsWith(`${field}.`) || k.startsWith(`${field}[`))).toEqual([])
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.dethereal', 'interview-record.json'), 'utf8')).values[apiId]?.[field]).toBeUndefined()
  }, 120_000)

  it('names an edit made on the platform while the save runs', async () => {
    const structure = json('structure.json')
    const db = structure.defaultBoundary.components.find((c: any) => c.name === 'Orders DB')
    const apiId = structure.defaultBoundary.components.find((c: any) => c.name === 'API').id
    // As a turn writes an answer: into the element's file, made from its class when the platform holds no answer for it
    // (the clear above left it none, so the re-export dropped the file).
    const rel = `attributes/components/${apiId}.json`
    const api = structure.defaultBoundary.components.find((c: any) => c.id === apiId)
    if (!fs.existsSync(path.join(dir, rel))) fs.writeFileSync(path.join(dir, rel), J({ elementId: apiId, elementType: 'component', elementName: api.name, classData: api.classData, attributes: {} }))
    setLocal(rel, (d) => { d.attributes = { ...d.attributes, [field]: 'smoke three' } })
    // A person renames the database in the editor between the push and the save's read of the platform.
    const editing: SavePlatform = {
      ...real,
      update: async (id, split) => {
        const r = await real.update(id, split)
        await new DtComponent(context.apolloClient!).updateComponent({ updatedNode: { id: db.id, position: { x: db.positionX, y: db.positionY }, data: { label: 'Orders DB (renamed)' } }, defaultBoundaryId: structure.defaultBoundary.id })
        return r
      },
    }
    const r = await runSave({ dir, saveId: 'smoke-3', deletions: 0 }, { ...deps, platform: editing })
    expect(r, JSON.stringify(r)).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 1, items: [{ id: db.id, fields: ['properties'] }] } } })
    expect(json('structure.json').defaultBoundary.components.find((c: any) => c.id === db.id).name).toBe('Orders DB (renamed)')
    // The edit is someone else's: the next save is refused until a read takes it in, as the interview does at the part's end.
    const next = await save('smoke-3b')
    expect(next, JSON.stringify(next)).toMatchObject({ outcome: { status: 'refused', code: 'PLATFORM_CHANGED_SINCE_SYNC', refusal: { changed_ids: [db.id] } } })
    const read = await runRead({ directory_path: dir, after_refused_save: true, read_id: 'smoke-read' }, { client: context.apolloClient!, identityToken: context.identityToken, platformUrl: process.env.DETHERNETY_URL!, settlement: 'off' }, { exporter: real })
    expect(read, JSON.stringify(read)).toMatchObject({ ok: true, data: { status: 'read' } })
  }, 180_000)

  it('two plain saves in a row both pass their check and see no edit', async () => {
    for (const id of ['smoke-4', 'smoke-5']) {
        const r = await save(id)
      expect(r, JSON.stringify(r)).toMatchObject({ outcome: { status: 'saved', edits_seen: { count: 0 } } })
    }
  }, 240_000)
})
