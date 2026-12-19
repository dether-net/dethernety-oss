import { describe, expect, it } from 'vitest'
import { hasRisksDeepLink, parseRisksDeepLink } from '../risksDeepLink'

describe('parseRisksDeepLink', () => {
  it('reads the model and the risk', () => {
    expect(parseRisksDeepLink({ model: 'm-1', risk: 'r-1' })).toEqual({ model: 'm-1', risk: 'r-1' })
  })

  it('drops over-long and empty ids', () => {
    expect(parseRisksDeepLink({ model: 'x'.repeat(129), risk: '  ' })).toEqual({})
    expect(parseRisksDeepLink({ model: 'x'.repeat(128) }).model).toHaveLength(128)
  })

  it('uses the first of a repeated parameter', () => {
    expect(parseRisksDeepLink({ risk: ['r-1', 'r-2'] })).toEqual({ risk: 'r-1' })
  })

  it('reads nothing from a query without them', () => {
    expect(parseRisksDeepLink({})).toEqual({})
    expect(hasRisksDeepLink({})).toBe(false)
    expect(hasRisksDeepLink({ risk: '' })).toBe(true)
  })
})
