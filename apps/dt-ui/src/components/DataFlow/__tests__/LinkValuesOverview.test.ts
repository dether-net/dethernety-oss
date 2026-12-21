// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, watch } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  m, example, LEVEL, MODE, link, node, deferred, dialogStubs, datePlugin, type, pickValue, vuetifyStubs,
  RICH_CONTRIBUTIONS, RICH_STATE, RICH_REASON, RICH_REASON_CODE, HiddenFirstFieldStub,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The model's data holdings, every holding in one table: grouped by holder or by item, filtered, counted, and opened
 * one at a time in the shared detail pane. Over the real stores, with the edits held as the Data holdings dialog holds
 * them.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import LinkValuesOverview from '../LinkValuesOverview.vue'
import ConfirmUnlinkDataDialog from '@/components/Dialogs/DataFlow/ConfirmUnlinkDataDialog.vue'
import { useLinkEdits } from '@/composables/useLinkEdits'
import { useItemFieldEdits } from '@/composables/useItemFieldEdits'
import type { LinkEditsWords } from '@/composables/useLinkEdits'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
/** The words the Data holdings dialog counts its edits in. */
const WORDS: LinkEditsWords = {
  one: 'holding',
  many: 'holdings',
  countPartial: true,
  unsaved: n => (n === 1 ? '1 holding has unsaved changes' : `${n} holdings have unsaved changes`),
}

let wrapper: VueWrapper<any> | null = null
let edits: ReturnType<typeof useLinkEdits>
const retry = vi.fn()
/** The view a link or a return asks the tab to open with, and the holders the tab asked to open. */
let initialView: Record<string, unknown> | undefined
let openedHolders: unknown[] = []

/** Holds the edits and the read state as the Data holdings dialog does, and shows the view. */
const Host = defineComponent({
  setup() {
    edits = useLinkEdits(WORDS)
    const itemEdits = useItemFieldEdits()
    const readState = computed(() => (store.status === 'ready' ? null : store.status === 'loading' ? 'loading' : 'error'))
    return () => h('form', { class: 'host-form' }, [h(LinkValuesOverview, {
      linkEdits: edits,
      itemEdits,
      readState: readState.value,
      initialView,
      onRetry: retry,
      onOpenHolder: (target: unknown) => openedHolders.push(target),
    })])
  },
})

const LINKS = () => [
  { ...link('S1', 'd1', { [LEVEL]: 'low', [MODE]: 'on' }), conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } } },
  link('S1', 'd2', {}),
  link('P1', 'd1', { [MODE]: 'off' }),
  link('E1', 'd1', {}),
  link('B1', 'd2', { [LEVEL]: 'high', [MODE]: 'on' }),
  link('B0', 'd3', {}),
]

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  retry.mockReset()
  initialView = undefined
  openedHolders = []
  m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
  m.getLinkValues.mockResolvedValue(LINKS())
  m.setLinkValues.mockImplementation(async (_model: string, links: any[]) => ({ written: links.length, refused: [], unsent: [] }))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root', ['d3']) as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' }] as any,
    nodes: [
      node('P1', 'PROCESS', 'Payments', ['d1']),
      node('S1', 'STORE', 'Ledger', ['d1', 'd2']),
      node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']),
      node('B1', 'BOUNDARY', 'Zone A', ['d2']),
      node('Q1', 'QUEUE', 'Queue', ['d1']),
    ] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountTab = async (read = true) => {
  if (read) {
    await store.ensure('M1')
    await flushPromises()
  }
  wrapper = mount(Host, { global: { components: dialogStubs, plugins: [datePlugin] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const groups = (w: VueWrapper) => w.findAll('.mlv-group-name').map(g => g.text())
const rows = (w: VueWrapper) => w.findAll('tr.mlv-row').map(r => `${r.attributes('data-holder')}/${r.attributes('data-item')}`)
const row = (w: VueWrapper, holder: string, item: string) => w.find(`tr.mlv-row[data-holder="${holder}"][data-item="${item}"]`)
/** A row's marks as read aloud: screen-reader text in its header cell, after its name. */
const marks = (w: VueWrapper, holder: string, item: string) =>
  row(w, holder, item).find('th.mlv-name .mlv-row-marks').text().split('; ').filter(Boolean)
const openCell = async (w: VueWrapper, holder: string, item: string, key = LEVEL) => {
  const cell = row(w, holder, item).find(`.link-cell[data-key="${key}"]`)
  ;(cell.element as HTMLElement).focus()
  await cell.trigger('click')
  await flushPromises()
  return cell
}
const chip = async (w: VueWrapper, selector: string) => {
  await w.find(selector).trigger('click')
  await flushPromises()
}

describe('a holder’s name, which opens its Data tab', () => {
  const VIEW = { search: '', notRecorded: false, notRecordedOptional: false, disagree: false, types: [], values: {}, group: 'holder', sensitivity: '', credentials: false }
  const holderLinks = (w: VueWrapper) => w.findAll('.mlv-holder-link')
  const describedBy = (w: VueWrapper, el: ReturnType<VueWrapper['find']>) =>
    w.find(`#${el.attributes('aria-describedby')}`).text()

  it('is a button on each group of a holder, named by the holder, that asks for its Data tab with the view as it is', async () => {
    const w = await mountTab()
    const ledger = holderLinks(w).find(b => b.text() === 'Ledger')!
    expect(ledger.element.tagName).toBe('BUTTON')
    expect(ledger.attributes('aria-label')).toBeUndefined()
    expect(describedBy(w, ledger)).toBe('opens its Data tab; closes this dialog')
    await ledger.trigger('click')
    expect(openedHolders).toEqual([{ holderId: 'S1', itemId: undefined, view: { ...VIEW, holderId: 'S1', itemId: undefined } }])
  })

  it('shows that it leaves the dialog: a small icon a screen reader skips, and a tooltip', async () => {
    const w = await mountTab()
    const ledger = holderLinks(w).find(b => b.text() === 'Ledger')!
    expect(ledger.find('.mlv-holder-icon').attributes('aria-hidden')).toBe('true')
    expect(ledger.attributes('title')).toBe('Opens its Data tab and closes this dialog')
  })

  it('is a button in each row grouped by item, with that row’s item', async () => {
    const w = await mountTab()
    await w.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    const inRow = row(w, 'S1', 'd2').find('.mlv-holder-link')
    expect(inRow.text()).toBe('Ledger')
    expect(describedBy(w, inRow)).toBe('opens its Data tab; closes this dialog')
    await inRow.trigger('click')
    expect(openedHolders).toEqual([{ holderId: 'S1', itemId: 'd2', view: { ...VIEW, group: 'item', holderId: 'S1', itemId: 'd2' } }])
  })

  it('is offered in the detail pane, for the pane’s link, described as closing the dialog', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    const open = w.find('.mlv-pane .mlv-pane-holder')
    expect(open.text()).toBe('Open Ledger on its Data tab')
    expect(describedBy(w, open)).toBe('closes this dialog')
    await open.trigger('click')
    expect(openedHolders).toEqual([{ holderId: 'S1', itemId: 'd2', view: { ...VIEW, holderId: 'S1', itemId: 'd2' } }])
  })

  it('takes the view with it: the search, the chips, the types, the values and the grouping', async () => {
    const w = await mountTab()
    await w.find('.mlv-search').setValue('card')
    await chip(w, '.mlv-chip-nr')
    await w.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    await w.findAll('.mlv-holder-link')[0].trigger('click')
    expect((openedHolders[0] as any).view).toMatchObject({ ...VIEW, search: 'card', notRecorded: true, group: 'item' })
  })

  it('takes the optional chip with it', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-chip-optional')
    await w.findAll('.mlv-holder-link')[0].trigger('click')
    expect((openedHolders[0] as any).view).toMatchObject({ ...VIEW, notRecordedOptional: true })
  })
})

describe('coming back to the view as it was', () => {
  it('opens the group of the holder that was followed, in a long table that starts collapsed, and focuses its name', async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({ id: `m${i + 1}`, name: `Item ${i + 1}` }))
    flow.$patch({
      dataItems: items as any,
      nodes: [node('S1', 'STORE', 'Ledger', items.map(i => i.id)), node('P1', 'PROCESS', 'Payments', ['m1'])] as any,
    })
    m.getLinkValues.mockResolvedValue([...items.map(i => link('S1', i.id, {})), link('P1', 'm1', {})])
    initialView = { group: 'holder', holderId: 'P1' }
    const w = await mountTab()
    await flushPromises()
    expect(rows(w)).toEqual(['P1/m1'])
    const payments = w.findAll('.mlv-holder-link').find(b => b.text() === 'Payments')!
    expect(document.activeElement).toBe(payments.element)
  })

  it('opens the group of the item, and focuses the row’s holder, when grouped by item', async () => {
    initialView = { group: 'item', holderId: 'P1', itemId: 'd1' }
    const w = await mountTab()
    await flushPromises()
    expect(document.activeElement).toBe(row(w, 'P1', 'd1').find('.mlv-holder-link').element)
  })
})

describe('the view it opens with', () => {
  it('lists and groups as a link or a return asks, from the first read', async () => {
    initialView = { notRecorded: true, group: 'item' }
    const w = await mountTab()
    // The gaps only: Logs is held by the root alone, where its value is optional.
    expect(groups(w)).toEqual(['Card', 'Mail'])
    expect(w.find('.mlv-chip-nr').attributes('aria-pressed')).toBe('true')
    expect(rows(w)).not.toContain('S1/d1')
  })

  it('takes back the optional chip, pressed, with its list', async () => {
    initialView = { notRecordedOptional: true }
    const w = await mountTab()
    expect(w.find('.mlv-chip-optional').attributes('aria-pressed')).toBe('true')
    expect(rows(w)).toEqual(['B0/d3', 'E1/d1'])
    await chip(w, '.mlv-clear-filters')
    expect(w.find('.mlv-chip-optional').attributes('aria-pressed')).toBe('false')
    expect(rows(w).length).toBe(6)
  })

  it('takes back a search and the other chips', async () => {
    initialView = { search: 'mail', disagree: false, types: ['STORE'], group: 'holder' }
    const w = await mountTab()
    expect((w.find('.mlv-search').element as HTMLInputElement).value).toBe('mail')
    expect(rows(w)).toEqual(['S1/d2'])
  })
})

describe('a group’s caret', () => {
  it('says what it does to the group it names', async () => {
    const w = await mountTab()
    const caret = w.findAll('.mlv-caret')[0]
    expect(caret.attributes('aria-label')).toBe('Collapse Ledger')
    await caret.trigger('click')
    await flushPromises()
    expect(w.findAll('.mlv-caret')[0].attributes('aria-label')).toBe('Expand Ledger')
  })
})

describe('the rows', () => {
  it('lists every link once, holders sorted store, boundary, process, external entity, and leaves out other nodes', async () => {
    const w = await mountTab()
    expect(groups(w)).toEqual(['Ledger', 'Root', 'Zone A', 'Payments', 'Bank'])
    expect(rows(w)).toEqual(['S1/d1', 'S1/d2', 'B0/d3', 'B1/d2', 'P1/d1', 'E1/d1'])
  })

  it('groups by data item, with the holder and its zone in each row', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-group-by-item')
    expect(groups(w)).toEqual(['Card', 'Mail', 'Logs'])
    expect(rows(w)).toEqual(['S1/d1', 'P1/d1', 'E1/d1', 'S1/d2', 'B1/d2', 'B0/d3'])
    expect(w.find('th.mlv-col-zone').exists()).toBe(true)
    expect(row(w, 'S1', 'd1').find('.mlv-zone').text()).not.toBe('')
  })

  it('drops the Zone column while the detail pane is open', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-group-by-item')
    await openCell(w, 'S1', 'd1')
    expect(w.find('.mlv-pane').exists()).toBe(true)
    expect(w.find('th.mlv-col-zone').exists()).toBe(false)
  })

  it('gives the Zone column and the name\'s width back when the open holding leaves the list, as by an Undo of a Link', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-group-by-item')
    await openCell(w, 'S1', 'd2')
    expect(w.find('.mlv-body').classes()).toContain('mlv-body--pane')
    // The item unticked from its holder: the holding is no longer listed.
    flow.$patch({ nodes: flow.nodes.map((n: any) => (n.id === 'S1' ? node('S1', 'STORE', 'Ledger', ['d1']) : n)) as any })
    await flushPromises()
    expect(w.find('.mlv-pane').exists()).toBe(false)
    expect(w.find('.mlv-body').classes()).not.toContain('mlv-body--pane')
    expect(w.find('th.mlv-col-zone').exists()).toBe(true)
  })

  it('marks each row in the words of the expanded view, for a screen reader, with its name', async () => {
    const w = await mountTab()
    expect(marks(w, 'S1', 'd1')).toEqual(['Values disagree'])
    expect(marks(w, 'S1', 'd2')).toEqual(['Not recorded'])
    expect(marks(w, 'P1', 'd1')).toEqual(['Not recorded'])
    expect(marks(w, 'E1', 'd1')).toEqual(['Not recorded, optional'])
    expect(marks(w, 'B1', 'd2')).toEqual([])
    // Read as part of the name: no description that points elsewhere.
    const name = row(w, 'S1', 'd1').find('th.mlv-name')
    expect(name.attributes('aria-describedby')).toBeUndefined()
    expect(name.find('.mlv-row-marks').classes()).toContain('mlv-sr')
  })

  it('shows an empty optional cell as Not recorded, dashed, and a gap ringed, so the line tells them apart', async () => {
    const w = await mountTab()
    const optional = row(w, 'E1', 'd1').find(`.link-cell[data-key="${LEVEL}"]`)
    expect(optional.text()).toBe('Not recorded')
    expect(optional.classes()).toContain('link-cell--dashed')
    expect(optional.classes()).not.toContain('link-cell--ring')
    expect(optional.attributes('aria-label')).toMatch(/: Not recorded, optional, open to edit$/)
    const gap = row(w, 'S1', 'd2').find(`.link-cell[data-key="${LEVEL}"]`)
    expect(gap.text()).toBe('Not recorded')
    expect(gap.classes()).toContain('link-cell--ring')
    expect(gap.classes()).not.toContain('link-cell--dashed')
  })

  it('has no column of marks, so the columns never move as a mark comes and goes', async () => {
    const w = await mountTab()
    expect(w.find('.mlv-col-marks').exists()).toBe(false)
    expect(w.find('.mlv-marks').exists()).toBe(false)
    // The tick, the name, the classification and two fields; the filler is no heading.
    expect(w.findAll('thead th').length).toBe(3 + 2)
  })

  it('sizes its columns: the tick, the name, the zone or the classification and each field, and a filler that takes the rest', async () => {
    const w = await mountTab()
    const columns = () => w.findAll('table.mlv-table col').map(c => c.classes()[0])
    expect(columns()).toEqual(['mlv-col-tick', 'mlv-col-name', 'mlv-col-class', 'mlv-col-field', 'mlv-col-field', 'mlv-col-fill'])
    await chip(w, '.mlv-group-by-item')
    expect(columns()).toEqual(['mlv-col-tick', 'mlv-col-name', 'mlv-col-zone', 'mlv-col-field', 'mlv-col-field', 'mlv-col-fill'])
  })

  it('fills each row to the end with an empty cell a screen reader skips, and a group row spans it', async () => {
    const w = await mountTab()
    const fill = row(w, 'S1', 'd1').find('td.mlv-fill')
    expect(fill.attributes('aria-hidden')).toBe('true')
    expect(fill.text()).toBe('')
    expect(w.find('thead td.mlv-fill').attributes('aria-hidden')).toBe('true')
    expect(w.find('tr.mlv-group th').attributes('colspan')).toBe(String(3 + 2 + 1))
  })

  it('groups by holder or by item with one labelled segmented control', async () => {
    const w = await mountTab()
    const group = w.find('.mlv-group-seg')
    expect(group.attributes('role')).toBe('group')
    expect(group.attributes('aria-label')).toBe('Group rows by')
    expect(group.findAll('button').map(b => [b.text(), b.attributes('aria-pressed')])).toEqual([['Holder', 'true'], ['Data item', 'false']])
    await chip(w, '.mlv-group-by-item')
    expect(group.findAll('button').map(b => b.attributes('aria-pressed'))).toEqual(['false', 'true'])
  })

  it('heads each field with its module above its title', async () => {
    const w = await mountTab()
    const heading = w.findAll('thead th')[3]
    expect(heading.find('.mlv-col-module').text()).toBe('Example')
    expect(heading.find('.mlv-col-title').text()).toBe('Level')
  })

  it('shows a disagreeing value and a refused save as small marks by the name, said once, in its description', async () => {
    m.setLinkValues.mockResolvedValueOnce({ written: 0, refused: [{ index: 0, holderId: 'S1', dataItemId: 'd2', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    const w = await mountTab()
    const disagree = row(w, 'S1', 'd1').find('th.mlv-name .mlv-mark-disagree')
    expect(disagree.attributes('title')).toBe('Values disagree')
    expect(disagree.attributes('aria-hidden')).toBe('true')
    expect(marks(w, 'S1', 'd1')).toEqual(['Values disagree'])
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await edits.save(true)
    await flushPromises()
    expect(row(w, 'S1', 'd2').find('th.mlv-name .mlv-mark-notsaved').attributes('title')).toBe('Not saved')
    expect(marks(w, 'S1', 'd2')).toContain('Not saved')
  })

  it('marks a row with unsaved changes with a bar at its start, and says so with its name', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    expect(row(w, 'S1', 'd2').classes()).toContain('mlv-row--dirty')
    expect(row(w, 'S1', 'd1').classes()).not.toContain('mlv-row--dirty')
    expect(marks(w, 'S1', 'd2')).toContain('Unsaved changes')
  })

  it('heads a holder’s group with its type icon, its name as a link, its type and zone, and its count', async () => {
    const w = await mountTab()
    const ledger = w.findAll('tr.mlv-group').find(g => g.find('.mlv-group-name').text() === 'Ledger')!
    expect(ledger.find('.mlv-group-icon').attributes('aria-hidden')).toBe('true')
    expect(ledger.find('.mlv-holder-link').exists()).toBe(true)
    expect(ledger.find('.mlv-group-detail').text()).toContain('Store')
    expect(ledger.find('.mlv-group-count').text()).toBe('2 items · 1 not recorded')
    // The caret is drawn, not a glyph a screen reader would read.
    const caret = ledger.find('.mlv-caret')
    expect(caret.find('svg').attributes('aria-hidden')).toBe('true')
    expect(caret.text()).toBe('')
    expect(caret.attributes('aria-label')).toBe('Collapse Ledger')
  })

  it('has a caption, column headings and group rows a screen reader can read as such', async () => {
    const w = await mountTab()
    expect(w.find('table.mlv-table caption').text()).toBe('Data holdings of this model')
    expect(w.findAll('thead th').every(th => th.attributes('scope') === 'col')).toBe(true)
    expect(w.findAll('tr.mlv-group th').every(th => th.attributes('scope') === 'rowgroup')).toBe(true)
  })

  it('says when the model has no link', async () => {
    flow.$patch({ nodes: [node('S1', 'STORE', 'Ledger', [])] as any, defaultBoundary: node('B0', 'BOUNDARY', 'Root', []) as any })
    const w = await mountTab()
    expect(w.find('.mlv-empty').text()).toBe('No component or boundary is linked to a data item yet. Link one from its Data tab (Related).')
  })
})

describe('groups', () => {
  const many = () => {
    const items = Array.from({ length: 51 }, (_, i) => ({ id: `i${i}`, name: `Item ${i}` }))
    flow.$patch({
      dataItems: items as any,
      nodes: [node('S1', 'STORE', 'Ledger', items.map(i => i.id)), node('P1', 'PROCESS', 'Payments', ['i0'])] as any,
      defaultBoundary: node('B0', 'BOUNDARY', 'Root', []) as any,
    })
    m.getLinkValues.mockResolvedValue([])
  }

  it('start collapsed above 50 links, and open with Expand all and close with Collapse all', async () => {
    many()
    const w = await mountTab()
    expect(rows(w)).toEqual([])
    expect(w.find('.mlv-caret').attributes('aria-expanded')).toBe('false')
    await chip(w, '.mlv-toggle-all')
    expect(rows(w).length).toBe(52)
    await chip(w, '.mlv-toggle-all')
    expect(rows(w)).toEqual([])
  })

  it('stay open at 50 links or fewer, and collapse one at a time', async () => {
    const w = await mountTab()
    expect(rows(w).length).toBe(6)
    await w.find('.mlv-caret').trigger('click')
    await flushPromises()
    expect(rows(w)).not.toContain('S1/d1')
  })

  it('open where a filter finds a match', async () => {
    many()
    const w = await mountTab()
    await w.find('.mlv-search').setValue('pay')
    await flushPromises()
    expect(rows(w)).toEqual(['P1/i0'])
  })
})

describe('filters', () => {
  it('search item and holder names', async () => {
    const w = await mountTab()
    await w.find('.mlv-search').setValue('mail')
    await flushPromises()
    expect(rows(w)).toEqual(['S1/d2', 'B1/d2'])
  })

  it('list the gaps, those not recorded where a value is wanted, and count as many as they list', async () => {
    const w = await mountTab()
    // A ring, as the cells of a gap have.
    expect(w.find('.mlv-chip-nr .mlv-ring').attributes('aria-hidden')).toBe('true')
    expect(w.find('.mlv-chip-nr').text()).toBe('Not recorded · 2')
    await chip(w, '.mlv-chip-nr')
    expect(rows(w)).toEqual(['S1/d2', 'P1/d1'])
    // Only optional ones on the external entity and the root: not listed.
    expect(rows(w)).not.toContain('E1/d1')
    expect(rows(w)).not.toContain('B0/d3')
  })

  it('list the optional ones not recorded on their own chip, after the gaps’ chip, and count as many as they list', async () => {
    const w = await mountTab()
    const bar = w.findAll('.mlv-chip').map(c => c.classes().find(name => name.startsWith('mlv-chip-')))
    expect(bar.indexOf('mlv-chip-optional')).toBe(bar.indexOf('mlv-chip-nr') + 1)
    // A dashed ring, as the cells of an optional value have.
    expect(w.find('.mlv-chip-optional .mlv-dash-ring').attributes('aria-hidden')).toBe('true')
    expect(w.find('.mlv-chip-optional').text()).toBe('Not recorded, optional · 2')
    expect(w.find('.mlv-chip-optional').attributes('aria-pressed')).toBe('false')
    await chip(w, '.mlv-chip-optional')
    expect(w.find('.mlv-chip-optional').attributes('aria-pressed')).toBe('true')
    expect(w.find('.mlv-chip-nr').attributes('aria-pressed')).toBe('false')
    expect(rows(w)).toEqual(['B0/d3', 'E1/d1'])
  })

  it('list either kind with both chips pressed: what the expanded view’s Not recorded lists for each holder', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-chip-nr')
    await chip(w, '.mlv-chip-optional')
    expect(rows(w)).toEqual(['S1/d2', 'B0/d3', 'P1/d1', 'E1/d1'])
    const expanded = store.links()
      .filter(({ holder, itemId }) => store.unrecordedItemIds(holder, [itemId]).length > 0)
      .map(({ holder, itemId }) => `${holder.id}/${itemId}`)
    expect([...rows(w)].sort()).toEqual([...expanded].sort())
  })

  it('count the optional ones as the cells show them, unsaved changes included', async () => {
    const w = await mountTab()
    await openCell(w, 'E1', 'd1')
    await type(w, LEVEL, 'low')
    await type(w, MODE, 'on')
    expect(w.find('.mlv-chip-optional').text()).toBe('Not recorded, optional · 1')
    expect(w.find('.mlv-chip-nr').text()).toBe('Not recorded · 2')
  })

  it('offer the optional chip only while there are such holdings, or while it is pressed, and keep focus when it goes', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-chip-optional')
    const filled = { [LEVEL]: 'low', [MODE]: 'on' }
    m.getLinkValues.mockResolvedValue(LINKS().map(l => (l.holderId === 'E1' || l.holderId === 'B0' ? { ...l, values: filled } : l)))
    await store.reload()
    await flushPromises()
    // Still shown while pressed, at zero.
    expect(w.find('.mlv-chip-optional').text()).toBe('Not recorded, optional · 0')
    ;(w.find('.mlv-chip-optional').element as HTMLElement).focus()
    await chip(w, '.mlv-chip-optional')
    expect(w.find('.mlv-chip-optional').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('.mlv-search').element)
  })

  it('offer no optional chip in the Not linked view', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-view-hints')
    expect(w.find('.mlv-chip-nr').exists()).toBe(false)
    expect(w.find('.mlv-chip-optional').exists()).toBe(false)
  })

  it('list the holdings whose edges disagree', async () => {
    const w = await mountTab()
    expect(w.find('.mlv-chip-disagree').text()).toBe('Values disagree · 1')
    await chip(w, '.mlv-chip-disagree')
    expect(rows(w)).toEqual(['S1/d1'])
  })

  it('keep focus in the view when Values disagree, unpressed at zero, goes', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-chip-disagree')
    m.getLinkValues.mockResolvedValue(LINKS().map(l => ({ ...l, conflicts: {} })))
    await store.reload()
    await flushPromises()
    // Still shown while pressed, at zero.
    expect(w.find('.mlv-chip-disagree').text()).toBe('Values disagree · 0')
    ;(w.find('.mlv-chip-disagree').element as HTMLElement).focus()
    await chip(w, '.mlv-chip-disagree')
    expect(w.find('.mlv-chip-disagree').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('.mlv-search').element)
  })

  it('offer no Values disagree chip when no holding’s edges disagree', async () => {
    m.getLinkValues.mockResolvedValue(LINKS().map(l => ({ ...l, conflicts: {} })))
    const w = await mountTab()
    expect(w.find('.mlv-chip-disagree').exists()).toBe(false)
  })

  it('list one holder type, its chip named in the plural with its icon', async () => {
    const w = await mountTab()
    expect(w.findAll('.mlv-type').map(t => t.text())).toEqual(['Stores', 'Boundaries', 'Processes', 'External entities'])
    expect(w.find('.mlv-type .mlv-type-icon').attributes('aria-hidden')).toBe('true')
    await chip(w, '.mlv-type[data-type="BOUNDARY"]')
    expect(rows(w)).toEqual(['B0/d3', 'B1/d2'])
  })

  it('list a value, an incomplete value, or no value, per column, from compact selects named by their column', async () => {
    const w = await mountTab()
    const levelSelect = `select.mlv-value[data-key="${LEVEL}"]`
    const modeSelect = `select.mlv-value[data-key="${MODE}"]`
    // Chip height: the column's title as faint text before the field, and the field's name; no floating label.
    const selects = w.findAllComponents({ name: 'VSelect' }).filter(s => s.find('select.mlv-value-filter').exists())
    expect(selects.map(s => s.props('label'))).toEqual(['', ''])
    expect(w.findAll('select.mlv-value-filter').map(s => s.attributes('aria-label'))).toEqual(['Level', 'Mode'])
    expect(w.findAll('.mlv-value-title').map(t => t.text())).toEqual(['Level', 'Mode'])
    // "Nothing recorded": the chip's Not recorded means the gaps, so a column's empty value has its own words.
    expect(w.find(modeSelect).findAll('option').map(o => o.text())).toEqual(['Any value', 'Off', 'On', 'Off: Say why it is off.', 'Nothing recorded'])
    await pickValue(w, levelSelect, 'high')
    expect(rows(w)).toEqual(['B1/d2'])
    await pickValue(w, levelSelect, '')
    await pickValue(w, modeSelect, 'incomplete:0')
    expect(rows(w)).toEqual(['P1/d1'])
    await pickValue(w, modeSelect, '')
    await pickValue(w, levelSelect, '__none')
    expect(rows(w)).toEqual(['S1/d2', 'B0/d3', 'P1/d1', 'E1/d1'])
  })

  it('clear together, and say when nothing matches', async () => {
    const w = await mountTab()
    await w.find('.mlv-search').setValue('nothing like it')
    await flushPromises()
    expect(w.find('.mlv-no-match').text()).toContain('No holdings match these filters')
    await chip(w, '.mlv-clear-filters')
    expect(rows(w).length).toBe(6)
    expect(w.find('.mlv-clear-filters').exists()).toBe(false)
  })

  it('keep a row listed after a save fixes it, until the filter is chosen again', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-chip-nr')
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'low')
    m.getLinkValues.mockResolvedValue(LINKS().map(l => (l.holderId === 'S1' && l.dataItemId === 'd2' ? link('S1', 'd2', { [LEVEL]: 'low', [MODE]: 'on' }) : l)))
    await edits.save(true)
    await flushPromises()
    expect(rows(w)).toContain('S1/d2')
    await chip(w, '.mlv-chip-nr')
    await chip(w, '.mlv-chip-nr')
    expect(rows(w)).not.toContain('S1/d2')
  })

})

describe('the footer', () => {
  it('says in one sentence how many holdings and holders there are, the gaps, those incomplete, and the hints it does not count', async () => {
    const w = await mountTab()
    expect(w.find('.mlv-footer').text()).toBe('6 linked · 5 holders · 2 not recorded (1 incomplete) · 2 optional, not counted')
  })

  it('counts the gaps as the Not recorded chip does', async () => {
    const w = await mountTab()
    expect(w.find('.mlv-footer').text()).toContain('· 2 not recorded (1 incomplete) ·')
    expect(w.find('.mlv-chip-nr').text()).toBe('Not recorded · 2')
  })

  it('counts what the cells show, unsaved changes included, and says so', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'low')
    await type(w, MODE, 'on')
    expect(w.find('.mlv-footer').text())
      .toBe('Counts include unsaved changes: 6 linked · 5 holders · 1 not recorded (1 incomplete) · 2 optional, not counted')
    expect(w.find('.mlv-chip-nr').text()).toBe('Not recorded · 1')
  })

  it('names one of each in the singular, and leaves out what it has none of', async () => {
    flow.$patch({ nodes: [node('S1', 'STORE', 'Ledger', ['d1'])] as any, defaultBoundary: node('B0', 'BOUNDARY', 'Root', []) as any })
    m.getLinkValues.mockResolvedValue([link('S1', 'd1', { [LEVEL]: 'low' })])
    const w = await mountTab()
    expect(w.find('.mlv-footer').text()).toBe('1 linked · 1 holder · 1 not recorded')
  })
})

describe('the detail pane', () => {
  it('opens on a cell, marks an edit in its row and cell, and gives focus back to the cell on close', async () => {
    const w = await mountTab()
    const cell = await openCell(w, 'S1', 'd2')
    expect(w.find('.mlv-pane .lv-item-name').text()).toBe('Mail')
    await type(w, LEVEL, 'high')
    expect(marks(w, 'S1', 'd2')).toContain('Unsaved changes')
    expect(row(w, 'S1', 'd2').find(`.link-cell[data-key="${LEVEL}"]`).text()).toBe('High')
    await w.find('.mlv-pane-close').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-pane').exists()).toBe(false)
    expect(document.activeElement).toBe(row(w, 'S1', 'd2').find(`.link-cell[data-key="${LEVEL}"]`).element)
    expect(cell.exists()).toBe(true)
  })

  it('opens with focus in the cell\'s question, in its own input, not in the hidden one a chosen value adds before it', async () => {
    await store.ensure('M1')
    await flushPromises()
    wrapper = mount(Host, {
      global: { components: { ...dialogStubs, VTextField: HiddenFirstFieldStub }, plugins: [datePlugin] },
      attachTo: document.body,
    })
    await flushPromises()
    await openCell(wrapper, 'S1', 'd2')
    const question = wrapper.find(`.mlv-pane [data-field-key="${LEVEL}"]`)
    expect(question.find('input[type="hidden"]').exists()).toBe(true)
    expect(document.activeElement).toBe(question.find('input.stub-visible').element)
  })

  it('narrows the list\'s name column while it is open, so a field column beside it is not pushed out of sight', async () => {
    const w = await mountTab()
    expect(w.find('.mlv-body').classes()).not.toContain('mlv-body--pane')
    await openCell(w, 'S1', 'd2')
    expect(w.find('.mlv-body').classes()).toContain('mlv-body--pane')
    await w.find('.mlv-pane-close').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-body').classes()).not.toContain('mlv-body--pane')
  })
})

describe('while the values are not read', () => {
  it('says they are loading, with no rows, counts or marks', async () => {
    const pending = deferred<any>()
    m.getLinkValues.mockReturnValueOnce(pending.promise)
    void store.ensure('M1')
    const w = await mountTab(false)
    expect(w.find('.mlv-read-state').text()).toBe('Loading holding details…')
    expect(rows(w)).toEqual([])
    expect(w.find('.mlv-chip-nr').exists()).toBe(false)
    expect(w.find('.mlv-footer').exists()).toBe(false)
    pending.resolve(LINKS())
    await flushPromises()
    expect(rows(w).length).toBe(6)
  })

  it('says they could not be read, offers Try again, and keeps the edits', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await store.reload()
    await flushPromises()
    expect(w.find('.mlv-read-state').text()).toContain('Holding details could not be read')
    await w.find('.mlv-retry').trigger('click')
    expect(retry).toHaveBeenCalledTimes(1)
    expect(edits.dirty.value).toBe(true)
  })

  it('comes back as it was after a save that read the whole model again', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    const payments = w.findAll('tr.mlv-group').find(g => g.text().includes('Payments'))!
    await payments.find('.mlv-caret').trigger('click')
    await w.find(`tr.mlv-row[data-holder="S1"][data-item="d1"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
    await flushPromises()
    const reread = deferred<any>()
    m.getLinkValues.mockReturnValueOnce(reread.promise)
    const saving = edits.save(true)
    await flushPromises()
    expect(w.find('.mlv-read-state').text()).toBe('Loading holding details…')
    reread.resolve(LINKS())
    await saving
    await flushPromises()
    expect(w.find('.mlv-pane .lv-item-name').text()).toBe('Card')
    expect(rows(w)).not.toContain('P1/d1')
  })

  it('maps what a save wrote even when the read after it fails', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    m.setLinkValues.mockResolvedValueOnce({ written: 1, refused: [{ index: 1, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    expect(await edits.save(true)).toBe(false)
    await flushPromises()
    expect(edits.changed('S1', 'd2')).toBe(false)
    expect(edits.notSaved('P1', 'd1')).toBe(true)
    expect(w.find('.mlv-retry').exists()).toBe(true)
  })

  it('keeps the rows a save across holders fixed, under the filter that listed them', async () => {
    const w = await mountTab()
    await chip(w, '.mlv-chip-nr')
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'low')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    const fixed = (l: any) => ((l.holderId === 'S1' && l.dataItemId === 'd2') || l.holderId === 'P1'
      ? link(l.holderId, l.dataItemId, { [LEVEL]: 'low', [MODE]: 'on' })
      : l)
    m.getLinkValues.mockResolvedValue(LINKS().map(fixed))
    await edits.save(true)
    await flushPromises()
    expect(rows(w)).toContain('S1/d2')
    expect(rows(w)).toContain('P1/d1')
  })

  it('moves focus to Try again when a read fails under a field of the pane', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    ;(w.find(`[data-field-key="${LEVEL}"] input`).element as HTMLElement).focus()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await store.reload()
    await flushPromises()
    expect(w.find('.mlv-read-state').attributes('role')).toBe('status')
    expect(document.activeElement).toBe(w.find('.mlv-retry').element)
  })
})

describe('counts and marks, as saved', () => {
  it('counts each group as the footer does', async () => {
    const w = await mountTab()
    const count = (name: string) => w.findAll('tr.mlv-group').find(g => g.find('.mlv-group-name').text() === name)!.find('.mlv-group-count').text()
    expect(count('Ledger')).toBe('2 items · 1 not recorded')
    expect(count('Bank')).toBe('1 item · 1 optional')
  })

  it('lists by what the cell shows under a column’s Not recorded, as the chip and the footer count', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'low')
    await pickValue(w, `select.mlv-value[data-key="${LEVEL}"]`, '__none')
    expect(rows(w)).not.toContain('S1/d2')
    expect(rows(w)).toContain('B0/d3')
  })

  it('asks before Revert takes back more than one link', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect(edits.dirty.value).toBe(true)
    expect(w.find('.mlv-revert-confirm').text()).toContain('Revert 2 holdings?')
    await w.find('.mlv-revert-all').trigger('click')
    await flushPromises()
    expect(edits.dirty.value).toBe(false)
  })

  it('moves focus into the Revert confirm and back on Cancel, and drops the confirm when the edits change', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.mlv-revert-all').element)
    await w.find('.mlv-revert-cancel').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.mlv-revert').element)
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    await openCell(w, 'E1', 'd1')
    await type(w, LEVEL, 'low')
    expect(w.find('.mlv-revert-confirm').exists()).toBe(false)
  })

  it('drops the Revert confirm when a save starts', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(answer.promise)
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    const saving = edits.save(true)
    await flushPromises()
    expect(w.find('.mlv-revert-confirm').exists()).toBe(false)
    answer.resolve({ written: 2, refused: [], unsent: [] })
    await saving
  })

  it('clears the search on Esc there, and lets the Esc go no further', async () => {
    const w = await mountTab()
    const outside = vi.fn()
    w.find('.host-form').element.addEventListener('keydown', outside)
    await w.find('.mlv-search').setValue('mail')
    await w.find('.mlv-search').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect((w.find('.mlv-search').element as HTMLInputElement).value).toBe('')
    expect(outside).not.toHaveBeenCalled()
  })
})

describe('keyboard and focus', () => {
  it('goes into the pane on the field of the cell that opened it', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2', MODE)
    expect(document.activeElement).toBe(w.find(`.mlv-pane [data-field-key="${MODE}"] input`).element)
    expect(w.find('.mlv-pane').attributes('aria-label')).toBe('Mail at Ledger')
  })


  it('closes the pane on Esc there, and lets the Esc go no further', async () => {
    const w = await mountTab()
    const outside = vi.fn()
    w.find('.host-form').element.addEventListener('keydown', outside)
    await openCell(w, 'S1', 'd2')
    await w.find(`.mlv-pane [data-field-key="${LEVEL}"] input`).trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(w.find('.mlv-pane').exists()).toBe(false)
    expect(outside).not.toHaveBeenCalled()
  })

  it('keeps focus on one Expand and Collapse button, and gives Clear filters focus to the search', async () => {
    const w = await mountTab()
    const toggle = w.find('.mlv-toggle-all')
    ;(toggle.element as HTMLElement).focus()
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.text()).toBe('Expand all')
    expect(document.activeElement).toBe(toggle.element)
    await w.find('.mlv-search').setValue('mail')
    await chip(w, '.mlv-clear-filters')
    expect(document.activeElement).toBe(w.find('.mlv-search').element)
  })

  it('offers Revert only while something is unsaved', async () => {
    const w = await mountTab()
    expect(w.find('.mlv-revert').exists()).toBe(false)
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    expect(w.find('.mlv-revert').exists()).toBe(true)
  })

  it('puts focus in the search when a save takes Revert away under it', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    ;(w.find('.mlv-revert').element as HTMLElement).focus()
    await edits.save(true)
    await flushPromises()
    expect(w.find('.mlv-revert').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('.mlv-search').element)
  })

  it('puts focus in the search when a save starts with focus on Revert, which it disables', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(answer.promise)
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    ;(w.find('.mlv-revert').element as HTMLElement).focus()
    const saving = edits.save(true)
    await flushPromises()
    expect(w.find('.mlv-revert').attributes('disabled')).toBeDefined()
    expect(document.activeElement).toBe(w.find('.mlv-find').element)
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await saving
  })

  it('takes the main search, by a class of its own, wherever focus goes to the search', async () => {
    const w = await mountTab()
    const find = w.findAll('.mlv-find')
    expect(find.length).toBe(1)
    expect(find[0].attributes('aria-label')).toBe('Search items or holders')
    await w.find('.mlv-find').setValue('mail')
    await chip(w, '.mlv-clear-filters')
    expect(document.activeElement).toBe(find[0].element)
  })

  it('puts focus in the search when a save drops the Revert confirm under it', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(answer.promise)
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.mlv-revert-all').element)
    const saving = edits.save(true)
    await flushPromises()
    expect(w.find('.mlv-revert-confirm').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('.mlv-search').element)
    answer.resolve({ written: 2, refused: [], unsent: [] })
    await saving
  })

  it('gives focus to the status line after Revert', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    await w.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.mlv-status').element)
  })

  it('names each row by its first cell', async () => {
    const w = await mountTab()
    expect(row(w, 'S1', 'd1').find('th.mlv-name').attributes('scope')).toBe('row')
  })

  it('keeps open groups when the grouping chosen is the one shown', async () => {
    const w = await mountTab()
    await w.find('.mlv-caret').trigger('click')
    await chip(w, '.mlv-group-by-holder')
    expect(rows(w)).not.toContain('S1/d1')
    expect(rows(w)).toContain('P1/d1')
  })

  it('says how many holdings have unsaved changes in its status line', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    await type(w, LEVEL, 'high')
    expect(w.find('.mlv-status').text()).toBe('1 holding has unsaved changes')
    await openCell(w, 'P1', 'd1')
    await type(w, LEVEL, 'low')
    expect(w.find('.mlv-status').text()).toBe('2 holdings have unsaved changes')
  })

  it('opens the holder from the pane’s own header, beside Close', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd2')
    const head = w.find('.mlv-pane .lv-header')
    expect(head.find('.mlv-pane-holder').text()).toBe('Open Ledger on its Data tab')
    expect(head.find('.mlv-pane-close').attributes('aria-label')).toBe('Close the detail')
    expect(w.find('.mlv-pane-head').exists()).toBe(false)
  })
})

describe('bulk set', () => {
  const tick = async (w: VueWrapper, holder: string, item: string) => {
    await row(w, holder, item).find('input.mlv-tick').setValue(true)
    await flushPromises()
  }
  const choose = (w: VueWrapper, selector: string, value: string) => pickValue(w, selector, value)
  const optionTexts = (w: VueWrapper, selector: string) => w.find(selector).findAll('option').map(o => o.text())
  /** Picks a select's option by the text a person reads. */
  const pickText = async (w: VueWrapper, selector: string, text: string) => {
    const option = w.find(selector).findAll('option').find(o => o.text() === text)!
    await w.find(selector).setValue(option.attributes('value') ?? '')
    await flushPromises()
  }

  it('names each row’s tick by its link and its marks', async () => {
    const w = await mountTab()
    expect(row(w, 'S1', 'd2').find('input.mlv-tick').attributes('aria-label')).toBe('Tick Mail at Ledger: Not recorded')
    expect(row(w, 'B1', 'd2').find('input.mlv-tick').attributes('aria-label')).toBe('Tick Mail at Zone A')
  })

  it('names its filters and its bar for holdings', async () => {
    const w = await mountTab()
    expect(w.find('[role="group"][aria-label="Filter the holdings"]').exists()).toBe(true)
    await tick(w, 'S1', 'd1')
    expect(w.find('.mlv-bulk').attributes('aria-label')).toBe('Set for ticked holdings')
    await w.find('.mlv-bulk-clear').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-bulk-live').text()).toBe('No holdings ticked')
  })

  it('ticks a group’s shown rows from its header, and shows when only some are ticked', async () => {
    const w = await mountTab()
    const ledger = w.findAll('tr.mlv-group').find(g => g.find('.mlv-group-name').text() === 'Ledger')!
    expect(ledger.find('input.mlv-group-tick').attributes('aria-label')).toBe('Tick the 2 shown holdings in Ledger')
    await ledger.find('input.mlv-group-tick').setValue(true)
    await flushPromises()
    expect(row(w, 'S1', 'd1').classes()).toContain('mlv-row--ticked')
    expect((row(w, 'S1', 'd1').find('input.mlv-tick').element as HTMLInputElement).checked).toBe(true)
    expect((row(w, 'S1', 'd2').find('input.mlv-tick').element as HTMLInputElement).checked).toBe(true)
    await row(w, 'S1', 'd1').find('input.mlv-tick').setValue(false)
    await flushPromises()
    expect((ledger.find('input.mlv-group-tick').element as HTMLInputElement).indeterminate).toBe(true)
  })

  it('ticks only the rows a filter shows in the group', async () => {
    const w = await mountTab()
    await w.find('.mlv-search').setValue('card')
    await flushPromises()
    const ledger = w.findAll('tr.mlv-group').find(g => g.find('.mlv-group-name').text() === 'Ledger')!
    expect(ledger.find('input.mlv-group-tick').attributes('aria-label')).toBe('Tick the 1 shown holding in Ledger')
    await ledger.find('input.mlv-group-tick').setValue(true)
    await flushPromises()
    expect(w.find('.mlv-bulk-count').text()).toBe('1 ticked')
  })

  it('ticks every matching row, collapsed groups included, and counts what is out of view', async () => {
    const w = await mountTab()
    await w.find('.mlv-caret').trigger('click')
    expect(w.find('.mlv-tick-all').text()).toBe('Tick all 6 matching')
    await w.find('.mlv-tick-all').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-bulk-count').text()).toBe('6 ticked (2 in collapsed groups)')
    expect(w.find('.mlv-bulk-count').attributes('aria-live')).toBeUndefined()
    expect(w.find('.mlv-bulk-live').attributes('aria-live')).toBe('polite')
    expect(w.find('.mlv-bulk-live').text()).toBe('6 ticked')
    await w.find('.mlv-search').setValue('mail')
    await flushPromises()
    expect(w.find('.mlv-bulk-count').text()).toBe('6 ticked (4 hidden by filters)')
  })

  it('offers a field to set only with more than one column, and each value of it', async () => {
    const w = await mountTab()
    await tick(w, 'S1', 'd1')
    expect(optionTexts(w, 'select.mlv-bulk-field')).toEqual(['Level', 'Mode'])
    expect(optionTexts(w, 'select.mlv-bulk-value')).toEqual(['Choose a value', 'Not recorded (clear the value)', 'Low', 'High'])
    wrapper?.unmount()
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: { ...example, columns: [LEVEL] } }])
    setActivePinia(createPinia())
    flow = useFlowStore()
    flow.$patch({
      modelId: 'M1',
      defaultBoundaryId: 'B0',
      defaultBoundary: node('B0', 'BOUNDARY', 'Root', ['d3']) as any,
      dataItems: [{ id: 'd1', name: 'Card' }] as any,
      nodes: [node('S1', 'STORE', 'Ledger', ['d1'])] as any,
    })
    store = useLinkValuesStore()
    const one = await mountTab()
    await tick(one, 'S1', 'd1')
    expect(one.find('select.mlv-bulk-field').exists()).toBe(false)
    expect(one.find('.mlv-bulk-field-name').text()).toBe('Level')
  })

  it('counts the values it will replace, a link whose edges disagree among them', async () => {
    const w = await mountTab()
    await tick(w, 'S1', 'd1')
    await tick(w, 'B1', 'd2')
    await tick(w, 'S1', 'd2')
    await choose(w, 'select.mlv-bulk-value', 'high')
    expect(w.find('.mlv-bulk-replace').text()).toBe('1 of 3 already have a value; they will be replaced')
    await choose(w, 'select.mlv-bulk-value', 'low')
    expect(w.find('.mlv-bulk-replace').text()).toBe('2 of 3 already have a value; they will be replaced')
  })

  it('counts no value replaced on a link a heal already gave that value', async () => {
    const w = await mountTab()
    await openCell(w, 'S1', 'd1')
    await w.findAll('.lv-heal').find(b => b.text() === 'Make them all Low')!.trigger('click')
    await flushPromises()
    await tick(w, 'S1', 'd1')
    await choose(w, 'select.mlv-bulk-value', 'low')
    expect(w.find('.mlv-bulk-replace').exists()).toBe(false)
  })

  it('sets the value: an equal one is no change, a disagreeing one is healed, Not recorded clears', async () => {
    const w = await mountTab()
    await tick(w, 'B1', 'd2')
    await tick(w, 'S1', 'd1')
    await choose(w, 'select.mlv-bulk-value', 'high')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(edits.changed('B1', 'd2')).toBe(false)
    expect(edits.editsOf('S1', 'd1').values).toEqual({ [LEVEL]: 'high' })
    await tick(w, 'S1', 'd1')
    await choose(w, 'select.mlv-bulk-value', 'low')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(edits.editsOf('S1', 'd1')).toMatchObject({ values: { [LEVEL]: 'low' }, heals: [LEVEL] })
    await tick(w, 'S1', 'd1')
    await pickText(w, 'select.mlv-bulk-value', 'Not recorded (clear the value)')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(edits.editsOf('S1', 'd1').values).toEqual({ [LEVEL]: null })
  })

  it('clears the ticks after Set, says what it set with Undo, and focuses Tick all', async () => {
    const w = await mountTab()
    await tick(w, 'S1', 'd2')
    await tick(w, 'P1', 'd1')
    await choose(w, 'select.mlv-bulk-value', 'high')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-bulk').exists()).toBe(false)
    expect(w.find('.mlv-status').text()).toBe('Level set on 2 holdings, not saved')
    expect(document.activeElement).toBe(w.find('.mlv-status').element)
    expect(w.find('.mlv-undo').text()).toBe('Undo setting Level on 2 holdings')
    expect(edits.changedEntries.value.length).toBe(2)
    await w.find('.mlv-undo').trigger('click')
    await flushPromises()
    expect(edits.dirty.value).toBe(false)
    expect(w.find('.mlv-undo').exists()).toBe(false)
  })

  it('offers Undo only until the next edit', async () => {
    const w = await mountTab()
    await tick(w, 'S1', 'd2')
    await choose(w, 'select.mlv-bulk-value', 'high')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-undo').exists()).toBe(true)
    await openCell(w, 'E1', 'd1')
    await type(w, LEVEL, 'low')
    expect(w.find('.mlv-undo').exists()).toBe(false)
  })

  // A delete confirmation reads the item's holders again, as the item's Data dialog opens it over this view: the values
  // stay ready meanwhile, so the view keeps its Undo, its list and its pane.
  it('keeps Undo, and the values ready, while an item\'s delete confirmation reads them again', async () => {
    const w = await mountTab()
    await tick(w, 'S1', 'd2')
    await choose(w, 'select.mlv-bulk-value', 'high')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    const statuses: string[] = []
    const stop = watch(() => store.status, status => { statuses.push(status) })

    const confirm = mount(ConfirmUnlinkDataDialog, {
      props: { show: true, mode: 'delete', itemIds: ['d2'] },
      global: { components: vuetifyStubs },
      attachTo: document.body,
    })
    await flushPromises()
    await confirm.find('.unlink-cancel').trigger('click')
    confirm.unmount()
    stop()

    expect(statuses).not.toContain('loading')
    expect(store.status).toBe('ready')
    expect(w.find('.mlv-undo').exists()).toBe(true)
  })

  it('offers no Set while a save runs', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(answer.promise)
    const w = await mountTab()
    await openCell(w, 'E1', 'd1')
    await type(w, LEVEL, 'low')
    await tick(w, 'S1', 'd2')
    await choose(w, 'select.mlv-bulk-value', 'high')
    const saving = edits.save(true)
    await flushPromises()
    expect(w.find('.mlv-bulk-set').attributes('disabled')).toBeDefined()
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await saving
  })

  describe('the bar’s field, lines, focus and Undo', () => {
    it('starts on the first field, and says Not recorded clears', async () => {
      const w = await mountTab()
      await tick(w, 'S1', 'd1')
      const field = w.find('select.mlv-bulk-field')
      expect(field.findAll('option')[Number((field.element as HTMLSelectElement).value)].attributes('data-value')).toBe(LEVEL)
      await pickText(w, 'select.mlv-bulk-value', 'Not recorded (clear the value)')
      expect(w.find('.mlv-bulk-replace').text()).toBe('1 of 1 already have a value; they will be cleared')
    })

    it('counts only the holdings the Set changed, and says when it changed none', async () => {
      const w = await mountTab()
      await tick(w, 'B1', 'd2')
      await tick(w, 'S1', 'd2')
      await choose(w, 'select.mlv-bulk-value', 'high')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(w.find('.mlv-status').text()).toBe('Level set on 1 holding, not saved')
      expect(w.find('.mlv-undo').text()).toBe('Undo setting Level on 1 holding')
      await tick(w, 'B1', 'd2')
      await choose(w, 'select.mlv-bulk-value', 'high')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(w.find('.mlv-status').text()).toBe('Nothing to set: the ticked holdings already hold that value')
      expect(w.find('.mlv-undo').exists()).toBe(false)
      expect(document.activeElement).toBe(w.find('.mlv-tick-all').element)
    })

    it('closes the Revert question when a Set changes the edits', async () => {
      const w = await mountTab()
      await openCell(w, 'S1', 'd2')
      await type(w, LEVEL, 'high')
      await openCell(w, 'P1', 'd1')
      await type(w, LEVEL, 'low')
      await w.find('.mlv-revert').trigger('click')
      await flushPromises()
      await tick(w, 'E1', 'd1')
      await choose(w, 'select.mlv-bulk-value', 'high')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(w.find('.mlv-revert-confirm').exists()).toBe(false)
    })

    it('keeps focus in the tab after Clear ticks and after Undo, and says Undo took the Set back', async () => {
      const w = await mountTab()
      await tick(w, 'S1', 'd2')
      await w.find('.mlv-bulk-clear').trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(w.find('.mlv-tick-all').element)
      await tick(w, 'S1', 'd2')
      await choose(w, 'select.mlv-bulk-value', 'high')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      await w.find('.mlv-undo').trigger('click')
      await flushPromises()
      expect(w.find('.mlv-status').text()).toBe('Set undone')
      expect(document.activeElement).toBe(w.find('.mlv-status').element)
    })

    it('describes Set by the lines that say what it will do, each line an item of its own', async () => {
      const w = await mountTab()
      await tick(w, 'S1', 'd1')
      await choose(w, 'select.mlv-bulk-value', 'high')
      const ids = (w.find('.mlv-bulk-set').attributes('aria-describedby') ?? '').split(' ')
      expect(ids.map(id => document.getElementById(id)?.textContent)).toContain('1 of 1 already have a value; they will be replaced')
      expect(w.findAll('ul.mlv-bulk-lines > li').map(li => li.text())).toEqual(['1 of 1 already have a value; they will be replaced'])
    })

    it('announces the ticked total once per change, from a line outside the bar', async () => {
      const w = await mountTab()
      await tick(w, 'S1', 'd1')
      expect(w.find('.mlv-bulk-live').text()).toBe('1 ticked')
      await w.find('.mlv-search').setValue('mail')
      await flushPromises()
      expect(w.find('.mlv-bulk-live').text()).toBe('1 ticked')
      await w.find('.mlv-bulk-clear').trigger('click')
      await flushPromises()
      expect(w.find('.mlv-bulk-live').text()).toBe('No holdings ticked')
    })

    it('takes back exactly what the Set changed, a pane heal kept, and gives the ticks back', async () => {
      const w = await mountTab()
      await openCell(w, 'S1', 'd1')
      await w.findAll('.lv-heal').find(b => b.text() === 'Make them all Low')!.trigger('click')
      await flushPromises()
      const before = JSON.parse(JSON.stringify(edits.editsOf('S1', 'd1')))
      expect(before.heals).toEqual([LEVEL])
      await tick(w, 'S1', 'd1')
      await tick(w, 'S1', 'd2')
      await choose(w, 'select.mlv-bulk-value', 'high')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      await w.find('.mlv-undo').trigger('click')
      await flushPromises()
      expect(edits.editsOf('S1', 'd1')).toEqual(before)
      expect(edits.changed('S1', 'd2')).toBe(false)
      expect(w.find('.mlv-bulk-count').text()).toBe('2 ticked')
    })

    it('offers no Undo once the values stop being read', async () => {
      const w = await mountTab()
      await tick(w, 'S1', 'd2')
      await choose(w, 'select.mlv-bulk-value', 'high')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
      await store.reload()
      await flushPromises()
      expect(w.find('.mlv-undo').exists()).toBe(false)
    })
  })

  describe('with a reason', () => {
    const richLinks = () => [
      link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Old', [RICH_REASON_CODE]: 'other' }),
      link('S1', 'd2', { [RICH_STATE]: 'on' }),
    ]
    beforeEach(() => {
      m.getLinkFieldContributions.mockResolvedValue(RICH_CONTRIBUTIONS)
      m.getLinkValues.mockResolvedValue(richLinks())
    })
    const pickState = async (w: VueWrapper, value: string) => {
      await tick(w, 'S1', 'd1')
      await tick(w, 'S1', 'd2')
      await choose(w, 'select.mlv-bulk-field', RICH_STATE)
      await choose(w, 'select.mlv-bulk-value', value)
    }

    it('is offered only for a value that shows a text field with templates', async () => {
      const w = await mountTab()
      await pickState(w, 'on')
      expect(w.find('input.mlv-bulk-reason').exists()).toBe(false)
      // Each value by its short label, the full title under it.
      expect(optionTexts(w, 'select.mlv-bulk-value')).toEqual(['Choose a value', 'Not recorded (clear the value)', 'On', 'Skip'])
      expect(w.find('select.mlv-bulk-value').findAll('option').map(o => o.attributes('data-subtitle')))
        .toEqual([undefined, undefined, 'Switched on', 'Skipped'])
      // The menu's items take their subtitles, and wrap them.
      const valueSelect = w.find('select.mlv-bulk-value').element.parentElement!
      expect(valueSelect.getAttribute('data-item-props')).toBe('true')
      expect(valueSelect.getAttribute('data-list-lines')).toBe('false')
      await choose(w, 'select.mlv-bulk-value', 'skip')
      const reason = w.find('input.mlv-bulk-reason')
      expect(reason.attributes('placeholder')).toBe('Reason (optional)')
      const hints = (reason.attributes('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent)
      expect(hints).toContain('Leave empty to keep each holding’s reason')
      // The quick picks always show no pick.
      const picks = w.findAllComponents({ name: 'VSelect' }).find(s => s.find('select.mlv-bulk-template').exists())!
      expect(picks.props('modelValue')).toBeNull()
      const labels = w.findAllComponents({ name: 'VSelect' })
        .filter(s => s.find('select.mlv-bulk-field, select.mlv-bulk-value, select.mlv-bulk-template').exists())
        .map(s => s.props('label'))
      expect(labels).toEqual(['Field', 'Value', 'Quick picks'])
    })

    it('says what a reason will replace, and what stays incomplete without one', async () => {
      const w = await mountTab()
      await pickState(w, 'skip')
      expect(w.find('.mlv-bulk-incomplete').text()).toBe('Without a reason, 1 stays incomplete')
      await w.find('input.mlv-bulk-reason').setValue('Handled upstream')
      await flushPromises()
      expect(w.find('.mlv-bulk-reasons').text()).toBe('1 reason will be replaced')
    })

    it('sets a typed reason with its code on every ticked link, the one already skipped included', async () => {
      // The template is longer than the harness's 10-character limit: this case allows it.
      const [{ contribution }] = RICH_CONTRIBUTIONS as any
      m.getLinkFieldContributions.mockResolvedValue([{
        prefix: 'rich',
        contribution: { ...contribution, properties: { ...contribution.properties, [RICH_REASON]: { type: 'string', title: 'Reason', maxLength: 40 } } },
      }])
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Handled upstream')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(edits.editsOf('S1', 'd2').values).toEqual({ [RICH_STATE]: 'skip', [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' })
      expect(edits.editsOf('S1', 'd1').values).toEqual({ [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' })
    })

    it('sets typed text that is no template with the other code', async () => {
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Ours')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(edits.editsOf('S1', 'd2').values[RICH_REASON_CODE]).toBe('other')
    })

    it('changes neither the reason nor its code when the reason is left empty', async () => {
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(edits.changed('S1', 'd1')).toBe(false)
      expect(edits.editsOf('S1', 'd2').values).toEqual({ [RICH_STATE]: 'skip' })
    })

    it('fills the reason from a template', async () => {
      const w = await mountTab()
      await pickState(w, 'skip')
      await choose(w, 'select.mlv-bulk-template', 'Handled upstream')
      expect((w.find('input.mlv-bulk-reason').element as HTMLInputElement).value).toBe('Handled upstream')
    })

    it('counts the reason against its limit, and offers no Set over it', async () => {
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Eleven char')
      await flushPromises()
      expect(w.find('.mlv-bulk-counter').text()).toBe('11/10 · 1 too long')
      expect(w.find('input.mlv-bulk-reason').attributes('aria-invalid')).toBe('true')
      expect(w.find('.mlv-bulk-counter').classes()).toContain('mlv-over')
      expect(w.find('.mlv-bulk-set').attributes('disabled')).toBeDefined()
    })

    it('sets an equal reason on a link whose edges disagree on it, as a heal', async () => {
      m.getLinkValues.mockResolvedValue([
        { ...link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'R', [RICH_REASON_CODE]: 'other' }), conflicts: { [RICH_REASON]: { recorded: ['R'], missingOnSome: true } } },
        link('S1', 'd2', { [RICH_STATE]: 'on' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('R')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(edits.editsOf('S1', 'd1').values[RICH_REASON]).toBe('R')
      expect(edits.editsOf('S1', 'd1').heals).toContain(RICH_REASON)
    })

    it('keeps a typed reason when a template is browsed, resets the select, and says how to use one', async () => {
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Ours')
      await choose(w, 'select.mlv-bulk-template', 'Handled upstream')
      expect((w.find('input.mlv-bulk-reason').element as HTMLInputElement).value).toBe('Ours')
      expect((w.find('select.mlv-bulk-template').element as HTMLSelectElement).value).toBe('')
      const hint = w.find('.mlv-bulk-template-hint')
      expect(hint.text()).toBe('Clear the reason to use a quick pick')
      expect(hint.attributes('aria-live')).toBe('polite')
      expect(w.find('select.mlv-bulk-template').attributes('aria-describedby')).toBe(hint.attributes('id'))
    })

    it('says how many recorded reasons a value that hides them will clear', async () => {
      const w = await mountTab()
      await pickState(w, 'on')
      expect(w.find('.mlv-bulk-cleared').text()).toBe('1 reason will be cleared')
      const ids = (w.find('.mlv-bulk-set').attributes('aria-describedby') ?? '').split(' ')
      expect(ids.map(id => document.getElementById(id)?.textContent)).toContain('1 reason will be cleared')
    })

    it('says how many links keep their recorded reason when none is typed', async () => {
      m.getLinkValues.mockResolvedValue([
        { ...link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Kept', [RICH_REASON_CODE]: 'other' }), conflicts: { [RICH_STATE]: { recorded: ['skip', 'on'], missingOnSome: false } } },
        // Left behind while its state did not ask for it: no reason to keep.
        link('S1', 'd2', { [RICH_STATE]: 'on', [RICH_REASON]: 'Old', [RICH_REASON_CODE]: 'other' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      expect(w.find('.mlv-bulk-kept').text()).toBe('1 keeps its recorded reason')
    })

    it('counts a reason replaced on edges that disagree on it', async () => {
      m.getLinkValues.mockResolvedValue([
        { ...link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' }), conflicts: { [RICH_REASON]: { recorded: ['Ours', 'Theirs'], missingOnSome: false } } },
        link('S1', 'd2', { [RICH_STATE]: 'on' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Ours')
      await flushPromises()
      expect(w.find('.mlv-bulk-reasons').text()).toBe('1 reason will be replaced')
    })

    it('counts no reason replaced on a link an earlier Set already healed to that reason', async () => {
      m.getLinkValues.mockResolvedValue([
        { ...link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' }), conflicts: { [RICH_REASON]: { recorded: ['Ours', 'Theirs'], missingOnSome: false } } },
        link('S1', 'd2', { [RICH_STATE]: 'on' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Ours')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(edits.editsOf('S1', 'd1').heals).toContain(RICH_REASON)
      await tick(w, 'S1', 'd1')
      await choose(w, 'select.mlv-bulk-field', RICH_STATE)
      await choose(w, 'select.mlv-bulk-value', 'skip')
      await w.find('input.mlv-bulk-reason').setValue('Ours')
      await flushPromises()
      expect(w.find('.mlv-bulk-reasons').exists()).toBe(false)
    })

    it('counts no link incomplete whose disagreeing value the Set heals, its reason on every edge', async () => {
      m.getLinkValues.mockResolvedValue([
        { ...link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' }), conflicts: { [RICH_STATE]: { recorded: ['on', 'skip'], missingOnSome: false } } },
        link('S1', 'd2', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      expect(w.find('.mlv-bulk-incomplete').exists()).toBe(false)
    })

    it('counts a link as staying incomplete when its reason is missing on some edges', async () => {
      m.getLinkValues.mockResolvedValue([
        { ...link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' }), conflicts: { [RICH_REASON]: { recorded: ['Ours'], missingOnSome: true } } },
        link('S1', 'd2', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      expect(w.find('.mlv-bulk-incomplete').text()).toBe('Without a reason, 1 stays incomplete')
    })

    it('counts the same text under a changed code as a reason replaced', async () => {
      const [{ contribution }] = RICH_CONTRIBUTIONS as any
      m.getLinkFieldContributions.mockResolvedValue([{
        prefix: 'rich',
        contribution: { ...contribution, properties: { ...contribution.properties, [RICH_REASON]: { type: 'string', title: 'Reason', maxLength: 40 } } },
      }])
      m.getLinkValues.mockResolvedValue([
        link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'other' }),
        link('S1', 'd2', { [RICH_STATE]: 'on' }),
      ])
      const w = await mountTab()
      await pickState(w, 'skip')
      await choose(w, 'select.mlv-bulk-template', 'Handled upstream')
      expect(w.find('.mlv-bulk-reasons').text()).toBe('1 reason will be replaced')
    })

    it('clears a hidden reason when the value set hides it', async () => {
      const w = await mountTab()
      await pickState(w, 'on')
      await w.find('.mlv-bulk-set').trigger('click')
      await flushPromises()
      expect(edits.editsOf('S1', 'd1').values).toEqual({ [RICH_STATE]: 'on', [RICH_REASON]: null, [RICH_REASON_CODE]: null })
    })
  })
})
