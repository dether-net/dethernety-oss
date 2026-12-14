import { describe, it, expect, vi, afterEach } from 'vitest'
import { z } from 'zod'
import { CHANGE_SET_OPS, TOOL_MANIFEST, servedToolNames } from '../manifest.js'
import { shippedToolNames } from '../../utils/settlement-switch.js'

type Registry = typeof import('../index.js')

async function loadRegistry(stubs: boolean): Promise<Registry> {
  vi.resetModules()
  if (stubs) process.env.DETHEREAL_REGISTER_STUBS = '1'
  else delete process.env.DETHEREAL_REGISTER_STUBS
  return import('../index.js')
}

/** The listing the server sends for a tool: top-level properties of its JSON schema. */
function listed(schema: z.ZodType): Record<string, Record<string, unknown>> {
  const json = z.toJSONSchema(schema, { target: 'draft-07' }) as { properties?: Record<string, Record<string, unknown>> }
  return json.properties ?? {}
}

const sorted = (xs: Iterable<string>) => [...xs].sort()

afterEach(() => {
  delete process.env.DETHEREAL_REGISTER_STUBS
})

describe('tool manifest', () => {
  it('has one entry per tool name', () => {
    const names = TOOL_MANIFEST.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('registers exactly the manifest tools when placeholders are enabled', async () => {
    const { allTools } = await loadRegistry(true)
    expect(sorted(allTools.map((t) => t.name))).toEqual(sorted(TOOL_MANIFEST.map((t) => t.name)))
  })

  it('registers no placeholder unless enabled', async () => {
    const { allTools } = await loadRegistry(false)
    const { StubTool } = await import('../stub-tool.js')
    expect(allTools.some((t) => t instanceof StubTool)).toBe(false)
    for (const tool of allTools) expect(TOOL_MANIFEST.map((t) => t.name)).toContain(tool.name)
  })

  it('matches every conformant tool exactly', async () => {
    const { allTools } = await loadRegistry(false)
    for (const entry of TOOL_MANIFEST.filter((t) => t.status === 'conformant')) {
      const tool = allTools.find((t) => t.name === entry.name)
      expect(tool, entry.name).toBeDefined()
      const props = listed(tool!.inputSchema)
      expect(sorted(Object.keys(props)), entry.name).toEqual(sorted(Object.keys(entry.inputs)))
      if (entry.actions) expect(sorted((props.action?.enum as string[]) ?? []), entry.name).toEqual(sorted(entry.actions))
      else expect(props.action, entry.name).toBeUndefined()
    }
  })

  it('lists the settlement-only inputs only with the settlement on', async () => {
    try {
      for (const mode of ['on', 'off'] as const) {
        vi.stubEnv('DETHEREAL_SETTLEMENT', mode === 'on' ? 'on' : '')
        const { allTools } = await loadRegistry(false)
        const entries = TOOL_MANIFEST.filter((t) => t.settlementOnly && allTools.some((x) => x.name === t.name))
        expect(entries.map((e) => e.name), mode).toContain('model_state')
        for (const entry of entries) {
          const props = Object.keys(listed(allTools.find((t) => t.name === entry.name)!.inputSchema))
          const want = mode === 'on' ? Object.keys(entry.inputs) : Object.keys(entry.inputs).filter((k) => !entry.settlementOnly!.includes(k))
          expect(sorted(props), `${entry.name} ${mode}`).toEqual(sorted(want))
          for (const k of entry.settlementOnly!) expect(Object.keys(entry.inputs), `${entry.name}.${k}`).toContain(k)
        }
      }
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('keeps implemented planned tools within their target inputs', async () => {
    const { allTools } = await loadRegistry(false)
    for (const entry of TOOL_MANIFEST.filter((t) => t.status === 'planned')) {
      const tool = allTools.find((t) => t.name === entry.name)
      if (!tool) continue
      const props = listed(tool.inputSchema)
      const allowed = new Set([...Object.keys(entry.inputs), ...(entry.retiring ?? [])])
      for (const key of Object.keys(props)) expect(allowed.has(key), `${entry.name}.${key}`).toBe(true)
      for (const action of (props.action?.enum as string[]) ?? []) expect(entry.actions, `${entry.name}.${action}`).toContain(action)
    }
  })

  it('gives every placeholder a typed schema and a not-available result', async () => {
    const { allTools } = await loadRegistry(true)
    const { StubTool } = await import('../stub-tool.js')
    const stubs = allTools.filter((t) => t instanceof StubTool)
    const unimplemented = TOOL_MANIFEST.filter((entry) => !allTools.some((t) => t.name === entry.name && !(t instanceof StubTool)))
    expect(stubs.map((s) => s.name).sort()).toEqual(unimplemented.map((e) => e.name).sort())
    // Once every manifest tool is implemented, a synthetic entry keeps the placeholder path covered.
    if (stubs.length === 0) {
      stubs.push(new StubTool({ name: 'placeholder_probe', approval: 'auto', status: 'planned', inputs: { directory_path: 'model_dir', flag: 'boolean' } }))
    }
    for (const stub of stubs) {
      expect(stub.requiresClient).toBe(false)
      for (const [key, prop] of Object.entries(listed(stub.inputSchema))) {
        expect(prop.type ?? prop.enum, `${stub.name}.${key}`).toBeDefined()
      }
      const result = await stub.run({}, { debug: false })
      expect(result).toEqual({ success: false, error: `${stub.name} is not available in this version` })
    }
  })

  it('serves exactly the tools not marked unserved: what the doctor and the installer count', async () => {
    try {
      // As shipped (settlement off): the registry is shippedToolNames(), which the doctor and the smoke script expect.
      vi.stubEnv('DETHEREAL_SETTLEMENT', '')
      const off = (await loadRegistry(false)).allTools.map((t) => t.name)
      expect(sorted(off)).toEqual(sorted(shippedToolNames()))
      // With the settlement on: every served tool, the settlement's included.
      vi.stubEnv('DETHEREAL_SETTLEMENT', 'on')
      const on = (await loadRegistry(false)).allTools.map((t) => t.name)
      expect(sorted(on)).toEqual(sorted(servedToolNames()))
      for (const entry of TOOL_MANIFEST.filter((t) => t.unserved)) {
        expect(off, entry.name).not.toContain(entry.name)
        expect(on, entry.name).not.toContain(entry.name)
      }
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('lists the interview tools with flat, typed schemas', async () => {
    const { allTools } = await loadRegistry(true)
    for (const name of ['list_folders', 'interview_turn', 'interview_read', 'interview_save', 'interview_save_wait', 'interview_plan']) {
      const tool = allTools.find((t) => t.name === name)
      expect(tool, name).toBeDefined()
      const json = z.toJSONSchema(tool!.inputSchema, { target: 'draft-07' }) as Record<string, unknown>
      for (const key of ['anyOf', 'oneOf', 'allOf', '$ref']) expect(json[key], `${name}.${key}`).toBeUndefined()
      for (const [key, prop] of Object.entries(listed(tool!.inputSchema))) {
        expect(prop.type ?? prop.enum, `${name}.${key}`).toBeDefined()
        for (const k of ['anyOf', 'oneOf', '$ref']) expect(prop[k], `${name}.${key}.${k}`).toBeUndefined()
      }
    }
  })

  it('asks for a folder by its name as well as its id wherever a folder is chosen', () => {
    for (const name of ['create_threat_model', 'import_model', 'interview_save']) {
      const entry = TOOL_MANIFEST.find((t) => t.name === name)!
      expect(entry, name).toMatchObject({ approval: 'prompt', requiresUser: true })
      expect(Object.keys(entry.inputs), name).toEqual(expect.arrayContaining(['folder_id', 'folder_name', 'new_folder_name', 'parent_folder_id']))
      expect(entry.inputs.folder_name, name).toBe('text')
      expect(entry.inputs.parent_folder_id, name).toBe('platform_id')
    }
  })

  it('checks the change-set, prose, long-text, platform-id and id-set kinds', async () => {
    const { StubTool } = await import('../stub-tool.js')
    const stub = new StubTool({
      name: 'kinds_probe', approval: 'auto', status: 'planned',
      inputs: { changes: 'change_set', words: 'prose', line: 'long_text', folder: 'platform_id', ids: 'element_id_set' },
    })
    const ok = (input: Record<string, unknown>) => stub.inputSchema.safeParse(input).success
    expect(ok({ line: 'x'.repeat(1000) })).toBe(true)
    for (const bad of ['x'.repeat(1001), 'a\nb', 'a b']) expect(ok({ line: bad }), JSON.stringify(bad.slice(0, 8))).toBe(false)
    const ops = (n: number) => Array.from({ length: n }, () => ({ op: CHANGE_SET_OPS[0], id: 'c-1' }))
    expect(ok({ changes: ops(500) })).toBe(true)
    const parsed = stub.inputSchema.parse({ changes: [{ op: 'class.set', element_id: 'c-1', class_id: 'k-1' }] }) as { changes: Array<Record<string, unknown>> }
    expect(parsed.changes[0]).toEqual({ op: 'class.set', element_id: 'c-1', class_id: 'k-1' })
    expect(ok({ changes: ops(501) })).toBe(false)
    expect(ok({ changes: [{ op: 'model.delete' }] })).toBe(false)
    expect(ok({ changes: [{ id: 'c-1' }] })).toBe(false)
    expect(ok({ words: '1. Does every call check the login?\n2. Is MFA required?' })).toBe(true)
    expect(ok({ words: 'x'.repeat(4000) })).toBe(true)
    for (const bad of ['a\rb', 'a\u2028b', 'a\u2029b', 'a\tb', 'a\u0000b', 'x'.repeat(4001)]) expect(ok({ words: bad }), JSON.stringify(bad.slice(0, 8))).toBe(false)
    expect(ok({ folder: 'Folder_1-a' })).toBe(true)
    expect(ok({ folder: 'x'.repeat(128) })).toBe(true)
    for (const bad of ['a/b', 'a b', 'x'.repeat(129), '']) expect(ok({ folder: bad }), bad.slice(0, 8)).toBe(false)
    expect(ok({ ids: ['c-1', 'c-2'] })).toBe(true)
    expect(ok({ ids: Array.from({ length: 5000 }, (_, i) => `c-${i}`) })).toBe(true)
    expect(ok({ ids: Array.from({ length: 5001 }, (_, i) => `c-${i}`) })).toBe(false)
    expect(listed(stub.inputSchema).ids?.type).toBe('array')
  })

  it('names no credential and no confinement base as an input', () => {
    const credential = /token|bearer|jwt|refresh|authorization|password|passw|secret|cookie|api_?key|verifier|session/i
    const base = /root|base_?dir|cwd|home/i
    for (const entry of TOOL_MANIFEST) {
      for (const key of Object.keys(entry.inputs)) {
        expect(credential.test(key), `${entry.name}.${key}`).toBe(false)
        expect(base.test(key), `${entry.name}.${key}`).toBe(false)
      }
    }
  })

  it('assigns every tool an approval class', () => {
    const auto = TOOL_MANIFEST.filter((t) => t.approval === 'auto').map((t) => t.name)
    expect(sorted(auto)).toEqual(sorted([
      'auth_status', 'workspace_status', 'detect_drift', 'validate_model_json', 'get_model_schema',
      'get_example_models', 'list_models', 'get_classes', 'match_classes', 'search_mitre_attack',
      'get_mitre_defend', 'get_control_gaps', 'model_state', 'query_controls', 'query_exposures', 'query_countermeasures',
      'triage_review', 'get_kg_chain', 'get_class_guide', 'hidden_edges',
      'list_folders', 'interview_turn', 'interview_read', 'interview_plan', 'interview_save_wait',
      'analysis_overview', 'analysis_graph', 'analysis_dossier', 'findings',
    ]))
    for (const entry of TOOL_MANIFEST) expect(['auto', 'prompt']).toContain(entry.approval)
  })
})
