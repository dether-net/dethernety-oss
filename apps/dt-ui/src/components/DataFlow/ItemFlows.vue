<script setup lang="ts">
  // The flows that carry one data item, under one of its holdings: how each protects it on the way, read-only. The
  // answers are the flow's own, changed on the flow, so each name is a way there.
  import { computed, ref, watch } from 'vue'
  import { useFlowStore } from '@/stores/flowStore'
  import { useFlowAnswersStore } from '@/stores/flowAnswersStore'
  import { answersThatCount } from '@/utils/connectionAnswers'

  const props = defineProps<{ holderId: string, itemId: string }>()
  const emit = defineEmits<{ 'open-flow': [flowId: string] }>()

  const flowStore = useFlowStore()
  const store = useFlowAnswersStore()

  const carrying = computed(() => flowStore.edges.filter(edge =>
    Array.isArray(edge.data?.dataItems) && (edge.data.dataItems as string[]).includes(props.itemId)))
  // Every flow's findings are read when the list is shown; later, those of a flow that was forgotten (its class or its
  // answers were saved) or that came to carry the item.
  for (const edge of carrying.value) void store.readProblems(edge.id)
  watch(() => carrying.value.filter(edge => store.problemsOf(edge.id) === undefined).map(edge => edge.id), flowIds => {
    for (const flowId of flowIds) void store.readProblems(flowId)
  })
  // By name until every flow has been read once, then the worst first: the rows don't move at each answer.
  const ordered = ref(false)
  watch(() => carrying.value.every(edge => (store.problemsOf(edge.id)?.state ?? 'reading') !== 'reading'), all => {
    if (all) ordered.value = true
  }, { immediate: true })

  // The button goes while the flow is read: focus stays on its row.
  const retry = (flowId: string, event: Event) => {
    (event.target as HTMLElement).closest('.ifl-flow')?.querySelector<HTMLElement>('.ifl-open')?.focus()
    void store.readProblems(flowId)
  }

  const nameOf = (id: string): string => {
    const label = id === flowStore.defaultBoundaryId
      ? flowStore.defaultBoundary?.data?.label
      : flowStore.nodes.find(node => node.id === id)?.data?.label
    return typeof label === 'string' && label !== '' ? label : 'an element'
  }

  const flows = computed(() => {
    const listed = carrying.value.map(edge => {
      const own = store.answersOf(edge.id)
      const block = own?.state === 'read' ? own.block : null
      const answers = own?.state === 'read' && block ? answersThatCount(block, own.values) : []
      const unrecorded = !!block && answers.length === 0
      const problems = store.problemsOf(edge.id)
      const found = problems?.found ?? []
      return {
        id: edge.id,
        name: typeof edge.label === 'string' && edge.label !== '' ? edge.label : 'A flow',
        ends: `${nameOf(edge.source)} → ${nameOf(edge.target)}`,
        here: edge.source === props.holderId || edge.target === props.holderId,
        failed: own?.state === 'error' || problems?.state === 'error',
        findingsFailed: problems?.state === 'error',
        text: !own || own.state === 'loading'
          ? 'Reading…'
          : own.state === 'error'
            ? 'Could not be read'
            : own.state === 'no-class'
              ? 'Not assessed: no class found'
              : !block
                ? 'Its class asks no connection questions'
                : unrecorded ? 'No connection answers' : answers.map(answer => `${answer.title}: ${answer.text}`).join(' · '),
        findings: found.map(problem => problem.name).join(' · '),
        // The worst open finding first, then what nobody has answered, then the rest.
        rank: found.length > 0 ? found[0].score + 2 : unrecorded ? 1 : 0,
      }
    })
    return listed.sort((a, b) => (ordered.value ? b.rank - a.rank : 0) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
  })
</script>

<template>
  <section aria-label="Flows that carry this item" class="ifl">
    <h3 class="ifl-title">Flows that carry this item</h3>
    <p v-if="flows.length === 0" class="ifl-none text-body-small text-medium-emphasis">No flow carries this item.</p>
    <ul v-else class="ifl-list">
      <li v-for="flow in flows" :key="flow.id" class="ifl-flow">
        <div class="ifl-head">
          <button :aria-label="`${flow.name}: open its connection answers`" class="ifl-open" type="button" @click="emit('open-flow', flow.id)">{{ flow.name }}</button>
          <span class="ifl-ends text-body-small text-medium-emphasis">{{ flow.ends }}</span>
          <span v-if="flow.here" class="ifl-here text-body-small">here</span>
        </div>
        <div v-if="flow.findings" class="ifl-findings text-body-small text-warning">{{ flow.findings }}</div>
        <div class="ifl-answers text-body-small">
          {{ flow.text }}<template v-if="flow.findingsFailed">. Its findings could not be read.</template>
          <v-btn
            v-if="flow.failed"
            :aria-label="`Read ${flow.name} again`"
            class="ifl-retry text-none"
            color="secondary"
            size="small"
            variant="text"
            @click="retry(flow.id, $event)"
          >Try again</v-btn>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
  .ifl {
    margin-bottom: 16px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: clip;
  }
  /* As the pane's section headings: the tertiary colour, with the dark theme's as a fallback. */
  .ifl-title {
    margin: 0;
    padding: 6px 12px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .ifl-none {
    margin: 0;
    padding: 10px 14px;
  }
  .ifl-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .ifl-flow {
    padding: 8px 14px;
  }
  .ifl-flow + .ifl-flow {
    border-top: thin solid rgba(var(--v-border-color), 0.12);
  }
  .ifl-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
  }
  .ifl-open {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .ifl-open:hover,
  .ifl-open:focus-visible {
    text-decoration: underline;
  }
  .ifl-open:focus-visible {
    outline: 2px solid rgb(var(--v-theme-secondary));
    outline-offset: 2px;
  }
  /* The light theme's secondary is too faint on its surface: the on-surface colour, always underlined. */
  .v-theme--light .ifl-open {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .ifl-here {
    padding: 0 6px;
    border-radius: 4px;
    background: rgba(var(--v-theme-on-surface), 0.08);
  }
</style>
