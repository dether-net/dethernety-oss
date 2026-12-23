import { ref, watch, type Ref } from 'vue'

/**
 * Whether a list page's side panel is open. The choice is kept for the next visit; below 960px, where the panel
 * stacks above the table, it starts collapsed whatever was kept.
 */
export function useSidePanelOpen(key: string, byDefault: boolean): Ref<boolean> {
  const read = (): boolean => {
    try {
      if (globalThis.matchMedia?.('(max-width: 959.98px)').matches) return false
      const kept = globalThis.localStorage?.getItem(key)
      return kept === 'true' || kept === 'false' ? kept === 'true' : byDefault
    } catch {
      return byDefault
    }
  }
  const open = ref(read())
  watch(open, (value) => {
    try {
      globalThis.localStorage?.setItem(key, String(value))
    } catch {
      // Storage unavailable: the choice lasts for this page only.
    }
  })
  return open
}
