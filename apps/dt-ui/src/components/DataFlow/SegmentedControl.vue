<script setup lang="ts">
  // One labelled group of buttons, one of them on: a filter's choices side by side. Each says whether it is on
  // (aria-pressed), and pressing one asks for its value.
  interface Option { value: string, title: string, class?: string }

  defineProps<{ modelValue: string, options: Option[], label: string }>()
  const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div :aria-label="label" class="seg" role="group">
    <button
      v-for="option in options"
      :key="option.value"
      :aria-pressed="option.value === modelValue ? 'true' : 'false'"
      :class="[option.class, { 'seg-on': option.value === modelValue }]"
      type="button"
      @click="emit('update:modelValue', option.value)"
    >{{ option.title }}</button>
  </div>
</template>

<style scoped>
  .seg {
    display: inline-flex;
    flex: none;
    border: thin solid rgba(var(--v-border-color), 0.24);
    border-radius: 4px;
    overflow: hidden;
  }
  .seg button {
    height: 30px;
    padding: 0 12px;
    font: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    white-space: nowrap;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    background: transparent;
    border: 0;
    cursor: pointer;
  }
  .seg button + button {
    border-left: thin solid rgba(var(--v-border-color), 0.12);
  }
  /* The one on: tinted in the secondary colour, its text at full emphasis. */
  .seg button.seg-on {
    color: rgb(var(--v-theme-on-surface));
    background: rgba(var(--v-theme-secondary), 0.28);
  }
  .seg button:focus-visible {
    outline: 2px solid rgb(var(--v-theme-secondary));
    outline-offset: -2px;
  }
</style>
