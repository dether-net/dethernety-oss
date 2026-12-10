import { describe, expect, it } from 'vitest'
import { checkedOutput, outputRefusal } from '../output.js'
import { elementCount, readClasses, readModels } from '../plan-timing.js'
import { budgetOf, linearFit, percentile, summary } from '../stats.js'

const run = { sequential_ms: 4200, concurrent_ms: 1900, failures: 0, per_class: [{ class_id: 'c-1', class_type: 'component', class_ms: 120, rules_ms: 300, rules: 12, class_failed: 0, failed: 0 }] }
const good = {
  kind: 'plan-timing', version: 1, started_at: '2026-12-03T09:00:00.000Z', regime_before: 'kg_present', regime_after: 'kg_present',
  plan: { A3: { classes: 13, sequential: summary([4200]), concurrent: summary([1900]), runs: [run] } },
  verdict: { plan_p90_ms: 1900, under_5s: true, decided_by: 'A3', failures: 0, valid: true },
  logs_suppressed: 3,
  export: { sizes: [{ label: 'small', model_id: 'M-1', elements: 62, summary: summary([900, 1100]), runs_ms: [900, 1100] }], fit: { a: 300, b: 12.5 }, budget: { a_ms: 375, per_element_ms: 15.63, margin: 0.25 } },
}

describe('what the timing may write', () => {
  it('takes timings, ids, counts and the regime', () => {
    expect(outputRefusal(good)).toBeNull()
    expect(() => checkedOutput(good)).not.toThrow()
  })

  it('refuses a rule, a guide, a name or anything token-shaped, wherever it is, without echoing it', () => {
    const planted: Array<[string, unknown]> = [
      ['a rule\'s text in a new key', { ...good, rule: 'Unauthenticated admin endpoint reachable from the internet' }],
      ['a name in place of an id', { ...good, export: { ...good.export, sizes: [{ ...good.export.sizes[0], model_id: 'Customer Database (prod)' }] } }],
      ['a token in place of an id', { ...good, plan: { A3: { ...good.plan.A3, runs: [{ ...run, per_class: [{ ...run.per_class[0], class_id: ['ey', 'JhbGciOiJSUzI1NiJ9', '.ey', 'JzdWIiOiJ4In0', '.sig'].join('') }] }] } } }],
      ['a string in a number\'s place', { ...good, verdict: { ...good.verdict, plan_p90_ms: '1900 ms, rules: admin_open' } }],
      ['a free regime', { ...good, regime_before: 'kg_present: 412 rules incl. admin_open' }],
      ['a string in a list of numbers', { ...good, export: { ...good.export, sizes: [{ ...good.export.sizes[0], runs_ms: [900, 'x'] }] } }],
      ['a prototype key', JSON.parse('{"kind":"plan-timing","__proto__":{"rule":"x"}}')],
      ['a new key nested under an allowed one', { ...good, plan: { A3: { ...good.plan.A3, rule_text: 'admin open' } } }],
      ['a negative number', { ...good, export: { ...good.export, fit: { a: -33, b: 16 } } }],
    ]
    for (const [what, v] of planted) {
      expect(outputRefusal(v), what).not.toBeNull()
      let message = ''
      try {
        checkedOutput(v)
      } catch (err) {
        message = (err as Error).message
      }
      expect(message, what).toMatch(/^timing output refused at /)
      expect(message, what).not.toMatch(/admin|Customer|eyJ|412/)
    }
  })
})

describe('the statistics', () => {
  it('takes percentiles by nearest rank', () => {
    const ten = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
    expect(percentile(ten, 50)).toBe(50)
    expect(percentile(ten, 90)).toBe(90)
    expect(percentile([5], 90)).toBe(5)
    expect(percentile([], 90)).toBe(0)
    expect(summary([3, 1, 2])).toEqual({ n: 3, p50_ms: 2, p90_ms: 3, max_ms: 3 })
  })

  it('fits a line through two or three sizes, never one that shrinks with size', () => {
    // Two sizes, or sizes too close to tell a slope from noise: flat at the slowest.
    expect(linearFit([{ x: 62, y: 1000 }, { x: 68, y: 1100 }])).toEqual({ a: 1100, b: 0 })
    expect(linearFit([{ x: 60, y: 1000 }, { x: 500, y: 5400 }])).toEqual({ a: 5400, b: 0 })
    expect(linearFit([{ x: 62, y: 1000 }, { x: 68, y: 1100 }, { x: 100, y: 1300 }])).toEqual({ a: 1300, b: 0 })
    expect(linearFit([{ x: 62, y: 1200 }, { x: 62, y: 1400 }])).toEqual({ a: 1400, b: 0 })
    expect(linearFit([{ x: 62, y: 1200 }])).toEqual({ a: 1200, b: 0 })
    // Three sizes far apart: the line.
    const three = linearFit([{ x: 62, y: 1000 }, { x: 68, y: 1060 }, { x: 500, y: 5400 }])
    expect(three.b).toBeGreaterThan(9)
    expect(three.a).toBeGreaterThanOrEqual(0)
    // A line that would start below zero is fitted through the origin: never a negative start.
    const steep = linearFit([{ x: 50, y: 100 }, { x: 60, y: 400 }, { x: 500, y: 9000 }])
    expect(steep.a).toBe(0)
    expect(steep.b).toBeGreaterThan(0)
    // A falling line is read as flat.
    expect(linearFit([{ x: 50, y: 3000 }, { x: 200, y: 2000 }, { x: 500, y: 1000 }])).toEqual({ a: 3000, b: 0 })
    expect(budgetOf({ a: 400, b: 10 }, 0.25)).toEqual({ a_ms: 500, per_element_ms: 12.5 })
  })
})

describe('the inputs', () => {
  it('reads two models\' classes, each with an id and a known type', () => {
    const ok = JSON.stringify({ A3: [{ id: 'c-1', type: 'component' }], A5: [{ id: 'c-2', type: 'dataflow' }] })
    expect(readClasses(ok).A5).toEqual([{ id: 'c-2', type: 'dataflow' }])
    expect(() => readClasses(JSON.stringify({ A3: [{ id: 'c 1', type: 'component' }], A5: [{ id: 'c-2', type: 'data' }] }))).toThrow()
    expect(() => readClasses(JSON.stringify({ A3: [{ id: 'c-1', type: 'control' }], A5: [{ id: 'c-2', type: 'data' }] }))).toThrow()
    expect(() => readClasses(JSON.stringify({ A3: [] , A5: [{ id: 'c-2', type: 'data' }] }))).toThrow()
  })

  it('counts elements, not the model itself', () => {
    expect(elementCount({ '@model': {}, 'c-1': {}, 'f-1': {} })).toBe(2)
  })

  it('takes two or three export sizes', () => {
    expect(readModels(JSON.stringify({ small: 'M-1', a5: 'M-2' }))).toHaveLength(2)
    expect(readModels(JSON.stringify({ small: 'M-1', a5: 'M-2', large: 'M-3' }))).toHaveLength(3)
    expect(() => readModels(JSON.stringify({ small: 'M-1' }))).toThrow()
    expect(() => readModels(JSON.stringify({ Small: 'M-1', a5: 'M-2' }))).toThrow()
    expect(() => readModels(JSON.stringify({ small: 'my model', a5: 'M-2' }))).toThrow()
  })
})
