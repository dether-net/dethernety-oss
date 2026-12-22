/**
 * manage_findings: the person's edits, withdrawals, prepared outputs and the git switch, over findings that
 * `findings add` wrote; and that each of its actions asks the person.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { z } from 'zod'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ManageFindingsTool } from '../manage-findings.tool.js'
import { FindingsTool } from '../findings.tool.js'
import { TOOL_MANIFEST, servedToolNames } from '../manifest.js'
import { approveOutput, CLAUDE_MCP_PREFIX } from '../../cli/approve.js'
import { FindingsDocument } from '../../analysis/findings/document.js'
import { findingEntryCheck } from '../../analysis/findings/schema.js'
import { ignoreRuleText, ignoreStateOf } from '../../analysis/findings/gitignore.js'
import { OUTPUT_LIMITS, outputNames } from '../../analysis/findings/outputs.js'
import type { ShownTerms } from '../../analysis/findings/terms.js'
import type { ElementFacts } from '../../analysis/findings/facts.js'
import type { FindingSources } from '../../analysis/findings/sources.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'

const MODEL = 'model-0001'
const CONTEXT = { debug: false }
const NOW = new Date(2026, 11, 13, 12, 0, 0)
const DAY = '2026-12-13'
const realHome = process.env.HOME

const CANARIES: ShownTerms = {
  threatNames: new Set(['CANARY-THREAT name']),
  conditionKeys: new Set(['canary_condition_key']),
  exposureNames: new Set(['Cleartext transport']),
}

/** A test double for the facts `add` reads: every element is there, with fixed facts. */
const sources: FindingSources = {
  modelName: async () => 'Shop',
  evidenceOf: () => ({ problem: 'no query evidence in these tests', code: 'evidence_invalid' }),
  elementFacts: async (_m, ids) => new Map(ids.map((id): [string, ElementFacts] => [id, {
    kind: 'component', values: { structure: 's', controls: null, monitoring: null, encryption_authentication: null, exposures: null },
  }])),
  fingerprint: async () => null,
}

let tmp: string
let repo: string
let manage: ManageFindingsTool
let findings: FindingsTool

const dir = () => path.join(repo, 'threat-analysis', 'shop')
const file = () => path.join(dir(), 'findings.yaml')
const ignore = () => path.join(repo, 'threat-analysis', '.gitignore')
const run = (input: Record<string, unknown>) => manage.run({ model_id: MODEL, ...input }, CONTEXT)
const add = (title = 'Cleartext hop') =>
  findings.run({ action: 'add', model_id: MODEL, category: 'weak-crossing', title, claim: 'The order flow is unencrypted.', element_ids: ['c-1'] }, CONTEXT)
const entry = (id: string) => FindingsDocument.parse(fs.readFileSync(file()), { entryCheck: findingEntryCheck }).entry(id)!.toJSON()
/** Every byte written under threat-analysis/, for the leak checks. */
const allWritten = (): string => {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.push(fs.readFileSync(p, 'utf8'))
    }
  }
  if (fs.existsSync(path.join(repo, 'threat-analysis'))) walk(path.join(repo, 'threat-analysis'))
  return out.join('\n')
}

beforeAll(() => {
  // The digest key lives in the home directory: never the real one here.
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mf-home-')))
})
afterAll(() => {
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = realHome
})
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mf-tool-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  const options = { baseDir: repo, now: () => NOW, shownTerms: () => CANARIES }
  manage = new ManageFindingsTool(options)
  findings = new FindingsTool({ ...options, sources: () => sources, register: () => async () => [] })
})
afterEach(() => {
  resetProjectRoot()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('manage_findings: asks the person for every action', () => {
  it('is prompt and requiresUser, served, and its schema matches its manifest entry', () => {
    const entry = TOOL_MANIFEST.find((t) => t.name === 'manage_findings')!
    expect(entry).toMatchObject({ approval: 'prompt', requiresUser: true })
    expect(entry.unserved).toBeUndefined()
    expect(servedToolNames()).toContain('manage_findings')
    const props = (z.toJSONSchema(manage.inputSchema, { target: 'draft-07' }) as { properties: Record<string, { enum?: string[] }> }).properties
    expect(Object.keys(props).sort()).toEqual(Object.keys(entry.inputs).sort())
    expect(props.action!.enum!.slice().sort()).toEqual([...entry.actions!].sort())
  })

  it('is never approved by the hook, for any action, while findings is', () => {
    for (const action of ['edit', 'drop', 'write_output', 'git', undefined]) {
      const event = JSON.stringify({ tool_name: `${CLAUDE_MCP_PREFIX}manage_findings`, tool_input: action ? { action } : {} })
      expect(approveOutput(event), String(action)).toBe('')
    }
    expect(approveOutput(JSON.stringify({ tool_name: `${CLAUDE_MCP_PREFIX}findings`, tool_input: { action: 'add' } }))).toContain('"allow"')
  })

  it("keeps findings' own schema within its manifest entry", () => {
    const entry = TOOL_MANIFEST.find((t) => t.name === 'findings')!
    const props = (z.toJSONSchema(findings.inputSchema, { target: 'draft-07' }) as { properties: Record<string, unknown> }).properties
    expect(Object.keys(props).sort()).toEqual(Object.keys(entry.inputs).sort())
  })
})

describe('manage_findings: edit', () => {
  it('changes the text fields, severity and status in place, keeping comments and order', async () => {
    await add()
    await add('Second')
    const withComments = fs.readFileSync(file(), 'utf8')
      .replace('findings:\n', "# the person's own heading\nfindings:\n")
      .replace('    status: open\n', '    status: open # agreed in review\n')
    fs.writeFileSync(file(), withComments)
    const r = await run({ action: 'edit', finding_id: 'F-001', title: 'Cleartext hop to the app zone', severity: 'high', status: 'agreed', owner: 'platform team' })
    expect(r.success, r.error).toBe(true)
    expect(r.data.changed.sort()).toEqual(['owner', 'severity', 'status', 'title'])
    const text = fs.readFileSync(file(), 'utf8')
    expect(text).toContain("# the person's own heading\nfindings:\n")
    expect(text).toContain('# agreed in review')
    expect(entry('F-001')).toMatchObject({ title: 'Cleartext hop to the app zone', severity: 'high', status: 'agreed', owner: 'platform team', updated: NOW.toISOString() })
    expect(Object.keys(entry('F-001')).slice(0, 3)).toEqual(['id', 'title', 'category'])
    expect(entry('F-002').title).toBe('Second')
  })

  it('writes nothing when nothing changes', async () => {
    await add()
    const before = fs.readFileSync(file())
    const r = await run({ action: 'edit', finding_id: 'F-001', title: 'Cleartext hop' })
    expect(r.data.changed).toEqual([])
    expect(fs.readFileSync(file())).toEqual(before)
  })

  it('refuses text that is not one bounded plain line, or names a term shown this session', async () => {
    await add()
    const before = fs.readFileSync(file())
    expect((await run({ action: 'edit', finding_id: 'F-001', note: 'a\nb' })).data).toMatchObject({ codes: ['text_invalid'], field: 'note' })
    expect((await run({ action: 'edit', finding_id: 'F-001', severity: 'x'.repeat(41) })).data).toMatchObject({ codes: ['text_invalid'], field: 'severity' })
    expect((await run({ action: 'edit', finding_id: 'F-001', severity: 'canary_condition_key' })).data).toMatchObject({ codes: ['kg_term'], field: 'severity' })
    expect((await run({ action: 'edit', finding_id: 'F-001', claim: 'see kg:rule/1' })).data).toMatchObject({ codes: ['kg_term'], field: 'claim' })
    expect(fs.readFileSync(file())).toEqual(before)
  })

  it('refuses an unknown finding, a model with no findings, and a file with an entry that fails to parse', async () => {
    expect((await run({ action: 'edit', finding_id: 'F-001', title: 't' })).data.codes).toEqual(['no_findings'])
    await add()
    expect((await run({ action: 'edit', finding_id: 'F-009', title: 't' })).data.codes).toEqual(['finding_unknown'])
    fs.writeFileSync(file(), fs.readFileSync(file(), 'utf8').replace('    status: open\n', '    status: open\n    kg_dump: x\n'))
    expect((await run({ action: 'edit', finding_id: 'F-001', title: 't' })).data.codes).toEqual(['unparsable'])
  })

  it('refuses fields meant for another action, and an edit that changes nothing named', async () => {
    expect((await run({ action: 'edit', finding_id: 'F-001' })).error).toMatch(/a field to change/)
    expect((await run({ action: 'drop', finding_id: 'F-001', title: 'x' })).error).toMatch(/applies only to 'edit'/)
    expect((await run({ action: 'edit', finding_id: 'F-001', status: 'closed' })).error).toMatch(/Invalid input/)
    expect((await run({ action: 'edit', finding_id: 'F-001', category: 'other' })).error).toMatch(/Invalid input/)
  })
})

describe('manage_findings: drop', () => {
  it('sets withdrawn, deletes nothing, and the id is never reused', async () => {
    await add()
    const r = await run({ action: 'drop', finding_id: 'F-001' })
    expect(r.data).toMatchObject({ finding_id: 'F-001', status: 'withdrawn', changed: ['status'] })
    expect(entry('F-001')).toMatchObject({ title: 'Cleartext hop', status: 'withdrawn' })
    expect((await run({ action: 'drop', finding_id: 'F-001' })).data.changed).toEqual([])
    expect((await add('Next')).data.finding_id).toBe('F-002')
  })
})

describe('manage_findings: a finding that raised a risk', () => {
  const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e'
  /** Records a risk on F-001 as the raise does, the reference given. */
  const raised = (ref: string) =>
    fs.writeFileSync(file(), fs.readFileSync(file(), 'utf8').replace('    status: open\n', `    status: open\n    risk:\n      id: ${UUID}\n      ref_id: ${JSON.stringify(ref)}\n`))
  const unchanged = 'is not changed: it stays as it is until someone decides, on the platform\'s Risks page or with a risk change here.'

  it('keeps the risk as it is on every edit, and never takes it as input', async () => {
    await add()
    raised('DT-S-251219-1')
    const r = await run({ action: 'edit', finding_id: 'F-001', title: 'Cleartext hop, retitled', severity: 'high' })
    expect(r.success, r.error).toBe(true)
    expect(entry('F-001').risk).toEqual({ id: UUID, ref_id: 'DT-S-251219-1' })
    expect(r.data).not.toHaveProperty('risk_note')
    expect((await run({ action: 'edit', finding_id: 'F-001', risk: { id: UUID, ref_id: 'x' } })).error).toMatch(/Invalid input|Unrecognized key/)
  })

  it('says the risk is not changed when its finding is withdrawn or addressed', async () => {
    await add()
    await add('Second')
    raised('DT-S-251219-1')
    const dropped = await run({ action: 'drop', finding_id: 'F-001' })
    expect(dropped.data.risk_note).toBe(`The risk it raised, "DT-S-251219-1", ${unchanged}`)
    expect(entry('F-001').risk).toEqual({ id: UUID, ref_id: 'DT-S-251219-1' })
    // reopened, then addressed by an edit
    expect((await run({ action: 'edit', finding_id: 'F-001', status: 'agreed' })).data).not.toHaveProperty('risk_note')
    expect((await run({ action: 'edit', finding_id: 'F-001', status: 'addressed' })).data.risk_note).toBe(`The risk it raised, "DT-S-251219-1", ${unchanged}`)
    // already addressed: nothing changes, nothing said
    expect((await run({ action: 'edit', finding_id: 'F-001', status: 'addressed' })).data).not.toHaveProperty('risk_note')
    // a finding with no risk says nothing about one
    expect((await run({ action: 'drop', finding_id: 'F-002' })).data).not.toHaveProperty('risk_note')
  })

  it('says it too when an edit, not a drop, withdraws the finding', async () => {
    await add()
    raised('DT-S-251219-1')
    const r = await run({ action: 'edit', finding_id: 'F-001', status: 'withdrawn' })
    expect(r.data).toMatchObject({ changed: ['status'], risk_note: `The risk it raised, "DT-S-251219-1", ${unchanged}` })
  })

  it('shows a stored reference neutral and quoted: the file may be a clone', async () => {
    await add()
    raised('R"1 `x`, accepted')
    const note = (await run({ action: 'drop', finding_id: 'F-001' })).data.risk_note as string
    expect(note).toBe(`The risk it raised, "R\\"1 'x', accepted", ${unchanged}`)
  })
})

describe('manage_findings: write_output', () => {
  const plan = '# Action plan\n\n1. Set encryption_in_transit on the order flow.\r\n\tOwner: platform team\n'

  it('writes a dated file beside the findings, line ends made plain', async () => {
    await add()
    const r = await run({ action: 'write_output', output: 'action_plan', content: plan })
    expect(r.data).toEqual({ file: `threat-analysis/shop/action-plan-${DAY}.md`, output: 'action_plan' })
    expect(fs.readFileSync(path.join(dir(), `action-plan-${DAY}.md`), 'utf8')).toBe(plan.replace('\r\n', '\n'))
  })

  it("never overwrites: the next free name, and the person's edited file stays as they left it", async () => {
    await add()
    await run({ action: 'write_output', output: 'priorities', content: 'one' })
    fs.writeFileSync(path.join(dir(), `priorities-${DAY}.md`), 'edited by the person\n')
    const second = await run({ action: 'write_output', output: 'priorities', content: 'two' })
    expect(second.data.file).toBe(`threat-analysis/shop/priorities-${DAY}-2.md`)
    const third = await run({ action: 'write_output', output: 'priorities', content: 'three' })
    expect(third.data.file).toBe(`threat-analysis/shop/priorities-${DAY}-3.md`)
    expect(fs.readFileSync(path.join(dir(), `priorities-${DAY}.md`), 'utf8')).toBe('edited by the person\n')
    expect(fs.readFileSync(path.join(dir(), `priorities-${DAY}-2.md`), 'utf8')).toBe('two\n')
  })

  it('refuses when every name for the day is taken', async () => {
    await add()
    for (const name of outputNames('summary', DAY)) fs.writeFileSync(path.join(dir(), name), 'x')
    expect(outputNames('summary', DAY)).toHaveLength(OUTPUT_LIMITS.sameDay)
    expect((await run({ action: 'write_output', output: 'summary', content: 'four' })).data.codes).toEqual(['names_taken'])
  })

  it('refuses a term shown this session, naming its block, and invisible or control characters; writes nothing', async () => {
    await add()
    const dump = 'Summary\n\nkg:threat/x -> kg:rule/y requires canary_condition_key = none'
    expect((await run({ action: 'write_output', output: 'summary', content: dump })).data).toMatchObject({ codes: ['kg_term'], block: 2 })
    expect((await run({ action: 'write_output', output: 'summary', content: 'a\n\nb\n\n  \nthe CANARY-THREAT name here' })).data).toMatchObject({ codes: ['kg_term'], block: 3 })
    expect((await run({ action: 'write_output', output: 'summary', content: 'a' + String.fromCodePoint(0x200b) + 'b' })).data.codes).toEqual(['text_invalid'])
    expect((await run({ action: 'write_output', output: 'summary', content: 'a' + String.fromCodePoint(0x1b) + '[2J' })).data.codes).toEqual(['text_invalid'])
    expect((await run({ action: 'write_output', output: 'summary', content: '  \n ' })).data.codes).toEqual(['text_invalid'])
    expect(fs.readdirSync(dir()).filter((n) => n.endsWith('.md'))).toEqual([])
  })

  it('refuses a model with no findings', async () => {
    expect((await run({ action: 'write_output', output: 'summary', content: 'x' })).data.codes).toEqual(['no_findings'])
  })
})

describe('manage_findings: git', () => {
  it('switches the ignore rule both ways, without a model', async () => {
    let r = await manage.run({ action: 'git', git: 'committed' }, CONTEXT)
    expect(r.data).toMatchObject({ git: 'committed', changed: true })
    expect(r.data.notice).toMatch(/committed to git/)
    expect(ignoreStateOf(fs.readFileSync(ignore()))).toBe('committed')
    r = await manage.run({ action: 'git', git: 'not_committed' }, CONTEXT)
    expect(r.data).toMatchObject({ git: 'not_committed', changed: true })
    expect(fs.readFileSync(ignore(), 'utf8')).toBe(ignoreRuleText('not_committed'))
    r = await manage.run({ action: 'git', git: 'not_committed' }, CONTEXT)
    expect(r.data).toMatchObject({ changed: false })
  })

  it('leaves an ignore file written by hand as it is', async () => {
    fs.mkdirSync(path.join(repo, 'threat-analysis'), { mode: 0o700 })
    fs.writeFileSync(ignore(), '*.md\n')
    const r = await manage.run({ action: 'git', git: 'committed' }, CONTEXT)
    expect(r.data.codes).toEqual(['hand_written'])
    expect(fs.readFileSync(ignore(), 'utf8')).toBe('*.md\n')
  })
})

describe('the knowledge graph reaches no findings file', () => {
  it('every refused text leaves no canary under threat-analysis/', async () => {
    await add()
    const terms = ['kg:rule/CANARY-RULE-1', 'canary_condition_key', 'CANARY-THREAT name']
    for (const term of terms) {
      await findings.run({ action: 'add', model_id: MODEL, category: 'other', title: 't', claim: `x ${term}`, element_ids: ['c-1'] }, CONTEXT)
      await run({ action: 'edit', finding_id: 'F-001', note: `x ${term}` })
      await run({ action: 'write_output', output: 'summary', content: `# Summary\n\nx ${term}` })
    }
    const written = allWritten()
    for (const canary of ['CANARY', 'canary_condition_key', 'kg:']) expect(written, canary).not.toContain(canary)
  })
})
