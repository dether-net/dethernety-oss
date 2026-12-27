// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { EdgeChangeset, NodeChangeset } from '@xyflow/vue'

// The canvas runs controlled: DataFlow hands it flowStore's nodes and edges and passes on what it reports, except a
// remove (the delete key is asked first, and a dialog confirms) and, while a boundary is resized, its children's
// moves (they move with it). The canvas keeps the editor's settings: loose connections, the app's colour mode, edits
// only in edit mode. A drag marks the boundary it would drop into, on the nodes the canvas is handed.

const flow = vi.hoisted(() => ({
  internal: {} as Record<string, { parentId?: string }>,
  intersecting: [] as { id: string }[],
  // The canvas fails to measure (a node it no longer holds), when finding a boundary or the box around nodes.
  failIntersect: false,
  failBounds: false,
  // The editor's leave guard: what it does once a leave goes ahead.
  onLeave: null as null | (() => void),
  on: {} as Record<string, (event: any) => void>,
  // The canvas's own node list, when a case holds it apart from the store's (it takes a store write only once drawn).
  canvasNodes: null as null | any[],
}))
const dnd = vi.hoisted(() => ({
  draggedType: null as null | { value: string | null },
  // Where a palette drop lands, in flow coordinates.
  dropAt: { x: 0, y: 0 },
}))

vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))
vi.mock('@xyflow/vue', async importOriginal => {
  const actual = await importOriginal<typeof import('@xyflow/vue')>()
  const { computed } = await import('vue')
  const { xyflowModule, flowInstance } = await import('./canvasHarness')
  return {
    ...xyflowModule({
      VueFlow: {
        name: 'VueFlow',
        props: [
          'nodes', 'edges', 'connectionMode', 'forceColorMode', 'edgesReconnectable', 'nodesDraggable', 'nodesConnectable',
          'deleteKeyCode', 'onBeforeDelete', 'proOptions', 'autoPanOnNodeFocus', 'autoPanOnSelection',
        ],
        emits: ['nodesChange', 'edgesChange', 'reconnect'],
        template: '<div class="vue-flow-stub"><slot /></div>',
      },
      setupVueFlow: () => flowInstance({
        onNodeDrag: (cb: (event: any) => void) => { flow.on.nodeDrag = cb },
        onNodeDragStop: (cb: (event: any) => void) => { flow.on.nodeDragStop = cb },
        getIntersectingNodes: () => {
          if (flow.failIntersect) throw new Error('node not measured')
          return flow.intersecting
        },
        getInternalNode: (id: string) => flow.internal[id],
        getNodes: computed(() => flow.canvasNodes ?? store.nodes),
        // The box around the nodes, from their own positions and sizes.
        getNodesBounds: (nodes: { position: { x: number, y: number }, width?: number, height?: number }[]) => {
          if (flow.failBounds) throw new Error('node not measured')
          const x = Math.min(...nodes.map(n => n.position.x))
          const y = Math.min(...nodes.map(n => n.position.y))
          const x2 = Math.max(...nodes.map(n => n.position.x + (n.width ?? 0)))
          const y2 = Math.max(...nodes.map(n => n.position.y + (n.height ?? 0)))
          return { x, y, width: x2 - x, height: y2 - y }
        },
      }),
    }),
    NodeChangeset: actual.NodeChangeset,
    EdgeChangeset: actual.EdgeChangeset,
  }
})
vi.mock('vuetify', async importOriginal => ({
  ...await importOriginal<typeof import('vuetify')>(),
  useTheme: () => ({ global: { current: { value: { dark: true } } } }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn(), afterEach: vi.fn(() => () => {}), onError: vi.fn(() => () => {}) }),
  onBeforeRouteLeave: vi.fn(),
  onBeforeRouteUpdate: vi.fn(),
}))
vi.mock('@/utils/dataFlowUtils', async () => {
  const { ref: vref } = await import('vue')
  dnd.draggedType = vref<string | null>(null)
  return {
    getId: () => 'new-id',
    getNewName: () => 'New',
    nodeTypes: { PROCESS: { width: 80, height: 80, displayName: 'Process' } },
    useDragAndDrop: () => ({
      onDragOver: vi.fn(),
      onDrop: (_event: unknown, onNodeDrop: (type: string, at: { x: number, y: number }) => void) => onNodeDrop('PROCESS', dnd.dropAt),
      onDragLeave: vi.fn(),
      isDragOver: vref(false),
      draggedType: dnd.draggedType,
    }),
  }
})

const store = reactive<Record<string, any>>({})
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => store }))
vi.mock('@/composables/useRecentModels', () => ({ useRecentModels: () => ({ recordOpen: vi.fn() }) }))
vi.mock('@/composables/useLinkLeaveGuard', () => ({
  leaveTo: vi.fn(),
  useLinkLeaveGuard: (onLeave: () => void) => { flow.onLeave = onLeave },
}))

vi.mock('@/components/DataFlow/CanvasSearch.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/DataFlowBackground.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/ProcessNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/StoreNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/ExtEntNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/Nodes/BoundaryNode.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/General/ConfirmDeleteDialog.vue', () => ({
  default: { name: 'ConfirmDeleteDialog', props: ['message', 'show'], template: '<div class="confirm-delete">{{ message }}</div>' },
}))
vi.mock('@/components/Dialogs/DataFlow/ConfirmEdgeRerouteDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/Dialogs/Model/ModelDialog.vue', () => ({ default: { template: '<div />' } }))

import DataFlow from '../DataFlow.vue'

const open = async (editMode = true) => {
  Object.assign(store, {
    nodes: [], edges: [], selectedItem: null, editMode, defaultBoundary: { id: 'root' }, defaultBoundaryId: 'root',
    fetchMitreAttackTactics: vi.fn(),
    getModelData: vi.fn().mockResolvedValue({ name: 'Model' }),
    setSelectedItem: vi.fn(),
    resetStore: vi.fn(),
    updateNode: vi.fn().mockResolvedValue(true),
    getNodeById: ({ nodeId }: { nodeId: string }) => store.nodes.find((n: { id: string }) => n.id === nodeId),
    getRealNodeId: (id: string) => id,
    isPendingNode: () => false,
    applyNodeChanges: vi.fn(),
    applyEdgeChanges: vi.fn(),
  })
  const w = mount(DataFlow, { global: { stubs: { teleport: true, 'v-snackbar': true, 'v-progress-circular': true } } })
  await flushPromises()
  return w
}
const canvas = (w: Awaited<ReturnType<typeof open>>) => w.findComponent({ name: 'VueFlow' })
const appliedNodeChanges = () => (store.applyNodeChanges.mock.calls.at(-1)![0] as NodeChangeset).toArray()
const appliedEdgeChanges = () => (store.applyEdgeChanges.mock.calls.at(-1)![0] as EdgeChangeset).toArray()

beforeEach(() => {
  flow.internal = {}
  flow.intersecting = []
  flow.failIntersect = false
  flow.failBounds = false
  flow.onLeave = null
  flow.on = {}
  flow.canvasNodes = null
  dnd.dropAt = { x: 0, y: 0 }
  if (dnd.draggedType) dnd.draggedType.value = null
})

describe('DataFlow — the controlled canvas', () => {
  it('hands the canvas the store and keeps the editor settings', async () => {
    const w = await open(true)
    expect(canvas(w).props('nodes')).toBe(store.nodes)
    expect(canvas(w).props('edges')).toBe(store.edges)
    expect(canvas(w).props('connectionMode')).toBe('loose')
    expect(canvas(w).props('forceColorMode')).toBe('dark')
    expect(canvas(w).props('edgesReconnectable')).toBe(true)
    expect(canvas(w).props('deleteKeyCode')).toBe('Backspace')
    expect(canvas(w).props('autoPanOnNodeFocus')).toBe(false)
    expect(canvas(w).props('autoPanOnSelection')).toBe(false)
    expect(canvas(w).props('proOptions')).toEqual({ hideAttribution: true })
  })

  it('locks editing out of view mode', async () => {
    const w = await open(false)
    expect(canvas(w).props('edgesReconnectable')).toBe(false)
    expect(canvas(w).props('nodesDraggable')).toBe(false)
    expect(canvas(w).props('nodesConnectable')).toBe(false)
    expect(canvas(w).props('deleteKeyCode')).toBeNull()
  })

  it('passes a drag, a measurement and a selection on to the store', async () => {
    const w = await open()
    const changes = [
      { id: 'a', type: 'position', position: { x: 1, y: 2 }, dragging: true },
      { id: 'b', type: 'dimensions', dimensions: { width: 80, height: 80 } },
      { id: 'a', type: 'select', selected: true },
    ] as const
    canvas(w).vm.$emit('nodesChange', new NodeChangeset([...changes]))
    expect(appliedNodeChanges()).toEqual(expect.arrayContaining([...changes]))
    expect(appliedNodeChanges()).toHaveLength(3)
  })

  it('never applies a remove the canvas reports', async () => {
    const w = await open()
    canvas(w).vm.$emit('nodesChange', new NodeChangeset([{ id: 'a', type: 'remove' }, { id: 'b', type: 'select', selected: true }]))
    expect(appliedNodeChanges()).toEqual([{ id: 'b', type: 'select', selected: true }])
    canvas(w).vm.$emit('edgesChange', new EdgeChangeset([{ id: 'f1', type: 'remove' }, { id: 'f2', type: 'select', selected: true }]))
    expect(appliedEdgeChanges()).toEqual([{ id: 'f2', type: 'select', selected: true }])
  })

  it('moves the children with a boundary resized from its top or left, not back to their place', async () => {
    flow.internal = { box: {}, child: { parentId: 'box' }, other: { parentId: 'elsewhere' } }
    const w = await open()
    canvas(w).vm.$emit('nodesChange', new NodeChangeset([
      { id: 'box', type: 'position', position: { x: -20, y: -10 } },
      { id: 'box', type: 'dimensions', setAttributes: true, resizing: true, dimensions: { width: 240, height: 180 } },
      { id: 'child', type: 'position', position: { x: 30, y: 20 } },
      { id: 'other', type: 'position', position: { x: 5, y: 5 } },
    ]))
    expect(appliedNodeChanges().map(change => `${change.id}:${change.type}`))
      .toEqual(['box:position', 'box:dimensions', 'other:position'])
  })

  it('moves a child that is dragged, when no boundary is being resized', async () => {
    flow.internal = { child: { parentId: 'box' } }
    const w = await open()
    canvas(w).vm.$emit('nodesChange', new NodeChangeset([{ id: 'child', type: 'position', position: { x: 30, y: 20 }, dragging: true }]))
    expect(appliedNodeChanges()).toEqual([{ id: 'child', type: 'position', position: { x: 30, y: 20 }, dragging: true }])
  })
})

describe('DataFlow — drag feedback', () => {
  const box = { id: 'box', type: 'BOUNDARY', position: { x: 0, y: 0 }, width: 300, height: 300, data: {} }
  const web = { id: 'web', type: 'PROCESS', position: { x: 10, y: 10 }, data: {} }
  const classOf = (w: Awaited<ReturnType<typeof open>>, id: string) =>
    (canvas(w).props('nodes') as { id: string, class?: string }[]).find(n => n.id === id)?.class

  it('marks the boundary a node is dragged over, through the store writes of the drag', async () => {
    const w = await open()
    store.nodes = [web, box]
    flow.intersecting = [{ id: 'box' }]
    flow.on.nodeDrag({ node: web })
    await nextTick()
    expect(classOf(w, 'box')).toBe('intersecting')

    // Each drag frame writes the store first, and the canvas is handed its nodes again: the mark must survive that.
    store.nodes = [{ ...web, position: { x: 12, y: 10 } }, box]
    await nextTick()
    expect(classOf(w, 'box')).toBe('intersecting')
    expect(classOf(w, 'web')).toBeUndefined()
    // Unmarked nodes reach the canvas as the store's own objects, so the canvas does not re-adopt them every frame.
    expect((canvas(w).props('nodes') as unknown[])[0]).toBe(store.nodes[0])
    // The store's own nodes never carry it.
    expect(store.nodes[1]).not.toHaveProperty('class')
  })

  it('adds the mark to a class the boundary already has', async () => {
    const w = await open()
    store.nodes = [web, { ...box, class: 'own' }]
    flow.intersecting = [{ id: 'box' }]
    flow.on.nodeDrag({ node: web })
    await nextTick()
    expect(classOf(w, 'box')).toBe('own intersecting')
  })

  it('clears the mark when the drag stops', async () => {
    const w = await open()
    store.nodes = [web, box]
    flow.intersecting = [{ id: 'box' }]
    flow.on.nodeDrag({ node: web })
    flow.on.nodeDragStop({ node: web })
    await nextTick()
    expect(classOf(w, 'box')).toBeUndefined()
    expect(store.updateNode).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'web', updates: expect.objectContaining({ parentId: 'box' }) }))
  })

  // The store's updateNode as far as a drop needs it: the move lands in the store at once, and the save answers `ok`.
  const movesInStore = (ok: boolean) => vi.fn(async ({ nodeId, updates }: { nodeId: string, updates: Record<string, unknown> }) => {
    if ('parentId' in updates) store.nodes = store.nodes.map((n: { id: string }) => (n.id === nodeId ? { ...n, ...updates } : n))
    return ok
  })
  const sized = { ...web, width: 50, height: 40 }

  it('saves the minimum of a boundary a node is dropped into from the store\'s children, with the node among them', async () => {
    await open()
    store.nodes = [sized, box]
    // The canvas has not drawn the move yet: in its own list the node is not in the boundary.
    flow.canvasNodes = [sized, box]
    flow.intersecting = [{ id: 'box' }]
    store.updateNode = movesInStore(true)

    flow.on.nodeDragStop({ node: sized })
    await flushPromises()

    expect(store.updateNode).toHaveBeenCalledTimes(2)
    expect(store.updateNode).toHaveBeenLastCalledWith({ nodeId: 'box', updates: { data: { minWidth: 70, minHeight: 60 } } })
  })

  it('leaves the boundary\'s minimum alone when the node\'s move fails to save', async () => {
    await open()
    store.nodes = [sized, box]
    flow.intersecting = [{ id: 'box' }]
    store.updateNode = movesInStore(false)

    flow.on.nodeDragStop({ node: sized })
    await flushPromises()

    expect(store.updateNode).toHaveBeenCalledTimes(1)
    expect(store.updateNode).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'web', updates: expect.objectContaining({ parentId: 'box' }) }))
  })

  it('marks the boundary a palette drag is over, and clears it when the drag leaves or ends', async () => {
    const w = await open()
    store.nodes = [web, box]
    flow.intersecting = [{ id: 'box' }]
    dnd.draggedType!.value = 'PROCESS'

    await w.find('.vue-flow-stub').trigger('dragover')
    expect(classOf(w, 'box')).toBe('intersecting')
    await w.find('.vue-flow-stub').trigger('dragleave')
    expect(classOf(w, 'box')).toBeUndefined()

    await w.find('.vue-flow-stub').trigger('dragover')
    expect(classOf(w, 'box')).toBe('intersecting')
    // Dropped or cancelled, the drag ends by clearing the dragged type.
    dnd.draggedType!.value = null
    await nextTick()
    expect(classOf(w, 'box')).toBeUndefined()
  })
})


describe('DataFlow — saving moves', () => {
  const box = { id: 'box', type: 'BOUNDARY', position: { x: 0, y: 0 }, width: 300, height: 300, data: {} }
  const web = { id: 'web', type: 'PROCESS', position: { x: 10, y: 10 }, width: 50, height: 40, data: {} }
  const api = { id: 'api', type: 'PROCESS', position: { x: 100, y: 10 }, width: 50, height: 40, data: {} }
  const movesInStore = () => vi.fn(async ({ nodeId, updates }: { nodeId: string, updates: Record<string, unknown> }) => {
    if ('parentId' in updates) {
      store.nodes = store.nodes.map((n: { id: string }) => (n.id === nodeId ? { ...n, ...updates, parentId: updates.parentId || undefined } : n))
    }
    return true
  })
  const savedIds = () => store.updateNode.mock.calls.map((call: [{ nodeId: string }]) => call[0].nodeId)
  const keyPress = (w: Awaited<ReturnType<typeof open>>, changes: { id: string, x: number, y: number }[]) =>
    canvas(w).vm.$emit('nodesChange', new NodeChangeset(changes.map(({ id, x, y }) => (
      { id, type: 'position' as const, position: { x, y }, dragging: false }
    ))))

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('saves every node a drag moved, not only the one grabbed', async () => {
    await open()
    store.nodes = [web, api]
    store.updateNode = movesInStore()

    flow.on.nodeDragStop({ node: web, nodes: [web, api] })
    await flushPromises()

    expect(savedIds()).toEqual(['web', 'api'])
    expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'api', updates: { parentId: '', position: { x: 100, y: 10 } } })
  })

  it('saves the minimum of the boundary a node left, so it can shrink again', async () => {
    await open()
    const child = { ...web, parentId: 'box' }
    store.nodes = [child, { ...box, data: { minWidth: 70, minHeight: 60 } }]
    store.updateNode = movesInStore()

    // Dropped outside every boundary.
    flow.on.nodeDragStop({ node: child, nodes: [child] })
    await flushPromises()

    expect(savedIds()).toEqual(['web', 'box'])
    expect(store.updateNode).toHaveBeenLastCalledWith({ nodeId: 'box', updates: { data: { minWidth: null, minHeight: null } } })
  })

  it('saves the minimum of a boundary several dropped nodes entered once, after all their moves', async () => {
    await open()
    store.nodes = [web, api, box]
    flow.intersecting = [{ id: 'box' }]
    store.updateNode = movesInStore()

    flow.on.nodeDragStop({ node: web, nodes: [web, api] })
    await flushPromises()

    expect(savedIds()).toEqual(['web', 'api', 'box'])
    expect(store.updateNode).toHaveBeenLastCalledWith({ nodeId: 'box', updates: { data: { minWidth: 160, minHeight: 60 } } })
  })

  it('saves nodes moved with the arrow keys once the keys rest, through the store', async () => {
    const w = await open()
    store.nodes = [web]
    store.updateNode = movesInStore()

    for (const x of [15, 20, 25]) {
      keyPress(w, [{ id: 'web', x, y: 10 }])
      vi.advanceTimersByTime(100)
    }
    expect(store.updateNode).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    await flushPromises()
    expect(savedIds()).toEqual(['web'])
  })

  it('saves a drop once: the drag\'s own last change is not taken for an arrow key', async () => {
    const w = await open()
    store.nodes = [web]
    store.updateNode = movesInStore()

    keyPress(w, [{ id: 'web', x: 30, y: 10 }])
    flow.on.nodeDragStop({ node: web, nodes: [web] })
    vi.advanceTimersByTime(1000)
    await flushPromises()

    expect(savedIds()).toEqual(['web'])
  })

  it('saves arrow-key moves not yet saved when the editor is left, before the model is cleared', async () => {
    const w = await open()
    store.nodes = [web]
    store.updateNode = movesInStore()
    const order: string[] = []
    store.updateNode.mockImplementation(async () => { order.push('save'); return true })
    store.resetStore = vi.fn(() => { order.push('reset') })

    keyPress(w, [{ id: 'web', x: 15, y: 10 }])
    flow.onLeave!()

    expect(order).toEqual(['save', 'reset'])
  })

  it('saves the minimum of a boundary an unsaved arrow-key move left, before the model is cleared', async () => {
    const w = await open()
    store.nodes = [{ ...web, parentId: 'box' }, box]
    const order: string[] = []
    // The move is still in flight when the model is cleared.
    store.updateNode = vi.fn(({ nodeId }: { nodeId: string }) => { order.push(nodeId); return new Promise(() => {}) })
    store.resetStore = vi.fn(() => { order.push('reset') })

    keyPress(w, [{ id: 'web', x: 400, y: 10 }])
    flow.onLeave!()

    expect(order).toEqual(['web', 'box', 'reset'])
  })

  it('saves an arrow-key move of a node whose create answered before the keys rested, under its new id', async () => {
    const w = await open()
    store.nodes = [{ ...web, id: 'temp-1' }]
    store.updateNode = movesInStore()

    keyPress(w, [{ id: 'temp-1', x: 15, y: 10 }])
    // The create answers: the node is now held under the id the server gave it.
    store.nodes = [{ ...web, id: 'c-new', position: { x: 15, y: 10 } }]
    store.getRealNodeId = (id: string) => (id === 'temp-1' ? 'c-new' : id)
    vi.advanceTimersByTime(500)
    await flushPromises()

    expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'c-new', updates: { parentId: '', position: { x: 15, y: 10 } } })
  })

  describe('a boundary resize', () => {
    const resizeStarts = (w: Awaited<ReturnType<typeof open>>) => (w.vm as any).onBoundaryResize('box')
    const child = { ...web, parentId: 'box' }

    it('saves nothing as it starts when the boundary\'s minimum is up to date', async () => {
      const w = await open()
      store.nodes = [child, { ...box, data: { minWidth: 70, minHeight: 60 } }]
      resizeStarts(w)
      expect(store.updateNode).not.toHaveBeenCalled()
    })

    it('brings a stale minimum up to date from the children as it starts', async () => {
      const w = await open()
      store.nodes = [child, { ...box, data: { minWidth: 300, minHeight: 300 } }]
      resizeStarts(w)
      expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'box', updates: { data: { minWidth: 70, minHeight: 60 } } })
    })

    it('does not count a node still being created among the children', async () => {
      const w = await open()
      store.nodes = [{ ...child, id: 'temp-1' }, { ...box, data: { minWidth: 70, minHeight: 60 } }]
      store.isPendingNode = (id: string) => id === 'temp-1'
      resizeStarts(w)
      expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'box', updates: { data: { minWidth: null, minHeight: null } } })
    })

    it('saves the minimum of the boundary a resized boundary is in, once the resize is saved', async () => {
      const w = await open()
      const inner = { id: 'inner', type: 'BOUNDARY', position: { x: 10, y: 10 }, width: 200, height: 150, parentId: 'box', data: {} }
      store.nodes = [box, inner]
      ;(w.vm as any).onBoundaryResized('inner')
      expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'box', updates: { data: { minWidth: 220, minHeight: 170 } } })
    })

    it('saves no minimum for a resized boundary at the root', async () => {
      const w = await open()
      store.nodes = [box]
      ;(w.vm as any).onBoundaryResized('box')
      expect(store.updateNode).not.toHaveBeenCalled()
    })
  })

  describe('a delete', () => {
    const child = { ...web, parentId: 'box' }
    const confirm = async (w: Awaited<ReturnType<typeof open>>, selected: Record<string, unknown>) => {
      store.selectedItem = selected
      ;(w.vm as any).onNodeDelete()
      await flushPromises()
    }

    it('saves the minimum of the boundary the deleted node was in', async () => {
      const w = await open()
      store.nodes = [child, { ...box, data: { minWidth: 70, minHeight: 60 } }]
      store.deleteComponentNode = vi.fn(async ({ componentId }: { componentId: string }) => {
        store.nodes = store.nodes.filter((n: { id: string }) => n.id !== componentId)
        return true
      })
      await confirm(w, child)
      expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'box', updates: { data: { minWidth: null, minHeight: null } } })
    })

    it('saves the minimum of the boundary a deleted boundary\'s children move up into', async () => {
      const w = await open()
      const inner = { id: 'inner', type: 'BOUNDARY', position: { x: 0, y: 0 }, width: 100, height: 100, parentId: 'box', data: {} }
      store.nodes = [box, inner, { ...web, parentId: 'inner' }]
      // The store moves the children up into the boundary around, then deletes the boundary.
      store.deleteBoundaryNode = vi.fn(async ({ boundaryId }: { boundaryId: string }) => {
        store.nodes = store.nodes
          .filter((n: { id: string }) => n.id !== boundaryId)
          .map((n: { parentId?: string }) => (n.parentId === boundaryId ? { ...n, parentId: 'box' } : n))
        return true
      })
      await confirm(w, inner)
      expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'box', updates: { data: { minWidth: 70, minHeight: 60 } } })
    })

    it('saves no minimum when a failed delete changed nothing', async () => {
      const w = await open()
      store.nodes = [child, { ...box, data: { minWidth: 70, minHeight: 60 } }]
      store.deleteComponentNode = vi.fn().mockResolvedValue(false)
      await confirm(w, child)
      expect(store.updateNode).not.toHaveBeenCalled()
    })

    it('saves the minimum when a boundary delete throws after its children moved up', async () => {
      const w = await open()
      const inner = { id: 'inner', type: 'BOUNDARY', position: { x: 0, y: 0 }, width: 100, height: 100, parentId: 'box', data: {} }
      store.nodes = [box, inner, { ...web, parentId: 'inner' }]
      store.deleteBoundaryNode = vi.fn(async () => {
        store.nodes = store.nodes.map((n: { parentId?: string }) => (n.parentId === 'inner' ? { ...n, parentId: 'box' } : n))
        throw new Error('boom')
      })
      await confirm(w, inner)
      // The children and the boundary that could not be deleted.
      expect(store.updateNode).toHaveBeenCalledWith({ nodeId: 'box', updates: { data: { minWidth: 110, minHeight: 110 } } })
    })
  })

  it('moves a child with its boundary when the arrow keys move both, not twice', async () => {
    const w = await open()
    flow.internal = { box: {}, child: { parentId: 'box' } }

    keyPress(w, [{ id: 'box', x: 5, y: 0 }, { id: 'child', x: 15, y: 10 }])

    expect(appliedNodeChanges().map(change => change.id)).toEqual(['box'])
  })

  it('says so when a move cannot be saved, rather than failing unseen', async () => {
    const w = await open()
    store.nodes = [web]
    flow.failIntersect = true

    flow.on.nodeDragStop({ node: web, nodes: [web] })
    await flushPromises()

    expect(store.updateNode).not.toHaveBeenCalled()
    expect((w.vm as any).snackBar).toMatchObject({ show: true, color: 'error', message: 'The move could not be saved.' })
  })

  it('says a boundary\'s size could not be saved, not the move, when only the minimum fails', async () => {
    const w = await open()
    store.nodes = [web, box]
    flow.intersecting = [{ id: 'box' }]
    flow.failBounds = true
    store.updateNode = movesInStore()

    flow.on.nodeDragStop({ node: web, nodes: [web] })
    await flushPromises()

    expect(savedIds()).toEqual(['web'])
    expect((w.vm as any).snackBar).toMatchObject({ show: true, message: 'The boundary\'s size could not be saved.' })
  })

  describe('a palette drop', () => {
    const placed = { ...box, position: { x: 50, y: 50 } }
    const created = { id: 'c-new', type: 'PROCESS', position: { x: 10, y: 10 }, parentId: 'box', width: 80, height: 80, data: {} }
    const dropInto = async (w: Awaited<ReturnType<typeof open>>) => {
      dnd.dropAt = { x: 100, y: 100 }
      store.createComponentNode = vi.fn(async ({ newNode }: { newNode: { parentId?: string } }) => {
        const node = { ...created, parentId: newNode.parentId }
        store.nodes = [...store.nodes, node]
        return node
      })
      await w.find('.data-flow-root').trigger('drop')
      await flushPromises()
    }

    it('is created in the boundary it falls in, and the boundary\'s minimum saved once the node is measured', async () => {
      const w = await open()
      store.nodes = [placed]
      flow.intersecting = [{ id: 'box' }]

      await dropInto(w)

      // The drop's top left (60, 60) is (10, 10) within the boundary at (50, 50).
      expect(store.createComponentNode).toHaveBeenCalledWith({
        newNode: expect.objectContaining({ parentId: 'box', position: { x: 10, y: 10 } }),
        classId: '',
      })
      expect(store.updateNode).not.toHaveBeenCalled()

      canvas(w).vm.$emit('nodesChange', new NodeChangeset([{ id: 'c-new', type: 'dimensions', dimensions: { width: 80, height: 80 } }]))
      await flushPromises()
      expect(savedIds()).toEqual(['box'])
    })

    it('saves the minimum of the boundary the node is in once created, after a move while it was being created', async () => {
      const w = await open()
      const other = { ...box, id: 'other', position: { x: 400, y: 0 } }
      store.nodes = [placed, other]
      flow.intersecting = [{ id: 'box' }]
      dnd.dropAt = { x: 100, y: 100 }
      // Created in `box`; the store already holds it in `other`, where the user moved it while it was being created.
      store.createComponentNode = vi.fn(async () => {
        store.nodes = [...store.nodes, { ...created, parentId: 'other' }]
        return created
      })
      await w.find('.data-flow-root').trigger('drop')
      await flushPromises()

      canvas(w).vm.$emit('nodesChange', new NodeChangeset([{ id: 'c-new', type: 'dimensions', dimensions: { width: 80, height: 80 } }]))
      await flushPromises()
      expect(savedIds()).toEqual(['other'])
    })

    it('forgets a minimum still to save when the editor is left', async () => {
      const w = await open()
      store.nodes = [placed]
      flow.intersecting = [{ id: 'box' }]
      await dropInto(w)

      flow.onLeave!()
      canvas(w).vm.$emit('nodesChange', new NodeChangeset([{ id: 'c-new', type: 'dimensions', dimensions: { width: 80, height: 80 } }]))
      await flushPromises()

      expect(store.updateNode).not.toHaveBeenCalled()
    })

    it('does not go into a boundary still being created, but into the one around it', async () => {
      const w = await open()
      const pending = { id: 'temp-1', type: 'BOUNDARY', position: { x: 10, y: 10 }, width: 200, height: 200, data: {} }
      store.nodes = [placed, pending]
      store.isPendingNode = (id: string) => id === 'temp-1'
      flow.intersecting = [{ id: 'box' }, { id: 'temp-1' }]

      await dropInto(w)

      expect(store.createComponentNode).toHaveBeenCalledWith({
        newNode: expect.objectContaining({ parentId: 'box' }),
        classId: '',
      })
    })
  })
})

describe('DataFlow — the delete dialogs', () => {
  const messageOf = (w: Awaited<ReturnType<typeof open>>) => w.findComponent({ name: 'ConfirmDeleteDialog' }).props('message')

  it('names the node to be deleted', async () => {
    const w = await open()
    store.selectedItem = { id: 'web', type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: 'Web server' } }
    await (canvas(w).props('onBeforeDelete') as (p: unknown) => Promise<unknown>)({ nodes: [{ id: 'web' }], edges: [] })
    await nextTick()
    expect(messageOf(w)).toBe('Delete Web server from the model? This cannot be undone.')
  })

  it('names the flow to be deleted', async () => {
    const w = await open()
    store.selectedItem = { id: 'f1', source: 'a', target: 'b', label: 'Orders', data: {} }
    await (canvas(w).props('onBeforeDelete') as (p: unknown) => Promise<unknown>)({ nodes: [], edges: [{ id: 'f1' }] })
    await nextTick()
    expect(messageOf(w)).toBe('Delete Orders from the model? This cannot be undone.')
  })
})

describe('DataFlow — the delete key', () => {
  it('asks to confirm a node delete and deletes nothing itself', async () => {
    const w = await open()
    const onBeforeDelete = canvas(w).props('onBeforeDelete') as (p: unknown) => Promise<unknown>
    const result = await onBeforeDelete({ nodes: [{ id: 'web' }], edges: [{ id: 'f1' }] })
    expect(result).toBe(false)
    expect((w.vm as any).showNodeDeleteDialog).toBe(true)
    expect((w.vm as any).showEdgeDeleteDialog).toBe(false)
  })

  it('asks to confirm a flow delete when no node is asked for', async () => {
    const w = await open()
    const onBeforeDelete = canvas(w).props('onBeforeDelete') as (p: unknown) => Promise<unknown>
    expect(await onBeforeDelete({ nodes: [], edges: [{ id: 'f1' }] })).toBe(false)
    expect((w.vm as any).showEdgeDeleteDialog).toBe(true)
    expect((w.vm as any).showNodeDeleteDialog).toBe(false)
  })
})
