// Tests for the lifecycle×provenance action state machine (pure). Mirrors the
// dt-ui exposures tab's per-row action set, report-scoped.

import { describe, it, expect } from 'vitest'
import { actionsFor } from '../lib/findingActions.js'
import { EXPOSURES } from '../lib/strings.js'

// Compact helpers to assert the descriptor list by (key) and (event) order.
const keys = (finding) => actionsFor(finding).map((a) => a.key)
const events = (finding) => actionsFor(finding).map((a) => a.event)

describe('actionsFor', () => {
  it('USER finding → delete (no affirm/dispose, no attribute edit)', () => {
    const f = { id: 'e1', name: 'Custom exposure', createdBy: 'USER', dispositionKind: null }
    expect(keys(f)).toEqual(['delete'])
  })

  it('SYSTEM pending → affirm, dispose, supersede', () => {
    const f = { id: 'e2', name: 'SQLi', createdBy: 'SYSTEM', dispositionKind: null }
    expect(keys(f)).toEqual(['affirm', 'dispose', 'supersede'])
  })

  it('SYSTEM confirmed (AFFIRMED + attributed) → add-note, supersede', () => {
    const f = { id: 'e3', name: 'XSS', createdBy: 'SYSTEM', dispositionKind: 'AFFIRMED', dispositionedBy: 'alice' }
    expect(keys(f)).toEqual(['add-note', 'supersede'])
    // No affirm offered on an already-confirmed finding.
    expect(events(f)).not.toContain('affirm')
  })

  it('a finding about held data offers no Customize, pending or confirmed: the platform refuses it', () => {
    const pending = { id: 'h1', name: 'Readable from stolen media', createdBy: 'SYSTEM', dispositionKind: null, heldData: true }
    expect(keys(pending)).toEqual(['affirm', 'dispose'])
    const confirmed = { ...pending, dispositionKind: 'AFFIRMED', dispositionedBy: 'alice' }
    expect(keys(confirmed)).toEqual(['add-note'])
    // only a true mark sets it apart
    expect(keys({ ...pending, heldData: false })).toContain('supersede')
  })

  it('SYSTEM disposed → edit (opens the dispose dialog)', () => {
    const f = { id: 'e4', name: 'Open redirect', createdBy: 'SYSTEM', dispositionKind: 'RISK_ACCEPTED' }
    expect(keys(f)).toEqual(['edit'])
    expect(actionsFor(f)[0].event).toBe('dispose')
  })

  it('SYSTEM stale pending → a single Review that re-opens the dispose dialog', () => {
    const f = { id: 'e5', name: 'Weak cipher', createdBy: 'SYSTEM', dispositionKind: null, dispositionStale: true }
    expect(keys(f)).toEqual(['review'])
    expect(actionsFor(f)[0].event).toBe('dispose')
  })

  it('SYSTEM stale confirmed → Review re-opens the affirm dialog (add-note)', () => {
    const f = { id: 'e6', name: 'Token reuse', createdBy: 'SYSTEM', dispositionKind: 'AFFIRMED', dispositionedBy: 'bob', dispositionStale: true }
    expect(keys(f)).toEqual(['review'])
    expect(actionsFor(f)[0].event).toBe('add-note')
  })

  it('every action has an event and its words; there is none without an exposure', () => {
    const states = [{}, { createdBy: 'USER' }, { dispositionStale: true }, { dispositionKind: 'AFFIRMED', dispositionedBy: 'a' }, { dispositionKind: 'WAIVED' }]
    for (const a of states.flatMap((f) => actionsFor({ id: 'e7', createdBy: 'SYSTEM', ...f }))) {
      expect(EXPOSURES.actions[a.key]).toBeTruthy()
      expect(EXPOSURES.hints[a.key]).toBeTruthy()
      expect(a.event).toBeTruthy()
    }
    expect(actionsFor(null)).toEqual([])
    expect(actionsFor(undefined)).toEqual([])
  })
})
