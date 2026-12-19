import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RISK_FILTERS,
  NO_OWNER,
  applyRiskFilters,
  distinctOwners,
  filtersActive,
  groupKeyOf,
  hiddenCount,
  isOverdue,
  overdueOf,
  sortRiskRows,
  todayLocal,
  type RiskFilters,
} from '../riskFilters'
import { allFixture } from './riskFixtures'

const rows = allFixture().risks
const ids = (list: { riskId: string }[]) => list.map((r) => r.riskId)
const f = (over: Partial<RiskFilters>): RiskFilters => ({ ...DEFAULT_RISK_FILTERS, ...over })
const TODAY = '2026-12-18'

describe('applyRiskFilters', () => {
  it('shows open risks by default', () => {
    expect(ids(applyRiskFilters(rows, DEFAULT_RISK_FILTERS, TODAY))).toEqual(['r-1', 'r-2', 'r-3', 'r-5'])
    expect(ids(applyRiskFilters(rows, f({ status: 'closed' }), TODAY))).toEqual(['r-4'])
    expect(applyRiskFilters(rows, f({ status: 'all' }), TODAY)).toHaveLength(5)
  })

  it('filters by treatment, assessment and owner', () => {
    expect(ids(applyRiskFilters(rows, f({ treatments: ['mitigate', 'transfer'] }), TODAY))).toEqual(['r-1', 'r-5'])
    expect(ids(applyRiskFilters(rows, f({ assessment: 'assessed' }), TODAY))).toEqual(['r-1', 'r-5'])
    expect(ids(applyRiskFilters(rows, f({ assessment: 'unassessed' }), TODAY))).toEqual(['r-2', 'r-3'])
    expect(ids(applyRiskFilters(rows, f({ owners: [NO_OWNER] }), TODAY))).toEqual(['r-2', 'r-5'])
    expect(ids(applyRiskFilters(rows, f({ owners: ['Ana Example'] }), TODAY))).toEqual(['r-1'])
  })

  it('filters overdue open risks and a matrix cell', () => {
    expect(ids(applyRiskFilters(rows, f({ overdueOnly: true }), TODAY))).toEqual(['r-1', 'r-5'])
    expect(ids(applyRiskFilters(rows, f({ cell: 'LIKELY|HIGH' }), TODAY))).toEqual(['r-1'])
  })

  it('combines filters', () => {
    expect(ids(applyRiskFilters(rows, f({ overdueOnly: true, owners: [NO_OWNER] }), TODAY))).toEqual(['r-5'])
  })

  it('searches the ref, the statement parts, the owner and the model name, every word, case ignored', () => {
    const all = { status: 'all' as const }
    expect(ids(applyRiskFilters(rows, f({ ...all, search: 'r-002' }), TODAY))).toEqual(['r-2'])
    expect(ids(applyRiskFilters(rows, f({ ...all, search: 'PAYMENT adapter' }), TODAY))).toEqual(['r-2'])
    expect(ids(applyRiskFilters(rows, f({ ...all, search: 'double charges' }), TODAY))).toEqual(['r-2'])
    expect(ids(applyRiskFilters(rows, f({ ...all, search: 'ana' }), TODAY))).toEqual(['r-1', 'r-4'])
    expect(ids(applyRiskFilters(rows, f({ ...all, search: 'billing' }), TODAY))).toEqual(['r-5'])
    expect(ids(applyRiskFilters(rows, f({ ...all, search: 'shop interception' }), TODAY))).toEqual(['r-1'])
    expect(applyRiskFilters(rows, f({ ...all, search: '   ' }), TODAY)).toHaveLength(5)
    expect(filtersActive(f({ search: 'x' }))).toBe(true)
    expect(filtersActive(f({ search: '  ' }))).toBe(false)
  })

  it('counts what the filters hide', () => {
    expect(hiddenCount(rows, DEFAULT_RISK_FILTERS, TODAY)).toBe(1)
    expect(filtersActive(DEFAULT_RISK_FILTERS)).toBe(false)
    expect(filtersActive(f({ cell: 'RARE|LOW' }))).toBe(true)
  })
})

describe('overdue', () => {
  it('is strictly past', () => {
    expect(isOverdue('2026-12-17', TODAY)).toBe(true)
    expect(isOverdue(TODAY, TODAY)).toBe(false)
    expect(isOverdue(null, TODAY)).toBe(false)
  })

  it('never marks a closed risk', () => {
    expect(overdueOf({ status: 'closed', reviewBy: '2020-01-01', treatmentDue: null }, TODAY)).toEqual({ review: false, treatment: false })
    expect(overdueOf({ status: 'open', reviewBy: '2020-01-01', treatmentDue: '2099-01-01' }, TODAY)).toEqual({ review: true, treatment: false })
  })

  it('reads today as the local calendar day', () => {
    // 23:30 local on the 17th is the 17th, whatever the UTC day.
    expect(todayLocal(new Date(2026, 11, 17, 23, 30))).toBe('2026-12-17')
    expect(todayLocal(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01')
  })
})

describe('owners and groups', () => {
  it('lists distinct owners with no owner last', () => {
    expect(distinctOwners(rows)).toEqual(['Ana Example', 'Ben Example', NO_OWNER])
  })

  it('orders impact groups Critical first, unassessed last', () => {
    const keys = rows.map((r) => groupKeyOf(r, 'impact')).sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    expect(keys.map((k) => k.label)).toEqual(['Critical', 'High', 'Low', 'Unassessed', 'Unassessed'])
  })

  it('orders likelihood and cell groups most severe first', () => {
    const l = rows.map((r) => groupKeyOf(r, 'likelihood')).sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    expect(l.map((k) => k.label)).toEqual(['Almost certain', 'Likely', 'Possible', 'Rare', 'Unassessed'])
    const c = rows.map((r) => groupKeyOf(r, 'cell')).sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    expect(c[0]!.label).toBe('Likelihood Almost certain · Impact Critical')
    expect(c[c.length - 1]!.label).toBe('Unassessed')
  })

  it('groups by model name', () => {
    expect(groupKeyOf(rows[4]!, 'model').label).toBe('Billing')
  })
})

describe('sortRiskRows', () => {
  it('orders by ref by default, numbers in a ref as numbers, a risk without one last', () => {
    const shop = rows.filter((r) => r.modelId === 'm-1')
    expect(ids(sortRiskRows(shop))).toEqual(['r-1', 'r-2', 'r-4', 'r-3'])
    const refs = ['R-10', 'R-9', 'R-100'].map((refId, n) => ({ ...rows[0]!, riskId: `x-${n}`, refId }))
    expect(sortRiskRows(refs).map((r) => r.refId)).toEqual(['R-9', 'R-10', 'R-100'])
  })

  it('sorts by a column either way, a missing value last both ways, ties by ref', () => {
    expect(ids(sortRiskRows(rows, { key: 'owner', descending: false }))).toEqual(['r-1', 'r-4', 'r-3', 'r-5', 'r-2'])
    expect(ids(sortRiskRows(rows, { key: 'owner', descending: true }))).toEqual(['r-3', 'r-1', 'r-4', 'r-5', 'r-2'])
    expect(ids(sortRiskRows(rows, { key: 'treatmentDue', descending: false })).slice(-3)).toEqual(['r-2', 'r-4', 'r-3'])
    expect(ids(sortRiskRows(rows, { key: 'treatment', descending: false }))[0]).toBe('r-4')
  })

  it('leaves its input as it was', () => {
    const copy = [...rows]
    sortRiskRows(rows, { key: 'owner', descending: true })
    expect(rows).toEqual(copy)
  })
})
