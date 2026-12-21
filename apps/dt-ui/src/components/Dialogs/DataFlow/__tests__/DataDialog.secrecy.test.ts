// @vitest-environment happy-dom
/**
 * How long a data item must stay secret, on the Data dialog's General tab: a period or a last year, one clearing the
 * other; the year checked; written apart from the item's other fields, on an edit and after a create; a refusal shown
 * and the entry kept.
 *
 * Harness as DataDialog.test.ts: stores mocked directly, shallowMount, internals through the dialog's defineExpose.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'
import { SECRECY_PERIOD_FACT, SECRET_UNTIL_FACT } from '@dethernety/dt-core/protection-facts'

const DATA_ITEM = {
  id: 'd1',
  name: 'N',
  description: 'D',
  dataClass: { id: 'classA' },
  sensitivity: 'LOW',
  regulatoryFlags: [],
  origin: null,
  isCredential: null,
  secrecyPeriod: 'up_to_5y',
}

const mocks = vi.hoisted(() => ({
  flow: {
    getDataItem: vi.fn(),
    getDataClass: vi.fn().mockResolvedValue(null),
    getExposures: vi.fn().mockResolvedValue([]),
    getAttributesFromClassRelationship: vi.fn().mockResolvedValue({}),
    setInstantiationAttributesWithStaleCount: vi.fn().mockResolvedValue(1),
    updateDataItem: vi.fn().mockResolvedValue(true),
    setDataProtectionFacts: vi.fn(),
    isOperationLoading: vi.fn().mockReturnValue(false),
    createDataItem: vi.fn(),
    selectedItem: { id: 'el1' } as { id: string } | null,
    modelId: 'm1',
  },
  issue: {},
  router: { push: vi.fn() },
}))

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => mocks.flow }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => mocks.issue }))
vi.mock('vue-router', () => ({ useRouter: () => mocks.router }))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import DataDialog from '../DataDialog.vue'
import FactGuideMenu from '@/components/DataFlow/FactGuideMenu.vue'

interface Exposed {
  onSubmit: () => Promise<void>
  onClassChangeCommit: () => Promise<void>
  pendingClassId: string | null
  name: string
  sensitivity: string | null
  secrecyPeriod: string | null
  secretUntilText: string
  secretUntilError: string | null
  factsRefusal: string | null
  isDirty: boolean
  onSecrecyPeriod: (value: string | null) => void
  onSecretUntil: (value: string | null) => void
  revertPending: () => void
  secrecyOptions: { value: string, title: string }[]
}

const stubs = { 'v-hover': { template: '<div><slot :isHovering="false" :props="{}" /></div>' } }

const mountDialog = async (props: Record<string, unknown> = { show: true, action: 'edit', id: 'd1' }) => {
  // The stubs render their default slots, so the General tab's fields are there to read.
  const w = shallowMount(DataDialog, { props: props as any, global: { stubs, renderStubDefaultSlot: true } })
  await flushPromises()
  return w
}
const vm = (w: Awaited<ReturnType<typeof mountDialog>>) => w.vm as unknown as Exposed
// A field of the secrecy row, as the shallow mount renders it: an element carrying its bound attributes.
const secrecyField = (w: Awaited<ReturnType<typeof mountDialog>>, cls: 'secrecy-period' | 'secret-until') =>
  w.find(`[data-fact="secrecy"] .${cls}`)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.flow.getDataItem.mockReturnValue({ ...DATA_ITEM })
  mocks.flow.setDataProtectionFacts.mockResolvedValue({ success: true })
  mocks.flow.updateDataItem.mockResolvedValue(true)
})

describe('the item\'s secrecy fields', () => {
  it('offer the platform\'s periods in its order, Not secret first, and show what is stored', async () => {
    const w = await mountDialog()
    expect(secrecyField(w, 'secrecy-period').attributes('label')).toBe(SECRECY_PERIOD_FACT.title)
    expect(secrecyField(w, 'secret-until').attributes('label')).toBe(SECRET_UNTIL_FACT.title)
    expect(vm(w).secrecyOptions.map(item => item.title)).toEqual(SECRECY_PERIOD_FACT.values.map(v => v.title))
    expect(SECRECY_PERIOD_FACT.values[0].title).toBe('Not secret (public)')
    expect(vm(w).secrecyPeriod).toBe('up_to_5y')
    expect(vm(w).secretUntilText).toBe('')
    expect(vm(w).isDirty).toBe(false)
  })

  it('clear each other: a year clears the period, a period clears the year', async () => {
    const w = await mountDialog()
    vm(w).onSecretUntil('2040')
    expect(vm(w).secrecyPeriod).toBeNull()
    vm(w).onSecrecyPeriod('not_secret')
    expect(vm(w).secretUntilText).toBe('')
    expect(vm(w).secrecyPeriod).toBe('not_secret')
  })

  it('check the year: four digits, from 2000 to 2100', async () => {
    const w = await mountDialog()
    for (const bad of ['1999', '2101', '2040.5', 'soon', '2e3', '0x7D0', '+2040']) {
      vm(w).onSecretUntil(bad)
      expect(vm(w).secretUntilError).toBe('A year from 2000 to 2100')
    }
    vm(w).onSecretUntil('2100')
    expect(vm(w).secretUntilError).toBeNull()
  })
})

describe('the secrecy fields\' guides', () => {
  it('are the platform\'s text, then the data class\'s entry for each field, under its name', async () => {
    mocks.flow.getDataClass.mockResolvedValueOnce({
      id: 'classA',
      name: 'Contracts',
      guide: [{ option_name: 'secretUntil', option_description: 'Until the contract ends' }],
    })
    const w = await mountDialog()
    const [period, until] = w.findAllComponents(FactGuideMenu)
    const shown = (menu: typeof period) => (menu.props('layers') as { heading: string | null }[]).map(layer => layer.heading)
    expect(period.props('title')).toBe(SECRECY_PERIOD_FACT.title)
    expect(shown(period)).toEqual([null])
    expect(until.props('title')).toBe(SECRET_UNTIL_FACT.title)
    expect(shown(until)).toEqual([null, 'For Contracts'])
  })
})

describe('saving the secrecy', () => {
  it('writes only it when only it changed, after nothing else, and the form reads clean', async () => {
    const w = await mountDialog()
    vm(w).onSecretUntil('2040')
    await vm(w).onSubmit()
    expect(mocks.flow.updateDataItem).not.toHaveBeenCalled()
    expect(mocks.flow.setDataProtectionFacts).toHaveBeenCalledWith({ dataItemId: 'd1', secrecyPeriod: null, secretUntil: 2040 })
    expect(vm(w).isDirty).toBe(false)
    expect(w.emitted('update:snackBar')).toEqual([[{ show: true, message: 'Data entity updated successfully', color: 'success' }]])
  })

  it('writes it after the item\'s other fields', async () => {
    const order: string[] = []
    mocks.flow.updateDataItem.mockImplementation(async () => { order.push('item'); return true })
    mocks.flow.setDataProtectionFacts.mockImplementation(async () => { order.push('facts'); return { success: true } })
    const w = await mountDialog()
    vm(w).sensitivity = 'HIGH'
    vm(w).onSecrecyPeriod('not_secret')
    await vm(w).onSubmit()
    expect(order).toEqual(['item', 'facts'])
    expect(mocks.flow.setDataProtectionFacts).toHaveBeenCalledWith({ dataItemId: 'd1', secrecyPeriod: 'not_secret', secretUntil: null })
    expect(w.emitted('update:snackBar')).toEqual([[{ show: true, message: 'Data entity updated successfully', color: 'success' }]])
  })

  it('says nothing was updated when only it changed and the write is refused', async () => {
    mocks.flow.setDataProtectionFacts.mockResolvedValueOnce({ success: false, errorCode: 'OUT_OF_RANGE', errorMessage: 'No' })
    const w = await mountDialog()
    vm(w).onSecretUntil('2040')
    await vm(w).onSubmit()
    expect(w.emitted('update:snackBar')).toBeUndefined()
  })

  it('is not written when it did not change', async () => {
    const w = await mountDialog()
    vm(w).sensitivity = 'HIGH'
    await vm(w).onSubmit()
    expect(mocks.flow.updateDataItem).toHaveBeenCalledTimes(1)
    expect(mocks.flow.setDataProtectionFacts).not.toHaveBeenCalled()
  })

  it('shows a refusal under the fields and keeps the entry', async () => {
    mocks.flow.setDataProtectionFacts.mockResolvedValueOnce({ success: false, errorCode: 'OUT_OF_RANGE', errorMessage: 'From 2000 to 2100' })
    const w = await mountDialog()
    vm(w).onSecretUntil('2040')
    await vm(w).onSubmit()
    expect(vm(w).factsRefusal).toBe('From 2000 to 2100')
    await flushPromises()
    const refusal = w.find('.facts-refusal')
    expect(refusal.attributes('role')).toBe('alert')
    // Each field keeps its own hint and messages linked (`<id>-messages`, as the field names them), then the refusal.
    for (const cls of ['secret-until', 'secrecy-period'] as const) {
      const field = secrecyField(w, cls)
      expect(field.attributes('id')).toBeTruthy()
      expect(field.attributes('aria-describedby')).toBe(`${field.attributes('id')}-messages ${refusal.attributes('id')}`)
    }
    expect(vm(w).secretUntilText).toBe('2040')
    expect(vm(w).isDirty).toBe(true)
  })

  // Save is disabled while the year is out of range; a class change saves the item without it.
  it('does not send a year out of range when a class change saves the item, and saves the class', async () => {
    const w = await mountDialog()
    vm(w).onSecretUntil('1990')
    vm(w).pendingClassId = 'classB'
    await vm(w).onClassChangeCommit()
    expect(mocks.flow.updateDataItem).toHaveBeenCalledWith(expect.objectContaining({ dataItemId: 'd1', classId: 'classB' }))
    expect(mocks.flow.setDataProtectionFacts).not.toHaveBeenCalled()
    expect(vm(w).secretUntilError).not.toBeNull()
  })

  it('comes back as stored on Revert', async () => {
    const w = await mountDialog()
    vm(w).onSecretUntil('2040')
    vm(w).revertPending()
    expect(vm(w).secrecyPeriod).toBe('up_to_5y')
    expect(vm(w).secretUntilText).toBe('')
    expect(vm(w).isDirty).toBe(false)
  })
})

describe('the secrecy on a new item', () => {
  const created = { id: 'd9', name: 'New', description: '', dataClass: null }

  it('is written once the item exists', async () => {
    mocks.flow.createDataItem.mockResolvedValueOnce(created)
    mocks.flow.getDataItem.mockImplementation(({ dataItemId }: { dataItemId: string }) =>
      (dataItemId === 'd9' ? { ...created, secrecyPeriod: 'up_to_1y' } : undefined))
    const w = await mountDialog({ show: true, action: 'create', id: null })
    vm(w).name = 'New'
    vm(w).onSecrecyPeriod('up_to_1y')
    await vm(w).onSubmit()
    expect(mocks.flow.createDataItem).toHaveBeenCalledTimes(1)
    expect(mocks.flow.setDataProtectionFacts).toHaveBeenCalledWith({ dataItemId: 'd9', secrecyPeriod: 'up_to_1y', secretUntil: null })
    expect(vm(w).secrecyPeriod).toBe('up_to_1y')
  })

  it('is put back in the form after the refresh, with the refusal, when the write is refused', async () => {
    mocks.flow.createDataItem.mockResolvedValueOnce(created)
    mocks.flow.getDataItem.mockImplementation(({ dataItemId }: { dataItemId: string }) => (dataItemId === 'd9' ? { ...created } : undefined))
    mocks.flow.setDataProtectionFacts.mockResolvedValueOnce({ success: false, errorCode: 'NOT_FOUND', errorMessage: 'No such item' })
    const w = await mountDialog({ show: true, action: 'create', id: null })
    vm(w).name = 'New'
    vm(w).onSecretUntil('2050')
    await vm(w).onSubmit()
    expect(vm(w).factsRefusal).toBe('No such item')
    expect(vm(w).secretUntilText).toBe('2050')
    expect(vm(w).isDirty).toBe(true)
  })

  it('is not written when nothing was entered', async () => {
    mocks.flow.createDataItem.mockResolvedValueOnce(created)
    mocks.flow.getDataItem.mockImplementation(({ dataItemId }: { dataItemId: string }) => (dataItemId === 'd9' ? { ...created } : undefined))
    const w = await mountDialog({ show: true, action: 'create', id: null })
    vm(w).name = 'New'
    await vm(w).onSubmit()
    expect(mocks.flow.setDataProtectionFacts).not.toHaveBeenCalled()
  })
})
