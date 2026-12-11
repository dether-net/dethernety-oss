import { ref } from 'vue'

/** The HTTP link has no timeout: a save is waited for this long, then the view lets go of it. */
export const SAVE_WAIT_MS = 60_000
export const SAVE_OUTAGE = 'Could not save. Your changes are kept.'
export const SAVE_TIMED_OUT = 'The save did not finish in time. Your changes are kept; Save again to retry.'
export const SAVE_WAITING = 'Waiting for the earlier save to finish'

/** What waiting for one save came to. */
export type SaveOutcome<T> =
  | { result: T }
  /** The edits it held stopped being wanted while it waited (Revert, Discard, or the view closing). */
  | { result: null }
  | { error: unknown }
  | { timedOut: true }
  /** The view went (or a newer save took over) before it settled: nothing to show. */
  | { superseded: true }

/**
 * Saves one at a time, each sent only after the one before it settled, even after the view stopped waiting for that
 * one, so a late answer never lands after a newer save; each waited for a bounded time; and none sent once its edits
 * stopped being wanted.
 */
export function createSaveQueue() {
  let run = 0
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  // The last save sent, until it settles: the next one waits for it.
  let inFlight: Promise<void> | null = null
  /** The save running now has not been sent yet: it waits for an earlier one that has not settled. */
  const waiting = ref(false)

  const enqueue = async <T>(send: () => Promise<T>): Promise<SaveOutcome<T>> => {
    const myRun = ++run
    const startedIn = generation
    const previous = inFlight
    waiting.value = previous !== null
    const sending: Promise<T | null> = (async () => {
      if (previous) await previous
      if (myRun === run) waiting.value = false
      if (startedIn !== generation) return null
      return send()
    })()
    const settled = sending.then(() => undefined, () => undefined)
    inFlight = settled
    void settled.then(() => { if (inFlight === settled) inFlight = null })
    const waited = new Promise<{ timedOut: true }>(resolve => {
      timer = setTimeout(() => resolve({ timedOut: true }), SAVE_WAIT_MS)
    })
    const outcome = await Promise.race([
      sending.then(result => ({ result }), (error: unknown) => ({ error })),
      waited,
    ])
    clearTimeout(timer)
    if (myRun !== run) return { superseded: true }
    return outcome as SaveOutcome<T>
  }

  /** The edits a waiting save holds stopped being wanted: it sends nothing. */
  const drop = () => { generation++ }

  /** On unmount: no answer is shown, and a save still waiting sends nothing. */
  const dispose = () => {
    run++
    generation++
    clearTimeout(timer)
  }

  return { waiting, enqueue, drop, dispose }
}
