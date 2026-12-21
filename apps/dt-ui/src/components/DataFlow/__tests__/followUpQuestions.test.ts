// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, h } from 'vue'
import {
  m, link, node, dialogStubs, datePlugin, field, choose, pickValue, sample, SAMPLE_CONTRIBUTIONS, COVER, STRENGTH, PLACE, SPARE,
} from './linkValuesHarness'

/**
 * A module's question with follow-ups, with no field of the platform: an answer stored for a question that is no longer
 * asked counts nowhere, and a set for several holdings takes the follow-ups with the first answer. Over the real stores.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import LinkValuesOverview from '../LinkValuesOverview.vue'
import LinkValueDetail from '../LinkValueDetail.vue'
import LinkValuesReview from '@/components/Dialogs/Model/LinkValuesReview.vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'
import { useLinkEdits } from '@/composables/useLinkEdits'
import { useItemFieldEdits } from '@/composables/useItemFieldEdits'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let wrapper: VueWrapper<any> | null = null
let edits: ReturnType<typeof useLinkEdits>

const LEFT_BEHIND = link('S1', 'd1', { [COVER]: 'absent', [STRENGTH]: 'unknown', [SPARE]: 'open' })
const COMPLETE = link('S1', 'd2', { [COVER]: 'inner', [STRENGTH]: 'strong', [PLACE]: 'far' })
const store1 = () => flow.nodes.find(n => n.id === 'S1') as any
const column = () => store.columns[0]

const ready = async (links: unknown[]) => {
  m.getLinkValues.mockResolvedValue(links)
  await store.ensure('M1')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue(SAMPLE_CONTRIBUTIONS)
  m.getLinkItemFieldValues.mockResolvedValue({ fields: [], items: [] })
  m.getAttributesFromClassRelationship.mockResolvedValue({})
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card', dataClass: { id: 'c1', name: 'Payment data' } }, { id: 'd2', name: 'Mail' }, { id: 'd3', name: 'Logs' }] as any,
    nodes: [node('S1', 'STORE', 'Ledger', ['d1', 'd2', 'd3'])] as any,
  })
  store = useLinkValuesStore()
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('an answer whose question is not asked any more', () => {
  it('is no gap, and is in no summary, count or disagreement', async () => {
    await ready([{ ...LEFT_BEHIND, conflicts: { [STRENGTH]: { recorded: ['unknown', 'weak'], missingOnSome: false } } }])
    expect(store.gapItemIds(store1(), ['d1'])).toEqual([])
    expect(store.unrecordedItemIds(store1(), ['d1'])).toEqual([])
    expect(store.recorded('S1', 'd1')).toEqual({ lines: ['Cover: Not kept'], count: 1 })
    expect(store.recordedForItem('d1')).toEqual([expect.objectContaining({ count: 1 })])
    expect(store.conflictedItemIds('S1', ['d1'])).toEqual([])
    expect(store.cellState(store1(), 'd1', column())).toEqual({ kind: 'value', text: 'Not kept' })
  })

  it('counts again as soon as an unsaved edit asks its question', async () => {
    await ready([LEFT_BEHIND])
    const over = () => ({ [COVER]: 'outer', [STRENGTH]: null })
    expect(store.gapItemIds(store1(), ['d1'], over)).toEqual(['d1'])
  })
})

describe('a cell', () => {
  const noteOf = (values: Record<string, unknown>) => {
    const state = store.cellStateOf(values, store1(), column())
    return state.kind === 'incomplete' ? state.note : state.kind
  }

  it('names every follow-up that is asked and empty, and one that is not known', async () => {
    await ready([])
    expect(noteOf({ [COVER]: 'outer', [SPARE]: 'closed' })).toBe('Strength is not recorded. Place is not recorded.')
    expect(noteOf({ [COVER]: 'inner', [STRENGTH]: 'unknown', [PLACE]: 'far' })).toBe('Strength is not known.')
    expect(noteOf({ [COVER]: 'inner', [STRENGTH]: 'strong', [PLACE]: 'far' })).toBe('value')
  })
})

describe('set for ticked', () => {
  const Host = defineComponent({
    setup () {
      edits = useLinkEdits({ one: 'holding', many: 'holdings', countPartial: true, unsaved: n => `${n} unsaved` })
      const itemEdits = useItemFieldEdits()
      const readState = computed(() => (store.status === 'ready' ? null : 'loading' as const))
      return () => h('div', [
        h(LinkValuesOverview, { linkEdits: edits, itemEdits, readState: readState.value }),
        h(LinkValuesReview, { show: true, entries: edits.changedEntries.value }),
      ])
    },
  })
  const mountView = async (links: unknown[]) => {
    await ready(links)
    wrapper = mount(Host, { global: { components: dialogStubs, plugins: [datePlugin] }, attachTo: document.body })
    await flushPromises()
    return wrapper
  }
  const tick = async (w: VueWrapper, item: string) => {
    await w.find(`tr.mlv-row[data-item="${item}"] input.mlv-tick`).setValue(true)
    await flushPromises()
  }
  const followUp = (key: string) => `select.mlv-bulk-followup[data-key="${key}"]`
  const asked = (w: VueWrapper) => w.findAll('select.mlv-bulk-followup').map(s => s.attributes('data-key'))
  const lines = (w: VueWrapper) => w.findAll('.mlv-bulk-line').map(line => line.text())
  const review = (w: VueWrapper) => w.findAll('.lvr-group-toggle').map(group => group.text())

  it('lists a value that is always incomplete once, as the value: the two would filter the same rows', async () => {
    const w = await mountView([COMPLETE])
    const options = w.find(`select.mlv-value[data-key="${COVER}"]`).findAll('option').map(o => o.text())
    expect(options.filter(text => text.startsWith('Unknown'))).toEqual(['Unknown'])
    // One that is incomplete only while a follow-up is missing filters fewer rows, so it stays.
    expect(options).toContain('Outer or Inner: Strength is not recorded.')
  })

  it('asks the chosen answer\'s follow-ups, and sets them with it', async () => {
    const w = await mountView([LEFT_BEHIND, COMPLETE])
    await tick(w, 'd1')
    await tick(w, 'd3')
    expect(asked(w)).toEqual([])
    await pickValue(w, 'select.mlv-bulk-value', 'outer')
    expect(asked(w)).toEqual([STRENGTH, PLACE, SPARE])
    expect(w.find(followUp(STRENGTH)).element.closest('label')?.querySelector('.stub-label')?.textContent).toBe('Strength')
    await pickValue(w, followUp(STRENGTH), 'strong')
    await pickValue(w, followUp(PLACE), 'far')
    await pickValue(w, followUp(SPARE), 'closed')
    // Nothing is said of the answer left behind: it was none.
    expect(lines(w)).toEqual(['1 of 2 already have a value; they will be replaced'])
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    const all = { [COVER]: 'outer', [STRENGTH]: 'strong', [PLACE]: 'far', [SPARE]: 'closed' }
    expect(edits.editsOf('S1', 'd1').values).toEqual(all)
    expect(edits.editsOf('S1', 'd3').values).toEqual(all)
    expect(review(w)).toContain('Strength: Not recorded → Strong · 2 holdings')
  })

  it('lists the changes of one question together in the review, in the form\'s order', async () => {
    const w = await mountView([])
    edits.setEdits('S1', 'd1', { values: { [COVER]: 'outer', [STRENGTH]: 'strong' }, heals: [], hidden: {} })
    edits.setEdits('S1', 'd2', { values: { [STRENGTH]: 'strong', [COVER]: 'inner' }, heals: [], hidden: {} })
    await flushPromises()
    expect(review(w)).toEqual([
      'Cover: Not recorded → Outer · 1 holding',
      'Cover: Not recorded → Inner · 1 holding',
      'Strength: Not recorded → Strong · 2 holdings',
    ])
  })

  it('keeps the row after a ticked one in view, as the bar takes height from the list', async () => {
    const seen: string[] = []
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
      seen.push(this.dataset.item ?? this.className)
    })
    // A second holder, so the rows sit in two groups.
    flow.$patch({ nodes: [...flow.nodes, node('S2', 'STORE', 'Vault', ['d1'])] as any })
    const w = await mountView([LEFT_BEHIND, COMPLETE])
    await tick(w, 'd1')
    expect(seen).toEqual(['d2'])
    await tick(w, 'd2')
    expect(seen.at(-1)).toBe('d3')
    // The last row of a group: the first row of the next group.
    const rows = w.findAll('tr.mlv-row')
    expect(rows.map(row => `${row.attributes('data-holder')}/${row.attributes('data-item')}`)).toEqual(['S1/d1', 'S1/d2', 'S1/d3', 'S2/d1'])
    await rows[2].find('input.mlv-tick').setValue(true)
    await flushPromises()
    expect(seen.at(-1)).toBe('d1')
    spy.mockRestore()
  })

  it('names in its message the fields the Set gave a value, not the bar\'s column when that was unchanged', async () => {
    const w = await mountView([COMPLETE])
    await tick(w, 'd2')
    await pickValue(w, 'select.mlv-bulk-value', 'inner')
    await pickValue(w, followUp(STRENGTH), 'weak')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-status').text()).toBe('Strength set on 1 holding, not saved')
    expect(w.find('.mlv-undo').text()).toBe('Undo setting Strength on 1 holding')
    await w.find('.mlv-undo').trigger('click')
    await flushPromises()
    await tick(w, 'd2')
    await pickValue(w, 'select.mlv-bulk-value', 'outer')
    await pickValue(w, followUp(STRENGTH), 'weak')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(w.find('.mlv-status').text()).toBe('Cover and Strength set on 1 holding, not saved')
  })

  it('says what stays incomplete, what is replaced and what is kept, for follow-ups left or given', async () => {
    const w = await mountView([COMPLETE])
    await tick(w, 'd2')
    await tick(w, 'd3')
    await pickValue(w, 'select.mlv-bulk-value', 'outer')
    const replaced = '1 of 2 already have a value; they will be replaced'
    expect(lines(w)).toEqual([
      replaced,
      '1 keeps its recorded Strength; 1 keeps its recorded Place',
      '2 will be incomplete: Strength is not recorded. Place is not recorded. Spare is not recorded.',
    ])
    await pickValue(w, followUp(STRENGTH), 'weak')
    expect(lines(w)).toEqual([
      replaced,
      'Strength will be replaced on 1 holding',
      '1 keeps its recorded Place',
      '2 will be incomplete: Place is not recorded. Spare is not recorded.',
    ])
    // Another value keeps the answers chosen for the questions it asks too.
    await pickValue(w, 'select.mlv-bulk-value', 'inner')
    expect(asked(w)).toEqual([STRENGTH, PLACE])
    expect(lines(w)).toEqual(['Strength will be replaced on 1 holding', '1 keeps its recorded Place', '1 will be incomplete: Place is not recorded.'])
  })

  it('lists in the review the follow-ups a new first answer drops, and not one that was left behind', async () => {
    const w = await mountView([LEFT_BEHIND, COMPLETE])
    await tick(w, 'd2')
    await pickValue(w, 'select.mlv-bulk-value', 'absent')
    expect(lines(w)).toEqual([
      '1 of 1 already have a value; they will be replaced',
      'Strength will be cleared on 1 holding; Place will be cleared on 1 holding',
    ])
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(review(w)).toEqual([
      'Cover: Inner → Not kept · 1 holding', 'Strength: Strong → Not recorded · 1 holding', 'Place: Far → Not recorded · 1 holding',
    ])
    await w.find('.mlv-undo').trigger('click')
    await flushPromises()
    await tick(w, 'd1')
    await w.find('tr.mlv-row[data-item="d2"] input.mlv-tick').setValue(false)
    await pickValue(w, 'select.mlv-bulk-value', 'inner')
    await w.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    // The stored answer is cleared on the platform; to the person there was none.
    expect(edits.editsOf('S1', 'd1').values).toEqual({ [COVER]: 'inner', [STRENGTH]: null })
    expect(review(w)).toEqual(['Cover: Not kept → Inner · 1 holding'])
  })
})

describe('what the bar says', () => {
  const Host = defineComponent({
    setup () {
      edits = useLinkEdits({ one: 'holding', many: 'holdings', countPartial: true, unsaved: n => `${n} unsaved` })
      const itemEdits = useItemFieldEdits()
      return () => h(LinkValuesOverview, { linkEdits: edits, itemEdits, readState: store.status === 'ready' ? null : 'loading' as const })
    },
  })
  const tickFirst = async (links: unknown[]) => {
    await ready(links)
    wrapper = mount(Host, { global: { components: dialogStubs, plugins: [datePlugin] }, attachTo: document.body })
    await flushPromises()
    await wrapper.find('tr.mlv-row[data-item="d1"] input.mlv-tick').setValue(true)
    await flushPromises()
    return wrapper
  }
  const lines = (w: VueWrapper) => w.findAll('.mlv-bulk-line').map(line => line.text())

  it('names unsaved follow-ups a new first answer drops', async () => {
    const w = await tickFirst([])
    edits.setEdits('S1', 'd1', { values: { [COVER]: 'outer', [STRENGTH]: 'strong', [PLACE]: 'far', [SPARE]: 'closed' }, heals: [], hidden: {} })
    await pickValue(w, 'select.mlv-bulk-value', 'absent')
    expect(lines(w)).toContain('Strength will be cleared on 1 holding; Place will be cleared on 1 holding; Spare will be cleared on 1 holding')
  })

  it('says a follow-up is replaced where its edges disagree, though the shown value is the one given', async () => {
    const w = await tickFirst([{
      ...link('S1', 'd1', { [COVER]: 'inner', [STRENGTH]: 'weak', [PLACE]: 'far' }),
      conflicts: { [STRENGTH]: { recorded: ['weak', 'strong'], missingOnSome: false } },
    }])
    await pickValue(w, 'select.mlv-bulk-value', 'inner')
    await pickValue(w, `select.mlv-bulk-followup[data-key="${STRENGTH}"]`, 'weak')
    expect(lines(w)).toEqual(['Strength will be replaced on 1 holding', '1 keeps its recorded Place'])
  })

  it('calls a follow-up recorded on some edges only kept, not missing: it reads as recorded', async () => {
    const w = await tickFirst([{
      ...link('S1', 'd1', { [COVER]: 'outer', [STRENGTH]: 'weak', [PLACE]: 'far', [SPARE]: 'open' }),
      conflicts: { [STRENGTH]: { recorded: ['weak'], missingOnSome: true } },
    }])
    await pickValue(w, 'select.mlv-bulk-value', 'inner')
    expect(lines(w)).toEqual([
      '1 of 1 already have a value; they will be replaced', 'Spare will be cleared on 1 holding',
      '1 keeps its recorded Strength; 1 keeps its recorded Place',
    ])
  })
})

describe('the detail pane', () => {
  const mountDetail = async (links: unknown[], itemId = 'd1', refusals: unknown[] = []) => {
    await ready(links)
    const w: VueWrapper<any> = mount(LinkValueDetail, {
      props: {
        holder: store1(), itemId, edits: { values: {}, heals: [], hidden: {}, refusals },
        'onUpdate:edits': (next: unknown) => w.setProps({ edits: next }),
      } as any,
      global: { components: dialogStubs, plugins: [datePlugin] },
      attachTo: document.body,
    })
    wrapper = w
    await flushPromises()
    return w
  }
  const values = (w: VueWrapper) => (w.props() as any).edits.values

  it('asks a question again empty, not with the answer left behind, and says nothing changed there', async () => {
    const w = await mountDetail([LEFT_BEHIND])
    expect(field(w, STRENGTH).exists()).toBe(false)
    await choose(w, COVER, 'Inner')
    expect((field(w, STRENGTH).find('select').element as HTMLSelectElement).selectedOptions[0].textContent).toBe('Not recorded')
    expect(field(w, STRENGTH).find('.lv-recorded').exists()).toBe(false)
    expect(values(w)).toEqual({ [COVER]: 'inner', [STRENGTH]: null })
    // Back to where it was: nothing is left to save.
    await choose(w, COVER, 'Not kept')
    expect(values(w)).toEqual({})
  })

  it('adds the guides of the holder\'s class and the item\'s class to a module\'s question', async () => {
    flow.$patch({ nodes: [{ ...node('S1', 'STORE', 'Ledger', ['d1']), data: { ...node('S1', 'STORE', 'Ledger', ['d1']).data, classId: 'k1' } }] as any })
    // Named by the path a rule reads: the platform drops a class's entries under a module's own keys.
    const entry = (text: string) => [{ option_name: COVER, option_description: 'Never shown.' }, { option_name: 'holding.sample.cover', option_description: text }]
    m.getComponentClass.mockResolvedValue({ id: 'k1', name: 'Database', guide: entry('Look in the settings.') })
    m.getDataClass.mockResolvedValue({ id: 'c1', name: 'Payment data', guide: entry('Ask its owner.') })
    const w = await mountDetail([])
    await flushPromises()
    const layers = w.findAll('.lv-guide-layer').map(layer => layer.text())
    expect(layers.some(text => text.includes('For Database') && text.includes('Look in the settings.'))).toBe(true)
    expect(layers.some(text => text.includes('For Payment data') && text.includes('Ask its owner.'))).toBe(true)
    expect(layers.join()).not.toContain('Never shown.')
  })

  it('keeps an answer one edge was asked for when the person makes all edges the answer that asks it', async () => {
    const w = await mountDetail([{
      ...link('S1', 'd1', { [COVER]: 'none', [STRENGTH]: 'strong' }),
      conflicts: { [COVER]: { recorded: ['none', 'inner'], missingOnSome: false }, [STRENGTH]: { recorded: ['strong'], missingOnSome: true } },
    }])
    await field(w, COVER).findAll('button').find(b => b.text() === 'Make them all Inner')!.trigger('click')
    await flushPromises()
    expect(values(w)).toEqual({ [COVER]: 'inner' })
    expect((field(w, STRENGTH).find('select').element as HTMLSelectElement).selectedOptions[0].textContent).toBe('Strong')
    // Not recorded is a change there: there was an answer.
    await choose(w, STRENGTH, 'Not recorded')
    expect(values(w)).toEqual({ [COVER]: 'inner', [STRENGTH]: null })
  })

  it('offers to drop a refused answer whose question is no longer asked', async () => {
    const w = await mountDetail([link('S1', 'd1', { [COVER]: 'absent' })], 'd1', [{ index: 0, code: 'INCONSISTENT_VALUE', keys: [STRENGTH] }])
    await w.setProps({ edits: { values: { [STRENGTH]: 'strong' }, heals: [], hidden: {}, refusals: [{ index: 0, code: 'INCONSISTENT_VALUE', keys: [STRENGTH] }] } })
    await w.find('.lv-refusals-top .lv-drop-change').trigger('click')
    await flushPromises()
    expect(values(w)).toEqual({})
  })

  it('says an answer that does not fit the others in words for any question', async () => {
    const w = await mountDetail([COMPLETE], 'd2', [{ index: 0, code: 'INCONSISTENT_VALUE', keys: [STRENGTH] }])
    expect(field(w, STRENGTH).find('.lv-refusal').text()).toBe("Doesn't fit the other answers on this holding; check them.")
  })
})

it('asks one level of follow-ups: no question\'s rule names a question that has a rule', () => {
  for (const rule of Object.values(sample.showWhen)) expect(Object.keys(sample.showWhen)).not.toContain(rule.key)
})
