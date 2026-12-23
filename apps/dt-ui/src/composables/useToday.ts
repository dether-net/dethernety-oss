import { onMounted, onUnmounted, ref, type Ref } from 'vue'
import { todayLocal } from '@/utils/riskRegister/riskFilters'

/** Today as `YYYY-MM-DD`, brought up to date when the page is looked at again: a tab left open overnight. */
export function useToday(): Ref<string> {
  const today = ref(todayLocal())
  const update = () => {
    if (document.visibilityState === 'visible') today.value = todayLocal()
  }
  onMounted(() => document.addEventListener('visibilitychange', update))
  onUnmounted(() => document.removeEventListener('visibilitychange', update))
  return today
}
