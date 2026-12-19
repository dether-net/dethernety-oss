/**
 * riskRegisterStore — the platform risk register: the cross-model summary rows the Risks page shows, each held
 * model's full rows (with evidence), and every write. Writes are never optimistic: each carries the revision it read,
 * and the store re-reads the model after it, so no server rule is copied here.
 *
 * Failures are told apart by the code dt-core reads from `extensions.code`, never by message text; a write answers
 * `{ ok: false, reason }` and the caller shows `riskErrorMessage(reason)`.
 */
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import apolloClient from '@/plugins/apolloClient'
import {
  DtRiskRegister,
  type RiskCreateInput,
  type RiskFields,
  type RiskRegisterErrorCode,
  type RiskRow,
  type RiskSummaryRow,
  type RiskUpdateChanges,
} from '@dethernety/dt-core'
import type { RiskWriteFailure } from '@/utils/riskRegister/riskCopy'

export type RiskListState = 'idle' | 'loading' | 'ready' | 'failed' | 'forbidden'
export type RiskRegisterState = 'loading' | 'ready' | 'failed' | 'forbidden'
export type RiskWriteResult =
  | { ok: true; riskId?: string; refId?: string | null }
  | { ok: false; reason: RiskWriteFailure }

const codeOf = (error: unknown): RiskRegisterErrorCode =>
  ((error as { code?: unknown } | null)?.code as RiskRegisterErrorCode | undefined) ?? 'UNKNOWN'

/** A write's failure reason for a refusal code. */
export function reasonForCode(code: RiskRegisterErrorCode): RiskWriteFailure {
  switch (code) {
    case 'RISK_REFID_COLLISION':
      return 'refIdCollision'
    case 'RISK_ANCHOR_NOT_FOUND':
      return 'anchorGone'
    case 'RISK_INPUT_INVALID':
    case 'RISK_EVIDENCE_REFUSED':
    case 'RISK_EVIDENCE_UNJUDGED':
      return 'refused'
    case 'FORBIDDEN':
      return 'forbidden'
    default:
      return 'failed'
  }
}

/**
 * A link's failure reason for a refusal code. The server refuses a link's input under one code for more than one
 * cause (the risk's evidence cap, a key already linked on other anchors, a malformed key), so the reason names them
 * all rather than guess one.
 */
export function reasonForLinkCode(code: RiskRegisterErrorCode): RiskWriteFailure {
  return code === 'RISK_INPUT_INVALID' ? 'linkRefused' : reasonForCode(code)
}

export const useRiskRegisterStore = defineStore('riskRegister', () => {
  const dt = new DtRiskRegister(apolloClient)

  const summaries = shallowRef<RiskSummaryRow[]>([])
  const truncated = ref(false)
  const limit = ref(0)
  /** What the last cross-model read asked for: null for every model. */
  const readModelIds = shallowRef<string[] | null>(null)
  const listState = ref<RiskListState>('idle')

  const registers = shallowRef<Map<string, RiskRow[]>>(new Map())
  const registerState = shallowRef<Map<string, RiskRegisterState>>(new Map())
  /** Risks with a write in flight: their buttons are disabled and a second write is refused. */
  const busy = shallowRef<Set<string>>(new Set())

  /**
   * Every summary read is a whole-list read, ordered by `listSeq`: only the latest one lands. A write re-reads the
   * whole list with the models last asked for, so no answer is ever merged into another.
   */
  let listSeq = 0
  /** The models the latest summary read asked for (null for every model), landed or not. */
  let askedModelIds: string[] | null = null
  /** The latest summary read, settled when it lands or fails: what `whenListSettled` waits on. */
  let latestList: Promise<void> = Promise.resolve()
  const registerGen = new Map<string, number>()
  const latestRegister = new Map<string, Promise<void>>()

  const setRegisterState = (modelId: string, state: RiskRegisterState) => {
    const next = new Map(registerState.value)
    next.set(modelId, state)
    registerState.value = next
  }

  const sameIds = (a: string[] | null, b: string[] | null): boolean =>
    a === null || b === null ? a === b : a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000')

  /**
   * Read risks across models (`modelIds` narrows; absent reads every model). Rows stay while a refetch runs, and
   * after a failed one when it asked for the same models; a failed read of other models clears them.
   */
  const fetchAll = (modelIds?: string[]): Promise<void> => {
    const mine = ++listSeq
    const asked = modelIds ? [...modelIds] : null
    askedModelIds = asked
    // A refetch of the same models keeps `ready` (its rows stay); a read of other models is loading.
    const refetch = summaries.value.length > 0 && listState.value === 'ready' && sameIds(asked, readModelIds.value)
    listState.value = refetch ? 'ready' : 'loading'
    const run = async () => {
      try {
        const answer = await dt.readAll(modelIds)
        if (mine !== listSeq) return
        summaries.value = answer.risks
        truncated.value = answer.truncated
        limit.value = answer.limit
        readModelIds.value = asked
        listState.value = 'ready'
      } catch (error) {
        if (mine !== listSeq) return
        console.error('Error reading the risk register:', error)
        if (!sameIds(asked, readModelIds.value)) {
          summaries.value = []
          truncated.value = false
          readModelIds.value = asked
        }
        listState.value = codeOf(error) === 'FORBIDDEN' ? 'forbidden' : 'failed'
      }
    }
    const read = run()
    latestList = read
    return read
  }

  /**
   * Wait until the latest summary read has landed, following any read started meanwhile; true when it succeeded.
   * Rows read before that are never what this answers for.
   */
  const whenListSettled = async (): Promise<boolean> => {
    let read: Promise<void>
    do {
      read = latestList
      await read
    } while (read !== latestList)
    return listState.value === 'ready'
  }

  /** Read one model's full rows, with evidence. */
  const fetchModelRegister = (modelId: string): Promise<void> => {
    const gen = (registerGen.get(modelId) ?? 0) + 1
    registerGen.set(modelId, gen)
    if (!registers.value.has(modelId)) setRegisterState(modelId, 'loading')
    const run = async () => {
      try {
        const rows = await dt.read(modelId)
        if (registerGen.get(modelId) !== gen) return
        const next = new Map(registers.value)
        next.set(modelId, rows)
        registers.value = next
        setRegisterState(modelId, 'ready')
      } catch (error) {
        if (registerGen.get(modelId) !== gen) return
        console.error('Error reading a model risk register:', error)
        setRegisterState(modelId, codeOf(error) === 'FORBIDDEN' ? 'forbidden' : 'failed')
      }
    }
    const read = run()
    latestRegister.set(modelId, read)
    return read
  }

  /** Wait until the latest read of a model's full rows has landed, following any started meanwhile; true when it succeeded. */
  const whenRegisterSettled = async (modelId: string): Promise<boolean> => {
    let read: Promise<void> | undefined
    do {
      read = latestRegister.get(modelId)
      await read
    } while (read !== latestRegister.get(modelId))
    return registerState.value.get(modelId) === 'ready'
  }

  /**
   * Re-read after a write to a model: its full rows when held, and the whole list, with the models last asked for,
   * once the list has been read in this session. A failed list read shows on the page as its refresh-failed line.
   */
  const refresh = async (modelId: string): Promise<void> => {
    const work: Promise<unknown>[] = []
    if (registers.value.has(modelId) || registerState.value.has(modelId)) work.push(fetchModelRegister(modelId))
    if (listState.value !== 'idle') work.push(fetchAll(askedModelIds ?? undefined))
    await Promise.all(work)
  }

  const markBusy = (riskId: string, on: boolean) => {
    const next = new Set(busy.value)
    if (on) next.add(riskId)
    else next.delete(riskId)
    busy.value = next
  }

  /** Run one write for a risk: refused while another is in flight; then the model is re-read. */
  const write = async (
    riskId: string,
    modelId: string,
    run: () => Promise<boolean>,
    onFalse: RiskWriteFailure,
    reasonOf: (code: RiskRegisterErrorCode) => RiskWriteFailure = reasonForCode,
  ): Promise<RiskWriteResult> => {
    if (busy.value.has(riskId)) return { ok: false, reason: 'failed' }
    markBusy(riskId, true)
    try {
      const done = await run()
      await refresh(modelId)
      return done ? { ok: true, riskId } : { ok: false, reason: onFalse }
    } catch (error) {
      console.error('Risk register write failed:', error)
      return { ok: false, reason: reasonOf(codeOf(error)) }
    } finally {
      markBusy(riskId, false)
    }
  }

  const refIdOf = (modelId: string, riskId: string): string | null =>
    registers.value.get(modelId)?.find((r) => r.riskId === riskId)?.refId ??
    summaries.value.find((r) => r.riskId === riskId)?.refId ??
    null

  const createRisk = async (modelId: string, input: RiskCreateInput): Promise<RiskWriteResult> => {
    try {
      const riskId = await dt.create(modelId, input)
      if (riskId === null) return { ok: false, reason: 'modelGone' }
      await refresh(modelId)
      if (refIdOf(modelId, riskId) === null) await fetchModelRegister(modelId)
      return { ok: true, riskId, refId: refIdOf(modelId, riskId) }
    } catch (error) {
      console.error('Risk register write failed:', error)
      return { ok: false, reason: reasonForCode(codeOf(error)) }
    }
  }

  const updateRisk = (row: RiskFields, changes: RiskUpdateChanges) =>
    write(row.riskId, row.modelId, () => dt.update(row.riskId, row.rev, changes), 'stale')

  const setStatus = (row: RiskFields, status: 'open' | 'closed') =>
    write(row.riskId, row.modelId, () => dt.setStatus(row.riskId, status, row.rev), 'stale')

  const deleteRisk = (row: RiskFields) =>
    write(row.riskId, row.modelId, () => dt.delete(row.riskId, row.rev), 'stale')

  /** Link evidence the platform judges: the key alone. */
  const linkEvidence = (riskId: string, modelId: string, evidenceKey: string) =>
    write(riskId, modelId, () => dt.link(riskId, { evidenceKey }), 'gone', reasonForLinkCode)

  const unlinkEvidence = (riskId: string, modelId: string, evidenceKey: string) =>
    write(riskId, modelId, () => dt.unlink(riskId, evidenceKey), 'gone')

  // Selectors
  const registerOf = (modelId: string): RiskRow[] | null => registers.value.get(modelId) ?? null
  const openRisksOf = (modelId: string): RiskRow[] => (registers.value.get(modelId) ?? []).filter((r) => r.status === 'open')
  const isBusy = (riskId: string): boolean => busy.value.has(riskId)

  return {
    summaries,
    truncated,
    limit,
    readModelIds,
    listState,
    registers,
    registerState,
    busy,
    fetchAll,
    fetchModelRegister,
    whenListSettled,
    whenRegisterSettled,
    refresh,
    createRisk,
    updateRisk,
    setStatus,
    deleteRisk,
    linkEvidence,
    unlinkEvidence,
    registerOf,
    openRisksOf,
    isBusy,
  }
})
