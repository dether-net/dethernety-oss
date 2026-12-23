// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFixture } from '@/utils/riskRegister/__tests__/riskFixtures'

const dt = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@dethernety/dt-core', () => ({
  DtRiskRegister: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import AddRiskButton from '../AddRiskButton.vue'
import { useRiskDialogStore } from '@/stores/riskDialogStore'
import type { RiskSubject } from '@/utils/riskRegister/riskForm'

const stubs = {
  'v-btn': { emits: ['click'], template: '<button class="btn" @click="$emit(\'click\')"><slot /></button>' },
  // v-fab gives its attributes to its wrapper and its slot to its button, as Vuetify's does.
  'v-fab': { emits: ['click'], template: '<div class="fab"><button class="btn" @click="$emit(\'click\')"><slot /></button></div>' },
  'v-icon': true,
  'v-tooltip': { props: ['text'], template: '<span class="tip" :data-text="text" />' },
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  dt.read.mockResolvedValue(readFixture())
})

const subjects: RiskSubject[] = [
  { kind: 'element', modelId: 'm-1', elementId: 'c-9', elementLabel: 'Gateway' },
  {
    kind: 'exposure',
    modelId: 'm-1',
    elementId: 'c-9',
    elementLabel: 'Gateway',
    exposure: { id: 'x-9', name: 'open_port', score: null, dispositionKind: null, dispositionedBy: null, dispositionedAt: null },
  },
  { kind: 'model', modelId: 'm-1', modelName: 'Shop' },
]

describe('AddRiskButton', () => {
  it.each(subjects)('opens the dialog with its $kind subject', async (subject) => {
    const w = mount(AddRiskButton, { props: { subject }, global: { stubs } })
    await flushPromises()
    await w.find('.btn').trigger('click')
    const dialog = useRiskDialogStore()
    expect(dialog.show).toBe(true)
    expect(dialog.args).toEqual({ mode: 'add', subject })
  })

  it.each(['text', 'icon'] as const)('has the focus back when the dialog closes, as %s', async (look) => {
    const w = mount(AddRiskButton, { props: { subject: subjects[0]!, look }, global: { stubs }, attachTo: document.body })
    await w.find('.btn').trigger('click')
    useRiskDialogStore().close(null)
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.btn').element)
  })

  it('counts the open risks the element supports', async () => {
    const w = mount(AddRiskButton, { props: { subject: { kind: 'element', modelId: 'm-1', elementId: 'c-1', elementLabel: 'Order service' } }, global: { stubs } })
    await flushPromises()
    expect(dt.read).toHaveBeenCalledWith('m-1')
    expect(w.text()).toBe('Add risk')
    expect(w.find('.btn').attributes('aria-label')).toBe('Add risk (2 open risks already on this element)')
    expect(w.find('.tip').attributes('data-text')).toBe('2 open risks already on this element')
  })

  it("says an exposure's count is its element's", async () => {
    const subject: RiskSubject = { ...(subjects[1] as Extract<RiskSubject, { kind: 'exposure' }>), elementId: 'c-1' }
    const w = mount(AddRiskButton, { props: { subject }, global: { stubs } })
    await flushPromises()
    expect(w.find('.btn').attributes('aria-label')).toBe("Add risk (2 open risks already on this exposure's element)")
  })

  it('reads the new model when its model changes while mounted', async () => {
    const w = mount(AddRiskButton, { props: { subject: subjects[0]! }, global: { stubs } })
    await flushPromises()
    expect(dt.read).toHaveBeenCalledWith('m-1')
    await w.setProps({ subject: { ...subjects[0]!, modelId: 'm-2' } as RiskSubject })
    await flushPromises()
    expect(dt.read).toHaveBeenCalledWith('m-2')
  })

  it('shows no count without one, and reads nothing for a model', async () => {
    const w = mount(AddRiskButton, { props: { subject: subjects[0]! }, global: { stubs } })
    await flushPromises()
    expect(w.text()).toBe('Add risk')
    expect(w.find('.btn').attributes('aria-label')).toBeUndefined()
    expect(w.find('.tip').exists()).toBe(false)
    dt.read.mockClear()
    mount(AddRiskButton, { props: { subject: subjects[2]! }, global: { stubs } })
    await flushPromises()
    expect(dt.read).not.toHaveBeenCalled()
  })

  describe('the icon look', () => {
    const element: RiskSubject = { kind: 'element', modelId: 'm-1', elementId: 'c-1', elementLabel: 'Order service' }

    /** The button's name: its own hidden text, the icon being hidden from screen readers. */
    const accessibleName = (w: ReturnType<typeof mount>) => w.find('.fab .btn .d-sr-only').text()

    it('is a raised round outlined x-large secondary button, with no visible count', async () => {
      const w = mount(AddRiskButton, { props: { subject: element, look: 'icon' }, global: { stubs } })
      await flushPromises()
      const fab = w.find('.fab')
      expect(fab.attributes('icon')).toBe('mdi-scale-balance')
      expect(fab.attributes('size')).toBe('x-large')
      expect(fab.attributes('variant')).toBe('outlined')
      expect(fab.attributes('color')).toBe('secondary')
      expect(fab.attributes('elevation')).toBe('4')
      // The only text is the hidden name: no badge, no visible count.
      expect(w.find('.btn').text()).toBe(accessibleName(w))
    })

    it('says the count in its name and tooltip only', async () => {
      const w = mount(AddRiskButton, { props: { subject: element, look: 'icon' }, global: { stubs } })
      await flushPromises()
      expect(accessibleName(w)).toBe('Add risk (2 open risks already on this element)')
      expect(w.find('.tip').attributes('data-text')).toBe('2 open risks already on this element')
    })

    it('is still named without a count', async () => {
      const w = mount(AddRiskButton, { props: { subject: subjects[2]!, look: 'icon' }, global: { stubs } })
      await flushPromises()
      expect(accessibleName(w)).toBe('Add risk')
      expect(w.find('.tip').attributes('data-text')).toBe('Add risk')
    })

    it("takes its host's spacing once, on a wrapper, not on the fab as well", async () => {
      const w = mount(AddRiskButton, { props: { subject: element, look: 'icon' }, attrs: { class: 'my-3' }, global: { stubs } })
      await flushPromises()
      expect(w.classes()).toContain('my-3')
      expect(w.find('.fab').classes()).not.toContain('my-3')
    })

    it('opens the dialog', async () => {
      const w = mount(AddRiskButton, { props: { subject: element, look: 'icon' }, global: { stubs } })
      await flushPromises()
      await w.find('.btn').trigger('click')
      expect(useRiskDialogStore().args).toEqual({ mode: 'add', subject: element })
    })
  })
})
