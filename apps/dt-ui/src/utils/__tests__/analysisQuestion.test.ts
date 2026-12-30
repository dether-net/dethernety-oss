import { describe, expect, it } from 'vitest'
import type { AnalysisStatus } from '@dethernety/dt-core'
import { asksInWorkspace, questionOf } from '../analysisQuestion'

const paused = (...values: unknown[]) => ({
  status: 'interrupted',
  interrupts: { default: values.map((value, i) => ({ id: `i-${i}`, value })) },
}) as unknown as AnalysisStatus

const SCOPE = { question: 'Which ones?', answer_type: 'multiple', options: ['DMZ', 'Office'] }

describe('questionOf', () => {
  it('reads a question sent as an object or as JSON', () => {
    const read = { text: 'Which ones?', answer: 'multiple', options: ['DMZ', 'Office'] }
    expect(questionOf(paused(SCOPE))).toMatchObject(read)
    expect(questionOf(paused(JSON.stringify(SCOPE)))).toMatchObject(read)
  })

  it('takes the first of several', () => {
    expect(questionOf(paused(SCOPE, { question: 'And then?', answer_type: 'text' }))?.text).toBe('Which ones?')
  })

  it('shows plain words as a question to answer in words', () => {
    expect(questionOf(paused('Go on?'))).toMatchObject({ text: 'Go on?', answer: 'text' })
    expect(questionOf(paused('42'))).toMatchObject({ text: '42', answer: 'text' })
  })

  it('asks for words when there is nothing to choose from, or an answer type it does not know', () => {
    expect(questionOf(paused({ question: 'Which?', answer_type: 'single' }))?.answer).toBe('text')
    expect(questionOf(paused({ question: 'Which?', answer_type: 'single', options: [] }))?.answer).toBe('text')
    expect(questionOf(paused({ question: 'When?', answer_type: 'date', options: ['Now'] }))?.answer).toBe('text')
  })

  it('keeps its key while the question is the same, and changes it with the question', () => {
    const key = (value: unknown) => questionOf(paused(value))!.key
    expect(key({ ...SCOPE })).toBe(key({ ...SCOPE }))
    expect(key({ ...SCOPE, question: 'Which others?' })).not.toBe(key(SCOPE))
  })

  it('is null when nothing is asked', () => {
    expect(questionOf(null)).toBeNull()
    expect(questionOf(paused())).toBeNull()
    expect(questionOf({ status: 'interrupted', interrupts: null } as unknown as AnalysisStatus)).toBeNull()
    expect(questionOf({ ...paused(SCOPE), status: 'busy' })).toBeNull()
  })

  it('leaves a question with a type to the workspace of the module', () => {
    const review = paused({ type: 'scope_review', question: 'Is this right?' })
    expect(asksInWorkspace(review)).toBe(true)
    expect(questionOf(review)).toBeNull()
    expect(asksInWorkspace(paused(SCOPE))).toBe(false)
  })
})
