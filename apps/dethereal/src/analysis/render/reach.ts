/**
 * A reach answer as lines: the reached components grouped by the boundary they sit in, each numbered by its place in
 * the result (by hops, then id) and with its hop count, a capped number in all and "and N more" for the rest; then, for
 * forward reach, each crown jewel listed with its outcome, and when the answer lists only some, "showing N of M" with
 * the outcome counts over all of them.
 * Hops are counted, never called effort; a component reachable only through hidden-edge flows says so.
 */

import type { ElementRef, ReachResult } from '../graph/contract.js'
import { noRouteCaveats, outcomeLines } from './header.js'
import { named, type ShortId } from './names.js'
import { wrapLines } from './wrap.js'

/** The most reached components listed; the rest are counted. */
export const REACH_SHOWN = 20
const NAME_MAX = 28
const OUTSIDE = 'outside any boundary'

function hopWords(hops: number, hopsOverFlows: number | null): string {
  const base = `${hops} hop${hops === 1 ? '' : 's'}`
  if (hopsOverFlows === null) return `${base}, only through hidden-edge flows`
  return hopsOverFlows === hops ? base : `${base}, ${hopsOverFlows} over declared flows`
}

/**
 * `openCandidates`: the hidden-edge candidates not yet reviewed, or null when not known; a jewel with no route gets
 * the caveats that keep it from reading as safe.
 */
export function reachLines(result: ReachResult, short: ShortId, openCandidates: number | null, shown = REACH_SHOWN): string[] {
  const el = (id: string): ElementRef | undefined => result.elements[id]
  const name = (id: string) => named(el(id)?.name ?? id, id, short, NAME_MAX)
  const lines: string[] = []

  const listed = result.reached.items.slice(0, shown)
  const groups = new Map<string, { label: string; items: string[] }>()
  // Each reached component carries its place in the result, the number a finding cites, whatever group it is shown in.
  listed.forEach((item, i) => {
    const ref = el(item.elementId)
    const key = ref?.boundaryId ?? ''
    const label = ref?.boundaryId ? named(ref.boundaryName ?? ref.boundaryId, ref.boundaryId, short, NAME_MAX) : OUTSIDE
    const group = groups.get(key) ?? { label, items: [] }
    group.items.push(`    ${i}  ${name(item.elementId)} (${hopWords(item.hops, item.hopsOverFlows)})`)
    groups.set(key, group)
  })
  lines.push(listed.length ? 'Reached, by boundary:' : 'Reached: none listed.')
  for (const { label, items } of groups.values()) lines.push(`  ${label}`, ...items)
  const more = result.reached.total - listed.length
  if (more > 0) lines.push(`  and ${more} more`)

  for (const jewel of result.jewels.items) {
    const target = `Crown jewel ${name(jewel.elementId)}`
    if (jewel.outcome === 'route' && !jewel.targetIsOrigin && jewel.hops !== null) {
      lines.push(`${target}: Route found, ${hopWords(jewel.hops, jewel.hopsOverFlows)}.`)
    } else {
      lines.push(...outcomeLines({
        target, outcome: jewel.outcome, targetIsOrigin: jewel.targetIsOrigin, shortestHops: jewel.hops,
        maxHops: result.applied.maxHops, reachableOverFlows: jewel.hopsOverFlows !== null,
      }, jewel.outcome === 'no_route' ? noRouteCaveats(result.gaps, openCandidates) : []))
    }
  }
  const { items, total, byOutcome } = result.jewels
  if (total > items.length) {
    // The jewels listed are the first in outcome order; the counts cover every one.
    lines.push(
      `Crown jewels: showing ${items.length} of ${total}; in all, ${byOutcome.route} with a route, ` +
        `${byOutcome.beyond_max_hops} beyond the cap, ${byOutcome.no_route} with no route.`,
    )
  }
  return wrapLines(lines)
}
