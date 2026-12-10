/**
 * The change set's second step, inside the turn's own transaction: the files read again under the lock, the set
 * applied again to those bytes, and every changed file staged in the safe order, each against the bytes it was read
 * as. The turn commits once, with the `unpushed` and the record updates returned here merged into its own.
 */
import type { InterviewRecord } from '../record/schema.js'
import {
  applyChanges,
  attributeRel,
  CORE_RELS,
  DATAFLOWS_REL,
  MODEL_FILE_MAX,
  SCOPE_REL,
  SMALL_FILE_MAX,
  templateFieldsRel,
  type RecordUpdate,
  type StubFilesFn,
} from './apply.js'
import { stubFiles as cStubFiles, stubListBytes } from '../../tools/generate-attribute-stubs.tool.js'
import { StateFileError } from '../../utils/state-store.js'
import { ChangeRefused, ELEMENT_ID, type ChangeSetRefusal, type OpError } from './ops.js'
import type { ChangeOutcome, Prepared } from './prepare.js'
import type { PushView } from '../record/transaction.js'
import { saveFence } from '../save/steps.js'
import { saveBusy } from './push-state.js'
import { baseUnpushed, fitUnpushed, normaliseUnpushed, removedIds, type UnpushedEntry } from './unpushed.js'

/** What the stage needs of the turn's transaction (C's `InterviewTx`, with its staged removal). */
export interface ChangeTx {
  readonly record: InterviewRecord
  readonly sidecar: Record<string, unknown> | null
  readonly serverKeysTrusted: boolean
  /** The journal's save entry: a save in progress fences the set out. */
  readonly push?: PushView
  read(rel: string, maxBytes?: number): Promise<Buffer | null>
  stage(rel: string, content: string, expected: Buffer | null): void
  stageRemove(rel: string, expected: Buffer): void
}

export interface Staged {
  /** The sidecar's `unpushed` after this set; undefined when the set changed nothing. */
  unpushed?: UnpushedEntry[]
  record: RecordUpdate
  summary: { ops: Record<string, number>; removed: string[]; updated: Array<{ id: string; fields: string[] }>; stubs: number; files: number; warnings: string[] }
}

/** What the stage needs besides the transaction; C's stubs and the clock by default. */
export interface StageDeps {
  stubFiles?: StubFilesFn
  /** Whether a stated fact excepts an element's key: passed to the apply, which refuses such a write. */
  exceptedByFact?: (elementId: string, key: string) => boolean
  /** The time the stubs record, as an ISO string. */
  now?: () => string
}

const fail = (code: ChangeSetRefusal, errors: OpError[]): { ok: false; code: string; errors: OpError[] } => ({ ok: false, code, errors })

export async function stageChanges(
  tx: ChangeTx,
  prepared: Prepared,
  deps: StageDeps = {},
): Promise<ChangeOutcome<Staged>> {
  try {
    return await stage(tx, prepared, deps)
  } catch (err) {
    // A file the store refuses (a link, too large, changed while read): a refusal with its code, never a throw.
    if (err instanceof StateFileError) return fail('file_unreadable', [{ index: null, code: 'file_unreadable', message: `${err.file} can't be read (${err.code})` }])
    throw err
  }
}

async function stage(tx: ChangeTx, prepared: Prepared, deps: StageDeps): Promise<ChangeOutcome<Staged>> {
  // A save may have started between the wait and the lock.
  if (await saveBusy(prepared.dir)) return fail('push_running', [{ index: null, code: 'push_running', message: 'a save is running; send the same turn again' }])
  // A save another process runs, or one left unfinished: its entry in the journal says so.
  const fence = tx.push ? saveFence(prepared.dir, tx.push) : null
  if (fence === 'push_running') return fail('push_running', [{ index: null, code: 'push_running', message: 'a save is running; send the same turn again' }])
  if (fence) return fail(fence, [{ index: null, code: fence, message: 'a save was left unfinished; retry that save first' }])

  const files = new Map<string, Buffer | null>()
  const read = async (rel: string, max: number) => {
    if (!files.has(rel)) files.set(rel, await tx.read(rel, max))
  }
  for (const rel of CORE_RELS) await read(rel, rel === SCOPE_REL ? SMALL_FILE_MAX : MODEL_FILE_MAX)

  // The attribute and template-fields files the set may touch: its ids', and the flows a removed part takes with it.
  const ids = new Set<string>()
  const removedParts = new Set<string>()
  for (const op of prepared.ops) {
    if (op.op === 'element.remove' || op.op === 'flow.remove' || op.op === 'data_item.remove') ids.add(op.id)
    if (op.op === 'element.remove') removedParts.add(op.id)
    if (op.op === 'class.set' || op.op === 'attributes.set') ids.add(op.element_id)
  }
  if (removedParts.size > 0) {
    const flows = files.get(DATAFLOWS_REL)
    try {
      const parsed = flows ? (JSON.parse(flows.toString('utf8')) as unknown) : null
      const list = Array.isArray(parsed) ? parsed : ((parsed as { dataFlows?: unknown[] } | null)?.dataFlows ?? [])
      for (const f of list as Array<{ id?: unknown; source?: { id?: unknown }; target?: { id?: unknown } }>) {
        const attached = removedParts.has(String(f?.source?.id)) || removedParts.has(String(f?.target?.id))
        if (typeof f?.id === 'string' && ELEMENT_ID.test(f.id) && attached) ids.add(f.id)
      }
    } catch {
      // An unreadable dataflows.json is refused by the apply itself.
    }
  }
  // What an earlier, broken commit removed but whose files may still be there: the sidecar names its removals first.
  // Only a sidecar the server vouches for: an edited one could name any id.
  const leftovers = removedIds(tx.serverKeysTrusted ? tx.sidecar?.unpushed : undefined).slice(0, 500)
  // Each id's attribute files, and its template-field list as C reads it: one the store refuses (a link, a hard link)
  // refuses the set, so it is never trusted or replaced.
  for (const id of [...ids, ...leftovers]) {
    if (!ELEMENT_ID.test(id)) continue
    for (const kind of ['component', 'boundary', 'flow', 'data_item'] as const) await read(attributeRel(kind, id), SMALL_FILE_MAX)
    const rel = templateFieldsRel(id)
    if (files.has(rel)) continue
    const list = await stubListBytes((r, max) => tx.read(r, max), id)
    if (list !== null && !Buffer.isBuffer(list)) return fail('file_unreadable', [{ index: null, code: 'file_unreadable', message: `${rel} can't be read (${list.refused})` }])
    files.set(rel, list)
  }

  let result
  try {
    result = applyChanges({
      ops: prepared.ops,
      files,
      record: tx.record,
      templates: prepared.templates,
      stubFiles: deps.stubFiles ?? cStubFiles,
      now: (deps.now ?? (() => new Date().toISOString()))(),
      leftovers,
      ...(deps.exceptedByFact ? { exceptedByFact: deps.exceptedByFact } : {}),
    })
  } catch (err) {
    if (err instanceof ChangeRefused) return fail(err.errors[0]?.code ?? 'op_invalid', err.errors)
    throw err
  }

  for (const w of result.writes) tx.stage(w.rel, w.content, files.get(w.rel) ?? null)
  for (const rel of result.removes) tx.stageRemove(rel, files.get(rel)!)

  const changed = result.writes.length > 0 || result.removes.length > 0
  let unpushed: UnpushedEntry[] | undefined
  if (changed || result.unpushed.length > 0) {
    const base = baseUnpushed(tx.serverKeysTrusted, tx.sidecar?.unpushed, result.elements)
    // Fitted: the turn writes this list as it is, and the sidecar holding it has a size cap.
    unpushed = fitUnpushed(normaliseUnpushed([...base, ...result.unpushed]))
  }
  const summary = { ...result.summary, warnings: [...prepared.warnings, ...result.summary.warnings] }
  return { ok: true, value: { ...(unpushed ? { unpushed } : {}), record: result.record, summary } }
}
