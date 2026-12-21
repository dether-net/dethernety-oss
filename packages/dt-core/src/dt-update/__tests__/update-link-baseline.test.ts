/**
 * A push writes links as the change from what the platform held when the run started.
 *
 * `connect` compiles to a bare relationship CREATE, so the only way a push can leave an unchanged link alone is
 * to send nothing for it. A replace (disconnect every edge, connect the list) re-creates every edge on every
 * push: whatever the edge carried is lost, and it is a new edge each time. These cases pull a model the way a
 * client does (`DtExportSplit`), push the pull back (`DtUpdateSplit`), and read what reached the wire.
 *
 * The recorded inputs for two holders are kept in `fixtures/link-baseline-variables.json`. The platform's
 * end-to-end suite runs that same fixture against a graph, so a change to what is sent here is a change there.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { DtExportSplit } from '../../dt-export/dt-export-split.js'
import { DtUpdateSplit } from '../dt-update-split.js'
import { DtUpdate } from '../dt-update.js'
import { GET_CONTROLS } from '../../dt-control/dt-control-gql.js'

const FIXTURE = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'link-baseline-variables.json'), 'utf8'),
)

const CATALOG = [
  { id: 'w1', name: 'WAF' },
  { id: 'l1', name: 'Logging' },
  { id: 'm1', name: 'MFA' },
]

const ref = (id: string) => ({ id })
const ctrl = (id: string) => CATALOG.find(c => c.id === id)!

/**
 * The platform model, in the shape `DUMP_MODEL_DATA` returns.
 *
 * Root SB0 holds c1 and boundary b1; b1 holds c2; f1 runs c1 → c2. Data items d1 and d2. Links: c1 → d1,
 * b1 → d1, f1 → d2, SB0 → d2. Controls: w1 on c1 and on d1, m1 on the model.
 */
const platformModel = () => {
  const c1 = { id: 'c1', name: 'API', type: 'PROCESS', positionX: 1, positionY: 2, parentBoundary: ref('SB0'), controls: [ctrl('w1')], dataItems: [ref('d1')] }
  const c2 = { id: 'c2', name: 'DB', type: 'STORE', positionX: 3, positionY: 4, parentBoundary: ref('b1'), controls: [], dataItems: [] }
  const b1 = { id: 'b1', name: 'DMZ', positionX: 0, positionY: 0, dimensionsWidth: 10, dimensionsHeight: 10, parentBoundary: ref('SB0'), controls: [], dataItems: [ref('d1')] }
  const f1 = { id: 'f1', name: 'query', source: ref('c1'), target: ref('c2'), sourceHandle: 'r', targetHandle: 'l', controls: [], dataItems: [ref('d2')] }
  return {
    id: 'M1',
    name: 'Shop',
    description: 'd',
    modules: [],
    controls: [ctrl('m1')],
    defaultBoundary: {
      id: 'SB0',
      name: 'root',
      controls: [],
      dataItems: [ref('d2')],
      allDescendantComponents: [c1, c2],
      allDescendantBoundaries: [b1],
      allDescendantDataFlows: [f1],
    },
    dataItems: [
      { id: 'd1', name: 'Cards', controls: [ctrl('w1')] },
      { id: 'd2', name: 'Sessions', controls: [] },
    ],
  }
}

/** Where each mutation's result sits, by its root field; the id is the one the variables name. */
const RESPONDERS: Record<string, (v: any, n: () => number) => Record<string, unknown>> = {
  updateComponents: v => ({ components: [{ id: v.componentId, controls: [], dataItems: [] }] }),
  updateSecurityBoundaries: v => ({ securityBoundaries: [{ id: v.boundaryId, controls: [], dataItems: [] }] }),
  updateDataFlows: v => ({ dataFlows: [{ id: v.dataFlowId, controls: [], dataItems: [] }] }),
  updateData: v => ({ data: [{ id: v.dataId, controls: [] }] }),
  createData: (v, n) => ({ data: [{ id: `SD${n()}`, name: v.input[0].name, controls: [] }] }),
  updateModels: v => ({ models: [{ id: v.id, controls: [] }] }),
}

interface Recorded { field: string; variables: any }

/** An Apollo client that serves the control catalogue and answers and records every mutation. */
function recordingClient(catalogueError?: Error) {
  const mutations: Recorded[] = []
  const unknown: string[] = []
  let created = 0
  const client = {
    query: vi.fn(async ({ query, variables }: any) => {
      if (query !== GET_CONTROLS) throw new Error('unexpected query')
      if (variables?.query === null) {
        if (catalogueError) throw catalogueError
        return { data: { controls: CATALOG } }
      }
      return { data: { controls: [] } }
    }),
    mutate: vi.fn(async ({ mutation, variables }: any) => {
      const field = mutation.definitions[0].selectionSet.selections[0].name.value as string
      // The reconcile after the push writes no element: answered, and kept out of the element writes recorded here.
      if (field === 'reconcileHeldFindings') {
        return { data: { [field]: { pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 } } }
      }
      const respond = RESPONDERS[field]
      if (!respond) {
        unknown.push(field)
        throw new Error(`the test client does not know ${field}`)
      }
      mutations.push({ field, variables })
      return { data: { [field]: respond(variables, () => ++created) } }
    }),
  }
  return { client, mutations, unknown }
}

/** Pull the platform model as split files, the way a client does. */
async function pull(model = platformModel()) {
  const exporter = new DtExportSplit({} as any) as any
  const dtExport = exporter.dtExport
  dtExport.dtModel.getModelData = vi.fn(async () => model)
  dtExport.dtClass.getComponentClass = vi.fn(async () => null)
  dtExport.dtClass.getBoundaryClass = vi.fn(async () => null)
  dtExport.dtClass.getDataFlowClass = vi.fn(async () => null)
  dtExport.dtComponent.getComponentRepresentedModel = vi.fn(async () => null)
  dtExport.dtBoundary.getBoundaryRepresentedModel = vi.fn(async () => null)
  return exporter.exportModelToSplit('M1')
}

/** Push a split model back, as `update_model` does, against the same platform model. */
async function push(split: any, options: { strict?: boolean; catalogueError?: Error } = {}) {
  const { client, mutations, unknown } = recordingClient(options.catalogueError)
  const updater = new DtUpdateSplit(client as any) as any
  updater.dtUpdate.dtModel.getModelData = vi.fn(async () => platformModel())
  const result = await updater.updateFromSplitModel('M1', split, {
    deleteOrphaned: true,
    controlResolution: options.strict === false ? 'lenient' : 'strict',
  })
  return { result, mutations, unknown }
}

const componentInput = (mutations: Recorded[], id: string) =>
  mutations.find(m => m.field === 'updateComponents' && m.variables.componentId === id)?.variables.input
const boundaryInput = (mutations: Recorded[], id: string) =>
  mutations.find(m => m.field === 'updateSecurityBoundaries' && m.variables.boundaryId === id)?.variables.input

/** Every input sent, with the mutation it went through. */
const inputs = (mutations: Recorded[]) => mutations.map(m => ({
  field: m.field,
  input: Array.isArray(m.variables.input) ? m.variables.input[0] : m.variables.input,
}))

const HANDLES_KEYS = ['dataItems', 'component', 'securityBoundary', 'dataFlow', 'elements']

/** A boundary or component of the pulled structure, by id; throws when the pull does not hold it. */
const holder = (split: any, id: string): any => {
  const walk = (boundary: any): any => {
    if (boundary.id === id) return boundary
    for (const c of boundary.components ?? []) if (c.id === id) return c
    for (const b of boundary.boundaries ?? []) {
      const found = walk(b)
      if (found) return found
    }
    return undefined
  }
  const found = walk(split.structure.defaultBoundary)
  if (!found) throw new Error(`the pull holds no ${id}`)
  return found
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

describe('a push of the model it pulled writes no link', () => {
  it('sends no data-item link on any holder, flow or item', async () => {
    const { result, mutations, unknown } = await push(await pull())

    expect(unknown).toEqual([])
    expect(result.errors).toEqual([])
    expect(result.reconcile).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 })
    expect(mutations.length).toBeGreaterThan(0)
    for (const { field, input } of inputs(mutations)) {
      for (const key of HANDLES_KEYS) expect({ field, key, has: key in input }).toEqual({ field, key, has: false })
    }
  })

  it('sends no control operation: not the model\'s, an element\'s or an item\'s', async () => {
    const { result, mutations } = await push(await pull())

    expect(result.errors).toEqual([])
    for (const { field, input } of inputs(mutations)) {
      expect({ field, controls: input.controls }).toEqual({ field, controls: undefined })
    }
  })

  it('sends exactly the inputs the end-to-end fixture holds for c1 and b1', async () => {
    const { mutations } = await push(await pull())

    expect(componentInput(mutations, 'c1')).toEqual(FIXTURE.unchanged.c1)
    expect(boundaryInput(mutations, 'b1')).toEqual(FIXTURE.unchanged.b1)
  })
})

describe('a push writes the links that changed, and only those', () => {
  it('one link added and one removed: that connect on c1, that disconnect on b1, nothing else', async () => {
    const split = await pull()
    holder(split, 'c1').dataItemIds = ['d1', 'd2']
    holder(split, 'b1').dataItemIds = []

    const { result, mutations } = await push(split)

    expect(result.errors).toEqual([])
    expect(componentInput(mutations, 'c1').dataItems).toEqual({ connect: [{ where: { node: { id: { in: ['d2'] } } } }] })
    expect(boundaryInput(mutations, 'b1').dataItems).toEqual({ disconnect: [{ where: { node: { id: { in: ['d1'] } } } }] })
    const carrying = inputs(mutations).filter(({ input }) => 'dataItems' in input)
    expect(carrying).toHaveLength(2)
    expect(componentInput(mutations, 'c1')).toEqual(FIXTURE.changed.c1)
    expect(boundaryInput(mutations, 'b1')).toEqual(FIXTURE.changed.b1)
  })

  it('a dropped control is disconnected, and nothing else is sent for controls', async () => {
    const split = await pull()
    holder(split, 'c1').controls = []

    const { result, mutations } = await push(split)

    expect(result.errors).toEqual([])
    expect(componentInput(mutations, 'c1').controls).toEqual({ disconnect: [{ where: { node: { id: { in: ['w1'] } } } }] })
    expect(inputs(mutations).filter(({ input }) => 'controls' in input)).toHaveLength(1)
  })

  // An element's unresolvable list is left unset, so linkInput omits the key.
  it('an element\'s control list that cannot be resolved is left unset', async () => {
    const { mutations } = await push(await pull(), { strict: false, catalogueError: new Error('catalogue down') })

    expect(componentInput(mutations, 'c1')).not.toHaveProperty('controls')
  })

  // The model falls back to the controls it has; written as a change, that fallback sends nothing.
  it('the model\'s control list that cannot be resolved sends nothing', async () => {
    const { mutations } = await push(await pull(), { strict: false, catalogueError: new Error('catalogue down') })

    const model = mutations.find(m => m.field === 'updateModels')
    expect(model?.variables.input).not.toHaveProperty('controls')
  })

  it('a new data item is created in its model with no holder, and linked only where the file lists it', async () => {
    const split = await pull()
    split.dataItems.push({ id: 'd3', name: 'Tokens' })
    holder(split, 'c1').dataItemIds = ['d1', 'd3']

    const { result, mutations } = await push(split)

    expect(result.errors).toEqual([])
    const create = mutations.find(m => m.field === 'createData')!.variables.input[0]
    expect(create.model).toEqual({ connect: { where: { node: { id: { eq: 'M1' } } } } })
    for (const key of HANDLES_KEYS) expect(create).not.toHaveProperty(key)
    expect(componentInput(mutations, 'c1').dataItems).toEqual({ connect: [{ where: { node: { id: { in: ['SD1'] } } } }] })
    expect(boundaryInput(mutations, 'SB0')).not.toHaveProperty('dataItems')
  })

  it('a holder whose file lists no data items disconnects exactly the links it had', async () => {
    const split = await pull()
    delete holder(split, 'c1').dataItemIds

    const { result, mutations } = await push(split)

    expect(result.errors).toEqual([])
    expect(componentInput(mutations, 'c1').dataItems).toEqual({ disconnect: [{ where: { node: { id: { in: ['d1'] } } } }] })
  })
})

describe('a holder written twice in one run', () => {
  it('connects a listed id once: the second write deltas against the first', async () => {
    const { client, mutations } = recordingClient()
    const dtUpdate = new DtUpdate(client as any) as any
    dtUpdate.dtModel.getModelData = vi.fn(async () => platformModel())
    dtUpdate.currentModelId = 'M1'
    await dtUpdate.fetchExistingModelStructure()

    const component = { id: 'c1', name: 'API', type: 'PROCESS', controls: [{ id: 'w1', name: 'WAF' }], dataItemIds: ['d1', 'd2'] }
    await dtUpdate.updateComponent(component, 'SB0')
    await dtUpdate.updateComponent(component, 'SB0')

    const writes = mutations.filter(m => m.field === 'updateComponents')
    expect(writes).toHaveLength(2)
    expect(writes[0].variables.input.dataItems).toEqual({ connect: [{ where: { node: { id: { in: ['d2'] } } } }] })
    expect(writes[1].variables.input).not.toHaveProperty('dataItems')
  })
})
