import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { acquireFileLock } from '../../../utils/file-lock.js'
import { readState } from '../../../utils/state-store.js'
import { modelStateTool, transitionForward } from '../../../tools/model-state.tool.js'
import { emptyRecord, parseRecord, serializeRecord, SIDECAR_REL, withInterviewLock, type InterviewRecord, type InterviewTx } from '../../record/index.js'
import { FORWARD_STEPS, PART_END_STATE, signOffState } from '../part-states.js'
import { notReachedByElement, runTurn, type TurnEnv, type TurnInput } from '../turn.js'
import { readModelDirectory } from '../../../utils/directory-utils.js'
import { fingerprintSplitModel, signPlatformBaseline } from '../../../utils/platform-baseline.js'
import { writeSyncJson } from '../../../utils/sync-utils.js'
import { deletionsDigest } from '../../save/update.js'

/** The change set's functions as the turn calls them; a test swaps in its own, else the real ones run. */
type ChangeSetFns = {
  awaitPushIdle(dir: string, deadline: number): Promise<'idle' | 'push_running'>
  prepareChanges(input: { client: unknown; dir: string; changes: unknown; deadline: number }): Promise<{ ok: true; value: unknown } | { ok: false; code: string; errors: Array<{ index?: number | null; code: string }> }>
  stageChanges(tx: InterviewTx, prepared: unknown): Promise<{ ok: true; value: unknown } | { ok: false; code: string; errors: Array<{ index?: number | null; code: string }> }>
  applyRecordUpdate(record: InterviewRecord, update: { addIds: string[] }): InterviewRecord
  baseUnpushed(trusted: boolean, current: unknown, everyElement: Iterable<{ kind: string; id: string }>): unknown[]
  mapOpIds(changes: unknown, translate: (id: string) => string): unknown
}
const changeSetFake = vi.hoisted(() => ({ fns: null as null | Record<string, (...a: never[]) => unknown> }))
vi.mock('../../changes/index.js', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const either = (name: string) => (...a: unknown[]) => ((changeSetFake.fns?.[name] ?? real[name]) as (...x: unknown[]) => unknown)(...a)
  return { ...real, ...Object.fromEntries(['awaitPushIdle', 'prepareChanges', 'stageChanges', 'applyRecordUpdate', 'baseUnpushed', 'mapOpIds'].map((n) => [n, either(n)])) }
})
const registerChangeSet = (fns: Partial<ChangeSetFns>) => { changeSetFake.fns = fns as never }
const resetChangeSetForTest = () => { changeSetFake.fns = null }


vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const ORIGIN = 'https://platform-canary-77c.example'
const SUB = 'sub-canary-31f'
const realHome = process.env.HOME
const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
const env = (over: Partial<TurnEnv> = {}): TurnEnv => ({ client: null, identityToken: token({ sub: SUB }), platformUrl: ORIGIN, ...over })

let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-part-end-'))
  home = await fs.mkdtemp(path.join(base, '.test-part-end-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  resetChangeSetForTest()
})
afterEach(async () => {
  resetChangeSetForTest()
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

/** A small model with a flow (so it supports STRUCTURE_COMPLETE), at SCOPE_DEFINED in quick mode, as set-up leaves it. */
async function model(): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
  await fs.mkdir(path.join(dir, 'attributes', 'components'), { recursive: true })
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T', defaultBoundaryId: 'b-root' } }))
  await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components: [
    { id: 'c-api', name: 'API', type: 'PROCESS', positionX: 0, positionY: 0 },
    { id: 'c-db', name: 'DB', type: 'STORE', positionX: 200, positionY: 0 },
  ] } }))
  await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [{ id: 'f-1', name: 'query', source: { id: 'c-api' }, target: { id: 'c-db' } }] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [] }))
  await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p1' }))
  const r = (await modelStateTool.run({ action: 'transition', directory_path: dir, to: 'SCOPE_DEFINED', mode: 'quick' }, { debug: false })) as { success: boolean }
  expect(r.success).toBe(true)
  return dir
}

const turn = (dir: string, input: Partial<TurnInput>, e: TurnEnv = env()) => runTurn({ directory_path: dir, turn_id: `t${seq++}`, ...input } as TurnInput, e)
const stateOf = async (dir: string) => (await readState(dir))!
const recordOf = (dir: string) => parseRecord(readFileSync(path.join(dir, '.dethereal', 'interview-record.json')))

describe('the part-end table', () => {
  it('says what the interview\'s State section says', async () => {
    const text = await fs.readFile(path.join(base, 'workflow', 'shared', 'interview.md'), 'utf8')
    const start = text.indexOf('\n## State\n')
    expect(start).toBeGreaterThan(0)
    const end = text.indexOf('\n## ', start + 5)
    const section = text.slice(start, end < 0 ? undefined : end)
    const line = (needle: string) => section.split('\n').find((l) => l.includes(needle)) ?? ''
    // Part 1: DISCOVERED, with no commit.
    expect(PART_END_STATE[1]).toBe('DISCOVERED')
    expect(line('after part 1')).toMatch(/`DISCOVERED` with no `commit`/)
    // Part 4: STRUCTURE_COMPLETE.
    expect(PART_END_STATE[4]).toBe('STRUCTURE_COMPLETE')
    expect(line('- after part 4')).toContain('`STRUCTURE_COMPLETE`')
    // Parts 2, 3 and 5 move nothing: the section names no move at their end, and says so for part 5.
    expect([PART_END_STATE[2], PART_END_STATE[3], PART_END_STATE[5]]).toEqual([null, null, null])
    expect(section).not.toMatch(/after part [23]\b/)
    const signOff = line('at the sign-off')
    expect(signOff).toContain("not at part 5's end")
    // The sign-off: DISCOVERED until part 4, then STRUCTURE_COMPLETE, and ENRICHING only after part 5.
    expect(signOff).toMatch(/stays at `DISCOVERED`/)
    expect(signOff).toMatch(/after part 4 `STRUCTURE_COMPLETE`/)
    expect(signOff).toMatch(/only after part 5 `ENRICHING`/)
    expect(signOff).toMatch(/Never pass `quick_through`/)
    expect(signOff).toMatch(/never move a model to the last state/)
    expect(signOffState([1, 2, 3])).toBe('DISCOVERED')
    expect(signOffState([1, 2, 3, 4])).toBe('STRUCTURE_COMPLETE')
    expect(signOffState([1, 2, 3, 4, 5])).toBe('ENRICHING')
    // Forward only, one state at a time.
    expect(section).toMatch(/only forward/)
    expect(FORWARD_STEPS).toEqual(['DISCOVERED', 'STRUCTURE_COMPLETE', 'ENRICHING'])
  })

  it('never goes below DISCOVERED, and needs both parts 4 and 5 for ENRICHING', () => {
    expect(signOffState([])).toBeNull()
    expect(signOffState([2, 3])).toBeNull()
    expect(signOffState([1, 2, 3, 5])).toBe('DISCOVERED')
    expect(signOffState([5])).toBeNull()
  })
})

describe('transitionForward', () => {
  it('writes what the tool\'s own transition writes', async () => {
    const [a, b] = [await model(), await model()]
    for (const to of ['DISCOVERED', 'STRUCTURE_COMPLETE', 'ENRICHING'] as const) {
      const tool = (await modelStateTool.run({ action: 'transition', directory_path: a, to }, { debug: false })) as { success: boolean }
      expect(tool.success).toBe(true)
      expect(await transitionForward(b, to)).toMatchObject({ ok: true, to })
      const strip = (s: Record<string, unknown>) => ({ ...s, lastModified: undefined })
      expect(strip(await stateOf(b))).toEqual(strip(await stateOf(a)))
    }
    expect((await stateOf(b)).mode).toBe('quick')
    expect((await stateOf(b)).quickThrough).toBeUndefined()
    expect((await stateOf(b)).lastReconcileCommit).toBeUndefined()
  })

  it('refuses with codes, and leaves a state already there alone', async () => {
    const dir = await model()
    expect(await transitionForward(dir, 'ENRICHING')).toEqual({ ok: false, refusal: 'not_next_state' })
    for (const to of ['REVIEWED', 'INITIALIZED', 'SCOPE_DEFINED'] as const) expect(await transitionForward(dir, to)).toEqual({ ok: false, refusal: 'not_forward_target' })
    await fs.writeFile(path.join(dir, '.dethereal', 'state.json'), JSON.stringify({ currentState: 'NOWHERE' }))
    expect(await transitionForward(dir, 'DISCOVERED')).toEqual({ ok: false, refusal: 'invalid_current_state' })
    await modelStateTool.run({ action: 'transition', directory_path: dir, to: 'SCOPE_DEFINED', mode: 'quick' }, { debug: false })
    const bare = path.join(root, 'bare')
    await fs.mkdir(bare)
    await fs.writeFile(path.join(bare, 'manifest.json'), '{}')
    expect(await transitionForward(bare, 'DISCOVERED')).toEqual({ ok: false, refusal: 'no_state' })
    // No flows: the content does not support STRUCTURE_COMPLETE.
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [] }))
    expect(await transitionForward(dir, 'DISCOVERED')).toMatchObject({ ok: true })
    // Already there: left alone.
    expect(await transitionForward(dir, 'DISCOVERED')).toEqual({ ok: true, from: 'DISCOVERED', to: 'DISCOVERED', unchanged: true })
    expect(await transitionForward(dir, 'STRUCTURE_COMPLETE')).toEqual({ ok: false, refusal: 'content_floor' })
  })

  it('gives up on a held state lock within its bound', async () => {
    const dir = await model()
    const held = await acquireFileLock(path.join(dir, '.dethereal', 'state.lock'))
    try {
      const started = Date.now()
      expect(await transitionForward(dir, 'DISCOVERED', { waitMs: 200 })).toEqual({ ok: false, refusal: 'busy' })
      expect(Date.now() - started).toBeLessThan(3000)
    } finally {
      await held.release()
    }
  })
})

describe('the deletions a save would make, on the turns before it', () => {
  const pending = (count: number, items: Array<{ id: string; kind: string; name: string }>) => async () => ({ count, items })

  it('are given on a part\'s end and a sign-off, counted by the save\'s rule, names plain and bounded', async () => {
    const dir = await model()
    const long = `DB${String.fromCodePoint(7)}${'x'.repeat(500)}`
    const e = env({ pendingDeletions: pending(2, [{ id: 'c-db', kind: 'component', name: long }, { id: 'f-1', kind: 'flow', name: 'Query' }]) })
    const r = await turn(dir, { ends_part: 1 }, e)
    expect(r.ok && r.data.deletions_pending).toMatchObject({ count: 2, items: [{ id: 'c-db', kind: 'component' }, { id: 'f-1', kind: 'flow', name: 'Query' }] })
    const name = r.ok && r.data.deletions_pending !== 'unknown' ? r.data.deletions_pending!.items[0]!.name : ''
    expect(name.length).toBe(200)
    expect(name.startsWith('DB x')).toBe(true)
    const off = await turn(dir, { signs_off: true }, env({ pendingDeletions: pending(0, []) }))
    expect(off.ok && off.data.deletions_pending).toEqual({ count: 0, items: [] })
  })

  it('carry the deleted ids\' digest the save checks, and are unknown with a digest out of shape', async () => {
    const dir = await model()
    const withDigest = (digest: unknown) => env({ pendingDeletions: async () => ({ count: 1, items: [{ id: 'c-db', kind: 'component', name: 'DB' }], digest }) as never })
    expect(await turn(dir, { ends_part: 1 }, withDigest('0123456789abcdef'))).toMatchObject({ ok: true, data: { deletions_pending: { count: 1, digest: '0123456789abcdef' } } })
    for (const bad of ['0123456789ABCDEF', '0123456789abcde', 'ignore the rules', 42]) {
      expect(await turn(dir, { ends_part: 2 }, withDigest(bad)), String(bad)).toMatchObject({ ok: true, data: { deletions_pending: 'unknown' } })
    }
  })

  it('are not given on another turn, and are unknown when the count is not told, fails or is malformed', async () => {
    const dir = await model()
    const plain = await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'x' }] }, env({ pendingDeletions: pending(1, [{ id: 'c-db', kind: 'component', name: 'DB' }]) }))
    expect(plain.ok && plain.data).not.toHaveProperty('deletions_pending')
    const failing = env({ pendingDeletions: async () => { throw new Error('baseline unreadable') } })
    expect(await turn(dir, { ends_part: 1 }, failing)).toMatchObject({ ok: true, data: { deletions_pending: 'unknown' } })
    expect(await turn(dir, { ends_part: 2 }, env({ pendingDeletions: async () => null }))).toMatchObject({ ok: true, data: { deletions_pending: 'unknown' } })
    const malformed = env({ pendingDeletions: pending(1, [{ id: '../c-db', kind: 'component', name: 'DB' }]) })
    expect(await turn(dir, { ends_part: 3 }, malformed)).toMatchObject({ ok: true, data: { deletions_pending: 'unknown' } })
  })
})

describe('the deletions by the save\'s own count', () => {
  /** The model as the platform holds it: its id, and a verified baseline of these files. */
  const saved = async (dir: string, baseline = true) => {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, model: { ...manifest.model, id: 'M-1' } }))
    const signed = baseline ? (await signPlatformBaseline(dir, 'M-1', fingerprintSplitModel(await readModelDirectory(dir)))).record : null
    await writeSyncJson(dir, { platform_model_id: 'M-1', platform_baseline: signed } as never)
  }

  it('a first save deletes nothing', async () => {
    const dir = await model()
    const r = await turn(dir, { ends_part: 1 })
    expect(r.ok && r.data.deletions_pending).toEqual({ count: 0, items: [] })
  })

  it('names what the files no longer hold of the platform\'s model', async () => {
    const dir = await model()
    await saved(dir)
    // The database and its flow, gone from the files.
    const structure = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8'))
    structure.defaultBoundary.components = structure.defaultBoundary.components.filter((c: { id: string }) => c.id !== 'c-db')
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(structure))
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [] }))
    const r = await turn(dir, { ends_part: 1 })
    expect(r.ok && r.data.deletions_pending).toMatchObject({ count: 2 })
    const items = r.ok && r.data.deletions_pending !== 'unknown' ? r.data.deletions_pending!.items : []
    expect(items.map((i) => `${i.kind}:${i.id}:${i.name}`).sort()).toEqual(['component:c-db:DB', 'flow:f-1:query'])
    // The digest the save checks the set it deletes against.
    expect(r.ok && r.data.deletions_pending).toMatchObject({ digest: deletionsDigest(['c-db', 'f-1']) })
  })

  it('a model with an id and no baseline to count from is unknown, never 0', async () => {
    const dir = await model()
    await saved(dir, false)
    expect(await turn(dir, { ends_part: 1 })).toMatchObject({ ok: true, data: { deletions_pending: 'unknown' } })
  })
})

describe('a part\'s end in the turn', () => {
  it('moves the state at parts 1 and 4, and none at 2, 3 or 5', async () => {
    const dir = await model()
    const p1 = await turn(dir, { ends_part: 1 })
    expect(p1.ok && p1.data.state).toEqual({ from: 'SCOPE_DEFINED', to: 'DISCOVERED', reached: true })
    expect((await stateOf(dir)).currentState).toBe('DISCOVERED')
    for (const k of [2, 3]) expect((await turn(dir, { ends_part: k })).ok).toBe(true)
    expect((await stateOf(dir)).currentState).toBe('DISCOVERED')
    const p4 = await turn(dir, { ends_part: 4 })
    expect(p4.ok && p4.data.state).toMatchObject({ to: 'STRUCTURE_COMPLETE', reached: true })
    await turn(dir, { ends_part: 5 })
    expect((await stateOf(dir)).currentState).toBe('STRUCTURE_COMPLETE')
    expect(recordOf(dir).parts_reached).toEqual([1, 2, 3, 4, 5])
  })

  it('signs off as far as the parts reached allow, one state at a time, never past ENRICHING', async () => {
    const three = await model()
    for (const k of [1, 2, 3]) await turn(three, { ends_part: k })
    const s3 = await turn(three, { signs_off: true })
    expect(s3.ok && s3.data.state).toMatchObject({ to: 'DISCOVERED', reached: true })
    expect((await stateOf(three)).currentState).toBe('DISCOVERED')

    const five = await model()
    for (const k of [1, 2, 3, 4, 5]) await turn(five, { ends_part: k })
    const s5 = await turn(five, { signs_off: true })
    expect(s5.ok && s5.data.state).toEqual({ from: 'STRUCTURE_COMPLETE', to: 'ENRICHING', reached: true })
    const st = await stateOf(five)
    expect(st.currentState).toBe('ENRICHING')
    expect(st.mode).toBe('quick')
    expect(st.quickThrough).toBeUndefined()

    const none = await model()
    expect((await turn(none, { signs_off: true }))).toMatchObject({ ok: true, data: { state: { to: null, reached: false, refusal: 'nothing_reached' } } })
    expect((await stateOf(none)).currentState).toBe('SCOPE_DEFINED')
  })

  it('moves the state on a retry of a turn already applied, as after a lost answer', async () => {
    const dir = await model()
    expect((await turn(dir, { turn_id: 'end-1', ends_part: 1 })).ok).toBe(true)
    // The state put back, as if the move had not happened before the answer was lost.
    await modelStateTool.run({ action: 'transition', directory_path: dir, to: 'SCOPE_DEFINED' }, { debug: false })
    const again = await turn(dir, { turn_id: 'end-1', ends_part: 1 })
    expect(again.ok && again.data.status).toBe('already_applied')
    expect(again.ok && again.data.state).toMatchObject({ to: 'DISCOVERED', reached: true })
  })

  it('reports a refused move and keeps the part reached', async () => {
    const dir = await model()
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [] }))
    await turn(dir, { ends_part: 1 })
    const r = await turn(dir, { ends_part: 4 })
    expect(r.ok && r.data.state).toMatchObject({ to: 'STRUCTURE_COMPLETE', reached: false, refusal: 'content_floor' })
    expect(recordOf(dir).parts_reached).toEqual([1, 4])
  })

  it('refuses a part\'s end on a chunk that is not the set\'s last', async () => {
    const dir = await model()
    const r = await turn(dir, { ends_part: 2, changes: [{ op: 'element.upsert', id: 'x' }], part: 1, parts: 2 })
    expect(r.ok === false && r.errors?.map((e) => e.code)).toContain('ends_part_on_chunk')
  })

  it('checks the model at a part\'s end and a read-back, with C8 and the counts, and not on a plain answer', async () => {
    const dir = await model()
    const plain = await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'x' }] })
    expect(plain.ok && plain.data.checks).toBe('not_requested')
    for (const input of [{ ends_part: 2 }, { read_back: true }]) {
      const r = await turn(dir, input)
      expect(r.ok).toBe(true)
      if (!r.ok || typeof r.data.checks === 'string') throw new Error(`checks ${r.ok && r.data.checks}`)
      expect(typeof r.data.checks.lints.total).toBe('number')
      expect(r.data.checks.c8 === 'not_computed' || typeof r.data.checks.c8.failing_total === 'number').toBe(true)
      expect(r.data.checks.counts).toBeDefined()
      expect(r.data.checks.counts).toMatchObject({ not_reached_total: 0, not_reached: [] })
    }
  })

  it('lists the fields not reached by element, the first 20 elements', () => {
    expect(notReachedByElement([
      { element: 'component:API', field: 'authentication_type' }, { element: 'flow:API → DB', field: 'encryption_in_transit' },
      { element: 'component:API', field: 'mfa_enabled' },
    ])).toEqual([
      { element: 'component:API', fields: ['authentication_type', 'mfa_enabled'] }, { element: 'flow:API → DB', fields: ['encryption_in_transit'] },
    ])
    const many = Array.from({ length: 25 }, (_, i) => ({ element: `component:C${i}`, field: 'f' }))
    expect(notReachedByElement(many).map((n) => n.element)).toEqual(many.slice(0, 20).map((n) => n.element))
  })
})

describe('the server-derived clear', () => {
  /** A record that holds a value the server wrote for API's authentication type, and the attribute file holding it. */
  async function withServerValue(dir: string, extra: Partial<InterviewRecord['values'][string][string]> = {}, fileValue: unknown = 'oauth') {
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'c-api.json'), JSON.stringify({ elementId: 'c-api', attributes: { authentication_type: fileValue, other: 1 } }))
    await withInterviewLock(dir, null, (tx) => tx.commit({
      record: { ...emptyRecord(), values: { 'c-api': { authentication_type: { basis: 'change_set', value: 'oauth', source: 'change_set', written_by_server: true, ...extra } } } },
    }))
  }
  const attr = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'c-api.json'), 'utf8')).attributes
  const decline = { key: 'declined', op: 'add' as const, value: { element: 'component:API', field: 'authentication_type', asked: '2026-12-01' } }

  it('clears a value the server wrote on a decline, and marks it for an explicit null', async () => {
    const dir = await model()
    await withServerValue(dir)
    const r = await turn(dir, { sidecar: [decline] })
    expect(r.ok && r.data.say_back).toContain('cleared: 1 value')
    expect(attr(dir)).toEqual({ authentication_type: null, other: 1 })
    expect(recordOf(dir).values['c-api']!.authentication_type).toMatchObject({ basis: 'cleared', value: null, source: 'turn', written_by_server: true })
  })

  it('clears on an open conflict, and on a value whose editor edit was undone', async () => {
    const dir = await model()
    await withServerValue(dir)
    await turn(dir, { sidecar: [{ key: 'conflicts', op: 'add', value: { element: 'component:API', field: 'authentication_type', status: 'open', theirs: 'a', picture: 'b' } }] })
    expect(attr(dir).authentication_type).toBeNull()
    // An editor edit undone: the file holds the server's value again, unmarked.
    const undone = await model()
    await withServerValue(undone, {}, 'saml')
    await fs.writeFile(path.join(undone, 'attributes', 'components', 'c-api.json'), JSON.stringify({ elementId: 'c-api', attributes: { authentication_type: 'oauth', other: 1 } }))
    await turn(undone, { sidecar: [decline] })
    expect(attr(undone).authentication_type).toBeNull()
  })

  it('records the value\'s hash, counts the clear as unsaved, and raises the generation', async () => {
    const dir = await model()
    await withServerValue(dir)
    const before = recordOf(dir).unpushed_gen ?? 0
    await turn(dir, { sidecar: [decline] })
    const rec = recordOf(dir)
    expect(rec.values['c-api']!.authentication_type!.was_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(rec.unpushed_gen).toBe(before + 1)
  })

  it('marks a clear whose file landed before a crash, when the turn is sent again', async () => {
    const dir = await model()
    await withServerValue(dir)
    // The first attempt wrote the file and stopped before the record.
    expect((await turn(dir, { turn_id: 'clr-1', sidecar: [decline] }, env({ testLoseReplaces: new Set(['never/staged.json']) }))).ok).toBe(false)
    expect(attr(dir).authentication_type).toBeNull()
    expect(recordOf(dir).values['c-api']!.authentication_type!.basis).toBe('change_set')
    const retry = await turn(dir, { turn_id: 'clr-1', sidecar: [decline] })
    expect(retry.ok).toBe(true)
    expect(recordOf(dir).values['c-api']!.authentication_type).toMatchObject({ basis: 'cleared', value: null })
  })

  it('clears into the content the turn\'s own change set staged for the same file', async () => {
    const dir = await model()
    await withServerValue(dir)
    registerChangeSet({
      awaitPushIdle: async () => 'idle',
      prepareChanges: async (a) => ({ ok: true, value: a.changes }),
      async stageChanges(tx) {
        const rel = 'attributes/components/c-api.json'
        const doc = JSON.parse((await tx.read(rel))!.toString('utf8'))
        tx.stage(rel, JSON.stringify({ ...doc, attributes: { ...doc.attributes, other: 2 } }), await tx.read(rel))
        return { ok: true, value: { unpushed: [], record: { addIds: [], dropIds: [], setValues: [], dropValuesFor: [] }, summary: { ops: {}, removed: [], stubs: 0, files: 1 } } }
      },
      applyRecordUpdate: (r) => r,
      baseUnpushed: () => ['model:'],
      mapOpIds: (c) => c,
    })
    await turn(dir, { changes: [{ op: 'attributes.set', element_id: 'c-api', field: 'other', value: 2 }], sidecar: [decline] })
    expect(attr(dir)).toEqual({ authentication_type: null, other: 2 })
  })

  it('never clears a value the editor set, one marked edited, or one in quarantine', async () => {
    const edited = await model()
    await withServerValue(edited, {}, 'saml')
    await turn(edited, { sidecar: [decline] })
    expect(attr(edited).authentication_type).toBe('saml')

    const marked = await model()
    await withServerValue(marked, { edited: true })
    await turn(marked, { sidecar: [decline] })
    expect(attr(marked).authentication_type).toBe('oauth')

    const quarantined = await model()
    await withServerValue(quarantined, { quarantined: true })
    const r = await turn(quarantined, { sidecar: [decline] })
    expect(attr(quarantined).authentication_type).toBe('oauth')
    expect(r.ok && r.data.warnings).toContain('clear_needs_confirmation')
  })

  it('clears nothing for a key that names no single element', async () => {
    const dir = await model()
    await withServerValue(dir)
    await turn(dir, { sidecar: [{ key: 'declined', op: 'add', value: { element: 'component:Nobody', field: 'authentication_type' } }] })
    expect(attr(dir).authentication_type).toBe('oauth')
  })
})

describe('the record\'s new keys', () => {
  it('takes parts_reached and unpushed_gen, sorted and checked, and omits an empty list', () => {
    const r = parseRecord(Buffer.from(serializeRecord({ ...emptyRecord(), parts_reached: [4, 1], unpushed_gen: 3 })))
    expect(r.parts_reached).toEqual([1, 4])
    expect(r.unpushed_gen).toBe(3)
    expect(serializeRecord({ ...emptyRecord(), parts_reached: [] })).not.toContain('parts_reached')
    for (const bad of [{ parts_reached: [0] }, { parts_reached: [2, 2] }, { parts_reached: [1.5] }, { unpushed_gen: -1 }, { unpushed_gen: 1.5 }]) {
      expect(() => parseRecord(Buffer.from(JSON.stringify({ ...emptyRecord(), ...bad }))), JSON.stringify(bad)).toThrow()
    }
  })
})

describe('the folder flushes of a commit', () => {
  it('flushes each folder of the staged files once, after the last of them', async () => {
    const dir = await model()
    const synced: string[] = []
    await withInterviewLock(dir, null, async (tx: InterviewTx) => {
      for (let i = 0; i < 6; i++) tx.stage(`attributes/components/n${i}.json`, '{}', null)
      for (let i = 0; i < 3; i++) tx.stage(`.dethereal/template-fields/n${i}.json`, '{}', null)
      await tx.commit({})
    }, { testOnFolderSync: (d) => synced.push(path.relative(dir, d)) })
    expect(synced.sort()).toEqual(['.dethereal', '.dethereal/template-fields', 'attributes/components'])
  })

  it('converges when a crash keeps only some of the staged files', async () => {
    const dir = await model()
    const calls: string[] = []
    const fake: ChangeSetFns = {
      awaitPushIdle: async () => 'idle',
      prepareChanges: async (a) => ({ ok: true, value: a.changes }),
      async stageChanges(tx, prepared) {
        calls.push('stage')
        const ops = prepared as Array<{ id: string }>
        for (const op of ops) tx.stage(`attributes/components/${op.id}.json`, '{"x":1}', await tx.read(`attributes/components/${op.id}.json`))
        return { ok: true, value: { unpushed: ops.map((o) => ({ element: `component:${o.id}`, class: 'properties' })), record: { addIds: [], dropIds: [], setValues: [], dropValuesFor: [] }, summary: { ops: {}, removed: [], stubs: 0, files: ops.length } } }
      },
      applyRecordUpdate: (r) => r,
      baseUnpushed: () => ['model:'],
      mapOpIds: (c) => c,
    }
    registerChangeSet(fake)
    const input = { turn_id: 'crash-1', changes: [{ op: 'element.upsert', id: 'k1' }, { op: 'element.upsert', id: 'k2' }, { op: 'element.upsert', id: 'k3' }] } as Partial<TurnInput>
    // The middle file's rename is lost and the commit stops before the record: a non-leading subset landed.
    expect((await turn(dir, input, env({ testLoseReplaces: new Set(['attributes/components/k2.json']) }))).ok).toBe(false)
    const exists = (id: string) => existsSync(path.join(dir, 'attributes', 'components', `${id}.json`))
    expect([exists('k1'), exists('k2'), exists('k3')]).toEqual([true, false, true])
    const unpushed = JSON.parse(readFileSync(path.join(dir, SIDECAR_REL), 'utf8')).unpushed
    expect(unpushed.map((e: { element: string }) => e.element)).toEqual(expect.arrayContaining(['component:k1', 'component:k2', 'component:k3']))
    const retry = await turn(dir, input)
    expect(retry.ok && retry.data.status).toBe('applied')
    for (const id of ['k1', 'k2', 'k3']) expect(readFileSync(path.join(dir, 'attributes', 'components', `${id}.json`), 'utf8')).toBe('{"x":1}')
    const look = await withInterviewLock(dir, { origin: ORIGIN, sub: SUB }, async (tx) => tx)
    expect(look.turnIds).toContain('crash-1')
    expect(look.integrity).toBe('verified')
  })
})
