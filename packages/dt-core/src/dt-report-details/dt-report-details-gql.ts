import { gql } from 'graphql-tag'

const FIELDS = `
      client
      author
      project
      customFields {
        label
        value
      }
      updated`

export const REPORT_DETAILS = gql`
  query ReportDetails($analysisId: ID!) {
    reportDetails(analysisId: $analysisId) {${FIELDS}
    }
  }
`

export const SUGGEST_REPORT_DETAILS = gql`
  query SuggestReportDetails($analysisId: ID!) {
    suggestReportDetails(analysisId: $analysisId) {${FIELDS}
    }
  }
`

export const SET_REPORT_DETAILS = gql`
  mutation SetReportDetails($analysisId: ID!, $details: ReportDetailsInput!) {
    setReportDetails(analysisId: $analysisId, details: $details) {${FIELDS}
    }
  }
`
