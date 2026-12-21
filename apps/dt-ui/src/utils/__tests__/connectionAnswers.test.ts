import { describe, expect, it } from 'vitest'
import { connectionClass, connectionSchema } from '@/components/DataFlow/__tests__/connectionBlock'
import { answersThatCount, connectionBlockOf, hasConnectionAnswer, sharedAnswers } from '../connectionAnswers'

/**
 * A flow's connection answers read through its class's own layout: which questions belong to the block, which answers
 * count, and which may go to another flow of the same server. No key and no answer is known here but from the class.
 */

const block = connectionBlockOf(connectionClass())!
const count = (values: Record<string, unknown>) => answersThatCount(block, values).map(answer => `${answer.title}: ${answer.text}`)

describe('the connection block of a class', () => {
  it('is the category the class marks as it, with its questions in the form\'s order', () => {
    expect(block.questions.map(question => question.key)).toEqual(['encryption_in_transit', 'min_version', 'key_exchange', 'server_certificate', 'cipher_policy'])
    expect(block.questions.filter(question => question.perCaller).map(question => question.key)).toEqual(['server_certificate'])
  })

  it('is none without the mark, without a layout, or without a class', () => {
    const unmarked = connectionClass()
    unmarked.template.uischema.elements = unmarked.template.uischema.elements.slice(1)
    expect(connectionBlockOf(unmarked)).toBeNull()
    expect(connectionBlockOf({ id: 'x', name: 'x', template: null })).toBeNull()
    expect(connectionBlockOf(null)).toBeNull()
  })
})

describe('the answers that count', () => {
  it('are the ones the form would ask for, by their titles', () => {
    expect(count({ encryption_in_transit: 'required', min_version: 'tls1_2', key_exchange: 'classical_ephemeral', cipher_policy: 'strong_only' }))
      .toEqual(['Encryption in transit: Required', 'Minimum version: TLS 1.2', 'Key exchange: Ephemeral (ECDHE)', 'Ciphers: Strong only'])
  })

  it('leave out what is stored for a question not asked', () => {
    expect(count({ encryption_in_transit: 'none', min_version: 'below_tls1_2', cipher_policy: 'weak_accepted' })).toEqual(['Encryption in transit: None'])
    expect(count({ encryption_in_transit: 'required', min_version: 'tls1_3', cipher_policy: 'weak_accepted' }))
      .toEqual(['Encryption in transit: Required', 'Minimum version: TLS 1.3'])
  })

  it('leave out a question whose group is not shown', () => {
    const grouped = connectionClass()
    const category = grouped.template.uischema.elements[0] as any
    category.elements = [category.elements[0], {
      type: 'Group',
      rule: { effect: 'HIDE', condition: { scope: '#/properties/encryption_in_transit', schema: { const: 'optional' } } },
      elements: [{ type: 'Control', scope: '#/properties/cipher_policy' }],
    }]
    const keys = (level: string) => answersThatCount(connectionBlockOf(grouped)!, { encryption_in_transit: level, cipher_policy: 'strong_only' }).map(answer => answer.key)
    expect(keys('required')).toEqual(['encryption_in_transit', 'cipher_policy'])
    expect(keys('optional')).toEqual(['encryption_in_transit'])
  })

  it('leave out what is empty, and a value the class does not list', () => {
    expect(count({ encryption_in_transit: 'required', min_version: null, key_exchange: '', server_certificate: 'self' })).toEqual(['Encryption in transit: Required'])
  })
})

it('a flow has an answer when any question of the block holds one, Unknown included', () => {
  expect(hasConnectionAnswer(block, { path_logged: true })).toBe(false)
  expect(hasConnectionAnswer(block, { encryption_in_transit: null })).toBe(false)
  expect(hasConnectionAnswer(block, { encryption_in_transit: 'unknown' })).toBe(true)
})

describe('the answers another flow to the same server may take', () => {
  it('are those that count, without the caller\'s own and without one the other class cannot hold', () => {
    const values = { encryption_in_transit: 'required', min_version: 'tls1_3', key_exchange: 'post_quantum', server_certificate: 'trusted_ca', cipher_policy: 'weak_accepted', path_logged: true }
    expect(sharedAnswers(block, values, block)).toEqual({ encryption_in_transit: 'required', min_version: 'tls1_3', key_exchange: 'post_quantum' })
    const { key_exchange: _left, ...properties } = connectionSchema.properties
    const other = connectionClass('fc2', 'Query')
    other.template.schema = { ...connectionSchema, properties: { ...properties, min_version: { ...properties.min_version, enum: ['tls1_2'] } } } as any
    expect(sharedAnswers(block, values, connectionBlockOf(other)!)).toEqual({ encryption_in_transit: 'required' })
  })
})
