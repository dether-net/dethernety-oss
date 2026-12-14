// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { m, example, LEVEL, link, node, deferred, dumpWith, dialogStubs, datePlugin, pickValue, serverComponent, type } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * Data holdings with or without a module recording values on them: the linked view's classification, flows and filters,
 * the controls that show only with a module, the empty state, and the Not linked view with its Link and Undo. Over the
 * real stores; only `@dethernety/dt-core`'s clients are replaced.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import LinkValuesOverview from '../LinkValuesOverview.vue'
import overviewSource from '../LinkValuesOverview.vue?raw'
import hintsSource from '../LinkHintsTable.vue?raw'
import { useLinkEdits } from '@/composables/useLinkEdits'
import { useItemFieldEdits } from '@/composables/useItemFieldEdits'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let wrapper: VueWrapper<any> | null = null
let edits: ReturnType<typeof useLinkEdits>

/** The view a link or a return asks the view to open with. */
let initialView: Record<string, unknown> | undefined
const Host = defineComponent({
  setup() {
    edits = useLinkEdits({ one: 'holding', many: 'holdings', countPartial: true, unsaved: n => `${n} unsaved` })
    const itemEdits = useItemFieldEdits()
    return () => h(LinkValuesOverview, { linkEdits: edits, itemEdits, readState: null, initialView })
  },
})

const edge = (id: string, source: string, target: string, dataItems: string[], label: string) =>
  ({ id, source, target, label, data: { dataItems } })

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  initialView = undefined
  m.getLinkFieldContributions.mockResolvedValue([])
  m.getLinkValues.mockResolvedValue([])
  m.getLinkItemFieldValues.mockResolvedValue({ fields: [], items: [] })
  m.setLinkValues.mockImplementation(async (_model: string, links: any[]) => ({ written: links.length, refused: [], unsent: [] }))
  // The platform answers a save with the whole element, its items whole as well: the flow store keeps them as answered.
  m.updateComponent.mockImplementation(async ({ updatedNode }: any) => {
    const answer = serverComponent(flow.nodes, updatedNode)
    return { ...answer, dataItems: answer.dataItems.map((d: { id: string }) => flow.dataItems.find(i => i.id === d.id) ?? d) }
  })
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card', sensitivity: 'RESTRICTED', isCredential: true },
      { id: 'd2', name: 'Mail', sensitivity: 'PUBLIC' },
      { id: 'd3', name: 'Logs', sensitivity: 'INTERNAL', regulatoryFlags: ['GDPR'] },
    ] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1', 'd2', 'd3']),
      node('S1', 'STORE', 'Ledger', []),
      node('E1', 'EXTERNAL_ENTITY', 'Bank', []),
    ] as any,
    edges: [
      edge('F1', 'P1', 'S1', ['d1', 'd2'], 'Pay'),
      edge('F2', 'S1', 'E1', ['d2'], 'Settle'),
      edge('F3', 'P1', 'E1', [], 'Ping'),
      edge('F4', 'S1', 'P1', ['d3'], 'Report'),
    ] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountView = async (withModule = false) => {
  if (withModule) {
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
    await store.ensure('M1')
    await flushPromises()
  }
  wrapper = mount(Host, { global: { components: dialogStubs, plugins: [datePlugin] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}
const headings = (w: VueWrapper) => w.findAll('table.mlv-table thead th').map(th => th.text())
const toHints = async (w: VueWrapper) => {
  await w.find('.mlv-view-hints').trigger('click')
  await flushPromises()
}
const hintRows = (w: VueWrapper) => w.findAll('tr.lht-row').map(r => `${r.attributes('data-holder')}/${r.attributes('data-item')}`)

describe('the linked view, with no module', () => {
  it('shows each item’s classification in one column, right after the name, where a module’s columns never move it', async () => {
    const w = await mountView()
    expect(headings(w)).toEqual(['Data item', 'Classification'])
    expect(w.find('tr.mlv-row[data-item="d1"] td.mlv-class').text()).toBe('Restricted · Credential')
    wrapper!.unmount()
    const withModule = await mountView(true)
    expect(headings(withModule).slice(1, 3).map(t => t.split('\n')[0])).toEqual(['Data item', 'Classification'])
    expect(headings(withModule).length).toBe(1 + 2 + example.columns.length)
  })

  it('puts the classification on the item’s heading when grouped by item, the groups in classification order', async () => {
    const w = await mountView()
    await w.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    expect(w.findAll('.mlv-group-name').map(g => g.text())).toEqual(['Card', 'Logs', 'Mail'])
    expect(w.findAll('.mlv-group-detail').map(g => g.text())).toEqual(['Restricted · Credential', 'Internal · GDPR', 'Public'])
    expect(headings(w)).not.toContain('Classification')
  })

  it('says how many flows carry the item in and out, and names them in the detail', async () => {
    const w = await mountView()
    const flows = w.find('tr.mlv-row[data-item="d1"] .mlv-flows')
    expect(flows.text()).toBe('1 out')
    expect(w.find('tr.mlv-row[data-item="d3"] .mlv-flows').text()).toBe('1 in')
    await flows.trigger('click')
    await flushPromises()
    expect(w.find('.mlv-pane-flows').text()).toBe('Out by Pay')
  })

  it('filters by sensitivity, by credentials, and finds a regulatory flag by the search', async () => {
    const w = await mountView()
    const shown = () => w.findAll('tr.mlv-row').map(r => r.attributes('data-item'))
    await pickValue(w, 'select.mlv-sensitivity', 'PUBLIC')
    expect(shown()).toEqual(['d2'])
    await pickValue(w, 'select.mlv-sensitivity', '')
    await w.find('.mlv-chip-credentials').trigger('click')
    await flushPromises()
    expect(shown()).toEqual(['d1'])
    await w.find('.mlv-chip-credentials').trigger('click')
    await w.find('input.mlv-find').setValue('gdpr')
    await flushPromises()
    expect(shown()).toEqual(['d3'])
  })

  it('hides what needs a module until one records values, then shows it in its place', async () => {
    const w = await mountView()
    for (const selector of ['.mlv-chip-nr', '.mlv-tick', '.mlv-group-tick', '.mlv-tick-all', '.mlv-save']) {
      expect(w.find(selector).exists(), selector).toBe(false)
    }
    expect(w.find('.mlv-footer').text()).toBe('3 linked · 1 holder')
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
    await store.ensure('M1')
    await flushPromises()
    for (const selector of ['.mlv-chip-nr', '.mlv-tick', '.mlv-group-tick', '.mlv-tick-all', '.mlv-save']) {
      expect(w.find(selector).exists(), selector).toBe(true)
    }
    expect(w.find('.mlv-footer').text()).toContain('not recorded')
  })

  it('offers no optional chip without a module, also when the view it opens with has it pressed', async () => {
    initialView = { notRecordedOptional: true }
    const w = await mountView()
    expect(w.find('.mlv-chip-optional').exists()).toBe(false)
  })
})

describe('the empty state', () => {
  beforeEach(() => {
    flow.$patch({ nodes: [node('P1', 'PROCESS', 'Payments'), node('S1', 'STORE', 'Ledger'), node('E1', 'EXTERNAL_ENTITY', 'Bank')] as any })
  })

  it('says nothing is linked yet and where to link, offers the flow ends to review, and says once what cannot be inferred', async () => {
    const w = await mountView()
    expect(w.find('.mlv-empty').text()).toBe('No component or boundary is linked to a data item yet. Link one from its Data tab (Related).')
    expect(w.find('.mlv-review-hints').text()).toBe('3 components send or receive data items by flows: review them')
    expect(w.findAll('.mlv-cannot-infer')).toHaveLength(1)
    const text = w.find('.mlv-root').text()
    expect(text).not.toMatch(/\bheld\b/)
    expect(text).not.toMatch(/no data\b/i)
    await w.find('.mlv-review-hints').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-view-hints').attributes('aria-pressed')).toBe('true')
  })

  it('offers no review when no flow end is unlinked', async () => {
    flow.$patch({ edges: [] as any })
    const w = await mountView()
    expect(w.find('.mlv-empty').exists()).toBe(true)
    expect(w.find('.mlv-review-hints').exists()).toBe(false)
  })
})

describe('the Not linked view', () => {
  it('counts the flow ends beside Linked, in neutral words, and never in the footer', async () => {
    const w = await mountView()
    expect(w.find('.mlv-view-linked').text()).toBe('Linked · 3')
    expect(w.find('.mlv-view-hints').text()).toBe('Not linked · 4')
    expect(w.find('.mlv-footer').text()).not.toContain('4')
  })

  it('lists credentials and regulated items first, then by sensitivity, unclassified above public', async () => {
    flow.$patch({
      dataItems: [...flow.dataItems, { id: 'd4', name: 'Notes' }] as any,
      edges: [...flow.edges, edge('F5', 'P1', 'S1', ['d4'], 'Jot')] as any,
    })
    const w = await mountView()
    await toHints(w)
    await w.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    expect(w.findAll('.lht-group-name').map(g => g.text())).toEqual(['Card', 'Logs', 'Notes', 'Mail'])
    expect(hintRows(w)).toEqual(['S1/d1', 'S1/d3', 'S1/d4', 'P1/d4', 'S1/d2', 'E1/d2'])
  })

  it('says by which flow each end receives or sends, and what a Link records it as', async () => {
    const w = await mountView()
    await toHints(w)
    const s1d2 = w.find('tr.lht-row[data-holder="S1"][data-item="d2"]')
    expect(s1d2.find('.lht-why').text()).toBe('receives by Pay, sends by Settle')
    expect(s1d2.find('.lht-link').text()).toBe('Link as Stored in')
    expect(w.find('tr.lht-row[data-holder="E1"] .lht-link').text()).toBe('Link as Handled by')
  })

  it('hides the value filters and the Set bar, and says how many flows carry no data item', async () => {
    const w = await mountView(true)
    await toHints(w)
    expect(w.find('.mlv-chip-nr').exists()).toBe(false)
    expect(w.find('select.mlv-value-filter').exists()).toBe(false)
    expect(w.find('.mlv-tick-all').exists()).toBe(false)
    expect(w.find('.mlv-bulk').exists()).toBe(false)
    expect(w.find('.mlv-no-items').text()).toBe('1 flow carries no data item')
    flow.$patch({ edges: flow.edges.filter(e => e.id !== 'F3') as any })
    await flushPromises()
    expect(w.find('.mlv-no-items').exists()).toBe(false)
  })

  it('ticks nothing at first, ticks a group with its box, and says the bulk Link saves at once', async () => {
    const w = await mountView()
    await toHints(w)
    expect(w.findAll('input.lht-tick').some(t => (t.element as HTMLInputElement).checked)).toBe(false)
    expect(w.text()).not.toMatch(/Tick all/)
    await w.find('input.lht-group-tick').setValue(true)
    await flushPromises()
    expect(w.find('.mlv-link-ticked').text()).toBe('Link 3 (saved now, not part of Save)')
  })

  it('links at once, keeps the linked row in view marked until the list is taken again, and offers Undo', async () => {
    const w = await mountView()
    await toHints(w)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-link').trigger('click')
    await flushPromises()
    expect(m.updateComponent).toHaveBeenCalledTimes(1)
    expect(flow.nodes.find(n => n.id === 'S1')?.data.dataItems).toEqual(['d1'])
    expect(w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-linked').text()).toBe('Linked')
    expect(w.find('.mlv-status').text()).toBe('Linked 1')
    expect(w.find('.mlv-undo-link').text()).toBe('Undo linking 1')
    await w.find('input.mlv-find').setValue('a')
    await flushPromises()
    expect(hintRows(w)).not.toContain('S1/d1')
  })

  it('undoes a Link only where no value was recorded since, and says what it kept', async () => {
    const w = await mountView()
    await toHints(w)
    await w.find('tr.lht-group input.lht-group-tick').setValue(true)
    await w.find('.mlv-link-ticked').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-status').text()).toBe('Linked 3')
    m.getLinkValues.mockResolvedValue([link('S1', 'd1', { [LEVEL]: 'low' })])
    await w.find('.mlv-undo-link').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-status').text()).toBe('Unlinked 2; 1 kept: it has values')
    expect(flow.nodes.find(n => n.id === 'S1')?.data.dataItems).toEqual(['d1'])
    expect(w.find('.mlv-undo-link').exists()).toBe(false)
  })

  it('takes the one undo slot from a Set', async () => {
    const w = await mountView(true)
    await w.find('tr.mlv-row[data-holder="P1"][data-item="d1"] input.mlv-tick').setValue(true)
    await flushPromises()
    await pickValue(w, 'select.mlv-bulk-value', 'high')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-undo').text()).toContain('Undo setting')
    await toHints(w)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-link').trigger('click')
    await flushPromises()
    expect(w.findAll('.mlv-undo').map(b => b.text())).toEqual(['Undo linking 1'])
  })

  it('offers to record values on a linked row when a module records them, opening it in Linked', async () => {
    const w = await mountView(true)
    await toHints(w)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-link').trigger('click')
    await flushPromises()
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-record').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-view-linked').attributes('aria-pressed')).toBe('true')
    expect(w.find('.mlv-pane').attributes('aria-label')).toBe('Card at Ledger')
  })
})

describe('the Link’s Undo beside edits', () => {
  /** Links Ledger to Card from Not linked, then records a value on it in Linked, unsaved. */
  const linkThenEdit = async () => {
    const w = await mountView(true)
    await toHints(w)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-link').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-undo-link').exists()).toBe(true)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-record').trigger('click')
    await flushPromises()
    await type(w, LEVEL, 'high')
    await flushPromises()
    return w
  }

  it('ends with an edit, so an unsaved value is never left on a pair it unlinked', async () => {
    const w = await linkThenEdit()
    expect(edits.changed('S1', 'd1')).toBe(true)
    expect(w.find('.mlv-undo-link').exists()).toBe(false)
  })

  it('does not come back once the edits are reverted', async () => {
    const w = await linkThenEdit()
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect(edits.changed('S1', 'd1')).toBe(false)
    expect(w.find('.mlv-undo-link').exists()).toBe(false)
  })

  it('cannot run while a save is in flight', async () => {
    const w = await mountView(true)
    await toHints(w)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-link').trigger('click')
    await flushPromises()
    edits.saving.value = true
    await flushPromises()
    const undo = w.find('.mlv-undo-link')
    expect(undo.attributes('disabled')).toBeDefined()
    const calls = m.updateComponent.mock.calls.length
    await undo.trigger('click')
    await flushPromises()
    expect(m.updateComponent.mock.calls.length).toBe(calls)
  })

  it('gives way to a Set’s Undo', async () => {
    const w = await mountView(true)
    await toHints(w)
    await w.find('tr.lht-row[data-holder="S1"][data-item="d1"] .lht-link').trigger('click')
    await flushPromises()
    await w.find('.mlv-view-linked').trigger('click')
    await flushPromises()
    await w.find('tr.mlv-row[data-holder="P1"][data-item="d1"] input.mlv-tick').setValue(true)
    await flushPromises()
    await pickValue(w, 'select.mlv-bulk-value', 'high')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(w.findAll('.mlv-undo').map(b => b.text())).toEqual([expect.stringContaining('Undo setting')])
    // Taking the Set back does not bring the Link's Undo back: the Set ended it.
    await w.find('.mlv-undo').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-status').text()).toBe('Set undone')
    expect(w.find('.mlv-undo-link').exists()).toBe(false)
  })
})

describe('while the model is read again', () => {
  it('says Not linked is reading, and counts nothing yet', async () => {
    const w = await mountView()
    await toHints(w)
    const dump = deferred<unknown>()
    m.dumpModelData.mockReturnValueOnce(dump.promise)
    const load = flow.fetchData({ model: 'M1' })
    await flushPromises()
    expect(w.find('.mlv-view-hints').text()).toBe('Not linked · …')
    expect(w.find('.mlv-hints-reading').text()).toBe('Reading the model…')
    expect(w.text()).not.toContain('Every flow end is linked')
    dump.resolve(dumpWith(flow.nodes as any, flow.dataItems))
    await load
    await flushPromises()
  })
})

describe('the rows within a holder', () => {
  it('come in classification order, as the item groups do, not in the order the items were linked', async () => {
    const w = await mountView()
    expect(w.findAll('tr.mlv-row').map(r => r.attributes('data-item'))).toEqual(['d1', 'd3', 'd2'])
  })
})

describe('an item’s name', () => {
  const view = (w: VueWrapper) => w.findComponent(LinkValuesOverview)

  it('opens the item’s dialog from its group’s heading, grouped by item, and focus comes back to it', async () => {
    const w = await mountView()
    await w.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    const name = w.find('.mlv-group-name .mlv-item-link[data-item="d3"]')
    expect(name.text()).toBe('Logs')
    await name.trigger('click')
    expect(view(w).emitted('edit-item')).toEqual([['d3']])
    ;(document.activeElement as HTMLElement | null)?.blur()
    await view(w).vm.focusEditItem()
    expect(document.activeElement).toBe(name.element)
  })

  it('opens the item’s dialog from its row, grouped by holder, and focus comes back to that row’s name', async () => {
    const w = await mountView()
    const name = w.find('tr.mlv-row[data-item="d2"] .mlv-item-link')
    expect(name.text()).toBe('Mail')
    expect(name.attributes('data-holder')).toBe('P1')
    await name.trigger('click')
    expect(view(w).emitted('edit-item')).toEqual([['d2']])
    ;(document.activeElement as HTMLElement | null)?.blur()
    await view(w).vm.focusEditItem()
    expect(document.activeElement).toBe(name.element)
  })
})

describe('layers', () => {
  it('reaches the backend only through the stores: no Apollo, no gql, no dt-core data class in the views', () => {
    for (const source of [overviewSource, hintsSource]) {
      expect(source).not.toMatch(/@apollo\/client|graphql-tag|\bgql`|apolloClient|DtLinkValues|DtComponent|DtBoundary|DtModel/)
    }
    expect(hintsSource).not.toMatch(/use[A-Z]\w*Store/)
  })
})

describe('the chips’ glyphs', () => {
  // The test DOM computes no layout, so this reads the stylesheet.
  it('draws the optional chip’s ring as the optional cell’s line: thin, dashed and neutral, never the warning colour', () => {
    const style = overviewSource.slice(overviewSource.indexOf('<style'))
    const rule = /(?:^|\}|\*\/)\s*\.mlv-dash-ring\s*\{([^}]*)\}/.exec(style)?.[1] ?? ''
    expect(rule).toMatch(/\bborder:\s*1px dashed rgba\(var\(--v-theme-on-surface\), 0\.5\);/)
    expect(rule).not.toMatch(/warning/)
  })

  it('rings every focused text button, holder name and item name in a colour that reads on the surface', () => {
    const style = overviewSource.slice(overviewSource.indexOf('<style')).replace(/\/\*[\s\S]*?\*\//g, '')
    const blocks = [...style.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .map(([, selectors, body]) => ({ selectors: selectors.split(',').map(s => s.trim()), body }))
    /** Every declaration given to a selector, across the rules that name it. */
    const declared = (selector: string) => blocks.filter(b => b.selectors.includes(selector)).map(b => b.body).join('\n')
    const ring = /\boutline:\s*2px solid rgb\(var\(--v-theme-on-surface\)\);/
    expect(declared('.mlv-text-btn:focus-visible')).toMatch(ring)
    expect(declared('.mlv-text-btn:focus-visible')).toMatch(/\boutline-offset:\s*2px;/)
    // In a table cell with 4px of padding: at 1px out the ring stays in the cell and off its neighbours.
    for (const link of ['.mlv-holder-link:focus-visible', '.mlv-item-link:focus-visible']) {
      expect(declared(link), link).toMatch(ring)
      expect(declared(link), link).toMatch(/\boutline-offset:\s*1px;/)
    }
    const focusRules = blocks.filter(b => b.selectors.some(s => s.includes(':focus-visible')))
    expect(focusRules.length).toBeGreaterThan(0)
    for (const rule of focusRules) expect(rule.body, rule.selectors.join(', ')).not.toMatch(/v-theme-primary/)
  })

  it('leaves room for a text button’s ring where it would cover its neighbour or be cut off', () => {
    const style = overviewSource.slice(overviewSource.indexOf('<style')).replace(/\/\*[\s\S]*?\*\//g, '')
    const body = (selector: string) =>
      [...style.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, s]) => s.split(',').map(x => x.trim()).includes(selector)).map(([, , b]) => b).join('\n')
    // The flows button follows the row's name with no space: the ring reaches 4px out.
    const margin = /\bmargin-inline-start:\s*(\d+)px;/.exec(body('.mlv-flows'))?.[1]
    expect(Number(margin)).toBeGreaterThanOrEqual(4)
    // The Not linked bar can be the first thing in the scrolling list, which has no padding.
    expect(body('.mlv-link-bar')).toMatch(/\bpadding:\s*4px 0;/)
  })

  it('rings a focused chip clear of its own border, pressed or not', () => {
    const style = overviewSource.slice(overviewSource.indexOf('<style'))
    // The rule may name other selectors after the chip's.
    const rule = /(?:^|\}|\*\/)\s*\.mlv-chip:focus-visible\s*(?:,[^{}]*)?\{([^}]*)\}/.exec(style)?.[1] ?? ''
    expect(rule).toMatch(/\boutline:\s*2px solid rgb\(var\(--v-theme-on-surface\)\);/)
    expect(rule).toMatch(/\boutline-offset:\s*2px;/)
  })
})
