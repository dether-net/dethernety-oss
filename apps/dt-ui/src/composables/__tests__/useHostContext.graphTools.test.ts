// @vitest-environment happy-dom
/**
 * useHostContext — the graph-tools accessor module bundles read reach, routes and choke points through. It is
 * dt-core's DtGraphTools over the host's one authenticated Apollo client, like the other dt-core accessors.
 */
import { describe, it, expect, vi } from 'vitest'

// vi.mock factories are hoisted above the imports, so what they share is hoisted too.
const { client, built } = vi.hoisted(() => ({ client: { shared: 'apollo' }, built: [] as unknown[] }))

vi.mock('vue-router', () => ({ useRouter: () => ({}), useRoute: () => ({}) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => ({}) }))
vi.mock('@/stores/dispositionDialogStore', () => ({ useDispositionDialogStore: () => ({}) }))
vi.mock('@/stores/issueEditorStore', () => ({ useIssueEditorStore: () => ({}) }))
vi.mock('@/stores/riskDialogStore', () => ({ useRiskDialogStore: () => ({}) }))
vi.mock('@/stores/mitreDialogStore', () => ({ useMitreDialogStore: () => ({}) }))
vi.mock('@/stores/classifyDataItemStore', () => ({ useClassifyDataItemStore: () => ({}) }))
vi.mock('@/services/ComponentRegistry', () => ({ componentRegistry: {} }))
vi.mock('@/utils/dataFlowUtils', () => ({ getPageDisplayName: () => '' }))
vi.mock('@/plugins/apolloClient', () => ({ default: client }))
vi.mock('@dethernety/dt-core', () => ({
  DtUtils: class {},
  DtModel: class {},
  DtClass: class {},
  DtMitreAttack: class {},
  DtGraphTools: class {
    constructor(readonly apolloClient: unknown) {
      built.push(apolloClient)
    }
  },
}))

import { DtGraphTools } from '@dethernety/dt-core'
import { useHostContext } from '../useHostContext'

describe('useHostContext graph tools', () => {
  it('hands module bundles a DtGraphTools over the shared Apollo client', () => {
    const { utils } = useHostContext()
    expect(utils.dtGraphTools).toBeInstanceOf(DtGraphTools)
    expect(built).toEqual([client])
  })
})
