import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ApolloClient } from '@apollo/client'
import { HiddenEdgeReadError, type HiddenEdgeCandidateOptions, type HiddenEdgeCandidateReply } from '@dethernety/dt-core'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { candidateId } from '../../hidden-edges/contract.js'
import { signDecision, signerFor, type Decision } from '../../hidden-edges/records.js'
import { markSynced, MODEL_ID, syncedModel } from '../../hidden-edges/__tests__/fixture.js'
import { CANDIDATE_TTL_MS, clearReviewCache, isAccepted, localEdits, reviewState, type CandidateReader } from '../review-state.js'

const realHome = process.env.HOME
let tmp: string
let repo: string
let seq = 0
const client = {} as ApolloClient
const RG1 = `rg1:${'ab'.repeat(32)}`

beforeAll(() => {
  // The signing key lives in the home directory: never the real one here.
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'rs-home-')))
})
afterAll(() => {
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = realHome
})
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'rs-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  clearReviewCache()
})
afterEach(() => {
  resetProjectRoot()
  fs.rmSync(tmp, { recursive: true, force: true })
})

/** A reader answering `n` candidates, recording what it was asked. */
function reader(n: number): CandidateReader & { asked: HiddenEdgeCandidateOptions[] } {
  const asked: HiddenEdgeCandidateOptions[] = []
  const read = async (_c: ApolloClient, _m: string, options: HiddenEdgeCandidateOptions): Promise<HiddenEdgeCandidateReply> => {
    asked.push(options)
    return { contract: 1, module: 'dethernety-hidden-edges', version: '0.1.0', table_hash: 'h', regime: { kg: 'kg_absent', reason: 'no_data' }, candidates: Array.from({ length: n }, () => ({})), counts: {} } as unknown as HiddenEdgeCandidateReply
  }
  return Object.assign(read, { asked })
}

const decision = (verb: Decision['verb'], over: Partial<Decision> = {}): Omit<Decision, 'mac'> => ({
  id: candidateId('credential-reuse', 'A', 'D'), kind: 'credential-reuse', source: 'A', target: 'D', verb,
  flow_id: verb === 'accepted' ? 'p-1' : null, technique_ids: ['T1078'], exposure_ids: [], at: '2026-12-01T00:00:00.000Z', ...over,
})
const writeDecisions = (dir: string, decisions: Decision[]) =>
  fs.writeFileSync(path.join(dir, '.dethereal', 'hidden-edges-decisions.json'), JSON.stringify({ version: 1, decisions }))

describe('the review state without a local copy', () => {
  it('counts the platform candidates, narrowed by nothing, and reads no decisions', async () => {
    const read = reader(4)
    const state = await reviewState(client, MODEL_ID, RG1, null, read)
    expect(state).toMatchObject({ openCandidates: 4, decisions: 'none' })
    expect(state.accepted.size).toBe(0)
    expect(read.asked).toEqual([{ excluded: [], include_pending: true }])
  })

  it('keeps the count per model and fingerprint, and asks again when the fingerprint changes', async () => {
    const read = reader(2)
    await reviewState(client, MODEL_ID, RG1, null, read)
    await reviewState(client, MODEL_ID, RG1, null, read)
    expect(read.asked).toHaveLength(1)
    await reviewState(client, MODEL_ID, `rg1:${'cd'.repeat(32)}`, null, read)
    expect(read.asked).toHaveLength(2)
  })

  it(`keeps a count at most ${CANDIDATE_TTL_MS / 1000} s, then asks again`, async () => {
    const read = reader(2)
    let clock = 1_000_000
    const now = () => clock
    await reviewState(client, MODEL_ID, RG1, null, read, now)
    clock += CANDIDATE_TTL_MS - 1
    await reviewState(client, MODEL_ID, RG1, null, read, now)
    expect(read.asked).toHaveLength(1)
    clock += 1
    await reviewState(client, MODEL_ID, RG1, null, read, now)
    expect(read.asked).toHaveLength(2)
  })

  it("keys by the caller's own model-state part: the graph tool's fingerprint and the overview's export hash are kept apart", async () => {
    const read = reader(3)
    await reviewState(client, MODEL_ID, RG1, null, read)
    await reviewState(client, MODEL_ID, `export:${'ef'.repeat(32)}`, null, read)
    await reviewState(client, MODEL_ID, `export:${'ef'.repeat(32)}`, null, read)
    expect(read.asked).toHaveLength(2)
  })

  it('is "not known" when the module is not loaded, refuses, or fails, and keeps no count then', async () => {
    const missing: CandidateReader = async () => { throw new HiddenEdgeReadError('module_not_loaded', 'no module') }
    expect(await reviewState(client, MODEL_ID, RG1, null, missing)).toMatchObject({ openCandidates: null, candidatesUnknown: 'module not loaded' })
    const refused: CandidateReader = async () => ({ contract: 1, module: 'm', version: '1.0.0', refusal: { code: 'busy' } }) as unknown as HiddenEdgeCandidateReply
    expect(await reviewState(client, MODEL_ID, RG1, null, refused)).toMatchObject({ openCandidates: null, candidatesUnknown: 'busy' })
    const broken: CandidateReader = async () => { throw new Error('network') }
    expect(await reviewState(client, MODEL_ID, RG1, null, broken)).toMatchObject({ openCandidates: null, candidatesUnknown: 'failed' })
    const read = reader(1)
    expect((await reviewState(client, MODEL_ID, RG1, null, read)).openCandidates).toBe(1)
  })
})

describe('the review state with a local copy', () => {
  it('counts an accept only when this machine verifies it, and keeps standing decisions out of the candidates', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    const signer = await signerFor(dir, true)
    if (!('key' in signer)) throw new Error('no signer')
    const accepted = signDecision(signer, decision('accepted'))
    const rejected = signDecision(signer, decision('rejected', { id: candidateId('remote-service', 'B', 'D'), kind: 'remote-service', source: 'B' }))
    const forged = { ...signDecision(signer, decision('accepted', { id: candidateId('host-escape', 'A', 'B'), kind: 'host-escape', target: 'B' })), mac: '0'.repeat(64) }
    writeDecisions(dir, [accepted, rejected, forged])
    const read = reader(3)
    const state = await reviewState(client, MODEL_ID, RG1, dir, read)
    expect(state.decisions).toBe('read')
    expect([...state.accepted]).toEqual([accepted.id])
    expect(new Set(read.asked[0]!.excluded)).toEqual(new Set([accepted.id, rejected.id]))
    expect(isAccepted(state, { kind: 'credential-reuse', sourceId: 'A', targetId: 'D' })).toBe(true)
    expect(isAccepted(state, { kind: 'host-escape', sourceId: 'A', targetId: 'B' })).toBe(false)
    expect(isAccepted(state, { kind: null, sourceId: 'A', targetId: 'D' })).toBe(false)
  })

  it('asks again after a decision is written: the count is keyed on the decisions file', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    const read = reader(2)
    await reviewState(client, MODEL_ID, RG1, dir, read)
    const signer = await signerFor(dir, true)
    if (!('key' in signer)) throw new Error('no signer')
    writeDecisions(dir, [signDecision(signer, decision('rejected'))])
    await reviewState(client, MODEL_ID, RG1, dir, read)
    expect(read.asked).toHaveLength(2)
    expect(read.asked[1]!.excluded).toEqual([candidateId('credential-reuse', 'A', 'D')])
  })

  it('does not count candidates when the decisions are unreadable: reviewed edges would read as open', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    fs.writeFileSync(path.join(dir, '.dethereal', 'hidden-edges-decisions.json'), JSON.stringify({ version: 2 }))
    const read = reader(5)
    const state = await reviewState(client, MODEL_ID, RG1, dir, read)
    expect(state).toMatchObject({ openCandidates: null, decisions: 'unreadable' })
    expect(read.asked).toHaveLength(0)
  })
})

describe('the local copy against the platform', () => {
  it('is in step after a push, unpushed after an edit, and can\'t tell from an older hash', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    expect(await localEdits(dir)).toBe('in_step')
    fs.writeFileSync(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [{ id: 'd1', name: 'orders' }] }))
    expect(await localEdits(dir)).toBe('unpushed')
    await markSynced(dir)
    const syncFile = path.join(dir, '.dethereal', 'sync.json')
    const sync = JSON.parse(fs.readFileSync(syncFile, 'utf8')) as Record<string, unknown>
    fs.writeFileSync(syncFile, JSON.stringify({ ...sync, push_content_hash: `sha256:${'0'.repeat(64)}` }))
    expect(await localEdits(dir)).toBe('cant_tell')
  })

  it('can\'t tell for a copy never synced', async () => {
    const dir = await syncedModel(repo, `m${seq++}`)
    fs.rmSync(path.join(dir, '.dethereal', 'sync.json'))
    expect(await localEdits(dir)).toBe('cant_tell')
  })
})
