// @vitest-environment happy-dom
/**
 * The home page:
 * - a workspace with models shows its label, counts and cards; one without shows the first-model card, and a failed
 *   load is not taken for an empty workspace;
 * - New model is the one filled action, the others are outlined;
 * - a success message has no colour, a failure is red, and both stay for 8 seconds.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils'
import { reactive, ref } from 'vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const folderStore = { fetchContentIndex: vi.fn() }
const issuesStore = reactive({ listState: 'ready', issues: [], fetchAll: vi.fn() })
const modelsStore = { error: 'Failed to create model. Please try again.', createModel: vi.fn() }
vi.mock('@/stores/folderStore', () => ({ useFolderStore: () => folderStore }))
vi.mock('@/stores/issuesStore', () => ({ useIssuesStore: () => issuesStore }))
vi.mock('@/stores/modelsStore', () => ({ useModelsStore: () => modelsStore }))
vi.mock('@/composables/useRecentModels', () => ({ useRecentModels: () => ({ recent: ref([]), reconcile: vi.fn() }) }))

import Home from '../index.vue'

enableAutoUnmount(afterEach)

const mountPage = async () => {
  const w = shallowMount(Home, {
    global: {
      stubs: {
        HomeCard: { template: '<div class="home-card"><slot /></div>' },
        WorkspaceCounts: { template: '<div class="counts" />' },
        RecentModelsCard: { template: '<div class="recent" />' },
        UnfinishedIssuesCard: { template: '<div class="unfinished" />' },
        ModelDialog: { name: 'ModelDialog', emits: ['model:saved', 'model:deleted', 'model:moved', 'model:closed'], template: '<div />' },
      },
    },
  })
  await flushPromises()
  return w
}
type Wrapper = Awaited<ReturnType<typeof mountPage>>

const button = (w: Wrapper, label: string) => w.findAll('v-btn').find(b => b.text() === label)!
const snackbar = (w: Wrapper) => w.find('v-snackbar')

beforeEach(() => {
  vi.clearAllMocks()
  folderStore.fetchContentIndex.mockResolvedValue({ models: [{ id: 'm1', name: 'Shop' }], controls: [] })
  modelsStore.createModel.mockResolvedValue({ id: 'm2' })
})

describe('Home: the workspace', () => {
  it('shows its label, counts and cards when there are models', async () => {
    const w = await mountPage()
    expect(w.text()).toContain('Your workspace')
    expect(w.find('.counts').exists()).toBe(true)
    expect(w.find('.recent').exists()).toBe(true)
    expect(w.find('.unfinished').exists()).toBe(true)
    expect(w.text()).not.toContain('Create your first model')
  })

  it('offers a first model, or an import, when there are none', async () => {
    folderStore.fetchContentIndex.mockResolvedValue({ models: [], controls: [] })
    const w = await mountPage()
    expect(w.find('.home-card').text()).toContain('Create your first model')
    expect(button(w, 'Import').attributes('variant')).toBe('outlined')
    expect(w.text()).not.toContain('Your workspace')
  })

  it('does not take a failed load for an empty workspace', async () => {
    folderStore.fetchContentIndex.mockResolvedValue(null)
    const w = await mountPage()
    expect(w.text()).not.toContain('Create your first model')
    expect(w.find('.recent').exists()).toBe(true)
  })
})

describe('Home: actions and messages', () => {
  it('fills New model and outlines the rest', async () => {
    const w = await mountPage()
    expect(button(w, 'New model').attributes('variant')).toBe('flat')
    expect(button(w, 'Open model').attributes('variant')).toBe('outlined')
    expect(button(w, 'Browse').attributes('variant')).toBe('outlined')
  })

  it('gives a success message no colour and a failure red, for 8 seconds', async () => {
    const w = await mountPage()
    expect(snackbar(w).attributes('timeout')).toBe('8000')
    await button(w, 'New model').trigger('click')
    await flushPromises()

    const dialog = w.findComponent({ name: 'ModelDialog' })
    dialog.vm.$emit('model:saved', true)
    await flushPromises()
    expect(snackbar(w).text()).toBe('Model saved')
    expect(snackbar(w).attributes('color')).toBeUndefined()
    const first = snackbar(w).element

    dialog.vm.$emit('model:saved', false, 'Name is taken')
    await flushPromises()
    expect(snackbar(w).text()).toBe('Name is taken')
    expect(snackbar(w).attributes('color')).toBe('error')
    // A new snackbar, so its 8 seconds start over.
    expect(snackbar(w).element).not.toBe(first)
  })

  it('says why a model could not be created', async () => {
    modelsStore.createModel.mockRejectedValue(new Error('refused'))
    const w = await mountPage()
    await button(w, 'New model').trigger('click')
    await flushPromises()
    expect(snackbar(w).text()).toBe('Failed to create model. Please try again.')
    expect(snackbar(w).attributes('color')).toBe('error')
  })
})
