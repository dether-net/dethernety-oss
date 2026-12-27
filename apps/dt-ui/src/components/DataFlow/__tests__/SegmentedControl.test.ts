// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'

/** One labelled group of buttons, one of them on: the Data tab's and the expanded view's filters. */

import SegmentedControl from '../SegmentedControl.vue'

const OPTIONS = [
  { value: 'all', title: 'All · 3', class: 'opt-all' },
  { value: 'nr', title: 'Not recorded · 1' },
]

const mountControl = (modelValue = 'all') => mount(SegmentedControl, {
  props: { modelValue, options: OPTIONS, label: 'Filter the items' },
  attrs: { class: 'my-filters' },
})

describe('the segmented control', () => {
  it('is one labelled group, with the classes it is given', () => {
    const w = mountControl()
    expect(w.attributes('role')).toBe('group')
    expect(w.attributes('aria-label')).toBe('Filter the items')
    expect(w.classes()).toEqual(expect.arrayContaining(['seg', 'my-filters']))
  })

  it('says which button is on, by aria-pressed and by its look', () => {
    const w = mountControl('nr')
    const buttons = w.findAll('button')
    expect(buttons.map(b => [b.text(), b.attributes('aria-pressed'), b.attributes('type')])).toEqual([
      ['All · 3', 'false', 'button'],
      ['Not recorded · 1', 'true', 'button'],
    ])
    expect(buttons[1].classes()).toContain('seg-on')
    expect(buttons[0].classes()).not.toContain('seg-on')
    expect(buttons[0].classes()).toContain('opt-all')
  })

  it('can show an icon with a title, and be off', () => {
    const w = mount(SegmentedControl, {
      props: { modelValue: 'a', label: 'Kind', disabled: true, options: [{ value: 'a', title: 'A', icon: 'mdi-shape-outline' }, { value: 'b', title: 'B' }] },
      global: { stubs: { 'v-icon': { template: '<i />' } } },
    })
    expect(w.findAll('button').map(b => [b.find('i').exists(), b.attributes('disabled')])).toEqual([[true, ''], [false, '']])
  })

  it('asks for the value of the button pressed', async () => {
    const w = mountControl()
    await w.findAll('button')[1].trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['nr']])
  })
})
