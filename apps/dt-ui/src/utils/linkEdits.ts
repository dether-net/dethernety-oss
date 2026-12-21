import { hiddenLinkKeys, linkValueAbsent, normalizeLinkText } from '@dethernety/dt-core/link-fields'
import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
import type { HideEntry, HideMemory, ItemEdits, Refusal, Scalar } from '@/stores/linkValuesStore'

/** One change to one link's edits. */
export interface LinkEditChange {
  /** The loaded contributions, for their `showWhen` and `suggestions`. */
  contributions: readonly LinkAttributeContribution[]
  /** The link's values as read. */
  shown: Record<string, unknown>
  /** The keys its edges disagree on. */
  conflicts?: StoredLink['conflicts']
  /** The link's edits before the change. */
  edits: ItemEdits
  /** The edited values after the change; changed in place by the hide rule. */
  values: Record<string, Scalar>
  /** The healed keys after the change; changed in place by the hide rule. */
  heals: Set<string>
  /** The refusals after the change; the edits' own when not given. */
  refusals?: Refusal[]
  /** Keys the change sets itself: a field shown again gets back what it held, and then these win over it. */
  explicit?: readonly string[]
}

const has = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key)

/** The keys of a contribution that do not count over these values (`hiddenLinkKeys`), a hidden text's code key with it. */
const hiddenKeys = (values: Record<string, unknown>, contribution: LinkAttributeContribution): Set<string> => {
  const hidden = hiddenLinkKeys(values, contribution)
  for (const [key, suggestion] of Object.entries(contribution.suggestions ?? {})) if (hidden.has(key)) hidden.add(suggestion.codeKey)
  return hidden
}

/**
 * The values that count. An answer whose question is not asked over these values is no answer, whatever the link still
 * stores for it: every view reads a link through this.
 */
export const countingValues = (
  values: Record<string, unknown>, contributions: readonly LinkAttributeContribution[],
): Record<string, unknown> => {
  const left = contributions.flatMap(contribution => [...hiddenKeys(values, contribution)]).filter(key => has(values, key))
  if (left.length === 0) return values
  const counting = { ...values }
  for (const key of left) delete counting[key]
  return counting
}

/** A link as read: the value shown for each key, and the keys its edges disagree on, with every value recorded. */
export interface StoredLink {
  values: Record<string, unknown>
  conflicts?: Record<string, { recorded: unknown[], missingOnSome?: boolean }>
}

/** For each key that a rule hides, and the code key of a hidden text, the key the rule reads, with the answers that ask it. */
const askedBy = (contribution: LinkAttributeContribution): Map<string, { key: string, equals: string[] }> => {
  const rules = new Map(Object.entries(contribution.showWhen ?? {}))
  for (const [key, suggestion] of Object.entries(contribution.suggestions ?? {})) {
    const rule = rules.get(key)
    if (rule) rules.set(suggestion.codeKey, rule)
  }
  return rules
}

/**
 * The answers a link holds: the values that count, and one whose question some edge asks although the value shown does
 * not. An edge that disagrees was asked and answered, so its answer is no left-behind one: an edit keeps it, or says that
 * it goes.
 */
export const recordedAnswers = (
  { values, conflicts = {} }: StoredLink, contributions: readonly LinkAttributeContribution[],
): Record<string, unknown> => {
  const answers = { ...countingValues(values, contributions) }
  for (const contribution of contributions) {
    for (const [key, rule] of askedBy(contribution)) {
      const asked = conflicts[rule.key]?.recorded.some(value => typeof value === 'string' && rule.equals.includes(value))
      if (asked && has(values, key)) answers[key] = values[key]
    }
  }
  return answers
}

/**
 * The questions whose answer a change of one link's edits takes away: shown before and not after, recorded or only
 * edited, and one some edge holds that the change clears. A text goes as one with the code it set.
 */
export function clearedAnswers(
  contributions: readonly LinkAttributeContribution[], stored: StoredLink, edits: ItemEdits, next: ItemEdits,
): string[] {
  const before = countingValues({ ...stored.values, ...edits.values }, contributions)
  const after = countingValues({ ...stored.values, ...next.values }, contributions)
  const answers = recordedAnswers(stored, contributions)
  const gone = new Set([...Object.keys(before), ...Object.keys(next.values)].filter(key => linkValueAbsent(after[key]) &&
    (!linkValueAbsent(before[key]) || (next.values[key] === null && !linkValueAbsent(answers[key])))))
  for (const contribution of contributions) {
    for (const [text, { codeKey }] of Object.entries(contribution.suggestions ?? {})) if (gone.has(text)) gone.delete(codeKey)
  }
  return [...gone]
}

/** A select's entry for "Not recorded": a select cannot hold null as an entry's value. */
export const NOT_RECORDED = '__not_recorded__'

const norm = (text: string): string => normalizeLinkText(text).trim()

/** The same value: both not recorded, the same text once normalised, or the same scalar. */
export const sameLinkValue = (a: unknown, b: unknown): boolean => {
  const absentA = linkValueAbsent(a)
  const absentB = linkValueAbsent(b)
  if (absentA || absentB) return absentA && absentB
  if (typeof a === 'string' && typeof b === 'string') return norm(a) === norm(b)
  return a === b
}

/** The code a text sets: a template's own for its exact text, the other code for any other, none for no text. */
export const linkTextCode = (
  suggestion: { otherCode: string, items: { text: string, code: string }[] },
  text: unknown,
): string | null => {
  const typed = norm(typeof text === 'string' ? text : '')
  if (typed === '') return null
  return suggestion.items.find(item => norm(item.text) === typed)?.code ?? suggestion.otherCode
}

/**
 * One key of a link's next edits: equal to the value as read and agreeing is no change; equal but with edges that
 * disagree is kept as a heal, so every edge takes it; a clear of nothing recorded is no change.
 */
export function setLinkKey(
  values: Record<string, Scalar>, heals: Set<string>, key: string, next: Scalar, saved: unknown, disagreeing: boolean,
): void {
  heals.delete(key)
  const same = sameLinkValue(next, saved)
  if (same && !disagreeing) {
    delete values[key]
    return
  }
  values[key] = next
  if (same && next !== null) heals.add(key)
}

/** Edits equal whatever the order of their keys and heals. */
export function editsEqual(a: ItemEdits, b: ItemEdits): boolean {
  const keys = (record: Record<string, unknown>) => Object.keys(record).sort()
  const sameRecord = (x: Record<string, unknown>, y: Record<string, unknown>) =>
    JSON.stringify(keys(x)) === JSON.stringify(keys(y)) && keys(x).every(key => JSON.stringify(x[key]) === JSON.stringify(y[key]))
  return sameRecord(a.values, b.values) &&
    JSON.stringify([...a.heals].sort()) === JSON.stringify([...b.heals].sort()) &&
    sameRecord(a.hidden, b.hidden) &&
    JSON.stringify(a.refusals ?? []) === JSON.stringify(b.refusals ?? []) &&
    !!a.unsent === !!b.unsent
}

/** The text field a value of a column shows that has templates, if any: the reason a bulk set may give. */
export function bulkReasonField(contribution: LinkAttributeContribution, key: string, value: string | null) {
  if (!value) return null
  for (const [field, rule] of Object.entries(contribution.showWhen ?? {})) {
    const suggestion = contribution.suggestions?.[field]
    if (rule.key !== key || !rule.equals.includes(value) || !suggestion) continue
    const schema = contribution.properties?.[field] as { maxLength?: number } | undefined
    return { key: field, codeKey: suggestion.codeKey, otherCode: suggestion.otherCode, items: suggestion.items, maxLength: schema?.maxLength }
  }
  return null
}

/**
 * The questions an answer of a column asks, in the module's order. A text with templates is the bulk set's reason, and
 * its code is set with it.
 */
export function bulkFollowUps(contribution: LinkAttributeContribution, key: string, value: string | null): string[] {
  if (!value) return []
  const codes = new Set(Object.values(contribution.suggestions ?? {}).map(({ codeKey }) => codeKey))
  return Object.entries(contribution.properties ?? {}).filter(([candidate, schema]) => {
    const rule = contribution.showWhen?.[candidate]
    return rule?.key === key && rule.equals.includes(value) && !codes.has(candidate) &&
      Array.isArray((schema as { oneOf?: unknown }).oneOf)
  }).map(([candidate]) => candidate)
}

/**
 * One link's next edits after a bulk set: the chosen value on the column, the follow-ups chosen with it, and a typed
 * reason with its code where the value shows one, each by `setLinkKey`, then the hide rule with those keys as the
 * change's own. A follow-up not chosen stays as it is on the link.
 */
export function planBulkEdit(input: {
  contributions: readonly LinkAttributeContribution[]
  saved: Record<string, unknown>
  edits: ItemEdits
  conflicts: NonNullable<StoredLink['conflicts']>
  column: { key: string, contribution: LinkAttributeContribution }
  chosen: string | null
  reason: string | null
  /** By a follow-up's key, the value chosen for it; only those the chosen value asks are set. */
  followUps?: Record<string, string>
}): ItemEdits {
  const { contributions, edits, conflicts, column, chosen, reason, followUps = {} } = input
  const saved = recordedAnswers({ values: input.saved, conflicts }, contributions)
  const values = { ...edits.values }
  const heals = new Set(edits.heals)
  setLinkKey(values, heals, column.key, chosen, saved[column.key], !!conflicts[column.key])
  const explicit = [column.key]
  for (const key of bulkFollowUps(column.contribution, column.key, chosen)) {
    if (!followUps[key]) continue
    setLinkKey(values, heals, key, followUps[key], saved[key], !!conflicts[key])
    explicit.push(key)
  }
  const field = bulkReasonField(column.contribution, column.key, chosen)
  const code = field ? linkTextCode(field, reason) : null
  if (field && reason !== null && code !== null) {
    setLinkKey(values, heals, field.key, reason, saved[field.key], !!conflicts[field.key])
    setLinkKey(values, heals, field.codeKey, code, saved[field.codeKey], !!conflicts[field.codeKey])
    explicit.push(field.key, field.codeKey)
  }
  return commitLinkEdits({ contributions, shown: input.saved, conflicts, edits, values, heals, explicit })
}

/**
 * How many changes one link's edited values hold, as the review lists them: a text and the code it sets are one change,
 * and clearing what was no answer of the link as read (`stored`) is none.
 */
export function changeCount(
  contributions: readonly LinkAttributeContribution[], values: Record<string, unknown>, stored: StoredLink = { values: {} },
): number {
  const answers = recordedAnswers(stored, contributions)
  const folded = new Set(Object.keys(values).filter(key =>
    values[key] === null && !linkValueAbsent(stored.values[key]) && linkValueAbsent(answers[key])))
  for (const contribution of contributions) {
    for (const [text, suggestion] of Object.entries(contribution.suggestions ?? {})) {
      if (has(values, text) && has(values, suggestion.codeKey)) folded.add(suggestion.codeKey)
    }
  }
  return Object.keys(values).filter(key => !folded.has(key)).length
}

/**
 * A link's edits with keys taken out, with their heals and the refusals of them: a refusal goes once none of its keys
 * is left, and one that named no key stays.
 */
export function withdrawLinkEdits(
  change: Pick<LinkEditChange, 'contributions' | 'shown' | 'conflicts' | 'edits'>,
  keys: readonly string[],
): ItemEdits {
  const values = { ...change.edits.values }
  for (const key of keys) delete values[key]
  const refusals = (change.edits.refusals ?? [])
    .filter(r => r.keys.length === 0 || r.keys.some(key => !keys.includes(key)))
    .map(r => ({ ...r, keys: r.keys.filter(key => !keys.includes(key)) }))
  return commitLinkEdits({
    ...change,
    values,
    heals: new Set(change.edits.heals.filter(key => !keys.includes(key))),
    refusals,
  })
}

/**
 * A link's next edits. A field the change hides that holds a value is cleared with its code, and what the edits held
 * for each of its keys is kept; a field the change shows again gets that back. The rule follows only the change, never
 * a read: visibility is compared before and after it. An answer the link still stores for a question it did not ask was
 * none: asked again, the question starts empty, so that answer is cleared unless the edits give one. No value is ever
 * sent for a question that is not asked; an answer some edge holds (`recordedAnswers`) is cleared openly when the edits
 * give every edge an answer that does not ask it.
 */
export function commitLinkEdits(change: LinkEditChange): ItemEdits {
  const { contributions, shown, edits } = change
  const nextValues = change.values
  const nextHeals = change.heals
  const explicit = (change.explicit ?? []).map(key => ({
    key,
    set: has(nextValues, key),
    value: nextValues[key],
    healed: nextHeals.has(key),
  }))

  const before = { ...shown, ...edits.values }
  const after = { ...shown, ...nextValues }
  const hidden: HideMemory = { ...edits.hidden }
  const hidTouched = new Set<string>()
  for (const contribution of contributions) {
    const hiddenBefore = hiddenKeys(before, contribution)
    const hiddenNext = hiddenKeys(after, contribution)
    for (const [key, rule] of Object.entries(contribution.showWhen ?? {})) {
      const was = !hiddenBefore.has(key)
      const is = !hiddenNext.has(key)
      if (was === is) continue
      const codeKey = contribution.suggestions?.[key]?.codeKey
      const keys = codeKey ? [key, codeKey] : [key]
      if (was) {
        if (keys.every(k => linkValueAbsent(before[k]))) continue
        const entry: HideEntry = {
          keys: {},
          control: has(edits.values, rule.key)
            ? { key: rule.key, had: true, value: edits.values[rule.key] }
            : { key: rule.key, had: false },
        }
        for (const k of keys) {
          entry.keys[k] = has(edits.values, k)
            ? { had: true, value: edits.values[k], healed: edits.heals.includes(k) }
            : { had: false, healed: false }
          nextHeals.delete(k)
          hidTouched.add(k)
          if (linkValueAbsent(shown[k])) delete nextValues[k]
          else nextValues[k] = null
        }
        hidden[key] = entry
      } else {
        const entry = hidden[key]
        if (!entry) continue
        for (const [k, held] of Object.entries(entry.keys)) {
          if (held.had) nextValues[k] = held.value as Scalar
          else delete nextValues[k]
          if (held.healed) nextHeals.add(k)
          else nextHeals.delete(k)
        }
        delete hidden[key]
      }
    }
  }

  // A key the change sets itself never lands on a field the change leaves hidden.
  const final = { ...shown, ...nextValues }
  const hiddenAfter = new Set(contributions.flatMap(contribution => [...hiddenKeys(final, contribution)]))
  for (const { key, set, value, healed } of explicit) {
    if (hiddenAfter.has(key)) {
      // The hide step of this change set it: that stands. Otherwise the field was hidden already, and keeps what the
      // edits held for it.
      if (hidTouched.has(key)) continue
      if (has(edits.values, key)) nextValues[key] = edits.values[key]
      else delete nextValues[key]
      if (edits.heals.includes(key)) nextHeals.add(key)
      else nextHeals.delete(key)
      continue
    }
    if (set) nextValues[key] = value
    else delete nextValues[key]
    if (healed) nextHeals.add(key)
    else nextHeals.delete(key)
  }

  const asking = countingValues(shown, contributions)
  const answers = recordedAnswers({ values: shown, conflicts: change.conflicts }, contributions)
  for (const [key, rule] of contributions.flatMap(contribution => [...askedBy(contribution)])) {
    // What the link stores for a question the value shown does not ask.
    const stored = !linkValueAbsent(shown[key]) && !has(asking, key)
    if (hiddenAfter.has(key)) {
      nextHeals.delete(key)
      if (stored && has(answers, key) && has(nextValues, rule.key)) nextValues[key] = null
      else if (stored || !linkValueAbsent(nextValues[key])) delete nextValues[key]
    } else if (stored && !has(answers, key) && !has(nextValues, key)) {
      nextValues[key] = null
    }
  }

  return {
    ...edits,
    values: nextValues,
    heals: [...nextHeals],
    hidden,
    refusals: has(change, 'refusals') ? change.refusals : edits.refusals,
  }
}
