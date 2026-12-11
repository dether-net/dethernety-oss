<script setup lang="ts">
  import { computed, watch } from 'vue'

  // The settings tabs' compact pager, in a table's #bottom in place of its default footer: the page size, the range
  // shown, Previous and Next. The table and the pager share the page and the page size; the pager is told the length.
  interface Props {
    page: number;
    itemsPerPage: number;
    length: number;
  }

  const props = defineProps<Props>()

  const emit = defineEmits<{
    'update:page': [page: number];
    'update:itemsPerPage': [size: number];
  }>()

  const pageSizes = [
    { value: 5, title: '5' },
    { value: 10, title: '10' },
    { value: 25, title: '25' },
    { value: 50, title: '50' },
    { value: -1, title: 'All' },
  ]

  const pageCount = computed(() => (props.itemsPerPage > 0 ? Math.max(1, Math.ceil(props.length / props.itemsPerPage)) : 1))
  const rangeText = computed(() => {
    if (props.length === 0) return '0 of 0'
    if (props.itemsPerPage <= 0) return `1–${props.length} of ${props.length}`
    const from = (props.page - 1) * props.itemsPerPage + 1
    const to = Math.min(props.length, props.page * props.itemsPerPage)
    return `${from}–${to} of ${props.length}`
  })
  const setPageSize = (size: number) => {
    emit('update:itemsPerPage', size)
    emit('update:page', 1)
  }
  // A search, a filter or a delete can leave the page past the last one, and so can a tab that keeps its page while its
  // table is gone (no element selected) and shows it again for fewer items: checked from the first render on.
  watch([() => props.page, pageCount], ([current, count]) => {
    if (current > count) emit('update:page', count)
  }, { immediate: true })
</script>

<template>
  <div class="table-pager text-body-medium">
    <span class="text-medium-emphasis">Items per page</span>
    <v-select
      aria-label="Items per page"
      class="table-pager-size"
      density="compact"
      hide-details
      :items="pageSizes"
      :model-value="itemsPerPage"
      variant="plain"
      @update:model-value="setPageSize"
    />
    <span class="table-pager-range">{{ rangeText }}</span>
    <span class="table-pager-nav">
      <v-btn
        aria-label="Previous page"
        :disabled="page <= 1"
        icon="mdi-chevron-left"
        size="30"
        variant="text"
        @click="emit('update:page', page - 1)"
      />
      <v-btn
        aria-label="Next page"
        :disabled="page >= pageCount"
        icon="mdi-chevron-right"
        size="30"
        variant="text"
        @click="emit('update:page', page + 1)"
      />
    </span>
  </div>
</template>

<style scoped>
  .table-pager {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    min-height: 38px;
    padding: 0 8px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .table-pager-size {
    flex: none;
    width: 64px;
  }
  /* The range sits apart from the page size; the two arrows sit together as one control. */
  .table-pager-range {
    margin-left: 8px;
  }
  .table-pager-nav {
    display: inline-flex;
    gap: 2px;
  }
</style>
