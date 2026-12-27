import { gql } from 'graphql-tag'

// MITRE ATLAS techniques by filter, with their tactics so the picker can resolve a tactic per
// entry. A technique can belong to several tactics; callers take the earliest in matrix order.
export const FIND_MITRE_ATLAS_TECHNIQUES = gql`
  query FindMitreAtlasTechniques($filter: MitreAtlasTechniqueWhere!) {
    mitreAtlasTechniques(where: $filter) {
      id
      name
      description
      atlas_id
      ref_url
      tactics {
        id
        name
        atlas_id
        matrix_order
      }
    }
  }
`

export const GET_MITRE_ATLAS_MITIGATIONS = gql`
  query GetMitreAtlasMitigations {
    mitreAtlasMitigations {
      id
      name
      description
      atlas_id
      ref_url
    }
  }
`

export const GET_MITRE_ATLAS_TACTICS = gql`
  query GetMitreAtlasTactics {
    mitreAtlasTactics {
      id
      name
      description
      atlas_id
      matrix_order
    }
  }
`

// One technique or mitigation by its ATLAS id, with the entries it is related to.
export const GET_MITRE_ATLAS_TECHNIQUE = gql`
  query GetMitreAtlasTechnique($atlas_id: String) {
    mitreAtlasTechniques(where: { atlas_id: { eq: $atlas_id } }) {
      id
      name
      description
      atlas_id
      tactics {
        id
        name
        atlas_id
        matrix_order
      }
      parentTechnique {
        id
        name
        atlas_id
      }
      subTechniques {
        id
        name
        atlas_id
      }
      mitigations {
        id
        name
        atlas_id
      }
      attackTechniques {
        id
        name
        attack_id
      }
    }
  }
`

export const GET_MITRE_ATLAS_MITIGATION = gql`
  query GetMitreAtlasMitigation($atlas_id: String) {
    mitreAtlasMitigations(where: { atlas_id: { eq: $atlas_id } }) {
      id
      name
      description
      atlas_id
      techniquesMitigated {
        id
        name
        atlas_id
      }
    }
  }
`
