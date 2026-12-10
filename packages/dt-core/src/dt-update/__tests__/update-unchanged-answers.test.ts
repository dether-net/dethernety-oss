/**
 * `unchangedAnswers`: the existing elements it names keep their node update and class binding, and only their
 * answers are not written again. Without it, every element with a class gets its answers written, as before; an
 * element the update creates is written whatever the set holds.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DtUpdate } from '../dt-update.js'
import { DtUpdateSplit } from '../dt-update-split.js'
import { GET_CONTROLS } from '../../dt-control/dt-control-gql.js'

/** An Apollo client that serves an empty control catalog and refuses everything else (the writers are stubbed). */
const client = () => ({
  query: vi.fn(async ({ query }: any) => {
    if (query !== GET_CONTROLS) throw new Error('unexpected query')
    return { data: { controls: [] } }
  }),
  mutate: vi.fn(async () => {
    throw new Error('mutation refused by the test double')
  }),
})

/** The platform model: root SB0 holding c1, boundary b1 holding c2, flow f1, data item d1. */
const existing = () => ({
  id: 'M1', name: 'M', modules: [], controls: [],
  defaultBoundary: {
    id: 'SB0',
    allDescendantComponents: [{ id: 'c1' }, { id: 'c2' }],
    allDescendantBoundaries: [{ id: 'b1' }],
    allDescendantDataFlows: [{ id: 'f1' }],
  },
  dataItems: [{ id: 'd1' }],
})

/** The update: every existing element with a class and answers, and a new component (cNew) with both. */
const update = () => ({
  name: 'M',
  defaultBoundary: {
    id: 'SB0', name: 'root',
    components: [
      { id: 'c1', name: 'API', type: 'PROCESS', classData: { id: 'cls-api' }, attributes: { auth: 'oidc' } },
      { id: 'cNew', name: 'Cache', type: 'STORE', classData: { id: 'cls-cache' }, attributes: { tls: true } },
    ],
    boundaries: [{
      id: 'b1', name: 'DMZ', classData: { id: 'cls-zone' }, attributes: { exposed: true },
      components: [{ id: 'c2', name: 'DB', type: 'STORE', classData: { id: 'cls-db' }, attributes: { encrypted: true } }],
    }],
  },
  dataFlows: [{ id: 'f1', name: 'q', source: { id: 'c1' }, target: { id: 'c2' }, classData: { id: 'cls-https' }, attributes: { mtls: false } }],
  dataItems: [{ id: 'd1', name: 'Token', classData: { id: 'cls-secret' }, attributes: { rotated: true } }],
})

function stubbed() {
  const dt = new DtUpdate(client() as any) as any
  const calls = {
    updateComponent: vi.fn(async ({ updatedNode }: any) => ({ id: updatedNode.id })),
    updateBoundaryNode: vi.fn(async ({ updatedNode }: any) => ({ id: updatedNode.id })),
    updateDataFlow: vi.fn(async ({ edge }: any) => ({ id: edge.id })),
    updateDataItem: vi.fn(async () => ({ residualOk: true })),
    changeElementBinding: vi.fn(async () => ({ success: true })),
    setAttributes: vi.fn(async () => ({ success: true, staleFlippedCount: 0, errorMessage: null })),
  }
  dt.dtModel.getModelData = vi.fn(async () => existing())
  dt.dtModel.getModel = vi.fn(async () => ({ id: 'M1' }))
  dt.dtModel.updateModel = vi.fn(async () => ({ id: 'M1' }))
  dt.dtComponent.createComponentNode = vi.fn(async () => ({ id: 'SC1' }))
  dt.dtComponent.updateComponent = calls.updateComponent
  dt.dtBoundary.updateBoundaryNode = calls.updateBoundaryNode
  dt.dtDataflow.updateDataFlow = calls.updateDataFlow
  dt.dtDataitem.updateDataItem = calls.updateDataItem
  dt.dtClass.changeElementBinding = calls.changeElementBinding
  dt.dtClass.setInstantiationAttributesWithStaleCount = calls.setAttributes
  return { dt, calls }
}

const written = (calls: ReturnType<typeof stubbed>['calls']) =>
  calls.setAttributes.mock.calls.map(([args]: any) => args.componentId).sort()

/** Every call but the attribute writes, as sent. */
const otherWrites = (calls: ReturnType<typeof stubbed>['calls']) => ({
  updateComponent: calls.updateComponent.mock.calls,
  updateBoundaryNode: calls.updateBoundaryNode.mock.calls,
  updateDataFlow: calls.updateDataFlow.mock.calls,
  updateDataItem: calls.updateDataItem.mock.calls,
  changeElementBinding: calls.changeElementBinding.mock.calls,
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('DtUpdate — unchangedAnswers', () => {
  it('without it, writes the answers of every element with a class, the new one included', async () => {
    const { dt, calls } = stubbed()
    const result = await dt.updateModel('M1', update(), { deleteOrphaned: false })
    expect(result.errors).toEqual([])
    expect(written(calls)).toEqual(['SC1', 'b1', 'c1', 'c2', 'd1', 'f1'])
  })

  it('skips only the answers of the existing elements it names; their node updates and bindings are sent as before', async () => {
    const plain = stubbed()
    await plain.dt.updateModel('M1', update(), { deleteOrphaned: false })

    const { dt, calls } = stubbed()
    const result = await dt.updateModel('M1', update(), { deleteOrphaned: false, unchangedAnswers: new Set(['c1', 'b1', 'f1', 'd1']) })

    expect(result.errors).toEqual([])
    expect(written(calls)).toEqual(['SC1', 'c2'])
    expect(otherWrites(calls)).toEqual(otherWrites(plain.calls))
    // c1, c2, b1 and f1 (a data item binds through its own update; the created part at its creation).
    expect(calls.changeElementBinding).toHaveBeenCalledTimes(4)
  })

  it('writes a created element\'s answers even when the set names it', async () => {
    const { dt, calls } = stubbed()
    await dt.updateModel('M1', update(), { deleteOrphaned: false, unchangedAnswers: new Set(['cNew', 'c1', 'c2', 'b1', 'f1', 'd1']) })
    expect(written(calls)).toEqual(['SC1'])
  })

  it('applies to one update only', async () => {
    const { dt, calls } = stubbed()
    await dt.updateModel('M1', update(), { deleteOrphaned: false, unchangedAnswers: new Set(['c1', 'c2', 'b1', 'f1', 'd1']) })
    calls.setAttributes.mockClear()
    await dt.updateModel('M1', update(), { deleteOrphaned: false })
    expect(written(calls)).toEqual(['SC1', 'b1', 'c1', 'c2', 'd1', 'f1'])
  })

  it('passes through DtUpdateSplit', async () => {
    const dt = new DtUpdateSplit(client() as any) as any
    const run = vi.spyOn(dt.dtUpdate, 'updateModel').mockResolvedValue({ success: true, errors: [], warnings: [], stats: { created: 0, updated: 0, deleted: 0 } })
    const unchangedAnswers = new Set(['c1'])
    const split = {
      manifest: { schemaVersion: '2.0.0', format: 'split', model: { id: 'M1', name: 'M' }, modules: [], exportedAt: 'x' },
      structure: { defaultBoundary: { id: 'SB0', name: 'root', components: [{ id: 'c1', name: 'API', type: 'PROCESS' }], boundaries: [] } },
      dataFlows: [], dataItems: [], attributes: {},
    }
    await dt.updateFromSplitModel('M1', split, { validateBeforeUpdate: false, unchangedAnswers })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][2]).toMatchObject({ unchangedAnswers })
  })
})
