/**
 * A finding entry's closed key set. Any other key, in a written entry or in a file edited by hand, is refused: a
 * finding holds the server's record of its evidence and the person's words, and no field a knowledge-graph dump
 * could hide in.
 *
 * The server fills `category` from the agent's proposal and everything from `evidence` to `techniques` itself; the
 * agent supplies only `title`, `claim`, `recommendation`, `note` and `owner`. `severity` is the person's alone. `risk`
 * is written only when a risk is raised from the finding; an older Dethereal refuses an entry holding it, as any key
 * outside its set.
 */

import { isMap, isScalar, isSeq, type YAMLMap } from 'yaml'
import type { EntryCheck } from './document.js'
import { replyProblem } from '../../utils/settlement.js'

export const CATEGORIES = ['route', 'choke-point', 'control-gap', 'monitoring-gap', 'weak-crossing', 'exposure', 'anti-pattern', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

export const STATUSES = ['open', 'agreed', 'addressed', 'withdrawn'] as const
export type Status = (typeof STATUSES)[number]

/** local: about its own elements' facts (moves 5, 6, 8); whole-graph: about the structure (moves 1, 2, 3, 4, 7). */
export const CLAIM_CLASSES = ['local', 'whole-graph'] as const
export type ClaimClass = (typeof CLAIM_CLASSES)[number]

/** The fixed fact categories, recorded for every id a finding rests on. */
export const FACT_CATEGORIES = ['structure', 'controls', 'monitoring', 'encryption_authentication', 'exposures'] as const
export type FactCategory = (typeof FACT_CATEGORIES)[number]

/** What a finding rests on: an element, a boundary, or an edge (a declared flow or an inferred one). */
export const REST_KINDS = ['element', 'boundary', 'flow', 'inferred'] as const
export type RestKind = (typeof REST_KINDS)[number]

/** The text fields and their bounds, in characters. */
export const TEXT_FIELDS = { title: 120, claim: 1000, recommendation: 1000, note: 1000, owner: 120 } as const
export type TextField = keyof typeof TEXT_FIELDS

/**
 * One piece of evidence: a query result the server held, or the elements the person named. `index` names the route,
 * row or target cited, `target` a routes answer's target; `found` is what the cited part said, so a recheck can
 * compare the answer to the same question now (`recheck.ts`).
 */
export type Evidence =
  | { tool: string; action: string; move: string; params: unknown; index?: number; target?: number; found?: unknown }
  | { named_elements: string[] }

export interface RestsOn {
  id: string
  kind: RestKind
}

export interface ModelFingerprint {
  rg1: string
  contract: number | null
  module_version: string | null
}

/** An entry as `add` writes it. */
export interface FindingEntry {
  title: string
  category: Category
  claim: string
  claim_class: ClaimClass
  evidence: Evidence[]
  rests_on: RestsOn[]
  /** Per rested-on id and category, a keyed digest; null when this machine had no usable key. */
  facts: Record<string, Record<FactCategory, string>> | null
  /** The id of the key the digests were made with (`factKeyId`); absent with no digests, and in older entries. */
  key_id?: string
  model_fingerprint: ModelFingerprint | null
  exposure_ids: string[]
  techniques: string[]
  status: Status
  recommendation?: string
  note?: string
  owner?: string
  severity?: string
  /** The platform risk raised from this finding; written by the raise only, never from tool input. */
  risk?: RecordedRisk
  created: string
  updated: string
}

/** A risk a finding raised: the platform's id for it, and its reference when it was recorded. */
export interface RecordedRisk {
  id: string
  ref_id: string
}

/** The id the platform mints for a risk: a UUID, lower case. */
export const RISK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The longest reference the platform gives a risk. */
export const RISK_REF_MAX = 40

/** Every key an entry may hold. */
export const ENTRY_KEYS = new Set<string>([
  'id', 'title', 'category', 'claim', 'claim_class', 'evidence', 'rests_on', 'facts', 'key_id', 'model_fingerprint',
  'exposure_ids', 'techniques', 'severity', 'status', 'recommendation', 'note', 'owner', 'risk', 'created', 'updated',
])

/** A recorded reference: one non-blank line of at most `RISK_REF_MAX` characters, nothing invisible in it. */
export function recordedRefOk(v: unknown): boolean {
  return isString(v) && v.length <= RISK_REF_MAX && !/[\r\n]/.test(v) && replyProblem(v) === null
}
const REQUIRED = ['title', 'category', 'claim', 'claim_class', 'evidence', 'rests_on', 'status', 'created', 'updated']
const EVIDENCE_KEYS = new Set(['tool', 'action', 'move', 'params', 'index', 'target', 'found', 'named_elements'])
const FINGERPRINT_KEYS = new Set(['rg1', 'contract', 'module_version'])
const DIGEST = /^[0-9a-f]{32}$/
const KEY_ID = /^[0-9a-f]{16}$/

const keyOf = (k: unknown): string | null => (isScalar(k) && typeof k.value === 'string' ? k.value : null)
const isString = (v: unknown): v is string => typeof v === 'string'
const oneOf = (v: unknown, set: readonly string[]) => isString(v) && set.includes(v)

/**
 * The entry check for `FindingsDocument.parse`: a code for the first thing wrong, or null. Codes only, never the
 * text found, since the file may come from a cloned repository.
 */
export const findingEntryCheck: EntryCheck = (entry: YAMLMap) => {
  for (const pair of entry.items) {
    const key = keyOf(pair.key)
    if (key === null || !ENTRY_KEYS.has(key)) return 'unknown_key'
  }
  for (const key of REQUIRED) if (!entry.has(key)) return `missing_${key}`
  for (const key of Object.keys(TEXT_FIELDS) as TextField[]) {
    if (entry.has(key) && !isString(entry.get(key))) return `bad_${key}`
  }
  if (entry.has('severity') && !isString(entry.get('severity'))) return 'bad_severity'
  if (!oneOf(entry.get('category'), CATEGORIES)) return 'bad_category'
  if (!oneOf(entry.get('status'), STATUSES)) return 'bad_status'
  if (!oneOf(entry.get('claim_class'), CLAIM_CLASSES)) return 'bad_claim_class'
  if (!isString(entry.get('created')) || !isString(entry.get('updated'))) return 'bad_date'

  const evidence = entry.get('evidence', true)
  if (!isSeq(evidence) || evidence.items.length === 0) return 'bad_evidence'
  for (const item of evidence.items) {
    if (!isMap(item) || !item.items.every((p) => EVIDENCE_KEYS.has(keyOf(p.key) ?? ''))) return 'bad_evidence'
  }
  const rests = entry.get('rests_on', true)
  if (!isSeq(rests)) return 'bad_rests_on'
  for (const item of rests.items) {
    if (!isMap(item) || item.items.length !== 2 || !isString(item.get('id')) || !oneOf(item.get('kind'), REST_KINDS)) return 'bad_rests_on'
  }
  const facts = entry.get('facts', true)
  if (facts !== undefined && !(isScalar(facts) && facts.value === null)) {
    if (!isMap(facts)) return 'bad_facts'
    for (const perId of facts.items) {
      const categories = perId.value
      if (keyOf(perId.key) === null || !isMap(categories)) return 'bad_facts'
      for (const c of categories.items) {
        if (!oneOf(keyOf(c.key), FACT_CATEGORIES) || !isScalar(c.value) || !DIGEST.test(String(c.value.value))) return 'bad_facts'
      }
    }
  }
  const keyId = entry.get('key_id', true)
  if (keyId !== undefined && !(isScalar(keyId) && (keyId.value === null || (isString(keyId.value) && KEY_ID.test(keyId.value))))) return 'bad_key_id'
  const fingerprint = entry.get('model_fingerprint', true)
  if (fingerprint !== undefined && !(isScalar(fingerprint) && fingerprint.value === null)) {
    if (!isMap(fingerprint) || !fingerprint.items.every((p) => FINGERPRINT_KEYS.has(keyOf(p.key) ?? ''))) return 'bad_model_fingerprint'
  }
  for (const key of ['exposure_ids', 'techniques']) {
    const list = entry.get(key, true)
    if (list !== undefined && (!isSeq(list) || !list.items.every((i) => isScalar(i) && isString(i.value)))) return `bad_${key}`
  }
  const risk = entry.get('risk', true)
  if (risk !== undefined) {
    if (!isMap(risk)) return 'bad_risk'
    const keys = risk.items.map((p) => keyOf(p.key))
    const id = risk.get('id')
    if (keys.length !== 2 || !keys.includes('id') || !keys.includes('ref_id') || !isString(id) || !RISK_ID.test(id) || !recordedRefOk(risk.get('ref_id'))) return 'bad_risk'
  }
  return null
}
