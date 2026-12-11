/**
 * The values on holder links survive monolithic to split and back, on every holder kind, and data flows get none.
 */

import { describe, it, expect } from 'vitest'
import { monolithicToSplit, splitToMonolithic, type MonolithicModel } from '../model.schema.js'

const LEVEL = 'dtx_example_level'

const model = (): MonolithicModel => ({
  id: 'm1',
  name: 'M',
  defaultBoundary: {
    id: 'b0',
    name: 'root',
    dataItemIds: ['d1'],
    dataItemLinkValues: { d1: { [LEVEL]: 'low' } },
    components: [
      { id: 'c0', name: 'C0', type: 'PROCESS', positionX: 0, positionY: 0, dataItemIds: ['d1'], dataItemLinkValues: { d1: { [LEVEL]: 3 } } },
    ],
    boundaries: [
      {
        id: 'b1',
        name: 'B1',
        dataItemIds: ['d1'],
        dataItemLinkValues: { d1: { [LEVEL]: null } },
        components: [
          { id: 'c1', name: 'C1', type: 'STORE', positionX: 0, positionY: 0, dataItemIds: ['d1'], dataItemLinkValues: { d1: { [LEVEL]: true } } },
        ],
      },
    ],
  },
  dataFlows: [{ id: 'f1', name: 'F', source: { id: 'c0' }, target: { id: 'c1' }, dataItemIds: ['d1'] }],
  dataItems: [{ id: 'd1', name: 'D1' }],
})

describe('link values through the split format', () => {
  it('lands in the structure on the default boundary, a nested boundary and the components of each', () => {
    const split = monolithicToSplit(model())
    const root = split.structure.defaultBoundary
    expect(root.dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low' } })
    expect(root.components![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: 3 } })
    expect(root.boundaries![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: null } })
    expect(root.boundaries![0].components![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: true } })
    expect(JSON.stringify(split.dataFlows)).not.toContain('dataItemLinkValues')
  })

  it('comes back unchanged, and adds nothing to data flows', () => {
    const back = splitToMonolithic(monolithicToSplit(model()))
    const root = back.defaultBoundary
    expect(root.dataItemLinkValues).toEqual({ d1: { [LEVEL]: 'low' } })
    expect(root.components![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: 3 } })
    expect(root.boundaries![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: null } })
    expect(root.boundaries![0].components![0].dataItemLinkValues).toEqual({ d1: { [LEVEL]: true } })
    expect(JSON.stringify(back.dataFlows)).not.toContain('dataItemLinkValues')
  })
})
