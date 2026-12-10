/**
 * One interview answer turn, in one Dethereal call: the sidecar's patches, `pending`, the floor fields asked, the
 * part's model-file changes and the turn id, all written in one transaction; then the one check of the model (the
 * lints and Gate 2), and a short say-back.
 *
 * Every synchronous step shares one deadline (45 s), each with its own share of it, and a step that runs out refuses
 * with a code the agent retries with the same turn id. A turn id already applied writes nothing again.
 */
import type { ApolloClient } from '@apollo/client'
import { flattenStructure } from '@dethernety/dt-core'
import { FLOOR_KEYS, readClassTemplates, type GateInput } from '../../utils/gates.js'
import { interviewCounts } from '../../utils/interview-counts.js'
import { readRepoBytes, readState, StateFileError } from '../../utils/state-store.js'
import type { SettlementMode } from '../../utils/settlement-switch.js'
import { guardedGatesWithInput } from '../../tools/validate-model.tool.js'
import { MODEL_STATES, transitionForward, type ModelStateName } from '../../tools/model-state.tool.js'
import { applyClears, clearTriggers, dataItemsOf, modelElementKeys, type ModelElement } from './clears.js'
import { FORWARD_STEPS, PART_END_STATE, signOffState } from './part-states.js'
import { validatePathConfinement } from '../../utils/directory-utils.js'
import { TURN_ID } from '../record/journal.js'
import { translateId } from '../record/remap.js'
import { emptyRecord, type InterviewRecord } from '../record/schema.js'
import { normaliseAsked } from '../record/sidecar.js'
import { journalBinding, isBinding, readRecordFile, withInterviewLock, type InterviewTx } from '../record/transaction.js'
import { applyRecordUpdate, awaitPushIdle, baseUnpushed, mapOpIds, MODEL_FILE_MAX, prepareChanges, stageChanges, type Prepared, type Staged } from '../changes/index.js'
import { applyPatches, checkPatches, sidecarSaid, type PatchError, type SidecarPatch } from './sidecar-ops.js'
import { DIGEST16, readOutcome } from '../save/entry.js'
import { ELEMENT_ID, PROVIDER } from '../changes/ops.js'
import { pendingDeletions } from '../save/update.js'
import { BAD_CHAR, ELEMENT_KEY_MAX, isObj, shownName, tooDeep, withEntries, type Obj } from '../util.js'
import { refusalCodeOf } from '../errors.js'
import { factsStep, stagedFactModel } from './facts-step.js'
import { stagedSeeds } from './clears.js'
import { answersStep, type AnswerInput } from './answers-step.js'
import { NO_FLOW_MAX, savedNamesFor, VERDICT_PREFIXES, VERDICTS } from '../record/schema.js'
import type { FactModel } from '../facts/model-view.js'
import { stubTemplates } from '../../tools/generate-attribute-stubs.tool.js'
import type { Class } from '@dethernety/dt-core'
import { createdBy, listFacts, type ListedFact } from '../facts/ops.js'
import { exceptedByFact } from '../facts/fill.js'
import { formOf } from './form.js'

/** The deadline every synchronous step of a turn shares, and the shares the steps keep for what follows them. */
export const TURN_DEADLINE_MS = 45_000
const PUSH_IDLE_RESERVE_MS = 30_000
const LOCK_FLOOR_MS = 8_000
const CHECKS_FLOOR_MS = 3_000
/** The least time left for one more state step, and what each step keeps after its lock wait. */
const STEP_FLOOR_MS = 2_000
/** A state step's lock wait leaves the checks their floor. */
const STEP_RESERVE_MS = 3_000
const SAY_BACK_MAX = 4_000
const PENDING_TEXT_MAX = 4_000
/** Codes a turn may be retried after with the same turn id; these retries are recovery calls, outside the call count. */
export const RETRYABLE = new Set(['busy', 'push_running', 'deadline', 'ids_changed', 'files_changed', 'changed'])

export interface TurnInput {
  directory_path: string
  turn_id: string
  sidecar?: SidecarPatch[]
  changes?: unknown[]
  part?: number
  parts?: number
  pending_id?: string
  pending_text?: string
  pending_fields?: Array<{ element: string; field: string }>
  /** The interview part (1–5) this turn ends: its state move, and the checks. Not the change set's chunk index `part`. */
  ends_part?: number
  /** The sign-off: the state moves as far as the parts reached allow. Refused `push_running` while a save runs. */
  signs_off?: boolean
  /** The turn that shows a part's read-back: it asks for the checks. */
  read_back?: boolean
  facts?: unknown
  groups?: unknown
  /** Data items whose placement the person confirmed complete, each with the places they were shown */
  placements?: unknown
  /** Class-check lines: a line handed out (`open`), or the person's verdict on it */
  answers?: AnswerInput[]
}

export { shownName }
/** What the next save would delete, by the save's own rule: the baseline against the files. */
export interface PendingDeletions {
  count: number
  items: Array<{ id: string; kind: string; name: string }>
  /** With a count: the deleted ids' digest, which the save checks against the set it deletes. */
  digest?: string
}

const MAX_LISTED_DELETIONS = 100
const DELETION_KINDS = new Set(['component', 'boundary', 'flow', 'data_item'])

/** The deletions as the result shows them: counted by the save's rule, listed up to 100, names plain and bounded. */
function deletionsShown(d: PendingDeletions | null): PendingDeletions | null {
  if (!d || !Number.isSafeInteger(d.count) || d.count < 0 || !Array.isArray(d.items)) return null
  if (d.digest !== undefined && (typeof d.digest !== 'string' || !DIGEST16.test(d.digest))) return null
  const items: PendingDeletions['items'] = []
  for (const it of d.items.slice(0, MAX_LISTED_DELETIONS)) {
    if (typeof it?.id !== 'string' || !ELEMENT_ID.test(it.id) || !DELETION_KINDS.has(it.kind) || typeof it.name !== 'string') return null
    items.push({ id: it.id, kind: it.kind, name: shownName(it.name) })
  }
  return { count: Math.max(d.count, items.length), items, ...(d.digest !== undefined ? { digest: d.digest } : {}) }
}

export interface TurnEnv {
  client: ApolloClient | null
  identityToken?: string
  platformUrl: string
  now?: () => number
  debug?: boolean
  /** The settlement mode the model is read in, as `validate` reads it. */
  settlement?: SettlementMode
  /** What the next save would delete; the save's own count when not given. */
  pendingDeletions?: (dir: string) => Promise<PendingDeletions | null>
  /** Tests only: the transaction fails after this many file writes, to prove a retry converges. */
  failAfterReplaces?: number
  /** Tests only: the control classes' lookup, in place of the platform's */
  stubTemplates?: typeof stubTemplates
  /** Tests only: these staged files' renames are lost, and the commit stops after the staged files, as in a crash. */
  testLoseReplaces?: ReadonlySet<string>
}

export interface TurnData {
  turn_id: string
  status: 'applied' | 'already_applied'
  written: number
  removed: number
  changes?: { ops: Record<string, number>; added: string[]; removed: string[]; stubs: number }
  pending: { id: string; text: string } | null
  say_back: string
  /** The form of the message this result is for, one fixed line (form.ts): an answer's say-back, or a part's read-back. */
  form: string
  checks: TurnChecks | 'not_run' | 'not_requested'
  /** The state move of a part's end or a sign-off. */
  state?: { from: string | null; to: string | null; reached: boolean; refusal?: string } | 'not_run'
  push_outcome?: ShownOutcome
  /**
   * On a part's end or a sign-off, the turns before a save: what that save would delete, so it is never counted by
   * hand. `unknown`: it can't be told (no baseline this machine can vouch for, the files unreadable, or out of time),
   * never 0.
   */
  deletions_pending?: PendingDeletions | 'unknown'
  /**
   * On a read-back: the parts with no flow that no read-back has listed yet, by name (the first `NO_FLOW_MAX`, in the
   * model's order; the rest wait for the next read-back), with how many there are. `unavailable`: the model could not
   * be read exactly.
   */
  no_flow?: { names: string[]; total: number } | 'unavailable'
  /** The facts this turn made, by the index of the `create` or `correct` op */
  facts_created?: Array<{ index: number; id: string }>
  /** Class-check lines refused, by index: the others applied */
  answers_refused?: Array<{ index: number; code: string; detail?: string }>
  /** On a turn that changed facts or groups: every fact not retracted, by id */
  facts?: ListedFact[]
  warnings: string[]
}

export interface TurnChecks {
  lints: { total: number; errors: number; items: Array<{ rule: string; severity: string; element?: string }> }
  gate2: { verdict: string; failing_total: number }
  /** Gate 3's C8 (names only); `not_computed` while Gate 3 is held back. */
  c8: { verdict: string; failing_total: number; failing: Array<{ element: string; fields: string[] }> } | 'not_computed'
  /** The interview's counts, or why they are not available; the fields not reached, by element (the first 20). */
  counts: { population: unknown; counts: unknown; not_reached_total: number; not_reached: Array<{ element: string; fields: string[] }> } | { unavailable: string }
}

export type TurnResult = { ok: true; data: TurnData } | { ok: false; code: string; retryable: boolean; errors?: Array<{ index?: number; code: string; detail?: string; elements?: string[] }> }

/** A code as it may be returned: lower-case words, or the store's and the record's upper-case codes. */
const CODE = /^[A-Za-z][A-Za-z0-9_:]{0,63}$/

/** An error's detail as it may be returned: key names and the words around them, never a value (`opKeyDetail`). */
const DETAIL = /^[A-Za-z0-9_ ,;:'().]{1,600}$/

/**
 * A refusal: a code, and each error as an index, a code, a key-name detail and the element ids it is about only, never
 * a message or any other value from the input.
 */
const refuse = (code: string, errors?: Array<{ index?: number | null; code: string; detail?: string; elements?: string[] }>): TurnResult => {
  const clean = (errors ?? []).slice(0, 20).map((e) => ({
    ...(typeof e.index === 'number' ? { index: e.index } : {}),
    code: CODE.test(e.code) ? e.code : 'invalid',
    ...(typeof e.detail === 'string' && DETAIL.test(e.detail) ? { detail: e.detail } : {}),
    ...(Array.isArray(e.elements) && e.elements.length && e.elements.length <= 50 && e.elements.every((x) => typeof x === 'string' && ELEMENT_ID.test(x)) ? { elements: e.elements } : {}),
  }))
  return { ok: false, code: CODE.test(code) ? code : 'invalid', retryable: RETRYABLE.has(code), ...(clean.length ? { errors: clean } : {}) }
}

/** A bad character in the text (`\n` where allowed). */
const badText = (s: string, newlines: boolean) => BAD_CHAR.test(newlines ? s.replace(/\n/g, '') : s)

/** A class-check line as the record can hold it: a question id, its elements, and a verdict with any words in bounds. */
const QID = /^q_[a-z2-7]{16}$/
function answerShaped(a: unknown): boolean {
  if (!isObj(a) || typeof a.qid !== 'string' || !QID.test(a.qid) || typeof a.verdict !== 'string') return false
  if (!Array.isArray(a.elementIds) || !a.elementIds.length || a.elementIds.some((e) => typeof e !== 'string' || !ELEMENT_ID.test(e))) return false
  if (a.provider !== undefined && (typeof a.provider !== 'string' || !PROVIDER.test(a.provider))) return false
  const v = a.verdict
  if ((VERDICTS as readonly string[]).includes(v)) return true
  const prefix = VERDICT_PREFIXES.find((p) => v.startsWith(p))
  const words = prefix ? v.slice(prefix.length) : ''
  return !!prefix && words.trim().length > 0 && v.length <= 256 && !badText(words, false)
}
/** The deepest the whole input may nest, and its largest serialised size. */
const INPUT_MAX_DEPTH = 24
const INPUT_MAX_BYTES = 2 * 1024 * 1024

/**
 * The turn's inputs, checked on their own beyond the tool's schema (which holds the id's pattern, the integers and the
 * lengths). Returns every error, up to 20: each an input's index and a code.
 */
export function checkTurnInput(input: TurnInput): Array<{ index?: number; code: string }> {
  const errors: Array<{ index?: number; code: string }> = []
  const err = (code: string, index?: number) => {
    if (errors.length < 20) errors.push(index === undefined ? { code } : { index, code })
  }
  for (const list of ['facts', 'groups', 'placements', 'answers'] as const) if (input[list] !== undefined && !Array.isArray(input[list])) err(`${list}_invalid`)
  const hasPending = input.pending_id !== undefined || input.pending_text !== undefined || input.pending_fields !== undefined
  const hasFacts = (['facts', 'groups', 'placements', 'answers'] as const).some((k) => Array.isArray(input[k]) && (input[k] as unknown[]).length > 0)
  if (Array.isArray(input.answers)) input.answers.forEach((a, i) => { if (!answerShaped(a)) err('answer_invalid', i) })
  if (!input.sidecar?.length && !input.changes?.length && !hasFacts && !hasPending && input.ends_part === undefined && !input.signs_off && !input.read_back) err('empty_turn')
  if (input.ends_part !== undefined && (input.ends_part < 1 || input.ends_part > 5)) err('ends_part_invalid')
  // A part ends only with the set's last chunk: the part's files must all have landed.
  if (input.ends_part !== undefined && input.part !== undefined && input.part < (input.parts ?? 1)) err('ends_part_on_chunk')
  if ((input.part !== undefined || input.parts !== undefined) && !input.changes?.length) err('part_without_changes')
  if (input.part !== undefined || input.parts !== undefined) {
    const part = input.part ?? 1
    const parts = input.parts ?? 1
    if (part < 1 || part > parts || parts > 20) err('part_invalid')
  }
  if (input.pending_id !== undefined && input.pending_id !== '' && !TURN_ID.test(input.pending_id)) err('pending_id_invalid')
  if (input.pending_id && input.pending_text === undefined) err('pending_text_required')
  if (input.pending_text !== undefined && (input.pending_id === undefined || input.pending_id === '')) err('pending_id_required')
  if (input.pending_text !== undefined && (input.pending_text.length === 0 || badText(input.pending_text, true))) err('pending_text_invalid')
  input.pending_fields?.forEach((f, i) => {
    if (typeof f?.element !== 'string' || !f.element || f.element.length > ELEMENT_KEY_MAX || badText(f.element, false)) err('element_invalid', i)
    else if (typeof f.field !== 'string' || !Object.hasOwn(FLOOR_KEYS, f.field)) err('not_a_floor_field', i)
  })
  for (const e of checkPatches(input.sidecar ?? [])) err(e.code, e.index)
  return errors
}

/** The model as the turn reads it: element and flow ids, names, and kinds. */
interface ModelView {
  ids: Set<string>
  names: Map<string, string>
  elements: ModelElement[]
  structure: unknown
  dataFlows: Array<{ id: string; name: string; source?: { id: string }; target?: { id: string } }>
  /** A model file that is there but can't be read as one: the turn refuses rather than read the model as empty. */
  refusal?: 'file_unreadable' | 'file_too_large' | 'files_changed'
}

/** A model file as read: its parsed JSON (null when absent), or why it can't be read. */
type ModelFile = { value: unknown } | { refusal: NonNullable<ModelView['refusal']> }

/** A read error as the turn refuses it, the way the change set maps the store's errors. */
function readRefusal(err: unknown): NonNullable<ModelView['refusal']> {
  if (err instanceof StateFileError && err.code === 'too_large') return 'file_too_large'
  // A file that kept changing through the store's own retries: the turn is sent again. A hard link stays.
  if (err instanceof StateFileError && err.code === 'changed') return 'files_changed'
  return 'file_unreadable'
}

function parsed(bytes: Buffer | null): ModelFile {
  if (!bytes) return { value: null }
  try {
    return { value: JSON.parse(bytes.toString('utf8')) }
  } catch {
    return { refusal: 'file_unreadable' }
  }
}

/** A structure in the model file format: a root boundary with a string id, every nested list an array of objects. */
function structureShaped(v: unknown): boolean {
  if (!isObj(v) || !isObj(v.defaultBoundary) || typeof v.defaultBoundary.id !== 'string') return false
  const stack: unknown[] = [v.defaultBoundary]
  while (stack.length) {
    const b = stack.pop()
    if (!isObj(b)) return false
    for (const key of ['components', 'boundaries'] as const) {
      const list = b[key]
      if (list === undefined || list === null) continue
      if (!Array.isArray(list) || !list.every(isObj)) return false
      if (key === 'boundaries') for (const child of list) stack.push(child)
    }
  }
  return true
}

/** A flow or data-item file's list, as the change set reads it: the file itself as an array, or its key; none when absent. */
function listOf(file: unknown, key: 'dataFlows' | 'dataItems'): Obj[] | null {
  const list = file === null ? [] : Array.isArray(file) ? file : isObj(file) ? (file[key] ?? []) : null
  return Array.isArray(list) && list.every(isObj) ? list : null
}

function modelView(structureFile: ModelFile, flowsFile: ModelFile, itemsFile: ModelFile): ModelView {
  const none = (refusal: NonNullable<ModelView['refusal']>): ModelView => ({ ids: new Set(), names: new Map(), elements: [], structure: null, dataFlows: [], refusal })
  for (const f of [structureFile, flowsFile, itemsFile]) if ('refusal' in f) return none(f.refusal)
  const structure = (structureFile as { value: unknown }).value
  const flowList = listOf((flowsFile as { value: unknown }).value, 'dataFlows')
  const itemList = listOf((itemsFile as { value: unknown }).value, 'dataItems')
  if ((structure !== null && !structureShaped(structure)) || !flowList || !itemList) return none('file_unreadable')
  const dataFlows = flowList as ModelView['dataFlows']
  let flat: { boundaries: Array<{ id?: unknown; name?: unknown }>; components: Array<{ id?: unknown; name?: unknown }> }
  try {
    flat = structure === null ? { boundaries: [], components: [] } : flattenStructure(structure as never)
  } catch {
    return none('file_unreadable')
  }
  // The counts' element keys must come out of the structure too, or its keys would read as no elements.
  if (structure !== null && modelElementKeys(structure, dataFlows) === null) return none('file_unreadable')
  const ids = new Set<string>()
  const names = new Map<string, string>()
  const elements: ModelElement[] = []
  const add = (kind: ModelElement['kind'], e: { id?: unknown; name?: unknown }) => {
    if (typeof e?.id !== 'string') return
    ids.add(e.id)
    if (typeof e.name === 'string') names.set(e.id, e.name)
    elements.push({ kind, id: e.id })
  }
  for (const b of flat.boundaries) add('boundary', b)
  for (const c of flat.components) add('component', c)
  for (const f of dataFlows) add('flow', f)
  for (const d of itemList) add('data_item', d)
  // No structure yet is kept as none, never as an empty object that only looks like one.
  return { ids, names, elements, structure, dataFlows }
}

const MODEL_FILES = ['structure.json', 'dataflows.json', 'data-items.json'] as const

/** The model files through `readBytes` (the store's read before the lock, the transaction's inside it), as a view. */
async function readModel(readBytes: (rel: string) => Promise<Buffer | null>): Promise<ModelView> {
  const read = (rel: string): Promise<ModelFile> => readBytes(rel).then(parsed, (err): ModelFile => ({ refusal: readRefusal(err) }))
  const [structure, flows, items] = await Promise.all(MODEL_FILES.map(read))
  return modelView(structure!, flows!, items!)
}

export type ShownOutcome = Record<string, string | number | string[]>

/**
 * A save outcome as it may be shown: read as the save's own entry reads one (its keys, codes and shapes; anything else
 * shows nothing), then flat: its codes, counts, model ids and lists of failed checks. The refusal's, the clears' and
 * the edits' details stay in the entry. `names`: what the save added and removed, by name, from the record.
 */
export function shownOutcome(v: unknown, names: ShownOutcome = {}): ShownOutcome | undefined {
  const o = readOutcome(v)
  if (!o) return undefined
  const out: ShownOutcome = {}
  for (const [k, x] of Object.entries(o)) {
    if (typeof x === 'string' || typeof x === 'number') out[k] = x
    else if (Array.isArray(x) && x.every((c) => typeof c === 'string')) out[k] = [...x]
  }
  return { ...out, ...names }
}

/**
 * The waiting outcome in this sign-in's save entry, as the turn may show and acknowledge it, with what that save added
 * and removed by name when the record (vouched for) keeps them for it.
 */
export function waitingOutcome(tx: InterviewTx): { outcome: unknown; acknowledgedBy: unknown; names: ShownOutcome } | null {
  const p = tx.push
  if (p.status !== 'ok' || p.body.outcome === undefined) return null
  const names = tx.integrity === 'verified' ? savedNamesFor(tx.record, p.body.save_id) : {}
  return { outcome: p.body.outcome, acknowledgedBy: p.body.acknowledged_by, names }
}

/** `pending` as the sidecar holds it, when it is in its phase-1 shape; anything else is not returned. */
function pendingOf(v: unknown): { id: string; text: string } | null {
  if (!isObj(v) || typeof v.id !== 'string' || !TURN_ID.test(v.id) || typeof v.text !== 'string') return null
  if (v.text.length > PENDING_TEXT_MAX || badText(v.text, true)) return null
  return { id: v.id, text: v.text }
}

/**
 * `platform_ids` rebuilt from the model: an entry stays only when its key names exactly the current element it maps
 * to (through the counts' own keys; a data item as `data_item:<name>`), and the turn's own set did not remove it.
 */
function trustedPlatformIds(current: unknown, model: ModelView, removed: ReadonlySet<string>): { ids: Obj; dropped: number } {
  const idsOf = modelElementKeys(model.structure, model.dataFlows, dataItemsOf(model))?.idsOf ?? new Map<string, string[]>()
  const out: Obj = {}
  let dropped = 0
  if (!isObj(current)) return { ids: out, dropped }
  for (const [key, id] of Object.entries(current)) {
    const named = idsOf.get(key)
    if (typeof id === 'string' && model.ids.has(id) && !removed.has(id) && named?.length === 1 && named[0] === id) out[key] = id
    else dropped++
  }
  return { ids: out, dropped }
}

export const capped = (lines: string[]): string => {
  let out = ''
  for (let i = 0; i < lines.length; i++) {
    const next = out ? `${out}\n${lines[i]}` : lines[i]!
    if (next.length > SAY_BACK_MAX - 40) return `${out}\n… and ${lines.length - i} more`
    out = next
  }
  return out
}

const listNames = (xs: string[]) => (xs.length > 8 ? `${xs.slice(0, 8).join(', ')} and ${xs.length - 8} more` : xs.join(', '))

/**
 * The state a turn moves to: its part's end (`PART_END_STATE`) and its sign-off (`signOffState`), the later of the two;
 * undefined when it moves none, null for a sign-off with nothing reached.
 */
function stateTarget(input: TurnInput, partsReached: readonly number[]): ModelStateName | null | undefined {
  const fromPart = input.ends_part !== undefined ? PART_END_STATE[input.ends_part as 1 | 2 | 3 | 4 | 5] : undefined
  if (!input.signs_off) return fromPart ?? undefined
  const fromSignOff = signOffState(partsReached)
  if (fromPart && (!fromSignOff || MODEL_STATES.indexOf(fromPart) > MODEL_STATES.indexOf(fromSignOff))) return fromPart
  return fromSignOff
}

/**
 * Move the workflow state forward to `target`, one state at a time, through model_state's own forward step: from the
 * state it is in, never back, never past the target, stopping at the first refusal. Each step keeps its share of the
 * deadline; under the floor the rest is not run.
 */
async function moveState(dir: string, target: ModelStateName | null | undefined, input: GateInput | undefined, settlement: SettlementMode | undefined,
  deadline: number, now: () => number): Promise<NonNullable<TurnData['state']>> {
  let from: string | null = null
  try {
    const st = await readState(dir)
    from = typeof st?.currentState === 'string' ? st.currentState : null
  } catch {
    // Read below through the step, which reports it.
  }
  if (target === null) return { from, to: null, reached: false, refusal: 'nothing_reached' }
  if (target === undefined) return { from, to: null, reached: true }
  const rank = (s: string | null) => (s === null ? -1 : MODEL_STATES.indexOf(s as ModelStateName))
  if (from === null) return { from, to: target, reached: false, refusal: 'no_state' }
  let at = from
  for (const step of FORWARD_STEPS) {
    if (rank(step) <= rank(at) || rank(step) > rank(target)) continue
    if (deadline - now() < STEP_FLOOR_MS) return { from, to: target, reached: false, refusal: 'not_run' }
    const r = await transitionForward(dir, step, { ...(input ? { input } : {}), waitMs: Math.max(0, deadline - now() - STEP_RESERVE_MS), ...(settlement ? { settlement } : {}) })
    if (!r.ok) return { from, to: target, reached: false, refusal: r.refusal }
    at = r.to
  }
  return { from, to: target, reached: rank(at) >= rank(target) }
}

/** The fields not reached, by element, for the first 20 elements. */
export function notReachedByElement(list: ReadonlyArray<{ element: string; field: string }>): Array<{ element: string; fields: string[] }> {
  const byElement = new Map<string, string[]>()
  for (const n of list) byElement.set(n.element, [...(byElement.get(n.element) ?? []), n.field])
  return [...byElement].slice(0, 20).map(([element, fields]) => ({ element, fields }))
}

/**
 * A read-back's parts with no flow: those no read-back has listed, the first `NO_FLOW_MAX` in the model's order, and
 * the record that lists them as shown (keeping only the shown parts the model still has). A part that gains a flow
 * before its read-back is never listed; one listed is never listed again.
 */
export function noFlowStep(record: InterviewRecord, fm: FactModel, turnId: string): { record: InterviewRecord; listed: Array<{ id: string; name: string }>; total: number } {
  const shown = new Set(record.no_flow_shown ?? [])
  const flowless = [...fm.components.values()].filter((c) => !fm.outOf.get(c.id)?.length && !fm.into.get(c.id)?.length && !shown.has(c.id))
  const listed = flowless.slice(0, NO_FLOW_MAX).map((c) => ({ id: c.id, name: c.name }))
  const kept = (record.no_flow_shown ?? []).filter((id) => fm.components.has(id))
  const next: InterviewRecord = { ...record, no_flow_last: { turn_id: turnId, ids: listed.map((c) => c.id) } }
  const shownNow = [...kept, ...listed.map((c) => c.id)]
  if (shownNow.length) next.no_flow_shown = shownNow
  else delete next.no_flow_shown
  return { record: next, listed, total: flowless.length }
}

/** The checks a part's end reads: the lints, Gate 2, C8 (names only) and the interview counts, from one evaluation. */
export async function checksOf(dir: string, evaluated: Awaited<ReturnType<typeof guardedGatesWithInput>>): Promise<TurnChecks> {
  const { gates, input } = evaluated
  const errors = gates.lints.filter((l) => l.severity === 'error').length
  const gate3 = gates.gate3
  const c8 = 'criteria' in gate3 ? gate3.criteria.C8 : null
  let counts: TurnChecks['counts']
  try {
    const r = await interviewCounts(dir, async () => ({ input, gate3Computed: 'criteria' in gate3 }))
    if ('unavailable' in r) counts = { unavailable: r.unavailable.code }
    else counts = { population: r.population, counts: r.counts, not_reached_total: r.not_reached.length, not_reached: notReachedByElement(r.not_reached) }
  } catch {
    counts = { unavailable: 'io' }
  }
  return {
    lints: { total: gates.lints.length, errors, items: gates.lints.slice(0, 10).map((l) => ({ rule: l.rule, severity: l.severity, ...(l.element ? { element: l.element.name ?? l.element.id } : {}) })) },
    gate2: { verdict: gates.gate2.verdict, failing_total: Object.values(gates.gate2.checks).reduce((n, c) => n + (c.verdict === 'FAIL' ? c.failing_total : 0), 0) },
    c8: c8 ? { verdict: c8.verdict, failing_total: c8.failing_total, failing: c8.failing.slice(0, 20).map((f) => ({ element: f.name ?? f.id, fields: [...(f.missing ?? []), ...(f.placeholder ?? [])] })) } : 'not_computed',
    counts,
  }
}

/** Run one turn. Never throws for a refusal: it returns `{ ok: false }` with a code. */
export async function runTurn(input: TurnInput, env: TurnEnv): Promise<TurnResult> {
  const now = env.now ?? Date.now
  const start = now()
  const deadline = start + TURN_DEADLINE_MS
  const time = (step: string) => {
    if (env.debug) process.stderr.write(`[dethereal] interview_turn ${step} ${now() - start}ms\n`)
  }

  try {
    // The whole input bounded first, before anything walks it.
    if (tooDeep(input, INPUT_MAX_DEPTH)) return refuse('input_too_deep')
    if (Buffer.byteLength(JSON.stringify(input), 'utf8') > INPUT_MAX_BYTES) return refuse('input_too_large')
    const inputErrors = checkTurnInput(input)
    if (inputErrors.length) return refuse('input_invalid', inputErrors)
    let dir: string
    try {
      dir = await validatePathConfinement(input.directory_path)
    } catch {
      return refuse('outside_project')
    }
    const bound = journalBinding(env.identityToken, env.platformUrl)
    const binding = isBinding(bound) ? bound : null
    const changes = input.changes?.length ? input.changes : undefined

    // A change set, and a sign-off with or without one, waits for a running save: a sign-off is never recorded while
    // the save before it runs.
    if (changes || input.signs_off) {
      if ((await awaitPushIdle(dir, deadline - PUSH_IDLE_RESERVE_MS)) === 'push_running') return refuse('push_running')
      time('push_idle')
    }

    // Ids, first pass, unlocked: every (id → translated) pair the set's ops ask for is kept, to be asked again under the
    // lock.
    const pairs = new Map<string, string>()
    let prepared: Prepared | undefined
    let mapped: unknown[] | undefined
    if (changes) {
      const record = (await readRecordFile(dir)) ?? emptyRecord()
      const model = await readModel((rel) => readRepoBytes(dir, rel, { maxBytes: MODEL_FILE_MAX }))
      if (model.refusal) return refuse(model.refusal)
      const translate = (id: string) => {
        const to = translateId(record, id, model.ids) ?? id
        pairs.set(id, to)
        return to
      }
      const m = mapOpIds(changes, translate)
      mapped = Array.isArray(m) ? m : undefined
      const ready = await prepareChanges({ client: env.client, dir, changes: mapped, deadline })
      time('prepared')
      if (!ready.ok) return refuse(ready.code, ready.errors)
      prepared = ready.value
    }

    // The control classes the turn's `control.upsert` ops name: looked up before the lock, as the change set's classes
    // are. One that can't be had is refused under the lock, with its op.
    const controlClasses = new Map<string, Class>()
    const controlIds = [...new Set((Array.isArray(input.facts) ? input.facts : []).flatMap((op) =>
      isObj(op) && op.op === 'control.upsert' && typeof op.class_id === 'string' ? [op.class_id] : []))]
    if (controlIds.length && env.client) {
      const answer = await (env.stubTemplates ?? stubTemplates)(env.client, dir, controlIds.map((classId) => ({ classId, classType: 'control' })), { deadline: deadline - LOCK_FLOOR_MS })
      for (const id of controlIds) {
        const cls = answer.templates.get(id)
        if (cls && cls.id === id && answer.classTypes.get(id) === 'control') controlClasses.set(id, cls)
      }
    }

    const remaining = deadline - now()
    if (remaining < LOCK_FLOOR_MS) return refuse('deadline')
    // Both locks must be held by then: 5 s with changes (A2's share), otherwise all but the 5 s the commit keeps.
    const lockDeadline = Date.now() + (changes ? Math.min(5_000, remaining - 5_000) : remaining - 5_000)

    // The parts reached as the transaction leaves them: what a sign-off's state follows.
    let partsReached: number[] = []
    const done = await withInterviewLock(dir, binding, async (tx): Promise<TurnResult> => {
      time('locked')
      const warnings: string[] = []
      if (tx.integrity === 'none') warnings.push('record_unverified')
      if (tx.integrity === 'changed') warnings.push('record_changed_outside_server')
      if (tx.sidecarEdited) warnings.push('sidecar_edited_outside_tool')
      const currentPending = pendingOf(tx.sidecar?.pending)
      partsReached = tx.record.parts_reached ?? []

      // A turn already applied writes nothing again; an outcome it acknowledged is shown again.
      if (tx.turnIds.includes(input.turn_id)) {
        const waiting = waitingOutcome(tx)
        const outcome = waiting && waiting.acknowledgedBy === input.turn_id ? shownOutcome(waiting.outcome, waiting.names) : undefined
        // The facts the turn made, so an agent that lost the first answer can still name them.
        const made = tx.record.facts_turn === input.turn_id && Array.isArray(input.facts) ? createdBy(tx.record, input.turn_id, input.facts) : []
        // A read-back's parts with no flow, as the first answer listed them.
        let noFlow: TurnData['no_flow']
        const last = tx.record.no_flow_last
        if (input.read_back && last?.turn_id === input.turn_id) {
          const m = await readModel((rel) => tx.read(rel, MODEL_FILE_MAX))
          noFlow = m.refusal ? 'unavailable' : { names: last.ids.map((id) => shownName(m.names.get(id) ?? id)), total: last.ids.length }
        }
        return {
          ok: true,
          data: {
            turn_id: input.turn_id, status: 'already_applied', written: 0, removed: 0, pending: currentPending,
            say_back: 'Already applied: nothing written again.', form: formOf(input.read_back), checks: 'not_run', ...(outcome ? { push_outcome: outcome } : {}),
            ...(made.length ? { facts_created: made } : {}), ...(noFlow !== undefined ? { no_flow: noFlow } : {}), warnings,
          },
        }
      }

      // Nor over a save's outcome no turn or read has brought yet, unless it was saved: what it asks comes first, in a
      // turn without the sign-off, which brings it.
      if (input.signs_off) {
        const waiting = waitingOutcome(tx)
        if (waiting && waiting.acknowledgedBy === undefined && readOutcome(waiting.outcome)?.status !== 'saved') return refuse('save_outcome_first')
      }

      const model = await readModel((rel) => tx.read(rel, MODEL_FILE_MAX))
      if (model.refusal) return refuse(model.refusal)
      // Ids, second pass: a remap that landed since gives another answer, and the set is sent again.
      for (const [id, to] of pairs) if ((translateId(tx.record, id, model.ids) ?? id) !== to) return refuse('ids_changed')

      let staged: Staged | undefined
      if (changes && prepared) {
        // The change set never writes a fact's key where the person stated a difference: the record's exceptions and
        // likely-different elements, and this turn's own `except` ops.
        const pendingExcepts = (Array.isArray(input.facts) ? input.facts : []).flatMap((op) =>
          isObj(op) && op.op === 'except' && typeof op.id === 'string' && typeof op.element === 'string'
            ? [{ factId: op.id, elementId: translateId(tx.record, op.element, model.ids) ?? op.element }]
            : [])
        const guarded = tx.record.facts?.length || pendingExcepts.length ? { exceptedByFact: exceptedByFact(tx.record, pendingExcepts) } : {}
        const s = await stageChanges(tx, prepared, guarded)
        time('staged')
        if (!s.ok) return refuse(s.code, s.errors)
        staged = s.value
        for (const w of staged.summary.warnings ?? []) if (CODE.test(w)) warnings.push(w)
      }

      // The sidecar's ops, `pending`, and the fields asked.
      const sidecarBefore = tx.sidecar
      const applied = applyPatches(sidecarBefore, input.sidecar ?? [])
      if ('errors' in applied) return refuse('sidecar_invalid', applied.errors as PatchError[])
      for (const d of applied.alreadyDone) warnings.push(`${d.code}:${d.index}`)
      const sidecarPatch: Obj = Object.fromEntries(applied.changed.map((k) => [k, applied.sidecar[k]]))
      let pending = currentPending
      if (input.pending_id !== undefined) {
        pending = input.pending_id === '' ? null : { id: input.pending_id, text: input.pending_text! }
        sidecarPatch.pending = pending
      }
      const questionId = pending?.id ?? null
      const stage = applied.sidecar.stage
      const part = typeof stage === 'string' && stage.length <= 64 && !badText(stage, false) ? stage : null
      const newAsked = (input.pending_fields ?? []).map((f) => ({ element: f.element, field: f.field, question: { id: questionId, part } }))

      // The server-owned keys, only from trusted sources.
      const server: Record<string, unknown> = {}
      const asked = () => normaliseAsked([...(Array.isArray(tx.sidecar?.asked) ? (tx.sidecar!.asked as unknown[]) : []), ...newAsked])
      if (tx.serverKeysTrusted) {
        if (staged?.unpushed !== undefined) server.unpushed = staged.unpushed
        if (newAsked.length) server.asked = asked()
      } else {
        server.unpushed = staged?.unpushed ?? baseUnpushed(false, tx.sidecar?.unpushed, model.elements)
        const rebuilt = trustedPlatformIds(tx.sidecar?.platform_ids, model, new Set(staged?.summary.removed ?? []))
        if (rebuilt.dropped) warnings.push(`platform_ids_dropped:${rebuilt.dropped}`)
        server.platform_ids = rebuilt.ids
        server.asked = asked()
      }

      // The record: the change set's update, the server's own clears the turn's declines and conflicts call for, and the
      // part this turn ends.
      let record: InterviewRecord = staged ? applyRecordUpdate(tx.record, staged.record) : tx.record
      const clears = await applyClears(tx, record, model, clearTriggers(input.sidecar ?? []))
      record = clears.record
      warnings.push(...clears.warnings)

      // The class-check answers, over the model and the classes as the change set leaves them, before the facts' fill:
      // a fill then never writes over what the person just said.
      const classCache = await readClassTemplates(dir).catch(() => undefined)
      let answered: Awaited<ReturnType<typeof answersStep>> | undefined
      if (input.answers?.length) {
        const fm = await stagedFactModel(tx)
        const seeds = await stagedSeeds(tx)
        if (!fm || !seeds) return refuse('file_unreadable')
        const ids = new Set([...fm.components.keys(), ...fm.flows.keys()])
        const tr = (id: string) => translateId(record, id, ids) ?? id
        // The elements this turn's own exceptions and confirmations name: a line for several never overturns them.
        const statedNow = new Set((Array.isArray(input.facts) ? input.facts : []).flatMap((op) => !isObj(op) ? []
          : op.op === 'except' && typeof op.element === 'string' ? [tr(op.element)]
            : op.op === 'confirm' && Array.isArray(op.elements) ? op.elements.filter((e): e is string => typeof e === 'string').map(tr) : []).map((id) => id.toLowerCase()))
        // Named as the change set leaves the model: a part or flow it adds has its name, never its id.
        const nameOf = (id: string) => {
          const seeded = seeds.get(id.toLowerCase())?.elementName
          return shownName((typeof seeded === 'string' && seeded) || fm.components.get(id)?.name || model.names.get(id) || id)
        }
        answered = await answersStep(tx, record, fm, input.answers, input.turn_id, classCache, tr, nameOf, statedNow, (id) => seeds.get(id.toLowerCase()))
        record = answered.record
      }

      // The shared facts: the turn's group and fact ops, the carried re-check, the fills, the told facts' questions and
      // the data items' floors, over the model as the change set leaves it. Every turn: a floor's conflict needs no fact.
      const facts = await factsStep(tx, record, model.ids, { ...input, controlClasses }, applied.sidecar, classCache)
      if ('refusal' in facts) return refuse(facts.refusal, facts.errors)
      record = facts.record
      if (facts.openQuestions !== undefined) sidecarPatch.open_questions = facts.openQuestions
      if (facts.conflicts !== undefined) sidecarPatch.conflicts = facts.conflicts
      if (input.ends_part !== undefined && !(record.parts_reached ?? []).includes(input.ends_part)) {
        record = { ...record, parts_reached: [...(record.parts_reached ?? []), input.ends_part].sort((a, b) => a - b) }
      }
      partsReached = record.parts_reached ?? []
      // A read-back: the parts with no flow not listed before, over the model as the change set leaves it.
      let noFlow: TurnData['no_flow']
      if (input.read_back) {
        const fm = await stagedFactModel(tx)
        if (!fm || fm.unreadable) noFlow = 'unavailable'
        else {
          const step = noFlowStep(record, fm, input.turn_id)
          record = step.record
          noFlow = { names: step.listed.map((c) => shownName(c.name)), total: step.total }
        }
      }
      const recordChanged = record !== tx.record
      // A cleared or filled value is unsaved like a staged change: its element joins `unpushed` (the trusted list, or the
      // full one the untrusted path already wrote).
      const changedValues = [...clears.cleared.map((c) => ({ element: `${c.kind}:${c.elementId}`, class: 'attributes' })), ...(answered?.unpushed ?? []), ...(facts.unpushed)]
      if (changedValues.length) {
        const current = (server.unpushed as unknown[] | undefined) ?? (Array.isArray(tx.sidecar?.unpushed) ? (tx.sidecar!.unpushed as unknown[]) : [])
        server.unpushed = withEntries(current, changedValues)
      }
      if (facts.asked.length) server.asked = normaliseAsked([...facts.asked, ...((server.asked as unknown[] | undefined) ?? (Array.isArray(tx.sidecar?.asked) ? (tx.sidecar!.asked as unknown[]) : []))])
      // Shown when no turn has shown it yet, or when this turn did before its commit failed partway (with files staged,
      // the acknowledgement and the turn id land together, with the journal's last write).
      const waiting = waitingOutcome(tx)
      const outcome = waiting && (waiting.acknowledgedBy === undefined || waiting.acknowledgedBy === input.turn_id) ? shownOutcome(waiting.outcome, waiting.names) : undefined

      const result = await tx.commit({
        ...(recordChanged ? { record } : {}),
        ...(Object.keys(sidecarPatch).length ? { sidecarPatch } : {}),
        ...(Object.keys(server).length ? { server } : {}),
        ...(outcome ? { acknowledge: input.turn_id } : {}),
        turnId: input.turn_id,
      })
      time('committed')
      warnings.push(...result.warnings)

      // The say-back: what the set did, by names, what the sidecar ops changed (names, roles, statuses), and `pending`.
      const lines: string[] = []
      // A refused class-check line is an answer not recorded: said first, so the cap never cuts it.
      const refusedN = answered?.refused.length ?? 0
      if (refusedN) lines.push(`not recorded: ${refusedN} check line${refusedN === 1 ? '' : 's'} (answers_refused says why, and the answers a line takes)`)
      let changeSummary: TurnData['changes']
      if (staged) {
        const before = model.names
        const removedNames = staged.summary.removed.map((id) => before.get(id) ?? id)
        const added = (mapped ?? changes ?? []).flatMap((op) => (isObj(op) && typeof op.op === 'string' && op.op.endsWith('.upsert') && typeof op.id === 'string' && !before.has(op.id) && typeof op.name === 'string' ? [op.name] : []))
        changeSummary = { ops: staged.summary.ops, added, removed: removedNames, stubs: staged.summary.stubs }
        if (added.length) lines.push(`added: ${listNames(added)}`)
        if (removedNames.length) lines.push(`removed: ${listNames(removedNames)}`)
        // An element that was there before: by its name now, with what changed on it.
        const nameNow = new Map(before)
        for (const op of mapped ?? changes ?? []) if (isObj(op) && typeof op.op === 'string' && op.op.endsWith('.upsert') && typeof op.id === 'string' && typeof op.name === 'string') nameNow.set(op.id, op.name)
        const updated = (staged.summary.updated ?? []).filter((u) => before.has(u.id)).map((u) => `${shownName(nameNow.get(u.id) ?? u.id)} (${u.fields.join(', ')})`)
        if (updated.length) lines.push(`updated: ${listNames(updated)}`)
        const other = Object.entries(staged.summary.ops).filter(([op]) => !op.endsWith('.upsert') && !op.endsWith('.remove'))
        if (other.length) lines.push(other.map(([op, n]) => `${op} × ${n}`).join(', '))
      }
      if (applied.changed.length) lines.push(`noted: ${sidecarSaid(sidecarBefore, applied.sidecar, applied.changed, (id) => model.names.get(id) ?? id).join('; ')}`)
      if (clears.cleared.length) lines.push(`cleared: ${clears.cleared.length} value${clears.cleared.length === 1 ? '' : 's'} the server had written`)
      lines.push(...(answered?.sayBack ?? []), ...facts.sayBack)
      if (input.pending_id !== undefined) lines.push(pending ? `next question: ${pending.id}` : 'pending cleared')
      if (newAsked.length) lines.push(`asked: ${newAsked.length} field${newAsked.length === 1 ? '' : 's'}`)

      return {
        ok: true,
        data: {
          turn_id: input.turn_id, status: 'applied', written: result.written.length, removed: result.removed.length,
          ...(changeSummary ? { changes: changeSummary } : {}), pending, say_back: capped(lines.length ? lines : ['nothing changed']), form: formOf(input.read_back),
          ...(facts.created.length ? { facts_created: facts.created } : {}),
          ...(noFlow !== undefined ? { no_flow: noFlow } : {}),
          ...(answered?.refused.length ? { answers_refused: answered.refused } : {}),
          ...(Array.isArray(input.facts) && input.facts.length || Array.isArray(input.groups) && input.groups.length ? { facts: listFacts(record, (id) => model.names.get(id) ?? id) } : {}),
          checks: 'not_run', ...(outcome ? { push_outcome: outcome } : {}), warnings,
        },
      }
    }, {
      lockDeadline,
      ...(env.failAfterReplaces !== undefined ? { failAfterReplaces: env.failAfterReplaces } : {}),
      ...(env.testLoseReplaces ? { testLoseReplaces: env.testLoseReplaces, testCrashAfterStagedFiles: true } : {}),
    })
    if (!done.ok) return done

    // After the commit, outside the lock (and on a retry of a turn already applied, so a lost answer still moves the
    // state): one evaluation of the model, as `validate` makes it, for the state moves and the checks.
    // On a retry of a turn already applied, only a part's end, a sign-off or a read-back asks again.
    const wantsChecks = (done.data.status === 'applied' && !!changes) || input.ends_part !== undefined || !!input.signs_off || !!input.read_back
    const target = stateTarget(input, partsReached)
    const wantsState = target !== undefined
    if (!wantsChecks) done.data.checks = 'not_requested'
    if (!wantsChecks && !wantsState) return done
    let evaluated: Awaited<ReturnType<typeof guardedGatesWithInput>> | undefined
    if (deadline - now() >= STEP_FLOOR_MS) {
      try {
        evaluated = await guardedGatesWithInput(dir, env.settlement)
      } catch {
        // The model does not load as a gate input yet (a first part): no checks, and a state step reads it itself.
      }
      time('evaluated')
    }
    if (wantsState) done.data.state = await moveState(dir, target, evaluated?.input, env.settlement, deadline, now)
    time('state')
    if (wantsChecks && evaluated && deadline - now() >= CHECKS_FLOOR_MS) {
      done.data.checks = await checksOf(dir, evaluated)
      time('checked')
    }
    if (input.ends_part !== undefined || input.signs_off) {
      let shown: PendingDeletions | null = null
      const count = env.pendingDeletions ?? pendingDeletions
      if (deadline - now() >= STEP_FLOOR_MS) shown = deletionsShown(await count(dir).catch(() => null))
      done.data.deletions_pending = shown ?? 'unknown'
      time('deletions')
    }
    return done
  } catch (err) {
    const code = refusalCodeOf(err)
    if (code) return refuse(code)
    if (env.debug) process.stderr.write(`[dethereal] interview_turn internal error: ${err instanceof Error ? err.name : typeof err}\n`)
    return refuse('internal')
  }
}
