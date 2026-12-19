import { RISK_ERROR_CODES, RISK_PLATFORM_ORIGINS } from '@dethernety/dt-module';
import { RiskRegisterError } from '../shared/risk-register/errors';
import {
  isValidRefIdPrefix,
  splitEvidence,
  validateAnchors,
  validateRefIdPrefix,
  validateRiskInput,
  validateStatus,
} from '../shared/risk-register/input';
import { parseNativeKey } from '../shared/risk-register/native-key';

/** The register's first validation tier: everything a client sends is checked before any module or database. */

const ORIGINS = new Set<string>([...RISK_PLATFORM_ORIGINS, 'sample']);

const risk = (over: Record<string, unknown> = {}) => ({
  causeText: 'the payment service accepts unauthenticated internal calls',
  eventText: 'an attacker with a foothold could replay a charge',
  impactText: 'duplicate charges',
  origin: 'manual',
  ...over,
});

const create = (raw: unknown) => validateRiskInput(raw, 'create', ORIGINS);
const update = (raw: unknown) => validateRiskInput(raw, 'update', ORIGINS);

/** The refusal's code, or 'none'. */
function codeOf(fn: () => unknown): string {
  try {
    fn();
    return 'none';
  } catch (e) {
    return e instanceof RiskRegisterError ? e.code : `not a register error: ${String(e)}`;
  }
}

describe('validateRiskInput', () => {
  it('accepts a well-formed create and returns only the supplied keys', () => {
    expect(create(risk())).toEqual(risk());
  });

  it('refuses the server-owned fields with the input code', () => {
    for (const key of ['riskId', 'rev', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt', 'status', 'treatmentSetBy', 'treatmentSetAt']) {
      expect(() => create(risk({ [key]: 'x' }))).toThrow(/unknown input key/);
      expect(codeOf(() => create(risk({ [key]: 'x' })))).toBe(RISK_ERROR_CODES.inputInvalid);
    }
  });

  it('requires the three statement slots and origin on create; update accepts a partial edit', () => {
    for (const key of ['causeText', 'eventText', 'impactText', 'origin']) {
      const partial: Record<string, unknown> = risk();
      delete partial[key];
      expect(() => create(partial)).toThrow(new RegExp(`riskRegisterCreate: ${key} is required`));
    }
    expect(update({ owner: 'alice' })).toEqual({ owner: 'alice' });
  });

  it('refuses an update that changes nothing', () => {
    expect(() => update({})).toThrow(/riskRegisterUpdate: input changes nothing/);
    expect(() => update({ owner: undefined })).toThrow(/changes nothing/);
  });

  it('takes the platform origins and the loaded modules origins, and no other', () => {
    for (const origin of ['manual', 'element', 'exposure', 'sample']) expect(create(risk({ origin }))).toMatchObject({ origin });
    expect(() => create(risk({ origin: 'invented' }))).toThrow(/origin must be one of element\|exposure\|manual\|sample/);
    expect(() => validateRiskInput(risk({ origin: 'sample' }), 'create', new Set(RISK_PLATFORM_ORIGINS))).toThrow(/origin must be one of/);
  });

  it('refuses origin on update', () => {
    expect(() => update({ origin: 'manual' })).toThrow(/origin records where the risk was born/);
  });

  it('refuses blank statement slots', () => {
    expect(() => create(risk({ causeText: '   ' }))).toThrow(/causeText must not be empty/);
  });

  it('enforces the enums, and null clears a nullable field', () => {
    expect(() => create(risk({ assessedLikelihood: 'MAYBE' }))).toThrow(/assessedLikelihood/);
    expect(() => create(risk({ assessedImpact: 'UNRATED' }))).toThrow(/assessedImpact/);
    expect(update({ assessedLikelihood: null, owner: null, reviewBy: null, notes: null, treatmentPlan: null, treatmentDue: null })).toEqual({
      assessedLikelihood: null,
      owner: null,
      reviewBy: null,
      notes: null,
      treatmentPlan: null,
      treatmentDue: null,
    });
  });

  it('enforces the length caps', () => {
    expect(() => create(risk({ causeText: 'x'.repeat(501) }))).toThrow(/≤ 500 characters/);
    expect(() => create(risk({ notes: 'x'.repeat(2001) }))).toThrow(/≤ 2000 characters/);
    expect(() => create(risk({ owner: 'x'.repeat(201) }))).toThrow(/≤ 200 characters/);
    expect(() => create(risk({ treatmentPlan: 'x'.repeat(2001) }))).toThrow(/≤ 2000 characters/);
    expect(create(risk({ notes: 'x'.repeat(2000) }))).toMatchObject({ notes: 'x'.repeat(2000) });
  });

  it('refuses control characters but allows tab, LF and CR', () => {
    expect(() => create(risk({ notes: 'a\u0000b' }))).toThrow(/control characters/);
    expect(() => create(risk({ notes: 'a\u001bb' }))).toThrow(/control characters/);
    expect(() => create(risk({ notes: 'a\u007fb' }))).toThrow(/control characters/);
    expect(create(risk({ notes: 'one\ntwo\tthree\r' }))).toMatchObject({ notes: 'one\ntwo\tthree\r' });
  });

  it('reviewBy and treatmentDue are ISO dates, named in their own errors', () => {
    expect(update({ reviewBy: '2026-09-01' })).toEqual({ reviewBy: '2026-09-01' });
    for (const bad of ['2026-9-1', '01/09/2026', '2026-09-01T00:00:00Z', 'soon']) {
      expect(() => update({ reviewBy: bad })).toThrow(/reviewBy must be an ISO date/);
      expect(() => update({ treatmentDue: bad })).toThrow(/treatmentDue must be an ISO date/);
    }
  });

  it('refuses a non-object, and reports unknown keys sorted', () => {
    for (const bad of [null, 'str', 42, ['a']]) expect(() => create(bad)).toThrow(/must be a JSON object/);
    expect(() => create(risk({ zeta: 1, alpha: 2 }))).toThrow(/unknown input key\(s\): "alpha", "zeta"$/);
  });

  it('names at most five unknown keys, each clipped, and counts the rest', () => {
    const keys = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}${'x'.repeat(200)}`, 1]));
    let message = '';
    try {
      create(risk(keys));
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/ and 4 more$/);
    expect(message).not.toContain('x'.repeat(61));
    expect(message.length).toBeLessThan(500);
  });

  it('treatment takes every value and is not nullable', () => {
    for (const t of ['undecided', 'accept', 'mitigate', 'transfer', 'avoid']) expect(update({ treatment: t })).toEqual({ treatment: t });
    expect(() => update({ treatment: null })).toThrow(/treatment must be one of/);
    expect(() => create(risk({ treatment: 'MAYBE' }))).toThrow(/treatment must be one of/);
  });

  it('refId: refused on create, editable on update, never cleared or blank, capped', () => {
    expect(() => create(risk({ refId: 'DT-260717-1' }))).toThrow(/refId is server-minted/);
    expect(update({ refId: 'GRC-7' })).toEqual({ refId: 'GRC-7' });
    expect(() => update({ refId: null })).toThrow(/refId cannot be cleared/);
    expect(() => update({ refId: '  ' })).toThrow(/refId must not be empty/);
    expect(() => update({ refId: 'x'.repeat(41) })).toThrow(/≤ 40 characters/);
  });
});

describe('validateStatus', () => {
  it('is open | closed', () => {
    expect(validateStatus('open')).toBe('open');
    expect(validateStatus('closed')).toBe('closed');
    expect(() => validateStatus('archived')).toThrow(/riskRegisterSetStatus: status must be one of closed\|open/);
    expect(codeOf(() => validateStatus(1))).toBe(RISK_ERROR_CODES.inputInvalid);
  });
});

describe('validateRefIdPrefix', () => {
  it('no hint is null; a good hint is itself', () => {
    expect(validateRefIdPrefix(undefined)).toBeNull();
    expect(validateRefIdPrefix(null)).toBeNull();
    expect(validateRefIdPrefix('DT-CS')).toBe('DT-CS');
    expect(validateRefIdPrefix('a1')).toBe('a1');
  });

  it.each([
    ['a number', 42, /must be a string/],
    ['empty', '', /1–12 characters/],
    ['13 characters', 'x'.repeat(13), /1–12 characters/],
    ['a bad character', 'A_B', /1–12 characters/],
    ['a leading dash', '-AB', /must not start or end/],
    ['a trailing dash', 'AB-', /must not start or end/],
    ['a control character', 'A\u0001', /control characters/],
  ])('refuses %s', (_name, raw, message) => {
    expect(() => validateRefIdPrefix(raw)).toThrow(message);
  });

  it('isValidRefIdPrefix is the boolean form', () => {
    expect(isValidRefIdPrefix('DT')).toBe(true);
    expect(isValidRefIdPrefix('we!rd')).toBe(false);
  });
});

describe('validateAnchors', () => {
  it('accepts 1 to 8, removes duplicates', () => {
    expect(validateAnchors('w', [{ label: 'Component', id: 'c1' }, { label: 'Component', id: 'c1' }, { label: 'Model', id: 'm1' }])).toEqual([
      { label: 'Component', id: 'c1' },
      { label: 'Model', id: 'm1' },
    ]);
  });

  it.each([
    ['not an array', {}, /anchors must be an array/],
    ['none', [], /at least one anchor/],
    ['nine', Array.from({ length: 9 }, (_, i) => ({ label: 'Component', id: `c${i}` })), /≤ 8/],
    ['a non-object', ['x'], /anchors\[0\] must be an object/],
    ['an extra key', [{ label: 'Component', id: 'c', name: 'x' }], /unknown key\(s\): "name"/],
    ['a label outside the set', [{ label: 'Control', id: 'c' }], /label must be one of/],
    ['an injected label', [{ label: 'Component) DETACH DELETE (x', id: 'c' }], /label must be one of/],
    ['an empty id', [{ label: 'Component', id: '' }], /id must not be empty/],
    ['a long id', [{ label: 'Component', id: 'x'.repeat(101) }], /≤ 100 characters/],
    ['a control character in the id', [{ label: 'Component', id: 'a\u0000' }], /control characters/],
    ['a numeric id', [{ label: 'Component', id: 7 }], /must be a string/],
  ])('refuses %s', (_name, raw, message) => {
    expect(() => validateAnchors('w', raw)).toThrow(message);
  });
});

describe('splitEvidence', () => {
  const moduleEvidence = (over: Record<string, unknown> = {}) => ({
    evidenceKey: 'ex:item-1',
    label: 'An item',
    evidenceSentence: 'The item says so.',
    anchors: [{ label: 'Component', id: 'c1' }],
    weight: 3,
    note: 'n',
    ...over,
  });

  it('splits module evidence into the shared keys and the module values', () => {
    expect(splitEvidence(moduleEvidence({ source: 'example-judge' }), 'riskRegisterLink')).toEqual({
      native: false,
      evidenceKey: 'ex:item-1',
      kind: 'ex',
      source: 'example-judge',
      label: 'An item',
      evidenceSentence: 'The item says so.',
      anchors: [{ label: 'Component', id: 'c1' }],
      values: { weight: 3, note: 'n' },
    });
  });

  it('defaults label and sentence to empty and source to null', () => {
    expect(splitEvidence({ evidenceKey: 'ex:1', anchors: [{ label: 'Model', id: 'm' }] }, 'riskRegisterLink')).toMatchObject({
      label: '',
      evidenceSentence: '',
      source: null,
      values: {},
    });
  });

  it('keeps server-owned keys as values, for the hook re-check to refuse as unknown', () => {
    const split = splitEvidence(moduleEvidence({ linkedBy: 'x', linkedAt: 'y', kind: 'z' }), 'riskRegisterLink');
    expect(split.native).toBe(false);
    expect((split as { values: Record<string, unknown> }).values).toMatchObject({ linkedBy: 'x', linkedAt: 'y', kind: 'z' });
  });

  it('keeps a "__proto__" key as a value, never as a prototype', () => {
    const raw = JSON.parse('{"evidenceKey":"ex:1","anchors":[{"label":"Model","id":"m"}],"__proto__":{"polluted":true}}');
    const split = splitEvidence(raw, 'riskRegisterLink') as { values: Record<string, unknown> };
    expect(Object.keys(split.values)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(split.values)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each([
    ['not an object', 'x', /evidence must be a JSON object/],
    ['no key', { anchors: [] }, /evidenceKey is required/],
    ['a key without a kind', { evidenceKey: 'plain' }, /evidenceKey has no kind/],
    ['a key with a uuid before the colon', { evidenceKey: '0b9c1f2e-1111-2222-3333-444455556666:x' }, /has no kind/],
    ['a long key', { evidenceKey: `ex:${'x'.repeat(400)}` }, /≤ 400 characters/],
    ['a control character in the key', { evidenceKey: 'ex:\u0001' }, /control characters/],
    ['a source that is not a string', { evidenceKey: 'ex:1', source: 1 }, /source must be a string/],
    ['no anchors', { evidenceKey: 'ex:1' }, /at least one anchor/],
    ['a long label', { evidenceKey: 'ex:1', label: 'x'.repeat(201), anchors: [{ label: 'Model', id: 'm' }] }, /≤ 200 characters/],
    ['a long sentence', { evidenceKey: 'ex:1', evidenceSentence: 'x'.repeat(1001), anchors: [{ label: 'Model', id: 'm' }] }, /≤ 1000 characters/],
  ])('refuses %s', (_name, raw, message) => {
    expect(() => splitEvidence(raw, 'riskRegisterLink')).toThrow(message);
    expect(codeOf(() => splitEvidence(raw, 'riskRegisterLink'))).toBe(RISK_ERROR_CODES.inputInvalid);
  });

  it('names the operation in every error, create included', () => {
    expect(() => splitEvidence({ evidenceKey: 'plain' }, 'riskRegisterCreate')).toThrow(/^riskRegisterCreate: /);
    expect(() => splitEvidence({ evidenceKey: 'plain' }, 'riskRegisterRelink')).toThrow(/^riskRegisterRelink: /);
  });

  it('native evidence is the key and an optional source, nothing else', () => {
    expect(splitEvidence({ evidenceKey: 'element:c1', source: 'platform' }, 'riskRegisterLink')).toEqual({
      native: true,
      evidenceKey: 'element:c1',
      kind: 'element',
      source: 'platform',
      key: { kind: 'element', elementId: 'c1' },
    });
    for (const extra of ['label', 'evidenceSentence', 'anchors', 'weight', 'scoreAtLink']) {
      expect(() => splitEvidence({ evidenceKey: 'exposure:c1:x1', [extra]: 'v' }, 'riskRegisterLink')).toThrow(
        new RegExp(`unknown evidence key\\(s\\): "${extra}"`),
      );
    }
    expect(() => splitEvidence({ evidenceKey: 'exposure:c1' }, 'riskRegisterLink')).toThrow(/not a valid exposure key/);
  });
});

describe('parseNativeKey', () => {
  it('reads element and exposure keys', () => {
    expect(parseNativeKey('element:c1')).toEqual({ kind: 'element', elementId: 'c1' });
    expect(parseNativeKey('exposure:m1:x1')).toEqual({ kind: 'exposure', elementId: 'm1', exposureId: 'x1' });
  });

  it.each(['element:', 'element:a:b', 'exposure:a', 'exposure:a:b:c', 'exposure::b', 'element:a>b', `element:${'x'.repeat(101)}`, 'element:a\u0001', 'ex:a'])(
    'refuses %s',
    (key) => {
      expect(parseNativeKey(key)).toBeNull();
    },
  );
});
