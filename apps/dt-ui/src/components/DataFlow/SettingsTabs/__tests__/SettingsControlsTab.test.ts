// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { VDataTableStub, vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The Controls tab: one line per control at fixed widths, as the Data tab is, and the control's name opening it.
 */

vi.mock('@/components/Dialogs/Control/ControlDialog.vue', () => ({ default: { name: 'ControlDialog', props: ['id', 'show'], render: () => null } }))
vi.mock('@/components/Dialogs/Browser/ContentChooserDialog.vue', () => ({ default: { name: 'ContentChooserDialog', emits: ['add', 'close', 'remove-request'], render: () => null } }))

import SettingsControlsTab from '../SettingsControlsTab.vue'

const CONTROLS = [
  { id: 'c1', name: 'Web application firewall', description: 'Filters requests at the edge before they reach the service', controlClasses: [{ id: 'k1', name: 'Network filter' }, { id: 'k2', name: 'Edge' }] },
  { id: 'c2', name: '', description: '', controlClasses: [] },
  { id: 'c3', name: 'Backups', description: '', controlClasses: [{ id: 'k3', name: 'Recovery' }] },
  { id: 'c4', name: 'Key rotation', description: '', controlClasses: [{ id: 'k4', name: 'Cryptographic key management and lifecycle' }] },
]

let wrapper: VueWrapper | null = null
const mountTab = async () => {
  wrapper = mount(SettingsControlsTab, {
    props: { selectedItem: { id: 'P1' }, selectedControlIds: ['c1'], controls: CONTROLS as any },
    global: { components: vuetifyStubs },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const cell = (w: VueWrapper, id: string, key: string) => w.find(`.stub-row[data-id="${id}"] .stub-cell[data-key="${key}"]`)

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('the Controls tab', () => {
  it('lays out at fixed widths, Description taking only the room left, with no actions column', async () => {
    const w = await mountTab()
    const headers = w.findComponent(VDataTableStub).props('headers') as any[]
    expect(headers.map(h => [h.key, h.width, h.minWidth])).toEqual([
      ['data-table-select', 36, undefined],
      ['name', 180, undefined],
      ['description', undefined, 0],
      ['controlClasses', 160, undefined],
    ])
  })

  it('makes the name a native button named "Edit <name>", cut to one line with the whole name in its tooltip', async () => {
    const w = await mountTab()
    const button = cell(w, 'c1', 'name').find('button.name-link')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('Edit Web application firewall')
    expect(button.classes()).toContain('text-truncate')
    expect(cell(w, 'c1', 'name').find('.stub-tooltip').attributes('data-tooltip')).toBe('Web application firewall')
  })

  it('opens the control\'s dialog from its name', async () => {
    const w = await mountTab()
    await cell(w, 'c1', 'name').find('button.name-link').trigger('click')
    expect(w.findComponent({ name: 'ControlDialog' }).props('id')).toBe('c1')
  })

  it('shows Untitled for a control with no name, named "Edit Untitled control"', async () => {
    const w = await mountTab()
    const button = cell(w, 'c2', 'name').find('button.name-link')
    expect(button.text()).toBe('Untitled')
    expect(button.attributes('aria-label')).toBe('Edit Untitled control')
  })

  it('cuts the description to one line, the whole text in a tooltip', async () => {
    const w = await mountTab()
    const description = cell(w, 'c1', 'description')
    expect(description.find('.text-truncate').text()).toBe('Filters requests at the edge before they reach the service')
    expect(description.find('.stub-tooltip').attributes('data-tooltip')).toBe('Filters requests at the edge before they reach the service')
  })

  describe('the classes column: a name for one, a count for several, never a chip', () => {
    it('says No class, in medium emphasis, for none', async () => {
      const w = await mountTab()
      const classes = cell(w, 'c2', 'controlClasses')
      expect(classes.find('.control-no-class').text()).toBe('No class')
      expect(classes.find('.control-no-class').classes()).toContain('text-medium-emphasis')
      expect(classes.find('.stub-tooltip').exists()).toBe(false)
    })

    it('shows one class by its name, as plain text cut to one line, the whole name in its tooltip', async () => {
      const w = await mountTab()
      const classes = cell(w, 'c3', 'controlClasses')
      const text = classes.find('.control-classes')
      expect(text.text()).toBe('Recovery')
      expect(text.classes()).toContain('text-truncate')
      expect(text.attributes('aria-label')).toBeUndefined()
      expect(classes.find('.stub-tooltip').attributes('data-tooltip')).toBe('Recovery')
    })

    it('cuts a long single name to one line, the whole of it in the tooltip', async () => {
      const w = await mountTab()
      const classes = cell(w, 'c4', 'controlClasses')
      expect(classes.find('.control-classes').text()).toBe('Cryptographic key management and lifecycle')
      expect(classes.find('.control-classes').classes()).toContain('text-truncate')
      expect(classes.find('.stub-tooltip').attributes('data-tooltip')).toBe('Cryptographic key management and lifecycle')
    })

    it('counts two or more, the tooltip listing each a line, and a screen reader hearing every name', async () => {
      const w = await mountTab()
      const classes = cell(w, 'c1', 'controlClasses')
      const count = classes.find('.control-classes')
      expect(count.find('[aria-hidden="true"]').text()).toBe('2 classes')
      expect(count.find('.d-sr-only').text()).toBe('2 classes: Network filter, Edge')
      expect(count.attributes('aria-label')).toBeUndefined()
      expect(classes.find('.stub-tooltip').attributes('data-tooltip')).toBe('Network filter\nEdge')
    })

    // Its tooltip opens on focus, as the tooltip's activator: a keyboard reaches the names too.
    it('lets the keyboard reach a count, and only a count', async () => {
      const w = await mountTab()
      expect(cell(w, 'c1', 'controlClasses').find('.control-classes').attributes('tabindex')).toBe('0')
      expect(cell(w, 'c3', 'controlClasses').find('.control-classes').attributes('tabindex')).toBeUndefined()
    })

    it('shows no chip in any row', async () => {
      const w = await mountTab()
      expect(w.find('.stub-cell[data-key="controlClasses"] .v-chip').exists()).toBe(false)
      expect(w.find('.stub-cell[data-key="controlClasses"] v-chip').exists()).toBe(false)
    })
  })

  it('has no pencil', async () => {
    const w = await mountTab()
    expect(w.find('[icon="mdi-pencil"]').exists()).toBe(false)
  })

  it('wraps a long description\'s tooltip at 400px', async () => {
    const w = await mountTab()
    expect(cell(w, 'c1', 'description').find('.stub-tooltip').attributes('data-max-width')).toBe('400')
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
      const many = Array.from({ length: 7 }, (_, i) => ({ id: `m${i + 1}`, name: `Control ${i + 1}`, description: '', controlClasses: [] }))
      wrapper = mount(SettingsControlsTab, {
        props: { selectedItem: { id: 'P1' }, selectedControlIds: [], controls: many as any },
        global: { components: vuetifyStubs },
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

    it('lands on page 1 when an element with fewer controls is selected after none', async () => {
      const many = Array.from({ length: 12 }, (_, i) => ({ id: `m${i + 1}`, name: `Control ${i + 1}`, description: '', controlClasses: [] }))
      wrapper = mount(SettingsControlsTab, {
        props: { selectedItem: { id: 'A' }, selectedControlIds: [], controls: many as any },
        global: { components: vuetifyStubs },
        attachTo: document.body,
      })
      await flushPromises()
      const w = wrapper
      await w.find('.table-pager [aria-label="Next page"]').trigger('click')
      await w.find('.table-pager [aria-label="Next page"]').trigger('click')
      expect(w.find('.stub-table').attributes('data-page')).toBe('3')
      await w.setProps({ selectedItem: null })
      await flushPromises()
      await w.setProps({ selectedItem: { id: 'B' }, controls: many.slice(0, 3) as any })
      await flushPromises()
      expect(w.find('.stub-table').attributes('data-page')).toBe('1')
      expect(w.find('.table-pager-range').text()).toBe('1–3 of 3')
    })

    it('has its add button in a toolbar above the table, as the Data tab\'s: outlined, secondary, labelled', async () => {
      const w = await mountTab()
      const add = w.find('.st-toolbar .controls-add')
      expect(add.attributes()).toMatchObject({
        'prepend-icon': 'mdi-shield-plus-outline',
        variant: 'outlined',
        color: 'secondary',
      })
      expect(add.text()).toBe('Add control')
      expect(w.find('.stub-table .controls-add').exists()).toBe(false)
      await add.trigger('click')
      expect(w.findComponent({ name: 'ContentChooserDialog' }).exists()).toBe(true)
    })

    it('hands on the controls added in the dialog, and takes one out as an untick does', async () => {
      const w = await mountTab()
      await w.find('.st-toolbar .controls-add').trigger('click')
      const chooser = w.findComponent({ name: 'ContentChooserDialog' })
      chooser.vm.$emit('add', [CONTROLS[2]])
      expect(w.emitted('update:addControls')).toEqual([[[CONTROLS[2]]]])
      chooser.vm.$emit('remove-request', 'c1')
      expect(w.emitted('update:selectedControlIds')).toEqual([[[]]])
      chooser.vm.$emit('close')
      await flushPromises()
      expect(w.findComponent({ name: 'ContentChooserDialog' }).exists()).toBe(false)
    })
  })
})
