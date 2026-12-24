// @vitest-environment happy-dom
/**
 * The Modules page:
 * - Configuration shows the list, and tells loading, a failed read and no modules apart;
 * - the page stays on show during a save;
 * - Operations needs the admin role, reads its data when it opens, and shows one part at a time;
 * - after a save the plain module list is on show, so Operations reads its data again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils'
import { reactive } from 'vue'

const modulesStore = reactive({
  modules: [] as Record<string, unknown>[],
  error: '',
  successMessage: '',
  fetchModulesError: '',
  fetchIdentityError: '',
  isLoading: { fetchModules: false, fetchModulesWithIdentity: false },
  fetchModules: vi.fn(),
  fetchModulesWithIdentity: vi.fn(),
  reviveOrphanedClass: vi.fn(),
  clearError: () => { modulesStore.error = '' },
  clearSuccess: () => { modulesStore.successMessage = '' },
})
const identityStore = reactive({
  filteredEvents: [{ kind: 'orphan' }, { kind: 'rebind' }],
  error: '',
  fetchEvents: vi.fn(),
  setModuleFilter: vi.fn(),
})
const auth = { admin: true, hasRole: (role: string) => role === 'admin' && auth.admin }
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => modulesStore }))
vi.mock('@/stores/classIdentityStore', () => ({ useClassIdentityStore: () => identityStore }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => auth }))

import ModulesPage from '../modules.vue'
import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
import StateBlock from '@/components/ListPage/StateBlock.vue'
import IdentityEventTimeline from '@/components/Modules/IdentityEventTimeline.vue'
import ModuleConfigList from '@/components/Modules/ModuleConfigList.vue'
import ModuleHealthTable from '@/components/Modules/ModuleHealthTable.vue'
import OrphanedClassesPanel from '@/components/Modules/OrphanedClassesPanel.vue'

enableAutoUnmount(afterEach)

const mountPage = async () => {
  const w = shallowMount(ModulesPage, {
    global: { renderStubDefaultSlot: true, stubs: { SegmentedControl: false } },
  })
  await flushPromises()
  return w
}
type Wrapper = Awaited<ReturnType<typeof mountPage>>

/** Vuetify is not installed here, so its tabs do nothing: the page's own state is set. */
const openTab = async (w: Wrapper, value: 'config' | 'ops') => {
  ;(w.vm as unknown as { tab: string }).tab = value
  await flushPromises()
}
const button = (w: Wrapper, label: string) => w.findAll('v-btn').find(b => b.text() === label)
const segment = (w: Wrapper, label: string) =>
  w.findComponent(SegmentedControl).findAll('button').find(b => b.text().startsWith(label))!
const block = (w: Wrapper) => w.findAllComponents(StateBlock).map(b => b.props('title'))
const shown = (w: Wrapper, component: Parameters<Wrapper['findComponent']>[0]) =>
  w.findComponent(component).attributes('style')?.includes('display: none') !== true

beforeEach(() => {
  vi.clearAllMocks()
  auth.admin = true
  Object.assign(modulesStore, {
    modules: [{
      id: 'm1',
      name: 'general',
      orphanedDataClasses: [{ id: 'c1', name: 'Old', incomingInstanceCount: 0 }],
    }],
    error: '',
    successMessage: '',
    fetchModulesError: '',
    fetchIdentityError: '',
    isLoading: { fetchModules: false, fetchModulesWithIdentity: false },
  })
  modulesStore.fetchModules.mockResolvedValue([])
  modulesStore.fetchModulesWithIdentity.mockResolvedValue([])
  identityStore.error = ''
  identityStore.fetchEvents.mockResolvedValue([])
})

describe('Modules: Configuration', () => {
  it('shows the list, and keeps it while it is read again', async () => {
    const w = await mountPage()
    expect(w.findComponent(ModuleConfigList).exists()).toBe(true)
    modulesStore.isLoading.fetchModules = true
    await flushPromises()
    expect(w.findComponent(ModuleConfigList).exists()).toBe(true)
  })

  it('says why the list could not be read, and tries again', async () => {
    Object.assign(modulesStore, { modules: [], fetchModulesError: 'Connection failed' })
    const w = await mountPage()
    expect(block(w)).toEqual(['Connection failed'])
    await button(w, 'Try again')!.trigger('click')
    expect(modulesStore.fetchModules).toHaveBeenLastCalledWith({ force: true })
  })

  it('does not call a list that is being read empty', async () => {
    modulesStore.modules = []
    modulesStore.isLoading.fetchModules = true
    const w = await mountPage()
    expect(block(w)).toEqual([])
    modulesStore.isLoading.fetchModules = false
    await flushPromises()
    expect(block(w)).toEqual(['No modules installed.'])
  })

  it('drops a success from before it was opened, so that the same one shows again', async () => {
    modulesStore.successMessage = 'Settings saved'
    const w = await mountPage()
    expect(w.find('v-snackbar').text()).toBe('')
    modulesStore.successMessage = 'Settings saved'
    await flushPromises()
    expect(w.find('v-snackbar').text()).toBe('Settings saved')
  })

  it('shows a success without a colour and a failure in red, for 8 seconds each', async () => {
    const w = await mountPage()
    modulesStore.successMessage = 'Settings saved'
    await flushPromises()
    expect(w.find('v-snackbar').text()).toBe('Settings saved')
    expect(w.find('v-snackbar').attributes('color')).toBeUndefined()
    modulesStore.error = 'Failed to save module. Please try again.'
    await flushPromises()
    expect(w.find('v-snackbar').attributes()).toMatchObject({ color: 'error', timeout: '8000' })
  })
})

describe('Modules: Operations', () => {
  it('needs the admin role, and reads nothing without it', async () => {
    auth.admin = false
    const w = await mountPage()
    await openTab(w, 'ops')
    expect(block(w)).toEqual(['Operations needs the admin role.'])
    expect(button(w, 'Refresh')).toBeUndefined()
    expect(modulesStore.fetchModulesWithIdentity).not.toHaveBeenCalled()
  })

  it('reads its data the first time it opens, after the first read of the list', async () => {
    let endFirstRead: (v: unknown) => void = () => {}
    modulesStore.fetchModules.mockReturnValue(new Promise(resolve => { endFirstRead = resolve }))
    const w = await mountPage()
    await openTab(w, 'ops')
    expect(modulesStore.fetchModulesWithIdentity).not.toHaveBeenCalled()
    endFirstRead([])
    await flushPromises()
    expect(modulesStore.fetchModulesWithIdentity).toHaveBeenCalledTimes(1)
    expect(identityStore.fetchEvents).toHaveBeenCalledTimes(1)

    await openTab(w, 'config')
    await openTab(w, 'ops')
    expect(modulesStore.fetchModulesWithIdentity).toHaveBeenCalledTimes(1)
  })

  it('shows one part at a time, with its count on the control', async () => {
    const w = await mountPage()
    await openTab(w, 'ops')
    expect(w.findComponent(SegmentedControl).findAll('button').map(b => b.text())).toEqual([
      'Module health 1', 'Orphaned classes 1', 'Identity events 2', 'Identity migration',
    ])
    expect(shown(w, ModuleHealthTable)).toBe(true)
    expect(shown(w, OrphanedClassesPanel)).toBe(false)
    await segment(w, 'Orphaned classes').trigger('click')
    expect(shown(w, ModuleHealthTable)).toBe(false)
    expect(shown(w, OrphanedClassesPanel)).toBe(true)
  })

  it('opens the events of a module from its conflicts', async () => {
    const w = await mountPage()
    await openTab(w, 'ops')
    w.findComponent(ModuleHealthTable).vm.$emit('module-filter-selected', 'general')
    await flushPromises()
    expect(identityStore.setModuleFilter).toHaveBeenCalledWith('general')
    expect(shown(w, IdentityEventTimeline)).toBe(true)
  })

  it('says why its data could not be read, not that nothing was ever installed', async () => {
    modulesStore.fetchModulesWithIdentity.mockImplementation(async () => {
      modulesStore.fetchIdentityError = 'Connection failed'
    })
    const w = await mountPage()
    await openTab(w, 'ops')
    expect(block(w)).toEqual(['Connection failed'])
  })

  it('says that the events could not be read, whichever part is on show', async () => {
    identityStore.fetchEvents.mockImplementation(async () => { identityStore.error = 'Access denied' })
    const w = await mountPage()
    await openTab(w, 'ops')
    expect(w.find('v-snackbar').text()).toBe('Access denied')
    expect(segment(w, 'Identity events').text()).toBe('Identity events')
  })

  it('waits for a retried read of the list, too', async () => {
    Object.assign(modulesStore, { modules: [], fetchModulesError: 'Connection failed' })
    const w = await mountPage()
    let endRetry: (v: unknown) => void = () => {}
    modulesStore.fetchModules.mockReturnValue(new Promise(resolve => { endRetry = resolve }))
    await button(w, 'Try again')!.trigger('click')
    await openTab(w, 'ops')
    expect(modulesStore.fetchModulesWithIdentity).not.toHaveBeenCalled()
    endRetry([])
    await flushPromises()
    expect(modulesStore.fetchModulesWithIdentity).toHaveBeenCalledTimes(1)
  })

  it('reads its data again after a save or a reset took it away', async () => {
    const w = await mountPage()
    await openTab(w, 'ops')
    await openTab(w, 'config')
    w.findComponent(ModuleConfigList).vm.$emit('reloaded')
    expect(modulesStore.fetchModulesWithIdentity).toHaveBeenCalledTimes(1)
    await openTab(w, 'ops')
    expect(modulesStore.fetchModulesWithIdentity).toHaveBeenCalledTimes(2)
  })
})

describe('Modules: refreshing the events', () => {
  afterEach(() => { vi.useRealTimers() })

  it('reads them every 10 seconds while asked for and on show', async () => {
    const w = await mountPage()
    await openTab(w, 'ops')
    vi.useFakeTimers()
    identityStore.fetchEvents.mockClear()
    w.findComponent(IdentityEventTimeline).vm.$emit('update:pollingEnabled', true)
    await w.vm.$nextTick()
    vi.advanceTimersByTime(10000)
    expect(identityStore.fetchEvents).not.toHaveBeenCalled()
    await segment(w, 'Identity events').trigger('click')
    vi.advanceTimersByTime(10000)
    expect(identityStore.fetchEvents).toHaveBeenCalledTimes(1)
    w.unmount()
    vi.advanceTimersByTime(30000)
    expect(identityStore.fetchEvents).toHaveBeenCalledTimes(1)
  })
})
