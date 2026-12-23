/**
 * The Issues page's filters, search, grouping and order, over the issues the list holds. Days compare as local
 * calendar days (`YYYY-MM-DD`), the shape an issue stores.
 */
import { ISSUE_SEVERITIES, ISSUE_STATUSES, isExposureLinkSettled } from '@dethernety/dt-core'
import type { IssueRecord, IssueSeverity, IssueStatus } from '@dethernety/dt-core'
import { isOverdue } from '@/utils/riskRegister/riskFilters'
import { ISSUE_COPY, SEVERITY_LABELS } from './issueCopy'

/** The filters' entries for an issue without an owner, a model or a severity. */
export const NO_OWNER = ''
export const NO_MODEL = ''
export const NOT_RATED = 'none'

export type IssueStatusFilter = 'unfinished' | 'closed' | 'all'
export type IssueGroupBy = 'none' | 'severity' | 'model' | 'class'
export type IssueSeverityFilter = IssueSeverity | typeof NOT_RATED
/** When an unfinished issue is due: past, within 7 days, within 8 to 30, later, or without a date. */
export type IssueDueFilter = 'overdue' | 'week' | 'month' | 'later' | 'none'

export interface IssueFilters {
  status: IssueStatusFilter
  /** Single statuses. While there are any they take the place of `status`, which applies again once they are gone. */
  statuses: IssueStatus[]
  /** Model ids, NO_MODEL for issues without one. Empty shows every model; so do the empty lists below. */
  models: string[]
  /** Class keys, as `classKeyOf` gives them. */
  classes: string[]
  severities: IssueSeverityFilter[]
  owners: string[]
  /** A closed issue is never due, so any of these lists unfinished issues only. */
  due: IssueDueFilter[]
  noLiveExposure: boolean
  /** Words to find, case ignored: an issue must hold every one. */
  search: string
}

export const DEFAULT_ISSUE_FILTERS: Readonly<IssueFilters> = Object.freeze({
  status: 'unfinished',
  statuses: [],
  models: [],
  classes: [],
  severities: [],
  owners: [],
  due: [],
  noLiveExposure: false,
  search: '',
})

/** Lets go of the filters that are about unfinished issues: with only closed ones listed, they would leave none. */
export const UNFINISHED_ONLY_OFF: Pick<IssueFilters, 'due' | 'noLiveExposure'> = { due: [], noLiveExposure: false }

export const SEVERITY_FILTERS: readonly IssueSeverityFilter[] = [...ISSUE_SEVERITIES, NOT_RATED]
export const DUE_FILTERS: readonly IssueDueFilter[] = ['overdue', 'week', 'month', 'later', 'none']

export const isUnfinished = (issue: Pick<IssueRecord, 'status'>): boolean => issue.status !== 'closed'

/** Whether an unfinished issue's due day has passed. */
export const isIssueOverdue = (issue: Pick<IssueRecord, 'status' | 'dueDate'>, today: string): boolean =>
  isUnfinished(issue) && isOverdue(issue.dueDate, today)

/** The day `days` after `day`, both `YYYY-MM-DD`. */
function dayAfter(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** When an unfinished issue is due, as the due filter names it; null for a closed one. */
export function dueFilterOf(issue: Pick<IssueRecord, 'status' | 'dueDate'>, today: string): IssueDueFilter | null {
  if (!isUnfinished(issue)) return null
  if (!issue.dueDate) return 'none'
  if (isOverdue(issue.dueDate, today)) return 'overdue'
  if (issue.dueDate <= dayAfter(today, 7)) return 'week'
  return issue.dueDate <= dayAfter(today, 30) ? 'month' : 'later'
}

/** The linked exposures that still ask for work, each once however many of the issues link it. */
export function liveExposureCount(...issues: Pick<IssueRecord, 'links'>[]): number {
  const live = issues.flatMap((i) => i.links).filter((l) => l.kind === 'exposure' && !isExposureLinkSettled(l))
  return new Set(live.map((l) => l.targetId)).size
}

/** An unfinished issue with linked exposures, every one of them gone or settled by a disposition. */
export const hasNoLiveExposure = (issue: Pick<IssueRecord, 'status' | 'links'>): boolean =>
  isUnfinished(issue) && issue.links.some((l) => l.kind === 'exposure') && liveExposureCount(issue) === 0

/** A class by its id; by its name once the class is gone. */
export const classKeyOf = (issue: Pick<IssueRecord, 'issueClass'>): string =>
  issue.issueClass.id ?? `name:${issue.issueClass.name}`

const searchWords = (search: string): string[] => search.toLowerCase().split(/\s+/).filter(Boolean)

/** What the search reads of each issue, built once: every filter count goes over the whole list. */
const searchTexts = new WeakMap<IssueRecord, string>()
function searchTextOf(issue: IssueRecord): string {
  let text = searchTexts.get(issue)
  if (text === undefined) {
    text = [
      issue.name,
      issue.description ?? '',
      issue.issueClass.name,
      issue.owner ?? '',
      ...issue.models.map((m) => m.name),
      ...Object.values(issue.attributes ?? {}).flat().map(String),
      ...issue.links.map((l) => l.name),
    ]
      .join('\n')
      .toLowerCase()
    searchTexts.set(issue, text)
  }
  return text
}

export function matchesIssueSearch(issue: IssueRecord, search: string): boolean {
  const words = searchWords(search)
  if (words.length === 0) return true
  const text = searchTextOf(issue)
  return words.every((word) => text.includes(word))
}

export function matchesIssueFilters(issue: IssueRecord, filters: IssueFilters, today: string): boolean {
  if (filters.statuses.length > 0) {
    if (!filters.statuses.includes(issue.status)) return false
  } else if (filters.status !== 'all' && isUnfinished(issue) !== (filters.status === 'unfinished')) return false
  if (filters.models.length > 0) {
    const ids = issue.models.length > 0 ? issue.models.map((m) => m.id) : [NO_MODEL]
    if (!ids.some((id) => id !== null && filters.models.includes(id))) return false
  }
  if (filters.classes.length > 0 && !filters.classes.includes(classKeyOf(issue))) return false
  if (filters.severities.length > 0 && !filters.severities.includes(issue.severity ?? NOT_RATED)) return false
  if (filters.owners.length > 0 && !filters.owners.includes(issue.owner ?? NO_OWNER)) return false
  if (filters.due.length > 0) {
    const due = dueFilterOf(issue, today)
    if (due === null || !filters.due.includes(due)) return false
  }
  if (filters.noLiveExposure && !hasNoLiveExposure(issue)) return false
  return matchesIssueSearch(issue, filters.search)
}

export const applyIssueFilters = (issues: readonly IssueRecord[], filters: IssueFilters, today: string): IssueRecord[] =>
  issues.filter((issue) => matchesIssueFilters(issue, filters, today))

/** The status choice that covers what is listed: that of the single statuses while there are any. */
export function statusShown(filters: Pick<IssueFilters, 'status' | 'statuses'>): IssueStatusFilter {
  if (filters.statuses.length === 0) return filters.status
  if (!filters.statuses.includes('closed')) return 'unfinished'
  return filters.statuses.length === 1 ? 'closed' : 'all'
}

/** Whether any filter differs from its default. */
export const issueFiltersActive = (filters: IssueFilters): boolean =>
  filters.status !== DEFAULT_ISSUE_FILTERS.status ||
  filters.statuses.length > 0 ||
  filters.models.length > 0 ||
  filters.classes.length > 0 ||
  filters.severities.length > 0 ||
  filters.owners.length > 0 ||
  filters.due.length > 0 ||
  filters.noLiveExposure ||
  searchWords(filters.search).length > 0

export interface FilterItem {
  value: string
  title: string
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
/** The items by title, the one for "none" last. */
const toItems = (byValue: Map<string, string>, none: string | null): FilterItem[] => [
  ...[...byValue].map(([value, title]) => ({ value, title })).sort((a, b) => collator.compare(a.title, b.title)),
  ...(none === null ? [] : [{ value: '', title: none }]),
]

/** The models, classes and owners the issues carry, as the selects offer them. */
export function issueFilterItems(issues: readonly IssueRecord[]): Record<'models' | 'classes' | 'owners', FilterItem[]> {
  const models = new Map<string, string>()
  const classes = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const issue of issues) {
    for (const m of issue.models) if (m.id) models.set(m.id, m.name)
    classes.set(classKeyOf(issue), issue.issueClass.name)
    if (issue.owner) owners.set(issue.owner, issue.owner)
  }
  return {
    models: toItems(models, issues.some((i) => i.models.length === 0) ? ISSUE_COPY.noModel : null),
    classes: toItems(classes, null),
    owners: toItems(owners, issues.some((i) => !i.owner) ? ISSUE_COPY.noOwner : null),
  }
}

/** The table's sortable columns. */
export type IssueSortKey = 'name' | 'severity' | 'model' | 'status' | 'owner' | 'dueDate'
export interface IssueSort {
  key: IssueSortKey
  descending: boolean
}
/** Most severe first, then last changed. */
export const DEFAULT_ISSUE_SORT: Readonly<IssueSort> = Object.freeze({ key: 'severity', descending: true })

/** An issue's models as one cell reads them. */
export function modelLabel(issue: Pick<IssueRecord, 'models'>): string {
  if (issue.models.length === 0) return ISSUE_COPY.noModel
  return issue.models.length === 1 ? issue.models[0]!.name : ISSUE_COPY.modelCount(issue.models.length)
}

const severityRank = (severity: IssueSeverity): number => ISSUE_SEVERITIES.length - ISSUE_SEVERITIES.indexOf(severity)

/** A column's value, or null for none. */
function sortValue(issue: IssueRecord, key: IssueSortKey): string | number | null {
  switch (key) {
    case 'severity':
      return issue.severity ? severityRank(issue.severity) : null
    case 'status':
      return ISSUE_STATUSES.indexOf(issue.status)
    case 'model':
      return issue.models.length > 0 ? modelLabel(issue) : null
    default:
      return issue[key] || null
  }
}

/**
 * The issues by the chosen column, one without a value last whichever way it sorts; ties by the last change, then by
 * id, so the order never changes between reads.
 */
export function sortIssues(issues: readonly IssueRecord[], sort: IssueSort): IssueRecord[] {
  const sign = sort.descending ? -1 : 1
  const byColumn = (a: string | number | null, b: string | number | null): number => {
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
    return (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b))) * sign
  }
  const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...issues].sort(
    (a, b) =>
      byColumn(sortValue(a, sort.key), sortValue(b, sort.key)) || byText(b.updatedAt, a.updatedAt) || byText(a.id, b.id),
  )
}

export interface IssueGroup {
  /** The group's key, also when folded; empty for the one group of an ungrouped table. */
  key: string
  /** The group row's name; empty for no group row. */
  label: string
  rows: IssueRecord[]
}

/** The one group an issue falls in, and the group's place, before the labels are compared. */
function groupOf(issue: IssueRecord, groupBy: IssueGroupBy): { key: string; label: string; rank: number } {
  switch (groupBy) {
    case 'severity':
      return issue.severity
        ? { key: issue.severity, label: SEVERITY_LABELS[issue.severity], rank: -severityRank(issue.severity) }
        : { key: NOT_RATED, label: ISSUE_COPY.notRated, rank: 0 }
    case 'model': {
      const [only] = issue.models
      if (!only) return { key: 'none', label: ISSUE_COPY.noModel, rank: 2 }
      if (issue.models.length > 1) return { key: 'several', label: ISSUE_COPY.severalModels, rank: 1 }
      return { key: `model:${only.id}`, label: only.name, rank: 0 }
    }
    case 'class':
      return { key: classKeyOf(issue), label: issue.issueClass.name, rank: 0 }
    default:
      return { key: '', label: '', rank: 0 }
  }
}

export function groupIssues(issues: readonly IssueRecord[], groupBy: IssueGroupBy, sort: IssueSort): IssueGroup[] {
  const groups = new Map<string, IssueGroup & { rank: number }>()
  for (const issue of issues) {
    const group = groupOf(issue, groupBy)
    if (!groups.has(group.key)) groups.set(group.key, { ...group, rows: [] })
    groups.get(group.key)!.rows.push(issue)
  }
  return [...groups.values()]
    .sort((a, b) => a.rank - b.rank || collator.compare(a.label, b.label) || (a.key < b.key ? -1 : 1))
    .map(({ key, label, rows }) => ({ key, label, rows: sortIssues(rows, sort) }))
}

/** A group with the rows the table draws, and how many it has in all. */
export interface CappedGroup extends IssueGroup {
  count: number
}

/**
 * The groups with their first `limit` rows between them, and those of `kept` wherever they sort. A folded group draws
 * none and takes nothing of the limit.
 */
export function capGroups(
  groups: readonly IssueGroup[],
  collapsed: readonly string[],
  limit: number,
  kept: ReadonlySet<string>,
): CappedGroup[] {
  let left = limit
  return groups.map((group) => {
    const count = group.rows.length
    if (collapsed.includes(group.key)) return { ...group, rows: [], count }
    const room = left
    left = Math.max(0, left - count)
    return { ...group, rows: group.rows.filter((issue, i) => i < room || kept.has(issue.id)), count }
  })
}

/** An issue's set of models as one key, whatever order they come in. */
const modelSetKey = (issue: Pick<IssueRecord, 'models'>): string =>
  JSON.stringify(issue.models.map((m) => m.id ?? `name:${m.name}`).sort())

/** Whether the issues differ in their models: with the same for all, the column says nothing. */
export const modelsDiffer = (issues: readonly IssueRecord[]): boolean => new Set(issues.map(modelSetKey)).size > 1
