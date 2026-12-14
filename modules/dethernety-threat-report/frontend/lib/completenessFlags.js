// frontend/lib/completenessFlags.js — model-wide completeness/honesty flags.
//
// The scope-honesty contract: a clean-looking report must NEVER read as an
// all-clear when the truth is "we didn't analyse the risky parts." These are the
// model-wide silent-green guards that the per-view honesty (untriaged counts,
// empty-state guards, Boundary Crossings' own flags, the freshness banner)
// doesn't cover. Pure over the snapshot doc — no Vue, no network, unit-tested.
// Surfaced banner-first (the shell folds them into the ScopeBanner) so a
// reviewer learns them BEFORE reading a reassuring count.

import { completenessOf, readGapsOf } from '../../src/route-graph'

/**
 * @param {object} modelGraph  the snapshot doc's modelGraph (components + dataNodes)
 * @param {Array}  ledger      the raw snapshot ledger (LedgerElement[])
 * @returns {Array<{key,label,severity}>}  same flag shape ScopeBanner / Boundary Crossings use
 */
export function computeCompletenessFlags(modelGraph, ledger) {
  const mg = modelGraph && typeof modelGraph === 'object' ? modelGraph : {}
  const components = Array.isArray(mg.components) ? mg.components : []
  const dataNodes = Array.isArray(mg.dataNodes) ? mg.dataNodes : []
  const els = Array.isArray(ledger) ? ledger : []

  const findingCount = new Map(els.map((e) => [e.id, (e.findings ?? []).length]))
  const hasFindings = (id) => (findingCount.get(id) ?? 0) > 0

  const flags = []

  // Silent-green guard: a HIGH-VALUE element (author-flagged crown jewel, or
  // classified Data) with ZERO modeled exposures is UNDER-ANALYSED, not safe —
  // exactly the case where a green-looking report misleads. Name a few.
  const highValue = [
    ...components.filter((c) => c.crownJewel && !hasFindings(c.id)).map((c) => c.name || '(unnamed)'),
    ...dataNodes.filter((d) => d.sensitivity != null && !hasFindings(d.id)).map((d) => d.name || '(unnamed)'),
  ]
  if (highValue.length > 0) {
    const shown = highValue.slice(0, 3).join(', ')
    flags.push({
      key: 'under-analyzed-high-value',
      severity: 'warning',
      label: `${highValue.length} high-value element${highValue.length === 1 ? '' : 's'} (crown jewel / classified data) with no modeled exposures — under-analyzed, not an all-clear: ${shown}${highValue.length > 3 ? '…' : ''}`,
    })
  }

  // Orphan components — outside any security boundary: segmentation / boundary-
  // crossing analysis can't place them, so their crossings are invisible to the
  // Boundary Crossings view.
  const orphans = components.filter((c) => c.boundaryId == null)
  if (orphans.length > 0) {
    flags.push({
      key: 'orphan-components',
      severity: 'warning',
      label: `${orphans.length} component${orphans.length === 1 ? '' : 's'} outside any security boundary — boundary-crossing analysis can't place ${orphans.length === 1 ? 'it' : 'them'}`,
    })
  }

  flags.push(...readGapFlags(mg))
  return flags
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/**
 * What the model read left out, one flag per kind. Reachability, zoning, the operation block and the boundary
 * crossings run over the read's model graph, so they lose it; the ledger reads every element. The operation block
 * is per element, so a dropped flow costs it nothing and its flag does not name it. A snapshot from
 * before the read counted its gaps has none recorded, so no flag is no proof that nothing was left out there; its
 * flows that do not join two different components are left out of reachability alone, and flagged apart.
 */
export function readGapFlags(modelGraph) {
  const g = completenessOf(modelGraph)
  const recordedFlows = readGapsOf(modelGraph?.readGaps).droppedFlows
  const unroutableFlows = g.droppedFlows - recordedFlows
  const flags = []
  // A snapshot from before the read recorded its gaps: no flag below is no proof that nothing was left out.
  if (Array.isArray(modelGraph?.components) && modelGraph.components.length > 0 && modelGraph.readGaps == null) {
    flags.push({
      key: 'read-gaps-unrecorded',
      severity: 'info',
      label: 'This report was generated before threat report 2.6.0: what the model read left out was not recorded, and components standing in for another model are not marked — Recreate to check',
    })
  }
  const unseen = 'Reachability, zones and Boundary Crossings do not include'
  if (recordedFlows > 0) {
    flags.push({
      key: 'read-dropped-flows',
      severity: 'warning',
      label: `${plural(recordedFlows, 'data flow was', 'data flows were')} left out of the model graph — each needs exactly one source and one target, two different components of this model; ${unseen} ${recordedFlows === 1 ? 'it' : 'them'} (${recordedFlows === 1 ? 'its' : 'their'} findings stay in the ledger)`,
    })
  }
  if (unroutableFlows > 0) {
    flags.push({
      key: 'read-unroutable-flows',
      severity: 'warning',
      label: `${plural(unroutableFlows, 'data flow', 'data flows')} in this report ${unroutableFlows === 1 ? 'does' : 'do'} not join two different components of the model; Reachability does not include ${unroutableFlows === 1 ? 'it' : 'them'} — regenerate the report to read the model again`,
    })
  }
  if (g.droppedElements > 0) {
    flags.push({
      key: 'read-dropped-elements',
      severity: 'warning',
      label: `${plural(g.droppedElements, 'element was', 'elements were')} left out of the model graph (a missing or malformed id); Reachability, zones, who runs it and Boundary Crossings do not include ${g.droppedElements === 1 ? 'it' : 'them'}`,
    })
  }
  if (g.boundaryDepthCut > 0) {
    flags.push({
      key: 'read-boundary-depth',
      severity: 'warning',
      // The read stops one level past the bound, so the count is of that level only: deeper boundaries are not seen.
      label: `The model nests deeper than the 50 levels the read follows: ${plural(g.boundaryDepthCut, 'boundary', 'boundaries')} one level past them ${g.boundaryDepthCut === 1 ? 'is' : 'are'} left out of the model graph, with everything inside`,
    })
  }
  if (g.multiParent.length > 0) {
    const n = g.multiParent.length
    // Nothing is lost, a placement rule was applied: information, named so the elements can be found.
    const names = nameIndex(modelGraph)
    const shown = g.multiParent.slice(0, 3).map((id) => names.get(id) || id).join(', ')
    flags.push({
      key: 'read-multi-parent',
      severity: 'info',
      label: `${plural(n, 'element sits', 'elements sit')} in several boundaries; the report places ${n === 1 ? 'it' : 'each'} in one of them by a fixed rule (a component in the boundary with the lowest id; a boundary under its outermost parent, then the lowest id), so crossings and zones follow that one: ${shown}${n > 3 ? '…' : ''}`,
    })
  }
  return flags
}

/** Element id → name, over the model graph's components and boundaries. */
function nameIndex(modelGraph) {
  const names = new Map()
  for (const list of [modelGraph?.components, modelGraph?.boundaries]) {
    for (const e of Array.isArray(list) ? list : []) if (e?.id != null && e.name) names.set(e.id, e.name)
  }
  return names
}

/**
 * The note a "no route" or "reaches nothing" result carries when the model read left flows or elements out of the
 * model graph: the result is over what was read, so it may be incomplete. Empty when nothing was left out.
 */
export function routeGapNote(modelGraph) {
  const g = completenessOf(modelGraph)
  const parts = [
    g.droppedFlows ? plural(g.droppedFlows, 'data flow', 'data flows') : '',
    g.droppedElements ? plural(g.droppedElements, 'element', 'elements') : '',
    g.boundaryDepthCut ? `${plural(g.boundaryDepthCut, 'boundary', 'boundaries')} too deep, with what is inside` : '',
  ].filter(Boolean)
  if (parts.length === 0) return ''
  return `${parts.join(', ')} left out of the model graph, so this result may be incomplete — see the scope banner`
}
