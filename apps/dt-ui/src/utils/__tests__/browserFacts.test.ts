import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IssueRecord } from '@dethernety/dt-core'
import {
  controlFacts,
  deleteFolderMessage,
  folderFacts,
  issueCountsByModel,
  modelFacts,
  openRisksByModel,
} from '../browserFacts'

const issue = (status: string, severity: string | null, ...models: (string | null)[]) =>
  ({ status, severity, models: models.map(id => ({ id, name: id ?? 'gone' })) }) as unknown as IssueRecord
const texts = (facts: { text: string }[]) => facts.map(f => f.text)

describe('issueCountsByModel', () => {
  it('counts unfinished issues on each of their models, with the worst severity of critical and high', () => {
    const counts = issueCountsByModel([
      issue('open', 'high', 'a'),
      issue('in_progress', 'critical', 'a', 'b'),
      issue('on_hold', 'critical', 'a'),
      issue('closed', 'critical', 'c'),
      issue('open', 'medium', 'd'),
      issue('open', null, 'd', null),
    ])
    expect(counts.get('a')).toEqual({ unfinished: 3, worst: { severity: 'critical', count: 2 } })
    expect(counts.get('b')).toEqual({ unfinished: 1, worst: { severity: 'critical', count: 1 } })
    expect(counts.get('d')).toEqual({ unfinished: 2, worst: null })
    expect([...counts.keys()]).toEqual(['a', 'b', 'd'])
  })
})

describe('openRisksByModel', () => {
  it('leaves closed risks out', () => {
    expect([...openRisksByModel([
      { modelId: 'a', status: 'open' }, { modelId: 'a', status: 'closed' }, { modelId: 'b', status: 'closed' },
    ])]).toEqual([['a', 1]])
  })
})

describe('modelFacts', () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-01-02T12:00:00Z') }) })
  afterEach(() => { vi.useRealTimers() })

  it('gives issues, risks and the last opening, in that order, and says in full what is counted', () => {
    const facts = modelFacts({
      issues: { unfinished: 7, worst: { severity: 'critical', count: 2 } },
      risks: 1,
      openedAt: '2026-01-02T02:00:00Z',
    })
    expect(texts(facts)).toEqual(['7 issues', '1 risk', 'opened 10h ago'])
    expect(facts[0].worst).toEqual({ severity: 'critical', text: '2 critical' })
    expect(facts.map(f => f.hint)).toEqual([
      '7 unfinished issues (2 critical)', '1 open risk', 'opened 10h ago by you, in this browser',
    ])
  })

  it('says nothing about issues and risks when there are none or they are not known', () => {
    expect(modelFacts({})).toEqual([])
    expect(modelFacts({ risks: 0 })).toEqual([])
  })
})

describe('folderFacts and controlFacts', () => {
  it('names only what a folder holds', () => {
    expect(texts(folderFacts({ folders: 0, models: 1, controls: 2 }))).toEqual(['1 model', '2 controls'])
    expect(texts(folderFacts({ folders: 0, models: 0, controls: 0 }))).toEqual(['Empty'])
  })

  it('names one class, and counts several with their names in the hint', () => {
    expect(texts(controlFacts([]))).toEqual(['No class'])
    expect(texts(controlFacts(['WAF']))).toEqual(['WAF'])
    expect(controlFacts(['WAF', 'IDS'])[0]).toMatchObject({ text: '2 classes', hint: 'WAF, IDS' })
  })
})

describe('deleteFolderMessage', () => {
  it.each([
    [{ models: 4, controls: 2 }, 'Delete the folder "Pay"? Its 4 models and 2 controls move to Home. They are not deleted.'],
    [{ models: 0, controls: 1 }, 'Delete the folder "Pay"? Its 1 control moves to Home. It is not deleted.'],
    [{ models: 0, controls: 0 }, 'Delete the folder "Pay"? It is empty.'],
    [null, 'Delete the folder "Pay"? Any models and controls in it move to Home. They are not deleted.'],
  ])('says what happens to the content: %o', (content, message) => {
    expect(deleteFolderMessage('Pay', content)).toBe(message)
  })
})
