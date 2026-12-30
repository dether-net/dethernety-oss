// frontend/lib/reportJson.js: the report as data, for a script to read. The stored report whole, and what the tabs work
// out from it: the coverage facts, the routes to the crown jewels and the zone rules. Its field names are a contract,
// so they stay when the words on the screen change. The report to print is reportHtml.js.

import { aggregateLedger } from './aggregateLedger.js'
import { buildCoverageView } from './coverageMatrix.js'
import { modeAReachability, jewelInferredText } from './reachability.js'
import { computeCrossings, sensitivityLabel } from './boundaryCrossings.js'
import { computeCompletenessFlags, routeGapNote } from './completenessFlags.js'
import { zonesKnown } from './zoneRules.js'

// The coverage view, or null without the coverage facts: then the export has no coverage block.
function coverageForExport(doc, coverage) {
  if (!coverage) return null
  const v = buildCoverageView(coverage, doc?.ledger ?? [], doc?.modelGraph)
  return v.available ? v : null
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// Where the data comes from, and what it is not.
function provenanceFooter(doc, totals) {
  return {
    artifact: 'Dethernety Threat Report',
    modelId: doc.modelId ?? '',
    generatedAt: doc.generatedAt ?? '',
    fingerprint: doc.fingerprint ?? '',
    note:
      'Point-in-time snapshot of the modeled threat model (modeled posture, not a live or deployed-state scan). ' +
      'Findings are not risk-scored into a single number and no coverage percentage is implied.',
    counts: {
      findings: totals.findings,
      live: totals.live,
      dispositioned: totals.dispositioned,
      stale: totals.stale,
      byProvenance: totals.byProvenance,
      // Inferred Path findings (the techniques of an accepted inferred edge), in none of the counts above.
      inferredPathSetApart: totals.inferredPathSetApart,
    },
  }
}

// The coverage export payload — TIER-SEGREGATED, never a rolled-up "covered" and
// never a percentage (the JSON is exactly where that conflation would leak back
// in). Carries the per-technique tier + function + bucket and the off-grid
// caveat counts.
function coverageExport(view) {
  if (!view) return null
  return {
    generatedAt: view.generatedAt,
    // tier-segregated, function-classified counts (NOT a single total, NOT a %)
    bucketsByTier: view.summary,
    // ATT&CK tactics as { id, name, order }, in ATT&CK matrix order.
    tactics: view.tactics,
    techniques: view.rows.map((r) => ({
      techniqueId: r.techniqueId,
      tactics: r.tactics,
      bestTier: r.bestTier,
      function: r.status, // PREVENT | DETECT_ONLY | UNCOVERED
      elementsCovered: r.elementsCovered,
      elementsTotal: r.elementsTotal,
    })),
    offGrid: view.offGrid,
    structuralGaps: view.structuralGaps,
    caveat:
      'Tier-segregated coverage facts (DIRECT / Mitigation / D3FEND). D3FEND is artifact-bridged ' +
      '(broad / low-specificity). No coverage percentage and no single "covered" total are implied; ' +
      'Data and soft/unmapped exposures are off-grid (see offGrid).',
  }
}

// The Reachability export payload — the mode-A (external entry) crown-jewel
// rollup, computed client-side from the snapshot's modelGraph + ledger. Routes
// are serialised as `flowRoutes`, NEVER `attackPaths`; an unreachable jewel
// serialises as "no modeled flow route", never "segmented/safe".
function reachabilityExport(doc) {
  const mg = doc?.modelGraph
  if (!mg || !Array.isArray(mg.components) || mg.components.length === 0) return null
  const a = modeAReachability(mg, doc?.ledger ?? [], { kind: 'external' })
  const onRouteUnknown = (j) => !a.postureComputed && j.reachable && !j.isOrigin
  const readGapNote = routeGapNote(mg)
  if (!a.hasCrownJewels) {
    return { hasCrownJewels: false, note: 'No components marked as crown jewels — reachability not assessed.' }
  }
  if (!a.hasOrigin) {
    return {
      hasCrownJewels: true,
      hasExternalEntry: false,
      note: 'Crown-jewel reachability from external entry: not assessed — no external entry-points are modeled.',
    }
  }
  if (!a.computed) {
    return {
      hasCrownJewels: true,
      computed: false,
      note:
        'Crown-jewel reachability was not computed: the model is too large for the in-browser computation, which ' +
        'stopped at its step budget. Nothing is known about which crown jewels are reachable — this is not "no route".',
    }
  }
  return {
    hasCrownJewels: true,
    computed: true,
    origin: a.originLabel, // "from external entry" (structural; trustLevel dormant)
    hasExternalEntry: a.hasOrigin,
    jewelCount: a.jewelCount,
    reachableCount: a.reachableCount,
    unreachableCount: a.unreachableCount,
    inferredOnlyCount: a.inferredOnlyCount, // reachable only via an inferred edge an operator accepted
    // What the model read left out, when it did: a "no modeled flow route" row may be incomplete.
    ...(readGapNote ? { readGapNote } : {}),
    // False when the on-route posture stopped at its step budget: then the outcomes and hops stand, and the
    // on-route fields of each reachable row are 'not_computed' (unknown, never "none").
    postureComputed: a.postureComputed,
    ...(a.postureComputed
      ? {}
      : {
          postureNote:
            'The live findings on the routes to each crown jewel were not computed: the model is too large for the ' +
            'in-browser computation, which stopped at its step budget. Reachability and hops are complete; the worst ' +
            'threat and the risk-accepted findings on the routes are unknown, not "none".',
        }),
    flowRoutes: a.jewels.map((j) => ({
      jewel: j.jewelName,
      reachable: j.reachable,
      isOrigin: j.isOrigin, // the jewel is itself an origin: no route to it, so nothing on one
      route: j.reachable ? { minHops: j.minHops, crossings: j.crossingCount } : 'no modeled flow route',
      // 'not_computed' on a row whose on-route posture stopped at its step budget: unknown, never "none".
      worstOnRoute: onRouteUnknown(j) ? 'not_computed' : j.reachable ? (j.worstOnRoute.band ?? null) : null,
      riskAcceptedOnRoute: onRouteUnknown(j) ? 'not_computed' : j.riskAccepted,
      staleRiskAcceptedOnRoute: onRouteUnknown(j) ? 'not_computed' : j.staleRiskAccepted,
      viaInferredEdge: j.viaInferredEdge,
      onlyViaInferredEdge: j.onlyViaInferredEdge,
      // "via inferred edge (<tier>, grants <privilege>)" — what the inferred edges on its routes record.
      inferredEdgeLabel: j.inferredLabel || null,
      // The words the view shows for it: "only via …", "… between" or "shortest route via …".
      inferredEdgeText: jewelInferredText(j, a.postureComputed) || null,
      passesThroughStandIn: Boolean(j.passesThroughStandIn),
      inferredEdges: j.inferredEdges,
    })),
    caveat:
      'Flow routes and the threats on them — NOT attack paths. Topological (does not model credential reuse or ' +
      'token theft, except as an inferred edge an operator accepted, which every route using one names). Unreachable = no modeled flow route (a modeling gap), never "segmented/safe". From external ' +
      'entry-points (structural; trustLevel is dormant, never a trust comparison).',
  }
}

// What a flow carries: a known level, data without one, or no data. A missing level never reads as low.
function crossingSensText(g) {
  if (g.sensitivityKnown) return sensitivityLabel(g.maxSensitivity)
  if (g.unclassifiedInMotion) return 'unclassified data'
  return 'no data'
}

// The Boundary-Crossings export payload — the DECLARED-zone data-flow policy
// (per-flow verdicts) + the structural EXIT/ENTER membrane path per crossing,
// computed client-side from the snapshot's modelGraph + ledger + declared zoning.
// A verdict means the model AS DRAWN encodes an illegal crossing — declared
// intent, never a verified-enforcement claim; allowed / no-verdict crossings
// carry no verdict word (absence is the encoding, never a "pass"). Returns null
// when there are no boundaries or flows to evaluate (section omitted).
function boundaryCrossingsExport(doc) {
  const mg = doc?.modelGraph
  if (!mg || !Array.isArray(mg.flows) || !Array.isArray(mg.boundaries)) return null
  if (mg.flows.length === 0 || mg.boundaries.length === 0) return null
  const r = computeCrossings(mg, doc?.ledger ?? [], doc?.zoning ?? { findings: [], effectiveZones: {} })
  // Without zones every flow would look allowed: then nothing is said on the rules, never "does not fail".
  const known = zonesKnown(doc?.zoning, mg)
  const nameOf = ((byId) => (id) => byId.get(id)?.name ?? '(unknown)')(
    new Map((mg.components ?? []).map((c) => [c.id, c])),
  )
  const caveat =
    'DECLARED-zone data-flow policy: per-flow verdicts over the operator’s declared zones / domains / planes / ' +
    'conduits. A verdict means the model AS DRAWN encodes an illegal crossing — declared intent, not verified ' +
    'enforcement, and never a claim the flow cannot occur. Allowed / no-verdict crossings carry no verdict ' +
    '(absence is the encoding, never a “pass”). EXIT/ENTER membranes are containment (boundary nesting), not a ' +
    'trust comparison. No single risk score, no coverage %.'
  // Nothing crosses a membrane, and no declared conduit is in error/dead — an
  // honest "topology, not a segmentation assessment" note (never "segmented/safe").
  if (r.totals.crossingFlows === 0 && r.conduitErrors.length === 0 && r.deadConduits.length === 0) {
    return {
      crossingFlows: 0,
      hiddenEdgeFlowsSetApart: r.totals.hiddenEdgeFlowsSetApart,
      setApartFlows: r.setApartFlows,
      note: 'No modeled flow crosses a boundary membrane as drawn. This reflects the model’s current topology, not a segmentation assessment.',
      flags: r.flags,
      caveat,
    }
  }
  const mapFlow = (g) => ({
    flow: g.flowName || '(unnamed flow)',
    source: nameOf(g.sourceId),
    target: nameOf(g.targetId),
    sensitivity: crossingSensText(g),
    verdict: known && g.verdict
      ? {
          verdict: g.verdict.verdict, // violation | warning | advisory | allowed | null
          declaredZonePair: `${g.verdict.srcZone} ↦ ${g.verdict.tgtZone}`,
          srcZone: g.verdict.srcZone,
          tgtZone: g.verdict.tgtZone,
          domainRel: g.verdict.domainRel,
          planeClass: g.verdict.planeClass,
          conduitClause: g.verdict.conduitClause,
          // Rationale only on escalated rows — allowed rows stay silent.
          detail: g.verdictRank > 0 ? g.verdict.detail || '' : '',
        }
      : null,
    membranes: g.membranes.map((m) => ({
      direction: m.direction, // EXIT | ENTER (containment, never trust)
      boundary: m.boundaryName,
      liveOnBoundary: m.boundaryLiveCount,
      boundaryControl: m.boundaryHasControl,
    })),
    hiddenMembranes: g.hiddenMembranes,
    onFlowLive: g.flowLiveCount,
    onFlowWorstBand: g.flowWorstBand,
    onFlowControl: g.flowHasControl,
  })
  return {
    // Per-flow verdict rollup (counts, never a score). `fails` = any violation or
    // conduit error — the model-level pass/advisory framing. Null, as each verdict and the
    // conduit errors, when the report holds no zones to judge by.
    zonesKnown: known,
    policy: known ? r.policy : null,
    totals: r.totals,
    // Hidden-edge flows set apart (inferred attack paths, never crossings), named.
    setApartFlows: r.setApartFlows,
    // Signal- or verdict-bearing crossings, verdict-severity-first ranked.
    worklist: r.crossings.map(mapFlow),
    // Zero-signal, allowed/no-verdict crossings (the muted tail) — present, never dropped.
    underModeled: { count: r.underModeledCount, flows: r.underModeled.map((g) => g.flowName || '(unnamed flow)') },
    // Declared conduits that authorize an illegal crossing (fail-closed — a conduit
    // never legalizes a violation).
    conduitErrors: !known ? null : r.conduitErrors.map((c) => ({
      source: c.sourceName,
      peer: c.peerName,
      declaredZonePair: `${c.srcZone} ↦ ${c.tgtZone}`,
      dead: c.dead,
      detail: c.detail,
    })),
    // Legally declared conduits with no matching modeled flow (dead intent — muted).
    deadConduits: r.deadConduits.map((c) => ({
      source: c.sourceName,
      peer: c.peerName,
      justification: c.unreviewable ? null : c.justification,
      unreviewable: c.unreviewable,
    })),
    flags: r.flags,
    caveat,
  }
}

/** The stored report and what is worked out from it, as JSON; a part that has nothing to work on is null. */
export function buildJsonExport(doc, coverage = null) {
  const { totals } = aggregateLedger(doc?.ledger ?? [], doc?.modelGraph)
  const cov = coverageExport(coverageForExport(doc, coverage))
  const reach = reachabilityExport(doc)
  const boundaryCrossings = boundaryCrossingsExport(doc)
  return JSON.stringify(
    {
      snapshot: doc,
      // The model-wide completeness flags the header shows, so a reader learns them before any count.
      completenessFlags: computeCompletenessFlags(doc?.modelGraph, doc?.ledger ?? [], doc?.zoning),
      coverage: cov,
      reachability: reach,
      boundaryCrossings,
      provenance: provenanceFooter(doc, totals),
    },
    null,
    2,
  )
}

/** Saves it; `coverage` is the coverage facts, or null. */
export function exportJson(doc, coverage = null) {
  const stamp = (doc?.generatedAt ?? '').replace(/[:.]/g, '-') || 'snapshot'
  downloadBlob(buildJsonExport(doc, coverage), `threat-report-${stamp}.json`, 'application/json')
}
