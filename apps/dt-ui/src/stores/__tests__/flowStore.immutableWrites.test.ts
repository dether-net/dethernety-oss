/**
 * Every write to a node or a flow replaces it.
 *
 * The canvas takes the store's elements as they are and marks them raw, so a write into one in place reaches neither
 * the canvas nor any other reader (a computed, the settings window): it shows only once something else replaces the
 * element, which for an optimistic edit is the server's answer. The seeded elements here are marked raw the same way.
 *
 * Guarantees under test, for each write:
 *  - The array is a new array; the changed element is a new object with the new values; every other element is the
 *    object it was, and the old object is left as it was.
 *  - An optimistic edit shows before the server answers. A failed save of a drag puts the node back where the drag
 *    began, position and parent. (Reverting other failed saves is covered beside each surface's own tests.)
 *  - The selection follows the element it shows; the default boundary changes the same way.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed, markRaw, toRaw } from 'vue'
import { NodeChangeset } from '@xyflow/vue'
import { deferred, dt, rawEdges, rawNodes, seed as seedStore, serverComponent } from './flowStoreSaveHarness'

vi.mock('@dethernety/dt-core', async () => (await import('./flowStoreSaveHarness')).dtCoreModule())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

const updateBoundaryNodeMock = dt.updateBoundaryNode
const updateComponentMock = dt.updateComponent
const createComponentNodeMock = dt.createComponentNode
const updateDataFlowMock = dt.updateDataFlow
const createDataFlowMock = dt.createDataFlow
const createDataItemMock = dt.createDataItem

let useFlowStore: typeof import('../flowStore').useFlowStore

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  useFlowStore = (await import('../flowStore')).useFlowStore
})

const seed = () => seedStore(useFlowStore())

describe('updateNode — the optimistic edit', () => {
  it('shows before the server answers, as a new node in a new array', async () => {
    const store = seed()
    const before = toRaw(store.nodes)
    const [c1, c2, b1] = rawNodes(store)
    const parent = computed(() => store.nodes.find(n => n.id === 'c1')?.parentId)
    expect(parent.value).toBe('b0')
    const save = deferred<any>()
    updateComponentMock.mockReturnValue(save.promise)

    // A drop into a boundary: the new parent and the position within it.
    const done = store.updateNode({ nodeId: 'c1', updates: { parentId: 'b1', position: { x: 5, y: 6 } } })

    expect(toRaw(store.nodes)).not.toBe(before)
    const [next1, next2, nextB1] = rawNodes(store)
    expect(next1).not.toBe(c1)
    expect(next1).toMatchObject({ parentId: 'b1', position: { x: 5, y: 6 } })
    // The data is untouched by a move, and shared with the old node rather than copied.
    expect(next1.data).toBe(c1.data)
    expect(next2).toBe(c2)
    expect(nextB1).toBe(b1)
    expect(c1).toMatchObject({ parentId: 'b0', position: { x: 10, y: 20 } })
    expect(parent.value).toBe('b1')

    save.resolve(serverComponent({ positionX: 5, positionY: 6, parentBoundary: { id: 'b1' } }))
    expect(await done).toBe(true)
  })

  it('moves the selection to the new node', () => {
    const store = seed()
    store.setSelectedItem({ item: store.nodes[0] })
    updateComponentMock.mockReturnValue(new Promise(() => {}))

    void store.updateNode({ nodeId: 'c1', updates: { data: { label: 'Renamed' } } })

    expect(toRaw(store.selectedItem)).toBe(rawNodes(store)[0])
    expect(store.selectedItem?.data?.label).toBe('Renamed')
  })

  it('shows an edit of a node still being created on the optimistic node, replaced', () => {
    const store = seed()
    store.nodes = [...toRaw(store.nodes), markRaw({ id: 'temp-1', type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: 'Creating...' } })] as any
    store.pendingNodes.add('temp-1')
    const temp = rawNodes(store)[3]
    const before = toRaw(store.nodes)

    void store.updateNode({ nodeId: 'temp-1', updates: { data: { label: 'Named' } } })

    expect(toRaw(store.nodes)).not.toBe(before)
    expect(rawNodes(store)[3]).not.toBe(temp)
    expect(rawNodes(store)[3].data.label).toBe('Named')
    expect(temp.data.label).toBe('Creating...')
    expect(updateComponentMock).not.toHaveBeenCalled()
  })

  it('replaces the default boundary, and the selection holding it follows', () => {
    const store = seed()
    store.setSelectedItem({ item: store.defaultBoundary })
    const root = toRaw(store.defaultBoundary)
    updateBoundaryNodeMock.mockReturnValue(new Promise(() => {}))

    void store.updateNode({ nodeId: 'root', updates: { data: { label: 'Renamed root' } } })

    expect(toRaw(store.defaultBoundary)).not.toBe(root)
    expect(store.defaultBoundary?.data?.label).toBe('Renamed root')
    expect(root!.data.label).toBe('Root')
    expect(store.selectedItem).toBe(store.defaultBoundary)
  })
})

describe('updateNode — a failed save of a drag', () => {
  const drag = (store: ReturnType<typeof useFlowStore>, x: number, y: number) =>
    store.applyNodeChanges(new NodeChangeset([{ id: 'c1', type: 'position', position: { x, y }, dragging: true }]))

  it('puts the node back where the drag began, position and parent', async () => {
    const store = seed()
    const save = deferred<any>()
    updateComponentMock.mockReturnValue(save.promise)

    // The canvas moves the node as the drag goes, then the drop is saved.
    drag(store, 50, 60)
    drag(store, 90, 80)
    expect(rawNodes(store)[0].position).toEqual({ x: 90, y: 80 })
    const done = store.updateNode({ nodeId: 'c1', updates: { parentId: 'b1', position: { x: 15, y: 16 } } })
    const dropped = rawNodes(store)[0]
    expect(dropped).toMatchObject({ parentId: 'b1', position: { x: 15, y: 16 } })

    save.reject(new Error('boom'))
    expect(await done).toBe(false)

    const reverted = rawNodes(store)[0]
    expect(reverted).not.toBe(dropped)
    expect(reverted).toMatchObject({ parentId: 'b0', position: { x: 10, y: 20 } })
  })

  it('puts a node dragged from the default boundary back there', async () => {
    const store = seed()
    store.nodes = [markRaw({ id: 'c1', type: 'PROCESS', position: { x: 10, y: 20 }, data: { label: 'c1' } }), ...toRaw(store.nodes).slice(1)] as any
    updateComponentMock.mockResolvedValue(null)

    drag(store, 90, 80)
    const ok = await store.updateNode({ nodeId: 'c1', updates: { parentId: 'b1', position: { x: 15, y: 16 } } })

    expect(ok).toBe(false)
    expect(rawNodes(store)[0].position).toEqual({ x: 10, y: 20 })
    expect(rawNodes(store)[0]).not.toHaveProperty('parentId')
  })

  it('takes the place a new drag begins from, once the last drag was saved', async () => {
    const store = seed()
    updateComponentMock.mockResolvedValueOnce(serverComponent({ positionX: 90, positionY: 80 }))
    drag(store, 90, 80)
    expect(await store.updateNode({ nodeId: 'c1', updates: { position: { x: 90, y: 80 } } })).toBe(true)

    updateComponentMock.mockResolvedValueOnce(null)
    drag(store, 200, 200)
    expect(await store.updateNode({ nodeId: 'c1', updates: { position: { x: 200, y: 200 } } })).toBe(false)

    expect(rawNodes(store)[0].position).toEqual({ x: 90, y: 80 })
  })

  it('leaves the drag origin to the move: an edit that names no position keeps it', async () => {
    const store = seed()
    updateComponentMock.mockResolvedValue(null)
    drag(store, 90, 80)

    // A rename that fails mid-drag reverts the rename only.
    await store.updateNode({ nodeId: 'c1', updates: { data: { label: 'Renamed' } } })
    expect(rawNodes(store)[0]).toMatchObject({ position: { x: 90, y: 80 }, data: { label: 'c1' } })

    await store.updateNode({ nodeId: 'c1', updates: { position: { x: 90, y: 80 } } })
    expect(rawNodes(store)[0].position).toEqual({ x: 10, y: 20 })
  })

  it('leaves the drag origin out of a resize: its size is already in the store', async () => {
    const store = seed()
    updateComponentMock.mockResolvedValue(null)
    drag(store, 90, 80)

    // A failed resize keeps the place it was resized at, so the position and the size stay consistent.
    await store.updateNode({ nodeId: 'c1', updates: { width: 120, height: 90, position: { x: 90, y: 80 } } })
    expect(rawNodes(store)[0].position).toEqual({ x: 90, y: 80 })

    // The origin is still there for the move.
    await store.updateNode({ nodeId: 'c1', updates: { position: { x: 90, y: 80 } } })
    expect(rawNodes(store)[0].position).toEqual({ x: 10, y: 20 })
  })

  const keyMove = (store: ReturnType<typeof useFlowStore>, x: number, y: number) =>
    store.applyNodeChanges(new NodeChangeset([{ id: 'c1', type: 'position', position: { x, y }, dragging: false }]))

  it('puts a move by the arrow keys back where the first key press found the node', async () => {
    const store = seed()
    updateComponentMock.mockResolvedValue(null)

    keyMove(store, 15, 20)
    keyMove(store, 20, 20)
    expect(await store.updateNode({ nodeId: 'c1', updates: { position: { x: 20, y: 20 } } })).toBe(false)

    expect(rawNodes(store)[0].position).toEqual({ x: 10, y: 20 })
  })

  it('puts a drag begun while the last drop was saving back to the last saved place', async () => {
    const store = seed()
    const first = deferred<any>()
    updateComponentMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(null)

    drag(store, 50, 50)
    const one = store.updateNode({ nodeId: 'c1', updates: { position: { x: 50, y: 50 } } })
    // The next drag begins before the first drop has answered; that drop then fails.
    drag(store, 60, 60)
    first.reject(new Error('boom'))
    await one
    drag(store, 90, 90)

    expect(await store.updateNode({ nodeId: 'c1', updates: { position: { x: 90, y: 90 } } })).toBe(false)
    expect(rawNodes(store)[0].position).toEqual({ x: 10, y: 20 })
  })

  it('takes the place the last drop saved as the origin of a drag begun while it was saving', async () => {
    const store = seed()
    const first = deferred<any>()
    updateComponentMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(null)

    drag(store, 50, 50)
    const one = store.updateNode({ nodeId: 'c1', updates: { position: { x: 50, y: 50 } } })
    drag(store, 60, 60)
    first.resolve(serverComponent({ positionX: 50, positionY: 50 }))
    await one
    drag(store, 90, 90)

    expect(await store.updateNode({ nodeId: 'c1', updates: { position: { x: 90, y: 90 } } })).toBe(false)
    expect(rawNodes(store)[0].position).toEqual({ x: 50, y: 50 })
  })

  it('keeps a move made while the save of the last move was in flight, for its own save', async () => {
    for (const outcome of ['answered', 'failed'] as const) {
      const store = seed()
      const first = deferred<any>()
      updateComponentMock.mockReturnValueOnce(first.promise)

      keyMove(store, 15, 20)
      const one = store.updateNode({ nodeId: 'c1', updates: { position: { x: 15, y: 20 } } })
      // Another key press while that save is in flight.
      keyMove(store, 20, 20)
      if (outcome === 'answered') first.resolve(serverComponent({ positionX: 15, positionY: 20 }))
      else first.reject(new Error('boom'))
      await one

      expect(rawNodes(store)[0].position).toEqual({ x: 20, y: 20 })
    }
  })
})

describe('updateDataFlow', () => {
  it('shows the edit before the server answers, as a new flow in a new array', async () => {
    const store = seed()
    store.setSelectedItem({ item: store.edges[0] })
    const before = toRaw(store.edges)
    const [f1, f2] = rawEdges(store)
    const save = deferred<any>()
    updateDataFlowMock.mockReturnValue(save.promise)

    const done = store.updateDataFlow({ edgeId: 'f1', updates: { label: 'Renamed', data: { controls: ['ctl-1'] } } })

    expect(toRaw(store.edges)).not.toBe(before)
    const [next1, next2] = rawEdges(store)
    expect(next1).not.toBe(f1)
    expect(next1).toMatchObject({ label: 'Renamed', data: { controls: ['ctl-1'], description: 'd' } })
    expect(next2).toBe(f2)
    expect(f1).toMatchObject({ label: 'f1', data: { controls: [] } })
    expect(toRaw(store.selectedItem)).toBe(next1)

    save.resolve(null)
    await done
  })
})

describe('createDataItem — the holder lists the new item', () => {
  const create = (store: ReturnType<typeof useFlowStore>, elementId: string) => {
    createDataItemMock.mockResolvedValue({ id: 'di-new', name: 'New' })
    return store.createDataItem({ name: 'New', description: '', classId: null, elementId })
  }

  it('on a node: a new node in a new array, and the selection follows', async () => {
    const store = seed()
    store.modelId = 'm1'
    store.setSelectedItem({ item: store.nodes[0] })
    const before = toRaw(store.nodes)
    const [c1, c2] = rawNodes(store)

    await create(store, 'c1')

    expect(toRaw(store.nodes)).not.toBe(before)
    const next = rawNodes(store)[0]
    expect(next).not.toBe(c1)
    expect(next.data.dataItems).toEqual(['di-0', 'di-new'])
    expect(c1.data.dataItems).toEqual(['di-0'])
    expect(rawNodes(store)[1]).toBe(c2)
    expect(toRaw(store.selectedItem)).toBe(next)
  })

  it('on a flow: a new flow in a new array', async () => {
    const store = seed()
    store.modelId = 'm1'
    const before = toRaw(store.edges)
    const [f1, f2] = rawEdges(store)

    await create(store, 'f1')

    expect(toRaw(store.edges)).not.toBe(before)
    expect(rawEdges(store)[0]).not.toBe(f1)
    expect(rawEdges(store)[0].data.dataItems).toEqual(['di-0', 'di-new'])
    expect(f1.data.dataItems).toEqual(['di-0'])
    expect(rawEdges(store)[1]).toBe(f2)
  })

  it('on the default boundary: a new root, which a selection holding it follows', async () => {
    const store = seed()
    store.modelId = 'm1'
    store.setSelectedItem({ item: store.defaultBoundary })
    const root = toRaw(store.defaultBoundary)

    await create(store, 'root')

    expect(store.defaultBoundary?.data?.dataItems).toEqual(['di-new'])
    expect(toRaw(store.defaultBoundary)).not.toBe(root)
    expect(store.selectedItem).toBe(store.defaultBoundary)
  })
})

describe('creates add to a new array', () => {
  it('the optimistic node of a component create', () => {
    const store = seed()
    const before = toRaw(store.nodes)
    createComponentNodeMock.mockReturnValue(new Promise(() => {}))

    void store.createComponentNode({ newNode: { id: 'n', type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: 'N' } } as any, classId: '' })

    expect(toRaw(store.nodes)).not.toBe(before)
    expect(before).toHaveLength(3)
    expect(store.nodes).toHaveLength(4)
  })

  it('the optimistic node of a create in a boundary, shown in it', () => {
    const store = seed()
    createComponentNodeMock.mockReturnValue(new Promise(() => {}))

    void store.createComponentNode({
      newNode: { id: 'n', type: 'PROCESS', position: { x: 5, y: 5 }, parentId: 'b1', data: { label: 'N' } } as any, classId: '',
    })

    expect(rawNodes(store).at(-1)).toMatchObject({ parentId: 'b1', position: { x: 5, y: 5 } })
    expect(createComponentNodeMock.mock.calls[0][0].newNode.parentNode).toBe('b1')
  })

  it('a created flow', async () => {
    const store = seed()
    const before = toRaw(store.edges)
    createDataFlowMock.mockResolvedValue({ id: 'f3', source: 'c1', target: 'c2', name: 'F3', data: {} })

    await store.createDataFlow({ newEdge: { id: 'f3', source: 'c1', target: 'c2', data: {} } as any, classId: '' })

    expect(toRaw(store.edges)).not.toBe(before)
    expect(before).toHaveLength(2)
    expect(store.edges.map(e => e.id)).toEqual(['f1', 'f2', 'f3'])
  })
})

describe('redrawEdges', () => {
  it('hands the canvas the same flows in a new array', () => {
    const store = seed()
    const before = toRaw(store.edges)

    store.redrawEdges()

    expect(toRaw(store.edges)).not.toBe(before)
    expect(toRaw(store.edges)).toEqual(before)
  })
})
