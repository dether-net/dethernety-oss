/**
 * What a person does with a finding about held data, in the platform's words: the step a refusal, an outcome and the
 * analyst's evidence all give, built here so that no agent words it.
 */
import { shown } from './text.js'

/** The platform's own step for a finding about held data; its button reads one of the two labels. */
export const HELD_STEP =
  "record the protection for that holding on the platform (the finding's 'Record protection for this holding' or 'Open the question'), then run triage again, or decide it with another kind"

/**
 * A platform name in a held text is cut to this many characters: with three items and the holder named, the text stays
 * far under reconciliation's one-line limit when a proposal's modifications follow it in an ambiguity.
 */
export const HELD_NAME_MAX = 80
/** At most this many data items are named; the rest are counted. */
const MAX_NAMED_ITEMS = 3

/** A platform text in double quotes: on one line, nothing invisible, cut, and a quote or a backslash escaped. */
export const heldQuoted = (s: string) => `"${shown(s, HELD_NAME_MAX).replace(/["\\]/g, '\\$&')}"`

/**
 * The finding in words, then the step: "the finding is about how "<item>"… is stored at "<element>"; " + HELD_STEP.
 * Unknown items or element are said as such. It says nothing of supersede: it is the step for any decision on one.
 */
export function heldDetail(items: ReadonlyArray<{ name: string }>, element: string | null): string {
  const named = items.slice(0, MAX_NAMED_ITEMS).map((i) => heldQuoted(i.name))
  const what = named.length ? `${named.join(', ')}${items.length > named.length ? ` and ${items.length - named.length} more` : ''}` : 'a data item'
  const where = element === null ? 'its element' : heldQuoted(element)
  return `the finding is about how ${what} ${items.length > 1 ? 'are' : 'is'} stored at ${where}; ${HELD_STEP}`
}
