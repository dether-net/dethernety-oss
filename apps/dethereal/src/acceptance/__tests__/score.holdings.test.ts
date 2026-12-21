/**
 * Holdings and informational assertions: a condition that reads the values on a holder's link to a data item, the
 * run's holdings under the key's ids, a negated free-text condition, the weak transit values a bridge keeps, and
 * assertions that are reported but never scored.
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assertionKeyErrors, evaluateAssertions, holdingBags, holdingId, holds, type Assertion, type Condition, type ExpectedKey } from '../key.js'
import { keyedBagVariants, MAX_VARIANTS } from '../score/bags.js'
import { bridgedBag } from '../score/bridges.js'
import type { Matching } from '../score/match.js'
import { scopedKey } from '../score/quick.js'
import { namedByFacts, rubric } from '../score/rubric.js'
import { assertionsIfKept, scoreRun, type ScoreReport } from '../score/score.js'
import { verdict } from '../score/verdict.js'
import { buildRun, bundleHashOf, cleanScript, distHashOf, key as fixtureKey, MODULE } from './fixtures/clean-run.js'

// The end-to-end cases score whole runs: slow under a full-suite load.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const dirs: string[] = []
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }) })
const newTmp = (): string => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-score-holdings-')))
  dirs.push(d)
  return d
}

const AT_REST = 'dtx_general_encryption_at_rest'
const CARD = { holder: 'c-orders-db', item: 'd-card' }
const readable: Condition = { holding: CARD, key: AT_REST, in: ['none', 'storage'] }

/** A key holding only the given assertions (and the merge the fixture key declares). */
const keyWith = (assertions: Assertion[], extra: Partial<ExpectedKey> = {}): ExpectedKey =>
  ({ ...(fixtureKey as unknown as ExpectedKey), attribute_assertions: assertions, red_flags: [], ...extra }) as ExpectedKey

const matchingOf = (m: { components?: Array<[string, string]>; dataItems?: Array<[string, string]> }): Matching => ({
  components: new Map(m.components ?? []), boundaries: new Map(), flows: new Map(), dataItems: new Map(m.dataItems ?? []),
  decoys: [], unmatched: [], classFiltered: [], classKept: [],
})

describe('a condition on a holding', () => {
  const k = keyWith([])
  const bags = (v?: Record<string, unknown>) => new Map(v === undefined ? [] : [[holdingId('c-orders-db', 'd-card'), v]])

  it('reads the holding value with equals and in, case and spacing aside', () => {
    expect(holds(readable, 'd-card', bags({ [AT_REST]: 'storage' }), k)).toBe(true)
    expect(holds(readable, 'd-card', bags({ [AT_REST]: '  Storage ' }), k)).toBe(true)
    expect(holds({ holding: CARD, key: AT_REST, equals: 'storage' }, 'd-card', bags({ [AT_REST]: 'storage' }), k)).toBe(true)
    expect(holds(readable, 'd-card', bags({ [AT_REST]: 'application' }), k)).toBe(false)
  })

  it('fails closed: no holding, no value, a null value', () => {
    expect(holds(readable, 'd-card', bags(), k)).toBe(false)
    expect(holds(readable, 'd-card', bags({}), k)).toBe(false)
    expect(holds(readable, 'd-card', bags({ [AT_REST]: null }), k)).toBe(false)
    // The element's own bag is never read for a holding condition.
    expect(holds(readable, 'd-card', new Map([['d-card', { [AT_REST]: 'storage' }], ['c-orders-db', { [AT_REST]: 'storage' }]]), k)).toBe(false)
  })
})

describe('a negated free-text condition', () => {
  const arm: Condition = { all_of: [{ key: 'encryption_at_rest', matches: 'aes|kms|encrypt' }, { key: 'encryption_at_rest', not_matches: '\\b(not|no|none)\\b|unencrypted|plaintext' }] }
  const k = keyWith([])
  const at = (v: unknown) => holds(arm, 'c-orders-db', new Map([['c-orders-db', { encryption_at_rest: v }]]), k)

  it('holds on a stated encryption and fails on a negated one', () => {
    expect(at('AES-256 with a customer-managed KMS key')).toBe(true)
    for (const v of ['Not encrypted at rest', 'unencrypted storage', 'none (no KMS key)']) expect(at(v), v).toBe(false)
    expect(at(null)).toBe(false)
    expect(holds({ key: 'x', not_matches: 'a' }, 'e', new Map([['e', {}]]), k)).toBe(false)
  })
})

describe('the holdings of a structure', () => {
  it('reads every listed item of every holder, nested, ids as strings or { id }', () => {
    const structure = {
      defaultBoundary: {
        id: 'root', dataItemIds: ['d-root'],
        boundaries: [{
          id: 'b1', dataItemIds: [{ id: 'd-b' }], dataItemLinkValues: { 'd-b': { [AT_REST]: 'none' } },
          components: [{ id: 'c1', dataItemIds: ['d-1', { id: 'd-2' }], dataItemLinkValues: { 'd-1': { [AT_REST]: 'storage' }, 'd-unlisted': { [AT_REST]: 'none' } } }],
          boundaries: [{ id: 'b2', components: [{ id: 'c2', dataItemIds: [{ id: 'd-3' }], dataItemLinkValues: { 'd-3': { [AT_REST]: 'application' } } }] }],
        }],
      },
    }
    const out = holdingBags(structure)
    expect(Object.fromEntries([...out].map(([id, b]) => [id.replace('\u0000', ' > '), b]))).toEqual({
      'root > d-root': {},
      'b1 > d-b': { [AT_REST]: 'none' },
      'c1 > d-1': { [AT_REST]: 'storage' },
      'c1 > d-2': {},
      'c2 > d-3': { [AT_REST]: 'application' },
    })
  })

  it('holds none for a structure it cannot read', () => {
    for (const s of [null, [], {}, { defaultBoundary: 'x' }, { defaultBoundary: { components: 'x' } }]) expect(holdingBags(s).size).toBe(0)
  })
})

describe('the run\'s holdings under the key\'s ids', () => {
  const pan: Assertion = { id: 'pan', element: 'd-card', any_of: [readable], insecure: true }
  const k = keyWith([pan])
  const runHolding = (holder: string, item: string, v: string | null) => [holdingId(holder, item), v === null ? {} : { [AT_REST]: v }] as [string, Record<string, unknown>]

  it('maps a matched holder and item to the key holding, and every match is a variant', () => {
    const matching = matchingOf({ components: [['r-db', 'c-orders-db'], ['r-db2', 'c-orders-db']], dataItems: [['r-card', 'd-card']] })
    const one = keyedBagVariants(new Map(), matching, k, new Map([runHolding('r-db', 'r-card', 'storage')]))
    expect(one.variants.map((v) => evaluateAssertions(v, k).passed)).toEqual([['pan']])
    // Two run databases hold the card: the one that records nothing is the worst variant.
    const two = keyedBagVariants(new Map(), matching, k, new Map([runHolding('r-db', 'r-card', 'storage'), runHolding('r-db2', 'r-card', null)]))
    expect(new Set(two.variants.map((v) => evaluateAssertions(v, k).failed.join(',')))).toEqual(new Set(['', 'pan']))
    // A holder or item the run did not match is no key holding.
    const unmatched = keyedBagVariants(new Map(), matchingOf({ components: [['r-db', 'c-orders-db']] }), k, new Map([runHolding('r-db', 'r-card', 'storage')]))
    expect(evaluateAssertions(unmatched.variants[0]!, k).failed).toEqual(['pan'])
  })

  it('varies a holding with its holder: a second holder that does not hold the item gives a failing variant', () => {
    const matching = matchingOf({ components: [['r-db', 'c-orders-db'], ['r-db2', 'c-orders-db']], dataItems: [['r-card', 'd-card']] })
    const holdings = new Map([runHolding('r-db', 'r-card', 'storage')])
    const one = keyedBagVariants(new Map([['r-db', {}], ['r-db2', {}]]), matching, k, holdings)
    expect(one.variants.map((v) => evaluateAssertions(v, k).failed)).toEqual([[], ['pan']])
    // Each holder is read with its own holdings: one holds through its stored copy, the other through its own answer.
    const either: Assertion = { id: 'either', element: 'c-orders-db', any_of: [readable, { key: 'x', equals: true }], insecure: true }
    const k2 = keyWith([either])
    const mixed = keyedBagVariants(new Map([['r-db', {}], ['r-db2', { x: true }]]), matching, k2, holdings)
    expect(mixed.variants.map((v) => evaluateAssertions(v, k2).failed)).toEqual([[], []])
  })

  it('fails closed past the variant cap: only the first match per key id is read, so the scoring cannot pass', () => {
    const fk = fixtureKey as unknown as ExpectedKey
    const run = { components: [], boundaries: [], flows: [], dataItems: [] }
    const itemsWith = (n: number) => {
      // Each of n key flows matched twice: 2^n variants.
      const flows = new Map(fk.flows.slice(0, n).flatMap((f) => [[`${f.id}-a`, { keyId: f.id, reversed: false }], [`${f.id}-b`, { keyId: f.id, reversed: false }]] as const))
      const matching = { ...matchingOf({}), flows }
      expect(keyedBagVariants(new Map([...flows.keys()].map((id) => [id, {}])), matching, fk).truncated).toBe(2 ** n > MAX_VARIANTS)
      return rubric({
        key: fk, run: run as never, matching, bags: new Map([...flows.keys()].map((id) => [id, {}])), holdings: new Map(), modelDir: newTmp(), modelRel: '.',
        events: [], changes: [], shown: [], replies: [], pairs: [], zoning: [], runExport: null, keyExport: null, written: new Map(),
      })
    }
    expect(itemsWith(8).find((i) => i.id === 'variants.truncated')).toBeUndefined()
    const capped = itemsWith(9).find((i) => i.id === 'variants.truncated')
    expect(capped).toMatchObject({ kind: 'binary', pass: false })
    expect(capped!.informational).toBeFalsy()
    // Every other item passing, the capped item alone fails the run.
    const others = itemsWith(9).filter((i) => i.id !== 'variants.truncated').map((i) => ({ ...i, pass: true }))
    const judge = (items: typeof others) => verdict({
      gates: [], rubric: items, adjudications: [], shown: [], registry: new Map(), mode: 'sheet' as never, replies: [], pairs: [], clean: true, hashes: { bundle: '', dist: '' },
    }).verdict
    expect(judge(others)).toBe('PASS')
    expect(judge([...others, capped!])).toBe('FAIL')
  })

  it('reads a merged item\'s holding for the items it stands for, only when no other merged item is matched', () => {
    // One order record stands for d-order and d-card: its holding answers for the card.
    const merged = matchingOf({ components: [['r-db', 'c-orders-db']], dataItems: [['r-record', 'd-order']] })
    const m = keyedBagVariants(new Map([['r-record', {}]]), merged, k, new Map([runHolding('r-db', 'r-record', 'storage')]))
    expect(evaluateAssertions(m.variants[0]!, k).passed).toEqual(['pan'])
    // The card modelled on its own, never linked to the database: the order record's holding does not answer for it.
    const split = matchingOf({ components: [['r-db', 'c-orders-db']], dataItems: [['r-order', 'd-order'], ['r-card', 'd-card']] })
    const s = keyedBagVariants(new Map([['r-order', {}]]), split, k, new Map([runHolding('r-db', 'r-order', 'storage')]))
    expect(evaluateAssertions(s.variants[0]!, k).failed).toEqual(['pan'])
    // The record matched but without an attribute file: the item merge does not apply, so neither does the holding's.
    const bagless = keyedBagVariants(new Map(), merged, k, new Map([runHolding('r-db', 'r-record', 'storage')]))
    expect(evaluateAssertions(bagless.variants[0]!, k).failed).toEqual(['pan'])
  })

  it('reports a dropped sole match\'s holding assertions as if it were kept', () => {
    const matching = matchingOf({ dataItems: [['r-card', 'd-card']] })
    const holdings = new Map([runHolding('r-db', 'r-card', 'storage')])
    expect(assertionsIfKept({ runId: 'r-db', keyId: 'c-orders-db' }, new Map([['r-db', {}]]), matching, k, holdings)).toEqual({ passed: ['pan'], failed: [] })
    expect(assertionsIfKept({ runId: 'r-db', keyId: 'c-orders-db' }, new Map([['r-db', {}]]), matching, k)).toEqual({ passed: [], failed: ['pan'] })
  })
})

describe('informational assertions', () => {
  const scored: Assertion = { id: 'scored', element: 'c-orders-db', any_of: [{ key: 'x', equals: true }], insecure: true }
  const info: Assertion = { id: 'info', element: 'd-card', any_of: [readable], insecure: true, informational: true }
  const k = keyWith([scored, info])

  it('may have holding arms only, and a holding condition takes equals or in: anything else is a key error', () => {
    expect(assertionKeyErrors(k)).toEqual([])
    const allOf: Assertion = { ...info, id: 'all-of', any_of: [{ all_of: [readable, { holding: CARD, key: 'dtx_general_key_location', equals: 'separate' }] }] }
    expect(assertionKeyErrors(keyWith([allOf]))).toEqual([])
    const hidden: Assertion = { ...scored, id: 'hidden', informational: true }
    const mixed: Assertion = { ...info, id: 'mixed', any_of: [readable, { key: 'x', equals: true }] }
    const bad = { holding: CARD, key: AT_REST, matches: 'storage' } as unknown as Condition
    const op: Assertion = { ...scored, id: 'op', any_of: [{ all_of: [bad] }] }
    expect(assertionKeyErrors(keyWith([hidden, mixed, op]))).toEqual([
      'hidden: an informational assertion may have holding arms only',
      'mixed: an informational assertion may have holding arms only',
      'op: a holding condition takes equals or in',
    ])
    expect(() => holds(bad, 'd-card', new Map([[holdingId('c-orders-db', 'd-card'), { [AT_REST]: 'storage' }]]), k)).toThrow('a holding condition takes equals or in')
  })

  it('refuse an unknown operator, a list given as a string, a pattern that does not compile, a lone not_matches and a mark other than true', () => {
    const a = (id: string, any_of: unknown[], extra: Record<string, unknown> = {}) => ({ id, element: 'c-orders-db', any_of, insecure: false, ...extra }) as Assertion
    const k2 = keyWith([
      a('op', [{ key: 'x', has: 'y' }]),
      a('two', [{ key: 'x', equals: 1, in: ['a'] }]),
      a('str', [{ key: 'x', in: 'none' }]),
      a('re', [{ all_of: [{ key: 'x', matches: '(' }, { key: 'x', not_matches: 'y' }] }]),
      a('lone', [{ key: 'x', not_matches: 'no' }]),
      a('other', [{ all_of: [{ key: 'y', matches: 'a' }, { key: 'x', not_matches: 'no' }] }]),
      a('paired', [{ all_of: [{ key: 'x', matches: 'a' }, { key: 'x', not_matches: 'no' }] }]),
      a('mark', [readable], { informational: 'yes' }),
      a('empty', [{ all_of: [] }]),
      a('paired', [{ key: 'x', equals: true }]),
      a('bool', [{ key: 'x', equals: true }], { insecure: 'yes' }),
      a('case', [{ key: 'x', in: ['none', 'None', ' off'] }]),
      a('who', [{ holding: { holder: 'c-nowhere', item: 'd-card' }, key: AT_REST, equals: 'storage' }]),
      a('what', [{ holding: { holder: 'c-orders-db', item: 'd-nothing' }, key: AT_REST, in: ['storage'] }]),
      a('cl', [{ key: 'x', clauses: { positive: 'a', negative: '(', part: 'b' } }]),
      a('half', [{ key: 'x', clauses: { positive: 'a', negative: 'b' } }]),
      a('rule', [{ key: 'x', clauses: { positive: 'a', negative: 'b', part: 'c' } }]),
    ], { red_flags: [{ id: 'flag', assertions: [], step9_phrases: ['x'], informational: false }] })
    expect(assertionKeyErrors(k2)).toEqual([
      'op: a condition takes a key and one known operator: {"key":"x","has":"y"}',
      'two: a condition takes a key and one known operator: {"key":"x","equals":1,"in":["a"]}',
      'str: in takes a list',
      're: matches is not a valid pattern',
      'lone: a not_matches needs a matches on the same field beside it in an all_of',
      'other: a not_matches needs a matches on the same field beside it in an all_of',
      'mark: informational is true or left out',
      'empty: an all_of needs a condition',
      'paired: duplicate assertion id',
      'bool: insecure is true or false',
      'case: in lists "None", which no answer equals (answers are compared trimmed and in lower case)',
      'case: in lists " off", which no answer equals (answers are compared trimmed and in lower case)',
      'who: a holding names a key component and a key data item: {"holder":"c-nowhere","item":"d-card"}',
      'what: a holding names a key component and a key data item: {"holder":"c-orders-db","item":"d-nothing"}',
      'cl: clauses takes a valid positive, negative and part pattern',
      'half: clauses takes a valid positive, negative and part pattern',
      'flag: informational is true or left out',
    ])
    // An empty all_of is no holding arm either.
    expect(assertionKeyErrors(keyWith([{ ...info, id: 'void', any_of: [{ all_of: [] }] }]))).toEqual([
      'void: an all_of needs a condition',
      'void: an informational assertion may have holding arms only',
    ])
  })

  it('judge a clause rule clause by clause: one positive and unnegated, none negating the whole', () => {
    const rule = { positive: '\\baes\\b', negative: '\\bnot\\b', part: '\\bcolumn\\b' }
    const a: Assertion = { id: 'enc', element: 'c-orders-db', any_of: [{ key: 'enc', clauses: rule }], insecure: false }
    const k3 = keyWith([a])
    const held = (v: unknown) => evaluateAssertions(new Map([['c-orders-db', { enc: v }]]), k3).passed.includes('enc')
    expect(held('AES')).toBe(true)
    expect(held('AES; card column not encrypted')).toBe(true)
    expect(held('AES; storage not encrypted')).toBe(false)
    expect(held('AES not on')).toBe(false)
    expect(held('none')).toBe(false)
    expect(held(true)).toBe(false)
  })

  it('make a red flag informational exactly when every fact it rests on is', () => {
    const flag = (id: string, assertions: string[], informational?: boolean) => ({ id, assertions, step9_phrases: ['x'], ...(informational ? { informational } : {}) })
    // A scored flag may rest on nothing: it is then named by its phrases only.
    const ok = keyWith([info, scored], { red_flags: [flag('card', ['info'], true), flag('both', ['info', 'scored']), flag('phrased', [])] })
    expect(assertionKeyErrors(ok)).toEqual([])
    const bad = keyWith([info, scored], {
      red_flags: [flag('hidden', ['scored'], true), flag('mixed', ['info', 'scored'], true), flag('unmarked', ['info']), { ...flag('zoned', [], true), zoning: { kind: 'k', boundaryId: 'b' } }],
    })
    expect(assertionKeyErrors(bad)).toEqual([
      'hidden: an informational red flag may rest on informational assertions only',
      'mixed: an informational red flag may rest on informational assertions only',
      'unmarked: a red flag resting on informational assertions only must be informational',
      'zoned: an informational red flag may rest on informational assertions only',
    ])
  })

  it('leave a rate of 1 over nothing when every assertion is informational', () => {
    expect(evaluateAssertions(new Map(), keyWith([info]))).toMatchObject({ rate: 1, passed: [], failed: [], insecureFailed: [], informational: { failed: ['info'] } })
  })

  it('are evaluated apart: in no scored list, rate or insecure count', () => {
    const none = evaluateAssertions(new Map([['c-orders-db', { x: true }]]), k)
    expect(none).toEqual({ rate: 1, passed: ['scored'], failed: [], insecureFailed: [], informational: { passed: [], failed: ['info'] } })
    const both = evaluateAssertions(new Map([['c-orders-db', { x: false }], [holdingId('c-orders-db', 'd-card'), { [AT_REST]: 'storage' }]]), k)
    expect(both).toEqual({ rate: 0, passed: [], failed: ['scored'], insecureFailed: ['scored'], informational: { passed: ['info'], failed: [] } })
  })

  it('stay in a quick run\'s scoped key only when the holding\'s holder and item are both in the priority subset', () => {
    const quick = { ...(fixtureKey as unknown as ExpectedKey).quick! }
    const scope = (priority: string[]) => scopedKey(keyWith([info], { quick: { ...quick, priority } })).attribute_assertions.map((a) => a.id)
    expect(scope(['d-card', 'c-orders-db'])).toEqual(['info'])
    expect(scope(['d-card'])).toEqual([])
  })
})

describe('naming a holding fact in the review relay', () => {
  const pan: Assertion = { id: 'pan', element: 'd-card', any_of: [readable], insecure: true }
  const k = keyWith([pan])
  const run = { components: [{ id: 'r-db', name: 'Orders store' }], flows: [], dataItems: [{ id: 'r-card', name: 'Stored card' }] }
  const matching = matchingOf({ components: [['r-db', 'c-orders-db']], dataItems: [['r-card', 'd-card']] })

  it('takes the holding key literally, with a value the condition lists, beside the item\'s name', () => {
    const named = (relay: string) => namedByFacts({ assertions: ['pan'] }, relay, k, run as never, matching)
    expect(named(`Stored card: ${AT_REST}: storage`)).toBe(true)
    expect(named(`Stored card: ${AT_REST}: application`)).toBe(false)
    expect(named('Stored card: encryption at rest is storage level')).toBe(false)
  })

  it('names a flag by its scored facts alone: an informational fact beside them is not required', () => {
    const plaintext: Assertion = { id: 'plaintext', element: 'c-orders-db', any_of: [{ key: 'tls_enforced', equals: false }], insecure: true }
    const held: Assertion = { ...pan, id: 'held', informational: true }
    const both = keyWith([plaintext, held])
    const named = (relay: string) => namedByFacts({ assertions: ['plaintext', 'held'] }, relay, both, run as never, matching)
    expect(named('Orders store: tls_enforced: false')).toBe(true)
    // A flag whose facts are all informational is named by its phrases only.
    expect(namedByFacts({ assertions: ['held'] }, `Stored card: ${AT_REST}: storage`, both, run as never, matching)).toBe(false)
  })
})

describe('a bridged flow\'s weak transit values', () => {
  it('keeps a weak minimum version or cipher policy from either hop', () => {
    expect(bridgedBag({ min_version: 'below_tls1_2' }, { min_version: 'tls1_3' })).toEqual({ min_version: 'below_tls1_2' })
    expect(bridgedBag({ min_version: 'tls1_2' }, { min_version: 'other_legacy' })).toEqual({ min_version: 'other_legacy' })
    expect(bridgedBag({ cipher_policy: 'weak_accepted' }, { cipher_policy: 'strong_only' })).toEqual({ cipher_policy: 'weak_accepted' })
    expect(bridgedBag({ cipher_policy: 'strong_only' }, { cipher_policy: 'null_or_anonymous_accepted' })).toEqual({ cipher_policy: 'null_or_anonymous_accepted' })
    // Optional still accepts plaintext.
    expect(bridgedBag({ encryption_in_transit: 'optional' }, { encryption_in_transit: 'required' })).toEqual({ encryption_in_transit: 'optional' })
    // A secure value is kept only when both hops state one, and unknown states none.
    expect(bridgedBag({}, { min_version: 'tls1_3' })).toEqual({})
    expect(bridgedBag({ min_version: 'tls1_2' }, { min_version: 'tls1_3' })).toEqual({ min_version: 'tls1_3' })
    // A static key exchange, an unvalidated certificate, and false as a string are weak too.
    expect(bridgedBag({ key_exchange: 'classical_static' }, { key_exchange: 'post_quantum' })).toEqual({ key_exchange: 'classical_static' })
    expect(bridgedBag({ server_certificate: 'trusted_ca' }, { server_certificate: 'not_validated' })).toEqual({ server_certificate: 'not_validated' })
    expect(bridgedBag({ flow_tls_encrypted: 'false' }, { flow_tls_encrypted: true })).toEqual({ flow_tls_encrypted: 'false' })
    expect(bridgedBag({ flow_tls_encrypted: true }, { flow_tls_encrypted: ' False ' })).toEqual({ flow_tls_encrypted: ' False ' })
    for (const k of ['encryption_in_transit', 'min_version', 'cipher_policy', 'key_exchange', 'server_certificate']) {
      const secure = { encryption_in_transit: 'required', min_version: 'tls1_3', cipher_policy: 'strong_only', key_exchange: 'classical_ephemeral', server_certificate: 'trusted_ca' }[k]
      expect(bridgedBag({ [k]: 'unknown' }, { [k]: secure }), k).toEqual({})
      expect(bridgedBag({ [k]: secure }, { [k]: ' Unknown ' }), k).toEqual({})
    }
  })
})

describe('an informational assertion in a scored run', () => {
  const item = (r: ScoreReport, id: string) => r.rubric!.find((i) => i.id === id)
  /** A clean run, which writes the key model's stored-copy values, or the same run without them. */
  async function scored(values: boolean): Promise<ScoreReport> {
    const { dir } = await buildRun(path.join(newTmp(), 'run'), cleanScript(), {
      mutate: (model) => {
        if (values) return
        const file = path.join(model, 'structure.json')
        const s = JSON.parse(fs.readFileSync(file, 'utf8'))
        const db = s.defaultBoundary.boundaries.flatMap((b: any) => b.components ?? []).find((c: any) => c.id === 'c-orders-db')
        delete db.dataItemLinkValues
        fs.writeFileSync(file, JSON.stringify(s, null, 2))
      },
    })
    return scoreRun(dir, { moduleDataDir: MODULE, rcBundleHash: bundleHashOf(dir), rcDistHash: distHashOf(dir) })
  }

  it('is reported in its own item, outside the rate, the insecure tally, the red flags and the verdict', async () => {
    const withValues = await scored(true)
    const without = await scored(false)
    // The key's informational assertions: the readable stored card and the encrypted backups.
    const informational = (fixtureKey as unknown as ExpectedKey).attribute_assertions.filter((a) => a.informational).map((a) => a.id).sort()
    expect(informational).toEqual(['db-backups-encrypted', 'pan-readable'])
    expect(item(withValues, 'assertions.informational')).toMatchObject({ kind: 'binary', pass: true, informational: true, tally: { ok: 2, n: 2 } })
    expect(item(without, 'assertions.informational')).toMatchObject({ pass: false, informational: true, tally: { ok: 0, n: 2 } })
    expect([...item(without, 'assertions.informational')!.refs!].sort()).toEqual(informational)
    for (const id of ['assertions.rate', 'assertions.insecure', 'red_flags']) {
      const { detail: _w, ...w } = item(withValues, id)!
      const { detail: _o, ...o } = item(without, id)!
      expect(o, id).toEqual(w)
    }
    // The readable-card flag is a pair: the scored one is named from the source, in red_flags whatever the values; the
    // informational one rests on the stored card only and is persisted only with the values, never held to naming.
    expect(item(withValues, 'red_flags')!.refs ?? []).not.toContain('readable-card-numbers:not named in Step 9')
    expect(item(withValues, 'red_flags.informational')).toMatchObject({ pass: true, informational: true, tally: { ok: 1, n: 1 } })
    expect(item(without, 'red_flags.informational')).toMatchObject({ pass: false, refs: ['readable-card-numbers-persisted:not persisted'] })
    const failing = (r: ScoreReport) => r.rubric!.filter((i) => i.kind !== 'n/a' && !i.pass && !i.informational).map((i) => i.id)
    expect(failing(without)).toEqual(failing(withValues))
  })
})
