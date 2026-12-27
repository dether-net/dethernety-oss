// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'
import ClassesTab from '../ClassesTab.vue'

/** A control's classes: a line each, whose name opens its attributes once the control is saved with it. */

const TLS = { id: 'tls', name: 'Encryption in Transit', description: 'TLS on every flow', category: 'Data Security', module: { name: 'general' } }
const WAF = { id: 'waf', name: 'Firewall Rules', description: null, category: null, module: { name: '' } }

let wrapper: VueWrapper<any>
const show = (classes = [TLS, WAF], savedIds = ['tls', 'waf']) => {
  wrapper = mount(ClassesTab, {
    props: { classes, savedIds },
    global: { components: vuetifyStubs, stubs: { VChip: { template: '<span class="stub-chip"><slot /></span>' } } },
    attachTo: document.body,
  })
}
afterEach(() => wrapper.unmount())

const row = (id: string) => wrapper.find(`.stub-row[data-id="${id}"]`)
const tooltip = (id: string) => row(id).find('[data-key="name"] .stub-tooltip').attributes('data-tooltip')

describe('ClassesTab', () => {
  it('shows a class on one line: name, description, category, and its module in the tooltip of the name', () => {
    show()
    expect(row('tls').text()).toContain('Encryption in Transit')
    expect(row('tls').text()).toContain('TLS on every flow')
    expect(row('tls').text()).toContain('Data Security')
    expect(tooltip('tls')).toBe('Encryption in Transit\nModule: general')
    expect(tooltip('waf')).toBe('Firewall Rules')
  })

  it('opens the attributes from the name, removes from the row, and adds from the toolbar', async () => {
    show()
    await row('tls').find('.name-link').trigger('click')
    await row('waf').find('[aria-label="Remove class Firewall Rules"]').trigger('click')
    await wrapper.find('.classes-add').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['tls']])
    expect(wrapper.emitted('remove')).toEqual([['waf']])
    expect(wrapper.emitted('add')).toHaveLength(1)
  })

  it('has no link on a class the control is not saved with yet, says so, and makes it one once saved', async () => {
    show([TLS, WAF], ['tls'])
    expect(row('waf').find('.name-link').exists()).toBe(false)
    expect(row('waf').find('.stub-chip').text()).toBe('Not saved')
    expect(tooltip('waf')).toContain('Save the control')
    expect(row('tls').find('.name-link').exists()).toBe(true)
    await wrapper.setProps({ savedIds: ['tls', 'waf'] })
    expect(row('waf').find('.name-link').exists()).toBe(true)
    expect(row('waf').find('.stub-chip').exists()).toBe(false)
  })

  it('moves focus to Add class when the focused row goes, and leaves focus that is elsewhere', async () => {
    show()
    ;(row('waf').find('.classes-remove').element as HTMLElement).focus()
    await wrapper.setProps({ classes: [TLS] })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.find('.classes-add').element)

    ;(row('tls').find('.name-link').element as HTMLElement).focus()
    await wrapper.setProps({ classes: [TLS, WAF] })
    await wrapper.setProps({ classes: [TLS] })
    await flushPromises()
    expect(document.activeElement).toBe(row('tls').find('.name-link').element)
  })

  it('takes focus back to a name or to a remove button for its host', () => {
    show()
    wrapper.vm.focusName('waf')
    expect(document.activeElement).toBe(row('waf').find('.name-link').element)
    wrapper.vm.focusRemove('tls')
    expect(document.activeElement).toBe(row('tls').find('.classes-remove').element)
  })
})
