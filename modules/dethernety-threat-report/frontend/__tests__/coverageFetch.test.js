import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchGradedCoverage, fetchTechniqueNotes } from '../composables/useThreatReportData.js'

/** The host's dtUtils, whose query answers or throws as told. */
const utils = (answer) => ({
  withCancellableLatest: (key, fn) => fn(),
  performQuery: async () => {
    if (answer instanceof Error) throw answer
    return answer
  },
})
const error = (over) => Object.assign(new Error('Internal server error'), over)
const CODE = 'GRAPHQL_VALIDATION_FAILED'

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

describe('fetchGradedCoverage', () => {
  it('gives the facts', async () => {
    expect(await fetchGradedCoverage(utils({ gradedCoverage: '{"exposures":[]}' }), 'm')).toEqual({ state: 'ready', facts: { exposures: [] } })
  })

  it.each([
    ['the platform error', { code: CODE }],
    ['a GraphQL error', { errors: [{ extensions: { code: CODE } }] }],
    ['a refused request', { bodyText: `{"errors":[{"extensions":{"code":"${CODE}"}}]}` }],
  ])('tells a missing module from a failure, by %s', async (_, over) => {
    expect(await fetchGradedCoverage(utils(error(over)), 'm')).toEqual({ state: 'absent', facts: null })
  })

  it('says that a read failed', async () => {
    const failed = { state: 'failed', facts: null }
    expect(await fetchGradedCoverage(utils(error({ errors: [{ extensions: { code: 'INTERNAL_SERVER_ERROR' } }] })), 'm')).toEqual(failed)
    expect(await fetchGradedCoverage(utils({ gradedCoverage: 'not json' }), 'm')).toEqual(failed)
    expect(await fetchGradedCoverage(utils({ gradedCoverage: null }), 'm')).toEqual(failed)
    expect(await fetchGradedCoverage(null, 'm')).toEqual(failed)
  })

  it('leaves a replaced read to the newer one', async () => {
    expect(await fetchGradedCoverage(utils(error({ name: 'CancelledError' })), 'm')).toBeNull()
  })
})

describe('fetchTechniqueNotes', () => {
  it('gives the parent and the mitigations by technique', async () => {
    const answer = { mitreAttackTechniques: [{ attack_id: 'T1078.004', parentTechnique: [{ name: 'Valid Accounts' }], mitigations: [{ attack_id: 'M1032', name: 'MFA' }, { attack_id: 'M1047', name: 'Audit' }] }] }
    expect((await fetchTechniqueNotes(utils(answer), ['T1078.004'])).get('T1078.004')).toEqual({ parentName: 'Valid Accounts', mitigations: [{ id: 'M1047', name: 'Audit' }, { id: 'M1032', name: 'MFA' }] })
  })

  it('is null when it could not be read', async () => {
    expect(await fetchTechniqueNotes(utils(error({})), ['T1078'])).toBeNull()
  })
})
