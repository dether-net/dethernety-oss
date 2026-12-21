import { describe, it, expect } from 'vitest'
import { heldAboutText, heldItemNames } from '../lib/heldItems.js'

const held = (...items) => ({ id: 'x', name: 'Readable from stolen media', heldData: true, about: items })
const item = (id, name) => ({ id, name })

describe('heldItemNames', () => {
  it('names a held finding’s items in name order, an unnamed one by its id', () => {
    expect(heldItemNames(held(item('d2', 'Orders'), item('d1', 'Customer records'), item('d9', '')))).toEqual(['Customer records', 'd9', 'Orders'])
  })

  it('is empty for a finding that is not held, or held with no item left', () => {
    expect(heldItemNames({ id: 'x', name: 'Weak auth' })).toEqual([])
    expect(heldItemNames({ id: 'x', heldData: false, about: [item('d1', 'A')] })).toEqual([])
    expect(heldItemNames(held())).toEqual([])
    expect(heldItemNames({ id: 'x', heldData: true })).toEqual([])
    expect(heldItemNames(null)).toEqual([])
  })
})

describe('heldAboutText', () => {
  it('names one, two and three items in full', () => {
    expect(heldAboutText(held(item('d1', 'Customer records')))).toBe('about Customer records')
    expect(heldAboutText(held(item('d1', 'B'), item('d2', 'A')))).toBe('about A and B')
    expect(heldAboutText(held(item('d1', 'C'), item('d2', 'A'), item('d3', 'B')))).toBe('about A, B and C')
  })

  it('names the first three past three, and counts the rest', () => {
    expect(heldAboutText(held(item('d1', 'A'), item('d2', 'B'), item('d3', 'C'), item('d4', 'D')))).toBe('about A, B, C and 1 more')
    expect(heldAboutText(held(item('d1', 'E'), item('d2', 'D'), item('d3', 'C'), item('d4', 'B'), item('d5', 'A')))).toBe('about A, B, C and 2 more')
  })

  it('is empty for a finding that is not held, or held with no item left', () => {
    expect(heldAboutText({ id: 'x', name: 'Weak auth' })).toBe('')
    expect(heldAboutText(held())).toBe('')
    expect(heldAboutText(undefined)).toBe('')
  })
})
