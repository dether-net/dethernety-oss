import { COUNTERMEASURE_ACTIONS, type CountermeasureAct } from '@dethernety/dt-core'
import type { DispositionableFinding } from '@/composables/useFindingDisposition'
import { ACTION_LABELS } from '@/utils/countermeasureActs'
import type { MitreEntryKind } from '@/utils/mitreEntry'

/** What the lists of findings read of one: an exposure, or a countermeasure. */
export interface FindingRow extends DispositionableFinding {
  id: string
  name?: string
  description?: string
  type?: string
  category?: string
  score?: number
  attackVector?: string
  mitigationSuggestions?: string[]
  detectionMethods?: string[]
  tags?: string[]
  unresolvedReferences?: string[] | null
}

/** A MITRE entry a finding names: a technique or a mitigation. */
export interface MitreRow {
  key: string
  /** Its MITRE id: T1190, M1041, D3-MENCR, AML.T0051. */
  id: string
  name: string
  /** Why the finding names it, where that is recorded. */
  reason?: string
  /** MITRE's own text about it. */
  description?: string | null
  /** What it is, for its dialog. */
  kind: MitreEntryKind
}

type Entry = { id: string, name?: string | null, description?: string | null }
const rowOf = (entry: Entry, id: string, kind: MitreEntryKind): MitreRow => ({
  key: entry.id,
  id,
  name: entry.name ?? '',
  description: entry.description,
  kind,
})

/** The techniques an exposure is exploited by, ATT&CK then ATLAS. */
export function techniquesOfExposure(item: {
  exploitedBy?: (Entry & { attack_id: string })[]
  exploitedByAtlas?: (Entry & { atlas_id: string })[]
}): MitreRow[] {
  return [
    ...(item.exploitedBy ?? []).map(t => rowOf(t, t.attack_id, 'technique')),
    ...(item.exploitedByAtlas ?? []).map(t => rowOf(t, t.atlas_id, 'atlas-technique')),
  ]
}

/** A finding's MITRE entries of one sort, under a title. */
export interface MitreGroup {
  title: string
  entries: MitreRow[]
}

/** The groups that have any entry. */
const filled = (groups: MitreGroup[]): MitreGroup[] => groups.filter(group => group.entries.length > 0)

export const groupsOfExposure = (item: Parameters<typeof techniquesOfExposure>[0]): MitreGroup[] =>
  filled([{ title: 'Exploited by', entries: techniquesOfExposure(item) }])

type CountermeasureEntries = {
  actsOn?: CountermeasureAct[]
  mitigations?: (Entry & { attack_id: string })[]
  defendedTechniques?: (Entry & { d3fendId: string })[]
  mitigationsAtlas?: (Entry & { atlas_id: string })[]
}

/**
 * The techniques a countermeasure acts on, by what it does to them, each with the reason recorded for it. Then what the
 * countermeasure puts in place: the ATT&CK mitigations, the D3FEND techniques, the ATLAS mitigations.
 */
export function groupsOfCountermeasure(item: CountermeasureEntries): MitreGroup[] {
  return filled([
    ...COUNTERMEASURE_ACTIONS.map(action => ({
      title: ACTION_LABELS[action],
      entries: (item.actsOn ?? []).filter(act => act.action === action).map(({ technique, justification, framework }) => ({
        ...rowOf(technique, technique.mitreId, framework === 'ATLAS' ? 'atlas-technique' : 'technique'),
        ...(justification ? { reason: justification } : {}),
      })),
    })),
    {
      title: 'Puts in place',
      entries: [
        ...(item.mitigations ?? []).map(m => rowOf(m, m.attack_id, 'mitigation')),
        ...(item.defendedTechniques ?? []).map(t => rowOf(t, t.d3fendId, 'defend')),
        ...(item.mitigationsAtlas ?? []).map(m => rowOf(m, m.atlas_id, 'atlas-mitigation')),
      ],
    },
  ])
}

/** The same entries as one list, each once: a technique can be both protected against and detected. */
export function entriesOfCountermeasure(item: CountermeasureEntries): MitreRow[] {
  return [...new Map(groupsOfCountermeasure(item).flatMap(group => group.entries).map(entry => [entry.key, entry])).values()]
}

/** A finding's name as shown: one made of a class's key is written as words. */
export function findingName(item: { name?: string | null }): string {
  const name = item.name?.replaceAll('_', ' ') ?? ''
  return name.charAt(0).toUpperCase() + name.slice(1)
}

const inWords = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replaceAll('_', ' ')

/**
 * What a finding is rated and called, in words, as far as it says: its score, how it is reached, its type and category.
 * "Score", not "CVSS": the platform's score is a 0–10 triage value like CVSS, not strict CVSS.
 */
export function findingFacts(item: FindingRow): string[] {
  return [
    ...(item.score != null ? [`Score ${item.score}`] : []),
    ...[item.attackVector, item.type, item.category].flatMap(value => (value ? [inWords(value)] : [])),
  ]
}
