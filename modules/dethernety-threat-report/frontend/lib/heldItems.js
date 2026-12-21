// A finding about held data — one the platform raises on a holder about data items it holds — and the line that names
// those items. The snapshot stores them on the finding (`heldData`, `about`); any other finding has neither.

/** How many items the short line names before it counts the rest. */
const NAMED_AT_MOST = 3

/** The names of the data items a held finding is about, in name order; an unnamed item by its id. */
export function heldItemNames(finding) {
  if (finding?.heldData !== true || !Array.isArray(finding.about)) return []
  return finding.about.map((d) => d?.name || d?.id || '').filter(Boolean).sort((a, b) => a.localeCompare(b))
}

const listed = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/**
 * The short line under a held finding's name: "about A", "about A and B", "about A, B and C",
 * "about A, B, C and 2 more". Empty for any other finding, and for a held one with no item left.
 */
export function heldAboutText(finding) {
  const names = heldItemNames(finding)
  if (names.length === 0) return ''
  if (names.length <= NAMED_AT_MOST) return `about ${listed(names)}`
  return `about ${names.slice(0, NAMED_AT_MOST).join(', ')} and ${names.length - NAMED_AT_MOST} more`
}
