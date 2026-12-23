/** Builders for issues, links and log entries in the shape the issue service answers. */
import type { IssueDetail, IssueEntry, IssueLink, IssueRecord } from '@dethernety/dt-core'

export const ME = 'user-me'
export const OTHER = 'user-other-0123456789'

export const link = (over: Partial<IssueLink> = {}): IssueLink => ({
  id: `l-${over.targetId ?? 'x-1'}`,
  kind: 'exposure',
  targetId: 'x-1',
  name: 'Open port',
  parentKind: 'component',
  parentId: 'c-1',
  parentName: 'Web server',
  modelIds: ['m-1'],
  linkedBy: ME,
  linkedAt: '2026-12-01T10:00:00.000Z',
  state: 'present',
  dispositionKind: null,
  dispositionedBy: null,
  dispositionedAt: null,
  needsReview: false,
  treatment: null,
  ...over,
})
export const accepted = (targetId: string, over: Partial<IssueLink> = {}): IssueLink =>
  link({
    targetId,
    state: 'dispositioned',
    dispositionKind: 'RISK_ACCEPTED',
    dispositionedBy: OTHER,
    dispositionedAt: '2026-12-02T10:00:00.000Z',
    ...over,
  })

export const issue = (over: Partial<IssueRecord> = {}): IssueRecord => ({
  id: 'i-1',
  name: 'Patch the web server',
  description: null,
  severity: null,
  status: 'open',
  closeReason: null,
  statusNote: null,
  closedBy: null,
  closedAt: null,
  owner: null,
  dueDate: null,
  externalUrl: null,
  attributes: null,
  issueClass: { id: 'cl-vuln', name: 'Vulnerability' },
  models: [{ id: 'm-1', name: 'Shop' }],
  links: [],
  noteCount: 0,
  duplicateOf: null,
  rev: 1,
  createdBy: ME,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedBy: ME,
  updatedAt: '2026-12-10T10:00:00.000Z',
  ...over,
})

export const entry = (over: Partial<IssueEntry> = {}): IssueEntry => ({
  id: 'e-1',
  kind: 'created',
  text: null,
  by: ME,
  at: '2026-12-01T10:00:00.000Z',
  editedAt: null,
  field: null,
  from: null,
  to: null,
  items: [],
  ...over,
})

export const detail = (of: IssueRecord, over: Partial<Omit<IssueDetail, 'issue'>> = {}): IssueDetail => ({
  issue: of,
  entries: [entry()],
  entriesTruncated: false,
  duplicates: [],
  ...over,
})
