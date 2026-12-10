/**
 * The one way the server writes the interview's files: a transaction under the model's state lock, one per write,
 * never per step.
 *
 * Inside it, the transaction reads the record, the sidecar and this machine's journal for the model, and says what can
 * be trusted:
 * - `integrity`: `verified` when the journal names the record's bytes; `none` when it names none (a clone, another
 *   machine, a moved folder); `changed` when it names other bytes. A record that is not `verified` is used with its
 *   `values` quarantined (never cleared without the person confirming it) and its facts inert;
 * - the sidecar's server-owned keys are trusted only when the record verifies and the sidecar is as the server last
 *   wrote it.
 *
 * `commit` writes in an order that survives a crash at any step, never losing a change and never vouching for bytes
 * the server did not write:
 * 0. `.dethereal/.gitignore` keeps this machine's files out of git;
 * 1. the journal names the new record and sidecar, and the current ones only if they were verified;
 * 2. the sidecar (its `unpushed` ahead of the files it covers);
 * 3. the model files staged in the transaction;
 * 4. the record;
 * 5. the journal again, naming only the new ones.
 */
import fs from 'node:fs/promises'
import { isAuthDisabled } from '../../auth/platform-config.js'
import { subClaimOf } from '../../auth/scope.js'
import { originOf } from '../../config.js'
import { sha256Hex } from '../../utils/hash.js'
import { isObj } from '../util.js'
import { ensureGitignore, GITIGNORE_REFUSED_WARNING } from '../../utils/settlement-writers.js'
import { asMachineLockHolder, INTERVIEW_TARGET, readRepoJson, REMOVABLE_TARGET, refuseNestedLock, SYNC_TARGET, StateFileError, withSettlementLock, type SettlementIO, type SettlementOptions } from '../../utils/state-store.js'
import {
  boundTo,
  bytesHash,
  checkPushBody,
  InterviewJournalError,
  journalFile,
  parseJournal,
  readJournalFile,
  serializeJournal,
  TURN_ID,
  TURN_IDS_MAX,
  writeJournalFile,
  type InterviewBinding,
  type Journal,
  type PushSection,
  type RecordSection,
} from './journal.js'
import { parseRecord, RECORD_MAX_BYTES, RECORD_REL, serializeRecord, validateRecord, type InterviewRecord } from './schema.js'
import { applyServerKeys, applySidecarPatch, serializeSidecar, SERVER_OWNED_SIDECAR_KEYS, SIDECAR_MAX_BYTES, SIDECAR_REL, SidecarError, type ServerSidecarKeys } from './sidecar.js'

const GITIGNORE_REL = '.dethereal/.gitignore'
/** Written only by `commit`, never staged. */
const COMMIT_ONLY = new Set([RECORD_REL, SIDECAR_REL, GITIGNORE_REL])

export type Integrity = 'verified' | 'none' | 'changed'

/** Whether a save's entry has ended (its outcome written). */
const pushFinished = (body: unknown): boolean => isObj(body) && body.outcome !== undefined

/** The save's journal entry as the transaction shows it: its body only when it was made for this sign-in. */
export type PushView =
  | { status: 'absent' }
  | { status: 'ok'; body: Record<string, unknown> }
  /**
   * Made for another sign-in (or this call has none): never replayed, never shown. `finished`: it has its outcome, so
   * a new entry of this sign-in may replace it (its outcome, the other sign-in's, then leaves this machine's journal).
   */
  | { status: 'other_sign_in'; finished: boolean }

export interface InterviewCommit {
  /** The next record. Values the server did not write again keep their quarantine. */
  record?: InterviewRecord
  /** The agent's sidecar patch: known keys only, none the server owns. */
  sidecarPatch?: Record<string, unknown>
  /**
   * The server-owned sidecar keys. Setting all three makes them trusted from then on, so their values must be the
   * server's own (built from the model files), never copied back from an untrusted sidecar.
   */
  server?: ServerSidecarKeys
  /** The save's journal entry: undefined keeps it, null clears it. */
  push?: Record<string, unknown> | null
  /** A turn id to remember, so a retry writes once. */
  turnId?: string
  /** Mark the save's outcome as shown by this turn (`acknowledged_by`), keeping the rest of the save's entry as it is. */
  acknowledge?: string
  /**
   * Files git must never take up (a copy of unsaved answers): when the gitignore can't be kept, the commit stops before
   * it writes anything, with `GitignoreRefusedError`.
   */
  requireIgnored?: boolean
}

/** A commit that needed its files kept out of git, stopped because the gitignore could not be kept: nothing written. */
export class GitignoreRefusedError extends Error {
  constructor() {
    super('the gitignore could not be kept: nothing written')
    this.name = 'GitignoreRefusedError'
  }
}

export interface CommitResult {
  /** The files written, relative to the model. */
  written: string[]
  /** The files removed, relative to the model. */
  removed: string[]
  warnings: string[]
}

export interface InterviewTx {
  readonly integrity: Integrity
  /** The record as the server may use it: quarantined values unless `verified`. */
  readonly record: InterviewRecord
  readonly sidecar: Record<string, unknown> | null
  /** The sidecar differs from what the server last wrote. */
  readonly sidecarEdited: boolean
  /** The sidecar's server-owned keys may be used as written. */
  readonly serverKeysTrusted: boolean
  readonly push: PushView
  /** The turn ids this machine remembers, oldest first. */
  readonly turnIds: readonly string[]
  /** Read a model file under the lock; a missing folder on the way reads as absent. */
  read(rel: string, maxBytes?: number): Promise<Buffer | null>
  /** Stage a model file write for `commit`, refused unless its bytes are still `expected` then. */
  stage(rel: string, content: string, expected: Buffer | null): void
  /**
   * Stage the removal of an attribute file or a template-field list for `commit`, refused unless it is still a regular
   * file whose bytes are `expected` then. Writes and removals are applied in the order they were staged.
   */
  stageRemove(rel: string, expected: Buffer): void
  /** The content staged for a file in this transaction: a write's content, null for a removal, undefined when none. */
  stagedContent(rel: string): string | null | undefined
  /** Replace the content of a write already staged for `rel`; its expected bytes stay those it was staged with. */
  restage(rel: string, content: string): void
  /**
   * Stage the sync record (`.dethereal/sync.json`, a re-export's new baseline and content hash) for `commit`, written
   * after the record, so a crash before it leaves the old baseline over the new files (a later save is refused and
   * reads again) and never a new baseline over the old ones. Refused unless its bytes are still `expected` then.
   */
  stageAfterRecord(rel: string, content: string, expected: Buffer | null): void
  /** Write everything, once. */
  commit(c?: InterviewCommit): Promise<CommitResult>
}

/** The identity a save is bound to on a platform with sign-in turned off: there is none, so the platform alone. */
export const NO_AUTH_SUB = 'no-auth'

/**
 * Who a push is bound to, from the identity token and the platform URL; or why there is no one. A platform with
 * sign-in turned off has no identity to give: its saves are bound to it with `NO_AUTH_SUB`, so a later sign-in (a real
 * `sub`) reads them as another sign-in's.
 */
export function journalBinding(identityToken: string | undefined, platformUrl: string): InterviewBinding | { code: 'no_origin' | 'no_identity' } {
  const origin = /^https?:\/\//i.test(platformUrl) ? originOf(platformUrl) : 'invalid URL'
  if (origin === 'invalid URL' || origin === 'null') return { code: 'no_origin' }
  const sub = subClaimOf(identityToken)
  if (sub) return { origin, sub }
  return isAuthDisabled() ? { origin, sub: NO_AUTH_SUB } : { code: 'no_identity' }
}

export const isBinding = (b: InterviewBinding | { code: string } | null): b is InterviewBinding => !!b && 'origin' in b

/**
 * Run `fn` with the interview's files read under the model's lock, and write through its `commit`. `binding` is who
 * a push is made for (null: none, so a push is neither shown nor written). Never open one inside another: that is
 * refused (`nested`). Throws JournalLocationError when this machine's state folder can't hold the journal.
 */
export async function withInterviewLock<T>(
  dir: string,
  binding: InterviewBinding | null,
  fn: (tx: InterviewTx) => Promise<T>,
  options: Pick<SettlementOptions, 'baseDir' | 'lock' | 'failAfterReplaces' | 'testLoseReplaces' | 'testOnFolderSync'> & {
    /** An epoch time in ms by which the model's lock must be held. */
    lockDeadline?: number
    /** Tests only: the commit stops (as a crash would) after the staged files, before the record. */
    testCrashAfterStagedFiles?: boolean
    /** Tests only: the commit stops (as a crash would) after the record, before the sync record. */
    testCrashAfterRecord?: boolean
  } = {},
): Promise<T> {
  await refuseNestedLock(dir, options)
  const realPath = await fs.realpath(dir).catch(() => {
    throw new StateFileError('io', '.')
  })
  const file = journalFile(dir, realPath)
  const wait = options.lockDeadline !== undefined ? { waitMs: Math.max(0, options.lockDeadline - Date.now()) } : {}
  // One transaction at a time in a chain, for any model: two models' transactions opened inside each other could each
  // wait on the other's lock. Refused at once instead (`nested`); work detached from the chain waits as any caller.
  return asMachineLockHolder(() => withSettlementLock(dir, async (io) => {
    // The folder the caller named is still the one it was: nothing is vouched for a path swapped in between.
    if ((await fs.realpath(dir)) !== realPath) throw new StateFileError('changed', '.')
    return runTransaction(io, file, binding, fn, options.testCrashAfterStagedFiles === true, options.testCrashAfterRecord === true)
  }, { ...options, lock: { ...options.lock, ...wait }, targets: INTERVIEW_TARGET, createParents: true }))
}

function parseSidecar(bytes: Buffer | null): Record<string, unknown> | null {
  if (bytes === null) return null
  let v: unknown
  try {
    v = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new SidecarError('SIDECAR_INVALID')
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SidecarError('SIDECAR_INVALID')
  return v as Record<string, unknown>
}

/**
 * The record as the server may use it when this machine cannot vouch for it: its values quarantined, and its facts
 * not retracted quarantined with nothing shown (they confirm nothing until the person restates them). The marks are
 * kept in the next write.
 */
function quarantine(r: InterviewRecord): InterviewRecord {
  const values = Object.fromEntries(Object.entries(r.values).map(([el, fields]) => [
    el, Object.fromEntries(Object.entries(fields).map(([f, v]) => [f, { ...v, quarantined: true as const }])),
  ]))
  // A control's platform reference is re-checked before any use, whatever its fact's state.
  const marked = (f: NonNullable<InterviewRecord['facts']>[number]) =>
    f.controls ? { ...f, controls: f.controls.map((c) => (c.controlId !== undefined || c.pushed !== 'none' ? { ...c, quarantined: true as const } : c)) } : f
  const facts = r.facts?.map((f) => marked(f.state === 'retracted' ? f : { ...f, shown: [], quarantined: true as const }))
  // A turn named as applied by a record this machine didn't write could skip that turn's ops: it is dropped.
  const { facts_turn: _planted, ...rest } = r
  return { ...rest, values, ...(facts ? { facts } : {}) }
}

async function runTransaction<T>(
  io: SettlementIO,
  file: string,
  binding: InterviewBinding | null,
  fn: (tx: InterviewTx) => Promise<T>,
  crashAfterStagedFiles = false,
  crashAfterRecord = false,
): Promise<T> {
  const [journalBytes, recordBytes, sidecarBytes] = await Promise.all([readJournalFile(file), io.read(RECORD_REL, RECORD_MAX_BYTES), io.read(SIDECAR_REL, SIDECAR_MAX_BYTES)])
  const journal: Journal = parseJournal(journalBytes)
  const parsed = parseRecord(recordBytes)
  const sidecar = parseSidecar(sidecarBytes)
  const recordSha = bytesHash(recordBytes)
  const sidecarSha = bytesHash(sidecarBytes)

  const rs = journal.record
  const integrity: Integrity = rs
    ? recordSha === rs.sha256 || recordSha === rs.prev_sha256 ? 'verified' : 'changed'
    : recordBytes === null ? 'verified' : 'none'
  // The sidecar the server last wrote, as this machine recorded it: none when the server never wrote it.
  const vouched = rs && rs.sidecar_sha256 !== null ? [rs.sidecar_sha256, ...(rs.prev_sidecar_sha256 ? [rs.prev_sidecar_sha256] : [])] : null
  const sidecarEdited = vouched !== null ? !vouched.includes(sidecarSha as string) : parsed.sidecar_sha256 !== null && parsed.sidecar_sha256 !== sidecarSha
  const serverKeysTrusted = integrity === 'verified' && vouched !== null && !sidecarEdited && rs!.server_keys_trusted
  const record = integrity === 'verified' ? parsed : quarantine(parsed)

  const turnIds = journal.turns
  const ownPush = journal.push !== null && boundTo(journal.push, binding)
  // A save's entry ends with its outcome: until then a replay would go on with it.
  const otherFinished = journal.push !== null && !ownPush && pushFinished(journal.push.body)
  const push: PushView = journal.push === null ? { status: 'absent' } : ownPush ? { status: 'ok', body: journal.push.body } : { status: 'other_sign_in', finished: otherFinished }

  /** Staged writes (content) and removals (content null), in order. */
  const staged: Array<{ rel: string; content: string | null; expected: Buffer | null }> = []
  const afterRecord: Array<{ rel: string; content: string; expected: Buffer | null }> = []
  /** Every path staged, case-folded (two spellings are one file on a case-insensitive filesystem); the writes by path. */
  const taken = new Set<string>()
  const stagedByRel = new Map<string, (typeof staged)[number]>()
  const stageable = (rel: string, target: RegExp) => {
    if (state !== 'open') throw new StateFileError('io', rel)
    // One entry per file.
    if (COMMIT_ONLY.has(rel) || !target.test(rel) || taken.has(rel.toLowerCase())) throw new StateFileError('outside_root', rel)
    // The sync record only ever lands after the record.
    if (target !== SYNC_TARGET && SYNC_TARGET.test(rel.toLowerCase())) throw new StateFileError('outside_root', rel)
  }
  const addStaged = (entry: (typeof staged)[number]) => {
    staged.push(entry)
    stagedByRel.set(entry.rel, entry)
    taken.add(entry.rel.toLowerCase())
  }
  let state: 'open' | 'committed' | 'closed' = 'open'

  const tx: InterviewTx = {
    integrity,
    record,
    sidecar,
    sidecarEdited,
    serverKeysTrusted,
    push,
    turnIds,
    read: (rel, maxBytes) => {
      if (state === 'closed') throw new StateFileError('io', rel)
      return io.read(rel, maxBytes)
    },
    stage(rel, content, expected) {
      stageable(rel, INTERVIEW_TARGET)
      addStaged({ rel, content, expected })
    },
    stageRemove(rel, expected) {
      stageable(rel, INTERVIEW_TARGET)
      if (!REMOVABLE_TARGET.test(rel) || !Buffer.isBuffer(expected)) throw new StateFileError('outside_root', rel)
      addStaged({ rel, content: null, expected })
    },
    stagedContent(rel) {
      return stagedByRel.get(rel)?.content
    },
    stageAfterRecord(rel, content, expected) {
      stageable(rel, SYNC_TARGET)
      afterRecord.push({ rel, content, expected })
      taken.add(rel.toLowerCase())
    },
    restage(rel, content) {
      if (state !== 'open') throw new StateFileError('io', rel)
      const s = stagedByRel.get(rel)
      if (!s || s.content === null) throw new StateFileError('outside_root', rel)
      s.content = content
    },
    async commit(c = {}) {
      if (state !== 'open') throw new StateFileError('io', RECORD_REL)
      state = 'committed'
      const warnings: string[] = []
      const written: string[] = []
      const removed: string[] = []

      // The sidecar the server writes now, if any.
      let nextSidecar = sidecar
      if (c.sidecarPatch !== undefined) nextSidecar = applySidecarPatch(nextSidecar, c.sidecarPatch)
      if (c.server !== undefined) nextSidecar = applyServerKeys(nextSidecar ?? {}, c.server)
      const serverSidecar = nextSidecar !== sidecar && nextSidecar !== null ? serializeSidecar(nextSidecar) : null
      // Bytes already on disk are not written again, but are still the server's.
      const sidecarOut = serverSidecar !== null && !(sidecarBytes !== null && sidecarBytes.equals(Buffer.from(serverSidecar))) ? serverSidecar : null
      // Vouched for only when the server wrote it, now or before: an edit made since stays visible until it does again.
      const sidecarVouched = serverSidecar !== null ? sha256Hex(serverSidecar) : serverKeysTrusted ? sidecarSha : rs?.sidecar_sha256 ?? null
      // Its server-owned keys are the server's only once a write sets all of them, or when they already were: a
      // rewrite around keys the agent planted vouches for the bytes, never for those keys.
      const setsAllServerKeys = c.server !== undefined && [...SERVER_OWNED_SIDECAR_KEYS].every((k) => (c.server as Record<string, unknown>)[k] !== undefined)
      const keysTrusted = sidecarVouched !== null && (serverKeysTrusted || setsAllServerKeys)

      // The record: rewritten when given, when the sidecar's hash in it changes, and always from a record this
      // machine could not vouch for, so the bytes the journal names are the quarantined ones.
      let recordOut: string | null = null
      const base = c.record ?? record
      if (c.record !== undefined || integrity !== 'verified' || base.sidecar_sha256 !== sidecarVouched) {
        recordOut = serializeRecord({ ...base, sidecar_sha256: sidecarVouched })
        if (recordBytes !== null && recordBytes.equals(Buffer.from(recordOut))) recordOut = null
      }
      const nextRecordSha = recordOut !== null ? sha256Hex(recordOut) : recordSha

      // The save's entry as the journal holds it now, and as the next writes carry it.
      const carriedPush: PushSection | null = journal.push
      let pushContent: PushSection | null
      if (c.push === null) pushContent = null
      else if (c.push !== undefined) {
        // A new entry is this sign-in's: never written with none, nor over another sign-in's unfinished one.
        if (!binding || (journal.push !== null && !ownPush && !otherFinished)) throw new InterviewJournalError()
        const body = checkPushBody(c.push)
        if (!body) throw new StateFileError('too_large', RECORD_REL)
        pushContent = { origin: binding.origin, sub: binding.sub, body }
      } else if (ownPush && c.acknowledge !== undefined) pushContent = { ...journal.push!, body: { ...journal.push!.body, acknowledged_by: c.acknowledge } }
      else pushContent = carriedPush
      // The turn id joins the journal only with the last write, after the files it stands for have landed.
      if (c.turnId !== undefined && !TURN_ID.test(c.turnId)) throw new StateFileError('outside_root', RECORD_REL)
      const turnsBefore = [...turnIds]
      const turnsAfter = c.turnId !== undefined && !turnIds.includes(c.turnId) ? [...turnIds, c.turnId].slice(-TURN_IDS_MAX) : turnsBefore

      const filesChange = recordOut !== null || sidecarOut !== null || staged.length > 0 || afterRecord.length > 0
      // What this machine vouches for changes even when no file does (the server-owned keys now set in full).
      const vouchChanges = !rs || rs.sha256 !== nextRecordSha || rs.sidecar_sha256 !== sidecarVouched || rs.server_keys_trusted !== keysTrusted
      const journalChanges = c.push !== undefined || c.turnId !== undefined || c.acknowledge !== undefined || vouchChanges
      if (!filesChange && !journalChanges) {
        state = 'closed'
        return { written, removed, warnings: [...new Set(warnings)] }
      }
      // All or nothing for the model files: every staged file still holds the bytes it was decided from, checked
      // before anything is written, so a conflict found here writes nothing at all.
      for (const s of [...staged, ...afterRecord]) {
        const current = await io.read(s.rel)
        const holds = s.expected === null ? current === null : current !== null && current.equals(s.expected)
        if (!holds) throw new StateFileError('changed', s.rel)
      }

      if ((await ensureGitignore(io)) === 'refused') {
        if (c.requireIgnored) throw new GitignoreRefusedError()
        warnings.push(GITIGNORE_REFUSED_WARNING)
      }

      const settled: RecordSection = { sha256: nextRecordSha, sidecar_sha256: sidecarVouched, server_keys_trusted: keysTrusted }
      // With files staged, the save's entry joins the journal only at its last write, after the files it stands for
      // have landed (as a turn id does): a crash among them leaves the entry as it was, so the save replays over the
      // folder as the crash left it, instead of an entry that says done over half its files.
      const pushAhead = staged.length > 0 || afterRecord.length > 0 ? carriedPush : pushContent
      const writeJournal = async (section: RecordSection, turns: string[], ahead: boolean) => {
        await writeJournalFile(file, serializeJournal({ record: section, push: ahead ? pushAhead : pushContent, turns }))
      }

      if (filesChange) {
        // 1. Name the new files, and the current ones only if they were verified, so a failure below still verifies.
        await writeJournal({
          ...settled,
          ...(integrity === 'verified' ? { prev_sha256: recordSha } : {}),
          ...(serverKeysTrusted ? { prev_sidecar_sha256: sidecarSha } : {}),
        }, turnsBefore, true)
        // 2. The sidecar, its unpushed ahead of the files.
        if (sidecarOut !== null) {
          await io.replace(SIDECAR_REL, sidecarOut, sidecarBytes)
          written.push(SIDECAR_REL)
        }
        // 3. The staged model files. Their folders are flushed once each, after the last of them: a crash keeps any
        //    subset of this step, which is safe because the journal (step 1) and the sidecar's unpushed (step 2) are
        //    durable before it, and the record (step 4) is written only after it.
        io.batchFolders()
        for (const s of staged) {
          if (s.content === null) {
            await io.remove(s.rel, s.expected as Buffer)
            removed.push(s.rel)
          } else {
            await io.replace(s.rel, s.content, s.expected)
            written.push(s.rel)
          }
        }
        await io.flushFolders()
        if (crashAfterStagedFiles) throw new StateFileError('io', RECORD_REL)
        // 4. The record.
        if (recordOut !== null) {
          await io.replace(RECORD_REL, recordOut, recordBytes)
          written.push(RECORD_REL)
        }
        if (crashAfterRecord) throw new StateFileError('io', '.dethereal/sync.json')
        // 4b. The sync record, after everything it describes.
        for (const s of afterRecord) {
          await io.replace(s.rel, s.content, s.expected)
          written.push(s.rel)
        }
      }
      // 5. The journal names only the new files.
      await writeJournal(settled, turnsAfter, false)
      state = 'closed'
      return { written, removed, warnings: [...new Set(warnings)] }
    },
  }

  try {
    return await fn(tx)
  } finally {
    state = 'closed'
  }
}

/**
 * Read the record outside the lock (a read-only caller: the read's lint, the counts), with the record's own cap.
 * It is parsed and checked, but not vouched for: only a transaction says whether it is `verified`.
 */
export async function readRecordFile(dir: string, options: { baseDir?: string } = {}): Promise<InterviewRecord | null> {
  const raw = await readRepoJson(dir, RECORD_REL, { ...options, maxBytes: RECORD_MAX_BYTES })
  return raw === null ? null : validateRecord(raw)
}
