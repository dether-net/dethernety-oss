/**
 * What a recheck compares: for each piece of a finding's evidence that came from a graph question, the question as
 * it was asked and what the cited part of its answer said (`found`), both recorded by `add`; the question is asked
 * again and the answer now is compared with what was found.
 *
 * - A routes answer cited by route: the route's ids in walking order. It still holds when a route with the same ids
 *   is among the routes now, whatever its number; not found now when its target has no route now.
 * - A routes answer cited by target: the target's outcome. A "no route" claim still holds while the target has none.
 * - A reach row: the element, its origin and hops; the whole reach: what was listed, and how many were reached.
 * - A choke-points target, or all of them: each target's choke points, and how many there were.
 *
 * A list the answer capped is never compared as if it were whole: an element missing from a capped list, or two lists
 * either of which was capped, read "not checked", never "not found" or a difference.
 * - A dossier route: the route, asked again through the routes question its graph answer came from.
 *
 * Every recorded question is read back through the same bounds `analysis_graph` takes, since the file may have been
 * edited by hand; one that doesn't fit is never asked.
 */

import { z } from 'zod'
import type { HeldResult } from '../refs.js'
import type {
  ChokePointsResult, OriginSpec, Outcome, ReachResult, RoutesResult, TargetSpec,
} from '../graph/contract.js'
import { runChokePoints, runReach, runRoutes, type Run, type RunOptions } from '../graph/run.js'
import { evidenceOf, MAX_RESTS, type RouteHeld } from '../dossier/evidence.js'
import type { Evidence } from './schema.js'

export type GraphAction = 'reach' | 'routes' | 'chokepoints'
export type GraphResult = ReachResult | RoutesResult | ChokePointsResult

/** What the cited part of an answer said. */
export type Found =
  | { route: string[] }
  | { target: string; outcome: Outcome }
  | { reached: string; from: string; hops: number }
  | { reached_all: string[]; total?: number }
  | { choke: Array<{ target: string; outcome: Outcome; points: string[]; total?: number }> }

/** A piece of a "how": words, or an element it names, which the lines show by name and the data by full id. */
export type HowPart = string | { id: string }
/** One way a finding differs now, or why it is not found. */
export type How = HowPart[]

/** A "how" as the data gives it: the words with each element's full id. */
export function howText(how: How): string {
  return how.map((p) => (typeof p === 'string' ? p : p.id)).join('')
}

/** One piece's outcome, before a finding's pieces are combined. */
export type PieceOutcome =
  | { kind: 'holds' }
  | { kind: 'differs'; how: How[] }
  | { kind: 'not_found'; how: How[] }
  | { kind: 'not_checked'; reason: string }

const ID = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const IDS = z.array(ID).min(1).max(50)
const OUTCOME = z.enum(['route', 'beyond_max_hops', 'no_route', 'not_computed'])
const TOTAL = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

const FOUND = z.union([
  z.object({ route: z.array(ID).min(1).max(MAX_RESTS) }).strict(),
  z.object({ target: ID, outcome: OUTCOME }).strict(),
  z.object({ reached: ID, from: ID, hops: z.number().int().min(0).max(1000) }).strict(),
  z.object({ reached_all: z.array(ID).max(MAX_RESTS), total: TOTAL.optional() }).strict(),
  z.object({ choke: z.array(z.object({ target: ID, outcome: OUTCOME, points: z.array(ID).max(MAX_RESTS), total: TOTAL.optional() }).strict()).min(1).max(MAX_RESTS) }).strict(),
])

/** The contract's default `limit` of a reach, when the answer doesn't say the one it applied. */
const REACH_LIMIT_DEFAULT = 50

/** The question's params as `analysis_graph` records them, with the bounds it takes. */
const PARAMS = z.object({
  origins: z.enum(['external', 'entry', 'jewels', 'nodes']),
  origin_ids: IDS.optional(),
  targets: z.enum(['jewels', 'external', 'nodes']).optional(),
  target_ids: IDS.optional(),
  direction: z.enum(['forward', 'backward']).optional(),
  max_hops: z.number().int().min(1).max(10).optional(),
  k: z.number().int().min(1).max(25).optional(),
  limit: z.number().int().min(1).max(200).optional(),
}).strict()
type Params = z.infer<typeof PARAMS>

export interface Question {
  action: GraphAction
  params: Params
}

const ids = (restsOn: Array<{ id: string }>) => restsOn.map((r) => r.id)
const unique = (list: string[]) => [...new Set(list)]

/** What the part of `held` at `index` or `target` said; null for a result a recheck does not ask again. */
export function foundOf(held: HeldResult, index: number | undefined, target: number | undefined): Found | null {
  if (held.tool === 'analysis_dossier') {
    if (held.action !== 'route') return null
    return { route: unique((held.result as RouteHeld).parts.map((p) => p.id)) }
  }
  if (held.action === 'routes') {
    const r = held.result as RoutesResult
    if (target !== undefined) {
      const t = r.perTarget[target]!
      return { target: t.targetId, outcome: t.outcome }
    }
    const read = evidenceOf(held, index)
    return 'restsOn' in read ? { route: ids(read.restsOn) } : null
  }
  if (held.action === 'reach') {
    const { items, total } = (held.result as ReachResult).reached
    if (index === undefined) return { reached_all: items.map((i) => i.elementId), total }
    const item = items[index]!
    return { reached: item.elementId, from: item.from, hops: item.hops }
  }
  if (held.action === 'chokepoints') {
    const targets = (held.result as ChokePointsResult).perTarget
    const picked = index === undefined ? targets : [targets[index]!]
    return { choke: picked.map((t) => ({ target: t.targetId, outcome: t.outcome, points: [...t.chokePoints.items], total: t.chokePoints.total })) }
  }
  return null
}

/** The params a dossier route evidence records: its own, with the routes question its graph answer came from. */
export function routeEvidenceParams(held: HeldResult): unknown {
  const source = (held.result as RouteHeld).source
  return { ...(held.params as Record<string, unknown>), source: { action: source.action, params: source.params, index: source.index } }
}

/**
 * The graph question a piece of evidence records: null for a piece a recheck doesn't ask again (named elements, a
 * dossier answer other than a route), a reason when it should be asked but can't be.
 */
export function questionOf(e: Evidence): { question: Question } | { reason: string } | null {
  if ('named_elements' in e) return null
  let action: unknown = e.action
  let params: unknown = e.params
  if (e.tool === 'analysis_dossier') {
    if (e.action !== 'route') return null
    const source = (params as { source?: { action?: unknown; params?: unknown } } | null)?.source
    if (!source) return { reason: 'no recorded question' }
    action = source.action
    params = source.params
    if (action !== 'routes') return { reason: 'no recorded question' }
  } else if (e.tool !== 'analysis_graph') return null
  if (action !== 'reach' && action !== 'routes' && action !== 'chokepoints') return { reason: 'no recorded question' }
  const parsed = PARAMS.safeParse(params)
  if (!parsed.success || !consistent(action, parsed.data)) return { reason: 'no recorded question' }
  return { question: { action, params: parsed.data } }
}

/** The pairings `analysis_graph` requires of its input. */
function consistent(action: GraphAction, p: Params): boolean {
  if ((p.origins === 'nodes') !== !!p.origin_ids) return false
  if (action === 'reach') return p.targets === undefined && p.target_ids === undefined && p.k === undefined && (p.origins !== 'entry' || p.direction !== 'backward')
  if (!p.targets || (p.targets === 'nodes') !== !!p.target_ids) return false
  if (p.direction !== undefined || p.limit !== undefined || p.origins === 'entry') return false
  return action === 'routes' || (p.max_hops === undefined && p.k === undefined)
}

/** What a piece of evidence found, read back; null when it is missing or not readable. */
export function recordedFound(e: Evidence): Found | null {
  if ('named_elements' in e) return null
  const parsed = FOUND.safeParse(e.found)
  return parsed.success ? (parsed.data as Found) : null
}

const originSpec = (p: Params): OriginSpec => (p.origins === 'nodes' ? { kind: 'nodes', ids: p.origin_ids! } : { kind: p.origins })
const targetSpec = (p: Params): TargetSpec => (p.targets === 'nodes' ? { kind: 'nodes', ids: p.target_ids! } : { kind: p.targets! })

/** The question asked about `modelId` as `analysis_graph` asks it. */
export function ask(modelId: string, q: Question, options: RunOptions = {}): Promise<Run<GraphResult>> {
  const p = q.params
  if (q.action === 'reach') {
    return runReach(modelId, { contract: 1, origins: originSpec(p), direction: p.direction ?? 'forward', ...(p.max_hops ? { maxHops: p.max_hops } : {}), ...(p.limit ? { limit: p.limit } : {}) }, options)
  }
  if (q.action === 'routes') {
    return runRoutes(modelId, { contract: 1, origins: originSpec(p), targets: targetSpec(p), ...(p.k ? { k: p.k } : {}), ...(p.max_hops ? { maxHops: p.max_hops } : {}) }, options)
  }
  return runChokePoints(modelId, { contract: 1, origins: originSpec(p), targets: targetSpec(p) }, options)
}

/** Why an answer that is not one could not be compared. */
export function notAnsweredReason(outcome: Exclude<Run<GraphResult>['outcome'], { status: 'ok' }>): string {
  if (outcome.status === 'refused') return outcome.code.replace(/_/g, ' ')
  if (outcome.status === 'incompatible') return 'module incompatible'
  return outcome.status.replace(/_/g, ' ')
}

const OUTCOME_WORDS: Record<Outcome, string> = { route: 'route', beyond_max_hops: 'beyond max hops', no_route: 'no route', not_computed: 'not computed' }

/** A few elements, then how many more; `none` for an empty list. */
function some(list: readonly string[], none = ''): HowPart[] {
  if (!list.length) return none ? [none] : []
  const parts: HowPart[] = list.slice(0, 5).flatMap((id, i) => (i ? [', ', { id }] : [{ id }]))
  return list.length > 5 ? [...parts, ` and ${list.length - 5} more`] : parts
}

const el = (id: string): HowPart => ({ id })

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** The answer now against what the cited part found. */
export function compareFound(found: Found, action: GraphAction, result: GraphResult): PieceOutcome {
  if ('route' in found) {
    if (action !== 'routes') return { kind: 'not_checked', reason: 'no recorded question' }
    return compareRoute(found.route, result as RoutesResult)
  }
  if ('target' in found) {
    if (action !== 'routes') return { kind: 'not_checked', reason: 'no recorded question' }
    const t = (result as RoutesResult).perTarget.find((x) => x.targetId === found.target)
    if (!t) return { kind: 'not_found', how: [[el(found.target), ' is not a target of this question now']] }
    if (t.outcome === 'not_computed') return { kind: 'not_checked', reason: 'not computed' }
    if (t.outcome === found.outcome) return { kind: 'holds' }
    return { kind: 'differs', how: [[el(found.target), `: was ${OUTCOME_WORDS[found.outcome]}, now ${OUTCOME_WORDS[t.outcome]}`]] }
  }
  if ('reached' in found) {
    if (action !== 'reach') return { kind: 'not_checked', reason: 'no recorded question' }
    const { items, total } = (result as ReachResult).reached
    const item = items.find((i) => i.elementId === found.reached)
    if (item) {
      if (item.from === found.from && item.hops === found.hops) return { kind: 'holds' }
      return { kind: 'differs', how: [[el(found.reached), `: now ${item.hops} hops from `, el(item.from), ` (was ${found.hops} from `, el(found.from), ')']] }
    }
    if (items.length >= total) return { kind: 'not_found', how: [[el(found.reached), ' is not reached now']] }
    // The list is capped by the limit: an element past it may still be reached the same way.
    return { kind: 'not_checked', reason: 'reach capped' }
  }
  if ('reached_all' in found) {
    if (action !== 'reach') return { kind: 'not_checked', reason: 'no recorded question' }
    const reached = (result as ReachResult).reached
    // Two lists compare only when both are complete. A record without its total is complete when shorter than the
    // limit the same question applies.
    const recordedWhole = found.total === undefined
      ? found.reached_all.length < ((result as ReachResult).applied.limit ?? REACH_LIMIT_DEFAULT)
      : found.total <= found.reached_all.length
    if (!recordedWhole || reached.total > reached.items.length) return { kind: 'not_checked', reason: 'reach capped' }
    const now = reached.items.map((i) => i.elementId)
    const added = now.filter((id) => !found.reached_all.includes(id))
    const removed = found.reached_all.filter((id) => !now.includes(id))
    if (!added.length && !removed.length) return { kind: 'holds' }
    if (!now.length) return { kind: 'not_found', how: [['nothing is reached now']] }
    return { kind: 'differs', how: [...(added.length ? [['now also reaches ', ...some(added)]] : []), ...(removed.length ? [['no longer reaches ', ...some(removed)]] : [])] }
  }
  if (action !== 'chokepoints') return { kind: 'not_checked', reason: 'no recorded question' }
  return combine(found.choke.map((was) => {
    const t = (result as ChokePointsResult).perTarget.find((x) => x.targetId === was.target)
    if (!t) return { kind: 'not_found', how: [[el(was.target), ' is not a target of this question now']] }
    if (t.outcome === 'not_computed') return { kind: 'not_checked', reason: 'not computed' }
    // A list the cap cut, now or when recorded, can't be compared whole. A record without its total is complete: it
    // holds at most MAX_RESTS points, under the contract's cap of 200 a list is cut at.
    const recordedWhole = was.total === undefined || was.total <= was.points.length
    if (!recordedWhole || t.chokePoints.total > t.chokePoints.items.length) return { kind: 'not_checked', reason: 'choke points capped' }
    const now = t.chokePoints.items
    if (was.points.length && (t.outcome !== 'route' || !now.length)) return { kind: 'not_found', how: [[el(was.target), ': no choke points now']] }
    if (t.outcome === was.outcome && sameList(now, was.points)) return { kind: 'holds' }
    return { kind: 'differs', how: [[el(was.target), ': choke points now ', ...some(now, 'none'), ' (were ', ...some(was.points, 'none'), ')']] }
  }))
}

function compareRoute(route: string[], result: RoutesResult): PieceOutcome {
  const held: HeldResult = { tool: 'analysis_graph', action: 'routes', move: '1', params: {}, result, fingerprint: null, contract: null, moduleVersion: null }
  const count = result.perTarget.reduce((n, t) => n + t.routes.length, 0)
  for (let i = 0; i < count; i++) {
    const read = evidenceOf(held, i)
    if ('restsOn' in read && sameList(ids(read.restsOn), route)) return { kind: 'holds' }
  }
  const target = route[route.length - 1]!
  const t = result.perTarget.find((x) => x.targetId === target)
  if (!t) return { kind: 'not_found', how: [[el(target), ' is not a target of this question now']] }
  if (t.outcome === 'not_computed') return { kind: 'not_checked', reason: 'not computed' }
  if (t.outcome !== 'route') return { kind: 'not_found', how: [[el(target), `: ${OUTCOME_WORDS[t.outcome]} now`]] }
  // The answer's size limit left some of this target's routes out: the cited one may be among them.
  if (t.bounds.cutBySize) return { kind: 'not_checked', reason: 'cut by size' }
  return { kind: 'differs', how: [['the cited route to ', el(target), ' is not among the shortest now']] }
}

/** A finding's pieces as one outcome: not found now, then result differs, then not checked, then still holds. */
export function combine(pieces: PieceOutcome[]): PieceOutcome {
  const notFound = pieces.flatMap((p) => (p.kind === 'not_found' ? p.how : []))
  if (notFound.length) return { kind: 'not_found', how: notFound }
  const differs = pieces.flatMap((p) => (p.kind === 'differs' ? p.how : []))
  if (differs.length) return { kind: 'differs', how: differs }
  const unchecked = pieces.find((p): p is Extract<PieceOutcome, { kind: 'not_checked' }> => p.kind === 'not_checked')
  return unchecked ?? { kind: 'holds' }
}
