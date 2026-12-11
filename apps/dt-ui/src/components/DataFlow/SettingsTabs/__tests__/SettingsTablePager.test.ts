// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { VSelectStub, vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The settings tabs' pager: the page size, the range shown, Previous and Next, over a list of a given length.
 */

import SettingsTablePager from '../SettingsTablePager.vue'

let wrapper: VueWrapper | null = null
const mountPager = (props: { page: number, itemsPerPage: number, length: number }) => {
  wrapper = mount(SettingsTablePager, {
    props,
    global: { components: { ...vuetifyStubs, VSelect: VSelectStub } },
  })
  return wrapper
}
const range = (w: VueWrapper) => w.find('.table-pager-range').text()
const previous = (w: VueWrapper) => w.find('[aria-label="Previous page"]')
const next = (w: VueWrapper) => w.find('[aria-label="Next page"]')

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('the settings tabs\' pager', () => {
  it('shows the range of the page, 0 of 0 for none, and the whole list under All', async () => {
    const w = mountPager({ page: 1, itemsPerPage: 5, length: 12 })
    expect(range(w)).toBe('1–5 of 12')
    await w.setProps({ page: 2 })
    expect(range(w)).toBe('6–10 of 12')
    await w.setProps({ page: 3 })
    expect(range(w)).toBe('11–12 of 12')
    await w.setProps({ page: 1, itemsPerPage: -1 })
    expect(range(w)).toBe('1–12 of 12')
    await w.setProps({ itemsPerPage: 5, length: 0 })
    expect(range(w)).toBe('0 of 0')
  })

  it('offers 5, 10, 25, 50 and All as page sizes, under the name Items per page', () => {
    const w = mountPager({ page: 1, itemsPerPage: 5, length: 12 })
    const select = w.findComponent(VSelectStub)
    expect((select.props('items') as { title: string, value: number }[]).map(i => [i.title, i.value])).toEqual([
      ['5', 5], ['10', 10], ['25', 25], ['50', 50], ['All', -1],
    ])
    expect(w.find('select').attributes('aria-label')).toBe('Items per page')
  })

  it('turns the page with Previous and Next, each disabled at its end', async () => {
    const w = mountPager({ page: 1, itemsPerPage: 5, length: 12 })
    expect(previous(w).attributes('disabled')).toBeDefined()
    expect(next(w).attributes('disabled')).toBeUndefined()
    await next(w).trigger('click')
    expect(w.emitted('update:page')).toEqual([[2]])
    await w.setProps({ page: 3 })
    expect(next(w).attributes('disabled')).toBeDefined()
    await previous(w).trigger('click')
    expect(w.emitted('update:page')).toEqual([[2], [2]])
  })

  it('goes back to page 1 when the page size changes', async () => {
    const w = mountPager({ page: 2, itemsPerPage: 5, length: 12 })
    w.findComponent(VSelectStub).vm.$emit('update:modelValue', 10)
    await flushPromises()
    expect(w.emitted('update:itemsPerPage')).toEqual([[10]])
    expect(w.emitted('update:page')).toEqual([[1]])
  })

  // A tab keeps its page while its table and pager are gone (no element selected), and mounts them again with it.
  it('pulls the page back to the last one when it mounts past it', async () => {
    const w = mountPager({ page: 3, itemsPerPage: 5, length: 3 })
    await flushPromises()
    expect(w.emitted('update:page')).toEqual([[1]])
  })

  it('pulls the page back to the last one when the list gets shorter', async () => {
    const w = mountPager({ page: 3, itemsPerPage: 5, length: 12 })
    await w.setProps({ length: 6 })
    await flushPromises()
    expect(w.emitted('update:page')).toEqual([[2]])
  })
})
