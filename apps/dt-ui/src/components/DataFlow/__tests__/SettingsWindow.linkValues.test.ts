// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, provide, reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { m, CONTRIBUTIONS, LEVEL, MODE, link, node, deferred, datePlugin, dialogStubs, VBtnStub, VTooltipStub } from './linkValuesHarness'

/**
 * The panel's side of link values, over the real stores: the count on the Data tab, the untick confirm naming every
 * removed item, and the request for the expanded view. Only the count and the confirm render among its children.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/stores/issueStore', () => ({
  useIssueStore: () => reactive({ issueClasses: [], setIssueDataClipboard: vi.fn() }),
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    currentRoute: { value: { path: '/dataflow', query: {} } },
    afterEach: () => () => {},
    onError: () => () => {},
  }),
}))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import SettingsWindow from '../SettingsWindow.vue'
import { BACK_FOCUS } from '@/utils/editorLink'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let server: unknown[] = []
let wrapper: VueWrapper | null = null

// The writer is sent only the edited paths; the answer is the whole element.
const serverComponent = (updatedNode: any) => {
  const held: any = flow.nodes.find(n => n.id === updatedNode.id)
  const data = { ...held.data, ...updatedNode.data }
  return {
    id: held.id,
    name: data.label,
    type: held.type,
    description: data.description,
    positionX: held.position.x,
    positionY: held.position.y,
    parentBoundary: null,
    controls: (data.controls ?? []).map((id: string) => ({ id })),
    dataItems: (data.dataItems ?? []).map((id: string) => ({ id })),
  }
}

const mountPanel = async (props: Record<string, unknown> = {}) => {
  wrapper = mount(SettingsWindow, {
    props: { freshlyCreatedId: null, ...props },
    shallow: true,
    attachTo: document.body,
    global: {
      stubs: {
        teleport: true,
        VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
        LinkGapCount: false,
        ConfirmUnlinkDataDialog: false,
        VBtn: VBtnStub,
        VTooltip: VTooltipStub,
      },
    },
  })
  await flushPromises()
  return wrapper
}

const names = (w: VueWrapper) => [
  ...w.findAll('.unlink-item').map(item => item.find('span').text()),
  w.find('.unlink-without').exists() ? w.find('.unlink-without').text() : '',
]

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  server = [link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })]
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockImplementation(async (_model: string, holderId?: string) =>
    (holderId ? server.filter((l: any) => l.holderId === holderId) : server))
  m.updateComponent.mockImplementation(async ({ updatedNode }: any) => serverComponent(updatedNode))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' }, { id: 'd4', name: 'Keys' }] as any,
    nodes: [node('P1', 'PROCESS', 'Payments', ['d1', 'd2', 'd3'])] as any,
  })
  flow.setSelectedItem({ item: flow.nodes[0] })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('the count on the Data tab', () => {
  it('reads the values as the panel opens, and shows the items not recorded as text, with nothing to focus in the tab', async () => {
    const w = await mountPanel()
    expect(m.getLinkValues).toHaveBeenCalledWith('M1')
    const count = w.find('.link-gap-count')
    expect(count.element.tagName).toBe('SPAN')
    expect(count.text()).toContain('(2)')
    expect(count.attributes('aria-label')).toBe('2 not recorded')
    // A role that allows a name, so the label is read.
    expect(count.attributes('role')).toBe('img')
    const tab = w.findAll('v-tab').find(t => t.find('.link-gap-count').exists())!
    expect(tab.findAll('button, a, input, select, textarea, [tabindex]')).toHaveLength(0)
  })
})

describe('an untick', () => {
  it('names every removed item, from two rows', async () => {
    const w = await mountPanel()
    ;(w.vm as any).updateSelectedDataItemIds(['d3'])
    await flushPromises()
    expect(names(w)).toEqual(['Card', "'Mail' · no recorded values"])
  })

  it("names every removed item, from a page's header checkbox", async () => {
    const w = await mountPanel()
    ;(w.vm as any).updateSelectedDataItemIds([])
    await flushPromises()
    expect(names(w)).toEqual(['Card', "'Mail', 'Logs' · no recorded values"])
  })

  it("reads the holder's values again as the confirm opens", async () => {
    const w = await mountPanel()
    m.getLinkValues.mockClear()
    ;(w.vm as any).updateSelectedDataItemIds(['d2', 'd3'])
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenCalledWith('M1', 'P1')
  })

  it('saves nothing and restores the ticks when cancelled', async () => {
    const w = await mountPanel()
    ;(w.vm as any).updateSelectedDataItemIds(['d3'])
    await flushPromises()
    await w.find('.unlink-cancel').trigger('click')
    await flushPromises()
    expect(m.updateComponent).not.toHaveBeenCalled()
    expect(flow.selectedItem?.data?.dataItems).toEqual(['d1', 'd2', 'd3'])
    expect(w.find('.unlink-confirm').exists()).toBe(false)
  })

  it('saves the shortened list once confirmed, and the removed links lose their values', async () => {
    const w = await mountPanel()
    ;(w.vm as any).updateSelectedDataItemIds(['d3'])
    await flushPromises()
    await w.find('.unlink-confirm').trigger('click')
    await flushPromises()
    expect(m.updateComponent.mock.calls.at(-1)![0].updatedNode.data.dataItems).toEqual(['d3'])
    expect(store.linkValue('P1', 'd1')).toBeUndefined()
  })

  it('saves a pure add at once, with no confirm', async () => {
    const w = await mountPanel()
    ;(w.vm as any).updateSelectedDataItemIds(['d1', 'd2', 'd3', 'd4'])
    await flushPromises()
    expect(m.updateComponent).toHaveBeenCalledTimes(1)
    expect(w.find('.unlink-confirm').exists()).toBe(false)
  })
})

describe('the expanded view', () => {
  it('records the Data tab asking for it', async () => {
    const w = await mountPanel()
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { itemId: 'd1' })
    await flushPromises()
    expect((w.vm as any).linkValuesRequest).toEqual({ itemId: 'd1' })
  })

  it('opens on the request, with its holder, item and filter, and closes', async () => {
    const w = await mountPanel()
    expect(w.findComponent({ name: 'LinkValuesDialog' }).exists()).toBe(false)
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { filter: 'not-recorded', opener: { kind: 'gap' } })
    await flushPromises()
    const dialog = w.findComponent({ name: 'LinkValuesDialog' })
    expect(dialog.exists()).toBe(true)
    expect(dialog.props('holder')).toMatchObject({ id: 'P1' })
    expect(dialog.props('initialFilter')).toBe('not-recorded')
    expect(dialog.props('opener')).toBe('gap')
    dialog.vm.$emit('close')
    await flushPromises()
    expect(w.findComponent({ name: 'LinkValuesDialog' }).exists()).toBe(false)
  })

  it('closes when a flow is followed in it, and passes the flow on; its tab then takes focus', async () => {
    const w = await mountPanel()
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { opener: { kind: 'expand' } })
    await flushPromises()
    w.findComponent({ name: 'LinkValuesDialog' }).vm.$emit('open-flow', 'F1')
    await flushPromises()
    expect(w.findComponent({ name: 'LinkValuesDialog' }).exists()).toBe(false)
    expect(w.emitted('open-flow')).toEqual([['F1']])
    flow.setSelectedItem({ item: { id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: { dataItems: [] } } as any })
    const tab = w.find('[data-settings-tab="attributes"]')
    tab.element.setAttribute('tabindex', '-1')
    await w.setProps({ requestedTab: 'attributes', requestedTabElement: 'F1' })
    await flushPromises()
    expect((w.vm as any).tab).toBe('attributes')
    expect(document.activeElement).toBe(tab.element)
  })

  it('passes a cell request on as the item and the field', async () => {
    const w = await mountPanel()
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { itemId: 'd2', opener: { kind: 'cell', key: MODE } })
    await flushPromises()
    const dialog = w.findComponent({ name: 'LinkValuesDialog' })
    expect(dialog.props('initialItemId')).toBe('d2')
    expect(dialog.props('initialKey')).toBe(MODE)
    expect(dialog.props('opener')).toBe('cell')
  })

  it('keeps the holder it opened with when the selection changes', async () => {
    flow.$patch({ nodes: [...flow.nodes, node('S9', 'STORE', 'Vault', [])] as any })
    const w = await mountPanel()
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { opener: { kind: 'expand' } })
    await flushPromises()
    flow.setSelectedItem({ item: flow.nodes.find(n => n.id === 'S9')! })
    await flushPromises()
    expect(w.findComponent({ name: 'LinkValuesDialog' }).props('holder')).toMatchObject({ id: 'P1' })
  })

  it('opens on the item from a finding about held data on the Exposures tab, which a holder offers', async () => {
    const w = await mountPanel()
    const exposures = w.findComponent({ name: 'SettingsExposuresTab' })
    expect(exposures.props('recordHoldings')).toBe(true)
    exposures.vm.$emit('open-holding', { itemId: 'd2', holderId: 'P1' })
    await flushPromises()
    const dialog = w.findComponent({ name: 'LinkValuesDialog' })
    expect(dialog.props('holder')).toMatchObject({ id: 'P1' })
    expect(dialog.props('initialItemId')).toBe('d2')
    expect(dialog.props('opener')).toBe('expand')
  })

  it('opens on the question a finding names', async () => {
    const w = await mountPanel()
    w.findComponent({ name: 'SettingsExposuresTab' }).vm.$emit('open-holding', { itemId: 'd2', holderId: 'P1', key: MODE })
    await flushPromises()
    expect(w.findComponent({ name: 'LinkValuesDialog' }).props()).toMatchObject({ initialItemId: 'd2', initialKey: MODE, opener: 'expand' })
  })

  it('opens nothing for a holding on another element', async () => {
    const w = await mountPanel()
    w.findComponent({ name: 'SettingsExposuresTab' }).vm.$emit('open-holding', { itemId: 'd2', holderId: 'S9' })
    await flushPromises()
    expect(w.findComponent({ name: 'LinkValuesDialog' }).exists()).toBe(false)
  })
})

describe('a link onto a holder’s Data tab', () => {
  const BACK = { to: { name: 'analysisresults', query: { id: 'a1' } }, path: '/analysisresults?id=a1', title: 'Analysis Results' }
  const dataTab = (w: VueWrapper) => w.findComponent({ name: 'SettingsDataTab' })
  const ack = async (w: VueWrapper) => {
    dataTab(w).vm.$emit('request-applied')
    await flushPromises()
  }
  const dialog = (w: VueWrapper) => w.findComponent({ name: 'LinkValuesDialog' })
  // What a link's landing says goes up on its own, so the editor can put it beside the way back.
  const messages = (w: VueWrapper) => (w.emitted('link-message') ?? []).map(([text]: any[]) => text)
  const carried = (w: VueWrapper) => (w.emitted('back-carried') ?? []).map(([on]: any[]) => on)

  beforeEach(() => {
    flow.$patch({ nodes: [...flow.nodes, node('S9', 'STORE', 'Vault', ['d4'])] as any })
  })

  it('opens the Data tab and hands it the request, for the holder it names', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'P1', filter: 'own', itemId: 'd2' } })
    expect((w.vm as any).tab).toBe('data')
    expect(dataTab(w).props('request')).toMatchObject({ filter: 'own', itemId: 'd2' })
    expect(w.emitted('requested-data-applied')).toHaveLength(1)
    await ack(w)
    expect(dataTab(w).props('request')).toBeFalsy()
  })

  it('applies nothing to another element, and drops the request', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'S9', filter: 'own' } })
    expect((w.vm as any).tab).toBe('general')
    expect(dataTab(w).props('request')).toBeFalsy()
    expect(w.emitted('requested-data-applied')).toHaveLength(1)
  })

  it('waits while unsaved edits ask before the holder is selected, and applies after Discard', async () => {
    const w = await mountPanel()
    ;(w.vm as any).markDirty('general')
    // As the editor does it: the request and the selection in the same tick.
    void w.setProps({ requestedData: { holderId: 'S9', filter: 'own', itemId: 'd4' } })
    flow.setSelectedItem({ item: flow.nodes.find(n => n.id === 'S9')! })
    await flushPromises()
    expect(flow.selectedItem?.id).toBe('P1')
    expect((w.vm as any).tab).toBe('general')
    expect(w.emitted('requested-data-applied')).toBeUndefined()
    ;(w.vm as any).onDiscardConfirmed()
    await flushPromises()
    expect(flow.selectedItem?.id).toBe('S9')
    expect((w.vm as any).tab).toBe('data')
    expect(dataTab(w).props('request')).toMatchObject({ itemId: 'd4' })
    expect(w.emitted('requested-data-applied')).toHaveLength(1)
  })

  it('drops the waiting request when the person keeps editing', async () => {
    const w = await mountPanel()
    ;(w.vm as any).markDirty('general')
    void w.setProps({ requestedData: { holderId: 'S9', filter: 'own' } })
    flow.setSelectedItem({ item: flow.nodes.find(n => n.id === 'S9')! })
    await flushPromises()
    ;(w.vm as any).onDiscardCanceled()
    await flushPromises()
    expect((w.vm as any).tab).toBe('general')
    expect(w.emitted('requested-data-applied')).toHaveLength(1)
  })

  it('hands the Data tab a new request for a second, identical link', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'P1', filter: 'own', itemId: 'd2' } })
    const first = dataTab(w).props('request')
    await ack(w)
    await w.setProps({ requestedData: null })
    await w.setProps({ requestedData: { holderId: 'P1', filter: 'own', itemId: 'd2' } })
    await flushPromises()
    const second = dataTab(w).props('request')
    expect(second).toMatchObject({ filter: 'own', itemId: 'd2' })
    expect(second).not.toBe(first)
  })

  it('opens the expanded view once the tab has landed, on the item, with the way back, and its row to return to', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'P1', itemId: 'd1', linkItem: 'd1', back: BACK } })
    expect(dialog(w).exists()).toBe(false)
    await ack(w)
    expect(dialog(w).props()).toMatchObject({ initialItemId: 'd1', back: BACK, opener: 'cell', initialKey: store.columnsFor(flow.nodes[0])[0].key })
    expect(carried(w)).toEqual([true])
    dialog(w).vm.$emit('close')
    await flushPromises()
    expect(carried(w)).toEqual([true, false])
  })

  it('says nothing of the way back for an expanded view opened without one', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'P1', itemId: 'd1', linkItem: 'd1' } })
    await ack(w)
    expect(dialog(w).exists()).toBe(true)
    expect(carried(w)).toEqual([])
  })

  it('opens nothing and carries no way back for a request about another holder', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'S9', itemId: 'd4', linkItem: 'd4', back: BACK } })
    await flushPromises()
    expect(dialog(w).exists()).toBe(false)
    expect(carried(w)).toEqual([])
    expect(w.emitted('requested-data-applied')).toHaveLength(1)
  })

  it('passes a leave the expanded view starts up to the editor', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'P1', itemId: 'd1', linkItem: 'd1', back: BACK } })
    await ack(w)
    dialog(w).vm.$emit('leave')
    expect(w.emitted('link-leave')).toHaveLength(1)
  })

  it('opens the expanded view filtered', async () => {
    const w = await mountPanel({ requestedData: { holderId: 'P1', linkFilter: 'not-recorded' } })
    await ack(w)
    expect(dialog(w).props()).toMatchObject({ initialFilter: 'not-recorded', opener: 'expand' })
  })

  it('waits for the link fields to load before it opens the expanded view', async () => {
    const answer = deferred<any>()
    m.getLinkFieldContributions.mockReturnValue(answer.promise)
    const w = await mountPanel({ requestedData: { holderId: 'P1', linkItem: 'd1', itemId: 'd1' } })
    await ack(w)
    expect(dialog(w).exists()).toBe(false)
    answer.resolve(CONTRIBUTIONS)
    await flushPromises()
    expect(dialog(w).exists()).toBe(true)
  })

  it('says when no loaded module records link values, and lets the way back go elsewhere', async () => {
    m.getLinkFieldContributions.mockResolvedValue([])
    const w = await mountPanel({ requestedData: { holderId: 'P1', linkItem: 'd1', itemId: 'd1' } })
    await ack(w)
    expect(dialog(w).exists()).toBe(false)
    expect(messages(w)).toEqual(['Data holdings are not available here: no module that records them is loaded.'])
    expect(w.emitted('update:snackBar')).toBeUndefined()
    expect(carried(w)).toEqual([])
  })

  it('says when the link fields could not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkFieldContributions.mockRejectedValue(new Error('offline'))
    const w = await mountPanel({ requestedData: { holderId: 'P1', linkItem: 'd1', itemId: 'd1' } })
    await ack(w)
    expect(dialog(w).exists()).toBe(false)
    expect(messages(w)).toEqual(['Holding details could not be read.'])
    expect(carried(w)).toEqual([])
  })

  it('lands on the item in a Data tab that mounts only once it is shown, as a window item does', async () => {
    // A window mounts an item's content the first time its value is active, and keeps it.
    const ACTIVE = Symbol('active')
    const LazyWindow = defineComponent({
      name: 'VTabsWindow',
      props: { modelValue: { type: null, default: undefined } },
      setup (props, { slots }) {
        provide(ACTIVE, () => props.modelValue)
        return () => h('div', { class: 'lazy-window' }, slots.default?.())
      },
    })
    const LazyItem = defineComponent({
      name: 'VTabsWindowItem',
      props: { value: { type: null, default: undefined } },
      setup (props, { slots }) {
        const active = inject(ACTIVE) as () => unknown
        let seen = false
        return () => {
          if (active() === props.value) seen = true
          return seen ? h('div', { class: 'lazy-item' }, slots.default?.()) : null
        }
      },
    })
    wrapper = mount(SettingsWindow, {
      props: { freshlyCreatedId: null, requestedData: { holderId: 'P1', filter: 'own', itemId: 'd2', missingItem: false } },
      shallow: true,
      attachTo: document.body,
      global: {
        stubs: {
          teleport: true,
          VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
          VBtn: VBtnStub,
          VTooltip: VTooltipStub,
          VTabsWindow: LazyWindow,
          VTabsWindowItem: LazyItem,
          SettingsDataTab: false,
        },
      },
    })
    await flushPromises()
    const tab = wrapper.findComponent({ name: 'SettingsDataTab' })
    expect(tab.exists()).toBe(true)
    expect((tab.vm as any).dataFilterMode).toBe('own')
    expect(tab.emitted('request-applied')).toHaveLength(1)
    expect(tab.props('request')).toBeFalsy()
  })

  it('reads the link fields again for a link that asks for the expanded view after a read of them failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkFieldContributions.mockRejectedValueOnce(new Error('offline'))
    const w = await mountPanel()
    expect(store.contributionsStatus).toBe('error')
    m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
    await w.setProps({ requestedData: { holderId: 'P1', linkItem: 'd1', itemId: 'd1', missingItem: false } })
    await flushPromises()
    await ack(w)
    expect(dialog(w).exists()).toBe(true)
    expect(messages(w)).toEqual([])
  })

  it('opens the waiting expanded view without the way back once that has been dismissed', async () => {
    const answer = deferred<any>()
    m.getLinkFieldContributions.mockReturnValue(answer.promise)
    const w = await mountPanel({ requestedData: { holderId: 'P1', linkItem: 'd1', itemId: 'd1', back: BACK } })
    await ack(w)
    await w.setProps({ backDismissed: true })
    answer.resolve(CONTRIBUTIONS)
    await flushPromises()
    expect(dialog(w).exists()).toBe(true)
    expect(dialog(w).props('back')).toBeUndefined()
    expect(carried(w)).toEqual([])
  })

  it('carries the name focus goes to after the way back is dismissed, and can take focus', async () => {
    const w = await mountPanel()
    const card = w.find(`.${BACK_FOCUS.settingsClass}`)
    expect(card.exists()).toBe(true)
    expect(card.attributes('tabindex')).toBe('-1')
  })

  it('forgets the waiting expanded view when another element is selected', async () => {
    const answer = deferred<any>()
    m.getLinkFieldContributions.mockReturnValue(answer.promise)
    const w = await mountPanel({ requestedData: { holderId: 'P1', linkItem: 'd1', itemId: 'd1' } })
    await ack(w)
    flow.setSelectedItem({ item: flow.nodes.find(n => n.id === 'S9')! })
    await flushPromises()
    answer.resolve(CONTRIBUTIONS)
    await flushPromises()
    expect(dialog(w).exists()).toBe(false)
    expect(carried(w)).toEqual([])
    // Nothing to say about a holder no longer shown.
    expect(messages(w)).toEqual([])
  })

  it('passes on the expanded view\'s issue redirect and messages, from the Data dialog it opens over itself', async () => {
    wrapper = mount(SettingsWindow, {
      props: { freshlyCreatedId: null, requestedData: { holderId: 'P1', itemId: 'd1', linkItem: 'd1', missingItem: false } },
      shallow: true,
      attachTo: document.body,
      global: {
        plugins: [datePlugin],
        stubs: {
          teleport: true,
          VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
          ...dialogStubs,
          SettingsDataTab: false,
          LinkValueCell: false,
          LinkValuesDialog: false,
        },
      },
    })
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 0))
    await flushPromises()
    const view = wrapper.findComponent({ name: 'LinkValuesDialog' })
    expect(view.exists()).toBe(true)
    const tabBefore = (wrapper.vm as any).tab
    view.vm.$emit('redirect:issue')
    view.vm.$emit('update:snackBar', { show: true, message: 'Saved', color: 'success' })
    await flushPromises()
    expect(wrapper.emitted('redirect:issue')).toHaveLength(1)
    expect(wrapper.emitted('update:snackBar')).toEqual([[{ show: true, message: 'Saved', color: 'success' }]])
    // The view stays where it is: nothing switches tabs behind it.
    expect(view.exists()).toBe(true)
    expect((wrapper.vm as any).tab).toBe(tabBefore)
  })

  it('leaves focus in the expanded view it opens over the Data tab, not on the cell behind it', async () => {
    wrapper = mount(SettingsWindow, {
      props: { freshlyCreatedId: null, requestedData: { holderId: 'P1', itemId: 'd1', linkItem: 'd1', missingItem: false } },
      shallow: true,
      attachTo: document.body,
      global: {
        plugins: [datePlugin],
        stubs: {
          teleport: true,
          VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
          ...dialogStubs,
          SettingsDataTab: false,
          LinkValueCell: false,
          LinkValuesDialog: false,
        },
      },
    })
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 0))
    await flushPromises()
    const view = wrapper.find('.lv-dialog')
    expect(view.exists()).toBe(true)
    expect(view.element.contains(document.activeElement)).toBe(true)
  })
})

describe('focus after the expanded view closes', () => {
  // The Data tab, with the three openers as it renders them; a case can take any of them away.
  const shown = reactive({ cell: true, gap: true, expand: true })
  const DataTabStub = {
    name: 'SettingsDataTab',
    emits: ['open-link-values'],
    setup: () => () => h('div', [
      shown.cell ? h('button', { class: 'cell', 'data-link-opener': 'cell', 'data-item-id': 'd2', 'data-key': LEVEL }) : null,
      h('button', { class: 'other-cell', 'data-link-opener': 'cell', 'data-item-id': 'd1', 'data-key': LEVEL }),
      shown.gap ? h('button', { class: 'gap', 'data-link-opener': 'gap' }) : null,
      shown.expand ? h('button', { class: 'expand', 'data-link-opener': 'expand' }) : null,
    ]),
  }
  const VTabStub = {
    name: 'VTab',
    setup: (_: unknown, { slots }: any) => () => h('button', { type: 'button' }, slots.default?.()),
  }

  const mountWithOpeners = async () => {
    wrapper = mount(SettingsWindow, {
      props: { freshlyCreatedId: null },
      shallow: true,
      attachTo: document.body,
      global: {
        stubs: {
          teleport: true,
          VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
          VBtn: VBtnStub,
          VTooltip: VTooltipStub,
          VTab: VTabStub,
          SettingsDataTab: DataTabStub,
          SettingsExposuresTab: {
            name: 'SettingsExposuresTab',
            emits: ['open-holding'],
            setup: () => () => h('button', { class: 'exposures-maximize' }),
          },
        },
      },
    })
    await flushPromises()
    return wrapper
  }

  it('goes to the findings\' own maximise when a finding opened it: the Data tab is hidden then', async () => {
    const w = await mountWithOpeners()
    ;(w.vm as any).tab = 'exposures'
    w.findComponent({ name: 'SettingsExposuresTab' }).vm.$emit('open-holding', { itemId: 'd2', holderId: 'P1' })
    await flushPromises()
    w.findComponent({ name: 'LinkValuesDialog' }).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.exposures-maximize').element)
  })

  const openAndClose = async (w: VueWrapper, request: object) => {
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', request)
    await flushPromises()
    w.findComponent({ name: 'LinkValuesDialog' }).vm.$emit('close')
    await flushPromises()
  }

  beforeEach(() => {
    shown.cell = true
    shown.gap = true
    shown.expand = true
  })

  it('returns to the cell that opened it', async () => {
    const w = await mountWithOpeners()
    await openAndClose(w, { itemId: 'd2', opener: { kind: 'cell', key: LEVEL } })
    expect(document.activeElement).toBe(w.find('.cell').element)
  })

  it('returns to the not recorded button', async () => {
    const w = await mountWithOpeners()
    await openAndClose(w, { opener: { kind: 'gap' } })
    expect(document.activeElement).toBe(w.find('.gap').element)
  })

  it('returns to the maximise', async () => {
    const w = await mountWithOpeners()
    await openAndClose(w, { opener: { kind: 'expand' } })
    expect(document.activeElement).toBe(w.find('.expand').element)
  })

  it('falls back to the maximise when the cell is gone', async () => {
    const w = await mountWithOpeners()
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { itemId: 'd2', opener: { kind: 'cell', key: LEVEL } })
    await flushPromises()
    shown.cell = false
    await flushPromises()
    w.findComponent({ name: 'LinkValuesDialog' }).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.expand').element)
  })

  it('falls back to the Data tab when the maximise is gone too', async () => {
    const w = await mountWithOpeners()
    w.findComponent({ name: 'SettingsDataTab' }).vm.$emit('open-link-values', { itemId: 'd2', opener: { kind: 'cell', key: LEVEL } })
    await flushPromises()
    shown.cell = false
    shown.expand = false
    await flushPromises()
    w.findComponent({ name: 'LinkValuesDialog' }).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.data-tab').element)
  })
})

describe('Data holdings on one holding, from an item’s holders list', () => {
  const dataTab = (w: VueWrapper) => w.findComponent({ name: 'SettingsDataTab' })
  const VIEW = { group: 'item', itemId: 'd1', holderId: 'P1' }

  it('opens it at once when nothing is unsaved', async () => {
    const w = await mountPanel()
    dataTab(w).vm.$emit('open-holdings', VIEW)
    await flushPromises()
    expect(w.emitted('open-holdings')).toEqual([[VIEW]])
  })

  it('asks first while edits are unsaved: keeping them stays, Discard opens it', async () => {
    const w = await mountPanel()
    ;(w.vm as any).markDirty('general')
    dataTab(w).vm.$emit('open-holdings', VIEW)
    await flushPromises()
    expect(w.emitted('open-holdings')).toBeUndefined()
    ;(w.vm as any).onDiscardCanceled()
    await flushPromises()
    expect(w.emitted('open-holdings')).toBeUndefined()
    dataTab(w).vm.$emit('open-holdings', VIEW)
    ;(w.vm as any).onDiscardConfirmed()
    await flushPromises()
    expect(w.emitted('open-holdings')).toEqual([[VIEW]])
    expect(flow.selectedItem?.id).toBe('P1')
  })

  it('puts the form back as the element has it on Discard, so the discarded edit is never saved later', async () => {
    const w = await mountPanel()
    const vm = w.vm as any
    vm.pendingFormData.name = 'Renamed'
    vm.markDirty('general')
    dataTab(w).vm.$emit('open-holdings', VIEW)
    await flushPromises()
    vm.onDiscardConfirmed()
    await flushPromises()
    expect(w.emitted('open-holdings')).toEqual([[VIEW]])
    expect(vm.pendingFormData.name).toBe('Payments')
    expect(vm.isDirty).toBe(false)
  })
})
