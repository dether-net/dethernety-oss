// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { m, CONTRIBUTIONS, LEVEL, link, node, deferred, serverComponent, VBtnStub, VTooltipStub } from './linkValuesHarness'

/**
 * The findings the settings window shows follow a change that re-evaluates them, wherever it was made, over the real
 * stores: a holding's values saved, a data item linked or unlinked, another element moved.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => reactive({ issueClasses: [], setIssueDataClipboard: vi.fn() }) }))
vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } }, afterEach: () => () => {}, onError: () => () => {},
  }),
}))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import SettingsWindow from '../SettingsWindow.vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

const OLD = { id: 'e-old', name: 'copy_readable', heldData: true }
const NEW = { id: 'e-new', name: 'copy_not_recorded', heldData: true }

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let wrapper: VueWrapper | null = null
/** What the platform answers for the selected element's findings now. */
let findings: unknown[] = []

const mountPanel = async () => {
  wrapper = mount(SettingsWindow, {
    props: { freshlyCreatedId: null },
    shallow: true,
    global: {
      stubs: {
        teleport: true,
        VHover: { name: 'VHover', template: '<div><slot :is-hovering="false" :props="{}" /></div>' },
        VBtn: VBtnStub,
        VTooltip: VTooltipStub,
      },
    },
  })
  await flushPromises()
  return wrapper
}
const shown = (w: VueWrapper) =>
  (w.findComponent({ name: 'SettingsExposuresTab' }).props('exposures') as { id: string }[]).map(e => e.id)

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  findings = [OLD]
  m.getLinkFieldContributions.mockResolvedValue(CONTRIBUTIONS)
  m.getLinkValues.mockResolvedValue([link('S1', 'd1', { [LEVEL]: 'low' })])
  m.setLinkValues.mockImplementation(async () => {
    findings = [NEW]
    return { written: 1, refused: [], unsent: [] }
  })
  m.updateComponent.mockImplementation(async ({ updatedNode }: any) => serverComponent(flow.nodes, updatedNode))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }] as any,
    nodes: [node('S1', 'STORE', 'Ledger', ['d1']), node('P1', 'PROCESS', 'App', ['d1']), node('B1', 'BOUNDARY', 'Zone', [])] as any,
  })
  flow.setSelectedItem({ item: flow.nodes[0] })
  store = useLinkValuesStore()
  m.getExposures.mockImplementation(async () => findings)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('the selected element\'s findings', () => {
  it('are read again after a holding\'s values are saved', async () => {
    const w = await mountPanel()
    expect(shown(w)).toEqual(['e-old'])
    await store.save([{ holderId: 'S1', dataItemId: 'd1', values: { dtx_example_level: 'low' } }] as any)
    await flushPromises()
    expect(shown(w)).toEqual(['e-new'])
  })

  it('offer to record a holding only where a loaded module asks something about one', async () => {
    const offers = async () => {
      const offered = (await mountPanel()).findComponent({ name: 'SettingsExposuresTab' }).props('recordHoldings')
      wrapper!.unmount()
      return offered
    }
    expect(await offers()).toBe(true)
    // Nothing would be asked there: the form would open empty.
    store.$patch({ contributions: [] as any })
    expect(await offers()).toBe(false)
    // Not read: whether something is asked is not known, and the view that opens says so.
    store.$patch({ contributionsStatus: 'error' })
    m.getLinkFieldContributions.mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await offers()).toBe(true)
  })

  it('are read again once the platform has brought them up to date after an item is linked', async () => {
    const running = deferred<void>()
    m.reconcileHeldFindings.mockImplementation(async () => {
      await running.promise
      findings = [OLD, NEW]
    })
    const w = await mountPanel()
    ;(w.vm as any).updateSelectedDataItemIds(['d1', 'd2'])
    await flushPromises()
    expect(m.reconcileHeldFindings).toHaveBeenCalledWith('M1')
    running.resolve()
    await flushPromises()
    expect(shown(w)).toEqual(['e-old', 'e-new'])
  })

  it('are read again after another element moves into a boundary', async () => {
    m.reconcileHeldFindings.mockImplementation(async () => { findings = [NEW] })
    const w = await mountPanel()
    await flow.updateNode({ nodeId: 'P1', updates: { parentId: 'B1' } })
    await flushPromises()
    expect(shown(w)).toEqual(['e-new'])
  })

  it('are read again after an item\'s secrecy is saved', async () => {
    m.setDataProtectionFacts.mockImplementation(async () => {
      findings = [NEW]
      return { success: true, errorCode: null, errorMessage: null }
    })
    const w = await mountPanel()
    await flow.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'not_secret', secretUntil: null })
    await flushPromises()
    expect(shown(w)).toEqual(['e-new'])
  })

  it('are read again with an unsaved edit in the form, which stays', async () => {
    const w = await mountPanel()
    ;(w.vm as any).onPendingFormDataUpdate({ ...(w.vm as any).pendingFormData, description: 'typed, not saved' })
    await store.save([{ holderId: 'S1', dataItemId: 'd1', values: { dtx_example_level: 'low' } }] as any)
    await flushPromises()
    expect(shown(w)).toEqual(['e-new'])
    expect((w.vm as any).pendingFormData.description).toBe('typed, not saved')
    expect((w.vm as any).isDirty).toBe(true)
  })

  it('keep the newest answer when an older read ends last', async () => {
    const w = await mountPanel()
    const slow = deferred<unknown[]>()
    m.getExposures.mockImplementationOnce(() => slow.promise)
    const older = (w.vm as any).loadExposures()
    findings = [NEW]
    await (w.vm as any).loadExposures()
    slow.resolve([OLD])
    await older
    await flushPromises()
    expect(shown(w)).toEqual(['e-new'])
  })

  it('drop an answer for an element, or a model, no longer shown', async () => {
    const w = await mountPanel()
    for (const leave of [
      () => flow.setSelectedItem({ item: flow.nodes[1] }),
      () => flow.$patch({ modelId: 'M2' }),
    ]) {
      const slow = deferred<unknown[]>()
      m.getExposures.mockImplementationOnce(() => slow.promise)
      const late = (w.vm as any).loadExposures()
      // Nothing else reads meanwhile, so only the answer's own check can drop it.
      m.getExposures.mockImplementation(() => new Promise(() => {}))
      leave()
      slow.resolve([{ id: 'e-late' }])
      await late
      await flushPromises()
      expect(shown(w)).not.toContain('e-late')
    }
  })

  it('are read again after an item\'s name is saved: a finding about it names it', async () => {
    m.updateDataItem.mockImplementation(async () => {
      findings = [NEW]
      return { dataItem: { id: 'd1', name: 'Card numbers' }, residualOk: true }
    })
    const w = await mountPanel()
    await flow.updateDataItem({ dataItemId: 'd1', name: 'Card numbers' } as any)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
    expect(shown(w)).toEqual(['e-new'])
  })

  it('are read again after an action on one, and an unsaved edit in the form stays', async () => {
    const w = await mountPanel()
    ;(w.vm as any).onPendingFormDataUpdate({ ...(w.vm as any).pendingFormData, description: 'typed, not saved' })
    findings = [NEW]
    w.findComponent({ name: 'SettingsExposuresTab' }).vm.$emit('updateForm')
    await flushPromises()
    expect(shown(w)).toEqual(['e-new'])
    expect((w.vm as any).pendingFormData.description).toBe('typed, not saved')
    expect((w.vm as any).isDirty).toBe(true)
  })

  it('say so when the first read for an element fails, with Try again, instead of an empty list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failed = (w: VueWrapper) => w.find('.exposures-error')
    m.getExposures.mockRejectedValueOnce(new Error('down'))
    const w = await mountPanel()
    expect(failed(w).attributes('role')).toBe('alert')
    expect(failed(w).text()).toContain('Could not read the findings of this element')
    expect(w.findComponent({ name: 'SettingsExposuresTab' }).exists()).toBe(false)
    await failed(w).find('button').trigger('click')
    await flushPromises()
    expect(failed(w).exists()).toBe(false)
    expect(shown(w)).toEqual(['e-old'])
    // The next element starts afresh.
    m.getExposures.mockRejectedValueOnce(new Error('down'))
    flow.setSelectedItem({ item: flow.nodes[1] })
    await flushPromises()
    expect(failed(w).exists()).toBe(true)
    flow.setSelectedItem({ item: flow.nodes[0] })
    await flushPromises()
    expect(failed(w).exists()).toBe(false)
  })

  it('are read and shown when the element\'s class cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    m.getComponentClass.mockRejectedValueOnce(new Error('down'))
    const w = await mountPanel()
    expect(w.find('.exposures-error').exists()).toBe(false)
    expect(shown(w)).toEqual(['e-old'])
  })

  it('stay as they are when a read fails, which is logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = await mountPanel()
    m.getExposures.mockRejectedValueOnce(new Error('down'))
    await store.save([{ holderId: 'S1', dataItemId: 'd1', values: { dtx_example_level: 'low' } }] as any)
    await flushPromises()
    expect(shown(w)).toEqual(['e-old'])
    expect(logged).toHaveBeenCalledWith('Findings could not be read', expect.any(Error))
  })
})

describe('a class that cannot be read', () => {
  const line = (w: VueWrapper) => w.find('.class-error')
  const general = (w: VueWrapper) => w.findComponent({ name: 'SettingsGeneralTab' })
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })

  it('is said, with Try again, and the class picker waits: the element may have a class', async () => {
    m.getComponentClass.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ id: 'c1', name: 'Database' })
    const w = await mountPanel()
    expect(line(w).attributes('role')).toBe('alert')
    expect(line(w).text()).toContain('Could not read the class of this element')
    expect(general(w).props('classLoading')).toBe(true)
    await line(w).find('button').trigger('click')
    await flushPromises()
    expect(line(w).exists()).toBe(false)
    expect(general(w).props()).toMatchObject({ classLoading: false, itemClass: { id: 'c1' } })
  })

  it('keeps an unsaved edit through Try again, and stays said when it fails again', async () => {
    m.getComponentClass.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('still down'))
      .mockResolvedValue({ id: 'c1', name: 'Database' })
    const w = await mountPanel()
    ;(w.vm as any).onPendingFormDataUpdate({ ...(w.vm as any).pendingFormData, description: 'typed, not saved' })
    await line(w).find('button').trigger('click')
    await flushPromises()
    expect(m.getComponentClass).toHaveBeenCalledTimes(2)
    expect(line(w).exists()).toBe(true)
    await line(w).find('button').trigger('click')
    await flushPromises()
    expect(line(w).exists()).toBe(false)
    expect((w.vm as any).pendingFormData.description).toBe('typed, not saved')
    expect((w.vm as any).isDirty).toBe(true)
  })

  it('is not said of the next element', async () => {
    m.getComponentClass.mockRejectedValueOnce(new Error('down'))
    const w = await mountPanel()
    expect(line(w).exists()).toBe(true)
    flow.setSelectedItem({ item: flow.nodes[1] })
    await flushPromises()
    expect(line(w).exists()).toBe(false)
  })

  it('is not said when the class was read and only a later read of it fails', async () => {
    m.getComponentClass.mockResolvedValueOnce({ id: 'c1', name: 'Database' }).mockRejectedValue(new Error('down'))
    const w = await mountPanel()
    await (w.vm as any).updateForm()
    await flushPromises()
    expect(line(w).exists()).toBe(false)
    expect(general(w).props('itemClass')).toMatchObject({ id: 'c1' })
  })
})

describe('a flow\'s carried items', () => {
  it('are not reconciled when they change: no finding rests on them', async () => {
    flow.$patch({ edges: [{ id: 'F1', source: 'P1', target: 'S1', label: 'Write', data: { dataItems: ['d1'] } }] as any })
    m.updateDataFlow.mockResolvedValue({
      id: 'F1', name: 'Write', description: '', controls: [], dataItems: [{ id: 'd1' }, { id: 'd2' }], source: { id: 'P1' }, target: { id: 'S1' },
    })
    await mountPanel()
    expect(await flow.updateDataFlow({ edgeId: 'F1', updates: { data: { dataItems: ['d1', 'd2'] } } })).toBe(true)
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })

  it('are not reconciled when a new item is created on the flow', async () => {
    flow.$patch({ edges: [{ id: 'F1', source: 'P1', target: 'S1', label: 'Write', data: { dataItems: [] } }] as any })
    m.createDataItem.mockResolvedValue({ id: 'd9', name: 'New' })
    await mountPanel()
    await flow.createDataItem({ name: 'New', description: '', classId: null, elementId: 'F1' })
    await flushPromises()
    expect(m.reconcileHeldFindings).not.toHaveBeenCalled()
  })
})
