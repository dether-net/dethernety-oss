// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'

const FOLDERS = [
  { id: 'c', name: 'Customers', models: [], controls: [{ id: 'k1' }] },
  { id: 'r', name: 'Retail', parentFolder: { id: 'c' }, models: [{ id: 'm1' }], controls: [] },
  { id: 'eu', name: 'EU', parentFolder: { id: 'r' }, models: [], controls: [] },
  { id: 't', name: 'test', models: [], controls: [] },
]
const store = reactive({
  folders: [...FOLDERS] as Record<string, unknown>[],
  isLoading: false,
  fetchFoldersError: '',
  fetchFolders: vi.fn(async () => {}),
})
vi.mock('@/stores/folderStore', () => ({ useFolderStore: () => store }))

import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
import FolderSelectDialog from '../FolderSelectDialog.vue'

let wrapper: VueWrapper
const open = (props: Partial<InstanceType<typeof FolderSelectDialog>['$props']> = {}) => {
  wrapper = mount(FolderSelectDialog, { props: { show: true, kind: 'folder', itemId: 't', itemName: 'test', ...props } })
}
beforeEach(() => {
  store.folders = [...FOLDERS]
  store.isLoading = false
  store.fetchFoldersError = ''
  store.fetchFolders.mockClear()
})
afterEach(() => wrapper.unmount())

const rows = () => wrapper.findAll('.move-pick')
const names = () => rows().map(row => row.find('.move-name').text())
const row = (name: string) => rows()[names().indexOf(name)]
const foot = () => wrapper.findComponent(DialogFoot)
const hereNow = () => rows().filter(r => r.find('.move-here').exists()).map(r => r.find('.move-name').text())

describe('FolderSelectDialog', () => {
  it('names what is moved, and lists Home and the folders', () => {
    open()
    expect(wrapper.findComponent(DialogBanner).props('title')).toBe('Move folder: test')
    expect(names()).toEqual(['Home', 'Customers', 'Retail', 'EU'])
  })

  it('moves only on its button, to the folder picked, and says the whole path', async () => {
    open()
    expect(foot().props()).toMatchObject({ hint: 'Pick where it goes', mainDisabled: true, mainLabel: 'Move here' })
    await row('Retail').trigger('click')
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(row('Retail').attributes('aria-pressed')).toBe('true')
    expect(foot().props()).toMatchObject({ hint: 'To Customers / Retail', mainDisabled: false })
    foot().vm.$emit('main')
    expect(wrapper.emitted('move')).toEqual([['r']])
  })

  it('moves to Home as root', async () => {
    open({ kind: 'model', itemId: 'm1', itemName: 'Shop' })
    await row('Home').trigger('click')
    expect(foot().props('hint')).toBe('To Home')
    foot().vm.$emit('main')
    expect(wrapper.emitted('move')).toEqual([['root']])
  })

  it.each([
    ['folder', 't', 'Home'],
    ['folder', 'eu', 'Retail'],
    ['model', 'm1', 'Retail'],
    ['control', 'k1', 'Customers'],
    ['model', 'unknown', 'Home'],
  ] as const)('marks where the %s %s is, and does not offer it', (kind, itemId, place) => {
    open({ kind, itemId })
    expect(hereNow()).toEqual([place])
    expect(row(place).attributes('disabled')).toBeDefined()
    expect(rows().filter(r => r.attributes('disabled') !== undefined)).toHaveLength(1)
  })

  it('does not offer a folder itself or one inside it', () => {
    open({ itemId: 'r', itemName: 'Retail' })
    expect(names()).toEqual(['Home', 'Customers', 'test'])
  })

  it('has an arrow only where there are folders inside, and closes them with it', async () => {
    open({ kind: 'model', itemId: 'm9' })
    const arrows = () => wrapper.findAll('.move-toggle-button')
    expect(arrows().map(a => a.attributes('aria-label'))).toEqual(['Folders in Customers', 'Folders in Retail'])
    await arrows()[0].trigger('click')
    expect(names()).toEqual(['Home', 'Customers', 'test'])
    expect(arrows()[0].attributes('aria-expanded')).toBe('false')
    await arrows()[0].trigger('click')
    expect(names()).toEqual(['Home', 'Customers', 'Retail', 'EU', 'test'])
  })

  it('reads the folders again, and drops a pick that turns out to be where the item is', async () => {
    open({ kind: 'model', itemId: 'm9' })
    expect(store.fetchFolders).toHaveBeenCalledWith({ quiet: true })
    await row('test').trigger('click')
    store.folders = FOLDERS.map(f => (f.id === 't' ? { ...f, models: [{ id: 'm9' }] } : f))
    await nextTick()
    expect(hereNow()).toEqual(['test'])
    expect(foot().props('mainDisabled')).toBe(true)
  })

  it('says why there is nothing to pick', async () => {
    store.folders = []
    store.isLoading = true
    open()
    expect(store.fetchFolders).toHaveBeenCalledWith({ quiet: false })
    expect(wrapper.find('.move-none').text()).toBe('Loading the folders…')
    store.isLoading = false
    store.fetchFoldersError = 'Connection failed'
    await nextTick()
    expect(wrapper.find('.move-none').text()).toBe('Connection failed')
    store.fetchFoldersError = ''
    await nextTick()
    expect(wrapper.find('.move-none').text()).toBe('There is no other folder to move it to.')
    expect(foot().props('hint')).toBe('')
  })

  it('says that unsaved edits are saved with the move', () => {
    open({ kind: 'model', itemId: 'm1', savesEdits: true })
    expect(foot().props('mainLabel')).toBe('Save and move here')
  })

  it('waits for a running move', async () => {
    open()
    await row('Retail').trigger('click')
    await wrapper.setProps({ moving: true })
    expect(foot().props('saving')).toBe(true)
    foot().vm.$emit('main')
    foot().vm.$emit('cancel')
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})
