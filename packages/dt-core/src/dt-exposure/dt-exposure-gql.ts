import { gql } from 'graphql-tag'
import * as Apollo from '@apollo/client'

/**
 * The fields of an exposure that every exposure list reads. The data items it is about carry their controls, as every
 * data item selection does, so a client that caches data items keeps them.
 */
const EXPOSURE_FIELDS = `
      id
      name
      description
      type
      category
      score
      attackVector
      createdBy
      authoredBy
      dispositionKind
      dispositionReason
      dispositionedBy
      dispositionedAt
      dispositionStale
      unresolvedReferences
      questionKey
      heldData
      aboutData {
        id
        name
        controls {
          id
        }
      }
      exploitedBy {
        id
        name
        description
        attack_id
      }
      exploitedByAtlas {
        id
        name
        description
        atlas_id
      }
`

export const GET_EXPOSURES = gql`
  query GetExposures($elementId: String!) {
    getExposuresForElement(elementId: $elementId) {
      ${EXPOSURE_FIELDS}
    }
  }
`

/**
 * The held-data findings about one data item, at every holder: the fields of GET_EXPOSURES, the class the finding comes
 * from, and the holder it is attached to (a component or a boundary).
 */
export const GET_HELD_EXPOSURES_ABOUT = gql`
  query GetHeldExposuresAbout($dataItemId: ID!) {
    exposures(where: { heldData: { eq: true }, aboutData: { some: { id: { eq: $dataItemId } } } }) {
      ${EXPOSURE_FIELDS}
      ofClassId
      component {
        id
        name
      }
      securityBoundary {
        id
        name
      }
    }
  }
`

/** One exposure: the fields of GET_EXPOSURES, so the two cannot drift apart, and its detail fields. */
export const GET_EXPOSURE = gql`
  query GetExposure($exposureId: ID!) {
    exposures(where: { id: { eq: $exposureId } }) {
      ${EXPOSURE_FIELDS}
      references
      mitigationSuggestions
      detectionMethods
      tags
      techniques
    }
  }
`

export const ADD_EXPOSURE = gql`
  mutation AddExposure($input: [ExposureCreateInput!]!) {
    createExposures( input: $input) {
      exposures {
        id
        name
        description
        type
        category
        score
        attackVector
        dispositionKind
        dispositionReason
        dispositionedBy
        dispositionedAt
        dispositionStale
        unresolvedReferences
        exploitedBy {
          id
          name
          description
          attack_id
        }
        exploitedByAtlas {
          id
          name
          description
          atlas_id
        }
      }
    }
  }
`

export const UPDATE_EXPOSURE = gql`
  mutation UpdateExposure($exposureId: ID!, $input: ExposureUpdateInput!) {
    updateExposures(where: { id: { eq: $exposureId } }, update: $input) {
      exposures {
        id
        name
        description
        type
        category
        score
        attackVector
        mitigationSuggestions
        detectionMethods
        tags
        createdBy
        authoredBy
        dispositionKind
        dispositionReason
        dispositionedBy
        dispositionedAt
        dispositionStale
        unresolvedReferences
        exploitedBy {
          id
          name
          description
          attack_id
        }
        exploitedByAtlas {
          id
          name
          description
          atlas_id
        }
      }
    }
  }
`

// The content fields createExposure does not write; a supersede copies them onto the copy afterwards.
export const SET_EXPOSURE_CONTENT = gql`
  mutation SetExposureContent(
    $exposureId: ID!
    $references: String
    $mitigationSuggestions: [String!]
    $detectionMethods: [String!]
    $tags: [String!]
    $techniques: [String!]
  ) {
    updateExposures(
      where: { id: { eq: $exposureId } }
      update: {
        references: { set: $references }
        mitigationSuggestions: { set: $mitigationSuggestions }
        detectionMethods: { set: $detectionMethods }
        tags: { set: $tags }
        techniques: { set: $techniques }
      }
    ) {
      exposures {
        id
      }
    }
  }
`

export const DELETE_EXPOSURE = gql`
  mutation DeleteExposure($exposureId: ID!) {
    deleteExposures(where: { id: { eq: $exposureId } }) {
      nodesDeleted
      relationshipsDeleted
    }
  }
`

// Structured disposition mutations.
// disposeExposure and clearDisposition both return DispositionMutationResult — on domain
// errors (validation, not-found) the server returns success=false + errorCode/errorMessage
// rather than throwing. Transport / network errors still propagate via performMutation.
export const DISPOSE_EXPOSURE = gql`
  mutation DisposeExposure($exposureId: ID!, $kind: DispositionKind!, $reason: String!) {
    disposeExposure(exposureId: $exposureId, kind: $kind, reason: $reason) {
      success
      exposureId
      dispositionKind
      dispositionReason
      dispositionedBy
      dispositionedAt
      dispositionStale
      errorCode
      errorMessage
    }
  }
`

export const CLEAR_DISPOSITION = gql`
  mutation ClearDisposition($exposureId: ID!) {
    clearDisposition(exposureId: $exposureId) {
      success
      exposureId
      dispositionKind
      dispositionReason
      dispositionedBy
      dispositionedAt
      dispositionStale
      errorCode
      errorMessage
    }
  }
`

// USER-copy-delete companion. After deleteExposures succeeds on a USER-authored
// exposure, fire-and-forget this updateExposures to flip dispositionStale on any
// SYSTEM exposure that was previously superseded by the deleted USER copy. The
// match rides on the single-quote-wrapped name in dispositionReason emitted by
// executeSupersedeFlow.
// @neo4j/graphql v7 filter syntax: `{ contains: <value> }`.
export const FLIP_SUPERSEDED_STALE = gql`
  mutation FlipSupersededStaleByName($where: ExposureWhere!, $update: ExposureUpdateInput!) {
    updateExposures(where: $where, update: $update) {
      exposures {
        id
      }
    }
  }
`

// The ATT&CK and ATLAS techniques that exploit one exposure, with each edge's justification: what a supersede copies.
export const GET_EXPOSURE_TECHNIQUE_LINKS = gql`
  query GetExposureTechniqueLinks($exposureId: ID!) {
    exposures(where: { id: { eq: $exposureId } }) {
      exploitedByConnection { edges { node { id } properties { justification } } }
      exploitedByAtlasConnection { edges { node { id } properties { justification } } }
    }
  }
`

const MODEL_EXPOSURE_FIELDS = `
  id
  name
  description
  type
  category
  score
  attackVector
  createdBy
  authoredBy
  dispositionKind
  dispositionReason
  dispositionedBy
  dispositionedAt
  dispositionStale
  unresolvedReferences
  exploitedBy { attack_id }
  exploitedByAtlas { atlas_id }
`

// The boundary tree is walked from the model's anchor boundary, which allDescendantBoundaries leaves out, so the
// anchor is selected itself.
export const LIST_MODEL_EXPOSURES = gql`
  query ListModelExposures($modelId: ID!) {
    models(where: { id: { eq: $modelId } }) {
      id
      name
      dataItems {
        id
        name
        dataClass { id name }
        controls { id }
        exposures { ${MODEL_EXPOSURE_FIELDS} }
      }
      defaultBoundary {
        id
        name
        securityBoundaryClass { id name }
        exposures { ${MODEL_EXPOSURE_FIELDS} }
        allDescendantBoundaries {
          id
          name
          securityBoundaryClass { id name }
          exposures { ${MODEL_EXPOSURE_FIELDS} }
        }
        allDescendantComponents {
          id
          name
          componentClass { id name }
          exposures { ${MODEL_EXPOSURE_FIELDS} }
        }
        allDescendantDataFlows {
          id
          name
          dataFlowClass { id name }
          exposures { ${MODEL_EXPOSURE_FIELDS} }
        }
      }
    }
  }
`
