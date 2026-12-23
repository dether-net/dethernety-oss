import { describe, expect, it } from 'vitest'
import type { IssueLinkTarget } from '@dethernety/dt-core'
import { issue, link } from './issueFixtures'
import {
  buildIssueChanges,
  buildIssueInput,
  chooseTarget,
  emptyIssueForm,
  existingText,
  formFromIssue,
  issueFormErrors,
  mergeIssueForm,
  orderIssuesToAddTo,
  subjectName,
  tooMuchText,
  unfinishedOn,
  type IssueSubject,
} from '../issueForm'

const subject: IssueSubject = { finding: { id: 'x-1', name: 'weak_tls' }, element: { id: 'c-1', name: 'Web server' }, modelId: 'm-1' }
const target = (id: string) => ({ id }) as IssueLinkTarget

describe('what an issue is raised on', () => {
  it('names it "<finding> on <element>", and not at all from an element', () => {
    expect(subjectName(subject)).toBe('Weak tls on Web server')
    expect(subjectName({ ...subject, element: null })).toBe('Weak tls')
    expect(subjectName({ ...subject, finding: null })).toBe('')
    expect(subjectName({ ...subject, finding: { id: 'x', name: 'a'.repeat(900) } }).length).toBeLessThanOrEqual(200)
  })

  it('names it for its topic when it is raised on no finding', () => {
    const about = { ...subject, finding: null, topic: 'tls_min_version' }
    expect(subjectName(about)).toBe('Tls min version on Web server')
    expect(subjectName({ ...about, element: { id: 'c-1', name: '' } })).toBe('Tls min version')
  })

  it('links the finding, else its element, else nothing', () => {
    expect(chooseTarget(subject, [target('c-1'), target('x-1')])!.id).toBe('x-1')
    expect(chooseTarget(subject, [target('c-1')])!.id).toBe('c-1')
    expect(chooseTarget(subject, [])).toBeNull()
  })

  it('may be added to unfinished issues: on its element, then of its model, then the rest', () => {
    const none = { links: [], models: [] }
    const issues = [
      issue({ id: 'rest', ...none }),
      issue({ id: 'model', links: [] }),
      issue({ id: 'same', links: [link({ targetId: 'x-9' })], updatedAt: '2026-12-01T00:00:00.000Z' }),
      issue({ id: 'direct', links: [link({ targetId: 'c-1', parentId: null })], updatedAt: '2026-12-02T00:00:00.000Z' }),
      issue({ id: 'closed', status: 'closed', links: [link()] }),
    ]
    expect(orderIssuesToAddTo(issues, subject).map((o) => o.issue.id)).toEqual(['direct', 'same', 'model', 'rest'])
    expect(unfinishedOn(issues, subject).map((i) => i.id)).toEqual(['same', 'direct'])
  })

  it('says where the unfinished issues are: on the exposure\'s element, or on the model for a finding on it', () => {
    expect(existingText([issue({ links: [link()] })], subject)).toBe("1 unfinished issue already on this exposure's element")
    const onModel: IssueSubject = { ...subject, element: { id: 'm-1', name: 'Shop' }, place: 'model' }
    const linked = link({ kind: 'model', targetId: 'm-1', parentKind: null, parentId: null, parentName: null })
    expect(existingText([issue({ links: [linked] })], onModel)).toBe('1 unfinished issue already on this model')
  })
})

describe('the rules of the fields', () => {
  it.each(['http://a.example/x', 'HTTPS://a.example'])('takes the address %s', (externalUrl) => {
    expect(issueFormErrors(emptyIssueForm({ externalUrl }))).toEqual({})
  })
  it.each(['a.example', 'javascript:alert(1)', 'https://me:pw@a.example', 'https://a.example/a b', 'https://'])('refuses the address %s', (externalUrl) => {
    expect(issueFormErrors(emptyIssueForm({ externalUrl })).externalUrl).toBeDefined()
  })
  it('refuses a date that is none, too much text and hidden characters, and does not judge a missing name', () => {
    expect(issueFormErrors(emptyIssueForm())).toEqual({})
    const errors = issueFormErrors(emptyIssueForm({ dueDate: '2026-02-31', name: 'a'.repeat(900), owner: `a${String.fromCodePoint(0)}` }))
    expect(Object.keys(errors).sort()).toEqual(['dueDate', 'name', 'owner'])
    expect(tooMuchText({ a: 'x'.repeat(8000) })).toBe(true)
    expect(tooMuchText({ a: 'x' })).toBe(false)
  })
})

describe('what a save sends', () => {
  it('creates with the fields that are set, and the values of the chosen class only', () => {
    const form = emptyIssueForm({ classId: 'cl', name: ' Fix it ', attributes: { mine: 'a', other: 'b', blank: '' } })
    expect(buildIssueInput(form, ['mine', 'blank'], ['x-1'])).toEqual({ classId: 'cl', name: 'Fix it', attributes: { mine: 'a' }, targetIds: ['x-1'] })
    expect(buildIssueInput(emptyIssueForm({ classId: 'cl', name: 'A' }), [], [])).toEqual({ classId: 'cl', name: 'A' })
  })

  it('updates with the changed fields only, null clearing one', () => {
    const before = issue({ owner: 'Ann', severity: 'low', attributes: { a: '1', b: '2' } })
    expect(buildIssueChanges(formFromIssue(before), before)).toEqual({})
    const form = { ...formFromIssue(before), owner: ' ', severity: null, attributes: { a: '1', b: '' } }
    expect(buildIssueChanges(form, before)).toEqual({ owner: null, severity: null, attributes: { a: '1' } })
    expect(buildIssueChanges({ ...formFromIssue(before), attributes: {} }, before)).toEqual({ attributes: null })
  })

  it('takes white space stored at the end of a text for no change', () => {
    const before = issue({ name: 'Patch it ', description: 'Two lines\n', owner: ' ', externalUrl: 'https://a.example ' })
    expect(buildIssueChanges(formFromIssue(before), before)).toEqual({})
    expect(buildIssueChanges({ ...formFromIssue(before), name: 'Patch this' }, before)).toEqual({ name: 'Patch this' })
  })
})

describe('carrying a form over to a newer version', () => {
  const base = issue({ owner: 'Ann', description: 'Old', attributes: { a: '1', b: '1', c: '1' } })
  const label = (key: string) => key.toUpperCase()

  it("keeps this user's changes, takes the others', and names what both changed", () => {
    const form = { ...formFromIssue(base), owner: 'Bob', severity: 'high' as const, attributes: { a: '2', b: '1', c: '' } }
    const fresh = issue({ rev: 2, owner: 'Cid', description: 'New', attributes: { a: '3', b: '9', c: '1' } })
    const merged = mergeIssueForm(form, base, fresh, label)
    expect(merged.form).toMatchObject({ owner: 'Bob', severity: 'high', description: 'New', attributes: { a: '2', b: '9' } })
    expect(merged.form.attributes).not.toHaveProperty('c')
    expect(merged.conflicts).toEqual(['Owner', 'A'])
  })

  it('names nothing when both made the same change', () => {
    const merged = mergeIssueForm({ ...formFromIssue(base), owner: 'Bob' }, base, issue({ ...base, owner: 'Bob' }), label)
    expect(merged.conflicts).toEqual([])
  })
})
