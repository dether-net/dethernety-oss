// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { VBtnStub, VDialogStub } from './linkValuesHarness'

/**
 * Saving and closing the attributes dialog. It edits a copy: Save hands the changes to its owner and keeps the dialog
 * open; closing with unsaved changes asks first (keep editing, discard, or save and close).
 */

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/components/Issues/AddIssueButton.vue', () => ({ default: { render: () => null } }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'

const AttributesForm = defineComponent({
  name: 'AttributesForm',
  props: ['attributesData'],
  emits: ['attributes:changed'],
  setup: () => () => h('div'),
})

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountDialog = async (props: Record<string, unknown> = {}) => {
  wrapper = mount(AttributesDialog, {
    props: {
      show: true,
      itemId: 'e1',
      itemName: 'Element',
      itemClass: { id: 'c1', name: 'Class', guide: [] } as never,
      attributesData: { a: 1 },
      attributesSchema: { type: 'object', properties: { a: { type: 'number' } } },
      attributesUiSchema: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/a' }] } as never,
      ...props,
    },
    global: { components: { AttributesForm }, stubs: { VDialog: VDialogStub, VBtn: VBtnStub } },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const form = (w: VueWrapper) => w.findComponent(AttributesForm)
const edit = async (w: VueWrapper) => {
  form(w).vm.$emit('attributes:changed', { a: 2 })
  await flushPromises()
}

/** The dialog's own close button: the first close icon, before any prompt's. */
const closeButton = (w: VueWrapper) => w.findAll('button').find(b => b.attributes('icon') === 'mdi-close')!
const button = (w: VueWrapper, text: string) => w.findAll('button').find(b => b.text().trim() === text)

describe('closing with unsaved attribute changes', () => {
  it('asks first, and keeps editing on Keep Editing', async () => {
    const w = await mountDialog()
    await edit(w)
    await closeButton(w).trigger('click')
    expect(w.text()).toContain('Unsaved attribute changes')
    expect(w.text()).toContain('You have unsaved attribute changes. Save them, discard them, or keep editing?')
    expect(w.emitted('close')).toBeUndefined()
    await button(w, 'Keep Editing')!.trigger('click')
    expect(w.text()).not.toContain('Unsaved attribute changes')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('closes on Discard, handing nothing over', async () => {
    const w = await mountDialog()
    await edit(w)
    await closeButton(w).trigger('click')
    await button(w, 'Discard')!.trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.emitted('attributes:save')).toBeUndefined()
    expect(w.emitted('attributes:save-and-close')).toBeUndefined()
  })

  it('hands the changes to its owner on Save & Close', async () => {
    const w = await mountDialog()
    await edit(w)
    await closeButton(w).trigger('click')
    await button(w, 'Save & Close')!.trigger('click')
    expect(w.emitted('attributes:save-and-close')).toEqual([[{ a: 2 }]])
  })

  it('closes without asking when nothing changed', async () => {
    const w = await mountDialog()
    await closeButton(w).trigger('click')
    expect(w.text()).not.toContain('Unsaved attribute changes')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('closes without asking over edits its owner already holds: they stay unsaved there', async () => {
    const w = await mountDialog({ unsaved: true })
    await closeButton(w).trigger('click')
    expect(w.text()).not.toContain('Unsaved attribute changes')
    expect(w.emitted('close')).toHaveLength(1)
  })
})

describe('saving', () => {
  it('is off until something changes; then it hands the changes over and stays open', async () => {
    const w = await mountDialog()
    expect(button(w, 'Save')!.attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('No changes to save')
    await edit(w)
    expect(button(w, 'Save')!.attributes('disabled')).toBeUndefined()
    await button(w, 'Save')!.trigger('click')
    expect(w.emitted('attributes:save')).toEqual([[{ a: 2 }]])
    expect(w.emitted('close')).toBeUndefined()
  })

  it('is on for edits its owner has not saved yet', async () => {
    const w = await mountDialog({ unsaved: true })
    expect(button(w, 'Save')!.attributes('disabled')).toBeUndefined()
    await button(w, 'Save')!.trigger('click')
    expect(w.emitted('attributes:save')).toEqual([[{ a: 1 }]])
  })

  it('never changes the owner\'s answers before Save: it edits a copy', async () => {
    const owned = { a: 1 }
    const w = await mountDialog({ attributesData: owned })
    expect(form(w).props('attributesData')).not.toBe(owned)
    await edit(w)
    expect(owned).toEqual({ a: 1 })
  })

  it('puts the answers back on Revert', async () => {
    const w = await mountDialog()
    await edit(w)
    await button(w, 'Revert')!.trigger('click')
    expect(form(w).props('attributesData')).toEqual({ a: 1 })
    expect(button(w, 'Save')!.attributes('disabled')).toBeDefined()
  })
})
