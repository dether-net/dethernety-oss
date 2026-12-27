// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { VBtnStub, VDialogStub } from '@/components/DataFlow/__tests__/linkValuesHarness'
import UnsavedChangesPrompt from '../UnsavedChangesPrompt.vue'

/** The question asked before a dialog with unsaved changes closes. It only answers; its owner acts. */

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountPrompt = (props: Record<string, unknown> = {}) => {
  wrapper = mount(UnsavedChangesPrompt, {
    props: { show: true, changes: 'link value changes', ...props } as any,
    global: { components: { VDialog: VDialogStub, VBtn: VBtnStub } },
    attachTo: document.body,
  })
  return wrapper
}

const button = (w: VueWrapper, text: string) => w.findAll('button').find(b => b.text().trim() === text)!

describe('the unsaved changes prompt', () => {
  it('names what is unsaved in its title and its question, and the title names the dialog', () => {
    const w = mountPrompt()
    expect(w.text()).toContain('Unsaved link value changes')
    expect(w.text()).toContain('You have unsaved link value changes. Save them, discard them, or keep editing?')
    const labelledBy = w.find('[role="dialog"]').attributes('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    expect(document.getElementById(labelledBy!)?.textContent).toBe('Unsaved link value changes')
  })

  it('names the changes in the words given, in its title and its question alike', () => {
    const w = mountPrompt({ changes: 'changes to holding details' })
    const labelledBy = w.find('[role="dialog"]').attributes('aria-labelledby')
    expect(document.getElementById(labelledBy!)?.textContent).toBe('Unsaved changes to holding details')
    expect(w.text()).toContain('You have unsaved changes to holding details. Save them, discard them, or keep editing?')
  })

  it('answers each choice with its own event', async () => {
    const w = mountPrompt()
    await button(w, 'Keep Editing').trigger('click')
    await button(w, 'Discard').trigger('click')
    await button(w, 'Save & Close').trigger('click')
    expect(w.emitted('keep-editing')).toHaveLength(1)
    expect(w.emitted('discard')).toHaveLength(1)
    expect(w.emitted('save-and-close')).toHaveLength(1)
  })

  it('keeps editing on Esc and on its close button, which says so', async () => {
    const w = mountPrompt()
    await w.find('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    const close = w.find('.dialog-banner-close')
    expect(close.attributes('aria-label')).toBe('Keep editing')
    await close.trigger('click')
    expect(w.emitted('keep-editing')).toHaveLength(2)
    expect(w.emitted('discard')).toBeUndefined()
  })

  it('takes no answer while a save runs', async () => {
    const w = mountPrompt({ saving: true })
    for (const b of w.findAll('button')) expect(b.attributes('disabled')).toBeDefined()
    await w.find('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('keep-editing')).toBeUndefined()
  })

  it('shows nothing while closed', () => {
    const w = mountPrompt({ show: false })
    expect(w.text()).toBe('')
  })
})
