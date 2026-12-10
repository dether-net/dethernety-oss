/**
 * Which data classes suggest that a data item is a credential.
 *
 * This is a hint, never an answer: `validate_model_json` reports the items it matches as `credential_hints` and the
 * enrichment workflow proposes `is_credential: true` for the user to confirm. Nothing sets the field from here.
 *
 * Two rules, one place:
 *   - the credential data classes of the bundled general module, by module and class name, never by id;
 *   - a generic rule over any bound class name, so a credential class from any other module is recognised without
 *     being listed here.
 */

import { classKey, generalClass, type ClassRefLike } from '../utils/class-key.js'

/** The general module's credential data classes, by module and class name (`classKey`). */
export const CREDENTIAL_DATA_CLASSES: readonly string[] = ['User Credentials', 'Authentication Tokens'].map(generalClass)

/** Words in a data class name that mark credential material. */
export const CREDENTIAL_CLASS_NAME_PATTERN =
  /\b(credentials?|tokens?|secrets?|passwords?|passphrases?|private keys?|api keys?|certificates?|kubeconfig)\b/i

export type CredentialHintReason = 'stock-class' | 'class-name'

/** Why a bound class suggests a credential, or undefined when it does not. */
export function credentialClassHint(classData?: ClassRefLike | null): CredentialHintReason | undefined {
  if (!classData) return undefined
  const key = classKey(classData)
  if (key !== null && CREDENTIAL_DATA_CLASSES.includes(key)) return 'stock-class'
  return classData.name && CREDENTIAL_CLASS_NAME_PATTERN.test(classData.name) ? 'class-name' : undefined
}
