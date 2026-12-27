// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

// DataFlowBackground relays an editor link's settings tab: requestedTab goes down to the settings window, and the
// window's requested-tab-applied comes back up to DataFlow, which then clears the request. A lost emit would leave the
// request set and force that tab on every later selection.

const { SettingsWindowStub } = vi.hoisted(() => ({
  SettingsWindowStub: {
    name: 'SettingsWindow',
    props: ['freshlyCreatedId', 'requestedTab', 'requestedData', 'backDismissed'],
    emits: ['requested-tab-applied', 'requested-data-applied', 'back-carried', 'link-leave', 'link-message'],
    template: '<div class="settings-window-stub" />',
  },
}))

const { linkStore } = vi.hoisted(() => ({ linkStore: { value: null as any } }))

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => reactive({ selectedItem: null, defaultBoundaryId: 'root' }) }))
// What the rail reads of the link values: the contributions alone, never the values.
vi.mock('@/stores/linkValuesStore', () => ({ useLinkValuesStore: () => linkStore.value }))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => reactive({ analyses: [], fetchAnalyses: vi.fn() }) }))
vi.mock('@xyflow/vue', () => ({ Background: { name: 'Background', template: '<div />' } }))
vi.mock('@/components/DataFlow/SettingsWindow.vue', () => ({ default: SettingsWindowStub }))
vi.mock('@/components/DataFlow/PaletteWindow.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/DataFlow/BoundaryZoning/BoundaryZoningOverview.vue', () => ({
  default: { name: 'BoundaryZoningOverview', emits: ['close', 'open-boundary'], template: '<div />' },
}))
vi.mock('@/components/Dialogs/Analysis/ModelAnalysisDialog.vue', () => ({ default: { template: '<div />' } }))

import DataFlowBackground from '../DataFlowBackground.vue'
import { BACK_FOCUS } from '@/utils/editorLink'

const mountBackground = (requestedTab: string | null, requestedData: Record<string, unknown> | null = null, modelId: string | null = 'm1') =>
  mount(DataFlowBackground, {
    props: { openSettings: true, modelName: 'Model', modelId, freshlyCreatedId: null, requestedTab: requestedTab as any, requestedData: requestedData as any },
    shallow: true,
    global: {
      stubs: {
        // the settings window sits inside the expansion panel's content: render the panel's slots
        VExpansionPanels: { template: '<div><slot /></div>' },
        VExpansionPanel: { template: '<div><slot /></div>' },
        VExpansionPanelTitle: { template: '<div><slot /></div>' },
        VExpansionPanelText: { template: '<div><slot /></div>' },
        VExpandTransition: { template: '<div><slot /></div>' },
        VContainer: { template: '<div><slot /></div>' },
        // The rail's buttons are each a tooltip's activator.
        VTooltip: { props: ['text'], template: '<div :data-tooltip="text"><slot name="activator" :props="{}" /></div>' },
        SettingsWindow: SettingsWindowStub,
      },
    },
  })

beforeEach(() => {
  linkStore.value = reactive({ contributionsStatus: 'ready', columns: [{ key: 'k' }], ensureContributions: vi.fn() })
})

describe('DataFlowBackground — the Data holdings button', () => {
  const holdings = (w: ReturnType<typeof mountBackground>) => w.find(`[aria-label="${BACK_FOCUS.holdingsLabel}"]`)

  it('is named by the label the editor gives focus to', () => {
    expect(BACK_FOCUS.holdingsLabel).toBe('Open Data holdings')
    expect(holdings(mountBackground(null)).exists()).toBe(true)
  })
  const railLabels = (w: ReturnType<typeof mountBackground>) => w.findAll('.rail-btn').map(b => b.attributes('aria-label'))

  it('sits after the zoning overview and before the analyses, named Data holdings', () => {
    const w = mountBackground(null)
    const labels = railLabels(w)
    const at = labels.indexOf(BACK_FOCUS.holdingsLabel)
    expect(at).toBe(labels.indexOf('Open zoning overview') + 1)
    expect(labels[at + 1]).toBe('Analyses')
    expect(holdings(w).element.closest('[data-tooltip]')?.getAttribute('data-tooltip')).toBe('Data holdings')
    expect(holdings(w).attributes('tabindex')).toBe('0')
  })

  it('opens the view by click, Enter or Space', async () => {
    const w = mountBackground(null)
    await holdings(w).trigger('click')
    await holdings(w).trigger('keydown', { key: 'Enter' })
    await holdings(w).trigger('keydown', { key: ' ' })
    expect(w.emitted('open-holdings')).toHaveLength(3)
  })

  it('shows for every model, whether or not a module records values on the holdings', async () => {
    linkStore.value.columns = []
    linkStore.value.contributionsStatus = 'loading'
    const w = mountBackground(null)
    expect(holdings(w).exists()).toBe(true)
    linkStore.value.contributionsStatus = 'error'
    await flushPromises()
    expect(holdings(w).exists()).toBe(true)
    expect(holdings(mountBackground(null, null, null)).exists()).toBe(false)
  })

  it('reads nothing of the holdings for the button', async () => {
    const w = mountBackground(null)
    await w.setProps({ modelId: 'm2' })
    expect(linkStore.value.ensureContributions).not.toHaveBeenCalled()
  })
})

describe('DataFlowBackground — the Zoning overview', () => {
  const overview = (w: ReturnType<typeof mountBackground>) => w.findComponent({ name: 'BoundaryZoningOverview' })
  const openOverview = async () => {
    const w = mountBackground(null)
    await w.find('[aria-label="Open zoning overview"]').trigger('click')
    return w
  }

  it('opens from the rail, and gives focus back to its button when it closes', async () => {
    const w = await openOverview()
    document.body.append(w.element)
    overview(w).vm.$emit('close')
    await flushPromises()
    expect(overview(w).exists()).toBe(false)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open zoning overview')
    w.unmount()
  })

  it('closes when a boundary is opened from it, and passes the boundary on', async () => {
    const w = await openOverview()
    overview(w).vm.$emit('open-boundary', 'b1')
    await flushPromises()
    expect(overview(w).exists()).toBe(false)
    expect(w.emitted('open-zoning')).toEqual([['b1']])
  })

  it('closes when another model is opened', async () => {
    const w = await openOverview()
    await w.setProps({ modelId: 'm2' })
    expect(overview(w).exists()).toBe(false)
  })
})

describe('DataFlowBackground — the requested settings tab', () => {
  it('passes requestedTab down to the settings window', () => {
    const w = mountBackground('exposures')
    expect(w.findComponent(SettingsWindowStub).props('requestedTab')).toBe('exposures')
  })

  it('passes no request down when there is none', () => {
    const w = mountBackground(null)
    expect(w.findComponent(SettingsWindowStub).props('requestedTab')).toBeNull()
  })

  it('relays requested-tab-applied from the settings window back up', async () => {
    const w = mountBackground('attributes')
    await w.findComponent(SettingsWindowStub).vm.$emit('requested-tab-applied')
    expect(w.emitted('requested-tab-applied')).toHaveLength(1)
  })
})

describe('DataFlowBackground — after the way back is dismissed', () => {
  it('carries the model settings button focus may go to, only with a model', () => {
    const selector = `[aria-label="${BACK_FOCUS.modelSettingsLabel}"]`
    expect(mountBackground(null).find(selector).attributes('tabindex')).toBe('0')
    expect(mountBackground(null, null, null).find(selector).exists()).toBe(false)
  })

  it('tells the settings window once the way back is dismissed', async () => {
    const w = mountBackground(null)
    expect(w.findComponent(SettingsWindowStub).props('backDismissed')).toBe(false)
    await w.setProps({ backDismissed: true })
    expect(w.findComponent(SettingsWindowStub).props('backDismissed')).toBe(true)
  })
})

describe('DataFlowBackground — a link onto a holder’s Data tab', () => {
  it('passes the request down as it is, and none when there is none', () => {
    const request = { holderId: 'db', filter: 'own', itemId: 'card' }
    expect(mountBackground(null, request).findComponent(SettingsWindowStub).props('requestedData')).toBe(request)
    expect(mountBackground(null).findComponent(SettingsWindowStub).props('requestedData')).toBeNull()
  })

  it('relays the request taken, the way back carried, a leave, and what the landing says, back up', async () => {
    const w = mountBackground(null, { holderId: 'db' })
    const window = w.findComponent(SettingsWindowStub)
    await window.vm.$emit('requested-data-applied')
    await window.vm.$emit('back-carried', true)
    await window.vm.$emit('back-carried', false)
    await window.vm.$emit('link-leave')
    await window.vm.$emit('link-message', 'Holding details could not be read.')
    expect(w.emitted('requested-data-applied')).toHaveLength(1)
    expect(w.emitted('back-carried')).toEqual([[true], [false]])
    expect(w.emitted('link-leave')).toHaveLength(1)
    expect(w.emitted('link-message')).toEqual([['Holding details could not be read.']])
  })

  it('relays Data holdings asked on one holding, with its view', async () => {
    const w = mountBackground(null, { holderId: 'db' })
    const view = { group: 'item', itemId: 'd1', holderId: 'db' }
    await w.findComponent(SettingsWindowStub).vm.$emit('open-holdings', view)
    expect(w.emitted('open-holdings')).toEqual([[view]])
  })
})
