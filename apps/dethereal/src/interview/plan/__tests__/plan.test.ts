import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { isInterviewBuilt } from '../../record/built.js'
import { RECORD_REL, serializeRecord, type InterviewRecord } from '../../record/schema.js'
import type { KgRules } from '../../plan-kg/rules.js'
import { firstEnding, LATER_ENDING, runPlan, type PlanEnv } from '../plan.js'
import { enumOptions, optionWords, qid, questionBank, titleWords, TITLE_MAX, type ClassSource } from '../questions.js'
import { planState, type KeyPart } from '../state.js'

/** The knowledge graph's part, stood in: the graph's answer, how many lines its order keeps, and the parts counted. */
const kgStub = vi.hoisted(() => ({ mode: 'kg' as 'kg' | 'none' | 'real', keep: 5, per: 5, counted: undefined as unknown, flags: undefined as unknown }))
vi.mock('../../plan-kg/rules.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../plan-kg/rules.js')>()
  return {
    ...actual,
    readKgRules: async (...args: Parameters<typeof actual.readKgRules>): Promise<KgRules> =>
      kgStub.mode === 'real' ? actual.readKgRules(...args) : kgStub.mode === 'kg' ? { mode: 'kg', byClass: new Map() } : { mode: 'none', reason: 'unread' },
  }
})
vi.mock('../../plan-kg/order.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plan-kg/order.js')>()),
  orderLines: (_r: unknown, lines: unknown[], _k: unknown, flags: unknown) => {
    kgStub.flags = flags
    const kept = lines.slice(0, kgStub.keep)
    const messages: unknown[][] = []
    for (let i = 0; i < kept.length; i += kgStub.per) messages.push(kept.slice(i, i + kgStub.per))
    return { messages }
  },
}))
vi.mock('../../plan-kg/count.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plan-kg/count.js')>()),
  uncheckedRisks: (_r: unknown, parts: unknown) => {
    kgStub.counted = parts
    return 7
  },
}))

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SRC = path.resolve(HERE, '../../..')
const MODULE = path.resolve(HERE, '../../../../../../modules/dethernety-general/data/dethernety-general')

const schema = (properties: Record<string, unknown>) => ({ schema: { type: 'object', properties } })
const described = (...fields: string[]) => fields.map((f) => ({ attribute_name: f, option_name: f, option_description: `What ${f} means.` }))

/** A general-module class: a boolean, an enum, a number, a field with no guide description and one with no title. */
const API: ClassSource = {
  classId: 'cls-api',
  module: 'dethernety-general',
  template: schema({
    mfa_enforced: { type: 'boolean', title: 'MFA Enforced for All Logins' },
    accepts_alg_none: { type: 'boolean', title: 'Accepts JWT alg=none' },
    auth_mode: { type: 'string', title: 'Authentication Mode', enum: ['OIDC', 'SAML', 'API_KEY'] },
    token_ttl_minutes: { type: 'integer', title: 'Token Lifetime (minutes)' },
    undescribed: { type: 'boolean', title: 'Something Else' },
    untitled: { type: 'boolean' },
  }),
  guide: JSON.stringify(described('mfa_enforced', 'accepts_alg_none', 'auth_mode', 'token_ttl_minutes', 'untitled')),
}

describe('the questions', () => {
  it('asks a boolean and an enum from the title, and leaves out numbers, undescribed and untitled fields', () => {
    const bank = questionBank(API)!
    expect(bank.questions).toEqual([
      { field: 'accepts_alg_none', kind: 'boolean', title: 'Accepts JWT alg=none', text: 'Accepts JWT alg=none — yes or no?' },
      { field: 'auth_mode', kind: 'enum', title: 'Authentication mode', text: 'Authentication mode — OIDC / SAML / API KEY?', options: ['OIDC', 'SAML', 'API_KEY'] },
      { field: 'mfa_enforced', kind: 'boolean', title: 'MFA enforced for all logins', text: 'MFA enforced for all logins — yes or no?' },
    ])
  })

  it('reads a title as a statement and an option\'s version as a version, the words otherwise as written', () => {
    // After the first word, a plainly title-cased word is lower-cased; acronyms and mixed forms are kept, so is every word.
    expect(titleWords('Secrets Hardcoded In Config Or IaC')).toBe('Secrets hardcoded in config or IaC')
    expect(titleWords('Least-Privilege Service Identity')).toBe('Least-privilege service identity')
    expect(titleWords('Unpatched Known RCE CVE')).toBe('Unpatched known RCE CVE')
    expect(titleWords('Access Tokens Sender-Constrained (DPoP / mTLS)')).toBe('Access tokens sender-constrained (DPoP / mTLS)')
    expect(titleWords('ATT&CK Coverage Measured and Trended')).toBe('ATT&CK coverage measured and trended')
    expect(titleWords('Accepts JWT alg=none')).toBe('Accepts JWT alg=none')
    // A version's `_` between digits is a point; any other `_` a space; nothing else changes.
    expect(optionWords('tls1_2_or_higher')).toBe('tls1.2 or higher')
    expect(optionWords('tls1_0_or_tls1_1_or_sslv3_accepted')).toBe('tls1.0 or tls1.1 or sslv3 accepted')
    expect(optionWords('TLS1_3')).toBe('TLS1.3')
    expect(optionWords('AES_256')).toBe('AES 256')
    expect(optionWords('SMB3.1.1')).toBe('SMB3.1.1')
    expect(optionWords('aead_with_forward_secrecy_only')).toBe('aead with forward secrecy only')
    const versions = questionBank({ ...API, template: schema({ v: { type: 'string', title: 'Minimum TLS Version', enum: ['tls1_2_or_higher', 'tls1_0_or_tls1_1_or_sslv3_accepted'] } }), guide: described('v') })!
    expect(versions.questions[0]!.text).toBe('Minimum TLS version — tls1.2 or higher / tls1.0 or tls1.1 or sslv3 accepted?')
    expect(versions.questions[0]!.options).toEqual(['tls1_2_or_higher', 'tls1_0_or_tls1_1_or_sslv3_accepted'])
  })

  it('reads a point only between two single digits, the second ending the word, so names and numbers side by side stay apart', () => {
    expect(optionWords('TLS_1_2')).toBe('TLS 1.2')
    expect(optionWords('tls_1_0_or_1_1')).toBe('tls 1.0 or 1.1')
    expect(optionWords('SSL_3_0')).toBe('SSL 3.0')
    expect(optionWords('TLSv1_3')).toBe('TLSv1.3')
    expect(optionWords('any_legacy_cbc_rc4_3des_null_or_export_suite_accepted')).toBe('any legacy cbc rc4 3des null or export suite accepted')
    expect(optionWords('AL2_x86_64')).toBe('AL2 x86 64')
    expect(optionWords('nist_800_88_purge')).toBe('nist 800 88 purge')
    expect(optionWords('FIPS_140_2_LEVEL_3_OR_HIGHER')).toBe('FIPS 140 2 LEVEL 3 OR HIGHER')
    expect(optionWords('TLSv1.2_2021')).toBe('TLSv1.2 2021')
    expect(optionWords('IoTSecurityPolicy_TLS12_1_0_2015_01')).toBe('IoTSecurityPolicy TLS12 1.0 2015 01')
    const ciphers = questionBank({
      ...API,
      template: schema({ c: { type: 'string', title: 'Only Strong AEAD/FS Cipher Suites Accepted', enum: ['aead_with_forward_secrecy_only', 'any_legacy_cbc_rc4_3des_null_or_export_suite_accepted'] } }),
      guide: described('c'),
    })!
    expect(ciphers.questions[0]!.text).toBe('Only strong AEAD/FS cipher suites accepted — aead with forward secrecy only / any legacy cbc rc4 3des null or export suite accepted?')
    expect(ciphers.questions[0]!.options).toEqual(['aead_with_forward_secrecy_only', 'any_legacy_cbc_rc4_3des_null_or_export_suite_accepted'])
  })

  it('leaves a title out that is a question, too long, or empty', () => {
    const one = (title: unknown) => questionBank({ ...API, template: schema({ f: { type: 'boolean', title } }), guide: described('f') })!.questions
    expect(one('Is MFA on?')).toEqual([])
    expect(one('x'.repeat(TITLE_MAX + 1))).toEqual([])
    expect(one('  ')).toEqual([])
    expect(one('MFA On')).toHaveLength(1)
  })

  it('asks nothing of a class outside the general module: not assessed, never refused', () => {
    expect(questionBank({ ...API, module: 'aws-pack' })).toBeNull()
    expect(questionBank({ ...API, module: undefined })).toBeNull()
  })

  it('reads a guide as an array or the string the platform sends, and a bad guide as no descriptions', () => {
    expect(questionBank({ ...API, guide: described('mfa_enforced') })!.questions.map((q) => q.field)).toEqual(['mfa_enforced'])
    expect(questionBank({ ...API, guide: '{not json' })!.questions).toEqual([])
  })

  it('gives a stable id that changes with the title, the kind, the options and the asked fields', () => {
    const id = (c: ClassSource) => qid(questionBank(c)!, 'mfa_enforced')
    const props = (over: Record<string, unknown>) => ({ ...API, template: schema({ ...(API.template as { schema: { properties: Record<string, unknown> } }).schema.properties, ...over }) })
    const base = id(API)
    expect(base).toMatch(/^q_[a-z2-7]{16}$/)
    expect(id({ ...API })).toBe(base)
    expect(id(props({ mfa_enforced: { type: 'boolean', title: 'MFA Required' } }))).not.toBe(base)
    expect(id(props({ accepts_alg_none: { type: 'string', title: 'Accepts JWT alg=none' } }))).not.toBe(base)
    expect(id(props({ auth_mode: { type: 'string', title: 'Authentication Mode', enum: ['OIDC', 'SAML'] } }))).not.toBe(base)
    expect(id({ ...API, guide: described('mfa_enforced') })).not.toBe(base)
    expect(id({ ...API, classId: 'cls-other' })).not.toBe(base)
  })

  it('asks every boolean and enum field of the general module\'s component and flow classes from a title it can ask', () => {
    const unaskable: string[] = []
    let asked = 0
    for (const kind of ['component', 'dataFlow']) {
      for (const slug of readdirSync(path.join(MODULE, kind))) {
        const file = path.join(MODULE, kind, slug, 'schema.json')
        if (!existsSync(file)) continue
        const props = JSON.parse(readFileSync(file, 'utf8')).schema.properties as Record<string, { type?: string; enum?: unknown; title?: unknown }>
        for (const [field, p] of Object.entries(props)) {
          if (p.type !== 'boolean' && !Array.isArray(p.enum)) continue
          const t = p.title
          const askable = typeof t === 'string' && t.trim() && t.trim().length <= TITLE_MAX && !t.includes('?')
          if (askable && (Array.isArray(p.enum) ? enumOptions(p.enum) : p.type === 'boolean')) asked++
          else unaskable.push(`${kind}/${slug}.${field}`)
        }
      }
    }
    expect(unaskable).toEqual([])
    expect(asked).toBeGreaterThan(1000)
  })
})

describe('the plan\'s state', () => {
  const parts: KeyPart[] = [
    { id: 'c-api', kind: 'component', classId: 'cls-api' },
    { id: 'f-1', kind: 'flow', classId: 'cls-flow' },
    { id: 'c-db', kind: 'component', classId: 'cls-db' },
  ]
  const fact = (over: Record<string, unknown>) => ({ id: 'F1', kind: 'transit', words: 'w', certainty: 'seen', state: 'confirmed', confirmed: [], shown: [], exceptions: [], likely_different: [], ...over })
  const record = (over: Partial<InterviewRecord>): InterviewRecord => ({ version: 1, ids: [], values: {}, sidecar_sha256: null, ...over })

  it('reads each key part\'s facts by kind and user group: a stated difference outranks a confirmation', () => {
    const s = planState({ keyParts: parts }, record({
      facts: [
        fact({ id: 'F1', kind: 'transit', confirmed: [{ elementId: 'f-1', how: 'carried' }] }),
        fact({ id: 'F2', kind: 'transit', confirmed: [], exceptions: [{ elementId: 'f-1', words: 'plain' }] }),
        fact({ id: 'F3', kind: 'sign_in', user_groups: ['g_staff', 'g_admins'], confirmed: [{ elementId: 'C-API', how: 'named' }], likely_different: ['c-db'] }),
        fact({ id: 'F4', kind: 'at_rest', state: 'demoted', confirmed: [{ elementId: 'c-db', how: 'bulk' }] }),
        // A demoted fact's exception still stands over another fact's confirmation.
        fact({ id: 'F6', kind: 'reach', state: 'confirmed', confirmed: [{ elementId: 'c-api', how: 'bulk' }] }),
        fact({ id: 'F7', kind: 'reach', state: 'demoted', exceptions: [{ elementId: 'c-api', words: 'open to all' }] }),
        fact({ id: 'F5', kind: 'logging', state: 'retracted', confirmed: [{ elementId: 'c-api', how: 'bulk' }] }),
      ] as never,
    }))
    expect(s.map((p) => [p.elementId, p.facts])).toEqual([
      ['c-api', { 'sign_in:g_staff': 'confirmed', 'sign_in:g_admins': 'confirmed', reach: 'excepted' }],
      ['f-1', { transit: 'excepted' }],
      ['c-db', { 'sign_in:g_staff': 'not_assessed', 'sign_in:g_admins': 'not_assessed', at_rest: 'not_assessed' }],
    ])
  })

  it('holds a key part open while a line handed to it is unanswered, with its open fields and answered count; an edited, cut or stale-class line holds nothing', () => {
    const s = planState({ keyParts: parts }, record({
      answers: [
        { classId: 'cls-api', field: 'mfa_enforced', elementId: 'c-api', verdict: 'open' },
        { classId: 'cls-api', field: 'accepts_alg_none', elementId: 'c-api', verdict: 'handed:developer' },
        { classId: 'cls-api', field: 'auth_mode', elementId: 'c-api', verdict: 'open' },
        { classId: 'cls-api', field: 'token_audience_checked', elementId: 'C-API', verdict: 'holds' },
        { classId: 'cls-flow', field: 'tls_enforced', elementId: 'f-1', verdict: 'handed:ops' },
        { classId: 'cls-flow', field: 'hsts', elementId: 'f-1', verdict: 'holds' },
        { classId: 'cls-flow', field: 'mtls', elementId: 'f-1', verdict: 'dont_know' },
        { classId: 'cls-old', field: 'x', elementId: 'c-db', verdict: 'open' },
        { classId: 'cls-old', field: 'y', elementId: 'c-db', verdict: 'holds' },
      ],
      // Edited in the editor since it was handed out: the person's statement, never asked again.
      values: { 'C-Api': { auth_mode: { basis: 'person', value: 'OIDC', source: 'editor', written_by_server: false, edited: true } } } as never,
    }))
    expect(s.map((p) => [p.elementId, p.checks, p.open, p.answered])).toEqual([
      ['c-api', 'open', ['mfa_enforced'], 1],
      ['f-1', 'handed', [], 2],
      ['c-db', 'asked', [], 0],
    ])
  })
})

describe('isInterviewBuilt', () => {
  let dir = ''
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-built-')) })
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

  it('is the record, readable or not; a sidecar alone is a 0.8.0 interview', async () => {
    expect(await isInterviewBuilt(dir)).toBe(false)
    await fs.mkdir(path.join(dir, '.dethereal'))
    await fs.writeFile(path.join(dir, '.dethereal', 'interview.json'), '{}')
    expect(await isInterviewBuilt(dir)).toBe(false)
    await fs.writeFile(path.join(dir, RECORD_REL), 'not a record')
    expect(await isInterviewBuilt(dir)).toBe(true)
    await fs.writeFile(path.join(dir, RECORD_REL), serializeRecord({ version: 1, ids: [], values: {}, sidecar_sha256: null }))
    expect(await isInterviewBuilt(dir)).toBe(true)
  })
})

describe('what the gates load reaches no platform code', () => {
  /** Every module reached from `file` through its imports: relative ones walked, packages named. */
  function reach(file: string, seen = new Set<string>(), packages = new Set<string>()): { files: Set<string>; packages: Set<string> } {
    if (seen.has(file)) return { files: seen, packages }
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1] ?? m[2] ?? m[3]!
      if (!spec.startsWith('.')) {
        packages.add(spec)
        continue
      }
      reach(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')), seen, packages)
    }
    return { files: seen, packages }
  }

  it.each(['interview/record/built.ts', 'interview/plan/state.ts'])('%s imports neither the transaction nor cross-fetch', (entry) => {
    const { files, packages } = reach(path.join(SRC, entry))
    expect([...files].map((f) => path.relative(SRC, f))).not.toContain(path.join('interview', 'record', 'transaction.ts'))
    expect([...packages].filter((p) => p.includes('cross-fetch') || p.startsWith('@apollo') || p.startsWith('@dethernety/dt-core'))).toEqual([])
  })

  it('the walk finds the transaction where it is imported', () => {
    expect([...reach(path.join(SRC, 'interview/read/read.ts')).files].map((f) => path.relative(SRC, f))).toContain(path.join('interview', 'record', 'transaction.ts'))
  })
})

describe('interview_plan', () => {
  let root = ''
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-plan-'))
    initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  })
  afterEach(async () => {
    resetProjectRoot()
    await fs.rm(root, { recursive: true, force: true })
  })

  /**
   * Crown-jewel components (Tier 2) and the flows touching them: one class outside the general module, one that gives no
   * question, a flow class the platform has and one it has not.
   */
  async function model(record?: InterviewRecord | string): Promise<string> {
    const dir = path.join(root, 'm')
    await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
    const component = (id: string, type: string, classId: string) => ({ id, name: id, type, positionX: 0, positionY: 0, crownJewel: true, classData: { id: classId, name: classId } })
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'T', defaultBoundaryId: 'b-root' } }))
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify({ defaultBoundary: { id: 'b-root', name: 'System', components: [
      component('c-api', 'PROCESS', 'cls-api'), component('c-api2', 'PROCESS', 'cls-api'), component('c-db', 'STORE', 'cls-aws'), component('c-cfg', 'PROCESS', 'cls-empty'),
    ] } }))
    const flow = (id: string, source: string, classId: string) => ({ id, name: id, source: { id: source }, target: { id: 'c-db' }, classData: { id: classId, name: classId } })
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify({ dataFlows: [flow('f-1', 'c-api', 'cls-flow'), flow('f-2', 'c-api2', 'cls-gone')] }))
    await fs.writeFile(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [] }))
    if (record !== undefined) await fs.writeFile(path.join(dir, RECORD_REL), typeof record === 'string' ? record : serializeRecord(record))
    return dir
  }

  /** The platform's classes, each found only when asked as its own type, as the platform's lookup does. */
  const PLATFORM: Record<string, { type: string; module: string; template: unknown; guide: unknown }> = {
    'cls-api': { type: 'component', module: 'dethernety-general', template: API.template, guide: API.guide },
    'cls-aws': { type: 'component', module: 'aws-pack', template: API.template, guide: API.guide },
    'cls-empty': { type: 'component', module: 'dethernety-general', template: API.template, guide: {} },
    // A guide as a list under one key.
    'cls-flow': { type: 'dataflow', module: 'dethernety-general', template: schema({ tls_enforced: { type: 'boolean', title: 'TLS Enforced' } }), guide: { entries: described('tls_enforced') } },
  }
  const fetched: PlanEnv['stubTemplates'] = async (_c, _d, classes) => ({
    templates: new Map(classes.flatMap(({ classId, classType }) => {
      const c = PLATFORM[classId]
      return c && c.type === classType ? [[classId, { id: classId, name: classId, type: classType, module: { name: c.module }, template: c.template, guide: c.guide }]] : []
    })) as never,
    classTypes: new Map(), failed: new Map(), warnings: [],
  })
  beforeEach(() => Object.assign(kgStub, { mode: 'kg', keep: 5, per: 5, counted: undefined, flags: undefined }))
  const env = (over: Partial<PlanEnv> = {}): PlanEnv => ({ client: {} as never, stubTemplates: fetched, ...over })
  const record = (over: Partial<InterviewRecord> = {}): InterviewRecord => ({ version: 1, ids: [], values: {}, sidecar_sha256: null, ...over })

  it('asks nothing without the knowledge graph: no messages, no count, the class fields not assessed', async () => {
    const dir = await model()
    // The real graph part, with a client that cannot answer; a graph that says none; no client at all.
    const silent = { query: async () => { throw new Error('offline') } } as never
    for (const [mode, e] of [['real', env({ client: silent })], ['none', env()], ['kg', env({ client: null })]] as const) {
      kgStub.mode = mode
      const r = await runPlan({ directory_path: dir }, e)
      expect(r).toMatchObject({ ok: true, data: { kg: 'none', messages: [], announce: null, unchecked_risks: null, checks_asked: 0, checks_total: 0 } })
      expect(r.ok && 'key_parts' in r.data).toBe(false)
    }
  })

  it('builds one line per question across the same-class key parts, and passes the graph\'s order and count through', async () => {
    const r = await runPlan({ directory_path: await model() }, env())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data).toMatchObject({ kg: 'kg', unchecked_risks: 7, announce: { questions: 4 }, checks_asked: 4, checks_total: 4, not_assessed: 3 })
    expect(r.data.messages[0]!.lines.map((l) => [l.field, l.elementIds])).toEqual([
      ['accepts_alg_none', ['c-api', 'c-api2']], ['auth_mode', ['c-api', 'c-api2']], ['mfa_enforced', ['c-api', 'c-api2']], ['tls_enforced', ['f-1']],
    ])
    expect(r.data.messages[0]!.lines[0]!.qid).toBe(qid(questionBank(API)!, 'accepts_alg_none'))
    // An enum line lists each option's value, exactly as the schema spells it, with its words; a yes-or-no line none.
    expect(r.data.messages[0]!.lines[1]!.options).toEqual([{ value: 'OIDC', label: 'OIDC' }, { value: 'SAML', label: 'SAML' }, { value: 'API_KEY', label: 'API KEY' }])
    expect(r.data.messages[0]!.lines[0]).not.toHaveProperty('options')
    // Every key part is counted, the one outside the general module and the one whose class could not be had too.
    expect((kgStub.counted as Array<{ id: string; classId: string | null }>).map((p) => [p.id, p.classId])).toEqual([
      ['c-api', 'cls-api'], ['c-api2', 'cls-api'], ['c-db', 'cls-aws'], ['c-cfg', 'cls-empty'], ['f-1', 'cls-flow'], ['f-2', 'cls-gone'],
    ])
  })

  it('ends each message as it is said: the first with a reply in its own form, every later one "Answer as before."', async () => {
    const tail = "'. Any of them can be 'don't know', 'let me check' or 'hand it to <role>'."
    const one = await runPlan({ directory_path: await model() }, env())
    if (!one.ok) throw new Error('not built')
    const other = one.data.parts['c-api2']!
    expect(other).toBeTruthy()
    // The first line is a yes-or-no one asked of two parts: the second named as differing.
    expect(one.data.messages.map((m) => m.ending)).toEqual([`Reply like '1 yes, 2 don't know — ${other}: 1 no${tail}`])
    kgStub.per = 1
    const four = await runPlan({ directory_path: await model() }, env())
    if (!four.ok) throw new Error('not built')
    expect(four.data.messages.map((m) => m.ending)).toEqual([`Reply like '1 yes — ${other}: 1 no${tail}`, LATER_ENDING, LATER_ENDING, LATER_ENDING])
    expect(LATER_ENDING).toBe('Answer as before.')
  })

  it('made again after a compaction, offers only what is left of the four messages, none with the first ending', async () => {
    kgStub.per = 1
    const opening = await runPlan({ directory_path: await model() }, env())
    if (!opening.ok) throw new Error(opening.code)
    expect(opening.data.messages).toHaveLength(4)
    // One message was put to the person and answered: the plan made again holds three, each ended as a later one.
    const first = opening.data.messages[0]!.lines
    const again = await runPlan({ directory_path: await model(record({ check_messages: 1, answers: answersFor(first, ['holds']) as never })) }, env())
    if (!again.ok) throw new Error(again.code)
    expect(again.data.messages.map((m) => m.ending)).toEqual([LATER_ENDING, LATER_ENDING, LATER_ENDING])
    expect(again.data.messages.flatMap((m) => m.lines.map((l) => l.field))).not.toContain(first[0]!.field)
    expect(again.data.announce).toEqual({ questions: 3 })
    // All four put to the person: nothing more is offered.
    const done = await runPlan({ directory_path: await model(record({ check_messages: 4 })) }, env())
    expect(done).toMatchObject({ ok: true, data: { messages: [], announce: null, checks_asked: 0 } })
  })

  it('a first message on an option line answers with its options\' words; one part names none differing', () => {
    const line = (over: object) => ({ qid: 'q', classId: 'k', field: 'f', text: 't', elementIds: ['a'], ...over }) as never
    const tail = "'. Any of them can be 'don't know', 'let me check' or 'hand it to <role>'."
    const options = [{ value: 'API_KEY', label: 'API KEY' }, { value: 'OIDC', label: 'OIDC' }]
    expect(firstEnding([line({ options, elementIds: ['a', 'b'] }), line({})], { a: 'Shop', b: 'Admin API' })).toBe(`Reply like '1 API KEY, 2 don't know — Admin API: 1 OIDC${tail}`)
    expect(firstEnding([line({ options: options.slice(0, 1), elementIds: ['a', 'b'] })], { b: 'Admin API' })).toBe(`Reply like '1 API KEY — Admin API: 1 API KEY${tail}`)
    expect(firstEnding([line({})], { a: 'Shop' })).toBe(`Reply like '1 yes${tail}`)
    // A part the names don't hold is not named.
    expect(firstEnding([line({ elementIds: ['a', 'z'] })], {})).toBe(`Reply like '1 yes${tail}`)
  })

  it('tells the order which parts are crown jewels and which are only planned, from the model files', async () => {
    const dir = await model()
    const s = JSON.parse(await fs.readFile(path.join(dir, 'structure.json'), 'utf8'))
    const [api, api2, , cfg] = s.defaultBoundary.components
    api2.crownJewel = false
    api2.description = 'Planned; to be part of the API'
    // Not flagged, but named by the scope's crown-jewel map.
    cfg.crownJewel = false
    await fs.writeFile(path.join(dir, 'structure.json'), JSON.stringify(s))
    await fs.writeFile(path.join(dir, '.dethereal', 'scope.json'), JSON.stringify({ crown_jewel_elements: { 'Customer records': ['c-cfg'] } }))
    const f = JSON.parse(await fs.readFile(path.join(dir, 'dataflows.json'), 'utf8'))
    f.dataFlows[0].description = 'PLANNED: the API will call the database'
    // "planned" later in the words is not a planned part.
    f.dataFlows[1].description = 'Built; a change is planned'
    api.description = 'Not planned: built last year'
    await fs.writeFile(path.join(dir, 'dataflows.json'), JSON.stringify(f))
    expect((await runPlan({ directory_path: dir }, env())).ok).toBe(true)
    expect(Object.fromEntries(kgStub.flags as Map<string, unknown>)).toEqual({
      'c-api': { crownJewel: true }, 'c-api2': { planned: true }, 'c-db': { crownJewel: true }, 'c-cfg': { crownJewel: true }, 'f-1': { planned: true },
    })
  })

  it('names every part its lines name, by the ids the files hold after a save, a flow by its ends', async () => {
    const dir = await model(record({ ids: [{ local: 'c-api', platform: 'edef58f3-0001' }, { local: 'c-api2', platform: 'edb17c67-0002' }, { local: 'f-1', platform: '05317898-0003' }] }))
    // The files as a save leaves them: the platform's ids, the names the person gave.
    const ids: Record<string, [string, string]> = {
      'c-api': ['edef58f3-0001', 'Invoice API'], 'c-api2': ['edb17c67-0002', `Admin${String.fromCodePoint(0x0a)}API`], 'c-db': ['c-db', 'Ledger DB'], 'f-1': ['05317898-0003', 'HTTPS'],
    }
    for (const file of ['structure.json', 'dataflows.json']) {
      let text = await fs.readFile(path.join(dir, file), 'utf8')
      for (const [local, [platform, name]] of Object.entries(ids)) {
        text = text.replaceAll(`"id":"${local}","name":"${local}"`, `"id":"${platform}","name":${JSON.stringify(name)}`).replaceAll(`"id":"${local}"`, `"id":"${platform}"`)
      }
      await fs.writeFile(path.join(dir, file), text)
    }
    const r = await runPlan({ directory_path: dir }, env())
    if (!r.ok) throw new Error(r.code)
    expect(r.data.messages[0]!.lines.map((l) => l.elementIds)).toContainEqual(['edef58f3-0001', 'edb17c67-0002'])
    expect(r.data.parts).toEqual({ 'edef58f3-0001': 'Invoice API', 'edb17c67-0002': 'Admin API', '05317898-0003': 'Invoice API → Ledger DB: HTTPS' })
    // Every id a line names has its name.
    for (const id of r.data.messages.flatMap((m) => m.lines.flatMap((l) => l.elementIds))) expect(r.data.parts).toHaveProperty([id])
    // The read-back carries no messages, so no names.
    const final = await runPlan({ directory_path: dir, final: true }, env())
    expect(final.ok && final.data.parts).toEqual({})
  })

  it('leaves out a line already answered or edited in the editor, hands an open one out again, and shows a fact\'s value', async () => {
    const dir = await model(record({
      answers: [
        { classId: 'cls-api', field: 'mfa_enforced', elementId: 'c-api', verdict: 'holds' },
        { classId: 'cls-api', field: 'auth_mode', elementId: 'c-api', verdict: 'open' },
      ],
      values: {
        'C-API2': {
          mfa_enforced: { basis: 'fact', value: false, source: 'fact:F1', written_by_server: true },
          accepts_alg_none: { basis: 'change_set', value: true, source: 'change_set', written_by_server: true, edited: true },
          auth_mode: { basis: 'change_set', value: 'OIDC', source: 'change_set', written_by_server: true, quarantined: true },
        },
      },
    }))
    const r = await runPlan({ directory_path: dir }, env())
    if (!r.ok) throw new Error(r.code)
    expect(r.data.messages[0]!.lines.map((l) => [l.field, l.elementIds, l.prefill])).toEqual([
      ['accepts_alg_none', ['c-api'], undefined],
      ['auth_mode', ['c-api'], undefined],
      ['mfa_enforced', ['c-api2'], { 'c-api2': 'NO' }],
      ['tls_enforced', ['f-1'], undefined],
    ])
  })

  it('counts the lines asked and every line askable before the messages\' limit', async () => {
    kgStub.keep = 3
    const r = await runPlan({ directory_path: await model() }, env())
    expect(r).toMatchObject({ ok: true, data: { announce: { questions: 3 }, checks_asked: 3, checks_total: 4 } })
  })

  /** An answer record for each part of each line, with the verdicts given in turn. */
  const answersFor = (lines: Array<{ classId: string; field: string; elementIds: string[] }>, verdicts: string[]) =>
    lines.flatMap((l, i) => l.elementIds.map((elementId) => ({ classId: l.classId, field: l.field, elementId, verdict: verdicts[i % verdicts.length]! })))

  it('gives the opening\'s counts at the final read-back once its messages are answered: the lines cut stay unasked', async () => {
    kgStub.keep = 3
    const opening = await runPlan({ directory_path: await model() }, env())
    if (!opening.ok) throw new Error(opening.code)
    expect(opening.data).toMatchObject({ checks_asked: 3, checks_total: 4 })
    // Answered, handed to a role, or handed out and still open: each was asked.
    const asked = opening.data.messages.flatMap((m) => m.lines)
    const r = await runPlan({ directory_path: await model(record({ answers: answersFor(asked, ['holds', 'handed:ops', 'open']) as never })), final: true }, env())
    expect(r).toMatchObject({ ok: true, data: { kg: 'kg', messages: [], announce: null, unchecked_risks: 7, checks_asked: 3, checks_total: 4, not_assessed: 3 } })
  })

  it('counts every line at the final read-back when none was cut and all are answered, never none', async () => {
    const opening = await runPlan({ directory_path: await model() }, env())
    if (!opening.ok) throw new Error(opening.code)
    const all = opening.data.messages.flatMap((m) => m.lines)
    expect(all).toHaveLength(4)
    const dir = await model(record({ answers: answersFor(all, ['holds', 'doesnt', 'dont_know']) as never }))
    expect(await runPlan({ directory_path: dir, final: true }, env())).toMatchObject({ ok: true, data: { checks_asked: 4, checks_total: 4 } })
    // The opening, built again now, has nothing left to ask.
    expect(await runPlan({ directory_path: dir }, env())).toMatchObject({ ok: true, data: { checks_asked: 0, checks_total: 0 } })
  })

  it('refuses a record it cannot read rather than ask everything again, and a path outside the project', async () => {
    expect(await runPlan({ directory_path: await model('{"version": 9}') }, env())).toEqual({ ok: false, code: 'record_unavailable' })
    expect(await runPlan({ directory_path: os.tmpdir() }, env())).toEqual({ ok: false, code: 'outside_project' })
  })
})
