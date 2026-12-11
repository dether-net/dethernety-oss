// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach, beforeEach, type MockInstance } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, onMounted, reactive } from 'vue'
import { VDataTableStub, VMenuStub, vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The Exposures tab: one line per exposure at fixed widths, the technique ids with their names, and an exposure's name
 * opening the expanded view on it, with focus there and back.
 */

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => reactive({ issueClasses: [], setIssueDataClipboard: vi.fn() }) }))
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

import SettingsExposuresTab from '../SettingsExposuresTab.vue'
import ExposuresPanel from '@/components/DataFlow/ExposuresPanel.vue'

// Emits after-enter once its content is in, as Vuetify's dialog does at the end of its transition.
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

const EXPOSURES = [
  {
    id: 'e1', name: 'sql_injection', description: 'Unsanitised input reaches the query builder of the ledger service',
    exploitedBy: [
      { id: 't1', attack_id: 'T1190', name: 'Exploit Public-Facing Application' },
      { id: 't2', attack_id: 'T1059', name: 'Command and Scripting Interpreter' },
      { id: 't3', attack_id: 'T1078', name: 'Valid Accounts' },
    ],
  },
  { id: 'e2', name: 'prompt_injection', description: 'Untrusted text steers the model', exploitedByAtlas: [{ id: 'a1', atlas_id: 'AML.T0051', name: 'LLM Prompt Injection' }] },
  { id: 'e3', name: 'weak_tls', description: '', exploitedBy: [] },
]
const HOST = { id: 'P1', data: { label: 'Payments' } }

let wrapper: VueWrapper | null = null
const mountTab = async () => {
  wrapper = mount(SettingsExposuresTab, {
    props: { selectedItem: HOST as any, exposures: EXPOSURES as any },
    global: { components: { ...vuetifyStubs, VDialog: VDialogStub, VListItem: VListItemStub, VMenu: VMenuStub } },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const cell = (w: VueWrapper, id: string, key: string) => w.find(`.stub-row[data-id="${id}"] .stub-cell[data-key="${key}"]`)
const nameButton = (w: VueWrapper, id: string) => cell(w, id, 'name').find('button.name-link')

// Whether a focus is the browser's keyboard focus, as `:focus-visible` answers it: by default yes, as the focus cases
// below are the keyboard's; a case about a focus that a click or the panel gave says no.
let focusVisible = true
let matchesSpy: MockInstance | null = null
const nativeMatches = Element.prototype.matches
beforeEach(() => {
  focusVisible = true
  matchesSpy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? focusVisible : nativeMatches.call(this, selector)
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  matchesSpy?.mockRestore()
  matchesSpy = null
})

describe('the compact table', () => {
  it('lays out at fixed widths, Description taking only the room left, with no actions column', async () => {
    const w = await mountTab()
    const headers = w.findComponent(VDataTableStub).props('headers') as any[]
    expect(headers.map(h => [h.key, h.width, h.minWidth])).toEqual([
      ['name', 260, undefined],
      ['description', undefined, 0],
      ['exploitedBy', 130, undefined],
    ])
  })

  it('makes the name a native button named "Open <name>", cut to one line beside its badge, with the whole name in its tooltip', async () => {
    const w = await mountTab()
    const button = nameButton(w, 'e1')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('Open sql injection')
    expect(button.classes()).toContain('text-truncate')
    const line = cell(w, 'e1', 'name').find('.exposure-name-line')
    expect(line.find('button.name-link').exists()).toBe(true)
    // The badge inline, without the top margin it takes when stacked, so it sits on the line.
    expect(line.find('.exposure-badge').findComponent({ name: 'LifecycleBadge' }).props('inline')).toBe(true)
    expect(cell(w, 'e1', 'name').find('.stub-tooltip').attributes('data-tooltip')).toBe('sql injection')
  })

  it('cuts the description to one line with its whole text in a tooltip', async () => {
    const w = await mountTab()
    const description = cell(w, 'e1', 'description')
    expect(description.find('.text-truncate').text()).toBe('Unsanitised input reaches the query builder of the ledger service')
    expect(description.find('.stub-tooltip').attributes('data-tooltip')).toBe('Unsanitised input reaches the query builder of the ledger service')
  })

  it('wraps a long description\'s tooltip at 400px', async () => {
    const w = await mountTab()
    expect(cell(w, 'e1', 'description').find('.stub-tooltip').attributes('data-max-width')).toBe('400')
  })

  // The techniques' cell: the first id, then "+N" for the rest, which opens every technique.
  const techCell = (w: VueWrapper, id: string) => cell(w, id, 'exploitedBy')
  const more = (w: VueWrapper, id: string) => techCell(w, id).find('button.tech-more')
  const menuItems = (w: VueWrapper, id: string) => techCell(w, id).findAll('.stub-menu-content .tech-menu-item')

  it('shows the first technique\'s id, then +N named "N more techniques", and no other id', async () => {
    const w = await mountTab()
    const first = techCell(w, 'e1').find('.tech-line > .tech-link')
    expect(first.text()).toBe('T1190')
    expect(first.attributes('aria-label')).toBe('T1190, Exploit Public-Facing Application')
    expect(more(w, 'e1').text()).toBe('+2')
    expect(more(w, 'e1').attributes()).toMatchObject({ type: 'button', 'aria-label': '2 more techniques' })
    expect(techCell(w, 'e1').findAll('.tech-line .tech-link').length).toBe(1)
    expect(techCell(w, 'e1').find('.tech-line').text()).not.toContain('T1059')
  })

  it('says +1, named "1 more technique", for two', async () => {
    const two = EXPOSURES.map(e => (e.id === 'e1' ? { ...e, exploitedBy: e.exploitedBy!.slice(0, 2) } : e))
    wrapper = mount(SettingsExposuresTab, {
      props: { selectedItem: HOST as any, exposures: two as any },
      global: { components: { ...vuetifyStubs, VDialog: VDialogStub, VListItem: VListItemStub, VMenu: VMenuStub } },
      attachTo: document.body,
    })
    await flushPromises()
    expect(more(wrapper, 'e1').text()).toBe('+1')
    expect(more(wrapper, 'e1').attributes('aria-label')).toBe('1 more technique')
  })

  it('shows one technique as its id alone, with no +N', async () => {
    const w = await mountTab()
    expect(techCell(w, 'e2').find('.tech-link').text()).toBe('AML.T0051')
    expect(more(w, 'e2').exists()).toBe(false)
  })

  it('opens from +N a list of every technique, the first included, each as its id and name', async () => {
    const w = await mountTab()
    expect(techCell(w, 'e1').find('.stub-menu-content').exists()).toBe(false)
    await more(w, 'e1').trigger('click')
    expect(menuItems(w, 'e1').map(item => item.text().replace(/\s+/g, ' ').trim())).toEqual([
      'T1190 Exploit Public-Facing Application',
      'T1059 Command and Scripting Interpreter',
      'T1078 Valid Accounts',
    ])
  })

  it('opens the technique\'s dialog from an ATT&CK technique in the list', async () => {
    const w = await mountTab()
    await more(w, 'e1').trigger('click')
    await menuItems(w, 'e1')[2].trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'AttackTechniqueDialog' }).props('attackId')).toBe('T1078')
  })

  it('links an ATLAS technique in the list out to its page, in a new tab', async () => {
    const mixed = EXPOSURES.map(e => (e.id === 'e1' ? { ...e, exploitedByAtlas: [{ id: 'a9', atlas_id: 'AML.T0043', name: 'Craft Adversarial Data' }] } : e))
    wrapper = mount(SettingsExposuresTab, {
      props: { selectedItem: HOST as any, exposures: mixed as any },
      global: { components: { ...vuetifyStubs, VDialog: VDialogStub, VListItem: VListItemStub, VMenu: VMenuStub } },
      attachTo: document.body,
    })
    await flushPromises()
    await more(wrapper, 'e1').trigger('click')
    const atlas = menuItems(wrapper, 'e1')[3]
    expect(atlas.text()).toContain('AML.T0043 Craft Adversarial Data')
    expect(atlas.attributes('href')).toContain('AML.T0043')
    expect(atlas.attributes()).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
  })

  it('makes the first ATT&CK id a native button that opens its dialog, and the first ATLAS id a link out', async () => {
    const w = await mountTab()
    const first = techCell(w, 'e1').find('.tech-line > .tech-link')
    expect(first.element.tagName).toBe('BUTTON')
    expect(first.attributes('type')).toBe('button')
    await first.trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'AttackTechniqueDialog' }).props('attackId')).toBe('T1190')
    const atlas = techCell(w, 'e2').find('a.tech-link[href]')
    expect(atlas.text()).toBe('AML.T0051')
    expect(atlas.attributes()).toMatchObject({ 'aria-label': 'AML.T0051, LLM Prompt Injection', target: '_blank', rel: 'noopener noreferrer' })
  })

  it('keeps every technique with its name in the line\'s tooltip, one a line', async () => {
    const w = await mountTab()
    expect(techCell(w, 'e1').find('.stub-tooltip').attributes('data-tooltip')).toBe(
      'T1190 Exploit Public-Facing Application\nT1059 Command and Scripting Interpreter\nT1078 Valid Accounts')
  })

  it('closes the line\'s tooltip when the list opens, so the two never overlap', async () => {
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    await more(w, 'e1').trigger('focusin')
    expect(tip()).toBe('true')
    await more(w, 'e1').trigger('click')
    expect(tip()).toBe('false')
  })

  // While the list is open, the tooltip is held closed and drops the pointer's own close: closing the list closes it.
  it('leaves the line\'s tooltip closed when the list closes', async () => {
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    await more(w, 'e1').trigger('click')
    techCell(w, 'e1').findComponent({ name: 'VTooltip' }).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(tip()).toBe('false')
    await more(w, 'e1').trigger('click')
    expect(techCell(w, 'e1').find('.stub-menu').attributes('data-open')).toBe('false')
    expect(tip()).toBe('false')
  })

  // A click need not focus what it clicks (Safari, Firefox on macOS), and a list item is gone once its list closes.
  it('puts focus back on the first id when the technique\'s dialog it opened closes', async () => {
    const w = await mountTab()
    await techCell(w, 'e1').find('.tech-line > .tech-link').trigger('click')
    await flushPromises()
    w.findComponent({ name: 'AttackTechniqueDialog' }).vm.$emit('close')
    await flushPromises()
    expect(w.findComponent({ name: 'AttackTechniqueDialog' }).exists()).toBe(false)
    expect(document.activeElement).toBe(techCell(w, 'e1').find('.tech-line > .tech-link').element)
  })

  it('puts focus back on +N when the technique\'s dialog opened from its list closes', async () => {
    const w = await mountTab()
    await more(w, 'e1').trigger('click')
    await menuItems(w, 'e1')[1].trigger('click')
    await flushPromises()
    expect(w.findComponent({ name: 'AttackTechniqueDialog' }).props('attackId')).toBe('T1059')
    w.findComponent({ name: 'AttackTechniqueDialog' }).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(more(w, 'e1').element)
  })

  // The panel gives focus back to "+N" after a mouse user closes the dialog: that focus is not the keyboard's, and a
  // tooltip it opened would linger over the row's other tooltips.
  it('leaves the line\'s tooltip closed on a focus that is not the keyboard\'s, as the one given back after the dialog', async () => {
    focusVisible = false
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    await more(w, 'e1').trigger('click')
    await menuItems(w, 'e1')[1].trigger('click')
    // Vuetify's list closes on a click on its content; the stub's is closed as it would be.
    techCell(w, 'e1').findComponent({ name: 'VMenu' }).vm.$emit('update:modelValue', false)
    await flushPromises()
    w.findComponent({ name: 'AttackTechniqueDialog' }).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(more(w, 'e1').element)
    await more(w, 'e1').trigger('focusin')
    expect(tip()).toBe('false')
  })

  // A mouse user's focus left on +N (after a click, or given back after the dialog) does not hold the tooltip open: the
  // pointer leaving for the description closes it, so the two tooltips never overlap.
  it('closes the line\'s tooltip when the pointer leaves, though focus that is not the keyboard\'s is in the line', async () => {
    focusVisible = false
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    ;(more(w, 'e1').element as HTMLElement).focus()
    await more(w, 'e1').trigger('focusin')
    expect(document.activeElement).toBe(more(w, 'e1').element)
    expect(tip()).toBe('false')
    // The tooltip's own hover handling: the pointer comes, then goes.
    techCell(w, 'e1').findComponent({ name: 'VTooltip' }).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(tip()).toBe('true')
    techCell(w, 'e1').findComponent({ name: 'VTooltip' }).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(tip()).toBe('false')
  })

  it('opens the line\'s tooltip on a keyboard focus on +N', async () => {
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    await more(w, 'e1').trigger('focusin')
    expect(tip()).toBe('true')
  })

  it('opens the techniques\' tooltip while focus is in the line, and closes it when focus leaves the cell', async () => {
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    expect(tip()).toBe('false')
    const first = techCell(w, 'e1').find('.tech-line > .tech-link')
    await first.trigger('focusin')
    expect(tip()).toBe('true')
    // From the id to +N, it stays open.
    await first.trigger('focusout', { relatedTarget: more(w, 'e1').element })
    expect(tip()).toBe('true')
    await more(w, 'e1').trigger('focusout', { relatedTarget: null })
    expect(tip()).toBe('false')
  })

  it('keeps the techniques\' tooltip open when the pointer leaves while focus is still in the line', async () => {
    const w = await mountTab()
    const tip = () => techCell(w, 'e1').find('.stub-tooltip').attributes('data-open')
    const first = techCell(w, 'e1').find('.tech-line > .tech-link')
    ;(first.element as HTMLElement).focus()
    await first.trigger('focusin')
    expect(tip()).toBe('true')
    // The tooltip's own hover handling asks to close it.
    techCell(w, 'e1').findComponent({ name: 'VTooltip' }).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(tip()).toBe('true')
  })

  it('says No technique for an exposure with none', async () => {
    const w = await mountTab()
    const none = cell(w, 'e3', 'exploitedBy')
    expect(none.find('[aria-hidden="true"]').text()).toBe('—')
    expect(none.find('.d-sr-only').text()).toBe('No technique')
  })

  describe('as the Data tab', () => {
    it('is compact, with a fixed header, and the shared pager in place of the default footer', async () => {
      const w = await mountTab()
      const table = w.find('.stub-table')
      expect(table.attributes('data-density')).toBe('compact')
      expect(table.attributes('data-fixed-header')).toBe('true')
      expect(table.attributes('data-hide-default-footer')).toBe('true')
      expect(table.find('.table-pager').exists()).toBe(true)
    })

    it('pages five at a time', async () => {
      const many = Array.from({ length: 7 }, (_, i) => ({ id: `m${i + 1}`, name: `exposure_${i + 1}`, description: '' }))
      wrapper = mount(SettingsExposuresTab, {
        props: { selectedItem: HOST as any, exposures: many as any },
        global: { components: { ...vuetifyStubs, VDialog: VDialogStub, VListItem: VListItemStub, VMenu: VMenuStub } },
        attachTo: document.body,
      })
      await flushPromises()
      const w = wrapper
      expect(w.find('.table-pager-range').text()).toBe('1–5 of 7')
      expect(w.find('.stub-table').attributes('data-items-per-page')).toBe('5')
      await w.find('.table-pager [aria-label="Next page"]').trigger('click')
      expect(w.find('.stub-table').attributes('data-page')).toBe('2')
      expect(w.find('.table-pager-range').text()).toBe('6–7 of 7')
    })

    it('has + first, in a toolbar above the table, then Maximize in a column of its own, both 40px', async () => {
      const w = await mountTab()
      const add = w.find('.st-tab > .st-main > .st-toolbar .exposures-add')
      const maximize = w.find('.st-tab > .st-aside .exposures-maximize')
      expect(add.attributes()).toMatchObject({ 'aria-label': 'New exposure', icon: 'mdi-plus', size: '40', variant: 'outlined', color: 'secondary' })
      expect(maximize.attributes()).toMatchObject({ 'aria-label': 'Open expanded view', icon: 'mdi-window-maximize', size: '40', variant: 'text', color: 'secondary' })
      expect(add.element.compareDocumentPosition(maximize.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(w.find('.stub-table .exposures-add').exists()).toBe(false)
      await add.trigger('click')
      expect(w.findComponent({ name: 'ExposureDialog' }).exists()).toBe(true)
    })
  })

  it('has no buttons of its own on a row: each action is in the expanded view', async () => {
    const w = await mountTab()
    for (const label of ['Delete exposure', 'Affirm exposure', 'Dispose', 'Edit exposure', 'Customize as an editable copy']) {
      expect(w.find(`.stub-row [aria-label="${label}"]`).exists()).toBe(false)
    }
    expect(w.find('.stub-row issueselector').exists()).toBe(false)
  })
})

describe('the expanded view, from a name or Maximize', () => {
  const listItem = (w: VueWrapper, id: string) => w.find(`.exposures-list [data-exposure-id="${id}"]`)

  it('opens on the exposure whose name was followed, with focus on it, and focus back on the name when it closes', async () => {
    const w = await mountTab()
    await nameButton(w, 'e2').trigger('click')
    await flushPromises()
    expect(listItem(w, 'e2').attributes('data-active')).toBe('true')
    expect(document.activeElement).toBe(listItem(w, 'e2').element)
    await w.find('.stub-dialog [icon="mdi-close"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(nameButton(w, 'e2').element)
  })

  it('puts focus on Maximize at close when the name that opened it is gone', async () => {
    const w = await mountTab()
    await nameButton(w, 'e2').trigger('click')
    await flushPromises()
    await w.setProps({ exposures: EXPOSURES.filter(e => e.id !== 'e2') as any })
    await flushPromises()
    await w.find('.stub-dialog [icon="mdi-close"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('[aria-label="Open expanded view"]').element)
  })

  it('opens on the first from Maximize, and focus goes back to Maximize when it closes', async () => {
    const w = await mountTab()
    await w.find('[aria-label="Open expanded view"]').trigger('click')
    await flushPromises()
    expect(listItem(w, 'e1').attributes('data-active')).toBe('true')
    await w.find('.stub-dialog [icon="mdi-close"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('[aria-label="Open expanded view"]').element)
  })

  it('opens on the first when the exposure asked for is gone', async () => {
    wrapper = mount(ExposuresPanel, {
      props: { variant: 'expanded', selectedItem: HOST as any, exposures: EXPOSURES as any, initialExposureId: 'gone' },
      global: { components: { ...vuetifyStubs, VListItem: VListItemStub } },
      attachTo: document.body,
    })
    await flushPromises()
    expect(listItem(wrapper, 'e1').attributes('data-active')).toBe('true')
  })
})
