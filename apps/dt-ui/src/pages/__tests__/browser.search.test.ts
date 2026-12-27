// @vitest-environment happy-dom
/**
 * The Browser page's side of the search and the header's trail:
 * - a model picked in the search opens in the editor, after the Browser's URL and the remembered folder move to the
 *   model's folder, without fetching that folder on the way out; if the editor navigation is refused or throws, the
 *   page shows the folder and goes on loading folders;
 * - a control picked opens its dialog in place;
 * - "show in folder" goes to the folder and marks the item's tile for a moment;
 * - a deep trail shows Home, an ellipsis with the folders in between, and the last two.
 * And its folder buttons, its New menu and its failures: each says why, and a failed folder read is not an empty folder.
 * The search component itself is stubbed (tested in components/Browser/__tests__/BrowserSearch.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shallowMount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { defineComponent, h, reactive, ref } from 'vue'
import type { BrowserSearchResult } from '@/utils/browserSearch'

const route = reactive({ path: '/browser', query: {} as Record<string, string> })
const router = {
  push: vi.fn(async (to: { path: string, query: Record<string, string> }) => {
    route.path = to.path
    route.query = to.query
    return undefined as unknown
  }),
  replace: vi.fn(async (to: { path: string, query: Record<string, string> }) => {
    route.path = to.path
    route.query = to.query
  }),
}
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => router,
  onBeforeRouteLeave: vi.fn(),
}))
vi.mock('vuetify', () => ({ useDisplay: () => ({ width: ref(1440) }) }))

const folder = (id: string, name: string, parent?: string) => ({ id, name, parentFolder: parent ? { id: parent } : undefined })
const folderStore = reactive({
  folders: [] as ReturnType<typeof folder>[],
  selectedFolder: undefined as ReturnType<typeof folder> | undefined,
  isLoading: false,
  error: '',
  fetchFoldersError: '',
  fetchFolders: vi.fn(async () => {}),
  fetchContentIndex: vi.fn(),
  deleteFolder: vi.fn(async () => {}),
  updateFolder: vi.fn(async (_folder: unknown) => {}),
})
const modelsStore = reactive({
  models: [] as { id: string, name: string }[],
  isLoading: false,
  fetchModelsError: '',
  error: '',
  createModel: vi.fn(async (): Promise<{ id: string } | null> => null),
  fetchModels: vi.fn(),
  fetchModules: vi.fn(),
  resetStore: vi.fn(),
})
const controlsStore = reactive({
  controls: [] as { id: string, name: string }[],
  isLoading: false,
  errors: {} as Record<string, string>,
  fetchControls: vi.fn(),
  fetchMitreAttackMitigations: vi.fn(),
  fetchMitreDefendTactics: vi.fn(),
})
const issuesStore = reactive({
  issues: [] as { status: string, severity: string | null, models: { id: string }[] }[],
  truncated: false,
  listState: 'ready',
  fetchAll: vi.fn(async () => {}),
})
const riskStore = reactive({
  summaries: [] as { modelId: string, status: string }[],
  truncated: false,
  listState: 'ready',
  readModelIds: null as string[] | null,
  fetchAll: vi.fn(async () => {}),
})
vi.mock('@/stores/issuesStore', () => ({ useIssuesStore: () => issuesStore }))
vi.mock('@/stores/riskRegisterStore', () => ({ useRiskRegisterStore: () => riskStore }))
vi.mock('@/composables/useRecentModels', () => ({ useRecentModels: () => ({ recent: ref([]) }) }))
vi.mock('@/stores/folderStore', () => ({ useFolderStore: () => folderStore }))
vi.mock('@/stores/modelsStore', () => ({ useModelsStore: () => modelsStore }))
vi.mock('@/stores/controlsStore', () => ({ useControlsStore: () => controlsStore }))
vi.mock('@/components/Browser/BrowserSearch.vue', () => ({
  default: defineComponent({
    name: 'BrowserSearch',
    props: { compact: Boolean },
    emits: ['open', 'show'],
    setup: () => () => h('div', { class: 'browser-search-stub' }),
  }),
}))

import Browser from '../browser.vue'
import BrowserTile from '@/components/Browser/BrowserTile.vue'

enableAutoUnmount(afterEach)

const mountPage = async () => {
  const w = shallowMount(Browser, {
    global: {
      renderStubDefaultSlot: true,
      directives: { tooltip: {} },
      stubs: {
        BrowserSearch: false,
        BrowserSection: false,
        ModelDialog: { name: 'ModelDialog', props: ['id', 'show'], emits: ['model:moved', 'model:closed'], template: '<div />' },
        ConfirmDeleteDialog: {
          name: 'ConfirmDeleteDialog',
          props: ['message', 'confirmLabel'],
          template: '<button class="confirm-delete" @click="$emit(\'delete:confirmed\')" />',
        },
        FolderSelectDialog: { name: 'FolderSelectDialog', props: ['kind', 'itemId', 'itemName', 'moving'], emits: ['move', 'close'], template: '<div />' },
        ControlDialog: { props: ['id', 'show'], template: '<div class="control-dialog" :data-id="id" />' },
      },
    },
  })
  await flushPromises()
  return w
}
type Wrapper = Awaited<ReturnType<typeof mountPage>>

const pick = async (w: Wrapper, event: 'open' | 'show', result: BrowserSearchResult) => {
  w.findComponent({ name: 'BrowserSearch' }).vm.$emit(event, result)
  await flushPromises()
}
const model = (id: string, folderId?: string): BrowserSearchResult => ({ id, kind: 'model', name: id, folderId, path: [] })

beforeEach(() => {
  vi.clearAllMocks()
  route.path = '/browser'
  route.query = { dir: 'root' }
  folderStore.folders = [folder('pay', 'Payments'), folder('pci', 'PCI scope', 'pay')]
  folderStore.selectedFolder = undefined
  folderStore.error = ''
  folderStore.fetchFoldersError = ''
  modelsStore.models = []
  controlsStore.controls = []
  Object.assign(issuesStore, { issues: [], truncated: false, listState: 'ready' })
  Object.assign(riskStore, { summaries: [], truncated: false, listState: 'ready', readModelIds: null })
})

describe('Browser: opening from the search', () => {
  it('moves the URL and the remembered folder to the model\'s folder, then opens the editor, fetching nothing on the way', async () => {
    const w = await mountPage()
    const fetches = modelsStore.fetchModels.mock.calls.length
    await pick(w, 'open', model('m1', 'pci'))

    expect(router.replace).toHaveBeenCalledWith({ path: '/browser', query: { dir: 'pci' } })
    expect(router.push).toHaveBeenLastCalledWith({ path: '/dataflow', query: { id: 'm1' } })
    expect(router.replace.mock.invocationCallOrder[0]).toBeLessThan(router.push.mock.invocationCallOrder.at(-1)!)
    expect(folderStore.selectedFolder?.id).toBe('pci')
    expect(modelsStore.fetchModels.mock.calls.length).toBe(fetches)
  })

  it('opens a model at the root without moving the URL when the Browser already shows Home', async () => {
    const w = await mountPage()
    await pick(w, 'open', model('m2'))
    expect(router.replace).not.toHaveBeenCalled()
    expect(router.push).toHaveBeenLastCalledWith({ path: '/dataflow', query: { id: 'm2' } })
    expect(folderStore.selectedFolder).toBeUndefined()
  })

  it('shows the model\'s folder when the editor navigation is refused', async () => {
    const w = await mountPage()
    router.push.mockImplementationOnce(async () => ({ type: 4 }))
    await pick(w, 'open', model('m1', 'pci'))
    expect(modelsStore.fetchModels).toHaveBeenLastCalledWith({ folderId: 'pci' })
  })

  it('shows the model\'s folder when the editor navigation throws, and goes on loading folders after it', async () => {
    const w = await mountPage()
    router.push.mockImplementationOnce(async () => { throw new Error('Failed to fetch dynamically imported module') })
    await pick(w, 'open', model('m1', 'pci'))
    expect(modelsStore.fetchModels).toHaveBeenLastCalledWith({ folderId: 'pci' })

    route.query = { dir: 'pay' }
    await flushPromises()
    expect(modelsStore.fetchModels).toHaveBeenLastCalledWith({ folderId: 'pay' })
  })

  it('opens a control in its dialog, where the Browser is', async () => {
    const w = await mountPage()
    await pick(w, 'open', { id: 'c1', kind: 'control', name: 'WAF', folderId: 'pci', path: [] })
    expect(router.push).not.toHaveBeenCalled()
    expect(w.find('.control-dialog').attributes('data-id')).toBe('c1')
  })
})

describe('Browser: show in folder', () => {
  it('goes to the folder and marks the item\'s tile for a moment', async () => {
    vi.useFakeTimers()
    try {
      const w = await mountPage()
      modelsStore.models = [{ id: 'm1', name: 'Shop' }]
      await pick(w, 'show', model('m1', 'pci'))
      expect(router.push).toHaveBeenCalledWith({ path: '/browser', query: { dir: 'pci' } })
      await flushPromises()
      const tile = () => w.find('[data-browser-item="m1"]')
      expect(tile().classes()).toContain('tile-found')
      vi.advanceTimersByTime(2600)
      await flushPromises()
      expect(tile().classes()).not.toContain('tile-found')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stays put when the item is in the folder on show', async () => {
    route.query = { dir: 'pci' }
    const w = await mountPage()
    await pick(w, 'show', model('m1', 'pci'))
    expect(router.push).not.toHaveBeenCalled()
  })
})

describe('Browser: the folder\'s buttons', () => {
  const actions = (w: Wrapper) => w.findAll('.browser-folder-actions v-btn')

  it('shows none at Home', async () => {
    expect(actions(await mountPage())).toHaveLength(0)
  })

  it('offers edit, move and delete inside a folder', async () => {
    route.query = { dir: 'pci' }
    const w = await mountPage()
    expect(actions(w).map(b => b.attributes('aria-label'))).toEqual(['Edit folder', 'Move folder', 'Delete folder'])
    expect(actions(w)[2].attributes('disabled')).not.toBe('true')
  })

  it('says why a folder with subfolders cannot be deleted', async () => {
    route.query = { dir: 'pay' }
    const remove = actions(await mountPage())[2]
    expect(remove.attributes('disabled')).toBe('true')
    expect(remove.attributes('aria-label')).toContain('subfolders first')
  })

  it('allows the delete once the last subfolder is gone, whatever the folder\'s own list still says', async () => {
    folderStore.folders = [Object.assign(folder('pay', 'Payments'), { childrenFolders: [{ id: 'pci' }] })]
    route.query = { dir: 'pay' }
    expect(actions(await mountPage())[2].attributes('disabled')).not.toBe('true')
  })

  it('goes to the parent on delete, and says so when the delete failed', async () => {
    route.query = { dir: 'pci' }
    const w = await mountPage()
    folderStore.deleteFolder.mockImplementationOnce(async () => {
      folderStore.error = 'Failed to delete folder. Please try again.'
      throw new Error('refused')
    })
    await actions(w)[2].trigger('click')
    expect(folderStore.deleteFolder).not.toHaveBeenCalled()
    await w.find('.confirm-delete').trigger('click')
    await flushPromises()
    expect(folderStore.deleteFolder).toHaveBeenCalledWith('pci')
    expect(router.push).toHaveBeenLastCalledWith({ path: '/browser', query: { dir: 'pay' } })
    expect(w.find('v-snackbar').text()).toBe('Failed to delete folder. Please try again.')
  })
})

describe('Browser: deleting a folder', () => {
  it('says what happens to its content, and shows that content in Home once the delete is done', async () => {
    folderStore.folders = [folder('pay', 'Payments')]
    route.query = { dir: 'pay' }
    modelsStore.models = [{ id: 'm1', name: 'Shop' }, { id: 'm2', name: 'Bank' }]
    let done = () => {}
    folderStore.deleteFolder.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve }))
    const w = await mountPage()
    await w.findAll('.browser-folder-actions v-btn')[2].trigger('click')
    const dialog = w.findComponent({ name: 'ConfirmDeleteDialog' })
    expect(dialog.props()).toMatchObject({
      message: 'Delete the folder "Payments"? Its 2 models move to Home. They are not deleted.',
      confirmLabel: 'Delete folder',
    })
    await dialog.trigger('click')
    await flushPromises()
    expect(w.find('v-snackbar').text()).toBe('')

    modelsStore.fetchModels.mockClear()
    done()
    await flushPromises()
    expect(modelsStore.fetchModels).toHaveBeenCalledWith({ folderId: undefined })
    expect(w.find('v-snackbar').text()).toBe('Folder deleted')
  })
})

describe('Browser: moving a folder', () => {
  it('leaves the dialog open when the move fails, and closes it once the folder is moved', async () => {
    route.query = { dir: 'pci' }
    const w = await mountPage()
    await w.findAll('.browser-folder-actions v-btn')[1].trigger('click')
    const move = () => w.findComponent({ name: 'FolderSelectDialog' })
    expect(move().props()).toMatchObject({ kind: 'folder', itemId: 'pci', itemName: 'PCI scope', moving: false })

    folderStore.updateFolder.mockRejectedValueOnce(new Error('network'))
    folderStore.error = 'Connection failed'
    move().vm.$emit('move', 'root')
    await flushPromises()
    expect(w.find('v-snackbar').text()).toBe('Connection failed')
    expect(move().props('moving')).toBe(false)

    let done = () => {}
    folderStore.updateFolder.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve }))
    move().vm.$emit('move', 'root')
    await flushPromises()
    expect(folderStore.updateFolder).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'pci', parentFolder: undefined }))
    expect(move().props('moving')).toBe(true)
    done()
    await flushPromises()
    expect(move().exists()).toBe(false)
    expect(w.find('v-snackbar').text()).toBe('Folder moved to Home')
  })
})

describe('Browser: the facts on a model\'s tile', () => {
  const facts = async () => {
    modelsStore.models = [{ id: 'm1', name: 'Shop' }]
    issuesStore.issues = [{ status: 'open', severity: 'critical', models: [{ id: 'm1' }] }]
    riskStore.summaries = [{ modelId: 'm1', status: 'open' }]
    const w = await mountPage()
    const tile = w.findAllComponents(BrowserTile).find(t => t.attributes('data-browser-item') === 'm1')!
    return (tile.props('facts') as { text: string }[]).map(f => f.text)
  }

  it('counts its issues and risks, from lists read when the page opens', async () => {
    expect(await facts()).toEqual(['1 issue', '1 risk'])
    expect(issuesStore.fetchAll).toHaveBeenCalledTimes(1)
    expect(riskStore.fetchAll).toHaveBeenCalledTimes(1)
    expect(riskStore.fetchAll).toHaveBeenCalledWith()
  })

  it.each([
    ['failed reads', { listState: 'failed' }, { listState: 'failed' }],
    ['lists cut short', { truncated: true }, { truncated: true }],
    ['risks read for some models only', { listState: 'loading' }, { readModelIds: ['m2'] }],
  ])('gives no counts from %s', async (_label, issues, risks) => {
    Object.assign(issuesStore, issues)
    Object.assign(riskStore, risks)
    expect(await facts()).toEqual([])
  })
})

describe('Browser: what a model\'s dialog and New report', () => {
  const newItem = (w: Wrapper, title: string) => w.findAll('.browser-new-menu v-list-item').find(i => i.attributes('title') === title)!

  it('creates from the New menu, and gives the reason when the server refuses', async () => {
    const w = await mountPage()
    expect(w.findAll('.browser-new-menu v-list-item').map(i => i.attributes('title'))).toEqual(['Folder', 'Model', 'Control', 'Import model'])
    modelsStore.error = 'Connection failed'
    modelsStore.createModel.mockRejectedValueOnce(new Error('refused'))
    await newItem(w, 'Model').trigger('click')
    await flushPromises()
    expect(w.find('v-snackbar').text()).toBe('Connection failed')
  })

  it('stays where it is, with the dialog open, when a move failed', async () => {
    modelsStore.createModel.mockResolvedValueOnce({ id: 'm9' })
    const w = await mountPage()
    await newItem(w, 'Model').trigger('click')
    await flushPromises()
    w.findComponent({ name: 'ModelDialog' }).vm.$emit('model:moved', null)
    await flushPromises()
    expect(router.push).not.toHaveBeenCalled()
    expect(w.findComponent({ name: 'ModelDialog' }).exists()).toBe(true)
    expect(w.find('v-snackbar').text()).toBe('Failed to move model')
  })

  it.each([
    ['pay', 'pay', 'Payments'],
    ['root', undefined, 'Home'],
  ])('says where a model was moved, and shows that folder: %s', async (dir, id, name) => {
    modelsStore.createModel.mockResolvedValueOnce({ id: 'm9' })
    const w = await mountPage()
    await newItem(w, 'Model').trigger('click')
    await flushPromises()
    folderStore.fetchFolders.mockClear()
    w.findComponent({ name: 'ModelDialog' }).vm.$emit('model:moved', dir)
    await flushPromises()
    expect(w.find('v-snackbar').text()).toBe(`Model moved to ${name}`)
    expect(folderStore.fetchFolders).toHaveBeenCalledWith({ quiet: true })
    expect(modelsStore.fetchModels).toHaveBeenLastCalledWith({ folderId: id })
  })
})

describe('Browser: models', () => {
  const models = (w: Wrapper) => w.find('section[aria-label="Models"]')

  it('opens a model from its tile, and its settings from a right-click or the settings button', async () => {
    modelsStore.models = [{ id: 'm1', name: 'Shop' }]
    const w = await mountPage()
    const tile = () => w.findAllComponents(BrowserTile).find(t => t.attributes('data-browser-item') === 'm1')!
    const dialog = () => w.findComponent({ name: 'ModelDialog' })
    tile().vm.$emit('open')
    expect(router.push).toHaveBeenLastCalledWith({ path: '/dataflow', query: { id: 'm1' } })

    await tile().trigger('contextmenu')
    expect(dialog().props('id')).toBe('m1')
    dialog().vm.$emit('model:closed')
    await flushPromises()
    expect(dialog().exists()).toBe(false)
    await tile().find('v-btn').trigger('click')
    expect(dialog().props('id')).toBe('m1')
  })

  it('is not empty before the content was asked for, and is once it came back with nothing', async () => {
    let release = () => {}
    folderStore.fetchFolders.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const w = await mountPage()
    expect(models(w).text()).not.toContain('No models here.')
    release()
    await flushPromises()
    expect(models(w).text()).toContain('No models here.')
  })

  it('shows a failed read with its reason', async () => {
    modelsStore.fetchModelsError = 'Connection failed'
    const w = await mountPage()
    expect(models(w).text()).toContain('Connection failed')
    modelsStore.fetchModelsError = ''
  })
})

describe('Browser: folders that could not be read', () => {
  it('says so instead of "No folders here", and reads folders and content again on retry', async () => {
    folderStore.folders = []
    folderStore.fetchFoldersError = 'Connection failed'
    const w = await mountPage()
    const section = w.find('section[aria-label="Folders"]')
    expect(section.text()).toContain('Connection failed')
    expect(section.text()).not.toContain('No folders here.')

    folderStore.fetchFolders.mockClear()
    modelsStore.fetchModels.mockClear()
    await section.find('v-btn').trigger('click')
    await flushPromises()
    expect(folderStore.fetchFolders).toHaveBeenCalledTimes(1)
    expect(modelsStore.fetchModels).toHaveBeenCalledTimes(1)
  })
})

describe('Browser: the header trail', () => {
  it('shows Home, an ellipsis with the folders in between, and the last two of a deep path', async () => {
    folderStore.folders = [
      folder('a', 'Alpha'), folder('b', 'Bravo', 'a'), folder('c', 'Charlie', 'b'), folder('d', 'Delta', 'c'),
    ]
    route.query = { dir: 'd' }
    const w = await mountPage()
    const crumbs = w.findAll('.browser-crumb').map(c => c.text())
    expect(crumbs).toEqual(['Home', 'Charlie', 'Delta'])
    // The menu's activator (the ellipsis button) is a named slot, which the test does not render.
    expect(w.findAll('.browser-trail v-menu')).toHaveLength(1)
    expect(w.findAll('.browser-trail v-list-item').map(i => i.attributes('title'))).toEqual(['Alpha', 'Bravo'])
  })

  it('shows a short path in full', async () => {
    route.query = { dir: 'pci' }
    const w = await mountPage()
    expect(w.findAll('.browser-crumb').map(c => c.text())).toEqual(['Home', 'Payments', 'PCI scope'])
    expect(w.findAll('.browser-trail v-menu')).toHaveLength(0)
  })
})
