// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, onMounted } from 'vue'
import { VDataTableStub, VMenuStub, vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * A control's countermeasures: a line each in the tab with no buttons of its own, and the full view a name or the button
 * opens, where each is decided. Every change has the host read the list again.
 */

const { store, stub } = vi.hoisted(() => ({
  store: {
    disposeCountermeasure: vi.fn(),
    clearCountermeasureDisposition: vi.fn(),
    deleteCountermeasure: vi.fn(),
    supersedeCountermeasure: vi.fn(),
  },
  stub: (name: string, props: string[]) => ({ default: { name, props, render: () => null } }),
}))
vi.mock('@/stores/controlsStore', () => ({ useControlsStore: () => store }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ user: null }) }))
vi.mock('@/components/Dialogs/Control/CounterMeasureDialog.vue', () => stub('CounterMeasureDialog', ['action', 'controlId', 'countermeasureId']))
vi.mock('@/components/Dialogs/Exposure/DispositionDialog.vue', () => stub('DispositionDialog', ['findingId', 'findingType', 'lockKind']))
vi.mock('@/components/Dialogs/General/ConfirmDeleteDialog.vue', () => stub('ConfirmDeleteDialog', ['show', 'title', 'message']))
vi.mock('@/components/Dialogs/Mitre/MitreDialog.vue', () => stub('MitreDialog', ['kind', 'mitreId']))

import CountermeasuresTab from '../CountermeasuresTab.vue'

const VDialog = defineComponent({
  name: 'VDialog',
  inheritAttrs: false,
  props: { modelValue: { type: Boolean, default: false } },
  emits: ['update:modelValue', 'after-enter'],
  setup: (props, { slots, emit }) => {
    const Content = defineComponent({
      setup: () => {
        onMounted(async () => {
          await nextTick()
          emit('after-enter')
        })
        return () => h('div', { class: 'stub-dialog' }, slots.default?.())
      },
    })
    return () => (props.modelValue ? h(Content) : null)
  },
})
const VSnackbar = { props: ['modelValue'], template: '<div v-if="modelValue" class="stub-snackbar"><slot /><slot name="actions" /></div>' }
const VListItem = defineComponent({
  name: 'VListItem',
  emits: ['click'],
  setup: (_, { slots, attrs, emit }) => () => h('div', { ...attrs, onClick: () => emit('click') }, slots.default?.()),
})

const OWN = { id: 'own', name: 'Badge check', description: 'By hand', createdBy: 'USER', mitigations: [], defendedTechniques: [] }
const PENDING = {
  id: 'sys', name: 'tls_everywhere', description: 'Only over TLS', createdBy: 'SYSTEM', score: 6.8, type: 'misconfiguration',
  mitigations: [{ id: 'm', attack_id: 'M1041', name: 'Encrypt Sensitive Information', description: 'Encrypts.(Citation: Vendor)' }],
  defendedTechniques: [{ id: 'd', d3fendId: 'D3-MENCR', name: 'Message Encryption', description: 'Encrypts messages.' }],
  mitigationsAtlas: [{ id: 'a', atlas_id: 'AML.M0012', name: 'Encrypt' }],
}
const IN_PLACE = { ...PENDING, id: 'done', name: 'Allowlist', dispositionKind: 'AFFIRMED', dispositionedBy: 'ann', dispositionReason: 'Seen it' }

let wrapper: VueWrapper
const show = async (countermeasures: unknown[] = [OWN, PENDING, IN_PLACE]) => {
  wrapper = mount(CountermeasuresTab, {
    props: { controlId: 'c1', controlName: 'Gateway', countermeasures: countermeasures as any },
    global: { components: { ...vuetifyStubs, VDialog, VListItem, VMenu: VMenuStub, VSnackbar } },
    attachTo: document.body,
  })
  await flushPromises()
}
const cell = (id: string, key: string) => wrapper.find(`.stub-row[data-id="${id}"] .stub-cell[data-key="${key}"]`)
const nameLink = (id: string) => cell(id, 'name').find('button.name-link')
const view = () => wrapper.find('.stub-dialog')
const open = async (id: string) => {
  await nameLink(id).trigger('click')
  await flushPromises()
}
const button = (label: string) => view().findAll('button').find(b => b.text() === label)
const press = async (label: string) => {
  await button(label)!.trigger('click')
  await flushPromises()
}
const message = () => wrapper.find('.stub-snackbar').text()
const changed = () => wrapper.emitted('changed')?.length ?? 0

beforeEach(() => vi.clearAllMocks())
afterEach(() => wrapper.unmount())

describe('the tab', () => {
  it('has a line each: its name, its description, and the first of what it puts in place with the number of the rest', async () => {
    await show()
    expect((wrapper.findComponent(VDataTableStub).props('headers') as any[]).map(x => x.key)).toEqual(['name', 'description', 'mitigations'])
    expect(nameLink('sys').text()).toBe('Tls everywhere')
    expect(cell('sys', 'mitigations').find('.tech-line').text()).toBe('M1041+2')
    expect(cell('own', 'mitigations').text()).toContain('No technique')
  })

  it('opens each kind of entry in the MITRE dialog, with focus back after', async () => {
    await show()
    await cell('sys', 'mitigations').find('.tech-link').trigger('click')
    const mitigation = wrapper.findComponent({ name: 'MitreDialog' })
    expect(mitigation.props()).toEqual({ kind: 'mitigation', mitreId: 'M1041' })
    mitigation.vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(cell('sys', 'mitigations').find('.tech-link').element)
    await cell('sys', 'mitigations').find('.tech-more').trigger('click')
    const items = cell('sys', 'mitigations').findAll('.tech-menu-item')
    await items[2].trigger('click')
    expect(wrapper.findComponent({ name: 'MitreDialog' }).props()).toEqual({ kind: 'atlas-mitigation', mitreId: 'AML.M0012' })
    await items[1].trigger('click')
    expect(wrapper.findComponent({ name: 'MitreDialog' }).props()).toEqual({ kind: 'defend', mitreId: 'D3-MENCR' })
  })
})

it('says when the list could not be read, in place of saying there is none, and tries again', async () => {
  await show([])
  const error = () => wrapper.find('.countermeasures-error')
  expect(error().exists()).toBe(false)
  await wrapper.setProps({ failed: true })
  expect(error().text()).toContain('Could not read the countermeasures of this control')
  expect(wrapper.text()).not.toContain('No countermeasures yet')
  await error().find('button').trigger('click')
  expect(changed()).toBe(1)
})

describe('the techniques a countermeasure acts on', () => {
  const technique = { id: 't', mitreId: 'T1195', name: 'Supply Chain Compromise', description: 'Tampers.' }
  const ACTING = {
    ...PENDING,
    id: 'acting',
    actsOn: [
      { action: 'detects', framework: 'ATTACK', technique, justification: null },
      { action: 'protectsAgainst', framework: 'ATTACK', technique, justification: 'Blocks unknown servers.' },
      { action: 'protectsAgainst', framework: 'ATLAS', technique: { id: 'at', mitreId: 'AML.T0010', name: 'AI Supply Chain' }, justification: null },
    ],
  }

  it('come first in the table, each once', async () => {
    await show([ACTING])
    expect(cell('acting', 'mitigations').find('.tech-line').text()).toBe('T1195+4')
  })

  it('are grouped by what it does to them, with the reason or else their description, before what it puts in place', async () => {
    await show([ACTING])
    await open('acting')
    expect(view().findAll('.findings-group').map(g => [g.find('h3').text(), g.findAll('.findings-mitre').map(x => x.text())])).toEqual([
      ['Protects against', ['T1195 Supply Chain CompromiseBlocks unknown servers.', 'AML.T0010 AI Supply Chain']],
      ['Detects', ['T1195 Supply Chain CompromiseTampers.']],
      ['Puts in place', ['M1041 Encrypt Sensitive InformationEncrypts.', 'D3-MENCR Message EncryptionEncrypts messages.', 'AML.M0012 Encrypt']],
    ])
    await view().findAll('.mitre-link')[1].trigger('click')
    expect(wrapper.findComponent({ name: 'MitreDialog' }).props()).toEqual({ kind: 'atlas-technique', mitreId: 'AML.T0010' })
  })
})

describe('the full view', () => {
  it('opens on the one whose name was followed, and gives focus back to the name', async () => {
    await show()
    await open('sys')
    expect(view().text()).toContain('Countermeasures of Gateway')
    const row = view().find('.md-row[aria-current="true"]')
    expect(row.attributes('data-finding-id')).toBe('sys')
    expect(document.activeElement).toBe(row.element)
    expect(view().find('.findings-facts').text()).toBe('Score 6.8 · Misconfiguration')
    expect(view().findAll('.findings-mitre').map(x => x.text())).toEqual([
      'M1041 Encrypt Sensitive InformationEncrypts.',
      'D3-MENCR Message EncryptionEncrypts messages.',
      'AML.M0012 Encrypt',
    ])
    await view().find('[icon="mdi-close"]').trigger('click')
    await flushPromises()
    expect(view().exists()).toBe(false)
    expect(document.activeElement).toBe(nameLink('sys').element)
  })

  it.each([
    ['one of your own', OWN, ['Delete', 'Edit']],
    ['a pending one', PENDING, ['Customize', 'Dispose', 'Affirm']],
    ['one in place', IN_PLACE, ['Customize', 'Add note']],
    ['one whose facts changed since', { ...IN_PLACE, dispositionStale: true }, ['Customize', 'Review']],
    ['one disposed of', { ...PENDING, dispositionKind: 'NOT_APPLICABLE', dispositionedBy: 'ann' }, ['Edit disposition']],
  ])('has the actions of %s', async (_, item, expected) => {
    await show([item])
    await open(item.id)
    expect(view().findAll('.findings-foot button').map(b => b.text())).toEqual(expected)
  })

  it('has New countermeasure when there is none', async () => {
    await show([])
    await wrapper.find('[aria-label="Open expanded view"]').trigger('click')
    await flushPromises()
    expect(view().text()).toContain('No countermeasures yet.')
    await press('New countermeasure')
    expect(wrapper.findComponent({ name: 'CounterMeasureDialog' }).props()).toMatchObject({ action: 'create', controlId: 'c1', countermeasureId: null })
  })
})

describe('affirming', () => {
  it('is saved at once, and can be taken back', async () => {
    store.disposeCountermeasure.mockResolvedValue({ success: true })
    store.clearCountermeasureDisposition.mockResolvedValue({ success: true })
    await show()
    await open('sys')
    await press('Affirm')
    expect(store.disposeCountermeasure).toHaveBeenCalledWith(expect.objectContaining({ countermeasureId: 'sys', kind: 'AFFIRMED' }))
    expect(message()).toContain('Affirmed "Tls everywhere" as in place.')
    expect(changed()).toBe(1)
    await wrapper.find('.stub-snackbar button').trigger('click')
    await flushPromises()
    expect(store.clearCountermeasureDisposition).toHaveBeenCalledWith({ countermeasureId: 'sys' })
    expect(changed()).toBe(2)
  })

  it('says a refusal, and has nothing read again', async () => {
    store.disposeCountermeasure.mockResolvedValue({ success: false, errorCode: 'DATABASE_ERROR' })
    await show()
    await open('sys')
    await press('Affirm')
    expect(message()).toBe('Couldn\'t affirm "Tls everywhere" (a server error).')
    expect(changed()).toBe(0)
  })
})

describe('the other decisions', () => {
  it('disposes in the disposition dialog, and confirms again with the kind held', async () => {
    await show([PENDING, { ...IN_PLACE, dispositionStale: true }])
    await open('sys')
    await press('Dispose')
    const dialog = () => wrapper.findComponent({ name: 'DispositionDialog' })
    expect(dialog().props()).toMatchObject({ findingId: 'sys', findingType: 'COUNTERMEASURE', lockKind: false })
    dialog().vm.$emit('saved', { success: true })
    await flushPromises()
    expect(dialog().exists()).toBe(false)
    expect(changed()).toBe(1)
    await view().find('[data-finding-id="done"]').trigger('click')
    await press('Review')
    expect(dialog().props()).toMatchObject({ findingId: 'done', lockKind: true })
  })

  it('makes a copy to edit, and offers to retry when the original could not be marked', async () => {
    store.supersedeCountermeasure.mockResolvedValue({ userCopy: { name: 'Copy' }, systemDispositionResult: { success: false, errorCode: 'DATABASE_ERROR' } })
    store.disposeCountermeasure.mockResolvedValue({ success: true })
    await show()
    await open('sys')
    await press('Customize')
    expect(store.supersedeCountermeasure).toHaveBeenCalledWith({ countermeasureId: 'sys', controlId: 'c1', countermeasure: PENDING })
    expect(message()).toContain('marking the original as superseded failed (a server error)')
    await wrapper.find('.stub-snackbar button').trigger('click')
    await flushPromises()
    expect(store.disposeCountermeasure).toHaveBeenCalledWith(expect.objectContaining({ countermeasureId: 'sys', kind: 'SUPERSEDED' }))
    expect(message()).toBe('Marked the original "Tls everywhere" as superseded.')
    expect(changed()).toBe(2)
  })
})

describe('one of your own', () => {
  const editor = () => wrapper.findComponent({ name: 'CounterMeasureDialog' })

  it('keeps its dialog open when a save fails, so what was typed survives, and closes it when one succeeds', async () => {
    await show()
    await open('own')
    await press('Edit')
    expect(editor().props()).toMatchObject({ action: 'update', countermeasureId: 'own' })
    editor().vm.$emit('countermeasure:failed')
    await flushPromises()
    expect(editor().exists()).toBe(true)
    editor().vm.$emit('countermeasure:updated')
    await flushPromises()
    expect(editor().exists()).toBe(false)
    expect(message()).toBe('Countermeasure updated')
    expect(changed()).toBe(1)
  })

  it('shows once created, though only the pending were listed', async () => {
    await show([PENDING])
    await open('sys')
    await press('Pending · 1')
    await press('New countermeasure')
    editor().vm.$emit('countermeasure:created')
    await wrapper.setProps({ countermeasures: [PENDING, OWN] as any })
    expect(view().find('[data-finding-id="own"]').exists()).toBe(true)
  })

  it.each([
    ['deletes it by name, once asked', true, 'Countermeasure deleted', 1],
    ['says so when it could not be deleted', false, 'Failed to delete the countermeasure', 0],
  ])('%s', async (_, result, said, times) => {
    store.deleteCountermeasure.mockResolvedValue(result)
    await show()
    await open('own')
    await press('Delete')
    const question = wrapper.findComponent({ name: 'ConfirmDeleteDialog' })
    expect(question.props('message')).toBe('Delete Badge check? This cannot be undone.')
    expect(store.deleteCountermeasure).not.toHaveBeenCalled()
    question.vm.$emit('delete:confirmed')
    await flushPromises()
    expect(store.deleteCountermeasure).toHaveBeenCalledWith({ countermeasureId: 'own', countermeasureName: 'Badge check' })
    expect(message()).toBe(said)
    expect(changed()).toBe(times)
  })
})
