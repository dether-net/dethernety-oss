// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { VApp } from 'vuetify/components/VApp'
import { VBtn } from 'vuetify/components/VBtn'
import { VSnackbar } from 'vuetify/components/VSnackbar'
import vuetify from '@/plugins/vuetify'

// WCAG 2 contrast ratio of two #rrggbb colours.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

let wrapper: VueWrapper | null = null
beforeEach(() => {
  // Vuetify places a snackbar against the visual viewport, which happy-dom does not have.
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

// A snackbar with the given buttons in its actions, mounted with the app's Vuetify; its content renders in an overlay
// on the body.
const mountSnackbar = async (color: string | undefined, buttons: Array<{ id: string, color?: string }>) => {
  wrapper = mount(
    () => h(VApp, () => h(VSnackbar, { modelValue: true, color, timeout: -1 }, {
      default: () => 'Saved',
      actions: () => buttons.map(b => h(VBtn, { 'class': b.id, 'color': b.color }, () => b.id)),
    })),
    { attachTo: document.body, global: { plugins: [vuetify] } },
  )
  await nextTick()
  await nextTick()
  return (id: string) => {
    const btn = document.body.querySelector(`.${id}`)
    expect(btn, id).not.toBeNull()
    return btn!.className
  }
}

describe('vuetify plugin', () => {
  const defaults = vuetify.defaults.value as Record<string, Record<string, unknown>>

  // The md2 blueprint colours these `primary`, the dark theme's banner slate, which barely shows on its surfaces.
  it('colours buttons, tabs and sliders secondary by default, not the blueprint primary', () => {
    expect(defaults.VBtn.color).toBe('secondary')
    expect(defaults.VTabs.color).toBe('secondary')
    expect(defaults.VSlider.color).toBe('secondary')
  })

  it("keeps the blueprint's uncoloured buttons in toolbars", () => {
    expect((defaults.VToolbar.VBtn as Record<string, unknown>).color).toBeNull()
  })

  it('draws the text of a filled secondary button readably in the dark theme', () => {
    const colors = vuetify.theme.themes.value.dark.colors
    expect(contrast(colors['on-secondary'] as string, colors.secondary as string)).toBeGreaterThanOrEqual(4.5)
  })

  // Teal on a success or error snackbar is about 1.1:1, on the default light-grey one 2:1. Module frontends share
  // this instance, so the default covers their snackbars too.
  it.each([
    { label: 'success', color: 'success' },
    { label: 'default', color: undefined },
  ])('leaves a button in a $label snackbar uncoloured, in its text colour', async ({ color }) => {
    const classOf = await mountSnackbar(color, [{ id: 'plain-action' }])
    expect(classOf('plain-action')).not.toMatch(/\b(text|bg)-secondary\b/)
    expect(classOf('plain-action')).not.toMatch(/\b(text|bg)-primary\b/)
  })

  it("keeps a snackbar button's own colour", async () => {
    const classOf = await mountSnackbar('success', [{ id: 'own-colour', color: 'error' }])
    expect(classOf('own-colour')).toMatch(/\btext-error\b/)
  })

  it('still colours a button outside a snackbar secondary', () => {
    wrapper = mount(() => h(VBtn, { class: 'outside', variant: 'text' }, () => 'Go'), { global: { plugins: [vuetify] } })
    expect(wrapper.find('.outside').classes()).toContain('text-secondary')
  })
})
