/**
 * A control's stated fields against its class's template: fields it has, values of their types and choices.
 */
import { describe, expect, it } from 'vitest'
import type { Class } from '@dethernety/dt-core'
import { checkControlFields } from '../control-fields.js'

const firewall = {
  id: 'cls-fw', name: 'Firewall Policy',
  template: {
    schema: {
      properties: {
        default_action: { type: 'string', enum: ['allow', 'deny'] },
        inbound_rules: { type: 'integer' },
        logging_enabled: { type: 'boolean' },
        allowed_ports: { type: 'array', items: { type: 'integer' } },
        protocols: { type: 'array', items: { type: 'string', enum: ['tcp', 'udp'] } },
        notes: {},
      },
    },
  },
} as unknown as Class

describe('a control\'s stated fields', () => {
  it('takes fields the template has, of their types and choices', () => {
    expect(checkControlFields(firewall, { default_action: 'deny', inbound_rules: 3, logging_enabled: true, allowed_ports: [443], protocols: ['tcp'], notes: { any: 'shape' } })).toEqual({ ok: true })
    expect(checkControlFields(firewall, {})).toEqual({ ok: true })
  })

  it('refuses a field the template does not have, naming it', () => {
    expect(checkControlFields(firewall, { default_action: 'deny', mfa: true })).toEqual({ refused: 'control_field_unknown', field: 'mfa' })
    // A name the object prototype holds is not a field.
    expect(checkControlFields(firewall, JSON.parse('{"__proto__": 1}'))).toEqual({ refused: 'control_field_unknown', field: '__proto__' })
  })

  it('refuses a value of another type, outside its choices, or none, naming the field', () => {
    for (const [fields, field] of [
      [{ default_action: 'drop' }, 'default_action'],
      [{ inbound_rules: 2.5 }, 'inbound_rules'],
      [{ logging_enabled: 'yes' }, 'logging_enabled'],
      [{ allowed_ports: [443, '80'] }, 'allowed_ports'],
      [{ protocols: ['icmp'] }, 'protocols'],
      [{ allowed_ports: 443 }, 'allowed_ports'],
      [{ notes: null }, 'notes'],
    ] as Array<[Record<string, unknown>, string]>) {
      expect(checkControlFields(firewall, fields), field).toEqual({ refused: 'control_field_type', field })
    }
  })

  it('refuses a class with no template this server can read', () => {
    expect(checkControlFields(undefined, {})).toEqual({ refused: 'control_class_unusable' })
    expect(checkControlFields({ id: 'x', name: 'X', template: null } as unknown as Class, {})).toEqual({ refused: 'control_class_unusable' })
    expect(checkControlFields({ id: 'x', name: 'X', template: { schema: { properties: { 'bad key': {} } } } } as unknown as Class, {})).toEqual({ refused: 'control_class_unusable' })
  })
})
