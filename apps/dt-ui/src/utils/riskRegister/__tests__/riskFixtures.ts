/**
 * The risk register's contract fixtures, held in dt-core beside the client they pin. Read as text, so each spec gets
 * its own copy.
 */
import type { RiskRegisterAllAnswer, RiskRow } from '@dethernety/dt-core'
import readRaw from '../../../../../../packages/dt-core/src/dt-risk-register/__fixtures__/risk-register-read.json?raw'
import allRaw from '../../../../../../packages/dt-core/src/dt-risk-register/__fixtures__/risk-register-all.json?raw'
import matrixRaw from '../../../../../../packages/dt-core/src/dt-risk-register/__fixtures__/risk-matrix-cases.json?raw'

export const readFixture = (): RiskRow[] => JSON.parse(readRaw)
export const allFixture = (): RiskRegisterAllAnswer => JSON.parse(allRaw)
export interface MatrixCase {
  name: string
  risks: { assessedLikelihood: RiskRow['assessedLikelihood']; assessedImpact: RiskRow['assessedImpact']; status: string }[]
  expected: { cells: Record<string, number>; placed: number; unassessed: number }
}
export const matrixCases = (): MatrixCase[] => JSON.parse(matrixRaw).cases
