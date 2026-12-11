/**
 * A holder can be joined to one data item by more than one link, and the platform then lists the item once per link.
 * The store takes each element's data items once, as it loads the model and as it takes a save's answer, so no view
 * lists, counts or names an item twice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const dumpModelDataMock = vi.fn()
const updateComponentMock = vi.fn()
const updateBoundaryNodeMock = vi.fn()
const updateDataFlowMock = vi.fn()

class DtUtilsStub {
  handleError = vi.fn()
  deepMerge(target: any, updates: any) {
    for (const key in updates) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      if (updates[key] && typeof updates[key] === 'object' && !Array.isArray(updates[key])) {
        target[key] = target[key] || {}
        this.deepMerge(target[key], updates[key])
      } else {
        target[key] = updates[key]
      }
    }
    return target
  }
}

vi.mock('@dethernety/dt-core', () => ({
  DtBoundary: class { updateBoundaryNode = updateBoundaryNodeMock },
  DtClass: class {},
  DtComponent: class { updateComponent = updateComponentMock },
  DtControl: class {},
  DtDataflow: class { updateDataFlow = updateDataFlowMock },
  DtDataItem: class {},
  DtExposure: class {},
  DtMitreAttack: class {},
  DtModel: class { dumpModelData = dumpModelDataMock },
  DtModule: class {},
  DtUtils: DtUtilsStub,
  executeSupersedeFlow: vi.fn(),
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

let useFlowStore: typeof import('../flowStore').useFlowStore

beforeEach(async () => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  useFlowStore = (await import('../flowStore')).useFlowStore
})

const node = (id: string, type: string, dataItems: string[]) => ({
  id, type, position: { x: 0, y: 0 }, parentNode: '', data: { label: id, controls: [], dataItems },
})
const edge = (dataItems: string[]) => ({ id: 'f1', source: 'c1', target: 'c2', label: 'F', data: { controls: [], dataItems } })

describe('each element lists a data item once', () => {
  it('takes each item once as the model loads, for components, boundaries and data flows', async () => {
    dumpModelDataMock.mockResolvedValue({
      currentModel: { id: 'm1', name: 'M' },
      components: [node('c1', 'STORE', ['d1', 'd1', 'd2'])],
      boundaries: [node('b1', 'BOUNDARY', ['d2', 'd2'])],
      dataFlows: [edge(['d1', 'd1'])],
      dataItems: [],
      modules: [],
      defaultBoundary: { id: 'root', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'root' } },
    })
    const store = useFlowStore()

    await store.fetchData({ model: 'm1' })

    expect((store.nodes.find(n => n.id === 'c1') as any).data.dataItems).toEqual(['d1', 'd2'])
    expect((store.nodes.find(n => n.id === 'b1') as any).data.dataItems).toEqual(['d2'])
    expect((store.edges[0] as any).data.dataItems).toEqual(['d1'])
  })

  it('takes each item once as the model loads, for the root boundary', async () => {
    dumpModelDataMock.mockResolvedValue({
      currentModel: { id: 'm1', name: 'M' },
      components: [],
      boundaries: [],
      dataFlows: [],
      dataItems: [],
      modules: [],
      defaultBoundary: { ...node('root', 'BOUNDARY', ['d1', 'd1', 'd2']), parentNode: undefined },
    })
    const store = useFlowStore()

    await store.fetchData({ model: 'm1' })

    expect(store.defaultBoundaryId).toBe('root')
    expect((store.defaultBoundary as any).data.dataItems).toEqual(['d1', 'd2'])
  })

  it('takes each item once from a save\'s answer, for a component', async () => {
    const store = useFlowStore()
    store.$patch({ nodes: [node('c1', 'STORE', ['d1'])] as any, defaultBoundaryId: 'root' })
    updateComponentMock.mockResolvedValue({
      id: 'c1', name: 'c1', type: 'STORE', description: '', positionX: 0, positionY: 0,
      parentBoundary: [{ id: 'root' }], controls: [], dataItems: [{ id: 'd1' }, { id: 'd1' }],
    })

    await store.updateNode({ nodeId: 'c1', updates: { data: { description: 'x' } } })

    expect((store.nodes[0] as any).data.dataItems).toEqual(['d1'])
  })

  it('takes each item once from a save\'s answer, for a boundary', async () => {
    const store = useFlowStore()
    store.$patch({ nodes: [node('b1', 'BOUNDARY', ['d1'])] as any, defaultBoundaryId: 'root' })
    updateBoundaryNodeMock.mockResolvedValue({
      id: 'b1', name: 'b1', description: '', positionX: 0, positionY: 0, dimensionsWidth: 10, dimensionsHeight: 10,
      parentBoundary: [{ id: 'root' }], controls: [], dataItems: [{ id: 'd1' }, { id: 'd1' }],
    })

    await store.updateNode({ nodeId: 'b1', updates: { data: { description: 'x' } } })

    expect((store.nodes[0] as any).data.dataItems).toEqual(['d1'])
  })

  it('takes each item once from a save\'s answer, for a data flow', async () => {
    const store = useFlowStore()
    store.$patch({ edges: [edge(['d1'])] as any, defaultBoundaryId: 'root' })
    updateDataFlowMock.mockResolvedValue({
      id: 'f1', name: 'F', description: 'x', source: { id: 'c1' }, target: { id: 'c2' },
      sourceHandle: null, targetHandle: null, controls: [], dataItems: [{ id: 'd1' }, { id: 'd1' }],
    })

    await store.updateDataFlow({ edgeId: 'f1', updates: { data: { description: 'x' } } })

    expect((store.edges[0] as any).data.dataItems).toEqual(['d1'])
  })
})
