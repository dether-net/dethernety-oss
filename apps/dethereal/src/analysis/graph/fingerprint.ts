/**
 * The model's structural fingerprint as the graph queries see it now, with the contract and module version that
 * computed it: what a finding's freshness is compared against. It comes from the same port and the same answers as
 * the results a finding cites, so the two can't disagree.
 *
 * The contract has no fingerprint-only query, so this runs the cheapest real one: forward reach from the external
 * entities, one hop, one item. The platform still reads the whole model for it, so callers ask once per listing or
 * recheck, not once per finding. It is asked as every graph query is: queued, given up after the client timeout, and
 * asked once more after "busy".
 */

import { runReach, type RunOptions } from './run.js'

export interface GraphFingerprint {
  /** The contract's `fingerprint`: `rg1:` and 64 hex. */
  readonly rg1: string
  readonly contract: number
  readonly moduleVersion: string
}

/**
 * The current fingerprint of `modelId`, or null when it can't be told: the module is not loaded or speaks another
 * contract, the call was refused or got no answer in time, its answer failed the client's checks, or it describes
 * another model. Null means "recheck", never "changed".
 */
export async function currentFingerprint(modelId: string, options: RunOptions = {}): Promise<GraphFingerprint | null> {
  const { outcome } = await runReach(modelId, { contract: 1, origins: { kind: 'external' }, maxHops: 1, limit: 1 }, options)
  if (outcome.status !== 'ok') return null
  const { fingerprint, contract, moduleVersion, modelId: answered } = outcome.result
  if (answered !== modelId) return null
  return { rg1: fingerprint, contract, moduleVersion }
}
