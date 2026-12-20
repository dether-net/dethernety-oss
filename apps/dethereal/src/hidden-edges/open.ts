/**
 * A hidden-edge run's reads, in order: the model must be synced with no local changes (the module reads the
 * platform, which must be what the files say); then this machine's decisions, the exposure read, and the module's
 * candidates, validated. Nothing is held from an earlier answer.
 */
import { createHash } from 'node:crypto'
import type { ApolloClient } from '@apollo/client'
import { DtModule } from '@dethernety/dt-core'
import { canonicalJson } from '../utils/canonical-json.js'
import { checkPlatformChanges, exportPlatformPrints, linkValuesUnread, MODEL_PUSH_FIELDS } from '../utils/platform-baseline.js'
import { waiverKeyState } from '../utils/gates.js'
import { computeContentHash, localChangeStatus, readSyncJson } from '../utils/sync-utils.js'
import { platformModelOf } from '../triage/model.js'
import { readModelExposures, type ExposureState } from '../triage/exposures.js'
import { validateAnswer, type AnswerHeader, type Candidate, type HiddenEdgeClass } from './answer.js'
import { HIDDEN_EDGE_CATEGORY, HIDDEN_EDGES_MODULE, type Contract } from './contract.js'
import { readLocalModel, type LocalModel } from './local.js'
import { callModule } from './platform.js'
import { decisionsHash, isSigner, readDecisions, signerFor, standing, type ReadDecision } from './records.js'

export class OpenRefusal extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
  }
}

/** Why this machine keeps no record of the platform model, in the operator's words. */
const BASELINE_REFUSED: Record<string, string> = {
  home_not_absolute: 'the home directory is not an absolute path',
  no_project_root: 'no project root was found',
  key_in_project: "this machine's key folder, in the home directory, lies inside the project",
  key_in_model: "this machine's key folder, in the home directory, lies inside the model directory",
  key_symlink: "this machine's key file, in the home directory, is a symbolic link",
  key_mode: "this machine's key file, in the home directory, can be read by others",
  key_malformed: "this machine's key file, in the home directory, is not a key",
}

/**
 * The push's own check, with the elements added on the platform: a change made in the editor, or a flow a person
 * accepted in the review workspace, is one the files lack, so the module would propose against a model they do not
 * hold and an accept here would plan a second flow. Pull first.
 */
export async function platformChangeRefusal(dir: string, modelId: string, client: ApolloClient): Promise<OpenRefusal | null> {
  const live = await exportPlatformPrints(client, modelId)
  if (!live) return new OpenRefusal('platform_unread', 'the platform model could not be read to check it for changes since your last pull or push: try again')
  // Unread, they would compare as changed everywhere, and a pull would not help while the read keeps failing.
  if (linkValuesUnread(live)) return new OpenRefusal('platform_unread', 'the holding details on the platform model could not be read to check them for changes since your last pull or push: try again')
  const check = await checkPlatformChanges(dir, modelId, live, { includeAdded: true, scope: { fields: MODEL_PUSH_FIELDS } })
  if (!check.refusal) return null
  const data = check.refusal.data as { baseline?: string; changes_total?: number; changes?: unknown[] }
  const n = data.changes_total ?? 0
  // A machine whose key cannot be used keeps no record, whatever a pull does: say why instead. No key yet is not
  // that: a pull makes one.
  if (data.baseline !== 'verified') {
    const key = await waiverKeyState(false, dir)
    const reason = key.key ? null : key.code
    if (reason && reason !== 'key_absent') {
      return new OpenRefusal('baseline_unavailable', `this machine cannot keep a record of the platform model (${reason}: ${BASELINE_REFUSED[reason] ?? 'see the reason'}), so hidden edges cannot tell whether the platform changed since your last pull or push, and a pull does not change that: fix the cause, then pull`)
    }
  }
  const why = data.baseline === 'verified'
    ? `the platform model changed since your last pull or push (${n} element(s)), in the editor or the review workspace`
    : `there is no usable record of the platform model from your last pull or push, so every element counts as changed (${n})`
  return new OpenRefusal('pull_first', `${why}: pull first (/dethereal:sync pull), then run hidden edges`, { changes_total: n, changes: (data.changes ?? []).slice(0, 20) })
}

/** The four counts the operator sees. */
export interface RunCounts {
  candidates: number
  dropped_by_caps: number
  excluded_by_decision: number
  dropped_by_validation: number
}

export interface OpenRun {
  model_id: string
  model_name: string
  local: LocalModel
  exposures: Map<string, ExposureState>
  decisions: ReadDecision[]
  invalid_decisions: number
  /** The module's state: answered, or why not */
  module: { status: string; detail?: string; version?: string }
  header: AnswerHeader | null
  candidates: Candidate[]
  counts: RunCounts
  seen: Seen
}

/** What a run read, which prepare and commit hold the files and the platform to. */
export interface Seen {
  fingerprint: string
  local_hash: string
  decisions_hash: string
  /** The exposures the review shows, as read: those cited, and those an explanation names */
  exposures: Map<string, ExposureState>
}

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

/** The part of an exposure a run is bound to. */
export const exposureBound = (e: ExposureState | undefined) => (e ? [e.lifecycle, e.disposition_kind, e.disposition_stale, e.def_hash, e.full_reason, e.element_id] : null)

/** The hidden-edges module's data flow classes on the platform, by id: the only classes an accepted edge is written with. */
export async function platformClasses(client: ApolloClient): Promise<Map<string, HiddenEdgeClass>> {
  const m = await new DtModule(client).getModuleByName(HIDDEN_EDGES_MODULE)
  const out = new Map<string, HiddenEdgeClass>()
  if (!m || typeof m.id !== 'string' || m.name !== HIDDEN_EDGES_MODULE) return out
  for (const c of m.dataFlowClasses ?? []) {
    if (typeof c?.id === 'string' && typeof c.name === 'string' && c.category === HIDDEN_EDGE_CATEGORY) out.set(c.id, { id: c.id, name: c.name, module: { id: m.id, name: m.name } })
  }
  return out
}

export async function openRun(dir: string, client: ApolloClient): Promise<OpenRun> {
  const modelId = await platformModelOf(dir)
  const status = await localChangeStatus(dir)
  if (status.status === 'local_changes') throw new OpenRefusal('push_first', 'the model has local changes the platform does not have: push first (/dethereal:sync push), then run hidden edges')
  if (status.status !== 'no_local_changes') throw new OpenRefusal('sync_first', 'the model is not in sync with the platform: sync first (/dethereal:sync)')
  const platform = await platformChangeRefusal(dir, modelId, client)
  if (platform) throw platform
  const local = await readLocalModel(dir)
  const components = new Set<string>((await readSyncJson(dir))?.baseline_element_ids?.components ?? [])
  const signer = await signerFor(dir, false)
  const read = await readDecisions(dir, isSigner(signer) ? signer : null)
  if (read.status !== 'ok') throw new OpenRefusal('decisions_unreadable', `the hidden-edge decisions (.dethereal/hidden-edges-decisions.json) cannot be read (${read.code}): move the file aside, then run again`)
  const exposuresRead = await readModelExposures(client, modelId)
  const exposures = new Map(exposuresRead.rows.map((r) => [r.exposure_id, r]))

  // Every standing decision keeps its candidate out: a verified accept, or any reject.
  const excluded = [...standing(read.decisions).keys()]
  const options = (contract: Contract) => JSON.stringify({ excluded: excluded.slice(0, 2000), include_pending: true, ...(contract !== 1 ? { contract } : {}) })
  let module: OpenRun['module']
  let header: AnswerHeader | null = null
  let candidates: Candidate[] = []
  const counts: RunCounts = { candidates: 0, dropped_by_caps: 0, excluded_by_decision: 0, dropped_by_validation: 0 }
  let answerHash = ''
  // Ask for the newest answer; a module that does not read the contract asked refuses the option, and is asked for the
  // one before: 3 (answers that name a choice), then 2 (explanations), then 1.
  let classes: Map<string, HiddenEdgeClass> | null = null
  const ask = async (contract: Contract) => {
    const call = await callModule(client, modelId, options(contract))
    if (call.status === 'session_refused') throw new OpenRefusal('session_refused', call.detail)
    if (call.status !== 'answer') return { call, v: null }
    // Without the module's classes no candidate can be checked: the module counts as failed, not its candidates as invalid.
    classes ??= await platformClasses(client).catch(() => new Map<string, HiddenEdgeClass>())
    return { call, v: classes.size > 0 ? validateAnswer(call.raw, { local, components, exposures, excluded: new Set(excluded), classes }, contract) : null }
  }
  const optionsRefused = (a: Awaited<ReturnType<typeof ask>>) => a.v?.status === 'refused' && a.v.code === 'module_options_invalid'
  let asked = await ask(3)
  if (optionsRefused(asked)) asked = await ask(2)
  if (optionsRefused(asked)) asked = await ask(1)
  const { call, v } = asked
  if (call.status !== 'answer') module = { status: call.status, detail: call.detail }
  else {
    answerHash = sha(call.raw)
    if (!v) module = { status: 'module_failed', detail: 'the hidden-edge classes could not be read from the platform' }
    else if (v.status === 'refused') module = { status: v.code, detail: v.detail }
    else {
      module = { status: 'answered', version: v.header.version }
      header = v.header
      candidates = v.candidates
      counts.candidates = candidates.length
      counts.dropped_by_caps = (v.counts.kind_budget_dropped ?? 0) + (v.counts.peers_capped ?? 0) + (v.counts.pairs_over_anchor_budget ?? 0)
      counts.excluded_by_decision = (v.counts.excluded_by_decision ?? 0) + v.excluded
      counts.dropped_by_validation = v.dropped
    }
  }

  // the findings the review shows: those cited, and those an explanation names (a part's, a cleared one, a fact's)
  const explained = (c: Candidate) =>
    c.explain && 'parts' in c.explain
      ? [
          ...c.explain.parts.flatMap((p) => [p.exposure, ...p.facts.flatMap((f) => f.at.filter((l) => l.startsWith('exposure:')).map((l) => l.slice('exposure:'.length)))]),
          ...(c.explain.remedies ?? []).flatMap((r) => ('clears_finding' in r && r.clears_finding ? [r.clears_finding] : [])),
        ]
      : []
  const cited = new Set(candidates.flatMap((c) => [...c.exposure_ids, ...explained(c)]))
  const seenExposures = new Map([...exposures].filter(([id]) => cited.has(id)))
  const localHash = await computeContentHash(dir)
  const decisions = await decisionsHash(dir)
  const fingerprint = sha(canonicalJson({
    local: localHash, decisions, answer: answerHash,
    exposures: [...seenExposures.keys()].sort().map((id) => [id, exposureBound(seenExposures.get(id))]),
  }))
  return {
    model_id: modelId, model_name: exposuresRead.model_name, local, exposures, decisions: read.decisions, invalid_decisions: read.invalid, module, header, candidates, counts,
    seen: { fingerprint, local_hash: localHash, decisions_hash: decisions, exposures: seenExposures },
  }
}
