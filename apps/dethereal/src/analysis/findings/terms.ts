/**
 * The narrow knowledge-graph term check on agent text written to a findings file.
 *
 * A text is refused when it holds:
 * - a `kg:` id, shown or not (no person writes one; a pasted chain or `evaluate` dump always carries them);
 * - a threat name the knowledge graph showed in this session;
 * - a condition-group attribute key shown in this session that is not a field of the element's own class.
 *
 * Exposure names are never terms (a rule's name is its exposure's name). A field of the element's own class is never
 * a term either, so the person's own remediation advice passes: "set encryption_in_transit on F-7 to clear Cleartext
 * transport". A shown term under three characters is not checked: it would match ordinary words. Matching ignores
 * case and treats spaces, underscores and hyphens between words alike. The refusal names the term, so the person
 * can rephrase.
 *
 * What was shown is kept by the dossier, in this process only and written nowhere; this module only reads it.
 */

/** The knowledge-graph terms the dossier showed for one model in this process. */
export interface ShownTerms {
  /** Threat names, as shown. */
  readonly threatNames: ReadonlySet<string>
  /** Condition-group attribute keys that are not fields of the element's own class (the dossier filters them). */
  readonly conditionKeys: ReadonlySet<string>
  /** Exposure names shown: never terms, even when a threat name or key equals one. */
  readonly exposureNames: ReadonlySet<string>
}

export const NO_TERMS_SHOWN: ShownTerms = { threatNames: new Set(), conditionKeys: new Set(), exposureNames: new Set() }

const KG_ID = /\bkg:[A-Za-z0-9_][A-Za-z0-9_.:/-]*/i

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether `text` holds `term` as a whole word or phrase, ignoring case and runs of spaces. */
function holds(text: string, term: string): boolean {
  const words = term.trim().split(/[\s_-]+/).filter(Boolean)
  if (words.length === 0) return false
  const pattern = words.map(escape).join('[\\s_-]+')
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${pattern}($|[^\\p{L}\\p{N}_])`, 'iu').test(text)
}

/** The first term `text` holds, or null. */
export function termIn(text: string, shown: ShownTerms): string | null {
  const id = KG_ID.exec(text)
  if (id) return id[0]
  const exempt = new Set([...shown.exposureNames].map((n) => n.trim().toLowerCase()))
  for (const set of [shown.threatNames, shown.conditionKeys]) {
    for (const term of set) {
      if (term.trim().length < 3 || exempt.has(term.trim().toLowerCase())) continue
      if (holds(text, term)) return term
    }
  }
  return null
}
