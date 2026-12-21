// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { m, node, deferred, VBtnStub } from '@/components/DataFlow/__tests__/linkValuesHarness'
import { connectionClass } from '@/components/DataFlow/__tests__/connectionBlock'

/**
 * The offer after a flow's connection answers are saved: the other flows to the same server that have none, by name, and
 * what filling them did. Over the real stores.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import FlowAnswersOffer from '../FlowAnswersOffer.vue'
import { useFlowStore } from '@/stores/flowStore'

const notify = vi.fn()
let flow: ReturnType<typeof useFlowStore>
let wrapper: VueWrapper<any> | null = null
let held: Record<string, Record<string, unknown>> = {}

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  flow = useFlowStore()
  held = { F1: { encryption_in_transit: 'required', server_certificate: 'pinned' }, F2: {}, F3: {}, F4: {}, F5: {} }
  m.getDataFlowClass.mockImplementation(async ({ dataFlowId }: any) => connectionClass(`class-${dataFlowId}`))
  m.getAttributesFromClassRelationship.mockImplementation(async ({ componentId }: any) => ({ ...held[componentId] }))
  m.setInstantiationAttributesWithStaleCount.mockImplementation(async ({ componentId, attributes }: any) => {
    Object.assign(held[componentId], attributes)
    return { success: true, staleFlippedCount: 0 }
  })
  flow.$patch({
    modelId: 'M1',
    nodes: [node('S1', 'STORE', 'Ledger'), node('P1', 'PROCESS', 'App')] as any,
    edges: ['Query', 'Import', 'Nightly job'].map((label, i) => ({ id: `F${i + 1}`, source: 'P1', target: 'S1', label, data: {} })) as any,
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountOffer = async (flowId = 'F1') => {
  wrapper = mount(FlowAnswersOffer, { props: { flowId, notify }, global: { components: { VBtn: VBtnStub } }, attachTo: document.body })
  await wrapper.vm.offer()
  await flushPromises()
  return wrapper
}
const text = (w: VueWrapper) => w.text().replace(/\s+/g, ' ')

describe('the offer', () => {
  it('names the server and the flows, and says what is not copied', async () => {
    const w = await mountOffer()
    expect(text(w)).toContain('2 other flows to Ledger have no connection answers: Import, Nightly job. Fill in the same answers?')
    expect(text(w)).toContain('Server certificate is not copied: it depends on the caller.')
    expect(w.find('.fao').attributes('role')).toBe('status')
  })

  it('says nothing when there is no such flow', async () => {
    held.F2 = held.F3 = { encryption_in_transit: 'none' }
    expect(text(await mountOffer())).toBe('')
  })

  it('counts the flows past the first three', async () => {
    flow.$patch({ edges: [...flow.edges, ...['Report', 'Copy'].map((label, i) => ({ id: `F${i + 4}`, source: 'P1', target: 'S1', label, data: {} }))] as any })
    expect(text(await mountOffer())).toContain('4 other flows to Ledger have no connection answers: Import, Nightly job, Report and 1 more.')
  })
})

describe('the answer to it', () => {
  it('fills them in and says which, with focus on the line', async () => {
    const w = await mountOffer()
    await w.find('.fao-fill').trigger('click')
    await flushPromises()
    expect(text(w)).toContain('Filled in: Import, Nightly job.')
    expect(held.F2).toEqual({ encryption_in_transit: 'required' })
    expect(document.activeElement).toBe(w.find('.fao-text').element)
    await w.find('.fao-close').trigger('click')
    expect(text(w)).toBe('')
  })

  it('names what was not filled in, and what someone answered meanwhile', async () => {
    const w = await mountOffer()
    held.F2 = { encryption_in_transit: 'none' }
    m.setInstantiationAttributesWithStaleCount.mockResolvedValueOnce({ success: false })
    await w.find('.fao-fill').trigger('click')
    await flushPromises()
    expect(text(w)).toContain('Not filled in: Nightly job. Answered meanwhile, so left as is: Import.')
  })

  it('says how many decisions need another review', async () => {
    const w = await mountOffer()
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 1 })
    await w.find('.fao-fill').trigger('click')
    await flushPromises()
    expect(text(w)).toContain('Filled in: Import, Nightly job. 2 dispositions now need review.')
  })

  it('leaves focus where the person has gone on to work', async () => {
    const w = await mountOffer()
    const elsewhere = document.body.appendChild(document.createElement('input'))
    await w.find('.fao-fill').trigger('click')
    elsewhere.focus()
    await flushPromises()
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it('tells its owner when it is dismissed, for focus', async () => {
    const w = await mountOffer()
    await w.find('.fao-close').trigger('click')
    expect(w.emitted('dismissed')).toHaveLength(1)
  })

  const reroute = (id: string) =>
    flow.$patch({ edges: flow.edges.map(each => (each.id === id ? { ...each, target: 'P1' } : each)) as any })

  it('leaves out a flow that goes to another server meanwhile, and goes away when this one does', async () => {
    const w = await mountOffer()
    reroute('F2')
    await flushPromises()
    expect(text(w)).toContain('1 other flow to Ledger has no connection answers: Nightly job.')
    reroute('F1')
    await flushPromises()
    expect(text(w)).toBe('')
  })

  it.each([
    ['another flow is selected', (w: VueWrapper<any>) => w.setProps({ flowId: 'F3' })],
    ['it is gone', async (w: VueWrapper<any>) => w.unmount()],
  ])('says what it did in a message when %s before it ends', async (_name, leave) => {
    const w = await mountOffer()
    const slow = deferred<unknown>()
    m.setInstantiationAttributesWithStaleCount.mockImplementationOnce(() => slow.promise).mockResolvedValueOnce({ success: false })
    await w.find('.fao-fill').trigger('click')
    await flushPromises()
    await leave(w)
    slow.resolve({ success: true, staleFlippedCount: 0 })
    await flushPromises()
    expect(notify.mock.calls).toEqual([['Connection answers of Query: Filled in: Import. Not filled in: Nightly job.', 'warning']])
    wrapper = w.exists() ? w : null
  })

  it('goes away on Not now, and with the flow: a late answer for another flow shows nothing', async () => {
    const w = await mountOffer()
    await w.find('.fao-close').trigger('click')
    expect(text(w)).toBe('')
    const slow = deferred<unknown>()
    m.getDataFlowClass.mockImplementationOnce(() => slow.promise)
    const asked = w.vm.offer()
    await w.setProps({ flowId: 'F3' })
    slow.resolve(connectionClass())
    await asked
    await flushPromises()
    expect(text(w)).toBe('')
  })
})
