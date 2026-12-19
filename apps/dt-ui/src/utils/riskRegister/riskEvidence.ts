/**
 * Evidence rows as the Risks page shows them. Evidence the platform judges (keys `element:` and `exposure:`) shows its
 * live state; evidence a module judges shows the values stored when it was linked, its source, and where it is judged.
 * Nothing here ever suggests closing a risk.
 */
import type { RiskEvidenceRow, RiskFields, RiskRow } from '@dethernety/dt-core'
import { RISK_EVIDENCE_PLATFORM_FIELDS, RISK_PLATFORM_SOURCE } from '@dethernety/dt-core/risk-register'
import { actorLabel, actorsTitle } from './riskActor'
import { RISK_COPY } from './riskCopy'

export const nativeElementKey = (elementId: string): string => `element:${elementId}`
export const nativeExposureKey = (elementId: string, exposureId: string): string => `exposure:${elementId}:${exposureId}`

/** The element a native key names (for an exposure, the element it hangs off), or null for any other key. */
export function nativeKeyElementId(key: string): string | null {
  if (key.startsWith('element:')) return key.slice('element:'.length) || null
  if (key.startsWith('exposure:')) {
    const parts = key.slice('exposure:'.length).split(':')
    return parts.length === 2 && parts[0] ? parts[0] : null
  }
  return null
}

/** Evidence the platform judges itself. */
export const isNativeEvidence = (row: Pick<RiskEvidenceRow, 'source' | 'kind'>): boolean =>
  row.source === RISK_PLATFORM_SOURCE && (row.kind === 'element' || row.kind === 'exposure')

const PLATFORM_FIELDS = new Set<string>(RISK_EVIDENCE_PLATFORM_FIELDS)

const readableKey = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A module's values on an evidence row: every key outside the platform's own fields, with a readable name. */
export function moduleValues(row: RiskEvidenceRow): { key: string; label: string; value: string }[] {
  return Object.keys(row)
    .filter((key) => !PLATFORM_FIELDS.has(key))
    .sort()
    .map((key) => {
      const value = row[key]
      return { key, label: readableKey(key), value: value === null || value === undefined ? '—' : String(value) }
    })
}

/**
 * The element an evidence row opens in the model, with the tab to open: only evidence the platform judges, on an
 * element other than the model itself, and only while it is still there. Null for any other row.
 */
export function evidenceElementLink(
  row: Pick<RiskEvidenceRow, 'source' | 'kind' | 'evidenceKey' | 'live'>,
  modelId?: string,
): { elementId: string; tab: 'general' | 'exposures' } | null {
  if (!isNativeEvidence(row) || row.live?.state === 'gone') return null
  const elementId = nativeKeyElementId(row.evidenceKey)
  if (!elementId || elementId === modelId) return null
  return { elementId, tab: row.kind === 'exposure' ? 'exposures' : 'general' }
}

export interface EvidenceViewContext {
  /** Formats an ISO stamp as a day. */
  day: (iso: string | null | undefined) => string
  /** A disposition kind's label. */
  kindLabel: (kind: string) => string
  /** The names of the installed modules, or null when they are not known. */
  installedModules: ReadonlySet<string> | null
  /** The signed-in user's id: the lines name them "you". */
  me?: string | null
}

export interface EvidenceView {
  key: string
  native: boolean
  title: string
  provenance: string
  /** The whole id of whoever the provenance names by the start of it; null when it names nobody that way. */
  provenanceTitle: string | null
  /** Native rows: the live state, when the platform sent it. */
  liveLine: string | null
  /** The whole id of whoever the live line names by the start of it. */
  liveTitle: string | null
  /** Native exposure rows: the score frozen at link. */
  scoreLine: string | null
  /** Module rows. */
  sourceLine: string | null
  values: string[]
  judgedLine: string | null
  /** The element the title opens in the model, and the tab it opens (see `evidenceElementLink`); null: the title opens nothing. */
  elementId: string | null
  tab: 'general' | 'exposures' | null
}

export function evidenceView(row: RiskEvidenceRow, ctx: EvidenceViewContext, modelId?: string): EvidenceView {
  const native = isNativeEvidence(row)
  const linkedDay = row.linkedAt ? ctx.day(row.linkedAt) : RISK_COPY.unknownDay
  const linker = actorLabel(row.linkedBy, ctx.me)
  const view: EvidenceView = {
    key: row.evidenceKey,
    native,
    title: row.evidenceSentence || row.label || row.evidenceKey,
    provenance: RISK_COPY.linkedBy(linker.text, linkedDay),
    provenanceTitle: actorsTitle(linker),
    liveLine: null,
    liveTitle: null,
    scoreLine: null,
    sourceLine: null,
    values: [],
    judgedLine: null,
    elementId: null,
    tab: null,
  }
  if (native) {
    const live = row.live
    if (live) {
      const d = live.disposition
      const by = actorLabel(d?.by, ctx.me)
      if (row.kind === 'element') {
        view.liveLine = live.state === 'gone' ? RISK_COPY.liveElementGone : RISK_COPY.liveElementPresent
      } else if (live.state === 'gone') {
        view.liveLine = RISK_COPY.liveExposureGone
      } else if (live.state === 'dispositioned' && d) {
        view.liveLine = RISK_COPY.liveDispositioned(ctx.kindLabel(d.kind) || d.kind, by.text, d.at ? ctx.day(d.at) : RISK_COPY.unknownDay)
        view.liveTitle = actorsTitle(by)
      } else if (d && d.kind === 'AFFIRMED') {
        view.liveLine = RISK_COPY.liveExposureAffirmed(by.text, d.at ? ctx.day(d.at) : RISK_COPY.unknownDay)
        view.liveTitle = actorsTitle(by)
      } else {
        view.liveLine = RISK_COPY.liveExposurePresent
      }
    }
    if (row.kind === 'exposure' && typeof row.scoreAtLink === 'number') {
      view.scoreLine = RISK_COPY.frozenScore(linkedDay, row.scoreAtLink)
    }
    const link = evidenceElementLink(row, modelId)
    if (link) {
      view.elementId = link.elementId
      view.tab = link.tab
    }
    return view
  }
  view.sourceLine = row.source ? RISK_COPY.source(row.source) : RISK_COPY.unknownSource
  view.values = moduleValues(row).map((v) => RISK_COPY.moduleValue(v.label, v.value, linkedDay))
  if (!row.source) view.judgedLine = RISK_COPY.judgedByUnknown
  else if (ctx.installedModules && !ctx.installedModules.has(row.source)) view.judgedLine = RISK_COPY.judgedByMissing(row.source)
  else view.judgedLine = RISK_COPY.judgedBy(row.source)
  return view
}

/** Whether a risk's evidence names this element: a native key on it, or an anchor on it. */
export function supportsElement(risk: Pick<RiskRow, 'evidence'>, elementId: string): boolean {
  return risk.evidence.some((row) => nativeKeyElementId(row.evidenceKey) === elementId || row.anchorIds.includes(elementId))
}

/** The risks whose evidence names this element. */
export function risksOnElement<T extends Pick<RiskRow, 'evidence'>>(rows: readonly T[], elementId: string): T[] {
  return rows.filter((row) => supportsElement(row, elementId))
}

/** The risks a link may go to: those on this element first, then newest first. */
export function orderLinkTargets<T extends Pick<RiskRow, 'evidence'> & Pick<RiskFields, 'createdAt' | 'riskId'>>(
  risks: readonly T[],
  elementId: string | null,
): { risk: T; onElement: boolean }[] {
  return risks
    .map((risk) => ({ risk, onElement: elementId !== null && supportsElement(risk, elementId) }))
    .sort((a, b) => {
      if (a.onElement !== b.onElement) return a.onElement ? -1 : 1
      if (a.risk.createdAt !== b.risk.createdAt) return a.risk.createdAt < b.risk.createdAt ? 1 : -1
      return a.risk.riskId < b.risk.riskId ? -1 : 1
    })
}
