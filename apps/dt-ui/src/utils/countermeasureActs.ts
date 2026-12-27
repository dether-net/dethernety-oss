import { COUNTERMEASURE_ACTIONS, type CountermeasureAction } from '@dethernety/dt-core'

/** What a countermeasure can do to a technique, in words. */
export const ACTION_LABELS: Record<CountermeasureAction, string> = {
  mitigates: 'Mitigates',
  protectsAgainst: 'Protects against',
  isolates: 'Isolates',
  detects: 'Detects',
  deceives: 'Deceives',
  evicts: 'Evicts',
  restores: 'Restores',
  respondsTo: 'Responds to',
}

export const ACTION_HINTS: Record<CountermeasureAction, string> = {
  mitigates: 'lowers what the technique can achieve',
  protectsAgainst: 'keeps the technique from working',
  isolates: 'contains it, so it cannot spread',
  detects: 'notices the technique in use',
  deceives: 'misleads the attacker',
  evicts: 'removes the attacker',
  restores: 'repairs what was damaged',
  respondsTo: 'acts once it is noticed',
}

/**
 * How the coverage facts count each for an ATT&CK technique: its direct tier reads the first four, "detects" as detection
 * and the others as prevention. ATLAS techniques are not in the coverage at all.
 */
export const COVERAGE_GROUPS: { title: string, actions: CountermeasureAction[] }[] = [
  { title: 'Counts as prevention', actions: ['mitigates', 'protectsAgainst', 'isolates'] },
  { title: 'Counts as detection', actions: ['detects'] },
  { title: 'Not counted in coverage', actions: ['deceives', 'evicts', 'restores', 'respondsTo'] },
]

/** A technique by its MITRE id, and what the countermeasure does to it: one or more. */
export interface TechniqueActs {
  mitreId: string
  actions: CountermeasureAction[]
}

/** Links to techniques, one for each action, gathered by technique, in the order they come. */
export function actsByTechnique(acts: { action: CountermeasureAction, technique: { mitreId: string } }[]): TechniqueActs[] {
  const byId = new Map<string, CountermeasureAction[]>()
  for (const { action, technique } of acts) byId.set(technique.mitreId, [...(byId.get(technique.mitreId) ?? []), action])
  return [...byId].map(([mitreId, actions]) => ({ mitreId, actions }))
}

/** Actions in the order they are offered in, whichever was ticked first. */
export const inOrder = (actions: CountermeasureAction[]): CountermeasureAction[] =>
  COUNTERMEASURE_ACTIONS.filter(action => actions.includes(action))
