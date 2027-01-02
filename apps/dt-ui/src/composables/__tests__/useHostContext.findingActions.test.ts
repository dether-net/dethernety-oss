// @vitest-environment happy-dom
/**
 * useHostContext — the finding-action services exposed to module bundles (e.g. the
 * threat-report residual-risk views). Each is a thin wrapper over the SAME canonical
 * flowStore→dt-core mutation the dt-ui exposures tab calls, so behaviour can't drift.
 * These specs pin the arg mapping + return passthrough; they intentionally mock the
 * stores (the mutations themselves are tested in the store/dt-core suites).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { affirmReasonFor } from '../useFindingDisposition'

const disposeExposure = vi.fn()
const clearDisposition = vi.fn()
const supersedeExposure = vi.fn()
const deleteExposure = vi.fn()
const getExposure = vi.fn()
const openFor = vi.fn()
const routerPush = vi.fn()
const currentRoute = { value: { path: '/analysisresults', query: { id: 'm1' } } }

vi.mock('vue-router', async () => {
  // A real router resolves a module's way back.
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  const real = actual.createRouter({
    history: actual.createMemoryHistory(),
    routes: ['/', '/dataflow', '/analysisresults'].map(path => ({ path, name: path.slice(1) || 'home', component: {} })),
  })
  return {
    useRouter: () => ({ currentRoute, push: routerPush, resolve: (to: any) => real.resolve(to) }),
    useRoute: () => currentRoute.value,
  }
})
vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => ({ disposeExposure, clearDisposition, supersedeExposure, deleteExposure, getExposure }),
}))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => ({}) }))
vi.mock('@/stores/dispositionDialogStore', () => ({ useDispositionDialogStore: () => ({ open: vi.fn() }) }))
const issueEditor = { openFor, show: false }
vi.mock('@/stores/issueEditorStore', () => ({ useIssueEditorStore: () => issueEditor }))
const riskOpen = vi.fn()
const riskDialog = { open: riskOpen, show: false }
vi.mock('@/stores/riskDialogStore', () => ({ useRiskDialogStore: () => riskDialog }))
const mitreDialog = { open: vi.fn(), entry: null as unknown }
vi.mock('@/stores/mitreDialogStore', () => ({ useMitreDialogStore: () => mitreDialog }))
const classifyOpen = vi.fn()
vi.mock('@/stores/classifyDataItemStore', () => ({ useClassifyDataItemStore: () => ({ open: classifyOpen }) }))
vi.mock('@/services/ComponentRegistry', () => ({ componentRegistry: {} }))
vi.mock('@/utils/dataFlowUtils', () => ({ getPageDisplayName: () => 'Analysis Results' }))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@dethernety/dt-core', () => ({ DtUtils: class {}, DtModel: class {}, DtClass: class {}, DtMitreAttack: class {}, DtGraphTools: class {} }))

import { useHostContext } from '../useHostContext'

const FINDING = { id: 'exp-1', name: 'SQLi', description: 'inj', exploitedBy: [{ id: 't1' }] }

describe('useHostContext finding-action services', () => {
  beforeEach(() => vi.clearAllMocks())

  it('affirmFinding → disposeExposure({kind:AFFIRMED, branched reason}) and returns its result', async () => {
    disposeExposure.mockResolvedValue({ success: true })
    const { services } = useHostContext()
    const r = await services.affirmFinding({ finding: FINDING })
    expect(disposeExposure).toHaveBeenCalledWith({
      exposureId: 'exp-1',
      kind: 'AFFIRMED',
      reason: affirmReasonFor('EXPOSURE'),
    })
    expect(r).toEqual({ success: true })
  })

  it('clearFindingDisposition → clearDisposition({exposureId})', async () => {
    clearDisposition.mockResolvedValue({ success: true })
    const { services } = useHostContext()
    await services.clearFindingDisposition({ finding: FINDING })
    expect(clearDisposition).toHaveBeenCalledWith({ exposureId: 'exp-1' })
  })

  it('supersedeFinding → hydrates the full Exposure, then supersedeExposure({…, exposure})', async () => {
    // The report finding is thin; the service must fetch the real Exposure (with a
    // valid `type`) before cloning — passing the thin row would break createExposure.
    const fullExposure = { id: 'exp-1', name: 'SQLi', type: 'EXPOSURE', description: 'full', exploitedBy: [{ id: 't1' }] }
    getExposure.mockResolvedValue(fullExposure)
    supersedeExposure.mockResolvedValue({ userCopy: {}, systemDispositionResult: { success: true } })
    const { services } = useHostContext()
    await services.supersedeFinding({ finding: FINDING, elementId: 'el-9' })
    expect(getExposure).toHaveBeenCalledWith({ exposureId: 'exp-1' })
    expect(supersedeExposure).toHaveBeenCalledWith({
      exposureId: 'exp-1',
      elementId: 'el-9',
      exposure: fullExposure,
    })
  })

  it('deleteFinding → deleteExposure({exposureId, exposureName}) (name threads the companion flip)', async () => {
    deleteExposure.mockResolvedValue(true)
    const { services } = useHostContext()
    const ok = await services.deleteFinding({ finding: FINDING })
    expect(deleteExposure).toHaveBeenCalledWith({ exposureId: 'exp-1', exposureName: 'SQLi' })
    expect(ok).toBe(true)
  })

  it('openFindingIssueSelector → opens the issue dialog for the finding on its element, and says what happened', async () => {
    const { services } = useHostContext()
    const args = { finding: FINDING, elementId: 'el-9', modelId: 'm1', elementLabel: 'Payments API' }
    openFor.mockResolvedValue({ done: 'created', issueId: 'i-1', name: 'SQLi on Payments API' })
    expect(await services.openFindingIssueSelector(args)).toEqual({ created: true })
    expect(openFor).toHaveBeenCalledWith({
      finding: { id: 'exp-1', name: 'SQLi' },
      element: { id: 'el-9', name: 'Payments API' },
      modelId: 'm1',
      description: 'inj',
    })
    openFor.mockResolvedValue({ done: 'linked', issueId: 'i-1', name: 'Old one' })
    expect(await services.openFindingIssueSelector(args)).toEqual({ linked: true })
    openFor.mockResolvedValue(null)
    expect(await services.openFindingIssueSelector(args)).toBeNull()
  })

  it('openFindingIssueSelector takes a finding on the model itself, without a name or a label', async () => {
    openFor.mockResolvedValue(null)
    await useHostContext().services.openFindingIssueSelector({ finding: { id: 'p-1' }, elementId: 'm1', modelId: 'm1' })
    expect(openFor).toHaveBeenCalledWith({
      finding: { id: 'p-1', name: '' },
      element: { id: 'm1', name: '' },
      modelId: 'm1',
      place: 'model',
    })
  })

  it('openFindingIssueSelector passes on the class a new issue starts with', async () => {
    openFor.mockResolvedValue(null)
    const suggestedClass = { category: 'Design', fields: { flawType: 'trust' } }
    await useHostContext().services.openFindingIssueSelector({ finding: FINDING, elementId: 'el-9', modelId: 'm1', suggestedClass })
    expect(openFor).toHaveBeenCalledWith(expect.objectContaining({ suggested: suggestedClass }))
  })

  it('openFindingIssueSelector takes a finding without an element', async () => {
    openFor.mockResolvedValue(null)
    await useHostContext().services.openFindingIssueSelector({ finding: { id: 'p-1' }, modelId: 'm1' })
    expect(openFor).toHaveBeenCalledWith({ finding: { id: 'p-1', name: '' }, element: null, modelId: 'm1' })
  })

  it('openFindingIssueSelector about an element itself, or about a topic, speaks of no finding', async () => {
    openFor.mockResolvedValue(null)
    const { services } = useHostContext()
    const flow = { elementId: 'f-1', elementLabel: 'Create charge', modelId: 'm1' }
    const element = { id: 'f-1', name: 'Create charge' }
    await services.openFindingIssueSelector({ ...flow, finding: { id: 'f-1' } })
    expect(openFor).toHaveBeenLastCalledWith({ finding: null, element, modelId: 'm1' })
    await services.openFindingIssueSelector({ ...flow, finding: { id: 'zone-rule:f-1', name: 'Broken zone rule', description: 'Why' }, topic: 'Broken zone rule' })
    expect(openFor).toHaveBeenLastCalledWith({ finding: null, topic: 'Broken zone rule', element, modelId: 'm1', description: 'Why' })
  })

  it('openFindingIssueSelector gives focus back to its opener, unless the dialog is open again', async () => {
    const [opener, other] = ['opener', 'other'].map(() => document.body.appendChild(document.createElement('button')))
    const run = async (openAgain: boolean) => {
      opener!.focus()
      openFor.mockImplementation(async () => {
        other!.focus()
        issueEditor.show = openAgain
        return null
      })
      await useHostContext().services.openFindingIssueSelector({ finding: FINDING, elementId: 'el-9', modelId: 'm1' })
      issueEditor.show = false
      return document.activeElement
    }
    expect(await run(false)).toBe(opener)
    expect(await run(true)).toBe(other)
    opener!.remove()
    other!.remove()
  })

  it('openRiskDialog → opens the risk dialog for an exposure on its element, and says what happened', async () => {
    const { services } = useHostContext()
    const args = { modelId: 'm1', elementId: 'el-9', elementLabel: 'Payments API', exposure: { id: 'exp-1', name: 'SQLi', score: 9.8, dispositionKind: 'AFFIRMED', dispositionedBy: 'me', dispositionedAt: '2026-01-01' } }
    riskOpen.mockResolvedValue({ created: true, riskId: 'r-1' })
    expect(await services.openRiskDialog(args)).toEqual({ created: true })
    expect(riskOpen).toHaveBeenCalledWith({ mode: 'add', subject: { kind: 'exposure', ...args } })
    riskOpen.mockResolvedValue({ linked: true, riskId: 'r-1' })
    expect(await services.openRiskDialog(args)).toEqual({ linked: true })
    riskOpen.mockResolvedValue(null)
    expect(await services.openRiskDialog({ modelId: 'm1', elementId: 'el-9', exposure: { id: 'exp-1' } })).toBeNull()
    expect(riskOpen).toHaveBeenLastCalledWith({
      mode: 'add',
      subject: {
        kind: 'exposure', modelId: 'm1', elementId: 'el-9', elementLabel: '',
        exposure: { id: 'exp-1', name: '', score: null, dispositionKind: null, dispositionedBy: null, dispositionedAt: null },
      },
    })
  })

  it('openRiskDialog takes an element, with where its cause starts', async () => {
    riskOpen.mockResolvedValue(null)
    await useHostContext().services.openRiskDialog({ modelId: 'm1', elementId: 'f-1', elementLabel: 'Create charge', cause: 'on Create charge, data goes to a partner' })
    expect(riskOpen).toHaveBeenCalledWith({
      mode: 'add',
      subject: { kind: 'element', modelId: 'm1', elementId: 'f-1', elementLabel: 'Create charge', cause: 'on Create charge, data goes to a partner' },
    })
  })

  it('openRiskDialog gives focus back to its opener, unless the dialog is open again', async () => {
    const [opener, other] = ['opener', 'other'].map(() => document.body.appendChild(document.createElement('button')))
    const run = async (openAgain: boolean) => {
      opener!.focus()
      riskOpen.mockImplementation(async () => {
        other!.focus()
        riskDialog.show = openAgain
        return null
      })
      await useHostContext().services.openRiskDialog({ modelId: 'm1', elementId: 'el-9' })
      riskDialog.show = false
      return document.activeElement
    }
    expect(await run(false)).toBe(opener)
    expect(await run(true)).toBe(other)
    opener!.remove()
    other!.remove()
  })

  it('openMitreDialog → opens the MITRE dialog on the entry, and gives focus back once it is closed', async () => {
    const [opener, other] = ['opener', 'other'].map(() => document.body.appendChild(document.createElement('button')))
    const run = async (entryAfter: unknown) => {
      opener!.focus()
      mitreDialog.open.mockImplementation(async () => {
        other!.focus()
        mitreDialog.entry = entryAfter
      })
      await useHostContext().services.openMitreDialog({ kind: 'technique', mitreId: 'T1606' })
      return document.activeElement
    }
    expect(await run(null)).toBe(opener)
    expect(mitreDialog.open).toHaveBeenCalledWith({ kind: 'technique', mitreId: 'T1606' })
    // Another entry took its place: the focus stays in the dialog.
    expect(await run({ kind: 'mitigation', mitreId: 'M1036' })).toBe(other)
    opener!.remove()
    other!.remove()
  })

  it('hands modules no issue store and no risk store', () => {
    expect(Object.keys(useHostContext().stores)).toEqual(['analysisStore'])
  })
})

describe('useHostContext classifyDataItem', () => {
  beforeEach(() => vi.clearAllMocks())

  it('opens the host classification dialog with the module\'s arguments, and returns its promise', async () => {
    const outcome = { dataItemId: 'd1', classId: 'c2', className: 'Card data' }
    classifyOpen.mockResolvedValue(outcome)
    const args = { dataItemId: 'd1', name: 'Card', description: 'Card numbers', modelId: 'm1' }
    expect(await useHostContext().services.classifyDataItem(args)).toEqual(outcome)
    expect(classifyOpen).toHaveBeenCalledWith(args)
  })
})

describe('useHostContext editor links', () => {
  it('builds a link onto a holder’s link values, with a way back the editor takes', () => {
    const { editorLinks } = useHostContext()
    expect(editorLinks.linkValues({ modelId: 'm1', holderId: 'db', dataItemId: 'card', back: '/analysisresults?id=a1' })).toEqual({
      path: '/dataflow',
      query: { id: 'm1', element: 'db', tab: 'data', dataFilter: 'own', dataItem: 'card', linkItem: 'card', back: '/analysisresults?id=a1' },
    })
  })

  it('builds no link without a model', () => {
    expect(useHostContext().editorLinks.linkValues({ modelId: '' })).toBeNull()
  })

  it('builds a link onto a data item’s dialog, with a way back the editor takes', () => {
    const { editorLinks } = useHostContext()
    expect(editorLinks.dataItem({ modelId: 'm1', dataItemId: 'card', back: '/analysisresults?id=a1' })).toEqual({
      path: '/dataflow',
      query: { id: 'm1', view: 'item', dataItem: 'card', back: '/analysisresults?id=a1' },
    })
    expect(editorLinks.dataItem({ modelId: 'm1', dataItemId: '' })).toBeNull()
  })

  it('opens a location of the editor in its window, and no other page', () => {
    const target = { location: { href: 'about:blank' }, sessionStorage: { clear: vi.fn() }, focus: vi.fn() }
    vi.stubGlobal('window', { name: '', location: { href: 'http://localhost/analysisresults' }, open: vi.fn(() => target) })
    try {
      const { editorLinks } = useHostContext()
      expect(editorLinks.openWindow({ path: '/modules' })).toBe(false)
      expect(window.open).not.toHaveBeenCalled()
      expect(editorLinks.openWindow({ path: '/dataflow', query: { id: 'm1' } })).toBe(true)
      expect(window.open).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
