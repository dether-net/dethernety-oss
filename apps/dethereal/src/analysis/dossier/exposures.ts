/**
 * The model's exposures per element and per technique, from one model-wide read (`listModelExposures`). Each exposure
 * is filed under one element, the first the read reaches it through, as triage files it, so `--element` on that id
 * finds it.
 *
 * Live means not disposed: pending or confirmed. Stale is an overlay on any of them.
 */

import type { ModelExposureElement, ModelExposureList, ModelExposureRow } from '@dethernety/dt-core'
import type { ExposureCounts } from '../render/dossier.js'

export interface ExposureIndex {
  readonly list: ModelExposureList
  readonly byElement: ReadonlyMap<string, readonly ModelExposureRow[]>
  readonly byId: ReadonlyMap<string, ModelExposureRow>
  readonly elements: ReadonlyMap<string, ModelExposureElement>
}

export function indexExposures(list: ModelExposureList): ExposureIndex {
  const byElement = new Map<string, ModelExposureRow[]>()
  for (const row of list.rows) byElement.set(row.element.id, [...(byElement.get(row.element.id) ?? []), row])
  return {
    list,
    byElement,
    byId: new Map(list.rows.map((r) => [r.id, r])),
    elements: new Map(list.elements.map((e) => [e.id, e])),
  }
}

export const isLive = (row: ModelExposureRow): boolean => row.lifecycle !== 'disposed'

/** An exposure's ATT&CK and ATLAS ids, once each. */
export function techniquesOf(row: ModelExposureRow): string[] {
  return [...new Set([...row.attackIds, ...row.atlasIds])]
}

export function countsOf(rows: readonly ModelExposureRow[]): ExposureCounts {
  const counts: ExposureCounts = { pending: 0, confirmed: 0, disposed: 0, stale: 0 }
  for (const r of rows) {
    counts[r.lifecycle]++
    if (r.stale) counts.stale++
  }
  return counts
}

/** The techniques of the live exposures, most frequent first, then by id; at most `n`. */
export function topTechniques(rows: readonly ModelExposureRow[], n: number): string[] {
  const seen = new Map<string, number>()
  for (const r of rows.filter(isLive)) for (const t of techniquesOf(r)) seen.set(t, (seen.get(t) ?? 0) + 1)
  return [...seen].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([t]) => t)
}

/** An ATT&CK or ATLAS id as the tool takes it: a technique, or a sub-technique. */
export const TECHNIQUE_ID = /^(AML\.)?T\d{4}(\.\d{3})?$/i

/** Whether an exposure's technique answers a question about `asked`: the same id, or a sub-technique of it. */
export function techniqueMatches(id: string, asked: string): boolean {
  const a = asked.toUpperCase()
  const t = id.toUpperCase()
  return t === a || t.startsWith(`${a}.`)
}

export interface TechniqueHolder {
  element: ModelExposureElement
  /** Its live exposures carrying the technique. */
  rows: ModelExposureRow[]
}

/** The elements, flows and boundaries with live exposures carrying `technique`: the most such exposures first, then by name and id. */
export function holdersOf(index: ExposureIndex, technique: string): TechniqueHolder[] {
  const out: TechniqueHolder[] = []
  for (const [id, rows] of index.byElement) {
    const carrying = rows.filter((r) => isLive(r) && techniquesOf(r).some((t) => techniqueMatches(t, technique)))
    const element = index.elements.get(id)
    if (carrying.length && element) out.push({ element, rows: carrying })
  }
  return out.sort((a, b) => b.rows.length - a.rows.length || a.element.name.localeCompare(b.element.name) || (a.element.id < b.element.id ? -1 : 1))
}

const LIFECYCLE_ORDER = { pending: 0, confirmed: 1, disposed: 2 } as const

/** One element's exposures as the hop lists them: pending, confirmed, then disposed; by name, then id. */
export function hopOrder(rows: readonly ModelExposureRow[]): ModelExposureRow[] {
  return [...rows].sort((a, b) => LIFECYCLE_ORDER[a.lifecycle] - LIFECYCLE_ORDER[b.lifecycle] || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
}
