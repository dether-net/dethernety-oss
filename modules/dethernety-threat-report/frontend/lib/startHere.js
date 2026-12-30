// frontend/lib/startHere.js: the first tab's list of places. Pure, over the snapshot and the report's own engines.
//
// A place is one component with the data flows it answers for: the flows that go into it, and those it sends to an
// external entity. So each exposure on a component or a flow is counted at one place. The order comes from where a
// place sits in the drawing, then from broken zone rules, then from counts of different exposures. It is never a
// likelihood, an impact or a score, and no place is ever called safe.

import { aggregateLedger, isHiddenEdgeFlow } from './aggregateLedger.js'

const listOf = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
const isExternal = (c) => String(c?.type ?? '').toLowerCase() === 'external_entity'

/** What the tab shows: the shell keeps it, so a tab change loses nothing. */
export const newStartState = () => ({ selectedId: null })

/** The groups, in their order on the screen. */
export const GROUPS = Object.freeze(['outside', 'route', 'elsewhere'])

/** Different names among exposures of one band: two parallel flows with one exposure do not count twice. */
const namesIn = (findings, band) => new Set(findings.filter((f) => f.band === band).map((f) => f.name)).size
const countIn = (findings, band) => findings.filter((f) => f.band === band).length

/** The place a flow belongs to: the component it goes into, or the one it leaves when it goes to an external entity.
 *  Null between two external entities. */
function ownerOf(flow, componentById) {
  const source = componentById.get(flow.sourceId)
  const target = componentById.get(flow.targetId)
  if (target && !isExternal(target)) return target.id
  if (source && !isExternal(source)) return source.id
  return null
}

/**
 * For each component that every route of some way passes: the first such crown jewel, the entities whose routes to it
 * all pass there, and whether drawn flows alone lead from each of them. One jewel is what a place tells, and it keeps
 * this small however many ways there are.
 */
function passagesOf(ways) {
  const byComponent = new Map()
  for (const w of ways) {
    for (const id of w.chokeIds) {
      const known = byComponent.get(id)
      if (!known) byComponent.set(id, { jewelId: w.jewelId, originIds: [w.originId], drawn: w.drawn })
      else if (known.jewelId === w.jewelId) {
        known.originIds.push(w.originId)
        known.drawn &&= w.drawn
      }
    }
  }
  return byComponent
}

/**
 * @param {object} input
 * @param {Array} input.ledger the snapshot's ledger
 * @param {object} input.modelGraph  the snapshot's model graph
 * @param {object} input.crossings  computeCrossings(modelGraph, ledger, zoning)
 * @param {object} input.reachability  modeAReachability from the external entities
 * @param {Array} [input.ways]  waysToJewels: what every drawn route from an entity to a jewel passes
 */
export function computeStartHere({ ledger, modelGraph, crossings, reachability, ways = [] }) {
  const passages = passagesOf(ways)
  const { totals, groups } = aggregateLedger(ledger, modelGraph)
  const openOf = new Map(groups.map((g) => [g.id, g.live]))
  const controlsOf = new Map(listOf(ledger).map((e) => [e.id, listOf(e.supportingControls)]))
  const components = listOf(modelGraph?.components)
  const componentById = new Map(components.map((c) => [c.id, c]))
  const nameOf = (id) => componentById.get(id)?.name || '(unnamed)'

  const verdictOf = new Map([...listOf(crossings?.crossings), ...listOf(crossings?.underModeled)].map((g) => [g.flowId, g.verdict]))

  const places = new Map()
  for (const c of components) {
    if (isExternal(c)) continue
    places.set(c.id, { id: c.id, name: nameOf(c.id), crownJewel: c.crownJewel === true, flows: [], entries: [] })
  }
  let externalOpen = components.filter(isExternal).reduce((n, c) => n + (openOf.get(c.id)?.length ?? 0), 0)
  for (const f of listOf(modelGraph?.flows)) {
    const place = places.get(ownerOf(f, componentById))
    if (!place) {
      externalOpen += openOf.get(f.id)?.length ?? 0
      continue
    }
    const flow = { id: f.id, name: f.name || '(unnamed flow)', sourceId: f.sourceId, targetId: f.targetId, verdict: verdictOf.get(f.id) ?? null }
    place.flows.push(flow)
    // An accepted inferred path is no drawn way in.
    if (f.targetId === place.id && isExternal(componentById.get(f.sourceId)) && !isHiddenEdgeFlow(f)) {
      place.entries.push({ sourceName: nameOf(f.sourceId) })
    }
  }

  const onRoute = reachability?.routeElementToJewels
  const list = [...places.values()].map((p) => {
    const own = openOf.get(p.id) ?? []
    const onFlows = p.flows.flatMap((f) => openOf.get(f.id) ?? [])
    const all = [...own, ...onFlows]
    const breaks = p.flows.filter((f) => f.verdict?.verdict === 'violation')
    const urgent = countIn(all, 'critical') + countIn(all, 'high') > 0 || breaks.length > 0
    const jewels = [...(onRoute?.get?.(p.id) ?? [])].filter((id) => id !== p.id)
    const passage = passages.get(p.id)
    let group = 'elsewhere'
    if (urgent && p.entries.length > 0) group = 'outside'
    else if (urgent && (p.crownJewel || jewels.length > 0)) group = 'route'
    return {
      ...p,
      group,
      breaks,
      jewelNames: jewels.map(nameOf),
      passages: (passage?.originIds ?? []).map((id) => ({ originName: nameOf(id), jewelName: nameOf(passage.jewelId), drawn: passage.drawn })),
      own: { critical: countIn(own, 'critical'), high: countIn(own, 'high') },
      onFlows: { critical: countIn(onFlows, 'critical'), high: countIn(onFlows, 'high') },
      openCount: all.length,
      criticalNames: namesIn(all, 'critical'),
      highNames: namesIn(all, 'high'),
      undecided: all.filter((f) => f.lifecycle === 'pending' && (f.band === 'critical' || f.band === 'high')).length,
      hasControl: [p.id, ...p.flows.map((f) => f.id)].some((id) => (controlsOf.get(id)?.length ?? 0) > 0),
      elementIds: [p.id, ...p.flows.map((f) => f.id)],
    }
  })
  list.sort(
    (a, b) =>
      GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) ||
      Number(b.breaks.length > 0) - Number(a.breaks.length > 0) ||
      b.criticalNames - a.criticalNames ||
      b.highNames - a.highNames ||
      a.name.localeCompare(b.name),
  )

  const elements = listOf(ledger)
  const openIn = (type) => groups.filter((g) => g.type === type).reduce((n, g) => n + g.liveCount, 0)
  const apart = { boundaries: openIn('SecurityBoundary'), data: openIn('Data'), external: externalOpen }
  // The exposures are read for every element, also for one the model graph had to leave out.
  const leftOut = totals.live - list.reduce((n, p) => n + p.openCount, 0) - apart.boundaries - apart.data - apart.external
  return {
    standing: {
      open: totals.live,
      critical: groups.reduce((n, g) => n + countIn(g.live, 'critical'), 0),
      high: groups.reduce((n, g) => n + countIn(g.live, 'high'), 0),
      onElements: groups.filter((g) => g.liveCount > 0).length,
      notReviewed: totals.byLifecycle.pending,
      setAside: totals.dispositioned,
      again: totals.stale,
      claims: groups.filter((g) => g.compensatingClaimNoControl).length,
      breaks: crossings?.policy?.violations ?? 0,
      toCheck: (crossings?.policy?.warnings ?? 0) + (crossings?.policy?.advisories ?? 0),
      unjudged: [...verdictOf.values()].filter((v) => !v).length,
      elements: elements.length,
      withControl: elements.filter((e) => listOf(e.supportingControls).length > 0).length,
    },
    groups: GROUPS.map((key) => ({ key, places: list.filter((p) => p.group === key) })).filter((g) => g.places.length > 0),
    // Counted at no place, so the sums stay whole.
    apart: { ...apart, leftOut },
    hasExternal: components.some(isExternal),
  }
}
