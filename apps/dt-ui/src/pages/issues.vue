<script setup lang="ts">
  /**
   * The Issues page: the work to track across models, in one shell over the canvas. The filter bar on top narrows the
   * list the store holds; under it one table, grouped as asked, whose rows expand into the issue with its links and
   * log, and the line for the ticked rows below it. Every write goes through the store; its outcome is one message.
   */
  import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
  import { useRoute, useRouter, type LocationQuery } from 'vue-router'
  import type { IssueEntry, IssueLink, IssueRecord, IssueStatusChange } from '@dethernety/dt-core'
  import { useIssueEditorStore } from '@/stores/issueEditorStore'
  import { useSidePanelOpen } from '@/composables/useSidePanelOpen'
  import { useToday } from '@/composables/useToday'
  import { useIssuesStore, type IssueStatusWrite, type IssueWriteResult } from '@/stores/issuesStore'
  import { ISSUE_COPY, issueErrorMessage, type IssueWriteFailure } from '@/utils/issues/issueCopy'
  import { MAX_DUPLICATES } from '@/utils/issues/issueDuplicates'
  import {
    DEFAULT_ISSUE_FILTERS,
    DEFAULT_ISSUE_SORT,
    NO_MODEL,
    SEVERITY_FILTERS,
    applyIssueFilters,
    capGroups,
    groupIssues,
    isUnfinished,
    issueFilterItems,
    issueFiltersActive,
    liveExposureCount,
    matchesIssueFilters,
    modelsDiffer,
    type IssueFilters,
    type IssueGroupBy,
    type IssueSort,
  } from '@/utils/issues/issueFilters'
  import { issueSpread, toggleSpread, type IssueSpreadBy } from '@/utils/issues/issueSpread'
  import { hasIssuesDeepLink, parseIssuesDeepLink } from '@/utils/issuesDeepLink'
  import { todayLocal } from '@/utils/riskRegister/riskFilters'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import CloseDuplicatesDialog from '@/components/Issues/CloseDuplicatesDialog.vue'
  import IssueDetail from '@/components/Issues/IssueDetail.vue'
  import IssueFilterBar, { type IssueFilterCounts } from '@/components/Issues/IssueFilterBar.vue'
  import IssueSpreadPanel from '@/components/Issues/IssueSpreadPanel.vue'
  import IssueTable from '@/components/Issues/IssueTable.vue'
  import NotesRow from '@/components/ListPage/NotesRow.vue'
  import PageShell from '@/components/ListPage/PageShell.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'

  const route = useRoute()
  const router = useRouter()
  const store = useIssuesStore()
  const editor = useIssueEditorStore()

  const filters = ref<IssueFilters>({ ...DEFAULT_ISSUE_FILTERS })
  const groupBy = ref<IssueGroupBy>('none')
  const sort = ref<IssueSort>({ ...DEFAULT_ISSUE_SORT })
  const expanded = ref<string[]>([])
  /** The groups folded away, by their key. */
  const collapsed = ref<string[]>([])
  const selected = ref<string[]>([])
  const today = useToday()

  // ── What shows ───────────────────────────────────────────────────────────────────────────────────────────────────

  const shown = computed(() => applyIssueFilters(store.issues, filters.value, today.value))
  const hidden = computed(() => store.issues.length - shown.value.length)
  const groups = computed(() => groupIssues(shown.value, groupBy.value, sort.value))
  const showModel = computed(() => groupBy.value !== 'model' && modelsDiffer(shown.value))
  const items = computed(() => issueFilterItems(store.issues))
  const counts = computed<IssueFilterCounts>(() => {
    const count = (change: Partial<IssueFilters>) =>
      applyIssueFilters(store.issues, { ...filters.value, ...change }, today.value).length
    return {
      severities: Object.fromEntries(SEVERITY_FILTERS.map((s) => [s, count({ severities: [s] })])) as IssueFilterCounts['severities'],
      overdue: count({ due: ['overdue'] }),
      noLiveExposure: count({ noLiveExposure: true }),
    }
  })

  // ── Side panel ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** Whether the panel is open, or collapsed to a rail that gives the table its width; and what it counts by. */
  const spreadOpen = useSidePanelOpen('dt-ui:issues:spread-open', false)
  const spreadBy = ref<IssueSpreadBy>('severity')
  const spreadRows = computed(() =>
    spreadOpen.value ? issueSpread(store.issues, filters.value, spreadBy.value, items.value.models, today.value) : [],
  )
  const onSpreadToggle = (key: string) => {
    filters.value = { ...filters.value, ...toggleSpread(filters.value, spreadBy.value, key) }
  }

  /** One discriminant for the list region; `list` wins whenever rows are shown, so a refetch never blanks it. */
  const pageState = computed<'list' | 'loading' | 'forbidden' | 'failed' | 'empty' | 'filtered-empty'>(() => {
    if (store.listState === 'forbidden') return 'forbidden'
    if (shown.value.length > 0) return 'list'
    if (store.issues.length > 0) return 'filtered-empty'
    if (store.listState === 'failed') return 'failed'
    return store.listState === 'ready' ? 'empty' : 'loading'
  })
  const refreshFailed = computed(() => store.listState === 'failed' && store.issues.length > 0)

  /** The default filters hide every issue (all of them closed): Clear would change nothing, so it shows all. */
  const defaultsHideAll = computed(
    () => store.issues.length > 0 && applyIssueFilters(store.issues, { ...DEFAULT_ISSUE_FILTERS }, today.value).length === 0,
  )
  const clearLabel = computed(() => (defaultsHideAll.value ? ISSUE_COPY.showAll : ISSUE_COPY.clearFilters))
  const clearShown = computed(() => (defaultsHideAll.value ? hidden.value > 0 : issueFiltersActive(filters.value)))
  const showAll = () => {
    filters.value = { ...DEFAULT_ISSUE_FILTERS, status: 'all' }
  }
  const clearFilters = () => {
    if (defaultsHideAll.value) showAll()
    else filters.value = { ...DEFAULT_ISSUE_FILTERS }
  }

  // Folded groups are keyed by the grouping: another grouping starts with every group open.
  watch(groupBy, () => {
    collapsed.value = []
  })

  /** How many rows are drawn at first, and how many more each time: drawing them all is what makes a long list slow. */
  const ROWS_DRAWN = 200
  const limit = ref(ROWS_DRAWN)
  /** The rows opened since the list was last narrowed or put in another order: drawn wherever they sort, also once closed. */
  const opened = ref<string[]>([])
  watch([filters, sort, groupBy], () => {
    limit.value = ROWS_DRAWN
    opened.value = [...expanded.value]
  })
  const drawnGroups = computed(() =>
    capGroups(groups.value, collapsed.value, limit.value, new Set([...expanded.value, ...opened.value])),
  )
  /** The rows of the groups that are not folded, in their order, and those of them that are drawn. */
  const rowIds = computed(() =>
    groups.value.filter((g) => !collapsed.value.includes(g.key)).flatMap((g) => g.rows.map((i) => i.id)),
  )
  const drawnIds = computed(() => drawnGroups.value.flatMap((g) => g.rows.map((i) => i.id)))
  /** Draw more rows; focus goes to the first new one, as the button moves down or goes. */
  const showMore = async () => {
    const before = new Set(drawnIds.value)
    limit.value += ROWS_DRAWN
    await nextTick()
    const first = drawnIds.value.find((id) => !before.has(id))
    if (first) focusName(first)
  }

  const refresh = () => {
    today.value = todayLocal()
    void store.refresh()
  }

  const newIssue = async () => {
    const [only, ...others] = filters.value.models
    const model = only !== undefined && only !== NO_MODEL && others.length === 0 ? items.value.models.find((m) => m.value === only) : undefined
    rememberOpener()
    const made = await editor.openNew(model ? { id: model.value, name: model.title } : null)
    if (!alive) return
    if (made) await openIssue(made.issueId, ISSUE_COPY.created(made.name))
    else await returnFocus()
  }
  const editIssue = async (id: string) => {
    rememberOpener()
    const edited = await editor.openEdit(id)
    if (!alive) return
    if (edited) say(ISSUE_COPY.saved(edited.name))
    await returnFocus()
  }

  // ── Messages ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The page's one message. `seq` keys the snackbar, so each message is a new one with its full timeout. */
  interface Snack {
    show: boolean
    message: string
    /** The status changes that take the last one back; none for a message without Undo. */
    undo: IssueStatusWrite[]
    seq: number
  }
  const snack = ref<Snack>({ show: false, message: '', undo: [], seq: 0 })
  const say = (message: string, undo: IssueStatusWrite[] = []) => {
    snack.value = { show: true, message, undo, seq: snack.value.seq + 1 }
  }
  const sayFailure = (reason: IssueWriteFailure) => say(issueErrorMessage(reason))
  /** A write asked for by a form in an expanded row: its failure is said also when the row is closed by then. */
  const saved = async (write: Promise<IssueWriteResult>): Promise<boolean> => {
    const result = await write
    if (!result.ok) sayFailure(result.reason)
    return result.ok
  }

  // ── Focus ────────────────────────────────────────────────────────────────────────────────────────────────────────

  const main = ref<HTMLElement | null>(null)
  /** The row that had focus last. */
  let focusRow: string | null = null
  const onFocusIn = (event: FocusEvent) => {
    focusRow = (event.target as HTMLElement).closest<HTMLElement>('[data-issue]')?.dataset.issue ?? null
  }
  const rowElement = (id: string) => main.value?.querySelector<HTMLElement>(`.issues-row[data-issue="${CSS.escape(id)}"]`)
  const detailElement = (id: string) =>
    main.value?.querySelector<HTMLElement>(`.issues-detail-row[data-issue="${CSS.escape(id)}"]`) ?? null
  const focusName = (id: string) => rowElement(id)?.querySelector<HTMLElement>('.issues-name')?.focus()

  /** Focus is nowhere: what had it was removed or disabled while its write ran, or is in a dialog that is closing. */
  const focusLost = () => {
    const active = document.activeElement
    return !active || active === document.body || active.closest('.v-overlay:not(.v-overlay--active)') !== null
  }

  // Runs before the rows are taken out of the page, so it still sees whether focus was in one of them.
  watch(drawnIds, async (now, before) => {
    if (focusRow === null || now.includes(focusRow) || !before.includes(focusRow)) return
    const active = document.activeElement
    // Focus went somewhere of its own since, such as the search that hides the row: it stays there.
    if (!focusLost() && active?.closest<HTMLElement>('[data-issue]')?.dataset.issue !== focusRow && !active?.closest('.v-overlay')) return
    const at = before.indexOf(focusRow)
    const still = new Set(now)
    const next = before.slice(at + 1).find((id) => still.has(id)) ?? before.slice(0, at).findLast((id) => still.has(id))
    await nextTick()
    if (next) focusName(next)
    else main.value?.focus()
  })

  /**
   * After a write to a row that is still listed: focus lost with a button goes to what `find` names, without moving
   * the list, or else to the row's name.
   */
  const keepFocus = async (id: string, find?: () => HTMLElement | null) => {
    await nextTick()
    if (!focusLost()) return
    const element = find?.()
    if (element) element.focus({ preventScroll: true })
    else if (rowElement(id)) focusName(id)
    else if (drawnIds.value.length > 0) main.value?.focus()
  }
  const firstAction = (id: string) => () =>
    detailElement(id)?.querySelector<HTMLElement>('.issue-actions button:not(:disabled)') ?? null

  /** Where focus was when a dialog opened: it returns there on Cancel. */
  let opener: HTMLElement | null = null
  const rememberOpener = () => {
    opener = document.activeElement as HTMLElement | null
  }
  const returnFocus = async () => {
    await nextTick()
    if (opener?.isConnected) opener.focus()
  }

  // A row that a filter or a folded group hides loses its tick.
  watch(rowIds, (now) => {
    const ids = new Set(now)
    if (selected.value.some((id) => !ids.has(id))) selected.value = selected.value.filter((id) => ids.has(id))
  })

  // ── Expanded rows ────────────────────────────────────────────────────────────────────────────────────────────────

  watch(expanded, (now, before) => {
    for (const id of before) if (!now.includes(id)) store.dropDetail(id)
    opened.value = [...new Set([...opened.value, ...now])]
    for (const id of now) {
      if (before.includes(id) || store.detailOf(id)) continue
      void store.fetchDetail(id).then((outcome) => {
        // One closed again, or deleted here, meanwhile needs no message.
        if (outcome !== 'gone' || !expanded.value.includes(id)) return
        expanded.value = expanded.value.filter((one) => one !== id)
        say(ISSUE_COPY.issueGone)
      })
    }
  })

  // ── Status ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * What takes a status change back. It is held to the revision the change made, so it never undoes what someone else
   * did since.
   */
  const undoOf = (issue: IssueRecord): IssueStatusWrite => ({
    id: issue.id,
    expectedRev: issue.rev + 1,
    change: { status: issue.status, ...(issue.statusNote ? { note: issue.statusNote } : {}) },
  })
  /** "Closed as fixed. 2 linked exposures are still live." */
  const closedMessage = (message: string, issues: IssueRecord[]): string => {
    const live = liveExposureCount(...issues.map((i) => store.issueOf(i.id) ?? i))
    return live > 0 ? `${message} ${ISSUE_COPY.stillLive(live)}` : message
  }
  /** The message, and that a note typed for an issue the change took off the list is kept. */
  const withKeptNotes = (message: string, ids: string[]): string => {
    const listed = new Set(shown.value.map((i) => i.id))
    const kept = ids.filter((id) => !listed.has(id) && store.draftOf(id, 'note')?.trim())
    return kept.length > 0 ? `${message} ${ISSUE_COPY.notesKept(kept.length)}` : message
  }

  const onSetStatus = async (issue: IssueRecord, change: IssueStatusChange) => {
    const result = await store.setStatus({ id: issue.id, expectedRev: issue.rev, change })
    const { id, name } = issue
    const done = (message: string, undo: IssueStatusWrite[] = []) => say(withKeptNotes(message, [id]), undo)
    if (!result.ok) sayFailure(result.reason)
    else if (change.status === 'open' && issue.status === 'closed') done(ISSUE_COPY.reopened(name))
    else if (change.status === 'open') done(ISSUE_COPY.backOpen(name), [undoOf(issue)])
    else if (change.status === 'in_progress') done(ISSUE_COPY.started(name), [undoOf(issue)])
    else if (change.status === 'on_hold') done(ISSUE_COPY.held(name), [undoOf(issue)])
    else {
      const message = change.closeReason === 'fixed' ? ISSUE_COPY.closedFixed([name]) : ISSUE_COPY.closedWontDo(name)
      done(closedMessage(message, [issue]), [undoOf(issue)])
    }
    await keepFocus(id, firstAction(id))
  }

  /** The message whose Undo was used: its button can be hit again while the message goes. */
  let undoneSeq = 0
  const undo = async () => {
    const { undo: writes, seq } = snack.value
    if (seq === undoneSeq) return
    undoneSeq = seq
    snack.value.show = false
    const results = await store.setStatuses(writes)
    const reasons = results.flatMap((r) => (r.ok ? [] : [r.reason]))
    const ids = writes.map((w) => w.id)
    const [first] = reasons
    if (!first) say(withKeptNotes(ISSUE_COPY.undone, ids))
    else if (writes.length === 1) sayFailure(first)
    else {
      const count = ISSUE_COPY.partlyUndone(writes.length - reasons.length, writes.length)
      say(withKeptNotes(`${count} ${issueErrorMessage(first)}`, ids))
    }
    if (ids.length === 1) await keepFocus(ids[0]!, firstAction(ids[0]!))
    else await focusAfterSelection()
  }
  /** Ctrl+Z (Cmd+Z) is the message's Undo while it shows: by Tab the button comes after the whole page. Never while typing. */
  const onUndoKey = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
    if (!snack.value.show || snack.value.undo.length === 0) return
    // A dialog keeps its own keys. The message is an overlay too, and its Undo button may have the focus.
    const elsewhere = 'input:not([type="checkbox"]), textarea, [contenteditable="true"], .v-overlay:not(.issues-snackbar)'
    if ((event.target as HTMLElement | null)?.closest?.(elsewhere)) return
    event.preventDefault()
    void undo()
  }
  onMounted(() => document.addEventListener('keydown', onUndoKey))
  onUnmounted(() => document.removeEventListener('keydown', onUndoKey))

  // ── Ticked rows ──────────────────────────────────────────────────────────────────────────────────────────────────

  const ticked = computed(() => groups.value.flatMap((g) => g.rows).filter((i) => selected.value.includes(i.id)))
  const tickedUnfinished = computed(() => ticked.value.filter(isUnfinished))
  const canCloseDuplicates = computed(() => ticked.value.length >= 2 && ticked.value.length <= MAX_DUPLICATES + 1)
  const closing = ref(false)

  const closeTicked = async () => {
    const issues = tickedUnfinished.value
    closing.value = true
    const results = await store.setStatuses(
      issues.map((i) => ({ id: i.id, expectedRev: i.rev, change: { status: 'closed', closeReason: 'fixed' } })),
    )
    closing.value = false
    const done = issues.filter((_, i) => results[i]!.ok)
    const failures = results.flatMap((r) => (r.ok ? [] : [r.reason]))
    const messages = [
      ...(done.length > 0 ? [closedMessage(ISSUE_COPY.closedFixed(done.map((i) => i.name)), done)] : []),
      ...(failures.length > 0 ? [ISSUE_COPY.notClosed(failures.length), issueErrorMessage(failures[0]!)] : []),
    ]
    say(withKeptNotes(messages.join(' '), done.map((i) => i.id)), done.map(undoOf))
    // Those that could not be closed stay ticked, to try again.
    selected.value = selected.value.filter((id) => !done.some((i) => i.id === id))
    await focusAfterSelection()
  }
  const clearSelection = async () => {
    selected.value = []
    await focusAfterSelection()
  }
  /** The selection line goes with its last tick, and the focus on its buttons with it. */
  const focusAfterSelection = async () => {
    await nextTick()
    if (!focusLost()) return
    const [first] = rowIds.value
    if (first) focusName(first)
    else main.value?.focus()
  }

  // ── Closing as duplicates ────────────────────────────────────────────────────────────────────────────────────────

  /** The dialog's subject: the ticked issues, or the one issue to close as a duplicate of another. */
  type Duplicating = { ids: string[] } | { id: string }
  /** It outlives `duplicatesShown`, so the dialog keeps its words while it closes. */
  const duplicating = shallowRef<Duplicating>({ ids: [] })
  const duplicatesShown = ref(false)
  const duplicatesError = ref<string | null>(null)
  const duplicatesBusy = ref(false)
  const theDuplicate = computed(() => ('id' in duplicating.value ? (store.issueOf(duplicating.value.id) ?? null) : null))
  const duplicatesChoice = computed<IssueRecord[]>(() => {
    if ('id' in duplicating.value) return theDuplicate.value ? store.issues : []
    return duplicating.value.ids.map((id) => store.issueOf(id)).filter((i): i is IssueRecord => i !== undefined)
  })
  const askDuplicates = (subject: Duplicating) => {
    rememberOpener()
    duplicatesError.value = null
    duplicating.value = subject
    duplicatesShown.value = true
  }
  const cancelDuplicates = () => {
    duplicatesShown.value = false
    void returnFocus()
  }
  const closeDuplicates = async (survivorId: string) => {
    const survivor = store.issueOf(survivorId)
    const others = theDuplicate.value ? [theDuplicate.value] : duplicatesChoice.value.filter((i) => i.id !== survivorId)
    if (!survivor || others.length === 0) return
    duplicatesBusy.value = true
    duplicatesError.value = null
    const result = await store.closeAsDuplicates(survivorId, others.map((i) => ({ id: i.id, expectedRev: i.rev })))
    duplicatesBusy.value = false
    if (!result.ok) {
      // The issues were read again: with too few of them left there is nothing more to choose.
      if (duplicatesChoice.value.length >= 2) duplicatesError.value = issueErrorMessage(result.reason)
      else {
        duplicatesShown.value = false
        say(ISSUE_COPY.issueGone)
      }
      return
    }
    duplicatesShown.value = false
    // The ticked rows were the choice; closing one issue from its own row has nothing to do with them.
    if (!theDuplicate.value) selected.value = []
    const message = ISSUE_COPY.closedDuplicates(others.map((i) => i.name), survivor.name)
    say(withKeptNotes(message, others.map((i) => i.id)))
    await keepFocus(survivorId)
  }

  // ── Confirmations: delete, unlink, delete a note ─────────────────────────────────────────────────────────────────

  type Confirming =
    | { kind: 'delete'; issue: IssueRecord }
    | { kind: 'unlink'; issue: IssueRecord; link: IssueLink }
    | { kind: 'note'; issue: IssueRecord; entry: IssueEntry }
  /** What is asked. It outlives `confirmShown`, so the dialog keeps its words while it closes. */
  const confirming = shallowRef<Confirming | null>(null)
  const confirmShown = ref(false)
  const ask = (next: Confirming) => {
    rememberOpener()
    confirming.value = next
    confirmShown.value = true
  }
  const confirmView = computed(() => {
    const asked = confirming.value
    if (asked?.kind === 'unlink') {
      return {
        title: ISSUE_COPY.unlinkTitle,
        message: ISSUE_COPY.unlinkMessage(asked.link.name),
        confirmLabel: ISSUE_COPY.unlink,
        confirmColor: 'secondary' as const,
        confirmIcon: 'mdi-link-variant-off',
        icon: 'mdi-link-variant-off',
      }
    }
    if (asked?.kind === 'note') {
      return { title: ISSUE_COPY.deleteNoteTitle, message: ISSUE_COPY.deleteNoteMessage, confirmLabel: ISSUE_COPY.delete }
    }
    return { title: ISSUE_COPY.deleteTitle, message: ISSUE_COPY.deleteMessage(asked?.issue.name ?? ''), confirmLabel: ISSUE_COPY.delete }
  })
  const cancelConfirm = () => {
    confirmShown.value = false
    void returnFocus()
  }
  /**
   * Where focus goes once a link or a note is removed, worked out while it is still there: for a link the next one's
   * Unlink, else the one's before, else "Link a model…"; for a note the next own one's Edit, else the note field. One
   * that could not be removed keeps it.
   */
  const afterRemoval = (asked: Exclude<Confirming, { kind: 'delete' }>) => {
    const detail = () => detailElement(asked.issue.id)
    const [attribute, removed, button, last] =
      asked.kind === 'unlink'
        ? ['data-link', asked.link.id, '.issue-link-unlink', '.issue-link-model']
        : ['data-entry', asked.entry.id, '.issue-note-edit', '.issue-note-add textarea:not([aria-hidden="true"])']
    const ids = [...(detail()?.querySelectorAll(`[${attribute}]`) ?? [])].map((el) => el.getAttribute(attribute)!)
    const at = ids.indexOf(removed!)
    const order = [...ids.slice(at), ...(asked.kind === 'unlink' ? ids.slice(0, at).reverse() : [])]
    return (): HTMLElement | null => {
      for (const id of order) {
        const found = detail()?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(id)}"] ${button}`)
        if (found) return found
      }
      return detail()?.querySelector<HTMLElement>(last!) ?? null
    }
  }
  const onConfirmed = async () => {
    const asked = confirming.value
    confirmShown.value = false
    if (!asked) return
    const { id, rev, name } = asked.issue
    const next = asked.kind === 'delete' ? firstAction(id) : afterRemoval(asked)
    const result = await (asked.kind === 'delete'
      ? store.deleteIssue({ id, expectedRev: rev })
      : asked.kind === 'unlink'
        ? store.unlink(id, asked.link.id)
        : store.deleteNote(id, asked.entry.id))
    if (!result.ok) sayFailure(result.reason)
    else if (asked.kind === 'delete') {
      expanded.value = expanded.value.filter((one) => one !== id)
      say(ISSUE_COPY.deleted(name))
    }
    await keepFocus(id, next)
  }

  // ── Links to one issue ───────────────────────────────────────────────────────────────────────────────────────────

  let alive = true
  /** The issue being read to open its row. */
  let opening: string | null = null
  onUnmounted(() => {
    alive = false
    for (const id of expanded.value) store.dropDetail(id)
    if (opening) store.dropDetail(opening)
  })

  /**
   * Open an issue's row, reading the issue when the list does not hold it and widening the filters that hide it. The
   * message starts with `news`, when there is some.
   */
  const openIssue = async (id: string, news = '') => {
    const tell = (message = '') => {
      if (news || message) say([news, message].filter(Boolean).join(' '))
    }
    if (!store.issueOf(id)) {
      opening = id
      const outcome = await store.fetchDetail(id)
      if (!alive) return
      opening = null
      if (outcome !== 'ready') {
        store.dropDetail(id)
        tell(outcome === 'gone' ? ISSUE_COPY.issueGone : ISSUE_COPY.issueLoadFailed)
        return
      }
    }
    const issue = store.issueOf(id)
    if (!issue) return
    if (matchesIssueFilters(issue, filters.value, today.value)) tell()
    else {
      filters.value = { ...DEFAULT_ISSUE_FILTERS, status: isUnfinished(issue) ? 'unfinished' : 'all' }
      tell(ISSUE_COPY.filtersChanged)
    }
    collapsed.value = []
    expanded.value = [id]
    await nextTick()
    if (!alive) return
    focusName(id)
    rowElement(id)?.scrollIntoView?.({ block: 'center' })
  }

  /** A linked issue whose list could not be read: it opens after the next read that succeeds. */
  let waitingLink: string | null = null
  watch(
    () => store.listState,
    (state) => {
      if (state !== 'ready' || !waitingLink) return
      const id = waitingLink
      waitingLink = null
      void openIssue(id)
    },
  )

  /** Apply `?model=<id>`, `?severity=<level>` and `?issue=<id>` once, on a list read for it, and drop them from the address. */
  const applyDeepLink = async (query: LocationQuery, reading: Promise<unknown>) => {
    const link = parseIssuesDeepLink(query)
    const rest = { ...query }
    delete rest.model
    delete rest.severity
    delete rest.issue
    void router.replace({ query: rest })
    if (link.model || link.severity) {
      filters.value = {
        ...DEFAULT_ISSUE_FILTERS,
        models: link.model ? [link.model] : [],
        severities: link.severity ? [link.severity] : [],
      }
    }
    if (!link.issue) return
    waitingLink = null
    await reading
    // Only from a list that was read: rows held from before are older than the link.
    const settled = await store.whenListSettled()
    if (!alive) return
    if (settled) await openIssue(link.issue)
    else waitingLink = link.issue
  }

  onMounted(() => {
    const reading = store.fetchAll()
    if (hasIssuesDeepLink(route.query)) void applyDeepLink(route.query, reading)
  })
  watch(
    () => route.query,
    (query) => {
      if (route.path === '/issues' && hasIssuesDeepLink(query)) void applyDeepLink(query, store.fetchAll())
    },
  )
</script>

<template>
  <v-container class="issues-page pa-0 ma-0" fluid>
    <PageShell class="issues-shell">
      <div class="issues-bar">
        <IssueFilterBar
          v-model:filters="filters"
          v-model:group-by="groupBy"
          :clear-label="clearLabel"
          :clear-shown="clearShown"
          :counts="counts"
          :items="items"
          :loading="store.listState === 'loading'"
          @clear="clearFilters"
          @new-issue="newIssue"
          @refresh="refresh"
        />
        <NotesRow v-if="refreshFailed || (hidden > 0 && pageState === 'list') || store.truncated">
          <span v-if="refreshFailed" class="issues-refresh-failed" role="status">
            <span class="note-text">{{ ISSUE_COPY.refreshFailed }}</span>
            <v-btn class="text-none ml-2" color="secondary" size="small" variant="text" @click="refresh">{{ ISSUE_COPY.tryAgain }}</v-btn>
          </span>
          <span v-if="hidden > 0 && pageState === 'list'" class="issues-hidden">
            <span class="note-text">{{ ISSUE_COPY.hiddenByFilters(hidden) }}</span>
            <v-btn class="issues-show-all text-none" color="secondary" size="small" variant="text" @click="showAll">{{ ISSUE_COPY.showAll }}</v-btn>
          </span>
          <span v-if="store.truncated" class="issues-truncated note-text">{{ ISSUE_COPY.truncated(store.issues.length) }}</span>
        </NotesRow>
      </div>

      <div class="issues-box">
        <div class="issues-split">
        <aside
          v-if="store.issues.length > 0 && pageState !== 'forbidden'"
          :class="['issues-spread-col', { 'issues-spread-col--rail': !spreadOpen }]"
        >
          <IssueSpreadPanel v-model:by="spreadBy" v-model:open="spreadOpen" :rows="spreadRows" @toggle="onSpreadToggle" />
        </aside>
        <div ref="main" :aria-label="ISSUE_COPY.pageTitle" class="issues-main" role="region" tabindex="-1" @focusin="onFocusIn">
          <StateBlock v-if="pageState === 'forbidden'" class="issues-forbidden" icon="mdi-lock-outline" :title="ISSUE_COPY.forbidden" />
          <div v-else-if="pageState === 'loading'" class="issues-loading pa-3">
            <v-skeleton-loader v-for="n in 5" :key="n" class="mb-1" type="list-item-two-line" />
          </div>
          <StateBlock
            v-else-if="pageState === 'failed'"
            class="issues-failed"
            failed
            icon="mdi-alert-circle-outline"
            :title="ISSUE_COPY.loadFailed"
          >
            <v-btn class="mt-3" color="secondary" variant="outlined" @click="refresh">{{ ISSUE_COPY.tryAgain }}</v-btn>
          </StateBlock>
          <StateBlock
            v-else-if="pageState === 'empty'"
            class="issues-empty"
            :hint="ISSUE_COPY.issueVsRisk"
            icon="mdi-alert-outline"
            :title="ISSUE_COPY.empty"
          >
            <v-btn class="mt-3" color="secondary" prepend-icon="mdi-plus" variant="outlined" @click="newIssue">{{ ISSUE_COPY.newIssue }}</v-btn>
          </StateBlock>
          <StateBlock
            v-else-if="pageState === 'filtered-empty'"
            class="issues-filtered-empty"
            icon="mdi-filter-variant-remove"
            :title="issueFiltersActive(filters) ? ISSUE_COPY.filteredEmpty : ISSUE_COPY.noneUnfinished"
          >
            <v-btn class="mt-3" color="secondary" variant="outlined" @click="clearFilters">{{ clearLabel }}</v-btn>
          </StateBlock>

          <IssueTable
            v-else
            v-model:collapsed="collapsed"
            v-model:expanded="expanded"
            v-model:selected="selected"
            v-model:sort="sort"
            :groups="drawnGroups"
            :show-model="showModel"
            :today="today"
          >
            <template #detail="{ issue }">
              <IssueDetail
                :add-note="(text) => saved(store.addNote(issue.id, text))"
                :issue="issue"
                :link-model="(modelId) => saved(store.link(issue.id, [modelId]))"
                :save-note="(entryId, text) => saved(store.updateNote(issue.id, entryId, text))"
                @delete="ask({ kind: 'delete', issue })"
                @delete-note="(entry) => ask({ kind: 'note', issue, entry })"
                @duplicate-of="askDuplicates({ id: issue.id })"
                @edit="editIssue(issue.id)"
                @open="(to) => router.push(to)"
                @open-issue="openIssue"
                @set-status="(change) => onSetStatus(issue, change)"
                @unlink="(link) => ask({ kind: 'unlink', issue, link })"
              />
            </template>
          </IssueTable>
          <div v-if="pageState === 'list' && drawnIds.length < rowIds.length" class="issues-more">
            <span class="issues-more-count" role="status">{{ ISSUE_COPY.showingRows(drawnIds.length, rowIds.length) }}</span>
            <v-btn class="issues-show-more text-none" color="secondary" size="small" variant="text" @click="showMore">{{ ISSUE_COPY.showMore }}</v-btn>
          </div>
        </div>
        </div>

        <!-- Below the table, so ticking a row never moves the rows. The announcement is always there to be changed. -->
        <span class="d-sr-only" role="status">{{ ticked.length > 0 ? ISSUE_COPY.selected(ticked.length) : '' }}</span>
        <div v-if="ticked.length > 0" :aria-label="ISSUE_COPY.selection" class="issues-selection" role="group">
          <span aria-hidden="true" class="issues-selection-count">{{ ISSUE_COPY.selected(ticked.length) }}</span>
          <v-btn
            class="issues-close-fixed text-none"
            color="secondary"
            :disabled="tickedUnfinished.length === 0"
            :loading="closing"
            size="small"
            variant="text"
            @click="closeTicked"
          >{{ ISSUE_COPY.closeAsFixed }}</v-btn>
          <v-btn
            class="issues-close-duplicates text-none"
            color="secondary"
            :disabled="!canCloseDuplicates || closing"
            size="small"
            variant="text"
            @click="askDuplicates({ ids: ticked.map((i) => i.id) })"
          >{{ ISSUE_COPY.closeAsDuplicates }}</v-btn>
          <v-btn class="issues-clear-selection text-none" color="secondary" :disabled="closing" size="small" variant="text" @click="clearSelection">
            {{ ISSUE_COPY.clearSelection }}
          </v-btn>
          <span v-if="!canCloseDuplicates" class="issues-selection-hint">{{ ISSUE_COPY.duplicatesLimit(MAX_DUPLICATES) }}</span>
        </div>
      </div>
    </PageShell>

    <ConfirmDeleteDialog v-bind="confirmView" :show="confirmShown" @delete:canceled="cancelConfirm" @delete:confirmed="onConfirmed" />
    <CloseDuplicatesDialog
      :busy="duplicatesBusy"
      :duplicate="theDuplicate"
      :error="duplicatesError"
      :issues="duplicatesChoice"
      :show="duplicatesShown"
      @cancel="cancelDuplicates"
      @confirm="closeDuplicates"
    />

    <v-snackbar :key="snack.seq" v-model="snack.show" class="issues-snackbar" timeout="8000">
      {{ snack.message }}
      <template v-if="snack.undo.length > 0" #actions>
        <v-btn aria-keyshortcuts="Control+Z Meta+Z" class="issues-undo" variant="text" @click="undo">{{ ISSUE_COPY.undo }}</v-btn>
      </template>
    </v-snackbar>
  </v-container>
</template>

<style scoped>
  .issues-bar {
    flex: none;
    padding: 12px 16px 8px;
  }
  /* The table and the line for its ticked rows, in one bordered box under the bar. */
  .issues-box {
    position: relative;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: 0;
    margin: 0 16px 12px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: hidden;
  }
  .issues-split {
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
  }
  .issues-spread-col {
    position: relative;
    flex: 0 0 300px;
    min-width: 0;
    border-right: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    overflow-y: auto;
  }
  /* Collapsed to its rail: the table takes the rest. */
  .issues-spread-col--rail {
    flex-basis: 40px;
    overflow: hidden;
  }
  /* Below 960px the panel stacks above the table. */
  @media (max-width: 959.98px) {
    .issues-split {
      flex-direction: column;
    }
    .issues-spread-col,
    .issues-spread-col--rail {
      flex: none;
      max-height: 50%;
      border-right: 0;
      border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    }
  }
  /* The message stands clear of an expanded issue's buttons and of the line for the ticked rows. */
  .issues-snackbar {
    margin-bottom: 64px;
  }
  /* The scrolling part is positioned: the hidden texts in it then overflow it, not the shell. */
  .issues-main {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    /* An expanded issue sizes itself by this part's width; what takes focus stays clear of the sticky head and foot. */
    container-type: inline-size;
    scroll-padding: 40px 0 56px;
  }
  /* The list's last line, held at the left while a narrow window scrolls the columns. */
  .issues-more {
    position: sticky;
    left: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100cqi;
    padding: 6px 12px;
  }
  .issues-more-count {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .issues-main:focus {
    outline: none;
  }
  .issues-selection {
    flex: none;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    padding: 6px 12px;
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .issues-selection-count {
    font-weight: 500;
  }
  .issues-selection-hint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
</style>
