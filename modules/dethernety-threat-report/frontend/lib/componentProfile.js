// frontend/lib/componentProfile.js: all the report knows on one element, whatever kind it is, for the element window.
// Pure, over the stored report.
//
// The boundaries around it come from the same `makeStackResolver` the zone rules use, and its exposures from the same
// `aggregateLedger` as the Exposures tab, so the window and the tabs cannot disagree. Zones are what the person set, or
// what a boundary takes over from the one around it. An element's controls are its own: none is credited to the data it
// holds, and none of the data's to it.

import { whoRunsItView } from './whoRunsIt.js'
import { aggregateLedger, isHiddenEdgeFlow, isSetApart, markSetApart } from './aggregateLedger.js'
import {
  makeStackResolver,
  postureOf,
  ROOT,
  maxSensitivity,
  SENSITIVITY_RANK,
} from './boundaryCrossings.js'

// Boundary-name sort for the conduit lists.
const byPeerName = (a, b) => String(a.peerName).localeCompare(String(b.peerName))

// One ledger element's group as the Exposures tab has it (the annotated live/dispositioned
// partition), or an empty one: aggregateLedger drops an element without findings.
const groupOf = (ledgerEl) =>
  aggregateLedger(ledgerEl ? [ledgerEl] : []).groups[0] ?? { live: [], dispositioned: [], supportingControls: ledgerEl?.supportingControls ?? [], liveCount: 0, dispositionedCount: 0 }

/**
 * Synthesise the element window for an element.
 *
 * @param {string} elementId
 * @param {{ ledger: Array, modelGraph: object, zoning?: object, operation?: object }} doc
 * @returns {object} the element window view model (see fields below)
 */
export function computeComponentProfile(elementId, { ledger, modelGraph, zoning, operation } = {}) {
  const mg = modelGraph && typeof modelGraph === 'object' ? modelGraph : {}
  const components = Array.isArray(mg.components) ? mg.components : []
  const boundaries = Array.isArray(mg.boundaries) ? mg.boundaries : []
  const flows = Array.isArray(mg.flows) ? mg.flows : []
  const dataNodes = Array.isArray(mg.dataNodes) ? mg.dataNodes : []
  const ledgerArr = markSetApart(ledger, mg)
  const ledgerById = new Map(ledgerArr.map((e) => [e.id, e]))

  // Declared effective zone per boundary (the authoritative declared/inherited/default
  // resolution from the snapshot). Absent on a pre-zoning snapshot; the declared
  // planes/domains/conduits still come from the modelGraph node.
  const effectiveZones = zoning && typeof zoning === 'object' ? (zoning.effectiveZones ?? {}) : {}
  const effectiveZoneOf = (bid) => effectiveZones[bid] ?? null // { zone, source, from? } | null

  const comp = components.find((c) => c.id === elementId)
  const bound = boundaries.find((b) => b.id === elementId)
  const dataN = dataNodes.find((d) => d.id === elementId)
  const flow = flows.find((f) => f.id === elementId)
  const ledgerEl = ledgerById.get(elementId)
  const found = Boolean(comp || bound || dataN || flow || ledgerEl)

  const type =
    ledgerEl?.type ??
    (comp ? 'Component' : bound ? 'SecurityBoundary' : dataN ? 'Data' : flow ? 'DataFlow' : '(unknown)')
  const name =
    comp?.name ?? bound?.name ?? dataN?.name ?? flow?.name ?? ledgerEl?.name ?? '(unknown element)'

  // The element's own free-text description and the class it instantiates (name +
  // description), gathered into the modelGraph node at generate time. Any may be
  // absent (no description authored, or no class assigned) — the profile renders
  // these only when present, never an empty "Class · —" line.
  const mgNode = comp ?? bound ?? dataN ?? flow ?? null
  const element = {
    id: elementId,
    name,
    type,
    crownJewel: comp?.crownJewel === true,
    description: mgNode?.description ?? null,
    className: mgNode?.className ?? null,
    classDescription: mgNode?.classDescription ?? null,
    sensitivity: dataN ? (dataN.sensitivity ?? null) : null,
    /** What an accepted inferred path records on itself; null for any other element. */
    inferred: isHiddenEdgeFlow(flow) ? { tier: flow.hiddenEdge.tier ?? null, grantedPrivilege: flow.hiddenEdge.grantedPrivilege ?? null } : null,
    found,
  }

  const { stackOfComponent, stackOfBoundary, boundaryById } = makeStackResolver(mg)

  // Boundary context — the ancestor stack (innermost-first) + each boundary's own
  // posture. A Component walks from its containing boundary; a SecurityBoundary
  // walks from itself (its own context includes itself); Data / DataFlow have no
  // direct boundary membership ⇒ no stack.
  let stack = []
  if (type === 'Component') stack = stackOfComponent(elementId)
  else if (type === 'SecurityBoundary') stack = stackOfBoundary(elementId)
  const boundaryContext = stack
    .filter((b) => b !== ROOT)
    .map((bid) => {
      const p = postureOf(ledgerById.get(bid))
      return {
        id: bid,
        name: boundaryById.get(bid)?.name ?? '(unknown boundary)',
        liveCount: p.liveCount,
        worstBand: p.worstBand,
        hasControl: p.hasControl,
        // The resolved effective zone; null when the snapshot has no zoning block.
        zone: effectiveZoneOf(bid)?.zone ?? null,
      }
    })

  // The element's own exposure posture — identical partition to the Exposures tab.
  const own = groupOf(ledgerEl)
  const ownExposures = {
    live: own.live,
    dispositioned: own.dispositioned,
    liveCount: own.liveCount,
    dispositionedCount: own.dispositionedCount,
    // Those of an accepted inferred path, which no count of the report holds.
    setApartCount: (ledgerEl?.findings ?? []).filter(isSetApart).length,
  }

  // Data sub-block — each Data this element HANDLES, with its sensitivity and its
  // OWN exposures (joined from the ledger). This element's coverage stays its own;
  // the Data node's controls are not credited to it, nor its to the Data. Sorted
  // by sensitivity rank desc, then name. (For a Data target this is empty — the
  // element IS the data; its exposures show in ownExposures.)
  const dataHandled = dataNodes
    .filter((d) => Array.isArray(d.handledBy) && d.handledBy.includes(elementId))
    .map((d) => ({ id: d.id, name: d.name ?? '(unnamed)', sensitivity: d.sensitivity ?? null, liveCount: postureOf(ledgerById.get(d.id)).liveCount }))
    .sort((a, b) => {
      const r = (SENSITIVITY_RANK[b.sensitivity] ?? 0) - (SENSITIVITY_RANK[a.sensitivity] ?? 0)
      if (r !== 0) return r
      return String(a.name).localeCompare(String(b.name))
    })

  // Cross-type id → display name (every element class), reused by the handled-by
  // resolver below and the 1-hop neighbour resolver further down.
  const nameById = new Map([
    ...components.map((c) => [c.id, c.name]),
    ...boundaries.map((b) => [b.id, b.name]),
    ...dataNodes.map((d) => [d.id, d.name]),
    ...ledgerArr.map((e) => [e.id, e.name]),
  ])

  // Inverse of the data sub-block: for a DATA target, the elements that HANDLE it
  // (its `handledBy` topology) — components / data flows / security boundaries —
  // each with its own posture, drillable to its element window. This is the
  // relational context a Data profile would otherwise lack (the forward
  // `dataHandled` block above covers
  // the handling element → its Data; this covers Data → its handlers). A
  // since-removed handler that no longer resolves is marked so the view renders it
  // non-clickable rather than a dead link. Empty for non-Data targets.
  const typeById = new Map([
    ...flows.map((f) => [f.id, 'DataFlow']),
    ...dataNodes.map((d) => [d.id, 'Data']),
    ...boundaries.map((b) => [b.id, 'SecurityBoundary']),
    ...components.map((c) => [c.id, 'Component']),
    ...ledgerArr.filter((e) => e.type).map((e) => [e.id, e.type]),
  ])
  let handledByElements = []
  if (type === 'Data' && dataN && Array.isArray(dataN.handledBy)) {
    const seen = new Set()
    for (const hid of dataN.handledBy) {
      if (!hid || seen.has(hid)) continue
      seen.add(hid)
      const p = postureOf(ledgerById.get(hid))
      handledByElements.push({
        id: hid,
        name: nameById.get(hid) ?? '(not in snapshot)',
        type: typeById.get(hid) ?? '(unknown)',
        resolved: nameById.has(hid),
        liveCount: p.liveCount,
        worstBand: p.worstBand,
        hasControl: p.hasControl,
      })
    }
    handledByElements.sort(
      (a, b) =>
        String(a.type).localeCompare(String(b.type)) ||
        String(a.name).localeCompare(String(b.name)),
    )
  }

  // 1-hop flow neighbours. For a Component: every flow with this element as an
  // endpoint → the OTHER endpoint, with direction + carried sensitivity. For a
  // DataFlow target: its two endpoints. Boundary / Data ⇒ none (flows connect
  // components). Each neighbour is drillable to its own element window — UNLESS it can't be
  // resolved in the snapshot (a since-removed / non-component endpoint), in which
  // case it's marked unresolved so the view renders it as non-clickable rather
  // than a dead "(unknown)" link. Resolve across every element type, not just
  // components, so a boundary/data endpoint isn't silently mislabeled (uses the
  // `nameById` map built above).
  const resolveNeighbour = (id) => ({
    id,
    name: nameById.get(id) ?? '(not in snapshot)',
    resolved: nameById.has(id),
  })
  let neighbours = []
  if (type === 'Component') {
    for (const f of flows) {
      let direction = null
      let neighbourId = null
      if (f.sourceId === elementId && f.targetId) {
        direction = 'outbound'
        neighbourId = f.targetId
      } else if (f.targetId === elementId && f.sourceId) {
        direction = 'inbound'
        neighbourId = f.sourceId
      }
      if (!neighbourId) continue
      const nb = resolveNeighbour(neighbourId)
      neighbours.push({
        flowId: f.id,
        flowName: f.name ?? '',
        direction,
        neighbourId,
        neighbourName: nb.name,
        neighbourResolved: nb.resolved,
        inferred: isHiddenEdgeFlow(f), // an inferred edge an operator accepted, not a modeled flow
        maxSensitivity: maxSensitivity(f.sensitivities),
      })
    }
  } else if (type === 'DataFlow' && flow) {
    for (const [dir, nid] of [
      ['source', flow.sourceId],
      ['target', flow.targetId],
    ]) {
      if (!nid) continue
      const nb = resolveNeighbour(nid)
      neighbours.push({
        flowId: flow.id,
        flowName: flow.name ?? '',
        direction: dir,
        neighbourId: nid,
        neighbourName: nb.name,
        neighbourResolved: nb.resolved,
        inferred: isHiddenEdgeFlow(flow),
        maxSensitivity: maxSensitivity(flow.sensitivities),
      })
    }
  }
  neighbours.sort(
    (a, b) => String(a.direction).localeCompare(String(b.direction)) ||
      String(a.neighbourName).localeCompare(String(b.neighbourName)),
  )

  // Trust-zoning detail for a SecurityBoundary target: the resolved effective zone + its
  // source (declared / inherited-from / default), the boundary's declared planes + domains,
  // and its declared conduits (approved channels) — OUTBOUND (this boundary → peer) plus the
  // INBOUND mirror (peers that declare a conduit reaching this boundary), each drillable. This
  // is the per-boundary counterpart to the per-flow policy on the Zone rules tab; declared
  // intent, never an enforced permission. Null for non-boundary targets.
  let zoningDetail = null
  if (type === 'SecurityBoundary' && bound) {
    const ez = effectiveZoneOf(elementId)
    const outboundConduits = (Array.isArray(bound.conduits) ? bound.conduits : [])
      .filter((c) => c?.peerId && c.direction === 'OUTBOUND')
      .map((c) => ({
        peerId: c.peerId,
        peerName: boundaryById.get(c.peerId)?.name ?? '(not in snapshot)',
        peerResolved: boundaryById.has(c.peerId),
        justification: c.justification ?? null,
      }))
      .sort(byPeerName)
    const inboundConduits = []
    for (const ob of boundaries) {
      if (ob.id === elementId) continue
      for (const c of ob.conduits ?? []) {
        if (c?.direction === 'OUTBOUND' && c.peerId === elementId) {
          inboundConduits.push({
            peerId: ob.id,
            peerName: ob.name ?? '(unknown boundary)',
            peerResolved: true,
            justification: c.justification ?? null,
          })
        }
      }
    }
    inboundConduits.sort(byPeerName)
    zoningDetail = {
      effectiveZone: ez?.zone ?? null,
      zoneSource: ez?.source ?? null, // 'declared' | 'inherited' | 'default' | null (no zoning block)
      inheritedFromName: ez?.from ? (boundaryById.get(ez.from)?.name ?? null) : null,
      planes: Array.isArray(bound.planes) ? bound.planes : [],
      domains: Array.isArray(bound.domains) ? bound.domains : [],
      outboundConduits,
      inboundConduits,
    }
  }

  // What stands directly in a boundary: its boundaries, then its components.
  const inside =
    type === 'SecurityBoundary'
      ? [
          ...boundaries.filter((b) => b.parentBoundaryId === elementId).map((b) => ({ ...b, type: 'SecurityBoundary' })),
          ...components.filter((c) => c.boundaryId === elementId).map((c) => ({ ...c, type: 'Component' })),
        ].map((x) => ({ id: x.id, name: x.name || '(unnamed)', type: x.type, ...postureOf(ledgerById.get(x.id)) }))
      : []

  return {
    element,
    boundaryContext,
    inside,
    zoning: zoningDetail,
    // Components and boundaries only: nothing here says who runs a flow or a data item.
    whoRuns: comp || bound ? whoRunsItView(operation, elementId) : null,
    ownExposures,
    dataHandled,
    handledByElements,
    controls: own.supportingControls,
    neighbours,
  }
}

/**
 * Where an element is on the model, as PlaceMap's `place`: a component with its data flows, a flow by itself, a boundary,
 * or for a data item, which has no shape of its own, all that hold it.
 *
 * @param {object} profile  computeComponentProfile
 * @param {object} modelGraph
 * @param {Set<string>} brokenFlowIds  the flows that break a zone rule
 */
export function mapPlace(profile, modelGraph, brokenFlowIds) {
  const { id, name, type } = profile.element
  const held = (kind) => new Set(profile.handledByElements.filter((h) => h.type === kind).map((h) => h.id))
  const [holders, holderFlows] = [held('Component'), held('DataFlow')]
  const flows = (modelGraph?.flows ?? []).filter((f) => (type === 'Component' ? f.sourceId === id || f.targetId === id : f.id === id || holderFlows.has(f.id)))
  return {
    id: type === 'Component' ? id : null,
    name,
    flows,
    breaks: flows.filter((f) => brokenFlowIds.has(f.id)),
    at: [...holders],
    boundaries: type === 'SecurityBoundary' ? [id] : [...held('SecurityBoundary')],
  }
}
