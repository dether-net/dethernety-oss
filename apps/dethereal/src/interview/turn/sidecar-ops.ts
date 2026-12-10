/**
 * The turn's sidecar ops, applied in order to a copy of `.dethereal/interview.json` and checked whole before anything
 * is written. Every op is idempotent, so a turn retried after a commit that failed partway converges:
 * - `set`: the key's value is replaced (a whole `always_ask` map too);
 * - `add`: the value is appended to the key's list, unless an equal entry is there;
 * - `remove`: the entries the value matches go; none left to remove is reported, not refused;
 * - `settle`: `{ match, set }` merges `set` into the one entry `match` matches; one already settled so is reported.
 *
 * The keys are the interview's own, less the ones the server owns and less `pending` (set through the turn's own
 * inputs). The sidecar is committed with the model, so values are bounded (depth, size, no prototype keys), and a time
 * of day in an entry of the lists the counts read is cut to its date: no answer's time reaches git.
 */
import { isDeepStrictEqual } from 'node:util'
import { SIDECAR_KEYS } from '../../utils/interview-counts.js'
import { SERVER_OWNED_SIDECAR_KEYS } from '../record/sidecar.js'
import { ISO_TIME, isObj, shownName, type Obj } from '../util.js'

export const SIDECAR_OPS = ['set', 'add', 'remove', 'settle'] as const
export type SidecarOp = (typeof SIDECAR_OPS)[number]
export interface SidecarPatch {
  key: string
  op: SidecarOp
  value: unknown
}

/** The deepest a patch value may nest, its largest serialised size, and the largest a whole turn's patches may be. */
export const PATCH_MAX_DEPTH = 16
export const PATCH_VALUE_MAX_BYTES = 64 * 1024
export const PATCHES_MAX_BYTES = 1024 * 1024

/** The lists whose entries name an element's field: the counts read them, so their entries carry no time of day. */
const DATED_LISTS = new Set(['declined', 'does_not_apply', 'open_decisions', 'assumptions', 'open_questions', 'conflicts', 'planned', 'asked'])
/** A key that holds a time, and an ISO time: only its date is kept. */
const TIME_KEY = /^(at|time|timestamp|when|date|asked)$|_(at|time|date)$/
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export type PatchErrorCode =
  | 'SIDECAR_KEY_UNKNOWN' | 'SIDECAR_KEY_SERVER_OWNED' | 'use_pending_inputs' | 'not_a_list' | 'empty_match' | 'ambiguous'
  | 'no_match' | 'too_deep' | 'too_large' | 'proto_key' | 'invalid_value' | 'invalid_op' | 'mixed_ops_on_key'

/** A refused patch: its index and a code, never its value. */
export interface PatchError {
  index: number
  code: PatchErrorCode
}

export interface PatchOutcome {
  sidecar: Record<string, unknown>
  /** Keys whose value changed */
  changed: string[]
  /** Patches that found their work already done, by index: a remove with nothing left, a settle already applied */
  alreadyDone: Array<{ index: number; code: 'already_removed' | 'already_settled' }>
}

/** Depth and prototype keys, checked without recursion: a deep value never reaches a recursive reader. */
function shapeError(value: unknown): PatchErrorCode | null {
  const stack: Array<[unknown, number]> = [[value, 0]]
  while (stack.length) {
    const [v, depth] = stack.pop()!
    if (!v || typeof v !== 'object') continue
    if (depth >= PATCH_MAX_DEPTH) return 'too_deep'
    if (Array.isArray(v)) {
      for (const x of v) stack.push([x, depth + 1])
    } else {
      for (const k of Object.keys(v)) {
        if (PROTO_KEYS.has(k)) return 'proto_key'
        stack.push([(v as Obj)[k], depth + 1])
      }
    }
  }
  return null
}

/** An entry with its time-of-day keys cut to their date (only ISO times; anything else is left as written). */
export function dated(entry: unknown): unknown {
  if (!isObj(entry)) return entry
  let out: Obj | null = null
  for (const [k, v] of Object.entries(entry)) {
    if (typeof v !== 'string' || !TIME_KEY.test(k)) continue
    const m = ISO_TIME.exec(v)
    if (m) (out ??= { ...entry })[k] = m[1]
  }
  return out ?? entry
}

/** Whether `pattern` matches `entry`: an object by each of its own keys, anything else by deep equality. */
function matches(pattern: unknown, entry: unknown): boolean {
  if (!isObj(pattern)) return isDeepStrictEqual(pattern, entry)
  if (!isObj(entry)) return false
  return Object.keys(pattern).every((k) => Object.hasOwn(entry, k) && isDeepStrictEqual(entry[k], pattern[k]))
}

/**
 * Check the patches on their own (keys, ops, shapes, sizes), before anything is read. Returns every error, up to 20.
 * The depth is checked first, so nothing deeper is ever serialised.
 */
export function checkPatches(patches: SidecarPatch[]): PatchError[] {
  const errors: PatchError[] = []
  const deep = patches.findIndex((p) => shapeError(p?.value) === 'too_deep')
  if (deep >= 0) return [{ index: deep, code: 'too_deep' }]
  if (Buffer.byteLength(JSON.stringify(patches), 'utf8') > PATCHES_MAX_BYTES) return [{ index: 0, code: 'too_large' }]
  // An add and a remove or settle on one key in one turn would not converge on a retry: the add puts back an entry
  // the settle already changed. They go in separate turns.
  const adds = new Set(patches.filter((p) => p?.op === 'add').map((p) => p.key))
  patches.forEach((p, index) => {
    const err = (code: PatchErrorCode): void => {
      if (errors.length < 20) errors.push({ index, code })
    }
    if (!(SIDECAR_OPS as readonly string[]).includes(p?.op)) return err('invalid_op')
    if (p.key === 'pending') return err('use_pending_inputs')
    if (SERVER_OWNED_SIDECAR_KEYS.has(p.key)) return err('SIDECAR_KEY_SERVER_OWNED')
    if (!SIDECAR_KEYS.has(p.key)) return err('SIDECAR_KEY_UNKNOWN')
    if (p.value === undefined) return err('invalid_value')
    const shape = shapeError(p.value)
    if (shape) return err(shape)
    if (Buffer.byteLength(JSON.stringify(p.value), 'utf8') > PATCH_VALUE_MAX_BYTES) return err('too_large')
    if ((p.op === 'remove' || p.op === 'settle') && adds.has(p.key)) return err('mixed_ops_on_key')
    if (p.op === 'set' && DATED_LISTS.has(p.key) && !Array.isArray(p.value)) return err('not_a_list')
    if (p.op === 'remove' && isObj(p.value) && Object.keys(p.value).length === 0) return err('empty_match')
    if (p.op === 'settle') {
      const v = p.value
      if (!isObj(v) || !isObj(v.match) || !isObj(v.set) || Object.keys(v).some((k) => k !== 'match' && k !== 'set')) return err('invalid_value')
      if (Object.keys(v.match).length === 0) return err('empty_match')
    }
  })
  return errors
}

/** Apply checked patches to a copy of the sidecar. Throws `{ errors }` for what can only be found against its content. */
export function applyPatches(sidecar: Obj | null, patches: SidecarPatch[]): PatchOutcome | { errors: PatchError[] } {
  const next: Obj = { ...(sidecar ?? {}) }
  const changed = new Set<string>()
  const alreadyDone: PatchOutcome['alreadyDone'] = []
  const errors: PatchError[] = []
  const listOf = (key: string, index: number): unknown[] | null => {
    const v = next[key]
    if (v === undefined) return []
    if (!Array.isArray(v)) {
      errors.push({ index, code: 'not_a_list' })
      return null
    }
    return v
  }
  patches.forEach((p, index) => {
    if (errors.length >= 20) return
    // Times are cut on what is written (set, add); a remove's pattern is matched as given.
    const value = DATED_LISTS.has(p.key) && (p.op === 'set' || p.op === 'add') ? (Array.isArray(p.value) && p.op === 'set' ? p.value.map(dated) : dated(p.value)) : p.value
    if (p.op === 'set') {
      if (!isDeepStrictEqual(next[p.key], value)) {
        next[p.key] = value
        changed.add(p.key)
      }
      return
    }
    const list = listOf(p.key, index)
    if (!list) return
    if (p.op === 'add') {
      if (!list.some((e) => isDeepStrictEqual(e, value))) {
        next[p.key] = [...list, value]
        changed.add(p.key)
      }
      return
    }
    if (p.op === 'remove') {
      const kept = list.filter((e) => !matches(value, e))
      if (kept.length === list.length) alreadyDone.push({ index, code: 'already_removed' })
      else {
        next[p.key] = kept
        changed.add(p.key)
      }
      return
    }
    // settle
    const { match: rawMatch, set } = p.value as { match: Obj; set: Obj }
    const setValue = DATED_LISTS.has(p.key) ? (dated(set) as Obj) : set
    const match = DATED_LISTS.has(p.key) ? (dated(rawMatch) as Obj) : rawMatch
    const hits = list.map((e, i) => (matches(match, e) ? i : -1)).filter((i) => i >= 0)
    if (hits.length > 1) {
      errors.push({ index, code: 'ambiguous' })
      return
    }
    if (hits.length === 0) {
      // Retried after it landed: an entry matching the match with the settled values over it is the same work, done.
      if (list.some((e) => matches({ ...match, ...setValue }, e))) alreadyDone.push({ index, code: 'already_settled' })
      else errors.push({ index, code: 'no_match' })
      return
    }
    const at = hits[0]!
    const merged = { ...(list[at] as Obj), ...setValue }
    if (isDeepStrictEqual(merged, list[at])) {
      alreadyDone.push({ index, code: 'already_settled' })
      return
    }
    next[p.key] = list.map((e, i) => (i === at ? merged : e))
    changed.add(p.key)
  })
  if (errors.length) return { errors }
  return { sidecar: next, changed: [...changed], alreadyDone }
}

/** The most entries a key's say-back names, and the longest a name or role is shown. */
const SAID_MAX = 3
const SAID_LEN = 48
/** A value as a status word (`not_yet_asked`), never free text. */
const STATUS = /^[a-z][a-z0-9_]{0,31}$/
/** An element as a sidecar entry names it: `<kind>:<id or name>`, or bare. */
const ELEMENT_REF = /^(component|boundary|external_entity|flow|data_item|dataflow):(.+)$/s

const said = (s: string): string => {
  const plain = shownName(s).trim()
  return plain.length > SAID_LEN ? `${plain.slice(0, SAID_LEN - 1)}…` : plain
}
const statusWords = (v: unknown): string => (typeof v === 'string' && STATUS.test(v) ? v.replace(/_/g, ' ') : 'changed')

/** An entry by its element's name and its role: never its other words. */
function entryName(entry: unknown, nameOf: (id: string) => string): string | null {
  if (!isObj(entry)) return null
  const parts: string[] = []
  if (typeof entry.element === 'string') {
    const ref = ELEMENT_REF.exec(entry.element)?.[2] ?? entry.element
    parts.push(said(nameOf(ref)))
  }
  if (typeof entry.role === 'string') parts.push(said(entry.role))
  return parts.filter(Boolean).length ? parts.filter(Boolean).join(', ') : null
}

function listed(sign: string, entries: unknown[], nameOf: (id: string) => string): string {
  const names = entries.map((e) => entryName(e, nameOf)).filter((n): n is string => n !== null)
  const shown = names.slice(0, SAID_MAX).join('; ')
  const more = names.length > SAID_MAX ? `; and ${names.length - SAID_MAX} more` : ''
  return `${sign}${entries.length}${shown ? ` (${shown}${more})` : ''}`
}

/**
 * What the turn's sidecar ops changed, key by key, by names, roles and status words only: an `always_ask` item with
 * its new status, a list's entries added, removed or changed by their element's name and role, a status-word value
 * as it now is. Any other value is named by its key alone, so none of the person's words are said back.
 */
export function sidecarSaid(before: Obj | null, after: Obj, changed: string[], nameOf: (id: string) => string): string[] {
  return changed.map((key) => {
    const was = before?.[key]
    const now = after[key]
    if (key === 'always_ask' && isObj(now)) {
      const old = isObj(was) ? was : {}
      const items = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((k) => !isDeepStrictEqual(old[k], now[k]))
      const shown = items.slice(0, SAID_MAX).map((k) => `${said(k)} → ${Object.hasOwn(now, k) ? statusWords(now[k]) : 'removed'}`)
      return `${key}: ${shown.join(', ')}${items.length > SAID_MAX ? ` and ${items.length - SAID_MAX} more` : ''}`
    }
    if (Array.isArray(now)) {
      const old = Array.isArray(was) ? was : []
      const parts: string[] = []
      if (old.length === now.length) {
        const diff = now.filter((e, i) => !isDeepStrictEqual(e, old[i]))
        if (diff.length) parts.push(listed('~', diff, nameOf))
      } else {
        const added = now.filter((e) => !old.some((o) => isDeepStrictEqual(o, e)))
        const gone = old.filter((o) => !now.some((e) => isDeepStrictEqual(o, e)))
        if (added.length) parts.push(listed('+', added, nameOf))
        if (gone.length) parts.push(listed('−', gone, nameOf))
      }
      return parts.length ? `${key}: ${parts.join(', ')}` : key
    }
    if (typeof now === 'number' || typeof now === 'boolean' || (typeof now === 'string' && STATUS.test(now))) return `${key} → ${String(now)}`
    return key
  })
}
