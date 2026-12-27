// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

/**
 * The attribute guide beside a category's questions: one entry for each question of the category, under the field's
 * title from the class template's schema when it has one, so a field whose key carries a prefix reads as its title;
 * otherwise under its key, in words.
 */

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({ modelId: 'm1' }) }))
vi.mock('@/components/Issues/AddIssueButton.vue', () => ({ default: { name: 'AddIssueButton', props: ['subject'], render: () => null } }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'

const AttributesForm = defineComponent({
  name: 'AttributesForm',
  props: ['uischema', 'schema'],
  emits: ['attributes:changed'],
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

const category = (label: string, keys: string[]) => ({
  type: 'Category',
  label,
  elements: keys.map(key => ({ type: 'Control', scope: `#/properties/${key}` })),
})
const form = (...categories: ReturnType<typeof category>[]) => ({ type: 'Categorization', elements: categories }) as never

const mountDialog = async (keys: string[], props: Record<string, unknown> = {}) => {
  const wrapper = mount(AttributesDialog, {
    props: {
      show: true,
      itemId: 'e1',
      itemName: 'Ledger',
      itemClass: { id: 'c1', name: 'Class', guide: keys.map(entry) } as never,
      attributesSchema: SCHEMA,
      attributesUiSchema: form(category('Transport', keys)),
      ...props,
    },
    global: { components: { AttributesForm } },
  })
  await flushPromises()
  return wrapper
}

const titles = async (keys: string[], schema: object | null = SCHEMA) => {
  const wrapper = await mountDialog(keys, { attributesSchema: schema })
  return wrapper.findAll('.ad-guide-title > span').map(span => ({ text: span.text(), html: span.html() }))
}

it('leaves out a class\'s entry for a question on its holdings: it is no attribute of the element', async () => {
  const wrapper = await mountDialog(['tls_min_version'], {
    itemClass: { id: 'c1', name: 'Class', guide: [entry('tls_min_version'), entry('holding.example.cover')] },
  })
  expect(wrapper.findAll('.ad-guide-entry')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('holding')
})

it('shows the entries of the category that is open, and of another one once it is chosen', async () => {
  const wrapper = await mountDialog(['dtx_example_key_exchange', 'tls_min_version'], {
    attributesUiSchema: form(category('Keys', ['dtx_example_key_exchange']), category('Versions', ['tls_min_version'])),
  })
  const shown = () => wrapper.findAll('.ad-guide-entry').map(e => e.attributes('data-guide-key'))
  expect(shown()).toEqual(['dtx_example_key_exchange'])
  await wrapper.findAll('button.md-row')[1].trigger('click')
  expect(shown()).toEqual(['tls_min_version'])
})

describe('the entry of the question in use', () => {
  const KEYS = ['dtx_example_key_exchange', 'tls_min_version']
  // As the form draws them: the question's id is on its label, and its buttons have none.
  const Questions = defineComponent({
    name: 'AttributesForm',
    setup: () => () => h('div', { class: 'questions' }, KEYS.map(key =>
      h('div', { class: key }, [h('span', { id: `#/properties/${key}-label` }), h('button', 'Yes')]))),
  })
  const mountQuestions = async () => {
    const wrapper = mount(AttributesDialog, {
      props: {
        show: true,
        itemId: 'e1',
        itemName: 'Ledger',
        itemClass: { id: 'c1', name: 'Class', guide: KEYS.map(entry) } as never,
        attributesSchema: SCHEMA,
        attributesUiSchema: form(category('Transport', KEYS)),
      },
      global: { components: { AttributesForm: Questions } },
    })
    await flushPromises()
    return wrapper
  }
  const marked = (wrapper: Awaited<ReturnType<typeof mountQuestions>>) =>
    wrapper.findAll('.ad-guide-entry--current').map(e => e.attributes('data-guide-key'))

  it('is marked when a control of the question takes focus', async () => {
    const wrapper = await mountQuestions()
    await wrapper.find('.tls_min_version button').trigger('focusin')
    expect(marked(wrapper)).toEqual(['tls_min_version'])
  })

  it('is marked by a click that gives no focus, as on a button in Safari', async () => {
    const wrapper = await mountQuestions()
    await wrapper.find('.tls_min_version button').trigger('click')
    expect(marked(wrapper)).toEqual(['tls_min_version'])
  })

  it('stays as it is after a click between the questions', async () => {
    const wrapper = await mountQuestions()
    await wrapper.find('.questions').trigger('click')
    expect(marked(wrapper)).toEqual([])
    await wrapper.find('.tls_min_version button').trigger('click')
    await wrapper.find('.questions').trigger('click')
    expect(marked(wrapper)).toEqual(['tls_min_version'])
  })
})

describe('a question that shows only for some answers to another one', () => {
  const versions = category('Versions', ['tls_min_version'])
  const ruled = {
    ...versions,
    elements: [{
      ...versions.elements[0],
      rule: { effect: 'SHOW', condition: { scope: '#/properties/dtx_example_key_exchange', schema: { const: 'pinned' } } },
    }],
  }
  const uischema = form(category('Keys', ['dtx_example_key_exchange']), ruled)
  const rows = (wrapper: Awaited<ReturnType<typeof mountDialog>>) => wrapper.findAll('button.md-row').map(row => row.text())

  it('is not counted while it is hidden, and its category is left out when nothing in it shows', async () => {
    const wrapper = await mountDialog(['dtx_example_key_exchange', 'tls_min_version'], {
      attributesUiSchema: uischema,
      attributesData: { dtx_example_key_exchange: 'none' },
    })
    expect(wrapper.text()).toContain('1 of 1 answered')
    expect(rows(wrapper)).toEqual([expect.stringContaining('All 1 answered')])
  })

  it('is counted once an answer shows it, with the form left as it is', async () => {
    const wrapper = await mountDialog(['dtx_example_key_exchange', 'tls_min_version'], { attributesUiSchema: uischema })
    const formShown = () => wrapper.findComponent({ name: 'AttributesForm' })
    const before = formShown().props('uischema')
    formShown().vm.$emit('attributes:changed', { dtx_example_key_exchange: 'pinned' })
    await flushPromises()
    expect(wrapper.text()).toContain('1 of 2 answered')
    expect(rows(wrapper)).toHaveLength(2)
    expect(formShown().props('uischema')).toBe(before)
  })
})

it('explains a question the class has no guide for by the question\'s own description', async () => {
  const wrapper = await mountDialog(['tls_min_version'], {
    itemClass: { id: 'c1', name: 'Class', guide: [] },
    attributesSchema: { type: 'object', properties: { tls_min_version: { type: 'string', description: 'The lowest version accepted.' } } },
  })
  expect(wrapper.find('.ad-guide-entry').text()).toContain('The lowest version accepted.')
})

describe('Add issue on a guide entry', () => {
  /** The subject each shown entry's Add issue button is given. */
  const subjects = async (props: Record<string, unknown>) =>
    (await mountDialog(['dtx_example_key_exchange', 'tls_min_version'], props))
      .findAllComponents({ name: 'AddIssueButton' }).map(b => b.props('subject'))

  it('is about the entry, by the title it is shown under, on the element', async () => {
    const on = { finding: null, element: { id: 'e1', name: 'Ledger' }, modelId: 'm1', description: 'd' }
    expect(await subjects({})).toEqual([{ ...on, topic: 'Key exchange' }, { ...on, topic: 'Tls min version' }])
  })

  it('has no name to give for an element without one', async () => {
    expect((await subjects({ itemName: null }))[0].element).toEqual({ id: 'e1', name: '' })
  })
})

describe('the guide entry header', () => {
  it('shows the field\'s title as written when the schema has one', async () => {
    expect((await titles(['dtx_example_key_exchange'])).map(t => t.text)).toEqual(['Key exchange'])
  })

  it('shows the key in words when the field has no title', async () => {
    expect((await titles(['tls_min_version'])).map(t => t.text)).toEqual(['Tls min version'])
  })

  it('falls back to the key for a title that is not text, or is blank', async () => {
    expect((await titles(['not_text', 'blank'])).map(t => t.text)).toEqual(['Not text', 'Blank'])
  })

  it('falls back to the key without a schema, and for a key the schema does not own', async () => {
    expect((await titles(['dtx_example_key_exchange'], null))[0].text).toBe('Dtx example key exchange')
    expect((await titles(['constructor']))[0].text).toBe('Constructor')
  })

  it('prints a title as text, never as markup', async () => {
    const [title] = await titles(['markup'])
    expect(title.text).toBe('<b>Bold</b> & more')
    expect(title.html).not.toContain('<b>')
  })
})

describe('the categories', () => {
  const two = form(category('Keys', ['dtx_example_key_exchange', 'markup']), category('Versions', ['tls_min_version']))
  const rows = (w: Awaited<ReturnType<typeof mountDialog>>) => w.findAll('button.md-row').map(r => r.text().replace(/\s+/g, ' '))

  it('say how many of their questions are answered, and how many are open', async () => {
    const w = await mountDialog([], { attributesUiSchema: two, attributesData: { markup: 'x', tls_min_version: '1.3' } })
    expect(rows(w)[0]).toContain('1 of 2 answered')
    expect(w.findAll('button.md-row')[0].find('.md-open').text()).toBe('1')
    expect(rows(w)[1]).toContain('All 1 answered')
    expect(w.findAll('button.md-row')[1].find('.md-open').exists()).toBe(false)
  })

  it('count No as an answer, and an empty text or list as none', async () => {
    const w = await mountDialog([], { attributesUiSchema: two, attributesData: { dtx_example_key_exchange: false, markup: '', tls_min_version: [] } })
    expect(rows(w)[0]).toContain('1 of 2 answered')
    expect(rows(w)[1]).toContain('0 of 1 answered')
  })

  it('are all shown as one when the template has none', async () => {
    const w = await mountDialog([], {
      attributesUiSchema: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/markup' }] },
    })
    expect(rows(w)).toHaveLength(1)
    expect(rows(w)[0]).toContain('Attributes')
  })
})
