import { gql } from 'graphql-tag'

export const HIDDEN_EDGE_CANDIDATES = gql`
  query HiddenEdgeCandidates($modelId: ID!, $options: String) {
    hiddenEdgeCandidates(modelId: $modelId, options: $options)
  }
`
