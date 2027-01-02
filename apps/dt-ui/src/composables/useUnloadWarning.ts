import { onScopeDispose, watch } from 'vue'

/** Signed out, this page can save nothing, and a sign-in always loads a new one. */
let signedOut = false
/** The session is over: nothing asks from now on, since staying would keep a page that looks usable and is not. */
export function askNoMoreBeforeUnload(): void {
  signedOut = true
}

/**
 * While `isUnsaved` is true the browser asks before this page is closed, reloaded or sent to another address: what the
 * route guards cannot see, since the router is not asked. The listener is there only meanwhile, because a page that has
 * one is not kept for the browser's Back. The words of the question are the browser's own.
 */
export function useUnloadWarning(isUnsaved: () => boolean): void {
  const ask = (event: BeforeUnloadEvent) => {
    if (signedOut) return
    event.preventDefault()
    // what older browsers look at
    event.returnValue = true
  }
  const stop = () => window.removeEventListener('beforeunload', ask)
  watch(isUnsaved, unsaved => {
    if (unsaved) window.addEventListener('beforeunload', ask)
    else stop()
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(stop)
}
