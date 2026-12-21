/**
 * Export carries the values on holder links: the shown value per key, beside dataItemIds, and nothing else the
 * platform keeps about them. The whole export chain runs here with its reads stubbed.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { DtExport } from '../dt-export.js'
import { DtExportSplit } from '../dt-export-split.js'
import { splitToMonolithic } from '../../schemas/model.schema.js'

const LEVEL = 'dtx_example_level'
const SIZE = 'dtx_example_size'
const NOTE = 'dtx_example_note'
const UNLOADED = 'dtx_unloaded_flag'

const modelData = () => ({
  id: 'm1',
  name: 'M',
  description: '',
  dataItems: [{ id: 'd1', name: 'D1' }, { id: 'd2', name: 'D2' }, { id: 'd3', name: 'D3' }],
  defaultBoundary: {
    id: 'b0',
    name: 'root',
    dataItems: [{ id: 'd3' }],
    allDescendantBoundaries: [{ id: 'b1', name: 'B1', parentBoundary: { id: 'b0' }, dataItems: [{ id: 'd1' }] }],
    allDescendantComponents: [
      { id: 'c1', name: 'C1', type: 'PROCESS', parentBoundary: { id: 'b1' }, dataItems: [{ id: 'd1' }, { id: 'd2' }] },
    ],
    allDescendantDataFlows: [{ id: 'f1', name: 'F1', source: { id: 'c1' }, target: { id: 'c1' }, dataItems: [{ id: 'd1' }] }],
  },
})

const link = (holderId: string, dataItemId: string, values: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  holderId,
  dataItemId,
  values,
  recordedAt: Object.fromEntries(Object.keys(values).map((k) => [k, '2026-01-01T00:00:00.000Z'])),
  conflicts: {},
  edgeCount: 1,
  ...extra,
})

const shownLinks = () => [
  // A conflicted pair: the platform shows the weaker value and keeps the disagreement to itself.
  link('c1', 'd1', { [LEVEL]: 'low' }, { conflicts: { [LEVEL]: { values: ['low', 'high'] } }, edgeCount: 2 }),
  link('c1', 'd2', {}),
  link('c1', 'd9', { [LEVEL]: 'low' }),
  link('b1', 'd1', { [SIZE]: 3 }),
  link('b0', 'd3', { [NOTE]: 'kept', [UNLOADED]: true }),
]

function exporter(getLinkValues: () => Promise<unknown>, contributions: () => Promise<unknown> = async () => []) {
  const dt = new DtExport({} as any) as any
  dt.dtLinkValues.getLinkFieldContributions = vi.fn(contributions)
  dt.dtModel.getModelData = vi.fn().mockResolvedValue(modelData())
  dt.dtClass.getComponentClass = vi.fn().mockResolvedValue(null)
  dt.dtClass.getBoundaryClass = vi.fn().mockResolvedValue(null)
  dt.dtClass.getDataFlowClass = vi.fn().mockResolvedValue(null)
  dt.dtComponent.getComponentRepresentedModel = vi.fn().mockResolvedValue(null)
  dt.dtBoundary.getBoundaryRepresentedModel = vi.fn().mockResolvedValue(null)
  dt.dtLinkValues.getLinkValues = vi.fn(getLinkValues)
  return dt
}

const splitExporter = (dt: any) => {
  const split = new DtExportSplit({} as any) as any
  split.dtExport = dt
  return split as DtExportSplit
}

afterEach(() => vi.restoreAllMocks())

describe('export of link values', () => {
  it('puts the shown values beside dataItemIds on boundaries and components, for items with values only', async () => {
    const dt = exporter(async () => shownLinks())
    const exported = await dt.exportModel('m1')
    expect(dt.dtLinkValues.getLinkValues).toHaveBeenCalledTimes(1)
    expect(dt.dtLinkValues.getLinkValues).toHaveBeenCalledWith('m1')

    const root = exported.defaultBoundary
    const nested = root.boundaries[0]
    const component = nested.components[0]
    expect(root.dataItemLinkValues).toEqual({ d3: { [NOTE]: 'kept', [UNLOADED]: true } })
    expect(nested.dataItemLinkValues).toEqual({ d1: { [SIZE]: 3 } })
    expect(component.dataItemIds).toEqual(['d1', 'd2'])
    expect(component.dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low' } })
    expect(typeof nested.dataItemLinkValues.d1[SIZE]).toBe('number')
    expect(exported.dataFlows[0].dataItemLinkValues).toBeUndefined()
    expect(exported.linkValuesOmitted).toBeUndefined()
  })

  it('keeps when a value was recorded, the disagreements and the edge counts out of the export', async () => {
    const text = JSON.stringify(await exporter(async () => shownLinks()).exportModel('m1'))
    for (const word of ['recordedAt', 'conflicts', 'edgeCount', 'high', '2026-01-01']) expect(text).not.toContain(word)
  })

  it('exports without values, and says so, when the platform cannot give them', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const exported = await exporter(async () => Promise.reject(new Error('unknown field'))).exportModel('m1')
    expect(JSON.stringify(exported)).not.toContain('dataItemLinkValues')
    expect(exported.linkValuesOmitted).toBe(true)
    expect(exported.defaultBoundary.boundaries[0].dataItemIds).toEqual(['d1'])
    expect(warn).toHaveBeenCalled()
  })

  it('writes no field when no link has a value', async () => {
    const exported = await exporter(async () => [link('c1', 'd1', {})]).exportModel('m1')
    expect(JSON.stringify(exported)).not.toContain('dataItemLinkValues')
    expect(exported.linkValuesOmitted).toBeUndefined()
  })

})

describe('export of hidden link values', () => {
  const DETAIL = 'dtx_example_detail'
  const example = { prefix: 'example', contribution: { properties: { [LEVEL]: {}, [DETAIL]: {} }, showWhen: { [DETAIL]: { key: LEVEL, equals: ['high'] } } } }

  it("leaves out a module's value that its show rule hides: the platform would refuse it on import", async () => {
    const exported = await exporter(async () => [link('c1', 'd1', { [LEVEL]: 'low', [DETAIL]: 'stale' })], async () => [example]).exportModel('m1')
    expect(exported.defaultBoundary.boundaries[0].components[0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low' } })
  })

})

describe('split export of link values', () => {
  it('keeps the values on every holder kind through the split files and back', async () => {
    const split = await splitExporter(exporter(async () => shownLinks())).exportModelToSplit('m1')
    const root = split.structure.defaultBoundary
    expect(root.dataItemLinkValues).toEqual({ d3: { [NOTE]: 'kept', [UNLOADED]: true } })
    expect(root.boundaries![0].dataItemLinkValues).toEqual({ d1: { [SIZE]: 3 } })
    expect(root.boundaries![0].components![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low' } })
    expect(JSON.stringify(split.dataFlows)).not.toContain('dataItemLinkValues')
    expect(split.linkValuesOmitted).toBeUndefined()

    const mono = splitToMonolithic(split)
    expect(mono.defaultBoundary.dataItemLinkValues).toEqual({ d3: { [NOTE]: 'kept', [UNLOADED]: true } })
    expect(mono.defaultBoundary.boundaries![0].dataItemLinkValues).toEqual({ d1: { [SIZE]: 3 } })
    expect(mono.defaultBoundary.boundaries![0].components![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low' } })
  })

  it('carries the omitted signal beside the files, in none of them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const split = await splitExporter(exporter(async () => Promise.reject(new Error('unknown field')))).exportModelToSplit('m1')
    expect(split.linkValuesOmitted).toBe(true)
    const files = JSON.stringify([split.manifest, split.structure, split.dataFlows, split.dataItems, split.attributes])
    expect(files).not.toContain('linkValuesOmitted')
  })
})
