// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { useToday } from '../useToday'

afterEach(() => vi.useRealTimers())

describe('useToday', () => {
  it('brings the day up to date when the page is looked at again, until it is left', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 23) })
    const w = mount({ setup: () => ({ today: useToday() }), template: '<p>{{ today }}</p>' })
    expect(w.text()).toBe('2026-12-23')
    vi.setSystemTime(new Date(2026, 11, 24, 8))
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(w.text()).toBe('2026-12-24')
    const removed = vi.spyOn(document, 'removeEventListener')
    w.unmount()
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })
})
