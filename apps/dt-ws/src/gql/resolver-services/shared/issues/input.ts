// The issue service's validation: lengths, shapes and control characters, checked before the database is consulted.
// GraphQL has already refused unknown keys and values of the wrong type. An optional text that is blank reads as not
// set, so a cleared form field and null are the same.
//
// Pure: no I/O, no clock, no session.

import { RISK_CONTROL_CHARS, isRiskPlainObject } from '@dethernety/dt-module';
import {
  ISSUE_CAPS,
  ISSUE_CLOSE_REASONS,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  type IssueCloseReason,
  type IssueStatus,
} from './contract';
import { duplicateInvalid, inputInvalid } from './errors';

/** The fields an edit may change, in the order the log names them. */
export const ISSUE_FIELDS = ['name', 'description', 'severity', 'owner', 'dueDate', 'externalUrl', 'attributes'] as const;
export type IssueField = (typeof ISSUE_FIELDS)[number];
/** Validated fields as they are stored; null is not set. */
export type IssueFields = Partial<Record<IssueField, string | null>>;

export interface StatusChange {
  status: IssueStatus;
  closeReason: IssueCloseReason | null;
  statusNote: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function text(key: string, v: unknown, cap: number): string {
  if (typeof v !== 'string') throw inputInvalid(`${key} must be a string`);
  if (RISK_CONTROL_CHARS.test(v)) throw inputInvalid(`${key} must not contain control characters`);
  if (v.length > cap) throw inputInvalid(`${key} must be ≤ ${cap} characters (got ${v.length})`);
  return v;
}

function optionalText(key: string, v: unknown, cap: number): string | null {
  if (v === null || v === undefined) return null;
  const s = text(key, v, cap);
  return s.trim() === '' ? null : s;
}

function enumOf<T extends string>(key: string, v: unknown, allowed: readonly T[]): T {
  if (!(allowed as readonly unknown[]).includes(v)) throw inputInvalid(`${key} must be one of ${allowed.join('|')}`);
  return v as T;
}

function name(v: unknown): string {
  if (typeof v !== 'string') throw inputInvalid('name must be a string');
  const s = text('name', v.trim(), ISSUE_CAPS.name);
  if (s === '') throw inputInvalid('name must not be empty');
  return s;
}

function dueDate(v: unknown): string | null {
  const s = optionalText('dueDate', v, 10);
  if (s === null) return null;
  const day = ISO_DATE.test(s) ? new Date(`${s}T00:00:00.000Z`) : null;
  // A day that does not exist is an invalid date, or rolls over into the next month.
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== s) {
    throw inputInvalid('dueDate must be a date (YYYY-MM-DD)');
  }
  return s;
}

/** The URL as the parser writes it, so what is stored is what a browser opens; the cap is on that text. */
function externalUrl(v: unknown): string | null {
  const s = optionalText('externalUrl', v, Infinity);
  if (s === null) return null;
  // The parser drops white space inside a URL and accepts `https:host`, so both are refused on the text itself.
  if (/\s/.test(s) || !/^https?:\/\//i.test(s) || !URL.canParse(s)) {
    throw inputInvalid('externalUrl must be an absolute http or https URL');
  }
  const url = new URL(s);
  if (url.username || url.password) throw inputInvalid('externalUrl must not hold a user name or password');
  return text('externalUrl', url.href, ISSUE_CAPS.externalUrl);
}

const isAttributeScalar = (v: unknown): boolean =>
  typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isFinite(v)) ||
  (typeof v === 'string' && !RISK_CONTROL_CHARS.test(v));

/** The class's own fields as one JSON text, keys sorted so equal values are equal text; null when there are none. */
function attributes(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (!isRiskPlainObject(v)) throw inputInvalid('attributes must be a JSON object');
  const keys = Object.keys(v).sort();
  if (keys.length === 0) return null;
  for (const key of keys) {
    const value = v[key];
    if (RISK_CONTROL_CHARS.test(key) || !(Array.isArray(value) ? value.every(isAttributeScalar) : isAttributeScalar(value))) {
      throw inputInvalid('each attribute must be a string without control characters, a number, a boolean or a list of those');
    }
  }
  const json = `{${keys.map((key) => `${JSON.stringify(key)}:${JSON.stringify(v[key])}`).join(',')}}`;
  if (json.length > ISSUE_CAPS.attributes) {
    throw inputInvalid(`attributes must be ≤ ${ISSUE_CAPS.attributes} characters as JSON (got ${json.length})`);
  }
  return json;
}

const VALIDATORS: Record<IssueField, (v: unknown) => string | null> = {
  name,
  description: (v) => optionalText('description', v, ISSUE_CAPS.description),
  severity: (v) => (v === null ? null : enumOf('severity', v, ISSUE_SEVERITIES)),
  owner: (v) => optionalText('owner', v, ISSUE_CAPS.owner),
  dueDate,
  externalUrl,
  attributes,
};

/** The supplied fields, validated: a key left out is left out, null (or a blank optional text) is null. */
export function validateFields(raw: unknown): IssueFields {
  if (!isRiskPlainObject(raw)) throw inputInvalid('input must be an object');
  const out: IssueFields = {};
  for (const key of ISSUE_FIELDS) {
    if (raw[key] !== undefined) out[key] = VALIDATORS[key](raw[key]);
  }
  return out;
}

export interface CreateInput {
  classId: string;
  fields: IssueFields;
  targetIds: string[];
}

export function validateCreate(raw: unknown): CreateInput {
  const fields = validateFields(raw);
  const { classId, targetIds } = raw as Record<string, unknown>;
  if (typeof classId !== 'string' || classId === '') throw inputInvalid('classId is required');
  if (!('name' in fields)) throw inputInvalid('name is required');
  return { classId, fields, targetIds: validateIds(targetIds ?? []) };
}

/** Distinct ids, in the order given. */
export function validateIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw inputInvalid('the targets must be a list of ids');
  if (raw.length > ISSUE_CAPS.links) throw inputInvalid(`at most ${ISSUE_CAPS.links} target ids (got ${raw.length})`);
  return [...new Set(raw.map(String))];
}

/**
 * A status with its reason and note. Closing needs a reason, and no other status takes one. 'duplicate' is refused:
 * it names no issue to stay. Not doing the work has to be explained.
 */
export function validateStatusChange(rawStatus: unknown, rawReason: unknown, rawNote: unknown): StatusChange {
  const status = enumOf('status', rawStatus, ISSUE_STATUSES);
  const closeReason = rawReason === null || rawReason === undefined ? null : enumOf('closeReason', rawReason, ISSUE_CLOSE_REASONS);
  const statusNote = optionalText('note', rawNote, ISSUE_CAPS.statusNote);
  if (closeReason === 'duplicate') throw inputInvalid('closeReason duplicate needs the issue that stays');
  if (status === 'closed' && !closeReason) throw inputInvalid('closeReason is required to close an issue');
  if (status !== 'closed' && closeReason) throw inputInvalid('closeReason is only for a closed issue');
  if (closeReason === 'wont_do' && !statusNote) throw inputInvalid('note is required with wont_do');
  return { status, closeReason, statusNote };
}

/** An issue and the revision its caller read. */
export interface IssueRev {
  id: string;
  expectedRev: number;
}

/** The issues to close as duplicates of `survivorId`, each named once, and never the one that stays. */
export function validateDuplicates(survivorId: string, raw: unknown): IssueRev[] {
  if (!Array.isArray(raw) || raw.length === 0) throw inputInvalid('duplicates must name at least one issue');
  if (raw.length > ISSUE_CAPS.duplicates) throw inputInvalid(`at most ${ISSUE_CAPS.duplicates} duplicates (got ${raw.length})`);
  const duplicates = raw.map(({ id, expectedRev }) => ({ id: String(id), expectedRev: Number(expectedRev) }));
  const ids = new Set(duplicates.map((d) => d.id));
  if (ids.size < duplicates.length) throw inputInvalid('duplicates must name each issue once');
  if (ids.has(survivorId)) throw duplicateInvalid('an issue cannot be a duplicate of itself');
  return duplicates;
}

export function validateNote(raw: unknown): string {
  const note = text('text', raw, ISSUE_CAPS.note);
  if (note.trim() === '') throw inputInvalid('text must not be empty');
  return note;
}
