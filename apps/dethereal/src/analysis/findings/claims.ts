/**
 * Claim classes and freshness: whether what a finding was recorded on still holds, in the same words everywhere.
 *
 * In this order, the first that applies:
 * - "evidence removed": an id it rests on is gone from the model;
 * - "analysis engine changed; recheck": a whole-graph claim whose graph contract or module version differs (an engine
 *   fix changes answers on the same structure);
 * - "structure changed; recheck": a whole-graph claim whose `rg1:` fingerprint differs;
 * - "can't tell; recheck": no usable key on this machine, no digests recorded, or (whole-graph) no current
 *   fingerprint to compare;
 * - "can't tell (recorded on another machine)": the digests were made with another machine's key (the finding's
 *   `key_id` is not this machine's); a recheck adopts this machine's key;
 * - "facts changed: <element> <category>": a digest differs. An `exposures` change is reported only for a finding
 *   whose evidence cites exposures (moves 5, 6 and 8);
 * - "unchanged".
 * A finding is never closed by any of these: only the person changes its status.
 */

import type { Freshness } from '../render/findings.js'
import { changedCategories, factKeyId, type ElementFacts } from './facts.js'
import type { ClaimClass, Evidence, FactCategory, ModelFingerprint, RestsOn } from './schema.js'

/** The moves whose claims are about their own elements' facts. */
const LOCAL_MOVES = new Set([5, 6, 8])
/** The moves whose evidence cites exposures. */
const EXPOSURE_MOVES = new Set([5, 6, 8])

/** The move's number: its leading digits; null when it has none. */
export function moveNumber(move: string): number | null {
  const m = /^\s*(\d+)/.exec(move)
  return m ? Number(m[1]) : null
}

/** A finding's claim class: whole-graph if any piece of evidence is; local with no query evidence. An unknown move counts as whole-graph. */
export function claimClassOf(moves: string[]): ClaimClass {
  return moves.some((m) => !LOCAL_MOVES.has(moveNumber(m) ?? -1)) ? 'whole-graph' : 'local'
}

/** Whether a finding's evidence cites exposures, so a change in its exposures is reported. */
export function citesExposures(evidence: Evidence[]): boolean {
  return evidence.some((e) => 'move' in e && EXPOSURE_MOVES.has(moveNumber(e.move) ?? -1))
}

/** The parts of a stored finding freshness reads. */
export interface StoredFinding {
  claim_class: ClaimClass
  evidence: Evidence[]
  rests_on: RestsOn[]
  facts: Record<string, Partial<Record<FactCategory, string>>> | null
  /** The id of the key the digests were made with; absent in entries written before it was recorded. */
  key_id?: string | null
  model_fingerprint: ModelFingerprint | null
}

/** The model as it is now. */
export interface CurrentModel {
  modelId: string
  /** Each rested-on id's facts now; null for an id the model no longer has. */
  facts: ReadonlyMap<string, ElementFacts | null>
  /** The graph fingerprint now; null when it can't be read. */
  fingerprint: ModelFingerprint | null
  /** The digest key; null when this machine has none it can use. */
  key: Buffer | null
}

export function freshnessOf(finding: StoredFinding, now: CurrentModel): Freshness {
  if (finding.rests_on.some((r) => now.facts.get(r.id) === null)) return { state: 'evidence_removed' }
  if (finding.claim_class === 'whole-graph') {
    const was = finding.model_fingerprint
    const is = now.fingerprint
    if (!was || !is) return { state: 'cant_tell' }
    if (was.contract !== is.contract || was.module_version !== is.module_version) return { state: 'engine_changed' }
    if (was.rg1 !== is.rg1) return { state: 'structure_changed' }
  }
  if (!now.key || !finding.facts) return { state: 'cant_tell' }
  // Digests made with another machine's key can't be compared here; without a key id, they are compared as before.
  if (finding.key_id && finding.key_id !== factKeyId(now.key)) return { state: 'other_machine', local: finding.claim_class === 'local' }
  const exposures = citesExposures(finding.evidence)
  const changes: Array<{ element: string; category: string; name?: string }> = []
  for (const rest of finding.rests_on) {
    const facts = now.facts.get(rest.id)
    const stored = finding.facts[rest.id]
    if (!facts) return { state: 'cant_tell' }
    if (!stored) return { state: 'cant_tell' }
    for (const category of changedCategories(now.key, now.modelId, rest.id, stored, facts)) {
      if (category === 'exposures' && !exposures) continue
      changes.push({ element: rest.id, category, ...(facts.name !== undefined ? { name: facts.name } : {}) })
    }
  }
  return changes.length ? { state: 'facts_changed', changes } : { state: 'unchanged' }
}
