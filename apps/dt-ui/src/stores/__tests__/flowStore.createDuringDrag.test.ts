/**
 * Moves and loads around a node's create, and where a move began:
 *  - A node created while the user drags it is swapped for the created node only once it is dropped, and a node the
 *    user moved while its create was in flight keeps that place, and the place the move began, through the swap.
 *  - A reload of the model keeps what this client created that the reload did not read, what has a save in flight or
 *    a move not saved yet, and the canvas's own state; a load of a model forgets where its nodes were moved from.
 *  - The loading flags of creates are counted.
 */
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { toRaw } from 'vue'
import { NodeChangeset } from '@xyflow/vue'
import { deferred, dt, rawNodes, seed as seedStore, serverBoundary, serverComponent } from './flowStoreSaveHarness'

vi.mock('@dethernety/dt-core', async () => (await import('./flowStoreSaveHarness')).dtCoreModule())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

let useFlowStore: typeof import('../flowStore').useFlowStore

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  useFlowStore = (await import('../flowStore')).useFlowStore
})
afterEach(() => {
  vi.useRealTimers()
})

type Store = ReturnType<typeof import('../flowStore').useFlowStore>
const seed = () => seedStore(useFlowStore())
const nodeOf = (store: Store, id: string) => rawNodes(store).find(n => n.id === id)
const move = (store: Store, id: string, position: { x: number, y: number }, dragging: boolean) =>
  store.applyNodeChanges(new NodeChangeset([{ id, type: 'position', position, dragging }]))

describe('a node created while the user moves it', () => {
  const created = { id: 'c-new', type: 'PROCESS', position: { x: 5, y: 5 }, parentNode: '', data: { label: 'N' } }
  const startCreate = (store: Store) => {
    const create = deferred<any>()
    dt.createComponentNode.mockReturnValue(create.promise)
    const done = store.createComponentNode({
      newNode: { id: 'n', type: 'PROCESS', position: { x: 5, y: 5 }, data: { label: 'N' } } as any, classId: '',
    })
    const tempId = rawNodes(store).at(-1).id as string
    return { create, done, tempId }
  }

  it('is swapped for the created node only once it is dropped, at the place it was dropped', async () => {
    vi.useFakeTimers()
    const store = seed()
    const { create, done, tempId } = startCreate(store)
    move(store, tempId, { x: 40, y: 40 }, true)

    create.resolve(created)
    await flushPromises()
    // Still being dragged: the canvas drags it by its id, so it keeps that id.
    expect(nodeOf(store, tempId)).toMatchObject({ position: { x: 40, y: 40 }, dragging: true })
    expect(nodeOf(store, 'c-new')).toBeUndefined()

    // The drop: the drag's last change, then the save of the move, as the editor issues them.
    move(store, tempId, { x: 60, y: 60 }, false)
    dt.updateComponent.mockResolvedValue(serverComponent({ id: 'c-new', positionX: 60, positionY: 60, parentBoundary: { id: 'root' } }))
    void store.updateNode({ nodeId: tempId, updates: { parentId: '', position: { x: 60, y: 60 } } })
    await flushPromises()

    expect(nodeOf(store, tempId)).toBeUndefined()
    expect(nodeOf(store, 'c-new').position).toEqual({ x: 60, y: 60 })

    await vi.advanceTimersByTimeAsync(100)
    await done
    expect(dt.updateComponent).toHaveBeenCalledTimes(1)
    expect(dt.updateComponent.mock.calls[0][0].updatedNode).toMatchObject({ id: 'c-new', position: { x: 60, y: 60 } })
    expect(nodeOf(store, 'c-new').position).toEqual({ x: 60, y: 60 })
  })

  it('keeps the canvas selection of the temp node through the swap', async () => {
    const store = seed()
    const { create, tempId } = startCreate(store)
    store.applyNodeChanges(new NodeChangeset([{ id: tempId, type: 'select', selected: true }]))

    create.resolve(created)
    await flushPromises()

    expect(nodeOf(store, tempId)).toBeUndefined()
    expect(nodeOf(store, 'c-new').selected).toBe(true)
  })

  it('keeps the place it was dropped at through the swap, and a failed save of that move puts it back where it began', async () => {
    vi.useFakeTimers()
    const store = seed()
    const { create, done, tempId } = startCreate(store)
    move(store, tempId, { x: 60, y: 60 }, true)
    move(store, tempId, { x: 60, y: 60 }, false)
    void store.updateNode({ nodeId: tempId, updates: { parentId: '', position: { x: 60, y: 60 } } })

    create.resolve(created)
    await flushPromises()
    // Swapped, not taken back to where it was created while the move's save is still to be sent.
    expect(nodeOf(store, 'c-new').position).toEqual({ x: 60, y: 60 })

    dt.updateComponent.mockRejectedValue(new Error('boom'))
    await vi.advanceTimersByTimeAsync(100)
    await done
    expect(nodeOf(store, 'c-new').position).toEqual({ x: 5, y: 5 })
  })
})

describe('a reload of the model during a create', () => {
  const model = (components: Record<string, unknown>[]) => ({
    defaultBoundary: { id: 'root', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'Root' } },
    components: [{ id: 'c1', type: 'PROCESS', position: { x: 300, y: 300 }, parentNode: '', data: { label: 'c1' } }, ...components],
    boundaries: [],
    dataFlows: [],
    dataItems: [],
    modules: [],
  })
  const created = { id: 'c-new', type: 'PROCESS', position: { x: 5, y: 5 }, parentNode: '', data: { label: 'N' } }
  const startCreate = (store: Store) => {
    const create = deferred<any>()
    dt.createComponentNode.mockReturnValue(create.promise)
    const done = store.createComponentNode({
      newNode: { id: 'n', type: 'PROCESS', position: { x: 5, y: 5 }, data: { label: 'N' } } as any, classId: '',
    })
    return { create, done, tempId: rawNodes(store).at(-1).id as string }
  }
  const ids = (store: Store) => rawNodes(store).map(n => n.id)
  // The model m1, loaded: c1 at the root.
  const opened = async () => {
    const store = useFlowStore()
    dt.dumpModelData.mockResolvedValue(model([]))
    await store.fetchData({ model: 'm1' })
    return store
  }
  // A reload of m1 whose answer the case gives.
  const reload = (store: Store) => {
    const dump = deferred<any>()
    dt.dumpModelData.mockReturnValue(dump.promise)
    const done = store.fetchData({ model: 'm1' })
    return { answer: async (components: Record<string, unknown>[]) => { dump.resolve(model(components)); await done } }
  }

  it('keeps the canvas as it is until the reload answers', async () => {
    const store = await opened()
    const { tempId } = startCreate(store)

    const reloading = reload(store)
    expect(ids(store)).toEqual(['c1', tempId])
    expect(store.defaultBoundaryId).toBe('root')

    await reloading.answer([{ id: 'c9', type: 'PROCESS', position: { x: 0, y: 0 }, parentNode: '', data: { label: 'c9' } }])
    expect(ids(store)).toEqual(['c1', 'c9', tempId])
  })

  it('keeps the node being created, and the create puts the created node in its place', async () => {
    const store = await opened()
    const { create, done, tempId } = startCreate(store)

    await reload(store).answer([])
    expect(ids(store)).toEqual(['c1', tempId])

    create.resolve(created)
    await done
    expect(ids(store)).toEqual(['c1', 'c-new'])
  })

  it('keeps a node created while the reload was loading that the reload did not read', async () => {
    const store = await opened()
    const { create, done } = startCreate(store)
    const reloading = reload(store)

    create.resolve(created)
    await done
    await reloading.answer([])
    expect(ids(store)).toEqual(['c1', 'c-new'])

    // The next reload began after the create: it holds the node, unless it was deleted since.
    await reload(store).answer([])
    expect(ids(store)).toEqual(['c1'])
  })

  it('shows the reloaded copy of the created node once the create answers, where the user moved the temp node', async () => {
    const store = await opened()
    const { create, done, tempId } = startCreate(store)

    await reload(store).answer([{ ...created, data: { label: 'Renamed' } }])
    // Both, until the create says which node the temp node is.
    expect(ids(store)).toEqual(['c1', 'c-new', tempId])
    move(store, tempId, { x: 40, y: 40 }, false)

    create.resolve(created)
    await done
    expect(ids(store)).toEqual(['c1', 'c-new'])
    expect(nodeOf(store, 'c-new')).toMatchObject({ position: { x: 40, y: 40 }, data: { label: 'Renamed' } })
  })

  it('swaps a node dragged through the reload only once it is dropped', async () => {
    const store = await opened()
    const { create, tempId } = startCreate(store)
    move(store, tempId, { x: 40, y: 40 }, true)
    const reloading = reload(store)

    create.resolve(created)
    await flushPromises()
    await reloading.answer([])
    expect(nodeOf(store, tempId)).toMatchObject({ dragging: true })

    move(store, tempId, { x: 60, y: 60 }, false)
    await flushPromises()
    expect(nodeOf(store, tempId)).toBeUndefined()
    expect(nodeOf(store, 'c-new').position).toEqual({ x: 60, y: 60 })
  })

  it('keeps a flow created while the reload was loading that the reload did not read', async () => {
    const store = await opened()
    const reloading = reload(store)
    dt.createDataFlow.mockResolvedValue({ id: 'f-new', source: 'c1', target: 'c1', name: 'F', data: {} })
    await store.createDataFlow({ newEdge: { id: 'f-new', source: 'c1', target: 'c1', data: {} } as any, classId: '' })

    await reloading.answer([])
    expect(store.edges.map(e => e.id)).toEqual(['f-new'])
  })

  it('writes nothing from a reload a newer one overtook, so it cannot drop a node the newer one read', async () => {
    const store = await opened()
    const { create, done } = startCreate(store)
    const older = reload(store)
    create.resolve(created)
    await done
    const newer = reload(store)

    await newer.answer([created])
    await older.answer([])
    expect(ids(store)).toEqual(['c1', 'c-new'])
  })

  it('leaves the canvas as it is when the reload brings nothing back', async () => {
    const store = await opened()
    dt.dumpModelData.mockResolvedValue(null)
    expect(await store.fetchData({ model: 'm1' })).toBeNull()
    expect(ids(store)).toEqual(['c1'])
    expect(store.defaultBoundaryId).toBe('root')
  })

  it('leaves a node with a save in flight to that save, not to the reload\'s older copy', async () => {
    const store = await opened()
    const save = deferred<any>()
    dt.updateComponent.mockReturnValue(save.promise)
    const saved = store.updateNode({ nodeId: 'c1', updates: { parentId: '', position: { x: 50, y: 50 } } })

    // Read before the save was: c1 where it was.
    await reload(store).answer([])
    expect(nodeOf(store, 'c1').position).toEqual({ x: 50, y: 50 })

    save.resolve(serverComponent({ id: 'c1', positionX: 50, positionY: 50, parentBoundary: { id: 'root' } }))
    expect(await saved).toBe(true)
    expect(nodeOf(store, 'c1').position).toEqual({ x: 50, y: 50 })
  })

  it('keeps a move not saved yet through a reload, and where it began', async () => {
    const store = await opened()
    // An arrow key: the move's save waits for the keys to rest.
    move(store, 'c1', { x: 90, y: 90 }, false)

    await reload(store).answer([])
    expect(nodeOf(store, 'c1').position).toEqual({ x: 90, y: 90 })

    dt.updateComponent.mockRejectedValue(new Error('boom'))
    expect(await store.updateNode({ nodeId: 'c1', updates: { parentId: '', position: { x: 90, y: 90 } } })).toBe(false)
    expect(nodeOf(store, 'c1').position).toEqual({ x: 300, y: 300 })
  })

  it('keeps the canvas selection of a reloaded node, and has the canvas measure it afresh', async () => {
    const store = await opened()
    store.applyNodeChanges(new NodeChangeset([
      { id: 'c1', type: 'select', selected: true },
      { id: 'c1', type: 'dimensions', dimensions: { width: 80, height: 60 } },
    ]))
    expect(nodeOf(store, 'c1').measured).toEqual({ width: 80, height: 60 })

    await reload(store).answer([])
    expect(nodeOf(store, 'c1').selected).toBe(true)
    // A boundary drawn above its saved size grows back to its minimum once measured again.
    expect(nodeOf(store, 'c1').measured).toBeUndefined()
  })

  it('forgets where a node the reload no longer holds was moved from', async () => {
    const store = await opened()
    move(store, 'c1', { x: 90, y: 90 }, false)

    dt.dumpModelData.mockResolvedValue({ ...model([]), components: [] })
    await store.fetchData({ model: 'm1' })
    expect(nodeOf(store, 'c1')).toBeUndefined()

    // The same id, back in a later load elsewhere, is not taken back to where the old node's move began (300, 300).
    dt.dumpModelData.mockResolvedValue({
      ...model([]),
      components: [{ id: 'c1', type: 'PROCESS', position: { x: 500, y: 500 }, parentNode: '', data: { label: 'c1' } }],
    })
    await store.fetchData({ model: 'm1' })
    dt.updateComponent.mockRejectedValue(new Error('boom'))
    move(store, 'c1', { x: 520, y: 520 }, false)
    expect(await store.updateNode({ nodeId: 'c1', updates: { parentId: '', position: { x: 520, y: 520 } } })).toBe(false)
    expect(nodeOf(store, 'c1').position).toEqual({ x: 500, y: 500 })
  })

  it('leaves the root with a save in flight to that save', async () => {
    const store = await opened()
    const save = deferred<any>()
    dt.updateBoundaryNode.mockReturnValue(save.promise)
    const saved = store.updateNode({ nodeId: 'root', updates: { data: { label: 'R2' } } })

    await reload(store).answer([])
    expect(toRaw(store.defaultBoundary)?.data?.label).toBe('R2')

    save.resolve(serverBoundary({ id: 'root', name: 'R2' }))
    expect(await saved).toBe(true)
    expect(toRaw(store.defaultBoundary)?.data?.label).toBe('R2')
  })

  it('keeps the edit lock and the palette as they are through a reload', async () => {
    const store = useFlowStore()
    dt.dumpModelData.mockResolvedValue({ ...model([]), components: [] })
    await store.fetchData({ model: 'm1' })
    expect(store.openedEmpty).toBe(true)
    expect(store.editMode).toBe(true)
    store.setEditMode(false)

    await reload(store).answer([])
    expect(store.openedEmpty).toBe(true)
    expect(store.editMode).toBe(false)
  })

  it('keeps no node being created when another model is loaded', async () => {
    const store = await opened()
    startCreate(store)

    dt.dumpModelData.mockResolvedValue(model([]))
    await store.fetchData({ model: 'm2' })
    expect(ids(store)).toEqual(['c1'])
  })
})

describe('the loading flags of creates', () => {
  it('stays up until the last of overlapping creates answers', async () => {
    const store = seed()
    const first = deferred<any>()
    const second = deferred<any>()
    dt.createComponentNode.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    // Two drops, a moment apart: each temp node has an id of its own.
    const now = vi.spyOn(Date, 'now').mockReturnValueOnce(1).mockReturnValueOnce(2)
    onTestFinished(() => now.mockRestore())
    const newNode = { id: 'n', type: 'PROCESS', position: { x: 5, y: 5 }, data: { label: 'N' } } as any
    const one = store.createComponentNode({ newNode, classId: '' })
    const two = store.createComponentNode({ newNode, classId: '' })

    first.resolve(null)
    await one
    expect(store.isOperationLoading('createComponent')).toBe(true)
    second.resolve(null)
    await two
    expect(store.isOperationLoading('createComponent')).toBe(false)
  })

  it('is not taken down by a data item create that fails its check while another is in flight', async () => {
    const store = seed()
    const first = deferred<any>()
    dt.createDataItem.mockReturnValueOnce(first.promise)
    const one = store.createDataItem({ name: 'D', description: '', elementId: 'c1', classId: null })

    expect(await store.createDataItem({ name: ' ', description: '', elementId: 'c1', classId: null })).toBeNull()
    expect(store.isOperationLoading('createDataItem')).toBe(true)
    first.resolve(null)
    await one
    expect(store.isOperationLoading('createDataItem')).toBe(false)
  })
})

describe('a reload of the model', () => {
  it('forgets where a node was moved from: a failed save of its next move puts it back where the reload put it', async () => {
    const store = seed()
    store.modelId = 'm1'
    // Moved, and not saved yet: the store holds where the move began.
    move(store, 'c1', { x: 90, y: 90 }, true)

    dt.dumpModelData.mockResolvedValue({
      defaultBoundary: { id: 'root', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'Root' } },
      components: [{ id: 'c1', type: 'PROCESS', position: { x: 300, y: 300 }, parentNode: '', data: { label: 'c1' } }],
      boundaries: [],
      dataFlows: [],
      dataItems: [],
      modules: [],
    })
    await store.fetchData({ model: 'm1' })
    expect(nodeOf(store, 'c1').position).toEqual({ x: 300, y: 300 })

    move(store, 'c1', { x: 350, y: 350 }, true)
    dt.updateComponent.mockRejectedValue(new Error('boom'))
    expect(await store.updateNode({ nodeId: 'c1', updates: { parentId: '', position: { x: 350, y: 350 } } })).toBe(false)

    expect(nodeOf(store, 'c1').position).toEqual({ x: 300, y: 300 })
  })
})
