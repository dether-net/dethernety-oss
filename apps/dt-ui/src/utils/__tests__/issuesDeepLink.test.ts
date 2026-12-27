import { describe, it, expect } from 'vitest'
import { hasIssuesDeepLink, parseIssuesDeepLink } from '../issuesDeepLink'

describe('parseIssuesDeepLink', () => {
  it('reads a known severity', () => {
    expect(parseIssuesDeepLink({ severity: 'critical' })).toEqual({ severity: 'critical' })
  })

  it('lower-cases the severity', () => {
    expect(parseIssuesDeepLink({ severity: 'High' })).toEqual({ severity: 'high' })
  })

  it('ignores an unknown severity', () => {
    expect(parseIssuesDeepLink({ severity: 'urgent' })).toEqual({})
    expect(parseIssuesDeepLink({ severity: '' })).toEqual({})
  })

  it('reads a model id, and drops an empty or over-long one', () => {
    expect(parseIssuesDeepLink({ model: 'm-1' })).toEqual({ model: 'm-1' })
    expect(parseIssuesDeepLink({ model: ' ' })).toEqual({})
    expect(parseIssuesDeepLink({ model: 'x'.repeat(129) })).toEqual({})
    expect(hasIssuesDeepLink({ model: '' })).toBe(true)
  })

  it('reads an issue id', () => {
    expect(parseIssuesDeepLink({ issue: 'a1b2-c3' })).toEqual({ issue: 'a1b2-c3' })
  })

  it('ignores an empty or over-long issue id', () => {
    expect(parseIssuesDeepLink({ issue: '' })).toEqual({})
    expect(parseIssuesDeepLink({ issue: '   ' })).toEqual({})
    expect(parseIssuesDeepLink({ issue: 'x'.repeat(129) })).toEqual({})
    expect(parseIssuesDeepLink({ issue: 'x'.repeat(128) })).toEqual({ issue: 'x'.repeat(128) })
  })

  it('uses the first value of a repeated parameter', () => {
    expect(parseIssuesDeepLink({ severity: ['low', 'high'], issue: ['i1', 'i2'] })).toEqual({ severity: 'low', issue: 'i1' })
  })

  it('ignores a parameter with no value', () => {
    expect(parseIssuesDeepLink({ severity: null, issue: [null] })).toEqual({})
  })

  it('reads both together and ignores other parameters', () => {
    expect(parseIssuesDeepLink({ severity: 'medium', issue: 'i9', dir: 'root' })).toEqual({ severity: 'medium', issue: 'i9' })
  })
})

describe('hasIssuesDeepLink', () => {
  it('is true when either parameter is present, valid or not', () => {
    expect(hasIssuesDeepLink({ severity: 'urgent' })).toBe(true)
    expect(hasIssuesDeepLink({ issue: '' })).toBe(true)
  })

  it('is false otherwise', () => {
    expect(hasIssuesDeepLink({})).toBe(false)
    expect(hasIssuesDeepLink({ dir: 'root' })).toBe(false)
  })
})
