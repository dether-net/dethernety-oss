/**
 * raise_risk: raise one finding as a risk in the platform's risk register, in two steps, the person's answer between
 * them. Three kinds of plan, each with its own question:
 * - by default, or with `intent: new`, a new risk is created from the person's statement;
 * - `intent: link` links the evidence the risk the finding records lacks;
 * - `intent: adopt` records an open risk already on the finding's elements in the finding, linking nothing.
 *
 * `prepare` checks the finding (open or agreed, and fresh), reads the whole register of the model the directory is
 * linked to (never a model named in the input), the model's elements and its exposures, writes nothing, and returns
 * the lines (the model first) and the one question. A new risk is refused for a finding that already records a risk
 * the register holds (`already_raised`), one whose recorded risk is gone (`risk_deleted`, unless `intent: new`), and
 * one on whose elements an open risk already is (`risk_exists`, unless `intent: new`).
 *
 * `commit` takes the plan, the lines exactly as returned and the answer exactly as given: on `yes` it reads everything
 * again inside the model's turn, and writes only if all is still as prepare read it. A new risk is created with its
 * seed evidence and the provenance note; the finding records it at once, and only then is the rest of the evidence
 * linked, one key at a time. On `cancel` nothing is written. A plan is held in this process only, expires, and commits
 * at most once.
 *
 * It sends creates and links only: never an update, a status change, an unlink or a deletion.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { DtRiskRegister, RiskRegisterRequestError, type ModelExposureList, type RiskCreateInput, type RiskRegisterErrorCode } from '@dethernety/dt-core'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, need, only, PLAN_ID, REPLY_INPUT_MAX } from './input-rules.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { SettlePlanStore, type SettlePlan } from '../utils/settle-plans.js'
import { getPlatformUrl, originOf } from '../config.js'
import { platformModelOf, TriageModelError } from '../triage/model.js'
import { applyAnswer } from '../triage/dispositions.js'
import { modelTurns } from '../triage/turns.js'
import { quoted } from '../triage/text.js'
import { LOGIN_SENTENCE } from '../triage/kg.js'
import { readWholeRegister, type RegisterRead, type WriteRisk } from '../analysis/risks.js'
import { raiseAdoptAsk, raiseLinkAsk, raiseRiskAsk } from '../analysis/asks.js'
import {
  allKeysOf, carriedBy, findingTextOk, IMPACT_WORDS, isDate, keysOf, keysOn, LIKELIHOOD_WORDS, linkPlan, missingFrom, NOTE_MAX, overlapping,
  provenanceNote, raiseEvidence, recordedRef, TREATMENT_WORDS, wordOf, type EvidenceKey, type NotEvidence, type NotLinked,
  type RaiseEvidence,
} from '../analysis/raise.js'
import { lineRefusal, readFailure, workingFolderOf } from '../analysis/findings/tool-input.js'
import { lookupFindings, writeBlock, type FindingsFile } from '../analysis/findings/lookup.js'
import { writeAnalysisFile } from '../analysis/findings/writer.js'
import { FINDINGS_FILE, FindingsFileError } from '../analysis/findings/paths.js'
import { findingEntryCheck, RISK_ID, type RecordedRisk, type RestsOn } from '../analysis/findings/schema.js'
import { freshnessOf, type StoredFinding } from '../analysis/findings/claims.js'
import { canonical, factKey, type ElementFacts } from '../analysis/findings/facts.js'
import { NO_TERMS_SHOWN, type ShownTerms } from '../analysis/findings/terms.js'
import type { FindingSources } from '../analysis/findings/sources.js'
import { createFindingSources, type DossierReads } from '../analysis/dossier/sources.js'
import { shownTerms } from '../analysis/dossier/kg-shown.js'
import { currentFingerprint } from '../analysis/graph/fingerprint.js'
import { livePlatform } from './analysis-dossier.tool.js'
import { cutEnd } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { wrapLines } from '../analysis/render/wrap.js'

/** The caps on the person's texts: the platform's, or the line check's 1800 where that is smaller. */
const TEXT_MAX = { cause: 500, event: 500, impact: 500, owner: 200, treatment_plan: 1800 } as const
type TextKey = keyof typeof TEXT_MAX
const TEXT_KEYS = Object.keys(TEXT_MAX) as TextKey[]

/** At most this many entries that write nothing (not linked, not evidence) are named in the lines; the rest are counted. */
const LISTED = 40
/** The most lines a plan has: what commit takes back. Every key one yes links is named, so a plan past it is refused. */
const MAX_LINES = 400
const NAME_MAX = 80
const REF_MAX = 40
const EVENT_MAX = 80
/** The widest a risk's cause or impact is shown when an adopt names it. */
const STATEMENT_SHOWN = 120

const FINDING_ID = z.string().regex(/^F-\d{3,9}$/)
const TEXT_INPUT = z.string().max(4000)
const WORD_INPUT = z.string().max(64)

const InputSchema = z.object({
  action: z.enum(['prepare', 'commit']).describe("'prepare' checks the raise and returns a plan; 'commit' writes it after the person's answer"),
  directory_path: z.string().max(4096).describe('The model directory: the risk is in the register of the platform model it is linked to'),
  finding_id: FINDING_ID.optional().describe("For 'prepare': the finding, as findings list gave it"),
  cause: TEXT_INPUT.optional().describe("For 'prepare' of a new risk: because of what, one line, at most 500 characters"),
  event: TEXT_INPUT.optional().describe("For 'prepare' of a new risk: what may occur, one line, at most 500 characters"),
  impact: TEXT_INPUT.optional().describe("For 'prepare' of a new risk: resulting in what, one line, at most 500 characters"),
  likelihood: WORD_INPUT.optional().describe("For 'prepare' of a new risk, only as the person gave it: Rare, Possible, Likely or Almost certain"),
  impact_rating: WORD_INPUT.optional().describe("For 'prepare' of a new risk, only as the person gave it: Low, Medium, High or Critical"),
  owner: TEXT_INPUT.optional().describe("For 'prepare' of a new risk, only as the person gave it: one line, at most 200 characters"),
  review_by: WORD_INPUT.optional().describe("For 'prepare' of a new risk, only as the person gave it: YYYY-MM-DD"),
  treatment: WORD_INPUT.optional().describe("For 'prepare' of a new risk, only as the person gave it: Undecided, Accept, Mitigate, Transfer or Avoid"),
  treatment_plan: z.string().max(REPLY_INPUT_MAX).optional().describe("For 'prepare' of a new risk, only as the person gave it: one line, at most 1800 characters"),
  treatment_due: WORD_INPUT.optional().describe("For 'prepare' of a new risk, only as the person gave it: YYYY-MM-DD"),
  intent: z.enum(['new', 'link', 'adopt']).optional().describe(
    "For 'prepare', only after the person chose it: 'new' raises a new risk beside the open risks on its elements, or after its recorded risk was deleted; 'link' links the evidence the risk the finding records lacks; 'adopt' records one open risk already on its elements (risk_id) in the finding, linking nothing",
  ),
  risk_id: z.string().regex(RISK_ID).optional().describe("For 'prepare' with intent 'adopt': the risk's id, as risk_exists gave it"),
  plan_id: PLAN_ID.optional().describe("For 'commit': the plan its prepare returned"),
  lines: z.array(z.string().max(2000)).max(MAX_LINES).optional().describe("For 'commit': the plan's lines, exactly as prepare returned them"),
  reply: z.string().max(REPLY_INPUT_MAX).optional().describe("For 'commit': the person's answer to the question, exactly as given (yes or cancel)"),
}).strict().superRefine((d, ctx) => {
  const statement = [d.cause, d.event, d.impact, d.likelihood, d.impact_rating, d.owner, d.review_by, d.treatment, d.treatment_plan, d.treatment_due]
  if (d.action === 'prepare') {
    need(ctx, d.finding_id !== undefined, 'finding_id', 'prepare')
    if (d.intent === 'link' || d.intent === 'adopt') {
      only(ctx, statement.some((v) => v !== undefined), 'the statement and the judgement fields', 'a new risk')
    } else {
      need(ctx, d.cause !== undefined, 'cause', 'prepare')
      need(ctx, d.event !== undefined, 'event', 'prepare')
      need(ctx, d.impact !== undefined, 'impact', 'prepare')
    }
    need(ctx, d.intent !== 'adopt' || d.risk_id !== undefined, 'risk_id', "intent 'adopt'")
    only(ctx, d.risk_id !== undefined && d.intent !== 'adopt', 'risk_id', "intent 'adopt'")
    only(ctx, d.plan_id !== undefined || d.lines !== undefined || d.reply !== undefined, 'plan_id, lines and reply', "'commit'")
  } else {
    need(ctx, !!d.plan_id, 'plan_id', 'commit')
    need(ctx, !!d.lines, 'lines', 'commit')
    need(ctx, d.reply !== undefined, 'reply', 'commit')
    only(ctx, [d.finding_id, ...statement, d.intent, d.risk_id].some((v) => v !== undefined), 'finding_id, the statement, the judgement fields, intent and risk_id', "'prepare'")
  }
})
type Input = z.infer<typeof InputSchema>

/** The statement and judgement a raise was prepared with, checked: what a commit plans again from. */
interface Given {
  finding_id: string
  texts: Partial<Record<TextKey, string>>
  likelihood?: { word: string; value: NonNullable<RiskCreateInput['assessedLikelihood']> }
  impact?: { word: string; value: NonNullable<RiskCreateInput['assessedImpact']> }
  treatment?: { word: string; value: NonNullable<RiskCreateInput['treatment']> }
  review_by?: string
  treatment_due?: string
  intent?: 'new' | 'link' | 'adopt'
  risk_id?: string
}

/** What a plan writes: a new risk, links to the risk the finding records, or a record of an existing risk. */
type Kind = 'create' | 'link' | 'adopt'

/** The risk a link or an adopt plan is about: its id, and the reference the finding records or shows. */
interface Target {
  risk_id: string
  ref_id: string
}

/** What one plan rests on and would write, as one read of the file, the register and the model found it. */
interface Planned {
  kind: Kind
  model_id: string
  model_name: string
  file: FindingsFile
  /** A new risk's create input; null for link and adopt */
  create: RiskCreateInput | null
  target: Target | null
  /** The keys linked: after the create, or to the recorded risk */
  links: EvidenceKey[]
  notLinked: NotLinked[]
  notEvidence: NotEvidence[]
  lines: string[]
  ask: string
  /** The finding as the plan binds it: the gone risk it records, its title and its claim */
  bound: Bound
  /** The state the plan binds: any change since prepare makes it stale */
  state: { entry: string; hash: string; recorded: unknown; overlap: unknown; evidence: unknown; target: unknown }
}

/** What a record into a findings file that changed beside it checks: the same finding, and only the gone risk replaced. */
interface Bound {
  gone: RecordedRisk | null
  title: string
  claim: string
}

interface PlanInput {
  model_id: string
  given: Given
  kind: Kind
  state: Planned['state']
  create: RiskCreateInput | null
  target: Target | null
  links: string[]
  notLinked: Array<{ key: string; why: string }>
  notEvidence: NotEvidence[]
  /** Not bound: what the repeated ask and a failed create's answer show */
  ask: string
  event: string | null
}
type RaisePlanEnd = 'committed' | 'stale' | 'failed' | 'cancelled'

const SPENT: Record<RaisePlanEnd, string> = {
  committed: 'the plan was committed already: list the findings to see what it wrote',
  stale: 'the plan was found stale and nothing was written: prepare again',
  cancelled: 'the plan was cancelled: prepare again',
  failed: "the plan was committed already and its create failed: look in the model's Risks page before preparing again",
}

class Refusal extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
  }
}

/** The part of the state each prepare refusal says changed, when a commit meets it. */
const STALE_PART: Record<string, string> = {
  finding_unknown: 'finding', finding_withdrawn: 'finding', finding_stale: 'finding', finding_text_refused: 'finding',
  already_raised: 'risks', risk_deleted: 'risks', risk_exists: 'risks', link_invalid: 'risks', adopt_invalid: 'risks', no_change: 'risks',
  evidence_gone: 'evidence', evidence_too_wide: 'evidence',
}
const STATE_PART = { entry: 'finding', hash: 'finding', recorded: 'risks', overlap: 'risks', target: 'risks', evidence: 'evidence' } as const

/** The model's elements and exposures, and the findings' sources, for one call. */
export interface RaiseReads {
  sources: FindingSources
  exposures(modelId: string): Promise<ModelExposureList>
}

/** The register calls this tool makes: the read, a create and a link; nothing else. */
interface RegisterAccess {
  read: RegisterRead
  create: (modelId: string, input: RiskCreateInput) => Promise<string | null>
  link: (riskId: string, evidenceKey: string) => Promise<boolean>
}

function registerOf(context: ToolContext): RegisterAccess {
  const register = new DtRiskRegister(context.apolloClient!)
  return { read: (id) => register.read(id), create: (id, input) => register.create(id, input), link: (id, key) => register.link(id, { evidenceKey: key }) }
}

export interface RaiseRiskOptions {
  /** The platform reads for one call; a reason string when they can't be had. */
  reads: (context: ToolContext) => RaiseReads | string
  /** The knowledge-graph terms the dossier showed for a model in this process. */
  shownTerms?: (modelId: string) => ShownTerms
  /** The folder `threat-analysis/` is in: the project root. Set by the server, never from tool input. */
  workingFolder?: () => string
  /** The confinement base; the server's project root when absent. */
  baseDir?: string
  /** The platform URL the Risks link is made from. */
  platformUrl?: () => string
}

/** A create the platform refused: nothing was created, and the plan may be committed again. */
const NOT_CREATED: Partial<Record<RiskRegisterErrorCode, string>> = {
  UNAUTHENTICATED: `${LOGIN_SENTENCE}; nothing was created`,
  FORBIDDEN: 'your account may not add risks to this model; nothing was created',
  GRAPHQL_VALIDATION_FAILED: 'the platform did not take the register write; nothing was created',
  RISK_INPUT_INVALID: 'the platform refused the risk as invalid; nothing was created: ask the person to shorten or reword it',
  RISK_ANCHOR_NOT_FOUND: 'the seed evidence is not on the platform model now; nothing was created: recheck the finding, and if the local copy still has it and was meant to be pushed, sync first',
  RISK_EVIDENCE_UNJUDGED: 'the platform refused the seed evidence (RISK_EVIDENCE_UNJUDGED); nothing was created',
  RISK_EVIDENCE_REFUSED: 'the platform refused the seed evidence (RISK_EVIDENCE_REFUSED); nothing was created',
  RISK_REFID_COLLISION: 'the platform refused the risk (RISK_REFID_COLLISION); nothing was created',
}

const shown = (text: string, max: number) => cutEnd(neutral(text), max)
/** A risk's reference as a finding records it: neutral and cut, or its id when the reference is blank or can't be recorded. */
const refOf = (r: WriteRisk) => recordedRef(r.ref_id, r.risk_id)
/** The open risks a refusal names, in risk_exists' shape: at most 20, the rest counted. */
const risksData = (risks: readonly WriteRisk[]) => ({ risks: risks.slice(0, 20).map(riskData), more: Math.max(0, risks.length - 20) })
const sorted = (xs: readonly string[]) => [...xs].sort()
const bindingOf = (input: Omit<PlanInput, 'ask' | 'event'>) => ({
  model_id: input.model_id, given: input.given, kind: input.kind, state: input.state, create: input.create, target: input.target,
  links: input.links, notLinked: input.notLinked, notEvidence: input.notEvidence,
})
const fingerprintOf = (dir: string, input: Omit<PlanInput, 'ask' | 'event'>, lines: string[]): string =>
  createHash('sha256').update(JSON.stringify({ dir, ...bindingOf(input), lines }), 'utf8').digest('hex')

export class RaiseRiskTool extends ClientDependentTool<Input, Record<string, unknown>> {
  readonly name = 'raise_risk'
  readonly description =
    "Raise one finding as a risk in the platform's risk register, in two steps. 'prepare' (directory_path, finding_id, " +
    "and for a new risk the person's cause, event and impact and any judgement only as the person gave it; intent " +
    "'new', 'link' or 'adopt' with risk_id only after the person chose it) checks the finding and the register of the " +
    'model the directory is linked to, writes nothing, and returns {plan_id, expires_at, lines, ask}: show the person ' +
    "the lines (the model first), then end the message with the ask exactly as returned. 'commit' (plan_id, the lines " +
    "exactly as returned, and the person's own reply exactly as typed) writes only on 'yes', and only if all is still " +
    "as prepare read it. 'cancel' writes nothing. Call it from the main session only."
  readonly inputSchema = InputSchema
  readonly plans = new SettlePlanStore<PlanInput, RaisePlanEnd>()
  /** Shared with the other tools that write a platform model. */
  readonly turns = modelTurns

  constructor(private readonly options: RaiseRiskOptions) {
    super()
  }

  async execute(input: Input, context: ToolContext): Promise<ToolResult<Record<string, unknown>>> {
    try {
      const reads = this.options.reads(context)
      if (typeof reads === 'string') return coded('not_available', reads)
      const dir = await validatePathConfinement(input.directory_path, this.options.baseDir)
      if (input.action === 'prepare') return await this.prepare(dir, input, reads, registerOf(context))
      return await this.commit(dir, input, context)
    } catch (err) {
      if (err instanceof Refusal) return coded(err.code, err.message, err.details)
      if (err instanceof TriageModelError || err instanceof FindingsFileError) return coded(err.code, err.message)
      return { success: false, error: err instanceof Error ? err.message : 'raise_risk failed' }
    }
  }

  private async prepare(dir: string, input: Input, reads: RaiseReads, register: RegisterAccess): Promise<ToolResult<Record<string, unknown>>> {
    const modelId = await platformModelOf(dir)
    const given = this.givenOf(input, modelId)
    const planned = await this.planOf(modelId, given, reads, register)
    const bound = this.inputOf(modelId, given, planned)
    const plan = this.plans.add(dir, bound, null, fingerprintOf(dir, bound, planned.lines), planned.lines)
    return { success: true, data: { plan_id: plan.id, expires_at: plan.expiresAtIso, model_id: modelId, finding_id: given.finding_id, lines: planned.lines, ask: planned.ask } }
  }

  private inputOf(modelId: string, given: Given, planned: Planned): PlanInput {
    return {
      model_id: modelId, given, kind: planned.kind, state: planned.state, create: planned.create, target: planned.target,
      links: planned.links.map((k) => k.key), notLinked: planned.notLinked.map(({ key, why }) => ({ key, why })), notEvidence: planned.notEvidence,
      ask: planned.ask, event: planned.create?.eventText ?? null,
    }
  }

  /** The person's statement and judgement, checked: each text one clean bounded line, each word one the register takes. */
  private givenOf(input: Input, modelId: string): Given {
    const shownNow = this.options.shownTerms?.(modelId) ?? NO_TERMS_SHOWN
    const texts: Partial<Record<TextKey, string>> = {}
    for (const field of TEXT_KEYS) {
      const text = input[field]
      if (text === undefined) continue
      const refusal = lineRefusal(field, text, TEXT_MAX[field], shownNow)
      if (refusal) throw new Refusal(refusal.code, refusal.message, { field: refusal.field })
      texts[field] = text.trim()
    }
    const word = <T>(field: string, words: Readonly<Record<string, T>>, value: string | undefined) => {
      if (value === undefined) return undefined
      const found = wordOf(words, value)
      if (!found) throw new Refusal('value_invalid', `${field} is one of ${Object.keys(words).join(', ')}`, { field })
      return found
    }
    const date = (field: string, value: string | undefined) => {
      if (value === undefined) return undefined
      if (!isDate(value)) throw new Refusal('value_invalid', `${field} is a date, YYYY-MM-DD`, { field })
      return value
    }
    const likelihood = word('likelihood', LIKELIHOOD_WORDS, input.likelihood)
    const impact = word('impact_rating', IMPACT_WORDS, input.impact_rating)
    const treatment = word('treatment', TREATMENT_WORDS, input.treatment)
    const review_by = date('review_by', input.review_by)
    const treatment_due = date('treatment_due', input.treatment_due)
    return {
      finding_id: input.finding_id!, texts,
      ...(likelihood ? { likelihood } : {}), ...(impact ? { impact } : {}), ...(treatment ? { treatment } : {}),
      ...(review_by ? { review_by } : {}), ...(treatment_due ? { treatment_due } : {}),
      ...(input.intent ? { intent: input.intent } : {}), ...(input.risk_id ? { risk_id: input.risk_id } : {}),
    }
  }

  /**
   * One read of everything a plan rests on, and what it would write: the finding, its freshness, the register, the
   * model's elements and exposures. A refusal for anything that stops it.
   */
  private async planOf(modelId: string, given: Given, reads: RaiseReads, register: RegisterAccess): Promise<Planned> {
    // The finding: in the one findings file of this model, open or agreed.
    const lookup = await lookupFindings(workingFolderOf(this.options.workingFolder), modelId, { baseDir: this.options.baseDir, entryCheck: findingEntryCheck })
    const block = writeBlock(lookup)
    if (block) throw block
    const file = lookup.match
    const node = file?.doc.entry(given.finding_id)
    if (!file || !node) throw new Refusal('finding_unknown', `there is no finding ${given.finding_id} for this model: list the findings to see their ids`)
    const entry = node.toJSON() as StoredFinding & Record<string, unknown> & { risk?: RecordedRisk; rests_on: RestsOn[] }
    const status = String(entry.status)
    if (status !== 'open' && status !== 'agreed') throw new Refusal('finding_withdrawn', `finding ${given.finding_id} is ${status}: only an open or agreed finding is raised`)

    // Its freshness, as findings list reads it: a stale finding is rechecked first.
    let facts: Map<string, ElementFacts | null>
    let list: ModelExposureList
    let fingerprint: Awaited<ReturnType<FindingSources['fingerprint']>>
    let key: Awaited<ReturnType<typeof factKey>>['key']
    try {
      facts = await reads.sources.elementFacts(modelId, entry.rests_on.map((r) => r.id))
      list = await reads.exposures(modelId)
      fingerprint = entry.claim_class === 'whole-graph' ? await reads.sources.fingerprint(modelId) : null
      key = (await factKey(false)).key
    } catch (err) {
      const failure = readFailure(err)
      throw new Refusal('not_checked', `the model could not be read from the platform (${failure.code}); nothing was written: try again later`)
    }
    const freshness = freshnessOf({ ...entry, facts: entry.facts ?? null, model_fingerprint: entry.model_fingerprint ?? null }, { modelId, facts, fingerprint, key })
    if (freshness.state !== 'unchanged' && freshness.state !== 'cant_tell' && freshness.state !== 'other_machine') {
      throw new Refusal('finding_stale', `finding ${given.finding_id} is not fresh (${freshness.state.replace(/_/g, ' ')}): recheck it first, then raise it; if a recheck says the result differs, keep a new finding from the new answer, withdraw this one with the person, and raise the new one`)
    }
    const title = String(entry.title)
    const claim = String(entry.claim)

    // The whole register: a read that isn't whole could miss a risk already on these elements.
    const whole = await readWholeRegister(register.read, modelId)
    if (whole.state !== 'read') throw new Refusal('risk_not_checked', `the risk register could not be read (${shown(whole.reason, 120)}); nothing was written`)
    if (whole.anchors_dropped > 0) throw new Refusal('risk_not_checked', `the risk register could not all be read (${whole.anchors_dropped} evidence ids of open risks could not be read), so a risk on these elements could be missed; nothing was written`)

    const evidence = raiseEvidence({ category: String(entry.category), rests_on: entry.rests_on, exposure_ids: (entry.exposure_ids as string[] | undefined) ?? [] }, list,
      (id) => facts.get(id)?.name ?? list.elements.find((e) => e.id === id)?.name ?? null)
    const modelName = [...whole.risks.values()].find((r) => r.model_name !== null)?.model_name ?? list.modelName
    const head = headLines(modelId, modelName, given.finding_id, title, status, freshness.state)
    const recorded = entry.risk
    const recordedRisk = recorded ? whole.risks.get(recorded.id) : undefined
    const base = { model_id: modelId, model_name: modelName, file, bound: { gone: recorded && !recordedRisk ? recorded : null, title, claim } }
    const stateOf = (overlap: unknown, target: unknown) => ({
      entry: canonical(entry), hash: file.hash, recorded: recorded ? { id: recorded.id, held: !!recordedRisk } : null, overlap, target,
      evidence: evidence ? { seed: evidence.seed.key, rest: evidence.rest.map((k) => k.key), notLinked: evidence.notLinked, notEvidence: evidence.notEvidence } : null,
    })
    const finish = (p: Omit<Planned, 'lines'>, lines: string[]): Planned => {
      const wrapped = wrapLines(lines)
      if (wrapped.length > MAX_LINES) {
        throw new Refusal('evidence_too_wide', `finding ${given.finding_id} would link ${p.links.length} evidence keys, more than one plan can show the person (at most ${MAX_LINES} lines); nothing was written`, { keys: p.links.length + (p.kind === 'create' ? 1 : 0) })
      }
      return { ...p, lines: wrapped }
    }

    // The open risks on its elements: what risk_exists names, and what risk_deleted offers to adopt.
    const overlap = evidence ? overlapping(whole.risks.values(), allKeysOf(evidence)) : []

    // Link: the keys the risk the finding records lacks, matched on the key itself.
    if (given.intent === 'link') {
      if (!recorded) throw new Refusal('link_invalid', `finding ${given.finding_id} records no risk: raise it, or record an open risk on its elements with intent adopt`)
      if (!recordedRisk) throw this.deleted(given.finding_id, recorded, overlap)
      if (!evidence) throw new Refusal('evidence_gone', `finding ${given.finding_id} has no evidence the platform can link now; nothing was written`)
      const ref = refOf(recordedRisk)
      const plan = linkPlan(evidence, recordedRisk)
      if (plan.keys.length === 0) {
        const full = missingFrom(recordedRisk, allKeysOf(evidence)).length > 0
        throw new Refusal('no_change', full
          ? `risk ${quoted(ref)} has no room for more evidence (${recordedRisk.evidence_keys.length} keys); nothing was written`
          : `risk ${quoted(ref)} already carries all of finding ${given.finding_id}'s evidence; nothing was written`)
      }
      const target = { risk_id: recordedRisk.risk_id, ref_id: ref }
      // The file names the risk, and a hand edit can name any risk of the model: say when it is on none of the finding's evidence.
      const elsewhere = keysOn(recordedRisk, allKeysOf(evidence)).length === 0
      return finish({
        ...base, kind: 'link', create: null, target, links: plan.keys, notLinked: plan.notLinked, notEvidence: evidence.notEvidence,
        ask: raiseLinkAsk(plan.keys.length, ref),
        state: stateOf(null, { risk_id: recordedRisk.risk_id, status: recordedRisk.status, keys: sorted(recordedRisk.evidence_keys) }),
      }, [
        ...head,
        `The risk the findings file records for this finding: ${quoted(ref)} [${shown(recordedRisk.risk_id, REF_MAX)}] (${recordedRisk.status})${recordedRisk.event === null ? '' : `: ${quoted(shown(recordedRisk.event, EVENT_MAX))}`}`,
        ...(elsewhere ? ["This risk is on none of this finding's elements or exposures now."] : []),
        ...plan.keys.map((k) => `Then linked: ${k.label}`),
        ...evidenceLines(plan.notLinked, evidence.notEvidence),
      ])
    }

    // A risk the finding records: never written over.
    if (recorded && recordedRisk) {
      const missing = evidence ? missingFrom(recordedRisk, allKeysOf(evidence)).map((k) => k.key) : []
      throw new Refusal('already_raised', `finding ${given.finding_id} already records risk ${quoted(refOf(recordedRisk))} (${recordedRisk.status}); nothing was written`, {
        risk: riskData(recordedRisk), missing: missing.slice(0, LISTED), missing_more: Math.max(0, missing.length - LISTED),
      })
    }
    if (recorded && given.intent !== 'new' && given.intent !== 'adopt') throw this.deleted(given.finding_id, recorded, overlap)
    if (!evidence) throw new Refusal('evidence_gone', `finding ${given.finding_id} has no evidence the platform can link now; nothing was written`)
    const goneLine = (instead: string) => recorded ? [`The risk this finding recorded, ${quoted(shown(recorded.ref_id, REF_MAX))}, is not in this model's register: the finding will record ${instead}.`] : []

    // Adopt: an open risk already on its elements, recorded in the finding; nothing is linked.
    if (given.intent === 'adopt') {
      const risk = whole.risks.get(given.risk_id!)
      if (!risk || !overlap.includes(risk)) {
        throw new Refusal('adopt_invalid', 'only an open risk of this model already on the finding\'s elements can be recorded for it; nothing was written: use a risk risk_exists named')
      }
      const ref = refOf(risk)
      const target = { risk_id: risk.risk_id, ref_id: ref }
      const facts = [risk.status, `treatment ${risk.treatment}`, ...(risk.owner === null ? [] : [`owner ${quoted(shown(risk.owner, NAME_MAX))}`])]
      // What it carries is matched on the exact key: a risk on one exposure of an element is not on its other exposures.
      const keys = allKeysOf(evidence)
      const carries = carriedBy(risk, keys)
      const lacks = missingFrom(risk, keys)
      const text = (t: string | null) => (t === null ? 'no text' : quoted(shown(t, STATEMENT_SHOWN)))
      return finish({
        ...base, kind: 'adopt', create: null, target, links: [], notLinked: [], notEvidence: [],
        ask: raiseAdoptAsk(ref, given.finding_id),
        state: stateOf(null, { risk_id: risk.risk_id, rev: risk.rev, status: risk.status, anchors: sorted(risk.anchor_ids), keys: sorted(risk.evidence_keys) }),
      }, [
        ...head,
        `Record risk ${quoted(ref)} [${shown(risk.risk_id, REF_MAX)}] (${facts.join(', ')}) for this finding${risk.event === null ? '' : `: ${quoted(shown(risk.event, EVENT_MAX))}`}. Nothing is linked or changed on the platform.`,
        `  Because: ${text(risk.cause)}`,
        `  Resulting in: ${text(risk.impact)}`,
        carries.length ? `  Carries: ${fiveOf(carries)}.` : "  Carries none of this finding's evidence.",
        ...(lacks.length ? [`  Not on this risk: ${fiveOf(lacks)}, so triage doesn't hold them: link them after with intent link.`] : []),
        ...goneLine(quoted(ref)),
      ])
    }

    // A new risk.
    if (overlap.length && given.intent !== 'new') {
      throw new Refusal('risk_exists', `open risks are already on this finding's elements: ${overlap.slice(0, 5).map((r) => quoted(refOf(r))).join(', ')}${overlap.length > 5 ? `, and ${overlap.length - 5} more` : ''}; nothing was written`, risksData(overlap))
    }
    // The note: the finding's own words, which go to the platform, must pass the check the person's words pass.
    const note = provenanceNote(given.finding_id, title, claim)
    if (!findingTextOk(title) || !findingTextOk(claim) || lineRefusal('notes', note, NOTE_MAX, this.options.shownTerms?.(modelId) ?? NO_TERMS_SHOWN)) {
      throw new Refusal('finding_text_refused', `finding ${given.finding_id}'s title or claim holds text a risk's notes can't take (a line break, or an invisible or control character): fix it in the findings file first`)
    }
    const create: RiskCreateInput = {
      causeText: given.texts.cause!, eventText: given.texts.event!, impactText: given.texts.impact!, origin: evidence.origin,
      evidence: { evidenceKey: evidence.seed.key }, notes: note,
      ...(given.likelihood ? { assessedLikelihood: given.likelihood.value } : {}),
      ...(given.impact ? { assessedImpact: given.impact.value } : {}),
      ...(given.texts.owner !== undefined ? { owner: given.texts.owner } : {}),
      ...(given.review_by ? { reviewBy: given.review_by } : {}),
      ...(given.treatment ? { treatment: given.treatment.value } : {}),
      ...(given.texts.treatment_plan !== undefined ? { treatmentPlan: given.texts.treatment_plan } : {}),
      ...(given.treatment_due ? { treatmentDue: given.treatment_due } : {}),
    }
    const lines = [...head, ...newRiskLines(given, note, evidence)]
    if (overlap.length) {
      const refs = overlap.slice(0, 10).map((r) => quoted(refOf(r)))
      lines.push(`Open risks already on its elements, which this new risk is created beside: ${refs.join(', ')}${overlap.length > 10 ? `, and ${overlap.length - 10} more` : ''}.`)
    }
    // Closed risks on its elements: one may be what the person means, reopened rather than raised again.
    const closed = [...whole.risks.values()].filter((r) => r.status === 'closed' && keysOn(r, allKeysOf(evidence)).length > 0)
    if (closed.length) {
      const refs = closed.slice(0, 5).map((r) => quoted(refOf(r)))
      lines.push(`Closed risks on its elements: ${refs.join(', ')}${closed.length > 5 ? `, and ${closed.length - 5} more` : ''}; a closed risk can be reopened with manage_risks instead.`)
    }
    lines.push(...goneLine('the new one'), 'The finding records the new risk before the rest of its evidence is linked.')
    return finish({
      ...base, kind: 'create', create, target: null, links: evidence.rest, notLinked: evidence.notLinked, notEvidence: evidence.notEvidence,
      ask: raiseRiskAsk(given.finding_id, modelName),
      state: stateOf({ open: overlap.map((r) => [r.risk_id, r.rev]), closed: closed.map((r) => [r.risk_id, r.rev]) }, null),
    }, lines)
  }

  /** The recorded risk is gone: named, with the open risks on the finding's elements the person may adopt instead. */
  private deleted(findingId: string, recorded: RecordedRisk, overlap: readonly WriteRisk[]): Refusal {
    return new Refusal('risk_deleted', `the risk finding ${findingId} raised, ${quoted(shown(recorded.ref_id, REF_MAX))}, is not in this model's register now; nothing was written: raise a new one, or record an open risk it names, only if the person chooses to`, {
      risk_id: shown(recorded.id, REF_MAX), ref_id: shown(recorded.ref_id, REF_MAX), ...risksData(overlap),
    })
  }

  private async commit(dir: string, input: Input, context: ToolContext): Promise<ToolResult<Record<string, unknown>>> {
    const taken = this.plans.take(input.plan_id!, dir)
    if (taken.status === 'spent') throw new Refusal(taken.end === 'stale' ? 'plan_stale' : 'plan_used', SPENT[taken.end])
    if (taken.status !== 'ok') {
      if (taken.status === 'expired') throw new Refusal('plan_expired', 'the plan is older than 30 minutes: prepare again')
      if (taken.status === 'other_model') throw new Refusal('plan_other_model', 'the plan was prepared for another model directory')
      if (taken.status === 'running') throw new Refusal('busy', 'a commit of this plan is running now')
      throw new Refusal('plan_not_found', 'no such plan in this session (a restart forgets plans): prepare again')
    }
    const plan = taken.plan
    const p = plan.input
    const differs = !(plan.lines.length === input.lines!.length && plan.lines.every((l, i) => l === input.lines![i]))
    const answer = applyAnswer(input.reply!)
    if (differs || answer === null) {
      this.plans.release(plan)
      if (differs) throw new Refusal('lines_differ', "the plan's lines go back exactly as prepare returned them, as the person was shown them; nothing was written")
      throw new Refusal('reply_not_answer', "the answer is 'yes' or 'cancel'; nothing was written", { ask: p.ask })
    }
    if (answer === 'cancel') {
      this.plans.consume(plan, 'cancelled')
      return { success: true, data: { plan_id: plan.id, cancelled: true, written: 0 } }
    }

    return this.turns.run(p.model_id, async () => {
      const stale = (changed: string[], message: string): never => {
        this.plans.consume(plan, 'stale')
        throw new Refusal('plan_stale', message, { changed })
      }
      const reads = this.options.reads(context)
      const register = registerOf(context)
      let planned: Planned
      try {
        if (typeof reads === 'string') throw new Refusal('not_available', reads)
        const modelId = await platformModelOf(dir)
        if (modelId !== p.model_id) stale(['model'], 'the model directory is linked to another platform model now; nothing was written: prepare again')
        planned = await this.planOf(modelId, p.given, reads as RaiseReads, register)
      } catch (err) {
        if (err instanceof Refusal && err.code === 'plan_stale') throw err
        const part = err instanceof Refusal ? STALE_PART[err.code] : undefined
        if (part) stale([part], `the finding, the register or the model changed since prepare (${err instanceof Refusal ? err.code : part}); nothing was written: prepare again`)
        // A read that failed: nothing was written, and the plan may be committed again.
        this.plans.release(plan)
        throw err
      }
      const now = this.inputOf(p.model_id, p.given, planned)
      if (fingerprintOf(dir, now, planned.lines) !== plan.fingerprint) {
        const changed = (Object.keys(STATE_PART) as Array<keyof typeof STATE_PART>).filter((k) => canonical(planned.state[k]) !== canonical(p.state[k]))
        const parts = [...new Set(changed.map((k) => STATE_PART[k]))]
        stale(parts.length ? parts : ['lines'], `what the plan rests on changed since prepare (${parts.join(', ') || 'what the lines show'}); nothing was written: prepare again, and show the person the new lines`)
      }

      // What the answers after a write need, had before it, so nothing after the write can lose the risk.
      const workingFolder = workingFolderOf(this.options.workingFolder)
      const origin = originOf(this.options.platformUrl?.() ?? getPlatformUrl().url)
      const link = (riskId?: string) => risksLink(origin, p.model_id, riskId)

      if (planned.kind === 'adopt') return this.adopt(plan, planned, workingFolder, link)
      if (planned.kind === 'link') {
        this.plans.consume(plan, 'committed')
        const target = planned.target!
        const base = { plan_id: plan.id, risk_id: target.risk_id, ref_id: target.ref_id, risks_link: link(target.risk_id), not_evidence: planned.notEvidence }
        const failed = (why: string) => ({ created: false, message: `links to the risk ${quoted(target.ref_id)} may have been made, but what follows failed (${why}): open its Risks page (${link(target.risk_id)})` })
        return this.afterWrite(target.risk_id, base, failed, async () => {
          const done = await this.linkAll(register, p.model_id, target.risk_id, planned.links, planned.notLinked, 0, base)
          return { success: true, data: { ...base, ...done } }
        })
      }
      return this.create(plan, planned, register, workingFolder, link)
    })
  }

  /** Create the new risk with its seed, record it in the finding, then link the rest. */
  private async create(plan: SettlePlan<PlanInput>, planned: Planned, register: RegisterAccess, workingFolder: string, link: (riskId?: string) => string): Promise<ToolResult<Record<string, unknown>>> {
    const p = plan.input
    // The create may have reached the platform: the plan is not committed again, and the person looks first.
    const unsure = (code: string): never => {
      this.plans.consume(plan, 'failed')
      throw new Refusal('write_failed', `the platform's answer could not be read, so the risk may or may not have been created: open the model's Risks page (${link()}) and look for ${quoted(shown(p.event ?? '', EVENT_MAX))} before raising again`, { error_code: code })
    }
    let riskId: string | null
    try {
      riskId = await register.create(p.model_id, planned.create!)
    } catch (err) {
      const code = err instanceof RiskRegisterRequestError ? err.code : 'UNEXPECTED'
      const words = NOT_CREATED[code as RiskRegisterErrorCode]
      if (words) {
        this.plans.release(plan)
        throw new Refusal('write_failed', words, { error_code: code })
      }
      return unsure(code)
    }
    // No id: the client gives null for any answer that is not one, so it can't be told from a model the platform lacks.
    if (riskId === null) return unsure('UNCONFIRMED')
    this.plans.consume(plan, 'committed')
    const created = riskId
    const shownId = shown(created, REF_MAX)
    const unrecorded = (why: string, refId: string, other?: RecordedRisk): ToolResult<Record<string, unknown>> => ({
      success: true,
      data: {
        plan_id: plan.id, risk_id: shownId, ref_id: refId, risks_link: link(created), not_evidence: planned.notEvidence, recorded: false,
        ...(other ? { recorded_risk: { risk_id: shown(other.id, REF_MAX), ref_id: shown(other.ref_id, REF_MAX) } } : {}),
        linked: 1, not_linked: [...planned.notLinked.map(({ key, why: w }) => ({ key, why: w })), ...planned.links.map((k) => ({ key: k.key, why: 'not linked: the finding does not record the risk' }))],
      },
      warnings: [`The risk is on the platform as ${quoted(refId)}, but finding ${p.given.finding_id} does not record it${other ? `: it records ${quoted(shown(other.ref_id, REF_MAX))}` : ''} (${why}); don't raise it again${!other && RISK_ID.test(created) ? `: record it with intent adopt and risk_id ${created}, then link the rest with intent link` : ''}.`],
    })
    // An id the findings file can't take is never written there: the whole file would stop reading.
    if (!RISK_ID.test(created)) return unrecorded("the platform answered an id the findings file can't take", shownId)

    const base0 = { plan_id: plan.id, risk_id: created, risks_link: link(created), not_evidence: planned.notEvidence }
    const failed = (why: string) => ({ created: true, message: `the risk ${quoted(shownId)} was created, but what follows failed (${why}): open its Risks page (${link(created)}) and don't raise it again` })
    return this.afterWrite(created, base0, failed, async () => {
      // Its reference, as the register holds it, recorded in the finding before any link.
      const after = await readWholeRegister(register.read, p.model_id)
      const refId = recordedRef(after.state === 'read' ? after.risks.get(created)?.ref_id ?? null : null, created)
      const recorded = await this.record(planned.file, workingFolder, p.model_id, p.given.finding_id, { id: created, ref_id: refId }, planned.bound)
      if (!recorded.ok) return unrecorded(recorded.why, refId, recorded.other)
      const base = { ...base0, ref_id: refId }
      const done = await this.linkAll(register, p.model_id, created, planned.links, planned.notLinked, 1, base)
      return { success: true, data: { ...base, recorded: true, ...done } }
    })
  }

  /**
   * Record an existing risk in the finding; nothing goes to the platform. A findings file that changed beside it is
   * not read again: nothing was written anywhere, so the plan is stale and is prepared again.
   */
  private async adopt(plan: SettlePlan<PlanInput>, planned: Planned, workingFolder: string, link: (riskId?: string) => string): Promise<ToolResult<Record<string, unknown>>> {
    const target = planned.target!
    const recorded = await this.record(planned.file, workingFolder, plan.input.model_id, plan.input.given.finding_id, { id: target.risk_id, ref_id: target.ref_id }, planned.bound, false)
    if (!recorded.ok) {
      if (recorded.changed) {
        this.plans.consume(plan, 'stale')
        throw new Refusal('plan_stale', 'the findings file changed since the plan was read; nothing was written: prepare again', { changed: ['finding'] })
      }
      this.plans.release(plan)
      throw new Refusal('write_failed', `the finding could not record the risk (${recorded.why}); nothing was written`)
    }
    this.plans.consume(plan, 'committed')
    return { success: true, data: { plan_id: plan.id, risk_id: target.risk_id, ref_id: target.ref_id, risks_link: link(target.risk_id), recorded: true, linked: 0 } }
  }

  /** Whatever follows a write to the platform: an unexpected failure there still answers with the risk, in the words the kind of write gives. */
  private async afterWrite(riskId: string, base: Record<string, unknown>, failed: (why: string) => { created: boolean; message: string }, run: () => Promise<ToolResult<Record<string, unknown>>>): Promise<ToolResult<Record<string, unknown>>> {
    try {
      return await run()
    } catch (err) {
      if (err instanceof Refusal) throw err
      const { created, message } = failed(err instanceof FindingsFileError ? err.code : 'unexpected')
      throw new Refusal('write_failed', message, { ...base, risk_id: shown(riskId, REF_MAX), created })
    }
  }

  /**
   * Link each key, one call at a time, never retried. A `false` is checked with one register read: the risk gone from
   * it is `risk_gone`; otherwise the key may not be linked, and the links stop, as for any other failure.
   */
  private async linkAll(register: RegisterAccess, modelId: string, riskId: string, keys: readonly EvidenceKey[], before: readonly NotLinked[], start: number, base: Record<string, unknown>): Promise<{ linked: number; not_linked: Array<{ key: string; why: string }> }> {
    const notLinked = before.map(({ key, why }) => ({ key, why }))
    let linked = start
    const stop = (i: number, why: string) => notLinked.push({ key: keys[i]!.key, why }, ...keys.slice(i + 1).map((r) => ({ key: r.key, why: 'not linked: the links stopped' })))
    for (const [i, k] of keys.entries()) {
      let ok: boolean
      try {
        ok = await register.link(riskId, k.key)
      } catch (err) {
        const code = err instanceof RiskRegisterRequestError ? err.code : 'UNEXPECTED'
        if (code === 'RISK_ANCHOR_NOT_FOUND') {
          notLinked.push({ key: k.key, why: 'not on the platform model now' })
          continue
        }
        // An answer that was lost may hide a link that was made.
        stop(i, `may not be linked: ${code}`)
        break
      }
      if (!ok) {
        const now = await readWholeRegister(register.read, modelId)
        if (now.state === 'read' && !now.risks.has(riskId)) {
          throw new Refusal('risk_gone', "the risk is no longer in this model's register: the links stopped", {
            ...base, recorded: true, linked, not_linked: [...notLinked, ...keys.slice(i).map((r) => ({ key: r.key, why: 'not linked: the risk is gone' }))],
          })
        }
        stop(i, 'may not be linked: the platform answered no')
        break
      }
      linked++
    }
    return { linked, not_linked: notLinked }
  }

  /**
   * Record the risk in the finding, with the hash the commit read. When the file changed beside it, read again and
   * record once more: only into the same finding (its title and claim as the plan bound them), and only over no risk,
   * or over the gone risk the plan bound. With `retry` off, a changed file is answered as such.
   */
  private async record(file: FindingsFile, workingFolder: string, modelId: string, findingId: string, risk: RecordedRisk, bound: Bound, retry = true): Promise<{ ok: true } | { ok: false; why: string; other?: RecordedRisk; changed?: true }> {
    const write = async (f: FindingsFile) => {
      f.doc.update(findingId, { risk })
      await writeAnalysisFile({ workingFolder, rel: `${f.slug}/${FINDINGS_FILE}`, content: f.doc.toString(), expected: f.hash, baseDir: this.options.baseDir })
    }
    try {
      await write(file)
      return { ok: true }
    } catch (err) {
      if (!(err instanceof FindingsFileError) || err.code !== 'changed') return { ok: false, why: `the findings file could not be written: ${err instanceof FindingsFileError ? err.code : 'io'}` }
      if (!retry) return { ok: false, why: 'the findings file changed', changed: true }
    }
    try {
      const lookup = await lookupFindings(workingFolder, modelId, { baseDir: this.options.baseDir, entryCheck: findingEntryCheck })
      const block = writeBlock(lookup)
      if (block) return { ok: false, why: `the findings file can't be written now: ${block.code}` }
      const again = lookup.match
      const node = again?.doc.entry(findingId)
      if (!again || !node) return { ok: false, why: 'the finding is no longer in the findings file' }
      const now = node.toJSON() as { risk?: RecordedRisk; title?: unknown; claim?: unknown }
      if (now.title !== bound.title || now.claim !== bound.claim) return { ok: false, why: 'the finding changed since the plan' }
      if (now.risk?.id === risk.id) return { ok: true }
      if (now.risk && now.risk.id !== bound.gone?.id) return { ok: false, why: 'the finding records another risk now', other: now.risk }
      await write(again)
      return { ok: true }
    } catch (err) {
      return { ok: false, why: `the findings file could not be written: ${err instanceof FindingsFileError ? err.code : 'io'}` }
    }
  }
}

/** A risk as a refusal's data names it: its text neutral and cut. */
function riskData(r: WriteRisk): Record<string, unknown> {
  return {
    risk_id: r.risk_id, ref_id: refOf(r), rev: r.rev, status: r.status, treatment: r.treatment,
    event: r.event === null ? null : shown(r.event, EVENT_MAX), owner: r.owner === null ? null : shown(r.owner, NAME_MAX),
  }
}

/** The model's Risks page, and one risk on it, from the platform URL's origin (never its user name or path). */
function risksLink(origin: string, modelId: string, riskId?: string): string {
  return `${origin}/risks?model=${encodeURIComponent(modelId)}${riskId ? `&risk=${encodeURIComponent(riskId)}` : ''}`
}

/** The lines every plan starts with: the model, then the finding and, when it can't be told, its freshness. */
function headLines(modelId: string, modelName: string, findingId: string, title: string, status: string, freshness: string): string[] {
  return [
    `Model: ${quoted(shown(modelName, NAME_MAX))} [${modelId}]`,
    `Finding ${findingId} ${quoted(shown(title, NAME_MAX))} (${status})`,
    ...(freshness === 'unchanged' ? [] : ["  This finding's freshness can't be told here: recheck it first if it matters."]),
  ]
}

/** A new risk's lines: its statement, what the person gave, the note, and every key one yes links. */
function newRiskLines(g: Given, note: string, evidence: RaiseEvidence): string[] {
  const set: string[] = []
  if (g.likelihood) set.push(`likelihood ${g.likelihood.word}`)
  if (g.impact) set.push(`impact rating ${g.impact.word}`)
  if (g.texts.owner !== undefined) set.push(`owner ${quoted(g.texts.owner)}`)
  if (g.review_by) set.push(`review by ${g.review_by}`)
  if (g.treatment) set.push(`treatment ${g.treatment.word}`)
  if (g.texts.treatment_plan !== undefined) set.push(`treatment plan ${quoted(g.texts.treatment_plan)}`)
  if (g.treatment_due) set.push(`treatment due ${g.treatment_due}`)
  return [
    'New risk:',
    `  Because: ${quoted(g.texts.cause!)}`,
    `  May occur: ${quoted(g.texts.event!)}`,
    `  Resulting in: ${quoted(g.texts.impact!)}`,
    set.length ? `  Given in this conversation: ${set.join(', ')}` : '  Likelihood, impact rating, owner, review date and treatment: not set; they are yours to give.',
    `  Notes: ${quoted(note)}`,
    `Seed evidence: ${evidence.seed.label}`,
    // Every key one yes links is named: a linked exposure is then held from triage.
    ...keysOf(evidence).slice(1).map((k) => `Then linked: ${k.label}`),
    ...evidenceLines(evidence.notLinked, evidence.notEvidence),
  ]
}

/** What is not linked and not evidence: these write nothing, so past `LISTED` they are counted. */
function evidenceLines(notLinked: readonly NotLinked[], notEvidence: readonly NotEvidence[]): string[] {
  return [
    ...listed(notLinked.map((k) => `Not linked: ${k.label}: ${k.why}`), (n) => `Not linked: ${n} more`),
    ...listed(notEvidence.map((e) => `Not evidence: ${quoted(shown(e.id, NAME_MAX))}: ${e.why}`), (n) => `Not evidence: ${n} more`),
  ]
}

/** The labels of the first five keys, the rest counted. */
function fiveOf(keys: readonly EvidenceKey[]): string {
  return `${keys.slice(0, 5).map((k) => k.label).join(', ')}${keys.length > 5 ? `, and ${keys.length - 5} more` : ''}`
}

/** At most `LISTED` lines, the rest counted in one more. */
function listed(lines: string[], more: (n: number) => string): string[] {
  return lines.length > LISTED ? [...lines.slice(0, LISTED), more(lines.length - LISTED)] : lines
}

/** The platform's reads for one call, through the session's client, the exposure list read once; why not, when there is none. */
export function liveRaiseReads(context: ToolContext): RaiseReads | string {
  if (!context.apolloClient) return context.clientUnavailableReason ?? 'not signed in: sign in to read the model from the platform'
  const client = context.apolloClient
  const platform = livePlatform(client)
  const held = new Map<string, Promise<ModelExposureList>>()
  const listExposures = (modelId: string) => {
    let read = held.get(modelId)
    if (!read) {
      read = platform.listExposures(modelId)
      held.set(modelId, read)
      read.catch(() => held.delete(modelId))
    }
    return read
  }
  const reads: DossierReads = { exportModel: (modelId) => platform.exportModel(modelId), listExposures }
  return { sources: createFindingSources(reads, (modelId) => currentFingerprint(modelId, { client })), exposures: listExposures }
}

export const raiseRiskTool = new RaiseRiskTool({ reads: liveRaiseReads, shownTerms })
