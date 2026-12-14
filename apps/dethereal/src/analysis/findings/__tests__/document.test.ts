/**
 * The findings YAML document: in-place edits that keep a person's comments and order, ids never reused, aliases
 * refused, and problems named by line and code, never by the text found there.
 */

import { describe, it, expect } from 'vitest'
import { FindingsDocument, idOf } from '../document.js'
import { FindingsFileError, MAX_FILE_BYTES } from '../paths.js'

const HAND = `# Our review notes, kept by hand.
version: 1
platform_model_id: m-1
next_id: 3
findings:
  # The first one we agreed on.
  - id: F-001
    title: Cleartext hop # keep this
    status: open
  - id: F-002
    title: Second
    status: agreed
`

const problemsOf = (text: string) => FindingsDocument.parse(text).problems

describe('FindingsDocument', () => {
  it('creates a file that parses back, and numbers findings from F-001', () => {
    const doc = FindingsDocument.create('m-1')
    expect(doc.add({ title: 'One' })).toBe('F-001')
    expect(doc.add({ title: 'Two', id: 'F-999' })).toBe('F-002')
    const again = FindingsDocument.parse(doc.toString())
    expect(again.problems).toEqual([])
    expect(again.platformModelId).toBe('m-1')
    expect(again.ids()).toEqual(['F-001', 'F-002'])
    expect(again.nextId()).toBe(3)
    expect(doc.toString()).toContain('\nfindings:\n  - id: F-001\n')
  })

  it('keeps comments and key order through an add and an update', () => {
    const doc = FindingsDocument.parse(HAND)
    expect(doc.problems).toEqual([])
    expect(doc.add({ title: 'Third', status: 'open' })).toBe('F-003')
    doc.update('F-001', { status: 'addressed', note: 'fixed in 2.1' })
    doc.update('F-002', { title: undefined })
    const out = doc.toString()
    expect(out).toContain('# Our review notes, kept by hand.')
    expect(out).toContain('# The first one we agreed on.')
    expect(out).toContain('title: Cleartext hop # keep this')
    expect(out).toContain('status: addressed')
    expect(out).toContain('next_id: 4')
    expect(out.indexOf('version: 1')).toBeLessThan(out.indexOf('platform_model_id'))
    expect(out.indexOf('F-001')).toBeLessThan(out.indexOf('F-002'))
    expect(out.indexOf('F-002')).toBeLessThan(out.indexOf('F-003'))
    expect(out).not.toContain('title: Second')
    expect(FindingsDocument.parse(out).problems).toEqual([])
  })

  it('never reuses an id: not after an entry is deleted by hand, nor after next_id is lowered', () => {
    const deleted = FindingsDocument.parse(HAND.replace('  - id: F-002\n    title: Second\n    status: agreed\n', ''))
    expect(deleted.ids()).toEqual(['F-001'])
    expect(deleted.add({ title: 'x' })).toBe('F-003')
    const lowered = FindingsDocument.parse(HAND.replace('next_id: 3', 'next_id: 1'))
    expect(lowered.add({ title: 'x' })).toBe('F-003')
    expect(idOf(1234)).toBe('F-1234')
  })

  it('writes a value used twice in full, never as an alias, so the file parses back', () => {
    const ids = ['cmp-1', 'cmp-2']
    const doc = FindingsDocument.create('m-1')
    const id = doc.add({ rests_on: ids, evidence: { elements: ids } })
    doc.update(id, { also: ids, again: ids })
    const out = doc.toString()
    expect(out).not.toMatch(/[&*]a\d/)
    expect(FindingsDocument.parse(out).problems).toEqual([])
  })

  it('caps ids so every id written parses back, and takes one spelling per number', () => {
    expect(problemsOf(HAND.replace('next_id: 3', 'next_id: 1000000001')).map((p) => p.code)).toContain('next_id')
    const last = FindingsDocument.parse(HAND.replace('next_id: 3', 'next_id: 1000000000'))
    expect(last.writable).toBe(true)
    expect(() => last.add({ title: 'x' })).toThrow(/too large/)
    expect(problemsOf(HAND.replace('  - id: F-002', '  - id: F-0001')).map((p) => p.code)).toContain('entry_id')
  })

  it('refuses any alias, naming its line', () => {
    const doc = FindingsDocument.parse(`version: 1
platform_model_id: m-1
next_id: 2
findings:
  - &one
    id: F-001
  - *one
`)
    expect(doc.problems).toContainEqual({ line: 7, code: 'alias' })
    expect(doc.writable).toBe(false)
    expect(() => doc.add({ title: 'x' })).toThrow(FindingsFileError)
  })

  it('names a parse error by line and code, never by what is written there', () => {
    const canary = 'CANARY-7f3a do not echo'
    const doc = FindingsDocument.parse(`version: 1\nplatform_model_id: m-1\nnext_id: 1\nfindings:\n  - id: F-001\n    title: "${canary}\n  bad: [\n`, { rel: 'threat-analysis/shop/findings.yaml' })
    expect(doc.problems.length).toBeGreaterThan(0)
    for (const p of doc.problems) {
      expect(Object.keys(p).sort()).toEqual(['code', 'line'])
      expect(p.code).toMatch(/^[A-Za-z_]+$/)
    }
    let message = ''
    try {
      doc.add({ title: 'x' })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/^threat-analysis\/shop\/findings\.yaml: unparsable \(line \d+/)
    expect(message).not.toContain('CANARY')
    expect(() => doc.toString()).toThrow(FindingsFileError)
  })

  it('blocks every write while any entry is malformed, naming the lines', () => {
    const cases: Array<[string, string]> = [
      [HAND.replace('next_id: 3', 'next_id: zero'), 'next_id'],
      [HAND.replace('version: 1', 'version: 2'), 'version'],
      [HAND.replace('platform_model_id: m-1', 'platform_model_id: ""'), 'platform_model_id'],
      [HAND.replace('  - id: F-002', '  - id: G-2'), 'entry_id'],
      [HAND.replace('  - id: F-002', '  - id: F-001'), 'duplicate_id'],
      [HAND.replace('version: 1', 'version: 1\nextra: true'), 'unknown_key'],
      [HAND.replace(/findings:[\s\S]*$/, 'findings:\n  - just text\n'), 'entry_not_a_map'],
      [HAND.replace(/findings:[\s\S]*$/, 'findings: nope\n'), 'findings'],
      ['- a list\n', 'not_a_map'],
      [`${HAND}---\nversion: 1\n`, 'MULTIPLE_DOCS'],
      [HAND.replace('    status: agreed', '    status: agreed\n    status: open'), 'DUPLICATE_KEY'],
    ]
    for (const [text, expected] of cases) {
      const doc = FindingsDocument.parse(text)
      expect(doc.problems.map((p) => p.code), expected).toContain(expected)
      expect(doc.writable).toBe(false)
      expect(() => doc.update('F-001', { status: 'open' })).toThrow(FindingsFileError)
    }
    expect(problemsOf(HAND.replace('  - id: F-002', '  - id: F-001'))).toContainEqual({ line: 10, code: 'duplicate_id' })
  })

  it('reads the model id even from a file with other problems, so lookup can tell whose it is', () => {
    const doc = FindingsDocument.parse(HAND.replace('next_id: 3', 'next_id: nope'))
    expect(doc.writable).toBe(false)
    expect(doc.platformModelId).toBe('m-1')
    expect(FindingsDocument.parse('{{{').platformModelId).toBeNull()
  })

  it('refuses an oversized file and bytes that are not UTF-8 before parsing', () => {
    expect(problemsOf('#'.repeat(MAX_FILE_BYTES + 1))).toEqual([{ line: 1, code: 'too_large' }])
    expect(FindingsDocument.parse(Buffer.from([0x76, 0x3a, 0x20, 0xff, 0xfe])).problems).toEqual([{ line: 1, code: 'not_utf8' }])
  })

  it('runs a further entry check, by line', () => {
    const doc = FindingsDocument.parse(HAND, { entryCheck: (e) => (e.has('status') && e.get('status') === 'agreed' ? 'closed_key' : null) })
    expect(doc.problems).toEqual([{ line: 10, code: 'closed_key' }])
  })

  it('refuses an update to an id the file does not hold', () => {
    expect(() => FindingsDocument.parse(HAND).update('F-009', { status: 'open' })).toThrow(/changed/)
  })
})
