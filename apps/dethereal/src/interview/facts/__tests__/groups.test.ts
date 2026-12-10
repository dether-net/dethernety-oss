import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { factModel, type FactClass } from '../model-view.js'
import { base32, foldGroupName, groupElementRefusal, groupId, signInCoverage, type CoverageFact } from '../groups.js'

const classes = new Map<string, FactClass>([
  ['k-user', { name: 'End User', category: 'External Actors' }],
  ['k-ws', { name: 'User Workstation / Endpoint', category: 'User Devices' }],
  ['k-saas', { name: 'Third-Party Service', category: 'External Services' }],
  ['k-app', { name: 'Application Service', category: 'Application Processing' }],
])
const comp = (id: string, type: string, classId: string | null) => ({ id, name: id, type, positionX: 0, positionY: 0, ...(classId ? { classData: { id: classId } } : {}) })
const model = factModel(
  {
    defaultBoundary: {
      id: 'root',
      components: [
        comp('staff', 'EXTERNAL_ENTITY', 'k-user'), comp('partner', 'EXTERNAL_ENTITY', 'k-user'), comp('clinic-pc', 'PROCESS', 'k-ws'),
        comp('saas', 'EXTERNAL_ENTITY', 'k-saas'), comp('bare', 'EXTERNAL_ENTITY', null), comp('app', 'PROCESS', 'k-app'), comp('batch', 'PROCESS', 'k-app'),
      ],
    },
  },
  [
    { id: 'f1', source: { id: 'staff' }, target: { id: 'app' } },
    { id: 'f2', source: { id: 'partner' }, target: { id: 'app' } },
    { id: 'f3', source: { id: 'saas' }, target: { id: 'app' } },
    { id: 'f4', source: { id: 'app' }, target: { id: 'clinic-pc' } },
  ],
  classes,
)

describe('a group\'s elements', () => {
  it('are people or their devices by the class category; a service or an unclassed element never', () => {
    expect(groupElementRefusal(model, 'staff')).toBeNull()
    expect(groupElementRefusal(model, 'clinic-pc')).toBeNull()
    expect(groupElementRefusal(model, 'saas')).toBe('group_element_service')
    expect(groupElementRefusal(model, 'bare')).toBe('group_element_unclassed')
    expect(groupElementRefusal(model, 'app')).toBe('group_element_not_people')
    expect(groupElementRefusal(model, 'nope')).toBe('unknown_element')
  })

  it('read with a category the files lack taken from the class cache, never over one they hold', () => {
    // As the platform's export writes class data: no category.
    const exported = (id: string, classId: string, category?: string) => ({ ...comp(id, 'EXTERNAL_ENTITY', null), classData: { id: classId, name: id, ...(category ? { category } : {}) } })
    const structure = { defaultBoundary: { id: 'root', components: [exported('staff', 'k-user'), exported('saas', 'k-saas', 'External Services')] } }
    expect(groupElementRefusal(factModel(structure, []), 'staff')).toBe('group_element_unclassed')
    const cached = new Map([['k-user', 'External Actors'], ['k-saas', 'External Actors']])
    const m = factModel(structure, [], undefined, [], cached)
    expect(groupElementRefusal(m, 'staff')).toBeNull()
    expect(groupElementRefusal(m, 'saas')).toBe('group_element_service')
  })

  it('the same name is the same group', () => {
    expect(groupId('  Staff  Members ')).toBe(groupId('staff members'))
    expect(groupId('Staff')).not.toBe(groupId('Customers'))
    expect(groupId('Staff')).toMatch(/^g_[a-z2-7]{12}$/)
    expect(foldGroupName(`A${String.fromCodePoint(0x301)} b`)).toBe(`${String.fromCodePoint(0xe1)} b`)
    expect(base32(createHash('sha256').update('').digest()).slice(0, 8)).toBe('4oymiquy')
  })
})

describe('signInCoverage', () => {
  const groups = [{ id: 'g-staff', elements: ['staff'] }, { id: 'g-partner', elements: ['partner'] }]
  const fact = (id: string, group: string, extra: Partial<CoverageFact> = {}): CoverageFact => ({ id, kind: 'sign_in', state: 'confirmed', certainty: 'seen', user_groups: [group], confirmed: [{ elementId: 'app' }], ...extra })

  it('covers an element only when every group whose people reach it is covered once', () => {
    expect(signInCoverage(model, groups, [fact('f-s', 'g-staff')], 'app')).toEqual({ covered: false, groups: { 'g-partner': null, 'g-staff': 'f-s' }, reason: 'not_covered' })
    expect(signInCoverage(model, groups, [fact('f-s', 'g-staff'), fact('f-p', 'g-partner')], 'app')).toEqual({ covered: true, groups: { 'g-partner': 'f-p', 'g-staff': 'f-s' } })
  })

  it('is never covered with no people flow, an ungrouped actor, or two facts for one group', () => {
    expect(signInCoverage(model, groups, [], 'batch')).toMatchObject({ covered: false, reason: 'no_user_flow' })
    // The flow runs from the app to the workstation: not the workstation's people reaching the app.
    expect(signInCoverage(model, [...groups, { id: 'g-clinic', elements: ['clinic-pc'] }], [], 'clinic-pc')).toMatchObject({ covered: false, reason: 'no_user_flow' })
    expect(signInCoverage(model, [{ id: 'g-staff', elements: ['staff'] }], [fact('f-s', 'g-staff')], 'app')).toMatchObject({ covered: false, reason: 'ungrouped_actor' })
    expect(signInCoverage(model, groups, [fact('f-s', 'g-staff'), fact('f-s2', 'g-staff'), fact('f-p', 'g-partner')], 'app')).toMatchObject({ covered: false, reason: 'conflict' })
  })

  it('is never covered when an outside party reaching it can\'t be told apart as people or a service', () => {
    const m = factModel(
      { defaultBoundary: { id: 'root', components: [comp('staff', 'EXTERNAL_ENTITY', 'k-user'), comp('anon', 'EXTERNAL_ENTITY', null), comp('app', 'PROCESS', 'k-app')] } },
      [{ id: 'f1', source: { id: 'staff' }, target: { id: 'app' } }, { id: 'f2', source: { id: 'anon' }, target: { id: 'app' } }],
      classes,
    )
    expect(signInCoverage(m, [{ id: 'g-staff', elements: ['staff'] }], [fact('f-s', 'g-staff')], 'app')).toMatchObject({ covered: false, reason: 'unclassed_actor' })
  })

  it('keeps a prototype-named group as a key, and counts a demoted fact toward a conflict', () => {
    const proto = [{ id: 'g-staff', elements: ['staff'] }, { id: '__proto__', elements: ['partner'] }]
    const r = signInCoverage(model, proto, [fact('f-s', 'g-staff')], 'app')
    expect(r).toMatchObject({ covered: false, reason: 'not_covered' })
    expect(Object.keys(r.groups).sort()).toEqual(['__proto__', 'g-staff'])
    expect(signInCoverage(model, groups, [fact('f-s', 'g-staff'), fact('f-old', 'g-staff', { state: 'demoted' }), fact('f-p', 'g-partner')], 'app')).toMatchObject({ covered: false, reason: 'conflict' })
  })

  it('counts only a confirmed, seen, live fact that names the element', () => {
    for (const extra of [{ certainty: 'told' }, { certainty: 'hedged' }, { certainty: undefined }, { state: 'retracted' }, { state: 'demoted' }, { confirmed: [] }, { kind: 'transit' }]) {
      expect(signInCoverage(model, groups, [fact('f-s', 'g-staff', extra as Partial<CoverageFact>), fact('f-p', 'g-partner')], 'app').covered, JSON.stringify(extra)).toBe(false)
    }
    expect(signInCoverage(model, groups, [fact('f-s', 'g-staff', { confirmed: ['app'] }), fact('f-p', 'g-partner')], 'app').covered).toBe(true)
  })
})
