/**
 * Every user-visible string of the Issues page (its toolbar, table, expanded rows, dialogs and messages), the issue
 * dialog, the Add issue button, and what the risk detail and the model delete dialog say of issues. A linked exposure that is gone is never called fixed.
 */
import { ISSUE_CAPS } from '@dethernety/dt-core'
import type { IssueCloseReason, IssueLinkKind, IssueSeverity, IssueStatus } from '@dethernety/dt-core'

export const SEVERITY_LABELS: Record<IssueSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

export const STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  on_hold: 'On hold',
  closed: 'Closed',
}

/** When an issue is due, as the side panel and the filter bar name it. */
export const DUE_LABELS = {
  overdue: 'Overdue',
  week: 'Next 7 days',
  month: 'In 8 to 30 days',
  later: 'Later',
  none: 'No date',
} as const

export const CLOSE_REASON_LABELS: Record<IssueCloseReason, string> = {
  fixed: 'Fixed',
  wont_do: "Won't do",
  duplicate: 'Duplicate',
}

/** Each kind of link, for one and for several. */
export const LINK_KIND_LABELS: Record<IssueLinkKind, readonly [one: string, many: string]> = {
  exposure: ['Exposure', 'Exposures'],
  risk: ['Risk', 'Risks'],
  component: ['Component', 'Components'],
  data_flow: ['Data flow', 'Data flows'],
  boundary: ['Boundary', 'Boundaries'],
  data: ['Data item', 'Data items'],
  control: ['Control', 'Controls'],
  countermeasure: ['Countermeasure', 'Countermeasures'],
  analysis: ['Analysis', 'Analyses'],
  model: ['Model', 'Models'],
}

/** A disposition as the links summary counts it: "1 accepted". */
export const DISPOSITION_WORDS: Record<string, string> = {
  NOT_APPLICABLE: 'not applicable',
  FALSE_POSITIVE: 'false positive',
  COMPENSATING_CONTROL: 'compensating control',
  RISK_ACCEPTED: 'accepted',
  WAIVED: 'waived',
}

/** The issue's own fields, as the log names them. */
export const FIELD_LABELS: Record<string, string> = {
  name: 'name',
  description: 'description',
  severity: 'severity',
  owner: 'owner',
  dueDate: 'due date',
  externalUrl: 'external link',
  attributes: 'class fields',
}

/** A label that never breaks across lines ("Won't do"): its spaces made no-break. */
const keepWhole = (label: string) => label.replace(/ /g, '\u00a0')
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
/** The most characters of an issue's name a message shows. */
const NAME_SHOWN = 60
/** An issue's name in quotes, a long one cut short. */
const quoted = (name: string) => {
  const characters = [...name]
  return `"${characters.length > NAME_SHOWN ? `${characters.slice(0, NAME_SHOWN - 1).join('').trimEnd()}…` : name}"`
}
const NO_WAY_BACK = 'There is no undo. Reopening later does not take the added links back.'

export const ISSUE_COPY = {
  // Page
  pageTitle: 'Issues',
  search: 'Search text, fields, links, owner',
  filterStatus: 'Status',
  statusUnfinished: 'Unfinished',
  statusClosed: STATUS_LABELS.closed,
  statusAll: 'All',
  groupBy: 'Group by',
  groupNone: 'None',
  groupSeverity: 'Severity',
  groupModel: 'Model',
  groupClass: 'Class',
  filterIssues: 'Filter the issues',
  filterModel: 'Model',
  filterClass: 'Class',
  filterSeverity: 'Severity',
  filterOwner: 'Owner',
  severityCount: (label: string, n: number) => `${label} · ${n}`,
  overdueChip: (n: number) => `Overdue · ${n}`,
  overdueTooltip: 'The due date has passed',
  noLiveExposureChip: (n: number) => `No live exposure · ${n}`,
  noLiveExposureTooltip:
    'Every linked exposure is gone or settled by a disposition. Check before closing: gone does not mean fixed.',
  clearFilters: 'Clear filters',
  showAll: 'Show all',
  refresh: 'Refresh',
  newIssue: 'New issue',
  noOwner: 'No owner',
  noModel: 'No model',
  severalModels: 'Several models',
  modelCount: (n: number) => `${n} models`,
  notRated: 'Not rated',
  forbidden: "You don't have access to issues.",
  loadFailed: "Couldn't load issues.",
  tryAgain: 'Try again',
  empty: 'No issues yet.',
  issueVsRisk: 'An issue is work to track. A risk is something that may happen, judged by management.',
  noneUnfinished: 'No unfinished issues.',
  filteredEmpty: 'No issues match these filters.',
  hiddenByFilters: (n: number) => `${n} hidden by filters.`,
  refreshFailed: "Couldn't refresh; showing earlier results",
  truncated: (n: number) => `Only ${n} issues are listed; there are more. Search and filters cover only the listed ones.`,

  /** A filter the side panel set and the bar has no select for: "Status: Open, On hold". */
  panelFilter: (name: string, values: readonly string[]) => `${name}: ${values.join(', ')}`,
  panelFilterTooltip: 'Remove this filter',

  /** What each pager of an expanded issue is for. */
  linkedPages: 'Linked pages',
  logPages: 'Log pages',

  // Side panel
  spreadTitle: 'Issue counts',
  spreadShow: 'Show the issue counts',
  spreadHide: 'Hide the issue counts',
  spreadBy: 'Count the issues by',
  spreadRow: (label: string, n: number) => `${label}: ${plural(n, 'issue', 'issues')}`,
  spreadDueNote: 'Unfinished issues only.',
  spreadModelNote: 'An issue in several models counts in each.',

  // Table
  colIssue: 'Issue',
  colSeverity: 'Severity',
  colModel: 'Model',
  colStatus: 'Status',
  colOwner: 'Owner',
  colDue: 'Due',
  colLinks: 'Links',
  select: (name: string) => `Select ${name}`,
  groupToggle: (collapsed: boolean, name: string) => `${collapsed ? 'Expand' : 'Collapse'} ${name}`,
  changed: (ago: string) => `changed ${ago}`,
  /** "Closed · Won't do": breaks only after the "·". */
  closedStatus: (reason: string) => `${STATUS_LABELS.closed}\u00a0· ${keepWhole(reason)}`,
  overdue: 'overdue',
  noLinks: 'No links',
  showingRows: (n: number, of: number) => `Showing ${n} of ${of}`,
  showMore: 'Show more',

  // Ticked rows
  selection: 'Selected issues',
  selected: (n: number) => `${n} selected`,
  closeAsFixed: 'Close as fixed',
  closeAsDuplicates: 'Close as duplicates…',
  clearSelection: 'Clear selection',

  // Expanded row
  closedLine: (how: string, by: string, day: string) => `Closed ${how} by ${by} on ${day}`,
  asFixed: 'as fixed',
  asWontDo: "as won't do",
  asDuplicate: 'as a duplicate',
  duplicateOf: 'Duplicate of',
  hasDuplicates: 'Closed as duplicates of this one:',
  onHoldLine: (by: string, day: string) => `Put on hold by ${by} on ${day}`,
  onHold: STATUS_LABELS.on_hold,
  deletedIssue: (name: string) => `${name} (deleted)`,
  fieldModel: 'Model',
  fieldModels: 'Models',
  fieldOwner: 'Owner',
  fieldDue: 'Due',
  fieldExternalUrl: 'External link',
  yes: 'Yes',
  no: 'No',
  provenance: (createdBy: string, createdDay: string, updatedBy: string, updatedDay: string) =>
    `By ${createdBy} on ${createdDay} · last changed by ${updatedBy} on ${updatedDay}`,
  edit: 'Edit',
  start: 'Start',
  hold: 'Put on hold…',
  backToOpen: 'Back to open',
  reopen: 'Reopen',
  closeAs: 'Close as',
  closeFixed: 'Fixed',
  closeWontDo: "Won't do…",
  closeDuplicate: 'Duplicate of…',
  delete: 'Delete',
  holdLabel: 'Why is it on hold? (optional)',
  holdConfirm: 'Put on hold',
  wontDoLabel: "Why won't it be done?",
  wontDoHint: 'This does not accept the risk. Record that on the exposure or the risk.',
  wontDoConfirm: "Close as won't do",
  cancel: 'Cancel',
  save: 'Save',
  needsReason: 'Give a reason first.',
  needsText: 'Write something first.',
  tooLong: (cap: number) => `At most ${cap} characters.`,
  controlChar: 'Holds a hidden control character. Remove it first.',

  // Linked band
  linked: 'Linked',
  noneLinked: 'Nothing linked yet.',
  linkOn: (kind: string, parent: string) => `${kind} on ${parent}`,
  linkOf: (kind: string, parent: string) => `${kind} of ${parent}`,
  linkedBy: (who: string, day: string) => `linked by ${who} on ${day}`,
  statePresent: 'Present',
  stateAffirmed: (by: string, day: string) => `Present · affirmed by ${by} on ${day}`,
  stateSuperseded: "Superseded by a user's copy",
  dispositioned: 'Dispositioned',
  stateDispositioned: (kind: string, by: string, day: string) => `${kind} · by ${by} on ${day}`,
  needsReview: 'needs review',
  needReview: 'need review',
  stateGone: 'Gone',
  stateExposureGone: 'Gone. That does not mean it is fixed.',
  stateRisk: (status: string, treatment: string) => `${status} · ${treatment}`,
  openInModel: 'Open in model',
  openModel: 'Open model',
  openResults: 'Open results',
  openInRisks: 'Open in Risks',
  openLabel: (action: string, name: string) => `${action}: ${name}`,
  unlink: 'Unlink',
  unlinkLabel: (name: string) => `Unlink ${name}`,
  linkModel: 'Link a model…',
  linkModelField: 'Model to link',
  link: 'Link',
  loadingModels: 'Loading models…',
  modelsFailed: "Couldn't load the models.",
  noModelsToLink: 'No other model to link.',

  // Log band
  log: 'Log',
  addNote: 'Add a note',
  editNote: 'Edit note',
  editNoteLabel: (day: string) => `Edit your note of ${day}`,
  deleteNoteLabel: (day: string) => `Delete your note of ${day}`,
  edited: 'edited',
  loadingLog: 'Loading the log…',
  logFailed: "Couldn't load the log.",
  logTruncated: (n: number) => `Showing the newest ${n} entries; there are more.`,
  logCreated: 'Issue created',
  logStatus: (from: string, to: string) => `Status: ${from} → ${to}`,
  logChanged: (field: string, from: string, to: string) => `${field}: ${from} → ${to}`,
  logEdited: (fields: string) => `Changed: ${fields}`,
  logLinked: (names: string) => `Linked ${names}`,
  logUnlinked: (names: string) => `Unlinked ${names}`,
  logDuplicates: (names: string) => `Closed as duplicates of this one: ${names}`,
  logDuplicateOf: (name: string) => `Duplicate of ${name}`,
  more: (n: number) => `and ${n} more`,
  notSet: 'none',

  // Dialogs
  deleteTitle: 'Delete issue?',
  deleteMessage: (name: string) => `Delete "${name}" with its links and its log? What it links to stays. There is no undo.`,
  unlinkTitle: 'Remove link?',
  unlinkMessage: (name: string) => `Remove the link to "${name}"? The issue's log keeps its name.`,
  deleteNoteTitle: 'Delete note?',
  deleteNoteMessage: 'Delete your note? There is no undo.',
  duplicatesTitle: 'Close as duplicates',
  duplicateTitle: 'Close as a duplicate',
  duplicatesQuestion: 'Which issue stays?',
  duplicateQuestion: (name: string) => `Which issue is "${name}" a duplicate of?`,
  duplicatesSearch: 'Search issues',
  duplicatesNoMatch: 'No issue matches.',
  duplicatesMore: (n: number) => `${n} more. Search to find them.`,
  alreadyDuplicate: 'It is closed as a duplicate, so it cannot stay.',
  survivorClosed: 'The issue you chose is closed. It stays closed.',
  /** What closing does to the issues that do not stay. */
  duplicatesEffect: (n: number) =>
    n === 1
      ? `The other one is closed as a duplicate. Its links are added to the one that stays; its log and fields stay with it. ${NO_WAY_BACK}`
      : `The other ${n} are closed as duplicates. Their links are added to the one that stays; their log and fields stay with them. ${NO_WAY_BACK}`,
  duplicateEffect: (name: string) =>
    `"${name}" is closed as a duplicate. Its links are added to the one that stays; its log and fields stay with it. ${NO_WAY_BACK}`,
  duplicatesPick: 'Choose the issue that stays.',
  duplicatesLimit: (max: number) => `Select 2 to ${max + 1} issues to close as duplicates.`,
  close: 'Close',

  // Messages: they name the issue when there is one only
  undo: 'Undo',
  started: (name: string) => `${quoted(name)} started.`,
  held: (name: string) => `${quoted(name)} put on hold.`,
  backOpen: (name: string) => `${quoted(name)} is open again.`,
  reopened: (name: string) => `${quoted(name)} reopened.`,
  undone: 'Undone.',
  partlyUndone: (done: number, all: number) => `${done} of ${all} undone.`,
  closedFixed: (names: readonly string[]) =>
    names.length === 1 ? `${quoted(names[0]!)} closed as fixed.` : `${names.length} issues closed as fixed.`,
  closedWontDo: (name: string) => `${quoted(name)} closed as won't do.`,
  /** For the issues that left the list with a note typed but not added. */
  notesKept: (n: number) =>
    n === 1 ? 'Your note was not added; it is kept with the issue.' : 'Your notes were not added; they are kept with the issues.',
  stillLive: (n: number) => plural(n, 'linked exposure is still live.', 'linked exposures are still live.'),
  notClosed: (n: number) => plural(n, "issue couldn't be closed:", "issues couldn't be closed:"),
  closedDuplicates: (names: readonly string[], survivor: string) =>
    names.length === 1
      ? `${quoted(names[0]!)} closed as a duplicate of ${quoted(survivor)}.`
      : `${names.length} issues closed as duplicates of ${quoted(survivor)}.`,
  deleted: (name: string) => `${quoted(name)} deleted.`,
  issueGone: 'That issue no longer exists.',
  issueLoadFailed: "Couldn't load that issue. Check the connection and try again.",
  filtersChanged: 'Filters changed to show this issue.',
  unknownDay: 'an unknown day',

  // Issue dialog
  addIssue: 'Add issue',
  addIssueCountLabel: (detail: string) => `Add issue (${detail})`,
  /** `place` is what the issue is raised on: an element, a model or a risk. */
  onPlaceCount: (n: number, place: string) => `${plural(n, 'unfinished issue', 'unfinished issues')} already on this ${place}`,
  onExposureCount: (n: number) => `${plural(n, 'unfinished issue', 'unfinished issues')} already on this exposure's element`,
  newTitle: 'New issue',
  editTitle: 'Edit issue',
  addTitle: 'Add issue',
  unsavedChanges: 'Unsaved changes',
  modeGroup: 'How to add',
  modeNew: 'New issue',
  modeLink: 'Add to existing',
  /** "Weak TLS on Web server": the name an issue raised on a finding starts with. */
  findingOn: (finding: string, element: string) => `${finding} on ${element}`,
  linksTo: 'Links to',
  lookingUp: 'Looking up what to link…',
  lookupFailed: "Couldn't look up what to link.",
  elementInstead: 'The finding is not in the model, so its element is linked instead.',
  nothingFound: 'Nothing to link was found.',
  noLink: 'The issue will have no link.',
  findingHasIssue: (name: string) => `This finding already has an unfinished issue: ${quoted(name)}.`,
  findingHasIssues: (n: number) => `This finding already has ${n} unfinished issues.`,
  existingFailed: "Couldn't check for existing issues.",
  score: (score: number) => `Exposure score (CVSS-like): ${score}. For reference only; it does not set the severity.`,
  modelOptional: 'Model (optional)',
  fieldClass: 'Class',
  fieldName: 'Name',
  fieldSeverity: 'Severity',
  fieldDescription: 'Description',
  fieldDetails: 'Details',
  classFields: 'Class fields',
  loadingClasses: 'Loading classes…',
  classesFailed: "Couldn't load the issue classes.",
  noClasses: 'No module provides an issue class.',
  classFixed: 'The class is set when the issue is made.',
  classGone: 'This class no longer exists. The values of its fields stay as they are.',
  classFieldsBroken: "This class's own fields couldn't be loaded.",
  unusedValues: (labels: readonly string[]) =>
    `Will not be saved, because this class has no such field: ${labels.join(', ')}. Choose the earlier class to get it back.`,
  uneditableFields: (labels: readonly string[]) => `Can't be edited here: ${labels.join(', ')}.`,
  noLongerAccepted: (label: string) =>
    `${label}: the stored value is no longer accepted by this class. You can save without changing it.`,
  recommended: 'Recommended.',
  notAChoice: 'Not one of the choices',
  tooMuchText: (cap: number) => `The class fields hold too much text: at most ${cap} characters in all.`,
  notADate: 'Not a date',
  notAnAddress: 'Start with http:// or https://, without a user name or password',
  create: 'Create',
  addToIssue: 'Add to issue',
  needs: (action: string, fields: readonly string[]) => `${action} needs: ${fields.join(', ')}`,
  fix: (fields: readonly string[]) => `Fix: ${fields.join(', ')}`,
  nothingChanged: 'Nothing has changed.',
  andClose: (action: string) => `${action} & Close`,
  linkList: 'Unfinished issues',
  loadingIssues: 'Loading issues…',
  noUnfinished: 'No unfinished issues yet.',
  noMatch: 'No issue matches.',
  moreIssues: (n: number) => `${n} more. Search to find them.`,
  tagOnPlace: (place: string) => `on this ${place}`,
  alreadyLinked: (target: string) => `Already linked to ${target}`,
  pickIssue: 'Choose an issue to add to.',
  loadingIssue: 'Loading the issue…',
  staleForm: 'Someone else changed this issue. Reload to get the latest version; your changes are kept.',
  createForbidden: "You don't have permission to create issues.",
  modelGone: 'The chosen model no longer exists. Choose another one or leave it empty.',
  reload: 'Reload',
  reloadFailed: "Couldn't read this issue again. Check the connection and try Reload again.",
  reloaded: 'Latest version loaded. Your changes are kept.',
  changedByBoth: (fields: readonly string[]) => `Someone else also changed: ${fields.join(', ')}. Saving replaces their change with yours.`,
  created: (name: string) => `${quoted(name)} created.`,
  added: (name: string) => `Added to ${quoted(name)}.`,
  saved: (name: string) => `${quoted(name)} saved.`,
  viewInIssues: 'View in Issues',

  // Model delete dialog
  modelDeleteCounting: 'Counting the issues this deletes…',
  modelDeleteNotCounted: "Couldn't count the issues this deletes. Issues that belong to no other model go with it.",
  modelDeletes: (total: number, unfinished: number) => {
    if (total === 0) return 'This deletes no issues.'
    const some = unfinished === 0 ? '' : total === 1 ? ', and it is unfinished' : `, ${unfinished} of them unfinished`
    return `This also deletes ${plural(total, 'issue that belongs', 'issues that belong')} to no other model${some}. Issues that also belong to another model stay.`
  },

  // Risk detail
  riskIssues: 'Issues',
  noRiskIssues: 'No issues linked to this risk.',
} as const

/** Why an issue write did not happen. */
export type IssueWriteFailure =
  | 'stale'
  | 'gone'
  | 'noteGone'
  | 'linkGone'
  | 'targetGone'
  | 'linksFull'
  | 'noteRefused'
  | 'duplicateRefused'
  | 'classGone'
  | 'refused'
  | 'forbidden'
  | 'busy'
  | 'failed'

const ERRORS: Record<IssueWriteFailure, string> = {
  stale: 'Someone else changed this issue. Check the latest version and try again.',
  gone: 'This issue no longer exists.',
  noteGone: 'That note no longer exists.',
  linkGone: 'That link was already removed.',
  targetGone: 'That no longer exists, so it cannot be linked.',
  linksFull: `An issue holds at most ${ISSUE_CAPS.links} links. Unlink something first.`,
  noteRefused: `The note was not saved. An issue holds at most ${ISSUE_CAPS.notes} notes.`,
  duplicateRefused: `These can't be closed as duplicates. The issue that stays may itself be a duplicate, or it would hold more than ${ISSUE_CAPS.links} links.`,
  classGone: 'That class no longer exists. Choose another one.',
  refused: 'The platform refused this change. Check it and try again.',
  forbidden: "You don't have permission to change this issue.",
  busy: 'An earlier change to this issue is still being saved. Try again in a moment.',
  failed: "Couldn't save. Check the connection and try again.",
}

/** The message for a failed write, by its reason. Never the server's own text. */
export const issueErrorMessage = (reason: IssueWriteFailure): string => ERRORS[reason]
