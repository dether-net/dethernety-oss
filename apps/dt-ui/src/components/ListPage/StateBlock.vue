<script setup lang="ts">
  // What a list shows in place of its rows when it has none to show: empty, hidden by the filters, failed or forbidden.
  // An icon, one line, an optional faint hint, and the one action, if any, in the slot.
  defineProps<{
    icon: string
    title: string
    hint?: string
    /** A failed read: the one state whose icon takes the error colour. */
    failed?: boolean
  }>()
</script>

<template>
  <div class="state-block">
    <v-icon class="mb-3" :color="failed ? 'error' : undefined" :icon="icon" size="48" />
    <div class="text-body-large mb-1">{{ title }}</div>
    <div v-if="hint" class="text-body-small text-disabled">{{ hint }}</div>
    <slot />
  </div>
</template>

<style scoped>
  .state-block {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 40px 16px;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
</style>
