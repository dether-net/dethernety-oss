/**
 * The findings tool's sources, over the platform: the model's name, each element's facts now, what a held result
 * rests on, and the graph's fingerprint.
 *
 * One instance serves one tool call: the export and the exposure list are read at most once each, and a failed read
 * is read again on the next ask.
 */

import { ModelExposureReadError, type ModelExposureList, type SplitModel } from '@dethernety/dt-core'
import type { ElementFacts } from '../findings/facts.js'
import type { FindingSources } from '../findings/sources.js'
import type { ModelFingerprint } from '../findings/schema.js'
import { evidenceOf } from './evidence.js'
import { captureFacts, modelFacts } from './facts.js'
import { indexExposures } from './exposures.js'

/** The platform reads the dossier makes. */
export interface DossierReads {
  /** The platform model as a split export. */
  exportModel(modelId: string): Promise<SplitModel>
  /** Every exposure of the model, in one bounded read. */
  listExposures(modelId: string): Promise<ModelExposureList>
}

/** The graph's fingerprint as the graph side gives it; null when it can't tell. */
export type GraphFingerprintRead = (modelId: string) => Promise<{ rg1: string; contract: number | null; moduleVersion: string | null } | null>

/** A read made once per model, forgotten when it fails. */
function once<T>(read: (modelId: string) => Promise<T>): (modelId: string) => Promise<T> {
  const held = new Map<string, Promise<T>>()
  return (modelId) => {
    let p = held.get(modelId)
    if (!p) {
      p = read(modelId)
      held.set(modelId, p)
      p.catch(() => held.delete(modelId))
    }
    return p
  }
}

export function createFindingSources(reads: DossierReads, fingerprint: GraphFingerprintRead): FindingSources {
  const exportModel = once((id) => reads.exportModel(id))
  const listExposures = once((id) => reads.listExposures(id))
  return {
    async modelName(modelId) {
      try {
        return (await listExposures(modelId)).modelName
      } catch (err) {
        if (err instanceof ModelExposureReadError && err.code === 'model_not_found') return null
        throw err
      }
    },

    evidenceOf,

    // Through the capture a held result makes, so the facts now and the facts then are read the same way.
    async elementFacts(modelId, ids) {
      const { byId } = captureFacts(modelFacts(await exportModel(modelId)), indexExposures(await listExposures(modelId)), ids)
      return new Map<string, ElementFacts | null>(ids.map((id) => [id, byId[id] ?? null]))
    },

    async fingerprint(modelId): Promise<ModelFingerprint | null> {
      const now = await fingerprint(modelId)
      return now ? { rg1: now.rg1, contract: now.contract, module_version: now.moduleVersion } : null
    },
  }
}
