/**
 * What a model's controls credit, as the platform's engines credit them: the element; on a boundary, its direct
 * children too (one level); flows and data items only their own; the model never.
 */
import { describe, it, expect } from 'vitest'
import { creditedElements, type ControlRef } from '../control-credit.js'

const C = [{ id: 'ctrl' }]
const all = (ref: ControlRef) => ref.id === 'ctrl'

describe('the controls\' credit', () => {
  it('credits a boundary, its direct components and its nested boundaries, never their children', () => {
    const root = {
      id: 'b-root',
      components: [{ id: 'c-top' }],
      boundaries: [{
        id: 'b-zone', controls: C,
        components: [{ id: 'c-a' }, { id: 'c-b' }],
        boundaries: [{ id: 'b-inner', components: [{ id: 'c-deep' }], boundaries: [{ id: 'b-deeper' }] }],
      }],
    }
    expect([...creditedElements({ root }, all)].sort()).toEqual(['b-inner', 'b-zone', 'c-a', 'c-b'])
  })

  it('credits the root\'s direct children, as the engines do, and nothing deeper', () => {
    const root = { id: 'b-root', controls: C, components: [{ id: 'c-1' }], boundaries: [{ id: 'b-1', components: [{ id: 'c-2' }] }] }
    expect([...creditedElements({ root }, all)].sort()).toEqual(['b-1', 'b-root', 'c-1'])
  })

  it('credits a component, a flow and a data item only for their own controls', () => {
    const root = { id: 'b-root', components: [{ id: 'c-1', controls: C }, { id: 'c-2' }] }
    const dataFlows = [{ id: 'f-1', controls: C }, { id: 'f-2' }]
    const dataItems = [{ id: 'd-1', controls: C }, { id: 'd-2' }]
    expect([...creditedElements({ root, dataFlows, dataItems }, all)].sort()).toEqual(['c-1', 'd-1', 'f-1'])
  })

  it('credits nothing for a reference the predicate does not count (none, null, another id)', () => {
    const root = { id: 'b-root', controls: [{ id: null }, { id: 'other' }, {}], components: [{ id: 'c-1', controls: [{ id: 'other' }] }] }
    expect(creditedElements({ root }, all).size).toBe(0)
  })

  it('reads nothing from a model with no structure', () => {
    expect(creditedElements({ root: null, dataFlows: [{ id: 'f-1', controls: C }] }, all)).toEqual(new Set(['f-1']))
  })
})
