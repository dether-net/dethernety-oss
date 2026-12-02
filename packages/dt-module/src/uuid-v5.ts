import { createHash } from 'node:crypto';

/**
 * Name-based UUID version 5 (RFC 9562 §5.5): SHA-1 over the namespace's 16 bytes followed by the
 * name's UTF-8 bytes, with the version and variant bits set. Byte-for-byte the same result as the
 * `uuid` package's `v5(name, namespace)`, which class ids were derived with before; the fixed ids in
 * `__tests__/identity.test.ts` pin that. Class ids are stored, so this output must never change.
 *
 * Internal: not re-exported from the package index.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidv5(name: string, namespace: string): string {
  if (!UUID_RE.test(namespace)) {
    throw new TypeError(`Invalid UUID namespace: ${namespace}`);
  }
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
