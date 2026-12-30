// frontend/lib/findingActions.js: what can be done with an exposure in its state, as the platform's own exposures tab
// has it, but for writing its attributes, which a report leaves out. An issue or a risk can be raised in any state, so
// these are not here. Pure; the words are in strings.js.
//
// Each action is { key, event }: `key` names it, `event` is what the host's service is asked for. They differ where one
// dialog of the platform serves two actions.

import { lifecycleStatus, provenanceOf } from './aggregateLedger.js'

const same = (key) => ({ key, event: key })

/**
 * @param {object} finding  an exposure of the ledger
 * @returns {Array<{key: string, event: string}>}
 */
export function actionsFor(finding) {
  if (!finding) return []

  // Whoever added an exposure themselves takes it out again; there is nothing of the platform's to decide on.
  if (provenanceOf(finding) === 'USER') return [same('delete')]

  // The model changed since the decision: only a review, in the dialog that decision was made in.
  if (finding.dispositionStale === true) return [{ key: 'review', event: lifecycleStatus(finding) === 'confirmed' ? 'add-note' : 'dispose' }]

  // A finding about held data is decided by recording how the copy is protected, or by disposing it: the platform
  // makes no editable copy of one, so Customize is not offered.
  const customize = finding.heldData === true ? [] : [same('supersede')]

  switch (lifecycleStatus(finding)) {
    case 'pending':
      return [same('affirm'), same('dispose'), ...customize]
    case 'confirmed':
      return [same('add-note'), ...customize]
    default:
      return [{ key: 'edit', event: 'dispose' }]
  }
}
