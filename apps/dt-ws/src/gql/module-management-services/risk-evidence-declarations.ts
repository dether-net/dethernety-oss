// The loaded modules' risk evidence declarations, validated together. Pure.

import { RISK_PLATFORM_SOURCE, checkRiskEvidenceDeclaration, isRiskThenable, riskOneLine } from '@dethernety/dt-module';

/** What one module answered, as collected after it loaded. */
export interface RiskEvidenceAnswer {
  hasDeclaration: boolean;
  hasValidator: boolean;
  /** The declaration, when the module declares one and answered. */
  declaration?: unknown;
  /** Why the declaration could not be read (it threw, or answered asynchronously). */
  failure?: string;
}

export interface RiskEvidenceRejection {
  moduleName: string;
  reason: string;
}

export interface RiskEvidenceDeclarations {
  /** Key kind → the module that judges it, exact case. */
  kinds: Map<string, string>;
  /** Origin → the module that adds it, exact case. */
  origins: Map<string, string>;
  rejected: RiskEvidenceRejection[];
}

/**
 * A module is refused (it judges nothing and adds no origin; it stays loaded and healthy) when: it implements only
 * one of the two members; its declaration could not be read or fails `checkRiskEvidenceDeclaration`; its name is
 * the platform's source; or a kind of it equals another module's kind, or an origin of it another module's origin
 * (case-insensitively). An overlap refuses every module in it, so the outcome does not depend on load order.
 */
export function validateRiskEvidenceDeclarations(answers: ReadonlyMap<string, RiskEvidenceAnswer>): RiskEvidenceDeclarations {
  const rejected: RiskEvidenceRejection[] = [];
  const passed: { moduleName: string; keyKinds: string[]; origins: string[] }[] = [];
  for (const [moduleName, answer] of answers) {
    if (!answer.hasDeclaration && !answer.hasValidator) continue;
    if (answer.hasDeclaration !== answer.hasValidator) {
      rejected.push({ moduleName, reason: 'it implements only one of getRiskEvidenceDeclaration and validateRiskEvidence' });
      continue;
    }
    if (moduleName.toLowerCase() === RISK_PLATFORM_SOURCE) {
      rejected.push({ moduleName, reason: `the name "${RISK_PLATFORM_SOURCE}" is the platform's own source` });
      continue;
    }
    if (answer.failure) {
      rejected.push({ moduleName, reason: answer.failure });
      continue;
    }
    const problem = checkRiskEvidenceDeclaration(answer.declaration);
    if (problem) {
      rejected.push({ moduleName, reason: problem });
      continue;
    }
    const declaration = answer.declaration as { keyKinds: string[]; origins: string[] };
    passed.push({ moduleName, keyKinds: [...declaration.keyKinds], origins: [...declaration.origins] });
  }

  // Which modules claim each word (folded), per namespace.
  const claims = (pick: (p: (typeof passed)[number]) => string[]) => {
    const byWord = new Map<string, Set<string>>();
    for (const p of passed) {
      for (const word of pick(p)) {
        const folded = word.toLowerCase();
        if (!byWord.has(folded)) byWord.set(folded, new Set());
        byWord.get(folded)!.add(p.moduleName);
      }
    }
    return byWord;
  };
  const overlapping = new Map<string, string>();
  for (const [namespace, byWord] of [
    ['kind', claims((p) => p.keyKinds)],
    ['origin', claims((p) => p.origins)],
  ] as const) {
    for (const [word, modules] of byWord) {
      if (modules.size < 2) continue;
      for (const moduleName of modules) {
        if (!overlapping.has(moduleName)) {
          overlapping.set(moduleName, `${namespace} "${word}" is declared by another module too (${[...modules].sort().join(', ')})`);
        }
      }
    }
  }

  const kinds = new Map<string, string>();
  const origins = new Map<string, string>();
  for (const p of passed) {
    const overlap = overlapping.get(p.moduleName);
    if (overlap) {
      rejected.push({ moduleName: p.moduleName, reason: overlap });
      continue;
    }
    for (const kind of p.keyKinds) kinds.set(kind, p.moduleName);
    for (const origin of p.origins) origins.set(origin, p.moduleName);
  }
  rejected.sort((a, b) => a.moduleName.localeCompare(b.moduleName));
  return { kinds, origins, rejected };
}

/**
 * Reads one module's declaration, synchronously. The members are synchronous by contract; an answer that is a
 * promise is refused (and a later rejection of it swallowed), as is a throw.
 */
export function collectRiskEvidenceAnswer(instance: {
  getRiskEvidenceDeclaration?: () => unknown;
  validateRiskEvidence?: unknown;
}): RiskEvidenceAnswer {
  const hasDeclaration = typeof instance?.getRiskEvidenceDeclaration === 'function';
  const hasValidator = typeof instance?.validateRiskEvidence === 'function';
  if (!hasDeclaration || !hasValidator) return { hasDeclaration, hasValidator };
  try {
    const declaration = instance.getRiskEvidenceDeclaration!();
    if (isRiskThenable(declaration)) {
      // A later rejection is caught; for a thenable that is not a Promise, a `then` getter or call that throws becomes
      // a rejection, caught too. Only a real Promise throws here, synchronously (its `constructor` getter throws, or
      // its own `then` does when `.catch` calls it): the catch below refuses the declaration, and its rejection, if
      // any, stays unhandled. Accepted: a module runs in-process.
      Promise.resolve(declaration).catch(() => undefined);
      return { hasDeclaration, hasValidator, failure: 'the declaration was answered asynchronously' };
    }
    // A copy: a module cannot change its declaration after it is read.
    return { hasDeclaration, hasValidator, declaration: JSON.parse(JSON.stringify(declaration ?? null)) };
  } catch (error) {
    return { hasDeclaration, hasValidator, failure: `the declaration failed: ${thrownMessage(error)}` };
  }
}

/**
 * What a module threw, as one clipped line (the reason is logged); reading it may throw in turn (an object with no
 * prototype, a getter on `message`), so it has a fallback.
 */
function thrownMessage(error: unknown): string {
  try {
    const message = error instanceof Error ? error.message : String(error);
    return typeof message === 'string' ? riskOneLine(message).slice(0, 300) : 'no message';
  } catch {
    return 'no message';
  }
}
