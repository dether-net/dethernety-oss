/**
 * The dossier's blocks over plain fact records: an element block, and the edge block that goes before each element
 * after the first. Words carry the meaning; "controls assigned" is never "mitigated"; a missing value is "not
 * recorded", never left out.
 *
 *     3  Orders Service [cmp-12]  process
 *          exposures: 4 pending, 1 confirmed | T1190 T1078
 *          controls assigned: 1 | coverage: not checked per element | monitoring: none recorded
 *          open risks: DT-S-251219-1 (order data read by an outsider)
 */

import { cutEnd, named, type ShortId } from './names.js'
import { neutral } from './neutral.js'
import { wrapLines } from './wrap.js'
import { quotedRiskList, type HeldRisk } from '../risks.js'

/** The widest a name may be in a block line, before its short id. */
const NAME_MAX = 36
const CLASS_MAX = 24
const VALUE_MAX = 30
const BODY = ' '.repeat(7)
const EDGE = ' '.repeat(7)
const EDGE_BODY = ' '.repeat(10)

export interface ExposureCounts {
  pending: number
  confirmed: number
  disposed: number
  stale: number
}

/**
 * The controls assigned to an element. Whether they cover its techniques is not shown: the platform's gap read
 * leaves out the exposures of an element that has a control, so per element it can't be told.
 */
export interface Coverage {
  assigned: number
}

export interface ElementFacts {
  id: string
  name: string
  className: string | null
  crownJewel: boolean
  /** Null: not checked. */
  exposures: ExposureCounts | null
  /** Most frequent first; two are shown. */
  techniques: string[]
  coverage: Coverage
  monitoring: string[]
  /** The open risks whose evidence anchors on the element, newest first; a line only when there are any. */
  openRisks?: HeldRisk[]
}

export interface FlowEdge {
  kind: 'flow'
  id: string
  name: string
  exposures: ExposureCounts | null
  topTechnique: string | null
  encryption: string | null
  authentication: string | null
  sensitivities: string[]
}

export interface HiddenEdge {
  kind: 'hidden'
  id: string
  name: string
  /** The hidden-edge kind, e.g. credential reuse; null when not known. */
  edgeKind: string | null
  tier: 'high' | 'medium' | 'low' | null
  privilege: string | null
  techniques: string[]
  /** Accepted only when a verified local decision matches. */
  accepted: boolean
}

export interface Crossing {
  direction: 'EXIT' | 'ENTER'
  boundaryId: string
  boundaryName: string
  exposures: ExposureCounts | null
}

export interface HopFacts {
  edges: Array<FlowEdge | HiddenEdge>
  crossings: Crossing[]
  /** Parallel edges of the hop the graph answer counts but does not list. */
  moreParallel?: number
}

/** "4 pending, 1 confirmed", "none", or "not checked", with the reason when one is given. */
export function exposureWords(counts: ExposureCounts | null, reason?: string): string {
  if (counts === null) return reason ? `not checked (${neutral(reason)})` : 'not checked'
  const parts = (['pending', 'confirmed', 'disposed', 'stale'] as const).filter((k) => counts[k] > 0).map((k) => `${counts[k]} ${k}`)
  return parts.length ? parts.join(', ') : 'none'
}

/** One value as shown in a block, or "not recorded" when empty. */
function value(v: string | null | undefined): string {
  const shown = v ? cutEnd(neutral(v), VALUE_MAX) : ''
  return shown.trim() ? shown : 'not recorded'
}

function coverageWords(c: Coverage): string {
  return `controls assigned: ${c.assigned} | coverage: not checked per element`
}

function techniqueList(ids: string[]): string {
  return ids.map((t) => cutEnd(neutral(t), 12)).join(' ')
}

/** The techniques after an exposure count: none to show when there are no exposures, else "not recorded" if empty. */
function techniquesAfter(counts: ExposureCounts | null, ids: string[]): string {
  if (ids.length) return ` | ${techniqueList(ids)}`
  const any = counts !== null && counts.pending + counts.confirmed + counts.disposed + counts.stale > 0
  return any ? ' | techniques: not recorded' : ''
}

/** The element block; `index` is the element's place in a route, null for none. */
export function elementBlock(e: ElementFacts, short: ShortId, index: number | null = null, uncheckedReason?: string): string[] {
  const lead = index === null ? '  ' : `  ${index}  `
  const head = [lead + named(e.name, e.id, short, NAME_MAX)]
  head.push(e.className && neutral(e.className).trim() ? cutEnd(neutral(e.className), CLASS_MAX) : 'class not recorded')
  if (e.crownJewel) head.push('CROWN JEWEL')
  const techniques = techniquesAfter(e.exposures, e.techniques.slice(0, 2))
  const monitoring = e.monitoring.map((m) => cutEnd(neutral(m), VALUE_MAX)).filter((m) => m.trim())
  return wrapLines([
    head.join('  '),
    `${BODY}exposures: ${exposureWords(e.exposures, uncheckedReason)}${techniques}`,
    `${BODY}${coverageWords(e.coverage)} | monitoring: ${monitoring.length ? monitoring.join(', ') : 'none recorded'}`,
    ...(e.openRisks?.length ? [`${BODY}open risks: ${quotedRiskList(e.openRisks)}`] : []),
  ])
}

function edgeLines(edge: FlowEdge | HiddenEdge, short: ShortId, uncheckedReason?: string): string[] {
  if (edge.kind === 'flow') {
    const top = techniquesAfter(edge.exposures, edge.topTechnique ? [edge.topTechnique] : [])
    const sensitivities = edge.sensitivities.map((s) => cutEnd(neutral(s), VALUE_MAX)).filter((s) => s.trim())
    return [
      `${EDGE}-> flow ${named(edge.name, edge.id, short, NAME_MAX)}  exposures: ${exposureWords(edge.exposures, uncheckedReason)}${top}`,
      `${EDGE_BODY}encryption: ${value(edge.encryption)}  auth: ${value(edge.authentication)}`,
      `${EDGE_BODY}sensitivity: ${sensitivities.length ? sensitivities.join(', ') : 'not recorded'}`,
    ]
  }
  // A decision is matched by kind, so with no kind known nothing can say it was reviewed.
  const review = edge.accepted && edge.edgeKind ? 'accepted' : 'not known whether reviewed'
  const kind = ` ${edge.edgeKind ? cutEnd(neutral(edge.edgeKind), VALUE_MAX) : 'kind not recorded'}`
  const details = [
    edge.tier ? `confidence ${edge.tier}` : 'confidence not recorded',
    `privilege ${value(edge.privilege)}`,
    `techniques ${edge.techniques.length ? techniqueList(edge.techniques) : 'none recorded'}`,
  ]
  return [
    `${EDGE}-> HIDDEN EDGE ${named(edge.name, edge.id, short, NAME_MAX)}${kind}  ${review}`,
    `${EDGE_BODY}${details.join('  ')}`,
  ]
}

/**
 * The edge block before an element: every edge of the hop (parallel flows are one hop), then every boundary the hop
 * crosses with that boundary's own exposure counts.
 */
export function edgeBlock(hop: HopFacts, short: ShortId, uncheckedReason?: string): string[] {
  const lines = hop.edges.flatMap((edge) => edgeLines(edge, short, uncheckedReason))
  if (hop.moreParallel) lines.push(`${EDGE_BODY}and ${hop.moreParallel} more parallel`)
  if (hop.crossings.length) {
    lines.push(EDGE_BODY + hop.crossings.map((c) => `${c.direction} ${named(c.boundaryName, c.boundaryId, short, 24)}`).join('  '))
    lines.push(`${EDGE_BODY}boundary exposures: ${hop.crossings.map((c) => `${named(c.boundaryName, c.boundaryId, short, 24)} ${exposureWords(c.exposures, uncheckedReason)}`).join('; ')}`)
  }
  return wrapLines(lines)
}
