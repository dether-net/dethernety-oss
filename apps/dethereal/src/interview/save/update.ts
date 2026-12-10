/**
 * The update's checks before anything is sent: the deletions it will really make (the live model's elements the
 * payload no longer holds), and the platform's changes since the last pull or push, as a typed refusal.
 */
import type { SplitModel } from '@dethernety/dt-core'
import { readModelDirectory } from '../../utils/directory-utils.js'
import { fingerprintSplitModel, loadPlatformBaseline, MODEL_ELEMENT_ID, type PlatformCheck, type PlatformPrints } from '../../utils/platform-baseline.js'
import { PLATFORM_ID } from '../../utils/platform-settings.js'
import { sha256Hex } from '../../utils/hash.js'
import { ELEMENT_ID } from '../changes/ops.js'
import { BASELINES, GATE_CHECK, MAX_GATE_CHECKS, type RefusalField } from './entry.js'
import { HEX64 } from '../util.js'

/** An element a save deletes, as the person is told of it: platform data, display text only. */
export interface Deleting {
  id: string
  kind: string
  name: string
}
/** The most deletions a reply names (the count is always the whole). */
export const MAX_DELETING = 100

// Line breaks of every kind, read as a space; then control, format, private-use and default-ignorable characters, and
// lone surrogates, removed.
const LINE_BREAK = /[\r\n\v\f\u0085\p{Zl}\p{Zp}]/gu
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}\u{D800}-\u{DFFF}]/gu

/** Platform text shown as a name: NFC, nothing invisible, whitespace collapsed, at most 200 characters (never half a pair). */
export function shownName(name: string): string {
  const plain = name.normalize('NFC').replace(LINE_BREAK, ' ').replace(INVISIBLE, '').normalize('NFC').replace(/\s+/gu, ' ').trim()
  return Array.from(plain).slice(0, 200).join('')
}

/**
 * The deletions as one short, exact token: the first 16 hex characters of the sha256 of the deleted ids, sorted, joined
 * by a line break. The person's approval names it, and the save deletes only the set it stands for.
 */
export function deletionsDigest(ids: readonly string[]): string {
  return sha256Hex([...ids].sort().join('\n')).slice(0, 16)
}

/** The platform elements `prints` holds that the payload does not (as the same kind), but the model and its default boundary. */
export function deletionsOf(prints: PlatformPrints, defaultBoundaryId: string | null, split: SplitModel): { count: number; items: Deleting[]; digest?: string } {
  const sent = fingerprintSplitModel(split)
  // The root is never deleted: by its id, and as the boundary with no parent (the files' root id may not be the prints').
  const filesRoot = split.structure?.defaultBoundary?.id
  const rootStructure = filesRoot && Object.hasOwn(sent, filesRoot) ? sent[filesRoot]!.f.structure : undefined
  const items: Deleting[] = []
  const ids: string[] = []
  let count = 0
  for (const [id, print] of Object.entries(prints)) {
    if (id === MODEL_ELEMENT_ID || id === defaultBoundaryId) continue
    if (rootStructure !== undefined && print.k === 'boundary' && print.f.structure === rootStructure) continue
    if (Object.hasOwn(sent, id) && sent[id]!.k === print.k) continue
    count++
    ids.push(id)
    if (items.length < MAX_DELETING && ELEMENT_ID.test(id)) items.push({ id, kind: print.k, name: shownName(print.n) })
  }
  return count > 0 ? { count, items, digest: deletionsDigest(ids) } : { count, items }
}

/**
 * The deletions a save of the folder's files makes: the count the save's `deletions` must carry, and the elements by
 * name. By the verified platform baseline (the platform as the last pull or push left it) against the model files, by
 * the save's own rule: a save whose check passes deletes exactly these (a platform changed since is refused anyway).
 * A first save (no model id yet) deletes nothing. Null when the model has an id but no verified baseline, or the files
 * cannot be read: then only the save's check knows.
 */
export async function pendingDeletions(dir: string): Promise<{ count: number; items: Deleting[]; digest?: string } | null> {
  try {
    const files = await readModelDirectory(dir)
    const modelId = files.manifest?.model?.id
    if (modelId === null || modelId === undefined) return { count: 0, items: [] }
    if (typeof modelId !== 'string' || !PLATFORM_ID.test(modelId)) return null
    const baseline = await loadPlatformBaseline(dir, modelId)
    if (baseline.state !== 'verified' || !baseline.elements) return null
    return deletionsOf(baseline.elements, files.structure?.defaultBoundary?.id ?? null, files)
  } catch {
    return null
  }
}

/** The most bytes of changed ids a refusal records, well inside the journal's bound; past it, the count alone. */
const MAX_CHANGED_ID_BYTES = 160 * 1024

/**
 * The push gate's refusal codes as the outcome records them (Gate 2's failing checks, or the code another refusal
 * names): code-shaped names only, once each, at most 20; `push_gate` when none is.
 */
export function gateCodes(codes: readonly string[]): string[] {
  const names = [...new Set(codes.filter((c) => GATE_CHECK.test(c)))].slice(0, MAX_GATE_CHECKS)
  return names.length ? names : ['push_gate']
}

/** The change check's refusal as the save records it: typed fields only, never its message or element names. */
export function refusalField(check: PlatformCheck): RefusalField | null {
  const data = check.refusal?.data as { baseline?: unknown; revision?: unknown; changed_ids?: unknown; changes_total?: unknown } | undefined
  if (!data) return null
  const baseline = BASELINES.find((b) => b === data.baseline) ?? 'unverifiable'
  const ids = Array.isArray(data.changed_ids) ? data.changed_ids.filter((id): id is string => typeof id === 'string') : []
  return {
    code: 'PLATFORM_CHANGED_SINCE_SYNC',
    baseline,
    revision: typeof data.revision === 'string' && HEX64.test(data.revision) ? data.revision : '0'.repeat(64),
    // An id the platform gave that the charset refuses is not recorded, nor a list past the byte bound: the count
    // still says how many changed.
    changed_ids: idsWithin(ids.filter((id) => id === MODEL_ELEMENT_ID || ELEMENT_ID.test(id))),
    changes_total: typeof data.changes_total === 'number' && Number.isSafeInteger(data.changes_total) && data.changes_total >= 0 ? data.changes_total : ids.length,
  }
}

function idsWithin(ids: string[]): string[] {
  let bytes = 0
  for (const id of ids) bytes += Buffer.byteLength(id) + 3
  return bytes > MAX_CHANGED_ID_BYTES ? [] : ids
}
