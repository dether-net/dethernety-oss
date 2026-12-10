/**
 * Element ids in the record across a push: before the first push the record holds the local ids the agent gave;
 * after it, the platform's. The remap re-keys every place an element or flow id appears; the translation lets a turn
 * that still names a pre-push id land on the element it meant.
 */
import { settleFact, sortRecord, type Fact, type InterviewRecord, type RecordValue } from './schema.js'
import { hashOf, holds } from '../util.js'

export class RemapError extends Error {
  readonly code = 'remap_collision'
  constructor() {
    super('remap collision: two local ids map to one platform id')
    this.name = 'RemapError'
  }
}

/**
 * Re-key the record for a push's id mapping (local → platform). Pure and idempotent.
 * - Every element and flow id is mapped: the `ids` list (an entry is added for a mapped id it lacks), the keys of
 *   `values`, every element a fact holds (its place, its named parts, the confirmed, shown, excepted and
 *   likely-different ones) and a group's elements.
 * - An id the mapping does not name is kept.
 * - Where a mapped id meets entries already under its platform id (a turn wrote them after the push, before this
 *   remap), the two are merged and the entry already under the platform id wins; within a fact, an element in two of
 *   its lists keeps the one that states the most difference (`settleFact`).
 * - Two different ids the record holds mapping to one platform id refuse the remap (RemapError): nothing changes.
 */
export function remapRecord(record: InterviewRecord, mapping: ReadonlyMap<string, string>): InterviewRecord {
  const held = heldIds(record)
  // Platform ids already given to an id that is not moving are taken.
  const target = new Map<string, string>()
  for (const e of record.ids) if (e.platform !== undefined && (mapping.get(e.local) ?? e.local) === e.local) target.set(e.platform.toLowerCase(), e.local)
  for (const [from, to] of mapping) {
    if (from === to || !held.has(from)) continue
    const other = target.get(to.toLowerCase())
    if (other !== undefined && other !== from) throw new RemapError()
    target.set(to.toLowerCase(), from)
  }
  const map = (id: string) => mapping.get(id) ?? id
  const moves = (id: string) => map(id) !== id

  // ids: each local id keeps one entry; a mapped id gets its platform id.
  const ids = new Map(record.ids.map((e) => [e.local, { ...e }]))
  for (const [from, to] of mapping) {
    if (from === to || !held.has(from)) continue
    const entry = ids.get(from)
    if (entry) entry.platform = to
    else if (![...ids.values()].some((e) => e.platform === to)) ids.set(from, { local: from, platform: to })
  }

  // Values: fields already under the platform id win.
  const values: Record<string, Record<string, RecordValue>> = {}
  for (const [el, fields] of Object.entries(record.values)) if (!moves(el)) values[el] = { ...fields }
  for (const [el, fields] of Object.entries(record.values)) if (moves(el)) values[map(el)] = { ...fields, ...(values[map(el)] ?? {}) }

  // Facts and groups: the entries already under the platform id first, so they win.
  const mapAll = (xs: readonly string[]) => [...xs.filter((x) => !moves(x)), ...xs.filter(moves).map(map)]
  const mapEntries = <T extends { elementId: string }>(xs: readonly T[]) => [...xs.filter((x) => !moves(x.elementId)), ...xs.filter((x) => moves(x.elementId)).map((x) => ({ ...x, elementId: map(x.elementId) }))]
  const facts = record.facts?.map((f): Fact => settleFact({
    ...f,
    ...(f.enforcing_place !== undefined ? { enforcing_place: map(f.enforcing_place) } : {}),
    ...(f.elements ? { elements: [...new Map(mapAll(f.elements).map((e) => [e.toLowerCase(), e])).values()] } : {}),
    confirmed: mapEntries(f.confirmed),
    shown: mapAll(f.shown),
    exceptions: mapEntries(f.exceptions),
    likely_different: mapAll(f.likely_different),
    ...(f.controls ? { controls: f.controls.map((c) => ({
      ...c,
      supports: [...new Map(mapAll(c.supports).map((e) => [e.toLowerCase(), e])).values()],
      ...(c.attached ? { attached: [...new Map(mapAll(c.attached).map((e) => [e.toLowerCase(), e])).values()] } : {}),
      ...(c.controlId !== undefined ? { controlId: map(c.controlId) } : {}),
    })) } : {}),
  }))
  const groups = record.groups?.map((g) => ({ ...g, elements: [...new Map(mapAll(g.elements).map((e) => [e.toLowerCase(), e])).values()] }))
  // Answers: one per element and field, the one already under the platform id kept.
  const answers = record.answers
    ? [...new Map(mapEntries(record.answers).reverse().map((a) => [`${a.elementId.toLowerCase()}\u0000${a.field}`, a])).values()]
    : undefined
  // A placement: its item's key and every id its places name, so a push never unsettles one.
  const placements = record.placements
    ? Object.fromEntries(Object.entries(record.placements).map(([item, p]) => [map(item), { places: p.places.map((place) => mapPlace(place, map)) }]))
    : undefined

  return sortRecord({
    ...record,
    ids: [...ids.values()],
    values,
    ...(facts ? { facts } : {}),
    ...(groups ? { groups } : {}),
    ...(answers ? { answers } : {}),
    ...(placements ? { placements } : {}),
  })
}

/** A placement's place with the ids it names mapped: a component's id, a boundary's, a flow's and its ends'. */
function mapPlace(place: string, map: (id: string) => string): string {
  const [kind, ...rest] = place.split(':')
  if (kind === 'component') return `component:${map(rest[0]!)}:${rest[1]}`
  if (kind === 'boundary') return `boundary:${map(rest[0]!)}`
  return `flow:${rest.map(map).join(':')}`
}

/** Every element and flow id the record holds. */
function heldIds(r: InterviewRecord): Set<string> {
  const out = new Set<string>()
  for (const e of r.ids) out.add(e.local)
  for (const el of Object.keys(r.values)) out.add(el)
  for (const f of r.facts ?? []) {
    if (f.enforcing_place !== undefined) out.add(f.enforcing_place)
    for (const x of [...f.confirmed.map((c) => c.elementId), ...f.shown, ...f.exceptions.map((e) => e.elementId), ...f.likely_different, ...(f.elements ?? [])]) out.add(x)
    for (const c of f.controls ?? []) {
      for (const x of [...c.supports, ...(c.attached ?? [])]) out.add(x)
      if (c.controlId !== undefined) out.add(c.controlId)
    }
  }
  for (const g of r.groups ?? []) for (const x of g.elements) out.add(x)
  for (const a of r.answers ?? []) out.add(a.elementId)
  for (const [item, p] of Object.entries(r.placements ?? {})) {
    out.add(item)
    for (const place of p.places) for (const x of place.split(':').slice(1)) if (x !== 'PROCESS' && x !== 'STORE' && x !== 'EXTERNAL_ENTITY') out.add(x)
  }
  return out
}

/**
 * The id a turn's element id stands for now: itself when the model holds it; the platform id it was given when it is
 * a pre-push local id and that platform id is current; otherwise null (unknown). `currentIds` is the element and flow
 * ids the model files hold now.
 */
export function translateId(record: InterviewRecord, id: string, currentIds: ReadonlySet<string>): string | null {
  if (currentIds.has(id)) return id
  const platform = record.ids.find((e) => e.local === id)?.platform
  return platform !== undefined && currentIds.has(platform) ? platform : null
}

/** What a reconcile reports. */
export interface Reconciliation {
  record: InterviewRecord
  /** Clears the platform did not take: the field goes back to null locally, the element into `unpushed` */
  not_landed: Array<{ elementId: string; field: string }>
  /** This machine's unsaved values on fields the platform holds otherwise: left as they are, for the re-apply */
  conflicts: Array<{ elementId: string; field: string }>
}

/** What a reconcile reads of the platform, as a read fetched it. */
export interface ReconcileInput {
  /** The elements the platform deleted since this machine's baseline */
  deleted: readonly string[]
  /** The elements the platform changed since the baseline, or every element when no baseline could be trusted */
  changed: ReadonlySet<string>
  /** The platform's attribute values now, by element id: an element it doesn't hold is absent */
  platformValues: ReadonlyMap<string, Readonly<Record<string, unknown>>>
  /**
   * Elements with this machine's unsaved values (a read after a refused save): a difference there is this machine's
   * answer against the platform's, never the person's edit on the platform. Reported as a conflict, never marked.
   */
  unsaved?: ReadonlySet<string>
}

/**
 * Reconcile the record with the platform as a read fetched it.
 * - A deleted element: its values kept until the person settles it ("put it back" restores them), and its id entry.
 *   It leaves every fact's confirmed, shown and likely-different elements; a stated exception on it stays, and a
 *   group keeps it until the person changes the group. A fact whose enforcing place was deleted carries nothing:
 *   every element it carried is likely different.
 * - A pending clear (basis `cleared`): the platform holds null, so it landed and the entry goes; it still holds the old
 *   value (by `was_sha256`), so it did not land and the element goes back into `unpushed`; anything else is the
 *   person's edit, marked.
 * - A server-written value on an element the platform changed: the platform's differs, so the person edited it, and
 *   it is marked edited. On an element the platform did not change, a difference is this machine's unsaved work. On
 *   an element with unsaved values, a difference is a conflict for the re-apply, and the value is left as it is.
 */
export function reconcileRecord(record: InterviewRecord, input: ReconcileInput): Reconciliation {
  const deleted = new Set(input.deleted)
  const notLanded: Reconciliation['not_landed'] = []
  const conflicts: Reconciliation['conflicts'] = []
  const values: InterviewRecord['values'] = {}
  for (const [id, fields] of Object.entries(record.values)) {
    if (deleted.has(id)) {
      values[id] = fields
      continue
    }
    const platform = input.platformValues.get(id)
    const kept: Record<string, RecordValue> = {}
    // The platform holds something else: this machine's unsaved answer against it (a conflict, left as it is), else
    // the person's edit there (marked).
    const differs = (field: string, v: RecordValue) => {
      if (input.unsaved?.has(id)) {
        conflicts.push({ elementId: id, field })
        kept[field] = v
      } else kept[field] = { ...v, edited: true }
    }
    for (const [field, v] of Object.entries(fields)) {
      if (!platform || v.edited) {
        kept[field] = v
        continue
      }
      const current = Object.hasOwn(platform, field) ? platform[field] : undefined
      if (v.basis === 'cleared') {
        if (current === undefined || current === null) continue
        if (v.was_sha256 !== undefined && hashOf(current) === v.was_sha256) {
          notLanded.push({ elementId: id, field })
          kept[field] = v
          continue
        }
        differs(field, v)
        continue
      }
      if (input.changed.has(id) && !holds(current, v)) {
        differs(field, v)
        continue
      }
      kept[field] = v
    }
    if (Object.keys(kept).length) values[id] = kept
  }
  const facts = record.facts?.map((f): Fact => {
    const placeGone = f.enforcing_place !== undefined && deleted.has(f.enforcing_place)
    const confirmed = f.confirmed.filter((c) => !deleted.has(c.elementId))
    const uncarried = placeGone ? confirmed.filter((c) => c.how === 'carried').map((c) => c.elementId) : []
    return settleFact({
      ...f,
      // A fact whose enforcing place is gone is demoted: it fills nothing until the person restates it.
      ...(placeGone && f.state !== 'retracted' ? { state: 'demoted' as const } : {}),
      confirmed: placeGone ? confirmed.filter((c) => c.how !== 'carried') : confirmed,
      // An element no longer carried leaves what a bare "yes" may confirm too: it is likely different now.
      shown: f.shown.filter((x) => !deleted.has(x) && !uncarried.includes(x)),
      ...(f.controls ? { controls: f.controls.map((c) => ({ ...c, supports: c.supports.filter((x) => !deleted.has(x)) })) } : {}),
      likely_different: [...f.likely_different.filter((x) => !deleted.has(x)), ...uncarried],
    })
  })
  return {
    record: sortRecord({ ...record, values, ...(facts ? { facts } : {}) }),
    not_landed: notLanded,
    conflicts,
  }
}
