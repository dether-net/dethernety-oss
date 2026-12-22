/**
 * A triage review: the proposals the operator reviews, and the deterministic reading of each reply.
 *
 * The skill opens a review with the proposals it showed (one per group of exposures) and passes every reply
 * the operator gives, verbatim. The review keeps what the platform held for each exposure when it was opened, which
 * a disposition plan is checked against. One reply is one command; a later decision on a group replaces an earlier one;
 * `accept-all` and `done` close the review. What a closed review decided is the operation list a disposition
 * plan is prepared from: the skill neither adds to it nor reorders it.
 *
 * Pure: no I/O. The tool keeps reviews in memory and records every reply.
 */
import { replyProblem } from '../utils/settlement.js'
import type { ExposureEvidence, ExposureState } from './exposures.js'
import type { KnownTechniques } from './dispositions.js'
import { citationProblem } from '../review-module/citations.js'
import { shown } from './text.js'
import type { ReviewRisks } from './risk-holds.js'
import { heldDetail } from './held.js'

/** Disposition kinds a proposal or an edit may name (the platform's pickable set without SUPERSEDED). */
export const PICKABLE_KINDS = ['AFFIRMED', 'NOT_APPLICABLE', 'FALSE_POSITIVE', 'COMPENSATING_CONTROL', 'RISK_ACCEPTED'] as const
export type PickableKind = (typeof PICKABLE_KINDS)[number]
/** Kinds only the operator may choose, in an `edit`, with a rationale. */
export const OPERATOR_ONLY_KINDS: ReadonlySet<string> = new Set(['COMPENSATING_CONTROL', 'RISK_ACCEPTED'])

/** The most text one group's proposal may hold, as the review workspace stores it. */
export const GROUP_TEXT_MAX = 12 * 1024

/** At most this many exposures across one review's groups, and this many characters in one text. */
export const REVIEW_LIMITS = { operations: 200, textChars: 1800 } as const

/**
 * `review`: proposals over the triage set; `stale`: stale dispositions; `revisit`: exposures already decided (or
 * created by USER) that the operator reopens, with no proposal: every decision is the operator's own edit or clear.
 */
export type ReviewMode = 'review' | 'stale' | 'revisit'
export type ProposalOp = 'dispose' | 'supersede' | 'reaffirm' | 'clear'

export interface Modifications {
  name?: string
  description?: string
  score?: number
  attackVector?: string
  category?: string
  /** Internal technique node ids, as `search_mitre_attack lookup` returns them */
  techniques?: { add: string[]; remove: string[] }
}

export type Confidence = 'high' | 'medium' | 'low'

export interface Proposal {
  op: ProposalOp
  kind?: string
  reason?: string
  modifications?: Modifications
  verified_technique_ids?: string[]
  /** The analyst's own estimate */
  confidence?: Confidence
  /** Locators only: what the proposal rests on, never quoted text */
  citations?: string[]
  /** The cross-examiner's objection, kept beside the proposal */
  objection?: string
}

export interface ReviewGroup {
  group: number
  exposure_ids: string[]
  proposal?: Proposal
  needs_human?: boolean
  per_row_only?: boolean
  stale_superseded?: boolean
  /** What a person must weigh: the analyst's ambiguity */
  ambiguity?: string
  /**
   * Set by open, never by the caller: for a group with a finding about held data, Dethereal's own lines naming each
   * such finding's data items, element and step, shown with the group whatever the analyst returned.
   */
  held_note?: string[]
}

export type DecisionKind = 'pending' | 'accept' | 'skip' | 'edit' | 'reaffirm' | 'clear'

export interface Decision {
  decision: DecisionKind
  /** For an edit: the kind the operator chose, if any */
  kind?: string
  /** For an edit: the operator's rationale, if any */
  rationale?: string
}

/** The platform model a review is opened on, as read then: its exposures by id, a supersede target's evidence, and the techniques a supersede adds. */
export interface ModelView {
  model_id: string
  model_name: string
  seen: Map<string, ExposureState>
  evidence: Map<string, ExposureEvidence>
  techniques: KnownTechniques
}

/**
 * What the review module held for the review's findings when it was opened, with the module present: the model's
 * Triage analysis, if one existed, and the findings' fingerprints read from it. A publish carries them, so the
 * workspace can tell a finding whose facts moved since the review.
 */
export interface ReviewWorkspace {
  status: 'present' | 'module_not_loaded' | 'session_refused' | 'failed'
  detail?: string
  module_version?: string
  triage_class_id?: string
  analysis_id?: string
  fingerprints: 'read' | 'none' | 'failed'
  states?: Map<string, { fingerprint: string; fpVersion: number }>
  /** Proposals already waiting on these findings, from an earlier publish */
  pending?: number
  opened_at_ms: number
}

export interface Review {
  id: string
  dir: string
  model_id: string
  model_name: string
  /** The exposures of the review's groups, and the others on their elements, as the platform held them at open */
  seen: Map<string, ExposureState>
  evidence: Map<string, ExposureEvidence>
  techniques: KnownTechniques
  mode: ReviewMode
  groups: Map<number, ReviewGroup>
  decisions: Map<number, Decision>
  closed: boolean
  replies: number
  /** The review module at open; absent when no session could ask */
  workspace?: ReviewWorkspace
  /** Set by a publish: the review is then decided in the workspace, never committed here */
  published?: { at: string; analysis_id: string; unconfirmed?: true }
  /** The platform's risk register as read at open: each group's open risks and the holds */
  risks?: ReviewRisks
}

/** A refusal of an open or a reply: a code and a message; nothing changed. */
export class ReviewRefusal extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ReviewRefusal'
  }
}

const refuse = (code: string, message: string, details: Record<string, unknown> = {}): never => {
  throw new ReviewRefusal(code, message, details)
}

/** The form every agent-written or typed text must have: one line, no invisible or control characters, bounded. */
export function textProblem(text: string, what: string): string | null {
  if (typeof text !== 'string' || text.trim() === '') return `${what} is empty`
  if (text.length > REVIEW_LIMITS.textChars) return `${what} is ${text.length} characters; at most ${REVIEW_LIMITS.textChars}`
  if (/[\r\n]/.test(text)) return `${what} must be one line`
  if (replyProblem(text)) return `${what} holds an invisible or control character`
  return null
}

const checkText = (text: string | undefined, what: string): void => {
  if (text === undefined) return
  const problem = textProblem(text, what)
  if (problem) refuse('text_invalid', problem)
}

/** One group's text as the workspace counts it against `GROUP_TEXT_MAX`: reason, objection, ambiguity, citations, edits. */
export function groupText(g: ReviewGroup): number {
  const p = g.proposal
  return (p?.reason?.length ?? 0) + (p?.objection?.length ?? 0) + (g.ambiguity?.length ?? 0) + JSON.stringify(p?.citations ?? []).length + (p?.modifications ? JSON.stringify(p.modifications).length : 0)
}

/** Check the groups of an open on their own, before anything is read: their numbers, exposures, proposals and texts. */
export function checkGroups(mode: ReviewMode, groups: ReviewGroup[]): { byNumber: Map<number, ReviewGroup>; named: Set<string> } {
  if (!groups.length) refuse('argument_invalid', 'a review needs at least one group')
  const byNumber = new Map<number, ReviewGroup>()
  const named = new Set<string>()
  let operations = 0
  for (const g of groups) {
    if (byNumber.has(g.group)) refuse('argument_invalid', `group ${g.group} is named twice`)
    for (const id of g.exposure_ids) {
      if (named.has(id)) refuse('argument_invalid', `exposure ${id} is in more than one group`)
      named.add(id)
    }
    operations += g.exposure_ids.length
    const p = g.proposal
    if (mode === 'review') {
      if (!p && !g.needs_human) refuse('argument_invalid', `group ${g.group} has no proposal and is not marked needs_human`)
      if (p?.op === 'supersede' && g.needs_human) refuse('argument_invalid', `group ${g.group}: a supersede proposal is accepted or skipped, so it cannot need the operator's decision`)
      if (p && p.op !== 'dispose' && p.op !== 'supersede') refuse('argument_invalid', `group ${g.group}: a review proposes dispose or supersede, not ${p.op}`)
      if (p?.op === 'dispose') {
        if (!p.kind || !(PICKABLE_KINDS as readonly string[]).includes(p.kind)) refuse('argument_invalid', `group ${g.group}: a dispose proposal names one of ${PICKABLE_KINDS.join(', ')}`)
        if (OPERATOR_ONLY_KINDS.has(p.kind!)) refuse('argument_invalid', `group ${g.group}: ${p.kind} is the operator's to choose, with an edit; it is never proposed`)
        if (p.reason === undefined) refuse('argument_invalid', `group ${g.group}: a dispose proposal carries its reason`)
      }
      if (p?.op === 'supersede' && !p.modifications) refuse('argument_invalid', `group ${g.group}: a supersede proposal carries its modifications`)
      if (g.stale_superseded) refuse('argument_invalid', `group ${g.group}: stale_superseded belongs to a stale review`)
    } else if (mode === 'stale') {
      if (p && p.op !== 'reaffirm' && p.op !== 'clear') refuse('argument_invalid', `group ${g.group}: a stale review proposes reaffirm or clear, not ${p.op}`)
      if (g.needs_human || g.per_row_only) refuse('argument_invalid', `group ${g.group}: needs_human and per_row_only belong to a review`)
    } else {
      // The operator decides every group of a revisit: an open names the exposures and nothing else.
      if (p) refuse('argument_invalid', `group ${g.group}: a revisit proposes nothing; the operator decides each group with an edit or a clear`)
      if (g.per_row_only || g.stale_superseded || g.ambiguity !== undefined) refuse('argument_invalid', `group ${g.group}: a revisit group names its exposures only`)
    }
    checkText(p?.reason, `group ${g.group}'s reason`)
    checkText(p?.objection, `group ${g.group}'s objection`)
    checkText(g.ambiguity, `group ${g.group}'s ambiguity`)
    for (const c of p?.citations ?? []) {
      const problem = citationProblem(c)
      if (problem) refuse('citation_invalid', `group ${g.group}: ${problem}`)
    }
    // A low estimate or an objection is a person's to decide; on an edited copy, which is accepted or not, an
    // objection keeps the proposal and asks for it one group at a time, and a low estimate is no proposal at all.
    if (p?.op === 'dispose' && (p.confidence === 'low' || p.objection !== undefined) && !g.needs_human) {
      refuse('argument_invalid', `group ${g.group}: a dispose with a low confidence or an objection is marked needs_human`)
    }
    if (p?.op === 'supersede' && p.confidence === 'low') refuse('argument_invalid', `group ${g.group}: a supersede with a low confidence is not proposed: mark the group needs_human without a proposal`)
    if (p?.op === 'supersede' && p.objection !== undefined && !g.per_row_only) refuse('argument_invalid', `group ${g.group}: a supersede with an objection is marked per_row_only`)
    // The workspace holds at most this much text for one group's proposal.
    const text = groupText(g)
    if (text > GROUP_TEXT_MAX) refuse('text_invalid', `group ${g.group}'s text (reason, objection, ambiguity, citations, edits) is ${text} characters; at most ${GROUP_TEXT_MAX}`)
    const m = p?.modifications
    if (m) for (const key of ['name', 'description', 'attackVector', 'category'] as const) checkText(m[key], `group ${g.group}'s ${key}`)
    // The platform finds a copy's source by the copy's name in single quotes: the name cannot hold one.
    if (m?.name?.includes("'")) refuse('text_invalid', `group ${g.group}'s name holds a single quote, which a copy's name cannot`)
    byNumber.set(g.group, g)
  }
  if (operations > REVIEW_LIMITS.operations) refuse('review_too_long', `a review holds at most ${REVIEW_LIMITS.operations} exposures; this one names ${operations}: open it in parts`)
  return { byNumber, named }
}

/**
 * Check the groups of an open against the model as just read, and build the review. A review takes only the
 * triage set as it is now, pending and not created by USER; a stale review only stale dispositions. In a stale
 * review a group is marked superseded when any of its exposures is.
 */
/** At most this many lines of a held note name findings; the rest are counted. */
const HELD_NOTE_LINES = 5

/** One finding about held data in words: its data items, its element, and the step. */
const heldLine = (row: ExposureState) => heldDetail(row.about_data ?? [], row.element_name)

/** The held note of a group: each held finding's line, once, at most five, then how many more; none for no such finding. */
function heldNoteOf(g: ReviewGroup, seen: Map<string, ExposureState>): string[] | undefined {
  const lines = [...new Set(g.exposure_ids.map((e) => seen.get(e)!).filter((row) => row.held_data).map(heldLine))]
  if (!lines.length) return undefined
  const more = lines.length - HELD_NOTE_LINES
  return more > 0 ? [...lines.slice(0, HELD_NOTE_LINES), `and ${more} more held findings`] : lines
}

export function openReview(id: string, dir: string, mode: ReviewMode, groups: ReviewGroup[], view: ModelView): Review {
  const { byNumber, named } = checkGroups(mode, groups)
  const missing = [...named].filter((e) => !view.seen.has(e))
  if (missing.length) refuse('not_in_model', `exposure ${missing.join(', ')} is not in this model on the platform: list the model again`, { exposures: missing })
  if (mode === 'stale') {
    const fresh = [...named].filter((e) => view.seen.get(e)!.disposition_stale !== true)
    if (fresh.length) refuse('target_changed', `exposure ${fresh.join(', ')} is not stale now: list the model again`, { exposures: fresh })
  } else if (mode === 'revisit') {
    // A clear would write over a superseded exposure, whose live copy is the finding: it is never revisited.
    const superseded = [...named].filter((e) => view.seen.get(e)!.disposition_kind === 'SUPERSEDED')
    if (superseded.length) refuse('target_superseded', `exposure ${superseded.join(', ')} is superseded: its live copy replaces it, so revisit the copy`, { exposures: superseded })
    // Still in the triage set: triage proposes for it, from the evidence.
    const pending = [...named].filter((e) => {
      const row = view.seen.get(e)!
      return row.lifecycle === 'pending' && row.created_by !== 'USER'
    })
    if (pending.length) refuse('target_changed', `exposure ${pending.join(', ')} is pending triage, not decided: triage it instead`, { exposures: pending })
  } else {
    // Decided since it was listed, or created by USER: a proposal for it would replace a decision nobody reviewed.
    const outside = [...named].filter((e) => {
      const row = view.seen.get(e)!
      return row.lifecycle !== 'pending' || row.created_by === 'USER'
    })
    if (outside.length) refuse('target_changed', `exposure ${outside.join(', ')} is not pending triage now: list the model again`, { exposures: outside })
    // A finding about held data goes to a person: no proposal is ever taken for it, so accept-all can never write one.
    const heldProposed = [...byNumber.values()].filter((g) => g.proposal).flatMap((g) => g.exposure_ids
      .filter((e) => view.seen.get(e)!.held_data)
      .map((e) => ({ group: g.group, exposure_id: e, code: 'target_held', why: heldLine(view.seen.get(e)!) })))
    if (heldProposed.length) {
      refuse('target_held', `${heldProposed.length} proposal(s) name a finding about stored data, which goes to a person: open its group as needs-human with no proposal`, { exposures: heldProposed })
    }
  }
  const elements = new Set([...named].map((e) => view.seen.get(e)!.element_id))
  const ordered = new Map([...byNumber.entries()].sort(([a], [b]) => a - b).map(([n, given]) => {
    // The held note is Dethereal's alone: one the caller sent is never kept.
    const { held_note: _sent, ...g } = given
    const note = mode === 'review' ? heldNoteOf(g, view.seen) : undefined
    return [n, mode === 'stale'
      ? { ...g, stale_superseded: g.exposure_ids.some((e) => view.seen.get(e)!.disposition_kind === 'SUPERSEDED') }
      : mode === 'revisit' ? { ...g, needs_human: true } : note ? { ...g, needs_human: true, held_note: note } : g]
  }))
  return {
    id,
    dir,
    model_id: view.model_id,
    model_name: view.model_name,
    seen: new Map([...view.seen].filter(([, row]) => elements.has(row.element_id))),
    evidence: new Map([...view.evidence].filter(([e]) => named.has(e))),
    techniques: view.techniques,
    mode,
    groups: ordered,
    decisions: new Map([...ordered.keys()].map((n) => [n, { decision: 'pending' as const }])),
    closed: false,
    replies: 0,
  }
}

const VERBS: Record<ReviewMode, readonly string[]> = {
  review: ['accept', 'skip', 'show', 'edit', 'accept-all', 'done'],
  stale: ['reaffirm', 'clear', 'skip', 'show', 'done'],
  revisit: ['edit', 'clear', 'skip', 'show', 'done'],
}

/** The grammar, as a refusal states it, with the commands that close the review. */
export function grammarOf(mode: ReviewMode): string {
  if (mode === 'revisit') return 'one command per reply: edit <n> kind: <KIND> rationale: <text> · clear <n> [<n> …] · skip <n> [<n> …] · show <n> · done (KIND: ' + PICKABLE_KINDS.join(', ') + '); done closes the review'
  return mode === 'review'
    ? 'one command per reply: accept <n> [<n> …] · skip <n> [<n> …] · show <n> · edit <n> rationale: <text> · edit <n> kind: <KIND> [rationale: <text>] · accept-all · done (KIND: ' + PICKABLE_KINDS.join(', ') + '); accept-all and done close the review'
    : 'one command per reply: reaffirm <n> [<n> …] · clear <n> [<n> …] · skip <n> [<n> …] · show <n> · done; done closes the review'
}

export interface Command {
  verb: string
  groups: number[]
  fields?: { kind?: string; rationale?: string }
}

export interface ReplyResult {
  command: Command
  /** A group as it was opened, for `show` */
  show?: ReviewGroup & { decision: Decision }
  /** For `accept-all`: the pending groups held per row that it skipped, undecided */
  skipped_held?: number[]
}

function groupNumbers(review: Review, verb: string, rest: string, single = false): number[] {
  const parts = rest.split(/[\s,]+/).filter(Boolean)
  if (!parts.length) refuse('argument_invalid', `${verb} needs ${single ? 'one group number' : 'one or more group numbers'}; ${grammarOf(review.mode)}`)
  if (single && parts.length !== 1) refuse('argument_invalid', `${verb} takes one group number; ${grammarOf(review.mode)}`)
  const bad = parts.filter((p) => !/^\d{1,3}$/.test(p))
  if (bad.length) refuse('argument_invalid', `${verb}: ${bad.join(', ')} is not a group number; ${grammarOf(review.mode)}`)
  const numbers = [...new Set(parts.map(Number))]
  const unknown = numbers.filter((n) => !review.groups.has(n))
  if (unknown.length) refuse('group_unknown', `no group ${unknown.join(', ')} in this review (groups ${[...review.groups.keys()].join(', ')})`, { groups: unknown })
  return numbers
}

/**
 * Read one reply and apply it to the review. Returns what it did; a refusal changes nothing. The reply's form
 * (length, invisible characters) is the caller's to check first, as the record needs it either way.
 */
export function applyReply(review: Review, reply: string): ReplyResult {
  if (review.closed) refuse('review_closed', 'this review is closed: prepare it, or open a new one')
  const text = reply.trim()
  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text)
  const verb = (m?.[1] ?? '').toLowerCase()
  const rest = (m?.[2] ?? '').trim()
  if (!VERBS[review.mode].includes(verb)) {
    if (review.mode === 'revisit' && VERBS.review.includes(verb)) refuse('verb_not_in_mode', `${verb} is not taken in a revisit: every decision is yours, edit <n> kind: <KIND> rationale: <text> or clear <n>; ${grammarOf(review.mode)}`)
    const other = (['review', 'stale'] as const).find((m) => m !== review.mode && VERBS[m].includes(verb))
    if (other) refuse('verb_not_in_mode', `${verb} belongs to a ${other} review; ${grammarOf(review.mode)}`)
    refuse('reply_unparsed', `the reply is not a command; ${grammarOf(review.mode)}`)
  }
  switch (verb) {
    case 'accept': {
      const groups = groupNumbers(review, verb, rest)
      const needing = groups.filter((n) => review.groups.get(n)!.needs_human)
      if (needing.length) refuse('needs_operator_decision', `group ${needing.join(', ')} needs your decision: edit it with a kind (edit <n> kind: <KIND> rationale: <text>)`, { groups: needing })
      for (const n of groups) review.decisions.set(n, { decision: 'accept' })
      return { command: { verb, groups } }
    }
    case 'skip':
    case 'reaffirm':
    case 'clear': {
      const groups = groupNumbers(review, verb, rest)
      if (verb === 'reaffirm') {
        const superseded = groups.filter((n) => review.groups.get(n)!.stale_superseded)
        if (superseded.length) refuse('argument_invalid', `group ${superseded.join(', ')} was superseded: it can be cleared or skipped, not reaffirmed`, { groups: superseded })
      }
      if (verb === 'clear' && review.mode === 'revisit') {
        const undecided = groups.filter((n) => review.groups.get(n)!.exposure_ids.some((e) => !review.seen.get(e)?.disposition_kind))
        if (undecided.length) refuse('not_disposed', `group ${undecided.join(', ')} has no disposition to clear: edit it with a kind, or skip it`, { groups: undecided })
      }
      for (const n of groups) review.decisions.set(n, { decision: verb })
      return { command: { verb, groups } }
    }
    case 'show': {
      const [n] = groupNumbers(review, verb, rest, true)
      return { command: { verb, groups: [n!] }, show: { ...review.groups.get(n!)!, decision: review.decisions.get(n!)! } }
    }
    case 'edit':
      return applyEdit(review, rest)
    case 'accept-all':
    case 'done': {
      if (rest) refuse('argument_invalid', `${verb} takes no argument; ${grammarOf(review.mode)}`)
      const accepted: number[] = []
      const held: number[] = []
      for (const [n, d] of review.decisions) {
        if (d.decision !== 'pending') continue
        const g = review.groups.get(n)!
        if (verb === 'accept-all' && !g.needs_human && !g.per_row_only) {
          review.decisions.set(n, { decision: 'accept' })
          accepted.push(n)
        } else {
          if (verb === 'accept-all' && g.per_row_only && !g.needs_human) held.push(n)
          review.decisions.set(n, { decision: 'skip' })
        }
      }
      review.closed = true
      return { command: { verb, groups: accepted }, ...(verb === 'accept-all' ? { skipped_held: held } : {}) }
    }
  }
  return refuse('reply_unparsed', `the reply is not a command; ${grammarOf(review.mode)}`)
}

/** The earlier edit of group n, if its decision is one. */
function priorEdit(review: Review, n: number): Decision | undefined {
  const d = review.decisions.get(n)
  return d?.decision === 'edit' ? d : undefined
}

function applyEdit(review: Review, rest: string): ReplyResult {
  const m = /^(\d{1,3})\s+([\s\S]+)$/.exec(rest)
  if (!m) refuse('argument_invalid', `edit takes a group number and a field; ${grammarOf(review.mode)}`)
  const [n] = groupNumbers(review, 'edit', m![1]!, true)
  const body = m![2]!.trim()
  const f = /^(?:kind:\s*([A-Za-z_]+)(?:\s+rationale:\s*([\s\S]+))?|rationale:\s*([\s\S]+))$/i.exec(body)
  if (!f) refuse('edit_invalid', `edit ${n} takes kind: <KIND> and/or rationale: <text>; ${grammarOf(review.mode)}`)
  const kind = f![1]?.toUpperCase()
  const rationale = (f![2] ?? f![3])?.trim()
  if (rationale !== undefined && new RegExp(`\\bkind:\\s*(${PICKABLE_KINDS.join('|')})\\b`, 'i').test(rationale)) {
    refuse('edit_invalid', `edit ${n}: kind: comes before rationale: (edit ${n} kind: <KIND> rationale: <text>)`)
  }
  const g = review.groups.get(n!)!
  if (g.proposal?.op === 'supersede') refuse('edit_invalid', `group ${n} is a supersede proposal: its reason is the fixed supersede record, so accept or skip it`)
  if (kind !== undefined && !(PICKABLE_KINDS as readonly string[]).includes(kind)) refuse('edit_invalid', `${kind} is not a kind; one of ${PICKABLE_KINDS.join(', ')}`)
  const priorRationale = priorEdit(review, n!)?.rationale
  if (g.needs_human && kind === undefined) {
    const prior = priorEdit(review, n!)?.kind
    refuse('needs_operator_decision', prior
      ? `group ${n} needs your decision with its kind: edit ${n} kind: ${prior} rationale: <text>`
      : `group ${n} needs your decision: edit ${n} kind: <KIND> rationale: <text>`, { groups: [n] })
  }
  // The operator decides a needs-human group: the reason is theirs too, never the proposal's.
  if (g.needs_human && !rationale && !priorRationale) {
    refuse('needs_operator_decision', `group ${n} needs your decision with your rationale: edit ${n} kind: ${kind} rationale: <text>`, { groups: [n] })
  }
  if (kind !== undefined && OPERATOR_ONLY_KINDS.has(kind) && !rationale && !priorRationale) refuse('edit_invalid', `${kind} needs your rationale: edit ${n} kind: ${kind} rationale: <text>`)
  if (rationale !== undefined) {
    const problem = textProblem(rationale, 'the rationale')
    if (problem) refuse('text_invalid', problem)
  }
  const prior = review.decisions.get(n!)!
  const decision: Decision = { decision: 'edit' }
  const keptKind = kind ?? (prior.decision === 'edit' ? prior.kind : undefined)
  const keptRationale = rationale ?? (prior.decision === 'edit' ? prior.rationale : undefined)
  if (keptKind !== undefined) decision.kind = keptKind
  if (keptRationale !== undefined) decision.rationale = keptRationale
  review.decisions.set(n!, decision)
  return { command: { verb: 'edit', groups: [n!], fields: { ...(kind !== undefined ? { kind } : {}), ...(rationale !== undefined ? { rationale } : {}) } } }
}

/** The decisions as the tool reports them, in group order. */
export function decisionsOf(review: Review): Array<{ group: number } & Decision> {
  return [...review.decisions.entries()].map(([group, d]) => ({ group, ...d }))
}

/** One operation a closed review decided, before it is checked against the platform. */
export interface ReviewOperation {
  group: number
  exposure_id: string
  op: ProposalOp
  kind?: string
  /** The reason as proposed or as the operator wrote it, without the marker */
  reason?: string
  /** The operator changed the proposal (an edit) */
  edited: boolean
  /** The reason is the operator's own rationale, not the proposal's */
  operator_reason?: boolean
  /** The marker the reason ends with, when the write is not triage's (triage's own otherwise) */
  marker?: string
  modifications?: Modifications
  verified_technique_ids?: string[]
}

/** Appended to every reason a revisit writes: where the change came from, never what the operator asserted. */
export const MARKER_REVISIT = ' — set in a Dethereal revisit; see the triage record'

/** The operation list of a closed review: accepted, edited, reaffirmed and cleared groups, in group then exposure order. */
export function operationsOf(review: Review): ReviewOperation[] {
  const out: ReviewOperation[] = []
  for (const [n, g] of review.groups) {
    const d = review.decisions.get(n)!
    if (d.decision === 'pending' || d.decision === 'skip') continue
    for (const exposure_id of g.exposure_ids) {
      if (d.decision === 'reaffirm' || d.decision === 'clear') {
        out.push({ group: n, exposure_id, op: d.decision, edited: false })
        continue
      }
      const p = g.proposal
      if (p?.op === 'supersede') {
        out.push({ group: n, exposure_id, op: 'supersede', edited: false, modifications: p.modifications, verified_technique_ids: p.verified_technique_ids ?? [] })
        continue
      }
      const edited = d.decision === 'edit'
      const kind = (edited ? d.kind : undefined) ?? p?.kind
      const own = edited && d.rationale !== undefined
      const reason = own ? d.rationale : p?.reason
      const marker = review.mode === 'revisit' ? { marker: MARKER_REVISIT } : {}
      out.push({ group: n, exposure_id, op: 'dispose', edited, operator_reason: own, ...(kind !== undefined ? { kind } : {}), ...(reason !== undefined ? { reason } : {}), ...marker })
    }
  }
  return out
}

/** The text a supersede copy's description carries, naming the exposure it replaced. */
const COPY_NOTE = /\(custom of '([^']*)'\)/

/**
 * A revisit's notes on the USER-created exposures it names that are a supersede's live copy: disposing the copy
 * leaves no live finding, as the original stays superseded. Read from each copy's evidence, when it was read.
 */
export function copyNotes(review: Review): string[] {
  const notes: string[] = []
  for (const [n, g] of review.groups) {
    for (const id of g.exposure_ids) {
      const row = review.seen.get(id)
      const original = row?.created_by === 'USER' ? COPY_NOTE.exec(review.evidence.get(id)?.description ?? '')?.[1] : undefined
      if (original === undefined) continue
      notes.push(`Group ${n}: "${quotable(row!.name)}" is the live copy of "${quotable(original)}"; disposing it leaves neither live.`)
    }
  }
  return notes
}

/** A platform text inside a note's double quotes: shown, cut, a quote or a backslash escaped. */
const quotable = (s: string) => shown(s, 160).replace(/["\\]/g, '\\$&')
