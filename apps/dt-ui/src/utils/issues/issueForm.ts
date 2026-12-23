/**
 * The issue dialog's form: its fields, the server's rules for them, what a save sends, and how a form is carried over
 * to a newer version of its issue. Pure; the dialog renders the errors and the store sends the input.
 */
import { ISSUE_CAPS } from '@dethernety/dt-core'
import type { IssueAttributes, IssueChanges, IssueInput, IssueLinkTarget, IssueRecord, IssueSeverity } from '@dethernety/dt-core'
import { RISK_CONTROL_CHARS } from '@dethernety/dt-core/risk-register'
import { emptyToNull, isDay } from '@/utils/riskRegister/riskForm'
import { clampToCap } from '@/utils/riskRegister/riskStatement'
import { ISSUE_COPY } from './issueCopy'
import { answeredValues, sameValues, type ClassValues } from './issueClassForm'
import { isUnfinished } from './issueFilters'

interface Named {
  id: string
  name: string
}
/** The class a new issue starts with, by its category, and values for that class's own fields. */
export interface SuggestedClass {
  category: string
  fields?: ClassValues
}
/** What an issue is raised on: a finding on an element, or the element itself. */
export interface IssueSubject {
  finding: Named | null
  /** The thing itself: an element of a model, a whole model, or a risk. */
  element: Named | null
  modelId: string | null
  /** What `element` is called in the texts; "element" when not given. */
  place?: 'model' | 'risk'
  /** What the issue is about when that is no finding, such as one of the element's settings: it only names the issue. */
  topic?: string
  /** A text a new issue's description starts with. */
  description?: string
  /** The class that fits, when the caller knows it. A class the platform does not have, or a value it refuses, is left out. */
  suggested?: SuggestedClass
}

export interface IssueForm {
  /** The model a new issue made from the page is linked to. */
  modelId: string | null
  classId: string | null
  name: string
  severity: IssueSeverity | null
  description: string
  /** The class's own fields. While a new issue's class changes, those of every class chosen so far. */
  attributes: ClassValues
  owner: string
  dueDate: string
  externalUrl: string
}

export const emptyIssueForm = (over: Partial<IssueForm> = {}): IssueForm => ({
  modelId: null,
  classId: null,
  name: '',
  severity: null,
  description: '',
  attributes: {},
  owner: '',
  dueDate: '',
  externalUrl: '',
  ...over,
})

/** The name an issue raised on a finding, or about a topic, starts with: "Weak TLS on Web server". */
export function subjectName({ finding, element, topic }: IssueSubject): string {
  const words = (finding?.name ?? topic)?.replaceAll('_', ' ').trim()
  if (!words) return ''
  const named = words.charAt(0).toUpperCase() + words.slice(1)
  return clampToCap(element?.name ? ISSUE_COPY.findingOn(named, element.name) : named, ISSUE_CAPS.name)
}

export const formFromIssue = (issue: IssueRecord): IssueForm => ({
  modelId: null,
  classId: issue.issueClass.id,
  name: issue.name,
  severity: issue.severity,
  description: issue.description ?? '',
  attributes: { ...issue.attributes },
  owner: issue.owner ?? '',
  dueDate: issue.dueDate ?? '',
  externalUrl: issue.externalUrl ?? '',
})

/** An absolute http or https address without a user name or password: the server's own rule. */
function isAddress(text: string): boolean {
  if (/\s/.test(text) || !/^https?:\/\//i.test(text) || !URL.canParse(text)) return false
  const url = new URL(text)
  return !url.username && !url.password
}

const TEXT_CAPS = {
  name: ISSUE_CAPS.name,
  description: ISSUE_CAPS.description,
  owner: ISSUE_CAPS.owner,
  externalUrl: ISSUE_CAPS.externalUrl,
} as const
export type IssueFormField = keyof typeof TEXT_CAPS | 'dueDate'

export const FORM_LABELS: Record<IssueFormField, string> = {
  name: ISSUE_COPY.fieldName,
  description: ISSUE_COPY.fieldDescription,
  owner: ISSUE_COPY.fieldOwner,
  externalUrl: ISSUE_COPY.fieldExternalUrl,
  dueDate: ISSUE_COPY.fieldDue,
}

/** What the server would refuse in each field, in words. A missing name is not judged here. */
export function issueFormErrors(form: IssueForm): Partial<Record<IssueFormField, string>> {
  const errors: Partial<Record<IssueFormField, string>> = {}
  for (const field of Object.keys(TEXT_CAPS) as (keyof typeof TEXT_CAPS)[]) {
    if (RISK_CONTROL_CHARS.test(form[field])) errors[field] = ISSUE_COPY.controlChar
    else if (form[field].trim().length > TEXT_CAPS[field]) errors[field] = ISSUE_COPY.tooLong(TEXT_CAPS[field])
  }
  const url = form.externalUrl.trim()
  if (url !== '' && !errors.externalUrl && !isAddress(url)) errors.externalUrl = ISSUE_COPY.notAnAddress
  const due = form.dueDate.trim()
  if (due !== '' && !isDay(due)) errors.dueDate = ISSUE_COPY.notADate
  return errors
}

/** The class fields holding a hidden control character, which the server refuses. */
export const controlCharKeys = (values: ClassValues): string[] =>
  Object.keys(values).filter((key) => [values[key]].flat().some((v) => typeof v === 'string' && RISK_CONTROL_CHARS.test(v)))

/** Whether the class fields are more than an issue holds, counted as the server does. */
export const tooMuchText = (values: ClassValues): boolean => JSON.stringify(answeredValues(values)).length > ISSUE_CAPS.attributes

const orNull = (values: IssueAttributes) => (Object.keys(values).length > 0 ? values : null)

/** What a create sends: the fields that are set, and of the class fields those the chosen class has. */
export function buildIssueInput(form: IssueForm, classKeys: readonly string[], targetIds: readonly string[]): IssueInput {
  const input: IssueInput = { classId: form.classId ?? '', name: form.name.trim() }
  if (form.severity) input.severity = form.severity
  for (const field of ['description', 'owner', 'dueDate', 'externalUrl'] as const) {
    const value = emptyToNull(form[field])
    if (value) input[field] = value
  }
  const attributes = orNull(answeredValues(form.attributes, classKeys))
  if (attributes) input.attributes = attributes
  if (targetIds.length > 0) input.targetIds = [...targetIds]
  return input
}

/** The changed fields only; null clears one. `{}` means there is nothing to save. White space at an end is no change. */
export function buildIssueChanges(form: IssueForm, issue: IssueRecord): IssueChanges {
  const changes: IssueChanges = {}
  const name = form.name.trim()
  if (name !== issue.name.trim()) changes.name = name
  if (form.severity !== issue.severity) changes.severity = form.severity
  for (const field of ['description', 'owner', 'dueDate', 'externalUrl'] as const) {
    const value = emptyToNull(form[field])
    if (value !== emptyToNull(issue[field])) changes[field] = value
  }
  if (!sameValues(form.attributes, issue.attributes ?? {})) changes.attributes = orNull(answeredValues(form.attributes))
  return changes
}

export interface MergedForm {
  form: IssueForm
  /** The fields both sides changed, each to something else, by label. This user's value is in the form. */
  conflicts: string[]
}

/** Carry the changes made in `form`, begun on `base`, over to `fresh`: each field this user changed stays theirs. */
export function mergeIssueForm(form: IssueForm, base: IssueRecord, fresh: IssueRecord, attributeLabel: (key: string) => string): MergedForm {
  const mine = buildIssueChanges(form, base)
  const merged = formFromIssue(fresh)
  const conflicts: string[] = []
  /** Whether the other side changed the field too, and not to the same value. */
  const clash = (own: unknown, before: unknown, theirs: unknown) => {
    const [a, b, c] = [own, before, theirs].map((v) => JSON.stringify(v ?? null))
    return c !== b && c !== a
  }
  const labels = { ...FORM_LABELS, severity: ISSUE_COPY.fieldSeverity }
  for (const field of ['name', 'severity', 'description', 'owner', 'dueDate', 'externalUrl'] as const) {
    if (mine[field] === undefined) continue
    Object.assign(merged, { [field]: form[field] })
    if (clash(mine[field], base[field], fresh[field])) conflicts.push(labels[field])
  }
  const [own, before, theirs] = [form.attributes, base.attributes ?? {}, fresh.attributes ?? {}].map((values) => answeredValues(values))
  for (const key of new Set([...Object.keys(own!), ...Object.keys(before!)])) {
    if (JSON.stringify(own![key]) === JSON.stringify(before![key])) continue
    if (own![key] === undefined) delete merged.attributes[key]
    else merged.attributes[key] = own![key]
    if (clash(own![key], before![key], theirs![key])) conflicts.push(attributeLabel(key))
  }
  return { form: merged, conflicts }
}

/** What an issue raised on `subject` links to: the finding, or its element when the finding was not found. */
export function chooseTarget(subject: IssueSubject, found: readonly IssueLinkTarget[]): IssueLinkTarget | null {
  const byId = (named: Named | null) => found.find((target) => target.id === named?.id)
  return byId(subject.finding) ?? byId(subject.element) ?? null
}

/** Whether an issue is linked to one of these ids, or to something that hangs off one. */
const isOn = (issue: IssueRecord, ids: readonly string[]): boolean =>
  issue.links.some((link) => ids.includes(link.targetId) || (link.parentId !== null && ids.includes(link.parentId)))

const idsOf = (subject: IssueSubject): string[] => [subject.element, subject.finding].flatMap((named) => (named ? [named.id] : []))

/** The unfinished issues linked to the subject's very finding. */
export const unfinishedOnFinding = (issues: readonly IssueRecord[], { finding }: IssueSubject): IssueRecord[] =>
  finding ? issues.filter((issue) => isUnfinished(issue) && issue.links.some((link) => link.targetId === finding.id)) : []

/** The unfinished issues on the subject's element. */
export const unfinishedOn = (issues: readonly IssueRecord[], subject: IssueSubject): IssueRecord[] =>
  issues.filter((issue) => isUnfinished(issue) && isOn(issue, idsOf(subject)))

/** How many unfinished issues are there already, in words; empty for none. A finding's count is its element's, or its model's. */
export function existingText(issues: readonly IssueRecord[], subject: IssueSubject): string {
  const count = unfinishedOn(issues, subject).length
  if (count === 0) return ''
  return subject.finding && !subject.place ? ISSUE_COPY.onExposureCount(count) : ISSUE_COPY.onPlaceCount(count, subject.place ?? 'element')
}

/** The unfinished issues a subject may be added to: those on its element, then its model's, then the rest; last changed first. */
export function orderIssuesToAddTo(issues: readonly IssueRecord[], subject: IssueSubject): { issue: IssueRecord; onElement: boolean }[] {
  const ids = idsOf(subject)
  const rank = (issue: IssueRecord) => (isOn(issue, ids) ? 0 : issue.models.some((m) => m.id !== null && m.id === subject.modelId) ? 1 : 2)
  return issues
    .filter(isUnfinished)
    .map((issue) => ({ issue, rank: rank(issue) }))
    .sort((a, b) => a.rank - b.rank || b.issue.updatedAt.localeCompare(a.issue.updatedAt) || a.issue.id.localeCompare(b.issue.id))
    .map(({ issue, rank: at }) => ({ issue, onElement: at === 0 }))
}
