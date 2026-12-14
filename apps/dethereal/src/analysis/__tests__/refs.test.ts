import { afterEach, describe, expect, it } from 'vitest'
import { MAX_REFS, clearResults, lookupResult, storeResult, type HeldResult } from '../refs.js'

const held = (over: Partial<HeldResult> = {}): HeldResult => ({
  tool: 'analysis_graph',
  action: 'routes',
  move: 'routes',
  params: { origins: { kind: 'external' }, targets: { kind: 'jewels' } },
  result: { routes: [] },
  fingerprint: 'rg1:0123456789abcdef',
  contract: 1,
  moduleVersion: '0.1.0',
  ...over,
})

afterEach(() => clearResults())

describe('the result-ref store', () => {
  it('stores a result and returns it by its ref, for the same model', () => {
    const ref = storeResult('m-1', held())
    expect(ref).toMatch(/^r-[0-9a-f]{16}$/)
    expect(lookupResult('m-1', ref)).toEqual({ ok: true, held: held() })
  })

  it('holds a result no graph call computed, with no fingerprint, contract or module version', () => {
    const local = held({ tool: 'analysis_dossier', action: 'hop', move: '6', fingerprint: null, contract: null, moduleVersion: null })
    const ref = storeResult('m-1', local)
    expect(lookupResult('m-1', ref, { tool: 'analysis_dossier', actions: ['hop'] })).toEqual({ ok: true, held: local })
  })

  it('gives every stored result its own ref', () => {
    const refs = new Set(Array.from({ length: 20 }, () => storeResult('m-1', held())))
    expect(refs.size).toBe(20)
  })

  it('refuses a ref of another model as unknown', () => {
    const ref = storeResult('m-1', held())
    expect(lookupResult('m-2', ref)).toEqual({ ok: false, error: 'result_ref_unknown' })
  })

  it('refuses a ref it never issued as unknown', () => {
    storeResult('m-1', held())
    for (const ref of ['r-0000000000000000', 'nonsense', '', 'r-' + 'f'.repeat(16)]) {
      expect(lookupResult('m-1', ref), ref).toEqual({ ok: false, error: 'result_ref_unknown' })
    }
  })

  it('holds at most MAX_REFS per model, dropping the oldest first', () => {
    expect(MAX_REFS).toBe(50)
    const refs = Array.from({ length: MAX_REFS + 1 }, (_, i) => storeResult('m-1', held({ params: { i } })))
    expect(lookupResult('m-1', refs[0]!)).toEqual({ ok: false, error: 'result_ref_unknown' })
    expect(lookupResult('m-1', refs[1]!).ok).toBe(true)
    expect(lookupResult('m-1', refs[MAX_REFS]!)).toEqual({ ok: true, held: held({ params: { i: MAX_REFS } }) })
    // Another model's refs are counted on their own.
    const other = storeResult('m-2', held())
    expect(lookupResult('m-2', other).ok).toBe(true)
    expect(lookupResult('m-1', refs[1]!).ok).toBe(true)
  })

  it('refuses a ref of the wrong tool or action, when the caller names what it expects', () => {
    const route = storeResult('m-1', held())
    const dossier = storeResult('m-1', held({ tool: 'analysis_dossier', action: 'hop', move: 'hop' }))
    expect(lookupResult('m-1', route, { tool: 'analysis_graph', actions: ['routes', 'chokepoints'] }).ok).toBe(true)
    expect(lookupResult('m-1', route, { tool: 'analysis_graph', actions: ['reach'] })).toEqual({ ok: false, error: 'result_ref_wrong_kind' })
    expect(lookupResult('m-1', dossier, { tool: 'analysis_graph' })).toEqual({ ok: false, error: 'result_ref_wrong_kind' })
    expect(lookupResult('m-1', dossier, { tool: 'analysis_dossier' }).ok).toBe(true)
  })

  it('keeps what it was given out of the caller\'s reach: a later change to the object does not change the held result', () => {
    const value = held()
    const ref = storeResult('m-1', value)
    ;(value.result as { routes: unknown[] }).routes.push('tampered')
    const found = lookupResult('m-1', ref)
    expect(found.ok && (found.held.result as { routes: unknown[] }).routes).toEqual([])
  })

  it('forgets every ref when the process state is cleared, as a restart does', () => {
    const ref = storeResult('m-1', held())
    clearResults()
    expect(lookupResult('m-1', ref)).toEqual({ ok: false, error: 'result_ref_unknown' })
  })
})
