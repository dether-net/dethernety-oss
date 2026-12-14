// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import {
  m, CONTRIBUTIONS, LEVEL, MODE, KIND, link, node, deferred, vuetifyStubs, VDataTableStub, VSelectStub, twiceListed, dumpWith,
} from './linkValuesHarness'

/**
 * The Data tab's link fields, over the real stores: one column per contributed field, a cell per ticked item, the
 * count of items not recorded with its button, the expanded view's button, and the delete confirm listing values.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/stores/issueStore', () => ({
  useIssueStore: () => reactive({ issueClasses: [], setIssueDataClipboard: vi.fn() }),
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }),
}))
// Only its Delete: the cases see what it was opened on, have it ask for a delete as its Delete does, and see focus
// come back to that Delete.
vi.mock('@/components/Dialogs/DataFlow/DataDialog.vue', async () => {
  const { defineComponent, h, ref } = await import('vue')
  return {
    default: defineComponent({
      name: 'DataDialog',
      props: ['id', 'action', 'show'],
      emits: ['delete-data', 'cancel-data', 'data-added'],
      setup (_props, { expose }) {
        const deleteButton = ref<HTMLButtonElement | null>(null)
        expose({ focusDelete: () => deleteButton.value?.focus() })
        return () => h('button', { ref: deleteButton, class: 'data-dialog-delete', type: 'button' }, 'Delete')
      },
    }),
  }
})

import SettingsDataTab from '../SettingsTabs/SettingsDataTab.vue'
import { BACK_FOCUS } from '@/utils/editorLink'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let server: unknown[] = []
let wrapper: VueWrapper | null = null

const open = async (links: unknown[]) => {
  server = links
  await store.ensure('M1')
  await flushPromises()
}

const mountTab = async (selectedItem: any, selectedDataItemIds: string[], request?: { filter?: 'own', itemId?: string, seq: number }) => {
  wrapper = mount(SettingsDataTab, {
    props: { selectedItem, selectedDataItemIds, request },
    global: { components: { ...vuetifyStubs, VSelect: VSelectStub } },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const cell = (w: VueWrapper, itemId: string, key: string) => w.find(`.stub-row[data-id="${itemId}"] .stub-cell[data-key="${key}"]`)
const payments = () => flow.nodes[0] as any

beforeEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  setActivePinia(createPinia())
  server = []
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockImplementation(async (_model: string, holderId?: string) =>
    (holderId ? server.filter((l: any) => l.holderId === holderId) : server))
  m.deleteDataItem.mockResolvedValue(true)
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card', description: 'A card number kept for refunds and disputes' },
      { id: 'd2', name: 'Mail', description: 'Contact mail' },
      { id: 'd3', name: 'Logs', description: 'Access logs' },
    ] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1', 'd2']),
      node('S1', 'STORE', 'Ledger', ['d1']),
      node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']),
    ] as any,
    // d3 is on a flow into Payments, so the Related filter shows it unticked.
    edges: [{ id: 'F1', source: 'S1', target: 'P1', label: 'Sync', data: { dataItems: ['d3'] } }] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const widths = (w: VueWrapper) =>
  Object.fromEntries((w.findComponent(VDataTableStub).props('headers') as any[]).map(h => [h.key, h.width]))

describe('an item its holder lists twice', () => {
  // The platform lists an item once per link; the editor loads the model through the flow store.
  it('is one row and one gap, and its holder lists it once', async () => {
    m.dumpModelData.mockResolvedValue(dumpWith([twiceListed()], flow.dataItems))
    await flow.fetchData({ model: 'M1' })
    await open([])
    const archive = flow.nodes.find(n => n.id === 'S2') as any
    const w = await mountTab(archive, archive.data.dataItems)

    expect(w.findAll('.stub-row').filter(r => r.attributes('data-id') === 'd1')).toHaveLength(1)
    expect(w.find('.link-gap-button').text()).toBe('1 not recorded')
    expect(archive.data.dataItems).toEqual(['d1'])
  })
})

describe('the link columns', () => {
  it('adds a column per contributed field, by prefix, headed by its title with the label in its tooltip, not sortable', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    const headers = w.findComponent(VDataTableStub).props('headers') as any[]
    expect(headers.map(h => h.key)).toEqual(['data-table-select', 'name', 'description', 'class', KIND, LEVEL, MODE])
    expect(headers.find(h => h.key === LEVEL)).toMatchObject({ title: 'Level', sortable: false, width: 200 })
    const heading = w.find(`.stub-header[data-key="${LEVEL}"]`)
    expect(heading.find('.link-heading').text()).toBe('Level')
    expect(heading.find('.stub-tooltip').attributes('data-tooltip')).toBe('Example › Level')
  })

  it('adds no column on a data flow', async () => {
    await open([])
    const edge = flow.edges[0] as any
    const w = await mountTab(edge, ['d3'])
    const headers = w.findComponent(VDataTableStub).props('headers') as any[]
    expect(headers.map(h => h.key)).toEqual(['data-table-select', 'name', 'description', 'class'])
    expect(w.find('.link-expand').exists()).toBe(false)
  })

  it('sizes every column but Description, giving Name and Class more room when no link column is shown', async () => {
    await open([])
    const withColumns = await mountTab(payments(), ['d1'])
    expect(widths(withColumns)).toEqual({
      'data-table-select': 36, name: 165, description: undefined, class: 112, [KIND]: 200, [LEVEL]: 200, [MODE]: 200,
    })
    withColumns.unmount()
    wrapper = null
    const withoutColumns = await mountTab(flow.edges[0] as any, ['d3'])
    expect(widths(withoutColumns)).toEqual({ 'data-table-select': 36, name: 185, description: undefined, class: 150 })
  })

  it('pads the select cell less, so a 24px checkbox fits 36px', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const header = (w.findComponent(VDataTableStub).props('headers') as any[]).find(h => h.key === 'data-table-select')
    expect(header.cellProps).toEqual({ class: 'st-cell-select' })
    expect(header.headerProps).toEqual({ class: 'st-cell-select' })
  })

  it('lets Description take only the room left: no width, and no minimum of its own', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const description = (w.findComponent(VDataTableStub).props('headers') as any[]).find(h => h.key === 'description')
    expect(description.width).toBeUndefined()
    expect(description.minWidth).toBe(0)
  })

  it('cuts Name and Description to one line with the whole text in a tooltip, with or without link columns', async () => {
    await open([])
    const withColumns = await mountTab(payments(), ['d1'])
    for (const [key, cls, text] of [['name', 'name-link', 'Card'], ['description', 'description-cell', 'A card number kept for refunds and disputes']]) {
      const shown = cell(withColumns, 'd1', key)
      expect(shown.find(`.${cls}`).classes()).toContain('text-truncate')
      expect(shown.find(`.${cls}`).text()).toBe(text)
      expect(shown.find('.stub-tooltip').attributes('data-tooltip')).toBe(text)
    }
    withColumns.unmount()
    wrapper = null
    const withoutColumns = await mountTab(flow.edges[0] as any, ['d3'])
    const description = cell(withoutColumns, 'd3', 'description')
    expect(description.find('.description-cell').classes()).toContain('text-truncate')
    expect(description.find('.stub-tooltip').attributes('data-tooltip')).toBe('Access logs')
  })

  it('wraps a long description\'s tooltip at 400px', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    expect(cell(w, 'd1', 'description').find('.stub-tooltip').attributes('data-max-width')).toBe('400')
  })

  it('cuts a class name in its chip, with the whole name as its title', async () => {
    flow.$patch({ dataItems: [{ id: 'd1', name: 'Card', description: '', dataClass: { id: 'c1', name: 'Payment card data' } }] as any })
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const chip = cell(w, 'd1', 'class').find('.data-class-chip')
    expect(chip.find('.text-truncate').text()).toBe('Payment card data')
    expect(chip.attributes('title')).toBe('Payment card data')
  })

  it('shows "No class" and no chip for an item with no class, or a class with no name', async () => {
    flow.$patch({
      dataItems: [
        { id: 'd1', name: 'Card', description: '', dataClass: null },
        { id: 'd2', name: 'Mail', description: '', dataClass: { id: '', name: '' } },
      ] as any,
    })
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    for (const id of ['d1', 'd2']) {
      const shown = cell(w, id, 'class')
      expect(shown.find('.data-class-chip').exists()).toBe(false)
      expect(shown.find('.data-no-class').text()).toBe('No class')
    }
  })

  it('shows no "No class" beside a named class', async () => {
    flow.$patch({ dataItems: [{ id: 'd1', name: 'Card', description: '', dataClass: { id: 'c1', name: 'Payment card data' } }] as any })
    await open([])
    const w = await mountTab(payments(), ['d1'])
    expect(cell(w, 'd1', 'class').find('.data-no-class').exists()).toBe(false)
  })
})

describe('the item name opens the item', () => {
  const nameButton = (w: VueWrapper, itemId: string) => cell(w, itemId, 'name').find('button.name-link')

  it('is a native button named "Edit <name>", showing the name cut to one line with the whole name in its tooltip', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const button = nameButton(w, 'd1')
    expect(button.exists()).toBe(true)
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('Edit Card')
    expect(button.text()).toBe('Card')
    expect(button.classes()).toContain('text-truncate')
    expect(cell(w, 'd1', 'name').find('.stub-tooltip').attributes('data-tooltip')).toBe('Card')
  })

  it('opens the Data dialog to edit that item on a click', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    await nameButton(w, 'd2').trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'DataDialog' }).props()).toMatchObject({ id: 'd2', action: 'edit' })
  })

  // The name holds the visible text (WCAG 2.5.3, label in name).
  it('shows Untitled for an item with no name, named "Edit Untitled data item"', async () => {
    flow.$patch({ dataItems: [{ id: 'd1', name: '', description: '' }] as any })
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const button = nameButton(w, 'd1')
    expect(button.text()).toBe('Untitled')
    expect(button.attributes('aria-label')).toBe('Edit Untitled data item')
    await button.trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'DataDialog' }).props('id')).toBe('d1')
  })

  // The stub passes a row everything its row-props give it and emits click:row, so a row click of either kind shows here.
  it('opens nothing on a click elsewhere in the row', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    await cell(w, 'd1', 'description').trigger('click')
    await w.find('.stub-row[data-id="d1"]').trigger('click')
    expect(w.findComponent(VDataTableStub).emitted('click:row')?.length).toBeGreaterThan(0)
    await flushPromises()
    expect(w.findComponent({ name: 'DataDialog' }).exists()).toBe(false)
  })

  it('keeps the row\'s order for the keyboard: the name, then the link cells', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const labels = w.find('.stub-row[data-id="d1"]').findAll('button').map(b => b.attributes('aria-label') ?? '')
    expect(labels[0]).toBe('Edit Card')
    expect(labels.slice(1).length).toBeGreaterThan(0)
    expect(labels.slice(1).every(label => !label.startsWith('Edit') && !label.startsWith('Delete'))).toBe(true)
  })
})

describe('the table and its toolbar', () => {
  it('is compact, with a fixed header, and its own pager in place of the default footer', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const table = w.find('.stub-table')
    expect(table.attributes('data-density')).toBe('compact')
    expect(table.attributes('data-fixed-header')).toBe('true')
    expect(table.attributes('data-hide-default-footer')).toBe('true')
    expect(table.find('.table-pager').exists()).toBe(true)
  })

  it('pages with its own pager: the range, Previous and Next, and the page size', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `m${i + 1}`, name: `Item ${i + 1}`, description: '' }))
    flow.$patch({ dataItems: many as any, nodes: [node('P1', 'PROCESS', 'Payments', many.map(i => i.id))] as any })
    await open([])
    const w = await mountTab(flow.nodes[0] as any, many.map(i => i.id))
    const pager = () => w.find('.table-pager')
    const previous = () => pager().find('[aria-label="Previous page"]')
    const next = () => pager().find('[aria-label="Next page"]')
    expect(pager().find('.table-pager-range').text()).toBe('1–5 of 12')
    expect(previous().attributes('disabled')).toBeDefined()
    await next().trigger('click')
    expect(w.find('.stub-table').attributes('data-page')).toBe('2')
    expect(pager().find('.table-pager-range').text()).toBe('6–10 of 12')
    await next().trigger('click')
    expect(pager().find('.table-pager-range').text()).toBe('11–12 of 12')
    expect(next().attributes('disabled')).toBeDefined()
    await previous().trigger('click')
    expect(w.find('.stub-table').attributes('data-page')).toBe('2')
    w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 10)
    await flushPromises()
    expect(w.find('.stub-table').attributes('data-items-per-page')).toBe('10')
    expect(w.find('.stub-table').attributes('data-page')).toBe('1')
    expect(pager().find('.table-pager-range').text()).toBe('1–10 of 12')
  })

  it('says 0 of 0 with nothing listed', async () => {
    await open([])
    const w = await mountTab(payments(), [])
    ;(w.vm as any).dataSearch = 'nothing matches this'
    await flushPromises()
    expect(w.find('.table-pager-range').text()).toBe('0 of 0')
  })

  it('offers All, Related and Own as one labelled group that says which is on', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const group = w.find('.data-seg')
    expect(group.attributes('role')).toBe('group')
    expect(group.attributes('aria-label')).toBe('Show')
    const pressed = () => group.findAll('button').map(b => [b.text(), b.attributes('aria-pressed')])
    expect(pressed()).toEqual([['All', 'false'], ['Related', 'true'], ['Own', 'false']])
    await group.findAll('button')[2].trigger('click')
    expect((w.vm as any).dataFilterMode).toBe('own')
    expect(pressed()).toEqual([['All', 'false'], ['Related', 'false'], ['Own', 'true']])
  })

  it('has a compact search with no floating label, and a labelled New data item button in the same row', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const search = w.find('.data-toolbar .data-search')
    expect(search.attributes('placeholder')).toBe('Search')
    expect(search.attributes('aria-label')).toBe('Search data items')
    expect(search.attributes('label')).toBeUndefined()
    expect(search.attributes('density')).toBe('compact')
    expect(search.attributes('hide-details')).toBeDefined()
    expect(w.find('.data-toolbar .data-add').attributes('aria-label')).toBe('New data item')
  })

  it('has no actions column and no Delete in a row: an item is deleted from its Data dialog', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    expect(w.find('.stub-cell[data-key="actions"]').exists()).toBe(false)
    expect(w.find('.stub-row [icon="mdi-trash-can"]').exists()).toBe(false)
    expect(w.find('.stub-row [aria-label^="Delete"]').exists()).toBe(false)
  })

  it('leaves no issue button in a row: an issue is raised from the item\'s Data dialog', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    expect(w.find('.stub-row issueselector').exists()).toBe(false)
    expect(w.findComponent({ name: 'IssueSelector' }).exists()).toBe(false)
  })

  it('has no pencil: the item\'s name opens it', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const row = w.find('.stub-row[data-id="d1"]')
    expect(row.find('[icon="mdi-pencil"]').exists()).toBe(false)
    expect(row.findAll('[aria-label="Edit Card"]').length).toBe(1)
  })

  // The size in pixels, not a named size, which the app's global density would shrink.
  it('sizes "+" at 40px', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const add = w.find('.data-add')
    expect(add.attributes('size')).toBe('40')
    expect(add.attributes('density')).toBeUndefined()
  })

  it('offers no tooltip for an item with no name', async () => {
    flow.$patch({ dataItems: [{ id: 'd1', name: '', description: '' }] as any })
    await open([])
    const w = await mountTab(payments(), ['d1'])
    expect(cell(w, 'd1', 'name').find('.stub-tooltip').exists()).toBe(false)
  })
})

describe('the cells', () => {
  it('shows each state, and names the field, the item, the holder and the state to a screen reader', async () => {
    await open([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'off' }), link('P1', 'd2', { [LEVEL]: '  ' })])
    const w = await mountTab(payments(), ['d1', 'd2'])
    const value = cell(w, 'd1', LEVEL).find('button')
    expect(value.text()).toBe('Low')
    expect(value.attributes('aria-label')).toBe('Example › Level for Card on Payments: Low, open to edit')
    const incomplete = cell(w, 'd1', MODE).find('button')
    expect(incomplete.text()).toContain('Off')
    expect(incomplete.text()).toContain('Say why it is off.')
    expect(incomplete.classes()).toContain('link-cell--ring')
    expect(incomplete.attributes('aria-label')).toBe('Example › Mode for Card on Payments: Off, Say why it is off., open to edit')
    const gap = cell(w, 'd2', LEVEL).find('button')
    expect(gap.text()).toBe('Not recorded')
    expect(gap.classes()).toContain('link-cell--ring')
    expect(gap.attributes('aria-label')).toBe('Example › Level for Mail on Payments: Not recorded, open to edit')
    expect(gap.classes()).not.toContain('link-cell--dashed')
    // Alpha's field is a gap on a store only: on a process it is a hint. It reads as the gap does, at full emphasis,
    // and its dashed line, not a ring, tells it apart.
    const optional = cell(w, 'd1', KIND).find('button')
    expect(optional.text()).toBe('Not recorded')
    expect(optional.find('.text-medium-emphasis').exists()).toBe(false)
    expect(optional.classes()).toContain('link-cell--dashed')
    expect(optional.classes()).not.toContain('link-cell--ring')
    expect(optional.attributes('aria-label')).toBe('Alpha › Kind for Card on Payments: Not recorded, optional, open to edit')
  })

  it('shows a placeholder, not a gap, until the values are read', async () => {
    const values = deferred<unknown>()
    m.getLinkValues.mockReturnValueOnce(values.promise)
    void store.ensure('M1')
    await flushPromises()
    const w = await mountTab(payments(), ['d1'])
    const loading = cell(w, 'd1', LEVEL).find('.link-cell')
    expect(loading.text()).toBe('…')
    expect(loading.attributes('aria-busy')).toBe('true')
    expect(loading.attributes('aria-label')).toBe('Example › Level for Card on Payments: loading')
    expect(cell(w, 'd1', LEVEL).find('button').exists()).toBe(false)
    expect(w.find('.link-gap-button').exists()).toBe(false)
  })

  it('shows a failed read as an alert with Try again, and cells that cannot be focused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('down'))
    await store.ensure('M1')
    await flushPromises()
    const w = await mountTab(payments(), ['d1'])
    const failed = cell(w, 'd1', LEVEL)
    expect(failed.text()).toBe('?')
    expect(failed.find('button').exists()).toBe(false)
    expect(failed.find('.link-cell').attributes('aria-label')).toBe('Example › Level for Card on Payments: could not be read')
    expect(failed.find('.link-cell').attributes('title')).toBe('Holding details could not be read')
    expect(w.find('.link-read-alert').text()).toContain('Holding details could not be read.')
    expect(w.find('.link-gap-button').exists()).toBe(false)
    await w.find('.link-read-retry').trigger('click')
    await flushPromises()
    expect(store.status).toBe('ready')
    expect(w.find('.link-read-alert').exists()).toBe(false)
  })

  it('leaves the cells of an unticked item blank, whatever the filter', async () => {
    await open([link('P1', 'd3', { [LEVEL]: 'low' })])
    const w = await mountTab(payments(), ['d1'])
    expect(cell(w, 'd3', LEVEL).text()).toBe('')
    ;(w.vm as any).dataFilterMode = 'all'
    await flushPromises()
    expect(cell(w, 'd3', LEVEL).text()).toBe('')
    expect(cell(w, 'd1', LEVEL).text()).not.toBe('')
    ;(w.vm as any).dataFilterMode = 'own'
    await flushPromises()
    expect(w.find('.stub-row[data-id="d3"]').exists()).toBe(false)
  })

  it('asks for the expanded view on the item when a cell is opened', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const opener = cell(w, 'd1', LEVEL).find('button')
    expect(opener.attributes('data-link-opener')).toBe('cell')
    expect(opener.attributes('data-item-id')).toBe('d1')
    expect(opener.attributes('data-key')).toBe(LEVEL)
    await opener.trigger('click')
    expect(w.emitted('open-link-values')).toEqual([[{ itemId: 'd1', opener: { kind: 'cell', key: LEVEL } }]])
  })

  it('names each heading in full for a screen reader, where the eye may see it cut', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    expect(w.find(`.stub-header[data-key="${LEVEL}"] .link-heading`).attributes('aria-label')).toBe('Example › Level')
  })
})

describe('the way into the fields not recorded', () => {
  it('offers a button with the count of items, which asks for the expanded view filtered to them', async () => {
    await open([link('P1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' })])
    const w = await mountTab(payments(), ['d1', 'd2'])
    const button = w.find('.link-gap-button')
    expect(button.text()).toBe('1 not recorded')
    expect(button.element.tagName).toBe('BUTTON')
    expect(w.findAll('.stub-tooltip').some(t => t.attributes('data-tooltip') === '1 item has holding details not recorded or incomplete')).toBe(true)
    expect(button.attributes('size')).toBe('small')
    expect(button.attributes('data-link-opener')).toBe('gap')
    await button.trigger('click')
    expect(w.emitted('open-link-values')).toEqual([[{ filter: 'not-recorded', opener: { kind: 'gap' } }]])
  })

  it('offers none on a holder type where nothing is a gap', async () => {
    await open([])
    const w = await mountTab(flow.nodes[2] as any, ['d1'])
    expect(w.find('.link-gap-button').exists()).toBe(false)
  })

  it('counts items in the plural, and words several items so', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    expect(w.findAll('.stub-tooltip').some(t => t.attributes('data-tooltip') === '2 items have holding details not recorded or incomplete')).toBe(true)
  })

  it('places the expanded view button in its own column beside the table, not over it', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1'])
    const expand = w.find('.data-tab > .data-expand-col .link-expand')
    expect(expand.attributes('aria-label')).toBe('Open expanded view of holdings')
    expect(expand.attributes('size')).toBe('40')
    expect(w.find('.data-tab > .data-main .stub-table').exists()).toBe(true)
    expect(w.find('.data-expand').exists()).toBe(false)
    expect(w.find('.stub-table .link-expand').exists()).toBe(false)
    expect(expand.attributes('data-link-opener')).toBe('expand')
    await expand.trigger('click')
    expect(w.emitted('open-link-values')).toEqual([[{ opener: { kind: 'expand' } }]])
  })
})

describe('deleting a data item, from its Data dialog', () => {
  const nameOf = (w: VueWrapper, itemId: string) => cell(w, itemId, 'name').find('button.name-link')
  const rowIds = (w: VueWrapper) => w.findAll('.stub-row').map(row => row.attributes('data-id'))
  /** Opens the item's Data dialog from its name, and has the dialog ask for the delete. */
  const askDelete = async (w: VueWrapper, itemId: string) => {
    await nameOf(w, itemId).trigger('click')
    await flushPromises()
    w.findComponent({ name: 'DataDialog' }).vm.$emit('delete-data', itemId)
    await flushPromises()
  }
  const confirmDelete = async (w: VueWrapper) => {
    await w.find('.unlink-confirm').trigger('click')
    await flushPromises()
  }

  it('confirms first, listing the values recorded on its links, then deletes it from the model and closes the dialog', async () => {
    await open([link('P1', 'd1', { [LEVEL]: 'low' }), link('S1', 'd1', { [LEVEL]: 'high' })])
    const w = await mountTab(payments(), ['d1'])
    await askDelete(w, 'd1')
    expect(m.deleteDataItem).not.toHaveBeenCalled()
    expect(w.findAll('.unlink-holder').map(group => [group.find('span').text(), group.findAll('.unlink-line').map(line => line.text())]))
      .toEqual([['Payments', ['Level: Low']], ['Ledger', ['Level: High']]])
    const confirm = w.find('.unlink-confirm')
    expect(confirm.text()).toBe('Delete item and values')
    await confirm.trigger('click')
    await flushPromises()
    expect(m.deleteDataItem).toHaveBeenCalledWith({ dataItemId: 'd1' })
    expect(store.linkValue('S1', 'd1')).toBeUndefined()
    expect(w.findComponent({ name: 'DataDialog' }).exists()).toBe(false)
  })

  it('keeps the Data dialog open on the item when the confirm is cancelled', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    await askDelete(w, 'd1')
    await w.find('.unlink-cancel').trigger('click')
    await flushPromises()
    expect(m.deleteDataItem).not.toHaveBeenCalled()
    expect(w.findComponent({ name: 'DataDialog' }).props('id')).toBe('d1')
  })

  it('puts focus back on the Data dialog\'s Delete when the confirm is cancelled', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    await askDelete(w, 'd1')
    await w.find('.unlink-cancel').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.data-dialog-delete').element)
  })

  it('keeps the Data dialog open when the delete fails', async () => {
    m.deleteDataItem.mockResolvedValue(false)
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    await askDelete(w, 'd1')
    await confirmDelete(w)
    expect(w.findComponent({ name: 'DataDialog' }).props('id')).toBe('d1')
  })

  it('says a delete failed, and puts focus back on the Data dialog\'s Delete', async () => {
    m.deleteDataItem.mockResolvedValue(false)
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    await askDelete(w, 'd1')
    await confirmDelete(w)
    expect(w.emitted('update:snackBar')).toEqual([[{ show: true, message: 'Failed to delete data item', color: 'error' }]])
    expect(document.activeElement).toBe(w.find('.data-dialog-delete').element)
  })

  it('deletes an item just created in the Data dialog, by the id the dialog gives', async () => {
    await open([])
    const w = await mountTab(payments(), ['d1', 'd2'])
    await w.find('.data-toolbar .data-add').trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'DataDialog' }).props('action')).toBe('create')
    // The dialog turned to edit mode on the item it created, and its Delete asks for that item.
    w.findComponent({ name: 'DataDialog' }).vm.$emit('delete-data', 'd2')
    await flushPromises()
    await confirmDelete(w)
    expect(m.deleteDataItem).toHaveBeenCalledWith({ dataItemId: 'd2' })
    expect(w.findComponent({ name: 'DataDialog' }).exists()).toBe(false)
  })

  it('puts focus on the next row\'s name, else the previous row\'s, else New data item', async () => {
    await open([])
    // A middle row has both: the next one wins.
    const w = await mountTab(payments(), ['d1', 'd2', 'd3'])
    const ids = rowIds(w) as string[]
    expect(ids.length).toBe(3)
    await askDelete(w, ids[1])
    await confirmDelete(w)
    // The store has dropped the item, and its row has left the table.
    expect(rowIds(w)).toEqual([ids[0], ids[2]])
    expect(document.activeElement).toBe(nameOf(w, ids[2]).element)
    w.unmount()

    flow.$patch({ dataItems: [{ id: 'd1', name: 'Card', description: '' }, { id: 'd2', name: 'Mail', description: '' }] as any })
    const again = await mountTab(payments(), ['d1', 'd2'])
    const [top, last] = rowIds(again) as string[]
    await askDelete(again, last)
    await confirmDelete(again)
    expect(rowIds(again)).toEqual([top])
    expect(document.activeElement).toBe(nameOf(again, top).element)
    again.unmount()

    flow.$patch({ dataItems: [{ id: 'd1', name: 'Card', description: '' }] as any })
    const alone = await mountTab(payments(), ['d1'])
    expect(rowIds(alone)).toEqual(['d1'])
    await askDelete(alone, 'd1')
    await confirmDelete(alone)
    expect(rowIds(alone)).toEqual([])
    expect(document.activeElement).toBe(alone.find('.data-toolbar .data-add').element)
  })
})

describe('a link that lands on an item', () => {
  // Twelve items, all on Payments: at five a page, the seventh is on page 2.
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `m${i + 1}`, name: `Item ${i + 1}`, description: '' }))
  const holder = () => flow.nodes[0] as any
  const table = (w: VueWrapper) => w.find('.stub-table')
  const row = (w: VueWrapper, id: string) => w.find(`.stub-row[data-id="${id}"]`)
  const firstCell = (w: VueWrapper, id: string) => row(w, id).find('[data-link-opener="cell"]')
  let seq = 0
  const request = (fields: { filter?: 'own', itemId?: string }) => ({ ...fields, seq: ++seq })

  beforeEach(() => {
    flow.$patch({ dataItems: many as any, nodes: [node('P1', 'PROCESS', 'Payments', many.map(i => i.id)), ...flow.nodes.slice(1)] as any })
  })

  it('shows the holder’s own items, with no search, on the item’s page, and says it has landed', async () => {
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id), request({ filter: 'own', itemId: 'm7' }))
    expect((w.vm as any).dataFilterMode).toBe('own')
    expect((w.vm as any).dataSearch).toBe('')
    expect(table(w).attributes('data-page')).toBe('2')
    expect(w.emitted('request-applied')).toHaveLength(1)
  })

  it('clears a search the person had typed', async () => {
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id))
    ;(w.vm as any).dataSearch = 'nothing matches this'
    await w.setProps({ request: request({ filter: 'own', itemId: 'm7' }) })
    await flushPromises()
    expect((w.vm as any).dataSearch).toBe('')
    expect(table(w).attributes('data-page')).toBe('2')
  })

  it('stays on the first page for an item it does not list', async () => {
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id), request({ filter: 'own', itemId: 'elsewhere' }))
    expect(table(w).attributes('data-page')).toBe('1')
    expect(w.emitted('request-applied')).toHaveLength(1)
  })

  it('marks the item’s row until the next key or pointer press, and focuses its first link cell', async () => {
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id), request({ filter: 'own', itemId: 'm7' }))
    expect(row(w, 'm7').classes()).toContain('data-row--linked')
    expect(row(w, 'm6').classes()).not.toContain('data-row--linked')
    expect(document.activeElement).toBe(firstCell(w, 'm7').element)
    await w.find('.data-tab').trigger('keydown', { key: 'Tab' })
    expect(row(w, 'm7').classes()).not.toContain('data-row--linked')
  })

  it('takes away a sort the person chose, so the item is on the page counted in the list’s own order', async () => {
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id))
    w.findComponent({ name: 'VDataTable' }).vm.$emit('update:sortBy', [{ key: 'name', order: 'desc' }])
    await flushPromises()
    expect(table(w).attributes('data-sort-by')).toBe(JSON.stringify([{ key: 'name', order: 'desc' }]))
    await w.setProps({ request: request({ filter: 'own', itemId: 'm7' }) })
    await flushPromises()
    expect(table(w).attributes('data-sort-by')).toBe('[]')
    expect(table(w).attributes('data-page')).toBe('2')
  })

  it('carries the name focus goes to after the way back is dismissed, and can take focus', async () => {
    await open([])
    const w = await mountTab(holder(), [])
    expect(w.element.classList.contains(BACK_FOCUS.dataTabClass)).toBe(true)
    expect(w.attributes('tabindex')).toBe('-1')
  })

  it('focuses the tab itself when the item has no link cell', async () => {
    m.getLinkFieldContributions.mockResolvedValue([])
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id), request({ filter: 'own', itemId: 'm7' }))
    expect(document.activeElement).toBe(w.find('.data-tab').element)
  })

  it('does not undo what the person does next, and lands again for a new link', async () => {
    await open([])
    const w = await mountTab(holder(), many.map(i => i.id), request({ filter: 'own', itemId: 'm7' }))
    w.findComponent({ name: 'VDataTable' }).vm.$emit('update:page', 1)
    ;(w.vm as any).dataFilterMode = 'all'
    await flushPromises()
    expect(table(w).attributes('data-page')).toBe('1')
    expect((w.vm as any).dataFilterMode).toBe('all')
    await w.setProps({ request: request({ filter: 'own', itemId: 'm7' }) })
    await flushPromises()
    expect((w.vm as any).dataFilterMode).toBe('own')
    expect(table(w).attributes('data-page')).toBe('2')
    expect(w.emitted('request-applied')).toHaveLength(2)
  })
})

describe('a holder’s name in an item’s holders list', () => {
  it('lets the item’s dialog name holders as links, and asks for Data holdings on that holding', async () => {
    const w = await mountTab(payments(), ['d1'])
    const editor = w.findComponent({ name: 'DataItemEditor' })
    expect(editor.props('holdingLinks')).toBe(true)
    editor.vm.$emit('open-holding', { itemId: 'd1', holderId: 'S1' })
    await flushPromises()
    expect(w.emitted('open-holdings')).toEqual([[{ group: 'item', itemId: 'd1', holderId: 'S1' }]])
  })
})
