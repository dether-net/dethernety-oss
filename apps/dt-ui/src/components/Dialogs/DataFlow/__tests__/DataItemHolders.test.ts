// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { node } from '@/components/DataFlow/__tests__/linkValuesHarness'

/** A data item's holders in its own dialog: one read-only line, by holder type, over the real stores. */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import DataItemHolders from '../DataItemHolders.vue'
import { useFlowStore } from '@/stores/flowStore'

beforeEach(() => {
  setActivePinia(createPinia())
  useFlowStore().$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Shop', ['d1']) as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }] as any,
    nodes: [
      node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']),
      node('P1', 'PROCESS', 'Payments', ['d1']),
      node('S2', 'STORE', 'Vault', ['d1']),
      node('S1', 'STORE', 'Ledger', ['d1']),
      node('B1', 'BOUNDARY', 'DMZ', ['d1']),
    ] as any,
  })
})

describe('an item’s holders', () => {
  it('reads as Stored in, Within boundary, Handled by, each by name, processes and external entities named so', () => {
    const w = mount(DataItemHolders, { props: { itemId: 'd1' } })
    expect(w.text().replace(/\s+/g, ' ')).toBe(
      'Stored in: Ledger, Vault · Within boundary: DMZ, Shop · Handled by: Payments (process), Bank (external entity)')
    expect(w.findAll('button')).toHaveLength(0)
  })

  it('makes each name a button that asks for the holding, when its opener can show it', async () => {
    const w = mount(DataItemHolders, { props: { itemId: 'd1', holdingLinks: true } })
    const vault = w.find('button.data-holder-link[data-holder="S2"]')
    expect(vault.attributes('aria-label')).toBe('Vault: open in Data holdings, closing this dialog')
    expect(w.find('button[data-holder="P1"]').attributes('aria-label')).toBe('Payments (process): open in Data holdings, closing this dialog')
    await vault.trigger('click')
    expect(w.emitted('open')).toEqual([['S2']])
  })

  it('can be reached by keyboard when its names are plain, as its owner may scroll it; with links, they are the stops', () => {
    const plain = mount(DataItemHolders, { props: { itemId: 'd1' } })
    const group = plain.find('[role="group"]')
    expect(group.attributes('tabindex')).toBe('0')
    expect(group.attributes('aria-label')).toBe('Holders of this item')
    const linked = mount(DataItemHolders, { props: { itemId: 'd1', holdingLinks: true } })
    expect(linked.find('[role="group"]').attributes('tabindex')).toBeUndefined()
  })

  it('shows nothing for an item no holder holds', () => {
    const w = mount(DataItemHolders, { props: { itemId: 'd2' } })
    expect(w.find('.data-holders').exists()).toBe(false)
  })
})
