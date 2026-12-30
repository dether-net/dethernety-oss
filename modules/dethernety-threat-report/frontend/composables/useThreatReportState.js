// frontend/composables/useThreatReportState.js — the snapshot lifecycle state.
//
// State is a module-scoped reactive singleton (module-level refs), NOT a Pinia
// store: the host does not expose its Pinia instance to module bundles, and a
// module-local Pinia would be a separate, unsynced instance. One report renders
// at a time (the analysis-results page), so a single shared cell is correct;
// the root component resets it on mount.

import { reactive, ref } from 'vue'

/**
 * Pure lifecycle derivation — the single source of truth for which state the
 * report is in. Unit-tested directly (no Vue, no network).
 *
 *  - generating: a Generate/Recreate run is in flight (overrides everything).
 *  - never:      no snapshot has ever been generated → show the Generate CTA.
 *  - stale:      a snapshot exists but the live fingerprint no longer matches
 *                it → the model changed since generation; offer Recreate.
 *  - fresh:      a snapshot exists and still matches the live model.
 *
 * `live == null` (not yet fetched, or the fetch failed) is treated as "assume
 * fresh": we never cry stale on missing evidence (an honest empty-of-evidence
 * state, not a false alarm).
 */
export function deriveLifecycle({ generated, stored, live, generating }) {
  if (generating) return 'generating'
  if (!generated) return 'never'
  if (live && stored && live !== stored) return 'stale'
  return 'fresh'
}

// Module-scoped singletons, read by the root component.
const generating = ref(false)
const liveFingerprint = ref(null)

// The decisions made here since the report was made, laid over it until it is made again. They outlive the component, so
// a way to the editor and back does not seem to lose what is saved in the model. `editsOf` names the report they belong to.
const edited = reactive(new Map()) // exposure id → the decision as it was saved
const deleted = reactive(new Set())
let editsOf = null

/** Drops the decisions made on another report, or on this one before it was made again. */
function keepEditsOf(report) {
  if (report === editsOf) return
  editsOf = report
  edited.clear()
  deleted.clear()
}

/** Whether the kept decisions are those of this report: a late answer on another one must not join them. */
const holdsEditsOf = (report) => report === editsOf

/** What the tabs showed when the person left for the editor, given back once, to the same analysis. */
let left = null
const leaveWith = (analysisId, states) => { left = { analysisId, states: JSON.parse(JSON.stringify(states)) } }
function comeBack(analysisId) {
  const states = left?.analysisId === analysisId ? left.states : null
  left = null
  return states
}

export function useThreatReportState() {
  return { generating, liveFingerprint, edited, deleted, keepEditsOf, holdsEditsOf, leaveWith, comeBack }
}
