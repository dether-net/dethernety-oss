/**
 * The rules a finding is written under: the closed key set, the narrow knowledge-graph term check, the keyed fact
 * digests, and the four freshness states per claim class.
 */

import { describe, it, expect } from 'vitest'
import { randomBytes } from 'node:crypto'
import { FindingsDocument } from '../document.js'
import { findingEntryCheck, FACT_CATEGORIES } from '../schema.js'
import { termIn, type ShownTerms } from '../terms.js'
import { canonical, changedCategories, factDigest, factDigests, type ElementFacts } from '../facts.js'
import { claimClassOf, freshnessOf, moveNumber, type StoredFinding } from '../claims.js'

const VALID = `version: 1
platform_model_id: m-1
next_id: 2
findings:
  - id: F-001
    title: Cleartext hop
    category: weak-crossing
    claim: The order flow crosses into the app zone unencrypted.
    claim_class: local
    evidence:
      - tool: analysis_dossier
        action: route
        move: "5"
        params: { index: 0 }
    rests_on:
      - id: flw-7
        kind: flow
    facts:
      flw-7:
        structure: 0123456789abcdef0123456789abcdef
    model_fingerprint: null
    exposure_ids: [exp-1]
    techniques: [T1557]
    status: open
    created: 2026-12-13T00:00:00.000Z
    updated: 2026-12-13T00:00:00.000Z
`

const parse = (text: string) => FindingsDocument.parse(text, { entryCheck: findingEntryCheck })
const codes = (text: string) => parse(text).problems.map((p) => p.code)

describe('the closed key set', () => {
  it('passes an entry as add writes it', () => {
    expect(parse(VALID).problems).toEqual([])
  })

  it('refuses any other key in a file edited by hand, by line, and blocks writes', () => {
    for (const key of ['kg_chain', 'evaluate', 'conditions', 'notes', 'Title']) {
      const doc = parse(VALID.replace('    status: open\n', `    status: open\n    ${key}: x\n`))
      expect(doc.problems.map((p) => p.code), key).toEqual(['unknown_key'])
      expect(doc.problems[0]?.line).toBe(5)
      expect(doc.writable).toBe(false)
    }
  })

  it('refuses wrong values: enums, evidence, rests_on, digests, lists, missing fields', () => {
    const cases: Array<[string, string, string]> = [
      ['    category: weak-crossing', '    category: severe', 'bad_category'],
      ['    status: open', '    status: closed', 'bad_status'],
      ['    claim_class: local', '    claim_class: partial', 'bad_claim_class'],
      ['        move: "5"', '        move: "5"\n        kg: x', 'bad_evidence'],
      ['        kind: flow', '        kind: road', 'bad_rests_on'],
      ['        structure: 0123456789abcdef0123456789abcdef', '        structure: readable value', 'bad_facts'],
      ['        structure: 0123456789abcdef0123456789abcdef', '        threat: 0123456789abcdef0123456789abcdef', 'bad_facts'],
      ['    techniques: [T1557]', '    techniques: [{ a: 1 }]', 'bad_techniques'],
      ['    title: Cleartext hop', '    title: [a, b]', 'bad_title'],
      ['    claim: The order flow crosses into the app zone unencrypted.\n', '', 'missing_claim'],
    ]
    for (const [from, to, code] of cases) expect(codes(VALID.replace(from, to)), code).toContain(code)
  })

  describe('the risk a finding raised', () => {
    const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const withRisk = (risk: string) => VALID.replace('    status: open\n', `    status: open\n    risk:\n${risk}`)

    it('passes the platform id and its reference', () => {
      expect(parse(withRisk(`      id: ${UUID}\n      ref_id: DT-S-251219-1\n`)).problems).toEqual([])
      expect(parse(withRisk(`      id: ${UUID}\n      ref_id: "a reference, of 40 characters at most."\n`)).problems).toEqual([])
    })

    it('refuses anything else in it as bad_risk, and blocks writes', () => {
      const RLO = String.fromCodePoint(0x202e)
      const bad = [
        `      id: ${UUID}\n`,
        `      ref_id: DT-1\n`,
        `      id: ${UUID}\n      ref_id: DT-1\n      rev: 3\n`,
        `      id: ${UUID.toUpperCase()}\n      ref_id: DT-1\n`,
        `      id: not-a-uuid\n      ref_id: DT-1\n`,
        `      id: ${UUID}\n      ref_id: ""\n`,
        `      id: ${UUID}\n      ref_id: "   "\n`,
        `      id: ${UUID}\n      ref_id: ${'R'.repeat(41)}\n`,
        `      id: ${UUID}\n      ref_id: "a\\nb"\n`,
        `      id: ${UUID}\n      ref_id: "a${RLO}b"\n`,
        `      id: ${UUID}\n      ref_id: 7\n`,
        `      id: 7\n      ref_id: DT-1\n`,
      ]
      for (const risk of bad) {
        const doc = parse(withRisk(risk))
        expect(doc.problems.map((p) => p.code), risk).toEqual(['bad_risk'])
        expect(doc.writable).toBe(false)
      }
      expect(codes(VALID.replace('    status: open\n', '    status: open\n    risk: DT-1\n'))).toEqual(['bad_risk'])
      expect(codes(VALID.replace('    status: open\n', '    status: open\n    risk: [a]\n'))).toEqual(['bad_risk'])
    })
  })
})

describe('the narrow knowledge-graph term check', () => {
  const shown: ShownTerms = {
    threatNames: new Set(['Adversary-in-the-Middle via cleartext', 'Credential stuffing']),
    conditionKeys: new Set(['tls_termination_mode', 'mfa_enforced']),
    exposureNames: new Set(['Cleartext transport', 'Credential stuffing']),
  }

  it('refuses a kg: id, shown or not', () => {
    expect(termIn('see kg:rule/aitm-001 for why', shown)).toBe('kg:rule/aitm-001')
    expect(termIn('KG:T-9', shown)).toBe('KG:T-9')
  })

  it('refuses a pasted chain or evaluate dump: it carries kg: ids and condition-group keys', () => {
    const chain = 'kg:threat/aitm -> kg:rule/cleartext (requires tls_termination_mode = none AND mfa_enforced = false)'
    expect(termIn(chain, shown)).toBe('kg:threat/aitm')
    const evaluate = 'group 1: tls_termination_mode == "none" -> true; mfa_enforced == false -> true; result: matches'
    expect(termIn(evaluate, shown)).toBe('tls_termination_mode')
  })

  it('refuses a shown threat name, whatever the case or separators', () => {
    expect(termIn('this is adversary in the middle via CLEARTEXT on the hop', shown)).toBe('Adversary-in-the-Middle via cleartext')
    expect(termIn('the MFA-enforced flag', shown)).toBe('mfa_enforced')
  })

  it('passes an exposure name, even one that is also a threat name', () => {
    expect(termIn('The flow has Cleartext transport', shown)).toBeNull()
    expect(termIn('Credential stuffing on the login form', shown)).toBeNull()
  })

  it("passes a field of the element's own class, and the person's remediation advice", () => {
    expect(termIn('set encryption_in_transit on F-7 to clear Cleartext transport', shown)).toBeNull()
    expect(termIn('monitoring_tools is empty on the gateway', shown)).toBeNull()
  })

  it('matches whole words only, and skips shown terms under three characters', () => {
    expect(termIn('mfa_enforced_later is a different key', shown)).toBeNull()
    expect(termIn('an id of x', { ...shown, conditionKeys: new Set(['id', 'x']) })).toBeNull()
  })
})

describe('fact digests', () => {
  const facts = (kind: ElementFacts['kind'], values: Partial<Record<string, unknown>> = {}): ElementFacts => ({
    kind,
    values: { structure: null, controls: null, monitoring: null, encryption_authentication: null, exposures: null, ...values },
  })

  it('is a keyed MAC: the same value under another machine key gives another digest', () => {
    const value = { encryption_in_transit: 'none' }
    const a = factDigest(randomBytes(32), 'm-1', 'flw-7', 'encryption_authentication', value)
    const b = factDigest(randomBytes(32), 'm-1', 'flw-7', 'encryption_authentication', value)
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(a).not.toBe(b)
  })

  it('binds the model, the element and the category, and reads values canonically', () => {
    const key = randomBytes(32)
    const d = (m: string, e: string, c: 'controls' | 'monitoring', v: unknown) => factDigest(key, m, e, c, v)
    expect(d('m-1', 'c-1', 'controls', 1)).not.toBe(d('m-2', 'c-1', 'controls', 1))
    expect(d('m-1', 'c-1', 'controls', 1)).not.toBe(d('m-1', 'c-2', 'controls', 1))
    expect(d('m-1', 'c-1', 'controls', 1)).not.toBe(d('m-1', 'c-1', 'monitoring', 1))
    expect(d('m-1', 'c-1', 'controls', { a: 1, b: 2 })).toBe(d('m-1', 'c-1', 'controls', { b: 2, a: 1 }))
    expect(canonical(undefined)).toBe('null')
  })

  it('records the same five categories for a component, a flow, a boundary and a data item', () => {
    const key = randomBytes(32)
    for (const kind of ['component', 'flow', 'boundary', 'data_item', 'hidden_flow'] as const) {
      expect(Object.keys(factDigests(key, 'm-1', 'x', facts(kind))).sort(), kind).toEqual([...FACT_CATEGORIES].sort())
    }
  })

  it('names the categories that changed', () => {
    const key = randomBytes(32)
    const before = factDigests(key, 'm-1', 'c-1', facts('component', { controls: ['ctl-1'] }))
    expect(changedCategories(key, 'm-1', 'c-1', before, facts('component', { controls: ['ctl-1'] }))).toEqual([])
    expect(changedCategories(key, 'm-1', 'c-1', before, facts('component', { controls: [], monitoring: ['x'] }))).toEqual(['controls', 'monitoring'])
  })
})

describe('claim classes and freshness', () => {
  const key = randomBytes(32)
  const f = (values: Partial<Record<string, unknown>> = {}): ElementFacts => ({
    kind: 'component',
    values: { structure: 's', controls: 'c', monitoring: 'm', encryption_authentication: null, exposures: 'e', ...values },
  })
  const fp = { rg1: 'rg1:aaa', contract: 1, module_version: '1.0.0' }
  const finding = (claimClass: 'local' | 'whole-graph', move: string): StoredFinding => ({
    claim_class: claimClass,
    evidence: [{ tool: 'analysis_graph', action: 'routes', move, params: {} }],
    rests_on: [{ id: 'c-1', kind: 'element' }],
    facts: { 'c-1': factDigests(key, 'm-1', 'c-1', f()) },
    model_fingerprint: fp,
  })
  const now = (facts: ElementFacts | null, fingerprint = fp, k: Buffer | null = key) => ({ modelId: 'm-1', facts: new Map([['c-1', facts]]), fingerprint, key: k })

  it('classes moves 5, 6 and 8 as local, every other move as whole-graph, and no query as local', () => {
    expect(claimClassOf(['5', '6 live exposures'])).toBe('local')
    expect(claimClassOf(['5', '1'])).toBe('whole-graph')
    expect(claimClassOf(['move?'])).toBe('whole-graph')
    expect(claimClassOf([])).toBe('local')
    expect(moveNumber(' 7 jewel data')).toBe(7)
  })

  it('reads the four states, and the engine and no-key cases, for each claim class', () => {
    for (const cls of ['local', 'whole-graph'] as const) {
      const fin = finding(cls, cls === 'local' ? '5' : '1')
      expect(freshnessOf(fin, now(f())), cls).toEqual({ state: 'unchanged' })
      expect(freshnessOf(fin, now(f({ controls: 'c2' }))), cls).toEqual({ state: 'facts_changed', changes: [{ element: 'c-1', category: 'controls' }] })
      expect(freshnessOf(fin, now(null)), cls).toEqual({ state: 'evidence_removed' })
      expect(freshnessOf(fin, now(f(), fp, null)), cls).toEqual({ state: 'cant_tell' })
      expect(freshnessOf({ ...fin, facts: null }, now(f())), cls).toEqual({ state: 'cant_tell' })
    }
  })

  it('raises structure and engine changes for whole-graph claims only', () => {
    const local = finding('local', '5')
    const whole = finding('whole-graph', '1')
    const moved = { ...fp, rg1: 'rg1:bbb' }
    expect(freshnessOf(whole, now(f(), moved))).toEqual({ state: 'structure_changed' })
    expect(freshnessOf(local, now(f(), moved))).toEqual({ state: 'unchanged' })
    expect(freshnessOf(whole, now(f(), { ...fp, contract: 2 }))).toEqual({ state: 'engine_changed' })
    expect(freshnessOf(whole, now(f(), { ...fp, module_version: '1.0.1' }))).toEqual({ state: 'engine_changed' })
    expect(freshnessOf(local, now(f(), { ...fp, contract: 2 }))).toEqual({ state: 'unchanged' })
    expect(freshnessOf(whole, { ...now(f()), fingerprint: null })).toEqual({ state: 'cant_tell' })
  })

  it('reports an exposures change only for a finding whose evidence cites exposures (moves 5, 6, 8)', () => {
    const changed = now(f({ exposures: 'e2' }))
    expect(freshnessOf(finding('local', '6'), changed)).toEqual({ state: 'facts_changed', changes: [{ element: 'c-1', category: 'exposures' }] })
    expect(freshnessOf(finding('whole-graph', '4'), changed)).toEqual({ state: 'unchanged' })
  })
})
