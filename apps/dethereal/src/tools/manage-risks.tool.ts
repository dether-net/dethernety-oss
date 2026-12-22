/**
 * manage_risks: close, reopen, or change the treatment of one risk in the platform's risk register, in two steps,
 * the person's answer between them.
 *
 * `prepare` reads the whole register of the model the directory is linked to (never a model named in the input), finds
 * the risk there at the revision the person saw, writes nothing, and returns the lines (the model first) and the one
 * question, which names the operation and the risk. `commit` takes the plan, the lines exactly as returned and the
 * answer exactly as given: on `yes` it records the answer, reads the register again inside the model's turn, and
 * writes only if the risk is still as prepare read it, with the platform's revision guard as the last check; on
 * `cancel` it writes nothing. A plan is held in this process only, expires, and commits at most once.
 *
 * It sends one status change or one treatment update, of the treatment keys only: never another field, never a
 * deletion, never evidence. A `false` from the platform's guard is answered after one more read, never retried.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { DtRiskRegister, RISK_TREATMENTS, RiskRegisterRequestError, type RiskRegisterErrorCode, type RiskUpdateChanges } from '@dethernety/dt-core'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, need, only, PLAN_ID, PLATFORM_ID, REPLY_INPUT_MAX } from './input-rules.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { SettlePlanStore } from '../utils/settle-plans.js'
import { platformModelOf, TriageModelError } from '../triage/model.js'
import { applyAnswer } from '../triage/dispositions.js'
import { modelTurns } from '../triage/turns.js'
import { quoted } from '../triage/text.js'
import { LOGIN_SENTENCE } from '../triage/kg.js'
import { RecordError, recordedText } from '../triage/log.js'
import { evidenceLiveWords, readWholeRegister, type RegisterRead, type WriteRisk } from '../analysis/risks.js'
import { recordRiskEdit, RISK_LOG_FILE, type LoggedRiskEdit, type RiskEditOp } from '../analysis/risk-log.js'
import { riskEditAsk } from '../analysis/asks.js'
import { lineRefusal } from '../analysis/findings/tool-input.js'
import { shownTerms } from '../analysis/dossier/kg-shown.js'
import { cutEnd } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { wrapLines } from '../analysis/render/wrap.js'

/** The longest treatment plan the tool takes: the platform takes 2000, the line check every text passes 1800. */
export const TREATMENT_PLAN_MAX = 1800

const TREATMENT_FIELDS = ['treatment', 'treatment_plan', 'treatment_due'] as const

const InputSchema = z.object({
  action: z.enum(['prepare', 'commit']).describe("'prepare' checks one change and returns a plan; 'commit' writes it after the person's answer"),
  directory_path: z.string().max(4096).describe("The model directory: the change is made in the register of the platform model it is linked to"),
  risk_id: PLATFORM_ID.optional().describe("For 'prepare': the risk's id, as findings list or the dossier gave it"),
  expected_rev: z.number().int().min(0).max(2 ** 31).optional().describe("For 'prepare': the risk's revision as the person saw it"),
  op: z.enum(['close', 'reopen', 'treatment']).optional().describe("For 'prepare': close, reopen, or change the treatment"),
  treatment: z.string().max(64).optional().describe("For op 'treatment': undecided, accept, mitigate, transfer or avoid, as the person said it"),
  treatment_plan: z.string().max(REPLY_INPUT_MAX).optional().describe(`For op 'treatment': the person's plan, one line of at most ${TREATMENT_PLAN_MAX} characters`),
  treatment_due: z.string().max(64).optional().describe("For op 'treatment': the date it is due, YYYY-MM-DD"),
  plan_id: PLAN_ID.optional().describe("For 'commit': the plan its prepare returned"),
  lines: z.array(z.string().max(2000)).max(400).optional().describe("For 'commit': the plan's lines, exactly as prepare returned them"),
  reply: z.string().max(REPLY_INPUT_MAX).optional().describe("For 'commit': the person's answer to the question, exactly as given (yes or cancel)"),
}).strict().superRefine((d, ctx) => {
  const given = TREATMENT_FIELDS.filter((f) => d[f] !== undefined)
  if (d.action === 'prepare') {
    need(ctx, d.risk_id !== undefined, 'risk_id', 'prepare')
    need(ctx, d.expected_rev !== undefined, 'expected_rev', 'prepare')
    need(ctx, d.op !== undefined, 'op', 'prepare')
    if (d.op === 'treatment') need(ctx, given.length > 0, 'treatment, treatment_plan or treatment_due', "op 'treatment'")
    else only(ctx, given.length > 0, 'treatment, treatment_plan and treatment_due', "op 'treatment'")
    only(ctx, d.plan_id !== undefined || d.lines !== undefined || d.reply !== undefined, 'plan_id, lines and reply', "'commit'")
  } else {
    need(ctx, !!d.plan_id, 'plan_id', 'commit')
    need(ctx, !!d.lines, 'lines', 'commit')
    need(ctx, d.reply !== undefined, 'reply', 'commit')
    only(ctx, d.risk_id !== undefined || d.expected_rev !== undefined || d.op !== undefined || given.length > 0, 'risk_id, expected_rev, op and the treatment fields', "'prepare'")
  }
})
type Input = z.infer<typeof InputSchema>

/** The one write a plan makes. */
type RiskWrite = { kind: 'status'; status: 'open' | 'closed' } | { kind: 'update'; changes: Pick<RiskUpdateChanges, 'treatment' | 'treatmentPlan' | 'treatmentDue'> }

/** What a risk change binds: the fields the lines show and the write rests on, as prepare read them. */
type Bound = Omit<WriteRisk, 'risk_id' | 'anchor_ids' | 'anchors_dropped'>
const BOUND_KEYS: ReadonlyArray<keyof Bound> = ['model_name', 'ref_id', 'rev', 'status', 'treatment', 'treatment_plan', 'treatment_due', 'owner', 'event']
const boundOf = (r: WriteRisk): Bound => Object.fromEntries(BOUND_KEYS.map((k) => [k, r[k]])) as Bound

/**
 * The evidence a close or reopen binds: closing lifts triage's hold on it, and a link adds evidence without a new
 * revision, so the revision alone can't show it changed. Null for a treatment change, which holds nothing.
 */
type Evidence = { keys: string[]; ids: string[]; dropped: number; live: WriteRisk['evidence_live'] } | null
const evidenceOf = (r: WriteRisk, write: RiskWrite): Evidence =>
  write.kind === 'status' ? { keys: [...r.evidence_keys].sort(), ids: [...r.anchor_ids].sort(), dropped: r.anchors_dropped, live: r.evidence_live } : null
const sameEvidence = (a: Evidence, b: Evidence) => JSON.stringify(a) === JSON.stringify(b)

interface PlanInput {
  model_id: string
  risk_id: string
  /** The reference as the lines show it */
  ref_id: string
  op: RiskEditOp
  write: RiskWrite
  bound: Bound
  evidence: Evidence
}
type RiskPlanEnd = 'committed' | 'stale' | 'failed' | 'cancelled' | 'changed'

const SPENT: Record<RiskPlanEnd, string> = {
  committed: 'the plan was committed already: the change is made',
  stale: 'the plan was found stale and nothing was changed: prepare again',
  cancelled: 'the plan was cancelled: prepare again',
  failed: "the plan was committed already and its write failed: read the risk again (findings list) before preparing again",
  changed: 'the plan was committed already and the platform found the risk changed elsewhere: read it again, then prepare again',
}

class Refusal extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
  }
}

/** The register calls this tool makes: the read, a status change and a treatment update; nothing else. */
interface RegisterAccess {
  read: RegisterRead
  setStatus: (riskId: string, status: 'open' | 'closed', expectedRev: number) => Promise<boolean>
  update: (riskId: string, expectedRev: number, changes: RiskUpdateChanges) => Promise<boolean>
}

function registerOf(context: ToolContext): RegisterAccess {
  const register = new DtRiskRegister(context.apolloClient!)
  return { read: (id) => register.read(id), setStatus: (id, s, rev) => register.setStatus(id, s, rev), update: (id, rev, c) => register.update(id, rev, c) }
}

/** What a failed write is answered with, by its code; the server's message is never shown. */
const UNSURE = "the platform's answer could not be read, so the change may or may not have been made: read the risk again (findings list) before preparing again"
const WRITE_FAILURES: Partial<Record<RiskRegisterErrorCode, string>> = {
  UNAUTHENTICATED: `${LOGIN_SENTENCE}; nothing was changed`,
  FORBIDDEN: "your account may not change this model's risks; nothing was changed",
  NETWORK: UNSURE,
  UNKNOWN: UNSURE,
  BAD_ANSWER: UNSURE,
  GRAPHQL_VALIDATION_FAILED: 'the platform did not take the register write; nothing was changed',
  RISK_INPUT_INVALID: 'the platform refused the change as invalid; nothing was changed',
}
/** The codes that mean the platform wrote nothing: the plan may be committed again. */
const NOTHING_WRITTEN: ReadonlySet<string> = new Set(['UNAUTHENTICATED', 'FORBIDDEN', 'GRAPHQL_VALIDATION_FAILED', 'RISK_INPUT_INVALID'])

const REF_MAX = 40
const NAME_MAX = 80
const EVENT_MAX = 200
const OLD_PLAN_MAX = 120

const shown = (text: string, max: number) => cutEnd(neutral(text), max)
/** The reference the lines, the ask and the record name: the risk's id when its reference is blank. */
const refOf = (r: WriteRisk) => cutEnd(neutral(r.ref_id ?? '').trim(), REF_MAX) || shown(r.risk_id, REF_MAX)

/** The risk as it is now, for an answer that says it changed. */
const currentOf = (r: WriteRisk) => ({
  rev: r.rev, status: r.status, treatment: r.treatment,
  treatment_plan: r.treatment_plan === null ? null : shown(r.treatment_plan, EVENT_MAX),
  treatment_due: r.treatment_due === null ? null : shown(r.treatment_due, 20),
  owner: r.owner === null ? null : shown(r.owner, NAME_MAX),
})

/** The lines the person is shown: the model, the risk, each change, and where the answer is recorded. */
function linesOf(modelId: string, r: WriteRisk, write: RiskWrite): string[] {
  const owner = r.owner === null || r.owner.trim() === '' ? 'no owner' : `owner ${quoted(shown(r.owner, NAME_MAX))}`
  const lines = [
    `Model: ${r.model_name === null ? '(no name)' : quoted(shown(r.model_name, NAME_MAX))} [${modelId}]`,
    `Risk ${quoted(refOf(r))} (rev ${r.rev}): ${r.status}, treatment ${r.treatment}, ${owner}`,
    ...(r.event === null ? [] : [`  Event: ${quoted(shown(r.event, EVENT_MAX))}`]),
  ]
  const evidence = evidenceOf(r, write)
  if (evidence) {
    const n = evidence.keys.length
    const unread = evidence.dropped ? `, and ${evidence.dropped} evidence ids that could not be read` : ''
    const live = evidenceLiveWords(evidence.live)
    lines.push(`  Evidence: ${n} ${n === 1 ? 'piece' : 'pieces'}${unread}${live ? `; ${live}` : ''}`)
  }
  if (write.kind === 'status') {
    if (write.status === 'closed') {
      lines.push("Change: close it (open → closed). Closing it lifts triage's hold on the exposures that are its evidence.")
      if (r.treatment === 'undecided') lines.push('  Its treatment was never decided.')
    } else {
      lines.push('Change: reopen it (closed → open).')
      if (evidence?.live.dispositioned || evidence?.live.gone) lines.push('  Some of its evidence was dispositioned in triage or is gone from the model: it is reopened on that evidence as it is now.')
    }
  } else {
    const c = write.changes
    if (c.treatment !== undefined) lines.push(`Change: treatment: ${r.treatment} → ${c.treatment}`)
    if (c.treatmentPlan !== undefined) {
      const before = r.treatment_plan === null ? 'none' : quoted(shown(r.treatment_plan, OLD_PLAN_MAX))
      lines.push(`Change: treatment plan: ${before} → ${quoted(shown(c.treatmentPlan ?? '', TREATMENT_PLAN_MAX + 2))}`)
    }
    if (c.treatmentDue !== undefined) lines.push(`Change: treatment due: ${r.treatment_due === null ? 'none' : quoted(shown(r.treatment_due, 20))} → ${c.treatmentDue}`)
  }
  lines.push(`Your answer and the outcome are recorded on this machine, in .dethereal/${RISK_LOG_FILE}.`)
  return wrapLines(lines)
}

const fingerprintOf = (dir: string, modelId: string, riskId: string, bound: Bound, evidence: Evidence, write: RiskWrite, lines: string[]): string =>
  createHash('sha256').update(JSON.stringify({ dir, modelId, riskId, bound, evidence, write, lines }), 'utf8').digest('hex')

/** Whether the risk reads as `write` would leave it, one revision on: the platform may have taken it. */
function asWritten(r: WriteRisk, rev: number, write: RiskWrite): boolean {
  if (r.rev !== rev + 1) return false
  if (write.kind === 'status') return r.status === write.status
  const c = write.changes
  return (c.treatment === undefined || r.treatment === c.treatment) &&
    (c.treatmentPlan === undefined || r.treatment_plan === c.treatmentPlan) &&
    (c.treatmentDue === undefined || r.treatment_due === c.treatmentDue)
}

/** A real calendar date, YYYY-MM-DD. */
function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const [y, m, d] = text.split('-').map(Number) as [number, number, number]
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}

/** The treatment fields given, checked: the words exactly, case aside; a real date; one clean line. */
function treatmentInput(input: Input, modelId: string): { treatment?: string; plan?: string; due?: string } {
  const out: { treatment?: string; plan?: string; due?: string } = {}
  if (input.treatment !== undefined) {
    const t = RISK_TREATMENTS.find((x) => x === input.treatment!.trim().toLowerCase())
    if (!t) throw new Refusal('value_invalid', `treatment is one of ${RISK_TREATMENTS.join(', ')}`, { field: 'treatment' })
    out.treatment = t
  }
  if (input.treatment_due !== undefined) {
    if (!isDate(input.treatment_due)) throw new Refusal('value_invalid', 'treatment_due is a date, YYYY-MM-DD', { field: 'treatment_due' })
    out.due = input.treatment_due
  }
  if (input.treatment_plan !== undefined) {
    const refusal = lineRefusal('treatment_plan', input.treatment_plan, TREATMENT_PLAN_MAX, shownTerms(modelId))
    if (refusal) throw new Refusal(refusal.code, refusal.message, { field: refusal.field })
    out.plan = input.treatment_plan.trim()
  }
  return out
}

/** The write `op` makes on `r`, or null when it would change nothing. */
function writeOf(op: RiskEditOp, r: WriteRisk, t: { treatment?: string; plan?: string; due?: string }): RiskWrite | null {
  if (op === 'close') return r.status === 'closed' ? null : { kind: 'status', status: 'closed' }
  if (op === 'reopen') return r.status === 'open' ? null : { kind: 'status', status: 'open' }
  const changes: Pick<RiskUpdateChanges, 'treatment' | 'treatmentPlan' | 'treatmentDue'> = {}
  if (t.treatment !== undefined && t.treatment !== r.treatment) changes.treatment = t.treatment as RiskUpdateChanges['treatment']
  if (t.plan !== undefined && t.plan !== r.treatment_plan) changes.treatmentPlan = t.plan
  if (t.due !== undefined && t.due !== r.treatment_due) changes.treatmentDue = t.due
  return Object.keys(changes).length ? { kind: 'update', changes } : null
}

const notChecked = (reason: string) =>
  new Refusal('risk_not_checked', `the risk register could not be read (${cutEnd(neutral(reason), 120)}); nothing was changed`)

export class ManageRisksTool extends ClientDependentTool<Input, Record<string, unknown>> {
  readonly name = 'manage_risks'
  readonly description =
    "Close, reopen, or change the treatment of one risk in the platform's risk register, in two steps. 'prepare' " +
    '(directory_path, risk_id, expected_rev as the person saw it, op close | reopen | treatment, and for treatment any ' +
    'of treatment, treatment_plan, treatment_due) reads the register of the model the directory is linked to, writes ' +
    'nothing, and returns {plan_id, expires_at, lines, ask}: show the person the lines (the model first), then end the ' +
    "message with the ask exactly as returned. 'commit' (plan_id, the lines exactly as returned, and the person's own " +
    "reply exactly as typed) writes only on 'yes', and only if the risk is still as prepare read it; 'cancel' writes " +
    'nothing. Every answer is recorded on this machine before it counts. Call it from the main session only.'
  readonly inputSchema = InputSchema
  readonly plans = new SettlePlanStore<PlanInput, RiskPlanEnd>()
  /** Shared with the other tools that write a platform model. */
  readonly turns = modelTurns

  async execute(input: Input, context: ToolContext): Promise<ToolResult<Record<string, unknown>>> {
    try {
      const dir = await validatePathConfinement(input.directory_path)
      if (input.action === 'prepare') return await this.prepare(dir, input, registerOf(context))
      return await this.commit(dir, input, registerOf(context))
    } catch (err) {
      if (err instanceof Refusal) return coded(err.code, err.message, err.details)
      if (err instanceof TriageModelError || err instanceof RecordError) return coded(err.code, err.message)
      return { success: false, error: err instanceof Error ? err.message : 'manage_risks failed' }
    }
  }

  private async prepare(dir: string, input: Input, register: RegisterAccess): Promise<ToolResult<Record<string, unknown>>> {
    const modelId = await platformModelOf(dir)
    const given = treatmentInput(input, modelId)
    const whole = await readWholeRegister(register.read, modelId)
    if (whole.state !== 'read') throw notChecked(whole.reason)
    const risk = whole.risks.get(input.risk_id!)
    if (!risk) throw new Refusal('risk_not_in_model', "no risk with that id in the register of the model this directory is linked to; nothing was changed: read the risks again (findings list)")
    if (risk.rev !== input.expected_rev) {
      throw new Refusal('risk_changed', `the risk changed since it was read (rev ${risk.rev} now, not ${input.expected_rev}); nothing was changed: show the person the risk as it is now, and ask again`, { current: currentOf(risk) })
    }
    const op = input.op!
    const write = writeOf(op, risk, given)
    if (!write) throw new Refusal('no_change', 'the risk is already so: there is nothing to change')
    const lines = linesOf(modelId, risk, write)
    const bound = boundOf(risk)
    const evidence = evidenceOf(risk, write)
    const ref = refOf(risk)
    const plan = this.plans.add(dir, { model_id: modelId, risk_id: risk.risk_id, ref_id: ref, op, write, bound, evidence }, null, fingerprintOf(dir, modelId, risk.risk_id, bound, evidence, write, lines), lines)
    return { success: true, data: { plan_id: plan.id, expires_at: plan.expiresAtIso, model_id: modelId, risk_id: risk.risk_id, ref_id: ref, op, rev: risk.rev, lines, ask: riskEditAsk(op, ref) } }
  }

  private async commit(dir: string, input: Input, register: RegisterAccess): Promise<ToolResult<Record<string, unknown>>> {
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
    const reply = input.reply!
    const base = { at: new Date().toISOString(), plan_id: plan.id, model_id: p.model_id, op: p.op, risk_id: p.risk_id, ref_id: p.ref_id, rev_before: p.bound.rev }
    const append = (outcome: LoggedRiskEdit['outcome']) => recordRiskEdit(dir, (entries) => entries.push({ ...base, ...recordedText(reply), outcome }))
    /** Set the outcome of this commit's recorded yes. The write stands when the record can't be updated: a warning. */
    const settle = async (outcome: LoggedRiskEdit['outcome']): Promise<string[]> => {
      try {
        return (await recordRiskEdit(dir, (entries) => {
          const yes = [...entries].reverse().find((e) => e.plan_id === plan.id && 'answer' in e.outcome)
          if (yes) yes.outcome = outcome
        })).warnings
      } catch (err) {
        if (err instanceof RecordError) return [`the outcome was not recorded: ${err.message}`]
        throw err
      }
    }

    const differs = !(plan.lines.length === input.lines!.length && plan.lines.every((l, i) => l === input.lines![i]))
    const answer = applyAnswer(reply)
    if (differs || answer === null) {
      let warnings: string[]
      try {
        warnings = (await append({ refused: differs ? 'lines_differ' : 'reply_not_answer' })).warnings
      } finally {
        this.plans.release(plan)
      }
      if (differs) throw new Refusal('lines_differ', "the plan's lines go back exactly as prepare returned them, as the person was shown them; nothing was changed", warned(warnings))
      throw new Refusal('reply_not_answer', "the answer is 'yes' or 'cancel'; nothing was changed", { ask: riskEditAsk(p.op, p.ref_id), ...warned(warnings) })
    }
    if (answer === 'cancel') {
      let warnings: string[]
      try {
        warnings = (await append({ cancelled: true })).warnings
      } catch (err) {
        this.plans.release(plan)
        throw err
      }
      this.plans.consume(plan, 'cancelled')
      return { success: true, data: { plan_id: plan.id, cancelled: true, written: 0, ...warned(warnings) } }
    }
    // The answer is recorded before anything is written: an answer the record does not hold writes nothing.
    // Its warning comes back with the outcome's: the outcome is written through the same record.
    try {
      await append({ answer: 'yes' })
    } catch (err) {
      this.plans.release(plan)
      throw err
    }

    return this.turns.run(p.model_id, async () => {
      const stale = async (changed: string[], message: string): Promise<never> => {
        this.plans.consume(plan, 'stale')
        const warnings = await settle({ refused: 'plan_stale' })
        throw new Refusal('plan_stale', message, { changed, ...warned(warnings) })
      }
      let modelId: string
      try {
        modelId = await platformModelOf(dir)
      } catch (err) {
        this.plans.release(plan)
        await settle({ refused: err instanceof TriageModelError ? err.code : 'model_unread' })
        throw err
      }
      if (modelId !== p.model_id) return await stale(['model'], 'the model directory is linked to another platform model now; nothing was changed: prepare again')
      const whole = await readWholeRegister(register.read, modelId)
      if (whole.state !== 'read') {
        // Nothing was written: the plan may be committed again.
        this.plans.release(plan)
        await settle({ refused: 'risk_not_checked' })
        throw notChecked(whole.reason)
      }
      const now = whole.risks.get(p.risk_id)
      if (!now) return await stale(['gone'], "the risk is no longer in this model's register; nothing was changed")
      const bound = boundOf(now)
      const evidence = evidenceOf(now, p.write)
      if (fingerprintOf(dir, modelId, now.risk_id, bound, evidence, p.write, linesOf(modelId, now, p.write)) !== plan.fingerprint) {
        const changed: string[] = BOUND_KEYS.filter((k) => bound[k] !== p.bound[k])
        if (!sameEvidence(evidence, p.evidence)) changed.push('evidence')
        return await stale(changed.length ? changed : ['lines'], `the risk changed since prepare (${changed.join(', ') || 'what the lines show'}); nothing was changed: prepare again, and show the person the risk as it is now`)
      }

      let ok: boolean
      try {
        ok = p.write.kind === 'status'
          ? await register.setStatus(p.risk_id, p.write.status, p.bound.rev)
          : await register.update(p.risk_id, p.bound.rev, p.write.changes)
      } catch (err) {
        const code = err instanceof RiskRegisterRequestError ? err.code : 'UNEXPECTED'
        // A refusal that wrote nothing leaves the plan to commit again; any other failure may have reached the platform.
        if (NOTHING_WRITTEN.has(code)) this.plans.release(plan)
        else this.plans.consume(plan, 'failed')
        const warnings = await settle({ write_error: code })
        const words = (err instanceof RiskRegisterRequestError && WRITE_FAILURES[err.code]) || (code === 'UNEXPECTED' ? UNSURE : `the platform refused the change (${code}); nothing was changed`)
        throw new Refusal('write_failed', words, { error_code: code, ...warned(warnings) })
      }
      if (!ok) {
        // The revision guard said no: read once more to say what won, and never retry with the new revision.
        const again = await readWholeRegister(register.read, modelId)
        const after = again.state === 'read' ? again.risks.get(p.risk_id) : undefined
        // A read that can't say what won can't say nothing changed either.
        if (again.state !== 'read' || (after && asWritten(after, p.bound.rev, p.write))) {
          // Any answer but true reads as no, so this may well be the change itself: say so, never "nothing changed".
          this.plans.consume(plan, 'failed')
          const warnings = await settle({ write_error: 'UNCONFIRMED' })
          throw new Refusal('write_failed', UNSURE, { error_code: 'UNCONFIRMED', ...warned(warnings) })
        }
        this.plans.consume(plan, 'changed')
        if (again.state === 'read' && !after) {
          const warnings = await settle({ risk_gone: true })
          throw new Refusal('risk_gone', "the risk is no longer in this model's register; nothing was changed", warned(warnings))
        }
        const warnings = await settle({ risk_changed: true })
        throw new Refusal('risk_changed', `the risk was changed elsewhere (rev ${after!.rev} now); nothing was changed: show the person the risk as it is now, and ask again`, { current: currentOf(after!), ...warned(warnings) })
      }
      this.plans.consume(plan, 'committed')
      const revAfter = p.bound.rev + 1
      const warnings = await settle({ applied: true, rev_after: revAfter })
      return { success: true, data: { plan_id: plan.id, applied: true, risk_id: p.risk_id, ref_id: p.ref_id, op: p.op, rev_before: p.bound.rev, rev_after: revAfter, ...warned(warnings) } }
    })
  }
}

const warned = (warnings: string[]) => (warnings.length ? { warnings } : {})

export const manageRisksTool = new ManageRisksTool()
