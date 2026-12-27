// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

// `/dataflow?id=<model>&element=<id>&tab=<name>`: once the model has loaded and been framed, the editor selects the
// element (in the store, which the settings panel reads, and on the canvas, which draws the selection), centres it, and
// with a tab opens the settings panel on that tab. Anything it cannot resolve in the loaded model does nothing.

const flow = vi.hoisted(() => ({
  onInit: null as null | (() => void),
  fitView: vi.fn(),
  addSelectedNodes: vi.fn(),
  addSelectedEdges: vi.fn(),
}))
const query = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
const nav = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  state: {} as Record<string, unknown>,
  afterEach: [] as ((to: unknown, from: unknown, failure?: unknown) => void)[],
  onError: [] as ((error: unknown) => void)[],
}))

const { nodes, edges, ROOT, SnackbarStub, BtnStub } = vi.hoisted(() => {
  const nodes = [
    { id: 'web', type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: 'web' }, parentId: 'dmz' },
    { id: 'db', type: 'STORE', position: { x: 0, y: 0 }, data: { label: 'Ledger', dataItems: ['card'] }, parentId: 'dmz' },
    { id: 'dmz', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'dmz' } },
  ]
  const edges = [{ id: 'f1', source: 'web', target: 'db', data: {} }]
  const ROOT = { id: 'root', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'root' } }
  /** Rendered only while shown, with its place and timeout as attributes. */
  const SnackbarStub = {
    name: 'VSnackbar',
    props: ['modelValue', 'location', 'timeout'],
    template: '<div v-if="modelValue" class="stub-snackbar" :data-location="location" :data-timeout="String(timeout)"><slot /><slot name="actions" /></div>',
    inheritAttrs: true,
  }
  const BtnStub = { name: 'VBtn', template: '<button type="button"><slot /></button>' }
  return { nodes, edges, ROOT, SnackbarStub, BtnStub }
})

vi.mock('@xyflow/vue', async () => {
  const { ref: vref } = await import('vue')
  const { xyflowModule, flowInstance } = await import('./canvasHarness')
  return xyflowModule({
    setupVueFlow: () => flowInstance({
      onInit: (cb: () => void) => { flow.onInit = cb },
      getNodes: vref(nodes),
      getEdges: vref(edges),
      addSelectedNodes: flow.addSelectedNodes,
      addSelectedEdges: flow.addSelectedEdges,
      fitView: flow.fitView,
    }),
  })
})
vi.mock('vuetify', async importOriginal => ({
  ...await importOriginal<typeof import('vuetify')>(),
  useTheme: () => ({ global: { current: { value: { dark: true } } } }),
}))
vi.mock('vue-router', async () => {
  // A real router resolves the way back; the navigation itself is watched.
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  const real = actual.createRouter({
    history: actual.createMemoryHistory(),
    routes: ['/', '/dataflow', '/analysisresults', '/modules'].map(path => ({ path, name: path.slice(1) || 'home', component: {} })),
  })
  return {
    useRoute: () => ({ query: query.value }),
    useRouter: () => ({
      push: nav.push,
      back: nav.back,
      resolve: (to: any) => real.resolve(to),
      options: { history: { get state () { return nav.state } } },
      afterEach: (cb: any) => { nav.afterEach.push(cb); return () => {} },
      onError: (cb: any) => { nav.onError.push(cb); return () => {} },
    }),
    onBeforeRouteLeave: vi.fn(),
    onBeforeRouteUpdate: vi.fn(),
  }
})
vi.mock('@/utils/dataFlowUtils', async () => {
  const { ref: vref } = await import('vue')
  return {
    getId: () => 'new-id',
    getNewName: () => 'New',
    nodeTypes: {},
    useDragAndDrop: () => ({ onDragOver: vi.fn(), onDrop: vi.fn(), onDragLeave: vi.fn(), isDragOver: vref(false), draggedType: vref(null) }),
  }
})

const store = reactive<Record<string, any>>({})
const resetStore = (loaded: boolean | 'overtaken') => {
  Object.assign(store, {
    nodes: [],
    edges: [],
    dataItems: [{ id: 'card', name: 'Card' }],
    defaultBoundary: null,
    defaultBoundaryId: undefined,
    modelId: undefined,
    selectedItem: null,
    editMode: false,
    fetchMitreAttackTactics: vi.fn(),
    getModelData: vi.fn().mockResolvedValue({ name: 'Model' }),
    setModelId: vi.fn(({ newModelId }: { newModelId: string }) => { store.modelId = newModelId }),
    fetchControls: vi.fn(),
    resetStore: vi.fn(),
    setSelectedItem: vi.fn(({ item }: { item: unknown }) => { store.selectedItem = item }),
    fetchData: vi.fn(async ({ model }: { model: string }) => {
      store.modelId = model
      if (loaded === 'overtaken') {
        // the store still holds the element (as another load's data could), so only the load's own result tells
        store.nodes = nodes
        store.edges = edges
        return null
      }
      if (!loaded) {
        // a failed load: the store keeps the last root boundary object but has no id for it
        store.defaultBoundary = ROOT
        return null
      }
      store.nodes = nodes
      store.edges = edges
      store.defaultBoundary = ROOT
      store.defaultBoundaryId = 'root'
      store.dataItems = [{ id: 'card', name: 'Card' }]
      return { components: [], boundaries: [], dataFlows: [] }
    }),
  })
}
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => store, crownJewelClass: () => '' }))
const recent = vi.hoisted(() => ({ recordOpen: vi.fn() }))
vi.mock('@/composables/useRecentModels', () => ({ useRecentModels: () => recent }))

// The background, with the elements focus may go to after the way back is dismissed, marked by the names the real
// components carry (BACK_FOCUS; each component's own spec checks its element): the rail's model settings button,
// shown with a model; the settings window's card; and in it the Data tab, which a window item keeps mounted but hidden
// once another tab is shown.
// The rail's Data holdings button shows only once a loaded module contributes a column: `rail.holdings` stands for that.
const rail = vi.hoisted(() => ({ holdings: true }))
vi.mock('@/components/DataFlow/DataFlowBackground.vue', async () => {
  const { BACK_FOCUS } = await import('@/utils/editorLink')
  return {
    default: {
      name: 'DataFlowBackground',
      props: ['openSettings', 'modelId', 'modelName', 'freshlyCreatedId', 'requestedTab', 'requestedTabElement', 'requestedData', 'backDismissed'],
      emits: ['open-flow', 'requested-tab-applied', 'requested-data-applied', 'back-carried', 'link-leave', 'link-message', 'update:open-settings', 'open-model', 'edit-model', 'open-holdings', 'open-zoning', 'update:snackBar'],
      setup: () => ({ rail }),
      template: `<div class="background-stub">
        <div v-if="modelId" aria-label="${BACK_FOCUS.modelSettingsLabel}" role="button" tabindex="0" />
        <div v-if="modelId && rail.holdings" aria-label="${BACK_FOCUS.holdingsLabel}" role="button" tabindex="0" />
        <div v-if="openSettings" class="${BACK_FOCUS.settingsClass}" tabindex="-1">
          <div class="${BACK_FOCUS.dataTabClass}" :style="requestedData ? undefined : 'display: none'" tabindex="-1" />
        </div>
      </div>`,
    },
  }
})
vi.mock('@/components/DataFlow/Nodes/ProcessNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/StoreNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/ExtEntNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/BoundaryNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/General/ConfirmDeleteDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/DataFlow/ConfirmEdgeRerouteDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/Model/ModelDialog.vue', () => ({
  default: {
    name: 'ModelDialog',
    props: ['show', 'id', 'showFileActions'],
    emits: ['model:closed', 'model:saved'],
    template: '<div class="model-dialog-stub" />',
  },
}))
vi.mock('@/components/DataFlow/LinkValuesOverviewDialog.vue', () => ({
  default: {
    name: 'LinkValuesOverviewDialog',
    props: ['modelId', 'modelName', 'initialView', 'back', 'landing'],
    emits: ['close', 'open-flow', 'open-holder', 'landing'],
    template: '<div class="holdings-dialog-stub" />',
  },
}))

// The item's dialog, as the editor hosts it for an item link: only its open is read.
const itemOpen = vi.hoisted(() => vi.fn())
vi.mock('@/components/Dialogs/DataFlow/DataItemEditor.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'DataItemEditor',
      props: { holdingLinks: { type: Boolean, default: false } },
      emits: ['closed', 'open-holding', 'deleting', 'deleted','update:snackBar'],
      setup: (_, { expose }) => { expose({ open: itemOpen }); return () => null },
    }),
  }
})

import DataFlow from '../DataFlow.vue'
import { BACK_FOCUS } from '@/utils/editorLink'
import { framesAs } from './canvasHarness'

// The frames the editor asks for: the whole model once it has loaded, and an element on its own (or a flow's two ends).
const MODEL_FRAME = { padding: framesAs(0.1) }
const elementFrame = (...ids: string[]) => ({ nodes: ids.map(id => ({ id })), padding: framesAs(0.4), maxZoom: 1.5 })

const TooltipStub = { props: ['text'], template: '<span :data-tooltip="text"><slot name="activator" :props="{}" /></span>' }
const stubs = { teleport: true, 'v-snackbar': SnackbarStub, 'v-btn': BtnStub, 'v-tooltip': TooltipStub, 'v-progress-circular': true, 'v-icon': true }
// Mounted on the page, so focus can be followed; each is taken down after its case.
const mounted: ReturnType<typeof mount>[] = []
afterEach(() => { while (mounted.length) mounted.pop()!.unmount() })
const open = async (q: Record<string, unknown>, loaded: boolean | 'overtaken' = true) => {
  resetStore(loaded)
  query.value = { id: 'm1', ...q }
  const w = mount(DataFlow, { global: { stubs }, attachTo: document.body })
  mounted.push(w)
  flow.onInit?.()
  await flushPromises()
  vi.advanceTimersByTime(100)
  await flushPromises()
  return w
}
const background = (w: ReturnType<typeof mount>) => w.findComponent({ name: 'DataFlowBackground' })
const BACK = '/analysisresults?id=a1'
const backBar = (w: ReturnType<typeof mount>) => w.find('.dt-back-snackbar')
const shared = (w: ReturnType<typeof mount>) => w.find('.dt-shared-snackbar')
const live = (w: ReturnType<typeof mount>) => w.find('.dt-link-live')

describe('DataFlow — an editor link', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    flow.onInit = null
    flow.fitView.mockClear()
    flow.addSelectedNodes.mockClear()
    flow.addSelectedEdges.mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  it('selects and centres an element after the model is framed, with the settings closed', async () => {
    const w = await open({ element: 'web' })
    expect(store.setSelectedItem).toHaveBeenCalledWith({ item: nodes[0] })
    expect(flow.addSelectedNodes).toHaveBeenCalledWith([nodes[0]])
    expect(flow.fitView.mock.calls).toEqual([[MODEL_FRAME], [elementFrame('web')]])
    expect(background(w).props('openSettings')).toBe(false)
    expect(background(w).props('requestedTab')).toBeNull()
  })

  it('selects a data flow and centres its two endpoints', async () => {
    await open({ element: 'f1' })
    expect(flow.addSelectedEdges).toHaveBeenCalledWith([edges[0]])
    expect(flow.addSelectedNodes).not.toHaveBeenCalled()
    expect(flow.fitView).toHaveBeenLastCalledWith(elementFrame('web', 'db'))
  })

  it('selects the default boundary as a pane click does: in the store only, with the whole-model frame', async () => {
    await open({ element: 'root' })
    expect(store.setSelectedItem).toHaveBeenCalledWith({ item: ROOT })
    expect(flow.addSelectedNodes).not.toHaveBeenCalled()
    expect(flow.fitView.mock.calls).toEqual([[MODEL_FRAME]])
  })

  it('opens the settings on the requested tab', async () => {
    const w = await open({ element: 'web', tab: 'exposures' })
    expect(background(w).props('openSettings')).toBe(true)
    expect(background(w).props('requestedTab')).toBe('exposures')
    // the panel reports the request consumed, and DataFlow clears it
    await background(w).vm.$emit('requested-tab-applied')
    expect(background(w).props('requestedTab')).toBeNull()
  })

  it('only selects for an unknown tab', async () => {
    const w = await open({ element: 'web', tab: 'history' })
    expect(store.setSelectedItem).toHaveBeenCalledWith({ item: nodes[0] })
    expect(background(w).props('openSettings')).toBe(false)
    expect(background(w).props('requestedTab')).toBeNull()
  })

  it('only selects for a tab the element does not show (Zoning on a component)', async () => {
    const w = await open({ element: 'web', tab: 'zoning' })
    expect(store.setSelectedItem).toHaveBeenCalledWith({ item: nodes[0] })
    expect(background(w).props('openSettings')).toBe(false)
  })

  it('selects nothing for an element that is not in the loaded model, and says so', async () => {
    const w = await open({ element: 'elsewhere', tab: 'general' })
    expect(store.setSelectedItem).not.toHaveBeenCalled()
    expect(flow.addSelectedNodes).not.toHaveBeenCalled()
    expect(flow.fitView.mock.calls).toEqual([[MODEL_FRAME]])
    expect(background(w).props('openSettings')).toBe(false)
    expect((w.vm as any).snackBar).toEqual({ show: true, message: 'The linked element is not in this model.', color: 'warning' })
  })

  it('says nothing when the link names no element, or only selects', async () => {
    expect(((await open({})).vm as any).snackBar.show).toBe(false)
    expect(((await open({ element: 'web', tab: 'history' })).vm as any).snackBar.show).toBe(false)
  })

  it('does nothing after a failed load, even for the root boundary the store still holds, and says nothing', async () => {
    const w = await open({ element: 'root', tab: 'general' }, false)
    expect(store.setSelectedItem).not.toHaveBeenCalled()
    // a failed load is not a missing element: no warning
    expect((w.vm as any).snackBar.show).toBe(false)
  })

  it('does nothing when another model is opened after the load but before the canvas settles', async () => {
    resetStore(true)
    query.value = { id: 'm1', element: 'web' }
    const w = mount(DataFlow, { global: { stubs: { teleport: true, 'v-snackbar': true, 'v-progress-circular': true } } })
    flow.onInit?.()
    await flushPromises() // m1's load resolved; its settle timer is pending
    await background(w).vm.$emit('open-model', 'm2') // the store now holds m2, which has an element of the same id
    await flushPromises()
    vi.advanceTimersByTime(100)
    await flushPromises()
    expect(store.modelId).toBe('m2')
    expect(store.setSelectedItem).not.toHaveBeenCalled()
  })

  it('does nothing when a newer load overtook this one, and does not keep the link for later', async () => {
    const w = await open({ element: 'web' }, 'overtaken')
    expect(store.setSelectedItem).not.toHaveBeenCalled()
    // the user comes back to the linked model: the link was one attempt, so it does not apply now
    resetStore(true)
    await background(w).vm.$emit('open-model', 'm1')
    await flushPromises()
    vi.advanceTimersByTime(100)
    await flushPromises()
    expect(store.setSelectedItem).not.toHaveBeenCalled()
  })

  it('frames the model as before when the link names no element', async () => {
    const w = await open({})
    expect(store.setSelectedItem).not.toHaveBeenCalled()
    expect(flow.fitView.mock.calls).toEqual([[MODEL_FRAME]])
    expect(background(w).props('openSettings')).toBe(false)
  })

  it('is applied once: reopening the linked model does not apply it again', async () => {
    const w = await open({ element: 'web' })
    store.setSelectedItem.mockClear()
    await background(w).vm.$emit('open-model', 'm1')
    await flushPromises()
    vi.advanceTimersByTime(100)
    await flushPromises()
    expect(store.setSelectedItem).not.toHaveBeenCalled()
  })
})

describe('DataFlow — a link onto a holder’s link values', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    flow.onInit = null
    nav.push.mockClear()
    nav.back.mockClear()
    nav.state = {}
  })
  afterEach(() => { vi.useRealTimers() })

  it('asks the settings for the holder’s Data tab on the item, with no loose tab request', async () => {
    const w = await open({ element: 'db', tab: 'data', dataFilter: 'own', dataItem: 'card', linkItem: 'card' })
    expect(background(w).props('openSettings')).toBe(true)
    expect(background(w).props('requestedTab')).toBeNull()
    expect(background(w).props('requestedData')).toMatchObject({ holderId: 'db', filter: 'own', itemId: 'card', linkItem: 'card' })
    await background(w).vm.$emit('requested-data-applied')
    expect(background(w).props('requestedData')).toBeNull()
  })

  it('asks nothing of a data flow’s Data tab but the tab', async () => {
    const w = await open({ element: 'f1', tab: 'data', dataFilter: 'own' })
    expect(background(w).props('requestedData')).toBeFalsy()
    expect(background(w).props('requestedTab')).toBe('data')
  })

  it('says when the linked item is no longer on the holder, naming the holder as the model does', async () => {
    const w = await open({ element: 'db', tab: 'data', dataFilter: 'own', dataItem: 'gone' })
    expect(shared(w).text()).toBe('The linked data item is no longer on Ledger.')
    expect(background(w).props('requestedData')).toMatchObject({ holderId: 'db', filter: 'own', itemId: undefined })
  })

  it('says what a link opened, from the names the model gives, in a line a screen reader hears', async () => {
    const quiet = await open({ element: 'web' })
    expect(live(quiet).attributes('aria-live')).toBe('polite')
    expect(live(quiet).text()).toBe('')
    expect(live(await open({ element: 'db', tab: 'data', dataFilter: 'own', back: BACK })).text())
      .toBe('Opened Ledger’s Data tab from Analysis Results. Back is at the top right.')
    expect(live(await open({ element: 'db', tab: 'data', dataFilter: 'own' })).text()).toBe('Opened Ledger’s Data tab.')
  })

  it('names where Back is once the asked-for expanded view opens, or does not', async () => {
    const opened = await open({ element: 'db', tab: 'data', linkItem: 'card', back: BACK })
    expect(live(opened).text()).toBe('')
    await background(opened).vm.$emit('back-carried', true)
    expect(live(opened).text()).toBe('Opened Ledger’s Data tab from Analysis Results. Back is in the expanded view’s header.')
    const refused = await open({ element: 'db', tab: 'data', linkItem: 'card', back: BACK })
    await background(refused).vm.$emit('link-message', 'Data holdings are not available here: no module that records them is loaded.')
    expect(live(refused).text()).toBe('Opened Ledger’s Data tab from Analysis Results. Back is at the top right.')
  })
})

describe('DataFlow — a link onto a data item’s dialog', () => {
  const itemEditor = (w: ReturnType<typeof mount>) => w.findComponent({ name: 'DataItemEditor' })

  beforeEach(() => {
    vi.useFakeTimers()
    flow.onInit = null
    itemOpen.mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  it('opens the item’s dialog over the loaded model, selecting nothing, and says so', async () => {
    const w = await open({ view: 'item', dataItem: 'card' })
    expect(itemOpen).toHaveBeenCalledWith({ action: 'edit', itemId: 'card' })
    expect(store.setSelectedItem).not.toHaveBeenCalled()
    expect(itemEditor(w).props('holdingLinks')).toBe(true)
    expect(live(w).text()).toBe('Opened Card’s Data dialog.')
    expect(live(await open({ view: 'item', dataItem: 'card', back: BACK })).text())
      .toBe('Opened Card’s Data dialog from Analysis Results. Back is at the top right once it closes.')
  })

  // A data item has no place on the canvas: a link that names it as its element opens its dialog, as an item link does.
  it('opens it for a link that names the item as its element, on Exposures when asked, selecting nothing', async () => {
    const w = await open({ element: 'card', tab: 'exposures' })
    expect(itemOpen).toHaveBeenCalledWith({ action: 'edit', itemId: 'card', tab: 'exposures' })
    expect(store.setSelectedItem).not.toHaveBeenCalled()
    expect(flow.fitView.mock.calls).toEqual([[MODEL_FRAME]])
    expect(background(w).props('openSettings')).toBe(false)
    expect((w.vm as any).snackBar.show).toBe(false)
    expect(live(w).text()).toBe('Opened Card’s Data dialog.')
    itemOpen.mockClear()
    await open({ element: 'card', tab: 'general' })
    expect(itemOpen).toHaveBeenCalledWith({ action: 'edit', itemId: 'card' })
  })

  it('opens nothing for an item the model does not have, and says so', async () => {
    const w = await open({ view: 'item', dataItem: 'gone' })
    expect(itemOpen).not.toHaveBeenCalled()
    expect(shared(w).text()).toBe('The linked data item is not in this model.')
  })

  it('says a missing item beside Back, when the link has a way back', async () => {
    const w = await open({ view: 'item', dataItem: 'gone', back: BACK })
    expect(itemOpen).not.toHaveBeenCalled()
    expect(backBar(w).find('.dt-back-note').text()).toBe('The linked data item is not in this model.')
    expect(shared(w).exists()).toBe(false)
  })

  it('opens nothing before the model has loaded', async () => {
    await open({ view: 'item', dataItem: 'card' }, false)
    expect(itemOpen).not.toHaveBeenCalled()
  })

  it('lands on a holder’s Data tab on the item when the dialog follows it', async () => {
    const w = await open({ view: 'item', dataItem: 'card' })
    await itemEditor(w).vm.$emit('open-holding', { itemId: 'card', holderId: 'db' })
    expect(background(w).props('openSettings')).toBe(true)
    expect(background(w).props('requestedData')).toMatchObject({ holderId: 'db', filter: 'own', itemId: 'card' })
    expect(live(w).text()).toBe('Opened Ledger’s Data tab.')
  })

  it('says a holder the model no longer has, and puts focus on the editor', async () => {
    const w = await open({ view: 'item', dataItem: 'card' })
    ;(document.activeElement as HTMLElement | null)?.blur()
    await itemEditor(w).vm.$emit('open-holding', { itemId: 'card', holderId: 'gone' })
    await flushPromises()
    expect(shared(w).text()).toBe('The linked element is not in this model.')
    expect(background(w).props('openSettings')).toBe(false)
    expect(document.activeElement?.classList.contains(BACK_FOCUS.canvasClass)).toBe(true)
  })

  it('puts focus back on the editor once the dialog has gone, closed or with its item deleted', async () => {
    for (const [event, arg] of [['closed', 'added'], ['deleted', 'card']] as const) {
      const w = await open({ view: 'item', dataItem: 'card' })
      ;(document.activeElement as HTMLElement | null)?.blur()
      await itemEditor(w).vm.$emit(event, arg)
      await flushPromises()
      expect(document.activeElement?.classList.contains(BACK_FOCUS.canvasClass), event).toBe(true)
    }
  })
})

describe('DataFlow — the way back', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    flow.onInit = null
    nav.push.mockClear()
    nav.back.mockClear()
    nav.state = {}
    nav.afterEach = []
    nav.onError = []
  })
  afterEach(() => { vi.useRealTimers() })

  it('offers Back once the link has settled, at the top end, under one label, until dismissed', async () => {
    const w = await open({ element: 'db', tab: 'data', back: BACK })
    expect(backBar(w).find('.dt-back-text').text()).toBe('Opened from Analysis Results')
    expect(backBar(w).find('.dt-back-action').text()).toBe('Back to Analysis Results')
    expect(backBar(w).attributes('data-location')).toBe('top end')
    expect(backBar(w).attributes('data-timeout')).toBe('-1')
    expect(w.findAll('.stub-snackbar').length).toBe(1)
    const dismiss = backBar(w).find('.dt-back-dismiss')
    expect(dismiss.attributes('aria-label')).toBe('Dismiss way back')
    await dismiss.trigger('click')
    expect(backBar(w).exists()).toBe(false)
  })

  it('puts focus after Dismiss on the shown Data tab, else the settings window, else the model settings button', async () => {
    const onDataTab = await open({ element: 'db', tab: 'data', dataFilter: 'own', back: BACK })
    await backBar(onDataTab).find('.dt-back-dismiss').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(onDataTab.find(`.${BACK_FOCUS.dataTabClass}`).element)
    // One editor on the page at a time.
    mounted.pop()!.unmount()
    // Another tab shown: the Data tab is still mounted, but hidden, and is skipped.
    const onSettings = await open({ element: 'db', tab: 'general', back: BACK })
    expect(onSettings.find(`.${BACK_FOCUS.dataTabClass}`).exists()).toBe(true)
    await backBar(onSettings).find('.dt-back-dismiss').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(onSettings.find(`.${BACK_FOCUS.settingsClass}`).element)
    mounted.pop()!.unmount()
    const onCanvas = await open({ element: 'db', back: BACK })
    await backBar(onCanvas).find('.dt-back-dismiss').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(onCanvas.find(`[aria-label="${BACK_FOCUS.modelSettingsLabel}"]`).element)
  })

  it('puts focus after Dismiss on the canvas when there is no model, and its settings button is not there', async () => {
    resetStore(true)
    query.value = { back: BACK }
    const w = mount(DataFlow, { global: { stubs }, attachTo: document.body })
    mounted.push(w)
    flow.onInit?.()
    await flushPromises()
    await backBar(w).find('.dt-back-dismiss').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find(`.${BACK_FOCUS.canvasClass}`).element)
  })

  it('tells the settings window once Back is dismissed, so no view opens with it later', async () => {
    const w = await open({ element: 'db', tab: 'data', linkItem: 'card', back: BACK })
    expect(background(w).props('backDismissed')).toBe(false)
    await backBar(w).find('.dt-back-dismiss').trigger('click')
    expect(background(w).props('backDismissed')).toBe(true)
  })

  it('keeps the shared snackbar at the top, and a message there does not replace Back', async () => {
    const w = await open({ element: 'db', back: BACK })
    await background(w).vm.$emit('update:snackBar', { show: true, message: 'Saved', color: 'success' })
    expect(shared(w).attributes('data-location')).toBe('top')
    expect(shared(w).text()).toBe('Saved')
    expect(backBar(w).text()).toContain('Back to Analysis Results')
  })

  it('says what the landing could not do beside Back, while Back shows, and in the shared snackbar otherwise', async () => {
    const missing = await open({ element: 'elsewhere', back: BACK })
    expect(backBar(missing).find('.dt-back-note').text()).toBe('The linked element is not in this model.')
    expect(shared(missing).exists()).toBe(false)
    const gone = await open({ element: 'db', tab: 'data', dataFilter: 'own', dataItem: 'gone', back: BACK })
    expect(backBar(gone).find('.dt-back-note').text()).toBe('The linked data item is no longer on Ledger.')
    await background(gone).vm.$emit('link-message', 'Holding details could not be read.')
    expect(backBar(gone).find('.dt-back-note').text()).toBe('Holding details could not be read.')
    expect(shared(gone).exists()).toBe(false)
    await backBar(gone).find('.dt-back-dismiss').trigger('click')
    await background(gone).vm.$emit('link-message', 'Holding details could not be read.')
    expect(shared(gone).text()).toBe('Holding details could not be read.')
    const none = await open({ element: 'db', tab: 'data', dataFilter: 'own' })
    await background(none).vm.$emit('link-message', 'Holding details could not be read.')
    expect(shared(none).text()).toBe('Holding details could not be read.')
  })

  it('goes back by the route found, through history when the page before is the way back', async () => {
    const pushed = await open({ element: 'db', back: '/analysisresults?id=a1#copies' })
    await backBar(pushed).find('.dt-back-action').trigger('click')
    expect(nav.push).toHaveBeenCalledWith({ name: 'analysisresults', query: { id: 'a1' } })
    mounted.pop()!.unmount()
    nav.push.mockClear()
    nav.state = { back: '/analysisresults?id=a1#copies' }
    const backed = await open({ element: 'db', back: '/analysisresults?id=a1#copies' })
    await backBar(backed).find('.dt-back-action').trigger('click')
    expect(nav.back).toHaveBeenCalledTimes(1)
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('offers Back after a failed load, and for an element the model does not have', async () => {
    expect(backBar(await open({ element: 'db', back: BACK }, false)).exists()).toBe(true)
    expect(backBar(await open({ element: 'elsewhere', back: BACK })).exists()).toBe(true)
  })

  it('offers Back with no model to load', async () => {
    resetStore(true)
    query.value = { back: BACK }
    const w = mount(DataFlow, { global: { stubs } })
    mounted.push(w)
    flow.onInit?.()
    await flushPromises()
    expect(backBar(w).exists()).toBe(true)
  })

  it('does not offer Back while the model loads, nor when the first load was overtaken by a newer one still loading', async () => {
    resetStore(true)
    query.value = { id: 'm1', element: 'db', back: BACK }
    const w = mount(DataFlow, { global: { stubs } })
    mounted.push(w)
    flow.onInit?.()
    await flushPromises()
    expect(backBar(w).exists()).toBe(false)
    let finish: (v: unknown) => void = () => {}
    store.fetchData = vi.fn(() => new Promise(resolve => { finish = resolve }))
    await background(w).vm.$emit('open-model', 'm2')
    await flushPromises()
    vi.advanceTimersByTime(100)
    await flushPromises()
    expect(backBar(w).exists()).toBe(false)
    finish({ components: [], boundaries: [], dataFlows: [] })
    await flushPromises()
    vi.advanceTimersByTime(100)
    await flushPromises()
    expect(backBar(w).exists()).toBe(true)
  })

  it('shows Back in its snackbar until an expanded view carries it, and again once that view is gone', async () => {
    const w = await open({ element: 'db', tab: 'data', linkItem: 'card', back: BACK })
    expect(background(w).props('requestedData')).toMatchObject({
      linkItem: 'card',
      back: { to: { name: 'analysisresults', query: { id: 'a1' } }, path: '/analysisresults?id=a1', title: 'Analysis Results' },
    })
    // While the view waits for the link fields, Back is in the snackbar: never in no place.
    expect(backBar(w).exists()).toBe(true)
    await background(w).vm.$emit('back-carried', true)
    expect(backBar(w).exists()).toBe(false)
    await background(w).vm.$emit('back-carried', false)
    expect(backBar(w).exists()).toBe(true)
    await backBar(w).find('.dt-back-dismiss').trigger('click')
    await background(w).vm.$emit('back-carried', false)
    expect(backBar(w).exists()).toBe(false)
  })

  it('shows no Back while the expanded view’s own Back leaves, and again if that leave fails', async () => {
    const w = await open({ element: 'db', tab: 'data', linkItem: 'card', back: BACK })
    await background(w).vm.$emit('back-carried', true)
    await background(w).vm.$emit('link-leave')
    await background(w).vm.$emit('back-carried', false)
    expect(backBar(w).exists()).toBe(false)
    nav.onError.forEach(cb => cb(new Error('a guard failed')))
    await flushPromises()
    expect(backBar(w).exists()).toBe(true)
    await background(w).vm.$emit('link-leave')
    await flushPromises()
    expect(backBar(w).exists()).toBe(false)
    nav.afterEach.forEach(cb => cb({ path: '/analysisresults', fullPath: '/analysisresults?id=a1' }, { path: '/dataflow', fullPath: '/dataflow?id=m1' }, new Error('aborted')))
    await flushPromises()
    expect(backBar(w).exists()).toBe(true)
  })

  it('shows Back again after a leave that ended in the editor, as a move to another model does', async () => {
    const w = await open({ element: 'db', tab: 'data', linkItem: 'card', back: BACK })
    await background(w).vm.$emit('back-carried', true)
    await background(w).vm.$emit('link-leave')
    await background(w).vm.$emit('back-carried', false)
    expect(backBar(w).exists()).toBe(false)
    nav.afterEach.forEach(cb => cb({ path: '/dataflow', fullPath: '/dataflow?id=m2' }, { path: '/dataflow', fullPath: '/dataflow?id=m1' }))
    await flushPromises()
    expect(backBar(w).exists()).toBe(true)
  })

  it('offers no Back the editor would not take', async () => {
    for (const back of ['//evil.example', '/dataflow?id=m2', 'https://evil.example/analysisresults']) {
      expect(backBar(await open({ element: 'db', back })).exists()).toBe(false)
    }
  })
})

describe('DataFlow — Data holdings, from a link, from the rail and back', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    flow.onInit = null
    rail.holdings = true
    nav.push.mockClear()
    nav.back.mockClear()
    nav.state = {}
    nav.afterEach = []
    nav.onError = []
  })
  afterEach(() => { vi.useRealTimers() })

  const modelDialog = (w: ReturnType<typeof mount>) => w.findComponent({ name: 'ModelDialog' })
  const holdings = (w: ReturnType<typeof mount>) => w.findComponent({ name: 'LinkValuesOverviewDialog' })
  const fromRail = async (w: ReturnType<typeof mount>) => {
    await background(w).vm.$emit('open-holdings')
    await flushPromises()
  }
  const holdingsButton = (w: ReturnType<typeof mount>) => w.find(`[aria-label="${BACK_FOCUS.holdingsLabel}"]`)
  const VIEW = { search: 'card', notRecorded: true, disagree: false, types: [], values: {}, group: 'item' }
  const BACK_LINK = { to: { name: 'analysisresults', query: { id: 'a1' } }, path: '/analysisresults?id=a1', title: 'Analysis Results' }

  it('opens Data holdings with the filter, the grouping and the way back, only with no element', async () => {
    const w = await open({ view: 'links', linkFilter: 'not-recorded', group: 'item', back: BACK })
    expect(holdings(w).props()).toMatchObject({
      modelId: 'm1', initialView: { notRecorded: true, group: 'item' }, back: BACK_LINK, landing: true,
    })
    expect(modelDialog(w).exists()).toBe(false)
    expect(holdings(await open({ element: 'db', view: 'links' })).exists()).toBe(false)
  })

  it('takes no longer the model dialog’s tab: that link opens nothing', async () => {
    const w = await open({ modelTab: 'links' })
    expect(holdings(w).exists()).toBe(false)
    expect(modelDialog(w).exists()).toBe(false)
  })

  it('opens from the rail with the default view, no way back and nothing to say', async () => {
    const w = await open({})
    await fromRail(w)
    expect(holdings(w).props()).toMatchObject({ modelId: 'm1', initialView: undefined, back: undefined, landing: false })
  })

  it('opens on one holding asked from an item’s holders list, with no way back and nothing to say', async () => {
    const w = await open({})
    const view = { group: 'item', itemId: 'd1', holderId: 'db' }
    await background(w).vm.$emit('open-holdings', view)
    await flushPromises()
    expect(holdings(w).props()).toMatchObject({ modelId: 'm1', initialView: view, back: undefined, landing: false })
  })

  it('leaves Back to Data holdings for as long as it is open with it, apart from the expanded view', async () => {
    const w = await open({ view: 'links', back: BACK })
    expect(backBar(w).exists()).toBe(false)
    await background(w).vm.$emit('back-carried', false)
    expect(backBar(w).exists()).toBe(false)
    await holdings(w).vm.$emit('close')
    await flushPromises()
    expect(backBar(w).exists()).toBe(true)
  })

  it('says what the link opened once the dialog knows, whenever that is', async () => {
    const lines: Record<string, string> = {
      shown: 'Opened Data holdings from Analysis Results. Back is in its header.',
      unreadable: 'Opened Data holdings from Analysis Results. Holding details could not be read. Back is in its header.',
    }
    for (const [outcome, line] of Object.entries(lines)) {
      const w = await open({ view: 'links', back: BACK })
      expect(live(w).text()).toBe('')
      await holdings(w).vm.$emit('landing', outcome)
      expect(live(w).text()).toBe(line)
      // The dialog says it itself, and carries Back: nothing at the top beside it.
      expect(backBar(w).exists()).toBe(false)
      expect(shared(w).exists()).toBe(false)
      mounted.pop()!.unmount()
    }
    const plain = await open({ view: 'links' })
    await holdings(plain).vm.$emit('landing', 'shown')
    expect(live(plain).text()).toBe('Opened Data holdings.')
  })

  it('says nothing for a dialog the link opened and that closed before it knew, nor for one opened again', async () => {
    const w = await open({ view: 'links', back: BACK })
    await holdings(w).vm.$emit('close')
    await flushPromises()
    await fromRail(w)
    await holdings(w).vm.$emit('landing', 'shown')
    expect(live(w).text()).toBe('')
  })

  it('says nothing for a link’s dialog once another model is opened', async () => {
    const w = await open({ view: 'links' })
    await background(w).vm.$emit('open-model', 'm2')
    await flushPromises()
    expect(holdings(w).exists()).toBe(false)
    await fromRail(w)
    await holdings(w).vm.$emit('landing', 'shown')
    expect(live(w).text()).toBe('')
  })

  it('says what a hop opened, and where the way back to Data holdings is', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', itemId: 'card', view: VIEW })
    await flushPromises()
    expect(live(w).text()).toBe('Opened Ledger’s Data tab. Back to Data holdings is at the top right.')
  })

  it('opens a flow named in Data holdings on its Attributes tab, with the same way back', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-flow', { flowId: 'f1', view: VIEW })
    await flushPromises()
    expect(store.selectedItem).toEqual(edges[0])
    expect(background(w).props()).toMatchObject({ openSettings: true, requestedTab: 'attributes', requestedTabElement: 'f1' })
    expect(live(w).text()).toContain('Attributes tab. Back to Data holdings is at the top right.')
    expect(backBar(w).find('.dt-back-links').exists()).toBe(true)
    await background(w).vm.$emit('requested-tab-applied')
    expect(background(w).props()).toMatchObject({ requestedTab: null, requestedTabElement: null })
  })

  it('opens a flow named in an element’s holding details, with no way back, and says when it is gone', async () => {
    const w = await open({})
    await background(w).vm.$emit('open-flow', 'f1')
    await flushPromises()
    expect(background(w).props()).toMatchObject({ openSettings: true, requestedTab: 'attributes', requestedTabElement: 'f1' })
    expect(backBar(w).exists()).toBe(false)
    await background(w).vm.$emit('requested-tab-applied')
    await background(w).vm.$emit('open-flow', 'gone')
    await flushPromises()
    expect(background(w).props('requestedTab')).toBeNull()
    expect(shared(w).text()).toContain('The linked element is not in this model.')
  })

  it('opens a boundary named in the Zoning overview on its Zoning tab, and says when it is gone', async () => {
    const w = await open({})
    await background(w).vm.$emit('open-zoning', 'dmz')
    await flushPromises()
    expect(store.selectedItem).toMatchObject({ id: 'dmz' })
    expect(background(w).props()).toMatchObject({ openSettings: true, requestedTab: 'zoning', requestedTabElement: 'dmz' })
    expect(live(w).text()).toBe('Opened dmz’s Zoning tab.')
    await background(w).vm.$emit('requested-tab-applied')
    await background(w).vm.$emit('open-zoning', 'gone')
    await flushPromises()
    expect(background(w).props('requestedTab')).toBeNull()
    expect(shared(w).text()).toContain('The linked element is not in this model.')
  })

  it('forgets the way back to Data holdings when another model is opened', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    expect(backBar(w).find('.dt-back-links').exists()).toBe(true)
    await background(w).vm.$emit('open-model', 'm2')
    await flushPromises()
    expect(backBar(w).exists()).toBe(false)
  })

  it('offers Back to Data holdings first, each way back with its own icon, the editor’s Back saying it leaves', async () => {
    const w = await open({ view: 'links', back: BACK })
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    const buttons = backBar(w).findAll('button').map(b => b.element)
    const links = backBar(w).find('.dt-back-links')
    const leave = backBar(w).find('.dt-back-action')
    expect(buttons.indexOf(links.element as HTMLButtonElement)).toBeLessThan(buttons.indexOf(leave.element as HTMLButtonElement))
    expect(links.attributes('prepend-icon')).toBe('mdi-table-arrow-left')
    expect(leave.attributes('prepend-icon')).toBe('mdi-arrow-left')
    expect(leave.element.closest('[data-tooltip]')?.getAttribute('data-tooltip')).toBe('Leave the editor')
  })

  it('takes one press of the snackbar’s Back for one step', async () => {
    const w = await open({ element: 'db', back: BACK })
    const back = backBar(w).find('.dt-back-action').element as HTMLButtonElement
    back.click()
    back.click()
    await flushPromises()
    expect(nav.push).toHaveBeenCalledTimes(1)
  })

  it('leaves focus to the Data tab after a hop, though the dialog then says it closed', async () => {
    const w = await open({})
    await fromRail(w)
    // As the dialog does it: the hop, then its own close, in one turn.
    const dialog = holdings(w)
    dialog.vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    dialog.vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).not.toBe(holdingsButton(w).element)
  })

  it('keeps the way back to Data holdings, and puts focus on its rail button, for a holder that is gone', async () => {
    const w = await open({})
    await fromRail(w)
    const dialog = holdings(w)
    dialog.vm.$emit('open-holder', { holderId: 'gone', view: VIEW })
    dialog.vm.$emit('close')
    await flushPromises()
    expect(backBar(w).find('.dt-back-links').exists()).toBe(true)
    expect(document.activeElement).toBe(holdingsButton(w).element)
  })

  it('forgets what the link asked of the dialog once it closes or hops to a holder', async () => {
    for (const [event, payload] of [['close'], ['open-holder', { holderId: 'db', view: VIEW }]] as const) {
      const w = await open({ view: 'links', linkFilter: 'not-recorded', back: BACK })
      await holdings(w).vm.$emit(event, payload)
      await flushPromises()
      expect(holdings(w).exists()).toBe(false)
      await fromRail(w)
      expect(holdings(w).props()).toMatchObject({ initialView: undefined, back: undefined, landing: false })
    }
  })

  it('hops to the holder’s Data tab on its item in place: no navigation, the URL as it was', async () => {
    const w = await open({ view: 'links' })
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', itemId: 'card', view: VIEW })
    await flushPromises()
    expect(store.setSelectedItem).toHaveBeenCalledWith({ item: nodes[1] })
    expect(background(w).props('openSettings')).toBe(true)
    expect(background(w).props('requestedData')).toMatchObject({ holderId: 'db', filter: 'own', itemId: 'card' })
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('says when the holder is no longer in the model', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'gone', view: VIEW })
    await flushPromises()
    expect(shared(w).text()).toBe('The linked element is not in this model.')
  })

  it('offers Back to Data holdings after a hop, which reopens the dialog as it was, once', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', itemId: 'card', view: VIEW })
    await flushPromises()
    expect(backBar(w).find('.dt-back-text').text()).toBe('Opened from Data holdings')
    expect(backBar(w).find('.dt-back-action').exists()).toBe(false)
    await backBar(w).find('.dt-back-links').trigger('click')
    await flushPromises()
    expect(holdings(w).props()).toMatchObject({ initialView: VIEW, back: undefined, landing: false })
    expect(nav.push).not.toHaveBeenCalled()
    await holdings(w).vm.$emit('close')
    await flushPromises()
    expect(backBar(w).exists()).toBe(false)
  })

  it('offers both ways back after a hop from a linked dialog; Dismiss ends both', async () => {
    const w = await open({ view: 'links', back: BACK })
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    expect(backBar(w).find('.dt-back-action').text()).toBe('Back to Analysis Results')
    expect(backBar(w).find('.dt-back-links').text()).toBe('Back to Data holdings')
    await backBar(w).find('.dt-back-dismiss').trigger('click')
    expect(backBar(w).exists()).toBe(false)
  })

  it('forgets the way back to Data holdings when the view is opened from the rail', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    await fromRail(w)
    expect(holdings(w).props('initialView')).toBeUndefined()
    await holdings(w).vm.$emit('close')
    await flushPromises()
    expect(backBar(w).exists()).toBe(false)
  })

  it('keeps the way back to Data holdings while the model settings are opened and closed', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    await background(w).vm.$emit('edit-model')
    await flushPromises()
    expect(modelDialog(w).attributes('link-values')).toBeUndefined()
    await modelDialog(w).vm.$emit('model:closed')
    await flushPromises()
    expect(backBar(w).find('.dt-back-links').exists()).toBe(true)
  })

  it('keeps the model settings open when their save is refused, and closes them when it works', async () => {
    const w = await open({})
    await background(w).vm.$emit('edit-model')
    await flushPromises()
    await modelDialog(w).vm.$emit('model:saved', false, 'Connection failed')
    await flushPromises()
    expect(modelDialog(w).exists()).toBe(true)
    await modelDialog(w).vm.$emit('model:saved', true)
    await flushPromises()
    expect(modelDialog(w).exists()).toBe(false)
  })

  it('gives a dialog reopened after Back was dismissed no Back', async () => {
    const w = await open({ view: 'links', back: BACK })
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    await backBar(w).find('.dt-back-dismiss').trigger('click')
    // A later hop gives the way back to Data holdings again, alone.
    await fromRail(w)
    await holdings(w).vm.$emit('open-holder', { holderId: 'db', view: VIEW })
    await flushPromises()
    await backBar(w).find('.dt-back-links').trigger('click')
    await flushPromises()
    expect(holdings(w).props('back')).toBeUndefined()
  })

  it('puts focus on the rail’s Data holdings button once the dialog closes', async () => {
    const w = await open({})
    await fromRail(w)
    await holdings(w).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(holdingsButton(w).element)
  })

  it('puts focus on the model settings button when the Data holdings button is not there', async () => {
    // The stub reads the flag as it renders: no module contributes a column here.
    rail.holdings = false
    const w = await open({ view: 'links' })
    expect(holdingsButton(w).exists()).toBe(false)
    await holdings(w).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(w.find(`[aria-label="${BACK_FOCUS.modelSettingsLabel}"]`).element)
  })

  it('puts focus on the model settings button once that dialog closes', async () => {
    const w = await open({})
    await background(w).vm.$emit('edit-model')
    await modelDialog(w).vm.$emit('model:closed')
    await flushPromises()
    expect(document.activeElement).toBe(w.find(`[aria-label="${BACK_FOCUS.modelSettingsLabel}"]`).element)
  })
})

// The home page lists the models the user opened last: the editor records a model once it has loaded.
describe('DataFlow — the recently opened models', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    flow.onInit = null
    recent.recordOpen.mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  it('records the model the editor loaded', async () => {
    resetStore(true)
    store.getModelData = vi.fn().mockResolvedValue({ id: 'm1', name: 'Payments' })
    query.value = { id: 'm1' }
    mount(DataFlow, { global: { stubs: { teleport: true, 'v-snackbar': true, 'v-progress-circular': true } } })
    await flushPromises()
    expect(recent.recordOpen).toHaveBeenCalledExactlyOnceWith({ id: 'm1', name: 'Payments' })
  })

  it('records a model opened from inside the editor', async () => {
    const w = await open({})
    recent.recordOpen.mockClear()
    store.getModelData = vi.fn().mockResolvedValue({ id: 'm2', name: 'Other' })
    await background(w).vm.$emit('open-model', 'm2')
    await flushPromises()
    expect(recent.recordOpen).toHaveBeenCalledExactlyOnceWith({ id: 'm2', name: 'Other' })
  })

  it('does not record a model whose load came back after another model was opened', async () => {
    const w = await open({})
    recent.recordOpen.mockClear()
    let resolveM2: (m: unknown) => void = () => {}
    store.getModelData = vi.fn()
      .mockReturnValueOnce(new Promise(resolve => { resolveM2 = resolve }))
      .mockResolvedValueOnce({ id: 'm3', name: 'Third' })
    await background(w).vm.$emit('open-model', 'm2')
    await background(w).vm.$emit('open-model', 'm3')
    await flushPromises()
    resolveM2({ id: 'm2', name: 'Other' })
    await flushPromises()
    expect(recent.recordOpen.mock.calls).toEqual([[{ id: 'm3', name: 'Third' }]])
  })

  it('does not record the first model when its load came back after another model was opened', async () => {
    resetStore(true)
    let resolveM1: (m: unknown) => void = () => {}
    store.getModelData = vi.fn()
      .mockReturnValueOnce(new Promise(resolve => { resolveM1 = resolve }))
      .mockResolvedValueOnce({ id: 'm2', name: 'Other' })
    query.value = { id: 'm1' }
    const w = mount(DataFlow, { global: { stubs: { teleport: true, 'v-snackbar': true, 'v-progress-circular': true } } })
    await flushPromises()
    await background(w).vm.$emit('open-model', 'm2')
    await flushPromises()
    resolveM1({ id: 'm1', name: 'Payments' })
    await flushPromises()
    expect(recent.recordOpen.mock.calls).toEqual([[{ id: 'm2', name: 'Other' }]])
  })
})
