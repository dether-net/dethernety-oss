import { computed, markRaw, nextTick, onBeforeUnmount, reactive, ref, type Ref } from 'vue'
import { linkSaveBlockedReason, useLinkValuesStore } from '@/stores/linkValuesStore'
import { useLinkEdits, type LinkEditsWords } from '@/composables/useLinkEdits'
import { useItemFieldEdits } from '@/composables/useItemFieldEdits'
import { useLinkLeaveCheck } from '@/composables/useLinkLeaveGuard'
import { changeCount, withdrawLinkEdits } from '@/utils/linkEdits'

/** What the Data holdings dialog asks of its view. */
export interface HoldingsViewApi {
  revealNotSaved: () => Promise<void>
  focusStatus: () => Promise<void>
  focusSave: () => Promise<void>
  /** Back on Edit on the item, once the item's Data dialog has closed. */
  focusEditItem: () => Promise<void>
  /** An item is being deleted: where focus goes after, read while its rows are still shown. */
  itemDeleting: (itemId: string) => void
  /** It was deleted: a pane on it closes, the status line says what went with it, and focus goes as read before. */
  itemDeleted: (itemId: string, notice: string) => Promise<void>
  /** One item's holding: the Linked view grouped by item, its group open, focus on the holder's name. */
  focusHolding: (itemId: string, holderId: string) => Promise<void>
}

/** How the Data holdings view counts what changed: by holding, and its status line in a sentence. */
const HOLDING_WORDS: LinkEditsWords = {
  one: 'holding',
  many: 'holdings',
  countPartial: true,
  unsaved: n => (n === 1 ? '1 holding has unsaved changes' : `${n} holdings have unsaved changes`),
}

interface GuardedAction { run: () => unknown, name: string }

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/**
 * The model's data holdings, for the Data holdings dialog: the read of this model, the edits, and the guard every way
 * out of the dialog goes through. While the edits are unsaved, a way out asks first, before its action starts; a save
 * goes through the list of what it writes, and the action runs only after every link was written.
 */
export function useHoldings(options: {
  modelId: () => string
  view: Ref<HoldingsViewApi | null>
}) {
  const store = useLinkValuesStore()
  const edits = useLinkEdits(HOLDING_WORDS)
  // A data item's own fields, edited once per item when grouped by item: saved with the links, before them.
  const items = useItemFieldEdits()
  void store.ensure(options.modelId())

  // With no module recording values on them, the holdings show from the model alone, without waiting for the values
  // read; it still runs, and an item field it finds makes the view wait for it as with any module.
  const ready = computed(() => (store.status === 'ready' && store.modelId === options.modelId()) ||
    (store.contributionsStatus === 'ready' && !store.recordsValues && store.holdingsReady))
  // Not read: a read running for this model, else a failure, a read never started, or another model's values.
  const readState = computed((): 'loading' | 'error' | null => {
    if (ready.value) return null
    // The model is still being read (a load, or a node being created): loading, whatever the values read did.
    if (!store.holdingsReady) return 'loading'
    return store.status === 'loading' && store.modelId === options.modelId() ? 'loading' : 'error'
  })
  // What a link that opened the view hears once the contributions are known: shown, or unreadable (the read failed).
  // Null while they are read.
  const landing = computed((): 'shown' | 'unreadable' | null => {
    if (store.contributionsStatus === 'error') return 'unreadable'
    if (store.contributionsStatus !== 'ready') return null
    return 'shown'
  })
  // Another model's values in the store, failed or not, are never read again for this one: its own are read.
  const retry = () => {
    if (store.modelId === options.modelId() && store.status === 'error') void store.reload()
    else void store.ensure(options.modelId())
  }

  const dirty = computed(() => edits.dirty.value || items.dirty.value)
  const saving = computed(() => edits.saving.value || items.saving.value)
  const pendingAction = ref<GuardedAction | null>(null)
  const reviewOpen = ref(false)
  let afterReview: GuardedAction | null = null
  let returnFocus: Element | null = null

  /** Runs an action that leaves the dialog, asking first while the holding details are unsaved. */
  const guard = (run: () => unknown, name: string): unknown => {
    if (saving.value) return undefined
    if (!dirty.value) return run()
    returnFocus = document.activeElement
    pendingAction.value = { run, name }
    return undefined
  }

  const promptDetail = computed(() => {
    const entries = edits.changedEntries.value
    const itemEntries = items.changedEntries.value
    const contributions = store.contributions.map(({ contribution }) => contribution)
    const changes = entries.reduce((sum, entry) => sum + changeCount(contributions, entry.edits.values, store.linkValue(entry.holderId, entry.itemId)), 0) +
      itemEntries.reduce((sum, entry) => sum + Object.keys(entry.values).length, 0)
    const counted = [
      entries.length > 0 || itemEntries.length === 0 ? plural(entries.length, 'holding') : null,
      itemEntries.length > 0 ? plural(itemEntries.length, 'item') : null,
    ].filter(Boolean)
    return `${counted.join(', ')}, ${plural(changes, 'change')} not saved`
  })
  const saveBlockedReason = computed(() =>
    (readState.value ? linkSaveBlockedReason(readState.value) : undefined) ?? items.blockedReason.value)

  const keepEditing = async () => {
    pendingAction.value = null
    await nextTick()
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus()
  }
  const discardAndRun = async () => {
    const action = pendingAction.value
    pendingAction.value = null
    edits.clear()
    items.clear()
    await action?.run()
  }
  /** The prompt's save: it shows what will be written, and the action runs only after that list's Save wrote it all. */
  const reviewThenRun = () => {
    if (!ready.value || saveBlockedReason.value) return
    afterReview = pendingAction.value
    pendingAction.value = null
    reviewOpen.value = true
  }
  const openReview = () => {
    if (!dirty.value || saving.value || !ready.value || saveBlockedReason.value) return
    afterReview = null
    reviewOpen.value = true
  }
  // The list goes with the button that was focused: back to where the person was when the prompt opened it, else to
  // the view's Save.
  const reviewBack = async () => {
    const fromPrompt = afterReview !== null
    reviewOpen.value = false
    afterReview = null
    await nextTick()
    if (fromPrompt && returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus()
    else await options.view.value?.focusSave()
  }
  const reviewSave = async () => {
    // A read started while the list was open: nothing can be saved until it ends, and the list stays as it is.
    if (!ready.value) return
    const action = afterReview
    afterReview = null
    // The items first, then the links; each goes on whatever the other did, and the action runs only after both wrote
    // everything.
    const itemsOk = items.dirty.value ? await items.save(action?.name) : true
    const linksOk = edits.dirty.value ? await edits.save(ready.value, action?.name) : true
    const ok = itemsOk && linksOk
    reviewOpen.value = false
    if (ok) {
      if (action) await action.run()
      else await options.view.value?.focusStatus()
      return
    }
    await options.view.value?.revealNotSaved()
  }
  /** Keep current: the link keeps its value for this field, the text and its code alike. */
  const keepCurrent = (holderId: string, itemId: string, keys: string[]) => {
    const next = withdrawLinkEdits({
      contributions: store.contributions.map(({ contribution }) => contribution),
      shown: store.linkValue(holderId, itemId)?.values ?? {},
      conflicts: store.linkValue(holderId, itemId)?.conflicts,
      edits: edits.editsOf(holderId, itemId),
    }, keys)
    edits.setEdits(holderId, itemId, next)
    afterKeep()
  }
  /** Keep current for an item's own field: the stored value stays. */
  const keepItem = (itemId: string, key: string) => {
    items.revertItem(itemId, [key])
    afterKeep()
  }
  const afterKeep = () => {
    if (dirty.value) return
    // Nothing is left to save: the list goes, and an action waiting on it runs.
    reviewOpen.value = false
    const action = afterReview
    afterReview = null
    if (action) void action.run()
  }

  /** An item deleted from the model: its unsaved holdings and its own unsaved fields go. True when any were unsaved. */
  const dropItem = (itemId: string): boolean => {
    const hadFields = items.changed(itemId)
    items.revertItem(itemId)
    return edits.forgetItem(itemId) || hadFields
  }

  // Leaving the editor's route: the editor's guard asks here first.
  useLinkLeaveCheck({ saving, dirty, ask: proceed => { guard(proceed, 'Leave') } })
  onBeforeUnmount(() => {
    edits.dispose()
    items.dispose()
  })

  // A reactive facade, so a template reads it without `.value`. The edits stay raw: the view reads their refs.
  return reactive({
    edits: markRaw(edits),
    items: markRaw(items),
    keepItem,
    dropItem,
    ready,
    readState,
    landing,
    retry,
    dirty,
    saving,
    pendingAction,
    reviewOpen,
    guard,
    promptDetail,
    saveBlockedReason,
    keepEditing,
    discardAndRun,
    reviewThenRun,
    openReview,
    reviewBack,
    reviewSave,
    keepCurrent,
  })
}
