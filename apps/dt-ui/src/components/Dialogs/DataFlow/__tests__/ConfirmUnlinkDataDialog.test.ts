// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { watch } from 'vue'
import {
  m, CONTRIBUTIONS, LEVEL, MODE, NOTE, link, node, deferred, vuetifyStubs,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The confirm for removing data items from an element, and for deleting a data item, over the real stores: it lists
 * the values a removal deletes, waits for them while they are read, and says so when they could not be read.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import ConfirmUnlinkDataDialog from '../ConfirmUnlinkDataDialog.vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
/** What the platform holds; a holder read answers that holder's links. */
let server: unknown[] = []
let wrapper: VueWrapper | null = null

const open = async (links: unknown[]) => {
  server = links
  await store.ensure('M1')
  await flushPromises()
}

const mountDialog = async (props: Record<string, unknown>) => {
  wrapper = mount(ConfirmUnlinkDataDialog, {
    props: { show: true, ...props } as any,
    global: { components: vuetifyStubs },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const confirmButton = (w: VueWrapper) => w.find('.unlink-confirm')
const cancelButton = (w: VueWrapper) => w.find('.unlink-cancel')
const payments = () => flow.nodes[0] as any

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  server = []
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockImplementation(async (_model: string, holderId?: string) =>
    (holderId ? server.filter((l: any) => l.holderId === holderId) : server))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' },
      { id: 'd4', name: 'Keys' }, { id: 'd5', name: 'Notes' },
    ] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1', 'd2', 'd3', 'd4', 'd5']),
      node('S1', 'STORE', 'Ledger', ['d1']),
    ] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('while the values are read', () => {
  it('waits, with the confirm disabled and Cancel enabled, then lists what the read answers', async () => {
    // The model load, then the read the untick confirm starts as it opens, which supersedes the load.
    const load = deferred<unknown>()
    const values = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(load.promise).mockReturnValueOnce(values.promise)
    void store.ensure('M1')
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(m.getLinkValues).toHaveBeenCalledTimes(2)
    expect(w.text()).toContain('Checking recorded holding details…')
    expect(confirmButton(w).attributes('disabled')).toBeDefined()
    expect(cancelButton(w).attributes('disabled')).toBeUndefined()
    load.resolve([])
    await flushPromises()
    expect(w.text()).toContain('Checking recorded holding details…')
    values.resolve([link('P1', 'd1', { [LEVEL]: 'low' })])
    await flushPromises()
    expect(w.text()).not.toContain('Checking recorded holding details…')
    expect(w.text()).toContain('Level: Low')
    expect(confirmButton(w).attributes('disabled')).toBeUndefined()
    expect(confirmButton(w).text()).toBe('Remove and delete values')
  })

  it('starts the read when nothing was read yet', async () => {
    await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(m.getLinkValues).toHaveBeenCalledWith('M1')
  })

  it('reads the holder again when it opens, for values recorded since the model was read', async () => {
    await open([])
    m.getLinkValues.mockClear()
    server = [link('P1', 'd1', { [LEVEL]: 'high' })]
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(m.getLinkValues).toHaveBeenCalledWith('M1', 'P1')
    expect(w.text()).toContain('Level: High')
  })

  it('waits on its holder read alone, while the model stays read', async () => {
    await open([])
    const holder = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(holder.promise)
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(store.status).toBe('ready')
    expect(w.text()).toContain('Checking recorded holding details…')
    expect(confirmButton(w).attributes('disabled')).toBeDefined()
    holder.resolve([link('P1', 'd1', { [LEVEL]: 'low' })])
    await flushPromises()
    expect(w.text()).not.toContain('Checking recorded holding details…')
    expect(w.text()).toContain('Level: Low')
  })

  it('says the values could not be checked when its holder read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await open([])
    m.getLinkValues.mockRejectedValueOnce(new Error('down'))
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(store.status).toBe('error')
    expect(w.find('.unlink-failed').text()).toBe('Holding details could not be checked; removing it may delete recorded values')
    expect(confirmButton(w).attributes('disabled')).toBeUndefined()
  })

  it('names every item of a long untick while it waits', async () => {
    const load = deferred<unknown>()
    const values = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(load.promise).mockReturnValueOnce(values.promise)
    void store.ensure('M1')
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1', 'd2', 'd3', 'd4'] })
    expect(w.text()).toContain('Checking recorded holding details…')
    expect(w.findAll('.unlink-plain').map(item => item.text())).toEqual(['Card', 'Mail', 'Logs', 'Keys'])
  })

  it('names every item of a long untick when the read failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValue(new Error('down'))
    await store.ensure('M1')
    await flushPromises()
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1', 'd2', 'd3', 'd4'] })
    expect(w.find('.unlink-failed').text()).toBe('Holding details could not be checked; removing them may delete recorded values')
    expect(w.findAll('.unlink-plain').map(item => item.text())).toEqual(['Card', 'Mail', 'Logs', 'Keys'])
  })
})

describe('an untick', () => {
  it('names every item: those with values first, then the rest on one line, with a summary', async () => {
    await open([
      link('P1', 'd2', { [LEVEL]: 'low', [MODE]: 'on' }),
      link('P1', 'd4', { [LEVEL]: 'high' }),
    ])
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1', 'd2', 'd3', 'd4', 'd5'] })
    expect(w.find('.unlink-summary').text()).toBe('5 items; 2 have 3 recorded values')
    expect(w.findAll('.unlink-item').map(item => item.find('span').text())).toEqual(['Mail', 'Keys'])
    expect(w.findAll('.unlink-item')[0].findAll('.unlink-line').map(line => line.text())).toEqual(['Level: Low', 'Mode: On'])
    expect(w.find('.unlink-without').text()).toBe("'Card', 'Logs', 'Notes' · no recorded values")
    expect(w.find('.unlink-lead').text()).toBe('Removing them deletes their holding details here:')
    expect(w.text()).toContain('Re-ticking does not restore them.')
    expect(confirmButton(w).text()).toBe('Remove and delete values')
  })

  it('speaks of one item as it, and of several as them', async () => {
    await open([link('P1', 'd1', { [LEVEL]: 'low' })])
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(w.find('.unlink-lead').text()).toBe('Removing it deletes its holding details here:')
  })

  it("keeps today's wording when nothing is recorded, naming every item", async () => {
    await open([])
    const one = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(one.find('.unlink-question').text()).toBe("Remove data item 'Card' from this element?")
    expect(confirmButton(one).text()).toBe('Remove')
    one.unmount()
    const two = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1', 'd2'] })
    expect(two.find('.unlink-question').text()).toBe("Remove data items 'Card', 'Mail' from this element?")
    two.unmount()
    const four = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1', 'd2', 'd3', 'd4'] })
    expect(four.find('.unlink-question').text()).toBe('Remove these 4 data items from this element?')
    expect(four.findAll('.unlink-plain').map(item => item.text())).toEqual(['Card', 'Mail', 'Logs', 'Keys'])
  })

  it('lists the values of a module that is not loaded, even with no module contributing link fields', async () => {
    m.getLinkFieldContributions.mockResolvedValue([])
    await open([link('P1', 'd1', { [LEVEL]: 'low', [NOTE]: 'kept' })])
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(w.text()).toContain('2 values from a module that is not loaded or no longer declared')
    expect(confirmButton(w).text()).toBe('Remove and delete values')
  })

  it('says the values could not be checked when the read failed, and offers to try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValue(new Error('down'))
    await store.ensure('M1')
    await flushPromises()
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(w.find('.unlink-failed').text()).toBe('Holding details could not be checked; removing it may delete recorded values')
    expect(confirmButton(w).text()).toBe('Remove and delete values')
    expect(confirmButton(w).attributes('disabled')).toBeUndefined()
    const calls = m.getLinkValues.mock.calls.length
    const retry = w.findAll('button').find(button => button.text() === 'Try again')!
    await retry.trigger('click')
    await flushPromises()
    expect(m.getLinkValues.mock.calls.length).toBe(calls + 1)
  })

  it('reads nothing for a data flow, which records no values', async () => {
    const flowEdge = { id: 'F1', source: 'P1', target: 'S1', label: 'Pay', data: { dataItems: ['d1'] } }
    const w = await mountDialog({ mode: 'untick', holder: flowEdge, itemIds: ['d1'] })
    expect(m.getLinkValues).not.toHaveBeenCalled()
    expect(w.find('.unlink-question').text()).toBe("Remove data item 'Card' from this element?")
    expect(confirmButton(w).text()).toBe('Remove')
  })
})

describe('a data item delete', () => {
  it('lists the values on each element holding the item, by element', async () => {
    await open([
      link('P1', 'd1', { [LEVEL]: 'low' }),
      link('S1', 'd1', { [LEVEL]: 'high', [MODE]: 'on' }),
      link('B0', 'd1', { [MODE]: 'off' }),
      link('S1', 'd2', { [LEVEL]: 'high' }),
    ])
    const w = await mountDialog({ mode: 'delete', itemIds: ['d1'] })
    expect(w.find('.unlink-question').text()).toBe('Are you sure you want to delete this Data Item: Card?')
    expect(w.find('.unlink-summary').text()).toBe('4 recorded values on 3 elements')
    // The root first, then the editor's order, as the store lists holdings.
    expect(w.findAll('.unlink-holder').map(group => group.find('span').text())).toEqual(['Root', 'Payments', 'Ledger'])
    expect(confirmButton(w).text()).toBe('Delete item and values')
  })

  it('reads Delete when the item has no values', async () => {
    await open([])
    const w = await mountDialog({ mode: 'delete', itemIds: ['d1'] })
    expect(confirmButton(w).text()).toBe('Delete')
  })

  it('reads the values again when it opens, for values recorded since the model was read', async () => {
    await open([])
    server = [link('S1', 'd1', { [LEVEL]: 'high' })]
    const w = await mountDialog({ mode: 'delete', itemIds: ['d1'] })
    expect(w.findAll('.unlink-holder').map(group => group.find('span').text())).toEqual(['Ledger'])
    expect(w.find('.unlink-lead').text()).toBe('Deleting it deletes its holding details on every holder:')
    expect(confirmButton(w).text()).toBe('Delete item and values')
  })

  it('reads the holders of the item again, one by one, and keeps the values ready meanwhile', async () => {
    await open([link('S1', 'd1', { [LEVEL]: 'high' })])
    m.getLinkValues.mockClear()
    const statuses: string[] = []
    const stop = watch(() => store.status, status => { statuses.push(status) })
    server = [link('S1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd1', { [MODE]: 'on' })]

    const w = await mountDialog({ mode: 'delete', itemIds: ['d1'] })
    stop()

    expect(m.getLinkValues.mock.calls.map(call => call[1]).sort()).toEqual(['P1', 'S1'])
    expect(statuses).not.toContain('loading')
    expect(w.findAll('.unlink-holder').map(group => group.find('span').text())).toEqual(['Payments', 'Ledger'])
  })

  it('reads the model once, not once per holder, when the values were not read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('down'))
    await store.ensure('M1')
    await flushPromises()
    expect(store.status).toBe('error')
    m.getLinkValues.mockClear()
    server = [link('S1', 'd1', { [LEVEL]: 'high' })]

    const w = await mountDialog({ mode: 'delete', itemIds: ['d1'] })

    expect(m.getLinkValues.mock.calls.map(call => call[1])).toEqual([undefined])
    expect(w.findAll('.unlink-holder').map(group => group.find('span').text())).toEqual(['Ledger'])
  })

  it('says deleting it may delete values when the read failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValue(new Error('down'))
    await store.ensure('M1')
    await flushPromises()
    const w = await mountDialog({ mode: 'delete', itemIds: ['d1'] })
    expect(w.find('.unlink-failed').text()).toBe('Holding details could not be checked; deleting it may delete recorded values')
    expect(confirmButton(w).text()).toBe('Delete item and values')
  })
})

describe('the dialog itself', () => {
  it('announces only its status line, politely', async () => {
    await open([link('P1', 'd1', { [LEVEL]: 'low' }), link('P1', 'd2', { [LEVEL]: 'low' })])
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1', 'd2'] })
    expect(w.find('.unlink-body').attributes('aria-live')).toBeUndefined()
    const status = w.find('.unlink-status')
    expect(status.attributes('aria-live')).toBe('polite')
    expect(status.find('.unlink-summary').exists()).toBe(true)
    expect(status.find('.unlink-list').exists()).toBe(false)
    expect(w.findAll('[aria-live]')).toHaveLength(1)
  })

  it('starts on Cancel, and reports either choice', async () => {
    await open([])
    const w = await mountDialog({ mode: 'untick', holder: payments(), itemIds: ['d1'] })
    expect(document.activeElement).toBe(cancelButton(w).element)
    await cancelButton(w).trigger('click')
    expect(w.emitted('canceled')).toHaveLength(1)
    await confirmButton(w).trigger('click')
    expect(w.emitted('confirmed')).toHaveLength(1)
  })
})
