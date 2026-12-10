/**
 * The turn's shared facts, end to end: the ops, the fills they make in the attribute files and the record, the clears
 * when a fill stops being justified, the told facts' open questions, and a retry after a partial commit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { RECORD_REL, SIDECAR_REL, withInterviewLock } from '../../record/index.js'
import { journalFile } from '../../record/journal.js'
import { groupId } from '../../facts/groups.js'
import { runTurn, type TurnEnv, type TurnInput, type TurnResult } from '../turn.js'
import { groupRefusalDetail, namedPartRefusalDetail } from '../facts-step.js'

vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const ORIGIN = 'https://platform-canary-4b7.example'
const SUB = 'sub-canary-91e'
const realHome = process.env.HOME
const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
const env: TurnEnv = { client: null, identityToken: token({ sub: SUB }), platformUrl: ORIGIN }

let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-turn-facts-'))
  home = await fs.mkdtemp(path.join(base, '.test-turn-facts-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

const ADMIN = { id: 'k-admin', name: 'Administrator', category: 'External Actors', module: { name: 'dethernety-general' } }
const APP = { id: 'k-app', name: 'Application Service', category: 'Application Processing', module: { name: 'dethernety-general' } }
const IDP = { id: 'k-idp', name: 'Identity Provider', category: 'Identity & Access', module: { name: 'dethernety-general' } }
const DB = { id: 'k-db', name: 'Relational Database', category: 'Data Storage', module: { name: 'dethernety-general' } }
const STAFF = groupId('staff')

/** Staff sign in to the admin app and at Entra; the admin app uses Entra and a database. Every part has its attribute file. */
async function model(attributes: Record<string, Record<string, unknown>> = {}, sidecar: Record<string, unknown> = { stage: 'p2' }): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
  await fs.mkdir(path.join(dir, 'attributes', 'components'), { recursive: true })
  const comp = (id: string, name: string, type: string, classData: object) => ({ id, name, type, positionX: 0, positionY: 0, classData })
  const components = [comp('staff', 'Staff', 'EXTERNAL_ENTITY', ADMIN), comp('admin', 'Admin app', 'PROCESS', APP), comp('idp', 'Entra', 'PROCESS', IDP), comp('db', 'Orders DB', 'STORE', DB)]
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T', defaultBoundaryId: 'b-root' } }))
  await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components } }))
  const flow = (id: string, s: string, t: string) => ({ id, name: id, source: { id: s }, target: { id: t } })
  await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [flow('f1', 'staff', 'admin'), flow('f2', 'staff', 'idp'), flow('f3', 'admin', 'idp'), flow('f4', 'admin', 'db')] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [] }))
  for (const c of components) {
    await fs.writeFile(path.join(dir, 'attributes', 'components', `${c.id}.json`), JSON.stringify({ elementId: c.id, elementType: 'component', elementName: c.name, classData: c.classData, attributes: attributes[c.id] ?? {} }))
  }
  await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify(sidecar))
  return dir
}

const turn = (dir: string, input: Partial<TurnInput>, turnId = `t${seq++}`) => runTurn({ directory_path: dir, turn_id: turnId, ...input } as TurnInput, env)
const attrs = (dir: string, id: string) => JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', `${id}.json`), 'utf8')).attributes
const recordOf = (dir: string) => JSON.parse(readFileSync(path.join(dir, RECORD_REL), 'utf8'))
const sidecarOf = (dir: string) => JSON.parse(readFileSync(path.join(dir, SIDECAR_REL), 'utf8'))
function data(r: TurnResult) {
  if (!r.ok) throw new Error(`${r.code} ${JSON.stringify(r.errors)}`)
  return r.data
}

const staffGroup = { op: 'set', name: 'staff', elements: ['staff'] }
const entraFact = { op: 'create', kind: 'sign_in', words: 'staff sign in through Entra', certainty: 'seen', user_groups: [STAFF], enforcing_place: 'idp' }
/** A sign-in fact the floor key takes: a plain statement of absence (a mechanism's value goes to the class fields). */
const noLoginFact = { ...entraFact, words: 'staff have no login' }

describe('a turn with shared facts', () => {
  it('fills the key a carried fact answers, with its canonical value, and says it back', async () => {
    const dir = await model()
    const d = data(await turn(dir, { groups: [staffGroup], facts: [noLoginFact] }))
    expect(d.facts_created).toHaveLength(1)
    expect(attrs(dir, 'admin').authentication_type).toBe('none')
    const id = d.facts_created![0]!.id
    expect(recordOf(dir).values.admin.authentication_type).toEqual({ basis: 'fact', value: 'none', source: `fact:${id}`, written_by_server: true })
    expect(sidecarOf(dir).unpushed).toEqual(expect.arrayContaining([{ element: 'component:admin', class: 'attributes' }]))
    expect(d.say_back).toContain('filled: authentication_type × Admin app ← none')
  })

  it('writes a mechanism to the class fields that carry it, never to the floor key', async () => {
    const dir = await model()
    const id = data(await turn(dir, { facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }] })).facts_created![0]!.id
    const d = data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db'] }] }))
    expect(attrs(dir, 'db')).toEqual({ encrypted_at_rest: true })
    expect(d.say_back).toContain('filled: encrypted_at_rest × Orders DB ← true')
  })

  it('fills a flow whose attribute file a pull left out, and never writes over one it can\'t read: it says so, by names', async () => {
    const dir = await model()
    // As pulled back: platform ids and the flows' own names. Two flows of a class with no value yet and no file; one
    // with a file that can't be read; one with no class.
    const HTTPS = { id: 'k-https', name: 'HTTP/S Request', category: 'Network', module: { name: 'dethernety-general' } }
    const U = { f1: '41b7945c-bff7-477d-bb6d-d1b32a58c809', f2: '856aea60-0878-4da7-88bc-92d8c373509f', f3: 'e7e9ca6d-d0c0-4e49-9d74-bc9c968edafa', f4: '05b6c5aa-ab4a-4e89-9922-2b1b828d7192' }
    const named = (id: string, name: string, s: string, t: string, cls: object | null) => ({ id, name, source: { id: s }, target: { id: t }, ...(cls ? { classData: cls } : {}) })
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [
      named(U.f1, 'Admin console requests', 'staff', 'admin', HTTPS), named(U.f2, 'Staff sign-in', 'staff', 'idp', HTTPS),
      named(U.f3, 'Token check', 'admin', 'idp', null), named(U.f4, 'Order queries', 'admin', 'db', HTTPS),
    ] }))
    await fs.mkdir(path.join(dir, 'attributes', 'dataFlows'), { recursive: true })
    await fs.writeFile(path.join(dir, 'attributes', 'dataFlows', `${U.f2}.json`), '{ not json')
    const id = data(await turn(dir, { facts: [{ op: 'create', kind: 'transit', words: 'plain HTTP', certainty: 'seen' }] })).facts_created![0]!.id
    const d = data(await turn(dir, { facts: [{ op: 'confirm', id, elements: [U.f1, U.f2, U.f3, U.f4] }] }))
    const flowFile = (fid: string) => JSON.parse(readFileSync(path.join(dir, 'attributes', 'dataFlows', `${fid}.json`), 'utf8'))
    expect(flowFile(U.f1)).toEqual({ elementId: U.f1, elementType: 'dataFlow', elementName: 'Admin console requests', classData: HTTPS, attributes: expect.objectContaining({ encryption_in_transit: 'none' }) })
    expect(flowFile(U.f4).attributes).toMatchObject({ encryption_in_transit: 'none' })
    // Named as the facts' lines name a flow, by its ends: never by an id.
    expect(d.say_back).toContain('filled: encryption_in_transit × Staff → Admin app, Admin app → Orders DB ← none')
    // The unreadable file: untouched, and said.
    expect(readFileSync(path.join(dir, 'attributes', 'dataFlows', `${U.f2}.json`), 'utf8')).toBe('{ not json')
    expect(d.say_back).toMatch(/^not filled: .*encryption_in_transit × Staff → Entra \(its attribute file can't be read: never written over\)$/m)
    // A flow with no class has no file to begin, as before.
    expect(existsSync(path.join(dir, 'attributes', 'dataFlows', `${U.f3}.json`))).toBe(false)
    for (const u of Object.values(U)) expect(d.say_back).not.toContain(u)
  })

  it('clears its fill when the fact is retracted, and only that', async () => {
    const dir = await model({ db: { encryption_at_rest: 'by hand' } })
    const id = data(await turn(dir, { groups: [staffGroup], facts: [noLoginFact] })).facts_created![0]!.id
    const d = data(await turn(dir, { facts: [{ op: 'retract', id }] }))
    expect(attrs(dir, 'admin').authentication_type).toBeNull()
    expect(recordOf(dir).values.admin.authentication_type).toMatchObject({ basis: 'cleared', value: null })
    expect(attrs(dir, 'db').encryption_at_rest).toBe('by hand')
    expect(d.say_back).toContain('cleared: authentication_type × Admin app')
  })

  it('never fills a field the person declined, or one a hand-written value holds', async () => {
    const dir = await model()
    data(await turn(dir, { sidecar: [{ key: 'declined', op: 'add', value: { element: 'component:Admin app', field: 'authentication_type' } }], groups: [staffGroup], facts: [noLoginFact] }))
    expect(attrs(dir, 'admin').authentication_type).toBeUndefined()
    const other = await model({ admin: { authentication_type: 'own login' } })
    const d = data(await turn(other, { groups: [staffGroup], facts: [noLoginFact] }))
    expect(attrs(other, 'admin').authentication_type).toBe('own login')
    expect(d.say_back).toContain('kept: authentication_type × Admin app')
  })

  it('records a stated absence on the excepted element: the missing protection is never lost', async () => {
    const dir = await model()
    const id = data(await turn(dir, { groups: [staffGroup], facts: [entraFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'except', id, element: 'admin', words: 'the admin app has no login' }] }))
    expect(attrs(dir, 'admin').authentication_type).toBe('none')
    expect(recordOf(dir).values.admin.authentication_type).toMatchObject({ basis: 'person', value: 'none' })
  })

  it('fills nothing from words that are not a plain statement of one mechanism', async () => {
    const dir = await model()
    data(await turn(dir, { groups: [staffGroup], facts: [{ ...entraFact, words: 'staff will sign in through Entra soon' }] }))
    expect(attrs(dir, 'admin').authentication_type).toBeUndefined()
  })

  it('refuses the whole turn on one refused op, writing nothing', async () => {
    const dir = await model()
    const before = readFileSync(path.join(dir, SIDECAR_REL), 'utf8')
    const r = await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'x' }], groups: [staffGroup], facts: [entraFact, { op: 'confirm', id: 'f_nope', clearly_covered: true }] })
    expect(r).toMatchObject({ ok: false, code: 'fact_op_refused', errors: [{ index: 1, code: 'facts:unknown_fact' }] })
    expect(readFileSync(path.join(dir, SIDECAR_REL), 'utf8')).toBe(before)
    expect(attrs(dir, 'admin').authentication_type).toBeUndefined()
  })

  it('applies its ops once when retried after a commit that stopped before the journal', async () => {
    const dir = await model()
    const first = data(await turn(dir, { groups: [staffGroup], facts: [entraFact] }, 'turn-a'))
    // The journal's last write lost: the turn id is not in it.
    const jf = journalFile(dir, await fs.realpath(dir))
    const journal = JSON.parse(readFileSync(jf, 'utf8'))
    writeFileSync(jf, JSON.stringify({ ...journal, turns: [] }))
    const again = data(await turn(dir, { groups: [staffGroup], facts: [entraFact] }, 'turn-a'))
    expect(again.facts_created).toEqual(first.facts_created)
    expect(recordOf(dir).facts).toHaveLength(1)
    expect(again.say_back).toContain('facts and groups: already applied')
  })

  it('lists every fact not retracted, by id, on a turn that changed facts, and not otherwise', async () => {
    const dir = await model()
    const d = data(await turn(dir, { groups: [staffGroup], facts: [entraFact, { op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }] }))
    const [a, b] = d.facts_created!.map((c) => c.id)
    expect(d.facts).toEqual([
      { id: a, kind: 'sign_in', words: 'staff sign in through Entra', state: 'confirmed', certainty: 'seen' },
      // An open fact carries the list a bare "yes" would confirm, by name.
      { id: b, kind: 'at_rest', words: 'encrypted with KMS', state: 'open', certainty: 'seen', shown: ['Orders DB'] },
    ])
    const r = data(await turn(dir, { facts: [{ op: 'retract', id: b }] }))
    expect(r.facts!.map((f) => f.id)).toEqual([a])
    expect(data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] })).facts).toBeUndefined()
  })

  it('returns the facts it made on a retry of a turn fully committed', async () => {
    const dir = await model()
    const first = data(await turn(dir, { groups: [staffGroup], facts: [entraFact] }, 'turn-b'))
    const again = data(await turn(dir, { groups: [staffGroup], facts: [entraFact] }, 'turn-b'))
    expect(again.status).toBe('already_applied')
    expect(again.facts_created).toEqual(first.facts_created)
  })

  it('says a declined field back once, in the turn that changed the facts', async () => {
    const dir = await model()
    const d = data(await turn(dir, { sidecar: [{ key: 'declined', op: 'add', value: { element: 'component:Admin app', field: 'authentication_type' } }], groups: [staffGroup], facts: [noLoginFact] }))
    expect(d.say_back).toContain('declined: authentication_type × Admin app')
    const quiet = data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] }))
    expect(quiet.say_back).not.toContain('declined')
  })

  it('leaves no question id, rule name or technique id in the record, the sidecar or the journal', async () => {
    const dir = await model()
    data(await turn(dir, { groups: [staffGroup], facts: [entraFact, { op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'told', owner: 'group IT' }] }))
    const journal = readFileSync(journalFile(dir, await fs.realpath(dir)), 'utf8')
    for (const text of [readFileSync(path.join(dir, RECORD_REL), 'utf8'), readFileSync(path.join(dir, SIDECAR_REL), 'utf8'), journal]) {
      expect(text).not.toMatch(/\bq_[A-Za-z0-9]/)
      expect(text).not.toMatch(/\b(T|DS)\d{4}(\.\d{3})?\b/)
    }
  })

  it('refuses the change set\'s write of a fact\'s key where the person stated a difference, this turn\'s too', async () => {
    const dir = await model()
    const id = data(await turn(dir, { groups: [staffGroup], facts: [{ ...entraFact, enforcing_place: undefined }] })).facts_created![0]!.id
    const write = { op: 'attributes.set', element_id: 'admin', field: 'authentication_type', value: 'SSO (Entra ID)' }
    // The same turn's `except` counts.
    const same = await turn(dir, { changes: [write], facts: [{ op: 'except', id, element: 'admin', words: 'the admin app has its own login' }] })
    expect(same).toMatchObject({ ok: false, errors: [expect.objectContaining({ code: 'excepted_by_fact' })] })
    data(await turn(dir, { facts: [{ op: 'except', id, element: 'admin', words: 'the admin app has its own login' }] }))
    expect(await turn(dir, { changes: [write] })).toMatchObject({ ok: false, errors: [expect.objectContaining({ code: 'excepted_by_fact' })] })
    // Another key on the element is the change set's to write.
    const other = await turn(dir, { changes: [{ ...write, field: 'encryption_in_transit', value: 'TLS' }] })
    expect(other.ok ? 'ok' : JSON.stringify(other)).toBe('ok')
  })

  it('makes a told fact one open question per field it would fill, owned by the unit, and in asked', async () => {
    const dir = await model()
    const d = data(await turn(dir, { groups: [staffGroup], facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'told', owner: 'group IT' }] }))
    const id = d.facts_created![0]!.id
    expect(sidecarOf(dir).open_questions).toEqual([expect.objectContaining({ element: 'component:Orders DB', field: 'encryption_at_rest', role: 'group IT', fact: id })])
    expect(sidecarOf(dir).asked).toEqual(expect.arrayContaining([expect.objectContaining({ element: 'component:Orders DB', field: 'encryption_at_rest' })]))
    expect(attrs(dir, 'db').encryption_at_rest).toBeUndefined()
    // Restated as seen, the question goes and the value is filled.
    data(await turn(dir, { facts: [{ op: 'correct', id, kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }] }))
    expect(sidecarOf(dir).open_questions ?? []).toEqual([])
  })

  it('keeps the agent\'s own open questions when it recomputes the server\'s', async () => {
    const mine = { element: 'component:Admin app', role: 'dev lead', question: 'who deploys it?' }
    const dir = await model({}, { stage: 'p2', open_questions: [mine] })
    data(await turn(dir, { facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'told', owner: 'group IT' }] }))
    expect(sidecarOf(dir).open_questions[0]).toEqual(mine)
    expect(sidecarOf(dir).open_questions).toHaveLength(2)
  })
})

describe('a turn after a save', () => {
  /** The model as the save's export leaves it: each element's class data has no category, and the class cache has it for every class but the administrator's, whose entry is an old one. */
  async function savedModel(): Promise<string> {
    const dir = await model()
    const structure = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8'))
    for (const c of structure.defaultBoundary.components) c.classData = { id: c.classData.id, name: c.classData.name, module: c.classData.module }
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(structure))
    await fs.mkdir(path.join(dir, '.dethereal', 'class-cache'), { recursive: true })
    for (const cls of [ADMIN, APP, IDP, DB]) {
      await fs.writeFile(path.join(dir, '.dethereal', 'class-cache', `${cls.id}.json`), JSON.stringify({
        classId: cls.id, className: cls.name, classType: 'component', cachedAt: new Date().toISOString(), module: cls.module,
        ...(cls === ADMIN ? {} : { category: cls.category }),
        template: { schema: { properties: { notes: { type: 'string' } } } },
      }))
    }
    return dir
  }
  /** The platform, answering only the administrator class's lookup, with its category. */
  const platform: TurnEnv = {
    ...env,
    client: {
      query: async ({ variables }: { variables: Record<string, unknown> }) => {
        if (variables.classId !== ADMIN.id) throw new Error('not served')
        return { data: { componentClasses: [{ ...ADMIN, template: JSON.stringify({ schema: { properties: { notes: { type: 'string' } } } }), module: [ADMIN.module] }] } }
      },
    } as never,
  }

  it('takes a class\'s category from the class cache once the class step has fetched it again', async () => {
    const dir = await savedModel()
    const before = await turn(dir, { groups: [staffGroup], facts: [noLoginFact] })
    expect(before).toMatchObject({ ok: false, errors: [expect.objectContaining({ code: expect.stringContaining('group_element_unclassed') })] })

    // A new person of the same class: the class step asks the platform and rewrites the cache entry, with the category.
    // The files still hold the class both with and without it, so they alone don't say the category.
    const d = data(await runTurn({
      directory_path: dir, turn_id: `t${seq++}`,
      changes: [
        { op: 'element.upsert', id: 'ops', kind: 'external_entity', name: 'Ops staff' },
        { op: 'class.set', element_id: 'ops', class_id: ADMIN.id },
      ],
      groups: [staffGroup], facts: [noLoginFact],
    } as TurnInput, platform))
    expect(JSON.parse(readFileSync(path.join(dir, '.dethereal', 'class-cache', `${ADMIN.id}.json`), 'utf8')).category).toBe('External Actors')
    const staff = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8')).defaultBoundary.components.find((c: { id: string }) => c.id === 'staff')
    expect(staff.classData.category).toBeUndefined()
    expect(d.facts_created).toHaveLength(1)
    expect(attrs(dir, 'admin').authentication_type).toBe('none')
  })
})

describe('a group refused for its elements', () => {
  const platform: TurnEnv = {
    ...env,
    client: {
      query: async ({ variables }: { variables: Record<string, unknown> }) => {
        if (variables.classId !== ADMIN.id) throw new Error('not served')
        return { data: { componentClasses: [{ ...ADMIN, type: 'EXTERNAL_ENTITY', template: JSON.stringify({ schema: { properties: { notes: { type: 'string' } } } }), module: [ADMIN.module] }] } }
      },
    } as never,
  }
  const temps = (name: string) => ({ op: 'element.upsert', id: 'temps', kind: 'external_entity', name })
  const tempsGroup = { op: 'set', name: 'temps', elements: ['temps', 'admin'] }

  it('names each element refused, as the turn sent it, with one sentence on what to do', async () => {
    const dir = await model()
    data(await turn(dir, { changes: [temps('Temp staff')] } as Partial<TurnInput>))
    expect(await turn(dir, { groups: [tempsGroup] })).toEqual({ ok: false, code: 'fact_op_refused', retryable: false, errors: [
      { index: 0, code: 'groups:group_element_unclassed', elements: ['temps'], detail: 'Temp staff has no class: in this same turn, before the groups op, send a class.set giving it a class of its type whose category is External Actors, User Devices or Client Devices, such as End User' },
      { index: 0, code: 'groups:group_element_not_people', elements: ['admin'], detail: 'Admin app is not people or their devices by its class: leave it out of the group, or correct the class if it is wrong' },
    ] })
  })

  it('names the parts a sign-in names that it can\'t cover, each with why and what to do', async () => {
    const dir = await model()
    const fact = { ...entraFact, enforcing_place: undefined, elements: ['db', 'idp', 'staff'] }
    expect(await turn(dir, { groups: [staffGroup], facts: [fact] })).toEqual({ ok: false, code: 'fact_op_refused', retryable: false, errors: [
      { index: 0, code: 'facts:element_store', elements: ['db'], detail: 'Orders DB is a store: the fact covers the processes people sign in to, so send the fact without it, and not at all if no part it names is left' },
      { index: 0, code: 'facts:element_outside', elements: ['staff'], detail: 'Staff is outside the system, so the fact can\'t cover it: send the fact without it, and not at all if no part it names is left' },
    ] })
  })

  it('names an element by the id the turn sent, not the platform id a save gave it', async () => {
    const dir = await model()
    data(await turn(dir, { changes: [{ op: 'element.upsert', id: 'P-TEMPS', kind: 'external_entity', name: 'Temp staff' }] } as Partial<TurnInput>))
    await withInterviewLock(dir, { origin: ORIGIN, sub: SUB }, (tx) => tx.commit({ record: { ...tx.record, ids: [...tx.record.ids, { local: 'temps', platform: 'P-TEMPS' }] } }))
    const r = await turn(dir, { groups: [{ op: 'set', name: 'temps', elements: ['temps'] }] })
    expect(r).toMatchObject({ ok: false, errors: [{ code: 'groups:group_element_unclassed', elements: ['temps'], detail: expect.stringMatching(/^Temp staff has no class: /) }] })
  })

  it('leaves a name the detail cannot hold to the elements', async () => {
    const dir = await model()
    data(await turn(dir, { changes: [temps('Zeitarbeit-Kräfte')] } as Partial<TurnInput>))
    const r = await turn(dir, { groups: [{ op: 'set', name: 'temps', elements: ['temps'] }] })
    expect(r).toMatchObject({ ok: false, errors: [{ code: 'groups:group_element_unclassed', elements: ['temps'], detail: expect.stringMatching(/^The element listed has no class: /) }] })
  })

  it('takes the group once the same turn gives the element a people class first', async () => {
    const dir = await model()
    data(await turn(dir, { changes: [temps('Temp staff')] } as Partial<TurnInput>))
    data(await runTurn({
      directory_path: dir, turn_id: `t${seq++}`,
      changes: [{ op: 'class.set', element_id: 'temps', class_id: ADMIN.id }],
      groups: [{ op: 'set', name: 'temps', elements: ['temps'] }],
    } as TurnInput, platform))
    expect(recordOf(dir).groups).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'temps', elements: ['temps'] })]))
  })

  it('says it for one element and for several, for each refusal', () => {
    expect(groupRefusalDetail('group_element_unclassed', ['Staff', 'Field technicians', "Ostra's engineers"])).toBe(
      "Staff, Field technicians and Ostra's engineers have no class: in this same turn, before the groups op, send a class.set for each, giving it a class of its type whose category is External Actors, User Devices or Client Devices, such as End User")
    expect(groupRefusalDetail('group_element_service', ['SendGrid'])).toBe('SendGrid is an outside service by its class: a group holds people or their devices only, so leave it out of the group')
    expect(groupRefusalDetail('group_element_service', ['SendGrid', 'WeTransfer'])).toBe('SendGrid and WeTransfer are outside services by their class: a group holds people or their devices only, so leave them out of the group')
    expect(groupRefusalDetail('group_element_not_people', ['Orders DB', 'Admin app'])).toBe('Orders DB and Admin app are not people or their devices by their class: leave them out of the group, or correct the class if it is wrong')
    expect(groupRefusalDetail('unknown_element', ['x'])).toBeUndefined()
  })

  it('says why a sign-in fact can\'t cover a part it names, for one part and for several', () => {
    expect(namedPartRefusalDetail('element_not_reached', ['Lonely'])).toBe("No drawn flow reaches Lonely from the group's elements: ask the person how those people get there")
    expect(namedPartRefusalDetail('element_unclassed', ['Bare', 'Gadget'])).toBe("Bare and Gadget have no class: propose one, and on a yes send its class.set in the fact's turn, before it")
    expect(namedPartRefusalDetail('element_store', ['Orders DB', 'Archive'])).toBe('Orders DB and Archive are stores: the fact covers the processes people sign in to, so send the fact without them, and not at all if no part it names is left')
    expect(namedPartRefusalDetail('element_outside', ['Vendor portal', 'Mailer'])).toBe("Vendor portal and Mailer are outside the system, so the fact can't cover them: send the fact without them, and not at all if no part it names is left")
    // A name the detail can't hold leaves the names to the error's elements.
    expect(namedPartRefusalDetail('element_unclassed', ['nexus-01'])).toBe("The element listed has no class: propose one, and on a yes send its class.set in the fact's turn, before it")
    expect(namedPartRefusalDetail('unknown_element', ['x'])).toBeUndefined()
  })
})

describe('a turn with a control', () => {
  const KMS = { id: 'cls-kms', name: 'Key Management Service', category: 'Data Protection', template: { schema: { properties: { key_rotation_enabled: { type: 'boolean' } } } } }
  const upsert = (factId: string) => ({ op: 'control.upsert', fact_id: factId, key: 'k-kms', class_id: 'cls-kms', name: 'Cloud KMS', fields: { key_rotation_enabled: true } })
  const madeFact = async (dir: string) => data(await turn(dir, { facts: [{ op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }] })).facts_created![0]!.id

  it('refuses a control when there is no sign-in to look its class up', async () => {
    const dir = await model()
    const id = await madeFact(dir)
    expect(await turn(dir, { facts: [upsert(id)] })).toMatchObject({ ok: false, errors: [{ index: 0, code: 'facts:control_class_unusable' }] })
  })

  it('records the control, its class looked up before the lock, and places it once its fact is confirmed', async () => {
    const dir = await model()
    const id = await madeFact(dir)
    const lookups: string[] = []
    const signedIn: TurnEnv = {
      ...env, client: {} as never,
      stubTemplates: (async (_c: unknown, _d: string, classes: Array<{ classId: string; classType: string }>) => {
        lookups.push(...classes.map((c) => `${c.classType}:${c.classId}`))
        return { templates: new Map([['cls-kms', KMS]]), classTypes: new Map([['cls-kms', 'control']]), failed: new Map(), warnings: [] }
      }) as never,
    }
    const d = data(await runTurn({ directory_path: dir, turn_id: `t${seq++}`, facts: [{ op: 'confirm', id, elements: ['db'] }, upsert(id)] } as TurnInput, signedIn))
    expect(lookups).toEqual(['control:cls-kms'])
    expect(recordOf(dir).facts[0].controls).toEqual([expect.objectContaining({ key: 'k-kms', name: 'Cloud KMS', pushed: 'none', supports: ['db'] })])
    expect(d.say_back).toContain('noted: control Cloud KMS for fact')
  })
})

describe('a turn with data items', () => {
  const PERSONAL = { id: 'k-personal', name: 'Customer & Personal Data', module: { id: 'mod-general', name: 'dethernety-general' } }
  /** An orders item kept in the orders DB, carried on the admin app's query; its sensitivity as given. */
  async function itemModel(sensitivity = 'confidential'): Promise<string> {
    const dir = await model()
    const structure = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8'))
    for (const c of structure.defaultBoundary.components) if (c.id === 'db') c.dataItemIds = ['d-orders']
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(structure))
    const flows = JSON.parse(readFileSync(path.join(dir, 'dataflows.json'), 'utf8'))
    for (const f of flows.dataFlows) if (f.id === 'f4') f.dataItemIds = ['d-orders']
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify(flows))
    await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [{ id: 'd-orders', name: 'Orders', classData: PERSONAL, sensitivity }] }))
    return dir
  }
  const itemAttrs = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'attributes', 'dataItems', 'd-orders.json'), 'utf8')).attributes
  const kmsFact = { op: 'create', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen' }

  it('fills the item\'s fields from every place once its placement is confirmed, and not before', async () => {
    const dir = await itemModel()
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db'] }] }))
    expect(existsSync(path.join(dir, 'attributes', 'dataItems', 'd-orders.json'))).toBe(false)
    const d = data(await turn(dir, { placements: [{ data_item: 'd-orders', places: ['db', 'f4'], complete: true }] }))
    expect(d.say_back).toContain('placement confirmed: Orders')
    expect(itemAttrs(dir)).toMatchObject({ encrypted_at_rest: true, keys_managed_in_hsm_or_kms: true })
    expect(d.say_back).toContain('Orders: encrypted_at_rest, keys_managed_in_hsm_or_kms hold in every place it is kept')
    expect(recordOf(dir).values['d-orders'].encrypted_at_rest).toMatchObject({ basis: 'weakest_copy' })
  })

  it('refuses a placement over parts the person was not shown, saying what differs by name, writing nothing', async () => {
    const dir = await itemModel()
    const r = await turn(dir, { placements: [{ data_item: 'd-orders', places: ['admin'], complete: true }] })
    expect(r).toMatchObject({ ok: false, code: 'fact_op_refused', errors: [{ index: 0, code: 'placements:placement_changed', detail: 'not shown: Orders DB; no longer a place: Admin app' }] })
    expect(existsSync(path.join(dir, '.dethereal', 'interview-record.json'))).toBe(false)
  })

  it('confirms a placement over the parts shown, recording the flows it travels on, and resets it when a flow comes to carry it', async () => {
    const dir = await itemModel()
    // The parts only, as the person is shown them: the flow it travels on is recorded with them.
    const d = data(await turn(dir, { placements: [{ data_item: 'd-orders', places: ['db'], complete: true }] }))
    expect(d.say_back).toContain('placement confirmed: Orders (1 place)')
    expect(recordOf(dir).placements).toEqual({ 'd-orders': { places: ['component:db:STORE', 'flow:f4:admin:db'] } })
    // Now the item travels on a second flow too: the placement no longer stands.
    const flows = JSON.parse(readFileSync(path.join(dir, 'dataflows.json'), 'utf8'))
    for (const f of flows.dataFlows) if (f.id === 'f3') f.dataItemIds = ['d-orders']
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify(flows))
    const after = data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] }))
    expect(after.say_back).toContain('placement no longer complete: Orders')
    expect(recordOf(dir).placements).toBeUndefined()
  })

  it('resets a placement whose places changed, clearing what it filled', async () => {
    const dir = await itemModel()
    const id = data(await turn(dir, { facts: [kmsFact] })).facts_created![0]!.id
    data(await turn(dir, { facts: [{ op: 'confirm', id, elements: ['db'] }], placements: [{ data_item: 'd-orders', places: ['db', 'f4'], complete: true }] }))
    expect(itemAttrs(dir).encrypted_at_rest).toBe(true)
    // The item is also kept on the admin app's own disk now: the person never confirmed that.
    const structure = JSON.parse(readFileSync(path.join(dir, 'structure.json'), 'utf8'))
    for (const c of structure.defaultBoundary.components) if (c.id === 'idp') { c.type = 'STORE'; c.dataItemIds = ['d-orders'] }
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(structure))
    const d = data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] }))
    expect(d.say_back).toContain('placement no longer complete: Orders')
    expect(itemAttrs(dir).encrypted_at_rest).toBeNull()
    expect(recordOf(dir).placements).toBeUndefined()
  })

  it('opens a conflict for a sensitivity below the class\'s floor at a read-back, and again while it stays below', async () => {
    const dir = await itemModel('internal')
    // Not every turn: the person acts on it at the read-back.
    data(await turn(dir, { sidecar: [{ key: 'notes', op: 'add', value: 'n' }] }))
    expect(sidecarOf(dir).conflicts).toBeUndefined()
    data(await turn(dir, { read_back: true }))
    const conflict = { element: 'data_item:Orders', field: 'sensitivity', status: 'open', reason: 'below_class_floor', floor: 'confidential' }
    expect(sidecarOf(dir).conflicts).toEqual([conflict])
    // The agent settles it away; the next read-back opens it again.
    data(await turn(dir, { sidecar: [{ key: 'conflicts', op: 'set', value: [] }] }))
    data(await turn(dir, { read_back: true }))
    expect(sidecarOf(dir).conflicts).toEqual([conflict])
  })

  it('opens no conflict for a floor from the class name alone: that is Gate 3\'s waiver question', async () => {
    const dir = await itemModel('internal')
    const items = { dataItems: [{ id: 'd-orders', name: 'Orders', classData: { id: 'k-sess', name: 'Session Cache', module: { id: 'm-x', name: 'another-module' } }, sensitivity: 'internal' }] }
    await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify(items))
    data(await turn(dir, { read_back: true }))
    expect(sidecarOf(dir).conflicts).toBeUndefined()
  })
})

