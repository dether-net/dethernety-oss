/**
 * The order of the class checks, from the knowledge graph's rules: which questions come first and which go together.
 * Only the order leaves this function; no rule, trigger or grouping is returned or written.
 *
 * - Each question (a class's field) is ranked on its own, by the best kind of rule that reads it: a risk rule that
 *   fires only on a stated value first (an unstated field leaves it unchecked; one that fires on an unstated field is
 *   already found), then any risk rule; then by the key parts the question covers, a planned part counting only after
 *   the built ones; then by how many risk rules read it, the question's id last.
 * - Questions only a countermeasure rule reads go in one control message, by the key parts they cover.
 * - Questions no rule reads come last.
 * - Within each of those, the classes take turns, one question each: the classes holding a crown jewel first, then the
 *   others by their best question. So one class with many parts never takes every place, and a crown jewel alone in
 *   its class is asked about.
 * - At most 4 messages of at most 5 lines; what does not fit is left out, not assessed. Without the graph, nothing
 *   is asked.
 */
import { evaluatePredicate } from '@dethernety/dt-module/condition-groups'
import type { KgRule, KgRules } from './rules.js'

/** A class check as the plan builds it: one field of one class, asked across that class's elements. */
export interface PlanLine {
  qid: string
  classId: string
  field: string
  elementIds: readonly string[]
}

export const MAX_MESSAGES = 4
export const MAX_LINES = 5

/** Whether every trigger group needs a stated field: the rule cannot fire on what the model leaves unsaid. */
const firesOnlyOnStated = (rule: KgRule) =>
  rule.groups.length > 0 && rule.groups.every((g) => g.some((p) => evaluatePredicate(p, {}) !== 'satisfied'))

const readsOf = new WeakMap<KgRule, ReadonlySet<string>>()
/** The fields a rule's trigger reads, worked out once per rule. */
const reads = (rule: KgRule): ReadonlySet<string> => {
  let r = readsOf.get(rule)
  if (!r) readsOf.set(rule, (r = new Set(rule.groups.flat().map((p) => p.attribute))))
  return r
}

/** What the order reads of a key part: whether it is a crown jewel, and whether it is only planned. */
export interface PartFlags {
  crownJewel?: boolean
  planned?: boolean
}

export function orderLines<L extends PlanLine>(
  rules: KgRules,
  lines: readonly L[],
  keyParts: ReadonlySet<string>,
  flags: ReadonlyMap<string, PartFlags> = new Map(),
): { messages: L[][] } {
  // Without the graph no class check is asked: every question stays not assessed.
  if (rules.mode !== 'kg') return { messages: [] }
  const keyIds = (l: L) => l.elementIds.filter((id) => keyParts.has(id))
  const planned = (l: L) => keyIds(l).filter((id) => flags.get(id)?.planned).length
  const jewelClasses = new Set(lines.filter((l) => keyIds(l).some((id) => flags.get(id)?.crownJewel)).map((l) => l.classId))
  // The tier: 0, a risk that fires only on a stated value; 1, any other risk; 2, a countermeasure only; 3, no rule.
  // And how many risk rules read the question.
  const rulesReading = (l: L): { tier: number; risks: number } => {
    let tier = 3
    let risks = 0
    for (const rule of rules.byClass.get(l.classId) ?? []) {
      if (!reads(rule).has(l.field)) continue
      tier = Math.min(tier, rule.kind === 'countermeasure' ? 2 : firesOnlyOnStated(rule) ? 0 : 1)
      if (rule.kind !== 'countermeasure') risks++
    }
    return { tier, risks }
  }
  type Ranked = { l: L; tier: number; built: number; planned: number; risks: number }
  const byLine = (a: Ranked, b: Ranked) =>
    b.built - a.built || b.planned - a.planned || b.risks - a.risks || (a.l.qid < b.l.qid ? -1 : a.l.qid > b.l.qid ? 1 : 0)
  const ranked = lines.map((l): Ranked => {
    const p = planned(l)
    return { l, ...rulesReading(l), built: keyIds(l).length - p, planned: p }
  }).sort((a, b) => a.tier - b.tier || byLine(a, b))
  // One tier's questions, the classes taking turns: those holding a crown jewel first, then by their best question.
  const turns = (t: number): L[] => {
    const byClass = new Map<string, Ranked[]>()
    for (const x of ranked) {
      if (x.tier !== t) continue
      const own = byClass.get(x.l.classId)
      if (own) own.push(x)
      else byClass.set(x.l.classId, [x])
    }
    const classes = [...byClass.values()].sort((a, b) =>
      Number(jewelClasses.has(b[0]!.l.classId)) - Number(jewelClasses.has(a[0]!.l.classId)) || byLine(a[0]!, b[0]!))
    const out: L[] = []
    for (let i = 0; classes.some((c) => i < c.length); i++) for (const c of classes) if (i < c.length) out.push(c[i]!.l)
    return out
  }
  const risk = [...turns(0), ...turns(1)]
  const control = turns(2)
  const rest = turns(3)

  // The control message keeps its place among the four, after the risks.
  const riskSlots = control.length ? MAX_MESSAGES - 1 : MAX_MESSAGES
  const messages: L[][] = []
  const chunk = (ls: L[], slots: number) => {
    for (let i = 0; i < ls.length && messages.length < slots; i += MAX_LINES) messages.push(ls.slice(i, i + MAX_LINES))
  }
  chunk(risk, riskSlots)
  if (control.length) messages.push(control.slice(0, MAX_LINES))
  // Questions no rule reads fill what is left (any field may be asked).
  chunk(rest, MAX_MESSAGES)
  return { messages }
}
