/**
 * A data item's class fields from the weakest copy: a field holds only when it holds on every place the item is kept
 * and every flow it travels on, and only from a placement the person confirmed complete.
 *
 * A place holds a field when the fill gives every class field of the place that a fact of the field's kind answers
 * (its concept rows) `true` from one fact right now (its value in the record, unedited), and that fact's words
 * literally answer the data field. So an editor edit on the place, a "no" or a "don't know" answered there, a decline,
 * a conflict, a second fact, a demotion or a retraction each stop the place holding it, as they stop the fill. A place
 * whose class has no such field, a field reached by no place, by a place not holding it, or by a place the server
 * can't judge (a boundary, an outside party keeping the item) stays not assessed: never secure by default.
 */
import { factCovers } from '../coverage-table/types.js'
import { DATA_CLASSES } from '../coverage-table/data-classes.js'
import type { InterviewRecord } from '../record/schema.js'
import { classKey } from '../../utils/class-key.js'
import type { ConceptRow } from '../coverage-table/concept-rows.js'
import type { FactKind } from '../record/schema.js'
import type { Fill } from './fill.js'
import type { DataCarrier, FactModel } from './model-view.js'
import { fieldAt as at, fold } from '../util.js'


/** A carrier as a placement records it (`PLACE`): a component with its type, a boundary, a flow with its ends. */
function placeOf(model: FactModel, c: DataCarrier): string | null {
  if (c.kind === 'component') return c.type ? `component:${c.id}:${c.type}` : null
  if (c.kind === 'boundary') return `boundary:${c.id}`
  const f = model.flows.get(c.id)
  return f ? `flow:${f.id}:${f.source}:${f.target}` : null
}

/** A data item's places now, sorted; null when the model can't be read exactly. */
export function placesOf(model: FactModel, itemId: string): string[] | null {
  if (model.unreadable) return null
  const out = new Set<string>()
  for (const c of model.carriers.get(itemId) ?? []) {
    const p = placeOf(model, c)
    if (p === null) return null
    out.add(p)
  }
  return [...out].sort()
}

/** Whether two place lists are the same set, compared as the record compares ids. */
function samePlaces(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const other = new Set(b.map(fold))
  return a.every((x) => other.has(fold(x)))
}

/** The record's placement for an item, by its id compared case-folded. */
const placementOf = (record: InterviewRecord, itemId: string) =>
  Object.entries(record.placements ?? {}).find(([k]) => fold(k) === fold(itemId))

/**
 * The placements that no longer stand: an item gone, or its places now differ from those confirmed. They are dropped
 * from the record, and the weakest copy then fills nothing for them.
 */
export function resetPlacements(record: InterviewRecord, model: FactModel): { record: InterviewRecord; reset: string[] } {
  const entries = Object.entries(record.placements ?? {})
  // A model that can't be read exactly tells nothing of the places: the placements wait for one that can.
  if (!entries.length || model.unreadable) return { record, reset: [] }
  const kept: Record<string, { places: string[] }> = {}
  const reset: string[] = []
  for (const [item, p] of entries) {
    const id = [...model.dataItems.keys()].find((k) => fold(k) === fold(item))
    const now = id ? placesOf(model, id) : null
    if (id && now && samePlaces(now, p.places)) kept[item] = p
    else reset.push(item)
  }
  if (!reset.length) return { record, reset }
  const next: InterviewRecord = { ...record }
  if (Object.keys(kept).length) next.placements = kept
  else delete next.placements
  return { record: next, reset }
}

/**
 * Why a placement can't be confirmed, or null. The person is shown where the item is kept or reaches: its parts and
 * boundaries, which must be its places of those kinds now. The flows it travels on between them are the model's,
 * confirmed in the read-backs: a flow named in `shown` is passed over, and the placement records them all (`placesOf`),
 * so a change in them later resets it. `added` and `gone` say what differs from what was shown, by id.
 */
export function placementRefusal(
  model: FactModel,
  itemId: string,
  shown: readonly string[],
): { code: 'unknown_data_item' | 'no_places' | 'placement_changed'; added?: string[]; gone?: string[] } | null {
  if (!model.dataItems.has(itemId)) return { code: 'unknown_data_item' }
  const now = placesOf(model, itemId)
  const kept = (now ?? []).filter((p) => !p.startsWith('flow:')).map((p) => p.split(':')[1]!)
  if (!now || !kept.length) return { code: 'no_places' }
  const flows = new Set([...model.flows.keys()].map(fold))
  const named = new Set(shown.map(fold))
  const keptFolded = new Set(kept.map(fold))
  const added = kept.filter((id) => !named.has(fold(id)))
  const gone = shown.filter((id) => !flows.has(fold(id)) && !keptFolded.has(fold(id)))
  return added.length || gone.length ? { code: 'placement_changed', ...(added.length ? { added } : {}), ...(gone.length ? { gone } : {}) } : null
}

/** How many places a placement's person was shown: the parts and boundaries among the item's places. */
export const keptPlaces = (places: readonly string[]): number => places.filter((p) => !p.startsWith('flow:')).length

/**
 * The weakest copy's values now, by data item and field. `record` is the record after this turn's or read's fill, so a
 * place's value is the fill's own only while nothing outranks it.
 */
export function computeWeakest(
  record: InterviewRecord, model: FactModel, fills: ReadonlyMap<string, Fill>,
  /** Filled in with each confirmed item's first place that doesn't hold a field: where its weakest copy is. */
  weakestAt?: Map<string, string>,
  rowsOf: (elementId: string) => readonly ConceptRow[] = () => [],
  /** The fields an item's class declares, by class id, where the class cache holds it: a row counts only while declared */
  fieldsOf: (classId: string) => readonly string[] | undefined = () => undefined,
): Map<string, Fill> {
  const out = new Map<string, Fill>()
  const facts = new Map((record.facts ?? []).map((f) => [f.id, f]))
  const valueAt = (el: string, key: string) => Object.entries(record.values).find(([k]) => fold(k) === fold(el))?.[1]?.[key]

  /**
   * The fact a place holds a kind from now: the one fact whose fill gives every class field of that kind on the place
   * its secure value (`true`, or a class's choice), still the record's value there, unedited. None when the place's
   * class has no such field.
   */
  const holdingFact = (placeId: string, kind: FactKind) => {
    const rows = rowsOf(placeId).filter((r) => r.fact?.kind === kind)
    if (!rows.length) return undefined
    const sources = new Set<string>()
    for (const { field: key, yes_value: yes } of rows) {
      const fill = fills.get(at(placeId, key))
      if (!fill || fill.basis !== 'fact' || fill.value !== yes) return undefined
      const v = valueAt(placeId, key)
      if (!v || v.basis !== 'fact' || v.source !== fill.source || v.value !== yes || v.edited || v.quarantined) return undefined
      sources.add(fill.source)
    }
    return sources.size === 1 ? facts.get([...sources][0]!.slice('fact:'.length)) : undefined
  }

  for (const [itemId, item] of model.dataItems) {
    const placement = placementOf(record, itemId)
    const now = placesOf(model, itemId)
    if (!placement || !now || !samePlaces(now, placement[1].places)) continue
    const key = classKey(item.classData)
    // A field the item's class no longer asks fills nothing: a stored copy's protection is then the holding's.
    const declared = item.classData?.id ? fieldsOf(item.classData.id) : undefined
    const entries = (key ? DATA_CLASSES[key] : undefined)?.filter((e) => !declared || declared.includes(e.field))
    if (!entries?.length) continue
    const carriers = model.carriers.get(itemId) ?? []
    const stores = carriers.filter((c) => c.kind === 'component' && c.type === 'STORE').map((c) => c.id)
    const flows = carriers.filter((c) => c.kind === 'flow').map((c) => c.id)
    // Kept somewhere the server can't judge: a boundary, an outside party.
    const unjudged = carriers.some((c) => c.kind === 'boundary' || (c.kind === 'component' && c.type === 'EXTERNAL_ENTITY'))

    for (const entry of entries) {
      if (entry.aggregate === 'stores' ? unjudged || !stores.length : !flows.length) continue
      const places = entry.aggregate === 'stores' ? stores : flows
      const missing = places.find((p) => {
        const fact = holdingFact(p, entry.fact.kind)
        return !fact || !factCovers(entry, fact)
      })
      if (missing !== undefined) {
        if (!weakestAt?.has(itemId)) weakestAt?.set(itemId, missing)
        continue
      }
      out.set(at(itemId, entry.field), { elementId: itemId, kind: 'data_item', key: entry.field, value: true, basis: 'weakest_copy', source: 'weakest_copy' })
    }
  }
  return out
}
