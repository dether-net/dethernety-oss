/**
 * The Risks page's client-side filters, search, grouping and order. The model filter drives the read itself; these
 * narrow what was read. Days compare as local calendar days (`YYYY-MM-DD`), the shape the register stores.
 */
import type { RiskFields, RiskImpact, RiskLikelihood, RiskTreatment } from '@dethernety/dt-core'
import { RISK_IMPACTS, RISK_LIKELIHOODS } from '@dethernety/dt-core/risk-register'
import { IMPACT_LABELS, LIKELIHOOD_LABELS, RISK_COPY, TREATMENT_LABELS } from './riskCopy'
import { cellKey } from './riskMatrix'

/** The owner filter's entry for a risk without an owner. */
export const NO_OWNER = ''

export type RiskStatusFilter = 'open' | 'closed' | 'all'
export type RiskAssessmentFilter = 'all' | 'assessed' | 'unassessed'
export type RiskGroupBy = 'model' | 'impact' | 'likelihood' | 'cell' | 'none'

export interface RiskFilters {
  treatments: RiskTreatment[]
  status: RiskStatusFilter
  assessment: RiskAssessmentFilter
  /** Owners to show; NO_OWNER for risks without one. Empty shows every owner. */
  owners: string[]
  overdueOnly: boolean
  /** A matrix cell, `LIKELIHOOD|IMPACT`, or null. */
  cell: string | null
  /** Words to find in the ref, the statement, the owner or the model name, case ignored. Empty finds every risk. */
  search: string
}

export const DEFAULT_RISK_FILTERS: Readonly<RiskFilters> = Object.freeze({
  treatments: [],
  status: 'open',
  assessment: 'all',
  owners: [],
  overdueOnly: false,
  cell: null,
  search: '',
})

/** Today as a local calendar day. */
export function todayLocal(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** True when `day` is strictly before `today`; false for no day. */
export function isOverdue(day: string | null | undefined, today: string): boolean {
  return typeof day === 'string' && day !== '' && day < today
}

/** Which of an open risk's dates have passed. A closed risk is never overdue. */
export function overdueOf(row: Pick<RiskFields, 'status' | 'reviewBy' | 'treatmentDue'>, today: string): { review: boolean; treatment: boolean } {
  if (row.status === 'closed') return { review: false, treatment: false }
  return { review: isOverdue(row.reviewBy, today), treatment: isOverdue(row.treatmentDue, today) }
}

export const isAssessed = (row: Pick<RiskFields, 'assessedLikelihood' | 'assessedImpact'>): boolean =>
  row.assessedLikelihood !== null && row.assessedImpact !== null

/** The search's words, lower case: a row must hold every one. */
const searchWords = (search: string | undefined): string[] =>
  (search ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')

/** Whether the row's ref, statement parts, owner or model name hold every word of the search. */
export function matchesRiskSearch(row: RiskFields, search: string | undefined): boolean {
  const words = searchWords(search)
  if (words.length === 0) return true
  const text = [row.refId, row.causeText, row.eventText, row.impactText, row.owner, row.modelName]
    .filter((part): part is string => typeof part === 'string')
    .join('\n')
    .toLowerCase()
  return words.every((word) => text.includes(word))
}

export function matchesRiskFilters<T extends RiskFields>(row: T, filters: RiskFilters, today: string): boolean {
  if (filters.status !== 'all' && row.status !== filters.status) return false
  if (filters.treatments.length > 0 && !filters.treatments.includes(row.treatment)) return false
  if (filters.assessment === 'assessed' && !isAssessed(row)) return false
  if (filters.assessment === 'unassessed' && isAssessed(row)) return false
  if (filters.owners.length > 0 && !filters.owners.includes(row.owner ?? NO_OWNER)) return false
  if (filters.overdueOnly) {
    const overdue = overdueOf(row, today)
    if (!overdue.review && !overdue.treatment) return false
  }
  if (filters.cell !== null) {
    if (!isAssessed(row) || cellKey(row.assessedLikelihood!, row.assessedImpact!) !== filters.cell) return false
  }
  return matchesRiskSearch(row, filters.search)
}

export function applyRiskFilters<T extends RiskFields>(rows: readonly T[], filters: RiskFilters, today: string): T[] {
  return rows.filter((row) => matchesRiskFilters(row, filters, today))
}

/** How many of the read rows the filters hide. */
export function hiddenCount<T extends RiskFields>(rows: readonly T[], filters: RiskFilters, today: string): number {
  return rows.length - applyRiskFilters(rows, filters, today).length
}

/** Whether any filter narrows the rows. */
export function filtersActive(filters: RiskFilters): boolean {
  return (
    filters.treatments.length > 0 ||
    filters.status !== DEFAULT_RISK_FILTERS.status ||
    filters.assessment !== 'all' ||
    filters.owners.length > 0 ||
    filters.overdueOnly ||
    filters.cell !== null ||
    searchWords(filters.search).length > 0
  )
}

/** The owners the rows carry, sorted; NO_OWNER last when some risk has none. */
export function distinctOwners(rows: readonly Pick<RiskFields, 'owner'>[]): string[] {
  const owners = new Set<string>()
  let none = false
  for (const row of rows) {
    if (row.owner) owners.add(row.owner)
    else none = true
  }
  const sorted = [...owners].sort((a, b) => a.localeCompare(b))
  return none ? [...sorted, NO_OWNER] : sorted
}

/** The table's sortable columns. */
export type RiskSortKey = 'refId' | 'modelName' | 'treatment' | 'owner' | 'treatmentDue'
export interface RiskSort {
  key: RiskSortKey
  descending: boolean
}
/** By ref, ascending: the table's order until a column is chosen. */
export const DEFAULT_RISK_SORT: Readonly<RiskSort> = Object.freeze({ key: 'refId', descending: false })

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** A column's value as the table shows it, or null for none. */
const sortValue = (row: RiskFields, key: RiskSortKey): string | null => {
  const value = key === 'treatment' ? TREATMENT_LABELS[row.treatment] ?? row.treatment : key === 'modelName' ? row.modelName ?? row.modelId : row[key]
  return typeof value === 'string' && value !== '' ? value : null
}

/** Two values, the numbers in them compared as numbers; a missing value after any value. */
const compareValues = (a: string | null, b: string | null, sign: number): number => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return collator.compare(a, b) * sign
}

/**
 * The rows in the table's order: by the chosen column, a row without a value last whichever way it sorts; ties by
 * ref, then by id, so the order never changes between reads.
 */
export function sortRiskRows<T extends RiskFields>(rows: readonly T[], sort: RiskSort = DEFAULT_RISK_SORT): T[] {
  const sign = sort.descending ? -1 : 1
  return [...rows].sort(
    (a, b) =>
      compareValues(sortValue(a, sort.key), sortValue(b, sort.key), sign) ||
      compareValues(sortValue(a, 'refId'), sortValue(b, 'refId'), 1) ||
      (a.riskId < b.riskId ? -1 : a.riskId > b.riskId ? 1 : 0),
  )
}

const rank = (list: readonly string[], value: string): string => String(list.length - 1 - list.indexOf(value))
const UNASSESSED_KEY = `9|${RISK_COPY.unassessedTable}`

/**
 * The group a row falls in: a sort key that orders the groups as a string sort (most severe first, unassessed last)
 * and the label its header shows.
 */
export function groupKeyOf(row: RiskFields, groupBy: RiskGroupBy): { sortKey: string; label: string } {
  switch (groupBy) {
    case 'model': {
      const label = row.modelName ?? row.modelId
      return { sortKey: `${label.toLowerCase()}|${row.modelId}`, label }
    }
    case 'impact':
      return row.assessedImpact
        ? { sortKey: `${rank(RISK_IMPACTS, row.assessedImpact)}|${IMPACT_LABELS[row.assessedImpact]}`, label: IMPACT_LABELS[row.assessedImpact] }
        : { sortKey: UNASSESSED_KEY, label: RISK_COPY.unassessedTable }
    case 'likelihood':
      return row.assessedLikelihood
        ? {
            sortKey: `${rank(RISK_LIKELIHOODS, row.assessedLikelihood)}|${LIKELIHOOD_LABELS[row.assessedLikelihood]}`,
            label: LIKELIHOOD_LABELS[row.assessedLikelihood],
          }
        : { sortKey: UNASSESSED_KEY, label: RISK_COPY.unassessedTable }
    case 'cell': {
      if (!isAssessed(row)) return { sortKey: `99|${RISK_COPY.unassessedTable}`, label: RISK_COPY.unassessedTable }
      const l = row.assessedLikelihood as RiskLikelihood
      const i = row.assessedImpact as RiskImpact
      const label = RISK_COPY.cellChip(LIKELIHOOD_LABELS[l], IMPACT_LABELS[i])
      return { sortKey: `${rank(RISK_LIKELIHOODS, l)}${rank(RISK_IMPACTS, i)}|${label}`, label }
    }
    default:
      return { sortKey: '', label: '' }
  }
}
