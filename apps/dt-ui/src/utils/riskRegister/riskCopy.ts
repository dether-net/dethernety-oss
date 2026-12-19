/**
 * Every user-visible string of the risk register's surfaces: the Risks page, its matrix and evidence rows, the risk
 * dialog and the Add risk button. Generic wording: no module is named, and evidence a module judges shows only the
 * source it was stored with.
 */
import type { RiskImpact, RiskLikelihood, RiskStatus, RiskTreatment } from '@dethernety/dt-core'
import { RISK_CAPS } from '@dethernety/dt-core/risk-register'

export const LIKELIHOOD_LABELS: Record<RiskLikelihood, string> = {
  RARE: 'Rare',
  POSSIBLE: 'Possible',
  LIKELY: 'Likely',
  ALMOST_CERTAIN: 'Almost certain',
}

export const IMPACT_LABELS: Record<RiskImpact, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
}

export const TREATMENT_LABELS: Record<RiskTreatment, string> = {
  undecided: 'Undecided',
  accept: 'Accept',
  mitigate: 'Mitigate',
  transfer: 'Transfer',
  avoid: 'Avoid',
}

export const STATUS_LABELS: Record<RiskStatus, string> = {
  open: 'Open',
  closed: 'Closed',
}

/** The Ref column's mark for a risk with no reference id. */
const RISK_COPY_NO_REF = '—'

/** A label that never breaks across lines ("Almost certain"): its spaces made no-break. */
const keepWhole = (label: string) => String(label).replace(/ /g, '\u00a0')

export const RISK_COPY = {
  nav: 'Risks',
  unassessedTable: 'Unassessed',
  notAssessed: 'Not assessed',
  riskVsIssue: 'A risk is something that may happen, judged by management. An issue is work to track.',
  ordinalOnly:
    'Likelihood and impact are ordinal judgements made by people: not probabilities, not loss estimates, and not a single risk score.',
  treatmentFoot: (who: string, day: string) => `Treatment decided by ${who} on ${day}`,
  provenance: (createdBy: string, createdDay: string, updatedBy: string, updatedDay: string) =>
    `By ${createdBy} on ${createdDay} · last changed by ${updatedBy} on ${updatedDay}`,

  // Page
  pageTitle: 'Risks',
  filterModel: 'Model',
  filterTreatment: 'Treatment',
  filterStatus: 'Status',
  statusAll: 'All',
  filterOwner: 'Owner',
  filterAll: 'All',
  filterMore: (n: number) => `+${n}`,
  filterRisks: 'Filter the risks',
  noOwner: 'No owner',
  search: 'Search ref, statement, owner, model',
  assessedChip: (n: number) => `Assessed · ${n}`,
  unassessedChip: (n: number) => `Unassessed · ${n}`,
  overdueChip: (n: number) => `Overdue · ${n}`,
  overdueTooltip: 'Review date or treatment due date has passed',
  groupBy: 'Group by',
  groupModel: 'Model',
  groupImpact: 'Impact',
  groupLikelihood: 'Likelihood',
  groupCell: 'Cell',
  groupNone: 'None',
  clearFilters: 'Clear filters',
  refresh: 'Refresh',
  newRisk: 'New risk',
  cellChip: (l: string, i: string) => `Likelihood ${l} · Impact ${i}`,
  /**
   * A likelihood and an impact side by side: the matrix-cell filter's chip and the table's ratings. No-break spaces
   * keep each label whole and the "·" with the likelihood, so a line breaks only after the "·".
   */
  ratingPair: (l: string, i: string) => `${keepWhole(l)}\u00a0· ${keepWhole(i)}`,
  /** The table's mark for the one rating of a pair that is not set. */
  ratingMissing: '—',
  ratingSpoken: (l: string, i: string) => `Likelihood ${l}, impact ${i}`,
  clearCellFilter: (cell: string) => `Clear the matrix cell filter, ${cell}`,
  groupToggle: (collapsed: boolean, name: string) => `${collapsed ? 'Expand' : 'Collapse'} ${name}`,
  colRef: 'Ref',
  colStatement: 'Statement',
  colModel: 'Model',
  colRating: 'Likelihood\u00a0· Impact',
  colTreatment: 'Treatment',
  colOwner: 'Owner',
  colDue: 'Due',
  colEvidence: 'Evidence',
  evidenceLinks: (n: number) => (n === 1 ? '1 link' : `${n} links`),
  evidenceGone: (n: number) => `${n} gone`,
  evidenceDispositioned: (n: number) => `${n} dispositioned`,
  /** Between the evidence count's parts: "2 links · 1 gone". */
  evidenceSeparator: '·',
  noEvidence: 'No evidence',
  /** A closed risk's lock marker beside its ref: its tooltip and hidden text. */
  closedMarker: STATUS_LABELS.closed,
  reviewOverdue: 'review overdue',
  /** Under a treatment due day that has passed. */
  overdue: 'overdue',
  forbidden: "You don't have access to the risk register.",
  loadFailed: "Couldn't load risks.",
  tryAgain: 'Try again',
  empty: 'No risks recorded yet.',
  filteredEmpty: 'No risks match these filters.',
  hiddenByFilters: (n: number) => `${n} hidden by filters.`,
  showAll: 'Show all',
  refreshFailed: "Couldn't refresh; showing earlier results",
  truncated: (limit: number) => `Showing the first ${limit} risks. Choose models to see the rest.`,
  expandRow: (refId: string | null) => (refId ? `Show details of ${refId}` : 'Show details of this risk'),
  collapseRow: (refId: string | null) => (refId ? `Hide details of ${refId}` : 'Hide details of this risk'),
  edit: 'Edit',
  closeRisk: 'Close risk',
  reopen: 'Reopen',
  delete: 'Delete',
  openInModel: 'Open in model',
  openModel: 'Open model',
  openEvidence: (title: string) => `${title}: open in model`,
  unlink: 'Unlink',
  deleteTitle: 'Delete risk?',
  deleteMessage: (refId: string | null) =>
    `Delete ${refId ?? 'this risk'} and its evidence links? The linked elements and exposures stay. There is no undo.`,
  unlinkTitle: 'Remove evidence link?',
  unlinkMessage: 'Remove this evidence link? The element or finding itself stays. There is no undo.',
  reload: 'Reload',
  undo: 'Undo',
  riskClosed: (refId: string | null) => `Risk ${refId ?? RISK_COPY_NO_REF} closed.`,
  riskReopened: (refId: string | null) => `Risk ${refId ?? RISK_COPY_NO_REF} reopened.`,
  riskDeleted: (refId: string | null) => `Risk ${refId ?? RISK_COPY_NO_REF} deleted.`,
  loadingEvidence: 'Loading evidence…',
  evidenceLoadFailed: "Couldn't load the evidence.",
  noRef: RISK_COPY_NO_REF,
  /** The Ref column's words for a risk with no reference id. */
  noRefLabel: 'No ref',

  // Matrix
  matrixTitle: 'Risk matrix',
  matrixAbout: 'How to read the matrix',
  /** The matrix column's collapse button, and the rail's that brings it back. */
  matrixHide: 'Hide the risk matrix',
  matrixShow: 'Show the risk matrix',
  axisLikelihood: 'Likelihood',
  axisImpact: 'Impact',
  countLine: (placed: number, unassessed: number) => `${placed} placed · ${unassessed} unassessed`,
  populationOpen: 'open risks only',
  populationAll: 'closed risks included',
  /** A side cell's visible count; its meaning is in its title and hidden text. */
  sideCount: (n: number) => `+${n}`,
  /** A side cell: risks with one rating, counted beside the grid rather than placed in it. */
  likelihoodOnly: (n: number, l: string) => `${n} ${n === 1 ? 'risk' : 'risks'} rated likelihood ${l}, impact not assessed`,
  impactOnly: (n: number, i: string) => `${n} ${n === 1 ? 'risk' : 'risks'} rated impact ${i}, likelihood not assessed`,
  cellLabel: (n: number, l: string, i: string) => `${n} ${n === 1 ? 'risk' : 'risks'}: likelihood ${l}, impact ${i}`,
  matrixCaption: 'Risks by likelihood (rows) and impact (columns)',

  // Evidence
  evidence: 'Evidence',
  noEvidenceLinked: 'No evidence linked.',
  linkedBy: (who: string, day: string) => `linked by ${who} on ${day}`,
  liveElementPresent: 'in the model',
  liveElementGone: 'no longer in the model',
  liveExposurePresent: 'present',
  liveExposureAffirmed: (by: string, day: string) => `present · affirmed by ${by} on ${day}`,
  liveExposureGone: 'no longer on the element',
  liveDispositioned: (kind: string, by: string, day: string) => `marked ${kind} by ${by} on ${day}`,
  frozenScore: (day: string, score: number) => `Exposure score (CVSS-like) at link, ${day}: ${score}`,
  source: (source: string) => `Source: ${source}`,
  unknownSource: 'Unknown source',
  moduleValue: (key: string, value: string, day: string) => `${key}: ${value} (at link, ${day})`,
  judgedBy: (source: string) => `Judged by ${source}; open it there.`,
  judgedByMissing: (source: string) => `Judged by ${source}, which isn't installed here.`,
  judgedByUnknown: 'Judged by an unknown source.',
  someone: 'someone',
  /** The signed-in user, where a line names who did something. */
  you: 'you',
  /** Another user, by the start of their id. */
  actorShort: (start: string) => `${start}…`,
  unknownDay: 'an unknown day',

  // Dialog
  addTitle: 'Add risk',
  editTitle: 'Edit risk',
  onElement: (element: string) => `On ${element}`,
  onExposure: (exposure: string, element: string) => `On ${exposure} · ${element}`,
  onModel: (name: string) => `On the model ${name}`,
  modeNew: 'New risk',
  modeLink: 'Add to an existing risk',
  fieldModel: 'Model',
  fieldCause: 'Because…',
  fieldEvent: '…may occur',
  fieldImpactText: '…resulting in',
  fieldLikelihood: 'Likelihood',
  fieldImpact: 'Impact',
  details: 'Details',
  fieldOwner: 'Owner',
  fieldReviewBy: 'Review by',
  fieldTreatment: 'Treatment',
  fieldTreatmentPlan: 'Treatment plan',
  fieldTreatmentDue: 'Treatment due',
  fieldNotes: 'Notes',
  fieldRefId: 'Reference id',
  preview: 'Preview',
  fieldTooLong: (cap: number) => `At most ${cap} characters`,
  fieldControlChar: 'Holds a control character',
  fieldNotADate: 'Not a date',
  fieldNotKnown: 'Not a known value',
  ratingHint: 'Your judgement, not a computed value.',
  scoreReference: (score: number) =>
    `Exposure score (CVSS-like): ${score}. For reference only; it does not set the impact.`,
  dispositionFact: (kind: string, by: string, day: string) =>
    `This exposure is marked ${kind} by ${by} on ${day}. That is the exposure's disposition, not this risk's treatment.`,
  linkList: 'Open risks in this model',
  tagOnElement: 'on this element',
  tagAlreadyLinked: 'already linked',
  linkEmpty: 'This model has no open risks yet.',
  loadingRisks: 'Loading risks…',
  linkLoadFailed: "Couldn't load this model's risks.",
  linkLoadForbidden: "You don't have access to this model's risks.",
  modeGroup: 'How to add',
  pickLinkTarget: 'Choose a risk to add to.',
  reloadFailed: "Couldn't read this risk again. Check the connection and try Reload again.",
  fieldStatus: 'Status',
  linkSearch: 'Search',
  cancel: 'Cancel',
  close: 'Close',
  unsavedChanges: 'Unsaved changes',
  save: 'Save',
  addToRisk: 'Add to risk',
  saveNeeds: (fields: string[]) => `Save needs: ${fields.join(', ')}`,
  saveFix: (fields: string[]) => `Fix: ${fields.join(', ')}`,
  nothingChanged: 'Nothing has changed.',
  recorded: (refId: string) => `Risk ${refId} recorded.`,
  recordedNoRef: 'Risk recorded.',
  added: (refId: string | null) => (refId ? `Added to ${refId}.` : 'Added to the risk.'),
  saved: (refId: string | null) => (refId ? `Risk ${refId} saved.` : 'Risk saved.'),
  viewInRisks: 'View in Risks',
  addRisk: 'Add risk',
  addRiskCard: 'Add Risk',
  /** The count on the Add risk button, in words: it is not a quantity to add. */
  addRiskCountElement: (n: number) => `${n} open ${n === 1 ? 'risk' : 'risks'} already on this element`,
  addRiskCountExposure: (n: number) => `${n} open ${n === 1 ? 'risk' : 'risks'} already on this exposure's element`,
  addRiskCountLabel: (detail: string) => `Add risk (${detail})`,
  untitledDataItem: 'Untitled data item',
} as const

/** Why a register write did not happen. */
export type RiskWriteFailure =
  | 'stale'
  | 'gone'
  | 'modelGone'
  | 'refIdCollision'
  | 'anchorGone'
  | 'linkRefused'
  | 'refused'
  | 'forbidden'
  | 'failed'

const ERRORS: Record<RiskWriteFailure | 'unlinkGone', string> = {
  stale: 'This risk was changed elsewhere. Reload shows the latest version; your changes here will be discarded.',
  gone: 'This risk no longer exists.',
  modelGone: 'This model no longer exists.',
  anchorGone: 'The element or exposure is no longer in this model.',
  linkRefused: `This risk can't take this evidence: it may already hold the most evidence a risk can (${RISK_CAPS.evidenceKeys}), or this evidence is already linked to it differently.`,
  refIdCollision: 'Another risk in this model already uses this reference id.',
  refused: 'The platform refused this change. Check the fields and try again.',
  forbidden: "You don't have permission to change this risk.",
  failed: "Couldn't save. Check the connection and try again.",
  unlinkGone: 'That evidence link was already removed.',
}

/** The message for a failed write, by its reason. Never the server's own text. */
export function riskErrorMessage(reason: RiskWriteFailure | 'unlinkGone'): string {
  return ERRORS[reason]
}
