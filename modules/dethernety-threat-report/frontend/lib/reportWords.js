// frontend/lib/reportWords.js: the sentences the tabs and the printed report both say, so that they cannot drift apart.
// Pure: which sentence fits, over the view models; the words themselves are in strings.js.

import { START, ZONES } from './strings.js'
import { reasonOf } from './zoneRules.js'

/**
 * Whether and how a crown jewel can be reached from outside.
 * @returns {{ lead: string, path: string, inferred: string, reached: boolean }} the sentence; for a single jewel the
 *   shortest way to it; what to add when that takes an accepted inferred path; and whether one can be reached at all
 */
export function jewelWords(reachability, hasExternal, nameOf) {
  const say = (lead, over = {}) => ({ lead, path: '', inferred: '', reached: false, ...over })
  if (!hasExternal) return say(START.noExternal)
  if (!reachability.hasCrownJewels) return say(START.noJewel)
  if (!reachability.computed) return say(START.jewelUnknown)
  const { reachableCount, jewelCount, inferredOnlyCount, jewels } = reachability
  if (reachableCount === 0) return say(START.jewelNone(reachability))
  const only = inferredOnlyCount > 0 ? START.jewelInferredOnly(inferredOnlyCount, jewelCount) : ''
  if (jewelCount > 1) return say(START.jewelMany(reachability), { inferred: only, reached: true })
  const [jewel] = jewels
  if (jewel.isOrigin) return say(`${START.jewelOutside(jewel.jewelName || '(unnamed)')}.`, { reached: true })
  return say(START.jewelOne(jewel), {
    path: START.shortPath((jewel.shortestPath?.nodes ?? []).map(nameOf)),
    inferred: only || (jewel.shortestViaInferredEdge ? START.jewelInferred : ''),
    reached: true,
  })
}

/**
 * How the data flows stand to the zone rules, on the first tab. Where nothing was judged it says that, never "none".
 * @returns {{ lead: string, judged: boolean, more: string[] }}  whether there are verdicts to look at, and what to add
 */
export function zoneWords(standing, modelGraph, known) {
  if (!known) return { lead: START.zonesUnknown, judged: false, more: [] }
  if ((modelGraph.boundaries ?? []).length === 0) return { lead: ZONES.noBoundaries, judged: false, more: [] }
  return {
    lead: standing.breaks > 0 ? START.breaks(standing) : START.noBreaks,
    judged: true,
    more: [standing.toCheck > 0 ? START.toCheck(standing) : '', standing.unjudged > 0 ? START.unjudged(standing.unjudged) : ''].filter(Boolean),
  }
}

/** Why a place is where it is in the list; empty when nothing sets it apart. */
export const placeWhy = (p) =>
  [
    p.crownJewel ? START.isJewel : '',
    p.entries.length > 0 ? START.entered(p.entries) : '',
    p.passages.length > 0 ? START.passed(p.passages, p.entries) : !p.crownJewel && p.jewelNames.length > 0 ? START.leads(p.jewelNames) : '',
  ].filter(Boolean).map((t) => `${t}.`).join(' ')

/** What to do at a place next. */
export function placeNext(p) {
  if (p.breaks.length > 0) return ZONES.mend(reasonOf(p.breaks[0].verdict))
  if (p.undecided > 0) return START.nextDecide(p.undecided)
  if (!p.hasControl && p.openCount > 0) return START.nextControl
  return START.nextNone
}

/** What the zone rules' numbers leave out, could not judge, or read otherwise than the other tabs do. */
export function zoneFlags(crossings, rows, modelGraph, zoning) {
  // The routes start from every external entity; the rules know only the zone it stands in. One in no boundary they do
  // not judge at all, which the warnings over the tabs say.
  const inner = (modelGraph.components ?? []).filter(
    (c) => c.boundaryId != null && String(c.type ?? '').toLowerCase() === 'external_entity' && !['UNTRUSTED', 'VENDOR'].includes(zoning?.effectiveZones?.[c.boundaryId]?.zone),
  )
  const keys = new Set((crossings.flags ?? []).map((f) => f.key))
  const unclassified = rows.filter((r) => r.unclassified).length
  const inferred = (crossings.setApartFlows ?? []).map((f) => f.flowName || '(unnamed flow)')
  return [
    inner.length > 0 ? ZONES.innerExternals(inner.map((c) => c.name || '(unnamed)')) : '',
    unclassified > 0 ? ZONES.unclassifiedFlows(unclassified) : '',
    keys.has('nesting-cycle') || keys.has('dangling-parent') ? ZONES.brokenNesting : '',
    inferred.length > 0 ? ZONES.inferred(inferred) : '',
  ].filter(Boolean)
}

/** Why the zone rules have nothing to list; a report without zones has nothing it may say on them. */
export const noZoneRows = (modelGraph, known) => {
  if (!known) return START.zonesUnknown
  if ((modelGraph.boundaries ?? []).length === 0) return ZONES.noBoundaries
  return (modelGraph.flows ?? []).length === 0 ? ZONES.noFlows : ZONES.noCrossing
}

/** What a flow carries, in a word. */
export const carriedBy = (r) => (r.sensitivity ? ZONES.sensitivity(r.sensitivity) : r.unclassified || r.data.length > 0 ? ZONES.unclassified : ZONES.noData)
