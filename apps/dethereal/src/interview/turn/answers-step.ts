/**
 * A turn's class-check answers: each line's question, by its id, said back with the value written. The server derives
 * every value from the question and the person's verdict; the agent never writes a class field.
 *
 * - "Yes" writes the value the question's title states (`true`), "no" its negation, an enum the option picked; "don't
 *   know", a hedge, a hand-off and "doesn't apply" write nothing and leave the field not assessed, clearing a value the
 *   server wrote there, a stated `false` aside. Each closes the line: it is answered. A hand-off is said back as handed
 *   to the role named and not asked, never as declined.
 * - An edited or unvouched value is never written over. A line naming several elements never writes over, or clears,
 *   one element's own value (a fact's, the person's, its own earlier answer): that element is answered by name.
 * - A provider default is written as one, below a fact and the person's word.
 * - A line handed to the person (`open`) is recorded until it is answered, and a turn handing out any line counts one
 *   check message put to the person (`check_messages`). A line whose question is not the plan's now,
 *   or names an element not of its class, is refused on its own; the other lines apply. So is a line with a value for
 *   an element whose attribute file can't be read or begun (`class_pending`): an answer is never dropped.
 */
import type { ClassTemplates } from '../../utils/gates.js'
import { isAnswerValue } from '../facts/reconcile.js'
import type { FactModel } from '../facts/model-view.js'
import { classSourceOf, optionWords, qid, questionBank, type Question } from '../plan/questions.js'
import { ANSWERS_MAX, type Answer, type FieldValue, type InterviewRecord, type RecordValue } from '../record/schema.js'
import type { InterviewTx } from '../record/transaction.js'
import { bumpGen, fold, holds, type Obj } from '../util.js'
import { attributeFile, CLEARED_BASIS, clearHeld, stageField } from './clears.js'

/** A line as the agent sends it. */
export interface AnswerInput {
  qid: string
  elementIds: string[]
  verdict: string
  /** The provider whose default the person accepted: the value is written as that default, not checked */
  provider?: string
}

/** What a verdict writes: a value, nothing (with why), or a refusal. */
export type Derived =
  | { value: FieldValue }
  | { value: null; reason: 'declined' | 'hedged' | 'does_not_apply' }
  /** Handed to someone the person named, and not asked: not the person's "don't know" */
  | { value: null; reason: 'handed'; role: string }
  | { refused: 'verdict_invalid' }

/** The value a verdict on a question writes, per the derivation table: never a schema default, never a guess. */
/** The verdicts that give a question a value: an enum's options, as `enum:<value>` with the value as the schema spells it. */
export const allowed = (q: Pick<Question, 'kind' | 'options'>): string[] =>
  q.kind === 'boolean' ? ['holds', 'doesnt'] : (q.options ?? []).map((o) => `enum:${o}`)

export function derive(q: Pick<Question, 'kind' | 'options'>, verdict: string): Derived {
  if (verdict.startsWith('handed:')) return { value: null, reason: 'handed', role: verdict.slice('handed:'.length).replace(/\s+/g, ' ').trim() }
  if (verdict === 'dont_know') return { value: null, reason: 'declined' }
  if (verdict === 'hedged') return { value: null, reason: 'hedged' }
  if (verdict.startsWith('does_not_apply:')) return { value: null, reason: 'does_not_apply' }
  if (q.kind === 'boolean') return verdict === 'holds' ? { value: true } : verdict === 'doesnt' ? { value: false } : { refused: 'verdict_invalid' }
  // An enum takes only an option it showed: "yes" or "no" alone names none.
  const option = verdict.startsWith('enum:') ? verdict.slice('enum:'.length) : undefined
  return option !== undefined && (q.options ?? []).includes(option) ? { value: option } : { refused: 'verdict_invalid' }
}

export interface AnswersOutcome {
  record: InterviewRecord
  sayBack: string[]
  /** The lines refused, by their index: the others applied. A verdict the question can't take names the ones it can. */
  refused: Array<{ index: number; code: string; detail?: string }>
  unpushed: Array<{ element: string; class: 'attributes' }>
}

/** A value's words in the say-back. */
const said = (v: FieldValue) => (v === true ? 'YES' : v === false ? 'NO' : typeof v === 'string' ? optionWords(v) : String(v))
const listed = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', '))

/**
 * Apply the turn's answers to the record and the attribute files, staged in `tx`. `translate` gives the model's id
 * for an id the agent sent (a pre-push id after a remap); `nameOf` an element's name for the say-back.
 */
export async function answersStep(
  tx: InterviewTx, record: InterviewRecord, model: FactModel, lines: readonly AnswerInput[], turnId: string,
  cache: Pick<ClassTemplates, 'templates' | 'modules'> | undefined, translate: (id: string) => string, nameOf: (id: string) => string,
  /** The elements this turn's own fact ops name (an exception, a confirmation): stated now, as a value would be */
  statedNow: ReadonlySet<string> = new Set(),
  /** The attribute file an element begins with when it has none (a pull leaves none for an element with no value) */
  seedOf: (id: string) => Obj | undefined = () => undefined,
): Promise<AnswersOutcome> {
  // The plan's questions now, by id: the same class cache the plan was built from.
  const questions = new Map<string, { classId: string; q: Question }>()
  const classIds = new Set([...model.components.values()].map((c) => c.classId).concat([...model.flows.values()].map((f) => f.classId ?? null)).filter((c): c is string => !!c))
  for (const classId of classIds) {
    const bank = cache ? questionBank(classSourceOf(cache, classId) ?? { classId, template: null, guide: null }) : null
    for (const q of bank?.questions ?? []) questions.set(qid(bank!, q.field), { classId, q })
  }
  const elementOf = (id: string) => {
    const c = model.components.get(id)
    if (c) return { id, kind: 'component' as const, classId: c.classId }
    const f = model.flows.get(id)
    return f ? { id, kind: 'flow' as const, classId: f.classId ?? null } : undefined
  }

  const values: InterviewRecord['values'] = { ...record.values }
  const answers = new Map((record.answers ?? []).map((a) => [`${fold(a.elementId)}\u0000${a.field}`, a]))
  const recordKey = (id: string) => Object.keys(values).find((k) => fold(k) === fold(id)) ?? id
  const refused: AnswersOutcome['refused'] = []
  const changed = new Set<string>()
  const written: string[] = []
  const kept: string[] = []
  const notAssessed = new Map<string, number>()
  /** The lines handed to someone else, by the role named: said back as such, never as declined */
  const handed = new Map<string, number>()
  let handedOut = 0
  /** A line handed out, new or again: the turn puts a check message to the person */
  let checkMessage = false
  const source = `answer:${turnId}`

  for (const [index, line] of lines.entries()) {
    const found = questions.get(line.qid)
    if (!found) {
      refused.push({ index, code: 'stale_question' })
      continue
    }
    const { classId, q } = found
    const elements = line.elementIds.map((id) => elementOf(translate(id)))
    if (elements.some((e) => !e || e.classId !== classId)) {
      refused.push({ index, code: 'answer_not_in_plan' })
      continue
    }
    if (line.verdict === 'open') {
      checkMessage = true
      for (const e of elements) {
        const k = `${fold(e!.id)}\u0000${q.field}`
        if (answers.has(k)) continue
        answers.set(k, { classId, field: q.field, elementId: e!.id, verdict: 'open' })
        handedOut++
      }
      continue
    }
    const d = derive(q, line.verdict)
    if ('refused' in d || (line.provider !== undefined && d.value === null)) {
      refused.push({ index, code: 'verdict_invalid', detail: `allowed: ${allowed(q).join(' | ')}` })
      continue
    }
    // A value needs each element's attribute file: a class's stubs make it, this turn's own too, and one a pull left
    // out is begun from the model. A line naming one that can't be had (unreadable, or no class) is refused whole,
    // never applied in part or dropped.
    if (d.value !== null) {
      const missing: string[] = []
      for (const e of elements) if (!(await attributeFile(tx, e!.kind, e!.id, seedOf(e!.id)))) missing.push(nameOf(e!.id))
      if (missing.length) {
        refused.push({ index, code: 'class_pending', detail: `no readable attribute file: ${listed(missing)}` })
        continue
      }
    }
    const names: string[] = []
    const keptNames: string[] = []
    for (const e of elements as Array<NonNullable<ReturnType<typeof elementOf>>>) {
      const rk = recordKey(e.id)
      const v: RecordValue | undefined = values[rk]?.[q.field]
      // The editor's statement, or a value this machine could not vouch for: never written over.
      if (v?.edited || v?.quarantined) {
        keptNames.push(`${nameOf(e.id)} (edited in the editor)`)
        continue
      }
      // A line for several elements never overturns, nor clears, one element's own value: a fact's, the person's, its
      // own earlier answer. A group "don't know" included: that one is answered by name.
      const stated = (v && (v.basis === 'fact' || v.basis === 'person') && v.value !== null && v.value !== d.value) || statedNow.has(fold(e.id))
      if (elements.length > 1 && stated) {
        keptNames.push(`${nameOf(e.id)} (stated earlier)`)
        continue
      }
      if (d.value === null) {
        // Nothing is written; a value the server wrote there goes, a stated "no" aside.
        if (v && v.value !== false && v.value !== null && v.basis !== CLEARED_BASIS && (v.basis !== 'person' || isAnswerValue(v))) await clear(e, rk, q.field, v)
      } else if (line.provider !== undefined) {
        // A provider default ranks below a fact and the person's word.
        if (v && !['cleared', 'provider_default', 'library'].includes(v.basis)) {
          keptNames.push(`${nameOf(e.id)} (stated earlier)`)
          continue
        }
        const w = await write(e, rk, q.field, v, d.value, { basis: 'provider_default', source: `provider:${line.provider}` })
        if (w === 'kept') keptNames.push(`${nameOf(e.id)} (edited in the editor)`)
        if (w === 'missing') missingNow(index)
        if (w !== 'written') continue
      } else if (!(v && isAnswerValue(v) && v.value === d.value)) {
        // The same answer again writes nothing. A "yes" that confirms a fact's value becomes the person's own: it stays
        // when the fact goes.
        const w = await write(e, rk, q.field, v, d.value, { basis: 'person', source })
        if (w === 'kept') keptNames.push(`${nameOf(e.id)} (edited in the editor)`)
        if (w === 'missing') missingNow(index)
        if (w !== 'written') continue
      }
      const ak = `${fold(e.id)}\u0000${q.field}`
      if (!answers.has(ak) && answers.size >= ANSWERS_MAX) {
        refused.push({ index, code: 'answers_full' })
        break
      }
      answers.set(ak, { classId, field: q.field, elementId: e.id, verdict: line.verdict })
      names.push(nameOf(e.id))
    }
    if (names.length) {
      if ('reason' in d && d.reason === 'handed') handed.set(d.role, (handed.get(d.role) ?? 0) + names.length)
      else if ('reason' in d) notAssessed.set(d.reason, (notAssessed.get(d.reason) ?? 0) + names.length)
      else written.push(`${q.title} × ${listed(names)} → ${said(d.value)}${line.provider !== undefined ? ' (provider default, not checked)' : ''}`)
    }
    if (keptNames.length) kept.push(`kept: ${q.title} × ${listed(keptNames)}`)
  }

  /** A file gone after the line's check: the line is still refused, never dropped. */
  function missingNow(index: number): void {
    if (!refused.some((r) => r.index === index)) refused.push({ index, code: 'class_pending' })
  }

  /**
   * Write a value to an element's file and the record. Kept when the file holds a value the record doesn't name, or no
   * longer holds the record's: the editor's or a hand's, never written over. Missing when the element has no file.
   */
  async function write(e: { id: string; kind: 'component' | 'flow' }, rk: string, field: string, v: RecordValue | undefined, value: FieldValue, how: Pick<RecordValue, 'basis' | 'source'>): Promise<'written' | 'kept' | 'missing'> {
    const file = await attributeFile(tx, e.kind, e.id, seedOf(e.id))
    if (!file) return 'missing'
    const current = Object.hasOwn(file.attributes, field) ? file.attributes[field] : undefined
    if (current !== undefined && current !== null && (!v || v.basis === CLEARED_BASIS ? true : !holds(current, v))) return 'kept'
    stageField(tx, file, field, value)
    values[rk] = { ...values[rk], [field]: { basis: how.basis, value, source: how.source, written_by_server: true } }
    changed.add(`${e.kind}:${e.id}`)
    return 'written'
  }
  /** Clear a value the server wrote: a null staged while the file still holds it, so the push sends one. */
  async function clear(e: { id: string; kind: 'component' | 'flow' }, rk: string, field: string, v: RecordValue): Promise<void> {
    // The server's own null, even when the file already holds one (a retry after a partial commit): the save sends it.
    const cleared = clearHeld(tx, await attributeFile(tx, e.kind, e.id), field, v)
    if (!cleared) return
    values[rk] = { ...values[rk], [field]: cleared }
    changed.add(`${e.kind}:${e.id}`)
  }

  const nextAnswers = [...answers.values()]
  const answersChanged = JSON.stringify(nextAnswers) !== JSON.stringify(record.answers ?? [])
  let next: InterviewRecord = record
  if (changed.size || answersChanged) {
    next = { ...record, values, ...(nextAnswers.length ? { answers: nextAnswers as Answer[] } : {}) }
    if (changed.size) next = bumpGen(next)
  }
  // Counted for the plan: a plan made again (after a compaction) offers only what is left of the messages announced.
  if (checkMessage) next = { ...next, check_messages: (record.check_messages ?? 0) + 1 }
  const notAssessedLine = notAssessed.size ? [`not assessed: ${[...notAssessed].map(([why, n]) => `${n} (${why})`).join(', ')}`] : []
  const handedLines = [...handed].map(([role, n]) => `handed to ${role}, not asked: ${n}`)
  return {
    record: next,
    sayBack: [...notAssessedLine, ...handedLines, ...written, ...kept, ...(handedOut ? [`handed out: ${handedOut} line${handedOut === 1 ? '' : 's'}`] : []), ...(refused.length ? [`answers refused: ${refused.length}`] : [])],
    refused,
    unpushed: [...changed].map((element) => ({ element, class: 'attributes' as const })),
  }
}
