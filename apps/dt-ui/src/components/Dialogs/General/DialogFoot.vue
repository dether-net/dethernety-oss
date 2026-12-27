<script setup lang="ts">
  // The foot of a dialog that saves or confirms (docs/architecture/frontend/DESIGN_LANGUAGE.md §4): a hint on the left,
  // then Cancel and the one filled main action. `start` holds what belongs before the hint, such as Delete or Revert.
  withDefaults(defineProps<{
    /** What the main action still needs, or where the changes go. */
    hint?: string
    error?: string
    /** Empty: no Cancel. */
    cancelLabel?: string
    /** Empty: no main action, in a dialog whose actions take effect at once. They go in `end`. */
    mainLabel?: string
    mainIcon?: string
    /** `error` for a delete. */
    mainColor?: 'secondary' | 'error'
    mainDisabled?: boolean
    mainType?: 'button' | 'submit'
    saving?: boolean
  }>(), {
    hint: '',
    error: '',
    cancelLabel: 'Cancel',
    mainLabel: 'Save',
    mainIcon: undefined,
    mainColor: 'secondary',
    mainDisabled: false,
    mainType: 'button',
    saving: false,
  })
  const emit = defineEmits<{ cancel: [], main: [] }>()
</script>

<template>
  <div class="dialog-foot d-flex align-center flex-wrap ga-2 px-4 py-2 border-t-thin">
    <slot name="start" />
    <span v-if="!$slots.start" aria-live="polite" class="dialog-foot-hint">{{ hint }}</span>
    <span aria-live="assertive" class="dialog-foot-error text-body-medium text-error">{{ error }}</span>
    <v-spacer />
    <span v-if="$slots.start" aria-live="polite" class="dialog-foot-hint mr-2">{{ hint }}</span>
    <slot name="end" />
    <v-btn
      v-if="cancelLabel"
      class="dialog-foot-cancel"
      color="secondary"
      :disabled="saving"
      variant="text"
      @click="emit('cancel')"
    >{{ cancelLabel }}</v-btn>
    <v-btn
      v-if="mainLabel"
      class="dialog-foot-main"
      :color="mainColor"
      :disabled="mainDisabled"
      :loading="saving"
      :prepend-icon="mainIcon"
      :type="mainType"
      variant="flat"
      @click="emit('main')"
    >{{ mainLabel }}</v-btn>
  </div>
</template>

<style scoped>
  .dialog-foot {
    flex: 0 0 auto;
  }
  .dialog-foot-hint {
    font-size: 0.8125rem;
    opacity: 0.7;
  }
  /* A long error wraps in its own space, so the buttons stay beside it. */
  .dialog-foot-error:not(:empty) {
    flex: 100 1 200px;
  }
  /* Teal as text reads as the secondary text colour (DESIGN_LANGUAGE.md §1). */
  .dialog-foot-cancel {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary))) !important;
  }
</style>
