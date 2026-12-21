/**
 * A pull and a push of the values the platform holds on holder links, through the real export_model and update_model
 * tools over the real dt-core DtExportSplit / DtUpdateSplit. Only the network is faked: dt-core's reads of the model
 * and of the link values, its link value writes, and an Apollo client that records every mutation.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LEVEL = 'dtx_example_level'
const NOTE = 'dtx_example_note'

const h = vi.hoisted(() => ({
  platform: null as any,
  shown: [] as any[],
  mutations: [] as Array<{ field: string; variables: any }>,
  unknownMutations: [] as string[],
  linkWrites: [] as any[],
  /** The export's read of the link values fails (dt-core then exports without them, and says so). */
  exportReadFails: false,
  /** A platform from before holding details: every link value query fails validation, the probe included. */
  noLinkValues: false,
}))

/** How a platform without the query refuses a document that names it. */
const NO_LINK_VALUES = () => Object.assign(new Error('Cannot query field "linkValues" on type "Query".'), {
  errors: [{ message: 'Cannot query field "linkValues" on type "Query".', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }],
})

vi.mock('@dethernety/dt-core', async (importOriginal) => {
  const actual = (await importOriginal()) as any
  const shownNow = () => structuredClone(h.shown).map((link: any) => ({ recordedAt: {}, conflicts: {}, edgeCount: 1, ...link }))
  const contributions = [{ prefix: 'example', contribution: { properties: { [LEVEL]: {}, [NOTE]: {} } } }]
  class DtExportSplit extends actual.DtExportSplit {
    constructor(client: unknown) {
      super(client)
      const e = (this as any).dtExport
      e.dtModel.getModelData = async () => structuredClone(h.platform)
      e.dtClass.getComponentClass = async () => null
      e.dtClass.getBoundaryClass = async () => null
      e.dtClass.getDataFlowClass = async () => null
      e.dtComponent.getComponentRepresentedModel = async () => null
      e.dtBoundary.getBoundaryRepresentedModel = async () => null
      e.dtLinkValues.getLinkValues = async () => {
        if (h.noLinkValues) throw NO_LINK_VALUES()
        if (h.exportReadFails) throw new Error('link values unavailable')
        return shownNow()
      }
    }
  }
  class DtUpdateSplit extends actual.DtUpdateSplit {
    constructor(client: unknown) {
      super(client)
      const u = (this as any).dtUpdate
      u.dtModel.getModelData = async () => structuredClone(h.platform)
      u.dtLinkValues.getLinkFieldContributions = async () => {
        if (h.noLinkValues) throw NO_LINK_VALUES()
        return contributions
      }
      u.dtLinkValues.getLinkValues = async () => {
        if (h.noLinkValues) throw NO_LINK_VALUES()
        return shownNow()
      }
      // The platform keeps what is written: a value is set, a null clears it.
      u.dtLinkValues.setLinkValues = async (_modelId: string, links: any[]) => {
        h.linkWrites.push(...structuredClone(links))
        for (const link of links) {
          let held = h.shown.find((s) => s.holderId === link.holderId && s.dataItemId === link.dataItemId)
          if (!held) h.shown.push((held = { holderId: link.holderId, dataItemId: link.dataItemId, values: {} }))
          for (const [k, v] of Object.entries(link.values)) {
            if (v === null) delete held.values[k]
            else held.values[k] = v
          }
        }
        return { written: links.length, refused: [], unsent: [] }
      }
    }
  }
  return { ...actual, DtExportSplit, DtUpdateSplit }
})

const { exportModelTool } = await import('../export-model.tool.js')
const { updateModelTool } = await import('../update-model.tool.js')
const { validateModelTool } = await import('../validate-model.tool.js')
const { initProjectRoot, resetProjectRoot } = await import('../../utils/project-root.js')

vi.setConfig({ testTimeout: 60_000 })

const CATALOG = [{ id: 'w1', name: 'WAF' }, { id: 'm1', name: 'MFA' }]
const ref = (id: string) => ({ id })
const ctrl = (id: string) => CATALOG.find((c) => c.id === id)!

/** The platform model as the model dump returns it: c1 → d1, b1 → d1, f1 → d2, SB0 → d2. */
const platformModel = () => {
  const c1 = { id: 'c1', name: 'API', type: 'PROCESS', positionX: 1, positionY: 2, parentBoundary: ref('SB0'), controls: [ctrl('w1')], dataItems: [ref('d1')] }
  const c2 = { id: 'c2', name: 'DB', type: 'STORE', positionX: 3, positionY: 4, parentBoundary: ref('b1'), controls: [], dataItems: [] }
  const b1 = { id: 'b1', name: 'DMZ', positionX: 0, positionY: 0, dimensionsWidth: 10, dimensionsHeight: 10, parentBoundary: ref('SB0'), controls: [], dataItems: [ref('d1')] }
  const f1 = { id: 'f1', name: 'query', source: ref('c1'), target: ref('c2'), sourceHandle: 'r', targetHandle: 'l', controls: [], dataItems: [ref('d2')] }
  return {
    id: 'M1',
    name: 'Shop',
    description: 'd',
    modules: [{ id: 'mod-1', name: 'dethernety', description: 'General' }],
    controls: [ctrl('m1')],
    defaultBoundary: {
      id: 'SB0', name: 'root', controls: [], dataItems: [ref('d2')],
      allDescendantComponents: [c1, c2], allDescendantBoundaries: [b1], allDescendantDataFlows: [f1],
    },
    dataItems: [
      { id: 'd1', name: 'Cards', controls: [ctrl('w1')] },
      { id: 'd2', name: 'Sessions', controls: [] },
    ],
  }
}

/** The values recorded on the platform: on c1 → d1 and on b1 → d1. */
const HELD = [
  { holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'high', [NOTE]: 'AES-256 at rest' } },
  { holderId: 'b1', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
]

/** A holder's data item links as the platform holds them: an update answers with the element as it now is. */
const linksOf = (id: string) => {
  const b = h.platform.defaultBoundary
  const holder = [b, ...b.allDescendantComponents, ...b.allDescendantBoundaries].find((e: any) => e.id === id)
  return structuredClone(holder?.dataItems ?? [])
}

const RESPONDERS: Record<string, (v: any, n: () => number) => Record<string, unknown>> = {
  updateComponents: (v) => ({ components: [{ id: v.componentId, controls: [], dataItems: linksOf(v.componentId) }] }),
  updateSecurityBoundaries: (v) => ({ securityBoundaries: [{ id: v.boundaryId, controls: [], dataItems: linksOf(v.boundaryId) }] }),
  updateDataFlows: (v) => ({ dataFlows: [{ id: v.dataFlowId, controls: [], dataItems: [] }] }),
  updateData: (v) => ({ data: [{ id: v.dataId, controls: [] }] }),
  createData: (v, n) => ({ data: [{ id: `SD${n()}`, name: v.input[0].name, controls: [] }] }),
  updateModels: (v) => ({ models: [{ id: v.id, controls: [] }] }),
}

let created = 0
const client = {
  query: vi.fn(async ({ query, variables }: any) => {
    const name = query.definitions[0]?.name?.value ?? '?'
    if (name === 'GetControls') return { data: { controls: variables?.query === null ? CATALOG : [] } }
    if (name === 'DetherealLinkValuesProbe') {
      if (h.noLinkValues) throw NO_LINK_VALUES()
      throw new Error('modelId must be 1 to 255 characters')
    }
    throw new Error(`the test client does not know query ${name}`)
  }),
  mutate: vi.fn(async ({ mutation, variables }: any) => {
    const field = mutation.definitions[0].selectionSet.selections[0].name.value as string
    // The reconcile after the push writes no element: answered, and kept out of the element writes recorded here.
    if (field === 'reconcileHeldFindings') {
      return { data: { [field]: { pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 } } }
    }
    const respond = RESPONDERS[field]
    if (!respond) {
      h.unknownMutations.push(field)
      throw new Error(`the test client does not know ${field}`)
    }
    h.mutations.push({ field, variables: structuredClone(variables) })
    return { data: { [field]: respond(variables, () => ++created) } }
  }),
}
const context = { apolloClient: client as never, debug: false }

/** The mutation input keys that write a holder's links to data items. */
const LINK_KEYS = ['dataItems', 'component', 'securityBoundary', 'dataFlow', 'elements']
const inputs = () =>
  h.mutations.map((m) => ({ field: m.field, id: m.variables.componentId ?? m.variables.boundaryId ?? m.variables.dataFlowId ?? m.variables.dataId ?? m.variables.id, input: Array.isArray(m.variables.input) ? m.variables.input[0] : m.variables.input }))

/** No mutation writes a data item link. */
function expectNoLinkWrite() {
  expect(h.unknownMutations).toEqual([])
  expect(h.mutations.length).toBeGreaterThan(0)
  for (const { field, id, input } of inputs()) {
    for (const key of LINK_KEYS) expect({ field, id, key, has: key in (input ?? {}) }).toEqual({ field, id, key, has: false })
  }
}

describe('update_model and the values on holder links', () => {
  let tmp: string
  let dir: string

  beforeEach(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-link-values-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    fs.mkdirSync(project, { recursive: true })
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    h.platform = platformModel()
    h.shown = structuredClone(HELD)
    h.mutations = []
    h.unknownMutations = []
    h.linkWrites = []
    h.exportReadFails = false
    h.noLinkValues = false
    created = 0
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    resetProjectRoot()
    vi.restoreAllMocks()
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
  const writeJson = (f: string, v: unknown) => fs.writeFileSync(path.join(dir, f), JSON.stringify(v, null, 2))
  const c1Of = (structure: any) => structure.defaultBoundary.components.find((c: any) => c.id === 'c1')
  /** Edit c1's link values in structure.json. */
  const editC1 = (values: Record<string, unknown>) => {
    const structure = readJson('structure.json')
    c1Of(structure).dataItemLinkValues = values
    writeJson('structure.json', structure)
  }

  async function pull() {
    const r = await exportModelTool.run({ model_id: 'M1', directory_path: dir, if_exists: 'update' }, context as never)
    expect(r.success, r.error).toBe(true)
  }
  async function push() {
    h.mutations = []
    h.linkWrites = []
    return updateModelTool.run({ model_id: 'M1', directory_path: dir, create_backup: false }, context as never)
  }

  it('pulls the values, and a push of the same files writes no link and no value, and reads no platform change', async () => {
    await pull()
    expect(c1Of(readJson('structure.json')).dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'high', [NOTE]: 'AES-256 at rest' } })
    const r = await push()
    expect(r.success, `${r.error} ${JSON.stringify(r.data)}`).toBe(true)
    expectNoLinkWrite()
    expect(h.linkWrites).toEqual([])
  })

  it('refuses a push after a value was changed on the platform since the pull, naming the holder and link_values', async () => {
    await pull()
    h.shown[0].values[LEVEL] = 'medium'
    const r = await push()
    expect(r.success).toBe(false)
    const data = r.data as any
    expect(data.code).toBe('PLATFORM_CHANGED_SINCE_SYNC')
    expect(data.changes).toEqual([expect.objectContaining({ id: 'c1', change: 'modified', fields: ['link_values'] })])
    expect(h.mutations).toEqual([])
    expect(h.linkWrites).toEqual([])
  })

  it('sends exactly the value edited in the files', async () => {
    await pull()
    editC1({ d1: { [LEVEL]: 'low', [NOTE]: 'AES-256 at rest' } })
    const r = await push()
    expect(r.success, `${r.error} ${JSON.stringify(r.data)}`).toBe(true)
    expectNoLinkWrite()
    expect(h.linkWrites).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }])
  })

  it('a value with a line break, stored with a space, reads unchanged on the next push of the same files', async () => {
    await pull()
    const files = { d1: { [LEVEL]: 'high', [NOTE]: 'kept\nfor a day' } }
    editC1(files)
    const first = await push()
    expect(first.success, `${first.error} ${JSON.stringify(first.data)}`).toBe(true)
    expect(h.linkWrites).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [NOTE]: 'kept for a day' } }])
    expect(h.shown[0].values[NOTE]).toBe('kept for a day')
    // The files keep the text as written.
    editC1(files)
    const second = await push()
    expect(second.success, `${second.error} ${JSON.stringify(second.data)}`).toBe(true)
    expect(h.linkWrites).toEqual([])
  })

  it('refuses a push whose check cannot read the link values, rather than send a value over one set since', async () => {
    // b1 held nothing at the pull; then a value is set on the platform, and the file sets another.
    h.shown = [HELD[0]!]
    await pull()
    const structure = readJson('structure.json')
    structure.defaultBoundary.boundaries.find((b: any) => b.id === 'b1').dataItemLinkValues = { d1: { [LEVEL]: 'high' } }
    writeJson('structure.json', structure)
    h.shown = structuredClone(HELD)
    h.exportReadFails = true
    const r = await push()
    expect(r.success).toBe(false)
    expect(r.error).toMatch(/holding details on the platform model could not be read/)
    expect(h.mutations).toEqual([])
    expect(h.linkWrites).toEqual([])
  })

  it('a pull without the link values warns, and records no "no values": the next push lists the holders once', async () => {
    h.exportReadFails = true
    const exported = await exportModelTool.run({ model_id: 'M1', directory_path: dir, if_exists: 'update' }, context as never)
    expect(exported.success, exported.error).toBe(true)
    expect((exported.data as any).warnings).toEqual(expect.arrayContaining([expect.stringMatching(/holding details on the platform model could not be read/)]))
    expect(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).not.toContain('dataItemLinkValues')
    h.exportReadFails = false
    const r = await push()
    expect(r.success).toBe(false)
    const data = r.data as any
    expect(data.code).toBe('PLATFORM_CHANGED_SINCE_SYNC')
    expect(data.changes.map((c: any) => [c.id, c.fields]).sort()).toEqual([['SB0', ['link_values']], ['b1', ['link_values']], ['c1', ['link_values']], ['c2', ['link_values']]])
    expect(h.mutations).toEqual([])
  })

  it('a push whose re-export cannot read the link values warns', async () => {
    await pull()
    editC1({ d1: { [LEVEL]: 'low', [NOTE]: 'AES-256 at rest' } })
    // The check reads them; the read after the push does not.
    let exports = 0
    const { DtExportSplit } = await import('@dethernety/dt-core')
    const original = (DtExportSplit as any).prototype.exportModelToSplit
    const spy = vi.spyOn((DtExportSplit as any).prototype, 'exportModelToSplit').mockImplementation((async function (this: any, id: string) {
      h.exportReadFails = ++exports > 1
      return original.call(this, id)
    }) as never)
    const r = await push()
    spy.mockRestore()
    expect(r.success, `${r.error} ${JSON.stringify(r.data)}`).toBe(true)
    expect(h.linkWrites).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }])
    expect((r.data as any).warnings).toEqual(expect.arrayContaining([expect.stringMatching(/holding details on the platform model could not be read/)]))
  })

  it('a platform from before holding details pulls and pushes as ever: no refusal, no warning, no listing', async () => {
    h.noLinkValues = true
    h.shown = []
    const exported = await exportModelTool.run({ model_id: 'M1', directory_path: dir, if_exists: 'update' }, context as never)
    expect(exported.success, exported.error).toBe(true)
    expect(((exported.data as any).warnings ?? []).join('\n')).not.toMatch(/holding details/)
    expect(fs.readFileSync(path.join(dir, 'structure.json'), 'utf8')).not.toContain('dataItemLinkValues')
    // An unchanged push, then one with an edit: both land, and the second reads no platform change.
    const same = await push()
    expect(same.success, `${same.error} ${JSON.stringify(same.data)}`).toBe(true)
    expect(((same.data as any).warnings ?? []).join('\n')).not.toMatch(/holding details/)
    const structure = readJson('structure.json')
    c1Of(structure).positionX = 99
    writeJson('structure.json', structure)
    const edited = await push()
    expect(edited.success, `${edited.error} ${JSON.stringify(edited.data)}`).toBe(true)
    expect(h.mutations.map((m) => m.field)).toContain('updateComponents')
    expect(h.linkWrites).toEqual([])
  })

  it('a platform that has holding details but did not give them still refuses, even with a later push asked to overwrite', async () => {
    await pull()
    h.exportReadFails = true
    const r = await updateModelTool.run({ model_id: 'M1', directory_path: dir, create_backup: false, overwrite_changed: ['c1', 'c2', 'b1', 'SB0'] } as never, context as never)
    expect(r.success).toBe(false)
    expect(r.error).toMatch(/holding details on the platform model could not be read/)
  })

  it('a push that does not rewrite the files, whose record lacks the holding details, says the files keep theirs', async () => {
    await pull()
    editC1({ d1: { [LEVEL]: 'low', [NOTE]: 'AES-256 at rest' } })
    // The check reads them; the read for the record after the push does not.
    let exports = 0
    const { DtExportSplit } = await import('@dethernety/dt-core')
    const original = (DtExportSplit as any).prototype.exportModelToSplit
    const spy = vi.spyOn((DtExportSplit as any).prototype, 'exportModelToSplit').mockImplementation((async function (this: any, id: string) {
      h.exportReadFails = ++exports > 1
      return original.call(this, id)
    }) as never)
    h.mutations = []
    h.linkWrites = []
    const r = await updateModelTool.run({ model_id: 'M1', directory_path: dir, create_backup: false, disable_source_file_update: true } as never, context as never)
    spy.mockRestore()
    expect(r.success, `${r.error} ${JSON.stringify(r.data)}`).toBe(true)
    const warnings = ((r.data as any).warnings as string[]).join('\n')
    expect(warnings).toMatch(/could not be read after the push, so the record of what the push left there holds none; your files keep theirs/)
    expect(warnings).not.toMatch(/structure.json now holds none/)
    expect(c1Of(readJson('structure.json')).dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low', [NOTE]: 'AES-256 at rest' } })
  })

  it('the pulled files pass validate_model_json', async () => {
    await pull()
    const v = await validateModelTool.run({ action: 'validate', directory_path: dir } as never, context as never)
    expect(v.success, v.error).toBe(true)
    expect((v.data as any).valid).toBe(true)
    expect(JSON.stringify(v.data)).not.toContain('dataItemLinkValues')
  })
})
