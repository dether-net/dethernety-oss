// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/** The expanded view: deleting an exposure of your own asks first and says a failure; an affirm can be taken back. */

const { disposeExposure, clearDisposition, deleteExposure, supersedeExposure, stub } = vi.hoisted(() => ({
  disposeExposure: vi.fn(),
  clearDisposition: vi.fn(),
  deleteExposure: vi.fn(),
  supersedeExposure: vi.fn(),
  stub: (name: string) => ({ default: { name, props: ['show', 'message', 'title'], render: () => null } }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn(), currentRoute: { value: { path: '/dataflow', query: {} } } }) }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({ disposeExposure, clearDisposition, deleteExposure, supersedeExposure }) }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ user: null }) }))
vi.mock('@/components/Dialogs/DataFlow/ExposureDialog.vue', () => stub('ExposureDialog'))
vi.mock('@/components/Dialogs/Exposure/DispositionDialog.vue', () => stub('DispositionDialog'))
vi.mock('@/components/Dialogs/Mitre/MitreDialog.vue', () => stub('MitreDialog'))
vi.mock('@/components/Dialogs/General/ConfirmDeleteDialog.vue', () => stub('ConfirmDeleteDialog'))
vi.mock('@/components/Issues/AddIssueButton.vue', () => stub('AddIssueButton'))
vi.mock('@/components/Risks/AddRiskButton.vue', () => stub('AddRiskButton'))

import ExposuresPanel from '@/components/DataFlow/ExposuresPanel.vue'

const VSnackbar = { props: ['modelValue'], template: '<div v-if="modelValue"><slot /><slot name="actions" /></div>' }
let wrapper: VueWrapper
const question = () => wrapper.findComponent({ name: 'ConfirmDeleteDialog' })
const askDelete = () => wrapper.findAll('button').find(b => b.text() === 'Delete')!.trigger('click')

const show = async (exposure: Record<string, unknown>) => {
  wrapper = mount(ExposuresPanel, {
    props: {
      variant: 'expanded',
      selectedItem: { id: 'P1', data: { label: 'Payments' } } as any,
      exposures: [{ description: '', ...exposure }] as any,
    },
    global: { components: { ...vuetifyStubs, VSnackbar } },
  })
  await flushPromises()
}
beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  deleteExposure.mockReset()
  await show({ id: 'e1', name: 'Open port', createdBy: 'USER' })
})
afterEach(() => {
  wrapper.unmount()
  vi.restoreAllMocks()
})

describe('deleting an exposure', () => {
  it('asks by name, then deletes and has the list read again', async () => {
    deleteExposure.mockResolvedValue(true)
    await askDelete()
    expect(question().props()).toMatchObject({ title: 'Delete exposure', message: 'Delete Open port? This cannot be undone.' })
    question().vm.$emit('delete:confirmed')
    await flushPromises()
    expect(question().exists()).toBe(false)
    expect(wrapper.emitted('updateForm')).toHaveLength(1)
  })

  it.each([
    ['is refused', () => deleteExposure.mockResolvedValue(false)],
    ['throws', () => deleteExposure.mockRejectedValue(new Error('offline'))],
  ])('says so when the delete %s, and can be asked again', async (_, fail) => {
    fail()
    await askDelete()
    question().vm.$emit('delete:confirmed')
    await flushPromises()
    expect(wrapper.html()).toContain('Failed to delete the exposure')
    expect(wrapper.emitted('updateForm')).toBeUndefined()
    expect(question().exists()).toBe(false)
    await askDelete()
    expect(question().exists()).toBe(true)
  })
})

const button = (label: string) => wrapper.findAll('button').find(b => b.text() === label)

describe('the list', () => {
  const PENDING = { id: 'p1', name: 'weak_cipher', createdBy: 'SYSTEM', score: 8.6, attackVector: 'ADJACENT_NETWORK', type: 'misconfiguration' }
  const DECIDED = { id: 'd1', name: 'Old library', createdBy: 'SYSTEM', dispositionKind: 'RISK_ACCEPTED', dispositionedBy: 'ann', dispositionReason: 'Retired soon' }
  const STALE = { ...DECIDED, id: 's1', name: 'Open bucket', dispositionStale: true }
  const rows = () => wrapper.findAll('.findings-list .md-row').map(row => row.text().replace(/\s+/g, ' '))
  const current = () => wrapper.find('.md-row[aria-current="true"]').attributes('data-finding-id')
  beforeEach(async () => {
    wrapper.unmount()
    await show(PENDING)
    await wrapper.setProps({ exposures: [PENDING, STALE, DECIDED] as any })
  })

  it('says what each still needs, beside its score and how it is reached', () => {
    expect(rows()[0]).toBe('Weak cipherScore 8.6 · Adjacent networkPending')
    expect(rows()[1]).toContain('Needs review')
    expect(rows()[2]).not.toMatch(/Pending|Needs review/)
    expect(wrapper.find('.findings-facts').text()).toBe('Score 8.6 · Adjacent network · Misconfiguration')
  })

  it('lists the pending ones alone, and goes to the first of them from a decided one', async () => {
    await wrapper.find('[data-finding-id="d1"]').trigger('click')
    await button('Pending · 1')!.trigger('click')
    expect(rows()).toHaveLength(1)
    expect(current()).toBe('p1')
  })

  it('keeps the one shown when it is decided under the filter', async () => {
    await button('Pending · 1')!.trigger('click')
    await wrapper.setProps({ exposures: [{ ...PENDING, dispositionKind: 'AFFIRMED', dispositionedBy: 'ann' }, STALE, DECIDED] as any })
    expect(button('Pending · 0')).toBeDefined()
    expect(rows()).toHaveLength(1)
    expect(current()).toBe('p1')
  })
})

describe('the Pending filter', () => {
  const OWN = { id: 'o1', name: 'Own', createdBy: 'USER' }
  const PENDING = { id: 'p1', name: 'weak_cipher', createdBy: 'SYSTEM' }
  const pressed = () => wrapper.find('.findings-list [aria-pressed="true"]').text()
  beforeEach(async () => {
    wrapper.unmount()
    await show(PENDING)
    await button('Pending · 1')!.trigger('click')
  })

  it('says so when nothing is left under it', async () => {
    expect(wrapper.find('.findings-none-pending').exists()).toBe(false)
    await wrapper.setProps({ exposures: [OWN] as any })
    expect(wrapper.find('.findings-none-pending').text()).toBe('No exposure is pending.')
  })

  it('says so over the one shown too, which stays listed once it is decided', async () => {
    await wrapper.setProps({ exposures: [{ ...PENDING, dispositionKind: 'AFFIRMED', dispositionedBy: 'ann' }] as any })
    expect(wrapper.find('.findings-none-pending').exists()).toBe(true)
    expect(wrapper.findAll('.findings-list .md-row')).toHaveLength(1)
  })

  it('goes when an exposure is created, which is never pending', async () => {
    await button('New exposure')!.trigger('click')
    wrapper.findComponent({ name: 'ExposureDialog' }).vm.$emit('update:exposure-created', OWN)
    await wrapper.setProps({ exposures: [PENDING, OWN] as any })
    expect(pressed()).toBe('All · 2')
    expect(wrapper.find('[data-finding-id="o1"]').exists()).toBe(true)
  })

  it('goes when a finding is customized, for its copy to show', async () => {
    supersedeExposure.mockResolvedValue({ userCopy: OWN, systemDispositionResult: { success: true } })
    await button('Customize')!.trigger('click')
    await flushPromises()
    expect(pressed()).toBe('All · 1')
    expect(wrapper.html()).toContain('Created your editable copy of "Weak cipher".')
  })
})

describe('the foot', () => {
  const labels = () => wrapper.findAll('.findings-foot button').map(b => b.text())

  it.each([
    ['a pending finding', { createdBy: 'SYSTEM' }, ['Customize', 'Dispose', 'Affirm']],
    ['one confirmed', { createdBy: 'SYSTEM', dispositionKind: 'AFFIRMED', dispositionedBy: 'ann' }, ['Customize', 'Add note']],
    ['one decided', { createdBy: 'SYSTEM', dispositionKind: 'RISK_ACCEPTED', dispositionedBy: 'ann' }, ['Edit disposition']],
    ['one whose facts changed since', { createdBy: 'SYSTEM', dispositionKind: 'RISK_ACCEPTED', dispositionedBy: 'ann', dispositionStale: true }, ['Review']],
    ['one of your own', { createdBy: 'USER' }, ['Delete', 'Edit']],
  ])('has the actions of %s, and no Save', async (_, state, expected) => {
    wrapper.unmount()
    await show({ id: 'x', name: 'X', ...state })
    expect(labels()).toEqual(expected)
    expect(wrapper.find('.findings-foot').text().includes('Each decision is saved right away')).toBe(state.createdBy === 'SYSTEM')
  })
})

describe('the details', () => {
  it('show every technique with its text beside the description, without the source\'s markup', async () => {
    wrapper.unmount()
    await show({
      id: 'x', name: 'X', description: 'What is wrong', createdBy: 'SYSTEM',
      exploitedBy: [{ id: 't1', attack_id: 'T1190', name: 'Exploit', description: 'Abuses a bug.(Citation: Vendor)' }],
      exploitedByAtlas: [{ id: 't2', atlas_id: 'AML.T0051', name: 'Prompt injection' }],
    })
    expect(wrapper.find('.findings-main').text()).toContain('What is wrong')
    const techniques = wrapper.findAll('.findings-mitre')
    expect(techniques[0].text()).toBe('T1190 ExploitAbuses a bug.')
    expect(techniques[1].find('button').text()).toBe('AML.T0051 Prompt injection')
    await techniques[0].find('button').trigger('click')
    expect(wrapper.findComponent({ name: 'MitreDialog' }).exists()).toBe(true)
  })
})

describe('taking an affirm back', () => {
  it('closes the message with Undo in it, and has the list read again', async () => {
    disposeExposure.mockResolvedValue({ success: true })
    clearDisposition.mockResolvedValue({ success: true })
    wrapper.unmount()
    await show({ id: 'e2', name: 'Weak cipher', createdBy: 'SYSTEM' })
    await button('Affirm')!.trigger('click')
    await flushPromises()
    await button('Undo')!.trigger('click')
    await flushPromises()
    expect(clearDisposition).toHaveBeenCalledWith({ exposureId: 'e2' })
    expect(button('Undo')).toBeUndefined()
    expect(wrapper.emitted('updateForm')).toHaveLength(2)
  })
})
