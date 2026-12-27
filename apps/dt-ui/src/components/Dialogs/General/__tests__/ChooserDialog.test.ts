// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import ChooserDialog from '../ChooserDialog.vue'
import { handles, stubs } from './chooserHarness'
import type { ChooserRow } from '@/utils/chooser'

/** The list and the keyboard every chooser dialog has. */

const ROWS: ChooserRow[] = [
  { id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta', disabled: true }, { id: 'c', name: 'Gamma', line: 'Third', badge: 'Added' }, { id: 'd', name: 'Delta' },
]

let wrapper: VueWrapper
let state: { rows: ChooserRow[], search: string, selected: string | null, [key: string]: unknown }
const { rows, row, ids, selected, input, badge, button } = handles(() => wrapper)
const show = async (extra: Record<string, unknown> = {}) => {
  state = reactive({ rows: ROWS, search: '', selected: null, ...extra })
  const Host = defineComponent({
    emits: ['close', 'confirm', 'clear', 'retry'],
    setup: (_, { emit }) => () => h(ChooserDialog, {
      icon: 'i', title: 'Choose', searchLabel: 'Search them', count: `${state.rows.length} things`, filtered: false,
      ...state,
      'onUpdate:search': (value: string) => { state.search = value },
      'onUpdate:selected': (value: string | null) => { state.selected = value },
      onClose: () => emit('close'), onConfirm: () => emit('confirm'), onClear: () => emit('clear'), onRetry: () => emit('retry'),
    }),
  })
  wrapper = mount(Host, { global: { components: stubs }, attachTo: document.body })
  await flushPromises()
}
const confirmed = () => wrapper.emitted('confirm')?.length ?? 0
afterEach(() => wrapper.unmount())

describe('the list', () => {
  it('shows each row with its line and mark, and selects the first that can be', async () => {
    await show({ rows: ROWS.slice(1) })
    expect(ids()).toEqual(['b', 'c', 'd'])
    expect(row('c').text()).toContain('Third')
    expect(badge('c')).toBe('Added')
    expect(selected()).toBe('c')
  })

  it('selects nothing by itself when asked not to', async () => {
    await show({ pickFirst: false })
    expect(selected()).toBeUndefined()
  })

  it('keeps the row it was opened on until its rows are read, then falls back when it is not among them', async () => {
    await show({ rows: [], selected: 'd', loading: true })
    expect(state.selected).toBe('d')
    state.rows = ROWS
    await flushPromises()
    expect(selected()).toBe('d')
    state.rows = ROWS.slice(0, 2)
    await flushPromises()
    expect(selected()).toBe('a')
  })

  it('writes a heading over the first row of a group, and selects none of a group by itself', async () => {
    await show({ rows: [{ id: 'x', name: 'X', group: 'Similar' }, { id: 'y', name: 'Y', group: 'Similar' }] })
    expect(wrapper.findAll('.chooser-group').map(item => item.text())).toEqual(['Similar'])
    expect(selected()).toBeUndefined()
  })

  it('says when nothing matches, and offers to try again when it could not be read', async () => {
    await show({ rows: [] })
    expect(wrapper.find('.chooser-list').text()).toBe('Nothing matches. Change the search or the filters.')
    state.error = 'Could not read them.'
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toContain('Could not read them.')
    await button('Try again').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })
})

describe('the keyboard', () => {
  it('starts in the search, and the arrows move the selection from there, past what cannot be chosen', async () => {
    await show()
    expect(document.activeElement).toBe(input().element)
    await input().trigger('keydown', { key: 'ArrowDown' })
    expect(selected()).toBe('c')
    await input().trigger('keydown', { key: 'ArrowUp' })
    await input().trigger('keydown', { key: 'ArrowUp' })
    expect(selected()).toBe('a')
    expect(document.activeElement).toBe(input().element)
  })

  it('takes focus along when the arrows are used on a row', async () => {
    await show()
    ;(row('a').element as HTMLElement).focus()
    await row('a').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(document.activeElement).toBe(row('c').element)
  })

  it('chooses with Enter in the search, a double click or the button, and is back in the search after', async () => {
    await show()
    await input().trigger('keydown', { key: 'Enter' })
    await rows()[0].trigger('dblclick')
    await button('Select').trigger('click')
    await flushPromises()
    expect(confirmed()).toBe(3)
    expect(document.activeElement).toBe(input().element)
  })

  it('chooses nothing while the button is off', async () => {
    await show({ mainDisabled: true })
    await input().trigger('keydown', { key: 'Enter' })
    await rows()[0].trigger('dblclick')
    expect(confirmed()).toBe(0)
  })
})

it('offers to clear only what is filtered', async () => {
  await show()
  expect(button('Clear filters')).toBeUndefined()
  state.filtered = true
  await flushPromises()
  await button('Clear filters').trigger('click')
  expect(wrapper.emitted('clear')).toHaveLength(1)
})

it('gives focus back to what opened it', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  await show()
  expect(document.activeElement).not.toBe(opener)
  wrapper.unmount()
  expect(document.activeElement).toBe(opener)
  opener.remove()
  await show()
})
