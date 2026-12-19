import { gql } from 'graphql-tag'

export const RISK_REGISTER = gql`
  query RiskRegister($modelId: ID!) {
    riskRegister(modelId: $modelId)
  }
`

export const RISK_REGISTER_ALL = gql`
  query RiskRegisterAll($modelIds: [ID!]) {
    riskRegisterAll(modelIds: $modelIds)
  }
`

export const RISK_REGISTER_CREATE = gql`
  mutation RiskRegisterCreate($modelId: ID!, $input: JSON!) {
    riskRegisterCreate(modelId: $modelId, input: $input)
  }
`

export const RISK_REGISTER_UPDATE = gql`
  mutation RiskRegisterUpdate($riskId: ID!, $expectedRev: Int!, $input: JSON!) {
    riskRegisterUpdate(riskId: $riskId, expectedRev: $expectedRev, input: $input)
  }
`

export const RISK_REGISTER_LINK = gql`
  mutation RiskRegisterLink($riskId: ID!, $evidence: JSON!) {
    riskRegisterLink(riskId: $riskId, evidence: $evidence)
  }
`

export const RISK_REGISTER_UNLINK = gql`
  mutation RiskRegisterUnlink($riskId: ID!, $evidenceKey: String!) {
    riskRegisterUnlink(riskId: $riskId, evidenceKey: $evidenceKey)
  }
`

export const RISK_REGISTER_RELINK = gql`
  mutation RiskRegisterRelink($riskId: ID!, $evidence: JSON!) {
    riskRegisterRelink(riskId: $riskId, evidence: $evidence)
  }
`

export const RISK_REGISTER_SET_STATUS = gql`
  mutation RiskRegisterSetStatus($riskId: ID!, $status: String!, $expectedRev: Int!) {
    riskRegisterSetStatus(riskId: $riskId, status: $status, expectedRev: $expectedRev)
  }
`

export const RISK_REGISTER_DELETE = gql`
  mutation RiskRegisterDelete($riskId: ID!, $expectedRev: Int!) {
    riskRegisterDelete(riskId: $riskId, expectedRev: $expectedRev)
  }
`
