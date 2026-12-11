import { linkValueAbsent, normalizeLinkText } from '@dethernety/dt-core/link-fields'
import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
import type { HideEntry, HideMemory, ItemEdits, Refusal, Scalar } from '@/stores/linkValuesStore'

/** One change to one link's edits. */
export interface LinkEditChange {
  /** The loaded contributions, for their `showWhen` and `suggestions`. */
  contributions: readonly LinkAttributeContribution[]
  /** The link's values as read. */
  shown: Record<string, unknown>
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

/** Whether a field shows over these values: always, unless its `showWhen` names a value the controlling key lacks. */
export const visibleIn = (over: Record<string, unknown>, contribution: LinkAttributeContribution, key: string): boolean => {
  const rule = contribution.showWhen?.[key]
  if (!rule) return true
  const value = over[rule.key]
  return typeof value === 'string' && rule.equals.includes(value)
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
 * One link's next edits after a bulk set: the chosen value on the column, and a typed reason with its code where the
 * value shows one, each by `setLinkKey`, then the hide rule with those keys as the change's own.
 */
export function planBulkEdit(input: {
  contributions: readonly LinkAttributeContribution[]
  saved: Record<string, unknown>
  edits: ItemEdits
  conflicts: Record<string, unknown>
  column: { key: string, contribution: LinkAttributeContribution }
  chosen: string | null
  reason: string | null
}): ItemEdits {
  const { contributions, saved, edits, conflicts, column, chosen, reason } = input
  const values = { ...edits.values }
  const heals = new Set(edits.heals)
  setLinkKey(values, heals, column.key, chosen, saved[column.key], !!conflicts[column.key])
  const explicit = [column.key]
  const field = bulkReasonField(column.contribution, column.key, chosen)
  const code = field ? linkTextCode(field, reason) : null
  if (field && reason !== null && code !== null) {
    setLinkKey(values, heals, field.key, reason, saved[field.key], !!conflicts[field.key])
    setLinkKey(values, heals, field.codeKey, code, saved[field.codeKey], !!conflicts[field.codeKey])
    explicit.push(field.key, field.codeKey)
  }
  return commitLinkEdits({ contributions, shown: saved, edits, values, heals, explicit })
}

/** How many changes one link's edited values hold: a text and the code it sets are one change, as the review lists them. */
export function changeCount(contributions: readonly LinkAttributeContribution[], values: Record<string, unknown>): number {
  const folded = new Set<string>()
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
  change: Pick<LinkEditChange, 'contributions' | 'shown' | 'edits'>,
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
 * a read: visibility is compared before and after it.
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
    for (const [key, rule] of Object.entries(contribution.showWhen ?? {})) {
      const was = visibleIn(before, contribution, key)
      const is = visibleIn(after, contribution, key)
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
  const hiddenAfter = new Set<string>()
  for (const contribution of contributions) {
    for (const key of Object.keys(contribution.showWhen ?? {})) {
      if (visibleIn(final, contribution, key)) continue
      hiddenAfter.add(key)
      const codeKey = contribution.suggestions?.[key]?.codeKey
      if (codeKey) hiddenAfter.add(codeKey)
    }
  }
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

  return {
    ...edits,
    values: nextValues,
    heals: [...nextHeals],
    hidden,
    refusals: has(change, 'refusals') ? change.refusals : edits.refusals,
  }
}
