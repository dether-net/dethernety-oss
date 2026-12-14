/**
 * The findings `list` lines over plain records. The file they come from may be a cloned repository's, so every
 * value is neutralised and cut, and the lines come framed (banner and fence). The same four freshness words are
 * used everywhere, plus "can't tell" when this machine's key can't check the digests.
 *
 *   F-002  open  Cleartext hop into the orders zone
 *          facts changed: cmp-12 controls, flw-07 encryption
 *   2 to recheck: F-002 F-005
 *   Git: not committed (set in threat-analysis/.gitignore)
 */

import type { IgnoreState } from '../findings/gitignore.js'
import type { How } from '../findings/recheck.js'
import { fenced } from './fence.js'
import { cutEnd, named, shortIdsOf, type ShortId } from './names.js'
import { asciiId, neutral } from './neutral.js'
import { wrapLine } from './wrap.js'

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

/** The `list` lines: one block per finding, the summary line, the git line; framed. */
export function findingsLines(rows: FindingRow[], ignore: IgnoreState, path: string): string[] {
  const lines: string[] = [...wrapLine(`Findings: ${rows.length}, ${cutEnd(neutral(path), 60)}`)]
  const short = shortsOf(changedIds(rows))
  for (const row of rows) {
    const status = STATUSES.has(row.status) ? row.status : `status ${cutEnd(neutral(row.status), 16)}`
    const severity = row.severity ? `  severity ${cutEnd(neutral(row.severity), 12)}` : ''
    lines.push(...wrapLine(`${idShown(row.id).padEnd(5)}  ${status}${severity}  ${cutEnd(neutral(row.title), 60)}`))
    lines.push(...wrapLine(`${BODY}${freshnessWords(row.freshness, row.id, short)}`))
  }
  const stale = rows.filter(toRecheck).map((r) => idShown(r.id))
  lines.push(...wrapLine(stale.length ? `${stale.length} to recheck: ${stale.join(' ')}` : 'None to recheck.'))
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
