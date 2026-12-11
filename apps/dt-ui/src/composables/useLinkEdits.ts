import { computed, ref } from 'vue'
import type { LinkValuesRunResult } from '@dethernety/dt-core'
import { pairKey, useLinkValuesStore, type ItemEdits, type Refusal } from '@/stores/linkValuesStore'
import {
  createSaveQueue,
  SAVE_OUTAGE as OUTAGE,
  SAVE_TIMED_OUT as TIMED_OUT,
  SAVE_WAITING as WAITING,
} from '@/utils/saveQueue'

/** One link's edits, with the ids it is for: the key is never parsed back into them. */
export interface LinkEditEntry {
  holderId: string
  itemId: string
  edits: ItemEdits
}

/** How the lines count what changed: the expanded view counts items, Data holdings counts holdings. */
export interface LinkEditsWords {
  one: string
  many: string
  /** Whether a partial save names what it counts ("Saved 1 of 2 links"). */
  countPartial?: boolean
  /** The status line while edits are unsaved, in words of its own; else "<n> <noun> changed, not saved". */
  unsaved?: (n: number) => string
}

const noEdits = (): ItemEdits => ({ values: {}, heals: [], hidden: {} })

const isEmpty = (edits: ItemEdits): boolean =>
  Object.keys(edits.values).length === 0 && edits.heals.length === 0 && Object.keys(edits.hidden).length === 0 &&
  (edits.refusals?.length ?? 0) === 0 && !edits.unsent

/** What a view's status line says once, when a deleted item took unsaved edits with it. */
export const droppedWithItem = (name: string): string => `Unsaved changes for ${name} were dropped with it`

/**
 * Link edits held until a save sends them in one request, and the save itself: bounded, one at a time, queued behind
 * an earlier save that has not settled, and never sending edits that stopped being wanted while it waited.
 */
export function useLinkEdits(words: LinkEditsWords) {
  const store = useLinkValuesStore()
  const entries = ref(new Map<string, LinkEditEntry>())

  const entryOf = (holderId: string, itemId: string) => entries.value.get(pairKey(holderId, itemId))
  const editsOf = (holderId: string, itemId: string): ItemEdits => entryOf(holderId, itemId)?.edits ?? noEdits()
  const changed = (holderId: string, itemId: string): boolean => Object.keys(entryOf(holderId, itemId)?.edits.values ?? {}).length > 0
  const notSaved = (holderId: string, itemId: string): boolean => {
    const edits = entryOf(holderId, itemId)?.edits
    return !!edits && ((edits.refusals?.length ?? 0) > 0 || !!edits.unsent)
  }
  const changedEntries = computed(() => [...entries.value.values()].filter(entry => Object.keys(entry.edits.values).length > 0))
  const dirty = computed(() => changedEntries.value.length > 0)

  const saving = ref(false)
  const queue = createSaveQueue()
  /** The save running now has not been sent yet: it waits for an earlier one that has not settled. */
  const waiting = queue.waiting
  const savedLine = ref('')
  const errorLine = ref('')
  const counted = (n: number) => `${n} ${n === 1 ? words.one : words.many}`
  const statusLine = computed((): string => {
    if (saving.value) return waiting.value ? `${WAITING}…` : 'Saving…'
    if (savedLine.value) return savedLine.value
    const n = changedEntries.value.length
    if (n === 0) return ''
    return words.unsaved ? words.unsaved(n) : `${counted(n)} changed, not saved`
  })

  const setEdits = (holderId: string, itemId: string, next: ItemEdits) => {
    const key = pairKey(holderId, itemId)
    if (isEmpty(next)) entries.value.delete(key)
    else entries.value.set(key, { holderId, itemId, edits: next })
    savedLine.value = ''
    if (!dirty.value) errorLine.value = ''
  }

  const forget = (holderId: string, itemId: string) => {
    entries.value.delete(pairKey(holderId, itemId))
    if (!dirty.value) errorLine.value = ''
  }

  /** An item deleted from the model: its edits at every holder go. True when any of them was unsaved (`droppedWithItem`). */
  const forgetItem = (itemId: string): boolean => {
    const held = [...entries.value.entries()].filter(([, entry]) => entry.itemId === itemId)
    for (const [key] of held) entries.value.delete(key)
    if (!dirty.value) errorLine.value = ''
    return held.some(([, entry]) => Object.keys(entry.edits.values).length > 0)
  }

  /** An item's Discard: its edits go, and a save waiting with them sends nothing. */
  const discard = (holderId: string, itemId: string) => {
    queue.drop()
    forget(holderId, itemId)
  }

  /** Revert, or a Discard that closes: every edit goes, and a save waiting with them sends nothing. */
  const clear = () => {
    queue.drop()
    entries.value.clear()
    errorLine.value = ''
    savedLine.value = ''
  }

  /** Every link's edits as they are now, for an Undo. */
  const snapshot = (): Map<string, LinkEditEntry> =>
    new Map([...entries.value].map(([key, entry]) => [key, JSON.parse(JSON.stringify(entry)) as LinkEditEntry]))
  /** Puts back a snapshot: the edits as they were when it was taken. */
  const restore = (taken: Map<string, LinkEditEntry>) => {
    entries.value = new Map(taken)
    savedLine.value = ''
    if (!dirty.value) errorLine.value = ''
  }

  /** A line of the view's own, in the error line, until the next edit or save. */
  const report = (message: string) => {
    errorLine.value = message
  }

  /**
   * Saves every changed link; true when every link was written, judged from the write's own answer. Nothing runs while
   * a save runs, with nothing changed, or while the values are not read. With `action`, a save that did not write
   * everything says first that the action was not done, then why.
   */
  const save = async (ready: boolean, action?: string): Promise<boolean> => {
    const done = await send(ready)
    if (!done && action && errorLine.value) errorLine.value = `${action} was not done. ${errorLine.value}`
    return done
  }

  const send = async (ready: boolean): Promise<boolean> => {
    if (saving.value || !dirty.value || !ready) return false
    const sent = changedEntries.value.map(entry => ({ holderId: entry.holderId, itemId: entry.itemId }))
    const links = changedEntries.value.map(entry => ({ holderId: entry.holderId, dataItemId: entry.itemId, values: { ...entry.edits.values } }))
    saving.value = true
    errorLine.value = ''
    savedLine.value = ''
    const outcome = await queue.enqueue<LinkValuesRunResult>(() => store.save(links))
    // Unmounted meanwhile: nothing to show.
    if ('superseded' in outcome) return false
    saving.value = false
    if ('timedOut' in outcome) {
      // Saving again cannot help while the earlier save is unsettled: this one is still waiting to be sent.
      errorLine.value = waiting.value ? `${WAITING}. Your changes are kept.` : TIMED_OUT
      return false
    }
    if ('error' in outcome) {
      console.error('Link values could not be saved', outcome.error)
      errorLine.value = OUTAGE
      return false
    }
    const result = outcome.result
    if (result === null) return false
    if (result.stopCode) console.error('Link values were not saved', result.stopCode)
    const refusedAt = new Map<number, Refusal[]>()
    for (const r of result.refused) {
      refusedAt.set(r.index, [...(refusedAt.get(r.index) ?? []), { index: r.index, code: r.code, keys: r.keys }])
    }
    const unsentAt = new Set(result.unsent)
    const n = links.length
    // Counted from the indexes: the platform's own count leaves out links it found unchanged.
    const written = n - refusedAt.size - unsentAt.size
    sent.forEach(({ holderId, itemId }, index) => {
      if (refusedAt.has(index)) setEdits(holderId, itemId, { ...editsOf(holderId, itemId), refusals: refusedAt.get(index)!, unsent: false })
      else if (unsentAt.has(index)) setEdits(holderId, itemId, { ...editsOf(holderId, itemId), refusals: undefined, unsent: true })
      else forget(holderId, itemId)
    })
    const ofN = words.countPartial ? counted(n) : `${n}`
    if (written === n) savedLine.value = `Saved ${counted(n)}`
    else if (written === 0 && unsentAt.size > 0) errorLine.value = refusedAt.size > 0 ? `${OUTAGE} See the marked items.` : OUTAGE
    else if (unsentAt.size > 0) errorLine.value = `Saved ${written} of ${ofN}; the rest were not saved. Save again to retry.`
    else errorLine.value = `Saved ${written} of ${ofN}; the rest were refused. See the marked items.`
    return written === n
  }

  /** On unmount: no answer is shown, and a save still waiting sends nothing. */
  const dispose = () => {
    queue.dispose()
  }

  return {
    editsOf,
    changed,
    notSaved,
    changedEntries,
    dirty,
    saving,
    errorLine,
    statusLine,
    setEdits,
    discard,
    forgetItem,
    clear,
    save,
    report,
    snapshot,
    restore,
    dispose,
  }
}
