import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ISSUE_FILTERS,
  DEFAULT_ISSUE_SORT,
  NO_MODEL,
  NO_OWNER,
  applyIssueFilters,
  classKeyOf,
  groupIssues,
  hasNoLiveExposure,
  issueFilterItems,
  issueFiltersActive,
  liveExposureCount,
  matchesIssueSearch,
  modelsDiffer,
  sortIssues,
  type IssueFilters,
} from '../issueFilters'
import { accepted, issue, link } from './issueFixtures'

const TODAY = '2026-12-23'
const ids = (list: { id: string }[]) => list.map((i) => i.id)
const filter = (list: ReturnType<typeof issue>[], over: Partial<IssueFilters>) =>
  ids(applyIssueFilters(list, { ...DEFAULT_ISSUE_FILTERS, status: 'all', ...over }, TODAY))

describe('the filters', () => {
  const list = [
    issue({ id: 'open', severity: 'high', owner: 'Ann', dueDate: '2026-12-22' }),
    issue({ id: 'held', status: 'on_hold', models: [], dueDate: TODAY }),
    issue({ id: 'closed', status: 'closed', closeReason: 'fixed', dueDate: '2026-01-01', models: [{ id: 'm-2', name: 'Billing' }] }),
    issue({ id: 'both', status: 'in_progress', issueClass: { id: null, name: 'Old class' }, models: [{ id: 'm-1', name: 'Shop' }, { id: 'm-2', name: 'Billing' }] }),
  ]

  it('shows the unfinished issues by default: open, in progress and on hold', () => {
    expect(ids(applyIssueFilters(list, { ...DEFAULT_ISSUE_FILTERS }, TODAY))).toEqual(['open', 'held', 'both'])
    expect(filter(list, { status: 'closed' })).toEqual(['closed'])
    expect(filter(list, {})).toHaveLength(4)
  })

  it('filters by model, by any of an issue\'s models, and by none', () => {
    expect(filter(list, { models: ['m-2'] })).toEqual(['closed', 'both'])
    expect(filter(list, { models: [NO_MODEL] })).toEqual(['held'])
  })

  it('filters by class, also one that is gone, by severity with "not rated", and by owner with "no owner"', () => {
    expect(filter(list, { classes: [classKeyOf(list[3]!)] })).toEqual(['both'])
    expect(filter(list, { severities: ['high'] })).toEqual(['open'])
    expect(filter(list, { severities: ['none'] })).toEqual(['held', 'closed', 'both'])
    expect(filter(list, { owners: ['Ann'] })).toEqual(['open'])
    expect(filter(list, { owners: [NO_OWNER] })).toEqual(['held', 'closed', 'both'])
  })

  it('counts an issue as overdue from the day after its due day, and never a closed one', () => {
    expect(filter(list, { due: ['overdue'] })).toEqual(['open'])
  })

  it('knows when a filter is on', () => {
    expect(issueFiltersActive({ ...DEFAULT_ISSUE_FILTERS, search: '  ' })).toBe(false)
    expect(issueFiltersActive({ ...DEFAULT_ISSUE_FILTERS, status: 'all' })).toBe(true)
    expect(issueFiltersActive({ ...DEFAULT_ISSUE_FILTERS, noLiveExposure: true })).toBe(true)
  })

  it('offers the models, classes and owners the issues carry, "none" last', () => {
    const items = issueFilterItems(list)
    expect(items.models.map((m) => m.title)).toEqual(['Billing', 'Shop', 'No model'])
    expect(items.classes.map((c) => c.title)).toEqual(['Old class', 'Vulnerability'])
    expect(items.owners.map((o) => o.title)).toEqual(['Ann', 'No owner'])
  })
})

describe('no live exposure', () => {
  it('is an unfinished issue whose exposures are all gone or settled', () => {
    expect(hasNoLiveExposure(issue({ links: [link({ state: 'gone' }), accepted('x-2')] }))).toBe(true)
  })

  it.each([
    ['present', link()],
    ['affirmed', link({ dispositionKind: 'AFFIRMED' })],
    ['superseded', link({ state: 'superseded', dispositionKind: 'SUPERSEDED' })],
    ['settled but needing review', accepted('x-3', { needsReview: true })],
  ])('is not one with an exposure that is %s', (_, live) => {
    expect(hasNoLiveExposure(issue({ links: [link({ targetId: 'x-9', state: 'gone' }), live] }))).toBe(false)
  })

  it('is not one without a linked exposure, nor a closed one', () => {
    expect(hasNoLiveExposure(issue({ links: [link({ kind: 'component', state: 'gone' })] }))).toBe(false)
    expect(hasNoLiveExposure(issue({ status: 'closed', closeReason: 'fixed', links: [link({ state: 'gone' })] }))).toBe(false)
  })

  it('counts a live exposure two issues link once', () => {
    expect(liveExposureCount(issue({ links: [link()] }), issue({ id: 'i-2', links: [link(), link({ targetId: 'x-2' })] }))).toBe(2)
  })
})

describe('the search', () => {
  const found = issue({
    description: 'Reachable from outside',
    owner: 'Ann',
    attributes: { cveId: 'CVE-2026-1234', tags: ['edge', 'tls'], cvssScore: 9.8 },
    links: [link({ name: 'Weak cipher' })],
  })

  it.each(['web', 'outside', 'vulnerability', 'shop', 'ann', 'cve-2026-1234', 'tls', '9.8', 'cipher'])('finds %s', (word) => {
    expect(matchesIssueSearch(found, word)).toBe(true)
  })

  it('wants every word, case ignored, in any order', () => {
    expect(matchesIssueSearch(found, ' SHOP  patch ')).toBe(true)
    expect(matchesIssueSearch(found, 'shop missing')).toBe(false)
  })
})

describe('the order', () => {
  it('starts with the most severe, then the last changed, not rated last', () => {
    const list = [
      issue({ id: 'none', updatedAt: '2026-12-20T00:00:00Z' }),
      issue({ id: 'low', severity: 'low' }),
      issue({ id: 'critical-old', severity: 'critical', updatedAt: '2026-12-01T00:00:00Z' }),
      issue({ id: 'critical-new', severity: 'critical', updatedAt: '2026-12-02T00:00:00Z' }),
    ]
    expect(ids(sortIssues(list, DEFAULT_ISSUE_SORT))).toEqual(['critical-new', 'critical-old', 'low', 'none'])
    // Turned round, an issue without a value still comes last.
    expect(ids(sortIssues(list, { key: 'severity', descending: false }))).toEqual(['low', 'critical-new', 'critical-old', 'none'])
  })
})

describe('the groups', () => {
  const list = [
    issue({ id: 'shop', severity: 'low' }),
    issue({ id: 'several', severity: 'critical', models: [{ id: 'm-1', name: 'Shop' }, { id: 'm-2', name: 'Billing' }] }),
    issue({ id: 'billing', models: [{ id: 'm-2', name: 'Billing' }] }),
    issue({ id: 'none', models: [] }),
  ]
  const grouped = (by: 'none' | 'severity' | 'model') =>
    groupIssues(list, by, DEFAULT_ISSUE_SORT).map((g) => [g.label, ids(g.rows)])

  it('lists an issue on several models once, under "Several models"', () => {
    expect(grouped('model')).toEqual([
      ['Billing', ['billing']],
      ['Shop', ['shop']],
      ['Several models', ['several']],
      ['No model', ['none']],
    ])
  })

  it('orders the severities from the most severe to not rated', () => {
    expect(grouped('severity').map(([label]) => label)).toEqual(['Critical', 'Low', 'Not rated'])
  })

  it('is one unnamed group without a grouping', () => {
    expect(grouped('none')).toEqual([['', ['several', 'shop', 'billing', 'none']]])
  })

  it('keeps two models of one name apart', () => {
    const twins = [issue({ models: [{ id: 'a', name: 'Shop' }] }), issue({ id: 'i-2', models: [{ id: 'b', name: 'Shop' }] })]
    expect(groupIssues(twins, 'model', DEFAULT_ISSUE_SORT)).toHaveLength(2)
  })

  it('knows when the list holds one model only', () => {
    expect(modelsDiffer([list[0]!, list[0]!])).toBe(false)
    expect(modelsDiffer([list[0]!, list[3]!])).toBe(true)
    expect(modelsDiffer([list[0]!, list[1]!])).toBe(true)
  })

  it('tells two sets of several models apart, whatever their order', () => {
    const on = (...ids: string[]) => issue({ models: ids.map((id) => ({ id, name: id })) })
    expect(modelsDiffer([on('a', 'b'), on('b', 'a')])).toBe(false)
    expect(modelsDiffer([on('a', 'b'), on('a', 'c')])).toBe(true)
  })
})
