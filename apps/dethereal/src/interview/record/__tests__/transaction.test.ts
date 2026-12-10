import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { detachFromLocks, StateFileError, updateDetherealJson, withSettlementLock } from '../../../utils/state-store.js'
import {
  emptyRecord,
  InterviewJournalError,
  journalBinding,
  readRecordFile,
  RECORD_REL,
  serializeRecord,
  SIDECAR_REL,
  withInterviewLock,
  type InterviewRecord,
  type InterviewTx,
} from '../index.js'
import { journalFile, JournalLocationError } from '../journal.js'

vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const ORIGIN = 'https://platform-canary-91f2.example'
const SUB = 'sub-canary-7f3a1c'
const B = { origin: ORIGIN, sub: SUB }
const realHome = process.env.HOME

let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-interview-'))
  home = await fs.mkdtemp(path.join(base, '.test-interview-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

async function model(at = root): Promise<string> {
  const dir = path.join(at, `m${seq++}`)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'manifest.json'), '{"name":"m"}')
  return dir
}

const tx = <T>(dir: string, fn: (t: InterviewTx) => Promise<T>, binding: typeof B | null = B, options = {}) => withInterviewLock(dir, binding, fn, options)
const look = (dir: string, binding: typeof B | null = B) => tx(dir, async (t) => t, binding)
const file = (dir: string, rel: string) => readFileSync(path.join(dir, rel), 'utf8')
/** This machine's journal file for a model folder, and its text. */
const journalOf = async (dir: string) => journalFile(dir, await fs.realpath(dir))
const journalText = async (dir: string) => readFileSync(await journalOf(dir), 'utf8')

function withValue(): InterviewRecord {
  return {
    ...emptyRecord(),
    ids: [{ local: 'c-api' }],
    values: { 'c-api': { mfa_enabled: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } } },
  }
}

/** A model whose record, sidecar and journal the server wrote. */
async function written(): Promise<string> {
  const dir = await model()
  await tx(dir, (t) => t.commit({ record: withValue(), sidecarPatch: { stage: 'p1' }, server: { unpushed: ['c-api'], platform_ids: {}, asked: [] }, push: { step: 'files' }, turnId: 't1' }))
  return dir
}

async function errorOf(p: Promise<unknown>): Promise<StateFileError> {
  const err = await p.then(() => undefined, (e) => e)
  expect(err).toBeInstanceOf(StateFileError)
  return err as StateFileError
}

describe('a transaction', () => {
  it('writes the three files, and reads them back verified and trusted', async () => {
    const dir = await written()
    const t = await look(dir)
    expect(t.integrity).toBe('verified')
    expect(t.serverKeysTrusted).toBe(true)
    expect(t.sidecarEdited).toBe(false)
    expect(t.record.values['c-api']!.mfa_enabled).not.toHaveProperty('quarantined')
    expect(t.sidecar).toMatchObject({ stage: 'p1', unpushed: ['c-api'] })
    expect(t.push).toEqual({ status: 'ok', body: { step: 'files' } })
    expect(t.turnIds).toEqual(['t1'])
  })

  it('keeps the journal out of the project, in this machine\'s state folder; an old one in the project is never read', async () => {
    const dir = await written()
    const journal = await journalOf(dir)
    expect(journal.startsWith(path.join(home, '.dethernety', 'interview'))).toBe(true)
    expect(existsSync(journal)).toBe(true)
    expect(existsSync(path.join(dir, '.dethereal', 'interview-journal.json'))).toBe(false)
    expect(file(dir, '.dethereal/.gitignore').split('\n')).not.toContain('interview-journal.json')
    // A journal file planted where the old one lived changes nothing.
    await fs.writeFile(path.join(dir, '.dethereal', 'interview-journal.json'), JSON.stringify({ version: 2, record: null, push: { origin: ORIGIN, sub: SUB, body: { step: 'planted' } }, turns: [] }))
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
  })

  it('puts no origin, identity, time or token in any project file it writes', async () => {
    const dir = await written()
    for (const rel of [RECORD_REL, SIDECAR_REL]) {
      const text = file(dir, rel)
      expect(text).not.toContain(SUB)
      expect(text).not.toContain('platform-canary')
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}/)
    }
    expect(file(dir, RECORD_REL)).not.toContain('turn')
  })

  it('refuses a journal this machine\'s state folder would put inside the project', async () => {
    const dir = await model()
    process.env.HOME = path.join(root, 'home-in-project')
    await fs.mkdir(process.env.HOME, { recursive: true })
    await expect(look(dir)).rejects.toMatchObject({ code: 'journal_in_project' })
    await expect(look(dir)).rejects.toBeInstanceOf(JournalLocationError)
  })

  it('writes nothing when nothing changes', async () => {
    const dir = await written()
    const before = await journalText(dir)
    expect(await tx(dir, (t) => t.commit({}))).toEqual({ written: [], removed: [], warnings: [] })
    expect(await journalText(dir)).toBe(before)
  })

  it('commits once, and not after its function returns', async () => {
    const dir = await model()
    let kept: InterviewTx | undefined
    await tx(dir, async (t) => {
      kept = t
      await t.commit({ turnId: 'a' })
      await expect(t.commit({ turnId: 'b' })).rejects.toBeInstanceOf(StateFileError)
    })
    await expect(kept!.commit({ turnId: 'c' })).rejects.toBeInstanceOf(StateFileError)
  })
})

describe('record integrity', () => {
  it('reads a record edited outside the server as changed, its values quarantined', async () => {
    const dir = await written()
    const r = JSON.parse(file(dir, RECORD_REL))
    r.values['c-api'].mfa_enabled.value = false
    await fs.writeFile(path.join(dir, RECORD_REL), JSON.stringify(r))
    const t = await look(dir)
    expect(t.integrity).toBe('changed')
    expect(t.record.values['c-api']!.mfa_enabled).toMatchObject({ quarantined: true, value: false })
    expect(t.serverKeysTrusted).toBe(false)
  })

  it('keeps the quarantine in the bytes it writes next', async () => {
    const dir = await written()
    await fs.rm(await journalOf(dir))
    expect((await look(dir)).integrity).toBe('none')
    await tx(dir, (t) => t.commit({ turnId: 't9' }))
    const t = await look(dir)
    expect(t.integrity).toBe('verified')
    expect(t.record.values['c-api']!.mfa_enabled!.quarantined).toBe(true)
    // A value the server writes again loses its quarantine.
    await tx(dir, (x) => x.commit({ record: { ...x.record, values: { 'c-api': { mfa_enabled: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true } } } } }))
    expect((await look(dir)).record.values['c-api']!.mfa_enabled!.quarantined).toBeUndefined()
  })

  it('makes a fact from a record it can\'t vouch for confirm nothing, showing nothing, until it is restated', async () => {
    const dir = await written()
    const sign = { id: 'g_staff', name: 'staff', elements: ['c-staff'] }
    const facts = [
      { id: 'f_1', kind: 'sign_in' as const, words: 'staff sign in through Entra', certainty: 'seen' as const, state: 'confirmed' as const, user_groups: ['g_staff'],
        confirmed: [{ elementId: 'c-api', how: 'carried' as const }], shown: ['c-api'], exceptions: [], likely_different: [],
        controls: [
          { key: 'k-1', classId: 'cls-1', name: 'MFA', class: { name: 'MFA' }, fields: {}, supports: ['c-api'], pushed: 'created' as const, controlId: 'P-CTL' },
          { key: 'k-2', classId: 'cls-2', name: 'WAF', class: { name: 'WAF' }, fields: {}, supports: ['c-api'], pushed: 'none' as const },
        ] },
      { id: 'f_0', kind: 'logging' as const, words: 'old', certainty: 'seen' as const, state: 'retracted' as const, confirmed: [], shown: [], exceptions: [], likely_different: [] },
    ]
    await tx(dir, (x) => x.commit({ record: { ...x.record, facts, groups: [sign], facts_turn: 'turn-next' } }))
    expect((await look(dir)).record.facts!.find((f) => f.id === 'f_1')!.quarantined).toBeUndefined()
    await fs.rm(await journalOf(dir))
    const t = await look(dir)
    expect(t.integrity).toBe('none')
    expect(t.record.facts!.find((f) => f.id === 'f_1')).toMatchObject({ quarantined: true, shown: [], confirmed: [{ elementId: 'c-api', how: 'carried' }] })
    expect(t.record.facts!.find((f) => f.id === 'f_0')!.quarantined).toBeUndefined()
    // No turn named by a record this machine didn't write is taken as applied.
    expect(t.record.facts_turn).toBeUndefined()
    // A control with a platform reference is re-checked before any use.
    expect(t.record.facts!.find((f) => f.id === 'f_1')!.controls).toEqual([
      expect.objectContaining({ key: 'k-1', quarantined: true }),
      expect.not.objectContaining({ quarantined: true }),
    ])
    // The mark is kept in the bytes written next.
    await tx(dir, (x) => x.commit({ turnId: 't9' }))
    expect((await look(dir)).record.facts!.find((f) => f.id === 'f_1')!.quarantined).toBe(true)
  })

  it('reads a clone (no journal) as none of this machine\'s, and keeps the person\'s statements', async () => {
    const dir = await written()
    await fs.rm(await journalOf(dir))
    const t = await look(dir)
    expect(t.integrity).toBe('none')
    expect(t.record.ids).toEqual([{ local: 'c-api' }])
    expect(t.serverKeysTrusted).toBe(false)
    expect(t.turnIds).toEqual([])
    expect(t.push).toEqual({ status: 'absent' })
  })

  it('never lets a failed write vouch for a record planted outside the server', async () => {
    const dir = await written()
    const planted = withValue()
    planted.values['c-api']!.mfa_enabled!.value = false
    await fs.writeFile(path.join(dir, RECORD_REL), serializeRecord(planted))
    // Step 1 (the journal) lands; the sidecar write after it fails.
    await expect(tx(dir, (t) => t.commit({ sidecarPatch: { stage: 'p2' } }), B, { failAfterReplaces: 0 })).rejects.toBeInstanceOf(StateFileError)
    expect((await look(dir)).integrity).not.toBe('verified')
  })

  it.each([0, 1, 2])('survives a crash after %i project writes of a verified commit, still verified', async (n) => {
    const dir = await written()
    const commit = (t: InterviewTx) => {
      t.stage('attributes/components/c-new.json', '{"attributes":{}}', null)
      return t.commit({ record: { ...t.record, ids: [...t.record.ids, { local: 'c-new' }] }, sidecarPatch: { stage: 'p2' }, server: { unpushed: ['c-api', 'c-new'] } })
    }
    await expect(tx(dir, commit, B, { failAfterReplaces: n })).rejects.toBeInstanceOf(StateFileError)
    const t = await look(dir)
    expect(t.integrity).toBe('verified')
    expect(t.sidecarEdited).toBe(false)
    if (n === 1) {
      // The sidecar's unpushed landed ahead of the file it names: a full push, never a lost one.
      expect(t.sidecar!.unpushed).toEqual(['c-api', 'c-new'])
      expect(existsSync(path.join(dir, 'attributes/components/c-new.json'))).toBe(false)
    }
  })

  it('reports a sidecar edited outside the tool, and keeps reporting it until the server writes it', async () => {
    const dir = await written()
    const s = JSON.parse(file(dir, SIDECAR_REL))
    s.unpushed = []
    await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify(s))
    let t = await look(dir)
    expect(t.sidecarEdited).toBe(true)
    expect(t.serverKeysTrusted).toBe(false)
    await tx(dir, (x) => x.commit({ turnId: 't3' }))
    t = await look(dir)
    expect(t.sidecarEdited).toBe(true)
    // A write of one key vouches for the bytes, not for the other keys an outside edit may have set.
    await tx(dir, (x) => x.commit({ server: { unpushed: ['c-api'] } }))
    t = await look(dir)
    expect(t.sidecarEdited).toBe(false)
    expect(t.serverKeysTrusted).toBe(false)
    await tx(dir, (x) => x.commit({ server: { unpushed: ['c-api'], platform_ids: {}, asked: [] } }))
    expect((await look(dir)).serverKeysTrusted).toBe(true)
  })

  it('never vouches for a sidecar only the agent wrote', async () => {
    const dir = await model()
    await fs.mkdir(path.join(dir, '.dethereal'))
    await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'setup', platform_ids: { a: 'P-OTHER' } }))
    await tx(dir, (t) => t.commit({ turnId: 't1', record: emptyRecord() }))
    let t = await look(dir)
    expect(t.sidecarEdited).toBe(false)
    expect(t.serverKeysTrusted).toBe(false)
    // Rewritten around the planted keys: the bytes are the server's, the keys still are not.
    await tx(dir, (x) => x.commit({ sidecarPatch: { stage: 'p1' } }))
    t = await look(dir)
    expect(t.sidecar).toMatchObject({ stage: 'p1', platform_ids: { a: 'P-OTHER' } })
    expect(t.sidecarEdited).toBe(false)
    expect(t.serverKeysTrusted).toBe(false)
    await tx(dir, (x) => x.commit({ server: { unpushed: [], platform_ids: {}, asked: [] } }))
    expect((await look(dir)).serverKeysTrusted).toBe(true)
  })
})

describe('the journal', () => {
  it('is written compact, one line', async () => {
    const dir = await written()
    const text = await journalText(dir)
    expect(text.endsWith('\n')).toBe(true)
    expect(text.trimEnd()).not.toContain('\n')
    expect(JSON.parse(text).version).toBe(2)
  })

  it('replays a push only for the sign-in it was made for; the record is bound to the folder only', async () => {
    const dir = await written()
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
    expect((await look(dir, { origin: ORIGIN, sub: 'sub-other' })).push).toEqual({ status: 'other_sign_in', finished: false })
    expect((await look(dir, { origin: 'https://platform-other.example', sub: SUB })).push).toEqual({ status: 'other_sign_in', finished: false })
    expect((await look(dir, null)).push).toEqual({ status: 'other_sign_in', finished: false })
    const other = await look(dir, null)
    expect(other.integrity).toBe('verified')
    expect(other.turnIds).toEqual(['t1'])
  })

  it('lets a new sign-in\'s push replace another sign-in\'s finished one, never an unfinished one', async () => {
    const dir = await written()
    const other = { origin: ORIGIN, sub: 'sub-other' }
    await tx(dir, (t) => t.commit({ push: { step: 'done', outcome: { status: 'saved', code: 'saved' } } }))
    expect((await look(dir, other)).push).toEqual({ status: 'other_sign_in', finished: true })
    await tx(dir, (t) => t.commit({ push: { step: 'started' } }), other)
    expect((await look(dir, other)).push).toEqual({ status: 'ok', body: { step: 'started' } })
    // The first sign-in now sees the other's unfinished push, and may not write over it.
    expect((await look(dir)).push).toEqual({ status: 'other_sign_in', finished: false })
    await expect(tx(dir, (t) => t.commit({ push: { step: 'x' } }))).rejects.toBeInstanceOf(InterviewJournalError)
  })

  it('never writes a push with no sign-in, or over another sign-in\'s, but keeps it through other writes', async () => {
    const dir = await written()
    await expect(tx(dir, (t) => t.commit({ push: { step: 'x' } }), null)).rejects.toBeInstanceOf(InterviewJournalError)
    await expect(tx(dir, (t) => t.commit({ push: { step: 'x' } }), { origin: ORIGIN, sub: 'sub-other' })).rejects.toBeInstanceOf(InterviewJournalError)
    // A write of another kind, with no sign-in, carries the save as it is.
    await tx(dir, (t) => t.commit({ turnId: 't2', sidecarPatch: { stage: 'p2' } }), null)
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
    // An acknowledgement from another sign-in leaves it as it is too.
    await tx(dir, (t) => t.commit({ acknowledge: 'turn-x' }), { origin: ORIGIN, sub: 'sub-other' })
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
    // An explicit discard clears it.
    await tx(dir, (t) => t.commit({ push: null }), null)
    expect((await look(dir)).push).toEqual({ status: 'absent' })
  })

  it('holds a save entry with a large model\'s whole id mapping: written and read back whole', async () => {
    const dir = await model()
    // 5,000 id pairs of 256 characters each: about 2.6 MB.
    const id = (n: number, side: string) => `${side}-${String(n).padStart(6, '0')}-`.padEnd(256, 'x')
    const mapping = Object.fromEntries(Array.from({ length: 5000 }, (_, n) => [id(n, 'local'), id(n, 'platform')]))
    const body = { step: 'pushed', mapping }
    await tx(dir, (t) => t.commit({ push: body }))
    expect(readFileSync(await journalOf(dir)).length).toBeGreaterThan(2_500_000)
    expect((await look(dir)).push).toEqual({ status: 'ok', body })
    // Carried whole through a write of another kind.
    await tx(dir, (t) => t.commit({ turnId: 't1' }))
    expect((await look(dir)).push).toEqual({ status: 'ok', body })
  })

  it('stores the push body as it is read back', async () => {
    const dir = await model()
    await tx(dir, (t) => t.commit({ push: { step: 'files', n: 1, gone: undefined } as Record<string, unknown> }))
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files', n: 1 } })
  })

  it('remembers a turn id only once its files have landed', async () => {
    const dir = await written()
    await expect(tx(dir, (t) => {
      t.stage('attributes/components/c-new.json', '{}', null)
      return t.commit({ turnId: 't-fail', sidecarPatch: { stage: 'p2' } })
    }, B, { failAfterReplaces: 1 })).rejects.toBeInstanceOf(StateFileError)
    expect((await look(dir)).turnIds).toEqual(['t1'])
    await tx(dir, (t) => t.commit({ turnId: 't-ok', sidecarPatch: { stage: 'p2' } }))
    expect((await look(dir)).turnIds).toEqual(['t1', 't-ok'])
  })

  it.each([
    ['an older version', '{"version":1,"seq":3,"record":null,"push":null,"turns":null}'],
    ['not json', 'not json'],
    ['past its cap', 'x'.repeat(600 * 1024)],
  ])('reads a journal that is %s as an empty one, and replaces it on the next write', async (_what, text) => {
    const dir = await written()
    await fs.writeFile(await journalOf(dir), text)
    const t = await look(dir)
    expect(t.push).toEqual({ status: 'absent' })
    expect(t.integrity).toBe('none')
    await tx(dir, (x) => x.commit({ turnId: 't5' }))
    expect((await look(dir)).turnIds).toEqual(['t5'])
  })

  it('stops before it writes when the journal is there but can\'t be read: never taken for an empty one', async () => {
    const dir = await written()
    const journal = await journalOf(dir)
    const before = readFileSync(journal, 'utf8')
    await fs.chmod(journal, 0o000)
    try {
      expect((await errorOf(tx(dir, (t) => t.commit({ turnId: 't9' })))).code).toBe('io')
    } finally {
      await fs.chmod(journal, 0o600)
    }
    expect(readFileSync(journal, 'utf8')).toBe(before)
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
  })

  it('works under a home reached through a link', async () => {
    const realHomeDir = path.join(home, 'real')
    await fs.mkdir(realHomeDir)
    const linked = path.join(home, 'linked')
    await fs.symlink(realHomeDir, linked)
    process.env.HOME = linked
    const dir = await written()
    expect((await look(dir)).integrity).toBe('verified')
  })

  it('never reads a journal through a link', async () => {
    const dir = await written()
    const journal = await journalOf(dir)
    const elsewhere = path.join(home, 'elsewhere.json')
    await fs.rename(journal, elsewhere)
    await fs.symlink(elsewhere, journal)
    expect((await look(dir)).integrity).toBe('none')
  })

  it('keeps the last 64 turn ids and refuses a malformed one', async () => {
    const dir = await model()
    for (let i = 0; i < 66; i++) await tx(dir, (t) => t.commit({ turnId: `t${i}` }))
    const ids = (await look(dir)).turnIds
    expect(ids).toHaveLength(64)
    expect(ids[0]).toBe('t2')
    expect(ids.at(-1)).toBe('t65')
    await expect(tx(dir, (t) => t.commit({ turnId: 'has space' }))).rejects.toBeInstanceOf(StateFileError)
  })

  it('carries a push across turn-only writes, and clears it on null', async () => {
    const dir = await written()
    await tx(dir, (t) => t.commit({ turnId: 't2' }))
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
    await tx(dir, (t) => t.commit({ push: null }))
    expect((await look(dir)).push).toEqual({ status: 'absent' })
  })

  it('builds the binding only from a web origin and a sub', () => {
    const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
    expect(journalBinding(token({ sub: SUB }), `${ORIGIN}/graphql`)).toEqual(B)
    expect(journalBinding(token({ sub: SUB }), 'not a url')).toEqual({ code: 'no_origin' })
    expect(journalBinding(token({ sub: SUB }), 'file:///etc/x')).toEqual({ code: 'no_origin' })
    expect(journalBinding(token({ email: 'a@b' }), ORIGIN)).toEqual({ code: 'no_identity' })
    expect(journalBinding(undefined, ORIGIN)).toEqual({ code: 'no_identity' })
  })
})

describe('the lock', () => {
  it('runs two transactions on one model one after the other', async () => {
    const dir = await model()
    await Promise.all(['a', 'b', 'c'].map((id) => tx(dir, (t) => t.commit({ turnId: id }))))
    expect([...(await look(dir)).turnIds].sort()).toEqual(['a', 'b', 'c'])
  })

  it('refuses a nested transaction and a nested store update at once', async () => {
    const dir = await model()
    await tx(dir, async () => {
      expect((await errorOf(tx(dir, async () => 1))).code).toBe('nested')
      expect((await errorOf(updateDetherealJson(dir, 'state.json', (s) => s, { createIfMissing: true }))).code).toBe('nested')
      expect((await errorOf(withSettlementLock(dir, async () => 1))).code).toBe('nested')
    })
  })

  it('lets detached work started inside wait for the lock instead of being refused', async () => {
    const dir = await model()
    let later: Promise<unknown> | undefined
    await tx(dir, async (t) => {
      later = detachFromLocks(() => tx(dir, (x) => x.commit({ turnId: 'detached' })))
      await new Promise((r) => setTimeout(r, 30))
      await t.commit({ turnId: 'first' })
    })
    await later
    expect((await look(dir)).turnIds).toEqual(['first', 'detached'])
  })

  it('lets a chain started inside take the lock once the transaction is over', async () => {
    const dir = await model()
    let later: Promise<unknown> | undefined
    await tx(dir, async () => {
      later = new Promise((r) => setTimeout(r, 30)).then(() => tx(dir, (t) => t.commit({ turnId: 'bg' })))
    })
    await later
    expect((await look(dir)).turnIds).toEqual(['bg'])
  })

  it('refuses a transaction on another model opened inside one, and runs them side by side otherwise', async () => {
    const [a, b] = [await model(), await model()]
    await tx(a, async () => {
      expect((await errorOf(tx(b, async () => 1))).code).toBe('nested')
    })
    await Promise.all([tx(a, (t) => t.commit({ turnId: 'x' })), tx(b, (t) => t.commit({ turnId: 'y' }))])
    expect((await look(a)).turnIds).toEqual(['x'])
    expect((await look(b)).turnIds).toEqual(['y'])
  })
})

describe('staged model files', () => {
  it('creates a missing folder for a model file, and reads a missing one as absent', async () => {
    const dir = await model()
    await tx(dir, async (t) => {
      expect(await t.read('attributes/components/c-new.json')).toBeNull()
      t.stage('attributes/components/c-new.json', '{"a":1}', null)
      t.stage('.dethereal/template-fields/c-new.json', '{}', null)
      await t.commit({})
    })
    expect(file(dir, 'attributes/components/c-new.json')).toBe('{"a":1}')
    expect(existsSync(path.join(dir, '.dethereal/template-fields/c-new.json'))).toBe(true)
  })

  it.each([RECORD_REL, SIDECAR_REL, '.dethereal/interview-journal.json', '.dethereal/.gitignore', '.dethereal/state.json', 'controls/tls.json', 'attributes/x/../../manifest.json', 'attributes/components/a b.json', 'structure.JSON', 'structure.json\n', 'attributes\\components\\c.json'])(
    'refuses to stage %j', async (rel) => {
      const dir = await model()
      await tx(dir, async (t) => {
        expect(() => t.stage(rel, '{}', null)).toThrow(StateFileError)
      })
    })

  it('refuses a staged file that changed since it was read, writing no record', async () => {
    const dir = await model()
    await expect(tx(dir, async (t) => {
      t.stage('structure.json', '{}', Buffer.from('old'))
      await t.commit({ record: withValue() })
    })).rejects.toMatchObject({ code: 'changed' })
    expect(existsSync(path.join(dir, RECORD_REL))).toBe(false)
  })

  it('removes an attribute file and a template-field list at commit, in staging order with the writes', async () => {
    const dir = await model()
    await fs.mkdir(path.join(dir, 'attributes/components'), { recursive: true })
    await fs.mkdir(path.join(dir, '.dethereal/template-fields'), { recursive: true })
    await fs.writeFile(path.join(dir, 'attributes/components/c-old.json'), 'A')
    await fs.writeFile(path.join(dir, '.dethereal/template-fields/c-old.json'), 'L')
    const r = await tx(dir, async (t) => {
      t.stage('structure.json', '{}', null)
      t.stageRemove('attributes/components/c-old.json', Buffer.from('A'))
      t.stageRemove('.dethereal/template-fields/c-old.json', Buffer.from('L'))
      return t.commit({})
    })
    expect(r.removed).toEqual(['attributes/components/c-old.json', '.dethereal/template-fields/c-old.json'])
    expect(r.written).toContain('structure.json')
    expect(existsSync(path.join(dir, 'attributes/components/c-old.json'))).toBe(false)
    expect(existsSync(path.join(dir, '.dethereal/template-fields/c-old.json'))).toBe(false)
  })

  it('writes nothing at all when one staged file changed since it was read', async () => {
    const dir = await model()
    await fs.mkdir(path.join(dir, 'attributes/components'), { recursive: true })
    await fs.writeFile(path.join(dir, 'attributes/components/c-old.json'), 'A')
    await expect(tx(dir, async (t) => {
      t.stage('structure.json', '{}', null)
      t.stageRemove('attributes/components/c-old.json', Buffer.from('B'))
      return t.commit({ record: withValue() })
    })).rejects.toMatchObject({ code: 'changed' })
    expect(existsSync(path.join(dir, 'structure.json'))).toBe(false)
    expect(existsSync(path.join(dir, RECORD_REL))).toBe(false)
    expect(existsSync(await journalOf(dir))).toBe(false)
    expect(existsSync(path.join(dir, 'attributes/components/c-old.json'))).toBe(true)
  })

  it('refuses a removal outside the removable files, a second entry for one file (any case), and a link', async () => {
    const dir = await model()
    await fs.mkdir(path.join(dir, 'attributes/components'), { recursive: true })
    const outside = path.join(root, 'target.json')
    await fs.writeFile(outside, 'T')
    await fs.symlink(outside, path.join(dir, 'attributes/components/c-link.json'))
    await tx(dir, async (t) => {
      for (const rel of ['structure.json', 'manifest.json', RECORD_REL, '.dethereal/scope.json']) expect(() => t.stageRemove(rel, Buffer.from('x')), rel).toThrow(StateFileError)
      t.stage('attributes/components/c-a.json', '{}', null)
      expect(() => t.stageRemove('attributes/components/c-a.json', Buffer.from('x'))).toThrow(StateFileError)
      expect(() => t.stage('attributes/components/C-A.json', '{}', null)).toThrow(StateFileError)
    })
    await expect(tx(dir, async (t) => {
      t.stageRemove('attributes/components/c-link.json', Buffer.from('T'))
      return t.commit({})
    })).rejects.toBeInstanceOf(StateFileError)
    expect(readFileSync(outside, 'utf8')).toBe('T')
  })

  it('refuses a link on the way to a staged file', async () => {
    const dir = await model()
    const outside = await fs.mkdtemp(path.join(base, '.test-interview-outside-'))
    try {
      await fs.mkdir(path.join(dir, 'attributes'))
      await fs.symlink(outside, path.join(dir, 'attributes', 'components'))
      await expect(tx(dir, async (t) => {
        t.stage('attributes/components/c.json', '{}', null)
        await t.commit({})
      })).rejects.toBeInstanceOf(StateFileError)
      expect(await fs.readdir(outside)).toEqual([])
    } finally {
      await fs.rm(outside, { recursive: true, force: true })
    }
  })

  it('refuses a symlinked record', async () => {
    const dir = await written()
    const target = path.join(root, 'elsewhere.json')
    await fs.writeFile(target, serializeRecord(withValue()))
    await fs.rm(path.join(dir, RECORD_REL))
    await fs.symlink(target, path.join(dir, RECORD_REL))
    expect((await errorOf(look(dir))).code).toBe('symlink')
  })

  it('reads a record past the store\'s usual 1 MB outside the lock', async () => {
    const dir = await written()
    const big = withValue()
    big.values = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`c-${i}`, { notes: { basis: 'change_set', value: 'x'.repeat(1900), source: 'change_set', written_by_server: true as const } }]))
    await tx(dir, (t) => t.commit({ record: big }))
    expect(Object.keys((await readRecordFile(dir))!.values)).toHaveLength(700)
  })
})

describe('the sync record, after the record', () => {
  const SYNC = '.dethereal/sync.json'
  const baseline = (n: number) => `${JSON.stringify({ platform_model_id: 'M-1', platform_baseline: { n } })}\n`
  const stageAll = async (t: InterviewTx, n: number) => {
    t.stage('structure.json', JSON.stringify({ n }), await t.read('structure.json'))
    t.stageAfterRecord(SYNC, baseline(n), await t.read(SYNC))
    await t.commit({ record: { ...t.record, ids: [{ local: `c-${n}` }] } })
  }
  async function synced(): Promise<string> {
    const dir = await written()
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ n: 1 }))
    await fs.writeFile(path.join(dir, SYNC), baseline(1))
    return dir
  }

  it('commits with the files and the record, over the bytes it was staged from', async () => {
    const dir = await synced()
    await tx(dir, (t) => stageAll(t, 2))
    expect(JSON.parse(file(dir, 'structure.json')).n).toBe(2)
    expect(file(dir, SYNC)).toBe(baseline(2))
    expect((await look(dir)).record.ids).toEqual([{ local: 'c-2' }])
    expect((await look(dir)).integrity).toBe('verified')
    // Changed since it was read: nothing at all is written.
    await expect(tx(dir, async (t) => {
      t.stage('structure.json', JSON.stringify({ n: 3 }), await t.read('structure.json'))
      t.stageAfterRecord(SYNC, baseline(3), Buffer.from('not what is there'))
      await t.commit({})
    })).rejects.toMatchObject({ code: 'changed' })
    expect(JSON.parse(file(dir, 'structure.json')).n).toBe(2)
    expect(file(dir, SYNC)).toBe(baseline(2))
  })

  it('commits a transaction whose only staged entry is the sync record', async () => {
    const dir = await synced()
    const before = await journalText(dir)
    await tx(dir, async (t) => {
      t.stageAfterRecord(SYNC, baseline(5), await t.read(SYNC))
      await t.commit({})
    })
    expect(file(dir, SYNC)).toBe(baseline(5))
    expect((await look(dir)).integrity).toBe('verified')
    // The journal was written (ahead of the sync record and after it), and still names the same record.
    expect(await journalText(dir)).toBe(before)
  })

  it('is never staged with the model files, nor removed', async () => {
    const dir = await synced()
    await tx(dir, async (t) => {
      const bytes = await t.read(SYNC)
      expect(() => t.stage(SYNC, baseline(9), bytes)).toThrow(StateFileError)
      // Another spelling is refused by the target pattern itself.
      expect(() => t.stage('.dethereal/SYNC.json', baseline(9), bytes)).toThrow(StateFileError)
      expect(() => t.stageRemove(SYNC, bytes!)).toThrow(StateFileError)
      expect(() => t.stageAfterRecord('structure.json', '{}', null)).toThrow(StateFileError)
      t.stageAfterRecord(SYNC, baseline(9), bytes)
      expect(() => t.stageAfterRecord(SYNC, baseline(9), bytes)).toThrow(StateFileError)
    })
  })

  it('a crash before the commit leaves the old baseline with the old files', async () => {
    const dir = await synced()
    await expect(tx(dir, async (t) => {
      t.stage('structure.json', JSON.stringify({ n: 2 }), await t.read('structure.json'))
      t.stageAfterRecord(SYNC, baseline(2), await t.read(SYNC))
      throw new Error('crash')
    })).rejects.toThrow('crash')
    expect(JSON.parse(file(dir, 'structure.json')).n).toBe(1)
    expect(file(dir, SYNC)).toBe(baseline(1))
  })

  it('a crash after the files, or after the record, leaves the old baseline over the new files; nothing rolls it forward', async () => {
    for (const crash of [{ testCrashAfterStagedFiles: true }, { testCrashAfterRecord: true }]) {
      const dir = await synced()
      await expect(tx(dir, (t) => stageAll(t, 2), B, crash)).rejects.toBeInstanceOf(StateFileError)
      expect(JSON.parse(file(dir, 'structure.json')).n, JSON.stringify(crash)).toBe(2)
      expect(file(dir, SYNC), JSON.stringify(crash)).toBe(baseline(1))
      // The next open: the transaction has no roll-forward of a cut commit. The record is the old one (after the files)
      // or the new one (after the record), verified either way, and the sync record stays as it was: the old baseline
      // over the new files, never a new baseline over old ones.
      const after = await look(dir)
      expect(after.integrity, JSON.stringify(crash)).toBe('verified')
      expect(after.record.ids, JSON.stringify(crash)).toEqual('testCrashAfterRecord' in crash ? [{ local: 'c-2' }] : withValue().ids)
      await tx(dir, async (t) => t.commit({}))
      expect(file(dir, SYNC), JSON.stringify(crash)).toBe(baseline(1))
    }
  })
})

describe('the save\'s entry and the files it stands for', () => {
  const stage3 = async (t: InterviewTx) => {
    for (const n of [1, 2, 3]) t.stage(`attributes/components/c-${n}.json`, JSON.stringify({ n }), await t.read(`attributes/components/c-${n}.json`))
  }

  it('with files staged, a crash among them leaves the entry as it was; a clean commit writes it', async () => {
    // The sidecar, then files 1 to 3: a crash at each file in turn.
    for (const k of [1, 2, 3]) {
      const dir = await written()
      await expect(tx(dir, async (t) => {
        await stage3(t)
        await t.commit({ push: { step: 'done', outcome: 'saved' }, sidecarPatch: { stage: 'p2' } })
      }, B, { failAfterReplaces: k })).rejects.toBeInstanceOf(StateFileError)
      expect((await look(dir)).push, `crash at write ${k}`).toEqual({ status: 'ok', body: { step: 'files' } })
    }
    const dir = await written()
    await tx(dir, async (t) => {
      await stage3(t)
      await t.commit({ push: { step: 'done', outcome: 'saved' } })
    })
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'done', outcome: 'saved' } })
    expect(file(dir, 'attributes/components/c-3.json')).toBe(JSON.stringify({ n: 3 }))
  })

  it('a crash after the files, or after the record, leaves the entry as it was too', async () => {
    for (const crash of [{ testCrashAfterStagedFiles: true }, { testCrashAfterRecord: true }]) {
      const dir = await written()
      await expect(tx(dir, async (t) => {
        await stage3(t)
        await t.commit({ push: { step: 'done', outcome: 'saved' }, record: { ...t.record, ids: [{ local: 'c-1' }] } })
      }, B, crash)).rejects.toBeInstanceOf(StateFileError)
      expect((await look(dir)).push, JSON.stringify(crash)).toEqual({ status: 'ok', body: { step: 'files' } })
    }
  })

  it('with no files staged, the entry is written as before, and a cleared one stays cleared', async () => {
    const dir = await written()
    await tx(dir, (t) => t.commit({ push: { step: 'nonce' }, sidecarPatch: { stage: 'p3' } }))
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'nonce' } })
    await tx(dir, async (t) => {
      await stage3(t)
      await t.commit({ push: null })
    })
    expect((await look(dir)).push).toEqual({ status: 'absent' })
  })

  it('an acknowledgement in a transaction that writes files lands only with them', async () => {
    const dir = await written()
    await expect(tx(dir, async (t) => {
      await stage3(t)
      await t.commit({ acknowledge: 'turn-9' })
    }, B, { failAfterReplaces: 1 })).rejects.toBeInstanceOf(StateFileError)
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files' } })
    await tx(dir, async (t) => {
      await stage3(t)
      await t.commit({ acknowledge: 'turn-9' })
    })
    expect((await look(dir)).push).toEqual({ status: 'ok', body: { step: 'files', acknowledged_by: 'turn-9' } })
  })
})
