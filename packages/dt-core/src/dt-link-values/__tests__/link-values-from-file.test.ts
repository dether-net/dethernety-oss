/**
 * The rule order on file shapes that validation would refuse, and the report a run gives, called on the shared helper
 * with a scripted client.
 */

import { describe, it, expect, vi } from 'vitest'
import { linkValuesFromFile, writeLinkValuesFromFile, type LinkValuesFileTarget } from '../link-values-from-file.js'

const LEVEL = 'dtx_example_level'
const NOTE = 'dtx_example_note'
const contributions = [{ prefix: 'example', contribution: { properties: { [LEVEL]: {}, [NOTE]: {} } } }]

const ids = new Map([
  ['b0', 'B0'],
  ['c1', 'C1'],
  ['d1', 'D1'],
  ['bad\u0007id', 'X1'],
])

const target = (components: unknown[]): LinkValuesFileTarget => ({
  root: { id: 'b0', components },
  rootServerId: 'B0',
  holderServerId: (fileId) => ids.get(fileId),
  itemServerId: (fileId) => ids.get(fileId),
  writtenLinks: new Map([
    ['B0', new Set(['D1'])],
    ['C1', new Set(['D1'])],
    ['X1', new Set(['D1'])],
  ]),
})

const plan = (components: unknown[]) => linkValuesFromFile({ ...target(components), shown: new Map(), declaredKeys: new Set([LEVEL, NOTE]) })
const plain = (links: any[]) => links.map((link) => ({ ...link, values: { ...link.values } }))

function client(setLinkValues: (links: any[]) => unknown = (links) => ({ written: links.length, refused: [], unsent: [] })) {
  return {
    getLinkFieldContributions: vi.fn(async () => contributions as any),
    getLinkValues: vi.fn(async () => []),
    setLinkValues: vi.fn(async (_modelId: string, links: any[]) => setLinkValues(links) as any),
  }
}

describe('the rule order, on file shapes validation would refuse', () => {
  it('skips the second entry of a holder that appears twice', () => {
    const planned = plan([
      { id: 'c1', dataItemLinkValues: { d1: { [LEVEL]: 'low' } } },
      { id: 'c1', dataItemLinkValues: { d1: { [LEVEL]: 'high' } } },
    ])
    expect(plain(planned.links)).toEqual([{ holderId: 'C1', dataItemId: 'D1', values: { [LEVEL]: 'low' } }])
    expect(planned.skipped).toBe(1)
    expect(planned.warnings.some((w) => w.includes('"c1"') && w.includes('more than once'))).toBe(true)
  })

  it.each([
    ['hides characters', 'bad\u0007id'],
    ['holds a quote that could end its quoting', 'x" were refused (NO_LINK) and "y'],
  ])('names a holder whose id %s as "an entry"', (_name, id) => {
    const planned = plan([{ id, dataItemLinkValues: { d9: { [LEVEL]: 'low' } } }])
    const text = planned.warnings.join('\n')
    expect(text).toContain('an entry')
    expect(text).not.toContain(id)
  })

  it('drops a value that is not a scalar without showing it', () => {
    const planned = plan([{ id: 'c1', dataItemLinkValues: { d1: { [LEVEL]: ['hidden'], [NOTE]: 'ok' } } }])
    expect(plain(planned.links)).toEqual([{ holderId: 'C1', dataItemId: 'D1', values: { [NOTE]: 'ok' } }])
    expect(planned.warnings.join('\n')).not.toContain('hidden')
    expect(planned.dropped).toBe(1)
  })
})

describe('a key in a file that is no contributed key', () => {
  it('is dropped and counted, and never named', async () => {
    const api = client()
    const report = await writeLinkValuesFromFile(
      api,
      'M1',
      target([{ id: 'c1', dataItemLinkValues: { d1: { at_rest: 'x', [LEVEL]: 'low' } } }]),
      { readShown: false },
    )
    expect(plain(api.setLinkValues.mock.calls[0][1])).toEqual([{ holderId: 'C1', dataItemId: 'D1', values: { [LEVEL]: 'low' } }])
    expect(report!.counts.dropped).toBe(1)
    expect(JSON.stringify(report)).not.toContain('at_rest')
  })
})

describe('writeLinkValuesFromFile', () => {
  it('reads and sends nothing for a file without link values', async () => {
    const api = client()
    expect(await writeLinkValuesFromFile(api, 'M1', target([{ id: 'c1' }]), { readShown: true })).toBeUndefined()
    expect(api.getLinkFieldContributions).not.toHaveBeenCalled()
    expect(api.getLinkValues).not.toHaveBeenCalled()
    expect(api.setLinkValues).not.toHaveBeenCalled()
  })

  it('counts a link refused for two reasons once, with a warning for each', async () => {
    const api = client(() => ({
      written: 0,
      refused: [
        { index: 0, holderId: 'C1', dataItemId: 'D1', code: 'INVALID_VALUE', keys: [LEVEL] },
        { index: 0, holderId: 'C1', dataItemId: 'D1', code: 'NO_LINK', keys: [] },
      ],
      unsent: [],
    }))
    const report = await writeLinkValuesFromFile(api, 'M1', target([{ id: 'c1', dataItemLinkValues: { d1: { [LEVEL]: 'low' } } }]), { readShown: false })
    expect(report?.counts).toEqual({ planned: 1, written: 0, refused: 1, dropped: 0, skipped: 0, unsent: 0 })
    expect(report?.warnings.filter((w) => w.includes('were refused'))).toHaveLength(2)
    expect(report?.error).toBeUndefined()
  })

  it.each([
    ['names the code that stopped the run', 'WRITE_MISMATCH', '(WRITE_MISMATCH)'],
    ['leaves out a code that does not look like one', 'bad code\nhere', 'because a request failed:'],
  ])('%s in the error for unsent links', async (_name, stopCode, expected) => {
    const api = client(() => ({ written: 0, refused: [], unsent: [0], stopCode }))
    const report = await writeLinkValuesFromFile(api, 'M1', target([{ id: 'c1', dataItemLinkValues: { d1: { [LEVEL]: 'low' } } }]), { readShown: false })
    expect(report?.error).toContain(expected)
    expect(report?.error).not.toContain('bad code')
    expect(report?.counts).toMatchObject({ planned: 1, unsent: 1 })
  })
})
