/**
 * What one held query result rests on, read from the result's own shape: the ids a claim citing it names, the
 * exposures and the techniques. A result that lists several things is cited whole or by `index`, one of them; one
 * about a single subject takes no index but 0.
 *
 * - `analysis_dossier`: `hop` lists one element's exposures; `exposure` is one exposure; `technique` lists elements;
 *   `route` is one route, its edges and crossings included; `elements` lists elements.
 * - `analysis_graph`: `routes` numbers its routes across its targets, in order, and its targets too, so a target with
 *   no route can be cited; `reach` lists what was reached; `chokepoints` lists its targets, each with its choke
 *   points. A route's edges and crossings are part of it.
 *
 * At most `MAX_RESTS` ids: a wider citation is refused with the way to narrow it, never cut silently.
 */

import type { HeldResult } from '../refs.js'
import type { RestKind, RestsOn } from '../findings/schema.js'
import type { EvidenceProblem, ResultEvidence } from '../findings/sources.js'
import type { ChokePointsResult, ReachResult, Route, RoutesResult } from '../graph/contract.js'
import type { DossierKind } from './facts.js'

export const MAX_RESTS = 64

/** The element a dossier result is about, as the dossier held it. */
export interface DossierSubject {
  id: string
  kind: DossierKind
  hidden_edge: boolean
}

/** A page of a list: the rows shown, numbered from `offset + 1` as the lines print them. */
export interface HopHeld {
  subject: DossierSubject
  rows: Array<{ exposure_id: string; techniques: string[] }>
  offset: number
}

export interface ExposureHeld {
  subject: DossierSubject
  exposure_id: string
  techniques: string[]
}

/** A page of the elements a technique applies to, numbered from `offset + 1` as the lines print them. */
export interface TechniqueHeld {
  technique: string
  elements: Array<DossierSubject & { exposure_ids: string[] }>
  offset: number
}

/** One route of an analysis_graph routes result, as the dossier showed it. */
export interface RouteHeld {
  /** The graph result the route came from, and its question, so a recheck can ask it again after a restart. */
  source: { result_ref: string; index: number; action: string; params: Record<string, unknown> }
  /** In walking order: each hop's edges, then its crossings, then its element. */
  parts: Array<{ id: string; kind: RestKind }>
  /** The exposures filed under the parts; none when the exposures were not checked. */
  exposure_ids: string[]
  techniques: string[]
}

export interface ElementsHeld {
  elements: Array<DossierSubject & { exposure_ids: string[]; techniques: string[] }>
}

type Read = ResultEvidence | EvidenceProblem

const UNREADABLE: EvidenceProblem = { problem: 'this result cannot be cited: run the query again', code: 'evidence_invalid' }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** An index the result can't take. */
const badIndex = (problem: string): EvidenceProblem => ({ problem, code: 'index_out_of_range' })

/**
 * The refusal for an index outside a list of `n` whose first item is numbered `first`; `whole` when the list may be
 * cited without one.
 */
function outOfRange(n: number, one: string, many: string | undefined, whole: boolean, first = 0): EvidenceProblem {
  if (n === 0) return badIndex(`this result lists no ${many ?? `${one}s`}: cite it without an index`)
  return badIndex(`this result lists ${plural(n, one, many)}: give index ${first} to ${first + n - 1}${whole ? ', or none for all of them' : ''}`)
}

/**
 * The whole list with no index, the one item `index` numbers, or null when `index` is outside it. `first` is the
 * number the list's first item prints with.
 */
function pick<T>(list: readonly T[], index: number | undefined, first = 0): readonly T[] | null {
  if (index === undefined) return list
  const item = list[index - first]
  return item === undefined ? null : [item]
}

/** The number a held page's first row prints with, or null when the page's offset can't be read. */
function firstRow(r: Record<string, unknown>): number | null {
  return typeof r.offset === 'number' && Number.isSafeInteger(r.offset) && r.offset >= 0 ? r.offset + 1 : null
}

export function restKindOf(s: Pick<DossierSubject, 'kind' | 'hidden_edge'>): RestKind {
  if (s.kind === 'boundary') return 'boundary'
  if (s.kind === 'flow') return s.hidden_edge ? 'inferred' : 'flow'
  return 'element'
}

/** Collects rests once each, in first-seen order, and techniques and exposures likewise. */
class Collected {
  private readonly rests = new Map<string, RestKind>()
  private readonly exposures = new Set<string>()
  private readonly techniques = new Set<string>()

  rest(id: string, kind: RestKind): this {
    if (!this.rests.has(id)) this.rests.set(id, kind)
    return this
  }

  exposure(...ids: string[]): this {
    ids.forEach((id) => this.exposures.add(id))
    return this
  }

  technique(...ids: string[]): this {
    ids.forEach((id) => this.techniques.add(id))
    return this
  }

  done(): Read {
    if (this.rests.size > MAX_RESTS) return { problem: `this result rests on more than ${MAX_RESTS} elements: give an index to cite one part of it`, code: 'evidence_too_wide' }
    const restsOn: RestsOn[] = [...this.rests].map(([id, kind]) => ({ id, kind }))
    return { restsOn, exposureIds: [...this.exposures], techniques: [...this.techniques] }
  }
}

const isSubject = (v: unknown): v is DossierSubject =>
  !!v && typeof v === 'object' && typeof (v as DossierSubject).id === 'string' && typeof (v as DossierSubject).kind === 'string'

function dossierEvidence(action: string, result: unknown, index: number | undefined): Read {
  const r = (result ?? {}) as Record<string, unknown>
  if (action === 'hop') {
    const first = firstRow(r)
    if (!isSubject(r.subject) || !Array.isArray(r.rows) || first === null) return UNREADABLE
    const rows = r.rows as HopHeld['rows']
    const picked = pick(rows, index, first)
    if (!picked) return outOfRange(rows.length, 'exposure', undefined, true, first)
    const c = new Collected().rest(r.subject.id, restKindOf(r.subject))
    for (const row of picked) c.exposure(row.exposure_id).technique(...row.techniques)
    return c.done()
  }
  if (action === 'exposure') {
    if (!isSubject(r.subject) || typeof r.exposure_id !== 'string' || !Array.isArray(r.techniques)) return UNREADABLE
    if (index !== undefined && index !== 0) return badIndex('this result is about one exposure: cite it without an index')
    return new Collected().rest(r.subject.id, restKindOf(r.subject)).exposure(r.exposure_id).technique(...(r.techniques as string[])).done()
  }
  if (action === 'technique') {
    const first = firstRow(r)
    if (typeof r.technique !== 'string' || !Array.isArray(r.elements) || !r.elements.every(isSubject) || first === null) return UNREADABLE
    const elements = r.elements as TechniqueHeld['elements']
    const picked = pick(elements, index, first)
    if (!picked) return outOfRange(elements.length, 'element', undefined, true, first)
    const c = new Collected().technique(r.technique)
    for (const e of picked) c.rest(e.id, restKindOf(e)).exposure(...e.exposure_ids)
    return c.done()
  }
  if (action === 'route') {
    if (!Array.isArray(r.parts) || !Array.isArray(r.exposure_ids) || !Array.isArray(r.techniques)) return UNREADABLE
    if (index !== undefined && index !== 0) return badIndex('this result is one route: cite it without an index')
    const c = new Collected()
    for (const part of r.parts as RouteHeld['parts']) c.rest(part.id, part.kind)
    return c.exposure(...(r.exposure_ids as string[])).technique(...(r.techniques as string[])).done()
  }
  if (action === 'elements') {
    if (!Array.isArray(r.elements) || !r.elements.every(isSubject)) return UNREADABLE
    const elements = r.elements as ElementsHeld['elements']
    const picked = pick(elements, index)
    if (!picked) return outOfRange(elements.length, 'element', undefined, true)
    const c = new Collected()
    for (const e of picked) c.rest(e.id, restKindOf(e)).exposure(...e.exposure_ids).technique(...e.techniques)
    return c.done()
  }
  return UNREADABLE
}

/** A route's rests in walking order: each hop's listed edges, then its crossings, then its element. */
function routeInto(c: Collected, route: Route, result: RoutesResult | ReachResult | ChokePointsResult): void {
  for (const hop of route.hops) {
    for (const id of hop.via?.edgeIds ?? []) {
      const inferred = result.edges?.[id]?.basis === 'inferred'
      c.rest(id, inferred ? 'inferred' : 'flow')
      if (inferred) c.technique(...(result.hiddenEdgeFlows[id]?.techniqueIds ?? []))
    }
    for (const crossing of hop.crossings) c.rest(crossing.boundaryId, 'boundary')
    c.rest(hop.elementId, 'element')
  }
}

/**
 * A routes answer cited by one target, whatever its outcome ("no route" included): the claim is about the whole graph
 * under the fingerprint, so it rests on the target and on the origins the question named; origins named by a set
 * (the external entities, the crown jewels) are not listed in a routes answer.
 */
function routesTarget(r: RoutesResult, target: number): Read {
  const t = r.perTarget[target]
  if (!t) return outOfRange(r.perTarget.length, 'target', undefined, false)
  const c = new Collected()
  const origins = r.applied?.origins
  if (origins?.kind === 'nodes' && Array.isArray(origins.ids)) for (const id of origins.ids) c.rest(id, 'element')
  return c.rest(t.targetId, 'element').done()
}

function graphEvidence(action: string, result: unknown, index: number | undefined, target: number | undefined): Read {
  const r = result as Partial<RoutesResult & ReachResult & ChokePointsResult> | null
  if (!r || typeof r !== 'object') return UNREADABLE
  if (action === 'routes') {
    if (!Array.isArray(r.perTarget)) return UNREADABLE
    const targets = r.perTarget as RoutesResult['perTarget']
    if (index !== undefined && target !== undefined) return badIndex('cite a route or a target, not both')
    if (target !== undefined) return routesTarget(r as RoutesResult, target)
    const routes = targets.flatMap((t) => t.routes ?? [])
    const byTarget = `a target by its "Target <i>" number, 0 to ${targets.length - 1}`
    if (routes.length === 0) return badIndex(`this result lists no routes: cite ${byTarget}`)
    if (index === undefined) return badIndex(`cite a route by its "Route <i>" number, 0 to ${routes.length - 1}, or ${byTarget}`)
    const route = routes[index]
    if (!route) return outOfRange(routes.length, 'route', undefined, false)
    const c = new Collected()
    routeInto(c, route, r as RoutesResult)
    return c.done()
  }
  if (action === 'reach') {
    if (!Array.isArray(r.origins) || !Array.isArray(r.reached?.items)) return UNREADABLE
    const items = (r as ReachResult).reached.items
    const picked = pick(items, index)
    if (!picked) return outOfRange(items.length, 'reached element', undefined, true)
    const c = new Collected()
    if (index === undefined) for (const origin of (r as ReachResult).origins) c.rest(origin, 'element')
    // One reached element is cited with the origin of its shortest route.
    for (const item of picked) {
      c.rest(item.elementId, 'element')
      if (index !== undefined) c.rest(item.from, 'element')
    }
    return c.done()
  }
  if (action === 'chokepoints') {
    if (!Array.isArray(r.perTarget)) return UNREADABLE
    const targets = (r as ChokePointsResult).perTarget
    const picked = pick(targets, index)
    if (!picked) return outOfRange(targets.length, 'target', undefined, true)
    const c = new Collected()
    for (const t of picked) {
      c.rest(t.targetId, 'element')
      // The choke points the answer lists; a list its cap cut rests on those only.
      for (const id of t.chokePoints?.items ?? []) c.rest(id, 'element')
    }
    return c.done()
  }
  return UNREADABLE
}

/**
 * What `held` rests on, for the part at `index` when it lists several, or (a routes answer only) the target at
 * `target`; a reason when it can't be cited so.
 */
export function evidenceOf(held: HeldResult, index: number | undefined, target?: number): Read {
  if (target !== undefined && !(held.tool === 'analysis_graph' && held.action === 'routes')) {
    return badIndex('only a routes answer is cited by target: give index')
  }
  if (held.tool === 'analysis_dossier') return dossierEvidence(held.action, held.result, index)
  if (held.tool === 'analysis_graph') return graphEvidence(held.action, held.result, index, target)
  return UNREADABLE
}
