/**
 * The change set's op schemas and bounds: what is refused before any file is read.
 */
import { describe, expect, it } from 'vitest'
import { ChangeRefused, mapOpIds, parseOps } from '../ops.js'

function codes(raw: unknown): Array<[number | null, string]> {
  try {
    parseOps(raw)
  } catch (err) {
    if (err instanceof ChangeRefused) return err.errors.map((e) => [e.index, e.code])
    throw err
  }
  return []
}
const part = (extra: Record<string, unknown> = {}) => ({ op: 'element.upsert', id: 'c-a', kind: 'component', name: 'A', position: { x: 0, y: 0 }, ...extra })

describe('the ops', () => {
  it('takes a well-formed set', () => {
    expect(codes([part(), { op: 'manifest.set', description: 'line one\nline two' }])).toEqual([])
  })

  it('refuses an empty set, a non-list, and more than 500 ops', () => {
    expect(codes([])).toEqual([[null, 'changes_invalid']])
    expect(codes({ op: 'x' })).toEqual([[null, 'changes_invalid']])
    expect(codes(Array.from({ length: 501 }, () => part()))).toEqual([[null, 'too_many_ops']])
  })

  it('refuses an unknown key, a wrong type and an unknown op', () => {
    expect(codes([part({ extra: 1 })])).toEqual([[0, 'op_invalid']])
    expect(codes([part({ name: 3 })])).toEqual([[0, 'op_invalid']])
    expect(codes([{ op: 'element.delete', id: 'x' }])).toEqual([[0, 'op_invalid']])
  })

  it('refuses bad and reserved ids', () => {
    for (const id of ['a b', '../x', 'x'.repeat(257), '__proto__', 'constructor', 'prototype']) expect(codes([part({ id })]), id).toEqual([[0, 'op_invalid']])
    expect(codes([{ op: 'class.set', element_id: 'c-a', class_id: 'cls/x' }])).toEqual([[0, 'op_invalid']])
  })

  it('refuses long names and invisible or control characters, a line feed allowed in a description only', () => {
    expect(codes([part({ name: 'x'.repeat(201) })])).toEqual([[0, 'op_invalid']])
    for (const name of ['A\u{202E}B', 'A\u{200B}B', 'A\u{7}B', 'A\nB', 'A\u{E0041}B', 'A\u{FEFF}B']) expect(codes([part({ name })]), JSON.stringify(name)).toEqual([[0, 'op_invalid']])
    expect(codes([part({ description: 'ok\nok' })])).toEqual([])
    expect(codes([part({ description: 'bad\u{202E}' })])).toEqual([[0, 'op_invalid']])
  })

  it('refuses positions out of range or not finite', () => {
    for (const x of [1e7, -1e7, Number.NaN, Number.POSITIVE_INFINITY]) expect(codes([part({ position: { x, y: 0 } })])).toEqual([[0, 'op_invalid']])
  })

  it('takes floor keys only, typed, never empty or null', () => {
    const set = (field: string, value: unknown) => [{ op: 'attributes.set', element_id: 'c-a', field, value }]
    expect(codes(set('authentication_type', 'oidc'))).toEqual([])
    expect(codes(set('monitoring_tools', ['siem']))).toEqual([])
    expect(codes(set('implicit_deny_enabled', false))).toEqual([])
    expect(codes(set('mfa_enabled', true))).toEqual([[0, 'not_a_floor_key']])
    expect(codes(set('__proto__', 'x'))).toEqual([[0, 'not_a_floor_key']])
    expect(codes(set('implicit_deny_enabled', 'yes'))).toEqual([[0, 'op_invalid']])
    expect(codes(set('authentication_type', null))).toEqual([[0, 'op_invalid']])
    expect(codes(set('authentication_type', ''))).toEqual([[0, 'op_invalid']])
    expect(codes(set('monitoring_tools', []))).toEqual([[0, 'op_invalid']])
    expect(codes(set('authentication_type', 'x'.repeat(2001)))).toEqual([[0, 'op_invalid']])
    expect(codes(set('monitoring_tools', Array.from({ length: 257 }, () => 'a')))).toEqual([[0, 'op_invalid']])
  })

  it('types every scope key and never takes activeModules', () => {
    const scope = (key: string, value: unknown) => [{ op: 'scope.set', key, value }]
    expect(codes(scope('depth', 'design'))).toEqual([])
    expect(codes(scope('depth', 'deep'))).toEqual([[0, 'op_invalid']])
    expect(codes(scope('compliance_drivers', ['GDPR']))).toEqual([])
    expect(codes(scope('compliance_drivers', 'GDPR'))).toEqual([[0, 'op_invalid']])
    expect(codes(scope('crown_jewel_elements', { Orders: ['c-a'] }))).toEqual([])
    expect(codes(scope('crown_jewel_elements', { Orders: ['../x'] }))).toEqual([[0, 'op_invalid']])
    expect(codes(scope('activeModules', ['m']))).toEqual([[0, 'op_invalid']])
  })

  it('refuses control.upsert as an op it does not know', () => {
    expect(codes([{ op: 'control.upsert', key: 'k' }])).toEqual([[0, 'op_invalid']])
  })

  it('refuses an id removed and upserted in one set, by the remove\'s index', () => {
    expect(codes([part(), { op: 'element.remove', id: 'C-A' }])).toEqual([[1, 'remove_and_upsert']])
  })

  it('refuses an op that names an element the same set removes', () => {
    expect(codes([{ op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-a', target: 'c-b' }, { op: 'element.remove', id: 'c-a' }])).toEqual([[0, 'removed_in_set']])
    expect(codes([{ op: 'element.remove', id: 'c-a' }, { op: 'class.set', element_id: 'C-A', class_id: 'cls' }])).toEqual([[1, 'removed_in_set']])
  })

  it('gives every error, at most 20, each by its index in the set', () => {
    const bad = Array.from({ length: 50 }, (_, i) => (i % 2 ? part() : part({ name: '' })))
    const errs = codes(bad)
    expect(errs).toHaveLength(20)
    expect(errs[0]).toEqual([0, 'op_invalid'])
    expect(errs[1]).toEqual([2, 'op_invalid'])
  })
})

describe('mapOpIds', () => {
  const t = (id: string) => ({ 'c-a': 'P-A', 'b-x': 'P-B' } as Record<string, string>)[id] ?? id
  it('translates every element id an op names, and nothing else', () => {
    const out = mapOpIds([
      { op: 'element.upsert', id: 'c-a', kind: 'component', name: 'A', parent: 'b-x' },
      { op: 'flow.upsert', id: 'f-1', name: 'F', source: 'c-a', target: 'c-new' },
      { op: 'data_item.upsert', id: 'd-1', name: 'D', carried_by: ['c-a', 'b-x'] },
      { op: 'class.set', element_id: 'c-a', class_id: 'c-a' },
      { op: 'scope.set', key: 'crown_jewel_elements', value: { Orders: ['c-a'] } },
      { op: 'scope.set', key: 'system_name', value: 'c-a' },
    ], t)
    expect(out).toEqual([
      { op: 'element.upsert', id: 'P-A', kind: 'component', name: 'A', parent: 'P-B' },
      { op: 'flow.upsert', id: 'f-1', name: 'F', source: 'P-A', target: 'c-new' },
      { op: 'data_item.upsert', id: 'd-1', name: 'D', carried_by: ['P-A', 'P-B'] },
      { op: 'class.set', element_id: 'P-A', class_id: 'c-a' },
      { op: 'scope.set', key: 'crown_jewel_elements', value: { Orders: ['P-A'] } },
      { op: 'scope.set', key: 'system_name', value: 'c-a' },
    ])
  })
  it('passes anything not shaped like an op through, for parseOps to refuse', () => {
    expect(mapOpIds('x', t)).toBe('x')
    expect(mapOpIds([null, 3, ['c-a']], t)).toEqual([null, 3, ['c-a']])
  })
})

describe('what an op the schema refuses is told', () => {
  function detail(op: unknown): string | undefined {
    try {
      parseOps([op])
    } catch (err) {
      if (err instanceof ChangeRefused) return err.errors[0]?.detail
      throw err
    }
    return undefined
  }
  /** What a turn returns of a detail (turn.ts): key names and the words around them. */
  const RETURNED_DETAIL = /^[A-Za-z0-9_ ,;:'().]{1,600}$/

  it('names the key whose value is wrong, and the values it takes, never the value sent', () => {
    // An outside party sent as a component with its type.
    const d = detail({ op: 'element.upsert', id: 'e-mail', kind: 'component', component_type: 'EXTERNAL_ENTITY', name: 'Mail' })
    expect(d).toBe('component_type takes one of PROCESS, STORE; an outside party is kind external_entity, with no component_type')
    expect(d).toMatch(RETURNED_DETAIL)
    expect(detail({ op: 'element.upsert', id: 'c-a', kind: 'part', name: 'A' })).toBe('kind takes one of component, boundary, external_entity')
    expect(detail({ op: 'flow.upsert', id: 'f-1', name: 'F', source: 'a', target: 'b', source_handle: 'middle' })).toBe('source_handle takes one of top, right, bottom, left')
    expect(detail({ op: 'class.set', element_id: 'c-a', class_id: 'cls', zone: 'x' })).toContain("unknown key 'zone'")
  })

  it('says a wrong type or bound by the schema\'s own words', () => {
    expect(detail(part({ name: 'n'.repeat(201) }))).toBe('name takes at most 200 characters')
    expect(detail(part({ crown_jewel: 'yes' }))).toBe('crown_jewel takes a boolean')
    expect(detail(part({ position: { x: 'left', y: 0 } }))).toBe('position.x takes a number')
    expect(detail(part({ name: 'A\u{7}' }))).toBe('name holds a control or invisible character')
    expect(detail(part({ id: 'c a' }))).toBe('id takes an id (letters, digits, _ and hyphens, at most 256)')
    expect(detail({ op: 'class.set', element_id: 'c-a', class_id: 'constructor' })).toBe('class_id is a reserved name')
    for (const d of [detail(part({ name: 'n'.repeat(201) })), detail(part({ position: { x: 'left', y: 0 } }))]) expect(d).toMatch(RETURNED_DETAIL)
  })

  it('still names unknown and missing keys first', () => {
    expect(detail({ op: 'class.set', id: 'c-a', class_id: 'cls' })).toBe("unknown key 'id'; missing element_id; class.set takes op, element_id, class_id")
    expect(detail({ op: 'element.upsert', id: 'c-a', kind: 'component', name: 'A', component_type: 'EXTERNAL_ENTITY', colour: 'red' })).toContain("unknown key 'colour'")
  })
})
