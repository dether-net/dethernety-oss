/**
 * Where findings live, and the walk that keeps every write inside the project.
 *
 * Findings are kept at `<working folder>/threat-analysis/<slug>/findings.yaml`. The working folder must pass
 * `validatePathConfinement` and be inside the confinement base itself (a path the model registry admits is not
 * enough). Then every directory from the base down to the file's folder is checked with lstat: a link or a
 * non-directory at any level refuses the call. Errors name a path relative to the base and a code, never an
 * absolute path.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { confinementRoot, validatePathConfinement } from '../../utils/path-confinement.js'

export const FINDINGS_DIR = 'threat-analysis'
export const FINDINGS_FILE = 'findings.yaml'
export const IGNORE_FILE = '.gitignore'
/** The cap on every file read or written under `threat-analysis/`. */
export const MAX_FILE_BYTES = 256 * 1024

const SLUG = /^[a-z0-9-]{1,48}$/
const SLUG_MAX = 48
/** A file name inside a slug folder: findings.yaml, or an output the analysis writes. */
const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/

export type FindingsErrorCode =
  | 'outside_root'
  | 'bad_path'
  | 'symlink'
  | 'not_directory'
  | 'not_regular'
  | 'hardlinked'
  | 'too_large'
  | 'changed'
  | 'busy'
  | 'io'
  | 'unparsable'
  | 'claimants'
  | 'unreadable'
  | 'slug_taken'

/** A findings path that cannot be read or written safely. The message holds a relative path and a code only. */
export class FindingsFileError extends Error {
  constructor(readonly code: FindingsErrorCode, readonly rel: string, readonly lines: number[] = []) {
    super(`${rel}: ${code.replaceAll('_', ' ')}${lines.length ? ` (line ${lines.join(', ')})` : ''}`)
    this.name = 'FindingsFileError'
  }
}

export function isSlug(s: string): boolean {
  return SLUG.test(s)
}

/**
 * A folder name from `threat-analysis/` as it may be shown: a cloned repository chooses these names, so anything
 * but ASCII letters, digits, dots, hyphens and underscores becomes `?`, and a long name is cut.
 */
export function shownName(name: string): string {
  const plain = Array.from(name, (c) => (/^[A-Za-z0-9._-]$/.test(c) ? c : '?')).join('')
  return plain.length > 64 ? `${plain.slice(0, 61)}...` : plain
}

/** The slug for a model name: lower case ASCII letters, digits and hyphens, at most 48 characters. */
export function slugOf(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '')
  return slug || 'model'
}

/** The slug with the platform id's tail added, for when the plain slug is taken by another model. */
export function suffixedSlug(slug: string, platformModelId: string): string {
  const tail = platformModelId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-8) || 'x'
  const head = slug.slice(0, SLUG_MAX - tail.length - 1).replace(/-+$/, '')
  return head ? `${head}-${tail}` : tail
}

/**
 * A path below `threat-analysis/`, checked: `.gitignore`, or `<slug>/<file name>`. Returns the folders under
 * `threat-analysis/` and the file's name.
 */
export function checkedRel(rel: string): { sub: string[]; name: string } {
  if (rel === IGNORE_FILE) return { sub: [], name: rel }
  const parts = rel.split('/')
  const [slug, name] = parts
  if (parts.length === 2 && slug !== undefined && name !== undefined && isSlug(slug) && FILE_NAME.test(name) && !name.includes('..')) {
    return { sub: [slug], name }
  }
  throw new FindingsFileError('bad_path', `${FINDINGS_DIR}/?`)
}

function within(base: string, p: string): boolean {
  return p === base || p.startsWith(base.endsWith(path.sep) ? base : base + path.sep)
}

/** The directory levels a findings path passes through, from the confinement base down. */
export interface Levels {
  base: string
  /** Absolute directories, the base first, `threat-analysis/` and `sub` last. */
  dirs: string[]
  /** The index of `threat-analysis/` in `dirs`. */
  analysisAt: number
  /** `threat-analysis/` itself. */
  analysis: string
  /** The last level: the file's folder. */
  folder: string
}

/** Resolve the working folder and list the levels down to `threat-analysis/<sub…>`. Nothing is created. */
export async function levelsFor(workingFolder: string, sub: string[], baseDir?: string): Promise<Levels> {
  let base: string
  let real: string
  try {
    base = await confinementRoot(baseDir)
    real = await validatePathConfinement(workingFolder, base)
  } catch {
    throw new FindingsFileError('outside_root', '.')
  }
  // The registry of model folders may admit a path outside the base: never for findings.
  if (!within(base, real)) throw new FindingsFileError('outside_root', '.')
  const dirs = [base]
  let last = base
  for (const part of path.relative(base, real).split(path.sep).filter(Boolean)) dirs.push((last = path.join(last, part)))
  const analysisAt = dirs.length
  const analysis = path.join(real, FINDINGS_DIR)
  dirs.push((last = analysis))
  for (const part of sub) dirs.push((last = path.join(last, part)))
  return { base, dirs, analysisAt, analysis, folder: last }
}

export function relOf(levels: Levels, abs: string): string {
  return path.relative(levels.base, abs) || '.'
}

/**
 * lstat every level; a link or a non-directory refuses. Levels from `threat-analysis/` down that are missing are
 * created when `create` is set (0700), and end the walk otherwise. Returns the identity of the walked chain, so two
 * equal results mean nothing on the way was swapped, and whether every level exists.
 */
export async function walkLevels(levels: Levels, create: boolean): Promise<{ chain: string; complete: boolean }> {
  const ids: string[] = []
  for (const [i, dir] of levels.dirs.entries()) {
    const rel = relOf(levels, dir)
    let st = await lstatOrNull(dir, rel)
    if (!st) {
      if (i < levels.analysisAt) throw new FindingsFileError('changed', rel)
      if (!create) return { chain: ids.join('/'), complete: false }
      await fs.mkdir(dir, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'EEXIST') throw new FindingsFileError('io', rel)
      })
      st = await lstatOrNull(dir, rel)
      if (!st) throw new FindingsFileError('changed', rel)
    }
    if (st.isSymbolicLink()) throw new FindingsFileError('symlink', rel)
    if (!st.isDirectory()) throw new FindingsFileError('not_directory', rel)
    ids.push(`${st.dev}:${st.ino}`)
  }
  return { chain: ids.join('/'), complete: true }
}

async function lstatOrNull(abs: string, rel: string) {
  try {
    return await fs.lstat(abs)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return null
    if (code === 'ENOTDIR') throw new FindingsFileError('not_directory', rel)
    throw new FindingsFileError('io', rel)
  }
}
