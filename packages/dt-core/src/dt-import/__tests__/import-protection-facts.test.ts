/**
 * Import writes the file's protection facts on the data items it created, before any holding exists, through the
 * platform's own mutation, and reconciles the model's held-data findings after the link values. A refused or failed
 * write, and a failed reconcile, are warnings: the import goes on.
 */

import { describe, it, expect, vi } from 'vitest'
import { DtImport } from '../dt-import.js'

const ok = { success: true, errorCode: null, errorMessage: null }
const counts = { pairsEvaluated: 2, findingsWritten: 1, findingsDeleted: 0 }

interface Options {
  facts?: (input: any) => Promise<unknown>
  reconcile?: () => Promise<unknown>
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
  dt.processHierarchy = vi.fn().mockResolvedValue(undefined)
  dt.createDataFlows = vi.fn(async (flows: any[]) => {
    for (const flow of flows) dt.idMapping.set(flow.id, flow.id.toUpperCase())
  })
  dt.associateDataItemsWithElements = vi.fn(async () => {
    order.push('holdings')
  })
  dt.processControlAssociations = vi.fn().mockResolvedValue(undefined)
  dt.associateConduitsWithBoundaries = vi.fn().mockResolvedValue(undefined)
  dt.writeLinkValues = vi.fn(async () => {
    order.push('link values')
  })
  dt.dtDataitem.setDataProtectionFacts = vi.fn(async (input: any) => {
    order.push(`item ${input.dataItemId}`)
    return (options.facts ?? (async () => ok))(input)
  })
  dt.dtLinkValues.reconcileHeldFindings = vi.fn(async (modelId: string) => {
    order.push(`reconcile ${modelId}`)
    return (options.reconcile ?? (async () => counts))()
  })
  return { dt, order }
}

const file = () => ({
  name: 'M',
  dataItems: [
    { id: 'd1', name: 'Cards', secrecy_period: 'up_to_5y' },
    { id: 'd2', name: 'Deal', secrecy_period: 'up_to_1y', secret_until: 2050 },
    { id: 'd3', name: 'Plain' },
    { id: 'd4', name: 'Bad', secret_until: 1800 },
  ],
  dataFlows: [
    { id: 'f1', name: 'Q', source: { id: 'b0' }, target: { id: 'b0' } },
    { id: 'f2', name: 'R', source: { id: 'b0' }, target: { id: 'b0' } },
  ],
  defaultBoundary: { id: 'b0', name: 'root' },
})

describe('import of the protection facts', () => {
  it('writes the recorded facts on the created items, before any holding exists, the year winning', async () => {
    const { dt, order } = harness()
    const result = await dt.importModel(file())
    expect(result.success).toBe(true)
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([
      { dataItemId: 'D1', secrecyPeriod: 'up_to_5y' },
      { dataItemId: 'D2', secretUntil: 2050 },
    ])
    expect(order.indexOf('holdings')).toBeGreaterThan(order.indexOf('item D2'))
  })

  it('reconciles the model after the link values and returns what the reconcile did', async () => {
    const { dt, order } = harness()
    const result = await dt.importModel(file())
    expect(order.slice(-2)).toEqual(['link values', 'reconcile M1'])
    expect(result.reconcile).toEqual(counts)
  })

  it('reports a failed reconcile as a warning, and still answers the import', async () => {
    const { dt } = harness({ reconcile: async () => Promise.reject(new Error('down')) })
    const result = await dt.importModel(file())
    expect(result.success).toBe(true)
    expect(result.reconcile).toBeUndefined()
    expect(result.warnings.some((w: string) => /reconcil/i.test(w))).toBe(true)
  })

  it('reports a refused or failed fact write as a warning naming the element, never the value, and goes on', async () => {
    const { dt } = harness({
      facts: async (input: any) =>
        input.dataItemId === 'D1' ? { success: false, errorCode: 'OUT_OF_RANGE', errorMessage: 'no' } : Promise.reject(new Error('network')),
    })
    const result = await dt.importModel(file())
    expect(result.success).toBe(true)
    const facts = result.warnings.filter((w: string) => w.includes('protection fact'))
    expect(facts.some((w: string) => w.includes('d1'))).toBe(true)
    expect(facts.some((w: string) => w.includes('d2'))).toBe(true)
    expect(facts.join('\n')).not.toMatch(/up_to_5y|2050/)
    expect(dt.dtLinkValues.reconcileHeldFindings).toHaveBeenCalled()
  })

  it('reads an explicit null as a clear: a new item has none to make, so nothing is sent and nothing warned', async () => {
    const { dt } = harness()
    const result = await dt.importModel({
      name: 'M',
      dataItems: [{ id: 'd1', name: 'Cards', secrecy_period: null, secret_until: null }],
      defaultBoundary: { id: 'b0', name: 'root' },
    })
    expect(result.success).toBe(true)
    expect(dt.dtDataitem.setDataProtectionFacts).not.toHaveBeenCalled()
    expect(result.warnings.filter((w: string) => /secrecy_period|secret_until|protection fact/.test(w))).toEqual([])
  })

  it('warns once about each bad fact in the file, from the validation, and does not send it', async () => {
    const { dt } = harness()
    const result = await dt.importModel(file())
    expect(result.warnings.filter((w: string) => w.includes('d4'))).toHaveLength(1)
    expect(result.warnings.filter((w: string) => w.includes('d2') && w.includes('year'))).toHaveLength(1)
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0].dataItemId)).not.toContain('D4')
  })
})
