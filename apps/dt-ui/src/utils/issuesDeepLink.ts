import type { LocationQuery } from 'vue-router'
import { SEVERITY_ORDER, type Severity } from './issueSeverity'

/** The longest issue id a deep link may carry; anything longer is ignored. */
const MAX_ISSUE_ID_LENGTH = 128

export interface IssuesDeepLink {
  /** Open the list filtered to this severity. */
  severity?: Severity
  /** Open this issue's row, when it is in the list. */
  issue?: string
}

const first = (value: LocationQuery[string] | undefined): string | null => {
  const v = Array.isArray(value) ? value[0] : value
  return typeof v === 'string' ? v : null
}

/**
 * Read the Issues page's deep link from its query: `?severity=<critical|high|medium|low>` and `?issue=<id>`. Unknown
 * severities, empty or over-long ids are dropped. A repeated parameter uses its first value.
 */
export function parseIssuesDeepLink (query: LocationQuery): IssuesDeepLink {
  const link: IssuesDeepLink = {}

  const severity = first(query.severity)?.toLowerCase()
  if (severity && (SEVERITY_ORDER as string[]).includes(severity)) {
    link.severity = severity as Severity
  }

  const issue = first(query.issue)?.trim()
  if (issue && issue.length <= MAX_ISSUE_ID_LENGTH) {
    link.issue = issue
  }

  return link
}

/** True when the query carries either deep-link parameter, valid or not, so the page knows to clear them. */
export function hasIssuesDeepLink (query: LocationQuery): boolean {
  return 'severity' in query || 'issue' in query
}
