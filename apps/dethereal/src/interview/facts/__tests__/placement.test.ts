/**
 * Where a fact's control is attached: the placement table row by row, the boundary rule, and what is never placed.
 */
import { describe, expect, it } from 'vitest'
import type { Fact } from '../../record/schema.js'
import { factModel, type FactClass } from '../model-view.js'
import { place } from '../placement.js'

const classes = new Map<string, FactClass>([
  ['k-user', { name: 'End User', category: 'External Actors' }],
  ['k-app', { name: 'Application Service', category: 'Application Processing' }],
  ['k-db', { name: 'Relational Database', category: 'Data Storage' }],
])
const comp = (id: string, type: string, classId: string | null) => ({ id, name: id, type, positionX: 0, positionY: 0, ...(classId ? { classData: { id: classId } } : {}) })
const structure = {
  defaultBoundary: {
    id: 'root',
    components: [comp('staff', 'EXTERNAL_ENTITY', 'k-user')],
    boundaries: [
      { id: 'web', components: [comp('web-1', 'PROCESS', 'k-app'), comp('web-2', 'PROCESS', 'k-app')] },
      { id: 'data', components: [comp('db', 'STORE', 'k-db'), comp('worker', 'PROCESS', 'k-app')], boundaries: [{ id: 'vault', components: [comp('keys', 'STORE', 'k-db')] }] },
    ],
  },
}
const flows = [
  { id: 'f-in', source: { id: 'staff' }, target: { id: 'web-1' } },
  { id: 'f-web', source: { id: 'web-1' }, target: { id: 'web-2' } },
  { id: 'f-db', source: { id: 'web-2' }, target: { id: 'db' } },
]
const model = factModel(structure, flows, classes)

const fact = (kind: Fact['kind'], confirmed: string[], over: Partial<Fact> = {}): Fact => ({
  id: 'f-1', kind, words: 'w', certainty: 'seen', state: 'confirmed',
  confirmed: confirmed.map((elementId) => ({ elementId, how: 'named' as const })), shown: [], exceptions: [], likely_different: [], ...over,
})
const cls = (name: string, category: string): FactClass => ({ name, category })
const FIREWALL = cls('Firewall Policy', 'Network Security')

describe('placement, row by row', () => {
  it('encryption in transit: the confirmed flows, per hop', () => {
    expect(place({ fact: fact('transit', ['f-web', 'f-db', 'web-1']), controlClass: cls('Encryption in Transit', 'Data Security'), model })).toEqual({ row: 'transit', elements: ['f-db', 'f-web'] })
  })

  it('encryption at rest: the confirmed stores', () => {
    const enc = cls('Encryption at Rest', 'Data Security')
    expect(place({ fact: fact('at_rest', ['db', 'web-1']), controlClass: enc, model })).toEqual({ row: 'at_rest', elements: ['db'] })
    expect(place({ fact: fact('at_rest', ['web-1']), controlClass: enc, model })).toEqual({ notPlaced: 'nothing_to_place' })
  })

  it('a web application firewall: the confirmed elements an outside flow reaches, else the named place', () => {
    const waf = cls('Web Application Firewall Rules', 'Application Security')
    expect(place({ fact: fact('mechanism', ['web-1', 'web-2']), controlClass: waf, model })).toEqual({ row: 'entry', elements: ['web-1'] })
    expect(place({ fact: fact('mechanism', ['web-2'], { enforcing_place: 'web-2' }), controlClass: waf, model })).toEqual({ row: 'entry', elements: ['web-2'] })
    // Through a reach fact as well.
    expect(place({ fact: fact('reach', ['web-1']), controlClass: waf, model })).toEqual({ row: 'entry', elements: ['web-1'] })
  })

  it('never falls back to a named place the person excepted, holds different, that is outside, or that is not in the model', () => {
    const waf = cls('Web Application Firewall Rules', 'Application Security')
    for (const over of [
      { enforcing_place: 'db', likely_different: ['db'] },
      { enforcing_place: 'db', exceptions: [{ elementId: 'DB', words: 'not that' }] },
      { enforcing_place: 'staff' },
      { enforcing_place: 'gone' },
    ] as Array<Partial<Fact>>) {
      expect(place({ fact: fact('mechanism', ['web-2'], over), controlClass: waf, model }), JSON.stringify(over)).toEqual({ notPlaced: 'nothing_to_place' })
    }
  })

  it('a firewall: the boundary whose direct parts are exactly the confirmed set, else the elements', () => {
    expect(place({ fact: fact('reach', ['web-1', 'web-2']), controlClass: FIREWALL, model })).toEqual({ row: 'segment', elements: ['web'] })
    expect(place({ fact: fact('reach', ['web-1']), controlClass: FIREWALL, model })).toEqual({ row: 'segment', elements: ['web-1'] })
  })

  it('identity: the confirmed elements every user group reaching them has covered by this fact', () => {
    const mfa = cls('Multi-Factor Authentication', 'Access Control')
    const groups = [{ id: 'g-staff', elements: ['staff'] }]
    const signIn = fact('sign_in', ['web-1', 'web-2'], { user_groups: ['g-staff'] })
    // web-1 takes the staff's flow and this fact covers it; web-2 takes no user's flow.
    expect(place({ fact: signIn, controlClass: mfa, model, groups, facts: [signIn] })).toEqual({ row: 'identity', elements: ['web-1'] })
    // No groups or facts given: nothing is covered.
    expect(place({ fact: signIn, controlClass: mfa, model })).toEqual({ notPlaced: 'nothing_to_place' })
  })

  it('identity never places one fact\'s control on another fact\'s word', () => {
    const two = factModel({ defaultBoundary: { id: 'root', components: [comp('staff', 'EXTERNAL_ENTITY', 'k-user'), comp('customer', 'EXTERNAL_ENTITY', 'k-user'), comp('portal', 'PROCESS', 'k-app')] } }, [
      { id: 'f1', source: { id: 'staff' }, target: { id: 'portal' } },
      { id: 'f2', source: { id: 'customer' }, target: { id: 'portal' } },
    ], classes)
    const groups = [{ id: 'g-staff', elements: ['staff'] }, { id: 'g-cust', elements: ['customer'] }]
    const staffMfa = { ...fact('sign_in', ['portal'], { user_groups: ['g-staff'] }), id: 'f-staff' }
    const custPassword = { ...fact('sign_in', ['portal'], { user_groups: ['g-cust'] }), id: 'f-cust' }
    // Both groups covered, but the customers by the other fact: the staff's MFA is not placed on the portal.
    expect(place({ fact: staffMfa, controlClass: cls('Multi-Factor Authentication', 'Access Control'), model: two, groups, facts: [staffMfa, custPassword] })).toEqual({ notPlaced: 'nothing_to_place' })
  })

  it('a service identity: its confirmed flows and parts', () => {
    expect(place({ fact: fact('service_identity', ['f-db', 'web-2']), controlClass: cls('Identity & Access Management', 'Access Control'), model })).toEqual({ row: 'identity', elements: ['f-db', 'web-2'] })
  })

  it('an access control stated any other way, a missing-control marker: no row', () => {
    for (const kind of ['mechanism', 'reach'] as const) {
      expect(place({ fact: fact(kind, ['web-1']), controlClass: cls('Privileged Access Management', 'Access Control'), model }), kind).toEqual({ notPlaced: 'no_row' })
    }
    expect(place({ fact: fact('reach', ['web-1']), controlClass: cls('Missing Security Control', 'Security Control'), model })).toEqual({ notPlaced: 'no_row' })
  })

  it('detection: as a firewall; network access control: as a firewall', () => {
    expect(place({ fact: fact('logging', ['web-1', 'web-2']), controlClass: cls('Security Event Correlation', 'Detection'), model })).toEqual({ row: 'watch', elements: ['web'] })
    expect(place({ fact: fact('mechanism', ['web-1', 'web-2']), controlClass: cls('Network Access Control', 'Control Mechanisms'), model })).toEqual({ row: 'segment', elements: ['web'] })
  })

  it('names are matched as whole words: a dispatcher is not patch management', () => {
    expect(place({ fact: fact('logging', ['web-1', 'web-2']), controlClass: cls('Dispatcher Audit', 'Detection'), model })).toEqual({ row: 'watch', elements: ['web'] })
  })

  it('data loss prevention and patch management: no row, so the person is asked', () => {
    expect(place({ fact: fact('mechanism', ['web-1']), controlClass: cls('Data Loss Prevention', 'Data Protection'), model })).toEqual({ notPlaced: 'no_row' })
    expect(place({ fact: fact('mechanism', ['web-1']), controlClass: cls('Centralized Patch Management', 'System Maintenance'), model })).toEqual({ notPlaced: 'no_row' })
  })
})

describe('the boundary rule', () => {
  it('refuses a boundary holding a nested boundary, or with a flow in scope, or short of all its parts', () => {
    // data holds the vault: never the boundary, even with all its components confirmed.
    expect(place({ fact: fact('reach', ['db', 'worker']), controlClass: FIREWALL, model })).toEqual({ row: 'segment', elements: ['db', 'worker'] })
    // A flow in the confirmed set keeps the control on the elements.
    expect(place({ fact: fact('reach', ['web-1', 'web-2', 'f-web']), controlClass: FIREWALL, model })).toEqual({ row: 'segment', elements: ['web-1', 'web-2'] })
  })

  it('never places an excepted or a likely-different element, nor a boundary one of them is part of', () => {
    const f = fact('reach', ['web-1', 'web-2'], { exceptions: [{ elementId: 'web-2', words: 'not that one' }] })
    expect(place({ fact: f, controlClass: FIREWALL, model })).toEqual({ row: 'segment', elements: ['web-1'] })
    const g = fact('reach', ['web-1', 'web-2'], { likely_different: ['web-1'] })
    expect(place({ fact: g, controlClass: FIREWALL, model })).toEqual({ row: 'segment', elements: ['web-2'] })
  })

  it('never takes the root: in a flat model with every part confirmed, the elements', () => {
    const flat = factModel({ defaultBoundary: { id: 'root', components: [comp('a', 'PROCESS', 'k-app'), comp('b', 'PROCESS', 'k-app')] } }, [], classes)
    expect(place({ fact: fact('reach', ['a', 'b']), controlClass: FIREWALL, model: flat })).toEqual({ row: 'segment', elements: ['a', 'b'] })
    expect(place({ fact: fact('reach', ['a']), controlClass: FIREWALL, model: flat })).toEqual({ row: 'segment', elements: ['a'] })
  })
})

describe('what is never placed', () => {
  it('a fact told, hedged, open, demoted or in quarantine', () => {
    for (const over of [{ certainty: 'told' }, { certainty: 'hedged' }, { state: 'open' }, { state: 'demoted' }, { quarantined: true }] as Array<Partial<Fact>>) {
      expect(place({ fact: fact('reach', ['web-1'], over), controlClass: FIREWALL, model }), JSON.stringify(over)).toEqual({ notPlaced: 'not_confirmed' })
    }
  })

  it('a model that can\'t be read exactly', () => {
    const bad = factModel({ defaultBoundary: { id: 'root', components: [comp('a', 'PROCESS', 'k-app'), comp('a', 'PROCESS', 'k-app')] } }, [], classes)
    expect(place({ fact: fact('reach', ['a']), controlClass: FIREWALL, model: bad })).toEqual({ notPlaced: 'model_unreadable' })
  })

  it('a row whose elements the fact did not confirm', () => {
    expect(place({ fact: fact('transit', ['web-1']), controlClass: cls('Encryption in Transit', 'Data Security'), model })).toEqual({ notPlaced: 'nothing_to_place' })
  })
})
