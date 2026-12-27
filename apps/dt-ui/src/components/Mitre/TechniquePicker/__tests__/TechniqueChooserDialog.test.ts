// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { handles, stubs } from '@/components/Dialogs/General/__tests__/chooserHarness'

/** Choosing MITRE entries out of all of one kind, one after the other. */

const technique = (mitreId: string, name: string, tactic: string, tacticOrder: number, description = '') =>
  ({ mitreId, internalId: mitreId, name, tactic, tacticOrder, description, kind: 'ATTACK_TECHNIQUE' })
const CATALOG = [
  technique('T1566', 'Phishing', 'Initial Access', 3, 'Messages that lure.  * a link * a file'),
  technique('T1195.002', 'Compromise Software Supply Chain', 'Initial Access', 3),
  technique('T1195', 'Supply Chain Compromise', 'Initial Access', 3),
  technique('T1003', 'OS Credential Dumping', 'Credential Access', 8, 'Takes what phishing would.'),
]
const store = reactive({
  catalog: new Map<string, unknown>(),
  isCatalogReady: {} as Record<string, boolean>,
  isLoading: {} as Record<string, boolean>,
  catalogError: '',
  hydrateCatalog: vi.fn(),
  matchResults: new Map<string, unknown>(),
  matchError: '',
  matchTechniques: vi.fn(),
})
vi.mock('@/stores/techniqueSuggestionsStore', () => ({ useTechniqueSuggestionsStore: () => store }))

import TechniqueChooserDialog from '../TechniqueChooserDialog.vue'

let wrapper: VueWrapper
const { ids, row, badge, detail, count, search, choose, filter, click, press, button } = handles(() => wrapper)
const show = async (props: Record<string, unknown> = {}) => {
  wrapper = mount(TechniqueChooserDialog, {
    props: { kind: 'ATTACK_TECHNIQUE', selectedMitreIds: [], ...props } as any,
    global: { components: stubs, stubs: { FilterMultiSelect: stubs.FilterMultiSelect } },
    attachTo: document.body,
  })
  await flushPromises()
}
beforeEach(() => {
  store.catalog = new Map([['ATTACK_TECHNIQUE', CATALOG]])
  store.isCatalogReady = { ATTACK_TECHNIQUE: true }
  store.catalogError = ''
  store.hydrateCatalog.mockReset()
})
afterEach(() => wrapper.unmount())

it('lists them by id, a sub-technique set in under its technique', async () => {
  await show()
  expect(store.hydrateCatalog).toHaveBeenCalledWith('ATTACK_TECHNIQUE')
  expect(wrapper.text()).toContain('Choose ATT&CK techniques')
  expect(ids()).toEqual(['T1003', 'T1195', 'T1195.002', 'T1566'])
  expect(count()).toBe('4 techniques')
  expect(row('T1195').attributes('style')).toBeUndefined()
  expect(row('T1195.002').attributes('style')).toContain('31px')
})

it('has a match in the name before one in the description, and nothing set in while searched', async () => {
  await show()
  await search('phishing')
  expect(ids()).toEqual(['T1566', 'T1003'])
  await search('supply chain')
  expect(ids()).toEqual(['T1195', 'T1195.002'])
  expect(row('T1195.002').attributes('style')).toBeUndefined()
})

it('lists what is similar in meaning when no text matches, filtered too', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  store.matchTechniques.mockImplementation(async () => {
    store.matchResults = new Map([['ATTACK_TECHNIQUE:stealing passwords', [
      { mitreId: 'T1003', matchType: 'VECTOR_SIMILARITY' }, { mitreId: 'T1566', matchType: 'VECTOR_SIMILARITY' },
    ]]])
  })
  await show()
  await search('stealing passwords')
  expect(wrapper.find('.chooser-list').text()).toBe('Looking for similar ones…')
  vi.advanceTimersByTime(300)
  await flushPromises()
  expect(store.matchTechniques).toHaveBeenCalledWith({ kind: 'ATTACK_TECHNIQUE', query: 'stealing passwords', topN: 25 })
  expect(wrapper.find('.chooser-group').text()).toBe('Similar')
  expect(ids()).toEqual(['T1003', 'T1566'])
  await choose('Tactic', ['Initial Access'])
  expect(ids()).toEqual(['T1566'])
  vi.useRealTimers()
})

it('filters by tactic, in the order of the matrix', async () => {
  await show()
  expect(filter('Tactic').props('items')).toEqual([
    { value: 'Initial Access', title: 'Initial Access', count: 3 }, { value: 'Credential Access', title: 'Credential Access', count: 1 },
  ])
  await choose('Tactic', ['Credential Access'])
  expect(ids()).toEqual(['T1003'])
  expect(count()).toBe('1 of 4 techniques')
})

it('shows the description as it is laid out, with a link to its page', async () => {
  await show()
  await click('T1566')
  expect(wrapper.findAll('.chooser-detail li').map(item => item.text())).toEqual(['a link', 'a file'])
  const link = wrapper.find('.chooser-detail a')
  expect(link.text()).toBe('Open on attack.mitre.org')
  expect(link.attributes()).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
  await click('T1195')
  expect(detail()).toContain('No description')
})

it('adds one after the other, marking those that are', async () => {
  await show({ selectedMitreIds: ['T1003'] })
  expect(badge('T1003')).toBe('Added')
  expect(button('Add').attributes('disabled')).toBeDefined()
  await press('Remove')
  expect(wrapper.emitted('remove-request')).toEqual([['T1003']])
  await click('T1566')
  expect(button('Remove')).toBeUndefined()
  expect(wrapper.text()).toContain('1 added')
  await press('Add')
  expect(wrapper.emitted('commit-request')).toEqual([[{ mitreId: 'T1566', name: 'Phishing', tactic: 'Initial Access' }]])
  expect(wrapper.emitted('close')).toBeUndefined()
  await press('Done')
  expect(wrapper.emitted('close')).toHaveLength(1)
})

it('links a D3FEND technique to its page too', async () => {
  store.catalog = new Map([['DEFEND_TECHNIQUE', [
    { mitreId: 'D3-PA', name: 'Process Analysis', tactic: 'Detect', uri: 'http://d3fend.mitre.org/ontologies/d3fend.owl#ProcessAnalysis' },
  ]]])
  await show({ kind: 'DEFEND_TECHNIQUE' })
  expect(wrapper.find('.chooser-detail a').attributes('href')).toBe('https://d3fend.mitre.org/technique/d3f:ProcessAnalysis/')
})

it('has no tactic filter for mitigations', async () => {
  store.catalog = new Map([['ATLAS_MITIGATION', [{ mitreId: 'AML.M0012', name: 'Encrypt', tactic: null, description: 'x' }]]])
  await show({ kind: 'ATLAS_MITIGATION' })
  expect(wrapper.text()).toContain('Choose ATLAS mitigations')
  expect(filter('Tactic')).toBeUndefined()
})

it('says when they could not be read', async () => {
  store.catalog = new Map()
  store.isCatalogReady = {}
  store.catalogError = 'x'
  await show()
  expect(wrapper.find('[role="alert"]').text()).toContain('Could not read the techniques.')
  await press('Try again')
  expect(store.hydrateCatalog).toHaveBeenCalledTimes(2)
})
