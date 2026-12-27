import { describe, expect, it } from 'vitest'
import { bestFirst, countText, filterOptions, matchRank } from '../chooser'

const item = { names: ['T1195 Supply Chain Compromise', 'Supply Chain Compromise'], line: 'Initial Access', description: 'Manipulated products.' }

describe('matchRank', () => {
  it.each([
    ['', 1], ['  ', 1],
    ['t1195', 1], ['supply', 1], ['chain', 2], ['initial', 3], ['manipulated', 4], ['nothing like it', 0],
  ])('%j matches as %i', (query, rank) => {
    expect(matchRank(query, item)).toBe(rank)
  })

  it('manages without a line or a description', () => {
    expect(matchRank('x', { names: ['a'], description: null })).toBe(0)
  })
})

it('bestFirst has the best matches first, and equal ones in the order they came', () => {
  const names = ['My database', 'Cache', 'Database B', 'Database A']
  expect(bestFirst('data', names, name => ({ names: [name] }))).toEqual(['Database B', 'Database A', 'My database'])
  expect(bestFirst('', names, name => ({ names: [name] }))).toEqual(names)
})

it('filterOptions counts each value by its name, and keeps a chosen one that nothing has', () => {
  const all = [{ kind: 'b' }, { kind: 'a' }, { kind: 'b' }, { kind: 'c' }, { kind: null }]
  const optionOf = ({ kind }: { kind: string | null }) => (kind ? { value: kind, title: kind.toUpperCase() } : null)
  expect(filterOptions(all.slice(0, 3), optionOf, all, ['c'])).toEqual([
    { value: 'a', title: 'A', count: 1 }, { value: 'b', title: 'B', count: 2 }, { value: 'c', title: 'C', count: 0 },
  ])
})

it('countText says how many of all there are only when some are left out', () => {
  expect(countText(249, 249, 'classes')).toBe('249 classes')
  expect(countText(22, 249, 'classes')).toBe('22 of 249 classes')
})
