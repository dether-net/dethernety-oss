// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

/** The item editor passes on a holder's name followed in the item's dialog: the dialog goes, and the owner is told. */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/components/Dialogs/DataFlow/DataDialog.vue', () => ({
  default: defineComponent({
    name: 'DataDialog',
    props: { show: Boolean, action: String, id: String, holdingLinks: Boolean },
    emits: ['open-holding'],
    setup: () => () => h('div', { class: 'data-dialog-stub' }),
  }),
}))

import DataItemEditor from '../DataItemEditor.vue'

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('the item editor and a holder’s name', () => {
  it('tells the dialog whether names open Data holdings, and passes a followed one on in place of closed', async () => {
    const w = mount(DataItemEditor, { props: { holdingLinks: true } })
    ;(w.vm as unknown as { open: (args: { action: 'edit', itemId: string }) => void }).open({ action: 'edit', itemId: 'd1' })
    await flushPromises()
    const dialog = w.findComponent({ name: 'DataDialog' })
    expect(dialog.props('holdingLinks')).toBe(true)
    dialog.vm.$emit('open-holding', { itemId: 'd1', holderId: 'S1' })
    await flushPromises()
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1' }]])
    expect(w.emitted('closed')).toBeUndefined()
    expect(w.findComponent({ name: 'DataDialog' }).exists()).toBe(false)
  })

  it('offers no links by default', async () => {
    const w = mount(DataItemEditor)
    ;(w.vm as unknown as { open: (args: { action: 'edit', itemId: string }) => void }).open({ action: 'edit', itemId: 'd1' })
    await flushPromises()
    expect(w.findComponent({ name: 'DataDialog' }).props('holdingLinks')).toBe(false)
  })
})
