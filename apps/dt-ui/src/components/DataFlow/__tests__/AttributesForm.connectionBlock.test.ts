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

import { useAttributeCategories } from '@/composables/useAttributeCategories'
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
  const { schema, uischema } = connectionClass().template as { schema: object, uischema: any }
  const { allCategories } = useAttributeCategories(schema, uischema, attributesData)
  wrapper = mount(AttributesForm, {
    props: { attributesData, schema, uischema: allCategories.value[0].uischema },
    global: { plugins: [vuetify] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const labels = (w: VueWrapper) => [...new Set(w.findAll('label').map(label => label.text()).filter(Boolean))]

describe('the connection block in the form', () => {
  it('says an answer was changed, with the other answers kept, and nothing for only showing them', async () => {
    const w = await form({ encryption_in_transit: 'required', min_version: 'tls1_2', path_logged: true })
    expect(w.emitted('attributes:changed')).toBeUndefined()
    const field = w.findAllComponents(components.VAutocomplete)[1]
    field.vm.$emit('update:modelValue', 'tls1_3')
    await flushPromises()
    await vi.waitFor(() => expect(w.emitted('attributes:changed')?.at(-1)).toEqual([
      { encryption_in_transit: 'required', min_version: 'tls1_3', path_logged: true },
    ]))
  })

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
