import { severityOf, SEVERITY_ORDER, type Severity } from './issueSeverity'

/** An open issue counts as stale after this many days without a change. */
export const STALE_AFTER_DAYS = 30

/** How many issues the home page lists as the most severe. */
export const TOP_ISSUES = 5

const DAY_MS = 24 * 60 * 60 * 1000

export type SeverityBucket = Severity | 'unrated'

export interface HomeIssue {
  id: string
  name: string
  createdAt?: string | null
  updatedAt?: string | null
  syncedAttributes?: any
}

export interface OpenIssuesSummary<T extends HomeIssue> {
  bySeverity: Record<SeverityBucket, number>
  top: T[]
  stale: T[]
}

/**
 * The time an issue last changed: its `updatedAt`, or its `createdAt` when `updatedAt` is empty or unparseable.
 * Null when neither parses. Issues written by other clients may carry no timestamps at all.
 */
export function lastChangedAt (issue: HomeIssue): number | null {
  for (const value of [issue.updatedAt, issue.createdAt]) {
    if (!value) continue
    const t = Date.parse(value)
    if (!Number.isNaN(t)) return t
  }
  return null
}

const rank = (issue: HomeIssue): number => {
  const severity = severityOf(issue)
  return severity === null ? SEVERITY_ORDER.length : SEVERITY_ORDER.indexOf(severity)
}

/**
 * Summarise a list of open issues for the home page: a count per severity (issues with no known severity count as
 * `unrated`), the most severe issues (critical first; within a level the most recently changed first; unrated last),
 * and the stale ones (no change for `staleDays`, oldest first). An issue with no usable timestamp is never stale.
 */
export function summariseOpenIssues<T extends HomeIssue> (
  issues: T[],
  { now = Date.now(), staleDays = STALE_AFTER_DAYS, topN = TOP_ISSUES }: { now?: number, staleDays?: number, topN?: number } = {},
): OpenIssuesSummary<T> {
  const bySeverity: Record<SeverityBucket, number> = { critical: 0, high: 0, medium: 0, low: 0, unrated: 0 }
  for (const issue of issues) {
    bySeverity[severityOf(issue) ?? 'unrated']++
  }

  const top = [...issues]
    .sort((a, b) => rank(a) - rank(b) || (lastChangedAt(b) ?? -Infinity) - (lastChangedAt(a) ?? -Infinity))
    .slice(0, topN)

  const cutoff = now - staleDays * DAY_MS
  const stale = issues
    .map(issue => ({ issue, t: lastChangedAt(issue) }))
    .filter((entry): entry is { issue: T, t: number } => entry.t !== null && entry.t < cutoff)
    .sort((a, b) => a.t - b.t)
    .map(entry => entry.issue)

  return { bySeverity, top, stale }
}
