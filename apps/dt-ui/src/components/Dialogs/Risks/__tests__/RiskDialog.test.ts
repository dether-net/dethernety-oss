// @vitest-environment happy-dom
/**
 * The risk dialog: where focus lands, what it pre-fills and never pre-fills, when it can save, the exposure facts it
 * states beside the form, the link mode's order, and how it answers a stale revision and a taken reference id.
 * dt-core's client is mocked and answers with the contract fixtures; the stores are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { allFixture, readFixture } from '@/utils/riskRegister/__tests__/riskFixtures'

const dt = vi.hoisted(() => ({
  read: vi.fn(),
  readAll: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  setStatus: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('@dethernety/dt-core', () => ({
  DtRiskRegister: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => router }))
vi.mock('@/stores/folderStore', () => ({
  useFolderStore: () => ({ folders: [], fetchContentIndex: vi.fn().mockResolvedValue({ models: [{ id: 'm-1', name: 'Shop' }], controls: [] }) }),
}))
vi.mock('@/composables/useFindingDisposition', () => ({
  dispositionKindLabel: (kind: string) => ({ RISK_ACCEPTED: 'Risk Accepted', AFFIRMED: 'Affirmed' })[kind] ?? '',
}))

import RiskDialog from '../RiskDialog.vue'
import { useRiskDialogStore } from '@/stores/riskDialogStore'
import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
import type { RiskSubject } from '@/utils/riskRegister/riskForm'

const stubs = {
  'v-dialog': {
    props: ['modelValue'],
    emits: ['after-enter'],
    mounted() {
      ;(this as unknown as { $emit: (e: string) => void }).$emit('after-enter')
    },
    template: '<div v-if="modelValue" class="dialog"><slot /></div>',
  },
  'v-card': { template: '<div><slot /></div>' },
  'v-card-title': { template: '<div class="title"><slot /></div>' },
  'v-card-text': { template: '<div><slot /></div>' },
  'v-sheet': { template: '<div class="sheet"><slot /></div>' },
  'v-icon': true,
  'v-spacer': true,
  'v-chip': { template: '<span class="chip"><slot /></span>' },
  'v-btn': {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
  },
  'v-textarea': {
    props: ['modelValue', 'errorMessages', 'label'],
    emits: ['update:modelValue'],
    template:
      '<div class="ta"><label>{{ label }}</label><textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />' +
      '<span class="err">{{ errorMessages }}</span></div>',
  },
  'v-text-field': {
    props: ['modelValue', 'errorMessages', 'label'],
    emits: ['update:modelValue'],
    template:
      '<div class="tf"><label>{{ label }}</label><input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />' +
      '<span class="err">{{ errorMessages }}</span></div>',
  },
  'v-select': { props: ['modelValue', 'label'], template: '<div class="sel" :data-label="label" :data-value="String(modelValue)" />' },
  'v-autocomplete': { props: ['modelValue', 'items'], template: '<div class="ac" :data-items="items.length"><input /></div>' },
  'v-expansion-panels': { props: ['modelValue'], template: '<div class="panels" :data-open="JSON.stringify(modelValue)"><slot /></div>' },
  'v-expansion-panel': { template: '<div><slot /></div>' },
  'v-expansion-panel-text': { template: '<div><slot /></div>' },
  'v-list': { template: '<div><slot /></div>' },
  'v-list-item': {
    props: ['disabled', 'active'],
    emits: ['click'],
    template: '<div class="li" :data-disabled="String(!!disabled)" @click="!disabled && $emit(\'click\')"><slot /></div>',
  },
  'v-list-item-title': { template: '<div><slot /></div>' },
  'v-list-item-subtitle': { template: '<div><slot /></div>' },
  'v-snackbar': { props: ['modelValue'], template: '<div v-if="modelValue" class="snack"><slot /><slot name="actions" /></div>' },
  UnsavedChangesPrompt: true,
}

const vuetify = createVuetify()
const coded = (code: string) => Object.assign(new Error('refused'), { code })

const element: RiskSubject = { kind: 'element', modelId: 'm-1', elementId: 'c-1', elementLabel: 'Order service' }
const exposure = (over: Partial<Extract<RiskSubject, { kind: 'exposure' }>['exposure']> = {}): RiskSubject => ({
  kind: 'exposure',
  modelId: 'm-1',
  elementId: 'c-1',
  elementLabel: 'Order service',
  exposure: { id: 'x-1', name: 'weak_tls', score: 7.5, dispositionKind: null, dispositionedBy: null, dispositionedAt: null, ...over },
})

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  dt.read.mockResolvedValue(readFixture())
  dt.readAll.mockResolvedValue(allFixture())
})

const mountDialog = async () => {
  const w = mount(RiskDialog, { attachTo: document.body, global: { plugins: [vuetify], stubs } })
  await flushPromises()
  return w
}

const openWith = async (args: Parameters<ReturnType<typeof useRiskDialogStore>['open']>[0]) => {
  const store = useRiskDialogStore()
  const result = store.open(args)
  const w = await mountDialog()
  return { w, store, result }
}

type W = Awaited<ReturnType<typeof mountDialog>>
const textarea = (w: W, cls: string) => w.find(`.${cls} textarea`)
const saveButton = (w: W) => w.find('.risk-save')
/** The footer's error line: an assertive live region beside Save, empty while nothing failed. */
const errorLine = (w: W) => w.find('[aria-live="assertive"]')
const fill = async (w: W) => {
  await textarea(w, 'risk-event').setValue('interception of order data')
  await textarea(w, 'risk-impact-text').setValue('disclosure of addresses')
}

describe('RiskDialog — a new risk', () => {
  it('puts focus on the cause, pre-filled from the exposure, and never pre-fills the impact', async () => {
    const { w } = await openWith({ mode: 'add', subject: exposure() })
    expect((textarea(w, 'risk-cause').element as HTMLTextAreaElement).value).toBe('weak tls on Order service')
    expect(document.activeElement).toBe(textarea(w, 'risk-cause').element)
    expect(textarea(w, 'risk-event').element).toHaveProperty('value', '')
    expect(w.find('.risk-impact').attributes('data-value')).toBe('null')
    expect(w.find('.risk-score').text()).toBe('Exposure score (CVSS-like): 7.5. For reference only; it does not set the impact.')
  })

  it('pre-fills the cause from the element', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    expect((textarea(w, 'risk-cause').element as HTMLTextAreaElement).value).toBe('Order service')
    expect(w.find('.risk-subject').text()).toBe('On Order service')
  })

  it('blocks Save until the statement is complete, and says why', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    expect(w.find('.risk-blocked').text()).toBe('Save needs: …may occur, …resulting in')
    await fill(w)
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
    expect(w.find('.risk-preview').text()).toContain('Because Order service, interception of order data may occur, resulting in disclosure of addresses.')
  })

  it('keeps Details collapsed', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    expect(w.find('.risk-details').attributes('data-open')).toBe('[]')
  })

  it('says once that the ratings are a judgement, under both', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    expect(w.text().split('Your judgement, not a computed value.')).toHaveLength(2)
  })

  it('tells a risk from an issue only for a risk on a model', async () => {
    const onElement = (await openWith({ mode: 'add', subject: element })).w
    expect(onElement.text()).not.toContain('An issue is work to track.')
    onElement.unmount()
    setActivePinia(createPinia())
    const onModel = (await openWith({ mode: 'add', subject: { kind: 'model', modelId: 'm-1', modelName: 'Shop' } })).w
    expect(onModel.text()).toContain('An issue is work to track.')
  })

  it('marks the title while there are unsaved changes', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    expect(w.find('.title [aria-label="Unsaved changes"]').exists()).toBe(false)
    await fill(w)
    expect(w.find('.title [aria-label="Unsaved changes"]').exists()).toBe(true)
  })

  it("states a risk-accepted exposure's disposition as a fact, and leaves the treatment undecided", async () => {
    const { w } = await openWith({
      mode: 'add',
      subject: exposure({ dispositionKind: 'RISK_ACCEPTED', dispositionedBy: 'user-c', dispositionedAt: '2026-11-05T08:30:00.000Z' }),
    })
    expect(w.find('.risk-disposition').text()).toMatch(/^This exposure is marked Risk Accepted by user-c on .+\. That is the exposure's disposition, not this risk's treatment\.$/)
    expect(w.find('[data-label="Treatment"]').attributes('data-value')).toBe('undecided')
  })

  it('creates with the key alone, then shows the snackbar with View in Risks', async () => {
    dt.create.mockResolvedValue('r-2')
    const { w, result } = await openWith({ mode: 'add', subject: element })
    await fill(w)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(dt.create).toHaveBeenCalledWith('m-1', {
      causeText: 'Order service',
      eventText: 'interception of order data',
      impactText: 'disclosure of addresses',
      origin: 'element',
      evidence: { evidenceKey: 'element:c-1' },
    })
    expect(await result).toEqual({ created: true, riskId: 'r-2' })
    expect(w.find('.snack').text()).toContain('Risk R-002 recorded.')
    await w.findAll('.snack button').find((b) => b.text() === 'View in Risks')!.trigger('click')
    expect(router.push).toHaveBeenCalledWith({ name: 'risks', query: { model: 'm-1', risk: 'r-2' } })
  })

  it('asks for a model when opened from the page', async () => {
    const { w } = await openWith({ mode: 'add', subject: { kind: 'model', modelId: null } })
    expect(w.find('.risk-model').exists()).toBe(true)
    expect(w.find('.risk-model').attributes('data-items')).toBe('1')
    expect(w.find('.risk-blocked').text()).toContain('Model')
    expect(w.find('.risk-mode').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('.risk-model input').element)
  })

  it('marks the statement fields required and ties the Save line to Save', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    for (const cls of ['risk-cause', 'risk-event', 'risk-impact-text']) expect(w.find(`.${cls}`).attributes('aria-required')).toBe('true')
    const describedBy = saveButton(w).attributes('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent).toBe('Save needs: …may occur, …resulting in')
  })
})

describe('RiskDialog — add to an existing risk', () => {
  it("lists this element's risks first and disables one already linked", async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    await w.findAll('.risk-mode button').find((b) => b.text() === 'Add to an existing risk')!.trigger('click')
    const items = w.findAll('.risk-link-target')
    expect(items.map((i) => i.attributes('data-risk'))).toEqual(['r-2', 'r-1', 'r-3'])
    expect(items[1]!.attributes('data-disabled')).toBe('true')
    expect(items[1]!.attributes('aria-disabled')).toBe('true')
    expect(items[0]!.attributes('aria-disabled')).toBeUndefined()
    expect(items[1]!.text()).toContain('already linked')
    expect(items[0]!.text()).toContain('on this element')
    await items[0]!.trigger('click')
    dt.link.mockResolvedValue(true)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(dt.link).toHaveBeenCalledWith('r-2', { evidenceKey: 'element:c-1' })
    expect(w.find('.snack').text()).toContain('Added to R-002.')
  })

  const toLinkMode = async (w: W) => {
    await w.findAll('.risk-mode button').find((b) => b.text() === 'Add to an existing risk')!.trigger('click')
  }

  it('marks the chosen risk selected, and without one blocks Save in the unsaved-changes prompt too', async () => {
    const { w } = await openWith({ mode: 'add', subject: element })
    await toLinkMode(w)
    expect(w.findComponent({ name: 'UnsavedChangesPrompt' }).props('saveBlockedReason')).toBe('Choose a risk to add to.')
    const first = () => w.findAll('.risk-link-target')[0]!
    expect(first().attributes('role')).toBe('option')
    expect(first().attributes('aria-selected')).toBe('false')
    await first().trigger('click')
    expect(first().attributes('aria-selected')).toBe('true')
    expect(w.findComponent({ name: 'UnsavedChangesPrompt' }).props('saveBlockedReason')).toBeUndefined()
  })

  it('says it is loading risks, and a failed read is never "no open risks"', async () => {
    let fail: (e: unknown) => void = () => {}
    dt.read.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const { w } = await openWith({ mode: 'add', subject: element })
    await toLinkMode(w)
    expect(w.find('.risk-link-loading').text()).toBe('Loading risks…')
    fail(coded('NETWORK'))
    await flushPromises()
    expect(w.find('.risk-link-empty').exists()).toBe(false)
    expect(w.find('.risk-link-failed').text()).toContain("Couldn't load this model's risks.")
    await w.find('.risk-link-retry').trigger('click')
    await flushPromises()
    expect(w.findAll('.risk-link-target').length).toBeGreaterThan(0)
  })

  it('clears a gone target once another risk is chosen', async () => {
    dt.link.mockResolvedValue(false)
    const { w } = await openWith({ mode: 'add', subject: element })
    await toLinkMode(w)
    await w.findAll('.risk-link-target')[0]!.trigger('click')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(errorLine(w).text()).toContain('This risk no longer exists.')
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    await w.findAll('.risk-link-target').find((i) => i.attributes('data-disabled') === 'false' && i.attributes('aria-selected') === 'false')!.trigger('click')
    expect(errorLine(w).text()).toBe('')
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
  })
})

describe('RiskDialog — edit', () => {
  const row = () => allFixture().risks[0]!

  it('shows the stale banner, and Reload starts the form over from the latest row', async () => {
    dt.update.mockResolvedValue(false)
    const { w } = await openWith({ mode: 'edit', row: row() })
    const owner = w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!
    await owner.find('input').setValue('Someone else')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(errorLine(w).text()).toContain('This risk was changed elsewhere.')
    const fresh = readFixture()
    fresh[0]!.owner = 'Changed Elsewhere'
    fresh[0]!.rev = 4
    dt.read.mockResolvedValue(fresh)
    await w.find('.risk-reload').trigger('click')
    await flushPromises()
    expect(errorLine(w).text()).toBe('')
    const ownerAfter = w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!
    expect((ownerAfter.find('input').element as HTMLInputElement).value).toBe('Changed Elsewhere')
  })

  it('says a failed write beside Save, in a live region that was there before it failed', async () => {
    dt.update.mockResolvedValue(false)
    const { w } = await openWith({ mode: 'edit', row: row() })
    const region = errorLine(w).element
    expect(region.textContent).toBe('')
    const owner = w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!
    await owner.find('input').setValue('Someone else')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(errorLine(w).element).toBe(region)
    expect(region.textContent).toContain('This risk was changed elsewhere.')
    expect(region.parentElement).toBe(saveButton(w).element.parentElement)
    expect(w.find('.risk-reload').element.parentElement).toBe(region.parentElement)
  })

  it('opens Details, where owner, review date and treatment are', async () => {
    const { w } = await openWith({ mode: 'edit', row: row() })
    expect(w.find('.risk-details').attributes('data-open')).toBe('[0]')
  })

  it('keeps Reload after a failed re-read, and neither says the risk is gone nor re-seeds', async () => {
    dt.update.mockResolvedValue(false)
    const { w } = await openWith({ mode: 'edit', row: row() })
    const owner = () => w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!.find('input')
    await owner().setValue('Someone else')
    await saveButton(w).trigger('click')
    await flushPromises()
    dt.read.mockRejectedValueOnce(coded('NETWORK'))
    await w.find('.risk-reload').trigger('click')
    await flushPromises()
    expect(errorLine(w).text()).toContain("Couldn't read this risk again.")
    expect(errorLine(w).text()).not.toContain('no longer exists')
    expect(w.find('.risk-reload').exists()).toBe(true)
    expect((owner().element as HTMLInputElement).value).toBe('Someone else')
  })

  it('seeds Reload from the read that superseded its own, never from older rows', async () => {
    dt.update.mockResolvedValue(false)
    const { w } = await openWith({ mode: 'edit', row: row() })
    const owner = () => w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!.find('input')
    await owner().setValue('Someone else')
    await saveButton(w).trigger('click')
    await flushPromises()
    const older = readFixture()
    older[0]!.owner = 'Older'
    const newest = readFixture()
    newest[0]!.owner = 'Newest'
    const first: { resolve: (v: unknown) => void } = { resolve: () => {} }
    const second: { resolve: (v: unknown) => void } = { resolve: () => {} }
    dt.read.mockReturnValueOnce(new Promise((r) => { first.resolve = r })).mockReturnValueOnce(new Promise((r) => { second.resolve = r }))
    await w.find('.risk-reload').trigger('click')
    void useRiskRegisterStore().fetchModelRegister(row().modelId)
    first.resolve(older)
    await flushPromises()
    expect((owner().element as HTMLInputElement).value).toBe('Someone else')
    second.resolve(newest)
    await flushPromises()
    expect((owner().element as HTMLInputElement).value).toBe('Newest')
  })

  it('drops a late Reload once the dialog has opened on another risk', async () => {
    dt.update.mockResolvedValue(false)
    const { w, store } = await openWith({ mode: 'edit', row: row() })
    const owner = () => w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!.find('input')
    await owner().setValue('Someone else')
    await saveButton(w).trigger('click')
    await flushPromises()
    const late: { resolve: (v: unknown) => void } = { resolve: () => {} }
    dt.read.mockReturnValueOnce(new Promise((r) => { late.resolve = r }))
    await w.find('.risk-reload').trigger('click')
    store.close(null)
    const other = { ...allFixture().risks.find((r) => r.riskId === 'r-5')!, owner: 'Other owner' }
    void store.open({ mode: 'edit', row: other })
    await flushPromises()
    expect((owner().element as HTMLInputElement).value).toBe('Other owner')
    const fresh = readFixture()
    fresh[0]!.owner = 'Late answer'
    late.resolve(fresh)
    await flushPromises()
    expect((owner().element as HTMLInputElement).value).toBe('Other owner')
    expect(errorLine(w).text()).toBe('')
  })

  it('edits a risk without a reference id without asking for one', async () => {
    dt.update.mockResolvedValue(true)
    const { w } = await openWith({ mode: 'edit', row: { ...row(), refId: null } })
    const owner = w.findAll('.tf').find((f) => f.find('label').text() === 'Owner')!
    await owner.find('input').setValue('Someone else')
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(dt.update).toHaveBeenCalledWith(row().riskId, row().rev, { owner: 'Someone else' })
    expect(w.find('.snack').text()).toContain('Risk saved.')
  })

  it('shows a taken reference id as a field error', async () => {
    dt.update.mockRejectedValue(coded('RISK_REFID_COLLISION'))
    const { w } = await openWith({ mode: 'edit', row: row() })
    await w.find('.risk-refid input').setValue('R-002')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.find('.risk-refid .err').text()).toBe('Another risk in this model already uses this reference id.')
    expect(errorLine(w).text()).toBe('')
  })

  it('cannot save when nothing changed', async () => {
    const { w } = await openWith({ mode: 'edit', row: row() })
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    expect(w.find('.risk-blocked').text()).toBe('Nothing has changed.')
  })
})
