// frontend/lib/report.js: a stored report as the tabs and the printed report read it. Pure.

import { dedupeLedgerElements, markSetApart } from './aggregateLedger.js'

/**
 * The parts every calculation reads, each of them there also for a report from before it was kept.
 *
 * @param {object} doc  the stored report
 * @param {(ledger: Array) => Array} [edit]  lays what was decided since over the ledger
 * @returns {{ modelGraph: object, ledger: Array, zoning: object }}  the ledger holds each element once, so that a
 *   duplicated node of the source model counts once, and marks the findings of accepted inferred paths
 */
export function readReport(doc, edit = (ledger) => ledger) {
  const modelGraph = { boundaries: [], components: [], flows: [], dataNodes: [], ...(doc?.modelGraph ?? {}) }
  return {
    modelGraph,
    ledger: markSetApart(edit(dedupeLedgerElements(doc?.ledger ?? [])), modelGraph),
    zoning: { findings: [], effectiveZones: {}, ...(doc?.zoning ?? {}) },
  }
}
