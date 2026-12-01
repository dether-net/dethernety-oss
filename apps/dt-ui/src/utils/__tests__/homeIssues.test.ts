import { describe, it, expect } from 'vitest'
import { lastChangedAt, summariseOpenIssues, STALE_AFTER_DAYS, type HomeIssue } from '../homeIssues'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const daysAgo = (n: number): string => new Date(NOW - n * DAY).toISOString()

const issue = (id: string, severity: string | null, updatedAt?: string | null, createdAt?: string | null): HomeIssue => ({
  id,
  name: `Issue ${id}`,
  updatedAt,
  createdAt,
  syncedAttributes: { attributes: severity === null ? {} : { severity } },
})

describe('lastChangedAt', () => {
  it('uses updatedAt when it parses', () => {
    expect(lastChangedAt(issue('a', null, daysAgo(1), daysAgo(9)))).toBe(NOW - DAY)
  })

  it('falls back to createdAt when updatedAt is empty', () => {
    expect(lastChangedAt(issue('a', null, '', daysAgo(9)))).toBe(NOW - 9 * DAY)
  })

  it('falls back to createdAt when updatedAt does not parse', () => {
    expect(lastChangedAt(issue('a', null, 'not a date', daysAgo(9)))).toBe(NOW - 9 * DAY)
  })

  it('is null when neither timestamp is usable', () => {
    expect(lastChangedAt(issue('a', null, null, undefined))).toBeNull()
    expect(lastChangedAt(issue('a', null, 'x', 'y'))).toBeNull()
  })
})

describe('summariseOpenIssues: severity counts', () => {
  it('counts each severity and the unrated issues', () => {
    const { bySeverity } = summariseOpenIssues([
      issue('1', 'critical'),
      issue('2', 'HIGH'),
      issue('3', 'high'),
      issue('4', 'medium'),
      issue('5', null),
      issue('6', 'bogus'),
    ], { now: NOW })
    expect(bySeverity).toEqual({ critical: 1, high: 2, medium: 1, low: 0, unrated: 2 })
  })

  it('is all zeros for no issues', () => {
    const summary = summariseOpenIssues([], { now: NOW })
    expect(summary.bySeverity).toEqual({ critical: 0, high: 0, medium: 0, low: 0, unrated: 0 })
    expect(summary.top).toEqual([])
    expect(summary.stale).toEqual([])
  })
})

describe('summariseOpenIssues: most severe', () => {
  it('orders by severity, then most recently changed first, unrated last', () => {
    const { top } = summariseOpenIssues([
      issue('low', 'low', daysAgo(1)),
      issue('unrated', null, daysAgo(0)),
      issue('high-old', 'high', daysAgo(10)),
      issue('critical', 'critical', daysAgo(40)),
      issue('high-new', 'high', daysAgo(2)),
      issue('medium', 'medium', daysAgo(3)),
    ], { now: NOW, topN: 10 })
    expect(top.map(i => i.id)).toEqual(['critical', 'high-new', 'high-old', 'medium', 'low', 'unrated'])
  })

  it('places an issue with no timestamp after the dated ones of its level', () => {
    const { top } = summariseOpenIssues([
      issue('undated', 'high'),
      issue('dated', 'high', daysAgo(5)),
    ], { now: NOW })
    expect(top.map(i => i.id)).toEqual(['dated', 'undated'])
  })

  it('keeps at most topN, with unrated issues filling slots the rated ones leave', () => {
    const issues = [issue('u1', null, daysAgo(1)), issue('c1', 'critical'), issue('l1', 'low')]
    expect(summariseOpenIssues(issues, { now: NOW, topN: 2 }).top.map(i => i.id)).toEqual(['c1', 'l1'])
    expect(summariseOpenIssues(issues, { now: NOW, topN: 5 }).top.map(i => i.id)).toEqual(['c1', 'l1', 'u1'])
  })

  it('does not reorder the input list', () => {
    const issues = [issue('l1', 'low'), issue('c1', 'critical')]
    summariseOpenIssues(issues, { now: NOW })
    expect(issues.map(i => i.id)).toEqual(['l1', 'c1'])
  })
})

describe('summariseOpenIssues: stale', () => {
  it(`defaults to ${STALE_AFTER_DAYS} days`, () => {
    expect(STALE_AFTER_DAYS).toBe(30)
  })

  it('counts an issue unchanged for longer than the threshold, not one exactly at it', () => {
    const { stale } = summariseOpenIssues([
      issue('at', 'high', daysAgo(30)),
      issue('past', 'high', new Date(NOW - 30 * DAY - 1).toISOString()),
      issue('fresh', 'high', daysAgo(29)),
    ], { now: NOW })
    expect(stale.map(i => i.id)).toEqual(['past'])
  })

  it('uses createdAt when updatedAt is empty', () => {
    const { stale } = summariseOpenIssues([issue('a', null, '', daysAgo(45))], { now: NOW })
    expect(stale.map(i => i.id)).toEqual(['a'])
  })

  it('never counts an issue with no usable timestamp', () => {
    const { stale } = summariseOpenIssues([issue('a', null), issue('b', null, 'x', 'y')], { now: NOW })
    expect(stale).toEqual([])
  })

  it('lists the oldest first', () => {
    const { stale } = summariseOpenIssues([
      issue('40', 'low', daysAgo(40)),
      issue('90', 'low', daysAgo(90)),
      issue('60', 'low', daysAgo(60)),
    ], { now: NOW })
    expect(stale.map(i => i.id)).toEqual(['90', '60', '40'])
  })
})
