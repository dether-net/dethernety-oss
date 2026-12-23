/**
 * The issue service's contract: the vocabularies, caps and error codes the platform enforces, and the one rule that
 * decides whether a linked exposure still asks for work.
 *
 * Pure: this file imports nothing. It is held twice, in dt-core for clients (ESM-only) and in dt-ws for the platform
 * (CommonJS), and the two must be equal byte for byte; a dt-ws test compares them.
 */

export const ISSUE_STATUSES = ['open', 'in_progress', 'on_hold', 'closed'] as const;
/** Why an issue is closed. 'duplicate' is never set on its own: it comes with the issue this one duplicates. */
export const ISSUE_CLOSE_REASONS = ['fixed', 'wont_do', 'duplicate'] as const;
/** Most severe first. An issue may have none. */
export const ISSUE_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export const ISSUE_LINK_KINDS = [
  'exposure',
  'risk',
  'component',
  'data_flow',
  'boundary',
  'data',
  'control',
  'countermeasure',
  'analysis',
  'model',
] as const;
/** What a link points at now: 'open' and 'closed' are a risk's, 'superseded' and 'dispositioned' an exposure's. */
export const ISSUE_LINK_STATES = ['present', 'superseded', 'dispositioned', 'open', 'closed', 'gone'] as const;
/** What an entry of an issue's log records. Only a 'note' is written by hand. */
export const ISSUE_ENTRY_KINDS = ['note', 'created', 'status', 'changed', 'edited', 'linked', 'unlinked', 'duplicates'] as const;

export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export type IssueCloseReason = (typeof ISSUE_CLOSE_REASONS)[number];
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];
export type IssueLinkKind = (typeof ISSUE_LINK_KINDS)[number];
export type IssueLinkState = (typeof ISSUE_LINK_STATES)[number];
export type IssueEntryKind = (typeof ISSUE_ENTRY_KINDS)[number];

/** Length caps in characters, and counts. */
export const ISSUE_CAPS = {
  name: 200,
  description: 2000,
  statusNote: 1000,
  owner: 200,
  externalUrl: 2000,
  /** The class's own fields, as one JSON text. */
  attributes: 8000,
  note: 4000,
  /** A name a link or the log remembers. */
  linkName: 200,
  /** Notes one issue holds. */
  notes: 500,
  /** Links one issue holds, and target ids one request takes. */
  links: 256,
  /** Issues one request closes as duplicates. */
  duplicates: 50,
  /** Log entries one read returns. */
  entries: 1000,
  /** Issues one list returns. */
  issues: 2000,
  /** Links one list returns, over all its issues. */
  listLinks: 50_000,
} as const;

/** The `extensions.code` of every refusal the issue service raises. Clients match the code; the message is for people. */
export const ISSUE_ERROR_CODES = {
  inputInvalid: 'ISSUE_INPUT_INVALID',
  classNotFound: 'ISSUE_CLASS_NOT_FOUND',
  targetNotFound: 'ISSUE_TARGET_NOT_FOUND',
  duplicateInvalid: 'ISSUE_DUPLICATE_INVALID',
} as const;
export type IssueErrorCode = (typeof ISSUE_ERROR_CODES)[keyof typeof ISSUE_ERROR_CODES];

/** The dispositions that answer an exposure, so a link to it asks for no more work while they are not outdated. */
export const ISSUE_SETTLING_DISPOSITIONS = ['NOT_APPLICABLE', 'FALSE_POSITIVE', 'COMPENSATING_CONTROL', 'RISK_ACCEPTED'] as const;

/**
 * Whether a linked exposure is settled: it is gone, or a disposition that is not outdated answers it. A present
 * exposure (affirmed or not), a superseded one and one whose disposition needs review are not settled, and a link of
 * another kind never is. Settled does not mean fixed.
 */
export function isExposureLinkSettled(link: {
  kind: string;
  state: string;
  dispositionKind?: string | null;
  needsReview: boolean;
}): boolean {
  if (link.kind !== 'exposure') return false;
  if (link.state === 'gone') return true;
  return (
    link.state === 'dispositioned' &&
    !link.needsReview &&
    (ISSUE_SETTLING_DISPOSITIONS as readonly string[]).includes(link.dispositionKind ?? '')
  );
}
