import { describe, expect, it } from 'vitest'
import { attributeLines, entryLine, isOwnNote, safeExternalUrl, statusLabel, textProblem, timeAgo } from '../issueText'
import { ISSUE_COPY } from '../issueCopy'
import { duplicateTargets } from '../issueDuplicates'
import { ME, OTHER, entry, issue } from './issueFixtures'

const day = (iso: string) => `day ${iso}`

describe('the status', () => {
  it('says why a closed issue is closed', () => {
    const of = (closeReason: 'fixed' | 'wont_do' | 'duplicate') => statusLabel({ status: 'closed', closeReason }).replace(/\u00a0/g, ' ')
    expect([of('fixed'), of('wont_do'), of('duplicate')]).toEqual(['Closed · Fixed', "Closed · Won't do", 'Closed · Duplicate'])
    expect(statusLabel({ status: 'on_hold', closeReason: null })).toBe('On hold')
  })
})

describe('how long ago', () => {
  const now = Date.parse('2026-12-23T12:00:00Z')
  it.each([
    ['2026-12-23T11:59:30Z', 'just now'],
    ['2026-12-23T12:05:00Z', 'just now'],
    ['2026-12-23T11:00:00Z', '1 hour ago'],
    ['2026-12-20T11:00:00Z', '3 days ago'],
    ['2026-10-01T00:00:00Z', '2 months ago'],
    ['not a date', ''],
  ])('reads %s as "%s"', (iso, words) => {
    expect(timeAgo(iso, now)).toBe(words)
  })
})

describe('the class fields', () => {
  it('names each one readably and leaves out those without a value', () => {
    expect(attributeLines({ cveId: 'CVE-1', rootCause: ' ', exploited: false, areas: ['web', 'api'], cvssScore: 0 }).map((l) => [l.label, l.value])).toEqual([
      ['CVE ID', 'CVE-1'],
      ['Exploited', 'No'],
      ['Areas', 'web, api'],
      ['CVSS score', '0'],
    ])
  })

  it('shows a value, alone or in a list, by the name it is given', () => {
    const named = (key: string, value: string) => `${key}:${value}`
    expect(attributeLines({ kind: 'a', areas: ['b', 'c'], exploited: true }, undefined, named).map((l) => l.value)).toEqual(['kind:a', 'areas:b, areas:c', 'Yes'])
  })
})

describe('the external link', () => {
  it('follows http and https only', () => {
    expect(safeExternalUrl('https://tracker.example/1')).toBe('https://tracker.example/1')
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(safeExternalUrl(null)).toBeNull()
  })
})

describe('the log\'s lines', () => {
  it.each([
    [entry(), 'Issue created'],
    [entry({ kind: 'status', from: 'open', to: 'closed', field: 'wont_do' }), "Status: Open → Closed · Won't do"],
    [entry({ kind: 'status', from: 'open', to: 'closed', field: 'duplicate', items: ['Old one'] }), 'Status: Open → Closed · Duplicate. Duplicate of Old one'],
    [entry({ kind: 'changed', field: 'severity', from: null, to: 'high' }), 'Severity: Not rated → High'],
    [entry({ kind: 'changed', field: 'dueDate', from: '2026-12-01', to: null }), 'Due date: day 2026-12-01 → none'],
    [entry({ kind: 'edited', items: ['name', 'attributes'] }), 'Changed: name, class fields'],
    [entry({ kind: 'linked', items: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }), 'Linked a, b, c, d, e and 2 more'],
    [entry({ kind: 'unlinked', items: ['a'] }), 'Unlinked a'],
    [entry({ kind: 'duplicates', items: ['a', 'b'] }), 'Closed as duplicates of this one: a, b'],
    [entry({ kind: 'note', text: 'Ask Ann' }), 'Ask Ann'],
  ])('reads entry %#', (of, line) => {
    expect(entryLine(of, day).replace(/\u00a0/g, ' ')).toBe(line)
  })
})

describe('a message about one issue', () => {
  it('names it, a long name cut at 60 characters', () => {
    expect(ISSUE_COPY.closedWontDo('Alpha')).toBe('"Alpha" closed as won\'t do.')
    expect(ISSUE_COPY.started('x'.repeat(60))).toBe(`"${'x'.repeat(60)}" started.`)
    expect(ISSUE_COPY.held('x'.repeat(61))).toBe(`"${'x'.repeat(59)}…" put on hold.`)
  })
})

describe('whose note it is', () => {
  it('is the user\'s own only for a note they wrote', () => {
    expect(isOwnNote(entry({ kind: 'note', by: ME }), ME)).toBe(true)
    expect(isOwnNote(entry({ kind: 'note', by: OTHER }), ME)).toBe(false)
    expect(isOwnNote(entry({ kind: 'created', by: ME }), ME)).toBe(false)
    expect(isOwnNote(entry({ kind: 'note', by: '' }), null)).toBe(false)
  })
})

describe('a text that cannot be saved', () => {
  it('is too long or holds a control character; line breaks are fine', () => {
    expect(textProblem('a\nb\tc', 10)).toBeNull()
    expect(textProblem('abcdef', 5)).toBe('At most 5 characters.')
    expect(textProblem(`a${String.fromCharCode(7)}`, 5)).toContain('control character')
  })
})

describe('what an issue may be a duplicate of', () => {
  it('is any other issue that can stay: unfinished first, then those sharing a model', () => {
    const elsewhere = [{ id: 'm-9', name: 'Other' }]
    const list = [
      issue({ id: 'self' }),
      issue({ id: 'closed', status: 'closed', closeReason: 'fixed' }),
      issue({ id: 'elsewhere', models: elsewhere }),
      issue({ id: 'same-model' }),
      issue({ id: 'duplicate', status: 'closed', closeReason: 'duplicate' }),
    ]
    expect(duplicateTargets(list[0]!, list, '').map((i) => i.id)).toEqual(['same-model', 'elsewhere', 'closed'])
    expect(duplicateTargets(list[0]!, list, 'other').map((i) => i.id)).toEqual(['elsewhere'])
  })
})
