import { hiddenLinkKeys, linkValueAbsent } from '@dethernety/dt-core/link-fields'
import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
import type { ItemEdits } from '@/stores/linkValuesStore'
import { clearedAnswers, countingValues, planBulkEdit, sameLinkValue, type StoredLink } from '@/utils/linkEdits'
import { fullLabelOf, titleOf } from '@/utils/linkLabels'

/**
 * One holder's items answered at once. Nothing is kept on the holder: what it says is counted from its items, and what it
 * sets is each item's own edit, by the bulk set's rule (`planBulkEdit`).
 */

/** One item of the holder: its link as read, and its unsaved edits. */
export interface Copy {
  itemId: string
  name: string
  stored: StoredLink
  edits: ItemEdits
}

/** How the copies answer one question, of those it is asked on. */
export interface AnswerSummary {
  total: number
  /** Each answer with how many give it, the most given first. */
  values: { value: unknown, count: number }[]
  notRecorded: number
  /** Copies whose edges hold different answers: recorded, so never counted as empty. */
  differing: number
  /** Copies with one answer that some of their edges lack. */
  partly: number
}

/** A first question's answer and its follow-ups', chosen for all of the copies; a follow-up left out stays as it is. */
export interface AnswerRequest {
  contributions: readonly LinkAttributeContribution[]
  contribution: LinkAttributeContribution
  key: string
  copies: readonly Copy[]
  chosen: string
  followUps: Record<string, string>
}

/** One copy that a request changes, with its values before and its edits after. */
export interface CopyChange {
  copy: Copy
  next: ItemEdits
}

const shownOf = (copy: Copy, edits: ItemEdits, contributions: readonly LinkAttributeContribution[]): Record<string, unknown> =>
  countingValues({ ...copy.stored.values, ...edits.values }, contributions)

/** The answers a copy's edges give to a question, while they differ and no edit settles it. */
const differingOn = (copy: Copy, key: string): unknown[] => {
  const recorded = key in copy.edits.values ? [] : (copy.stored.conflicts?.[key]?.recorded ?? [])
  return recorded.length > 1 ? recorded : []
}
/** A copy holds one answer to a question that some of its edges lack, and no edit settles it. */
const partlyOn = (copy: Copy, key: string): boolean => !(key in copy.edits.values) &&
  copy.stored.conflicts?.[key]?.missingOnSome === true && differingOn(copy, key).length === 0

export function summariseAnswers(
  contributions: readonly LinkAttributeContribution[], contribution: LinkAttributeContribution, key: string, copies: readonly Copy[],
): AnswerSummary {
  const summary: AnswerSummary = { total: 0, values: [], notRecorded: 0, differing: 0, partly: 0 }
  for (const copy of copies) {
    const values = shownOf(copy, copy.edits, contributions)
    if (hiddenLinkKeys(values, contribution).has(key)) continue
    summary.total++
    const value = values[key]
    if (linkValueAbsent(value)) summary.notRecorded++
    else if (differingOn(copy, key).length > 0) summary.differing++
    else if (partlyOn(copy, key)) summary.partly++
    else {
      const same = summary.values.find(entry => entry.value === value)
      if (same) same.count++
      else summary.values.push({ value, count: 1 })
    }
  }
  summary.values.sort((a, b) => b.count - a.count)
  return summary
}

const items = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`

/**
 * "Cover: Outer on all 12 items", or "Cover: Mixed: Outer 9 · not recorded 3"; a follow-up says on how many it is asked.
 */
export function summaryText(contribution: LinkAttributeContribution, key: string, summary: AnswerSummary): string {
  const parts = [
    ...summary.values.map(({ value, count }) => ({ text: fullLabelOf(contribution, key, value), count })),
    { text: 'recorded differently', count: summary.differing },
    { text: 'missing on some links', count: summary.partly },
    { text: 'not recorded', count: summary.notRecorded },
  ].filter(part => part.count > 0)
  const asked = contribution.showWhen?.[key] ? `, asked on ${items(summary.total)}` : ''
  const said = parts.length === 1
    ? `${parts[0].text.charAt(0).toUpperCase()}${parts[0].text.slice(1)}${summary.total > 1 ? ` on all ${items(summary.total)}` : ''}`
    : `Mixed: ${parts.map(({ text, count }) => `${text} ${count}`).join(' · ')}`
  return `${titleOf(contribution, key)}${asked}: ${said}`
}

const sameShown = (a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => sameLinkValue(a[key], b[key]))

/** A copy's edits with the request's answers, or null when they change nothing it shows and settle no disagreement. */
const change = (request: AnswerRequest, copy: Copy, followUps: Record<string, string>): CopyChange | null => {
  const next = planBulkEdit({
    contributions: request.contributions,
    saved: copy.stored.values,
    edits: copy.edits,
    conflicts: copy.stored.conflicts ?? {},
    column: { key: request.key, contribution: request.contribution },
    chosen: request.chosen,
    reason: null,
    followUps,
  })
  const settles = next.heals.some(key => !copy.edits.heals.includes(key))
  const same = sameShown(shownOf(copy, copy.edits, request.contributions), shownOf(copy, next, request.contributions))
  return same && !settles ? null : { copy, next }
}
const changes = (found: (CopyChange | null)[]): CopyChange[] => found.filter((entry): entry is CopyChange => entry !== null)

/**
 * The copies with something empty, filled: one with no first answer gets the request's answers; one that already gives
 * the same first answer gets only the follow-ups it lacks, or that some of its edges lack while the others agree. Any
 * other copy is left alone, its follow-ups too: they belong to another answer.
 */
export function fillEmpty(request: AnswerRequest): CopyChange[] {
  return changes(request.copies.map(copy => {
    const values = shownOf(copy, copy.edits, request.contributions)
    if (linkValueAbsent(values[request.key])) return change(request, copy, request.followUps)
    if (differingOn(copy, request.key).length > 0 || !sameLinkValue(values[request.key], request.chosen)) return null
    return change(request, copy, Object.fromEntries(Object.entries(request.followUps).filter(([key, given]) =>
      linkValueAbsent(values[key]) || (partlyOn(copy, key) && sameLinkValue(values[key], given)))))
  }))
}

/** The copies that record another answer than the request's, to the first question or to a follow-up it gives, replaced. */
export function replaceDifferent(request: AnswerRequest): CopyChange[] {
  return changes(request.copies.map(copy => {
    const values = shownOf(copy, copy.edits, request.contributions)
    if (linkValueAbsent(values[request.key])) return null
    const differs = Object.entries({ [request.key]: request.chosen, ...request.followUps }).some(([key, given]) => !!given &&
      !linkValueAbsent(values[key]) &&
      (!sameLinkValue(values[key], given) || differingOn(copy, key).some(value => !sameLinkValue(value, given))))
    return differs ? change(request, copy, request.followUps) : null
  }))
}

/** The questions whose answer the changes take away, with on how many copies. */
export function clearedBy(
  contributions: readonly LinkAttributeContribution[], key: string, made: readonly CopyChange[],
): { key: string, count: number }[] {
  const counts = new Map<string, number>()
  for (const { copy, next } of made) {
    for (const gone of clearedAnswers(contributions, copy.stored, copy.edits, next)) {
      if (gone !== key) counts.set(gone, (counts.get(gone) ?? 0) + 1)
    }
  }
  return [...counts].map(([cleared, count]) => ({ key: cleared, count }))
}
