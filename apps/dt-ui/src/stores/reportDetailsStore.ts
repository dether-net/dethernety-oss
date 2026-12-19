/**
 * reportDetailsStore — an analysis's report details for the Report details dialog: read, suggested from the
 * element's other analyses, and saved. The dialog reaches the platform through this store only. Both this store and
 * the report kit given to modules go through `reporting/reportDetails.ts`, which hands the work to dt-core's
 * DtReportDetails.
 */
import { defineStore } from 'pinia'
import {
  getReportDetails,
  setReportDetails,
  suggestReportDetails,
  type ReportDetails,
  type ReportDetailsChanges,
} from '@/reporting/reportDetails'

export const useReportDetailsStore = defineStore('reportDetails', () => {
  /** The analysis's details, read live; null when it has none. */
  const load = (analysisId: string): Promise<ReportDetails | null> => getReportDetails(analysisId)

  /** The newest details among the other analyses of the same element(s); null when none has any. */
  const suggest = (analysisId: string): Promise<ReportDetails | null> => suggestReportDetails(analysisId)

  /** Saves the changed keys only; rejects with dt-core's DtRequestError, whose `code` the dialog reads. */
  const save = (analysisId: string, changes: ReportDetailsChanges): Promise<ReportDetails | null> =>
    setReportDetails(analysisId, changes)

  return { load, suggest, save }
})
