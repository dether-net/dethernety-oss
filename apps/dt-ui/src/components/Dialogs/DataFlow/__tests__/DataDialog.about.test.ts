// @vitest-environment happy-dom
/**
 * The Data dialog's Exposures tab, for an item some element holds: Show its own findings, or the findings about it on
 * its holders, read when asked for; a failed read says so, with Try again; and the holding's protection is recorded
 * through the dialog's own way to a holding.
 *
 * Harness as DataDialog.test.ts: stores mocked directly, shallowMount, the tabs' children stubbed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount, shallowMount, flushPromises } from '@vue/test-utils'

const DATA_ITEM = { id: 'd1', name: 'Card', description: '', dataClass: null, sensitivity: null, regulatoryFlags: [] }
const OWN = [{ id: 'e1', name: 'own_finding' }]
const ABOUT = [{ id: 'h1', name: 'unprotected_copy', heldData: true, aboutData: [{ id: 'd1', name: 'Card' }], holder: { id: 'S1', name: 'Ledger' } }]

const mocks = vi.hoisted(() => ({
  flow: {
    getDataItem: vi.fn(),
    getDataClass: vi.fn().mockResolvedValue(null),
    getExposures: vi.fn(),
    getExposuresAboutItem: vi.fn(),
    getAttributesFromClassRelationship: vi.fn().mockResolvedValue({}),
    isOperationLoading: vi.fn().mockReturnValue(false),
    selectedItem: null,
    modelId: 'm1',
    findingsRevision: 0,
    // As the store's own: raised on the reactive store, so the dialog's watcher sees it.
    noteFindingsChanged: () => { mocks.flow.findingsRevision++ },
    nodes: [] as unknown[],
    defaultBoundary: null as unknown,
  },
  issue: {},
  router: { push: vi.fn() },
}))

// Reactive, so a change of `findingsRevision` is seen; a case changes it through `mocks.flow`.
vi.mock('@/stores/flowStore', async () => {
  const { reactive } = await import('vue')
  mocks.flow = reactive(mocks.flow) as typeof mocks.flow
  return { useFlowStore: () => mocks.flow }
})
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => mocks.issue }))
vi.mock('vue-router', () => ({ useRouter: () => mocks.router }))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import DataDialog from '../DataDialog.vue'
import SettingsExposuresTab from '@/components/DataFlow/SettingsTabs/SettingsExposuresTab.vue'
import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'

// The store is shared: a dialog left mounted would read again with the next case's.
enableAutoUnmount(afterEach)

const stubs = { 'v-hover': { template: '<div><slot :isHovering="false" :props="{}" /></div>' } }
const mountDialog = async (holdingLinks = true) => {
  const w = shallowMount(DataDialog, {
    props: { show: true, action: 'edit', id: 'd1', holdingLinks } as any,
    global: { stubs, renderStubDefaultSlot: true },
  })
  await flushPromises()
  return w
}
type Wrapper = Awaited<ReturnType<typeof mountDialog>>
const show = async (w: Wrapper, value: string) => {
  w.findComponent(SegmentedControl).vm.$emit('update:modelValue', value)
  await flushPromises()
}
const tab = (w: Wrapper) => w.findComponent(SettingsExposuresTab)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.flow.getDataItem.mockReturnValue({ ...DATA_ITEM })
  mocks.flow.getExposures.mockResolvedValue(OWN)
  mocks.flow.getExposuresAboutItem.mockResolvedValue(ABOUT)
  mocks.flow.nodes = [{ id: 'S1', data: { label: 'Ledger', dataItems: ['d1'] } }]
  mocks.flow.defaultBoundary = { id: 'B0', data: { dataItems: [] } }
})

describe('the Exposures tab of a held item', () => {
  it('shows Show: Own, the default, with the item\'s own findings, and reads nothing about it until asked', async () => {
    const w = await mountDialog()
    const control = w.findComponent(SegmentedControl)
    expect(control.props('label')).toBe('Show')
    expect((control.props('options') as { title: string }[]).map(o => o.title)).toEqual(['Own', 'About this item, on holders'])
    expect(control.props('modelValue')).toBe('own')
    expect(tab(w).props('about')).toBe(false)
    expect(mocks.flow.getExposuresAboutItem).not.toHaveBeenCalled()
  })

  it('lists the findings about the item on its holders, with the holding\'s protection to record', async () => {
    const w = await mountDialog()
    await show(w, 'about')
    expect(mocks.flow.getExposuresAboutItem).toHaveBeenCalledWith({ dataItemId: 'd1' })
    expect(tab(w).props('about')).toBe(true)
    expect(tab(w).props('exposures')).toEqual(ABOUT)
    expect(tab(w).props('recordHoldings')).toBe(true)
    tab(w).vm.$emit('open-holding', { itemId: 'd1', holderId: 'S1' })
    await flushPromises()
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1' }]])
  })

  it('says in both lists that nothing is assessed while the item has no class, and not once it has one', async () => {
    const w = await mountDialog()
    expect(tab(w).props('notAssessed')).toEqual([{ text: 'Not assessed: no class found.' }])
    await show(w, 'about')
    expect(tab(w).props('notAssessed')).toEqual([{ text: 'Not assessed: no class found.' }])
    mocks.flow.getDataItem.mockReturnValue({ ...DATA_ITEM, dataClass: { id: 'c1' } })
    expect(tab(await mountDialog()).props('notAssessed')).toEqual([])
  })

  it('offers no recording where its host cannot open a holding', async () => {
    const w = await mountDialog(false)
    await show(w, 'about')
    expect(tab(w).props('recordHoldings')).toBe(false)
  })

  it('says when the findings about it could not be read, and reads again on Try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.flow.getExposuresAboutItem.mockRejectedValueOnce(new Error('down'))
    const w = await mountDialog()
    await show(w, 'about')
    expect(w.find('.about-error').text()).toContain('Could not read the findings about this item')
    expect(w.find('.about-error').attributes('role')).toBe('alert')
    expect(tab(w).exists()).toBe(false)
    w.findAll('.about-error *').find(el => el.text() === 'Try again')!.trigger('click')
    await flushPromises()
    expect(mocks.flow.getExposuresAboutItem).toHaveBeenCalledTimes(2)
    expect(tab(w).props('exposures')).toEqual(ABOUT)
  })

  it('keeps the list, its expanded view and its messages up while it reads again after an action', async () => {
    const w = await mountDialog()
    await show(w, 'about')
    const before = tab(w).vm
    let answer: (rows: unknown[]) => void = () => {}
    mocks.flow.getExposuresAboutItem.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    tab(w).vm.$emit('updateForm')
    await flushPromises()
    expect(mocks.flow.getExposuresAboutItem).toHaveBeenCalledTimes(2)
    expect(tab(w).exists()).toBe(true)
    expect(tab(w).vm).toBe(before)
    const after = [{ ...ABOUT[0], name: 'unprotected_copy_again' }]
    answer(after)
    await flushPromises()
    expect(tab(w).vm).toBe(before)
    expect(tab(w).props('exposures')).toEqual(after)
  })

  it('keeps Try again in place while it reads, then puts focus on the Show choice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.flow.getExposuresAboutItem.mockRejectedValueOnce(new Error('down'))
    const w = shallowMount(DataDialog, {
      props: { show: true, action: 'edit', id: 'd1', holdingLinks: true } as any,
      global: { stubs: { ...stubs, SegmentedControl: false }, renderStubDefaultSlot: true },
      attachTo: document.body,
    })
    await flushPromises()
    await w.find('.exposures-show button[aria-pressed="false"]').trigger('click')
    await flushPromises()
    let answer: (rows: unknown[]) => void = () => {}
    mocks.flow.getExposuresAboutItem.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    w.findAll('.about-error *').find(el => el.text() === 'Try again')!.trigger('click')
    await flushPromises()
    expect(w.find('.about-error').exists()).toBe(true)
    expect(w.findAll('.about-error *').some(el => el.text() === 'Try again')).toBe(true)
    answer(ABOUT)
    await flushPromises()
    expect(w.find('.about-error').exists()).toBe(false)
    expect(document.activeElement?.textContent).toBe('About this item, on holders')
    w.unmount()
  })

  it('goes back to the item\'s own findings on Own', async () => {
    const w = await mountDialog()
    await show(w, 'about')
    await show(w, 'own')
    expect(tab(w).props('about')).toBe(false)
  })
})

describe('findings brought up to date elsewhere', () => {
  const changed = async () => {
    mocks.flow.findingsRevision++
    await flushPromises()
  }

  it('are read again: the item\'s own, and those about it while they show; unsaved edits stay', async () => {
    const w = await mountDialog()
    ;(w.vm as any).description = 'typed, not saved'
    mocks.flow.getExposures.mockResolvedValue([{ id: 'e2', name: 'own_again' }])
    await changed()
    expect(tab(w).props('exposures')).toEqual([{ id: 'e2', name: 'own_again' }])
    expect(mocks.flow.getExposuresAboutItem).not.toHaveBeenCalled()
    await show(w, 'about')
    mocks.flow.getExposuresAboutItem.mockResolvedValue([])
    await changed()
    expect(tab(w).props('exposures')).toEqual([])
    expect((w.vm as any).description).toBe('typed, not saved')
    expect((w.vm as any).isDirty).toBe(true)
  })

  it('are read again after an action on one of the item\'s own, and unsaved edits stay', async () => {
    const w = await mountDialog()
    ;(w.vm as any).description = 'typed, not saved'
    mocks.flow.getExposures.mockResolvedValue([{ id: 'e2', name: 'own_again' }])
    tab(w).vm.$emit('updateForm')
    await flushPromises()
    expect(tab(w).props('exposures')).toEqual([{ id: 'e2', name: 'own_again' }])
    expect((w.vm as any).description).toBe('typed, not saved')
  })

  it('are made known by an action in the About view, which is on a holder\'s finding: raised once, each list read once', async () => {
    const w = await mountDialog()
    await show(w, 'about')
    const revision = mocks.flow.findingsRevision
    mocks.flow.getExposures.mockClear()
    mocks.flow.getExposuresAboutItem.mockClear()
    tab(w).vm.$emit('updateForm')
    for (let i = 0; i < 5; i++) await flushPromises()
    // The holder's own list, open under the dialog, follows the counter; reading raises nothing again.
    expect(mocks.flow.findingsRevision).toBe(revision + 1)
    expect(mocks.flow.getExposuresAboutItem).toHaveBeenCalledTimes(1)
    expect(mocks.flow.getExposures).toHaveBeenCalledTimes(1)
  })

  it('say so when the first read of the item\'s own fails, with Try again, instead of an empty list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.flow.getExposures.mockRejectedValueOnce(new Error('down'))
    const w = await mountDialog()
    expect(w.find('.own-error').attributes('role')).toBe('alert')
    expect(w.find('.own-error').text()).toContain('Could not read the findings of this item')
    expect(tab(w).exists()).toBe(false)
    w.findAll('.own-error *').find(el => el.text() === 'Try again')!.trigger('click')
    await flushPromises()
    expect(w.find('.own-error').exists()).toBe(false)
    expect(tab(w).props('exposures')).toEqual(OWN)
    // Once read, a later failure keeps the list.
    mocks.flow.getExposures.mockRejectedValueOnce(new Error('down'))
    await changed()
    expect(tab(w).props('exposures')).toEqual(OWN)
  })

  it('drop an answer that a newer read overtook, or that is for another item', async () => {
    const w = await mountDialog()
    const answers: ((rows: unknown[]) => void)[] = []
    mocks.flow.getExposures.mockImplementation(() => new Promise(resolve => { answers.push(resolve) }))
    await changed()
    await changed()
    answers[1]([{ id: 'newest' }])
    answers[0]([{ id: 'older' }])
    await flushPromises()
    expect(tab(w).props('exposures')).toEqual([{ id: 'newest' }])
    await changed()
    ;(w.vm as any).dataId = 'd2'
    answers[2]([{ id: 'of-d1' }])
    await flushPromises()
    expect(tab(w).props('exposures')).toEqual([{ id: 'newest' }])
  })
})

describe('the Exposures tab of an item nothing holds', () => {
  it('shows only the item\'s own findings, with no Show', async () => {
    mocks.flow.nodes = [{ id: 'S1', data: { label: 'Ledger', dataItems: ['d2'] } }]
    const w = await mountDialog()
    expect(w.findComponent(SegmentedControl).exists()).toBe(false)
    expect(tab(w).props('about')).toBe(false)
  })
})
