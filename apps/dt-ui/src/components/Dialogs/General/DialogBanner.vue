<script setup lang="ts">
  // The title banner of a dialog (docs/architecture/frontend/DESIGN_LANGUAGE.md §4): the dialog's icon, its title on one
  // line, a dot while it has unsaved changes, and Close at the end. `actions` goes before Close.
  withDefaults(defineProps<{
    icon: string
    title: string
    /** For the dialog's aria-labelledby. */
    titleId?: string
    dirty?: boolean
    closeDisabled?: boolean
    /** What Close does, for a screen reader, where it is another button's answer: Cancel, Keep editing. */
    closeLabel?: string
  }>(), { titleId: undefined, dirty: false, closeDisabled: false, closeLabel: 'Close' })
  const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <v-sheet class="dialog-banner pa-2 ma-0 d-flex flex-row align-center" color="primary">
    <v-icon class="mr-2" color="tertiary" :icon="icon" size="small" />
    <span :id="titleId" class="dialog-banner-title text-body-large text-truncate" :title="title">{{ title }}</span>
    <span v-if="dirty" aria-label="Unsaved changes" class="dialog-banner-dirty ml-1" role="img">●</span>
    <v-spacer />
    <slot name="actions" />
    <v-btn
      :aria-label="closeLabel"
      class="dialog-banner-close"
      color="foreground"
      :disabled="closeDisabled"
      icon="mdi-close"
      size="medium"
      variant="text"
      @click="emit('close')"
    />
  </v-sheet>
</template>

<style scoped>
  .dialog-banner {
    flex: 0 0 auto;
  }
  .dialog-banner-title {
    min-width: 0;
  }
  .dialog-banner-dirty {
    color: rgb(var(--v-theme-warning));
  }
</style>
