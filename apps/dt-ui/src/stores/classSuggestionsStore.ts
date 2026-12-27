import { ref, readonly } from 'vue'
import { defineStore } from 'pinia'
import { DtClass, CancelledError } from '@dethernety/dt-core'
import apolloClient from '@/plugins/apolloClient'

type MatchClassesInput = Parameters<DtClass['matchClasses']>[0]
type MatchClassesResult = Awaited<ReturnType<DtClass['matchClasses']>>
export type ClassCandidate = MatchClassesResult['matches'][number]['candidates'][number]

type ListClassesInput = Parameters<DtClass['listClasses']>[0]
export type ListClassesResult = Awaited<ReturnType<DtClass['listClasses']>>

/** The most one read of the catalogue returns. */
const PAGE = 200

const keyOf = (classLabel: string, componentType?: string): string =>
  `${classLabel}:${componentType ?? '_'}`

const handleApiError = (err: Error, operation: string): string => {
  console.error(`Error in ${operation}:`, err)
  if (err.message.includes('401')) return 'Please log in again'
  if (err.message.includes('403')) return 'Access denied'
  if (err.message.includes('404')) return 'Not found'
  if (err.message.includes('network')) return 'Connection failed'
  return `Failed to ${operation}. Please try again.`
}

export const useClassSuggestionsStore = defineStore('classSuggestions', () => {
  const dtClass = new DtClass(apolloClient)

  const matchResults = ref<Map<string, ClassCandidate[]>>(new Map())
  const listResults = ref<Map<string, ListClassesResult>>(new Map())
  const isLoading = ref<Record<string, boolean>>({})
  const vectorAvailable = ref<boolean | null>(null)
  // Per-op error slots. A single shared slot was poisonable across ops —
  // a background listClasses failure would surface in the inline picker
  // (which only consumes matchClasses results). Consumers read the slot
  // matching the op they drive.
  const matchError = ref<string>('')
  const listError = ref<string>('')

  async function matchClasses(input: MatchClassesInput): Promise<void> {
    const stateKey = keyOf(input.classLabel, input.componentType)
    const loadingKey = `match:${stateKey}`
    isLoading.value[loadingKey] = true
    matchError.value = ''
    try {
      const result = await dtClass.matchClasses(input)
      matchResults.value.set(stateKey, result.matches[0]?.candidates ?? [])
      vectorAvailable.value = result.vectorAvailable
    } catch (err) {
      if (err instanceof CancelledError) return
      matchError.value = handleApiError(err as Error, 'match classes')
    } finally {
      isLoading.value[loadingKey] = false
    }
  }

  /**
   * Reads the whole catalogue of one kind of class, page by page. What was read before stays until the last page is in,
   * and when a page fails. A later read of the same kind takes over from an earlier one.
   */
  const listReads = new Map<string, number>()
  async function loadClasses(input: Pick<ListClassesInput, 'classLabel' | 'componentType'>): Promise<void> {
    const stateKey = keyOf(input.classLabel, input.componentType)
    const loadingKey = `list:${stateKey}`
    const read = (listReads.get(stateKey) ?? 0) + 1
    listReads.set(stateKey, read)
    const isLatest = () => listReads.get(stateKey) === read
    isLoading.value[loadingKey] = true
    listError.value = ''
    try {
      const items = new Map<string, ListClassesResult['items'][number]>()
      let offset = 0
      let page: ListClassesResult
      do {
        page = await dtClass.listClasses({ ...input, offset, limit: PAGE })
        if (!isLatest()) return
        for (const item of page.items) items.set(item.classId, item)
        offset += page.items.length
      } while (page.items.length > 0 && offset < page.totalCount)
      listResults.value.set(stateKey, { ...page, items: [...items.values()] })
    } catch (err) {
      if (err instanceof CancelledError || !isLatest()) return
      listError.value = handleApiError(err as Error, 'list classes')
    } finally {
      if (isLatest()) isLoading.value[loadingKey] = false
    }
  }

  return {
    matchResults: readonly(matchResults),
    listResults: readonly(listResults),
    isLoading: readonly(isLoading),
    vectorAvailable: readonly(vectorAvailable),
    matchError: readonly(matchError),
    listError: readonly(listError),
    matchClasses,
    loadClasses,
  }
})
