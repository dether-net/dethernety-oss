/**
 * The shared facts brought up to the model as it now is, at every turn and read: the class checks answered under a
 * class an element no longer has voided, the carried re-check, each control placed again, the placements whose places
 * changed reset, the fills, then the data items' weakest copy over the places as the fills left them.
 */
import type { ClassTemplates } from '../../utils/gates.js'
import type { FieldValue, InterviewRecord, RecordValue } from '../record/schema.js'
import type { InterviewTx } from '../record/transaction.js'
import { attributeFile, clearHeld } from '../turn/clears.js'
import { bumpGen, fold } from '../util.js'
import { applyFills, computeFills, conceptRowsOf, type FillOutcome } from './fill.js'
import type { FactModel } from './model-view.js'
import { recheckCarried, refreshControls } from './ops.js'
import { computeWeakest, resetPlacements } from './weakest.js'

export interface Reconciled {
  record: InterviewRecord
  /** The re-check's lines */
  sayBack: string[]
  /** The data items whose placement no longer holds */
  reset: string[]
  fills: FillOutcome
  weakest: FillOutcome
  /** The fields a fill left alone because the person declined them or a conflict covers them */
  declined: Array<{ elementId: string; key: string }>
  /** Each confirmed data item's first place that doesn't hold a field: where its weakest copy is */
  weakestAt: Map<string, string>
  /** The elements whose class-check answers were voided by a class change, with the values cleared */
  voided: Array<{ elementId: string; kind: 'component' | 'flow'; fields: string[] }>
}

/** The verdicts that leave a field not assessed: the person didn't know, hedged, handed it on, or said it doesn't apply. */
export const isNullVerdict = (verdict: string): boolean =>
  verdict === 'dont_know' || verdict === 'hedged' || verdict.startsWith('handed:') || verdict.startsWith('does_not_apply:')

/**
 * The fields a class-check answer keeps the fill off: where the person didn't know, hedged or handed it on, a fact's
 * `true` is not written (and the one written is cleared); a fact's `false` still stands.
 */
function answerBlocks(record: InterviewRecord): (elementId: string, key: string, value: FieldValue) => boolean {
  const open = new Set((record.answers ?? []).filter((a) => isNullVerdict(a.verdict)).map((a) => `${fold(a.elementId)}\u0000${a.field}`))
  return (elementId, key, value) => value !== false && open.has(`${fold(elementId)}\u0000${key}`)
}

/** Whether a value is a class-check answer's own. */
export const isAnswerValue = (v: RecordValue | undefined): boolean => v?.basis === 'person' && v.source.startsWith('answer:')

/**
 * Void the class-check answers given under a class the element no longer has: a same-named field of the new class is
 * another question. The values those answers wrote are cleared, so the push sends nulls; a value edited in the editor
 * since stays, with its mark, so it is never asked again or written over. An element gone keeps its answers until the
 * person settles it, as its values are kept.
 */
async function voidAnswers(tx: InterviewTx, record: InterviewRecord, model: FactModel): Promise<{ record: InterviewRecord; voided: Reconciled['voided'] }> {
  if (!record.answers?.length) return { record, voided: [] }
  const classOf = new Map<string, { id: string; kind: 'component' | 'flow'; classId: string | null }>()
  for (const c of model.components.values()) classOf.set(fold(c.id), { id: c.id, kind: 'component', classId: c.classId })
  for (const f of model.flows.values()) classOf.set(fold(f.id), { id: f.id, kind: 'flow', classId: f.classId ?? null })
  const keep = record.answers.filter((a) => {
    const el = classOf.get(fold(a.elementId))
    return !el || el.classId === a.classId
  })
  if (keep.length === record.answers.length) return { record, voided: [] }
  const values = { ...record.values }
  const voided = new Map<string, Reconciled['voided'][number]>()
  for (const a of record.answers) {
    if (keep.includes(a)) continue
    const el = classOf.get(fold(a.elementId))!
    const entry = voided.get(fold(el.id)) ?? { elementId: el.id, kind: el.kind, fields: [] }
    voided.set(fold(el.id), entry)
    const rk = Object.keys(values).find((k) => fold(k) === fold(a.elementId))
    const v = rk ? values[rk]![a.field] : undefined
    if (!rk || !isAnswerValue(v) || v!.edited) continue
    const c = clearHeld(tx, await attributeFile(tx, el.kind, el.id), a.field, v!)
    if (!c) continue
    values[rk] = { ...values[rk], [a.field]: c }
    entry.fields.push(a.field)
  }
  const next: InterviewRecord = { ...record, values }
  if (keep.length) next.answers = keep
  else delete next.answers
  return { record: voided.size ? bumpGen(next) : next, voided: [...voided.values()].filter((v) => v.fields.length) }
}

export async function reconcileFacts(
  tx: InterviewTx, record: InterviewRecord, model: FactModel, blocked: (elementId: string, key: string) => boolean,
  cache?: Pick<ClassTemplates, 'templates' | 'modules'>,
): Promise<Reconciled> {
  const vo = await voidAnswers(tx, record, model)
  const re = recheckCarried(vo.record, model)
  const resets = resetPlacements(refreshControls(re.record, model), model)
  const declined: Reconciled['declined'] = []
  const rowsOf = conceptRowsOf(model, cache)
  const answered = answerBlocks(resets.record)
  const fills = computeFills(resets.record, model, (el, key, value) => blocked(el, key) || answered(el, key, value), declined, rowsOf)
  const fo = await applyFills(tx, resets.record, model, fills)
  const weakestAt = new Map<string, string>()
  const fieldsOf = (classId: string) => cache?.templates.get(classId)?.fields
  const wo = await applyFills(tx, fo.record, model, computeWeakest(fo.record, model, fills, weakestAt, rowsOf, fieldsOf), 'weakest')
  return { record: wo.record, sayBack: re.sayBack, reset: resets.reset, fills: fo, weakest: wo, declined, weakestAt, voided: vo.voided }
}
