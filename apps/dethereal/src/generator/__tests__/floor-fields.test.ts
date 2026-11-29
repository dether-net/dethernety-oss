/**
 * The floor's keys and value rules live in one fragment, `shared/floor-fields.md`, which every workflow that asks
 * the floor includes. Its table names the keys Gate 3 and the scorer read, and nothing else; each includer renders
 * it once, where the enrichment protocol always had it.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { parse as parseToml } from 'smol-toml'
import { GOLDEN_HARNESSES, PKG_ROOT, WORKFLOW } from '../cli.js'
import { VERSION_PLACEHOLDER } from '../bundle-json.js'
import { generateFromSource } from '../index.js'
import { legacyNames } from '../ledger.js'
import { readWorkflow } from '../source.js'
import type { Harness } from '../types.js'
import { FLOOR_KEYS } from '../../utils/gates.js'

// These tests generate the whole package workflow per harness: once as it is, once with the fragment marked.
vi.setConfig({ testTimeout: 120_000 })

const FRAGMENT = 'shared/floor-fields.md'
const SENTINEL = 'FLOOR-FIELDS-SENTINEL'
const pkg = { ...(JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')) as { name: string }), version: VERSION_PLACEHOLDER }
const workflow = readWorkflow(WORKFLOW)
const render = (source: ReadonlyMap<string, string>, harness: Harness) =>
  generateFromSource({ pkg, source, harness, externalNames: legacyNames(PKG_ROOT) })
/** The real workflow's rendering, once per harness. */
const rendered = new Map<Harness, Map<string, string>>()
const real = (harness: Harness) => rendered.get(harness) ?? rendered.set(harness, render(workflow, harness)).get(harness)!

/** The files that include the floor, by harness: the enrich skill's protocol sibling, and the security-enricher. */
const INCLUDERS: Record<Harness, { protocol: string; agent: string }> = {
  claude: { protocol: 'bundles/claude/skills/enrich/enrichment-protocol.md', agent: 'bundles/claude/agents/security-enricher.md' },
  codex: { protocol: 'bundles/codex/plugins/dethereal/skills/enrich/enrichment-protocol.md', agent: 'bundles/codex/agents/dethereal-security-enricher.toml' },
  opencode: { protocol: 'bundles/opencode/skills/dethereal-enrich/enrichment-protocol.md', agent: 'bundles/opencode/agents/dethereal-security-enricher.md' },
}

/** The text a model reads: a Codex agent's instructions sit in TOML, which escapes quotes. */
const promptOf = (file: string, text: string): string =>
  file.endsWith('.toml') ? String((parseToml(text) as { developer_instructions: unknown }).developer_instructions) : text

const count = (text: string, part: string) => text.split(part).length - 1

/** The enrichment-applier agent, which includes the floor pairs, by harness. */
const APPLIER: Record<Harness, string> = {
  claude: 'bundles/claude/agents/enrichment-applier.md',
  codex: 'bundles/codex/agents/dethereal-enrichment-applier.toml',
  opencode: 'bundles/opencode/agents/dethereal-enrichment-applier.md',
}

/** What only the enrichment reads in the floor's rules: its includers say it, never the shared fragments. */
const ENRICHMENT_ONLY = ['every in-scope component', 'template omitted', 'divergence table', 'enrich skill', 'enrichment-applier', 'after the relay', 'claim-confirm', 'batch', 'divergence row']

/**
 * The meaning the fragments' enrichment-only words carried, as each enrichment includer still states it: its scope,
 * who writes a paired field and when the pairs are checked, where a divergence and an unsettled pair go, when the
 * validator's findings are settled, and how a component that stores nothing shows. The enrichment-applier writes
 * each file once from one answer, so its own rule says it: a pair is checked on each file it writes, and a
 * divergence is a conflict line, which the relay prints for the divergence table.
 */
const ENRICHMENT_MEANING = {
  protocol: [
    'check the six key attributes on **every in-scope component**, whatever its class template covers, and ask for any the template omitted',
    'Use these EXACT keys and value shapes',
    'A template field in the pairs table is written by the enrichment agent, by the ',
    ' agent after the relay, or by the enrich skill after `claim-confirm` or a question.',
    'The pairs are checked after each batch at the latest.',
    'A divergence is a row of the divergence table, and a pair whose evidence disagrees and settles neither side goes to its top.',
    'What the validator reports is settled before the batch closes.',
    'Show a `"not_applicable"` in the divergence table as "n/a (stores nothing)" with its basis (`path:line` or the answer).',
  ],
  applier: [
    'For you, a pair is checked on each file you write: write the floor field beside the template field from the same answer.',
    'write neither side, and return a conflict line naming both.',
  ],
}

describe('the floor fields', () => {
  it('name exactly the keys Gate 3 and the scorer read', () => {
    const source = workflow.get(FRAGMENT)!
    const rows = source.split('\n').filter((l) => /^\| \d+ \|/.test(l))
    const keys = rows.flatMap((row) => [...(row.split('|')[3] ?? '').matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!))
    expect(keys.sort()).toEqual(Object.keys(FLOOR_KEYS).sort())
  })

  it('carry no enrichment-only words, so another workflow that includes them reads only the keys, values and pairs', () => {
    for (const fragment of [FRAGMENT, 'shared/floor-pairs.md']) {
      const text = workflow.get(fragment)!
      for (const words of ENRICHMENT_ONLY) expect(text, `${fragment}: ${words}`).not.toContain(words)
    }
  })

  for (const harness of GOLDEN_HARNESSES) {
    it(`leave the enrichment reading what it always read: its includers say it (${harness})`, () => {
      for (const file of Object.values(INCLUDERS[harness])) {
        const text = promptOf(file, real(harness).get(file)!)
        for (const meaning of ENRICHMENT_MEANING.protocol) expect(text, `${file}: ${meaning}`).toContain(meaning)
      }
      const applier = promptOf(APPLIER[harness], real(harness).get(APPLIER[harness])!)
      for (const meaning of ENRICHMENT_MEANING.applier) expect(applier, `${APPLIER[harness]}: ${meaning}`).toContain(meaning)
      // the applier's own rule follows the floor pairs it reads
      const pairs = applier.indexOf('### Contradictory pairs')
      expect(pairs).toBeGreaterThanOrEqual(0)
      expect(applier.indexOf(ENRICHMENT_MEANING.applier[0]!)).toBeGreaterThan(pairs)
    })

    it(`render once in each includer, between the floor's heading and the floor pairs (${harness})`, () => {
      const marked = render(new Map([...workflow, [FRAGMENT, `${SENTINEL}\n`]]), harness)
      for (const file of Object.values(INCLUDERS[harness])) {
        const withFloor = promptOf(file, real(harness).get(file)!)
        const withSentinel = promptOf(file, marked.get(file)!)
        expect(count(withSentinel, SENTINEL), file).toBe(1)
        const at = withSentinel.indexOf(SENTINEL)
        const before = withSentinel.slice(0, at)
        const after = withSentinel.slice(at + SENTINEL.length)
        // everything around the fragment is the same text, so the fragment is exactly what lies between
        expect(withFloor.startsWith(before), file).toBe(true)
        expect(withFloor.endsWith(after), file).toBe(true)
        const floor = withFloor.slice(before.length, withFloor.length - after.length)
        // the enrichment's own scope sentence leads into it, in the protocol, not in the fragment
        expect(before, file).toMatch(/### Six-attribute floor\n\nAfter the template fields, [^\n]* Gate 3 and the scorer match literal names, not concepts\.\n\n$/)
        expect(floor.startsWith('An observed insecure value'), file).toBe(true)
        expect(floor).toContain('| Gate 3 (C8) accepts |')
        expect(floor.split('\n').at(-1), file).toMatch(/^\*\*A component that stores nothing\.\*\*/)
        // the floor pairs follow after one blank line, as before the move
        expect(after.startsWith('\n\n### Contradictory pairs\n'), file).toBe(true)
      }
    })
  }
})
