import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { discoveryEntryFor, jewelReasons, localCopyOf, localJoin, sourceLocators } from '../joins.js'

const PLATFORM = 'https://platform.example.test'

describe("the scope's crown-jewel reason", () => {
  it('names every jewel the scope maps to the element, in the scope order', () => {
    const scope = { crown_jewels: ['Order history', 'Card data'], crown_jewel_elements: { 'Order history': ['db', 'app'], 'Card data': ['db'], Other: 'db' } }
    expect(jewelReasons(scope, 'db')).toEqual(['Order history', 'Card data'])
    expect(jewelReasons(scope, 'gw')).toEqual([])
    for (const bad of [null, [], 'x', { crown_jewel_elements: [] }]) expect(jewelReasons(bad, 'db')).toEqual([])
  })
})

describe('discovery locators, through the citation rules', () => {
  const discovery = {
    elements: [
      { suggestedType: 'component', suggestedName: 'API Gateway', sources: [{ type: 'code', file: 'gw/server.ts', line: 12 }] },
      { suggestedType: 'component', suggestedName: 'api gateway', sources: [{ type: 'code', file: 'other.ts' }] },
      { suggestedType: 'dataFlow', suggestedName: 'Orders API', sources: [{ type: 'network_config', file: 'nginx.conf', line: 4 }] },
    ],
    unreadSecretFiles: [{ file: 'deploy/creds.yaml', class: 'manifest', tracked: true, referencedBy: [] }],
  }

  it('finds the entry by kind and name, exact first, then ignoring case', () => {
    expect(discoveryEntryFor(discovery, 'component', 'API Gateway')).toBe(discovery.elements[0])
    expect(discoveryEntryFor(discovery, 'component', 'API GATEWAY')).toBe(discovery.elements[0])
    expect(discoveryEntryFor(discovery, 'flow', 'Orders API')).toBe(discovery.elements[2])
    expect(discoveryEntryFor(discovery, 'component', 'Orders API')).toBeNull()
    expect(discoveryEntryFor({ elements: 'x' }, 'component', 'API Gateway')).toBeNull()
  })

  it('drops and counts a secret, an absolute path, a climb out, a source discovery did not read, and an unread secret file', () => {
    const entry = {
      sources: [
        { file: './gw/server.ts', line: 12 },
        { file: 'gw/routes.ts' },
        { file: '.env', line: 1 },
        { file: '/etc/passwd', line: 1 },
        { file: '../outside/app.ts', line: 3 },
        { file: 'never/read.ts', line: 9 },
        { file: 'deploy/creds.yaml', line: 2 },
        { file: 'gw/a b.ts', line: 1 },
        { type: 'manual' },
        'not a source',
      ],
    }
    const discovered = new Set(['gw/server.ts', 'gw/routes.ts', '.env', '/etc/passwd', '../outside/app.ts', 'deploy/creds.yaml', 'gw/a b.ts'])
    expect(sourceLocators(entry, discovered, new Set(['deploy/creds.yaml']))).toEqual({ locators: ['gw/server.ts:12', 'gw/routes.ts'], left_out: 6 })
  })
})

describe('the local join', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dossier-joins-'))
    vi.stubEnv('DETHERNETY_URL', PLATFORM)
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  const model = async (rel: string, sync: unknown) => {
    await mkdir(join(root, rel, '.dethereal'), { recursive: true })
    await writeFile(join(root, rel, '.dethereal', 'sync.json'), JSON.stringify(sync))
    return join(root, rel)
  }

  it('finds the linked local copy of a platform model through the registry', async () => {
    await model('models/other', { platform_model_id: 'model-2', platform_url: PLATFORM })
    await model('models/elsewhere', { platform_model_id: 'model-1', platform_url: 'https://another.example.test' })
    await model('models/shop', { platform_model_id: 'model-1', platform_url: PLATFORM })
    await mkdir(join(root, '.dethernety'))
    await writeFile(join(root, '.dethernety', 'models.json'), JSON.stringify({ models: [{ path: 'missing' }, { path: 'models/other' }, { path: 'models/elsewhere' }, { path: 'models/shop' }, 7] }))
    expect((await localCopyOf('model-1', root))?.endsWith(join('models', 'shop'))).toBe(true)
    expect(await localCopyOf('model-3', root)).toBeNull()
  })

  it('has no local copy without a registry', async () => {
    expect(await localCopyOf('model-1', root)).toBeNull()
  })

  it("joins the jewel reason and the element's locators from the copy's files", async () => {
    const dir = await model('models/shop', { platform_model_id: 'model-1', platform_url: PLATFORM })
    await writeFile(join(dir, '.dethereal', 'scope.json'), JSON.stringify({ crown_jewel_elements: { 'Order history': ['db'] } }))
    await writeFile(join(dir, '.dethereal', 'discovery.json'), JSON.stringify({
      elements: [{ suggestedType: 'component', suggestedName: 'Orders database', sources: [{ file: 'db/schema.sql', line: 1 }, { file: '.env' }] }],
    }))
    expect(await localJoin(dir, { id: 'db', kind: 'component', name: 'Orders database' })).toEqual({ jewel_reasons: ['Order history'], locators: ['db/schema.sql:1'], locators_left_out: 1 })
    expect(await localJoin(dir, { id: 'gw', kind: 'component', name: 'API gateway' })).toEqual({ jewel_reasons: [], locators: [], locators_left_out: 0 })
  })

  it('reads a broken or missing file as nothing to join', async () => {
    const dir = await model('models/shop', { platform_model_id: 'model-1', platform_url: PLATFORM })
    await writeFile(join(dir, '.dethereal', 'scope.json'), '{ not json')
    expect(await localJoin(dir, { id: 'db', kind: 'component', name: 'Orders database' })).toEqual({ jewel_reasons: [], locators: [], locators_left_out: 0 })
  })
})
