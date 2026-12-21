// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import { factGuideLayers } from '@/utils/guide'
import FactGuideMenu from '../FactGuideMenu.vue'

/**
 * A field's guide behind an info button, in Vuetify's own menu: no button when there is no guide; a button named for
 * its field that opens the layers, the platform's text first and each class's under its name.
 */

const vuetify = createVuetify({ components })
let wrapper: VueWrapper | null = null
beforeEach(() => {
  // Vuetify places a menu against the visual viewport, which happy-dom does not have.
  vi.stubGlobal('visualViewport', {
    width: 1024, height: 768, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1,
    addEventListener: () => {}, removeEventListener: () => {},
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const mountMenu = (layers: ReturnType<typeof factGuideLayers>) => {
  wrapper = mount(FactGuideMenu, { props: { title: 'Key exchange', layers }, global: { plugins: [vuetify] }, attachTo: document.body })
  return wrapper
}

describe('a field\'s guide menu', () => {
  it('shows no button when the field has no guide', () => {
    const w = mountMenu([])
    expect(w.find('button').exists()).toBe(false)
  })

  it('opens the layers from a button named for the field', async () => {
    const w = mountMenu(factGuideLayers('secrecyPeriod', { option_name: 'secrecyPeriod', option_description: 'Platform text' }, [
      { name: 'HTTPS API', guide: [{ option_name: 'secrecyPeriod', option_description: 'Class text' }] },
    ]))
    const open = w.find('button.fact-guide-open')
    expect(open.attributes('aria-label')).toBe('Key exchange: guide')
    await open.trigger('click')
    await flushPromises()
    const card = document.querySelector('.fact-guide-card')
    expect(card?.getAttribute('aria-label')).toBe('Key exchange: guide')
    expect([...card!.querySelectorAll('.lv-guide-layer')].map(layer => layer.textContent?.trim())).toEqual([
      'Platform text',
      'For HTTPS APIClass text',
    ])
  })
})
