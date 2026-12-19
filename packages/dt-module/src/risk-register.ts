/**
 * The platform risk register's contract: the vocabularies, caps and error codes the platform enforces, the grammar of
 * an evidence key's kind, the hook a module implements to judge its own evidence, and the two checks the platform
 * applies to a module's declaration and to its hook's answer.
 *
 * Pure: this file imports nothing, so the platform, a module and a frontend can all read the same values.
 * Also published as the subpath `risk-register` of dt-module and of dt-core.
 */

/** The `source` the platform stores on evidence it judges itself. No module may take this name. */
export const RISK_PLATFORM_SOURCE = 'platform';
/** The evidence key kinds the platform judges itself. */
export const RISK_NATIVE_KINDS = ['element', 'exposure'] as const;
/** The origins every risk may be born with, whatever its evidence. */
export const RISK_PLATFORM_ORIGINS = ['manual', 'element', 'exposure'] as const;
/** Words no module may declare as a key kind or an origin (compared case-insensitively). */
export const RISK_RESERVED_WORDS = ['element', 'exposure', 'manual'] as const;
export const RISK_LIKELIHOODS = ['RARE', 'POSSIBLE', 'LIKELY', 'ALMOST_CERTAIN'] as const;
export const RISK_IMPACTS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
/** 'undecided' is the birth value and a state of its own, not an empty value. */
export const RISK_TREATMENTS = ['undecided', 'accept', 'mitigate', 'transfer', 'avoid'] as const;
export const RISK_STATUSES = ['open', 'closed'] as const;
/** The node labels evidence may anchor on: a closed set, since the platform interpolates the label into Cypher. */
export const RISK_ANCHOR_LABELS = ['Exposure', 'Component', 'DataFlow', 'SecurityBoundary', 'Data', 'Model'] as const;
/** Length caps in characters, counts, and the byte cap of a hook's answer. */
export const RISK_CAPS = {
  causeText: 500,
  eventText: 500,
  impactText: 500,
  notes: 2000,
  treatmentPlan: 2000,
  refId: 40,
  owner: 200,
  label: 200,
  evidenceSentence: 1000,
  evidenceKey: 400,
  anchorId: 100,
  anchors: 8,
  /** Distinct evidence keys one risk carries: a link of a new key past it is refused. */
  evidenceKeys: 256,
  moduleValueKeys: 16,
  moduleValueString: 1000,
  moduleValuesBytes: 4096,
} as const;
/** The evidence keys a client sends that the platform owns; every other key of module evidence is a module value. */
export const RISK_EVIDENCE_SHARED_KEYS = ['evidenceKey', 'source', 'label', 'evidenceSentence', 'anchors'] as const;
/** Evidence fields the platform owns: the shared keys plus what it stores or derives. No module value takes one. */
export const RISK_EVIDENCE_PLATFORM_FIELDS = [
  ...RISK_EVIDENCE_SHARED_KEYS,
  'kind',
  'linkedBy',
  'linkedAt',
  'scoreAtLink',
  'live',
  'anchorIds',
] as const;
/** The `extensions.code` of every refusal the register raises. Clients match the code; the message is for people. */
export const RISK_ERROR_CODES = {
  inputInvalid: 'RISK_INPUT_INVALID',
  evidenceUnjudged: 'RISK_EVIDENCE_UNJUDGED',
  evidenceRefused: 'RISK_EVIDENCE_REFUSED',
  anchorNotFound: 'RISK_ANCHOR_NOT_FOUND',
  refIdCollision: 'RISK_REFID_COLLISION',
} as const;
export type RiskErrorCode = (typeof RISK_ERROR_CODES)[keyof typeof RISK_ERROR_CODES];
/** The message of a refId edit onto another risk of the same model. */
export const RISK_REFID_COLLISION_MESSAGE = 'refId already used in this register';

/** A key kind or an origin: a letter, then letters, digits or '-', 32 at most. */
export const RISK_WORD = /^[A-Za-z][A-Za-z0-9-]{0,31}$/;

/** The kind of an evidence key: the text before its first ':', when it is a RISK_WORD and something follows. */
export function evidenceKeyKind(key: unknown): string | null {
  if (typeof key !== 'string') return null;
  const colon = key.indexOf(':');
  if (colon <= 0 || colon === key.length - 1) return null;
  const kind = key.slice(0, colon);
  return RISK_WORD.test(kind) ? kind : null;
}

export type RiskEvidenceValue = string | number | boolean | null;
export type RiskEvidenceOp = 'create' | 'link' | 'relink';

export interface RiskEvidenceDeclaration {
  /** The key kinds this module judges: keys '<kind>:…'. At least one, at most 32. */
  keyKinds: readonly string[];
  /** The risk origins this module adds; a risk born with one must carry this module's evidence. At most 16. */
  origins: readonly string[];
}

export interface RiskEvidenceInput {
  readonly evidenceKey: string;
  readonly kind: string;
  /** This module's name. */
  readonly source: string;
  /** '' when not sent. */
  readonly label: string;
  /** '' when not sent. */
  readonly evidenceSentence: string;
  /** Validated and deduplicated by the platform. */
  readonly anchors: ReadonlyArray<{ readonly label: string; readonly id: string }>;
  /** Every other key the client sent, unvalidated. */
  readonly values: Readonly<Record<string, unknown>>;
}

export interface RiskEvidenceContext {
  readonly op: RiskEvidenceOp;
  /** create: the requested origin; link, relink: the risk's stored origin (null if none). */
  readonly origin: string | null;
  /** create: the requested treatment, 'undecided' when none; link, relink: the stored one, as read before the write. */
  readonly treatment: string | null;
  /** relink: the stored edges of this key, each edge's properties; otherwise null. */
  readonly stored: ReadonlyArray<Readonly<Record<string, RiskEvidenceValue>>> | null;
}

const MAX_KEY_KINDS = 32;
const MAX_ORIGINS = 16;
const VALUE_KEY = /^[a-z][A-Za-z0-9]{0,47}$/;

/**
 * C0 controls and DEL, with tab, LF and CR allowed: the rule every text field of the register follows. They carry no
 * meaning in a risk statement and do carry meaning in a terminal, a CSV cell and a log line, so text holding one is
 * refused rather than rewritten. No `g` flag: `test` keeps no state.
 */
// eslint-disable-next-line no-control-regex
export const RISK_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// Every C0 control and DEL, tab, LF and CR included.
// eslint-disable-next-line no-control-regex
const LINE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/**
 * `text` as one line: every C0 control and DEL, tab, LF and CR included, becomes a space. For text the platform shows
 * but did not take from a client: a module's message, a name read from the model.
 */
export function riskOneLine(text: string): string {
  return text.replace(LINE_CONTROL_CHARS, ' ');
}

/** An object whose prototype is Object.prototype or null: what JSON parsing yields, and nothing else. */
export function isRiskPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** An object or a function with a callable `then`: an answer that is a promise, or behaves as one. */
export function isRiskThenable(v: unknown): boolean {
  return (typeof v === 'object' || typeof v === 'function') && v !== null && typeof (v as { then?: unknown }).then === 'function';
}

const KEY_LIST_MAX = 5;
const KEY_LIST_CHARS = 60;

/**
 * Client-sent key names for a message, sorted: at most five, each clipped to 60 characters and quoted as JSON (so a
 * control character shows escaped), then "and N more". A message never echoes an unbounded list or name.
 */
export function riskKeyList(keys: readonly string[]): string {
  const sorted = [...keys].sort();
  const shown = sorted.slice(0, KEY_LIST_MAX).map((k) => JSON.stringify(String(k).slice(0, KEY_LIST_CHARS)));
  const more = sorted.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
}

/**
 * A deep copy of `value` with every object and array in it frozen: how the platform hands a module's hook its inputs,
 * so the hook cannot change what the platform writes. The contract suite freezes with this same function.
 */
export function riskFrozenClone<T>(value: T): T {
  const copy = structuredClone(value);
  const freeze = (v: unknown): void => {
    if (typeof v !== 'object' || v === null) return;
    Object.freeze(v);
    for (const inner of Object.values(v)) freeze(inner);
  };
  freeze(copy);
  return copy;
}

const reserved = (word: string): boolean => (RISK_RESERVED_WORDS as readonly string[]).includes(word.toLowerCase());

function wordListProblem(name: string, list: unknown, min: number, max: number): string | null {
  if (!Array.isArray(list)) return `${name} must be an array`;
  if (list.length < min || list.length > max) return `${name} must hold ${min} to ${max} entries (got ${list.length})`;
  const seen = new Set<string>();
  for (const word of list) {
    if (typeof word !== 'string' || !RISK_WORD.test(word)) {
      const shown = typeof word === 'string' ? JSON.stringify(word.slice(0, KEY_LIST_CHARS)) : `an entry of type ${typeof word}`;
      return `${name}: ${shown} is not a word (a letter, then letters, digits or '-', 32 at most)`;
    }
    if (reserved(word)) return `${name}: "${word}" is the platform's own`;
    const folded = word.toLowerCase();
    if (seen.has(folded)) return `${name}: "${word}" appears twice`;
    seen.add(folded);
  }
  return null;
}

/** null when the declaration is acceptable on its own; otherwise why not. */
export function checkRiskEvidenceDeclaration(declaration: unknown): string | null {
  if (!isRiskPlainObject(declaration)) return 'the declaration must be a plain object';
  const extra = Object.keys(declaration).filter((k) => k !== 'keyKinds' && k !== 'origins');
  if (extra.length) return `unknown declaration key(s): ${riskKeyList(extra)}`;
  return (
    wordListProblem('keyKinds', declaration.keyKinds, 1, MAX_KEY_KINDS) ??
    wordListProblem('origins', declaration.origins, 0, MAX_ORIGINS)
  );
}

function valueProblem(key: string, value: unknown): string | null {
  if (value === null || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? null : `value "${key}" is not a finite number`;
  if (typeof value === 'string') {
    if (value.length > RISK_CAPS.moduleValueString) {
      return `value "${key}" is longer than ${RISK_CAPS.moduleValueString} characters`;
    }
    return RISK_CONTROL_CHARS.test(value) ? `value "${key}" holds a control character` : null;
  }
  return `value "${key}" is not a string, a number, a boolean or null`;
}

function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** The values to store, or why the answer is refused. `sent` is RiskEvidenceInput.values. */
export function checkRiskEvidenceAnswer(
  answer: unknown,
  sent: Readonly<Record<string, unknown>>,
): { ok: true; values: Record<string, RiskEvidenceValue> } | { ok: false; reason: string; unknownKeys?: string[] } {
  if (isRiskThenable(answer)) return { ok: false, reason: 'the module answered asynchronously' };
  if (!isRiskPlainObject(answer)) return { ok: false, reason: 'the answer is not a plain object' };
  const keys = Object.keys(answer);
  if (keys.length > RISK_CAPS.moduleValueKeys) {
    return { ok: false, reason: `the answer holds more than ${RISK_CAPS.moduleValueKeys} values` };
  }
  const values: Record<string, RiskEvidenceValue> = {};
  for (const key of keys) {
    if (!VALUE_KEY.test(key)) return { ok: false, reason: `value key ${JSON.stringify(key.slice(0, 60))} is not allowed` };
    if ((RISK_EVIDENCE_PLATFORM_FIELDS as readonly string[]).includes(key)) {
      return { ok: false, reason: `value key "${key}" is the platform's own` };
    }
    const value = answer[key];
    const problem = valueProblem(key, value);
    if (problem) return { ok: false, reason: problem };
    values[key] = value as RiskEvidenceValue;
  }
  if (utf8Bytes(JSON.stringify(values)) > RISK_CAPS.moduleValuesBytes) {
    return { ok: false, reason: `the answer is larger than ${RISK_CAPS.moduleValuesBytes} bytes` };
  }
  const unknownKeys = Object.keys(sent ?? {}).filter((key) => !Object.prototype.hasOwnProperty.call(values, key));
  if (unknownKeys.length) {
    return { ok: false, reason: `unknown evidence key(s): ${riskKeyList(unknownKeys)}`, unknownKeys: unknownKeys.sort() };
  }
  return { ok: true, values };
}
