/**
 * What the findings tool reads from outside the findings store: the seam to the dossier's element facts and to the
 * graph's fingerprint. The platform's implementation is `createFindingSources` in `dossier/sources.ts`; tests pass
 * their own. Nothing here reads the platform.
 */

import type { HeldResult } from '../refs.js'
import type { ElementFacts } from './facts.js'
import type { ModelFingerprint, RestsOn } from './schema.js'

/** What one held query result rests on, read from the result's own shape. */
export interface ResultEvidence {
  restsOn: RestsOn[]
  exposureIds: string[]
  techniques: string[]
}

/**
 * Why a held result can't be cited as asked: `index_out_of_range` (an index it lacks, a missing one it needs, or one
 * it takes none of), `evidence_too_wide` (it rests on more ids than a finding may), `evidence_invalid` (it can't be
 * read as evidence at all).
 */
export interface EvidenceProblem {
  problem: string
  code: 'index_out_of_range' | 'evidence_too_wide' | 'evidence_invalid'
}

export interface FindingSources {
  /** The platform model's name, for the findings folder's slug; null when the platform has no such model. */
  modelName(modelId: string): Promise<string | null>

  /**
   * What the held result rests on, for the route or row at `index` when the result has several, or the target at
   * `target` (a routes answer); a reason when they are missing or out of range for it.
   */
  evidenceOf(held: HeldResult, index: number | undefined, target?: number): ResultEvidence | EvidenceProblem

  /** Each id's facts now, by id; null for an id the model no longer has. */
  elementFacts(modelId: string, ids: readonly string[]): Promise<Map<string, ElementFacts | null>>

  /** The model's graph fingerprint now; null when it can't be read (no graph module, a refusal). */
  fingerprint(modelId: string): Promise<ModelFingerprint | null>
}
