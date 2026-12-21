import { gql } from 'graphql-tag'
import * as Apollo from '@apollo/client'

export const ADD_DATA_ITEM = gql`
  mutation AddData($input: [DataCreateInput!]!) {
    createData(input: $input) {
      data {
        id
        name
        description
        dataClass {
          id
          name
        }
        sensitivity
        regulatoryFlags
        origin
        isCredential
        controls {
          id
          name
        }
        # elements {
        #   id
        # }
      }
    }
  }
  `


export const UPDATE_DATA_ITEM = gql`
  mutation UpdateData($dataId: ID!, $input: DataUpdateInput!) {
    updateData(
      where: {
        id: { eq: $dataId }
      }
      update: $input
    ) {
      data {
        id
        name
        description
        dataClass {
          id
          name
        }
        sensitivity
        regulatoryFlags
        origin
        isCredential
        controls {
          id
          name
        }
        # elements {
        #   id
        # }
      }
    }
  }
`

// A variable left out of the request is an argument left out, which the server reads as unchanged.
export const SET_DATA_PROTECTION_FACTS = gql`
  mutation SetDataProtectionFacts($dataItemId: ID!, $secrecyPeriod: SecrecyPeriod, $secretUntil: Int) {
    setDataProtectionFacts(dataItemId: $dataItemId, secrecyPeriod: $secrecyPeriod, secretUntil: $secretUntil) {
      success
      errorCode
      errorMessage
    }
  }
`

export const DELETE_DATA_ITEM = gql`
  mutation DeleteData($dataId: ID!) {
    deleteExposures(where: { element: { some: { id: { eq: $dataId }}}}) {
      nodesDeleted
      relationshipsDeleted
    }
    deleteAnalyses(where: { element: { some: { id: { eq: $dataId }}}}) {
      nodesDeleted
      relationshipsDeleted
    }
    deleteData(
      where: { id: { eq: $dataId } }
      # , delete: { exposures: {} }
    ) {
      nodesDeleted
      relationshipsDeleted
    }
  }
`