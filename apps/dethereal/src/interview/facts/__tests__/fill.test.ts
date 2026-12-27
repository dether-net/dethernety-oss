import { describe, expect, it } from 'vitest'
import { encryptionClaim, authenticationClaimed } from '../../../utils/lints.js'
import { emptyRecord, validateRecord, type Fact, type InterviewRecord, type RecordValue } from '../../record/schema.js'
import type { InterviewTx } from '../../record/transaction.js'
import { attributeRel } from '../../changes/apply.js'
import { groupId, signInCoverage } from '../groups.js'
import { factModel } from '../model-view.js'
import { applyFills, computeFills, conceptRowsOf, exceptedByFact, factFloorKey, readFillValue, toldEntries, type Fill } from '../fill.js'

/** A class as the platform describes it, with its module: its concept rows are found by module and name. */
const cls = (name: string, category: string) => ({ id: `k-${name.replace(/[^A-Za-z]/g, '')}`, name, category, module: { name: 'dethernety-general' } })
const comp = (id: string, name: string, type: string, classData: object) => ({ id, name, type, positionX: 0, positionY: 0, classData })
const flow = (id: string, s: string, t: string, classData?: object) => ({ id, name: id, source: { id: s }, target: { id: t }, ...(classData ? { classData } : {}) })
const STAFF = groupId('staff')
const CONTRACTORS = groupId('contractors')

function shop(extra: { components?: unknown[]; flows?: unknown[] } = {}) {
  return factModel({
    defaultBoundary: { id: 'root', components: [
      comp('staff', 'Staff', 'EXTERNAL_ENTITY', cls('Administrator', 'External Actors')),
      comp('admin', 'Admin app', 'PROCESS', cls('Application Service', 'Application Processing')),
      comp('idp', 'Entra', 'PROCESS', cls('Identity Provider', 'Identity & Access')),
      comp('db', 'Orders DB', 'STORE', cls('Relational Database', 'Data Storage')),
      ...(extra.components ?? []),
    ] },
  }, [flow('f1', 'staff', 'admin'), flow('f2', 'staff', 'idp'), flow('f3', 'admin', 'idp'), flow('f4', 'admin', 'db', cls('API Call', 'Application Traffic')), ...((extra.flows as never[]) ?? [])])
}
const model = shop()
const rowsOf = conceptRowsOf(model)

const fact = (extra: Partial<Fact>): Fact => ({
  id: 'f_1', kind: 'sign_in', words: 'staff sign in through Entra', certainty: 'seen', state: 'confirmed', user_groups: [STAFF],
  confirmed: [{ elementId: 'admin', how: 'carried' }], shown: ['admin'], exceptions: [], likely_different: [], enforcing_place: 'idp', ...extra,
})
const recordWith = (facts: Fact[], values: InterviewRecord['values'] = {}): InterviewRecord => ({
  ...emptyRecord(), facts, values, groups: [{ id: STAFF, name: 'staff', elements: ['staff'] }],
})
const none = () => false

/** A transaction over files held in memory, as far as the fill uses one. */
function memTx(files: Record<string, Record<string, unknown>>, kind: 'component' | 'flow' = 'component'): InterviewTx & { text: (rel: string) => Record<string, unknown> } {
  const disk = new Map(Object.entries(files).map(([id, attributes]) => [attributeRel(kind, id), JSON.stringify({ elementId: id, attributes })]))
  const staged = new Map<string, string>()
  return {
    stagedContent: (rel: string) => staged.get(rel),
    read: async (rel: string) => (disk.has(rel) ? Buffer.from(disk.get(rel)!) : null),
    stage: (rel: string, content: string) => void staged.set(rel, content),
    restage: (rel: string, content: string) => void staged.set(rel, content),
    text: (rel: string) => JSON.parse(staged.get(rel) ?? disk.get(rel)!).attributes,
  } as unknown as InterviewTx & { text: (rel: string) => Record<string, unknown> }
}
const fileOf = (id: string) => `attributes/components/${id}.json`

describe('the reading of a statement', () => {
  it.each([
    ['authentication_type', 'sign in through Entra', 'SSO (Entra ID)'],
    ['authentication_type', 'Okta', 'SSO (Okta)'],
    ['authentication_type', 'single sign-on', 'SSO'],
    ['authentication_type', 'log in with a username and password', 'password'],
    ['encryption_in_transit', 'TLS', 'TLS'],
    ['encryption_in_transit', 'all traffic uses mTLS', 'mTLS'],
    ['encryption_in_transit', 'TLS 1.3 for all services', 'TLS'],
    ['encryption_at_rest', 'encrypted with KMS', 'encrypted (KMS)'],
    ['encryption_at_rest', 'all databases are encrypted at rest', 'encrypted'],
    ['authentication_type', 'all use SSO through Entra', 'SSO (Entra ID)'],
    // A plain statement of absence fills the insecure value.
    ['authentication_type', 'no login', 'none'],
    ['authentication_type', 'anonymous', 'none'],
    ['encryption_in_transit', 'no TLS', 'none'],
    ['encryption_in_transit', 'no TLS yet', 'none'],
    ['encryption_in_transit', 'plain HTTP', 'none'],
    ['encryption_at_rest', 'not encrypted', 'none'],
    ['encryption_at_rest', 'unencrypted', 'none'],
    ['encryption_at_rest', 'not encrypted at rest', 'none'],
    ['encryption_in_transit', 'mutual TLS', 'mTLS'],
  ])('%s: "%s" → %s', (key, words, value) => {
    expect(readFillValue(key, words)).toBe(value)
  })

  it.each([
    ['encryption_in_transit', 'internal hops are plain HTTP, TLS only at the edge'],
    ['encryption_in_transit', 'TLS is coming'],
    ['encryption_in_transit', 'probably TLS'],
    ['encryption_in_transit', 'nem TLS'],
    ['encryption_in_transit', 'TLS 1.0'],
    ['encryption_in_transit', 'is it TLS'],
    ['encryption_in_transit', 'TLS or mTLS'],
    ['encryption_in_transit', 'probably no TLS'],
    ['authentication_type', 'I think there is no login'],
    ['encryption_in_transit', 'we will add TLS'],
    ['encryption_in_transit', 'TLS or no TLS'],
    // A "no" answering a question, then the protection: never an absence.
    ['encryption_in_transit', 'No, TLS everywhere'],
    ['encryption_in_transit', 'No. TLS on all traffic'],
    ['encryption_at_rest', 'No, encryption at rest'],
    ['encryption_at_rest', 'Not, encrypted'],
    ['encryption_in_transit', 'TLS between services and mTLS'],
    ['authentication_type', 'staff use passwords and SSO'],
    ['authentication_type', 'the admin app has its own login'],
    ['encryption_at_rest', `${'data '.repeat(24)}encrypted`],
    ['monitoring_tools', 'logs go to Datadog'],
  ])('%s: "%s" fills nothing', (key, words) => {
    expect(readFillValue(key, words)).toBeNull()
  })

  it('writes only values the gates read as what they say', () => {
    for (const v of ['TLS', 'mTLS']) expect(encryptionClaim(v, 'transit'), v).toBe('affirms')
    for (const v of ['encrypted (KMS)', 'encrypted (AES-256)', 'encrypted']) expect(encryptionClaim(v, 'rest'), v).toBe('affirms')
    for (const v of ['SSO (Entra ID)', 'SSO (Okta)', 'SSO (Google)', 'SSO', 'OIDC', 'SAML', 'passkeys', 'password']) expect(authenticationClaimed(v), v).toBe(true)
    // The absence reads as one: never as a claim of protection.
    expect(encryptionClaim('none', 'transit')).toBe('negates')
    expect(encryptionClaim('none', 'rest')).toBe('negates')
    expect(authenticationClaimed('none')).toBe(false)
  })
})

describe('the rows', () => {
  const transit = (words: string, confirmed = [{ elementId: 'f4', how: 'named' as const }, { elementId: 'admin', how: 'named' as const }]) =>
    fact({ kind: 'transit', words, user_groups: undefined, enforcing_place: undefined, confirmed })
  const atRest = (words: string) => fact({ kind: 'at_rest', words, user_groups: undefined, enforcing_place: undefined, confirmed: [{ elementId: 'db', how: 'bulk' }] })
  const filled = (f: Fact) => [...computeFills(recordWith([f]), model, none, undefined, rowsOf).values()].map((x) => [x.elementId, x.key, x.value])

  it('fill the class fields a statement literally answers; the floor key only takes a plain statement of absence', () => {
    expect(factFloorKey('sign_in')).toBe('authentication_type')
    expect(factFloorKey('transit')).toBe('encryption_in_transit')
    expect(factFloorKey('at_rest')).toBe('encryption_at_rest')
    for (const k of ['service_identity', 'logging', 'reach', 'mechanism'] as const) expect(factFloorKey(k)).toBeNull()
    // The flow's class carries transit; the process's class carries none.
    expect(filled(transit('only over TLS'))).toEqual([['f4', 'flow_tls_encrypted', true]])
    expect(filled(transit('plain HTTP'))).toEqual([['f4', 'flow_tls_encrypted', false], ['f4', 'encryption_in_transit', 'none']])
    // A mechanism named too generally answers no class field: it costs a question, never a value.
    expect(filled(transit('TLS'))).toEqual([])
    expect(filled(atRest('encrypted with KMS'))).toEqual([['db', 'encrypted_at_rest', true]])
    expect(filled(atRest('unencrypted'))).toEqual([['db', 'encrypted_at_rest', false], ['db', 'encryption_at_rest', 'none']])
    // Without the rows of an element's class, only the floor key's absence is filled.
    expect([...computeFills(recordWith([atRest('unencrypted')]), model, none).values()].map((x) => x.key)).toEqual(['encryption_at_rest'])
  })

  it('fill a sign-in only where every reaching group is covered by this fact', () => {
    const mfa = fact({ words: 'mfa enforced', enforcing_place: undefined, confirmed: [{ elementId: 'idp', how: 'named' }] })
    expect(filled(mfa)).toEqual([['idp', 'mfa_available', true]])
    const withContractors = shop({ components: [comp('ctr', 'Contractors', 'EXTERNAL_ENTITY', cls('Administrator', 'External Actors'))], flows: [flow('f9', 'ctr', 'idp')] })
    const record = { ...recordWith([mfa]), groups: [{ id: STAFF, name: 'staff', elements: ['staff'] }, { id: CONTRACTORS, name: 'contractors', elements: ['ctr'] }] }
    expect(computeFills(record, withContractors, none, undefined, conceptRowsOf(withContractors)).size).toBe(0)
  })

  it('fill a sign-in on a part it names that the group reaches through other parts; a part it does not name keeps no user flow', () => {
    const app = cls('Application Service', 'Application Processing')
    const far = shop({
      components: [comp('avd', 'Remote desktop', 'PROCESS', app), comp('nginx', 'NGINX', 'PROCESS', cls('Load Balancer', 'Network')), comp('nexus', 'MCE Nexus', 'PROCESS', app)],
      flows: [flow('f5', 'staff', 'avd'), flow('f6', 'avd', 'nginx'), flow('f7', 'nginx', 'nexus')],
    })
    const named = fact({ words: 'no login', enforcing_place: undefined, elements: ['nexus'], confirmed: [{ elementId: 'nexus', how: 'named' }], shown: ['nexus'] })
    const record = recordWith([named])
    expect(signInCoverage(far, record.groups!, record.facts!, 'nexus')).toEqual({ covered: true, groups: { [STAFF]: 'f_1' } })
    expect(signInCoverage(far, record.groups!, record.facts!, 'nginx')).toEqual({ covered: false, groups: {}, reason: 'no_user_flow' })
    expect([...computeFills(record, far, none).values()].map((x) => [x.elementId, x.key, x.value])).toEqual([['nexus', 'authentication_type', 'none']])
    // Without the part named, the same confirmation fills nothing there: no group flows into it.
    const unnamed = recordWith([{ ...named, elements: undefined }])
    expect(signInCoverage(far, unnamed.groups!, unnamed.facts!, 'nexus')).toEqual({ covered: false, groups: {}, reason: 'no_user_flow' })
    expect(computeFills(unnamed, far, none).size).toBe(0)
    // A retracted fact naming the part reaches nothing.
    const gone = recordWith([{ ...named, state: 'retracted', confirmed: [], shown: [] }])
    expect(signInCoverage(far, gone.groups!, gone.facts!, 'nexus')).toEqual({ covered: false, groups: {}, reason: 'no_user_flow' })
    // A flow on the way removed: the group no longer reaches the part, so the fact fills nothing there.
    const cut = shop({
      components: [comp('avd', 'Remote desktop', 'PROCESS', app), comp('nginx', 'NGINX', 'PROCESS', cls('Load Balancer', 'Network')), comp('nexus', 'MCE Nexus', 'PROCESS', app)],
      flows: [flow('f5', 'staff', 'avd'), flow('f7', 'nginx', 'nexus')],
    })
    expect(signInCoverage(cut, record.groups!, record.facts!, 'nexus')).toEqual({ covered: false, groups: {}, reason: 'no_user_flow' })
    expect(computeFills(record, cut, none).size).toBe(0)
    // Another group reaching the part over hops needs its own fact: until then, nothing fills there.
    const shared = shop({
      components: [
        comp('avd', 'Remote desktop', 'PROCESS', app), comp('nginx', 'NGINX', 'PROCESS', cls('Load Balancer', 'Network')), comp('nexus', 'MCE Nexus', 'PROCESS', app),
        comp('ctr', 'Contractors', 'EXTERNAL_ENTITY', cls('Administrator', 'External Actors')),
      ],
      flows: [flow('f5', 'staff', 'avd'), flow('f6', 'avd', 'nginx'), flow('f7', 'nginx', 'nexus'), flow('f8', 'ctr', 'nginx')],
    })
    const both = { ...record, groups: [...record.groups!, { id: CONTRACTORS, name: 'contractors', elements: ['ctr'] }] }
    expect(signInCoverage(shared, both.groups, both.facts!, 'nexus')).toEqual({ covered: false, groups: { [CONTRACTORS]: null, [STAFF]: 'f_1' }, reason: 'not_covered' })
    expect(computeFills(both, shared, none).size).toBe(0)
  })

  it('fill nothing from a told, hedged, demoted, retracted or quarantined fact', () => {
    const kms = atRest('encrypted with KMS')
    for (const f of [{ ...kms, certainty: 'told' as const, owner: 'IT', confirmed: [], state: 'open' as const }, { ...kms, state: 'demoted' as const }, { ...kms, state: 'retracted' as const, confirmed: [], shown: [] }, { ...kms, quarantined: true as const, shown: [] }]) {
      expect(computeFills(recordWith([f]), model, none, undefined, rowsOf).size, JSON.stringify(f)).toBe(0)
    }
  })
})

describe('one filling fact per field', () => {
  const kms = fact({ id: 'f_a', kind: 'at_rest', words: 'encrypted with KMS', user_groups: undefined, enforcing_place: undefined, confirmed: [{ elementId: 'db', how: 'bulk' }] })

  it('two facts that disagree on one store fill its class field from neither; the floor key keeps the stated absence', () => {
    expect(computeFills(recordWith([kms]), model, none, undefined, rowsOf).size).toBe(1)
    expect(computeFills(recordWith([kms, { ...kms, id: 'f_b', words: 'unencrypted' }]), model, none, undefined, rowsOf).size).toBe(1)
    expect([...computeFills(recordWith([kms, { ...kms, id: 'f_b', words: 'unencrypted' }]), model, none, undefined, rowsOf).keys()]).toEqual([expect.stringContaining('encryption_at_rest')])
  })

  it('a decline or an open conflict blocks the field', () => {
    expect(computeFills(recordWith([kms]), model, (el, key) => el === 'db' && key === 'encrypted_at_rest', undefined, rowsOf).size).toBe(0)
  })

  it('a block that spares a false keeps a stated absence written', () => {
    const blockTrue = (_el: string, _key: string, value: unknown) => value !== false
    expect([...computeFills(recordWith([{ ...kms, words: 'unencrypted' }]), model, blockTrue, undefined, rowsOf).values()].map((x) => [x.key, x.value])).toEqual([['encrypted_at_rest', false]])
    expect(computeFills(recordWith([kms]), model, blockTrue, undefined, rowsOf).size).toBe(0)
  })
})

describe('precedence and the reconcile', () => {
  const kms = fact({ kind: 'at_rest', words: 'encrypted with KMS', user_groups: undefined, enforcing_place: undefined, confirmed: [{ elementId: 'db', how: 'bulk' }] })
  const fill = (record: InterviewRecord) => computeFills(record, model, none, undefined, rowsOf)
  const sourced = (basis: string, source: string, value: unknown = 'x', extra: Partial<RecordValue> = {}): RecordValue => ({ basis, source, value: value as never, written_by_server: true, ...extra })

  it.each([
    ['nothing', undefined, {}, true],
    ['a value written by hand', undefined, { encrypted_at_rest: false }, false],
    ['an edited value', sourced('change_set', 'change_set', false, { edited: true }), { encrypted_at_rest: false }, false],
    ['a quarantined value', sourced('change_set', 'change_set', false, { quarantined: true }), { encrypted_at_rest: false }, false],
    ['the change set\'s value', sourced('change_set', 'change_set', false), { encrypted_at_rest: false }, false],
    ['an exception\'s value', sourced('person', 'turn:t-9', false), { encrypted_at_rest: false }, false],
    ['a class-check answer', sourced('person', 'answer:t-9', false), { encrypted_at_rest: false }, false],
    ['a provider default', sourced('provider_default', 'provider:aws', false), { encrypted_at_rest: false }, true],
    ['a library value', sourced('library', 'library:m-2', false), { encrypted_at_rest: false }, true],
    ['the server\'s own null', { basis: 'cleared', source: 'turn', value: null, written_by_server: true, was_sha256: 'a'.repeat(64) }, { encrypted_at_rest: null }, true],
  ] as Array<[string, RecordValue | undefined, Record<string, unknown>, boolean]>)('over %s: writes = %s', async (_what, recorded, file, writes) => {
    const record = recordWith([kms], recorded ? { db: { encrypted_at_rest: recorded } } : {})
    const tx = memTx({ db: file })
    const r = await applyFills(tx, record, model, fill(record))
    expect(r.written.length > 0).toBe(writes)
    if (writes) {
      expect(tx.text(fileOf('db')).encrypted_at_rest).toBe(true)
      expect(r.record.values.db!.encrypted_at_rest).toMatchObject({ basis: 'fact', source: 'fact:f_1' })
      expect(r.unpushed).toEqual([{ element: 'component:db', class: 'attributes' }])
      validateRecord(JSON.parse(JSON.stringify(r.record)))
    } else expect(r.kept).toEqual([{ elementId: 'db', key: 'encrypted_at_rest' }])
  })

  it('clears its own value once no fill justifies it, and never an edited one', async () => {
    const own = sourced('fact', 'fact:f_1', true)
    const retracted = recordWith([{ ...kms, state: 'retracted', confirmed: [], shown: [] }], { db: { encrypted_at_rest: own } })
    const tx = memTx({ db: { encrypted_at_rest: true } })
    const r = await applyFills(tx, retracted, model, fill(retracted))
    expect(r.cleared).toEqual([{ elementId: 'db', kind: 'component', key: 'encrypted_at_rest', source: 'fact:f_1' }])
    expect(tx.text(fileOf('db')).encrypted_at_rest).toBeNull()
    expect(r.record.values.db!.encrypted_at_rest).toMatchObject({ basis: 'cleared', value: null })
    const edited = recordWith([{ ...kms, state: 'retracted', confirmed: [], shown: [] }], { db: { encrypted_at_rest: { ...own, edited: true } } })
    expect((await applyFills(memTx({ db: { encrypted_at_rest: true } }), edited, model, fill(edited))).cleared).toEqual([])
  })

  it('leaves a value the platform no longer holds: never a null for what isn\'t there', async () => {
    const record = recordWith([{ ...kms, state: 'retracted', confirmed: [], shown: [] }], { db: { encrypted_at_rest: sourced('fact', 'fact:f_1', true) } })
    const r = await applyFills(memTx({ db: { encrypted_at_rest: false } }), record, model, fill(record))
    expect(r.cleared).toEqual([])
  })

  it('stops at the file cap, leaving the rest for the next recompute', async () => {
    const many = Array.from({ length: 101 }, (_, i) => comp(`s${i}`, `Store ${i}`, 'STORE', cls('Relational Database', 'Data Storage')))
    const big = shop({ components: many })
    const all = { ...kms, confirmed: many.map((c) => ({ elementId: c.id, how: 'named' as const })) }
    const record = recordWith([all])
    const r = await applyFills(memTx(Object.fromEntries(many.map((c) => [c.id, {}]))), record, big, computeFills(record, big, none, undefined, conceptRowsOf(big)))
    expect(r.written).toHaveLength(100)
    expect(r.more).toBe(1)
  })
})

describe('an exception\'s value', () => {
  const excepted = (words: string, turn = 't-5') => fact({ kind: 'at_rest', words: 'encrypted with KMS', user_groups: undefined, enforcing_place: undefined, confirmed: [], state: 'open', exceptions: [{ elementId: 'db', words, turn }] })
  const fills = (f: Fact, m = model) => [...computeFills(recordWith([f]), m, none, undefined, conceptRowsOf(m)).values()]

  it('is the person\'s word for the element: a statement of absence writes the class field false and the floor key none', () => {
    expect(fills(excepted('the orders db is unencrypted'))).toEqual([
      { elementId: 'db', kind: 'component', key: 'encrypted_at_rest', value: false, basis: 'person', source: 'turn:t-5' },
      { elementId: 'db', kind: 'component', key: 'encryption_at_rest', value: 'none', basis: 'person', source: 'turn:t-5' },
    ] satisfies Fill[])
    expect(fills(excepted('encrypted with KMS'))).toEqual([{ elementId: 'db', kind: 'component', key: 'encrypted_at_rest', value: true, basis: 'person', source: 'turn:t-5' }])
    expect(fills(excepted('the orders db has its own keys'))).toEqual([])
  })

  it('takes the element\'s name only whole: its words never supply the mechanism or stand alone', () => {
    const named = (name: string, words: string) => {
      const m = shop({ components: [comp('x', name, 'STORE', cls('Relational Database', 'Data Storage'))], flows: [flow('fx', 'staff', 'x')] })
      return fills(fact({ kind: 'at_rest', words: 'encrypted with KMS', user_groups: undefined, enforcing_place: undefined, confirmed: [], state: 'open', exceptions: [{ elementId: 'x', words, turn: 't-6' }] }), m).length
    }
    expect(named('Unencrypted Archive', 'the unencrypted archive')).toBe(0)
    expect(named('Unencrypted Archive', 'unencrypted')).toBe(2)
    expect(named('Unencrypted Archive', 'the unencrypted archive is not encrypted')).toBe(2)
  })

  it('fill nothing from a told or hedged fact\'s exception: hearsay is never a value', () => {
    for (const certainty of ['told', 'hedged'] as const) {
      const f = { ...excepted('unencrypted'), certainty, owner: certainty === 'told' ? 'group IT' : undefined }
      expect(computeFills(recordWith([f]), model, none, undefined, rowsOf).size, certainty).toBe(0)
    }
  })

  it('is rewritten when the exception is said again, and kept once the fact is retracted', async () => {
    const was: RecordValue = { basis: 'person', source: 'turn:t-5', value: false, written_by_server: true }
    const again = recordWith([excepted('encrypted with KMS')], { db: { encrypted_at_rest: was } })
    const tx = memTx({ db: { encrypted_at_rest: false } })
    const r = await applyFills(tx, again, model, computeFills(again, model, none, undefined, rowsOf))
    expect(tx.text(fileOf('db')).encrypted_at_rest).toBe(true)
    expect(r.record.values.db!.encrypted_at_rest).toMatchObject({ basis: 'person', source: 'turn:t-5', value: true })
    const retracted = recordWith([{ ...excepted('encrypted with KMS'), state: 'retracted' }], { db: { encrypted_at_rest: { ...was, value: true } } })
    expect((await applyFills(memTx({ db: { encrypted_at_rest: true } }), retracted, model, computeFills(retracted, model, none, undefined, rowsOf))).cleared).toEqual([])
  })
})

describe('a flow class that asks the transit question as a choice', () => {
  const apiCall = cls('API Call', 'Application Traffic').id
  const cacheWith = (fields: string[], schema: Record<string, unknown>) => ({
    templates: new Map([[apiCall, { name: 'API Call', fields, schema }]]),
    modules: new Map([[apiCall, { id: 'm', name: 'dethernety-general' }]]),
  })
  const asChoice = cacheWith(['encryption_in_transit', 'mutual_tls'], { encryption_in_transit: { type: 'string', enum: ['none', 'optional', 'required', 'unknown'] } })
  const transit = (words: string) => fact({ kind: 'transit', words, user_groups: undefined, enforcing_place: undefined, confirmed: [{ elementId: 'f4', how: 'bulk' }] })
  const fills = (words: string, cache?: ReturnType<typeof cacheWith>) => [...computeFills(recordWith([transit(words)]), model, none, undefined, conceptRowsOf(model, cache)).values()]

  it('writes the class\'s choice: "required" for only over TLS', () => {
    expect(fills('only over TLS', asChoice)).toEqual([{ elementId: 'f4', kind: 'flow', key: 'encryption_in_transit', value: 'required', basis: 'fact', source: 'fact:f_1' }] satisfies Fill[])
  })

  it('writes "none" once for no TLS: the floor fill steps aside, so the two never stand off', () => {
    expect(fills('no TLS', asChoice)).toEqual([{ elementId: 'f4', kind: 'flow', key: 'encryption_in_transit', value: 'none', basis: 'fact', source: 'fact:f_1' }] satisfies Fill[])
  })

  it('fills no field the class no longer asks', () => {
    expect(fills('only over TLS', cacheWith(['mutual_tls'], {}))).toEqual([])
  })

  it('fills the older class\'s boolean as before', () => {
    expect(fills('only over TLS')).toEqual([{ elementId: 'f4', kind: 'flow', key: 'flow_tls_encrypted', value: true, basis: 'fact', source: 'fact:f_1' }] satisfies Fill[])
  })
})

describe('a mail flow, where the sender decides', () => {
  const mailCls = cls('Mail Submission', 'Messaging Traffic')
  const webCls = cls('HTTP/S Request', 'Application Traffic')
  const asks = { fields: ['encryption_in_transit'], schema: { encryption_in_transit: { type: 'string', enum: ['none', 'optional', 'required', 'unknown'] } } }
  const cache = {
    templates: new Map([[mailCls.id, { name: mailCls.name, ...asks }], [webCls.id, { name: webCls.name, ...asks }]]),
    modules: new Map([mailCls, webCls].map((c) => [c.id, { id: 'm', name: 'dethernety-general' }])),
  }
  // A mail flow and a web flow into the same server.
  const withMail = shop({
    components: [comp('mx', 'Mail server', 'PROCESS', cls('Email Server', 'Application Processing'))],
    flows: [flow('mail', 'admin', 'mx', mailCls), flow('web', 'admin', 'mx', webCls)],
  })
  const said = (words: string) => recordWith([fact({ kind: 'transit', words, user_groups: undefined, enforcing_place: 'mx', confirmed: [{ elementId: 'mail', how: 'carried' }, { elementId: 'web', how: 'carried' }] })])
  const fillsOf = (record: InterviewRecord) => computeFills(record, withMail, none, undefined, conceptRowsOf(withMail, cache))
  const filled = (words: string) => [...fillsOf(said(words)).values()].map((f) => [f.elementId, f.key, f.value])

  it('is not answered by "only over TLS" said of the receiving server; a web flow into it is', () => {
    expect(filled('only over TLS')).toEqual([['web', 'encryption_in_transit', 'required']])
  })

  it('takes a stated absence as any flow does', () => {
    expect(filled('no TLS')).toEqual([['mail', 'encryption_in_transit', 'none'], ['web', 'encryption_in_transit', 'none']])
  })

  it('clears a "required" an earlier fill wrote there, and leaves the web flow\'s', async () => {
    const was: RecordValue = { basis: 'fact', source: 'fact:f_1', value: 'required', written_by_server: true }
    const record = { ...said('only over TLS'), values: { mail: { encryption_in_transit: was }, web: { encryption_in_transit: was } } }
    const tx = memTx({ mail: { encryption_in_transit: 'required' }, web: { encryption_in_transit: 'required' } }, 'flow')
    const r = await applyFills(tx, record, withMail, fillsOf(record))
    expect(r.cleared).toEqual([{ elementId: 'mail', kind: 'flow', key: 'encryption_in_transit', source: 'fact:f_1' }])
    expect(tx.text(attributeRel('flow', 'mail')).encryption_in_transit).toBeNull()
    expect(tx.text(attributeRel('flow', 'web')).encryption_in_transit).toBe('required')
    expect(r.record.values.web!.encryption_in_transit).toEqual(was)
  })
})

describe('what the review found', () => {
  const kms = fact({ kind: 'at_rest', words: 'encrypted with KMS', user_groups: undefined, enforcing_place: undefined, confirmed: [{ elementId: 'db', how: 'bulk' }] })

  it('owns an exception\'s value on its own element: retracting one fact keeps the other\'s, from the same turn', async () => {
    const a = fact({ id: 'f_a', confirmed: [], state: 'open', exceptions: [{ elementId: 'admin', words: 'the admin app has no login', turn: 'turn-T' }] })
    const b = { ...kms, id: 'f_b', confirmed: [], state: 'open' as const, exceptions: [{ elementId: 'db', words: 'unencrypted', turn: 'turn-T' }] }
    const value: RecordValue = { basis: 'person', source: 'turn:turn-T', value: 'none', written_by_server: true }
    const record = recordWith([{ ...a, state: 'retracted' }, b], { admin: { authentication_type: value }, db: { encrypted_at_rest: { ...value, value: false } } })
    const r = await applyFills(memTx({ admin: { authentication_type: 'none' }, db: { encrypted_at_rest: false } }), record, model, computeFills(record, model, none, undefined, rowsOf))
    expect(r.cleared).toEqual([])
  })

  it('never owns a class-check answer, even one given in the turn an exception was said', async () => {
    const b = { ...kms, confirmed: [], state: 'open' as const, exceptions: [{ elementId: 'db', words: 'not sure about this one', turn: 'turn-T' }] }
    const record = recordWith([b], { db: { encrypted_at_rest: { basis: 'person', source: 'answer:turn-T', value: false, written_by_server: true } } })
    const r = await applyFills(memTx({ db: { encrypted_at_rest: false } }), record, model, computeFills(record, model, none, undefined, rowsOf))
    expect(r.cleared).toEqual([])
  })

  it('clears a value under a record key cased apart from the model\'s id', async () => {
    const own: RecordValue = { basis: 'fact', source: 'fact:f_1', value: true, written_by_server: true }
    const record = recordWith([{ ...kms, state: 'retracted', confirmed: [], shown: [] }], { DB: { encrypted_at_rest: own } })
    const r = await applyFills(memTx({ db: { encrypted_at_rest: true } }), record, model, computeFills(record, model, none, undefined, rowsOf))
    expect(r.cleared).toEqual([{ elementId: 'db', kind: 'component', key: 'encrypted_at_rest', source: 'fact:f_1' }])
  })

  it('keeps a value written by hand over the server\'s own null', async () => {
    const record = recordWith([kms], { db: { encrypted_at_rest: { basis: 'cleared', source: 'turn', value: null, written_by_server: true, was_sha256: 'a'.repeat(64) } } })
    const r = await applyFills(memTx({ db: { encrypted_at_rest: false } }), record, model, computeFills(record, model, none, undefined, rowsOf))
    expect(r.written).toEqual([])
    expect(r.kept).toEqual([{ elementId: 'db', key: 'encrypted_at_rest' }])
  })
})

describe('the fact\'s own scope', () => {
  it('lets a sign-in statement name only the fact\'s own groups', () => {
    expect(computeFills(recordWith([fact({ words: 'staff have no login' })]), model, none).size).toBe(1)
    expect(computeFills(recordWith([fact({ words: 'admins have no login' })]), model, none).size).toBe(0)
  })

  it('lets a transit statement name only the fact\'s own hops', () => {
    const t = (hop_buckets: Fact['hop_buckets']) => fact({ kind: 'transit', words: 'internal traffic is plain HTTP', user_groups: undefined, enforcing_place: undefined, hop_buckets, confirmed: [{ elementId: 'f4', how: 'named' }] })
    expect(computeFills(recordWith([t(['internal'])]), model, none, undefined, rowsOf).size).toBe(2)
    expect(computeFills(recordWith([t(undefined)]), model, none, undefined, rowsOf).size).toBe(0)
    expect(computeFills(recordWith([t(['crossing'])]), model, none, undefined, rowsOf).size).toBe(0)
  })
})

describe('the work', () => {
  it('stays linear in a large record: forty groups, four thousand processes', () => {
    const people = Array.from({ length: 40 }, (_, g) => comp(`p${g}`, `Person ${g}`, 'EXTERNAL_ENTITY', cls('Administrator', 'External Actors')))
    const procs = Array.from({ length: 4000 }, (_, i) => comp(`a${i}`, `App ${i}`, 'PROCESS', cls('Application Service', 'Application Processing')))
    const big = shop({ components: [...people, ...procs], flows: people.flatMap((p, g) => procs.filter((_, i) => i % 40 === g).map((c) => flow(`f-${p.id}-${c.id}`, p.id, c.id))) })
    const groups = people.map((p, g) => ({ id: `g_${g}`, name: `group ${g}`, elements: [p.id] }))
    const facts = people.map((p, g) => fact({ id: `f_${g}`, words: 'no login', user_groups: [`g_${g}`], enforcing_place: undefined, confirmed: procs.filter((_, i) => i % 40 === g).map((c) => ({ elementId: c.id, how: 'named' as const })) }))
    const start = Date.now()
    const fills = computeFills({ ...emptyRecord(), facts, groups }, big, none, undefined, conceptRowsOf(big))
    expect(fills.size).toBe(4000)
    expect(Date.now() - start).toBeLessThan(3000)
  })
})

describe('the guard\'s predicate', () => {
  it('blocks a fact\'s key on its exceptions and likely-different elements, this turn\'s too, not a demoted fact\'s likely different', () => {
    const f = fact({ exceptions: [{ elementId: 'admin', words: 'w' }], confirmed: [], state: 'open', likely_different: ['idp'] })
    const blocked = exceptedByFact(recordWith([f]), [{ factId: 'f_1', elementId: 'db' }])
    expect(blocked('admin', 'authentication_type')).toBe(true)
    expect(blocked('idp', 'authentication_type')).toBe(true)
    expect(blocked('db', 'authentication_type')).toBe(true)
    expect(blocked('admin', 'encryption_at_rest')).toBe(false)
    expect(exceptedByFact(recordWith([{ ...f, state: 'demoted' }]))('idp', 'authentication_type')).toBe(false)
  })
})

describe('told facts', () => {
  it('ask per field with no value, and once per element when every field has one', () => {
    const told = fact({ id: 'f_t', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'told', owner: 'group IT', state: 'open', confirmed: [], user_groups: undefined, enforcing_place: undefined })
    const record = recordWith([told])
    const keyOf = (id: string) => `component:${id}`
    const entries = toldEntries(record, () => ['db'], () => false, keyOf)
    expect(entries).toEqual([expect.objectContaining({ element: 'component:db', field: 'encryption_at_rest', role: 'group IT', fact: 'f_t' })])
    expect(toldEntries(record, () => ['db'], () => true, keyOf)).toEqual([expect.not.objectContaining({ field: expect.anything() })])
    expect(toldEntries(record, () => ['db'], () => false, () => null)).toEqual([])
    expect(toldEntries({ ...record, facts: [{ ...told, owner: undefined }] }, () => ['db'], () => false, keyOf)[0]!.role).toBe('the unit that configures it')
  })
})
