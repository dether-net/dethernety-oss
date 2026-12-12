/**
 * Saves of one element that overlap.
 *
 * The server here commits each save as it answers, so an answer is the element as the server holds it then, and the
 * last answer is the server's state. Guarantees under test, for every order two overlapping saves A and B of one node or
 * flow can settle in, each succeeding or failing, with every kind of edit:
 *  - While one is still in flight, the element shows the server's state so far with that save's edit over it.
 *  - Once both have settled, it shows the server's state: what the server returns, and what it does not return
 *    (crownJewel) as the saves that succeeded left it. A failed save leaves no trace.
 *  - A move made on the canvas while the saves were in flight (after both began, or between them when the second does
 *    not name a place) stays, for its own save; so does one not saved yet when a save that names no place begins.
 *  - A component's crown-jewel class follows its data, also while a save of it is in flight.
 *  - A boundary's Save stays disabled (its save flag up) until the last of its saves answers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { NodeChangeset } from '@xyflow/vue'
import { deferred, dt, rawEdges, rawNodes, seed as seedStore, serverBoundary, serverComponent, serverFlow } from './flowStoreSaveHarness'

vi.mock('@dethernety/dt-core', async () => (await import('./flowStoreSaveHarness')).dtCoreModule())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

let useFlowStore: typeof import('../flowStore').useFlowStore

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  useFlowStore = (await import('../flowStore')).useFlowStore
})

type Store = ReturnType<typeof import('../flowStore').useFlowStore>
const seed = () => seedStore(useFlowStore())
const c1 = (store: Store) => rawNodes(store).find(n => n.id === 'c1')
const f1 = (store: Store) => rawEdges(store).find(e => e.id === 'f1')

/** A writer whose saves the case settles one by one: a success commits the save's edit, and answers with the result. */
const server = <S extends object>(writer: ReturnType<typeof vi.fn>, state: S, commit: (state: S, sent: any) => void, answer: (state: S) => unknown) => {
  const saves: { sent: any, settle: ReturnType<typeof deferred<any>> }[] = []
  writer.mockImplementation((args: any) => {
    const settle = deferred<any>()
    saves.push({ sent: args, settle })
    return settle.promise
  })
  return {
    state,
    settle (index: number, ok: boolean) {
      const save = saves[index]
      if (!ok) return save.settle.reject(new Error('boom'))
      commit(state, save.sent)
      save.settle.resolve(answer(state))
    },
  }
}

// ── nodes ──

type NodeKind = 'move' | 'reparent' | 'label' | 'crown'
type Place = { position: { x: number, y: number }, parentId?: string }
type NodeEdit = { position?: { x: number, y: number }, parentId?: string, data?: { label?: string, crownJewel?: boolean } }
// A reparent moves A into boundary b1 and B to the root ('').
const nodeEdit = (kind: NodeKind, save: 'A' | 'B'): NodeEdit => ({
  move: { position: save === 'A' ? { x: 50, y: 50 } : { x: 60, y: 60 } },
  reparent: save === 'A' ? { parentId: 'b1', position: { x: 5, y: 5 } } : { parentId: '', position: { x: 6, y: 6 } },
  label: { data: { label: save } },
  crown: { data: { crownJewel: save === 'A' } },
}[kind])
type NodeState = { name: string, position: { x: number, y: number }, parent: string, crownJewel: boolean | undefined }

const componentServer = () => server<NodeState>(
  dt.updateComponent,
  { name: 'c1', position: { x: 10, y: 20 }, parent: 'b0', crownJewel: undefined },
  (state, { updatedNode }) => {
    if (updatedNode.position) state.position = updatedNode.position
    if (updatedNode.parentNode !== undefined) state.parent = updatedNode.parentNode || 'root'
    if (updatedNode.data?.label !== undefined) state.name = updatedNode.data.label
    if (updatedNode.data?.crownJewel !== undefined) state.crownJewel = updatedNode.data.crownJewel
  },
  state => serverComponent({
    name: state.name, positionX: state.position.x, positionY: state.position.y, parentBoundary: { id: state.parent },
  }),
)

const moveOnCanvas = (store: Store, position: { x: number, y: number }) =>
  store.applyNodeChanges(new NodeChangeset([{ id: 'c1', type: 'position', position, dragging: false }]))

/**
 * What the node should show: the server's state, a save's edit still in flight over it, and a place held on the canvas
 * that no save carries.
 */
const expectNode = (store: Store, state: NodeState, inFlight: NodeEdit | undefined, held: Place | undefined) => {
  const edit = inFlight ?? {}
  const crownJewel = edit.data?.crownJewel ?? state.crownJewel
  const serverParent = state.parent === 'root' ? undefined : state.parent
  const node = c1(store)
  expect(node.position).toEqual(held?.position ?? edit.position ?? state.position)
  expect(node.parentId || undefined).toBe(held ? held.parentId || undefined : 'parentId' in edit ? edit.parentId || undefined : serverParent)
  expect(node.data.label).toBe(edit.data?.label ?? state.name)
  expect(node.data.crownJewel).toBe(crownJewel)
  expect(node.class).toBe(crownJewel === true ? 'crown-jewel' : undefined)
}

describe('overlapping saves of one node: every order and outcome', () => {
  const kinds: NodeKind[] = ['move', 'reparent', 'label', 'crown']
  const moves = ['none', 'between the begins', 'after both begins'] as const
  const cases = kinds.flatMap(a => kinds.flatMap(b => ['A', 'B'].flatMap(first => [true, false].flatMap(aOk =>
    [true, false].flatMap(bOk => moves.map(moved => ({ a, b, first, aOk, bOk, moved })))))))

  it.each(cases)('A $a ($aOk), B $b ($bOk), $first settles first, moved $moved', async ({ a, b, first, aOk, bOk, moved }) => {
    const store = seed()
    const srv = componentServer()
    const editA = nodeEdit(a, 'A')
    const editB = nodeEdit(b, 'B')

    const one = store.updateNode({ nodeId: 'c1', updates: editA })
    if (moved === 'between the begins') moveOnCanvas(store, { x: 77, y: 77 })
    const two = store.updateNode({ nodeId: 'c1', updates: editB })
    if (moved === 'after both begins') moveOnCanvas(store, { x: 77, y: 77 })
    // A move between the begins is carried by a second save that names a place; otherwise the canvas holds it.
    const carried = moved === 'between the begins' && editB.position !== undefined
    const held: Place | undefined = moved !== 'none' && !carried
      ? { position: c1(store).position, parentId: c1(store).parentId }
      : undefined

    const order = first === 'A' ? [[0, aOk, one, editB], [1, bOk, two, undefined]] as const : [[1, bOk, two, editA], [0, aOk, one, undefined]] as const
    for (const [index, ok, done, stillInFlight] of order) {
      srv.settle(index, ok)
      expect(await done).toBe(ok)
      expectNode(store, srv.state, stillInFlight, held)
    }
  })

  expect(cases).toHaveLength(384)
})

describe('overlapping saves of one node: cases seen to go wrong', () => {
  it('a newer save that fails first does not take an older move off once it is answered', async () => {
    const store = seed()
    const srv = componentServer()
    const one = store.updateNode({ nodeId: 'c1', updates: { position: { x: 50, y: 50 } } })
    const two = store.updateNode({ nodeId: 'c1', updates: { data: { label: 'Two' } } })
    srv.settle(1, false)
    await two
    srv.settle(0, true)
    await one
    expect(c1(store).position).toEqual({ x: 50, y: 50 })
  })

  it('an older failed crown-jewel mark is not shown with a newer move\'s answer', async () => {
    const store = seed()
    const srv = componentServer()
    const one = store.updateNode({ nodeId: 'c1', updates: { data: { crownJewel: true } } })
    const two = store.updateNode({ nodeId: 'c1', updates: { position: { x: 50, y: 50 } } })
    srv.settle(0, false)
    await one
    srv.settle(1, true)
    await two
    expect(c1(store).data.crownJewel).toBeUndefined()
    expect(c1(store).class).toBeUndefined()
  })

  it('a move made between two saves that name no place survives both answers', async () => {
    const store = seed()
    const srv = componentServer()
    const one = store.updateNode({ nodeId: 'c1', updates: { data: { label: 'A' } } })
    moveOnCanvas(store, { x: 77, y: 77 })
    const two = store.updateNode({ nodeId: 'c1', updates: { data: { description: 'B' } } })
    srv.settle(0, true)
    await one
    expect(c1(store).position).toEqual({ x: 77, y: 77 })
    srv.settle(1, true)
    await two
    expect(c1(store).position).toEqual({ x: 77, y: 77 })
  })

  it('a boundary\'s save flag stays up until the last of two overlapping saves answers', async () => {
    const store = seed()
    const first = deferred<any>()
    const second = deferred<any>()
    dt.updateBoundaryNode.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    const settings = store.updateNode({ nodeId: 'b1', updates: { data: { label: 'New' } } })
    const minimum = store.updateNode({ nodeId: 'b1', updates: { data: { minWidth: 120, minHeight: 110 } } })

    first.resolve(serverBoundary())
    await settings
    expect(store.isOperationLoading('updateBoundary-b1')).toBe(true)

    second.resolve(serverBoundary())
    await minimum
    expect(store.isOperationLoading('updateBoundary-b1')).toBe(false)
  })

  it('a component\'s crown-jewel class follows its data while the save is in flight', () => {
    const store = seed()
    dt.updateComponent.mockReturnValue(new Promise(() => {}))

    void store.updateNode({ nodeId: 'c1', updates: { data: { crownJewel: true } } })

    expect(c1(store).class).toBe('crown-jewel')
  })

  it('a move not saved yet survives the answer of a save that names no place', async () => {
    const store = seed()
    const srv = componentServer()
    moveOnCanvas(store, { x: 77, y: 77 })
    const two = store.updateNode({ nodeId: 'c1', updates: { data: { description: 'B' } } })
    srv.settle(0, true)
    await two
    expect(c1(store).position).toEqual({ x: 77, y: 77 })
  })
})

// ── flows ──

type FlowKind = 'label' | 'controls'
const flowEdit = (kind: FlowKind, save: 'A' | 'B') => ({
  label: { label: save },
  controls: { data: { controls: [`ctl-${save}`] } },
}[kind])
type FlowState = { name: string, controls: string[] }

const flowServer = () => server<FlowState>(
  dt.updateDataFlow,
  { name: 'f1', controls: [] },
  (state, { edge }) => {
    if (edge.label !== undefined) state.name = edge.label
    if (edge.data?.controls !== undefined) state.controls = edge.data.controls
  },
  state => serverFlow({ name: state.name, controls: state.controls.map(id => ({ id })) }),
)

const expectFlow = (store: Store, state: FlowState, inFlight: object | undefined) => {
  const edit = (inFlight ?? {}) as { label?: string, data?: { controls?: string[] } }
  expect(f1(store).label).toBe(edit.label ?? state.name)
  expect(f1(store).data.controls).toEqual(edit.data?.controls ?? state.controls)
}

describe('overlapping saves of one flow: every order and outcome', () => {
  const pairs: [FlowKind, FlowKind][] = [['label', 'label'], ['label', 'controls'], ['controls', 'label']]
  const cases = pairs.flatMap(([a, b]) => ['A', 'B'].flatMap(first => [true, false].flatMap(aOk =>
    [true, false].map(bOk => ({ a, b, first, aOk, bOk })))))

  it.each(cases)('A $a ($aOk), B $b ($bOk), $first settles first', async ({ a, b, first, aOk, bOk }) => {
    const store = seed()
    const srv = flowServer()
    const editA = flowEdit(a, 'A')
    const editB = flowEdit(b, 'B')

    const one = store.updateDataFlow({ edgeId: 'f1', updates: editA })
    const two = store.updateDataFlow({ edgeId: 'f1', updates: editB })

    const order = first === 'A' ? [[0, aOk, one, editB], [1, bOk, two, undefined]] as const : [[1, bOk, two, editA], [0, aOk, one, undefined]] as const
    for (const [index, ok, done, stillInFlight] of order) {
      srv.settle(index, ok)
      expect(await done).toBe(ok)
      expectFlow(store, srv.state, stillInFlight)
    }
  })

  expect(cases).toHaveLength(24)
})
