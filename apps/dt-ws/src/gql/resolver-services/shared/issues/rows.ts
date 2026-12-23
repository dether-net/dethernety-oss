// The issue service's read projections: stored nodes as the GraphQL types give them. A stored value outside its
// vocabulary reads as not set, so one bad node cannot fail a whole list.

import { plain } from '../risk-register/rows';
import { frozenText } from '../risk-register/native-evidence';
import {
  ISSUE_CAPS,
  ISSUE_CLOSE_REASONS,
  ISSUE_ENTRY_KINDS,
  ISSUE_LINK_KINDS,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  type IssueCloseReason,
  type IssueEntryKind,
  type IssueLinkKind,
  type IssueLinkState,
  type IssueSeverity,
  type IssueStatus,
} from './contract';

type Obj = Record<string, unknown>;

export interface IssueRef {
  id: string | null;
  name: string;
}

export interface IssueLinkRow {
  id: string;
  kind: IssueLinkKind;
  targetId: string;
  name: string;
  parentKind: IssueLinkKind | null;
  parentId: string | null;
  parentName: string | null;
  modelIds: string[];
  linkedBy: string;
  linkedAt: string;
  state: IssueLinkState;
  dispositionKind: string | null;
  dispositionedBy: string | null;
  dispositionedAt: string | null;
  needsReview: boolean;
  treatment: string | null;
}

export interface IssueRow {
  id: string;
  name: string;
  description: string | null;
  severity: IssueSeverity | null;
  status: IssueStatus;
  closeReason: IssueCloseReason | null;
  statusNote: string | null;
  closedBy: string | null;
  closedAt: string | null;
  owner: string | null;
  dueDate: string | null;
  externalUrl: string | null;
  attributes: Obj | null;
  issueClass: IssueRef;
  models: IssueRef[];
  links: IssueLinkRow[];
  noteCount: number;
  duplicateOf: IssueRef | null;
  rev: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface IssueEntryRow {
  id: string;
  kind: IssueEntryKind;
  text: string | null;
  by: string;
  at: string;
  editedAt: string | null;
  field: string | null;
  from: string | null;
  to: string | null;
  items: string[];
}

/** The dispositions the schema's DispositionKind serves; another stored value reads as none. */
const DISPOSITION_KINDS = [
  'NOT_APPLICABLE',
  'FALSE_POSITIVE',
  'COMPENSATING_CONTROL',
  'RISK_ACCEPTED',
  'WAIVED',
  'SUPERSEDED',
  'AFFIRMED',
] as const;

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const objects = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const oneOf = <T extends string>(allowed: readonly T[], v: unknown): T | null => allowed.find((a) => a === v) ?? null;
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const refOf = (v: Obj): IssueRef => ({ id: strOrNull(v.id), name: frozenText(v.name, ISSUE_CAPS.linkName) });
const byName = (a: IssueRef, b: IssueRef): number => byCodeUnit(a.name, b.name) || byCodeUnit(a.id ?? '', b.id ?? '');

/** The name a target goes by, on one line and cut to what a link remembers. A risk's is its reference id and event. */
export function targetName(kind: IssueLinkKind, target: Obj): string {
  const name = kind === 'risk' ? [target.refId, target.eventText].filter(Boolean).join(': ') : target.name;
  return frozenText(name, ISSUE_CAPS.linkName);
}

/**
 * What a link points at now. An exposure without an owner is gone: its element was deleted. An affirmed exposure is
 * present, and its disposition still says who affirmed it and when.
 */
function liveOf(
  kind: IssueLinkKind,
  target: Obj | null,
  owners: unknown,
): Pick<IssueLinkRow, 'state' | 'dispositionKind' | 'dispositionedBy' | 'dispositionedAt' | 'needsReview' | 'treatment'> {
  const none = { dispositionKind: null, dispositionedBy: null, dispositionedAt: null, needsReview: false, treatment: null };
  if (!target || (kind === 'exposure' && !(Number(owners) > 0))) return { ...none, state: 'gone' };
  if (kind === 'risk') {
    return { ...none, state: target.status === 'closed' ? 'closed' : 'open', treatment: strOrNull(target.treatment) ?? 'undecided' };
  }
  if (kind !== 'exposure' || !target.dispositionKind) return { ...none, state: 'present' };
  const state = target.dispositionKind === 'AFFIRMED' ? 'present' : target.dispositionKind === 'SUPERSEDED' ? 'superseded' : 'dispositioned';
  return {
    ...none,
    state,
    dispositionKind: oneOf(DISPOSITION_KINDS, target.dispositionKind),
    dispositionedBy: strOrNull(target.dispositionedBy),
    dispositionedAt: strOrNull(target.dispositionedAt),
    needsReview: target.dispositionStale === true,
  };
}

/** A link as the statements project it; null when it is of no known kind. */
export function toLinkRow(stored: unknown): IssueLinkRow | null {
  const link = plain(stored) as Obj;
  const p = isObject(link.props) ? link.props : {};
  const kind = oneOf(ISSUE_LINK_KINDS, p.kind);
  if (!kind) return null;
  const target = isObject(link.target) ? link.target : null;
  const live = liveOf(kind, target, link.owners);
  return {
    id: str(p.id),
    kind,
    targetId: str(p.targetId),
    name: target && live.state !== 'gone' ? targetName(kind, target) : str(p.name),
    parentKind: oneOf(ISSUE_LINK_KINDS, p.parentKind),
    parentId: strOrNull(p.parentId),
    parentName: strOrNull(p.parentName),
    modelIds: Array.isArray(link.modelIds) ? link.modelIds.map(str).sort(byCodeUnit) : [],
    linkedBy: str(p.linkedBy),
    linkedAt: str(p.linkedAt),
    ...live,
  };
}

/** The stored JSON text as an object; null when there is none or it is not one. */
function parseAttributes(v: unknown): Obj | null {
  if (typeof v !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(v);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** A record of the statement that reads issues. Links are in the order they were made, then by id. */
export function toIssueRow(record: { get(key: string): unknown }): IssueRow {
  const i = plain(record.get('issue')) as Obj;
  const links = objects(plain(record.get('links')));
  const [issueClass] = objects(plain(record.get('classes')));
  const [survivor] = objects(plain(record.get('survivors')));
  return {
    id: str(i.id),
    name: str(i.name),
    description: strOrNull(i.description),
    severity: oneOf(ISSUE_SEVERITIES, i.severity),
    status: oneOf(ISSUE_STATUSES, i.status) ?? 'open',
    closeReason: oneOf(ISSUE_CLOSE_REASONS, i.closeReason),
    statusNote: strOrNull(i.statusNote),
    closedBy: strOrNull(i.closedBy),
    closedAt: strOrNull(i.closedAt),
    owner: strOrNull(i.owner),
    dueDate: strOrNull(i.dueDate),
    externalUrl: strOrNull(i.externalUrl),
    attributes: parseAttributes(i.attributes),
    issueClass: issueClass ? refOf(issueClass) : refOf({ name: i.className }),
    models: objects(plain(record.get('models'))).map(refOf).sort(byName),
    links: links
      .map(toLinkRow)
      .filter((l): l is IssueLinkRow => l !== null)
      .sort((a, b) => byCodeUnit(a.linkedAt, b.linkedAt) || byCodeUnit(a.id, b.id)),
    noteCount: Number(plain(record.get('noteCount'))),
    duplicateOf: survivor ? refOf(survivor) : i.duplicateOfName ? { id: null, name: str(i.duplicateOfName) } : null,
    rev: Number(i.rev),
    createdBy: str(i.createdBy),
    createdAt: str(i.createdAt),
    updatedBy: str(i.updatedBy),
    updatedAt: str(i.updatedAt),
  };
}

/** A log entry; null when it is of no known kind. */
export function toEntryRow(stored: unknown): IssueEntryRow | null {
  const e = plain(stored) as Obj;
  const kind = oneOf(ISSUE_ENTRY_KINDS, e.kind);
  if (!kind) return null;
  return {
    id: str(e.id),
    kind,
    text: strOrNull(e.text),
    by: str(e.by),
    at: str(e.at),
    editedAt: strOrNull(e.editedAt),
    field: strOrNull(e.field),
    from: strOrNull(e.from),
    to: strOrNull(e.to),
    items: Array.isArray(e.items) ? e.items.map(str) : [],
  };
}
