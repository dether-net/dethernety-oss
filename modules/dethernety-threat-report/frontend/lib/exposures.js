// frontend/lib/exposures.js: the Exposures tab's rows, filters and groups. Pure, over aggregateLedger and the report's
// own route and coverage results. An exposure that was set aside is never dropped: it comes last, in a group of its own.

import { aggregateLedger, bySeverity } from './aggregateLedger.js'

export const SEVERITIES = Object.freeze(['critical', 'high', 'medium', 'low', 'unknown'])
export const STATUSES = Object.freeze(['pending', 'confirmed', 'review', 'aside'])
export const KINDS = Object.freeze(['Component', 'DataFlow', 'SecurityBoundary', 'Data'])

/** What the tab shows and how: the shell keeps it, so a tab change loses nothing. */
export const newExposuresState = () => ({
  search: '',
  severity: [],
  status: [],
  kinds: [],
  onRoute: false,
  noControl: false,
  /** The place of the first tab the person came from: { name, elementIds }. */
  place: null,
  /** Only the exposures of one technique, { id, name }; with a null id, those that name none. */
  technique: null,
  group: 'exposure',
  selectedId: null,
  /** The exposures whose elements are listed, by name. */
  open: [],
})

const statusOf = (f) => (f.stale ? 'review' : f.live ? (f.lifecycle === 'confirmed' ? 'confirmed' : 'pending') : 'aside')

/** The list under an id of the model, never one an object holds by itself ("constructor"). */
const ownList = (byId, id) => (Object.hasOwn(byId, id) ? byId[id] : [])

/** Whether an element lies toward crown jewels, and toward every one of them only by an accepted inferred path. */
export function onlyInferred(reachability, id) {
  const all = reachability?.routeElementToJewels?.get(id)?.size ?? 0
  return all > 0 && reachability.routeElementToJewelsViaInferredOnly?.get(id)?.size === all
}

/**
 * One row per exposure of the ledger, worst first.
 * @param {object} input  { ledger, modelGraph, reachability, mismatchByElement, techniqueIndex }
 */
export function exposureRows({ ledger, modelGraph, reachability, mismatchByElement = {}, techniqueIndex = {} }) {
  const jewelName = new Map((reachability?.jewels ?? []).map((j) => [j.jewelId, j.jewelName || '(unnamed)']))
  const jewelsOf = (id) => [...(reachability?.routeElementToJewels?.get?.(id) ?? [])].map((j) => jewelName.get(j) ?? '(unnamed)')
  return aggregateLedger(ledger, modelGraph)
    .groups.flatMap((g) => {
      const unlinked = new Set(ownList(mismatchByElement, g.id))
      const element = {
        id: g.id,
        name: g.name || '(unnamed)',
        type: g.type,
        jewels: jewelsOf(g.id),
        /** On the way to each of them only through an accepted inferred path. */
        jewelsInferredOnly: onlyInferred(reachability, g.id),
        controls: g.supportingControls.map((c) => ({ id: c.id, name: c.name, unlinked: unlinked.has(c.id) })),
        claimWithoutControl: g.compensatingClaimNoControl,
      }
      return [...g.live, ...g.dispositioned].map((f) => ({ id: f.id, finding: f, element, status: statusOf(f), techniques: ownList(techniqueIndex, f.id) }))
    })
    .sort((a, b) => Number(!a.finding.live) - Number(!b.finding.live) || bySeverity(a.finding, b.finding) || a.element.name.localeCompare(b.element.name))
}

/** The words a search looks in: the exposure, what it is about, its element, its techniques by id and name. */
const textOf = (r) => [r.finding.name, r.finding.aboutText, r.element.name, ...r.techniques.flatMap((t) => [t.techniqueId, t.name])].filter(Boolean).join(' ').toLowerCase()

/** Whether a row passes the state's filters; `skip` leaves one out, for the counts of its own choices. */
export function matches(r, state, skip = '') {
  const words = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length > 0) {
    const text = textOf(r)
    if (!words.every((w) => text.includes(w))) return false
  }
  if (skip !== 'severity' && state.severity.length > 0 && !state.severity.includes(r.finding.band)) return false
  if (skip !== 'status' && state.status.length > 0 && !state.status.includes(r.status)) return false
  if (skip !== 'kinds' && state.kinds.length > 0 && !state.kinds.includes(r.element.type)) return false
  if (state.onRoute && r.element.jewels.length === 0) return false
  if (state.noControl && r.element.controls.length > 0) return false
  if (state.place && !state.place.elementIds.includes(r.element.id)) return false
  if (state.technique) return state.technique.id ? r.techniques.some((t) => t.techniqueId === state.technique.id) : r.techniques.length === 0
  return true
}

export const anyFilter = (state) =>
  Boolean(state.search.trim() || state.severity.length || state.status.length || state.kinds.length || state.onRoute || state.noControl || state.place || state.technique)

/** The choices of one filter that have rows, each with its count under the other filters. */
export function choicesOf(rows, state, key) {
  const values = { severity: SEVERITIES, status: STATUSES, kinds: KINDS }[key]
  const valueOf = { severity: (r) => r.finding.band, status: (r) => r.status, kinds: (r) => r.element.type }[key]
  const counts = new Map()
  for (const r of rows) if (matches(r, state, key)) counts.set(valueOf(r), (counts.get(valueOf(r)) ?? 0) + 1)
  return values.filter((v) => counts.has(v) || state[key].includes(v)).map((value) => ({ value, count: counts.get(value) ?? 0 }))
}

const countBand = (rows, band) => rows.filter((r) => r.finding.band === band).length

/**
 * The groups of the table, the open ones first and those set aside after them.
 *  - by exposure: one per name, worst first, then by how many elements it is on;
 *  - by element: one per element, by critical, then high, then all, then name.
 */
export function groupRows(rows, by) {
  const groups = new Map()
  for (const r of rows) {
    const live = r.finding.live
    const name = by === 'exposure' ? r.finding.name : r.element.id
    const key = `${live ? 'open' : 'aside'}:${name}`
    if (!groups.has(key)) groups.set(key, { key, live, title: by === 'exposure' ? r.finding.name : r.element.name, element: r.element, rows: [] })
    groups.get(key).rows.push(r)
  }
  const list = [...groups.values()]
  const order =
    by === 'exposure'
      ? (a, b) => {
          const [x, y] = [a.rows[0].finding, b.rows[0].finding]
          return SEVERITIES.indexOf(x.band) - SEVERITIES.indexOf(y.band) || b.rows.length - a.rows.length || bySeverity(x, y)
        }
      : (a, b) =>
          countBand(b.rows, 'critical') - countBand(a.rows, 'critical') ||
          countBand(b.rows, 'high') - countBand(a.rows, 'high') ||
          b.rows.length - a.rows.length ||
          a.title.localeCompare(b.title)
  return list.sort((a, b) => Number(!a.live) - Number(!b.live) || order(a, b))
}
