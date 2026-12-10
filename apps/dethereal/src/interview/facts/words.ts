/**
 * The person's words as the record keeps them: a fact's mechanism statement, an exception's words, the role a fact was
 * heard from, a group's name. They are committed with the model, so they are checked before they are kept, and kept
 * as given (never normalised or paraphrased): short, free of control and format characters and of addresses, and never
 * shaped like a credential.
 */
import { BAD_CHAR } from '../util.js'

/** The longest statement or exception kept. */
export const WORDS_MAX = 300
/** The longest role, unit or group name kept. */
export const NAME_MAX = 100

export type WordsRefusal = 'words_invalid' | 'words_look_like_a_secret'

/** A run of 20 or more key characters with no separator that mixes letters and digits: a key or a token, not a word. */
const MIXED_RUN = /[A-Za-z0-9+/=]{20,}/gu
const LETTER = /\p{L}/u
const DIGIT = /\p{N}/u
/** A credential given with its name: with `=` any value; with `:`, "is" or "are" a value with a digit or a symbol. */
const SECRET_NAME = String.raw`(?:password|passphrase|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|creds?|credentials?)`
const NAMED_VALUE = new RegExp(String.raw`\b${SECRET_NAME}\s*=\s*\S|\bkey\s*=\s*\S|\b${SECRET_NAME}\s*(?::|\bis\b|\bare\b)\s*(?=\S*[\p{N}\p{P}\p{S}])\S{4,}`, 'iu')
const PEM = /-----BEGIN [A-Z0-9 ]+-----/u
/** A user and password in a URL. */
const URL_USERINFO = /:\/\/[^\s/@:]+:[^\s/@]+@/u
/** An address: a person's, which the words never keep. */
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/u

/** Whether the text is shaped like a credential. A long plain word, a cipher suite or a URL without a password is not. */
export function looksLikeSecret(text: string): boolean {
  if (NAMED_VALUE.test(text) || PEM.test(text) || URL_USERINFO.test(text)) return true
  for (const run of text.match(MIXED_RUN) ?? []) if (LETTER.test(run) && DIGIT.test(run)) return true
  return false
}

/** Why the words can't be kept, or null. */
export function wordsRefusal(text: unknown, max = WORDS_MAX): WordsRefusal | null {
  if (typeof text !== 'string' || !text.trim() || text.length > max || BAD_CHAR.test(text) || EMAIL.test(text)) return 'words_invalid'
  return looksLikeSecret(text) ? 'words_look_like_a_secret' : null
}

/** Why a role or unit a fact was heard from can't be kept, or null: a role or a unit, never an address. */
export function ownerRefusal(text: unknown): WordsRefusal | null {
  const r = wordsRefusal(text, NAME_MAX)
  return r ?? ((text as string).includes('@') ? 'words_invalid' : null)
}
