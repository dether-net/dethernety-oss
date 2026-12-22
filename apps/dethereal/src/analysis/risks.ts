/**
 * The platform's risk register as the analysis reads it: one model's risks, read at most once per tool call, in one of
 * two states. Every platform Dethereal works with has the register, so a read that fails is never taken as "none".
 *
 * - `read`: the open and the closed risks, newest first (the register answers oldest first), at most `RISK_ROWS_MAX`
 *   of them, the open ones kept first; the counts left out are given, never dropped silently. Each keeps what the read
 *   paths show and an edit later needs: its id, reference, revision, status, treatment, owner and event, and the ids
 *   its evidence anchors on. The open risks' anchor ids not kept (not plain, or past `RISK_ANCHORS_MAX`) are counted.
 * - `not_checked`: any failure, with a fixed one-line reason per error code; the server's message is never shown.
 *   A risk id that is not a plain id reads as not checked too: edits name a risk by its id, so it is kept exact or not
 *   at all.
 *
 * The register's text is written by people on a shared platform, so every event, reference and owner is kept as the
 * analysis shows other text it did not write (`neutral`), and cut.
 */

import type { ApolloClient } from '@apollo/client'
import { DtRiskRegister, RISK_TREATMENTS, RiskRegisterRequestError, type RiskRegisterErrorCode, type RiskRow } from '@dethernety/dt-core'
import { LOGIN_SENTENCE } from '../triage/kg.js'
import { quoted } from '../triage/text.js'
import { cutEnd } from './render/names.js'
import { neutral } from './render/neutral.js'

/** The longest reason a failed register read is given with. */
export const RISK_REASON_MAX = 120

/** The longest event shown beside a reference. */
export const RISK_EVENT_MAX = 80

/** The most risks one read keeps. */
export const RISK_ROWS_MAX = 500

/** The most anchor ids one risk keeps: two for each of the platform's 256 evidence keys. */
export const RISK_ANCHORS_MAX = 512

const REF_MAX = 40
const OWNER_MAX = 120

/** A plain id: 1 to 128 printable ASCII characters, no backtick. Risk and anchor ids are kept only when they match. */
const PLAIN_ID = /^[!-_a-~]{1,128}$/

export interface HeldRisk {
  risk_id: string
  ref_id: string | null
  rev: number
  /** `closed`, or `open` for any other status, so an unknown one is held rather than passed over. */
  status: 'open' | 'closed'
  /** One of the register's treatments, or `unknown` for a value it does not define. */
  treatment: string
  owner: string | null
  event: string | null
  /** The plain ids the risk's evidence anchors on, the model left out: the element, and for an exposure the exposure too. */
  anchor_ids: string[]
  /** Its evidence keys, exactly as stored, each once: what a finding's evidence is matched on. */
  evidence_keys: string[]
  /** How many of its evidence keys the platform judges no longer live: dispositioned, or gone from the model. */
  evidence_live: EvidenceLive
}

/** A risk's evidence that is no longer live, as the register's read judges it. */
export interface EvidenceLive {
  dispositioned: number
  gone: number
}

/** `2 of its evidence dispositioned, 1 gone`; empty when all of it is live (or the platform doesn't judge it). */
export function evidenceLiveWords(live: EvidenceLive): string {
  const { dispositioned: d, gone: g } = live
  if (d && g) return `${d} of its evidence dispositioned, ${g} gone`
  if (d) return `${d} of its evidence dispositioned`
  return g ? `${g} of its evidence gone` : ''
}

/** Each evidence key once, as stored; and the count of those no longer live. */
function evidenceOf(row: RiskRow): { keys: string[]; live: EvidenceLive } {
  const keys = new Set<string>()
  const live = { dispositioned: 0, gone: 0 }
  for (const e of row.evidence) {
    if (typeof e.evidenceKey !== 'string' || keys.has(e.evidenceKey)) continue
    keys.add(e.evidenceKey)
    const state = (e.live as { state?: unknown } | undefined)?.state
    if (state === 'dispositioned') live.dispositioned++
    else if (state === 'gone') live.gone++
  }
  return { keys: [...keys], live }
}

export type RiskRead =
  | {
      state: 'read'
      open: HeldRisk[]
      closed: HeldRisk[]
      left_out: { open: number; closed: number }
      /** The kept open risks' anchor ids that were not kept: a risk may anchor on more than it is matched on */
      anchors_dropped: number
      /**
       * When the read was asked for recorded ids: those of them the register holds, found among every row it answered,
       * open or closed, so a risk the bounded lists leave out is never taken as gone.
       */
      recorded?: ReadonlyMap<string, HeldRisk>
    }
  | { state: 'not_checked'; reason: string }

/** One model's register rows, as `DtRiskRegister.read` answers them. */
export type RegisterRead = (modelId: string) => Promise<RiskRow[]>

/** The register read over the session's client. */
export function registerReadOf(client: ApolloClient): RegisterRead {
  const register = new DtRiskRegister(client)
  return (modelId) => register.read(modelId)
}

const shownOrNull = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' ? cutEnd(neutral(value.trim()), max) : null

/** A row as the read keeps it, with the count of its anchor ids not kept (not plain, or past the cap). */
function heldOf(row: RiskRow): { risk: HeldRisk; dropped: number } {
  const anchors = new Set<string>()
  let dropped = 0
  for (const e of row.evidence) {
    for (const id of e.anchorIds) {
      if (typeof id !== 'string' || !PLAIN_ID.test(id)) dropped++
      else if (anchors.has(id)) continue
      else if (anchors.size < RISK_ANCHORS_MAX) anchors.add(id)
      else dropped++
    }
  }
  const evidence = evidenceOf(row)
  const risk: HeldRisk = {
    evidence_keys: evidence.keys,
    evidence_live: evidence.live,
    risk_id: row.riskId,
    ref_id: shownOrNull(row.refId, REF_MAX),
    rev: row.rev,
    status: row.status === 'closed' ? 'closed' : 'open',
    treatment: (RISK_TREATMENTS as readonly string[]).includes(row.treatment) ? row.treatment : 'unknown',
    owner: shownOrNull(row.owner, OWNER_MAX),
    event: shownOrNull(row.eventText, RISK_EVENT_MAX),
    anchor_ids: [...anchors],
  }
  return { risk, dropped }
}

const REFUSED = 'the platform refused the read'

/** The reason given for each code a register read can fail with; the server's own message is never shown. */
const READ_FAILURES: Record<Exclude<RiskRegisterErrorCode, 'BAD_ANSWER'>, string> = {
  UNAUTHENTICATED: LOGIN_SENTENCE,
  FORBIDDEN: "your account may not read this model's risks",
  NETWORK: 'NETWORK: the platform could not be reached',
  UNKNOWN: `UNKNOWN: ${REFUSED} without a reason the register knows`,
  GRAPHQL_VALIDATION_FAILED: 'GRAPHQL_VALIDATION_FAILED: the platform did not take the register read',
  RISK_INPUT_INVALID: `RISK_INPUT_INVALID: ${REFUSED} as invalid`,
  RISK_EVIDENCE_UNJUDGED: `RISK_EVIDENCE_UNJUDGED: ${REFUSED}`,
  RISK_EVIDENCE_REFUSED: `RISK_EVIDENCE_REFUSED: ${REFUSED}`,
  RISK_ANCHOR_NOT_FOUND: `RISK_ANCHOR_NOT_FOUND: ${REFUSED}`,
  RISK_REFID_COLLISION: `RISK_REFID_COLLISION: ${REFUSED}`,
}

const UNEXPECTED = 'the risk register read failed with an unexpected error'
const BAD_RISK_ID = 'BAD_ANSWER: the register answered a risk id that is not a plain id'

/**
 * Why a register read failed, as one fixed line per error code. A malformed answer keeps the client's own words (they
 * name what was malformed, never the server's text); anything that is not a register error reads as unexpected.
 */
export function riskFailureReason(error: unknown): string {
  if (!(error instanceof RiskRegisterRequestError)) return UNEXPECTED
  if (error.code === 'BAD_ANSWER') return cutEnd(neutral(`BAD_ANSWER: ${error.message}`).replace(/\s+/g, ' ').trim(), RISK_REASON_MAX)
  return Object.hasOwn(READ_FAILURES, error.code) ? READ_FAILURES[error.code as keyof typeof READ_FAILURES] : UNEXPECTED
}

/** A read asked for recorded ids: when it read, `recorded` is always there. */
export type RiskReadWithRecorded =
  | (Extract<RiskRead, { state: 'read' }> & { recorded: ReadonlyMap<string, HeldRisk> })
  | Extract<RiskRead, { state: 'not_checked' }>

/** The model's risks, read or not checked; never throws. `recorded`: ids to find among every row, whatever the bound. */
export async function readRisks(read: RegisterRead, modelId: string): Promise<RiskRead>
export async function readRisks(read: RegisterRead, modelId: string, recorded: ReadonlySet<string>): Promise<RiskReadWithRecorded>
export async function readRisks(read: RegisterRead, modelId: string, recorded?: ReadonlySet<string>): Promise<RiskRead> {
  let rows: RiskRow[]
  try {
    rows = await read(modelId)
  } catch (err) {
    return { state: 'not_checked', reason: riskFailureReason(err) }
  }
  if (!rows.every((r) => typeof r.riskId === 'string' && PLAIN_ID.test(r.riskId))) return { state: 'not_checked', reason: BAD_RISK_ID }
  const held = rows.map(heldOf).reverse()
  const open = held.filter((r) => r.risk.status === 'open')
  const closed = held.filter((r) => r.risk.status === 'closed')
  const keptOpen = open.slice(0, RISK_ROWS_MAX)
  const keptClosed = closed.slice(0, RISK_ROWS_MAX - keptOpen.length)
  return {
    state: 'read',
    open: keptOpen.map((r) => r.risk),
    closed: keptClosed.map((r) => r.risk),
    left_out: { open: open.length - keptOpen.length, closed: closed.length - keptClosed.length },
    anchors_dropped: keptOpen.reduce((n, r) => n + r.dropped, 0),
    ...(recorded ? { recorded: new Map(held.filter((r) => recorded.has(r.risk.risk_id)).map((r) => [r.risk.risk_id, r.risk])) } : {}),
  }
}

/**
 * A risk as the write checks read it: what an edit checks, binds and shows. Its text is kept as stored, for the
 * comparisons; whatever shows it goes through `neutral`.
 */
export interface WriteRisk {
  risk_id: string
  model_name: string | null
  ref_id: string | null
  rev: number
  /** As `HeldRisk`: `closed`, or `open` for any other status. */
  status: 'open' | 'closed'
  /** As `HeldRisk`: one of the register's treatments, or `unknown`. */
  treatment: string
  treatment_plan: string | null
  treatment_due: string | null
  owner: string | null
  event: string | null
  anchor_ids: string[]
  /** The evidence ids of this risk that were not kept: not plain, or past the cap */
  anchors_dropped: number
  /** Its evidence keys, exactly as stored, each once: what it lacks is matched on these */
  evidence_keys: string[]
  /** As `HeldRisk`: its evidence no longer live */
  evidence_live: EvidenceLive
  /** Its statement's cause and impact, as stored */
  cause: string | null
  impact: string | null
}

/** The whole register of one model, for a write: every row, or not checked. */
export type WholeRead =
  | { state: 'read'; risks: ReadonlyMap<string, WriteRisk>; anchors_dropped: number }
  | { state: 'not_checked'; reason: string }

const storedOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const OTHER_MODEL = 'BAD_ANSWER: the register answered a risk of another model'

/**
 * The model's register as a write checks it: the same read and the same row checks as `readRisks`, every row kept,
 * open and closed, with no bound. A row the register says is another model's makes the read not checked: a write is
 * authorized by the risk id alone, so no id is taken as this model's unless the register says it is. Never throws.
 */
export async function readWholeRegister(read: RegisterRead, modelId: string): Promise<WholeRead> {
  let rows: RiskRow[]
  try {
    rows = await read(modelId)
  } catch (err) {
    return { state: 'not_checked', reason: riskFailureReason(err) }
  }
  if (!rows.every((r) => typeof r.riskId === 'string' && PLAIN_ID.test(r.riskId))) return { state: 'not_checked', reason: BAD_RISK_ID }
  if (!rows.every((r) => r.modelId === modelId)) return { state: 'not_checked', reason: OTHER_MODEL }
  const risks = new Map<string, WriteRisk>()
  let dropped = 0
  for (const row of rows) {
    const { risk, dropped: d } = heldOf(row)
    if (risk.status === 'open') dropped += d
    risks.set(row.riskId, {
      risk_id: row.riskId,
      model_name: storedOrNull(row.modelName),
      ref_id: storedOrNull(row.refId),
      rev: row.rev,
      status: risk.status,
      treatment: risk.treatment,
      treatment_plan: storedOrNull(row.treatmentPlan),
      treatment_due: storedOrNull(row.treatmentDue),
      owner: storedOrNull(row.owner),
      event: storedOrNull(row.eventText),
      anchor_ids: risk.anchor_ids,
      anchors_dropped: d,
      evidence_keys: risk.evidence_keys,
      evidence_live: risk.evidence_live,
      cause: storedOrNull(row.causeText),
      impact: storedOrNull(row.impactText),
    })
  }
  return { state: 'read', risks, anchors_dropped: dropped }
}

/** The register read at most once per model: one instance serves one tool call. */
export function riskReader(read: RegisterRead): (modelId: string) => Promise<RiskRead> {
  const held = new Map<string, Promise<RiskRead>>()
  return (modelId) => {
    let p = held.get(modelId)
    if (!p) {
      p = readRisks(read, modelId)
      held.set(modelId, p)
    }
    return p
  }
}

/** The open risks whose evidence anchors on `id`, or on any of `ids`, newest first. */
export function risksNaming(read: Extract<RiskRead, { state: 'read' }>, ids: string | readonly string[]): HeldRisk[] {
  const on = new Set(typeof ids === 'string' ? [ids] : ids)
  return read.open.filter((r) => r.anchor_ids.some((a) => on.has(a)))
}

/**
 * A risk as the lines show it: its reference (its id when it has none) and its event in brackets, cut to `eventMax`,
 * each quoted, so neither can read as the list around it. Neutral again, so a record built elsewhere is shown as
 * safely as a read one.
 */
export function shortRisk(risk: HeldRisk, eventMax = RISK_EVENT_MAX): string {
  const ref = cutEnd(neutral(risk.ref_id ?? risk.risk_id), REF_MAX)
  return `${quoted(ref)} (${risk.event ? quoted(cutEnd(neutral(risk.event), eventMax)) : 'no event text'})`
}

/** The most risks an element's line names, and its data lists; the rest are counted. */
export const RISKS_NAMED = 3

/** The event beside each risk an element's line names: shorter than a lone risk's, so three wrap less. */
const LISTED_EVENT_MAX = 60

/** A risk's reference (its id when it has none) and its event, neutral again and cut, for an answer's data. */
export function riskRefOf(risk: HeldRisk): { risk_id: string; ref_id: string; event: string | null } {
  return { risk_id: risk.risk_id, ref_id: cutEnd(neutral(risk.ref_id ?? risk.risk_id), REF_MAX), event: risk.event === null ? null : cutEnd(neutral(risk.event), LISTED_EVENT_MAX) }
}

/**
 * `"<ref>", "<ref>", "<ref>" and 2 more`: the references of the first `max` risks, each in double quotes (a quote or
 * backslash in it escaped), so a reference can never read as the sentence around it; the rest counted.
 */
export function refList(risks: readonly HeldRisk[], max = RISKS_NAMED): string {
  const more = risks.length - max
  return `${risks.slice(0, max).map((r) => quoted(riskRefOf(r).ref_id)).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/**
 * `"<ref>" ("<event>"), "<ref>" ("<event>"; 1 of its evidence gone), and 2 more`: the first `max` risks named, the
 * rest counted, each reference and event in double quotes, so neither can read as the list around it, and what of its
 * evidence is no longer live.
 */
export function quotedRiskList(risks: readonly HeldRisk[], max = RISKS_NAMED): string {
  const more = risks.length - max
  const shown = risks.slice(0, max).map((r) => {
    const { ref_id, event } = riskRefOf(r)
    const live = evidenceLiveWords(r.evidence_live)
    return `${quoted(ref_id)} (${event === null ? 'no event text' : quoted(event)}${live ? `; ${live}` : ''})`
  })
  return `${shown.join(', ')}${more > 0 ? `, and ${more} more` : ''}`
}

/** The most of the model's elements one risk's data names; the rest are counted. */
export const RISK_ELEMENTS_LISTED = 10

/** The widest an element's name is in a risk's data. */
const ELEMENT_NAME_MAX = 60

/** The model's elements by id, as a read path has them: an id it lacks, or holds as null, is not one of them. */
export type ElementNames = ReadonlyMap<string, { name?: string } | null>

/**
 * One risk as an answer's data carries it, with the model's elements it anchors on, their names neutral and cut (null
 * when the read gave none), at most `RISK_ELEMENTS_LISTED` with the rest counted. Null elements: the model wasn't read,
 * or its elements' names couldn't be read; never "anchors on none".
 */
export interface RiskData {
  risk_id: string
  ref_id: string | null
  rev: number
  status: 'open' | 'closed'
  treatment: string
  owner: string | null
  event: string | null
  elements: Array<{ id: string; name: string | null }> | null
  more_elements: number
}

export function riskData(risk: HeldRisk, elements: ElementNames | null): RiskData {
  const { anchor_ids: anchors, evidence_keys: _keys, evidence_live: _live, ...kept } = risk
  const known = elements
    ? anchors.flatMap((id) => {
        const e = elements.get(id)
        return e ? [{ id, name: e.name === undefined ? null : cutEnd(neutral(e.name), ELEMENT_NAME_MAX) }] : []
      })
    : null
  return { ...kept, elements: known && known.slice(0, RISK_ELEMENTS_LISTED), more_elements: known ? Math.max(0, known.length - RISK_ELEMENTS_LISTED) : 0 }
}

/** How the register read went, as an answer's data says it beside the risks it lists. */
export type RiskStatus = { state: 'read'; open_left_out: number } | { state: 'not_checked'; reason: string }

export function riskStatus(read: RiskRead): RiskStatus {
  return read.state === 'read' ? { state: 'read', open_left_out: read.left_out.open } : { state: 'not_checked', reason: read.reason }
}

/** The open risks on `id`, or on any of `ids`, when the register was read; none otherwise (the state line says why). */
export function openRisksOn(read: RiskRead, ids: string | readonly string[]): HeldRisk[] {
  return read.state === 'read' ? risksNaming(read, ids) : []
}

/** An element's open risks as an answer's data carries them: the first `RISKS_NAMED`, the rest counted. */
export interface OpenRisksData {
  risks: RiskData[]
  more: number
}

/** The open risks on `id`, or any of `ids`, for an answer's data; null when the register was not read, never none. */
export function openRisksData(read: RiskRead, ids: string | readonly string[], elements: ElementNames | null): OpenRisksData | null {
  if (read.state !== 'read') return null
  const on = risksNaming(read, ids)
  return { risks: on.slice(0, RISKS_NAMED).map((r) => riskData(r, elements)), more: Math.max(0, on.length - RISKS_NAMED) }
}

/**
 * The line an answer ends with when the register gave no full read: not checked with why, or the open risks a bounded
 * read left out. None for a full read.
 */
export function riskStateLines(read: RiskRead): string[] {
  if (read.state === 'not_checked') return [`Risks: not checked (${cutEnd(neutral(read.reason), RISK_REASON_MAX)})`]
  return read.left_out.open ? [leftOutLine(read.left_out.open)] : []
}

/** The open risks a bounded read left out, in the words every answer uses. */
export function leftOutLine(count: number): string {
  return `Risks: ${count} more open risks were not read; the lists may be short`
}
