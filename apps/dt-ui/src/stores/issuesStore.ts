/**
 * issuesStore — the platform's issues: the list the Issues page shows, the log of each issue it holds open, and every
 * write. Writes are never optimistic: a status change carries the revision it was decided on, and the store reads the
 * issue again after every write, so no server rule is copied here.
 *
 * Failures are told apart by the code dt-core reads from `extensions.code`, never by message text; a write answers
 * `{ ok: false, reason }` and the caller shows `issueErrorMessage(reason)`.
 */
import { defineStore } from 'pinia'
import { ref, shallowRef, type ShallowRef } from 'vue'
import apolloClient from '@/plugins/apolloClient'
import {
  DtIssues,
  type IssueChanges,
  type IssueClassRecord,
  type IssueDetail,
  type IssueInput,
  type IssueLinkTarget,
  type IssueModelDeleteCount,
  type IssueRecord,
  type IssueRequestErrorCode,
  type IssueRev,
  type IssueStatusChange,
} from '@dethernety/dt-core'
import type { IssueWriteFailure } from '@/utils/issues/issueCopy'

export type IssueListState = 'idle' | 'loading' | 'ready' | 'failed' | 'forbidden'
export type IssueClassesState = 'idle' | 'loading' | 'ready' | 'failed'
export type IssueDetailState = 'loading' | 'ready' | 'failed'
/** How the read of one issue ended. */
export type IssueReadOutcome = 'ready' | 'gone' | 'failed'
export type IssueWriteResult = { ok: true } | { ok: false; reason: IssueWriteFailure }
export type IssueCreateResult = { ok: true; id: string } | { ok: false; reason: IssueWriteFailure }
export type IssueStatusWrite = IssueRev & { change: IssueStatusChange }
/** What a text not saved yet is for: a new note, the reason for a status, or a change to one note. */
export type IssueDraftField = 'note' | 'on_hold' | 'wont_do' | `entry:${string}`

const codeOf = (error: unknown): IssueRequestErrorCode =>
  ((error as { code?: unknown } | null)?.code as IssueRequestErrorCode | undefined) ?? 'UNKNOWN'

/** A write's failure reason for a refusal code; `refused` is what a refused input means for that write. */
export function reasonForIssueCode(code: IssueRequestErrorCode, refused: IssueWriteFailure = 'refused'): IssueWriteFailure {
  switch (code) {
    case 'ISSUE_INPUT_INVALID':
    case 'ISSUE_CLASS_NOT_FOUND':
      return refused
    case 'ISSUE_TARGET_NOT_FOUND':
      return 'targetGone'
    case 'ISSUE_DUPLICATE_INVALID':
      return 'duplicateRefused'
    case 'FORBIDDEN':
      return 'forbidden'
    default:
      return 'failed'
  }
}

/** The later of two reads of one issue; `b` when both read the same state. */
const later = (a: IssueRecord | undefined, b: IssueRecord): IssueRecord => (a && a.updatedAt > b.updatedAt ? a : b)

export const useIssuesStore = defineStore('issues', () => {
  const dt = new DtIssues(apolloClient)

  const issues = shallowRef<IssueRecord[]>([])
  const truncated = ref(false)
  const listState = ref<IssueListState>('idle')
  /** The classes an issue can be of, with their own fields; read when the issue dialog or an expanded issue first needs them. */
  const classes = shallowRef<IssueClassRecord[]>([])
  const classesState = ref<IssueClassesState>('idle')
  let classesSeq = 0
  /** The issues held open, with their logs; one has a state from its first read until it is dropped. */
  const details = shallowRef<Map<string, IssueDetail>>(new Map())
  const detailState = shallowRef<Map<string, IssueDetailState>>(new Map())
  /** Issues with a write in flight: their buttons are disabled and a second write is refused. */
  const busy = shallowRef<Set<string>>(new Set())
  /** Texts typed and not saved yet, by issue and field: they outlive the row they were typed in. */
  const drafts = shallowRef<Map<string, string>>(new Map())
  /** The issues deleted here: a read that began before the delete must not bring one back. */
  const deleted = new Set<string>()

  /** Only the latest list read lands, and only the latest read of each issue. */
  let listSeq = 0
  let latestList: Promise<void> = Promise.resolve()
  const latestRead = new Map<string, Promise<IssueReadOutcome>>()
  /** The issues read on their own since the latest list read began: its answer may be from before they were made. */
  const landed = new Set<string>()

  /** Set a map's entry, or remove it with null. */
  const setIn = <T>(map: ShallowRef<Map<string, T>>, id: string, value: T | null) => {
    const next = new Map(map.value)
    if (value === null) next.delete(id)
    else next.set(id, value)
    map.value = next
  }

  const issueOf = (id: string): IssueRecord | undefined => issues.value.find((i) => i.id === id)
  const detailOf = (id: string): IssueDetail | null => details.value.get(id) ?? null
  const isBusy = (id: string): boolean => busy.value.has(id)

  const draftKey = (id: string, field: IssueDraftField | '') => `${id}\n${field}`
  const draftOf = (id: string, field: IssueDraftField): string | undefined => drafts.value.get(draftKey(id, field))
  /** Keep a text as it is typed; null lets go of it. */
  const setDraft = (id: string, field: IssueDraftField, text: string | null): void => setIn(drafts, draftKey(id, field), text)
  /** Let go of a draft once it is saved, unless it says something else by now. */
  const draftSaved = (id: string, field: IssueDraftField, saved: string): void => {
    if (draftOf(id, field)?.trim() === saved) setDraft(id, field, null)
  }

  /** Read every issue. The earlier ones stay while it runs, and after it failed. */
  const fetchAll = (): Promise<void> => {
    const mine = ++listSeq
    landed.clear()
    if (listState.value !== 'ready') listState.value = 'loading'
    const run = async () => {
      try {
        const answer = await dt.list()
        if (mine !== listSeq) return
        // An issue read on its own since this read began may be the newer one.
        const held = new Map(issues.value.map((i) => [i.id, i]))
        const listed = new Set(answer.issues.map((i) => i.id))
        // A cut list says nothing about the issues it leaves out: those held open stay.
        const kept = issues.value.filter(
          (i) => !listed.has(i.id) && (landed.has(i.id) || (answer.truncated && detailState.value.has(i.id))),
        )
        issues.value = [...answer.issues.filter((i) => !deleted.has(i.id)).map((i) => later(held.get(i.id), i)), ...kept]
        truncated.value = answer.truncated
        listState.value = 'ready'
      } catch (error) {
        if (mine !== listSeq) return
        console.error('Error reading the issues:', error)
        listState.value = codeOf(error) === 'FORBIDDEN' ? 'forbidden' : 'failed'
      }
    }
    latestList = run()
    return latestList
  }

  /** Wait until the latest list read has ended, following any started meanwhile; true when it succeeded. */
  const whenListSettled = async (): Promise<boolean> => {
    let read: Promise<void>
    do {
      read = latestList
      await read
    } while (read !== latestList)
    return listState.value === 'ready'
  }

  /** Put what a read of one issue answered in the list; null takes the issue off it, with what was typed for it. */
  const landIssue = (id: string, issue: IssueRecord | null) => {
    if (!issue) {
      issues.value = issues.value.filter((i) => i.id !== id)
      drafts.value = new Map([...drafts.value].filter(([key]) => !key.startsWith(draftKey(id, ''))))
      return
    }
    landed.add(id)
    if (issueOf(id)) issues.value = issues.value.map((i) => (i.id === id ? later(i, issue) : i))
    else issues.value = [...issues.value, issue]
  }

  /** Let go of an issue's log. */
  const dropDetail = (id: string): void => {
    setIn(details, id, null)
    setIn(detailState, id, null)
  }

  /** Read one issue again: its row in the list, and its log while it is held open. */
  const readIssue = (id: string): Promise<IssueReadOutcome> => {
    const run = async (): Promise<IssueReadOutcome> => {
      const answer = await dt.detail(id).catch((error: unknown) => {
        console.error('Error reading an issue:', error)
        return undefined
      })
      if (deleted.has(id)) return 'gone'
      const latest = latestRead.get(id)!
      if (latest !== read) return latest
      if (answer === undefined) {
        if (detailState.value.has(id)) setIn(detailState, id, 'failed')
        return 'failed'
      }
      landIssue(id, answer?.issue ?? null)
      if (!answer) {
        dropDetail(id)
        return 'gone'
      }
      if (detailState.value.has(id)) {
        setIn(details, id, answer)
        setIn(detailState, id, 'ready')
      }
      return 'ready'
    }
    const read = run()
    latestRead.set(id, read)
    return read
  }

  /** Read an issue with its log, and hold it open: every later read of it refreshes the log too. */
  const fetchDetail = (id: string): Promise<IssueReadOutcome> => {
    if (!details.value.has(id)) setIn(detailState, id, 'loading')
    return readIssue(id)
  }

  /** Read the list, and every log held open, again. */
  const refresh = async (): Promise<void> => {
    await Promise.all([fetchAll(), ...[...detailState.value.keys()].map(readIssue)])
  }

  /** Mark issues busy while `run` writes them; refused while one of them is in another write. */
  const whileBusy = async (
    ids: string[],
    run: () => Promise<IssueWriteResult>,
    refused?: IssueWriteFailure,
  ): Promise<IssueWriteResult> => {
    if (ids.some(isBusy)) return { ok: false, reason: 'busy' }
    busy.value = new Set([...busy.value, ...ids])
    try {
      return await run()
    } catch (error) {
      console.error('Issue write failed:', error)
      return { ok: false, reason: reasonForIssueCode(codeOf(error), refused) }
    } finally {
      busy.value = new Set([...busy.value].filter((id) => !ids.includes(id)))
    }
  }

  /**
   * One write to one issue, which is then read again. One that answered false met another state than it was decided
   * on: the issue is gone, or it is what `onFalse` says.
   */
  const write = (
    id: string,
    send: () => Promise<boolean>,
    onFalse: IssueWriteFailure,
    refused?: IssueWriteFailure,
  ): Promise<IssueWriteResult> =>
    whileBusy(
      [id],
      async () => {
        const done = await send()
        const read = await readIssue(id)
        // The list now shows an earlier state of the issue: the page says so, as after a failed refresh.
        if (read === 'failed' && listState.value === 'ready') listState.value = 'failed'
        if (done) return { ok: true }
        return { ok: false, reason: read === 'gone' ? 'gone' : onFalse }
      },
      refused,
    )

  const setStatus = async ({ id, expectedRev, change }: IssueStatusWrite): Promise<IssueWriteResult> => {
    const result = await write(id, () => dt.setStatus(id, expectedRev, change), 'stale')
    const reasonFor = change.status === 'on_hold' ? 'on_hold' : change.closeReason === 'wont_do' ? 'wont_do' : null
    if (result.ok && reasonFor) draftSaved(id, reasonFor, change.note ?? '')
    return result
  }

  /** Several status changes, one after the other; the results in the same order. */
  const setStatuses = async (writes: IssueStatusWrite[]): Promise<IssueWriteResult[]> => {
    const results: IssueWriteResult[] = []
    for (const one of writes) results.push(await setStatus(one))
    return results
  }

  /** Make an issue with its links, all or nothing, and read it into the list. */
  const create = async (input: IssueInput): Promise<IssueCreateResult> => {
    try {
      const id = await dt.create(input)
      await readIssue(id)
      return { ok: true, id }
    } catch (error) {
      console.error('Issue write failed:', error)
      const code = codeOf(error)
      return { ok: false, reason: code === 'ISSUE_CLASS_NOT_FOUND' ? 'classGone' : reasonForIssueCode(code) }
    }
  }

  const update = (id: string, expectedRev: number, changes: IssueChanges): Promise<IssueWriteResult> =>
    write(id, () => dt.update(id, expectedRev, changes), 'stale')

  /** Read the issue classes; the earlier ones stay until it ends. Only the latest read lands. */
  const fetchClasses = async (): Promise<void> => {
    const mine = ++classesSeq
    classesState.value = 'loading'
    try {
      const answer = await dt.classes()
      if (mine !== classesSeq) return
      classes.value = answer
      classesState.value = 'ready'
    } catch (error) {
      if (mine !== classesSeq) return
      console.error('Error reading the issue classes:', error)
      classesState.value = 'failed'
    }
  }

  /** What a link to each id would record, without the ids that name nothing; null when it could not be read. */
  const linkTargets = async (ids: string[]): Promise<IssueLinkTarget[] | null> => {
    try {
      return await dt.linkTargets(ids)
    } catch (error) {
      console.error('Error looking up link targets:', error)
      return null
    }
  }

  /** How many issues deleting a model would delete with it; null when they could not be counted. */
  const modelDeleteCount = async (modelId: string): Promise<IssueModelDeleteCount | null> => {
    try {
      return await dt.modelDeleteCount(modelId)
    } catch (error) {
      console.error("Error counting a model's issues:", error)
      return null
    }
  }

  const link = (id: string, targetIds: string[]): Promise<IssueWriteResult> =>
    write(id, () => dt.link(id, targetIds), 'gone', 'linksFull')

  const unlink = (id: string, linkId: string): Promise<IssueWriteResult> => write(id, () => dt.unlink(id, linkId), 'linkGone')

  const addNote = async (id: string, text: string): Promise<IssueWriteResult> => {
    const result = await write(id, async () => (await dt.addNote(id, text)) !== null, 'gone', 'noteRefused')
    if (result.ok) draftSaved(id, 'note', text)
    return result
  }

  const updateNote = async (id: string, entryId: string, text: string): Promise<IssueWriteResult> => {
    const result = await write(id, () => dt.updateNote(id, entryId, text), 'noteGone')
    if (result.ok) draftSaved(id, `entry:${entryId}`, text)
    return result
  }

  const deleteNote = async (id: string, entryId: string): Promise<IssueWriteResult> => {
    const result = await write(id, () => dt.deleteNote(id, entryId), 'noteGone')
    if (result.ok) setDraft(id, `entry:${entryId}`, null)
    return result
  }

  /**
   * Close issues as duplicates of the one that stays, all or none; then everything shown is read again. So it is after
   * a refused choice: the issues are not what the choice was made on.
   */
  const closeAsDuplicates = (survivorId: string, duplicates: IssueRev[]): Promise<IssueWriteResult> =>
    whileBusy([survivorId, ...duplicates.map((d) => d.id)], async () => {
      try {
        const done = await dt.closeAsDuplicates(survivorId, duplicates)
        await refresh()
        return done ? { ok: true } : { ok: false, reason: 'stale' }
      } catch (error) {
        if (reasonForIssueCode(codeOf(error), 'duplicateRefused') !== 'duplicateRefused') throw error
        console.error('Closing as duplicates was refused:', error)
        await refresh()
        return { ok: false, reason: 'duplicateRefused' }
      }
    })

  /** Delete an issue. The list is read again: the issues closed as its duplicates now name one that is gone. */
  const deleteIssue = ({ id, expectedRev }: IssueRev): Promise<IssueWriteResult> =>
    whileBusy([id], async () => {
      const done = await dt.delete(id, expectedRev)
      if (!done) return { ok: false, reason: (await readIssue(id)) === 'gone' ? 'gone' : 'stale' }
      deleted.add(id)
      dropDetail(id)
      landIssue(id, null)
      await refresh()
      return { ok: true }
    })

  return {
    issues,
    truncated,
    listState,
    classes,
    classesState,
    details,
    detailState,
    busy,
    issueOf,
    detailOf,
    isBusy,
    drafts,
    draftOf,
    setDraft,
    fetchAll,
    whenListSettled,
    readIssue,
    fetchDetail,
    dropDetail,
    refresh,
    create,
    update,
    fetchClasses,
    linkTargets,
    modelDeleteCount,
    setStatus,
    setStatuses,
    link,
    unlink,
    addNote,
    updateNote,
    deleteNote,
    closeAsDuplicates,
    deleteIssue,
  }
})
