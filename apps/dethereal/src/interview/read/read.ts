/**
 * `interview_read`: a part's opening in one call. It brings the person's edits on the platform into the local model:
 * the platform model is fetched into memory and staged under the interview's lock (no direct export, no sibling copy);
 * what the person deleted and edited is found by comparing the platform with itself (this machine's baseline prints
 * against the fetched model's); the record is reconciled; the workflow state merges the pulled content; and the
 * checks run as at a part's end. A waiting save's outcome is shown, and acknowledged.
 *
 * It never reads over answers not yet saved, with one exception: once per refused save (`after_refused_save`), after a
 * backup of the local model, so the person's answers can be applied again over the platform's edits; this machine's
 * unsaved values there are left as they are and reported as conflicts. It never replays the journal.
 *
 * One deadline (42 s). A save in progress is waited for until 30 s before it; a read already running, or a fetch the
 * time left can't hold, is `edits_not_read_yet` (send the read again). Nothing is written before the fetch has
 * finished, except the refusal mode's backup.
 */
import { randomBytes } from 'node:crypto'
import { sha256Hex } from '../../utils/hash.js'
import fs from 'node:fs/promises'
import type { ApolloClient } from '@apollo/client'
import { loadPlatformBaseline, type PlatformPrints } from '../../utils/platform-baseline.js'
import { settlementOn, type SettlementMode } from '../../utils/settlement-switch.js'
import { isStaleContentHashVersion, localChangeStatus, readSyncJson } from '../../utils/sync-utils.js'
import { renderModelFiles, validatePathConfinement } from '../../utils/directory-utils.js'
import { guardedGatesWithInput } from '../../tools/validate-model.tool.js'
import { mergePulledState } from '../../tools/model-state.tool.js'
import { awaitPushIdle, beginSave, endSave, readBusy } from '../changes/push-state.js'
import { readEntry, type RefusalField, type SaveEntry, type SaveOutcome } from '../save/entry.js'
import { approvedDigest, saveFence } from '../save/steps.js'
import { reconcileRecord } from '../record/remap.js'
import { RECORD_REL, type InterviewRecord } from '../record/schema.js'
import { readClassTemplates } from '../../utils/gates.js'
import { isBinding, journalBinding, withInterviewLock, type InterviewCommit, type InterviewTx } from '../record/transaction.js'
import { checksOf, shownName, shownOutcome, waitingOutcome, type ShownOutcome, type TurnChecks } from '../turn/turn.js'
import { modelElementKeys } from '../turn/clears.js'
import { pendingClears } from '../save/clears.js'
import { backedUpFilesNow, readBackupIndex, readBackupRel, SAVE_ID, sameSaveId, writeReadBackup, type BackupIndex } from './backup.js'
import { MAX_LISTED_EDITS, readEdits, type ReadEdit } from './edits.js'
import { realPlatform, type ModelExporter } from '../save/platform.js'
import { baselinePrints, fetchModel, finalHash, runAfterSteps, stageBaseline, stageReexport, type Fetched, type Restaged } from '../save/reexport.js'
import { bumpGen, ID64, isObj, withEntries } from '../util.js'
import { MODEL_FILE_MAX } from '../changes/index.js'
import { refusalCodeOf } from '../errors.js'
import { SIDECAR_REL } from '../record/sidecar.js'
import { factModel } from '../facts/model-view.js'
import { listFacts, type ListedFact } from '../facts/ops.js'
import { reconcileFacts } from '../facts/reconcile.js'
import { blockedFields } from '../turn/facts-step.js'
import { attributeRel } from '../changes/apply.js'
import type { InterviewBinding } from '../record/journal.js'

export const READ_DEADLINE_MS = 42_000
/** A save in progress is waited for until this long before the deadline. */
const SAVE_WAIT_RESERVE_MS = 30_000
/** Kept for the main transaction (its lock wait and its commit) once the fetch is done. */
const COMMIT_RESERVE_MS = 8_000
/** The main transaction's locks must be held by this long before the deadline, leaving the commit its time. */
const LOCK_RESERVE_MS = 6_000
/** Kept for the state merge and the checks after the commit. */
const AFTER_RESERVE_MS = 2_000

/**
 * How long the export of a model of this many elements takes at the 90th percentile, in ms: the read does not start
 * a fetch the time left can't hold. A conservative estimate until the lab measurement sets it.
 */
export const exportBudgetMs = (elements: number): number => 6_000 + 20 * elements

export interface ReadInput {
  directory_path: string
  /** Read once after a refused save, over the answers it could not save: they are backed up first */
  after_refused_save?: boolean
  /** This read's id: a retry with the same id is shown the save outcome this read acknowledged */
  read_id?: string
}

export interface ReadEnv {
  client: ApolloClient | null
  identityToken?: string
  platformUrl: string
  now?: () => number
  settlement?: SettlementMode
  debug?: boolean
}

export interface ReadDeps {
  /** What the model is exported through; the platform's own when not given */
  exporter?: ModelExporter
  /** The export's time budget by model size */
  exportBudgetMs?: (elements: number) => number
  /** Tests only: the main transaction's crash and fault hooks */
  lockOptions?: { testCrashAfterStagedFiles?: boolean; failAfterReplaces?: number }
}

export type ReadStatus = 'read' | 'save_unfinished' | 'edits_not_read_yet' | 'unsaved_changes' | 'not_saved_yet'

type Named = { items: string[]; total: number }

export interface ReadData {
  status: ReadStatus
  /**
   * `save_unfinished`: the unfinished save, as a save sends it again: its `save_id`, the `deletions` it started with
   * and its `deletions_digest` when it had one.
   */
  save_id?: string
  deletions?: number
  deletions_digest?: string
  /** The elements the person deleted on the platform, by name */
  deleted?: Named
  /** The person's edits on the platform, by name (`was`: the name it had, where renamed); `from_save`: the edits a
   * background save took in, by their names now */
  edits_seen?: { items: Array<Pick<ReadEdit, 'name' | 'was' | 'kind' | 'change' | 'fields'>>; total: number; from_save?: { items: string[]; total: number } }
  /** No baseline this machine can trust: every element was listed as possibly changed */
  baseline_unavailable?: true
  /** The refused save's refusal, read from its entry (refusal mode) */
  refusal?: RefusalField
  /** The backup of the local model (refusal mode) */
  backup_path?: string
  /** Refusal mode: elements where this machine's unsaved answers and the platform differ, for the re-apply */
  conflicts?: Named
  /** What the shared facts changed at this read: carried confirmations re-checked, fills written and cleared */
  facts_changed?: string[]
  /** Every fact not retracted, by id: what a later turn names it by */
  facts?: ListedFact[]
  /** The workflow state after the merge */
  state?: Record<string, unknown> | { refusal: string } | 'not_run'
  checks?: TurnChecks | 'not_run'
  push_outcome?: ShownOutcome
  warnings: string[]
}

export type ReadResult =
  | { ok: true; data: ReadData }
  | { ok: false; code: string; retryable: boolean; refusal?: RefusalField; backup_path?: string }

const RETRYABLE = new Set(['busy', 'changed', 'platform_unavailable'])
const refuse = (code: string, extra: { refusal?: RefusalField; backup_path?: string } = {}): ReadResult => ({ ok: false, code, retryable: RETRYABLE.has(code), ...extra })
const status = (s: Exclude<ReadStatus, 'read'>, warnings: string[] = []): ReadResult => ({ ok: true, data: { status: s, warnings } })
/** An unfinished save: what sending it again takes, so the next save finishes it at once. */
const unfinished = (entry: SaveEntry | null, warnings: string[] = []): ReadResult => ({
  ok: true,
  data: {
    status: 'save_unfinished',
    ...(entry ? { save_id: entry.save_id, deletions: entry.deletions, ...(approvedDigest(entry.deletions, entry.deletions_digest) ? { deletions_digest: entry.deletions_digest } : {}) } : {}),
    warnings,
  },
})
/**
 * Unsaved answers: the read waits for a save. The last save's outcome goes with it, so a save the platform refused
 * is seen at once, and not saved again into the same refusal; but not once a read has brought that refusal in
 * (`handled`): what is unsaved now came after it.
 */
const unsavedStatus = (waiting: ReturnType<typeof waitingOutcome>, handled: boolean, warnings: string[] = []): ReadResult =>
  withWaiting('unsaved_changes', waiting, handled, warnings)

/**
 * A status that reads nothing, with the last save's outcome when one waits and no read has brought it in: shown, never
 * acknowledged, so the next turn still brings it.
 */
const withWaiting = (s: 'unsaved_changes' | 'not_saved_yet', waiting: ReturnType<typeof waitingOutcome>, handled: boolean, warnings: string[] = []): ReadResult => {
  const outcome = waiting && !handled ? shownOutcome(waiting.outcome, waiting.names) : undefined
  return { ok: true, data: { status: s, warnings, ...(outcome ? { push_outcome: outcome } : {}) } }
}

const parseJson = (b: Buffer | string | null): unknown => {
  if (b === null) return null
  try {
    return JSON.parse(typeof b === 'string' ? b : b.toString('utf8'))
  } catch {
    return undefined
  }
}
const listOf = (file: unknown, key: string): unknown[] => (Array.isArray(file) ? file : isObj(file) && Array.isArray(file[key]) ? (file[key] as unknown[]) : [])

/** This process's reads, by the model folder's real path: checked and taken in one step, with no wait between. */
const reading = new Set<string>()

/** The platform's attribute values in a fetched model, by element id. */
function platformValuesOf(fetched: Fetched, live: PlatformPrints): Map<string, Readonly<Record<string, unknown>>> {
  const out = new Map<string, Readonly<Record<string, unknown>>>()
  const attrs = (fetched.split.attributes ?? {}) as Record<string, unknown>
  for (const kind of ['boundaries', 'components', 'dataFlows', 'dataItems']) {
    const byId = attrs[kind]
    if (!isObj(byId)) continue
    for (const [id, e] of Object.entries(byId)) out.set(id, isObj(e) && isObj(e.attributes) ? e.attributes : {})
  }
  // An element the platform holds with no attribute entry holds no values.
  for (const id of Object.keys(live)) if (!out.has(id)) out.set(id, {})
  return out
}

/** A staged or current model file under the lock: null when absent, undefined when it doesn't parse. */
async function fileOf(tx: InterviewTx, rel: string): Promise<unknown> {
  const staged = tx.stagedContent(rel)
  if (typeof staged === 'string') return parseJson(staged)
  return parseJson(await tx.read(rel, MODEL_FILE_MAX))
}

/** The sidecar's `platform_ids` as the files the transaction leaves describe them; null when they can't be read. */
async function platformIdsOf(tx: InterviewTx): Promise<Record<string, string> | null> {
  const structure = await fileOf(tx, 'structure.json')
  const flowsFile = await fileOf(tx, 'dataflows.json')
  const itemsFile = await fileOf(tx, 'data-items.json')
  if (structure === undefined || flowsFile === undefined || itemsFile === undefined) return null
  const items = listOf(itemsFile, 'dataItems').flatMap((d) => (isObj(d) && typeof d.id === 'string' && typeof d.name === 'string' ? [{ id: d.id, name: d.name }] : []))
  const keys = modelElementKeys(structure, listOf(flowsFile, 'dataFlows'), items)
  if (!keys) return null
  const out: Record<string, string> = {}
  for (const [key, ids] of keys.idsOf) if (ids.length === 1) out[key] = ids[0]!
  return out
}

/** The element ids in the sidecar's `unpushed` entries (`<kind>:<id>`). */
function unpushedIds(unpushed: unknown): Set<string> {
  const out = new Set<string>()
  for (const e of Array.isArray(unpushed) ? unpushed : []) {
    const key = typeof e === 'string' ? e : isObj(e) && typeof e.element === 'string' ? e.element : null
    const at = key ? key.indexOf(':') : -1
    if (key && at > 0 && at < key.length - 1) out.add(key.slice(at + 1))
  }
  return out
}

/** The interview's own files: written by the server in every transaction, never staged over by the read. */
const SERVER_FILES = new Set([SIDECAR_REL, RECORD_REL])

/**
 * Whether the model files the backup covers still hold what it backed up, or what this read leaves in them (a failed
 * earlier attempt of the same read left the platform's, which the re-export then has no need to stage again): anything
 * else was written since the backup, and is not in it.
 */
async function matchesBackup(tx: InterviewTx, dir: string, index: BackupIndex, rendered: ReadonlyMap<string, string>): Promise<boolean> {
  const backed = new Map(index.files.map((f) => [f.rel, f.sha256]))
  for (const rel of new Set([...(await backedUpFilesNow(dir)), ...backed.keys()])) {
    if (SERVER_FILES.has(rel)) continue
    const bytes = await tx.read(rel, MODEL_FILE_MAX)
    // Gone since the backup: the read would bring it back, unless it leaves it gone too.
    if (bytes === null) {
      if (rendered.has(rel)) return false
      continue
    }
    const sum = sha256Hex(bytes)
    if (backed.get(rel) === sum) continue
    const staged = tx.stagedContent(rel)
    if (typeof staged === 'string' && sha256Hex(staged) === sum) continue
    const left = rendered.get(rel)
    if (left !== undefined && sha256Hex(left) === sum) continue
    return false
  }
  return true
}

/** Run one read. Never throws for a refusal: it returns `{ ok: false }` with a code. */
export async function runRead(input: ReadInput, env: ReadEnv, deps: ReadDeps = {}): Promise<ReadResult> {
  const now = env.now ?? Date.now
  const deadline = now() + READ_DEADLINE_MS
  const budget = deps.exportBudgetMs ?? exportBudgetMs
  try {
    if (input.read_id !== undefined && !ID64.test(input.read_id)) return refuse('input_invalid')
    let dir: string
    try {
      dir = await validatePathConfinement(input.directory_path)
    } catch {
      return refuse('outside_project')
    }
    if (!env.client) return refuse('not_signed_in')
    const exporter = deps.exporter ?? realPlatform(env.client)
    const bound = journalBinding(env.identityToken, env.platformUrl)
    const binding = isBinding(bound) ? bound : null
    const refusalMode = input.after_refused_save === true
    const readId = input.read_id ?? `read-${randomBytes(8).toString('hex')}`

    const real = await fs.realpath(dir).catch(() => dir)
    if (reading.has(real)) return status('edits_not_read_yet')
    reading.add(real)
    try {
      // One read at a time in this process, and a save in progress here waited for. Another process is held off by the
      // lock, each write's expected bytes, and the save's fence checked again under the lock.
      if (await readBusy(dir)) return status('edits_not_read_yet')
      if ((await awaitPushIdle(dir, deadline - SAVE_WAIT_RESERVE_MS, now)) === 'push_running') return status('edits_not_read_yet')
      const token = await beginSave(dir, 'reading')
      try {
        // The save's entry, the refusal on record, the model's id and size, under the lock, writing nothing.
        const peek = await withInterviewLock(dir, binding, async (tx) => {
          const manifest = parseJson(await tx.read('manifest.json', MODEL_FILE_MAX))
          const modelId = isObj(manifest) && isObj(manifest.model) && typeof manifest.model.id === 'string' && manifest.model.id ? manifest.model.id : null
          // The model's size, for the export's time budget: its components, boundaries and flows.
          const keys = modelElementKeys(parseJson(await tx.read('structure.json', MODEL_FILE_MAX)) ?? null, listOf(parseJson(await tx.read('dataflows.json', MODEL_FILE_MAX)), 'dataFlows'))
          return {
            fence: saveFence(dir, tx.push, now()),
            entry: tx.push.status === 'ok' ? readEntry(tx.push.body) : null,
            integrity: tx.integrity,
            refusalRead: tx.record.refusal_read,
            waiting: waitingOutcome(tx),
            gen: tx.record.unpushed_gen ?? 0,
            modelId,
            elements: keys?.keyOf.size ?? 0,
          }
        }, { lockDeadline: deadline - COMMIT_RESERVE_MS })
        if (peek.fence === 'save_unfinished') return unfinished(peek.entry)
        if (peek.fence === 'push_running') return status('edits_not_read_yet')
        const modelId = peek.modelId
        // Never saved, but the last save's outcome (a refusal before its import) may wait: it goes with the status.
        if (!modelId) return withWaiting('not_saved_yet', peek.waiting, sameSaveId(peek.refusalRead, peek.entry?.save_id))

        // What is unsaved, judged now that no save runs and the read holds the folder.
        const sync = await localChangeStatus(dir)
        if (sync.platformModelId !== null && sync.platformModelId !== modelId) return refuse('model_id_mismatch')
        const stored = await readSyncJson(dir).catch(() => null)
        const storedHash = stored ? (sync.baseline === 'push' ? stored.push_content_hash : stored.pull_content_hash) : null
        const nothingUnsaved = sync.localChanges === false && !isStaleContentHashVersion(storedHash)

        let saveId: string | null = null
        let refusal: RefusalField | undefined
        if (refusalMode) {
          const entry: SaveEntry | null = peek.entry
          if (peek.integrity !== 'verified') return refuse('record_unverified')
          const o = entry?.outcome
          // Only a save the platform refused because it changed: a refusal of the save's own (its gate, its folder, its
          // deletions) leaves the platform as the answers knew it, and opens nothing.
          if (!entry || entry.step !== 'done' || o?.status !== 'refused' || o.code !== 'PLATFORM_CHANGED_SINCE_SYNC' || !SAVE_ID.test(entry.save_id)) return refuse('no_refusal_on_record')
          saveId = entry.save_id
          if (o.refusal) refusal = o.refusal
          if (sameSaveId(peek.refusalRead, saveId)) return alreadyRead(dir, binding, saveId, refusal)
        } else if (!nothingUnsaved) {
          return unsavedStatus(peek.waiting, sameSaveId(peek.refusalRead, peek.entry?.save_id))
        }

        const fits = () => deadline - now() - COMMIT_RESERVE_MS - AFTER_RESERVE_MS >= budget(peek.elements)
        if (!fits()) return status('edits_not_read_yet')

        const warnings: string[] = []
        let backup: BackupIndex | null = null
        if (refusalMode) {
          const b = await writeReadBackup(dir, saveId!, binding, { lockDeadline: deadline - COMMIT_RESERVE_MS })
          if (!b.ok) return b.code === 'refusal_already_read' ? alreadyRead(dir, binding, saveId!, refusal) : refuse(b.code)
          backup = b.index
          if (!fits()) return status('edits_not_read_yet')
        }

        const baseline = await loadPlatformBaseline(dir, modelId)
        const got = await fetchModel(exporter, modelId, { deadline: deadline - COMMIT_RESERVE_MS, now })
        // Late: the fetch is dropped, and nothing has been written. Not read: the platform did not answer.
        if (got === 'late' || now() >= deadline - COMMIT_RESERVE_MS) return status('edits_not_read_yet', warnings)
        if (got === 'unread') return refuse('platform_unavailable')
        const fetched: Fetched = got
        // An export that names another model is not this one's.
        if (fetched.split.manifest?.model?.id !== modelId) return refuse('model_id_mismatch')
        const live: PlatformPrints = fetched.prints
        const edits = readEdits(baseline, live)
        const changed = new Set(edits.edits
          .filter((e) => e.change !== 'edited' || (e.fields ?? []).some((f) => f === 'attributes' || f === 'item_attributes'))
          .map((e) => e.id))

        let restaged: Restaged | undefined
        const done = await withInterviewLock(dir, binding, async (tx): Promise<ReadResult> => {
          // Checked again under the lock: a save, a turn or another read may have moved since the peek.
          const fence = saveFence(dir, tx.push, now())
          const entryNow = tx.push.status === 'ok' ? readEntry(tx.push.body) : null
          if (fence === 'save_unfinished') return unfinished(entryNow, warnings)
          if (fence === 'push_running') return status('edits_not_read_yet', warnings)
          const entryThen = peek.entry
          if (entryNow?.save_id !== entryThen?.save_id || entryNow?.step !== entryThen?.step) return status('edits_not_read_yet', warnings)
          if (refusalMode) {
            if (sameSaveId(tx.record.refusal_read, saveId)) return alreadyRead(dir, binding, saveId!, refusal, tx)
            if (tx.integrity !== 'verified') return refuse('record_unverified')
          }
          if (tx.integrity === 'none') warnings.push('record_unverified')
          if (tx.integrity === 'changed') warnings.push('record_changed_outside_server')

          // A waiting save's outcome: its edits join what the platform changed, once per save (the record keeps which),
          // so a value written after the save is never taken for the person's edit.
          const waiting = waitingOutcome(tx)
          let fromSave = 0
          let fromSaveIds: string[] = []
          const editsSaveId = waiting && entryNow && tx.record.save_edits_read !== entryNow.save_id ? entryNow.save_id : null
          if (editsSaveId) {
            const seen = (waiting!.outcome as SaveOutcome).edits_seen
            // Not told what the save took in, or told only part of it: every element may hold the person's edit.
            if (seen === 'unknown' || (seen && seen.count > seen.items.length)) {
              for (const id of Object.keys(live)) changed.add(id)
              warnings.push('save_edits_unknown')
              if (seen !== 'unknown') {
                fromSave = seen.count
                fromSaveIds = seen.items.map((i) => i.id)
              }
            } else if (seen) {
              // As with the platform's own edits: answers changed, or the element gone or made again (no fields).
              for (const item of seen.items) if (item.fields.length === 0 || item.fields.some((f) => f === 'attributes' || f === 'item_attributes')) changed.add(item.id)
              fromSave = seen.count
              fromSaveIds = seen.items.map((i) => i.id)
            }
          }
          // After a refused save, the elements with this machine's unsaved answers: the trusted list, else every one.
          const unsaved = refusalMode ? (tx.serverKeysTrusted ? unpushedIds(tx.sidecar?.unpushed) : new Set(Object.keys(live))) : undefined
          const rec = reconcileRecord(tx.record, { deleted: edits.deleted.map((d) => d.id), changed, platformValues: platformValuesOf(fetched, live), ...(unsaved ? { unsaved } : {}) })
          // The clears the platform did not take that the next save sends again (verified, the server's, not edited):
          // only these keep their null in the files.
          const sent = new Set(pendingClears(tx.record, tx.integrity).map((c) => `${c.elementId}\u0000${c.field}`))
          const notLanded = rec.not_landed.filter((c) => sent.has(`${c.elementId}\u0000${c.field}`))

          // The export replaces the files (the unsaved guard below, or the backup in the refusal mode, holds what they
          // had); a clear not landed keeps its null, so the next save sends it again.
          const r = await stageReexport(tx, dir, fetched, { keepNulls: notLanded })
          if ('refused' in r) return refuse(r.refused)
          restaged = r
          warnings.push(...r.warnings)
          if (backup) {
            // A backed-up read replaces only what the backup holds, or what this read already wrote in an attempt that
            // failed partway: anything written since the backup is not in it, and is never replaced.
            if (!(await matchesBackup(tx, dir, backup, renderModelFiles(r.split)))) return refuse('changed_since_backup', { backup_path: readBackupRel(saveId!) })
          } else if (!refusalMode) {
            // Judged after the re-export read the files: a write before its reads is seen here, one after them refuses
            // the commit.
            const nowStatus = await localChangeStatus(dir)
            if (nowStatus.localChanges !== false || (tx.record.unpushed_gen ?? 0) !== peek.gen) return unsavedStatus(waitingOutcome(tx), sameSaveId(tx.record.refusal_read, entryNow?.save_id), warnings)
          }

          let record: InterviewRecord = rec.record
          const commit: InterviewCommit = {}

          // The shared facts over the platform's model as read: the carried re-check, then the fills, staged over the
          // re-export. Each file a fill changes keeps the platform's content as its clean one, so the baseline is the
          // platform's and the fill stays a local change the next save sends. Not in the refusal mode, whose files are
          // the backup's, nor where the server keys can't be trusted (no `unpushed` could carry the fill).
          const factLines: string[] = []
          let factUnpushed: Array<{ element: string; class: string }> = []
          if ((record.facts?.length || record.placements || record.answers?.length) && !refusalMode && !backup) {
            if (!tx.serverKeysTrusted) warnings.push('facts_not_filled')
            else {
              const classCache = await readClassTemplates(dir).catch(() => undefined)
              const fm = factModel(r.split.structure, r.split.dataFlows, undefined, r.split.dataItems ?? [], classCache?.categories)
              const keys = modelElementKeys(r.split.structure, r.split.dataFlows)
              // Every element's attribute file as the re-export staged it, so a file a fill changes keeps it as clean.
              const rels = [
                ...[...fm.components.keys()].map((id) => attributeRel('component', id)),
                ...[...fm.flows.keys()].map((id) => attributeRel('flow', id)),
                ...[...fm.dataItems.keys()].map((id) => attributeRel('data_item', id)),
              ]
              const before = new Map<string, string | null | undefined>(rels.map((rel) => [rel, tx.stagedContent(rel)]))
              const rc = await reconcileFacts(tx, record, fm, keys ? blockedFields(tx.sidecar, keys.idsOf) : () => false, classCache)
              record = rc.record
              const { fills: fo, weakest: wo } = rc
              factLines.push(...rc.sayBack)
              if (rc.reset.length) factLines.push(`placements no longer complete: ${rc.reset.length} (their places changed)`)
              for (const [rel, content] of before) {
                if (r.cleanOverrides.has(rel) || tx.stagedContent(rel) === content) continue
                // A file the re-export left as it was is the platform's on disk.
                r.cleanOverrides.set(rel, content !== undefined ? content : ((await tx.read(rel, MODEL_FILE_MAX))?.toString('utf8') ?? null))
              }
              factUnpushed = [...fo.unpushed, ...wo.unpushed, ...rc.voided.map((v) => ({ element: `${v.kind}:${v.elementId}`, class: 'attributes' }))]
              if (rc.voided.length) factLines.push(`class changed: ${rc.voided.length} element${rc.voided.length === 1 ? '' : 's'} with answered values cleared, asked again`)
              if (wo.written.length) factLines.push(`from every place it is kept: ${wo.written.length} data item value${wo.written.length === 1 ? '' : 's'}`)
              if (wo.cleared.length) factLines.push(`cleared: ${wo.cleared.length} data item value${wo.cleared.length === 1 ? '' : 's'} no longer true of every place`)
              if (fo.written.length) factLines.push(`filled: ${fo.written.length} value${fo.written.length === 1 ? '' : 's'} a shared fact gives`)
              if (fo.cleared.length) factLines.push(`cleared: ${fo.cleared.length} value${fo.cleared.length === 1 ? '' : 's'} no shared fact gives any more`)
              if (fo.more) factLines.push(`${fo.more} more to fill at the next turn`)
              const unreadable = fo.unreadable.length + wo.unreadable.length
              if (unreadable) factLines.push(`not filled: ${unreadable} value${unreadable === 1 ? '' : 's'} (an attribute file can't be read: never written over)`)
            }
          }

          // A clear the platform did not take keeps its null in the files (keepNulls above); its element goes back into
          // `unpushed`, so the next save sends the explicit null again.
          if (refusalMode || notLanded.length) record = { ...bumpGen(record), ...(refusalMode ? { refusal_read: saveId! } : {}) }
          if (editsSaveId) record = { ...record, save_edits_read: editsSaveId }
          commit.record = record
          if (tx.serverKeysTrusted) {
            const ids = await platformIdsOf(tx)
            const server: NonNullable<InterviewCommit['server']> = {}
            if (ids) server.platform_ids = ids
            else warnings.push('platform_ids_kept')
            if (notLanded.length || factUnpushed.length) {
              const current = Array.isArray(tx.sidecar?.unpushed) ? (tx.sidecar!.unpushed as unknown[]) : []
              const added = notLanded.flatMap((c) => (live[c.elementId] ? [{ element: `${live[c.elementId]!.k}:${c.elementId}`, class: 'attributes' }] : []))
              server.unpushed = withEntries(current, [...added, ...factUnpushed])
            }
            if (Object.keys(server).length) commit.server = server
          } else warnings.push('server_keys_untrusted')
          if (notLanded.length) warnings.push(`clears_not_landed:${notLanded.length}`)

          // Last, over everything staged: the tree's hash and the new baseline, the platform taken in whole, written
          // after the record.
          const hash = await finalHash(tx, r)
          await stageBaseline(tx, dir, modelId, r, baselinePrints(fetched.prints, r.baselineBefore, new Set()), hash, { pushed: false, now })

          let pushOutcome: ShownOutcome | undefined
          if (waiting && (waiting.acknowledgedBy === undefined || waiting.acknowledgedBy === readId)) {
            pushOutcome = shownOutcome(waiting.outcome, waiting.names)
            if (waiting.acknowledgedBy === undefined) commit.acknowledge = readId
          }
          await tx.commit(commit)

          const named = (ids: Array<{ elementId: string }>): Named => {
            const names = [...new Set(ids.map((c) => shownName(live[c.elementId]?.n ?? c.elementId)))]
            return { items: names.slice(0, MAX_LISTED_EDITS), total: names.length }
          }
          const listed = edits.edits.slice(0, MAX_LISTED_EDITS).map((e) => ({ name: shownName(e.name), ...(e.was !== undefined ? { was: shownName(e.was) } : {}), kind: e.kind, change: e.change, ...(e.fields ? { fields: e.fields } : {}) }))
          // The save's own edits by their names now, so the agent can tell which of its elements they were.
          const savedNames = [...new Set(fromSaveIds.map((id) => shownName(live[id]?.n ?? id)))].slice(0, MAX_LISTED_EDITS)
          return {
            ok: true,
            data: {
              status: 'read',
              ...(edits.deleted.length ? { deleted: { items: edits.deleted.slice(0, MAX_LISTED_EDITS).map((d) => shownName(d.name)), total: edits.deleted.length } } : {}),
              ...(edits.edits.length || fromSave ? { edits_seen: { items: listed, total: edits.edits.length, ...(fromSave ? { from_save: { items: savedNames, total: fromSave } } : {}) } } : {}),
              ...(edits.baseline_unavailable ? { baseline_unavailable: true as const } : {}),
              ...(refusal ? { refusal } : {}),
              ...(refusalMode ? { backup_path: readBackupRel(saveId!) } : {}),
              ...(rec.conflicts.length ? { conflicts: named(rec.conflicts) } : {}),
              ...(factLines.length ? { facts_changed: factLines } : {}),
              ...(record.facts?.some((f) => f.state !== 'retracted') ? { facts: listFacts(record, (id) => live[id]?.n ?? id) } : {}),
              ...(pushOutcome ? { push_outcome: pushOutcome } : {}),
              warnings,
            },
          }
        }, { lockDeadline: deadline - LOCK_RESERVE_MS, ...(deps.lockOptions ?? {}) })
        if (!done.ok || done.data.status !== 'read') return done
        // What the commit can't hold (state.json's ids, the class cache), after it, outside the lock.
        if (restaged) done.data.warnings.push(...(await runAfterSteps(dir, restaged)))

        // After the commit, outside the lock: the workflow state merges the pulled content, then the checks.
        const mode: SettlementMode = settlementOn(env.settlement) ? 'on' : 'off'
        if (deadline - now() >= AFTER_RESERVE_MS) {
          try {
            done.data.state = await mergePulledState(dir, mode)
          } catch {
            done.data.state = { refusal: 'merge_failed' }
            done.data.warnings.push('merge_owed')
          }
        } else {
          done.data.state = 'not_run'
          done.data.warnings.push('merge_owed')
        }
        if (deadline - now() >= AFTER_RESERVE_MS) {
          try {
            done.data.checks = await checksOf(dir, await guardedGatesWithInput(dir, env.settlement))
          } catch {
            done.data.checks = 'not_run'
          }
        } else done.data.checks = 'not_run'
        return done
      } finally {
        await endSave(dir, token)
      }
    } finally {
      reading.delete(real)
    }
  } catch (err) {
    const code = refusalCodeOf(err)
    if (code) return refuse(code)
    if (env.debug) process.stderr.write(`[dethereal] interview_read internal error: ${err instanceof Error ? err.name : typeof err}\n`)
    return refuse('internal')
  }
}

/**
 * The refusal mode a second time for one save: refused, with what the first read returned and still holds (the
 * refusal, and the backup while it is there), so a lost reply loses nothing.
 */
async function alreadyRead(dir: string, binding: InterviewBinding | null, saveId: string, refusal: RefusalField | undefined, tx?: InterviewTx): Promise<ReadResult> {
  const index = tx ? await readBackupIndex(tx, saveId) : await withInterviewLock(dir, binding, (t) => readBackupIndex(t, saveId)).catch(() => null)
  return refuse('refusal_already_read', { ...(refusal ? { refusal } : {}), ...(index ? { backup_path: readBackupRel(saveId) } : {}) })
}
