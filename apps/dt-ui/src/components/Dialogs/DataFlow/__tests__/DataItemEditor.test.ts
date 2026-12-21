// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { m, example, link, node, dialogStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The Data dialog of one item with its Delete: opened by its owner, it confirms a delete, deletes the item from the
 * model, and says when the dialog has gone and when the item was deleted, so the owner can put focus where it belongs.
 * Over the real stores, with the Data dialog reduced to its Delete and its ways out.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/components/Dialogs/DataFlow/DataDialog.vue', async () => {
  const { defineComponent, h, ref } = await import('vue')
  return {
    default: defineComponent({
      name: 'DataDialog',
      props: ['id', 'action', 'show', 'initialTab'],
      emits: ['delete-data', 'cancel-data', 'data-added', 'redirect:issue', 'update:snackBar'],
      setup (_props, { expose }) {
        const deleteButton = ref<HTMLButtonElement | null>(null)
        expose({ focusDelete: () => deleteButton.value?.focus() })
        return () => h('div', { class: 'data-dialog-stub' }, [
          h('button', { ref: deleteButton, class: 'data-dialog-delete', type: 'button' }, 'Delete'),
        ])
      },
    }),
  }
})

import DataItemEditor from '../DataItemEditor.vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let wrapper: VueWrapper<any> | null = null

beforeEach(async () => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
  m.getLinkValues.mockResolvedValue([link('P1', 'd1', {})])
  m.deleteDataItem.mockResolvedValue(true)
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card', description: '' }, { id: 'd9', name: 'Tokens', description: '' }] as any,
    nodes: [node('P1', 'PROCESS', 'Payments', ['d1'])] as any,
  })
  await useLinkValuesStore().ensure('M1')
  await flushPromises()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

/** Every event the editor emits, in order, with what the store held of the item when it was emitted. */
let heard: [string, unknown, boolean][] = []
const mountEditor = async (args: { action: 'edit' | 'create', itemId: string | null, tab?: 'exposures' } = { action: 'edit', itemId: 'd1' }) => {
  heard = []
  const note = (name: string) => (payload: unknown) =>
    heard.push([name, payload, flow.dataItems.some((item: { id: string }) => item.id === payload)])
  wrapper = mount(DataItemEditor, {
    attrs: {
      onClosed: note('closed'),
      onDeleting: note('deleting'),
      onDeleted: note('deleted'),
      'onUpdate:snackBar': note('snackBar'),
      'onRedirect:issue': note('redirect'),
    },
    global: { components: dialogStubs },
    attachTo: document.body,
  })
  ;(wrapper.vm as any).open(args)
  await flushPromises()
  return wrapper
}
const dataDialog = (w: VueWrapper) => w.findComponent({ name: 'DataDialog' })
const askDelete = async (w: VueWrapper, itemId = 'd1') => {
  dataDialog(w).vm.$emit('delete-data', itemId)
  await flushPromises()
}

describe('the Data dialog and its Delete, for one item', () => {
  it('opens the Data dialog on the item it is asked for, to edit it or to create one', async () => {
    const w = await mountEditor()
    expect(dataDialog(w).props()).toMatchObject({ id: 'd1', action: 'edit' })
    w.unmount()
    const create = await mountEditor({ action: 'create', itemId: null })
    expect(dataDialog(create).props()).toMatchObject({ id: null, action: 'create' })
  })

  it('opens it on the tab it is asked for, else on its own default', async () => {
    const w = await mountEditor({ action: 'edit', itemId: 'd1', tab: 'exposures' })
    expect(dataDialog(w).props('initialTab')).toBe('exposures')
    w.unmount()
    const plain = await mountEditor()
    expect(dataDialog(plain).props('initialTab')).toBeUndefined()
  })

  it('says how the dialog went when it closes: added (an edit, or a create) or cancelled', async () => {
    const w = await mountEditor()
    dataDialog(w).vm.$emit('data-added')
    await flushPromises()
    expect(dataDialog(w).exists()).toBe(false)
    expect(heard.map(([name, payload]) => [name, payload])).toEqual([['closed', 'added']])
    w.unmount()
    const cancelled = await mountEditor({ action: 'create', itemId: null })
    dataDialog(cancelled).vm.$emit('cancel-data')
    await flushPromises()
    expect(heard.map(([name, payload]) => [name, payload])).toEqual([['closed', 'cancelled']])
  })

  it('confirms a delete first, then deletes the item from the model, closes, and says so', async () => {
    const w = await mountEditor()
    await askDelete(w)
    expect(m.deleteDataItem).not.toHaveBeenCalled()
    expect(w.find('.unlink-question').text()).toContain('Card')
    await w.find('.unlink-confirm').trigger('click')
    await flushPromises()
    expect(m.deleteDataItem).toHaveBeenCalledWith({ dataItemId: 'd1' })
    expect(dataDialog(w).exists()).toBe(false)
    // `deleting` comes while the store still holds the item, so its owner can see where it stood; `deleted` after.
    expect(heard).toEqual([['deleting', 'd1', true], ['deleted', 'd1', false]])
  })

  it('keeps the Data dialog when the confirm is cancelled, with focus back on its Delete', async () => {
    const w = await mountEditor()
    await askDelete(w)
    await w.find('.unlink-cancel').trigger('click')
    await flushPromises()
    expect(w.find('.unlink-question').exists()).toBe(false)
    expect(dataDialog(w).props('id')).toBe('d1')
    expect(document.activeElement).toBe(w.find('.data-dialog-delete').element)
    expect(heard).toEqual([])
  })

  it('closes only the confirm on Esc: the Data dialog stays', async () => {
    const w = await mountEditor()
    await askDelete(w)
    await w.find('.unlink-question').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(w.find('.unlink-question').exists()).toBe(false)
    expect(dataDialog(w).props('id')).toBe('d1')
    expect(m.deleteDataItem).not.toHaveBeenCalled()
    expect(heard).toEqual([])
  })

  it('keeps the Data dialog when the delete fails, says so, and puts focus back on its Delete', async () => {
    m.deleteDataItem.mockResolvedValue(false)
    const w = await mountEditor()
    await askDelete(w)
    await w.find('.unlink-confirm').trigger('click')
    await flushPromises()
    expect(dataDialog(w).props('id')).toBe('d1')
    expect(heard.map(([name, payload]) => [name, payload])).toEqual([
      ['deleting', 'd1'],
      ['snackBar', { show: true, message: 'Failed to delete data item', color: 'error' }],
    ])
    expect(document.activeElement).toBe(w.find('.data-dialog-delete').element)
  })

  it('deletes once when the confirm is pressed again while the delete is under way', async () => {
    let answer: (ok: boolean) => void = () => undefined
    m.deleteDataItem.mockImplementation(() => new Promise<boolean>(resolve => { answer = resolve }))
    const w = await mountEditor()
    await askDelete(w)
    const confirm = w.find('.unlink-confirm')
    await confirm.trigger('click')
    await confirm.trigger('click')
    answer(true)
    await flushPromises()
    expect(m.deleteDataItem).toHaveBeenCalledTimes(1)
    expect(heard.filter(([name]) => name === 'deleted')).toHaveLength(1)
  })

  it('deletes an item the dialog has just created, by the id the dialog gives', async () => {
    const w = await mountEditor({ action: 'create', itemId: null })
    await askDelete(w, 'd9')
    expect(w.find('.unlink-question').text()).toContain('Tokens')
    await w.find('.unlink-confirm').trigger('click')
    await flushPromises()
    expect(m.deleteDataItem).toHaveBeenCalledWith({ dataItemId: 'd9' })
    expect(heard.at(-1)?.slice(0, 2)).toEqual(['deleted', 'd9'])
  })

  it('passes on the Data dialog\'s issue redirect and messages', async () => {
    const w = await mountEditor()
    dataDialog(w).vm.$emit('redirect:issue')
    dataDialog(w).vm.$emit('update:snackBar', { show: true, message: 'Saved', color: 'success' })
    await flushPromises()
    expect(heard.map(([name, payload]) => [name, payload])).toEqual([
      ['redirect', undefined],
      ['snackBar', { show: true, message: 'Saved', color: 'success' }],
    ])
  })
})
