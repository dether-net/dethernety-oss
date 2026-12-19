/**
 * The risk matrix's counts: likelihood by impact, as people rated them. A risk is placed when both ratings are set;
 * every other risk in the population is unassessed, and one with a single rating is also counted on its own row or
 * column. Closed risks are left out unless asked for.
 */
import type { RiskImpact, RiskLikelihood } from '@dethernety/dt-core'

export interface RiskMatrixInput {
  assessedLikelihood: RiskLikelihood | null
  assessedImpact: RiskImpact | null
  status?: string | null
}

export interface RiskMatrix {
  /** Populated cells only, keyed `LIKELIHOOD|IMPACT`. */
  cells: Record<string, number>
  placed: number
  unassessed: number
  /** Risks with exactly one rating (also counted in `unassessed`). */
  partlyAssessed: number
  likelihoodOnly: Partial<Record<RiskLikelihood, number>>
  impactOnly: Partial<Record<RiskImpact, number>>
  /** The risks counted: placed plus unassessed. */
  population: number
}

export const cellKey = (likelihood: RiskLikelihood, impact: RiskImpact): string => `${likelihood}|${impact}`

export function parseCellKey(key: string): { likelihood: RiskLikelihood; impact: RiskImpact } {
  const [likelihood, impact] = key.split('|') as [RiskLikelihood, RiskImpact]
  return { likelihood, impact }
}

export function buildRiskMatrix(rows: readonly RiskMatrixInput[], options: { includeClosed?: boolean } = {}): RiskMatrix {
  const matrix: RiskMatrix = { cells: {}, placed: 0, unassessed: 0, partlyAssessed: 0, likelihoodOnly: {}, impactOnly: {}, population: 0 }
  for (const row of rows) {
    if (!options.includeClosed && (row.status ?? 'open') === 'closed') continue
    matrix.population++
    const l = row.assessedLikelihood
    const i = row.assessedImpact
    if (l && i) {
      const key = cellKey(l, i)
      matrix.cells[key] = (matrix.cells[key] ?? 0) + 1
      matrix.placed++
      continue
    }
    matrix.unassessed++
    if (l) {
      matrix.partlyAssessed++
      matrix.likelihoodOnly[l] = (matrix.likelihoodOnly[l] ?? 0) + 1
    } else if (i) {
      matrix.partlyAssessed++
      matrix.impactOnly[i] = (matrix.impactOnly[i] ?? 0) + 1
    }
  }
  return matrix
}
