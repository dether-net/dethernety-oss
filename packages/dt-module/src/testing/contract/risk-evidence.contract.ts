/**
 * The risk evidence hook contract, as a vitest suite a module runs against itself with its own cases. It checks what
 * the platform relies on when it calls the hook: both members are present; the declaration is acceptable on its own;
 * the hook answers synchronously; every accepted case gets an answer the platform accepts and that covers every value
 * the client sent; every refused case throws on purpose; and the hook changes none of its inputs.
 *
 * The accepted cases run on inputs frozen with `riskFrozenClone`, the function the platform freezes them with. A
 * refused case runs on unfrozen copies too, so the throw it is credited with is the module's own refusal, never the
 * TypeError a write to a frozen input raises.
 */
import { describe, expect, it } from 'vitest';
import type { DTModule } from '../../interfaces/module-interface';
import {
  checkRiskEvidenceAnswer,
  checkRiskEvidenceDeclaration,
  evidenceKeyKind,
  isRiskThenable,
  riskFrozenClone,
} from '../../risk-register';
import { RiskEvidenceCase } from '../fixtures/risk-evidence';

export interface RiskEvidenceContractHarness {
  /** The module under test, as loaded. */
  module: DTModule;
  /** Calls the hook must accept. At least one. */
  accepts: RiskEvidenceCase[];
  /** Calls the hook must refuse by throwing. */
  refuses: RiskEvidenceCase[];
}

export function runRiskEvidenceContractSuite(harness: RiskEvidenceContractHarness): void {
  const { module, accepts, refuses } = harness;

  describe('risk evidence hook contract', () => {
    it('implements both members', () => {
      expect(typeof module.getRiskEvidenceDeclaration).toBe('function');
      expect(typeof module.validateRiskEvidence).toBe('function');
    });

    it('declares an acceptable declaration, synchronously', () => {
      const declaration = module.getRiskEvidenceDeclaration!();
      expect(isRiskThenable(declaration)).toBe(false);
      expect(checkRiskEvidenceDeclaration(declaration)).toBeNull();
    });

    it('has at least one accepted case, each of a declared kind', () => {
      expect(accepts.length).toBeGreaterThan(0);
      const kinds = new Set(module.getRiskEvidenceDeclaration!().keyKinds);
      for (const c of [...accepts, ...refuses]) {
        expect(evidenceKeyKind(c.evidence.evidenceKey)).toBe(c.evidence.kind);
        expect(kinds.has(c.evidence.kind)).toBe(true);
      }
    });

    for (const c of accepts) {
      it(`accepts: ${c.name}`, () => {
        const evidence = riskFrozenClone(c.evidence);
        const answer = module.validateRiskEvidence!(evidence, riskFrozenClone(c.ctx));
        expect(isRiskThenable(answer)).toBe(false);
        const checked = checkRiskEvidenceAnswer(answer, evidence.values);
        expect(checked).toMatchObject({ ok: true });
      });
    }

    for (const c of refuses) {
      it(`refuses: ${c.name}`, () => {
        // Unfrozen copies: a hook that throws only because it wrote to a frozen input does not pass here.
        expect(() => module.validateRiskEvidence!(structuredClone(c.evidence), structuredClone(c.ctx))).toThrow();
        expect(() => module.validateRiskEvidence!(riskFrozenClone(c.evidence), riskFrozenClone(c.ctx))).toThrow();
      });
    }

    for (const c of [...accepts, ...refuses]) {
      it(`changes none of its inputs: ${c.name}`, () => {
        const evidence = structuredClone(c.evidence);
        const ctx = structuredClone(c.ctx);
        try {
          module.validateRiskEvidence!(evidence, ctx);
        } catch {
          // A refusal; the inputs must still be as they were.
        }
        expect(evidence).toStrictEqual(c.evidence);
        expect(ctx).toStrictEqual(c.ctx);
      });
    }

    it('answers the same thing twice (no state)', () => {
      for (const c of accepts) {
        const first = module.validateRiskEvidence!(riskFrozenClone(c.evidence), riskFrozenClone(c.ctx));
        const second = module.validateRiskEvidence!(riskFrozenClone(c.evidence), riskFrozenClone(c.ctx));
        expect(second).toEqual(first);
      }
    });
  });
}
