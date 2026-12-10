/**
 * The server's clears, as a save sends them. A clear is a value the server wrote and later cleared: the attribute file
 * holds null there, and the record keeps the hash of the value it held. A null removes only the stored key it names,
 * and the platform stores a list or an object answer under flat keys (`tags[0]`, `cfg.min`), sometimes whole as well.
 * So before the push the save reads the element's live answers: while they still hold the value the server wrote, it
 * sends an explicit null for each stored key of that field, and nothing else; when they hold anything else (an editor
 * changed it), it leaves the field out, so the platform keeps its value. After the push it reads them again: a field
 * still holding anything did not land. Only a verified record's clears are sent, and only in the push's own copy of
 * the payload: the files are never touched.
 */
import { DtUtils, type SplitModel } from '@dethernety/dt-core'
import type { InterviewRecord } from '../record/schema.js'
import type { Integrity } from '../record/transaction.js'
import { CLEARED_BASIS } from '../turn/clears.js'
import { hashOf, HEX64 } from '../util.js'

/** A cleared value the save may send: the element, the field, and the hash of the value the server wrote there. */
export interface PendingClear {
  elementId: string
  field: string
  was: string
}

const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/** The record's clears, from a verified record only: an unverified one's values are not the server's to send. */
export function pendingClears(record: InterviewRecord, integrity: Integrity): PendingClear[] {
  if (integrity !== 'verified') return []
  const out: PendingClear[] = []
  for (const [elementId, fields] of Object.entries(record.values)) {
    for (const [field, v] of Object.entries(fields)) {
      if (v.basis !== CLEARED_BASIS || v.written_by_server !== true || v.value !== null || v.quarantined || v.edited) continue
      if (typeof v.was_sha256 !== 'string' || !HEX64.test(v.was_sha256) || !FIELD.test(field)) continue
      out.push({ elementId, field, was: v.was_sha256 })
    }
  }
  return out.sort((a, b) => (a.elementId === b.elementId ? (a.field < b.field ? -1 : 1) : a.elementId < b.elementId ? -1 : 1))
}

/** Whether a stored flat key is the field's: the field itself, or a key under it. Never a sibling sharing a prefix. */
export function underField(flatKey: string, field: string): boolean {
  return flatKey === field || (flatKey.startsWith(field) && (flatKey[field.length] === '.' || flatKey[field.length] === '['))
}

/** The stored keys of a field, in a live answer set. */
export function storedKeys(live: Record<string, unknown>, field: string): string[] {
  return Object.keys(live).filter((k) => underField(k, field) && live[k] !== null && live[k] !== undefined).sort()
}

/** The field's value as the record hashes it: the live answers unflattened, that field taken. */
export function liveHash(live: Record<string, unknown>, field: string): string | null {
  const keys = storedKeys(live, field)
  if (keys.length === 0) return null
  const value = (DtUtils.unflattenProperties(Object.fromEntries(keys.map((k) => [k, live[k]]))) as Record<string, unknown>)[field]
  return hashOf(value ?? null)
}

const GROUPS = ['components', 'boundaries', 'dataFlows', 'dataItems'] as const
type Entry = { classData?: { id?: string } | null; attributes?: Record<string, unknown> }

/** The payload's attribute entry for an element, with its class: null when the push sends no answers for it. */
export function payloadEntry(split: SplitModel, elementId: string): { entry: Entry; classId: string } | null {
  for (const g of GROUPS) {
    const bag = (split.attributes as unknown as Record<string, Record<string, Entry> | undefined>)[g]
    const entry = bag && Object.hasOwn(bag, elementId) ? bag[elementId] : undefined
    if (!entry || typeof entry !== 'object' || !entry.attributes || typeof entry.attributes !== 'object') continue
    const classId = entry.classData?.id ?? classOf(split, g, elementId)
    return classId ? { entry, classId } : null
  }
  return null
}

function classOf(split: SplitModel, group: (typeof GROUPS)[number], id: string): string | undefined {
  if (group === 'dataFlows') return split.dataFlows.find((f) => f.id === id)?.classData?.id ?? undefined
  if (group === 'dataItems') return split.dataItems.find((d) => d.id === id)?.classData?.id ?? undefined
  return undefined
}

export type ClearDecision = 'send' | 'conflict' | 'nothing_there' | 'stale'

/**
 * Decide one clear against the element's live answers (null: they could not be read), and set the payload to match:
 * `send` puts an explicit null on each stored key of the field (the field's own null too, when it is stored whole or
 * not at all); `conflict` leaves the field out; `nothing_there` keeps the file's null, which removes nothing; `stale`
 * (the file holds a value there again) leaves the payload as it is.
 */
export function decideClear(entry: Entry, clear: PendingClear, live: Record<string, unknown> | null): ClearDecision {
  const attributes = entry.attributes as Record<string, unknown>
  // The file holds a value again since the clear: that value is what goes, and the clear no longer stands.
  if (!Object.hasOwn(attributes, clear.field) || attributes[clear.field] !== null) return 'stale'
  if (live === null) {
    delete attributes[clear.field]
    return 'conflict'
  }
  const hash = liveHash(live, clear.field)
  if (hash === null) return 'nothing_there'
  if (hash !== clear.was) {
    delete attributes[clear.field]
    return 'conflict'
  }
  delete attributes[clear.field]
  for (const key of storedKeys(live, clear.field)) {
    Object.defineProperty(attributes, key, { value: null, enumerable: true, writable: true, configurable: true })
  }
  return 'send'
}
