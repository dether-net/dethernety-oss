import { computed } from 'vue'
import { useRecentModels } from '@/composables/useRecentModels'
import { useIssuesStore } from '@/stores/issuesStore'
import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
import { issueCountsByModel, modelFacts, openRisksByModel, type TileFact } from '@/utils/browserFacts'

/**
 * What is said about a model where models are listed: its unfinished issues, its open risks, and when it was opened. A
 * list that is not in, was cut short or covers only some models (the Risks page can ask for those) would give wrong
 * counts, so it gives none.
 */
export function useModelFacts (): {
  /** Reads the issues and the risks. */
  load: () => void
  factsOf: (modelId: string) => TileFact[]
} {
  const issuesStore = useIssuesStore()
  const riskStore = useRiskRegisterStore()
  const { recent } = useRecentModels()
  const issueCounts = computed(() =>
    issuesStore.listState === 'ready' && !issuesStore.truncated ? issueCountsByModel(issuesStore.issues) : null,
  )
  const riskCounts = computed(() =>
    riskStore.listState === 'ready' && !riskStore.truncated && riskStore.readModelIds === null
      ? openRisksByModel(riskStore.summaries)
      : null,
  )
  return {
    load: () => {
      void issuesStore.fetchAll()
      void riskStore.fetchAll()
    },
    factsOf: modelId => modelFacts({
      issues: issueCounts.value?.get(modelId),
      risks: riskCounts.value?.get(modelId),
      openedAt: recent.value.find(model => model.id === modelId)?.openedAt,
    }),
  }
}
