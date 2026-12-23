<script setup lang="ts">
  // A filter bar's search field: it asks for the text at each keystroke, and Esc clears it. Esc in an empty field is
  // left to whatever is around it.
  const props = defineProps<{ modelValue: string, label: string }>()
  const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

  const onEsc = (event: KeyboardEvent) => {
    if (props.modelValue === '') return
    event.stopPropagation()
    emit('update:modelValue', '')
  }
</script>

<template>
  <input
    :aria-label="label"
    class="filter-search"
    :placeholder="label"
    :style="{ '--search-chars': label.length }"
    type="search"
    :value="modelValue"
    @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    @keydown.esc="onEsc"
  >
</template>

<style scoped>
  /*
   * It grows into the row's free room: never narrower than its whole placeholder (a character more, plus its padding
   * and border), at most a dozen characters wider.
   */
  .filter-search {
    flex: 1 1 auto;
    min-width: calc((var(--search-chars) + 1) * 1ch + 18px);
    max-width: calc((var(--search-chars) + 12) * 1ch + 18px);
    padding: 4px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 4px;
    font: inherit;
    font-size: 0.8125rem;
    color: inherit;
    background: transparent;
  }
  .filter-search:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
</style>
