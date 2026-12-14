/**
 * Find a platform model's findings file by the id it claims, not by its folder's name, so a folder renamed by hand
 * is still found.
 *
 * Every folder in `threat-analysis/` is looked at (names starting with a dot are not):
 * - a folder that is a link is skipped and named, never followed;
 * - its `findings.yaml` is read only as a regular file with a single link, under the cap, through a no-follow open
 *   checked against its stat;
 * - a file that can't be read, or whose model id can't be read, blocks writes for every model, since it may be the
 *   one asked for; it is named, with the lines at fault;
 * - two files claiming one id are named, and writes are refused.
 *
 * The lookup runs outside the writer's lock. Two first writes for one model racing under different names can still
 * make two claimants; the next lookup names both and refuses writes until a person removes one.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { StateFileError, readCheckedStat } from '../../utils/state-store.js'
import { FindingsDocument, type EntryCheck } from './document.js'
import { FINDINGS_DIR, FINDINGS_FILE, FindingsFileError, MAX_FILE_BYTES, isSlug, levelsFor, relOf, shownName, slugOf, suffixedSlug, walkLevels } from './paths.js'
import { hashOf } from './writer.js'

export interface FindingsFile {
  /** The folder's name under `threat-analysis/`, as it is (writes refuse one that is not a slug). */
  slug: string
  /** Relative to the confinement base, with the folder's name as `shownName` gives it. */
  rel: string
  bytes: Buffer
  /** What a write passes back as `expected`. */
  hash: string
  doc: FindingsDocument
}

export interface SkippedFolder {
  /** The folder's name as `shownName` gives it. */
  slug: string
  /** `symlink` for a skipped link; for a file that blocks writes, the reason it can't be read. */
  code: string
  lines: number[]
}

export interface Lookup {
  /** The file claiming the id, when exactly one does. */
  match: FindingsFile | null
  /** Folders whose files claim the id; more than one refuses writes. */
  claimants: string[]
  /** Folders that are links, skipped. */
  skipped: SkippedFolder[]
  /** Files whose model id can't be read; any refuses writes. */
  unreadable: SkippedFolder[]
  /** Every name in `threat-analysis/`, lower case (a folder name may match in any case), for choosing a free slug. */
  taken: Set<string>
}

export interface LookupOptions {
  baseDir?: string
  entryCheck?: EntryCheck
}

export async function lookupFindings(workingFolder: string, platformModelId: string, options: LookupOptions = {}): Promise<Lookup> {
  const result: Lookup = { match: null, claimants: [], skipped: [], unreadable: [], taken: new Set() }
  const levels = await levelsFor(workingFolder, [], options.baseDir)
  const walked = await walkLevels(levels, false)
  if (!walked.complete) return result
  const root = levels.analysis
  let names: string[]
  try {
    names = await fs.readdir(root)
  } catch {
    throw new FindingsFileError('io', FINDINGS_DIR)
  }
  const claims: FindingsFile[] = []
  for (const name of names.sort()) {
    result.taken.add(name.toLowerCase())
    if (name.startsWith('.')) continue
    const dir = path.join(root, name)
    const st = await fs.lstat(dir).catch(() => null)
    if (!st) continue
    if (st.isSymbolicLink()) {
      result.skipped.push({ slug: shownName(name), code: 'symlink', lines: [] })
      continue
    }
    if (!st.isDirectory()) continue
    const rel = `${relOf(levels, root)}/${shownName(name)}/${FINDINGS_FILE}`
    let bytes: Buffer | null
    try {
      bytes = (await readCheckedStat(path.join(dir, FINDINGS_FILE), rel, MAX_FILE_BYTES))?.bytes ?? null
    } catch (err) {
      result.unreadable.push({ slug: shownName(name), code: err instanceof StateFileError ? err.code : 'io', lines: [] })
      continue
    }
    // The no-follow open covers the file's own name only: the folder must still be the one inspected.
    const after = await fs.lstat(dir).catch(() => null)
    if (!after || after.isSymbolicLink() || after.dev !== st.dev || after.ino !== st.ino) {
      result.unreadable.push({ slug: shownName(name), code: 'changed', lines: [] })
      continue
    }
    if (bytes === null) continue
    const doc = FindingsDocument.parse(bytes, { rel, entryCheck: options.entryCheck })
    const claimed = doc.platformModelId
    if (claimed === null) {
      result.unreadable.push({ slug: shownName(name), code: 'unparsable', lines: doc.lines })
      continue
    }
    if (claimed === platformModelId) claims.push({ slug: name, rel, bytes, hash: hashOf(bytes), doc })
  }
  if ((await walkLevels(levels, false)).chain !== walked.chain) throw new FindingsFileError('changed', FINDINGS_DIR)
  result.claimants = claims.map((c) => shownName(c.slug))
  if (claims.length === 1) result.match = claims[0] ?? null
  return result
}

/**
 * Why a write for this model must be refused now, or null. The match's own problems block it (named by line), as
 * do two claimants, a file whose model id can't be read, and a match in a folder whose name is not a slug.
 */
export function writeBlock(lookup: Lookup): FindingsFileError | null {
  if (lookup.claimants.length > 1) return new FindingsFileError('claimants', lookup.claimants.map((s) => `${FINDINGS_DIR}/${s}`).join(', '))
  const unreadable = lookup.unreadable[0]
  if (unreadable) return new FindingsFileError('unreadable', `${FINDINGS_DIR}/${unreadable.slug}/${FINDINGS_FILE}`, unreadable.lines)
  const match = lookup.match
  if (match && !isSlug(match.slug)) return new FindingsFileError('bad_path', match.rel)
  if (match && !match.doc.writable) return new FindingsFileError('unparsable', match.rel, match.doc.lines)
  return null
}

/**
 * The folder a model's findings go in: the match's, else the slug of its name, else that slug with the platform
 * id's tail when another model has it.
 */
export function slugFor(lookup: Lookup, modelName: string, platformModelId: string): string {
  if (lookup.match) return lookup.match.slug
  const plain = slugOf(modelName)
  if (!lookup.taken.has(plain)) return plain
  const suffixed = suffixedSlug(plain, platformModelId)
  if (!lookup.taken.has(suffixed)) return suffixed
  throw new FindingsFileError('slug_taken', `${FINDINGS_DIR}/${suffixed}`)
}
