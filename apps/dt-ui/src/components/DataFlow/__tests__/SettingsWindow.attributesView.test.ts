// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { deferred, m, node, VBtnStub, VTooltipStub } from './linkValuesHarness'
import { connectionClass } from './connectionBlock'

/**
 * The expanded attributes view shows the tab's own answers, saved or not: opening it reads nothing, and an answer changed
 * there is the tab's, still unsaved. Its title names the element, a flow too.
 */

vi.mock('@dethernety/dt-core', async () => ({
  ...await (await import('./linkValuesHarness')).dtCoreMock(),
  ...await vi.importActual<object>('@dethernety/dt-core/flat-keys'),
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } }, afterEach: () => () => {}, onError: () => () => {},
  }),
}))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], autocompleteOneOfEnumControlRendererEntry: {}, ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import SettingsWindow from '../SettingsWindow.vue'
import { useFlowStore } from '@/stores/flowStore'

// The tab's table: the button of the expanded view, and one category's.
const TabStub = defineComponent({
  name: 'SettingsAttributesTab',
  props: { answers: { type: Object, default: () => ({}) }, templateWarning: { type: Boolean, default: false } },
  emits: ['open'],
  setup: (_, { emit }) => () => h('div', { class: 'attributes-overview' }, [
    h('button', { 'aria-label': 'Open expanded view', onClick: () => emit('open') }),
    h('button', { class: 'stub-category', onClick: () => emit('open', 1) }),
  ]),
})

// Auto-imported in the app, so registered here.
const ViewStub = defineComponent({
  name: 'AttributesDialog',
  props: { itemName: { type: String, default: null }, attributesData: { type: Object, default: () => ({}) }, start: { type: Object, default: null }, unsaved: Boolean, saving: Boolean },
  emits: ['close', 'attributes:save', 'attributes:save-and-close'],
  render: () => null,
})

let flow: ReturnType<typeof useFlowStore>
let wrapper: VueWrapper<any> | null = null

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  flow = useFlowStore()
  m.getLinkFieldContributions.mockResolvedValue([])
  m.getLinkValues.mockResolvedValue([])
  m.getDataFlowClass.mockResolvedValue(connectionClass())
  m.getComponentClass.mockResolvedValue(connectionClass())
  m.getAttributesFromClassRelationship.mockResolvedValue({ encryption_in_transit: 'none', path_logged: false })
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    nodes: [node('S1', 'STORE', 'Ledger'), node('P1', 'PROCESS', 'App')] as any,
    edges: [{ id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: { dataItems: [] } }] as any,
  })
})
afterEach(() => {
  vi.useRealTimers()
  wrapper?.unmount()
  wrapper = null
})

const openOn = async (item: unknown) => {
  flow.setSelectedItem({ item: item as any })
  wrapper = mount(SettingsWindow, {
    props: { freshlyCreatedId: null },
    shallow: true,
    // In the page, so a control can take focus.
    attachTo: document.body,
    global: {
      components: { AttributesDialog: ViewStub },
      stubs: {
        teleport: true,
        VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
        VBtn: VBtnStub,
        VTooltip: VTooltipStub,
        // Its own render, not the shallow stub, so its buttons are in the page.
        SettingsAttributesTab: TabStub,
      },
    },
  })
  await flushPromises()
  return wrapper
}

/** Opens the expanded view, and waits longer than any delayed read would. */
const openView = async (w: VueWrapper<any>) => {
  await w.find('[aria-label="Open expanded view"]').trigger('click')
  await flushPromises()
  await new Promise(resolve => setTimeout(resolve, 150))
  await flushPromises()
  return w.findComponent({ name: 'AttributesDialog' })
}

describe('a failed read of the attributes', () => {
  const line = (w: VueWrapper<any>) => w.find('.attributes-error')
  const expand = (w: VueWrapper<any>) => w.find('[aria-label="Open expanded view"]')
  const tryAgain = (w: VueWrapper<any>) => line(w).findAll('button').find(button => button.text() === 'Try again')!
  const failOnce = () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getAttributesFromClassRelationship.mockRejectedValueOnce(new Error('down'))
  }

  it('says so in the tab, with Try again, in place of the table; nothing can be opened or saved over the answers', async () => {
    failOnce()
    const w = await openOn(flow.edges[0])
    expect(line(w).attributes('role')).toBe('alert')
    expect(line(w).text()).toContain('Could not read the attributes of this element')
    expect(tryAgain(w).exists()).toBe(true)
    expect(w.findComponent({ name: 'SettingsAttributesTab' }).exists()).toBe(false)
    expect(expand(w).exists()).toBe(false)
    expect(w.vm.isDirty).toBe(false)
    // Even an answer that reached the tab some other way is not written while its stored answers are unread.
    w.vm.onAttributesChanged({ encryption_in_transit: 'required' })
    expect(await w.vm.saveAttributes()).toBe(false)
    expect(m.setInstantiationAttributesWithStaleCount).not.toHaveBeenCalled()
  })

  it('reads again on Try again: the table with the stored answers, focus in the tab; a second failure keeps the line', async () => {
    failOnce()
    const w = await openOn(flow.edges[0])
    m.getAttributesFromClassRelationship.mockRejectedValueOnce(new Error('down'))
    await tryAgain(w).trigger('click')
    await flushPromises()
    expect(line(w).exists()).toBe(true)
    // Failed again: focus back on Try again, not lost to the page.
    expect(document.activeElement).toBe(tryAgain(w).element)
    await tryAgain(w).trigger('click')
    await flushPromises()
    expect(line(w).exists()).toBe(false)
    const table = w.findComponent({ name: 'SettingsAttributesTab' })
    expect(table.props('answers')).toEqual({ encryption_in_transit: 'none', path_logged: false })
    expect(table.props('templateWarning')).toBe(false)
    expect(document.activeElement).toBe(expand(w).element)
  })

  it('goes when another element is selected, before that element\'s class is read, and also when that read fails', async () => {
    failOnce()
    const w = await openOn(flow.edges[0])
    expect(line(w).exists()).toBe(true)
    const classRead = deferred<unknown>()
    m.getComponentClass.mockReturnValueOnce(classRead.promise)
    flow.setSelectedItem({ item: flow.nodes[1] as any })
    await flushPromises()
    expect(line(w).exists()).toBe(false)
    classRead.reject(new Error('down'))
    await flushPromises()
    expect(line(w).exists()).toBe(false)
  })

  it('moves no focus when the selection moved while Try again was reading', async () => {
    failOnce()
    const w = await openOn(flow.edges[0])
    const read = deferred<Record<string, unknown>>()
    m.getAttributesFromClassRelationship.mockReturnValueOnce(read.promise)
    await tryAgain(w).trigger('click')
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    flow.setSelectedItem({ item: flow.nodes[1] as any })
    await flushPromises()
    read.resolve({ encryption_in_transit: 'none' })
    await flushPromises()
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })

  it('closes an open expanded view when a read of the answers fails, so nothing is typed over them', async () => {
    const w = await openOn(flow.edges[0])
    await w.find('[aria-label="Open expanded view"]').trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'AttributesDialog' }).exists()).toBe(true)
    failOnce()
    w.vm.updateForm()
    await flushPromises()
    expect(line(w).exists()).toBe(true)
    expect(w.findComponent({ name: 'AttributesDialog' }).exists()).toBe(false)
  })

  it('shows nothing for an element no longer selected', async () => {
    const read = deferred<Record<string, unknown>>()
    m.getAttributesFromClassRelationship.mockReturnValueOnce(read.promise)
    const w = await openOn(flow.edges[0])
    flow.setSelectedItem({ item: flow.nodes[1] as any })
    await flushPromises()
    read.reject(new Error('down'))
    await flushPromises()
    expect(line(w).exists()).toBe(false)
  })

  it('leaves a class without a usable form to the schema warning', async () => {
    m.getDataFlowClass.mockResolvedValue({ ...connectionClass(), template: {} })
    const w = await openOn(flow.edges[0])
    expect(line(w).exists()).toBe(false)
    expect(w.findComponent({ name: 'SettingsAttributesTab' }).props('templateWarning')).toBe(true)
  })
})

describe('the expanded attributes view', () => {
  it('shows the tab\'s unsaved answers, reads nothing, and leaves them unsaved', async () => {
    const w = await openOn(flow.edges[0])
    const reads = m.getAttributesFromClassRelationship.mock.calls.length
    w.vm.onAttributesChanged({ encryption_in_transit: 'required', path_logged: false })
    await flushPromises()
    const view = await openView(w)
    expect(view.exists()).toBe(true)
    expect(m.getAttributesFromClassRelationship.mock.calls.length).toBe(reads)
    expect(view.props('attributesData')).toEqual({ encryption_in_transit: 'required', path_logged: false })
    expect(w.vm.pendingAttributes).toEqual({ encryption_in_transit: 'required', path_logged: false })
    expect(w.vm.isDirty).toBe(true)
  })

  const changed = { encryption_in_transit: 'optional', path_logged: false }
  const view = (w: VueWrapper<any>) => w.findComponent({ name: 'AttributesDialog' })

  it('is told that the tab\'s answers are not saved yet, so its Save is on for them', async () => {
    const w = await openOn(flow.edges[0])
    expect((await openView(w)).props('unsaved')).toBe(false)
    w.vm.onAttributesChanged(changed)
    await flushPromises()
    expect(view(w).props('unsaved')).toBe(true)
  })

  it('saves the answers it hands over, shows them in the tab, and stays open', async () => {
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
    const w = await openOn(flow.nodes[1])
    ;(await openView(w)).vm.$emit('attributes:save', changed)
    await flushPromises()
    expect(m.setInstantiationAttributesWithStaleCount).toHaveBeenCalledTimes(1)
    expect(w.vm.isDirty).toBe(false)
    expect(view(w).exists()).toBe(true)
    expect(w.findComponent({ name: 'SettingsAttributesTab' }).props('answers')).toEqual(changed)
  })

  it('saves the answers only: a name typed on the General tab stays unsaved', async () => {
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
    const w = await openOn(flow.nodes[1])
    const general =w.findComponent({ name: 'SettingsGeneralTab' })
    general.vm.$emit('update:formData', { ...general.props('formData'), name: 'Renamed' })
    await flushPromises()
    ;(await openView(w)).vm.$emit('attributes:save', changed)
    await flushPromises()
    expect(w.vm.isDirty).toBe(true)
    expect(general.props('formData').name).toBe('Renamed')
  })

  it('closes after Save & Close once the answers are stored', async () => {
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
    const w = await openOn(flow.nodes[1])
    ;(await openView(w)).vm.$emit('attributes:save-and-close', changed)
    await flushPromises()
    expect(view(w).exists()).toBe(false)
    expect(w.vm.isDirty).toBe(false)
  })

  it('stays open when the save fails, the answers kept and still unsaved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.setInstantiationAttributesWithStaleCount.mockRejectedValue(new Error('down'))
    const w = await openOn(flow.edges[0])
    ;(await openView(w)).vm.$emit('attributes:save-and-close', changed)
    await flushPromises()
    expect(view(w).exists()).toBe(true)
    expect(view(w).props('attributesData')).toEqual(changed)
    expect(view(w).props('saving')).toBe(false)
    expect(w.vm.isDirty).toBe(true)
  })

  it('opens at the category asked for, and gives focus back to its row once closed', async () => {
    const w = await openOn(flow.nodes[1])
    const row = w.find('.stub-category')
    ;(row.element as HTMLElement).focus()
    await row.trigger('click')
    await flushPromises()
    expect(view(w).props('start')).toEqual({ category: 1 })
    ;(document.activeElement as HTMLElement).blur()
    view(w).vm.$emit('close')
    await flushPromises()
    expect(view(w).exists()).toBe(false)
    expect(document.activeElement).toBe(row.element)
    expect((await openView(w)).props('start')).toBeNull()
  })

  it('names a flow in its title, and a component', async () => {
    expect((await openView(await openOn(flow.edges[0]))).props('itemName')).toBe('Query')
    wrapper!.unmount()
    expect((await openView(await openOn(flow.nodes[1]))).props('itemName')).toBe('App')
  })
})
