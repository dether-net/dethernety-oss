<script setup lang="ts">
  import { computed } from 'vue'

  // A count whose source failed to load is null and shows as a dash, never as 0.
  const props = defineProps<{
    models: number | null
    controls: number | null
    unfinishedIssues: number | null
  }>()

  const show = (n: number | null): string => (n === null ? '–' : String(n))

  const items = computed(() => [
    { label: props.models === 1 ? 'model' : 'models', value: show(props.models), icon: 'mdi-vector-polyline' },
    { label: props.controls === 1 ? 'control' : 'controls', value: show(props.controls), icon: 'mdi-shield-sword-outline' },
    { label: props.unfinishedIssues === 1 ? 'unfinished issue' : 'unfinished issues', value: show(props.unfinishedIssues), icon: 'mdi-alert-outline' },
  ])
</script>

<template>
  <div class="d-flex flex-wrap ga-6 text-medium-emphasis">
    <span v-for="item in items" :key="item.icon" class="d-flex align-center">
      <v-icon class="mr-2" color="secondary" :icon="item.icon" size="small" />
      <span
        :aria-label="item.value === '–' ? 'not available' : undefined"
        class="text-high-emphasis font-weight-bold mr-1"
        :title="item.value === '–' ? 'Couldn’t load' : undefined"
      >{{ item.value }}</span>
      {{ item.label }}
    </span>
  </div>
</template>
