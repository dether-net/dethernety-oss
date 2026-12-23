// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

/**
 * The attribute guide's entry header: the field's title from the class template's schema when it has one, so a field
 * whose key carries a prefix reads as its title; otherwise the key, as before.
 */

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({ modelId: 'm1' }) }))
vi.mock('@/components/Issues/AddIssueButton.vue', () => ({ default: { name: 'AddIssueButton', props: ['subject'], render: () => null } }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'

// Stands in for the form, which fills the guide panel with the keys of the category it opens.
const AttributesForm = defineComponent({
  name: 'AttributesForm',
  emits: ['form:panel-opened', 'form:info-clicked', 'form:panel-closed', 'attributes:changed'],
  setup: () => () => h('div'),
})

const entry = (option_name: string) => ({
  option_name,
  option_description: 'd',
  how_to_obtain: [],
  value_type: 'string',
  typical_values: [],
  security_impact: 's',
})

const SCHEMA = {
  type: 'object',
  properties: {
    dtx_example_key_exchange: { type: 'string', title: 'Key exchange' },
    tls_min_version: { type: 'string' },
    not_text: { type: 'string', title: 42 },
    blank: { type: 'string', title: '   ' },
    markup: { type: 'string', title: '<b>Bold</b> & more' },
  },
}

async function headers(keys: string[], schema: object | null = SCHEMA) {
  const wrapper = mount(AttributesDialog, {
    props: {
      show: true,
      itemId: 'e1',
      itemName: 'Element',
      itemClass: { id: 'c1', name: 'Class', guide: keys.map(entry) } as never,
      attributesSchema: schema,
      attributesUiSchema: { type: 'VerticalLayout', elements: [] } as never,
    },
    global: { components: { AttributesForm } },
  })
  wrapper.findComponent(AttributesForm).vm.$emit('form:panel-opened', { variableKeys: keys })
  await flushPromises()
  return wrapper.findAll('span.ml-2.text-body-large.text-wrap').map((span) => ({
    text: span.text(),
    html: span.html(),
    capitalised: span.classes().includes('text-capitalize'),
  }))
}

it('leaves out a class\'s entry for a question on its holdings: it is no attribute of the element', async () => {
  const wrapper = mount(AttributesDialog, {
    props: {
      show: true, itemId: 'e1', itemName: 'Element', attributesSchema: SCHEMA,
      itemClass: { id: 'c1', name: 'Class', guide: [entry('tls_min_version'), entry('holding.example.cover')] } as never,
      attributesUiSchema: { type: 'VerticalLayout', elements: [] } as never,
    },
    global: { components: { AttributesForm } },
  })
  // The pane shows only the entries of the fields of the category the person opened.
  wrapper.findComponent(AttributesForm).vm.$emit('form:panel-opened', { variableKeys: Object.keys(SCHEMA.properties) })
  await flushPromises()
  expect(wrapper.findAll('span.ml-2.text-body-large.text-wrap')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('holding')
})

describe('Add issue on a guide entry', () => {
  /** The subject each shown entry's Add issue button is given. */
  const subjects = async (props: Record<string, unknown>) => {
    const keys = ['dtx_example_key_exchange', 'tls_min_version']
    const wrapper = mount(AttributesDialog, {
      props: {
        show: true,
        itemId: 'e1',
        itemName: 'Ledger',
        itemClass: { id: 'c1', name: 'Class', guide: keys.map(entry) } as never,
        attributesSchema: SCHEMA,
        attributesUiSchema: { type: 'VerticalLayout', elements: [] } as never,
        ...props,
      },
      global: { components: { AttributesForm } },
    })
    wrapper.findComponent(AttributesForm).vm.$emit('form:panel-opened', { variableKeys: keys })
    await flushPromises()
    return wrapper.findAllComponents({ name: 'AddIssueButton' }).map((b) => b.props('subject'))
  }

  it('is about the entry, by its title where it has one, on the element', async () => {
    const on = { finding: null, element: { id: 'e1', name: 'Ledger' }, modelId: 'm1', description: 'd' }
    expect(await subjects({})).toEqual([{ ...on, topic: 'Key exchange' }, { ...on, topic: 'tls_min_version' }])
  })

  it('has no name to give for an element without one', async () => {
    expect((await subjects({ itemName: null }))[0].element).toEqual({ id: 'e1', name: '' })
  })
})

describe('the guide entry header', () => {
  it('shows the field\'s title as written when the schema has one', async () => {
    expect(await headers(['dtx_example_key_exchange'])).toEqual([
      expect.objectContaining({ text: 'Key exchange', capitalised: false }),
    ])
  })

  it('shows the key as before when the field has no title', async () => {
    expect(await headers(['tls_min_version'])).toEqual([expect.objectContaining({ text: 'tls min version', capitalised: true })])
  })

  it('falls back to the key for a title that is not text, or is blank', async () => {
    const out = await headers(['not_text', 'blank'])
    expect(out.map((h) => h.text)).toEqual(['not text', 'blank'])
    expect(out.every((h) => h.capitalised)).toBe(true)
  })

  it('falls back to the key without a schema, and for a key the schema does not own', async () => {
    expect((await headers(['dtx_example_key_exchange'], null))[0].text).toBe('dtx example key exchange')
    expect((await headers(['constructor']))[0].text).toBe('constructor')
  })

  it('prints a title as text, never as markup', async () => {
    const [header] = await headers(['markup'])
    expect(header.text).toBe('<b>Bold</b> & more')
    expect(header.html).not.toContain('<b>')
  })
})
