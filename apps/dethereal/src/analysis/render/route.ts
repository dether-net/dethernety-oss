/**
 * A graph route as lines: one element per line, numbered, and before each element after the first the edges of its
 * hop and the boundaries it crosses. A hop lists at most three of its parallel edges (a declared flow first, then a
 * hidden edge); the rest are counted, "and N more parallel". Hidden-edge flows are named as such, with their
 * confidence ("confidence", never impact), and called accepted only when a verified local decision matches.
 *
 *       1  Internet client [ext]  external entity
 *            -> flow HTTPS requests [f1]  sensitivity: not recorded
 *               ENTER DMZ [dmz]
 *       2  API gateway [gw]
 *
 * A route of at most three hops may be shown as one chain instead, when it fits in 76 columns.
 */

import type { BoundaryRef, EdgeRef, ElementRef, HiddenEdgeFlow, Hop, Route } from '../graph/contract.js'
import { cutEnd, named, type ShortId } from './names.js'
import { neutral } from './neutral.js'
import { widthOf } from './width.js'
import { wrapLines } from './wrap.js'

const NAME_MAX = 36
const BOUNDARY_MAX = 24
const VALUE_MAX = 30
const EDGE = ' '.repeat(7)
const EDGE_BODY = ' '.repeat(10)
/** The widest a short chain may be. */
export const CHAIN_MAX = 76
/** The most hops a short chain may have. */
export const CHAIN_HOPS = 3

export interface RouteContext {
  readonly elements: Readonly<Record<string, ElementRef>>
  readonly boundaries: Readonly<Record<string, BoundaryRef>>
  readonly edges: Readonly<Record<string, EdgeRef>>
  readonly hiddenEdgeFlows: Readonly<Record<string, HiddenEdgeFlow>>
  readonly short: ShortId
  /** Whether a verified local decision accepted this hidden-edge flow. */
  readonly accepted: (flow: HiddenEdgeFlow) => boolean
}

/** The words after an element: what kind of component it is when that matters to the question, and the jewel mark. */
function elementTags(e: ElementRef | undefined): string[] {
  if (!e) return ['not in this answer']
  const tags: string[] = []
  if (e.type === 'EXTERNAL_ENTITY') tags.push('external entity')
  if (e.flags.includes('representedModel')) tags.push('stand-in for another model, not traversed')
  if (e.flags.includes('unclassified')) tags.push('unclassified')
  if (e.crownJewel) tags.push('CROWN JEWEL')
  return tags
}

function elementName(id: string, ctx: RouteContext, max = NAME_MAX): string {
  return named(ctx.elements[id]?.name ?? id, id, ctx.short, max)
}

function values(list: readonly string[]): string {
  const shown = list.map((s) => cutEnd(neutral(s), VALUE_MAX)).filter((s) => s.trim())
  return shown.length ? shown.join(', ') : 'not recorded'
}

/** A flow's sensitivity levels; UNCLASSIFIED is handled data of an unknown level, never a low one. */
function sensitivityWords(levels: readonly string[]): string {
  return values(levels.map((l) => (l === 'UNCLASSIFIED' ? 'level unknown' : l)))
}

function hiddenEdgeLines(edge: { id: string; name: string }, ctx: RouteContext): string[] {
  const flow = ctx.hiddenEdgeFlows[edge.id]
  const kind = flow?.kind ? cutEnd(neutral(flow.kind), VALUE_MAX) : 'kind not recorded'
  // A decision is matched by kind: with no kind known, nothing can say it was reviewed.
  const review = flow && flow.kind && ctx.accepted(flow) ? 'accepted' : 'not known whether reviewed'
  const details = [
    flow?.tier ? `confidence ${cutEnd(neutral(flow.tier), 12)}` : 'confidence not recorded',
    `privilege ${flow?.grantedPrivilege ? cutEnd(neutral(flow.grantedPrivilege), VALUE_MAX) : 'not recorded'}`,
    `techniques ${flow?.techniqueIds.length ? flow.techniqueIds.map((t) => cutEnd(neutral(t), 12)).join(' ') : 'none recorded'}`,
  ]
  return [`${EDGE}-> HIDDEN EDGE ${named(edge.name, edge.id, ctx.short, NAME_MAX)} ${kind}  ${review}`, `${EDGE_BODY}${details.join('  ')}`]
}

/** The edges and crossings of the hop into an element. */
export function hopLines(hop: Hop, ctx: RouteContext): string[] {
  const lines: string[] = []
  for (const id of hop.via?.edgeIds ?? []) {
    const edge = ctx.edges[id] ?? { id, name: id, basis: 'flow' as const, sourceId: '', targetId: '', sensitivities: [] }
    if (edge.basis === 'inferred') lines.push(...hiddenEdgeLines(edge, ctx))
    else lines.push(`${EDGE}-> flow ${named(edge.name, edge.id, ctx.short, NAME_MAX)}  sensitivity: ${sensitivityWords(edge.sensitivities)}`)
  }
  const more = hop.via ? hop.via.edgeCount - hop.via.edgeIds.length : 0
  if (more > 0) lines.push(`${EDGE_BODY}and ${more} more parallel`)
  if (hop.crossings.length) {
    const boundary = (id: string) => named(ctx.boundaries[id]?.name ?? id, id, ctx.short, BOUNDARY_MAX)
    lines.push(EDGE_BODY + hop.crossings.map((c) => `${c.op} ${boundary(c.boundaryId)}`).join('  '))
  }
  return lines
}

/** The route as numbered element lines with hop lines between them, wrapped to 80 columns. */
export function routeLines(route: Route, ctx: RouteContext): string[] {
  const lines: string[] = []
  route.hops.forEach((hop, i) => {
    if (i > 0) lines.push(...hopLines(hop, ctx))
    lines.push([`  ${i + 1}  ${elementName(hop.elementId, ctx)}`, ...elementTags(ctx.elements[hop.elementId])].join('  '))
  })
  return wrapLines(lines)
}

/**
 * The route as one chain, `A [a] -> B [b] -(hidden edge)-> C [c] JEWEL`, when it has at most three hops and fits in
 * 76 columns; null otherwise, and the route is shown line by line.
 */
export function shortChain(route: Route, ctx: RouteContext): string | null {
  if (route.hopCount > CHAIN_HOPS) return null
  let chain = ''
  route.hops.forEach((hop, i) => {
    if (i > 0) chain += hop.via?.basis === 'inferred' ? ' -(hidden edge)-> ' : ' -> '
    chain += elementName(hop.elementId, ctx, 20)
    if (ctx.elements[hop.elementId]?.crownJewel) chain += ' JEWEL'
  })
  const line = `  ${chain}`
  return widthOf(line) <= CHAIN_MAX ? line : null
}
