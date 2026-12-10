/**
 * The interview's sidecar, `.dethereal/interview.json`: the conversation's state, with the keys the interview has
 * always had (`SIDECAR_KEYS`), so the counts and older sidecars keep working. The agent writes it once, at set-up;
 * after that the server is its writer:
 * - a patch from the agent may set only known keys, and never a key the server owns (`unpushed`, `platform_ids`,
 *   `asked`);
 * - the server sets those itself. `asked` is kept deduplicated and sorted, with no time in it; a declined field's
 *   `asked` keeps the date only.
 *
 * The server-owned keys are trusted only when the record verifies and the sidecar is as the server wrote it.
 * Otherwise the turn rebuilds them from the model files: `unpushed` as "everything local" (the next save pushes it
 * all, which is idempotent), `platform_ids` only where the id is still current.
 */
import { FLOOR_KEYS } from '../../utils/gates.js'
import { BAD_CHAR, ELEMENT_KEY_MAX, ID64, ISO_TIME, isObj, type Obj } from '../util.js'

export const SIDECAR_REL = '.dethereal/interview.json'
export const SIDECAR_MAX_BYTES = 1024 * 1024
export const SERVER_OWNED_SIDECAR_KEYS: ReadonlySet<string> = new Set(['unpushed', 'platform_ids', 'asked'])

export type SidecarErrorCode = 'SIDECAR_KEY_UNKNOWN' | 'SIDECAR_INVALID' | 'SIDECAR_TOO_LARGE'

/** A refused sidecar write, by its code. */
export class SidecarError extends Error {
  constructor(readonly code: SidecarErrorCode) {
    super(code.toLowerCase().replaceAll('_', ' '))
    this.name = 'SidecarError'
  }
}

/** An `asked` entry: one element and one field, and nothing that dates it. */
export interface AskedEntry {
  element: string
  field: string
  [key: string]: unknown
}

/**
 * `asked`, deduplicated by (element, field) and sorted by it, the order the record's answers use. Every entry is
 * rebuilt in its one shape, `{ element, field, question?: { id, part } }`: the element's key (at most 512 characters,
 * no control or format character), a floor key, and the question's id and part when they are well formed. Anything
 * else an entry held (a time, any other key) is dropped, and an entry naming no element and floor key is dropped, so
 * an older or edited sidecar never fails a write and nothing else reaches a list the server vouches for. The later of
 * two entries for one field wins.
 */
export function normaliseAsked(entries: unknown): AskedEntry[] {
  if (!Array.isArray(entries)) return []
  const byKey = new Map<string, AskedEntry>()
  for (const e of entries) {
    if (!isObj(e) || typeof e.element !== 'string' || !e.element || e.element.length > ELEMENT_KEY_MAX || BAD_CHAR.test(e.element)) continue
    if (typeof e.field !== 'string' || !Object.hasOwn(FLOOR_KEYS, e.field)) continue
    const q = isObj(e.question) ? e.question : null
    const question = q ? {
      id: typeof q.id === 'string' && ID64.test(q.id) ? q.id : null,
      part: typeof q.part === 'string' && q.part.length <= 64 && !BAD_CHAR.test(q.part) ? q.part : null,
    } : null
    byKey.set(`${e.element}\u0000${e.field}`, { element: e.element, field: e.field, ...(question ? { question } : {}) })
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, e]) => e)
}

/** `declined` with each entry's `asked` time cut to its date. Anything else is kept as written. */
function datedDeclined(v: unknown): unknown {
  if (!Array.isArray(v)) return v
  return v.map((e) => {
    if (!isObj(e) || typeof e.asked !== 'string') return e
    const m = ISO_TIME.exec(e.asked)
    return m ? { ...e, asked: m[1] } : e
  })
}

/**
 * Apply an agent's patch: its top-level keys replace the sidecar's, every other key is kept. Its keys were checked
 * where the patch was made (the turn's `checkPatches`): known, none the server owns.
 */
export function applySidecarPatch(current: Obj | null, patch: Obj): Obj {
  const next: Obj = { ...(current ?? {}), ...patch }
  if ('declined' in patch) next.declined = datedDeclined(patch.declined)
  return next
}

/** What the server itself sets. */
export interface ServerSidecarKeys {
  unpushed?: unknown
  platform_ids?: unknown
  asked?: unknown
}

/** Set the server-owned keys; `asked` is normalised. */
export function applyServerKeys(current: Obj, server: ServerSidecarKeys): Obj {
  const next = { ...current }
  for (const [k, v] of Object.entries(server)) {
    if (!SERVER_OWNED_SIDECAR_KEYS.has(k)) throw new SidecarError('SIDECAR_KEY_UNKNOWN')
    if (v === undefined) continue
    next[k] = k === 'asked' ? normaliseAsked(v) : v
  }
  return next
}

/** The sidecar's bytes, as the server writes them. */
export function serializeSidecar(sidecar: Obj): string {
  const out = `${JSON.stringify(sidecar, null, 2)}\n`
  if (Buffer.byteLength(out, 'utf8') > SIDECAR_MAX_BYTES) throw new SidecarError('SIDECAR_TOO_LARGE')
  return out
}
