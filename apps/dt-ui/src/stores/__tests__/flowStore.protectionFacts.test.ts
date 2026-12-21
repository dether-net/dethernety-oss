// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

/**
 * The item's secrecy, written through its own mutation: what the flow store shows after a write, a refusal and a failure,
 * and that another save of the item keeps it.
 */

import { m, node } from '@/components/DataFlow/__tests__/linkValuesHarness'

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useFlowStore } from '@/stores/flowStore'

let flow: ReturnType<typeof useFlowStore>

const item = (id = 'd1') => flow.dataItems.find(d => d.id === id) as any

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    nodes: [node('P1', 'PROCESS', 'Payments', []), node('S1', 'STORE', 'Ledger', ['d1'])] as any,
    edges: [{ id: 'F1', source: 'P1', target: 'S1', label: 'Write', data: { description: '', dataItems: ['d1'] } }] as any,
    dataItems: [{ id: 'd1', name: 'Card', description: '', secrecyPeriod: 'up_to_5y' }] as any,
  })
})

describe('the item\'s secrecy', () => {
  it('sends a period with the year cleared, and the item shows both', async () => {
    m.setDataProtectionFacts.mockResolvedValueOnce({ success: true })
    expect((await flow.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'not_secret', secretUntil: null })).success).toBe(true)
    expect(m.setDataProtectionFacts).toHaveBeenCalledWith({ dataItemId: 'd1', secrecyPeriod: 'not_secret', secretUntil: null })
    expect(item()).toMatchObject({ secrecyPeriod: 'not_secret', secretUntil: null })
  })

  it('sends a year with the period cleared', async () => {
    m.setDataProtectionFacts.mockResolvedValueOnce({ success: true })
    await flow.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_5y', secretUntil: 2040 })
    expect(m.setDataProtectionFacts).toHaveBeenCalledWith({ dataItemId: 'd1', secrecyPeriod: null, secretUntil: 2040 })
    expect(item()).toMatchObject({ secrecyPeriod: null, secretUntil: 2040 })
  })

  it('stays as it was when the platform refuses it', async () => {
    m.setDataProtectionFacts.mockResolvedValueOnce({ success: false, errorCode: 'OUT_OF_RANGE', errorMessage: 'From 2000 to 2100' })
    expect((await flow.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: null, secretUntil: 2200 })).errorCode).toBe('OUT_OF_RANGE')
    expect(item()).toMatchObject({ secrecyPeriod: 'up_to_5y' })
    expect(item().secretUntil).toBeUndefined()
  })

  it('stays as it was when the write fails', async () => {
    m.setDataProtectionFacts.mockRejectedValueOnce(new Error('down'))
    expect((await flow.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: null, secretUntil: null })).success).toBe(false)
    expect(item().secrecyPeriod).toBe('up_to_5y')
  })

  it('is kept when the item\'s other fields are saved and the answer does not carry it', async () => {
    m.updateDataItem.mockResolvedValueOnce({ dataItem: { id: 'd1', name: 'Cards', description: '' }, residualOk: true })
    expect(await flow.updateDataItem({ dataItemId: 'd1', name: 'Cards' })).toBe(true)
    expect(item()).toMatchObject({ name: 'Cards', secrecyPeriod: 'up_to_5y' })
  })

  it('takes the answer\'s value when it carries one', async () => {
    m.updateDataItem.mockResolvedValueOnce({ dataItem: { id: 'd1', name: 'Card', description: '', secrecyPeriod: null }, residualOk: true })
    await flow.updateDataItem({ dataItemId: 'd1', name: 'Card' })
    expect(item().secrecyPeriod).toBeNull()
  })

  it('is kept when a holder\'s save brings the item back without it', async () => {
    m.updateComponent.mockResolvedValueOnce({
      ...flow.nodes.find(n => n.id === 'S1'), id: 'S1', name: 'Ledger', dataItems: [{ id: 'd1', name: 'Card', description: '' }],
    })
    await flow.updateNode({ nodeId: 'S1', updates: { data: { label: 'Books' } } })
    expect(item().secrecyPeriod).toBe('up_to_5y')
  })
})

describe('findings about an item on its holders', () => {
  it('are read in one call for the item', async () => {
    const row = { id: 'x1', name: 'Readable copy', heldData: true, holder: { id: 'S1', name: 'Ledger' } }
    m.getHeldExposuresAbout.mockResolvedValueOnce([row])
    expect(await flow.getExposuresAboutItem({ dataItemId: 'd1' })).toEqual([row])
    expect(m.getHeldExposuresAbout).toHaveBeenCalledWith({ dataItemId: 'd1' })
  })

  it('throw when the read fails', async () => {
    m.getHeldExposuresAbout.mockRejectedValueOnce(new Error('down'))
    await expect(flow.getExposuresAboutItem({ dataItemId: 'd1' })).rejects.toThrow('down')
  })
})
