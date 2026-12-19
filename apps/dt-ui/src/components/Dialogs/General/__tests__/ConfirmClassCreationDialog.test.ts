// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { VBtnStub, VDialogStub } from '@/components/DataFlow/__tests__/linkValuesHarness'
import ConfirmClassCreationDialog from '../ConfirmClassCreationDialog.vue'
import source from '../ConfirmClassCreationDialog.vue?raw'

enableAutoUnmount(afterEach)

describe('the class-creation confirm', () => {
  // The dialog opens over the page: a padded root took 32px wherever it was mounted, and made pages scroll.
  it('takes no room where it is mounted: a root with no padding or margin, displayed as its contents', () => {
    const w = mount(ConfirmClassCreationDialog, {
      props: { show: false },
      global: { components: { VDialog: VDialogStub, VBtn: VBtnStub } },
    })
    const root = w.element as HTMLElement
    expect(root.classList).toContain('confirm-dialog-host')
    expect([...root.classList].filter(c => /^[pm][atrblxyse]?-/.test(c))).toEqual([])
    expect(source.replace(/\s+/g, ' ')).toContain('.confirm-dialog-host { display: contents; }')
  })
})
