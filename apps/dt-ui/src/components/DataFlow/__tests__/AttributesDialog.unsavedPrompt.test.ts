// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { VBtnStub, VDialogStub } from './linkValuesHarness'

/**
 * Closing the attributes dialog in its buffered mode: with unsaved changes it asks first (keep editing, discard, or
 * save and close); without them, or outside the buffered mode, it closes.
 */

vi.mock('vue-router', () => ({ useRouter: () => ({ currentRoute: { value: { path: '/', query: {} } } }) }))
vi.mock('@/stores/issueStore', () => ({ useIssueStore: () => ({}) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/utils/dataFlowUtils', () => ({ getPageDisplayName: () => '' }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'

const AttributesForm = defineComponent({
  name: 'AttributesForm',
  emits: ['form:panel-opened', 'form:info-clicked', 'form:panel-closed', 'attributes:changed'],
  setup: () => () => h('div'),
})

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountDialog = async (bufferedMode: boolean) => {
  wrapper = mount(AttributesDialog, {
    props: {
      show: true,
      bufferedMode,
      itemId: 'e1',
      itemName: 'Element',
      itemClass: { id: 'c1', name: 'Class', guide: [] } as never,
      attributesData: { a: 1 },
      attributesSchema: { type: 'object', properties: {} },
    },
    global: { components: { AttributesForm, VDialog: VDialogStub, VBtn: VBtnStub } },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const edit = async (w: VueWrapper) => {
  w.findComponent(AttributesForm).vm.$emit('attributes:changed', { a: 2 })
  await flushPromises()
}

/** The dialog's own close button: the first close icon, before any prompt's. */
const closeButton = (w: VueWrapper) => w.findAll('button').find(b => b.attributes('icon') === 'mdi-close')!
const button = (w: VueWrapper, text: string) => w.findAll('button').find(b => b.text().trim() === text)

describe('closing with unsaved attribute changes', () => {
  it('asks first, and keeps editing on Keep Editing', async () => {
    const w = await mountDialog(true)
    await edit(w)
    await closeButton(w).trigger('click')
    expect(w.text()).toContain('Unsaved attribute changes')
    expect(w.text()).toContain('You have unsaved attribute changes. Save them, discard them, or keep editing?')
    expect(w.emitted('close')).toBeUndefined()
    await button(w, 'Keep Editing')!.trigger('click')
    expect(w.text()).not.toContain('Unsaved attribute changes')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('closes on Discard', async () => {
    const w = await mountDialog(true)
    await edit(w)
    await closeButton(w).trigger('click')
    await button(w, 'Discard')!.trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('hands the changes to its owner on Save & Close', async () => {
    const w = await mountDialog(true)
    await edit(w)
    await closeButton(w).trigger('click')
    await button(w, 'Save & Close')!.trigger('click')
    expect(w.emitted('attributes:save-and-close')).toEqual([[{ a: 2 }]])
  })

  it('closes without asking when nothing changed', async () => {
    const w = await mountDialog(true)
    await closeButton(w).trigger('click')
    expect(w.text()).not.toContain('Unsaved attribute changes')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('closes without asking outside the buffered mode', async () => {
    const w = await mountDialog(false)
    await edit(w)
    await closeButton(w).trigger('click')
    expect(w.text()).not.toContain('Unsaved attribute changes')
    expect(w.emitted('close')).toHaveLength(1)
  })
})
