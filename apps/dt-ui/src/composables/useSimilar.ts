import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'

/** How many similar ones a list shows: further down they have little to do with the search. */
export const MOST_SIMILAR = 10

/**
 * What the platform finds similar to a search, by meaning, a moment after the typing stops. `find` answers with ids, the
 * most similar first. An answer counts only for the search it was asked for; `looking` is true until it is there.
 */
export function useSimilar(
  search: Ref<string>,
  minLength: number,
  find: (query: string) => Promise<string[]>,
): { similarIds: ComputedRef<string[]>, looking: ComputedRef<boolean> } {
  const query = computed(() => search.value.trim())
  const answer = ref<{ query: string, ids: string[] }>({ query: '', ids: [] })
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(query, asked => {
    clearTimeout(timer)
    if (asked.length < minLength) return
    timer = setTimeout(async () => {
      const ids = await find(asked)
      if (query.value === asked) answer.value = { query: asked, ids }
    }, 300)
  }, { immediate: true })
  onScopeDispose(() => clearTimeout(timer))
  return {
    similarIds: computed(() => (query.value !== '' && answer.value.query === query.value ? answer.value.ids : [])),
    looking: computed(() => query.value.length >= minLength && answer.value.query !== query.value),
  }
}
