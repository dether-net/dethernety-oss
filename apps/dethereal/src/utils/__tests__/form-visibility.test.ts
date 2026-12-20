import { describe, it, expect } from 'vitest'
import { formVisibility, shownFields } from '../form-visibility.js'

const control = (key: string, rule?: unknown) => ({ type: 'Control', scope: `#/properties/${key}`, ...(rule === undefined ? {} : { rule }) })
const form = (...elements: unknown[]) => ({ type: 'Categorization', elements: [{ type: 'Category', label: 'All', elements }] })
const when = (key: string, schema: unknown, effect = 'SHOW') => ({ effect, condition: { scope: `#/properties/${key}`, schema } })

/** The fields the form shows for `values`, as the counting measures read them. */
const shown = (uischema: unknown, fields: string[], values: Record<string, unknown>) =>
  shownFields({ fields, visibility: formVisibility(uischema, fields) }, values)

describe('formVisibility', () => {
  const fields = ['guests_present', 'guest_expiry']
  const guests = form(control('guests_present'), control('guest_expiry', when('guests_present', { const: true })))

  it('hides a SHOW field until its controlling field holds the value', () => {
    for (const v of [undefined, null, false, 'unknown', 'true']) {
      const values = v === undefined ? {} : { guests_present: v }
      expect(shown(guests, fields, values), JSON.stringify(v)).toEqual(['guests_present'])
    }
    expect(shown(guests, fields, { guests_present: true })).toEqual(fields)
  })

  it('shows an enum SHOW field for a listed value only', () => {
    const ui = form(control('mode'), control('super_user', when('mode', { enum: ['admin', 'user'] })))
    expect(shown(ui, ['mode', 'super_user'], { mode: 'user' })).toEqual(['mode', 'super_user'])
    expect(shown(ui, ['mode', 'super_user'], { mode: 'none' })).toEqual(['mode'])
    expect(shown(ui, ['mode', 'super_user'], {})).toEqual(['mode'])
  })

  it('hides a HIDE field only while its condition holds, as the platform rule on the product version does', () => {
    const ui = form(control('operated_by'), control('version', when('operated_by', { const: 'VENDOR' }, 'HIDE')))
    expect(shown(ui, ['operated_by', 'version'], {})).toEqual(['operated_by', 'version'])
    expect(shown(ui, ['operated_by', 'version'], { operated_by: 'CUSTOMER' })).toEqual(['operated_by', 'version'])
    expect(shown(ui, ['operated_by', 'version'], { operated_by: 'VENDOR' })).toEqual(['operated_by'])
  })

  it('hides every field under a Group or layout whose rule hides it, and still applies a child rule inside a shown one', () => {
    const f = ['replica', 'replica_encrypted', 'replica_region', 'cross_region']
    const ui = form(control('replica'), {
      type: 'Group', label: 'Replica', rule: when('replica', { const: true }),
      elements: [
        control('replica_encrypted'),
        { type: 'HorizontalLayout', elements: [control('replica_region'), control('cross_region', when('replica_region', { const: 'other' }))] },
      ],
    })
    expect(shown(ui, f, {})).toEqual(['replica'])
    expect(shown(ui, f, { replica: true })).toEqual(['replica', 'replica_encrypted', 'replica_region'])
    expect(shown(ui, f, { replica: true, replica_region: 'other' })).toEqual(f)
    expect(shown(ui, f, { replica: false, replica_region: 'other' })).toEqual(['replica'])

    const vertical = form(control('replica'), { type: 'VerticalLayout', rule: when('replica', { const: true }, 'HIDE'), elements: [control('replica_encrypted')] })
    expect(shown(vertical, ['replica', 'replica_encrypted'], { replica: true })).toEqual(['replica'])
  })

  it('leaves visibility alone for ENABLE, DISABLE, READONLY and WRITABLE', () => {
    for (const effect of ['ENABLE', 'DISABLE', 'READONLY', 'WRITABLE']) {
      const ui = form(control('a'), control('b', when('a', { const: true }, effect)))
      expect(shown(ui, ['a', 'b'], {}), effect).toEqual(['a', 'b'])
    }
  })

  it('counts a field whose rule it cannot read', () => {
    const unread: Array<[string, unknown]> = [
      ['AND', { effect: 'SHOW', condition: { type: 'AND', conditions: [{ scope: '#/properties/a', schema: { const: true } }] } }],
      ['OR', { effect: 'SHOW', condition: { type: 'OR', conditions: [{ scope: '#/properties/a', schema: { const: true } }] } }],
      ['LEAF', { effect: 'SHOW', condition: { type: 'LEAF', scope: '#/properties/a', expectedValue: true } }],
      ['nested scope', { effect: 'SHOW', condition: { scope: '#/properties/a/properties/x', schema: { const: true } } }],
      ['object const', when('a', { const: { x: 1 } })],
      ['not', when('a', { not: { const: true } })],
      ['const beside another keyword', when('a', { const: true, type: 'boolean' })],
      ['empty enum', when('a', { enum: [] })],
      ['unknown effect', when('a', { const: true }, 'COLLAPSE')],
      ['no condition', { effect: 'SHOW' }],
      ['a condition key of its own', { effect: 'SHOW', condition: { scope: '#/properties/a', schema: { const: true }, extra: 1 } }],
      ['a non-boolean failWhenUndefined', { effect: 'SHOW', condition: { scope: '#/properties/a', schema: { const: true }, failWhenUndefined: 'yes' } }],
    ]
    for (const [name, rule] of unread) expect(shown(form(control('a'), control('b', rule)), ['a', 'b'], {}), name).toEqual(['a', 'b'])
  })

  it('reads failWhenUndefined, which a missing value fails either way', () => {
    const rule = { effect: 'SHOW', condition: { scope: '#/properties/a', schema: { const: true }, failWhenUndefined: true } }
    expect(shown(form(control('a'), control('b', rule)), ['a', 'b'], {})).toEqual(['a'])
    expect(shown(form(control('a'), control('b', rule)), ['a', 'b'], { a: true })).toEqual(['a', 'b'])
  })

  it('counts every field under a rule on a Category or on a Categorization root', () => {
    const category = { type: 'Categorization', elements: [{ type: 'Category', label: 'X', rule: when('a', { const: true }), elements: [control('a'), control('b')] }] }
    expect(shown(category, ['a', 'b'], {})).toEqual(['a', 'b'])
    const root = { ...form(control('a'), control('b', when('a', { const: true }))), rule: when('a', { const: true }) }
    expect(shown(root, ['a', 'b'], {})).toEqual(['a', 'b'])
  })

  it('reads a rule on a root layout like any layout\'s', () => {
    const root = { type: 'VerticalLayout', rule: when('gate', { const: true }), elements: [control('a'), control('b')] }
    expect(shown(root, ['a', 'b'], {})).toEqual([])
    expect(shown(root, ['a', 'b'], { gate: true })).toEqual(['a', 'b'])
  })

  it('counts a field whose rule or Control names a key with a dot, which JSON Forms reads as a path', () => {
    // JSON Forms reads `tls.mode` as data.tls.mode, not as the key "tls.mode".
    const dotted = { effect: 'SHOW', condition: { scope: '#/properties/tls.mode', schema: { const: 'strict' } } }
    expect(shown(form(control('tls.mode'), control('b', dotted)), ['tls.mode', 'b'], {})).toEqual(['tls.mode', 'b'])
    expect(shown(form(control('a'), control('b.c', when('a', { const: true }))), ['a', 'b.c'], {})).toEqual(['a', 'b.c'])
  })

  it('counts a field with two Controls, and a field with none', () => {
    const twice = form(control('a'), control('b', when('a', { const: true })), control('b'))
    expect(shown(twice, ['a', 'b'], {})).toEqual(['a', 'b'])
    const none = form(control('b', when('a', { const: true })))
    expect(shown(none, ['a', 'b', 'c'], {})).toEqual(['a', 'c'])
  })

  it('counts a field placed many times, and still reads the rule of a field placed once', () => {
    const many = form(control('a'), control('c', when('a', { const: true })), ...Array.from({ length: 20_000 }, () => control('b', when('a', { const: true }))))
    expect(shown(many, ['a', 'b', 'c'], {})).toEqual(['a', 'b'])
    expect(shown(many, ['a', 'b', 'c'], { a: true })).toEqual(['a', 'b', 'c'])
  })

  it('counts a field whose rule lists more than 256 values', () => {
    const values = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`)
    expect(shown(form(control('a'), control('b', when('a', { enum: values(256) }))), ['a', 'b'], {})).toEqual(['a'])
    expect(shown(form(control('a'), control('b', when('a', { enum: values(257) }))), ['a', 'b'], {})).toEqual(['a', 'b'])
  })

  it('counts a field whose rule tests for null or an empty string, which the review hash reads as no answer', () => {
    for (const schema of [{ const: null }, { const: '' }, { enum: ['on', null] }, { enum: ['', 'on'] }]) {
      for (const effect of ['SHOW', 'HIDE']) {
        expect(shown(form(control('a'), control('b', when('a', schema, effect))), ['a', 'b'], {}), `${effect} ${JSON.stringify(schema)}`).toEqual(['a', 'b'])
      }
    }
  })

  it('counts a field whose rule tests for a string with leading or trailing whitespace, which the review hash trims', () => {
    for (const schema of [{ const: ' yes' }, { const: 'yes ' }, { enum: ['no', '\tyes'] }]) {
      expect(shown(form(control('a'), control('b', when('a', schema))), ['a', 'b'], {}), JSON.stringify(schema)).toEqual(['a', 'b'])
    }
  })

  it('counts every field when the uischema is missing or cannot be walked', () => {
    for (const ui of [undefined, null, 'form', [], { type: 'Categorization', elements: 'x' }, {}]) {
      expect(formVisibility(ui, ['a', 'b']), JSON.stringify(ui)).toBeUndefined()
      expect(shown(ui, ['a', 'b'], {})).toEqual(['a', 'b'])
    }
    let deep: Record<string, unknown> = control('b', when('a', { const: true }))
    for (let i = 0; i < 200; i++) deep = { type: 'VerticalLayout', elements: [deep] }
    expect(shown(form(control('a'), deep), ['a', 'b'], {})).toEqual(['a', 'b'])
  })

  it('reads each rule against the data, not against whether its controlling field is shown', () => {
    const ui = form(control('a'), control('b', when('a', { const: true })), control('c', when('b', { const: true })))
    // b is hidden, but its stale value still shows c, as the form does.
    expect(shown(ui, ['a', 'b', 'c'], { a: false, b: true })).toEqual(['a', 'c'])
  })

  it('reads only the element\'s own values, never an inherited key', () => {
    const ui = form(control('b', when('toString', { const: true })), control('toString'))
    expect(shown(ui, ['b', 'toString'], {})).toEqual(['toString'])
  })
})
