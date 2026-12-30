import { describe, expect, it } from 'vitest'
import { VIEWS, VIEW_LABELS, backElement, closeElements, defaultNavState, goOn, openElement, openedElement, returnToElement, setView } from '../lib/reportNavigation.js'

const at = (activeView, ...trail) => ({ activeView, trail, from: null })

describe('tabs', () => {
  it('starts on the first tab with no element open', () => {
    expect(defaultNavState()).toEqual(at('posture'))
    expect(openedElement(defaultNavState())).toBeNull()
  })

  it('names every tab, in the order of the work', () => {
    expect(VIEWS.map((v) => VIEW_LABELS[v])).toEqual(['Start here', 'Exposures', 'Routes', 'Zone rules', 'Techniques'])
  })

  it('goes to a tab and closes the open elements', () => {
    expect(setView(at('posture', 'a', 'b'), 'boundary')).toEqual(at('boundary'))
  })

  it('leaves an unknown tab alone', () => {
    const state = at('posture', 'a')
    for (const go of [setView, goOn]) {
      expect(go(state, 'profile')).toBe(state)
      expect(go(state, undefined)).toBe(state)
    }
  })
})

describe('open elements', () => {
  it('opens one over another, and goes back the same way', () => {
    const two = openElement(openElement(at('residual'), 'a'), 'b')
    expect(two).toEqual(at('residual', 'a', 'b'))
    expect(openedElement(two)).toBe('b')
    expect(openedElement(backElement(two))).toBe('a')
    expect(backElement(backElement(two))).toEqual(at('residual'))
  })

  it('does not open the open one again, nor nothing', () => {
    const one = at('residual', 'a')
    expect(openElement(one, 'a')).toBe(one)
    expect(openElement(one, '')).toBe(one)
  })

  it('closes them all at once', () => {
    expect(closeElements(at('residual', 'a', 'b'))).toEqual(at('residual'))
    const none = at('residual')
    expect(closeElements(none)).toBe(none)
    expect(backElement(none)).toBe(none)
  })
})

describe('the way back to an element', () => {
  it('returns to the tab, the trail and what was kept with it', () => {
    const left = goOn(at('coverage', 'a', 'b'), 'residual', { search: 'x' })
    expect(left).toMatchObject({ activeView: 'residual', trail: [], from: { trail: ['a', 'b'], kept: { search: 'x' } } })
    expect(returnToElement(left)).toEqual(at('coverage', 'a', 'b'))
  })

  it('goes back one after the other', () => {
    const first = goOn(at('coverage', 'a'), 'reachability')
    const second = goOn(openElement(first, 'b'), 'residual')
    expect(returnToElement(second)).toMatchObject({ activeView: 'reachability', trail: ['b'] })
    expect(returnToElement(returnToElement(second))).toEqual(at('coverage', 'a'))
  })

  it('is there only after an element, and ends with a change of tab', () => {
    const plain = goOn(at('posture'), 'residual')
    expect(plain).toEqual(at('residual'))
    expect(returnToElement(plain)).toBe(plain)
    expect(setView(goOn(at('coverage', 'a'), 'residual'), 'boundary').from).toBeNull()
  })
})
