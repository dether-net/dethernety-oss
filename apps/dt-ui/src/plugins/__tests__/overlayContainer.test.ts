// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { VDialog } from 'vuetify/components/VDialog'
import { VSelect } from 'vuetify/components/VSelect'
import { ensureOverlayContainer } from '../overlayContainer'

/**
 * The editor's canvas deletes on Backspace unless the key's target is under `.nokey`. Every overlay Vuetify teleports
 * lands in the one container the app makes before it mounts, which carries `nokey`; a select's list included, which
 * sets its own content class.
 */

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

const containers = () => [...document.body.children].filter(el => el.matches('.v-overlay-container'))

describe('the overlay container', () => {
  it('is made once, carrying nokey, however often it is asked for', () => {
    const first = ensureOverlayContainer()
    const second = ensureOverlayContainer()
    expect(second).toBe(first)
    expect(containers()).toEqual([first])
    expect(first.classList.contains('nokey')).toBe(true)
  })

  it('marks a container that is already there, rather than adding a second', () => {
    const before = document.createElement('div')
    before.className = 'v-overlay-container'
    document.body.appendChild(before)
    expect(ensureOverlayContainer()).toBe(before)
    expect(containers()).toEqual([before])
    expect(before.classList.contains('nokey')).toBe(true)
  })

  it('holds a select\'s open list and a dialog opened after mount, under nokey, and stays the only one', async () => {
    const container = ensureOverlayContainer()
    const vuetify = createVuetify({ components: { VDialog, VSelect } })
    const dialogOpen = ref(false)
    const Host = defineComponent({
      setup: () => () => h('div', [
        h(VSelect, { items: ['Low', 'High'], menu: true, label: 'Level' }),
        h(VDialog, { modelValue: dialogOpen.value }, () => h('div', { class: 'late-dialog' }, [h('button', 'OK')])),
      ]),
    })
    wrapper = mount(Host, { global: { plugins: [vuetify] }, attachTo: document.body })
    await flushPromises()
    dialogOpen.value = true
    await nextTick()
    await flushPromises()

    const item = document.querySelector('.v-select__content .v-list-item')
    expect(item).not.toBeNull()
    expect(item!.closest('.nokey')).toBe(container)
    expect(document.querySelector('.late-dialog button')!.closest('.nokey')).toBe(container)
    expect(containers()).toEqual([container])
  })

  it('is made by the app\'s plugin registration, before anything mounts', async () => {
    vi.doMock('../vuetify', () => ({ default: { install: () => {} } }))
    vi.doMock('../../router', () => ({ default: { install: () => {} } }))
    vi.doMock('../../stores', () => ({ default: { install: () => {} } }))
    vi.doMock('../sharedComponents', () => ({ registerSharedComponents: { install: () => {} } }))
    const { registerPlugins } = await import('../index')
    const { createApp } = await import('vue')
    expect(containers()).toEqual([])
    registerPlugins(createApp({}))
    expect(containers()).toHaveLength(1)
    expect(containers()[0].classList.contains('nokey')).toBe(true)
  })

  it('leaves an element outside the overlays, as the canvas is, without nokey', () => {
    ensureOverlayContainer()
    const canvas = document.createElement('div')
    canvas.className = 'vue-flow'
    document.body.appendChild(canvas)
    expect(canvas.closest('.nokey')).toBeNull()
  })
})
