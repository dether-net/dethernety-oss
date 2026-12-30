// frontend/lib/completenessFlags.js: what the report could not see, over the whole model. A report that looks clean must
// never read as an all-clear when its risky parts were not looked at, so these stand over every tab and before the
// first number of the printed report. Pure; the words are in strings.js.

import { completenessOf, readGapsOf } from '../../src/route-graph'
import { FLAGS } from './strings.js'
import { zonesKnown } from './zoneRules.js'

const listOf = (v) => (Array.isArray(v) ? v : [])

/**
 * @param {object} modelGraph  the report's model graph
 * @param {Array}  ledger      the report's ledger
 * @param {object} zoning      the report's zones
 * @param {object} [reachability]  modeAReachability from outside; without it nothing is said on what it could not work out
 * @returns {Array<{key, label, severity}>}  severity is 'warning', or 'info' where nothing is lost
 */
export function computeCompletenessFlags(modelGraph, ledger, zoning, reachability = null) {
  const components = listOf(modelGraph?.components)
  const noBoundaries = components.length > 0 && listOf(modelGraph?.boundaries).length === 0
  const withFindings = new Set(listOf(ledger).filter((e) => (e.findings ?? []).length > 0).map((e) => e.id))
  const warning = (key, label) => ({ key, label, severity: 'warning' })

  // Something valuable without a single exposure was not looked at; it is not proven sound.
  const unexplored = [
    ...components.filter((c) => c.crownJewel),
    ...listOf(modelGraph?.dataNodes).filter((d) => d.sensitivity != null && d.sensitivity !== 'PUBLIC'),
  ].filter((x) => !withFindings.has(x.id))
  // A component in no boundary has no zone of its own to judge its flows by.
  const orphans = noBoundaries ? [] : components.filter((c) => c.boundaryId == null)
  return [
    ...(noBoundaries ? [warning('no-boundaries', FLAGS.noBoundaries)] : []),
    ...(zonesKnown(zoning, modelGraph) ? [] : [warning('no-zones', FLAGS.noZones)]),
    // Without the routes at all, the first tab says so itself.
    ...(reachability?.computed && reachability.reachableCount > 0 && !reachability.postureComputed ? [warning('between-unknown', FLAGS.betweenUnknown)] : []),
    ...(unexplored.length > 0 ? [warning('under-analyzed-high-value', FLAGS.unexplored(unexplored.map((x) => x.name || '(unnamed)')))] : []),
    ...(orphans.length > 0 ? [warning('orphan-components', FLAGS.orphans(orphans.length))] : []),
    ...readGapFlags(modelGraph),
  ]
}

/**
 * What the model read left out, one flag per kind. The routes, the zones and who runs an element come from the read's
 * model graph, so they lose it; the exposures are read for every element. Who runs an element is told per element, so
 * a lost flow costs it nothing. A report from before the read counted its gaps has none recorded, and says that; its
 * flows that do not join two different components are missing from the routes alone, and flagged apart.
 */
export function readGapFlags(modelGraph) {
  const g = completenessOf(modelGraph)
  const recordedFlows = readGapsOf(modelGraph?.readGaps).droppedFlows
  const unroutableFlows = g.droppedFlows - recordedFlows
  const unrecorded = listOf(modelGraph?.components).length > 0 && modelGraph.readGaps == null
  const names = nameIndex(modelGraph)
  return [
    unrecorded && { key: 'read-gaps-unrecorded', severity: 'info', label: FLAGS.unrecorded },
    recordedFlows > 0 && { key: 'read-dropped-flows', severity: 'warning', label: FLAGS.droppedFlows(recordedFlows) },
    unroutableFlows > 0 && { key: 'read-unroutable-flows', severity: 'warning', label: FLAGS.unroutableFlows(unroutableFlows) },
    g.droppedElements > 0 && { key: 'read-dropped-elements', severity: 'warning', label: FLAGS.droppedElements(g.droppedElements) },
    // The read stops one level past the bound, so the count is of that level only: deeper boundaries are not seen.
    g.boundaryDepthCut > 0 && { key: 'read-boundary-depth', severity: 'warning', label: FLAGS.tooDeep(g.boundaryDepthCut) },
    // Nothing is lost here, a rule was applied; the elements are named so that they can be found.
    g.multiParent.length > 0 && { key: 'read-multi-parent', severity: 'info', label: FLAGS.multiParent(g.multiParent.map((id) => names.get(id) || id)) },
  ].filter(Boolean)
}

/** Element id → name, over the model graph's components and boundaries. */
const nameIndex = (modelGraph) =>
  new Map([...listOf(modelGraph?.components), ...listOf(modelGraph?.boundaries)].filter((x) => x?.id != null && x.name).map((x) => [x.id, x.name]))

/**
 * What a "no route" or "reaches nothing" answer has to add when the read left something out: it may be incomplete.
 * Empty when nothing was left out.
 */
export function routeGapNote(modelGraph) {
  const g = completenessOf(modelGraph)
  return FLAGS.routeGap(g.droppedFlows, g.droppedElements, g.boundaryDepthCut)
}
