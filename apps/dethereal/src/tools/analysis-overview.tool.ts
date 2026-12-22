/**
 * analysis_overview: one screen about a platform model, to start an architecture analysis from.
 *
 * The model is the one named (model_id or a linked directory_path), else the one local copy the project's registry
 * links; with none or several, it answers `model_needed` with the models to choose from, the linked copies first.
 *
 * The overview: the counts, the crown jewels and entry points, the exposures by lifecycle with the top techniques, the
 * hidden edges, the findings and how many to recheck, the risks open on the model's elements, the modules that are
 * missing, where the local copy stands, and two or three questions to start with. Each part that could not be read
 * says so, and that line is never cut. It reads the export, the exposures and the risk register once each, and writes
 * nothing.
 */

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { DtModel, ModelExposureReadError, type ModelExposureList, type ModelExposureReadErrorCode, type SplitModel } from '@dethernety/dt-core'
import type { ApolloClient } from '@apollo/client'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, PLATFORM_ID } from './input-rules.js'
import { livePlatform, type DossierPlatform } from './analysis-dossier.tool.js'
import { getProjectRoot } from '../utils/project-root.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { canonicalJson } from '../utils/canonical-json.js'
import { exportSplitModel, fingerprintSplitModel } from '../utils/platform-baseline.js'
import { platformModelOf, TriageModelError } from '../triage/model.js'
import type { KgAbsentReason } from '../triage/kg.js'
import { modelFacts } from '../analysis/dossier/facts.js'
import { countsOf, topTechniques } from '../analysis/dossier/exposures.js'
import { linkedCopies, localCopyOf } from '../analysis/dossier/joins.js'
import { createFindingSources, type GraphFingerprintRead } from '../analysis/dossier/sources.js'
import { currentFingerprint } from '../analysis/graph/fingerprint.js'
import { graphPort } from '../analysis/graph/ports.js'
import { reviewState, type CandidateReader } from '../analysis/review-state.js'
import { findingsSummary, graphFailureReason, localStateOf, overviewRisks, questionsOf, structureOf, type FindingsRead, type GraphState } from '../analysis/overview.js'
import { readRisks } from '../analysis/risks.js'
import { overviewLines, type OverviewFacts } from '../analysis/render/overview.js'
import { fenced } from '../analysis/render/fence.js'
import { cutMiddle, named, shortIdsOf } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { wrapLines } from '../analysis/render/wrap.js'

/** The most models `model_needed` lists, so the list fits the 24 lines an overview has. */
export const MODELS_LISTED = 18

/** The platform reads the overview makes. */
export interface OverviewPlatform extends Pick<DossierPlatform, 'exportModel' | 'listExposures' | 'kgProbe' | 'riskRegister'> {
  listModels(): Promise<Array<{ id: string; name: string }>>
}

export function liveOverviewPlatform(client: ApolloClient): OverviewPlatform {
  const dossier = livePlatform(client)
  return {
    // The export the push compares with, so the local copy's standing reads as a push would.
    exportModel: (id) => exportSplitModel(client as never, id),
    listExposures: dossier.listExposures,
    kgProbe: dossier.kgProbe,
    riskRegister: dossier.riskRegister,
    listModels: async () =>
      (await new DtModel(client).getModels({}))
        .filter((m): m is typeof m & { id: string; name: string } => typeof m?.id === 'string' && typeof m.name === 'string')
        .map((m) => ({ id: m.id, name: m.name })),
  }
}

const InputSchema = z.object({
  model_id: PLATFORM_ID.optional().describe('The platform model; without it, the linked local copy in directory_path, or the one the project links'),
  directory_path: z.string().max(4096).optional().describe('A linked local copy of the model'),
}).strict()
type Input = z.infer<typeof InputSchema>

export interface AnalysisOverviewOptions {
  /** The platform reads; the live client's by default. */
  platform?: (context: ToolContext) => OverviewPlatform
  /** Reads the platform's hidden-edge candidates; tests replace it. */
  candidates?: CandidateReader
  /** The graph fingerprint a whole-graph finding's freshness is compared with. */
  fingerprint?: GraphFingerprintRead
  /** The project root the registry and the findings are read under; the server's by default. */
  projectRoot?: () => string | null
  /** The confinement base for directory_path; the server's project root when absent. */
  baseDir?: string
}

const EXPOSURES_NOT_CHECKED: Record<Exclude<ModelExposureReadErrorCode, 'model_not_found'>, string> = {
  read_timed_out: 'the read ran out of time',
  model_too_large: 'the model has more exposures than one read takes',
  bad_answer: 'the answer failed its checks',
}

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

/** A folder inside the project, named from the project's root. */
const projectRelative = (dir: string, root: string): string => (dir.startsWith(`${root}/`) ? dir.slice(root.length + 1) : dir)

export class AnalysisOverviewTool extends ClientDependentTool<Input> {
  readonly name = 'analysis_overview'
  readonly description = [
    "One screen about a platform model to start an architecture analysis from: its size, crown jewels and entry points, exposures, hidden edges, findings, the risks open on its elements, missing modules, the linked local copy's standing, and questions to start with.",
    'Show `lines` unchanged. Without a model named or one linked copy, it answers model_needed with the models to choose from: ask the person, then call again with model_id.',
  ].join(' ')
  readonly inputSchema = InputSchema

  constructor(private readonly options: AnalysisOverviewOptions = {}) {
    super()
  }

  private projectRoot(): string | null {
    return this.options.projectRoot ? this.options.projectRoot() : (getProjectRoot()?.root ?? null)
  }

  async execute(input: Input, context: ToolContext): Promise<ToolResult> {
    let modelId: string | null = input.model_id ?? null
    let dir: string | null = null
    try {
      if (input.directory_path !== undefined) {
        dir = await validatePathConfinement(input.directory_path, this.options.baseDir)
        const linked = await platformModelOf(dir)
        if (modelId && modelId !== linked) return coded('model_mismatch', `${input.directory_path} is a copy of platform model ${linked}, not ${modelId}`)
        modelId = linked
      }
    } catch (err) {
      if (err instanceof TriageModelError) return coded(err.code, err.message)
      return coded('model_unknown', err instanceof Error ? err.message : 'the model could not be named')
    }

    const platform = this.options.platform ? this.options.platform(context) : liveOverviewPlatform(context.apolloClient!)
    const root = this.projectRoot()
    if (!modelId) {
      const copies = root ? await linkedCopies(root) : []
      const [only] = copies
      if (copies.length !== 1 || !only) return modelNeeded(platform, copies, root)
      modelId = only.modelId
      dir = only.dir
    } else if (!dir && root) {
      dir = await localCopyOf(modelId, root)
    }
    return this.overview(platform, modelId, dir, root, context)
  }

  private async overview(platform: OverviewPlatform, modelId: string, dir: string | null, root: string | null, context: ToolContext): Promise<ToolResult> {
    // Each read once: the findings' facts take the same answers.
    const exported = platform.exportModel(modelId)
    const listed = platform.listExposures(modelId)
    exported.catch(() => undefined)
    listed.catch(() => undefined)
    // Never throws: a register that can't be read is its own line, and the rest is still given.
    const risksRead = readRisks(platform.riskRegister, modelId)

    let list: ModelExposureList | null = null
    let notChecked: string | null = null
    try {
      list = await listed
    } catch (err) {
      if (!(err instanceof ModelExposureReadError)) throw err
      if (err.code === 'model_not_found') return coded('model_not_found', 'the platform has no such model')
      notChecked = EXPOSURES_NOT_CHECKED[err.code]
    }
    let split: SplitModel
    try {
      split = await exported
    } catch {
      return coded('model_read_failed', 'the platform model could not be read: try again')
    }

    const facts = modelFacts(split)
    const structure = structureOf(facts)
    const name = split.manifest?.model?.name ?? list?.modelName ?? modelId
    const graph = await graphStateOf(context.apolloClient)
    const kg = await kgStateOf(platform)
    const prints = fingerprintSplitModel(split)
    const review = await reviewState(context.apolloClient!, modelId, `export:${sha(canonicalJson(prints))}`, dir, this.options.candidates)
    const local = await localStateOf(dir, modelId, split)
    const risks = overviewRisks(await risksRead, facts)

    const warnings: string[] = []
    let findings: FindingsRead = { state: 'unreadable', reason: 'no project folder' }
    if (root) {
      const readFingerprint: GraphFingerprintRead = this.options.fingerprint ?? ((id) => currentFingerprint(id, { client: context.apolloClient }))
      // A fingerprint that can't be read is "can't tell; recheck" for a whole-graph finding, as a null one is.
      const fingerprint: GraphFingerprintRead = (id) => readFingerprint(id).catch(() => null)
      const sources = createFindingSources({ exportModel: () => exported, listExposures: () => listed }, fingerprint)
      const read = await findingsSummary(root, modelId, sources, this.options.baseDir)
      findings = read.read
      warnings.push(...read.warnings)
    }

    const counts = list ? countsOf(list.rows) : null
    const techniques = list ? topTechniques(list.rows, 5) : []
    const questions = questionsOf({ jewels: structure.jewels, entryPoints: structure.entryPoints, graph: graph.state, topTechnique: techniques[0] ?? null })
    const rendered: OverviewFacts = {
      model: { id: modelId, name, ...structure.counts },
      jewels: structure.jewels,
      entryPoints: structure.entryPoints,
      exposures: counts ? { counts, techniques } : { notChecked: notChecked! },
      hiddenEdges: review.openCandidates === null
        ? { accepted: structure.acceptedHiddenEdges, candidatesNotKnown: review.candidatesUnknown ?? 'not known' }
        : { accepted: structure.acceptedHiddenEdges, candidates: review.openCandidates },
      findings: findings.state === 'read' ? findings.summary : findings.state === 'unreadable' ? { notChecked: findings.reason } : null,
      risks: risks.render,
      modules: { graphTools: graph.render, knowledgeGraph: kg.render },
      // The lines name the folder from the project; the data keeps the path a later call passes as directory_path.
      local: 'dir' in local.copy && root ? { ...local.copy, dir: projectRelative(local.copy.dir, root) } : local.copy,
      questions,
    }
    const lines = overviewLines(rendered)

    return {
      success: true,
      data: {
        model: { id: modelId, name, counts: { components: structure.counts.components, boundaries: structure.counts.boundaries, flows: structure.counts.flows, data_items: structure.counts.dataItems } },
        jewels: structure.jewels,
        entry_points: structure.entryPoints,
        exposures: counts ? { ...counts, top_techniques: techniques } : { not_checked: notChecked },
        hidden_edges: review.openCandidates === null
          ? { accepted: structure.acceptedHiddenEdges, open: null, open_reason: review.candidatesUnknown ?? 'not known' }
          : { accepted: structure.acceptedHiddenEdges, open: review.openCandidates },
        // Null: no findings file. Unreadable: one may be there; never shown as none.
        findings: findings.state === 'read'
          ? { count: findings.summary.count, to_recheck: findings.summary.toRecheck, path: findings.summary.path }
          : findings.state === 'unreadable' ? { status: 'unreadable', reason: findings.reason } : null,
        risks: risks.data,
        graph: graph.state,
        ...(graph.contract !== undefined ? { graph_contract: graph.contract } : {}),
        ...(graph.reason ? { graph_reason: graph.reason } : {}),
        kg: kg.state,
        ...(kg.reason ? { kg_reason: kg.reason } : {}),
        local: { state: local.state, dir },
        // The questions the lines show: the cut keeps the first ones.
        questions: questions.slice(0, lines.filter((l) => l.startsWith('Try: ')).length),
        lines,
      },
      ...(warnings.length ? { warnings } : {}),
    }
  }
}

/**
 * Whether graph queries can be asked. A read that fails, for a refused session too, is "not checked" with why, as the
 * knowledge graph's is: the rest of the overview is still given.
 */
async function graphStateOf(client: ToolContext['apolloClient']): Promise<{ state: GraphState; contract?: number | null; reason?: string; render: OverviewFacts['modules']['graphTools'] }> {
  let a
  try {
    a = await graphPort(client).available()
  } catch (err) {
    const reason = graphFailureReason(err)
    return { state: 'not_checked', reason, render: { notChecked: reason } }
  }
  if (a.status === 'loaded') return { state: 'loaded', render: 'available' }
  if (a.status === 'incompatible') return { state: 'incompatible', contract: a.contract, render: { incompatible: a.contract ?? 0 } }
  return { state: 'module_not_loaded', render: 'not_loaded' }
}

async function kgStateOf(platform: OverviewPlatform): Promise<{ state: 'kg_present' | 'kg_absent' | 'unavailable'; reason?: KgAbsentReason; render: OverviewFacts['modules']['knowledgeGraph'] }> {
  try {
    const probe = await platform.kgProbe()
    if (probe.regime === 'kg_absent') return { state: 'kg_absent', reason: probe.reason, render: { absent: probe.reason } }
    return { state: 'kg_present', render: 'available' }
  } catch {
    return { state: 'unavailable', render: 'not_checked' }
  }
}

/** No model named and not exactly one linked: the models to choose from, the linked copies first. */
async function modelNeeded(platform: OverviewPlatform, copies: Array<{ dir: string; modelId: string }>, root: string | null): Promise<ToolResult> {
  let listed: Array<{ id: string; name: string }>
  try {
    listed = await platform.listModels()
  } catch {
    return coded('model_read_failed', "no model is named, and the platform's models could not be listed: name one with model_id")
  }
  const names = new Map(listed.map((m) => [m.id, m.name]))
  const linked = new Set(copies.map((c) => c.modelId))
  const all = [
    ...copies.map((c) => ({ id: c.modelId, name: names.get(c.modelId) ?? c.modelId, local_dir: c.dir })),
    ...listed.filter((m) => !linked.has(m.id)).map((m) => ({ id: m.id, name: m.name, local_dir: null as string | null })),
  ]
  const models = all.slice(0, MODELS_LISTED)
  const more = all.length - models.length
  const short = shortIdsOf(models.map((m) => m.id))
  const shownDir = (d: string) => cutMiddle(neutral(root ? projectRelative(d, root) : d), 28)
  const lead = copies.length > 1 ? `No model is named, and ${copies.length} local copies are linked. Which model?` : 'No model is named, and no local copy is linked. Which model?'
  const lines = fenced(wrapLines([
    lead,
    ...models.map((m, i) => `  ${i + 1}  ${named(m.name, m.id, short, 36)}${m.local_dir ? `  linked: ${shownDir(m.local_dir)}` : ''}`),
    ...(more > 0 ? [`  and ${more} more`] : []),
  ]))
  return coded('model_needed', 'no model is named: ask the person which one, then call again with model_id', { models, ...(more > 0 ? { more } : {}), lines })
}

export const analysisOverviewTool = new AnalysisOverviewTool()
