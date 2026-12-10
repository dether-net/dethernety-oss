/**
 * The knowledge graph's part of the plan: the rules read all or nothing, the unchecked-risk count, and the order of
 * the class checks, with nothing of a rule in what they return.
 */
import { describe, expect, it } from 'vitest'
import { CombinedGraphQLErrors } from '@apollo/client'
import { uncheckedRisks, type KeyPart } from '../count.js'
import { MAX_LINES, MAX_MESSAGES, orderLines, type PlanLine } from '../order.js'
import { KG_PLAN_RULES, readKgRules, type KgClient, type KgRule, type KgRules } from '../rules.js'

const cap = (available = true, entitled = true) => ({ data: { kgCapability: { available, entitled } } })
const raw = (ruleId: string, groups: unknown, kind: string | null = 'exposure') => ({ ruleId, kind, conditionGroups: typeof groups === 'string' ? groups : JSON.stringify(groups) })

/** A fake platform: the capability answer, then each class's rules (or a thrown error, or a call that never settles). */
function client(byClass: Record<string, unknown>, capability: unknown = cap()) {
  const calls: string[] = []
  let running = 0
  let most = 0
  const c: KgClient = {
    async query({ query, variables, fetchPolicy }) {
      expect(fetchPolicy).toBe('no-cache')
      if (query !== KG_PLAN_RULES) {
        if (capability instanceof Error) throw capability
        return capability
      }
      const id = variables!.classId as string
      calls.push(id)
      running++
      most = Math.max(most, running)
      try {
        await new Promise((r) => setTimeout(r, 1))
        const v = byClass[id]
        if (v === 'hang') return await new Promise(() => {})
        if (v instanceof Error) throw v
        return { data: { kgRules: v } }
      } finally {
        running--
      }
    },
  }
  return { c, calls, most: () => most }
}

const deadline = () => Date.now() + 5_000

describe('reading the rules', () => {
  it('reads each class once, four at a time, deduped by rule, with only id, kind and trigger', async () => {
    const classes = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k-${i}`, [raw('r-1', [[{ attribute: 'a', operator: 'is_true' }]]), raw('r-1', [])]]))
    const f = client(classes)
    const r = await readKgRules(f.c, [...Object.keys(classes), 'k-0'], { deadline: deadline() })
    expect(r.mode).toBe('kg')
    expect(f.calls.sort()).toEqual(Object.keys(classes).sort())
    expect(f.most()).toBeLessThanOrEqual(4)
    expect((r as any).byClass.get('k-0')).toEqual([{ ruleId: 'r-1', kind: 'exposure', groups: [[{ attribute: 'a', operator: 'is_true' }]] }])
    expect(KG_PLAN_RULES.loc?.source.body).not.toMatch(/name|addresses|mitre|criticality|reads/i)
  })

  it('a countermeasure stays one; any other kind is a risk; a stored trigger that does not parse whole is marked', async () => {
    const f = client({ k: [raw('c', [], 'countermeasure'), raw('x', [], null), raw('m', '{"not":"groups"}')] })
    const r = (await readKgRules(f.c, ['k'], { deadline: deadline() })) as Extract<KgRules, { mode: 'kg' }>
    expect(r.byClass.get('k')!.map((x) => [x.ruleId, x.kind, x.malformed ?? false])).toEqual([['c', 'countermeasure', false], ['x', 'exposure', false], ['m', 'exposure', true]])
  })

  it('a trigger the parser could keep only part of is marked: a narrower trigger is never counted', async () => {
    const partly = JSON.stringify([[{ attribute: 'a', operator: 'is_true' }, { attr: 'b', op: 'is_true' }], [{ foo: 1 }]])
    const r = (await readKgRules(client({ k: [raw('p', partly), raw('w', [[{ attribute: 'a', operator: 'is_true' }]])] }).c, ['k'], { deadline: deadline() })) as Extract<KgRules, { mode: 'kg' }>
    expect(r.byClass.get('k')!.map((x) => [x.ruleId, x.malformed ?? false])).toEqual([['p', true], ['w', false]])
    const empty = (await readKgRules(client({ k: [raw('e', [[]]), raw('n', [[{ operator: 'eq' }]])] }).c, ['k'], { deadline: deadline() })) as Extract<KgRules, { mode: 'kg' }>
    expect(empty.byClass.get('k')!.map((x) => x.malformed ?? false)).toEqual([true, true])
  })

  it('the classes in their own order, whichever read comes back first', async () => {
    const f = client({ slow: 'later', fast: [] })
    const later = f.c.query.bind(f.c)
    f.c.query = async (o) => {
      if ((o.variables?.classId as string) === 'slow') {
        await new Promise((r) => setTimeout(r, 20))
        return { data: { kgRules: [] } }
      }
      return later(o)
    }
    const r = (await readKgRules(f.c, ['slow', 'fast'], { deadline: deadline() })) as Extract<KgRules, { mode: 'kg' }>
    expect([...r.byClass.keys()]).toEqual(['slow', 'fast'])
  })

  it('a deadline already passed: late, and no class is read', async () => {
    const f = client({ k: [] })
    expect(await readKgRules(f.c, ['k'], { deadline: Date.now() - 1 })).toEqual({ mode: 'none', reason: 'late' })
    expect(f.calls).toEqual([])
  })

  it('a class with no rules is read as none, not as a failure', async () => {
    const r = await readKgRules(client({ k: [] }).c, ['k'], { deadline: deadline() })
    expect(r).toEqual({ mode: 'kg', byClass: new Map([['k', []]]) })
  })

  it('no graph, a graph this caller may not read, an empty one, or an unknown answer: none for the whole build', async () => {
    const noModule = new CombinedGraphQLErrors({ errors: [{ message: 'x', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] } as never)
    expect(await readKgRules(client({ k: [] }, noModule).c, ['k'], { deadline: deadline() })).toEqual({ mode: 'none', reason: 'module_not_loaded' })
    expect(await readKgRules(client({ k: [] }, cap(true, false)).c, ['k'], { deadline: deadline() })).toEqual({ mode: 'none', reason: 'not_entitled' })
    expect(await readKgRules(client({ k: [] }, cap(false)).c, ['k'], { deadline: deadline() })).toEqual({ mode: 'none', reason: 'no_data' })
    expect(await readKgRules(client({ k: [] }, { data: {} }).c, ['k'], { deadline: deadline() })).toEqual({ mode: 'none', reason: 'unread' })
  })

  it('one class failing or answering garbage ends the build as none, and starts nothing more', async () => {
    const classes: Record<string, unknown> = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k-${i}`, []]))
    classes['k-0'] = new Error('resolver failed')
    const f = client(classes)
    expect(await readKgRules(f.c, Object.keys(classes), { deadline: deadline() })).toEqual({ mode: 'none', reason: 'unread' })
    expect(f.calls.length).toBeLessThan(12)
    expect(await readKgRules(client({ k: { not: 'a list' } }).c, ['k'], { deadline: deadline() })).toEqual({ mode: 'none', reason: 'unread' })
  })

  it('a hung class: none, as late, inside the deadline', async () => {
    const start = Date.now()
    expect(await readKgRules(client({ a: [], k: 'hang' }).c, ['a', 'k'], { deadline: Date.now() + 200 })).toEqual({ mode: 'none', reason: 'late' })
    expect(Date.now() - start).toBeLessThan(2_000)
  })
})

const rule = (ruleId: string, groups: KgRule['groups'], kind: KgRule['kind'] = 'exposure'): KgRule => ({ ruleId, kind, groups })
const kg = (byClass: Record<string, KgRule[]>): Extract<KgRules, { mode: 'kg' }> => ({ mode: 'kg', byClass: new Map(Object.entries(byClass)) })
const part = (id: string, attributes: Record<string, unknown> = {}, classId: string | null = 'k'): KeyPart => ({ id, classId, attributes })
const isTrue = (attribute: string) => ({ attribute, operator: 'is_true' })
const isFalse = (attribute: string) => ({ attribute, operator: 'is_false' })
const eq = (attribute: string, value: unknown) => ({ attribute, operator: 'eq', value })

describe('the unchecked-risk count', () => {
  it('a risk whose field is not stated is unchecked; stated, it is fired or ruled out', () => {
    const rules = kg({ k: [rule('r', [[isTrue('accepts_unsigned')]])] })
    expect(uncheckedRisks(rules, [part('a')])).toBe(1)
    expect(uncheckedRisks(rules, [part('a', { accepts_unsigned: true })])).toBe(0)
    expect(uncheckedRisks(rules, [part('a', { accepts_unsigned: false })])).toBe(0)
    // "Don't know" is written as nothing: still unchecked.
    expect(uncheckedRisks(rules, [part('a', { accepts_unsigned: null })])).toBe(1)
  })

  it('OR triggers: one group firing finds the risk; all groups ruled out rules it out; one still open leaves it unchecked', () => {
    const rules = kg({ k: [rule('r', [[isTrue('a')], [eq('b', 'none')]])] })
    expect(uncheckedRisks(rules, [part('e', { a: true })])).toBe(0)
    expect(uncheckedRisks(rules, [part('e', { a: false, b: 'oidc' })])).toBe(0)
    expect(uncheckedRisks(rules, [part('e', { a: false })])).toBe(1)
  })

  it('partial answers: a stated field that fails decides its group, whatever is left unstated', () => {
    const rules = kg({ k: [rule('r', [[isTrue('a'), isTrue('b')]])] })
    expect(uncheckedRisks(rules, [part('e', { a: false })])).toBe(0)
    expect(uncheckedRisks(rules, [part('e', { a: true })])).toBe(1)
  })

  it('a negated predicate holds on an unstated field, as the platform evaluates it: the risk is found, not unchecked', () => {
    expect(uncheckedRisks(kg({ k: [rule('r', [[isFalse('mfa')]])] }), [part('e')])).toBe(0)
    // Fires on the unstated field once the stated one holds; open only while that one is unstated.
    const mixed = kg({ k: [rule('r', [[isTrue('public'), isFalse('mfa')]])] })
    expect(uncheckedRisks(mixed, [part('e', { public: true })])).toBe(0)
    expect(uncheckedRisks(mixed, [part('e')])).toBe(1)
    // What no answer can change is not unchecked: a stated field the platform cannot evaluate here, beside a negated
    // predicate that already holds.
    // A stored null fails a negated predicate, as on the platform: not found, and it still waits for an answer.
    expect(uncheckedRisks(kg({ k: [rule('r', [[isFalse('mfa')]])] }), [part('e', { mfa: null })])).toBe(1)
    const regex = { attribute: 'name', operator: 'regex_match', value: '^adm' }
    expect(uncheckedRisks(kg({ k: [rule('r', [[regex, isFalse('mfa')]])] }), [part('e', { name: 'admin' })])).toBe(0)
  })

  it('counts each element and risk once; countermeasures apart; unclassed parts have nothing to count', () => {
    const rules = kg({ k: [rule('r-1', [[isTrue('a')]]), rule('r-2', [[isTrue('a')], [isTrue('b')]]), rule('c', [[isTrue('a')]], 'countermeasure')] })
    expect(uncheckedRisks(rules, [part('e1'), part('e2'), part('u', {}, null)])).toBe(4)
  })

  it('cannot be counted exactly: none, a part whose class was not read, a trigger that did not parse', () => {
    expect(uncheckedRisks(kg({ k: [] }), [part('e'), part('x', {}, 'outside')])).toBeNull()
    expect(uncheckedRisks(kg({ k: [{ ...rule('r', []), malformed: true }] }), [part('e')])).toBeNull()
    // A malformed countermeasure is not counted either way.
    expect(uncheckedRisks(kg({ k: [{ ...rule('c', [], 'countermeasure'), malformed: true }] }), [part('e')])).toBe(0)
  })
})

const line = (field: string, elementIds: string[] = ['e1'], classId = 'k'): PlanLine => ({ qid: `q_${classId}_${field}`, classId, field, elementIds })
const fieldsOf = (r: { messages: PlanLine[][] }) => ({ messages: r.messages.map((m) => m.map((l) => l.field)) })

describe('the order of the class checks', () => {
  it('at most four messages of five lines; the rest is left out, not assessed', () => {
    const lines = Array.from({ length: 23 }, (_, i) => line(`f${String(i).padStart(2, '0')}`))
    const r = orderLines(kg({ k: [rule('r', [lines.map((l) => isTrue(l.field))])] }), lines, new Set(['e1']))
    expect(r.messages).toHaveLength(MAX_MESSAGES)
    expect(r.messages.every((m) => m.length <= MAX_LINES)).toBe(true)
    expect(r.messages.flat().map((l) => l.field)).toEqual(lines.slice(0, 20).map((l) => l.field))
  })

  it('a field three rules read is asked once', () => {
    const rules = kg({ k: [rule('r-1', [[isTrue('a')]]), rule('r-2', [[isTrue('a'), isTrue('b')]]), rule('r-3', [[isTrue('a')]])] })
    const r = orderLines(rules, [line('a'), line('b')], new Set(['e1']))
    expect(r.messages.flat().map((l) => l.field).sort()).toEqual(['a', 'b'])
  })

  it('risks that fire only on a stated value first, then by key parts covered; control questions in one message; unread last', () => {
    const rules = kg({
      k: [
        rule('r-absent', [[isFalse('mfa')]]),
        rule('r-stated-few', [[isTrue('few')]]),
        rule('r-stated-many', [[isTrue('many')]]),
        rule('c', [[isTrue('logging')]], 'countermeasure'),
      ],
    })
    const lines = [line('mfa', ['e1', 'e2', 'e3']), line('few', ['e1']), line('many', ['e1', 'e2']), line('logging'), line('colour')]
    expect(fieldsOf(orderLines(rules, lines, new Set(['e1', 'e2', 'e3'])))).toEqual({ messages: [['many', 'few', 'mfa'], ['logging'], ['colour']] })
  })

  it('each question by its own key parts: a rule read with a strong question does not lift its weak one', () => {
    const rules = kg({ k: [rule('r-a', [[isTrue('x'), isTrue('y')]]), rule('r-b', [[isTrue('z')]])] })
    const lines = [line('x', ['e1', 'e2', 'e3']), line('y', []), line('z', ['e1', 'e2'])]
    expect(fieldsOf(orderLines(rules, lines, new Set(['e1', 'e2', 'e3']))).messages).toEqual([['x', 'z', 'y']])
  })

  it('the same order whatever order the classes were read in, a rule id shared across classes included', () => {
    const shared = rule('shared', [[isTrue('a')]])
    const lines = [line('a', ['e1'], 'A'), line('a', ['e2'], 'B')]
    const ab = orderLines(kg({ A: [shared], B: [shared] }), lines, new Set(['e1', 'e2']))
    expect(orderLines(kg({ B: [shared], A: [shared] }), lines, new Set(['e1', 'e2']))).toEqual(ab)
  })

  it('the control message keeps its place when the risks fill the rest', () => {
    const rules = kg({ k: [rule('r', [Array.from({ length: 30 }, (_, i) => isTrue(`f${String(i).padStart(2, '0')}`))]), rule('c', [[isTrue('logging')]], 'countermeasure')] })
    const lines = [...Array.from({ length: 30 }, (_, i) => line(`f${String(i).padStart(2, '0')}`)), line('logging')]
    const r = orderLines(rules, lines, new Set(['e1']))
    expect(r.messages).toHaveLength(MAX_MESSAGES)
    expect(r.messages[3]!.map((l) => l.field)).toEqual(['logging'])
    expect(r.messages.flat()).toHaveLength(16)
  })

  it('gives a crown jewel alone in its class its questions, though one class of four parts has twenty', () => {
    // The web app's class: two built parts and two planned ones; the database, a crown jewel, alone in its own.
    const app = ['web', 'api', 'admin', 'previews']
    const fields = Array.from({ length: 22 }, (_, i) => `w${String(i).padStart(2, '0')}`)
    const lines = [...fields.map((f) => line(f, app, 'APP')), ...['d0', 'd1', 'd2'].map((f) => line(f, ['db'], 'DB'))]
    const rules = kg({ APP: [rule('r-app', [fields.map(isTrue)])], DB: [rule('r-db', [['d0', 'd1', 'd2'].map(isTrue)])] })
    const flags = new Map([['db', { crownJewel: true }], ['api', { planned: true }], ['admin', { planned: true }]])
    const asked = orderLines(rules, lines, new Set([...app, 'db']), flags).messages.flat()
    expect(asked).toHaveLength(MAX_MESSAGES * MAX_LINES)
    // The crown jewel's class goes first, the classes taking turns until its questions run out.
    expect(asked.slice(0, 6).map((l) => l.field)).toEqual(['d0', 'w00', 'd1', 'w01', 'd2', 'w02'])
    expect(asked.filter((l) => l.classId === 'DB')).toHaveLength(3)
    // Without the flags no class holds a crown jewel: the larger class leads, and the database is still asked.
    const plain = orderLines(rules, lines, new Set([...app, 'db'])).messages.flat()
    expect(plain.slice(0, 2).map((l) => l.field)).toEqual(['w00', 'd0'])
    expect(plain.filter((l) => l.classId === 'DB')).toHaveLength(3)
  })

  it('never lets one class of many flows take every place: each class is asked in turn', () => {
    // One class of five flows with fourteen questions, two smaller classes with three each, all one kind of risk.
    const big = Array.from({ length: 14 }, (_, i) => line(`f${String(i).padStart(2, '0')}`, ['q1', 'q2', 'q3', 'q4', 'q5'], 'DB-CONN'))
    const two = ['a0', 'a1', 'a2'].map((f) => line(f, ['h1', 'h2'], 'HTTPS'))
    const one = ['b0', 'b1', 'b2'].map((f) => line(f, ['s1'], 'SYNC'))
    const lines = [...big, ...two, ...one]
    const rules = kg({ 'DB-CONN': [rule('r1', [big.map((l) => isTrue(l.field))])], HTTPS: [rule('r2', [two.map((l) => isTrue(l.field))])], SYNC: [rule('r3', [one.map((l) => isTrue(l.field))])] })
    const asked = orderLines(rules, lines, new Set(['q1', 'q2', 'q3', 'q4', 'q5', 'h1', 'h2', 's1'])).messages
    expect(asked[0]!.map((l) => l.field)).toEqual(['f00', 'a0', 'b0', 'f01', 'a1'])
    expect(asked.flat().filter((l) => l.classId === 'HTTPS')).toHaveLength(3)
    expect(asked.flat().filter((l) => l.classId === 'SYNC')).toHaveLength(3)
    expect(asked.flat().filter((l) => l.classId === 'DB-CONN')).toHaveLength(14)
  })

  it('counts a planned part after the built ones, and keeps the tiers: a class takes its turn within each', () => {
    const rules = kg({
      PLANNED: [rule('r-p', [[isTrue('p0'), isTrue('p1')]])],
      BUILT: [rule('r-b', [[isTrue('b0')]]), rule('r-b-absent', [[isFalse('b1')]])],
    })
    const flags = new Map([['p1', { planned: true }], ['p2', { planned: true }], ['p3', { planned: true }]])
    const lines = [line('p0', ['p1', 'p2', 'p3'], 'PLANNED'), line('p1', ['p1', 'p2', 'p3'], 'PLANNED'), line('b0', ['e1'], 'BUILT'), line('b1', ['e1'], 'BUILT')]
    // Stated-value risks first, the built part's class leading the three planned ones; then the other risk.
    expect(fieldsOf(orderLines(rules, lines, new Set(['p1', 'p2', 'p3', 'e1']), flags)).messages).toEqual([['b0', 'p0', 'p1', 'b1']])
    // Within a class too: a question over two built parts before one over a built part and two planned.
    const mixed = [line('x', ['e1', 'p1', 'p2'], 'M'), line('y', ['e1', 'e2'], 'M')]
    expect(fieldsOf(orderLines(kg({ M: [rule('r', [[isTrue('x'), isTrue('y')]])] }), mixed, new Set(['e1', 'e2', 'p1', 'p2']), flags)).messages).toEqual([['y', 'x']])
  })

  it('a class of one part: questions alike in tier and parts go by how many risk rules read them, then by id', () => {
    // Every question one risk rule reads, firing on an unstated field, but one that two read; a countermeasure is no risk.
    const rules = kg({ DB: [
      rule('r-1', [[isFalse('d0'), isFalse('d1')]]),
      rule('r-2', [[isFalse('d2')], [isFalse('d3')], [isFalse('d9')]]),
      rule('r-3', [[isFalse('d9')]]),
      rule('c', [[isTrue('d1')]], 'countermeasure'),
    ] })
    const lines = ['d0', 'd1', 'd2', 'd3', 'd9'].map((f) => line(f, ['db'], 'DB'))
    const flags = new Map([['db', { crownJewel: true }]])
    expect(fieldsOf(orderLines(rules, lines, new Set(['db']), flags)).messages).toEqual([['d9', 'd0', 'd1', 'd2', 'd3']])
  })

  it('a class of four parts: among its risks of one tier, the question more risk rules read leads; the tiers still first', () => {
    const app = ['web', 'api', 'admin', 'previews']
    const one = ['a0', 'a1', 'a2', 'a3', 'a4']
    const rules = kg({
      APP: [
        rule('r-stated', [[isTrue('s0')]]),
        rule('r-many', [one.map(isFalse)]),
        rule('r-gate-1', [[isFalse('z0')], [isFalse('z1')], [isFalse('w')]]),
        rule('r-gate-2', [[isFalse('z0'), isFalse('z1'), isFalse('w')]]),
      ],
      DB: [rule('r-db', [[isFalse('d0')]])],
    })
    const lines = [...['s0', ...one, 'z0', 'z1'].map((f) => line(f, app, 'APP')), line('w', ['web'], 'APP'), line('d0', ['db'], 'DB')]
    const asked = orderLines(rules, lines, new Set([...app, 'db'])).messages.flat()
    // The stated-value risk first; then the classes take turns, the app's two questions two rules read leading its own.
    // The key parts still come before the rules: a question two read over one part goes after those over all four.
    expect(asked.map((l) => l.field)).toEqual(['s0', 'z0', 'd0', 'z1', 'a0', 'a1', 'a2', 'a3', 'a4', 'w'])
  })

  it('without the graph nothing is asked: every question stays not assessed', () => {
    const lines = [line('b', ['e1']), line('a', ['e1', 'e2'])]
    expect(orderLines({ mode: 'none', reason: 'unread' }, lines, new Set(['e1', 'e2']))).toEqual({ messages: [] })
  })

  it('returns only the lines it was given: two graphs differing only in their rules give the same questions, and no rule text', () => {
    const lines = [line('a'), line('b'), line('c')]
    const one = orderLines(kg({ k: [rule('CANARY-RULE-1', [[isTrue('a'), isTrue('b')]])] }), lines, new Set(['e1']))
    const two = orderLines(kg({ k: [rule('CANARY-RULE-2', [[isTrue('c')]]), rule('CANARY-CM', [[isTrue('a')]], 'countermeasure')] }), lines, new Set(['e1']))
    for (const r of [one, two]) {
      expect(r.messages.flat().map((l) => l.qid).sort()).toEqual(lines.map((l) => l.qid).sort())
      expect(JSON.stringify(r)).not.toMatch(/CANARY/)
    }
  })
})
