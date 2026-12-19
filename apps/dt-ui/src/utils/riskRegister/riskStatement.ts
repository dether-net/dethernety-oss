/** A risk statement's three parts. */
export interface RiskStatementParts {
  causeText: string | null | undefined
  eventText: string | null | undefined
  impactText: string | null | undefined
}

/**
 * Whether a part ends with its own full stop: one trailing ".", not an ellipsis (".." or "…") and not the period of
 * an abbreviation — a last word that holds another "." (U.S., e.g.) or is "etc.".
 */
const endsInFullStop = (t: string): boolean => {
  if (!t.endsWith('.') || t.endsWith('..')) return false
  const last = t.split(/\s+/).at(-1)!
  return !last.slice(0, -1).includes('.') && last.toLowerCase() !== 'etc.'
}

/**
 * A part as it reads inside the sentence: trimmed, with its own full stop dropped, since the sentence goes on after
 * it. "…" for an empty part.
 */
const slot = (text: string | null | undefined): string => {
  let t = (text ?? '').trim()
  if (endsInFullStop(t)) t = t.slice(0, -1)
  return t === '' ? '…' : t
}

/** "Because {cause}, {event} may occur, resulting in {impact}.", with "…" for an empty part. */
export function renderStatement(parts: RiskStatementParts): string {
  return `Because ${slot(parts.causeText)}, ${slot(parts.eventText)} may occur, resulting in ${slot(parts.impactText)}.`
}

/**
 * `text` cut to at most `cap` UTF-16 code units, the unit the server counts in, never splitting a surrogate pair:
 * a character that would be cut in half is dropped whole.
 */
export function clampToCap(text: string, cap: number): string {
  if (text.length <= cap) return text
  const cut = text.slice(0, cap)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}
