import type { IssueRecord } from '@dethernety/dt-core'
import { SEVERITY_ORDER, type Severity } from './issueSeverity'

/** An unfinished issue counts as stale after this many days without a change. */
export const STALE_AFTER_DAYS = 30

/** How many issues the home page lists as the most severe. */
export const TOP_ISSUES = 5

const DAY_MS = 24 * 60 * 60 * 1000

export type SeverityBucket = Severity | 'unrated'

export type HomeIssue = Pick<IssueRecord, 'id' | 'name' | 'severity' | 'updatedAt'>

export interface HomeIssuesSummary<T extends HomeIssue> {
  bySeverity: Record<SeverityBucket, number>
  top: T[]
  stale: T[]
}

const rank = ({ severity }: HomeIssue): number => (severity === null ? SEVERITY_ORDER.length : SEVERITY_ORDER.indexOf(severity))

/**
 * Summarise the unfinished issues for the home page: a count per severity, the most severe issues (critical first;
 * within a level the most recently changed first; those not rated last), and the stale ones (no change for `staleDays`,
 * oldest first).
 */
export function summariseIssues<T extends HomeIssue> (
  issues: readonly T[],
  { now = Date.now(), staleDays = STALE_AFTER_DAYS, topN = TOP_ISSUES }: { now?: number, staleDays?: number, topN?: number } = {},
): HomeIssuesSummary<T> {
  const bySeverity: Record<SeverityBucket, number> = { critical: 0, high: 0, medium: 0, low: 0, unrated: 0 }
  for (const issue of issues) bySeverity[issue.severity ?? 'unrated']++

  const top = [...issues].sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, topN)

  const cutoff = now - staleDays * DAY_MS
  const stale = issues
    .filter(issue => Date.parse(issue.updatedAt) < cutoff)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))

  return { bySeverity, top, stale }
}
