/**
 * The graph queries as the analysis runs them: through the graph port on the call's client and the process's serial
 * queue, one call at a time, each given up after 40 s (the platform's own limit is 30 s), and a `busy` answer retried
 * once after 2 s. A call that throws (a refused session, an unreachable platform) throws to the tool.
 *
 * A target set over the contract's cap (10 for `routes`, 50 for `chokePoints`) is asked for in parts and merged into
 * one result of the same type, the targets in call order. A set the module resolves over its cap (all crown jewels,
 * all external entities) is first named by a reach, then asked for in parts. Every part must describe the same model
 * state: parts with different fingerprints are never merged.
 */

import type { ApolloClient } from '@apollo/client'
import type {
  ChokePointsArgs, ChokePointsResult, GraphToolsOutcome, ReachArgs, ReachResult, RoutesArgs, RoutesResult, TargetSpec,
} from './contract.js'
import { graphPort } from './ports.js'
import { graphQueue } from '../serial.js'

/** The most resolved targets one call may have. */
export const TARGET_CAPS = { routes: 10, chokePoints: 50 } as const
/** How long a call may take before the client gives up on it: more than the platform's 30 s. */
export const CLIENT_TIMEOUT_MS = 40_000
/** How long to wait before asking again after `busy`. */
export const BUSY_RETRY_MS = 2_000

export interface RunOptions {
  /** The call's platform client: the session's, or none without one. The live port is built on it. */
  readonly client?: ApolloClient
  /** Waits before the retry after `busy`; tests replace it. */
  readonly sleep?: (ms: number) => Promise<void>
  readonly timeoutMs?: number
}

/**
 * A query's outcome; `model_changed` when its parts described different model states; `too_many_targets` when a set
 * target has more members than the naming reach lists (it lists at most 50 crown jewels), so the parts could not
 * cover it. `calls` counts every graph call made, retries and the naming reach included; `parts` how many answers were
 * merged into the result.
 */
export interface Run<T> {
  readonly outcome: GraphToolsOutcome<T> | { status: 'model_changed' } | { status: 'too_many_targets'; total: number; listed: number }
  readonly calls: number
  readonly parts: number
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function withTimeout<T>(call: Promise<GraphToolsOutcome<T>>, ms: number): Promise<GraphToolsOutcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<GraphToolsOutcome<T>>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'refused', code: 'deadline', detail: 'no answer in time' }), ms)
  })
  try {
    return await Promise.race([call, late])
  } finally {
    clearTimeout(timer)
  }
}

/** One query, queued behind this process's other graph calls, retried once on `busy`. Counts its calls in `count`. */
async function once<T>(call: () => Promise<GraphToolsOutcome<T>>, o: RunOptions, count: { n: number }): Promise<GraphToolsOutcome<T>> {
  const attempt = () => {
    count.n++
    return graphQueue.run(() => withTimeout(call(), o.timeoutMs ?? CLIENT_TIMEOUT_MS))
  }
  const answer = await attempt()
  if (answer.status !== 'refused' || answer.code !== 'busy') return answer
  await (o.sleep ?? wait)(BUSY_RETRY_MS)
  return attempt()
}

export async function runReach(modelId: string, args: ReachArgs, o: RunOptions = {}): Promise<Run<ReachResult>> {
  const count = { n: 0 }
  const outcome = await once(() => graphPort(o.client).reach(modelId, args), o, count)
  return { outcome, calls: count.n, parts: 1 }
}

export function runRoutes(modelId: string, args: RoutesArgs, o: RunOptions = {}): Promise<Run<RoutesResult>> {
  return split(modelId, args, TARGET_CAPS.routes, (a) => graphPort(o.client).routes(modelId, a), o)
}

export function runChokePoints(modelId: string, args: ChokePointsArgs, o: RunOptions = {}): Promise<Run<ChokePointsResult>> {
  return split(modelId, args, TARGET_CAPS.chokePoints, (a) => graphPort(o.client).chokePoints(modelId, a), o)
}

type Split = RoutesResult | ChokePointsResult

async function split<A extends RoutesArgs | ChokePointsArgs, R extends Split>(
  modelId: string,
  args: A,
  cap: number,
  call: (a: A) => Promise<GraphToolsOutcome<R>>,
  o: RunOptions,
): Promise<Run<R>> {
  const count = { n: 0 }
  // The module lists a repeated id once, in first-given order: so do the cap, the parts and the merged answer.
  if (args.targets.kind === 'nodes') args = { ...args, targets: { kind: 'nodes', ids: [...new Set(args.targets.ids)] } }
  let ids = args.targets.kind === 'nodes' ? args.targets.ids : null
  if (!ids || ids.length <= cap) {
    const first = await once(() => call(args), o, count)
    const overCap = first.status === 'refused' && first.code === 'bad_argument' && first.detail === 'targets' && args.targets.kind !== 'nodes'
    if (!overCap) return { outcome: first, calls: count.n, parts: 1 }
    const named = await targetIds(modelId, args.targets, o, count)
    if (!Array.isArray(named)) return { outcome: named, calls: count.n, parts: 0 }
    ids = named
  }
  const parts: R[] = []
  for (let i = 0; i < ids.length; i += cap) {
    const answer = await once(() => call({ ...args, targets: { kind: 'nodes', ids: ids!.slice(i, i + cap) } }), o, count)
    if (answer.status !== 'ok') return { outcome: answer, calls: count.n, parts: parts.length }
    parts.push(answer.result)
  }
  const merged = merge(parts, args.targets)
  return { outcome: merged ? { status: 'ok', result: merged } : { status: 'model_changed' }, calls: count.n, parts: parts.length }
}

type NotNamed = Exclude<GraphToolsOutcome<never>, { status: 'ok' }> | { status: 'too_many_targets'; total: number; listed: number }

/**
 * The members of a set target, named by a forward reach from the external entities; or that reach's own outcome. The
 * reach lists at most 50 crown jewels: a model with more can't be named whole, and a short list is never merged.
 */
async function targetIds(modelId: string, spec: TargetSpec, o: RunOptions, count: { n: number }): Promise<string[] | NotNamed> {
  const answer = await once(() => graphPort(o.client).reach(modelId, { contract: 1, origins: { kind: 'external' }, direction: 'forward', maxHops: 1, limit: 1 }), o, count)
  if (answer.status !== 'ok') return answer
  // Forward reach counts every crown jewel, reachable or not; its origins are every external entity.
  if (spec.kind !== 'jewels') return answer.result.origins
  const { items, total } = answer.result.jewels
  if (total > items.length) return { status: 'too_many_targets', total, listed: items.length }
  return items.map((j) => j.elementId)
}

/** The parts as one result: the targets in call order, every map and list joined. Null when the parts' model states differ. */
function merge<R extends Split>(parts: R[], targets: TargetSpec): R | null {
  const first = parts[0]!
  if (parts.length === 1) return first
  if (parts.some((p) => p.fingerprint !== first.fingerprint || p.contract !== first.contract || p.moduleVersion !== first.moduleVersion || p.modelId !== first.modelId)) return null
  const union = (pick: (p: R) => string[]) => [...new Set(parts.flatMap(pick))]
  const merged = {
    ...first,
    applied: { ...first.applied, targets },
    resolved: { ...first.resolved, targets: parts.reduce((n, p) => n + (p.resolved.targets ?? 0), 0) },
    elements: Object.assign({}, ...parts.map((p) => p.elements)),
    boundaries: Object.assign({}, ...parts.map((p) => p.boundaries)),
    edges: Object.assign({}, ...parts.map((p) => p.edges)),
    hiddenEdgeFlows: Object.assign({}, ...parts.map((p) => p.hiddenEdgeFlows)),
    restsOn: { elementIds: union((p) => p.restsOn.elementIds), edgeIds: union((p) => p.restsOn.edgeIds), boundaryIds: union((p) => p.restsOn.boundaryIds) },
    // Each part was cut against its own size budget: the merged answer is cut when any part was.
    cutBySize: parts.some((p) => p.cutBySize),
    gaps: { ...first.gaps, noTargets: parts.every((p) => p.gaps.noTargets) },
    perTarget: parts.flatMap((p) => p.perTarget as R['perTarget'][number][]),
  }
  return merged as R
}
