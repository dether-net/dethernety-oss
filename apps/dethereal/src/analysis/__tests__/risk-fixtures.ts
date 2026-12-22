/** Register rows for the tools' tests, as `DtRiskRegister.read` answers them. */

import { RiskRegisterRequestError, type RiskRegisterErrorCode, type RiskRow } from '@dethernety/dt-core'

let n = 0

/** One open risk of model-1, its evidence anchored on `anchors` (one evidence row per list), newer with each call. */
export function riskRow(over: Partial<RiskRow> & { anchors?: string[][] } = {}): RiskRow {
  n++
  const { anchors = [['db']], ...rest } = over
  return {
    riskId: `risk-${n}`, modelId: 'model-1', modelName: 'Shop', refId: `DT-S-${n}`,
    causeText: 'a cause', eventText: `event ${n}`, impactText: 'an impact', origin: 'element',
    assessedLikelihood: null, assessedImpact: null, owner: null, reviewBy: null, notes: null,
    treatment: 'undecided', treatmentPlan: null, treatmentDue: null, treatmentSetBy: null, treatmentSetAt: null,
    status: 'open', createdBy: 'u', createdAt: '2026-12-19T10:00:00Z', updatedBy: 'u', updatedAt: '2026-12-19T10:00:00Z', rev: 1,
    evidence: anchors.map((ids, i) => ({ evidenceKey: `element:${ids[0]}#${i}`, kind: 'element', source: 'platform', label: '', evidenceSentence: '', linkedBy: 'u', linkedAt: null, anchorIds: ids })),
    ...rest,
  }
}

/** A register read that fails with `code`. */
export const failingRegister = (code: RiskRegisterErrorCode) => async (): Promise<RiskRow[]> => {
  throw new RiskRegisterRequestError(code, 'server-only text')
}
