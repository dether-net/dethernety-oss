/**
 * analysis_dossier: what the platform holds about one part of a model, on demand.
 *
 * - `hop` lists one element's, flow's or boundary's exposures, pending first, a page at a time.
 * - `exposure` gives one exposure's evidence and disposition, the disposition case that applies (the analysis never
 *   writes one), and, with the knowledge graph, the rule behind it evaluated on the element's platform values. The
 *   rule's threat names and its condition keys that are not fields of the element are remembered in this process
 *   for the findings' term check, and written nowhere.
 * - `technique` lists the elements and flows with live exposures carrying an ATT&CK or ATLAS id, a page at a time.
 * - With a linked local copy, `hop` and `exposure` add the scope's crown-jewel reason and the files discovery read
 *   for the element, through the citation rules.
 * - `route` shows one route of an analysis_graph routes result: each element's block, and before each element after
 *   the first, every edge of the hop into it and every boundary it crosses. The route comes from the held result, so
 *   when the exposure read fails it is still shown, its counts marked not checked with the reason.
 * - `elements` shows the blocks of up to 12 components or boundaries.
 * - Every action names the open risks of the platform's register whose evidence anchors on the elements it shows,
 *   read once per call; a register that could not be read is one line at the end, and the rest is still given.
 *
 * Every answer is held under a `result_ref` a finding can cite. It reads no graph state itself, so it holds no
 * fingerprint, except a route: that is the graph result's, held on the graph state that result was computed on.
 */

import { z } from 'zod'
import { DtClass, DtExportSplit, DtExposure, ModelExposureReadError, type ModelExposureElement, type ModelExposureRow } from '@dethernety/dt-core'
import { explainConditionGroups, parseConditionGroups } from '@dethernety/dt-module/condition-groups'
import type { ApolloClient } from '@apollo/client'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, need, only, PLATFORM_ID } from './input-rules.js'
import { getProjectRoot } from '../utils/project-root.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { FLOOR_KEYS } from '../utils/gates.js'
import { templateFieldsOf } from './generate-attribute-stubs.tool.js'
import { platformModelOf, TriageModelError } from '../triage/model.js'
import { KG_CAPABILITY, KG_CHAIN, buildKgChain, describeKgFailure, foldCapability, isValidationFailure, kgAbsent, type KgCapability, type KgProbeResult, type RawKgRule } from '../triage/kg.js'
import { storeResult } from '../analysis/refs.js'
import { fenced } from '../analysis/render/fence.js'
import { named, shortIdsOf } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { wrapLines } from '../analysis/render/wrap.js'
import { elementBlock, exposureWords, type Crossing, type ElementFacts, type HopFacts } from '../analysis/render/dossier.js'
import { basisLine } from '../analysis/render/header.js'
import { captureFacts, modelFacts, type DossierKind, type HeldFacts, type ModelFacts } from '../analysis/dossier/facts.js'
import { countsOf, holdersOf, hopOrder, indexExposures, isLive, techniquesOf, TECHNIQUE_ID, type ExposureIndex } from '../analysis/dossier/exposures.js'
import { elementFactsOf, heldRoute, joinRoute, routeBasisOf, routeBlockLines, routeFactsOf, routeParts } from '../analysis/dossier/route.js'
import { isAccepted, verifiedDecisions } from '../analysis/review-state.js'
import type { HiddenEdgeFlow } from '../analysis/graph/contract.js'
import { caseOf } from '../analysis/dossier/cases.js'
import { recordShown } from '../analysis/dossier/kg-shown.js'
import { localCopyOf, localJoin, type LocalJoin } from '../analysis/dossier/joins.js'
import type { DossierReads } from '../analysis/dossier/sources.js'
import type { DossierSubject, ElementsHeld, ExposureHeld, HopHeld, RouteHeld, TechniqueHeld } from '../analysis/dossier/evidence.js'
import { openRisksData, openRisksOn, readRisks, registerReadOf, quotedRiskList, riskStateLines, riskStatus, type RegisterRead, type RiskRead } from '../analysis/risks.js'

/** How many rows a `hop` or `technique` page shows. */
export const DOSSIER_PAGE = 15
/** The furthest a `hop` or `technique` page may start. */
export const DOSSIER_OFFSET_MAX = 100_000
/** The highest row number a `hop` or `technique` page prints, the number a finding cites it by. */
export const DOSSIER_ROW_MAX = DOSSIER_OFFSET_MAX + DOSSIER_PAGE

/** One exposure's evidence fields, as the platform holds them. */
export interface ExposureEvidence {
  id: string
  description?: string | null
  references?: string | null
  mitigationSuggestions?: string | null
  detectionMethods?: string | null
  tags?: string[] | null
}

/** The platform reads the dossier makes. A knowledge-graph read that fails throws. */
export interface DossierPlatform extends DossierReads {
  exposureEvidence(exposureId: string): Promise<ExposureEvidence | null>
  kgProbe(): Promise<KgProbeResult>
  kgRules(classId: string): Promise<RawKgRule[]>
  /** The field names of a class's template; null when the class or a usable template can't be had. */
  classFields(classId: string, classType: string): Promise<string[] | null>
  /** The model's risk register rows; a read that fails throws its `RiskRegisterRequestError`. */
  riskRegister: RegisterRead
}

/** The platform's class type for each kind of element. */
const CLASS_TYPE: Record<DossierKind, string> = { component: 'component', boundary: 'boundary', flow: 'dataflow', data_item: 'data' }

/** Each class's template fields, as read once in this process; a class that couldn't be read is asked again. */
const classFieldsRead = new Map<string, readonly string[]>()

/** Forget the class fields read so far. */
export function clearClassFields(): void {
  classFieldsRead.clear()
}

async function classFieldsOf(platform: DossierPlatform, classId: string, kind: DossierKind): Promise<readonly string[] | null> {
  const held = classFieldsRead.get(classId)
  if (held) return held
  const fields = await platform.classFields(classId, CLASS_TYPE[kind]).catch(() => null)
  if (fields) classFieldsRead.set(classId, fields)
  return fields
}

export function livePlatform(client: ApolloClient): DossierPlatform {
  return {
    exportModel: (id) => new DtExportSplit(client).exportModelToSplit(id),
    listExposures: (id) => new DtExposure(client).listModelExposures(id),
    exposureEvidence: async (id) => ((await new DtExposure(client).getExposure({ exposureId: id })) as unknown as ExposureEvidence | undefined) ?? null,
    async kgProbe() {
      try {
        const result = (await client.query({ query: KG_CAPABILITY })) as { data?: { kgCapability?: KgCapability } }
        const folded = foldCapability(result.data?.kgCapability)
        if (!folded) throw new Error('the platform returned no capability answer')
        return folded
      } catch (error) {
        if (isValidationFailure(error)) return kgAbsent('module_not_loaded')
        throw new Error(describeKgFailure(error, 'probe'), { cause: error })
      }
    },
    async kgRules(classId) {
      let result: { data?: { kgRules?: RawKgRule[] | null } }
      try {
        result = (await client.query({ query: KG_CHAIN, variables: { classId } })) as typeof result
      } catch (error) {
        throw new Error(describeKgFailure(error, 'chain'), { cause: error })
      }
      if (!Array.isArray(result.data?.kgRules)) throw new Error('the knowledge graph returned no rules list')
      return result.data.kgRules
    },
    classFields: async (classId, classType) => {
      const cls = await new DtClass(client).getClassById({ classId, classType })
      return cls ? templateFieldsOf(cls) : null
    },
    riskRegister: registerReadOf(client),
  }
}

const TECHNIQUE = z.string().max(20).regex(TECHNIQUE_ID, 'an ATT&CK or ATLAS technique id, such as T1190 or T1557.002')

const InputSchema = z.object({
  action: z.enum(['route', 'elements', 'hop', 'exposure', 'technique']).describe(
    "'hop' lists one element's, flow's or boundary's exposures; 'exposure' gives one exposure's evidence, disposition case and knowledge-graph rule; 'technique' lists the elements and flows with live exposures carrying an ATT&CK id; 'route' shows one route of an analysis_graph routes answer, element by element; 'elements' shows up to 12 components or boundaries",
  ),
  model_id: PLATFORM_ID.optional().describe('The platform model; without it, the linked local copy in directory_path names it'),
  directory_path: z.string().max(4096).optional().describe('A linked local copy of the model'),
  result_ref: z.string().max(64).optional().describe("For 'route': the result_ref of an analysis_graph routes answer"),
  index: z.number().int().min(0).max(1000).optional().describe("For 'route': the route's number, as the answer printed it (\"Route 3\")"),
  element_ids: z.array(PLATFORM_ID).min(1).max(12).optional().describe("For 'elements': 1 to 12 component or boundary ids"),
  element_id: PLATFORM_ID.optional().describe("For 'hop': one element, flow or boundary"),
  exposure_id: PLATFORM_ID.optional().describe("For 'exposure': one exposure"),
  technique: TECHNIQUE.optional().describe("For 'technique': an ATT&CK or ATLAS id; a technique also finds its sub-techniques"),
  offset: z.number().int().min(0).max(DOSSIER_OFFSET_MAX).optional().describe("For 'hop' and 'technique': where the page starts, from a previous answer's next_offset"),
}).strict().superRefine((d, ctx) => {
  if (!d.model_id && !d.directory_path) need(ctx, false, 'model_id', d.action)
  if (d.action === 'hop') need(ctx, !!d.element_id, 'element_id', 'hop')
  if (d.action === 'exposure') need(ctx, !!d.exposure_id, 'exposure_id', 'exposure')
  if (d.action === 'technique') need(ctx, !!d.technique, 'technique', 'technique')
  if (d.action === 'route') {
    need(ctx, !!d.result_ref, 'result_ref', 'route')
    need(ctx, d.index !== undefined, 'index', 'route')
  }
  if (d.action === 'elements') need(ctx, !!d.element_ids, 'element_ids', 'elements')
  only(ctx, d.action !== 'route' && d.result_ref !== undefined, 'result_ref', "'route'")
  only(ctx, d.action !== 'route' && d.index !== undefined, 'index', "'route'")
  only(ctx, d.action !== 'elements' && d.element_ids !== undefined, 'element_ids', "'elements'")
  only(ctx, d.action !== 'hop' && d.element_id !== undefined, 'element_id', "'hop'")
  only(ctx, d.action !== 'exposure' && d.exposure_id !== undefined, 'exposure_id', "'exposure'")
  only(ctx, d.action !== 'technique' && d.technique !== undefined, 'technique', "'technique'")
  only(ctx, d.action !== 'hop' && d.action !== 'technique' && d.offset !== undefined, 'offset', "'hop' and 'technique'")
})
type Input = z.infer<typeof InputSchema>

export interface AnalysisDossierOptions {
  /** The platform reads; the live client's by default. */
  platform?: (context: ToolContext) => DossierPlatform
  /** The project root the registry is read under; the server's by default. */
  projectRoot?: () => string | null
  /** The confinement base for directory_path; the server's project root when absent. */
  baseDir?: string
}

const KIND_OF: Record<ModelExposureElement['kind'], DossierKind> = { component: 'component', securityBoundary: 'boundary', dataFlow: 'flow', dataItem: 'data_item' }
const KIND_WORDS: Record<DossierKind, string> = { component: 'component', boundary: 'boundary', flow: 'flow', data_item: 'data item' }
const NAME_MAX = 36

/** One tool call's reads: each made once. */
class CallReads {
  private exposures?: Promise<ExposureIndex>
  private facts?: Promise<ModelFacts>
  private register?: Promise<RiskRead>

  constructor(readonly platform: DossierPlatform, readonly modelId: string) {}

  /** The model's risks; never throws. */
  risks(): Promise<RiskRead> {
    return (this.register ??= readRisks(this.platform.riskRegister, this.modelId))
  }

  /** The model's facts for the risks' element names; null when the export can't be read. */
  factsOrNull(): Promise<ModelFacts | null> {
    return this.model().catch(() => null)
  }

  index(): Promise<ExposureIndex> {
    return (this.exposures ??= this.platform.listExposures(this.modelId).then(indexExposures))
  }

  model(): Promise<ModelFacts> {
    return (this.facts ??= this.platform.exportModel(this.modelId).then(modelFacts))
  }

  /**
   * The facts of `ids` this call read, for the held result: a finding citing it is refused if they differ later. Null
   * when the export can't be read: the answer is still given, and a finding citing it can't tell.
   */
  async heldFacts(ids: readonly string[]): Promise<HeldFacts | null> {
    let model: ModelFacts
    try {
      model = await this.model()
    } catch {
      return null
    }
    return captureFacts(model, await this.index(), ids)
  }

  /** The subject as a finding rests on it: whether a flow is a hidden edge needs the export, so it is read only for a flow. */
  async subject(e: ModelExposureElement): Promise<DossierSubject> {
    const kind = KIND_OF[e.kind]
    const hidden = kind === 'flow' ? (await this.model()).get(e.id)?.hiddenEdge === true : false
    return { id: e.id, kind, hidden_edge: hidden }
  }
}

const kindWords = (s: DossierSubject): string => (s.hidden_edge ? 'hidden-edge flow' : KIND_WORDS[s.kind])

function pageWords(shown: number, total: number, offset: number): string {
  return `showing ${shown} of ${total}${offset > 0 && shown > 0 ? ` from ${offset + 1}` : ''}`
}

function rowLine(n: number, r: ModelExposureRow, short: (id: string) => string): string {
  const marks = [r.lifecycle, ...(r.stale ? ['stale'] : []), ...(r.createdBy === 'USER' ? ['created by a person'] : [])]
  const techniques = techniquesOf(r)
  return `  ${n}  ${named(r.name, r.id, short, NAME_MAX)}  ${marks.join(', ')}${techniques.length ? ` | ${techniques.slice(0, 3).map((t) => neutral(t)).join(' ')}` : ''}`
}

function localLines(local: LocalJoin | null): string[] {
  if (!local) return ['  local copy: none linked, so no crown-jewel reason or sources']
  const lines = local.jewel_reasons.map((j) => `  crown jewel: ${neutral(j)}`)
  if (local.locators.length) lines.push(`  sources: ${local.locators.map(neutral).join(', ')}`)
  if (local.locators_left_out) lines.push(`  ${local.locators_left_out} ${local.locators_left_out === 1 ? 'locator' : 'locators'} left out`)
  return lines
}

/** Said once in a route's or elements' header, since every block's controls line says coverage is not checked. */
const COVERAGE_NOTE = "Coverage is not checked per element: the platform's gap read leaves out the exposures of an element with a control."

/** The kinds 'elements' shows a block for. */
const BLOCK_KINDS = new Set<DossierKind>(['component', 'boundary'])

/** Why the exposure read gave no result, in the words a block's "not checked" carries. */
const UNCHECKED: Record<ModelExposureReadError['code'], string> = {
  model_too_large: 'the model is too large to read at once',
  read_timed_out: 'the exposure read timed out',
  bad_answer: "the platform's exposure answer was malformed",
  model_not_found: 'the platform has no such model',
}

/** The model's facts, or the refusal when the export read fails; `pointer` is said after the reason. */
async function modelOr(reads: CallReads, pointer: string): Promise<{ facts: ModelFacts } | { refusal: ToolResult }> {
  try {
    return { facts: await reads.model() }
  } catch (err) {
    const why = err instanceof Error ? err.message : 'the export failed'
    return { refusal: coded('model_read_failed', `the model could not be read: ${why}.${pointer}`) }
  }
}

/** The exposure index, or null with the reason when the read failed: the counts are then not checked. */
async function exposuresOf(reads: CallReads): Promise<{ index: ExposureIndex | null; reason?: string }> {
  try {
    return { index: await reads.index() }
  } catch (err) {
    if (err instanceof ModelExposureReadError) return { index: null, reason: UNCHECKED[err.code] ?? err.code }
    throw err
  }
}

function elementData(e: ElementFacts, facts: ModelFacts, risks: RiskRead) {
  return {
    id: e.id,
    name: e.name,
    class_name: e.className,
    crown_jewel: e.crownJewel,
    exposures: e.exposures,
    techniques: e.techniques,
    coverage: e.coverage,
    monitoring: e.monitoring,
    open_risks: openRisksData(risks, e.id, facts),
  }
}

/** An element's block facts with the open risks on it. */
const withRisks = (e: ElementFacts, read: RiskRead): ElementFacts => ({ ...e, openRisks: openRisksOn(read, e.id) })

/**
 * The open-risks line under a subject, when it has any. Under one exposure, the risks on its element are split: those
 * whose evidence carries the exposure, and those on the element only.
 */
function risksLine(read: RiskRead, id: string, indent: string, exposureId?: string): string[] {
  const on = openRisksOn(read, id)
  if (!on.length) return []
  if (exposureId === undefined) return [`${indent}open risks: ${quotedRiskList(on)}`]
  const carries = on.filter((r) => r.anchor_ids.includes(exposureId))
  const elementOnly = on.filter((r) => !r.anchor_ids.includes(exposureId))
  return [
    ...(carries.length ? [`${indent}open risks carrying this exposure: ${quotedRiskList(carries)}`] : []),
    ...(elementOnly.length ? [`${indent}open risks on its element only: ${quotedRiskList(elementOnly)}`] : []),
  ]
}

/** The register's state line at an answer's end, when its read was not full. */
const riskEnd = (read: RiskRead): string[] => riskStateLines(read).map((l) => `  ${l}`)

/** Every boundary a route crosses, once each, in the order first crossed. */
function uniqueCrossings(hops: HopFacts[]): Crossing[] {
  const seen = new Map<string, Crossing>()
  for (const c of hops.flatMap((h) => h.crossings)) if (!seen.has(c.boundaryId)) seen.set(c.boundaryId, c)
  return [...seen.values()]
}

export class AnalysisDossierTool extends ClientDependentTool<Input> {
  readonly name = 'analysis_dossier'
  readonly description = [
    "What the platform holds about one part of a threat model, on demand, as lines to show unchanged and a result_ref a finding can cite.",
    "'hop' (element_id) lists an element's, flow's or boundary's exposures, pending first, 15 a page (offset from next_offset).",
    "'exposure' (exposure_id) gives its evidence, its disposition and which disposition case applies, with the command to run: the analysis never writes a disposition. With the knowledge graph, it adds the rule behind the exposure evaluated on the element's platform values; its threat names may not appear in a finding.",
    "'technique' (an ATT&CK or ATLAS id) lists the elements and flows with live exposures carrying it, 15 a page.",
    "'route' (result_ref of an analysis_graph routes answer, index = its \"Route <i>\" number) shows that route element by element: each element's class, exposures, controls assigned and monitoring, and before it every edge of the hop into it and every boundary crossed, with their own exposures.",
    "'elements' (element_ids, 1 to 12 components or boundaries) shows the same block for each.",
    "With a linked local copy, the scope's crown-jewel reason and the files discovery read for the element.",
    "Each element shown names the open risks of the platform's risk register on it.",
  ].join(' ')
  readonly inputSchema = InputSchema

  constructor(private readonly options: AnalysisDossierOptions = {}) {
    super()
  }

  async execute(input: Input, context: ToolContext): Promise<ToolResult> {
    let modelId: string
    let dir: string | null
    try {
      if (input.directory_path !== undefined) {
        dir = await validatePathConfinement(input.directory_path, this.options.baseDir)
        modelId = await platformModelOf(dir)
        if (input.model_id && input.model_id !== modelId) {
          return coded('model_mismatch', `${input.directory_path} is a copy of platform model ${modelId}, not ${input.model_id}`)
        }
      } else {
        modelId = input.model_id!
        const root = this.options.projectRoot ? this.options.projectRoot() : (getProjectRoot()?.root ?? null)
        dir = root ? await localCopyOf(modelId, root) : null
      }
    } catch (err) {
      if (err instanceof TriageModelError) return coded(err.code, err.message)
      return coded('model_unknown', err instanceof Error ? err.message : 'the model could not be named')
    }

    const platform = this.options.platform ? this.options.platform(context) : livePlatform(context.apolloClient!)
    const reads = new CallReads(platform, modelId)
    try {
      if (input.action === 'hop') return await this.hop(reads, input.element_id!, input.offset ?? 0, dir)
      if (input.action === 'exposure') return await this.exposure(reads, input.exposure_id!, dir)
      if (input.action === 'route') return await this.route(reads, input.result_ref!, input.index!, dir)
      if (input.action === 'elements') return await this.elements(reads, input.element_ids!)
      return await this.technique(reads, input.technique!.toUpperCase(), input.offset ?? 0)
    } catch (err) {
      if (err instanceof ModelExposureReadError) return coded(err.code, err.message)
      throw err
    }
  }

  private async hop(reads: CallReads, elementId: string, offset: number, dir: string | null): Promise<ToolResult> {
    const index = await reads.index()
    const element = index.elements.get(elementId)
    if (!element) return coded('unknown_element', `the model has no element, flow or boundary ${elementId}`, { ids: [elementId] })
    const subject = await reads.subject(element)
    const rows = hopOrder(index.byElement.get(elementId) ?? [])
    const page = rows.slice(offset, offset + DOSSIER_PAGE)
    const local = dir ? await localJoin(dir, { id: element.id, kind: subject.kind, name: element.name }) : null
    const short = shortIdsOf([element.id, ...page.map((r) => r.id)])
    const risks = await reads.risks()

    const body = [
      `Move 6 exposures on ${named(element.name, element.id, short, NAME_MAX)} | ${pageWords(page.length, rows.length, offset)}, pending first`,
      `  ${kindWords(subject)} | exposures: ${exposureWords(countsOf(rows))}`,
      ...risksLine(risks, element.id, '  '),
      ...(rows.length === 0 ? ['  no exposures on this element'] : page.map((r, i) => rowLine(offset + i + 1, r, short))),
      ...localLines(local),
      ...riskEnd(risks),
    ]
    const held: HopHeld = { subject, rows: page.map((r) => ({ exposure_id: r.id, techniques: techniquesOf(r) })), offset }
    const facts = await reads.heldFacts([element.id])
    const model = await reads.factsOrNull()
    const ref = storeResult(reads.modelId, { tool: 'analysis_dossier', action: 'hop', move: '6', params: { element_id: elementId, offset }, result: held, fingerprint: null, contract: null, moduleVersion: null, facts })
    const next = offset + page.length < rows.length ? { next_offset: offset + page.length } : {}
    return {
      success: true,
      data: {
        model_id: reads.modelId,
        lines: fenced(wrapLines(body)),
        risks: riskStatus(risks),
        subject: { id: element.id, name: element.name, kind: subject.kind, hidden_edge: subject.hidden_edge },
        open_risks: openRisksData(risks, element.id, model),
        rows: page.map((r) => ({ exposure_id: r.id, name: r.name, lifecycle: r.lifecycle, stale: r.stale, user_created: r.createdBy === 'USER', techniques: techniquesOf(r) })),
        counts: countsOf(rows),
        total: rows.length,
        offset,
        ...next,
        local,
        result_ref: ref,
      },
    }
  }

  private async exposure(reads: CallReads, exposureId: string, dir: string | null): Promise<ToolResult> {
    const index = await reads.index()
    const row = index.byId.get(exposureId)
    if (!row) return coded('exposure_not_found', `the model has no exposure ${exposureId}`)
    const element = index.elements.get(row.element.id) ?? { id: row.element.id, name: row.element.name, kind: row.element.kind }
    const subject = await reads.subject(element)
    const evidence = await reads.platform.exposureEvidence(exposureId)
    const kase = caseOf(row, index.list.rows, dir !== null)
    const local = dir ? await localJoin(dir, { id: element.id, kind: subject.kind, name: element.name }) : null
    const kg = await this.knowledgeGraph(reads, row)
    const short = shortIdsOf([row.id, element.id])
    const techniques = techniquesOf(row)
    const disposition = row.dispositionKind
      ? { kind: row.dispositionKind, reason: row.dispositionReason, by: row.dispositionedBy, at: row.dispositionedAt }
      : null
    const risks = await reads.risks()

    const body = [
      `Move 6 exposure ${named(row.name, row.id, short, NAME_MAX)} on ${named(element.name, element.id, short, 24)}`,
      `  ${kindWords(subject)} | ${row.lifecycle}${row.stale ? ', stale' : ''} | created by ${row.createdBy === 'USER' ? 'a person' : 'the platform'}${techniques.length ? ` | ${techniques.map((t) => neutral(t)).join(' ')}` : ''}`,
      ...risksLine(risks, element.id, '  ', row.id),
      `  disposition: ${disposition ? `${neutral(disposition.kind)}${disposition.reason ? ` | ${neutral(disposition.reason)}` : ''}` : 'none'}`,
      `  case ${kase.row}: ${neutral(kase.says)}`,
      ...(kase.copyOf ? [`  ${neutral(kase.copyOf)}`] : []),
      `  knowledge graph: ${kg.line}`,
      ...localLines(local),
      ...riskEnd(risks),
    ]
    const held: ExposureHeld = { subject, exposure_id: row.id, techniques }
    const facts = await reads.heldFacts([element.id])
    const model = await reads.factsOrNull()
    const ref = storeResult(reads.modelId, { tool: 'analysis_dossier', action: 'exposure', move: '6', params: { exposure_id: exposureId }, result: held, fingerprint: null, contract: null, moduleVersion: null, facts })
    return {
      success: true,
      data: {
        model_id: reads.modelId,
        lines: fenced(wrapLines(body)),
        risks: riskStatus(risks),
        exposure: {
          id: row.id, name: row.name, lifecycle: row.lifecycle, stale: row.stale, created_by: row.createdBy, user_created: row.createdBy === 'USER',
          score: row.score, attack_vector: row.attackVector, disposition, techniques,
          element: { id: element.id, name: element.name, kind: subject.kind, hidden_edge: subject.hidden_edge },
        },
        evidence: evidence
          ? {
              description: row.description, references: evidence.references ?? null, mitigation_suggestions: evidence.mitigationSuggestions ?? null,
              detection_methods: evidence.detectionMethods ?? null, tags: evidence.tags ?? [],
            }
          : null,
        case: { row: kase.row, says: kase.says, ...(kase.copyOf ? { copy_of: kase.copyOf } : {}) },
        knowledge_graph: kg.data,
        local,
        open_risks: openRisksData(risks, element.id, model),
        result_ref: ref,
      },
      ...(kg.warning ? { warnings: [kg.warning] } : {}),
    }
  }

  /**
   * The rule behind the exposure, with the knowledge graph: its condition evaluated on the element's platform values
   * (never the agent's), and the threats it addresses. What it shows is remembered for the findings' term check.
   */
  private async knowledgeGraph(reads: CallReads, row: ModelExposureRow): Promise<{ line: string; data: Record<string, unknown>; warning?: string }> {
    const unavailable = (reason: string) => ({ line: `not checked (${neutral(reason)})`, data: { regime: 'unavailable', reason } })
    try {
      const probe = await reads.platform.kgProbe()
      if (probe.regime === 'kg_absent') return { line: `not checked (${probe.reason})`, data: { regime: 'kg_absent', reason: probe.reason } }
      const element = (await reads.model()).get(row.element.id)
      if (!element?.classId) return { line: 'not checked (the element has no class)', data: { regime: 'kg_present', rule_found: false, reason: 'no_class' } }
      const rules = await reads.platform.kgRules(element.classId)
      const rule = rules.find((r) => r.name === row.name)
      if (!rule) return { line: 'no rule of its class has this name', data: { regime: 'kg_present', rule_found: false, covered: rules.length > 0 } }
      const chain = buildKgChain([rule], element.classId, rule.name)
      if (!chain.covered) return { line: 'no rule of its class has this name', data: { regime: 'kg_present', rule_found: false, covered: false } }
      const groups = parseConditionGroups(rule.conditionGroups)
      const evaluation = explainConditionGroups(groups, element.attributes)
      // A field of the element is any field of its class, answered or not: on a model kept only on the platform, an
      // unanswered field is absent from its attributes. Without the class, only what is recorded and the floor count.
      const classFields = await classFieldsOf(reads.platform, element.classId, element.kind)
      const fields = new Set([...(classFields ?? []), ...Object.keys(element.attributes), ...Object.keys(FLOOR_KEYS)])
      const warning = classFields
        ? undefined
        : `the fields of class ${element.classId} couldn't be read, so only the element's recorded attributes and the floor keys count as its fields: a finding naming another field of the class may be refused`
      recordShown(reads.modelId, {
        threatNames: chain.threats.map((t) => t.name).filter((n): n is string => !!n),
        conditionKeys: groups.flat().map((p) => p.attribute).filter((key) => !fields.has(key)),
        exposureNames: [row.name],
      })
      const held = evaluation.satisfied.length
      return {
        line: `rule found; ${held} of ${groups.length} condition ${groups.length === 1 ? 'group holds' : 'groups hold'} on the platform values`,
        data: {
          regime: 'kg_present', rule_found: true,
          rule: { ruleId: rule.ruleId, name: rule.name, kind: rule.kind, conditionGroups: chain.rules[0]?.conditionGroups ?? groups },
          threats: chain.threats.map((t) => ({ slug: t.slug, name: t.name, techniqueIds: t.techniqueIds })),
          evaluation,
        },
        ...(warning ? { warning } : {}),
      }
    } catch (err) {
      if (err instanceof ModelExposureReadError) throw err
      return unavailable(err instanceof Error ? err.message : 'the knowledge graph could not be read')
    }
  }

  private async route(reads: CallReads, ref: string, index: number, dir: string | null): Promise<ToolResult> {
    const found = heldRoute(reads.modelId, ref, index)
    if (!found.ok) {
      if (found.error === 'index_out_of_range') {
        return coded(found.error, `that result has ${found.routes} ${found.routes === 1 ? 'route' : 'routes'}: give a "Route <i>" number its answer printed, 0 to ${found.routes! - 1}`, { routes: found.routes })
      }
      return coded(found.error, found.error === 'result_ref_unknown'
        ? 'this server holds no such result for the model (results are kept per process): run the routes query again'
        : 'that result is not an analysis_graph routes answer: run the routes query again')
    }
    const model = await modelOr(reads, " analysis_graph's route lines show the route itself.")
    if ('refusal' in model) return model.refusal
    const { index: exposures, reason } = await exposuresOf(reads)
    const { accepted } = await verifiedDecisions(dir)
    const isAcc = (flow: HiddenEdgeFlow) => isAccepted({ accepted }, flow)
    const { route, result, source } = found
    const joined = joinRoute(route, result, routeFactsOf(model.facts, exposures, isAcc))
    if (!joined.ok) {
      const what = [
        ...(joined.missing.length ? [`it no longer holds ${joined.missing.join(', ')}`] : []),
        ...joined.moved.map((id) => `${id} no longer joins its hop`),
      ]
      return coded('model_changed', `the model changed after this result was computed: ${what.join('; ')}. Run the routes query again`, { missing: joined.missing, moved: joined.moved })
    }
    const risks = await reads.risks()
    const hops = joined.join.hops
    const elements = joined.join.elements.map((e) => withRisks(e, risks))
    const short = shortIdsOf([...route.hops.map((h) => h.elementId), ...hops.flatMap((h) => [...h.edges.map((e) => e.id), ...h.crossings.map((c) => c.boundaryId)])])
    const first = elements[0]!
    const last = elements[elements.length - 1]!
    const body = [
      `Move 5 Route ${index}, ${route.hopCount} ${route.hopCount === 1 ? 'hop' : 'hops'} | ${named(first.name, first.id, short, 24)} to ${named(last.name, last.id, short, 24)}`,
      `  ${basisLine(routeBasisOf(route, result, short, isAcc))}`,
      ...(route.passesThroughStandIn ? ['  The route passes through a stand-in for another model.'] : []),
      ...(reason ? [`  Exposures: not checked (${neutral(reason)}).`] : []),
      `  ${COVERAGE_NOTE}`,
      ...routeBlockLines({ elements, hops }, short, reason),
      ...riskEnd(risks),
    ]

    const parts = routeParts(route, result.edges)
    const rows = exposures ? parts.flatMap((p) => exposures.byElement.get(p.id) ?? []) : []
    const hiddenTechniques = hops.flatMap((h) => h.edges.flatMap((e) => (e.kind === 'hidden' ? e.techniques : [])))
    const held: RouteHeld = {
      source: { result_ref: ref, index, action: source.action, params: source.params },
      parts,
      exposure_ids: [...new Set(rows.map((r) => r.id))],
      techniques: [...new Set([...rows.filter(isLive).flatMap(techniquesOf), ...hiddenTechniques])],
    }
    // The route is the graph result's: it is held on the graph state that result was computed on, with the facts of
    // every part it rests on as they were when shown.
    const stored = storeResult(reads.modelId, {
      tool: 'analysis_dossier', action: 'route', move: '5', params: { result_ref: ref, index }, result: held,
      fingerprint: source.fingerprint, contract: source.contract, moduleVersion: source.moduleVersion,
      facts: captureFacts(model.facts, exposures, parts.map((p) => p.id)),
    })
    return {
      success: true,
      data: {
        model_id: reads.modelId,
        lines: fenced(wrapLines(body)),
        risks: riskStatus(risks),
        move: 5,
        source: { result_ref: ref, index },
        route: { basis: route.basis, hops: route.hopCount, path: route.hops.map((h) => h.elementId) },
        elements: elements.map((e) => elementData(e, model.facts, risks)),
        edges: hops.flatMap((h) => h.edges.map((e) => (e.kind === 'flow'
          ? { id: e.id, kind: 'flow', exposures: e.exposures }
          : { id: e.id, kind: 'hidden', accepted: e.accepted && !!e.edgeKind }))),
        boundaries: uniqueCrossings(hops).map((c) => ({ id: c.boundaryId, exposures: c.exposures })),
        ...(reason ? { exposures_not_checked: reason } : {}),
        result_ref: stored,
      },
    }
  }

  private async elements(reads: CallReads, asked: string[]): Promise<ToolResult> {
    const ids = [...new Set(asked)]
    const model = await modelOr(reads, '')
    if ('refusal' in model) return model.refusal
    const unknown = ids.filter((id) => !model.facts.has(id))
    if (unknown.length) return coded('unknown_element', `the model has no element ${unknown.join(', ')}`, { ids: unknown })
    const notBlocks = ids.filter((id) => !BLOCK_KINDS.has(model.facts.get(id)!.kind))
    if (notBlocks.length) {
      return coded('not_an_element', `${notBlocks.join(', ')} ${notBlocks.length === 1 ? 'is a flow or data item' : 'are flows or data items'}: 'elements' takes components and boundaries; 'hop' lists a flow's exposures`, { ids: notBlocks })
    }
    const { index: exposures, reason } = await exposuresOf(reads)
    const listed = ids.map((id) => model.facts.get(id)!)
    const risks = await reads.risks()
    const facts = listed.map((e) => withRisks(elementFactsOf(e, exposures), risks))
    const short = shortIdsOf(ids)
    const body = [
      `Move 6 elements | ${ids.length} shown`,
      ...(reason ? [`  Exposures: not checked (${neutral(reason)}).`] : []),
      `  ${COVERAGE_NOTE}`,
      ...facts.flatMap((f, i) => elementBlock(f, short, i, reason)),
      ...riskEnd(risks),
    ]
    const held: ElementsHeld = {
      elements: listed.map((e) => {
        const rows = exposures?.byElement.get(e.id) ?? []
        return { id: e.id, kind: e.kind, hidden_edge: false, exposure_ids: rows.map((r) => r.id), techniques: [...new Set(rows.filter(isLive).flatMap(techniquesOf))] }
      }),
    }
    const stored = storeResult(reads.modelId, {
      tool: 'analysis_dossier', action: 'elements', move: '6', params: { element_ids: ids }, result: held,
      fingerprint: null, contract: null, moduleVersion: null, facts: captureFacts(model.facts, exposures, ids),
    })
    return {
      success: true,
      data: {
        model_id: reads.modelId,
        lines: fenced(wrapLines(body)),
        risks: riskStatus(risks),
        move: 6,
        elements: facts.map((e) => elementData(e, model.facts, risks)),
        ...(reason ? { exposures_not_checked: reason } : {}),
        result_ref: stored,
      },
    }
  }

  private async technique(reads: CallReads, technique: string, offset: number): Promise<ToolResult> {
    const index = await reads.index()
    const holders = holdersOf(index, technique)
    const page = holders.slice(offset, offset + DOSSIER_PAGE)
    const listed = await Promise.all(page.map(async (h) => ({ ...h, subject: await reads.subject(h.element) })))
    const short = shortIdsOf(page.map((h) => h.element.id))
    const risks = await reads.risks()
    const body = [
      `Move 8 where ${technique} applies | ${pageWords(page.length, holders.length, offset)} elements and flows`,
      ...(holders.length === 0
        ? [`  No live exposure carries ${technique} or its sub-techniques.`]
        : listed.flatMap((h, i) => [
            `  ${offset + i + 1}  ${named(h.element.name, h.element.id, short, NAME_MAX)}  ${kindWords(h.subject)} | ${h.rows.length} live ${h.rows.length === 1 ? 'exposure' : 'exposures'}`,
            ...risksLine(risks, h.element.id, '       '),
          ])),
      ...riskEnd(risks),
    ]
    const held: TechniqueHeld = { technique, elements: listed.map((h) => ({ ...h.subject, exposure_ids: h.rows.map((r) => r.id) })), offset }
    const facts = await reads.heldFacts(listed.map((h) => h.element.id))
    const model = await reads.factsOrNull()
    const ref = storeResult(reads.modelId, { tool: 'analysis_dossier', action: 'technique', move: '8', params: { technique, offset }, result: held, fingerprint: null, contract: null, moduleVersion: null, facts })
    const next = offset + page.length < holders.length ? { next_offset: offset + page.length } : {}
    return {
      success: true,
      data: {
        model_id: reads.modelId,
        lines: fenced(wrapLines(body)),
        risks: riskStatus(risks),
        technique,
        elements: listed.map((h) => ({
          id: h.element.id, name: h.element.name, kind: h.subject.kind, hidden_edge: h.subject.hidden_edge, exposure_ids: h.rows.map((r) => r.id),
          open_risks: openRisksData(risks, h.element.id, model),
        })),
        total: holders.length,
        offset,
        ...next,
        result_ref: ref,
      },
    }
  }
}

/** The instance the server registers. */
export const analysisDossierTool = new AnalysisDossierTool()
