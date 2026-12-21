// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, onMounted, reactive } from 'vue'
import { VDataTableStub, VMenuStub, vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * Findings about held data in the Exposures tab: on a holder, an About column naming the items, each opening its
 * dialog, and, first in the expanded view, recording the holding's protection; in the findings about an item, an On
 * column naming each row's holder, nothing to create, and each action on the row's holder.
 */

const mocks = vi.hoisted(() => ({
  flow: { supersedeExposure: vi.fn(), modelId: '' },
  openItem: vi.fn(),
  setClipboard: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => mocks.flow }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => reactive({ issueClasses: [], setIssueDataClipboard: mocks.setClipboard }) }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ user: null }) }))
const { stub } = vi.hoisted(() => ({
  stub: (name: string) => ({ default: { name, props: ['id', 'show', 'attackId'], render: () => null } }),
}))
vi.mock('@/components/Dialogs/DataFlow/ExposureDialog.vue', () => stub('ExposureDialog'))
vi.mock('@/components/Dialogs/Exposure/DispositionDialog.vue', () => stub('DispositionDialog'))
vi.mock('@/components/Dialogs/Mitre/AttackTechniqueDialog.vue', () => stub('AttackTechniqueDialog'))
vi.mock('@/components/Dialogs/General/ConfirmDeleteDialog.vue', () => stub('ConfirmDeleteDialog'))
vi.mock('@/components/Dialogs/Issues/IssueDialog.vue', () => stub('IssueDialog'))
vi.mock('@/components/Dialogs/General/IssueSelector.vue', () => stub('IssueSelector'))
// Add risk: only the subject it is given is read.
vi.mock('@/components/Risks/AddRiskButton.vue', () => ({ default: { name: 'AddRiskButton', props: ['subject'], render: () => null } }))
// The item's dialog: only its open is read.
vi.mock('@/components/Dialogs/DataFlow/DataItemEditor.vue', async () => {
  const { defineComponent: define } = await import('vue')
  return { default: define({ name: 'DataItemEditor', setup: (_, { expose }) => { expose({ open: mocks.openItem }); return () => null } }) }
})

import SettingsExposuresTab from '../SettingsExposuresTab.vue'
import { emptyForm, type RiskSubject } from '@/utils/riskRegister/riskForm'

const VDialogStub = defineComponent({
  name: 'VDialog',
  inheritAttrs: false,
  props: { modelValue: { type: Boolean, default: false } },
  emits: ['update:modelValue', 'after-enter'],
  setup: (props, { slots, emit }) => {
    onMounted(async () => {
      await nextTick()
      if (props.modelValue) emit('after-enter')
    })
    return () => (props.modelValue ? h('div', { class: 'stub-dialog' }, slots.default?.()) : null)
  },
})
const VListItemStub = defineComponent({
  name: 'VListItem',
  props: { active: { type: Boolean, default: false } },
  emits: ['click'],
  setup: (props, { slots, attrs, emit }) => () =>
    h('div', { ...attrs, tabindex: 0, 'data-active': String(props.active), onClick: () => emit('click') }, slots.default?.()),
})

const IssueSelectorStub = defineComponent({ name: 'IssueSelector', emits: ['add:issue', 'copy:issue'], render: () => null })

const CARD = { id: 'd1', name: 'Card' }
const MAIL = { id: 'd2', name: 'Mail' }
const HELD = { id: 'h1', name: 'unprotected_copy', description: 'A copy at rest without protection', heldData: true, aboutData: [CARD] }
const HELD_TWO = { id: 'h2', name: 'unknown_copy', description: '', heldData: true, aboutData: [CARD, MAIL] }
const PLAIN = { id: 'e1', name: 'weak_tls', description: '', exploitedBy: [] }
const HOLDER = { id: 'S1', data: { label: 'Ledger' } }
const ITEM = { id: 'd1', data: { label: 'Card' } }

let wrapper: VueWrapper | null = null
const mountTab = async (props: Record<string, unknown>) => {
  wrapper = mount(SettingsExposuresTab, {
    props: props as any,
    // IssueSelector is auto-imported in the app; here it is a named stub whose events a case emits.
    global: { components: { ...vuetifyStubs, VDialog: VDialogStub, VListItem: VListItemStub, VMenu: VMenuStub, IssueSelector: IssueSelectorStub } },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const headers = (w: VueWrapper) => (w.findComponent(VDataTableStub).props('headers') as { key: string }[]).map(h => h.key)
const cell = (w: VueWrapper, id: string, key: string) => w.find(`.stub-row[data-id="${id}"] .stub-cell[data-key="${key}"]`)
const openExpanded = async (w: VueWrapper, id: string) => {
  await cell(w, id, 'name').find('button.name-link').trigger('click')
  await flushPromises()
}
const record = (w: VueWrapper) => w.find('.stub-dialog .record-holding')
/** The subject the expanded view's Add risk button is given; null when it is not offered. */
const riskSubject = (w: VueWrapper): RiskSubject | null => {
  const button = w.findComponent({ name: 'AddRiskButton' })
  return button.exists() ? (button.props('subject') as RiskSubject) : null
}
const customizeButton = (w: VueWrapper) => w.findAll('.stub-dialog button').find(button => button.text() === 'Customize')

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  mocks.flow.modelId = ''
})

describe('on a holder', () => {
  it('adds an About column after Name when a finding is about held data, naming each item as a link to its dialog', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [PLAIN, HELD_TWO] })
    expect(headers(w)).toEqual(['name', 'about', 'description', 'exploitedBy'])
    const links = cell(w, 'h2', 'about').findAll('button.about-link')
    expect(links.map(link => link.text())).toEqual(['Card', 'Mail'])
    expect(links[1].attributes('aria-label')).toBe('Open data item Mail')
    expect(cell(w, 'h2', 'about').text()).toBe('Card, Mail')
    expect(cell(w, 'e1', 'about').text()).toBe('')
    await links[1].trigger('click')
    expect(mocks.openItem).toHaveBeenCalledWith({ action: 'edit', itemId: 'd2' })
  })

  describe('a finding that names its question', () => {
    const KEY = 'example_level'
    const FLOW = { id: 'F1', source: 'P1', target: 'S1', data: {} }
    const answers = (w: VueWrapper) => w.find('.stub-dialog .open-answers')

    it('opens the question of its holding, for one item or the one picked of several', async () => {
      const w = await mountTab({ selectedItem: HOLDER, exposures: [{ ...HELD, questionKey: KEY }, { ...HELD_TWO, questionKey: KEY }], recordHoldings: true })
      await openExpanded(w, 'h1')
      expect(record(w).text()).toBe('Open the question')
      await record(w).trigger('click')
      await flushPromises()
      await openExpanded(w, 'h2')
      expect(record(w).text()).toBe('Open the question')
      await record(w).trigger('click')
      await w.findAll('.stub-dialog .stub-menu-content .record-holding-item')[1].trigger('click')
      await flushPromises()
      expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1', key: KEY }], [{ itemId: 'd2', holderId: 'S1', key: KEY }]])
    })

    it('opens a flow\'s connection answers, which closes the expanded view; it can be superseded too', async () => {
      const w = await mountTab({ selectedItem: FLOW, exposures: [{ ...PLAIN, questionKey: KEY }], openAnswers: true })
      expect(headers(w)).toEqual(['name', 'description', 'exploitedBy'])
      await openExpanded(w, 'e1')
      expect(customizeButton(w)).toBeDefined()
      expect(answers(w).text()).toBe('Open the connection answers')
      expect(answers(w).element.parentElement!.firstElementChild).toBe(answers(w).element)
      await answers(w).trigger('click')
      await flushPromises()
      expect(w.find('.stub-dialog').exists()).toBe(false)
      expect(w.emitted('open-answers')).toEqual([[KEY]])
    })

    it('offers no answers without a question, or where the host has none to open', async () => {
      const w = await mountTab({ selectedItem: FLOW, exposures: [PLAIN, { ...PLAIN, id: 'e2', questionKey: KEY }], openAnswers: true })
      await openExpanded(w, 'e1')
      expect(answers(w).exists()).toBe(false)
      await w.setProps({ openAnswers: false } as any)
      await w.find('.stub-dialog [data-exposure-id="e2"]').trigger('click')
      expect(answers(w).exists()).toBe(false)
    })
  })

  it('says over the findings what is not assessed, also when there are some, with the way to link data', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [PLAIN], notAssessed: [{ text: 'No data here.', linkData: true }, { text: 'No flow here.' }] })
    expect(w.findAll('.not-assessed-line').map(line => line.find('span').text())).toEqual(['No data here.', 'No flow here.'])
    expect(w.findAll('.not-assessed-link')).toHaveLength(1)
    await w.find('.not-assessed-link').trigger('click')
    expect(w.emitted('link-data')).toHaveLength(1)
    await openExpanded(w, 'e1')
    expect(w.findAll('.not-assessed-line')).toHaveLength(2)
  })

  it('keeps the open finding through a re-read by its id, and shows no other in its place once it is gone', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD, HELD_TWO] })
    await openExpanded(w, 'h2')
    const detail = () => w.find('.stub-dialog .exposures-detail')
    const active = () => w.findAll('.stub-dialog [data-exposure-id][data-active="true"]').map(el => el.attributes('data-exposure-id'))
    await w.setProps({ exposures: [PLAIN, { ...HELD_TWO }, HELD] } as any)
    await flushPromises()
    expect(active()).toEqual(['h2'])
    await w.setProps({ exposures: [PLAIN, HELD] } as any)
    await flushPromises()
    expect(active()).toEqual([])
    expect(detail().text()).toBe('This finding is no longer listed. Select another one.')
    expect(detail().findAll('button')).toHaveLength(0)
    // Nor after one more re-read; a pick shows that finding.
    await w.setProps({ exposures: [HELD, PLAIN] } as any)
    await flushPromises()
    expect(active()).toEqual([])
    await w.find('.stub-dialog [data-exposure-id="e1"]').trigger('click')
    expect(active()).toEqual(['e1'])
    expect(detail().text()).not.toContain('no longer listed')
  })

  it('announces that the open finding is gone, and moves focus from its detail, or from nothing, to the list', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD, HELD_TWO, PLAIN] })
    await openExpanded(w, 'h2')
    // The line is there before its text, so a screen reader hears the change.
    const line = w.find('.stub-dialog .exposures-detail [role="status"]').element
    expect(line.textContent).toBe('')
    const focused = () => (document.activeElement as HTMLElement | null)?.dataset?.exposureId
    ;(w.find('.stub-dialog .exposures-detail button').element as HTMLElement).focus()
    await w.setProps({ exposures: [HELD, PLAIN] } as any)
    await flushPromises()
    expect(w.find('.stub-dialog .exposures-detail [role="status"]').element).toBe(line)
    expect(line.textContent).toBe('This finding is no longer listed. Select another one.')
    const first = w.find('.stub-dialog [data-exposure-id]').attributes('data-exposure-id')
    expect(focused()).toBe(first)
    // Focus elsewhere in the view stays where it is.
    await w.find('.stub-dialog [data-exposure-id="h1"]').trigger('click')
    const add = w.find('.stub-dialog [aria-label="Add exposure"]').element as HTMLElement
    add.focus()
    await w.setProps({ exposures: [PLAIN] } as any)
    await flushPromises()
    expect(document.activeElement).toBe(add)
  })

  it('keeps an item\'s dialog, opened from About, when a re-read leaves no finding that names an item', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD] })
    await cell(w, 'h1', 'about').find('button.about-link').trigger('click')
    const editor = w.findComponent({ name: 'DataItemEditor' }).vm.$
    await w.setProps({ exposures: [] } as any)
    await flushPromises()
    expect(w.findComponent({ name: 'DataItemEditor' }).exists()).toBe(true)
    expect(w.findComponent({ name: 'DataItemEditor' }).vm.$).toBe(editor)
  })

  it('has no About column without a finding that names items', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [PLAIN, { ...HELD, heldData: false, aboutData: [] }] })
    expect(headers(w)).toEqual(['name', 'description', 'exploitedBy'])
  })

  it('offers first in the expanded view to record the holding\'s protection, which closes it and asks for the holding', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD], recordHoldings: true })
    await openExpanded(w, 'h1')
    const bar = record(w).element.parentElement!
    expect(bar.firstElementChild).toBe(record(w).element)
    expect(record(w).text()).toBe('Record protection for this holding')
    expect(w.find('.stub-dialog .exposure-list-about').text()).toBe('About Card')
    await record(w).trigger('click')
    await flushPromises()
    expect(w.find('.stub-dialog').exists()).toBe(false)
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1' }]])
  })

  it('names the items in the detail too, under the finding\'s name, and nothing there for another finding', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD_TWO, PLAIN], recordHoldings: true })
    await openExpanded(w, 'h2')
    expect(w.find('.stub-dialog .exposures-detail-about').text()).toBe('About Card, Mail')
    w.unmount()
    const other = await mountTab({ selectedItem: HOLDER, exposures: [HELD_TWO, PLAIN], recordHoldings: true })
    await openExpanded(other, PLAIN.id)
    expect(other.find('.stub-dialog .exposures-detail').exists()).toBe(true)
    expect(other.find('.stub-dialog .exposures-detail-about').exists()).toBe(false)
  })

  it('makes it a menu of the items for a finding about several', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD_TWO], recordHoldings: true })
    await openExpanded(w, 'h2')
    await record(w).trigger('click')
    const items = w.findAll('.stub-dialog .stub-menu-content .record-holding-item')
    expect(items.map(item => item.text())).toEqual(['Card', 'Mail'])
    await items[1].trigger('click')
    await flushPromises()
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd2', holderId: 'S1' }]])
  })

  it('offers no Customize on a finding about held data, even where the host cannot open a holding', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD] })
    await openExpanded(w, 'h1')
    expect(customizeButton(w)).toBeUndefined()
  })

  it('still offers Customize on a finding not about held data, as a copy on the holder', async () => {
    mocks.flow.supersedeExposure.mockResolvedValue({ userCopy: { id: 'c1' }, systemDispositionResult: { success: true } })
    const w = await mountTab({ selectedItem: HOLDER, exposures: [PLAIN, { ...HELD, id: 'h9', heldData: false }] })
    await openExpanded(w, 'h9')
    await customizeButton(w)!.trigger('click')
    await flushPromises()
    expect(mocks.flow.supersedeExposure).toHaveBeenCalledWith(expect.objectContaining({ exposureId: 'h9', elementId: 'S1' }))
  })

  it('does not offer it where the host cannot open a holding, or for a finding not about held data', async () => {
    let w = await mountTab({ selectedItem: HOLDER, exposures: [HELD] })
    await openExpanded(w, 'h1')
    expect(record(w).exists()).toBe(false)
    w.unmount()
    w = await mountTab({ selectedItem: HOLDER, exposures: [PLAIN], recordHoldings: true })
    await openExpanded(w, 'e1')
    expect(record(w).exists()).toBe(false)
  })
})

describe('the findings about an item, on its holders', () => {
  const ON_LEDGER = { ...HELD_TWO, holder: { id: 'S1', name: 'Ledger' } }
  const ON_CACHE = { ...HELD, id: 'h3', holder: { id: 'S2', name: 'Cache' } }

  it('name each row\'s holder in an On column after Name, with no About column and nothing to create', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_LEDGER, ON_CACHE], about: true })
    expect(headers(w)).toEqual(['name', 'holder', 'description', 'exploitedBy'])
    expect(cell(w, 'h3', 'holder').text()).toBe('Cache')
    expect(w.find('.exposures-add').exists()).toBe(false)
    await openExpanded(w, 'h3')
    expect(w.find('.stub-dialog [data-exposure-id="h3"] .exposure-list-holder').text()).toBe('On Cache')
    expect(w.find('.stub-dialog [aria-label="Add exposure"]').exists()).toBe(false)
  })

  it('record this item\'s holding on the row\'s holder, only this item, as a single action', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_LEDGER], about: true, recordHoldings: true })
    await openExpanded(w, 'h2')
    expect(w.find('.stub-dialog .stub-menu').exists()).toBe(false)
    await record(w).trigger('click')
    await flushPromises()
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1' }]])
  })

  it('offer no Customize: a finding about held data is decided by recording the holding', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_CACHE], about: true, recordHoldings: true })
    await openExpanded(w, 'h3')
    expect(customizeButton(w)).toBeUndefined()
    expect(record(w).exists()).toBe(true)
  })

  it('say when there are none, in their own words, in the list and in the expanded view', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_CACHE], about: true })
    expect(w.findComponent(VDataTableStub).vm.$attrs['no-data-text']).toBe('No findings about this item on its holders.')
    await openExpanded(w, 'h3')
    await w.setProps({ exposures: [] } as any)
    await flushPromises()
    expect(w.find('.stub-dialog').text()).toContain('No findings about this item on its holders.')
    expect(w.find('.stub-dialog').text()).not.toContain('No exposures on this element.')
  })

  it('raise an issue on the row\'s holder, named for it, with the item among its elements', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_CACHE], about: true })
    await openExpanded(w, 'h3')
    w.findComponent({ name: 'IssueSelector' }).vm.$emit('add:issue', { issueClass: { id: 'IC' }, id: 'h3', name: 'unprotected_copy', description: 'x' })
    await flushPromises()
    const attrs = w.findComponent({ name: 'IssueDialog' }).vm.$attrs
    expect(attrs['issue-name']).toBe('unprotected_copy Issue on Cache')
    expect((attrs['element-ids'] as string[]).slice(0, 2)).toEqual(['S2', 'd1'])
    expect(attrs['element-ids']).toContain('h3')
  })

  // The platform answers a holder as null when it cannot name one: the row shows none, and nothing acts on one.
  it('show no holder, and offer no recording, for a row whose holder is not known', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [{ ...ON_CACHE, holder: null }], about: true, recordHoldings: true })
    expect(cell(w, 'h3', 'holder').text()).toBe('')
    await openExpanded(w, 'h3')
    expect(w.find('.stub-dialog [data-exposure-id="h3"] .exposure-list-holder').exists()).toBe(false)
    expect(record(w).exists()).toBe(false)
    expect(customizeButton(w)).toBeUndefined()
  })

  it('add a risk on the row\'s holder, whose cause names it', async () => {
    mocks.flow.modelId = 'M1'
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_CACHE], about: true })
    await openExpanded(w, 'h3')
    const subject = riskSubject(w)!
    expect(subject).toMatchObject({ kind: 'exposure', modelId: 'M1', elementId: 'S2', elementLabel: 'Cache', exposure: { id: 'h3' } })
    expect(emptyForm(subject).causeText).toBe('unprotected copy on Cache')
  })

  it('offer no risk on a row whose holder is not known', async () => {
    mocks.flow.modelId = 'M1'
    const w = await mountTab({ selectedItem: ITEM, exposures: [{ ...ON_CACHE, holder: null }], about: true })
    await openExpanded(w, 'h3')
    expect(w.findComponent({ name: 'IssueSelector' }).exists()).toBe(true)
    expect(riskSubject(w)).toBeNull()
  })

  it('copy a finding to an issue on the row\'s holder, with the item among its elements', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_CACHE], about: true })
    await openExpanded(w, 'h3')
    w.findComponent({ name: 'IssueSelector' }).vm.$emit('copy:issue', { id: 'h3', name: 'unprotected_copy', description: '' })
    await flushPromises()
    const clip = mocks.setClipboard.mock.calls[0][0]
    expect(clip.description).toBe('unprotected_copy Issue on Cache')
    expect(clip.elementIds.slice(0, 3)).toEqual(['h3', 'S2', 'd1'])
  })

  it('copy a finding\'s own text after the holder\'s name, set apart', async () => {
    const w = await mountTab({ selectedItem: ITEM, exposures: [ON_CACHE], about: true })
    await openExpanded(w, 'h3')
    w.findComponent({ name: 'IssueSelector' }).vm.$emit('copy:issue', { id: 'h3', name: 'unprotected_copy', description: 'Own text' })
    await flushPromises()
    expect(mocks.setClipboard.mock.calls[0][0].description).toBe('unprotected_copy Issue on Cache: Own text')
  })
})

describe('issues on a holder\'s own findings', () => {
  it('are on the holder, as before', async () => {
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD] })
    await openExpanded(w, 'h1')
    w.findComponent({ name: 'IssueSelector' }).vm.$emit('add:issue', { issueClass: { id: 'IC' }, id: 'h1', name: 'unprotected_copy', description: 'x' })
    await flushPromises()
    const attrs = w.findComponent({ name: 'IssueDialog' }).vm.$attrs
    expect(attrs['issue-name']).toBe('unprotected_copy Issue on Ledger')
    expect(attrs['element-ids']).toEqual(['S1', '', '', 'h1'])
  })

  it('and so are its risks', async () => {
    mocks.flow.modelId = 'M1'
    const w = await mountTab({ selectedItem: HOLDER, exposures: [HELD] })
    await openExpanded(w, 'h1')
    const subject = riskSubject(w)!
    expect(subject).toMatchObject({ elementId: 'S1', elementLabel: 'Ledger' })
    expect(emptyForm(subject).causeText).toBe('unprotected copy on Ledger')
  })
})

// A flow keeps its name in `label`, not in `data.label`.
describe('issues and risks on a flow\'s findings', () => {
  const ON_FLOW = { id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: {} }

  it('name the flow in the issue', async () => {
    const w = await mountTab({ selectedItem: ON_FLOW, exposures: [PLAIN] })
    await openExpanded(w, 'e1')
    w.findComponent({ name: 'IssueSelector' }).vm.$emit('add:issue', { issueClass: { id: 'IC' }, id: 'e1', name: 'weak_tls', description: 'x' })
    await flushPromises()
    expect(w.findComponent({ name: 'IssueDialog' }).vm.$attrs['issue-name']).toBe('weak_tls Issue on Query')
  })

  it('name the flow in the risk\'s cause', async () => {
    mocks.flow.modelId = 'M1'
    const w = await mountTab({ selectedItem: ON_FLOW, exposures: [PLAIN] })
    await openExpanded(w, 'e1')
    const subject = riskSubject(w)!
    expect(subject).toMatchObject({ elementId: 'F1', elementLabel: 'Query' })
    expect(emptyForm(subject).causeText).toBe('weak tls on Query')
  })
})
