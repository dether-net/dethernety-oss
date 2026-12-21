// frontend/lib/exportReport.js — JSON + self-contained printable HTML export of
// a threat-report snapshot. Module-owned (the download/HTML pattern is
// reimplemented here, NOT imported from any other module). The HTML is fully
// self-contained: inline <style>, hard-coded hex colors (never var(--v-theme-*),
// which a standalone file can't resolve), no external assets — open it anywhere,
// browser Print → PDF.
//
// buildJsonExport / buildHtmlExport are pure (string in, string out) → unit
// tested. downloadBlob is the standalone export's only DOM touch. When the platform offers its report
// kit, exportHtml builds the report through it instead (buildKitReport), with the
// installation's brand, the analysis's report details and the model diagram.

import { WHO_RUNS_COPY, entryTexts, hasOperationToShow } from './whoRunsIt.js'
import { aggregateLedger, dispositionKindLabel, lifecycleStatus } from './aggregateLedger.js'
import { buildCoverageView } from './coverageMatrix.js'
import { modeAReachability, jewelInferredText } from './reachability.js'
import { cleanProse } from './exposureDetail.js'
import { computeCrossings, sensitivityLabel } from './boundaryCrossings.js'
import { MODULE_NAME, MODULE_VERSION } from './moduleInfo.js'
import { computeCompletenessFlags, routeGapNote } from './completenessFlags.js'

// The Coverage & Gaps view for export, or null when coverage-tools wasn't deployed (the
// matrix simply doesn't appear in the export). Built from the LIVE coverage facts
// joined to the snapshot ledger — the same honesty layer the UI uses.
function coverageForExport(doc, coverage) {
  if (!coverage) return null
  const v = buildCoverageView(coverage, doc?.ledger ?? [], doc?.modelGraph)
  return v.available ? v : null
}

// Hex band colors (self-contained — no theme variables).
const BAND_HEX = {
  critical: '#c0392b',
  high: '#e67e22',
  medium: '#c9a200',
  low: '#7f8c8d',
  unknown: '#95a5a6',
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// Trigger a browser download of `content` as `filename`. The single DOM touch.
export function downloadBlob(content, filename, mime) {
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

// The provenance footer fields shared by both formats — honest about what the
// snapshot is and is not.
function provenanceFooter(doc, totals) {
  return {
    artifact: 'Dethernety Threat Report — residual-risk ledger',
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

// Zone-chip ramp (self-contained hex — the ordinal exposure ramp blue→violet;
// VENDOR off-gradient warm, UNTRUSTED cool). Mirrors the in-app `.trd-zone--*`
// palette. A zone is a DECLARED exposure position, never a safety verdict.
const ZONE_HEX = {
  UNTRUSTED: '#5b8bb0',
  PUBLIC: '#5877bd',
  EXPOSED: '#6168c4',
  INTERNAL: '#7a5fc0',
  RESTRICTED: '#9455bb',
  VENDOR: '#a08154',
}

// Verdict → accent hex. Allowed / no-verdict crossings carry NO accent (absence
// is the encoding — never a green "pass"). Error shares the violation tone.
const VERDICT_HEX = { violation: '#a02020', error: '#a02020', warning: '#8a5a00', advisory: '#7f7f7f' }

// The chip label the in-app view shows for a flow's carried sensitivity: a known
// level, the honest "unclassified in motion" gap, or "no data". Null sensitivity
// NEVER reads as low. Mirrors BoundaryCrossings.vue's sensChipLabel.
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
    verdict: g.verdict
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
    // conduit error — the model-level pass/advisory framing.
    policy: r.policy,
    totals: r.totals,
    // Hidden-edge flows set apart (inferred attack paths, never crossings), named.
    setApartFlows: r.setApartFlows,
    // Signal- or verdict-bearing crossings, verdict-severity-first ranked.
    worklist: r.crossings.map(mapFlow),
    // Zero-signal, allowed/no-verdict crossings (the muted tail) — present, never dropped.
    underModeled: { count: r.underModeledCount, flows: r.underModeled.map((g) => g.flowName || '(unnamed flow)') },
    // Declared conduits that authorize an illegal crossing (fail-closed — a conduit
    // never legalizes a violation).
    conduitErrors: r.conduitErrors.map((c) => ({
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

// JSON export: the raw snapshot doc + a provenance footer + the tier-segregated
// coverage facts + the Reachability rollup + the Boundary-Crossings / data-flow
// policy (each when available).
export function buildJsonExport(doc, coverage = null) {
  const { totals } = aggregateLedger(doc?.ledger ?? [], doc?.modelGraph)
  const cov = coverageExport(coverageForExport(doc, coverage))
  const reach = reachabilityExport(doc)
  const boundaryCrossings = boundaryCrossingsExport(doc)
  return JSON.stringify(
    {
      snapshot: doc,
      // The model-wide completeness flags the in-app banner shows, so a reader learns them before any count.
      completenessFlags: computeCompletenessFlags(doc?.modelGraph, doc?.ledger ?? []),
      coverage: cov,
      reachability: reach,
      boundaryCrossings,
      provenance: provenanceFooter(doc, totals),
    },
    null,
    2,
  )
}

// A band chip: filled in the standalone export; outlined in the report kit's, so the band still reads when the page is
// printed without background graphics.
function bandChip(band, text, outlined) {
  const color = BAND_HEX[band] ?? BAND_HEX.unknown
  return outlined
    ? `<span class="band band-o" style="color:${color};border-color:${color}">${esc(text)}</span>`
    : `<span class="band" style="background:${color}">${esc(text)}</span>`
}

function findingRowHtml(f, muted, outlined = false) {
  const prov = f.provenance === 'USER' ? 'USER' : 'SYSTEM'
  const disp = muted
    ? `<td>${esc(dispositionKindLabel(f.dispositionKind))}${
        f.stale ? ' <span class="stale">⚠ stale</span>' : ''
      }${f.dispositionReason ? `<div class="reason">${esc(f.dispositionReason)}</div>` : ''}</td>`
    : ''
  // Live-confirmed (AFFIRMED) findings stay in the 5-column live table (no Disposition
  // column). Surface their affirmation reason + stale flag INLINE in the Finding cell —
  // otherwise a stale affirmed row silently contradicts totals.stale and reads as fresh.
  const liveNote =
    !muted && f.dispositionKind === 'AFFIRMED'
      ? `${f.stale ? ' <span class="stale">⚠ stale</span>' : ''}${
          f.dispositionReason ? `<div class="reason">${esc(f.dispositionReason)}</div>` : ''
        }`
      : ''
  // A reviewed-and-confirmed (AFFIRMED + attributed) live row earns a Confirmed marker
  // so it reads distinctly from an un-triaged pending row, mirroring the in-app chip.
  const confirmedTag =
    !muted && lifecycleStatus(f) === 'confirmed'
      ? ' <span class="confirmed">Confirmed</span>'
      : ''
  // The exposure's own description, baked into the snapshot, rendered as a muted
  // sub-line so the flat HTML report carries the same narrative the dialog shows.
  // (The full structured detail — mitigations / detection / references / tags —
  // travels in the complete JSON export, which serialises the raw snapshot.)
  const desc = cleanProse(f.description)
  const descLine = desc ? `<div class="fdesc">${esc(desc)}</div>` : ''
  // A finding about held data names the data items it is about (the short form; the JSON carries every one).
  const aboutLine = f.aboutText ? `<div class="about">${esc(f.aboutText)}</div>` : ''
  return `<tr class="${muted ? 'disposed' : ''}">
    <td>${bandChip(f.band, f.band, outlined)}</td>
    <td class="score">${f.score == null ? '—' : esc(f.score)}</td>
    <td>${esc(f.name)}${confirmedTag}${aboutLine}${liveNote}${descLine}</td>
    <td class="vector">${esc(f.attackVector ?? '')}</td>
    <td class="prov">${prov}</td>
    ${disp}
  </tr>`
}

function groupHtml(g, outlined = false) {
  const controls = g.supportingControls.length
    ? `<p class="controls">Controls present (${g.supportingControls.length}): ${g.supportingControls
        .map((c) => esc(c.name))
        .join(', ')}</p>`
    : ''
  const liveRows = g.live.map((f) => findingRowHtml(f, false, outlined)).join('')
  const dispRows = g.dispositioned.map((f) => findingRowHtml(f, true, outlined)).join('')
  return `<section class="element">
    <h3>${esc(g.name)} <span class="etype">${esc(g.type)}</span></h3>
    ${controls}
    ${
      g.live.length
        ? `<table><thead><tr><th>Band</th><th>Score</th><th>Finding</th><th>Vector</th><th>Source</th></tr></thead><tbody>${liveRows}</tbody></table>`
        : '<p class="none">No open findings.</p>'
    }
    ${
      g.dispositioned.length
        ? `<h4>Dispositioned (${g.dispositioned.length})</h4>
           <table class="disposed-table"><thead><tr><th>Band</th><th>Score</th><th>Finding</th><th>Vector</th><th>Source</th><th>Disposition</th></tr></thead><tbody>${dispRows}</tbody></table>`
        : ''
    }
  </section>`
}

// The section titles, shared by both HTML forms.
const TITLES = {
  coverage: 'MITRE Coverage & Gaps',
  reachability: 'Crown-Jewel Reachability',
  boundaryCrossings: 'Boundary Crossings',
  ledger: 'Residual-Risk Ledger',
}

// Coverage section HTML — tier-segregated counts + a per-technique table carrying
// tier + function, plus the off-grid caveat. Never a % or a single "covered".
function coverageHtml(view) {
  if (!view) return ''
  return `<h2>${esc(TITLES.coverage)}</h2>
  ${coverageBody(view)}`
}

export function coverageBody(view) {
  const s = view.summary
  const rows = view.rows
    .map(
      (r) => `<tr>
        <td>${esc(r.techniqueId)}</td>
        <td>${esc(r.tactics.map((t) => t.name).join(', '))}</td>
        <td>${esc(r.bestTier ?? 'UNCOVERED')}</td>
        <td>${esc(r.status)}</td>
        <td class="score">${r.elementsCovered}/${r.elementsTotal}</td>
      </tr>`,
    )
    .join('')
  const offgrid = []
  if (view.offGrid.softCount) offgrid.push(`${view.offGrid.softCount} soft/unmapped (no ATT&CK mapping)`)
  if (view.offGrid.dataMappedCount) offgrid.push(`${view.offGrid.dataMappedCount} Data exposures (off-grid — not charted)`)
  if (view.offGrid.dispositionedExcluded) offgrid.push(`${view.offGrid.dispositionedExcluded} dispositioned (excluded from live grid)`)
  const inferred = view.offGrid.inferredPathSetApart
  if (inferred) offgrid.push(`${inferred} inferred-path exposure${inferred === 1 ? '' : 's'} set apart`)
  for (const cls of view.structuralGaps) offgrid.push(`structural gap: no control supports any ${cls}`)
  return `<div class="summary">
    <p>Tier-segregated (never a % or a single “covered”): <strong>${s.directPrevent}</strong> DIRECT-prevent ·
      <strong>${s.directDetect}</strong> DIRECT-detect · <strong>${s.mitigation}</strong> Mitigation ·
      <strong>${s.d3fend}</strong> D3FEND (broad/inferred) · <strong>${s.detectOnly}</strong> detect-only ·
      <strong>${s.uncovered}</strong> uncovered · <strong>${s.soft}</strong> soft/unmapped</p>
    ${offgrid.length ? `<p class="none">Off-grid: ${offgrid.map(esc).join(' · ')}</p>` : ''}
  </div>
  ${
    rows
      ? `<table><thead><tr><th>Technique</th><th>Tactics</th><th>Best tier</th><th>Function</th><th>Covered/Total</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="none">No live Component/DataFlow exposure maps to an ATT&amp;CK technique.</p>'
  }`
}

// Reachability section HTML — the mode-A crown-jewel rollup. Routes are "flow
// routes", unreachable reads "no modeled flow route" (never "safe"); hex-only.
function reachabilityHtml(doc) {
  const body = reachabilityBody(doc)
  return body ? `<h2>${esc(TITLES.reachability)}</h2>${body}` : ''
}

function reachabilityBody(doc) {
  const r = reachabilityExport(doc)
  if (!r) return ''
  if (r.hasCrownJewels === false || r.hasExternalEntry === false || r.computed === false) {
    return `<p class="none">${esc(r.note)}</p>`
  }
  const rows = r.flowRoutes
    .map(
      (fr) => `<tr>
        <td>${esc(fr.jewel)}</td>
        <td>${fr.reachable ? `reachable${fr.inferredEdgeText ? ` · ${esc(fr.inferredEdgeText)}` : ''}${fr.passesThroughStandIn ? ' · passes through a stand-in' : ''}` : 'no modeled flow route'}</td>
        <td class="score">${fr.reachable ? fr.route.minHops : '—'}</td>
        <td class="score">${fr.reachable ? fr.route.crossings : '—'}</td>
        <td>${fr.worstOnRoute === 'not_computed' ? 'not computed' : fr.worstOnRoute ? esc(fr.worstOnRoute) : '—'}</td>
        <td>${fr.riskAcceptedOnRoute === 'not_computed' ? 'not computed' : fr.riskAcceptedOnRoute ? esc(fr.riskAcceptedOnRoute) + (fr.staleRiskAcceptedOnRoute ? ' (stale)' : '') : '—'}</td>
      </tr>`,
    )
    .join('')
  return `
  <div class="summary">
    <p><strong>${r.reachableCount}</strong> of <strong>${r.jewelCount}</strong> crown jewels reachable ${esc(r.origin)}${r.inferredOnlyCount ? ` · ${r.inferredOnlyCount} only via inferred edge` : ''}${r.unreachableCount ? ` · ${r.unreachableCount} unreachable (no modeled flow route)` : ''}</p>${r.readGapNote ? `
    <p class="none">${esc(r.readGapNote)}.</p>` : ''}
    <p class="none">${esc(r.caveat)}</p>${r.postureNote ? `
    <p class="none">${esc(r.postureNote)}</p>` : ''}
  </div>
  <table><thead><tr><th>Crown jewel</th><th>Reachability</th><th>Min hops</th><th>Crossings</th><th>Worst on route</th><th>Risk-accepted on route</th></tr></thead><tbody>${rows}</tbody></table>`
}

// A declared zone chip — outlined, hex-only (self-contained), uppercase. A
// position marker on the exposure ramp, never a safety verdict / never green.
function zoneChipHtml(z) {
  const hex = ZONE_HEX[z] ?? '#777'
  return `<span class="zone" style="color:${hex};border-color:${hex}">${esc(z)}</span>`
}

// A completeness/honesty flag line (warning/error). Mirrors the in-app flags.
function flagHtml(f) {
  if (f.severity === 'info') return `<p class="flag-info">${esc(f.label)}</p>`
  const cls = f.severity === 'error' ? 'flag-error' : 'flag-warn'
  return `<p class="${cls}">⚠ ${esc(f.label)}</p>`
}

// The model-wide completeness flags of the in-app banner, beside the summary.
function completenessHtml(doc) {
  return computeCompletenessFlags(doc?.modelGraph, doc?.ledger ?? []).map(flagHtml).join('')
}

// One worklist crossing block: the declared policy line (zone-pair + verdict +
// conduit token) over the structural EXIT/ENTER membrane path. A left accent bar
// only on non-clean rows (allowed stays neutral — absence is the encoding).
export function crossingHtml(x) {
  const v = x.verdict
  const word = v && VERDICT_HEX[v.verdict] ? v.verdict.toUpperCase() : ''
  const accent = v && VERDICT_HEX[v.verdict] ? VERDICT_HEX[v.verdict] : ''
  const accentStyle = accent ? ` style="border-left:3px solid ${accent}"` : ''
  const verdictBadge = word
    ? ` <span class="verdict" style="color:${accent};border-color:${accent}">${esc(word)}</span>`
    : ''
  const conduitTok =
    v && (v.conduitClause === 'error' || v.conduitClause === 'required-missing')
      ? ` <span class="conduit-tok">conduit: ${v.conduitClause === 'error' ? 'error' : 'missing'}</span>`
      : ''
  const dim = []
  if (v && v.domainRel && v.domainRel !== 'n/a') dim.push(v.domainRel === 'same' ? 'same-domain' : 'cross-domain')
  if (v && v.planeClass === 'management') dim.push('management plane')
  const dimHtml = dim.length ? ` <span class="pdim">· ${dim.map(esc).join(' · ')}</span>` : ''
  const policyLine = v
    ? `<div class="xpolicy"><span class="plabel">declared</span> ${zoneChipHtml(v.srcZone)} <span class="zarrow">↦</span> ${zoneChipHtml(v.tgtZone)}${dimHtml}${verdictBadge}${conduitTok}</div>`
    : ''
  const detail = v && v.detail ? `<div class="xdetail">${esc(v.detail)}</div>` : ''
  const onflow = []
  if (x.onFlowLive > 0) onflow.push(`flow: ${x.onFlowLive} live${x.onFlowWorstBand ? ` (${x.onFlowWorstBand})` : ''}`)
  if (x.onFlowControl) onflow.push('flow control present')
  const onflowHtml = onflow.length ? ` <span class="onflow">${onflow.map(esc).join(' · ')}</span>` : ''
  const membranes = x.membranes
    .map((m) => {
      const weaken = m.liveOnBoundary > 0 ? ` <span class="weaken">⚠ ${m.liveOnBoundary} live on boundary</span>` : ''
      const harden = m.boundaryControl ? ' <span class="harden">✓ boundary control</span>' : ''
      return `<li><span class="dir dir-${esc(m.direction.toLowerCase())}">${esc(m.direction)}</span> ${esc(m.boundary)}${weaken}${harden}</li>`
    })
    .join('')
  const collapsed = x.hiddenMembranes > 0
    ? `<p class="collapsed-note">+${x.hiddenMembranes} outer shared-context membrane${x.hiddenMembranes === 1 ? '' : 's'} collapsed</p>`
    : ''
  return `<section class="xflow"${accentStyle}>
    <div class="xhead"><strong>${esc(x.flow)}</strong>
      <span class="xep">${esc(x.source)} → ${esc(x.target)}</span>
      <span class="xsens">${esc(x.sensitivity)}</span>${onflowHtml}</div>
    ${policyLine}
    ${detail}
    <ul class="membranes">${membranes}</ul>
    ${collapsed}
  </section>`
}

// Boundary-Crossings section HTML — the declared-zone data-flow policy worklist +
// structural membranes, the conduit-error / dead-conduit surfaces, and the honesty
// caveat. Hex-only, self-contained; omitted when there are no boundaries/flows.
function boundaryCrossingsHtml(doc) {
  const body = boundaryCrossingsBody(doc)
  return body ? `<h2>${esc(TITLES.boundaryCrossings)}</h2>${body}` : ''
}

function boundaryCrossingsBody(doc) {
  const x = boundaryCrossingsExport(doc)
  if (!x) return ''
  const flags = (x.flags ?? []).map(flagHtml).join('')
  // The hidden-edge flows set apart, named (an inferred attack path is never a crossing).
  const setApartFlows = x.setApartFlows ?? []
  const setApartText = setApartFlows.length
    ? `${setApartFlows.length} hidden-edge flow${setApartFlows.length === 1 ? '' : 's'} set apart: ${setApartFlows
        .map((f) => esc(f.flowName || '(unnamed flow)') + (f.kind ? ` (${esc(f.kind)})` : ''))
        .join(', ')}`
    : ''
  if (x.crossingFlows === 0) {
    return `${flags}<p class="none">${esc(x.note)}</p>
      ${setApartText ? `<p class="none">${setApartText}</p>` : ''}
      <p class="none">${esc(x.caveat)}</p>`
  }
  const p = x.policy
  const counts = []
  if (p.violations) counts.push(`<span style="color:#a02020">${p.violations} violation${p.violations === 1 ? '' : 's'}</span>`)
  if (p.warnings) counts.push(`<span style="color:#8a5a00">${p.warnings} warning${p.warnings === 1 ? '' : 's'}</span>`)
  if (p.advisories) counts.push(`${p.advisories} advisor${p.advisories === 1 ? 'y' : 'ies'}`)
  counts.push(`<span class="none">${x.totals.underModeledFlows} under-modeled</span>`)
  if (setApartText) counts.push(`<span class="none">${setApartText}</span>`)
  const conduitErrs = x.conduitErrors.length
    ? `<h3 class="cerr-h">${x.conduitErrors.length} declared conduit${x.conduitErrors.length === 1 ? '' : 's'} authorize an illegal crossing — a conduit does not legalize a policy violation</h3>
       ${x.conduitErrors
         .map(
           (c) => `<p class="cerr"><span class="verdict" style="color:#a02020;border-color:#a02020">CONDUIT ERROR</span>
             ${esc(c.source)} <span class="zarrow">${esc(c.declaredZonePair)}</span> ${esc(c.peer)}${c.dead ? ' <span class="dead-tag">dead (no live flow)</span>' : ''}
             <span class="cerr-detail">${esc(c.detail)}</span></p>`,
         )
         .join('')}`
    : ''
  const worklist = x.worklist.map(crossingHtml).join('')
  const underModeled = x.underModeled.count
    ? `<p class="none">Under-modeled (no classified data, no exposures, no controls): ${x.underModeled.flows.map(esc).join(', ')}</p>`
    : ''
  const deadConduits = x.deadConduits.length
    ? `<h3>${x.deadConduits.length} declared conduit${x.deadConduits.length === 1 ? '' : 's'} with no matching modeled flow (dead intent)</h3>
       ${x.deadConduits
         .map(
           (c) => `<p class="deadc">${esc(c.source)} → ${esc(c.peer)} — ${
             c.unreviewable ? '<span class="unrev">no justification — unreviewable</span>' : esc(c.justification)
           }</p>`,
         )
         .join('')}`
    : ''
  return `
  ${flags}
  <div class="summary">
    <p><strong>${x.totals.crossingFlows}</strong> flows pierce membranes · ${counts.join(' · ')}</p>
    <p class="none">${esc(x.caveat)}</p>
  </div>
  ${conduitErrs}
  ${worklist || '<p class="none">No signal-bearing or policy-flagged crossing.</p>'}
  ${underModeled}
  ${deadConduits}`
}

// Who runs each element, as the snapshot froze it. A list of what declares something: a model that declares nothing
// says so, and an older report or a failed resolution says that instead of showing a default.
function whoRunsHtml(doc) {
  return `<h2>${esc(WHO_RUNS_COPY.title)}</h2>${whoRunsBody(doc)}`
}

function whoRunsBody(doc) {
  const title = esc(WHO_RUNS_COPY.title)
  const operation = doc?.operation
  if (!operation || typeof operation !== 'object') return `<p class="none">${esc(WHO_RUNS_COPY.recreate)}</p>`
  if (operation.state !== 'resolved') return `<p class="none">${esc(WHO_RUNS_COPY.unavailable)}</p>`
  const graph = doc?.modelGraph ?? {}
  const nameOf = new Map([...(graph.boundaries ?? []), ...(graph.components ?? [])].map((e) => [e.id, e.name]))
  const rows = Object.keys(operation.elements ?? {})
    .filter((id) => hasOperationToShow(operation.elements[id]))
    .map((id) => [nameOf.get(id) ?? id, entryTexts(operation.elements[id])])
    .sort(([a], [b]) => String(a).localeCompare(String(b)))
    .map(([name, texts]) => `<tr><td>${esc(name)}</td><td>${texts.map(esc).join('<br>')}</td></tr>`)
    .join('')
  return rows
    ? `<table><thead><tr><th>Element</th><th>${title}</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<p class="none">${esc(WHO_RUNS_COPY.noneDeclared)}</p>`
}

const REPORT_TITLE = 'Threat Report — Residual-Risk Ledger'

// The standalone export's page-level rules: its own body, title and footer. The report kit's frame has its own.
const PAGE_CSS = `  body { font-family: system-ui, 'Segoe UI', sans-serif; max-width: 980px; margin: 2rem auto; color: #1a1a1a; padding: 0 1rem; }
  h1 { border-bottom: 3px solid #34495e; padding-bottom: .3rem; }
  footer { margin-top: 2rem; border-top: 1px solid #ddd; padding-top: .6rem; font-size: .72rem; color: #777; }
  code { background: #f0f0f0; padding: 1px 4px; border-radius: 3px; }`

// The section rules both HTML forms share. The report kit's form scopes them under `.threat-report-report`.
const SHARED_CSS = `  h3 { margin: 1.4rem 0 .3rem; }
  .etype { font-size: .7rem; font-weight: 400; color: #777; border: 1px solid #ccc; border-radius: 3px; padding: 1px 5px; vertical-align: middle; }
  table { border-collapse: collapse; width: 100%; margin: .3rem 0 1rem; font-size: .85rem; }
  th, td { border: 1px solid #ddd; padding: 4px 8px; text-align: left; vertical-align: top; }
  th { background: #f4f4f4; }
  .band { display: inline-block; color: #fff; border-radius: 10px; padding: 1px 8px; font-size: .72rem; text-transform: capitalize; }
  .score { text-align: right; font-variant-numeric: tabular-nums; }
  .prov, .vector { font-size: .75rem; color: #555; }
  tr.disposed { opacity: .6; }
  .reason { font-size: .75rem; color: #666; font-style: italic; }
  .fdesc { font-size: .78rem; color: #555; margin: .25rem 0 0; white-space: pre-wrap; }
  .about { font-size: .78rem; color: #555; }
  .stale { color: #c77700; font-weight: 600; }
  .confirmed { font-size: .7rem; color: #0892ad; border: 1px solid #0892ad; border-radius: 3px; padding: 0 .3rem; margin-left: .35rem; vertical-align: middle; }
  .controls { font-size: .8rem; color: #2c7; margin: .2rem 0; }
  .none { color: #888; font-size: .85rem; }
  .summary { background: #f8f8f8; border: 1px solid #e0e0e0; border-radius: 4px; padding: .6rem 1rem; }
  /* Boundary Crossings — declared-zone policy + structural membranes (hex-only). */
  .flag-warn { color: #8a5a00; background: rgba(199,119,0,.1); font-size: .8rem; padding: .3rem .6rem; border-radius: 4px; margin: .3rem 0; }
  .flag-info { opacity: .8; font-size: .8rem; padding: .3rem .6rem; margin: .3rem 0; }
  .flag-error { color: #a02020; background: rgba(192,57,43,.1); font-size: .8rem; padding: .3rem .6rem; border-radius: 4px; margin: .3rem 0; }
  .xflow { border: 1px solid #e0e0e0; border-radius: 5px; padding: .5rem .7rem; margin: 0 0 .55rem; }
  .xhead { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
  .xep { font-size: .78rem; color: #555; }
  .xsens { border: 1px solid #999; color: #555; border-radius: 10px; padding: 0 7px; font-size: .7rem; text-transform: capitalize; }
  .onflow { font-size: .74rem; color: #8a5a00; }
  .xpolicy { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; margin: .35rem 0 0; font-size: .78rem; }
  .plabel { text-transform: uppercase; letter-spacing: .06em; font-size: .62rem; color: #999; }
  .pdim { color: #888; }
  .zone { display: inline-block; border: 1px solid; border-radius: 10px; padding: 0 7px; font-size: .66rem; letter-spacing: .04em; text-transform: uppercase; }
  .zarrow { color: #999; }
  .verdict { font-size: .64rem; font-weight: 700; letter-spacing: .05em; padding: 0 5px; border: 1px solid; border-radius: 3px; }
  .conduit-tok { font-size: .68rem; color: #a02020; }
  .xdetail { font-size: .76rem; color: #555; margin: .25rem 0 0; line-height: 1.45; }
  .membranes { list-style: none; margin: .4rem 0 0; padding: 0; }
  .membranes li { font-size: .82rem; padding: .15rem 0; }
  .dir { display: inline-block; min-width: 3.2rem; text-align: center; border: 1px solid; border-radius: 3px; padding: 0 5px; font-size: .66rem; font-weight: 600; }
  .dir-exit { color: #b9651b; }
  .dir-enter { color: #2c6fbb; }
  .weaken { font-size: .74rem; color: #8a5a00; }
  .harden { font-size: .74rem; color: #4a6a55; }
  .collapsed-note { font-size: .72rem; color: #999; margin: .3rem 0 0; }
  .cerr-h { color: #a02020; }
  .cerr { font-size: .76rem; margin: .35rem 0; }
  .cerr-detail { display: block; color: #666; font-size: .72rem; }
  .dead-tag { color: #8a5a00; border: 1px solid #8a5a00; border-radius: 10px; padding: 0 6px; font-size: .66rem; }
  .deadc { font-size: .78rem; color: #555; margin: .3rem 0; }
  .unrev { color: #8a5a00; }`

// The headline counts: findings, open, dispositioned and stale, the band chips, and the provenance split.
function summaryHtml(totals, outlined) {
  const bandSummary = ['critical', 'high', 'medium', 'low', 'unknown']
    .filter((b) => totals.byBand[b])
    .map((b) => bandChip(b, `${b}: ${totals.byBand[b]}`, outlined))
    .join(' ')
  return `<div class="summary">
    <p><strong>${totals.findings}</strong> findings · <strong>${totals.live}</strong> open · <strong>${totals.dispositioned}</strong> dispositioned${totals.stale ? ` · <span class="stale">${totals.stale} stale</span>` : ''}</p>
    <p>${bandSummary || '<span class="none">No findings.</span>'}</p>
    <p class="prov">Provenance — USER: ${totals.byProvenance.USER} · SYSTEM: ${totals.byProvenance.SYSTEM}</p>
    ${totals.inferredPathSetApart ? `<p class="none">${totals.inferredPathSetApart} inferred-path finding${totals.inferredPathSetApart === 1 ? '' : 's'} set apart</p>` : ''}
  </div>`
}

// Self-contained printable HTML. Pure: (doc, coverage) → string.
export function buildHtmlExport(doc, coverage = null) {
  const { totals, groups } = aggregateLedger(doc?.ledger ?? [], doc?.modelGraph)
  const footer = provenanceFooter(doc, totals)
  const covSection = coverageHtml(coverageForExport(doc, coverage))
  const reachSection = reachabilityHtml(doc)
  const boundarySection = boundaryCrossingsHtml(doc)
  const whoRunsSection = whoRunsHtml(doc)

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(REPORT_TITLE)}</title>
<style>
${PAGE_CSS}
${SHARED_CSS}
</style></head>
<body>
  <h1>${esc(REPORT_TITLE)}</h1>
  ${completenessHtml(doc)}
  ${summaryHtml(totals, false)}
  ${covSection}
  ${reachSection}
  ${boundarySection}
  ${whoRunsSection}
  <h2>${esc(TITLES.ledger)}</h2>
  ${groups.map((g) => groupHtml(g)).join('\n') || '<p class="none">No findings in this model.</p>'}
  <footer>
    <div>${esc(footer.artifact)}</div>
    <div>Model: <code>${esc(footer.modelId)}</code> · Generated: ${esc(footer.generatedAt)} · Fingerprint: <code>${esc(footer.fingerprint)}</code></div>
    <div>${esc(footer.note)}</div>
  </footer>
</body></html>`
}

// The report kit's name for this report: its file name stem, and its wrapper class `threat-report-report`.
const KIT_KIND = 'threat-report'

// The report kit's form of the shared rules: every selector under the report's wrapper, so they cannot restyle the
// frame's cover or footer. Plus the outlined band chip.
export function kitCss() {
  const scoped = SHARED_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((rule) => {
      const open = rule.indexOf('{')
      if (open < 0) return ''
      const selectors = rule
        .slice(0, open)
        .split(',')
        .map((sel) => `.${KIT_KIND}-report ${sel.trim()}`)
        .join(', ')
      return `${selectors} {${rule.slice(open + 1)}}`
    })
    .filter(Boolean)
    .join('\n')
  return [
    scoped,
    `.${KIT_KIND}-report .band-o { background: transparent; border: 1px solid; }`,
    // A summary box is short: printed whole, never split across a page break.
    `.${KIT_KIND}-report .summary { break-inside: avoid; page-break-inside: avoid; }`,
    // Separate borders, each line drawn once inside its own box: collapsed borders straddle the table's edge, which
    // print clips, and WebKit draws some shared lines twice as heavy.
    `.${KIT_KIND}-report table { border-collapse: separate; border-spacing: 0; }`,
    `.${KIT_KIND}-report th, .${KIT_KIND}-report td { border: 0; border-right: 1px solid #ddd; border-bottom: 1px solid #ddd; }`,
    // The left line on each row's first cell, not on the table: where a page break cuts a table, Chrome stretches the
    // table's box to the foot of the page, and a line on it would run on below the last row.
    `.${KIT_KIND}-report th:first-child, .${KIT_KIND}-report td:first-child { border-left: 1px solid #ddd; }`,
    // The top line on the header cells, so a header repeated on the next page carries it too; on the first row where
    // a table has no header.
    `.${KIT_KIND}-report thead th, .${KIT_KIND}-report table > tbody:first-child > tr:first-child > * { border-top: 1px solid #ddd; }`,
  ].join('\n')
}

/**
 * An ISO timestamp as "15 Nov 2026, 10:00 UTC", the report kit's own format. Anything else as given: a time without a
 * zone names no moment, and a date that does not exist would roll into the next month.
 */
export function formatUtc(value) {
  if (!value) return ''
  const text = String(value)
  const zone = text.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/)?.[1]
  const time = zone ? Date.parse(text) : NaN
  if (!Number.isFinite(time)) return text
  const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)))
  if (new Date(time + offset * 60_000).toISOString().slice(0, 10) !== text.slice(0, 10)) return text
  const formatted = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(time)
  return `${formatted} UTC`
}

// The model's diagram from the graph the report stored; a snapshot from before the graph was stored says so instead
// of drawing the live model.
function diagramSection(kit, doc) {
  const graph = doc?.modelGraph
  if (!graph) {
    return { id: 'model', title: 'Model', html: '<p class="none">Recreate the report to include the model diagram.</p>' }
  }
  const crownJewelIds = (graph.components ?? []).filter((c) => c?.crownJewel).map((c) => c.id)
  const drawn = kit.renderModelDiagram(graph, { caption: `Layout as of ${formatUtc(doc?.generatedAt)}`, crownJewelIds })
  return drawn ? { id: 'model', title: 'Model', html: drawn.figure } : null
}

/**
 * The report through the host's report kit: the same sections as the standalone export, in the kit's frame (the
 * brand, the report details on the cover, the facts in a footer block, a print stylesheet), plus the model diagram.
 * Pure but for the kit: (kit, doc, coverage, extras) → string.
 */
export function buildKitReport(
  kit,
  doc,
  coverage = null,
  { brand = null, clientName, exportedAt, exportedBy, reportDetails, stale } = {},
) {
  const { totals, groups } = aggregateLedger(doc?.ledger ?? [], doc?.modelGraph)
  const footer = provenanceFooter(doc, totals)
  const coverageView = coverageForExport(doc, coverage)
  const reachability = reachabilityBody(doc)
  const boundaryCrossings = boundaryCrossingsBody(doc)
  const sections = [
    { id: 'summary', title: 'Summary', html: completenessHtml(doc) + summaryHtml(totals, true) },
    diagramSection(kit, doc),
    coverageView && { id: 'coverage', title: TITLES.coverage, html: coverageBody(coverageView) },
    reachability && { id: 'reachability', title: TITLES.reachability, html: reachability },
    boundaryCrossings && { id: 'boundary-crossings', title: TITLES.boundaryCrossings, html: boundaryCrossings },
    { id: 'who-runs', title: WHO_RUNS_COPY.title, html: whoRunsBody(doc) },
    {
      id: 'ledger',
      title: TITLES.ledger,
      html: groups.map((g) => groupHtml(g, true)).join('\n') || '<p class="none">No findings in this model.</p>',
      pageBreakBefore: true,
    },
  ].filter(Boolean)
  return kit.buildReport({
    kind: KIT_KIND,
    title: REPORT_TITLE,
    locale: 'en',
    brand,
    meta: {
      modelName: doc?.modelName || undefined,
      modelId: doc?.modelId ?? '',
      clientName: clientName || undefined,
      module: { name: MODULE_NAME, version: MODULE_VERSION },
      generatedAt: doc?.generatedAt ?? '',
      fingerprint: doc?.fingerprint || undefined,
      stale: Boolean(stale),
      exportedAt,
      exportedBy: exportedBy || undefined,
      // The analysis's report details as the kit read them: the frame prints what it knows of them.
      reportDetails: reportDetails || undefined,
    },
    cover: { notes: [footer.note] },
    sections,
    css: kitCss(),
  })
}

// Build + download helpers (the verbs the UI calls). `coverage` is the live
// graded-coverage facts (or null) — included in both formats when available.
export function exportJson(doc, coverage = null) {
  const stamp = (doc?.generatedAt ?? '').replace(/[:.]/g, '-') || 'snapshot'
  downloadBlob(buildJsonExport(doc, coverage), `threat-report-${stamp}.json`, 'application/json')
}

/**
 * The HTML export: through the host's report kit when the platform has one (version 1 or later), with the brand, the
 * analysis's report details and the model diagram; otherwise the standalone export, unchanged.
 */
export async function exportHtml(doc, coverage = null, { analysisId = null, stale = false } = {}) {
  const stamp = (doc?.generatedAt ?? '').replace(/[:.]/g, '-') || 'snapshot'
  const kit = globalThis.window?.__HOST_DEPENDENCIES__?.reporting
  if (!kit || !(kit.version >= 1)) {
    downloadBlob(buildHtmlExport(doc, coverage), `threat-report-${stamp}.html`, 'text/html')
    return
  }
  const exportedAt = new Date().toISOString()
  const [brand, details] = await Promise.all([
    kit.brand().catch(() => null),
    analysisId ? kit.reportDetails.get(analysisId).catch(() => null) : null,
  ])
  const report = buildKitReport(kit, doc, coverage, {
    brand,
    clientName: details?.client,
    exportedAt,
    exportedBy: kit.currentUser()?.displayName,
    reportDetails: details,
    stale,
  })
  kit.download(report, { kind: KIT_KIND, stamp })
}
