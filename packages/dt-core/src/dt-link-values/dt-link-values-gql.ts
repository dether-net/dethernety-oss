import { gql } from 'graphql-tag'

export const GET_LINK_FIELD_CONTRIBUTIONS = gql`
  query GetLinkFieldContributions {
    linkFieldContributions {
      prefix
      contribution
    }
  }
`

export const GET_LINK_VALUES = gql`
  query GetLinkValues($modelId: ID!, $holderId: ID) {
    linkValues(modelId: $modelId, holderId: $holderId) {
      holderId
      dataItemId
      values
      recordedAt
      conflicts
      edgeCount
    }
  }
`

export const GET_LINK_ITEM_FIELD_VALUES = gql`
  query GetLinkItemFieldValues($modelId: ID!) {
    linkItemFieldValues(modelId: $modelId) {
      fields {
        key
        schema
        label
      }
      items {
        dataItemId
        classId
        values
        writable
      }
    }
  }
`

export const RECONCILE_HELD_FINDINGS = gql`
  mutation ReconcileHeldFindings($modelId: ID!) {
    reconcileHeldFindings(modelId: $modelId) {
      pairsEvaluated
      findingsWritten
      findingsDeleted
    }
  }
`

export const SET_LINK_VALUES = gql`
  mutation SetLinkValues($modelId: ID!, $links: [LinkValuesInput!]!) {
    setLinkValues(modelId: $modelId, links: $links) {
      success
      written
      refusals {
        index
        code
        keys
      }
      errorCode
      errorMessage
    }
  }
`
