// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { deferred } from './linkValuesHarness'

/**
 * Leaving an element with unsaved edits. A click on another element also leaves the field, which saves it: that save is
 * waited for, and the question is asked only when something is still unsaved after it.
 */

const flow = reactive<Record<string, any>>({
  selectedItem: null,
  modelId: 'model-1',
  defaultBoundary: null,
  defaultBoundaryId: 'b-default',
  controls: [],
  edges: [],
  dataItems: [],
  isOperationLoading: () => false,
  isPendingNode: () => false,
  setSelectedItem: ({ item }: { item: unknown }) => { flow.selectedItem = item },
  getExposures: vi.fn().mockResolvedValue([]),
  getComponentClass: vi.fn().mockResolvedValue(null),
  getComponentRepresentedModel: vi.fn().mockResolvedValue(null),
  getAttributesFromClassRelationship: vi.fn().mockResolvedValue({}),
  updateNode: vi.fn(),
})

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => flow }))
vi.mock('@/stores/linkValuesStore', async () => (await import('./linkValuesHarness')).inertLinkValuesStore())
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }),
}))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import SettingsWindow from '../SettingsWindow.vue'
import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'

const element = (id: string, label: string) => ({ id, type: 'PROCESS', position: { x: 0, y: 0 }, data: { label, description: '', controls: [], dataItems: [] } })
const go = async (id: string) => {
  flow.setSelectedItem({ item: element(id, id) })
  await flushPromises()
}

let w: VueWrapper<any>
let valid = true
const asked = () => w.findComponent(UnsavedChangesPrompt).props('show')
const general = () => w.findComponent({ name: 'SettingsGeneralTab' })
const rename = async (name: string) => {
  general().vm.$emit('update:formData', { ...general().props('formData'), name })
  await flushPromises()
}
/** Leaving the field, which saves it. */
const blur = () => general().vm.$emit('saveItem')

beforeEach(async () => {
  vi.clearAllMocks()
  valid = true
  flow.updateNode.mockResolvedValue(true)
  flow.selectedItem = element('a', 'Web')
  w = mount(SettingsWindow, {
    props: { freshlyCreatedId: null },
    shallow: true,
    global: { stubs: { teleport: true, VForm: { template: '<form><slot /></form>', methods: { validate: () => Promise.resolve({ valid }) } } } },
  })
  await flushPromises()
})
afterEach(() => w.unmount())

describe('leaving while the edit is being saved', () => {
  it('goes on without a question once the save has stored it', async () => {
    const save = deferred<boolean>()
    flow.updateNode.mockReturnValueOnce(save.promise)
    await rename('Portal')
    blur()
    await go('b')
    expect(flow.selectedItem.id).toBe('a')
    expect(asked()).toBe(false)
    save.resolve(true)
    await flushPromises()
    expect(asked()).toBe(false)
    expect(flow.selectedItem.id).toBe('b')
  })

  it('asks when that save fails, the edit kept', async () => {
    const save = deferred<boolean>()
    flow.updateNode.mockReturnValueOnce(save.promise)
    await rename('Portal')
    blur()
    await go('b')
    save.resolve(false)
    await flushPromises()
    expect(asked()).toBe(true)
    expect(flow.selectedItem.id).toBe('a')
    expect(general().props('formData').name).toBe('Portal')
  })

  it('goes to the element picked last', async () => {
    const save = deferred<boolean>()
    flow.updateNode.mockReturnValueOnce(save.promise)
    await rename('Portal')
    blur()
    await go('b')
    await go('c')
    save.resolve(true)
    await flushPromises()
    expect(flow.selectedItem.id).toBe('c')
  })

  it('stays on an element picked after the edit was taken back, when the save ends', async () => {
    const save = deferred<boolean>()
    flow.updateNode.mockReturnValueOnce(save.promise)
    await rename('Portal')
    blur()
    await go('b')
    await w.find('.settings-revert').trigger('click')
    await go('c')
    expect(flow.selectedItem.id).toBe('c')
    save.resolve(true)
    await flushPromises()
    expect(flow.selectedItem.id).toBe('c')
    expect(asked()).toBe(false)
  })
})

describe('Revert', () => {
  it('takes the edit back and saves nothing: pressing it does not leave the field', async () => {
    await rename('Portal')
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    w.find('.settings-revert').element.dispatchEvent(press)
    // what a browser moves the focus by: with it, the field would be left, and saved, before the click
    expect(press.defaultPrevented).toBe(true)
    await w.find('.settings-revert').trigger('click')
    await flushPromises()
    expect(general().props('formData').name).toBe('Web')
    expect(flow.updateNode).not.toHaveBeenCalled()
  })

  it('leaves nothing to save when the field is left after it', async () => {
    await rename('Portal')
    await w.find('.settings-revert').trigger('click')
    blur()
    await flushPromises()
    expect(flow.updateNode).not.toHaveBeenCalled()
  })
})

describe('leaving with an edit nothing is saving', () => {
  beforeEach(async () => {
    await rename('Portal')
    await go('b')
  })

  it('asks, and Keep Editing stays with the edit', async () => {
    expect(asked()).toBe(true)
    w.findComponent(UnsavedChangesPrompt).vm.$emit('keep-editing')
    await flushPromises()
    expect(asked()).toBe(false)
    expect(flow.selectedItem.id).toBe('a')
    expect(general().props('formData').name).toBe('Portal')
  })

  it('goes on after Discard, saving nothing', async () => {
    w.findComponent(UnsavedChangesPrompt).vm.$emit('discard')
    await flushPromises()
    expect(flow.selectedItem.id).toBe('b')
    expect(flow.updateNode).not.toHaveBeenCalled()
  })

  it('saves and goes on after Save & Continue', async () => {
    expect(w.findComponent(UnsavedChangesPrompt).props('saveLabel')).toBe('Save & Continue')
    w.findComponent(UnsavedChangesPrompt).vm.$emit('save-and-close')
    await flushPromises()
    expect(flow.updateNode).toHaveBeenCalledTimes(1)
    expect(flow.selectedItem.id).toBe('b')
  })

  it('stays with the edit when that save fails', async () => {
    flow.updateNode.mockResolvedValue(false)
    w.findComponent(UnsavedChangesPrompt).vm.$emit('save-and-close')
    await flushPromises()
    expect(asked()).toBe(false)
    expect(flow.selectedItem.id).toBe('a')
    expect(general().props('formData').name).toBe('Portal')
  })
})

describe('a field that is not valid', () => {
  const openTab = () => w.vm.tab
  const said = () => w.emitted('update:snackBar')?.map(([bar]) => (bar as { message: string }).message)
  beforeEach(async () => {
    valid = false
    await rename('Po')
    w.vm.tab = 'attributes'
    await flushPromises()
  })

  it.each([
    ['Save', () => w.find('form').trigger('submit')],
    ['Save & Continue', async () => {
      await go('b')
      w.findComponent(UnsavedChangesPrompt).vm.$emit('save-and-close')
    }],
  ])('is shown on its tab, with a message, when it stops %s', async (_name, act) => {
    await act()
    await flushPromises()
    expect(openTab()).toBe('general')
    expect(said()).toEqual(['Please fix the highlighted fields before saving.'])
    expect(flow.selectedItem.id).toBe('a')
    expect(flow.updateNode).not.toHaveBeenCalled()
  })

  it('does not hold back someone who only left it for another tab', async () => {
    blur()
    await flushPromises()
    expect(openTab()).toBe('attributes')
    expect(said()).toBeUndefined()
  })
})

describe('the dot in the window\'s title', () => {
  it('is told when something becomes unsaved, and when it is saved', async () => {
    const last = () => w.emitted('update:dirty')?.at(-1)
    await rename('Portal')
    expect(last()).toEqual([true])
    blur()
    await flushPromises()
    expect(last()).toEqual([false])
  })
})

describe('Delete', () => {
  it('is offered for a selected element, not for the model\'s own boundary or with nothing selected', async () => {
    expect(w.find('.settings-delete').exists()).toBe(true)
    flow.defaultBoundary = flow.selectedItem
    await flushPromises()
    expect(w.find('.settings-delete').exists()).toBe(false)
    flow.defaultBoundary = null
    flow.selectedItem = null
    await flushPromises()
    expect(w.find('.settings-delete').exists()).toBe(false)
  })
})
