/**
 * The DTModule content-method contract: the optional trailing `token?: string`
 * and the `isContentCallerVariant?()` predicate are additive and source-compatible.
 *
 * Two things are asserted here, and they are proven by two different mechanisms:
 *   1. TYPE assignability — a module written WITHOUT the token param and one written
 *      WITH it BOTH satisfy `DTModule`. This is asserted by typing each fixture
 *      `: DTModule`; it is only actually checked when the package is typechecked
 *      (`tsc --noEmit -p tsconfig.json`), NOT by this vitest run (vitest transpiles
 *      via esbuild and strips types).
 *   2. RUNTIME arity/absence behavior — a token-ignoring implementation still works
 *      when called with an extra argument, and a token-aware one reads it. That is
 *      what the `it()` blocks below exercise.
 */

import { describe, it, expect } from 'vitest';
import { AttributeContributions, DTModule } from '../interfaces/module-interface';

/** Old shape: no `token` parameter, no `isContentCallerVariant`. Must still satisfy DTModule. */
const noTokenModule: DTModule = {
  getMetadata: () => ({ name: 'no-token-fixture' }),
  getClassTemplate: async (_id: string) => 'template',
  getClassGuide: async (_id: string) => 'guide',
  getExposures: async (_id: string, _classId: string) => [],
  getCountermeasures: async (_id: string, _classId: string) => [],
};

/** New shape: token-aware content methods + caller-variance declared. Must satisfy DTModule. */
const tokenAwareModule: DTModule = {
  getMetadata: () => ({ name: 'token-aware-fixture' }),
  getClassTemplate: async (_id: string, token?: string) => token ?? 'anon',
  getClassGuide: async (_id: string, token?: string) => token ?? 'anon',
  getExposures: async (_id: string, _classId: string, _token?: string) => [],
  getCountermeasures: async (_id: string, _classId: string, _token?: string) => [],
  isContentCallerVariant: () => true,
  evaluatesWithCallerTokenOnly: () => true,
};

/** Attribute contributions are optional and may be answered at once or later. Both must satisfy DTModule. */
const contributions: AttributeContributions = {
  prefix: 'example',
  contributions: [
    {
      classTypes: ['dataFlow', 'data'],
      properties: { dtx_example_a: { type: 'string' } },
      category: { type: 'Category', label: 'Example', elements: [{ type: 'Control', scope: '#/properties/dtx_example_a' }] },
      guide: [{ option_name: 'dtx_example_a' }],
    },
  ],
};
const syncContributor: DTModule = { getMetadata: () => ({ name: 'sync-contributor' }), getAttributeContributions: () => contributions };
const asyncContributor: DTModule = { getMetadata: () => ({ name: 'async-contributor' }), getAttributeContributions: async () => contributions };

describe('DTModule attribute contributions', () => {
  it('are optional, and answered at once or later', async () => {
    expect(noTokenModule.getAttributeContributions).toBeUndefined();
    expect(await syncContributor.getAttributeContributions!()).toBe(contributions);
    expect(await asyncContributor.getAttributeContributions!()).toBe(contributions);
  });
});

describe('DTModule content-method contract', () => {
  it('a token-ignoring module tolerates an extra positional argument', async () => {
    // The platform will call every module with the token; a module that never declared
    // it must ignore the extra arg and behave identically.
    await expect(noTokenModule.getClassTemplate!('id', 'ignored-token')).resolves.toBe('template');
    await expect(noTokenModule.getClassGuide!('id', 'ignored-token')).resolves.toBe('guide');
    await expect(noTokenModule.getExposures!('id', 'classId', 'ignored-token')).resolves.toEqual([]);
    await expect(noTokenModule.getCountermeasures!('id', 'classId', 'ignored-token')).resolves.toEqual([]);
  });

  it('a token-aware module receives the token, and tolerates its absence', async () => {
    await expect(tokenAwareModule.getClassTemplate!('id', 'the-bearer')).resolves.toBe('the-bearer');
    await expect(tokenAwareModule.getClassGuide!('id', 'the-bearer')).resolves.toBe('the-bearer');
    // Absence (dev/NOAUTH or no bearer) → the module's own absence policy, no crash.
    await expect(tokenAwareModule.getClassTemplate!('id')).resolves.toBe('anon');
    await expect(tokenAwareModule.getClassGuide!('id')).resolves.toBe('anon');
  });

  it('caller-variance is opt-in: true when declared', () => {
    expect(tokenAwareModule.isContentCallerVariant!()).toBe(true);
  });

  it('caller-variance defaults to absent (== false == cacheable) when not declared', () => {
    expect(noTokenModule.isContentCallerVariant).toBeUndefined();
  });

  it('evaluating only with a caller token is opt-in, and absent when not declared', () => {
    expect(tokenAwareModule.evaluatesWithCallerTokenOnly!()).toBe(true);
    expect(noTokenModule.evaluatesWithCallerTokenOnly).toBeUndefined();
  });
});

/** The two risk register members are optional; a module implementing both satisfies DTModule. */
const riskJudge: DTModule = {
  getMetadata: () => ({ name: 'risk-judge-fixture' }),
  getRiskEvidenceDeclaration: () => ({ keyKinds: ['ex'], origins: ['sample'] }),
  validateRiskEvidence: (evidence, ctx) => ({ weight: Number(evidence.values.weight ?? 0), op: ctx.op }),
};

describe('DTModule risk evidence members', () => {
  it('are optional, and answer synchronously when implemented', () => {
    expect(noTokenModule.getRiskEvidenceDeclaration).toBeUndefined();
    expect(noTokenModule.validateRiskEvidence).toBeUndefined();
    expect(riskJudge.getRiskEvidenceDeclaration!()).toEqual({ keyKinds: ['ex'], origins: ['sample'] });
    const evidence = {
      evidenceKey: 'ex:1',
      kind: 'ex',
      source: 'risk-judge-fixture',
      label: '',
      evidenceSentence: '',
      anchors: [{ label: 'Model', id: 'm' }],
      values: { weight: 2 },
    };
    const ctx = { op: 'link' as const, origin: null, treatment: null, stored: null };
    expect(riskJudge.validateRiskEvidence!(evidence, ctx)).toEqual({ weight: 2, op: 'link' });
  });
});
