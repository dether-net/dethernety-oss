// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { m, node, deferred } from '@/components/DataFlow/__tests__/linkValuesHarness'
import { connectionClass } from '@/components/DataFlow/__tests__/connectionBlock'

/**
 * The connection answers of data flows, over the real flow store: read on demand and kept until something changes them, a
 * few at a time; and one flow's answers given to the other flows to the same server that have none.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useFlowStore } from '@/stores/flowStore'
import { READS_AT_ONCE, useFlowAnswersStore } from '@/stores/flowAnswersStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useFlowAnswersStore>
/** What the platform holds of each flow: its class answers; a flow not here has no class. */
let held: Record<string, Record<string, unknown>> = {}

const edge = (id: string, source: string, target: string, label = id) => ({ id, source, target, label, data: { dataItems: [] } })
const BASE = { encryption_in_transit: 'required', min_version: 'tls1_3', server_certificate: 'trusted_ca' }

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  held = { F1: { ...BASE }, F2: { path_logged: true }, F3: { encryption_in_transit: 'unknown' }, F4: {}, F5: {} }
  flow = useFlowStore()
  store = useFlowAnswersStore()
  m.getDataFlowClass.mockImplementation(async ({ dataFlowId }: any) => (held[dataFlowId] ? connectionClass(`class-${dataFlowId}`) : undefined))
  m.getAttributesFromClassRelationship.mockImplementation(async ({ componentId }: any) => ({ ...held[componentId] }))
  m.setInstantiationAttributesWithStaleCount.mockImplementation(async ({ componentId, attributes }: any) => {
    Object.assign(held[componentId], attributes)
    return { success: true, staleFlippedCount: 0 }
  })
  flow.$patch({
    modelId: 'M1',
    nodes: [node('S1', 'STORE', 'Ledger'), node('S2', 'STORE', 'Archive'), node('P1', 'PROCESS', 'App')] as any,
    edges: [
      edge('F1', 'P1', 'S1', 'Query'), edge('F2', 'P1', 'S1', 'Import'), edge('F3', 'P1', 'S1', 'Report'),
      edge('F4', 'P1', 'S1', 'Nightly job'), edge('F5', 'P1', 'S2', 'Copy'), edge('F6', 'P1', 'S1', 'No class'),
    ] as any,
  })
})

describe('reading a flow\'s answers', () => {
  it('reads its class and its answers once, and again after they or its class change', async () => {
    await store.read('F1')
    await store.read('F1')
    expect(m.getDataFlowClass).toHaveBeenCalledTimes(1)
    expect(store.answersOf('F1')).toMatchObject({ state: 'read', className: 'API call', values: BASE })
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'F1', classId: 'class-F1', attributes: { min_version: 'tls1_2' } })
    expect(store.answersOf('F1')).toBeUndefined()
    await store.read('F1')
    expect(store.answersOf('F1')).toMatchObject({ values: { min_version: 'tls1_2' } })
    m.changeElementBinding.mockResolvedValue({ success: true })
    await flow.updateDataFlowClass({ dataFlowId: 'F1', classId: 'other' })
    expect(store.answersOf('F1')).toBeUndefined()
  })

  it('applies no findings read before its answers were saved again', async () => {
    const before = deferred<unknown[]>()
    m.getExposures.mockReturnValueOnce(before.promise).mockResolvedValue([])
    const early = store.readProblems('F1')
    await flushPromises()
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'F1', classId: 'class-F1', attributes: {} })
    await store.readProblems('F1')
    before.resolve([{ id: 'x', name: 'Cleartext', score: 7.5, questionKey: 'encryption_in_transit', createdBy: 'SYSTEM' }])
    await early
    expect(store.problemsOf('F1')).toEqual({ state: 'read', found: [] })
  })

  it('says a flow with no class found, and one whose answers could not be read, which is read again when asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.read('F6')
    expect(store.answersOf('F6')).toEqual({ state: 'no-class' })
    // It may have been a class that could not be read: asked again, it is read again.
    held.F6 = {}
    await store.read('F6')
    expect(store.answersOf('F6')).toMatchObject({ state: 'read' })
    m.getAttributesFromClassRelationship.mockRejectedValueOnce(new Error('down'))
    await store.read('F1')
    expect(store.answersOf('F1')).toEqual({ state: 'error' })
    await store.read('F1')
    expect(store.answersOf('F1')).toMatchObject({ state: 'read' })
  })

  it('runs only a few reads at once', async () => {
    const ids = Array.from({ length: READS_AT_ONCE + 3 }, (_, i) => `X${i}`)
    for (const id of ids) held[id] = {}
    const gate = deferred<void>()
    let running = 0
    let most = 0
    m.getAttributesFromClassRelationship.mockImplementation(async () => {
      most = Math.max(most, ++running)
      await gate.promise
      running--
      return {}
    })
    const all = Promise.all(ids.map(id => store.read(id)))
    await flushPromises()
    expect(most).toBe(READS_AT_ONCE)
    gate.resolve()
    await all
    expect(ids.every(id => store.answersOf(id)?.state === 'read')).toBe(true)
  })

  it('drops an answer that a change, or another model, overtook', async () => {
    const slow = deferred<object>()
    m.getAttributesFromClassRelationship.mockImplementationOnce(() => slow.promise)
    const reading = store.read('F1')
    await flushPromises()
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'F1', classId: 'class-F1', attributes: { min_version: 'tls1_2' } })
    slow.resolve(BASE)
    await reading
    expect(store.answersOf('F1')).toBeUndefined()
    await store.read('F1')
    flow.$patch({ modelId: 'M2' })
    await flushPromises()
    expect(store.answersOf('F1')).toBeUndefined()
  })
})

describe('the other flows to the same server', () => {
  it('are offered only when nobody has answered them and their class asks the questions', async () => {
    // Another server (F5), an answer, Unknown too (F3), and no class (F6) are left out.
    expect((await store.unansweredBeside('F1')).map(other => [other.flowId, other.name])).toEqual([['F2', 'Import'], ['F4', 'Nightly job']])
  })

  it('are none when this flow has nothing to give', async () => {
    held.F1 = { server_certificate: 'trusted_ca' }
    expect(await store.unansweredBeside('F1')).toEqual([])
    expect(await store.unansweredBeside('F6')).toEqual([])
  })

  it('take the answers that count, and keep their own others; the server certificate is never given', async () => {
    expect(await store.shareAnswers('F1', ['F2', 'F4'])).toEqual({ filled: ['F2', 'F4'], answered: [], failed: [], stale: 0 })
    const given = { encryption_in_transit: 'required', min_version: 'tls1_3' }
    expect(m.setInstantiationAttributesWithStaleCount.mock.calls.map(([input]: any[]) => input)).toEqual([
      { componentId: 'F2', classId: 'class-F2', attributes: given },
      { componentId: 'F4', classId: 'class-F4', attributes: given },
    ])
    expect(held.F2).toEqual({ path_logged: true, ...given })
  })

  const written = () => m.setInstantiationAttributesWithStaleCount.mock.calls.map(([input]: any[]) => input.componentId)
  const reroute = (id: string, target: string) =>
    flow.$patch({ edges: flow.edges.map(each => (each.id === id ? { ...each, target } : each)) as any })

  it('are not written once they go to another server, or this flow does', async () => {
    reroute('F2', 'S2')
    expect(await store.shareAnswers('F1', ['F2', 'F4'])).toMatchObject({ filled: ['F4'], failed: ['F2'] })
    held.F4 = {}
    m.setInstantiationAttributesWithStaleCount.mockClear()
    const slow = deferred<unknown>()
    m.getDataFlowClass.mockImplementationOnce(() => slow.promise)
    const run = store.shareAnswers('F1', ['F4'])
    reroute('F1', 'S2')
    slow.resolve(connectionClass('class-F1'))
    expect(await run).toMatchObject({ filled: [], failed: ['F4'] })
    expect(written()).toEqual([])
  })

  it('are not written from answers saved again meanwhile: the rest are said not filled', async () => {
    m.setInstantiationAttributesWithStaleCount.mockImplementationOnce(async ({ componentId, attributes }: any) => {
      Object.assign(held[componentId], attributes)
      await flow.setInstantiationAttributesWithStaleCount({ componentId: 'F1', classId: 'class-F1', attributes: { min_version: 'tls1_2' } })
      return { success: true, staleFlippedCount: 0 }
    })
    expect(await store.shareAnswers('F1', ['F2', 'F4'])).toMatchObject({ filled: ['F2'], failed: ['F4'] })
    expect(held.F4).toEqual({})
  })

  it.each([
    ['this flow', 'F1'],
    ['the other flow', 'F2'],
  ])('are not written while a save of %s is still under way', async (_name, saving) => {
    const landed = deferred<unknown>()
    m.setInstantiationAttributesWithStaleCount.mockImplementationOnce(() => landed.promise)
    const save = flow.setInstantiationAttributesWithStaleCount({ componentId: saving, classId: `class-${saving}`, attributes: {} })
    expect(await store.shareAnswers('F1', ['F2'])).toMatchObject({ filled: [], failed: ['F2'] })
    expect(written()).toEqual([saving])
    landed.resolve({ success: true, staleFlippedCount: 0 })
    await save
    expect(await store.shareAnswers('F1', ['F2'])).toMatchObject({ filled: ['F2'] })
  })

  it('are written after a save of the other flow that failed', async () => {
    m.setInstantiationAttributesWithStaleCount.mockRejectedValueOnce(new Error('down'))
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'F2', classId: 'class-F2', attributes: {} }).catch(() => {})
    expect(await store.shareAnswers('F1', ['F2'])).toMatchObject({ filled: ['F2'] })
  })

  it('are said not filled, and nothing is written, when there is nothing left to give', async () => {
    held.F1 = { server_certificate: 'trusted_ca' }
    expect(await store.shareAnswers('F1', ['F2'])).toMatchObject({ filled: [], failed: ['F2'] })
    expect(written()).toEqual([])
  })

  it('count the decisions the new answers put back to review', async () => {
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 2 })
    expect((await store.shareAnswers('F1', ['F2', 'F4'])).stale).toBe(4)
  })

  it('are left alone when someone answered meanwhile, and a failure does not stop the rest', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.unansweredBeside('F1')
    held.F2.encryption_in_transit = 'none'
    held.F7 = {}
    flow.$patch({ edges: [...flow.edges, edge('F7', 'P1', 'S1', 'Last')] as any })
    m.setInstantiationAttributesWithStaleCount.mockResolvedValueOnce({ success: false })
    expect(await store.shareAnswers('F1', ['F2', 'F4', 'F7'])).toEqual({ filled: ['F7'], answered: ['F2'], failed: ['F4'], stale: 0 })
    expect(held.F2.encryption_in_transit).toBe('none')
  })
})
