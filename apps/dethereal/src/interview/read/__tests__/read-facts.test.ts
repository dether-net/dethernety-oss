/**
 * The shared facts at a read: the fill is staged over the platform's model as read, and stays a local change the next
 * save sends; where the server keys can't be trusted nothing is filled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { SplitModel } from '@dethernety/dt-core'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { resetSavesForTest } from '../../changes/push-state.js'
import { SIDECAR_REL, withInterviewLock } from '../../record/index.js'
import type { Fact } from '../../record/schema.js'
import { runRead, type ReadEnv } from '../read.js'
import { fakeExporter, MODEL_ID, pulled } from './fake-exporter.js'

vi.setConfig({ testTimeout: 30_000 })

const base = process.cwd()
const ORIGIN = 'https://platform-canary-5c1.example'
const SUB = 'sub-canary-0aa'
const BINDING = { origin: ORIGIN, sub: SUB }
const realHome = process.env.HOME
const token = `x.${Buffer.from(JSON.stringify({ sub: SUB })).toString('base64url')}.y`
const env: ReadEnv = { client: {} as never, identityToken: token, platformUrl: ORIGIN }

let root = ''
let home = ''
let seq = 0

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-read-facts-'))
  home = await fs.mkdtemp(path.join(base, '.test-read-facts-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  resetSavesForTest()
})
afterEach(async () => {
  resetSavesForTest()
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

const DB_CLASS = { id: 'k-db', name: 'Relational Database', category: 'Data Storage', module: { name: 'dethernety-general' } }

/** The platform's model: an API and an orders database, classed by name and category. */
function platform(): SplitModel {
  return {
    manifest: { schemaVersion: '2.0.0', format: 'split', model: { id: MODEL_ID, name: 'Shop', defaultBoundaryId: 'P-ROOT' } },
    structure: { defaultBoundary: { id: 'P-ROOT', name: 'System', positionX: 0, positionY: 0, components: [
      { id: 'P-API', name: 'API', type: 'PROCESS', positionX: 0, positionY: 0, classData: { id: 'k-app', name: 'Application Service', category: 'Application Processing' } },
      { id: 'P-DB', name: 'Orders DB', type: 'STORE', positionX: 200, positionY: 0, classData: DB_CLASS },
    ] } },
    dataFlows: [{ id: 'P-F1', name: 'Query', source: { id: 'P-API' }, target: { id: 'P-DB' } }],
    dataItems: [],
    attributes: {
      components: {
        'P-API': { elementId: 'P-API', elementType: 'component', classData: { id: 'k-app' }, attributes: { authentication_type: 'sso' } },
        'P-DB': { elementId: 'P-DB', elementType: 'component', classData: DB_CLASS, attributes: {} },
      },
    },
  } as unknown as SplitModel
}

const kmsFact: Fact = {
  id: 'f_kms', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen', state: 'confirmed',
  confirmed: [{ elementId: 'P-DB', how: 'named' }], shown: ['P-DB'], exceptions: [], likely_different: [],
}

/** A pulled model whose record holds the at-rest fact, confirmed on the database by name. */
async function model(): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
  await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p2' }))
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(platform().manifest))
  await withInterviewLock(dir, BINDING, (tx) => tx.commit({ record: { ...tx.record, facts: [kmsFact] }, server: { unpushed: [], platform_ids: {}, asked: [] } }))
  await pulled(dir, platform())
  return dir
}

const dbAttrs = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-DB.json'), 'utf8')).attributes

describe('the shared facts at a read', () => {
  it('fills over the platform\'s model, and the fill stays a local change the next save sends', async () => {
    const dir = await model()
    const r = await runRead({ directory_path: dir }, env, { exporter: fakeExporter(() => platform()) })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.status).toBe('read')
    expect(r.data.facts_changed).toEqual(expect.arrayContaining([expect.stringContaining('filled: 1 value')]))
    expect(dbAttrs(dir).encrypted_at_rest).toBe(true)
    // The facts by id, so an agent can name one after a compaction.
    expect(r.data.facts).toEqual([{ id: 'f_kms', kind: 'at_rest', words: 'encrypted with KMS', state: 'confirmed', certainty: 'seen' }])
    expect(JSON.parse(readFileSync(path.join(dir, SIDECAR_REL), 'utf8')).unpushed).toEqual(expect.arrayContaining([{ element: 'component:P-DB', class: 'attributes' }]))
    // The baseline is the platform's: the fill reads as unsaved, and is never read over.
    const next = await runRead({ directory_path: dir }, env, { exporter: fakeExporter(() => platform()) })
    expect(next).toMatchObject({ ok: true, data: { status: 'unsaved_changes' } })
    expect(dbAttrs(dir).encrypted_at_rest).toBe(true)
  })

  it('reads a class\'s category the platform\'s export leaves out from the class cache', async () => {
    // Staff sign in to the API with no login; the export's class data has no category, so only the cache says Staff are people.
    const withStaff = (): SplitModel => {
      const m = platform() as unknown as { structure: { defaultBoundary: { components: object[] } }; dataFlows: object[]; attributes: { components: Record<string, object> } }
      m.structure.defaultBoundary.components.push({ id: 'P-STAFF', name: 'Staff', type: 'EXTERNAL_ENTITY', positionX: 400, positionY: 0, classData: { id: 'k-user', name: 'End User' } })
      m.dataFlows.push({ id: 'P-F2', name: 'Sign in', source: { id: 'P-STAFF' }, target: { id: 'P-API' } })
      m.attributes.components['P-API'] = { elementId: 'P-API', elementType: 'component', classData: { id: 'k-app' }, attributes: {} }
      return m as unknown as SplitModel
    }
    const signIn: Fact = {
      id: 'f_login', kind: 'sign_in', words: 'staff have no login', certainty: 'seen', state: 'confirmed', user_groups: ['g_staff'],
      confirmed: [{ elementId: 'P-API', how: 'named' }], shown: ['P-API'], exceptions: [], likely_different: [],
    }
    const run = async (category: boolean) => {
      const dir = path.join(root, `m${seq++}`)
      await fs.mkdir(path.join(dir, '.dethereal', 'class-cache'), { recursive: true })
      await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p2' }))
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(platform().manifest))
      await fs.writeFile(path.join(dir, '.dethereal', 'class-cache', 'k-user.json'), JSON.stringify({
        classId: 'k-user', className: 'End User', classType: 'component', ...(category ? { category: 'External Actors' } : {}),
        template: { schema: { properties: { notes: { type: 'string' } } } },
      }))
      await withInterviewLock(dir, BINDING, (tx) => tx.commit({
        record: { ...tx.record, facts: [signIn], groups: [{ id: 'g_staff', name: 'staff', elements: ['P-STAFF'] }] },
        server: { unpushed: [], platform_ids: {}, asked: [] },
      }))
      await pulled(dir, withStaff())
      const r = await runRead({ directory_path: dir }, env, { exporter: fakeExporter(() => withStaff()) })
      if (!r.ok) throw new Error(r.code)
      return JSON.parse(readFileSync(path.join(dir, 'attributes', 'components', 'P-API.json'), 'utf8')).attributes
    }
    expect((await run(true)).authentication_type).toBe('none')
    expect((await run(false)).authentication_type).toBeUndefined()
  })

  it('fills nothing where the server keys can\'t be trusted, and says so', async () => {
    const dir = await model()
    // The sidecar edited outside the server: its server-owned keys are no longer vouched for.
    writeFileSync(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p2', unpushed: [] }))
    const r = await runRead({ directory_path: dir }, env, { exporter: fakeExporter(() => platform()) })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.warnings).toContain('facts_not_filled')
    expect(dbAttrs(dir).encrypted_at_rest).toBeUndefined()
  })
})

describe('the weakest copy at a read', () => {
  it('fills a data item\'s fields from its confirmed placement, as a local change', async () => {
    const withItem = (): SplitModel => {
      const p = platform() as unknown as { structure: { defaultBoundary: { components: Array<Record<string, unknown>> } }; dataItems: unknown[] }
      for (const c of p.structure.defaultBoundary.components) if (c.id === 'P-DB') c.dataItemIds = ['P-ORDERS']
      p.dataItems = [{ id: 'P-ORDERS', name: 'Orders', classData: { id: 'k-personal', name: 'Customer & Personal Data', module: { id: 'm-1', name: 'dethernety-general' } } }]
      return p as unknown as SplitModel
    }
    const dir = path.join(root, `m${seq++}`)
    await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
    await fs.writeFile(path.join(dir, SIDECAR_REL), JSON.stringify({ stage: 'p2' }))
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(withItem().manifest))
    await withInterviewLock(dir, BINDING, (tx) => tx.commit({
      record: { ...tx.record, facts: [kmsFact], placements: { 'P-ORDERS': { places: ['component:P-DB:STORE'] } } },
      server: { unpushed: [], platform_ids: {}, asked: [] },
    }))
    await pulled(dir, withItem())
    const r = await runRead({ directory_path: dir }, env, { exporter: fakeExporter(() => withItem()) })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.facts_changed).toEqual(expect.arrayContaining([expect.stringContaining('from every place it is kept')]))
    expect(JSON.parse(readFileSync(path.join(dir, 'attributes', 'dataItems', 'P-ORDERS.json'), 'utf8')).attributes.encrypted_at_rest).toBe(true)
    expect(await runRead({ directory_path: dir }, env, { exporter: fakeExporter(() => withItem()) })).toMatchObject({ ok: true, data: { status: 'unsaved_changes' } })
  })
})

