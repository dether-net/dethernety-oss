import { describe, expect, it } from 'vitest'
import { RISK_CAPS } from '@dethernety/dt-core/risk-register'
import { IMPACT_LABELS, LIKELIHOOD_LABELS, RISK_COPY, STATUS_LABELS, TREATMENT_LABELS, riskErrorMessage, type RiskWriteFailure } from '../riskCopy'

const REASONS: (RiskWriteFailure | 'unlinkGone')[] = ['stale', 'gone', 'modelGone', 'refIdCollision', 'anchorGone', 'linkRefused', 'refused', 'forbidden', 'failed', 'unlinkGone']

/** Every string the copy holds, the templates called with placeholder values. */
function allStrings(): string[] {
  const out: string[] = []
  const take = (v: unknown) => {
    if (typeof v === 'string') out.push(v)
    else if (typeof v === 'function') out.push(String((v as (...a: unknown[]) => unknown)(['A'], 'B', 'C', 'D')))
    else if (v && typeof v === 'object') Object.values(v).forEach(take)
  }
  take(RISK_COPY)
  take([LIKELIHOOD_LABELS, IMPACT_LABELS, TREATMENT_LABELS, STATUS_LABELS])
  REASONS.forEach((r) => out.push(riskErrorMessage(r)))
  return out
}

describe('riskErrorMessage', () => {
  it('has a distinct message for every reason', () => {
    const messages = REASONS.map(riskErrorMessage)
    expect(messages.every((m) => typeof m === 'string' && m.length > 0)).toBe(true)
    expect(new Set(messages).size).toBe(REASONS.length)
  })

  it('names every cause of a refused link, with the evidence cap, rather than claim the risk is full', () => {
    const message = riskErrorMessage('linkRefused')
    expect(message).toContain(`(${RISK_CAPS.evidenceKeys})`)
    expect(message).toContain('may already hold the most evidence')
    expect(message).toContain('already linked to it differently')
  })
})

describe('the register copy', () => {
  it('says neither "success" nor names a module', () => {
    for (const s of allStrings()) {
      expect(s.toLowerCase()).not.toContain('success')
      expect(s.toLowerCase()).not.toMatch(/module /)
    }
  })

  it('names the risk in a write outcome, or uses the no-ref mark', () => {
    expect(RISK_COPY.riskClosed('R-001')).toBe('Risk R-001 closed.')
    expect(RISK_COPY.riskReopened('R-001')).toBe('Risk R-001 reopened.')
    expect(RISK_COPY.riskDeleted('R-001')).toBe('Risk R-001 deleted.')
    expect(RISK_COPY.riskClosed(null)).toBe(`Risk ${RISK_COPY.noRef} closed.`)
  })

  it('breaks a rating pair only after its "·": each label whole, the "·" with the likelihood', () => {
    expect(RISK_COPY.ratingPair(LIKELIHOOD_LABELS.ALMOST_CERTAIN, IMPACT_LABELS.CRITICAL)).toBe('Almost\u00a0certain\u00a0· Critical')
    expect(RISK_COPY.colRating).toBe('Likelihood\u00a0· Impact')
  })

  it('labels the score as CVSS-like, never as plain CVSS', () => {
    expect(RISK_COPY.scoreReference(7.5)).toContain('Exposure score (CVSS-like)')
    expect(RISK_COPY.frozenScore('day', 7.5)).toContain('Exposure score (CVSS-like)')
  })
})
