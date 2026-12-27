<script setup lang="ts">
  /**
   * The "Add risk" button, set beside a place's issue controls: it opens the app-level risk dialog for its subject. When
   * the model's register is held, it counts the open risks this element supports (the editor shows this count rather
   * than a list of the risks); the count is said in words in its accessible name and tooltip only, since "Add risk · 2"
   * reads as adding two.
   */
  import { computed, onMounted, ref, watch } from 'vue'
  import { useRiskDialogStore } from '@/stores/riskDialogStore'
  import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
  import { focusOpener } from '@/utils/focusable'
  import { RISK_COPY } from '@/utils/riskRegister/riskCopy'
  import { risksOnElement } from '@/utils/riskRegister/riskEvidence'
  import type { RiskSubject } from '@/utils/riskRegister/riskForm'

  const props = withDefaults(defineProps<{ subject: RiskSubject; disabled?: boolean }>(), { disabled: false })

  const dialog = useRiskDialogStore()
  const register = useRiskRegisterStore()

  const count = computed(() => {
    const s = props.subject
    if (s.kind === 'model' || !s.modelId) return 0
    return risksOnElement(register.openRisksOf(s.modelId), s.elementId).length
  })
  /** The count in words: an exposure's count is its element's. */
  const countDetail = computed(() => {
    if (count.value === 0) return ''
    return props.subject.kind === 'exposure' ? RISK_COPY.addRiskCountExposure(count.value) : RISK_COPY.addRiskCountElement(count.value)
  })
  /** The accessible name: the label, with the count in words when there is one. */
  const name = computed(() => (countDetail.value ? RISK_COPY.addRiskCountLabel(countDetail.value) : RISK_COPY.addRisk))

  // The count needs the model's rows: read them once per model, when no read of that model was made yet — on mount,
  // and again when the button stays mounted while its model changes.
  const load = () => {
    const s = props.subject
    if (s.kind !== 'model' && s.modelId && !register.registerState.has(s.modelId)) void register.fetchModelRegister(s.modelId)
  }
  onMounted(load)
  watch(() => props.subject.modelId, load)

  const button = ref<HTMLElement | { $el?: unknown } | null>(null)
  const open = async () => {
    await dialog.open({ mode: 'add', subject: props.subject })
    // Unless the dialog now shows something else.
    if (!dialog.show) await focusOpener(button.value)
  }
</script>

<template>
  <v-btn
    ref="button"
    :aria-label="countDetail ? name : undefined"
    class="add-risk-btn"
    color="secondary"
    :disabled="disabled"
    prepend-icon="mdi-scale-balance"
    variant="text"
    @click="open"
  >
    {{ RISK_COPY.addRisk }}
    <v-tooltip v-if="countDetail" activator="parent" location="top" :text="countDetail" />
  </v-btn>
</template>
