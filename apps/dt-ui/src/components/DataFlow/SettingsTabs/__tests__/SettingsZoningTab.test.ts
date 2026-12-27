// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

type Boundary = { id: string, parentId?: string, data: Record<string, unknown> }
let boundaries: Boundary[] = []

vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => ({
    defaultBoundaryId: 'root',
    boundaryById: (id: string) => boundaries.find(b => b.id === id) ?? null,
    allBoundaries: () => boundaries.filter(b => b.id !== 'root'),
  }),
}))

import SettingsZoningTab from '../SettingsZoningTab.vue'
import { INHERIT } from '@/utils/zoneColor'

const VSelect = {
  name: 'VSelect',
  props: ['modelValue', 'items', 'label'],
  emits: ['update:modelValue'],
  template: '<div class="v-select-stub"><slot name="selection" :item="{ title: modelValue }" /></div>',
}
const VCombobox = {
  name: 'VCombobox',
  props: ['modelValue', 'placeholder', 'items'],
  emits: ['update:modelValue'],
  template: '<div><slot v-for="title in items" name="item" :props="{ title }" :internal-item="{ title }" /></div>',
}
const slotted = (tag: string) => ({ template: `<${tag}><slot /></${tag}>` })
// What the dialog does is covered by its own tests; here only what it is given and what comes of its events.
const ChannelDialog = {
  name: 'ChannelDialog',
  props: ['currentBoundaryId', 'existingConduits', 'showApproved', 'openOn', 'zoneOf'],
  emits: ['close', 'add', 'remove'],
  template: '<div class="channel-stub" />',
}
const stubs = {
  VCard: slotted('div'),
  VContainer: slotted('div'),
  VSelect,
  VCombobox,
  VBtn: slotted('button'),
  VListItem: { props: ['title', 'subtitle'], template: '<div :data-choice="title" :data-on="subtitle" />' },
  VChip: { template: '<span class="chip"><slot /></span>' },
  VIcon: { props: ['icon'], template: '<i :data-icon="icon" />' },
  VTooltip: { props: ['text'], template: '<div :data-tip="text"><slot name="activator" :props="{}" /></div>' },
  ChannelDialog,
}

const EMPTY = { zone: null as any, domains: [] as string[], planes: [] as any[], conduits: [] as any[] }
let wrapper: VueWrapper<any>
const show = (zoning: Partial<typeof EMPTY> = {}) => {
  wrapper = mount(SettingsZoningTab, {
    props: { zoning: { ...EMPTY, ...zoning }, boundaryId: 'b-1' },
    global: { stubs },
    attachTo: document.body,
  })
}
const last = () => wrapper.emitted('update:zoning')!.at(-1)![0] as typeof EMPTY
const selects = () => wrapper.findAllComponents(VSelect)
const hint = () => wrapper.find('#zoning-zone-hint').text()
const rows = () => wrapper.findAll('.channel-row')
const dialog = () => wrapper.findComponent(ChannelDialog)

beforeEach(() => {
  boundaries = [
    { id: 'root', data: { label: 'Model' } },
    { id: 'dc', parentId: 'root', data: { label: 'Datacenter', zone: 'RESTRICTED' } },
    { id: 'b-1', parentId: 'dc', data: { label: 'Payments', zone: 'PUBLIC' } },
    { id: 'p1', parentId: 'root', data: { label: 'Payments DB', zone: 'INTERNAL' } },
    { id: 'p2', parentId: 'root', data: { label: 'Partner' } },
  ]
})
afterEach(() => wrapper?.unmount())

describe('SettingsZoningTab: the zone', () => {
  it('is the boundary\'s own, with what it means', () => {
    show({ zone: 'EXPOSED' })
    expect(selects()[0].props('modelValue')).toBe('EXPOSED')
    expect(selects()[0].text()).toBe('Behind the front door (DMZ)')
    expect(hint()).toBe('Reachable only through a public edge')
  })

  it('is what it inherits where it has none, over the zone that is still saved', () => {
    show()
    expect(selects()[0].props('modelValue')).toBe(INHERIT)
    expect(selects()[0].text()).toBe('Restricted')
    expect(selects()[0].find('.zone-soft').exists()).toBe(true)
    expect(hint()).toContain('Inherited from Datacenter.')
  })

  it('is only read as one where nothing around it has one', () => {
    boundaries[1].data.zone = null
    show()
    expect(hint()).toBe('Not set, read as Internal')
  })

  it('is set, and taken away with Inherit', () => {
    show({ zone: 'PUBLIC' })
    selects()[0].vm.$emit('update:modelValue', 'RESTRICTED')
    expect(last().zone).toBe('RESTRICTED')
    selects()[0].vm.$emit('update:modelValue', INHERIT)
    expect(last().zone).toBeNull()
  })
})

describe('SettingsZoningTab: the role and the business function', () => {
  it('always show, with an example while there is no function', () => {
    show()
    expect(selects()[1].props()).toMatchObject({ label: 'Role', modelValue: 'UNDECIDED' })
    expect(wrapper.findComponent(VCombobox).props('placeholder')).toBe('For example: payments')
  })

  it.each([
    ['UNDECIDED', []],
    ['WORKLOAD', ['WORKLOAD']],
    ['MANAGEMENT', ['MANAGEMENT']],
    ['BOTH', ['WORKLOAD', 'MANAGEMENT']],
  ])('sets the role %s', (role, planes) => {
    show()
    selects()[1].vm.$emit('update:modelValue', role)
    expect(last().planes).toEqual(planes)
  })

  it('shows both roles as one, in either order', () => {
    show({ planes: ['MANAGEMENT', 'WORKLOAD'] })
    expect(selects()[1].props('modelValue')).toBe('BOTH')
  })

  it('sets the functions, and keeps the rest', () => {
    show({ zone: 'PUBLIC', domains: ['erp'] })
    wrapper.findComponent(VCombobox).vm.$emit('update:modelValue', ['erp', 'payments'])
    expect(last()).toEqual({ ...EMPTY, zone: 'PUBLIC', domains: ['erp', 'payments'] })
    wrapper.findComponent(VCombobox).vm.$emit('update:modelValue', null)
    expect(last().domains).toEqual([])
  })
})

describe('SettingsZoningTab: the functions of the other boundaries', () => {
  const field = () => wrapper.findComponent(VCombobox)
  beforeEach(() => {
    boundaries.find(b => b.id === 'b-1')!.data.domains = ['mine']
    boundaries.find(b => b.id === 'p1')!.data.domains = ['Payments', 'erp']
    boundaries.find(b => b.id === 'p2')!.data.domains = ['payments']
  })

  it('are offered once each, with the boundaries that have them, but not its own', () => {
    show()
    expect(field().props('items')).toEqual(['erp', 'Payments'])
    expect(field().find('[data-choice="Payments"]').attributes('data-on')).toBe('On Payments DB, Partner')
  })

  it('give their spelling to one typed in another case', () => {
    show({ domains: ['erp'] })
    field().vm.$emit('update:modelValue', ['erp', ' PAYMENTS', 'new one'])
    expect(last().domains).toEqual(['erp', 'Payments', 'new one'])
    field().vm.$emit('update:modelValue', ['erp', 'ERP'])
    expect(last().domains).toEqual(['erp'])
  })
})

describe('SettingsZoningTab: the approved channels', () => {
  const OUT = { peerId: 'p1', peerName: 'Old name', direction: 'OUTBOUND', justification: 'card flow' }
  const IN = { peerId: 'p2', direction: 'INBOUND' }

  it('show their way, the other end by its name now, its zone and the reason', () => {
    show({ conduits: [OUT, IN] })
    expect(rows()[0].find('.channel-end').text()).toBe('ToPayments DBInternal')
    expect(rows()[0].find('[data-tip]').attributes('data-tip')).toBe('card flow')
    expect(rows()[0].find('i').attributes('data-icon')).toBe('mdi-arrow-right')
    // No zone anywhere for this one, so none is claimed.
    expect(rows()[1].find('.channel-end').text()).toBe('FromPartner')
    expect(rows()[1].find('[data-tip]').exists()).toBe(false)
  })

  it('open the dialog on the other end', async () => {
    show({ conduits: [OUT, IN] })
    await rows()[1].find('.name-link').trigger('click')
    expect(dialog().props()).toMatchObject({ currentBoundaryId: 'b-1', showApproved: true, openOn: 'p2' })
    dialog().vm.$emit('close')
    await wrapper.vm.$nextTick()
    expect(dialog().exists()).toBe(false)
  })

  it('only name an end that is no longer in the model, and can still remove it', async () => {
    show({ conduits: [{ peerId: 'gone', peerName: 'Old zone', direction: 'OUTBOUND' }] })
    expect(rows()[0].text()).toContain('Old zone')
    expect(rows()[0].find('.name-link').exists()).toBe(false)
    await wrapper.find('.zoning-remove').trigger('click')
    expect(last().conduits).toEqual([])
  })

  it('say when there are none, with a button that opens the dialog to add one', async () => {
    show()
    expect(wrapper.text()).toContain('No channels yet.')
    await wrapper.find('.zoning-add').trigger('click')
    expect(dialog().props()).toMatchObject({ showApproved: false, openOn: null })
  })

  it('take what the dialog adds in one change, both directions at once', async () => {
    show({ conduits: [OUT] })
    await wrapper.find('.zoning-add').trigger('click')
    const added = [{ peerId: 'p2', direction: 'OUTBOUND' }, { peerId: 'p2', direction: 'INBOUND' }]
    dialog().vm.$emit('add', added)
    expect(wrapper.emitted('update:zoning')).toHaveLength(1)
    expect(last().conduits).toEqual([OUT, ...added])
  })

  it('lose only the direction the dialog removes, and the dialog stays', async () => {
    const back = { ...OUT, direction: 'INBOUND' }
    show({ conduits: [OUT, back, IN] })
    await wrapper.find('.zoning-add').trigger('click')
    dialog().vm.$emit('remove', { peerId: 'p1', direction: 'OUTBOUND' })
    await wrapper.vm.$nextTick()
    expect(last().conduits).toEqual([back, IN])
    expect(dialog().exists()).toBe(true)
  })

  it('are removed from their row, and focus goes to the next one, then to the button that adds', async () => {
    show({ conduits: [OUT, IN] })
    await wrapper.setProps({ 'onUpdate:zoning': (zoning: typeof EMPTY) => wrapper.setProps({ zoning }) } as any)
    expect(wrapper.find('.zoning-remove').attributes('aria-label')).toBe('Remove the channel to Payments DB')
    await wrapper.find('.zoning-remove').trigger('click')
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove the channel from Partner'))
    await wrapper.find('.zoning-remove').trigger('click')
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Add channel'))
  })
})
