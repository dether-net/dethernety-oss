/**
 * An export never writes an element without the class it has: a class that could not be read stops the export and
 * names the element. An element without a class, and one whose class's module is not loaded (its class still reads,
 * with an empty template), export as before.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { DtExport } from '../dt-export.js'

const modelData = () => ({
  id: 'm1',
  name: 'M',
  description: '',
  dataItems: [{ id: 'd1', name: 'D1', dataClass: { id: 'k-data' } }],
  defaultBoundary: {
    id: 'b0',
    name: 'root',
    dataItems: [],
    allDescendantBoundaries: [{ id: 'b1', name: 'B1', parentBoundary: { id: 'b0' }, dataItems: [] }],
    allDescendantComponents: [{ id: 'c1', name: 'C1', type: 'PROCESS', parentBoundary: { id: 'b1' }, dataItems: [] }],
    allDescendantDataFlows: [{ id: 'f1', name: 'F1', source: { id: 'c1' }, target: { id: 'c1' }, dataItems: [] }],
  },
})

const down = () => Promise.reject(new Error('network down'))

function exporter(reads: Partial<Record<'component' | 'boundary' | 'flow' | 'data', () => Promise<unknown>>> = {}) {
  const dt = new DtExport({} as any) as any
  dt.dtModel.getModelData = vi.fn().mockResolvedValue(modelData())
  dt.dtLinkValues.getLinkValues = vi.fn().mockResolvedValue([])
  dt.dtLinkValues.getLinkFieldContributions = vi.fn().mockResolvedValue([])
  dt.dtClass.getComponentClass = vi.fn(reads.component ?? (async () => undefined))
  dt.dtClass.getBoundaryClass = vi.fn(reads.boundary ?? (async () => undefined))
  dt.dtClass.getDataFlowClass = vi.fn(reads.flow ?? (async () => undefined))
  dt.dtClass.getDataClass = vi.fn(reads.data ?? (async () => undefined))
  dt.dtClass.getAttributesFromClassRelationship = vi.fn().mockResolvedValue({})
  dt.dtComponent.getComponentRepresentedModel = vi.fn().mockResolvedValue(null)
  dt.dtBoundary.getBoundaryRepresentedModel = vi.fn().mockResolvedValue(null)
  return dt
}

afterEach(() => vi.restoreAllMocks())

describe('an export whose class read fails', () => {
  it.each([
    ['a component inside a nested boundary', { component: down }, "The class of component 'C1' (c1) could not be read: network down"],
    ['a boundary', { boundary: down }, "The class of boundary 'root' (b0) could not be read: network down"],
    ['a data flow', { flow: down }, "The class of data flow 'F1' (f1) could not be read: network down"],
    ['a data item', { data: down }, "The class of data item 'D1' (d1) could not be read: network down"],
  ])('stops for %s, naming it, rather than writing it without its class', async (_label, reads, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(exporter(reads).exportModel('m1')).rejects.toThrow(message)
  })

  it("stops when an element's answers to its class's questions cannot be read, rather than writing it without them", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const dt = exporter({ flow: async () => ({ id: 'k-flow', name: 'Flow', template: {} }) })
    dt.dtClass.getAttributesFromClassRelationship = vi.fn(down)
    await expect(dt.exportModel('m1')).rejects.toThrow("The class answers of data flow 'F1' (f1) could not be read: network down")
  })
})

describe('an export whose classes read', () => {
  it('writes an element without a class without one', async () => {
    const exported = await exporter().exportModel('m1')
    const component = exported.defaultBoundary.boundaries[0].components[0]
    expect(component.classData).toBeUndefined()
    expect(exported.dataFlows[0].classData).toBeUndefined()
  })

  it("writes a class whose module is not loaded with its identity: it reads with an empty template", async () => {
    const unloaded = { id: 'k-flow', name: 'Gone Flow', template: {}, module: { id: 'mod-x', name: 'unloaded-module' } }
    const exported = await exporter({ flow: async () => unloaded }).exportModel('m1')
    expect(exported.dataFlows[0].classData).toEqual({ id: 'k-flow', name: 'Gone Flow', module: { id: 'mod-x', name: 'unloaded-module' } })
  })
})
