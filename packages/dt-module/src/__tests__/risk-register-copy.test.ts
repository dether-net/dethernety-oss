import { readFileSync } from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import * as core from '@dethernety/dt-core/risk-register';
import * as local from '../risk-register';

/**
 * The risk register's contract is held twice: here for the platform and modules (CommonJS), and in dt-core for the
 * frontend (ESM-only). The two source files must be equal byte for byte, and a few values must agree at run time.
 */

/** True only when the two types are identical, not merely assignable to each other. */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('the risk register contract copy in dt-core', () => {
  // The checks below run against dt-core's build, which a test run does not rebuild. This one reads both sources, so
  // a change to one copy alone fails here even with a stale build.
  it('holds the same source, byte for byte', () => {
    const here = readFileSync(path.join(__dirname, '..', 'risk-register.ts'));
    const there = readFileSync(path.join(__dirname, '..', '..', '..', 'dt-core', 'src', 'dt-risk-register', 'risk-register.ts'));
    expect(here.equals(there)).toBe(true);
  });

  it('holds the same vocabularies, caps and codes', () => {
    expect(core.RISK_LIKELIHOODS).toEqual(local.RISK_LIKELIHOODS);
    expect(core.RISK_IMPACTS).toEqual(local.RISK_IMPACTS);
    expect(core.RISK_TREATMENTS).toEqual(local.RISK_TREATMENTS);
    expect(core.RISK_STATUSES).toEqual(local.RISK_STATUSES);
    expect(core.RISK_NATIVE_KINDS).toEqual(local.RISK_NATIVE_KINDS);
    expect(core.RISK_PLATFORM_ORIGINS).toEqual(local.RISK_PLATFORM_ORIGINS);
    expect(core.RISK_CAPS).toEqual(local.RISK_CAPS);
    expect(core.RISK_EVIDENCE_PLATFORM_FIELDS).toEqual(local.RISK_EVIDENCE_PLATFORM_FIELDS);
    expect(core.RISK_ERROR_CODES).toEqual(local.RISK_ERROR_CODES);
    expect(core.RISK_CONTROL_CHARS.source).toBe(local.RISK_CONTROL_CHARS.source);
    expect(core.RISK_WORD.source).toBe(local.RISK_WORD.source);
  });

  it('reads key kinds the same', () => {
    for (const key of ['element:e1', 'exposure:e1:x1', 'ex:1', ':x', 'ex:', 'a b:c', 7, null]) {
      expect(core.evidenceKeyKind(key)).toBe(local.evidenceKeyKind(key));
    }
  });

  it('declares the same types (checked by the type check)', () => {
    const same: [
      Equal<local.RiskErrorCode, core.RiskErrorCode>,
      Equal<local.RiskEvidenceDeclaration, core.RiskEvidenceDeclaration>,
      Equal<local.RiskEvidenceInput, core.RiskEvidenceInput>,
      Equal<local.RiskEvidenceContext, core.RiskEvidenceContext>,
    ] = [true, true, true, true];
    expect(same).toEqual([true, true, true, true]);
  });
});
