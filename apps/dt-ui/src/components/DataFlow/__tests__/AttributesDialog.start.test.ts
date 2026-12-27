// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import { connectionClass } from './connectionBlock'
import { VDialogStub } from './linkValuesHarness'

/** Where the attributes dialog opens: at a category, or at a question by its key, on the real form. */

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({ modelId: 'm1' }) }))
vi.mock('@/components/Issues/AddIssueButton.vue', () => ({ default: { name: 'AddIssueButton', props: ['subject'], render: () => null } }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'
import AttributesForm from '../AttributesForm.vue'

const vuetify = createVuetify({ components })
let wrapper: VueWrapper | null = null
beforeEach(() => {
  vi.stubGlobal('visualViewport', { width: 1024, height: 768, offsetLeft: 0, offsetTop: 0, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

const open = async (start: object | null, attributesData: object, more: object = {}) => {
  const { template } = connectionClass()
  wrapper = mount(AttributesDialog, {
    props: {
      show: true,
      itemId: 'F1',
      itemName: 'Query',
      itemClass: connectionClass() as any,
      attributesData,
      attributesSchema: template.schema,
      attributesUiSchema: template.uischema as any,
      start,
      ...more,
    } as any,
    global: { plugins: [vuetify], components: { AttributesForm }, stubs: { VDialog: VDialogStub, UnsavedChangesPrompt: true } },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const shown = (w: VueWrapper) => w.find('.md-name').text()
const focusedLabel = () => document.activeElement?.closest('.v-input')?.querySelector('label')?.textContent
const ENCRYPTED = { encryption_in_transit: 'required', min_version: 'tls1_3' }

it('opens at the category asked for, else at the first', async () => {
  expect(shown(await open({ category: 1 }, {}))).toBe('Logging')
  wrapper?.unmount()
  expect(shown(await open(null, {}))).toBe('Connection encryption')
})

it('opens a question\'s category and gives the question focus, and changes no answer', async () => {
  const w = await open({ key: 'min_version' }, ENCRYPTED)
  expect(shown(w)).toBe('Connection encryption')
  expect(focusedLabel()).toBe('Minimum version')
  expect(w.text()).toContain('No changes to save')
})

it('opens the category of a yes-or-no question', async () => {
  const w = await open({ key: 'path_logged' }, ENCRYPTED)
  expect(shown(w)).toBe('Logging')
  expect(document.activeElement?.closest('.tri-state-boolean')).not.toBeNull()
})

it('gives focus to the first question when it is not asked now, or the class does not have it', async () => {
  await open({ key: 'min_version' }, { encryption_in_transit: 'none' })
  expect(focusedLabel()).toBe('Encryption in transit')
  wrapper?.unmount()
  await open({ key: 'from_another_version' }, {})
  expect(focusedLabel()).toBe('Encryption in transit')
})

it('waits for answers still loading', async () => {
  const w = await open({ key: 'min_version' }, ENCRYPTED, { attributesLoading: true })
  expect(focusedLabel()).toBeUndefined()
  await w.setProps({ attributesLoading: false } as any)
  await flushPromises()
  expect(focusedLabel()).toBe('Minimum version')
})
