/**
 * What the Browser says about the things in a folder: the line of facts on a tile, and what a folder's delete does to
 * its content. A model with no issues or risks says nothing about them: "0 issues" would read as "safe".
 */
import type { IssueRecord, IssueSeverity } from '@dethernety/dt-core'
import { SEVERITY_LABELS } from './issues/issueCopy'
import { isUnfinished } from './issues/issueFilters'
import { formatRelative } from './relativeTime'

/** The severities a tile names; the lower ones are only counted. */
export type MarkedSeverity = Extract<IssueSeverity, 'critical' | 'high'>
const MARKED: MarkedSeverity[] = ['critical', 'high']

/** One fact of a tile's line. `hint` is its full wording, for the tooltip. */
export interface TileFact {
  key: string
  text: string
  hint: string
  /** The worst severity among the counted issues, and how many have it. */
  worst?: { severity: MarkedSeverity, text: string }
}

export interface ModelIssueCounts {
  unfinished: number
  worst: { severity: MarkedSeverity, count: number } | null
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Each model's unfinished issues; an issue on several models counts for each. */
export function issueCountsByModel (
  issues: readonly Pick<IssueRecord, 'status' | 'severity' | 'models'>[],
): Map<string, ModelIssueCounts> {
  const severities = new Map<string, (IssueSeverity | null)[]>()
  for (const issue of issues) {
    if (!isUnfinished(issue)) continue
    for (const { id } of issue.models) {
      if (id) severities.set(id, [...(severities.get(id) ?? []), issue.severity])
    }
  }
  return new Map([...severities].map(([id, all]) => {
    const severity = MARKED.find(s => all.includes(s))
    return [id, {
      unfinished: all.length,
      worst: severity ? { severity, count: all.filter(s => s === severity).length } : null,
    }]
  }))
}

/** Each model's risks that are not closed. */
export function openRisksByModel (risks: readonly { modelId: string, status: string }[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const risk of risks) {
    if (risk.status !== 'closed') counts.set(risk.modelId, (counts.get(risk.modelId) ?? 0) + 1)
  }
  return counts
}

export function modelFacts ({ issues, risks, openedAt }: {
  issues?: ModelIssueCounts
  risks?: number
  openedAt?: string
}): TileFact[] {
  const facts: TileFact[] = []
  if (issues) {
    const worst = issues.worst
      ? {
        severity: issues.worst.severity,
        text: `${issues.worst.count} ${SEVERITY_LABELS[issues.worst.severity].toLowerCase()}`,
      }
      : undefined
    facts.push({
      key: 'issues',
      text: plural(issues.unfinished, 'issue'),
      hint: plural(issues.unfinished, 'unfinished issue') + (worst ? ` (${worst.text})` : ''),
      worst,
    })
  }
  if (risks) facts.push({ key: 'risks', text: plural(risks, 'risk'), hint: plural(risks, 'open risk') })
  if (openedAt) {
    const text = `opened ${formatRelative(openedAt)}`
    facts.push({ key: 'opened', text, hint: `${text} by you, in this browser` })
  }
  return facts
}

export function folderFacts ({ folders, models, controls }: {
  folders: number
  models: number
  controls: number
}): TileFact[] {
  const facts: TileFact[] = [
    { key: 'folders', n: folders, one: 'folder' },
    { key: 'models', n: models, one: 'model' },
    { key: 'controls', n: controls, one: 'control' },
  ].filter(({ n }) => n > 0).map(({ key, n, one }) => ({ key, text: plural(n, one), hint: plural(n, one) }))
  return facts.length > 0 ? facts : [{ key: 'empty', text: 'Empty', hint: 'Empty' }]
}

export function controlFacts (classNames: string[]): TileFact[] {
  if (classNames.length === 0) return [{ key: 'class', text: 'No class', hint: 'No class' }]
  const text = classNames.length === 1 ? classNames[0] : `${classNames.length} classes`
  return [{ key: 'class', text, hint: classNames.join(', ') }]
}

/** The question before a folder is deleted. `content` is null when it is not known what the folder holds. */
export function deleteFolderMessage (name: string, content: { models: number, controls: number } | null): string {
  const question = `Delete the folder "${name}"?`
  if (!content) return `${question} Any models and controls in it move to Home. They are not deleted.`
  const { models, controls } = content
  if (models + controls === 0) return `${question} It is empty.`
  const held = [models && plural(models, 'model'), controls && plural(controls, 'control')].filter(Boolean).join(' and ')
  return models + controls === 1
    ? `${question} Its ${held} moves to Home. It is not deleted.`
    : `${question} Its ${held} move to Home. They are not deleted.`
}
