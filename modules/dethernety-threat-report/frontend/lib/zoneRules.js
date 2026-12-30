// frontend/lib/zoneRules.js: the Zone rules tab's rows. Pure, over computeCrossings: the verdicts are the zone policy's
// own, and this only sorts them into what a person has to do. The zones are what the person set; a verdict is about the
// drawing, never proof of what a network lets through.

import { SENSITIVITY_RANK } from './boundaryCrossings.js'
import { ZONES } from './strings.js'


export const GROUPS = Object.freeze(['break', 'check', 'rest'])

/** What the tab shows and how: the shell keeps it, so a tab change loses nothing. */
export const newZonesState = () => ({ list: 'flows', selectedId: null, rest: false })

/**
 * Whether the report holds the zones of the model's boundaries. A report from before they were kept, or one whose zones
 * could not be worked out, holds none; its flows would all look allowed, so nothing may be said on them.
 */
export const zonesKnown = (zoning, modelGraph) => (modelGraph?.boundaries ?? []).length === 0 || Object.keys(zoning?.effectiveZones ?? {}).length > 0

const groupOf = (v) => (v?.verdict === 'violation' ? 'break' : v?.verdict === 'warning' || v?.verdict === 'advisory' ? 'check' : 'rest')

/** Why the policy judged a flow as it did, as a key of the texts; null for one it has nothing to say on. */
export function reasonOf(v) {
  if (!v) return null
  const { verdict, srcZone, tgtZone, planeClass, domainRel, conduitClause } = v
  if (verdict === 'violation') {
    if (tgtZone === 'VENDOR') return 'toPartner'
    if (tgtZone === 'UNTRUSTED') return 'toInternet'
    if (srcZone === 'UNTRUSTED') return 'fromInternet'
    if (srcZone === 'VENDOR') return 'fromPartner'
    if (domainRel === 'cross' && tgtZone === 'RESTRICTED') return 'otherFunctionToRestricted'
    return 'skipsZone'
  }
  if (verdict === 'warning') {
    if (tgtZone === 'UNTRUSTED') return 'approvedToInternet'
    if (srcZone === 'UNTRUSTED') return 'internetNoChannel'
    if (srcZone === 'VENDOR') return 'partnerNoChannel'
    if (planeClass === 'management') return 'managementNoChannel'
    return 'functionNoChannel'
  }
  if (verdict === 'advisory') return planeClass === 'management' ? 'managementIntoRestricted' : 'restrictedCallsOut'
  if (verdict === 'allowed') return conduitClause === 'required-present' ? 'allowedByChannel' : 'allowed'
  return 'notJudged'
}

/** Whether approving the channel would end what is said on the flow. */
export const mendedByChannel = (reason) =>
  ['toPartner', 'toInternet', 'internetNoChannel', 'partnerNoChannel', 'managementNoChannel', 'functionNoChannel'].includes(reason)

/**
 * @param {object} crossings  computeCrossings(modelGraph, ledger, zoning)
 * @param {object} modelGraph
 * @returns one row per flow that crosses a boundary, those with one reason side by side
 */
export function zoneRows(crossings, modelGraph) {
  const componentById = new Map((modelGraph?.components ?? []).map((c) => [c.id, c]))
  const dataOf = new Map()
  for (const d of modelGraph?.dataNodes ?? []) {
    for (const holder of new Set(d.handledBy ?? [])) dataOf.set(holder, [...(dataOf.get(holder) ?? []), { id: d.id, name: d.name || '(unnamed)', sensitivity: d.sensitivity ?? null }])
  }
  const rows = [...(crossings?.crossings ?? []), ...(crossings?.underModeled ?? [])].map((g) => ({
    id: g.flowId,
    name: g.flowName || '(unnamed flow)',
    source: { id: g.sourceId, name: componentById.get(g.sourceId)?.name || '(unnamed)', boundaryId: componentById.get(g.sourceId)?.boundaryId ?? null },
    target: { id: g.targetId, name: componentById.get(g.targetId)?.name || '(unnamed)', boundaryId: componentById.get(g.targetId)?.boundaryId ?? null },
    group: groupOf(g.verdict),
    reason: reasonOf(g.verdict),
    /** What the rules say on it, in words. */
    say: ZONES.reason(reasonOf(g.verdict), g.verdict),
    verdict: g.verdict,
    illegalChannel: g.verdict?.conduitClause === 'error',
    sensitivity: g.maxSensitivity,
    unclassified: g.unclassifiedInMotion,
    data: (dataOf.get(g.flowId) ?? []).sort((a, b) => (SENSITIVITY_RANK[b.sensitivity] ?? 0) - (SENSITIVITY_RANK[a.sensitivity] ?? 0) || a.name.localeCompare(b.name)),
    openCount: g.flowLiveCount,
    worst: g.flowWorstBand,
    hasControl: g.flowHasControl,
    boundaries: g.membranes.map((m) => ({ id: m.boundaryId, name: m.boundaryName, enters: m.direction === 'ENTER', openCount: m.boundaryLiveCount, hasControl: m.boundaryHasControl })),
    moreBoundaries: g.hiddenMembranes,
  }))
  // What is said on most flows leads, and its flows stay together under it; else the order is computeCrossings' own, by
  // verdict, data and exposures.
  const said = new Map()
  for (const [i, r] of rows.entries()) said.set(r.say, { count: (said.get(r.say)?.count ?? 0) + 1, first: said.get(r.say)?.first ?? i })
  return rows.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || said.get(b.say).count - said.get(a.say).count || said.get(a.say).first - said.get(b.say).first)
}

/** The channels worth a look: those the rules do not allow, then those no drawn flow uses. */
export const channelRows = (crossings) => [
  ...(crossings?.conduitErrors ?? []).map((c) => ({ ...c, key: `${c.sourceId}>${c.peerId}`, allowed: false })),
  ...(crossings?.deadConduits ?? []).map((c) => ({ ...c, key: `${c.sourceId}>${c.peerId}`, allowed: true })),
]

/** The notes on how zones are set, one per boundary and kind, by kind. */
