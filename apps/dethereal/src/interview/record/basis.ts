/**
 * Where a value the server wrote came from: its basis, and the source that goes with it: the person's word in a turn
 * (an exception's, `turn:`, or a class-check answer's, `answer:`), a shared fact, a library model, a provider default, the weakest copy, a part's change set, or the server's
 * clear. An editor edit is the `edited` flag on whatever basis the value had.
 */

export const BASES = ['person', 'fact', 'library', 'provider_default', 'weakest_copy', 'change_set', 'cleared'] as const
export type Basis = (typeof BASES)[number]

/** The source each basis takes: a fixed word, or a prefix and an id. */
export const BASIS_SOURCE: Readonly<Record<Basis, { word: string } | { prefix: string | readonly string[] }>> = {
  person: { prefix: ['turn:', 'answer:'] },
  fact: { prefix: 'fact:' },
  library: { prefix: 'library:' },
  provider_default: { prefix: 'provider:' },
  weakest_copy: { word: 'weakest_copy' },
  change_set: { word: 'change_set' },
  cleared: { word: 'turn' },
}

const SOURCE_ID = /^[A-Za-z0-9_.:-]{1,256}$/

/** Whether a basis and a source go together. */
export function basisSourceValid(basis: string, source: string): basis is Basis {
  if (!(BASES as readonly string[]).includes(basis)) return false
  const rule = BASIS_SOURCE[basis as Basis]
  if ('word' in rule) return source === rule.word
  const prefix = (typeof rule.prefix === 'string' ? [rule.prefix] : rule.prefix).find((p) => source.startsWith(p))
  return prefix !== undefined && SOURCE_ID.test(source.slice(prefix.length))
}
