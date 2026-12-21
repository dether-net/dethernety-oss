/**
 * An update sends a value on a holder link only when the file carries the key and its value, normalised, differs
 * from the value the platform shows in a read this run makes after its own link writes. A pulled file pushed back
 * therefore sends nothing, even over links whose edges disagree; a key the file does not carry is never sent.
 */

import { describe, it, expect, vi } from 'vitest'
import { DtUpdate } from '../dt-update.js'

const LEVEL = 'dtx_example_level'
const NOTE = 'dtx_example_note'
const SIZE = 'dtx_example_size'
const UNLOADED = 'dtx_unloaded_flag'
const ZERO_WIDTH = String.fromCodePoint(0x200b)
const contributions = [{ prefix: 'example', contribution: { properties: { [LEVEL]: {}, [NOTE]: {}, [SIZE]: {} } } }]

const ref = (id: string) => ({ id })

/** On the platform: root SB0 links d2; c1 links d1; b1 holds c2, which links nothing. */
const platformModel = () => ({
  id: 'M1',
  name: 'M',
  modules: [],
  defaultBoundary: {
    id: 'SB0',
    name: 'root',
    dataItems: [ref('d2')],
    allDescendantComponents: [
      { id: 'c1', name: 'C1', type: 'PROCESS', parentBoundary: ref('SB0'), dataItems: [ref('d1')] },
      { id: 'c2', name: 'C2', type: 'STORE', parentBoundary: ref('b1'), dataItems: [] },
    ],
    allDescendantBoundaries: [{ id: 'b1', name: 'B1', parentBoundary: ref('SB0'), dataItems: [] }],
    allDescendantDataFlows: [],
  },
  dataItems: [{ id: 'd1', name: 'D1' }, { id: 'd2', name: 'D2' }],
})

type Shown = { holderId: string; dataItemId: string; values: Record<string, unknown>; conflicts?: Record<string, unknown> }

interface Options {
  shown?: Shown[] | (() => Promise<Shown[]>)
  setLinkValues?: (links: any[]) => unknown
}

function harness(options: Options = {}) {
  const dt = new DtUpdate({} as any) as any
  const log: string[] = []
  dt.dtModel.getModelData = vi.fn(async () => platformModel())
  dt.dtModel.getModel = vi.fn(async () => ({ id: 'M1' }))
  dt.resolveClasses = vi.fn(async (json: any) => json)
  dt.updateModelProperties = vi.fn(async () => undefined)
  dt.updateDataItems = vi.fn(async () => undefined)
  dt.associateConduitsWithBoundaries = vi.fn(async () => undefined)
  dt.updateDataFlows = vi.fn(async () => {
    dt.attributeWrites.push(async () => {
      log.push('attribute write')
    })
  })
  dt.deleteOrphanedElements = vi.fn(async () => {
    log.push('delete orphans')
  })
  const answer = (node: any) => {
    log.push(`write ${node.id}`)
    return { id: node.id, dataItems: (node.data.dataItems ?? []).map(ref) }
  }
  dt.dtBoundary.updateBoundaryNode = vi.fn(async ({ updatedNode }: any) => answer(updatedNode))
  dt.dtComponent.updateComponent = vi.fn(async ({ updatedNode }: any) => answer(updatedNode))
  dt.dtComponent.createComponentNode = vi.fn(async () => ({ id: 'CNEW' }))
  dt.dtBoundary.createBoundaryNode = vi.fn(async () => ({ id: 'BNEW' }))
  dt.dtLinkValues.getLinkFieldContributions = vi.fn(async () => contributions)
  dt.dtLinkValues.reconcileHeldFindings = vi.fn(async () => ({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 }))
  dt.dtLinkValues.getLinkValues = vi.fn(async () => {
    log.push('read link values')
    const shown = typeof options.shown === 'function' ? await options.shown() : options.shown ?? []
    return shown.map((link) => ({ recordedAt: {}, conflicts: {}, edgeCount: 1, ...link }))
  })
  dt.dtLinkValues.setLinkValues = vi.fn(async (_modelId: string, links: any[]) =>
    options.setLinkValues ? options.setLinkValues(links) : { written: links.length, refused: [], unsent: [] },
  )
  return { dt, log }
}

const component = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  type: 'PROCESS',
  positionX: 0,
  positionY: 0,
  ...extra,
})

/** The file: its root's id is not the platform's, c1 links d1, b1 holds c2. */
const file = (
  parts: {
    root?: Record<string, unknown>
    c1?: Record<string, unknown>
    c2?: Record<string, unknown>
    b1?: Record<string, unknown>
    extra?: unknown[]
    extraBoundaries?: unknown[]
  } = {},
) => ({
  name: 'M',
  dataItems: [{ id: 'd1', name: 'D1' }, { id: 'd2', name: 'D2' }],
  defaultBoundary: {
    id: 'FILE_ROOT',
    name: 'root',
    dataItemIds: ['d2'],
    ...parts.root,
    components: [component('c1', { dataItemIds: ['d1'], ...parts.c1 }), ...(parts.extra ?? [])],
    boundaries: [
      { id: 'b1', name: 'B1', ...parts.b1, components: [component('c2', { dataItemIds: [], ...parts.c2 })] },
      ...(parts.extraBoundaries ?? []),
    ],
  },
})

const sent = (dt: any) =>
  dt.dtLinkValues.setLinkValues.mock.calls.flatMap((call: any[]) => call[1]).map((link: any) => ({ ...link, values: { ...link.values } }))

const conflicted: Shown = { holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' }, conflicts: { [LEVEL]: { values: ['low', 'high'] } } }

describe('update of link values: the conflict rule', () => {
  // The shown value is the one this run reads after its writes (see the call-order case), so an unchanged file also
  // sends nothing when the edges came to disagree after it was pulled.
  it.each([
    ['a pulled file pushed back over links whose edges disagree', [conflicted]],
    ['an unchanged file over a value that agrees', [{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }]],
  ])('sends nothing for %s', async (_name, shown) => {
    const { dt } = harness({ shown })
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [LEVEL]: 'low' } } } }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.success).toBe(true)
    expect(result.linkValues).toEqual({ planned: 0, written: 0, refused: 0, dropped: 0, skipped: 0, unsent: 0 })
  })

  it.each([
    ['the other value', 'high'],
    ['a clear', null],
  ])('sends %s for a key whose edges disagree', async (_name, value) => {
    const { dt } = harness({ shown: [conflicted] })
    await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [LEVEL]: value } } } }))
    expect(sent(dt)).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: value } }])
  })

  it('never sends a key the entry does not carry, conflicted or not', async () => {
    const shown = [{ ...conflicted, values: { [LEVEL]: 'low', [NOTE]: 'kept' } }]
    const { dt } = harness({ shown })
    await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [NOTE]: 'changed' } } } }))
    expect(sent(dt)).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [NOTE]: 'changed' } }])
  })

  it('sends nothing for a holder that carries no link values', async () => {
    const { dt } = harness({ shown: [conflicted, { holderId: 'SB0', dataItemId: 'd2', values: { [SIZE]: 1 } }] })
    await dt.updateModel('M1', file({ root: { dataItemLinkValues: { d2: { [SIZE]: 2 } } } }))
    expect(sent(dt)).toEqual([{ holderId: 'SB0', dataItemId: 'd2', values: { [SIZE]: 2 } }])
  })

  it.each([
    ['a null', null],
    ['an empty text', ''],
    ['a text of invisible characters only', ZERO_WIDTH],
  ])('sends nothing for %s where nothing is recorded', async (_name, value) => {
    const { dt } = harness()
    await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [NOTE]: value } } } }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
  })

  it('compares a text as the platform stores it, so a line break is not sent again', async () => {
    const { dt } = harness({ shown: [{ holderId: 'c1', dataItemId: 'd1', values: { [NOTE]: 'two lines' } }] })
    await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [NOTE]: 'two\nlines' } } } }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
  })

  it('compares integers as numbers, and sends a changed one as a number', async () => {
    const shown = [{ holderId: 'c1', dataItemId: 'd1', values: { [SIZE]: 3 } }]
    const same = harness({ shown })
    await same.dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [SIZE]: 3 } } } }))
    expect(same.dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()

    const changed = harness({ shown })
    await changed.dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [SIZE]: 4 } } } }))
    expect(sent(changed.dt)).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [SIZE]: 4 } }])
    expect(typeof sent(changed.dt)[0].values[SIZE]).toBe('number')
  })
})

describe('update of link values: keys no loaded module declares', () => {
  const shown = [{ holderId: 'c1', dataItemId: 'd1', values: { [UNLOADED]: true } }]

  it('sends nothing and warns nothing when the value is unchanged', async () => {
    const { dt } = harness({ shown })
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [UNLOADED]: true } } } }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.warnings).toEqual([])
  })

  it('drops a changed value with one warning for the prefix', async () => {
    const { dt } = harness({ shown })
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [UNLOADED]: false, [LEVEL]: 'low' } } } }))
    expect(sent(dt)).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }])
    expect(result.warnings.filter((w: string) => w.includes('"unloaded"'))).toHaveLength(1)
    expect(result.linkValues.dropped).toBe(1)
  })

  it('sends a clear, which the platform applies where the value is stored', async () => {
    const { dt } = harness({ shown })
    await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [UNLOADED]: null } } } }))
    expect(sent(dt)).toEqual([{ holderId: 'c1', dataItemId: 'd1', values: { [UNLOADED]: null } }])
  })
})

describe('update of link values: when and where', () => {
  it('reads the shown values after every holder write and the attribute writes, and before orphans go', async () => {
    const { dt, log } = harness()
    await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [LEVEL]: 'low' } } } }))
    const read = log.indexOf('read link values')
    const lastWrite = Math.max(...log.map((entry, i) => (entry.startsWith('write ') ? i : -1)))
    expect(read).toBeGreaterThan(lastWrite)
    expect(read).toBeGreaterThan(log.indexOf('attribute write'))
    expect(read).toBeLessThan(log.indexOf('delete orphans'))
    expect(dt.dtLinkValues.getLinkValues).toHaveBeenCalledTimes(1)
  })

  it('gives a link this run added, and an item this run moved, their values in the same push', async () => {
    // d1 moves from c1 to c2, and a new component links d1 too; the platform held d1 on c1 with a value.
    const { dt } = harness({ shown: async () => [{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }] })
    await dt.updateModel(
      'M1',
      file({
        c1: { dataItemIds: [] },
        c2: { dataItemIds: ['d1'], dataItemLinkValues: { d1: { [LEVEL]: 'low' } } },
        extra: [component('cnew', { dataItemIds: ['d1'], dataItemLinkValues: { d1: { [LEVEL]: 'high' } } })],
      }),
    )
    expect(sent(dt)).toEqual([
      { holderId: 'CNEW', dataItemId: 'd1', values: { [LEVEL]: 'high' } },
      { holderId: 'c2', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
    ])
  })

  it('gives a nested boundary, and a boundary this run created, the values for the items their writes linked', async () => {
    const { dt } = harness()
    await dt.updateModel(
      'M1',
      file({
        b1: { dataItemIds: ['d2'], dataItemLinkValues: { d2: { [SIZE]: 5 }, d1: { [SIZE]: 6 } } },
        extraBoundaries: [{ id: 'bnew', name: 'New', dataItemIds: ['d1'], dataItemLinkValues: { d1: { [SIZE]: 7 } } }],
      }),
    )
    expect(sent(dt)).toEqual([
      { holderId: 'b1', dataItemId: 'd2', values: { [SIZE]: 5 } },
      { holderId: 'BNEW', dataItemId: 'd1', values: { [SIZE]: 7 } },
    ])
  })

  it("sends the default boundary's values under the platform's id for it", async () => {
    const { dt } = harness()
    await dt.updateModel('M1', file({ root: { dataItemLinkValues: { d2: { [SIZE]: 1 } } } }))
    expect(sent(dt)).toEqual([{ holderId: 'SB0', dataItemId: 'd2', values: { [SIZE]: 1 } }])
  })

  it('reads nothing for a file without link values', async () => {
    const { dt } = harness()
    const result = await dt.updateModel('M1', file())
    expect(dt.dtLinkValues.getLinkValues).not.toHaveBeenCalled()
    expect(dt.dtLinkValues.getLinkFieldContributions).not.toHaveBeenCalled()
    expect(result.linkValues).toBeUndefined()
  })
})

describe('update of link values: outcomes', () => {
  it('reports a refused link as a warning and keeps the update a success', async () => {
    const { dt } = harness({
      setLinkValues: () => ({ written: 0, refused: [{ index: 0, holderId: 'c1', dataItemId: 'd1', code: 'NO_LINK', keys: [] }], unsent: [] }),
    })
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [LEVEL]: 'low' } } } }))
    expect(result.success).toBe(true)
    expect(result.warnings.some((w: string) => w.includes('NO_LINK') && w.includes('"c1"'))).toBe(true)
    expect(result.linkValues).toEqual({ planned: 1, written: 0, refused: 1, dropped: 0, skipped: 0, unsent: 0 })
  })

  it('fails the update for unsent links, and finishes the rest of it', async () => {
    const { dt, log } = harness({ setLinkValues: () => ({ written: 0, refused: [], unsent: [0] }) })
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [LEVEL]: 'low' } } } }))
    expect(result.success).toBe(false)
    expect(result.errors).toEqual([expect.objectContaining({ step: 'link_values' })])
    expect(log).toContain('delete orphans')
    expect(result.model).toEqual({ id: 'M1' })
    expect(result.linkValues).toMatchObject({ planned: 1, unsent: 1 })
  })

  it.each([
    ['a value', 'low'],
    ['a clear', null],
    ['an emptied text', ''],
    ['a value for a key no loaded module declares', 'x'],
  ])('fails the update when the shown values cannot be read, sending nothing, for %s', async (_name, value) => {
    const { dt } = harness({ shown: async () => Promise.reject(new Error('down')) })
    const key = value === 'x' ? UNLOADED : LEVEL
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d1: { [key]: value } } } }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.success).toBe(false)
    expect(result.errors).toEqual([expect.objectContaining({ step: 'link_values' })])
    expect(result.linkValues).toMatchObject({ planned: 1, unsent: 1, dropped: 0 })
  })

  it('skips the values for an item the holder does not link, and counts them', async () => {
    const { dt } = harness()
    const result = await dt.updateModel('M1', file({ c1: { dataItemLinkValues: { d2: { [LEVEL]: 'low' } } } }))
    expect(dt.dtLinkValues.setLinkValues).not.toHaveBeenCalled()
    expect(result.linkValues).toMatchObject({ planned: 0, skipped: 1 })
    expect(result.warnings.some((w: string) => w.includes('"c1"') && w.includes('did not link'))).toBe(true)
  })
})
