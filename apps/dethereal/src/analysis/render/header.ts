/**
 * The header of a graph answer, and the words for what it found. The phrases the analysis must never get wrong are
 * produced here, so they reach the screen without relying on the agent:
 *
 * - line 1: the move, the target, and "showing N of M" (or "N of M or more"), shortest first, with the number of
 *   calls when the targets were split;
 * - then, in this order, whichever apply: what the route's basis means, the contract's direction text (unchanged,
 *   wrapped at word boundaries), "Platform copy; local edits not pushed.", and the open hidden-edge candidates;
 * - each target's outcome on its own: a route found, routes beyond the cap (never "no route"), no route with its
 *   caveats, not checked with its reason; a target that is itself an origin; flows-only absence;
 * - the choke-point cases, and the contract's fixed rules where an answer could be read past them.
 */

import type { Gaps, Outcome, RefusalCode } from '../graph/contract.js'
import { neutral } from './neutral.js'
import { wrapLines } from './wrap.js'

export interface HeaderFacts {
  move: number
  /** What the move asks, before the target: "routes to", "reach from", "what can influence", "choke points to". */
  question: string
  /** The target as shown: a named element, or words such as "the crown jewels". */
  target: string
  shown: number
  /** Null: the count stopped at a ceiling, so "N of M or more" with `atLeast`. */
  total: number | null
  /** With `total` null: the count reached before the ceiling. */
  atLeast?: number
  /** How many calls the answer was merged from, when the targets were split. */
  calls?: number
  /** The items shown have no order to name: choke-point targets. */
  unordered?: boolean
  /** The answer's size limit left some routes out: said apart from the count, never as fewer routes. */
  cutBySize?: boolean
  /** For a single route: what its basis means. */
  route?: RouteBasis
  /** The contract's direction text, for reach and route answers. */
  direction?: string
  /** The local copy has edits the platform has not seen. */
  unpushed?: boolean
  /** Hidden-edge candidates not yet reviewed; null when not known. */
  openCandidates?: number | null
}

export type RouteBasis =
  | { basis: 'flows' }
  | { basis: 'inferred'; edgeName: string; edgeKind: string | null; accepted: boolean }

const KIND_MAX = 40

/** What a size cut means, said wherever one left something out. */
export const CUT_WORDS = 'not checked (cut by size)'
const CUT_LINE = `Some routes are not listed: ${CUT_WORDS}; that is not fewer routes`

/** "1 flow", "2 flows". */
const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

function countWords(h: HeaderFacts): string {
  const order = h.unordered ? '' : ', shortest first'
  if (h.total === null) return `showing ${h.shown} of ${h.atLeast ?? h.shown} or more${order}`
  return `showing ${h.shown} of ${h.total}${order}`
}

/** What a route's basis means, one line before wrapping. */
export function basisLine(r: RouteBasis): string {
  if (r.basis === 'flows') return 'Data can move along these declared flows. Hops are not effort.'
  const kind = r.edgeKind ? neutral(r.edgeKind).slice(0, KIND_MAX) : 'kind not recorded'
  // A decision is matched by kind: with no kind known, nothing can say it was reviewed.
  return r.accepted && r.edgeKind
    ? `Attack path through hidden edge ${r.edgeName} (${kind}, accepted). Hops are not effort.`
    : `Attack path through hidden edge ${r.edgeName} (${kind}; not known whether reviewed). Hops are not effort.`
}

/** The header lines, wrapped to 80 columns. */
export function headerLines(h: HeaderFacts): string[] {
  const calls = h.calls && h.calls > 1 ? ` | merged from ${h.calls} calls` : ''
  const lines = [`Move ${h.move} ${h.question} ${h.target} | ${countWords(h)}${calls}`]
  if (h.cutBySize) lines.push(`${CUT_LINE}.`)
  if (h.route) lines.push(basisLine(h.route))
  if (h.direction !== undefined) lines.push(neutral(h.direction))
  if (h.unpushed) lines.push('Platform copy; local edits not pushed.')
  if (h.openCandidates) lines.push(`${counted(h.openCandidates, 'hidden-edge candidate')} not reviewed.`)
  return wrapLines(lines)
}

/** Why a call or a target was not checked, in words. */
export function notCheckedReason(code: RefusalCode | 'not_computed', detail?: string): string {
  const read = detail ? ` (${neutral(detail).slice(0, 24)})` : ''
  switch (code) {
    case 'not_computed': return 'the time budget ran out before this target; ask about fewer targets'
    case 'busy': return 'the graph module is busy; ask again in a moment'
    case 'deadline': return 'the query ran out of time; ask a narrower question'
    case 'model_too_large': return `the model is larger than graph queries read${read}`
    case 'answer_too_large': return 'the answer is too large; ask about fewer targets'
    case 'bad_argument': return `the platform did not accept the query${read}`
    case 'unknown_element': return 'an element named is not a component of this model'
    case 'model_not_found': return 'the platform has no such model'
    case 'bad_answer': return `the answer failed its checks${detail ? `: ${neutral(detail).slice(0, 24)}` : ''}`
  }
}

/** "Not checked: <reason>". A `bad_answer` is worded by `unavailableLine` instead. */
export const notCheckedLine = (code: RefusalCode | 'not_computed', detail?: string) => `Not checked: ${notCheckedReason(code, detail)}`

/** The line when graph queries can't be used: the module is absent, speaks another contract, or answered wrongly. */
export function unavailableLine(
  u: { status: 'module_not_loaded' } | { status: 'incompatible'; contract: number | null } | { status: 'bad_answer'; detail?: string },
): string {
  if (u.status === 'module_not_loaded') return 'Graph queries: not available (the graph-tools module is not loaded).'
  if (u.status === 'incompatible') return `Graph queries: not usable (contract ${u.contract ?? 'unknown'}).`
  return `Graph queries: not usable (${notCheckedReason('bad_answer', u.detail)}).`
}

export interface TargetOutcome {
  /** The target as shown, named with its short id. */
  target: string
  outcome: Outcome
  targetIsOrigin: boolean
  shortestHops: number | null
  maxHops: number | null
  /** False when every route to the target needs a hidden-edge flow. */
  reachableOverFlows: boolean
  /** The answer's size limit left some of this target's routes out. */
  cutBySize?: boolean
}

/** Up to three caveats that keep "no route" from reading as "safe". */
export function noRouteCaveats(gaps: Gaps, openCandidates: number | null): string[] {
  const out: string[] = []
  if (openCandidates) out.push(`${counted(openCandidates, 'hidden-edge candidate')} not reviewed: an inferred edge could add a route.`)
  if (openCandidates === null) out.push('Hidden-edge candidates: not known; an inferred edge could add a route.')
  const r = gaps.representedModels.total
  if (r) out.push(`${r} ${r === 1 ? 'stand-in for another model is' : 'stand-ins for other models are'} not traversed.`)
  const d = gaps.droppedFlows
  if (d) out.push(`${counted(d, 'flow')} ${d === 1 ? 'was' : 'were'} left out of the read (dangling, outside the model, or a self-loop).`)
  const x = gaps.droppedElements
  if (x) out.push(`${counted(x, 'element')} ${x === 1 ? 'was' : 'were'} left out of the read (an id the graph queries can't read).`)
  const u = gaps.unconnected.total
  if (u) out.push(`${counted(u, 'component')} ${u === 1 ? 'has' : 'have'} no flow at all.`)
  // Counted one level past the bound only: what lies under those boundaries is never seen, so this is no full count.
  const b = gaps.boundaryDepthCut
  if (b) out.push(`Boundaries nest deeper than the read follows: ${b === 1 ? "1 boundary past it, and everything under it, isn't" : `${b} boundaries past it, and everything under them, aren't`} read.`)
  return out.slice(0, 3).map((c) => `  ${c}`)
}

/** A target's outcome, worded on its own; `caveats` follow "no route". */
export function outcomeLines(t: TargetOutcome, caveats: string[] = []): string[] {
  const lines: string[] = []
  if (t.targetIsOrigin) lines.push(`${t.target} is itself an origin: directly exposed.`)
  else if (t.outcome === 'route') lines.push(`${t.target}: Route found.`)
  else if (t.outcome === 'beyond_max_hops') {
    lines.push(`${t.target}: Routes exist; the shortest is ${t.shortestHops ?? '?'} hops, beyond the cap of ${t.maxHops ?? '?'}.`)
  } else if (t.outcome === 'no_route') {
    lines.push(`${t.target}: No route in the modelled flows at any depth, following data direction.`, ...caveats)
  } else lines.push(`${t.target}: ${notCheckedLine('not_computed')}`)
  if (!t.targetIsOrigin && (t.outcome === 'route' || t.outcome === 'beyond_max_hops') && !t.reachableOverFlows) {
    lines.push('  reachable only through hidden-edge flows')
  }
  if (t.cutBySize && t.outcome === 'route') lines.push(`  more of its routes: ${CUT_WORDS}`)
  return wrapLines(lines)
}

export interface ChokeFacts {
  target: string
  /** The choke points over all edges listed, named, in chain order. */
  chokePoints: string[]
  /** How many there are in all; more than listed when the answer's cap cut the list. */
  chokeTotal: number
  /** The origins with a direct edge into the target, named. */
  directFrom: string[]
  /** How many origins the spec resolved to. */
  origins: number
  /** The routes to the target exist (outcome route). */
  routes: boolean
  /** Over declared flows only: null when there is no flows-only route. */
  overFlowsOnly: string[] | null
  /**
   * Each declared-flows choke point listed that a hidden edge goes around, with that edge, named from the witness
   * route; null when the size limit cut the witness.
   */
  bypassed: Array<{ element: string; edge: string | null }>
  /** How many such points there are in all. */
  bypassedTotal: number
}

/** The choke-point lines for one target with routes. "Choke points" are never "controls you need". */
export function chokeLines(c: ChokeFacts): string[] {
  const lines: string[] = []
  if (c.directFrom.length && c.origins === 1) {
    lines.push(`A direct flow joins ${c.directFrom[0]} and ${c.target}; no choke point can exist.`)
  } else if (c.directFrom.length) {
    lines.push(
      `Direct flows join ${c.directFrom.join(', ')} and ${c.target}; the choke points below are for the other origins' routes together.`,
    )
  }
  if (c.chokePoints.length) {
    lines.push(`Choke points in the modelled graph: ${c.chokePoints.join(' -> ')}`)
    if (c.chokeTotal > c.chokePoints.length) lines.push(`  showing ${c.chokePoints.length} of ${c.chokeTotal}, in chain order`)
  } else if (c.routes && !c.directFrom.length) {
    lines.push("No single choke point: the routes don't share an element. That does not mean well segmented.")
  }
  for (const b of c.bypassed) {
    lines.push(
      b.edge
        ? `Over declared flows only, ${b.element} would be a choke point; hidden edge ${b.edge} goes around it.`
        : `Over declared flows only, ${b.element} would be a choke point; a hidden edge goes around it (the route around it: ${CUT_WORDS}).`,
    )
  }
  const more = c.bypassedTotal - c.bypassed.length
  if (more > 0) lines.push(`  and ${more} more that hidden edges go around`)
  if (c.routes && c.overFlowsOnly === null) {
    lines.push('Over declared flows alone there is no route; it is reachable only through hidden-edge flows.')
  }
  return wrapLines(lines)
}

/** The contract's fixed rules, where this answer could be read past them. */
export interface RuleFacts {
  /** The answer lists routes or reached elements in an order, or counts them. */
  ordered: boolean
  /** The model has no hidden-edge flows. */
  noHiddenEdges: boolean
  /** A shown route crosses no boundary. */
  routeWithoutCrossing: boolean
  /** External entities sharing a boundary with what they flow to. */
  externalsWithoutCrossing: number
  /** The answer starts from origins. */
  origins: boolean
}

export function ruleLines(r: RuleFacts): string[] {
  const lines: string[] = []
  if (r.ordered) lines.push('Route order is not likelihood; counts are not a score.')
  if (r.origins) lines.push('An origin is where the question starts, not a statement about attackers.')
  if (r.noHiddenEdges) lines.push("No hidden-edge flows in the model: that is not 'no lateral movement'.")
  if (r.routeWithoutCrossing) lines.push("A route without a boundary crossing is not 'no trust transition'.")
  const e = r.externalsWithoutCrossing
  if (e === 1) lines.push('1 external entity shares a boundary with what it flows to: crossings there are not modelled.')
  else if (e > 1) lines.push(`${e} external entities share a boundary with what they flow to: crossings there are not modelled.`)
  return wrapLines(lines)
}
