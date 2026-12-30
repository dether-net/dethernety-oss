// A finding about held data — one the platform raises on a holder about data items it holds — and the line that names
// those items. The snapshot stores them on the finding (`heldData`, `about`); any other finding has neither.

import { EXPOSURES } from './strings.js'

/** The names of the data items a held finding is about, in name order; an unnamed item by its id. */
export function heldItemNames(finding) {
  if (finding?.heldData !== true || !Array.isArray(finding.about)) return []
  return finding.about.map((d) => d?.name || d?.id || '').filter(Boolean).sort((a, b) => a.localeCompare(b))
}

/** The short line under a held finding's name. Empty for any other finding, and for a held one with no item left. */
export function heldAboutText(finding) {
  const names = heldItemNames(finding)
  return names.length > 0 ? EXPOSURES.aboutShort(names) : ''
}
