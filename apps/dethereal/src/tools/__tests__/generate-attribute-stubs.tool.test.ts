import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { generateAttributeStubsTool } from '../generate-attribute-stubs.tool.js'
import type { ToolContext } from '../base-tool.js'

// =============================================================================
// Mock DtClass — intercept the import so getClassById is testable
// =============================================================================

// Must use vi.hoisted() to define the mock fn before vi.mock hoists
const { mockGetClassById } = vi.hoisted(() => {
  return { mockGetClassById: vi.fn() }
})

vi.mock('@dethernety/dt-core', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>
  return {
    ...actual,
    DtClass: class MockDtClass {
      constructor(_apolloClient: any) {}
      getClassById = mockGetClassById
    },
  }
})

// =============================================================================
// Test Helpers
// =============================================================================

const contextWithClient: ToolContext = {
  debug: false,
  apolloClient: {} as any, // Truthy — passes requiresClient check
}

const contextWithoutClient: ToolContext = { debug: false }

/** Minimal structure with classified components */
function makeStructure(components: Array<{ id: string; name: string; type?: string; classData?: any }>) {
  return {
    defaultBoundary: {
      id: 'b-root',
      name: 'System',
      components,
    },
  }
}

/** A class template with schema properties */
function makeClassTemplate(properties: Record<string, any>) {
  return {
    schema: { properties },
  }
}

/** Write a model directory with structure, dataflows, data-items */
async function writeModel(
  tmpDir: string,
  structure: any,
  dataFlows: any[] = [],
  dataItems: any[] = [],
) {
  await fs.writeFile(path.join(tmpDir, 'manifest.json'), JSON.stringify({
    schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'Test', defaultBoundaryId: 'b-root' },
  }, null, 2))
  await fs.writeFile(path.join(tmpDir, 'structure.json'), JSON.stringify(structure, null, 2))
  await fs.writeFile(path.join(tmpDir, 'dataflows.json'), JSON.stringify({ dataFlows }, null, 2))
  await fs.writeFile(path.join(tmpDir, 'data-items.json'), JSON.stringify({ dataItems }, null, 2))
  await fs.mkdir(path.join(tmpDir, 'attributes', 'boundaries'), { recursive: true })
  await fs.mkdir(path.join(tmpDir, 'attributes', 'components'), { recursive: true })
  await fs.mkdir(path.join(tmpDir, 'attributes', 'dataFlows'), { recursive: true })
  await fs.mkdir(path.join(tmpDir, 'attributes', 'dataItems'), { recursive: true })
}

// =============================================================================
// Tests
// =============================================================================

describe('GenerateAttributeStubsTool', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(process.cwd(), '.test-stubs-'))
    mockGetClassById.mockReset()
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  // -------------------------------------------------------------------------
  // Metadata
  // -------------------------------------------------------------------------

  it('should have correct tool metadata', () => {
    expect(generateAttributeStubsTool.name).toBe('generate_attribute_stubs')
    expect(generateAttributeStubsTool.requiresClient).toBe(true)
  })

  // -------------------------------------------------------------------------
  // Auth check
  // -------------------------------------------------------------------------

  it('should return error when no Apollo client', async () => {
    await writeModel(tmpDir, makeStructure([]))
    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithoutClient,
    )
    expect(result.success).toBe(false)
    expect(result.error).toContain('authentication')
  })

  // -------------------------------------------------------------------------
  // No classified elements
  // -------------------------------------------------------------------------

  it('should return zero counts when no elements are classified', async () => {
    await writeModel(tmpDir, makeStructure([
      { id: 'c-1', name: 'Unclassified' },
    ]))

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(0)
    expect(result.data!.skipped).toBe(0)
    expect(result.data!.warnings).toContain('No classified elements found.')
    expect(mockGetClassById).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // Basic stub generation — no existing file
  // -------------------------------------------------------------------------

  it("records the class's module in its cache entry, and leaves a malformed one out", async () => {
    await writeModel(tmpDir, makeStructure([
      { id: 'c-redis', name: 'Redis', type: 'STORE', classData: { id: 'class-redis', name: 'Redis' } },
      { id: 'c-api', name: 'API', type: 'PROCESS', classData: { id: 'class-api', name: 'API' } },
    ]))
    mockGetClassById.mockImplementation(async ({ classId }: { classId: string }) => ({
      id: classId,
      name: classId,
      template: makeClassTemplate({ tls_enabled: { type: 'boolean' } }),
      module: classId === 'class-redis' ? { id: 'mod-general', name: 'dethernety-general' } : { id: 'bad id', name: 'x' },
    }))
    const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
    expect(result.success).toBe(true)
    const cached = async (id: string) => JSON.parse(await fs.readFile(path.join(tmpDir, '.dethereal', 'class-cache', `${id}.json`), 'utf-8'))
    expect((await cached('class-redis')).module).toEqual({ id: 'mod-general', name: 'dethernety-general' })
    expect(await cached('class-api')).not.toHaveProperty('module')
  })

  it("never writes a guide's security_impact to the cache, and keeps the cache and the template-field lists out of git", async () => {
    await writeModel(tmpDir, makeStructure([
      { id: 'c-redis', name: 'Redis', type: 'STORE', classData: { id: 'class-redis', name: 'Redis' } },
      { id: 'c-api', name: 'API', type: 'PROCESS', classData: { id: 'class-api', name: 'API' } },
    ]))
    mockGetClassById.mockImplementation(async ({ classId }: { classId: string }) => ({
      id: classId,
      name: classId,
      template: makeClassTemplate({ tls_enabled: { type: 'boolean' } }),
      // An object guide, and one given as JSON text.
      guide: classId === 'class-redis'
        ? [{ option_name: 'tls_enabled', security_impact: 'top', how_to_obtain: [{ instruction: 'look', security_impact: 'nested' }] }]
        : JSON.stringify([{ option_name: 'tls_enabled', security_impact: 'top' }]),
    }))
    const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
    expect(result.success).toBe(true)
    const cacheDir = path.join(tmpDir, '.dethereal', 'class-cache')
    for (const f of await fs.readdir(cacheDir)) {
      expect(await fs.readFile(path.join(cacheDir, f), 'utf-8'), f).not.toContain('security_impact')
    }
    const redis = JSON.parse(await fs.readFile(path.join(cacheDir, 'class-redis.json'), 'utf-8'))
    expect(redis.guide).toEqual([{ option_name: 'tls_enabled', how_to_obtain: [{ instruction: 'look' }] }])
    const api = JSON.parse(await fs.readFile(path.join(cacheDir, 'class-api.json'), 'utf-8'))
    expect(api.guide).toEqual([{ option_name: 'tls_enabled' }])
    const ignore = (await fs.readFile(path.join(tmpDir, '.dethereal', '.gitignore'), 'utf-8')).split('\n')
    expect(ignore).toContain('class-cache/')
    expect(ignore).toContain('template-fields/')
    expect(result.data!.warnings.join(' ')).not.toContain('.gitignore could not be written')
  })

  it('cleans every cache entry an older version wrote, a class the model no longer uses included, and names one it cannot read', async () => {
    await writeModel(tmpDir, makeStructure([
      { id: 'c-api', name: 'API', type: 'PROCESS', classData: { id: 'class-api', name: 'API' } },
    ]))
    const cacheDir = path.join(tmpDir, '.dethereal', 'class-cache')
    await fs.mkdir(cacheDir, { recursive: true })
    const old = { classId: 'class-gone', className: 'Gone', classType: 'component', cachedAt: '2026-01-01T00:00:00.000Z', template: makeClassTemplate({ a: { type: 'string' } }),
      guide: [{ option_name: 'a', security_impact: 'old text' }] }
    await fs.writeFile(path.join(cacheDir, 'class-gone.json'), JSON.stringify(old, null, 2))
    await fs.writeFile(path.join(cacheDir, 'class-broken.json'), '{ "guide": [{ "security_impact": "old" }')
    mockGetClassById.mockResolvedValue({ id: 'class-api', name: 'API', template: makeClassTemplate({ tls_enabled: { type: 'boolean' } }), guide: [] })
    const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
    expect(result.success).toBe(true)
    expect(JSON.parse(await fs.readFile(path.join(cacheDir, 'class-gone.json'), 'utf-8'))).toEqual({ ...old, guide: [{ option_name: 'a' }] })
    expect(result.data!.warnings.join(' ')).toContain('.dethereal/class-cache/class-broken.json could not be read, so guide text an older version cached may remain in it')
  })

  describe('a call that stubs nothing still cleans the cache and keeps it out of git', () => {
    const old = { classId: 'class-gone', className: 'Gone', classType: 'component', cachedAt: '2026-01-01T00:00:00.000Z', template: makeClassTemplate({ a: { type: 'string' } }),
      guide: [{ option_name: 'a', nested: { security_impact: 'old nested' }, security_impact: 'old text' }] }

    async function withOldEntry(components: Array<{ id: string; name: string; type?: string; classData?: any }>) {
      await writeModel(tmpDir, makeStructure(components))
      const cacheDir = path.join(tmpDir, '.dethereal', 'class-cache')
      await fs.mkdir(cacheDir, { recursive: true })
      await fs.writeFile(path.join(cacheDir, 'class-gone.json'), JSON.stringify(old, null, 2))
    }

    async function expectCleaned() {
      const text = await fs.readFile(path.join(tmpDir, '.dethereal', 'class-cache', 'class-gone.json'), 'utf-8')
      expect(text).not.toContain('security_impact')
      expect(JSON.parse(text)).toEqual({ ...old, guide: [{ option_name: 'a', nested: {} }] })
      const ignore = (await fs.readFile(path.join(tmpDir, '.dethereal', '.gitignore'), 'utf-8')).split('\n')
      expect(ignore).toContain('class-cache/')
      expect(ignore).toContain('template-fields/')
    }

    it('with no classified element', async () => {
      await withOldEntry([{ id: 'c-1', name: 'Unclassified' }])
      const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
      expect(result.success).toBe(true)
      expect(result.data!.warnings).toEqual(['No classified elements found.'])
      expect(mockGetClassById).not.toHaveBeenCalled()
      await expectCleaned()
    })

    it('with element_ids that match no element', async () => {
      await withOldEntry([{ id: 'c-api', name: 'API', type: 'PROCESS', classData: { id: 'class-api', name: 'API' } }])
      const result = await generateAttributeStubsTool.run({ directory_path: tmpDir, element_ids: ['c-nowhere'] }, contextWithClient)
      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(0)
      expect(mockGetClassById).not.toHaveBeenCalled()
      await expectCleaned()
    })

    it('with no platform client, when called directly', async () => {
      // The server (server.ts, callTool) and BaseTool.run both refuse a client-dependent tool without a client before
      // execute() runs, so this case is reached only by a direct call; it pins that the local cleanup comes first.
      await withOldEntry([{ id: 'c-api', name: 'API', type: 'PROCESS', classData: { id: 'class-api', name: 'API' } }])
      const result = await generateAttributeStubsTool.execute({ directory_path: tmpDir }, contextWithoutClient)
      expect(result.success).toBe(false)
      expect(result.error).toContain('Apollo client not available')
      expect(result.warnings).toBeUndefined()
      expect(mockGetClassById).not.toHaveBeenCalled()
      await expectCleaned()
    })
  })

  it('should create new attribute file from template when none exists', async () => {
    const classId = 'class-redis'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-redis', name: 'Redis', type: 'STORE', classData: { id: classId, name: 'Redis' } },
    ]))

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'Redis',
      category: 'Data Storage',
      template: makeClassTemplate({
        requirepass_present: { type: 'boolean', default: false },
        tls_enabled: { type: 'boolean' },
        bind_addresses: { type: 'string', default: '127.0.0.1' },
      }),
      guide: [{ option_name: 'requirepass_present' }],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(1)
    expect(result.data!.cached_classes).toBe(1)
    expect(result.data!.failed).toHaveLength(0)

    // Verify attribute file
    const attrPath = path.join(tmpDir, 'attributes', 'components', 'c-redis.json')
    const attrs = JSON.parse(await fs.readFile(attrPath, 'utf-8'))
    expect(attrs.elementId).toBe('c-redis')
    expect(attrs.elementType).toBe('component')
    expect(attrs.elementName).toBe('Redis')
    expect(attrs.classData.id).toBe(classId)
    // Every template field seeds null regardless of the schema `default` — a
    // default is authoring metadata, not an observation about this element,
    // and a pre-filled field drops off the enricher's null-based checklist.
    expect(attrs.attributes.requirepass_present).toBeNull() // schema default false NOT written
    expect(attrs.attributes.tls_enabled).toBeNull() // no default → null
    expect(attrs.attributes.bind_addresses).toBeNull() // schema default '127.0.0.1' NOT written

    // Verify class cache
    const cachePath = path.join(tmpDir, '.dethereal', 'class-cache', `${classId}.json`)
    const cache = JSON.parse(await fs.readFile(cachePath, 'utf-8'))
    expect(cache.classId).toBe(classId)
    expect(cache.className).toBe('Redis')
    expect(cache.classType).toBe('component')
    // The platform's export leaves the category out of the model's class data: the cache keeps it.
    expect(cache.category).toBe('Data Storage')
    expect(cache.template).toBeDefined()

    // Verify template field manifest
    const manifestPath = path.join(tmpDir, '.dethereal', 'template-fields', 'c-redis.json')
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf-8'))
    expect(manifest.classId).toBe(classId)
    expect(manifest.templateFields).toContain('requirepass_present')
    expect(manifest.templateFields).toContain('tls_enabled')
    expect(manifest.templateFields).toContain('bind_addresses')
  })

  // -------------------------------------------------------------------------
  // Merge — existing values preserved
  // -------------------------------------------------------------------------

  it('should preserve existing attribute values during merge', async () => {
    const classId = 'class-pg'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-pg', name: 'PostgreSQL', type: 'STORE', classData: { id: classId, name: 'PostgreSQL' } },
    ]))

    // Write existing attribute file with enriched values and plugin fields
    const existingAttrs = {
      elementId: 'c-pg',
      elementType: 'component',
      elementName: 'PostgreSQL',
      classData: { id: classId, name: 'PostgreSQL' },
      attributes: {
        ssl_enabled: true,             // enriched value — must NOT be overwritten
        asset_criticality: 'high',     // plugin field — must be preserved
      },
    }
    await fs.writeFile(
      path.join(tmpDir, 'attributes', 'components', 'c-pg.json'),
      JSON.stringify(existingAttrs, null, 2),
    )

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'PostgreSQL',
      template: makeClassTemplate({
        ssl_enabled: { type: 'boolean', default: false }, // template default — existing TRUE wins
        log_connections: { type: 'boolean' },              // new field — added with null
        password_encryption: { type: 'string', default: 'scram-sha-256' },
      }),
      guide: [],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(1)

    const attrs = JSON.parse(await fs.readFile(
      path.join(tmpDir, 'attributes', 'components', 'c-pg.json'), 'utf-8',
    ))

    // Existing enriched value preserved (not overwritten by template default)
    expect(attrs.attributes.ssl_enabled).toBe(true)

    // Plugin fields preserved
    expect(attrs.attributes.asset_criticality).toBe('high')

    // New template fields added — always null, never the schema default
    expect(attrs.attributes.log_connections).toBeNull()
    expect(attrs.attributes.password_encryption).toBeNull()
  })

  // -------------------------------------------------------------------------
  // Flat format normalization
  // -------------------------------------------------------------------------

  it('should normalize flat-format attribute files and merge template', async () => {
    const classId = 'class-nginx'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-nginx', name: 'Nginx', type: 'PROCESS', classData: { id: classId, name: 'Nginx' } },
    ]))

    // Write flat-format file (agent-written)
    const flatAttrs = {
      componentId: 'c-nginx',
      name: 'Nginx',
      type: 'PROCESS',
      authentication: 'none',
      encryption_in_transit: 'TLS 1.3',
    }
    await fs.writeFile(
      path.join(tmpDir, 'attributes', 'components', 'c-nginx.json'),
      JSON.stringify(flatAttrs, null, 2),
    )

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'Nginx',
      template: makeClassTemplate({
        allowed_tls_protocols: { type: 'string' },
        enable_hsts: { type: 'boolean', default: false },
      }),
      guide: [],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)

    const attrs = JSON.parse(await fs.readFile(
      path.join(tmpDir, 'attributes', 'components', 'c-nginx.json'), 'utf-8',
    ))

    // Should be in structured format now
    expect(attrs.elementId).toBe('c-nginx')
    expect(attrs.elementType).toBe('component')
    expect(attrs.attributes).toBeDefined()

    // Flat-format attributes preserved (metadata stripped)
    expect(attrs.attributes.authentication).toBe('none')
    expect(attrs.attributes.encryption_in_transit).toBe('TLS 1.3')
    // Metadata fields NOT in attributes
    expect(attrs.attributes.componentId).toBeUndefined()
    expect(attrs.attributes.name).toBeUndefined()
    expect(attrs.attributes.type).toBeUndefined()

    // Template fields added — always null, never the schema default
    expect(attrs.attributes.allowed_tls_protocols).toBeNull()
    expect(attrs.attributes.enable_hsts).toBeNull()
  })

  // -------------------------------------------------------------------------
  // Idempotency
  // -------------------------------------------------------------------------

  it('should be idempotent — second run skips already-stubbed elements', async () => {
    const classId = 'class-redis'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-redis', name: 'Redis', type: 'STORE', classData: { id: classId, name: 'Redis' } },
    ]))

    const classResult = {
      id: classId,
      name: 'Redis',
      template: makeClassTemplate({
        requirepass_present: { type: 'boolean' },
        tls_enabled: { type: 'boolean' },
      }),
      guide: [],
    }
    mockGetClassById.mockResolvedValue(classResult)

    // First run
    const result1 = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )
    expect(result1.success).toBe(true)
    expect(result1.data!.generated).toBe(1)
    expect(result1.data!.skipped).toBe(0)

    const attrs1 = await fs.readFile(
      path.join(tmpDir, 'attributes', 'components', 'c-redis.json'), 'utf-8',
    )

    // Second run — should skip
    const result2 = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )
    expect(result2.success).toBe(true)
    expect(result2.data!.generated).toBe(0)
    expect(result2.data!.skipped).toBe(1)

    // File content unchanged (except modifiedAt timestamp)
    const attrs2 = JSON.parse(await fs.readFile(
      path.join(tmpDir, 'attributes', 'components', 'c-redis.json'), 'utf-8',
    ))
    expect(attrs2.attributes.requirepass_present).toBeNull()
    expect(attrs2.attributes.tls_enabled).toBeNull()
  })

  // -------------------------------------------------------------------------
  // Class deduplication
  // -------------------------------------------------------------------------

  it('should deduplicate classes — 3 elements with 1 class = 1 fetch', async () => {
    const classId = 'class-svc'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-1', name: 'Svc A', type: 'PROCESS', classData: { id: classId, name: 'Microservice' } },
      { id: 'c-2', name: 'Svc B', type: 'PROCESS', classData: { id: classId, name: 'Microservice' } },
      { id: 'c-3', name: 'Svc C', type: 'PROCESS', classData: { id: classId, name: 'Microservice' } },
    ]))

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'Microservice',
      template: makeClassTemplate({
        health_check_enabled: { type: 'boolean', default: true },
      }),
      guide: [],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(3)
    expect(result.data!.cached_classes).toBe(1)

    // DtClass.getClassById called exactly once despite 3 elements
    expect(mockGetClassById).toHaveBeenCalledTimes(1)
    expect(mockGetClassById).toHaveBeenCalledWith({ classId, classType: 'component' })
  })

  // -------------------------------------------------------------------------
  // Empty template — skip with warning
  // -------------------------------------------------------------------------

  it('should skip elements whose class has no template properties', async () => {
    const classId = 'class-empty'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-1', name: 'Mystery', type: 'PROCESS', classData: { id: classId, name: 'Empty Class' } },
    ]))

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'Empty Class',
      template: {}, // No schema
      guide: [],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(0)
    expect(result.data!.skipped).toBe(1)
    expect(result.data!.warnings.length).toBeGreaterThan(0)
    expect(result.data!.warnings[0]).toContain('Empty Class')
  })

  // -------------------------------------------------------------------------
  // Filtered mode — element_ids
  // -------------------------------------------------------------------------

  it('should only generate stubs for specified element_ids', async () => {
    const classId = 'class-svc'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-1', name: 'Svc A', type: 'PROCESS', classData: { id: classId, name: 'Microservice' } },
      { id: 'c-2', name: 'Svc B', type: 'PROCESS', classData: { id: classId, name: 'Microservice' } },
    ]))

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'Microservice',
      template: makeClassTemplate({
        health_check_enabled: { type: 'boolean', default: true },
      }),
      guide: [],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir, element_ids: ['c-1'] },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(1)

    // Only c-1 should have an attribute file
    const c1Exists = await fs.stat(path.join(tmpDir, 'attributes', 'components', 'c-1.json')).then(() => true).catch(() => false)
    const c2Exists = await fs.stat(path.join(tmpDir, 'attributes', 'components', 'c-2.json')).then(() => true).catch(() => false)
    expect(c1Exists).toBe(true)
    expect(c2Exists).toBe(false)
  })

  // -------------------------------------------------------------------------
  // Failed class fetch — element added to failed[]
  // -------------------------------------------------------------------------

  it('should add elements to failed when class fetch fails', async () => {
    await writeModel(tmpDir, makeStructure([
      { id: 'c-1', name: 'Broken', type: 'STORE', classData: { id: 'class-missing', name: 'Missing' } },
    ]))

    mockGetClassById.mockResolvedValue(undefined) // class not found

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    expect(result.data!.generated).toBe(0)
    expect(result.data!.failed).toHaveLength(1)
    expect(result.data!.failed[0]!.element_id).toBe('c-1')
  })

  // -------------------------------------------------------------------------
  // Default extraction
  // -------------------------------------------------------------------------

  it('should seed every template field null, ignoring schema defaults', async () => {
    const classId = 'class-db'
    await writeModel(tmpDir, makeStructure([
      { id: 'c-db', name: 'DB', type: 'STORE', classData: { id: classId, name: 'Database' } },
    ]))

    mockGetClassById.mockResolvedValue({
      id: classId,
      name: 'Database',
      template: makeClassTemplate({
        ssl_enabled: { type: 'boolean', default: true },
        max_connections: { type: 'number', default: 100 },
        log_format: { type: 'string' }, // no default
        backup_enabled: { type: 'boolean', default: false },
      }),
      guide: [],
    })

    const result = await generateAttributeStubsTool.run(
      { directory_path: tmpDir },
      contextWithClient,
    )

    expect(result.success).toBe(true)
    const attrs = JSON.parse(await fs.readFile(
      path.join(tmpDir, 'attributes', 'components', 'c-db.json'), 'utf-8',
    ))

    // `default: true` is the dangerous case — seeding it asserts a control is
    // PRESENT with no evidence, which suppresses a finding rather than raising
    // a spurious one. Every default shape must seed null.
    expect(attrs.attributes.ssl_enabled).toBeNull() // default: true NOT written
    expect(attrs.attributes.max_connections).toBeNull() // default: 100 NOT written
    expect(attrs.attributes.log_format).toBeNull() // no default
    expect(attrs.attributes.backup_enabled).toBeNull() // default: false NOT written

    // The template field is still declared — seeding null must not drop it
    // from the stub, or it leaves the enrichment checklist entirely.
    expect(Object.keys(attrs.attributes).sort()).toEqual(
      ['backup_enabled', 'log_format', 'max_connections', 'ssl_enabled'],
    )

    // The defaults remain available to the enricher via the class cache.
    const cached = JSON.parse(await fs.readFile(
      path.join(tmpDir, '.dethereal', 'class-cache', `${classId}.json`), 'utf-8',
    ))
    expect(cached.template.schema.properties.ssl_enabled.default).toBe(true)
  })

  // -------------------------------------------------------------------------
  // Cache fallback
  // -------------------------------------------------------------------------

  describe('Cache fallback', () => {
    it('should use class cache as fallback when platform fetch throws', async () => {
      const classId = 'class-redis'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-redis', name: 'Redis', type: 'STORE', classData: { id: classId, name: 'Redis' } },
      ]))

      // Pre-populate cache (simulating a previous successful run)
      const classCacheDir = path.join(tmpDir, '.dethereal', 'class-cache')
      await fs.mkdir(classCacheDir, { recursive: true })
      await fs.writeFile(path.join(classCacheDir, `${classId}.json`), JSON.stringify({
        classId,
        className: 'Redis',
        classType: 'component',
        cachedAt: new Date().toISOString(),
        template: makeClassTemplate({
          requirepass_present: { type: 'boolean', default: false },
          tls_enabled: { type: 'boolean' },
        }),
        guide: [{ option_name: 'requirepass_present' }],
      }, null, 2))

      // Platform fails
      mockGetClassById.mockRejectedValue(new Error('Network error'))

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir },
        contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(1)
      expect(result.data!.failed).toHaveLength(0)
      expect(result.data!.warnings.some(w => w.includes('loaded from cache'))).toBe(true)

      // Verify attribute file was created from cached template
      const attrs = JSON.parse(await fs.readFile(
        path.join(tmpDir, 'attributes', 'components', 'c-redis.json'), 'utf-8',
      ))
      expect(attrs.attributes.requirepass_present).toBeNull()
      expect(attrs.attributes.tls_enabled).toBeNull()
    })

    it('should fail elements when platform fetch fails and no cache exists', async () => {
      await writeModel(tmpDir, makeStructure([
        { id: 'c-1', name: 'Mystery', type: 'STORE', classData: { id: 'class-missing', name: 'Missing' } },
      ]))

      mockGetClassById.mockRejectedValue(new Error('Network error'))

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir },
        contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(0)
      expect(result.data!.failed).toHaveLength(1)
      expect(result.data!.failed[0]!.reason).toContain('no cache available')
    })

    it('should produce staleness warning when cache is older than 7 days', async () => {
      const classId = 'class-old'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-old', name: 'OldService', type: 'PROCESS', classData: { id: classId, name: 'OldService' } },
      ]))

      // Write cache with date > 7 days ago
      const classCacheDir = path.join(tmpDir, '.dethereal', 'class-cache')
      await fs.mkdir(classCacheDir, { recursive: true })
      const staleDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
      await fs.writeFile(path.join(classCacheDir, `${classId}.json`), JSON.stringify({
        classId,
        className: 'OldService',
        classType: 'component',
        cachedAt: staleDate,
        template: makeClassTemplate({
          health_check: { type: 'boolean', default: true },
        }),
        guide: [],
      }, null, 2))

      mockGetClassById.mockResolvedValue(undefined) // null return

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir },
        contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(1)
      expect(result.data!.failed).toHaveLength(0)
      expect(result.data!.warnings.some(w => w.includes('older than 7 days'))).toBe(true)

      // Stubs still generated despite staleness
      const attrs = JSON.parse(await fs.readFile(
        path.join(tmpDir, 'attributes', 'components', 'c-old.json'), 'utf-8',
      ))
      expect(attrs.attributes.health_check).toBeNull()
    })

    it('should use cache fallback when getClassById returns null', async () => {
      const classId = 'class-null'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-null', name: 'NullClass', type: 'PROCESS', classData: { id: classId, name: 'NullClass' } },
      ]))

      const classCacheDir = path.join(tmpDir, '.dethereal', 'class-cache')
      await fs.mkdir(classCacheDir, { recursive: true })
      await fs.writeFile(path.join(classCacheDir, `${classId}.json`), JSON.stringify({
        classId,
        className: 'NullClass',
        classType: 'component',
        cachedAt: new Date().toISOString(),
        template: makeClassTemplate({ port: { type: 'number', default: 8080 } }),
        guide: [],
      }, null, 2))

      mockGetClassById.mockResolvedValue(undefined) // returns null/undefined

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir },
        contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(1)
      expect(result.data!.failed).toHaveLength(0)
      expect(result.data!.warnings.some(w => w.includes('loaded from cache'))).toBe(true)
    })
  })

  // -------------------------------------------------------------------------
  // Reclassification
  // -------------------------------------------------------------------------

  describe('Reclassification', () => {
    it('should remove unenriched old template fields and add new ones on reclassification', async () => {
      const oldClassId = 'class-mysql'
      const newClassId = 'class-postgres'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-db', name: 'Database', type: 'STORE',
          classData: { id: newClassId, name: 'PostgreSQL' } },
      ]))

      // Write existing attribute file (was MySQL)
      await fs.writeFile(
        path.join(tmpDir, 'attributes', 'components', 'c-db.json'),
        JSON.stringify({
          elementId: 'c-db', elementType: 'component', elementName: 'Database',
          classData: { id: oldClassId, name: 'MySQL' },
          attributes: {
            innodb_buffer_pool_size: null,  // MySQL-specific, unenriched → REMOVED
            ssl_enabled: true,              // enriched → KEPT
            asset_criticality: 'high',      // plugin field → KEPT
          },
        }, null, 2),
      )

      // Write old manifest (MySQL)
      const templateFieldsDir = path.join(tmpDir, '.dethereal', 'template-fields')
      await fs.mkdir(templateFieldsDir, { recursive: true })
      await fs.writeFile(path.join(templateFieldsDir, 'c-db.json'), JSON.stringify({
        classId: oldClassId,
        className: 'MySQL',
        templateFields: ['innodb_buffer_pool_size', 'ssl_enabled'],
        generatedAt: new Date().toISOString(),
      }, null, 2))

      // New class (PostgreSQL) template
      mockGetClassById.mockResolvedValue({
        id: newClassId, name: 'PostgreSQL',
        template: makeClassTemplate({
          ssl_enabled: { type: 'boolean', default: false },  // shared field
          log_connections: { type: 'boolean' },               // new field
          password_encryption: { type: 'string', default: 'scram-sha-256' },
        }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.reclassified).toBe(1)

      const attrs = JSON.parse(await fs.readFile(
        path.join(tmpDir, 'attributes', 'components', 'c-db.json'), 'utf-8',
      ))

      // Old unenriched field removed
      expect(attrs.attributes.innodb_buffer_pool_size).toBeUndefined()
      // Enriched shared field preserved (not overwritten by default false)
      expect(attrs.attributes.ssl_enabled).toBe(true)
      // New fields added — always null, never the new class's schema default
      expect(attrs.attributes.log_connections).toBeNull()
      expect(attrs.attributes.password_encryption).toBeNull()
      // Plugin field untouched
      expect(attrs.attributes.asset_criticality).toBe('high')

      // Manifest updated to new class
      const manifest = JSON.parse(await fs.readFile(
        path.join(templateFieldsDir, 'c-db.json'), 'utf-8',
      ))
      expect(manifest.classId).toBe(newClassId)
      expect(manifest.templateFields).toContain('log_connections')
      expect(manifest.templateFields).not.toContain('innodb_buffer_pool_size')
    })

    it('should preserve enriched (non-null) old template fields during reclassification', async () => {
      const oldClassId = 'class-a'
      const newClassId = 'class-b'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-1', name: 'Svc', type: 'PROCESS',
          classData: { id: newClassId, name: 'ClassB' } },
      ]))

      await fs.writeFile(
        path.join(tmpDir, 'attributes', 'components', 'c-1.json'),
        JSON.stringify({
          elementId: 'c-1', elementType: 'component', elementName: 'Svc',
          classData: { id: oldClassId, name: 'ClassA' },
          attributes: {
            old_field_enriched: 'important-value',  // enriched → keep
            old_field_null: null,                    // unenriched → remove
          },
        }, null, 2),
      )

      const templateFieldsDir = path.join(tmpDir, '.dethereal', 'template-fields')
      await fs.mkdir(templateFieldsDir, { recursive: true })
      await fs.writeFile(path.join(templateFieldsDir, 'c-1.json'), JSON.stringify({
        classId: oldClassId, className: 'ClassA',
        templateFields: ['old_field_enriched', 'old_field_null'],
        generatedAt: new Date().toISOString(),
      }, null, 2))

      mockGetClassById.mockResolvedValue({
        id: newClassId, name: 'ClassB',
        template: makeClassTemplate({ new_field: { type: 'string' } }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.reclassified).toBe(1)

      const attrs = JSON.parse(await fs.readFile(
        path.join(tmpDir, 'attributes', 'components', 'c-1.json'), 'utf-8',
      ))

      expect(attrs.attributes.old_field_enriched).toBe('important-value')
      expect(attrs.attributes.old_field_null).toBeUndefined()
      expect(attrs.attributes.new_field).toBeNull()
    })

    it('should never touch plugin fields during reclassification', async () => {
      const oldClassId = 'class-old'
      const newClassId = 'class-new'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-1', name: 'Store', type: 'STORE',
          classData: { id: newClassId, name: 'NewStore' } },
      ]))

      await fs.writeFile(
        path.join(tmpDir, 'attributes', 'components', 'c-1.json'),
        JSON.stringify({
          elementId: 'c-1', elementType: 'component', elementName: 'Store',
          classData: { id: oldClassId, name: 'OldStore' },
          attributes: {
            asset_criticality: 'high',
            credential_scope: ['db-creds'],
            monitoring_tools: ['SIEM'],
            old_template_field: null,
          },
        }, null, 2),
      )

      const templateFieldsDir = path.join(tmpDir, '.dethereal', 'template-fields')
      await fs.mkdir(templateFieldsDir, { recursive: true })
      await fs.writeFile(path.join(templateFieldsDir, 'c-1.json'), JSON.stringify({
        classId: oldClassId, className: 'OldStore',
        templateFields: ['old_template_field'],
        generatedAt: new Date().toISOString(),
      }, null, 2))

      mockGetClassById.mockResolvedValue({
        id: newClassId, name: 'NewStore',
        template: makeClassTemplate({ new_field: { type: 'boolean', default: false } }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      const attrs = JSON.parse(await fs.readFile(
        path.join(tmpDir, 'attributes', 'components', 'c-1.json'), 'utf-8',
      ))

      // All plugin fields preserved
      expect(attrs.attributes.asset_criticality).toBe('high')
      expect(attrs.attributes.credential_scope).toEqual(['db-creds'])
      expect(attrs.attributes.monitoring_tools).toEqual(['SIEM'])
      // Old template field removed, new added (null, not its default)
      expect(attrs.attributes.old_template_field).toBeUndefined()
      expect(attrs.attributes.new_field).toBeNull()
    })

    it('should not count as reclassification when class has not changed', async () => {
      const classId = 'class-redis'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-redis', name: 'Redis', type: 'STORE',
          classData: { id: classId, name: 'Redis' } },
      ]))

      await fs.writeFile(
        path.join(tmpDir, 'attributes', 'components', 'c-redis.json'),
        JSON.stringify({
          elementId: 'c-redis', elementType: 'component', elementName: 'Redis',
          classData: { id: classId, name: 'Redis' },
          attributes: { requirepass_present: true },
        }, null, 2),
      )

      const templateFieldsDir = path.join(tmpDir, '.dethereal', 'template-fields')
      await fs.mkdir(templateFieldsDir, { recursive: true })
      await fs.writeFile(path.join(templateFieldsDir, 'c-redis.json'), JSON.stringify({
        classId, className: 'Redis',
        templateFields: ['requirepass_present', 'tls_enabled'],
        generatedAt: new Date().toISOString(),
      }, null, 2))

      mockGetClassById.mockResolvedValue({
        id: classId, name: 'Redis',
        template: makeClassTemplate({
          requirepass_present: { type: 'boolean', default: false },
          tls_enabled: { type: 'boolean' },
        }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.reclassified).toBe(0)
    })

    it('should treat missing manifest as first-time generation, not reclassification', async () => {
      const classId = 'class-new'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-1', name: 'New', type: 'PROCESS',
          classData: { id: classId, name: 'NewClass' } },
      ]))

      mockGetClassById.mockResolvedValue({
        id: classId, name: 'NewClass',
        template: makeClassTemplate({ field1: { type: 'string' } }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.reclassified).toBe(0)
      expect(result.data!.generated).toBe(1)
    })

    it('should preserve enriched value for a field in both old and new template', async () => {
      const oldClassId = 'class-mysql'
      const newClassId = 'class-postgres'
      await writeModel(tmpDir, makeStructure([
        { id: 'c-db', name: 'DB', type: 'STORE',
          classData: { id: newClassId, name: 'PostgreSQL' } },
      ]))

      await fs.writeFile(
        path.join(tmpDir, 'attributes', 'components', 'c-db.json'),
        JSON.stringify({
          elementId: 'c-db', elementType: 'component', elementName: 'DB',
          classData: { id: oldClassId, name: 'MySQL' },
          attributes: {
            max_connections: 200,    // enriched, shared between MySQL and PostgreSQL
            innodb_setting: null,    // MySQL-only, unenriched
          },
        }, null, 2),
      )

      const templateFieldsDir = path.join(tmpDir, '.dethereal', 'template-fields')
      await fs.mkdir(templateFieldsDir, { recursive: true })
      await fs.writeFile(path.join(templateFieldsDir, 'c-db.json'), JSON.stringify({
        classId: oldClassId, className: 'MySQL',
        templateFields: ['max_connections', 'innodb_setting'],
        generatedAt: new Date().toISOString(),
      }, null, 2))

      mockGetClassById.mockResolvedValue({
        id: newClassId, name: 'PostgreSQL',
        template: makeClassTemplate({
          max_connections: { type: 'number', default: 100 }, // same name, different default
          wal_level: { type: 'string', default: 'replica' },  // PostgreSQL-only
        }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.reclassified).toBe(1)

      const attrs = JSON.parse(await fs.readFile(
        path.join(tmpDir, 'attributes', 'components', 'c-db.json'), 'utf-8',
      ))

      // Enriched shared field: user's value (200) preserved, NOT overwritten by new default (100)
      expect(attrs.attributes.max_connections).toBe(200)
      // MySQL-only unenriched field removed
      expect(attrs.attributes.innodb_setting).toBeUndefined()
      // PostgreSQL-only new field added — null, not its default
      expect(attrs.attributes.wal_level).toBeNull()
    })

    it('should not launder an old class default into the new class on reclassification', async () => {
      // End-to-end regression for the default-seeding defect. The sibling
      // reclassification tests hand-write the prior attribute file with an
      // explicit `null`, so they only ever exercise the no-default path. This
      // one lets the tool CREATE the prior file, so a field is unenriched
      // exactly as a real run would leave it.
      //
      // With defaults seeded, `mysql_only_tuning` would be written as `false`,
      // the `=== null` prune would not match it, and it would survive into the
      // PostgreSQL file — reported as an "enriched value preserved" despite
      // being an assumption about a class the element no longer has.
      const oldClassId = 'class-mysql'
      const newClassId = 'class-pg'

      await writeModel(tmpDir, makeStructure([
        { id: 'c-db', name: 'Database', type: 'STORE', classData: { id: oldClassId, name: 'MySQL' } },
      ]))

      mockGetClassById.mockResolvedValue({
        id: oldClassId, name: 'MySQL',
        template: makeClassTemplate({
          mysql_only_tuning: { type: 'boolean', default: false }, // MySQL-only, HAS a default
          ssl_enabled: { type: 'boolean', default: false },       // shared
        }),
        guide: [],
      })

      // Pass 1 — the tool writes the stub and the manifest itself.
      const first = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
      expect(first.success).toBe(true)

      const attrPath = path.join(tmpDir, 'attributes', 'components', 'c-db.json')
      const seeded = JSON.parse(await fs.readFile(attrPath, 'utf-8'))
      expect(seeded.attributes.mysql_only_tuning).toBeNull()

      // Operator enriches the shared field only; the MySQL-only field stays unenriched.
      seeded.attributes.ssl_enabled = true
      await fs.writeFile(attrPath, JSON.stringify(seeded, null, 2))

      // Reclassify to PostgreSQL.
      await writeModel(tmpDir, makeStructure([
        { id: 'c-db', name: 'Database', type: 'STORE', classData: { id: newClassId, name: 'PostgreSQL' } },
      ]))
      mockGetClassById.mockResolvedValue({
        id: newClassId, name: 'PostgreSQL',
        template: makeClassTemplate({
          ssl_enabled: { type: 'boolean', default: false },
          wal_level: { type: 'string', default: 'replica' },
        }),
        guide: [],
      })

      const second = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
      expect(second.success).toBe(true)
      expect(second.data!.reclassified).toBe(1)

      const after = JSON.parse(await fs.readFile(attrPath, 'utf-8'))
      // The MySQL-only field must be gone, not carried over as `false`.
      expect(after.attributes.mysql_only_tuning).toBeUndefined()
      // A genuinely enriched value still survives the class change.
      expect(after.attributes.ssl_enabled).toBe(true)
      // The new class's own field arrives unenriched.
      expect(after.attributes.wal_level).toBeNull()
    })
  })

  // -------------------------------------------------------------------------
  // Path traversal — ids from model files are interpolated into paths
  // -------------------------------------------------------------------------

  describe('path-unsafe ids', () => {
    it('rejects a traversal element id instead of writing outside the model dir', async () => {
      const classId = 'class-safe'
      await writeModel(tmpDir, makeStructure([
        { id: '../../evil', name: 'Evil', type: 'PROCESS', classData: { id: classId, name: 'Safe' } },
      ]))

      mockGetClassById.mockResolvedValue({
        id: classId,
        name: 'Safe',
        template: makeClassTemplate({ some_field: { type: 'boolean' } }),
        guide: [],
      })

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(0)
      expect(result.data!.failed).toHaveLength(1)
      expect(result.data!.failed[0]!.element_id).toBe('../../evil')
      expect(result.data!.failed[0]!.reason).toContain('disallowed characters')

      // attributes/components/../../evil.json would land at <tmpDir>/evil.json
      await expect(fs.access(path.join(tmpDir, 'evil.json'))).rejects.toThrow()
    })

    it('rejects a traversal classId before fetching or caching it', async () => {
      await writeModel(tmpDir, makeStructure([
        { id: 'c-ok', name: 'OK', type: 'PROCESS', classData: { id: '../../../evil-class', name: 'Evil' } },
      ]))

      const result = await generateAttributeStubsTool.run(
        { directory_path: tmpDir }, contextWithClient,
      )

      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(0)
      expect(result.data!.failed).toHaveLength(1)
      expect(result.data!.failed[0]!.element_id).toBe('c-ok')
      expect(result.data!.failed[0]!.reason).toContain('disallowed characters')
      expect(mockGetClassById).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  // Files the tool cannot read safely
  // -------------------------------------------------------------------------

  describe('files it cannot read safely', () => {
    const classId = 'class-redis'
    beforeEach(async () => {
      await writeModel(tmpDir, makeStructure([
        { id: 'c-redis', name: 'Redis', type: 'STORE', classData: { id: classId, name: 'Redis' } },
      ]))
      mockGetClassById.mockResolvedValue({
        id: classId,
        name: 'Redis',
        template: makeClassTemplate({ tls_enabled: { type: 'boolean' } }),
        guide: [],
      })
    })
    const attrPath = () => path.join(tmpDir, 'attributes', 'components', 'c-redis.json')

    it('never overwrites an attribute file too large to read', async () => {
      const big = JSON.stringify({ elementId: 'c-redis', attributes: { note: 'x'.repeat(1024 * 1024) } })
      await fs.writeFile(attrPath(), big)
      const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
      expect(result.data!.failed).toEqual([
        { element_id: 'c-redis', reason: 'attributes/components/c-redis.json could not be read (too_large); left unchanged' },
      ])
      expect(await fs.readFile(attrPath(), 'utf-8')).toBe(big)
    })

    it('never overwrites an attribute file that is not valid JSON', async () => {
      await fs.writeFile(attrPath(), '{ half-edited')
      const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
      expect(result.data!.failed[0]!.reason).toContain('not valid JSON')
      expect(await fs.readFile(attrPath(), 'utf-8')).toBe('{ half-edited')
    })

    it('does not hang on a FIFO where the attribute file goes', async () => {
      execFileSync('mkfifo', [attrPath()])
      const result = await Promise.race([
        generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('hung')), 2000)),
      ])
      expect(result.data!.failed[0]!.reason).toContain('(not_regular)')
    })

    it('reports a linked cache entry instead of failing the run, and never writes through it', async () => {
      const target = path.join(tmpDir, 'outside.json')
      await fs.writeFile(target, 'untouched')
      await fs.mkdir(path.join(tmpDir, '.dethereal', 'class-cache'), { recursive: true })
      await fs.symlink(target, path.join(tmpDir, '.dethereal', 'class-cache', `${classId}.json`))
      const result = await generateAttributeStubsTool.run({ directory_path: tmpDir }, contextWithClient)
      expect(result.success).toBe(true)
      expect(result.data!.generated).toBe(1)
      expect(result.data!.warnings.some((w: string) => w.includes(`class-cache/${classId}.json was not updated (symlink)`))).toBe(true)
      expect(await fs.readFile(target, 'utf-8')).toBe('untouched')
    })
  })
})
