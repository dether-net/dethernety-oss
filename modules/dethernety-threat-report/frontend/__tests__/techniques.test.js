import { describe, expect, it } from 'vitest'
import { groupTechniques, isGap, matchesTechnique, newTechniquesState, techniqueRows } from '../lib/techniques.js'
import { attackUrl, firstParagraph, plainDescription } from '../lib/mitreText.js'

const ACCESS = { id: 'TA0001', name: 'Initial Access', order: 3 }
const CREDS = { id: 'TA0006', name: 'Credential Access', order: 9 }
const finding = (id, score, over = {}) => ({ id, name: `Exposure ${id}`, score, dispositionKind: null, ...over })
const tier = (kind, fn, controlIds) => ({ tier: kind, function: fn, countermeasureIds: controlIds.map((c) => `cm-${c}`), controlIds })
const element = (id, type, findings, controls = []) => ({ id, name: id.toUpperCase(), type, findings, supportingControls: controls.map((c) => ({ id: c, name: `Control ${c}` })) })
/** One exposure's facts: techniques as { T1078: [tiers] }. */
const facts = (exposureId, elementId, elementKind, techniques) => ({
  exposureId,
  elementId,
  elementKind,
  soft: Object.keys(techniques).length === 0,
  techniques: Object.entries(techniques).map(([techniqueId, tiers]) => ({ techniqueId, tactics: techniqueId.startsWith('T1078') ? [ACCESS, CREDS] : [CREDS], covered: tiers.length > 0, tiers })),
})
const coverage = (exposures) => ({ exposures, techniques: { T1078: { name: 'Valid Accounts', description: 'd' }, 'T1078.004': { name: 'Cloud Accounts', description: null } }, meta: {} })
const graph = { components: [], boundaries: [], flows: [], dataNodes: [] }
const PREVENTS = tier('DIRECT', 'PREVENT', ['k1'])
const NOTICES = tier('INDIRECT_MITIGATION', 'DETECT', ['k1'])
const LOOSE = tier('INDIRECT_D3FEND', 'PREVENT', ['k1'])

/** The state of one technique on elements that have the given links. */
const stateWith = (...tiersPerElement) =>
  techniqueRows(
    coverage(tiersPerElement.map((tiers, i) => facts(`x${i}`, `c${i}`, 'Component', { T1078: tiers }))),
    tiersPerElement.map((_, i) => element(`c${i}`, 'Component', [finding(`x${i}`, 9)])),
    graph,
  ).rows[0].state

describe('techniqueRows', () => {
  it('judges a technique by its worst element', () => {
    expect(stateWith([], [])).toBe('none')
    expect(stateWith([PREVENTS], [])).toBe('some')
    expect(stateWith([PREVENTS], [NOTICES])).toBe('notices')
    expect(stateWith([PREVENTS], [LOOSE])).toBe('loose')
    expect(stateWith([PREVENTS], [NOTICES, PREVENTS])).toBe('prevents')
  })

  it('never reads an inferred link as prevention', () => {
    expect(stateWith([LOOSE])).toBe('loose')
    expect(stateWith([LOOSE, NOTICES])).toBe('notices')
  })

  it('lists data items without judging them', () => {
    const only = techniqueRows(coverage([facts('x', 'd', 'Data', { T1078: [] })]), [element('d', 'Data', [finding('x', 9)])], graph).rows[0]
    expect(only.state).toBe('data')
    const both = techniqueRows(
      coverage([facts('x', 'd', 'Data', { T1078: [] }), facts('y', 'c', 'Component', { T1078: [PREVENTS] })]),
      [element('d', 'Data', [finding('x', 9)]), element('c', 'Component', [finding('y', 5)], ['k1'])],
      graph,
    ).rows[0]
    expect(both).toMatchObject({ state: 'prevents', judged: 1, held: 1, exposureCount: 2, band: 'critical' })
    expect(both.elements.map((e) => e.name)).toEqual(['C', 'D'])
  })

  it('counts what it leaves out, and leaves nothing out unsaid', () => {
    const hidden = { ...graph, flows: [{ id: 'f', hiddenEdge: true }] }
    const result = techniqueRows(
      coverage([
        facts('open', 'c', 'Component', { T1078: [] }),
        facts('aside', 'c', 'Component', { T1078: [] }),
        facts('affirmed', 'c', 'Component', { T1078: [] }),
        facts('soft', 'c', 'Component', {}),
        facts('unknown', 'c', 'Component', { T1078: [] }),
      ]),
      [element('c', 'Component', [finding('open', 9), finding('aside', 9, { dispositionKind: 'WAIVED' }), finding('affirmed', 4, { dispositionKind: 'AFFIRMED' }), finding('soft', 9)])],
      hidden,
    )
    expect(result).toMatchObject({ aside: 1, unmapped: 1, newer: 1, inferred: 0 })
    expect(result.rows[0].exposureCount).toBe(2)
  })

  it('names the controls that stand somewhere but are linked to nothing', () => {
    const { unlinked, rows } = techniqueRows(
      coverage([facts('x', 'c', 'Component', { T1078: [PREVENTS, LOOSE] })]),
      [element('c', 'Component', [finding('x', 9)], ['k1', 'k2']), element('d', 'Data', [], ['k3'])],
      graph,
    )
    expect(unlinked).toEqual([{ id: 'k2', name: 'Control k2', elements: [{ id: 'c', name: 'C' }] }])
    expect(rows[0].controls).toEqual([{ id: 'k1', name: 'Control k1', link: 'DIRECT', prevents: true, notices: false, elements: ['C'] }])
  })

  it('names a sub-technique with its parent', () => {
    const cov = coverage([facts('x', 'c', 'Component', { 'T1078.004': [] })])
    const ledger = [element('c', 'Component', [finding('x', 9)])]
    expect(techniqueRows(cov, ledger, graph).rows[0].name).toBe('Valid Accounts: Cloud Accounts')
    const notes = new Map([['T1078.004', { parentName: 'From ATT&CK', mitigations: [{ id: 'M1055', name: 'Do Not Mitigate' }, { id: 'M1032', name: 'MFA' }] }]])
    expect(techniqueRows(cov, ledger, graph, notes).rows[0]).toMatchObject({ name: 'From ATT&CK: Cloud Accounts', mitigations: [{ id: 'M1032', name: 'MFA' }] })
  })

  it('tells unread notes from a technique without mitigations', () => {
    const cov = coverage([facts('x', 'c', 'Component', { T1078: [] })])
    const ledger = [element('c', 'Component', [finding('x', 9)])]
    expect(techniqueRows(cov, ledger, graph, null).rows[0].mitigations).toBeNull()
    expect(techniqueRows(cov, ledger, graph, new Map()).rows[0].mitigations).toBeNull()
    expect(techniqueRows(cov, ledger, graph, new Map([['T1078', { mitigations: [] }]])).rows[0].mitigations).toEqual([])
  })
})

describe('groups and filters', () => {
  const mfa = { id: 'M1032', name: 'Multi-factor Authentication' }
  const notes = new Map([['T1110', { mitigations: [] }], ['T1078', { mitigations: [mfa, { id: 'M1047', name: 'Audit' }] }], ['T1552', { mitigations: [mfa] }]])
  const { rows, tactics } = techniqueRows(
    coverage([
      facts('a', 'c1', 'Component', { T1078: [PREVENTS] }),
      facts('b', 'c2', 'Component', { T1552: [], T1110: [] }),
    ]),
    [element('c1', 'Component', [finding('a', 9)], ['k1']), element('c2', 'Component', [finding('b', 5)])],
    graph,
    notes,
  )

  it('puts the largest gap first, whatever the severity', () => {
    expect(groupTechniques(rows, 'state', tactics).map((g) => [g.key, g.rows.map((r) => r.id)])).toEqual([['none', ['T1110', 'T1552']], ['prevents', ['T1078']]])
  })

  it('stands a technique under each of its tactics, in ATT&CK order', () => {
    expect(groupTechniques(rows, 'tactic', tactics).map((g) => [g.title, g.rows.length])).toEqual([['Initial Access', 1], ['Credential Access', 3]])
  })

  it('orders what helps by the number of techniques, and keeps those without any', () => {
    expect(groupTechniques(rows, 'help', tactics).map((g) => [g.key, g.rows.length, g.elements])).toEqual([['M1032', 2, 2], ['M1047', 1, 1], ['no-help', 1, 1]])
  })

  it('finds by technique, element, control and mitigation', () => {
    const found = (over) => rows.filter((r) => matchesTechnique(r, { ...newTechniquesState(), ...over })).map((r) => r.id)
    expect(found({ search: 'valid' })).toEqual(['T1078'])
    expect(found({ search: 'c2 t15' })).toEqual(['T1552'])
    expect(found({ search: 'control k1' })).toEqual(['T1078'])
    expect(found({ search: 'audit' })).toEqual(['T1078'])
    expect(found({ tactics: ['TA0001'] })).toEqual(['T1078'])
    expect(found({ gaps: true })).toEqual(rows.filter(isGap).map((r) => r.id))
  })
})

describe('MITRE texts', () => {
  it('reads as plain text', () => {
    expect(plainDescription('Use [Valid Accounts](https://x.y/z) here (Citation: Some Source). <code>a</code>  b')).toBe('Use Valid Accounts here. a b')
    expect(plainDescription('<scr<b>ipt>x')).not.toMatch(/<\/?[a-z]/i)
    expect(plainDescription(null)).toBe('')
  })

  it('gives the first paragraph, which the data ends with two spaces or an empty line', () => {
    expect(firstParagraph('Adversaries may forge tokens.(Citation: A) They do.  Then more. ')).toBe('Adversaries may forge tokens. They do.')
    expect(firstParagraph('They may forge tokens.(Citation: A)  Then more.')).toBe('They may forge tokens.')
    expect(firstParagraph('One.\n\nTwo.')).toBe('One.')
    // Two spaces inside a sentence end nothing.
    expect(firstParagraph('Found in files (e.g. [Registry](https://x.org)),  or in keys.  Then more.')).toBe('Found in files (e.g. Registry), or in keys.')
    expect(firstParagraph(undefined)).toBe('')
  })

  it('links only an ATT&CK technique', () => {
    expect(attackUrl('T1078.004')).toBe('https://attack.mitre.org/techniques/T1078/004')
    expect(attackUrl('T1078')).toBe('https://attack.mitre.org/techniques/T1078')
    expect(attackUrl('javascript:alert(1)')).toBeNull()
  })
})
