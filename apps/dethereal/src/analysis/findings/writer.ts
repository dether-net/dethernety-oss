/**
 * The one reader and writer of files under `threat-analysis/`: the findings files, the outputs written from them, and
 * `threat-analysis/.gitignore`.
 *
 * A write:
 * 1. confines the working folder and walks every level from the confinement base down to the file's folder,
 *    refusing a link or a non-directory (`paths.ts`);
 * 2. takes the lock `threat-analysis/.lock`, then walks again;
 * 3. re-reads the file and refuses `changed` unless its hash is the one the caller read (the empty string: absent);
 * 4. writes a tmp beside it exclusively (0600), then flushes it;
 * 5. walks the chain again: any change aborts with `changed`, nothing written;
 * 6. checks the lock is still held, renames the tmp over the file, and flushes the folder.
 *
 * The file is never opened for writing, so nothing is truncated before a check and a FIFO is never opened; an
 * existing file's mode is kept, less group and other write. Residual, as for every writer here: Node has no
 * `renameat`, so a swap between the last walk and the rename syscall still lands; and when a folder was swapped after
 * the tmp was written, the tmp stays in the folder that was moved away (still inside the project), since it is
 * removed by its path.
 */

import { createHash, randomBytes } from 'node:crypto'
import { constants as fsConstants, promises as fs } from 'node:fs'
import path from 'node:path'
import { LockBusyError, LockLostError, withFileLock } from '../../utils/file-lock.js'
import { StateFileError, readCheckedStat } from '../../utils/state-store.js'
import { FINDINGS_DIR, FindingsFileError, MAX_FILE_BYTES, checkedRel, levelsFor, walkLevels, type FindingsErrorCode } from './paths.js'

export const LOCK_NAME = '.lock'

export function hashOf(bytes: Buffer | string | null): string {
  return bytes === null ? '' : createHash('sha256').update(bytes).digest('hex')
}

export interface AnalysisWrite {
  /** The folder `threat-analysis/` is in. Set by the server, never from tool input. */
  workingFolder: string
  /** Below `threat-analysis/`: `.gitignore` or `<slug>/<file name>`. */
  rel: string
  content: string
  /** The hash of the bytes the caller read (`hashOf`), the empty string when the file was absent. */
  expected: string
  /** The confinement base; the server's project root when absent. */
  baseDir?: string
}

/** For tests only: runs after the tmp is written and before the chain is walked again. */
export interface WriterHooks {
  afterTmp?: (tmp: string) => Promise<void>
}

const PASSED_ON = new Set<string>(['symlink', 'not_regular', 'hardlinked', 'too_large', 'changed'])

function asFindingsError(err: unknown, rel: string): FindingsFileError {
  if (err instanceof FindingsFileError) return err
  if (err instanceof StateFileError) return new FindingsFileError(PASSED_ON.has(err.code) ? (err.code as FindingsErrorCode) : 'io', rel)
  if (err instanceof LockLostError) return new FindingsFileError('changed', rel)
  if (err instanceof LockBusyError) return new FindingsFileError('busy', `${FINDINGS_DIR}/${LOCK_NAME}`)
  return new FindingsFileError('io', rel)
}

/** Read a file under `threat-analysis/`; `bytes` is null when it, or a folder on the way, is absent. */
export async function readAnalysisFile(workingFolder: string, rel: string, baseDir?: string): Promise<{ bytes: Buffer | null; hash: string }> {
  const label = `${FINDINGS_DIR}/${rel}`
  try {
    const { sub, name } = checkedRel(rel)
    const levels = await levelsFor(workingFolder, sub, baseDir)
    if (!(await walkLevels(levels, false)).complete) return { bytes: null, hash: '' }
    const read = await readCheckedStat(path.join(levels.folder, name), label, MAX_FILE_BYTES)
    return { bytes: read?.bytes ?? null, hash: hashOf(read?.bytes ?? null) }
  } catch (err) {
    throw asFindingsError(err, label)
  }
}

/** Write a file under `threat-analysis/`, only while it still holds what the caller read. Returns the new hash. */
export async function writeAnalysisFile(write: AnalysisWrite, hooks: WriterHooks = {}): Promise<{ hash: string }> {
  const label = `${FINDINGS_DIR}/${write.rel}`
  try {
    const { sub, name } = checkedRel(write.rel)
    if (Buffer.byteLength(write.content, 'utf8') > MAX_FILE_BYTES) throw new FindingsFileError('too_large', label)
    const levels = await levelsFor(write.workingFolder, sub, write.baseDir)
    const { chain } = await walkLevels(levels, true)
    const dir = levels.folder
    const lockPath = path.join(levels.analysis, LOCK_NAME)
    await withFileLock(lockPath, async (handle) => {
      if ((await walkLevels(levels, false)).chain !== chain) throw new FindingsFileError('changed', label)
      const target = path.join(dir, name)
      const read = await readCheckedStat(target, label, MAX_FILE_BYTES)
      if (hashOf(read?.bytes ?? null) !== write.expected) throw new FindingsFileError('changed', label)
      // An existing file keeps its mode, less any write bit for group or others.
      const mode = read ? Number(read.stat.mode & 0o755n) : 0o600
      const tmp = path.join(dir, `.${name}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
      let created = false
      try {
        const fh = await fs.open(tmp, 'wx', 0o600)
        created = true
        try {
          await fh.chmod(mode)
          await fh.writeFile(write.content, 'utf8')
          await fh.sync()
        } finally {
          await fh.close()
        }
        await hooks.afterTmp?.(tmp)
        if ((await walkLevels(levels, false)).chain !== chain) throw new FindingsFileError('changed', label)
        const now = await fs.lstat(target).catch(() => null)
        if (now && !now.isFile()) throw new FindingsFileError(now.isSymbolicLink() ? 'symlink' : 'not_regular', label)
        await handle.assertHeld()
        await fs.rename(tmp, target)
        created = false
      } finally {
        if (created) await fs.unlink(tmp).catch(() => undefined)
      }
      await syncFolder(dir)
    }, { label: `${FINDINGS_DIR}/${LOCK_NAME}` })
    return { hash: hashOf(write.content) }
  } catch (err) {
    throw asFindingsError(err, label)
  }
}

/** Flush a folder's entries: best effort, never reported as the write failing. */
async function syncFolder(dir: string): Promise<void> {
  const fh = await fs.open(dir, fsConstants.O_RDONLY).catch(() => undefined)
  if (!fh) return
  try {
    await fh.sync()
  } catch {
    // Some filesystems refuse to flush a folder.
  } finally {
    await fh.close()
  }
}
