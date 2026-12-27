// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'

/**
 * The Zoning overview saves a boundary's zone and role without the settings window. The Zoning tab of that boundary,
 * selected all along, takes what was saved, so that its own next save does not write the old zone back.
 */

const store = reactive<Record<string, any>>({
  selectedItem: null,
  modelId: 'model-1',
  defaultBoundary: null,
  defaultBoundaryId: 'root',
  controls: [],
  edges: [],
  dataItems: [],
  isOperationLoading: () => false,
  isPendingNode: () => false,
  allBoundaries: () => [store.selectedItem],
  setSelectedItem: vi.fn(({ item }: { item: unknown }) => { store.selectedItem = item }),
  getExposures: vi.fn().mockResolvedValue([]),
  getBoundaryClass: vi.fn().mockResolvedValue(null),
  getBoundaryRepresentedModel: vi.fn().mockResolvedValue(null),
  updateNode: vi.fn(),
})

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => store }))
vi.mock('@/stores/linkValuesStore', async () => (await import('./linkValuesHarness')).inertLinkValuesStore())
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }),
}))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import SettingsWindow from '../SettingsWindow.vue'

/** The store's own way to change an element: a new object under the same id. */
const saveElsewhere = (data: object) => {
  store.selectedItem = { ...store.selectedItem, data: { ...store.selectedItem.data, ...data } }
}
const mountWindow = async () => {
  const w = mount(SettingsWindow, { props: { freshlyCreatedId: null }, shallow: true, global: { stubs: { teleport: true } } })
  await flushPromises()
  return w.vm as any
}
/** What the tab hands over when a person edits a field. */
const edit = async (vm: any, change: object) => {
  vm.onPendingZoningUpdate({ ...vm.pendingZoning, ...change })
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  store.selectedItem = {
    id: 'b1', type: 'BOUNDARY', position: { x: 0, y: 0 },
    data: { label: 'Data tier', zone: 'INTERNAL', planes: [], domains: [], conduits: [], controls: [], dataItems: [] },
  }
  store.updateNode.mockImplementation(async ({ updates }: any) => {
    saveElsewhere(updates.data)
    return true
  })
})

describe('the Zoning tab after the overview saved its boundary', () => {
  it('shows the zone and the role that were saved', async () => {
    const vm = await mountWindow()
    saveElsewhere({ zone: 'RESTRICTED', planes: ['WORKLOAD'] })
    await flushPromises()
    expect(vm.pendingZoning).toMatchObject({ zone: 'RESTRICTED', planes: ['WORKLOAD'] })
  })

  it('keeps its own unsaved edit, and does not write the old zone back with it', async () => {
    const vm = await mountWindow()
    await edit(vm, { domains: ['pci'] })
    saveElsewhere({ zone: 'RESTRICTED' })
    await flushPromises()
    expect(vm.pendingZoning).toMatchObject({ zone: 'RESTRICTED', domains: ['pci'] })
    await vm.saveZoning()
    expect(store.updateNode.mock.calls[0][0].updates.data).toMatchObject({ zone: 'RESTRICTED', domains: ['pci'] })
  })

  it('keeps a zone that was edited in the tab', async () => {
    const vm = await mountWindow()
    await edit(vm, { zone: 'PUBLIC' })
    saveElsewhere({ zone: 'RESTRICTED', planes: ['WORKLOAD'] })
    await flushPromises()
    expect(vm.pendingZoning).toMatchObject({ zone: 'PUBLIC', planes: ['WORKLOAD'] })
  })

  it('takes the channels saved elsewhere into its unsaved ones, and keeps its own', async () => {
    const channel = (peerId: string, justification?: string) => ({ peerId, direction: 'OUTBOUND', justification })
    store.selectedItem.data.conduits = [channel('gone'), channel('kept'), channel('reworded', 'old'), channel('mine', 'old')]
    const vm = await mountWindow()
    await edit(vm, { conduits: [channel('gone'), channel('kept'), channel('reworded', 'old'), channel('mine', 'edited'), channel('new here')] })
    saveElsewhere({ conduits: [channel('kept'), channel('reworded', 'new'), channel('mine', 'other'), channel('new there')] })
    await flushPromises()
    expect(vm.pendingZoning.conduits).toEqual([
      channel('kept'), channel('reworded', 'new'), channel('mine', 'edited'), channel('new here'), channel('new there'),
    ])
  })

  it('keeps its edits when its own save fails and the stored ones come back', async () => {
    const vm = await mountWindow()
    const mine = { zone: 'PUBLIC', conduits: [{ peerId: 'b1', direction: 'OUTBOUND' }] }
    await edit(vm, mine)
    // As the store does: shown at once, and taken back when the server refuses.
    store.updateNode.mockImplementation(async ({ updates }: any) => {
      const before = store.selectedItem.data
      saveElsewhere(updates.data)
      await flushPromises()
      saveElsewhere(before)
      return false
    })
    expect(await vm.saveZoning()).toBe(false)
    await flushPromises()
    expect(vm.pendingZoning).toMatchObject(mine)
    expect(vm.dirtyTabs.has('zoning')).toBe(true)
  })

  it('leaves its own save with nothing unsaved', async () => {
    const vm = await mountWindow()
    await edit(vm, { zone: 'PUBLIC', domains: ['pci'] })
    await vm.saveZoning()
    await flushPromises()
    expect(vm.dirtyTabs.has('zoning')).toBe(false)
    expect(vm.pendingZoning).toMatchObject({ zone: 'PUBLIC', domains: ['pci'] })
  })
})
