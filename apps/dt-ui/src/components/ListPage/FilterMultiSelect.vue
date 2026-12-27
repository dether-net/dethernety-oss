<script setup lang="ts">
  // A filter bar's compact select of any number of values: "All" while none is chosen, else the first one and how many
  // more. `searchable` lets a long list be typed into, and there an item's `count` stands at the end of its line. `block`
  // makes it as wide as its place.
  interface Item { value: string, title: string, count?: number }

  defineProps<{ modelValue: string[], items: Item[], label: string, searchable?: boolean, block?: boolean }>()
  const emit = defineEmits<{ 'update:modelValue': [values: string[]] }>()
</script>

<template>
  <v-autocomplete
    v-if="searchable"
    :aria-label="label"
    :class="['filter-select', { 'filter-select--block': block }]"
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
    <template v-if="items.some(item => item.count !== undefined)" #item="{ item, props: itemProps }">
      <v-list-item v-bind="itemProps" role="option">
        <template #prepend="{ isSelected }">
          <v-checkbox-btn aria-hidden="true" :model-value="isSelected" :ripple="false" tabindex="-1" @click.prevent />
        </template>
        <template #append><span class="filter-count">{{ item.count }}</span></template>
      </v-list-item>
    </template>
  </v-autocomplete>
  <v-select
    v-else
    :aria-label="label"
    :class="['filter-select', { 'filter-select--block': block }]"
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

<style scoped src="./filterSelect.css"></style>
