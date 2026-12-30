<!-- One of a few choices, side by side, as the app's own segmented control looks; the one on is pressed. -->
<template>
  <div class="tr-seg" role="group" :aria-label="label">
    <button v-for="o in options" :key="o.value" type="button" :aria-pressed="String(o.value === modelValue)" @click="$emit('update:modelValue', o.value)">
      {{ o.title }}
    </button>
  </div>
</template>

<script setup>
  defineProps({
    modelValue: { type: String, required: true },
    /** [{ value, title }] */
    options: { type: Array, required: true },
    label: { type: String, required: true },
  })
  defineEmits(['update:modelValue'])
</script>

<style scoped>
  .tr-seg { display: inline-flex; flex: none; border: thin solid rgba(var(--v-border-color), 0.24); border-radius: 4px; overflow: hidden; }
  .tr-seg button {
    height: 30px; padding: 0 12px; border: 0; background: transparent; font: inherit; font-size: 0.75rem; font-weight: 500;
    letter-spacing: 0.05em; text-transform: uppercase; white-space: nowrap; cursor: pointer; color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .tr-seg button + button { border-left: thin solid rgba(var(--v-border-color), 0.12); }
  .tr-seg button[aria-pressed='true'] {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); background: rgba(var(--v-theme-secondary), 0.14);
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-secondary));
  }
  .tr-seg button:focus-visible { outline: 2px solid rgb(var(--v-theme-on-surface)); outline-offset: -2px; }
</style>
