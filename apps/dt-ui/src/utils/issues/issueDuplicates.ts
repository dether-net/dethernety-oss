/** Which issue may stay when others are closed as its duplicates, and in what order it is looked for. */
import { ISSUE_CAPS, type IssueRecord } from '@dethernety/dt-core'
import { isUnfinished, matchesIssueSearch } from './issueFilters'

/** The most issues one action closes as duplicates. */
export const MAX_DUPLICATES = ISSUE_CAPS.duplicates

/** An issue that is itself closed as a duplicate cannot stay. */
export const canStay = (issue: Pick<IssueRecord, 'closeReason'>): boolean => issue.closeReason !== 'duplicate'

/**
 * The issues one issue may be a duplicate of: every other that can stay and matches the search, unfinished first,
 * then those that share a model with it, in the order given otherwise.
 */
export function duplicateTargets(issue: IssueRecord, issues: readonly IssueRecord[], search: string): IssueRecord[] {
  const models = new Set(issue.models.map((m) => m.id))
  const rank = (other: IssueRecord) => (isUnfinished(other) ? 0 : 2) + (other.models.some((m) => models.has(m.id)) ? 0 : 1)
  return issues
    .filter((other) => other.id !== issue.id && canStay(other) && matchesIssueSearch(other, search))
    .sort((a, b) => rank(a) - rank(b))
}
