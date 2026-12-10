/**
 * This process's running saves and its reads of the platform model into the files, per model folder (by its real path).
 * A change set waits while either is, so a save the person approved never carries a set written after the approval; a
 * save waits while a read is, so it never pushes files a read is replacing. Each holds its own token, ended in a
 * `finally`. An entry older than `STALE_MS` no longer blocks (a stuck save must not stop every turn until a restart).
 * Saves in other processes are fenced by the save itself, through the journal.
 */
import fs from 'node:fs/promises'

export const STALE_MS = 10 * 60 * 1000
const POLL_MS = 200

type SaveState = 'running' | 'reading'
const saves = new Map<string, Map<symbol, { state: SaveState; since: number }>>()

const realOf = async (dir: string): Promise<string> => fs.realpath(dir).catch(() => dir)

/** A save or a read starts for the folder. Pass the token to `endSave`, in a `finally`. */
export async function beginSave(dir: string, state: SaveState, now: number = Date.now()): Promise<symbol> {
  const key = await realOf(dir)
  const token = Symbol(state)
  const entries = saves.get(key) ?? new Map()
  entries.set(token, { state, since: now })
  saves.set(key, entries)
  return token
}

/** That save ended, however it ended. */
export async function endSave(dir: string, token: symbol): Promise<void> {
  const key = await realOf(dir)
  const entries = saves.get(key)
  entries?.delete(token)
  if (entries?.size === 0) saves.delete(key)
}

/** The folder's live registrations. Stale entries are dropped, with a line on stderr. */
async function live(dir: string, now: number): Promise<Array<{ token: symbol; state: SaveState }>> {
  const key = await realOf(dir)
  const entries = saves.get(key)
  if (!entries) return []
  for (const [token, entry] of entries) {
    if (now - entry.since <= STALE_MS) continue
    entries.delete(token)
    process.stderr.write('[dethereal] a save registered more than 10 minutes ago no longer blocks interview turns\n')
  }
  if (entries.size === 0) saves.delete(key)
  return [...entries].map(([token, entry]) => ({ token, state: entry.state }))
}

/** Whether a running save or a read holds the folder now. */
export async function saveBusy(dir: string, now: number = Date.now()): Promise<boolean> {
  return (await live(dir, now)).length > 0
}

/** Whether a read of the platform model into the folder runs now. */
export async function readBusy(dir: string, now: number = Date.now()): Promise<boolean> {
  return (await live(dir, now)).some((e) => e.state === 'reading')
}

/** Wait until no save holds the folder, or the deadline (epoch ms) passes. */
export async function awaitPushIdle(dir: string, deadline: number, now: () => number = Date.now): Promise<'idle' | 'push_running'> {
  for (;;) {
    if (!(await saveBusy(dir, now()))) return 'idle'
    if (now() + POLL_MS > deadline) return 'push_running'
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}

/** Tests only: forget every registration. */
export function resetSavesForTest(): void {
  saves.clear()
}
