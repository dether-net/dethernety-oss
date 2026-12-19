/**
 * An analysis's report details: read live, suggested from the analyses of the same element(s), and saved. Every
 * failure rejects with a DtRequestError carrying the server's `extensions.code`, which reaches the client in
 * production while the message does not; callers that tell refusals apart match the code.
 */
import * as Apollo from '@apollo/client'
import { DtUtils } from '../dt-utils/dt-utils.js'
import { toDtRequestError } from '../dt-utils/errors.js'
import type { ReportDetails, ReportDetailsChanges } from '../interfaces/report-details-interface.js'
import { REPORT_DETAILS, SET_REPORT_DETAILS, SUGGEST_REPORT_DETAILS } from './dt-report-details-gql.js'

interface ReportDetailsRow {
  client?: unknown
  author?: unknown
  project?: unknown
  customFields?: unknown
  updated?: unknown
}

const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

/**
 * A row from the server as a report reads it; null stays null. A custom field without a text label and value is
 * dropped.
 */
function toReportDetails(row: unknown): ReportDetails | null {
  if (row === null || typeof row !== 'object') return null
  const { client, author, project, customFields, updated } = row as ReportDetailsRow
  const details: ReportDetails = {}
  if (text(client)) details.client = client
  if (text(author)) details.author = author
  if (text(project)) details.project = project
  if (Array.isArray(customFields)) {
    const fields = (customFields as unknown[])
      .filter((field): field is { label: string; value: string } => {
        const f = field as { label?: unknown; value?: unknown } | null
        return f !== null && typeof f === 'object' && text(f.label) && text(f.value)
      })
      .map((field) => ({ label: field.label, value: field.value }))
    if (fields.length > 0) details.customFields = fields
  }
  if (text(updated)) details.updated = updated
  return details
}

export class DtReportDetails {
  private dtUtils: DtUtils

  constructor(apolloClient: Apollo.ApolloClient) {
    this.dtUtils = new DtUtils(apolloClient)
  }

  // Read live: the details can change in the dialog at any time, and a report must print the current ones.
  private async read(query: Apollo.DocumentNode, field: string, action: string, analysisId: string): Promise<ReportDetails | null> {
    try {
      const data = await this.dtUtils.performQuery<Record<string, unknown> | null | undefined>({
        query,
        variables: { analysisId },
        action,
        fetchPolicy: 'network-only',
      })
      return toReportDetails(data?.[field])
    } catch (error) {
      throw toDtRequestError(error)
    }
  }

  /** The analysis's report details; null when it has none (bound to no element). */
  get = async (analysisId: string): Promise<ReportDetails | null> =>
    this.read(REPORT_DETAILS, 'reportDetails', 'getReportDetails', analysisId)

  /** The newest report details among the other analyses of the same element(s); null when none has any. */
  suggest = async (analysisId: string): Promise<ReportDetails | null> =>
    this.read(SUGGEST_REPORT_DETAILS, 'suggestReportDetails', 'suggestReportDetails', analysisId)

  /**
   * Saves the changed keys only, so a save leaves what another editor set in other keys; returns the details as
   * stored, null when the analysis has none.
   */
  set = async (analysisId: string, changes: ReportDetailsChanges): Promise<ReportDetails | null> => {
    try {
      const data = await this.dtUtils.performMutation<{ setReportDetails?: unknown }>({
        mutation: SET_REPORT_DETAILS,
        variables: { analysisId, details: changes },
        // The whole answer: a null field is an answer here, not a failure.
        dataPath: '',
        action: 'setReportDetails',
        deduplicationKey: false,
        // The details are the user's text (a client's name, say): kept out of the failure log.
        logVariables: false,
      })
      return toReportDetails(data?.setReportDetails)
    } catch (error) {
      throw toDtRequestError(error)
    }
  }
}
