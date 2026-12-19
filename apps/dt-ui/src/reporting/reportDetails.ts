/**
 * An analysis's report details, for the report kit given to modules (`reportDetails.get`) and for the Report details
 * dialog through reportDetailsStore. The documents and the shape a report reads live in dt-core's DtReportDetails; a
 * failure rejects with its DtRequestError, whose `code` is the server's.
 */
import { DtReportDetails, type ReportDetails, type ReportDetailsChanges } from '@dethernety/dt-core'
import { getApolloClient } from '@/plugins/apolloClient'

export type { ReportDetailField, ReportDetails, ReportDetailsChanges } from '@dethernety/dt-core'

let client: DtReportDetails | null = null

/** The client, made once the Apollo client is ready: the kit can be called before it is. */
async function reportDetails(): Promise<DtReportDetails> {
  if (!client) client = new DtReportDetails(await getApolloClient())
  return client
}

/** The analysis's report details, read live; null when it has none (bound to no element). */
export async function getReportDetails(analysisId: string): Promise<ReportDetails | null> {
  return (await reportDetails()).get(analysisId)
}

/** The newest report details among the other analyses of the same element(s); null when none has any. */
export async function suggestReportDetails(analysisId: string): Promise<ReportDetails | null> {
  return (await reportDetails()).suggest(analysisId)
}

/**
 * Saves the changed keys only, so a save leaves what another editor set in other keys; returns the details as stored.
 */
export async function setReportDetails(
  analysisId: string,
  changes: ReportDetailsChanges,
): Promise<ReportDetails | null> {
  return (await reportDetails()).set(analysisId, changes)
}
