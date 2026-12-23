/**
 * How the listed issues spread over one of four properties, for the Issues page's side panel: a row for each value,
 * with its count and what pressing it does to the filters. The counts follow the other filters, never the property's own.
 */
import { ISSUE_STATUSES } from '@dethernety/dt-core'
import type { IssueRecord, IssueStatus } from '@dethernety/dt-core'
import { DUE_LABELS, ISSUE_COPY, SEVERITY_LABELS, STATUS_LABELS } from './issueCopy'
import {
  DEFAULT_ISSUE_FILTERS,
  DUE_FILTERS,
  NOT_RATED,
  NO_MODEL,
  SEVERITY_FILTERS,
  UNFINISHED_ONLY_OFF,
  applyIssueFilters,
  dueFilterOf,
  type FilterItem,
  type IssueFilters,
} from './issueFilters'

export type IssueSpreadBy = 'severity' | 'status' | 'model' | 'due'

export interface IssueSpreadRow {
  key: string
  label: string
  count: number
  /** Whether the list is filtered to it. */
  on: boolean
}

const toggled = <T>(list: readonly T[], value: T): T[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value]

/** The statuses the filters name one by one; "Closed" is the only one its own choice in the bar stands for. */
const statusesOn = (filters: IssueFilters): IssueStatus[] =>
  filters.statuses.length > 0 ? filters.statuses : filters.status === 'closed' ? ['closed'] : []

/** The filters' change that lists just these statuses; with none left, the bar's own choice applies again. */
const toStatuses = (filters: IssueFilters, statuses: IssueStatus[]): Partial<IssueFilters> => ({
  statuses,
  // The bar's "Closed" was the pressed row itself: without it the default applies.
  ...(filters.statuses.length === 0 && filters.status === 'closed' ? { status: DEFAULT_ISSUE_FILTERS.status } : {}),
  ...(statuses.length === 1 && statuses[0] === 'closed' ? UNFINISHED_ONLY_OFF : {}),
})

/** What pressing a row changes: its value joins the filter, or leaves it. */
export function toggleSpread(filters: IssueFilters, by: IssueSpreadBy, key: string): Partial<IssueFilters> {
  switch (by) {
    case 'severity':
      return { severities: toggled(filters.severities, key as IssueFilters['severities'][number]) }
    case 'status':
      return toStatuses(filters, toggled(statusesOn(filters), key as IssueStatus))
    case 'model':
      return { models: toggled(filters.models, key) }
    case 'due':
      return { due: toggled(filters.due, key as IssueFilters['due'][number]) }
  }
}

/** The filters without the property's own. */
const without = (filters: IssueFilters, by: IssueSpreadBy): IssueFilters => {
  switch (by) {
    case 'severity':
      return { ...filters, severities: [] }
    case 'status':
      return { ...filters, status: 'all', statuses: [] }
    case 'model':
      return { ...filters, models: [] }
    case 'due':
      return { ...filters, due: [] }
  }
}

/** The rows: the models with the most issues first, "No model" last; the other properties in their own order. */
export function issueSpread(
  issues: readonly IssueRecord[],
  filters: IssueFilters,
  by: IssueSpreadBy,
  models: readonly FilterItem[],
  today: string,
): IssueSpreadRow[] {
  const counts = new Map<string, number>()
  const count = (key: string | null) => {
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const issue of applyIssueFilters(issues, without(filters, by), today)) {
    if (by === 'severity') count(issue.severity ?? NOT_RATED)
    else if (by === 'status') count(issue.status)
    else if (by === 'due') count(dueFilterOf(issue, today))
    else if (issue.models.length === 0) count(NO_MODEL)
    else for (const id of new Set(issue.models.map((m) => m.id))) count(id)
  }
  const row = (on: readonly string[]) => (key: string, label: string): IssueSpreadRow => ({
    key,
    label,
    count: counts.get(key) ?? 0,
    on: on.includes(key),
  })
  switch (by) {
    case 'severity':
      return SEVERITY_FILTERS.map((s) => row(filters.severities)(s, s === NOT_RATED ? ISSUE_COPY.notRated : SEVERITY_LABELS[s]))
    case 'status':
      return ISSUE_STATUSES.map((s) => row(statusesOn(filters))(s, STATUS_LABELS[s]))
    case 'due':
      return DUE_FILTERS.map((d) => row(filters.due)(d, DUE_LABELS[d]))
    case 'model':
      return models
        .map((m) => row(filters.models)(m.value, m.title))
        .filter((r) => r.count > 0 || r.on)
        .sort((a, b) => Number(a.key === NO_MODEL) - Number(b.key === NO_MODEL) || b.count - a.count)
  }
}
