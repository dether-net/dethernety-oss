import type { Module, OrphanedClass } from '@dethernety/dt-core'

export type OrphanRow = OrphanedClass & { moduleName: string; classKind: string }

export interface OrphanGroup {
  label: string
  /** The class's GraphQL label: the admin mutations dispatch on it. */
  classKind: string
  rows: OrphanRow[]
}

const KINDS = [
  { key: 'orphanedComponentClasses', label: 'Component classes', classKind: 'ComponentClass' },
  { key: 'orphanedDataFlowClasses', label: 'Data-flow classes', classKind: 'DataFlowClass' },
  { key: 'orphanedSecurityBoundaryClasses', label: 'Security-boundary classes', classKind: 'SecurityBoundaryClass' },
  { key: 'orphanedControlClasses', label: 'Control classes', classKind: 'ControlClass' },
  { key: 'orphanedDataClasses', label: 'Data classes', classKind: 'DataClass' },
  { key: 'orphanedAnalysisClasses', label: 'Analysis classes', classKind: 'AnalysisClass' },
  { key: 'orphanedIssueClasses', label: 'Issue classes', classKind: 'IssueClass' },
] as const

/** Every module's orphaned classes by kind, in a fixed order, without the kinds that have none. */
export const orphanGroups = (modules: Module[]): OrphanGroup[] =>
  KINDS.map(({ key, label, classKind }) => ({
    label,
    classKind,
    rows: modules.flatMap(m => (m[key] ?? []).map(orphan => ({ ...orphan, moduleName: m.name, classKind }))),
  })).filter(group => group.rows.length > 0)

export const orphanCount = (modules: Module[]): number =>
  orphanGroups(modules).reduce((sum, group) => sum + group.rows.length, 0)
