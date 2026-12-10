/**
 * `unpushed`: the entries the server writes, read back strictly, sorted, and kept within the sidecar's size.
 */
import { describe, expect, it } from 'vitest'
import { baseUnpushed, coversClass, FIELD_CLASSES, fitUnpushed, normaliseUnpushed, UNPUSHED_BUDGET, type UnpushedEntry } from '../unpushed.js'

describe('unpushed', () => {
  it('reads a trusted list strictly: one malformed entry and it counts as untrusted', () => {
    const els = [{ kind: 'component' as const, id: 'c-a' }]
    expect(baseUnpushed(true, [{ element: 'component:c-a', class: 'layout' }, 'model:'], els)).toEqual([{ element: 'component:c-a', class: 'layout' }, 'model:'])
    for (const bad of [[{ element: 'component:../a', class: 'layout' }], [{ element: 'component:c-a', class: 'nope' }], [{ element: 'thing:c-a', removed: true }], 'all']) {
      expect(baseUnpushed(true, bad, els), JSON.stringify(bad)).toEqual(['model:', { element: 'component:c-a', all: true }])
    }
    expect(baseUnpushed(true, undefined, els)).toEqual([])
    expect(baseUnpushed(false, [{ element: 'component:c-a', class: 'layout' }], els)).toEqual(['model:', { element: 'component:c-a', all: true }])
    expect(baseUnpushed(true, [{ element: 'component:c-a', all: true }], els)).toEqual([{ element: 'component:c-a', all: true }])
  })

  it('sorts and deduplicates', () => {
    const e = (c: string): UnpushedEntry => ({ element: 'component:c-a', class: c as 'layout' })
    expect(normaliseUnpushed(['model:', e('layout'), e('layout'), e('attributes')])).toEqual([e('attributes'), e('layout'), 'model:'])
  })

  it('an element\'s all entry stands for its class entries', () => {
    expect(normaliseUnpushed([{ element: 'component:c-a', class: 'layout' }, { element: 'component:c-a', all: true }, { element: 'component:c-b', class: 'layout' }])).toEqual([
      { element: 'component:c-a', all: true },
      { element: 'component:c-b', class: 'layout' },
    ])
  })

  it('past its share of the sidecar, gives each element one all entry, never fewer classes, keeping removals and the model\'s own', () => {
    const many: UnpushedEntry[] = ['model:']
    for (let i = 0; i < 5000; i++) for (const c of FIELD_CLASSES) many.push({ element: `component:c-${'x'.repeat(30)}-${i}`, class: c })
    many.push({ element: 'component:c-attr', class: 'attributes' })
    many.push({ element: 'flow:f-1', removed: true })
    const fit = fitUnpushed(many)
    expect(Buffer.byteLength(JSON.stringify(fit, null, 2))).toBeLessThanOrEqual(UNPUSHED_BUDGET)
    expect(fit).toContain('model:')
    expect(fit).toContainEqual({ element: 'flow:f-1', removed: true })
    // The under-push case: a local attribute change named only by its class entry is still covered after the fit,
    // so a re-apply after a refused save writes it again.
    expect(coversClass(many, 'component:c-attr', 'attributes')).toBe(true)
    expect(coversClass(fit, 'component:c-attr', 'attributes')).toBe(true)
    for (const c of FIELD_CLASSES) expect(coversClass(fit, `component:c-${'x'.repeat(30)}-7`, c), c).toBe(true)
  })

  it('the untrusted fallback keeps the removals already listed', () => {
    const base = baseUnpushed(false, [{ element: 'flow:f-gone', removed: true }, { element: 'component:c-a', class: 'layout' }], [{ kind: 'component', id: 'c-a' }])
    expect(base).toContainEqual({ element: 'flow:f-gone', removed: true })
  })

  it('an untrusted list covers every class of every element', () => {
    const base = baseUnpushed(false, 'all', [{ kind: 'component', id: 'c-a' }])
    for (const c of FIELD_CLASSES) expect(coversClass(base, 'component:c-a', c), c).toBe(true)
  })
})
