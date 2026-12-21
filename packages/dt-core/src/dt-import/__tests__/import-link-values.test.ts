/**
 * Import's last step writes the values on holder links that the file carries, for the links this import made, with
 * both ids mapped to the created elements. A new model has nothing to clear, so no null or emptied text is sent.
 */

import { describe, it, expect, vi } from 'vitest'
import { DtImport } from '../dt-import.js'

const LEVEL = 'dtx_example_level'
const NOTE = 'dtx_example_note'
const SIZE = 'dtx_example_size'
const ZERO_WIDTH = String.fromCodePoint(0x200b)
const contributions = [{ prefix: 'example', contribution: { properties: { [LEVEL]: {}, [NOTE]: {}, [SIZE]: {} } } }]

const ok = (links: unknown[]) => ({ written: links.length, refused: [], unsent: [] })

interface Options {
  setLinkValues?: (modelId: string, links: any[]) => Promise<unknown>
  contributions?: () => Promise<unknown>
  failComponentWrite?: string
}

function harness(options: Options = {}) {
  const dt = new DtImport({} as any) as any
  const order: string[] = []
  dt.createModel = vi.fn().mockResolvedValue({ id: 'M1' })
  dt.setupDefaultBoundary = vi.fn(async (boundary: any) => {
    dt.idMapping.set(boundary.id, 'B0')
    dt.defaultBoundaryId = 'B0'
  })
  dt.createDataItems = vi.fn(async (items: any[]) => {
    for (const item of items) dt.idMapping.set(item.id, item.id.toUpperCase())
  })
  dt.processHierarchy = vi.fn(async (root: any) => {
    const walk = (holder: any) => {
      for (const child of [...(holder.components ?? []), ...(holder.boundaries ?? [])]) {
        dt.idMapping.set(child.id, child.id.toUpperCase())
        walk(child)
      }
    }
    walk(root)
  })
  dt.createDataFlows = vi.fn().mockResolvedValue(undefined)
  dt.processControlAssociations = vi.fn().mockResolvedValue(undefined)
  dt.associateConduitsWithBoundaries = vi.fn(async () => {
    order.push('conduits')
  })
  const answer = (updatedNode: any) => ({ id: updatedNode.id, dataItems: updatedNode.data.dataItems.map((id: string) => ({ id })) })
  dt.dtBoundary.updateBoundaryNode = vi.fn(async ({ updatedNode }: any) => answer(updatedNode))
  dt.dtComponent.updateComponent = vi.fn(async ({ updatedNode }: any) => {
    if (updatedNode.id === options.failComponentWrite) throw new Error('write failed')
    return answer(updatedNode)
  })
  dt.dtLinkValues.getLinkFieldContributions = vi.fn(options.contributions ?? (async () => contributions))
  dt.dtLinkValues.reconcileHeldFindings = vi.fn(async () => ({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 }))
  dt.dtLinkValues.setLinkValues = vi.fn(async (modelId: string, links: any[]) => {
    order.push('link values')
    return (options.setLinkValues ?? (async (_m: string, l: any[]) => ok(l)))(modelId, links)
  })
  return { dt, order }
}

const component = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  type: 'PROCESS',
  positionX: 0,
  positionY: 0,
  dataItemIds: ['d1'],
  ...extra,
})

const file = (root: Record<string, unknown> = {}) => ({
  name: 'M',
  dataItems: [
    { id: 'd1', name: 'D1' },
    { id: 'd2', name: 'D2' },
  ],
  dataFlows: [],
  defaultBoundary: { id: 'b0', name: 'root', ...root },
})

const sentLinks = (dt: any) => dt.dtLinkValues.setLinkValues.mock.calls.flatMap((call: any[]) => call[1])
const plain = (links: any[]) => links.map((link) => ({ ...link, values: { ...link.values } }))

describe('import of link values', () => {
  it('writes the values last, with the holder and item ids of the created elements', async () => {
    const { dt, order } = harness()
    const result = await dt.importModel(
      file({
        dataItemIds: ['d2'],
        dataItemLinkValues: { d2: { [SIZE]: 3 } },
        components: [component('c1', { dataItemLinkValues: { d1: { [LEVEL]: 'low', [NOTE]: 'two\nlines' } } })],
      }),
    )
    expect(result.success).toBe(true)
    expect(order).toEqual(['conduits', 'link values'])
    expect(dt.dtLinkValues.setLinkValues.mock.calls[0][0]).toBe('M1')
    expect(plain(sentLinks(dt))).toEqual([
      { holderId: 'B0', dataItemId: 'D2', values: { [SIZE]: 3 } },
      { holderId: 'C1', dataItemId: 'D1', values: { [LEVEL]: 'low', [NOTE]: 'two lines' } },
    ])
    expect(result.linkValues).toEqual({ planned: 2, written: 2, refused: 0, dropped: 0, skipped: 0, unsent: 0 })
  })

  it('leaves the link values report out when the file has none, reading and sending nothing', async () => {
    const { dt, order } = harness()
    const result = await dt.importModel(file({ components: [component('c1')] }))
    expect(result.success).toBe(true)
    expect(result.linkValues).toBeUndefined()
    expect(dt.dtLinkValues.getLinkFieldContributions).not.toHaveBeenCalled()
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(order).not.toContain('link values')
  })

  it('writes the values of a nested boundary under the id of the boundary it created', async () => {
    const { dt } = harness()
    const result = await dt.importModel(
      file({ boundaries: [{ id: 'b1', name: 'B1', dataItemIds: ['d1'], dataItemLinkValues: { d1: { [LEVEL]: 'low' } } }] }),
    )
    expect(plain(sentLinks(dt))).toEqual([{ holderId: 'B1', dataItemId: 'D1', values: { [LEVEL]: 'low' } }])
    expect(result.linkValues).toMatchObject({ planned: 1, written: 1, skipped: 0 })
  })

  it('sends no null and no emptied text, since a new link has nothing to clear', async () => {
    const { dt } = harness()
    const result = await dt.importModel(
      file({
        components: [component('c1', { dataItemLinkValues: { d1: { [LEVEL]: null, [NOTE]: '', [SIZE]: ZERO_WIDTH, dtx_unloaded_flag: null } } })],
      }),
    )
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.success).toBe(true)
    expect(result.warnings).toEqual([])
    expect(result.linkValues).toEqual({ planned: 0, written: 0, refused: 0, dropped: 0, skipped: 0, unsent: 0 })
  })

  it('drops the values of a module that is not loaded, with one warning for its prefix', async () => {
    const { dt } = harness()
    const result = await dt.importModel(
      file({ components: [component('c1', { dataItemLinkValues: { d1: { [LEVEL]: 'low', dtx_unloaded_a: 'x', dtx_unloaded_b: true } } })] }),
    )
    expect(plain(sentLinks(dt))).toEqual([{ holderId: 'C1', dataItemId: 'D1', values: { [LEVEL]: 'low' } }])
    expect(result.warnings.filter((w: string) => w.includes('"unloaded"'))).toHaveLength(1)
    expect(result.linkValues.dropped).toBe(2)
  })

  it('skips the values of a holder whose link write failed, and counts them', async () => {
    const { dt } = harness({ failComponentWrite: 'C1' })
    const result = await dt.importModel(
      file({ components: [component('c1', { dataItemLinkValues: { d1: { [LEVEL]: 'low' } } }), component('c2', { dataItemLinkValues: { d1: { [LEVEL]: 'high' } } })] }),
    )
    expect(plain(sentLinks(dt))).toEqual([{ holderId: 'C2', dataItemId: 'D1', values: { [LEVEL]: 'high' } }])
    expect(result.warnings.some((w: string) => w.includes('"c1"') && w.includes('did not link'))).toBe(true)
    expect(result.linkValues).toMatchObject({ planned: 1, skipped: 1 })
  })

  it('skips a value for an item the holder is not linked to', async () => {
    const { dt } = harness()
    const result = await dt.importModel(file({ components: [component('c1', { dataItemLinkValues: { d2: { [LEVEL]: 'low' } } })] }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.linkValues).toMatchObject({ planned: 0, skipped: 1 })
  })

  it('never names a key of the wrong shape or any part of its value', async () => {
    const { dt } = harness()
    const entry = JSON.parse('{"__proto__": {"secretA": 1}, "Bad Key": {"secretB": 2}, "dtx_example_level": {"secretC": 3}}')
    const result = await dt.importModel(file({ components: [component('c1', { dataItemLinkValues: { d1: entry } })] }))
    const text = JSON.stringify(result.warnings)
    for (const word of ['__proto__', 'Bad Key', 'secretA', 'secretB', 'secretC']) expect(text).not.toContain(word)
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.linkValues.dropped).toBe(3)
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'secretA')).toBe(false)
  })

  it('reports a refused link as a warning and keeps the import a success', async () => {
    const { dt } = harness({
      setLinkValues: async () => ({ written: 0, refused: [{ index: 0, holderId: 'C1', dataItemId: 'D1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] }),
    })
    const result = await dt.importModel(file({ components: [component('c1', { dataItemLinkValues: { d1: { [LEVEL]: 'loud' } } })] }))
    expect(result.success).toBe(true)
    expect(result.warnings.some((w: string) => w.includes('INVALID_VALUE') && w.includes(LEVEL) && !w.includes('loud'))).toBe(true)
    expect(result.linkValues).toMatchObject({ planned: 1, written: 0, refused: 1, unsent: 0 })
  })

  it.each([
    ['a request fails', { setLinkValues: async () => ({ written: 0, refused: [], unsent: [0] }) }],
    ['the link fields cannot be read', { contributions: async () => Promise.reject(new Error('down')) }],
  ])('fails the import with an error for unsent links when %s', async (_name, options) => {
    const { dt } = harness(options as Options)
    const result = await dt.importModel(file({ components: [component('c1', { dataItemLinkValues: { d1: { [LEVEL]: 'low' } } })] }))
    expect(result.success).toBe(false)
    expect(result.errors).toEqual([expect.objectContaining({ step: 'link_values' })])
    expect(result.errors[0].error).toContain('"c1"')
    expect(result.linkValues).toMatchObject({ planned: 1, unsent: 1, written: 0 })
  })
})
