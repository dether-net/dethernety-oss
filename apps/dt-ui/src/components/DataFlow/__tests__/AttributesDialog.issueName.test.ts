// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

/**
 * An issue raised or copied from a guide entry of the attributes dialog is named for the element; an element with no
 * name gives "<entry> Issue", never "Issue on null".
 */

const setClipboard = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () => ({ useRouter: () => ({ currentRoute: { value: { path: '/', query: {} } } }) }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => ({ setIssueDataClipboard: setClipboard }) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/utils/dataFlowUtils', () => ({ getPageDisplayName: () => '' }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'

// Stands in for the form, which fills the guide panel with the keys of the category it opens.
const AttributesForm = defineComponent({
  name: 'AttributesForm',
  emits: ['form:panel-opened', 'form:info-clicked', 'form:panel-closed', 'attributes:changed'],
  setup: () => () => h('div'),
})
// Auto-imported in the app; here named stubs whose events a case emits, and whose props it reads.
const IssueSelector = defineComponent({ name: 'IssueSelector', emits: ['add:issue', 'copy:issue'], render: () => null })
const IssueDialog = defineComponent({ name: 'IssueDialog', inheritAttrs: false, render: () => null })

const ENTRY = { option_name: 'weak_tls', option_description: 'd', how_to_obtain: [], value_type: 'string', typical_values: [], security_impact: 's' }

let wrapper: VueWrapper | null = null
beforeEach(() => {
  setClipboard.mockClear()
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountOn = async (itemName: string | null) => {
  wrapper = mount(AttributesDialog, {
    props: {
      show: true,
      itemId: 'e1',
      itemName,
      itemClass: { id: 'c1', name: 'Class', guide: [ENTRY] } as never,
      attributesSchema: { type: 'object', properties: {} },
      attributesUiSchema: { type: 'VerticalLayout', elements: [] } as never,
    },
    global: { components: { AttributesForm, IssueSelector, IssueDialog } },
  })
  wrapper.findComponent(AttributesForm).vm.$emit('form:panel-opened', { variableKeys: ['weak_tls'] })
  await flushPromises()
  return wrapper
}

const addIssue = async (w: VueWrapper) => {
  w.findComponent(IssueSelector).vm.$emit('add:issue', { issueClass: { id: 'IC' }, id: 'weak_tls', name: 'weak_tls', description: 'd' })
  await flushPromises()
  return w.findComponent(IssueDialog).vm.$attrs['issue-name']
}
const copyIssue = async (w: VueWrapper) => {
  w.findComponent(IssueSelector).vm.$emit('copy:issue', { id: 'weak_tls', name: 'weak_tls', description: 'd' })
  await flushPromises()
  return setClipboard.mock.calls[0][0].name
}

describe('an issue from a guide entry', () => {
  it('is named for the element', async () => {
    const w = await mountOn('Ledger')
    expect(await addIssue(w)).toBe('weak_tls Issue on Ledger')
    expect(await copyIssue(w)).toBe('weak_tls Issue on Ledger')
  })

  it('is named without an element when the element has no name', async () => {
    const w = await mountOn(null)
    expect(await addIssue(w)).toBe('weak_tls Issue')
    expect(await copyIssue(w)).toBe('weak_tls Issue')
  })
})
