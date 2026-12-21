import { describe, expect, it } from 'vitest'
import { elementName } from '../elementName'

describe('elementName', () => {
  it('reads a component\'s, a boundary\'s or a data item\'s name from its data', () => {
    expect(elementName({ id: 'S1', type: 'STORE', position: { x: 0, y: 0 }, data: { label: 'Ledger' } })).toBe('Ledger')
    expect(elementName({ id: 'D1', data: { label: 'Customers' } })).toBe('Customers')
  })

  it('reads a flow\'s name from its label', () => {
    expect(elementName({ id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: { dataItems: [] } })).toBe('Query')
  })

  it('answers null when there is no name', () => {
    expect(elementName(null)).toBeNull()
    expect(elementName({ id: 'S1', data: { label: '' } })).toBeNull()
    expect(elementName({ id: 'F1', source: 'P1', target: 'S1', label: 42 })).toBeNull()
    // Only a flow keeps its name in `label`.
    expect(elementName({ id: 'X', label: 'Not a flow' })).toBeNull()
  })
})
