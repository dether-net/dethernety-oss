<script setup lang="ts">
  // A data item's holders, read-only, in one line: "Stored in: … · Within boundary: … · Handled by: … (process)". With
  // `holdingLinks`, a holder's name asks to open the holding in Data holdings; else it is plain text.
  import { computed } from 'vue'
  import { useLinkValuesStore } from '@/stores/linkValuesStore'

  const props = withDefaults(defineProps<{ itemId: string, holdingLinks?: boolean }>(), { holdingLinks: false })
  const emit = defineEmits<{ open: [holderId: string] }>()

  const store = useLinkValuesStore()
  const groups = computed(() => store.holderListOf(props.itemId))
</script>

<template>
  <!-- Its owner may cap it and scroll it: with plain names, the line is itself a keyboard stop, so a long list can be
       reached and scrolled; with links, they are the stops. -->
  <p
    v-if="groups.length > 0"
    aria-label="Holders of this item"
    class="data-holders"
    role="group"
    :tabindex="holdingLinks ? undefined : 0"
  >
    <template v-for="(group, g) in groups" :key="group.label">
      <span v-if="g > 0" aria-hidden="true"> · </span>
      <span class="data-holders-label">{{ group.label }}:</span>{{ ' ' }}
      <template v-for="(holder, h) in group.holders" :key="holder.holderId">
        <span v-if="h > 0">, </span>
        <button
          v-if="holdingLinks"
          :aria-label="`${holder.holderName}${holder.suffix}: open in Data holdings, closing this dialog`"
          class="data-holder-link"
          :data-holder="holder.holderId"
          type="button"
          @click="emit('open', holder.holderId)"
        >{{ holder.holderName }}</button>
        <span v-else class="data-holder-name" :data-holder="holder.holderId">{{ holder.holderName }}</span>{{ holder.suffix }}
      </template>
    </template>
  </p>
</template>

<style scoped>
  .data-holders {
    margin: 0;
    font-size: 0.875rem;
  }
  .data-holders:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .data-holders-label {
    margin-inline-end: 4px;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  .data-holder-link {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .data-holder-link:hover,
  .data-holder-link:focus-visible {
    text-decoration: underline;
  }
</style>
