/**
 * findings: the person's findings about a platform model's architecture, kept in the working folder at
 * `threat-analysis/<slug>/findings.yaml`, found by the platform model id.
 *
 * - `add` records one finding. Its evidence is query results this server returned (`result_ref`s, held in memory
 *   by `refs.ts`) and/or element ids the person named. The server fills the move, the params, the claim class, what
 *   the finding rests on, the keyed fact digests, the fingerprint, the exposures and the techniques; the agent gives
 *   only the category and the person's words (title, claim, recommendation, note, owner), each one line, bounded,
 *   and free of knowledge-graph terms shown in this session. The first file for a model also writes the ignore rule
 *   that keeps findings out of git, and every add that creates a file says so. An answer the model has moved on from
 *   is refused (`result_stale`): a dossier answer whose captured facts differ now, a graph answer on another graph
 *   state; one that can't be compared is recorded with a warning.
 * - `list` shows each finding with its freshness, the summary line and the git rule, neutralised and framed, since
 *   the file may come from a cloned repository. Each open or agreed finding names the open risks of the platform's
 *   register on the elements it rests on; the data lists each such risk once, and every finding names its risks by
 *   id. A register that can't be read is one line, and the findings are still listed.
 * - `recheck` takes one finding, the stale ones or every open and agreed one. Each graph question its evidence records
 *   (a dossier route's through the routes question it came from) is asked again through the graph port, one question
 *   once and one call at a time, and the answer compared with what the finding recorded (`findings/recheck.ts`);
 *   every id it rests on is read again and compared with its digests. The outcome is "still holds", "result differs",
 *   "not found now" or "not checked (<reason>)". Only "still holds" writes: the finding's fingerprint and digests are
 *   re-baselined to the model now. No status is ever changed.
 *
 * The element facts and the evidence come from the platform through the session's client (`dossier/sources.ts`), the
 * graph's fingerprint from the graph module; tests pass their own `FindingSources`.
 */

import { z } from 'zod'
import { ClientFreeTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, need, only, PLATFORM_ID } from './input-rules.js'
import { checkedTexts, modelIdOf, readFailure, workingFolderOf } from '../analysis/findings/tool-input.js'
import { lookupResult, type HeldResult } from '../analysis/refs.js'
import { FindingsDocument } from '../analysis/findings/document.js'
import { lookupFindings, slugFor, writeBlock } from '../analysis/findings/lookup.js'
import { readAnalysisFile, writeAnalysisFile } from '../analysis/findings/writer.js'
import { FINDINGS_DIR, FINDINGS_FILE, FindingsFileError, IGNORE_FILE } from '../analysis/findings/paths.js'
import { ignoreRuleText, ignoreStateOf, type IgnoreState } from '../analysis/findings/gitignore.js'
import { CATEGORIES, FACT_CATEGORIES, findingEntryCheck, RISK_REF_MAX, type Evidence, type FactCategory, type FindingEntry, type ModelFingerprint, type RecordedRisk, type RestKind, type RestsOn } from '../analysis/findings/schema.js'
import { NO_TERMS_SHOWN, type ShownTerms } from '../analysis/findings/terms.js'
import { canonical, changedCategories, factDigests, factKey, factKeyId, type ElementFacts, type ElementKind } from '../analysis/findings/facts.js'
import type { HeldFacts } from '../analysis/dossier/facts.js'
import { citesExposures, claimClassOf, freshnessOf, type StoredFinding } from '../analysis/findings/claims.js'
import type { FindingSources } from '../analysis/findings/sources.js'
import { ask, combine, compareFound, foundOf, howText, notAnsweredReason, questionOf, recordedFound, routeEvidenceParams, type GraphResult, type How, type PieceOutcome } from '../analysis/findings/recheck.js'
import type { Run, RunOptions } from '../analysis/graph/run.js'
import { findingsLines, OTHER_MACHINE, recheckLines, RECHECKED_STATUSES, toRecheck, type FindingRow, type Freshness, type RaisedRisk, type RecheckRow } from '../analysis/render/findings.js'
import { cutEnd } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { MAX_RESTS } from '../analysis/dossier/evidence.js'
import { createFindingSources } from '../analysis/dossier/sources.js'
import { shownTerms } from '../analysis/dossier/kg-shown.js'
import { currentFingerprint } from '../analysis/graph/fingerprint.js'
import { DOSSIER_ROW_MAX, livePlatform } from './analysis-dossier.tool.js'
import { openRisksOn, readRisks, registerReadOf, riskData, riskStateLines, riskStatus, RISKS_NAMED, type ElementNames, type HeldRisk, type RegisterRead, type RiskData, type RiskRead, type RiskReadWithRecorded } from '../analysis/risks.js'
import { coverageOf } from '../analysis/raise.js'

/**
 * At most this many pieces of evidence, named elements, and ids rested on in one finding (the file is capped). The
 * last is the cap one cited result may rest on, so a finding never rests on more than its widest citation could.
 */
export const FINDING_LIMITS = { evidence: 12, elements: 12, restsOn: MAX_RESTS } as const

const TEXT_INPUT = z.string().max(4000)
const RESULT_REF = z.string().regex(/^r-[0-9a-f]{16}$/, 'a result_ref is one this server returned')

const InputSchema = z.object({
  action: z.enum(['list', 'add', 'recheck']).describe("'list' shows the findings with their freshness; 'add' records one finding; 'recheck' asks each finding's questions again and compares"),
  model_id: PLATFORM_ID.optional().describe('The platform model; without it, the linked local copy in directory_path names it'),
  directory_path: z.string().max(4096).optional().describe('A linked local copy of the model; with model_id, a copy of that model'),
  evidence: z.array(z.object({
    result_ref: RESULT_REF,
    index: z.number().int().min(0).max(DOSSIER_ROW_MAX).optional(),
    target: z.number().int().min(0).max(1000).optional(),
  }).strict()).max(FINDING_LIMITS.evidence).optional()
    .describe("For 'add': query results this server returned, each with the number its lines print for the route, row or target where the result has several: index for a route (\"Route <i>\"), a reached row, a choke-points target, or a dossier hop's or technique's row (the number its row prints, on a later page too); target for a routes answer's \"Target <i>\""),
  element_ids: z.array(PLATFORM_ID).max(FINDING_LIMITS.elements).optional().describe("For 'add': elements the person named, for an observation no query produced"),
  category: z.enum(CATEGORIES).optional().describe("For 'add': the finding's category, as proposed; the person may change it"),
  title: TEXT_INPUT.optional().describe("For 'add': one line, in the person's words where they gave them"),
  claim: TEXT_INPUT.optional().describe("For 'add': the conclusion, one line"),
  recommendation: TEXT_INPUT.optional().describe("For 'add': optional, one line"),
  note: TEXT_INPUT.optional().describe("For 'add': optional, one line"),
  owner: TEXT_INPUT.optional().describe("For 'add': optional, who owns it"),
  finding_id: z.string().regex(/^F-\d{3,9}$/).optional().describe("For 'recheck': one finding"),
  which: z.enum(['stale', 'all']).optional().describe("For 'recheck': the open and agreed findings that are not unchanged ('stale'), or all of them ('all')"),
}).strict().superRefine((d, ctx) => {
  if (!d.model_id && !d.directory_path) need(ctx, false, 'model_id', d.action)
  if (d.action === 'recheck') {
    need(ctx, d.finding_id !== undefined || d.which !== undefined, 'finding_id or which', 'recheck')
    if (d.finding_id !== undefined && d.which !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'give finding_id or which, not both', path: ['which'] })
  }
  const adding = d.action === 'add'
  if (adding) {
    need(ctx, !!d.category, 'category', 'add')
    need(ctx, d.title !== undefined, 'title', 'add')
    need(ctx, d.claim !== undefined, 'claim', 'add')
    need(ctx, !!(d.evidence?.length || d.element_ids?.length), 'evidence', 'add')
  }
  const addOnly = [d.evidence, d.element_ids, d.category, d.title, d.claim, d.recommendation, d.note, d.owner].some((v) => v !== undefined)
  only(ctx, !adding && addOnly, 'evidence, element_ids, category and the text fields', "'add'")
  only(ctx, d.action !== 'recheck' && (d.finding_id !== undefined || d.which !== undefined), 'finding_id and which', "'recheck'")
})
type Input = z.infer<typeof InputSchema>

export interface FindingsToolOptions {
  /** Where the facts and the fingerprint come from; a reason string when they can't be had for this call. */
  sources: (context: ToolContext) => FindingSources | string
  /** The platform's risk register read, for the open risks `list` names; asked only once `sources` gave sources. */
  register: (context: ToolContext) => RegisterRead
  /** The knowledge-graph terms the dossier showed for a model in this process. */
  shownTerms?: (modelId: string) => ShownTerms
  /** The folder `threat-analysis/` is in: the project root. Set by the server, never from tool input. */
  workingFolder?: () => string
  /** The confinement base; the server's project root when absent. */
  baseDir?: string
  /** The time written as created and updated. */
  now?: () => Date
  /** How a recheck's graph calls wait and time out; tests replace them. */
  run?: RunOptions
}

const REST_KIND: Record<ElementKind, RestKind> = { component: 'element', data_item: 'element', boundary: 'boundary', flow: 'flow', hidden_flow: 'inferred' }

export class FindingsTool extends ClientFreeTool<Input> {
  readonly name = 'findings'
  readonly description = [
    "The person's findings about a platform model's architecture, in threat-analysis/<slug>/findings.yaml of the working folder.",
    "'add' records one finding from query results this server returned (result_ref) and/or elements the person named; the server fills what it rests on and its fact digests, and you give only the category and the person's words, one line each.",
    "Text naming a knowledge-graph term shown in this session is refused: say it in the person's own words.",
    "'list' shows each finding's freshness (unchanged, facts changed, structure changed, analysis engine changed, evidence removed, can't tell), the open risks of the platform's risk register on its elements, and what to recheck.",
    "'recheck' asks each finding's questions again and reads its facts again: still holds (the finding is re-baselined), result differs, not found now, or not checked; it never changes a status.",
  ].join(' ')
  readonly inputSchema = InputSchema

  constructor(private readonly options: FindingsToolOptions) {
    super()
  }

  private workingFolder(): string {
    return workingFolderOf(this.options.workingFolder)
  }

  async execute(input: Input, context: ToolContext): Promise<ToolResult> {
    const sources = this.options.sources(context)
    if (typeof sources === 'string') return coded('not_available', sources)
    const named = await modelIdOf(input, this.options.baseDir)
    if (!('modelId' in named)) return coded(named.code, named.message)
    const { modelId } = named
    try {
      if (input.action === 'add') return await this.add(input, modelId, sources)
      // The register is made inside the read `readRisks` guards: a factory that throws is a register not checked.
      if (input.action === 'list') return await this.list(modelId, sources, (id) => this.options.register(context)(id))
      return await this.recheck(input, modelId, sources, { ...this.options.run, client: context.apolloClient })
    } catch (err) {
      if (err instanceof FindingsFileError) return coded(err.code, err.message)
      throw err
    }
  }

  private async add(input: Input, modelId: string, sources: FindingSources): Promise<ToolResult> {
    const checked = checkedTexts(input, this.options.shownTerms?.(modelId) ?? NO_TERMS_SHOWN)
    if ('refusal' in checked) return coded(checked.refusal.code, checked.refusal.message, { field: checked.refusal.field })
    const { texts } = checked

    // The evidence: only what this server returned, read from its own record.
    const evidence: Evidence[] = []
    const rests = new Map<string, RestKind>()
    const exposureIds = new Set<string>()
    const techniques = new Set<string>()
    const held: HeldResult[] = []
    const cited: Array<{ held: HeldResult; ids: string[] }> = []
    for (const piece of input.evidence ?? []) {
      const found = lookupResult(modelId, piece.result_ref)
      if (!found.ok) return coded(found.error, 'that result_ref is not one this server holds for this model: run the query again')
      const read = sources.evidenceOf(found.held, piece.index, piece.target)
      if ('problem' in read) return coded(read.code, read.problem)
      held.push(found.held)
      cited.push({ held: found.held, ids: read.restsOn.map((r) => r.id) })
      // What a recheck asks again and compares with: a dossier route keeps the routes question it came from.
      const h = found.held
      const isRoute = h.tool === 'analysis_dossier' && h.action === 'route'
      const what = foundOf(h, piece.index, piece.target)
      evidence.push({
        tool: h.tool, action: h.action, move: h.move, params: isRoute ? routeEvidenceParams(h) : h.params,
        ...(piece.index === undefined ? {} : { index: piece.index }),
        ...(piece.target === undefined ? {} : { target: piece.target }),
        ...(what ? { found: what } : {}),
      })
      for (const r of read.restsOn) if (!rests.has(r.id)) rests.set(r.id, r.kind)
      read.exposureIds.forEach((id) => exposureIds.add(id))
      read.techniques.forEach((t) => techniques.add(t))
    }
    // Only a graph result has a fingerprint; a dossier result reads no graph state, so it can't mix one.
    const graphHeld = held.filter((h): h is HeldResult & { fingerprint: string } => h.fingerprint !== null)
    const fingerprints = new Set(graphHeld.map((h) => JSON.stringify([h.fingerprint, h.contract, h.moduleVersion])))
    if (fingerprints.size > 1) return coded('evidence_mixed', 'the results were computed on different states of the model: run the queries again')

    const named = [...new Set(input.element_ids ?? [])]
    if (named.length) evidence.push({ named_elements: named })
    const ids = [...new Set([...rests.keys(), ...named])]
    if (ids.length > FINDING_LIMITS.restsOn) {
      return coded('evidence_too_wide', `this finding would rest on ${ids.length} elements and edges; at most ${FINDING_LIMITS.restsOn}: pick the route or rows it is about`)
    }
    const factsRead = await platformRead(() => sources.elementFacts(modelId, ids))
    if ('failure' in factsRead) return coded(factsRead.failure.code, factsRead.failure.message)
    const facts = factsRead.value
    const missing = ids.filter((id) => !facts.get(id))
    if (missing.length) return coded('unknown_element', `not in the model now: ${missing.join(', ')}`, { ids: missing })
    for (const id of named) if (!rests.has(id)) rests.set(id, REST_KIND[facts.get(id)!.kind])

    // Each cited answer must still describe the model: what it was computed on is compared with the model now. When
    // nothing differs, the digests written below are those of the state the answer was drawn on.
    const fingerprintNow = graphHeld.length ? await sources.fingerprint(modelId) : null
    let cantTell = false
    for (const { held: h, ids: on } of cited) {
      if (h.fingerprint !== null) {
        if (!fingerprintNow) cantTell = true
        else if (fingerprintNow.rg1 !== h.fingerprint) return stale()
        continue
      }
      if (!h.facts) {
        cantTell = true
        continue
      }
      if (on.some((id) => factsDiffer(h.facts!, id, facts.get(id)!))) return stale()
    }

    const key = await factKey(true)
    const digests = key.key
      ? Object.fromEntries(ids.map((id) => [id, factDigests(key.key!, modelId, id, facts.get(id)!)])) as Record<string, Record<FactCategory, string>>
      : null
    const first = graphHeld[0]
    const fingerprint: ModelFingerprint | null = first ? { rg1: first.fingerprint, contract: first.contract, module_version: first.moduleVersion } : null

    const nameRead = await platformRead(() => sources.modelName(modelId))
    if ('failure' in nameRead) return coded(nameRead.failure.code, nameRead.failure.message)
    const name = nameRead.value
    if (name === null) return coded('model_not_found', 'the platform has no such model')
    const workingFolder = this.workingFolder()
    const lookup = await lookupFindings(workingFolder, modelId, { baseDir: this.options.baseDir, entryCheck: findingEntryCheck })
    const block = writeBlock(lookup)
    if (block) return coded(block.code, block.message)
    const slug = slugFor(lookup, name, modelId)
    const rel = `${FINDINGS_DIR}/${slug}/${FINDINGS_FILE}`
    const doc = lookup.match?.doc ?? FindingsDocument.create(modelId, rel)

    // A new findings file: the ignore rule first, so the findings are never on disk without it.
    let gitNotice: string | undefined
    if (!lookup.match) {
      const ignore = await readAnalysisFile(workingFolder, IGNORE_FILE, this.options.baseDir)
      const state = ignoreStateOf(ignore.bytes)
      if (state === 'absent') {
        await writeAnalysisFile({ workingFolder, rel: IGNORE_FILE, content: ignoreRuleText('not_committed'), expected: '', baseDir: this.options.baseDir })
      }
      gitNotice = gitNoticeOf(state)
    }

    const at = (this.options.now?.() ?? new Date()).toISOString()
    const entry: FindingEntry = {
      title: texts.title!,
      category: input.category!,
      claim: texts.claim!,
      claim_class: claimClassOf(held.map((h) => h.move)),
      evidence,
      rests_on: ids.map((id): RestsOn => ({ id, kind: rests.get(id)! })),
      facts: digests,
      ...(key.key ? { key_id: factKeyId(key.key) } : {}),
      model_fingerprint: fingerprint,
      exposure_ids: [...exposureIds],
      techniques: [...techniques],
      status: 'open',
      ...(texts.recommendation ? { recommendation: texts.recommendation } : {}),
      ...(texts.note ? { note: texts.note } : {}),
      ...(texts.owner ? { owner: texts.owner } : {}),
      created: at,
      updated: at,
    }
    const id = doc.add({ ...entry })
    await writeAnalysisFile({ workingFolder, rel: `${slug}/${FINDINGS_FILE}`, content: doc.toString(), expected: lookup.match?.hash ?? '', baseDir: this.options.baseDir })

    const warnings: string[] = []
    if (cantTell) warnings.push("Can't tell whether the model changed since this answer.")
    if (!key.key) warnings.push(`No usable key on this machine (${key.code}): this finding's freshness will read "can't tell; recheck".`)
    return {
      success: true,
      data: { finding_id: id, file: rel, claim_class: entry.claim_class, rests_on: entry.rests_on.length, ...(gitNotice ? { git_notice: gitNotice } : {}) },
      ...(warnings.length ? { warnings } : {}),
    }
  }

  private async list(modelId: string, sources: FindingSources, register: RegisterRead): Promise<ToolResult> {
    const workingFolder = this.workingFolder()
    const lookup = await lookupFindings(workingFolder, modelId, { baseDir: this.options.baseDir, entryCheck: findingEntryCheck })
    const warnings = [
      ...lookup.skipped.map((s) => `${FINDINGS_DIR}/${s.slug} is a link and was not read`),
      ...lookup.unreadable.map((u) => `${FINDINGS_DIR}/${u.slug}/${FINDINGS_FILE} can't be read (${u.code}${u.lines.length ? `, line ${u.lines.join(', ')}` : ''})`),
    ]
    if (lookup.claimants.length > 1) return coded('claimants', `more than one findings file claims this model: ${lookup.claimants.map((s) => `${FINDINGS_DIR}/${s}`).join(', ')}`)
    const match = lookup.match
    if (!match) return { success: true, data: { file: null, findings: [], note: 'No findings for this model yet.' }, ...(warnings.length ? { warnings } : {}) }
    if (!match.doc.writable) return coded('unparsable', `${match.rel} has problems at line ${match.doc.lines.join(', ')}: fix them by hand first`)

    const stored = storedFindings(match.doc)
    const recordedIds = new Set(stored.flatMap(({ entry }) => (entry.risk ? [entry.risk.id] : [])))
    // Never throws: a register that can't be read is one line, and the findings are still listed.
    const risksRead = readRisks(register, modelId, recordedIds)
    const freshness = await freshnessReader(modelId, stored, sources)
    const risks = await risksRead
    const raised = stored.map(({ entry }) => raisedOf(entry, risks))
    // A finding's own risk is named on its own line, not again among the open risks on its elements.
    const onEach = stored.map(({ entry }) => openRisksOn(risks, entry.rests_on.map((r) => r.id)).filter((r) => r.risk_id !== entry.risk?.id))
    const named = await this.listedRisks(modelId, risks, onEach, raised, sources)
    const listed = named?.listed ?? null
    const rows: FindingRow[] = stored.map(({ id, entry }, i) => ({
      id,
      title: String(entry.title),
      status: String(entry.status),
      severity: typeof entry.severity === 'string' ? entry.severity : null,
      freshness: freshness(entry),
      openRisks: onEach[i],
      ...(raised[i] ? { raised: raised[i] } : {}),
    }))
    const ignore = ignoreStateOf((await readAnalysisFile(workingFolder, IGNORE_FILE, this.options.baseDir)).bytes)
    return {
      success: true,
      data: {
        file: match.rel,
        lines: findingsLines(rows, ignore, match.rel, riskStateLines(risks)),
        risks: listed ? { ...riskStatus(risks), listed } : riskStatus(risks),
        findings: rows.map((row, i) => ({
          id: row.id, status: row.status, freshness: row.freshness.state,
          open_risks: listed ? { risk_ids: onEach[i]!.slice(0, RISKS_NAMED).map((r) => r.risk_id), more: Math.max(0, onEach[i]!.length - RISKS_NAMED) } : null,
          risk: raisedData(stored[i]!.entry.risk, raised[i] ?? null, named?.names ?? null),
        })),
        to_recheck: rows.filter(toRecheck).map((r) => r.id),
        git: ignore,
      },
      ...(warnings.length ? { warnings } : {}),
    }
  }

  /**
   * Each open risk the findings' data names, once, by risk id: the first `RISKS_NAMED` on each finding's ids, so the
   * answer grows with the register's bounded read, never with the findings. Their elements, and those of the findings'
   * recorded risks, are named from one more element read, of only their anchors; the names are null when that read
   * fails. Null when the register wasn't read.
   */
  private async listedRisks(modelId: string, risks: RiskRead, onEach: HeldRisk[][], raised: Array<RaisedRisk | null>, sources: FindingSources): Promise<{ listed: Record<string, RiskData>; names: ElementNames | null } | null> {
    if (risks.state !== 'read') return null
    const named = new Map(onEach.flatMap((on) => on.slice(0, RISKS_NAMED)).map((r) => [r.risk_id, r]))
    const held = raised.flatMap((r) => (r?.state === 'held' ? [r.risk] : []))
    const anchors = [...new Set([...named.values(), ...held].flatMap((r) => r.anchor_ids))]
    const read = anchors.length ? await platformRead(() => sources.elementFacts(modelId, anchors)) : null
    const names = read && 'value' in read ? read.value : null
    // fromEntries makes own properties, so a risk id such as `__proto__` is kept as a key like any other.
    return { listed: Object.fromEntries([...named].map(([id, risk]) => [id, riskData(risk, names)])), names }
  }

  /**
   * One finding, the stale ones or all standing ones: each piece of graph evidence asked again as recorded (one
   * question once per call, one call at a time), every id it rests on read again and compared with its digests. A
   * finding that still holds is re-baselined (its fingerprint and digests, never its status or `updated`); nothing
   * else is written.
   */
  private async recheck(input: Input, modelId: string, sources: FindingSources, graph: RunOptions): Promise<ToolResult> {
    const workingFolder = this.workingFolder()
    const lookup = await lookupFindings(workingFolder, modelId, { baseDir: this.options.baseDir, entryCheck: findingEntryCheck })
    if (lookup.claimants.length > 1) return coded('claimants', `more than one findings file claims this model: ${lookup.claimants.map((s) => `${FINDINGS_DIR}/${s}`).join(', ')}`)
    const match = lookup.match
    if (!match) return coded('no_findings', 'there are no findings for this model yet')
    if (!match.doc.writable) return coded('unparsable', `${match.rel} has problems at line ${match.doc.lines.join(', ')}: fix them by hand first`)

    const stored = storedFindings(match.doc)
    let chosen: typeof stored
    if (input.finding_id !== undefined) {
      chosen = stored.filter((s) => s.id === input.finding_id)
      if (!chosen.length) return coded('finding_unknown', `${match.rel} has no finding ${input.finding_id}: list them to see their ids`)
    } else if (input.which === 'all') {
      chosen = stored.filter((s) => RECHECKED_STATUSES.has(String(s.entry.status)))
    } else {
      const freshness = await freshnessReader(modelId, stored, sources)
      chosen = stored.filter((s) => toRecheck({ status: String(s.entry.status), freshness: freshness(s.entry) }))
    }

    const ids = [...new Set(chosen.flatMap((s) => s.entry.rests_on.map((r) => r.id)))]
    const factsRead = ids.length ? await platformRead(() => sources.elementFacts(modelId, ids)) : { value: new Map<string, ElementFacts | null>() }
    const key = (await factKey(false)).key
    const asked = new Map<string, Run<GraphResult>>()
    const results: RecheckRow[] = []
    let changed = false
    // A local finding recorded on another machine adopts this machine's key only when it is rechecked on its own.
    const alone = input.finding_id !== undefined
    for (const { id, entry } of chosen) {
      const { outcome, baseline } = await this.recheckOne(entry, modelId, factsRead, key, asked, alone, graph)
      const row: RecheckRow = { finding_id: id, ...outcomeData(outcome) }
      if (baseline && !sameBaseline(entry, baseline)) {
        match.doc.update(id, { facts: baseline.facts, key_id: baseline.keyId, model_fingerprint: baseline.fingerprint })
        row.rebaselined = true
        changed = true
      }
      results.push(row)
    }

    const warnings: string[] = []
    if (changed) {
      const block = writeBlock(lookup)
      if (block) {
        for (const row of results) delete row.rebaselined
        warnings.push(`Nothing was re-baselined: ${block.message}`)
      } else {
        await writeAnalysisFile({ workingFolder, rel: `${match.slug}/${FINDINGS_FILE}`, content: match.doc.toString(), expected: match.hash, baseDir: this.options.baseDir })
      }
    }
    return {
      success: true,
      data: {
        file: match.rel,
        results: results.map(({ how, ...row }) => ({ ...row, ...(how ? { how: how.map(howText) } : {}) })),
        lines: recheckLines(results, match.rel, namesOf(factsRead, asked)),
      },
      ...(warnings.length ? { warnings } : {}),
    }
  }

  /**
   * One finding's outcome, and its new baseline when it still holds. Digests another machine's key made can't be
   * compared: a whole-graph finding then stands on its questions, and still holding adopts this machine's key; a local
   * finding is not checked, and adopts this machine's key only when rechecked `alone`, with nothing compared.
   */
  private async recheckOne(
    entry: StoredEntry,
    modelId: string,
    factsRead: { value: Map<string, ElementFacts | null> } | { failure: { code: string; message: string } },
    key: Buffer | null,
    asked: Map<string, Run<GraphResult>>,
    alone: boolean,
    graph: RunOptions,
  ): Promise<{ outcome: PieceOutcome; baseline: Baseline | null }> {
    const pieces: PieceOutcome[] = []
    const states = new Set<string>()
    let fingerprint: ModelFingerprint | null = null
    for (const e of entry.evidence) {
      const q = questionOf(e)
      if (q === null) continue
      if ('reason' in q) {
        pieces.push({ kind: 'not_checked', reason: q.reason })
        continue
      }
      const found = recordedFound(e)
      if (!found) {
        pieces.push({ kind: 'not_checked', reason: 'no recorded answer' })
        continue
      }
      const asKey = JSON.stringify([q.question.action, canonical(q.question.params)])
      let run = asked.get(asKey)
      if (!run) {
        run = await ask(modelId, q.question, graph)
        asked.set(asKey, run)
      }
      const o = run.outcome
      if (o.status !== 'ok') {
        pieces.push({ kind: 'not_checked', reason: notAnsweredReason(o) })
        continue
      }
      if (o.result.modelId !== modelId) {
        pieces.push({ kind: 'not_checked', reason: 'model mismatch' })
        continue
      }
      states.add(JSON.stringify([o.result.fingerprint, o.result.contract, o.result.moduleVersion]))
      fingerprint = { rg1: o.result.fingerprint, contract: o.result.contract, module_version: o.result.moduleVersion }
      pieces.push(compareFound(found, q.question.action, o.result))
    }
    if (states.size > 1) pieces.push({ kind: 'not_checked', reason: 'model changed' })

    // The facts each id rests on, against the digests recorded.
    let digests: Record<string, Record<FactCategory, string>> | null = null
    let adopt = false
    const digestsNow = (k: Buffer, now: Map<string, ElementFacts | null>) =>
      Object.fromEntries(entry.rests_on.map((r) => [r.id, factDigests(k, modelId, r.id, now.get(r.id)!)])) as Record<string, Record<FactCategory, string>>
    if ('failure' in factsRead) {
      pieces.push({ kind: 'not_checked', reason: factsRead.failure.code.replace(/_/g, ' ') })
    } else {
      const now = factsRead.value
      const gone: How[] = entry.rests_on.filter((r) => !now.get(r.id)).map((r) => [{ id: r.id }, ' is gone'])
      if (gone.length) pieces.push({ kind: 'not_found', how: gone })
      else if (!key) pieces.push({ kind: 'not_checked', reason: 'no key on this machine' })
      else if (!entry.facts) pieces.push({ kind: 'not_checked', reason: 'no digests recorded' })
      else if (entry.key_id && entry.key_id !== factKeyId(key)) {
        // A whole-graph finding stands on its questions; with none asked, nothing here was compared either.
        if (entry.claim_class === 'local' || !pieces.length) {
          pieces.push({ kind: 'not_checked', reason: OTHER_MACHINE })
          adopt = alone
        }
        digests = digestsNow(key, now)
      } else {
        const exposures = citesExposures(entry.evidence)
        const how: How[] = []
        for (const r of entry.rests_on) {
          const stored = entry.facts[r.id]
          const changed = stored ? changedCategories(key, modelId, r.id, stored, now.get(r.id)!) : FACT_CATEGORIES
          for (const c of changed) if (c !== 'exposures' || exposures) how.push([{ id: r.id }, ` ${c} changed`])
        }
        pieces.push(how.length ? { kind: 'differs', how } : { kind: 'holds' })
        digests = digestsNow(key, now)
      }
    }

    const outcome = combine(pieces)
    // Adopting the key: every other piece held, so the only thing not checked is what can't be compared here.
    const adopted = adopt && pieces.every((p) => p.kind === 'holds' || (p.kind === 'not_checked' && p.reason === OTHER_MACHINE))
    if ((outcome.kind !== 'holds' && !adopted) || !digests || !key) return { outcome, baseline: null }
    return { outcome, baseline: { facts: digests, keyId: factKeyId(key), fingerprint: fingerprint ?? entry.model_fingerprint ?? null } }
  }
}

type StoredEntry = Record<string, unknown> & StoredFinding & { risk?: RecordedRisk }

/**
 * A finding's recorded risk as the register answered: null when it records none. Only a read that looked through every
 * row for it says it is not there; without that lookup it is not checked, never gone.
 */
function raisedOf(entry: StoredEntry, risks: RiskReadWithRecorded): RaisedRisk | null {
  const recorded = entry.risk
  if (!recorded) return null
  const ref_id = cutEnd(neutral(recorded.ref_id), RISK_REF_MAX)
  if (risks.state !== 'read' || !risks.recorded) return { ref_id, state: 'not_checked' }
  const risk = risks.recorded.get(recorded.id)
  if (!risk) return { ref_id, state: 'gone' }
  const exposure_ids = Array.isArray(entry.exposure_ids) ? entry.exposure_ids.filter((x): x is string => typeof x === 'string') : []
  return { ref_id, state: 'held', risk, coverage: coverageOf({ category: String(entry.category), rests_on: entry.rests_on, exposure_ids }, risk) }
}

/** A finding's recorded risk as the data carries it: its id, the reference it stored, and the risk when held, with what it lacks. */
function raisedData(recorded: RecordedRisk | undefined, raised: RaisedRisk | null, names: ElementNames | null): Record<string, unknown> | null {
  if (!recorded || !raised) return null
  return {
    risk_id: recorded.id, ref_id: raised.ref_id, state: raised.state,
    ...(raised.state === 'held' ? { risk: riskData(raised.risk, names), evidence_not_on_risk: raised.coverage.missing, on_none_of_its_elements: raised.coverage.onNone, evidence_not_live: raised.risk.evidence_live } : {}),
  }
}

/** Every finding in the file, read as plain values, with the fields freshness reads made present. */
function storedFindings(doc: FindingsDocument): Array<{ id: string; entry: StoredEntry }> {
  return doc.ids().map((id) => {
    const entry = doc.entry(id)!.toJSON() as StoredEntry
    return { id, entry: { ...entry, facts: entry.facts ?? null, model_fingerprint: entry.model_fingerprint ?? null } }
  })
}

/**
 * Each stored finding's freshness now. A failed read still answers, each finding "not checked" with the read's
 * reason, so the findings are listed from the file whatever the platform says.
 */
async function freshnessReader(modelId: string, stored: Array<{ entry: StoredEntry }>, sources: FindingSources): Promise<(entry: StoredFinding) => Freshness> {
  const ids = [...new Set(stored.flatMap((s) => s.entry.rests_on.map((r) => r.id)))]
  const factsRead = await platformRead(() => sources.elementFacts(modelId, ids))
  if ('failure' in factsRead) {
    const reason = factsRead.failure.code
    return () => ({ state: 'not_checked', reason })
  }
  const fingerprint = stored.some((s) => s.entry.claim_class === 'whole-graph') ? await sources.fingerprint(modelId) : null
  const key = await factKey(false)
  const now = { modelId, facts: factsRead.value, fingerprint, key: key.key }
  return (entry) => freshnessOf(entry, now)
}

/** What a finding that still holds is re-baselined to: this machine's digests, its key's id, the fingerprint now. */
interface Baseline {
  facts: Record<string, Record<FactCategory, string>>
  keyId: string
  fingerprint: ModelFingerprint | null
}

/** Nothing to write: the same digests and fingerprint, under this key (an entry with no key id isn't written for that alone). */
function sameBaseline(entry: StoredFinding, b: Baseline): boolean {
  return canonical(entry.facts) === canonical(b.facts) && canonical(entry.model_fingerprint) === canonical(b.fingerprint) && (entry.key_id ?? b.keyId) === b.keyId
}

/** The names a recheck already holds: from the graph answers it asked for, then from the facts it read. */
function namesOf(
  factsRead: { value: Map<string, ElementFacts | null> } | { failure: unknown },
  asked: ReadonlyMap<string, Run<GraphResult>>,
): Map<string, string> {
  const names = new Map<string, string>()
  for (const run of asked.values()) {
    if (run.outcome.status !== 'ok') continue
    const r = run.outcome.result
    for (const refs of [r.elements, r.boundaries, r.edges]) for (const ref of Object.values(refs)) names.set(ref.id, ref.name)
  }
  if ('value' in factsRead) for (const [id, facts] of factsRead.value) if (facts?.name) names.set(id, facts.name)
  return names
}

function outcomeData(o: PieceOutcome): Omit<RecheckRow, 'finding_id'> {
  switch (o.kind) {
    case 'holds': return { outcome: 'still_holds' }
    case 'differs': return { outcome: 'result_differs', how: o.how }
    case 'not_found': return { outcome: 'not_found_now', how: o.how }
    case 'not_checked': return { outcome: 'not_checked', reason: o.reason }
  }
}

/** The refusal for an answer the model has moved on from. */
function stale(): ToolResult {
  return coded('result_stale', 'the model changed since this answer: ask again')
}

/**
 * Whether `id`'s facts now differ from those a held answer was computed on, in the categories it read; an id it
 * didn't hold counts as changed.
 */
function factsDiffer(was: HeldFacts, id: string, now: ElementFacts): boolean {
  const then = was.byId[id]
  if (!then) return true
  return FACT_CATEGORIES.some((c) => !was.unread.includes(c) && canonical(then.values[c]) !== canonical(now.values[c]))
}

/** A platform read, or its failure coded as the other analysis tools code it. */
async function platformRead<T>(read: () => Promise<T>): Promise<{ value: T } | { failure: { code: string; message: string } }> {
  try {
    return { value: await read() }
  } catch (err) {
    return { failure: readFailure(err) }
  }
}

/** The notice an add that creates a findings file carries, whatever the ignore file already said. */
function gitNoticeOf(before: IgnoreState): string {
  switch (before) {
    case 'absent':
      return "The findings are kept out of git: threat-analysis/.gitignore now says not committed. Committing them is the person's choice."
    case 'not_committed':
      return 'The findings are kept out of git: threat-analysis/.gitignore already says not committed.'
    case 'committed':
      return 'threat-analysis/.gitignore says the findings are committed to git, so this file will be: a findings file in a public repository lists the weak points. Ask the person whether to keep it.'
    case 'hand_written':
      return 'threat-analysis/.gitignore was written by hand and left as it is: check whether it keeps the findings out of git, since a findings file in a public repository lists the weak points.'
  }
}

/** The platform's sources for one call, through the session's client; why not, when there is none. */
export function liveFindingSources(context: ToolContext): FindingSources | string {
  if (!context.apolloClient) return context.clientUnavailableReason ?? 'not signed in: sign in to read the model from the platform'
  const client = context.apolloClient
  return createFindingSources(livePlatform(client), (modelId) => currentFingerprint(modelId, { client }))
}

/** The platform's risk register through the session's client; `sources` has already refused a call without one. */
export function liveRegister(context: ToolContext): RegisterRead {
  return registerReadOf(context.apolloClient!)
}

export const findingsTool = new FindingsTool({ sources: liveFindingSources, register: liveRegister, shownTerms })
