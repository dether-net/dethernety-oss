/**
 * riskRegisterStore against the server's contract: dt-core's client is mocked and answers with the contract fixtures.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { allFixture, readFixture } from '@/utils/riskRegister/__tests__/riskFixtures'

const dt = {
  read: vi.fn(),
  readAll: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  setStatus: vi.fn(),
  delete: vi.fn(),
}

vi.mock('@dethernety/dt-core', () => ({
  DtRiskRegister: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

const coded = (code: string) => Object.assign(new Error('refused'), { code })

let useRiskRegisterStore: typeof import('../riskRegisterStore').useRiskRegisterStore

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  useRiskRegisterStore = (await import('../riskRegisterStore')).useRiskRegisterStore
  dt.readAll.mockResolvedValue(allFixture())
  dt.read.mockResolvedValue(readFixture())
})

const deferred = <T>() => {
  let resolve: (v: T) => void = () => {}
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

describe('reads', () => {
  it('keeps the newest cross-model read when an older one resolves last', async () => {
    const a = deferred<unknown>()
    const b = deferred<unknown>()
    dt.readAll.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    const store = useRiskRegisterStore()
    const pa = store.fetchAll()
    const pb = store.fetchAll(['m-2'])
    b.resolve({ ...allFixture(), risks: allFixture().risks.filter((r) => r.modelId === 'm-2') })
    await pb
    a.resolve(allFixture())
    await pa
    expect(store.summaries.map((r) => r.riskId)).toEqual(['r-5'])
    expect(store.readModelIds).toEqual(['m-2'])
  })

  it('keeps the newest per-model read', async () => {
    const a = deferred<unknown>()
    const b = deferred<unknown>()
    dt.read.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    const store = useRiskRegisterStore()
    const pa = store.fetchModelRegister('m-1')
    const pb = store.fetchModelRegister('m-1')
    b.resolve(readFixture().slice(0, 1))
    await pb
    a.resolve(readFixture())
    await pa
    expect(store.registerOf('m-1')).toHaveLength(1)
  })

  it('sets ready, forbidden and failed, and keeps the rows during a refetch', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    expect(store.listState).toBe('ready')
    const pending = deferred<unknown>()
    dt.readAll.mockReturnValueOnce(pending.promise)
    const refetch = store.fetchAll()
    expect(store.listState).toBe('ready')
    expect(store.summaries).toHaveLength(5)
    pending.resolve(allFixture())
    await refetch
    dt.readAll.mockRejectedValueOnce(coded('FORBIDDEN'))
    await store.fetchAll()
    expect(store.listState).toBe('forbidden')
    dt.readAll.mockRejectedValueOnce(coded('NETWORK'))
    await store.fetchAll()
    expect(store.listState).toBe('failed')
    expect(store.summaries).toHaveLength(5)
  })

  it('is loading, not ready, while a read of other models runs', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    const pending = deferred<unknown>()
    dt.readAll.mockReturnValueOnce(pending.promise)
    const read = store.fetchAll(['m-2'])
    expect(store.listState).toBe('loading')
    pending.resolve(allFixture())
    await read
    expect(store.listState).toBe('ready')
  })

  it('clears the rows when a failed read asked for other models', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    dt.readAll.mockRejectedValueOnce(coded('NETWORK'))
    await store.fetchAll(['m-2'])
    expect(store.listState).toBe('failed')
    expect(store.summaries).toHaveLength(0)
    expect(store.readModelIds).toEqual(['m-2'])
  })

  it('marks a per-model read forbidden or failed', async () => {
    const store = useRiskRegisterStore()
    dt.read.mockRejectedValueOnce(coded('FORBIDDEN'))
    await store.fetchModelRegister('m-1')
    expect(store.registerState.get('m-1')).toBe('forbidden')
    dt.read.mockRejectedValueOnce(coded('BAD_ANSWER'))
    await store.fetchModelRegister('m-1')
    expect(store.registerState.get('m-1')).toBe('failed')
  })
})

describe('writes', () => {
  const row = () => allFixture().risks[0]!

  it.each([
    ['RISK_REFID_COLLISION', 'refIdCollision'],
    ['RISK_ANCHOR_NOT_FOUND', 'anchorGone'],
    ['RISK_INPUT_INVALID', 'refused'],
    ['RISK_EVIDENCE_REFUSED', 'refused'],
    ['RISK_EVIDENCE_UNJUDGED', 'refused'],
    ['FORBIDDEN', 'forbidden'],
    ['NETWORK', 'failed'],
    ['UNKNOWN', 'failed'],
  ])('answers %s as %s', async (code, reason) => {
    const store = useRiskRegisterStore()
    dt.update.mockRejectedValueOnce(coded(code))
    expect(await store.updateRisk(row(), { owner: 'x' })).toEqual({ ok: false, reason })
    dt.create.mockRejectedValueOnce(coded(code))
    expect(await store.createRisk('m-1', { causeText: 'a', eventText: 'b', impactText: 'c', origin: 'manual' })).toEqual({ ok: false, reason })
  })

  it.each([
    ['RISK_INPUT_INVALID', 'linkRefused'],
    ['RISK_ANCHOR_NOT_FOUND', 'anchorGone'],
    ['RISK_EVIDENCE_REFUSED', 'refused'],
    ['FORBIDDEN', 'forbidden'],
  ])('answers %s on a link as %s: an input refusal names every cause the server has for it', async (code, reason) => {
    const store = useRiskRegisterStore()
    dt.link.mockRejectedValueOnce(coded(code))
    expect(await store.linkEvidence('r-1', 'm-1', 'element:c-1')).toEqual({ ok: false, reason })
  })

  it('answers false as stale for guarded writes and gone for links, and null from create as modelGone', async () => {
    const store = useRiskRegisterStore()
    dt.update.mockResolvedValue(false)
    dt.setStatus.mockResolvedValue(false)
    dt.delete.mockResolvedValue(false)
    dt.link.mockResolvedValue(false)
    dt.unlink.mockResolvedValue(false)
    dt.create.mockResolvedValue(null)
    expect(await store.updateRisk(row(), { owner: 'x' })).toEqual({ ok: false, reason: 'stale' })
    expect(await store.setStatus(row(), 'closed')).toEqual({ ok: false, reason: 'stale' })
    expect(await store.deleteRisk(row())).toEqual({ ok: false, reason: 'stale' })
    expect(await store.linkEvidence('r-1', 'm-1', 'element:c-1')).toEqual({ ok: false, reason: 'gone' })
    expect(await store.unlinkEvidence('r-1', 'm-1', 'element:c-1')).toEqual({ ok: false, reason: 'gone' })
    expect(await store.createRisk('m-0', { causeText: 'a', eventText: 'b', impactText: 'c', origin: 'manual' })).toEqual({ ok: false, reason: 'modelGone' })
  })

  const answerOf = (risks = allFixture().risks) => ({ risks, truncated: false, limit: 2000 })
  const closedAll = () => allFixture().risks.map((r) => ({ ...r, status: 'closed' as const, rev: r.rev + 1 }))

  it('sends the revision it read, then re-reads the whole list as last asked, and the register only when held', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll(['m-1', 'm-2'])
    dt.readAll.mockClear()
    dt.update.mockResolvedValue(true)
    expect(await store.updateRisk(row(), { owner: 'x' })).toEqual({ ok: true, riskId: 'r-1' })
    expect(dt.update).toHaveBeenCalledWith('r-1', 3, { owner: 'x' })
    expect(dt.readAll).toHaveBeenCalledTimes(1)
    expect(dt.readAll).toHaveBeenCalledWith(['m-1', 'm-2'])
    expect(dt.read).not.toHaveBeenCalled()
    await store.fetchModelRegister('m-1')
    dt.read.mockClear()
    await store.updateRisk(row(), { owner: 'y' })
    expect(dt.read).toHaveBeenCalledWith('m-1')
  })

  it('reads no list after a write when the list was never read', async () => {
    const store = useRiskRegisterStore()
    dt.update.mockResolvedValue(true)
    await store.updateRisk(row(), { owner: 'x' })
    expect(dt.readAll).not.toHaveBeenCalled()
    expect(store.listState).toBe('idle')
  })

  it('a write while a read is in flight: only the post-write read lands', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    const before = deferred<unknown>()
    const after = deferred<unknown>()
    dt.readAll.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)
    const pBefore = store.fetchAll()
    dt.setStatus.mockResolvedValue(true)
    const write = store.setStatus(row(), 'closed')
    await flush()
    after.resolve(answerOf(closedAll()))
    await write
    before.resolve(answerOf())
    await pBefore
    expect(store.summaries.every((r) => r.status === 'closed')).toBe(true)
    expect(await store.whenListSettled()).toBe(true)
  })

  it('two writes back to back: the second re-read wins over the first', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    dt.readAll.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    dt.setStatus.mockResolvedValue(true)
    const [a, b] = allFixture().risks
    const wa = store.setStatus(a!, 'closed')
    const wb = store.setStatus(b!, 'closed')
    await flush()
    second.resolve(answerOf(allFixture().risks.map((r) => (r.riskId === 'r-1' || r.riskId === 'r-2' ? { ...r, status: 'closed' as const } : r))))
    await wb
    first.resolve(answerOf(allFixture().risks.map((r) => (r.riskId === 'r-1' ? { ...r, status: 'closed' as const } : r))))
    await wa
    expect(store.summaries.find((r) => r.riskId === 'r-2')!.status).toBe('closed')
  })

  it('a filter change during a post-write read: the filtered read lands, no other model leaks in', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    const postWrite = deferred<unknown>()
    const filtered = deferred<unknown>()
    dt.readAll.mockReturnValueOnce(postWrite.promise).mockReturnValueOnce(filtered.promise)
    dt.update.mockResolvedValue(true)
    const write = store.updateRisk(row(), { owner: 'x' })
    await flush()
    const pFiltered = store.fetchAll(['m-2'])
    filtered.resolve(answerOf(allFixture().risks.filter((r) => r.modelId === 'm-2')))
    await pFiltered
    postWrite.resolve(answerOf())
    await write
    expect(store.summaries.map((r) => r.modelId)).toEqual(['m-2'])
    expect(store.readModelIds).toEqual(['m-2'])
    // A later write re-reads with the filter now in force.
    dt.readAll.mockResolvedValueOnce(answerOf(allFixture().risks.filter((r) => r.modelId === 'm-2')))
    await store.updateRisk(allFixture().risks.find((r) => r.modelId === 'm-2')!, { owner: 'y' })
    expect(dt.readAll).toHaveBeenLastCalledWith(['m-2'])
  })

  it('a failed post-write read keeps the rows as failed, and the write still succeeded', async () => {
    const store = useRiskRegisterStore()
    await store.fetchAll()
    dt.readAll.mockRejectedValueOnce(coded('NETWORK'))
    dt.setStatus.mockResolvedValue(true)
    expect(await store.setStatus(row(), 'closed')).toEqual({ ok: true, riskId: 'r-1' })
    expect(store.listState).toBe('failed')
    expect(store.summaries).toHaveLength(5)
    expect(await store.whenListSettled()).toBe(false)
  })

  it('waits for the latest read of a model, not a superseded one', async () => {
    const store = useRiskRegisterStore()
    const a = deferred<unknown>()
    const b = deferred<unknown>()
    dt.read.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    const pa = store.fetchModelRegister('m-1')
    void store.fetchModelRegister('m-1')
    a.resolve(readFixture())
    await pa
    let settled = false
    const waiting = store.whenRegisterSettled('m-1').then(() => { settled = true })
    await flush()
    expect(settled).toBe(false)
    b.resolve(readFixture().slice(0, 1))
    await waiting
    expect(store.registerOf('m-1')).toHaveLength(1)
  })

  it('refuses a second write on a risk while one is in flight', async () => {
    const store = useRiskRegisterStore()
    const pending = deferred<boolean>()
    dt.setStatus.mockReturnValueOnce(pending.promise)
    const first = store.setStatus(row(), 'closed')
    expect(store.isBusy('r-1')).toBe(true)
    expect(await store.deleteRisk(row())).toEqual({ ok: false, reason: 'failed' })
    expect(dt.delete).not.toHaveBeenCalled()
    pending.resolve(true)
    await first
    expect(store.isBusy('r-1')).toBe(false)
  })

  it('links with the evidence key alone', async () => {
    const store = useRiskRegisterStore()
    dt.link.mockResolvedValue(true)
    await store.linkEvidence('r-1', 'm-1', 'exposure:c-1:x-1')
    expect(dt.link).toHaveBeenCalledWith('r-1', { evidenceKey: 'exposure:c-1:x-1' })
  })

  it('reads the new risk refId back after a create', async () => {
    const store = useRiskRegisterStore()
    dt.create.mockResolvedValue('r-2')
    expect(await store.createRisk('m-1', { causeText: 'a', eventText: 'b', impactText: 'c', origin: 'manual' })).toEqual({ ok: true, riskId: 'r-2', refId: 'R-002' })
  })
})
