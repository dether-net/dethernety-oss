// @vitest-environment happy-dom
/**
 * DataDialog's Delete: in its foot, at the start, apart from Save, for an item that exists. It asks its host to delete
 * the item from the model (the host confirms first and deletes); a dialog creating an item has nothing to delete.
 *
 * Harness as DataDialog.controls.test.ts: no Pinia, the stores mocked directly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shallowMount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

const mocks = vi.hoisted(() => ({
  flow: {
    getDataItem: vi.fn(),
    getDataClass: vi.fn().mockResolvedValue(null),
    getExposures: vi.fn().mockResolvedValue([]),
    getAttributesFromClassRelationship: vi.fn().mockResolvedValue({}),
    updateDataItem: vi.fn().mockResolvedValue(true),
    isOperationLoading: vi.fn().mockReturnValue(false),
    createDataItem: vi.fn().mockResolvedValue({ id: 'd1' }),
    controls: [],
    selectedItem: { id: 'el1' } as { id: string } | null,
    modelId: 'm1',
  },
}))

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => mocks.flow }))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import DataDialog from '../DataDialog.vue'

// A native button, its other props kept as attributes, so focus can land on it.
const stubs = {
  'v-hover': { template: '<div><slot :isHovering="false" :props="{}" /></div>' },
  'v-btn': { template: '<button type="button"><slot /></button>' },
}

let mounted: VueWrapper[] = []
const mountDialog = async (props: { action: string; id: string | null }) => {
  const w = shallowMount(DataDialog, {
    props: { show: true, ...props },
    global: { stubs, renderStubDefaultSlot: true },
    attachTo: document.body,
  })
  mounted.push(w)
  await flushPromises()
  return w
}

afterEach(() => {
  for (const w of mounted) w.unmount()
  mounted = []
})

const deleteButton = (w: Awaited<ReturnType<typeof mountDialog>>) => w.find('.data-dialog-delete')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.flow.isOperationLoading.mockReturnValue(false)
  mocks.flow.getDataItem.mockImplementation(() => ({ name: 'Cards', description: '', dataClass: null, controls: [] }))
})

describe('the Data dialog\'s Delete', () => {
  it('is in the foot, before Save and apart from it, named "Delete <name> from the model"', async () => {
    const w = await mountDialog({ action: 'edit', id: 'd1' })
    const button = deleteButton(w)
    expect(button.attributes('aria-label')).toBe('Delete Cards from the model')
    // Delete, then the spacer, then Save: at the foot's start, apart from Save.
    const html = w.find('.dialog-foot').html()
    const at = (text: string) => html.indexOf(text)
    expect(at('data-dialog-delete')).toBeGreaterThan(-1)
    expect(at('data-dialog-delete')).toBeLessThan(at('v-spacer'))
    expect(at('v-spacer')).toBeLessThan(at('mdi-content-save'))
  })

  it('asks the host to delete the item, and leaves the confirm to it', async () => {
    const w = await mountDialog({ action: 'edit', id: 'd1' })
    await deleteButton(w).trigger('click')
    expect(w.emitted('delete-data')).toEqual([['d1']])
  })

  it('is not there while the dialog creates an item', async () => {
    const w = await mountDialog({ action: 'create', id: null })
    expect(deleteButton(w).exists()).toBe(false)
  })

  it('is named with the saved name while a new one is typed', async () => {
    const w = await mountDialog({ action: 'edit', id: 'd1' })
    ;(w.vm as unknown as { name: string }).name = 'Card numbers'
    await flushPromises()
    expect(deleteButton(w).attributes('aria-label')).toBe('Delete Cards from the model')
  })

  it('comes once the item is created, and asks to delete that item', async () => {
    mocks.flow.createDataItem.mockResolvedValue({ id: 'd9' })
    mocks.flow.getDataItem.mockImplementation(() => ({ name: 'Tokens', description: '', dataClass: null, controls: [] }))
    const w = await mountDialog({ action: 'create', id: null })
    const vm = w.vm as unknown as { name: string, onSubmit: () => Promise<void> }
    vm.name = 'Tokens'
    await vm.onSubmit()
    await flushPromises()
    expect(deleteButton(w).attributes('aria-label')).toBe('Delete Tokens from the model')
    await deleteButton(w).trigger('click')
    expect(w.emitted('delete-data')).toEqual([['d9']])
  })

  it('creates one item for two presses of Create, and shows it is busy until it exists', async () => {
    let created: (item: { id: string }) => void = () => {}
    mocks.flow.createDataItem.mockClear()
    mocks.flow.createDataItem.mockReturnValueOnce(new Promise(resolve => { created = resolve }))
    const w = await mountDialog({ action: 'create', id: null })
    const vm = w.vm as unknown as { name: string, onSubmit: () => Promise<void> }
    vm.name = 'Tokens'
    const first = vm.onSubmit()
    await vm.onSubmit()
    expect(w.findComponent({ name: 'DialogFoot' }).props('saving')).toBe(true)
    created({ id: 'd9' })
    await first
    await flushPromises()
    expect(mocks.flow.createDataItem).toHaveBeenCalledTimes(1)
    expect(w.findComponent({ name: 'DialogFoot' }).props('saving')).toBe(false)
  })

  it('takes focus when its host asks for it', async () => {
    const w = await mountDialog({ action: 'edit', id: 'd1' })
    ;(w.vm as unknown as { focusDelete: () => void }).focusDelete()
    expect(document.activeElement).toBe(deleteButton(w).element)
  })
})

describe('the Data dialog and the browser\'s Back', () => {
  // What Vuetify's dialog does on Back while it is the top overlay, closeOnBack being its default: it stops the
  // navigation, and closes unless persistent, saying so by update:modelValue. With closeOnBack off, Back navigates.
  const VDialogStub = defineComponent({
    name: 'VDialog',
    props: { modelValue: Boolean, persistent: Boolean, closeOnBack: { type: Boolean, default: true } },
    emits: ['update:modelValue', 'click:outside'],
    setup (props, { emit, slots, expose }) {
      expose({
        back: (): 'navigates' | 'stopped' => {
          if (!props.closeOnBack) return 'navigates'
          if (!props.persistent) emit('update:modelValue', false)
          return 'stopped'
        },
        // A click outside: Vuetify says so, and closes unless persistent.
        clickOutside: () => {
          emit('click:outside')
          if (!props.persistent) emit('update:modelValue', false)
        },
      })
      return () => (props.modelValue ? h('div', { class: 'stub-v-dialog' }, slots.default?.()) : null)
    },
  })
  type Overlay = { back: () => 'navigates' | 'stopped', clickOutside: () => void }
  const mountWithOverlay = async () => {
    const w = shallowMount(DataDialog, {
      props: { show: true, action: 'edit', id: 'd1' },
      global: { stubs: { ...stubs, 'v-dialog': VDialogStub }, renderStubDefaultSlot: true },
      attachTo: document.body,
    })
    mounted.push(w)
    await flushPromises()
    return { w, overlay: w.findComponent(VDialogStub).vm as unknown as Overlay }
  }
  const told = (w: VueWrapper) => (w.emitted('data-added') ?? []).length + (w.emitted('cancel-data') ?? []).length

  it('closes on Back when clean, and tells its owner once', async () => {
    const { w, overlay } = await mountWithOverlay()
    expect(overlay.back()).toBe('stopped')
    await flushPromises()
    expect(w.find('.stub-v-dialog').exists()).toBe(false)
    expect(told(w)).toBe(1)
  })

  it('stays on Back while it holds unsaved edits: Back is stopped, its edits kept, its owner told nothing', async () => {
    const { w, overlay } = await mountWithOverlay()
    ;(w.vm as unknown as { name: string }).name = 'Card numbers'
    await flushPromises()
    expect(overlay.back()).toBe('stopped')
    await flushPromises()
    expect(w.find('.stub-v-dialog').exists()).toBe(true)
    expect((w.vm as unknown as { name: string }).name).toBe('Card numbers')
    expect(told(w)).toBe(0)
  })

  it('tells its owner once when a click outside closes it clean', async () => {
    const { w, overlay } = await mountWithOverlay()
    overlay.clickOutside()
    await flushPromises()
    expect(told(w)).toBe(1)
  })
})
