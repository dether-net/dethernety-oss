/**
 * The re-export's id remap moves the data item ids a holder's link values name with the holder's data item list.
 */

import { describe, it, expect } from 'vitest'
import type { SplitModel } from '@dethernety/dt-core'
import { remapSplit } from '../merge.js'

const level = { dtx_example_level: 'high' }

function split(): SplitModel {
  return {
    manifest: { schemaVersion: '2.0.0', format: 'split', model: { id: 'm', name: 'M', defaultBoundaryId: 'root' }, modules: [] },
    structure: {
      defaultBoundary: {
        id: 'root',
        name: 'root',
        dataItemIds: ['cards'],
        dataItemLinkValues: { cards: level },
        boundaries: [{ id: 'edge', name: 'edge', dataItemIds: ['cards'], dataItemLinkValues: { cards: level } }],
        components: [{ id: 'api', name: 'api', type: 'PROCESS', positionX: 0, positionY: 0, dataItemIds: ['cards', 'kept'], dataItemLinkValues: { cards: level, kept: level } }],
      },
    },
    dataFlows: [],
    dataItems: [{ id: 'cards', name: 'Cards' }, { id: 'kept', name: 'Kept' }],
    attributes: {},
  } as unknown as SplitModel
}

describe('remapSplit and holder link values', () => {
  it('moves the data item ids the link values name, on every holder', () => {
    const out = remapSplit(split(), new Map([['cards', 'p-cards'], ['api', 'p-api']])) as any
    const root = out.structure.defaultBoundary
    expect(root.dataItemLinkValues).toEqual({ 'p-cards': level })
    expect(root.boundaries[0].dataItemLinkValues).toEqual({ 'p-cards': level })
    expect(root.components[0].id).toBe('p-api')
    expect(root.components[0].dataItemIds).toEqual(['p-cards', 'kept'])
    expect(root.components[0].dataItemLinkValues).toEqual({ 'p-cards': level, kept: level })
  })

  it('leaves a holder without link values, and link values that are not an object, as they are', () => {
    const s = split() as any
    s.structure.defaultBoundary.dataItemLinkValues = 'not an object'
    delete s.structure.defaultBoundary.boundaries[0].dataItemLinkValues
    const out = remapSplit(s, new Map([['cards', 'p-cards']])) as any
    expect(out.structure.defaultBoundary.dataItemLinkValues).toBe('not an object')
    expect(out.structure.defaultBoundary.boundaries[0]).not.toHaveProperty('dataItemLinkValues')
  })
})
