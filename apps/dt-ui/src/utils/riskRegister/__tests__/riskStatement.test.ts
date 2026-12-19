import { describe, expect, it } from 'vitest'
import { clampToCap, renderStatement } from '../riskStatement'

describe('renderStatement', () => {
  it('renders the three parts in the template', () => {
    expect(renderStatement({ causeText: 'weak TLS', eventText: 'interception', impactText: 'disclosure' }))
      .toBe('Because weak TLS, interception may occur, resulting in disclosure.')
  })

  it('shows … for an empty or blank part', () => {
    expect(renderStatement({ causeText: 'weak TLS', eventText: '  ', impactText: null })).toBe('Because weak TLS, … may occur, resulting in ….')
    expect(renderStatement({ causeText: '', eventText: 'x', impactText: 'y' })).toBe('Because …, x may occur, resulting in y.')
  })

  it("drops one part's own closing period, so the sentence reads on", () => {
    expect(renderStatement({ causeText: 'anyone reads it.', eventText: 'interception.', impactText: 'disclosure. ' }))
      .toBe('Because anyone reads it, interception may occur, resulting in disclosure.')
  })

  it('keeps an ellipsis', () => {
    expect(renderStatement({ causeText: 'logs, keys, etc...', eventText: 'x…', impactText: 'y' }))
      .toBe('Because logs, keys, etc..., x… may occur, resulting in y.')
  })

  it("keeps an abbreviation's period", () => {
    expect(renderStatement({ causeText: 'logs, keys, etc.', eventText: 'a breach in the U.S.', impactText: 'fines, e.g.' }))
      .toBe('Because logs, keys, etc., a breach in the U.S. may occur, resulting in fines, e.g..')
    expect(renderStatement({ causeText: 'logs, keys, ETC.', eventText: 'x', impactText: 'y' })).toContain('ETC.,')
  })

  it('renders a part that is only a full stop as …', () => {
    expect(renderStatement({ causeText: '.', eventText: 'x', impactText: 'y' })).toBe('Because …, x may occur, resulting in y.')
  })
})

describe('clampToCap', () => {
  it('leaves a text within the cap alone', () => {
    expect(clampToCap('abc', 3)).toBe('abc')
  })

  it('cuts at the cap', () => {
    expect(clampToCap('abcdef', 4)).toBe('abcd')
  })

  it('never splits a surrogate pair', () => {
    const face = String.fromCodePoint(0x1f600)
    expect(clampToCap(`ab${face}`, 3)).toBe('ab')
    expect(clampToCap(`ab${face}c`, 4)).toBe(`ab${face}`)
  })
})
