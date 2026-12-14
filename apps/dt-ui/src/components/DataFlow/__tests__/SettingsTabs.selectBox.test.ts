// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { VDataTable } from 'vuetify/components/VDataTable'
import { VCheckboxBtn } from 'vuetify/components/VCheckbox'
import { m, node } from './linkValuesHarness'

/**
 * The Data and Controls tabs' row boxes, in Vuetify's own table: a box shows whether the element holds the row, and
 * nothing else. An untick only asks to remove; until the element's list changes, the box stays ticked, so a cancelled
 * question leaves it as it was.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/stores/issueStore', () => ({
  useIssueStore: () => reactive({ issueClasses: [], setIssueDataClipboard: vi.fn() }),
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }),
}))
vi.mock('@/components/Dialogs/DataFlow/DataDialog.vue', () => ({ default: { name: 'DataDialog', render: () => null } }))
vi.mock('@/components/Dialogs/Control/ControlDialog.vue', () => ({ default: { name: 'ControlDialog', render: () => null } }))
vi.mock('@/components/Dialogs/Browser/ContentSelectDialog.vue', () => ({ default: { name: 'ContentSelectDialog', render: () => null } }))

import SettingsDataTab from '../SettingsTabs/SettingsDataTab.vue'
import SettingsControlsTab from '../SettingsTabs/SettingsControlsTab.vue'
import { useFlowStore } from '@/stores/flowStore'

const vuetify = createVuetify({ components: { VDataTable, VCheckboxBtn } })

let wrapper: VueWrapper | null = null

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue([])
  m.getLinkValues.mockResolvedValue([])
  useFlowStore().$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card', description: '' },
      { id: 'd2', name: 'Mail', description: '' },
      { id: 'd3', name: 'Logs', description: '' },
    ] as any,
    nodes: [node('P1', 'PROCESS', 'Payments', ['d1', 'd2', 'd3'])] as any,
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const TABS = [
  {
    tab: 'Data',
    mountTab: (ids: string[]) => mount(SettingsDataTab, {
      props: { selectedItem: useFlowStore().nodes[0] as any, selectedDataItemIds: ids },
      global: { plugins: [vuetify] },
      attachTo: document.body,
    }),
    list: 'selectedDataItemIds',
    ids: ['d1', 'd2', 'd3'],
  },
  {
    tab: 'Controls',
    mountTab: (ids: string[]) => mount(SettingsControlsTab, {
      props: {
        selectedItem: { id: 'P1' },
        selectedControlIds: ids,
        controls: [
          { id: 'c1', name: 'Firewall', description: '', controlClasses: [] },
          { id: 'c2', name: 'Backups', description: '', controlClasses: [] },
          { id: 'c3', name: 'Logging', description: '', controlClasses: [] },
        ] as any,
      },
      global: { plugins: [vuetify] },
      attachTo: document.body,
    }),
    list: 'selectedControlIds',
    ids: ['c1', 'c2', 'c3'],
  },
]

/** The row boxes, in the table's order: the header's select-all box is not one of them. */
const rowBoxes = (w: VueWrapper) => w.findAll<HTMLInputElement>('tbody input[type="checkbox"]')

describe.each(TABS)('the $tab tab’s row boxes', ({ mountTab, list, ids }) => {
  it('stay ticked while an untick only asks, as a cancelled question leaves them', async () => {
    wrapper = mountTab(ids)
    await flushPromises()
    const box = rowBoxes(wrapper)[0]
    expect(box.element.checked).toBe(true)

    await box.trigger('click')
    await flushPromises()
    expect(wrapper.emitted(`update:${list}`)).toEqual([[ids.slice(1)]])
    // The element's list is unchanged: the question is open, or was cancelled.
    expect(rowBoxes(wrapper)[0].element.checked).toBe(true)
    // What is seen: Vuetify marks a ticked box's control, and draws its icon, from the same state.
    expect(wrapper.findAll('tbody .v-selection-control')[0].classes()).toContain('v-selection-control--dirty')
  })

  it('untick once the element’s list no longer holds the row', async () => {
    wrapper = mountTab(ids)
    await flushPromises()
    await wrapper.setProps({ [list]: [ids[1]] })
    await flushPromises()
    expect(rowBoxes(wrapper).map(box => box.element.checked)).toEqual([false, true, false])
  })

  it('tick a range with a shift-click, from the box last clicked', async () => {
    wrapper = mountTab([])
    await flushPromises()
    await rowBoxes(wrapper)[0].trigger('click')
    await flushPromises()
    expect(wrapper.emitted(`update:${list}`)).toEqual([[[ids[0]]]])
    await wrapper.setProps({ [list]: [ids[0]] })
    await flushPromises()

    await rowBoxes(wrapper)[2].trigger('click', { shiftKey: true })
    await flushPromises()
    expect(wrapper.emitted(`update:${list}`)!.at(-1)).toEqual([ids])
  })

  it('untick a range with a shift-click, which only asks: every box stays ticked', async () => {
    wrapper = mountTab(ids)
    await flushPromises()
    // The first untick asks; the question is cancelled, so the list is as it was.
    await rowBoxes(wrapper)[0].trigger('click')
    await flushPromises()

    await rowBoxes(wrapper)[2].trigger('click', { shiftKey: true })
    await flushPromises()
    expect(wrapper.emitted(`update:${list}`)!.at(-1)).toEqual([[]])
    expect(rowBoxes(wrapper).map(box => box.element.checked)).toEqual([true, true, true])
  })
})
