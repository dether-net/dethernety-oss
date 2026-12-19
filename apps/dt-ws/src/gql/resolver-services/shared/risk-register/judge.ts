// Who judges a piece of evidence, and the call of a module's hook.

import {
  DTModule,
  RISK_ERROR_CODES,
  RISK_PLATFORM_SOURCE,
  RiskEvidenceContext,
  RiskEvidenceInput,
  RiskEvidenceValue,
  checkRiskEvidenceAnswer,
  isRiskThenable,
  riskFrozenClone,
  riskKeyList,
  riskOneLine,
} from '@dethernety/dt-module';
import { RiskRegisterError, inputInvalid } from './errors';
import { ModuleEvidence, NativeEvidence, RiskOp, SplitEvidence } from './input';

/** The registry's view the register needs: the judge of a key kind and the origins modules add. */
export interface RiskJudges {
  /** The loaded, healthy module whose accepted declaration names `kind`, looked up now; null when none. */
  judgeOf(kind: string): { moduleName: string; module: DTModule } | null;
  /** Origin → the loaded, healthy module that declared it. */
  origins(): ReadonlyMap<string, string>;
}

export interface RiskLog {
  warn(message: string, meta?: Record<string, unknown>): void;
}

/** A module that judges evidence: its name (the `source` stored on the evidence) and the loaded instance. */
export type ModuleJudge = { source: string; module: DTModule };

/** Evidence a module judges, with that module. */
export interface JudgedEvidence {
  native: false;
  evidence: ModuleEvidence;
  judge: ModuleJudge;
}

/** Evidence the platform judges itself: it reads the name, the score and the anchors from the model at link time. */
export interface PlatformEvidence {
  native: true;
  evidence: NativeEvidence;
}

export type ResolvedEvidence = JudgedEvidence | PlatformEvidence;

const MESSAGE_CAP = 300;
const FALLBACK_REFUSAL = 'the module refused the evidence';

/**
 * Works out who judges the evidence from its key's kind, and checks a `source` the client sent against it. Native
 * kinds are the platform's; any other kind is judged by the module that declared it, if that module is loaded and
 * healthy and its declaration was accepted.
 */
export function resolveJudge(evidence: SplitEvidence, judges: RiskJudges, where: RiskOp): ResolvedEvidence {
  if (evidence.native === true) {
    if (evidence.source !== null && evidence.source !== RISK_PLATFORM_SOURCE) {
      throw inputInvalid(`${where}: evidence of kind ${evidence.kind} has source ${RISK_PLATFORM_SOURCE}`);
    }
    return { native: true, evidence };
  }
  const judge = judges.judgeOf(evidence.kind);
  if (!judge) {
    throw new RiskRegisterError(
      RISK_ERROR_CODES.evidenceUnjudged,
      `${where}: no loaded module judges evidence of kind ${evidence.kind}`,
    );
  }
  if (evidence.source !== null && evidence.source !== judge.moduleName) {
    throw inputInvalid(`${where}: evidence of kind ${evidence.kind} has source ${judge.moduleName}`);
  }
  return { native: false, evidence, judge: { source: judge.moduleName, module: judge.module } };
}

/**
 * A risk born with a module's origin carries seed evidence that module judges. The platform's own origins carry no
 * such rule; anything further (which kinds go with which origin, the treatment a risk starts with) is the hook's.
 */
export function checkOriginRule(origin: string, judge: ModuleJudge | null, judges: RiskJudges): void {
  const owner = judges.origins().get(origin);
  if (owner === undefined) return;
  if (!judge || judge.source !== owner) {
    throw inputInvalid(`riskRegisterCreate: a risk with origin '${origin}' needs seed evidence its module judges`);
  }
}

/**
 * The message of what a hook threw, cleaned and clipped; the fallback when there is none to read. Worked out inside
 * its own try: a thrown value is the module's, and reading it (a getter on `message`, an object with no prototype
 * that cannot become a string) may throw in turn.
 */
function refusalMessage(thrown: unknown): string {
  try {
    let text: unknown;
    if (typeof thrown === 'string') text = thrown;
    else if (thrown !== null && typeof thrown === 'object' && 'message' in thrown) text = (thrown as { message: unknown }).message;
    else text = thrown === undefined || thrown === null ? '' : String(thrown);
    if (typeof text !== 'string') return FALLBACK_REFUSAL;
    // A refusal message is one line.
    const clean = riskOneLine(text).slice(0, MESSAGE_CAP);
    return clean.trim().length > 0 ? clean : FALLBACK_REFUSAL;
  } catch {
    return FALLBACK_REFUSAL;
  }
}

/**
 * Calls the module's hook on frozen copies of the evidence and its context, before any write transaction, and checks
 * the answer. A throw is the module's refusal (RISK_EVIDENCE_REFUSED, its message cleaned and clipped); a value key
 * the client sent that the answer leaves out is unknown input (RISK_INPUT_INVALID); any other wrong answer, an
 * asynchronous one included, is the module's defect (RISK_EVIDENCE_REFUSED, and a warning naming the module).
 */
export function callHook(
  judge: ModuleJudge,
  evidence: ModuleEvidence,
  ctx: RiskEvidenceContext,
  log: RiskLog,
): Record<string, RiskEvidenceValue> {
  const op = ctx.op;
  const where = `riskRegister${op[0].toUpperCase()}${op.slice(1)}`;
  const input: RiskEvidenceInput = {
    evidenceKey: evidence.evidenceKey,
    kind: evidence.kind,
    source: judge.source,
    label: evidence.label,
    evidenceSentence: evidence.evidenceSentence,
    anchors: evidence.anchors,
    values: evidence.values,
  };
  const refused = (message: string) => new RiskRegisterError(RISK_ERROR_CODES.evidenceRefused, `${where}: ${message}`);

  // Everything that reads the module's objects runs inside a try: the hook member, the answer's `then` and the
  // answer's properties may each be a getter that throws, and any such throw is the module's refusal.
  let hook: unknown;
  let answer: unknown;
  let thenable = false;
  try {
    hook = judge.module.validateRiskEvidence;
    if (typeof hook === 'function') {
      answer = hook.call(judge.module, riskFrozenClone(input), riskFrozenClone(ctx));
      thenable = isRiskThenable(answer);
    }
  } catch (error) {
    throw refused(refusalMessage(error));
  }
  if (typeof hook !== 'function') {
    log.warn('Risk evidence judge has no hook', { moduleName: judge.source });
    throw refused('the module cannot judge evidence');
  }
  if (thenable) {
    // A later rejection is caught, so it is not reported as unhandled. For a thenable that is not a Promise, a `then`
    // getter or a `then` call that throws becomes a rejection of the promise Promise.resolve returns, which the catch
    // also takes. Only a real Promise can throw here, synchronously: its `constructor` getter throws, or its own
    // `then` throws when `.catch` calls it. Then no handler is attached, and its rejection, if any, stays unhandled.
    // Accepted: a module runs in-process, with the platform's trust.
    try {
      Promise.resolve(answer).catch(() => undefined);
    } catch {
      /* a real Promise that cannot take a handler: see above */
    }
    log.warn('Risk evidence hook answered asynchronously', { moduleName: judge.source });
    throw refused('the module answered asynchronously');
  }

  let checked: ReturnType<typeof checkRiskEvidenceAnswer>;
  try {
    checked = checkRiskEvidenceAnswer(answer, evidence.values);
  } catch (error) {
    log.warn('Risk evidence hook answer unreadable', { moduleName: judge.source });
    throw refused(`the module's answer could not be read: ${refusalMessage(error)}`);
  }
  if (checked.ok === false) {
    if (checked.unknownKeys?.length) throw inputInvalid(`${where}: unknown evidence key(s): ${riskKeyList(checked.unknownKeys)}`);
    log.warn('Risk evidence hook answer refused', { moduleName: judge.source, reason: checked.reason });
    throw refused(`the module's answer was refused: ${checked.reason}`);
  }
  return checked.values;
}
