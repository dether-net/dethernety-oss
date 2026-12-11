// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { m, CONTRIBUTIONS, deferred, node } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * A data item's holding fields as the Data holdings view edits them: buffered per item, checked before a save, and
 * saved one item at a time through the link values store, over the real stores.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'
import { useItemFieldEdits } from '../useItemFieldEdits'

const UNTIL = 'dtx_example_until'
const PERIOD = 'dtx_example_period'
const SHARE = 'dtx_example_share'
const FIELDS = [
  { key: PERIOD, schema: { type: 'string', title: 'Kept secret for', oneOf: [{ const: 'short', title: 'Up to a year' }, { const: 'long', title: 'Over a year' }] }, label: 'Example holding' },
  { key: UNTIL, schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
  { key: SHARE, schema: { type: 'number', title: 'Share', minimum: 0, maximum: 1 }, label: 'Example holding' },
]
const item = (dataItemId: string, values: Record<string, unknown> = {}, writable = true) => ({ dataItemId, classId: 'k1', values, writable })

let edits: ReturnType<typeof useItemFieldEdits>

beforeEach(async () => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockResolvedValue([])
  m.getLinkItemFieldValues.mockResolvedValue({ fields: FIELDS, items: [item('d1', { [UNTIL]: 2040 }), item('d2'), item('d3')] })
  m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
  const flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' }] as any,
    nodes: [],
  })
  await useLinkValuesStore().ensure('M1')
  await flushPromises()
  edits = useItemFieldEdits()
})

afterEach(() => {
  edits.dispose()
  vi.useRealTimers()
})

describe('buffering', () => {
  it('shows the stored value until it is edited, then the edit', () => {
    expect(edits.valueOf('d1', UNTIL)).toBe(2040)
    expect(edits.valueOf('d1', PERIOD)).toBeNull()
    edits.set('d1', UNTIL, 2050)
    expect(edits.valueOf('d1', UNTIL)).toBe(2050)
    expect(edits.changed('d1', UNTIL)).toBe(true)
    expect(edits.dirty.value).toBe(true)
    expect(edits.changedEntries.value).toEqual([{ itemId: 'd1', values: { [UNTIL]: 2050 } }])
  })

  it('is no change when a value is set back to the stored one', () => {
    edits.set('d1', UNTIL, 2050)
    edits.set('d1', UNTIL, 2040)
    expect(edits.changed('d1', UNTIL)).toBe(false)
    expect(edits.dirty.value).toBe(false)
  })

  it('takes Not set as a clear of a stored value, and as no change where none is stored', () => {
    edits.set('d1', UNTIL, null)
    expect(edits.changedEntries.value).toEqual([{ itemId: 'd1', values: { [UNTIL]: null } }])
    edits.set('d2', UNTIL, null)
    expect(edits.changed('d2', UNTIL)).toBe(false)
  })

  it('reverts one item, or all', () => {
    edits.set('d1', UNTIL, 2050)
    edits.set('d2', PERIOD, 'long')
    edits.revertItem('d1')
    expect(edits.changedEntries.value.map(e => e.itemId)).toEqual(['d2'])
    edits.clear()
    expect(edits.dirty.value).toBe(false)
  })
})

describe('checks', () => {
  it('blocks a save while a value is not one the field takes, naming the field and the item', () => {
    edits.set('d1', UNTIL, 1999)
    expect(edits.blockedReason.value).toBe('Secret until of Card must be a whole number from 2000 to 2100.')
    edits.set('d1', UNTIL, 2040.5)
    expect(edits.blockedReason.value).toBe('Secret until of Card must be a whole number from 2000 to 2100.')
    edits.set('d1', UNTIL, 'soon')
    expect(edits.blockedReason.value).toBe('Secret until of Card must be a whole number from 2000 to 2100.')
    edits.set('d1', UNTIL, 2060)
    expect(edits.blockedReason.value).toBeUndefined()
    edits.set('d2', SHARE, 1.5)
    expect(edits.blockedReason.value).toBe('Share of Mail must be a number from 0 to 1.')
    edits.set('d2', SHARE, 0.5)
    edits.set('d3', PERIOD, 'forever')
    expect(edits.blockedReason.value).toBe('Kept secret for of Logs must be one of its choices.')
    expect(edits.invalid('d3', PERIOD)).toBe(true)
    expect(edits.invalid('d2', SHARE)).toBe(false)
  })
})

describe('saving', () => {
  it('writes each changed item with only its changed fields, a clear as null, and forgets what was written', async () => {
    edits.set('d1', UNTIL, null)
    edits.set('d2', PERIOD, 'long')
    expect(await edits.save()).toBe(true)
    expect(m.setInstantiationAttributesWithStaleCount.mock.calls.map(([input]: any[]) => input)).toEqual([
      { componentId: 'd1', classId: 'k1', attributes: { [UNTIL]: null } },
      { componentId: 'd2', classId: 'k1', attributes: { [PERIOD]: 'long' } },
    ])
    expect(edits.dirty.value).toBe(false)
  })

  it('keeps a failed item\'s edits with its error, goes on past it, and answers false', async () => {
    m.setInstantiationAttributesWithStaleCount
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValueOnce({ success: true, staleFlippedCount: 0 })
    edits.set('d1', UNTIL, 2050)
    edits.set('d2', PERIOD, 'long')
    expect(await edits.save()).toBe(false)
    expect(edits.changedEntries.value.map(e => e.itemId)).toEqual(['d1'])
    expect(edits.errorOf('d1')).toBeTruthy()
    expect(edits.errorLine.value).toBe('Saved 1 of 2 items; the rest were not saved. Save again to retry.')
  })

  it('says first that the action was not done, when a save for one does not write everything', async () => {
    m.setInstantiationAttributesWithStaleCount
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValueOnce({ success: true, staleFlippedCount: 0 })
    edits.set('d1', UNTIL, 2050)
    edits.set('d2', PERIOD, 'long')
    expect(await edits.save('Close')).toBe(false)
    expect(edits.errorLine.value).toBe('Close was not done. Saved 1 of 2 items; the rest were not saved. Save again to retry.')
  })

  it('keeps an edit made while a save runs', async () => {
    const write = deferred<unknown>()
    m.setInstantiationAttributesWithStaleCount.mockReturnValueOnce(write.promise)
    edits.set('d1', UNTIL, 2050)
    const saving = edits.save()
    edits.set('d1', PERIOD, 'long')
    edits.set('d1', UNTIL, 2060)
    write.resolve({ success: true, staleFlippedCount: 0 })
    expect(await saving).toBe(true)
    expect(edits.changedEntries.value).toEqual([{ itemId: 'd1', values: { [UNTIL]: 2060, [PERIOD]: 'long' } }])
  })

  it('blocks a number that cannot be read, and never takes it as Not set', () => {
    edits.set('d1', UNTIL, Number.NaN)
    expect(edits.valueOf('d1', UNTIL)).toBeNaN()
    expect(edits.blockedReason.value).toBe('Secret until of Card must be a whole number from 2000 to 2100.')
    expect(edits.reasonOf('d1', UNTIL)).toBe('Must be a whole number from 2000 to 2100.')
  })

  it('saves nothing while a value fails its check, or while nothing changed', async () => {
    expect(await edits.save()).toBe(false)
    edits.set('d1', UNTIL, 1999)
    expect(await edits.save()).toBe(false)
    expect(m.setInstantiationAttributesWithStaleCount).not.toHaveBeenCalled()
  })

  it('runs one save at a time', async () => {
    const write = deferred<unknown>()
    m.setInstantiationAttributesWithStaleCount.mockReturnValueOnce(write.promise)
    edits.set('d1', UNTIL, 2050)
    const first = edits.save()
    expect(edits.saving.value).toBe(true)
    expect(await edits.save()).toBe(false)
    write.resolve({ success: true, staleFlippedCount: 0 })
    expect(await first).toBe(true)
    expect(edits.saving.value).toBe(false)
  })

  it('lets go of a save that does not finish in time, keeping the edits', async () => {
    vi.useFakeTimers()
    m.setInstantiationAttributesWithStaleCount.mockReturnValueOnce(new Promise(() => undefined))
    edits.set('d1', UNTIL, 2050)
    const saving = edits.save()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await saving).toBe(false)
    expect(edits.dirty.value).toBe(true)
    expect(edits.errorLine.value).toBe('The save did not finish in time. Your changes are kept; Save again to retry.')
  })
})
