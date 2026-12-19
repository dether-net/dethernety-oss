// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { FOCUSABLE_CONTROL, FOCUSABLE_FIELD } from '../focusable'

const element = (html: string): Element => {
  const box = document.createElement('div')
  box.innerHTML = html
  return box.firstElementChild!
}

describe('what can take focus', () => {
  it('leaves out a hidden input, as a v-select renders one per chosen value before its own, and disabled controls', () => {
    for (const html of ['<input type="hidden">', '<input disabled>', '<select disabled></select>', '<textarea disabled></textarea>', '<button disabled></button>']) {
      expect(element(html).matches(FOCUSABLE_CONTROL)).toBe(false)
    }
  })

  it('takes an input that is not hidden, a select and a textarea as a field, and a button as a control only', () => {
    for (const html of ['<input>', '<input type="text">', '<input type="number">', '<select></select>', '<textarea></textarea>']) {
      expect(element(html).matches(FOCUSABLE_FIELD)).toBe(true)
      expect(element(html).matches(FOCUSABLE_CONTROL)).toBe(true)
    }
    expect(element('<button></button>').matches(FOCUSABLE_FIELD)).toBe(false)
    expect(element('<button></button>').matches(FOCUSABLE_CONTROL)).toBe(true)
  })

  it('finds the visible input of a field, after the hidden one', () => {
    const field = element('<label><input type="hidden" value="on"><input class="own"></label>')
    expect(field.querySelector(FOCUSABLE_FIELD)?.className).toBe('own')
  })
})
