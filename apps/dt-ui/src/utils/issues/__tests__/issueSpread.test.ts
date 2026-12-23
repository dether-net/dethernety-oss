import { describe, expect, it } from 'vitest'
import { DEFAULT_ISSUE_FILTERS, NO_MODEL, dueFilterOf, issueFilterItems, statusShown, type IssueFilters } from '../issueFilters'
import { issueSpread, toggleSpread, type IssueSpreadBy } from '../issueSpread'
import { issue } from './issueFixtures'

const TODAY = '2026-12-23'
const SHOP = { id: 'm-1', name: 'Shop' }
const BILLING = { id: 'm-2', name: 'Billing' }
const filters = (over: Partial<IssueFilters> = {}): IssueFilters => ({ ...DEFAULT_ISSUE_FILTERS, ...over })

describe('when an issue is due', () => {
  it.each([
    ['2026-12-22', 'overdue'],
    [TODAY, 'week'],
    ['2026-12-30', 'week'],
    ['2026-12-31', 'month'],
    ['2027-01-22', 'month'],
    ['2027-01-23', 'later'],
    [null, 'none'],
  ] as const)('%s is %s', (dueDate, due) => {
    expect(dueFilterOf(issue({ dueDate }), TODAY)).toBe(due)
  })

  it('is never for a closed one', () => {
    expect(dueFilterOf(issue({ status: 'closed', closeReason: 'fixed', dueDate: '2026-01-01' }), TODAY)).toBeNull()
  })
})

describe('the spread', () => {
  const list = [
    issue({ id: 'a', severity: 'high', models: [SHOP, BILLING], dueDate: '2026-12-01' }),
    issue({ id: 'b', severity: 'high', models: [BILLING], status: 'on_hold' }),
    issue({ id: 'c', severity: null, models: [] }),
    issue({ id: 'd', severity: 'low', models: [SHOP], status: 'closed', closeReason: 'fixed' }),
  ]
  const spread = (by: IssueSpreadBy, over: Partial<IssueFilters> = {}) =>
    issueSpread(list, filters(over), by, issueFilterItems(list).models, TODAY)
  const counted = (rows: ReturnType<typeof spread>) => rows.filter((r) => r.count > 0).map((r) => [r.key, r.count])

  it('counts what the other filters let through, not its own', () => {
    expect(counted(spread('severity', { severities: ['low'] }))).toEqual([['high', 2], ['none', 1]])
    expect(counted(spread('severity', { models: ['m-1'] }))).toEqual([['high', 1]])
  })

  it('counts every status whatever the bar\'s status is', () => {
    expect(counted(spread('status'))).toEqual([['open', 2], ['on_hold', 1], ['closed', 1]])
  })

  it('counts an issue in each of its models, the most first and "No model" last', () => {
    expect(counted(spread('model'))).toEqual([['m-2', 2], ['m-1', 1], [NO_MODEL, 1]])
  })

  it('keeps a model that is filtered to, also with no issue left', () => {
    expect(spread('model', { models: ['m-1'], severities: ['low'] })).toEqual([{ key: 'm-1', label: 'Shop', count: 0, on: true }])
  })

  it('counts by due date the unfinished ones only', () => {
    expect(counted(spread('due', { status: 'all' }))).toEqual([['overdue', 1], ['none', 2]])
  })
})

describe('pressing a row', () => {
  it('adds its value to the filter, and takes it out again', () => {
    expect(toggleSpread(filters({ severities: ['high'] }), 'severity', 'low')).toEqual({ severities: ['high', 'low'] })
    expect(toggleSpread(filters({ due: ['overdue', 'week'] }), 'due', 'overdue')).toEqual({ due: ['week'] })
  })

  it('goes back to the bar\'s own status once every row is let go of', () => {
    const press = (f: IssueFilters, ...keys: string[]) => keys.reduce((g, key) => ({ ...g, ...toggleSpread(g, 'status', key) }), f)
    expect(statusShown(press(filters(), 'open'))).toBe('unfinished')
    expect(statusShown(press(filters(), 'open', 'closed'))).toBe('all')
    expect(statusShown(press(filters({ due: ['week'] }), 'open', 'closed', 'open'))).toBe('closed')
    expect(press(filters({ due: ['week'] }), 'open', 'closed', 'open').due).toEqual([])
    for (const status of ['unfinished', 'all'] as const) {
      expect(press(filters({ status }), 'open', 'closed', 'open', 'closed')).toEqual(filters({ status }))
    }
    expect(press(filters({ status: 'closed' }), 'closed')).toEqual(filters())
  })
})
