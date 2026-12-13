/**
 * The save as a journaled step machine: `started → clearing → pushing → pushed → done`. Each step is written to the
 * journal's save entry before its work, in a transaction of its own that first checks the entry is still this run's
 * at the step it expects (a compare-and-set on save id, step and run id), so two processes, or a retry and a run that
 * outlived its call, never both act. No lock is held while the platform is called.
 *
 * - A retry of a save with an outcome returns that outcome; one whose owner is alive gets `still_saving`; one whose
 *   owner is gone is taken over and resumed from its step, while the manifest still names the entry's model. The
 *   journal is this machine's own; an entry another sign-in made refuses every save (`other_sign_in`).
 * - Every save runs detached, one per model folder; a waiting call returns its reply, or `still_saving` past the call's
 *   time while it runs on. The push itself is never cut short: a run starts it only with time to spare, and waits for it.
 * - `done` records the outcome and clears `unpushed` only when no change set committed during the save (the record's
 *   `unpushed_gen` unchanged), on a verified record whose server keys are trusted; otherwise the list is kept whole,
 *   so the next save pushes it all again.
 * - A model with no platform id yet is imported: `started → folder → pushing → pushed → done`. An import is never sent
 *   twice on the save's own: whenever it cannot be told whether it reached the platform, the outcome is
 *   `import_unknown`, and the save refuses so until the person asks for the model to be made again (`reimport`).
 * - The push's id mapping is recorded whole with `pushed` (a push whose mapping could not fit is refused before it is
 *   sent), so a replay places every element by it, never by a guess.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { SplitModel, UnresolvedClass, UnresolvedControl } from '@dethernety/dt-core'
import { modulesForPush, pushRefusalDetail } from '../../utils/gates.js'
import { GENERAL_MODULE } from '../../utils/class-key.js'
import { checkPlatformChanges, fingerprintSplitModel, MODEL_PUSH_FIELDS, sentAttributePrints, type PlatformPrints } from '../../utils/platform-baseline.js'
import type { SettlementMode } from '../../utils/settlement-switch.js'
import { readPushPayload } from '../../utils/push-payload.js'
import { PLATFORM_ID } from '../../utils/platform-settings.js'
import { detachFromLocks, readChecked } from '../../utils/state-store.js'
import { beginSave, endSave, readBusy } from '../changes/push-state.js'
import { withInterviewLock, type InterviewBinding, type InterviewTx, type PushView } from '../record/index.js'
import { JournalLocationError } from '../record/journal.js'
import { SAVED_NAMES_MAX, savedNamesFor, type InterviewRecord, type LastSave } from '../record/schema.js'
import { CLEARED_BASIS, modelElementKeys } from '../turn/clears.js'
import { decideClear, payloadEntry, pendingClears, type PendingClear } from './clears.js'
import { entryBody, IDS_MOVED_MAX_BYTES, MAX_IDS_MOVED, readEntry, type Landing, type OutcomeCode, type OutcomeStatus, type SaveEntry, type SaveOutcome, type SaveStep } from './entry.js'
import { HOLDING_DETAILS_UNREAD, mappingOf, type ImportOutcome, type LiveModel, type SavePlatform } from './platform.js'
import { unchangedAnswers } from './answers.js'
import { deletionsOf, gateCodes, pendingDeletions, refusalField, type Deleting } from './update.js'
import { editsSeen, MAX_EDIT_ITEMS, withoutNulls } from './edits.js'
import { remapSplit, unitsOf } from './merge.js'
import { beforeDeadline, Late, within } from './deadline.js'
import { stepControls, type ControlRef, type ControlsDone } from './controls.js'
import { LockBusyError } from '../../utils/file-lock.js'
import { normaliseUnpushed, readUnpushed, remapUnpushed, removedIds, type UnpushedEntry } from '../changes/unpushed.js'
import { DATA_ITEMS_REL, DATAFLOWS_REL, MANIFEST_REL, MODEL_FILE_MAX as MANIFEST_MAX, SCOPE_REL, SMALL_FILE_MAX, STRUCTURE_REL } from '../changes/apply.js'
import { detachments, withoutDetached } from './detach.js'
import { baselinePrints, fetchModel, filesPrint, finalHash, runAfterSteps, stageBaseline, stageReexport, type Fetched, type Restaged } from './reexport.js'
import { remapLocalSidecars } from '../../utils/directory-utils.js'
import type { FolderChoice } from '../../tools/list-folders.tool.js'
import { fold, hashOf, shownName } from '../util.js'

/** This process's run: an owner whose run id is this one is alive exactly while its save runs here. */
export const RUN_ID = randomBytes(16).toString('hex')
/** An owner that has not moved for this long is treated as gone (a call that never settles; a pid reused). */
export const OWNER_STALE_MS = 30 * 60 * 1000
/** A call's time, less the margin its last commit needs. */
export const CALL_BUDGET_MS = 45_000 - 3_000
/** The clears' live reads made at once. */
const CLEAR_READS_AT_ONCE = 8
/** A save's run: its platform calls and its waits for the locks end by this, whoever waits for it (the push apart). */
const RUN_BUDGET_MS = 5 * 60 * 1000
/** The run's time a push needs left to start: a push is never raced against the deadline, so it starts only with this. */
const PUSH_RESERVE_MS = 60_000
/** The steps after a push (the read and `done`): their own time, however long the push took. */
const AFTER_PUSH_MS = 2 * 60 * 1000
/** Of that time, what the control step leaves to the read and `done`. */
const AFTER_CONTROLS_MS = 60_000

/** The saves running in this process, by folder and save id. */
const running = new Set<string>()
const runKey = (dir: string, saveId: string) => `${dir}\u0000${saveId}`

/** This process's running save per model folder (by its real path): one at a time. */
interface FolderRun {
  saveId: string
  /** The sign-in the save runs under: only it is shown the run's reply by a wait (`waitSave`). */
  binding: InterviewBinding | null
  /** Settles once the save is open (null), or with its reply (or what it threw) when it ended before. */
  opened: Promise<SaveReply | null | { error: unknown }>
  /** Settles when the run has ended: its reply, held for a waiting call, or what it threw. */
  done: Promise<{ reply: SaveReply } | { error: unknown }>
}
const slots = new Map<string, FolderRun>()

/** Whether a process is alive (EPERM: alive, someone else's). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether the entry's owner still runs it: here, by the registry; elsewhere, by its pid, until it goes stale. */
export function ownerAlive(dir: string, entry: SaveEntry, now: number, alive: (pid: number) => boolean = pidAlive): boolean {
  if (now - entry.step_at >= OWNER_STALE_MS) return false
  if (entry.owner.pid === process.pid) return entry.owner.run_id === RUN_ID && running.has(runKey(dir, entry.save_id))
  return alive(entry.owner.pid)
}

/**
 * The fence a change set meets: a save in progress (a verified entry with no outcome) refuses it, `push_running` while
 * its owner runs it, `save_unfinished` once that owner is gone (the save is to be retried, not waited on).
 */
export function saveFence(dir: string, push: PushView, now: number = Date.now()): 'push_running' | 'save_unfinished' | null {
  if (push.status !== 'ok') return null
  const entry = readEntry(push.body)
  if (!entry || entry.outcome || entry.step === 'done') return null
  return ownerAlive(dir, entry, now) ? 'push_running' : 'save_unfinished'
}

/** The dev fault hook's seam: around a step's platform call, and right after a step is committed. */
export interface FaultHook {
  call<T>(step: SaveStep, run: () => Promise<T>, deadline: number): Promise<T>
  committed(step: SaveStep): void
}

export type BackupRemoval = 'removed' | 'absent' | `refused:${string}`

export interface SaveDeps {
  platform: SavePlatform
  /** Who the journal is bound to, captured once for the whole run. */
  binding: InterviewBinding | null
  now?: () => number
  budgetMs?: number
  /** Removes a refused save's read backup; never throws. */
  removeReadBackup?: (dir: string, saveId: string) => Promise<BackupRemoval>
  /** Remembers the folder a first import landed in, for the next first push to offer; never throws. */
  rememberFolder?: (folderId: string) => Promise<unknown>
  fault?: FaultHook | null
  alive?: (pid: number) => boolean
  /**
   * The platform for the next step, from the session as it is now (a fresh context): null when it is not the one the
   * save started under (signed out, another identity or origin, or a session that cannot be used now). The save then
   * sends nothing more and stops at its next step, its entry left there for a retry; a step already under way still
   * records what it did.
   */
  session?: () => Promise<SavePlatform | null>
  /** The settlement mode the push gate judges with. */
  settlement?: SettlementMode
  /** Tests only: options for the interview transactions (a crash injected mid-commit). */
  testLock?: { testCrashAfterStagedFiles?: boolean }
  /** Tests only: called between a first import's two recording commits (the model in the entry, then the manifest). */
  onLanded?: () => void
}

export interface SaveInput {
  dir: string
  saveId: string
  deletions: number
  /** The first import's folder, when one is chosen (none: the top level). */
  folder?: FolderChoice | null
  /** After `import_unknown`, the person's word that the model is to be made again (a duplicate on the platform accepted). */
  reimport?: boolean
  /** A part-end save: the call returns once the save is open (`saving`), and its steps run in the background. */
  background?: boolean
  /** The deleted set the person approved, by its digest: when given, a save deleting any other set is refused. */
  deletionsDigest?: string
  /** Controls whose making is not known, that the person's word makes again (a duplicate on the platform accepted). */
  recreateControls?: ControlRef[]
}

export type SaveRefusal =
  | 'no_identity'
  | 'read_running'
  | 'not_model_dir'
  | 'journal_rejected'
  /** The journal holds a save another sign-in made: only that sign-in can finish it. */
  | 'other_sign_in'
  /** This machine's state folder, where the journal is, is inside the project (an agent there could write it). */
  | 'journal_in_project'
  /** This machine's state folder can't be placed (no project root, no absolute home) or is not a plain folder. */
  | 'journal_unavailable'
  /** A retry of an unfinished save named another deletion count than the one it started with. */
  | 'deletions_changed'
  /** A first import deletes nothing. */
  | 'deletions_mismatch'
  /** It cannot be told whether an earlier import reached the platform: made again only on the person's word (`reimport`). */
  | 'import_unknown'
  | 'reimport_not_needed'
  /** The session is not the one the save started under: it stopped where it was, for a retry once signed in again. */
  | 'session_changed'
  | 'busy'
  /** A wait-only call named no save this process runs: none runs, or it has ended (its outcome comes with a turn or read). */
  | 'save_not_running'

export type SaveReply =
  | {
      kind: 'outcome'
      save_id: string
      outcome: SaveOutcome
      /** What the save added to the platform and removed from it, by name (the first ones, with totals): where known. */
      added?: string[]
      removed?: string[]
      added_total?: number
      removed_total?: number
      /** The earlier save's outcome, not yet shown, returned alongside a new save's. */
      earlier?: SaveOutcome
      /** The refused save's read backup, removed after this save left nothing unsaved. */
      backup?: BackupRemoval
      /** Why the push gate refused the model: the server's own text, never recorded. */
      gate?: string
      /** With `deletions_mismatch`: the elements the push would delete, by name (at most 100), never recorded. */
      deleting?: Deleting[]
      /** A first import's failed steps, by name, never recorded. */
      failed_steps?: string[]
    }
  | { kind: 'still_saving'; save_id: string }
  /** A part-end save opened: its steps run in the background, its outcome comes with the next turn or read. */
  | { kind: 'saving'; save_id: string }
  /** Another save of the folder runs: this one is not taken (its changes go with the next save). */
  | { kind: 'busy'; save_id: string }
  /**
   * An earlier save did not finish: retried by its own `save_id`, with the deletions it started with; `deleting` names
   * what a save of the files deletes now, by the verified baseline (the retry's check counts again).
   */
  | { kind: 'save_unfinished'; save_id: string; deletions: number; deletions_digest?: string; deleting?: Deleting[]; deleting_count?: number }
  | { kind: 'refused'; code: SaveRefusal }

/** The save entry the transaction shows, as the save may act on it. */
type View =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'entry'; entry: SaveEntry }

function viewOf(push: PushView): View {
  if (push.status === 'ok') {
    const entry = readEntry(push.body)
    return entry ? { kind: 'entry', entry } : { kind: 'invalid' }
  }
  return { kind: 'none' }
}


/** The manifest with its model id set: null when it is not a manifest of ours, or holds another id already. */
export function manifestWithId(bytes: Buffer | null, modelId: string): string | null {
  if (!bytes) return null
  let m: { format?: unknown; model?: { id?: unknown } }
  try {
    m = JSON.parse(bytes.toString('utf8')) as typeof m
  } catch {
    return null
  }
  if (m?.format !== 'split' || !m.model || typeof m.model !== 'object') return null
  if (m.model.id !== null && m.model.id !== undefined && m.model.id !== modelId) return null
  return JSON.stringify({ ...m, model: { ...m.model, id: modelId } }, null, 2)
}

/** The manifest's model id: undefined when it is not a split manifest (or its id is not a platform id), null before the first import. */
async function manifestModelId(tx: InterviewTx): Promise<string | null | undefined> {
  const bytes = await tx.read(MANIFEST_REL, MANIFEST_MAX)
  if (!bytes) return undefined
  try {
    const m = JSON.parse(bytes.toString('utf8')) as { format?: unknown; model?: { id?: unknown } }
    if (m?.format !== 'split' || !m.model || typeof m.model !== 'object') return undefined
    const id = m.model.id
    if (id === null || id === undefined) return null
    return typeof id === 'string' && PLATFORM_ID.test(id) ? id : undefined
  } catch {
    return undefined
  }
}

/** The record's `unpushed_gen` as the save opens (0 for a record the journal does not vouch for). */
const genOf = (tx: InterviewTx): number => (tx.integrity === 'verified' ? (tx.record.unpushed_gen ?? 0) : 0)

const outcomeOf = (status: OutcomeStatus, code: OutcomeCode, extra: Partial<SaveOutcome> = {}): SaveOutcome => ({ status, code, ...extra })

/**
 * The deleted set's digest a save is held to: none when it deletes nothing (the count, checked first, allows only the
 * empty set, so a digest adds nothing there and a wrong one would refuse a save that deletes nothing), and none when
 * it is empty (as if not given: the count alone, as every save without a `deletions_pending` is checked).
 */
export function approvedDigest(deletions: number, digest: string | undefined): string | undefined {
  return deletions > 0 && digest ? digest : undefined
}

/** What a save carries from step to step within one run. */
interface Work {
  entry: SaveEntry
  modelId: string
  split?: SplitModel
  live?: LiveModel
  clears?: PendingClear[]
  sent?: PendingClear[]
  gate?: string
  /** Taken over from a gone owner at `pushing`: the import or update may have been sent. */
  replayed?: boolean
  /** The payload as read from the files, before the clears' nulls went in: the re-export's base. */
  readSplit?: SplitModel
  /** With `deletions_mismatch`: the elements the push would delete, by name, for the reply only. */
  deleting?: Deleting[]
  /** The payload's print (`filesPrint`), recorded with the push for a replay. */
  payloadPrint?: string
  /** `scope.json` as read with the payload (null: none). */
  scopeAtPush?: Buffer | null
  /** The push's local → platform ids, and what it could not bind. */
  mapping?: Map<string, string>
  unresolved?: { classes?: UnresolvedClass[]; controls?: UnresolvedControl[] }
  /** A first import's failed steps, by name: in the reply only. */
  failedSteps?: string[]
  /** The ids an earlier save's re-export moved, whose after-steps are redone once this save opens. */
  redo?: Map<string, string>
  /** That redo failed: the marker stays for the next save. */
  redoFailed?: boolean
  /** The control step's result: what it stepped, and the elements it attached controls to. */
  controls?: ControlsDone
}

class Lost extends Error {
  constructor(readonly reply: SaveReply) {
    super('the save entry is no longer this run\'s')
  }
}

const refused = (code: SaveRefusal): Lost => new Lost({ kind: 'refused', code })

/** The deps with a platform from the session as it is now, or null when it is not the save's. */
async function sessionNow(deps: SaveDeps): Promise<SaveDeps | null> {
  if (!deps.session) return deps
  const platform = await deps.session().catch(() => null)
  return platform ? { ...deps, platform } : null
}

/** The deps for the next step, with a platform from the session as it is now; a session not the save's stops it. */
async function nextStep(deps: SaveDeps): Promise<SaveDeps> {
  const fresh = await sessionNow(deps)
  if (!fresh) throw refused('session_changed')
  return fresh
}

/** The deadline an injected fault times out against: a call's, so the run goes on past it as after a slow platform. */
/**
 * A platform call at `step`, through the dev fault hook when there is one. An injected delay is bounded by a call's
 * time, not the run's, so `timeout_after:<step>` still means "the platform answers after the call's time".
 */
const faulted = <T>(deps: SaveDeps, step: SaveStep, run: () => Promise<T>, deadline: number, now: () => number): Promise<T> =>
  deps.fault ? deps.fault.call(step, run, Math.min(deadline, now() + CALL_BUDGET_MS)) : run()

/**
 * A save. Every save runs detached, one per model folder at a time. A part-end save (`background`) answers once it is
 * open (`saving`), or with the refusal it opened to; a waiting one answers with its reply, or `still_saving` past the
 * call's time while it runs on. Another save of the folder while one runs is `busy` (its changes go with the next save);
 * a waiting one waits for that save to end, then runs, within its time. A retry of the running save waits for it.
 */
export async function runSave(given: SaveInput, deps: SaveDeps): Promise<SaveReply> {
  if (!deps.binding) return { kind: 'refused', code: 'no_identity' }
  const input: SaveInput = { ...given }
  delete input.deletionsDigest
  const digest = approvedDigest(given.deletions, given.deletionsDigest)
  if (digest) input.deletionsDigest = digest
  const now = deps.now ?? Date.now
  const deadline = now() + (deps.budgetMs ?? CALL_BUDGET_MS)
  if (await readBusy(input.dir, now())) return { kind: 'refused', code: 'read_running' }
  const folder = await fs.realpath(input.dir).catch(() => input.dir)
  const waiting = !input.background
  for (let run = slots.get(folder); run; run = slots.get(folder)) {
    if (run.saveId === input.saveId) {
      // The same save sent again under another sign-in is never shown its outcome, as with the wait.
      if (!sameSignIn(run, deps.binding)) return { kind: 'refused', code: 'other_sign_in' }
      return waiting ? replyBy(run, input.saveId, deadline, now) : { kind: 'still_saving', save_id: input.saveId }
    }
    if (!waiting || (await within(run.done, deadline, now)) === null) return { kind: 'busy', save_id: input.saveId }
    // The other save has ended: a read may have started meanwhile.
    if (await readBusy(input.dir, now())) return { kind: 'refused', code: 'read_running' }
  }
  const run = start(input, deps, folder, deadline)
  if (waiting) return replyBy(run, input.saveId, deadline, now)
  const opened = await run.opened
  if (opened && 'error' in opened) throw opened.error
  return opened ?? { kind: 'saving', save_id: input.saveId }
}

/**
 * Wait for a save this process runs, by its folder and save id: its reply, or `still_saving` past the call's time. It
 * never starts, resumes or takes over a save, reads no model file and calls no platform: a save not running here (none,
 * another one, or one that has ended) is refused, `save_not_running`, and one another sign-in runs `other_sign_in`. So it
 * runs without asking, as its own tool (`interview_save_wait`).
 */
export async function waitSave(dir: string, saveId: string, binding: InterviewBinding | null, opts: { now?: () => number; budgetMs?: number } = {}): Promise<SaveReply> {
  if (!binding) return { kind: 'refused', code: 'no_identity' }
  const now = opts.now ?? Date.now
  const deadline = now() + (opts.budgetMs ?? CALL_BUDGET_MS)
  const folder = await fs.realpath(dir).catch(() => dir)
  const run = slots.get(folder)
  if (!run || run.saveId !== saveId) return { kind: 'refused', code: 'save_not_running' }
  if (!sameSignIn(run, binding)) return { kind: 'refused', code: 'other_sign_in' }
  return replyBy(run, saveId, deadline, now)
}

/** Whether a run was started under this sign-in: only then is its outcome shown to a call. */
const sameSignIn = (run: FolderRun, binding: InterviewBinding): boolean =>
  !!run.binding && run.binding.sub === binding.sub && run.binding.origin === binding.origin

/** A run's reply by the deadline (what it threw, thrown), or `still_saving` while it runs on. */
async function replyBy(run: FolderRun, saveId: string, deadline: number, now: () => number): Promise<SaveReply> {
  const ended = await within(run.done, deadline, now)
  if (ended === null) return { kind: 'still_saving', save_id: saveId }
  if ('error' in ended) throw ended.error
  return ended.reply
}

/** The folder's run, started detached; the slot holds it from now until it has ended. */
function start(input: SaveInput, deps: SaveDeps, folder: string, callDeadline: number): FolderRun {
  let opened!: (reply: SaveReply | null | { error: unknown }) => void
  const run = { saveId: input.saveId, binding: deps.binding, opened: new Promise<SaveReply | null | { error: unknown }>((resolve) => { opened = resolve }) } as FolderRun
  slots.set(folder, run)
  run.done = detachFromLocks(() => execute(input, deps, opened, callDeadline))
    .then((reply) => ({ reply }), (error: unknown) => {
      // Thrown before it opened: the part-end call is told the same (settling `opened` again changes nothing after).
      opened({ error })
      return { error }
    })
    .finally(() => {
      if (slots.get(folder) === run) slots.delete(folder)
    })
  return run
}

/** The steps before anything is sent: a throw there is the save's outcome, `failed`, and the next save runs fresh. */
const BEFORE_PUSH: ReadonlySet<SaveStep> = new Set(['started', 'clearing', 'folder'])
/** A crash a test injects throws instead of ending the process; the run passes it on untouched (see fault.ts). */
const processExit = (err: unknown): boolean => !!err && typeof err === 'object' && (err as Record<symbol, unknown>)[Symbol.for('dethereal.save.processExit')] === true

/**
 * One save's run: open it, then its steps, by the run's own deadline. A save no longer this run's answers what it says;
 * past the deadline, `still_saving` (the journal holds where it is). A throw before the push records the save
 * `failed` (nothing was sent: a fault there that repeats must not hold every later save); from the push on, the entry
 * stays at its step for the replay, as after a crash, and the throw goes to a waiting caller.
 */
async function execute(input: SaveInput, deps: SaveDeps, opened: (reply: SaveReply | null) => void, callDeadline: number): Promise<SaveReply> {
  const now = deps.now ?? Date.now
  const deadline = now() + RUN_BUDGET_MS
  const token = await beginSave(input.dir, 'running', now())
  const key = runKey(input.dir, input.saveId)
  let work: Work | undefined
  try {
    // The session as it is when the save opens.
    const fresh = await sessionNow(deps)
    if (!fresh) {
      const reply: SaveReply = { kind: 'refused', code: 'session_changed' }
      opened(reply)
      return reply
    }
    deps = fresh
    // Opened within the call's time (its lock wait included): a part-end call never waits longer for its answer.
    const o = await open(input, deps, Math.min(deadline, callDeadline), now)
    if ('reply' in o) {
      opened(o.reply)
      return o.reply
    }
    work = o.work
    running.add(key)
    opened(null)
    // An earlier save's after-steps a crash may have cut: redone (they are idempotent), never failing this save.
    if (o.work.redo?.size) await remapLocalSidecars(input.dir, o.work.redo).catch(() => { o.work.redoFailed = true })
    return await advance(input, deps, o.work, deadline, now, o.earlier)
  } catch (err) {
    if (err instanceof Lost) {
      opened(err.reply)
      return err.reply
    }
    if (err instanceof Late) return { kind: 'still_saving', save_id: input.saveId }
    if (work && BEFORE_PUSH.has(work.entry.step) && !processExit(err)) {
      const failed = await record(input, deps, work, outcomeOf('failed', 'push_failed'), now() + CALL_BUDGET_MS, now).catch(() => null)
      if (failed) return { kind: 'outcome', save_id: input.saveId, outcome: failed }
    }
    throw err
  } finally {
    running.delete(key)
    await endSave(input.dir, token)
  }
}

/** Settles when the folder's running save (if any) has ended: for tests, and the read. */
export async function saveEnded(dir: string): Promise<void> {
  const run = slots.get(await fs.realpath(dir).catch(() => dir))
  if (run) await run.done
}

/** On shutdown: wait, at most `boundMs`, for the running saves to end; the journal covers one cut short. */
export async function stopSaves(boundMs: number): Promise<void> {
  const ends = [...slots.values()].map((r) => r.done)
  if (!ends.length) return
  await within(Promise.allSettled(ends), Date.now() + boundMs)
}

/** The first transaction: a retry's outcome, a live owner, a takeover, or a new entry at `started`. */
async function open(
  input: SaveInput,
  deps: SaveDeps,
  deadline: number,
  now: () => number,
): Promise<{ reply: SaveReply } | { work: Work; earlier?: SaveOutcome }> {
  const alive = deps.alive ?? pidAlive
  /** `deleting`: a `save_unfinished` reply whose deletions are named after the lock (a whole-model read). */
  type Opened = { reply: SaveReply; deleting?: true } | { work: Work; earlier?: SaveOutcome }
  return withLocked<Opened>(input.dir, deps.binding, deadline, async (tx) => {
    const modelId = await manifestModelId(tx)
    if (modelId === undefined) return { reply: { kind: 'refused', code: 'not_model_dir' } }
    const importing = modelId === null
    // A save another sign-in left unfinished: nothing of this one is committed over it (the journal refuses it). One it
    // finished reads as none: this save's entry replaces it.
    if (tx.push.status === 'other_sign_in' && !tx.push.finished) return { reply: { kind: 'refused', code: 'other_sign_in' } }
    const view = viewOf(tx.push)
    if (view.kind === 'invalid') return { reply: { kind: 'refused', code: 'journal_rejected' } }
    const t = now()
    if (view.kind === 'entry') {
      const e = view.entry
      if (e.save_id === input.saveId) {
        if (e.outcome) return { reply: { kind: 'outcome', save_id: e.save_id, outcome: e.outcome, ...(tx.integrity === 'verified' ? savedNamesFor(tx.record, e.save_id) : {}) } }
        if (ownerAlive(input.dir, e, t, alive)) return { reply: { kind: 'still_saving', save_id: e.save_id } }
        // The deletions the person approved for this save are the ones it started with.
        if (e.deletions !== input.deletions || approvedDigest(e.deletions, e.deletions_digest) !== input.deletionsDigest) return { reply: { kind: 'refused', code: 'deletions_changed' } }
        // The model the save started on: an update's still the manifest's; an import's, once it has one, the manifest's
        // too (none yet: a crash between its two recording commits, which the takeover lands again).
        const changed = e.kind === 'update' ? modelId !== e.model_id : modelId !== null && modelId !== e.model_id
        if (changed) {
          // Finished as refused, so the folder's next save starts afresh on the manifest's model (its unpushed whole).
          const o = outcomeOf('refused', 'model_changed', e.model_id ? { model_id: e.model_id } : {})
          await tx.commit({ push: entryBody({ ...finished(e), step: 'done', step_at: t, outcome: o }) })
          return { reply: { kind: 'outcome', save_id: e.save_id, outcome: o } }
        }
        // The owner is gone: this run takes the save over where it stopped.
        const entry: SaveEntry = { ...e, owner: { pid: process.pid, run_id: RUN_ID }, step_at: t }
        await tx.commit({ push: entryBody(entry) })
        return { work: { entry, modelId: entry.model_id ?? modelId ?? '', ...(e.step === 'pushing' ? { replayed: true } : {}) } }
      } else if (!e.outcome) {
        if (ownerAlive(input.dir, e, t, alive)) return { reply: { kind: 'still_saving', save_id: e.save_id } }
        // What a save of the files deletes now is named while the earlier save has not pushed yet (after, its deletions are
        // done): read after the lock, so for display only (the retry's own check counts them again).
        return {
          reply: { kind: 'save_unfinished', save_id: e.save_id, deletions: e.deletions, ...(approvedDigest(e.deletions, e.deletions_digest) ? { deletions_digest: e.deletions_digest } : {}) },
          ...(e.step === 'started' || e.step === 'clearing' || e.step === 'pushing' ? { deleting: true as const } : {}),
        }
      }
    }
    const prior = view.kind === 'entry' && view.entry.save_id !== input.saveId ? view.entry : null
    const redo = tx.integrity === 'verified' && prior?.after_pending ? redoMapping(tx.record) : undefined
    if (importing) return openImport(input, tx, prior, t)
    // A new save of a model the platform has: nothing to make again.
    if (input.reimport) return { reply: { kind: 'refused', code: 'reimport_not_needed' } }
    const entry: SaveEntry = {
      save_id: input.saveId,
      kind: 'update',
      owner: { pid: process.pid, run_id: RUN_ID },
      step_at: t,
      step: 'started',
      deletions: input.deletions,
      ...(input.deletionsDigest ? { deletions_digest: input.deletionsDigest } : {}),
      gen: genOf(tx),
      model_id: modelId,
      ...(prior?.outcome?.status === 'refused' ? { refused_save_id: prior.save_id } : {}),
    }
    await tx.commit({ push: entryBody(entry) })
    const earlier = prior?.outcome && prior.acknowledged_by === undefined ? prior.outcome : undefined
    return { work: { entry, modelId: modelId!, ...(redo ? { redo } : {}) }, ...(earlier ? { earlier } : {}) }
  }).catch((err): Opened => {
    // This machine's state folder can't hold the journal: refused before anything is written.
    if (err instanceof JournalLocationError) return { reply: { kind: 'refused', code: err.code } }
    throw err
  }).then(async (r): Promise<Opened> => {
    if ('work' in r) deps.fault?.committed(r.work.entry.step)
    if ('reply' in r && r.deleting && r.reply.kind === 'save_unfinished') {
      const pending = await pendingDeletions(input.dir)
      if (pending) return { reply: { ...r.reply, deleting: pending.items, deleting_count: pending.count } }
    }
    return r
  })
}

/**
 * A new first import. Refused `import_unknown` while it cannot be told whether an earlier one reached the platform (an
 * earlier save recorded a model, or could not tell, while the manifest still has no id), until the person asks for the
 * model to be made again.
 */
async function openImport(
  input: SaveInput,
  tx: InterviewTx,
  prior: SaveEntry | null,
  t: number,
): Promise<{ reply: SaveReply } | { work: Work; earlier?: SaveOutcome }> {
  const refuse = (code: SaveRefusal) => ({ reply: { kind: 'refused' as const, code } })
  if (input.deletions !== 0 || input.deletionsDigest !== undefined) return refuse('deletions_mismatch')
  const unknown = prior !== null && (prior.outcome?.status === 'import_unknown' || prior.model_id !== undefined || prior.outcome?.model_id !== undefined)
  if (unknown && !input.reimport) return refuse('import_unknown')
  if (!unknown && input.reimport) return refuse('reimport_not_needed')
  const entry: SaveEntry = {
    save_id: input.saveId,
    kind: 'import',
    owner: { pid: process.pid, run_id: RUN_ID },
    step_at: t,
    step: 'started',
    deletions: 0,
    gen: genOf(tx),
  }
  await tx.commit({ push: entryBody(entry) })
  return { work: { entry, modelId: '' } }
}

/** Run the steps from the entry's own, to an outcome or to the deadline. */
async function advance(
  input: SaveInput,
  deps: SaveDeps,
  work: Work,
  deadline: number,
  now: () => number,
  earlier: SaveOutcome | undefined,
): Promise<SaveReply> {
  const reply = (outcome: SaveOutcome, extra: ReplyExtra = {}): SaveReply => ({
    kind: 'outcome', save_id: input.saveId, outcome, ...(earlier ? { earlier } : {}), ...(work.gate ? { gate: work.gate } : {}),
    ...(work.deleting ? { deleting: work.deleting } : {}),
    ...(work.failedSteps?.length ? { failed_steps: work.failedSteps } : {}), ...extra,
  })
  const finish = async (outcome: SaveOutcome) => reply(await record(input, deps, work, outcome, deadline, now))
  if (work.entry.kind === 'import') return advanceImport(input, deps, work, deadline, now, reply, finish)

  for (;;) {
    // Each step with a fresh platform from the session as it is now.
    deps = await nextStep(deps)
    switch (work.entry.step) {
      case 'started':
      case 'clearing': {
        await detachInFiles(input, deps, work, deadline, now)
        const checked = await check(input, deps, work, deadline, now)
        if (checked) return finish(checked)
        await step(input, deps, work, 'clearing', deadline, now, {
          read: (tx) => {
            work.clears = pendingClears(tx.record, tx.integrity)
          },
        })
        await clearChecks(deps, work, deadline, now)
        await step(input, deps, work, 'pushing', deadline, now)
        continue
      }
      case 'pushing': {
        // A replay at `pushing` may follow a push that landed: the check sees it as a change, the safe way round. The
        // record's clears are checked against the platform again, as `clearing` does: a null goes only where the platform
        // still holds the value the server wrote.
        if (!work.split) {
          const checked = await check(input, deps, work, deadline, now)
          if (checked) return finish(checked)
          work.clears = await withLocked(input.dir, deps.binding, deadline, async (tx) => pendingClears(tx.record, tx.integrity))
          await clearChecks(deps, work, deadline, now)
        }
        if (!mappingFits(work.split!)) return finish(outcomeOf('refused', 'mapping_too_large'))
        // Not started without time to spare; once started, waited for (a push cut short could be sent twice).
        if (deadline - now() < PUSH_RESERVE_MS) throw new Late()
        // The platform is read again right before the write, inside the push's call: an edit that landed since the check
        // would otherwise be overwritten by the update, unseen. Nothing is sent when it changed. That read also tells the
        // update which elements already hold the class and answers it sends: their answers are not written again (an
        // answer edited on the platform after that read is then kept, and the re-export reports it as the platform's).
        const pre: { outcome?: SaveOutcome } = {}
        let result
        try {
          result = await faulted(deps, 'pushing', async () => {
            const changed = await changedBeforeWrite(input, deps, work, deadline, now)
            if ('outcome' in changed) {
              pre.outcome = changed.outcome
              return null
            }
            return deps.platform.update(work.modelId, work.split!, { unchangedAnswers: unchangedAnswers(work.split!, changed.live) })
          }, deadline, now)
        } catch (err) {
          if (err instanceof Late) throw err
          return finish(outcomeOf('failed', 'push_failed'))
        }
        if (pre.outcome) return finish(pre.outcome)
        deadline = Math.max(deadline, now() + AFTER_PUSH_MS)
        if (!result?.success) return finish(outcomeOf('failed', 'push_failed'))
        work.mapping = mappingOf(result.idMapping)
        work.unresolved = { classes: result.unresolvedClasses, controls: result.unresolvedControls }
        await step(input, deps, work, 'pushed', deadline, now, { patch: pushRecord(work) })
        continue
      }
      case 'pushed':
        await step(input, deps, work, 'controls', deadline, now)
        continue
      case 'controls':
        work.controls = await controlsStep(input, deps, work, deadline, now)
        return fetchThenDone(input, deps, work, deadline, now, reply)
      default:
        // `folder` (a first import's step) and `done` without an outcome: not this save's to resume.
        return finish(outcomeOf('failed', 'push_failed'))
    }
  }
}

/**
 * The module an interview's save names when nothing gives one (no part has a class yet), so a part saves before its
 * classes: by name, since its id is the platform's. The platform's import and update find a module by name when the id
 * is empty, and the re-export writes the module the platform holds, with its id, into manifest.json.
 */
const GENERAL_BY_NAME = { id: '', name: GENERAL_MODULE }

/**
 * The reads and checks before anything is sent, as every push makes them: the payload with its derived module list and
 * the push gate, then the live model, the deletions, and the platform's changes.
 */
async function check(input: SaveInput, deps: SaveDeps, work: Work, deadline: number, now: () => number, opts: { live: boolean } = { live: true }): Promise<SaveOutcome | null> {
  // The platform's export runs while the files are read and gated (a refusal before it is awaited leaves it unread).
  const liveRead = opts.live ? beforeDeadline(() => deps.platform.liveModel(work.modelId), deadline, now) : null
  liveRead?.catch(() => undefined)
  const payload = await readPushPayload(input.dir)
  if (payload.error !== undefined) {
    work.gate = payload.error
    return outcomeOf('refused', 'push_refused')
  }
  const derived = (await modulesForPush(input.dir, payload.splitModel)).modules
  payload.splitModel.manifest.modules = derived.length > 0 ? derived : [GENERAL_BY_NAME]
  const gate = await pushRefusalDetail(input.dir, payload.splitModel, { modelId: work.modelId, readIssues: payload.readIssues, ...(deps.settlement ? { settlement: deps.settlement } : {}) })
  if (gate) {
    work.gate = gate.text
    return outcomeOf('refused', 'push_refused', { gate_failed: gateCodes(gate.codes) })
  }
  // The payload as the push sends it, and what a replay and the re-export need of it.
  const take = async () => {
    work.split = payload.splitModel
    work.readSplit = JSON.parse(JSON.stringify(payload.splitModel)) as SplitModel
    work.payloadPrint = filesPrint(work.readSplit)
    // Capped, and never through a link (one refused reads as none; the re-export's own read refuses it).
    work.scopeAtPush = await readChecked(path.join(input.dir, SCOPE_REL), SCOPE_REL, SMALL_FILE_MAX).catch(() => null)
  }
  // A first import: nothing on the platform to compare with or delete.
  if (!opts.live) {
    await take()
    return null
  }
  const live = await liveRead!
  if (!live) return outcomeOf('failed', 'platform_unreachable')
  if (live === HOLDING_DETAILS_UNREAD) return outcomeOf('failed', 'holding_details_unread')
  // The platform's changes first: after a push that landed (a replay), the deletions it made read as such.
  const platformCheck = await checkPlatformChanges(input.dir, work.modelId, live.prints, { includeAdded: true, scope: { fields: MODEL_PUSH_FIELDS } })
  const refusal = refusalField(platformCheck)
  if (refusal) return outcomeOf('refused', 'PLATFORM_CHANGED_SINCE_SYNC', { refusal })
  const counted = deletionsOf(live.prints, live.defaultBoundaryId, payload.splitModel)
  if (counted.count !== work.entry.deletions) {
    // The elements by name, in the reply only: the journal keeps the count.
    work.deleting = counted.items
    return outcomeOf('refused', 'deletions_mismatch', { deletions_counted: counted.count })
  }
  // The set the person approved, when the approval named it: the same count of other elements is not that set.
  const approved = approvedDigest(work.entry.deletions, work.entry.deletions_digest)
  if (approved !== undefined && counted.digest !== approved) {
    work.deleting = counted.items
    return outcomeOf('refused', 'deletions_set_changed', { deletions_counted: counted.count })
  }
  await take()
  work.live = live
  return null
}

/**
 * The platform's changes read again right before the update, as the check reads them: a change since the sync's
 * baseline refuses the save as the check does. What is left is the gap between this read and the update's own write.
 */
async function changedBeforeWrite(input: SaveInput, deps: SaveDeps, work: Work, deadline: number, now: () => number): Promise<{ outcome: SaveOutcome } | { live: LiveModel }> {
  const live = await beforeDeadline(() => deps.platform.liveModel(work.modelId), deadline, now)
  if (!live) return { outcome: outcomeOf('failed', 'platform_unreachable') }
  if (live === HOLDING_DETAILS_UNREAD) return { outcome: outcomeOf('failed', 'holding_details_unread') }
  const platformCheck = await checkPlatformChanges(input.dir, work.modelId, live.prints, { includeAdded: true, scope: { fields: MODEL_PUSH_FIELDS } })
  const refusal = refusalField(platformCheck)
  return refusal ? { outcome: outcomeOf('refused', 'PLATFORM_CHANGED_SINCE_SYNC', { refusal }) } : { live }
}

/** Each clear checked against the element's live answers, and the push's payload set to match. */
async function clearChecks(deps: SaveDeps, work: Work, deadline: number, now: () => number): Promise<void> {
  work.sent = []
  // Each element's live answers read once, however many of its fields were cleared, a few elements at a time.
  const toRead = new Map<string, string>()
  for (const clear of work.clears ?? []) {
    const target = payloadEntry(work.split!, clear.elementId)
    if (target && work.live!.prints[clear.elementId] && !toRead.has(clear.elementId)) toRead.set(clear.elementId, target.classId)
  }
  const live = new Map<string, Record<string, unknown> | null>()
  const ids = [...toRead.keys()]
  for (let i = 0; i < ids.length; i += CLEAR_READS_AT_ONCE) {
    const batch = ids.slice(i, i + CLEAR_READS_AT_ONCE)
    const got = await Promise.all(batch.map((id) =>
      beforeDeadline(() => faulted(deps, 'clearing', () => deps.platform.liveAttributes(id, toRead.get(id)!), deadline, now), deadline, now)
        .catch((err: unknown) => {
          if (err instanceof Late) throw err
          return null
        })))
    batch.forEach((id, k) => live.set(id, got[k]!))
  }
  // Then each clear on its own, in order: a value someone changed since is left out of the push (the platform keeps
  // it); else the nulls go. An element the platform does not hold has nothing to clear: the file's null goes as it is.
  for (const clear of work.clears ?? []) {
    const target = payloadEntry(work.split!, clear.elementId)
    if (!target) continue
    if (!work.live!.prints[clear.elementId]) {
      work.sent.push(clear)
      continue
    }
    const decision = decideClear(target.entry, clear, live.get(clear.elementId) ?? null)
    if (decision !== 'conflict' && decision !== 'stale') work.sent.push(clear)
  }
}

/**
 * The facts' controls stepped after the push (`controls.ts`), each move committed under the save's compare-and-set,
 * within the time the read and `done` leave it.
 */
async function controlsStep(input: SaveInput, deps: SaveDeps, work: Work, deadline: number, now: () => number): Promise<ControlsDone> {
  return stepControls({
    platform: deps.platform,
    modelId: work.modelId,
    mapping: work.mapping ?? new Map(work.entry.ids_moved ?? []),
    payloadCarries: work.readSplit ? carriesControl(work.readSplit) : undefined,
    recreate: input.recreateControls ?? [],
    commit: async (build) => {
      let next: SaveEntry | undefined
      const result = await commitStep(input, deps, work, deadline, now, (tx, entry) => {
        const built = build(tx.record, entry.control_creating)
        const { control_creating: _was, ...rest } = entry
        next = built.creating === undefined ? entry : built.creating === null ? rest : { ...rest, control_creating: built.creating }
        return { commit: { push: entryBody({ ...next, step_at: now() }), ...(built.record ? { record: built.record } : {}) }, result: built.result }
      })
      work.entry = next!
      return result
    },
    call: (run) => faulted(deps, 'controls', run, deadline, now),
    deadline: deadline - AFTER_CONTROLS_MS,
    createReserveMs: CALL_BUDGET_MS,
    now,
  })
}

/**
 * The attachments the person's word took off (`detach.ts`), out of the model's files before the payload is read, in
 * one commit; on a record the journal vouches for only.
 */
async function detachInFiles(input: SaveInput, deps: SaveDeps, work: Work, deadline: number, now: () => number): Promise<void> {
  await commitStep(input, deps, work, deadline, now, async (tx, entry) => {
    // An unvouched record comes back quarantined: none of its controls is acted on.
    const detach = detachments(tx.record)
    for (const rel of [STRUCTURE_REL, DATAFLOWS_REL, DATA_ITEMS_REL]) {
      if (!detach.size) break
      const bytes = await tx.read(rel, MANIFEST_MAX)
      if (!bytes) continue
      let doc: unknown
      try {
        doc = JSON.parse(bytes.toString('utf8'))
      } catch {
        continue
      }
      const next = withoutDetached(doc, detach)
      if (next !== null) tx.stage(rel, JSON.stringify(next, null, 2), bytes)
    }
    return { commit: { push: entryBody({ ...entry, step_at: now() }) }, result: undefined }
  })
}

/** Whether the pushed payload carries a control on an element. */
function carriesControl(split: SplitModel): (controlId: string, elementId: string) => boolean {
  const on = new Set<string>()
  for (const u of unitsOf(split).values()) {
    for (const ref of Array.isArray(u.node.controls) ? (u.node.controls as Array<{ id?: unknown }>) : []) if (typeof ref?.id === 'string') on.add(`${ref.id}\u0000${fold(u.id)}`)
  }
  return (controlId, elementId) => on.has(`${controlId}\u0000${fold(elementId)}`)
}

/** The control step's counts, for the outcome: none when it stepped nothing. */
function controlsOutcome(work: Work): Partial<SaveOutcome> {
  const s = work.controls?.stepped
  return s && s.supported + s.awaiting + s.unknown + s.failed > 0 ? { controls: s } : {}
}

/** The platform as the push left it, into memory; then `done` with the re-export, in one commit. */
async function fetchThenDone(
  input: SaveInput,
  deps: SaveDeps,
  work: Work,
  deadline: number,
  now: () => number,
  reply: (o: SaveOutcome, extra?: ReplyExtra) => SaveReply,
): Promise<SaveReply> {
  const fetching = () => fetchModel(deps.platform, work.modelId, { deadline, now })
  const fetched = await faulted(deps, 'pushed', fetching, deadline, now)
  return done(input, deps, work, deadline, now, reply, fetched)
}

/**
 * A first import's elements whose answers the platform did not take (its attribute writes fail as warnings): their
 * export answers differ from the payload's. They keep the files' answers, so the next save sends them again.
 */
function answersNotTaken(base: SplitModel, fetched: Fetched, mapping: ReadonlyMap<string, string>): Set<string> {
  const sent = remapSplit(base, mapping)
  const sentAnswers = sentAttributePrints(withoutNulls(sent.attributes) as never)
  const back = new Map([...mapping].map(([from, to]) => [to, from]))
  const out = new Set<string>()
  for (const [id, fields] of Object.entries(sentAnswers)) {
    const held = Object.prototype.hasOwnProperty.call(fetched.prints, id) ? fetched.prints[id]!.f : undefined
    for (const f of ['attributes', 'item_attributes'] as const) {
      if (fields[f] !== undefined && held?.[f] !== undefined && fields[f] !== held[f]) out.add(back.get(id) ?? id)
    }
  }
  return out
}

/**
 * Whether the push's mapping is sure to fit the entry, whatever ids the platform gives: one pair per element, each at
 * the longest a platform id can be. Checked before a push is sent.
 */
function mappingFits(split: SplitModel): boolean {
  const ids = [...unitsOf(split).keys()]
  return ids.length <= MAX_IDS_MOVED && ids.reduce((n, id) => n + Buffer.byteLength(id) + 256 + 8, 2) <= IDS_MOVED_MAX_BYTES
}

/** An entry as `done` leaves it: what only a replay needed is dropped. */
function finished(entry: SaveEntry): SaveEntry {
  const { ids_moved: _moved, payload_print: _print, control_creating: _creating, ...rest } = entry
  return rest
}

/** What a replay needs of the push, for the entry: the payload's print and its id mapping. */
function pushRecord(work: Work): Partial<SaveEntry> {
  // The payload's elements only (an import's mapping names the model too).
  const units = work.split ? unitsOf(work.split) : null
  // (`mappingOf` keeps only ids of the charset.)
  const pairs = [...(work.mapping ?? [])].filter(([l, p]) => l !== p && (!units || units.has(l)))
  // Whole, none moved included (`mappingFits` made sure before the push): a replay never guesses an id.
  return { ...(work.payloadPrint ? { payload_print: work.payloadPrint } : {}), ids_moved: pairs }
}

/** Local → platform ids as the record holds them (its ids entries with a platform id): the after-steps' mapping. */
function redoMapping(record: InterviewRecord): Map<string, string> {
  const out = new Map<string, string>()
  for (const e of record.ids) if (e.platform && e.platform !== e.local) out.set(e.local, e.platform)
  return out
}

/**
 * What became of the sent clears, from the export's bags: no value there is landed; the value the server wrote
 * (its hash) did not land; anything else is an editor's value (left as the platform holds it).
 */
function clearsFromExport(work: Work, fetched: Fetched | null): { landed: PendingClear[]; notLanded: number; standing: PendingClear[]; ended: PendingClear[] } {
  const landed: PendingClear[] = []
  const standing: PendingClear[] = []
  const ended: PendingClear[] = []
  let notLanded = 0
  if (!fetched) return { landed, notLanded, standing, ended }
  const to = (id: string) => work.mapping?.get(id) ?? id
  const groups = fetched.split.attributes as unknown as Record<string, Record<string, { attributes?: Record<string, unknown> }> | undefined>
  const valueOf = (clear: PendingClear): unknown => {
    const id = to(clear.elementId)
    let value: unknown
    for (const g of Object.values(groups ?? {})) if (g && Object.hasOwn(g, id)) value = g[id]!.attributes?.[clear.field]
    return value
  }
  const sent = new Set(work.sent ?? [])
  for (const clear of work.clears ?? []) {
    const value = valueOf(clear)
    const gone = value === undefined || value === null
    if (sent.has(clear)) {
      if (gone) landed.push(clear)
      else if (hashOf(value) === clear.was) notLanded++
    }
    // Nothing there: the clear is done, sent or not. Still the value the server wrote: the clear stands, and the next
    // save sends it. Anything else there is a person's answer: the clear is over, and the files take that answer.
    if (gone || hashOf(value) !== clear.was) ended.push(clear)
    else standing.push(clear)
  }
  return { landed, notLanded, standing, ended }
}

/**
 * The platform ids of the elements the save wrote: new on the platform, printed otherwise than at the check, or deleted
 * by it (at the check, not in the payload).
 */
function changeSetOf(sentPrints: PlatformPrints, before: PlatformPrints | undefined): Set<string> {
  const out = new Set<string>()
  for (const [id, p] of Object.entries(sentPrints)) {
    const b = before && Object.prototype.hasOwnProperty.call(before, id) ? before[id] : undefined
    if (!b || MODEL_PUSH_FIELDS.some((f) => p.f[f] !== b.f[f])) out.add(id)
  }
  for (const id of Object.keys(before ?? {})) if (!Object.prototype.hasOwnProperty.call(sentPrints, id)) out.add(id)
  return out
}

/** What a reply carries beside its outcome: the read backup's removal, and the save's additions and removals by name. */
type ReplyExtra = { backup?: BackupRemoval } & Partial<Omit<LastSave, 'save_id'>>

/**
 * What the save added to the platform and removed from it, by name: the elements it sent that the platform holds now
 * and did not before the push, and those the platform held before that it left out and the platform no longer holds.
 * The model and its default boundary are not the person's parts. `before`: the platform at the check (none for a
 * first import).
 */
function savedNamesOf(saveId: string, sentPrints: PlatformPrints, before: PlatformPrints, after: PlatformPrints, defaultBoundary: string | undefined): LastSave {
  const own = (o: PlatformPrints, id: string) => Object.prototype.hasOwnProperty.call(o, id)
  const part = (id: string, p: { k: string }) => p.k !== 'model' && id !== defaultBoundary
  const added = Object.entries(sentPrints).filter(([id, p]) => part(id, p) && own(after, id) && !own(before, id)).map(([id]) => after[id]!.n)
  const removed = Object.entries(before).filter(([id, p]) => part(id, p) && !own(sentPrints, id) && !own(after, id)).map(([, p]) => p.n)
  const names = (ns: string[]) => ns.map(shownName).filter((n) => n.length > 0).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, SAVED_NAMES_MAX)
  return { save_id: saveId, added: names(added), removed: names(removed), added_total: added.length, removed_total: removed.length }
}

/** The sidecar's `platform_ids` for the merged model: each element key held by exactly one element the platform has. */
function platformIdsOf(split: SplitModel, onPlatform: PlatformPrints): Record<string, string> {
  const keys = modelElementKeys(split.structure, split.dataFlows, (split.dataItems ?? []).map((d) => ({ id: d.id, name: d.name ?? '' })))
  // Unreadable (no default boundary): the commit is abandoned, and the next save replays it, as before.
  if (!keys) throw new Error('the merged model has no structure to key')
  const { keyOf, idsOf } = keys
  const out: Record<string, string> = {}
  for (const [id, key] of keyOf) if (Object.prototype.hasOwnProperty.call(onPlatform, id) && idsOf.get(key)?.length === 1) out[key] = id
  return out
}

/**
 * `done` for an update: the outcome, the re-export (the files merged with the export, the ids remapped, the record),
 * the baseline, and `unpushed`, in one commit. A re-export that can't be written (no export, no payload to merge
 * against, a merge or remap it can't place) leaves the files and the baseline as they are: `reexport_deferred`.
 */
async function done(
  input: SaveInput,
  deps: SaveDeps,
  work: Work,
  deadline: number,
  now: () => number,
  reply: (o: SaveOutcome, extra?: ReplyExtra) => SaveReply,
  fetched: Fetched | 'late' | 'unread',
): Promise<SaveReply> {
  const got = typeof fetched === 'object' ? fetched : null
  let emptied = false
  let refusalRead: string | undefined
  let restagedForAfter: Restaged | null = null
  let saved: LastSave | null = null
  const outcome = await commitStep(input, deps, work, deadline, now, async (tx, entry) => {
    // The refused save whose read left a backup: the read records it; an older entry may name it too.
    refusalRead = (tx.integrity === 'verified' ? tx.record.refusal_read : undefined) ?? work.entry.refused_save_id
    // A replay has no clears in memory: the record's, as the push would have read them.
    if (!work.clears) work.clears = pendingClears(tx.record, tx.integrity)
    const { notLanded, standing, ended } = clearsFromExport(work, got)
    const sameGen = tx.integrity === 'verified' && (tx.record.unpushed_gen ?? 0) === entry.gen
    const trusted = tx.serverKeysTrusted
    const clears = { sent: (work.sent ?? []).length, not_landed: notLanded }
    const withClears = clears.sent || clears.not_landed ? { clears } : {}
    const commit: Parameters<InterviewTx['commit']>[0] = {}
    let o: SaveOutcome

    // The push's mapping: this run's, or the one the entry kept for a replay.
    const pushMapping = work.mapping ?? (entry.ids_moved ? new Map(entry.ids_moved) : undefined)
    const mapping = pushMapping ?? new Map<string, string>()
    // Only the clears that still stand keep their null in the files: one a person has answered since takes the answer.
    const keepNulls = standing.map((c) => ({ elementId: c.elementId, field: c.field }))
    const importing = entry.kind === 'import'
    const landedAs = entry.landed
    // No mapping (only from an entry edited outside the server): nothing is placed by a guess.
    const restaged: Restaged | { refused: string } = !got
      ? { refused: fetched === 'late' ? 'late' : 'unread' }
      : !pushMapping
        ? { refused: 'mapping_lost' }
        : await stageReexport(tx, input.dir, got, {
          base: work.readSplit,
          // No payload in memory: the files are the base only while they still print as the push sent them.
          ...(work.readSplit ? {} : { replay: entry.payload_print ? { pushedPrint: entry.payload_print } : {} }),
          mapping: pushMapping,
          keepLocal: importing && work.readSplit ? answersNotTaken(work.readSplit, got, mapping) : undefined,
          keepUnplaced: importing,
          removedLocally: new Set(removedIds(tx.serverKeysTrusted ? tx.sidecar?.unpushed : undefined)),
          unresolved: work.unresolved,
          keepNulls,
          scopeAtPush: work.scopeAtPush,
        })
    // How the save ended, before the re-export: a first import keeps what it landed as.
    const statusOf = (): OutcomeStatus => (landedAs === 'partial' ? 'import_partial' : 'saved')
    const clearsUnpushed = !importing || landedAs === 'imported'

    if ('refused' in restaged) {
      // Nothing re-exported: the files keep their ids and the baseline stays, so the next save's check refuses until a
      // read takes the platform in.
      o = outcomeOf(statusOf(), 'reexport_deferred', { model_id: work.modelId, reexport_refused: restaged.refused, ...withClears, ...controlsOutcome(work) })
      if (sameGen && trusted) {
        const record = dropLanded(tx.record, ended)
        if (record) commit.record = record
      }
    } else {
      restagedForAfter = restaged
      const sent = remapSplit(work.readSplit ?? restaged.split, mapping)
      // The elements the save wrote (its own deletions among them), and those with a clear in flight, whose answers the
      // payload and the platform hold differently by design.
      const sentPrints = fingerprintSplitModel(sent)
      const changeSet = changeSetOf(sentPrints, work.live?.prints)
      // The elements the control step attached a control to: its own write, not an edit seen.
      for (const id of work.controls?.supported ?? []) changeSet.add(id)
      const pendingClears = new Set(keepNulls.map((c) => mapping.get(c.elementId) ?? c.elementId))
      // No print from the check (an import, a replay without the payload): what changed meanwhile is not known.
      // Every edit, for the baseline; the outcome lists the first ones.
      const allEdits = work.replayed || importing || !work.readSplit ? ('unknown' as const) : editsSeen(work.live?.prints, got!.prints, sent, changeSet, pendingClears, sentPrints)
      const edits = allEdits === 'unknown' ? allEdits : { count: allEdits.count, items: allEdits.items.slice(0, MAX_EDIT_ITEMS) }
      // An element keeps its old print where an edit was seen on it, or where the files keep it and the platform does not:
      // the next save's check then refuses it until a read takes the platform in.
      const keepOld = new Set<string>(allEdits === 'unknown' ? [] : allEdits.items.map((i) => i.id))
      for (const id of [...restaged.kept, ...restaged.removed]) if (!Object.prototype.hasOwnProperty.call(got!.prints, id)) keepOld.add(id)
      // A replay where the files won over the platform's version: the difference may be a person's edit there, so the next
      // save's check refuses it until a read.
      if (restaged.filesWon) for (const id of restaged.kept) keepOld.add(id)
      const prints = baselinePrints(got!.prints, restaged.baselineBefore, keepOld)
      const hash = await finalHash(tx, restaged)
      await stageBaseline(tx, input.dir, work.modelId, restaged, prints, hash, { pushed: true, now })
      const code: OutcomeCode = landedAs === 'partial' ? 'import_partial'
        : !sameGen || !trusted ? 'unpushed_kept' : notLanded > 0 ? 'clear_not_landed' : 'saved'
      o = outcomeOf(statusOf(), code, { model_id: work.modelId, edits_seen: edits, ...withClears, ...controlsOutcome(work) })
      const landedHere = ended.map((c) => ({ ...c, elementId: restaged.moves.get(c.elementId) ?? c.elementId }))
      const record = restaged.record ?? tx.record
      const keptEntries = restaged.unpushedKeys.map((k): UnpushedEntry => (k === 'model:' ? k : k.removed ? { element: k.element, removed: true } : { element: k.element, all: true }))
      if (sameGen && trusted && clearsUnpushed) {
        commit.record = dropLanded(record, landedHere) ?? record
        commit.server = { unpushed: keptEntries, platform_ids: platformIdsOf(restaged.split, got!.prints), asked: tx.sidecar?.asked }
        emptied = keptEntries.length === 0
      } else {
        if (restaged.record) commit.record = restaged.record
        if (trusted) {
          // The earlier list with its ids moved.
          commit.server = {
            // An element's `all` entry stands for its class entries (normaliseUnpushed), whichever list held which.
            unpushed: normaliseUnpushed([...readUnpushed(remapUnpushed(tx.sidecar?.unpushed, restaged.moves)), ...keptEntries]),
            platform_ids: platformIdsOf(restaged.split, got!.prints),
            asked: tx.sidecar?.asked,
          }
        }
      }
      // What it added and removed, by name, for its outcome as shown later: only where the platform before the push is
      // known (not a replay), and on a record the journal vouches for.
      const before = importing ? {} : work.replayed ? undefined : work.live?.prints
      if (before && tx.integrity === 'verified') {
        saved = savedNamesOf(entry.save_id, sentPrints, before, got!.prints, sent.structure?.defaultBoundary?.id)
        commit.record = { ...(commit.record ?? tx.record), last_save: saved }
      }
    }
    const moved = restagedForAfter !== null && (restagedForAfter as Restaged).moves.size > 0
    commit.push = entryBody({ ...finished(entry), step: 'done', step_at: now(), outcome: o, ...(moved || work.redoFailed ? { after_pending: true as const } : {}) })
    return { commit, result: o }
  }, deps.testLock)
  deps.fault?.committed('done')
  if (restagedForAfter) await runAfterSteps(input.dir, restagedForAfter).catch(() => undefined)
  let backup: BackupRemoval | undefined
  if (emptied && refusalRead && deps.removeReadBackup) {
    backup = await deps.removeReadBackup(input.dir, refusalRead).catch(() => 'refused:io' as const)
  }
  const { save_id: _id, ...names } = saved ?? { save_id: '' }
  return reply(outcome, { ...(backup ? { backup } : {}), ...names })
}

/** The record without the clears that landed: null when it holds none of them. */
function dropLanded(record: InterviewRecord, landed: PendingClear[]): InterviewRecord | null {
  if (!landed.length) return null
  const values = { ...record.values }
  let changed = false
  for (const c of landed) {
    const v = values[c.elementId]?.[c.field]
    if (!v || v.basis !== CLEARED_BASIS || v.was_sha256 !== c.was) continue
    const { [c.field]: _gone, ...rest } = values[c.elementId]!
    if (Object.keys(rest).length) values[c.elementId] = rest
    else delete values[c.elementId]
    changed = true
  }
  return changed ? { ...record, values } : null
}

/**
 * The step written, after checking the entry is still this run's at the step it holds: with the entry's new fields
 * (`patch`), and any model file staged in the same transaction (`stage`).
 */
async function step(
  input: SaveInput,
  deps: SaveDeps,
  work: Work,
  next: SaveStep,
  deadline: number,
  now: () => number,
  opts: { read?: (tx: InterviewTx) => void; patch?: Partial<SaveEntry> } = {},
): Promise<void> {
  await commitStep(input, deps, work, deadline, now, async (tx, entry) => {
    opts.read?.(tx)
    return { commit: { push: entryBody({ ...entry, ...opts.patch, step: next, step_at: now() }) }, result: undefined }
  })
  work.entry = { ...work.entry, ...opts.patch, step: next }
  deps.fault?.committed(next)
}

/** An outcome recorded as the save's end. */
async function record(input: SaveInput, deps: SaveDeps, work: Work, outcome: SaveOutcome, deadline: number, now: () => number): Promise<SaveOutcome> {
  return commitStep(input, deps, work, deadline, now, (_tx, entry) => ({
    commit: { push: entryBody({ ...finished(entry), step: 'done', step_at: now(), outcome, ...(work.redoFailed ? { after_pending: true as const } : {}) }) },
    result: outcome,
  }))
}

/** The compare-and-set: the commit runs only while the journal holds this run's entry at the step it expects. */
async function commitStep<T>(
  input: SaveInput,
  deps: SaveDeps,
  work: Work,
  deadline: number,
  now: () => number,
  build: (tx: InterviewTx, entry: SaveEntry) => { commit: Parameters<InterviewTx['commit']>[0]; result: T } | Promise<{ commit: Parameters<InterviewTx['commit']>[0]; result: T }>,
  test?: SaveDeps['testLock'],
): Promise<T> {
  const r = await withLocked(input.dir, deps.binding, deadline, async (tx) => {
    const view = viewOf(tx.push)
    const mine = (e: SaveEntry) => e.save_id === work.entry.save_id && e.step === work.entry.step && e.owner.run_id === work.entry.owner.run_id && !e.outcome
    if (view.kind !== 'entry' || !mine(view.entry)) {
      if (view.kind !== 'entry') return { gone: true as const }
      return { lost: view.entry.save_id === input.saveId && view.entry.outcome ? view.entry.outcome : null }
    }
    const { commit, result } = await build(tx, work.entry)
    await tx.commit(commit)
    return { result }
  }, test)
  // The entry is gone (the journal removed, rolled back, or no longer this sign-in's): nothing this run can continue.
  if ('gone' in r) throw new Lost({ kind: 'refused', code: 'journal_rejected' })
  if ('lost' in r) {
    throw new Lost(r.lost ? { kind: 'outcome', save_id: input.saveId, outcome: r.lost } : { kind: 'still_saving', save_id: input.saveId })
  }
  return r.result
}

/** A transaction under the interview's locks, refused as `busy` when they can't be had by the deadline. */
async function withLocked<T>(dir: string, binding: InterviewBinding | null, deadline: number, fn: (tx: InterviewTx) => Promise<T>, test?: SaveDeps['testLock']): Promise<T> {
  try {
    return await withInterviewLock(dir, binding, fn, { lockDeadline: deadline, ...(test ?? {}) })
  } catch (err) {
    if (err instanceof Lost || err instanceof Late) throw err
    // The lock not had by the deadline (another process's transaction): busy, for a retry.
    if (err instanceof LockBusyError) throw new Lost({ kind: 'refused', code: 'busy' })
    throw err
  }
}

/**
 * The import's model recorded: `pushed`, with its id and how it came to be, and the manifest given the id in the same
 * transaction. A manifest that can no longer take it (another id written meanwhile, or not ours any more) leaves the
 * model unrecorded there: the save ends `import_unknown` with the model's id, for the person. Whether it was recorded.
 */
async function land(input: SaveInput, deps: SaveDeps, work: Work, modelId: string, landed: Landing, deadline: number, now: () => number): Promise<boolean> {
  // First the model, in the entry alone (a commit with no files, so the entry lands at once): a crash in the manifest's
  // commit below then replays by landing this model, never by looking for it again.
  if (work.entry.model_id !== modelId || work.entry.landed !== landed) {
    const pushed = pushRecord(work)
    await commitStep(input, deps, work, deadline, now, (_tx, entry) => ({
      commit: { push: entryBody({ ...entry, ...pushed, model_id: modelId, landed, step_at: now() }) },
      result: undefined,
    }))
    work.entry = { ...work.entry, ...pushed, model_id: modelId, landed }
  }
  deps.onLanded?.()
  const staged = await commitStep(input, deps, work, deadline, now, async (tx, entry) => {
    const bytes = await tx.read(MANIFEST_REL, MANIFEST_MAX)
    const next = manifestWithId(bytes, modelId)
    if (next === null) {
      const o = outcomeOf('import_unknown', 'import_unknown', { model_id: modelId })
      return { commit: { push: entryBody({ ...entry, model_id: modelId, landed, step: 'done', step_at: now(), outcome: o }) }, result: false }
    }
    tx.stage(MANIFEST_REL, next, bytes)
    return { commit: { push: entryBody({ ...entry, model_id: modelId, landed, step: 'pushed', step_at: now() }) }, result: true }
  })
  work.modelId = modelId
  if (!staged) {
    work.entry = { ...work.entry, model_id: modelId, landed, step: 'done', outcome: outcomeOf('import_unknown', 'import_unknown', { model_id: modelId }) }
    deps.fault?.committed('done')
    return false
  }
  work.entry = { ...work.entry, model_id: modelId, landed, step: 'pushed' }
  deps.fault?.committed('pushed')
  // Best effort: the save's outcome never hangs on it.
  if (work.entry.folder?.id) await deps.rememberFolder?.(work.entry.folder.id).catch(() => undefined)
  return true
}

/** The first import's steps. */
async function advanceImport(
  input: SaveInput,
  deps: SaveDeps,
  work: Work,
  deadline: number,
  now: () => number,
  reply: (o: SaveOutcome, extra?: ReplyExtra) => SaveReply,
  finish: (o: SaveOutcome) => Promise<SaveReply>,
): Promise<SaveReply> {
  const call = <T>(at: SaveStep, run: () => Promise<T>): Promise<T> =>
    beforeDeadline(() => faulted(deps, at, run, deadline, now), deadline, now)
  const unknown = () => finish(outcomeOf('import_unknown', 'import_unknown'))
  for (;;) {
    deps = await nextStep(deps)
    switch (work.entry.step) {
      case 'started': {
        const checked = await check(input, deps, work, deadline, now, { live: false })
        if (checked) return finish(checked)
        let folder: { id: string } | undefined
        if (input.folder) {
          const f = await call('folder', () => deps.platform.folder(input.folder!, work.split!))
          if ('refusal' in f) {
            work.gate = f.refusal.error
            return finish(outcomeOf('refused', 'folder_refused', { folder_refused: f.refusal.code }))
          }
          folder = { id: f.id }
        }
        await step(input, deps, work, 'folder', deadline, now, { patch: folder ? { folder } : {} })
        continue
      }
      case 'folder': {
        if (!work.split) {
          const checked = await check(input, deps, work, deadline, now, { live: false })
          if (checked) return finish(checked)
        }
        await step(input, deps, work, 'pushing', deadline, now)
        continue
      }
      case 'pushing': {
        // A run that recorded its model before it stopped: that model, landed again.
        if (work.entry.model_id && work.entry.landed) {
          if (!(await land(input, deps, work, work.entry.model_id, work.entry.landed, deadline, now))) return reply(work.entry.outcome!)
          continue
        }
        // A run that may have sent the import: whether it reached the platform is not known.
        if (work.replayed || !work.split) return unknown()
        if (!mappingFits(work.split)) return finish(outcomeOf('refused', 'mapping_too_large'))
        // As the update's push: started only with time to spare, then waited for.
        if (deadline - now() < PUSH_RESERVE_MS) throw new Late()
        let result: ImportOutcome
        try {
          result = await faulted(deps, 'pushing', () => deps.platform.importModel(work.split!, work.entry.folder?.id), deadline, now)
        } catch {
          return unknown()
        }
        deadline = Math.max(deadline, now() + AFTER_PUSH_MS)
        // Refused before it wrote anything: no model exists, so the next save imports as a first one.
        if (!result.modelId && result.refusedBeforeWrite) {
          work.failedSteps = result.failedSteps
          return finish(outcomeOf('refused', 'import_refused', { import_failed: result.refusedBeforeWrite }))
        }
        if (!result.modelId) {
          work.failedSteps = result.failedSteps
          return unknown()
        }
        work.mapping = mappingOf(result.idMapping)
        if (!(await land(input, deps, work, result.modelId, result.success ? 'imported' : 'partial', deadline, now))) return reply(work.entry.outcome!)
        continue
      }
      case 'pushed':
        await step(input, deps, work, 'controls', deadline, now)
        continue
      case 'controls':
        work.controls = await controlsStep(input, deps, work, deadline, now)
        return fetchThenDone(input, deps, work, deadline, now, reply)
      default:
        return unknown()
    }
  }
}

/** Tests only: forget this process's running saves. */
export function resetRunningForTest(): void {
  running.clear()
  slots.clear()
}
