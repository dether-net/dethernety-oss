// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

/**
 * The link values store, over the REAL flow store: the actions are called through the flow store, as the app calls
 * them, and the link values store follows them. Only `@dethernety/dt-core`'s clients are replaced; the link-field rules
 * are the real ones, from their own subpath.
 */

import {
  m, CONTRIBUTIONS, LEVEL, MODE, NOTE, KIND, example, link, node, deferred, serverComponent,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>

/** Opens the store on model M1 with these links read. */
const ready = async (links: unknown[]) => {
  m.getLinkValues.mockResolvedValueOnce(links)
  await store.ensure('M1')
  await flushPromises()
  expect(store.status).toBe('ready')
}

beforeEach(() => {
  // Reset, not clear: a one-shot answer a failed case left queued must not reach the next case.
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockResolvedValue([])
  m.setLinkValues.mockResolvedValue({ written: 1, refused: [], unsent: [] })
  m.updateComponent.mockImplementation(async ({ updatedNode }: any) => serverComponent(flow.nodes, updatedNode))
  m.deleteComponent.mockResolvedValue(true)
  m.deleteBoundary.mockResolvedValue(true)
  m.getDescendants.mockResolvedValue({ components: [], securityBoundaries: [] })
  m.deleteDataItem.mockResolvedValue(true)
  m.changeElementBinding.mockResolvedValue({ success: true })
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' }] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1', 'd2']),
      node('S1', 'STORE', 'Ledger', ['d1', 'd2', 'd3']),
      node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']),
      node('B1', 'BOUNDARY', 'Zone', ['d1']),
      node('Q1', 'QUEUE', 'Queue', ['d1']),
    ] as any,
  })
  store = useLinkValuesStore()
})

describe('reading', () => {
  it('is loading while it reads, and ready once both reads answer', async () => {
    const contributions = deferred<unknown>()
    const values = deferred<unknown>()
    m.getLinkFieldContributions.mockReturnValueOnce(contributions.promise)
    m.getLinkValues.mockReturnValueOnce(values.promise)
    expect(store.status).toBe('idle')
    void store.ensure('M1')
    expect(store.status).toBe('loading')
    contributions.resolve(CONTRIBUTIONS)
    await flushPromises()
    expect(store.status).toBe('loading')
    values.resolve([link('P1', 'd1', { [LEVEL]: 'low' })])
    await flushPromises()
    expect(store.status).toBe('ready')
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'low' })
  })

  it('counts a failed contributions read as an error, never as no contributions, and reads them again', async () => {
    m.getLinkFieldContributions.mockRejectedValueOnce(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.ensure('M1')
    await flushPromises()
    expect(store.contributionsStatus).toBe('error')
    expect(store.status).toBe('error')
    await store.ensure('M1')
    await flushPromises()
    expect(m.getLinkFieldContributions).toHaveBeenCalledTimes(2)
    expect(store.status).toBe('ready')
  })

  it('reads the values even when no module contributes link fields, so their values can still be listed', async () => {
    m.getLinkFieldContributions.mockResolvedValueOnce([])
    m.getLinkValues.mockResolvedValueOnce([link('P1', 'd1', { [LEVEL]: 'low', [NOTE]: 'kept' })])
    await store.ensure('M1')
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledWith('M1')
    expect(store.columnsFor(flow.nodes[0] as any)).toEqual([])
    expect(store.recorded('P1', 'd1').lines).toEqual(['2 values from a module that is not loaded or no longer declared'])
  })

  it('reads a model once, however often it is asked', async () => {
    await store.ensure('M1')
    await store.ensure('M1')
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(1)
  })

  it('reads the one holder again after a save to it, and the model after a save to several', async () => {
    await ready([])
    await store.save([
      { holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
      { holderId: 'P1', dataItemId: 'd2', values: { [LEVEL]: 'high' } },
    ])
    expect(m.getLinkValues).toHaveBeenLastCalledWith('M1', 'P1')
    await store.save([
      { holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
      { holderId: 'S1', dataItemId: 'd1', values: { [LEVEL]: 'high' } },
    ])
    expect(m.getLinkValues).toHaveBeenLastCalledWith('M1')
  })

  it('marks a holder read on its own and leaves the model status alone', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('S1', 'd1', { [LEVEL]: 'low' })])
    const holder = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(holder.promise)
    const read = store.reloadHolder('P1')
    expect(store.status).toBe('ready')
    expect(store.holderLoading.has('P1')).toBe(true)
    holder.resolve([link('P1', 'd1', { [LEVEL]: 'high' })])
    await read
    expect(store.holderLoading.has('P1')).toBe(false)
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'high' })
    expect(store.linkValue('S1', 'd1')?.values).toEqual({ [LEVEL]: 'low' })
  })
})

describe('reads that overlap', () => {
  it('applies only the latest model read', async () => {
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    void store.ensure('M1')
    await flushPromises()
    void store.reload()
    second.resolve([link('P1', 'd1', { [LEVEL]: 'high' })])
    await flushPromises()
    first.resolve([link('P1', 'd1', { [LEVEL]: 'low' })])
    await flushPromises()
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'high' })
    expect(store.status).toBe('ready')
  })

  it('reads the model again for a holder asked for while a model read is in flight, and applies only the new read', async () => {
    const older = deferred<unknown>()
    const newer = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    void store.ensure('M1')
    await flushPromises()
    const holderRead = store.reloadHolder('P1')
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(2)
    expect(m.getLinkValues).toHaveBeenLastCalledWith('M1')
    newer.resolve([link('P1', 'd1', { [LEVEL]: 'high' }), link('S1', 'd1', { [LEVEL]: 'high' })])
    await holderRead
    older.resolve([link('P1', 'd1', { [LEVEL]: 'low' })])
    await flushPromises()
    expect(store.status).toBe('ready')
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'high' })
    expect(store.linkValue('S1', 'd1')?.values).toEqual({ [LEVEL]: 'high' })
  })

  it('shows what a save to one holder wrote, even when an older model read answers after it', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    const older = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(older.promise)
    void store.reload()
    await flushPromises()
    m.getLinkValues.mockResolvedValueOnce([link('P1', 'd1', { [LEVEL]: 'high' })])
    const saved = store.save([{ holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'high' } }])
    await flushPromises()
    older.resolve([link('P1', 'd1', { [LEVEL]: 'low' })])
    await saved
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(3)
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'high' })
    expect(store.status).toBe('ready')
  })

  it('applies only the latest read of a holder, and marks the holder until that read answers', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const firstRead = store.reloadHolder('P1')
    const secondRead = store.reloadHolder('P1')
    first.resolve([link('P1', 'd1', { [LEVEL]: 'high' })])
    await firstRead
    expect(store.holderLoading.has('P1')).toBe(true)
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'low' })
    second.resolve([link('P1', 'd1', { [LEVEL]: 'high', [MODE]: 'on' })])
    await secondRead
    expect(store.holderLoading.has('P1')).toBe(false)
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'high', [MODE]: 'on' })
  })

  it('applies no holder answer once another model opened while it was read', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    const holder = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(holder.promise)
    const read = store.reloadHolder('P1')
    m.dumpModelData.mockReturnValueOnce(new Promise(() => {}))
    void flow.fetchData({ model: 'M2' })
    holder.resolve([link('P1', 'd1', { [LEVEL]: 'high' })])
    await read
    expect(store.modelId).toBe('M2')
    expect(store.byPair.size).toBe(0)
  })

  it('reads a holder again when its answer would bring back a link dropped while it was read', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' })])
    const stale = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(stale.promise)
    const read = store.reloadHolder('P1')
    await flow.updateNode({ nodeId: 'P1', updates: { data: { dataItems: ['d2'] } } })
    m.getLinkValues.mockResolvedValueOnce([link('P1', 'd2', { [LEVEL]: 'low' })])
    stale.resolve([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' })])
    await read
    expect(m.getLinkValues).toHaveBeenCalledTimes(3)
    expect(m.getLinkValues).toHaveBeenLastCalledWith('M1', 'P1')
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
    expect(store.linkValue('P1', 'd2')).toBeDefined()
  })

  it('discards an answer older than a drop that would bring the dropped link back, and reads again', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' })])
    const stale = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(stale.promise)
    void store.reload()
    await flushPromises()
    await flow.updateNode({ nodeId: 'P1', updates: { data: { dataItems: ['d2'] } } })
    await flushPromises()
    m.getLinkValues.mockResolvedValueOnce([link('P1', 'd2', { [LEVEL]: 'low' })])
    stale.resolve([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' })])
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(3)
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
    expect(store.linkValue('P1', 'd2')).toBeDefined()
  })
})

describe('following the flow store', () => {
  it('drops the unticked links once the untick is saved, read from the data the save sends', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' }), link('S1', 'd1', { [LEVEL]: 'low' })])
    await expect(flow.updateNode({ nodeId: 'P1', updates: { data: { dataItems: ['d2'] } } })).resolves.toBe(true)
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
    expect(store.linkValue('P1', 'd2')).toBeDefined()
    expect(store.linkValue('S1', 'd1')).toBeDefined()
  })

  it('drops only the links of the items the untick removed, and keeps a link the holder did not list', async () => {
    // P1 lists d1 and d2; a link on d3 was recorded since this client loaded the model.
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' }), link('P1', 'd3', { [LEVEL]: 'low' })])
    await expect(flow.updateNode({ nodeId: 'P1', updates: { data: { dataItems: ['d2'] } } })).resolves.toBe(true)
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
    expect(store.linkValue('P1', 'd2')).toBeDefined()
    expect(store.linkValue('P1', 'd3')).toBeDefined()
  })

  it('keeps the links when the untick fails', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    m.updateComponent.mockResolvedValueOnce(null)
    await expect(flow.updateNode({ nodeId: 'P1', updates: { data: { dataItems: [] } } })).resolves.toBe(false)
    expect(store.linkValue('P1', 'd1')).toBeDefined()
  })

  it('drops the links of the real holder when the untick names its temporary id', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    flow.tempNodeMapping.set('temp-1', 'P1')
    await expect(flow.updateNode({ nodeId: 'temp-1', updates: { data: { dataItems: [] } } })).resolves.toBe(true)
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
  })

  it('drops every link of a deleted data item, only once the delete succeeds', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('S1', 'd1', { [LEVEL]: 'low' }), link('S1', 'd2', { [LEVEL]: 'low' })])
    m.deleteDataItem.mockResolvedValueOnce(false)
    await flow.deleteDataItem({ dataItemId: 'd1' })
    expect(store.linkValue('P1', 'd1')).toBeDefined()
    await flow.deleteDataItem({ dataItemId: 'd1' })
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
    expect(store.linkValue('S1', 'd1')).toBeUndefined()
    expect(store.linkValue('S1', 'd2')).toBeDefined()
  })

  it('drops every link of a deleted component or boundary', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' }), link('B1', 'd1', { [LEVEL]: 'low' }), link('S1', 'd1', { [LEVEL]: 'low' })])
    await flow.deleteComponentNode({ componentId: 'P1' })
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
    await flow.deleteBoundaryNode({ boundaryId: 'B1' })
    expect(store.linkValue('B1', 'd1')).toBeUndefined()
    expect(store.linkValue('S1', 'd1')).toBeDefined()
  })

  it('reads the values of a model once it loads, and once only', async () => {
    const dump = deferred<unknown>()
    m.dumpModelData.mockReturnValueOnce(dump.promise)
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    const load = flow.fetchData({ model: 'M2' })
    expect(store.byPair.size).toBe(0)
    expect(store.modelId).toBe('M2')
    // The window asks while the model loads: the load's own read is the one that runs.
    await store.ensure('M2')
    dump.resolve({ defaultBoundary: node('B0', 'BOUNDARY', 'Root'), components: [], boundaries: [], dataFlows: [], dataItems: [], modules: [] })
    await load
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(2)
    expect(m.getLinkValues).toHaveBeenLastCalledWith('M2')
  })

  it('reads nothing for a model load that answers nothing', async () => {
    await ready([])
    m.dumpModelData.mockResolvedValueOnce(null)
    await flow.fetchData({ model: 'M2' })
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(1)
  })

  it('reads the model again after a class change that succeeds, and only then', async () => {
    await ready([])
    m.changeElementBinding.mockResolvedValueOnce({ success: false })
    await flow.updateNodeClass({ nodeId: 'P1', classId: 'c2' })
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(1)
    await flow.updateNodeClass({ nodeId: 'P1', classId: 'c2' })
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(2)
  })

  it('forgets the model on a reset', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    flow.resetStore()
    expect(store.byPair.size).toBe(0)
    expect(store.modelId).toBeUndefined()
    expect(store.valuesStatus).toBe('idle')
  })

  it('never lets a failure of its own reach the action', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low' })])
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(flow, 'getRealNodeId').mockImplementation(() => { throw new Error('boom') })
    await expect(flow.updateNode({ nodeId: 'P1', updates: { data: { dataItems: [] } } })).resolves.toBe(true)
    expect(logged).toHaveBeenCalled()
  })
})

describe('the contributions alone, for the rail', () => {
  const loaded = () => ({ defaultBoundary: node('B0', 'BOUNDARY', 'Root'), components: [], boundaries: [], dataFlows: [], dataItems: [], modules: [] })

  it('reads the contributions and no values, and a model load then reads no values either', async () => {
    await store.ensureContributions()
    expect(m.getLinkFieldContributions).toHaveBeenCalledTimes(1)
    expect(store.contributionsStatus).toBe('ready')
    m.dumpModelData.mockResolvedValueOnce(loaded())
    await flow.fetchData({ model: 'M2' })
    await flushPromises()
    expect(m.getLinkValues).not.toHaveBeenCalled()
    // Not left loading: nothing is reading.
    expect(store.valuesStatus).toBe('idle')
  })

  it('reads the values once a view asks for them after such a load', async () => {
    await store.ensureContributions()
    m.dumpModelData.mockResolvedValueOnce(loaded())
    await flow.fetchData({ model: 'M2' })
    await flushPromises()
    await store.ensure('M2')
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledWith('M2')
    expect(store.status).toBe('ready')
  })

  it('reads the values on every load once a view has asked for them, the same model again included', async () => {
    await ready([])
    m.dumpModelData.mockResolvedValueOnce(loaded())
    await flow.fetchData({ model: 'M1' })
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledTimes(2)
  })

  it('counts the ask from the start, even one with no model yet', async () => {
    await store.ensure(null)
    m.dumpModelData.mockResolvedValueOnce(loaded())
    await flow.fetchData({ model: 'M2' })
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledWith('M2')
  })

  it('judges the ask when the load ends, not when it starts', async () => {
    const dump = deferred<unknown>()
    m.dumpModelData.mockReturnValueOnce(dump.promise)
    const load = flow.fetchData({ model: 'M2' })
    // A view asks while the model loads.
    void store.ensure('M2')
    dump.resolve(loaded())
    await load
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenLastCalledWith('M2')
    expect(store.status).toBe('ready')
  })

  it('reads no values after a class change until a view has asked for them', async () => {
    await store.ensureContributions()
    // A model is loaded, so only the ask is missing.
    m.dumpModelData.mockResolvedValueOnce(loaded())
    await flow.fetchData({ model: 'M2' })
    await flushPromises()
    expect(store.modelId).toBe('M2')
    // The root, which the load keeps: the class change succeeds.
    await flow.updateNodeClass({ nodeId: flow.defaultBoundaryId!, classId: 'c2' })
    expect(m.changeElementBinding).toHaveBeenCalled()
    await flushPromises()
    expect(m.getLinkValues).not.toHaveBeenCalled()
  })

  it('reads the contributions again after a failure, and not once they are read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkFieldContributions.mockRejectedValueOnce(new Error('down'))
    await store.ensureContributions()
    expect(store.contributionsStatus).toBe('error')
    await store.ensureContributions()
    expect(store.contributionsStatus).toBe('ready')
    await store.ensureContributions()
    expect(m.getLinkFieldContributions).toHaveBeenCalledTimes(2)
  })
})

describe('what it shows', () => {
  const column = (key: string) => store.columnsFor(flow.nodes[0] as any).find(c => c.key === key)!

  it('gives no columns for a data flow or for a node of no holder type, and orders the rest by prefix', async () => {
    await ready([])
    const edge = { id: 'F1', source: 'P1', target: 'S1', data: {} }
    expect(store.columnsFor(edge as any)).toEqual([])
    expect(store.columnsFor(flow.nodes[4] as any)).toEqual([])
    const columns = store.columnsFor(flow.nodes[0] as any)
    expect(columns.map(c => c.key)).toEqual([KIND, LEVEL, MODE])
    expect(columns[1]).toMatchObject({ title: 'Level', label: 'Example', tooltip: 'Example › Level' })
  })

  it('counts items, not fields, on the holder types where a missing value is a gap, incomplete ones included', async () => {
    await ready([
      link('S1', 'd2', { [LEVEL]: 'low', [MODE]: 'on', [KIND]: 'a' }),
      link('S1', 'd3', { [LEVEL]: 'low', [MODE]: 'off', [KIND]: 'a' }),
      link('E1', 'd1', { [MODE]: 'off' }),
    ])
    // d1 misses all three columns, d3 is incomplete, d2 is complete.
    expect(store.gapItemIds(flow.nodes[1] as any, ['d1', 'd2', 'd3'])).toEqual(['d1', 'd3'])
    // Nothing is a gap on a holder type no contribution names, an incomplete value included.
    expect(store.gapItemIds(flow.nodes[2] as any, ['d1'])).toEqual([])
  })

  it('counts no item the model no longer holds', async () => {
    await ready([])
    const ledger = flow.nodes[1] as any
    expect(store.gapItemIds(ledger, ['d1'])).toEqual(['d1'])
    expect(store.gapItemIds(ledger, ['d9'])).toEqual([])
  })

  it('counts nothing before the values are read', async () => {
    void store.ensure('M1')
    expect(store.gapItemIds(flow.nodes[1] as any, ['d1'])).toEqual([])
  })

  it('shows each state of a cell', async () => {
    const before = store.cellState(flow.nodes[0] as any, 'd1', { key: LEVEL, title: 'Level', label: 'Example', tooltip: '', contribution: example as any })
    expect(before).toEqual({ kind: 'loading' })
    await ready([
      link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'off' }),
      link('P1', 'd2', { [LEVEL]: '   ' }),
      link('E1', 'd1', { [MODE]: 'off' }),
    ])
    const p1 = flow.nodes[0] as any
    const e1 = flow.nodes[2] as any
    expect(store.cellState(p1, 'd1', column(LEVEL))).toEqual({ kind: 'value', text: 'Low' })
    expect(store.cellState(p1, 'd1', column(MODE))).toEqual({ kind: 'incomplete', text: 'Off', note: 'Say why it is off.', ringed: true })
    expect(store.cellState(e1, 'd1', column(MODE))).toEqual({ kind: 'incomplete', text: 'Off', note: 'Say why it is off.', ringed: false })
    // A blank text is not recorded.
    expect(store.cellState(p1, 'd2', column(LEVEL))).toEqual({ kind: 'gap' })
    expect(store.cellState(e1, 'd1', column(LEVEL))).toEqual({ kind: 'optional', hint: 'Optional on this element' })
  })

  it('shows an error in every cell once a read failed', async () => {
    m.getLinkValues.mockRejectedValueOnce(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.ensure('M1')
    await flushPromises()
    expect(store.cellState(flow.nodes[0] as any, 'd1', column(LEVEL))).toEqual({ kind: 'error' })
  })

  it('lists recorded values by title and short label, cuts a long text by code points, and sums those of modules not loaded', async () => {
    const face = String.fromCodePoint(0x1f600)
    await ready([link('P1', 'd1', { [NOTE]: face.repeat(61), [LEVEL]: 'low', dtx_gone_a: 'x', dtx_gone_b: 'y', [MODE]: '' })])
    expect(store.recorded('P1', 'd1').lines).toEqual([
      'Level: Low',
      `Note: ${face.repeat(60)}…`,
      '2 values from a module that is not loaded or no longer declared',
    ])
    expect(store.recorded('P1', 'd1').count).toBe(4)
  })

  it('names a value with no short label by its title, never by its raw constant', async () => {
    const { RICH_CONTRIBUTIONS, RICH_REASON_CODE } = await import('@/components/DataFlow/__tests__/linkValuesHarness')
    m.getLinkFieldContributions.mockResolvedValue(RICH_CONTRIBUTIONS)
    await ready([link('P1', 'd1', { dtx_rich_state: 'skip', [RICH_REASON_CODE]: 'done', dtx_rich_level: 'zzz' })])
    // A value the contribution has no title for either stays as it is.
    expect(store.recorded('P1', 'd1').lines).toEqual(['Level: zzz', 'State: Skip', 'Reason code: Done elsewhere'])
  })

  it('names the holders of an item, the root by its own label', async () => {
    await ready([link('B0', 'd1', { [LEVEL]: 'low' }), link('S1', 'd1', { [LEVEL]: 'high' }), link('S1', 'd2', { [LEVEL]: 'high' })])
    expect(store.recordedForItem('d1').map(entry => [entry.holderName, entry.lines])).toEqual([
      ['Root', ['Level: Low']],
      ['Ledger', ['Level: High']],
    ])
  })
})

describe('the reads of the expanded view', () => {
  it('counts an item as not recorded on any holder type, apart from the gaps the Data tab counts', async () => {
    flow.$patch({ nodes: [...flow.nodes, node('E2', 'EXTERNAL_ENTITY', 'Card network', ['d1', 'd2', 'd3', 'gone'])] as any })
    const e2 = flow.nodes.find(n => n.id === 'E2') as any
    expect(store.unrecordedItemIds(e2, ['d1'])).toEqual([])
    await ready([
      link('E2', 'd1', { [LEVEL]: 'low', [MODE]: 'on', [KIND]: 'a' }),
      // Every column recorded, and incomplete: off with no note.
      link('E2', 'd2', { [LEVEL]: 'low', [MODE]: 'off', [KIND]: 'a' }),
    ])
    // d3 has no value at all; 'gone' is no item of the model.
    expect(store.unrecordedItemIds(e2, ['d1', 'd2', 'd3', 'gone'])).toEqual(['d2', 'd3'])
    expect(store.gapItemIds(e2, ['d1', 'd2', 'd3', 'gone'])).toEqual([])
    expect(store.gapItemIds(flow.nodes[0] as any, ['d2'])).toEqual(['d2'])
  })

  it('lists every recorded value no loaded module declares, an older key of a loaded module too, and sums them alike', async () => {
    await ready([link('P1', 'd1', { [LEVEL]: 'low', dtx_example_old: 'x', dtx_gone_a: 'y', dtx_gone_b: '' })])
    expect(store.undeclaredValues('P1', 'd1')).toEqual([
      { key: 'dtx_example_old', value: 'x' },
      { key: 'dtx_gone_a', value: 'y' },
    ])
    expect(store.recorded('P1', 'd1').lines).toEqual([
      'Level: Low',
      '2 values from a module that is not loaded or no longer declared',
    ])
  })

  it('names the items whose links disagree', async () => {
    await ready([
      { ...link('P1', 'd1', { [LEVEL]: 'low' }), conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } }, edgeCount: 2 },
      link('P1', 'd2', { [LEVEL]: 'low' }),
    ])
    expect(store.conflictedItemIds('P1', ['d1', 'd2', 'd3'])).toEqual(['d1'])
  })
})

describe('the reads of the model overview', () => {
  it('keeps two links apart whose ids would join to the same text', async () => {
    await ready([link('a:b', 'c', { [LEVEL]: 'low' }), link('a', 'b:c', { [LEVEL]: 'high' })])
    expect(store.linkValue('a:b', 'c')?.values[LEVEL]).toBe('low')
    expect(store.linkValue('a', 'b:c')?.values[LEVEL]).toBe('high')
  })

  it("lists every link of the model, the root's included, and none of a node that holds no values or of an item gone", async () => {
    flow.$patch({ defaultBoundary: node('B0', 'BOUNDARY', 'Root', ['d3', 'gone']) as any })
    await ready([])
    const pairs = store.links().map(l => [l.holder.id, l.itemId])
    expect(pairs).toEqual([
      ['B0', 'd3'],
      ['P1', 'd1'], ['P1', 'd2'],
      ['S1', 'd1'], ['S1', 'd2'], ['S1', 'd3'],
      ['E1', 'd1'],
      ['B1', 'd1'],
    ])
  })

  it('reads a cell from the values it is given', async () => {
    await ready([link('S1', 'd1', { [LEVEL]: 'low' }), link('S1', 'd2', { [LEVEL]: 'high' })])
    const s1 = flow.nodes.find(n => n.id === 'S1') as any
    const column = store.columnsFor(s1).find(c => c.key === LEVEL)!
    expect(store.cellStateOf({ [LEVEL]: 'high' }, s1, column)).toEqual(store.cellState(s1, 'd2', column))
    expect(store.cellStateOf({ [LEVEL]: 'high' }, s1, column)).not.toEqual(store.cellState(s1, 'd1', column))
  })
})

describe('item fields', () => {
  const UNTIL = 'dtx_example_until'
  const PERIOD = 'dtx_example_period'
  const FIELDS = [
    { key: PERIOD, schema: { type: 'string', title: 'Period', oneOf: [{ const: 'short', title: 'Short' }, { const: 'long', title: 'Long' }] }, label: 'Example holding' },
    { key: UNTIL, schema: { type: 'integer', title: 'Until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
  ]
  const item = (dataItemId: string, values: Record<string, unknown> = {}, writable = true, classId = 'k1') => ({ dataItemId, classId, values, writable })
  const answer = (...items: ReturnType<typeof item>[]) => ({ fields: FIELDS, items })

  beforeEach(() => {
    m.getLinkItemFieldValues.mockResolvedValue(answer())
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
    m.setInstantiationAttributes.mockResolvedValue(true)
    m.updateDataItem.mockImplementation(async ({ dataItemId }: any) => ({ dataItem: { id: dataItemId, name: 'Card' }, bindingResult: null, residualOk: true }))
  })

  it('reads the declared fields and each item\'s values with the link values', async () => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(item('d1', { [UNTIL]: 2040 }), item('d2', {}, false)))
    await ready([])
    expect(m.getLinkItemFieldValues).toHaveBeenCalledWith('M1')
    expect(store.itemFields).toEqual(FIELDS)
    expect(store.itemValuesOf('d1')).toEqual(item('d1', { [UNTIL]: 2040 }))
    expect(store.itemValuesOf('d2')?.writable).toBe(false)
    expect(store.itemValuesOf('d3')).toBeUndefined()
  })

  it('keeps the link values when the item fields cannot be read, and says only the item fields failed', async () => {
    m.getLinkItemFieldValues.mockRejectedValue(new Error('offline'))
    m.getLinkValues.mockResolvedValue([link('P1', 'd1', { [LEVEL]: 'low' })])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await store.ensure('M1')
    await flushPromises()
    expect(store.status).toBe('ready')
    expect(store.itemsStatus).toBe('error')
    expect(store.linkValue('P1', 'd1')?.values).toEqual({ [LEVEL]: 'low' })
    m.getLinkItemFieldValues.mockResolvedValue(answer(item('d1', { [UNTIL]: 2040 })))
    await store.refreshItems()
    expect(store.itemsStatus).toBe('ready')
    expect(store.itemValuesOf('d1')?.values).toEqual({ [UNTIL]: 2040 })
  })

  it('shows what was written when the read after a save fails', async () => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(item('d1', { [UNTIL]: 2040 })))
    await ready([])
    m.getLinkItemFieldValues.mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await store.saveItemFields([{ dataItemId: 'd1', attributes: { [UNTIL]: 2050, [PERIOD]: null } }])
    expect(store.itemValuesOf('d1')?.values).toEqual({ [UNTIL]: 2050 })
  })

  it('applies only the latest read of the item fields', async () => {
    await ready([])
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    m.getLinkItemFieldValues.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    void store.reload()
    void store.reload()
    second.resolve(answer(item('d1', { [UNTIL]: 2050 })))
    await flushPromises()
    first.resolve(answer(item('d1', { [UNTIL]: 2040 })))
    await flushPromises()
    expect(store.itemValuesOf('d1')?.values).toEqual({ [UNTIL]: 2050 })
  })

  it('reads them again after a data item\'s attributes are saved elsewhere, and not after a component\'s', async () => {
    await ready([])
    m.getLinkItemFieldValues.mockClear()
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'd1', classId: 'k1', attributes: { [UNTIL]: 2060 } })
    await flushPromises()
    expect(m.getLinkItemFieldValues).toHaveBeenCalledTimes(1)
    await flow.setInstantiationAttributes({ componentId: 'd2', classId: 'k1', attributes: {} })
    await flushPromises()
    expect(m.getLinkItemFieldValues).toHaveBeenCalledTimes(2)
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'P1', classId: 'c1', attributes: {} })
    await flushPromises()
    expect(m.getLinkItemFieldValues).toHaveBeenCalledTimes(2)
  })

  it('reads them again after an item\'s class changes, and not after its other fields change', async () => {
    await ready([])
    m.getLinkItemFieldValues.mockClear()
    await flow.updateDataItem({ dataItemId: 'd1', name: 'Cards' })
    await flushPromises()
    expect(m.getLinkItemFieldValues).not.toHaveBeenCalled()
    await flow.updateDataItem({ dataItemId: 'd1', classId: 'k2' })
    await flushPromises()
    expect(m.getLinkItemFieldValues).toHaveBeenCalledTimes(1)
  })

  it('writes each changed item in order with its class, goes on past a failure, and reads once at the end', async () => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(item('d1'), item('d2', {}, true, 'k2'), item('d3')))
    await ready([])
    m.getLinkItemFieldValues.mockClear()
    const revision = flow.findingsRevision
    m.setInstantiationAttributesWithStaleCount
      .mockResolvedValueOnce({ success: true, staleFlippedCount: 0 })
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValueOnce({ success: true, staleFlippedCount: 0 })
    const results = await store.saveItemFields([
      { dataItemId: 'd1', attributes: { [UNTIL]: 2040 } },
      { dataItemId: 'd2', attributes: { [PERIOD]: 'long' } },
      { dataItemId: 'd3', attributes: { [UNTIL]: null } },
    ])
    expect(m.setInstantiationAttributesWithStaleCount.mock.calls.map(([input]: any[]) => input)).toEqual([
      { componentId: 'd1', classId: 'k1', attributes: { [UNTIL]: 2040 } },
      { componentId: 'd2', classId: 'k2', attributes: { [PERIOD]: 'long' } },
      { componentId: 'd3', classId: 'k1', attributes: { [UNTIL]: null } },
    ])
    expect(results.map(r => [r.dataItemId, r.ok])).toEqual([['d1', true], ['d2', false], ['d3', true]])
    expect(results[1].error).toBeTruthy()
    // Its own writes are not followed one by one: one read at the end, and the views' findings once.
    await flushPromises()
    expect(m.getLinkItemFieldValues).toHaveBeenCalledTimes(1)
    expect(flow.findingsRevision).toBe(revision + 1)
  })

  it('writes nothing for an item that is not writable, and says so', async () => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(item('d1', {}, false)))
    await ready([])
    const results = await store.saveItemFields([{ dataItemId: 'd1', attributes: { [UNTIL]: 2040 } }])
    expect(m.setInstantiationAttributesWithStaleCount).not.toHaveBeenCalled()
    expect(results).toEqual([{ dataItemId: 'd1', ok: false, error: expect.any(String) }])
  })

  it('shows no values of the previous model after a switch, and drops a read of it that answers late', async () => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(item('d1', { [UNTIL]: 2040 })))
    await ready([])
    const late = deferred<unknown>()
    m.getLinkItemFieldValues.mockReturnValueOnce(late.promise)
    void store.reload()
    m.dumpModelData.mockResolvedValue(null)
    void flow.fetchData({ model: 'M2' } as any)
    expect(store.itemValuesOf('d1')).toBeUndefined()
    late.resolve(answer(item('d1', { [UNTIL]: 2099 })))
    await flushPromises()
    expect(store.itemValuesOf('d1')).toBeUndefined()
  })
})
