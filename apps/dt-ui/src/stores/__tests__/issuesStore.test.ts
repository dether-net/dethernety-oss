/** issuesStore over a mocked dt-core client: its reads, its writes, and how each failure is told apart. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { detail, entry, issue } from '@/utils/issues/__tests__/issueFixtures'

const dt = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  linkTargets: vi.fn(),
  classes: vi.fn(),
  setStatus: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  addNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  closeAsDuplicates: vi.fn(),
  delete: vi.fn(),
  modelDeleteCount: vi.fn(),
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

import { useIssuesStore } from '../issuesStore'
import { useIssueEditorStore } from '../issueEditorStore'

const coded = (code: string) => Object.assign(new Error('refused'), { code })
const answer = (...issues: ReturnType<typeof issue>[]) => ({ issues, truncated: false, limit: 2000 })
const deferred = <T>() => {
  let resolve: (v: T) => void = () => {}
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}
const close = { status: 'closed', closeReason: 'fixed' } as const

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  dt.list.mockResolvedValue(answer(issue(), issue({ id: 'i-2' })))
  dt.detail.mockImplementation(async (id: string) => detail(issue({ id })))
})

it('counts the issues a model delete takes with it, null when they could not be counted', async () => {
  dt.modelDeleteCount.mockResolvedValueOnce({ total: 7, unfinished: 3 }).mockRejectedValueOnce(coded('NETWORK'))
  const store = useIssuesStore()
  expect(await store.modelDeleteCount('m-1')).toEqual({ total: 7, unfinished: 3 })
  expect(dt.modelDeleteCount).toHaveBeenCalledWith('m-1')
  expect(await store.modelDeleteCount('m-1')).toBeNull()
})

describe('the classes', () => {
  it('are not read until asked for; a failed read is told, and keeps the ones there', async () => {
    const store = useIssuesStore()
    expect(store.classesState).toBe('idle')
    dt.classes.mockResolvedValueOnce([{ id: 'cl-1' }])
    const reading = store.fetchClasses()
    expect(store.classesState).toBe('loading')
    await reading
    expect(store.classesState).toBe('ready')
    dt.classes.mockRejectedValueOnce(coded('NETWORK'))
    await store.fetchClasses()
    expect(store.classesState).toBe('failed')
    expect(store.classes).toEqual([{ id: 'cl-1' }])
  })
})

describe('the list', () => {
  it('lands only the newest read', async () => {
    const older = deferred<unknown>()
    dt.list.mockReturnValueOnce(older.promise).mockResolvedValueOnce(answer(issue({ id: 'new' })))
    const store = useIssuesStore()
    const first = store.fetchAll()
    await store.fetchAll()
    older.resolve(answer(issue({ id: 'old' })))
    await first
    expect(store.issues.map((i) => i.id)).toEqual(['new'])
  })

  it('keeps its issues through a refetch and a failed one', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.list.mockRejectedValueOnce(coded('NETWORK'))
    const refetch = store.fetchAll()
    expect(store.listState).toBe('ready')
    await refetch
    expect(store.listState).toBe('failed')
    expect(store.issues).toHaveLength(2)
    dt.list.mockRejectedValueOnce(coded('FORBIDDEN'))
    await store.fetchAll()
    expect(store.listState).toBe('forbidden')
  })

  it('does not put an older state over an issue that was read on its own meanwhile', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    const slow = deferred<unknown>()
    dt.list.mockReturnValueOnce(slow.promise)
    const read = store.fetchAll()
    dt.detail.mockResolvedValueOnce(detail(issue({ name: 'Newer', updatedAt: '2026-12-20T00:00:00.000Z' })))
    await store.fetchDetail('i-1')
    slow.resolve(answer(issue({ name: 'Older' })))
    await read
    expect(store.issueOf('i-1')!.name).toBe('Newer')
  })

  it('keeps an issue made while it was read, until the next read', async () => {
    const store = useIssuesStore()
    const slow = deferred<unknown>()
    dt.list.mockReturnValueOnce(slow.promise)
    const read = store.fetchAll()
    dt.detail.mockResolvedValueOnce(detail(issue({ id: 'made' })))
    await store.readIssue('made')
    slow.resolve(answer(issue({ id: 'i-1' })))
    await read
    expect(store.issues.map((i) => i.id)).toEqual(['i-1', 'made'])
    dt.list.mockResolvedValueOnce(answer(issue({ id: 'i-1' })))
    await store.fetchAll()
    expect(store.issues.map((i) => i.id)).toEqual(['i-1'])
  })
})

describe('an issue held open that the list does not contain', () => {
  it('stays when the list was cut, and goes when the list is whole', async () => {
    const store = useIssuesStore()
    dt.list.mockResolvedValue({ ...answer(issue({ id: 'i-2' })), truncated: true })
    await store.fetchDetail('i-1')
    await store.fetchAll()
    expect(store.issues.map((i) => i.id)).toEqual(['i-2', 'i-1'])
    dt.list.mockResolvedValue(answer(issue({ id: 'i-2' })))
    await store.fetchAll()
    expect(store.issues.map((i) => i.id)).toEqual(['i-2'])
  })
})

describe('drafts', () => {
  it('go once their text is saved, and stay when it was not', async () => {
    const store = useIssuesStore()
    store.setDraft('i-1', 'note', ' Hello ')
    store.setDraft('i-1', 'wont_do', 'Too costly')
    store.setDraft('i-2', 'note', 'Other')
    dt.addNote.mockRejectedValueOnce(coded('NETWORK')).mockResolvedValueOnce('e-2')
    await store.addNote('i-1', 'Hello')
    expect(store.draftOf('i-1', 'note')).toBe(' Hello ')
    await store.addNote('i-1', 'Hello')
    expect(store.draftOf('i-1', 'note')).toBeUndefined()
    dt.setStatus.mockResolvedValue(true)
    await store.setStatus({ id: 'i-1', expectedRev: 1, change: { status: 'closed', closeReason: 'wont_do', note: 'Too costly' } })
    expect(store.draftOf('i-1', 'wont_do')).toBeUndefined()
    expect(store.draftOf('i-2', 'note')).toBe('Other')
  })

  it('go with their issue when it is deleted', async () => {
    const store = useIssuesStore()
    store.setDraft('i-1', 'on_hold', 'Waiting')
    store.setDraft('i-2', 'on_hold', 'Waiting too')
    dt.delete.mockResolvedValueOnce(true)
    await store.deleteIssue({ id: 'i-1', expectedRev: 1 })
    expect(store.draftOf('i-1', 'on_hold')).toBeUndefined()
    expect(store.draftOf('i-2', 'on_hold')).toBe('Waiting too')
  })
})

describe('one issue', () => {
  it('holds its log, and brings its row in the list up to date', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.detail.mockResolvedValueOnce(detail(issue({ name: 'Renamed' }), { entries: [entry({ id: 'e-9' })] }))
    expect(await store.fetchDetail('i-1')).toBe('ready')
    expect(store.detailOf('i-1')!.entries[0]!.id).toBe('e-9')
    expect(store.issueOf('i-1')!.name).toBe('Renamed')
  })

  it('takes an issue that no longer exists off the list', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.detail.mockResolvedValueOnce(null)
    expect(await store.fetchDetail('i-1')).toBe('gone')
    expect(store.issues.map((i) => i.id)).toEqual(['i-2'])
    expect(store.detailState.has('i-1')).toBe(false)
  })

  it('says a read failed, and holds nothing once it was dropped', async () => {
    const store = useIssuesStore()
    dt.detail.mockRejectedValueOnce(coded('NETWORK'))
    expect(await store.fetchDetail('i-1')).toBe('failed')
    expect(store.detailState.get('i-1')).toBe('failed')
    const slow = deferred<unknown>()
    dt.detail.mockReturnValueOnce(slow.promise)
    const read = store.fetchDetail('i-1')
    store.dropDetail('i-1')
    slow.resolve(detail(issue()))
    await read
    expect(store.detailOf('i-1')).toBeNull()
  })

  it('lands only the newest of two reads, and both answer with it', async () => {
    const older = deferred<unknown>()
    dt.detail.mockReturnValueOnce(older.promise).mockResolvedValueOnce(null)
    const store = useIssuesStore()
    const first = store.fetchDetail('i-1')
    const second = store.fetchDetail('i-1')
    older.resolve(detail(issue()))
    expect(await Promise.all([first, second])).toEqual(['gone', 'gone'])
  })
})

describe('writes', () => {
  const change = { id: 'i-1', expectedRev: 1, change: close }

  it('sends a status change with its revision, then reads that issue again and not the list', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.setStatus.mockResolvedValue(true)
    dt.detail.mockResolvedValueOnce(detail(issue({ status: 'closed', closeReason: 'fixed', rev: 2 })))
    expect(await store.setStatus(change)).toEqual({ ok: true })
    expect(dt.setStatus).toHaveBeenCalledWith('i-1', 1, close)
    expect(store.issueOf('i-1')).toMatchObject({ status: 'closed', rev: 2 })
    expect(dt.list).toHaveBeenCalledTimes(1)
  })

  it('answers a stale change as stale with the latest version read, and as gone when the issue is', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.setStatus.mockResolvedValue(false)
    dt.detail.mockResolvedValueOnce(detail(issue({ name: 'Their version', rev: 5 })))
    expect(await store.setStatus(change)).toEqual({ ok: false, reason: 'stale' })
    expect(store.issueOf('i-1')).toMatchObject({ name: 'Their version', rev: 5 })
    dt.detail.mockResolvedValueOnce(null)
    expect(await store.setStatus(change)).toEqual({ ok: false, reason: 'gone' })
  })

  it('refuses a second write to an issue while one is in flight, and frees it after', async () => {
    const store = useIssuesStore()
    const slow = deferred<boolean>()
    dt.setStatus.mockReturnValueOnce(slow.promise)
    const first = store.setStatus(change)
    expect(store.isBusy('i-1')).toBe(true)
    // Nothing failed: it says that the earlier one is still being saved.
    expect(await store.addNote('i-1', 'x')).toEqual({ ok: false, reason: 'busy' })
    expect(dt.addNote).not.toHaveBeenCalled()
    slow.resolve(true)
    await first
    expect(store.isBusy('i-1')).toBe(false)
  })

  it('says the list is not up to date when the read after a write fails', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.setStatus.mockResolvedValue(true)
    dt.detail.mockRejectedValueOnce(coded('NETWORK'))
    expect(await store.setStatus(change)).toEqual({ ok: true })
    expect(store.listState).toBe('failed')
  })

  it('changes several issues, one result each', async () => {
    const store = useIssuesStore()
    dt.setStatus.mockResolvedValueOnce(true).mockRejectedValueOnce(coded('FORBIDDEN'))
    expect(await store.setStatuses([change, { ...change, id: 'i-2' }])).toEqual([{ ok: true }, { ok: false, reason: 'forbidden' }])
  })

  it.each([
    ['ISSUE_TARGET_NOT_FOUND', 'targetGone'],
    ['ISSUE_INPUT_INVALID', 'linksFull'],
    ['FORBIDDEN', 'forbidden'],
    ['NETWORK', 'failed'],
    ['UNKNOWN', 'failed'],
  ])('answers a link refused with %s as %s', async (code, reason) => {
    dt.link.mockRejectedValue(coded(code))
    expect(await useIssuesStore().link('i-1', ['m-1'])).toEqual({ ok: false, reason })
  })

  it('links, unlinks and keeps notes by their ids', async () => {
    const store = useIssuesStore()
    dt.link.mockResolvedValue(true)
    dt.addNote.mockResolvedValueOnce('e-2').mockResolvedValueOnce(null)
    dt.updateNote.mockResolvedValue(true)
    expect(await store.link('i-1', ['m-2'])).toEqual({ ok: true })
    expect(await store.addNote('i-1', 'Hello')).toEqual({ ok: true })
    expect(await store.updateNote('i-1', 'e-2', 'Hi')).toEqual({ ok: true })
    expect(dt.updateNote).toHaveBeenCalledWith('i-1', 'e-2', 'Hi')
    // The issue still exists: what is missing is the link, or the note.
    dt.unlink.mockResolvedValue(false)
    dt.deleteNote.mockResolvedValue(false)
    expect(await store.unlink('i-1', 'l-1')).toEqual({ ok: false, reason: 'linkGone' })
    expect(await store.deleteNote('i-1', 'e-2')).toEqual({ ok: false, reason: 'noteGone' })
    expect(await store.addNote('i-1', 'Again')).toEqual({ ok: false, reason: 'gone' })
  })
})

describe('closing as duplicates and deleting', () => {
  const duplicates = [{ id: 'i-2', expectedRev: 1 }]

  it('closes them in one call, then reads the list and the open logs again', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    await store.fetchDetail('i-1')
    dt.closeAsDuplicates.mockResolvedValue(true)
    expect(await store.closeAsDuplicates('i-1', duplicates)).toEqual({ ok: true })
    expect(dt.closeAsDuplicates).toHaveBeenCalledWith('i-1', duplicates)
    expect(dt.list).toHaveBeenCalledTimes(2)
    expect(dt.detail).toHaveBeenCalledTimes(2)
  })

  it('reads again after a stale answer, and names a refused choice', async () => {
    const store = useIssuesStore()
    dt.closeAsDuplicates.mockResolvedValueOnce(false).mockRejectedValueOnce(coded('ISSUE_DUPLICATE_INVALID'))
    expect(await store.closeAsDuplicates('i-1', duplicates)).toEqual({ ok: false, reason: 'stale' })
    expect(dt.list).toHaveBeenCalledTimes(1)
    expect(await store.closeAsDuplicates('i-1', duplicates)).toEqual({ ok: false, reason: 'duplicateRefused' })
    expect(dt.list).toHaveBeenCalledTimes(2)
  })

  it('does not bring a deleted issue back with a read that began before', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    const slow = deferred<unknown>()
    dt.detail.mockReturnValueOnce(slow.promise)
    const read = store.fetchDetail('i-1')
    dt.delete.mockResolvedValueOnce(true)
    dt.list.mockResolvedValue(answer(issue({ id: 'i-2' })))
    await store.deleteIssue({ id: 'i-1', expectedRev: 1 })
    slow.resolve(detail(issue()))
    expect(await read).toBe('gone')
    expect(store.issues.map((i) => i.id)).toEqual(['i-2'])
    expect(store.detailOf('i-1')).toBeNull()
  })

  it('takes a deleted issue off the list, and keeps one that changed since', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.delete.mockResolvedValueOnce(false)
    expect(await store.deleteIssue({ id: 'i-1', expectedRev: 1 })).toEqual({ ok: false, reason: 'stale' })
    expect(store.issueOf('i-1')).toBeDefined()
    dt.delete.mockResolvedValueOnce(true)
    dt.list.mockResolvedValue(answer(issue({ id: 'i-2' })))
    expect(await store.deleteIssue({ id: 'i-1', expectedRev: 1 })).toEqual({ ok: true })
    expect(dt.delete).toHaveBeenLastCalledWith('i-1', 1)
    expect(store.issues.map((i) => i.id)).toEqual(['i-2'])
  })
})

describe('making and editing an issue', () => {
  const input = { classId: 'cl', name: 'New' }

  it('reads a new issue into the list, and answers with its id even when that read fails', async () => {
    const store = useIssuesStore()
    await store.fetchAll()
    dt.create.mockResolvedValue('i-9')
    expect(await store.create(input)).toEqual({ ok: true, id: 'i-9' })
    expect(store.issueOf('i-9')).toBeDefined()
    dt.detail.mockRejectedValue(coded('NETWORK'))
    expect(await store.create(input)).toEqual({ ok: true, id: 'i-9' })
  })

  it('names why a create was refused', async () => {
    const store = useIssuesStore()
    for (const [code, reason] of [['ISSUE_CLASS_NOT_FOUND', 'classGone'], ['ISSUE_TARGET_NOT_FOUND', 'targetGone'], ['FORBIDDEN', 'forbidden'], ['NETWORK', 'failed']]) {
      dt.create.mockRejectedValueOnce(coded(code!))
      expect(await store.create(input)).toEqual({ ok: false, reason })
    }
  })

  it('sends changes with their revision, and answers a stale one as stale', async () => {
    const store = useIssuesStore()
    dt.update.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await store.update('i-1', 1, { name: 'A' })).toEqual({ ok: true })
    expect(dt.update).toHaveBeenCalledWith('i-1', 1, { name: 'A' })
    expect(await store.update('i-1', 1, { name: 'B' })).toEqual({ ok: false, reason: 'stale' })
  })

  it('tells a failed lookup of link targets from one that found nothing', async () => {
    const store = useIssuesStore()
    dt.linkTargets.mockResolvedValueOnce([]).mockRejectedValueOnce(coded('NETWORK'))
    expect(await store.linkTargets(['x'])).toEqual([])
    expect(await store.linkTargets(['x'])).toBeNull()
  })
})

describe('issueEditorStore', () => {
  it('answers each open once: with what happened, or null when closed or opened on something else', async () => {
    const editor = useIssueEditorStore()
    const first = editor.openNew()
    const second = editor.openFor({ finding: null, element: { id: 'c-1', name: 'Web' }, modelId: null })
    expect(editor.openCount).toBe(2)
    expect(await first).toBeNull()
    const done = { done: 'created', issueId: 'i-9', name: 'New' } as const
    editor.close(done)
    expect(await second).toEqual(done)
    const third = editor.openEdit('i-1')
    editor.close()
    expect(await third).toBeNull()
  })

  it('asks for a new issue, with a model when one is known, or to edit one', () => {
    const editor = useIssueEditorStore()
    editor.openNew()
    expect(editor.args).toEqual({ mode: 'new', model: null })
    editor.openNew({ id: 'm-1', name: 'Shop' })
    expect(editor.args).toEqual({ mode: 'new', model: { id: 'm-1', name: 'Shop' } })
    editor.openEdit('i-1')
    expect(editor.args).toEqual({ mode: 'edit', issueId: 'i-1' })
    expect(editor.show).toBe(true)
    editor.close()
    expect(editor.show).toBe(false)
  })
})
