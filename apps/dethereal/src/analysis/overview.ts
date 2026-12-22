/**
 * What the overview reads, over one platform export and the linked local copy:
 *
 * - the counts, the crown jewels, the entry points (the components a declared flow from an external entity reaches)
 *   and the hidden-edge flows in the model;
 * - two or three questions to start with, only those the platform can answer now (none that need graph queries when
 *   their availability could not be read);
 * - the findings file's count and how many open or agreed findings to recheck, by the same freshness `findings list`
 *   shows; a file that may be there but can't be read is said, never shown as none;
 * - the risks open on the model's elements, from the platform's register; a register that could not be read is said,
 *   never shown as none;
 * - where the local copy stands: its own edits from its content hash, the platform's from the signed record of the
 *   platform model at the last pull or push. Without a record this machine can verify, it can't tell; the push's own
 *   check is never run here.
 */

import { ModelExposureReadError, type SplitModel } from '@dethernety/dt-core'
import type { DossierElement, ModelFacts } from './dossier/facts.js'
import type { LocalCopy, NamedElement, OverviewFacts } from './render/overview.js'
import { riskData, riskStatus, type RiskData, type RiskRead, type RiskStatus } from './risks.js'
import { localEdits } from './review-state.js'
import { lookupFindings } from './findings/lookup.js'
import { findingEntryCheck } from './findings/schema.js'
import { factKey } from './findings/facts.js'
import { freshnessOf, type StoredFinding } from './findings/claims.js'
import { FINDINGS_DIR, FINDINGS_FILE, FindingsFileError } from './findings/paths.js'
import type { FindingSources } from './findings/sources.js'
import { fingerprintSplitModel, linkValuesUnread, loadPlatformBaseline, MODEL_PUSH_FIELDS, platformChanges } from '../utils/platform-baseline.js'
import { redactSecrets } from '../auth/redact.js'
import { cutEnd } from './render/names.js'
import { graphQLErrorCode, LOGIN_SENTENCE } from '../triage/kg.js'

export interface OverviewStructure {
  counts: { components: number; boundaries: number; flows: number; dataItems: number }
  jewels: NamedElement[]
  entryPoints: NamedElement[]
  /** The hidden-edge flows in the model: each was accepted to get there. */
  acceptedHiddenEdges: number
}

const byName = (a: NamedElement, b: NamedElement): number => (a.name !== b.name ? (a.name < b.name ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const namedOf = (e: DossierElement): NamedElement => ({ id: e.id, name: e.name })

/** The structure, from every element but the model's own boundary. */
export function structureOf(facts: ModelFacts): OverviewStructure {
  const all = [...facts.values()]
  const components = all.filter((e) => e.kind === 'component')
  const flows = all.filter((e) => e.kind === 'flow')
  const entry = new Map<string, DossierElement>()
  for (const f of flows) {
    if (f.hiddenEdge || !f.sourceId || !f.targetId) continue
    const to = facts.get(f.targetId)
    if (facts.get(f.sourceId)?.external && to?.kind === 'component' && !to.external) entry.set(to.id, to)
  }
  return {
    counts: {
      components: components.length,
      boundaries: all.filter((e) => e.kind === 'boundary' && e.parentBoundaryId !== null).length,
      flows: flows.length,
      dataItems: all.filter((e) => e.kind === 'data_item').length,
    },
    jewels: components.filter((e) => e.crownJewel).map(namedOf).sort(byName),
    entryPoints: [...entry.values()].map(namedOf).sort(byName),
    acceptedHiddenEdges: flows.filter((f) => f.hiddenEdge).length,
  }
}

/** The most risks open on the model's elements that the overview's data lists; the rest are counted. */
export const RISKS_LISTED = 10

/** The register in the overview's data: the status every answer gives, and with a read, the risks it shows. */
export type OverviewRisksData = RiskStatus | (Extract<RiskStatus, { state: 'read' }> & { open: number; on_elements: RiskData[]; more: number })

/**
 * The register as the overview shows it: how many risks are open on the model (those a bounded read left out
 * included), and those open on its elements, each shown with the first of the model's elements it anchors on. Open
 * risks the read left out are said, since any of them may be on the model's elements.
 */
export function overviewRisks(read: RiskRead, facts: ModelFacts): { render: OverviewFacts['risks']; data: OverviewRisksData } {
  if (read.state === 'not_checked') return { render: { notChecked: read.reason }, data: riskStatus(read) }
  const onElements = read.open.flatMap((risk) => {
    const element = risk.anchor_ids.map((id) => facts.get(id)).find((e) => e !== undefined)
    return element ? [{ risk, element: namedOf(element) }] : []
  })
  const open = read.open.length + read.left_out.open
  return {
    render: { open, onElements, leftOut: read.left_out.open },
    data: {
      state: 'read',
      open_left_out: read.left_out.open,
      open,
      on_elements: onElements.slice(0, RISKS_LISTED).map(({ risk }) => riskData(risk, facts)),
      more: Math.max(0, onElements.length - RISKS_LISTED),
    },
  }
}

/** Whether graph queries can be asked, as `available()` answers; `not_checked` when it gave no answer. */
export type GraphState = 'loaded' | 'incompatible' | 'module_not_loaded' | 'not_checked'

/** The longest reason the overview gives for a graph read that failed. */
export const GRAPH_REASON_MAX = 120

/**
 * Why the graph availability read failed, as one line with every session secret redacted. As for the knowledge graph,
 * the code tells a refused session (sign in again) and a module fault on the platform from anything else.
 */
export function graphFailureReason(error: unknown): string {
  const code = graphQLErrorCode(error)
  const message = error instanceof Error ? error.message : String(error)
  const sentence = code === 'UNAUTHENTICATED'
    ? LOGIN_SENTENCE
    : code === 'MODULE_RESOLVER_ERROR' || code === 'MODULE_RESOLVER_TIMEOUT'
      ? `the platform's graph-tools module failed (${code})`
      : code ? `${message} (${code})` : message
  const line = redactSecrets(sentence).replace(/\s+/g, ' ').trim() || 'no reason given'
  return cutEnd(line, GRAPH_REASON_MAX)
}

/**
 * Questions to start with, the first kept longest. With graph queries: the jewels from outside, the choke points to
 * one and where its data goes, or, with no jewel, an assumed breach of an entry point. Without: an element's
 * exposures and where the most frequent technique applies.
 */
export function questionsOf(q: { jewels: NamedElement[]; entryPoints: NamedElement[]; graph: GraphState; topTechnique: string | null }): string[] {
  const [jewel] = q.jewels
  const [entry] = q.entryPoints
  const technique = q.topTechnique ? [`Where does ${q.topTechnique} apply in the model?`] : []
  if (q.graph !== 'loaded') {
    const element = jewel ?? entry
    return [...(element ? [`Which exposures sit on ${element.name}?`] : []), ...technique]
  }
  if (jewel) {
    return [
      'Which crown jewels can be reached from outside, and by which routes?',
      `Which components does every route to ${jewel.name} pass through?`,
      `Where can the data of ${jewel.name} go?`,
    ]
  }
  return [...(entry ? [`If ${entry.name} were breached, what could an attacker reach from it?`] : []), 'What can be reached from outside?', ...technique].slice(0, 3)
}

/** Where the local copy stands, in the renderer's words and in the data's. */
export type LocalState = 'none' | 'in_step' | 'unpushed' | 'platform_ahead' | 'cant_tell'

export async function localStateOf(dir: string | null, modelId: string, split: SplitModel): Promise<{ copy: LocalCopy; state: LocalState }> {
  if (!dir) return { copy: { state: 'none' }, state: 'none' }
  const edits = await localEdits(dir)
  // Edits not pushed come first: whatever the platform did, the analysis sees its copy, not these files.
  if (edits === 'unpushed') return { copy: { state: 'local_ahead', dir }, state: 'unpushed' }
  if (edits === 'cant_tell') return { copy: { state: 'cant_tell', dir }, state: 'cant_tell' }
  const baseline = await loadPlatformBaseline(dir, modelId)
  const live = fingerprintSplitModel(split)
  // Without a record this machine verifies, or with the holders' values unread, every element would count as changed.
  if (baseline.state !== 'verified' || linkValuesUnread(live)) return { copy: { state: 'baseline_unverified', dir }, state: 'cant_tell' }
  const changes = platformChanges(baseline.state, baseline.elements, live, { includeAdded: true, scope: { fields: MODEL_PUSH_FIELDS } })
  return changes.length ? { copy: { state: 'platform_ahead', dir }, state: 'platform_ahead' } : { copy: { state: 'in_step', dir }, state: 'in_step' }
}

export interface FindingsSummary {
  count: number
  toRecheck: number
  path: string
}

export type FindingsRead = { state: 'none' } | { state: 'read'; summary: FindingsSummary } | { state: 'unreadable'; reason: string }

/** The statuses whose findings are rechecked: one addressed or withdrawn is left as it is. */
const RECHECKED = new Set(['open', 'agreed'])

/**
 * The model's findings file: `none` when there is none; `unreadable` with the reason when one may be there but
 * couldn't be read, so the overview never shows it as "no findings"; else the count, and how many open or agreed
 * findings are not "unchanged". `warnings` name other folders that couldn't be read beside a file that was.
 */
export async function findingsSummary(
  workingFolder: string,
  modelId: string,
  sources: FindingSources,
  baseDir?: string,
): Promise<{ read: FindingsRead; warnings: string[] }> {
  const unreadable = (reason: string) => ({ read: { state: 'unreadable', reason } as const, warnings: [] })
  let lookup
  try {
    lookup = await lookupFindings(workingFolder, modelId, { baseDir, entryCheck: findingEntryCheck })
  } catch (err) {
    if (err instanceof FindingsFileError) return unreadable(`${FINDINGS_DIR} can't be read (${err.code.replaceAll('_', ' ')})`)
    throw err
  }
  const problems = [
    ...lookup.unreadable.map((u) => `${FINDINGS_DIR}/${u.slug}/${FINDINGS_FILE} can't be read (${u.code.replaceAll('_', ' ')}${u.lines.length ? `, line ${u.lines.join(', ')}` : ''})`),
    ...lookup.skipped.map((s) => `${FINDINGS_DIR}/${s.slug} is a link and was not read`),
  ]
  if (lookup.claimants.length > 1) return unreadable('more than one findings file claims this model')
  const match = lookup.match
  if (!match) {
    // A file that can't be read, or a link not followed, may be this model's: not checked, never "none".
    const [first] = problems
    if (!first) return { read: { state: 'none' }, warnings: [] }
    return unreadable(problems.length > 1 ? `${first}; ${problems.length - 1} more` : first)
  }
  if (!match.doc.writable) return unreadable(`${match.rel} has problems at line ${match.doc.lines.join(', ')}`)

  const stored = match.doc.ids().map((id) => match.doc.entry(id)!.toJSON() as Record<string, unknown> & StoredFinding)
  const rechecked = stored.filter((s) => RECHECKED.has(String(s.status)))
  const ids = [...new Set(rechecked.flatMap((s) => s.rests_on.map((r) => r.id)))]
  let facts
  try {
    facts = await sources.elementFacts(modelId, ids)
  } catch (err) {
    if (err instanceof ModelExposureReadError) return unreadable('the exposure read gave no result')
    throw err
  }
  const fingerprint = rechecked.some((s) => s.claim_class === 'whole-graph') ? await sources.fingerprint(modelId) : null
  const now = { modelId, facts, fingerprint, key: (await factKey(false)).key }
  const toRecheck = rechecked.filter((s) => freshnessOf({ ...s, facts: s.facts ?? null, model_fingerprint: s.model_fingerprint ?? null }, now).state !== 'unchanged').length
  return { read: { state: 'read', summary: { count: stored.length, toRecheck, path: match.rel } }, warnings: problems }
}
