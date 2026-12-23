/** An issue's links: the table's summary, and each link's lines and destination in the expanded row. */
import { ISSUE_LINK_KINDS, isExposureLinkSettled } from '@dethernety/dt-core'
import type { DispositionKind, IssueLink, IssueLinkKind, IssueRecord, RiskTreatment } from '@dethernety/dt-core'
import type { LocationQueryRaw } from 'vue-router'
import { dispositionKindLabel } from '@/composables/useFindingDisposition'
import { actorLabel, actorsTitle } from '@/utils/riskRegister/riskActor'
import { STATUS_LABELS as RISK_STATUS_LABELS, TREATMENT_LABELS } from '@/utils/riskRegister/riskCopy'
import { DISPOSITION_WORDS, ISSUE_COPY, LINK_KIND_LABELS } from './issueCopy'

/** A link's state in a word or two for the summary; null when there is nothing to say about it. */
function stateWord(link: IssueLink): string | null {
  // A judgement that is outdated says so, whatever it was.
  if (link.needsReview && link.state !== 'gone') return ISSUE_COPY.needsReview
  switch (link.state) {
    case 'gone':
    case 'superseded':
    case 'open':
    case 'closed':
      return link.state
    case 'dispositioned':
      return DISPOSITION_WORDS[link.dispositionKind ?? ''] ?? 'dispositioned'
    default:
      return null
  }
}

/** A link to look at: its judgement needs review, or it is an exposure still live though the issue is closed. */
const needsAttention = (issue: Pick<IssueRecord, 'status'>, link: IssueLink): boolean =>
  link.needsReview || (issue.status === 'closed' && link.kind === 'exposure' && !isExposureLinkSettled(link))

/** An issue's links in the order they are listed, those to look at first. */
export const orderedLinks = (issue: Pick<IssueRecord, 'status' | 'links'>): IssueLink[] => [
  ...issue.links.filter((l) => needsAttention(issue, l)),
  ...issue.links.filter((l) => !needsAttention(issue, l)),
]

/** The links by kind, each part with its reasons: "3 exposures (1 gone, 1 accepted)", "1 risk (open)". */
export function linksSummary(links: readonly IssueLink[]): string[] {
  return ISSUE_LINK_KINDS.flatMap((kind) => {
    const ofKind = links.filter((l) => l.kind === kind)
    if (ofKind.length === 0) return []
    const words = new Map<string, number>()
    for (const link of ofKind) {
      const word = stateWord(link)
      if (word) words.set(word, (words.get(word) ?? 0) + 1)
    }
    const count = `${ofKind.length} ${LINK_KIND_LABELS[kind][ofKind.length === 1 ? 0 : 1].toLowerCase()}`
    if (words.size === 0) return [count]
    // One word for all of them needs no count of its own.
    const reasons = [...words].map(([word, n]) => {
      const said = word === ISSUE_COPY.needsReview && n > 1 ? ISSUE_COPY.needReview : word
      return n === ofKind.length ? said : `${n} ${said}`
    })
    return [`${count} (${reasons.join(', ')})`]
  })
}

export interface LinkDestination {
  /** What the button says. */
  action: string
  to: { path: string; query: LocationQueryRaw }
}

const ELEMENT_KINDS: readonly IssueLinkKind[] = ['component', 'data_flow', 'boundary', 'data']

/** Where a link opens; null for a target that is gone or has no page of its own. */
export function linkDestination(link: IssueLink): LinkDestination | null {
  if (link.state === 'gone') return null
  if (link.kind === 'analysis') {
    return { action: ISSUE_COPY.openResults, to: { path: '/analysisresults', query: { id: link.targetId } } }
  }
  if (link.kind === 'model') return { action: ISSUE_COPY.openModel, to: { path: '/dataflow', query: { id: link.targetId } } }
  const [model] = link.modelIds
  if (!model) return null
  if (link.kind === 'risk') return { action: ISSUE_COPY.openInRisks, to: { path: '/risks', query: { model, risk: link.targetId } } }
  if (ELEMENT_KINDS.includes(link.kind)) {
    return { action: ISSUE_COPY.openInModel, to: { path: '/dataflow', query: { id: model, element: link.targetId } } }
  }
  if (link.kind === 'exposure') {
    const onElement = link.parentId && link.parentKind !== 'model' ? { element: link.parentId, tab: 'exposures' } : {}
    return { action: ISSUE_COPY.openInModel, to: { path: '/dataflow', query: { id: model, ...onElement } } }
  }
  return null
}

export interface LinkViewContext {
  /** Formats an ISO stamp as a day. */
  day: (iso: string | null | undefined) => string
  /** The signed-in user's id: the lines name them "you". */
  me: string | null
}

export interface LinkView {
  /** What it is, and what it hangs off. */
  kindLine: string
  stateLine: string
  provenance: string
  /** The whole ids of the people the lines name by the start of theirs. */
  title: string | undefined
  destination: LinkDestination | null
}

function stateLine(link: IssueLink, by: string, on: string): string {
  switch (link.state) {
    case 'gone':
      return link.kind === 'exposure' ? ISSUE_COPY.stateExposureGone : ISSUE_COPY.stateGone
    case 'superseded':
      return ISSUE_COPY.stateSuperseded
    case 'dispositioned': {
      const kind = dispositionKindLabel(link.dispositionKind as DispositionKind | null) || ISSUE_COPY.dispositioned
      return ISSUE_COPY.stateDispositioned(kind, by, on)
    }
    case 'open':
    case 'closed': {
      const treatment = link.treatment ?? 'undecided'
      return ISSUE_COPY.stateRisk(RISK_STATUS_LABELS[link.state], TREATMENT_LABELS[treatment as RiskTreatment] ?? treatment)
    }
    default:
      return link.dispositionKind === 'AFFIRMED' ? ISSUE_COPY.stateAffirmed(by, on) : ISSUE_COPY.statePresent
  }
}

export function linkView(link: IssueLink, ctx: LinkViewContext): LinkView {
  const linker = actorLabel(link.linkedBy, ctx.me)
  const judge = actorLabel(link.dispositionedBy, ctx.me)
  const kind = LINK_KIND_LABELS[link.kind][0]
  const parentLine = link.kind === 'countermeasure' ? ISSUE_COPY.linkOf : ISSUE_COPY.linkOn
  const state = stateLine(link, judge.text, link.dispositionedAt ? ctx.day(link.dispositionedAt) : ISSUE_COPY.unknownDay)
  return {
    kindLine: link.parentName ? parentLine(kind, link.parentName) : kind,
    stateLine: link.needsReview ? `${state} · ${ISSUE_COPY.needsReview}` : state,
    provenance: ISSUE_COPY.linkedBy(linker.text, ctx.day(link.linkedAt)),
    title: actorsTitle(linker, judge) ?? undefined,
    destination: linkDestination(link),
  }
}
