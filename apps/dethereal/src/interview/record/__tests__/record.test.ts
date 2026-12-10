import { describe, expect, it } from 'vitest'
import {
  applyServerKeys,
  applySidecarPatch,
  emptyRecord,
  normaliseAsked,
  parseRecord,
  RECORD_MAX_BYTES,
  RecordError,
  remapRecord,
  RemapError,
  reconcileRecord,
  serializeRecord,
  SidecarError,
  sortRecord,
  translateId,
  type InterviewRecord,
} from '../index.js'
import { FACT_LIST_MAX, FACTS_MAX, NO_FLOW_MAX, SAVED_NAMES_MAX, savedNamesFor, type Fact, type Group } from '../schema.js'
import { canonicalJson } from '../../../utils/canonical-json.js'
import { sha256Hex } from '../../../utils/hash.js'

/** A record with something in every section. */
function full(): InterviewRecord {
  return {
    version: 1,
    ids: [{ local: 'c-api', platform: 'P-API' }, { local: 'c-db' }],
    values: {
      'c-api': { accepts_alg_none: { basis: 'change_set', value: false, source: 'change_set', written_by_server: true } },
      'c-db': { encryption_at_rest: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } },
    },
    sidecar_sha256: null,
  }
}

const parse = (o: unknown) => parseRecord(Buffer.from(JSON.stringify(o)))

function refusal(fn: () => unknown): RecordError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(RecordError)
    return err as RecordError
  }
  throw new Error('not refused')
}

describe('the record', () => {
  it('round-trips, with the same bytes from shuffled input', () => {
    const r = full()
    const once = serializeRecord(r)
    expect(parseRecord(Buffer.from(once))).toEqual(parseRecord(Buffer.from(serializeRecord(parseRecord(Buffer.from(once))))))
    const shuffled = full()
    shuffled.ids.reverse()
    shuffled.values = Object.fromEntries(Object.entries(shuffled.values).reverse())
    expect(serializeRecord(shuffled)).toBe(once)
    expect(serializeRecord(parseRecord(Buffer.from(once)))).toBe(once)
  })

  it('sorts its lists', () => {
    const r = full()
    r.ids.reverse()
    expect(parseRecord(Buffer.from(serializeRecord(r))).ids.map((e) => e.local)).toEqual(['c-api', 'c-db'])
  })

  it('reads empty lists of facts and groups, leaving them out of the next write', () => {
    const read = parse({ ...full(), facts: [], groups: [] })
    expect(read).toEqual(full())
    expect(serializeRecord(read)).toBe(serializeRecord(full()))
  })

  it('is empty when there is no file', () => {
    expect(parseRecord(null)).toEqual(emptyRecord())
  })

  it.each([
    ['an unknown top-level key', (r: any) => { r.extra = 1 }, '$.<key #4>'],
    ['an unknown key in a value', (r: any) => { r.values['c-api'].accepts_alg_none.at = 'x' }, '$.values.<key #0>.<key #0>.<key #4>'],
    ['a missing key', (r: any) => { delete r.values }, '$.values'],
    ['a bad id', (r: any) => { r.ids[0].local = '../x' }, '$.ids[0].local'],
    ['a value with both value and sha256', (r: any) => { r.values['c-api'].accepts_alg_none.sha256 = 'a'.repeat(64) }, '$.values.<key #0>.<key #0>'],
    ['written_by_server not true', (r: any) => { r.values['c-api'].accepts_alg_none.written_by_server = false }, '$.values.<key #0>.<key #0>.written_by_server'],
    ['a control character', (r: any) => { r.values['c-api'].accepts_alg_none.value = 'a\u0007b' }, '$.values.<key #0>.<key #0>.value'],
    ['ids equal once case-folded', (r: any) => { r.ids.push({ local: 'C-API' }) }, '$.ids[2]'],
    ['a values key equal once case-folded', (r: any) => { r.values['C-API'] = r.values['c-api'] }, '$.values.<key #2>'],
    ['another version', (r: any) => { r.version = 2 }, '$.version'],
    ['a __proto__ key in values', (r: any) => { Object.defineProperty(r.values, '__proto__', { value: {}, enumerable: true }) }, '$.values.<key #2>'],
  ])('refuses %s, naming the place by the schema only', (_what, change, at) => {
    const r = JSON.parse(JSON.stringify(full()))
    change(r)
    const err = refusal(() => parse(r))
    expect(err.code).toBe('RECORD_INVALID')
    expect(err.at).toBe(at)
    expect(err.message).not.toMatch(/c-api|accepts_alg_none/)
  })

  it('refuses a record past 2 MB, on write and on read', () => {
    const r = full()
    r.values = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`c-${i}`, { notes: { basis: 'change_set', value: 'x'.repeat(1900), source: 'change_set', written_by_server: true as const } }]))
    expect(refusal(() => serializeRecord(r)).code).toBe('RECORD_TOO_LARGE')
    expect(refusal(() => parseRecord(Buffer.alloc(RECORD_MAX_BYTES + 1, 0x20))).code).toBe('RECORD_TOO_LARGE')
  })

  it('holds no time, question text or ordering of its own', () => {
    const out = serializeRecord(full())
    expect(out).not.toMatch(/"at"|\d{4}-\d{2}-\d{2}T/)
    expect(out).not.toContain('turn_ids')
  })
})

describe('a save\'s additions and removals', () => {
  const saved = { save_id: 'save-1', added: ['Queue', 'API'], removed: ['Old FTP'], added_total: 2, removed_total: 1 }

  it('round-trip, the names sorted, and are shown for their own save only', () => {
    const r = parse({ ...full(), last_save: saved })
    expect(JSON.parse(serializeRecord(r)).last_save).toEqual({ ...saved, added: ['API', 'Queue'] })
    expect(savedNamesFor(r, 'save-1')).toEqual({ added: ['Queue', 'API'], removed: ['Old FTP'], added_total: 2, removed_total: 1 })
    expect(savedNamesFor(r, 'save-2')).toEqual({})
    expect(savedNamesFor(full(), 'save-1')).toEqual({})
  })

  it('refuse a bad save id, too many names, an empty or unbounded name, and a total below the names kept', () => {
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, save_id: 'a b' } })).at).toBe('$.last_save.save_id')
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, added: Array.from({ length: SAVED_NAMES_MAX + 1 }, (_, i) => `n${i}`), added_total: 99 } })).at).toBe('$.last_save.added')
    expect(parse({ ...full(), last_save: { ...saved, added: Array.from({ length: SAVED_NAMES_MAX }, (_, i) => `n${i}`), added_total: 99 } }).last_save?.added).toHaveLength(SAVED_NAMES_MAX)
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, removed: [''] } })).at).toBe('$.last_save.removed[0]')
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, removed: ['x'.repeat(201)] } })).at).toBe('$.last_save.removed[0]')
    expect(parse({ ...full(), last_save: { ...saved, removed: ['x'.repeat(200)] } }).last_save?.removed).toEqual(['x'.repeat(200)])
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, added_total: 1 } })).at).toBe('$.last_save.added_total')
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, removed_total: 0.5 } })).at).toBe('$.last_save.removed_total')
    expect(refusal(() => parse({ ...full(), last_save: { ...saved, extra: 1 } })).at).toMatch(/^\$\.last_save/)
  })
})

describe('the parts a read-back listed as having no flow', () => {
  it('round-trip, the shown ids sorted and the last list in its order', () => {
    const r = parse({ ...full(), no_flow_shown: ['c-b', 'c-a'], no_flow_last: { turn_id: 't-1', ids: ['c-b', 'c-a'] } })
    const out = JSON.parse(serializeRecord(r))
    expect(out.no_flow_shown).toEqual(['c-a', 'c-b'])
    expect(out.no_flow_last).toEqual({ turn_id: 't-1', ids: ['c-b', 'c-a'] })
    expect(JSON.parse(serializeRecord(full())).no_flow_shown).toBeUndefined()
  })

  it('refuse a bad or repeated id, a bad turn id, and a last list past its cap', () => {
    expect(refusal(() => parse({ ...full(), no_flow_shown: ['c-a', 'C-A'] })).at).toBe('$.no_flow_shown[1]')
    expect(refusal(() => parse({ ...full(), no_flow_shown: [''] })).at).toBe('$.no_flow_shown[0]')
    expect(refusal(() => parse({ ...full(), no_flow_last: { turn_id: 'a b', ids: [] } })).at).toBe('$.no_flow_last.turn_id')
    expect(refusal(() => parse({ ...full(), no_flow_last: { turn_id: 't-1', ids: Array.from({ length: NO_FLOW_MAX + 1 }, (_, i) => `c-${i}`) } })).at).toBe('$.no_flow_last.ids')
    expect(refusal(() => parse({ ...full(), no_flow_last: { turn_id: 't-1', ids: [], extra: 1 } })).at).toMatch(/^\$\.no_flow_last/)
  })
})

describe('the remap', () => {
  const mapping = new Map([['c-db', 'P-DB'], ['c-legacy', 'P-LEG'], ['fl-1', 'P-FL1'], ['b-vpc', 'P-VPC'], ['c-queue', 'P-Q']])

  it('re-keys every place an element id appears: the id list and the values', () => {
    const r = remapRecord(full(), mapping)
    expect(r.ids).toEqual([{ local: 'c-api', platform: 'P-API' }, { local: 'c-db', platform: 'P-DB' }])
    expect(r.values['P-DB']).toEqual(full().values['c-db'])
    expect(r.values['c-db']).toBeUndefined()
    expect(() => serializeRecord(r)).not.toThrow()
  })

  it('is idempotent', () => {
    const once = remapRecord(full(), mapping)
    expect(remapRecord(once, mapping)).toEqual(once)
  })

  it('merges into entries a turn wrote under the platform id, those winning', () => {
    const r = full()
    r.values['c-db'] = { encryption_at_rest: { basis: 'fact', value: true, source: 'fact:f-tls', written_by_server: true }, logging: { basis: 'person', value: true, source: 'turn:t-1', written_by_server: true } }
    r.values['P-DB'] = { encryption_at_rest: { basis: 'person', value: false, source: 'turn:t-2', written_by_server: true } }
    const out = remapRecord(r, mapping)
    expect(out.values['P-DB']).toEqual({ encryption_at_rest: r.values['P-DB']!.encryption_at_rest, logging: r.values['c-db']!.logging })
    expect(out.values['c-db']).toBeUndefined()
  })

  it('refuses two local ids mapping to one platform id, changing nothing', () => {
    const r = full()
    expect(() => remapRecord(r, new Map([['c-db', 'P-X'], ['c-api', 'p-x']]))).toThrow(RemapError)
    expect(r).toEqual(full())
  })

  it('refuses a platform id another, unmoved, id already has', () => {
    expect(() => remapRecord(full(), new Map([['c-db', 'P-API']]))).toThrow(RemapError)
  })

  it('keeps ids the mapping does not name', () => {
    expect(remapRecord(full(), new Map()).values).toEqual(full().values)
  })

  it('translates a pre-push id only to a current platform id', () => {
    const r = full()
    expect(translateId(r, 'c-api', new Set(['P-API']))).toBe('P-API')
    expect(translateId(r, 'P-API', new Set(['P-API']))).toBe('P-API')
    expect(translateId(r, 'c-api', new Set(['c-api', 'P-API']))).toBe('c-api')
    expect(translateId(r, 'c-api', new Set(['P-OTHER']))).toBeNull()
    expect(translateId(r, 'c-db', new Set([]))).toBeNull()
  })

  it('reconciles to nothing seen when the platform deleted and changed nothing', () => {
    const r = full()
    expect(reconcileRecord(r, { deleted: [], changed: new Set(), platformValues: new Map<string, Record<string, unknown>>([['c-api', { accepts_alg_none: false }], ['c-db', { encryption_at_rest: true }]]) })).toEqual({ record: sortRecord(r), not_landed: [], conflicts: [] })
  })

  it('keeps a deleted element\'s values and id', () => {
    const r = reconcileRecord(full(), { deleted: ['c-api'], changed: new Set(['c-api']), platformValues: new Map() })
    expect(r.record.values['c-api']).toEqual(full().values['c-api'])
    expect(r.record.ids).toEqual(full().ids)
  })

  it('settles a pending clear by what the platform holds: landed, not landed, or edited', () => {
    const was = sha256Hex(canonicalJson('mfa'))
    const cleared = { basis: 'cleared', value: null, source: 'turn', written_by_server: true as const, was_sha256: was }
    const rec = (): InterviewRecord => ({ ...full(), values: { 'c-1': { auth: cleared }, 'c-2': { auth: cleared }, 'c-3': { auth: cleared }, 'c-4': { auth: cleared } } })
    const r = reconcileRecord(rec(), {
      deleted: [], changed: new Set(),
      platformValues: new Map<string, Record<string, unknown>>([['c-1', { auth: null }], ['c-2', { auth: 'mfa' }], ['c-3', { auth: 'password' }], ['c-4', {}]]),
    })
    expect(r.record.values['c-1']).toBeUndefined()
    expect(r.record.values['c-4']).toBeUndefined()
    expect(r.record.values['c-2']!.auth).toEqual(cleared)
    expect(r.not_landed).toEqual([{ elementId: 'c-2', field: 'auth' }])
    expect(r.record.values['c-3']!.auth).toEqual({ ...cleared, edited: true })
  })

  it('marks a server value the platform changed as the person\'s edit, only where the platform changed the element', () => {
    const rec = (): InterviewRecord => ({ ...full(), values: {
      'c-1': { auth: { basis: 'change_set', value: 'sso', source: 'change_set', written_by_server: true } },
      'c-2': { auth: { basis: 'change_set', sha256: sha256Hex(canonicalJson('sso')), source: 'change_set', written_by_server: true } },
      'c-3': { auth: { basis: 'change_set', value: 'sso', source: 'change_set', written_by_server: true, edited: true } },
    } })
    const platformValues = new Map<string, Record<string, unknown>>([['c-1', { auth: 'password' }], ['c-2', { auth: 'password' }], ['c-3', { auth: 'none' }]])
    // A refused save's unsaved value differs from the platform's too: only an element the platform changed counts.
    const untouched = reconcileRecord(rec(), { deleted: [], changed: new Set(), platformValues })
    expect(untouched.record.values['c-1']!.auth!.edited).toBeUndefined()
    expect(untouched.record.values['c-2']!.auth!.edited).toBeUndefined()
    const r = reconcileRecord(rec(), { deleted: [], changed: new Set(['c-1', 'c-2', 'c-3']), platformValues })
    expect(r.record.values['c-1']!.auth!.edited).toBe(true)
    expect(r.record.values['c-2']!.auth!.edited).toBe(true)
    expect(reconcileRecord(rec(), { deleted: [], changed: new Set(['c-1']), platformValues: new Map([['c-1', { auth: 'sso' }]]) }).record.values['c-1']!.auth!.edited).toBeUndefined()
    // After a refused save, this machine's unsaved value on an element the platform changed is a conflict, not an edit.
    const c = reconcileRecord(rec(), { deleted: [], changed: new Set(['c-1', 'c-2']), platformValues, unsaved: new Set(['c-1']) })
    expect(c.conflicts).toEqual([{ elementId: 'c-1', field: 'auth' }])
    expect(c.record.values['c-2']!.auth!.edited).toBe(true)
    expect(c.record.values['c-1']!.auth!.edited).toBeUndefined()
  })
})

describe('the sidecar', () => {
  it('replaces the keys a patch names and keeps the rest', () => {
    expect(applySidecarPatch({ stage: 'p1', notes: ['a'], unpushed: ['x'] }, { stage: 'p2' })).toEqual({ stage: 'p2', notes: ['a'], unpushed: ['x'] })
  })

  it('keeps a declined field\'s asked as a date only', () => {
    const next = applySidecarPatch({}, { declined: [{ element: 'c-api', field: 'mfa', asked: '2026-12-01T10:11:12.345Z' }, { element: 'c-db', field: 'x', asked: '2026-12-01' }] })
    expect(next.declined).toEqual([{ element: 'c-api', field: 'mfa', asked: '2026-12-01' }, { element: 'c-db', field: 'x', asked: '2026-12-01' }])
  })

  it('keeps asked deduplicated and sorted, with no time in it', () => {
    const F = 'authentication_type'
    const G = 'encryption_at_rest'
    expect(normaliseAsked([{ element: 'b', field: F }, { element: 'a', field: G }, { element: 'b', field: F }, { element: 'a', field: F }]))
      .toEqual([{ element: 'a', field: F }, { element: 'a', field: G }, { element: 'b', field: F }])
    // Every entry is rebuilt in its one shape: other keys (times among them), a non-floor field, a malformed question
    // are dropped, never refused.
    for (const k of ['at', 'asked_at', 'timestamp', 'note']) expect(normaliseAsked([{ element: 'a', field: F, [k]: 'x' }])).toEqual([{ element: 'a', field: F }])
    expect(normaliseAsked([{ element: 'a', field: F, question: { id: 'q-1', part: 'p2', at: '2026-12-01T10:00:00Z' } }])).toEqual([{ element: 'a', field: F, question: { id: 'q-1', part: 'p2' } }])
    expect(normaliseAsked([{ element: 'a', field: F, question: { id: 'bad id', part: { x: 1 } } }])).toEqual([{ element: 'a', field: F, question: { id: null, part: null } }])
    expect(normaliseAsked([{ element: 'a' }, 'x', null, { element: 'a', field: 'favourite' }, { element: 'a\u202e', field: F }, { element: 'a', field: F }])).toEqual([{ element: 'a', field: F }])
    expect(normaliseAsked('not a list')).toEqual([])
    expect(applyServerKeys({ stage: 's' }, { asked: [{ element: 'b', field: F }, { element: 'a', field: G }] }).asked).toEqual([{ element: 'a', field: G }, { element: 'b', field: F }])
  })
})

describe('facts and groups', () => {
  const GROUP: Group = { id: 'g_staff', name: 'staff', elements: ['c-staff'] }
  const fact = (extra: Partial<Fact> = {}): Fact => ({
    id: 'f_1', kind: 'sign_in', words: 'staff sign in through Entra', certainty: 'seen', state: 'confirmed', user_groups: ['g_staff'],
    confirmed: [{ elementId: 'c-api', how: 'carried' }], shown: ['c-api'], exceptions: [], likely_different: ['c-db'], enforcing_place: 'c-idp', ...extra,
  })
  const withFacts = (facts: Fact[] = [fact()], groups: Group[] = [GROUP]): InterviewRecord => ({ ...full(), facts, groups })

  it('round-trip with every list sorted', () => {
    const r = withFacts([fact({ shown: ['c-z', 'c-api'], likely_different: ['c-y', 'c-db'] }), fact({ id: 'f_0', kind: 'at_rest', user_groups: undefined, confirmed: [], state: 'open', shown: [], likely_different: [] })])
    const once = serializeRecord(r)
    const back = parseRecord(Buffer.from(once))
    expect(back.facts!.map((f) => f.id)).toEqual(['f_0', 'f_1'])
    expect(back.facts![1]!.shown).toEqual(['c-api', 'c-z'])
    expect(serializeRecord(back)).toBe(once)
  })

  it.each([
    ['an element in two lists', { likely_different: ['c-api'] }, '$.facts[0].lists[1]'],
    ['hops off a transit fact', { hop_buckets: ['internal'] }, '$.facts[0].hop_buckets'],
    ['a sign-in fact with no group', { user_groups: [] }, '$.facts[0].user_groups'],
    ['groups off a sign-in fact', { kind: 'at_rest' }, '$.facts[0].user_groups'],
    ['an owner on a seen fact', { owner: 'group IT' }, '$.facts[0].owner'],
    ['a told fact with confirmations', { certainty: 'told', owner: 'group IT' }, '$.facts[0].confirmed'],
    ['an open fact with confirmations', { state: 'open' }, '$.facts[0].state'],
    ['a confirmed fact with none', { confirmed: [] }, '$.facts[0].state'],
    ['a retracted fact still confirming', { state: 'retracted' }, '$.facts[0].state'],
    ['a quarantined fact with something shown', { quarantined: true }, '$.facts[0].shown'],
    ['an unknown key', { hops: [] }, '$.facts[0].<key #11>'],
    ['a replaced fact not in the record', { replaces: 'f_9' }, '$.facts[0].replaces'],
    ['a group not in the record', { user_groups: ['g_other'] }, '$.facts[0].user_groups'],
    ['a bad confirmation', { confirmed: [{ elementId: 'c-api', how: 'maybe' }] }, '$.facts[0].confirmed[0].how'],
    ['an exception\'s bad turn', { exceptions: [{ elementId: 'c-x', words: 'w', turn: 'a b' }] }, '$.facts[0].exceptions[0].turn'],
    ['named parts off a sign-in fact', { kind: 'transit', user_groups: undefined, elements: ['c-api'] }, '$.facts[0].elements'],
    ['an empty list of named parts', { elements: [] }, '$.facts[0].elements'],
  ] as Array<[string, Record<string, unknown>, string]>)('refuse %s', (_what, extra, at) => {
    const err = refusal(() => parse(withFacts([{ ...fact(), ...extra } as Fact])))
    expect(err.at).toBe(at)
  })

  it('hold the parts a sign-in names, sorted, re-keyed by a save\'s remap', () => {
    const named = withFacts([fact({ elements: ['c-nexus', 'c-api'] })])
    expect(JSON.parse(serializeRecord(named)).facts[0].elements).toEqual(['c-api', 'c-nexus'])
    // An id the record holds only as a named part is still mapped, and gets its entry in the id list.
    const out = remapRecord(named, new Map([['c-nexus', 'P-NX']]))
    expect(out.facts![0]!.elements).toEqual(['P-NX', 'c-api'])
    expect(out.ids).toContainEqual({ local: 'c-nexus', platform: 'P-NX' })
    expect(() => serializeRecord(out)).not.toThrow()
  })

  it('keep the turn whose ops they hold, and refuse a bad one', () => {
    expect(parse({ ...withFacts(), facts_turn: 'turn-1' }).facts_turn).toBe('turn-1')
    expect(refusal(() => parse({ ...withFacts(), facts_turn: 'a b' })).at).toBe('$.facts_turn')
  })

  it('let a retracted fact keep a group since removed', () => {
    const retracted = fact({ state: 'retracted', confirmed: [], shown: [], likely_different: [], user_groups: ['g_gone'] })
    expect(parse(withFacts([retracted], [])).facts).toHaveLength(1)
  })

  it('refuse past the caps: facts not retracted, groups, and a list', () => {
    const open = (i: number) => fact({ id: `f_${i}`, kind: 'logging', user_groups: undefined, enforcing_place: undefined, state: 'open', confirmed: [], shown: [], likely_different: [] })
    const many = Array.from({ length: FACTS_MAX + 1 }, (_, i) => open(i))
    expect(refusal(() => parse(withFacts(many))).at).toBe('$.facts')
    expect(parse(withFacts(many.map((f, i) => (i === 0 ? { ...f, state: 'retracted' as const } : f)))).facts).toHaveLength(FACTS_MAX + 1)
    expect(refusal(() => parse(withFacts([], Array.from({ length: 51 }, (_, i) => ({ ...GROUP, id: `g_${i}` }))))).at).toBe('$.groups')
    expect(refusal(() => parse(withFacts([open(1)].map((f) => ({ ...f, likely_different: Array.from({ length: FACT_LIST_MAX + 1 }, (_, i) => `c-${i}`) }))))).at).toBe('$.facts[0].likely_different')
  })

  it('refuse a value whose basis and source don\'t go together', () => {
    const r = JSON.parse(JSON.stringify(full()))
    r.values['c-api'].accepts_alg_none.source = 'turn'
    expect(refusal(() => parse(r)).at).toBe('$.values.<key #0>.<key #0>.source')
    r.values['c-api'].accepts_alg_none = { basis: 'cleared', value: null, source: 'turn', written_by_server: true }
    expect(() => parse(r)).not.toThrow()
  })

  it('are remapped wherever they name an element, and a group\'s elements', () => {
    const r = remapRecord(withFacts(), new Map([['c-api', 'P-API2'], ['c-db', 'P-DB'], ['c-idp', 'P-IDP'], ['c-staff', 'P-STAFF']]))
    expect(r.facts![0]).toMatchObject({ enforcing_place: 'P-IDP', confirmed: [{ elementId: 'P-API2', how: 'carried' }], shown: ['P-API2'], likely_different: ['P-DB'], user_groups: ['g_staff'] })
    expect(r.groups![0]!.elements).toEqual(['P-STAFF'])
    expect(() => serializeRecord(r)).not.toThrow()
  })

  it('keep a stated difference when a local id and its platform id meet in one fact', () => {
    // A turn after the push confirmed the element under its platform id; the local id was excepted before.
    const met = fact({ confirmed: [{ elementId: 'P-DB', how: 'bulk' }], likely_different: [], exceptions: [{ elementId: 'c-db', words: 'own keys' }] })
    const r = remapRecord(withFacts([met]), new Map([['c-db', 'P-DB']]))
    expect(r.facts![0]).toMatchObject({ exceptions: [{ elementId: 'P-DB', words: 'own keys' }], confirmed: [], state: 'open' })
    expect(() => serializeRecord(r)).not.toThrow()
  })

  it('see an id a fact holds when two ids map to one platform id', () => {
    expect(() => remapRecord(withFacts(), new Map([['c-idp', 'P-X'], ['c-db', 'P-X']]))).toThrow(RemapError)
  })

  it('lose a deleted element from what a fact confirmed, showed and named, keeping its exception', () => {
    const f = fact({ confirmed: [{ elementId: 'c-api', how: 'named' }, { elementId: 'c-web', how: 'bulk' }], shown: ['c-api', 'c-web'], exceptions: [{ elementId: 'c-old', words: 'own login' }] })
    const r = reconcileRecord(withFacts([f]), { deleted: ['c-web', 'c-db', 'c-old'], changed: new Set(), platformValues: new Map() })
    expect(r.record.facts![0]).toMatchObject({ confirmed: [{ elementId: 'c-api', how: 'named' }], shown: ['c-api'], likely_different: [], exceptions: [{ elementId: 'c-old', words: 'own login' }] })
  })

  it('carry nothing, demoted, once the enforcing place is deleted', () => {
    const r = reconcileRecord(withFacts(), { deleted: ['c-idp'], changed: new Set(), platformValues: new Map() })
    expect(r.record.facts![0]).toMatchObject({ confirmed: [], state: 'demoted', likely_different: ['c-api', 'c-db'] })
    expect(() => serializeRecord(r.record)).not.toThrow()
  })
})

describe('a fact\'s controls', () => {
  const control = (extra: Record<string, unknown> = {}) => ({ key: 'k-mfa', classId: 'cls-mfa', name: 'Entra MFA', class: { name: 'Multi-Factor Authentication' }, fields: { mfa_required: true, methods: ['totp', 'push'] }, supports: ['c-api', 'c-web'], pushed: 'none', ...extra })
  const withControls = (controls: unknown[]): InterviewRecord => ({
    ...full(),
    groups: [{ id: 'g_staff', name: 'staff', elements: ['c-staff'] }],
    facts: [{ id: 'f_1', kind: 'sign_in', words: 'staff sign in through Entra', certainty: 'seen', state: 'open', user_groups: ['g_staff'], confirmed: [], shown: [], exceptions: [], likely_different: [], controls } as never],
  })

  it('round-trip, sorted, and are left out when there are none', () => {
    const r = withControls([control({ key: 'k-z', supports: ['c-web', 'c-api'] }), control()])
    const back = parseRecord(Buffer.from(serializeRecord(r)))
    expect(back.facts![0]!.controls!.map((c) => c.key)).toEqual(['k-mfa', 'k-z'])
    expect(back.facts![0]!.controls![1]!.supports).toEqual(['c-api', 'c-web'])
    expect(back.facts![0]!.controls![0]!.fields).toEqual({ mfa_required: true, methods: ['totp', 'push'] })
    expect(serializeRecord(withControls([]))).not.toContain('"controls"')
  })

  it.each([
    ['an unknown pushed state', [control({ pushed: 'maybe' })], '$.facts[0].controls[0].pushed'],
    ['a key twice', [control(), control()], '$.facts[0].controls[1]'],
    ['an unknown key', [control({ extra: 1 })], '$.facts[0].controls[0].<key #7>'],
    ['a name too long', [control({ name: 'n'.repeat(201) })], '$.facts[0].controls[0].name'],
    ['a field value that is no JSON scalar or list', [control({ fields: { x: { nested: true } } })], '$.facts[0].controls[0].fields.<key #0>'],
    ['too many fields', [control({ fields: Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`f${i}`, true])) })], '$.facts[0].controls[0].fields'],
    ['too many controls', Array.from({ length: 51 }, (_, i) => control({ key: `k-${i}` })), '$.facts[0].controls'],
  ] as Array<[string, unknown[], string]>)('refuse %s', (_what, controls, at) => {
    expect(refusal(() => parse(withControls(controls))).at).toBe(at)
  })

  it('are remapped: the elements they support and are attached to, and the platform control', () => {
    const r = remapRecord(withControls([control({ controlId: 'ctl-local', pushed: 'supported', attached: ['c-web', 'c-api'] })]), new Map([['c-api', 'P-API2'], ['ctl-local', 'P-CTL']]))
    expect(r.facts![0]!.controls![0]).toMatchObject({ supports: ['P-API2', 'c-web'], controlId: 'P-CTL' })
    expect(parseRecord(Buffer.from(serializeRecord(r))).facts![0]!.controls![0]!.attached).toEqual(['P-API2', 'c-web'])
  })

  it('lose a deleted element from what they support', () => {
    const r = reconcileRecord(withControls([control()]), { deleted: ['c-web'], changed: new Set(), platformValues: new Map() })
    expect(r.record.facts![0]!.controls![0]!.supports).toEqual(['c-api'])
  })
})

describe('placements', () => {
  const placed = (places: string[]): InterviewRecord => ({ ...full(), placements: { 'd-orders': { places } } })

  it('round-trip sorted, and are left out when there are none', () => {
    const back = parseRecord(Buffer.from(serializeRecord(placed(['flow:f-q:c-api:c-db', 'component:c-db:STORE']))))
    expect(back.placements).toEqual({ 'd-orders': { places: ['component:c-db:STORE', 'flow:f-q:c-api:c-db'] } })
    expect(serializeRecord(full())).not.toContain('"placements"')
  })

  it.each([
    ['a place of no kind', 'thing:c-db'],
    ['a component with no type', 'component:c-db'],
    ['a flow with one end', 'flow:f-q:c-api'],
  ])('refuse %s', (_what, place) => {
    expect(refusal(() => parse(placed([place]))).at).toBe('$.placements.<key #0>.places[0]')
  })

  it('are remapped: the item and every id a place names', () => {
    const r = remapRecord(placed(['component:c-db:STORE', 'flow:f-q:c-api:c-db']), new Map([['d-orders', 'P-ORD'], ['c-db', 'P-DB'], ['f-q', 'P-FQ']]))
    expect(r.placements).toEqual({ 'P-ORD': { places: ['component:P-DB:STORE', 'flow:P-FQ:c-api:P-DB'] } })
    expect(() => serializeRecord(r)).not.toThrow()
  })
})


describe('class-check answers', () => {
  const withAnswers = (answers: unknown[]) => ({ ...full(), answers })

  it('round-trips, sorted by element and field, and is omitted while there are none', () => {
    const r = parse(withAnswers([
      { classId: 'cls-2', field: 'tls_enforced', elementId: 'c-db', verdict: 'handed:developer' },
      { classId: 'cls-1', field: 'mfa_enforced', elementId: 'c-api', verdict: 'open' },
      { classId: 'cls-1', field: 'auth_mode', elementId: 'c-api', verdict: 'enum:OIDC' },
    ]))
    const bytes = serializeRecord(r)
    expect(JSON.parse(bytes).answers.map((a: { field: string }) => a.field)).toEqual(['auth_mode', 'mfa_enforced', 'tls_enforced'])
    expect(serializeRecord(parseRecord(Buffer.from(bytes)))).toBe(bytes)
    expect(serializeRecord(full())).not.toContain('answers')
  })

  it('refuses an unknown verdict, an empty role, a second answer for one element and field, and a key it does not know', () => {
    expect(refusal(() => parse(withAnswers([{ classId: 'c', field: 'f', elementId: 'e', verdict: 'maybe' }]))).message).toContain('$.answers[0].verdict')
    expect(refusal(() => parse(withAnswers([{ classId: 'c', field: 'f', elementId: 'e', verdict: 'handed:' }]))).message).toContain('$.answers[0].verdict')
    expect(refusal(() => parse(withAnswers([
      { classId: 'c', field: 'f', elementId: 'e', verdict: 'holds' },
      { classId: 'c2', field: 'f', elementId: 'E', verdict: 'doesnt' },
    ]))).message).toContain('$.answers[1]')
    expect(refusal(() => parse(withAnswers([{ classId: 'c', field: 'f', elementId: 'e', verdict: 'holds', qid: 'q_x' }]))).message).toContain('$.answers[0]')
  })

  it('follows the platform id in the remap; an answer already under it is kept', () => {
    const r = remapRecord(parse(withAnswers([
      { classId: 'cls-1', field: 'mfa_enforced', elementId: 'c-api', verdict: 'holds' },
      { classId: 'cls-1', field: 'mfa_enforced', elementId: 'P-API2', verdict: 'doesnt' },
      { classId: 'cls-1', field: 'tls_enforced', elementId: 'c-api', verdict: 'open' },
    ])), new Map([['c-api', 'P-API2']]))
    expect(r.answers).toEqual([
      { classId: 'cls-1', field: 'mfa_enforced', elementId: 'P-API2', verdict: 'doesnt' },
      { classId: 'cls-1', field: 'tls_enforced', elementId: 'P-API2', verdict: 'open' },
    ])
  })
})
