/**
 * The client calls of the protection facts without a server: dtUtils is stubbed. What they send (a left-out argument
 * left out, a null kept as a clear) and what they answer are what these cases pin.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import * as Apollo from '@apollo/client'

import { DtLinkValues } from '../dt-link-values.js'
import { RECONCILE_HELD_FINDINGS } from '../dt-link-values-gql.js'
import { DtDataItem } from '../../dt-dataitem/dt-dataitem.js'
import { SET_DATA_PROTECTION_FACTS } from '../../dt-dataitem/dt-dataitem-gql.js'
import { DtExposure } from '../../dt-exposure/dt-exposure.js'
import { GET_EXPOSURES, GET_HELD_EXPOSURES_ABOUT } from '../../dt-exposure/dt-exposure-gql.js'

const ok = { success: true, errorCode: null, errorMessage: null }

/** The client's dtUtils, stubbed to answer every mutation with `answer`. */
function stubbed<T extends object>(client: T, answer: unknown | Error) {
  const performMutation = vi.fn(async () => {
    if (answer instanceof Error) throw answer
    return answer
  })
  const performQuery = vi.fn(async () => answer)
  ;(client as any).dtUtils.performMutation = performMutation
  ;(client as any).dtUtils.performQuery = performQuery
  return { performMutation, performQuery }
}

afterEach(() => vi.restoreAllMocks())

describe('DtLinkValues.reconcileHeldFindings', () => {
  it('asks the server to reconcile the model, and answers its counts', async () => {
    const dt = new DtLinkValues({} as Apollo.ApolloClient)
    const counts = { pairsEvaluated: 3, findingsWritten: 1, findingsDeleted: 2 }
    const { performMutation } = stubbed(dt, counts)
    expect(await dt.reconcileHeldFindings('m1')).toEqual(counts)
    expect(performMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        mutation: RECONCILE_HELD_FINDINGS,
        variables: { modelId: 'm1' },
        dataPath: 'reconcileHeldFindings',
        action: 'reconcileHeldFindings',
      }),
    )
  })

  it('throws a failure for its caller to decide what it means', async () => {
    const dt = new DtLinkValues({} as Apollo.ApolloClient)
    stubbed(dt, new Error('network down'))
    await expect(dt.reconcileHeldFindings('m1')).rejects.toThrow('network down')
  })
})

describe('DtDataItem.setDataProtectionFacts', () => {
  it.each([
    ['a period alone', { dataItemId: 'd1', secrecyPeriod: 'up_to_5y' as const }, { dataItemId: 'd1', secrecyPeriod: 'up_to_5y' }],
    ['a year alone', { dataItemId: 'd1', secretUntil: 2040 }, { dataItemId: 'd1', secretUntil: 2040 }],
    ['two clears', { dataItemId: 'd1', secrecyPeriod: null, secretUntil: null }, { dataItemId: 'd1', secrecyPeriod: null, secretUntil: null }],
    ['nothing but the id', { dataItemId: 'd1' }, { dataItemId: 'd1' }],
  ])('sends %s, leaving out what was left out', async (_name, input, variables) => {
    const dt = new DtDataItem({} as Apollo.ApolloClient)
    const { performMutation } = stubbed(dt, ok)
    expect(await dt.setDataProtectionFacts(input)).toEqual(ok)
    const call = (performMutation.mock.calls[0] as any[])[0]
    expect(call).toMatchObject({
      mutation: SET_DATA_PROTECTION_FACTS,
      dataPath: 'setDataProtectionFacts',
      deduplicationKey: false,
      logVariables: false,
    })
    expect(call.variables).toEqual(variables)
  })

  it('answers a refusal as the server gave it', async () => {
    const dt = new DtDataItem({} as Apollo.ApolloClient)
    const refused = { success: false, errorCode: 'NOT_FOUND', errorMessage: 'gone' }
    stubbed(dt, refused)
    expect(await dt.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: 2040 })).toEqual(refused)
  })
})

describe('DtExposure: the findings about data', () => {
  it('asks for the held findings about one data item, each row with its holder', async () => {
    const dt = new DtExposure({} as Apollo.ApolloClient)
    const rows = [
      { id: 'e1', name: 'A', heldData: true, aboutData: [{ id: 'd1', name: 'Card' }], component: [{ id: 'c1', name: 'DB' }], securityBoundary: [] },
      { id: 'e2', name: 'B', heldData: true, aboutData: [{ id: 'd1', name: 'Card' }], component: [], securityBoundary: [{ id: 'b1', name: 'DMZ' }] },
    ]
    const { performQuery } = stubbed(dt, { exposures: rows })
    const answer = await dt.getHeldExposuresAbout({ dataItemId: 'd1' })
    expect(performQuery).toHaveBeenCalledWith(expect.objectContaining({ query: GET_HELD_EXPOSURES_ABOUT, variables: { dataItemId: 'd1' } }))
    expect(answer.map((row) => [row.id, row.holder])).toEqual([
      ['e1', { id: 'c1', name: 'DB' }],
      ['e2', { id: 'b1', name: 'DMZ' }],
    ])
    expect(answer[0]).not.toHaveProperty('component')
    expect(answer[0]).not.toHaveProperty('securityBoundary')
  })

  it('selects the held-data fields in the element findings and in the findings about data, and no list of item ids', () => {
    const fields = (doc: any) => JSON.stringify(doc)
    for (const field of ['heldData', 'aboutData', 'questionKey']) expect(fields(GET_EXPOSURES)).toContain(`"value":"${field}"`)
    for (const field of ['heldData', 'aboutData', 'questionKey', 'ofClassId', 'dispositionKind', 'exploitedBy']) {
      expect(fields(GET_HELD_EXPOSURES_ABOUT)).toContain(`"value":"${field}"`)
    }
    for (const doc of [GET_EXPOSURES, GET_HELD_EXPOSURES_ABOUT]) expect(fields(doc)).not.toContain('aboutDataIds')
  })

  it('finds the held findings about an item through their relation to it', () => {
    const source = GET_HELD_EXPOSURES_ABOUT.loc!.source.body.replace(/\s+/g, ' ')
    expect(source).toContain('exposures(where: { heldData: { eq: true }, aboutData: { some: { id: { eq: $dataItemId } } } })')
  })
})
