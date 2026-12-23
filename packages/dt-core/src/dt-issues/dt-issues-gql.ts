import { gql } from 'graphql-tag'

export const ISSUE_LIST = gql`
  query IssueList($modelId: ID) {
    issueList(modelId: $modelId) {
      issues {
        id name description severity status closeReason statusNote closedBy closedAt owner dueDate externalUrl attributes
        issueClass { id name }
        models { id name }
        links {
          id kind targetId name parentKind parentId parentName modelIds linkedBy linkedAt
          state dispositionKind dispositionedBy dispositionedAt needsReview treatment
        }
        noteCount
        duplicateOf { id name }
        rev createdBy createdAt updatedBy updatedAt
      }
      truncated
      limit
    }
  }
`

export const ISSUE_DETAIL = gql`
  query IssueDetail($id: ID!) {
    issueDetail(id: $id) {
      issue {
        id name description severity status closeReason statusNote closedBy closedAt owner dueDate externalUrl attributes
        issueClass { id name }
        models { id name }
        links {
          id kind targetId name parentKind parentId parentName modelIds linkedBy linkedAt
          state dispositionKind dispositionedBy dispositionedAt needsReview treatment
        }
        noteCount
        duplicateOf { id name }
        rev createdBy createdAt updatedBy updatedAt
      }
      entries { id kind text by at editedAt field from to items }
      entriesTruncated
      duplicates { id name }
    }
  }
`

export const ISSUE_CLASSES = gql`
  query IssueClasses {
    issueClasses {
      id name description category template
      module { id name }
    }
  }
`

export const ISSUE_LINK_TARGETS = gql`
  query IssueLinkTargets($ids: [ID!]!) {
    issueLinkTargets(ids: $ids) {
      id kind name parentKind parentId parentName score
      models { id name }
    }
  }
`

export const ISSUE_MODEL_DELETE_COUNT = gql`
  query IssueModelDeleteCount($modelId: ID!) {
    issueModelDeleteCount(modelId: $modelId) { total unfinished }
  }
`

export const ISSUE_CREATE = gql`
  mutation IssueCreate($input: IssueRecordCreateInput!) {
    issueCreate(input: $input)
  }
`

export const ISSUE_UPDATE = gql`
  mutation IssueUpdate($id: ID!, $expectedRev: Int!, $input: IssueRecordUpdateInput!) {
    issueUpdate(id: $id, expectedRev: $expectedRev, input: $input)
  }
`

export const ISSUE_SET_STATUS = gql`
  mutation IssueSetStatus($id: ID!, $expectedRev: Int!, $status: IssueStatus!, $closeReason: IssueCloseReason, $note: String) {
    issueSetStatus(id: $id, expectedRev: $expectedRev, status: $status, closeReason: $closeReason, note: $note)
  }
`

export const ISSUE_CLOSE_AS_DUPLICATES = gql`
  mutation IssueCloseAsDuplicates($survivorId: ID!, $duplicates: [IssueRevInput!]!) {
    issueCloseAsDuplicates(survivorId: $survivorId, duplicates: $duplicates)
  }
`

export const ISSUE_DELETE = gql`
  mutation IssueDelete($id: ID!, $expectedRev: Int!) {
    issueDelete(id: $id, expectedRev: $expectedRev)
  }
`

export const ISSUE_LINK = gql`
  mutation IssueLink($id: ID!, $targetIds: [ID!]!) {
    issueLink(id: $id, targetIds: $targetIds)
  }
`

export const ISSUE_UNLINK = gql`
  mutation IssueUnlink($id: ID!, $linkId: ID!) {
    issueUnlink(id: $id, linkId: $linkId)
  }
`

export const ISSUE_ADD_NOTE = gql`
  mutation IssueAddNote($id: ID!, $text: String!) {
    issueAddNote(id: $id, text: $text)
  }
`

export const ISSUE_UPDATE_NOTE = gql`
  mutation IssueUpdateNote($id: ID!, $entryId: ID!, $text: String!) {
    issueUpdateNote(id: $id, entryId: $entryId, text: $text)
  }
`

export const ISSUE_DELETE_NOTE = gql`
  mutation IssueDeleteNote($id: ID!, $entryId: ID!) {
    issueDeleteNote(id: $id, entryId: $entryId)
  }
`
