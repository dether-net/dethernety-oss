// frontend/lib/reportHtml.js: the report to print or share, one HTML file built by the platform's report kit. It says
// what the tabs say, in their order and with their sentences, over the same view models; nothing is worked out here.
// What a tab folds away is written out, and each exposure is told once with the elements it is on.
//
// Pure but for exportHtml. Everything from the model is escaped where it is written (`e`), and only there.

import { dispositionKindLabel, isSetApart } from './aggregateLedger.js'
import { computeCrossings } from './boundaryCrossings.js'
import { computeCompletenessFlags, routeGapNote } from './completenessFlags.js'
import { buildExposureTechniqueIndex } from './coverageMatrix.js'
import { SEVERITIES, exposureRows, groupRows } from './exposures.js'
import { plainDescription } from './mitreText.js'
import { MODULE_NAME, MODULE_VERSION } from './moduleInfo.js'
import { crownJewelIds, externalEntryIds, outsideReach } from './reachability.js'
import { VIEW_LABELS } from './reportNavigation.js'
import { carriedBy, jewelWords, noZoneRows, placeNext, placeWhy, zoneFlags, zoneWords } from './reportWords.js'
import { readReport } from './report.js'
import { jewelGroups, namesOf } from './routes.js'
import { computeStartHere } from './startHere.js'
import { EXPOSURES, HEADER, PRINT, ROUTES, START, TECHNIQUES, ZONES, zoneWord } from './strings.js'
import { groupTechniques, techniqueRows } from './techniques.js'
import { WHO_RUNS_COPY, entryTexts, hasOperationToShow } from './whoRunsIt.js'
import { channelRows, reasonOf, zoneRows, zonesKnown } from './zoneRules.js'
import { zoneNotes } from './zoningPolicy.js'

/** The report kit's name for this report: its file name stem, and its wrapper class `threat-report-report`. */
const KIND = 'threat-report'

const e = (text) =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
const p = (text, cls = '') => (text ? `<p${cls ? ` class="${cls}"` : ''}>${e(text)}</p>` : '')
const h3 = (text, count) => `<h3>${e(text)}${count === undefined ? '' : ` <span class="count">${e(count)}</span>`}</h3>`
const list = (items) => (items.length > 0 ? `<ul>${items.map((t) => `<li>${e(t)}</li>`).join('')}</ul>` : '')
/**
 * Cells are markup already; heads are text. The column under the head `wide` takes half the page, and those in `keep`,
 * which hold short words of the report's own, never break a line. Anywhere else a long name breaks, not the page.
 */
const table = (heads, rows, { wide = '', keep = [] } = {}) => {
  if (rows.length === 0) return ''
  const cls = (head) => (head === wide ? ' class="wide"' : keep.includes(head) ? ' class="keep"' : '')
  const head = heads.map((t) => `<th${cls(t)}>${e(t)}</th>`).join('')
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((c, i) => `<td${cls(heads[i])}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
const severity = (band) => `<span class="sev sev-${e(band)}">${e(EXPOSURES.severity[band])}</span>`

/** An ISO timestamp as the kit's own cover prints it: "15 Nov 2026, 10:00 UTC"; anything else as given. */
export function formatUtc(value) {
  const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(value ?? '') ? Date.parse(value) : NaN
  if (!Number.isFinite(at)) return String(value ?? '')
  const options = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }
  return `${new Intl.DateTimeFormat('en-GB', options).format(at)} UTC`
}

/** The view models of the tabs, over the report as it was made. */
function viewsOf(doc, coverage) {
  const { modelGraph, ledger, zoning } = readReport(doc)
  const facts = coverage?.facts ?? null
  const crossings = computeCrossings(modelGraph, ledger, zoning)
  const { reachability, ways } = outsideReach(modelGraph, ledger)
  return {
    doc,
    modelGraph,
    ledger,
    zoning,
    crossings,
    reachability,
    nameOf: namesOf(modelGraph),
    start: computeStartHere({ ledger, modelGraph, crossings, reachability, ways }),
    inferred: ledger.flatMap((el) => el.findings ?? []).filter(isSetApart).length,
    exposures: exposureRows({ ledger, modelGraph, reachability, techniqueIndex: buildExposureTechniqueIndex(facts) }),
    coverage: { status: 'failed', notes: null, ...coverage },
  }
}

// ── Start here ──
function standingHtml({ modelGraph, ledger, zoning, reachability, start, nameOf }) {
  const s = start.standing
  const jewel = jewelWords(reachability, start.hasExternal, nameOf)
  const rules = zoneWords(s, modelGraph, zonesKnown(zoning, modelGraph))
  const flags = computeCompletenessFlags(modelGraph, ledger, zoning, reachability).map((f) => f.label)
  return [
    flags.length > 0 ? `<div class="flags">${list(flags)}</div>` : '',
    p(`${START.exposures(s)} ${START.reviewed(s)}`.trim()),
    p([jewel.path ? `${jewel.lead}: ${jewel.path}.` : jewel.lead, jewel.inferred].filter(Boolean).join(' ')),
    p([rules.lead, ...rules.more].join(' ')),
    p([START.controls(s), s.withControl < s.elements / 2 ? START.controlsWhy : '', s.claims > 0 ? START.claims(s.claims) : ''].filter(Boolean).join(' ')),
  ].join('')
}

function placesHtml({ start }) {
  const place = (x) => {
    const broken = x.breaks.map((b) => START.breakLine(b, reasonOf(b.verdict)))
    return `<div class="place"><h4>${e(x.name)}</h4>${p(placeWhy(x))}${p(`${START.on(x)}.`)}${list(broken)}<p><strong>${e(START.next)}:</strong> ${e(placeNext(x))}.</p></div>`
  }
  return [
    p(`${START.order} ${START.place}`, 'faint'),
    ...start.groups.map((g) => h3(START.groups[g.key], g.places.length) + g.places.map(place).join('')),
    p(START.apart(start.apart), 'faint'),
  ].join('')
}

// ── Exposures ──
/** What was decided, when and why, and that it is due again. Not by whom: the report is made to be shared, and the
 *  platform keeps only the account id of who decided. */
function decisionOf(f) {
  if (!f.dispositionKind) return ''
  const said = EXPOSURES.decided({ kindLabel: dispositionKindLabel(f.dispositionKind), when: formatUtc(f.dispositionedAt) })
  return [f.dispositionReason ? `${said}: ${f.dispositionReason}` : said, f.stale ? EXPOSURES.again : ''].filter(Boolean).join('. ')
}

function scoresOf(rows) {
  const scores = rows.map((r) => r.finding.score).filter((s) => s != null)
  if (scores.length === 0) return '–'
  const [low, high] = [Math.min(...scores), Math.max(...scores)]
  return low === high ? String(high) : `${low}–${high}`
}

function exposuresHtml({ exposures, inferred }) {
  const apart = inferred > 0 ? p(EXPOSURES.inferred(inferred), 'faint') : ''
  if (exposures.length === 0) return p(EXPOSURES.none) + apart
  const open = exposures.filter((r) => r.finding.live)
  const aside = exposures.filter((r) => !r.finding.live)
  const C = EXPOSURES.columns
  /** The elements in one line; one with a decision or with data it is about on a line of its own. */
  const where = (rows) => {
    const extra = (r) => [r.finding.aboutText, decisionOf(r.finding)].filter(Boolean).join('. ')
    const plain = rows.filter((r) => !extra(r)).map((r) => r.element.name)
    return [...(plain.length > 0 ? [e(plain.join(', '))] : []), ...rows.filter(extra).map((r) => `${e(r.element.name)}<div class="faint">${e(extra(r))}</div>`)].join('<br>')
  }
  const section = (band) => {
    const rows = open.filter((r) => r.finding.band === band)
    if (rows.length === 0) return ''
    const groups = groupRows(rows, 'exposure')
    return (
      h3(EXPOSURES.severity[band], EXPOSURES.count(rows.length, rows.length, groups.length)) +
      table([C.score, C.exposure, C.on], groups.map((g) => [
        e(scoresOf(g.rows)),
        `<strong>${e(g.title)}</strong>${g.rows[0].techniques.length > 0 ? ` <span class="faint">${e(g.rows[0].techniques.map((t) => t.techniqueId).join(', '))}</span>` : ''}<div>${e(plainDescription(g.rows[0].finding.description))}</div>`,
        where(g.rows),
      ]), { wide: C.exposure, keep: [C.score] })
    )
  }
  return [
    open.length === 0 ? p(PRINT.allAside) : p(PRINT.exposuresNote, 'faint'),
    apart,
    ...SEVERITIES.map(section),
    aside.length > 0 ? h3(EXPOSURES.aside, aside.length) + p(PRINT.asideNote, 'faint') : '',
    table([C.severity, C.exposure, C.on, C.state], aside.map((r) => [severity(r.finding.band), e(r.finding.name), e(r.element.name), e(decisionOf(r.finding))]), { keep: [C.severity] }),
  ].join('')
}

// ── Routes ──
function routesHtml({ modelGraph, ledger, nameOf }) {
  if (crownJewelIds(modelGraph).length === 0) return p(ROUTES.noJewels)
  if (externalEntryIds(modelGraph).length === 0) return p(ROUTES.noExternal)
  const { computed, ways, groups } = jewelGroups(modelGraph, ledger)
  if (!computed) return p(ROUTES.notWorkedOut)
  const gap = routeGapNote(modelGraph)
  return [
    p(ROUTES.jewelsHeadline(groups, ways)),
    p(ROUTES.note, 'faint'),
    gap ? p(ROUTES.gap(gap)) : '',
    ...groups.map((g) =>
      [
        h3(g.name),
        p(ROUTES.accepted(g) && `${ROUTES.accepted(g)}.`),
        table([ROUTES.columns.jewels.main, ROUTES.columns.steps, ROUTES.sections.way, ROUTES.columns.jewels.side], g.rows.map((r) => [e(r.name), e(r.steps), `${e(START.shortPath(r.nodes.map(nameOf), 16))}${r.inferred ? `<div class="faint">${e(r.inferredEdges.map(ROUTES.inferredEdge).join('; '))}</div>` : ''}`, e(ROUTES.passed(r.passes, r.steps))]), { wide: ROUTES.sections.way, keep: [ROUTES.columns.steps] }),
        g.noWay.length > 0 ? p(`${ROUTES.noWay(g.noWay)}.`) : '',
        g.isOrigin && groups.length > 1 ? p(`${START.jewelOutside(g.name)}.`) : '',
      ].join(''),
    ),
  ].join('')
}

// ── Zone rules ──
function zonesHtml({ modelGraph, crossings, zoning }) {
  if (!zonesKnown(zoning, modelGraph)) return p(noZoneRows(modelGraph, false))
  const rows = zoneRows(crossings, modelGraph)
  const C = ZONES.columns
  const flows = (some) => table([C.flow, PRINT.fromTo, C.zones, C.carries, C.exposures], some.map((r) => [e(r.name), e(ZONES.ends(r)), e(ZONES.zonePair(r.verdict)), e(carriedBy(r)), e(ZONES.exposuresShort(r))]), { keep: [C.zones, C.carries, C.exposures] })
  /** The flows of a group under the reason the rules give, with what mends it. */
  const byReason = (group) => {
    const some = rows.filter((r) => r.group === group)
    if (some.length === 0) return ''
    const says = [...new Set(some.map((r) => r.say))]
    return h3(ZONES.groups[group], some.length) + says.map((say) => {
      const own = some.filter((r) => r.say === say)
      const mend = ZONES.mend(own[0].reason)
      return `<h4>${e(say)}</h4>${mend ? `<p><strong>${e(ZONES.sections.mend)}:</strong> ${e(mend)}.</p>` : ''}${flows(own)}`
    }).join('')
  }
  const rest = rows.filter((r) => r.group === 'rest')
  const channels = channelRows(crossings)
  const channel = (c) => [c.allowed ? ZONES.channelUnused : ZONES.channelNotAllowed, c.justification ? ZONES.channelReason(c.justification) : c.allowed ? ZONES.channelNoReason : ''].filter(Boolean).join('. ')
  const notes = zoneNotes(zoning, modelGraph)
  return [
    p(rows.length > 0 ? ZONES.headline(rows) : noZoneRows(modelGraph, true)),
    p(ZONES.note, 'faint'),
    list(zoneFlags(crossings, rows, modelGraph, zoning)),
    byReason('break'),
    byReason('check'),
    rest.length > 0 ? h3(ZONES.groups.rest, rest.length) + flows(rest) : '',
    channels.length > 0 ? h3(PRINT.channels, channels.length) + table([PRINT.fromTo, PRINT.channelState], channels.map((c) => [e(`${c.sourceName} → ${c.peerName}`), e(channel(c))])) : '',
    ...notes.map((g) => `${h3(ZONES.noteKinds[g.kind][0], g.items.length)}${p(ZONES.noteKinds[g.kind][1], 'faint')}${list(g.items.map((it) => [it.name, zoneWord(zoning.effectiveZones?.[it.boundaryId]?.zone)].filter(Boolean).join(', ')))}`),
  ].join('')
}

// ── Techniques ──
function techniquesHtml({ coverage, ledger, modelGraph }) {
  if (coverage.status !== 'ready') return p(coverage.status === 'absent' || coverage.status === 'incompatible' ? TECHNIQUES[coverage.status] : PRINT.techniquesUnread)
  const all = techniqueRows(coverage.facts, ledger, modelGraph, coverage.notes)
  const left = ['unmapped', 'aside', 'inferred', 'newer'].filter((key) => all[key] > 0).map((key) => TECHNIQUES[key](all[key]))
  const C = TECHNIQUES.columns
  const against = (r) => (r.controls.length === 0 ? e(TECHNIQUES.against(r)) : r.controls.map((c) => `${e(c.name)}, ${e(TECHNIQUES.controlOn(c))}<div class="faint">${e(TECHNIQUES.control(c))}</div>`).join(''))
  const groups = groupTechniques(all.rows, 'state', all.tactics)
  const help = coverage.notes ? groupTechniques(all.rows, 'help', all.tactics) : []
  return [
    p(all.rows.length > 0 ? TECHNIQUES.headline(all.rows) : TECHNIQUES.none),
    p(TECHNIQUES.note, 'faint'),
    list(all.unlinked.map((c) => TECHNIQUES.unlinked(c))),
    left.length > 0 ? p(`${TECHNIQUES.notHere} ${left.join(', ')}.`) : '',
    ...groups.map((g) =>
      h3(TECHNIQUES.states[g.key], g.rows.length) +
      table([C.id, C.technique, C.worst, C.on, ...(g.key === 'none' || g.key === 'data' ? [] : [C.against])], g.rows.map((r) => [
        e(r.id),
        e(r.name),
        severity(r.band),
        e(r.elements.length > 3 ? TECHNIQUES.elements(r.elements.length) : r.elements.map((x) => x.name).join(', ')),
        ...(g.key === 'none' || g.key === 'data' ? [] : [against(r)]),
      ]), { keep: [C.id, C.worst] }),
    ),
    all.rows.length > 0 && !coverage.notes ? p(TECHNIQUES.helpUnknown) : '',
    help.length > 0 ? h3(TECHNIQUES.columns.help) + p(TECHNIQUES.helpNote, 'faint') : '',
    table([C.help, C.helps, C.on], help.map((g) => [e(g.title ?? TECHNIQUES.withoutHelp[g.key]), `${e(TECHNIQUES.techniques(g.rows.length))}<div class="faint">${e(g.rows.map((r) => r.id).join(', '))}</div>`, e(TECHNIQUES.elements(g.elements))]), { wide: C.helps, keep: [C.on] }),
  ].join('')
}

// ── Who runs it ──
/** What declares something; a model that declares nothing says so, and an older report that it has to be recreated. */
function whoRunsHtml({ doc, modelGraph }) {
  const operation = doc?.operation
  if (!operation || typeof operation !== 'object') return p(WHO_RUNS_COPY.recreate)
  if (operation.state !== 'resolved') return p(WHO_RUNS_COPY.unavailable)
  const names = new Map([...modelGraph.boundaries, ...modelGraph.components].map((x) => [x.id, x.name]))
  const rows = Object.keys(operation.elements ?? {})
    .filter((id) => hasOperationToShow(operation.elements[id]))
    .map((id) => [names.get(id) ?? id, entryTexts(operation.elements[id])])
    .sort(([a], [b]) => String(a).localeCompare(String(b)))
  return rows.length > 0 ? table([PRINT.element, WHO_RUNS_COPY.title], rows.map(([name, texts]) => [e(name), texts.map(e).join('<br>')])) : p(WHO_RUNS_COPY.noneDeclared)
}

/** The model's diagram as the report stored it; null when there is nothing to draw. */
function diagramOf(kit, { doc, modelGraph }) {
  if (!doc?.modelGraph) return p(PRINT.noDiagram)
  const drawn = kit.renderModelDiagram(doc.modelGraph, {
    caption: PRINT.layout(formatUtc(doc.generatedAt)),
    crownJewelIds: crownJewelIds(modelGraph),
  })
  return drawn?.figure ?? null
}

/** Every rule under the report's wrapper, so that none reaches the kit's cover or footer. */
export function reportCss() {
  const at = (selectors, rule) => `${selectors.split(', ').map((s) => `.${KIND}-report ${s}`).join(', ')} { ${rule} }`
  return [
    at('h3', 'font-size: 16px; margin: 24px 0 6px;'),
    at('h4', 'font-size: 14px; margin: 14px 0 2px;'),
    at('p', 'margin: 0 0 6px;'),
    at('ul', 'margin: 4px 0 8px; padding-left: 20px;'),
    at('.faint, .count', 'color: #555555; font-size: 12px; font-weight: 400;'),
    at('.contents', 'margin: 14px 0 0;'),
    at('.contents a', 'color: #1b1b1b;'),
    at('.flags', 'border: 1px solid #8a5a00; border-radius: 4px; padding: 2px 10px; margin: 0 0 12px; break-inside: avoid;'),
    at('.place', 'border-top: 1px solid #dddddd; padding: 6px 0 8px; break-inside: avoid;'),
    at('.place h4', 'margin-top: 0;'),
    at('.place p, .place ul', 'margin: 0;'),
    at('.sev', 'font-weight: 600; white-space: nowrap;'),
    at('.sev-critical', 'color: #a01818;'),
    at('.sev-high', 'color: #9a4a00;'),
    // Separate borders, each line drawn once inside its own box: collapsed ones straddle the table's edge, which print
    // clips. The lines are on the cells, not on the table, whose box Chrome stretches to the foot of the page where a
    // page break cuts it; the top line is on the header, which is repeated on the next page.
    at('table', 'width: 100%; border-collapse: separate; border-spacing: 0; margin: 6px 0 14px; font-size: 13px;'),
    at('th, td', 'text-align: left; vertical-align: top; padding: 4px 8px; border-right: 1px solid #dddddd; border-bottom: 1px solid #dddddd; overflow-wrap: anywhere;'),
    at('th', 'background: #f4f4f4; border-top: 1px solid #dddddd; white-space: nowrap;'),
    at('th.wide', 'width: 50%;'),
    at('td.keep', 'white-space: nowrap;'),
    at('th:first-child, td:first-child', 'border-left: 1px solid #dddddd;'),
  ].join('\n')
}

/**
 * The report through the platform's report kit: the brand, the report details on the cover, the diagram, a print
 * stylesheet and the closing block are the kit's; the sections are the tabs'.
 *
 * @param {object} kit       the host's report kit
 * @param {object} doc       the report as it was made
 * @param {object} coverage  { status, facts, notes }: what the Techniques tab has
 */
export function buildKitReport(kit, doc, coverage, { brand = null, clientName, exportedAt, exportedBy, reportDetails, stale } = {}) {
  const views = viewsOf(doc, coverage)
  const diagram = diagramOf(kit, views)
  const parts = [
    { id: 'places', title: START.heading, html: placesHtml(views) },
    { id: 'limits', title: START.limitsHeading, html: list(START.limits) },
    { id: 'exposures', title: VIEW_LABELS.residual, html: exposuresHtml(views), pageBreakBefore: true },
    { id: 'routes', title: PRINT.routes, html: routesHtml(views), pageBreakBefore: true },
    { id: 'zone-rules', title: VIEW_LABELS.boundary, html: zonesHtml(views), pageBreakBefore: true },
    { id: 'techniques', title: VIEW_LABELS.coverage, html: techniquesHtml(views), pageBreakBefore: true },
    { id: 'who-runs', title: WHO_RUNS_COPY.title, html: whoRunsHtml(views) },
  ]
  const contents = `<p class="contents">${e(PRINT.contents)} ${parts.map((s) => `<a href="#${s.id}">${e(s.title)}</a>`).join(' · ')}</p>`
  return kit.buildReport({
    kind: KIND,
    title: HEADER.title,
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
    cover: { notes: [PRINT.cover] },
    sections: [{ id: 'standing', title: START.standing, html: standingHtml(views) + contents }, ...(diagram ? [{ id: 'model', title: PRINT.model, html: diagram }] : []), ...parts],
    css: reportCss(),
  })
}

/** Builds the report with the brand and the analysis's report details, and saves it. Rejects without a report kit. */
export async function exportHtml(doc, coverage, { analysisId = null, stale = false } = {}) {
  const kit = globalThis.window?.__HOST_DEPENDENCIES__?.reporting
  if (!(kit?.version >= 1)) throw new Error('The platform offers no report kit')
  const exportedAt = new Date().toISOString()
  const [brand, details] = await Promise.all([
    kit.brand().catch(() => null),
    analysisId ? kit.reportDetails.get(analysisId).catch(() => null) : null,
  ])
  const report = buildKitReport(kit, doc, coverage, { brand, clientName: details?.client, exportedAt, exportedBy: kit.currentUser()?.displayName, reportDetails: details, stale })
  kit.download(report, { kind: KIND, stamp: (doc?.generatedAt ?? '').replace(/[:.]/g, '-') || 'snapshot' })
}
