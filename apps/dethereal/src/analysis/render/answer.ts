/**
 * A whole graph answer as lines, in the order the reader needs them: the header, what the specs resolved to when
 * that was nothing, each target's outcome with its routes or choke points, and the contract's fixed rules where the
 * answer could be read past them. Routes are numbered across the targets, in the order shown, from 0: the number a
 * finding or the dossier cites.
 */

import type { ChokePointsResult, ElementRef, HiddenEdgeFlow, OriginSpec, ReachResult, ResultCommon, Route, RoutesResult, TargetSpec } from '../graph/contract.js'
import { basisLine, chokeLines, headerLines, noRouteCaveats, outcomeLines, ruleLines, type HeaderFacts, type RouteBasis } from './header.js'
import { named, shortIdsOf, type ShortId } from './names.js'
import { reachLines } from './reach.js'
import { routeLines, shortChain, type RouteContext } from './route.js'
import { wrapLines } from './wrap.js'

/** Where the contract stops counting a target's routes. */
export const ROUTE_COUNT_CEILING = 2000
const NAME_MAX = 36

export interface AnswerContext {
  /** The analysis move the call answered. */
  readonly move: number
  /** How many answers were merged into this one. */
  readonly parts: number
  readonly openCandidates: number | null
  /** Whether a verified local decision accepted this hidden-edge flow. */
  readonly accepted: (flow: HiddenEdgeFlow) => boolean
  /** The local copy has edits the platform does not have. */
  readonly unpushed: boolean
}

interface Shown {
  readonly short: ShortId
  readonly name: (id: string) => string
}

function shownOf(r: ResultCommon, extra: Iterable<string> = []): Shown {
  // Sorted, so ids that still look alike are numbered the same whatever order the answer's maps came in.
  const short = shortIdsOf([...Object.keys(r.elements), ...Object.keys(r.boundaries), ...Object.keys(r.edges), ...extra].sort())
  return { short, name: (id) => named(r.elements[id]?.name ?? id, id, short, NAME_MAX) }
}

function specWords(spec: OriginSpec | TargetSpec, s: Shown): string {
  switch (spec.kind) {
    case 'external': return 'the external entities'
    case 'entry': return 'the external entities and the entry points they reach'
    case 'jewels': return 'the crown jewels'
    case 'nodes': return spec.ids.length === 1 ? s.name(spec.ids[0]!) : `${spec.ids.length} components`
  }
}

/** What a spec resolving to nothing means, worded as the overview words it. */
function emptySpecLine(spec: OriginSpec | TargetSpec): string {
  if (spec.kind === 'jewels') return 'No crown jewels are marked.'
  if (spec.kind === 'external' || spec.kind === 'entry') return 'No external entities are modelled.'
  return 'The components named resolved to nothing.'
}

function gapLines(r: ResultCommon): string[] {
  const lines: string[] = []
  if (r.gaps.noOrigins) lines.push(emptySpecLine(r.applied.origins))
  if (r.gaps.noTargets && r.applied.targets) lines.push(emptySpecLine(r.applied.targets))
  const m = r.gaps.multiParent.total
  if (m) {
    lines.push(`${m} ${m === 1 ? 'element has' : 'elements have'} several parent boundaries: the crossings to the other parents are not modelled.`)
  }
  const x = r.gaps.droppedElements
  if (x) lines.push(`${x} ${x === 1 ? 'element was' : 'elements were'} left out of the read: an id the graph queries can't read.`)
  return lines
}

function header(facts: Omit<HeaderFacts, 'unpushed' | 'openCandidates' | 'calls'>, c: AnswerContext): string[] {
  return headerLines({ ...facts, calls: c.parts, unpushed: c.unpushed, openCandidates: c.openCandidates })
}

function routeContext(r: ResultCommon, s: Shown, c: AnswerContext): RouteContext {
  return {
    elements: r.elements as Record<string, ElementRef>, boundaries: r.boundaries, edges: r.edges, hiddenEdgeFlows: r.hiddenEdgeFlows,
    short: s.short, accepted: c.accepted,
  }
}

/** The first hidden-edge flow a route lists: the edge its attack path goes through. */
function firstInferred(route: Route, r: ResultCommon): { id: string; name: string } | null {
  for (const hop of route.hops) {
    const id = hop.via?.edgeIds.find((e) => r.edges[e]?.basis === 'inferred')
    if (id) return { id, name: r.hiddenEdgeFlows[id]?.name ?? r.edges[id]!.name }
  }
  return null
}

function routeBasis(route: Route, r: ResultCommon, s: Shown, c: AnswerContext): RouteBasis {
  const edge = route.basis === 'inferred' ? firstInferred(route, r) : null
  if (!edge) return { basis: 'flows' }
  const flow = r.hiddenEdgeFlows[edge.id]
  return { basis: 'inferred', edgeName: named(edge.name, edge.id, s.short, NAME_MAX), edgeKind: flow?.kind ?? null, accepted: !!flow && c.accepted(flow) }
}

function rules(r: ResultCommon, ordered: boolean, routes: Route[]): string[] {
  return ruleLines({
    ordered,
    origins: true,
    noHiddenEdges: r.hiddenEdgeFlowsInModel.length === 0,
    routeWithoutCrossing: routes.some((route) => route.hopCount > 0 && route.hops.every((h) => h.crossings.length === 0)),
    externalsWithoutCrossing: r.gaps.externalsWithoutCrossing.total,
  })
}

export function reachAnswerLines(r: ReachResult, c: AnswerContext): string[] {
  const s = shownOf(r)
  const backward = r.applied.direction === 'backward'
  return [
    ...header({
      move: c.move, question: backward ? 'what can influence' : 'reach from', target: specWords(r.applied.origins, s),
      shown: r.reached.items.length, total: r.reached.total, direction: r.direction.text,
    }, c),
    ...wrapLines(gapLines(r)),
    ...reachLines(r, s.short, c.openCandidates),
    ...rules(r, true, r.jewels.items.flatMap((j) => (j.shortest ? [j.shortest] : []))),
  ]
}

export function routesAnswerLines(r: RoutesResult, c: AnswerContext): string[] {
  const s = shownOf(r)
  const ctx = routeContext(r, s, c)
  const shown = r.perTarget.reduce((n, t) => n + t.routes.length, 0)
  // A target the time budget never reached was not counted: its bounds are placeholders, and the total is open.
  const counted = r.perTarget.filter((t) => t.outcome !== 'not_computed')
  const open = counted.length < r.perTarget.length || counted.some((t) => t.bounds.total === null)
  const lines = header({
    move: c.move, question: 'routes to', target: specWords(r.applied.targets!, s), shown,
    total: open ? null : counted.reduce((n, t) => n + (t.bounds.total ?? 0), 0),
    atLeast: counted.reduce((n, t) => n + (t.bounds.total ?? ROUTE_COUNT_CEILING), 0),
    cutBySize: r.cutBySize,
    direction: r.direction.text,
  }, c)
  lines.push(...wrapLines(gapLines(r)))
  // Routes are numbered across the targets; each target by its place in the result, whatever its outcome, so a
  // target with no route can be cited too.
  let index = 0
  r.perTarget.forEach((t, i) => {
    lines.push(...outcomeLines({
      target: `Target ${i}, ${s.name(t.targetId)}`, outcome: t.outcome, targetIsOrigin: t.targetIsOrigin, shortestHops: t.shortestHops,
      maxHops: t.bounds.maxHops, reachableOverFlows: t.reachableOverFlows, cutBySize: t.bounds.cutBySize,
    }, t.outcome === 'no_route' ? noRouteCaveats(r.gaps, c.openCandidates) : []))
    if (t.targetIsOrigin) {
      index += t.routes.length
      return
    }
    for (const route of t.routes) {
      lines.push(`Route ${index++}, ${route.hopCount} hop${route.hopCount === 1 ? '' : 's'}`)
      lines.push(...wrapLines([`  ${basisLine(routeBasis(route, r, s, c))}`]))
      const chain = shortChain(route, ctx)
      lines.push(...(chain ? [chain] : routeLines(route, ctx)))
    }
  })
  lines.push(...rules(r, true, r.perTarget.flatMap((t) => t.routes)))
  return lines
}

export function chokeAnswerLines(r: ChokePointsResult, c: AnswerContext): string[] {
  const s = shownOf(r)
  const lines = header({
    move: c.move, question: 'choke points to', target: specWords(r.applied.targets!, s),
    shown: r.perTarget.length, total: r.resolved.targets ?? r.perTarget.length, unordered: true, cutBySize: r.cutBySize,
  }, c)
  lines.push(...wrapLines(gapLines(r)))
  // Each target is numbered by its place in the result, the number a finding cites.
  r.perTarget.forEach((t, i) => {
    const target = s.name(t.targetId)
    if (t.targetIsOrigin || t.outcome !== 'route') {
      lines.push(...outcomeLines({
        target: `Target ${i}, ${target}`, outcome: t.outcome, targetIsOrigin: t.targetIsOrigin, shortestHops: null, maxHops: null, reachableOverFlows: t.overFlowsOnly !== null,
      }, t.outcome === 'no_route' ? noRouteCaveats(r.gaps, c.openCandidates) : []))
      return
    }
    lines.push(`Target ${i}, ${target}:`)
    lines.push(...chokeLines({
      target,
      chokePoints: t.chokePoints.items.map(s.name),
      chokeTotal: t.chokePoints.total,
      directFrom: [...new Set(t.directEdges.map((e) => e.fromId))].map(s.name),
      origins: r.resolved.origins,
      routes: true,
      overFlowsOnly: t.overFlowsOnly ? t.overFlowsOnly.items.map(s.name) : null,
      bypassed: t.bypassedByInferred.items.map((b) => {
        if (!b.witness) return { element: s.name(b.elementId), edge: null }
        const edge = firstInferred(b.witness, r)
        return { element: s.name(b.elementId), edge: edge ? named(edge.name, edge.id, s.short, NAME_MAX) : 'not named' }
      }),
      bypassedTotal: t.bypassedByInferred.total,
    }))
  })
  lines.push(...rules(r, false, r.perTarget.flatMap((t) => t.bypassedByInferred.items.flatMap((b) => (b.witness ? [b.witness] : [])))))
  return wrapLines(lines)
}
