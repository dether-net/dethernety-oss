// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

/**
 * The link values store over the REAL flow store: a change to the holdings brings the findings about held data up to
 * date, and the guides of a holder's class and of a data class are read once each.
 */

import {
  m, CONTRIBUTIONS, LEVEL, node, deferred, serverComponent,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>

const ready = async (links: unknown[]) => {
  m.getLinkValues.mockResolvedValueOnce(links)
  await store.ensure('M1')
  await flushPromises()
  expect(store.status).toBe('ready')
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockResolvedValue([])
  m.setLinkValues.mockResolvedValue({ written: 1, refused: [], unsent: [] })
  m.updateComponent.mockImplementation(async ({ updatedNode }: any) => serverComponent(flow.nodes, updatedNode))
  m.updateBoundaryNode.mockImplementation(async ({ updatedNode }: any) => serverComponent(flow.nodes, updatedNode))
  m.deleteDataItem.mockResolvedValue(true)
  m.reconcileHeldFindings.mockResolvedValue({})
  flow = useFlowStore()
  const withClass = (n: any, classId: string) => ({ ...n, data: { ...n.data, classId } })
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' }] as any,
    nodes: [
      withClass(node('P1', 'PROCESS', 'Payments', ['d1', 'd2']), 'C-proc'),
      withClass(node('S1', 'STORE', 'Ledger', ['d1', 'd2']), 'C-db'),
      node('S9', 'STORE', 'Unclassed', ['d1']),
      withClass(node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']), 'C-ext'),
      withClass(node('B1', 'BOUNDARY', 'Zone', ['d1']), 'C-zone'),
      node('Q1', 'QUEUE', 'Queue', ['d1']),
    ] as any,
  })
  store = useLinkValuesStore()
})

describe('class guides for the fields\' guides', () => {
  const klass = (id: string, name: string) => ({ id, name, guide: [{ option_name: LEVEL, option_description: name }] })

  it('reads a holder\'s class once, by its own kind, and a data class once', async () => {
    m.getComponentClass.mockResolvedValue(klass('C-db', 'Database'))
    m.getBoundaryClass.mockResolvedValue(klass('C-zone', 'Zone class'))
    m.getDataClass.mockResolvedValue(klass('DC', 'Card data'))
    await store.readHolderGuide('S1')
    await store.readHolderGuide('S1')
    await store.readHolderGuide('B1')
    await store.readDataClassGuide('DC')
    await store.readDataClassGuide('DC')
    expect(store.holderGuideOf('S1')?.name).toBe('Database')
    expect(store.holderGuideOf('B1')?.name).toBe('Zone class')
    expect(store.dataClassGuideOf('DC')?.name).toBe('Card data')
    expect(m.getComponentClass).toHaveBeenCalledTimes(1)
    expect(m.getBoundaryClass).toHaveBeenCalledWith({ boundaryId: 'B1' })
    expect(m.getDataClass).toHaveBeenCalledTimes(1)
  })

  it('reads the new class after the holder\'s class changes, and not the old one\'s late answer', async () => {
    const old = deferred<unknown>()
    m.getComponentClass.mockReturnValueOnce(old.promise).mockResolvedValueOnce(klass('C-cache', 'Cache'))
    const first = store.readHolderGuide('S1')
    flow.$patch({ nodes: flow.nodes.map(n => (n.id === 'S1' ? { ...n, data: { ...n.data, classId: 'C-cache' } } : n)) as any })
    await store.readHolderGuide('S1')
    old.resolve(klass('C-db', 'Database'))
    await first
    expect(store.holderGuideOf('S1')?.name).toBe('Cache')
  })

  it('has none for a holder with no class, reading nothing', async () => {
    await store.readHolderGuide('S9')
    expect(store.holderGuideOf('S9')).toBeUndefined()
    expect(m.getComponentClass).not.toHaveBeenCalled()
  })

  it('says that a holder\'s class could not be read, until a later read succeeds', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getComponentClass.mockRejectedValueOnce(new Error('down')).mockResolvedValue(klass('C-db', 'Database'))
    expect(store.holderGuideFailed('S1')).toBe(false)
    await store.readHolderGuide('S1')
    expect(store.holderGuideFailed('S1')).toBe(true)
    expect(store.holderGuideOf('S1')).toBeUndefined()
    await store.readHolderGuide('S1')
    expect(store.holderGuideFailed('S1')).toBe(false)
    expect(store.holderGuideOf('S1')?.name).toBe('Database')
    expect(store.holderGuideFailed('S9')).toBe(false)
  })

  it('reads again after an error, and forgets every guide with the model', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getDataClass.mockRejectedValueOnce(new Error('down')).mockResolvedValue(klass('DC', 'Card data'))
    await store.readDataClassGuide('DC')
    expect(store.dataClassGuideOf('DC')).toBeUndefined()
    await store.readDataClassGuide('DC')
    expect(store.dataClassGuideOf('DC')?.name).toBe('Card data')
    m.dumpModelData.mockResolvedValueOnce(null)
    await flow.fetchData({ model: 'M2' } as any)
    expect(store.dataClassGuideOf('DC')).toBeUndefined()
    await store.readDataClassGuide('DC')
    expect(m.getDataClass).toHaveBeenCalledTimes(3)
  })
})

describe('findings about held data after a type or parent change', () => {
  // Nodes that hold nothing: one at the root, one inside a boundary that holds an item, and a boundary holding nothing.
  beforeEach(() => {
    flow.$patch({
      nodes: [
        ...flow.nodes,
        node('P2', 'PROCESS', 'Worker', []),
        { ...node('P3', 'PROCESS', 'Inner', []), parentId: 'B1' },
        node('B2', 'BOUNDARY', 'Empty zone', []),
      ] as any,
    })
  })

  it('are reconciled once after a holder that holds an item changes type', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'S1', updates: { type: 'PROCESS' } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
  })

  it('are reconciled once after an element moves into a boundary that holds an item', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'P2', updates: { parentId: 'B1' } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  it('are reconciled after an element moves out of a boundary that holds an item', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'P3', updates: { parentId: undefined } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  it('are reconciled after a boundary holding a holder moves out of a boundary inside one that holds an item', async () => {
    // B4 holds nothing itself but contains S4, which holds d1; it sits in B3, inside B1, which holds d1.
    flow.$patch({
      nodes: [
        ...flow.nodes,
        { ...node('B3', 'BOUNDARY', 'Middle', []), parentId: 'B1' },
        { ...node('B4', 'BOUNDARY', 'Inner zone', []), parentId: 'B3' },
        { ...node('S4', 'STORE', 'Inner store', ['d1']), parentId: 'B4' },
      ] as any,
    })
    await ready([])
    expect(await flow.updateNode({ nodeId: 'B4', updates: { parentId: undefined } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  it('are reconciled after any move into or out of a boundary while the model holds an item', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'P2', updates: { parentId: 'B2' } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  it('are not reconciled after a move in a model that holds no item', async () => {
    flow.$patch({
      defaultBoundary: { ...flow.defaultBoundary, data: { ...flow.defaultBoundary?.data, dataItems: [] } } as any,
      nodes: flow.nodes.map(n => ({ ...n, data: { ...n.data, dataItems: [] } })) as any,
    })
    await ready([])
    expect(await flow.updateNode({ nodeId: 'P2', updates: { parentId: 'B2' } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled when nothing holding an item changed type, or nothing moved or changed type', async () => {
    await ready([])
    await flow.updateNode({ nodeId: 'P2', updates: { type: 'STORE' } })
    await flow.updateNode({ nodeId: 'S1', updates: { type: 'STORE', position: { x: 5, y: 5 } } })
    await flow.updateNode({ nodeId: 'P3', updates: { parentId: 'B1', position: { x: 9, y: 9 } } })
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled after a failed save', async () => {
    await ready([])
    m.updateComponent.mockResolvedValueOnce(null)
    expect(await flow.updateNode({ nodeId: 'S1', updates: { type: 'PROCESS' } })).toBe(false)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are reconciled once for a move that also changes what the holder holds', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'S1', updates: { parentId: 'B2', data: { dataItems: ['d1'] } } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })
})

describe('findings about held data after a holdings change', () => {
  it('are reconciled once after an item is ticked on a holder', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d1', 'd2', 'd3'] } } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
  })

  it('wait for a holder being created to be written before they are reconciled', async () => {
    await ready([])
    flow.$patch({ nodes: [...flow.nodes, node('temp-1', 'STORE', 'New store', [])] as any })
    flow.pendingNodes.add('temp-1')
    // Queued for the node once it exists: nothing is on the platform yet.
    expect(await flow.updateNode({ nodeId: 'temp-1', updates: { data: { dataItems: ['d1'] } } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
    // The flow store writes the queued edits, then retires the pending node.
    flow.pendingNodes.delete('temp-1')
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
  })

  it('drop a reconcile waiting for a holder being created when the model is reset', async () => {
    await ready([])
    flow.$patch({ nodes: [...flow.nodes, node('temp-1', 'STORE', 'New store', [])] as any })
    flow.pendingNodes.add('temp-1')
    expect(await flow.updateNode({ nodeId: 'temp-1', updates: { data: { dataItems: ['d1'] } } })).toBe(true)
    flow.resetStore()
    flow.pendingNodes.delete('temp-1')
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are reconciled after an item is unticked', async () => {
    await ready([])
    expect(await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d1'] } } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  it('are not reconciled after an update that leaves the items as they were, or a failed one', async () => {
    await ready([])
    await flow.updateNode({ nodeId: 'S1', updates: { data: { label: 'Books' } } })
    await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d1', 'd2'] } } })
    m.updateComponent.mockRejectedValueOnce(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d1'] } } })
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled for an element that holds no data', async () => {
    await ready([])
    await flow.updateNode({ nodeId: 'Q1', updates: { data: { dataItems: [] } } })
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are reconciled after a data item is created on a holder, not on a flow, which holds nothing', async () => {
    m.createDataItem.mockResolvedValueOnce({ id: 'd9', name: 'New' }).mockResolvedValueOnce({ id: 'd10', name: 'On flow' })
    flow.$patch({ edges: [{ id: 'F1', source: 'P1', target: 'S1', data: { dataItems: [] } }] as any })
    await ready([])
    await flow.createDataItem({ name: 'New', description: '', classId: null, elementId: 'S1' })
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    await flow.createDataItem({ name: 'On flow', description: '', classId: null, elementId: 'F1' })
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  it('are not reconciled after a data item fails to be created on a holder', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.createDataItem.mockRejectedValueOnce(new Error('down'))
    await ready([])
    expect(await flow.createDataItem({ name: 'New', description: '', classId: null, elementId: 'S1' })).toBeNull()
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are reconciled after a data item is deleted, and not after a failed delete', async () => {
    await ready([])
    await flow.deleteDataItem({ dataItemId: 'd2' })
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    m.deleteDataItem.mockResolvedValueOnce(false)
    await flow.deleteDataItem({ dataItemId: 'd1' })
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
  })

  // A holder's own findings go with it, but a holder it hid counts again: a boundary's copy is skipped while a
  // component inside it holds the same item.
  it('are reconciled once after a component that holds data is deleted', async () => {
    m.deleteComponent.mockResolvedValueOnce(true)
    await ready([])
    expect(await flow.deleteComponentNode({ componentId: 'S1' })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
  })

  it('are reconciled once after a boundary that holds data is deleted', async () => {
    m.getDescendants.mockResolvedValueOnce({ components: [], securityBoundaries: [] })
    m.deleteBoundary.mockResolvedValueOnce(true)
    await ready([])
    expect(await flow.deleteBoundaryNode({ boundaryId: 'B1' })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
  })

  it('are not reconciled after a holder delete fails or is refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.deleteComponent.mockResolvedValueOnce(false)
    m.getDescendants.mockResolvedValueOnce({ components: [], securityBoundaries: [] })
    m.deleteBoundary.mockRejectedValueOnce(new Error('down'))
    await ready([])
    expect(await flow.deleteComponentNode({ componentId: 'S1' })).toBe(false)
    await expect(flow.deleteBoundaryNode({ boundaryId: 'B1' })).rejects.toThrow('down')
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled after a holder that holds nothing is deleted', async () => {
    m.deleteComponent.mockResolvedValueOnce(true)
    flow.$patch({ nodes: [...flow.nodes, node('S2', 'STORE', 'Empty', [])] as any })
    await ready([])
    expect(await flow.deleteComponentNode({ componentId: 'S2' })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it.each([
    ['sensitivity', { sensitivity: 'HIGH' }],
    ['the credential flag', { isCredential: true }],
    ['the regulatory flags', { regulatoryFlags: ['PCI'] }],
    ['the class', { classId: 'K2' }],
  ])('are reconciled once after an item save that changes %s', async (_what, edit) => {
    m.updateDataItem.mockResolvedValueOnce({ dataItem: { id: 'd1', name: 'Card' }, residualOk: true })
    await ready([])
    expect(await flow.updateDataItem({ dataItemId: 'd1', ...edit })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
  })

  it('are not reconciled after an item save of what no finding reads, or a failed one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.updateDataItem
      .mockResolvedValueOnce({ dataItem: { id: 'd1', name: 'Cards' }, residualOk: true })
      .mockResolvedValueOnce({ dataItem: null, residualOk: false })
    await ready([])
    expect(await flow.updateDataItem({ dataItemId: 'd1', name: 'Cards', description: 'x', origin: 'USER' })).toBe(true)
    expect(await flow.updateDataItem({ dataItemId: 'd1', sensitivity: 'HIGH' })).toBe(false)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled after the item\'s secrecy is saved: the platform does that itself', async () => {
    m.setDataProtectionFacts.mockResolvedValueOnce({ success: true })
    await ready([])
    await flow.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y', secretUntil: null })
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled after a holding detail is saved: the platform does that itself', async () => {
    await ready([])
    await store.save([{ holderId: 'S1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }])
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are reconciled at most twice over a run of links: one call running, one queued', async () => {
    await ready([])
    const first = deferred<unknown>()
    m.reconcileHeldFindings.mockReturnValueOnce(first.promise)
    await store.linkHints([
      { holderId: 'S1', itemId: 'd3' },
      { holderId: 'P1', itemId: 'd3' },
      { holderId: 'E1', itemId: 'd2' },
    ])
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(1)
    first.resolve({})
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledTimes(2)
  })

  it('logs a failed reconcile and says nothing else', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.reconcileHeldFindings.mockRejectedValueOnce(new Error('down'))
    await ready([])
    expect(await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d1'] } } })).toBe(true)
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Findings about held data could not be brought up to date', expect.any(Error))
    expect(store.status).toBe('ready')
  })
})
