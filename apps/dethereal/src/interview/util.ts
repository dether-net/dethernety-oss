/**
 * Small helpers the interview's record, turn and read share.
 */
import { isDeepStrictEqual } from 'node:util'
import { canonicalJson } from '../utils/canonical-json.js'
import { sha256Hex } from '../utils/hash.js'
import type { RecordValue } from './record/schema.js'

export type Obj = Record<string, unknown>

/** An id the interview names its own things by: a turn, a save, a read, a question. */
export const ID64 = /^[A-Za-z0-9_-]{1,64}$/
/** A sha256, in hex. */
export const HEX64 = /^[0-9a-f]{64}$/
/** A control, format, line- or paragraph-separator character (bidi and tag characters among them). */
export const BAD_CHAR = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
/** A time as an agent may write one: its date, then the rest. */
export const ISO_TIME = /^(\d{4}-\d{2}-\d{2})T[0-9:.]+(Z|[+-]\d{2}:?\d{2})?$/
/** The longest element key (`<kind>:<name>`) a sidecar or a turn takes. */
export const ELEMENT_KEY_MAX = 512

export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** An id as the record compares ids: case-folded, since a case-insensitive filesystem gives two such ids one file. */
export const fold = (s: string): string => s.toLowerCase()

/** One field of one element, as a key: the element's id case-folded. */
export const fieldAt = (elementId: string, key: string): string => `${fold(elementId)}\u0000${key}`

/** A value's hash, as the record keeps one: the sha256 of its canonical JSON. */
export const hashOf = (v: unknown): string => sha256Hex(canonicalJson(v))

/** Whether a value is still the one the record holds, by its value or by its hash. An absent value never is. */
export const holds = (current: unknown, recorded: RecordValue): boolean =>
  recorded.sha256 !== undefined ? current !== undefined && hashOf(current) === recorded.sha256 : isDeepStrictEqual(current, recorded.value)

/** Whether a value nests deeper than `max`, checked without recursion. */
export function tooDeep(value: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]]
  while (stack.length) {
    const [v, d] = stack.pop()!
    if (!v || typeof v !== 'object') continue
    if (d >= max) return true
    for (const x of Array.isArray(v) ? v : Object.values(v)) stack.push([x, d + 1])
  }
  return false
}

/** The record with `unpushed_gen` raised: the change set and the server's own clears mark what a save must send. */
export const bumpGen = <R extends { unpushed_gen?: number }>(record: R): R => {
  const gen = (record.unpushed_gen ?? 0) + 1
  return { ...record, unpushed_gen: Number.isSafeInteger(gen) ? gen : 1 }
}

/** A list with each of `added` it doesn't already hold appended, in order. */
export const withEntries = (current: readonly unknown[], added: readonly unknown[]): unknown[] =>
  [...current, ...added.filter((a) => !current.some((e) => isDeepStrictEqual(e, a)))]

/** A platform name as the result shows it: control characters out, at most 200 characters (names are the platform's). */
const isControl = (c: number): boolean => c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029
export const shownName = (name: string): string => {
  let plain = ''
  let gap = false
  for (const ch of name) {
    if (isControl(ch.codePointAt(0)!)) {
      if (!gap) plain += ' '
      gap = true
    } else {
      plain += ch
      gap = false
    }
  }
  return plain.length > 200 ? `${plain.slice(0, 199)}…` : plain
}
