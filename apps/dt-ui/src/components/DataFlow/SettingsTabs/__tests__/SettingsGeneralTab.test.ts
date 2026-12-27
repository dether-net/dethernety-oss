// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'

const mockStore = reactive<{ selectedItem: unknown; modelId: string | undefined }>({
  selectedItem: {
    id: 'n-1',
    type: 'PROCESS',
    position: { x: 0, y: 0 },
  },
  modelId: 'model-1',
})

vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => mockStore,
}))

import SettingsGeneralTab from '../SettingsGeneralTab.vue'

const stubs = {
  ClassPicker: {
    name: 'ClassPicker',
    template:
      '<div class="ClassPicker-stub">'
      + '<button class="stub-commit" @click="$emit(\'commit-request\', { classId: \'cls-new\' })">commit</button>'
      + '<button class="stub-focus" @click="$emit(\'picker:focus\')">focus</button>'
      + '<button class="stub-blur" @click="$emit(\'picker:blur\')">blur</button>'
      + '<button class="stub-browse-open" @click="$emit(\'picker:browse-open\')">browse-open</button>'
      + '<button class="stub-browse-close" @click="$emit(\'picker:browse-close\')">browse-close</button>'
      + '<button class="stub-remove" @click="$emit(\'remove-request\')">remove</button>'
      + '</div>',
    props: ['modelValue', 'classLabel', 'componentType', 'elementName', 'elementDescription', 'modelId', 'currentClassName', 'heading', 'loading', 'removable'],
    emits: ['commit-request', 'remove-request', 'picker:focus', 'picker:blur', 'picker:browse-open', 'picker:browse-close'],
  },
  ConfirmClassOrModelChangeDialog: {
    name: 'ConfirmClassOrModelChangeDialog',
    template:
      '<div class="confirm-dialog-stub" :data-mode="mode" v-if="show">'
      + '<button class="stub-dlg-commit" @click="$emit(\'commit-and-change\')">commit-and-change</button>'
      + '<button class="stub-dlg-discard" @click="$emit(\'discard-and-change\')">discard-and-change</button>'
      + '<button class="stub-dlg-cancel" @click="$emit(\'cancel\')">cancel</button>'
      + '</div>',
    props: ['show', 'hasDirtyEdits', 'mode'],
    emits: ['commit-and-change', 'discard-and-change', 'cancel'],
  },
  ContentChooserDialog: { name: 'ContentChooserDialog', template: '<div class="content-select-stub" />', props: ['show'], emits: ['close', 'select'] },
  'v-card': { template: '<div class="v-card"><slot /></div>' },
  'v-container': { template: '<div class="v-container"><slot /></div>' },
  'v-row': { template: '<div class="v-row"><slot /></div>' },
  'v-col': { template: '<div class="v-col"><slot /></div>' },
  'v-text-field': {
    template:
      '<div class="v-text-field-wrapper" :class="$attrs.class">'
      + '<input class="v-text-field" :value="modelValue" @focus="$emit(\'focus\')" @blur="$emit(\'blur\')" @input="$emit(\'update:modelValue\', $event.target.value)" />'
      + '</div>',
    props: ['modelValue', 'label', 'required', 'rules', 'readonly', 'disabled'],
    emits: ['focus', 'blur', 'update:modelValue'],
  },
  'v-textarea': {
    template:
      '<textarea class="v-textarea" :value="modelValue" @blur="$emit(\'blur\')" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    props: ['modelValue', 'label', 'rules'],
    emits: ['blur', 'update:modelValue'],
  },
  'v-tooltip': { template: '<div class="v-tooltip"><slot name="activator" :props="{}" /></div>' },
  'v-btn': {
    template: '<button class="v-btn" @click="$emit(\'click\')"><slot /></button>',
    emits: ['click'],
  },
  'v-icon': true,
  'v-alert': { template: '<div class="v-alert"><slot /></div>' },
}

const defaultProps = {
  formData: {
    name: 'auth',
    class: '',
    model: '',
    modelName: '',
    description: '',
    category: '',
  },
  isFromClass: true,
  crownJewel: false,
  itemClass: null,
  representedModel: null,
}

const propsWithPriorClass = {
  ...defaultProps,
  formData: { ...defaultProps.formData, class: 'cls-old' },
  itemClass: { id: 'cls-old', name: 'OldAuth' } as unknown as object,
}

beforeEach(() => {
  mockStore.selectedItem = {
    id: 'n-1',
    type: 'PROCESS',
    position: { x: 0, y: 0 },
  }
  mockStore.modelId = 'model-1'
})

// The store is shared: a tab left mounted would follow the next case's selection.
enableAutoUnmount(afterEach)

async function mountAndSettle(propsOverride: Record<string, unknown> = {}) {
  const wrapper = mount(SettingsGeneralTab, {
    props: { ...defaultProps, ...propsOverride },
    global: { stubs },
  })
  await nextTick()
  return wrapper
}

describe('SettingsGeneralTab — commit-request flow (no prior class)', () => {
  it('no dialog, formData.class updated, class-change-commit emitted', async () => {
    const wrapper = await mountAndSettle()
    await wrapper.find('.stub-commit').trigger('click')
    await nextTick()
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    const formDataEvents = wrapper.emitted('update:formData')
    expect(formDataEvents).toBeTruthy()
    expect((formDataEvents!.at(-1)![0] as { class: string }).class).toBe('cls-new')
    expect(wrapper.emitted('class-change-commit')).toBeTruthy()
  })
})

describe('SettingsGeneralTab — commit-request flow (class still loading)', () => {
  // Whether the element has a class is not known yet, so a pick is a possible rebind: confirm it.
  it('has the picker wait, and the class-or-model choice, and a pick still asks for confirmation', async () => {
    const wrapper = await mountAndSettle({ classLoading: true })
    expect(wrapper.findComponent({ name: 'ClassPicker' }).props('loading')).toBe(true)
    expect(wrapper.findAll('.seg button').map(button => button.attributes('disabled'))).toEqual(['', ''])

    await wrapper.find('.stub-commit').trigger('click')
    await nextTick()

    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(true)
    expect(wrapper.emitted('class-change-commit')).toBeFalsy()
  })
})

describe('SettingsGeneralTab — commit-request flow (prior class, dialog gated)', () => {
  it('opens dialog without yet writing formData.class', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    await wrapper.find('.stub-commit').trigger('click')
    await nextTick()
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(true)
    expect(wrapper.emitted('update:formData')).toBeFalsy()
    expect(wrapper.emitted('class-change-commit')).toBeFalsy()
  })

  it('commit-and-change applies pending class and emits class-change-commit', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    await wrapper.find('.stub-commit').trigger('click')
    await wrapper.find('.stub-dlg-commit').trigger('click')
    await nextTick()
    const formDataEvents = wrapper.emitted('update:formData')
    expect(formDataEvents).toBeTruthy()
    expect((formDataEvents!.at(-1)![0] as { class: string }).class).toBe('cls-new')
    expect(wrapper.emitted('class-change-commit')).toBeTruthy()
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
  })

  it('cancel discards pending class; no formData write; no class-change-commit', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    await wrapper.find('.stub-commit').trigger('click')
    await wrapper.find('.stub-dlg-cancel').trigger('click')
    await nextTick()
    expect(wrapper.emitted('update:formData')).toBeFalsy()
    expect(wrapper.emitted('class-change-commit')).toBeFalsy()
    expect(wrapper.emitted('class-change-cancel')).toBeTruthy()
  })
})

describe('SettingsGeneralTab — remove-class flow', () => {
  const removeBtn = (wrapper: Awaited<ReturnType<typeof mountAndSettle>>) => wrapper.find('.stub-remove')

  it('click opens the confirm dialog in remove mode without writing formData', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    await removeBtn(wrapper).trigger('click')
    await nextTick()
    const dlg = wrapper.find('.confirm-dialog-stub')
    expect(dlg.exists()).toBe(true)
    expect(dlg.attributes('data-mode')).toBe('remove')
    expect(wrapper.emitted('update:formData')).toBeFalsy()
  })

  it('confirm clears formData.class and emits class-change-commit', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    await removeBtn(wrapper).trigger('click')
    await wrapper.find('.stub-dlg-commit').trigger('click')
    await nextTick()
    const formDataEvents = wrapper.emitted('update:formData')
    expect(formDataEvents).toBeTruthy()
    expect((formDataEvents!.at(-1)![0] as { class: string }).class).toBe('')
    expect(wrapper.emitted('class-change-commit')).toBeTruthy()
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
  })

  it('cancel is a no-op: no formData write, dialog reverts to change mode next open', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    await removeBtn(wrapper).trigger('click')
    await wrapper.find('.stub-dlg-cancel').trigger('click')
    await nextTick()
    expect(wrapper.emitted('update:formData')).toBeFalsy()
    expect(wrapper.emitted('class-change-cancel')).toBeTruthy()
    // A subsequent picker commit must open the dialog in 'change' mode —
    // the cancelled unassign must not leak its mode into the next session.
    await wrapper.find('.stub-commit').trigger('click')
    await nextTick()
    expect(wrapper.find('.confirm-dialog-stub').attributes('data-mode')).toBe('change')
  })

  it('discard-and-remove clears formData.class and emits class-change-discard', async () => {
    const wrapper = await mountAndSettle({ ...propsWithPriorClass, hasDirtyEdits: true })
    await removeBtn(wrapper).trigger('click')
    await wrapper.find('.stub-dlg-discard').trigger('click')
    await nextTick()
    const formDataEvents = wrapper.emitted('update:formData')
    expect(formDataEvents).toBeTruthy()
    expect((formDataEvents!.at(-1)![0] as { class: string }).class).toBe('')
    expect(wrapper.emitted('class-change-discard')).toBeTruthy()
  })
})

describe('SettingsGeneralTab — save-on-blur suppression', () => {
  it('picker:focus + name blur → saveItem NOT emitted; picker:blur → exactly one saveItem (coalesced)', async () => {
    const wrapper = await mountAndSettle()
    await wrapper.find('.stub-focus').trigger('click')
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    expect(wrapper.emitted('saveItem')).toBeFalsy()

    await wrapper.find('.stub-blur').trigger('click')
    await nextTick()
    const events = wrapper.emitted('saveItem')
    expect(events).toBeTruthy()
    expect(events!.length).toBe(1)
  })

  it('browse-open + name blur + browse-close → exactly one saveItem (coalesced)', async () => {
    const wrapper = await mountAndSettle()
    await wrapper.find('.stub-browse-open').trigger('click')
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    expect(wrapper.emitted('saveItem')).toBeFalsy()

    await wrapper.find('.stub-browse-close').trigger('click')
    await nextTick()
    const events = wrapper.emitted('saveItem')
    expect(events).toBeTruthy()
    expect(events!.length).toBe(1)
  })

  it('blur with no picker active fires saveItem immediately', async () => {
    const wrapper = await mountAndSettle()
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    const events = wrapper.emitted('saveItem')
    expect(events).toBeTruthy()
    expect(events!.length).toBe(1)
  })

  it('multiple blurs during suppression coalesce into one saveItem on release', async () => {
    const wrapper = await mountAndSettle()
    await wrapper.find('.stub-focus').trigger('click')
    await wrapper.find('input.v-text-field').trigger('blur')
    await wrapper.find('.v-textarea').trigger('blur')
    await nextTick()
    expect(wrapper.emitted('saveItem')).toBeFalsy()
    await wrapper.find('.stub-blur').trigger('click')
    await nextTick()
    const events = wrapper.emitted('saveItem')
    expect(events).toBeTruthy()
    expect(events!.length).toBe(1)
  })
})

describe('SettingsGeneralTab — confirm dialog gates save-on-blur (UX review B2)', () => {
  it('save does not fire while the confirm dialog is open', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    // Type in name (blur not yet)
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    // Save fired (no picker active yet) — get baseline
    const baselineEvents = wrapper.emitted('saveItem')?.length ?? 0

    // Commit-request → opens confirm dialog
    await wrapper.find('.stub-commit').trigger('click')
    await nextTick()
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(true)

    // Blur the name field while dialog is open — save must NOT fire
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    expect((wrapper.emitted('saveItem')?.length ?? 0)).toBe(baselineEvents)

    // Resolve the dialog with commit — child does NOT flush its own queue;
    // the parent's class-change-commit handler owns the save via saveAll
    // (verified independently in SettingsWindow). From the child's perspective
    // in isolation, no additional saveItem is emitted on the commit path.
    await wrapper.find('.stub-dlg-commit').trigger('click')
    await nextTick()
    expect((wrapper.emitted('saveItem')?.length ?? 0)).toBe(baselineEvents)
  })

  it('cancel path still flushes queued blurs (child retains ownership)', async () => {
    const wrapper = await mountAndSettle(propsWithPriorClass)
    // Baseline blur to establish save count
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    const baselineEvents = wrapper.emitted('saveItem')?.length ?? 0

    // Open dialog
    await wrapper.find('.stub-commit').trigger('click')
    await nextTick()

    // Blur during dialog open — queued
    await wrapper.find('input.v-text-field').trigger('blur')
    await nextTick()
    expect((wrapper.emitted('saveItem')?.length ?? 0)).toBe(baselineEvents)

    // Cancel the dialog — queued blur flushes (child retains ownership on cancel path)
    await wrapper.find('.stub-dlg-cancel').trigger('click')
    await nextTick()
    expect((wrapper.emitted('saveItem')?.length ?? 0)).toBe(baselineEvents + 1)
    expect(wrapper.emitted('class-change-commit')).toBeFalsy()
    expect(wrapper.emitted('class-change-cancel')).toBeTruthy()
  })
})

describe('SettingsGeneralTab — isFromClass toggle memory', () => {
  it('remembers last picked class across off→on toggle', async () => {
    const wrapper = await mountAndSettle({
      formData: { ...defaultProps.formData, class: 'cls-1' },
      isFromClass: true,
    })
    // toggle off
    await wrapper.setProps({ isFromClass: false, formData: { ...defaultProps.formData, class: '' } })
    await nextTick()
    // toggle back on with class cleared
    await wrapper.setProps({ isFromClass: true, formData: { ...defaultProps.formData, class: '' } })
    await nextTick()
    const formDataEvents = wrapper.emitted('update:formData')
    expect(formDataEvents).toBeTruthy()
    const restored = (formDataEvents!.at(-1)![0] as { class: string }).class
    expect(restored).toBe('cls-1')
  })
})

describe('SettingsGeneralTab — a class or a model', () => {
  const MODEL = { id: 'm-1', name: 'Payment service', description: 'The API and its database.' } as unknown as object
  const withModel = {
    ...defaultProps,
    formData: { ...defaultProps.formData, model: 'm-1', modelName: 'Payment service' },
    isFromClass: false,
    representedModel: MODEL,
  }
  type Tab = Awaited<ReturnType<typeof mountAndSettle>>
  const press = async (wrapper: Tab, text: string) => {
    await wrapper.findAll('button').find(button => button.text() === text)!.trigger('click')
  }
  const select = async (wrapper: Tab, model: object) => {
    wrapper.findComponent({ name: 'ContentChooserDialog' }).vm.$emit('select', model)
    await nextTick()
  }
  const lastForm = (wrapper: Tab) => wrapper.emitted('update:formData')?.at(-1)?.[0]

  it('shows both choices, and which one it is', async () => {
    const wrapper = await mountAndSettle()
    expect(wrapper.findAll('.seg button').map(button => [button.text(), button.attributes('aria-pressed')]))
      .toEqual([['Class', 'true'], ['Model', 'false']])
    await press(wrapper, 'Model')
    expect(wrapper.emitted('update:isFromClass')).toEqual([[false]])
  })

  it('has no choice for a data flow: its class has a heading instead', async () => {
    const wrapper = await mountAndSettle()
    expect(wrapper.findComponent({ name: 'ClassPicker' }).props('heading')).toBe('')
    mockStore.selectedItem = { id: 'f-1', source: 'a', target: 'b' }
    await nextTick()
    expect(wrapper.find('.seg').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'ClassPicker' }).props('heading')).toBe('Class')
  })

  it('shows the class the element has, not one asked for and not saved yet', async () => {
    const wrapper = await mountAndSettle({ ...propsWithPriorClass, formData: { ...defaultProps.formData, class: '' } })
    expect(wrapper.findComponent({ name: 'ClassPicker' }).props()).toMatchObject({ modelValue: 'cls-old', currentClassName: 'OldAuth' })
  })

  it('shows the model, and opens it', async () => {
    const wrapper = await mountAndSettle(withModel)
    expect(wrapper.find('.definition-name').text()).toBe('Payment service')
    expect(wrapper.find('.definition-text').text()).toBe('The API and its database.')
    await press(wrapper, 'Open')
    expect(wrapper.emitted('openModel')).toEqual([['m-1']])
  })

  it('asks before another model replaces it, and writes nothing until then', async () => {
    const wrapper = await mountAndSettle(withModel)
    await press(wrapper, 'Change')
    await select(wrapper, { id: 'm-2', name: 'Shop' })
    expect(wrapper.find('.confirm-dialog-stub').attributes('data-mode')).toBe('link-model')
    expect(lastForm(wrapper)).toBeUndefined()
    await wrapper.find('.stub-dlg-commit').trigger('click')
    expect(lastForm(wrapper)).toMatchObject({ model: 'm-2', modelName: 'Shop' })
    expect(wrapper.emitted('class-change-commit')).toHaveLength(1)
  })


  it('takes a first model without asking', async () => {
    const wrapper = await mountAndSettle({ isFromClass: false })
    await press(wrapper, 'Choose a model')
    await select(wrapper, { id: 'm-2', name: 'Shop' })
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    expect(lastForm(wrapper)).toMatchObject({ model: 'm-2', modelName: 'Shop' })
    expect(wrapper.emitted('class-change-commit')).toHaveLength(1)
  })

  it('asks before the model is removed', async () => {
    const wrapper = await mountAndSettle(withModel)
    await press(wrapper, 'Remove')
    expect(wrapper.find('.confirm-dialog-stub').attributes('data-mode')).toBe('remove-model')
    await wrapper.find('.stub-dlg-commit').trigger('click')
    expect(lastForm(wrapper)).toMatchObject({ model: '', modelName: '' })
    expect(wrapper.emitted('class-change-commit')).toHaveLength(1)
  })
})

describe('SettingsGeneralTab — crownJewel toggle', () => {
  // Only for components: the mock store's selectedItem is a PROCESS.
  it('is a labelled button that says whether it is on, and is not there for a boundary', async () => {
    const wrapper = await mountAndSettle({ crownJewel: true })
    expect(wrapper.find('.general-crown').text()).toBe('Crown jewel')
    expect(wrapper.find('.general-crown').attributes('aria-pressed')).toBe('true')
    mockStore.selectedItem = { id: 'b-1', type: 'BOUNDARY', position: { x: 0, y: 0 } }
    await nextTick()
    expect(wrapper.find('.general-crown').exists()).toBe(false)
  })

  it('emits update:crownJewel(true) when marking a non-crown component', async () => {
    const wrapper = await mountAndSettle({ crownJewel: false })
    await wrapper.find('.general-crown').trigger('click')
    expect(wrapper.emitted('update:crownJewel')).toEqual([[true]])
  })

  it('emits update:crownJewel(false) when unmarking an existing crown jewel', async () => {
    const wrapper = await mountAndSettle({ crownJewel: true })
    await wrapper.find('.general-crown').trigger('click')
    expect(wrapper.emitted('update:crownJewel')).toEqual([[false]])
  })
})
