// @vitest-environment happy-dom
/**
 * A module's supersede of a finding about held data, through the real chain: the host's `supersedeFinding` reads the
 * finding (`flowStore.getExposure`), and the flow store hands it to dt-core's `executeSupersedeFlow`, which refuses it
 * before anything is read, created or disposed. Only the client is mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const ex = vi.hoisted(() => ({
  getExposure: vi.fn(),
  getExposureTechniqueLinks: vi.fn(),
  createExposure: vi.fn(),
  setExposureContent: vi.fn(),
  disposeExposure: vi.fn(),
}))

vi.mock('@dethernety/dt-core', async () => {
  const harness = await (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock()
  const actual = await vi.importActual<typeof import('@dethernety/dt-core')>('@dethernety/dt-core')
  return {
    ...harness,
    executeSupersedeFlow: actual.executeSupersedeFlow,
    DtGraphTools: class {},
    DtExposure: class {
      getExposures = vi.fn().mockResolvedValue([])
      getExposure = ex.getExposure
      getExposureTechniqueLinks = ex.getExposureTechniqueLinks
      createExposure = ex.createExposure
      setExposureContent = ex.setExposureContent
      disposeExposure = ex.disposeExposure
    },
  }
})
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ currentRoute: { value: { path: '/analysisresults', query: {} } }, push: vi.fn(), resolve: vi.fn() }),
  useRoute: () => ({ path: '/analysisresults', query: {} }),
}))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => ({}) }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => ({}) }))
vi.mock('@/services/ComponentRegistry', () => ({ componentRegistry: {} }))
vi.mock('@/utils/dataFlowUtils', () => ({ getPageDisplayName: () => 'Analysis Results' }))

import { useHostContext } from '../useHostContext'

const SYSTEM = { id: 'h1', name: 'Test: copy readable through the holder', type: 'weakness', description: 'x', score: 6.5 }

describe('a module\'s supersede of a finding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    ex.getExposureTechniqueLinks.mockResolvedValue({ exploitedBy: [], exploitedByAtlas: [] })
    ex.createExposure.mockResolvedValue({ id: 'copy-1', name: `${SYSTEM.name} (custom)` })
    ex.setExposureContent.mockResolvedValue(true)
    ex.disposeExposure.mockResolvedValue({ success: true })
  })

  it('about held data is refused before anything is created, and nothing is disposed', async () => {
    // The module passes only a thin reference; the held mark comes from the finding as read.
    ex.getExposure.mockResolvedValue({ ...SYSTEM, heldData: true })
    const { services } = useHostContext()

    await expect(services.supersedeFinding({ finding: { id: 'h1', name: SYSTEM.name }, elementId: 'S1' }))
      .rejects.toThrow(/held data cannot be superseded/)

    expect(ex.getExposure).toHaveBeenCalledWith({ exposureId: 'h1' })
    expect(ex.getExposureTechniqueLinks).not.toHaveBeenCalled()
    expect(ex.createExposure).not.toHaveBeenCalled()
    expect(ex.setExposureContent).not.toHaveBeenCalled()
    expect(ex.disposeExposure).not.toHaveBeenCalled()
  })

  it('not about held data goes ahead: a copy is made and the original disposed', async () => {
    ex.getExposure.mockResolvedValue({ ...SYSTEM, heldData: false })
    const { services } = useHostContext()

    await services.supersedeFinding({ finding: { id: 'h1', name: SYSTEM.name }, elementId: 'S1' })

    expect(ex.createExposure).toHaveBeenCalledTimes(1)
    expect(ex.disposeExposure).toHaveBeenCalledTimes(1)
  })
})
