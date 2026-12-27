// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { deferred, m, node, VBtnStub, VTooltipStub } from './linkValuesHarness'
import { connectionClass } from './connectionBlock'

/**
 * The settings window asks for the offer to the other flows of a server once a flow's connection answers are saved, and
 * only then: a save that changed none of them, or failed, asks nothing. Over the real stores, the offer itself stubbed.
 */

vi.mock('@dethernety/dt-core', async () => ({
  ...await (await import('./linkValuesHarness')).dtCoreMock(),
  // The window turns stored keys into the form's data and back with the real helpers.
  ...await vi.importActual<object>('@dethernety/dt-core/flat-keys'),
  // What the Add issue button counts.
  DtIssues: class { list = async () => ({ issues: [], truncated: false, limit: 2000 }) },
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
import { useIssueEditorStore } from '@/stores/issueEditorStore'
import { emptyForm, type RiskSubject } from '@/utils/riskRegister/riskForm'

const offer = vi.fn()
const OfferStub = defineComponent({
  name: 'FlowAnswersOffer',
  props: { flowId: { type: String, required: true }, notify: { type: Function, required: true } },
  emits: ['dismissed'],
  setup: (props, { expose }) => {
    expose({ offer: () => offer(props.flowId) })
    return () => h('div', { class: 'offer-stub' })
  },
})

const FormStub = defineComponent({
  name: 'AttributesForm',
  props: { question: { type: Object, default: null }, attributesData: { type: Object, default: () => ({}) } },
  emits: ['question:opened', 'attributes:changed', 'form:updated'],
  render: () => null,
})

const DialogStub = defineComponent({
  name: 'AttributesDialog',
  props: { flowEnds: { type: Array, default: undefined } },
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
  m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    nodes: [node('S1', 'STORE', 'Ledger'), node('P1', 'PROCESS', 'App')] as any,
    edges: [{ id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: { dataItems: [] } }] as any,
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const openOn = async (item: unknown, stubs: Record<string, unknown> = {}) => {
  flow.setSelectedItem({ item: item as any })
  wrapper = mount(SettingsWindow, {
    props: { freshlyCreatedId: null },
    shallow: true,
    global: {
      // Auto-imported in the app.
      components: { AttributesForm: FormStub, AttributesDialog: DialogStub },
      stubs: {
        teleport: true,
        VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
        VBtn: VBtnStub,
        VTooltip: VTooltipStub,
        FlowAnswersOffer: OfferStub,
        ...stubs,
      } as any,
    },
  })
  await flushPromises()
  return wrapper
}
const save = async (w: VueWrapper<any>, answers: object) => {
  w.vm.onAttributesChanged({ ...w.vm.lastLoadedAttributes, ...answers })
  await w.vm.saveAttributes()
  await flushPromises()
}

describe('a flow\'s saved attributes', () => {
  it('ask for the offer when a connection answer changed', async () => {
    const w = await openOn(flow.edges[0])
    expect(w.vm.lastLoadedAttributes).toEqual({ encryption_in_transit: 'none', path_logged: false })
    await save(w, { encryption_in_transit: 'required' })
    expect(offer.mock.calls).toEqual([['F1']])
  })

  it('ask for nothing when only another answer changed, or when the save failed', async () => {
    const w = await openOn(flow.edges[0])
    await save(w, { path_logged: true })
    m.setInstantiationAttributesWithStaleCount.mockResolvedValueOnce({ success: false })
    await save(w, { encryption_in_transit: 'required' })
    expect(offer).not.toHaveBeenCalled()
  })
})

describe('the Exposures tab', () => {
  const tab = (w: VueWrapper<any>) => w.findComponent({ name: 'SettingsExposuresTab' })
  const said = (w: VueWrapper<any>) => tab(w).props('notAssessed').map((line: { text: string }) => line.text)

  it('opens the question of a flow\'s finding on its Attributes tab, and keeps unsaved answers', async () => {
    const w = await openOn(flow.edges[0])
    expect(tab(w).props('openAnswers')).toBe(true)
    w.vm.onAttributesChanged({ encryption_in_transit: 'required', path_logged: false })
    tab(w).vm.$emit('open-answers', 'min_version')
    await flushPromises()
    expect(w.vm.tab).toBe('attributes')
    const form = w.findComponent({ name: 'AttributesForm' })
    expect(form.props('question')).toEqual({ key: 'min_version' })
    expect(form.props('attributesData')).toEqual({ encryption_in_transit: 'required', path_logged: false })
    expect(w.vm.isDirty).toBe(true)
    form.vm.$emit('question:opened')
    await flushPromises()
    expect(form.props('question')).toBeNull()
  })

  it('drops a question not opened yet when another element is selected', async () => {
    const w = await openOn(flow.edges[0])
    tab(w).vm.$emit('open-answers', 'min_version')
    await flushPromises()
    flow.setSelectedItem({ item: flow.nodes[0] })
    await flushPromises()
    expect(w.findComponent({ name: 'AttributesForm' }).props('question')).toBeNull()
    expect(tab(w).props('openAnswers')).toBe(false)
  })

  it('leaves focus on the tab for a form that opens no question, and drops the ask when the tab is left', async () => {
    const w = await openOn(flow.edges[0])
    document.body.appendChild(w.element)
    const attributes = w.find('[data-settings-tab="attributes"]')
    attributes.element.setAttribute('tabindex', '-1')
    tab(w).vm.$emit('open-answers', 'min_version')
    await flushPromises()
    expect(document.activeElement).toBe(attributes.element)
    w.vm.tab = 'general'
    await flushPromises()
    expect(w.findComponent({ name: 'AttributesForm' }).props('question')).toBeNull()
  })

  it('says what is not assessed, and links data from there', async () => {
    const w = await openOn(flow.nodes[0])
    expect(said(w)).toEqual(['Stored data is not assessed: no data item is linked to this store.'])
    tab(w).vm.$emit('link-data')
    await flushPromises()
    expect(w.vm.tab).toBe('data')
  })

  it('says a missing class only once the class was read, and not for an element that stands for a model or the root', async () => {
    m.getDataFlowClass.mockResolvedValue(undefined)
    const w = await openOn(flow.edges[0])
    expect(said(w)).toEqual(['Not assessed: no class found.'])
    const slow = deferred<unknown>()
    m.getComponentClass.mockReturnValueOnce(slow.promise)
    flow.setSelectedItem({ item: flow.nodes[1] })
    await flushPromises()
    const FLOWS = 'Connections are not assessed: no flow leads to this element.'
    expect(said(w)).toEqual([FLOWS])
    m.getComponentRepresentedModel.mockResolvedValueOnce({ id: 'M2', name: 'Billing' })
    slow.resolve(undefined)
    await flushPromises()
    expect(said(w)).toEqual([FLOWS])
    m.getBoundaryClass.mockResolvedValue(undefined)
    flow.setSelectedItem({ item: flow.defaultBoundary })
    await flushPromises()
    expect(said(w)).toEqual([])
  })
})

it('a dismissed offer leaves focus on the Attributes tab', async () => {
  const w = await openOn(flow.edges[0])
  document.body.appendChild(w.element)
  const tab = w.find('[data-settings-tab="attributes"]')
  tab.element.setAttribute('tabindex', '-1')
  w.findComponent(OfferStub).vm.$emit('dismissed')
  await flushPromises()
  expect(document.activeElement).toBe(tab.element)
})

it('a component has no such offer', async () => {
  const w = await openOn(flow.nodes[0])
  expect(w.find('.offer-stub').exists()).toBe(false)
  await save(w, { encryption_in_transit: 'required' })
  expect(offer).not.toHaveBeenCalled()
})

describe('the help of the classes at a flow\'s ends, in the expanded view', () => {
  const help = (name: string) => ({ id: name, name, guide: [{ option_name: 'flow.in.min_version', option_description: name }] })
  const ends = (w: VueWrapper<any>) => w.findComponent({ name: 'AttributesDialog' }).props('flowEnds')
  const expand = async (w: VueWrapper<any>) => {
    w.vm.showAttributesDialog = true
    await flushPromises()
  }
  const classed = (id: string, type: string, label: string, classId: string) => {
    const made = node(id, type, label)
    return { ...made, data: { ...made.data, classId } }
  }
  beforeEach(() => {
    flow.$patch({
      nodes: [
        classed('S1', 'STORE', 'Ledger', 'C-db'), classed('S2', 'STORE', 'Archive', 'C-files'),
        classed('P1', 'PROCESS', 'App', 'C-app'), node('P2', 'PROCESS', 'Job'),
      ] as any,
      edges: [
        { id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: { dataItems: [] } },
        { id: 'F2', source: 'P2', target: 'P1', label: 'Call', data: { dataItems: [] } },
        { id: 'F3', source: 'P1', target: 'S2', label: 'Export', data: { dataItems: [] } },
      ] as any,
    })
    m.getComponentClass.mockImplementation(async ({ componentId }: { componentId: string }) =>
      help(componentId === 'S1' ? 'Database' : 'Application'))
  })

  it('is read when the view opens, for both ends, the target first', async () => {
    const w = await openOn(flow.edges[0])
    expect(m.getComponentClass).not.toHaveBeenCalled()
    await expand(w)
    expect(m.getComponentClass.mock.calls.map(([asked]) => asked.componentId)).toEqual(['S1', 'P1'])
    expect(ends(w)).toEqual([
      { end: 'target', elementId: 'S1', name: 'Ledger', className: 'Database', guide: help('Database').guide, failed: false },
      { end: 'source', elementId: 'P1', name: 'App', className: 'Application', guide: help('Application').guide, failed: false },
    ])
  })

  it('leaves out an end with no class', async () => {
    const w = await openOn(flow.edges[1])
    await expand(w)
    expect(ends(w).map((end: { name: string }) => end.name)).toEqual(['App'])
    expect(m.getComponentClass).toHaveBeenCalledTimes(1)
  })

  it('is not read for an element', async () => {
    const w = await openOn(flow.nodes[0])
    m.getComponentClass.mockClear()
    await expand(w)
    expect(ends(w)).toEqual([])
    expect(m.getComponentClass).not.toHaveBeenCalled()
  })

  it('says a failed read, and tries again at the next opening', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getComponentClass.mockRejectedValueOnce(new Error('down'))
    const w = await openOn(flow.edges[0])
    await expand(w)
    expect(ends(w)[0]).toEqual({ end: 'target', elementId: 'S1', name: 'Ledger', failed: true })
    w.vm.showAttributesDialog = false
    await flushPromises()
    await expand(w)
    expect(ends(w)[0]).toMatchObject({ name: 'Ledger', className: 'Database', failed: false })
  })

  it('is read for another flow selected while the view is open, and the first one\'s late answer is not shown there', async () => {
    const slow = deferred<unknown>()
    m.getComponentClass.mockImplementation(({ componentId }: { componentId: string }) =>
      (componentId === 'S1' ? slow.promise : Promise.resolve(help(componentId === 'S2' ? 'File store' : 'Application'))))
    const w = await openOn(flow.edges[0])
    await expand(w)
    flow.setSelectedItem({ item: flow.edges[2] })
    await flushPromises()
    slow.resolve(help('Database'))
    await flushPromises()
    expect(ends(w).map((end: { end: string, name: string, className: string }) => [end.end, end.name, end.className]))
      .toEqual([['target', 'Archive', 'File store'], ['source', 'App', 'Application']])
  })
})

// A flow keeps its name in `label`, not in `data.label`.
it('names a flow in the risk its Add risk raises, in the risk\'s cause too', async () => {
  const w = await openOn(flow.edges[0])
  const subject = w.findComponent({ name: 'AddRiskButton' }).props('subject') as RiskSubject
  expect(subject).toEqual({ kind: 'element', modelId: 'M1', elementId: 'F1', elementLabel: 'Query' })
  expect(emptyForm(subject).causeText).toBe('Query')
})

it('raises an issue on the flow, by its name, beside Add risk and before it', async () => {
  const w = await openOn(flow.edges[0])
  const issue = w.findComponent({ name: 'AddIssueButton' })
  expect(issue.props('subject')).toEqual({ finding: null, element: { id: 'F1', name: 'Query' }, modelId: 'M1' })
  expect(issue.props('look')).toBe('icon')
  const risk = w.findComponent({ name: 'AddRiskButton' })
  expect(issue.element.compareDocumentPosition(risk.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('stays open with its unsaved edits while an issue is raised', async () => {
  const w = await openOn(flow.edges[0], {
    AddIssueButton: false,
    VFab: { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
  })
  const general = () => w.findComponent({ name: 'SettingsGeneralTab' })
  general().vm.$emit('update:formData', { ...general().props('formData'), name: 'Renamed' })
  await flushPromises()
  await w.find('.add-issue-fab button').trigger('click')
  const editor = useIssueEditorStore()
  expect(editor.show).toBe(true)
  expect(editor.args).toMatchObject({ mode: 'add', subject: { element: { id: 'F1' } } })
  editor.close(null)
  await flushPromises()
  expect(w.emitted()).not.toHaveProperty(['update:open-settings'])
  expect(flow.selectedItem?.id).toBe('F1')
  expect(general().props('formData').name).toBe('Renamed')
  expect(w.vm.isDirty).toBe(true)
})
