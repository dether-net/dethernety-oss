// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { handles, stubs } from '@/components/Dialogs/General/__tests__/chooserHarness'

/** Choosing a class out of the whole catalogue: the search, the two filters, the similar ones, and one or several. */

const CLASSES = [
  { classId: 'web', className: 'Web Server', classCategory: 'Compute', moduleId: 'm1', moduleName: 'General', classDescription: 'Serves pages.' },
  { classId: 'idp', className: 'Identity Provider', classCategory: 'Identity', moduleId: 'm1', moduleName: 'General', classDescription: 'Signs people in.' },
  { classId: 'entra', className: 'Entra ID', classCategory: 'Identity', moduleId: 'm2', moduleName: 'Azure', classDescription: 'Serves sign-in.' },
  { classId: 'odd', className: 'Odd One', classCategory: undefined, moduleId: 'm2', moduleName: 'Azure', classDescription: undefined },
]
const store = reactive({
  listResults: new Map<string, unknown>(),
  matchResults: new Map<string, unknown>(),
  isLoading: {} as Record<string, boolean>,
  listError: '',
  matchError: '',
  loadClasses: vi.fn(),
  matchClasses: vi.fn(),
})
vi.mock('@/stores/classSuggestionsStore', () => ({ useClassSuggestionsStore: () => store }))

import ClassChooserDialog from '../ClassChooserDialog.vue'

let wrapper: VueWrapper
const { ids, selected, badge, detail, count, search, choose, filter, click, press, button } = handles(() => wrapper)
const show = async (props: Record<string, unknown> = {}) => {
  wrapper = mount(ClassChooserDialog, {
    props: { title: 'Choose a class: Shop', classLabel: 'COMPONENT', componentType: 'PROCESS', ...props } as any,
    global: { components: stubs, stubs: { FilterMultiSelect: stubs.FilterMultiSelect } },
    attachTo: document.body,
  })
  await flushPromises()
}
const options = (label: string) => (filter(label).props('items') as { title: string, count: number }[]).map(item => `${item.title} ${item.count}`)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  store.listResults = new Map([['COMPONENT:PROCESS', { items: CLASSES }], ['CONTROL:_', { items: CLASSES }]])
  store.matchResults = new Map()
  store.isLoading = {}
  store.listError = ''
  store.matchError = ''
  store.loadClasses.mockReset()
  store.matchClasses.mockReset()
})
afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
})

describe('the classes', () => {
  it('reads all of the kind, and lists them by name with what each is', async () => {
    await show()
    expect(store.loadClasses).toHaveBeenCalledWith({ classLabel: 'COMPONENT', componentType: 'PROCESS' })
    expect(ids()).toEqual(['entra', 'idp', 'odd', 'web'])
    expect(count()).toBe('4 classes')
    expect(detail()).toContain('Entra ID')
    expect(detail()).toContain('Identity · Azure')
    await click('odd')
    expect(detail()).toContain('No description')
  })

  it('has name matches before those in the category, and those before the description', async () => {
    await show()
    await search('serve')
    expect(ids()).toEqual(['web', 'entra'])
    expect(count()).toBe('2 of 4 classes')
    await search('identity')
    expect(ids()).toEqual(['idp', 'entra'])
  })

  it('filters by category and module, each counting what the other leaves', async () => {
    await show()
    expect(options('Category')).toEqual(['Compute 1', 'Identity 2'])
    expect(options('Module')).toEqual(['Azure 2', 'General 2'])
    await choose('Category', ['Identity'])
    expect(ids()).toEqual(['entra', 'idp'])
    // The filter's own other values stay, so a second one can be ticked.
    expect(options('Category')).toEqual(['Compute 1', 'Identity 2'])
    expect(options('Module')).toEqual(['Azure 1', 'General 1'])
    await choose('Module', ['m2'])
    expect(ids()).toEqual(['entra'])
    await press('Clear filters')
    expect(ids()).toHaveLength(4)
  })

  it('says when they could not be read, unless it has them from before', async () => {
    store.listError = 'x'
    await show()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    store.listResults = new Map()
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toContain('Could not read the classes.')
    await press('Try again')
    expect(store.loadClasses).toHaveBeenCalledTimes(2)
  })
})

describe('similar ones', () => {
  const answer = (...found: [string, string][]) => store.matchClasses.mockImplementation(async () => {
    store.matchResults = new Map([['COMPONENT:PROCESS', found.map(([classId, matchType]) => ({ classId, matchType }))]])
  })
  const wait = async () => {
    vi.advanceTimersByTime(300)
    await flushPromises()
  }

  it('come after the matches under a heading, without those listed already or found by type alone', async () => {
    answer(['idp', 'fuzzy_name'], ['entra', 'vector_similarity'], ['odd', 'type_match'], ['gone', 'fuzzy_name'])
    await show()
    await search('identity prov')
    expect(ids()).toEqual(['idp'])
    await wait()
    // By meaning only with a description: the search is both.
    expect(store.matchClasses.mock.calls[0][0].elements).toEqual([{ name: 'identity prov', description: 'identity prov' }])
    expect(ids()).toEqual(['idp', 'entra'])
    expect(wrapper.find('.chooser-group').text()).toBe('Similar')
    expect(count()).toBe('1 of 4 classes')
  })

  it('are filtered too, and dropped once the search is another', async () => {
    answer(['entra', 'fuzzy_name'], ['web', 'fuzzy_name'])
    await show()
    await search('entar')
    expect(wrapper.find('.chooser-list').text()).toBe('Looking for similar ones…')
    await wait()
    expect(ids()).toEqual(['entra', 'web'])
    await choose('Category', ['Compute'])
    expect(ids()).toEqual(['web'])
    await search('entarx')
    expect(ids()).toEqual([])
  })

  it('are left out when they could not be looked for', async () => {
    store.matchResults = new Map([['COMPONENT:PROCESS', [{ classId: 'web', matchType: 'fuzzy_name' }]]])
    store.matchClasses.mockImplementation(async () => { store.matchError = 'x' })
    await show()
    await search('entar')
    await wait()
    expect(wrapper.find('.chooser-list').text()).toBe('Nothing matches. Change the search or the filters.')
  })
})

describe('choosing one', () => {
  it('opens on the current class, which cannot be chosen again', async () => {
    await show({ currentClassId: 'web' })
    expect(selected()).toBe('web')
    expect(badge('web')).toBe('Current')
    expect(button('Select').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('This is the current class')
    expect(button('Remove')).toBeUndefined()
    await click('idp')
    await press('Select')
    expect(wrapper.emitted('commit-request')).toEqual([[{ classId: 'idp' }]])
  })

  it('starts with the text typed before', async () => {
    await show({ initialSearch: 'web' })
    expect(ids()).toEqual(['web'])
  })
})

it('takes several for a control, marking each that is added', async () => {
  await show({ classLabel: 'CONTROL', componentType: null, multiple: true, addedIds: ['web'] })
  await click('idp')
  expect(wrapper.text()).toContain('1 added')
  await press('Add')
  expect(wrapper.emitted('commit-request')).toEqual([[{ classId: 'idp' }]])
  await wrapper.setProps({ addedIds: ['web', 'idp'] } as any)
  expect([badge('web'), badge('idp'), badge('odd')]).toEqual(['Added', 'Added', ''])
  expect(button('Add').attributes('disabled')).toBeDefined()
  expect(wrapper.text()).toContain('Already added')
  // Taken back here too, with focus in the search and not on a button that is gone.
  await press('Remove')
  expect(wrapper.emitted('remove-request')).toEqual([['idp']])
  expect(document.activeElement).toBe(wrapper.find('input').element)
  await wrapper.setProps({ addedIds: ['web'] } as any)
  expect(button('Remove')).toBeUndefined()
  expect(button('Add').attributes('disabled')).toBeUndefined()
  await press('Done')
  expect(wrapper.emitted('close')).toHaveLength(1)
})
