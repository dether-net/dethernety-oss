<script setup lang="ts">
  // The trust zone of a boundary as a field. It always shows a zone: the boundary's own with a filled square, one it
  // inherits or is only read as in italics with a dashed one. "Inherit from the parent" takes its own away. The label,
  // the look and the rest of the field's props are the host's.
  import type { Zone } from '@dethernety/dt-core'
  import type { EffectiveZone } from '@/utils/effectiveZone'
  import { INHERIT, ZONE_CHOICES, ZONE_COLOR, ZONE_LABEL, zoneOfChoice, type ZoneChoice } from '@/utils/zoneColor'

  defineProps<{
    /** The boundary's own zone; null when it has none. */
    own: Zone | null
    /** The zone it has with what it inherits. */
    zone: EffectiveZone
  }>()
  const emit = defineEmits<{ 'update:own': [zone: Zone | null] }>()
</script>

<template>
  <v-select
    class="zone-select"
    hide-details
    :items="ZONE_CHOICES"
    :menu-props="{ maxHeight: 480 }"
    :model-value="own ?? INHERIT"
    @update:model-value="emit('update:own', zoneOfChoice($event as ZoneChoice))"
  >
    <template #selection>
      <span
        aria-hidden="true"
        :class="['zone-square', zone.source === 'default' ? 'text-warning' : `text-${ZONE_COLOR[zone.zone]}`, { 'zone-square--own': own !== null }]"
      />
      <span :class="['text-truncate', { 'zone-soft': own === null }]">{{ ZONE_LABEL[zone.zone] }}</span>
    </template>
    <template #item="{ props: itemProps, internalItem }">
      <v-list-subheader v-if="internalItem.raw.type === 'subheader'">{{ internalItem.raw.title }}</v-list-subheader>
      <v-list-item v-else v-bind="itemProps" :subtitle="internalItem.raw.subtitle" />
    </template>
  </v-select>
</template>

<style scoped>
  .zone-select :deep(.v-select__selection) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }
  .zone-soft {
    font-style: italic;
    opacity: 0.8;
  }
  .zone-square {
    flex: none;
    width: 12px;
    height: 12px;
    border: 1px dashed currentColor;
    border-radius: 3px;
  }
  .zone-square--own {
    border-style: solid;
    background: currentColor;
  }
</style>
