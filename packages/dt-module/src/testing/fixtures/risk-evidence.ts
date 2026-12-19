/**
 * A reference module that judges evidence in the platform's risk register, and cases it accepts and refuses. Every
 * name is fictional: the module `example-judge` judges evidence keys `ex:<itemId>` and adds the risk origin `sample`.
 *
 * The platform's specs use it as the loaded judge, and a module that implements the hook can copy it as a template
 * and run `runRiskEvidenceContractSuite` with its own cases. Every export here is `riskEvidence*` / `exampleRisk*` /
 * `EXAMPLE_RISK_*` prefixed, because a name collision under `export *` resolves to nothing rather than to an error.
 */
import type { DTModule } from '../../interfaces/module-interface';
import type {
  RiskEvidenceContext,
  RiskEvidenceDeclaration,
  RiskEvidenceInput,
  RiskEvidenceValue,
} from '../../risk-register';

export const EXAMPLE_RISK_JUDGE_NAME = 'example-judge';
export const EXAMPLE_RISK_KIND = 'ex';
export const EXAMPLE_RISK_ORIGIN = 'sample';

/** One call of a module's hook: the evidence and its context, named for the test. */
export interface RiskEvidenceCase {
  name: string;
  evidence: RiskEvidenceInput;
  ctx: RiskEvidenceContext;
}

/**
 * The example judge's rules, written as a module would write its own:
 * - the key is `ex:<itemId>`, one item id with no further ':';
 * - `weight` (an integer 0–10) is required; `note` (≤ 200 characters) and `pinned` (a boolean) are optional;
 * - it stores `weight`, `note` (null when not sent), `pinned` (false when not sent) and the constant `scale`;
 * - a risk born with origin `sample` starts undecided;
 * - a relink cannot change `pinned` (it reads the stored edges in `ctx.stored`).
 * Any other value key the client sends is not returned, so the platform refuses it as unknown.
 */
export function exampleValidateRiskEvidence(
  evidence: RiskEvidenceInput,
  ctx: RiskEvidenceContext,
): Record<string, RiskEvidenceValue> {
  const rest = evidence.evidenceKey.slice(EXAMPLE_RISK_KIND.length + 1);
  if (!evidence.evidenceKey.startsWith(`${EXAMPLE_RISK_KIND}:`) || rest.length === 0 || rest.includes(':')) {
    throw new Error('an ex: key names exactly one item');
  }
  const { weight, note, pinned } = evidence.values;
  if (typeof weight !== 'number' || !Number.isInteger(weight) || weight < 0 || weight > 10) {
    throw new Error('weight must be an integer from 0 to 10');
  }
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 200)) {
    throw new Error('note must be text of at most 200 characters');
  }
  if (pinned !== undefined && typeof pinned !== 'boolean') throw new Error('pinned must be a boolean');
  if (ctx.op === 'create' && ctx.origin === EXAMPLE_RISK_ORIGIN && ctx.treatment !== 'undecided') {
    throw new Error('a risk born from a sample starts undecided');
  }
  const isPinned = pinned === true;
  if (ctx.op === 'relink' && (ctx.stored ?? []).some((edge) => (edge.pinned === true) !== isPinned)) {
    throw new Error('a relink cannot change pinned');
  }
  return { weight, note: typeof note === 'string' ? note : null, pinned: isPinned, scale: 10 };
}

/** The example judge as a loaded module. */
export const exampleRiskEvidenceModule: DTModule & {
  getRiskEvidenceDeclaration(): RiskEvidenceDeclaration;
  validateRiskEvidence(evidence: RiskEvidenceInput, ctx: RiskEvidenceContext): Record<string, RiskEvidenceValue>;
} = {
  getMetadata: () => ({ name: EXAMPLE_RISK_JUDGE_NAME, version: '1.0.0' }),
  getRiskEvidenceDeclaration: () => ({ keyKinds: [EXAMPLE_RISK_KIND], origins: [EXAMPLE_RISK_ORIGIN] }),
  validateRiskEvidence: exampleValidateRiskEvidence,
};

/** A full hook input: an `ex:` item anchored on one component, with `weight` 3, unless overridden. */
export function riskEvidenceInput(overrides: Partial<RiskEvidenceInput> = {}): RiskEvidenceInput {
  const evidenceKey = overrides.evidenceKey ?? `${EXAMPLE_RISK_KIND}:item-1`;
  const colon = evidenceKey.indexOf(':');
  return {
    evidenceKey,
    kind: colon > 0 ? evidenceKey.slice(0, colon) : evidenceKey,
    source: EXAMPLE_RISK_JUDGE_NAME,
    label: '',
    evidenceSentence: '',
    anchors: [{ label: 'Component', id: 'component-1' }],
    values: { weight: 3 },
    ...overrides,
  };
}

/** A hook context: a link to a manual, undecided risk, unless overridden. */
export function riskEvidenceContext(overrides: Partial<RiskEvidenceContext> = {}): RiskEvidenceContext {
  return { op: 'link', origin: 'manual', treatment: 'undecided', stored: null, ...overrides };
}

export const exampleRiskEvidenceAccepts: RiskEvidenceCase[] = [
  { name: 'a link with a weight', evidence: riskEvidenceInput(), ctx: riskEvidenceContext() },
  {
    name: 'a create with origin sample, undecided, with every value',
    evidence: riskEvidenceInput({ values: { weight: 0, note: 'seen twice', pinned: true } }),
    ctx: riskEvidenceContext({ op: 'create', origin: EXAMPLE_RISK_ORIGIN }),
  },
  {
    name: 'a relink that keeps pinned',
    evidence: riskEvidenceInput({ values: { weight: 10, pinned: true } }),
    ctx: riskEvidenceContext({ op: 'relink', stored: [{ weight: 2, pinned: true, scale: 10 }] }),
  },
];

export const exampleRiskEvidenceRefuses: RiskEvidenceCase[] = [
  { name: 'no weight', evidence: riskEvidenceInput({ values: {} }), ctx: riskEvidenceContext() },
  { name: 'a weight out of range', evidence: riskEvidenceInput({ values: { weight: 11 } }), ctx: riskEvidenceContext() },
  {
    name: 'a key naming two items',
    evidence: riskEvidenceInput({ evidenceKey: `${EXAMPLE_RISK_KIND}:a:b` }),
    ctx: riskEvidenceContext(),
  },
  {
    name: 'a create with origin sample that is already decided',
    evidence: riskEvidenceInput(),
    ctx: riskEvidenceContext({ op: 'create', origin: EXAMPLE_RISK_ORIGIN, treatment: 'accept' }),
  },
  {
    name: 'a relink that changes pinned',
    evidence: riskEvidenceInput({ values: { weight: 1 } }),
    ctx: riskEvidenceContext({ op: 'relink', stored: [{ weight: 1, pinned: true, scale: 10 }] }),
  },
];
