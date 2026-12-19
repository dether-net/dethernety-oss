import { RISK_ERROR_CODES } from '@dethernety/dt-module';
import { exampleRiskEvidenceModule } from '@dethernety/dt-module/testing/risk-evidence';
import { RiskRegisterError } from '../shared/risk-register/errors';
import { ModuleEvidence, splitEvidence } from '../shared/risk-register/input';
import { RiskJudges, callHook, checkOriginRule, resolveJudge } from '../shared/risk-register/judge';

/** Who judges evidence, and the call of a module's hook: frozen inputs, a checked answer, coded refusals. */

const judges = (module: any = exampleRiskEvidenceModule): RiskJudges => ({
  judgeOf: (kind) => (kind === 'ex' ? { moduleName: 'example-judge', module } : null),
  origins: () => new Map([['sample', 'example-judge']]),
});

const evidence = (over: Record<string, unknown> = {}) =>
  splitEvidence({ evidenceKey: 'ex:item-1', anchors: [{ label: 'Component', id: 'c1' }], weight: 3, ...over }, 'riskRegisterLink') as ModuleEvidence;

const CTX = { op: 'link' as const, origin: 'manual', treatment: 'undecided', stored: null };

function refusal(fn: () => unknown): RiskRegisterError {
  try {
    fn();
  } catch (e) {
    if (e instanceof RiskRegisterError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

const log = () => {
  const warnings: { message: string; meta?: Record<string, unknown> }[] = [];
  return { warnings, warn: (message: string, meta?: Record<string, unknown>) => warnings.push({ message, meta }) };
};

describe('resolveJudge', () => {
  it("derives the source from the key's kind", () => {
    const ev = evidence();
    expect(resolveJudge(ev, judges(), 'riskRegisterLink')).toEqual({
      native: false,
      evidence: ev,
      judge: { source: 'example-judge', module: exampleRiskEvidenceModule },
    });
  });

  it('accepts a client source equal to the derived one, and refuses any other', () => {
    const resolved = resolveJudge(evidence({ source: 'example-judge' }), judges(), 'riskRegisterLink');
    expect(resolved.native === false && resolved.judge.source).toBe('example-judge');
    const e = refusal(() => resolveJudge(evidence({ source: 'platform' }), judges(), 'riskRegisterLink'));
    expect(e.code).toBe(RISK_ERROR_CODES.inputInvalid);
  });

  it('a kind no loaded module judges is unjudged, the module not loaded included', () => {
    const none: RiskJudges = { judgeOf: () => null, origins: () => new Map() };
    const e = refusal(() => resolveJudge(evidence(), none, 'riskRegisterRelink'));
    expect(e.code).toBe(RISK_ERROR_CODES.evidenceUnjudged);
    expect(e.message).toBe('riskRegisterRelink: no loaded module judges evidence of kind ex');
  });

  it('native kinds are the platform’s, with no module loaded; a source other than platform is refused', () => {
    const none: RiskJudges = { judgeOf: () => null, origins: () => new Map() };
    for (const [key, source] of [
      ['element:c1', undefined],
      ['exposure:c1:x1', 'platform'],
    ] as const) {
      const native = splitEvidence({ evidenceKey: key, ...(source ? { source } : {}) }, 'riskRegisterLink');
      expect(resolveJudge(native, none, 'riskRegisterLink')).toEqual({ native: true, evidence: native });
    }
    const wrong = splitEvidence({ evidenceKey: 'element:c1', source: 'example-judge' }, 'riskRegisterLink');
    const e = refusal(() => resolveJudge(wrong, judges(), 'riskRegisterLink'));
    expect(e.code).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(e.message).toBe('riskRegisterLink: evidence of kind element has source platform');
  });
});

describe('checkOriginRule', () => {
  it("a module's origin needs that module's evidence; the platform's origins need none", () => {
    const j = judges();
    const resolved = resolveJudge(evidence(), j, 'riskRegisterCreate');
    const judge = resolved.native === false ? resolved.judge : null;
    expect(() => checkOriginRule('sample', judge, j)).not.toThrow();
    expect(refusal(() => checkOriginRule('sample', null, j)).code).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(refusal(() => checkOriginRule('sample', { source: 'other' } as any, j)).code).toBe(RISK_ERROR_CODES.inputInvalid);
    for (const origin of ['manual', 'element', 'exposure']) expect(() => checkOriginRule(origin, null, j)).not.toThrow();
  });
});

describe('callHook', () => {
  const judge = (module: any) => ({ source: 'example-judge', module });

  it("returns the module's checked values", () => {
    expect(callHook(judge(exampleRiskEvidenceModule), evidence(), CTX, log())).toEqual({ weight: 3, note: null, pinned: false, scale: 10 });
  });

  it('hands the hook frozen copies: a write throws, and the platform copy is unchanged', () => {
    const seen: any[] = [];
    const module = {
      validateRiskEvidence: (input: any, ctx: any) => {
        seen.push(input, ctx);
        expect(Object.isFrozen(input)).toBe(true);
        expect(Object.isFrozen(input.values)).toBe(true);
        expect(Object.isFrozen(input.anchors[0])).toBe(true);
        expect(Object.isFrozen(ctx)).toBe(true);
        expect(() => {
          input.values.weight = 9;
        }).toThrow(TypeError);
        return { weight: 3 };
      },
    };
    const ev = evidence();
    callHook(judge(module), ev, CTX, log());
    expect(ev.values).toEqual({ weight: 3 });
    expect(seen[0].values).not.toBe(ev.values);
    expect(seen[0]).toMatchObject({ evidenceKey: 'ex:item-1', kind: 'ex', source: 'example-judge', label: '', evidenceSentence: '' });
  });

  it('a throw is the module refusing: a cleaned, clipped message', () => {
    const module = {
      validateRiskEvidence: () => {
        throw new Error(`bad\u0000value\n${'x'.repeat(400)}`);
      },
    };
    const e = refusal(() => callHook(judge(module), evidence(), CTX, log()));
    expect(e.code).toBe(RISK_ERROR_CODES.evidenceRefused);
    expect(e.message.startsWith('riskRegisterLink: bad value ')).toBe(true);
    expect([...e.message].some((ch) => ch.charCodeAt(0) < 0x20)).toBe(false);
    expect(e.message.length).toBeLessThanOrEqual('riskRegisterLink: '.length + 300);
  });

  it('a malformed throw is still a coded refusal, with a fallback message', () => {
    const noMessage = new Error('x');
    Object.defineProperty(noMessage, 'message', { value: { not: 'text' } });
    const throwingGetter = new Error('x');
    Object.defineProperty(throwingGetter, 'message', {
      get() {
        throw new Error('gotcha');
      },
    });
    for (const thrown of [noMessage, throwingGetter, Object.create(null), undefined, null, '', { message: 42 }]) {
      const module = {
        validateRiskEvidence: () => {
          throw thrown;
        },
      };
      const e = refusal(() => callHook(judge(module), evidence(), CTX, log()));
      expect(e.code).toBe(RISK_ERROR_CODES.evidenceRefused);
      expect(e.message).toBe('riskRegisterLink: the module refused the evidence');
    }
  });

  it('names the operation of the context', () => {
    const module = {
      validateRiskEvidence: () => {
        throw new Error('no');
      },
    };
    expect(refusal(() => callHook(judge(module), evidence(), { ...CTX, op: 'relink', stored: [] }, log())).message).toBe('riskRegisterRelink: no');
    expect(refusal(() => callHook(judge(module), evidence(), { ...CTX, op: 'create' }, log())).message).toBe('riskRegisterCreate: no');
  });

  it('an asynchronous answer is refused, with a warning naming the module, and its rejection is swallowed', async () => {
    const l = log();
    const module = { validateRiskEvidence: () => Promise.reject(new Error('later')) };
    const e = refusal(() => callHook(judge(module), evidence(), CTX, l));
    expect(e.code).toBe(RISK_ERROR_CODES.evidenceRefused);
    expect(e.message).toMatch(/asynchronously/);
    expect(l.warnings[0].meta).toEqual({ moduleName: 'example-judge' });
    await new Promise((resolve) => setImmediate(resolve));
  });

  it('a throwing getter on the hook member, on the answer’s then, or on an answer value is a coded refusal', () => {
    const throwing = (name: string) => ({
      get() {
        throw new Error(`${name} getter`);
      },
    });
    const hookGetter = Object.defineProperty({}, 'validateRiskEvidence', throwing('hook'));
    const thenGetter = { validateRiskEvidence: () => Object.defineProperty({}, 'then', throwing('then')) };
    const valueGetter = { validateRiskEvidence: () => Object.defineProperty({}, 'weight', { ...throwing('value'), enumerable: true }) };
    const messages: string[] = [];
    for (const module of [hookGetter, thenGetter, valueGetter]) {
      const e = refusal(() => callHook(judge(module), evidence(), CTX, log()));
      expect(e.code).toBe(RISK_ERROR_CODES.evidenceRefused);
      messages.push(e.message);
    }
    expect(messages).toEqual([
      'riskRegisterLink: hook getter',
      'riskRegisterLink: then getter',
      "riskRegisterLink: the module's answer could not be read: value getter",
    ]);
  });

  it('a module with no hook cannot judge', () => {
    const l = log();
    const e = refusal(() => callHook(judge({}), evidence(), CTX, l));
    expect(e.message).toBe('riskRegisterLink: the module cannot judge evidence');
    expect(l.warnings).toHaveLength(1);
  });

  it('a sent key the answer leaves out is unknown input', () => {
    const e = refusal(() => callHook(judge(exampleRiskEvidenceModule), evidence({ zeta: 1, alpha: 2 }), CTX, log()));
    expect(e.code).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(e.message).toBe('riskRegisterLink: unknown evidence key(s): "alpha", "zeta"');
  });

  it('names at most five unknown keys, each clipped, and counts the rest', () => {
    const extra = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`k${i}${'y'.repeat(100)}`, 1]));
    const e = refusal(() => callHook(judge(exampleRiskEvidenceModule), evidence(extra), CTX, log()));
    expect(e.code).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(e.message).toMatch(/ and 2 more$/);
    expect(e.message).not.toContain('y'.repeat(61));
  });

  it('a server-owned key the client sends is unknown input too', () => {
    const e = refusal(() => callHook(judge(exampleRiskEvidenceModule), evidence({ linkedBy: 'mallory' }), CTX, log()));
    expect(e.code).toBe(RISK_ERROR_CODES.inputInvalid);
  });

  it('a wrong answer is the module refusing, with a warning naming the module', () => {
    for (const answer of [{ label: 'forged' }, { anchors: 'x' }, [], null, { a: {} }]) {
      const l = log();
      const module = { validateRiskEvidence: () => answer };
      const e = refusal(() => callHook(judge(module), evidence({ weight: undefined }), CTX, l));
      expect(e.code).toBe(RISK_ERROR_CODES.evidenceRefused);
      expect(l.warnings).toHaveLength(1);
      expect(l.warnings[0].meta?.moduleName).toBe('example-judge');
    }
  });
});
