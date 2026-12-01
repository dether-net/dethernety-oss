/**
 * withoutSecurityImpact: a class guide's security_impact never leaves the server, at any depth, and a guide whose
 * content cannot be checked is dropped.
 */
import { describe, it, expect } from 'vitest'
import { withoutSecurityImpact } from '../guide-redaction.js'

describe('withoutSecurityImpact', () => {
  it('removes every security_impact key, nested ones included, and keeps the rest', () => {
    const guide = [
      { option_name: 'tls_enabled', security_impact: 'top', how_to_obtain: [{ instruction: 'look', security_impact: 'step' }] },
      { option_name: 'mfa', nested: { deeper: { security_impact: 'deep', kept: 1 } } },
    ]
    const out = withoutSecurityImpact(guide)
    expect(JSON.stringify(out)).not.toContain('security_impact')
    expect(out).toEqual([
      { option_name: 'tls_enabled', how_to_obtain: [{ instruction: 'look' }] },
      { option_name: 'mfa', nested: { deeper: { kept: 1 } } },
    ])
    // The input is not changed.
    expect(guide[0]).toHaveProperty('security_impact', 'top')
  })

  it('strips a guide under a key, as the platform may wrap one', () => {
    expect(withoutSecurityImpact({ options: [{ option_name: 'a', security_impact: 'x' }] })).toEqual({ options: [{ option_name: 'a' }] })
  })

  it('reads a guide given as JSON text, and drops text it cannot read', () => {
    expect(withoutSecurityImpact(JSON.stringify([{ option_name: 'a', security_impact: 'x' }]))).toEqual([{ option_name: 'a' }])
    expect(withoutSecurityImpact('option_name: a\nsecurity_impact: x')).toBeNull()
  })

  it('leaves a missing or empty guide as it is', () => {
    expect(withoutSecurityImpact(undefined)).toBeUndefined()
    expect(withoutSecurityImpact(null)).toBeNull()
    expect(withoutSecurityImpact('')).toBe('')
    expect(withoutSecurityImpact([])).toEqual([])
  })

  it('removes the key in any spelling, and keeps a __proto__ key as a key', () => {
    const out = withoutSecurityImpact([{ option_name: 'a', securityImpact: 'x', 'Security-Impact': 'y', SECURITY_IMPACT: 'z' }])
    expect(out).toEqual([{ option_name: 'a' }])
    const parsed = withoutSecurityImpact('{"__proto__":{"option_name":"p","security_impact":"x"},"x":1}') as Record<string, unknown>
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype)
    expect(JSON.stringify(parsed)).toBe('{"__proto__":{"option_name":"p"},"x":1}')
  })

  it('drops what lies deeper than it walks', () => {
    let deep: Record<string, unknown> = { security_impact: 'bottom' }
    for (let i = 0; i < 40; i++) deep = { next: deep }
    expect(JSON.stringify(withoutSecurityImpact(deep))).not.toContain('security_impact')
  })
})
