// frontend/lib/techniques.js: the Techniques tab's rows and groups. Pure, over the coverage facts (which attack
// techniques an exposure opens the way for, and what is linked to them where the exposure stands) and the report's
// ledger (what the exposure is and whether it is open).
//
// What is recorded against a technique is judged element by element, because a control only counts where it stands. A
// technique is as well off as its worst element, and a link that is only inferred never reads as more than that. Data
// items are listed but not judged: what protects data usually stands on the elements that hold it.

import { bySeverity, isLiveKind, isSetApart, markSetApart, scoreBand } from './aggregateLedger.js'
import { compareTactics } from './coverageMatrix.js'

/** What is recorded against a technique, the largest gap first; `data` is on data items only, so it is not judged. */
export const STATES = Object.freeze(['none', 'some', 'loose', 'notices', 'prevents', 'data'])
const WEAKEST_FIRST = ['none', 'loose', 'notices', 'prevents']
/** ATT&CK's "Do Not Mitigate" is the advice to leave a technique alone, so it is no help against it. */
const NO_HELP = 'M1055'

/** What the tab shows and how: the shell keeps it, so a tab change loses nothing. */
export const newTechniquesState = () => ({ search: '', tactics: [], gaps: false, group: 'state', selectedId: null, /** Opened groups, by key. */ open: [] })

/** What the links on one element amount to. An inferred (D3FEND) link alone is a loose one, whatever it claims to do. */
function stateOf(tiers) {
  if (tiers.length === 0) return 'none'
  const firm = tiers.filter((t) => t.tier !== 'INDIRECT_D3FEND')
  if (firm.length === 0) return 'loose'
  return firm.some((t) => t.function === 'PREVENT') ? 'prevents' : 'notices'
}
const weaker = (a, b) => (WEAKEST_FIRST.indexOf(a) <= WEAKEST_FIRST.indexOf(b) ? a : b)
const LINKS = ['DIRECT', 'INDIRECT_MITIGATION', 'INDIRECT_D3FEND']

/** A technique as a whole: some of its elements have nothing, or all have something and the weakest one counts. */
function overall(elements) {
  const judged = elements.filter((e) => e.state !== null)
  if (judged.length === 0) return 'data'
  const bare = judged.filter((e) => e.state === 'none').length
  if (bare > 0) return bare === judged.length ? 'none' : 'some'
  return judged.map((e) => e.state).reduce(weaker)
}

/**
 * @param {object} coverage    the graded coverage facts
 * @param {Array}  ledger      the report's ledger
 * @param {object} modelGraph
 * @param {object} [notes]     what ATT&CK says on each technique, by id: { parentName, mitigations: [{ id, name }] }
 * @returns {{ rows, tactics, unmapped, aside, inferred, newer, unlinked }}
 *   rows: one per technique of an open exposure, the largest gap first;
 *   unmapped, aside, inferred, newer: open exposures without a technique, those set aside, those of an accepted
 *   inferred path, and those the report does not know yet, each as a count;
 *   unlinked: the controls no technique here is linked to, each with the elements it stands on.
 */
export function techniqueRows(coverage, ledger, modelGraph, notes = null) {
  const findings = new Map()
  const elementById = new Map()
  const controlName = new Map()
  for (const el of markSetApart(ledger, modelGraph)) {
    elementById.set(el.id, el)
    for (const c of el.supportingControls ?? []) controlName.set(c.id, c.name || '(unnamed control)')
    for (const f of el.findings ?? []) findings.set(f.id, f)
  }

  const byId = new Map()
  const counts = { unmapped: 0, aside: 0, inferred: coverage.meta?.inferredPathSetApart ?? 0, newer: 0 }
  const linked = new Set()
  for (const e of coverage.exposures) {
    const finding = findings.get(e.exposureId)
    if (!finding) counts.newer++
    else if (isSetApart(finding)) counts.inferred++
    else if (!isLiveKind(finding.dispositionKind ?? null)) counts.aside++
    else if (e.soft) counts.unmapped++
    else {
      const el = elementById.get(e.elementId)
      const exposure = { id: finding.id, name: finding.name, score: finding.score, band: scoreBand(finding.score) }
      for (const t of e.techniques ?? []) {
        const row = byId.get(t.techniqueId) ?? { id: t.techniqueId, tactics: new Map(), elements: new Map(), controls: new Map() }
        byId.set(t.techniqueId, row)
        for (const tactic of t.tactics ?? []) row.tactics.set(tactic.id, tactic)
        const state = e.elementKind === 'Data' ? null : stateOf(t.tiers ?? [])
        const at = row.elements.get(e.elementId) ?? { id: e.elementId, name: el?.name || '(unnamed)', type: el?.type ?? e.elementKind, exposures: [], state }
        row.elements.set(e.elementId, at)
        at.exposures.push(exposure)
        if (state !== null) at.state = weaker(at.state, state)
        for (const tier of t.tiers ?? []) {
          for (const id of tier.controlIds ?? []) {
            linked.add(id)
            const c = row.controls.get(id) ?? { id, name: controlName.get(id) ?? '(unnamed control)', link: tier.tier, prevents: false, notices: false, elements: new Map() }
            row.controls.set(id, c)
            if (LINKS.indexOf(tier.tier) < LINKS.indexOf(c.link)) c.link = tier.tier
            if (tier.function === 'PREVENT') c.prevents = true
            else c.notices = true
            c.elements.set(e.elementId, at.name)
          }
        }
      }
    }
  }

  const rows = [...byId.values()].map((r) => {
    const info = coverage.techniques?.[r.id] ?? {}
    const elements = [...r.elements.values()].map((e) => ({ ...e, exposures: e.exposures.sort(bySeverity) }))
    const exposures = elements.flatMap((e) => e.exposures).sort(bySeverity)
    const parentId = r.id.split('.')[0]
    // A sub-technique's own name says too little: "Cloud Accounts" is one kind of "Valid Accounts".
    const parentName = parentId === r.id ? null : (notes?.get(r.id)?.parentName ?? coverage.techniques?.[parentId]?.name ?? null)
    return {
      id: r.id,
      name: [parentName, info.name || r.id].filter(Boolean).join(': '),
      description: info.description ?? null,
      tactics: [...r.tactics.values()].sort(compareTactics),
      state: overall(elements),
      judged: elements.filter((e) => e.state !== null).length,
      held: elements.filter((e) => e.state !== null && e.state !== 'none').length,
      band: exposures[0].band,
      worst: exposures[0],
      exposureCount: exposures.length,
      elements: elements.sort((a, b) => STATES.indexOf(a.state ?? 'data') - STATES.indexOf(b.state ?? 'data') || bySeverity(a.exposures[0], b.exposures[0]) || a.name.localeCompare(b.name)),
      controls: [...r.controls.values()].map((c) => ({ ...c, elements: [...c.elements.values()].sort() })).sort((a, b) => LINKS.indexOf(a.link) - LINKS.indexOf(b.link) || a.name.localeCompare(b.name)),
      // Null where ATT&CK could not be read, or does not know the technique: that is not "no mitigation".
      mitigations: notes?.get(r.id)?.mitigations.filter((m) => m.id !== NO_HELP) ?? null,
    }
  })
  rows.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || worstFirst(a, b))

  const tactics = new Map(rows.flatMap((r) => r.tactics.map((t) => [t.id, t])))
  return { rows, tactics: [...tactics.values()].sort(compareTactics), ...counts, unlinked: unlinkedControls([...elementById.values()], linked) }
}

const worstFirst = (a, b) => bySeverity({ ...a.worst, name: '' }, { ...b.worst, name: '' }) || b.elements.length - a.elements.length || a.name.localeCompare(b.name)

/** Controls that stand on an element of the model, but are linked to no technique of the exposures there. */
function unlinkedControls(elements, linked) {
  const byId = new Map()
  for (const el of elements) {
    if (el.type === 'Data') continue
    for (const c of el.supportingControls ?? []) {
      if (linked.has(c.id)) continue
      if (!byId.has(c.id)) byId.set(c.id, { id: c.id, name: c.name || '(unnamed control)', elements: [] })
      byId.get(c.id).elements.push({ id: el.id, name: el.name || '(unnamed)' })
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export const isGap = (row) => row.state === 'none' || row.state === 'some'

export function matchesTechnique(row, state) {
  const words = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length > 0) {
    const text = [row.id, row.name, ...row.elements.map((e) => e.name), ...row.controls.map((c) => c.name), ...(row.mitigations ?? []).map((m) => `${m.id} ${m.name}`)].join(' ').toLowerCase()
    if (!words.every((w) => text.includes(w))) return false
  }
  if (state.tactics.length > 0 && !row.tactics.some((t) => state.tactics.includes(t.id))) return false
  return !state.gaps || isGap(row)
}

export const anyTechniqueFilter = (state) => Boolean(state.search.trim() || state.tactics.length || state.gaps)

/**
 * The groups of the table. A technique stands in each group it belongs to.
 *  - by state: what is recorded against it, the largest gap first;
 *  - by tactic: what the attacker is after, in ATT&CK's own order;
 *  - by help: what ATT&CK suggests, by how many of the techniques it is meant to help against. A count, not a rank.
 */
export function groupTechniques(rows, by, tactics) {
  if (by === 'tactic') {
    const groups = tactics.map((t) => ({ key: t.id, title: t.name, rows: rows.filter((r) => r.tactics.some((x) => x.id === t.id)) }))
    return [...groups, { key: 'no-tactic', title: null, rows: rows.filter((r) => r.tactics.length === 0) }].filter((g) => g.rows.length > 0)
  }
  if (by === 'help') {
    const groups = new Map()
    for (const r of rows) {
      for (const m of r.mitigations ?? []) {
        if (!groups.has(m.id)) groups.set(m.id, { key: m.id, title: m.name, rows: [] })
        groups.get(m.id).rows.push(r)
      }
    }
    const list = [...groups.values()].map((g) => ({ ...g, elements: new Set(g.rows.flatMap((r) => r.elements.map((e) => e.id))).size }))
    list.sort((a, b) => b.rows.length - a.rows.length || b.elements - a.elements || a.title.localeCompare(b.title))
    const last = (key, some) => (some.length > 0 ? [{ key, title: null, rows: some, elements: new Set(some.flatMap((r) => r.elements.map((e) => e.id))).size }] : [])
    return [...list, ...last('no-help', rows.filter((r) => r.mitigations?.length === 0)), ...last('help-unread', rows.filter((r) => !r.mitigations))]
  }
  return STATES.map((key) => ({ key, title: null, rows: rows.filter((r) => r.state === key) })).filter((g) => g.rows.length > 0)
}
