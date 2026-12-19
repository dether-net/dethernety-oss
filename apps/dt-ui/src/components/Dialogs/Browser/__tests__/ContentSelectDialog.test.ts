// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import source from '../ContentSelectDialog.vue?raw'

// A selected row used to carry `bg-primary-lighten-4`, a class the theme never generates (it has no colour
// variations), so a selection showed no highlight at all.

const MODELS = [
  { id: 'm1', name: 'Shop', description: '' },
  { id: 'm2', name: 'Bank', description: '' },
]

vi.mock('@/stores/folderStore', () => ({
  useFolderStore: () => ({ folders: [], selectedFolder: null, fetchFolders: vi.fn(async () => []) }),
}))
vi.mock('@/stores/modelsStore', () => ({ useModelsStore: () => ({ fetchModels: vi.fn(async () => MODELS) }) }))
vi.mock('@/stores/controlsStore', () => ({ useControlsStore: () => ({ fetchControls: vi.fn(async () => []) }) }))
vi.mock('@/utils/dataFlowUtils', () => ({ getNewName: () => 'New Control' }))
vi.mock('@/components/Dialogs/Control/ControlDialog.vue', () => ({ default: { name: 'ControlDialog', render: () => null } }))

import ContentSelectDialog from '../ContentSelectDialog.vue'

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('ContentSelectDialog selection highlight', () => {
  // Vuetify is not loaded: its tags render as plain elements, so a row is a <v-list-item> element with its classes.
  it('marks the row picked, and only that row, with the styled selection class', async () => {
    wrapper = mount(ContentSelectDialog, { props: { show: true, contentType: 'Model', selectType: 'multiple' } })
    await flushPromises()
    const rows = () => wrapper!.findAll('v-list-item')
    expect(rows().map(r => r.text())).toEqual(['Shop', 'Bank'])
    expect(rows().some(r => r.classes('content-item--selected'))).toBe(false)

    await rows()[1].trigger('click')
    expect(rows()[1].classes()).toContain('content-item--selected')
    expect(rows()[0].classes()).not.toContain('content-item--selected')

    await rows()[1].trigger('click')
    expect(rows()[1].classes()).not.toContain('content-item--selected')
  })

  it('styles the selection class in its own CSS', () => {
    const style = source.slice(source.indexOf('<style scoped>'))
    expect(style).toMatch(/(^|\n)\.content-item--selected \{/)
  })
})
