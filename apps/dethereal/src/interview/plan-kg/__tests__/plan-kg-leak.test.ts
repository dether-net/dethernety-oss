/**
 * Nothing of the knowledge graph reaches a file: `interview_plan`, run through the tool with the graph's real part
 * and the real class fetch, leaves the model folder, the record, the journal and `interview.json` byte for byte the
 * same whichever rules the graph holds, and no rule, threat, technique, countermeasure, criticality or
 * `security_impact` text in any of them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { RECORD_REL, serializeRecord } from '../../record/schema.js'
import { KG_CAPABILITY } from '../../../triage/kg.js'
import { KG_PLAN_RULES } from '../rules.js'

const { getClassById } = vi.hoisted(() => ({ getClassById: vi.fn() }))
vi.mock('@dethernety/dt-core', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  DtClass: class {
    getClassById = getClassById
  },
}))
const { interviewPlanTool } = await import('../../../tools/interview-plan.tool.js')

const CANARIES = ['CANARY-RULE', 'CANARY-THREAT', 'CANARY-MITRE', 'CANARY-COUNTER', 'CANARY-CRIT', 'CANARY-IMPACT', 'CANARY-VALUE']

/** A general-module class with three described boolean fields; its guide carries a security_impact. */
const API = {
  id: 'cls-api', name: 'API', type: 'PROCESS', module: { name: 'dethernety-general' },
  template: { schema: { type: 'object', properties: {
    mfa_enforced: { type: 'boolean', title: 'MFA Enforced' },
    accepts_alg_none: { type: 'boolean', title: 'Accepts JWT alg=none' },
    rate_limited: { type: 'boolean', title: 'Rate Limited' },
  } } },
  guide: ['mfa_enforced', 'accepts_alg_none', 'rate_limited'].map((f) => ({ attribute_name: f, option_name: f, option_description: `What ${f} means.`, security_impact: 'CANARY-IMPACT' })),
}

/** A rule as the graph could answer it, with fields the plan's query never asks for. */
const rule = (n: number, kind: string, groups: unknown) => ({
  ruleId: `CANARY-RULE-${n}`, kind, conditionGroups: JSON.stringify(groups),
  name: `CANARY-THREAT-${n}`, criticality: 'CANARY-CRIT', mitreRefs: 'CANARY-MITRE', addresses: [{ name: 'CANARY-THREAT' }],
})
const pred = (attribute: string, operator = 'is_true', value?: unknown) => ({ attribute, operator, ...(value !== undefined ? { value } : {}) })

/** Two graphs that differ only in their rules: which fields they read, together, and their kinds. */
const GRAPHS = {
  one: [rule(1, 'exposure', [[pred('accepts_alg_none'), pred('rate_limited', 'eq', 'CANARY-VALUE')]]), rule(2, 'countermeasure', [[pred('mfa_enforced')]])],
  two: [rule(3, 'exposure', [[pred('mfa_enforced', 'is_false')], [pred('rate_limited')]]), rule(4, 'exposure', [[pred('accepts_alg_none')]]), rule(5, 'countermeasure', [[pred('rate_limited')]])],
}

const clientFor = (rules: unknown[]) => ({
  async query({ query }: { query: unknown }) {
    if (query === KG_CAPABILITY) return { data: { kgCapability: { available: true, entitled: true } } }
    if (query === KG_PLAN_RULES) return { data: { kgRules: rules } }
    throw new Error('CANARY-THREAT unexpected query')
  },
})

let root = ''
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-plan-leak-')))
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  getClassById.mockReset()
  getClassById.mockImplementation(async ({ classId }: { classId: string }) => (classId === 'cls-api' ? API : null))
})
afterEach(async () => {
  resetProjectRoot()
  await fs.rm(root, { recursive: true, force: true })
})

/** An interview-built model: two crown-jewel API components, a record, a journal and the sidecar. */
async function model(name: string): Promise<string> {
  const dir = path.join(root, name)
  await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
  const component = (id: string) => ({ id, name: id, type: 'PROCESS', positionX: 0, positionY: 0, crownJewel: true, classData: { id: 'cls-api', name: 'API' } })
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T', defaultBoundaryId: 'b-root' } }))
  await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components: [component('c-api'), component('c-admin')] } }))
  await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [] }))
  await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [] }))
  await fs.writeFile(path.join(dir, RECORD_REL), serializeRecord({ version: 1, ids: [], values: {}, sidecar_sha256: null }))
  await fs.writeFile(path.join(dir, '.dethereal', 'interview-journal.json'), JSON.stringify({ version: 1 }))
  await fs.writeFile(path.join(dir, '.dethereal', 'interview.json'), JSON.stringify({ version: 1, stage: 5 }))
  return dir
}

/** Every file under the folder, by its path in the folder: the model files and the sidecars alike, the cache's time aside. */
async function files(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const full = path.join(entry.parentPath, entry.name)
    // The class cache's time is the one byte that differs between any two runs.
    out[path.relative(dir, full)] = (await fs.readFile(full, 'utf8')).replace(/"cachedAt": "[^"]*"/g, '"cachedAt": "<time>"')
  }
  return out
}

describe('interview_plan writes nothing of the knowledge graph', () => {
  it('two graphs differing only in their rules leave the same files, with no graph text in them', async () => {
    const after: Record<string, Record<string, string>> = {}
    const results: Record<string, any> = {}
    for (const [name, rules] of Object.entries(GRAPHS)) {
      const dir = await model('m')
      const r = await interviewPlanTool.run({ directory_path: dir }, { debug: false, apolloClient: clientFor(rules) as never })
      expect(r.success, JSON.stringify(r)).toBe(true)
      results[name] = r.data
      after[name] = await files(dir)
      await fs.rm(dir, { recursive: true, force: true })
    }
    // The plan was built from the graph each time: the questions asked, whatever their order.
    for (const r of Object.values(results)) expect(r.kg).toBe('kg')
    const asked = (r: any) => r.messages.flatMap((m: any) => m.lines.map((l: any) => l.qid)).sort()
    expect(asked(results.one)).toEqual(asked(results.two))
    expect(asked(results.one).length).toBeGreaterThan(0)

    const one = after.one!
    expect(one).toEqual(after.two)
    expect(Object.keys(one)).toEqual(expect.arrayContaining(['structure.json', RECORD_REL, '.dethereal/interview-journal.json', '.dethereal/interview.json']))
    // The class fetch was cached, its guide's security_impact left out.
    expect(Object.keys(one).some((f) => f.startsWith('.dethereal/class-cache/'))).toBe(true)
    for (const [file, text] of Object.entries(one)) {
      for (const canary of CANARIES) expect(text, `${file}: ${canary}`).not.toContain(canary)
    }
    // Nor in what the tool returns.
    for (const canary of CANARIES) expect(JSON.stringify(results)).not.toContain(canary)
  })
})
