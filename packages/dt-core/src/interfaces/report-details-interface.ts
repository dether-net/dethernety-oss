/**
 * An analysis's report details as the `reportDetails`, `suggestReportDetails` and `setReportDetails` fields answer and
 * accept them, in the shape a report reads them. Types only.
 */

/** A field the user added to an analysis's report details. */
export interface ReportDetailField {
  label: string
  value: string
}

/** An analysis's report details as a report reads them: a key is present only when it holds a value. */
export interface ReportDetails {
  client?: string
  author?: string
  project?: string
  /** In the order the user gave them. */
  customFields?: ReportDetailField[]
  updated?: string
}

/** What a save changes: a key given is written, null clears it, and a key left out stays as it is. */
export interface ReportDetailsChanges {
  client?: string | null
  author?: string | null
  project?: string | null
  /** Replaces the whole list; null removes it. */
  customFields?: ReportDetailField[] | null
}
