// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick, onMounted, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import {
  m, example, LEVEL, MODE, link, node, deferred, dialogStubs, rich,
  RICH_CONTRIBUTIONS, RICH_STATE, RICH_REASON, RICH_REASON_CODE,
  input, choose, type, button, datePlugin, field, HiddenFirstFieldStub,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The expanded view of one holder's link values, over the real stores: the ticked items beside the detail of one,
 * a buffer of edits saved in one request, and the way out when not everything is saved.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/components/Dialogs/DataFlow/DataItemEditor.vue', async () =>
  ({ default: (await import('@/components/DataFlow/__tests__/dataItemEditorStub')).DataItemEditorStub }))

import LinkValuesDialog from '../LinkValuesDialog.vue'
import { editorState, resetEditor } from '@/components/DataFlow/__tests__/dataItemEditorStub'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let wrapper: VueWrapper<any> | null = null
/** What the platform holds; a save writes into it, and a read answers from it. */
let server: any[] = []

/** The platform's write: each link's values merged in, a null clearing its key. */
const write = (links: { holderId: string, dataItemId: string, values: Record<string, unknown> }[]) => {
  for (const entry of links) {
    let held = server.find(l => l.holderId === entry.holderId && l.dataItemId === entry.dataItemId)
    if (!held) {
      held = link(entry.holderId, entry.dataItemId, {})
      server.push(held)
    }
    for (const [key, value] of Object.entries(entry.values)) {
      if (value === null) delete held.values[key]
      else held.values[key] = value
    }
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  resetEditor()
  server = []
  m.deleteDataItem.mockResolvedValue(true)
  m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
  m.getLinkValues.mockImplementation(async (_model: string, holderId?: string) =>
    JSON.parse(JSON.stringify(holderId ? server.filter(l => l.holderId === holderId) : server)))
  m.setLinkValues.mockImplementation(async (_model: string, links: any[]) => {
    write(links)
    return { written: links.length, refused: [], unsent: [] }
  })
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card', description: 'Card numbers, in full, as the card network sends them' },
      { id: 'd2', name: 'Mail', description: '' },
      { id: 'd3', name: 'Logs', description: '' },
    ] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1', 'd2', 'gone']),
      node('P3', 'PROCESS', 'Batch', ['d1', 'd2', 'd3']),
      node('E1', 'EXTERNAL_ENTITY', 'Bank', []),
    ] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.useRealTimers()
})

const mountDialog = async (links: any[], props: Record<string, unknown> = {}, plugins: any[] = []) => {
  server = links
  await store.ensure('M1')
  await flushPromises()
  const holder = flow.nodes.find(n => n.id === (props.holderId ?? 'P1'))
  const w: VueWrapper<any> = mount(LinkValuesDialog, {
    props: { holder, opener: 'expand', ...props } as any,
    global: { components: dialogStubs, plugins: [datePlugin, ...plugins] },
    attachTo: document.body,
  })
  wrapper = w
  await flushPromises()
  return w
}

const dialog = (w: VueWrapper) => w.findAll('[role="dialog"]')[0]
const items = (w: VueWrapper) => w.findAll('.lv-master-item')
const itemOf = (w: VueWrapper, id: string) => w.find(`.lv-master-item[data-item-id="${id}"]`)
const listed = (w: VueWrapper) => items(w).map(i => i.attributes('data-item-id'))
const pick = async (w: VueWrapper, id: string) => {
  await itemOf(w, id).trigger('click')
  await flushPromises()
}
/** Saves, through the list of changes that a save of more than one item shows first. */
const save = async (w: VueWrapper) => {
  await w.find('.lv-save').trigger('click')
  await flushPromises()
  if (!w.find('.lvr-save').exists()) return
  await w.find('.lvr-save').trigger('click')
  await flushPromises()
}
const closeX = async (w: VueWrapper) => {
  await w.find('.lv-close').trigger('click')
  await flushPromises()
}
const sent = () => m.setLinkValues.mock.calls.map(call => call[1])
const dirtyTitle = (w: VueWrapper) => w.find('.lv-title-dirty').exists()

describe('the master list', () => {
  it('lists the ticked items of the model, each with its name, description and what is recorded', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low' })])
    expect(listed(w)).toEqual(['d1', 'd2'])
    expect(itemOf(w, 'd1').find('.lv-master-name').text()).toBe('Card')
    // Not shown, but still read with the item.
    expect(itemOf(w, 'd1').find('.lv-master-description').text()).toBe('Card numbers, in full, as the card network sends them')
    expect(itemOf(w, 'd1').find('.lv-master-description').classes()).toContain('d-sr-only')
    expect(itemOf(w, 'd1').attributes('aria-describedby')!.split(' '))
      .toContain(itemOf(w, 'd1').find('.lv-master-description').attributes('id'))
    expect(itemOf(w, 'd1').find('.lv-master-summary').text()).toBe('Level: Low')
    expect(itemOf(w, 'd2').find('.lv-master-summary').text()).toBe('Nothing recorded')
  })

  it('marks changed, unsaved, disagreeing and not recorded items, rings the gaps, and counts the disagreeing', async () => {
    const w = await mountDialog([
      link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' }),
      { ...link('P1', 'd2', { [LEVEL]: 'low', [MODE]: 'on' }), conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } }, edgeCount: 2 },
    ])
    expect(w.find('.lv-disagree-count').text()).toBe('Values disagree · 1')
    expect(w.find('.lv-filters').find('.lv-disagree-count').exists()).toBe(false)
    expect(itemOf(w, 'd2').find('.lv-mark-disagree').text()).toBe('Values disagree')
    expect(itemOf(w, 'd1').find('.lv-mark-disagree').exists()).toBe(false)
    await type(w, LEVEL, 'high')
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(true)
    expect(w.find('.lv-title-dirty').exists()).toBe(true)
  })

  it('names each item by its name and its marks, and describes it by what is recorded', async () => {
    const w = await mountDialog([
      link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' }),
      { ...link('P1', 'd2', { [LEVEL]: 'low', [MODE]: 'on' }), conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } }, edgeCount: 2 },
    ])
    await type(w, LEVEL, 'high')
    expect(itemOf(w, 'd1').attributes('aria-label')).toBe('Card, Unsaved changes')
    expect(itemOf(w, 'd2').attributes('aria-label')).toBe('Mail, Values disagree')
    const summary = itemOf(w, 'd2').find('.lv-master-summary')
    expect(itemOf(w, 'd2').attributes('aria-describedby')).toBe(summary.attributes('id'))
    expect(itemOf(w, 'd1').attributes('aria-describedby')!.split(' '))
      .toContain(itemOf(w, 'd1').find('.lv-master-summary').attributes('id'))
  })

  it('rings an item that is a gap on this holder, apart from one only not recorded', async () => {
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }, { prefix: 'rich', contribution: rich }])
    const w = await mountDialog([link('P3', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })], { holderId: 'P3' })
    // d1: the example module's columns are recorded; the rich module's are not, and Process is no gap for it.
    expect(itemOf(w, 'd1').find('.lv-mark-ring').exists()).toBe(false)
    expect(itemOf(w, 'd1').find('.lv-mark-unrecorded').exists()).toBe(true)
    expect(itemOf(w, 'd2').find('.lv-mark-ring').exists()).toBe(true)
  })

  it("counts more items under its Not recorded filter than the Data tab counts as gaps, on a holder that is no gap for a module", async () => {
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }, { prefix: 'rich', contribution: rich }])
    const w = await mountDialog([
      link('P3', 'd1', { [LEVEL]: 'low', [MODE]: 'on' }),
      link('P3', 'd2', { [LEVEL]: 'low', [MODE]: 'on' }),
    ], { holderId: 'P3' })
    const p3 = flow.nodes.find(n => n.id === 'P3') as any
    expect(store.gapItemIds(p3, ['d1', 'd2', 'd3'])).toEqual(['d3'])
    expect(w.find('.lv-filter-nr').text()).toBe('Not recorded · 3')
    expect(w.find('.lv-filter-all').text()).toBe('All · 3')
  })

  it('says how to start when the holder holds no data items', async () => {
    const w = await mountDialog([], { holderId: 'E1' })
    expect(w.find('.lv-empty').text()).toBe('Bank holds no data items yet. Tick them in the Data tab.')
  })
})

describe('the Not recorded filter', () => {
  it('lists the items not recorded, and says so when none is left', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })], { initialFilter: 'not-recorded' })
    expect(w.find('.lv-filter-nr').attributes('aria-pressed')).toBe('true')
    expect(listed(w)).toEqual(['d2'])
    server = [link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' }), link('P1', 'd2', { [LEVEL]: 'low', [MODE]: 'on' })]
    await store.reload()
    await flushPromises()
    expect(w.find('.lv-empty').text()).toBe('Nothing left to record')
  })

  it('keeps an item edited and saved under it listed until the filter is chosen again', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })], { initialFilter: 'not-recorded' })
    await type(w, LEVEL, 'low')
    await type(w, MODE, 'on')
    await save(w)
    // The save's own read now has d2 recorded.
    expect(store.unrecordedItemIds(flow.nodes[0] as any, ['d1', 'd2'])).toEqual([])
    expect(listed(w)).toEqual(['d2'])
    await w.find('.lv-filter-all').trigger('click')
    await w.find('.lv-filter-nr').trigger('click')
    await flushPromises()
    expect(listed(w)).toEqual([])
  })

  it('takes its list again when the model is read again', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })], { initialFilter: 'not-recorded' })
    await type(w, LEVEL, 'low')
    await type(w, MODE, 'on')
    await save(w)
    expect(listed(w)).toEqual(['d2'])
    await store.reload()
    await flushPromises()
    expect(listed(w)).toEqual([])
  })
})

describe('opening', () => {
  it('selects the item asked for, else the first', async () => {
    const w = await mountDialog([], { initialItemId: 'd2' })
    expect(itemOf(w, 'd2').attributes('aria-current')).toBe('true')
    w.unmount()
    wrapper = null
    const other = await mountDialog([], { initialItemId: 'nope' })
    expect(itemOf(other, 'd1').attributes('aria-current')).toBe('true')
  })

  it("from a cell, puts focus in that cell's field", async () => {
    await mountDialog([], { opener: 'cell', initialItemId: 'd2', initialKey: MODE })
    expect(document.activeElement).toBe(input(wrapper!, MODE).element)
  })

  it('from the not recorded button, puts focus in the first field not recorded', async () => {
    await mountDialog([link('P1', 'd1', { [LEVEL]: 'low' })], { opener: 'gap', initialFilter: 'not-recorded' })
    expect(document.activeElement).toBe(input(wrapper!, MODE).element)
  })

  it("opened while the values are still loading, puts focus in the cell's field once they are read", async () => {
    const values = deferred<unknown[]>()
    m.getLinkValues.mockReturnValueOnce(values.promise)
    void store.ensure('M1')
    await flushPromises()
    expect(store.status).toBe('loading')
    wrapper = mount(LinkValuesDialog, {
      props: { holder: flow.nodes.find(n => n.id === 'P1'), opener: 'cell', initialItemId: 'd2', initialKey: MODE } as any,
      global: { components: dialogStubs, plugins: [datePlugin] },
      attachTo: document.body,
    })
    await flushPromises()
    values.resolve([])
    await flushPromises()
    expect(document.activeElement).toBe(input(wrapper, MODE).element)
  })

  it('from the maximise, puts focus on the selected item of the list', async () => {
    await mountDialog([], { opener: 'expand' })
    expect(document.activeElement).toBe(itemOf(wrapper!, 'd1').element)
  })

  it('asked for a question, puts focus in it, however it was opened; in the first one when it is not asked here', async () => {
    const w = await mountDialog([], { opener: 'expand', initialItemId: 'd2', initialKey: MODE })
    expect(itemOf(w, 'd2').attributes('aria-current')).toBe('true')
    expect(document.activeElement).toBe(input(w, MODE).element)
    w.unmount()
    wrapper = null
    await mountDialog([], { opener: 'expand', initialItemId: 'd2', initialKey: 'dtx_other_key' })
    expect(document.activeElement).toBe(input(wrapper!, LEVEL).element)
  })

  it('asked for a question, puts focus in it when the dialog shows its content late, with focus outside it before', async () => {
    // As Vuetify's dialog: its content comes after the mount, then afterEnter, and then it focuses its own container
    // unless focus is already inside it.
    const LateDialog = defineComponent({
      name: 'VDialog',
      props: { modelValue: { type: Boolean, default: false } },
      emits: ['afterEnter', 'update:modelValue'],
      setup (props, { slots, emit }) {
        const shown = ref(false)
        const container = ref<HTMLElement | null>(null)
        onMounted(() => setTimeout(async () => {
          shown.value = true
          await nextTick()
          emit('afterEnter')
          if (container.value && !container.value.contains(document.activeElement)) container.value.focus()
        }, 0))
        return () => props.modelValue && shown.value
          ? h('div', { class: 'stub-dialog', role: 'dialog', tabindex: -1, ref: container }, slots.default?.())
          : null
      },
    })
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    server = []
    await store.ensure('M1')
    await flushPromises()
    wrapper = mount(LinkValuesDialog, {
      props: { holder: flow.nodes.find(n => n.id === 'P1'), opener: 'expand', initialItemId: 'd2', initialKey: MODE } as any,
      global: { components: { ...dialogStubs, VDialog: LateDialog }, plugins: [datePlugin] },
      attachTo: document.body,
    })
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushPromises()
    opener.remove()
    expect(document.activeElement).toBe(input(wrapper, MODE).element)
  })

  it('asked for a question, puts focus in it once the values are read, after the dialog focused its own container', async () => {
    // As Vuetify's: the content in an overlay container, focused by the dialog after afterEnter.
    const OwnOverlay = defineComponent({
      name: 'VDialog',
      props: { modelValue: { type: Boolean, default: false } },
      emits: ['afterEnter', 'update:modelValue'],
      setup (props, { slots, emit }) {
        const container = ref<HTMLElement | null>(null)
        onMounted(() => setTimeout(async () => {
          await nextTick()
          emit('afterEnter')
          if (container.value && !container.value.contains(document.activeElement)) container.value.focus()
        }, 0))
        return () => props.modelValue
          ? h('div', { class: 'v-overlay-container' }, [
            h('div', { class: 'v-overlay__content', role: 'dialog', tabindex: -1, ref: container }, slots.default?.()),
          ])
          : null
      },
    })
    const values = deferred<unknown[]>()
    m.getLinkValues.mockReturnValueOnce(values.promise)
    void store.ensure('M1')
    await flushPromises()
    wrapper = mount(LinkValuesDialog, {
      props: { holder: flow.nodes.find(n => n.id === 'P1'), opener: 'expand', initialItemId: 'd2', initialKey: MODE } as any,
      global: { components: { ...dialogStubs, VDialog: OwnOverlay }, plugins: [datePlugin] },
      attachTo: document.body,
    })
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushPromises()
    expect(document.activeElement?.classList.contains('v-overlay__content')).toBe(true)
    values.resolve([])
    await flushPromises()
    expect(document.activeElement).toBe(input(wrapper, MODE).element)
  })

  it('asked for a question, puts focus in its own input, not in the hidden one a chosen value adds before it', async () => {
    server = [link('P1', 'd2', { [MODE]: 'on' })]
    await store.ensure('M1')
    await flushPromises()
    wrapper = mount(LinkValuesDialog, {
      props: { holder: flow.nodes.find(n => n.id === 'P1'), opener: 'expand', initialItemId: 'd2', initialKey: MODE } as any,
      global: { components: { ...dialogStubs, VTextField: HiddenFirstFieldStub }, plugins: [datePlugin] },
      attachTo: document.body,
    })
    await flushPromises()
    expect(field(wrapper, MODE).find('input[type="hidden"]').exists()).toBe(true)
    expect(document.activeElement).toBe(field(wrapper, MODE).find('input.stub-visible').element)
  })

  it('is named by its title', async () => {
    const w = await mountDialog([])
    const id = dialog(w).attributes('aria-labelledby')
    expect(document.getElementById(id!)?.textContent?.trim()).toBe('Holdings of Payments')
  })
})

describe('the list head', () => {
  it('says whose items these are and how many, over a labelled group of filters with their counts', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })])
    expect(w.find('.lv-master-head-title').text()).toBe('Data items Payments holds · 2')
    const group = w.find('.lv-filters')
    expect(group.attributes('role')).toBe('group')
    expect(group.classes()).toContain('lv-seg')
    expect(group.findAll('button').map(b => [b.text(), b.attributes('aria-pressed')]))
      .toEqual([['All · 2', 'true'], ['Not recorded · 1', 'false']])
  })
})

describe('Revert and the summary', () => {
  it('offers Revert only while something is unsaved, and puts focus on the item shown after it', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low' })])
    expect(w.find('.lv-revert').exists()).toBe(false)
    await type(w, LEVEL, 'high')
    expect(w.find('.lv-revert').exists()).toBe(true)
    await w.find('.lv-revert').trigger('click')
    await flushPromises()
    expect(w.find('.lv-revert').exists()).toBe(false)
    expect(document.activeElement).toBe(itemOf(w, 'd1').element)
  })

  it('names no field in a summary when only one field is enabled', async () => {
    const { alpha, KIND } = await import('@/components/DataFlow/__tests__/linkValuesHarness')
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'alpha', contribution: alpha }])
    flow.$patch({ nodes: [node('S1', 'STORE', 'Ledger', ['d1'])] as any })
    const w = await mountDialog([link('S1', 'd1', { [KIND]: 'a' })], { holderId: 'S1' })
    expect(itemOf(w, 'd1').find('.lv-master-summary').text()).toBe('A')
  })

  it('names a field that is not a column, beside the one column’s value it leaves unnamed', async () => {
    const { alpha, KIND } = await import('@/components/DataFlow/__tests__/linkValuesHarness')
    const NOTE = 'dtx_alpha_note'
    const mixed = { ...alpha, properties: { ...alpha.properties, [NOTE]: { type: 'string', title: 'Note' } } }
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'alpha', contribution: mixed }])
    flow.$patch({ nodes: [node('S1', 'STORE', 'Ledger', ['d1'])] as any })
    const w = await mountDialog([link('S1', 'd1', { [KIND]: 'a', [NOTE]: 'kept offsite' })], { holderId: 'S1' })
    expect(itemOf(w, 'd1').find('.lv-master-summary').text()).toBe('A · Note: kept offsite')
  })

  it('names the field in each line when more than one is enabled', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low' })])
    expect(itemOf(w, 'd1').find('.lv-master-summary').text()).toBe('Level: Low')
  })
})

describe('the list as edited', () => {
  it('shows an item’s summary and marks with its unsaved changes over the recorded values, with its dot', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })])
    await pick(w, 'd2')
    expect(itemOf(w, 'd2').find('.lv-mark-ring').exists()).toBe(true)
    await type(w, LEVEL, 'high')
    expect(itemOf(w, 'd2').find('.lv-master-summary').text()).toBe('Level: High')
    // Mode is still not recorded: the ring stays.
    expect(itemOf(w, 'd2').find('.lv-mark-ring').exists()).toBe(true)
    await type(w, MODE, 'on')
    expect(itemOf(w, 'd2').find('.lv-master-summary').text()).toBe('Level: High · Mode: On')
    expect(itemOf(w, 'd2').find('.lv-mark-ring').exists()).toBe(false)
    expect(itemOf(w, 'd2').find('.lv-mark-dirty').attributes('aria-hidden')).toBe('true')
    expect(itemOf(w, 'd2').attributes('aria-label')).toBe('Mail, Unsaved changes')
    expect(w.find('.lv-filter-nr').text()).toBe('Not recorded · 0')
    // A value cleared and not saved reads as not recorded.
    await pick(w, 'd1')
    await type(w, LEVEL, '')
    expect(itemOf(w, 'd1').find('.lv-master-summary').text()).toBe('Mode: On')
    expect(itemOf(w, 'd1').find('.lv-mark-ring').exists()).toBe(true)
  })
})

describe('the buffer', () => {
  it('is clean again when an edit is typed back', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low' })])
    await type(w, LEVEL, 'high')
    expect(w.find('.lv-save').attributes('disabled')).toBeUndefined()
    await type(w, LEVEL, 'low')
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(false)
    expect(w.find('.lv-save').attributes('disabled')).toBeDefined()
  })

  const disagreeing = () => [{ ...link('P1', 'd1', { [LEVEL]: 'low' }), conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } }, edgeCount: 2 }]

  it('keeps a heal to the shown value, and sends it', async () => {
    const w = await mountDialog(disagreeing())
    await button(w, 'Make them all Low')!.trigger('click')
    await flushPromises()
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(true)
    await save(w)
    expect(sent()).toEqual([[{ holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }]])
  })

  it('is clean when a healed key is typed back to the shown value', async () => {
    const w = await mountDialog(disagreeing())
    await button(w, 'Make them all Low')!.trigger('click')
    await flushPromises()
    await type(w, LEVEL, 'high')
    await type(w, LEVEL, 'low')
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(false)
  })

  it('drops a heal on Undo', async () => {
    const w = await mountDialog(disagreeing())
    await button(w, 'Make them all Low')!.trigger('click')
    await flushPromises()
    await button(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(false)
  })

  it('empties on Revert', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await w.find('.lv-revert').trigger('click')
    await flushPromises()
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
  })

  it('says how many items changed, politely', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await pick(w, 'd2')
    await type(w, MODE, 'on')
    expect(w.find('.lv-status').attributes('aria-live')).toBe('polite')
    expect(w.find('.lv-status').text()).toBe('2 items changed, not saved')
  })
})

describe('saving', () => {
  it('sends one request with only the changed keys of the changed links, and says it saved them', async () => {
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })])
    await type(w, LEVEL, 'high')
    await pick(w, 'd2')
    await type(w, MODE, 'off')
    await save(w)
    expect(sent()).toEqual([[
      { holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'high' } },
      { holderId: 'P1', dataItemId: 'd2', values: { [MODE]: 'off' } },
    ]])
    expect(w.find('.lv-status').text()).toBe('Saved 2 items')
    expect(w.find('.lv-title-dirty').exists()).toBe(false)
  })

  it('keeps the changes when nothing could be sent, and says so at once', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [], unsent: [0] })
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    expect(w.find('.lv-error').attributes('aria-live')).toBe('assertive')
    expect(w.find('.lv-error').text()).toBe('Could not save. Your changes are kept.')
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(true)
    expect(itemOf(w, 'd1').find('.lv-mark-notsaved').exists()).toBe(true)
  })

  it('says the same when the platform answers with an error, and logs its code', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [], unsent: [0], stopCode: 'TOO_MANY' })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    expect(w.find('.lv-error').text()).toBe('Could not save. Your changes are kept.')
    expect(logged.mock.calls.some(call => call.includes('TOO_MANY'))).toBe(true)
  })

  it('counts what was written itself, keeps the rest, and asks to save again for the unsent', async () => {
    // The platform's own count leaves unchanged links out: the dialog counts from the indexes.
    m.setLinkValues.mockResolvedValue({
      written: 7,
      refused: [{ index: 1, holderId: 'P3', dataItemId: 'd2', code: 'INVALID_VALUE', keys: [LEVEL] }],
      unsent: [2],
    })
    const w = await mountDialog([], { holderId: 'P3' })
    for (const id of ['d1', 'd2', 'd3']) {
      await pick(w, id)
      await type(w, LEVEL, `v${id}`)
    }
    await save(w)
    expect(w.find('.lv-error').text()).toBe('Saved 1 of 3; the rest were not saved. Save again to retry.')
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(false)
    expect(itemOf(w, 'd2').find('.lv-mark-notsaved').exists()).toBe(true)
    expect(itemOf(w, 'd3').find('.lv-mark-notsaved').exists()).toBe(true)
  })

  it('points to the marked items when the rest were refused, with no retry', async () => {
    m.setLinkValues.mockResolvedValue({
      written: 2,
      refused: [{ index: 1, holderId: 'P3', dataItemId: 'd2', code: 'INVALID_VALUE', keys: [LEVEL] }],
      unsent: [],
    })
    const w = await mountDialog([], { holderId: 'P3' })
    for (const id of ['d1', 'd2', 'd3']) {
      await pick(w, id)
      await type(w, LEVEL, `v${id}`)
    }
    await save(w)
    expect(w.find('.lv-error').text()).toBe('Saved 2 of 3; the rest were refused. See the marked items.')
  })

  it('takes no edit, close or second save while a save runs', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValue(answer.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    expect(input(w, LEVEL).attributes('disabled')).toBeDefined()
    await w.find('.lv-save').trigger('click')
    await dialog(w).trigger('keydown', { key: 'Escape' })
    await closeX(w)
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).not.toContain('Unsaved changes to holding details')
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
    expect(input(w, LEVEL).attributes('disabled')).toBeUndefined()
  })

  it('stops waiting after a minute, keeps the changes, and ignores a late answer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValue(answer.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    vi.advanceTimersByTime(59_999)
    await flushPromises()
    expect(input(w, LEVEL).attributes('disabled')).toBeDefined()
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(w.find('.lv-error').text()).toBe('The save did not finish in time. Your changes are kept; Save again to retry.')
    expect(input(w, LEVEL).attributes('disabled')).toBeUndefined()
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
    expect(w.find('.lv-title-dirty').exists()).toBe(true)
    expect(w.find('.lv-status').text()).not.toContain('Saved')
  })

  it('sends a save after the bound only once the unsettled one has settled', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(first.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    await type(w, LEVEL, 'low')
    await save(w)
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
    first.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
    expect(m.setLinkValues).toHaveBeenCalledTimes(2)
    expect(sent()[1]).toEqual([{ holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }])
  })

  it('says a save waits for the earlier one, not to save again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(first.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    await type(w, LEVEL, 'low')
    await save(w)
    expect(w.find('.lv-status').text()).toBe('Waiting for the earlier save to finish…')
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    expect(w.find('.lv-error').text()).toBe('Waiting for the earlier save to finish. Your changes are kept.')
    first.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
  })

  it.each([
    ['Revert', async (w: VueWrapper<any>) => { await w.find('.lv-revert').trigger('click') }],
    ['closing on Discard', async (w: VueWrapper<any>) => {
      await closeX(w)
      await button(w, 'Discard')!.trigger('click')
    }],
    ['unmounting', async (w: VueWrapper<any>) => {
      w.unmount()
      wrapper = null
    }],
  ])('sends nothing that waited behind an unsettled save after %s', async (_name, act) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(first.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    await type(w, LEVEL, 'low')
    await save(w)
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    await act(w)
    await flushPromises()
    first.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
  })

  it('guards a second save on its own, with the button not disabled', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValue(answer.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    w.find('.lv-save').element.removeAttribute('disabled')
    await w.find('.lv-save').trigger('click')
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
    // A second save would wait for the first, so it is counted once the first has settled.
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
  })

  it('points to the marks when nothing was written, some refused and some not sent', async () => {
    m.setLinkValues.mockResolvedValue({
      written: 0,
      refused: [{ index: 0, holderId: 'P3', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }],
      unsent: [1],
    })
    const w = await mountDialog([], { holderId: 'P3' })
    for (const id of ['d1', 'd2']) {
      await pick(w, id)
      await type(w, LEVEL, `v${id}`)
    }
    await save(w)
    expect(w.find('.lv-error').text()).toBe('Could not save. Your changes are kept. See the marked items.')
  })

  it('offers to discard an item the platform will never take, and keeps focus on the item', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'NO_LINK', keys: [] }], unsent: [] })
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    await w.find('.lv-discard-item').trigger('click')
    await flushPromises()
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(false)
    expect(itemOf(w, 'd1').find('.lv-mark-notsaved').exists()).toBe(false)
    expect(document.activeElement).toBe(itemOf(w, 'd1').element)
  })

  it("sends nothing that waited behind an unsettled save after an item's Discard", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const second = deferred<any>()
    m.setLinkValues
      .mockResolvedValueOnce({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'NO_LINK', keys: [] }], unsent: [] })
      .mockReturnValueOnce(second.promise)
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    await pick(w, 'd2')
    await type(w, LEVEL, 'low')
    await save(w)
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    await save(w)
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    await pick(w, 'd1')
    await w.find('.lv-discard-item').trigger('click')
    await flushPromises()
    second.resolve({ written: 2, refused: [], unsent: [] })
    await flushPromises()
    expect(m.setLinkValues).toHaveBeenCalledTimes(2)
  })

  it('takes a refusal away with the change it refused, and is clean when that was the only change', async () => {
    m.setLinkValues.mockResolvedValue({
      written: 0,
      refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'UNREGISTERED_KEY', keys: ['dtx_gone_a'] }],
      unsent: [],
    })
    const w = await mountDialog([link('P1', 'd1', { dtx_gone_a: 'y' })])
    await w.find('.lv-clear').trigger('click')
    await flushPromises()
    await save(w)
    expect(itemOf(w, 'd1').find('.lv-mark-notsaved').exists()).toBe(true)
    await w.find('.lv-drop-change').trigger('click')
    await flushPromises()
    expect(w.find('.lv-drop-change').exists()).toBe(false)
    expect(w.find('.lv-refusals-top').exists()).toBe(false)
    expect(itemOf(w, 'd1').find('.lv-mark-notsaved').exists()).toBe(false)
    expect(w.find('.lv-error').text()).toBe('')
    expect(dirtyTitle(w)).toBe(false)
  })

  it('keeps focus on the selected item after Revert', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    ;(w.find('.lv-revert').element as HTMLElement).focus()
    await w.find('.lv-revert').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(itemOf(w, 'd1').element)
  })
})

describe('while the values are not read', () => {
  it('says they are loading in both panes, with no counts, marks or empty lines, and takes no edit or save', async () => {
    const pending = deferred<any>()
    m.getLinkValues.mockReturnValue(pending.promise)
    void store.ensure('M1')
    await flushPromises()
    const w: VueWrapper<any> = mount(LinkValuesDialog, {
      props: { holder: flow.nodes[0], opener: 'expand' } as any,
      global: { components: dialogStubs, plugins: [datePlugin] },
      attachTo: document.body,
    })
    wrapper = w
    await flushPromises()
    expect(w.findAll('.lv-read-state').map(s => s.text())).toEqual(['Loading holding details…', 'Loading holding details…'])
    expect(w.find('.lv-filter-all').text()).toBe('All')
    expect(w.find('.lv-filter-nr').text()).toBe('Not recorded')
    expect(w.text()).not.toContain('Nothing left to record')
    expect(w.text()).not.toContain('Never recorded')
    expect(w.find('[data-field-key]').exists()).toBe(false)
    expect(w.find('.lv-save').attributes('disabled')).toBeDefined()
    pending.resolve([])
    await flushPromises()
    expect(w.find('.lv-read-state').exists()).toBe(false)
    expect(w.find('.lv-filter-nr').text()).toBe('Not recorded · 2')
  })

  it('says they could not be read, offers Try again, and keeps the changes', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await store.reload()
    await flushPromises()
    expect(w.findAll('.lv-read-state').map(s => s.text().replace('Try again', '').trim()))
      .toEqual(['Holding details could not be read', 'Holding details could not be read'])
    expect(w.find('.lv-save').attributes('disabled')).toBeDefined()
    expect(dirtyTitle(w)).toBe(true)
    await button(w, 'Try again')!.trigger('click')
    await flushPromises()
    expect(w.find('.lv-read-state').exists()).toBe(false)
    expect((input(w, LEVEL).element as HTMLInputElement).value).toBe('high')
    expect(w.find('.lv-save').attributes('disabled')).toBeUndefined()
  })

  it('shows a failed read after a save under the line that says it saved', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await save(w)
    expect(w.find('.lv-status').text()).toBe('Saved 1 item')
    expect(w.find('.lv-read-state').text()).toContain('Holding details could not be read')
  })

  /** A read again that is still running, or that failed; the first ends it when the case is done. */
  const reads: [string, string, () => Promise<() => void>][] = [
    ['still loading', 'Holding details are still loading', async () => {
      const pending = deferred<any>()
      m.getLinkValues.mockReturnValueOnce(pending.promise)
      void store.reload()
      await flushPromises()
      return () => pending.resolve([])
    }],
    ['could not be read', 'Holding details could not be read', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
      await store.reload()
      await flushPromises()
      return () => {}
    }],
  ]

  it.each(reads)('offers no Save & Close in the prompt while they are %s, and says why', async (_name, reason, unread) => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    const done = await unread()
    await closeX(w)
    const saveAndClose = button(w, 'Save & Close')!
    expect(saveAndClose.attributes('disabled')).toBeDefined()
    expect(w.find('.unsaved-save-reason').text()).toBe(reason)
    saveAndClose.element.removeAttribute('disabled')
    await saveAndClose.trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Unsaved changes to holding details')
    expect(m.setLinkValues).not.toHaveBeenCalled()
    expect(w.emitted('close')).toBeUndefined()
    done()
    await flushPromises()
  })

  it.each(reads)('offers no Revert while they are %s', async (_name, _reason, unread) => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    const done = await unread()
    expect(w.find('.lv-revert').attributes('disabled')).toBeDefined()
    done()
    await flushPromises()
  })

  it.each([
    ['still loading', '.lv-dialog-title'],
    ['could not be read', '.lv-retry'],
  ])('keeps focus in the dialog when a field goes because they are %s', async (name, target) => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    ;(input(w, LEVEL).element as HTMLElement).focus()
    const done = await reads.find(([n]) => n === name)![2]()
    expect(document.activeElement).toBe(w.find(target).element)
    done()
    await flushPromises()
  })
})

describe('closing', () => {
  it('leaves Back to the editor’s guard, not to the overlay', async () => {
    const w = await mountDialog([])
    expect(dialog(w).attributes('close-on-back')).toBe('false')
  })

  it('closes at once when clean, once however often it is asked', async () => {
    const w = await mountDialog([])
    expect(dialog(w).attributes('persistent')).toBe('false')
    await dialog(w).trigger('keydown', { key: 'Escape' })
    await dialog(w).trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
  })

  describe.each([
    ['an outside click', (w: VueWrapper<any>) => w.findComponent({ name: 'VDialog' }).vm.$emit('click:outside')],
    ['the overlay closing itself', (w: VueWrapper<any>) => w.findComponent({ name: 'VDialog' }).vm.$emit('update:modelValue', false)],
  ])('on %s', (_how, close) => {
    it('closes when clean', async () => {
      const w = await mountDialog([])
      close(w)
      await flushPromises()
      expect(w.emitted('close')).toHaveLength(1)
    })

    it('asks first while dirty', async () => {
      const w = await mountDialog([])
      await type(w, LEVEL, 'high')
      close(w)
      await flushPromises()
      expect(w.emitted('close')).toBeUndefined()
      expect(w.text()).toContain('Unsaved changes to holding details')
    })

    it('does nothing while a save runs', async () => {
      const answer = deferred<any>()
      m.setLinkValues.mockReturnValue(answer.promise)
      const w = await mountDialog([])
      await type(w, LEVEL, 'high')
      await save(w)
      close(w)
      await flushPromises()
      expect(w.emitted('close')).toBeUndefined()
      expect(w.text()).not.toContain('Unsaved changes to holding details')
      answer.resolve({ written: 1, refused: [], unsent: [] })
      await flushPromises()
    })
  })

  it('asks first while dirty, and Keep editing returns focus where it was', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    expect(dialog(w).attributes('persistent')).toBe('true')
    ;(input(w, LEVEL).element as HTMLInputElement).focus()
    await closeX(w)
    expect(w.text()).toContain('Unsaved changes to holding details')
    await button(w, 'Keep Editing')!.trigger('click')
    await flushPromises()
    expect(w.text()).not.toContain('Unsaved changes to holding details')
    expect(document.activeElement).toBe(input(w, LEVEL).element)
    expect(w.emitted('close')).toBeUndefined()
  })

  describe('a flow’s name', () => {
    const follow = async () => {
      flow.$patch({ edges: [{ id: 'F1', source: 'P1', target: 'P3', label: 'Query', data: { dataItems: ['d1'] } }] as any })
      const w = await mountDialog([])
      return { w, click: async () => { await w.find('.ifl-open').trigger('click'); await flushPromises() } }
    }

    it('is told to the owner, which closes the dialog', async () => {
      const { w, click } = await follow()
      await click()
      await click()
      expect(w.emitted('open-flow')).toEqual([['F1']])
      expect(w.emitted('close')).toBeUndefined()
      expect(w.emitted('leave')).toBeUndefined()
    })

    it('asks first while dirty; after Keep editing a plain close no longer follows it', async () => {
      const { w, click } = await follow()
      await type(w, LEVEL, 'high')
      await click()
      expect(w.emitted('open-flow')).toBeUndefined()
      await button(w, 'Keep Editing')!.trigger('click')
      await flushPromises()
      await closeX(w)
      await button(w, 'Discard')!.trigger('click')
      await flushPromises()
      expect(w.emitted('open-flow')).toBeUndefined()
      expect(w.emitted('close')).toHaveLength(1)
    })

    it('is followed after a save that wrote everything', async () => {
      const { w, click } = await follow()
      await type(w, LEVEL, 'high')
      await click()
      await button(w, 'Save & Close')!.trigger('click')
      await flushPromises()
      expect(m.setLinkValues).toHaveBeenCalledTimes(1)
      expect(w.emitted('open-flow')).toEqual([['F1']])
    })
  })

  it('closes on Discard', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await closeX(w)
    await button(w, 'Discard')!.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('closes on Save & Close once everything is written', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await closeX(w)
    await button(w, 'Save & Close')!.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('stays open on a refusal after Save & Close, keeps the changes, marks them, and focuses the refused field', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await closeX(w)
    await button(w, 'Save & Close')!.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).not.toContain('Unsaved changes to holding details')
    expect(itemOf(w, 'd1').find('.lv-mark-notsaved').exists()).toBe(true)
    expect(itemOf(w, 'd1').find('.lv-mark-dirty').exists()).toBe(true)
    expect((input(w, LEVEL).element as HTMLInputElement).value).toBe('high')
    expect(w.find(`[data-field-key="${LEVEL}"]`).attributes('data-refused')).toBe('true')
    expect(document.activeElement).toBe(input(w, LEVEL).element)
  })

  it('stays open after Save & Close when nothing could be sent', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [], unsent: [0] })
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await closeX(w)
    await button(w, 'Save & Close')!.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.find('.lv-error').text()).toBe('Could not save. Your changes are kept.')
  })

  it('returns focus where it was when Save & Close could not reach the platform', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.setLinkValues.mockRejectedValue(new Error('offline'))
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    ;(input(w, LEVEL).element as HTMLElement).focus()
    await closeX(w)
    // A click focuses the button it clicks; the prompt then goes, and its button with it.
    ;(button(w, 'Save & Close')!.element as HTMLElement).focus()
    await button(w, 'Save & Close')!.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(document.activeElement).toBe(input(w, LEVEL).element)
  })
})

describe('focus after a save', () => {
  it('puts focus on the selected item once everything is written', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    // A click focuses Save, which then turns disabled.
    ;(w.find('.lv-save').element as HTMLElement).focus()
    await save(w)
    expect(w.find('.lv-status').text()).toBe('Saved 1 item')
    expect(document.activeElement).toBe(itemOf(w, 'd1').element)
  })

  it('shows all items to reach a refused one the filter left out', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    const w = await mountDialog([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })])
    await type(w, LEVEL, 'high')
    await w.find('.lv-filter-nr').trigger('click')
    await flushPromises()
    expect(listed(w)).toEqual(['d2'])
    await save(w)
    expect(w.find('.lv-filter-all').attributes('aria-pressed')).toBe('true')
    expect(itemOf(w, 'd1').attributes('aria-current')).toBe('true')
    expect(document.activeElement).toBe(input(w, LEVEL).element)
  })

  it('clears the error once nothing is left to save', async () => {
    m.setLinkValues.mockResolvedValue({ written: 0, refused: [], unsent: [0] })
    const w = await mountDialog([])
    await type(w, LEVEL, 'high')
    await save(w)
    expect(w.find('.lv-error').text()).toBe('Could not save. Your changes are kept.')
    await type(w, LEVEL, '')
    expect(w.find('.lv-error').text()).toBe('')
  })
})

describe('a field shown only for some values', () => {
  const recorded = () => [link('P1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })]
  beforeEach(() => {
    m.getLinkFieldContributions.mockResolvedValue(RICH_CONTRIBUTIONS)
  })

  it('is clean after Revert, with no edit from before a hide coming back', async () => {
    const w = await mountDialog(recorded())
    await type(w, RICH_REASON, 'mine')
    await choose(w, RICH_STATE, 'On')
    expect(w.find(`[data-field-key="${RICH_REASON}"]`).exists()).toBe(false)
    await w.find('.lv-revert').trigger('click')
    await flushPromises()
    expect(dirtyTitle(w)).toBe(false)
    expect((input(w, RICH_REASON).element as HTMLInputElement).value).toBe('x')
  })

  it('drops the nulls of a hide when the field shows again after another item was opened', async () => {
    const w = await mountDialog(recorded())
    await choose(w, RICH_STATE, 'On')
    await pick(w, 'd2')
    await pick(w, 'd1')
    await choose(w, RICH_STATE, 'Skip')
    expect(dirtyTitle(w)).toBe(false)
    expect((input(w, RICH_REASON).element as HTMLInputElement).value).toBe('x')
  })
})

describe('the way back a link gave', () => {
  const BACK = { to: { name: 'analysisresults', query: { id: 'a1' } }, path: '/analysisresults?id=a1', title: 'Analysis Results' }
  const withRouter = async (props: Record<string, unknown> = {}) => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/dataflow', name: 'dataflow', component: {} },
        { path: '/analysisresults', name: 'analysisresults', component: {} },
      ],
    })
    await router.push('/dataflow?id=M1')
    const push = vi.spyOn(router, 'push')
    const w = await mountDialog([], { back: BACK, ...props }, [router])
    return { w, push }
  }
  const backButton = (w: VueWrapper) => w.find('.lv-back')
  const left = async (push: ReturnType<typeof vi.fn>) => {
    await flushPromises()
    return push.mock.calls.some(([to]) => (to as any)?.name === 'analysisresults')
  }

  it('shows no Back without one', async () => {
    const w = await mountDialog([])
    expect(backButton(w).exists()).toBe(false)
  })

  it('sits left of Close, says where it goes, and says it leaves the editor', async () => {
    const { w } = await withRouter()
    expect(backButton(w).text()).toBe('Back to Analysis Results')
    expect(backButton(w).attributes('prepend-icon')).toBe('mdi-arrow-left')
    expect(backButton(w).element.closest('[data-tooltip]')?.getAttribute('data-tooltip')).toBe('Leave the editor')
    const buttons = w.findAll('button').map(b => b.element)
    expect(buttons.indexOf(backButton(w).element as HTMLButtonElement)).toBeLessThan(buttons.indexOf(w.find('.lv-close').element as HTMLButtonElement))
  })

  it('closes and leaves at once when clean, saying it leaves before it closes', async () => {
    const order: string[] = []
    const { w, push } = await withRouter({ onLeave: () => order.push('leave'), onClose: () => order.push('close') })
    await backButton(w).trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(order).toEqual(['leave', 'close'])
    expect(await left(push)).toBe(true)
  })

  it('says nothing of a leave when it only closes, a Discard included', async () => {
    const { w } = await withRouter()
    await type(w, LEVEL, 'high')
    await closeX(w)
    await button(w, 'Discard')!.trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.emitted('leave')).toBeUndefined()
  })

  it('asks first while dirty; Discard closes and leaves', async () => {
    const { w, push } = await withRouter()
    await type(w, LEVEL, 'high')
    await backButton(w).trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Unsaved changes to holding details')
    expect(await left(push)).toBe(false)
    await button(w, 'Discard')!.trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(await left(push)).toBe(true)
  })

  it('leaves after a Save & Close that wrote everything', async () => {
    const { w, push } = await withRouter()
    await type(w, LEVEL, 'high')
    await backButton(w).trigger('click')
    await flushPromises()
    await button(w, 'Save & Close')!.trigger('click')
    expect(await left(push)).toBe(true)
  })

  it('stays after Keep editing or a refusal, and a later close does not leave', async () => {
    const { w, push } = await withRouter()
    await type(w, LEVEL, 'high')
    await backButton(w).trigger('click')
    await flushPromises()
    await button(w, 'Keep Editing')!.trigger('click')
    expect(await left(push)).toBe(false)
    m.setLinkValues.mockResolvedValueOnce({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    await backButton(w).trigger('click')
    await flushPromises()
    await button(w, 'Save & Close')!.trigger('click')
    expect(await left(push)).toBe(false)
    await button(w, 'Revert')?.trigger('click')
    await closeX(w)
    expect(await left(push)).toBe(false)
  })

  it('does nothing while a save runs, and a close after it does not leave', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValue(answer.promise)
    const { w, push } = await withRouter()
    await type(w, LEVEL, 'high')
    await save(w)
    await backButton(w).trigger('click')
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
    await closeX(w)
    expect(w.emitted('close')).toHaveLength(1)
    expect(await left(push)).toBe(false)
  })

  it('does not leave after a Back while saving, a save that left it dirty, and a Discard on close', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(answer.promise)
    const { w, push } = await withRouter()
    await type(w, LEVEL, 'high')
    await save(w)
    await backButton(w).trigger('click')
    answer.resolve({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    await flushPromises()
    await closeX(w)
    expect(w.text()).toContain('Unsaved changes to holding details')
    await button(w, 'Discard')!.trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(await left(push)).toBe(false)
  })
})

describe('the item\'s own fields', () => {
  const UNTIL = 'dtx_example_until'
  const FIELDS = [{ key: UNTIL, schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' }]
  beforeEach(() => {
    m.getLinkItemFieldValues.mockResolvedValue({ fields: FIELDS, items: [{ dataItemId: 'd1', classId: 'k1', values: { [UNTIL]: 2040 }, writable: true }] })
  })

  it('shows them read-only by the item, with Edit on the item', async () => {
    const w = await mountDialog([])
    const line = w.find('.lv-item-fields')
    expect(line.text()).toContain('Secret until: 2040')
    expect(line.find('input').exists()).toBe(false)
    expect(line.find('.lv-edit-item').text()).toBe('Edit on the item')
  })

})

describe('Edit on the item: the item\'s Data dialog, over the view', () => {
  const UNTIL = 'dtx_example_until'
  const FIELDS = [{ key: UNTIL, schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' }]
  beforeEach(() => {
    m.getLinkItemFieldValues.mockResolvedValue({
      fields: FIELDS,
      items: ['d1', 'd2'].map(dataItemId => ({ dataItemId, classId: 'k1', values: { [UNTIL]: 2040 }, writable: true })),
    })
  })
  const editOnItem = async (w: VueWrapper) => {
    await w.find('.lv-edit-item').trigger('click')
    await flushPromises()
  }
  const editor = () => document.querySelector<HTMLElement>('.editor-stub')
  const deleteInEditor = async () => {
    editor()!.querySelector<HTMLElement>('.editor-delete')!.click()
    await flushPromises()
  }
  const selectedId = (w: VueWrapper) => w.find('.lv-master-item[aria-current="true"]').attributes('data-item-id')

  it('opens the item\'s Data dialog over the view, which keeps its unsaved edits, filter and item, and asks nothing', async () => {
    const w = await mountDialog([])
    await pick(w, 'd2')
    await type(w, LEVEL, 'low')
    await editOnItem(w)
    expect(editorState.open).toEqual({ action: 'edit', itemId: 'd2' })
    expect(document.activeElement).toBe(editor())
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).not.toContain('Unsaved changes to holding details')
    expect(dirtyTitle(w)).toBe(true)
    expect(listed(w)).toEqual(['d1', 'd2'])
    expect(selectedId(w)).toBe('d2')
  })

  it('puts focus back on Edit on the item when the Data dialog closes', async () => {
    const w = await mountDialog([])
    await editOnItem(w)
    editor()!.querySelector<HTMLElement>('.editor-close')!.click()
    await flushPromises()
    expect(editorState.open).toBeNull()
    expect(document.activeElement).toBe(w.find('.lv-edit-item').element)
  })

  it('closes only the Data dialog on Esc in it: the view stays open', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'low')
    await editOnItem(w)
    editor()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(editorState.open).toBeNull()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).not.toContain('Unsaved changes to holding details')
    expect(dialog(w).exists()).toBe(true)
  })

  it('on a delete, takes the item from the list, drops its unsaved edits and says so once, with focus on the next item', async () => {
    const w = await mountDialog([])
    await type(w, LEVEL, 'low')
    await editOnItem(w)
    await deleteInEditor()
    expect(m.deleteDataItem).toHaveBeenCalledWith({ dataItemId: 'd1' })
    expect(listed(w)).toEqual(['d2'])
    expect(dirtyTitle(w)).toBe(false)
    expect(w.find('.lv-status').text()).toBe('Unsaved changes for Card were dropped with it')
    expect(selectedId(w)).toBe('d2')
    expect(document.activeElement).toBe(itemOf(w, 'd2').element)
  })

  it('ends the delete\'s line on the next edit, a Revert, an item\'s Discard or a filter', async () => {
    const said = (w: VueWrapper) => w.find('.lv-status').text()
    const items = flow.dataItems.map((item: { id: string }) => ({ ...item }))
    const deleteWithEdits = async () => {
      // Each round deletes Card from the store: it comes back first.
      flow.$patch({ dataItems: items.map((item: { id: string }) => ({ ...item })) as any })
      const w = await mountDialog([])
      await pick(w, 'd2')
      await type(w, LEVEL, 'high')
      await pick(w, 'd1')
      await type(w, LEVEL, 'low')
      await editOnItem(w)
      await deleteInEditor()
      expect(said(w)).toBe('Unsaved changes for Card were dropped with it')
      return w
    }
    const press = (selector: string) => async (w: VueWrapper) => {
      expect([selector, w.find(selector).exists()]).toEqual([selector, true])
      await w.find(selector).trigger('click')
      await flushPromises()
    }
    const ends: [string, (w: VueWrapper) => Promise<void>][] = [
      ['an edit', w => type(w, LEVEL, 'low')],
      ['Revert', press('.lv-revert')],
      // Discard shows only by a refused save; the pane's own event is what it sends.
      ['Discard', async w => {
        w.findComponent({ name: 'LinkValueDetail' }).vm.$emit('discard-item')
        await flushPromises()
      }],
      ['a filter', press('.lv-filter-nr')],
    ]
    for (const [what, act] of ends) {
      const w = await deleteWithEdits()
      await act(w)
      expect([what, said(w)]).not.toEqual([what, 'Unsaved changes for Card were dropped with it'])
      w.unmount()
      wrapper = null
    }
  })

  it('under Not recorded, puts focus on the next item the filter lists', async () => {
    m.getLinkItemFieldValues.mockResolvedValue({
      fields: FIELDS,
      items: ['d1', 'd2', 'd3'].map(dataItemId => ({ dataItemId, classId: 'k1', values: { [UNTIL]: 2040 }, writable: true })),
    })
    const w = await mountDialog([link('P3', 'd2', { [LEVEL]: 'low', [MODE]: 'on' })], { holderId: 'P3', initialFilter: 'not-recorded' })
    expect(listed(w)).toEqual(['d1', 'd3'])
    await editOnItem(w)
    await deleteInEditor()
    expect(listed(w)).toEqual(['d3'])
    expect(selectedId(w)).toBe('d3')
    expect(document.activeElement).toBe(itemOf(w, 'd3').element)
  })

  it('puts focus on the next item, not the previous, when a middle one is deleted', async () => {
    m.getLinkItemFieldValues.mockResolvedValue({
      fields: FIELDS,
      items: ['d1', 'd2', 'd3'].map(dataItemId => ({ dataItemId, classId: 'k1', values: { [UNTIL]: 2040 }, writable: true })),
    })
    const w = await mountDialog([], { holderId: 'P3' })
    expect(listed(w)).toEqual(['d1', 'd2', 'd3'])
    await pick(w, 'd2')
    await editOnItem(w)
    await deleteInEditor()
    expect(listed(w)).toEqual(['d1', 'd3'])
    expect(document.activeElement).toBe(itemOf(w, 'd3').element)
  })

  it('puts focus on the previous item when the last is deleted, and on the filter when none is left', async () => {
    const w = await mountDialog([])
    await pick(w, 'd2')
    await editOnItem(w)
    await deleteInEditor()
    expect(listed(w)).toEqual(['d1'])
    expect(document.activeElement).toBe(itemOf(w, 'd1').element)
    // Nothing was unsaved: nothing is said.
    expect(w.find('.lv-status').text()).toBe('')
    await editOnItem(w)
    await deleteInEditor()
    expect(listed(w)).toEqual([])
    expect(document.activeElement).toBe(w.find('.lv-filter-all').element)
  })

  it('passes on the Data dialog\'s issue redirect and messages', async () => {
    const w = await mountDialog([])
    await editOnItem(w)
    const editorView = w.findComponent({ name: 'DataItemEditor' })
    editorView.vm.$emit('redirect:issue')
    editorView.vm.$emit('update:snackBar', { show: true, message: 'Saved', color: 'success' })
    await flushPromises()
    expect(w.emitted('redirect:issue')).toHaveLength(1)
    expect(w.emitted('update:snackBar')).toEqual([[{ show: true, message: 'Saved', color: 'success' }]])
  })
})

describe('focus as the values arrive', () => {
  it('leaves focus in an overlay when the values arrive, and focuses on ready only once', async () => {
    const values = deferred<unknown[]>()
    m.getLinkValues.mockReturnValueOnce(values.promise)
    void store.ensure('M1')
    await flushPromises()
    wrapper = mount(LinkValuesDialog, {
      props: { holder: flow.nodes.find(n => n.id === 'P1'), opener: 'expand' } as any,
      global: { components: dialogStubs, plugins: [datePlugin] },
      attachTo: document.body,
    })
    await flushPromises()
    const overlay = document.createElement('div')
    overlay.className = 'v-overlay-container'
    const menu = document.createElement('button')
    overlay.appendChild(menu)
    document.body.appendChild(overlay)
    menu.focus()
    values.resolve([])
    await flushPromises()
    expect(document.activeElement).toBe(menu)
    overlay.remove()
    ;(document.activeElement as HTMLElement | null)?.blur()
    await store.reload()
    await flushPromises()
    expect(wrapper.element.contains(document.activeElement)).toBe(false)
  })
})
