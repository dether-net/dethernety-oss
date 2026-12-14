/**
 * What the analysis knows about the review of hidden edges, and about the local copy's edits:
 *
 * - the verified local decisions, read from the linked local copy's decisions file: an accept counts only when this
 *   machine's key verifies it, as `/dethereal:hidden-edges` reads them;
 * - the open candidates: the platform's hidden-edge candidates, narrowed by the standing local decisions. The count is
 *   kept per process by (model, the caller's mark of the model's state, the decisions file's hash) for at most 60 s,
 *   so a changed model, a written decision or a minute's wait asks again. The graph tool and the overview share it;
 *   each marks the state with what it already holds, so neither reads more to key it;
 * - whether the local copy has edits the platform does not have. A sync record from an earlier hashing scheme can't
 *   tell, and is never read as "in step".
 */

import type { ApolloClient } from '@apollo/client'
import { DtHiddenEdges, HiddenEdgeReadError, type HiddenEdgeCandidateOptions, type HiddenEdgeCandidateReply } from '@dethernety/dt-core'
import { candidateId } from '../hidden-edges/contract.js'
import { decisionsHash, isSigner, readDecisions, signerFor, standing } from '../hidden-edges/records.js'
import { CONTENT_HASH_VERSION, localChangeStatus, readSyncJson } from '../utils/sync-utils.js'

export interface ReviewState {
  /** Hidden-edge candidates not reviewed; null when not known. */
  readonly openCandidates: number | null
  /** Why the candidates are not known. */
  readonly candidatesUnknown?: string
  /** The candidate ids of the verified accepted decisions. */
  readonly accepted: ReadonlySet<string>
  /** `none`: no local copy to read decisions from. */
  readonly decisions: 'none' | 'read' | 'unreadable'
}

/** Reads the platform's candidates; tests replace it. */
export type CandidateReader = (client: ApolloClient, modelId: string, options: HiddenEdgeCandidateOptions) => Promise<HiddenEdgeCandidateReply>

const readCandidates: CandidateReader = (client, modelId, options) => new DtHiddenEdges(client).candidates(modelId, options)

/** The most counts kept; the oldest is dropped first. */
const CACHE_MAX = 64
/** How long a count is kept: a candidate the platform adds or drops shows within this. */
export const CANDIDATE_TTL_MS = 60_000
const counts = new Map<string, { open: number; at: number }>()

/** Tests only: forget every count. */
export function clearReviewCache(): void {
  counts.clear()
}

/** Whether a hidden-edge flow is one a verified local decision accepted: matched by kind and ends, never without a kind. */
export function isAccepted(state: Pick<ReviewState, 'accepted'>, flow: { kind: string | null; sourceId: string; targetId: string }): boolean {
  return !!flow.kind && state.accepted.has(candidateId(flow.kind, flow.sourceId, flow.targetId))
}

/**
 * The standing hidden-edge decisions of the linked local copy `dir`, an accept counted only when this machine's key
 * verifies it: the ids decided either way, and the ids accepted.
 */
export async function verifiedDecisions(dir: string | null): Promise<{ excluded: string[]; accepted: Set<string>; decisions: ReviewState['decisions'] }> {
  if (!dir) return { excluded: [], accepted: new Set(), decisions: 'none' }
  const signer = await signerFor(dir, false)
  const file = await readDecisions(dir, isSigner(signer) ? signer : null)
  if (file.status !== 'ok') return { excluded: [], accepted: new Set(), decisions: 'unreadable' }
  const stands = standing(file.decisions)
  return {
    excluded: [...stands.keys()],
    accepted: new Set([...stands.values()].filter((d) => d.verb === 'accepted').map((d) => d.id)),
    decisions: 'read',
  }
}

/**
 * The review state of `modelId`, with the decisions of the linked local copy `dir` when there is one. `keyPart` is
 * the caller's own mark of the model's state (the graph tool's `rg1:` fingerprint, the overview's `export:` hash):
 * the count is kept by it and the decisions file's hash, for at most `CANDIDATE_TTL_MS`.
 */
export async function reviewState(
  client: ApolloClient,
  modelId: string,
  keyPart: string,
  dir: string | null,
  read: CandidateReader = readCandidates,
  now: () => number = Date.now,
): Promise<ReviewState> {
  const { excluded, accepted, decisions } = await verifiedDecisions(dir)
  // Unreadable decisions can't narrow the candidates: the count would claim reviewed edges are open.
  if (decisions === 'unreadable') return { openCandidates: null, candidatesUnknown: 'the hidden-edge decisions file is unreadable', accepted, decisions }

  const key = `${modelId}\u0000${keyPart}\u0000${dir ? await decisionsHash(dir) : ''}`
  const known = counts.get(key)
  if (known !== undefined && now() - known.at < CANDIDATE_TTL_MS) return { openCandidates: known.open, accepted, decisions }
  counts.delete(key)
  let reply: HiddenEdgeCandidateReply
  try {
    reply = await read(client, modelId, { excluded: excluded.slice(0, 2000), include_pending: true })
  } catch (err: unknown) {
    const why = err instanceof HiddenEdgeReadError ? err.code : 'failed'
    return { openCandidates: null, candidatesUnknown: why === 'module_not_loaded' ? 'module not loaded' : why, accepted, decisions }
  }
  if ('refusal' in reply) return { openCandidates: null, candidatesUnknown: reply.refusal.code, accepted, decisions }
  const open = reply.candidates.length
  counts.set(key, { open, at: now() })
  if (counts.size > CACHE_MAX) counts.delete(counts.keys().next().value!)
  return { openCandidates: open, accepted, decisions }
}

/** The local copy against the platform: edits not pushed, in step, or can't tell. */
export type LocalEdits = 'unpushed' | 'in_step' | 'cant_tell'

export async function localEdits(dir: string): Promise<LocalEdits> {
  const status = await localChangeStatus(dir)
  if (status.status === 'local_changes') return 'unpushed'
  if (status.status !== 'no_local_changes') return 'cant_tell'
  // A hash from an earlier scheme reads as no local changes; the analysis can't tell from it.
  const sync = (await readSyncJson(dir)) as Record<string, unknown> | null
  const stored = status.baseline === 'push' ? sync?.push_content_hash : sync?.pull_content_hash
  return typeof stored === 'string' && stored.startsWith(`sha256:${CONTENT_HASH_VERSION}:`) ? 'in_step' : 'cant_tell'
}
