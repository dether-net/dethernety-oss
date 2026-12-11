// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, reactive, type PropType } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

/**
 * The host's classification dialog for a data item, opened through the classify store: the picker it shows, when it
 * asks before a bind, the bind and what the open resolves with, a failed bind, a bind in flight, and closing on a
 * route change.
 */

const route = reactive({ path: '/analysisresults' })
vi.mock('vue-router', () => ({ useRoute: () => route }))

const flow = {
  modelId: 'M1' as string | null,
  items: [] as Array<{ id: string, name: string, description?: string, dataClass?: { id: string, name: string } | null }>,
  updateDataItem: vi.fn(),
  getDataClass: vi.fn(),
  isOperationLoading: vi.fn(),
}
vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => ({
    get modelId () { return flow.modelId },
    getDataItem: ({ dataItemId }: { dataItemId: string }) => flow.items.find(item => item.id === dataItemId),
    updateDataItem: flow.updateDataItem,
    getDataClass: flow.getDataClass,
    isOperationLoading: flow.isOperationLoading,
  }),
}))

import ClassifyDataItemDialog from '../ClassifyDataItemDialog.vue'
import { useClassifyDataItemStore } from '@/stores/classifyDataItemStore'

const ClassPickerStub = defineComponent({
  name: 'ClassPicker',
  props: {
    modelValue: { type: String as PropType<string | null>, default: null },
    classLabel: { type: String, default: '' },
    elementName: { type: String, default: '' },
    elementDescription: { type: String, default: '' },
    modelId: { type: String as PropType<string | undefined>, default: undefined },
    disabled: { type: Boolean, default: false },
    currentClassName: { type: String as PropType<string | null>, default: null },
  },
  emits: ['commit-request'],
  // Every render's class and class name, so a case can tell whether the two were ever shown out of step.
  setup: props => () => {
    pickerRenders.push({ modelValue: props.modelValue, currentClassName: props.currentClassName })
    return h('div', { class: 'stub-picker' })
  },
})
const pickerRenders: Array<{ modelValue: string | null, currentClassName: string | null }> = []

const ConfirmStub = defineComponent({
  name: 'ConfirmClassOrModelChangeDialog',
  props: { show: { type: Boolean, default: false }, mode: { type: String, default: 'change' } },
  emits: ['commit-and-change', 'discard-and-change', 'cancel'],
  setup: (props, { emit }) => () => props.show
    ? h('div', { class: 'stub-confirm' }, [
      h('button', { class: 'confirm-ok', onClick: () => emit('commit-and-change') }),
      h('button', { class: 'confirm-cancel', onClick: () => emit('cancel') }),
    ])
    : null,
})

const VDialogStub = defineComponent({
  name: 'VDialog',
  inheritAttrs: false,
  props: { modelValue: { type: Boolean, default: false }, persistent: { type: Boolean, default: false } },
  emits: ['update:modelValue'],
  setup: (props, { slots, attrs }) => () => props.modelValue
    ? h('div', { ...attrs, class: 'stub-dialog', 'data-persistent': String(props.persistent) }, slots.default?.())
    : null,
})

const VBtnStub = defineComponent({
  name: 'VBtn',
  props: { disabled: { type: Boolean, default: false } },
  setup: (props, { slots }) => () => h('button', { type: 'button', disabled: props.disabled }, slots.default?.()),
})

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

let wrapper: VueWrapper | null = null
let store: ReturnType<typeof useClassifyDataItemStore>

const mountDialog = async () => {
  wrapper = mount(ClassifyDataItemDialog, {
    global: {
      components: { VDialog: VDialogStub, VBtn: VBtnStub },
      stubs: { ClassPicker: ClassPickerStub, ConfirmClassOrModelChangeDialog: ConfirmStub },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const picker = (w: VueWrapper) => w.findComponent(ClassPickerStub)
const pick = async (w: VueWrapper, classId: string) => {
  picker(w).vm.$emit('commit-request', { classId })
  await flushPromises()
}

const peek = async <T>(promise: Promise<T>) => {
  let state: { settled: false } | { settled: true, value: T } = { settled: false }
  promise.then(value => { state = { settled: true, value } })
  await flushPromises()
  return state
}

beforeEach(() => {
  vi.resetAllMocks()
  pickerRenders.length = 0
  setActivePinia(createPinia())
  route.path = '/analysisresults'
  flow.modelId = 'M1'
  flow.items = []
  flow.updateDataItem.mockResolvedValue(true)
  flow.getDataClass.mockResolvedValue({ id: 'c2', name: 'Card data' })
  flow.isOperationLoading.mockReturnValue(false)
  store = useClassifyDataItemStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('what the dialog shows', () => {
  it('names the item in its title and feeds the picker the item, label DATA, its model and its class', async () => {
    flow.items = [{ id: 'd1', name: 'Card', description: 'Card numbers', dataClass: { id: 'c1', name: 'Payment card' } }]
    const w = await mountDialog()
    void store.open({ dataItemId: 'd1' })
    await flushPromises()
    expect(w.find('.classify-title').text()).toBe('Classify Card')
    expect(picker(w).props()).toMatchObject({
      classLabel: 'DATA', elementName: 'Card', elementDescription: 'Card numbers', modelId: 'M1',
      modelValue: 'c1', currentClassName: 'Payment card', disabled: false,
    })
  })

  it('says "data item" in its title for an item with no name', async () => {
    const w = await mountDialog()
    void store.open({ dataItemId: 'd9' })
    await flushPromises()
    expect(w.find('.classify-title').text()).toBe('Classify data item')
  })
})

describe('a pick', () => {
  it('binds at once an item the editor holds with no class, and resolves with the bound class and its name', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(w.find('.stub-confirm').exists()).toBe(false)
    expect(flow.updateDataItem).toHaveBeenCalledWith({ dataItemId: 'd1', classId: 'c2' })
    expect(flow.getDataClass).toHaveBeenCalledWith({ dataClassId: 'c2' })
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
    expect(w.find('.stub-dialog').exists()).toBe(false)
  })

  it('asks first for an item with a class: Cancel there binds nothing and keeps the dialog; Confirm binds', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c1', name: 'Payment card' } }]
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(w.find('.stub-confirm').exists()).toBe(true)
    expect(flow.updateDataItem).not.toHaveBeenCalled()
    await w.find('.confirm-cancel').trigger('click')
    await flushPromises()
    expect(w.find('.stub-confirm').exists()).toBe(false)
    expect(w.find('.stub-dialog').exists()).toBe(true)
    expect((await peek(result)).settled).toBe(false)
    await pick(w, 'c2')
    await w.find('.confirm-ok').trigger('click')
    await flushPromises()
    expect(flow.updateDataItem).toHaveBeenCalledWith({ dataItemId: 'd1', classId: 'c2' })
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
  })

  it('asks first for an item the editor does not hold: it may have a class the host cannot see', async () => {
    const w = await mountDialog()
    void store.open({ dataItemId: 'd9', name: 'Keys' })
    await flushPromises()
    await pick(w, 'c2')
    expect(w.find('.stub-confirm').exists()).toBe(true)
    expect(flow.updateDataItem).not.toHaveBeenCalled()
  })

  it('does nothing for the class the item already has', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c1', name: 'Payment card' } }]
    const w = await mountDialog()
    void store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c1')
    expect(w.find('.stub-confirm').exists()).toBe(false)
    expect(flow.updateDataItem).not.toHaveBeenCalled()
  })

  it('names the class "" when its name cannot be read after the bind', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    flow.getDataClass.mockRejectedValue(new Error('offline'))
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: '' })
  })

  it('binds nothing while the item is being saved elsewhere, and says so', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    flow.isOperationLoading.mockImplementation((key: string) => key === 'updateDataItem-d1')
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(flow.updateDataItem).not.toHaveBeenCalled()
    expect(w.find('.classify-message').text()).toBe('This item is being saved. Try again in a moment.')
    expect((await peek(result)).settled).toBe(false)
  })
})

describe('an open waiting behind a bind on the same item', () => {
  it('shows the class the bind set, and asks before rebinding it', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    const bind = deferred<boolean>()
    flow.updateDataItem.mockReturnValueOnce(bind.promise)
    const w = await mountDialog()
    const first = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    const second = store.open({ dataItemId: 'd1' })
    // The bind lands, and the editor's copy of the item follows it.
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c2', name: 'Card data' } }]
    bind.resolve(true)
    expect(await first).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
    await flushPromises()
    expect(picker(w).props()).toMatchObject({ modelValue: 'c2', currentClassName: 'Card data' })
    await pick(w, 'c3')
    expect(w.find('.stub-confirm').exists()).toBe(true)
    expect(flow.updateDataItem).toHaveBeenCalledTimes(1)
    expect((await peek(second)).settled).toBe(false)
  })
})

describe('the confirmation', () => {
  it('adds no layout box of its own: its host is hidden, its dialog an overlay', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c1', name: 'Payment card' } }]
    const w = await mountDialog()
    void store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(w.find('.stub-confirm').classes()).toContain('d-none')
  })

  it('goes when a newer open supersedes the one it asked for', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c1', name: 'Payment card' } }]
    const w = await mountDialog()
    void store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    void store.open({ dataItemId: 'd2' })
    await flushPromises()
    expect(w.find('.stub-confirm').exists()).toBe(false)
  })

  it('goes on a route change', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c1', name: 'Payment card' } }]
    const w = await mountDialog()
    void store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    route.path = '/dataflow'
    await flushPromises()
    expect(w.find('.stub-confirm').exists()).toBe(false)
  })
})

describe('a failed bind', () => {
  it('shows its own message when the write throws, and stays open and unsettled', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    flow.updateDataItem.mockRejectedValueOnce(new Error('network'))
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(w.find('.classify-message').text()).toBe('The class could not be set. Try again, or close.')
    expect((await peek(result)).settled).toBe(false)
    expect(store.writing).toBe(false)
  })

  it('shows its own message, stays open and unsettled, and lets the person try again', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    flow.updateDataItem.mockResolvedValueOnce(false)
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    expect(w.find('.classify-message').text()).toBe('The class could not be set. Try again, or close.')
    expect(w.find('.stub-dialog').exists()).toBe(true)
    expect((await peek(result)).settled).toBe(false)
    await pick(w, 'c2')
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
  })
})

describe('a bind in flight', () => {
  it('makes the dialog persistent, the picker and Cancel disabled, and shows the bound class with its name before it closes', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    const bind = deferred<boolean>()
    const name = deferred<{ id: string, name: string }>()
    flow.updateDataItem.mockReturnValue(bind.promise)
    flow.getDataClass.mockReturnValue(name.promise)
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    expect(w.find('.stub-dialog').attributes('data-persistent')).toBe('false')
    await pick(w, 'c2')
    expect(w.find('.stub-dialog').attributes('data-persistent')).toBe('true')
    expect(picker(w).props('disabled')).toBe(true)
    expect(w.find('.classify-cancel').attributes('disabled')).toBeDefined()
    bind.resolve(true)
    await flushPromises()
    // Not yet: the class shows only with its name, never beside the old name (or none), which reads as retired.
    expect(picker(w).props('modelValue')).toBeNull()
    name.resolve({ id: 'c2', name: 'Card data' })
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
    expect(pickerRenders).toContainEqual({ modelValue: 'c2', currentClassName: 'Card data' })
    expect(pickerRenders.filter(r => r.modelValue === 'c2' && r.currentClassName !== 'Card data')).toEqual([])
  })

  it('waits for the bind on Esc, then resolves with its real result', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    const bind = deferred<boolean>()
    flow.updateDataItem.mockReturnValue(bind.promise)
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    await w.find('.stub-dialog').trigger('keydown', { key: 'Escape' })
    expect((await peek(result)).settled).toBe(false)
    bind.resolve(true)
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
    await flushPromises()
    expect(w.find('.stub-dialog').exists()).toBe(false)
  })
})

describe('closing', () => {
  it('resolves with null on Cancel', async () => {
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await w.find('.classify-cancel').trigger('click')
    expect(await result).toBeNull()
  })

  it('resolves with null on an outside click', async () => {
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    w.findComponent(VDialogStub).vm.$emit('update:modelValue', false)
    expect(await result).toBeNull()
  })

  it('resolves with null on Esc', async () => {
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await w.find('.stub-dialog').trigger('keydown', { key: 'Escape' })
    expect(await result).toBeNull()
  })

  it('closes on a route change, with null', async () => {
    await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    route.path = '/dataflow'
    expect(await result).toBeNull()
  })

  it('waits for a bind in flight on a route change, then resolves with its real result', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    const bind = deferred<boolean>()
    flow.updateDataItem.mockReturnValue(bind.promise)
    const w = await mountDialog()
    const result = store.open({ dataItemId: 'd1' })
    await flushPromises()
    await pick(w, 'c2')
    route.path = '/dataflow'
    await flushPromises()
    expect((await peek(result)).settled).toBe(false)
    bind.resolve(true)
    expect(await result).toEqual({ dataItemId: 'd1', classId: 'c2', className: 'Card data' })
  })
})
