// frontend/lib/exposureDetail.js: one exposure as the details beside the table tell it. Pure. The texts are the ones the
// report was made with, not read again. The suggestions come with the kind of exposure: they are never controls in place.

import { dispositionKindLabel, provenanceOf, scoreBand } from './aggregateLedger.js'
import { heldItemNames } from './heldItems.js'
import { plainDescription } from './mitreText.js'

/** The texts of a list that may be missing, each once and without the empty ones. */
const textsOf = (list) => [...new Set((Array.isArray(list) ? list : []).filter((x) => x != null).map((x) => String(x).trim()).filter(Boolean))]

/** @param {object} finding  a finding of the ledger, annotated or not; null gives null */
export function buildExposureDetail(finding) {
  if (!finding || typeof finding !== 'object') return null
  return {
    name: finding.name ?? '',
    score: finding.score ?? null,
    band: finding.band ?? scoreBand(finding.score),
    attackVector: finding.attackVector ?? null,
    provenance: finding.provenance ?? provenanceOf(finding),
    /** The data items it is about, by name; empty for an exposure that is about none. */
    about: heldItemNames(finding),
    description: plainDescription(finding.description),
    references: plainDescription(finding.references),
    mitigationSuggestions: textsOf(finding.mitigationSuggestions),
    detectionMethods: textsOf(finding.detectionMethods),
    disposition:
      finding.dispositionKind == null
        ? null
        : {
            kindLabel: dispositionKindLabel(finding.dispositionKind),
            reason: finding.dispositionReason ?? null,
            by: finding.dispositionedBy ?? null,
            at: finding.dispositionedAt ?? null,
            stale: finding.dispositionStale === true,
          },
  }
}
