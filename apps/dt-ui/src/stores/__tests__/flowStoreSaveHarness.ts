import { markRaw, toRaw } from 'vue'
import { vi } from 'vitest'

// The pieces the flow store's save specs share: dt-core's writers as mocks, a seeded model, server answers, and a promise
// the case settles itself. A spec mocks dt-core with them before its own imports:
//
//   vi.mock('@dethernety/dt-core', async () => (await import('./flowStoreSaveHarness')).dtCoreModule())

export const dt = {
  updateBoundaryNode: vi.fn(),
  updateComponent: vi.fn(),
  createComponentNode: vi.fn(),
  updateDataFlow: vi.fn(),
  createDataFlow: vi.fn(),
  createDataItem: vi.fn(),
  dumpModelData: vi.fn(),
}

export const dtCoreModule = () => ({
  DtBoundary: class { updateBoundaryNode = dt.updateBoundaryNode },
  DtClass: class {},
  DtComponent: class { updateComponent = dt.updateComponent; createComponentNode = dt.createComponentNode },
  DtControl: class {},
  DtDataflow: class { updateDataFlow = dt.updateDataFlow; createDataFlow = dt.createDataFlow },
  DtDataItem: class { createDataItem = dt.createDataItem },
  DtExposure: class {},
  DtMitreAttack: class {},
  DtModel: class { dumpModelData = dt.dumpModelData },
  DtModule: class {},
  DtUtils: class { handleError = vi.fn() },
  executeSupersedeFlow: vi.fn(),
})

/** A promise the case settles itself, so it can look at the store while the save is in flight. */
export const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

export const component = (id: string) => markRaw({
  id, type: 'PROCESS', position: { x: 10, y: 20 }, parentId: 'b0',
  data: { label: id, description: 'd', controls: [], dataItems: ['di-0'] },
})
export const boundary = (id: string) => markRaw({
  id, type: 'BOUNDARY', position: { x: 0, y: 0 }, width: 300, height: 200,
  data: { label: id, description: 'd', minWidth: 100, minHeight: 100, conduits: [], controls: [], dataItems: [] },
})
export const flow = (id: string) => markRaw({
  id, source: 'c1', target: 'c2', label: id, data: { description: 'd', controls: [], dataItems: ['di-0'] },
})
export const serverComponent = (over: Record<string, unknown> = {}) => ({
  id: 'c1', name: 'c1', type: 'PROCESS', description: 'd', positionX: 10, positionY: 20,
  parentBoundary: { id: 'b0' }, controls: [], dataItems: [{ id: 'di-0' }], ...over,
})
export const serverBoundary = (over: Record<string, unknown> = {}) => ({
  id: 'b1', name: 'b1', description: 'd', positionX: 0, positionY: 0, controls: [], dataItems: [], conduits: [], ...over,
})
export const serverFlow =(over: Record<string, unknown> = {}) => ({
  id: 'f1', name: 'f1', description: 'd', source: { id: 'c1' }, target: { id: 'c2' }, controls: [], dataItems: [], ...over,
})

type FlowStore = ReturnType<typeof import('../flowStore').useFlowStore>

/** The store with a model in it: components c1 and c2 in b0, boundary b1 at the root, flows f1 and f2. */
export const seed = (store: FlowStore) => {
  store.defaultBoundaryId = 'root'
  store.defaultBoundary = { id: 'root', type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { label: 'Root', dataItems: [] } } as any
  store.nodes = [component('c1'), component('c2'), boundary('b1')] as any
  store.edges = [flow('f1'), flow('f2')] as any
  return store
}

export const rawNodes = (store: FlowStore) => toRaw(store.nodes).map(n => toRaw(n)) as any[]
export const rawEdges = (store: FlowStore) => toRaw(store.edges).map(e => toRaw(e)) as any[]
