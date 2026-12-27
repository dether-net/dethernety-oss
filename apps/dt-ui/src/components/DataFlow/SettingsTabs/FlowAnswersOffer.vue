<script setup lang="ts">
  // After a flow's connection answers are saved: an offer to give the same answers to the other flows to the same server
  // that nobody has answered. Its owner asks for it (`offer`) once the save is written; nothing is written before the
  // person's click. Nothing shows when there is no such flow.
  import { computed, nextTick, ref, watch } from 'vue'
  import { useFlowStore } from '@/stores/flowStore'
  import { useFlowAnswersStore, type SharedResult } from '@/stores/flowAnswersStore'

  const props = defineProps<{
    flowId: string
    /**
     * Says what a fill did when its offer has gone. A prop, as this component emits nothing once it is unmounted, which
     * selecting an element that is no flow does. Nobody is told after the editor itself is left.
     */
    notify: (message: string, color: 'success' | 'warning') => void
  }>()
  // dismissed: closed by its button, which has gone; the owner puts focus somewhere.
  const emit = defineEmits<{ dismissed: [] }>()

  /** The line names this many flows and counts the rest. */
  const NAMED = 3

  const flowStore = useFlowStore()
  const store = useFlowAnswersStore()
  const others = ref<{ flowId: string, name: string }[]>([])
  const result = ref<SharedResult | null>(null)
  const filling = ref(false)
  const server = computed(() => store.serverOf(props.flowId))

  // An offer asked for one flow and its server never shows on another, nor after a later one.
  let asked = 0
  const close = () => {
    asked++
    others.value = []
    result.value = null
    filling.value = false
  }
  watch([() => props.flowId, server], close)
  const offer = async () => {
    close()
    const ask = asked
    const found = await store.unansweredBeside(props.flowId)
    if (ask === asked) others.value = found
  }
  defineExpose({ offer })
  const dismiss = () => {
    close()
    emit('dismissed')
  }

  /** The flows offered that still go to this server. */
  const offered = computed(() => others.value.filter(other => store.serverOf(other.flowId) === server.value))
  const serverName = computed(() => {
    const label = flowStore.nodes.find(node => node.id === server.value)?.data?.label
    return typeof label === 'string' && label !== '' ? label : 'the same element'
  })
  /** The questions whose answer is the caller's own, by the class's titles. */
  const notCopied = computed(() => {
    const own = store.answersOf(props.flowId)
    const titles = own?.state === 'read' ? (own.block?.questions ?? []).filter(question => question.perCaller).map(question => question.title) : []
    return titles.length > 0 ? ` ${titles.join(', ')} ${titles.length === 1 ? 'is' : 'are'} not copied: it depends on the caller.` : ''
  })
  const named = (names: string[]): string =>
    names.slice(0, NAMED).join(', ') + (names.length > NAMED ? ` and ${names.length - NAMED} more` : '')

  /** What a fill did. Those not filled are all named: each still needs its answers. */
  const saidOf = (done: SharedResult, flows: { flowId: string, name: string }[]): string => {
    const namesOf = (flowIds: string[]) => flowIds.map(flowId => flows.find(flow => flow.flowId === flowId)?.name ?? 'a flow')
    return [
      done.filled.length > 0 ? `Filled in: ${named(namesOf(done.filled))}.` : '',
      done.failed.length > 0 ? `Not filled in: ${namesOf(done.failed).join(', ')}.` : '',
      done.answered.length > 0 ? `Answered meanwhile, so left as is: ${namesOf(done.answered).join(', ')}.` : '',
      done.stale > 0 ? `${done.stale} disposition${done.stale === 1 ? '' : 's'} now need${done.stale === 1 ? 's' : ''} review.` : '',
    ].filter(Boolean).join(' ')
  }
  const line = computed((): string => {
    if (result.value) return saidOf(result.value, others.value)
    const n = offered.value.length
    if (n === 0) return ''
    return `${n} other ${n === 1 ? 'flow' : 'flows'} to ${serverName.value} ${n === 1 ? 'has' : 'have'} no connection answers: ` +
      `${named(offered.value.map(other => other.name))}. Fill in the same answers?${notCopied.value}`
  })

  const root = ref<HTMLElement | null>(null)
  const text = ref<HTMLElement | null>(null)
  const fill = async () => {
    if (filling.value) return
    const ask = asked
    const flows = offered.value
    const label = flowStore.edges.find(edge => edge.id === props.flowId)?.label
    filling.value = true
    const done = await store.shareAnswers(props.flowId, flows.map(flow => flow.flowId))
    if (ask !== asked || !root.value) {
      const all = done.failed.length === 0 && done.answered.length === 0 && done.stale === 0
      props.notify(`Connection answers of ${typeof label === 'string' && label !== '' ? label : 'a flow'}: ${saidOf(done, flows)}`, all ? 'success' : 'warning')
      return
    }
    // The button goes: focus goes to what it did, unless the person has gone on to something else.
    const refocus = document.activeElement === document.body || root.value.contains(document.activeElement)
    result.value = done
    filling.value = false
    await nextTick()
    if (refocus) text.value?.focus()
  }
</script>

<template>
  <!-- Always there, so a screen reader hears the offer come. -->
  <div ref="root" class="fao" :class="{ 'fao--shown': line !== '' }" role="status">
    <template v-if="line !== ''">
      <span ref="text" class="fao-text text-body-small" tabindex="-1" :title="offered.map(other => other.name).join(', ')">{{ line }}</span>
      <v-btn
        v-if="!result"
        class="fao-fill text-none"
        color="secondary"
        :loading="filling"
        size="small"
        variant="outlined"
        @click="fill"
      >Fill in</v-btn>
      <v-btn class="fao-close text-none" color="secondary" :disabled="filling" size="small" variant="text" @click="dismiss">{{ result ? 'Close' : 'Not now' }}</v-btn>
    </template>
  </div>
</template>

<style scoped>
  .fao--shown {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    /* Many flows not filled scroll here, so the table below keeps its room. */
    max-height: 96px;
    overflow-y: auto;
    padding: 6px 12px;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .fao-text {
    flex: 1 1 auto;
    min-width: 0;
    /* Not centred: the first line of a long text stays in reach of the scroll. */
    margin-block: auto;
  }
</style>
