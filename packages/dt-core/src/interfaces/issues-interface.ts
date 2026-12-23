/**
 * The issue service as its GraphQL fields answer and accept it. Types only; the vocabularies, the caps and the rule
 * for a settled exposure are in `dt-issues/issues.ts`.
 */
import type {
  IssueCloseReason,
  IssueEntryKind,
  IssueErrorCode,
  IssueLinkKind,
  IssueLinkState,
  IssueSeverity,
  IssueStatus,
} from '../dt-issues/issues.js'

/** A named thing an issue refers to; the id is null when only its name is remembered. */
export interface IssueRef {
  id: string | null
  name: string
}

export interface IssueLink {
  id: string
  kind: IssueLinkKind
  targetId: string
  /** The target's current name; the name it had when linked, once it is gone. */
  name: string
  /** What the target hung off when it was linked. */
  parentKind: IssueLinkKind | null
  parentId: string | null
  parentName: string | null
  modelIds: string[]
  linkedBy: string
  linkedAt: string
  state: IssueLinkState
  /** An exposure's disposition, AFFIRMED included. */
  dispositionKind: string | null
  dispositionedBy: string | null
  dispositionedAt: string | null
  needsReview: boolean
  /** A risk's treatment. */
  treatment: string | null
}

export interface IssueRecord {
  id: string
  name: string
  description: string | null
  severity: IssueSeverity | null
  status: IssueStatus
  closeReason: IssueCloseReason | null
  statusNote: string | null
  closedBy: string | null
  closedAt: string | null
  owner: string | null
  /** YYYY-MM-DD */
  dueDate: string | null
  externalUrl: string | null
  /** The values of the class's own fields. */
  attributes: IssueAttributes | null
  /** The id is null when the class no longer exists. */
  issueClass: IssueRef
  models: IssueRef[]
  links: IssueLink[]
  noteCount: number
  duplicateOf: IssueRef | null
  /** The revision to pass to an update or a status change. */
  rev: number
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
}

export type IssueAttributeValue = string | number | boolean | Array<string | number | boolean>
export type IssueAttributes = Record<string, IssueAttributeValue>

/** A class an issue can be of. */
export interface IssueClassRecord {
  id: string
  name: string
  description: string | null
  category: string | null
  module: { id: string; name: string } | null
  /** The schema and uischema of the class's own fields, as JSON text; empty when the platform could not read it. */
  template: string | null
}

export interface IssueEntry {
  id: string
  kind: IssueEntryKind
  text: string | null
  by: string
  at: string
  editedAt: string | null
  field: string | null
  from: string | null
  to: string | null
  items: string[]
}

export interface IssueListAnswer {
  issues: IssueRecord[]
  /** Whether issues were left out: more than `limit`, or too many links in all. */
  truncated: boolean
  limit: number
}

export interface IssueDetail {
  issue: IssueRecord
  /** Newest first. */
  entries: IssueEntry[]
  entriesTruncated: boolean
  /** The issues closed as duplicates of this one. */
  duplicates: IssueRef[]
}

/** What a link to a target would record. */
export interface IssueLinkTarget {
  id: string
  kind: IssueLinkKind
  name: string
  parentKind: IssueLinkKind | null
  parentId: string | null
  parentName: string | null
  /** An exposure's score; null when it has none, and for every other kind. */
  score: number | null
  models: IssueRef[]
}

/** The fields an edit changes: one left out stays as it is, null clears it. */
export interface IssueChanges {
  name?: string
  description?: string | null
  severity?: IssueSeverity | null
  owner?: string | null
  dueDate?: string | null
  externalUrl?: string | null
  attributes?: IssueAttributes | null
}

export interface IssueInput extends IssueChanges {
  classId: string
  name: string
  targetIds?: string[]
}

export interface IssueStatusChange {
  status: IssueStatus
  /** Required with `closed`, and only then; `duplicate` is not set this way. */
  closeReason?: Exclude<IssueCloseReason, 'duplicate'>
  /** Required with `wont_do`. */
  note?: string
}

/** An issue and the revision its caller read. */
export interface IssueRev {
  id: string
  expectedRev: number
}

/** The issues that deleting a model would delete with it. */
export interface IssueModelDeleteCount {
  total: number
  /** Those that are not closed. */
  unfinished: number
}

/** Why an issue request failed: the platform's own refusals, and what kept a request from being answered. */
export type IssueRequestErrorCode =
  | IssueErrorCode
  | 'FORBIDDEN'
  | 'UNAUTHENTICATED'
  | 'GRAPHQL_VALIDATION_FAILED'
  | 'BAD_ANSWER'
  | 'NETWORK'
  | 'UNKNOWN'
