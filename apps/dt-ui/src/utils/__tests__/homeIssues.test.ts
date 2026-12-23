import { describe, it, expect } from 'vitest'
import { STALE_AFTER_DAYS, summariseIssues, type HomeIssue } from '../homeIssues'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const daysAgo = (n: number): string => new Date(NOW - n * DAY).toISOString()

const issue = (id: string, severity: HomeIssue['severity'], updatedAt = daysAgo(1)): HomeIssue => ({
  id,
  name: `Issue ${id}`,
  severity,
  updatedAt,
})

describe('summariseIssues: severity counts', () => {
  it('counts each severity and the issues without one', () => {
    const { bySeverity } = summariseIssues([
      issue('1', 'critical'),
      issue('2', 'high'),
      issue('3', 'high'),
      issue('4', 'medium'),
      issue('5', null),
    ], { now: NOW })
    expect(bySeverity).toEqual({ critical: 1, high: 2, medium: 1, low: 0, unrated: 1 })
  })

  it('is all zeros for no issues', () => {
    const summary = summariseIssues([], { now: NOW })
    expect(summary.bySeverity).toEqual({ critical: 0, high: 0, medium: 0, low: 0, unrated: 0 })
    expect(summary.top).toEqual([])
    expect(summary.stale).toEqual([])
  })
})

describe('summariseIssues: most severe', () => {
  it('orders by severity, then most recently changed first, those not rated last', () => {
    const { top } = summariseIssues([
      issue('low', 'low', daysAgo(1)),
      issue('unrated', null, daysAgo(0)),
      issue('high-old', 'high', daysAgo(10)),
      issue('critical', 'critical', daysAgo(40)),
      issue('high-new', 'high', daysAgo(2)),
      issue('medium', 'medium', daysAgo(3)),
    ], { now: NOW, topN: 10 })
    expect(top.map(i => i.id)).toEqual(['critical', 'high-new', 'high-old', 'medium', 'low', 'unrated'])
  })

  it('keeps at most topN, with issues not rated filling the slots the rated ones leave', () => {
    const issues = [issue('u1', null), issue('c1', 'critical'), issue('l1', 'low')]
    expect(summariseIssues(issues, { now: NOW, topN: 2 }).top.map(i => i.id)).toEqual(['c1', 'l1'])
    expect(summariseIssues(issues, { now: NOW, topN: 5 }).top.map(i => i.id)).toEqual(['c1', 'l1', 'u1'])
  })

  it('does not reorder the input list', () => {
    const issues = [issue('l1', 'low'), issue('c1', 'critical')]
    summariseIssues(issues, { now: NOW })
    expect(issues.map(i => i.id)).toEqual(['l1', 'c1'])
  })
})

describe('summariseIssues: stale', () => {
  it(`defaults to ${STALE_AFTER_DAYS} days`, () => {
    expect(STALE_AFTER_DAYS).toBe(30)
  })

  it('counts an issue unchanged for longer than the threshold, not one exactly at it', () => {
    const { stale } = summariseIssues([
      issue('at', 'high', daysAgo(30)),
      issue('past', 'high', new Date(NOW - 30 * DAY - 1).toISOString()),
      issue('fresh', 'high', daysAgo(29)),
    ], { now: NOW })
    expect(stale.map(i => i.id)).toEqual(['past'])
  })

  it('lists the oldest first', () => {
    const { stale } = summariseIssues([
      issue('40', 'low', daysAgo(40)),
      issue('90', 'low', daysAgo(90)),
      issue('60', 'low', daysAgo(60)),
    ], { now: NOW })
    expect(stale.map(i => i.id)).toEqual(['90', '60', '40'])
  })
})
