/**
 * The link-values client without a server: dtUtils is stubbed, and each request's answer is scripted. The chunking,
 * the resends after refusals and the stops are what these cases pin.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import * as Apollo from '@apollo/client'

import {
  DtLinkValues,
  LINK_VALUES_MAX_BYTES,
  LINK_VALUES_MAX_LINKS,
  type LinkValuesEntry,
} from '../dt-link-values.js'

const NOTE = 'dtx_example_note'
const MODEL = 'm1'
const encoder = new TextEncoder()
const bytes = (text: string) => encoder.encode(text).length
const EURO = String.fromCodePoint(0x20ac) // three bytes in UTF-8

/** The bytes a request may give its links: the cap less the request with no links. */
const BUDGET = LINK_VALUES_MAX_BYTES - bytes(JSON.stringify({ modelId: MODEL, links: [] }))

const entry = (i: number, values: Record<string, unknown> = { [NOTE]: `n${i}` }): LinkValuesEntry =>
  ({ holderId: `h${i}`, dataItemId: `d${i}`, values }) as LinkValuesEntry

/** A link whose JSON, with its separating comma, is exactly `size` bytes, its text written in multi-byte characters. */
function entryOfSize(i: number, size: number): LinkValuesEntry {
  const base = bytes(JSON.stringify(entry(i, { [NOTE]: '' }))) + 1
  const rest = size - base
  return entry(i, { [NOTE]: EURO.repeat(Math.floor(rest / 3)) + 'a'.repeat(rest % 3) })
}

type Answer = { success: boolean; written: number; refusals: { index: number; code: string; keys: string[] }[]; errorCode: string | null; errorMessage: string | null }
const ok = (written: number): Answer => ({ success: true, written, refusals: [], errorCode: null, errorMessage: null })
const refusing = (...refusals: [number, string][]): Answer => ({
  success: false,
  written: 0,
  refusals: refusals.map(([index, code]) => ({ index, code, keys: [] })),
  errorCode: null,
  errorMessage: null,
})

/** A client whose requests are answered in turn by `script`; each request's links are recorded. */
function harness(script: (links: LinkValuesEntry[], call: number) => Answer | Promise<Answer>) {
  const dt = new DtLinkValues({} as Apollo.ApolloClient)
  const sent: { links: LinkValuesEntry[]; input: any }[] = []
  const performMutation = vi.fn(async (input: any) => {
    sent.push({ links: input.variables.links, input })
    return script(input.variables.links, sent.length)
  })
  ;(dt as any).dtUtils.performMutation = performMutation
  return { dt, sent, performMutation }
}

const all = (links: LinkValuesEntry[]) => ok(links.length)

afterEach(() => vi.restoreAllMocks())

describe('DtLinkValues.setLinkValues: chunks', () => {
  it('sends at most 500 links in one request', async () => {
    const links = Array.from({ length: LINK_VALUES_MAX_LINKS + 1 }, (_, i) => entry(i))
    const { dt, sent } = harness(all)
    const result = await dt.setLinkValues(MODEL, links)
    expect(sent.map((s) => s.links.length)).toEqual([500, 1])
    expect(result).toMatchObject({ written: 501, refused: [], unsent: [] })
  })

  it('sends a link exactly at the byte budget alone, and the next one in a new request', async () => {
    const links = [entryOfSize(0, BUDGET), entry(1)]
    const { dt, sent } = harness(all)
    const result = await dt.setLinkValues(MODEL, links)
    expect(sent.map((s) => s.links.map((l) => l.holderId))).toEqual([['h0'], ['h1']])
    expect(result.refused).toEqual([])
  })

  it('refuses a link one byte over the budget without sending it, and sends the rest', async () => {
    const links = [entry(0), entryOfSize(1, BUDGET + 1), entry(2)]
    const { dt, sent } = harness(all)
    const result = await dt.setLinkValues(MODEL, links)
    expect(sent.flatMap((s) => s.links.map((l) => l.holderId))).toEqual(['h0', 'h2'])
    expect(result.refused).toEqual([{ index: 1, holderId: 'h1', dataItemId: 'd1', code: 'TOO_LARGE', keys: [] }])
    expect(result.written).toBe(2)
  })

  it('closes a request before the link that would pass the budget, and keeps every request under the cap', async () => {
    const half = Math.floor(BUDGET / 2)
    const links = [entryOfSize(0, half), entryOfSize(1, half), entryOfSize(2, half)]
    const { dt, sent } = harness(all)
    await dt.setLinkValues(MODEL, links)
    expect(sent.map((s) => s.links.length)).toEqual([2, 1])
    for (const { input } of sent) expect(bytes(JSON.stringify(input.variables))).toBeLessThanOrEqual(LINK_VALUES_MAX_BYTES)
  })

  it('refuses every link of a pair given twice without sending them, and sends the rest', async () => {
    const twice = entry(0)
    const { dt, sent } = harness(all)
    const result = await dt.setLinkValues(MODEL, [twice, entry(1), { ...twice, values: { [NOTE]: 'other' } }])
    expect(sent.flatMap((s) => s.links.map((l) => l.holderId))).toEqual(['h1'])
    expect(result.refused.map((r) => [r.index, r.code])).toEqual([
      [0, 'DUPLICATE_PAIR'],
      [2, 'DUPLICATE_PAIR'],
    ])
  })

  it('sends nothing for no links', async () => {
    const { dt, performMutation } = harness(all)
    expect(await dt.setLinkValues(MODEL, [])).toEqual({ written: 0, refused: [], unsent: [] })
    expect(performMutation).not.toHaveBeenCalled()
  })
})

describe('DtLinkValues.setLinkValues: refusals and stops', () => {
  it('resends after a refusal at each server stage, and maps refusals back to the caller indexes', async () => {
    // The checks refuse the first link; the transaction then refuses the second; the third is written.
    const { dt, sent } = harness((links, call) => (call === 1 ? refusing([0, 'INVALID_VALUE']) : call === 2 ? refusing([0, 'NO_LINK']) : ok(links.length)))
    const result = await dt.setLinkValues(MODEL, [entry(0), entry(1), entry(2)])
    expect(sent.map((s) => s.links.map((l) => l.holderId))).toEqual([['h0', 'h1', 'h2'], ['h1', 'h2'], ['h2']])
    expect(result.refused.map((r) => [r.index, r.code])).toEqual([
      [0, 'INVALID_VALUE'],
      [1, 'NO_LINK'],
    ])
    expect(result).toMatchObject({ written: 1, unsent: [] })
    expect(result.stopCode).toBeUndefined()
  })

  it.each([
    ['fails', () => Promise.reject(new Error('network down'))],
    ['is refused as a whole', () => refusing([-1, 'TOO_MANY'])],
  ])('reports a link refused before the resend as refused, and the rest unsent, when the resend %s', async (_name, second) => {
    const { dt } = harness((_links, call) => (call === 1 ? refusing([0, 'INVALID_VALUE']) : (second() as any)))
    const result = await dt.setLinkValues(MODEL, [entry(0), entry(1), entry(2)])
    expect(result.refused.map((r) => [r.index, r.code])).toEqual([[0, 'INVALID_VALUE']])
    expect(result.unsent).toEqual([1, 2])
    expect(result.written).toBe(0)
  })

  it('leaves the rest of a request unsent after a third answer with refusals, and still sends the next request', async () => {
    const links = Array.from({ length: LINK_VALUES_MAX_LINKS + 1 }, (_, i) => entry(i))
    const { dt, sent } = harness((batch) => (batch.length > 1 && batch[0].holderId !== 'h500' ? refusing([0, 'NO_LINK']) : ok(batch.length)))
    const result = await dt.setLinkValues(MODEL, links)
    expect(sent.map((s) => s.links.length)).toEqual([500, 499, 498, 1])
    expect(result.refused.map((r) => r.index)).toEqual([0, 1, 2])
    expect(result.unsent).toEqual(Array.from({ length: 497 }, (_, i) => i + 3))
    expect(result.written).toBe(1)
  })

  it('does not resend a request whose links were all refused', async () => {
    const { dt, sent } = harness(() => refusing([0, 'NO_LINK'], [1, 'NOT_IN_MODEL']))
    const result = await dt.setLinkValues(MODEL, [entry(0), entry(1)])
    expect(sent).toHaveLength(1)
    expect(result).toMatchObject({ written: 0, unsent: [] })
    expect(result.refused.map((r) => r.index)).toEqual([0, 1])
  })

  it('leaves a request refused as a whole unsent, and goes on', async () => {
    const links = Array.from({ length: LINK_VALUES_MAX_LINKS + 1 }, (_, i) => entry(i))
    const { dt, sent } = harness((batch) => (batch.length > 1 ? refusing([-1, 'TOO_MANY']) : ok(1)))
    const result = await dt.setLinkValues(MODEL, links)
    expect(sent).toHaveLength(2)
    expect(result.unsent).toHaveLength(500)
    expect(result.written).toBe(1)
  })

  it.each([
    ['an error code with no refusals', () => ({ success: false, written: 0, refusals: [], errorCode: 'WRITE_MISMATCH', errorMessage: 'x' }), 'WRITE_MISMATCH'],
    ['a failed request', () => Promise.reject(new Error('network down')), undefined],
  ])('stops at %s, leaving that request and every later one unsent', async (_name, answer, stopCode) => {
    const links = Array.from({ length: LINK_VALUES_MAX_LINKS * 2 + 1 }, (_, i) => entry(i))
    const { dt, sent } = harness((batch, call) => (call === 2 ? (answer() as any) : ok(batch.length)))
    const result = await dt.setLinkValues(MODEL, links)
    expect(sent).toHaveLength(2)
    expect(result.written).toBe(500)
    expect(result.unsent).toEqual(Array.from({ length: 501 }, (_, i) => i + 500))
    expect(result.stopCode).toBe(stopCode)
  })

  it('sends each request with no deduplication and no variables in a failure log', async () => {
    const { dt, sent } = harness(all)
    await dt.setLinkValues(MODEL, [entry(0)])
    expect(sent[0].input).toMatchObject({ action: 'setLinkValues', dataPath: 'setLinkValues', deduplicationKey: false, logVariables: false })
    expect(sent[0].input.variables).toEqual({ modelId: MODEL, links: [entry(0)] })
  })

  it('logs no value when a request fails', async () => {
    const secret = 'value-that-must-not-leak'
    const dt = new DtLinkValues({ mutate: async () => { throw new Error('network down') } } as unknown as Apollo.ApolloClient)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const result = await dt.setLinkValues(MODEL, [entry(0, { [NOTE]: secret })])
    expect(result.unsent).toEqual([0])
    expect(logged).toHaveBeenCalled()
    expect(JSON.stringify(logged.mock.calls)).not.toContain(secret)
  })
})

describe('DtLinkValues reads', () => {
  it('reads the contributions and the values over the network, never from a cache', async () => {
    const dt = new DtLinkValues({} as Apollo.ApolloClient)
    const performQuery = vi.fn(async (input: any) =>
      input.action === 'getLinkValues' ? { linkValues: [{ holderId: 'c1' }] } : { linkFieldContributions: [{ prefix: 'example' }] },
    )
    ;(dt as any).dtUtils.performQuery = performQuery
    expect(await dt.getLinkFieldContributions()).toEqual([{ prefix: 'example' }])
    expect(await dt.getLinkValues(MODEL, 'c1')).toEqual([{ holderId: 'c1' }])
    expect(performQuery.mock.calls.map(([input]) => [input.action, input.fetchPolicy, input.variables])).toEqual([
      ['getLinkFieldContributions', 'network-only', undefined],
      ['getLinkValues', 'network-only', { modelId: MODEL, holderId: 'c1' }],
    ])
  })

  it('reads the items\' holding fields over the network, and answers empty when the platform sends nothing', async () => {
    const dt = new DtLinkValues({} as Apollo.ApolloClient)
    const answer = { fields: [{ key: 'dtx_example_until', schema: {}, label: 'Example' }], items: [{ dataItemId: 'd1', classId: 'k1', values: {}, writable: true }] }
    const performQuery = vi.fn(async () => ({ linkItemFieldValues: answer }))
    ;(dt as any).dtUtils.performQuery = performQuery
    expect(await dt.getLinkItemFieldValues(MODEL)).toEqual(answer)
    expect(performQuery.mock.calls.map(([input]: any[]) => [input.action, input.fetchPolicy, input.variables])).toEqual([
      ['getLinkItemFieldValues', 'network-only', { modelId: MODEL }],
    ])
    performQuery.mockResolvedValueOnce({} as any)
    expect(await dt.getLinkItemFieldValues(MODEL)).toEqual({ fields: [], items: [] })
  })
})
