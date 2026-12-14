/**
 * Names as the analysis shows them: neutralised, cut in the middle with `...` when too wide, and always followed by
 * a short id. Full names and ids go in the data block, never only in the lines.
 */

import { asciiId, neutral } from './neutral.js'
import { headToWidth, tailToWidth, widthOf } from './width.js'

export const CUT = '...'
/** The fewest characters of an id a short id keeps. */
const SHORT_MIN = 8
/** An id this short is shown whole. */
const SHORT_WHOLE = 12
/** The most characters of an id a short id keeps. */
const SHORT_MAX = 16

/** `text` within `max` columns: as it is when it fits, else its start and end around `...`. */
export function cutMiddle(text: string, max: number): string {
  if (widthOf(text) <= max) return text
  if (max <= CUT.length) return CUT.slice(0, Math.max(0, max))
  const room = max - CUT.length
  const head = headToWidth(text, Math.ceil(room / 2))
  const tail = tailToWidth(text, room - widthOf(head))
  return `${head}${CUT}${tail}`
}

/** `text` within `max` columns, cut at its end with `...`. */
export function cutEnd(text: string, max: number): string {
  if (widthOf(text) <= max) return text
  if (max <= CUT.length) return CUT.slice(0, Math.max(0, max))
  return `${headToWidth(text, max - CUT.length)}${CUT}`
}

/** Gives each id its short form. */
export type ShortId = (id: string) => string

/**
 * Short ids for a set of ids shown together: each id's shortest start, from 8 up to 16 characters, that no other id
 * in the set shares; an id of 12 characters or fewer whole. Ids that still look alike (one a start of the other, or
 * the same once kept to ASCII) get `~1`, `~2` in the order given. Callers pass every id they show: an id outside
 * the set gets its first 8 characters, which may match another's.
 */
export function shortIdsOf(ids: Iterable<string>): ShortId {
  const raw = [...new Set(ids)]
  const plain = new Map(raw.map((id) => [id, asciiId(id)]))
  const short = new Map<string, string>()
  for (const id of raw) {
    const a = plain.get(id) ?? ''
    let n = Math.min(a.length, SHORT_MIN)
    if (a.length > SHORT_WHOLE) {
      const end = Math.min(a.length, SHORT_MAX)
      while (n < end && raw.some((other) => other !== id && (plain.get(other) ?? '').startsWith(a.slice(0, n)))) n++
    } else {
      n = a.length
    }
    short.set(id, a.slice(0, n))
  }
  const alike = new Map<string, string[]>()
  for (const [id, s] of short) alike.set(s, [...(alike.get(s) ?? []), id])
  for (const [s, members] of alike) {
    if (members.length > 1) members.forEach((id, i) => short.set(id, `${s.slice(0, SHORT_MAX - 3)}~${i + 1}`))
  }
  return (id) => {
    const a = asciiId(id)
    return short.get(id) ?? (a.length <= SHORT_WHOLE ? a : a.slice(0, SHORT_MIN))
  }
}

/** A name as shown, within `max` columns, then its short id in brackets: `Orders Service [cmp-12]`. */
export function named(name: string, id: string, short: ShortId, max: number): string {
  return `${cutMiddle(neutral(name), max)} [${short(id)}]`
}
