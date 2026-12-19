import { describe, expect, it } from 'vitest';
import {
  RISK_CAPS,
  RISK_CONTROL_CHARS,
  RISK_ERROR_CODES,
  RISK_EVIDENCE_PLATFORM_FIELDS,
  RISK_EVIDENCE_SHARED_KEYS,
  RISK_REFID_COLLISION_MESSAGE,
  checkRiskEvidenceAnswer,
  checkRiskEvidenceDeclaration,
  evidenceKeyKind,
  isRiskPlainObject,
  isRiskThenable,
  riskFrozenClone,
  riskKeyList,
  riskOneLine,
} from '../risk-register';
import { runRiskEvidenceContractSuite } from '../testing/contract/risk-evidence.contract';
import {
  exampleRiskEvidenceAccepts,
  exampleRiskEvidenceModule,
  exampleRiskEvidenceRefuses,
} from '../testing/fixtures/risk-evidence';

describe('evidenceKeyKind', () => {
  it.each([
    ['ex:item', 'ex'],
    ['ab-item:a:b', 'ab-item'],
    ['A9:x', 'A9'],
    ['element:abc', 'element'],
    ['exposure:el:exp', 'exposure'],
    [`${'k'.repeat(32)}:x`, 'k'.repeat(32)],
  ])('%s → %s', (key, kind) => {
    expect(evidenceKeyKind(key)).toBe(kind);
  });

  it.each([
    ['no colon', 'plainkey'],
    ['an empty rest', 'ex:'],
    ['an empty kind', ':x'],
    ['a leading digit', '9a:x'],
    ['a uuid before the colon', '0b9c1f2e-1111-2222-3333-444455556666:x'],
    ['a kind with an underscore', 'e_x:x'],
    ['a kind of 33 characters', `${'k'.repeat(33)}:x`],
  ])('null for %s', (_name, key) => {
    expect(evidenceKeyKind(key)).toBeNull();
  });

  it('null for a value that is not a string', () => {
    expect(evidenceKeyKind(undefined)).toBeNull();
    expect(evidenceKeyKind(42)).toBeNull();
  });
});

describe('checkRiskEvidenceDeclaration', () => {
  it('accepts kinds and origins, and no origins', () => {
    expect(checkRiskEvidenceDeclaration({ keyKinds: ['ex', 'ex-2'], origins: ['sample'] })).toBeNull();
    expect(checkRiskEvidenceDeclaration({ keyKinds: ['ex'], origins: [] })).toBeNull();
  });

  it.each([
    ['not an object', null, /plain object/],
    ['an array', [], /plain object/],
    ['a class instance', new (class Decl { keyKinds = ['ex']; origins = []; })(), /plain object/],
    ['an unknown key', { keyKinds: ['ex'], origins: [], extra: 1 }, /unknown declaration key/],
    ['no keyKinds', { origins: [] }, /keyKinds must be an array/],
    ['no kinds', { keyKinds: [], origins: [] }, /1 to 32/],
    ['33 kinds', { keyKinds: Array.from({ length: 33 }, (_, i) => `k${i}`), origins: [] }, /1 to 32/],
    ['17 origins', { keyKinds: ['ex'], origins: Array.from({ length: 17 }, (_, i) => `o${i}`) }, /0 to 16/],
    ['origins missing', { keyKinds: ['ex'] }, /origins must be an array/],
    ['a kind that is not a word', { keyKinds: ['e x'], origins: [] }, /not a word/],
    ['a kind that is not a string', { keyKinds: [7], origins: [] }, /not a word/],
    ['a reserved kind', { keyKinds: ['Element'], origins: [] }, /platform's own/],
    ['a reserved origin', { keyKinds: ['ex'], origins: ['MANUAL'] }, /platform's own/],
    ['a duplicate kind', { keyKinds: ['ex', 'EX'], origins: [] }, /appears twice/],
    ['a duplicate origin', { keyKinds: ['ex'], origins: ['s', 'S'] }, /appears twice/],
  ])('refuses %s', (_name, declaration, reason) => {
    expect(checkRiskEvidenceDeclaration(declaration)).toMatch(reason);
  });

  it('names a refused word clipped, and a non-string by its type only', () => {
    const long = checkRiskEvidenceDeclaration({ keyKinds: ['x'.repeat(5000)], origins: [] })!;
    expect(long.length).toBeLessThan(200);
    expect(long).toContain(JSON.stringify('x'.repeat(60)));
    expect(checkRiskEvidenceDeclaration({ keyKinds: [{ big: 'y'.repeat(5000) }], origins: [] })).toBe(
      "keyKinds: an entry of type object is not a word (a letter, then letters, digits or '-', 32 at most)",
    );
    expect(checkRiskEvidenceDeclaration({ keyKinds: [BigInt(10)], origins: [] })).toMatch(/an entry of type bigint is not a word/);
  });
});

describe('checkRiskEvidenceAnswer', () => {
  it('returns the values, including keys the client did not send', () => {
    expect(checkRiskEvidenceAnswer({ weight: 1, note: null, pinned: false, scale: 10 }, { weight: 1 })).toEqual({
      ok: true,
      values: { weight: 1, note: null, pinned: false, scale: 10 },
    });
  });

  it('allows tab, LF and CR in a string, as every register text does', () => {
    expect(checkRiskEvidenceAnswer({ note: 'a\tb\nc\r' }, {})).toMatchObject({ ok: true });
  });

  it('reports every sent key the answer leaves out', () => {
    expect(checkRiskEvidenceAnswer({ weight: 1 }, { weight: 1, zeta: 2, alpha: 3 })).toEqual({
      ok: false,
      reason: 'unknown evidence key(s): "alpha", "zeta"',
      unknownKeys: ['alpha', 'zeta'],
    });
  });

  it.each([
    ['a thenable', Promise.resolve({}), /asynchronously/],
    ['null', null, /plain object/],
    ['an array', [], /plain object/],
    ['a class instance', new (class Answer { a = 1; })(), /plain object/],
    ['17 keys', Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`k${i}`, i])), /more than 16/],
    ['a key with an upper-case start', { Weight: 1 }, /not allowed/],
    ['a key with a dash', { 'a-b': 1 }, /not allowed/],
    ['a key of 49 characters', { [`a${'b'.repeat(48)}`]: 1 }, /not allowed/],
    ['a platform field', { linkedBy: 'x' }, /platform's own/],
    ['the label', { label: 'x' }, /platform's own/],
    ['an object value', { a: {} }, /not a string/],
    ['an array value', { a: [] }, /not a string/],
    ['an undefined value', { a: undefined }, /not a string/],
    ['NaN', { a: Number.NaN }, /finite/],
    ['Infinity', { a: Number.POSITIVE_INFINITY }, /finite/],
    ['a long string', { a: 'x'.repeat(1001) }, /longer than 1000/],
    ['a control character', { a: 'x\u0001' }, /control/],
    ['DEL', { a: 'x\u007f' }, /control/],
  ])('refuses %s', (_name, answer, reason) => {
    const checked = checkRiskEvidenceAnswer(answer, {});
    expect(checked.ok).toBe(false);
    expect((checked as { reason: string }).reason).toMatch(reason);
    expect((checked as { unknownKeys?: string[] }).unknownKeys).toBeUndefined();
  });

  it('caps the serialized answer at 4096 bytes', () => {
    const fits = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`k${i}`, 'x'.repeat(1000)]));
    expect(checkRiskEvidenceAnswer(fits, {})).toMatchObject({ ok: true });
    // Five strings of 1000 characters are over the cap.
    const over = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k${i}`, 'x'.repeat(1000)]));
    expect(checkRiskEvidenceAnswer(over, {})).toMatchObject({ ok: false, reason: expect.stringMatching(/4096 bytes/) });
    // Counted in UTF-8 bytes, not characters: 4 × 700 three-byte characters is 8400 bytes.
    const wide = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`k${i}`, '€'.repeat(700)]));
    expect(checkRiskEvidenceAnswer(wide, {})).toMatchObject({ ok: false });
  });
});

describe('the contract constants', () => {
  it('every shared key is a platform field', () => {
    for (const key of RISK_EVIDENCE_SHARED_KEYS) expect(RISK_EVIDENCE_PLATFORM_FIELDS).toContain(key);
  });

  it('the fields a read row carries beside the shared keys are platform fields, so no module value takes one', () => {
    for (const key of ['kind', 'linkedBy', 'linkedAt', 'scoreAtLink', 'live', 'anchorIds']) {
      expect(RISK_EVIDENCE_PLATFORM_FIELDS).toContain(key);
      expect(checkRiskEvidenceAnswer({ [key]: 1 }, {})).toMatchObject({ ok: false, reason: `value key "${key}" is the platform's own` });
    }
  });

  it('pins the codes and the collision message', () => {
    expect(Object.values(RISK_ERROR_CODES).sort()).toEqual([
      'RISK_ANCHOR_NOT_FOUND',
      'RISK_EVIDENCE_REFUSED',
      'RISK_EVIDENCE_UNJUDGED',
      'RISK_INPUT_INVALID',
      'RISK_REFID_COLLISION',
    ]);
    expect(RISK_REFID_COLLISION_MESSAGE).toBe('refId already used in this register');
    expect(RISK_CAPS.anchorId).toBe(100);
    expect(RISK_CAPS.evidenceKeys).toBe(256);
  });
});

describe('the shared helpers', () => {
  it('riskOneLine turns every C0 control and DEL, tab, LF and CR included, into a space', () => {
    expect(riskOneLine('a\u0000b\tc\nd\re\u001Ff\u007Fg')).toBe('a b c d e f g');
    expect(riskOneLine('plain')).toBe('plain');
  });

  it('RISK_CONTROL_CHARS refuses C0 controls and DEL, and allows tab, LF and CR', () => {
    for (const c of ['\u0000', '\u0008', '\u000B', '\u000C', '\u000E', '\u001F', '\u007F']) {
      expect(RISK_CONTROL_CHARS.test(`a${c}b`)).toBe(true);
    }
    expect(RISK_CONTROL_CHARS.test('a\tb\nc\rd')).toBe(false);
  });

  it('isRiskPlainObject takes only objects JSON parsing yields', () => {
    expect(isRiskPlainObject({})).toBe(true);
    expect(isRiskPlainObject(Object.create(null))).toBe(true);
    for (const v of [null, [], new Date(0), new Map(), 'x', 1, () => undefined]) expect(isRiskPlainObject(v)).toBe(false);
  });

  it('isRiskThenable recognises an object or a function with a callable then', () => {
    const fn = Object.assign(() => undefined, { then: () => undefined });
    expect(isRiskThenable(Promise.resolve())).toBe(true);
    expect(isRiskThenable({ then: () => undefined })).toBe(true);
    expect(isRiskThenable(fn)).toBe(true);
    for (const v of [null, undefined, {}, { then: 1 }, () => undefined, 'then']) expect(isRiskThenable(v)).toBe(false);
  });

  it('riskKeyList shows five keys at most, each clipped and quoted, sorted', () => {
    expect(riskKeyList(['b', 'a'])).toBe('"a", "b"');
    const keys = Array.from({ length: 8 }, (_, i) => `k${i}${'x'.repeat(100)}`);
    const list = riskKeyList(keys);
    expect(list.endsWith(' and 3 more')).toBe(true);
    expect(list.split(', ')).toHaveLength(5);
    expect(list).toContain(JSON.stringify(keys[0].slice(0, 60)));
    expect(list).not.toContain('x'.repeat(61));
    expect(riskKeyList(['a\u0000b'])).toBe('"a\\u0000b"');
  });

  it('riskFrozenClone copies, and freezes every object and array in the copy', () => {
    const value = { a: { b: [1, { c: 2 }] } };
    const frozen = riskFrozenClone(value);
    expect(frozen).toEqual(value);
    expect(frozen).not.toBe(value);
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.a)).toBe(true);
    expect(Object.isFrozen(frozen.a.b)).toBe(true);
    expect(Object.isFrozen(frozen.a.b[1])).toBe(true);
    expect(Object.isFrozen(value)).toBe(false);
  });
});

describe('the example judge', () => {
  runRiskEvidenceContractSuite({
    module: exampleRiskEvidenceModule,
    accepts: exampleRiskEvidenceAccepts,
    refuses: exampleRiskEvidenceRefuses,
  });
});
