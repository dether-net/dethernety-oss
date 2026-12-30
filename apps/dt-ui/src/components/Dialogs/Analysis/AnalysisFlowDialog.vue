<script setup lang="ts">
  // An analysis while it runs: its state in words, the question it is paused on, and the messages its module sends.
  // It leads to the results page when the run is over, or when the module asks in its own workspace there.
  import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
  import { useRouter } from 'vue-router'
  import type { Analysis } from '@dethernety/dt-core'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'
  import { useAnalysisStore } from '@/stores/analysisStore'
  import { errorReason, phaseOf } from '@/utils/analysisPhase'
  import { asksInWorkspace, questionOf } from '@/utils/analysisQuestion'

  const props = defineProps<{ analysisId: string | undefined, show: boolean }>()
  const emit = defineEmits<{ close: [] }>()

  const START_DELAY = 1000
  const REFRESH_EVERY = 5000

  const router = useRouter()
  const analysisStore = useAnalysisStore()
  const titleId = useId()
  const questionId = useId()

  const analysis = ref<Analysis | null>(null)
  const messages = ref<string[]>([])
  const newestFirst = computed(() => messages.value.toReversed())
  const busy = ref(false)
  const error = ref('')

  // ---- Reading the run ----------------------------------------------------

  // Goes up whenever the dialog opens, closes or starts the run again: what was asked for before that is dropped.
  let generation = 0
  let readingFor = -1
  let startTimer: ReturnType<typeof setTimeout> | undefined
  let refreshTimer: ReturnType<typeof setInterval> | undefined
  let stream: { unsubscribe: () => void } | undefined

  const stopReading = () => {
    generation++
    clearTimeout(startTimer)
    clearInterval(refreshTimer)
  }
  const stop = () => {
    stopReading()
    stream?.unsubscribe()
    stream = undefined
  }

  const close = () => {
    stop()
    emit('close')
  }

  const openResults = (id: string) => {
    close()
    router.push({ path: '/analysisresults', query: { id } })
  }

  /** The stored messages, and after them what the stream brought that is not stored yet. */
  const readMessages = async (id: string, current: number) => {
    const values = await analysisStore.getAnalysisValues({ analysisId: id, valueKey: 'messages' })
    if (current !== generation || !Array.isArray(values)) return
    const stored = values.map(message => message.content).filter(Boolean)
    messages.value = [...stored, ...messages.value.filter(message => !stored.includes(message))]
  }

  const read = async (id: string, { early = false, stored = false } = {}) => {
    const current = generation
    if (readingFor === current) return
    readingFor = current
    try {
      const found = await analysisStore.findAnalysis({ analysisId: id })
      if (current !== generation || !found) return
      analysis.value = found
      // A run that was only just started can still read as over.
      if ((found.status?.status === 'idle' && !early) || asksInWorkspace(found.status)) {
        openResults(id)
        return
      }
      if (stored || messages.value.length === 0) await readMessages(id, current)
    } catch (err) {
      // The next refresh reads again; what is on show stays.
      console.error('Analysis progress:', err)
    } finally {
      if (readingFor === current) readingFor = -1
    }
  }

  const listen = (id: string) => {
    stream ??= analysisStore.subscribeToStream({ sessionId: id })?.subscribe({
      next: (data: any) => {
        const content = data?.data?.streamResponse?.content
        if (content && !messages.value.includes(content)) messages.value.push(content)
      },
      error: (err: unknown) => {
        console.error('Analysis messages:', err)
        stream = undefined
        error.value = 'New messages cannot be shown now.'
      },
    })
  }

  /** Follows the run from a moment after it was started, or resumed. What was sent before that is read from the store. */
  const follow = (id: string) => {
    startTimer = setTimeout(() => {
      listen(id)
      read(id, { stored: true })
      refreshTimer = setInterval(() => read(id), REFRESH_EVERY)
    }, START_DELAY)
  }

  watch(() => (props.show ? props.analysisId : undefined), id => {
    stop()
    analysis.value = null
    messages.value = []
    busy.value = false
    error.value = ''
    if (!id) return
    read(id, { early: true })
    follow(id)
  }, { immediate: true })
  onBeforeUnmount(stop)

  // ---- State and question -------------------------------------------------

  const phase = computed(() => (analysis.value ? phaseOf(analysis.value.status) : 'working'))
  const failure = computed(() => {
    const reason = errorReason(analysis.value?.status)
    return reason === errorReason() ? reason : `Failed: ${reason}`
  })
  const title = computed(() => {
    const name = analysis.value?.name ?? analysisStore.analyses.find(({ id }) => id === props.analysisId)?.name
    return name ? `Analysis: ${name}` : 'Analysis'
  })

  const question = computed(() => questionOf(analysis.value?.status))
  // Kept when the dialog is closed, and taken away only when another question comes.
  const answer = ref('')
  const choices = ref<string[]>([])
  let answering = ''
  watch(() => question.value && `${props.analysisId} ${question.value.key}`, key => {
    if (!key || key === answering) return
    answering = key
    answer.value = ''
    choices.value = []
  })
  // In the order of the list, not of the clicks.
  const reply = computed(() =>
    question.value?.answer === 'multiple'
      ? question.value.options.filter(option => choices.value.includes(option)).join(', ')
      : answer.value.trim(),
  )

  // ---- Answer and retry ---------------------------------------------------

  /** Resumes the run, or starts it anew, then follows it. A failure leaves what is on show, with the reason in the foot. */
  const go = async (action: (id: string) => Promise<unknown>, { anew = false } = {}) => {
    const id = props.analysisId
    if (!id || busy.value) return
    // No refresh in between: it would bring back the state the action is about to change. The stream stays, so that no
    // message is missed.
    stopReading()
    const current = generation
    busy.value = true
    error.value = ''
    try {
      await action(id)
      if (current !== generation) return
      if (analysis.value?.status) {
        analysis.value = { ...analysis.value, status: { ...analysis.value.status, status: 'busy', interrupts: {} } }
      }
      answering = ''
      if (anew) messages.value = []
      follow(id)
    } catch {
      if (current !== generation) return
      error.value = analysisStore.error
      // A run that could not start leaves an empty session behind, which would read as one that is over.
      if (!anew) follow(id)
    }
    busy.value = false
  }

  const send = () => {
    const userInput = reply.value
    if (userInput) go(analysisId => analysisStore.resumeAnalysis({ analysisId, userInput }))
  }
  const retry = () => go(analysisId => analysisStore.runAnalysis({ analysisId }), { anew: true })

  const foot = computed(() => {
    if (question.value) {
      return {
        cancelLabel: 'Answer later',
        hint: reply.value ? '' : 'Answer the question to go on',
        mainDisabled: !reply.value,
        mainIcon: 'mdi-send-outline',
        mainLabel: 'Send answer',
      }
    }
    if (phase.value === 'failed') return { cancelLabel: 'Close', mainIcon: 'mdi-refresh', mainLabel: 'Retry' }
    return { cancelLabel: 'Close', hint: phase.value === 'paused' ? '' : 'You can close this: the analysis goes on', mainLabel: '' }
  })
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="760"
    :model-value="show"
    @update:model-value="open => { if (!open) close() }"
  >
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden d-flex flex-column" height="min(640px, 85vh)">
      <DialogBanner icon="mdi-creation-outline" :title="title" :title-id="titleId" @close="close" />
      <div class="run-state px-4 pt-3" role="status">
        <template v-if="phase === 'paused'">
          <v-icon color="warning" icon="mdi-pause-circle-outline" size="small" />
          {{ question ? 'Paused: the analysis has a question for you' : 'Paused' }}
        </template>
        <template v-else-if="phase === 'failed'">
          <v-icon color="error" icon="mdi-alert-circle-outline" size="small" />
          {{ failure }}
        </template>
        <template v-else>
          <v-progress-circular aria-hidden="true" color="secondary" indeterminate size="16" width="2" />
          Working
        </template>
      </div>

      <div v-if="question" :aria-labelledby="questionId" class="run-question" role="group">
        <p :id="questionId" class="run-question-text text-body-large">{{ question.text }}</p>
        <v-radio-group v-if="question.answer === 'single'" v-model="answer" color="secondary" :disabled="busy" hide-details>
          <v-radio v-for="option in question.options" :key="option" :label="option" :value="option" />
        </v-radio-group>
        <template v-else-if="question.answer === 'multiple'">
          <v-checkbox-btn
            v-for="option in question.options"
            :key="option"
            v-model="choices"
            color="secondary"
            :disabled="busy"
            :label="option"
            :value="option"
          />
          <div class="mt-1">
            <button class="run-link" :disabled="busy" type="button" @click="choices = [...question.options]">Select all</button>
            <button class="run-link ml-4" :disabled="busy" type="button" @click="choices = []">Clear</button>
          </div>
        </template>
        <v-textarea v-else v-model="answer" autofocus color="secondary" :disabled="busy" hide-details label="Your answer" rows="3" />
      </div>

      <DialogBody fill flush>
        <div class="run-messages">
          <h3 class="run-heading">Messages, newest first</h3>
          <StateBlock
            v-if="newestFirst.length === 0"
            hint="Some analyses send none while they work."
            icon="mdi-message-text-outline"
            title="No messages yet"
          />
          <p v-for="(message, index) in newestFirst" :key="newestFirst.length - index" class="run-message">{{ message }}</p>
        </div>
      </DialogBody>
      <DialogFoot v-bind="foot" :error="error" :saving="busy" @cancel="close" @main="question ? send() : retry()" />
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .run-state {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    font-size: 0.875rem;
  }
  /* A long question scrolls in its own box, so the messages stay in view. */
  .run-question {
    flex: 0 1 auto;
    min-height: 0;
    max-height: 60%;
    margin: 12px 16px 0;
    padding: 12px;
    overflow-y: auto;
    background: rgba(var(--v-theme-on-surface), 0.04);
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
  }
  .run-question-text {
    margin-bottom: 8px;
    white-space: pre-wrap;
  }
  .run-link {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font-size: 0.8125rem;
    text-underline-offset: 2px;
  }
  .run-link:hover,
  .run-link:focus-visible {
    text-decoration: underline;
  }
  .run-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .run-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .run-messages {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }
  .run-heading {
    position: sticky;
    top: 0;
    padding: 6px 12px;
    color: rgb(var(--v-theme-tertiary));
    font-size: 0.71875rem;
    font-weight: 400;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    background: rgb(var(--v-theme-surface));
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The newest reads at full strength, the ones before it fainter. */
  .run-message {
    margin: 0;
    padding: 8px 12px;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .run-message ~ .run-message {
    color: rgba(var(--v-theme-on-surface), 0.7);
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
</style>
