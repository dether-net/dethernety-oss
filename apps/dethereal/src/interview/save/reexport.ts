/**
 * The re-export: the platform model fetched into memory (no lock), then merged with the files and written inside the
 * caller's interview transaction, each file against the bytes it replaces, with the record, the sidecar's keys and
 * the baseline in the same commit. Nothing is written when the fetch is late or the merge cannot be placed.
 *
 * - `fetchModel`: one export, raced against the deadline.
 * - `stageReexport`: the merge (three ways when the caller gives the payload it pushed), the files staged and the
 *   stale attribute files removed, the ids remapped (record, template-field lists, the scope's crown-jewel ids), and
 *   the new baseline's prints, element by element.
 * - `finalHash`: the content hash of the tree the commit will leave, as it matches the platform (a change kept locally
 *   hashed as the platform holds it, so it still reads as a local change); call it last.
 * - `stageBaseline`: the baseline and the sync fields, through `stageAfterRecord` (written after the record, never
 *   ahead of its files).
 * - `runAfterSteps`: what the commit can't hold (state.json's and the hidden-edge decisions' ids, the class cache),
 *   best effort and idempotent.
 */
import path from 'node:path'
import type { SplitModel, UnresolvedClass, UnresolvedControl } from '@dethernety/dt-core'
import { listAttributeFiles, readModelDirectory, remapLocalSidecars, renderModelFiles, type AttributeReadIssue } from '../../utils/directory-utils.js'
import { keepLocalOnlyValues } from '../../utils/local-only-values.js'
import { alignClassCacheModules } from '../../utils/manifest-modules.js'
import { fingerprintSplitModel, loadPlatformBaseline, MODEL_PUSH_FIELDS, signPlatformBaseline, type PlatformPrints } from '../../utils/platform-baseline.js'
import { baselineElementIdsOf, contentHashOfFiles, MAX_SYNC_BYTES, syncJsonContent, type SyncMetadata } from '../../utils/sync-utils.js'
import { keepUnresolvedClasses } from '../../utils/unresolved-classes.js'
import { keepUnresolvedControls } from '../../utils/unresolved-controls.js'
import { remapRecord, RemapError } from '../record/remap.js'
import type { InterviewRecord } from '../record/schema.js'
import type { InterviewTx } from '../record/transaction.js'
import { canonicalJson } from '../../utils/canonical-json.js'
import { sha256Hex } from '../../utils/hash.js'
import { GROUP, mergeReexport, remapBags, remapSplit, unitsOf } from './merge.js'
import type { ModelExporter } from './platform.js'
import { isFileId } from '../changes/ops.js'
import { beforeDeadline, Late } from './deadline.js'
import { elementKey } from '../changes/unpushed.js'
import { DATA_ITEMS_REL, DATAFLOWS_REL, MANIFEST_REL, MODEL_FILE_MAX, SCOPE_REL, STRUCTURE_REL } from '../changes/apply.js'

export interface Fetched {
  modelId: string
  /** The export, its scope taken out (the re-export leaves `scope.json` alone). */
  split: SplitModel
  /** The export's prints, taken as it came. */
  prints: PlatformPrints
}

export type ReexportRefusal = 'merge_conflict' | 'file_unreadable' | 'id_charset' | 'remap_collision'

export interface Restaged {
  /** The record with its ids remapped (undefined when no id moved). */
  record?: InterviewRecord
  /** A replay where the files won over the export wherever they differ (`replay`, files not as pushed). */
  filesWon: boolean
  /** Local id → platform id, for the ids the files held that moved. */
  moves: Map<string, string>
  /** The merged model as the files now hold it. */
  split: SplitModel
  /** Platform ids of the elements kept as the files held them (changed since the payload). */
  kept: string[]
  /** Platform ids of the elements removed locally since the payload. */
  removed: string[]
  /** The `unpushed` entries of the kept and removed elements (and the model's own, when kept). */
  unpushedKeys: Array<{ element: string; removed?: true } | 'model:'>
  /** This machine's baseline before the re-export (the old prints a kept element keeps). */
  baselineBefore: PlatformPrints
  /** `sync.json`'s bytes as read, the expected bytes of its write. */
  syncBytes: Buffer | null
  /** Every file the re-export staged or removed, by relative path. */
  staged: string[]
  /** The files as the re-export read them under the lock (model files, attribute files, `scope.json`): the hash reuses them. */
  read: ReadonlyMap<string, Buffer | null>
  /**
   * The model files as they would be with nothing kept locally (the platform's content where the files keep a change,
   * no file where they keep an element the platform no longer has), where that differs from what is staged: the
   * content hash is taken of the files as they match the platform, so a kept change still reads as a local change.
   */
  cleanOverrides: Map<string, string | null>
  warnings: string[]
}

const TOP_FILES = [MANIFEST_REL, STRUCTURE_REL, DATAFLOWS_REL, DATA_ITEMS_REL] as const
const SYNC_REL = '.dethereal/sync.json'
const TEMPLATE_FIELDS_DIR = '.dethereal/template-fields'
const FILE_MAX = MODEL_FILE_MAX
const READ_CONCURRENCY = 8


/** The platform model, fetched into memory by the deadline: `'late'` or `'unread'` keeps nothing. */
export async function fetchModel(exporter: ModelExporter, modelId: string, opts: { deadline: number; now?: () => number }): Promise<Fetched | 'late' | 'unread'> {
  try {
    const split = await beforeDeadline(() => exporter.exportModel(modelId), opts.deadline, opts.now)
    if (!split) return 'unread'
    const prints = fingerprintSplitModel(split)
    const copy = JSON.parse(JSON.stringify(split)) as SplitModel
    delete (copy.manifest.model as { scope?: unknown }).scope
    return { modelId, split: copy, prints }
  } catch (err) {
    return err instanceof Late ? 'late' : 'unread'
  }
}

/**
 * The files' model as one print, for telling whether they are still what a push sent: everything the merge reads but
 * the model's id (a first import's lands after), its module list (derived at the push) and its scope (the payload
 * carries `scope.json` there; the save compares that file on its own).
 */
export function filesPrint(split: SplitModel): string {
  const model = { ...split.manifest.model, id: null, scope: null }
  return sha256Hex(canonicalJson({ ...split, manifest: { ...split.manifest, model, modules: null } }))
}


const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/**
 * Merge the export with the files and stage the result in `tx`. `base`: the payload the save pushed, as it was read
 * (its local ids); without it the files are taken to hold what was last pulled or pushed (the caller's check), and the
 * export replaces them. `mapping`: the push's local → platform ids. `keepNulls`: fields whose null in the files stands
 * (a clear the platform does not reflect yet): kept null over the export's value. Everything is read and decided
 * before anything is staged: a refusal stages nothing.
 */
export async function stageReexport(
  tx: InterviewTx,
  dir: string,
  fetched: Fetched,
  opts: {
    base?: SplitModel
    mapping?: ReadonlyMap<string, string>
    unresolved?: { classes?: UnresolvedClass[]; controls?: UnresolvedControl[] }
    keepNulls?: ReadonlyArray<{ elementId: string; field: string }>
    /** `scope.json` as the save read it before its push (null: none): a scope changed since is a local change. */
    scopeAtPush?: Buffer | null
    /**
     * A save with no payload in memory (a replay). The files are the base only while they still print
     * as the push sent them (`pushedPrint`); otherwise nothing of them is known to be on the platform, and each element
     * of theirs that differs from the export's wins, unsaved, so nothing local is lost to the platform's.
     */
    replay?: { pushedPrint?: string }
    /** Local ids kept as the files hold them (answers the platform did not take). */
    keepLocal?: ReadonlySet<string>
    /** A first import's elements the platform never created (no id in the mapping, none in the export): kept. */
    keepUnplaced?: boolean
    /** Platform ids the files removed since (the sidecar's removal markers): kept out of the files when the files win. */
    removedLocally?: ReadonlySet<string>
  } = {},
): Promise<Restaged | { refused: ReexportRefusal }> {
  const mapping: ReadonlyMap<string, string> = opts.mapping ?? new Map<string, string>()

  // The bytes each file is replaced against, read first: a write after them refuses the commit.
  const expected = new Map<string, Buffer | null>()
  let attributeFiles: string[]
  let scopeBytes: Buffer | null
  let syncBytes: Buffer | null
  let local: SplitModel
  const issues: AttributeReadIssue[] = []
  try {
    attributeFiles = await listAttributeFiles(dir)
    // Read a few at a time (a model's thousands of attribute files, under the lock); kept in the files' order.
    const rels = [...TOP_FILES, ...attributeFiles, SCOPE_REL]
    for (let i = 0; i < rels.length; i += READ_CONCURRENCY) {
      const batch = rels.slice(i, i + READ_CONCURRENCY)
      const got = await Promise.all(batch.map((rel) => tx.read(rel, FILE_MAX)))
      batch.forEach((rel, k) => expected.set(rel, got[k]!))
    }
    scopeBytes = expected.get(SCOPE_REL) ?? null
    expected.delete(SCOPE_REL)
    syncBytes = await tx.read(SYNC_REL, MAX_SYNC_BYTES)
    local = await readModelDirectory(dir, issues)
  } catch {
    return { refused: 'file_unreadable' }
  }
  if (issues.length) return { refused: 'file_unreadable' }

  // The mapping, one to one: two ids onto one, or onto an id another element still holds, is not placed.
  const localUnits = unitsOf(local)
  const localIds = new Set(localUnits.keys())
  const targets = new Set<string>()
  for (const [from, to] of mapping) {
    if (from === to || !localIds.has(from)) continue
    if (targets.has(to) || (localIds.has(to) && !mapping.has(to))) return { refused: 'remap_collision' }
    targets.add(to)
  }
  // The ids that move: the record, the template-field lists and the crown jewels follow them. Those the files already
  // hold under the platform's id (a save cut after its files were written) move the rest alone.
  const moves = new Map<string, string>()
  for (const [from, to] of mapping) {
    if (from === to) continue
    if (localIds.has(from)) moves.set(from, to)
    else if (localIds.has(to)) moves.set(from, to)
  }
  const to = (id: string) => mapping.get(id) ?? id

  const keep = new Set<string>(opts.keepLocal ?? [])
  const E = unitsOf(fetched.split)
  if (opts.keepUnplaced) for (const id of localIds) if (!mapping.has(id) && !E.has(id)) keep.add(id)
  let base = opts.base
  let filesWon = false
  const droppedLocally: string[] = []
  if (!base && opts.replay) {
    if (opts.replay.pushedPrint !== undefined && filesPrint(local) === opts.replay.pushedPrint) base = local
    else {
      filesWon = true
      // An element the files removed since stays out, rather than coming back from the export.
      for (const id of opts.removedLocally ?? []) if (E.has(id) && !localIds.has(id)) droppedLocally.push(id)
      const ours = fingerprintSplitModel(remapSplit(local, mapping))
      for (const id of localIds) {
        const p = has(ours, to(id)) ? ours[to(id)] : undefined
        const e = has(fetched.prints, to(id)) ? fetched.prints[to(id)] : undefined
        if (!p || !e || MODEL_PUSH_FIELDS.some((f) => p.f[f] !== e.f[f])) keep.add(id)
      }
      // The model's own fields compared with the platform's likewise.
      const theirs = fetched.split.manifest.model
      base = { ...local, manifest: { ...local.manifest, model: { ...local.manifest.model, name: theirs.name, description: theirs.description, controls: theirs.controls } } } as SplitModel
    }
  }
  const merged = base
    ? mergeReexport(local, base, fetched.split, mapping, { keep, drop: new Set(droppedLocally), filesWon })
    : { split: JSON.parse(JSON.stringify(fetched.split)) as SplitModel, kept: [] as string[], removed: [] as string[], modelKept: false }
  if ('refused' in merged) return { refused: merged.refused }
  const split = merged.split

  // What update_model's re-export keeps of the files: empty lists, class-less values, what the push could not bind.
  // Applied alike to the files as they would be with nothing kept locally, the tree the content hash is taken of.
  const localRekeyed = remapBags(local.attributes, moves)
  const keepValues = (target: SplitModel): string[] => {
    const kept = keepLocalOnlyValues(target, localRekeyed as never)
    target.attributes = kept.attributes as never
    keepUnresolvedClasses(target, local.attributes as never, opts.unresolved?.classes, new Map(moves))
    keepUnresolvedControls(target, local, opts.unresolved?.controls, new Map(moves))
    return kept.warnings
  }
  const keptValues = { warnings: keepValues(split) }
  const keptAny = merged.kept.length > 0 || merged.removed.length > 0 || merged.modelKept
  const clean = keptAny ? (JSON.parse(JSON.stringify(fetched.split)) as SplitModel) : null
  if (clean) keepValues(clean)

  // A clear the platform does not reflect yet keeps the files' null, so the next save sends it again.
  const keptNulls: Array<{ group: string; id: string }> = []
  const groups = split.attributes as unknown as Record<string, Record<string, { attributes?: Record<string, unknown> }> | undefined>
  const localGroups = local.attributes as unknown as Record<string, Record<string, { attributes?: Record<string, unknown> }> | undefined>
  for (const { elementId, field } of opts.keepNulls ?? []) {
    const to = mapping.get(elementId) ?? elementId
    for (const g of Object.values(GROUP)) {
      const localBag = localGroups?.[g]
      const bag = groups?.[g]
      if (!localBag || !has(localBag, elementId) || !bag || !has(bag, to)) continue
      const localAnswers = localBag[elementId]!.attributes
      if (!localAnswers || !has(localAnswers, field) || localAnswers[field] !== null) continue
      bag[to] = { ...bag[to]!, attributes: { ...(bag[to]!.attributes ?? {}), [field]: null } }
      keptNulls.push({ group: g, id: to })
    }
  }

  let files: Map<string, string>
  let cleanFiles: Map<string, string> | null = null
  try {
    files = renderModelFiles(split)
  } catch {
    return { refused: 'id_charset' }
  }
  // The tree the hash is taken of never refuses the save: a render it can't make leaves the hash on the files as staged.
  try {
    if (clean) cleanFiles = renderModelFiles(clean)
  } catch {
    cleanFiles = null
  }
  const folded = new Set<string>()
  for (const rel of files.keys()) {
    const id = rel.startsWith('attributes/') ? path.basename(rel, '.json') : null
    if (id !== null && !isFileId(id)) return { refused: 'id_charset' }
    if (folded.has(rel.toLowerCase())) return { refused: 'id_charset' }
    folded.add(rel.toLowerCase())
  }

  // The files with a kept null, as they would be without it (the platform's value): for the content hash.
  const keepNullRels = new Map<string, string>()
  if (keptNulls.length) {
    let withoutNulls = cleanFiles
    if (!withoutNulls) {
      const c = JSON.parse(JSON.stringify(fetched.split)) as SplitModel
      keepValues(c)
      try {
        withoutNulls = renderModelFiles(c)
      } catch {
        withoutNulls = new Map()
      }
    }
    for (const { group, id } of keptNulls) {
      const rel = `attributes/${group}/${id}.json`
      const content = withoutNulls.get(rel)
      if (content !== undefined) keepNullRels.set(rel, content)
    }
  }

  let record: InterviewRecord | undefined
  if (moves.size) {
    try {
      record = remapRecord(tx.record, moves)
    } catch (err) {
      if (err instanceof RemapError) return { refused: 'remap_collision' }
      throw err
    }
  }

  // The template-field lists and the crown jewels that follow the moved ids: read now, staged below.
  const listMoves: Array<{ oldRel: string; newRel: string; bytes: Buffer; newBytes: Buffer | null }> = []
  try {
    for (const [from, to] of moves) {
      if (!isFileId(from) || !isFileId(to)) continue
      const oldRel = `${TEMPLATE_FIELDS_DIR}/${from}.json`
      const bytes = await tx.read(oldRel, FILE_MAX)
      if (!bytes) continue
      const newRel = `${TEMPLATE_FIELDS_DIR}/${to}.json`
      listMoves.push({ oldRel, newRel, bytes, newBytes: await tx.read(newRel, FILE_MAX) })
    }
  } catch {
    return { refused: 'file_unreadable' }
  }
  const scopeNext = moves.size ? scopeWithIds(scopeBytes, moves) : null

  // Everything is decided: now staged, the files first, then the lists and the scope that follow the ids.
  const staged: string[] = []
  for (const [rel, content] of files) {
    const current = expected.has(rel) ? expected.get(rel)! : null
    if (current !== null && current.toString('utf8') === content) continue
    tx.stage(rel, content, current)
    staged.push(rel)
  }
  for (const rel of attributeFiles) {
    if (files.has(rel)) continue
    const bytes = expected.get(rel)
    if (!bytes) continue
    tx.stageRemove(rel, bytes)
    staged.push(rel)
  }
  for (const m of listMoves) {
    tx.stage(m.newRel, m.bytes.toString('utf8'), m.newBytes)
    tx.stageRemove(m.oldRel, m.bytes)
    staged.push(m.newRel, m.oldRel)
  }
  if (scopeNext !== null) {
    tx.stage(SCOPE_REL, scopeNext, scopeBytes)
    staged.push(SCOPE_REL)
  }

  const units = unitsOf(split)
  const baseUnits = unitsOf(base ?? local)
  const back = new Map([...mapping].map(([from, to]) => [to, from]))
  const unpushedKeys: Restaged['unpushedKeys'] = []
  for (const id of merged.kept) {
    const u = units.get(id)
    if (u) unpushedKeys.push({ element: elementKey(u.kind, id) })
  }
  for (const id of merged.removed) {
    if (droppedLocally.includes(id)) {
      unpushedKeys.push({ element: elementKey(E.get(id)!.kind, id), removed: true })
      continue
    }
    const b = baseUnits.get(back.get(id) ?? id)
    if (b) unpushedKeys.push({ element: elementKey(b.kind, id), removed: true })
  }
  if (merged.modelKept) unpushedKeys.push('model:')

  return {
    ...(record ? { record } : {}),
    filesWon,
    moves,
    split,
    kept: merged.kept,
    removed: merged.removed,
    unpushedKeys,
    baselineBefore: (await loadPlatformBaseline(dir, fetched.modelId)).elements ?? {},
    syncBytes,
    staged,
    read: new Map([...expected, [SCOPE_REL, scopeBytes]]),
    cleanOverrides: overridesOf(files, cleanFiles, keepNullRels, scopeOverride(opts.scopeAtPush, scopeNext ?? scopeBytes?.toString('utf8') ?? null, moves)),
    warnings: keptValues.warnings,
  }
}

/**
 * The baseline's prints after a re-export: the export's, but for the elements in `keepOld` (an edit seen on the
 * platform, or an element the files keep that the platform no longer has), which keep this machine's old print, or
 * none: so the next save's check refuses them until a read takes the platform in.
 */
export function baselinePrints(exported: PlatformPrints, before: PlatformPrints, keepOld: ReadonlySet<string>): PlatformPrints {
  const out: PlatformPrints = {}
  for (const [id, p] of Object.entries(exported)) if (!keepOld.has(id)) out[id] = p
  for (const id of keepOld) if (has(before, id)) out[id] = before[id]!
  return out
}

/** Where the files as they would be with nothing kept differ from the files staged: those paths' clean content. */
function overridesOf(
  files: ReadonlyMap<string, string>,
  clean: ReadonlyMap<string, string> | null,
  keepNullRels: ReadonlyMap<string, string>,
  scope: { content: string | null } | null,
): Map<string, string | null> {
  const out = new Map<string, string | null>()
  if (scope) out.set(SCOPE_REL, scope.content)
  if (clean) {
    for (const [rel, content] of files) if (clean.get(rel) !== content) out.set(rel, clean.get(rel) ?? null)
    for (const [rel, content] of clean) if (!files.has(rel)) out.set(rel, content)
  }
  for (const [rel, content] of keepNullRels) if (!out.has(rel)) out.set(rel, content)
  return out
}

/**
 * The scope as the push left it, its ids moved as the files' are, when the scope the commit leaves differs from it (a
 * turn changed the scope during the save): null when they are the same, or the save gave no scope.
 */
function scopeOverride(atPush: Buffer | null | undefined, after: string | null, moves: ReadonlyMap<string, string>): { content: string | null } | null {
  if (atPush === undefined) return null
  const pushed = atPush === null ? null : (scopeWithIds(atPush, moves) ?? atPush.toString('utf8'))
  return pushed === after ? null : { content: pushed }
}

/** The scope with its crown-jewel element ids moved (ids only); null when nothing moved or it can't be read. */
function scopeWithIds(bytes: Buffer | null, moves: ReadonlyMap<string, string>): string | null {
  if (!bytes) return null
  let scope: { crown_jewel_elements?: unknown }
  try {
    scope = JSON.parse(bytes.toString('utf8')) as typeof scope
  } catch {
    return null
  }
  const map = scope?.crown_jewel_elements
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null
  let changed = false
  const next = Object.fromEntries(Object.entries(map as Record<string, unknown>).map(([jewel, ids]) => {
    if (!Array.isArray(ids)) return [jewel, ids]
    return [jewel, ids.map((id) => {
      const to = typeof id === 'string' ? moves.get(id) : undefined
      if (to) changed = true
      return to ?? id
    })]
  }))
  return changed ? JSON.stringify({ ...scope, crown_jewel_elements: next }, null, 2) : null
}

/**
 * The content hash of the tree the commit will leave, as it matches the platform: the staged contents over the files as
 * they are, removals left out, then the re-export's clean overrides (a change it kept locally, hashed as the platform
 * holds it). The overrides win over a caller's later restage of the same path, and `extra` (other paths the caller
 * staged) is taken as matching the platform. With nothing kept, it is `computeContentHash` of the committed tree.
 */
export async function finalHash(tx: InterviewTx, restaged: Pick<Restaged, 'staged' | 'cleanOverrides' | 'read'>): Promise<string> {
  // The files as the re-export read them, the same lock still held: only a staged one is taken anew.
  const rels = new Set<string>([...restaged.read.keys(), ...restaged.staged])
  const files = new Map<string, Buffer | string>()
  for (const rel of rels) {
    if (rel.startsWith(`${TEMPLATE_FIELDS_DIR}/`)) continue
    const staged = tx.stagedContent(rel)
    if (staged === null) continue
    if (typeof staged === 'string') {
      files.set(rel, staged)
      continue
    }
    const bytes = restaged.read.has(rel) ? restaged.read.get(rel) : await tx.read(rel, FILE_MAX)
    if (bytes) files.set(rel, bytes)
  }
  // The files as they match the platform: a change the re-export kept locally stays a local change.
  for (const [rel, content] of restaged.cleanOverrides) {
    if (content === null) files.delete(rel)
    else files.set(rel, content)
  }
  return contentHashOfFiles(files)
}

/**
 * The baseline and the sync fields for the tree the commit leaves: `pull_content_hash` (and, for a save, the push's)
 * as `hash`, `last_pull_at` after `last_push_at`, the element ids, the signed prints; staged after the record.
 */
export async function stageBaseline(
  tx: InterviewTx,
  dir: string,
  modelId: string,
  restaged: Pick<Restaged, 'split' | 'syncBytes'>,
  prints: PlatformPrints,
  hash: string,
  opts: { pushed: boolean; now?: () => number },
): Promise<void> {
  const now = (opts.now ?? Date.now)()
  const signed = await signPlatformBaseline(dir, modelId, prints)
  const patch: Partial<Omit<SyncMetadata, 'platform_baseline'>> & { platform_baseline: SyncMetadata['platform_baseline'] | null } = {
    platform_model_id: modelId,
    ...(opts.pushed ? { last_push_at: new Date(now).toISOString(), push_content_hash: hash } : {}),
    // After the push's time, so a status reads the pull as the later sync.
    last_pull_at: new Date(now + 1).toISOString(),
    pull_content_hash: hash,
    baseline_element_ids: baselineElementIdsOf(restaged.split),
    platform_baseline: signed.record,
  }
  const bytes = restaged.syncBytes
  let existing: SyncMetadata | null
  try {
    existing = bytes ? (JSON.parse(bytes.toString('utf8')) as SyncMetadata) : null
  } catch {
    existing = null
  }
  tx.stageAfterRecord(SYNC_REL, syncJsonContent(existing, patch), bytes)
}

/** What the commit can't hold, after it: best effort, idempotent; the warnings it gives. */
export async function runAfterSteps(dir: string, restaged: Pick<Restaged, 'moves' | 'split'>): Promise<string[]> {
  const warnings: string[] = []
  if (restaged.moves.size) {
    // The template-field lists and the scope moved in the commit: here, the rest (state.json, hidden-edge decisions).
    const w = await remapLocalSidecars(dir, new Map(restaged.moves)).catch(() => ['remap_after_failed'])
    if (w?.length) warnings.push(...w)
  }
  const aligned = await alignClassCacheModules(dir, restaged.split).catch(() => ['class_cache_not_aligned'])
  warnings.push(...aligned)
  return warnings
}

