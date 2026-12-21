/**
 * The held input the platform builds, and the canonical hash of any input.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'crypto';
import { canonicalInputHash, heldPolicyInput, HELD_EVALUATION_REVISION } from '../policy-input';
import type { HeldInput } from '../policy-input';

describe('canonicalInputHash', () => {
  it('is the sha256 hex of the canonical JSON: keys sorted at every depth, array order kept', () => {
    const input = { b: [3, { z: 1, y: null }], a: { d: 'x', c: true } };
    const canonical = '{"a":{"c":true,"d":"x"},"b":[3,{"y":null,"z":1}]}';
    expect(canonicalInputHash(input)).toBe(createHash('sha256').update(canonical).digest('hex'));
    expect(canonicalInputHash(input)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes the input as the engine sees it: an undefined member is left out, toJSON applies', () => {
    expect(canonicalInputHash({ a: undefined })).toBe(canonicalInputHash({}));
    expect(canonicalInputHash({ a: null })).not.toBe(canonicalInputHash({}));
    expect(canonicalInputHash({ when: new Date('2030-01-01T00:00:00Z') })).toBe(canonicalInputHash({ when: '2030-01-01T00:00:00.000Z' }));
    expect(canonicalInputHash(undefined)).toBe(canonicalInputHash({}));
  });

  it('ignores key order and follows every value and the array order', () => {
    const a = { holding: { general: { at_rest: 'none', key_location: null } }, item: { regulatory_flags: ['GDPR', 'PCI'] } };
    const reordered = { item: { regulatory_flags: ['GDPR', 'PCI'] }, holding: { general: { key_location: null, at_rest: 'none' } } };
    expect(canonicalInputHash(reordered)).toBe(canonicalInputHash(a));
    expect(canonicalInputHash({ ...a, item: { regulatory_flags: ['PCI', 'GDPR'] } })).not.toBe(canonicalInputHash(a));
    expect(canonicalInputHash({ ...a, holding: { general: { ...a.holding.general, at_rest: 'storage' } } })).not.toBe(canonicalInputHash(a));
  });
});

describe('heldPolicyInput: judged link fields', () => {
  const base: HeldInput = {
    holding: {},
    item: { attributes: {}, sensitivity: 'unrecorded', is_credential: null, regulatory_flags: [], secrecy_period: 'unrecorded', secret_until: null },
    holder: { type: 'STORE' },
  };

  it('passes each prefix object of judged values, names as given, values a string or null', () => {
    const input = { ...base, holding: { general: { encryption_at_rest: 'storage', key_location: null }, other2: { level: 'unrecorded' } } };
    expect(heldPolicyInput(input).holding).toEqual(input.holding);
  });

  it('drops what is not a prefix object of judged values', () => {
    const holding = {
      general: { ok: 'x', bad_value: 3, list: ['a'], 'Bad-Name': 'y', nested: { a: 'b' }, '1st': 'z', _lead: 'z' },
      Upper: { a: 'b' },
      x: { a: 'b' },
      toolongprefixname: { a: 'b' },
      flat: 'storage',
      listed: [{ a: 'b' }],
      empty: null,
    };
    expect(heldPolicyInput({ ...base, holding } as unknown as HeldInput).holding).toEqual({ general: { ok: 'x' } });
  });

  it('never passes a key the platform owns, or the prototype', () => {
    const holding = JSON.parse(JSON.stringify({ dtx_general_kind: 'none', dethernety_marker: { a: 'b' } }));
    Object.defineProperty(holding, '__proto__', { value: { a: 'b' }, enumerable: true });
    const out = heldPolicyInput({ ...base, holding } as HeldInput).holding;
    expect(Object.keys(out)).toEqual([]);
  });
});

describe('HELD_EVALUATION_REVISION', () => {
  it("is 3: judged link fields reach the held input and their no-finding answers are the platform's", () => {
    expect(HELD_EVALUATION_REVISION).toBe(3);
  });
});
