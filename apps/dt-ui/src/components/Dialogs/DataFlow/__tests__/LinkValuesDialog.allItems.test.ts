// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  m, link, node, dialogStubs, datePlugin, choose, pickValue, SAMPLE_CONTRIBUTIONS, COVER, STRENGTH, PLACE, SPARE,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * All of one holder's items answered at once, in its own holdings dialog, over the real stores: the row above the items,
 * what it says, a fill and a replace that only change the unsaved edits, their Undo, and the review before they are saved.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/components/Dialogs/DataFlow/DataItemEditor.vue', async () =>
  ({ default: (await import('@/components/DataFlow/__tests__/dataItemEditorStub')).DataItemEditorStub }))

import LinkValuesDialog from '../LinkValuesDialog.vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let wrapper: VueWrapper<any> | null = null

const LINKS = () => [
  link('S1', 'd1', { [COVER]: 'inner', [STRENGTH]: 'strong', [PLACE]: 'far' }),
  link('S1', 'd2', { [COVER]: 'outer', [SPARE]: 'closed' }),
]

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue(SAMPLE_CONTRIBUTIONS)
  m.getLinkItemFieldValues.mockResolvedValue({ fields: [], items: [] })
  m.getAttributesFromClassRelationship.mockResolvedValue({})
  m.setLinkValues.mockImplementation(async (_model: string, links: any[]) => ({ written: links.length, refused: [], unsent: [] }))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: ['Card', 'Mail', 'Logs', 'Keys'].map((name, i) => ({ id: `d${i + 1}`, name })) as any,
    nodes: [node('S1', 'STORE', 'Ledger', ['d1', 'd2', 'd3', 'd4']), node('P1', 'PROCESS', 'App', ['d1'])] as any,
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const open = async (links: unknown[] = LINKS(), holderId = 'S1') => {
  m.getLinkValues.mockResolvedValue(links)
  await useLinkValuesStore().ensure('M1')
  const w: VueWrapper<any> = mount(LinkValuesDialog, {
    props: { holder: flow.nodes.find(n => n.id === holderId), opener: 'expand' } as any,
    global: { components: dialogStubs, plugins: [datePlugin] },
    attachTo: document.body,
  })
  wrapper = w
  await flushPromises()
  return w
}
const openAll = async (links?: unknown[]) => {
  const w = await open(links)
  await w.find('.lv-master-all').trigger('click')
  await flushPromises()
  return w
}
const click = async (w: VueWrapper, selector: string) => {
  await w.find(selector).trigger('click')
  await flushPromises()
}
const value = (key: string) => `select.hap-value[data-key="${key}"]`
const summaries = (w: VueWrapper) => w.findAll('.hap-summary').map(line => line.text())
const sent = () => Object.fromEntries((m.setLinkValues.mock.calls.at(-1)?.[1] ?? []).map((l: any) => [l.dataItemId, l.values]))

describe('the row for all items', () => {
  it('stands above the items, says how many, and opens its own pane', async () => {
    const w = await open()
    const all = w.find('.lv-master-all')
    expect(all.text()).toContain('All 4 items')
    expect(all.attributes('aria-current')).toBeUndefined()
    await all.trigger('click')
    await flushPromises()
    expect(w.find('.lv-master-all').attributes('aria-current')).toBe('true')
    expect(w.find('.lv-master-item[aria-current]').exists()).toBe(false)
    expect(summaries(w)).toEqual([
      'Cover: Mixed: Inner 1 · Outer 1 · not recorded 2',
      'Strength, asked on 2 items: Mixed: Strong 1 · not recorded 1',
      'Place, asked on 2 items: Mixed: Far 1 · not recorded 1',
      'Spare, asked on 1 item: Closed',
    ])
    expect(w.find('.hap-note').text()).toBe('These fill in each item below. Nothing is kept on the store itself.')
    await click(w, '.lv-master-item[data-item-id="d1"]')
    expect(w.find('.hap').exists()).toBe(false)
    expect(w.find('.lv-master-all').attributes('aria-current')).toBeUndefined()
  })

  it('is left out for a holder of one item', async () => {
    const w = await open([], 'P1')
    expect(w.find('.lv-master-all').exists()).toBe(false)
  })
})

describe('a fill and a replace', () => {
  it('fill the empty ones alone, as unsaved edits, and one Undo takes them back', async () => {
    const w = await openAll()
    expect(w.find('.hap-fill').attributes('disabled')).toBeDefined()
    await pickValue(w, value(COVER), 'inner')
    await pickValue(w, value(STRENGTH), 'strong')
    expect(w.find('.hap-fill').text()).toBe('Fill the 2 empty ones')
    await click(w, '.hap-fill')
    expect(summaries(w)[0]).toBe('Cover: Mixed: Inner 3 · Outer 1')
    expect(w.find('.lv-status').text()).toBe('Cover filled on 2 items, not saved')
    expect(document.activeElement).toBe(w.find('.lv-status').element)
    expect(m.setLinkValues).not.toHaveBeenCalled()
    await click(w, '.lv-undo')
    expect(summaries(w)[0]).toBe('Cover: Mixed: Inner 1 · Outer 1 · not recorded 2')
    expect(w.find('.lv-undo').exists()).toBe(false)
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
  })

  it('replace the different ones by a button that names them, after saying what goes', async () => {
    const w = await openAll()
    expect(w.find('.hap-replace').exists()).toBe(false)
    await pickValue(w, value(COVER), 'absent')
    expect(w.find('.hap-replace').text()).toBe('Replace 2 that differ: Card, Mail')
    expect(w.find('.hap-cleared').text()).toBe('Replacing clears Strength on 1 item, Place on 1 item, Spare on 1 item')
    await click(w, '.hap-replace')
    expect(summaries(w)).toEqual(['Cover: Mixed: Not kept 2 · not recorded 2'])
    expect(w.find('.lv-status').text()).toBe('Cover replaced on 2 items, not saved')
  })

  it('name three and count the rest, all of them in the button\'s description', async () => {
    const w = await openAll(['d1', 'd2', 'd3', 'd4'].map(id => link('S1', id, { [COVER]: 'none' })))
    await pickValue(w, value(COVER), 'absent')
    expect(w.find('.hap-replace').text()).toBe('Replace 4 that differ: Card, Mail, Logs and 1 more')
    // Its name is what it shows, so it can be asked for by it.
    expect(w.find('.hap-replace').attributes('aria-label')).toBeUndefined()
    const described = w.find('.hap-replace').attributes('aria-describedby')!.split(' ').map(id => document.getElementById(id)?.textContent)
    expect(described).toContain('Card, Mail, Logs, Keys')
  })

  it('end their Undo with the next edit of an item, and with a deleted item, whose edits never come back', async () => {
    const w = await openAll()
    await pickValue(w, value(COVER), 'absent')
    await click(w, '.hap-fill')
    await click(w, '.lv-master-item[data-item-id="d1"]')
    await choose(w, COVER, 'None')
    expect(w.find('.lv-undo').exists()).toBe(false)
    await click(w, '.lv-master-all')
    await pickValue(w, value(COVER), 'outer')
    await click(w, '.hap-replace')
    expect(w.find('.lv-undo').exists()).toBe(true)
    const editor = w.findComponent({ name: 'DataItemEditor' })
    editor.vm.$emit('deleting', 'd3')
    flow.$patch({ dataItems: flow.dataItems.filter((item: any) => item.id !== 'd3') as any })
    editor.vm.$emit('deleted', 'd3')
    await flushPromises()
    expect(w.find('.lv-undo').exists()).toBe(false)
  })

  it('say that they were undone', async () => {
    const w = await openAll()
    await pickValue(w, value(COVER), 'absent')
    await click(w, '.hap-fill')
    await click(w, '.lv-undo')
    expect(w.find('.lv-status').text()).toBe('Undone')
    expect(document.activeElement).toBe(w.find('.lv-status').element)
  })

  it('keep the pane and the chosen answers through a read of the values again', async () => {
    const w = await openAll()
    await pickValue(w, value(COVER), 'absent')
    m.getLinkValues.mockRejectedValueOnce(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await useLinkValuesStore().reload()
    await flushPromises()
    expect(w.find('.hap').exists()).toBe(false)
    await useLinkValuesStore().reload()
    await flushPromises()
    expect(w.find('.hap').exists()).toBe(true)
    expect(w.find('.hap-replace').exists()).toBe(true)
  })
})

describe('the save after a fill', () => {
  const filled = async () => {
    const w = await openAll()
    await pickValue(w, value(COVER), 'absent')
    await click(w, '.hap-fill')
    return w
  }
  const review = (w: VueWrapper) => w.findAll('.lvr-group-toggle').map(group => group.text())

  it('lists every change first; Back keeps them, Save writes them', async () => {
    const w = await filled()
    await click(w, '.lv-save')
    expect(m.setLinkValues).not.toHaveBeenCalled()
    expect(review(w)).toEqual(['Cover: Not recorded → Not kept · 2 holdings'])
    await click(w, '.lvr-back')
    expect(review(w)).toEqual([])
    expect(document.activeElement).toBe(w.find('.lv-save').element)
    await click(w, '.lv-save')
    await click(w, '.lvr-save')
    expect(sent()).toEqual({ d3: { [COVER]: 'absent' }, d4: { [COVER]: 'absent' } })
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
  })

  it('leaves no answer chosen in the row once saved, nor after Revert, so nothing reads as pending', async () => {
    const chosen = (w: VueWrapper<any>) => w.findComponent({ name: 'HolderAnswersPane' }).props('chosen')
    const w = await filled()
    await pickValue(w, value(COVER), 'outer')
    expect(w.find('.hap-replace').exists()).toBe(true)
    await click(w, '.lv-save')
    await click(w, '.lvr-save')
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
    expect(chosen(w)).toEqual({})
    expect(w.find('.hap-replace').exists()).toBe(false)
    expect(w.find('.hap-fill').attributes('disabled')).toBeDefined()
    await pickValue(w, value(COVER), 'inner')
    await click(w, '.hap-fill')
    await pickValue(w, value(COVER), 'outer')
    await click(w, '.lv-revert')
    expect(chosen(w)).toEqual({})
    expect(w.find('.hap-replace').exists()).toBe(false)
  })

  it('keeps the current answer of one item from the list, and closes it when nothing is left', async () => {
    const w = await filled()
    await click(w, '.lv-save')
    await click(w, '.lvr-group-toggle')
    await click(w, '.lvr-keep')
    expect(review(w)).toEqual(['Cover: Not recorded → Not kept · 1 holding'])
    await click(w, '.lvr-keep')
    expect(review(w)).toEqual([])
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
  })

  it('goes through the list from the close prompt too, and closes once written', async () => {
    const w = await filled()
    await click(w, '.lv-close')
    const button = w.findAll('button').find(b => b.text() === 'Review and save…')!
    await button.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    await click(w, '.lvr-save')
    expect(Object.keys(sent())).toEqual(['d3', 'd4'])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('keeps the changes and puts focus on Save when it could not reach the platform', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = await filled()
    m.setLinkValues.mockRejectedValueOnce(new Error('down'))
    await click(w, '.lv-save')
    await click(w, '.lvr-save')
    expect(w.find('.lv-error').text()).not.toBe('')
    expect(w.find('.lv-title-dirty').exists()).toBe(true)
    expect(document.activeElement).toBe(w.find('.lv-save').element)
  })

  it('drops a close that waited on the list with Back: a later save does not close', async () => {
    const w = await filled()
    await click(w, '.lv-close')
    await w.findAll('button').find(b => b.text() === 'Review and save…')!.trigger('click')
    await flushPromises()
    await click(w, '.lvr-back')
    await click(w, '.lv-save')
    await click(w, '.lvr-save')
    expect(w.emitted('close')).toBeUndefined()
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
  })

  it('does not close or ask under the open list', async () => {
    const w = await filled()
    await click(w, '.lv-save')
    w.findAllComponents({ name: 'VDialog' })[0].vm.$emit('click:outside')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).not.toContain('Unsaved changes to holding details')
    expect(review(w)).toHaveLength(1)
  })

  it('is one click for one item, and lists first for two, however they were edited', async () => {
    const w = await filled()
    await click(w, '.lv-undo')
    await click(w, '.lv-master-item[data-item-id="d3"]')
    await choose(w, COVER, 'Not kept')
    await click(w, '.lv-save')
    expect(sent()).toEqual({ d3: { [COVER]: 'absent' } })
    m.setLinkValues.mockClear()
    for (const id of ['d1', 'd4']) {
      await click(w, `.lv-master-item[data-item-id="${id}"]`)
      await choose(w, COVER, 'None')
    }
    await click(w, '.lv-save')
    expect(m.setLinkValues).not.toHaveBeenCalled()
    expect(review(w).length).toBeGreaterThan(0)
  })
})
