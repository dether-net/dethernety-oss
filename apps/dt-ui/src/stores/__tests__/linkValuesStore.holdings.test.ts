// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

/**
 * The holdings the link values store reads from the REAL flow store: who holds each item, the flow ends linked to none,
 * and the Link and its Undo, made through the flow store's own node saves. Only `@dethernety/dt-core`'s clients are
 * replaced; the holdings reader and the link-field rules are the real ones, from their own subpaths.
 */

import { m, CONTRIBUTIONS, LEVEL, link, node, deferred, dumpWith, serverComponent } from '@/components/DataFlow/__tests__/linkValuesHarness'

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>

const under = (parentId: string, n: ReturnType<typeof node>) => ({ ...n, parentId })
const edge = (id: string, source: string, target: string, dataItems: string[], label = id) =>
  ({ id, source, target, label, data: { dataItems } })
const hints = () => store.hintRows.map(h => `${h.holderId}>${h.itemId}`)

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue([])
  m.getLinkValues.mockResolvedValue([])
  m.getLinkItemFieldValues.mockResolvedValue({ fields: [], items: [] })
  m.updateComponent.mockImplementation(async ({ updatedNode }: any) => serverComponent(flow.nodes, updatedNode))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card', sensitivity: 'RESTRICTED', isCredential: true, regulatoryFlags: ['GDPR'] },
      { id: 'd2', name: 'Mail', sensitivity: null, isCredential: null, regulatoryFlags: null },
      { id: 'd3', name: 'Logs', sensitivity: 'PUBLIC' },
    ] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1']),
      node('S1', 'STORE', 'Ledger', ['d2']),
      node('E1', 'EXTERNAL_ENTITY', 'Bank', []),
    ] as any,
    edges: [edge('F1', 'P1', 'S1', ['d1'], 'Pay')] as any,
  })
  store = useLinkValuesStore()
})

describe('the holdings, read from the flow store', () => {
  it('follows a link the flow store makes, with no values read', async () => {
    expect(hints()).toEqual(['S1>d1'])
    await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d2', 'd1'] } } })
    expect(hints()).toEqual([])
    expect(store.holdersOfItem('d1').map(h => h.holderId)).toEqual(['S1', 'P1'])
    expect(m.getLinkValues).not.toHaveBeenCalled()
    expect(store.byPair.size).toBe(0)
  })

  it('lists no holder the flow store does not link, though it has values', async () => {
    m.getLinkValues.mockResolvedValueOnce([link('S9', 'd1', { [LEVEL]: 'low' }), link('E1', 'd1', { [LEVEL]: 'low' })])
    await store.ensure('M1')
    await flushPromises()
    expect(store.holdersOfItem('d1').map(h => h.holderId)).toEqual(['P1'])
  })

  it('reads nothing while a model loads, nor while a node is still being created, nor after a reset', async () => {
    expect(store.holdingsReady).toBe(true)
    const dump = deferred<unknown>()
    m.dumpModelData.mockReturnValueOnce(dump.promise)
    const load = flow.fetchData({ model: 'M1' })
    expect(store.holdingsReady).toBe(false)
    expect(store.hintRows).toEqual([])
    dump.resolve(dumpWith([node('P1', 'PROCESS', 'Payments', ['d1'])], flow.dataItems))
    await load
    await flushPromises()
    expect(store.holdingsReady).toBe(true)

    // A reload of the model loaded keeps the canvas and its root while it reads: the load alone holds the reading.
    const again = deferred<unknown>()
    m.dumpModelData.mockReturnValueOnce(again.promise)
    const reload = flow.fetchData({ model: 'M1' })
    expect(flow.defaultBoundaryId).toBe('B0')
    expect(store.holdingsReady).toBe(false)
    again.resolve(dumpWith([node('P1', 'PROCESS', 'Payments', ['d1'])], flow.dataItems))
    await reload
    await flushPromises()
    expect(store.holdingsReady).toBe(true)

    flow.pendingNodes.add('temp-1')
    expect(store.holdingsReady).toBe(false)
    flow.pendingNodes.delete('temp-1')
    expect(store.holdingsReady).toBe(true)

    flow.resetStore()
    expect(store.holdingsReady).toBe(false)
  })

  it('gives each item one classification text, a null credential flag and null flags read as none', () => {
    expect(store.classificationOf('d1').text).toBe('Restricted · Credential · GDPR')
    expect(store.classificationOf('d2')).toMatchObject({ text: 'Unclassified', sensitivity: null, isCredential: false, regulatoryFlags: [] })
    expect(store.classificationOf('d3').text).toBe('Public')
    expect(store.compareItems('d1', 'd2')).toBeLessThan(0)
    expect(store.compareItems('d2', 'd3')).toBeLessThan(0)
  })

  it('lists an item’s holders by type, then name: stores, boundaries with the root, processes, external entities', () => {
    flow.$patch({
      defaultBoundary: node('B0', 'BOUNDARY', 'Root', ['d1']) as any,
      nodes: [
        node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']),
        node('P1', 'PROCESS', 'Payments', ['d1']),
        node('B1', 'BOUNDARY', 'Zone', ['d1']),
        node('S1', 'STORE', 'Ledger', ['d1']),
        node('S2', 'STORE', 'Archive', ['d1']),
      ] as any,
    })
    expect(store.holdersOfItem('d1').map(h => [h.holderName, h.holderType])).toEqual([
      ['Archive', 'STORE'], ['Ledger', 'STORE'], ['Root', 'BOUNDARY'], ['Zone', 'BOUNDARY'], ['Payments', 'PROCESS'], ['Bank', 'EXTERNAL_ENTITY'],
    ])
  })

  it('lists an item held only by the root boundary, and never hints the root', () => {
    flow.$patch({
      defaultBoundary: node('B0', 'BOUNDARY', 'Root', ['d3']) as any,
      edges: [edge('F1', 'P1', 'S1', ['d1']), edge('F2', 'S1', 'P1', ['d2'])] as any,
    })
    expect(store.holdersOfItem('d3').map(h => [h.holderId, h.holderType])).toEqual([['B0', 'BOUNDARY']])
    expect(store.hintRows.filter(h => h.holderId === 'B0' || h.itemId === 'd3')).toEqual([])
  })

  it('places a node in a boundary in a boundary under the root, by the canvas parents', () => {
    flow.$patch({
      nodes: [
        node('P1', 'PROCESS', 'Payments', ['d1']),
        node('B1', 'BOUNDARY', 'Outer'),
        under('B1', node('B2', 'BOUNDARY', 'Inner')),
        under('B2', node('S2', 'STORE', 'Vault', ['d1'])),
      ] as any,
      edges: [edge('F1', 'P1', 'S2', ['d2'])] as any,
    })
    expect(store.holdersOfItem('d1').map(h => h.holderId)).toEqual(['S2', 'P1'])
    expect(store.hintRows.map(h => [h.holderId, h.itemId, h.via.map(v => v.role)])).toEqual([
      ['P1', 'd2', ['sends']],
      ['S2', 'd2', ['receives']],
    ])
  })

  it('names the flows carrying an item into and out of a holder', () => {
    flow.$patch({
      nodes: [node('P1', 'PROCESS', 'Payments', ['d1']), node('S1', 'STORE', 'Ledger', ['d1']), node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1'])] as any,
      edges: [edge('F1', 'P1', 'S1', ['d1'], 'Pay'), edge('F2', 'S1', 'E1', ['d1'], 'Settle'), edge('F3', 'P1', 'S1', ['d2'], 'Mail')] as any,
    })
    expect(store.flowsOfLink('S1', 'd1')).toEqual({ in: [{ id: 'F1', name: 'Pay' }], out: [{ id: 'F2', name: 'Settle' }] })
  })

  it('gives each hint its holder, item, zone, flows by name and what a Link records it as', () => {
    expect(store.hintRows).toEqual([{
      key: JSON.stringify(['S1', 'd1']),
      holderId: 'S1',
      holderName: 'Ledger',
      holderType: 'STORE',
      zone: expect.any(String),
      itemId: 'd1',
      itemName: 'Card',
      via: [{ flowId: 'F1', flowName: 'Pay', role: 'receives' }],
      recordsAs: 'Stored in',
    }])
    expect(store.hintCount).toBe(1)
  })

  it('records values once a module declares a link column or an item field, not before', async () => {
    await store.ensure('M1')
    await flushPromises()
    expect(store.recordsValues).toBe(false)
    store.$patch({ itemFields: [{ key: 'dtx_example_until', schema: {}, label: 'Example' }] as any })
    expect(store.recordsValues).toBe(true)
    store.$patch({ itemFields: [] as any, contributions: CONTRIBUTIONS as any })
    expect(store.recordsValues).toBe(true)
  })
})

describe('Link and its Undo', () => {
  beforeEach(() => {
    flow.$patch({ edges: [edge('F1', 'P1', 'S1', ['d1']), edge('F2', 'P1', 'E1', ['d1'])] as any })
  })

  it('saves one holder after another, each keeping the items it had', async () => {
    const first = deferred<unknown>()
    m.updateComponent.mockImplementationOnce(async ({ updatedNode }: any) => {
      await first.promise
      return serverComponent(flow.nodes, updatedNode)
    })
    const run = store.linkHints([{ holderId: 'E1', itemId: 'd1' }, { holderId: 'S1', itemId: 'd1' }])
    await flushPromises()
    expect(m.updateComponent).toHaveBeenCalledTimes(1)
    expect(m.updateComponent.mock.calls[0][0].updatedNode.id).toBe('S1')
    expect(m.updateComponent.mock.calls[0][0].updatedNode.data.dataItems).toEqual(['d2', 'd1'])
    first.resolve(undefined)
    expect(await run).toEqual([
      { holderId: 'S1', itemIds: ['d1'], ok: true },
      { holderId: 'E1', itemIds: ['d1'], ok: true },
    ])
    expect(m.updateComponent).toHaveBeenCalledTimes(2)
    expect(m.updateComponent.mock.calls[1][0].updatedNode.id).toBe('E1')
  })

  it('reads each holder’s items at its turn, so a change while the one before it saves is kept', async () => {
    const first = deferred<unknown>()
    m.updateComponent.mockImplementationOnce(async ({ updatedNode }: any) => {
      await first.promise
      return serverComponent(flow.nodes, updatedNode)
    })
    const run = store.linkHints([{ holderId: 'S1', itemId: 'd1' }, { holderId: 'E1', itemId: 'd1' }])
    await flushPromises()
    flow.$patch({ nodes: flow.nodes.map(n => (n.id === 'E1' ? { ...n, data: { ...n.data, dataItems: ['d3'] } } : n)) as any })
    first.resolve(undefined)
    await run
    expect(m.updateComponent.mock.calls[1][0].updatedNode.data.dataItems).toEqual(['d3', 'd1'])
  })

  it('forgets what it linked when a model loads, and on a reset', async () => {
    await store.linkHints([{ holderId: 'S1', itemId: 'd1' }])
    expect(store.lastLinked).toHaveLength(1)
    m.dumpModelData.mockResolvedValueOnce(dumpWith(flow.nodes as any, flow.dataItems))
    await flow.fetchData({ model: 'M1' })
    await flushPromises()
    expect(store.lastLinked).toEqual([])
    await store.linkHints([{ holderId: 'E1', itemId: 'd1' }])
    expect(store.lastLinked).toHaveLength(1)
    flow.resetStore()
    expect(store.lastLinked).toEqual([])
  })

  it('reports a holder whose save failed, and keeps only the linked pairs for Undo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.updateComponent
      .mockImplementationOnce(async ({ updatedNode }: any) => serverComponent(flow.nodes, updatedNode))
      .mockRejectedValueOnce(new Error('down'))
    const results = await store.linkHints([{ holderId: 'S1', itemId: 'd1' }, { holderId: 'E1', itemId: 'd1' }])
    expect(results.map(r => [r.holderId, r.ok])).toEqual([['S1', true], ['E1', false]])
    expect(store.lastLinked).toEqual([{ holderId: 'S1', itemId: 'd1' }])
  })

  it('unlinks a linked pair with no value, reading the values first when none were read', async () => {
    await store.linkHints([{ holderId: 'S1', itemId: 'd1' }])
    const result = await store.undoLinked()
    expect(m.getLinkValues).toHaveBeenCalledWith('M1')
    expect(result).toEqual({ unlinked: [{ holderId: 'S1', itemId: 'd1' }], kept: [] })
    expect(flow.nodes.find(n => n.id === 'S1')?.data.dataItems).toEqual(['d2'])
    expect(store.lastLinked).toEqual([])
  })

  it('reads each holder again when the values were read, and keeps a pair with a value, declared or not', async () => {
    await store.ensure('M1')
    await flushPromises()
    await store.linkHints([{ holderId: 'S1', itemId: 'd1' }, { holderId: 'E1', itemId: 'd1' }])
    m.getLinkValues.mockImplementation(async (_model: string, holderId?: string) =>
      holderId === 'S1' ? [link('S1', 'd1', { [LEVEL]: 'low' })] : [link('E1', 'd1', { dtx_gone_level: 'old' })])
    const result = await store.undoLinked()
    expect(m.getLinkValues).toHaveBeenCalledWith('M1', 'S1')
    expect(m.getLinkValues).toHaveBeenCalledWith('M1', 'E1')
    expect(result.unlinked).toEqual([])
    expect(result.kept).toEqual([
      { holderId: 'S1', itemId: 'd1', reason: 'values' },
      { holderId: 'E1', itemId: 'd1', reason: 'values' },
    ])
    expect(flow.nodes.find(n => n.id === 'S1')?.data.dataItems).toEqual(['d2', 'd1'])
  })

  it('unlinks nothing when the values cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.linkHints([{ holderId: 'S1', itemId: 'd1' }])
    m.getLinkValues.mockRejectedValueOnce(new Error('down'))
    const calls = m.updateComponent.mock.calls.length
    const result = await store.undoLinked()
    expect(result).toEqual({ unlinked: [], kept: [{ holderId: 'S1', itemId: 'd1', reason: 'unreadable' }] })
    expect(m.updateComponent.mock.calls.length).toBe(calls)
  })

  it('leaves alone a pair unlinked elsewhere since', async () => {
    await store.linkHints([{ holderId: 'S1', itemId: 'd1' }])
    await flow.updateNode({ nodeId: 'S1', updates: { data: { dataItems: ['d2'] } } })
    const calls = m.updateComponent.mock.calls.length
    expect(await store.undoLinked()).toEqual({ unlinked: [], kept: [] })
    expect(m.updateComponent.mock.calls.length).toBe(calls)
  })
})

describe('the zone a holder sits in', () => {
  const boundary = (id: string, label: string, zone: string | null, parentId?: string) => {
    const made = node(id, 'BOUNDARY', label)
    return { ...made, ...(parentId ? { parentId } : {}), data: { ...made.data, zone } }
  }

  it('says no zone was set, and what it counts as, when no boundary up the holder’s chain declares one', () => {
    flow.$patch({
      nodes: [
        boundary('BI', 'Office', 'INTERNAL'),
        boundary('BR', 'Vault', 'RESTRICTED'),
        boundary('BN', 'Inner', null, 'BR'),
        boundary('BU', 'Unzoned', null),
        under('BI', node('P1', 'PROCESS', 'Payments', ['d1'])),
        under('BN', node('S1', 'STORE', 'Ledger', ['d2'])),
        under('BU', node('S2', 'STORE', 'Archive', ['d2'])),
        node('E1', 'EXTERNAL_ENTITY', 'Bank', []),
      ] as any,
    })
    const zoneOf = (id: string) => store.zoneOf(flow.nodes.find(n => n.id === id) as any)
    expect(zoneOf('P1')).toBe('Internal')
    expect(zoneOf('S1')).toBe('Restricted')
    expect(zoneOf('BN')).toBe('Restricted')
    expect(zoneOf('S2')).toBe('Not set (Internal)')
    expect(zoneOf('BU')).toBe('Not set (Internal)')
    expect(zoneOf('E1')).toBe('Not set (Internal)')
  })

  it('says it is unknown, not unset, when a boundary up the chain is not in the store', () => {
    // A child left under a boundary that is gone: its move failed, and the boundary was deleted all the same.
    flow.$patch({
      nodes: [
        boundary('BI', 'Office', null, 'BX'),
        under('BI', node('P1', 'PROCESS', 'Payments', ['d1'])),
        under('BX', node('S1', 'STORE', 'Ledger', ['d2'])),
      ] as any,
    })
    const zoneOf = (id: string) => store.zoneOf(flow.nodes.find(n => n.id === id) as any)
    expect(zoneOf('S1')).toBe('Unknown')
    expect(zoneOf('P1')).toBe('Unknown')
  })

  it('reads a chain that loops to its end: unset when none on it has a zone, else the zone', () => {
    flow.$patch({
      nodes: [
        boundary('L1', 'Loop one', null, 'L2'),
        boundary('L2', 'Loop two', null, 'L1'),
        boundary('M1', 'Ring one', null, 'M2'),
        boundary('M2', 'Ring two', 'RESTRICTED', 'M1'),
        under('L1', node('P1', 'PROCESS', 'Payments', ['d1'])),
        under('M1', node('S1', 'STORE', 'Ledger', ['d2'])),
      ] as any,
    })
    const zoneOf = (id: string) => store.zoneOf(flow.nodes.find(n => n.id === id) as any)
    expect(zoneOf('P1')).toBe('Not set (Internal)')
    expect(zoneOf('S1')).toBe('Restricted')
  })
})
