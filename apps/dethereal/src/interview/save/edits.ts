/**
 * The edits a save saw on the platform: changes made there between the save's check and its re-export, other than the
 * save's own writes. Two comparisons, both of platform prints where the field may be normalised:
 * - an element outside the save's change set: its print at the check against its print in the export (both exports);
 * - an element the save wrote: only its answers (the payload's, nulls left out as the platform drops them), its name
 *   and its parent, against the export's: the fields a payload and an export are known to print alike.
 * A change of position alone is not an edit here. With no print from the check (an import, a replay), what changed is
 * not known: `'unknown'`, never 0.
 */
import type { SplitModel } from '@dethernety/dt-core'
import { fingerprintSplitModel, MODEL_PUSH_FIELDS, platformChanges, sentAttributePrints, type FieldClass, type PlatformPrints } from '../../utils/platform-baseline.js'
import { ELEMENT_ID } from '../changes/ops.js'

export const MAX_EDIT_ITEMS = 500

export type EditsSeen = { count: number; items: Array<{ id: string; fields: FieldClass[] }> } | 'unknown'

/** A payload's attribute bags with each null answer left out (the platform holds no key for it). */
export function withoutNulls(attributes: SplitModel['attributes']): SplitModel['attributes'] {
  const out: Record<string, Record<string, unknown>> = {}
  for (const [group, bag] of Object.entries((attributes ?? {}) as Record<string, Record<string, unknown> | undefined>)) {
    out[group] = {}
    for (const [id, entry] of Object.entries(bag ?? {})) {
      const e = entry as { attributes?: Record<string, unknown> } | null
      out[group]![id] = e && e.attributes ? { ...e, attributes: Object.fromEntries(Object.entries(e.attributes).filter(([, v]) => v !== null)) } : e
    }
  }
  return out as unknown as SplitModel['attributes']
}

/**
 * The edits seen. `before`: the platform's prints at the check; `after`: the export's; `sent`: the payload as pushed,
 * its ids already the platform's; `changeSet`: the platform ids of the elements the save wrote.
 */
export function editsSeen(
  before: PlatformPrints | null | undefined,
  after: PlatformPrints,
  sent: SplitModel,
  changeSet: ReadonlySet<string>,
  /** Elements with a clear in flight: their answers differ from the payload's by design. */
  skipAnswers: ReadonlySet<string> = new Set(),
  /** `sent`'s prints, when the caller has them already. */
  sentPrints: PlatformPrints = fingerprintSplitModel(sent),
): EditsSeen {
  if (!before) return 'unknown'
  const found = new Map<string, Set<FieldClass>>()
  const add = (id: string, fields: readonly FieldClass[]) => {
    const set = found.get(id) ?? new Set<FieldClass>()
    for (const f of fields) set.add(f)
    found.set(id, set)
  }
  const outside = new Set([...Object.keys(before), ...Object.keys(after)].filter((id) => !changeSet.has(id)))
  for (const c of platformChanges('verified', before, after, { includeAdded: true, scope: { fields: MODEL_PUSH_FIELDS, ids: outside } })) {
    const fields = (c.fields ?? []).filter((f) => f !== 'layout')
    if (c.change === 'modified' && fields.length === 0) continue
    add(c.id, fields)
  }
  const sentAnswers = sentAttributePrints(withoutNulls(sent.attributes) as never)
  const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
  for (const id of changeSet) {
    const a = own(after, id) ? after[id] : undefined
    const s = own(sentPrints, id) ? sentPrints[id] : undefined
    if (!a) {
      // Written by the save, gone from the platform since (the save's own deletions are not in the payload).
      if (s) add(id, [])
      continue
    }
    if (!s) {
      // The save deleted it, yet the platform has it: a person kept or made it again.
      add(id, [])
      continue
    }
    const fields: FieldClass[] = []
    if (s.n !== a.n) fields.push('properties')
    if (s.f.structure !== undefined && s.f.structure !== a.f.structure) fields.push('structure')
    // The model's scope, as pushed against as held.
    if (id === '@model' && s.f.asset_context !== a.f.asset_context) fields.push('asset_context')
    for (const f of ['attributes', 'item_attributes'] as const) {
      if (skipAnswers.has(id)) continue
      const sentPrint = own(sentAnswers, id) ? sentAnswers[id]?.[f] : undefined
      if (sentPrint !== undefined && a.f[f] !== undefined && sentPrint !== a.f[f]) fields.push(f)
    }
    if (fields.length) add(id, fields)
  }
  const items = [...found]
    .filter(([id]) => id === '@model' || ELEMENT_ID.test(id))
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([id, fields]) => ({ id, fields: [...fields].sort() }))
  // Every one, for the baseline; the outcome lists the first `MAX_EDIT_ITEMS`.
  return { count: found.size, items }
}
