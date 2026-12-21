/**
 * A value for a link field that its show rule hides is not an answer: the platform refuses a request that sets one
 * (INCONSISTENT_VALUE), and with it the whole link entry. So an export leaves hidden values out, and an import or an
 * update never sends one; it says how many it left out.
 */

import { describe, it, expect, vi } from 'vitest'
import { linkValuesFromFile, shownLinkValues, writeLinkValuesFromFile, type LinkValuesFileTarget } from '../link-values-from-file.js'
import type { LinkAttributeContribution } from '../link-fields.js'

const LEVEL = 'dtx_example_level'
const DETAIL = 'dtx_example_detail'
const example = {
  properties: { [LEVEL]: {}, [DETAIL]: {} },
  showWhen: { [DETAIL]: { key: LEVEL, equals: ['high'] } },
} as unknown as LinkAttributeContribution

const target: LinkValuesFileTarget = {
  root: { id: 'b0', components: [] },
  rootServerId: 'B0',
  holderServerId: () => undefined,
  itemServerId: (fileId) => (fileId === 'd1' ? 'D1' : undefined),
  writtenLinks: new Map([['B0', new Set(['D1'])]]),
}

const withValues = (values: Record<string, unknown>): LinkValuesFileTarget => ({ ...target, root: { id: 'b0', dataItemLinkValues: { d1: values } } })

const plan = (values: Record<string, unknown>, shown: Record<string, unknown> = {}) =>
  linkValuesFromFile({
    ...withValues(values),
    shown: new Map([['B0', new Map([['D1', shown]])]]),
    declaredKeys: new Set([LEVEL, DETAIL]),
    showRules: [example],
  })

const sent = (planned: ReturnType<typeof plan>) => planned.links.map((l) => ({ ...l.values }))

describe('an import or update never sends a hidden value', () => {
  it('leaves out a follow-up the lead answer hides, and says so', () => {
    const planned = plan({ [LEVEL]: 'low', [DETAIL]: 'kept from before' })
    expect(sent(planned)).toEqual([{ [LEVEL]: 'low' }])
    expect(planned.warnings.some((w) => w.includes('1 ') && w.includes('hidden'))).toBe(true)
    expect(planned.dropped).toBe(1)
  })

  it('judges by the values after the write: an update that turns the lead answer away hides the follow-up', () => {
    expect(sent(plan({ [LEVEL]: 'low', [DETAIL]: 'changed' }, { [LEVEL]: 'high', [DETAIL]: 'was' }))).toEqual([{ [LEVEL]: 'low' }])
  })

  it('sends nothing on a later update that only repeats the hidden value', () => {
    const planned = plan({ [LEVEL]: 'low', [DETAIL]: 'changed' }, { [LEVEL]: 'low' })
    expect(planned.links).toEqual([])
    expect(planned.dropped).toBe(1)
  })

  it('still sends a shown follow-up, and a clear of a hidden one', () => {
    expect(sent(plan({ [LEVEL]: 'high', [DETAIL]: 'x' }))).toEqual([{ [LEVEL]: 'high', [DETAIL]: 'x' }])
    expect(sent(plan({ [DETAIL]: null }, { [LEVEL]: 'low', [DETAIL]: 'x' }))).toEqual([{ [DETAIL]: null }])
  })

  it('hides nothing when no show rules are given', () => {
    const planned = linkValuesFromFile({ ...withValues({ [LEVEL]: 'low', [DETAIL]: 'x' }), shown: new Map(), declaredKeys: new Set([LEVEL, DETAIL]) })
    expect(sent(planned)).toEqual([{ [LEVEL]: 'low', [DETAIL]: 'x' }])
  })
})

describe('writeLinkValuesFromFile takes the show rules from the loaded modules', () => {
  const client = () => ({
    getLinkFieldContributions: vi.fn(async () => [{ prefix: 'example', contribution: example }] as any),
    getLinkValues: vi.fn(async () => []),
    setLinkValues: vi.fn(async (_m: string, links: any[]) => ({ written: links.length, refused: [], unsent: [] }) as any),
  })

  it("leaves out a module field its module's show rule hides", async () => {
    const c = client()
    await writeLinkValuesFromFile(c, 'M1', withValues({ [LEVEL]: 'low', [DETAIL]: 'x' }), { readShown: false })
    expect(c.setLinkValues.mock.calls[0]![1].map((l: any) => ({ ...l.values }))).toEqual([{ [LEVEL]: 'low' }])
  })

})

describe('an export leaves hidden values out', () => {
  it('keeps what is shown and drops what the show rules hide', () => {
    const shown = shownLinkValues([{ holderId: 'B0', dataItemId: 'D1', values: { [LEVEL]: 'low', [DETAIL]: 'stale' } }], [example])
    expect(shown.get('B0')!.get('D1')).toEqual({ [LEVEL]: 'low' })
  })

  it('leaves a link with nothing left out', () => {
    const shown = shownLinkValues([{ holderId: 'B0', dataItemId: 'D1', values: { [DETAIL]: 'stale' } }], [example])
    expect(shown.has('B0')).toBe(false)
  })
})
