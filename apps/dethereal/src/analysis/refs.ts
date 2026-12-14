/**
 * The results the analysis tools returned in this server process, each under a ref the agent can cite later: a finding
 * rests only on what the server itself produced, never on a result the agent restates. Held in memory only, a bounded
 * number per model, so a restart forgets them all and a cited ref is then refused as unknown ("run the query again").
 */

import { randomBytes } from 'node:crypto'
import type { HeldFacts } from './dossier/facts.js'

/** How many results are held per model; the oldest is dropped first. */
export const MAX_REFS = 50

/** The tools whose results can be cited. */
export type RefTool = 'analysis_graph' | 'analysis_dossier'

/** One held result: what produced it, with what, what it was, and which model state it describes. */
export interface HeldResult {
  readonly tool: RefTool
  readonly action: string
  /** The analysis move the call answered. */
  readonly move: string
  readonly params: unknown
  readonly result: unknown
  /** The model's `rg1:` fingerprint the result was computed on; null where no graph call was made. */
  readonly fingerprint: string | null
  /** The graph contract and module version that computed it; null where no graph call was made. */
  readonly contract: number | null
  readonly moduleVersion: string | null
  /**
   * The facts of the ids it rests on when it was computed, in memory only: a finding citing it is refused when they
   * differ now. Null or absent where none were captured (a graph result carries its fingerprint instead).
   */
  readonly facts?: HeldFacts | null
}

export type LookupResult =
  | { readonly ok: true; readonly held: HeldResult }
  | { readonly ok: false; readonly error: 'result_ref_unknown' | 'result_ref_wrong_kind' }

const byModel = new Map<string, Map<string, HeldResult>>()

/** Holds `held` for `modelId` and returns its ref. A copy is held, so the caller's object can't change it later. */
export function storeResult(modelId: string, held: HeldResult): string {
  const refs = byModel.get(modelId) ?? new Map<string, HeldResult>()
  let ref: string
  do ref = `r-${randomBytes(8).toString('hex')}`
  while (refs.has(ref))
  refs.set(ref, structuredClone(held))
  // A Map keeps insertion order: the first key is the oldest.
  while (refs.size > MAX_REFS) refs.delete(refs.keys().next().value!)
  byModel.set(modelId, refs)
  return ref
}

/**
 * The result held under `ref` for `modelId`. With `expect`, a result from another tool, or from an action not listed,
 * is refused as the wrong kind.
 */
export function lookupResult(
  modelId: string,
  ref: string,
  expect?: { readonly tool: RefTool; readonly actions?: readonly string[] },
): LookupResult {
  const held = byModel.get(modelId)?.get(ref)
  if (!held) return { ok: false, error: 'result_ref_unknown' }
  if (expect && (held.tool !== expect.tool || (expect.actions && !expect.actions.includes(held.action)))) {
    return { ok: false, error: 'result_ref_wrong_kind' }
  }
  return { ok: true, held: structuredClone(held) }
}

/** Forgets every held result, as a restart does. Tests only. */
export function clearResults(): void {
  byModel.clear()
}
