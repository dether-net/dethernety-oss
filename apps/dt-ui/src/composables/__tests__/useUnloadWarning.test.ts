// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useUnloadWarning } from '../useUnloadWarning'

/** Whether the browser would ask: the event was cancelled. */
const asks = () => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

afterEach(() => vi.restoreAllMocks())

describe('the browser’s question before the page goes', () => {
  it('is not asked once the session is over, so that nobody stays on a page that can save nothing', async () => {
    vi.resetModules()
    const fresh = await import('../useUnloadWarning')
    const scope = effectScope()
    scope.run(() => fresh.useUnloadWarning(() => true))
    expect(asks()).toBe(true)
    fresh.askNoMoreBeforeUnload()
    expect(asks()).toBe(false)
    scope.stop()
  })

  it('is asked only while something is unsaved', () => {
    const unsaved = ref(false)
    const scope = effectScope()
    scope.run(() => useUnloadWarning(() => unsaved.value))
    expect(asks()).toBe(false)
    unsaved.value = true
    expect(asks()).toBe(true)
    unsaved.value = false
    expect(asks()).toBe(false)
    scope.stop()
  })

  it('holds no listener while there is nothing to lose, so the page stays fit for the browser’s Back', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const unsaved = ref(false)
    const scope = effectScope()
    scope.run(() => useUnloadWarning(() => unsaved.value))
    expect(add).not.toHaveBeenCalledWith('beforeunload', expect.anything())
    unsaved.value = true
    expect(add).toHaveBeenCalledWith('beforeunload', expect.any(Function))
    scope.stop()
  })

  it('goes with the view that asked for it, and one view’s end leaves another’s', () => {
    const scopes = [effectScope(), effectScope()]
    scopes.forEach(scope => scope.run(() => useUnloadWarning(() => true)))
    scopes[0].stop()
    expect(asks()).toBe(true)
    scopes[1].stop()
    expect(asks()).toBe(false)
  })
})
