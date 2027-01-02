import { inject, onBeforeUnmount, onUnmounted, provide, type InjectionKey, type Ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRouter, type RouteLocationNormalized, type Router } from 'vue-router'
import { useUnloadWarning } from '@/composables/useUnloadWarning'
import type { BackLink } from '@/utils/editorLink'

/** The page before this one in the browser's history, as the router recorded it, without its hash. */
const previousPath = (router: Router): string | null => {
  const back = (router.options.history.state as { back?: unknown } | undefined)?.back
  return typeof back === 'string' ? back.split('#')[0] : null
}

/**
 * Goes the way back a link gave: back through history when the page before is that page, so it comes back as the
 * person left it, else to the route found. After a reload, going back may load the page anew; every Back that holds
 * edits has asked first.
 */
export function leaveTo(router: Router, back: BackLink): void {
  if (previousPath(router) === back.path) router.back()
  else void router.push(back.to)
}

/**
 * A link view's answer to a leave: true when it stops the leave, holding unsaved edits (it has then started its own
 * prompt) or saving.
 */
type LinkLeaveCheck = (to: RouteLocationNormalized) => boolean

interface LinkLeaveRegistry {
  add: (check: LinkLeaveCheck) => () => void
  /** Goes on with a leave that was stopped, once the view's prompt allows it. */
  proceed: (to: RouteLocationNormalized) => void
}

const REGISTRY: InjectionKey<LinkLeaveRegistry> = Symbol('linkLeave')

/**
 * The editor's one route guard. It asks every open link view before a leave, or before the model in the query
 * changes. `onLeave` (which clears the editor's model) runs only once the leave has happened: a guard that runs after
 * this one, such as an overlay's own Back handling, can still cancel it, and the model must then stay.
 */
export function useLinkLeaveGuard(onLeave: () => void): void {
  const router = useRouter()
  const checks = new Set<LinkLeaveCheck>()
  const blocked = (to: RouteLocationNormalized): boolean => [...checks].some(check => check(to))
  // The leave the guard let through, until the navigation ends: a navigation that throws never reaches afterEach, so
  // the record is matched against the target and cleared on every navigation and on an error.
  let leavingTo: string | null = null

  provide(REGISTRY, {
    add: check => {
      checks.add(check)
      return () => { checks.delete(check) }
    },
    // The stopped leave is not pushed as it was: a Back goes back, so the history stays as the person left it.
    proceed: to => {
      const back = (router.options.history.state as { back?: unknown } | undefined)?.back
      if (back === to.fullPath) router.back()
      else void router.push(to.fullPath)
    },
  })

  onBeforeRouteLeave(to => {
    if (blocked(to)) return false
    leavingTo = to.fullPath
  })

  onBeforeRouteUpdate((to, from) => {
    if (to.query.id !== from.query.id && blocked(to)) return false
  })

  const removeAfterEach = router.afterEach((to, _from, failure) => {
    const target = leavingTo
    leavingTo = null
    if (target === to.fullPath && !failure) onLeave()
  })
  const removeOnError = router.onError(() => { leavingTo = null })
  onUnmounted(() => {
    removeAfterEach()
    removeOnError()
  })
}

/** What a link view tells the editor's guard about itself. */
export interface LinkLeaveState {
  saving: Ref<boolean>
  dirty: Ref<boolean>
  /** Starts the view's prompt; `proceed` goes on with the leave once the prompt allows it. */
  ask: (proceed: () => void) => void
}

/**
 * Registers a link view with the editor's guard, for as long as the view is mounted: a leave waits while it saves, and
 * asks its prompt while it holds unsaved edits. Outside the editor there is no guard, and nothing is registered.
 */
export function useLinkLeaveCheck(state: LinkLeaveState): void {
  const registry = inject(REGISTRY, null)
  if (!registry) return
  const remove = registry.add(to => {
    if (state.saving.value) return true
    if (!state.dirty.value) return false
    state.ask(() => registry.proceed(to))
    return true
  })
  onBeforeUnmount(remove)
  // The router is not asked when the whole page goes.
  useUnloadWarning(() => state.saving.value || state.dirty.value)
}
