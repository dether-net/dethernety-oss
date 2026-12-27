// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import type { Folder } from '@dethernety/dt-core'
import { folderTreeRows } from '@/utils/folderTree'
import FolderFilter from '../FolderFilter.vue'

const FOLDERS = folderTreeRows([
  { id: 'pay', name: 'Payments' }, { id: 'eu', name: 'EU', parentFolder: { id: 'pay' } }, { id: 'none', name: 'Empty' },
] as Folder[])

const VAutocomplete = defineComponent({
  name: 'VAutocomplete',
  props: ['items', 'modelValue'],
  emits: ['update:modelValue', 'update:search'],
  setup: (props, { slots }) => () => h('ul', (props.items as unknown[]).map(item => slots.item?.({ item, props: {} }))),
})
const VListItem = defineComponent({
  name: 'VListItem',
  props: ['title'],
  setup: (props, { slots }) => () => h('li', [props.title, ' ', slots.append?.()]),
})

const show = (modelValue = '', items: { folderId?: string }[] = [{ folderId: 'eu' }, { folderId: 'pay' }, {}]) => {
  const wrapper = mount(FolderFilter, { props: { modelValue, folders: FOLDERS, items }, global: { components: { VAutocomplete, VListItem } } })
  const menu = wrapper.findComponent(VAutocomplete)
  const type = async (text: string) => {
    menu.vm.$emit('update:search', text)
    await flushPromises()
  }
  return { wrapper, menu, type, rows: () => wrapper.findAll('li').map(item => item.text()) }
}

describe('FolderFilter', () => {
  it('offers the folders that hold some, each counting those inside it', () => {
    expect(show().rows()).toEqual(['All folders 3', 'Home, not in a folder 1', 'Payments 2', 'EU 1'])
  })

  it('gives the whole path while it is typed into, but not for the choice standing in the field', async () => {
    const { type, rows } = show('eu')
    await type('Payments / EU')
    expect(rows()).toContain('EU 1')
    await type('eu')
    expect(rows()).toContain('Payments / EU 1')
  })

  it('keeps the chosen folder when a search leaves nothing in it', () => {
    expect(show('eu', [{}]).rows()).toEqual(['All folders 1', 'Home, not in a folder 1', 'EU 0'])
  })

  it('goes back to all when it is emptied', () => {
    const { wrapper, menu } = show('eu')
    menu.vm.$emit('update:modelValue', null)
    expect(wrapper.emitted('update:modelValue')).toEqual([['']])
  })
})
