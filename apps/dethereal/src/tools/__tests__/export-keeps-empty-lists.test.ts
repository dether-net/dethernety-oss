/**
 * A pull over local files keeps what the platform does not hold: each empty list they hold (an older platform editor
 * drops one when it saves the element), and the values of an element that has no class there. The model written takes
 * them back; the values registered as pulled stay exactly the platform's.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const hooks = vi.hoisted(() => ({ exported: null as unknown, pulled: [] as unknown[] }))

vi.mock('@dethernety/dt-core', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    DtExportSplit: class {
      constructor(_client: unknown) {}
      exportModelToSplit = async () => structuredClone(hooks.exported)
    },
  }
})

vi.mock('../../utils/settlement-writers.js', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('../../utils/settlement-writers.js')
  return {
    ...actual,
    registerPulled: async (...args: Parameters<typeof actual.registerPulled>) => {
      hooks.pulled.push(structuredClone(args[1]))
      return actual.registerPulled(...args)
    },
  }
})

const { exportModelTool } = await import('../export-model.tool.js')
const { initProjectRoot, resetProjectRoot } = await import('../../utils/project-root.js')

vi.setConfig({ testTimeout: 30_000 })

const context = { apolloClient: {} as never, debug: false }
const mysql = { id: 'cls-mysql', name: 'MySQL' }
const app = { id: 'cls-app', name: 'Application Service' }

const manifest = {
  schemaVersion: '2.0.0', format: 'split',
  model: { id: 'm-1', name: 'Warehouse', description: 'A warehouse', defaultBoundaryId: 'b-root' },
  files: { structure: 'structure.json', dataFlows: 'dataflows.json', dataItems: 'data-items.json', attributes: 'attributes' },
}
const structure = {
  defaultBoundary: {
    id: 'b-root', name: 'Root', boundaries: [],
    components: [
      { id: 'c-db', name: 'Warehouse database', type: 'STORE', classData: mysql },
      { id: 'c-wms', name: 'WMS', type: 'PROCESS', classData: app },
    ],
  },
}
const attrFile = (id: string, name: string, classData: unknown, attributes: Record<string, unknown>) =>
  JSON.stringify({ elementId: id, elementType: 'component', elementName: name, classData, attributes }, null, 2)

describe('export_model over local files keeps their empty lists', () => {
  let tmp: string
  let dir: string
  const savedHome = process.env.HOME

  beforeEach(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-export-empty-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    const comps = path.join(dir, 'attributes', 'components')
    fs.mkdirSync(comps, { recursive: true })
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
    fs.writeFileSync(path.join(dir, 'structure.json'), JSON.stringify(structure))
    fs.writeFileSync(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [] }))
    fs.writeFileSync(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [] }))
    fs.writeFileSync(path.join(comps, 'c-db.json'), attrFile('c-db', 'Warehouse database', mysql, { audit_logging_enabled: true, monitoring_tools: [] }))
    fs.writeFileSync(path.join(comps, 'c-wms.json'), attrFile('c-wms', 'WMS', app, { monitoring_tools: [], authentication_type: null }))
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    hooks.pulled = []
    // The platform's model: the database's other value only, and no bag at all for the WMS.
    hooks.exported = {
      manifest, structure,
      dataFlows: [], dataItems: [],
      attributes: {
        boundaries: {}, dataFlows: {}, dataItems: {},
        components: { 'c-db': { elementId: 'c-db', elementType: 'component', elementName: 'Warehouse database', classData: mysql, attributes: { audit_logging_enabled: true } } },
      },
    }
  })
  afterEach(() => {
    resetProjectRoot()
    process.env.HOME = savedHome
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const read = (id: string) => JSON.parse(fs.readFileSync(path.join(dir, 'attributes', 'components', `${id}.json`), 'utf8')).attributes

  it('writes each empty list back, beside the platform values and for an element with no platform bag', async () => {
    const r = await exportModelTool.run({ model_id: 'm-1', directory_path: dir, if_exists: 'backup' }, context)
    expect(r.success, r.error).toBe(true)
    expect(read('c-db')).toEqual({ audit_logging_enabled: true, monitoring_tools: [] })
    expect(read('c-wms')).toEqual({ monitoring_tools: [] })
  })

  it('registers as pulled only what the platform returned', async () => {
    const r = await exportModelTool.run({ model_id: 'm-1', directory_path: dir, if_exists: 'update' }, context)
    expect(r.success, r.error).toBe(true)
    expect(hooks.pulled).toHaveLength(1)
    const pulled = hooks.pulled[0] as { attributes: { components: Record<string, { attributes: unknown }> } }
    expect(pulled.attributes.components['c-db']!.attributes).toEqual({ audit_logging_enabled: true })
    expect(pulled.attributes.components['c-wms']).toBeUndefined()
  })

  it('names an attribute file it cannot read, and still keeps the empty lists of the others', async () => {
    fs.writeFileSync(path.join(dir, 'attributes', 'components', 'c-wms.json'), '{ "elementId": "c-wms", "attrib')
    const r = await exportModelTool.run({ model_id: 'm-1', directory_path: dir, if_exists: 'backup' }, context)
    expect(r.success, r.error).toBe(true)
    const warning = r.data!.warnings!.find((w) => w.includes('c-wms.json'))
    expect(warning).toContain('could not be read')
    expect(warning).toContain(`the backup at ${r.data!.backup_path} keeps it`)
    expect(read('c-db')).toEqual({ audit_logging_enabled: true, monitoring_tools: [] })
  })

  it('a local file it cannot read is a warning, never a failed pull', async () => {
    fs.writeFileSync(path.join(dir, 'structure.json'), '{ not json')
    const r = await exportModelTool.run({ model_id: 'm-1', directory_path: dir, if_exists: 'update' }, context)
    expect(r.success, r.error).toBe(true)
    expect(r.data!.warnings!.join(' ')).toContain('empty lists they held, and the values of elements without a class, are not kept')
    expect(read('c-db')).toEqual({ audit_logging_enabled: true })
  })

  it('keeps the values of a flow without a class, names it, and registers none of them as pulled', async () => {
    const flow = { id: 'f-1', name: 'Pull transactions', source: { id: 'c-wms' }, target: { id: 'c-db' } }
    fs.writeFileSync(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [flow] }))
    const flows = path.join(dir, 'attributes', 'dataFlows')
    fs.mkdirSync(flows, { recursive: true })
    fs.writeFileSync(path.join(flows, 'f-1.json'), JSON.stringify({
      elementId: 'f-1', elementType: 'dataFlow', elementName: 'Pull transactions', attributes: { encryption_in_transit: 'TLS', auth_failure_mode: null },
    }))
    hooks.exported = { ...(hooks.exported as object), dataFlows: [flow] }
    const r = await exportModelTool.run({ model_id: 'm-1', directory_path: dir, if_exists: 'backup' }, context)
    expect(r.success, r.error).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(flows, 'f-1.json'), 'utf8')).attributes).toEqual({ encryption_in_transit: 'TLS' })
    expect(r.data!.warnings).toContain(
      '"Pull transactions" has no class, so the platform keeps none of its values (encryption_in_transit); they stay in the model files until it has one.',
    )
    const pulled = hooks.pulled[0] as { attributes: { dataFlows?: Record<string, unknown> } }
    expect(pulled.attributes.dataFlows?.['f-1']).toBeUndefined()
  })
})
