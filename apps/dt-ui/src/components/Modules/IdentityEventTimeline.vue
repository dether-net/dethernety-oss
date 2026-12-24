<script setup lang="ts">
  import { computed } from 'vue'
  import type { ClassIdentityEvent } from '@dethernety/dt-core'
  import { useClassIdentityStore, type EventKindFilter, type EventWindow } from '@/stores/classIdentityStore'
  import { useModulesStore } from '@/stores/modulesStore'
  import { formatRelative } from '@/utils/relativeTime'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'

  // The first read is the page's, when the Operations tab opens; each change of a filter reads again.
  const pollingEnabled = defineModel<boolean>('pollingEnabled', { required: true })

  const classIdentityStore = useClassIdentityStore()
  const modulesStore = useModulesStore()

  const kindFilter = computed({
    get: () => classIdentityStore.filter.kind,
    set: (kind: EventKindFilter) => {
      classIdentityStore.setKindFilter(kind)
      classIdentityStore.fetchEvents()
    },
  })
  const moduleNameFilter = computed({
    get: () => classIdentityStore.filter.moduleName ?? null,
    set: (name: string | null) => {
      classIdentityStore.setModuleFilter(name ?? undefined)
      classIdentityStore.fetchEvents()
    },
  })
  const windowFilter = computed({
    get: () => classIdentityStore.filter.window,
    set: (window: EventWindow) => {
      classIdentityStore.setWindow(window)
      classIdentityStore.fetchEvents()
    },
  })

  const moduleNameOptions = computed(() =>
    Array.from(new Set(modulesStore.modules.map((m) => m.name))).sort()
  )

  const KIND_OPTIONS: Array<{ value: EventKindFilter; title: string }> = [
    { value: 'all', title: 'All' },
    { value: 'rebind', title: 'Rebinds' },
    { value: 'errors', title: 'Errors' },
    { value: 'orphan-revive', title: 'Orphan / revive' },
    { value: 'collision', title: 'Collisions' }
  ]
  const WINDOW_OPTIONS: Array<{ value: EventWindow; title: string }> = [
    { title: 'Last 1h', value: '1h' },
    { title: 'Last 24h', value: '24h' },
    { title: 'Any time', value: 'all' }
  ]

  // Only what failed or needs attention takes a colour.
  const kindClass = (kind: string): string | undefined => {
    if (kind === 'rebind-conflict' || kind === 'collision') return 'text-error'
    if (kind === 'orphan') return 'text-warning'
    return undefined
  }

  // Per-kind one-line summary: "what changed about which class".
  const eventDetail = (e: ClassIdentityEvent): string => {
    if (e.kind === 'rebind') return `${e.oldId ?? '?'} → ${e.newId ?? '?'}`
    if (e.kind === 'rebind-conflict') {
      return `wanted ${e.moduleDeclaredId ?? '?'}, db has ${e.dbId ?? '?'} (${e.policy ?? 'strict'})`
    }
    if (e.kind === 'collision') {
      return `${e.firstModuleName ?? '?'} ↔ ${e.secondModuleName ?? '?'} on ${e.collidingId ?? '?'}`
    }
    if (e.kind === 'orphan') return `reason: ${e.reason ?? 'unknown'}`
    if (e.kind === 'revive') return 're-introduced from metadata'
    return ''
  }

  // Bursts: same (kind, moduleName) within 2s collapse into one row with their number.
  type DisplayEvent = ClassIdentityEvent & { burst: number }
  const BURST_WINDOW_MS = 2000

  const displayEvents = computed<DisplayEvent[]>(() => {
    const out: DisplayEvent[] = []
    for (const e of classIdentityStore.filteredEvents) {
      const current = out.at(-1)
      if (
        current &&
        current.kind === e.kind &&
        current.moduleName === e.moduleName &&
        Math.abs(Date.parse(current.timestamp) - Date.parse(e.timestamp)) <= BURST_WINDOW_MS
      ) {
        current.burst += 1
      } else {
        out.push({ ...e, burst: 1 })
      }
    }
    return out
  })
</script>

<template>
  <div class="events">
    <div class="events-bar">
      <SegmentedControl
        label="Kind of event"
        :model-value="kindFilter"
        :options="KIND_OPTIONS"
        @update:model-value="value => (kindFilter = value as EventKindFilter)"
      />
      <v-select
        v-model="moduleNameFilter"
        aria-label="Module"
        class="events-select events-module"
        clearable
        density="compact"
        hide-details
        :items="moduleNameOptions"
        persistent-placeholder
        placeholder="All modules"
        variant="outlined"
      />
      <v-select
        v-model="windowFilter"
        aria-label="Time"
        class="events-select events-window"
        density="compact"
        hide-details
        :items="WINDOW_OPTIONS"
        variant="outlined"
      />
      <v-switch
        v-model="pollingEnabled"
        class="events-polling"
        color="secondary"
        density="compact"
        hide-details
        label="Refresh every 10s"
      />
    </div>

    <!-- A failed read keeps the events it had, with a note; with none to keep, the block takes their place. -->
    <p v-if="classIdentityStore.error && displayEvents.length > 0" class="events-note" role="alert">
      {{ classIdentityStore.error }} The list may be out of date.
    </p>

    <StateBlock v-if="classIdentityStore.error && displayEvents.length === 0" failed icon="mdi-alert-circle-outline" :title="classIdentityStore.error">
      <v-btn class="mt-3" color="secondary" variant="outlined" @click="classIdentityStore.fetchEvents()">Try again</v-btn>
    </StateBlock>
    <StateBlock
      v-else-if="displayEvents.length === 0 && classIdentityStore.lastFetch > 0"
      hint="The server keeps the last 1000 since it started."
      icon="mdi-timeline-text-outline"
      title="No events match these filters."
    />
    <v-virtual-scroll v-else class="events-list" :item-height="37" :items="displayEvents">
      <template #default="{ item }">
        <div class="event-row">
          <span class="event-time">{{ formatRelative(item.timestamp) }}</span>
          <span :class="['event-kind', kindClass(item.kind)]">{{ item.kind }}<span v-if="item.burst > 1" :title="`${item.burst} events within 2 seconds`"> ×{{ item.burst }}</span></span>
          <span class="event-what">
            <span v-if="item.moduleName" class="event-part">{{ item.moduleName }}</span>
            <span v-if="item.className" class="event-part event-class">{{ item.className }}</span>
            <span class="event-detail">{{ eventDetail(item) }}</span>
          </span>
        </div>
      </template>
    </v-virtual-scroll>
  </div>
</template>

<style scoped>
  /* As tall as the page's box: only the list scrolls, under its filters. */
  .events {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .events-bar {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 10px 12px;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* 30px, as the list pages' filters (ListPage/FilterMultiSelect.vue). */
  .events-select :deep(.v-field) {
    --v-input-control-height: 30px;
    font-size: 0.8125rem;
  }
  .events-select :deep(.v-field__input) {
    min-height: 30px;
    padding-top: 0;
    padding-bottom: 0;
    flex-wrap: nowrap;
  }
  .events-select :deep(.v-field__input > input) {
    align-self: center;
  }
  .events-select :deep(.v-field__append-inner),
  .events-select :deep(.v-field__clearable) {
    padding-top: 0;
    align-items: center;
  }
  .events-polling :deep(.v-label) {
    font-size: 0.8125rem;
  }
  .events-module {
    flex: 0 1 28ch;
    min-width: 18ch;
  }
  .events-window {
    flex: 0 0 16ch;
  }
  .events-polling {
    flex: none;
  }
  .events-note {
    flex: none;
    margin: 0;
    padding: 6px 12px;
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .events-list {
    flex: 1 1 0;
    min-height: 0;
  }
  .event-row {
    display: flex;
    gap: 12px;
    padding: 8px 12px;
    font-size: 0.875rem;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .event-time {
    flex: 0 0 9ch;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .event-kind {
    flex: 0 0 20ch;
  }
  .event-what {
    flex: 1 1 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .event-part {
    margin-right: 1.5ch;
  }
  .event-class {
    font-weight: 500;
  }
  .event-detail {
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
</style>
