// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { VBtnStub, VDialogStub } from '@/components/DataFlow/__tests__/linkValuesHarness'
import ConfirmClassOrModelChangeDialog from '../ConfirmClassOrModelChangeDialog.vue'
import classChangeSource from '../ConfirmClassOrModelChangeDialog.vue?raw'
import ConfirmEdgeRerouteDialog from '../ConfirmEdgeRerouteDialog.vue'
import rerouteSource from '../ConfirmEdgeRerouteDialog.vue?raw'

enableAutoUnmount(afterEach)

const global = { components: { VDialog: VDialogStub, VBtn: VBtnStub } }

// The dialogs open over the page: a padded root took 32px wherever one was mounted.
describe.each([
  {
    name: 'ConfirmClassOrModelChangeDialog',
    source: classChangeSource,
    mountIt: () => mount(ConfirmClassOrModelChangeDialog, { props: { show: false }, global }),
  },
  {
    name: 'ConfirmEdgeRerouteDialog',
    source: rerouteSource,
    mountIt: () =>
      mount(ConfirmEdgeRerouteDialog, {
        props: { show: false, oldSourceName: 'A', oldTargetName: 'B', newSourceName: 'C', newTargetName: 'B' },
        global,
      }),
  },
])('$name', ({ source, mountIt }) => {
  it('takes no room where it is mounted: a root with no padding or margin, displayed as its contents', () => {
    const root = mountIt().element as HTMLElement
    expect(root.classList).toContain('confirm-dialog-host')
    expect([...root.classList].filter(c => /^[pm][atrblxyse]?-/.test(c))).toEqual([])
    expect(source.replace(/\s+/g, ' ')).toContain('.confirm-dialog-host { display: contents; }')
  })
})
