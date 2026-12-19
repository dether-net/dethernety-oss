// The risk register's first validation tier: the platform's own keys, checked before any module or database is
// consulted. A key whitelist (unknown keys are refused, never ignored), explicit enum, type and length checks, a
// control-character refusal, and a throw before anything is written.
//
// Not accepted from a client: `riskId` (server-minted), `rev` (server-owned), `createdBy`/`createdAt`/`updatedBy`/
// `updatedAt`, `treatmentSetBy`/`treatmentSetAt` and the evidence edge's `linkedBy`/`linkedAt`, all stamped by the
// server. They are unknown keys here, so a client that sends one is refused rather than silently ignored.
//
// Pure: no I/O, no clock, no session.

import {
  RISK_ANCHOR_LABELS,
  RISK_CAPS,
  RISK_CONTROL_CHARS,
  RISK_EVIDENCE_SHARED_KEYS,
  RISK_IMPACTS,
  RISK_LIKELIHOODS,
  RISK_NATIVE_KINDS,
  RISK_STATUSES,
  RISK_TREATMENTS,
  evidenceKeyKind,
  isRiskPlainObject,
  riskKeyList,
} from '@dethernety/dt-module';
import { inputInvalid } from './errors';
import { NativeKey, parseNativeKey } from './native-key';

export type RiskOp =
  | 'riskRegisterCreate'
  | 'riskRegisterUpdate'
  | 'riskRegisterLink'
  | 'riskRegisterRelink'
  | 'riskRegisterSetStatus';

/** The editable risk fields. The three statement slots are required non-empty on create. */
export const RISK_KEYS = [
  'causeText',
  'eventText',
  'impactText',
  'origin',
  'assessedLikelihood',
  'assessedImpact',
  'owner',
  'reviewBy',
  'notes',
  'treatment',
  'treatmentPlan',
  'treatmentDue',
  // Update only: a create never accepts one, the server mints it. The create-only prefix hint `refIdPrefix` is a
  // different key, consumed by the store and validated by `validateRefIdPrefix`.
  'refId',
] as const;

const STATEMENT_KEYS = ['causeText', 'eventText', 'impactText'] as const;

const CAPS: Record<string, number> = RISK_CAPS;

// Control characters: RISK_CONTROL_CHARS, refused rather than stripped (silently rewriting a user's text is its own
// bug).
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Strict, because the server embeds it verbatim into a minted refId whose own pattern must parse it back.
const REFID_PREFIX = /^[A-Za-z0-9-]{1,12}$/;

const LIKELIHOODS = new Set<string>(RISK_LIKELIHOODS);
const IMPACTS = new Set<string>(RISK_IMPACTS);
const TREATMENTS = new Set<string>(RISK_TREATMENTS);
const STATUSES = new Set<string>(RISK_STATUSES);
const ANCHOR_LABELS = new Set<string>(RISK_ANCHOR_LABELS);
const NATIVE_KINDS = new Set<string>(RISK_NATIVE_KINDS);
const SHARED_KEYS = new Set<string>(RISK_EVIDENCE_SHARED_KEYS);

function str(where: string, key: string, v: unknown, capKey = key): string {
  if (typeof v !== 'string') throw inputInvalid(`${where}: ${key} must be a string`);
  if (RISK_CONTROL_CHARS.test(v)) throw inputInvalid(`${where}: ${key} must not contain control characters`);
  const cap = CAPS[capKey];
  if (cap !== undefined && v.length > cap) throw inputInvalid(`${where}: ${key} must be ≤ ${cap} characters (got ${v.length})`);
  return v;
}

function enumOf(where: string, key: string, v: unknown, allowed: ReadonlySet<string>): string {
  if (typeof v !== 'string' || !allowed.has(v)) {
    throw inputInvalid(`${where}: ${key} must be one of ${[...allowed].sort().join('|')}`);
  }
  return v;
}

function isoDate(where: string, key: string, v: unknown): string | null {
  if (v === null) return null;
  const s = str(where, key, v);
  // Shape only: an ISO calendar date. A stricter parse would refuse valid dates a date picker produces.
  if (!ISO_DATE.test(s)) throw inputInvalid(`${where}: ${key} must be an ISO date (YYYY-MM-DD)`);
  return s;
}

/**
 * The risk record's whitelist. `create` also requires the three statement slots and `origin`, which must be one of
 * `origins` (the platform's and those the loaded modules declare); `update` accepts any non-empty subset and lets an
 * explicit null clear a nullable field. Returns only the supplied keys.
 */
export function validateRiskInput(
  raw: unknown,
  mode: 'create' | 'update',
  origins: ReadonlySet<string>,
): Record<string, unknown> {
  const where = mode === 'create' ? 'riskRegisterCreate' : 'riskRegisterUpdate';
  if (!isRiskPlainObject(raw)) throw inputInvalid(`${where}: input must be a JSON object`);

  const unknown = Object.keys(raw).filter((k) => !(RISK_KEYS as readonly string[]).includes(k));
  if (unknown.length) throw inputInvalid(`${where}: unknown input key(s): ${riskKeyList(unknown)}`);

  const out: Record<string, unknown> = {};
  for (const key of RISK_KEYS) {
    if (!(key in raw) || raw[key] === undefined) continue;
    const v = raw[key];
    switch (key) {
      case 'causeText':
      case 'eventText':
      case 'impactText': {
        const s = str(where, key, v);
        if (s.trim().length === 0) throw inputInvalid(`${where}: ${key} must not be empty`);
        out[key] = s;
        break;
      }
      case 'origin':
        // Where the risk was born, set once at create. An update rewriting it would forge the record's history.
        if (mode === 'update') throw inputInvalid(`${where}: origin records where the risk was born and cannot be changed`);
        out[key] = enumOf(where, key, v, origins);
        break;
      case 'assessedLikelihood':
        out[key] = v === null ? null : enumOf(where, key, v, LIKELIHOODS);
        break;
      case 'assessedImpact':
        out[key] = v === null ? null : enumOf(where, key, v, IMPACTS);
        break;
      case 'owner':
      case 'notes':
      case 'treatmentPlan':
        out[key] = v === null ? null : str(where, key, v);
        break;
      case 'reviewBy':
      case 'treatmentDue':
        out[key] = isoDate(where, key, v);
        break;
      case 'treatment':
        // Not nullable: 'undecided' is the state of no decision, so there is nothing to clear.
        out[key] = enumOf(where, key, v, TREATMENTS);
        break;
      case 'refId': {
        // Update only, and not nullable: a risk keeps its handle. Shape-checked only; any handle may be typed.
        if (mode === 'create') throw inputInvalid(`${where}: refId is server-minted at create and cannot be supplied`);
        if (v === null) throw inputInvalid(`${where}: refId cannot be cleared`);
        const s = str(where, key, v);
        if (s.trim().length === 0) throw inputInvalid(`${where}: refId must not be empty`);
        out[key] = s;
        break;
      }
    }
  }

  if (mode === 'create') {
    for (const key of STATEMENT_KEYS) {
      if (typeof out[key] !== 'string') throw inputInvalid(`${where}: ${key} is required`);
    }
    if (typeof out.origin !== 'string') throw inputInvalid(`${where}: origin is required`);
  } else if (Object.keys(out).length === 0) {
    // An empty edit would bump the revision and the stamps with nothing changed.
    throw inputInvalid(`${where}: input changes nothing`);
  }
  return out;
}

/** The status vocabulary: open | closed is the whole lifecycle. */
export function validateStatus(raw: unknown): string {
  return enumOf('riskRegisterSetStatus', 'status', raw, STATUSES);
}

/**
 * The create-only refId prefix hint, consumed and never stored. `undefined`/`null` mean no hint. A non-string, or a
 * present but malformed hint ('' included), is refused: `[A-Za-z0-9-]`, 1 to 12 characters, no edge '-'.
 */
export function validateRefIdPrefix(raw: unknown): string | null {
  const where = 'riskRegisterCreate';
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw inputInvalid(`${where}: refIdPrefix must be a string`);
  if (RISK_CONTROL_CHARS.test(raw)) throw inputInvalid(`${where}: refIdPrefix must not contain control characters`);
  if (!REFID_PREFIX.test(raw)) throw inputInvalid(`${where}: refIdPrefix must be 1–12 characters of A–Z, a–z, 0–9, or -`);
  if (raw.startsWith('-') || raw.endsWith('-')) throw inputInvalid(`${where}: refIdPrefix must not start or end with "-"`);
  return raw;
}

/** The boolean form, for a prefix read back from a stored refId before it seeds a new mint. */
export function isValidRefIdPrefix(prefix: string): boolean {
  try {
    return validateRefIdPrefix(prefix) === prefix;
  } catch {
    return false;
  }
}

export interface Anchor {
  label: string;
  id: string;
}

/**
 * Anchors are 1 to 8 `{label, id}`. The label is checked against a closed set because the store interpolates it into
 * Cypher (a label cannot be a parameter): this whitelist is the injection boundary. The id stays a bound parameter.
 * Duplicates are removed.
 */
export function validateAnchors(where: string, raw: unknown): Anchor[] {
  if (!Array.isArray(raw)) throw inputInvalid(`${where}: anchors must be an array`);
  if (raw.length === 0) throw inputInvalid(`${where}: at least one anchor is required`);
  if (raw.length > RISK_CAPS.anchors) throw inputInvalid(`${where}: anchors must be ≤ ${RISK_CAPS.anchors} (got ${raw.length})`);
  const seen = new Set<string>();
  const out: Anchor[] = [];
  raw.forEach((a, i) => {
    if (!isRiskPlainObject(a)) throw inputInvalid(`${where}: anchors[${i}] must be an object`);
    const bad = Object.keys(a).filter((k) => k !== 'label' && k !== 'id');
    if (bad.length) throw inputInvalid(`${where}: anchors[${i}] unknown key(s): ${riskKeyList(bad)}`);
    if (typeof a.label !== 'string' || !ANCHOR_LABELS.has(a.label)) {
      throw inputInvalid(`${where}: anchors[${i}].label must be one of ${[...ANCHOR_LABELS].sort().join('|')}`);
    }
    const id = str(where, `anchors[${i}].id`, a.id, 'anchorId');
    if (id.length === 0) throw inputInvalid(`${where}: anchors[${i}].id must not be empty`);
    const key = `${a.label}\u0000${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ label: a.label, id });
  });
  return out;
}

/** Evidence the platform judges itself: the key and, optionally, the source the client expects. */
export interface NativeEvidence {
  native: true;
  evidenceKey: string;
  kind: string;
  source: string | null;
  key: NativeKey;
}

/** Evidence a module judges: the shared keys, validated, and every other key as the module's values. */
export interface ModuleEvidence {
  native: false;
  evidenceKey: string;
  kind: string;
  source: string | null;
  label: string;
  evidenceSentence: string;
  anchors: Anchor[];
  values: Record<string, unknown>;
}

export type SplitEvidence = NativeEvidence | ModuleEvidence;

/**
 * Splits evidence into what the platform owns and what the judging module owns. Every evidence key has a kind (the
 * text before its first ':'). Native evidence (kinds element and exposure) is the key alone, with an optional source:
 * the server reads the rest. Module evidence needs anchors; every key outside the shared keys is a module value,
 * judged by the module's hook, which refuses as unknown any it does not return.
 */
export function splitEvidence(raw: unknown, where: RiskOp): SplitEvidence {
  if (!isRiskPlainObject(raw)) throw inputInvalid(`${where}: evidence must be a JSON object`);
  if (raw.evidenceKey === undefined) throw inputInvalid(`${where}: evidenceKey is required`);
  const evidenceKey = str(where, 'evidenceKey', raw.evidenceKey);
  const kind = evidenceKeyKind(evidenceKey);
  if (kind === null) throw inputInvalid(`${where}: evidenceKey has no kind (<kind>:<rest>)`);
  let source: string | null = null;
  if (raw.source !== undefined) {
    if (typeof raw.source !== 'string') throw inputInvalid(`${where}: source must be a string`);
    source = raw.source;
  }

  if (NATIVE_KINDS.has(kind)) {
    const extra = Object.keys(raw).filter((k) => k !== 'evidenceKey' && k !== 'source');
    if (extra.length) {
      throw inputInvalid(`${where}: unknown evidence key(s): ${riskKeyList(extra)} (the server reads them for ${kind} evidence)`);
    }
    const key = parseNativeKey(evidenceKey);
    if (!key) throw inputInvalid(`${where}: evidenceKey is not a valid ${kind} key`);
    return { native: true, evidenceKey, kind, source, key };
  }

  const label = raw.label === undefined ? '' : str(where, 'label', raw.label);
  const evidenceSentence = raw.evidenceSentence === undefined ? '' : str(where, 'evidenceSentence', raw.evidenceSentence);
  if (raw.anchors === undefined) throw inputInvalid(`${where}: at least one anchor is required`);
  const anchors = validateAnchors(where, raw.anchors);
  // fromEntries defines own properties, so a key like "__proto__" stays a value and never a prototype.
  const values = Object.fromEntries(Object.entries(raw).filter(([k]) => !SHARED_KEYS.has(k)));
  return { native: false, evidenceKey, kind, source, label, evidenceSentence, anchors, values };
}
