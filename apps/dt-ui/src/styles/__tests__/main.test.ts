/**
 * The global stylesheet's tonal-alert rules: Vuetify draws a tonal alert's text and icon in its type
 * colour, unreadable on the app's surfaces, so main.scss redraws them in the surface's text colour and
 * leaves the tinted underlay alone.
 */
import { describe, it, expect } from 'vitest'
import scss from '../main.scss?raw'

/** Each selector of the stylesheet's plain rules, with its declarations as property → value. */
function declarations(source: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>()
  const css = source.replace(/\/\/.*$/gm, '')
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>()
    for (const decl of body.split(';')) {
      const at = decl.indexOf(':')
      if (at > 0) decls.set(decl.slice(0, at).trim(), decl.slice(at + 1).trim())
    }
    for (const selector of selectors.split(',')) rules.set(selector.trim(), decls)
  }
  return rules
}

const rules = declarations(scss)

describe('main.scss', () => {
  it("draws a tonal alert's text and icon in the surface's text colour", () => {
    for (const selector of ['.v-alert--variant-tonal > .v-alert__prepend', '.v-alert--variant-tonal > .v-alert__content']) {
      expect(rules.get(selector)?.get('color')).toBe('rgb(var(--v-theme-on-surface))')
    }
  })

  it('leaves the tonal underlay alone', () => {
    expect([...rules.keys()].filter((selector) => selector.includes('v-alert__underlay'))).toEqual([])
  })
})
