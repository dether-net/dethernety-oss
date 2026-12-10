/**
 * The data classes' fields a shared fact answers, by the class's module and name: where a data item's weakest copy
 * reads each from. Each is a boolean whose secure value is true.
 */
import type { CoverageEntry } from './types.js'

const TLS_ONLY = ['only over tls', 'only over https', 'no cleartext fallback', 'no plaintext fallback']
const HSTS = ['hsts enabled', 'hsts enforced']
const KMS_ENCRYPTED = ['encrypted with kms']
const KMS_KEYS = ['encrypted with kms', 'kms managed keys']

export const DATA_CLASSES: Readonly<Record<string, readonly CoverageEntry[]>> = {
  'dethernety-general/Authentication Tokens': [
    { field: 'tls_only_transport', aggregate: 'flows', fact: { kind: 'transit', phrases: TLS_ONLY } },
  ],
  'dethernety-general/Customer & Personal Data': [
    { field: 'encrypted_at_rest', aggregate: 'stores', fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'hsts_enforced', aggregate: 'flows', fact: { kind: 'transit', phrases: HSTS } },
    { field: 'keys_managed_in_hsm_or_kms', aggregate: 'stores', fact: { kind: 'at_rest', phrases: KMS_KEYS } },
    { field: 'tls_only_transport', aggregate: 'flows', fact: { kind: 'transit', phrases: TLS_ONLY } },
  ],
  'dethernety-general/Security Logs': [
    { field: 'tls_only_transport', aggregate: 'flows', fact: { kind: 'transit', phrases: TLS_ONLY } },
    { field: 'encrypted_at_rest', aggregate: 'stores', fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
  ],
  'dethernety-general/System Configuration': [
    { field: 'encrypted_at_rest', aggregate: 'stores', fact: { kind: 'at_rest', phrases: KMS_ENCRYPTED } },
    { field: 'tls_only_transport', aggregate: 'flows', fact: { kind: 'transit', phrases: TLS_ONLY } },
  ],
  'dethernety-general/User Credentials': [
    { field: 'tls_only_transport', aggregate: 'flows', fact: { kind: 'transit', phrases: TLS_ONLY } },
    { field: 'hsts_enforced', aggregate: 'flows', fact: { kind: 'transit', phrases: HSTS } },
  ],
}
