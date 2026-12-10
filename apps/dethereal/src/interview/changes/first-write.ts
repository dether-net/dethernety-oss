/**
 * The model folder, as a change set may write it. A folder with a `manifest.json` is a model folder only when that
 * manifest is ours (it parses as a split model manifest), so a web app's or an extension's manifest is never written
 * over. A folder with none gets its first write only where a model folder can be: inside the project, not the project
 * root, under no dot-folder or `node_modules`, and holding nothing but a real `.dethereal/` folder. Then the server
 * creates the manifest itself, before the lock (which needs one): created only where nothing is (a second first write
 * finds the first one's), written and flushed. A crash in between leaves a manifest that is not ours: the folder is
 * then refused as not a model folder until it is removed.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ManifestSchema } from '../../tools/validate-model.tool.js'
import { getProjectRoot } from '../../utils/project-root.js'
import { readChecked, StateFileError } from '../../utils/state-store.js'
import { MANIFEST_REL, MODEL_FILE_MAX, newManifest } from './apply.js'
import type { ChangeSetRefusal } from './ops.js'

export type FolderCheck = { kind: 'model' } | { kind: 'new' }

export class FolderRefused extends Error {
  constructor(readonly code: Extract<ChangeSetRefusal, 'not_model_dir' | 'folder_not_allowed' | 'folder_not_empty' | 'folder_changed' | 'folder_io'>, message: string) {
    super(message)
    this.name = 'FolderRefused'
  }
}


/** How many times a first write that lost the race reads the winner's manifest, 20 ms apart, before refusing. */
const WINNER_WAITS = 10

/** The folder's identity: a real directory (not a link), by device and inode. */
async function identity(dir: string): Promise<string> {
  let st
  try {
    st = await fs.lstat(dir)
  } catch {
    throw new FolderRefused('folder_io', 'the model folder can no longer be read')
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new FolderRefused('folder_changed', 'the model folder is not a plain folder')
  return `${st.dev}:${st.ino}`
}

/** Whether the bytes are a split model manifest of ours (one with a default boundary). */
function ourManifest(bytes: Buffer): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.toString('utf8'))
  } catch {
    return false
  }
  const r = ManifestSchema.safeParse(parsed)
  return r.success && r.data.format === 'split' && !!r.data.model.defaultBoundaryId
}

/**
 * Where a new model folder may be, and that it holds nothing but a real `.dethereal/` folder. `manifestMayBe`: a
 * `manifest.json` is let through, for the create to find (another first write's, made since the folder was checked).
 */
async function checkNewFolder(dir: string, manifestMayBe = false): Promise<void> {
  const rootPath = getProjectRoot()?.root
  if (!rootPath) throw new FolderRefused('folder_not_allowed', 'a new model folder needs a project to be in')
  const root = await fs.realpath(rootPath).catch(() => null)
  const real = await fs.realpath(dir).catch(() => null)
  const rel = root && real ? path.relative(root, real) : ''
  if (!root || !real || rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new FolderRefused('folder_not_allowed', 'a new model goes in its own folder inside the project, not the project root')
  }
  if (rel.split(path.sep).some((seg) => seg.startsWith('.') || seg === 'node_modules')) {
    throw new FolderRefused('folder_not_allowed', 'a new model folder may not be inside a dot-folder or node_modules')
  }
  for (const name of await fs.readdir(real)) {
    if (manifestMayBe && name === MANIFEST_REL) continue
    if (name === '.dethereal') {
      const st = await fs.lstat(path.join(real, name))
      if (!st.isSymbolicLink() && st.isDirectory()) continue
    }
    throw new FolderRefused('folder_not_empty', 'a new model goes in an empty folder (only .dethereal/ may be there)')
  }
}

/**
 * What the folder is: a model folder (its manifest ours), or a folder a first write may go into. `dir` is already
 * confined to the project. Nothing is written.
 */
export async function checkFolder(dir: string): Promise<FolderCheck> {
  await identity(dir)
  let bytes: Buffer | null
  try {
    bytes = await readChecked(path.join(dir, MANIFEST_REL), MANIFEST_REL, MODEL_FILE_MAX)
  } catch (err) {
    throw new FolderRefused('not_model_dir', `manifest.json can't be read as a model's (${err instanceof StateFileError ? err.code : 'io'})`)
  }
  if (bytes) {
    if (!ourManifest(bytes)) throw new FolderRefused('not_model_dir', 'manifest.json here is not a threat model manifest; choose an empty folder for the model')
    return { kind: 'model' }
  }
  await checkNewFolder(dir)
  return { kind: 'new' }
}

/**
 * Create a new folder's manifest, or take the one another first write created meanwhile. Returns whether this call
 * created it. The folder's rules are checked again here, after the lookups' wait.
 */
export async function createManifest(dir: string, name: string, description: string): Promise<boolean> {
  const before = await identity(dir)
  await checkNewFolder(dir, true)
  const content = JSON.stringify(newManifest(name, description, `b-${randomBytes(8).toString('hex')}`), null, 2)
  const target = path.join(dir, MANIFEST_REL)
  let created = false
  try {
    // Created only where nothing is (not even a link: `wx` never follows one), then written and flushed with the folder.
    const fh = await fs.open(target, 'wx', 0o644)
    created = true
    try {
      // The folder may have been swapped for a link to another between the checks and the open.
      if ((await identity(dir)) !== before) throw new FolderRefused('folder_changed', 'the model folder changed while its manifest was being created')
      await fh.writeFile(content)
      await fh.sync()
    } finally {
      await fh.close()
    }
    const folder = await fs.open(dir, 'r').catch(() => null)
    await folder?.sync().catch(() => undefined)
    await folder?.close().catch(() => undefined)
    return true
  } catch (err) {
    // A manifest this call created but could not write is removed: an empty one would refuse the folder.
    if (created) await fs.unlink(target).catch(() => undefined)
    if (err instanceof FolderRefused) throw err
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw new FolderRefused('folder_io', `the model's manifest could not be created (${(err as NodeJS.ErrnoException).code ?? 'io'})`)
    }
  }
  // Another first write won: use its manifest, if it is ours, giving it a moment to be written.
  for (let attempt = 1; ; attempt++) {
    try {
      const check = await checkFolder(dir)
      if (check.kind !== 'model') throw new FolderRefused('folder_changed', 'the model folder changed while its manifest was being created')
      return false
    } catch (err) {
      if (!(err instanceof FolderRefused && err.code === 'not_model_dir') || attempt >= WINNER_WAITS) throw err
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}
