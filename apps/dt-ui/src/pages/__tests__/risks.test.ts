// @vitest-environment happy-dom
/**
 * The Risks page: its load states, the hidden-by-filters line, grouping by model only across models, the table's
 * order, cells and toggles, the deep link, and a stale write answered with Reload. dt-core's client is mocked and
 * answers with the contract fixtures.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { allFixture, readFixture } from '@/utils/riskRegister/__tests__/riskFixtures'
import { DEFAULT_RISK_FILTERS } from '@/utils/riskRegister/riskFilters'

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
vi.mock('@dethernety/dt-core', async (original) => ({
  ...(await original<typeof import('@dethernety/dt-core')>()),
  DtRiskRegister: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
const nav = vi.hoisted(() => ({ route: { query: {} as Record<string, string> }, router: { push: vi.fn(), replace: vi.fn() } }))
vi.mock('vue-router', () => ({ useRoute: () => nav.route, useRouter: () => nav.router }))
vi.mock('@/composables/useFindingDisposition', () => ({ dispositionKindLabel: (kind: string) => kind }))
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => ({ fetchModules: vi.fn().mockResolvedValue([{ name: 'example-judge' }]) }) }))
vi.mock('@/stores/folderStore', () => ({
  useFolderStore: () => ({ fetchContentIndex: vi.fn().mockResolvedValue({ models: [{ id: 'm-1', name: 'Shop' }, { id: 'm-2', name: 'Billing' }], controls: [] }) }),
}))

import RisksPage from '../risks.vue'
import { useIssuesStore } from '@/stores/issuesStore'
import { useRiskRegisterStore } from '@/stores/riskRegisterStore'

/** Counts the snackbar's mounts: each message mounts a new one, with its full timeout. */
let snackMounts = 0

const stubs = {
  RiskFilterBar: { name: 'RiskFilterBar', props: ['filters', 'groupBy', 'modelIds', 'models', 'owners', 'loading', 'clearLabel', 'clearShown', 'counts'], template: '<div class="fb" />' },
  RiskMatrix: { name: 'RiskMatrix', props: ['rows', 'includeClosed', 'selectedCell', 'open'], template: '<div class="matrix" />' },
  RiskDetail: {
    name: 'RiskDetail',
    props: ['row', 'installedModules'],
    emits: ['delete', 'set-status'],
    template:
      '<div class="detail" :data-risk="row.riskId"><button class="del" @click="$emit(\'delete\')">delete</button>' +
      '<button class="close" @click="$emit(\'set-status\', \'closed\')">close</button></div>',
  },
  ConfirmDeleteDialog: {
    name: 'ConfirmDeleteDialog',
    props: ['show', 'title'],
    emits: ['delete:confirmed', 'delete:canceled'],
    // Like the real dialog, a root that stays in the page whether the dialog is open or not (its own test: no room).
    template:
      '<div class="confirm-dialog-host"><div v-if="show" class="confirm" :data-title="title">' +
      '<button class="yes" @click="$emit(\'delete:confirmed\')">yes</button></div></div>',
  },
  'v-container': { template: '<div><slot /></div>' },
  'v-sheet': { template: '<div><slot /></div>' },
  'v-icon': true,
  'v-skeleton-loader': { template: '<div class="skeleton" />' },
  'v-btn': { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
  'v-snackbar': {
    props: ['modelValue'],
    data: () => ({ mount: ++snackMounts }),
    template: '<div v-if="modelValue" class="snack" :data-mount="mount"><slot /><slot name="actions" /></div>',
  },
  DescriptionCell: { props: ['text'], template: '<span class="desc">{{ text }}</span>' },
  'v-tooltip': { props: ['text'], template: '<slot name="activator" :props="{}" />' },
}

const vuetify = createVuetify()
const coded = (code: string) => Object.assign(new Error('refused'), { code })

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  nav.route.query = {}
  dt.readAll.mockResolvedValue(allFixture())
  dt.read.mockResolvedValue(readFixture())
})

const mountPage = async () => {
  const w = mount(RisksPage, { global: { plugins: [vuetify], stubs } })
  await flushPromises()
  return w
}
type W = Awaited<ReturnType<typeof mountPage>>
const filterBar = (w: W) => w.findComponent({ name: 'RiskFilterBar' })

describe('the Risks page — states', () => {
  it('shows skeletons while the first read runs', async () => {
    dt.readAll.mockReturnValue(new Promise(() => {}))
    const w = await mountPage()
    expect(w.find('.risks-loading').exists()).toBe(true)
    expect(w.find('.matrix').exists()).toBe(true)
  })

  it('shows the lock when the register cannot be read, without the matrix', async () => {
    dt.readAll.mockRejectedValue(coded('FORBIDDEN'))
    const w = await mountPage()
    expect(w.find('.risks-forbidden').text()).toContain("You don't have access to the risk register.")
    expect(w.find('.matrix').exists()).toBe(false)
  })

  it('offers Try again after a failed read', async () => {
    dt.readAll.mockRejectedValueOnce(coded('NETWORK'))
    const w = await mountPage()
    expect(w.find('.risks-failed').text()).toContain("Couldn't load risks.")
    await w.find('.risks-failed button').trigger('click')
    await flushPromises()
    expect(w.findAll('.risks-row').length).toBeGreaterThan(0)
  })

  it('says when there are no risks, with the risk/issue line', async () => {
    dt.readAll.mockResolvedValue({ risks: [], truncated: false, limit: 2000 })
    const w = await mountPage()
    expect(w.find('.risks-empty').text()).toContain('No risks recorded yet.')
    expect(w.find('.risks-empty').text()).toContain('An issue is work to track.')
    expect(w.find('.matrix').exists()).toBe(true)
  })

  it('says when the filters hide every risk', async () => {
    const w = await mountPage()
    filterBar(w).vm.$emit('update:filters', { ...DEFAULT_RISK_FILTERS, owners: ['Nobody'] })
    await flushPromises()
    expect(w.find('.risks-filtered-empty').text()).toContain('No risks match these filters.')
  })
})

describe('the Risks page — height', () => {
  // A wrapper that takes room beside the shell makes the page taller than the window: it scrolls.
  it('keeps the shell the only box in the page: beside it only the dialogs, which take no room, and no wrapper', async () => {
    const w = await mountPage()
    const dialogRoots = w.findAllComponents({ name: 'ConfirmDeleteDialog' }).map((d) => d.element)
    const others = [...w.element.children].filter((el) => !el.classList.contains('risks-shell'))
    expect(w.findAll('.risks-shell')).toHaveLength(1)
    expect(dialogRoots).toHaveLength(2)
    expect(others).toEqual(dialogRoots)
  })
})

describe('the Risks page — matrix column', () => {
  afterEach(() => globalThis.localStorage.removeItem('dt-ui:risks:matrix-open'))

  it('collapses the column to a rail and keeps the choice, the cell filter still on', async () => {
    const w = await mountPage()
    const matrix = w.findComponent({ name: 'RiskMatrix' })
    expect(matrix.props('open')).toBe(true)
    expect(w.find('aside').classes()).not.toContain('risks-matrix-col--rail')
    matrix.vm.$emit('select-cell', 'LIKELY|HIGH')
    matrix.vm.$emit('update:open', false)
    await flushPromises()
    expect(w.find('aside').classes()).toContain('risks-matrix-col--rail')
    expect(globalThis.localStorage.getItem('dt-ui:risks:matrix-open')).toBe('false')
    // Collapsed, the matrix's cell still filters the table, and its chip in the filter bar can clear it.
    expect(filterBar(w).props('filters').cell).toBe('LIKELY|HIGH')
  })

  it('opens collapsed when that was the last choice', async () => {
    globalThis.localStorage.setItem('dt-ui:risks:matrix-open', 'false')
    const w = await mountPage()
    expect(w.findComponent({ name: 'RiskMatrix' }).props('open')).toBe(false)
    expect(w.find('aside').classes()).toContain('risks-matrix-col--rail')
  })

  it('starts collapsed below 960px, without overwriting the choice kept for a wider window', async () => {
    globalThis.localStorage.setItem('dt-ui:risks:matrix-open', 'true')
    const matchMedia = vi.fn((query: string) => ({ matches: query === '(max-width: 959.98px)' }))
    vi.stubGlobal('matchMedia', matchMedia)
    try {
      const w = await mountPage()
      expect(matchMedia).toHaveBeenCalledWith('(max-width: 959.98px)')
      expect(w.findComponent({ name: 'RiskMatrix' }).props('open')).toBe(false)
      expect(w.find('aside').classes()).toContain('risks-matrix-col--rail')
      expect(globalThis.localStorage.getItem('dt-ui:risks:matrix-open')).toBe('true')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('the Risks page — the day', () => {
  afterEach(() => vi.useRealTimers())

  it('finds what is overdue anew when the page is looked at again on a later day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2000, 0, 1) })
    const w = await mountPage()
    expect(filterBar(w).props('counts').overdue).toBe(0)
    vi.setSystemTime(new Date(2100, 0, 1))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(filterBar(w).props('counts').overdue).toBeGreaterThan(0)
  })
})

describe('the Risks page — list', () => {
  it('says how many the filters hide, and Clear shows them', async () => {
    const w = await mountPage()
    expect(w.find('.risks-hidden').text()).toContain('1 hidden by filters.')
    expect(w.findAll('.risks-row')).toHaveLength(4)
    await w.find('.risks-show-all').trigger('click')
    expect(w.find('.risks-hidden').exists()).toBe(false)
    expect(w.findAll('.risks-row')).toHaveLength(5)
  })

  it('groups by model only when more than one model is shown', async () => {
    const w = await mountPage()
    expect(w.findAll('.risks-group-name').map((h) => h.text())).toEqual(['Billing', 'Shop'])
    expect(w.findAll('.risks-group-count').map((h) => h.text())).toEqual(['1', '3'])
    expect(w.findAll('th[scope="rowgroup"]').map((th) => th.attributes('colspan'))).toEqual(['8', '8'])
    expect(w.find('.risks-th-model').exists()).toBe(false)
    dt.readAll.mockResolvedValue({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-1') })
    filterBar(w).vm.$emit('update:modelIds', ['m-1'])
    await flushPromises()
    expect(dt.readAll).toHaveBeenLastCalledWith(['m-1'])
    expect(w.findAll('.risks-group-header')).toHaveLength(0)
    expect(w.findAll('tbody')).toHaveLength(1)
    // One model in the list: no Model column either.
    expect(w.find('.risks-th-model').exists()).toBe(false)
  })

  it('shows the Model column across models when the groups do not name them', async () => {
    const w = await mountPage()
    filterBar(w).vm.$emit('update:groupBy', 'none')
    await flushPromises()
    expect(w.find('.risks-th-model').exists()).toBe(true)
  })

  it('opens every group again when the grouping changes', async () => {
    const w = await mountPage()
    await w.findAll('button.risks-caret')[1]!.trigger('click')
    expect(w.findAll('.risks-row')).toHaveLength(1)
    filterBar(w).vm.$emit('update:groupBy', 'impact')
    await flushPromises()
    filterBar(w).vm.$emit('update:groupBy', 'model')
    await flushPromises()
    expect(w.findAll('.risks-row')).toHaveLength(4)
  })

  it('opens a deep-linked risk, then drops the link from the address', async () => {
    nav.route.query = { model: 'm-1', risk: 'r-1', keep: 'x' }
    dt.readAll.mockResolvedValue({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-1') })
    const w = await mountPage()
    expect(nav.router.replace).toHaveBeenCalledWith({ query: { keep: 'x' } })
    expect(dt.readAll).toHaveBeenCalledWith(['m-1'])
    expect(w.find('.detail[data-risk="r-1"]').exists()).toBe(true)
  })

  it('opens a deep link in the answer of the read it starts, with one read, not in rows held from before', async () => {
    // The store outlives the page: rows from an earlier visit are held, and its state is ready.
    dt.readAll.mockResolvedValueOnce({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-1') })
    await useRiskRegisterStore().fetchAll()
    dt.readAll.mockClear()
    nav.route.query = { model: 'm-2', risk: 'r-5' }
    const pending: { resolve: (v: unknown) => void } = { resolve: () => {} }
    dt.readAll.mockReturnValueOnce(new Promise((r) => { pending.resolve = r }))
    const w = mount(RisksPage, { global: { plugins: [vuetify], stubs } })
    await flushPromises()
    expect(w.find('.detail').exists()).toBe(false)
    // The held m-1 rows never show under the m-2 filter while its read runs: the page shows loading instead.
    expect(w.findAll('.risks-row')).toHaveLength(0)
    expect(w.find('.risks-loading').exists()).toBe(true)
    pending.resolve({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-2') })
    await flushPromises()
    expect(dt.readAll).toHaveBeenCalledTimes(1)
    expect(w.find('.detail[data-risk="r-5"]').exists()).toBe(true)
  })

  it('never opens a deep link from stale rows while a newer read is in flight', async () => {
    // Held rows from an earlier visit include the target; the risk was deleted since.
    await useRiskRegisterStore().fetchAll()
    dt.readAll.mockClear()
    nav.route.query = { model: 'm-2', risk: 'r-5' }
    const linkRead: { resolve: (v: unknown) => void } = { resolve: () => {} }
    const newer: { resolve: (v: unknown) => void } = { resolve: () => {} }
    dt.readAll.mockReturnValueOnce(new Promise((r) => { linkRead.resolve = r })).mockReturnValueOnce(new Promise((r) => { newer.resolve = r }))
    const w = mount(RisksPage, { global: { plugins: [vuetify], stubs } })
    await flushPromises()
    // A read started meanwhile (a write's re-read) supersedes the link's read.
    void useRiskRegisterStore().fetchAll(['m-2'])
    const withoutTarget = { ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-2' && r.riskId !== 'r-5') }
    linkRead.resolve({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-2') })
    await flushPromises()
    expect(w.find('.detail').exists()).toBe(false)
    newer.resolve(withoutTarget)
    await flushPromises()
    expect(w.find('.detail').exists()).toBe(false)
  })

  it('says a failed re-read after a write failed, and Try again reads the same models', async () => {
    nav.route.query = { model: 'm-1', risk: 'r-1' }
    dt.readAll.mockResolvedValue({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-1') })
    dt.delete.mockResolvedValue(true)
    const w = await mountPage()
    dt.readAll.mockClear()
    dt.readAll.mockRejectedValueOnce(coded('NETWORK'))
    await w.find('.detail .del').trigger('click')
    await w.find('.confirm .yes').trigger('click')
    await flushPromises()
    expect(dt.readAll).toHaveBeenCalledWith(['m-1'])
    expect(w.find('.risks-refresh-failed').text()).toContain("Couldn't refresh; showing earlier results")
    dt.readAll.mockClear()
    await w.find('.risks-refresh-failed button').trigger('click')
    await flushPromises()
    expect(dt.readAll).toHaveBeenCalledTimes(1)
    expect(dt.readAll).toHaveBeenCalledWith(['m-1'])
    expect(w.find('.risks-refresh-failed').exists()).toBe(false)
  })

  it('reads the issues again on a refresh, once something has read them', async () => {
    const w = await mountPage()
    const issues = useIssuesStore()
    const fetchAll = vi.spyOn(issues, 'fetchAll').mockResolvedValue(undefined as never)
    filterBar(w).vm.$emit('refresh')
    expect(fetchAll).not.toHaveBeenCalled()
    issues.listState = 'ready'
    filterBar(w).vm.$emit('refresh')
    expect(fetchAll).toHaveBeenCalledTimes(1)
  })

  it('keeps earlier rows after a failed refresh, and says so with Try again', async () => {
    const w = await mountPage()
    dt.readAll.mockRejectedValueOnce(coded('NETWORK'))
    filterBar(w).vm.$emit('refresh')
    await flushPromises()
    expect(w.find('.risks-refresh-failed').text()).toContain("Couldn't refresh; showing earlier results")
    expect(w.findAll('.risks-row')).toHaveLength(4)
    await w.find('.risks-refresh-failed button').trigger('click')
    await flushPromises()
    expect(w.find('.risks-refresh-failed').exists()).toBe(false)
  })

  it('offers Show all when every risk is closed', async () => {
    dt.readAll.mockResolvedValue({ ...allFixture(), risks: allFixture().risks.map((r) => ({ ...r, status: 'closed' })) })
    const w = await mountPage()
    expect(filterBar(w).props('clearLabel')).toBe('Show all')
    expect(filterBar(w).props('clearShown')).toBe(true)
    expect(w.find('.risks-clear').text()).toBe('Show all')
    await w.find('.risks-clear').trigger('click')
    expect(w.findAll('.risks-row')).toHaveLength(5)
    expect(w.findAll('.risks-closed')).toHaveLength(5)
    // Every risk shows: Clear has nothing left to do.
    expect(filterBar(w).props('clearShown')).toBe(false)
  })

  it('shows Clear only while a filter is on, and counts what each toggle chip would show', async () => {
    const w = await mountPage()
    expect(filterBar(w).props('clearShown')).toBe(false)
    expect(filterBar(w).props('counts')).toEqual({ unassessed: 2, assessed: 2, overdue: expect.any(Number) })
    filterBar(w).vm.$emit('update:filters', { ...DEFAULT_RISK_FILTERS, search: 'payment' })
    await flushPromises()
    expect(filterBar(w).props('clearShown')).toBe(true)
    expect(w.findAll('.risks-row').map((r) => r.attributes('data-risk-row'))).toEqual(['r-2'])
  })

  it('names the ref as the row\'s toggle, says the ratings in words, and opens the row from it', async () => {
    const w = await mountPage()
    const row = w.find('.risks-row[data-risk-row="r-1"]')
    const ref = row.find('button.risks-ref')
    expect(ref.attributes('aria-label')).toBe('Show details of R-001')
    expect(ref.attributes('aria-expanded')).toBe('false')
    expect(row.find('.risks-rating').text()).toContain('Likely\u00a0· High')
    expect(row.find('.risks-rating .d-sr-only').text()).toBe('Likelihood Likely, impact High')
    // The ref is the row's one tab stop: the row itself takes no focus.
    expect(row.attributes('tabindex')).toBeUndefined()
    await ref.trigger('click')
    expect(w.find('.detail[data-risk="r-1"]').exists()).toBe(true)
    expect(w.find('.risks-row[data-risk-row="r-1"] button.risks-ref').attributes('aria-expanded')).toBe('true')
    expect(w.find('.risks-row[data-risk-row="r-1"] button.risks-ref').attributes('aria-label')).toBe('Hide details of R-001')
    // The row keeps its pointer click.
    await w.find('.risks-row[data-risk-row="r-1"]').trigger('click')
    expect(w.find('.detail[data-risk="r-1"]').exists()).toBe(false)
  })

  it('writes a missing rating as a dash, and no ref in words', async () => {
    const w = await mountPage()
    const row = w.find('.risks-row[data-risk-row="r-3"]')
    expect(row.find('.risks-rating').text()).toContain('Rare\u00a0· —')
    expect(row.find('button.risks-ref').text()).toBe('No ref')
    expect(w.find('.risks-row[data-risk-row="r-2"] .risks-rating').text()).toContain('Not assessed')
  })

  it('orders the rows by ref, and a column header sorts by its column, again the other way', async () => {
    const w = await mountPage()
    const order = () => w.findAll('.risks-row').map((r) => r.attributes('data-risk-row'))
    // Shop's group: R-001, R-002, then the risk with no ref last.
    expect(order()).toEqual(['r-5', 'r-1', 'r-2', 'r-3'])
    expect(w.find('th[aria-sort]').text()).toContain('Ref')
    const owner = w.findAll('button.risks-sort').find((b) => b.text() === 'Owner')!
    await owner.trigger('click')
    expect(order()).toEqual(['r-5', 'r-1', 'r-3', 'r-2'])
    await owner.trigger('click')
    expect(order()).toEqual(['r-5', 'r-3', 'r-1', 'r-2'])
    expect(owner.element.closest('th')!.getAttribute('aria-sort')).toBe('descending')
  })

  it('folds a group away with its caret', async () => {
    const w = await mountPage()
    const caret = w.findAll('button.risks-caret')[1]!
    expect(caret.attributes('aria-label')).toBe('Collapse Shop')
    await caret.trigger('click')
    expect(w.findAll('.risks-row').map((r) => r.attributes('data-risk-row'))).toEqual(['r-5'])
    expect(caret.attributes('aria-expanded')).toBe('false')
    expect(caret.attributes('aria-label')).toBe('Expand Shop')
  })

  it('marks a passed treatment due day as overdue, in the warning colour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 18, 12))
    try {
      const w = await mountPage()
      const due = w.find('.risks-row[data-risk-row="r-5"] .risks-due')
      expect(due.text()).toContain('overdue')
      expect(due.find('.risks-overdue').classes()).toContain('text-warning')
      expect(w.find('.risks-row[data-risk-row="r-1"] .risks-due').text()).toContain('review overdue')
      expect(w.find('.risks-row[data-risk-row="r-2"] .risks-due').text()).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('names the risk in the Ref cell only: the model is its column or its group', async () => {
    const w = await mountPage()
    const ref = w.find('.risks-row[data-risk-row="r-1"]').find('td')
    expect(ref.text()).toBe('R-001')
  })

  it('answers a stale delete with Reload', async () => {
    dt.delete.mockResolvedValue(false)
    nav.route.query = { risk: 'r-1' }
    const w = await mountPage()
    await w.find('.detail .del').trigger('click')
    expect(w.find('.confirm').attributes('data-title')).toBe('Delete risk?')
    await w.find('.confirm .yes').trigger('click')
    await flushPromises()
    expect(dt.delete).toHaveBeenCalledWith('r-1', 3)
    expect(w.find('.snack').text()).toContain('This risk was changed elsewhere.')
    dt.readAll.mockClear()
    await w.findAll('.snack button').find((b) => b.text() === 'Reload')!.trigger('click')
    await flushPromises()
    // Reload re-reads the whole list as the page last asked for it: every model here.
    expect(dt.readAll).toHaveBeenCalledTimes(1)
    expect(dt.readAll).toHaveBeenCalledWith(undefined)
  })
})

describe('the Risks page — write feedback', () => {
  /** The list with one row changed, as the store's re-read after a write returns it. */
  const withRow = (riskId: string, change: Record<string, unknown>) => ({
    ...allFixture(),
    risks: allFixture().risks.map((r) => (r.riskId === riskId ? { ...r, ...change } : r)),
  })
  const snackButton = (w: W, label: string) => w.findAll('.snack button').find((b) => b.text() === label)

  const closeLinked = async (riskId: string) => {
    nav.route.query = { risk: riskId }
    const w = await mountPage()
    await w.find(`.detail[data-risk="${riskId}"] .close`).trigger('click')
    await flushPromises()
    return w
  }

  it('says a risk closed, and Undo reopens it at the revision the re-read holds', async () => {
    dt.setStatus.mockResolvedValue(true)
    dt.readAll.mockResolvedValueOnce(allFixture()).mockResolvedValue(withRow('r-1', { status: 'closed', rev: 4 }))
    const w = await closeLinked('r-1')
    expect(dt.setStatus).toHaveBeenCalledWith('r-1', 'closed', 3)
    expect(w.find('.snack').text()).toContain('Risk R-001 closed.')
    expect(snackButton(w, 'Reload')).toBeUndefined()
    dt.readAll.mockResolvedValue(withRow('r-1', { status: 'open', rev: 5 }))
    await snackButton(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(dt.setStatus).toHaveBeenLastCalledWith('r-1', 'open', 4)
    expect(w.find('.snack').text()).toContain('Risk R-001 reopened.')
    expect(snackButton(w, 'Undo')).toBeUndefined()
  })

  it('uses the no-ref mark for a risk without a reference id', async () => {
    dt.setStatus.mockResolvedValue(true)
    const w = await closeLinked('r-3')
    expect(w.find('.snack').text()).toContain('Risk — closed.')
  })

  it("says the risk is gone only when its model's read answers without it", async () => {
    dt.setStatus.mockResolvedValue(true)
    dt.readAll.mockResolvedValueOnce(allFixture()).mockResolvedValue({ ...allFixture(), risks: allFixture().risks.filter((r) => r.riskId !== 'r-1') })
    dt.read.mockResolvedValue(readFixture().filter((r) => r.riskId !== 'r-1'))
    const w = await closeLinked('r-1')
    dt.setStatus.mockClear()
    await snackButton(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(dt.read).toHaveBeenCalledWith('m-1')
    expect(dt.setStatus).not.toHaveBeenCalled()
    expect(w.find('.snack').text()).toContain('This risk no longer exists.')
  })

  it('reopens a risk whose model the filter no longer shows, from its model\'s read', async () => {
    dt.setStatus.mockResolvedValue(true)
    dt.readAll.mockResolvedValueOnce(allFixture()).mockResolvedValue(withRow('r-1', { status: 'closed', rev: 4 }))
    const w = await closeLinked('r-1')
    // The model filter changes while the message shows: the list no longer holds the closed risk.
    dt.readAll.mockResolvedValue({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-2') })
    filterBar(w).vm.$emit('update:modelIds', ['m-2'])
    await flushPromises()
    dt.read.mockResolvedValue(readFixture().map((r) => (r.riskId === 'r-1' ? { ...r, status: 'closed', rev: 4 } : r)))
    await snackButton(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(dt.read).toHaveBeenCalledWith('m-1')
    expect(dt.setStatus).toHaveBeenLastCalledWith('r-1', 'open', 4)
    expect(w.find('.snack').text()).toContain('Risk R-001 reopened.')
  })

  it("says a failed read of the risk's model as a failure, not as gone", async () => {
    dt.setStatus.mockResolvedValue(true)
    const w = await closeLinked('r-1')
    dt.readAll.mockResolvedValue({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-2') })
    filterBar(w).vm.$emit('update:modelIds', ['m-2'])
    await flushPromises()
    dt.read.mockRejectedValue(coded('NETWORK'))
    dt.setStatus.mockClear()
    await snackButton(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(dt.setStatus).not.toHaveBeenCalled()
    expect(w.find('.snack').text()).not.toContain('no longer exists')
    expect(w.find('.snack').text()).toContain("Couldn't")
  })

  it('gives each message a snackbar of its own, so a later Undo gets the full timeout', async () => {
    dt.setStatus.mockResolvedValue(true)
    const w = await closeLinked('r-1')
    const first = w.find('.snack').attributes('data-mount')
    await w.find('.risks-row[data-risk-row="r-2"]').trigger('click')
    await w.find('.detail[data-risk="r-2"] .close').trigger('click')
    await flushPromises()
    expect(w.find('.snack').text()).toContain('Risk R-002 closed.')
    expect(w.find('.snack').attributes('data-mount')).not.toBe(first)
    dt.setStatus.mockClear()
    await snackButton(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(dt.setStatus).toHaveBeenCalledWith('r-2', 'open', 1)
  })

  it('shows the failure when the Undo write fails', async () => {
    dt.setStatus.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    dt.readAll.mockResolvedValueOnce(allFixture()).mockResolvedValue(withRow('r-1', { status: 'closed', rev: 4 }))
    const w = await closeLinked('r-1')
    await snackButton(w, 'Undo')!.trigger('click')
    await flushPromises()
    expect(w.find('.snack').text()).toContain('This risk was changed elsewhere.')
    expect(snackButton(w, 'Reload')).toBeDefined()
    expect(snackButton(w, 'Undo')).toBeUndefined()
  })

  it('says a risk was deleted, with no Undo', async () => {
    dt.delete.mockResolvedValue(true)
    nav.route.query = { risk: 'r-1' }
    const w = await mountPage()
    await w.find('.detail .del').trigger('click')
    await w.find('.confirm .yes').trigger('click')
    await flushPromises()
    expect(w.find('.snack').text()).toContain('Risk R-001 deleted.')
    expect(w.findAll('.snack button')).toHaveLength(0)
  })
})
