// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import { connectionClass } from './connectionBlock'

/**
 * The connection block of a data flow class in the editor's own attributes form, on the real renderers: the answers by
 * their titles, the questions its rules ask, and its warnings where two answers contradict each other.
 */

import AttributesForm from '../AttributesForm.vue'

const vuetify = createVuetify({ components })
let wrapper: VueWrapper | null = null
beforeEach(() => {
  vi.stubGlobal('visualViewport', { width: 1024, height: 768, offsetLeft: 0, offsetTop: 0, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

const form = async (attributesData: object) => {
  const { template } = connectionClass()
  wrapper = mount(AttributesForm, {
    props: { itemId: 'F1', itemClass: connectionClass() as any, attributesData, schema: template.schema, uischema: template.uischema as any },
    global: { plugins: [vuetify] },
    attachTo: document.body,
  })
  await flushPromises()
  await wrapper.findAll('.v-expansion-panel-title')[0].trigger('click')
  await flushPromises()
  return wrapper
}
const labels = (w: VueWrapper) => [...new Set(w.findAll('label').map(label => label.text()).filter(Boolean))]

describe('a question asked for by its key', () => {
  const ask = async (attributesData: object, key: string, shut = true) => {
    const w = await form(attributesData)
    if (shut) await w.findAll('.v-expansion-panel-title')[0].trigger('click')
    await w.setProps({ question: { key } } as any)
    await flushPromises()
    return w
  }
  const open = (w: VueWrapper) => w.findAll('.v-expansion-panel').map(panel => panel.classes().includes('v-expansion-panel--active'))
  const focusedLabel = () => document.activeElement?.closest('.v-input')?.querySelector('label')?.textContent
  const ENCRYPTED = { encryption_in_transit: 'required', min_version: 'tls1_3' }

  it('opens its category and takes focus, and says so', async () => {
    const w = await ask(ENCRYPTED, 'min_version')
    expect(open(w)).toEqual([true, false])
    expect(focusedLabel()).toBe('Minimum version')
    expect(w.emitted('question:opened')).toHaveLength(1)
  })

  it('leaves an open category open, and the others as they are', async () => {
    const w = await ask({ ...ENCRYPTED, path_logged: true }, 'path_logged', false)
    expect(open(w)).toEqual([true, true])
  })

  it('gives focus to the first question when it is not asked, or the form does not have it', async () => {
    await ask({ encryption_in_transit: 'none' }, 'min_version')
    expect(focusedLabel()).toBe('Encryption in transit')
    wrapper?.unmount()
    await ask({}, 'from_another_version')
    expect(focusedLabel()).toBe('Encryption in transit')
  })

  it('changes no answer', async () => {
    const w = await ask(ENCRYPTED, 'min_version')
    expect(w.emitted('attributes:changed')).toBeUndefined()
  })

  it('waits for a form still loading', async () => {
    const { template } = connectionClass()
    wrapper = mount(AttributesForm, {
      props: { itemId: 'F1', itemClass: connectionClass() as any, attributesData: ENCRYPTED, isLoading: true, question: { key: 'min_version' }, schema: template.schema, uischema: template.uischema as any },
      global: { plugins: [vuetify] },
      attachTo: document.body,
    })
    await flushPromises()
    expect(wrapper.emitted('question:opened')).toBeUndefined()
    await wrapper.setProps({ isLoading: false } as any)
    await flushPromises()
    expect(focusedLabel()).toBe('Minimum version')
  })
})

describe('the connection block in the form', () => {
  it('asks only the first question until it is answered with some encryption', async () => {
    expect(labels(await form({}))).toEqual(['Encryption in transit'])
  })

  it('asks the follow-ups its answers call for, and shows an answer by its title', async () => {
    const w = await form({ encryption_in_transit: 'required', min_version: 'tls1_3' })
    expect(labels(w)).toEqual(['Encryption in transit', 'Minimum version', 'Key exchange', 'Server certificate'])
    // What a person sees chosen; the field's own input beside it holds the value itself, out of sight.
    expect(w.findAll('.v-autocomplete__selection').map(selection => selection.text()).filter(Boolean)).toEqual(['Required', 'TLS 1.3'])
  })

  it('warns where two answers contradict each other, and only there', async () => {
    const warning = 'Post-quantum needs TLS 1.3: check the minimum version.'
    expect((await form({ encryption_in_transit: 'required', min_version: 'tls1_2', key_exchange: 'post_quantum' })).text()).toContain(warning)
    wrapper?.unmount()
    expect((await form({ encryption_in_transit: 'required', min_version: 'tls1_3', key_exchange: 'post_quantum' })).text()).not.toContain(warning)
  })
})
