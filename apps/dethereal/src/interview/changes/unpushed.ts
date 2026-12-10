/**
 * The sidecar's `unpushed`: every change not yet on the platform, now written by the server. The entries keep the
 * shape the workflow already reads (its re-apply after a refused save matches them by element and field class):
 * - `{ element: "<kind>:<id>", class }`, the field class one of `properties`, `structure`, `layout`, `attributes`,
 *   `asset_context`;
 * - `{ element, all: true }`: every field class of the element (a compact entry, never fewer classes than it stands
 *   for);
 * - `{ element, removed: true }`;
 * - `"model:"`, for the model's own description and the scope keys the platform holds.
 *
 * A re-apply asks `coversClass`, so a compact entry re-applies everything a class entry would have.
 */
import { ELEMENT_ID } from './ops.js'

export const FIELD_CLASSES = ['properties', 'structure', 'layout', 'attributes', 'asset_context'] as const
export type FieldClass = (typeof FIELD_CLASSES)[number]
export const ELEMENT_KINDS = ['component', 'boundary', 'flow', 'data_item'] as const
export type ElementKind = (typeof ELEMENT_KINDS)[number]

export const MODEL_ENTRY = 'model:'
export type UnpushedEntry =
  | typeof MODEL_ENTRY
  | { element: string; class: FieldClass }
  | { element: string; all: true }
  | { element: string; removed: true }

export const elementKey = (kind: ElementKind, id: string): string => `${kind}:${id}`

const KEY = new RegExp(`^(${ELEMENT_KINDS.join('|')}):${ELEMENT_ID.source.slice(1)}`)
/** The list's share of the sidecar (1 MiB): past it, an element's class entries become one `all` entry. */
export const UNPUSHED_BUDGET = 600 * 1024

/** One entry as read, or null when it is not one the server writes. */
function checked(e: unknown): UnpushedEntry | null {
  if (e === MODEL_ENTRY) return MODEL_ENTRY
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null
  const o = e as Record<string, unknown>
  if (typeof o.element !== 'string' || !KEY.test(o.element)) return null
  const keys = Object.keys(o).sort().join(',')
  if (keys === 'class,element' && typeof o.class === 'string' && (FIELD_CLASSES as readonly string[]).includes(o.class)) {
    return { element: o.element, class: o.class as FieldClass }
  }
  if (keys === 'all,element' && o.all === true) return { element: o.element, all: true }
  if (keys === 'element,removed' && o.removed === true) return { element: o.element, removed: true }
  return null
}

/** The list's well-formed entries, in order (anything else is dropped). */
export function readUnpushed(entries: unknown): UnpushedEntry[] {
  return Array.isArray(entries) ? entries.map(checked).filter((e): e is UnpushedEntry => e !== null) : []
}

/** The ids the list names as removed (`{ element: "<kind>:<id>", removed: true }`). */
export function removedIds(entries: unknown): string[] {
  return readUnpushed(entries).flatMap((e) => (typeof e !== 'string' && 'removed' in e ? [e.element.slice(e.element.indexOf(':') + 1)] : []))
}

/** The list with its elements' ids moved; an entry not of the server's shape passes as it is. */
export function remapUnpushed(entries: unknown, moves: ReadonlyMap<string, string>): unknown {
  if (!Array.isArray(entries) || moves.size === 0) return entries
  return entries.map((e) => {
    if (!e || typeof e !== 'object' || typeof (e as { element?: unknown }).element !== 'string') return e
    const element = (e as { element: string }).element
    const at = element.indexOf(':')
    const to = moves.get(element.slice(at + 1))
    return to ? { ...(e as object), element: `${element.slice(0, at)}:${to}` } : e
  })
}

const entryKey = (e: UnpushedEntry): string =>
  typeof e === 'string' ? e : 'removed' in e ? `${e.element} removed` : 'all' in e ? `${e.element} all` : `${e.element} ${e.class}`

/**
 * Sorted by their text, deduplicated: the same list for the same changes, whatever order they came in. An element's
 * `all` entry stands for its class entries, which are dropped.
 */
export function normaliseUnpushed(entries: Iterable<UnpushedEntry>): UnpushedEntry[] {
  const list = [...entries]
  const whole = new Set(list.flatMap((e) => (typeof e !== 'string' && 'all' in e ? [e.element] : [])))
  const byKey = new Map<string, UnpushedEntry>()
  for (const e of list) if (typeof e === 'string' || !('class' in e) || !whole.has(e.element)) byKey.set(entryKey(e), e)
  return [...byKey.keys()].sort().map((k) => byKey.get(k)!)
}

/** Whether the list says the element's field class is not on the platform yet. */
export function coversClass(entries: readonly UnpushedEntry[], element: string, cls: FieldClass): boolean {
  return entries.some((e) => typeof e !== 'string' && e.element === element && (('all' in e && e.all) || ('class' in e && e.class === cls)))
}

/**
 * The list before this set, as the server may act on it: the trusted list when every entry is well formed; otherwise
 * (untrusted, or malformed) everything local counts as unpushed: every element as a whole, and the model's own. Never
 * a bare `'all'`, which earlier readers don't know.
 */
export function baseUnpushed(trusted: boolean, current: unknown, everyElement: Iterable<{ kind: ElementKind; id: string }>): UnpushedEntry[] {
  if (trusted && Array.isArray(current)) {
    const parsed = current.map(checked)
    if (parsed.every((e): e is UnpushedEntry => e !== null)) return parsed
  }
  if (trusted && current === undefined) return []
  const all: UnpushedEntry[] = [MODEL_ENTRY]
  for (const { kind, id } of everyElement) if (ELEMENT_ID.test(id)) all.push({ element: elementKey(kind, id), all: true })
  // Removals already listed stay: an element gone from the files can't be listed as a whole.
  if (Array.isArray(current)) for (const e of current.map(checked)) if (e && typeof e !== 'string' && 'removed' in e) all.push(e)
  return all
}

/**
 * The list kept within its share of the sidecar: when it would pass the budget, each element's class entries become
 * one `all` entry (never fewer classes than it had; its removals and the model's own stay).
 */
export function fitUnpushed(entries: UnpushedEntry[]): UnpushedEntry[] {
  if (Buffer.byteLength(JSON.stringify(entries, null, 2)) <= UNPUSHED_BUDGET) return entries
  return normaliseUnpushed(entries.map((e): UnpushedEntry => (typeof e !== 'string' && 'class' in e ? { element: e.element, all: true } : e)))
}
