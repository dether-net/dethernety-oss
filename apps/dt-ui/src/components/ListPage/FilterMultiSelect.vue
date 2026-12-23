<script setup lang="ts">
  // A filter bar's compact select of any number of values: "All" while none is chosen, else the first one and how many
  // more. `searchable` lets a long list be typed into.
  interface Item { value: string, title: string }

  defineProps<{ modelValue: string[], items: Item[], label: string, searchable?: boolean }>()
  const emit = defineEmits<{ 'update:modelValue': [values: string[]] }>()
</script>

<template>
  <v-autocomplete
    v-if="searchable"
    :aria-label="label"
    class="filter-select"
    density="compact"
    hide-details
    :items="items"
    :model-value="modelValue"
    multiple
    persistent-placeholder
    placeholder="All"
    variant="outlined"
    @update:model-value="emit('update:modelValue', $event as string[])"
  >
    <template #selection="{ item, index }">
      <span v-if="index === 0" class="text-truncate">{{ item.title }}</span>
      <span v-else-if="index === 1" class="filter-more">+{{ modelValue.length - 1 }}</span>
    </template>
  </v-autocomplete>
  <v-select
    v-else
    :aria-label="label"
    class="filter-select"
    density="compact"
    hide-details
    :items="items"
    :model-value="modelValue"
    multiple
    persistent-placeholder
    placeholder="All"
    variant="outlined"
    @update:model-value="emit('update:modelValue', $event as string[])"
  >
    <template #selection="{ item, index }">
      <span v-if="index === 0" class="text-truncate">{{ item.title }}</span>
      <span v-else-if="index === 1" class="filter-more">+{{ modelValue.length - 1 }}</span>
    </template>
  </v-select>
</template>

<style scoped>
  /* As wide as its value needs, from a floor, so "All" never stretches across the bar. */
  .filter-select {
    flex: 0 1 auto;
    min-width: 150px;
    max-width: 240px;
  }
  .filter-select :deep(.v-field) {
    --v-input-control-height: 30px;
    font-size: 0.8125rem;
  }
  .filter-select :deep(.v-field__input) {
    min-height: 30px;
    padding-top: 0;
    padding-bottom: 0;
    flex-wrap: nowrap;
  }
  /* A select's input, which holds the "All" placeholder, is positioned absolutely at the top of the field (Vuetify's
     select CSS), where the autocomplete's sits in the flow, centred: centring it lines the placeholders up. */
  .filter-select :deep(.v-field__input > input) {
    align-self: center;
  }
  .filter-select :deep(.v-field__append-inner) {
    padding-top: 0;
    align-items: center;
  }
  .filter-more {
    margin-inline-start: 4px;
    font-size: 0.8125rem;
    white-space: nowrap;
    opacity: 0.7;
  }
</style>
