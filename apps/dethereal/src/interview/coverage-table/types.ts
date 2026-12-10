/**
 * The coverage table's vocabulary: a data class field a shared fact answers, and the rule by which a fact's words
 * literally answer it.
 *
 * Field semantics only: which fact answers a field and where a data item's weakest copy reads it from. Never a link
 * from a field to a rule, an exposure, a countermeasure or a criticality.
 */
import type { FactKind } from '../record/schema.js'

/** One field a shared fact answers: a boolean, secure when true. */
export interface CoverageEntry {
  field: string
  /** Where a data item's weakest copy reads the field from: its stores, or the flows that carry it */
  aggregate: 'stores' | 'flows'
  /** The fact whose words literally answer the field (`factCovers`) */
  fact: { kind: FactKind; phrases: readonly string[] }
}

// =============================================================================
// Literal coverage: when a fact's words answer a field
// =============================================================================

/** Phrases too generic to answer any field on their own. */
export const GENERIC_PHRASES: ReadonlySet<string> = new Set(['tls', 'ssl', 'encrypted', 'encryption', 'enabled', 'secure', 'yes', 'on', 'true', 'protected'])

/**
 * The only words a fact may hold besides the phrase that answers a field. Any other word (a negation, a hedge, a
 * tense, a scope, a word in another language) leaves the field to its question: a missed match costs a question, a
 * wrong one a false-secure value.
 */
export const FILLER_WORDS: ReadonlySet<string> = new Set([
  'we', 'our', 'us', 'the', 'a', 'an', 'all', 'every', 'each', 'it', 'its', 'is', 'are', 'there', 'now', 'use', 'uses',
  'using', 'have', 'has', 'with', 'for', 'of', 'by', 'via', 'through', 'in', 'at', 'on', 'everywhere', 'always', 'both',
  'fully', 'strictly', 'enforced', 'enforces', 'configured', 'enabled', 'active', 'place', 'set', 'up', 'turned',
])
/** Words that open a question or an instruction; a fact that opens with one is not a statement of what is. */
const NOT_A_STATEMENT: ReadonlySet<string> = new Set([
  'is', 'are', 'do', 'does', 'did', 'have', 'has', 'was', 'were', 'can', 'could', 'will', 'would', 'should', 'shall',
  'may', 'might', 'whether', 'if', 'use', 'enforce', 'set', 'turn', 'turned', 'configure', 'enable', 'require', 'add',
  'deploy', 'install', 'make',
])
/** The characters a fact may hold: letters, digits, spaces and plain punctuation. A symbol may carry a negation. */
const FACT_CHARS = /^[\p{L}\p{N}\s.,:'\u2019"()-]*$/u
/** The most words a fact may have and still answer a field: past it, the phrase is a passing mention. */
export const MAX_FACT_WORDS = 24

/**
 * Words as matching reads them: NFKC, lower case, apostrophes and their look-alikes dropped, anything else that is not
 * a letter or a digit as a space, single spaces. `factCovers` takes a fact's words as the person gave them, never in
 * this form: the checks on the raw text come first.
 */
export function normaliseFactWords(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/['\u2019\u00b4`\u02bc\u2032]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/**
 * A fact's words as matching reads them, or null when they are no plain statement: a character outside letters,
 * digits, spaces and plain punctuation (a question mark in any script, a symbol, a format or combining character),
 * an opening as a question or an instruction, or more than `MAX_FACT_WORDS` words. Takes the words as the person gave
 * them, never in their normalised form.
 */
export function statementWords(text: string): string[] | null {
  const raw = text.normalize('NFKC')
  if (!FACT_CHARS.test(raw)) return null
  const words = normaliseFactWords(raw).split(' ').filter(Boolean)
  if (!words.length || words.length > MAX_FACT_WORDS || NOT_A_STATEMENT.has(words[0]!)) return null
  return words
}

/**
 * The phrases found in the words as whole words (a phrase in `skip` never counts), and which words they cover.
 */
export function phrasesIn(words: readonly string[], phrases: readonly string[], skip: ReadonlySet<string> = new Set()): { found: string[]; covered: boolean[] } {
  const covered = new Array<boolean>(words.length).fill(false)
  const found: string[] = []
  for (const phrase of phrases) {
    const p = normaliseFactWords(phrase).split(' ').filter(Boolean)
    if (!p.length || skip.has(p.join(' '))) continue
    for (let i = 0; i + p.length <= words.length; i++) {
      if (!p.every((w, j) => words[i + j] === w)) continue
      if (!found.includes(phrase)) found.push(phrase)
      for (let j = 0; j < p.length; j++) covered[i + j] = true
    }
  }
  return { found, covered }
}

/**
 * Whether a fact's words, as the person gave them, literally answer an entry: the fact is of the entry's kind and a
 * plain statement (`statementWords`), one of its phrases appears as whole words, and every other word is a filler
 * word.
 */
export function factCovers(entry: { fact?: CoverageEntry['fact'] }, fact: { kind: FactKind; words: string }): boolean {
  if (!entry.fact || entry.fact.kind !== fact.kind || typeof fact.words !== 'string') return false
  const words = statementWords(fact.words)
  if (!words) return false
  const { found, covered } = phrasesIn(words, entry.fact.phrases, GENERIC_PHRASES)
  return found.length > 0 && words.every((w, i) => covered[i] || FILLER_WORDS.has(w))
}
