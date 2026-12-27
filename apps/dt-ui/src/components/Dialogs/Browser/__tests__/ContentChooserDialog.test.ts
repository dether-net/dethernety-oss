// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { handles, stubs } from '@/components/Dialogs/General/__tests__/chooserHarness'

/** Choosing a model, or adding controls, out of all there are: the search, the folder filter, and what is handed over. */

const m = vi.hoisted(() => ({ index: vi.fn(), getModel: vi.fn(), getControl: vi.fn(), createControl: vi.fn(), loadFacts: vi.fn() }))
const FOLDERS = [{ id: 'pay', name: 'Payments' }, { id: 'eu', name: 'EU', parentFolder: { id: 'pay' } }, { id: 'none', name: 'Empty' }]
vi.mock('@/stores/folderStore', () => ({
  useFolderStore: () => ({ folders: FOLDERS, fetchFolders: async () => {}, fetchContentIndex: m.index }),
}))
vi.mock('@/stores/modelsStore', () => ({ useModelsStore: () => ({ getModel: m.getModel }) }))
vi.mock('@/stores/controlsStore', () => ({ useControlsStore: () => ({ getControl: m.getControl, createControl: m.createControl }) }))
const FACTS = [
  { key: 'issues', text: '2 issues', hint: '2 unfinished issues (1 critical)', worst: { severity: 'critical', text: '1 critical' } },
  { key: 'risks', text: '1 risk', hint: '1 open risk' },
  { key: 'opened', text: 'opened 1h ago', hint: 'opened 1h ago by you, in this browser' },
]
vi.mock('@/composables/useModelFacts', () => ({
  useModelFacts: () => ({ load: m.loadFacts, factsOf: (id: string) => (id === 'shop' ? FACTS : []) }),
}))
vi.mock('@/components/Dialogs/Control/ControlDialog.vue', () => ({
  default: { name: 'ControlDialog', props: ['id'], emits: ['control:closed'], render: () => null },
}))
vi.mock('@/components/ListPage/FolderFilter.vue', () => ({
  default: { name: 'FolderFilter', props: ['modelValue', 'folders', 'items'], emits: ['update:modelValue'], render: () => null },
}))

import ContentChooserDialog from '../ContentChooserDialog.vue'

const MODELS = [
  { id: 'shop', name: 'Shop', folderId: 'eu' },
  { id: 'payments', name: 'Payments' },
  { id: 'bank', name: 'Bank', folderId: 'pay' },
]
const CONTROLS = [{ id: 'waf', name: 'Firewall' }, { id: 'bak', name: 'Backups', folderId: 'eu' }]

let wrapper: VueWrapper
const { ids, row, badge, detail, count, search, click, press, button } = handles(() => wrapper)
const show = async (props: Record<string, unknown> = {}) => {
  wrapper = mount(ContentChooserDialog, {
    props: { kind: 'model', title: 'Choose a model: Web', ...props } as any,
    global: { components: stubs },
    attachTo: document.body,
  })
  await flushPromises()
}
const settle = async () => {
  vi.advanceTimersByTime(200)
  await flushPromises()
}
const inFolder = async (id: string) => {
  wrapper.findComponent({ name: 'FolderFilter' }).vm.$emit('update:modelValue', id)
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.resetAllMocks()
  m.index.mockResolvedValue({ models: MODELS, controls: CONTROLS })
  m.getModel.mockImplementation(async ({ modelId }) => ({ id: modelId, name: modelId, description: `About ${modelId}` }))
  m.getControl.mockImplementation(async ({ controlId }) => ({ id: controlId, name: controlId, description: '', controlClasses: [{ name: 'Filter' }] }))
})
afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
})

describe('choosing a model', () => {
  it('lists all of them by name, each with the folders it is in', async () => {
    await show()
    expect(ids()).toEqual(['bank', 'payments', 'shop'])
    expect(count()).toBe('3 models')
    expect(row('shop').text()).toContain('Payments / EU')
    expect(row('payments').text()).toContain('Home')
  })

  it('finds by name first, then by folder', async () => {
    await show()
    await search('payments')
    expect(ids()).toEqual(['payments', 'bank', 'shop'])
  })

  it('has in a folder what is in those inside it, and Home alone only what is in none', async () => {
    await show()
    await inFolder('pay')
    expect(ids()).toEqual(['bank', 'shop'])
    await inFolder('eu')
    expect(ids()).toEqual(['shop'])
    await inFolder('home')
    expect(ids()).toEqual(['payments'])
    await press('Clear filters')
    expect(ids()).toHaveLength(3)
  })

  it('shows what the selected one is, and hands it over', async () => {
    await show({ mainLabel: 'Open' })
    await click('shop')
    await settle()
    expect(detail()).toContain('About shop')
    await press('Open')
    expect(wrapper.emitted('select')).toEqual([[{ id: 'shop', name: 'Shop' }]])
  })

  it('does not offer the current one again, nor the model it is in', async () => {
    await show({ currentId: 'shop', ownModelId: 'bank' })
    expect([badge('shop'), badge('bank')]).toEqual(['Current', 'This model'])
    expect(detail()).toContain('Shop')
    expect(button('Select').attributes('disabled')).toBeDefined()
    await click('bank')
    expect(detail()).not.toContain('Bank')
  })

  it('says in the list when a model was opened, and beside it its issues and risks too', async () => {
    await show()
    expect(m.loadFacts).toHaveBeenCalled()
    expect(row('shop').text()).toContain('opened 1h ago')
    expect(row('shop').text()).not.toContain('issues')
    await click('shop')
    expect(wrapper.findAll('.fact').map(fact => fact.text().replace(/\s+/g, ' '))).toEqual(['2 issues (1 critical)', '1 risk', 'opened 1h ago'])
    expect(wrapper.find('.fact router-link').exists()).toBe(false)
    await click('bank')
    expect(wrapper.find('.fact').exists()).toBe(false)
  })

  it('links the issues and the risks to their pages, on that model, where asked to', async () => {
    const RouterLink = { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' }
    wrapper = mount(ContentChooserDialog, {
      props: { kind: 'model', title: 'Open a model', linkFacts: true },
      global: { components: { ...stubs, RouterLink } },
      attachTo: document.body,
    })
    await flushPromises()
    await click('shop')
    expect(wrapper.findAll('.fact a').map(link => JSON.parse(link.attributes('data-to')!))).toEqual([
      { path: '/issues', query: { model: 'shop' } },
      { path: '/risks', query: { model: 'shop' } },
    ])
  })

  it('says when the selected one cannot be read', async () => {
    m.getModel.mockRejectedValue(new Error('down'))
    await show()
    await click('shop')
    await settle()
    expect(detail()).toContain('Could not read this model.')
  })

  it('says when the models cannot be read', async () => {
    m.index.mockResolvedValue(null)
    await show()
    expect(wrapper.text()).toContain('Could not read the models.')
  })
})

describe('adding controls', () => {
  const controls = (props = {}) => show({ kind: 'control', title: 'Add controls', ...props })

  it('hands over all that were added together, on the way out', async () => {
    await controls()
    expect(m.loadFacts).not.toHaveBeenCalled()
    await click('waf')
    await press('Add')
    expect(badge('waf')).toBe('Added')
    await click('bak')
    await press('Add')
    expect(wrapper.emitted('add')).toBeUndefined()
    await press('Done')
    expect(wrapper.emitted('add')).toEqual([[[
      expect.objectContaining({ id: 'waf', controlClasses: [{ name: 'Filter' }] }), expect.objectContaining({ id: 'bak' }),
    ]]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('does not close on a second press before the added ones are handed over', async () => {
    let answer = (_: unknown) => {}
    m.getControl.mockReturnValue(new Promise(resolve => { answer = resolve }))
    await controls()
    await click('waf')
    await press('Add')
    await press('Done')
    await press('Done')
    expect(wrapper.emitted('close')).toBeUndefined()
    answer({ id: 'waf', name: 'Firewall' })
    await flushPromises()
    expect(wrapper.emitted('add')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('takes back one just added by itself, and asks the host for one that was there', async () => {
    await controls({ addedIds: ['bak'] })
    await click('waf')
    await press('Add')
    await press('Remove')
    expect(badge('waf')).toBe('')
    expect(wrapper.emitted('remove-request')).toBeUndefined()
    await click('bak')
    await press('Remove')
    expect(wrapper.emitted('remove-request')).toEqual([['bak']])
    await press('Done')
    expect(wrapper.emitted('add')).toBeUndefined()
  })

  it('makes a new one in the folder on show, and selects it once its dialog is closed', async () => {
    m.createControl.mockResolvedValue({ id: 'new' })
    await controls()
    await inFolder('eu')
    await press('New control')
    expect(m.createControl).toHaveBeenCalledWith(expect.objectContaining({ folderId: 'eu', classIds: [] }))
    m.index.mockResolvedValue({ models: [], controls: [...CONTROLS, { id: 'new', name: 'Key rotation', folderId: 'eu' }] })
    wrapper.findComponent({ name: 'ControlDialog' }).vm.$emit('control:closed')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'ControlDialog' }).exists()).toBe(false)
    expect(detail()).toContain('Key rotation')
    expect(button('Add').attributes('disabled')).toBeUndefined()
  })
})
