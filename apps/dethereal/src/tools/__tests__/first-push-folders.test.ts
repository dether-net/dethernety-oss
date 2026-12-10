/**
 * The folder of a model's first push, for create_threat_model and import_model alike: local checks first, then the
 * live folder list, a new folder made last before the import (one mutate, never retried), the folder named on every
 * exit after it exists, the post-check, and the folder remembered for the platform only after a push into it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import type { ToolContext } from '../base-tool.js'
import { gateModel, writeGateModel } from '../../utils/__tests__/fixtures/gate-model.js'
import { richExport } from './fixtures/platform-export.js'
import { registerAll } from './helpers/settle.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { getConfig } from '../../config.js'
import { rememberedFolder, rememberFolder } from '../../utils/platform-settings.js'

vi.setConfig({ testTimeout: 30_000 })

const { mockImport, mockCreateFolder, mockExport } = vi.hoisted(() => ({ mockImport: vi.fn(), mockCreateFolder: vi.fn(), mockExport: vi.fn() }))

vi.mock('@dethernety/dt-core', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    DtImportSplit: class { constructor(_c: unknown) {} importSplitModel = mockImport },
    DtExportSplit: class { constructor(_c: unknown) {} exportModelToSplit = mockExport },
    DtFolder: class { constructor(_c: unknown) {} createFolder = mockCreateFolder },
  }
})

const { importModelTool } = await import('../import-model.tool.js')
const { createModelTool } = await import('../create-model.tool.js')
const { updateModelTool } = await import('../update-model.tool.js')

type Raw = { id: string; name: string; parentFolder: Array<{ id: string }> }
const raw = (id: string, name: string, parent?: string): Raw => ({ id, name, parentFolder: parent ? [{ id: parent }] : [] })
const LONG = 'L'.repeat(130)
const FOLDERS: Raw[] = [raw('f-team', 'Team'), raw('f-pay', 'Payments', 'f-team'), raw('f-ops', 'Ops'), raw('f-ops2', 'Ops'), raw('f-web', 'Web\u{202E}shop'), raw('f-long', LONG)]

const imported = (folderId?: string) => ({
  success: true,
  model: { id: 'model-1', name: 'Shop', description: '', folder: folderId ? { id: folderId } : undefined },
  errors: [],
  warnings: [],
  idMapping: new Map(),
})
const refusedBefore = { success: false, errors: [{ step: 'resolve_controls', code: 'control_id_not_found', ref: '@model', index: 0, control: { id: 'gone', name: 'WAF' }, error: 'x' }], warnings: [], idMapping: new Map() }
const failedAfter = { success: false, model: { id: 'model-1' }, errors: [{ step: 'components', error: 'boom' }], warnings: [], idMapping: new Map() }

let tmp: string
let home: string
let savedHome: string | undefined
let query: ReturnType<typeof vi.fn>
let context: ToolContext

const asSplit = (m: ReturnType<typeof gateModel>) => ({ manifest: m.manifest, structure: m.structure, dataFlows: m.dataFlows, dataItems: m.dataItems, attributes: m.attributes })

/** The two first-push tools, each with what a push needs. */
const TOOLS = {
  create_threat_model: async (folder: Record<string, unknown>, model = gateModel()) =>
    createModelTool.run({ model: asSplit(model) as never, include_schema: false, include_example: false, ...folder }, { ...context, settlement: 'off' }),
  import_model: async (folder: Record<string, unknown>, model = gateModel()) => {
    const dir = path.join(tmp, 'model')
    await fs.rm(dir, { recursive: true, force: true })
    await writeGateModel(dir, model)
    await registerAll(dir)
    return importModelTool.run({ directory_path: dir, create_backup: false, ...folder }, context)
  },
} as const

beforeEach(async () => {
  savedHome = process.env.HOME
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-first-push-home-'))
  process.env.HOME = home
  tmp = await fs.mkdtemp(path.join(process.cwd(), '.test-first-push-'))
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: tmp } })
  query = vi.fn(async () => ({ data: { folders: FOLDERS } }))
  context = { debug: false, apolloClient: { query, mutate: vi.fn() } as never }
  mockImport.mockReset().mockImplementation(async (_m: unknown, opts: { folderId?: string }) => imported(opts.folderId))
  mockCreateFolder.mockReset().mockImplementation(async (f: { name: string }) => ({ id: 'f-new', name: f.name }))
  mockExport.mockReset().mockImplementation(async () => richExport())
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = savedHome
  await fs.rm(tmp, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

const origin = () => getConfig().baseUrl
const folderIdSent = () => (mockImport.mock.calls[0]![1] as { folderId?: string }).folderId

for (const [tool, push] of Object.entries(TOOLS)) {
  describe(`${tool}: the first push's folder`, () => {
    it('with no folder input: no folder query, no settings, the top level', async () => {
      const res = await push({})
      expect(res.success).toBe(true)
      expect(query).not.toHaveBeenCalled()
      expect(folderIdSent()).toBeUndefined()
      expect((res.data as Record<string, unknown>).folder).toBeUndefined()
      // The signing key may live in ~/.dethernety; the settings file is never touched.
      await expect(fs.lstat(path.join(home, '.dethernety', 'platform-settings.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    })

    it('empty strings count as absent', async () => {
      const res = await push({ folder_id: '', folder_name: '', new_folder_name: '', parent_folder_id: '' })
      expect(res.success).toBe(true)
      expect(query).not.toHaveBeenCalled()
      expect(folderIdSent()).toBeUndefined()
    })

    it('an existing folder with its name: pushed into it and remembered', async () => {
      const res = await push({ folder_id: 'f-pay', folder_name: 'Payments' })
      expect(res.success).toBe(true)
      expect(folderIdSent()).toBe('f-pay')
      expect((res.data as Record<string, unknown>).folder).toEqual({ id: 'f-pay', name: 'Payments', created: false })
      expect(mockCreateFolder).not.toHaveBeenCalled()
      expect(await rememberedFolder(origin())).toEqual({ id: 'f-pay' })
    })

    it('a long name, as list_folders shows it cut, names its folder', async () => {
      const res = await push({ folder_id: 'f-long', folder_name: `${'L'.repeat(120)}\u{2026}` })
      expect(res.success).toBe(true)
      expect(folderIdSent()).toBe('f-long')
    })

    it('a name that is not the folder\'s is refused before any write', async () => {
      const res = await push({ folder_id: 'f-pay', folder_name: 'Billing' })
      expect(res.success).toBe(false)
      expect(res.data).toMatchObject({ code: 'folder_name_mismatch', folder: { id: 'f-pay', name: 'Payments' } })
      expect(mockImport).not.toHaveBeenCalled()
    })

    it('an unknown or malformed folder id is refused, with no write at all', async () => {
      for (const [input, code] of [[{ folder_id: 'f-gone', folder_name: 'X' }, 'folder_not_found'], [{ folder_id: 'a/b', folder_name: 'X' }, 'folder_id_invalid']] as const) {
        const res = await push(input)
        expect(res.success).toBe(false)
        expect(res.data).toMatchObject({ code })
      }
      expect(mockImport).not.toHaveBeenCalled()
      expect(mockCreateFolder).not.toHaveBeenCalled()
    })

    it('the input conflicts are refused locally, before any platform call', async () => {
      for (const input of [{ folder_id: 'f-pay', folder_name: 'Payments', new_folder_name: 'N' }, { parent_folder_id: 'f-team' }, { folder_id: 'f-pay' }, { folder_name: 'Payments' }]) {
        const res = await push(input)
        expect(res.data).toMatchObject({ code: 'folder_input_conflict' })
      }
      expect(query).not.toHaveBeenCalled()
      expect(mockImport).not.toHaveBeenCalled()
    })

    it('a new name makes one folder, with the sanitised name as a variable, and pushes into it', async () => {
      const res = await push({ new_folder_name: '  New\u{202E}  Team ', parent_folder_id: 'f-team' })
      expect(res.success).toBe(true)
      expect(mockCreateFolder).toHaveBeenCalledTimes(1)
      expect(mockCreateFolder.mock.calls[0]![0]).toEqual({ name: 'New Team', description: '', parentFolder: { id: 'f-team' } })
      expect(folderIdSent()).toBe('f-new')
      expect((res.data as Record<string, unknown>).folder).toEqual({ id: 'f-new', name: 'New Team', created: true })
      expect(await rememberedFolder(origin())).toEqual({ id: 'f-new' })
    })

    it('an exact name is reused, never created twice', async () => {
      const res = await push({ new_folder_name: 'Payments', parent_folder_id: 'f-team' })
      expect(res.success).toBe(true)
      expect(mockCreateFolder).not.toHaveBeenCalled()
      expect((res.data as Record<string, unknown>).folder).toEqual({ id: 'f-pay', name: 'Payments', created: false })
    })

    it('a case variant is not reused: made as named, the variant offered', async () => {
      const res = await push({ new_folder_name: 'payments', parent_folder_id: 'f-team' })
      expect(mockCreateFolder).toHaveBeenCalledTimes(1)
      expect((res.data as Record<string, unknown>).folder_nearest).toEqual([{ id: 'f-pay', name: 'Payments', parent_id: 'f-team', path: 'Team / Payments' }])
    })

    it('a folder whose platform name sanitising changes is never reused', async () => {
      await push({ new_folder_name: 'Webshop' })
      expect(mockCreateFolder).toHaveBeenCalledTimes(1)
    })

    it('several folders of the name: refused as ambiguous', async () => {
      const res = await push({ new_folder_name: 'Ops' })
      expect(res.success).toBe(false)
      expect(res.data).toMatchObject({ code: 'folder_name_ambiguous' })
      expect((res.data as { folders: unknown[] }).folders).toHaveLength(2)
      expect(mockImport).not.toHaveBeenCalled()
    })

    it('an unknown parent, an empty or overlong name: refused, nothing made', async () => {
      expect((await push({ new_folder_name: 'N', parent_folder_id: 'f-gone' })).data).toMatchObject({ code: 'parent_folder_not_found' })
      expect((await push({ new_folder_name: '\u{200B}' })).data).toMatchObject({ code: 'folder_name_invalid' })
      expect((await push({ new_folder_name: 'x'.repeat(121) })).data).toMatchObject({ code: 'folder_name_invalid' })
      expect(mockCreateFolder).not.toHaveBeenCalled()
      expect(mockImport).not.toHaveBeenCalled()
    })

    it('a failed create is not retried, and nothing is pushed', async () => {
      mockCreateFolder.mockRejectedValue(new Error('timeout'))
      const res = await push({ new_folder_name: 'New' })
      expect(res.success).toBe(false)
      expect(res.data).toMatchObject({ code: 'folder_create_failed' })
      expect(mockCreateFolder).toHaveBeenCalledTimes(1)
      expect(mockImport).not.toHaveBeenCalled()
    })

    it('a structurally invalid model makes no folder', async () => {
      const m = gateModel()
      const flows = (Array.isArray(m.dataFlows) ? m.dataFlows : (m.dataFlows as any).dataFlows) as Array<{ source: unknown }>
      flows[0]!.source = { id: 'nowhere' }
      const res = await push({ new_folder_name: 'New' }, m)
      expect(res.success).toBe(false)
      expect(mockCreateFolder).not.toHaveBeenCalled()
    })

    it('after a folder was made, a refusal before the model exists names it and remembers nothing', async () => {
      mockImport.mockResolvedValue(refusedBefore)
      const res = await push({ new_folder_name: 'New' })
      expect(res.success).toBe(false)
      expect(res.data).toMatchObject({ codes: ['control_id_not_found'], folder: { id: 'f-new', name: 'New', created: true } })
      expect(await rememberedFolder(origin())).toEqual({ id: null })
    })

    it('a refused push (Gate 2) makes no folder', async () => {
      const m = gateModel()
      const walk = (b: any) => { for (const c of b.components ?? []) delete c.positionX; (b.boundaries ?? []).forEach(walk) }
      walk(m.structure.defaultBoundary)
      const res = await push({ new_folder_name: 'New' }, m)
      expect(res.success).toBe(false)
      expect(mockCreateFolder).not.toHaveBeenCalled()
      expect(mockImport).not.toHaveBeenCalled()
    })

    it('after a folder was made, a failure after the model exists names it', async () => {
      mockImport.mockResolvedValue(failedAfter)
      const res = await push({ new_folder_name: 'New' })
      expect(res.success).toBe(false)
      expect((res.data as Record<string, unknown>).folder).toEqual({ id: 'f-new', name: 'New', created: true })
      expect(await rememberedFolder(origin())).toEqual({ id: null })
    })

    it('after a folder was made, a thrown error names it', async () => {
      mockImport.mockRejectedValue(new Error('network gone'))
      const res = await push({ new_folder_name: 'New' })
      expect(res.success).toBe(false)
      expect(res.data).toEqual({ folder: { id: 'f-new', name: 'New', created: true } })
      expect(await rememberedFolder(origin())).toEqual({ id: null })
    })

    it('a model the platform did not put in the folder: warned, not remembered', async () => {
      mockImport.mockImplementation(async () => imported(undefined))
      const res = await push({ folder_id: 'f-pay', folder_name: 'Payments' })
      expect(res.success).toBe(true)
      expect((res.data as { warnings: string[] }).warnings.some((w) => w.startsWith('folder_not_applied'))).toBe(true)
      expect(await rememberedFolder(origin())).toEqual({ id: null })
    })

    it('a push to the top level leaves the remembered folder as it was', async () => {
      await rememberFolder(origin(), 'f-pay')
      await push({})
      expect(await rememberedFolder(origin())).toEqual({ id: 'f-pay' })
    })

    it('a settings failure is only a warning', async () => {
      await fs.mkdir(path.join(home, '.dethernety'), { mode: 0o700 })
      await fs.mkdir(path.join(home, '.dethernety', 'platform-settings.json'))
      const res = await push({ folder_id: 'f-pay', folder_name: 'Payments' })
      expect(res.success).toBe(true)
      const warnings = (res.data as { warnings: string[] }).warnings
      expect(warnings.some((w) => w.includes('settings_io'))).toBe(true)
      expect(warnings.join(' ')).not.toContain(home)
    })

    it('a folder list the platform refuses: nothing pushed', async () => {
      query.mockRejectedValue(new Error('down'))
      const res = await push({ folder_id: 'f-pay', folder_name: 'Payments' })
      expect(res.data).toMatchObject({ code: 'folders_unavailable' })
      expect(mockImport).not.toHaveBeenCalled()
    })
  })
}

describe('import_model: the hold before the first write', () => {
  it('a manifest changed after the read: refused, the folder named, nothing remembered', async () => {
    mockImport.mockImplementation(async (_m: unknown, opts: { beforeFirstWrite?: () => Promise<string | undefined> }) => {
      const manifest = path.join(tmp, 'model', 'manifest.json')
      const doc = JSON.parse(await fs.readFile(manifest, 'utf8'))
      doc.model.description = 'edited meanwhile'
      await fs.writeFile(manifest, JSON.stringify(doc, null, 2))
      const held = await opts.beforeFirstWrite?.()
      return { success: false, errors: [{ step: 'before_first_write', error: held }], warnings: [], idMapping: new Map() }
    })
    const res = await TOOLS.import_model({ new_folder_name: 'New' })
    expect(res.success).toBe(false)
    expect(res.data).toEqual({ folder: { id: 'f-new', name: 'New', created: true } })
    expect(await rememberedFolder(origin())).toEqual({ id: null })
  })
})

describe('later pushes take no folder', () => {
  it('update_model has no folder input', () => {
    const keys = Object.keys((updateModelTool.inputSchema as unknown as { shape: Record<string, unknown> }).shape)
    expect(keys.filter((k) => k.includes('folder'))).toEqual([])
  })
})

describe('import_model: a refused push makes no folder', () => {
  it('Gate 2 refuses before the folder step', async () => {
    const dir = path.join(tmp, 'broken')
    const m = gateModel()
    const walk = (b: any) => { for (const c of b.components ?? []) delete c.positionX; (b.boundaries ?? []).forEach(walk) }
    walk(m.structure.defaultBoundary)
    await writeGateModel(dir, m)
    const res = await importModelTool.run({ directory_path: dir, create_backup: false, new_folder_name: 'New' }, context)
    expect(res.success).toBe(false)
    expect(query).not.toHaveBeenCalled()
    expect(mockCreateFolder).not.toHaveBeenCalled()
  })
})
