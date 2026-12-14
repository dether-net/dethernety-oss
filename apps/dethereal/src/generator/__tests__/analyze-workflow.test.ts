/**
 * The analyze workflow: one conversational skill in the main session, with no agents, that names only tools that
 * exist; the analysis tools it calls are the main session's own, and every change it can make asks the person.
 * Its questions are registered, the way back from triage is offered, and help lists it.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { GOLDEN_HARNESSES, PACKAGE_GOLDENS, WORKFLOW } from '../cli.js'
import { MAIN_SESSION_ONLY } from '../targets/common.js'
import { manifestTool } from '../../tools/manifest.js'
import { AUTO_ACTIONS } from '../../cli/approve.js'
import type { Harness } from '../types.js'

const FILES = ['skills/analyze/SKILL.md', 'shared/analysis-moves.md', 'shared/analysis-wording.md', 'shared/analysis-outputs.md']
const read = (f: string) => readFileSync(path.join(WORKFLOW, f), 'utf8')
const source = FILES.map(read).join('\n')
const skill = read('skills/analyze/SKILL.md')
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/[`*]/g, '')
const skillDir: Record<Harness, string> = {
  claude: 'bundles/claude/skills/analyze',
  codex: 'bundles/codex/plugins/dethereal/skills/analyze',
  opencode: 'bundles/opencode/skills/dethereal-analyze',
}

describe('the analyze workflow', () => {
  it('runs in the main session: not forked, no agents, no delegation', () => {
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(skill)![1]!
    expect(frontmatter).not.toMatch(/^context:/m)
    expect(frontmatter).not.toMatch(/^agent:/m)
    expect(source).not.toMatch(/\{\{agent:|\{\{#delegate/)
  })

  it("names only tools that exist; the analysis tools are the main session's own, and what changes findings asks the person", () => {
    const named = new Set([...source.matchAll(/\{\{tool:([a-z_]+)\}\}/g)].map((m) => m[1]!))
    for (const name of named) expect(manifestTool(name), name).toBeDefined()
    for (const name of ['analysis_overview', 'analysis_graph', 'analysis_dossier', 'findings']) {
      expect(named, name).toContain(name)
      expect(MAIN_SESSION_ONLY, name).toContain(name)
    }
    expect(named).toContain('manage_findings')
    expect(manifestTool('manage_findings')).toMatchObject({ approval: 'prompt', requiresUser: true })
    expect(Object.keys(AUTO_ACTIONS)).not.toContain('manage_findings')
    // Nothing writes a disposition or the model from here.
    for (const name of ['manage_dispositions', 'triage_review', 'update_model', 'update_attributes', 'manage_controls', 'manage_hidden_edges']) {
      expect(named, name).not.toContain(name)
    }
  })

  it('reads its three files beside the skill, again after a compaction', () => {
    for (const f of ['analysis-moves.md', 'analysis-wording.md', 'analysis-outputs.md']) expect(skill).toContain(`{{include shared/${f} as-file}}`)
    expect(plain(skill)).toContain('each again after any context compaction. If one cannot be read, stop and tell the person — never analyse from memory.')
    for (const harness of GOLDEN_HARNESSES) {
      for (const f of ['SKILL.md', 'analysis-moves.md', 'analysis-wording.md', 'analysis-outputs.md']) {
        expect(existsSync(path.join(PACKAGE_GOLDENS, harness, skillDir[harness], f)), `${harness} ${f}`).toBe(true)
      }
    }
  })

  it('asks its registered questions, and asks the person before any git switch', () => {
    const registry = parseYaml(read('shared/prompts.yaml')) as { prompts: Array<{ id: string; skill: string; requires?: string[] }> }
    for (const id of ['analyze-model', 'analyze-keep', 'analyze-git']) {
      const m = source.match(new RegExp(`\\{\\{#ask id=${id}(?: [a-z]+)*\\}\\}([\\s\\S]*?)\\{\\{/ask\\}\\}`))
      expect(m, id).not.toBeNull()
      const entry = registry.prompts.find((p) => p.id === id)
      expect(entry?.skill, id).toBe('analyze')
      for (const required of entry?.requires ?? []) expect(m![1], `${id}: ${required}`).toContain(required)
    }
    const outputs = read('shared/analysis-outputs.md')
    const gitSection = outputs.slice(outputs.indexOf('### Git'))
    expect(gitSection.indexOf('{{#ask id=analyze-git}}')).toBeLessThan(gitSection.indexOf('`git` with'))
    expect(outputs).not.toMatch(/`git` with[^\n]*\n[\s\S]*\{\{#ask id=analyze-git\}\}/)
    // A finding is offered, never added unasked, and its words are the person's where they gave them.
    expect(plain(source)).toContain('once per answer, and never add one unasked')
    expect(plain(outputs)).toContain("ask the person for their own words; never rephrase it yourself")
  })

  it('says what to do for every code the analysis tools refuse or answer with', () => {
    const codes = [
      // shared by the analysis tools
      'model_unknown', 'model_not_found', 'model_mismatch', 'not_synced', 'other_platform', 'not_available',
      'model_read_failed', 'read_timed_out', 'model_too_large', 'bad_answer',
      // the overview, the graph and the dossier
      'model_needed', 'module_not_loaded', 'incompatible', 'model_changed', 'busy', 'deadline', 'answer_too_large', 'bad_argument',
      'result_ref_unknown', 'result_ref_wrong_kind', 'index_out_of_range', 'not_an_element', 'unknown_element', 'exposure_not_found',
      // the findings tools
      'result_stale', 'evidence_mixed', 'evidence_invalid', 'evidence_too_wide', 'kg_term', 'text_invalid', 'unparsable', 'claimants',
      'finding_unknown', 'no_findings', 'names_taken', 'hand_written',
    ]
    for (const code of codes) expect(source, code).toContain(`\`${code}\``)
  })

  it('says what list, recheck and the git rule do, as the findings tool does it', async () => {
    const outputs = plain(read('shared/analysis-outputs.md'))
    // The list: the summary line, then the Git line last.
    const { findingsLines, recheckLines } = await import('../../analysis/render/findings.js')
    const listed = findingsLines([], 'not_committed', 'threat-analysis/x/findings.yaml')
    expect(listed[listed.length - 2]).toMatch(/^Git: /)
    expect(listed[listed.length - 3]).toBe('None to recheck.')
    expect(outputs).toContain('The line before the Git line says what to recheck')
    // Recheck: every outcome in the words its lines print, and it never closes a finding.
    const rows = [
      { finding_id: 'F-001', outcome: 'still_holds' as const, rebaselined: true as const },
      { finding_id: 'F-002', outcome: 'result_differs' as const, how: [['x']] },
      { finding_id: 'F-003', outcome: 'not_found_now' as const, how: [['y']] },
      { finding_id: 'F-004', outcome: 'not_checked' as const, reason: 'module not loaded' },
    ]
    const printed = recheckLines(rows, 'p').join('\n')
    for (const words of ['still holds', 're-baselined', 'result differs', 'not found now']) {
      expect(printed, words).toContain(words)
      expect(outputs, words).toContain(words)
    }
    expect(printed).toContain('not checked (module not loaded)')
    expect(outputs).toContain('"not checked (<reason>)" — "module not loaded"')
    expect(outputs).toContain('A recheck never closes a finding')
    // Another machine's findings: the words list and recheck print, and that only a recheck by id adopts the key.
    const { freshnessWords } = await import('../../analysis/render/findings.js')
    const other = recheckLines(
      [{ finding_id: 'F-005', outcome: 'not_checked', reason: 'recorded on another machine', rebaselined: true }],
      'p',
    ).join(' ').replace(/\s+/g, ' ')
    expect(freshnessWords({ state: 'other_machine', local: true }, 'F-005')).toContain("can't tell (recorded on another machine)")
    expect(outputs).toContain("can't tell (recorded on another machine)")
    const adopted = "not checked (recorded on another machine); re-baselined under this machine's key: nothing was compared"
    expect(other).toContain(adopted)
    expect(outputs).toContain(adopted)
    expect(outputs).toContain("only recheck with its finding_id adopts this machine's key")
    // The git rule: written only when there is none; one already there is left as it is.
    expect(outputs).toContain('writes a rule keeping threat-analysis/ out of git when threat-analysis/.gitignore has none; a rule already there — not committed, committed, or written by hand — is left as it is')
    // A routes answer's target is cited by its number.
    expect(plain(read('shared/analysis-moves.md'))).toContain('"Target <i>" in a routes answer, passed as target')
  })

  it("keeps the contract's wording rules for what the agent adds", () => {
    const wording = plain(read('shared/analysis-wording.md'))
    for (const rule of [
      'Hops are not effort. Route order is not likelihood. Counts are not a score.',
      '"No route in the modelled flows" is never "safe"',
      'An empty hidden-edge list is not "no lateral movement". An empty crossing list is not "no trust transition".',
      'An origin is structural',
      '"Controls assigned" is never "mitigated"',
      'tier is its confidence, never its impact',
      'Move 3 is "influence": never "access" or "who can read it".',
      'never set a severity or a technique',
    ]) expect(wording, rule).toContain(rule)
  })

  it('offers the way back from triage when triage was started from the analysis', () => {
    const review = plain(read('shared/triage-review.md'))
    expect(review).toContain("When this run was started on an analysis's word")
    expect(review).toContain(', or {{cmd:analyze}} (back to the analysis)')
    for (const harness of GOLDEN_HARNESSES) {
      const dir = harness === 'claude' ? 'bundles/claude/skills/triage' : harness === 'codex' ? 'bundles/codex/plugins/dethereal/skills/triage' : 'bundles/opencode/skills/dethereal-triage'
      expect(readFileSync(path.join(PACKAGE_GOLDENS, harness, dir, 'triage-review.md'), 'utf8'), harness).toContain('(back to the analysis)')
    }
  })

  it('is listed in help, in the Review & analysis line and the command list', () => {
    const help = read('skills/help/SKILL.md')
    expect(help).toMatch(/^Review & analysis: .*\{\{cmd:analyze\}\}/m)
    expect(help).toMatch(/^\| \{\{cmd:analyze\}\} \|/m)
  })
})
