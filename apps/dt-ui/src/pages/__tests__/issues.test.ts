// @vitest-environment happy-dom
/**
 * The Issues page with its own table, rows, bands and dialogs: load states, filters and what they hide, the expanded
 * row, status changes with Undo, notes, links, ticked rows, deep links and where focus goes. dt-core's client is
 * mocked; the issues it answers with change as the server's would.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, reactive } from 'vue'
import { createVuetify } from 'vuetify'
import type { IssueEntry, IssueRecord, IssueStatusChange } from '@dethernety/dt-core'
import { vuetifyStubs } from '@/components/Issues/__tests__/issueStubs'
import { FLAW } from '@/utils/issues/__tests__/issueClassFixtures'
import { ME, OTHER, accepted, detail, entry, issue, link } from '@/utils/issues/__tests__/issueFixtures'
import { DEFAULT_ISSUE_FILTERS, type IssueFilters } from '@/utils/issues/issueFilters'

const dt = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  setStatus: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  addNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  closeAsDuplicates: vi.fn(),
  delete: vi.fn(),
  classes: vi.fn(),
}))
vi.mock('@dethernety/dt-core', async (original) => ({
  ...(await original<typeof import('@dethernety/dt-core')>()),
  DtIssues: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
const nav = vi.hoisted(() => ({
  route: { path: '/issues', query: {} as Record<string, string> },
  router: { push: vi.fn(), replace: vi.fn() },
}))
vi.mock('vue-router', () => ({ useRoute: () => nav.route, useRouter: () => nav.router }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ user: { id: 'user-me' } }) }))
vi.mock('@/stores/folderStore', () => ({
  useFolderStore: () => ({ fetchContentIndex: vi.fn().mockResolvedValue({ models: [{ id: 'm-1', name: 'Shop' }, { id: 'm-2', name: 'Billing' }], controls: [] }) }),
}))

import IssuesPage from '../issues.vue'
import { useIssueEditorStore } from '@/stores/issueEditorStore'
import { useIssuesStore } from '@/stores/issuesStore'

const stubs = {
  ...vuetifyStubs,
  'IssueFilterBar': { name: 'IssueFilterBar', props: ['filters', 'groupBy', 'items', 'counts', 'loading', 'clearLabel', 'clearShown'], template: '<div class="fb" />' },
  'ConfirmDeleteDialog': {
    name: 'ConfirmDeleteDialog',
    props: ['show', 'title', 'message', 'confirmLabel'],
    emits: ['delete:confirmed', 'delete:canceled'],
    template:
      '<div><div v-if="show" class="confirm">{{ title }} {{ message }}<button class="yes" @click="$emit(\'delete:confirmed\')">yes</button>' +
      '<button class="cancel" @click="$emit(\'delete:canceled\')">no</button></div></div>',
  },
  'v-snackbar': { props: ['modelValue'], template: '<div v-if="modelValue" class="snack"><slot /><slot name="actions" /></div>' },
}

const vuetify = createVuetify()
const coded = (code: string) => Object.assign(new Error('refused'), { code })

/** The issues the server holds, and their logs. */
let held: IssueRecord[] = []
let logs: Record<string, IssueEntry[]> = {}
const put = (id: string, change: Partial<IssueRecord>) => {
  held = held.map((i) => (i.id === id ? { ...i, ...change } : i))
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  nav.route = reactive({ path: '/issues', query: {} })
  held = [
    issue({ id: 'a', name: 'Alpha', severity: 'critical', links: [link(), link({ targetId: 'x-2', name: 'Weak cipher' })] }),
    issue({ id: 'b', name: 'Beta', severity: 'high', status: 'on_hold', statusNote: 'Waiting for Ann', models: [{ id: 'm-2', name: 'Billing' }] }),
    issue({ id: 'c', name: 'Gamma', severity: 'low', links: [link({ targetId: 'x-3', state: 'gone' })] }),
    issue({ id: 'd', name: 'Delta', status: 'closed', closeReason: 'wont_do', statusNote: 'Too costly', closedBy: OTHER, closedAt: '2026-12-05T10:00:00.000Z' }),
  ]
  logs = {}
  dt.classes.mockResolvedValue([])
  dt.list.mockImplementation(async () => ({ issues: held, truncated: false, limit: 2000 }))
  dt.detail.mockImplementation(async (id: string) => {
    const found = held.find((i) => i.id === id)
    return found ? detail(found, { entries: logs[id] ?? [entry()], duplicates: held.filter((i) => i.duplicateOf?.id === id).map(({ id: d, name }) => ({ id: d, name })) }) : null
  })
  dt.setStatus.mockImplementation(async (id: string, rev: number, change: IssueStatusChange) => {
    const now = held.find((i) => i.id === id)
    if (!now || now.rev !== rev) return false
    put(id, {
      status: change.status,
      closeReason: change.closeReason ?? null,
      statusNote: change.note ?? null,
      closedBy: change.status === 'closed' ? ME : null,
      closedAt: change.status === 'closed' ? '2026-12-20T10:00:00.000Z' : null,
      rev: rev + 1,
      updatedAt: '2026-12-20T10:00:00.000Z',
    })
    return true
  })
})

const mountPage = async () => {
  const w = mount(IssuesPage, { attachTo: document.body, global: { plugins: [vuetify], stubs } })
  await flushPromises()
  return w
}
type W = Awaited<ReturnType<typeof mountPage>>
const filterBar = (w: W) => w.findComponent({ name: 'IssueFilterBar' })
const setFilters = async (w: W, change: Partial<IssueFilters>) => {
  filterBar(w).vm.$emit('update:filters', { ...filterBar(w).props('filters'), ...change })
  await flushPromises()
}
const names = (w: W) => w.findAll('.issues-name').map((n) => n.text())
const row = (w: W, id: string) => w.find(`.issues-row[data-issue="${id}"]`)
const open = async (w: W, id: string) => {
  await row(w, id).find('.issues-name').trigger('click')
  await flushPromises()
  return w.find(`.issues-detail-row[data-issue="${id}"]`)
}
const click = async (w: W, selector: string) => {
  const button = w.find(selector)
  ;(button.element as HTMLElement).focus()
  await button.trigger('click')
  await flushPromises()
}
const tick = (w: W, id: string) => row(w, id).find('input[type="checkbox"]').setValue(true)
const snack = (w: W) => (w.find('.snack').exists() ? w.find('.snack').text() : null)
const focusedRow = () => document.activeElement?.closest<HTMLElement>('[data-issue]')?.dataset.issue ?? null

describe('the Issues page: states', () => {
  it('shows skeletons while the first read runs', async () => {
    dt.list.mockReturnValue(new Promise(() => {}))
    expect((await mountPage()).find('.issues-loading').exists()).toBe(true)
  })

  it('shows the lock when issues cannot be read', async () => {
    dt.list.mockRejectedValue(coded('FORBIDDEN'))
    expect((await mountPage()).find('.issues-forbidden').text()).toContain("You don't have access to issues.")
  })

  it('offers Try again after a failed read', async () => {
    dt.list.mockRejectedValueOnce(coded('NETWORK'))
    const w = await mountPage()
    expect(w.find('.issues-failed').text()).toContain("Couldn't load issues.")
    await click(w, '.issues-failed button')
    expect(names(w)).toHaveLength(3)
  })

  it('says when there are no issues, and offers a new one', async () => {
    held = []
    const w = await mountPage()
    expect(w.find('.issues-empty').text()).toContain('No issues yet.')
    await click(w, '.issues-empty button')
    expect(useIssueEditorStore().args).toEqual({ mode: 'new', model: null })
  })

  it('says when no issue matches, and when every issue is closed offers them all', async () => {
    const w = await mountPage()
    await setFilters(w, { owners: ['Nobody'] })
    expect(w.find('.issues-filtered-empty').text()).toContain('No issues match these filters.')
    held = held.filter((i) => i.id === 'd')
    const closedOnly = await mountPage()
    expect(closedOnly.find('.issues-filtered-empty').text()).toContain('No unfinished issues.')
    await click(closedOnly, '.issues-filtered-empty button')
    expect(names(closedOnly)).toEqual(['Delta'])
  })

  it('keeps the rows through a failed refresh and says so; says when the list was cut', async () => {
    dt.list.mockResolvedValueOnce({ issues: held, truncated: true, limit: 4 })
    const w = await mountPage()
    expect(w.find('.issues-truncated').text()).toContain('Search and filters cover only the listed ones.')
    dt.list.mockRejectedValueOnce(coded('NETWORK'))
    filterBar(w).vm.$emit('refresh')
    await flushPromises()
    expect(names(w)).toHaveLength(3)
    expect(w.find('.issues-refresh-failed').exists()).toBe(true)
  })
})

describe('the Issues page: after the issue dialog', () => {
  const askForNew = async (w: W) => {
    filterBar(w).vm.$emit('new-issue')
    await flushPromises()
  }

  it('shows a new issue, also when the filters would hide it, and says so', async () => {
    const w = await mountPage()
    await setFilters(w, { owners: ['Nobody'] })
    await askForNew(w)
    held = [...held, issue({ id: 'n', name: 'New one' })]
    useIssueEditorStore().close({ done: 'created', issueId: 'n', name: 'New one' })
    await flushPromises()
    expect(w.find('.issues-detail-row[data-issue="n"]').exists()).toBe(true)
    expect(snack(w)).toContain('"New one" created. Filters changed to show this issue.')
    expect(focusedRow()).toBe('n')
  })

  it('leaves the filters alone when they show the new issue', async () => {
    const w = await mountPage()
    await askForNew(w)
    held = [...held, issue({ id: 'n', name: 'New one' })]
    useIssueEditorStore().close({ done: 'created', issueId: 'n', name: 'New one' })
    await flushPromises()
    expect(names(w)).toContain('New one')
    expect(snack(w)).toBe('"New one" created.')
  })

  it('says an edit was saved, and nothing after a cancel', async () => {
    const w = await mountPage()
    const row = await open(w, 'a')
    await row.find('.issue-edit').trigger('click')
    expect(useIssueEditorStore().args).toEqual({ mode: 'edit', issueId: 'a' })
    useIssueEditorStore().close()
    await flushPromises()
    expect(snack(w)).toBeNull()
    await row.find('.issue-edit').trigger('click')
    useIssueEditorStore().close({ done: 'saved', issueId: 'a', name: 'Alpha' })
    await flushPromises()
    expect(snack(w)).toBe('"Alpha" saved.')
  })
})

describe('the Issues page: the list', () => {
  it('starts with the unfinished issues, most severe first, and says how many are hidden', async () => {
    const w = await mountPage()
    expect(names(w)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(w.find('.issues-hidden').text()).toContain('1 hidden by filters.')
    await click(w, '.issues-show-all')
    expect(names(w)).toHaveLength(4)
  })

  it('shows the class and the last change under the name, the status with its reason, and the links', async () => {
    const w = await mountPage()
    await setFilters(w, { status: 'all' })
    expect(row(w, 'a').find('.issues-meta').text()).toMatch(/^Vulnerability ·\s+changed .+/)
    expect(row(w, 'd').find('.issues-status').text().replace(/\u00a0/g, ' ')).toBe("Closed · Won't do")
    expect(row(w, 'c').find('.issues-links').text()).toBe('1 exposure (gone)')
  })

  it('hides the Model column when the list holds one model or is grouped by it', async () => {
    const w = await mountPage()
    expect(w.find('.issues-th-model').exists()).toBe(true)
    await setFilters(w, { models: ['m-1'] })
    expect(w.find('.issues-th-model').exists()).toBe(false)
    await setFilters(w, { models: [] })
    filterBar(w).vm.$emit('update:groupBy', 'model')
    await nextTick()
    expect(w.find('.issues-th-model').exists()).toBe(false)
    expect(w.findAll('.issues-group-name').map((g) => g.text())).toEqual(['Billing', 'Shop'])
  })

  it('sorts by a heading, turns it round, and says so', async () => {
    const w = await mountPage()
    await w.find('.issues-th-name button').trigger('click')
    expect(names(w)).toEqual(['Alpha', 'Beta', 'Gamma'])
    await w.find('.issues-th-name button').trigger('click')
    expect(names(w)).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(w.find('.issues-th-name').attributes('aria-sort')).toBe('descending')
  })

  it('opens a new issue on the one model the list is filtered by', async () => {
    const w = await mountPage()
    await setFilters(w, { models: ['m-2'] })
    filterBar(w).vm.$emit('new-issue')
    expect(useIssueEditorStore().args).toEqual({ mode: 'new', model: { id: 'm-2', name: 'Billing' } })
  })
})

describe('the Issues page: a long list', () => {
  const id = (n: number) => `i-${String(n).padStart(3, '0')}`
  const more = (w: W) => (w.find('.issues-more').exists() ? w.find('.issues-more-count').text() : null)

  beforeEach(() => {
    // Rated the same and changed at the same time, they sort by their id.
    held = Array.from({ length: 450 }, (_, n) => issue({ id: id(n), name: `Issue ${id(n)}`, severity: n < 300 ? 'high' : 'low' }))
  })

  it('draws 200 rows, then 200 more each time, with focus on the first new one', async () => {
    const w = await mountPage()
    expect(names(w)).toHaveLength(200)
    expect(more(w)).toBe('Showing 200 of 450')
    await click(w, '.issues-show-more')
    expect(names(w)).toHaveLength(400)
    expect(focusedRow()).toBe(id(200))
    await click(w, '.issues-show-more')
    expect(names(w)).toHaveLength(450)
    expect(more(w)).toBeNull()
    expect(focusedRow()).toBe(id(400))
  })

  it('goes back to 200 when a filter, the search, the order or the grouping changes', async () => {
    const w = await mountPage()
    const changes = [
      () => setFilters(w, { search: 'issue' }),
      () => setFilters(w, { models: ['m-1'] }),
      () => click(w, '.issues-th-name .issues-sort'),
      () => filterBar(w).vm.$emit('update:groupBy', 'severity'),
    ]
    for (const change of changes) {
      await click(w, '.issues-show-more')
      expect(names(w)).toHaveLength(400)
      await change()
      await flushPromises()
      expect(names(w)).toHaveLength(200)
    }
  })

  it('counts all rows of a group; folding one makes room for the next', async () => {
    const w = await mountPage()
    filterBar(w).vm.$emit('update:groupBy', 'severity')
    await flushPromises()
    expect(w.findAll('.issues-group-count').map((c) => c.text())).toEqual(['300', '150'])
    expect(filterBar(w).props('counts').severities.low).toBe(150)
    await w.find('.issues-caret').trigger('click')
    expect(names(w)).toHaveLength(150)
    expect(more(w)).toBeNull()
  })

  it('draws a linked issue wherever it sorts, also after its row is closed', async () => {
    nav.route.query = { issue: id(440) }
    const w = await mountPage()
    expect(names(w)).toHaveLength(201)
    expect(names(w).at(-1)).toBe(`Issue ${id(440)}`)
    expect(w.find(`.issues-detail-row[data-issue="${id(440)}"]`).exists()).toBe(true)
    expect(focusedRow()).toBe(id(440))
    await click(w, `.issues-row[data-issue="${id(440)}"] .issues-name`)
    expect(w.find('.issues-detail-row').exists()).toBe(false)
    expect(focusedRow()).toBe(id(440))
  })

  it('draws a new issue wherever it sorts, also when the filters change for it', async () => {
    const w = await mountPage()
    await setFilters(w, { owners: ['Nobody'] })
    filterBar(w).vm.$emit('new-issue')
    await flushPromises()
    held = [...held, issue({ id: 'n', name: 'New one' })]
    useIssueEditorStore().close({ done: 'created', issueId: 'n', name: 'New one' })
    await flushPromises()
    expect(names(w)).toHaveLength(201)
    expect(focusedRow()).toBe('n')
  })

  it('keeps the tick of a row that is not drawn any more', async () => {
    const w = await mountPage()
    await click(w, '.issues-show-more')
    await tick(w, id(300))
    await click(w, '.issues-th-name .issues-sort')
    expect(row(w, id(300)).exists()).toBe(false)
    expect(w.find('.issues-selection-count').text()).toBe('1 selected')
  })
})

describe('the Issues page: an expanded issue', () => {
  it('names the class fields as the class does, and by their keys until it is read or when it cannot be', async () => {
    held = [issue({ id: 'a', attributes: { flawType: 'trust', oldKey: 'x' }, issueClass: { id: FLAW.id, name: FLAW.name } })]
    const flaw = { ...FLAW, template: FLAW.template!.replace('"Flaw type"', '"Kind of flaw"') }
    const labels = (w: W) => w.findAll('.issue-fields dt').map((d) => d.text()).slice(0, 2)
    let answer: (classes: unknown[]) => void = () => {}
    dt.classes.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    const w = await mountPage()
    await open(w, 'a')
    expect(labels(w)).toEqual(['Flaw type', 'Old key'])
    answer([flaw])
    await flushPromises()
    expect(labels(w)).toEqual(['Kind of flaw', 'Old key'])
    w.unmount()
    setActivePinia(createPinia())
    dt.classes.mockRejectedValue(coded('NETWORK'))
    const failed = await mountPage()
    await open(failed, 'a')
    expect(labels(failed)).toEqual(['Flaw type', 'Old key'])
  })

  it('starts with why it is on hold, by whom, with the note', async () => {
    logs.b = [entry({ id: 'e-2', kind: 'status', from: 'open', to: 'on_hold', by: OTHER, at: '2026-12-03T10:00:00.000Z' }), entry()]
    const w = await mountPage()
    const standing = (await open(w, 'b')).find('.issue-standing').text()
    expect(standing).toMatch(/^Put on hold by user-oth… on /)
    expect(standing).toContain('Waiting for Ann')
  })

  it('starts with how it was closed, and links to the issue it duplicates', async () => {
    put('d', { closeReason: 'duplicate', statusNote: null, duplicateOf: { id: 'a', name: 'Alpha' } })
    const w = await mountPage()
    await setFilters(w, { status: 'all' })
    const shown = await open(w, 'd')
    expect(shown.find('.issue-standing').text()).toMatch(/^Closed as a duplicate by user-oth… on /)
    await click(w, '.issue-duplicate-of .issue-ref')
    expect(focusedRow()).toBe('a')
    expect(w.find('.issue-duplicates').text()).toContain('Delta')
  })

  it('names a deleted original without a link to it', async () => {
    put('d', { closeReason: 'duplicate', duplicateOf: { id: null, name: 'Alpha' } })
    const w = await mountPage()
    await setFilters(w, { status: 'all' })
    const shown = await open(w, 'd')
    expect(shown.find('.issue-duplicate-of').text()).toContain('Alpha (deleted)')
    expect(shown.find('.issue-duplicate-of button').exists()).toBe(false)
  })

  it('opens Edit through the editor store', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-edit')
    expect(useIssueEditorStore().args).toEqual({ mode: 'edit', issueId: 'a' })
  })

  it('takes away a row whose issue was deleted meanwhile, and says so', async () => {
    const w = await mountPage()
    held = held.filter((i) => i.id !== 'a')
    await open(w, 'a')
    expect(names(w)).toEqual(['Beta', 'Gamma'])
    expect(snack(w)).toBe('That issue no longer exists.')
  })
})

describe('the Issues page: status', () => {
  it.each([
    ['open', ['.issue-start', '.issue-hold', '.issue-close-fixed']],
    ['in_progress', ['.issue-hold', '.issue-back-to-open', '.issue-close-fixed']],
    ['on_hold', ['.issue-start', '.issue-back-to-open', '.issue-close-fixed']],
    ['closed', ['.issue-reopen']],
  ] as const)('offers a %s issue only the changes that apply', async (status, offered) => {
    put('a', { status, closeReason: status === 'closed' ? 'fixed' : null })
    const w = await mountPage()
    await setFilters(w, { status: 'all' })
    const shown = await open(w, 'a')
    const all = ['.issue-start', '.issue-hold', '.issue-back-to-open', '.issue-close-fixed', '.issue-reopen']
    expect(all.filter((s) => shown.find(s).exists())).toEqual([...offered])
  })

  it('takes an issue on hold back to open, and undoes that with its reason', async () => {
    const w = await mountPage()
    await open(w, 'b')
    await click(w, '.issue-back-to-open')
    expect(snack(w)).toContain('"Beta" is open again.')
    expect(held.find((i) => i.id === 'b')).toMatchObject({ status: 'open', statusNote: null })
    await click(w, '.issues-undo')
    expect(held.find((i) => i.id === 'b')).toMatchObject({ status: 'on_hold', statusNote: 'Waiting for Ann' })
  })

  it('closes as fixed in one click, says what is still live, and undoes it', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-close-fixed')
    expect(dt.setStatus).toHaveBeenCalledWith('a', 1, { status: 'closed', closeReason: 'fixed' })
    expect(snack(w)).toContain('"Alpha" closed as fixed. 2 linked exposures are still live.')
    expect(names(w)).toEqual(['Beta', 'Gamma'])
    await click(w, '.issues-undo')
    expect(dt.setStatus).toHaveBeenLastCalledWith('a', 2, { status: 'open' })
    expect(names(w)).toContain('Alpha')
    expect(snack(w)).toBe('Undone.')
  })

  it('does not mention exposures that are gone or settled', async () => {
    put('a', { links: [accepted('x-1'), link({ targetId: 'x-2', state: 'gone' })] })
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-close-fixed')
    expect(snack(w)).toMatch(/^"Alpha" closed as fixed\.\s*Undo$/)
  })

  it('restores the status and its note on Undo', async () => {
    const w = await mountPage()
    await open(w, 'b')
    await click(w, '.issue-start')
    expect(held.find((i) => i.id === 'b')).toMatchObject({ status: 'in_progress', statusNote: null })
    await click(w, '.issues-undo')
    expect(held.find((i) => i.id === 'b')).toMatchObject({ status: 'on_hold', statusNote: 'Waiting for Ann' })
  })

  it('does not undo over what someone else did since', async () => {
    const w = await mountPage()
    await open(w, 'b')
    await click(w, '.issue-start')
    put('b', { status: 'open', rev: 3 })
    await click(w, '.issues-undo')
    expect(held.find((i) => i.id === 'b')!.status).toBe('open')
    expect(snack(w)).toContain('Someone else changed this issue.')
  })

  it('puts on hold with or without a reason', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-hold')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Why is it on hold? (optional)')
    await w.find('.issue-reason').trigger('submit')
    await flushPromises()
    expect(dt.setStatus).toHaveBeenCalledWith('a', 1, { status: 'on_hold' })
    expect(w.find('.issues-undo').exists()).toBe(true)
  })

  it('asks why it won\'t be done, and says that this accepts no risk', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-close-wont-do')
    expect(w.find('.issue-reason').text()).toContain('This does not accept the risk. Record that on the exposure or the risk.')
    await w.find('.issue-reason textarea').setValue('  ')
    await w.find('.issue-reason').trigger('submit')
    expect(dt.setStatus).not.toHaveBeenCalled()
    await w.find('.issue-reason textarea').setValue('Too costly')
    await w.find('.issue-reason').trigger('submit')
    await flushPromises()
    expect(dt.setStatus).toHaveBeenCalledWith('a', 1, { status: 'closed', closeReason: 'wont_do', note: 'Too costly' })
    expect(w.find('.issues-undo').exists()).toBe(true)
  })

  it('leaves the reason on Esc, focus back on its button', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-hold')
    await w.find('.issue-reason textarea').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(w.find('.issue-reason').exists()).toBe(false)
    expect(document.activeElement?.classList.contains('issue-hold')).toBe(true)
  })

  it('reopens without an Undo', async () => {
    const w = await mountPage()
    await setFilters(w, { status: 'all' })
    await open(w, 'd')
    await click(w, '.issue-reopen')
    expect(snack(w)).toBe('"Delta" reopened.')
  })

  it('shows the latest version after a stale change', async () => {
    const w = await mountPage()
    await open(w, 'a')
    put('a', { name: 'Alpha renamed', rev: 7 })
    await click(w, '.issue-close-fixed')
    expect(snack(w)).toContain('Someone else changed this issue.')
    expect(names(w)).toContain('Alpha renamed')
  })
})

describe('the Issues page: the log', () => {
  const mine = entry({ id: 'n-1', kind: 'note', text: 'Mine', by: ME })
  const theirs = entry({ id: 'n-2', kind: 'note', text: 'Theirs', by: OTHER })

  it('offers Edit and Delete on the user\'s own notes only', async () => {
    logs.a = [theirs, mine, entry()]
    const w = await mountPage()
    const shown = await open(w, 'a')
    const owned = shown.findAll('.issue-entry').filter((e) => e.find('.issue-note-edit').exists())
    expect(owned.map((e) => e.attributes('data-entry'))).toEqual(['n-1'])
    expect(shown.findAll('.issue-note-delete')).toHaveLength(1)
  })

  it('adds a note, and keeps the text when that fails', async () => {
    dt.addNote.mockRejectedValueOnce(coded('NETWORK')).mockResolvedValueOnce('n-9')
    const w = await mountPage()
    await open(w, 'a')
    const field = w.find('.issue-note-add textarea')
    await field.setValue('Ask Ann')
    await w.find('.issue-note-add').trigger('submit')
    await flushPromises()
    expect((field.element as HTMLTextAreaElement).value).toBe('Ask Ann')
    expect(snack(w)).toContain("Couldn't save.")
    await w.find('.issue-note-add').trigger('submit')
    await flushPromises()
    expect(dt.addNote).toHaveBeenLastCalledWith('a', 'Ask Ann')
    expect((field.element as HTMLTextAreaElement).value).toBe('')
  })

  it('edits a note in place, and deletes it after asking', async () => {
    logs.a = [mine]
    dt.updateNote.mockResolvedValue(true)
    dt.deleteNote.mockResolvedValue(true)
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-note-edit')
    const form = w.find('.issue-entry .issue-text-form')
    expect((form.find('textarea').element as HTMLTextAreaElement).value).toBe('Mine')
    await form.find('textarea').setValue('Mine, corrected')
    await form.trigger('submit')
    await flushPromises()
    expect(dt.updateNote).toHaveBeenCalledWith('a', 'n-1', 'Mine, corrected')
    await click(w, '.issue-note-delete')
    expect(dt.deleteNote).not.toHaveBeenCalled()
    await click(w, '.confirm .yes')
    expect(dt.deleteNote).toHaveBeenCalledWith('a', 'n-1')
  })

  it('pages a log of more than ten entries, and keeps the focus on an arrow that works', async () => {
    logs.a = Array.from({ length: 12 }, (_, i) => entry({ id: `e-${i}` }))
    const w = await mountPage()
    const shown = await open(w, 'a')
    expect(shown.findAll('.issue-entry')).toHaveLength(10)
    expect(w.find('.table-pager-range').text()).toBe('1–10 of 12')
    const next = w.find('.issue-log ~ .table-pager [aria-label="Next page"]')
    ;(next.element as HTMLElement).focus()
    await next.trigger('click')
    await flushPromises()
    expect(w.findAll('.issue-entry').map((e) => e.attributes('data-entry'))).toEqual(['e-10', 'e-11'])
    expect(w.find('.table-pager-range').text()).toBe('11–12 of 12')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Previous page')
  })

  it('has no pager for ten entries', async () => {
    logs.a = Array.from({ length: 10 }, (_, i) => entry({ id: `e-${i}` }))
    const w = await mountPage()
    await open(w, 'a')
    expect(w.findAll('.issue-entry')).toHaveLength(10)
    expect(w.find('.table-pager').exists()).toBe(false)
  })

  it('goes back to the first page with a new note', async () => {
    logs.a = Array.from({ length: 12 }, (_, i) => entry({ id: `e-${i}` }))
    dt.addNote.mockResolvedValueOnce('n-9')
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.table-pager [aria-label="Next page"]')
    await w.find('.issue-note-add textarea').setValue('Ask Ann')
    await w.find('.issue-note-add').trigger('submit')
    await flushPromises()
    expect(w.find('.table-pager-range').text()).toMatch(/^1–10 of/)
  })
})

describe('the Issues page: links', () => {
  it('opens a link in its model, and unlinks after asking', async () => {
    dt.unlink.mockResolvedValue(true)
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-link-open')
    expect(nav.router.push).toHaveBeenCalledWith({ path: '/dataflow', query: { id: 'm-1', element: 'c-1', tab: 'exposures' } })
    await click(w, '.issue-link-unlink')
    expect(w.find('.confirm').text()).toContain('Remove the link to "Open port"?')
    await click(w, '.confirm .yes')
    expect(dt.unlink).toHaveBeenCalledWith('a', 'l-x-1')
  })

  it('links a model it is not linked to yet', async () => {
    put('a', { links: [link({ kind: 'model', targetId: 'm-1', name: 'Shop' })] })
    dt.link.mockResolvedValue(true)
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-link-model')
    const field = w.findComponent({ name: 'VAutocomplete' })
    expect(field.props('items')).toEqual([{ value: 'm-2', title: 'Billing' }])
    field.vm.$emit('update:modelValue', 'm-2')
    await nextTick()
    await w.find('.link-model-form').trigger('submit')
    await flushPromises()
    expect(dt.link).toHaveBeenCalledWith('a', ['m-2'])
    expect(w.find('.link-model-form').exists()).toBe(false)
  })

  it('leaves Esc to the open list of models, then closes the form with it', async () => {
    put('a', {})
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-link-model')
    const field = w.find('.link-model-field')
    field.element.classList.add('v-autocomplete--active-menu')
    await field.trigger('keydown', { key: 'Escape' })
    expect(w.find('.link-model-form').exists()).toBe(true)
    field.element.classList.remove('v-autocomplete--active-menu')
    await field.trigger('keydown', { key: 'Escape' })
    expect(w.find('.link-model-form').exists()).toBe(false)
  })
})

describe('the Issues page: deleting', () => {
  it('asks first, then takes the row away; focus moves to the next one', async () => {
    dt.delete.mockImplementation(async (id: string) => {
      held = held.filter((i) => i.id !== id)
      return true
    })
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-delete')
    expect(w.find('.confirm').text()).toContain('Delete "Alpha" with its links and its log?')
    await click(w, '.confirm .yes')
    expect(dt.delete).toHaveBeenCalledWith('a', 1)
    expect(names(w)).toEqual(['Beta', 'Gamma'])
    expect(snack(w)).toBe('"Alpha" deleted.')
    expect(focusedRow()).toBe('b')
  })

  it('does nothing on Cancel, focus back on Delete', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-delete')
    await click(w, '.confirm .cancel')
    expect(dt.delete).not.toHaveBeenCalled()
    expect(document.activeElement?.classList.contains('issue-delete')).toBe(true)
  })
})

describe('the Issues page: ticked rows', () => {
  it('ticks without expanding, under a name of its own, and announces the count', async () => {
    const w = await mountPage()
    expect(row(w, 'a').find('input').attributes('aria-label')).toBe('Select Alpha')
    await row(w, 'a').find('.issues-select').trigger('click')
    await tick(w, 'a')
    expect(w.find('.issues-detail-row').exists()).toBe(false)
    expect(w.find('.issues-box > [role="status"]').text()).toBe('1 selected')
    // The notes stay beside it.
    expect(w.find('.issues-hidden').exists()).toBe(true)
  })

  it('unticks a row that a filter hides', async () => {
    const w = await mountPage()
    await tick(w, 'a')
    await tick(w, 'b')
    await setFilters(w, { severities: ['high'] })
    await setFilters(w, { severities: [] })
    expect(w.find('.issues-selection-count').text()).toBe('1 selected')
    expect((row(w, 'a').find('input').element as HTMLInputElement).checked).toBe(false)
  })

  it('closes the ticked ones as fixed, leaves closed ones alone, and undoes them together', async () => {
    const w = await mountPage()
    await setFilters(w, { status: 'all' })
    for (const id of ['a', 'c', 'd']) await tick(w, id)
    await click(w, '.issues-close-fixed')
    expect(dt.setStatus.mock.calls.map(([id]) => id)).toEqual(['a', 'c'])
    expect(snack(w)).toContain('2 issues closed as fixed. 2 linked exposures are still live.')
    await click(w, '.issues-undo')
    expect(held.map((i) => i.status)).toEqual(['open', 'on_hold', 'open', 'closed'])
  })

  it('says how many could not be closed, and keeps those ticked', async () => {
    const w = await mountPage()
    await tick(w, 'a')
    await tick(w, 'c')
    put('c', { rev: 9 })
    await click(w, '.issues-close-fixed')
    expect(snack(w)).toContain("1 issue couldn't be closed: Someone else changed this issue.")
    expect(w.find('.issues-selection-count').text()).toBe('1 selected')
  })

  it('clears the selection, and does not lose focus', async () => {
    const w = await mountPage()
    await tick(w, 'b')
    expect(w.find('.issues-close-duplicates').attributes('disabled')).toBeDefined()
    await click(w, '.issues-clear-selection')
    expect(w.find('.issues-selection').exists()).toBe(false)
    expect(document.activeElement).not.toBe(document.body)
  })

  it('closes them as duplicates of the chosen one, without an Undo', async () => {
    dt.closeAsDuplicates.mockImplementation(async (survivor: string, others: { id: string }[]) => {
      for (const { id } of others) put(id, { status: 'closed', closeReason: 'duplicate', duplicateOf: { id: survivor, name: 'Beta' }, rev: 2 })
      return true
    })
    const w = await mountPage()
    for (const id of ['a', 'b', 'c']) await tick(w, id)
    await click(w, '.issues-close-duplicates')
    await w.find('input[type="radio"][value="b"]').setValue(true)
    await click(w, '.duplicates-confirm')
    expect(dt.closeAsDuplicates).toHaveBeenCalledWith('b', [{ id: 'a', expectedRev: 1 }, { id: 'c', expectedRev: 1 }])
    expect(snack(w)).toBe('2 issues closed as duplicates of "Beta".')
    expect(names(w)).toEqual(['Beta'])
    expect(focusedRow()).toBe('b')
  })

  it('keeps the duplicates dialog open with the reason when it was refused', async () => {
    dt.closeAsDuplicates.mockRejectedValue(coded('ISSUE_DUPLICATE_INVALID'))
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-close-duplicate')
    expect(w.text()).toContain('Which issue is "Alpha" a duplicate of?')
    await w.find('input[type="radio"][value="b"]').setValue(true)
    await click(w, '.duplicates-confirm')
    expect(dt.closeAsDuplicates).toHaveBeenCalledWith('b', [{ id: 'a', expectedRev: 1 }])
    expect(w.find('.duplicates-error').text()).toContain("These can't be closed as duplicates.")
  })
})

describe('the Issues page: deep links', () => {
  it('opens ?issue= and drops it from the address', async () => {
    nav.route.query = { issue: 'c', other: 'kept' }
    const w = await mountPage()
    expect(w.find('.issues-detail-row').attributes('data-issue')).toBe('c')
    expect(focusedRow()).toBe('c')
    expect(nav.router.replace).toHaveBeenCalledWith({ query: { other: 'kept' } })
    expect(snack(w)).toBeNull()
  })

  it('widens the filters that hide it, and says so', async () => {
    nav.route.query = { issue: 'd' }
    const w = await mountPage()
    expect(filterBar(w).props('filters')).toEqual({ ...DEFAULT_ISSUE_FILTERS, status: 'all' })
    expect(w.find('.issues-detail-row').attributes('data-issue')).toBe('d')
    expect(snack(w)).toBe('Filters changed to show this issue.')
  })

  it('opens an issue that the cut list does not hold', async () => {
    dt.list.mockResolvedValue({ issues: held.slice(1), truncated: true, limit: 3 })
    nav.route.query = { issue: 'a' }
    const w = await mountPage()
    expect(w.find('.issues-detail-row').attributes('data-issue')).toBe('a')
  })

  it('says when the issue no longer exists', async () => {
    nav.route.query = { issue: 'nope' }
    const w = await mountPage()
    expect(snack(w)).toBe('That issue no longer exists.')
    expect(names(w)).toHaveLength(3)
  })

  it('filters by ?severity=, also when the page is open already', async () => {
    const w = await mountPage()
    nav.route.query = { severity: 'high' }
    await flushPromises()
    expect(names(w)).toEqual(['Beta'])
  })

  it('filters by ?model=: the unfinished issues on it', async () => {
    nav.route.query = { model: 'm-1' }
    const w = await mountPage()
    expect(names(w)).toEqual(['Alpha', 'Gamma'])
    expect(nav.router.replace).toHaveBeenCalledWith({ query: {} })
    nav.route.query = { model: 'm-1', severity: 'low' }
    await flushPromises()
    expect(names(w)).toEqual(['Gamma'])
  })
})

describe('the Issues page: text typed and not saved', () => {
  const valueOf = (w: W, selector: string) => (w.find(selector).element as HTMLTextAreaElement).value

  it('keeps a new note when its row is closed and opened again', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await w.find('.issue-note-add textarea').setValue('Half a thought')
    await row(w, 'a').find('.issues-name').trigger('click')
    expect(w.find('.issues-detail-row').exists()).toBe(false)
    await open(w, 'a')
    expect(valueOf(w, '.issue-note-add textarea')).toBe('Half a thought')
  })

  it.each([['.issue-hold'], ['.issue-close-wont-do']])('keeps the reason of %s on Esc, and lets go of it on Cancel', async (button) => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, button)
    await w.find('.issue-reason textarea').setValue('Because')
    await w.find('.issue-reason textarea').trigger('keydown', { key: 'Escape' })
    await click(w, button)
    expect(valueOf(w, '.issue-reason textarea')).toBe('Because')
    await click(w, '.issue-text-form-cancel')
    await click(w, button)
    expect(valueOf(w, '.issue-reason textarea')).toBe('')
  })

  it('keeps a changed note on Esc, and shows the saved one again after Cancel', async () => {
    logs.a = [entry({ id: 'n-1', kind: 'note', text: 'Mine', by: ME })]
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-note-edit')
    await w.find('.issue-entry textarea').setValue('Changed')
    await w.find('.issue-entry textarea').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    await click(w, '.issue-note-edit')
    expect(valueOf(w, '.issue-entry textarea')).toBe('Changed')
    await click(w, '.issue-text-form-cancel')
    await click(w, '.issue-note-edit')
    expect(valueOf(w, '.issue-entry textarea')).toBe('Mine')
  })

  it('says that an unsent note is kept when the change takes its row off the list, and only then', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await w.find('.issue-note-add textarea').setValue('Half a thought')
    await click(w, '.issue-start')
    expect(snack(w)).not.toContain('Your note')
    await click(w, '.issue-close-fixed')
    expect(snack(w)).toContain('Your note was not added; it is kept with the issue.')
    await setFilters(w, { status: 'all' })
    expect(valueOf(w, '.issue-note-add textarea')).toBe('Half a thought')
  })
})

describe('the Issues page: writes and reads that overlap', () => {
  const deferred = <T>() => {
    let resolve: (v: T) => void = () => {}
    let reject: (e: unknown) => void = () => {}
    const promise = new Promise<T>((a, b) => {
      resolve = a
      reject = b
    })
    return { promise, resolve, reject }
  }

  it('says that a note, or a link, was not saved although its row was closed meanwhile', async () => {
    const note = deferred<string>()
    const linked = deferred<boolean>()
    dt.addNote.mockReturnValueOnce(note.promise)
    dt.link.mockReturnValueOnce(linked.promise)
    const w = await mountPage()
    await open(w, 'a')
    await w.find('.issue-note-add textarea').setValue('Ask Ann')
    await w.find('.issue-note-add').trigger('submit')
    await row(w, 'a').find('.issues-name').trigger('click')
    note.reject(coded('NETWORK'))
    await flushPromises()
    expect(snack(w)).toContain("Couldn't save.")

    await open(w, 'b')
    await click(w, '.issue-link-model')
    w.findComponent({ name: 'VAutocomplete' }).vm.$emit('update:modelValue', 'm-1')
    await nextTick()
    await w.find('.link-model-form').trigger('submit')
    await row(w, 'b').find('.issues-name').trigger('click')
    linked.reject(coded('ISSUE_TARGET_NOT_FOUND'))
    await flushPromises()
    expect(snack(w)).toBe('That no longer exists, so it cannot be linked.')
  })

  it('does nothing on a second click on Undo', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-start')
    const button = w.find('.issues-undo')
    void button.trigger('click')
    void button.trigger('click')
    await flushPromises()
    expect(dt.setStatus).toHaveBeenCalledTimes(2)
    expect(snack(w)).toBe('Undone.')
  })

  it('says how many were undone when some were not, and why', async () => {
    const w = await mountPage()
    await tick(w, 'a')
    await tick(w, 'c')
    await click(w, '.issues-close-fixed')
    put('c', { rev: 9 })
    await click(w, '.issues-undo')
    expect(snack(w)).toBe('1 of 2 undone. Someone else changed this issue. Check the latest version and try again.')
  })

  it('lets go of the log of a linked issue when the page is left during its read', async () => {
    dt.list.mockResolvedValue({ issues: held.slice(1), truncated: true, limit: 3 })
    const slow = deferred<unknown>()
    dt.detail.mockReturnValueOnce(slow.promise)
    nav.route.query = { issue: 'a' }
    const w = await mountPage()
    const store = useIssuesStore()
    expect(store.detailState.has('a')).toBe(true)
    w.unmount()
    slow.resolve(detail(held[0]!))
    await flushPromises()
    expect(store.detailState.size).toBe(0)
    expect(store.details.size).toBe(0)
  })

  it('opens a linked issue after Try again when the first read failed', async () => {
    dt.list.mockRejectedValueOnce(coded('NETWORK'))
    nav.route.query = { issue: 'c' }
    const w = await mountPage()
    expect(w.find('.issues-failed').exists()).toBe(true)
    await click(w, '.issues-failed button')
    expect(w.find('.issues-detail-row').attributes('data-issue')).toBe('c')
  })
})

describe('the Issues page: the day', () => {
  afterEach(() => vi.useRealTimers())

  it('finds what is overdue anew when the page is looked at again the next day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 12) })
    put('a', { dueDate: '2026-12-23' })
    const w = await mountPage()
    expect(row(w, 'a').find('.issues-overdue').exists()).toBe(false)
    vi.setSystemTime(new Date(2026, 11, 24, 8))
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(row(w, 'a').find('.issues-overdue').exists()).toBe(true)
  })
})

describe('the Issues page: ticks and groups', () => {
  it('unticks the rows of a group that is folded', async () => {
    const w = await mountPage()
    filterBar(w).vm.$emit('update:groupBy', 'severity')
    await nextTick()
    await tick(w, 'a')
    await tick(w, 'b')
    await w.find('.issues-caret').trigger('click')
    expect(w.find('.issues-selection-count').text()).toBe('1 selected')
    await w.find('.issues-caret').trigger('click')
    expect((row(w, 'a').find('input').element as HTMLInputElement).checked).toBe(false)
  })

  it('leaves the ticks alone when one issue is closed as a duplicate from its own row', async () => {
    dt.closeAsDuplicates.mockImplementation(async (survivor: string, others: { id: string }[]) => {
      for (const { id } of others) put(id, { status: 'closed', closeReason: 'duplicate', duplicateOf: { id: survivor, name: 'Beta' }, rev: 2 })
      return true
    })
    const w = await mountPage()
    await tick(w, 'c')
    await open(w, 'a')
    await click(w, '.issue-close-duplicate')
    await w.find('input[type="radio"][value="b"]').setValue(true)
    await click(w, '.duplicates-confirm')
    expect(snack(w)).toBe('"Alpha" closed as a duplicate of "Beta".')
    expect((row(w, 'c').find('input').element as HTMLInputElement).checked).toBe(true)
  })
})

describe('the Issues page: long lists of links', () => {
  it('shows ten to a page, those to look at first', async () => {
    const links = Array.from({ length: 12 }, (_, i) => link({ targetId: `x-${i}`, name: `Exposure ${i}` }))
    put('a', { links: [...links.slice(0, 11), accepted('x-11', { name: 'Outdated', needsReview: true })] })
    const w = await mountPage()
    const shown = await open(w, 'a')
    expect(shown.findAll('.issue-link')).toHaveLength(10)
    expect(shown.find('.issue-link-name').text()).toBe('Outdated')
    expect(shown.find('.table-pager-range').text()).toBe('1–10 of 12')
    await click(w, '.table-pager [aria-label="Next page"]')
    expect(w.findAll('.issue-link')).toHaveLength(2)
    expect(focusedRow()).toBe('a')
  })
})

describe('the Issues page: the side panel', () => {
  const KEY = 'dt-ui:issues:spread-open'
  beforeEach(() => globalThis.localStorage.setItem(KEY, 'true'))
  afterEach(() => globalThis.localStorage.removeItem(KEY))
  const pick = (w: W, by: string) => {
    w.findComponent({ name: 'IssueSpreadPanel' }).vm.$emit('update:by', by)
    return nextTick()
  }
  const counts = (w: W) => w.findAll('.issue-spread-row').map((r) => r.attributes('aria-label'))

  it('starts collapsed, and keeps the choice', async () => {
    globalThis.localStorage.removeItem(KEY)
    const w = await mountPage()
    expect(w.find('.issue-spread').exists()).toBe(false)
    await click(w, '.side-panel-toggle')
    expect(w.find('.issue-spread').exists()).toBe(true)
    expect(globalThis.localStorage.getItem(KEY)).toBe('true')
  })

  it('filters by the rows pressed, keeps the other rows\' counts, and lets go again', async () => {
    const w = await mountPage()
    expect(counts(w)).toEqual(['Critical: 1 issue', 'High: 1 issue', 'Medium: 0 issues', 'Low: 1 issue', 'Not rated: 0 issues'])
    await click(w, '[data-spread="critical"]')
    await click(w, '[data-spread="low"]')
    expect(names(w)).toEqual(['Alpha', 'Gamma'])
    expect(counts(w)[1]).toBe('High: 1 issue')
    expect(w.find('[data-spread="low"]').attributes('aria-pressed')).toBe('true')
    await click(w, '[data-spread="critical"]')
    expect(names(w)).toEqual(['Gamma'])
  })

  it('lists closed issues too when their status is pressed', async () => {
    const w = await mountPage()
    await pick(w, 'status')
    expect(counts(w)).toEqual(['Open: 2 issues', 'In progress: 0 issues', 'On hold: 1 issue', 'Closed: 1 issue'])
    await click(w, '[data-spread="closed"]')
    expect(names(w)).toEqual(['Delta'])
    await click(w, '[data-spread="on_hold"]')
    expect(names(w)).toEqual(['Beta', 'Delta'])
  })

  it('keeps the focus when the row that had it goes', async () => {
    const w = await mountPage()
    await pick(w, 'model')
    await setFilters(w, { models: ['m-1'], search: 'no such words' })
    await click(w, '[data-spread="m-1"]')
    expect(w.find('.issue-spread-row').exists()).toBe(false)
    expect(document.activeElement!.closest('.issue-spread-by')).not.toBeNull()
  })

  it('is not there while there is no issue', async () => {
    held = []
    expect((await mountPage()).find('.issues-spread-col').exists()).toBe(false)
  })
})

describe('the Issues page: Ctrl+Z', () => {
  const press = async (target: Element) => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
    await flushPromises()
  }

  it('undoes the last status change while its message shows, but not from a text field', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-start')
    await press(w.find('.issue-note-add textarea').element)
    expect(held.find((i) => i.id === 'a')!.status).toBe('in_progress')
    await press(document.body)
    expect(held.find((i) => i.id === 'a')!.status).toBe('open')
    expect(snack(w)).toBe('Undone.')
    await press(document.body)
    expect(dt.setStatus).toHaveBeenCalledTimes(2)
  })
})

describe('the Issues page: focus', () => {
  const focused = () => document.activeElement!

  it('goes to the next Unlink after unlinking, then the one before, then "Link a model…"', async () => {
    put('a', { links: ['1', '2', '3'].map((n) => link({ targetId: n, name: `Exposure ${n}` })) })
    dt.unlink.mockImplementation(async (id: string, linkId: string) => {
      put(id, { links: held.find((i) => i.id === id)!.links.filter((l) => l.id !== linkId) })
      return true
    })
    const w = await mountPage()
    await open(w, 'a')
    const unlink = async (id: string) => {
      await click(w, `[data-link="l-${id}"] .issue-link-unlink`)
      await click(w, '.confirm .yes')
    }
    await unlink('2')
    expect(focused().getAttribute('aria-label')).toBe('Unlink Exposure 3')
    await unlink('3')
    expect(focused().getAttribute('aria-label')).toBe('Unlink Exposure 1')
    await unlink('1')
    expect(focused().classList.contains('issue-link-model')).toBe(true)
  })

  it('goes to the next own note after deleting one, then to the note field', async () => {
    const note = (id: string, by: string) => entry({ id, kind: 'note', text: id, by })
    logs.a = [note('n-1', ME), note('n-2', OTHER), note('n-3', ME)]
    dt.deleteNote.mockImplementation(async (id: string, entryId: string) => {
      logs[id] = logs[id]!.filter((e) => e.id !== entryId)
      return true
    })
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '[data-entry="n-1"] .issue-note-delete')
    await click(w, '.confirm .yes')
    expect(focused().classList.contains('issue-note-edit')).toBe(true)
    expect(focused().closest('[data-entry]')!.getAttribute('data-entry')).toBe('n-3')
    await click(w, '[data-entry="n-3"] .issue-note-delete')
    await click(w, '.confirm .yes')
    expect(focused().getAttribute('aria-label')).toBe('Add a note')
  })

  it('goes to the first action after a status change on a row that stays', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-start')
    expect(focused().classList.contains('issue-edit')).toBe(true)
    expect(focusedRow()).toBe('a')
  })

  it('moves to the next row when a row leaves the list, and to the one before at the end', async () => {
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-close-fixed')
    expect(focusedRow()).toBe('b')
    await open(w, 'c')
    await click(w, '.issue-close-fixed')
    expect(focusedRow()).toBe('b')
  })

  it('goes to the list when its last row leaves', async () => {
    held = [held[0]!]
    const w = await mountPage()
    await open(w, 'a')
    await click(w, '.issue-close-fixed')
    expect(document.activeElement?.classList.contains('issues-main')).toBe(true)
  })

  it('keeps the shell the only box on the page', async () => {
    const w = await mountPage()
    expect(w.findAll('.issues-shell')).toHaveLength(1)
    expect([...w.element.children].filter((el) => el.children.length > 0)).toHaveLength(1)
  })
})
