// @vitest-environment happy-dom
/**
 * The report kit as modules reach it: version 2 with every v1 member, on window.__HOST_DEPENDENCIES__.reporting and as
 * the same object from useHostContext(); its reportDetails.get against a stubbed GraphQL client.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('@/plugins/apolloClient', () => ({ default: {}, getApolloClient: async () => ({ query }) }))
vi.mock('@/config/environment', () => ({ getConfig: vi.fn(async () => ({ graphqlUrl: '/graphql', branding: null })) }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ user: { name: 'Jane Doe' }, authDisabled: true }) }))
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => ({}) }))
vi.mock('vue-router', () => ({ useRouter: () => ({}), useRoute: () => ({}) }))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => ({}) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/stores/dispositionDialogStore', () => ({ useDispositionDialogStore: () => ({}) }))
vi.mock('@/stores/issueEditorStore', () => ({ useIssueEditorStore: () => ({}) }))
vi.mock('@/stores/riskDialogStore', () => ({ useRiskDialogStore: () => ({}) }))
vi.mock('@/stores/mitreDialogStore', () => ({ useMitreDialogStore: () => ({}) }))
vi.mock('@/stores/classifyDataItemStore', () => ({ useClassifyDataItemStore: () => ({}) }))
vi.mock('@/utils/dataFlowUtils', () => ({ getPageDisplayName: () => '' }))
// The report details are read through dt-core's own client, against the stubbed Apollo client above.
vi.mock('@dethernety/dt-core', async () => ({
  DtUtils: class {},
  DtModel: class {},
  DtClass: class {},
  DtMitreAttack: class {},
  DtGraphTools: class {},
  DtReportDetails: (await vi.importActual<typeof import('@dethernety/dt-core')>('@dethernety/dt-core')).DtReportDetails,
}))
// The page's kit starts reading the brand when it is created; a test build is a development build, which reads /config.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ branding: null }), { status: 200 })))

import { createReportingKit, getReportingKit } from '..'
import { renderModelDiagram } from '../diagram'
import { escapeHtml } from '../escape'
import { buildReport } from '../frame'
import { download } from '../download'
import { ModuleLoader } from '@/services/ModuleLoader'
import { useHostContext } from '@/composables/useHostContext'

const MEMBERS = ['version', 'escapeHtml', 'currentUser', 'brand', 'reportDetails', 'renderModelDiagram', 'buildReport', 'download']

describe('the report kit', () => {
  beforeEach(() => query.mockReset())

  it('is version 2 with every v1 member, and cannot be changed by a module', () => {
    const kit = createReportingKit({ dev: false, config: async () => ({ graphqlUrl: '/graphql', branding: null }), fetch: vi.fn() })
    expect(kit.version).toBe(2)
    expect(Object.keys(kit).sort()).toEqual([...MEMBERS].sort())
    expect(typeof kit.reportDetails.get).toBe('function')
    expect(Object.isFrozen(kit)).toBe(true)
    expect(kit.currentUser()).toEqual({ displayName: 'Jane Doe' })
  })

  it('keeps every v1 member as it was: version 2 only added an option to the diagram', () => {
    const kit = createReportingKit({ dev: false, config: async () => ({ graphqlUrl: '/graphql', branding: null }), fetch: vi.fn() })
    expect(kit.renderModelDiagram).toBe(renderModelDiagram)
    expect(kit.escapeHtml).toBe(escapeHtml)
    expect(kit.buildReport).toBe(buildReport)
    expect(kit.download).toBe(download)
    // A module that checks for version 1 still passes; one that needs the flow marks checks for 2.
    expect(kit.version >= 1 && kit.version >= 2).toBe(true)
  })

  it('reads an analysis\'s report details live, leaving out empty values', async () => {
    query.mockResolvedValue({ data: { reportDetails: { client: 'Example Ltd', updated: '2026-11-20T10:15:00.000Z' } } })
    expect(await getReportingKit().reportDetails.get('an-1')).toEqual({ client: 'Example Ltd', updated: '2026-11-20T10:15:00.000Z' })
    expect(query).toHaveBeenCalledWith({ query: expect.anything(), variables: { analysisId: 'an-1' }, fetchPolicy: 'network-only' })
    expect(query.mock.calls[0]![0].query.definitions[0].name.value).toBe('ReportDetails')

    query.mockResolvedValue({ data: { reportDetails: { client: null, updated: null } } })
    expect(await getReportingKit().reportDetails.get('an-1')).toEqual({})
    query.mockResolvedValue({ data: { reportDetails: null } })
    expect(await getReportingKit().reportDetails.get('an-1')).toBeNull()
  })

  it('reads the author, the project and the custom fields, dropping a field without a text label and value', async () => {
    const row = {
      client: null,
      author: 'A. Analyst',
      project: '2026 cloud review',
      customFields: [
        { label: 'Engagement ref', value: 'ES-2026-114' },
        { label: '', value: 'no label' },
        { label: 'No value', value: null },
        null,
        { label: 'Classification', value: 'Confidential' },
      ],
      updated: '2026-11-20T10:15:00.000Z',
    }
    query.mockResolvedValue({ data: { reportDetails: row } })
    expect(await getReportingKit().reportDetails.get('an-1')).toEqual({
      author: 'A. Analyst',
      project: '2026 cloud review',
      customFields: [
        { label: 'Engagement ref', value: 'ES-2026-114' },
        { label: 'Classification', value: 'Confidential' },
      ],
      updated: '2026-11-20T10:15:00.000Z',
    })
    query.mockResolvedValue({ data: { reportDetails: { ...row, customFields: [] } } })
    expect(await getReportingKit().reportDetails.get('an-1')).not.toHaveProperty('customFields')
    expect(getReportingKit().version).toBe(2)
  })

  it('is on window.__HOST_DEPENDENCIES__ and in useHostContext() as one object', () => {
    ModuleLoader.exposeHostDependencies({}, {})
    const exposed = window.__HOST_DEPENDENCIES__.reporting!
    expect(exposed).toBe(getReportingKit())
    expect(exposed.version).toBe(2)
    expect(useHostContext().reporting).toBe(exposed)
  })
})
