import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyRecord, serializeRecord, validateRecord, type Fact, type FactControl, type InterviewRecord } from '../../record/schema.js'
import { factCovers } from '../../coverage-table/types.js'
import { groupId } from '../groups.js'
import { factModel } from '../model-view.js'
import { applyFactOps, factElementName, factId, listFacts, recheckCarried, refreshControls, SHOWN_MAX, type FactOpsInput, type FactOpsResult } from '../ops.js'

// Staff and customers reach an app tier through an ingress; staff also sign in at an identity provider the admin app
// uses. The class data is read from each component's `classData`, as the change set writes it.
const cls = (name: string, category?: string) => ({ id: `k-${name.toLowerCase().replace(/\W+/g, '-')}`, name, ...(category ? { category } : {}) })
const BROWSER = cls('Web Browser', 'Client Devices')
const ADMIN = cls('Administrator', 'External Actors')
const SAAS = cls('Third-Party Service', 'External Services')
const APP = cls('Application Service', 'Application Processing')
const LB = cls('Load Balancer', 'Network')
const DB = cls('Relational Database', 'Data Storage')
const IDP = cls('Identity Provider', 'Identity & Access')
const comp = (id: string, type: string, classData: object | null, name = id) => ({ id, name, type, positionX: 0, positionY: 0, ...(classData ? { classData } : {}) })
const flow = (id: string, source: string, target: string) => ({ id, name: id, source: { id: source }, target: { id: target } })

function shop(extra: { components?: unknown[]; flows?: unknown[]; drop?: string[] } = {}) {
  const drop = new Set(extra.drop ?? [])
  const app = [
    comp('web', 'PROCESS', APP, 'Web app'), comp('admin', 'PROCESS', APP, 'Admin app'), comp('db', 'STORE', DB, 'Orders DB'),
    comp('cache', 'STORE', cls('In-Memory Store', 'Data Storage'), 'Session cache'), comp('export', 'STORE', DB, 'Nightly export'),
    comp('idp', 'PROCESS', IDP, 'Entra'), comp('memdb', 'STORE', { id: 'k-memorydb', name: 'Amazon MemoryDB' }, 'Hot store'),
    ...(extra.components ?? []),
  ].filter((c) => !drop.has((c as { id: string }).id))
  const structure = {
    defaultBoundary: {
      id: 'b-root', name: 'Root',
      components: [comp('customer', 'EXTERNAL_ENTITY', BROWSER, 'Customer'), comp('staff', 'EXTERNAL_ENTITY', ADMIN, 'Staff'), comp('saas', 'EXTERNAL_ENTITY', SAAS, 'Mailer')],
      boundaries: [{ id: 'b-vpc', name: 'VPC', components: [comp('ingress', 'PROCESS', LB, 'Ingress')], boundaries: [{ id: 'b-app', name: 'App tier', components: app }] }],
    },
  }
  const flows = [
    flow('f-cust-ingress', 'customer', 'ingress'), flow('f-staff-ingress', 'staff', 'ingress'), flow('f-ingress-web', 'ingress', 'web'),
    flow('f-ingress-admin', 'ingress', 'admin'), flow('f-staff-admin', 'staff', 'admin'), flow('f-staff-idp', 'staff', 'idp'),
    flow('f-admin-idp', 'admin', 'idp'), flow('f-web-db', 'web', 'db'), flow('f-web-cache', 'web', 'cache'), flow('f-db-export', 'db', 'export'),
    flow('f-web-memdb', 'web', 'memdb'), flow('f-web-saas', 'web', 'saas'), flow('f-admin-db', 'admin', 'db'),
    ...((extra.flows as never[]) ?? []),
  ].filter((f) => !drop.has(f.id))
  return factModel(structure, flows)
}

const model = shop()
const STAFF = groupId('staff')
const withStaff = (): InterviewRecord => ({ ...emptyRecord(), groups: [{ id: STAFF, name: 'staff', elements: ['staff'] }] })

function ok(r: FactOpsResult): Extract<FactOpsResult, { ok: true }> {
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  // Every record that comes out is one the record's parse takes.
  validateRecord(JSON.parse(JSON.stringify(r.record)))
  return r
}
const codes = (r: FactOpsResult) => (r.ok ? [] : r.errors.map((e) => e.code))
// Each call is a turn of its own, unless a test names the turn.
let turns = 0
const run = (record: InterviewRecord, input: Omit<FactOpsInput, 'turnId'> & { turnId?: string }, m = model) => applyFactOps(record, m, { turnId: `t-auto-${++turns}`, ...input })
const fact = (r: InterviewRecord, id: string): Fact => r.facts!.find((f) => f.id === id)!
const confirmedIds = (f: Fact) => f.confirmed.map((c) => c.elementId).sort()

/** A record with one created fact, and its id. */
function created(op: Record<string, unknown>, record = withStaff(), m = model, turnId = 't-1'): { record: InterviewRecord; id: string; sayBack: string[] } {
  const r = ok(run(record, { turnId, facts: [{ op: 'create', certainty: 'seen', ...op }] }, m))
  return { record: r.record, id: r.created[0]!.id, sayBack: r.sayBack }
}

describe('create', () => {
  it('splits the fact and shows every clearly covered name', () => {
    const { record, id, sayBack } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const f = fact(record, id)
    expect(f).toMatchObject({ state: 'open', confirmed: [], shown: ['db'] })
    // The cache, the copy and the store with no class category are likely different.
    expect([...f.likely_different].sort()).toEqual(['cache', 'export', 'memdb'])
    expect(sayBack.join('\n')).toContain('covers: Orders DB')
    expect(sayBack.join('\n')).toContain('likely different:')
  })

  it('carries a seen fact with a place onto its clearly covered set at once', () => {
    const { record, id, sayBack } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    const f = fact(record, id)
    expect(f.confirmed).toEqual([{ elementId: 'admin', how: 'carried' }])
    expect(f.state).toBe('confirmed')
    expect(sayBack.join('\n')).toContain('carried by its place: Admin app')
  })

  it('carries nothing for a told or hedged fact, and keeps the owner only on told', () => {
    const told = created({ kind: 'sign_in', words: 'MFA for everyone', certainty: 'told', owner: 'group IT', user_groups: [STAFF], enforcing_place: 'idp' })
    expect(fact(told.record, told.id)).toMatchObject({ state: 'open', confirmed: [], owner: 'group IT' })
    const hedged = created({ kind: 'at_rest', words: 'probably encrypted', certainty: 'hedged', enforcing_place: 'db' })
    expect(fact(hedged.record, hedged.id).confirmed).toEqual([])
    expect(codes(run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', words: 'x', certainty: 'seen', owner: 'IT' }] }))).toEqual(['owner_only_for_told'])
    expect(codes(run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', words: 'x', certainty: 'told', owner: 'ann@example.org' }] }))).toEqual(['words_invalid'])
  })

  it('checks the kind\'s own inputs', () => {
    const one = (op: Record<string, unknown>) => codes(run(withStaff(), { facts: [{ op: 'create', certainty: 'seen', words: 'w', ...op }] }))
    expect(one({ kind: 'sign_in' })).toEqual(['sign_in_needs_group'])
    expect(one({ kind: 'sign_in', user_groups: ['g_nope'] })).toEqual(['unknown_group'])
    expect(one({ kind: 'service_identity', user_groups: [STAFF] })).toEqual(['groups_only_for_sign_in'])
    expect(one({ kind: 'at_rest', hop_buckets: ['internal'] })).toEqual(['buckets_only_for_transit'])
    expect(one({ kind: 'transit', hop_buckets: ['sideways'] })).toEqual(['buckets_invalid'])
    expect(one({ kind: 'nope' })).toEqual(['kind_invalid'])
    expect(one({ kind: 'at_rest', certainty: 'sure' })).toEqual(['certainty_invalid'])
    expect(one({ kind: 'at_rest', enforcing_place: 'gone' })).toEqual(['place_not_in_model'])
    expect(one({ kind: 'at_rest', enforcing_place: 'b-app' })).toEqual(['place_wrong_kind'])
  })

  it('stores a transit fact\'s hops, and says its buckets back', () => {
    const { record, id, sayBack } = created({ kind: 'transit', words: 'tls inside', hop_buckets: ['internal', 'crossing'] })
    expect(fact(record, id).hop_buckets).toEqual(['internal', 'crossing'])
    expect(sayBack.join('\n')).toMatch(/hops: internal \d+, crossing \d+, outside \d+/)
  })

  it('never shows, carries or confirms an element the same turn\'s change set added', () => {
    const r = ok(run(withStaff(), { turnId: 't-1', facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }, { op: 'confirm', id: factId('t-1', 0, 0), clearly_covered: true }], newElements: new Set(['db']) }))
    const f = fact(r.record, r.created[0]!.id)
    expect(f.shown).toEqual([])
    expect(f.confirmed).toEqual([])
  })
})

describe('the bulk "yes"', () => {
  it('confirms exactly what was shown and is still clearly covered, minus the exceptions', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const r = ok(run(record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }))
    expect(fact(r.record, id).confirmed).toEqual([{ elementId: 'db', how: 'bulk' }])
    expect(r.sayBack.join('\n')).toContain('confirmed')
  })

  it('never reaches an element not shown, even when the split covers it now', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const grown = shop({ components: [comp('db2', 'STORE', DB, 'Audit DB')] })
    const r = ok(run(record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }, grown))
    expect(confirmedIds(fact(r.record, id))).toEqual(['db'])
  })

  it('reaches a likely-different element only by name', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const r = ok(run(record, { facts: [{ op: 'confirm', id, clearly_covered: true, elements: ['cache'] }] }))
    const f = fact(r.record, id)
    expect(f.confirmed).toEqual(expect.arrayContaining([{ elementId: 'db', how: 'bulk' }, { elementId: 'cache', how: 'named' }]))
    expect(f.likely_different).not.toContain('cache')
  })

  it('confirms nothing by a bare yes over the say-back\'s limit: confirm by name, or narrow the fact', () => {
    const many = Array.from({ length: SHOWN_MAX + 1 }, (_, i) => comp(`s${i}`, 'STORE', DB, `Store ${i}`))
    const big = shop({ components: many })
    const { record, id, sayBack } = created({ kind: 'at_rest', words: 'encrypted with kms' }, withStaff(), big)
    expect(fact(record, id).shown).toEqual([])
    expect(sayBack.join('\n')).toContain('too many to list')
    const bare = ok(run(record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }, big))
    expect(fact(bare.record, id).confirmed).toEqual([])
    expect(bare.sayBack.join('\n')).toContain('too many for a bare yes')
    expect(ok(run(record, { facts: [{ op: 'confirm', id, elements: ['s1'] }] }, big)).record.facts![0]!.confirmed).toEqual([{ elementId: 's1', how: 'named' }])
  })

  it('confirms nothing by a bare yes once the parts grew past the limit, even those shown before', () => {
    const few = Array.from({ length: 3 }, (_, i) => comp(`s${i}`, 'STORE', DB, `Store ${i}`))
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' }, withStaff(), shop({ components: few }))
    expect(fact(record, id).shown.length).toBeGreaterThan(0)
    const grown = shop({ components: Array.from({ length: SHOWN_MAX + 1 }, (_, i) => comp(`s${i}`, 'STORE', DB, `Store ${i}`)) })
    const bare = ok(run(record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }, grown))
    expect(fact(bare.record, id).confirmed).toEqual([])
    expect(bare.sayBack.join('\n')).toContain('too many for a bare yes')
  })

  it('refuses an element outside the fact\'s targets, or not in the model', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    expect(codes(run(record, { facts: [{ op: 'confirm', id, elements: ['web'] }] }))).toEqual(['element_not_in_scope'])
    expect(codes(run(record, { facts: [{ op: 'confirm', id, elements: ['nope'] }] }))).toEqual(['unknown_element'])
    expect(codes(run(record, { facts: [{ op: 'confirm', id }] }))).toEqual(['confirm_invalid'])
  })
})

describe('exceptions', () => {
  it('are never re-confirmed by a later "yes", and refuse a named confirm', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const ex = ok(run(record, { facts: [{ op: 'except', id, element: 'db', words: 'the orders db uses its own keys' }] }))
    const again = ok(run(ex.record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }))
    expect(fact(again.record, id).confirmed).toEqual([])
    expect(codes(run(ex.record, { facts: [{ op: 'confirm', id, elements: ['db'] }] }))).toEqual(['element_excepted'])
  })

  it('record the turn they were said in, kept when the exception is said again', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const first = ok(run(record, { turnId: 'turn-x', facts: [{ op: 'except', id, element: 'db', words: 'own keys' }] }))
    expect(fact(first.record, id).exceptions).toEqual([{ elementId: 'db', words: 'own keys', turn: 'turn-x' }])
    const again = ok(run(first.record, { turnId: 'turn-y', facts: [{ op: 'except', id, element: 'db', words: 'its own HSM keys' }] }))
    expect(fact(again.record, id).exceptions).toEqual([{ elementId: 'db', words: 'its own HSM keys', turn: 'turn-x' }])
    expect(again.record.facts_turn).toBe('turn-y')
  })

  it('take an element out of the confirmed set, and keep the words as given', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    const words = 'Die Adminanwendung hat ihre eigene Anmeldung'
    const r = ok(run(record, { facts: [{ op: 'except', id, element: 'admin', words }] }))
    expect(fact(r.record, id)).toMatchObject({ state: 'open', confirmed: [], exceptions: [{ elementId: 'admin', words }] })
  })

  it('carry forward through a correction, which never confirms onto them', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    const ex = ok(run(record, { facts: [{ op: 'except', id, element: 'admin', words: 'own login' }] }))
    const r = ok(run(ex.record, { turnId: 't-2', facts: [{ op: 'correct', id, kind: 'sign_in', words: 'staff sign in through Entra with MFA', certainty: 'seen', user_groups: [STAFF], enforcing_place: 'idp' }] }))
    const next = fact(r.record, r.created[0]!.id)
    expect(next).toMatchObject({ replaces: id, confirmed: [], exceptions: [{ elementId: 'admin', words: 'own login' }] })
    expect(fact(r.record, id)).toMatchObject({ state: 'retracted', confirmed: [], shown: [], likely_different: [] })
    expect(codes(run(r.record, { facts: [{ op: 'confirm', id: next.id, elements: ['admin'] }] }))).toEqual(['element_excepted'])
  })
})

describe('overlapping facts', () => {
  it('refuse a second sign-in fact on an element the first covers for the group; a "yes" skips it', () => {
    const first = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    expect(codes(run(first.record, { turnId: 't-2', facts: [{ op: 'create', kind: 'sign_in', words: 'staff use Okta', certainty: 'seen', user_groups: [STAFF], enforcing_place: 'idp' }] }))).toEqual(['overlaps_fact'])
    const second = created({ kind: 'sign_in', words: 'staff use passwords', user_groups: [STAFF] }, first.record, model, 't-3')
    expect(codes(run(second.record, { facts: [{ op: 'confirm', id: second.id, elements: ['admin'] }] }))).toEqual(['overlaps_fact'])
    const bulk = ok(run(second.record, { facts: [{ op: 'confirm', id: second.id, clearly_covered: true }] }))
    expect(confirmedIds(fact(bulk.record, second.id))).toEqual(['idp', 'ingress'])
    expect(bulk.sayBack.join('\n')).toContain('skipped, another fact covers them: Admin app')
  })
})

describe('two at-rest facts', () => {
  it('refuse confirming a store another at-rest fact covers: the difference is an exception on the first', () => {
    const first = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const confirmed = ok(run(first.record, { facts: [{ op: 'confirm', id: first.id, clearly_covered: true }] })).record
    const second = created({ kind: 'at_rest', words: 'the orders db is not encrypted' }, confirmed, model, 't-9')
    expect(codes(run(second.record, { facts: [{ op: 'confirm', id: second.id, elements: ['db'] }] }))).toEqual(['overlaps_fact'])
  })
})

describe('certainty', () => {
  it('refuses to confirm a told or hedged fact; a correction as seen opens it', () => {
    const told = created({ kind: 'at_rest', words: 'encrypted with kms', certainty: 'told', owner: 'platform team' })
    expect(codes(run(told.record, { facts: [{ op: 'confirm', id: told.id, clearly_covered: true }] }))).toEqual(['fact_not_seen'])
    const hedged = created({ kind: 'at_rest', words: 'maybe encrypted', certainty: 'hedged' })
    expect(codes(run(hedged.record, { facts: [{ op: 'confirm', id: hedged.id, elements: ['db'] }] }))).toEqual(['fact_not_seen'])
    const seen = ok(run(told.record, { turnId: 't-2', facts: [{ op: 'correct', id: told.id, kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }] }))
    const next = seen.created[0]!.id
    expect(fact(ok(run(seen.record, { facts: [{ op: 'confirm', id: next, clearly_covered: true }] })).record, next).confirmed).toHaveLength(1)
  })

  it('writes no value', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    const r = ok(run(record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }))
    expect(r.record.values).toEqual({})
  })
})

describe('the state × op table', () => {
  const base = () => created({ kind: 'at_rest', words: 'encrypted with kms' })
  it('refuses every op on a retracted fact', () => {
    const { record, id } = base()
    const gone = ok(run(record, { facts: [{ op: 'retract', id }] })).record
    for (const op of [{ op: 'confirm', id, clearly_covered: true }, { op: 'except', id, element: 'db', words: 'w' }, { op: 'retract', id },
      { op: 'correct', id, kind: 'at_rest', words: 'w', certainty: 'seen' }]) {
      expect(codes(run(gone, { facts: [op] })), op.op).toEqual(['fact_retracted'])
    }
  })

  it('refuses a confirm on a demoted fact, and takes an except, a correct and a retract', () => {
    const { record, id } = base()
    const demoted: InterviewRecord = { ...record, facts: record.facts!.map((f) => ({ ...f, state: 'demoted' as const })) }
    expect(codes(run(demoted, { facts: [{ op: 'confirm', id, clearly_covered: true }] }))).toEqual(['fact_restate'])
    ok(run(demoted, { facts: [{ op: 'except', id, element: 'db', words: 'own keys' }] }))
    ok(run(demoted, { facts: [{ op: 'retract', id }] }))
    ok(run(demoted, { facts: [{ op: 'correct', id, kind: 'at_rest', words: 'w', certainty: 'seen' }] }))
  })

  it('refuses a confirm on a quarantined fact, and takes an except, a correct and a retract', () => {
    const { record, id } = base()
    const unvouched: InterviewRecord = { ...record, facts: record.facts!.map((f) => ({ ...f, shown: [], quarantined: true as const })) }
    expect(codes(run(unvouched, { facts: [{ op: 'confirm', id, elements: ['db'] }] }))).toEqual(['fact_restate'])
    ok(run(unvouched, { facts: [{ op: 'except', id, element: 'db', words: 'own keys' }] }))
    expect(fact(ok(run(unvouched, { facts: [{ op: 'retract', id }] })).record, id).quarantined).toBeUndefined()
    const restated = ok(run(unvouched, { turnId: 't-2', facts: [{ op: 'correct', id, kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }] }))
    expect(fact(restated.record, restated.created[0]!.id)).toMatchObject({ shown: ['db'] })
  })

  it('refuses an unknown fact and an unknown op', () => {
    expect(codes(run(withStaff(), { facts: [{ op: 'confirm', id: 'f_nope', clearly_covered: true }] }))).toEqual(['unknown_fact'])
    expect(codes(run(withStaff(), { facts: [{ op: 'merge' }] }))).toEqual(['op_invalid'])
  })
})

describe('all or nothing', () => {
  it('applies nothing when one op is refused, and returns every error', () => {
    const r = run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }, { op: 'confirm', id: 'f_nope' }], groups: [{ op: 'remove', id: 'g_nope' }] })
    expect(r).toEqual({ ok: false, errors: [{ in: 'groups', index: 0, code: 'unknown_group' }] })
    expect(codes(run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }, { op: 'confirm', id: 'f_nope' }] }))).toEqual(['unknown_fact'])
  })
})

describe('user groups', () => {
  it('admit people and their devices only, by the class category', () => {
    const set = (elements: string[]) => codes(run(emptyRecord(), { groups: [{ op: 'set', name: 'partners', elements }] }))
    expect(set(['saas'])).toEqual(['group_element_service'])
    expect(set(['web'])).toEqual(['group_element_not_people'])
    expect(set(['nope'])).toEqual(['unknown_element'])
    expect(set(['customer', 'staff'])).toEqual([])
    const bare = shop({ components: [comp('kiosk', 'PROCESS', { id: 'k-kiosk', name: 'Kiosk' })] })
    expect(codes(run(emptyRecord(), { groups: [{ op: 'set', name: 'walk-ins', elements: ['kiosk'] }] }, bare))).toEqual(['group_element_unclassed'])
  })

  it('name the elements each refusal is about, and none that is not in the model', () => {
    expect(run(emptyRecord(), { groups: [{ op: 'set', name: 'partners', elements: ['saas', 'web', 'customer', 'nope', 'web'] }] })).toEqual({ ok: false, errors: [
      { in: 'groups', index: 0, code: 'group_element_service', elements: ['saas'] },
      { in: 'groups', index: 0, code: 'group_element_not_people', elements: ['web'] },
      { in: 'groups', index: 0, code: 'unknown_element' },
    ] })
    const bare = shop({ components: [comp('kiosk', 'PROCESS', { id: 'k-kiosk', name: 'Kiosk' }), comp('desk', 'PROCESS', { id: 'k-desk', name: 'Desk' })] })
    expect(run(emptyRecord(), { groups: [{ op: 'set', name: 'walk-ins', elements: ['kiosk', 'desk'] }] }, bare)).toEqual({ ok: false, errors: [
      { in: 'groups', index: 0, code: 'group_element_unclassed', elements: ['kiosk', 'desk'] },
    ] })
  })

  it('never change under a fact that names them', () => {
    const { record } = created({ kind: 'sign_in', words: 'staff use passwords', user_groups: [STAFF] })
    expect(codes(run(record, { groups: [{ op: 'set', name: 'Staff', elements: ['staff', 'customer'] }] }))).toEqual(['group_in_use'])
    expect(codes(run(record, { groups: [{ op: 'remove', id: STAFF }] }))).toEqual(['group_in_use'])
    ok(run(record, { groups: [{ op: 'set', name: 'staff', elements: ['staff'] }] }))
  })

  it('can be removed once only retracted facts name them', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff use passwords', user_groups: [STAFF] })
    const r = ok(run(record, { facts: [{ op: 'retract', id }], groups: [] }))
    const removed = ok(run(r.record, { groups: [{ op: 'remove', id: STAFF }] }))
    expect(removed.record.groups).toBeUndefined()
  })

  it('can be named in a fact by name, so one turn makes the group and the fact', () => {
    const r = ok(run(emptyRecord(), { groups: [{ op: 'set', name: 'Contractors', elements: ['staff'] }], facts: [{ op: 'create', kind: 'sign_in', words: 'w', certainty: 'seen', user_groups: ['contractors'] }] }))
    expect(r.record.facts![0]!.user_groups).toEqual([groupId('Contractors')])
    expect(codes(run(emptyRecord(), { facts: [{ op: 'create', kind: 'sign_in', words: 'w', certainty: 'seen', user_groups: ['nobody'] }] }))).toEqual(['unknown_group'])
  })

  it('apply before the facts in the same turn', () => {
    const r = ok(run(emptyRecord(), { groups: [{ op: 'set', name: 'staff', elements: ['staff'] }], facts: [{ op: 'create', kind: 'sign_in', words: 'staff use passwords', certainty: 'seen', user_groups: [STAFF] }] }))
    expect(r.record.facts![0]!.user_groups).toEqual([STAFF])
  })
})

describe('a sign-in the person names the parts of', () => {
  // Staff reach two repositories through a remote desktop and a proxy, and the flows run back and forth between them.
  const far = shop({
    components: [
      comp('avd', 'PROCESS', APP, 'Remote desktop'), comp('nginx', 'PROCESS', LB, 'NGINX'), comp('nexus', 'PROCESS', APP, 'MCE Nexus'),
      comp('nexus-test', 'PROCESS', APP, 'MCETest Nexus'), comp('redis', 'PROCESS', APP, 'Redis'), comp('lonely', 'PROCESS', APP, 'Lonely'),
      comp('bare', 'PROCESS', null, 'Bare'), comp('gadget', 'PROCESS', { id: 'k-gadget', name: 'Gadget' }, 'Gadget'), comp('nameless', 'PROCESS', { id: 'k-nameless' }, 'Nameless'),
    ],
    flows: [
      flow('f-staff-avd', 'staff', 'avd'), flow('f-avd-nginx', 'avd', 'nginx'), flow('f-nginx-nexus', 'nginx', 'nexus'),
      flow('f-nginx-test', 'nginx', 'nexus-test'), flow('f-nexus-nginx', 'nexus', 'nginx'), flow('f-nginx-avd', 'nginx', 'avd'),
      flow('f-nginx-redis', 'nginx', 'redis'), flow('f-test-idp', 'nexus-test', 'idp'), flow('f-nginx-bare', 'nginx', 'bare'),
      flow('f-nginx-gadget', 'nginx', 'gadget'), flow('f-nginx-nameless', 'nginx', 'nameless'),
    ],
  })
  const create = (elements: unknown, kind = 'sign_in') =>
    run(withStaff(), { facts: [{ op: 'create', kind, words: 'they log in to Nexus with a local admin account', certainty: 'seen', ...(kind === 'sign_in' ? { user_groups: [STAFF] } : {}), elements }] }, far)

  it('covers just the parts named, reached over any number of hops and around a cycle, and confirms them', () => {
    const r = ok(create(['nexus', 'nexus-test', 'nexus']))
    const id = r.created[0]!.id
    expect(fact(r.record, id)).toMatchObject({ elements: ['nexus', 'nexus-test'], shown: ['nexus', 'nexus-test'], likely_different: [] })
    expect(r.sayBack.join('\n')).toContain('covers: MCE Nexus, MCETest Nexus')
    const named = ok(run(r.record, { facts: [{ op: 'confirm', id, elements: ['nexus'] }] }, far))
    expect(confirmedIds(fact(named.record, id))).toEqual(['nexus'])
    const bulk = ok(run(r.record, { facts: [{ op: 'confirm', id, clearly_covered: true }] }, far))
    expect(confirmedIds(fact(bulk.record, id))).toEqual(['nexus', 'nexus-test'])
  })

  it('covers a named virtual desktop the group\'s laptops reach, though its class is a person\'s device', () => {
    // Engineers' laptops reach two desktop pools over Remote Desktop; from there, a proxy and the repositories.
    const VDI = cls('Azure Virtual Desktop', 'User Devices')
    const pools = shop({
      components: [
        comp('laptops', 'PROCESS', cls('Laptop', 'Client Devices'), 'Engineer laptops'), comp('avd-mce', 'PROCESS', VDI, 'MCE desktop pool'),
        comp('avd-test', 'PROCESS', VDI, 'MCETest desktop pools'), comp('nginx', 'PROCESS', LB, 'NGINX'), comp('nexus', 'PROCESS', APP, 'MCE Nexus'),
      ],
      flows: [
        flow('f-lap-mce', 'laptops', 'avd-mce'), flow('f-lap-test', 'laptops', 'avd-test'), flow('f-mce-entra', 'avd-mce', 'idp'), flow('f-lap-entra', 'laptops', 'idp'),
        flow('f-mce-nginx', 'avd-mce', 'nginx'), flow('f-test-nginx', 'avd-test', 'nginx'), flow('f-nginx-nexus', 'nginx', 'nexus'),
      ],
    })
    const supp = { op: 'set', name: 'SUPP engineers', elements: ['laptops'] }
    const r = ok(run(emptyRecord(), {
      groups: [supp],
      facts: [{ op: 'create', kind: 'sign_in', words: 'conditional access requires a compliant managed device and MFA for the AVD', certainty: 'told', owner: 'cloud platform team', user_groups: ['SUPP engineers'], elements: ['avd-mce', 'avd-test'] }],
    }, pools))
    expect(fact(r.record, r.created[0]!.id)).toMatchObject({ elements: ['avd-mce', 'avd-test'], shown: ['avd-mce', 'avd-test'], likely_different: [] })
    // Without the parts named, a desktop pool is a person's device: never clearly covered.
    const plain = ok(run(emptyRecord(), { groups: [supp], facts: [{ op: 'create', kind: 'sign_in', words: 'they use MFA', certainty: 'seen', user_groups: ['SUPP engineers'] }] }, pools))
    expect(fact(plain.record, plain.created[0]!.id)).toMatchObject({ shown: ['idp'], likely_different: ['avd-mce', 'avd-test'] })
    // Seen, with the place they sign in at: carried to the named pool that talks to it, by name only.
    const placed = ok(run(emptyRecord(), { groups: [supp], facts: [{ op: 'create', kind: 'sign_in', words: 'they sign in to the pools through Entra with MFA', certainty: 'seen', user_groups: ['SUPP engineers'], enforcing_place: 'idp', elements: ['avd-mce', 'avd-test'] }] }, pools))
    expect(fact(placed.record, placed.created[0]!.id)).toMatchObject({ confirmed: [{ elementId: 'avd-mce', how: 'carried' }], likely_different: ['avd-test'] })
    // A part named a cache, or of a class with no category, is covered when named too.
    const other = ok(create(['redis', 'gadget']))
    expect(fact(other.record, other.created[0]!.id).shown).toEqual(['gadget', 'redis'])
  })

  it('with a place, carries only a named part that talks to the place the group signs in at', () => {
    const r = ok(run(withStaff(), { facts: [{ op: 'create', kind: 'sign_in', words: 'they sign in through Entra', certainty: 'seen', user_groups: [STAFF], enforcing_place: 'idp', elements: ['nexus', 'nexus-test'] }] }, far))
    const f = fact(r.record, r.created[0]!.id)
    expect(f.confirmed).toEqual([{ elementId: 'nexus-test', how: 'carried' }])
    expect(f.likely_different).toEqual(['nexus'])
    // Nowhere the group signs in at the place, nothing is carried.
    const unreached = ok(run(withStaff(), { facts: [{ op: 'create', kind: 'sign_in', words: 'they sign in at the proxy', certainty: 'seen', user_groups: [STAFF], enforcing_place: 'nginx', elements: ['nexus'] }] }, far))
    expect(fact(unreached.record, unreached.created[0]!.id)).toMatchObject({ confirmed: [], likely_different: ['nexus'] })
    // A group whose member at the place is not the one that reaches the part: nothing carried.
    const mixed = shop({
      components: [comp('avd', 'PROCESS', APP, 'Remote desktop'), comp('nexus-test', 'PROCESS', APP, 'MCETest Nexus')],
      flows: [flow('f-cust-avd', 'customer', 'avd'), flow('f-avd-test', 'avd', 'nexus-test'), flow('f-test-idp', 'nexus-test', 'idp')],
    })
    const m = ok(run(emptyRecord(), {
      groups: [{ op: 'set', name: 'mixed', elements: ['customer', 'staff'] }],
      facts: [{ op: 'create', kind: 'sign_in', words: 'they sign in through Entra', certainty: 'seen', user_groups: ['mixed'], enforcing_place: 'idp', elements: ['nexus-test'] }],
    }, mixed))
    expect(fact(m.record, m.created[0]!.id)).toMatchObject({ confirmed: [], likely_different: ['nexus-test'] })
  })

  it('without the parts, covers what the group flows into, as before', () => {
    const r = ok(run(withStaff(), { facts: [{ op: 'create', kind: 'sign_in', words: 'staff use passwords', certainty: 'seen', user_groups: [STAFF] }] }, far))
    const id = r.created[0]!.id
    expect(fact(r.record, id).elements).toBeUndefined()
    expect([...fact(r.record, id).shown, ...fact(r.record, id).likely_different]).not.toContain('nexus')
    expect(codes(run(r.record, { facts: [{ op: 'confirm', id, elements: ['nexus'] }] }, far))).toEqual(['element_not_in_scope'])
  })

  it('refuses a part it can\'t cover, naming each with why', () => {
    expect(create(['nexus', 'lonely', 'staff', 'bare', 'db', 'lonely'])).toEqual({ ok: false, errors: [
      { in: 'facts', index: 0, code: 'element_not_reached', elements: ['lonely'] },
      { in: 'facts', index: 0, code: 'element_outside', elements: ['staff'] },
      { in: 'facts', index: 0, code: 'element_unclassed', elements: ['bare'] },
      { in: 'facts', index: 0, code: 'element_store', elements: ['db'] },
    ] })
    expect(create(['nexus', 'nope'])).toEqual({ ok: false, errors: [{ in: 'facts', index: 0, code: 'unknown_element' }] })
    // A store the group reaches through the admin app is no part one signs in to.
    expect(codes(create(['db']))).toEqual(['element_store'])
    // A class id with no class name is no class.
    expect(codes(create(['nameless']))).toEqual(['element_unclassed'])
    // A process in an outside boundary is outside, however the group reaches it.
    const outside = factModel({
      defaultBoundary: { id: 'b-root', name: 'Root', components: [comp('staff', 'EXTERNAL_ENTITY', ADMIN, 'Staff'), comp('avd', 'PROCESS', APP, 'Remote desktop')], boundaries: [
        { id: 'b-saas', name: 'Vendor', components: [comp('vendor', 'EXTERNAL_ENTITY', SAAS, 'Vendor'), comp('portal', 'PROCESS', APP, 'Vendor portal')], boundaries: [] },
      ] },
    }, [flow('f-staff-avd', 'staff', 'avd'), flow('f-avd-portal', 'avd', 'portal')])
    expect(outside.unreadable).toBe(false)
    expect(codes(run(withStaff(), { facts: [{ op: 'create', kind: 'sign_in', words: 'w', certainty: 'seen', user_groups: [STAFF], elements: ['portal'] }] }, outside))).toEqual(['element_outside'])
    expect(codes(create([]))).toEqual(['elements_invalid'])
    expect(codes(create('nexus'))).toEqual(['elements_invalid'])
    expect(codes(create(['f-nginx-nexus']))).toEqual(['unknown_element'])
    expect(codes(create(['nexus'], 'at_rest'))).toEqual(['elements_only_for_sign_in'])
  })

  it('keeps the parts through a correction, and a record holds them only on a sign-in', () => {
    const r = ok(create(['nexus']))
    const id = r.created[0]!.id
    const c = ok(run(r.record, { facts: [{ op: 'correct', id, kind: 'sign_in', words: 'they log in to Nexus with SSO', certainty: 'seen', user_groups: [STAFF], elements: ['nexus-test'] }] }, far))
    expect(fact(c.record, c.created[0]!.id)).toMatchObject({ elements: ['nexus-test'], shown: ['nexus-test'] })
    const bad = JSON.parse(JSON.stringify(r.record)) as InterviewRecord
    bad.facts![0] = { ...bad.facts![0]!, kind: 'at_rest', user_groups: undefined }
    expect(() => validateRecord(JSON.parse(JSON.stringify(bad)))).toThrow()
    delete bad.facts![0]!.elements
    validateRecord(JSON.parse(JSON.stringify(bad)))
  })
})

describe('ids', () => {
  it('are the same for a retried turn, and differ with the record\'s fact count', () => {
    const a = created({ kind: 'at_rest', words: 'encrypted with kms' })
    const b = created({ kind: 'at_rest', words: 'encrypted with kms' })
    expect(a.id).toBe(b.id)
    expect(a.id).toBe(factId('t-1', 0, 0))
    expect(factId('t-1', 0, 1)).not.toBe(factId('t-1', 0, 0))
    expect(a.id).toMatch(/^f_[a-z2-7]{12}$/)
  })
})

describe('the words', () => {
  it('are kept byte for byte, and factCovers reads them as stored', () => {
    const words = 'Data is  encrypted with KMS'
    const { record, id } = created({ kind: 'at_rest', words })
    const f = fact(record, id)
    expect(f.words).toBe(words)
    const entry = { fact: { kind: 'at_rest' as const, phrases: ['encrypted with kms'] } }
    expect(factCovers(entry, f)).toBe(factCovers(entry, { kind: 'at_rest', words }))
  })

  it('are refused over 300 characters, with a bad character, or shaped like a secret, wherever they are kept', () => {
    const one = (op: Record<string, unknown>) => codes(run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', certainty: 'seen', ...op }] }))
    expect(one({ words: 'w'.repeat(301) })).toEqual(['words_invalid'])
    expect(one({ words: `encrypted${String.fromCodePoint(0x202e)}` })).toEqual(['words_invalid'])
    expect(one({ words: 'the key is AKIA1234567890ABCDEFGH' })).toEqual(['words_look_like_a_secret'])
    expect(one({ words: 'Datenbankverschlüsselungsschlüsselverwaltung ist aktiv' })).toEqual([])
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with kms' })
    expect(codes(run(record, { facts: [{ op: 'except', id, element: 'db', words: 'password=hunter2' }] }))).toEqual(['words_look_like_a_secret'])
    expect(codes(run(emptyRecord(), { groups: [{ op: 'set', name: 'x'.repeat(101), elements: ['staff'] }] }))).toEqual(['words_invalid'])
  })
})

describe('the names the say-back gives', () => {
  it('names a part, a flow by its ends and a data item, by name: never by an id it has a name for', () => {
    const m = factModel(
      { defaultBoundary: { id: 'b', components: [comp('3d7a227d-0000-4000-8000-000000000001', 'PROCESS', APP, 'Web app'), comp('3d7a227d-0000-4000-8000-000000000002', 'STORE', DB, 'Orders DB')] } },
      [{ id: '41b7945c-0000-4000-8000-000000000003', name: 'Order queries', source: { id: '3d7a227d-0000-4000-8000-000000000001' }, target: { id: '3d7a227d-0000-4000-8000-000000000002' } }],
      undefined,
      [{ id: '05b6c5aa-0000-4000-8000-000000000004', name: 'Customer orders' }],
    )
    expect(factElementName(m, '3d7a227d-0000-4000-8000-000000000001')).toBe('Web app')
    expect(factElementName(m, '41b7945c-0000-4000-8000-000000000003')).toBe('Web app → Orders DB')
    expect(factElementName(m, '05b6c5aa-0000-4000-8000-000000000004')).toBe('Customer orders')
    expect(factElementName(m, 'gone')).toBe('gone')
  })
})

describe('the carried re-check', () => {
  it('moves a carried element to likely different when its flow to the place goes, and keeps a named one', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    const withNamed = ok(run(record, { facts: [{ op: 'confirm', id, elements: ['ingress'] }] })).record
    const r = recheckCarried(withNamed, shop({ drop: ['f-admin-idp'] }))
    const f = fact(r.record, id)
    expect(f.confirmed).toEqual([{ elementId: 'ingress', how: 'named' }])
    expect(f.likely_different).toContain('admin')
    expect(r.sayBack.join('\n')).toContain('no longer carried by')
    validateRecord(JSON.parse(JSON.stringify(r.record)))
  })

  it('demotes a fact whose place is gone, un-carrying everything, and changes nothing when all still holds', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    expect(recheckCarried(record, model).record).toBe(record)
    const f = fact(recheckCarried(record, shop({ drop: ['idp', 'f-staff-idp', 'f-admin-idp'] })).record, id)
    expect(f).toMatchObject({ confirmed: [], state: 'demoted' })
    expect(f.likely_different).toContain('admin')
  })

  it('keeps what a fact carries when a new part holds its class with a field the other copies don\'t', () => {
    const { record } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    // A pulled-back model's class data has no category; a class looked up for a new part's stubs has one.
    const archive = comp('archive', 'STORE', { id: DB.id, name: DB.name }, 'Archive')
    const m = shop({ components: [archive] })
    expect(m.unreadable).toBe(false)
    // The same as on the model with every copy alike: nothing un-carried.
    expect(recheckCarried(record, shop({ components: [comp('archive', 'STORE', DB, 'Archive')] })).record).toBe(record)
    expect(recheckCarried(record, m).record).toBe(record)
  })

  it('takes nothing away on a model it can\'t read exactly', () => {
    const { record } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    // An id used twice, and the flow that carries the admin app gone: read exactly, the admin app would be un-carried.
    const m = shop({ drop: ['f-admin-idp'], components: [comp('web', 'PROCESS', APP, 'Web app again')] })
    expect(m.unreadable).toBe(true)
    expect(recheckCarried(record, m)).toEqual({ record, sayBack: [] })
  })
})

describe('the caps', () => {
  it('refuse a fact past the cap of facts not retracted', () => {
    const facts: Fact[] = Array.from({ length: 200 }, (_, i) => ({ id: `f_${i}`, kind: 'logging', words: 'w', certainty: 'seen', state: 'open', confirmed: [], shown: [], exceptions: [], likely_different: [] }))
    const full = { ...emptyRecord(), facts }
    expect(codes(run(full, { facts: [{ op: 'create', kind: 'at_rest', words: 'w', certainty: 'seen' }] }))).toEqual(['too_many_facts'])
    const someRetracted = { ...full, facts: facts.map((f, i) => (i === 0 ? { ...f, state: 'retracted' as const } : f)) }
    ok(run(someRetracted, { facts: [{ op: 'create', kind: 'at_rest', words: 'w', certainty: 'seen' }] }))
  })

})

describe('the KG boundary', () => {
  it('leaves no question id, rule name or technique id in the record after every op', () => {
    const { record, id } = created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })
    const steps = ok(run(record, { turnId: 't-2', facts: [{ op: 'confirm', id, elements: ['ingress'] }, { op: 'except', id, element: 'admin', words: 'own login' }, { op: 'correct', id, kind: 'sign_in', words: 'staff use Entra', certainty: 'seen', user_groups: [STAFF] }] }))
    const text = serializeRecord(ok(run(steps.record, { turnId: 't-3', facts: [{ op: 'retract', id: steps.created[0]!.id }] })).record)
    expect(text).not.toMatch(/\bq_[A-Za-z0-9]/)
    expect(text).not.toMatch(/\b(T|DS)\d{4}(\.\d{3})?\b/)
    const MODULE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../modules/dethernety-general/data/dethernety-general')
    const ruleNames = new Set<string>()
    for (const type of readdirSync(MODULE, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      for (const slug of readdirSync(path.join(MODULE, type.name), { withFileTypes: true }).filter((d) => d.isDirectory())) {
        let rego: string
        try {
          rego = readFileSync(path.join(MODULE, type.name, slug.name, 'policies.rego'), 'utf8')
        } catch {
          continue
        }
        for (const m of rego.matchAll(/^([a-z][a-z0-9_]{5,})\s*(?:contains|\[|:=|=|if\b)/gm)) ruleNames.add(m[1]!)
      }
    }
    expect(ruleNames.size).toBeGreaterThan(0)
    for (const name of ruleNames) expect(text.includes(name), name).toBe(false)
  })
})

describe('what the reviews found', () => {
  const carriedAdmin = () => created({ kind: 'sign_in', words: 'staff sign in through Entra', user_groups: [STAFF], enforcing_place: 'idp' })

  it('a "yes" never confirms an element the re-check moved to likely different, even once the flow is back', () => {
    const { record, id } = carriedAdmin()
    const rechecked = recheckCarried(record, shop({ drop: ['f-admin-idp'] })).record
    expect(fact(rechecked, id).shown).not.toContain('admin')
    const r = ok(run(rechecked, { facts: [{ op: 'confirm', id, clearly_covered: true }] }))
    expect(confirmedIds(fact(r.record, id))).not.toContain('admin')
    // Planted back into `shown`, it still isn't confirmed by a bare "yes".
    const planted = { ...rechecked, facts: rechecked.facts!.map((f) => ({ ...f, shown: ['admin'] })) }
    expect(confirmedIds(fact(ok(run(planted, { facts: [{ op: 'confirm', id, clearly_covered: true }] })).record, id))).not.toContain('admin')
  })

  it('takes an exception on an element the fact names once its place is gone, or the element left its targets', () => {
    const { record, id } = carriedAdmin()
    const noPlace = shop({ drop: ['idp', 'f-staff-idp', 'f-admin-idp'] })
    expect(fact(ok(run(record, { facts: [{ op: 'except', id, element: 'admin', words: 'own login' }] }, noPlace)).record, id).exceptions).toHaveLength(1)
    const named = created({ kind: 'sign_in', words: 'staff use passkeys', user_groups: [STAFF] })
    const confirmed = ok(run(named.record, { facts: [{ op: 'confirm', id: named.id, elements: ['admin'] }] })).record
    const gone = shop({ drop: ['f-staff-admin'] })
    const r = ok(run(confirmed, { facts: [{ op: 'except', id: named.id, element: 'admin', words: 'own login' }] }, gone))
    expect(fact(r.record, named.id)).toMatchObject({ confirmed: [], exceptions: [{ elementId: 'admin', words: 'own login' }] })
  })

  it('a refused correction leaves the fact it would replace as it was, for the ops after it', () => {
    const { record, id } = carriedAdmin()
    expect(codes(run(record, { facts: [{ op: 'correct', id, kind: 'sign_in', words: 'w', certainty: 'seen', user_groups: [STAFF], enforcing_place: 'nope' }, { op: 'except', id, element: 'admin', words: 'own login' }] })))
      .toEqual(['place_not_in_model'])
  })

  it('refuses a flow as the enforcing place as the wrong kind', () => {
    expect(codes(run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', words: 'w', certainty: 'seen', enforcing_place: 'f-web-db' }] }))).toEqual(['place_wrong_kind'])
  })

  it('counts a "yes" against the names a say-back lists, without the exceptions', () => {
    const many = Array.from({ length: SHOWN_MAX + 2 }, (_, i) => comp(`s${i}`, 'STORE', DB, `Store ${i}`))
    const big = shop({ components: many })
    const first = created({ kind: 'at_rest', words: 'encrypted with kms' }, withStaff(), big)
    const ex = ok(run(first.record, { facts: [{ op: 'except', id: first.id, element: 's0', words: 'own keys' }, { op: 'except', id: first.id, element: 's1', words: 'own keys' }, { op: 'except', id: first.id, element: 's2', words: 'own keys' }] }, big))
    const next = ok(run(ex.record, { turnId: 't-2', facts: [{ op: 'correct', id: first.id, kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }] }, big))
    const nid = next.created[0]!.id
    expect(fact(next.record, nid).shown).toHaveLength(SHOWN_MAX)
    expect(fact(ok(run(next.record, { facts: [{ op: 'confirm', id: nid, clearly_covered: true }] }, big)).record, nid).confirmed).toHaveLength(SHOWN_MAX)
  })

  it('reads two ids one case apart as a model it can\'t read exactly, so nothing is clearly covered', () => {
    const twin = shop({ components: [comp('DB', 'STORE', DB, 'Other DB')] })
    expect(twin.unreadable).toBe(true)
    const r = ok(run(withStaff(), { facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with kms', certainty: 'seen' }] }, twin))
    expect(r.record.facts![0]!.shown).toEqual([])
  })

  it('never throws on flows that name each other as their ends', () => {
    const loop = shop({ flows: [flow('f-x', 'f-y', 'web'), flow('f-y', 'f-x', 'web')] })
    const r = run(withStaff(), { facts: [{ op: 'create', kind: 'transit', words: 'tls inside', certainty: 'seen', hop_buckets: ['internal'] }] }, loop)
    expect(r.ok).toBe(true)
    expect(() => recheckCarried(ok(r).record, loop)).not.toThrow()
  })

  it('splits a sign-in fact over a large group in linear time', () => {
    const people = Array.from({ length: 2000 }, (_, i) => comp(`p${i}`, 'EXTERNAL_ENTITY', ADMIN, `Person ${i}`))
    const big = shop({ components: people, flows: people.map((p, i) => flow(`fp${i}`, p.id, 'admin')) })
    const groups = [{ id: 'g_all', name: 'all', elements: people.map((p) => p.id) }]
    const start = Date.now()
    const r = run({ ...emptyRecord(), groups }, { facts: [{ op: 'create', kind: 'sign_in', words: 'everyone uses passkeys', certainty: 'seen', user_groups: ['g_all'] }] }, big)
    expect(r.ok).toBe(true)
    expect(Date.now() - start).toBeLessThan(2000)
  })
})

describe('a fact\'s control', () => {
  const KMS = {
    id: 'cls-kms', name: 'Key Management Service', category: 'Data Protection',
    template: { schema: { properties: { key_rotation_enabled: { type: 'boolean' }, algorithm: { type: 'string', enum: ['AES-256', 'AES-128'] } } } },
  } as never
  const controlClasses = new Map([['cls-kms', KMS]])
  const upsert = (extra: Record<string, unknown> = {}) => ({ op: 'control.upsert', key: 'k-kms', class_id: 'cls-kms', name: 'Cloud KMS', fields: { key_rotation_enabled: true }, ...extra })
  const atRest = { op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }
  const runC = (record: InterviewRecord, facts: unknown[], over: Partial<FactOpsInput> = {}) => run(record, { facts, controlClasses, ...over })

  it('is noted on a named fact, and placed by the refresh once its fact is confirmed', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const r = ok(runC(record, [upsert({ fact_id: id })]))
    expect(fact(r.record, id).controls).toEqual([{ key: 'k-kms', classId: 'cls-kms', name: 'Cloud KMS', class: { name: 'Key Management Service', category: 'Data Protection' }, fields: { key_rotation_enabled: true }, supports: [], pushed: 'none' }])
    expect(r.sayBack.join('\n')).toContain('noted: control Cloud KMS for fact')
    // While the fact is open it applies nowhere; once confirmed, the refresh places it.
    expect(fact(refreshControls(r.record, model), id).controls![0]!.supports).toEqual([])
    const confirmed = ok(run(r.record, { facts: [{ op: 'confirm', id, clearly_covered: true }] })).record
    expect(fact(refreshControls(confirmed, model), id).controls![0]!.supports).toEqual(['db'])
  })

  it('is refused, writing nothing, for each thing it can\'t take', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const one = (op: Record<string, unknown>, rec = record, over: Partial<FactOpsInput> = {}) => codes(runC(rec, [op], over))
    expect(one(upsert())).toEqual(['unknown_fact'])
    expect(codes(runC(withStaff(), [atRest, { ...atRest, words: 'encrypted with AES-256' }, upsert()]))).toEqual(['unknown_fact'])
    expect(one(upsert({ fact_id: 'f_nope' }))).toEqual(['unknown_fact'])
    expect(one(upsert({ fact_id: id, key: 'a b' }))).toEqual(['control_key_invalid'])
    expect(one(upsert({ fact_id: id, name: 'password=hunter2' }))).toEqual(['words_look_like_a_secret'])
    expect(one(upsert({ fact_id: id, class_id: 'cls-gone' }))).toEqual(['control_class_unusable'])
    expect(one(upsert({ fact_id: id, fields: { colour: 'red' } }))).toEqual(['control_field_unknown'])
    expect(one(upsert({ fact_id: id, fields: { algorithm: 'ROT13' } }))).toEqual(['control_field_type'])
    const told = created({ kind: 'at_rest', words: 'encrypted with KMS', certainty: 'told', owner: 'IT' })
    expect(one(upsert({ fact_id: told.id }), told.record)).toEqual(['fact_not_seen'])
    const gone = ok(run(record, { facts: [{ op: 'retract', id }] })).record
    expect(one(upsert({ fact_id: id }), gone)).toEqual(['fact_retracted'])
  })

  it('takes a new name and fields again, keeping where it stands on the platform; a made one keeps its class and its fields', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const first = ok(runC(record, [upsert({ fact_id: id, fields: { key_rotation_enabled: true, algorithm: 'AES-256' } })])).record
    const made: InterviewRecord = { ...first, facts: first.facts!.map((f) => ({ ...f, controls: f.controls!.map((c) => ({ ...c, pushed: 'created' as const, controlId: 'P-CTL' })) })) }
    const again = ok(runC(made, [upsert({ fact_id: id, name: 'Cloud KMS keys', fields: { key_rotation_enabled: false, algorithm: 'AES-256' } })]))
    expect(fact(again.record, id).controls![0]).toMatchObject({ name: 'Cloud KMS keys', fields: { key_rotation_enabled: false, algorithm: 'AES-256' }, pushed: 'created', controlId: 'P-CTL' })
    // The platform never clears a field: a made control can't lose one.
    expect(codes(runC(made, [upsert({ fact_id: id, fields: { key_rotation_enabled: true } })]))).toEqual(['control_field_removed'])
    const other = new Map([...controlClasses, ['cls-hsm', { ...(KMS as object), id: 'cls-hsm' } as never]])
    expect(codes(runC(made, [upsert({ fact_id: id, class_id: 'cls-hsm', fields: { key_rotation_enabled: true, algorithm: 'AES-256' } })], { controlClasses: other }))).toEqual(['control_class_changed'])
  })

  it('sends a supported control whose fields changed back to created, keeping its platform id', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const first = ok(runC(record, [upsert({ fact_id: id })])).record
    const supported: InterviewRecord = { ...first, facts: first.facts!.map((f) => ({ ...f, controls: f.controls!.map((c) => ({ ...c, pushed: 'supported' as const, controlId: 'P-CTL' })) })) }
    expect(fact(ok(runC(supported, [upsert({ fact_id: id, fields: { key_rotation_enabled: false } })])).record, id).controls![0]).toMatchObject({ pushed: 'created', controlId: 'P-CTL' })
    // The same fields again leave it as it stands.
    expect(fact(ok(runC(supported, [upsert({ fact_id: id, name: 'renamed' })])).record, id).controls![0]).toMatchObject({ pushed: 'supported' })
  })

  it('is withdrawn only by retracting its fact: retract and correct keep a control the platform holds', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const first = ok(runC(record, [upsert({ fact_id: id })])).record
    const made: InterviewRecord = { ...first, facts: first.facts!.map((f) => ({ ...f, controls: f.controls!.map((c) => ({ ...c, pushed: 'created' as const, controlId: 'P-CTL' })) })) }
    expect(fact(ok(run(made, { facts: [{ op: 'retract', id }] })).record, id).controls).toEqual([expect.objectContaining({ controlId: 'P-CTL' })])
    expect(fact(ok(run(made, { facts: [{ op: 'correct', id, kind: 'at_rest', words: 'encrypted with AES-256', certainty: 'seen' }] })).record, id).controls).toEqual([expect.objectContaining({ controlId: 'P-CTL' })])
  })

  it('supports only what its fact confirms now: an exception takes an element off, and a later confirmation places it', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    // Upserted while the fact is open: it applies nowhere yet.
    const early = ok(runC(record, [upsert({ fact_id: id })])).record
    expect(fact(early, id).controls![0]!.supports).toEqual([])
    const confirmed = ok(run(early, { facts: [{ op: 'confirm', id, clearly_covered: true }] })).record
    expect(fact(refreshControls(confirmed, model), id).controls![0]!.supports).toEqual(['db'])
    // An exception on the element takes it off what the control supports.
    const excepted = ok(run(refreshControls(confirmed, model), { facts: [{ op: 'except', id, element: 'db', words: 'own keys' }] })).record
    expect(fact(refreshControls(excepted, model), id).controls![0]!.supports).toEqual([])
  })

  it('keeps where a control is attached, its id and a quarantine when it is upserted again', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const placed = refreshControls(ok(run(ok(runC(record, [upsert({ fact_id: id })])).record, { facts: [{ op: 'confirm', id, clearly_covered: true }] })).record, model)
    const withState = (extra: Partial<FactControl>): InterviewRecord => ({ ...placed, facts: placed.facts!.map((f) => (f.id === id ? { ...f, controls: f.controls!.map((c) => ({ ...c, pushed: 'supported' as const, controlId: 'P-KMS', attached: ['db'], ...extra })) } : f)) })
    // A field restated: the control goes back to created, and still names where the save attached it.
    const again = ok(runC(withState({}), [upsert({ fact_id: id, fields: { key_rotation_enabled: false } })])).record
    expect(fact(again, id).controls![0]).toMatchObject({ pushed: 'created', controlId: 'P-KMS', attached: ['db'] })
    // An exception then takes the element off what it supports; the save takes off what it attached and no longer supports.
    const excepted = refreshControls(ok(run(again, { facts: [{ op: 'except', id, element: 'db', words: 'own keys' }] })).record, model)
    expect(fact(excepted, id).controls![0]).toMatchObject({ supports: [], attached: ['db'] })
    // A quarantine stays until the save checks it again.
    const held = ok(runC(withState({ quarantined: true }), [upsert({ fact_id: id, fields: { key_rotation_enabled: false } })])).record
    expect(fact(held, id).controls![0]!.quarantined).toBe(true)
  })

  it('sends an attached control whose places changed back to created, and keeps one whose places hold', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const placed = refreshControls(ok(run(ok(runC(record, [upsert({ fact_id: id })])).record, { facts: [{ op: 'confirm', id, clearly_covered: true }] })).record, model)
    const attached: InterviewRecord = { ...placed, facts: placed.facts!.map((f) => (f.id === id ? { ...f, controls: f.controls!.map((c) => ({ ...c, pushed: 'supported' as const, controlId: 'P-KMS', attached: ['db'] })) } : f)) }
    expect(fact(refreshControls(attached, model), id).controls![0]).toMatchObject({ pushed: 'supported', supports: ['db'] })
    const excepted = ok(run(attached, { facts: [{ op: 'except', id, element: 'db', words: 'own keys' }] })).record
    expect(fact(refreshControls(excepted, model), id).controls![0]).toMatchObject({ pushed: 'created', supports: [], attached: ['db'] })
  })

  it('refuses a field value the record can\'t hold, as a type error, never a failed turn', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const NOTES = { ...(KMS as object), template: { schema: { properties: { notes: { type: 'string' } } } } } as never
    expect(codes(runC(record, [upsert({ fact_id: id, fields: { notes: 'x'.repeat(2001) } })], { controlClasses: new Map([['cls-kms', NOTES]]) }))).toEqual(['control_field_type'])
  })

  it('are listed with their fact, by key, name and where they stand', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const r = ok(runC(record, [upsert({ fact_id: id })])).record
    expect(listFacts(r).find((f) => f.id === id)!.controls).toEqual([{ key: 'k-kms', name: 'Cloud KMS', pushed: 'none' }])
    expect(listFacts(record).find((f) => f.id === id)!.controls).toBeUndefined()
  })

  it('stops at fifty controls a fact', () => {
    const { record, id } = created({ kind: 'at_rest', words: 'encrypted with KMS' })
    const full: InterviewRecord = { ...record, facts: record.facts!.map((f) => ({ ...f, controls: Array.from({ length: 50 }, (_, i) => ({ key: `k-${i}`, classId: 'cls-kms', name: `c${i}`, class: { name: 'Key Management Service' }, fields: {}, supports: [], pushed: 'none' as const })) })) }
    expect(codes(runC(full, [upsert({ fact_id: id })]))).toEqual(['too_many_controls'])
  })
})

