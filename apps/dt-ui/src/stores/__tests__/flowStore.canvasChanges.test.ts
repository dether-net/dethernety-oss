/**
 * The canvas runs controlled: it draws flowStore's nodes and edges and reports every change (a drag, a measurement, a
 * resize, a selection) as a changeset, which the store applies. What each kind of change does to an element is the
 * library's; what is tested here is how the store takes it.
 *
 * Guarantees under test:
 *  - A change lands as a NEW array: the canvas only sees what it is handed again, and reads a changed array, not a
 *    changed element.
 *  - A changed element is a new object, made from the stored one, which is left as it was; an unchanged element is
 *    the object it was.
 *  - An empty changeset leaves the arrays as they are.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { toRaw } from 'vue'
import { EdgeChangeset, NodeChangeset } from '@xyflow/vue'

vi.mock('@dethernety/dt-core', () => ({
  DtBoundary: class {},
  DtClass: class {},
  DtComponent: class {},
  DtControl: class {},
  DtDataflow: class {},
  DtDataItem: class {},
  DtExposure: class {},
  DtMitreAttack: class {},
  DtModel: class {},
  DtModule: class {},
  DtUtils: class { handleError = vi.fn() },
  executeSupersedeFlow: vi.fn(),
}))

vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

let useFlowStore: typeof import('../flowStore').useFlowStore

beforeEach(async () => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  useFlowStore = (await import('../flowStore')).useFlowStore
})

const node = (id: string) => ({ id, type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: id } })
const edge = (id: string) => ({ id, source: 'a', target: 'b', label: id, data: {} })

const seed = () => {
  const store = useFlowStore()
  store.$patch({ nodes: [node('a'), node('b')] as any, edges: [edge('f1'), edge('f2')] as any })
  return store
}

describe('flowStore — changes the canvas reports', () => {
  it('applies a drag as a new array, moving the node', () => {
    const store = seed()
    const before = toRaw(store.nodes)

    store.applyNodeChanges(new NodeChangeset([{ id: 'a', type: 'position', position: { x: 40, y: 50 }, dragging: true }]))

    expect(toRaw(store.nodes)).not.toBe(before)
    expect(store.nodes[0]).toMatchObject({ id: 'a', position: { x: 40, y: 50 }, dragging: true })
  })

  it('replaces the changed node with a copy and keeps the others as they were', () => {
    const store = seed()
    const [a, b] = toRaw(store.nodes).map(n => toRaw(n))

    store.applyNodeChanges(new NodeChangeset([{ id: 'a', type: 'select', selected: true }]))

    const [nextA, nextB] = toRaw(store.nodes).map(n => toRaw(n))
    expect(nextA).not.toBe(a)
    // The copy holds the stored node's own objects, not reactive proxies of them.
    expect(nextA.data).toBe(a.data)
    expect(nextB).toBe(b)
    expect(a).not.toHaveProperty('selected')
  })

  it('applies an edge change as a new array', () => {
    const store = seed()
    const before = toRaw(store.edges)

    store.applyEdgeChanges(new EdgeChangeset([{ id: 'f2', type: 'select', selected: true }]))

    expect(toRaw(store.edges)).not.toBe(before)
    expect(store.edges[1].selected).toBe(true)
    expect(toRaw(store.edges[0])).toBe(toRaw(before[0]))
  })

  it('moves the selection to a node it replaces', () => {
    const store = seed()
    store.setSelectedItem({ item: store.nodes[0] })

    store.applyNodeChanges(new NodeChangeset([{ id: 'a', type: 'position', position: { x: 1, y: 1 }, dragging: true }]))

    expect(toRaw(store.selectedItem)).toBe(toRaw(store.nodes[0]))
    expect((store.selectedItem as any).position).toEqual({ x: 1, y: 1 })
  })

  it('selects the store\'s current node when handed an older copy of it', () => {
    const store = seed()
    const older = toRaw(store.nodes[0])
    store.applyNodeChanges(new NodeChangeset([{ id: 'a', type: 'select', selected: true }]))

    store.setSelectedItem({ item: older })

    expect(toRaw(store.selectedItem)).toBe(toRaw(store.nodes[0]))
    expect(toRaw(store.selectedItem)).not.toBe(older)
  })

  it('leaves the arrays as they are for an empty changeset', () => {
    const store = seed()
    const nodes = toRaw(store.nodes)
    const edges = toRaw(store.edges)

    store.applyNodeChanges(new NodeChangeset())
    store.applyEdgeChanges(new EdgeChangeset())

    expect(toRaw(store.nodes)).toBe(nodes)
    expect(toRaw(store.edges)).toBe(edges)
  })
})
