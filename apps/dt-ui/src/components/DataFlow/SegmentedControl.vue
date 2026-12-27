<script setup lang="ts">
  // One labelled group of buttons, one of them on: a filter's choices side by side. Each says whether it is on
  // (aria-pressed), and pressing one asks for its value.
  interface Option { value: string, title: string, class?: string, icon?: string }

  defineProps<{ modelValue: string, options: Option[], label: string, disabled?: boolean }>()
  const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div :aria-label="label" class="seg" role="group">
    <button
      v-for="option in options"
      :key="option.value"
      :aria-pressed="option.value === modelValue ? 'true' : 'false'"
      :class="[option.class, { 'seg-on': option.value === modelValue }]"
      :disabled="disabled"
      type="button"
      @click="emit('update:modelValue', option.value)"
    ><v-icon v-if="option.icon" class="mr-1" :icon="option.icon" size="16" />{{ option.title }}</button>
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
  .seg button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .seg button + button {
    border-left: thin solid rgba(var(--v-border-color), 0.12);
  }
  /* The one on: in the secondary colour, outlined and lightly tinted with it. Its text is the secondary text colour
     (styles/main.scss), which reads about 5.1:1 on the tint over the page blue-grey and more over the dark surface;
     plain secondary would fall below 4:1. The outline is an inset shadow, so the segment keeps its size. */
  .seg button.seg-on {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font-weight: 600;
    background: rgba(var(--v-theme-secondary), 0.14);
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-secondary));
  }
  /* The light theme's secondary is a dark grey on its blue-grey surface (about 1.4:1): the on-surface colour there. */
  .v-theme--light .seg button.seg-on {
    color: rgb(var(--v-theme-on-surface));
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-on-surface));
  }
  .seg button:focus-visible {
    outline: 2px solid rgb(var(--v-theme-secondary));
    outline-offset: -2px;
  }
</style>
