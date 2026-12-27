// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { handles, stubs } from '@/components/Dialogs/General/__tests__/chooserHarness'

/** Approving a channel to another boundary: which one, in which directions, and why. */

// Datacenter holds App tier (with Payments svc in it), Payments DB and Lab.
const NODES = [
  { id: 'dc', data: { label: 'Datacenter' } },
  { id: 'app', parentId: 'dc', data: { label: 'App tier' } },
  { id: 'pay', parentId: 'app', data: { label: 'Payments svc' } },
  { id: 'db', parentId: 'dc', data: { label: 'Payments DB', planes: ['WORKLOAD'], domains: ['Payments', 'Orders'], description: 'Keeps them.' } },
  { id: 'lab', parentId: 'dc', data: { label: 'Lab' } },
].map(node => ({ type: 'BOUNDARY', position: { x: 0, y: 0 }, ...node }))
const ZONES: Record<string, { zone: string, source: string }> = {
  dc: { zone: 'INTERNAL', source: 'declared' },
  app: { zone: 'EXPOSED', source: 'declared' },
  pay: { zone: 'INTERNAL', source: 'inherited' },
  db: { zone: 'RESTRICTED', source: 'declared' },
  lab: { zone: 'INTERNAL', source: 'inherited' },
}
vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => ({
    allBoundaries: () => NODES,
    defaultBoundaryId: '',
    boundaryById: (id: string) => NODES.find(node => node.id === id) ?? null,
    effectiveZone: (id: string) => ZONES[id],
  }),
}))

import ChannelDialog from '../ChannelDialog.vue'

let wrapper: VueWrapper
const { ids, row, badge, detail, count, search, click, press, button, selected } = handles(() => wrapper)
/** In a host that keeps what the dialog adds and removes, as the Zoning tab and the overview do. */
const show = async (currentBoundaryId = 'pay', existingConduits: { peerId: string, direction: string, justification?: string }[] = [], more: object = {}) => {
  let held = existingConduits
  const hold = (next: typeof held) => {
    held = next
    void wrapper.setProps({ existingConduits: held } as any)
  }
  wrapper = mount(ChannelDialog, {
    props: {
      currentBoundaryId,
      existingConduits,
      onAdd: (channels: typeof held) => hold([...held, ...channels]),
      onRemove: (gone: { peerId: string, direction: string }) => hold(held.filter(c => c.peerId !== gone.peerId || c.direction !== gone.direction)),
      ...more,
    } as any,
    global: { components: stubs },
    attachTo: document.body,
  })
  await flushPromises()
}
const lines = () => wrapper.findAll('.channel-approved-text').map(line => line.text().replace(/\s+/g, ' '))
const boxes = () => wrapper.findAllComponents({ name: 'VCheckbox' })
const ticks = () => boxes().map(box => box.props('modelValue'))
const tick = async (at: number, on: boolean) => {
  boxes()[at].vm.$emit('update:modelValue', on)
  await flushPromises()
}
const why = async (text: string) => {
  wrapper.findComponent({ name: 'VTextarea' }).vm.$emit('update:modelValue', text)
  await flushPromises()
}
const off = () => button('Add channel').attributes('disabled') !== undefined
const sent = () => wrapper.emitted('add')
afterEach(() => wrapper.unmount())

describe('the boundaries', () => {
  it('are nested as in the model, its own not to be chosen, and none selected at first', async () => {
    await show()
    expect(count()).toBe('5 boundaries')
    expect(row('dc').attributes('style')).toBeUndefined()
    expect(row('pay').attributes('style')).toContain('47px')
    expect(badge('pay')).toBe('This boundary')
    expect(row('pay').attributes('disabled')).toBeDefined()
    expect(selected()).toBeUndefined()
    expect(off()).toBe(true)
    expect(wrapper.text()).toContain('Select a boundary')
  })

  it('are searched by name, in one flat list', async () => {
    await show()
    await search('payments')
    expect(ids()).toHaveLength(2)
    expect(row('db').attributes('style')).toBeUndefined()
    expect(count()).toBe('2 of 5 boundaries')
  })

  it('show what the selected one is', async () => {
    await show()
    await click('db')
    for (const text of ['Payments DB', 'Payments, Orders', 'Keeps them.']) expect(detail()).toContain(text)
    await click('lab')
    for (const text of ['(inherited)', 'Not set', 'No description']) expect(detail()).toContain(text)
  })

  it('open on those with a channel where asked to, the first one selected', async () => {
    await show('pay', [{ peerId: 'lab', direction: 'INBOUND' }], { showApproved: true })
    expect(wrapper.findAll('.seg button').map(item => item.text())).toEqual(['All · 5', 'Approved · 1'])
    expect(ids()).toEqual(['lab'])
    expect(selected()).toBe('lab')
    await press('All · 5')
    expect(ids()).toHaveLength(5)
  })

  it.each(['lab', 'db'])('open on the one asked for, %s', async openOn => {
    await show('pay', [{ peerId: 'lab', direction: 'INBOUND' }, { peerId: 'db', direction: 'OUTBOUND' }], { showApproved: true, openOn })
    expect(selected()).toBe(openOn)
  })

  it('say when none has a channel yet', async () => {
    await show()
    await press('Approved · 0')
    expect(wrapper.text()).toContain('No channel is approved yet.')
  })

  it('show the zone and the role the host has for them, saved or not', async () => {
    await show('pay', [], { zoneOf: () => ({ zone: 'VENDOR', source: 'declared' }), roleOf: () => 'MANAGEMENT' })
    await click('db')
    expect(detail()).toContain('Management')
    expect(detail()).not.toContain('Workload')
    expect(row('lab').find('.channel-zone').text()).toBe(row('db').find('.channel-zone').text())
  })
})

describe('the channel', () => {
  it('goes out by default, and says the directions by name', async () => {
    await show()
    await click('db')
    expect(boxes().map(box => box.text())).toEqual(['Payments svc → Payments DB', 'Payments DB → Payments svc'])
    expect(ticks()).toEqual([true, false])
    await press('Add channel')
    expect(sent()).toEqual([[[{ peerId: 'db', peerName: 'Payments DB', direction: 'OUTBOUND' }]]])
  })

  it('is approved at once, and the dialog stays open for the next one', async () => {
    await show()
    await click('db')
    await why('reads the orders')
    await press('Add channel')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(badge('db')).toBe('Approved')
    expect(lines()).toEqual(['Payments svc → Payments DBApproved: reads the orders'])
    // The other direction is not ticked by itself: a second Enter approves nothing.
    expect(ticks()).toEqual([false])
    expect(off()).toBe(true)
    await click('lab')
    await press('Add channel')
    expect(sent()).toHaveLength(2)
    await press('Done')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('is taken away one direction at a time, and can be put back', async () => {
    await show('pay', [{ peerId: 'db', direction: 'OUTBOUND', justification: 'reads' }, { peerId: 'db', direction: 'INBOUND' }], { showApproved: true })
    expect(lines()).toHaveLength(2)
    await wrapper.find('.channel-remove').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('remove')).toEqual([[{ peerId: 'db', direction: 'OUTBOUND' }]])
    expect(lines()).toEqual(['Payments DB → Payments svcApproved'])
    expect(ticks()).toEqual([false])
    expect(document.activeElement).toBe(wrapper.find('input').element)
    await wrapper.find('.channel-remove').trigger('click')
    await flushPromises()
    // Its row stays while it is selected.
    expect(ids()).toEqual(['db'])
    expect(badge('db')).toBe('')
    await tick(0, true)
    await press('Add channel')
    expect(badge('db')).toBe('Approved')
  })

  it('sends both directions in one event, with the same reason', async () => {
    await show()
    await click('db')
    await tick(1, true)
    expect(detail()).toContain('Why, for both directions (optional)')
    await why('  pulls packages ')
    await press('Add channel')
    expect(sent()).toEqual([[[
      { peerId: 'db', peerName: 'Payments DB', direction: 'OUTBOUND', justification: 'pulls packages' },
      { peerId: 'db', peerName: 'Payments DB', direction: 'INBOUND', justification: 'pulls packages' },
    ]]])
  })

  it('needs a direction', async () => {
    await show()
    await click('db')
    await tick(0, false)
    expect(off()).toBe(true)
    expect(wrapper.text()).toContain('Tick a direction')
  })

  it('leaves an approved direction as it is, and adds only the other', async () => {
    await show('pay', [{ peerId: 'db', direction: 'OUTBOUND' }])
    expect(badge('db')).toBe('Approved')
    await click('db')
    expect(lines()).toEqual(['Payments svc → Payments DBApproved'])
    expect(ticks()).toEqual([false])
    expect(off()).toBe(true)
    await tick(0, true)
    await press('Add channel')
    expect((sent()![0][0] as { direction: string }[]).map(spec => spec.direction)).toEqual(['INBOUND'])
  })

  it('has nothing to add when both are approved', async () => {
    await show('pay', [{ peerId: 'db', direction: 'OUTBOUND' }, { peerId: 'db', direction: 'INBOUND' }])
    await click('db')
    expect(off()).toBe(true)
    expect(wrapper.text()).toContain('Both directions are approved')
  })

  it('does not carry the reason over to another boundary', async () => {
    await show()
    await click('db')
    await why('for the database')
    await click('lab')
    await press('Add channel')
    expect(sent()).toEqual([[[{ peerId: 'lab', peerName: 'Lab', direction: 'OUTBOUND' }]]])
  })
})

describe('a boundary in or around this one', () => {
  it.each([
    ['pay', 'dc', 'Payments svc is inside this boundary, so the channel is probably not needed.'],
    ['dc', 'lab', 'This boundary is inside Datacenter and has the same trust zone'],
    ['dc', 'db', 'This boundary is inside Datacenter. If the traffic comes from somewhere else'],
  ])('from %s to %s is said, and can be added all the same', async (from, to, text) => {
    await show(from)
    await click(to)
    expect(wrapper.find('.channel-nesting').text()).toContain(text)
    expect(off()).toBe(false)
  })

  it('and nothing is said of one beside it', async () => {
    await show()
    await click('db')
    expect(wrapper.find('.channel-nesting').text()).toBe('')
  })
})
