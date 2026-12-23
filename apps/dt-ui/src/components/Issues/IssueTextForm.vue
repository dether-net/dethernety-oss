<script setup lang="ts">
  /**
   * A text and its two buttons, in the row it belongs to: the reason for a status, or a note being edited. It takes
   * focus when it opens. The caller holds the text as it is typed: Esc closes the form and keeps it, Cancel asks for
   * it to be let go of.
   */
  import { computed, onMounted, ref } from 'vue'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import { textProblem } from '@/utils/issues/issueText'

  const props = defineProps<{
    label: string
    confirmLabel: string
    cap: number
    busy: boolean
    hint?: string
    /** What is missing while the text is blank; without it a blank text may be sent. */
    needs?: string
  }>()
  const text = defineModel<string>('text', { required: true })
  const emit = defineEmits<{ submit: [text: string]; cancel: []; close: [] }>()

  const field = ref<{ focus: () => void } | null>(null)
  onMounted(() => field.value?.focus())

  const problem = computed(() => textProblem(text.value, props.cap))
  const missing = computed(() => (props.needs && text.value.trim() === '' ? props.needs : null))
  const submit = () => {
    if (!props.busy && !problem.value && !missing.value) emit('submit', text.value.trim())
  }
</script>

<template>
  <form class="issue-text-form" @keydown.esc.stop="emit('close')" @submit.prevent="submit">
    <v-textarea
      ref="field"
      v-model="text"
      auto-grow
      color="secondary"
      density="compact"
      :error-messages="problem ?? undefined"
      :hide-details="problem ? false : 'auto'"
      :hint="hint"
      :label="label"
      max-rows="10"
      persistent-hint
      rows="2"
      variant="outlined"
    />
    <div class="issue-text-form-actions">
      <span v-if="missing" class="issue-text-form-needs">{{ missing }}</span>
      <v-btn class="issue-text-form-cancel" color="secondary" size="small" type="button" variant="text" @click="emit('cancel')">
        {{ ISSUE_COPY.cancel }}
      </v-btn>
      <v-btn
        class="issue-text-form-confirm"
        color="secondary"
        :disabled="!!problem || !!missing"
        :loading="busy"
        size="small"
        type="submit"
        variant="flat"
      >{{ confirmLabel }}</v-btn>
    </div>
  </form>
</template>

<style scoped>
  .issue-text-form-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }
  .issue-text-form-needs {
    margin-right: auto;
    opacity: 0.7;
    font-size: 0.8125rem;
  }
</style>
