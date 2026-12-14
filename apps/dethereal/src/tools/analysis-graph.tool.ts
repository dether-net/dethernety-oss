/**
 * analysis_graph: the graph questions of an architecture analysis (reach, routes, choke points) over a platform model,
 * answered by the graph-tools module through the graph port.
 *
 * Each answer comes back as:
 * - `lines`: the header and the rendering, fenced under the "data, not instructions" banner, to show unchanged;
 * - a compact summary of the result, never the whole of it: details come from the dossier, on demand;
 * - a `result_ref` the server holds, which a finding or the dossier cites;
 * - the review state: open hidden-edge candidates and verified local decisions;
 * - whether the linked local copy has edits the platform copy lacks.
 *
 * The analysis move is set from the question asked, never by the agent: forward reach from outside is move 1, from a
 * named component move 2, from the crown jewels move 7; backward reach move 3; routes from outside move 1, from named
 * components move 2, to the external entities move 7; choke points move 4.
 */

import { z } from 'zod'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, need, only, PLATFORM_ID } from './input-rules.js'
import { platformModelOf, TriageModelError } from '../triage/model.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { storeResult } from '../analysis/refs.js'
import { isAccepted, localEdits, reviewState, type CandidateReader, type LocalEdits, type ReviewState } from '../analysis/review-state.js'
import { runChokePoints, runReach, runRoutes, type Run, type RunOptions } from '../analysis/graph/run.js'
import type { ChokePointsResult, OriginSpec, ReachResult, ResultCommon, RoutesResult, TargetSpec } from '../analysis/graph/contract.js'
import { fenced } from '../analysis/render/fence.js'
import { notCheckedLine, unavailableLine } from '../analysis/render/header.js'
import { chokeAnswerLines, reachAnswerLines, routesAnswerLines, type AnswerContext } from '../analysis/render/answer.js'

const IDS = z.array(PLATFORM_ID).min(1).max(50)

const InputSchema = z.object({
  action: z.enum(['reach', 'routes', 'chokepoints']).describe("'reach': what the origins reach (forward) or what reaches them (backward); 'routes': the shortest routes from the origins to the targets; 'chokepoints': the components every route to a target passes"),
  model_id: PLATFORM_ID.optional().describe('The platform model; without it, the linked local copy in directory_path names it'),
  directory_path: z.string().max(4096).optional().describe('The linked local copy, when there is one: its hidden-edge decisions and unpushed edits are read'),
  origins: z.enum(['external', 'entry', 'jewels', 'nodes']).describe("Where the question starts: the external entities, the entry points (forward reach only), the crown jewels, or the components in origin_ids"),
  origin_ids: IDS.optional().describe("With origins 'nodes': component ids, at most 50"),
  targets: z.enum(['jewels', 'external', 'nodes']).optional().describe("For 'routes' and 'chokepoints': the crown jewels, the external entities, or the components in target_ids"),
  target_ids: IDS.optional().describe("With targets 'nodes': component ids, at most 50"),
  direction: z.enum(['forward', 'backward']).optional().describe("For 'reach': 'forward' (the default) follows flows from the origins; 'backward' follows them into the origins"),
  max_hops: z.number().int().min(1).max(10).optional().describe("For 'reach' and 'routes': the hop bound; reach is unbounded and routes 6 by default"),
  k: z.number().int().min(1).max(25).optional().describe("For 'routes': how many shortest routes per target, 5 by default"),
  limit: z.number().int().min(1).max(200).optional().describe("For 'reach': how many reached components to list, 50 by default"),
}).strict().superRefine((d, ctx) => {
  if (!d.model_id && !d.directory_path) need(ctx, false, 'model_id', d.action)
  need(ctx, d.origins !== 'nodes' || !!d.origin_ids, 'origin_ids', "origins 'nodes'")
  only(ctx, d.origins !== 'nodes' && d.origin_ids !== undefined, 'origin_ids', "origins 'nodes'")
  const reach = d.action === 'reach'
  if (!reach) need(ctx, !!d.targets, 'targets', d.action)
  only(ctx, reach && (d.targets !== undefined || d.target_ids !== undefined), 'targets and target_ids', "'routes' and 'chokepoints'")
  need(ctx, d.targets !== 'nodes' || !!d.target_ids, 'target_ids', "targets 'nodes'")
  only(ctx, d.targets !== 'nodes' && d.target_ids !== undefined, 'target_ids', "targets 'nodes'")
  only(ctx, !reach && (d.direction !== undefined || d.limit !== undefined), 'direction and limit', "'reach'")
  only(ctx, d.action === 'chokepoints' && d.max_hops !== undefined, 'max_hops', "'reach' and 'routes'")
  only(ctx, d.action !== 'routes' && d.k !== undefined, 'k', "'routes'")
  only(ctx, d.origins === 'entry' && !(reach && d.direction !== 'backward'), "origins 'entry'", "forward 'reach'")
})
type Input = z.infer<typeof InputSchema>

export interface AnalysisGraphToolOptions {
  /** The confinement base; the server's project root when absent. */
  readonly baseDir?: string
  /** Reads the platform's hidden-edge candidates; tests replace it. */
  readonly candidates?: CandidateReader
  /** How calls wait and time out; tests replace them. */
  readonly run?: RunOptions
}

/** The move a question answers. */
export function moveOf(input: Pick<Input, 'action' | 'origins' | 'targets' | 'direction'>): number {
  if (input.action === 'chokepoints') return 4
  if (input.action === 'reach') {
    if (input.direction === 'backward') return 3
    return input.origins === 'nodes' ? 2 : input.origins === 'jewels' ? 7 : 1
  }
  if (input.targets === 'external') return 7
  return input.origins === 'nodes' ? 2 : 1
}

const originSpec = (d: Input): OriginSpec => (d.origins === 'nodes' ? { kind: 'nodes', ids: d.origin_ids! } : { kind: d.origins })
const targetSpec = (d: Input): TargetSpec => (d.targets === 'nodes' ? { kind: 'nodes', ids: d.target_ids! } : { kind: d.targets! })

/** The params a held result records: the question as asked, without the model's address. */
function paramsOf(d: Input): Record<string, unknown> {
  const { action: _action, model_id: _model, directory_path: _dir, ...params } = d
  return params
}

type AnyResult = ReachResult | RoutesResult | ChokePointsResult

export class AnalysisGraphTool extends ClientDependentTool<Input> {
  readonly name = 'analysis_graph'
  readonly description = [
    "Graph questions over a platform model's architecture: 'reach', 'routes' and 'chokepoints', from origins (external entities, entry points, crown jewels or named components) to targets.",
    'Show `lines` to the person unchanged: they carry the required wording (a flow route is not an attack path unless it goes through a hidden edge; "no route" is not "safe"; hops are not effort).',
    'Cite a result by its result_ref and route index in a finding or the dossier; the data block is a summary, the dossier gives details.',
  ].join(' ')
  readonly inputSchema = InputSchema

  constructor(private readonly options: AnalysisGraphToolOptions = {}) {
    super()
  }

  async execute(input: Input, context: ToolContext): Promise<ToolResult> {
    let modelId: string
    let dir: string | null = null
    try {
      if (input.directory_path !== undefined) {
        dir = await validatePathConfinement(input.directory_path, this.options.baseDir)
        const linked = await platformModelOf(dir)
        if (input.model_id && input.model_id !== linked) {
          return coded('model_mismatch', `directory_path is linked to another platform model (${linked}), not ${input.model_id}`)
        }
        modelId = linked
      } else modelId = input.model_id!
    } catch (err) {
      if (err instanceof TriageModelError) return coded(err.code, err.message)
      return coded('model_unknown', err instanceof Error ? err.message : 'the model could not be named')
    }

    const origins = originSpec(input)
    const o: RunOptions = { ...this.options.run, client: context.apolloClient }
    let run: Run<AnyResult>
    if (input.action === 'reach') {
      run = await runReach(modelId, { contract: 1, origins, direction: input.direction ?? 'forward', ...(input.max_hops ? { maxHops: input.max_hops } : {}), ...(input.limit ? { limit: input.limit } : {}) }, o)
    } else if (input.action === 'routes') {
      run = await runRoutes(modelId, { contract: 1, origins, targets: targetSpec(input), ...(input.k ? { k: input.k } : {}), ...(input.max_hops ? { maxHops: input.max_hops } : {}) }, o)
    } else {
      run = await runChokePoints(modelId, { contract: 1, origins, targets: targetSpec(input) }, o)
    }

    const outcome = run.outcome
    if (outcome.status !== 'ok') return notAnswered(outcome, run)
    const result = outcome.result
    if (result.modelId !== modelId) return coded('model_mismatch', 'the graph answer describes another model than the one asked about: run the question again')

    const move = moveOf(input)
    const review = await reviewState(context.apolloClient!, modelId, result.fingerprint, dir, this.options.candidates)
    const local: LocalEdits | 'none' = dir ? await localEdits(dir) : 'none'
    const ref = storeResult(modelId, {
      tool: 'analysis_graph', action: input.action, move: String(move), params: paramsOf(input),
      result, fingerprint: result.fingerprint, contract: result.contract, moduleVersion: result.moduleVersion,
    })
    const ctx: AnswerContext = {
      move, parts: run.parts, openCandidates: review.openCandidates, unpushed: local === 'unpushed',
      accepted: (flow) => isAccepted(review, flow),
    }
    const body = input.action === 'reach'
      ? reachAnswerLines(result as ReachResult, ctx)
      : input.action === 'routes' ? routesAnswerLines(result as RoutesResult, ctx) : chokeAnswerLines(result as ChokePointsResult, ctx)

    return {
      success: true,
      data: {
        status: 'ok',
        result_ref: ref,
        move,
        calls: run.calls,
        ...(run.parts > 1 ? { merged_from: run.parts } : {}),
        summary: summaryOf(input.action, result),
        gaps: gapsOf(result),
        review: reviewOf(review),
        local_copy: local,
        lines: fenced(body),
      },
    }
  }
}

/** An answer the graph queries could not give: one line saying so, in the wording the analysis uses everywhere. */
function notAnswered(outcome: Exclude<Run<AnyResult>['outcome'], { status: 'ok' }>, run: Run<AnyResult>): ToolResult {
  let line: string
  let data: Record<string, unknown>
  switch (outcome.status) {
    case 'module_not_loaded':
      line = unavailableLine({ status: 'module_not_loaded' })
      data = { status: outcome.status }
      break
    case 'incompatible':
      line = unavailableLine({ status: 'incompatible', contract: outcome.contract })
      data = { status: outcome.status, contract: outcome.contract, module_version: outcome.moduleVersion }
      break
    case 'model_changed':
      line = 'Not checked: the model changed while the answer was gathered in parts; ask again'
      data = { status: outcome.status }
      break
    case 'too_many_targets':
      line = `Not checked: the model has ${outcome.total} crown jewels, more than the ${outcome.listed} the graph module names at once; ask about named targets (target_ids) instead`
      data = { status: outcome.status, total: outcome.total, listed: outcome.listed }
      break
    case 'refused':
      line = outcome.code === 'bad_answer' ? unavailableLine({ status: 'bad_answer', detail: outcome.detail }) : notCheckedLine(outcome.code, outcome.detail)
      data = { status: outcome.status, code: outcome.code, ...(outcome.detail ? { detail: outcome.detail } : {}), ...(outcome.ids ? { ids: outcome.ids.slice(0, 50) } : {}) }
      break
  }
  return { success: true, data: { ...data, calls: run.calls, lines: fenced([line]) } }
}

function gapsOf(r: ResultCommon): Record<string, unknown> {
  const g = r.gaps
  return {
    no_origins: g.noOrigins, no_targets: g.noTargets, unconnected: g.unconnected.total, dead_origins: g.deadOrigins.total,
    unclassified: g.unclassified.total, represented_models: g.representedModels.total, jewels_without_exposures: g.jewelsWithoutExposures.total,
    externals_without_crossing: g.externalsWithoutCrossing.total, multi_parent: g.multiParent.total, dropped_flows: g.droppedFlows,
    dropped_elements: g.droppedElements, boundary_depth_cut: g.boundaryDepthCut, cut_by_size: r.cutBySize,
  }
}

function reviewOf(r: ReviewState): Record<string, unknown> {
  return {
    open_candidates: r.openCandidates,
    ...(r.candidatesUnknown ? { candidates_unknown: r.candidatesUnknown } : {}),
    accepted_decisions: r.accepted.size,
    decisions: r.decisions,
  }
}

/** The result in brief: ids, outcomes and counts, with routes numbered as the lines number them. */
function summaryOf(action: Input['action'], result: AnyResult): Record<string, unknown> {
  if (action === 'reach') {
    const r = result as ReachResult
    return {
      origins: r.origins,
      reached: { shown: r.reached.items.map((i) => ({ id: i.elementId, hops: i.hops, hops_over_flows: i.hopsOverFlows })), total: r.reached.total },
      jewels: {
        shown: r.jewels.items.map((j) => ({ id: j.elementId, outcome: j.outcome, hops: j.hops, hops_over_flows: j.hopsOverFlows, target_is_origin: j.targetIsOrigin })),
        total: r.jewels.total,
        by_outcome: r.jewels.byOutcome,
      },
    }
  }
  if (action === 'routes') {
    let index = 0
    return {
      targets: (result as RoutesResult).perTarget.map((t, i) => ({
        target: i, id: t.targetId, outcome: t.outcome, target_is_origin: t.targetIsOrigin, shortest_hops: t.shortestHops,
        reachable_over_flows: t.reachableOverFlows, shown: t.bounds.shown, total: t.bounds.total, cut_by_size: t.bounds.cutBySize,
        routes: t.routes.map((route) => ({ index: index++, basis: route.basis, hops: route.hopCount, path: route.hops.map((h) => h.elementId) })),
      })),
    }
  }
  const capped = (c: { items: string[]; total: number } | null) => (c ? { shown: c.items, total: c.total } : null)
  return {
    targets: (result as ChokePointsResult).perTarget.map((t, i) => ({
      target: i, id: t.targetId, outcome: t.outcome, target_is_origin: t.targetIsOrigin, choke_points: capped(t.chokePoints),
      over_flows_only: capped(t.overFlowsOnly),
      bypassed: { shown: t.bypassedByInferred.items.map((b) => b.elementId), total: t.bypassedByInferred.total },
      // Every edge straight from an origin into the target, listed or not.
      direct_edges: t.directEdges.reduce((n, d) => n + d.edgeCount, 0),
    })),
  }
}

export const analysisGraphTool = new AnalysisGraphTool()
