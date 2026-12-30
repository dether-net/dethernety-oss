import { describe, expect, it } from 'vitest'
import { RISK_CAPS, RISK_IMPACTS, RISK_LIKELIHOODS, RISK_TREATMENTS } from '@dethernety/dt-core/risk-register'
import {
  buildCreateInput,
  buildUpdateChanges,
  emptyForm,
  formFromRow,
  isDay,
  riskFormErrors,
  saveBlockedReason,
  type RiskForm,
  type RiskSubject,
} from '../riskForm'
import { IMPACT_LABELS, LIKELIHOOD_LABELS, TREATMENT_LABELS } from '../riskCopy'
import { readFixture } from './riskFixtures'

const element: RiskSubject = { kind: 'element', modelId: 'm-1', elementId: 'c-1', elementLabel: 'Order service' }
const exposure: RiskSubject = {
  kind: 'exposure',
  modelId: 'm-1',
  elementId: 'c-1',
  elementLabel: 'Order service',
  exposure: { id: 'x-1', name: 'weak_tls', score: 7.5, dispositionKind: null, dispositionedBy: null, dispositionedAt: null },
}
const model: RiskSubject = { kind: 'model', modelId: 'm-1', modelName: 'Shop' }

const filled = (over: Partial<RiskForm> = {}): RiskForm => ({
  ...emptyForm(element),
  eventText: 'interception',
  impactText: 'disclosure',
  ...over,
})

describe('emptyForm', () => {
  it('pre-fills the cause from the exposure and the element, never the event or impact', () => {
    expect(emptyForm(exposure)).toMatchObject({ causeText: 'weak tls on Order service', eventText: '', impactText: '', assessedImpact: null })
    expect(emptyForm(element).causeText).toBe('Order service')
    expect(emptyForm({ ...element, cause: 'on Order service, anyone can sign in' } as RiskSubject).causeText).toBe('on Order service, anyone can sign in')
    expect(emptyForm(model).causeText).toBe('')
  })

  it('cuts a long pre-fill to the cap', () => {
    const long: RiskSubject = { ...element, elementLabel: 'x'.repeat(600) } as RiskSubject
    expect(emptyForm(long).causeText.length).toBe(RISK_CAPS.causeText)
  })

  it('starts undecided and unassessed', () => {
    expect(emptyForm(element)).toMatchObject({ treatment: 'undecided', assessedLikelihood: null, assessedImpact: null })
  })
})

describe('riskFormErrors', () => {
  it('requires the statement on create, with its reason line', () => {
    const form = emptyForm(model)
    expect(riskFormErrors(form, 'create')).toMatchObject({ causeText: 'required', eventText: 'required', impactText: 'required' })
    expect(saveBlockedReason(form, 'create')).toBe('Save needs: Because…, …may occur, …resulting in')
  })

  it('requires a model on create', () => {
    expect(riskFormErrors(filled({ modelId: null }), 'create').modelId).toBe('required')
  })

  it('requires a reference id on edit only', () => {
    expect(riskFormErrors(filled(), 'create').refId).toBeUndefined()
    expect(riskFormErrors(filled(), 'edit').refId).toBe('required')
    expect(riskFormErrors(filled(), 'edit', { refId: 'R-001' }).refId).toBe('required')
    // A risk stored without a reference id can be edited without typing one.
    expect(riskFormErrors(filled(), 'edit', { refId: null }).refId).toBeUndefined()
    expect(saveBlockedReason(filled(), 'edit', { refId: null })).toBeNull()
  })

  it.each([
    ['causeText', RISK_CAPS.causeText],
    ['owner', RISK_CAPS.owner],
    ['notes', RISK_CAPS.notes],
    ['treatmentPlan', RISK_CAPS.treatmentPlan],
    ['refId', RISK_CAPS.refId],
  ] as const)('caps %s at %i', (field, cap) => {
    expect(riskFormErrors(filled({ [field]: 'a'.repeat(cap), refId: field === 'refId' ? 'a'.repeat(cap) : 'R-1' }), 'edit')[field]).toBeUndefined()
    expect(riskFormErrors(filled({ [field]: 'a'.repeat(cap + 1) }), 'edit')[field]).toBe('tooLong')
  })

  it('allows tab, LF and CR, and refuses other control characters and DEL', () => {
    expect(riskFormErrors(filled({ notes: 'a\tb\nc\r' }), 'create').notes).toBeUndefined()
    for (const c of ['\u0000', '\u0007', '\u000b', '\u001b', '\u007f']) {
      expect(riskFormErrors(filled({ notes: `a${c}b` }), 'create').notes).toBe('control')
    }
    expect(saveBlockedReason(filled({ owner: 'a\u0007' }), 'create')).toBe('Fix: Owner')
  })

  it('accepts real days only', () => {
    expect(isDay('2026-02-28')).toBe(true)
    expect(isDay('2026-02-30')).toBe(false)
    expect(isDay('2026-2-1')).toBe(false)
    expect(riskFormErrors(filled({ reviewBy: '31/12/2026' }), 'create').reviewBy).toBe('date')
    expect(riskFormErrors(filled({ treatmentDue: '' }), 'create').treatmentDue).toBeUndefined()
  })

  it('passes a filled form', () => {
    expect(saveBlockedReason(filled(), 'create')).toBeNull()
  })
})

describe('buildCreateInput', () => {
  it('sends only the subject key as evidence, with its origin', () => {
    expect(buildCreateInput(filled(), element)).toEqual({
      causeText: 'Order service',
      eventText: 'interception',
      impactText: 'disclosure',
      origin: 'element',
      evidence: { evidenceKey: 'element:c-1' },
    })
    const fromExposure = buildCreateInput({ ...emptyForm(exposure), eventText: 'e', impactText: 'i' }, exposure)
    expect(fromExposure.origin).toBe('exposure')
    expect(fromExposure.evidence).toEqual({ evidenceKey: 'exposure:c-1:x-1' })
    expect(fromExposure).not.toHaveProperty('assessedImpact')
  })

  it('sends no evidence for a model, and its origin is manual', () => {
    const input = buildCreateInput(filled({ causeText: 'c' }), model)
    expect(input.origin).toBe('manual')
    expect(input).not.toHaveProperty('evidence')
  })

  it('sends the optional fields that are set, and never a refId', () => {
    const input = buildCreateInput(filled({ owner: ' Ana ', treatment: 'accept', assessedLikelihood: 'RARE', reviewBy: '2027-01-01', refId: 'X' }), element)
    expect(input).toMatchObject({ owner: 'Ana', treatment: 'accept', assessedLikelihood: 'RARE', reviewBy: '2027-01-01' })
    expect(input).not.toHaveProperty('refId')
    expect(input).not.toHaveProperty('notes')
  })
})

describe('buildUpdateChanges', () => {
  const row = readFixture()[0]!

  it('is empty when nothing changed', () => {
    expect(buildUpdateChanges(formFromRow(row), row)).toEqual({})
  })

  it('sends the changed keys only, and null for a cleared field', () => {
    const form = { ...formFromRow(row), owner: '', assessedImpact: 'CRITICAL' as const, eventText: 'interception of orders', refId: 'R-100' }
    expect(buildUpdateChanges(form, row)).toEqual({ owner: null, assessedImpact: 'CRITICAL', eventText: 'interception of orders', refId: 'R-100' })
  })
})

describe('vocabularies', () => {
  it('label exactly the contract values', () => {
    expect(Object.keys(LIKELIHOOD_LABELS)).toEqual([...RISK_LIKELIHOODS])
    expect(Object.keys(IMPACT_LABELS)).toEqual([...RISK_IMPACTS])
    expect(Object.keys(TREATMENT_LABELS)).toEqual([...RISK_TREATMENTS])
  })
})
