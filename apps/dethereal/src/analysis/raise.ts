/**
 * Raising a risk from a finding: the evidence keys the platform takes for it, the seed the risk is created with, the
 * open risks already on its elements, the provenance note, the judgement words, and the reference a finding records.
 * Pure: the tool reads the platform and the findings file.
 *
 * - The keys are the platform's native ones: `element:<id>` for each id the finding rests on, and
 *   `exposure:<elementId>:<exposureId>` for each live exposure it names, filed under the element the model-wide
 *   exposure read files it under. A disposed exposure is not linked (a superseded one names its live copy, which is
 *   not linked either); an exposure the model no longer has, and an id the key grammar can't take, are not evidence.
 * - An `exposure` finding is seeded with its first live exposure; any other with its first element.
 * - One risk takes at most 256 keys; the rest are listed, never sent.
 */
import { RISK_CAPS, type ModelExposureList, type ModelExposureRow, type RiskImpact, type RiskLikelihood, type RiskTreatment } from '@dethernety/dt-core'
import { indexExposures, isLive } from './dossier/exposures.js'
import type { WriteRisk } from './risks.js'
import { cutEnd } from './render/names.js'
import { neutral } from './render/neutral.js'
import { quoted } from '../triage/text.js'
import { recordedRefOk } from './findings/schema.js'

/**
 * An id the platform's native evidence keys take, and the lines can show as it is: 1 to 100 characters, no `:`, no
 * `>`, no control, format or line-separator character.
 */
const KEY_ID = /^[^:>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,100}$/u

/** The text a supersede copy's description carries, naming the exposure it replaced. */
const COPY_NOTE = /\(custom of '([^']*)'\)/

const NAME_MAX = 60

export type EvidenceOrigin = 'element' | 'exposure'

export interface EvidenceKey {
  key: string
  kind: EvidenceOrigin
  /** The element's id, or the exposure's */
  id: string
  /** The ids the platform anchors the key on: the element, and for an exposure the exposure too */
  anchors: string[]
  /** How the lines show it */
  label: string
}

export interface NotLinked {
  key: string
  label: string
  why: string
}

export interface NotEvidence {
  id: string
  why: string
}

export interface RaiseEvidence {
  seed: EvidenceKey
  origin: EvidenceOrigin
  /** The keys linked after the create, in order, within the cap */
  rest: EvidenceKey[]
  /** The keys past the cap of a new risk: listed in `notLinked` too, and still checked for overlap */
  overCap: EvidenceKey[]
  notLinked: NotLinked[]
  notEvidence: NotEvidence[]
}

/** What the keys are made from: the finding's category, what it rests on, and the exposures it names. */
export interface RaisedFinding {
  category: string
  rests_on: ReadonlyArray<{ id: string }>
  exposure_ids?: readonly string[]
}

const NOT_ON_MODEL = 'not on the platform model now'
const NOT_A_KEY = "an id the platform's evidence keys can't take"
export const OVER_CAP = `over the ${RISK_CAPS.evidenceKeys} evidence keys one risk takes`

const named = (name: string | null | undefined, id: string) => quoted(cutEnd(neutral(name ?? id), NAME_MAX))

/**
 * The finding's evidence as keys, its seed, and what is not linked or not evidence; null when it has no key at all.
 * `elementName` names an element as the lines show it.
 */
export function raiseEvidence(finding: RaisedFinding, list: ModelExposureList, elementName: (id: string) => string | null): RaiseEvidence | null {
  const index = indexExposures(list)
  const notLinked: NotLinked[] = []
  const notEvidence: NotEvidence[] = []
  const elements: EvidenceKey[] = []
  const exposures: EvidenceKey[] = []
  for (const id of new Set(finding.rests_on.map((r) => r.id))) {
    if (!KEY_ID.test(id)) {
      notEvidence.push({ id, why: NOT_A_KEY })
      continue
    }
    elements.push({ key: `element:${id}`, kind: 'element', id, anchors: [id], label: `element ${named(elementName(id), id)} [${id}]` })
  }
  for (const id of new Set(finding.exposure_ids ?? [])) {
    const row = index.byId.get(id)
    if (!KEY_ID.test(id) || (row && !KEY_ID.test(row.element.id))) {
      notEvidence.push({ id, why: NOT_A_KEY })
      continue
    }
    if (!row) {
      notEvidence.push({ id, why: NOT_ON_MODEL })
      continue
    }
    const elementId = row.element.id
    const key = `exposure:${elementId}:${id}`
    if (!isLive(row)) {
      notLinked.push({ key, label: `exposure ${named(row.name, id)}`, why: disposedWhy(row, index.byElement.get(elementId) ?? []) })
      continue
    }
    exposures.push({ key, kind: 'exposure', id, anchors: [elementId, id], label: `exposure ${named(row.name, id)} on ${named(row.element.name, elementId)} [${id}]` })
  }
  const seed = (finding.category === 'exposure' ? exposures[0] : undefined) ?? elements[0] ?? exposures[0]
  if (!seed) return null
  const rest = [...elements, ...exposures].filter((k) => k !== seed)
  const room = RISK_CAPS.evidenceKeys - 1
  const overCap = rest.slice(room)
  return { seed, origin: seed.kind, rest: rest.slice(0, room), overCap, notLinked: [...notLinked, ...overCap.map((k) => ({ key: k.key, label: k.label, why: OVER_CAP }))], notEvidence }
}

/** Why a disposed exposure is not linked: its disposition, and for a superseded one the live copy that replaced it. */
function disposedWhy(row: ModelExposureRow, onElement: readonly ModelExposureRow[]): string {
  if (row.dispositionKind === 'SUPERSEDED') {
    const copy = onElement.find((r) => r.createdBy === 'USER' && isLive(r) && COPY_NOTE.exec(r.description ?? '')?.[1] === row.name)
    if (copy) return `superseded by ${named(copy.name, copy.id)}, which is not linked`
  }
  return `disposed ${row.dispositionKind ?? 'without a kind'}`
}

/** Every key a new risk would carry, the seed first. */
export const keysOf = (e: RaiseEvidence): EvidenceKey[] => [e.seed, ...e.rest]

/** Every key of the finding, the ones past a new risk's cap included. */
export const allKeysOf = (e: RaiseEvidence): EvidenceKey[] => [e.seed, ...e.rest, ...e.overCap]

/**
 * The open risks on the finding's elements: those whose evidence anchors on any id its keys anchor on, in the
 * register's order. Matched on anchors, not keys, so a risk on an element through one of its exposures counts: the
 * duplicate check errs towards asking.
 */
export function overlapping(risks: Iterable<WriteRisk>, keys: readonly EvidenceKey[]): WriteRisk[] {
  return [...risks].filter((r) => r.status === 'open' && keysOn(r, keys).length > 0)
}

/** The keys whose anchors the risk's evidence anchors on, whatever its status. */
export function keysOn(risk: WriteRisk, keys: readonly EvidenceKey[]): EvidenceKey[] {
  const anchored = new Set(risk.anchor_ids)
  return keys.filter((k) => k.anchors.some((a) => anchored.has(a)))
}

/** The keys the risk's evidence does not carry, matched on the key itself: an exposure on an element is not the element. */
export const missingFrom = (risk: Pick<WriteRisk, 'evidence_keys'>, keys: readonly EvidenceKey[]): EvidenceKey[] =>
  keys.filter((k) => !risk.evidence_keys.includes(k.key))

/** The keys the risk's evidence carries, matched on the key itself. */
export const carriedBy = (risk: Pick<WriteRisk, 'evidence_keys'>, keys: readonly EvidenceKey[]): EvidenceKey[] =>
  keys.filter((k) => risk.evidence_keys.includes(k.key))

/**
 * How much of a finding's own evidence a recorded risk carries, from the finding's ids alone (no exposure read):
 * an element as `element:<id>`, an exposure as `exposure:<any element>:<id>`, each matched exactly. `missing`: its
 * ids the risk carries no key for; `onNone`: the risk anchors on none of them.
 */
export function coverageOf(finding: RaisedFinding, risk: { evidence_keys: readonly string[]; anchor_ids: readonly string[] }): { missing: number; onNone: boolean } {
  const elements = [...new Set(finding.rests_on.map((r) => r.id))]
  const exposures = [...new Set(finding.exposure_ids ?? [])]
  const keys = new Set(risk.evidence_keys)
  const exposureIds = new Set(risk.evidence_keys.flatMap((k) => {
    const parts = k.split(':')
    return parts.length === 3 && parts[0] === 'exposure' ? [parts[2]!] : []
  }))
  const missing = elements.filter((id) => !keys.has(`element:${id}`)).length + exposures.filter((id) => !exposureIds.has(id)).length
  const ids = new Set([...elements, ...exposures])
  return { missing, onNone: !risk.anchor_ids.some((a) => ids.has(a)) }
}

/** What linking the finding's missing keys to a risk would do: the keys within the risk's room, and the rest. */
export interface LinkPlan {
  keys: EvidenceKey[]
  notLinked: NotLinked[]
}

/** The finding's keys `risk` lacks, within the room its cap leaves; the disposed and gone are listed as before. */
export function linkPlan(e: RaiseEvidence, risk: WriteRisk): LinkPlan {
  const missing = missingFrom(risk, allKeysOf(e))
  const room = Math.max(0, RISK_CAPS.evidenceKeys - risk.evidence_keys.length)
  return {
    keys: missing.slice(0, room),
    notLinked: [...e.notLinked.filter((n) => n.why !== OVER_CAP), ...missing.slice(room).map((k) => ({ key: k.key, label: k.label, why: OVER_CAP }))],
  }
}

/** The longest provenance note: the line check every text passes caps it, below the platform's 2000. */
export const NOTE_MAX = 1800
const TITLE_MAX = 120
const NOTE_TAIL = ' Statement drafted in a Dethereal session, where an AI assistant may have proposed it, and confirmed by the person.'

const oneLine = (text: string) => neutral(text).replace(/\s+/g, ' ').trim()

/** Whether a finding's own text can go into the note as it is: one line, nothing invisible in it. */
export const findingTextOk = (text: string): boolean => !/[\r\n\p{Zl}\p{Zp}\p{Cc}\p{Cf}]/u.test(text)

/** The note a raised risk carries: the finding it came from, its title and claim, the claim cut so the note fits. */
export function provenanceNote(findingId: string, title: string, claim: string): string {
  const head = `From Dethereal finding ${findingId} (${cutEnd(oneLine(title), TITLE_MAX)}): `
  return `${head}${cutEnd(oneLine(claim), NOTE_MAX - head.length - NOTE_TAIL.length)}${NOTE_TAIL}`
}

/** The reference a finding records: the register's, neutral and cut so the findings file takes it; else the risk's id. */
export function recordedRef(refId: string | null, riskId: string): string {
  const ref = refId === null ? '' : cutEnd(neutral(refId).replace(/\s+/g, ' ').trim(), RISK_CAPS.refId)
  return ref && recordedRefOk(ref) ? ref : riskId
}

/** The judgement words the person may give, as the platform's web UI shows them, and the values they stand for. */
export const LIKELIHOOD_WORDS: Readonly<Record<string, RiskLikelihood>> = { Rare: 'RARE', Possible: 'POSSIBLE', Likely: 'LIKELY', 'Almost certain': 'ALMOST_CERTAIN' }
export const IMPACT_WORDS: Readonly<Record<string, RiskImpact>> = { Low: 'LOW', Medium: 'MEDIUM', High: 'HIGH', Critical: 'CRITICAL' }
export const TREATMENT_WORDS: Readonly<Record<string, RiskTreatment>> = { Undecided: 'undecided', Accept: 'accept', Mitigate: 'mitigate', Transfer: 'transfer', Avoid: 'avoid' }

/** The word given, matched exactly but for case and spacing: its display word and value; null for any other. */
export function wordOf<T>(words: Readonly<Record<string, T>>, given: string): { word: string; value: T } | null {
  const want = given.trim().replace(/\s+/g, ' ').toLowerCase()
  const word = Object.keys(words).find((w) => w.toLowerCase() === want)
  return word === undefined ? null : { word, value: words[word]! }
}

/** A real calendar date, YYYY-MM-DD. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const [y, m, d] = text.split('-').map(Number) as [number, number, number]
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}
