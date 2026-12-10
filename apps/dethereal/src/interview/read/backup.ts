/**
 * A refused save's read backup: before a read in the refusal mode replaces the model files with the platform's, the
 * local model as it stands (the model files, the scope, every attribute file, and the interview's sidecar and record)
 * is kept in one file, `.dethereal/read-backup/<save id>.json`, per machine and out of git: each file's text by its
 * path. Written whole in a transaction of its own, before anything is fetched, so it is there complete or not at all.
 * A backup already there is reused, never written over, so the person's answers are never replaced by what a failed
 * read left. A file that can't be read whole (a link, too large) stops the read with nothing written. Removed once a
 * later save leaves nothing unsaved.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { READ_BACKUP_MAX_BYTES, StateFileError } from '../../utils/state-store.js'
import type { InterviewBinding } from '../record/journal.js'
import { GitignoreRefusedError, withInterviewLock, type InterviewTx } from '../record/transaction.js'
import { ID64, isObj } from '../util.js'
import { MODEL_FILE_MAX, SMALL_FILE_MAX } from '../changes/index.js'
import { sha256Hex } from '../../utils/hash.js'

export const READ_BACKUP_DIR = '.dethereal/read-backup'
/** A save id as a backup's file name may hold it. */
export const SAVE_ID = ID64
const MODEL_FILES = ['manifest.json', 'structure.json', 'dataflows.json', 'data-items.json', '.dethereal/scope.json', '.dethereal/interview.json', '.dethereal/interview-record.json'] as const
const ATTRIBUTE_KINDS = ['components', 'dataFlows', 'dataItems', 'boundaries'] as const
const ATTRIBUTE_NAME = /^[A-Za-z0-9_-]{1,256}\.json$/
const ATTRIBUTE_REL = /^attributes\/(components|dataFlows|dataItems|boundaries)\/[A-Za-z0-9_-]{1,256}\.json$/

/** Save ids compared as one file system with case folding sees them. */
export const sameSaveId = (a: string | undefined | null, b: string | undefined | null): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase()
/** The backup's file for a save, relative to the model. */
export const readBackupRel = (saveId: string): string => `${READ_BACKUP_DIR}/${saveId}.json`
const capOf = (rel: string) => (ATTRIBUTE_REL.test(rel) ? SMALL_FILE_MAX : MODEL_FILE_MAX)

/** What a backup holds, by path: each file's text and its hash. */
export interface BackupIndex {
  save_id: string
  files: Array<{ rel: string; sha256: string; text: string }>
}

export type BackupCode = 'save_id_invalid' | 'backup_incomplete' | 'backup_not_ignored' | 'refusal_already_read' | 'record_unverified' | 'changed'
export type BackupResult = { ok: true; rel: string; index: BackupIndex; reused: boolean } | { ok: false; code: BackupCode }

/** The attribute files the model holds now: names only, from real folders; a link anywhere stops the backup. */
async function attributeFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const root = path.join(dir, 'attributes')
  const rootStat = await fs.lstat(root).catch(() => null)
  if (!rootStat) return out
  if (!rootStat.isDirectory()) throw new StateFileError('symlink', 'attributes')
  for (const kind of ATTRIBUTE_KINDS) {
    const folder = path.join(root, kind)
    const st = await fs.lstat(folder).catch(() => null)
    if (!st) continue
    if (!st.isDirectory()) throw new StateFileError('symlink', `attributes/${kind}`)
    for (const name of (await fs.readdir(folder)).sort()) {
      if (ATTRIBUTE_NAME.test(name)) out.push(`attributes/${kind}/${name}`)
    }
  }
  return out
}

/** A backup, when its text is one of ours for this save; null otherwise. */
export function backupIndexOf(text: string, saveId: string): BackupIndex | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(v) || v.version !== 1 || typeof v.save_id !== 'string' || !sameSaveId(v.save_id, saveId) || !isObj(v.files)) return null
  const files: BackupIndex['files'] = []
  for (const [rel, content] of Object.entries(v.files)) {
    if (typeof content !== 'string') return null
    if (!(MODEL_FILES as readonly string[]).includes(rel) && !ATTRIBUTE_REL.test(rel)) return null
    files.push({ rel, sha256: sha256Hex(content), text: content })
  }
  return { save_id: v.save_id, files }
}

/** The save's backup as it stands, read under the lock; null when there is none. */
export async function readBackupIndex(tx: InterviewTx, saveId: string): Promise<BackupIndex | null> {
  const bytes = await tx.read(readBackupRel(saveId), READ_BACKUP_MAX_BYTES)
  return bytes === null ? null : backupIndexOf(bytes.toString('utf8'), saveId)
}

/** The model files the backup covers, as they are now: the files it lists and every attribute file there is. */
export async function backedUpFilesNow(dir: string): Promise<string[]> {
  return [...MODEL_FILES, ...(await attributeFiles(dir))]
}

/**
 * Keep the local model in the save's backup, in a transaction of its own; a backup already there is reused, never
 * written over. Refused when a read has already brought this save's refusal in, or when the record can't be vouched
 * for. Never throws for a file it can't back up: that is `backup_incomplete`, with nothing written.
 */
export async function writeReadBackup(dir: string, saveId: string, binding: InterviewBinding | null, options: { lockDeadline?: number } = {}): Promise<BackupResult> {
  if (!SAVE_ID.test(saveId)) return { ok: false, code: 'save_id_invalid' }
  const base = readBackupRel(saveId)
  let result: BackupResult
  try {
    result = await withInterviewLock(dir, binding, async (tx): Promise<BackupResult> => {
      if (sameSaveId(tx.record.refusal_read, saveId)) return { ok: false, code: 'refusal_already_read' }
      if (tx.integrity !== 'verified') return { ok: false, code: 'record_unverified' }
      const existing = await readBackupIndex(tx, saveId)
      if (existing) return { ok: true, rel: base, index: existing, reused: true }
      const files: Record<string, string> = {}
      const index: BackupIndex = { save_id: saveId, files: [] }
      for (const rel of await backedUpFilesNow(dir)) {
        const bytes = await tx.read(rel, capOf(rel))
        if (bytes === null) continue
        const content = bytes.toString('utf8')
        // Kept only when the text holds its bytes exactly: a file that isn't UTF-8 can't be restored from a string.
        if (Buffer.compare(Buffer.from(content, 'utf8'), bytes) !== 0) throw new StateFileError('not_regular', rel)
        files[rel] = content
        index.files.push({ rel, sha256: sha256Hex(bytes), text: content })
      }
      const text = `${JSON.stringify({ version: 1, save_id: saveId, files }, null, 2)}\n`
      if (Buffer.byteLength(text, 'utf8') > READ_BACKUP_MAX_BYTES) return { ok: false, code: 'backup_incomplete' }
      tx.stage(base, text, await tx.read(base, READ_BACKUP_MAX_BYTES))
      // Never written where git could take it up: the commit stops first when the gitignore can't be kept.
      await tx.commit({ requireIgnored: true })
      return { ok: true, rel: base, index, reused: false }
    }, options)
  } catch (err) {
    if (err instanceof GitignoreRefusedError) return { ok: false, code: 'backup_not_ignored' }
    if (err instanceof StateFileError && err.code === 'changed') return { ok: false, code: 'changed' }
    if (err instanceof StateFileError || (err as NodeJS.ErrnoException)?.code !== undefined) return { ok: false, code: 'backup_incomplete' }
    throw err
  }
  return result
}

export type BackupRemoval = 'removed' | 'absent' | `refused:${string}`

/**
 * Remove a save's read backup. `absent` when there is none; `refused:<code>` when it can't be read as one of ours.
 * `binding`: who the journal is bound to, as the save that removes it has it. Never throws.
 */
export async function removeReadBackup(dir: string, saveId: string, binding: InterviewBinding | null = null): Promise<BackupRemoval> {
  if (!SAVE_ID.test(saveId)) return 'refused:save_id_invalid'
  const rel = readBackupRel(saveId)
  let clearOnly = false
  try {
    return await withInterviewLock(dir, binding, async (tx): Promise<BackupRemoval> => {
      // The refusal's read is done with once its backup goes: the record stops naming it, in the same commit. Only a
      // record this machine can vouch for is written again.
      const { refusal_read: readFor, ...rest } = tx.record
      const done = sameSaveId(readFor, saveId) && tx.integrity === 'verified' ? { record: rest } : null
      const bytes = await tx.read(rel, READ_BACKUP_MAX_BYTES)
      if (bytes === null) {
        clearOnly = true
        if (done) await tx.commit(done)
        return 'absent'
      }
      if (!backupIndexOf(bytes.toString('utf8'), saveId)) return 'refused:index_invalid'
      tx.stageRemove(rel, bytes)
      await tx.commit(done ?? {})
      return 'removed'
    })
  } catch (err) {
    // No backup there, and only the record's clear failed: it waits for the next removal.
    if (clearOnly) return 'absent'
    return err instanceof StateFileError ? `refused:${err.code}` : 'refused:io'
  }
}
