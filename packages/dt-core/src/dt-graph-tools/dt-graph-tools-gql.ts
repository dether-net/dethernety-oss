import { gql } from 'graphql-tag'

// One field per operation, so one field's failure cannot fail another (contract 1, "The fields").

export const GRAPH_REACH = gql`
  query GraphReach($modelId: ID!, $args: String!) {
    graphReach(modelId: $modelId, args: $args)
  }
`

export const GRAPH_ROUTES = gql`
  query GraphRoutes($modelId: ID!, $args: String!) {
    graphRoutes(modelId: $modelId, args: $args)
  }
`

export const GRAPH_CHOKE_POINTS = gql`
  query GraphChokePoints($modelId: ID!, $args: String!) {
    graphChokePoints(modelId: $modelId, args: $args)
  }
`

export const GRAPH_TOOLS_INFO = gql`
  query GraphToolsInfo {
    graphToolsInfo
  }
`
