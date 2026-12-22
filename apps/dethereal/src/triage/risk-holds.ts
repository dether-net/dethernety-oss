/**
 * Triage beside the platform's risk register: which groups hold an exposure that is evidence of an open risk, and the
 * hold that keeps `accept-all` from deciding one. Pure: the tool reads the register.
 *
 * - In a review, a group whose proposal is a dispose of any kind but AFFIRMED, or a supersede, is held per row when
 *   one of its exposures is evidence of an open risk: `accept-all` skips it, and the operator decides it by number. A
 *   group that needs the operator's decision is shown, not held: it is never accepted as proposed.
 * - When the register could not be read whole (not checked, a bounded read that left open risks out, or open risks
 *   whose evidence ids were not all kept), every such group is held, since any of them might be: the hold fails closed.
 * - A stale review and a revisit show the risks and hold nothing here: every decision there is the operator's own. A
 *   stale review published to the Triage workspace goes per row for the same groups (`payload.ts`).
 * - The register is read again when the dispositions are committed: a mute or supersede of an exposure that became
 *   evidence of an open risk after the review showed the risks is not written on that yes.
 *
 * The register's text is other people's: every reference is neutral, cut and in double quotes before a line shows it.
 */
import { cutEnd } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { leftOutLine, refList, riskRefOf, RISK_REASON_MAX, RISKS_NAMED, risksNaming, riskStatus, type HeldRisk, type RiskRead, type RiskStatus } from '../analysis/risks.js'
import type { Review, ReviewGroup } from './review.js'
import type { PlannedOperation } from './dispositions.js'

/** At most this many groups one line names; the rest are counted. */
export const GROUPS_NAMED = 20

/** One group whose exposures are evidence of open risks: the first `RISKS_NAMED` risks, the rest counted. */
export interface RiskHold {
  group: number
  /** The group's exposures that are evidence of an open risk */
  exposure_ids: string[]
  risks: Array<{ risk_id: string; ref_id: string; event: string | null }>
  more: number
  /** Held per row: `accept-all` skips the group */
  held: boolean
}

/** The register as a review read it at open. */
export interface ReviewRisks {
  status: RiskStatus
  holds: RiskHold[]
  /** Each group's open risks, for the RISK_ACCEPTED line and the publish marker */
  byGroup: Map<number, HeldRisk[]>
  /** The register was not read whole, so any group may be evidence of an open risk */
  failedClosed: boolean
  /** The lines the operator is shown after open: the register's state when it gave no full read, then the holds */
  lines: string[]
}

/** A proposal the hold stops `accept-all` from taking: a dispose of any kind but AFFIRMED, or a supersede. */
export function holdable(g: ReviewGroup): boolean {
  const p = g.proposal
  return p?.op === 'supersede' || (p?.op === 'dispose' && p.kind !== 'AFFIRMED')
}

/** Why the register was not read whole, in the words of the line that says so; null for a whole read. */
function notWhole(read: RiskRead): string | null {
  if (read.state === 'not_checked') return `could not be checked (${cutEnd(neutral(read.reason), RISK_REASON_MAX)})`
  if (read.left_out.open > 0) return `could not all be read (${read.left_out.open} more open risks were not read)`
  if (read.anchors_dropped > 0) return `could not all be read (${read.anchors_dropped} evidence ids of open risks could not be read)`
  return null
}

/** The line a stale review or a revisit gives for a read that was not whole: nothing is held there. */
function stateLine(read: RiskRead): string | null {
  if (read.state === 'not_checked') return `Risks: not checked (${cutEnd(neutral(read.reason), RISK_REASON_MAX)})`
  if (read.left_out.open > 0) return leftOutLine(read.left_out.open)
  if (read.anchors_dropped > 0) return `Risks: ${read.anchors_dropped} evidence ids of open risks could not be read; the lists may be short`
  return null
}

/** "2 ("DT-1"), 5 ("DT-2", "DT-3")": at most `GROUPS_NAMED` groups, the rest counted. */
function groupList(holds: readonly RiskHold[], byGroup: Map<number, HeldRisk[]>): string {
  const more = holds.length - GROUPS_NAMED
  const named = holds.slice(0, GROUPS_NAMED).map((h) => `${h.group} (${refList(byGroup.get(h.group)!)})`)
  return `${named.join(', ')}${more > 0 ? `, and ${more} more groups` : ''}`
}

/**
 * Read the register's answer against a review just opened: each group's open risks, and in a review the hold, set on
 * the group as `per_row_only`. Changes the review's groups; returns what the answer shows.
 */
export function applyRiskHolds(review: Review, read: RiskRead): ReviewRisks {
  const byGroup = new Map<number, HeldRisk[]>()
  if (read.state === 'read') {
    for (const [n, g] of review.groups) {
      const on = risksNaming(read, g.exposure_ids)
      if (on.length) byGroup.set(n, on)
    }
  }
  const whole = notWhole(read)
  const holds: RiskHold[] = []
  for (const [n, g] of review.groups) {
    const on = byGroup.get(n)
    // A group that needs the operator's decision is never accepted as proposed: it needs no hold.
    const held = review.mode === 'review' && holdable(g) && !g.needs_human && (on !== undefined || whole !== null)
    if (held && !g.per_row_only) review.groups.set(n, { ...g, per_row_only: true })
    if (!on) continue
    holds.push({
      group: n,
      exposure_ids: g.exposure_ids.filter((e) => on.some((r) => r.anchor_ids.includes(e))),
      risks: on.slice(0, RISKS_NAMED).map(riskRefOf),
      more: Math.max(0, on.length - RISKS_NAMED),
      held,
    })
  }
  const lines: string[] = []
  if (review.mode === 'review' && whole !== null) lines.push(`Risks ${whole}: every mute and supersede is held for a decision by number.`)
  else {
    const line = stateLine(read)
    if (line) lines.push(line)
  }
  const held = holds.filter((h) => h.held)
  const shown = holds.filter((h) => !h.held)
  if (held.length) lines.push(`Held per row, evidence of an open risk: ${groupList(held, byGroup)}. Decide each by number (accept, edit or skip) before accept-all or done: accept-all skips these and closes the review.`)
  if (shown.length) lines.push(`${held.length ? 'Also evidence' : 'Evidence'} of an open risk: ${groupList(shown, byGroup)}.`)
  // An open risk on a group's element, not on its exposures: named, never held (the hold is for evidence only).
  const onElement = new Map<number, HeldRisk[]>()
  if (read.state === 'read') {
    for (const [n, g] of review.groups) {
      const keys = new Set(g.exposure_ids.flatMap((e) => {
        const el = review.seen.get(e)?.element_id
        return el ? [`element:${el}`] : []
      }))
      const evidence = new Set((byGroup.get(n) ?? []).map((r) => r.risk_id))
      const risks = read.open.filter((r) => !evidence.has(r.risk_id) && r.evidence_keys.some((k) => keys.has(k)))
      if (risks.length) onElement.set(n, risks)
    }
  }
  if (onElement.size) {
    const groups = [...onElement.keys()].map((group) => ({ group }) as RiskHold)
    lines.push(`Open risk on its element (not held): ${groupList(groups, onElement)}.`)
  }
  return { status: riskStatus(read), holds, byGroup, failedClosed: whole !== null, lines }
}

/**
 * The line an edit to RISK_ACCEPTED adds: on a group that is evidence of open risks, naming them; on any other when the
 * register was not read whole, since it may be. Null otherwise.
 */
export function riskAcceptedLine(risks: ReviewRisks | undefined, group: number, kind: string | undefined): string | null {
  if (kind !== 'RISK_ACCEPTED' || !risks) return null
  const on = risks.byGroup.get(group)
  if (on?.length) return `RISK_ACCEPTED mutes this exposure; it does not set the treatment of ${refList(on)}.`
  return risks.failedClosed ? "Risks could not all be checked: RISK_ACCEPTED mutes this exposure; it does not set any risk's treatment." : null
}

/**
 * The marker a published group's ambiguity carries: the open risks its exposures are evidence of, or, when the register
 * was not read whole and the group goes per row for it, that they could not be checked. Null otherwise.
 */
export function publishMarker(risks: ReviewRisks | undefined, group: number, perRow: boolean): string | null {
  const on = risks?.byGroup.get(group)
  if (on?.length) return `evidence of open risk ${refList(on)}`
  return risks?.failedClosed && perRow ? 'risks could not be checked' : null
}

/** Whether a published stale group goes per row: it is evidence of an open risk, or the register was not read whole. */
export function stalePerRow(risks: ReviewRisks | undefined, group: number): boolean {
  return !!risks && (risks.byGroup.has(group) || risks.failedClosed)
}

/**
 * What a review showed of the register when it was opened: the exposures it named as evidence of an open risk, held
 * or shown, or every exposure when the register was not read whole then (each mute was held, or the operator was told
 * the risks could not be checked).
 */
export type KnownEvidence = { all: true } | { all: false; ids: string[] }

export function knownEvidence(risks: ReviewRisks | undefined): KnownEvidence {
  if (risks?.failedClosed) return { all: true }
  return { all: false, ids: [...new Set((risks?.holds ?? []).flatMap((h) => h.exposure_ids))] }
}

/** A write that mutes the exposure or supersedes it: a dispose or reaffirm of any kind but AFFIRMED, or a supersede. */
function mutesOrSupersedes(o: PlannedOperation): boolean {
  return o.op === 'supersede' || ((o.op === 'dispose' || o.op === 'reaffirm') && o.kind !== 'AFFIRMED')
}

/**
 * The ready mutes and supersedes of exposures that are evidence of an open risk now and were not shown as such when
 * the review was opened: a risk opened or reopened, or evidence linked, since. Null when the register was not read
 * whole now, since any of them may be.
 */
export function newlyEvidence(operations: readonly PlannedOperation[], known: KnownEvidence, read: RiskRead): string[] | null {
  return newlyEvidenceOf(operations.filter((o) => o.status === 'ready' && mutesOrSupersedes(o)).map((o) => o.exposure_id), known, read)
}

/** Of the exposures a write would mute or supersede, those that are evidence of an open risk now and were not shown as such; null when not read whole. */
export function newlyEvidenceOf(exposureIds: readonly string[], known: KnownEvidence, read: RiskRead): string[] | null {
  if (known.all) return []
  if (read.state !== 'read' || read.left_out.open > 0 || read.anchors_dropped > 0) return null
  const shown = new Set(known.ids)
  return [...new Set(exposureIds)].filter((id) => !shown.has(id) && risksNaming(read, id).length > 0)
}
