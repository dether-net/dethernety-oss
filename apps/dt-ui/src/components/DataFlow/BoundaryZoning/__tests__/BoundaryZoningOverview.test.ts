// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'

// Datacenter (its own zone) ─ App tier (inherits) ─ App pod (inherits) ; Lonely (not set) ; Edge (not set) ─ Edge pod
// (not set). The zones are resolved by the real rules, over a store that saves into its own nodes.
const { state } = vi.hoisted(() => ({ state: { store: null as any } }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => state.store }))

import { resolveEffectiveZone } from '@/utils/effectiveZone'
import BoundaryZoningOverview from '../BoundaryZoningOverview.vue'

const boundary = (id: string, label: string, data: object = {}, parentId?: string) =>
  ({ id, type: 'BOUNDARY', parentId, data: { label, zone: null, planes: [], ...data } })

const makeStore = () => {
  const store: any = reactive({
    defaultBoundaryId: 'root',
    root: { id: 'root', type: 'BOUNDARY', data: { label: 'Root', zone: null } },
    nodes: [
      boundary('b1', 'Datacenter', { zone: 'INTERNAL', conduits: [{ peerId: 'x', direction: 'OUTBOUND' }] }),
      boundary('b2', 'App tier', { planes: ['WORKLOAD'] }, 'b1'),
      boundary('b6', 'App pod', {}, 'b2'),
      boundary('b3', 'Lonely'),
      boundary('b4', 'Edge'),
      boundary('b5', 'Edge pod', {}, 'b4'),
    ],
    allBoundaries: () => store.nodes,
    boundaryById: (id: string) => (id === 'root' ? store.root : store.nodes.find((n: any) => n.id === id)),
    effectiveZone: (id: string) => resolveEffectiveZone(id, store.boundaryById, 'root'),
    failing: [] as string[],
    updateNode: vi.fn(async ({ nodeId, updates }: any) => {
      if (store.failing.includes(nodeId)) return false
      store.nodes = store.nodes.map((n: any) => (n.id === nodeId ? { ...n, data: { ...n.data, ...updates.data } } : n))
      return true
    }),
  })
  return store
}

const box = { template: '<div><slot /></div>' }
const stubs = {
  VDialog: { name: 'VDialog', props: ['persistent'], template: '<div><slot /></div>' },
  VCard: box,
  VTable: { template: '<table><slot /></table>' },
  VSelect: {
    name: 'VSelect',
    props: ['modelValue', 'items', 'disabled'],
    emits: ['update:modelValue'],
    template: '<div class="vsel"><slot name="selection" :item="items.find(i => i.value === modelValue)" /></div>',
  },
  VCheckboxBtn: {
    name: 'VCheckboxBtn',
    props: ['modelValue', 'indeterminate'],
    emits: ['update:modelValue'],
    template: '<input type="checkbox" :checked="modelValue" @click="$emit(\'update:modelValue\', !modelValue)" />',
  },
  VMenu: { template: '<div><slot name="activator" :props="{}" /><slot /></div>' },
  VList: box,
  VListItem: { props: ['title'], template: '<div class="choice">{{ title }}</div>' },
  VListSubheader: box,
  VSpacer: true,
  VIcon: true,
  VSheet: box,
  VBtn: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
  ChannelDialog: {
    name: 'ChannelDialog',
    props: ['currentBoundaryId', 'existingConduits', 'showApproved', 'zoneOf', 'roleOf'],
    emits: ['add', 'remove', 'close'],
    template: '<div class="channels" />',
  },
  UnsavedChangesPrompt: {
    name: 'UnsavedChangesPrompt',
    props: ['show', 'detail', 'saving'],
    emits: ['discard', 'keep-editing', 'save-and-close'],
    template: '<div class="prompt" />',
  },
}

const mountOverview = () => mount(BoundaryZoningOverview, { global: { stubs } })
type Overview = ReturnType<typeof mountOverview>

const row = (w: Overview, id: string) => w.find(`tr[data-id="${id}"]`)
const shown = (w: Overview) => w.findAll('tr[data-id]').map(r => r.attributes('data-id'))
const cell = (w: Overview, id: string, at: number) => row(w, id).findAll('td')[at].text()
const zoneField = (w: Overview, id: string) => row(w, id).findAllComponents({ name: 'VSelect' })[0]
const roleField = (w: Overview, id: string) => row(w, id).findAllComponents({ name: 'VSelect' })[1]
const setZone = (w: Overview, id: string, zone: string) => zoneField(w, id).vm.$emit('update:modelValue', zone)
const tick = (w: Overview, id: string) => row(w, id).find('input').trigger('click')
const segment = (w: Overview, text: string) => w.findAll('.seg button').find(b => b.text().startsWith(text))!
const choose = (w: Overview, title: string) => w.findAll('.choice').find(c => c.text() === title)!.trigger('click')
const saveButton = (w: Overview) => w.find('.dialog-foot-main')
const prompt = (w: Overview) => w.findComponent({ name: 'UnsavedChangesPrompt' })
const hint = (w: Overview) => w.find('.dialog-foot-hint').text()

beforeEach(() => {
  state.store = makeStore()
})

describe('BoundaryZoningOverview — the rows', () => {
  it('shows every boundary under its parent, unfolded, with no fold button on one without children', () => {
    const w = mountOverview()
    expect(shown(w)).toEqual(['b1', 'b2', 'b6', 'b3', 'b4', 'b5'])
    expect(row(w, 'b1').find('.zoning-name').attributes('style')).toContain('0px')
    expect(row(w, 'b6').find('.zoning-name').attributes('style')).toContain('44px')
    expect(row(w, 'b1').find('button.zoning-twisty').attributes('aria-expanded')).toBe('true')
    expect(row(w, 'b3').find('button.zoning-twisty').exists()).toBe(false)
  })

  it('names each zone in full and where it comes from', () => {
    const w = mountOverview()
    expect(cell(w, 'b1', 2)).toBe('Internal')
    expect(cell(w, 'b1', 3)).toBe('This boundary')
    expect(cell(w, 'b6', 3)).toBe('Inherited from Datacenter')
    expect(cell(w, 'b3', 3)).toBe('Not set, read as Internal')
    expect(cell(w, 'b2', 4)).toBe('Workload')
    expect(cell(w, 'b1', 5)).toBe('1')
    expect(cell(w, 'b2', 5)).toBe('Add')
  })

  it('folds a parent, and says how many boundaries without a zone that hides', async () => {
    const w = mountOverview()
    await row(w, 'b4').find('button.zoning-twisty').trigger('click')
    expect(shown(w)).toEqual(['b1', 'b2', 'b6', 'b3', 'b4'])
    expect(row(w, 'b4').find('.zoning-unset-inside').text()).toBe('1 not set inside')
    await row(w, 'b1').find('button.zoning-twisty').trigger('click')
    expect(row(w, 'b1').find('.zoning-unset-inside').exists()).toBe(false)
  })

  it('lists flat what is not set, or what the search finds', async () => {
    const w = mountOverview()
    expect(w.findAll('.seg button').map(b => b.text())).toEqual(['All · 6', 'Not set · 3'])
    await segment(w, 'Not set').trigger('click')
    expect(shown(w)).toEqual(['b3', 'b4', 'b5'])
    expect(row(w, 'b4').find('.zoning-twisty').exists()).toBe(false)
    await w.find('input[type="search"]').setValue('POD')
    expect(shown(w)).toEqual(['b5'])
    await segment(w, 'All').trigger('click')
    expect(shown(w)).toEqual(['b6', 'b5'])
    await w.find('input[type="search"]').setValue('nothing like it')
    expect(w.text()).toContain('No boundary matches the search.')
  })

  it('says so when every boundary has a zone, and when there is none', async () => {
    state.store.root.data.zone = 'INTERNAL'
    const w = mountOverview()
    await segment(w, 'Not set').trigger('click')
    expect(w.text()).toContain('Every boundary has a zone, its own or an inherited one.')
    state.store.nodes = []
    await flushPromises()
    expect(w.text()).toContain('This model has no boundaries yet.')
  })
})

describe('BoundaryZoningOverview — the edits', () => {
  it('stores nothing before Save, and shows at once what the boundaries inside inherit', async () => {
    const w = mountOverview()
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    expect(hint(w)).toBe('No changes to save')
    setZone(w, 'b1', 'RESTRICTED')
    await flushPromises()
    expect(cell(w, 'b2', 2)).toBe('Restricted')
    expect(cell(w, 'b6', 2)).toBe('Restricted')
    expect(row(w, 'b1').classes()).toContain('zoning-row--changed')
    expect(row(w, 'b2').classes()).not.toContain('zoning-row--changed')
    expect(hint(w)).toBe('1 boundary changed')
    expect(state.store.updateNode).not.toHaveBeenCalled()
  })

  it('saves only what was changed on each boundary', async () => {
    const w = mountOverview()
    setZone(w, 'b1', 'INHERIT')
    roleField(w, 'b3').vm.$emit('update:modelValue', 'BOTH')
    await flushPromises()
    expect(cell(w, 'b1', 3)).toBe('Not set, read as Internal')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(state.store.updateNode.mock.calls.map((c: any) => c[0])).toEqual([
      { nodeId: 'b1', updates: { data: { zone: null } } },
      { nodeId: 'b3', updates: { data: { planes: ['WORKLOAD', 'MANAGEMENT'] } } },
    ])
    expect(hint(w)).toBe('2 boundaries saved')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('takes a change back to the saved value as no change', async () => {
    const w = mountOverview()
    setZone(w, 'b1', 'PUBLIC')
    setZone(w, 'b1', 'INTERNAL')
    await flushPromises()
    expect(saveButton(w).attributes('disabled')).toBeDefined()
  })

  it('reverts every change', async () => {
    const w = mountOverview()
    expect(w.find('.zoning-revert').exists()).toBe(false)
    setZone(w, 'b1', 'PUBLIC')
    await flushPromises()
    await w.find('.zoning-revert').trigger('click')
    expect(cell(w, 'b1', 2)).toBe('Internal')
    expect(hint(w)).toBe('No changes to save')
  })

  it('keeps a boundary that could not be saved as changed, saves the others, and says so', async () => {
    state.store.failing = ['b3']
    const w = mountOverview()
    setZone(w, 'b3', 'VENDOR')
    setZone(w, 'b4', 'PUBLIC')
    await flushPromises()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.text()).toContain('1 boundary could not be saved. Try again.')
    expect(row(w, 'b3').classes()).toContain('zoning-row--changed')
    expect(cell(w, 'b3', 2)).toBe('Trusted external')
    expect(row(w, 'b4').classes()).not.toContain('zoning-row--changed')
  })

  it('keeps a row in "Not set" until its zone is saved', async () => {
    const w = mountOverview()
    await segment(w, 'Not set').trigger('click')
    setZone(w, 'b4', 'PUBLIC')
    await flushPromises()
    expect(shown(w)).toEqual(['b3', 'b4', 'b5'])
    expect(segment(w, 'Not set').text()).toBe('Not set · 1')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(shown(w)).toEqual(['b3'])
  })
})

describe('BoundaryZoningOverview — the channels', () => {
  const dialog = (w: Overview) => w.findComponent({ name: 'ChannelDialog' })
  const openChannels = async (w: Overview, id: string) => {
    await row(w, id).find('.zoning-channels').trigger('click')
    return dialog(w)
  }
  const out = (peerId: string, justification?: string) => ({ peerId, peerName: peerId, direction: 'OUTBOUND', justification })
  const conduitsSent = () => state.store.updateNode.mock.calls.map((c: any) => [c[0].nodeId, c[0].updates.data.conduits])

  it('are opened from the number, or from Add, with the unsaved zones and roles', async () => {
    const w = mountOverview()
    setZone(w, 'b3', 'VENDOR')
    await flushPromises()
    const has = await openChannels(w, 'b1')
    expect([has.props('currentBoundaryId'), has.props('showApproved')]).toEqual(['b1', true])
    has.vm.$emit('close')
    await flushPromises()
    expect(dialog(w).exists()).toBe(false)
    const none = await openChannels(w, 'b2')
    expect([none.props('currentBoundaryId'), none.props('showApproved')]).toEqual(['b2', false])
    expect(none.props('zoneOf')('b3').zone).toBe('VENDOR')
    expect(none.props('roleOf')('b2')).toBe('WORKLOAD')
  })

  it('show on both boundaries at once, are stored only on Save, and once', async () => {
    const w = mountOverview()
    const open = await openChannels(w, 'b3')
    open.vm.$emit('add', [out('b4', 'orders')])
    await flushPromises()
    expect([cell(w, 'b3', 5), cell(w, 'b4', 5)]).toEqual(['1', '1'])
    expect(open.props('existingConduits')).toEqual([out('b4', 'orders')])
    expect(row(w, 'b4').classes()).toContain('zoning-row--changed')
    expect(hint(w)).toBe('2 boundaries changed')
    expect(state.store.updateNode).not.toHaveBeenCalled()
    open.vm.$emit('close')
    await flushPromises()
    // Seen from the other end, it comes in.
    expect((await openChannels(w, 'b4')).props('existingConduits')).toEqual([
      { peerId: 'b3', peerName: 'Lonely', direction: 'INBOUND', justification: 'orders' },
    ])
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(conduitsSent()).toEqual([['b3', [out('b4', 'orders')]]])
    expect(hint(w)).toBe('2 boundaries saved')
  })

  it('keep the saved ones when one is added, and are saved together with the zone', async () => {
    const w = mountOverview()
    setZone(w, 'b1', 'PUBLIC')
    await flushPromises()
    ;(await openChannels(w, 'b1')).vm.$emit('add', [out('b3')])
    await flushPromises()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(state.store.updateNode.mock.calls.map((c: any) => c[0])).toEqual([
      { nodeId: 'b1', updates: { data: { zone: 'PUBLIC', conduits: [{ peerId: 'x', direction: 'OUTBOUND' }, out('b3')] } } },
    ])
  })

  it('take a removed one away, and one put back or taken back is no change', async () => {
    const w = mountOverview()
    const open = await openChannels(w, 'b1')
    open.vm.$emit('remove', { peerId: 'x', direction: 'OUTBOUND' })
    await flushPromises()
    expect(cell(w, 'b1', 5)).toBe('Add')
    expect(row(w, 'b1').classes()).toContain('zoning-row--changed')
    open.vm.$emit('add', [{ peerId: 'x', direction: 'OUTBOUND' }])
    open.vm.$emit('add', [out('b3')])
    open.vm.$emit('remove', { peerId: 'b3', direction: 'OUTBOUND' })
    await flushPromises()
    expect(cell(w, 'b1', 5)).toBe('1')
    expect(hint(w)).toBe('No changes to save')
    open.vm.$emit('remove', { peerId: 'x', direction: 'OUTBOUND' })
    await flushPromises()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(conduitsSent()).toEqual([['b1', []]])
  })

  it('sends each boundary only the ones edited on it, over what is saved by then', async () => {
    const w = mountOverview()
    ;(await openChannels(w, 'b3')).vm.$emit('add', [out('b4')])
    dialog(w).vm.$emit('close')
    await flushPromises()
    ;(await openChannels(w, 'b4')).vm.$emit('add', [out('b2')])
    await flushPromises()
    // The store lays a saved channel on its other end, as the real one does.
    const save = state.store.updateNode.getMockImplementation()
    state.store.updateNode.mockImplementation(async (edit: any) => {
      const done = await save(edit)
      if (edit.nodeId === 'b3') state.store.boundaryById('b4').data.conduits = [{ peerId: 'b3', direction: 'INBOUND' }]
      return done
    })
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(conduitsSent()).toEqual([
      ['b3', [out('b4')]],
      ['b4', [{ peerId: 'b3', direction: 'INBOUND' }, out('b2')]],
    ])
    expect(hint(w)).toBe('3 boundaries saved')
  })

  it('stay unsaved when their boundary could not be saved, and go with Revert', async () => {
    state.store.failing = ['b3']
    const w = mountOverview()
    ;(await openChannels(w, 'b3')).vm.$emit('add', [out('b4')])
    await flushPromises()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.text()).toContain('2 boundaries could not be saved. Try again.')
    expect(cell(w, 'b4', 5)).toBe('1')
    await w.find('.zoning-revert').trigger('click')
    expect(cell(w, 'b4', 5)).toBe('Add')
  })
})

describe('BoundaryZoningOverview — a zone on the ticked rows', () => {
  it('offers it once a row is ticked, and sets it on those rows alone', async () => {
    const w = mountOverview()
    expect(w.find('.zoning-set').exists()).toBe(false)
    await tick(w, 'b3')
    await tick(w, 'b4')
    expect(w.find('.zoning-ticked').text()).toBe('2 selected')
    await choose(w, 'Restricted')
    expect(cell(w, 'b3', 3)).toBe('This boundary')
    expect(cell(w, 'b4', 3)).toBe('This boundary')
    expect(cell(w, 'b5', 3)).toBe('Inherited from Edge')
    expect(hint(w)).toBe('2 boundaries changed')
    expect(w.find('.zoning-set').exists()).toBe(false)
    expect(state.store.updateNode).not.toHaveBeenCalled()
  })

  it('takes the zone of its own away with Inherit from the parent', async () => {
    const w = mountOverview()
    await tick(w, 'b1')
    await choose(w, 'Inherit from the parent')
    expect(cell(w, 'b1', 3)).toBe('Not set, read as Internal')
  })

  it('says when a ticked row is not shown', async () => {
    const w = mountOverview()
    await tick(w, 'b5')
    await row(w, 'b4').find('button.zoning-twisty').trigger('click')
    expect(w.find('.zoning-ticked').text()).toBe('1 selected (1 not shown)')
  })

  it('ticks and unticks every row shown', async () => {
    const w = mountOverview()
    const all = w.find('thead input')
    await all.trigger('click')
    expect(w.find('.zoning-ticked').text()).toBe('6 selected')
    await all.trigger('click')
    expect(w.find('.zoning-ticked').exists()).toBe(false)
  })
})

describe('BoundaryZoningOverview — the ways out', () => {
  it('closes at once, and opens a boundary by its name at once, with nothing unsaved', async () => {
    const w = mountOverview()
    await w.find('.dialog-foot-cancel').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    await row(w, 'b2').find('.zoning-link').trigger('click')
    expect(w.emitted('open-boundary')).toEqual([['b2']])
  })

  it('asks first with unsaved changes: keep editing, discard, or save and go on', async () => {
    const w = mountOverview()
    setZone(w, 'b3', 'PUBLIC')
    await flushPromises()
    await row(w, 'b2').find('.zoning-link').trigger('click')
    expect(w.emitted('open-boundary')).toBeUndefined()
    expect(prompt(w).props('show')).toBe(true)
    prompt(w).vm.$emit('keep-editing')
    await flushPromises()
    expect(prompt(w).props('show')).toBe(false)
    expect(hint(w)).toBe('1 boundary changed')

    await row(w, 'b2').find('.zoning-link').trigger('click')
    prompt(w).vm.$emit('save-and-close')
    await flushPromises()
    expect(state.store.updateNode).toHaveBeenCalledTimes(1)
    expect(w.emitted('open-boundary')).toEqual([['b2']])

    setZone(w, 'b3', 'VENDOR')
    await flushPromises()
    await w.find('.dialog-banner-close').trigger('click')
    prompt(w).vm.$emit('discard')
    await flushPromises()
    expect(state.store.updateNode).toHaveBeenCalledTimes(1)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('stays open when saving on the way out fails', async () => {
    state.store.failing = ['b3']
    const w = mountOverview()
    setZone(w, 'b3', 'PUBLIC')
    await flushPromises()
    await w.find('.dialog-foot-cancel').trigger('click')
    prompt(w).vm.$emit('save-and-close')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(prompt(w).props('show')).toBe(false)
    expect(w.text()).toContain('could not be saved')
  })
})
