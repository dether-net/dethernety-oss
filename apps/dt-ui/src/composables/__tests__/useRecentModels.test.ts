/**
 * Unit tests for useRecentModels. Mocks useAuthStore (to control user.id) and stubs `localStorage` as a global,
 * since dt-ui's vitest runs in `environment: 'node'`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockAuthStore: { user: { id: string } | undefined } = { user: { id: 'u1' } }

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => mockAuthStore,
}))

import { useRecentModels, MAX_RECENT_MODELS } from '../useRecentModels'

const storage = new Map<string, string>()
const getItem = vi.fn((key: string) => storage.get(key) ?? null)
const setItem = vi.fn((key: string, value: string) => { storage.set(key, value) })
const removeItem = vi.fn((key: string) => { storage.delete(key) })

const stored = (userId = 'u1') => JSON.parse(storage.get(`recentModels:${userId}`) ?? '[]')

beforeEach(() => {
  storage.clear()
  getItem.mockClear()
  setItem.mockClear()
  removeItem.mockClear()
  mockAuthStore.user = { id: 'u1' }
  vi.stubGlobal('localStorage', { getItem, setItem, removeItem })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('useRecentModels: recordOpen', () => {
  it('starts empty', () => {
    expect(useRecentModels().recent.value).toEqual([])
  })

  it('records a model with the time it was opened', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    const { recent, recordOpen } = useRecentModels()
    recordOpen({ id: 'm1', name: 'Payments' })
    expect(recent.value).toEqual([{ id: 'm1', name: 'Payments', openedAt: '2026-12-01T10:00:00.000Z' }])
    expect(stored()).toEqual(recent.value)
  })

  it('keeps the most recent first and moves a re-opened model to the top', () => {
    const { recent, recordOpen } = useRecentModels()
    recordOpen({ id: 'm1', name: 'A' })
    recordOpen({ id: 'm2', name: 'B' })
    recordOpen({ id: 'm1', name: 'A' })
    expect(recent.value.map(m => m.id)).toEqual(['m1', 'm2'])
  })

  it(`keeps at most ${MAX_RECENT_MODELS}`, () => {
    const { recent, recordOpen } = useRecentModels()
    for (let i = 0; i < MAX_RECENT_MODELS + 3; i++) recordOpen({ id: `m${i}`, name: `M${i}` })
    expect(recent.value).toHaveLength(MAX_RECENT_MODELS)
    expect(recent.value[0].id).toBe(`m${MAX_RECENT_MODELS + 2}`)
  })

  it('ignores a model with no id', () => {
    const { recent, recordOpen } = useRecentModels()
    recordOpen({ id: '', name: 'x' })
    recordOpen({ id: null, name: 'x' })
    recordOpen({})
    expect(recent.value).toEqual([])
    expect(setItem).not.toHaveBeenCalled()
  })

  it('stores an empty name when the model has none', () => {
    const { recent, recordOpen } = useRecentModels()
    recordOpen({ id: 'm1' })
    expect(recent.value[0].name).toBe('')
  })

  it('builds on what another instance recorded meanwhile', () => {
    const editor = useRecentModels()
    const other = useRecentModels()
    other.recordOpen({ id: 'm1', name: 'A' })
    editor.recordOpen({ id: 'm2', name: 'B' })
    expect(stored().map((m: { id: string }) => m.id)).toEqual(['m2', 'm1'])
  })
})

describe('useRecentModels: storage', () => {
  it('keeps a separate list per user', () => {
    useRecentModels().recordOpen({ id: 'm1', name: 'A' })
    mockAuthStore.user = { id: 'u2' }
    expect(useRecentModels().recent.value).toEqual([])
    mockAuthStore.user = undefined
    useRecentModels().recordOpen({ id: 'm9', name: 'Z' })
    expect(stored('anonymous').map((m: { id: string }) => m.id)).toEqual(['m9'])
    expect(stored('u1').map((m: { id: string }) => m.id)).toEqual(['m1'])
  })

  it('reads corrupt storage as an empty list', () => {
    storage.set('recentModels:u1', '{not json')
    expect(useRecentModels().recent.value).toEqual([])
    storage.set('recentModels:u1', '{"id":"m1"}')
    expect(useRecentModels().recent.value).toEqual([])
  })

  it('drops malformed entries', () => {
    storage.set('recentModels:u1', JSON.stringify([
      { id: 'm1', name: 'A', openedAt: '2026-12-01T10:00:00Z' },
      { id: '', name: 'B', openedAt: '2026-12-01T10:00:00Z' },
      { id: 'm3', name: 3, openedAt: '2026-12-01T10:00:00Z' },
      null,
    ]))
    expect(useRecentModels().recent.value.map(m => m.id)).toEqual(['m1'])
  })

  it('survives a storage write that throws', () => {
    setItem.mockImplementationOnce(() => { throw new Error('QuotaExceededError') })
    const { recent, recordOpen } = useRecentModels()
    expect(() => recordOpen({ id: 'm1', name: 'A' })).not.toThrow()
    expect(recent.value.map(m => m.id)).toEqual(['m1'])
  })
})

describe('useRecentModels: reconcile', () => {
  const seed = () => {
    const r = useRecentModels()
    r.recordOpen({ id: 'm3', name: 'Three' })
    r.recordOpen({ id: 'm2', name: 'Two' })
    r.recordOpen({ id: 'm1', name: 'One' })
    setItem.mockClear()
    return r
  }

  it('drops models that no longer exist, keeping the order', () => {
    const { recent, reconcile } = seed()
    reconcile([{ id: 'm1', name: 'One' }, { id: 'm3', name: 'Three' }])
    expect(recent.value.map(m => m.id)).toEqual(['m1', 'm3'])
    expect(stored().map((m: { id: string }) => m.id)).toEqual(['m1', 'm3'])
  })

  it('takes the current name of a renamed model and keeps its opened time', () => {
    const { recent, reconcile } = seed()
    const openedAt = recent.value.find(m => m.id === 'm2')?.openedAt
    reconcile([{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two (renamed)' }, { id: 'm3', name: 'Three' }])
    expect(recent.value.find(m => m.id === 'm2')).toEqual({ id: 'm2', name: 'Two (renamed)', openedAt })
  })

  it('writes nothing when nothing changed', () => {
    const { reconcile } = seed()
    reconcile([{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two' }, { id: 'm3', name: 'Three' }, { id: 'm4', name: 'Four' }])
    expect(setItem).not.toHaveBeenCalled()
  })

  it('empties the list when no model exists', () => {
    const { recent, reconcile } = seed()
    reconcile([])
    expect(recent.value).toEqual([])
    expect(stored()).toEqual([])
  })
})
