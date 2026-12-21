/**
 * An update syncs the file's protection facts with the platform's: a fact the file leaves out is cleared, a fact the
 * file gives is set, and an item whose facts already match is not written at all. The model's held-data findings
 * are reconciled last, after the orphans go; a failed reconcile is a warning.
 */

import { describe, it, expect, vi } from 'vitest'
import { DtUpdate } from '../dt-update.js'

const ok = { success: true, errorCode: null, errorMessage: null }
const counts = { pairsEvaluated: 1, findingsWritten: 0, findingsDeleted: 1 }

/** On the platform: d1 records a period, d2 a year, d3 nothing. */
const platformModel = () => ({
  id: 'M1',
  name: 'M',
  modules: [],
  defaultBoundary: {
    id: 'SB0',
    name: 'root',
    dataItems: [],
    allDescendantComponents: [],
    allDescendantBoundaries: [],
    allDescendantDataFlows: [],
  },
  dataItems: [
    { id: 'd1', name: 'D1', secrecyPeriod: 'up_to_5y', secretUntil: null },
    { id: 'd2', name: 'D2', secrecyPeriod: null, secretUntil: 2040 },
    { id: 'd3', name: 'D3', secrecyPeriod: null, secretUntil: null },
  ],
})

function harness(options: { reconcile?: () => Promise<unknown> } = {}) {
  const dt = new DtUpdate({} as any) as any
  const log: string[] = []
  dt.dtModel.getModelData = vi.fn(async () => platformModel())
  dt.dtModel.getModel = vi.fn(async () => ({ id: 'M1' }))
  dt.resolveClasses = vi.fn(async (json: any) => json)
  dt.updateModelProperties = vi.fn(async () => undefined)
  dt.updateDataItems = vi.fn(async (items: any[]) => {
    for (const item of items) dt.idMapping.set(item.id, item.id === 'dnew' ? 'DNEW' : item.id)
  })
  dt.updateDataFlows = vi.fn(async () => undefined)
  dt.associateConduitsWithBoundaries = vi.fn(async () => undefined)
  dt.dtBoundary.updateBoundaryNode = vi.fn(async ({ updatedNode }: any) => ({ id: updatedNode.id, dataItems: [] }))
  dt.writeLinkValues = vi.fn(async () => {
    log.push('link values')
  })
  dt.deleteOrphanedElements = vi.fn(async () => {
    log.push('delete orphans')
  })
  dt.dtDataitem.setDataProtectionFacts = vi.fn(async (input: any) => {
    log.push(`fact ${input.dataItemId}`)
    return ok
  })
  dt.dtLinkValues.reconcileHeldFindings = vi.fn(async (modelId: string) => {
    log.push(`reconcile ${modelId}`)
    return (options.reconcile ?? (async () => counts))()
  })
  return { dt, log }
}

const file = (dataItems: unknown[]) => ({
  id: 'M1',
  name: 'M',
  defaultBoundary: { id: 'SB0', name: 'root' },
  dataItems,
  dataFlows: [],
})

describe('update of the protection facts', () => {
  it('writes only the items whose facts differ, and clears a fact the file leaves out', async () => {
    const { dt } = harness()
    await dt.updateModel(
      'M1',
      file([
        { id: 'd1', name: 'D1', secrecy_period: 'up_to_5y' }, // the same: not written
        { id: 'd2', name: 'D2' }, // left out: cleared
        { id: 'd3', name: 'D3', secret_until: 2060 }, // new: set
        { id: 'dnew', name: 'New', secrecy_period: 'not_secret' }, // a new item: set
      ]),
      { deleteOrphaned: true },
    )
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([
      { dataItemId: 'd2', secrecyPeriod: null, secretUntil: null },
      { dataItemId: 'd3', secretUntil: 2060 },
      { dataItemId: 'DNEW', secrecyPeriod: 'not_secret' },
    ])
  })

  it('reads an explicit null as a clear: written where a fact is stored, with no warning', async () => {
    const { dt } = harness()
    const result = await dt.updateModel(
      'M1',
      file([
        { id: 'd1', name: 'D1', secrecy_period: null, secret_until: null },
        { id: 'd3', name: 'D3', secrecy_period: null },
      ]),
      {},
    )
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([
      { dataItemId: 'd1', secrecyPeriod: null, secretUntil: null },
    ])
    expect(result.warnings.filter((w: string) => /secrecy_period|secret_until|protection fact/.test(w))).toEqual([])
  })

  it('keeps a stored fact the file gives a bad value for, and warns naming the element and field, never the value', async () => {
    const { dt } = harness()
    const result = await dt.updateModel(
      'M1',
      file([
        { id: 'd1', name: 'D1', secrecy_period: 'forever' }, // stored up_to_5y: kept
        { id: 'd2', name: 'D2', secret_until: 1800 }, // stored 2040: kept
      ]),
      {},
    )
    expect(dt.dtDataitem.setDataProtectionFacts).not.toHaveBeenCalled()
    const warned = result.warnings.filter((w: string) => /secrecy_period|secret_until/.test(w))
    expect(warned).toHaveLength(2)
    expect(warned.some((w: string) => w.includes('d1') && w.includes('secrecy_period'))).toBe(true)
    expect(warned.some((w: string) => w.includes('d2') && w.includes('secret_until'))).toBe(true)
    expect(warned.join('\n')).not.toMatch(/forever|1800/)
  })

  it('clears the other field of an item whose bad value is kept, when the file leaves that field out', async () => {
    const { dt } = harness()
    await dt.updateModel('M1', file([{ id: 'd2', name: 'D2', secrecy_period: 'forever' }]), {})
    // d2 stores a year and no period: the bad period keeps the period (none); the absent year clears
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([
      { dataItemId: 'd2', secrecyPeriod: null, secretUntil: null },
    ])
  })

  it('writes a valid period over a stored year when the file\'s year is bad, warning about the year', async () => {
    const { dt } = harness()
    const result = await dt.updateModel('M1', file([{ id: 'd2', name: 'D2', secrecy_period: 'up_to_1y', secret_until: 1800 }]), {})
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([{ dataItemId: 'd2', secrecyPeriod: 'up_to_1y' }])
    expect(result.warnings.filter((w: string) => w.includes('d2') && w.includes('secret_until'))).toHaveLength(1)
  })

  it('writes the year of an item that gives a period too, with one warning, the year winning', async () => {
    const { dt } = harness()
    const result = await dt.updateModel('M1', file([{ id: 'd1', name: 'D1', secrecy_period: 'up_to_1y', secret_until: 2050 }]), {})
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([{ dataItemId: 'd1', secretUntil: 2050 }])
    expect(result.warnings.filter((w: string) => w.includes('d1') && w.includes('secrecy_period'))).toHaveLength(1)
  })

  it('sends a period that replaces a stored year as the period, which clears the year', async () => {
    const { dt } = harness()
    await dt.updateModel('M1', file([{ id: 'd2', name: 'D2', secrecy_period: 'up_to_1y' }]), {})
    expect(dt.dtDataitem.setDataProtectionFacts.mock.calls.map((c: any[]) => c[0])).toEqual([{ dataItemId: 'd2', secrecyPeriod: 'up_to_1y' }])
  })

  it('writes the facts before the link values, and reconciles after them and the orphans, returning what it did', async () => {
    const { dt, log } = harness()
    const result = await dt.updateModel('M1', file([{ id: 'd3', name: 'D3', secret_until: 2060 }]), { deleteOrphaned: true })
    expect(log).toEqual(['fact d3', 'link values', 'delete orphans', 'reconcile M1'])
    expect(result.reconcile).toEqual(counts)
  })

  it('reports a failed reconcile as a warning, and still answers the update', async () => {
    const { dt } = harness({ reconcile: async () => Promise.reject(new Error('down')) })
    const result = await dt.updateModel('M1', file([]), {})
    expect(result.errors).toEqual([])
    expect(result.success).toBe(true)
    expect(result.reconcile).toBeUndefined()
    expect(result.warnings.some((w: string) => /reconcil/i.test(w))).toBe(true)
  })

  it('reports a refused fact write as a warning naming the element, never the value', async () => {
    const { dt } = harness()
    dt.dtDataitem.setDataProtectionFacts = vi.fn(async () => ({ success: false, errorCode: 'NOT_FOUND', errorMessage: 'gone' }))
    const result = await dt.updateModel('M1', file([{ id: 'd3', name: 'D3', secret_until: 2060 }]), {})
    const facts = result.warnings.filter((w: string) => w.includes('protection fact'))
    expect(facts).toHaveLength(1)
    expect(facts[0]).toContain('d3')
    expect(facts[0]).not.toContain('2060')
  })
})
