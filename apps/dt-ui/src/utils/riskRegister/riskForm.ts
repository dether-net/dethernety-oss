/**
 * The risk dialog's form: its fields, the server's first-tier rules mirrored from the contract constants, and what a
 * save sends. Pure; the dialog renders the errors and the store sends the input.
 */
import {
  RISK_CAPS,
  RISK_CONTROL_CHARS,
  RISK_IMPACTS,
  RISK_LIKELIHOODS,
  RISK_TREATMENTS,
} from '@dethernety/dt-core/risk-register'
import type {
  RiskCreateInput,
  RiskFields,
  RiskImpact,
  RiskLikelihood,
  RiskTreatment,
  RiskUpdateChanges,
} from '@dethernety/dt-core'
import { RISK_COPY } from './riskCopy'
import { nativeElementKey, nativeExposureKey } from './riskEvidence'
import { clampToCap } from './riskStatement'

/** What a risk is raised on. A model subject from the Risks page has no model yet: the dialog asks for one. */
export type RiskSubject =
  | { kind: 'model'; modelId: string | null; modelName?: string }
  | {
      kind: 'element'
      modelId: string
      elementId: string
      elementLabel: string
      /** Where the cause starts, when the caller knows more than the element's name. */
      cause?: string
    }
  | {
      kind: 'exposure'
      modelId: string
      /** The element the exposure hangs off; the model's id for an exposure on the model. */
      elementId: string
      elementLabel: string
      exposure: {
        id: string
        name: string
        score: number | null
        dispositionKind: string | null
        dispositionedBy: string | null
        dispositionedAt: string | null
      }
    }

export interface RiskForm {
  modelId: string | null
  causeText: string
  eventText: string
  impactText: string
  assessedLikelihood: RiskLikelihood | null
  assessedImpact: RiskImpact | null
  owner: string
  reviewBy: string
  treatment: RiskTreatment
  treatmentPlan: string
  treatmentDue: string
  notes: string
  refId: string
}

export type RiskFormField = keyof RiskForm
export type RiskFormMode = 'create' | 'edit'
export type RiskFieldError = 'required' | 'tooLong' | 'control' | 'date' | 'vocabulary'

export const FIELD_LABELS: Record<RiskFormField, string> = {
  modelId: RISK_COPY.fieldModel,
  causeText: RISK_COPY.fieldCause,
  eventText: RISK_COPY.fieldEvent,
  impactText: RISK_COPY.fieldImpactText,
  assessedLikelihood: RISK_COPY.fieldLikelihood,
  assessedImpact: RISK_COPY.fieldImpact,
  owner: RISK_COPY.fieldOwner,
  reviewBy: RISK_COPY.fieldReviewBy,
  treatment: RISK_COPY.fieldTreatment,
  treatmentPlan: RISK_COPY.fieldTreatmentPlan,
  treatmentDue: RISK_COPY.fieldTreatmentDue,
  notes: RISK_COPY.fieldNotes,
  refId: RISK_COPY.fieldRefId,
}

/** C0 controls and DEL, tab, LF and CR allowed: the server's own rule. */
export const CONTROL_CHARS = RISK_CONTROL_CHARS

const TEXT_CAPS: Partial<Record<RiskFormField, number>> = {
  causeText: RISK_CAPS.causeText,
  eventText: RISK_CAPS.eventText,
  impactText: RISK_CAPS.impactText,
  owner: RISK_CAPS.owner,
  treatmentPlan: RISK_CAPS.treatmentPlan,
  notes: RISK_CAPS.notes,
  refId: RISK_CAPS.refId,
}
const STATEMENT = ['causeText', 'eventText', 'impactText'] as const
const DATES: RiskFormField[] = ['reviewBy', 'treatmentDue']
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** A `YYYY-MM-DD` that names a real calendar day. */
export function isDay(text: string): boolean {
  if (!DAY.test(text)) return false
  const [y, m, d] = text.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** A blank text as null; anything else trimmed. */
export function emptyToNull(text: string | null | undefined): string | null {
  const t = (text ?? '').trim()
  return t === '' ? null : t
}

export function emptyForm(subject: RiskSubject): RiskForm {
  let cause = ''
  if (subject.kind === 'exposure') {
    cause = `${subject.exposure.name.replaceAll('_', ' ')} on ${subject.elementLabel}`
  } else if (subject.kind === 'element') {
    cause = subject.cause ?? subject.elementLabel
  }
  return {
    modelId: subject.modelId,
    causeText: clampToCap(cause, RISK_CAPS.causeText),
    eventText: '',
    impactText: '',
    assessedLikelihood: null,
    assessedImpact: null,
    owner: '',
    reviewBy: '',
    treatment: 'undecided',
    treatmentPlan: '',
    treatmentDue: '',
    notes: '',
    refId: '',
  }
}

export function formFromRow(row: RiskFields): RiskForm {
  return {
    modelId: row.modelId,
    causeText: row.causeText,
    eventText: row.eventText,
    impactText: row.impactText,
    assessedLikelihood: row.assessedLikelihood,
    assessedImpact: row.assessedImpact,
    owner: row.owner ?? '',
    reviewBy: row.reviewBy ?? '',
    treatment: row.treatment,
    treatmentPlan: row.treatmentPlan ?? '',
    treatmentDue: row.treatmentDue ?? '',
    notes: row.notes ?? '',
    refId: row.refId ?? '',
  }
}

/**
 * Every field the server would refuse, with why. Required fields are checked on create, and refId on edit, unless the
 * risk being edited has none (`original.refId === null`): it can be saved without one being typed.
 */
export function riskFormErrors(
  form: RiskForm,
  mode: RiskFormMode,
  original?: Pick<RiskFields, 'refId'> | null,
): Partial<Record<RiskFormField, RiskFieldError>> {
  const errors: Partial<Record<RiskFormField, RiskFieldError>> = {}
  if (mode === 'create' && !form.modelId) errors.modelId = 'required'
  for (const field of Object.keys(TEXT_CAPS) as RiskFormField[]) {
    const value = String(form[field] ?? '')
    if (CONTROL_CHARS.test(value)) errors[field] = 'control'
    else if (value.trim().length > TEXT_CAPS[field]!) errors[field] = 'tooLong'
  }
  for (const field of STATEMENT) {
    if (!errors[field] && String(form[field] ?? '').trim() === '') errors[field] = 'required'
  }
  const refIdRequired = mode === 'edit' && original?.refId !== null
  if (refIdRequired && !errors.refId && form.refId.trim() === '') errors.refId = 'required'
  for (const field of DATES) {
    const value = (form[field] as string).trim()
    if (value !== '' && !isDay(value)) errors[field] = 'date'
  }
  if (form.assessedLikelihood !== null && !(RISK_LIKELIHOODS as readonly string[]).includes(form.assessedLikelihood)) {
    errors.assessedLikelihood = 'vocabulary'
  }
  if (form.assessedImpact !== null && !(RISK_IMPACTS as readonly string[]).includes(form.assessedImpact)) {
    errors.assessedImpact = 'vocabulary'
  }
  if (!(RISK_TREATMENTS as readonly string[]).includes(form.treatment)) errors.treatment = 'vocabulary'
  return errors
}

/** Why Save is disabled, or null: "Save needs: …" for missing fields, "Fix: …" for the others. */
export function saveBlockedReason(form: RiskForm, mode: RiskFormMode, original?: Pick<RiskFields, 'refId'> | null): string | null {
  const errors = riskFormErrors(form, mode, original)
  const fields = Object.keys(errors) as RiskFormField[]
  if (fields.length === 0) return null
  const invalid = fields.filter((f) => errors[f] !== 'required').map((f) => FIELD_LABELS[f])
  if (invalid.length > 0) return RISK_COPY.saveFix(invalid)
  return RISK_COPY.saveNeeds(fields.map((f) => FIELD_LABELS[f]))
}

/** The origin a risk raised on this subject is born with. */
export function originOf(subject: RiskSubject): string {
  return subject.kind === 'model' ? 'manual' : subject.kind
}

/** The evidence key a subject links, or null for a model. */
export function subjectEvidenceKey(subject: RiskSubject): string | null {
  if (subject.kind === 'element') return nativeElementKey(subject.elementId)
  if (subject.kind === 'exposure') return nativeExposureKey(subject.elementId, subject.exposure.id)
  return null
}

/** What `riskRegisterCreate` gets: the statement, the optional fields that are set, and the subject's key alone. */
export function buildCreateInput(form: RiskForm, subject: RiskSubject): RiskCreateInput {
  const input: RiskCreateInput = {
    causeText: form.causeText.trim(),
    eventText: form.eventText.trim(),
    impactText: form.impactText.trim(),
    origin: originOf(subject),
  }
  if (form.assessedLikelihood) input.assessedLikelihood = form.assessedLikelihood
  if (form.assessedImpact) input.assessedImpact = form.assessedImpact
  const owner = emptyToNull(form.owner)
  if (owner) input.owner = owner
  const reviewBy = emptyToNull(form.reviewBy)
  if (reviewBy) input.reviewBy = reviewBy
  if (form.treatment !== 'undecided') input.treatment = form.treatment
  const plan = emptyToNull(form.treatmentPlan)
  if (plan) input.treatmentPlan = plan
  const due = emptyToNull(form.treatmentDue)
  if (due) input.treatmentDue = due
  const notes = emptyToNull(form.notes)
  if (notes) input.notes = notes
  const key = subjectEvidenceKey(subject)
  if (key) input.evidence = { evidenceKey: key }
  return input
}

/** The changed keys only; null clears an optional field. `{}` means there is nothing to save. */
export function buildUpdateChanges(form: RiskForm, row: RiskFields): RiskUpdateChanges {
  const changes: RiskUpdateChanges = {}
  for (const field of ['causeText', 'eventText', 'impactText'] as const) {
    const value = form[field].trim()
    if (value !== row[field]) changes[field] = value
  }
  if (form.assessedLikelihood !== row.assessedLikelihood) changes.assessedLikelihood = form.assessedLikelihood
  if (form.assessedImpact !== row.assessedImpact) changes.assessedImpact = form.assessedImpact
  for (const field of ['owner', 'reviewBy', 'treatmentPlan', 'treatmentDue', 'notes'] as const) {
    const value = emptyToNull(form[field])
    if (value !== row[field]) changes[field] = value
  }
  if (form.treatment !== row.treatment) changes.treatment = form.treatment
  const refId = form.refId.trim()
  if (refId !== (row.refId ?? '')) changes.refId = refId
  return changes
}
