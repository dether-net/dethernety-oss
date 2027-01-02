// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import type { Folder } from '@dethernety/dt-core'

const store = {
  error: '',
  validateFolder: vi.fn((folder: Folder) => (folder.name === 'Taken' ? ['A folder with this name already exists'] : [])),
  createFolder: vi.fn(async (_folder: Folder) => {}),
  updateFolder: vi.fn(async (_folder: Folder) => {}),
}
vi.mock('@/stores/folderStore', () => ({ useFolderStore: () => store }))

import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
import FolderDialog from '../FolderDialog.vue'

const field = defineComponent({
  props: { modelValue: String, label: String, errorMessages: Array },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', {
    'aria-label': props.label,
    value: props.modelValue,
    onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
  }),
})

const RETAIL = { id: 'r', name: 'Retail', description: 'Shops', parentFolder: { id: 'c' } } as Folder

let wrapper: VueWrapper
const open = (type: 'create' | 'edit', folder?: Folder) => {
  wrapper = mount(FolderDialog, {
    props: { show: true, type, folder },
    global: { components: { VTextField: field, VTextarea: field } },
  })
}
beforeEach(() => {
  store.error = ''
  vi.clearAllMocks()
})
afterEach(() => wrapper.unmount())

const type = (label: string, value: string) => wrapper.find(`input[aria-label="${label}"]`).setValue(value)
const banner = () => wrapper.findComponent(DialogBanner)
const foot = () => wrapper.findComponent(DialogFoot)
const prompt = () => wrapper.findComponent(UnsavedChangesPrompt)
const errorsOf = (label: string) =>
  wrapper.findAllComponents(field).find(f => f.props('label') === label)!.props('errorMessages')
const submit = async () => {
  await wrapper.find('form').trigger('submit')
  await flushPromises()
}

describe('FolderDialog, leaving the page', () => {
  it('has the browser ask while something is not saved, and only then', async () => {
    const asks = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    open('edit', RETAIL)
    expect(asks()).toBe(false)
    await type('Name', 'Retail EU')
    expect(asks()).toBe(true)
    await type('Name', 'Retail')
    expect(asks()).toBe(false)
  })
})

describe('FolderDialog, new folder', () => {
  it('says where the folder goes and what it still needs', () => {
    open('create', RETAIL)
    expect(banner().props()).toMatchObject({ title: 'New folder in Retail', dirty: false })
    expect(foot().props()).toMatchObject({ mainLabel: 'Create', mainDisabled: true, hint: 'Give it a name to save it' })
    wrapper.unmount()
    open('create')
    expect(banner().props('title')).toBe('New folder in Home')
  })

  it('creates it in that folder, and closes', async () => {
    open('create', RETAIL)
    await type('Name', '  EU ')
    await type('Description', 'Shops in the EU')
    expect(foot().props()).toMatchObject({ mainDisabled: false, hint: '', error: '' })
    await submit()
    expect(store.createFolder).toHaveBeenCalledWith({ id: undefined, name: 'EU', description: 'Shops in the EU', parentFolder: RETAIL })
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('does not create one without a name', async () => {
    open('create')
    await type('Name', '   ')
    await submit()
    expect(store.createFolder).not.toHaveBeenCalled()
  })
})

describe('FolderDialog, edit', () => {
  it('has nothing to save until something changes', async () => {
    open('edit', RETAIL)
    expect(banner().props('title')).toBe('Folder: Retail')
    expect(foot().props()).toMatchObject({ mainLabel: 'Save', mainDisabled: true, hint: 'No changes to save' })
    await type('Description', 'Web shops')
    expect(banner().props('dirty')).toBe(true)
    await submit()
    expect(store.updateFolder).toHaveBeenCalledWith({ id: 'r', name: 'Retail', description: 'Web shops', parentFolder: { id: 'c' } })
  })

  it('says why a name cannot be saved, before it is sent', async () => {
    open('edit', RETAIL)
    await type('Name', 'Taken')
    expect(errorsOf('Name')).toEqual(['A folder with this name already exists'])
    expect(foot().props('mainDisabled')).toBe(true)
    await submit()
    expect(store.updateFolder).not.toHaveBeenCalled()
  })

  it('puts what is wrong with the description under it', async () => {
    store.validateFolder.mockImplementationOnce(() => []).mockImplementationOnce(() => ['Description must be less than 500 characters'])
    open('edit', RETAIL)
    expect(errorsOf('Description')).toEqual([])
    await type('Description', 'x'.repeat(501))
    expect(errorsOf('Description')).toEqual(['Description must be less than 500 characters'])
    expect(errorsOf('Name')).toEqual([])
    expect(foot().props('mainDisabled')).toBe(true)
  })

  it('stays open with the reason when the save fails, and can be saved again', async () => {
    store.updateFolder.mockRejectedValueOnce(new Error('network'))
    store.error = 'Connection failed'
    open('edit', RETAIL)
    await type('Name', 'Stores')
    await submit()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(foot().props()).toMatchObject({ error: 'Connection failed', saving: false, mainDisabled: false })
    await submit()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})

describe('FolderDialog, closing', () => {
  it('closes at once without changes', async () => {
    open('edit', RETAIL)
    foot().vm.$emit('cancel')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('asks first with changes: keep, save or discard', async () => {
    open('edit', RETAIL)
    await type('Name', 'Stores')
    banner().vm.$emit('close')
    await flushPromises()
    expect(prompt().props('show')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    prompt().vm.$emit('keep-editing')
    await flushPromises()
    expect(prompt().props('show')).toBe(false)

    foot().vm.$emit('cancel')
    prompt().vm.$emit('save-and-close')
    await flushPromises()
    expect(store.updateFolder).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('discards, and does not offer a save that cannot be done', async () => {
    open('edit', RETAIL)
    await type('Name', '')
    foot().vm.$emit('cancel')
    await flushPromises()
    expect(prompt().props('saveBlockedReason')).toBe('Give it a name to save it')
    prompt().vm.$emit('discard')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(store.updateFolder).not.toHaveBeenCalled()
  })
})
