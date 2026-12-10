/**
 * `interview_plan`'s build: the key parts' class checks as at most four messages, and the count of risks left
 * unchecked. It is built inside the call, at Part 5's opening and again at the final read-back; nothing of it is kept
 * between calls, and nothing of it is written but the class cache.
 *
 * The knowledge graph's part (which rules read which field, the order, the count) is `plan-kg`'s. Without a client, or
 * when the graph does not answer, there are no checks: no messages, the count `null`, the key parts' class fields not
 * assessed.
 */
import type { ApolloClient } from '@apollo/client'
import { flattenStructure } from '@dethernety/dt-core'
import { attributeEntry, crownJewelIds, keyParts, loadGateInput, readClassTemplates, type GateInput } from '../../utils/gates.js'
import { withoutSecurityImpact } from '../../utils/guide-redaction.js'
import { elementKeys } from '../../utils/interview-counts.js'
import { validatePathConfinement } from '../../utils/path-confinement.js'
import { stubTemplates as realStubTemplates } from '../../tools/generate-attribute-stubs.tool.js'
import { MAX_MESSAGES, orderLines, type PartFlags, type PlanLine as KgLine } from '../plan-kg/order.js'
import { uncheckedRisks } from '../plan-kg/count.js'
import { readKgRules, type KgClient, type KgRules } from '../plan-kg/rules.js'
import { readRecordFile } from '../record/transaction.js'
import type { InterviewRecord } from '../record/schema.js'
import { isObj, shownName } from '../util.js'
import { optionWords, qid, questionBank, type ClassQuestions, type KgMode } from './questions.js'

/** The plan's deadline: the one every synchronous interview path shares. */
export const PLAN_DEADLINE_MS = 45_000
/** Kept back from the deadline for the build after the fetches. */
const BUILD_RESERVE_MS = 3_000

/** One question across the same-class key parts it is asked for. */
export interface PlanLine extends KgLine {
  text: string
  elementIds: string[]
  /** The value a shared fact already wrote, by element: shown, for the person to correct in place */
  prefill?: Record<string, string>
  /** An enum line's options: the value an `enum:<value>` answer names, exactly as the schema spells it, and its words */
  options?: Array<{ value: string; label: string }>
}

export interface PlanMessage {
  lines: PlanLine[]
  /** The message's last sentence, as it is said: how to reply on the first message, "Answer as before." after it */
  ending: string
}

/** Every message after the first ends so. */
export const LATER_ENDING = 'Answer as before.'

/**
 * The first message's ending: a reply in the form the message takes, from its own lines (yes/no, or an option's words;
 * a second line answered "don't know"), with a part of the first line that differs when it names more than one.
 */
export function firstEnding(lines: readonly PlanLine[], names: Readonly<Record<string, string>>): string {
  const first = lines[0]
  const answer = (pick: 0 | 1) => (first?.options?.length ? first.options[Math.min(pick, first.options.length - 1)]!.label : pick === 0 ? 'yes' : 'no')
  const reply = [`1 ${answer(0)}`, ...(lines.length > 1 ? ["2 don't know"] : [])].join(', ')
  const other = first && first.elementIds.length > 1 ? names[first.elementIds[first.elementIds.length - 1]!] : undefined
  const differs = other ? ` — ${other}: 1 ${answer(1)}` : ''
  return `Reply like '${reply}${differs}'. Any of them can be 'don't know', 'let me check' or 'hand it to <role>'.`
}

export interface PlanInput {
  directory_path: string
  /** The final read-back: the count only */
  final?: boolean
}

export interface PlanData {
  kg: KgMode
  messages: PlanMessage[]
  /**
   * The name of every part the messages name, by the id they name it with (the files' ids, which after a save are the
   * platform's): a flow as "Source → Target: name". The parts are named to the person by these, never looked up.
   */
  parts: Record<string, string>
  /** How many questions the messages hold, to announce up front; null when there are none */
  announce: { questions: number } | null
  unchecked_risks: number | null
  /** The lines the messages hold, and every line that could be asked before the four messages' limit */
  checks_asked: number
  checks_total: number
  /**
   * Key parts whose class fields are not assessed: its class is outside the general module, could not be had, or gave
   * no question it could ask
   */
  not_assessed: number
}

export type PlanResult = { ok: true; data: PlanData } | { ok: false; code: 'outside_project' | 'record_unavailable' | 'model_unreadable' }

export interface PlanEnv {
  client: ApolloClient | null
  now?: () => number
  stubTemplates?: typeof realStubTemplates
}

/** The words a fact's value is shown in on its line. */
const shown = (v: unknown): string | null => (v === true ? 'YES' : v === false ? 'NO' : typeof v === 'string' ? v : null)

/**
 * The names of the parts the messages name, from the model files' names as the counts give them (without the kind in
 * front), control characters out.
 */
function partNames(gate: GateInput, messages: ReadonlyArray<readonly PlanLine[]>): Record<string, string> {
  const { keyOf } = elementKeys(gate)
  const names: Record<string, string> = {}
  for (const m of messages) {
    for (const line of m) {
      for (const id of [...line.elementIds, ...Object.keys(line.prefill ?? {})]) {
        const key = keyOf.get(id)
        if (key !== undefined && !Object.hasOwn(names, id)) names[id] = shownName(key.slice(key.indexOf(':') + 1))
      }
    }
  }
  return names
}

/** A part drawn as planned: its description starts with "planned", as the interview writes it. */
const PLANNED = /^\s*planned\b/i

/**
 * What the order reads of each part: a crown jewel (flagged on the component, or named by the scope's crown-jewel map),
 * and a part or flow that is only planned.
 */
function partFlags(gate: GateInput): Map<string, PartFlags> {
  const mapped = crownJewelIds(gate.scope.scope)
  const flags = new Map<string, PartFlags>()
  const put = (id: unknown, crownJewel: boolean, description: unknown) => {
    if (typeof id !== 'string') return
    const planned = typeof description === 'string' && PLANNED.test(description)
    if (crownJewel || planned) flags.set(id, { ...(crownJewel ? { crownJewel } : {}), ...(planned ? { planned } : {}) })
  }
  for (const c of flattenStructure(gate.structure).components) put(c?.id, c?.crownJewel === true || mapped.has(c?.id), c?.description)
  for (const f of gate.dataFlows) put(f?.id, false, f?.description)
  return flags
}

/** Build the plan. Never throws for a refusal. */
export async function runPlan(input: PlanInput, env: PlanEnv): Promise<PlanResult> {
  const now = env.now ?? Date.now
  const deadline = now() + PLAN_DEADLINE_MS
  let dir: string
  try {
    dir = await validatePathConfinement(input.directory_path)
  } catch {
    return { ok: false, code: 'outside_project' }
  }
  let record: InterviewRecord | null
  try {
    record = await readRecordFile(dir)
  } catch {
    // A refused record is never read as an empty one: what it holds would be asked again.
    return { ok: false, code: 'record_unavailable' }
  }
  let gate: GateInput
  try {
    gate = await loadGateInput(dir)
  } catch {
    return { ok: false, code: 'model_unreadable' }
  }
  const parts = keyParts(gate)
  let notAssessed = 0
  const noChecks = (): PlanResult => ({
    ok: true,
    data: { kg: 'none', messages: [], parts: {}, announce: null, unchecked_risks: null, checks_asked: 0, checks_total: 0, not_assessed: notAssessed },
  })
  if (!env.client) return noChecks()

  // The key parts' classes, live (the cache when the platform does not answer in time).
  const types = new Map<string, string>()
  // The class types as the platform's class lookup names them.
  for (const p of parts) if (p.classId && !types.has(p.classId)) types.set(p.classId, p.kind === 'flow' ? 'dataflow' : 'component')
  const fetched = await (env.stubTemplates ?? realStubTemplates)(env.client, dir, [...types].map(([classId, classType]) => ({ classId, classType })), { deadline: deadline - BUILD_RESERVE_MS })
  const modules = (await readClassTemplates(dir)).modules ?? new Map()
  const banks = new Map<string, ClassQuestions>()
  for (const p of parts) {
    const cls = p.classId ? fetched.templates.get(p.classId) : undefined
    if (!p.classId || !cls) {
      notAssessed++
      continue
    }
    const bank = banks.get(p.classId) ?? questionBank({ classId: p.classId, module: cls.module?.name ?? modules.get(p.classId)?.name, template: cls.template, guide: withoutSecurityImpact(cls.guide) })
    if (!bank) {
      notAssessed++
      continue
    }
    if (!bank.questions.length) notAssessed++
    banks.set(p.classId, bank)
  }
  const rules: KgRules = await readKgRules(env.client as unknown as KgClient, [...banks.keys()], { deadline: deadline - BUILD_RESERVE_MS, now })
  if (rules.mode !== 'kg') return noChecks()

  // Every key part is counted, a class outside the plan's module too: its rules were not read, so the count is null.
  const counted = parts.map((p) => {
    const a = attributeEntry(gate.attributes, p.kind === 'flow' ? 'dataFlows' : 'components', p.id)?.attributes
    return { id: p.id, kind: p.kind, classId: p.classId ?? null, attributes: isObj(a) ? a : {} }
  })
  const unchecked = uncheckedRisks(rules, counted)

  // One line per question, across its class's key parts; a field answered or edited in the editor is not asked again.
  // At the final read-back a line is counted as the opening counted it: every part it was asked of (an answer record of
  // any verdict, a line handed out included) or could still be asked of, and it was asked when any part has a record.
  const keyOf = (elementId: string, classId: string, field: string) => `${elementId.toLowerCase()}\u0000${classId}\u0000${field}`
  const answered = new Set((record?.answers ?? []).filter((a) => a.verdict !== 'open').map((a) => keyOf(a.elementId, a.classId, a.field)))
  const recorded = new Set((record?.answers ?? []).map((a) => keyOf(a.elementId, a.classId, a.field)))
  let askedBefore = 0
  // The record's values keyed as the code elsewhere reads them: element ids case-folded.
  const valuesOf = new Map(Object.entries(record?.values ?? {}).map(([el, fields]) => [el.toLowerCase(), fields]))
  const lines: PlanLine[] = []
  for (const bank of banks.values()) {
    const members = counted.filter((p) => p.classId === bank.classId)
    for (const q of bank.questions) {
      const elementIds: string[] = []
      const prefill: Record<string, string> = {}
      let wasAsked = false
      for (const p of members) {
        const k = keyOf(p.id, bank.classId, q.field)
        if (input.final && recorded.has(k)) {
          elementIds.push(p.id)
          wasAsked = true
          continue
        }
        if (answered.has(k)) continue
        const v = valuesOf.get(p.id.toLowerCase())?.[q.field]
        // Edited in the editor: the person's statement stands. Quarantined: unvouched, never written over.
        if (v?.edited || v?.quarantined) continue
        elementIds.push(p.id)
        const words = v?.basis === 'fact' && !v.quarantined ? shown(v.value) : null
        if (words !== null) prefill[p.id] = words
      }
      if (!elementIds.length) continue
      if (wasAsked) askedBefore++
      const options = q.options ? { options: q.options.map((value) => ({ value, label: optionWords(value) })) } : {}
      lines.push({ qid: qid(bank, q.field), classId: bank.classId, field: q.field, text: q.text, elementIds, ...(Object.keys(prefill).length ? { prefill } : {}), ...options })
    }
  }
  // The final read-back: the counts only, every line asked and every line askable, answered or not.
  if (input.final) {
    return { ok: true, data: { kg: 'kg', messages: [], parts: {}, announce: null, unchecked_risks: unchecked, checks_asked: askedBefore, checks_total: lines.length, not_assessed: notAssessed } }
  }
  // A plan made again offers only what is left of the messages announced, and a first ending only before any was asked.
  const sent = record?.check_messages ?? 0
  const ordered = orderLines(rules, lines, new Set(parts.map((p) => p.id)), partFlags(gate)).messages.slice(0, Math.max(0, MAX_MESSAGES - sent))
  const names = partNames(gate, ordered)
  const messages: PlanMessage[] = ordered.map((m, i) => ({ lines: m, ending: i === 0 && !sent ? firstEnding(m, names) : LATER_ENDING }))
  const asked = messages.reduce((n, m) => n + m.lines.length, 0)
  return { ok: true, data: { kg: 'kg', messages, parts: names, announce: asked ? { questions: asked } : null, unchecked_risks: unchecked, checks_asked: asked, checks_total: lines.length, not_assessed: notAssessed } }
}
