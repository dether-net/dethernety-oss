<script setup lang="ts">
  // A filter switched on and off by one press; it says whether it is on (aria-pressed). Its words, and an icon if any,
  // go in the slot.
  defineProps<{ pressed: boolean }>()
</script>

<template>
  <button :aria-pressed="pressed ? 'true' : 'false'" class="toggle-chip" type="button"><slot /></button>
</template>

<style scoped>
  .toggle-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 12px;
    font: inherit;
    font-size: 0.8125rem;
    color: inherit;
    background: transparent;
    cursor: pointer;
  }
  .toggle-chip[aria-pressed='true'] {
    background: rgba(var(--v-theme-secondary), 0.25);
    border-color: rgb(var(--v-theme-secondary));
  }
  .toggle-chip:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .toggle-chip:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
