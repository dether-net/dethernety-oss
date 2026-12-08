<script setup lang="ts">
  import { computed } from 'vue'
  import type { RecentModel } from '@/composables/useRecentModels'
  import { formatRelative } from '@/utils/relativeTime'

  /** How many recently opened models the card lists. */
  const SHOWN = 6

  const props = defineProps<{
    recent: readonly RecentModel[]
    loading: boolean
    /** The model list failed to load, so the stored list could not be checked against it. */
    failed: boolean
  }>()

  const emit = defineEmits<{
    (e: 'open-model'): void
    (e: 'retry'): void
  }>()

  const shown = computed(() => props.recent.slice(0, SHOWN))
  const exactTime = (iso: string): string => new Date(iso).toLocaleString()
</script>

<template>
  <v-sheet
    class="pa-4 opacity-80 border-thin rounded-lg elevation-3 h-100"
    color="background"
  >
    <h3 class="d-flex align-center mb-2 text-title-large">
      <v-icon class="mr-2" color="secondary" icon="mdi-history" />
      Continue where you left off
    </h3>

    <v-skeleton-loader v-if="loading" type="list-item@4" color="transparent" />

    <template v-else>
      <v-list v-if="shown.length > 0" bg-color="transparent" density="compact" class="pa-0">
        <v-list-item
          v-for="model in shown"
          :key="model.id"
          prepend-icon="mdi-vector-polyline"
          rounded="lg"
          :to="{ path: '/dataflow', query: { id: model.id } }"
        >
          <v-list-item-title :title="model.name">{{ model.name || 'Untitled model' }}</v-list-item-title>
          <template #append>
            <span class="ml-3 text-body-small text-medium-emphasis text-no-wrap" :title="exactTime(model.openedAt)">
              opened {{ formatRelative(model.openedAt) }}
            </span>
          </template>
        </v-list-item>
      </v-list>

      <div v-if="failed" class="d-flex align-center flex-wrap ga-3 py-2">
        <span class="text-medium-emphasis">Couldn’t load your models.</span>
        <v-btn color="secondary" prepend-icon="mdi-refresh" size="small" variant="tonal" @click="emit('retry')">
          Retry
        </v-btn>
      </div>

      <div v-else-if="shown.length === 0" class="py-4">
        <p class="text-medium-emphasis mb-3">Models you open appear here.</p>
        <v-btn color="secondary" prepend-icon="mdi-folder-open-outline" variant="tonal" @click="emit('open-model')">
          Open model
        </v-btn>
      </div>
    </template>
  </v-sheet>
</template>
