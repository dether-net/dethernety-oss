// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'

// The editor's side of the Data holdings dialog: opened from the rail on the open model, it passes on what the item's
// Data dialog over it asks of the editor, an issue to raise and a message to show. The dialog itself is tested on its
// own.

const { nodes, edges, router, BackgroundStub, HoldingsStub } = vi.hoisted(() => {
  const nodes = [{ id: 'web', type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: 'web' } }]
  const edges: unknown[] = []
  const router = { push: vi.fn(), afterEach: vi.fn(() => () => {}), onError: vi.fn(() => () => {}) }
  const BackgroundStub = { name: 'DataFlowBackground', emits: ['open-holdings'], template: '<div />' }
  const HoldingsStub = {
    name: 'LinkValuesOverviewDialog',
    props: ['modelId', 'modelName', 'initialView', 'back', 'landing'],
    emits: ['close', 'open-holder', 'landing', 'redirect:issue', 'update:snackBar'],
    template: '<div class="holdings-stub" />',
  }
  return { nodes, edges, router, BackgroundStub, HoldingsStub }
})

vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))
vi.mock('@vue-flow/core', async () => {
  const { ref: vref } = await import('vue')
  const noop = () => {}
  return {
    VueFlow: { name: 'VueFlow', template: '<div class="vue-flow-stub"><slot /></div>' },
    MarkerType: { ArrowClosed: 'arrowclosed' },
    getRectOfNodes: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    useVueFlow: () => ({
      onInit: noop, onNodeDrag: noop, onNodeDragStop: noop, onConnect: noop, onNodesChange: noop, onEdgesChange: noop,
      onNodeDoubleClick: noop, onEdgeDoubleClick: noop,
      applyNodeChanges: noop, applyEdgeChanges: noop, updateNode: noop,
      getIntersectingNodes: () => [],
      getNodes: vref(nodes),
      getEdges: vref(edges),
      addSelectedNodes: noop,
      addSelectedEdges: noop,
      screenToFlowCoordinate: (p: unknown) => p,
      fitView: noop,
    }),
  }
})
vi.mock('@vue-flow/controls', () => ({ Controls: { name: 'Controls', template: '<div />' } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { id: 'm1' } }),
  useRouter: () => router,
  onBeforeRouteLeave: vi.fn(),
  onBeforeRouteUpdate: vi.fn(),
}))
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
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => store, crownJewelClass: () => '' }))
vi.mock('@/composables/useRecentModels', () => ({ useRecentModels: () => ({ recordOpen: vi.fn() }) }))

vi.mock('@/components/DataFlow/LinkValuesOverviewDialog.vue', () => ({ default: HoldingsStub }))
vi.mock('@/components/DataFlow/DataFlowBackground.vue', () => ({ default: BackgroundStub }))
vi.mock('@/components/DataFlow/CanvasSearch.vue', () => ({ default: { name: 'CanvasSearch', template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/ProcessNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/StoreNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/ExtEntNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/BoundaryNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/General/ConfirmDeleteDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/DataFlow/ConfirmEdgeRerouteDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/Model/ModelDialog.vue', () => ({ default: { template: '<div />' } }))

import DataFlow from '../DataFlow.vue'

let wrapper: VueWrapper<any> | null = null
const open = async () => {
  Object.assign(store, {
    nodes, edges, selectedItem: null, editMode: false, modelId: 'm1',
    defaultBoundary: { id: 'root', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'Root' } },
    defaultBoundaryId: 'root',
    fetchMitreAttackTactics: vi.fn(),
    getModelData: vi.fn().mockResolvedValue({ name: 'Model' }),
    setSelectedItem: vi.fn(),
    resetStore: vi.fn(),
  })
  wrapper = mount(DataFlow, {
    attachTo: document.body,
    global: { stubs: { teleport: true, 'v-progress-circular': true } },
  })
  await flushPromises()
  wrapper.findComponent(BackgroundStub).vm.$emit('open-holdings')
  await nextTick()
  await flushPromises()
  return wrapper
}
const holdings = (w: VueWrapper) => w.findComponent(HoldingsStub)

describe('DataFlow — the Data holdings dialog', () => {
  beforeEach(() => { vi.clearAllMocks() })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('opens from the rail on the open model', async () => {
    const w = await open()
    expect(holdings(w).props('modelId')).toBe('m1')
  })

  it('goes to the issues when the item\'s Data dialog over it raises one', async () => {
    const w = await open()
    holdings(w).vm.$emit('redirect:issue')
    await flushPromises()
    expect(router.push).toHaveBeenCalledWith({ path: '/issues' })
  })

  it('shows the item\'s Data dialog\'s messages in the editor\'s own snackbar', async () => {
    const w = await open()
    holdings(w).vm.$emit('update:snackBar', { show: true, message: 'Data entity updated successfully', color: 'success' })
    await flushPromises()
    const bar = w.find('.dt-shared-snackbar')
    expect(bar.text()).toContain('Data entity updated successfully')
  })
})
