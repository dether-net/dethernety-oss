/**
 * The model-wide exposure read: the fold over every element kind, the lifecycle table, the bounds, the abort of a
 * timed-out request, and the shape checks that refuse a malformed answer whole.
 */
import { describe, it, expect, vi } from 'vitest'
import * as Apollo from '@apollo/client'

import { DtExposure } from '../dt-exposure.js'
import { exposureLifecycle, ModelExposureReadError, MODEL_EXPOSURE_LIMITS } from '../model-exposures.js'

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Exposure ${id}`,
  description: 'what it is',
  type: 'weakness',
  category: 'network',
  score: 7.5,
  attackVector: 'NETWORK',
  createdBy: 'SYSTEM',
  authoredBy: null,
  dispositionKind: null,
  dispositionReason: null,
  dispositionedBy: null,
  dispositionedAt: null,
  dispositionStale: null,
  unresolvedReferences: null,
  exploitedBy: [{ attack_id: 'T1190' }],
  exploitedByAtlas: [],
  ...over,
})

const model = () => ({
  id: 'm1',
  name: 'Shop',
  dataItems: [{ id: 'd1', name: 'Orders', dataClass: [{ id: 'cls-d', name: 'Data' }], exposures: [row('e-d')] }],
  defaultBoundary: [
    {
      id: 'b0',
      name: 'Root',
      securityBoundaryClass: [],
      exposures: [],
      allDescendantBoundaries: [
        { id: 'b1', name: 'Edge', securityBoundaryClass: [{ id: 'cls-b', name: 'Zone' }], exposures: [row('e-b', { dispositionKind: 'FALSE_POSITIVE', dispositionReason: 'no', dispositionedBy: 'u1', dispositionStale: true })] },
      ],
      allDescendantComponents: [
        { id: 'c1', name: 'Web', componentClass: [{ id: 'cls-c', name: 'Web Server' }], exposures: [row('e-c', { dispositionKind: 'AFFIRMED', dispositionedBy: 'u1' }), row('e-d')] },
        { id: 'c2', name: 'Worker', componentClass: [], exposures: [] },
      ],
      allDescendantDataFlows: [
        { id: 'f1', name: 'HTTPS', dataFlowClass: [{ id: 'cls-f', name: 'HTTPS' }], exposures: [row('e-f', { createdBy: 'USER', authoredBy: 'u2', exploitedBy: [], exploitedByAtlas: [{ atlas_id: 'AML.T0051' }] })] },
      ],
    },
  ],
})

// The answer takes the query's options, so `mock.calls[n][0]` types as them, not as an index into an empty tuple.
const harness = (answer: (options: unknown) => Promise<unknown>) => {
  const query = vi.fn(answer)
  const dt = new DtExposure({ query } as unknown as Apollo.ApolloClient)
  return { dt, query }
}

const answering = (data: unknown) => harness(async () => ({ data }))

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(ModelExposureReadError)
    return (e as ModelExposureReadError).code
  }
  throw new Error('the read did not reject')
}

describe('DtExposure.listModelExposures — the fold', () => {
  it('lists every exposure once, with its element of each of the four kinds', async () => {
    const { dt, query } = answering({ models: [model()] })

    const list = await dt.listModelExposures('m1')

    expect(query.mock.calls[0]![0]).toMatchObject({ variables: { modelId: 'm1' }, fetchPolicy: 'no-cache' })
    expect(list.modelId).toBe('m1')
    expect(list.modelName).toBe('Shop')
    expect(list.rows.map((r) => [r.id, r.element.id, r.element.kind])).toEqual([
      ['e-d', 'd1', 'dataItem'],
      ['e-b', 'b1', 'securityBoundary'],
      ['e-c', 'c1', 'component'],
      ['e-f', 'f1', 'dataFlow'],
    ])
    expect(list.rows[0]!.element.class).toEqual({ id: 'cls-d', name: 'Data' })
    expect(list.rows[3]!.atlasIds).toEqual(['AML.T0051'])
    expect(list.rows[0]!.attackIds).toEqual(['T1190'])
    expect(list.rows[1]).toMatchObject({ lifecycle: 'disposed', stale: true, dispositionKind: 'FALSE_POSITIVE' })
    expect(list.rows[3]).toMatchObject({ lifecycle: 'confirmed', createdBy: 'USER', authoredBy: 'u2' })
    expect(list.totals).toEqual({ pending: 1, confirmed: 2, disposed: 1, stale: 1, user: 1, system: 3 })
    expect(list.elements.map((e) => e.id)).toEqual(['d1', 'b0', 'b1', 'c1', 'c2', 'f1'])
    expect(list.elementsWithoutExposures).toEqual([
      { id: 'b0', name: 'Root', kind: 'securityBoundary' },
      { id: 'c2', name: 'Worker', kind: 'component' },
    ])
  })

  it('refuses a model the platform does not have', async () => {
    const { dt } = answering({ models: [] })
    expect(await codeOf(dt.listModelExposures('m1'))).toBe('model_not_found')
  })
})

describe('exposureLifecycle', () => {
  it.each([
    ['AFFIRMED', 'u1', 'SYSTEM', 'confirmed'],
    // Only a person can confirm: AFFIRMED with no one who authored it stays pending.
    ['AFFIRMED', null, 'SYSTEM', 'pending'],
    ['AFFIRMED', null, 'USER', 'pending'],
    ['FALSE_POSITIVE', 'u1', 'SYSTEM', 'disposed'],
    ['SUPERSEDED', 'u1', 'SYSTEM', 'disposed'],
    ['RISK_ACCEPTED', null, 'USER', 'disposed'],
    [null, null, 'USER', 'confirmed'],
    [null, null, 'SYSTEM', 'pending'],
    [null, null, null, 'pending'],
  ])('%s by %s, created by %s: %s', (dispositionKind, dispositionedBy, createdBy, lifecycle) => {
    expect(exposureLifecycle({ dispositionKind, dispositionedBy, createdBy } as never)).toBe(lifecycle)
  })
})

describe('DtExposure.listModelExposures — the bounds', () => {
  it('defaults to 60 s and 4 MiB', () => {
    expect(MODEL_EXPOSURE_LIMITS).toEqual({ timeoutMs: 60_000, resultChars: 4 * 1024 * 1024 })
  })

  it('accepts a result at the size limit and refuses one a character over', async () => {
    const size = JSON.stringify(await answering({ models: [model()] }).dt.listModelExposures('m1')).length

    await expect(answering({ models: [model()] }).dt.listModelExposures('m1', { timeoutMs: 1000, resultChars: size })).resolves.toBeTruthy()
    expect(await codeOf(answering({ models: [model()] }).dt.listModelExposures('m1', { timeoutMs: 1000, resultChars: size - 1 }))).toBe('model_too_large')
  })

  it('accepts an answer inside the deadline', async () => {
    const { dt } = harness(() => new Promise((resolve) => setTimeout(() => resolve({ data: { models: [model()] } }), 5)))
    await expect(dt.listModelExposures('m1', { timeoutMs: 1000, resultChars: MODEL_EXPOSURE_LIMITS.resultChars })).resolves.toBeTruthy()
  })

  it('at the deadline rejects read_timed_out and aborts the request it sent', async () => {
    const { dt, query } = harness(() => new Promise(() => {}))

    expect(await codeOf(dt.listModelExposures('m1', { timeoutMs: 20, resultChars: MODEL_EXPOSURE_LIMITS.resultChars }))).toBe('read_timed_out')

    const signal = (query.mock.calls[0]![0] as { context: { fetchOptions: { signal: AbortSignal } } }).context.fetchOptions.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(true)
  })

  it('leaves the signal of an answered request alone', async () => {
    const { dt, query } = answering({ models: [model()] })
    await dt.listModelExposures('m1')
    expect((query.mock.calls[0]![0] as { context: { fetchOptions: { signal: AbortSignal } } }).context.fetchOptions.signal.aborted).toBe(false)
  })
})

describe('DtExposure.listModelExposures — a malformed answer is refused whole', () => {
  type M = ReturnType<typeof model>
  const component = (m: M) => m.defaultBoundary[0]!.allDescendantComponents[0]! as Record<string, unknown>
  const exposure = (m: M) => (component(m).exposures as Array<Record<string, unknown>>)[0]!

  it.each<[string, (m: M) => unknown]>([
    ['models is no list', () => ({ models: { id: 'm1' } })],
    ['the model id is malformed', (m) => ({ models: [{ ...m, id: 'm 1' }] })],
    ['the model name is no string', (m) => ({ models: [{ ...m, name: 7 }] })],
    ['the anchor is no list', (m) => ({ models: [{ ...m, defaultBoundary: m.defaultBoundary[0] }] })],
    ['a descendant list is no list', (m) => { (m.defaultBoundary[0] as Record<string, unknown>).allDescendantComponents = 'c1'; return { models: [m] } }],
    ['an element id is too long', (m) => { component(m).id = 'c'.repeat(129); return { models: [m] } }],
    ['an element name is no string', (m) => { component(m).name = null; return { models: [m] } }],
    ['a class entry id is malformed', (m) => { component(m).componentClass = [{ id: 'cls/c', name: 'Web' }]; return { models: [m] } }],
    ['an element exposure list is no list', (m) => { component(m).exposures = {}; return { models: [m] } }],
    ['an exposure id is malformed', (m) => { exposure(m).id = 'e.c'; return { models: [m] } }],
    ['an exposure name is no string', (m) => { exposure(m).name = ['x']; return { models: [m] } }],
    ['a description is no string', (m) => { exposure(m).description = 3; return { models: [m] } }],
    ['the score is no number', (m) => { exposure(m).score = '7.5'; return { models: [m] } }],
    ['the score is not finite', (m) => { exposure(m).score = Number.NaN; return { models: [m] } }],
    ['the attack vector is outside its enum', (m) => { exposure(m).attackVector = 'REMOTE'; return { models: [m] } }],
    ['the disposition kind is outside its enum', (m) => { exposure(m).dispositionKind = 'MAYBE'; return { models: [m] } }],
    ['the stale flag is no boolean', (m) => { exposure(m).dispositionStale = 'yes'; return { models: [m] } }],
    ['dispositionedAt is no string', (m) => { exposure(m).dispositionedAt = 1700000000; return { models: [m] } }],
    ['unresolvedReferences holds a number', (m) => { exposure(m).unresolvedReferences = ['T1', 2]; return { models: [m] } }],
    ['exploitedBy is no list', (m) => { exposure(m).exploitedBy = { attack_id: 'T1190' }; return { models: [m] } }],
    ['an ATT&CK id is no string', (m) => { exposure(m).exploitedBy = [{ attack_id: 1190 }]; return { models: [m] } }],
    ['an ATLAS entry is no object', (m) => { exposure(m).exploitedByAtlas = ['AML.T0051']; return { models: [m] } }],
  ])('%s', async (_what, mutate) => {
    const { dt } = answering(mutate(model()))
    expect(await codeOf(dt.listModelExposures('m1'))).toBe('bad_answer')
  })
})
