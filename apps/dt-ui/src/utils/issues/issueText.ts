/** An issue's status, class fields, log entries and free texts, in the words the Issues page shows. */
import { ISSUE_CAPS } from '@dethernety/dt-core'
import type { IssueAttributes, IssueCloseReason, IssueEntry, IssueRecord, IssueSeverity, IssueStatus } from '@dethernety/dt-core'
import { RISK_CONTROL_CHARS } from '@dethernety/dt-core/risk-register'
import { CLOSE_REASON_LABELS, FIELD_LABELS, ISSUE_COPY, SEVERITY_LABELS, STATUS_LABELS } from './issueCopy'

const statusText = (status: string | null, reason: string | null): string => {
  if (status === 'closed' && reason) return ISSUE_COPY.closedStatus(CLOSE_REASON_LABELS[reason as IssueCloseReason] ?? reason)
  return STATUS_LABELS[status as IssueStatus] ?? status ?? ISSUE_COPY.notSet
}

/** The status, and for a closed issue why it is closed. */
export const statusLabel = (issue: Pick<IssueRecord, 'status' | 'closeReason'>): string => statusText(issue.status, issue.closeReason)

const UNITS: readonly [unit: Intl.RelativeTimeFormatUnit, ms: number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]
const ago = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

/** How long ago, in words: "3 days ago", "just now" under a minute; empty for no date. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const elapsed = now - Date.parse(iso)
  if (Number.isNaN(elapsed)) return ''
  const unit = UNITS.find(([, ms]) => elapsed >= ms)
  return unit ? ago.format(-Math.floor(elapsed / unit[1]), unit[0]) : 'just now'
}

const ACRONYMS = new Set(['id', 'cve', 'cvss', 'cwe', 'url'])
/** A class field's key as a label: `cveId` as "CVE ID", `rootCause` as "Root cause". */
export function fieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .map((word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word.toLowerCase()))
    .join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * The class fields that have a value, as label and text. `labelOf` names a field, by its key in words when left out;
 * `valueOf` names a value.
 */
export function attributeLines(
  attributes: IssueAttributes | null,
  labelOf: (key: string) => string = fieldLabel,
  valueOf: (key: string, value: string) => string = (_key, value) => value,
): { key: string; label: string; value: string }[] {
  const text = (key: string, v: unknown) => (typeof v === 'boolean' ? (v ? ISSUE_COPY.yes : ISSUE_COPY.no) : valueOf(key, String(v)))
  return Object.entries(attributes ?? {})
    .map(([key, value]) => ({ key, label: labelOf(key), value: [value].flat().map((v) => text(key, v)).join(', ') }))
    .filter((line) => line.value.trim() !== '')
}

/** The address when it may be followed from here; null for anything but http and https. */
export function safeExternalUrl(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null
}

const NAMES_SHOWN = 5
const listNames = (items: readonly string[]): string => {
  const shown = items.slice(0, NAMES_SHOWN).join(', ')
  return items.length > NAMES_SHOWN ? `${shown} ${ISSUE_COPY.more(items.length - NAMES_SHOWN)}` : shown
}

/** What an entry of the log says; a note says its text. A status entry's own note is shown apart. */
export function entryLine(entry: IssueEntry, day: (iso: string) => string): string {
  switch (entry.kind) {
    case 'note':
      return entry.text ?? ''
    case 'created':
      return ISSUE_COPY.logCreated
    case 'status': {
      const line = ISSUE_COPY.logStatus(statusText(entry.from, null), statusText(entry.to, entry.field))
      return entry.items.length > 0 ? `${line}. ${ISSUE_COPY.logDuplicateOf(listNames(entry.items))}` : line
    }
    case 'changed': {
      const value = (v: string | null): string => {
        if (entry.field === 'severity') return v ? (SEVERITY_LABELS[v as IssueSeverity] ?? v) : ISSUE_COPY.notRated
        if (!v) return ISSUE_COPY.notSet
        return entry.field === 'dueDate' ? day(v) : v
      }
      const field = FIELD_LABELS[entry.field ?? ''] ?? entry.field ?? ''
      return ISSUE_COPY.logChanged(field.charAt(0).toUpperCase() + field.slice(1), value(entry.from), value(entry.to))
    }
    case 'edited':
      return ISSUE_COPY.logEdited(entry.items.map((key) => FIELD_LABELS[key] ?? key).join(', '))
    case 'linked':
      return ISSUE_COPY.logLinked(listNames(entry.items))
    case 'unlinked':
      return ISSUE_COPY.logUnlinked(listNames(entry.items))
    default:
      return ISSUE_COPY.logDuplicates(listNames(entry.items))
  }
}

/** A user may change only the notes they wrote; the log's own entries are fixed. */
export const isOwnNote = (entry: Pick<IssueEntry, 'kind' | 'by'>, me: string | null): boolean =>
  entry.kind === 'note' && me !== null && entry.by === me

export const NOTE_CAP = ISSUE_CAPS.note
export const REASON_CAP = ISSUE_CAPS.statusNote

/** Why a text cannot be saved, by the server's own rules; null when it can. A blank one is not judged here. */
export function textProblem(text: string, cap: number): string | null {
  if (text.length > cap) return ISSUE_COPY.tooLong(cap)
  return RISK_CONTROL_CHARS.test(text) ? ISSUE_COPY.controlChar : null
}
