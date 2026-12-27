// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { VBtnStub, VDialogStub } from '@/components/DataFlow/__tests__/linkValuesHarness'
import ConfirmDeleteDialog from '../ConfirmDeleteDialog.vue'
import confirmSource from '../ConfirmDeleteDialog.vue?raw'
import dataDialogSource from '@/components/Dialogs/DataFlow/DataDialog.vue?raw'
import exposureDialogSource from '@/components/Dialogs/DataFlow/ExposureDialog.vue?raw'
import controlDialogSource from '@/components/Dialogs/Control/ControlDialog.vue?raw'
import counterMeasureDialogSource from '@/components/Dialogs/Control/CounterMeasureDialog.vue?raw'
import settingsWindowSource from '@/components/DataFlow/SettingsWindow.vue?raw'
import attributesDialogSource from '@/components/DataFlow/AttributesDialog.vue?raw'
import modelDialogSource from '@/components/Dialogs/Model/ModelDialog.vue?raw'

/** The shared confirm: a question with one confirming answer, and a way to cancel it. */

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountConfirm = (props: Record<string, unknown> = {}) => {
  wrapper = mount(ConfirmDeleteDialog, {
    props: { show: true, message: 'Delete it?', ...props } as any,
    global: { components: { VDialog: VDialogStub, VBtn: VBtnStub } },
    attachTo: document.body,
  })
  return wrapper
}

const windowClose = (w: VueWrapper) => w.findAll('button').find(b => b.attributes('icon') === 'mdi-close')!

describe('the confirm dialog', () => {
  it('names its window’s close button as the cancel it is', async () => {
    const w = mountConfirm()
    expect(windowClose(w).attributes('aria-label')).toBe('Cancel')
    await windowClose(w).trigger('click')
    expect(w.emitted('delete:canceled')).toBeTruthy()
    expect(w.emitted('delete:confirmed')).toBeUndefined()
  })

  it('names it with the cancel label when its answers are labelled', () => {
    const w = mountConfirm({ confirmLabel: 'Discard', cancelLabel: 'Keep Editing' })
    expect(windowClose(w).attributes('aria-label')).toBe('Keep Editing')
    expect(w.findAll('button').map(b => b.text().trim()).filter(Boolean)).toEqual(['Keep Editing', 'Discard'])
  })

  // The dialog opens over the page: a padded root took 32px wherever it was mounted, and made pages scroll.
  it('takes no room where it is mounted: a root with no padding or margin, displayed as its contents', () => {
    const root = mountConfirm({ show: false }).element as HTMLElement
    expect(root.classList).toContain('confirm-dialog-host')
    expect([...root.classList].filter(c => /^[pm][atrblxyse]?-/.test(c))).toEqual([])
    expect(confirmSource.replace(/\s+/g, ' ')).toContain('.confirm-dialog-host { display: contents; }')
  })
})

describe('the question about unsaved changes, wherever it is asked', () => {
  // The templates themselves are read.
  it('is the shared prompt, which offers to save too, and never this confirm', () => {
    const sources = [
      dataDialogSource, exposureDialogSource, controlDialogSource, counterMeasureDialogSource, settingsWindowSource,
      modelDialogSource, attributesDialogSource,
    ]
    for (const source of sources) {
      const prompts = [...source.matchAll(/<UnsavedChangesPrompt\b[\s\S]*?\/>/g)].map(match => match[0])
      expect(prompts).toHaveLength(1)
      for (const answer of ['@discard=', '@keep-editing=', '@save-and-close=']) expect(prompts[0]).toContain(answer)
      expect(source).not.toContain('Discard unsaved changes?')
    }
  })
})
