<script setup lang="ts" generic="T extends FindingRow">
  // A finding's name in a table's cell, on one line: its provenance, the name (cut, whole in its tooltip) as a link that
  // opens the finding, and its badge.
  import LifecycleBadge from '@/components/Disposition/LifecycleBadge.vue'
  import { useFindingDisposition, type FindingType } from '@/composables/useFindingDisposition'
  import { findingName, type FindingRow } from '@/utils/findingRows'

  const { provenanceInfo } = useFindingDisposition()

  defineProps<{ item: T, findingType: FindingType }>()
  const emit = defineEmits<{ open: [id: string] }>()
</script>

<template>
  <div class="finding-name-line d-flex align-center">
    <v-tooltip v-if="provenanceInfo(item).kind !== 'none'" location="top" :text="provenanceInfo(item).tooltip">
      <template #activator="{ props: tooltipProps }">
        <v-icon
          v-bind="tooltipProps"
          class="mr-2 finding-provenance"
          :color="provenanceInfo(item).iconColor"
          :icon="provenanceInfo(item).iconName"
          size="18"
        />
      </template>
    </v-tooltip>
    <v-tooltip location="top" :text="findingName(item)">
      <template #activator="{ props: nameProps }">
        <button
          v-bind="nameProps"
          :aria-label="`Open ${findingName(item)}`"
          class="text-truncate name-link"
          :data-finding-id="item.id"
          type="button"
          @click="emit('open', item.id)"
        >{{ findingName(item) }}</button>
      </template>
    </v-tooltip>
    <span class="ml-2 finding-badge"><LifecycleBadge :finding-type="findingType" inline :item="item" /></span>
  </div>
</template>

<style scoped src="../DataFlow/SettingsTabs/nameLink.css"></style>

<style scoped>
  .finding-name-line {
    min-width: 0;
  }
  .finding-provenance {
    flex: none;
  }
  .finding-badge {
    flex: none;
    display: inline-flex;
    align-items: center;
  }
</style>
