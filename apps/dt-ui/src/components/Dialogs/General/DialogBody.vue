<script setup lang="ts">
  // The bordered box between a dialog's banner and its foot (docs/architecture/frontend/DESIGN_LANGUAGE.md §4). `side`
  // holds the dialog's vertical tabs or its list; without it the box is one pane.
  withDefaults(defineProps<{
    /** Takes the height the dialog has left, and hands it to the pane. */
    fill?: boolean
    /** No padding in the pane: for a table or a view with its own. */
    flush?: boolean
  }>(), { fill: false, flush: false })
</script>

<template>
  <div :class="['dialog-body', { 'dialog-body--fill': fill }]">
    <div v-if="$slots.side" class="dialog-body-side"><slot name="side" /></div>
    <div :class="['dialog-body-pane', { 'dialog-body-pane--flush': flush }]"><slot /></div>
  </div>
</template>

<style scoped>
  .dialog-body {
    display: flex;
    min-height: 0;
    margin: 12px 16px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: hidden;
  }
  .dialog-body--fill {
    flex: 1 1 auto;
  }
  .dialog-body-side {
    flex: 0 0 auto;
    min-width: 200px;
    border-right: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .dialog-body-pane {
    flex: 1 1 auto;
    min-width: 0;
    padding: 8px 12px;
  }
  /* In a low window the box shrinks so that the foot stays in view: its content scrolls. */
  .dialog-body:not(.dialog-body--fill) > * {
    overflow-y: auto;
  }
  .dialog-body-pane--flush {
    padding: 0;
  }
  .dialog-body--fill > .dialog-body-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
</style>
