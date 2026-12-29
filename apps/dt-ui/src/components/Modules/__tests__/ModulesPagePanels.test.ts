// @vitest-environment happy-dom
/**
 * The parts of the Modules page's Operations tab. Healthy states take no colour, only what needs attention or failed
 * does, and none of the parts dims its text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import type { Module } from '@dethernety/dt-core'

const identityStore = reactive({
  filter: { kind: 'all', window: '24h' } as { kind: string, window: string, moduleName?: string },
  filteredEvents: [] as Record<string, unknown>[],
  isLoading: false,
  lastFetch: 1,
  error: '',
  fetchEvents: vi.fn(),
  setKindFilter: vi.fn(),
  setModuleFilter: vi.fn(),
  setWindow: vi.fn(),
})
vi.mock('@/stores/classIdentityStore', () => ({ useClassIdentityStore: () => identityStore }))
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => ({ modules: [] }) }))

import BlockedInstallsBanner from '../BlockedInstallsBanner.vue'
import IdentityEventTimeline from '../IdentityEventTimeline.vue'
import ModuleHealthTable from '../ModuleHealthTable.vue'
import OrphanedClassesPanel from '../OrphanedClassesPanel.vue'
import moduleHealthTable from '../ModuleHealthTable.vue?raw'
import orphanedClassesPanel from '../OrphanedClassesPanel.vue?raw'
import identityEventTimeline from '../IdentityEventTimeline.vue?raw'
import identityMigrationPanel from '../IdentityMigrationPanel.vue?raw'
import moduleConfigList from '../ModuleConfigList.vue?raw'
import moduleSettingsForm from '../ModuleSettingsForm.vue?raw'

enableAutoUnmount(afterEach)

const modules = [
  {
    id: 'm1', name: 'general', idRebindPolicy: 'strict', lastInstallStatus: 'unavailable', constraintsHealthy: false,
    lastAttemptedInstall: new Date().toISOString(), rebindConflicts: [{}, {}],
    orphanedDataClasses: [{ id: 'd1', name: 'Old data', incomingInstanceCount: 3 }],
    orphanedComponentClasses: [{ id: 'c1', name: 'Old host', incomingInstanceCount: 0 }],
  },
  {
    id: 'm2', name: 'cloud', lastInstallStatus: 'authoritative', constraintsHealthy: true,
    lastAttemptedInstall: new Date().toISOString(),
    orphanedComponentClasses: [{ id: 'c2', name: 'Old bucket', incomingInstanceCount: 1, incomingInstancesByType: [{ type: 'Component', count: 1 }] }],
  },
] as unknown as Module[]

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(identityStore, { filteredEvents: [], isLoading: false, error: '' })
})

const template = (source: string) => source.slice(source.indexOf('<template>'), source.lastIndexOf('</template>'))

describe('the parts of Operations', () => {
  it.each([
    ['ModuleHealthTable.vue', moduleHealthTable],
    ['OrphanedClassesPanel.vue', orphanedClassesPanel],
    ['IdentityEventTimeline.vue', identityEventTimeline],
    ['IdentityMigrationPanel.vue', identityMigrationPanel],
    ['ModuleConfigList.vue', moduleConfigList],
    ['ModuleSettingsForm.vue', moduleSettingsForm],
  ])('%s dims nothing and uses no retired colour', (_, source) => {
    const markup = template(source)
    expect(markup.length).toBeGreaterThan(0)
    // An `opacity-N` token anywhere in the template, static or bound; `border-opacity-N` only tints a border.
    expect(markup.match(/(?<![\w-])opacity-\d+/g) ?? []).toEqual([])
    // A colour may be picked in the script, so the whole file is read.
    expect(source.match(/(['"])(success|info|quinary|quaternary)\1/g) ?? []).toEqual([])
  })
})

describe('ModuleHealthTable', () => {
  it('colours only what needs attention', () => {
    const w = mount(ModuleHealthTable, { props: { modules } })
    const colours = w.findAll('tbody tr').map(tr => tr.findAll('v-icon').map(i => i.attributes('color')))
    expect(colours).toEqual([['warning', 'warning'], [undefined, undefined]])
  })

  it('asks for the events of the module whose conflicts are pressed', async () => {
    const w = mount(ModuleHealthTable, { props: { modules } })
    const conflicts = w.findAll('button')
    expect(conflicts.map(b => b.text())).toEqual(['2 conflicts'])
    await conflicts[0].trigger('click')
    expect(w.emitted('module-filter-selected')).toEqual([['general']])
  })

  it('asks for a restart once the conflicts are resolved', () => {
    const w = mount(ModuleHealthTable, { props: { modules, recentlyResolvedModules: ['general', 'cloud'] } })
    expect(w.findAll('tbody tr')[0].text()).not.toContain('Restart')
    expect(w.findAll('tbody tr')[1].text()).toContain('Restart dt-ws to retry')
  })
})

describe('OrphanedClassesPanel', () => {
  it('is one table, grouped by kind over the modules', () => {
    const w = mount(OrphanedClassesPanel, { props: { modules } })
    expect(w.findAll('table')).toHaveLength(1)
    expect(w.findAll('tbody').map(b => b.findAll('tr').map(tr => tr.find('th, td').text()))).toEqual([
      ['Component classes 2', 'Old host', 'Old bucket'],
      ['Data classes 1', 'Old data'],
    ])
  })

  it('hands on what a revive and a delete need', async () => {
    const w = mount(OrphanedClassesPanel, { props: { modules } })
    await w.find('[aria-label="Revive Old bucket"]').trigger('click')
    await w.find('[aria-label="Delete Old bucket"]').trigger('click')
    expect(w.emitted('revive-orphan')).toEqual([[{ classId: 'c2', classKind: 'ComponentClass' }]])
    expect(w.emitted('delete-orphan')).toEqual([[{
      id: 'c2', name: 'Old bucket', kind: 'ComponentClass', incomingInstanceCount: 1,
      incomingInstancesByType: [{ type: 'Component', count: 1 }],
    }]])
  })

  it('says so when there are none', () => {
    const w = mount(OrphanedClassesPanel, { props: { modules: [] } })
    expect(w.find('table').exists()).toBe(false)
    expect(w.text()).toContain('No orphaned classes.')
  })
})

describe('BlockedInstallsBanner', () => {
  it('counts the classes with two ids, and hands each module on for review', async () => {
    const w = mount(BlockedInstallsBanner, { props: { modules } })
    expect(w.text().replace(/\s+/g, ' ')).toContain('2 classes have another id in the database than in the module')
    await w.find('v-btn').trigger('click')
    expect(w.emitted('review-conflicts')).toEqual([[modules[0]]])
  })

  it('is not there when nothing is blocked', () => {
    expect(mount(BlockedInstallsBanner, { props: { modules: [modules[1]] } }).find('v-alert').exists()).toBe(false)
  })
})

describe('IdentityEventTimeline', () => {
  const mountEvents = () => mount(IdentityEventTimeline, {
    props: { pollingEnabled: false },
    global: { stubs: { VVirtualScroll: { props: ['items'], template: '<div><template v-for="item in items"><slot :item="item" /></template></div>' } } },
  })

  it('reads again when the kind of event changes', async () => {
    const w = mountEvents()
    await w.findAll('button').find(b => b.text() === 'Errors')!.trigger('click')
    expect(identityStore.setKindFilter).toHaveBeenCalledWith('errors')
    expect(identityStore.fetchEvents).toHaveBeenCalledTimes(1)
  })

  it('tells no events, a failed read and a failed refresh apart', async () => {
    const w = mountEvents()
    expect(w.text()).toContain('No events match these filters.')
    // Read again, as every 10 seconds: it does not blink.
    identityStore.isLoading = true
    await w.vm.$nextTick()
    expect(w.text()).toContain('No events match these filters.')

    identityStore.error = 'Connection failed'
    await w.vm.$nextTick()
    expect(w.text()).toContain('Try again')
    expect(w.text()).not.toContain('No events match')

    identityStore.filteredEvents = [{ kind: 'orphan', timestamp: new Date().toISOString() }]
    await w.vm.$nextTick()
    expect(w.text()).toContain('Connection failed The list may be out of date.')
    expect(w.findAll('.event-row')).toHaveLength(1)
  })

  it('folds a burst of the same event into one row', async () => {
    const at = Date.now()
    const event = (ms: number, kind = 'orphan') => ({ kind, moduleName: 'general', timestamp: new Date(at - ms).toISOString() })
    identityStore.filteredEvents = [event(0), event(500), event(600, 'revive'), event(9000)]
    const w = mountEvents()
    expect(w.findAll('.event-kind').map(e => e.text())).toEqual(['orphan ×2', 'revive', 'orphan'])
  })
})
