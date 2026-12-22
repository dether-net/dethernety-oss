/**
 * The overview over plain records: at most 24 lines at 80 columns, banner and fences included.
 *
 * Never cut: the local-copy (drift) line, every "not checked", "not usable" or "not available" line, the findings
 * line, the risks count and the risks a bounded read left out. When the lines don't fit, the cuts come in this order
 * until they do: the risks' names (their count stays), the suggested questions down to one, the entry points' names
 * (their count stays), the techniques line, the crown jewels' names (their count stays), the last question.
 */

import { fenced } from './fence.js'
import { cutEnd, cutMiddle, named, shortIdsOf, type ShortId } from './names.js'
import { neutral } from './neutral.js'
import { wrapLine } from './wrap.js'
import { exposureWords, type ExposureCounts } from './dossier.js'
import type { KgAbsentReason } from '../../triage/kg.js'
import { leftOutLine, shortRisk, type HeldRisk } from '../risks.js'

export const OVERVIEW_LINES = 24

/** Why the knowledge graph is absent, each reason in its own words. */
const KG_ABSENT_WORDS: Record<KgAbsentReason, string> = {
  module_not_loaded: 'module not loaded',
  not_entitled: 'not entitled',
  no_data: 'no knowledge-graph data',
}
const NAMES_MAX_LINES = 3
const LIST_NAME_MAX = 24
/** The event beside a risk's reference, cut shorter here than elsewhere so two risks fit the names' lines. */
const RISK_EVENT_SHOWN = 32

export interface NamedElement {
  id: string
  name: string
}

export type LocalCopy =
  | { state: 'none' }
  | { state: 'in_step'; dir: string }
  | { state: 'platform_ahead'; dir: string }
  | { state: 'local_ahead'; dir: string }
  /** A stored hash this version can't compare. */
  | { state: 'cant_tell'; dir: string }
  | { state: 'baseline_unverified'; dir: string }

export interface OverviewFacts {
  model: { id: string; name: string; components: number; boundaries: number; flows: number; dataItems: number }
  jewels: NamedElement[]
  entryPoints: NamedElement[]
  exposures: { counts: ExposureCounts; techniques: string[] } | { notChecked: string }
  hiddenEdges: { accepted: number; candidates: number } | { accepted: number; candidatesNotKnown: string }
  /** Null: no findings file. `notChecked`: one may exist but couldn't be read, so this line says so. */
  findings: { count: number; toRecheck: number; path: string } | { notChecked: string } | null
  /** Shown only when something is missing. */
  modules: {
    /** `notChecked`: the availability read failed, with why. */
    graphTools: 'available' | 'not_loaded' | { incompatible: number } | { notChecked: string }
    knowledgeGraph: 'available' | { absent: KgAbsentReason } | 'not_checked'
  }
  local: LocalCopy
  /**
   * The register: how many risks are open on the model, and those open on its elements, newest first, each with the
   * first of the model's elements it anchors on; `leftOut`, the open risks a bounded read did not keep.
   */
  risks: { open: number; onElements: Array<{ risk: HeldRisk; element: NamedElement }>; leftOut: number } | { notChecked: string }
  /** Two or three, the first kept longest. */
  questions: string[]
}

function localLine(local: LocalCopy): string {
  const dir = 'dir' in local ? cutMiddle(neutral(local.dir), 40) : ''
  switch (local.state) {
    case 'none': return 'Local copy: none'
    case 'in_step': return `Local copy: linked: ${dir}, in step`
    case 'platform_ahead': return `Local copy: linked: ${dir}; platform ahead: pull the platform's copy with sync`
    case 'local_ahead': return `Local copy: linked: ${dir}; local edits not pushed: the analysis sees the platform copy; push them with sync`
    case 'cant_tell': return `Local copy: linked: ${dir}; can't tell whether it has edits not pushed`
    case 'baseline_unverified': return `Local copy: linked: ${dir}; baseline not verified; can't tell whether the platform is ahead`
  }
}

function moduleLines(m: OverviewFacts['modules']): string[] {
  const lines: string[] = []
  if (m.graphTools === 'not_loaded') lines.push('Graph queries: not usable (module not loaded)')
  else if (typeof m.graphTools === 'object' && 'notChecked' in m.graphTools) lines.push(`Graph queries: not checked (${cutEnd(neutral(m.graphTools.notChecked), 120)})`)
  else if (typeof m.graphTools === 'object') lines.push(`Graph queries: not usable (contract ${m.graphTools.incompatible})`)
  if (typeof m.knowledgeGraph === 'object') lines.push(`Knowledge graph: not available (${KG_ABSENT_WORDS[m.knowledgeGraph.absent]})`)
  else if (m.knowledgeGraph === 'not_checked') lines.push('Knowledge graph: not checked (the probe failed)')
  return lines
}

/** "<label> (n): A [id], B [id], and 3 more", within `maxLines` display lines; just the count when `names` is off. */
function nameList(label: string, items: NamedElement[], short: ShortId, names: boolean): string[] {
  if (!names || items.length === 0) return [`${label}: ${items.length}`]
  const shown = items.map((e) => named(e.name, e.id, short, LIST_NAME_MAX))
  for (let n = shown.length; n >= 1; n--) {
    const more = items.length - n
    const line = `${label} (${items.length}): ${shown.slice(0, n).join(', ')}${more ? `, and ${more} more` : ''}`
    const wrapped = wrapLine(line)
    if (wrapped.length <= NAMES_MAX_LINES) return wrapped
  }
  return [`${label}: ${items.length}`]
}

/**
 * The risks lines: the count on the model's elements, with their names within `NAMES_MAX_LINES` while `names` is on,
 * then the open risks a bounded read left out, never cut.
 */
function riskLines(r: OverviewFacts['risks'], short: ShortId, names: boolean): string[] {
  if ('notChecked' in r) return wrapLine(`Risks: not checked (${cutEnd(neutral(r.notChecked), 120)})`)
  return [...riskCountLines(r, short, names), ...(r.leftOut > 0 ? wrapLine(leftOutLine(r.leftOut)) : [])]
}

function riskCountLines(r: Extract<OverviewFacts['risks'], { open: number }>, short: ShortId, names: boolean): string[] {
  if (r.open === 0) return ['Risks: none open on this model']
  if (r.onElements.length === 0) return [`Risks: ${r.open} open on this model, none on its elements`]
  const label = `Risks: ${r.onElements.length} open on this model's elements`
  if (!names) return [label]
  const shown = r.onElements.map(({ risk, element }) => `${shortRisk(risk, RISK_EVENT_SHOWN)} on ${named(element.name, element.id, short, LIST_NAME_MAX)}`)
  for (let n = shown.length; n >= 1; n--) {
    const more = shown.length - n
    const wrapped = wrapLine(`${label}: ${shown.slice(0, n).join(', ')}${more ? `, and ${more} more` : ''}`)
    if (wrapped.length <= NAMES_MAX_LINES) return wrapped
  }
  return [label]
}

/** Said when findings were kept and the register was read: raising is never offered, only named, and it is the first line cut. */
export const RAISE_HINT = 'A kept finding can be raised as a risk when you ask.'

interface Cuts {
  raiseHint: boolean
  riskNames: boolean
  questions: number
  entryNames: boolean
  techniques: boolean
  jewelNames: boolean
}

function body(f: OverviewFacts, short: ShortId, cuts: Cuts): string[] {
  const m = f.model
  const lines: string[] = []
  lines.push(...wrapLine(`Model: ${named(m.name, m.id, short, 48)}`))
  lines.push(`  ${m.components} components | ${m.boundaries} boundaries | ${m.flows} flows | ${m.dataItems} data items`)
  if (f.jewels.length === 0) {
    lines.push(...wrapLine('No crown jewels are marked. Move 2 (assumed breach) works without them; mark them with classify.'))
  } else {
    lines.push(...nameList('Crown jewels', f.jewels, short, cuts.jewelNames))
  }
  lines.push(...nameList('Entry points', f.entryPoints, short, cuts.entryNames))
  if ('notChecked' in f.exposures) {
    lines.push(...wrapLine(`Exposures: not checked (${cutEnd(neutral(f.exposures.notChecked), 60)})`))
  } else {
    lines.push(`Exposures: ${exposureWords(f.exposures.counts)}`)
    const top = f.exposures.techniques.slice(0, 5).map((t) => cutEnd(neutral(t), 12))
    if (cuts.techniques && top.length) lines.push(`  top techniques: ${top.join(' ')}`)
  }
  const h = f.hiddenEdges
  const candidates = 'candidates' in h ? `${h.candidates} candidates not reviewed` : `candidates: not known (${cutEnd(neutral(h.candidatesNotKnown), 40)})`
  lines.push(`Hidden edges: ${h.accepted} accepted | ${candidates}`)
  if (f.findings && 'notChecked' in f.findings) {
    lines.push(...wrapLine(`Findings: not checked (${cutEnd(neutral(f.findings.notChecked), 120)})`))
  } else if (f.findings) {
    const recheck = f.findings.toRecheck ? ` (${f.findings.toRecheck} to recheck)` : ''
    lines.push(...wrapLine(`Findings: ${f.findings.count}${recheck}, ${cutMiddle(neutral(f.findings.path), 60)}`))
  }
  lines.push(...riskLines(f.risks, short, cuts.riskNames))
  if (cuts.raiseHint && !('notChecked' in f.risks) && f.findings && 'count' in f.findings && f.findings.count > 0) lines.push(RAISE_HINT)
  lines.push(...moduleLines(f.modules))
  lines.push(...wrapLine(localLine(f.local)))
  for (const q of f.questions.slice(0, cuts.questions)) lines.push(...wrapLine(`Try: ${cutEnd(neutral(q), 150)}`))
  // Every line wrapped, those built whole included; a line that already fits is left as it is.
  return lines.flatMap((line) => wrapLine(line))
}

/**
 * The overview's lines, banner and fences included: none wider than 80 columns, and no more than `budget` (24) once
 * every cut is made. The lines that are never cut can't run past 24, so the worst case fits; a smaller budget is for
 * tests of the cut order.
 */
export function overviewLines(f: OverviewFacts, budget = OVERVIEW_LINES): string[] {
  const riskElements = typeof f.risks === 'object' && 'onElements' in f.risks ? f.risks.onElements.map((r) => r.element.id) : []
  const short = shortIdsOf([f.model.id, ...f.jewels.map((e) => e.id), ...f.entryPoints.map((e) => e.id), ...riskElements])
  const cuts: Cuts = { raiseHint: true, riskNames: true, questions: Math.min(3, f.questions.length), entryNames: true, techniques: true, jewelNames: true }
  const steps: Array<() => void> = [
    () => { cuts.raiseHint = false },
    () => { cuts.riskNames = false },
    () => { cuts.questions = Math.min(cuts.questions, 1) },
    () => { cuts.entryNames = false },
    () => { cuts.techniques = false },
    () => { cuts.jewelNames = false },
    () => { cuts.questions = 0 },
  ]
  let lines = fenced(body(f, short, cuts))
  for (const step of steps) {
    if (lines.length <= budget) break
    step()
    lines = fenced(body(f, short, cuts))
  }
  return lines
}
