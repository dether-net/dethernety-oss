// @vitest-environment happy-dom
/**
 * The parts a list page is built from: what they emit, their keyboard and their accessible names. Vuetify's own
 * fields are mounted, so what reaches the input is what a person gets.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { h, nextTick } from 'vue'
import { createVuetify } from 'vuetify'
import { VAutocomplete } from 'vuetify/components/VAutocomplete'
import { VCard } from 'vuetify/components/VCard'
import { VIcon } from 'vuetify/components/VIcon'
import { VSelect } from 'vuetify/components/VSelect'
import FilterMultiSelect from '../FilterMultiSelect.vue'
import FilterSearch from '../FilterSearch.vue'
import NotesRow from '../NotesRow.vue'
import PageShell from '../PageShell.vue'
import StateBlock from '../StateBlock.vue'
import ToggleChip from '../ToggleChip.vue'

const global = { plugins: [createVuetify({ components: { VAutocomplete, VCard, VIcon, VSelect } })] }

enableAutoUnmount(afterEach)

describe('FilterSearch', () => {
  const mountIn = (modelValue: string) => {
    const outer = vi.fn()
    const w = mount({
      components: { FilterSearch },
      data: () => ({ modelValue }),
      methods: { outer },
      template: '<div @keydown="outer"><FilterSearch label="Search name" :model-value="modelValue" /></div>',
    })
    return { outer, input: w.find('input'), search: w.findComponent(FilterSearch) }
  }

  it('is named by its label, which is also its placeholder', () => {
    const { input } = mountIn('')
    expect(input.attributes('type')).toBe('search')
    expect(input.attributes('aria-label')).toBe('Search name')
    expect(input.attributes('placeholder')).toBe('Search name')
  })

  it('asks for the text as typed', async () => {
    const { input, search } = mountIn('')
    await input.setValue('pay ')
    expect(search.emitted('update:modelValue')).toEqual([['pay ']])
  })

  it('clears on Esc and keeps that Esc from what is around it', async () => {
    const { input, outer, search } = mountIn('pay')
    await input.trigger('keydown', { key: 'Escape' })
    expect(search.emitted('update:modelValue')).toEqual([['']])
    expect(outer).not.toHaveBeenCalled()
  })

  it('leaves Esc in an empty field, and every other key, to what is around it', async () => {
    const empty = mountIn('')
    await empty.input.trigger('keydown', { key: 'Escape' })
    expect(empty.search.emitted('update:modelValue')).toBeUndefined()
    expect(empty.outer).toHaveBeenCalledTimes(1)

    const filled = mountIn('pay')
    await filled.input.trigger('keydown', { key: 'Enter' })
    expect(filled.search.emitted('update:modelValue')).toBeUndefined()
    expect(filled.outer).toHaveBeenCalledTimes(1)
  })
})

describe.each([
  { field: 'select', searchable: false, component: VSelect },
  { field: 'searchable select', searchable: true, component: VAutocomplete },
])('FilterMultiSelect, the $field', ({ searchable, component }) => {
  const items = [{ value: 'a', title: 'Alpha' }, { value: 'b', title: 'Beta' }, { value: 'c', title: 'Gamma' }]
  const mountSelect = (modelValue: string[]) =>
    mount(FilterMultiSelect, { props: { modelValue, items, label: 'Model', searchable }, attrs: { class: 'mine' }, global })

  it('names its input, keeps the class it is given, and reads "All" while nothing is chosen', () => {
    const w = mountSelect([])
    expect(w.classes()).toContain('mine')
    expect(w.find('input').attributes('aria-label')).toBe('Model')
    expect(w.find('input').attributes('placeholder')).toBe('All')
  })

  it('shows the first value and how many more', () => {
    expect(mountSelect(['b']).find('.v-field__input').text()).toBe('Beta')
    const three = mountSelect(['b', 'a', 'c']).find('.v-field__input').text()
    expect(three).toContain('Beta')
    expect(three).toContain('+2')
    expect(three).not.toContain('Alpha')
  })

  it('emits the values chosen', async () => {
    const w = mountSelect(['a'])
    w.findComponent(component as typeof VSelect).vm.$emit('update:modelValue', ['a', 'c'])
    await nextTick()
    expect(w.emitted('update:modelValue')).toEqual([[['a', 'c']]])
  })
})

describe('ToggleChip', () => {
  it('is a button that says whether it is pressed, and passes on its click', async () => {
    const onClick = vi.fn()
    const w = mount(ToggleChip, { props: { pressed: false }, attrs: { onClick }, slots: { default: 'Overdue' } })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('type')).toBe('button')
    expect(w.text()).toBe('Overdue')
    expect(w.attributes('aria-pressed')).toBe('false')
    await w.trigger('click')
    expect(onClick).toHaveBeenCalledTimes(1)
    await w.setProps({ pressed: true })
    expect(w.attributes('aria-pressed')).toBe('true')
  })

  it('does nothing while disabled', async () => {
    const onClick = vi.fn()
    const w = mount(ToggleChip, { props: { pressed: false }, attrs: { disabled: true, onClick } })
    ;(w.element as HTMLButtonElement).click()
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('StateBlock', () => {
  it('shows its line, the hint only when given one, and the action in its slot', () => {
    const plain = mount(StateBlock, { props: { icon: 'mdi-lock-outline', title: 'No access' }, global })
    expect(plain.text()).toBe('No access')
    const full = mount(StateBlock, {
      props: { icon: 'mdi-flag-outline', title: 'Nothing yet', hint: 'Add one' },
      slots: { default: () => h('button', 'New') },
      global,
    })
    expect(full.text()).toContain('Add one')
    expect(full.find('button').text()).toBe('New')
  })

  it('takes the error colour only for a failure', () => {
    const icon = (failed: boolean) => mount(StateBlock, { props: { icon: 'mdi-x', title: 'T', failed }, global }).find('.v-icon')
    expect(icon(true).classes()).toContain('text-error')
    expect(icon(false).classes()).not.toContain('text-error')
  })
})

describe('PageShell and NotesRow', () => {
  it('hold what they are given in a single box, with the class they are given', () => {
    for (const part of [PageShell, NotesRow]) {
      const w = mount(part, { attrs: { class: 'mine' }, slots: { default: () => h('p', 'content') }, global })
      expect(w.classes()).toContain('mine')
      expect(w.find('p').text()).toBe('content')
    }
  })
})
