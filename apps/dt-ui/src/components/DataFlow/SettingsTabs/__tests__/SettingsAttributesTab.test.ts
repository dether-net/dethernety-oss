// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import { connectionClass } from '../../__tests__/connectionBlock'
import SettingsAttributesTab from '../SettingsAttributesTab.vue'

/** The settings window's Attributes tab: a row for each category, its answers in the form's words, and what is open. */

const vuetify = createVuetify({ components })
let wrapper: VueWrapper | null = null
beforeEach(() => {
  vi.stubGlobal('visualViewport', { width: 1024, height: 768, offsetLeft: 0, offsetTop: 0, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  vi.useRealTimers()
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

const category = (label: string, keys: string[]) => ({ type: 'Category', label, elements: keys.map(key => ({ type: 'Control', scope: `#/properties/${key}` })) })
const show = (answers: object, props: object = {}) => {
  const { template } = connectionClass()
  wrapper = mount(SettingsAttributesTab, {
    props: {
      itemClass: connectionClass(),
      answers,
      schema: template.schema,
      uischema: template.uischema,
      loading: false,
      templateWarning: false,
      ...props,
    } as any,
    global: { plugins: [vuetify] },
    attachTo: document.body,
  })
  return wrapper
}
const rows = (w: VueWrapper) => w.findAll('.attributes-row').map(row => row.findAll('td').map(cell => cell.text()))
const tips = () => [...document.querySelectorAll('.attributes-tooltip')]
  .filter(tip => (tip as HTMLElement).style.display !== 'none').map(tip => tip.textContent)

describe('the rows', () => {
  it('give a category\'s answers by their titles, and how many of the questions it asks are open', () => {
    const w = show({ encryption_in_transit: 'required', min_version: 'tls1_3', path_logged: false })
    expect(rows(w)).toEqual([
      ['Connection encryption', 'Encryption in transit: Required · Minimum version: TLS 1.3', '2'],
      ['Logging', 'Path logged: No', '–'],
    ])
    expect(w.find('.attributes-count').text()).toBe('API call · 3 of 5 answered')
  })

  it('give way to the host\'s notice', () => {
    const w = show({}, { notice: 'Save the data item first.' })
    expect(w.text()).toBe('Save the data item first.')
  })

  it('say so when nothing is answered, and follow a new answer', async () => {
    const w = show({})
    expect(rows(w)).toEqual([['Connection encryption', 'None yet', '1'], ['Logging', 'None yet', '1']])
    await w.setProps({ answers: { path_logged: true } } as any)
    expect(rows(w)[1]).toEqual(['Logging', 'Path logged: Yes', '–'])
  })

  it('give a list by its values, and never what a password field holds', () => {
    const w = show({ ports: [80, 443], key: 'abc123', routes: [{ a: 1 }] }, {
      schema: { type: 'object', properties: { ports: { type: 'array' }, key: { type: 'string', format: 'password' }, routes: { type: 'array' } } },
      uischema: { type: 'Categorization', elements: [category('Network', ['ports', 'key', 'routes'])] },
    })
    expect(rows(w)[0][1]).toBe('Ports: 80, 443 · Key: Answered · Routes: 1 entry')
  })

  it('open the attributes at their category, once a click, by the row or by the name', async () => {
    const w = show({})
    await w.findAll('.attributes-row')[1].trigger('click')
    await w.findAll('.attributes-link')[0].trigger('click')
    await w.find('[aria-label="Open expanded view"]').trigger('click')
    expect(w.emitted('open')).toEqual([[1], [0], [undefined]])
  })
})

describe('a row\'s tooltip', () => {
  const rest = async (w: VueWrapper, index: number) => {
    await w.findAll('.attributes-row')[index].trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(500)
    await flushPromises()
  }

  it('lists every question asked with its answer, one row\'s at a time, and goes when the row is opened', async () => {
    vi.useFakeTimers()
    const w = show({ encryption_in_transit: 'required' })
    await rest(w, 0)
    expect(tips()).toHaveLength(1)
    expect(tips()[0]).toContain('Encryption in transitRequired')
    expect(tips()[0]).toContain('Minimum versionNot answered')
    await rest(w, 1)
    expect(w.findAllComponents({ name: 'VTooltip' }).filter(tip => tip.props('modelValue'))).toHaveLength(1)
    await w.findAll('.attributes-row')[1].trigger('click')
    expect(w.findAllComponents({ name: 'VTooltip' }).filter(tip => tip.props('modelValue'))).toHaveLength(0)
  })

  it('cuts a long category, and says how many more there are', async () => {
    vi.useFakeTimers()
    const keys = Array.from({ length: 17 }, (_, n) => `question_${n + 1}`)
    const w = show({}, {
      schema: { type: 'object', properties: Object.fromEntries(keys.map(key => [key, { type: 'boolean' }])) },
      uischema: { type: 'Categorization', elements: [category('Many', keys)] },
    })
    await rest(w, 0)
    expect(document.querySelectorAll('.attributes-tooltip dt')).toHaveLength(12)
    expect(tips()[0]).toContain('and 5 more')
  })
})

describe('in place of the rows', () => {
  it('says that the element has no class, or that its questions could not be shown', () => {
    expect(show({}, { itemClass: null }).text()).toContain('No class yet.')
    wrapper?.unmount()
    expect(show({}, { schema: null, uischema: null, templateWarning: true }).text()).toBe('The questions of this class could not be shown.')
  })

  it('shows neither while the class or the answers are read', () => {
    const w = show({}, { itemClass: null, loading: true })
    expect(w.text()).toBe('')
    expect(w.find('.v-skeleton-loader').exists()).toBe(true)
  })
})
