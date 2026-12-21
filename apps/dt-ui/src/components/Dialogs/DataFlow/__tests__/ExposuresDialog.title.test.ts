// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

/** The expanded findings view names the element it is about: a component, a data item, and a data flow too. */

vi.mock('@/components/DataFlow/ExposuresPanel.vue', () => ({
  default: defineComponent({ name: 'ExposuresPanel', render: () => null }),
}))

import ExposuresDialog from '../ExposuresDialog.vue'

const DialogStub = defineComponent({
  name: 'VDialog',
  setup: (_, { slots }) => () => h('div', { class: 'stub-dialog' }, slots.default?.()),
})
const Plain = (name: string, tag = 'div') => defineComponent({ name, setup: (_, { slots }) => () => h(tag, slots.default?.()) })

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const titleOn = (selectedItem: unknown, about = false) => {
  wrapper = mount(ExposuresDialog, {
    props: { show: true, selectedItem: selectedItem as any, exposures: [], about },
    global: {
      components: {
        VDialog: DialogStub, VCard: Plain('VCard'), VCardTitle: Plain('VCardTitle'), VCardText: Plain('VCardText'),
        VSheet: Plain('VSheet'), VIcon: Plain('VIcon', 'i'), VBtn: Plain('VBtn', 'button'),
      },
    },
  })
  return wrapper.find('.text-body-large').text()
}

describe('the expanded findings view\'s title', () => {
  it('names a component', () => {
    expect(titleOn({ id: 'S1', type: 'STORE', position: { x: 0, y: 0 }, data: { label: 'Ledger' } })).toBe('Exposures of Ledger')
  })

  it('names a data flow', () => {
    expect(titleOn({ id: 'F1', source: 'P1', target: 'S1', label: 'Read accounts', data: { dataItems: [] } })).toBe('Exposures of Read accounts')
  })

  it('names a data item, in the view of the findings about it', () => {
    expect(titleOn({ id: 'D1', data: { label: 'Customers' } }, true)).toBe('Exposures about Customers, on its holders')
  })

  it('says "this element" when there is no name', () => {
    expect(titleOn({ id: 'F2', source: 'P1', target: 'S1', label: '' })).toBe('Exposures of this element')
  })
})
