/**
 * The findings `list` lines over plain records. The file they come from may be a cloned repository's, so every
 * value is neutralised and cut, and the lines come framed (banner and fence). The same four freshness words are
 * used everywhere, plus "can't tell" when this machine's key can't check the digests.
 *
 *   F-002  open  Cleartext hop into the orders zone
 *          facts changed: cmp-12 controls, flw-07 encryption
 *          raised as risk "DT-S-251219-2": open, treatment mitigate, owner "Ops team" (rev 3)
 *          open risks on its elements: "DT-S-251219-1" (order data read by an outsider)
 *   2 to recheck: F-002 F-005
 *   Git: not committed (set in threat-analysis/.gitignore)
 */

import type { IgnoreState } from '../findings/gitignore.js'
import type { How } from '../findings/recheck.js'
import { fenced } from './fence.js'
import { cutEnd, named, shortIdsOf, type ShortId } from './names.js'
import { asciiId, neutral } from './neutral.js'
import { wrapLine } from './wrap.js'
import { evidenceLiveWords, quotedRiskList, type HeldRisk } from '../risks.js'
import { quoted } from '../../triage/text.js'

export type Freshness =
  | { state: 'unchanged' }
  /** `name` is the element's name now, when the read gave one. */
  | { state: 'facts_changed'; changes: Array<{ element: string; category: string; name?: string }> }
  | { state: 'structure_changed' }
  | { state: 'engine_changed' }
  | { state: 'evidence_removed' }
  | { state: 'cant_tell' }
  /** The digests were made with another machine's key; `local` for a claim about its own elements' facts. */
  | { state: 'other_machine'; local: boolean }
  /** The platform read failed, so nothing was compared; `reason` is the read's code. */
  | { state: 'not_checked'; reason: string }

export interface FindingRow {
  id: string
  title: string
  status: string
  severity: string | null
  freshness: Freshness
  /**
   * The open risks of the platform's register on the elements the finding rests on. A line only when there are any
   * and the finding is open or agreed: a decided finding's elements bear on no decision left to make.
   */
  openRisks?: HeldRisk[]
  /** The risk raised from the finding, when it records one: shown whatever the finding's status and the risk's. */
  raised?: RaisedRisk
}

/**
 * A finding's recorded risk as the register answered for it: `held` with the risk as read; `gone` when a read of every
 * row of this model's register lacks it (a model the platform doesn't know reads as an empty register, so this never
 * says the risk was deleted); `not_checked` when the register was not read. `ref_id` is the reference the finding
 * stored, neutral.
 */
export type RaisedRisk =
  | { ref_id: string; state: 'held'; risk: HeldRisk; coverage: Coverage }
  | { ref_id: string; state: 'gone' | 'not_checked' }

/**
 * How much of the finding's own evidence the risk carries, matched on the exact key: `missing`, its elements and
 * exposures the risk has no key for; `onNone`, the risk anchors on none of them (a hand-edited or adopted record, or a
 * seed unlinked in the platform's UI).
 */
export interface Coverage {
  missing: number
  onNone: boolean
}

/** The widest a reference or an owner is shown in the raised-risk line. */
const RAISED_TEXT_MAX = 40

/**
 * `raised as risk "<ref>": <status>, treatment <t>, owner "<o>" (rev <n>)`, or why its state is not known. The
 * reference and the owner are quoted, so neither can read as the words around it (an owner of `x (rev 1)` included).
 */
function raisedWords(r: RaisedRisk): string {
  const shown = (text: string) => cutEnd(neutral(text), RAISED_TEXT_MAX)
  if (r.state !== 'held') return `raised as risk ${quoted(shown(r.ref_id))}: ${r.state === 'gone' ? "not in this model's register" : 'not checked'}`
  const risk = r.risk
  const owner = risk.owner ? `owner ${quoted(shown(risk.owner))}` : 'no owner'
  const notes = [
    ...(r.coverage.missing ? [`${r.coverage.missing} of its evidence not on the risk`] : []),
    ...(r.coverage.onNone ? ['on none of its elements'] : []),
    ...[evidenceLiveWords(risk.evidence_live)].filter((w) => w !== ''),
  ]
  return `raised as risk ${quoted(shown(risk.ref_id ?? risk.risk_id))}: ${risk.status}, treatment ${shown(risk.treatment)}, ${owner} (rev ${risk.rev})${notes.length ? `; ${notes.join('; ')}` : ''}`
}

const STATUSES = new Set(['open', 'agreed', 'addressed', 'withdrawn'])
const BODY = ' '.repeat(7)
/** The widest an element's name is shown in these lines. */
const NAME_MAX = 36

/** An element as these lines show it: `Name [short id]`, or the short id alone when no name is at hand. */
function elementShown(id: string, name: string | undefined, short: ShortId): string {
  return name ? named(name, id, short, NAME_MAX) : short(id)
}

/** Short ids over the ids shown together, sorted so the same ids get the same short ids whatever their order. */
function shortsOf(ids: Iterable<string>): ShortId {
  return shortIdsOf([...new Set(ids)].sort())
}

function changedIds(rows: ReadonlyArray<{ freshness: Freshness }>): string[] {
  return rows.flatMap((r) => (r.freshness.state === 'facts_changed' ? r.freshness.changes.map((c) => c.element) : []))
}

/** The statuses whose findings still stand, and so count toward "to recheck"; addressed and withdrawn ones don't. */
export const RECHECKED_STATUSES: ReadonlySet<string> = new Set(['open', 'agreed'])

/** Whether a finding counts toward "to recheck": it still stands, and its freshness is not "unchanged". */
export function toRecheck(row: { status: string; freshness: Freshness }): boolean {
  return RECHECKED_STATUSES.has(row.status) && row.freshness.state !== 'unchanged'
}

/**
 * The freshness in words. A local finding recorded on another machine names its own recheck: only a recheck of that
 * one finding adopts this machine's key, since nothing can be compared for it. `short` gives the short ids of the
 * elements shown together; by default, those this freshness names.
 */
export function freshnessWords(f: Freshness, id = '<id>', short: ShortId = shortsOf(changedIds([{ freshness: f }]))): string {
  switch (f.state) {
    case 'other_machine': return f.local
      ? `can't tell (recorded on another machine); recheck ${idShown(id)} to adopt this machine's key`
      : "can't tell (recorded on another machine); recheck to re-baseline"
    case 'unchanged': return 'unchanged'
    case 'facts_changed': return `facts changed: ${f.changes.map((c) => `${elementShown(c.element, c.name, short)} ${cutEnd(neutral(c.category), 16)}`).join(', ')}`
    case 'structure_changed': return 'structure changed; recheck'
    case 'engine_changed': return 'analysis engine changed; recheck'
    case 'evidence_removed': return 'evidence removed'
    case 'cant_tell': return "can't tell; recheck"
    case 'not_checked': return `not checked (${cutEnd(neutral(f.reason.replace(/_/g, ' ')), 32)})`
  }
}

function gitLine(state: IgnoreState): string {
  switch (state) {
    case 'not_committed': return 'Git: not committed (set in threat-analysis/.gitignore)'
    case 'committed': return 'Git: committed (set in threat-analysis/.gitignore)'
    case 'absent': return 'Git: no rule in threat-analysis/.gitignore'
    case 'hand_written': return 'Git: threat-analysis/.gitignore was written by hand; Dethereal does not read it'
  }
}

function idShown(id: string): string {
  return cutEnd(asciiId(id), 12)
}

/**
 * The `list` lines: one block per finding, the risk raised from it whatever its status, its open risks under it when it
 * has any and is open or agreed, the summary
 * line, the register's state when it gave no full read (`risksEnd`), the git line; framed.
 */
export function findingsLines(rows: FindingRow[], ignore: IgnoreState, path: string, risksEnd: readonly string[] = []): string[] {
  const lines: string[] = [...wrapLine(`Findings: ${rows.length}, ${cutEnd(neutral(path), 60)}`)]
  const short = shortsOf(changedIds(rows))
  for (const row of rows) {
    const status = STATUSES.has(row.status) ? row.status : `status ${cutEnd(neutral(row.status), 16)}`
    const severity = row.severity ? `  severity ${cutEnd(neutral(row.severity), 12)}` : ''
    lines.push(...wrapLine(`${idShown(row.id).padEnd(5)}  ${status}${severity}  ${cutEnd(neutral(row.title), 60)}`))
    lines.push(...wrapLine(`${BODY}${freshnessWords(row.freshness, row.id, short)}`))
    if (row.raised) lines.push(...wrapLine(`${BODY}${raisedWords(row.raised)}`))
    if (row.openRisks?.length && RECHECKED_STATUSES.has(row.status)) lines.push(...wrapLine(`${BODY}open risks on its elements: ${quotedRiskList(row.openRisks)}`))
  }
  const stale = rows.filter(toRecheck).map((r) => idShown(r.id))
  lines.push(...wrapLine(stale.length ? `${stale.length} to recheck: ${stale.join(' ')}` : 'None to recheck.'))
  for (const line of risksEnd) lines.push(...wrapLine(line))
  lines.push(gitLine(ignore))
  return fenced(lines)
}

/** One finding's recheck; the findings tool returns it with each `how` as `howText` gives it. */
export interface RecheckRow {
  finding_id: string
  outcome: 'still_holds' | 'result_differs' | 'not_found_now' | 'not_checked'
  how?: How[]
  reason?: string
  rebaselined?: true
}

/** The reason a recheck gives for a local finding whose digests another machine's key made. */
export const OTHER_MACHINE = 'recorded on another machine'

const RECHECK_WORDS: Record<RecheckRow['outcome'], string> = {
  still_holds: 'still holds', result_differs: 'result differs', not_found_now: 'not found now', not_checked: 'not checked',
}
/** The most "how" items shown per finding. */
const HOW_SHOWN = 6
/** The widest one "how" item is shown: room for a choke-point list of named elements. */
const HOW_MAX = 240

/**
 * The `recheck` lines: one per finding, its outcome in the same words everywhere, how it differs, and whether it was
 * re-baselined; framed, since ids and reasons come from the file and the model. Each element a "how" names is shown
 * by its name in `names` and its short id, or by the short id alone when `names` has none.
 */
export function recheckLines(rows: RecheckRow[], path: string, names: ReadonlyMap<string, string> = new Map()): string[] {
  const lines: string[] = [...wrapLine(`Recheck: ${rows.length} ${rows.length === 1 ? 'finding' : 'findings'}, ${cutEnd(neutral(path), 60)}`)]
  const short = shortsOf(rows.flatMap((r) => (r.how ?? []).flatMap((h) => h.flatMap((p) => (typeof p === 'string' ? [] : [p.id])))))
  const howShown = (h: How): string => h.map((p) => (typeof p === 'string' ? neutral(p) : elementShown(p.id, names.get(p.id), short))).join('')
  if (!rows.length) lines.push('Nothing to recheck.')
  for (const row of rows) {
    let text = `${idShown(row.finding_id).padEnd(5)}  ${RECHECK_WORDS[row.outcome]}`
    if (row.outcome === 'not_checked' && row.reason === OTHER_MACHINE && row.rebaselined) {
      lines.push(...wrapLine(`${text} (${OTHER_MACHINE}); re-baselined under this machine's key: nothing was compared. Read the claim again before you rely on it.`))
      continue
    }
    if (row.outcome === 'not_checked') text += ` (${cutEnd(neutral(row.reason ?? ''), 40)})`
    else if (row.how?.length) {
      const shown = row.how.slice(0, HOW_SHOWN).map((h) => cutEnd(howShown(h), HOW_MAX))
      text += `: ${shown.join('; ')}${row.how.length > HOW_SHOWN ? `; and ${row.how.length - HOW_SHOWN} more` : ''}`
    }
    if (row.rebaselined) text += '; re-baselined'
    lines.push(...wrapLine(text))
  }
  const oneByOne = rows.filter((r) => r.outcome === 'not_checked' && r.reason === OTHER_MACHINE && !r.rebaselined).map((r) => idShown(r.finding_id))
  if (oneByOne.length) lines.push(...wrapLine(`Recorded on another machine; recheck one at a time to adopt this machine's key: ${oneByOne.join(' ')}`))
  lines.push("A recheck never changes a finding's status: only the person does.")
  return fenced(lines)
}
