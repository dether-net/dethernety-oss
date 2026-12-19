import { describe, expect, it } from 'vitest'
import { buildRiskMatrix, cellKey, parseCellKey } from '../riskMatrix'
import { matrixCases } from './riskFixtures'

describe('buildRiskMatrix — the shared parity cases', () => {
  for (const c of matrixCases()) {
    it(c.name, () => {
      const m = buildRiskMatrix(c.risks)
      expect({ cells: m.cells, placed: m.placed, unassessed: m.unassessed }).toEqual(c.expected)
    })
  }
})

describe('buildRiskMatrix', () => {
  const rows = [
    { assessedLikelihood: 'LIKELY' as const, assessedImpact: 'HIGH' as const, status: 'open' },
    { assessedLikelihood: 'RARE' as const, assessedImpact: null, status: 'open' },
    { assessedLikelihood: null, assessedImpact: 'CRITICAL' as const, status: 'open' },
    { assessedLikelihood: null, assessedImpact: null, status: 'open' },
    { assessedLikelihood: 'POSSIBLE' as const, assessedImpact: 'LOW' as const, status: 'closed' },
  ]

  it('counts partly assessed risks on their side and as unassessed', () => {
    const m = buildRiskMatrix(rows)
    expect(m).toMatchObject({ placed: 1, unassessed: 3, partlyAssessed: 2, population: 4 })
    expect(m.likelihoodOnly).toEqual({ RARE: 1 })
    expect(m.impactOnly).toEqual({ CRITICAL: 1 })
  })

  it('leaves closed risks out unless asked', () => {
    expect(buildRiskMatrix(rows).cells[cellKey('POSSIBLE', 'LOW')]).toBeUndefined()
    expect(buildRiskMatrix(rows, { includeClosed: true }).cells[cellKey('POSSIBLE', 'LOW')]).toBe(1)
  })

  it('gives an empty grid with its count when every risk is unassessed', () => {
    const m = buildRiskMatrix([{ assessedLikelihood: null, assessedImpact: null }])
    expect(m).toMatchObject({ cells: {}, placed: 0, unassessed: 1 })
  })

  it('round-trips a cell key', () => {
    expect(parseCellKey(cellKey('ALMOST_CERTAIN', 'LOW'))).toEqual({ likelihood: 'ALMOST_CERTAIN', impact: 'LOW' })
  })
})
