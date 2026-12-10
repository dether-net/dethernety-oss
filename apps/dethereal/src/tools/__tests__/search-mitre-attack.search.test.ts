/**
 * search_mitre_attack's search: a technique name matches in any case, the query is plain text (a regex
 * metacharacter matches only itself), and the full records come by node id, at most twenty, in name-list order.
 */
import { describe, it, expect } from 'vitest'
import type { ToolContext } from '../base-tool.js'
import { searchMitreAttackTool } from '../search-mitre-attack.tool.js'

const ctx = (client: unknown): ToolContext => ({ apolloClient: client as ToolContext['apolloClient'], debug: false })
const operationOf = (doc: any): string => doc?.definitions?.[0]?.name?.value ?? ''

const names = [
  { id: 'n-t1003', name: 'OS Credential Dumping' },
  { id: 'n-t1003-001', name: 'LSASS Memory' },
  { id: 'n-t1078', name: 'Valid Accounts' },
  { id: 'n-t1059-001', name: 'Command and Scripting Interpreter: PowerShell' },
  { id: 'n-t1546-004', name: '.bash_profile and .bashrc' },
  { id: 'n-t9999', name: 'Lookalike (A+B) Technique' }
]

const record = (id: string) => ({ id, name: names.find((n) => n.id === id)?.name ?? id, attack_id: id.toUpperCase().slice(2) })

/** A platform that lists the names given and answers an id filter with the records, in reverse to test the order. */
function platform(list: Array<{ id: string; name: string }>) {
  const calls: Array<{ op: string; variables: any }> = []
  const fake = {
    query: async (o: any) => {
      const op = operationOf(o.query)
      calls.push({ op, variables: o.variables })
      if (op === 'MitreAttackTechniqueNames') return { data: { mitreAttackTechniques: list } }
      const ids: string[] = o.variables?.filter?.id?.in ?? []
      return { data: { mitreAttackTechniques: ids.map(record).reverse() } }
    }
  }
  return { fake, calls }
}

const run = async (query: string, list = names) => {
  const p = platform(list)
  const res = await searchMitreAttackTool.run({ action: 'search', query }, ctx(p.fake))
  return { res, calls: p.calls, data: res.data as { techniques: Array<{ id: string }>; total: number; truncated: boolean } }
}

describe('search', () => {
  it.each(['credential dumping', 'CREDENTIAL DUMPING', 'Credential Dumping', 'cReDeNtIaL dUmPiNg'])('finds a name whatever the case of %j', async (query) => {
    const { res, calls, data } = await run(query)
    expect(res.success).toBe(true)
    expect(data.techniques.map((t) => t.id)).toEqual(['n-t1003'])
    expect(data).toMatchObject({ total: 1, truncated: false })
    expect(calls.map((c) => c.op)).toEqual(['MitreAttackTechniqueNames', 'FindMitreAttackTechnique'])
    expect(calls[1]!.variables).toEqual({ filter: { id: { in: ['n-t1003'] } } })
  })

  it('matches a mixed-case query inside a name holding punctuation', async () => {
    const { data } = await run('interpreter: POWERSHELL')
    expect(data.techniques.map((t) => t.id)).toEqual(['n-t1059-001'])
  })

  it.each([
    ['.*', []],
    ['[', []],
    ['(', ['n-t9999']],
    ['a+b', ['n-t9999']],
    ['(a+b)', ['n-t9999']],
    ['.BASH', ['n-t1546-004']],
    ['ss.m', []],
    ['^os', []],
    ['memory$', []],
    ['\\', []]
  ])('reads %j as plain text, never as a pattern', async (query, ids) => {
    const { res, data, calls } = await run(query)
    expect(res.success).toBe(true)
    expect(data.techniques.map((t) => t.id)).toEqual(ids)
    expect(data.total).toBe(ids.length)
    // Nothing matched: no second call.
    if (ids.length === 0) expect(calls.map((c) => c.op)).toEqual(['MitreAttackTechniqueNames'])
  })

  it('fetches at most twenty records, in the name list order, and counts every match', async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `n-${String(i).padStart(2, '0')}`, name: `Technique ${i}` }))
    const { data, calls } = await run('technique', many)
    expect(data).toMatchObject({ total: 25, truncated: true })
    expect(calls[1]!.variables.filter.id.in).toEqual(many.slice(0, 20).map((t) => t.id))
    expect(data.techniques.map((t) => t.id)).toEqual(many.slice(0, 20).map((t) => t.id))
  })

  it('fails when the platform returns no name list', async () => {
    const fake = { query: async () => ({ data: {} }) }
    const res = await searchMitreAttackTool.run({ action: 'search', query: 'q' }, ctx(fake))
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/returned no data/)
  })
})
