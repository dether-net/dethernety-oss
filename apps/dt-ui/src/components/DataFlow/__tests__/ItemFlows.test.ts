// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { deferred, m, node, VBtnStub } from './linkValuesHarness'
import { connectionClass } from './connectionBlock'

/**
 * The flows that carry a data item, under one of its holdings: the answers that count, the ones with an open finding
 * about their connection first, each a way to the flow. Read-only. Over the real stores.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import ItemFlows from '../ItemFlows.vue'
import { useFlowStore } from '@/stores/flowStore'

let flow: ReturnType<typeof useFlowStore>
let wrapper: VueWrapper<any> | null = null
let held: Record<string, Record<string, unknown>> = {}
let found: Record<string, unknown[]> = {}

const finding = (name: string, score: number, more: object = {}) =>
  ({ id: name, name, score, questionKey: 'encryption_in_transit', createdBy: 'SYSTEM', dispositionKind: null, ...more })
const edge = (id: string, label: string, source: string, target: string, dataItems = ['d1']) => ({ id, label, source, target, data: { dataItems } })

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  flow = useFlowStore()
  held = {
    F1: { encryption_in_transit: 'required', min_version: 'tls1_3', cipher_policy: 'weak_accepted' },
    F2: { encryption_in_transit: 'none' },
    F3: {},
    F4: { encryption_in_transit: 'optional' },
  }
  found = { F2: [finding('Cleartext', 7.5)], F4: [finding('Can be forced', 5)] }
  m.getDataFlowClass.mockImplementation(async ({ dataFlowId }: any) => (held[dataFlowId] ? connectionClass(`class-${dataFlowId}`) : undefined))
  m.getAttributesFromClassRelationship.mockImplementation(async ({ componentId }: any) => ({ ...held[componentId] }))
  m.getExposures.mockImplementation(async ({ elementId }: any) => found[elementId] ?? [])
  flow.$patch({
    modelId: 'M1',
    nodes: [node('P1', 'PROCESS', 'App'), node('S1', 'STORE', 'Ledger'), node('S2', 'STORE', 'Archive')] as any,
    edges: [
      edge('F1', 'Query', 'P1', 'S1'), edge('F2', 'Copy', 'P1', 'S2'), edge('F3', 'Backup', 'S1', 'S2'),
      edge('F4', 'Import', 'P1', 'S1'), edge('F9', 'Other', 'P1', 'S1', ['d2']),
    ] as any,
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const open = async (holderId = 'S1') => {
  wrapper = mount(ItemFlows, { props: { holderId, itemId: 'd1' }, global: { components: { VBtn: VBtnStub } }, attachTo: document.body })
  await flushPromises()
  return wrapper
}
const names = (w: VueWrapper) => w.findAll('.ifl-open').map(link => link.text())
const row = (w: VueWrapper, name: string) => w.findAll('.ifl-flow').find(item => item.find('.ifl-open').text() === name)!

describe('the flows of an item', () => {
  it('are those that carry it: the worst open finding first, then those with nothing recorded, then the rest', async () => {
    expect(names(await open())).toEqual(['Copy', 'Import', 'Backup', 'Query'])
  })

  it('say the answers that count by their titles, their ends, and which touch this holder', async () => {
    const w = await open()
    expect(row(w, 'Query').find('.ifl-ends').text()).toBe('App → Ledger')
    expect(row(w, 'Query').find('.ifl-answers').text()).toBe('Encryption in transit: Required · Minimum version: TLS 1.3')
    expect(row(w, 'Backup').find('.ifl-answers').text()).toBe('No connection answers')
    expect(row(w, 'Copy').find('.ifl-findings').text()).toBe('Cleartext')
    expect(w.findAll('.ifl-flow').map(item => item.find('.ifl-here').exists())).toEqual([false, true, true, true])
  })

  it('say a flow has no answers when all it holds is for questions not asked', async () => {
    held.F3 = { min_version: 'tls1_3' }
    const w = await open()
    expect(row(w, 'Backup').find('.ifl-answers').text()).toBe('No connection answers')
    expect(names(w)).toEqual(['Copy', 'Import', 'Backup', 'Query'])
  })

  it('count no finding that is decided, or that is about something else', async () => {
    found = {
      F2: [finding('Cleartext', 7.5, { dispositionKind: 'ACCEPTED' })],
      F4: [finding('Path logged', 9, { questionKey: 'path_logged' })],
      F1: [finding('By hand', 9, { questionKey: null })],
    }
    const w = await open()
    expect(names(w)).toEqual(['Backup', 'Copy', 'Import', 'Query'])
    expect(w.find('.ifl-findings').exists()).toBe(false)
  })

  it('say when no class was found, when its class asks nothing, and when a flow could not be read, with Try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    delete held.F3
    const plain = connectionClass()
    plain.template.uischema.elements = []
    m.getDataFlowClass.mockImplementation(async ({ dataFlowId }: any) =>
      (dataFlowId === 'F4' ? plain : held[dataFlowId] ? connectionClass() : undefined))
    let down = true
    m.getAttributesFromClassRelationship.mockImplementation(async ({ componentId }: any) => {
      if (componentId === 'F1' && down) throw new Error('down')
      return { ...held[componentId] }
    })
    const w = await open()
    expect(row(w, 'Backup').find('.ifl-answers').text()).toBe('Not assessed: no class found')
    expect(row(w, 'Import').find('.ifl-answers').text()).toBe('Its class asks no connection questions')
    expect(row(w, 'Query').text()).toContain('Could not be read')
    down = false
    await row(w, 'Query').find('.ifl-retry').trigger('click')
    await flushPromises()
    expect(row(w, 'Query').find('.ifl-answers').text()).toContain('Encryption in transit: Required')
  })

  it('say when a flow\'s findings could not be read, beside its answers, with Try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getExposures.mockImplementationOnce(async () => { throw new Error('down') })
    const w = await open()
    const failed = w.findAll('.ifl-flow').filter(item => item.text().includes('Its findings could not be read.'))
    expect(failed.map(item => item.find('.ifl-open').text())).toEqual(['Query'])
    expect(failed[0].find('.ifl-answers').text()).toContain('Encryption in transit: Required')
    await failed[0].find('.ifl-retry').trigger('click')
    await flushPromises()
    expect(w.text()).not.toContain('could not be read')
    expect(document.activeElement).toBe(row(w, 'Query').find('.ifl-open').element)
  })

  it('keep their places by name until all are read', async () => {
    const slow = deferred<unknown[]>()
    m.getExposures.mockImplementation(async ({ elementId }: any) => (elementId === 'F3' ? slow.promise : found[elementId] ?? []))
    const w = await open()
    expect(names(w)).toEqual(['Backup', 'Copy', 'Import', 'Query'])
    slow.resolve([])
    await flushPromises()
    expect(names(w)).toEqual(['Copy', 'Import', 'Backup', 'Query'])
  })

  it('read a flow again when its answers are saved while they are shown', async () => {
    const w = await open()
    held.F2 = { encryption_in_transit: 'required' }
    found.F2 = []
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
    await flow.setInstantiationAttributesWithStaleCount({ componentId: 'F2', classId: 'class-F2', attributes: {} })
    await flushPromises()
    expect(row(w, 'Copy').find('.ifl-answers').text()).toBe('Encryption in transit: Required')
    expect(row(w, 'Copy').find('.ifl-findings').exists()).toBe(false)
  })

  it('open the flow by its name, which says so', async () => {
    const w = await open()
    expect(row(w, 'Copy').find('.ifl-open').attributes('aria-label')).toBe('Copy: open its connection answers')
    await row(w, 'Copy').find('.ifl-open').trigger('click')
    expect(w.emitted('open-flow')).toEqual([['F2']])
  })

  it('read the findings again each time they are shown, and the answers only once', async () => {
    await open()
    wrapper?.unmount()
    found.F2 = [finding('Cleartext', 7.5, { dispositionKind: 'ACCEPTED' })]
    expect(names(await open())).toEqual(['Import', 'Backup', 'Copy', 'Query'])
    expect(m.getDataFlowClass).toHaveBeenCalledTimes(4)
  })

  it('say so when nothing carries the item', async () => {
    flow.$patch({ edges: [] as any })
    const w = await open()
    expect(w.text()).toContain('No flow carries this item.')
  })
})
