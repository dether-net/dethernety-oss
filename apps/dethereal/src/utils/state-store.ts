/**
 * The only read/write API for a model's `.dethereal/state.json`, and the
 * checked way to read or rewrite the other committed files under `.dethereal/`.
 *
 * Model directories live in repositories, and `.dethereal/` is committed
 * content, so everything under it is treated as untrusted input:
 * - the model directory is confined (`validatePathConfinement` against a
 *   realpath'd base the server chooses, never a tool input) and its real path is
 *   used for everything after;
 * - `.dethereal`, the state file and the lock must be a real directory and real
 *   regular files — symlinks and special files are refused, never followed;
 * - files are opened with no-follow and non-blocking flags, checked to be the
 *   same file that was inspected, single-linked and within a size cap;
 * - errors carry a code and a path relative to the model directory, never file
 *   content, parser text or absolute paths.
 * Node has no `openat`, so a directory component swapped between the checks and
 * the open is not fully excluded; the checks narrow that window to a race.
 *
 * Writes happen under a cross-process lock, atomically (tmp file, fsync, rename,
 * directory fsync), keep every key they do not change, and are skipped when the
 * content is unchanged.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { type BigIntStats, constants as fsConstants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isModelDirectory, validatePathConfinement } from './path-confinement.js'
import { type FileLockHandle, type FileLockOptions, LockLostError, withFileLock } from './file-lock.js'

const DETHEREAL_DIR = '.dethereal'
const STATE_FILE = 'state.json'
const LOCK_FILE = 'state.lock'
const DEFAULT_MAX_BYTES = 1024 * 1024
/** Attempts at a lock-free read that keeps meeting a concurrent replace. */
const READ_ATTEMPTS = 5

/** Workflow state of one model. Unknown keys are kept as they are. */
export interface ModelState {
  currentState?: string
  completedStates?: string[]
  lastModified?: string
  staleElements?: string[]
  lastReconcileCommit?: string
  model_signed_off?: boolean
  inferredFromContent?: boolean
  [key: string]: unknown
}

export type StateFileErrorCode =
  | 'outside_root'
  | 'not_model_dir'
  | 'symlink'
  | 'not_regular'
  | 'hardlinked'
  | 'too_large'
  | 'changed'
  | 'invalid_json'
  | 'not_object'
  | 'io'
  | 'pointer_unavailable'
  | 'nested'

export class StateFileError extends Error {
  constructor(readonly code: StateFileErrorCode, readonly file: string) {
    super(`${file}: ${code.replaceAll('_', ' ')}`)
    this.name = 'StateFileError'
  }
}

export interface StoreOptions {
  /** Confinement base. Set by the server (project root), never from tool input. Defaults to cwd. */
  baseDir?: string
}

async function confine(modelDir: string, baseDir?: string): Promise<string> {
  // No base given: the confinement check applies its own default, so the store
  // follows the same project root as every other tool.
  const base = baseDir === undefined
    ? undefined
    : await fs.realpath(baseDir).catch(() => {
      throw new StateFileError('io', '.')
    })
  try {
    return await validatePathConfinement(modelDir, base)
  } catch {
    throw new StateFileError('outside_root', '.')
  }
}

/**
 * The model locks the current async chain holds. The lock is not reentrant: a call that takes it again for the same
 * model from inside its own holder would wait on itself until the wait runs out, so it is refused at once instead. A
 * chain started inside the holder (a background push) keeps this store after the holder returns, so each entry says
 * whether it is still held.
 */
const lockHolders = new AsyncLocalStorage<ReadonlyArray<{ readonly root: string; held: boolean }>>()
const LOCK_REL = `${DETHEREAL_DIR}/${LOCK_FILE}`

function refuseNested(root: string): void {
  if ((lockHolders.getStore() ?? []).some((h) => h.held && h.root === root)) throw new StateFileError('nested', LOCK_REL)
}

/**
 * Refuse (`nested`) when the current async chain holds the model's lock: for a caller that takes another lock first
 * (this machine's pointer lock), so it is refused before it waits on that one.
 */
export async function refuseNestedLock(modelDir: string, options: StoreOptions = {}): Promise<void> {
  refuseNested(await confine(modelDir, options.baseDir))
}

/**
 * Run `fn` outside every lock the current chain holds: for work started inside a holder that runs on after it (a
 * background push), which then waits for a lock like any other caller instead of being refused as nested.
 */
export function detachFromLocks<T>(fn: () => T): T {
  return lockHolders.exit(() => machineLockHolder.exit(fn))
}

/**
 * Whether the current chain holds this machine's pointer lock (beside the key). It is not reentrant and is shared by
 * every model, so a holder that takes it again, for any model, would wait on itself: refused at once instead.
 */
const machineLockHolder = new AsyncLocalStorage<{ held: boolean }>()

export function refuseNestedMachineLock(): void {
  if (machineLockHolder.getStore()?.held) throw new StateFileError('nested', 'baseline-pointers.lock')
}

/** Run `fn` as the holder of this machine's pointer lock, which the caller takes inside it. */
export async function asMachineLockHolder<T>(fn: () => Promise<T>): Promise<T> {
  refuseNestedMachineLock()
  const holder = { held: true }
  try {
    return await machineLockHolder.run(holder, fn)
  } finally {
    holder.held = false
  }
}

/** Run `fn` as the holder of `root`'s lock: nested calls for the same model are refused while it runs. */
async function asHolder<T>(root: string, fn: () => Promise<T>): Promise<T> {
  const holder = { root, held: true }
  try {
    return await lockHolders.run([...(lockHolders.getStore() ?? []), holder], fn)
  } finally {
    holder.held = false
  }
}

/** Refuses anything but a real directory at `abs`; returns false when absent. */
async function realDirectory(abs: string, rel: string): Promise<boolean> {
  try {
    const st = await fs.lstat(abs)
    if (st.isSymbolicLink()) throw new StateFileError('symlink', rel)
    if (!st.isDirectory()) throw new StateFileError('not_regular', rel)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    if (err instanceof StateFileError) throw err
    throw new StateFileError('io', rel)
  }
}

/** Refuses anything but a single-linked regular file at `abs`; returns false when absent. */
async function regularFile(abs: string, rel: string): Promise<boolean> {
  try {
    const st = await fs.lstat(abs)
    if (st.isSymbolicLink()) throw new StateFileError('symlink', rel)
    if (!st.isFile()) throw new StateFileError('not_regular', rel)
    if (st.nlink !== 1) throw new StateFileError('hardlinked', rel)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    if (err instanceof StateFileError) throw err
    throw new StateFileError('io', rel)
  }
}

/**
 * Reads a checked regular file; `null` when absent. No symlink, a single link,
 * the same file from inspection to read, and at most `maxBytes`; errors carry
 * `rel`, never the absolute path.
 */
export async function readChecked(abs: string, rel: string, maxBytes: number): Promise<Buffer | null> {
  return (await readCheckedStat(abs, rel, maxBytes))?.bytes ?? null
}

/** `readChecked`, plus the stat of the descriptor the bytes were read through. */
export async function readCheckedStat(abs: string, rel: string, maxBytes: number): Promise<{ bytes: Buffer; stat: BigIntStats } | null> {
  let before
  try {
    before = await fs.lstat(abs, { bigint: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new StateFileError('io', rel)
  }
  if (before.isSymbolicLink()) throw new StateFileError('symlink', rel)
  if (!before.isFile()) throw new StateFileError('not_regular', rel)
  if (before.nlink !== 1n) throw new StateFileError('hardlinked', rel)
  if (before.size > BigInt(maxBytes)) throw new StateFileError('too_large', rel)

  let fh
  try {
    fh = await fs.open(abs, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return null
    throw new StateFileError(code === 'ELOOP' ? 'symlink' : 'io', rel)
  }
  try {
    const st = await fh.stat({ bigint: true })
    if (st.dev !== before.dev || st.ino !== before.ino) throw new StateFileError('changed', rel)
    if (!st.isFile()) throw new StateFileError('not_regular', rel)
    // No links left: an atomic write replaced the file while it was being opened.
    if (st.nlink === 0n) throw new StateFileError('changed', rel)
    if (st.nlink !== 1n) throw new StateFileError('hardlinked', rel)
    if (st.size > BigInt(maxBytes)) throw new StateFileError('too_large', rel)
    // Sized from the descriptor; the one spare byte shows a file that grew while it was read.
    const buf = Buffer.alloc(Number(st.size) + 1)
    let total = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, total, buf.length - total, total)
      if (bytesRead === 0) break
      total += bytesRead
      if (total === buf.length) throw new StateFileError(total > maxBytes ? 'too_large' : 'changed', rel)
    }
    return { bytes: buf.subarray(0, total), stat: st }
  } finally {
    await fh.close()
  }
}

function parseObject(bytes: Buffer, rel: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new StateFileError('invalid_json', rel)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new StateFileError('not_object', rel)
  return parsed as Record<string, unknown>
}

/**
 * Read a file under the model directory with the same checks as the state file. `relPath` must stay inside the model
 * directory and every directory on the way must be a real directory. Returns `null` when absent.
 */
export async function readRepoBytes(
  modelDir: string,
  relPath: string,
  options: StoreOptions & { maxBytes?: number } = {},
): Promise<Buffer | null> {
  const parts = relPath.split(/[\\/]/).filter(Boolean)
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..') || path.isAbsolute(relPath)) {
    throw new StateFileError('outside_root', relPath)
  }
  const root = await confine(modelDir, options.baseDir)
  let dir = root
  for (let i = 0; i < parts.length - 1; i++) {
    dir = path.join(dir, parts[i]!)
    if (!(await realDirectory(dir, parts.slice(0, i + 1).join('/')))) return null
  }
  const rel = parts.join('/')
  return retryTransient(() => readChecked(path.join(root, ...parts), rel, options.maxBytes ?? DEFAULT_MAX_BYTES))
}

/** Read a JSON object from a file under the model directory, as `readRepoBytes` reads it. Returns `null` when absent. */
export async function readRepoJson(
  modelDir: string,
  relPath: string,
  options: StoreOptions & { maxBytes?: number } = {},
): Promise<Record<string, unknown> | null> {
  const bytes = await readRepoBytes(modelDir, relPath, options)
  return bytes === null ? null : parseObject(bytes, relPath.split(/[\\/]/).filter(Boolean).join('/'))
}

/**
 * Reads and existence checks take no lock, so another process's atomic replace
 * can land in the middle: the file changes under the open, or the rename is
 * seen half-done with two links. Both clear within moments; a real hard link
 * or a file that keeps changing is still refused after the last attempt.
 */
export async function retryTransient<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      const transient = err instanceof StateFileError && (err.code === 'changed' || err.code === 'hardlinked')
      if (!transient || attempt >= READ_ATTEMPTS) throw err
      await new Promise((resolve) => setTimeout(resolve, 5 * attempt))
    }
  }
}

const STATE_REL = `${DETHEREAL_DIR}/${STATE_FILE}`

/** Read the model's state; `null` when the model has none yet. */
export async function readState(modelDir: string, options: StoreOptions = {}): Promise<ModelState | null> {
  return (await readRepoJson(modelDir, STATE_REL, options)) as ModelState | null
}

export interface UpdateOptions extends StoreOptions {
  /** Create the file when absent. Otherwise an absent file is left absent. */
  createIfMissing?: boolean
  lock?: Omit<FileLockOptions, 'label'>
}

/**
 * Read-modify-write the model's state under the state lock.
 *
 * `mutate` receives a copy of the current state (`{}` when creating) and
 * returns the new state. Returns the stored state, or `null` when the state is
 * absent and `createIfMissing` is false — in that case nothing is created, not
 * even `.dethereal/` or the lock.
 */
export async function updateState(
  modelDir: string,
  mutate: (state: ModelState) => ModelState,
  options: UpdateOptions = {},
): Promise<ModelState | null> {
  return updateDetherealJson(modelDir, STATE_FILE, mutate as (doc: Record<string, unknown>) => Record<string, unknown>, options)
}

/** The `.dethereal/` files the store may rewrite. */
const WRITABLE_FILES: ReadonlySet<string> = new Set([
  STATE_FILE, 'scope.json', 'quality.json', 'loop-back.json', 'triage-log.json',
  'hidden-edges-log.json', 'hidden-edges-decisions.json', 'risk-log.json',
])

/**
 * Read-modify-write one JSON object file directly under `.dethereal/`, with the
 * guarantees of {@link updateState}: confined model directory, no symlinked or
 * special files, the state lock held throughout, an atomic write, unknown keys
 * kept as `mutate` returns them, and no write when nothing changed.
 *
 * `file` is one of WRITABLE_FILES (`state.json`, `scope.json`, `quality.json`, `loop-back.json`,
 * `triage-log.json`, the hidden-edge records, and `risk-log.json`); anything else is refused. The lock is
 * not reentrant: never call this from inside another store update.
 */
export async function updateDetherealJson(
  modelDir: string,
  file: string,
  mutate: (doc: Record<string, unknown>) => Record<string, unknown>,
  options: UpdateOptions = {},
): Promise<Record<string, unknown> | null> {
  const rel = `${DETHEREAL_DIR}/${file}`
  if (!WRITABLE_FILES.has(file)) throw new StateFileError('outside_root', rel)
  const root = await confine(modelDir, options.baseDir)
  const dir = path.join(root, DETHEREAL_DIR)
  const target = path.join(dir, file)
  const lockPath = path.join(dir, LOCK_FILE)

  const dirExists = await realDirectory(dir, DETHEREAL_DIR)
  const fileExists = dirExists && (await retryTransient(() => regularFile(target, rel)))
  if (!fileExists && !options.createIfMissing) return null
  if (!(await isModelDirectory(root))) throw new StateFileError('not_model_dir', '.')

  if (!dirExists) {
    await fs.mkdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw new StateFileError('io', DETHEREAL_DIR)
    })
    if (!(await realDirectory(dir, DETHEREAL_DIR))) throw new StateFileError('io', DETHEREAL_DIR)
  }
  const lockRel = LOCK_REL
  refuseNested(root)
  return withFileLock(
    lockPath,
    (handle) => asHolder(root, async () => {
      const bytes = await readChecked(target, rel, DEFAULT_MAX_BYTES)
      if (bytes === null && !options.createIfMissing) return null
      const current = bytes === null ? {} : parseObject(bytes, rel)
      const next = mutate(structuredClone(current))
      if (bytes !== null && isDeepStrictEqual(next, current)) return current
      await writeAtomic(dir, target, rel, JSON.stringify(next, null, 2), handle)
      return next
    }),
    { ...options.lock, label: lockRel },
  ).catch((err: unknown) => {
    // A system error from taking the lock carries an absolute path; keep only the code.
    if ((err as NodeJS.ErrnoException).syscall) throw new StateFileError('io', lockRel)
    throw err
  })
}

/**
 * `deferFolder`: the folder's flush is left to the caller, which flushes each folder in the set once (a batch of
 * writes); the file's own data is still flushed before its rename.
 */
async function writeAtomic(dir: string, target: string, rel: string, content: string, handle: FileLockHandle, deferFolder?: Set<string>): Promise<void> {
  const tmp = `${target}.tmp.${randomBytes(8).toString('hex')}`
  // Keep the permissions of the file being replaced; a new file gets the usual 0644.
  const mode = await fs.lstat(target).then((st) => st.mode & 0o777, () => 0o644)
  try {
    const fh = await fs.open(tmp, 'wx', mode)
    try {
      await fh.chmod(mode)
      await fh.writeFile(content, 'utf8')
      await fh.sync()
    } finally {
      await fh.close()
    }
    await handle.assertHeld()
    await fs.rename(tmp, target)
  } catch (err) {
    await fs.unlink(tmp).catch(() => {})
    throw err instanceof LockLostError ? err : new StateFileError('io', rel)
  }
  if (deferFolder) {
    deferFolder.add(dir)
    return
  }
  await syncFolder(dir)
}

/** Flush a folder's entries: best effort, never reported as the write failing. */
async function syncFolder(dir: string): Promise<void> {
  const dfh = await fs.open(dir, fsConstants.O_RDONLY).catch(() => undefined)
  if (dfh) {
    await dfh.sync().catch(() => {})
    await dfh.close().catch(() => {})
  }
}

/** The `.dethereal/` files the store may delete. */
const DELETABLE_FILES: ReadonlySet<string> = new Set(['quality.json', 'loop-back.json'])

/**
 * Delete one file directly under `.dethereal/` under the state lock. Returns
 * whether a file was removed. The entry itself is unlinked: a symlink is
 * removed, never followed. `.dethereal` must be a real directory; when it is
 * absent nothing happens and no lock is taken. `file` is `quality.json`;
 * anything else is refused. The lock is not reentrant: never call this from
 * inside a store update.
 */
export async function deleteDetherealFile(modelDir: string, file: string, options: UpdateOptions = {}): Promise<boolean> {
  const rel = `${DETHEREAL_DIR}/${file}`
  if (!DELETABLE_FILES.has(file)) throw new StateFileError('outside_root', rel)
  const root = await confine(modelDir, options.baseDir)
  const dir = path.join(root, DETHEREAL_DIR)
  if (!(await realDirectory(dir, DETHEREAL_DIR))) return false
  const target = path.join(dir, file)
  const lockRel = LOCK_REL
  refuseNested(root)
  return withFileLock(
    path.join(dir, LOCK_FILE),
    () => asHolder(root, async () => {
      let st
      try {
        st = await fs.lstat(target)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
        throw new StateFileError('io', rel)
      }
      if (!st.isFile() && !st.isSymbolicLink()) throw new StateFileError('not_regular', rel)
      try {
        await fs.unlink(target)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
        throw new StateFileError('io', rel)
      }
      return true
    }),
    { ...options.lock, label: lockRel },
  ).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).syscall) throw new StateFileError('io', lockRel)
    throw err
  })
}

// =============================================================================
// Settlement writes
// =============================================================================

/**
 * Files a settlement may replace: one element's attribute file, the structure or data-items file (a record value
 * the operator set), or a settlement file under `.dethereal/`.
 */
const SETTLEMENT_TARGET = /^(attributes\/(components|dataFlows|dataItems|boundaries)\/[A-Za-z0-9_-]{1,256}\.json|structure\.json|data-items\.json|\.dethereal\/(settlement-baseline|settlements|enrichment-pending)\.json|\.dethereal\/\.gitignore)$/
/** Files a hidden-edge apply may replace under the same lock: one flow's attribute file, the flows file, the hidden-edge decisions. */
export const HIDDEN_EDGE_TARGET = /^(attributes\/dataFlows\/[A-Za-z0-9_-]{1,256}\.json|dataflows\.json|\.dethereal\/hidden-edges-decisions\.json)$/
/**
 * Files the interview's server writes may replace under the same lock: the model files a part's changes write, one
 * element's attribute file, one element's template-field list, the interview's three files, the scope, and
 * `.dethereal/.gitignore`. Control files are not among them: the control library guards them with a lock of its own.
 */
/** The sync record: written by the interview's transaction only after its record (a re-export's new baseline). */
export const SYNC_TARGET = /^\.dethereal\/sync\.json$/
/** A refused save's read backup, per machine: the model files, the scope, the attribute files and the interview's two files. */
/** A refused save's read backup: one file per save, holding the local model's files. */
export const READ_BACKUP_TARGET = /^\.dethereal\/read-backup\/[A-Za-z0-9_-]{1,64}\.json$/
/** A read backup holds the whole local model, so its own cap: past it the read stops before it writes anything. */
export const READ_BACKUP_MAX_BYTES = 32 * 1024 * 1024
export const INTERVIEW_TARGET = new RegExp(`${/^(structure\.json|dataflows\.json|data-items\.json|manifest\.json|attributes\/(components|dataFlows|dataItems|boundaries)\/[A-Za-z0-9_-]{1,256}\.json|\.dethereal\/template-fields\/[A-Za-z0-9_-]{1,256}\.json|\.dethereal\/(interview|interview-record|scope)\.json|\.dethereal\/\.gitignore)$/.source}|${READ_BACKUP_TARGET.source}|${SYNC_TARGET.source}`)
/** Largest file a settlement reads back to check it is unchanged. */
const SETTLEMENT_MAX_BYTES = 8 * 1024 * 1024
/** A file's cap under the settlement lock: the store's, or a read backup's own. */
const capFor = (rel: string): number => (READ_BACKUP_TARGET.test(rel) ? READ_BACKUP_MAX_BYTES : SETTLEMENT_MAX_BYTES)

/** Files a settlement may remove: one element's attribute file or its template-field list, never anything else. */
export const REMOVABLE_TARGET = new RegExp(`${/^(attributes\/(components|dataFlows|dataItems|boundaries)|\.dethereal\/template-fields)\/[A-Za-z0-9_-]{1,256}\.json$/.source}|${READ_BACKUP_TARGET.source}`)

/** What a settlement may do while it holds the state lock. */
export interface SettlementIO {
  /**
   * The bytes of a file under the model directory, with the store's checks; `null` when absent. `maxBytes` lowers
   * the cap for this read (never above the settlement's own).
   */
  read(rel: string, maxBytes?: number): Promise<Buffer | null>
  /**
   * Replace a file under the model directory atomically, refusing (`changed`)
   * unless its bytes still equal `expected` (`null`: it must still be absent).
   */
  replace(rel: string, content: string, expected: Buffer | null): Promise<void>
  /**
   * From now until `flushFolders`, writes and removals leave their folder's flush to `flushFolders`, which flushes each
   * touched folder once (and the parent of each folder made on the way). The files' own data is flushed as always.
   */
  batchFolders(): void
  /** Flush each folder touched since `batchFolders`, once, and end the batch. */
  flushFolders(): Promise<void>
  /**
   * Remove one element's attribute file, refusing (`changed`) unless it is still
   * a regular file with a single link whose bytes equal `expected`. A link, a
   * hard link, a directory or anything else at the name is refused; the entry
   * itself is removed, never what a link would point at.
   */
  remove(rel: string, expected: Buffer): Promise<void>
}

export interface SettlementOptions extends StoreOptions {
  lock?: Omit<FileLockOptions, 'label'>
  /** Tests only: fail after this many replaces and removes, to prove a retry converges. */
  failAfterReplaces?: number
  /** The files this caller may replace, in place of a settlement's own */
  targets?: RegExp
  /** Tests only: replaces of these files are dropped without a write, as a rename lost in a crash would be. */
  testLoseReplaces?: ReadonlySet<string>
  /** Tests only: told each folder a batch flushes. */
  testOnFolderSync?: (dir: string) => void
  /**
   * A missing folder on the way to a target is created by a replace (one level at a time, each checked as a real
   * directory) and read as an absent file by a read, which creates nothing.
   */
  createParents?: boolean
}

/**
 * Run a settlement under the state lock: `fn` reads what it needs, decides,
 * and replaces files through `io`. Every replace re-reads its target and
 * refuses when it changed since `fn` read it, so a concurrent writer is never
 * overwritten. The lock is not reentrant: a store update for the same model from
 * inside `fn` is refused (`nested`).
 */
export async function withSettlementLock<T>(modelDir: string, fn: (io: SettlementIO) => Promise<T>, options: SettlementOptions = {}): Promise<T> {
  const root = await confine(modelDir, options.baseDir)
  if (!(await isModelDirectory(root))) throw new StateFileError('not_model_dir', '.')
  refuseNested(root)
  const dir = path.join(root, DETHEREAL_DIR)
  if (!(await realDirectory(dir, DETHEREAL_DIR))) {
    await fs.mkdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw new StateFileError('io', DETHEREAL_DIR)
    })
    if (!(await realDirectory(dir, DETHEREAL_DIR))) throw new StateFileError('io', DETHEREAL_DIR)
  }
  const lockRel = LOCK_REL
  let replaces = 0
  let batch: Set<string> | null = null
  return withFileLock(
    path.join(dir, LOCK_FILE),
    (handle) => asHolder(root, async () => {
      /** The target's folder and path; `null` when a folder on the way is missing and may be created later. */
      const locate = async (rel: string, create: boolean) => {
        if (!(options.targets ?? SETTLEMENT_TARGET).test(rel)) throw new StateFileError('outside_root', rel)
        const parts = rel.split('/')
        let d = root
        for (const part of parts.slice(0, -1)) {
          d = path.join(d, part)
          if (await realDirectory(d, part)) continue
          if (!options.createParents) throw new StateFileError('io', rel)
          if (!create) return null
          await fs.mkdir(d, { mode: 0o755 }).catch((err: NodeJS.ErrnoException) => {
            if (err.code !== 'EEXIST') throw new StateFileError('io', rel)
          })
          if (!(await realDirectory(d, part))) throw new StateFileError('io', rel)
          // A folder made here is an entry in its parent: in a batch, the parent is flushed with the rest.
          batch?.add(path.dirname(d))
        }
        return { parent: d, abs: path.join(root, ...parts) }
      }
      /** The folder's identity: the same folder before and after a write, whatever case the filesystem spells it in. */
      const folderId = async (dir: string) => {
        const st = await fs.lstat(dir, { bigint: true }).catch(() => null)
        return st && st.isDirectory() ? `${st.dev}:${st.ino}` : ''
      }
      const io: SettlementIO = {
        async read(rel, maxBytes) {
          const at = await locate(rel, false)
          if (!at) return null
          return readChecked(at.abs, rel, Math.min(maxBytes ?? capFor(rel), capFor(rel)))
        },
        async replace(rel, content, expected) {
          if (options.failAfterReplaces !== undefined && replaces >= options.failAfterReplaces) throw new StateFileError('io', rel)
          const at = await locate(rel, true)
          if (!at) throw new StateFileError('io', rel)
          const current = await readChecked(at.abs, rel, capFor(rel))
          if (expected === null ? current !== null : current === null || !current.equals(expected)) throw new StateFileError('changed', rel)
          // The folder is still the one checked: no link swapped in on the way. Checked again after the rename, which
          // leaves only a race between the two; a write that went elsewhere is said so.
          const before = options.createParents ? await folderId(at.parent) : ''
          if (options.createParents) {
            // The folder is where it was built to be: the same path, or only spelt in another case by the filesystem
            // and then the very same folder.
            const real = await fs.realpath(at.parent).catch(() => '')
            const same = real === at.parent || (real !== '' && real.toLowerCase() === at.parent.toLowerCase() && (await folderId(real)) === before)
            if (before === '' || !same) throw new StateFileError('symlink', rel)
          }
          if (options.testLoseReplaces?.has(rel)) {
            replaces++
            return
          }
          await writeAtomic(at.parent, at.abs, rel, content, handle, batch ?? undefined)
          if (options.createParents && (await folderId(at.parent)) !== before) throw new StateFileError('changed', rel)
          replaces++
        },
        async remove(rel, expected) {
          if (!REMOVABLE_TARGET.test(rel)) throw new StateFileError('outside_root', rel)
          if (options.failAfterReplaces !== undefined && replaces >= options.failAfterReplaces) throw new StateFileError('io', rel)
          const at = await locate(rel, false)
          if (!at) throw new StateFileError('changed', rel)
          const before = options.createParents ? await folderId(at.parent) : ''
          if (options.createParents && before === '') throw new StateFileError('symlink', rel)
          const current = await readChecked(at.abs, rel, capFor(rel))
          if (current === null || !current.equals(expected)) throw new StateFileError('changed', rel)
          await handle.assertHeld()
          if (options.createParents && (await folderId(at.parent)) !== before) throw new StateFileError('changed', rel)
          await fs.unlink(at.abs).catch(() => {
            throw new StateFileError('io', rel)
          })
          batch?.add(at.parent)
          replaces++
        },
        batchFolders() {
          batch = new Set()
        },
        async flushFolders() {
          const folders = batch ? [...batch] : []
          batch = null
          for (const d of folders) {
            options.testOnFolderSync?.(d)
            await syncFolder(d)
          }
        },
      }
      return fn(io)
    }),
    { ...options.lock, label: lockRel },
  ).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).syscall) throw new StateFileError('io', lockRel)
    throw err
  })
}
