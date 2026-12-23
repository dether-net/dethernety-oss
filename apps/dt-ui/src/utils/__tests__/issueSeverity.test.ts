import { describe, it, expect } from 'vitest'
import { SEVERITY_COLOR, SEVERITY_ORDER } from '../issueSeverity'

describe('SEVERITY_COLOR', () => {
  it('has a colour for every severity in SEVERITY_ORDER', () => {
    for (const sev of SEVERITY_ORDER) {
      expect(typeof SEVERITY_COLOR[sev]).toBe('string')
      expect(SEVERITY_COLOR[sev].length).toBeGreaterThan(0)
    }
  })
})

describe('SEVERITY_ORDER', () => {
  it('runs most- to least-severe (triage order)', () => {
    expect(SEVERITY_ORDER).toEqual(['critical', 'high', 'medium', 'low'])
  })
})
