import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { RECORD_REL, SIDECAR_REL } from '../../record/index.js'
import { planState } from '../../plan/state.js'
import { qid, questionBank } from '../../plan/questions.js'
import { derive } from '../answers-step.js'
import { runTurn, type TurnEnv, type TurnInput, type TurnResult } from '../turn.js'

const ORIGIN = 'https://platform.example'
const SUB = 'user-1'
const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
const env: TurnEnv = { client: null, identityToken: token({ sub: SUB }), platformUrl: ORIGIN }
const realHome = process.env.HOME

let root = ''
let home = ''
let seq = 0
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-answers-'))
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-answers-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

const GENERAL = { id: 'mod-general', name: 'dethernety-general' }
const DB = { id: 'k-db', name: 'Relational Database', category: 'Data Storage', module: GENERAL }
const APP = { id: 'k-app', name: 'Application Service', category: 'Application Processing', module: GENERAL }
/** The database class as the platform's class cache holds it: two booleans and an enum, each with a guide description. */
const DB_TEMPLATE = { schema: { type: 'object', properties: {
  encrypted_at_rest: { type: 'boolean', title: 'Encrypted at Rest' },
  tls_only_transport: { type: 'boolean', title: 'TLS-Only Transport' },
  auth_mode: { type: 'string', title: 'Authentication Mode', enum: ['PASSWORD', 'IAM_TOKEN'] },
} } }
const DB_GUIDE = ['encrypted_at_rest', 'tls_only_transport', 'auth_mode'].map((f) => ({ attribute_name: f, option_name: f, option_description: `What ${f} means.` }))
const bank = questionBank({ classId: 'k-db', module: 'dethernety-general', template: DB_TEMPLATE, guide: DB_GUIDE })!
const Q = (field: string) => qid(bank, field)

/** Two databases and an app querying one; the orders item kept in the first DB; the class cache as a plan leaves it. */
async function model(values: Record<string, Record<string, unknown>> = {}): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await fs.mkdir(path.join(dir, '.dethereal', 'class-cache'), { recursive: true })
  await fs.mkdir(path.join(dir, 'attributes', 'components'), { recursive: true })
  const comp = (id: string, name: string, type: string, classData: object, extra: object = {}) => ({ id, name, type, positionX: 0, positionY: 0, classData, ...extra })
  const components = [comp('app', 'Admin app', 'PROCESS', APP), comp('db', 'Orders DB', 'STORE', DB, { dataItemIds: ['d-orders'] }), comp('db2', 'Audit DB', 'STORE', DB)]
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T', defaultBoundaryId: 'b-root' } }))
  await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components } }))
  await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [{ id: 'f1', name: 'query', source: { id: 'app' }, target: { id: 'db' } }] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [{ id: 'd-orders', name: 'Orders', classData: { id: 'k-personal', name: 'Customer & Personal Data', module: GENERAL } }] }))
  for (const c of components) {
    await fs.writeFile(path.join(dir, 'attributes', 'components', `${c.id}.json`), JSON.stringify({ elementId: c.id, elementType: 'component', elementName: c.name, classData: c.classData, attributes: values[c.id] ?? {} }))
  }
  await fs.writeFile(path.join(dir, '.dethereal', 'class-cache', 'k-db.json'), JSON.stringify({ classId: 'k-db', className: 'Relational Database', classType: 'component', module: GENERAL, template: DB_TEMPLATE, guide: DB_GUIDE }))
  await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p5' }))
  return dir
}

const turn = (dir: string, input: Partial<TurnInput>, turnId = `t${seq++}`) => runTurn({ directory_path: dir, turn_id: turnId, ...input } as TurnInput, env)
const attrs = (dir: string, id: string) => JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', `${id}.json`), 'utf8')).attributes
const recordOf = (dir: string) => JSON.parse(readFileSync(path.join(dir, RECORD_REL), 'utf8'))
function data(r: TurnResult) {
  if (!r.ok) throw new Error(`${r.code} ${JSON.stringify(r.errors)}`)
  return r.data
}
const answer = (field: string, elementIds: string[], verdict: string, extra: object = {}) => ({ qid: Q(field), elementIds, verdict, ...extra })
const kmsFact = { op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }

describe('the derivation table', () => {
  const bool = { kind: 'boolean' as const }
  const en = { kind: 'enum' as const, options: ['PASSWORD', 'IAM_TOKEN'] }
  it.each([
    [bool, 'holds', { value: true }],
    [bool, 'doesnt', { value: false }],
    [bool, 'enum:PASSWORD', { refused: 'verdict_invalid' }],
    [en, 'enum:IAM_TOKEN', { value: 'IAM_TOKEN' }],
    [en, 'enum:KERBEROS', { refused: 'verdict_invalid' }],
    [en, 'holds', { refused: 'verdict_invalid' }],
    [en, 'doesnt', { refused: 'verdict_invalid' }],
    [bool, 'dont_know', { value: null, reason: 'declined' }],
    [bool, 'handed:the DBA', { value: null, reason: 'handed', role: 'the DBA' }],
    [en, 'handed:  the\n DBA ', { value: null, reason: 'handed', role: 'the DBA' }],
    [en, 'hedged', { value: null, reason: 'hedged' }],
    [bool, 'does_not_apply:it stores nothing', { value: null, reason: 'does_not_apply' }],
  ] as const)('%j × %s → %j', (q, verdict, out) => {
    expect(derive(q, verdict)).toEqual(out)
  })
})

describe('a turn with answers', () => {
  it('writes the value the title states, as the person\'s answer, records the line, and says it back', async () => {
    const dir = await model()
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds'), answer('auth_mode', ['db'], 'enum:IAM_TOKEN')] }, 'turn-a'))
    expect(attrs(dir, 'db')).toEqual({ encrypted_at_rest: true, auth_mode: 'IAM_TOKEN' })
    expect(attrs(dir, 'db2')).toEqual({ encrypted_at_rest: true })
    expect(recordOf(dir).values.db.encrypted_at_rest).toEqual({ basis: 'person', value: true, source: 'answer:turn-a', written_by_server: true })
    expect(recordOf(dir).answers).toEqual([
      { classId: 'k-db', field: 'auth_mode', elementId: 'db', verdict: 'enum:IAM_TOKEN' },
      { classId: 'k-db', field: 'encrypted_at_rest', elementId: 'db', verdict: 'holds' },
      { classId: 'k-db', field: 'encrypted_at_rest', elementId: 'db2', verdict: 'holds' },
    ])
    expect(d.say_back).toContain('Encrypted at rest × Orders DB, Audit DB → YES')
    expect(d.say_back).toContain('Authentication mode × Orders DB → IAM TOKEN')
    expect(d.say_back).not.toContain('not recorded')
    expect(JSON.parse(readFileSync(path.join(dir, SIDECAR_REL), 'utf8')).unpushed).toEqual(expect.arrayContaining([{ element: 'component:db', class: 'attributes' }]))
  })

  it('refuses a stale question or an element of another class on its own line, and applies the rest', async () => {
    const dir = await model()
    const d = data(await turn(dir, { answers: [
      { qid: 'q_aaaaaaaaaaaaaaaa', elementIds: ['db'], verdict: 'holds' },
      answer('encrypted_at_rest', ['app'], 'holds'),
      answer('tls_only_transport', ['db'], 'doesnt'),
    ] }))
    expect(d.answers_refused).toEqual([{ index: 0, code: 'stale_question' }, { index: 1, code: 'answer_not_in_plan' }])
    expect(d.say_back).toContain('not recorded: 2 check lines')
    expect(attrs(dir, 'db')).toEqual({ tls_only_transport: false })
    expect(attrs(dir, 'app')).toEqual({})
  })

  it('refuses a verdict its question can\'t take, naming the ones it can: an enum\'s option values, not their words', async () => {
    const dir = await model()
    const d = data(await turn(dir, { answers: [
      answer('auth_mode', ['db'], 'enum:IAM TOKEN'),
      answer('auth_mode', ['db2'], 'holds'),
      answer('encrypted_at_rest', ['db'], 'enum:PASSWORD'),
      answer('tls_only_transport', ['db'], 'doesnt'),
    ] }))
    expect(d.answers_refused).toEqual([
      { index: 0, code: 'verdict_invalid', detail: 'allowed: enum:PASSWORD | enum:IAM_TOKEN' },
      { index: 1, code: 'verdict_invalid', detail: 'allowed: enum:PASSWORD | enum:IAM_TOKEN' },
      { index: 2, code: 'verdict_invalid', detail: 'allowed: holds | doesnt' },
    ])
    expect([attrs(dir, 'db'), attrs(dir, 'db2')]).toEqual([{ tls_only_transport: false }, {}])
    // Never quiet: the say-back's first line counts the lines not recorded.
    expect(d.say_back.split('\n')[0]).toBe('not recorded: 3 check lines (answers_refused says why, and the answers a line takes)')
  })

  it('a "don\'t know" clears the answer it replaces and keeps a fact\'s true off the field; a stated "no" stands', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'dont_know')] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBeNull()
    expect(d.say_back).toContain('not assessed: 1 (declined)')
    // A fact that would fill it true stays off while the person doesn't know.
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db', 'db2'] }] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBeNull()
    expect(attrs(dir, 'db2').encrypted_at_rest).toBe(true)
    // A stated "no" survives a later "don't know".
    data(await turn(dir, { answers: [answer('tls_only_transport', ['db'], 'doesnt')] }))
    data(await turn(dir, { answers: [answer('tls_only_transport', ['db'], 'hedged')] }))
    expect(attrs(dir, 'db').tls_only_transport).toBe(false)
  })

  it('makes a "yes" that confirms a fact\'s value the person\'s own, and never overturns one element\'s stated value from a line for several', async () => {
    const dir = await model()
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db'] }, { op: 'except', id, element: 'db2', words: 'unencrypted' }] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([true, false])
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds')] }))
    expect(recordOf(dir).values.db.encrypted_at_rest).toMatchObject({ basis: 'person', value: true })
    expect(attrs(dir, 'db2').encrypted_at_rest).toBe(false)
    expect(d.say_back).toContain('kept: Encrypted at rest × Audit DB (stated earlier)')
    // Named alone, the person's word stands.
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db2'], 'holds')] }))
    expect(attrs(dir, 'db2').encrypted_at_rest).toBe(true)
    // The fact retracted: the person's answers stay.
    data(await turn(dir, { facts: [{ op: 'retract', id }] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([true, true])
  })

  it('never overturns an element this turn\'s own exception names, from a line for several', async () => {
    const dir = await model()
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    const d = data(await turn(dir, {
      facts: [{ op: 'except', id, element: 'db2', words: 'unencrypted' }],
      answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds')],
    }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([true, false])
    expect(d.say_back).toContain('kept: Encrypted at rest × Audit DB (stated earlier)')
  })

  it('never overturns one element\'s own earlier answer from a line for several; named alone, the new answer stands', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'doesnt')] }))
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds')] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([false, true])
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (stated earlier)')
    expect(d.say_back).toContain('Encrypted at rest × Audit DB → YES')
    expect(recordOf(dir).answers).toEqual(expect.arrayContaining([{ classId: 'k-db', field: 'encrypted_at_rest', elementId: 'db', verdict: 'doesnt' }]))
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(true)
  })

  it('says lines handed to someone back as handed to that role and not asked, never as declined', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    const d = data(await turn(dir, { answers: [
      answer('encrypted_at_rest', ['db', 'db2'], 'handed:founder'),
      answer('tls_only_transport', ['db', 'db2'], 'handed:founder'),
      answer('auth_mode', ['db'], 'handed:the DBA'),
      answer('auth_mode', ['db2'], 'dont_know'),
    ] }))
    const lines = d.say_back.split('\n')
    expect(lines).toContain('handed to founder, not asked: 3')
    expect(lines).toContain('handed to the DBA, not asked: 1')
    expect(lines).toContain('not assessed: 1 (declined)')
    // The element's own earlier answer stands against a hand-off for several, as against any line for several.
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (stated earlier)')
    expect(recordOf(dir).answers).toEqual(expect.arrayContaining([
      { classId: 'k-db', field: 'tls_only_transport', elementId: 'db2', verdict: 'handed:founder' },
      { classId: 'k-db', field: 'auth_mode', elementId: 'db', verdict: 'handed:the DBA' },
    ]))
  })

  it('a "don\'t know" for several keeps one element\'s own earlier answer; named alone, it clears it', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'dont_know')] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(true)
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (stated earlier)')
    expect(d.say_back).toContain('not assessed: 1 (declined)')
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'dont_know')] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBeNull()
  })

  it('a hedge for several keeps the values a shared fact filled; named alone, it clears the pre-fill', async () => {
    const dir = await model()
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db', 'db2'] }] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([true, true])
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'hedged')] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([true, true])
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (stated earlier), Audit DB (stated earlier)')
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'hedged')] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([null, true])
  })

  it('never writes over a value set in the editor that the record does not name', async () => {
    const dir = await model({ db: { encrypted_at_rest: false } })
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds')] }))
    expect([attrs(dir, 'db').encrypted_at_rest, attrs(dir, 'db2').encrypted_at_rest]).toEqual([false, true])
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (edited in the editor)')
  })

  it('never writes over a value edited in the editor', async () => {
    const dir = await model({ db: { encrypted_at_rest: false } })
    await fs.writeFile(path.join(dir, RECORD_REL), `${JSON.stringify({ version: 1, ids: [], sidecar_sha256: null, values: { db: { encrypted_at_rest: { basis: 'change_set', value: false, source: 'change_set', written_by_server: true, edited: true } } } })}\n`)
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(false)
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (edited in the editor)')
  })

  it('writes a provider default as one, never over a fact', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db2'], 'holds', { provider: 'aws-rds' })] }))
    expect(recordOf(dir).values.db2.encrypted_at_rest).toEqual({ basis: 'provider_default', value: true, source: 'provider:aws-rds', written_by_server: true })
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'except', id, element: 'db', words: 'unencrypted' }] }))
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds', { provider: 'aws-rds' })] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(false)
    expect(d.say_back).toContain('kept: Encrypted at rest × Orders DB (stated earlier)')
  })

  it('holds a line open until it is answered; "doesn\'t apply" closes it with no value, and a later answer replaces it', async () => {
    const dir = await model()
    const keyParts = [{ id: 'db', kind: 'component' as const, classId: 'k-db' }]
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'open')] }))
    expect(planState({ keyParts }, recordOf(dir))[0]!.checks).toBe('open')
    // Handed out again after a compaction: an answered line is never reopened.
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'does_not_apply:it stores nothing')] }))
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'open')] }))
    expect(planState({ keyParts }, recordOf(dir))[0]!.checks).toBe('asked')
    expect(attrs(dir, 'db').encrypted_at_rest).toBeUndefined()
    expect(recordOf(dir).answers).toEqual([{ classId: 'k-db', field: 'encrypted_at_rest', elementId: 'db', verdict: 'does_not_apply:it stores nothing' }])
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    expect(recordOf(dir).answers[0].verdict).toBe('holds')
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(true)
  })

  it('counts each turn that hands lines out as one check message, once when the turn is sent again', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('tls_only_transport', ['db'], 'holds')] }))
    expect(recordOf(dir).check_messages).toBeUndefined()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'open'), answer('tls_only_transport', ['db'], 'open')] }, 'turn-m1'))
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'open')] }, 'turn-m1'))
    expect(recordOf(dir).check_messages).toBe(1)
    // A line asked again with the next message is a message put to the person too.
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'open')] }))
    expect(recordOf(dir).check_messages).toBe(2)
  })

  it('closes a handed-out line whose field the editor then set: the stop can pass', async () => {
    const dir = await model()
    const keyParts = [{ id: 'db', kind: 'component' as const, classId: 'k-db' }]
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'open'), answer('tls_only_transport', ['db'], 'holds')] }))
    expect(planState({ keyParts }, recordOf(dir))[0]!.checks).toBe('open')
    const r = recordOf(dir)
    r.values.db = { ...r.values.db, encrypted_at_rest: { basis: 'change_set', value: false, source: 'change_set', written_by_server: true, edited: true } }
    expect(planState({ keyParts }, r)[0]!.checks).toBe('asked')
    r.values.db.encrypted_at_rest = { basis: 'change_set', value: false, source: 'change_set', written_by_server: true, quarantined: true }
    expect(planState({ keyParts }, r)[0]!.checks).toBe('asked')
  })

  it('keeps an edited value when the class changes: only the answer goes', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    const r = recordOf(dir)
    r.values.db.encrypted_at_rest = { ...r.values.db.encrypted_at_rest, value: false, edited: true }
    await fs.writeFile(path.join(dir, RECORD_REL), `${JSON.stringify(r)}\n`)
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'db.json'), JSON.stringify({ elementId: 'db', elementType: 'component', classData: DB, attributes: { encrypted_at_rest: false } }))
    const structure = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8'))
    for (const c of structure.defaultBoundary.components) if (c.id === 'db') c.classData = { ...DB, id: 'k-db-new' }
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(structure))
    data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(false)
    expect(recordOf(dir).values.db.encrypted_at_rest).toMatchObject({ value: false, edited: true })
    expect(recordOf(dir).answers).toBeUndefined()
  })

  it('voids the answers of an element whose class changed, clearing what they wrote', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }))
    const structure = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8'))
    for (const c of structure.defaultBoundary.components) if (c.id === 'db') c.classData = { ...DB, id: 'k-db-new' }
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(structure))
    const d = data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBeNull()
    expect(recordOf(dir).answers).toBeUndefined()
    expect(d.say_back).toContain('class changed: Orders DB: 1 answered value cleared, asked again')
  })

  it('says back what changed on a part that was there, and the sidecar entries by name and role, never their words', async () => {
    const dir = await model()
    const d = data(await turn(dir, {
      changes: [{ op: 'element.upsert', id: 'db', kind: 'component', name: 'Orders DB', description: 'Holds every order.' }],
      sidecar: [
        { key: 'always_ask', op: 'set', value: { 'Backups and restore': 'answered' } },
        { key: 'open_questions', op: 'add', value: { element: 'component:db', field: 'encrypted_at_rest', role: 'owner ops', question: 'whether the disks are encrypted' } },
      ],
    }))
    expect(d.say_back).toContain('updated: Orders DB (description)')
    expect(d.say_back).toContain('noted: always_ask: Backups and restore → answered; open_questions: +1 (Orders DB, owner ops)')
    expect(d.say_back).not.toContain('disks')
  })

  it('writes an answer given in the same turn as the class that makes its part\'s attribute file', async () => {
    const dir = await model()
    // The platform doesn't answer: the class comes from the cache, as it does offline.
    const offline: TurnEnv = { ...env, client: { query: () => Promise.reject(new Error('down')) } as never }
    const d = data(await runTurn({ directory_path: dir, turn_id: `t${seq++}`, changes: [
      { op: 'element.upsert', id: 'db3', kind: 'component', name: 'Billing DB', component_type: 'STORE', position: { x: 0, y: 0 } },
      { op: 'class.set', element_id: 'db3', class_id: 'k-db' },
    ], answers: [answer('encrypted_at_rest', ['db3'], 'holds')] } as TurnInput, offline))
    expect(d.answers_refused).toBeUndefined()
    expect(attrs(dir, 'db3')).toMatchObject({ encrypted_at_rest: true })
    expect(d.say_back).toContain('Encrypted at rest × Billing DB → YES')
  })

  it('begins the attribute file a pull left out of a classed part with no value, as the pull would have written it', async () => {
    const dir = await model()
    await fs.rm(path.join(dir, 'attributes', 'components', 'db2.json'))
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds')] }))
    expect(d.answers_refused).toBeUndefined()
    expect(d.say_back).toContain('Encrypted at rest × Orders DB, Audit DB → YES')
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'db2.json'), 'utf8'))).toEqual({
      elementId: 'db2', elementType: 'component', elementName: 'Audit DB', classData: DB, attributes: { encrypted_at_rest: true },
    })
    // A flow too, said back by its name.
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [{ id: 'f1', name: 'query', source: { id: 'app' }, target: { id: 'db' }, classData: DB }] }))
    // Renamed in the same turn: said back by its name now.
    const f = data(await turn(dir, {
      changes: [{ op: 'flow.upsert', id: 'f1', name: 'orders query', source: 'app', target: 'db' }],
      answers: [answer('tls_only_transport', ['f1'], 'holds')],
    }))
    expect(f.say_back).toContain('TLS-only transport × orders query → YES')
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'dataFlows', 'f1.json'), 'utf8'))).toEqual({
      elementId: 'f1', elementType: 'dataFlow', elementName: 'orders query', classData: DB, attributes: { tls_only_transport: true },
    })
  })

  it('refuses a line with a value for a part whose attribute file can\'t be read, whole, and says so first', async () => {
    const dir = await model()
    await fs.writeFile(path.join(dir, 'attributes', 'components', 'db2.json'), '{ not json')
    const d = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db', 'db2'], 'holds'), answer('tls_only_transport', ['db'], 'doesnt')] }))
    expect(d.answers_refused).toEqual([{ index: 0, code: 'class_pending', detail: 'no readable attribute file: Audit DB' }])
    // The unreadable file is never written over.
    expect(readFileSync(path.join(dir, 'attributes', 'components', 'db2.json'), 'utf8')).toBe('{ not json')
    expect(d.say_back.split('\n')[0]).toMatch(/^not recorded: 1 check line /)
    // Nothing of the refused line applied, the other line did.
    expect(attrs(dir, 'db')).toEqual({ tls_only_transport: false })
    expect(recordOf(dir).answers).toEqual([{ classId: 'k-db', field: 'tls_only_transport', elementId: 'db', verdict: 'doesnt' }])
    // A "don't know" writes nothing, so it needs no file: it is recorded.
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db2'], 'dont_know')] }))
    expect(recordOf(dir).answers).toEqual(expect.arrayContaining([{ classId: 'k-db', field: 'encrypted_at_rest', elementId: 'db2', verdict: 'dont_know' }]))
  })

  it('writes once when the turn is sent again', async () => {
    const dir = await model()
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'holds')] }, 'turn-r'))
    const again = data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'doesnt')] }, 'turn-r'))
    expect(again.status).toBe('already_applied')
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(true)
  })

  it('drops the data item\'s weakest copy in the turn a place is answered "no"', async () => {
    const dir = await model()
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db'] }], placements: [{ data_item: 'd-orders', places: ['db'], complete: true }] }))
    const item = () => JSON.parse(readFileSync(path.join(dir, 'attributes', 'dataItems', 'd-orders.json'), 'utf8')).attributes
    expect(item().encrypted_at_rest).toBe(true)
    data(await turn(dir, { answers: [answer('encrypted_at_rest', ['db'], 'doesnt')] }))
    expect(attrs(dir, 'db').encrypted_at_rest).toBe(false)
    expect(item().encrypted_at_rest).toBeNull()
  })
})
