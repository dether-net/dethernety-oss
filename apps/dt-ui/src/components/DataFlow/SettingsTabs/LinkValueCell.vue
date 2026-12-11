<script setup lang="ts">
  // One holding detail of a data item the selected holder holds, in the Data tab. Interactive states are a plain button
  // that opens the expanded view on the item, at this field; loading and a failed read are not interactive.
  import { computed } from 'vue'
  import type { LinkCellState, LinkColumn } from '@/stores/linkValuesStore'

  interface Props {
    state: LinkCellState
    column: LinkColumn
    itemId: string
    itemName: string
    holderName: string
  }
  const props = defineProps<Props>()
  const emit = defineEmits<{ open: [] }>()

  const interactive = computed(() => props.state.kind !== 'loading' && props.state.kind !== 'error')

  /** What the cell says, read aloud after "<label> › <title> for <item> on <holder>:". */
  const spoken = computed((): string => {
    const state = props.state
    switch (state.kind) {
      case 'loading': return 'loading'
      case 'error': return 'could not be read'
      case 'gap': return 'Not recorded'
      case 'optional': return 'nothing recorded; a hint, not a gap'
      case 'incomplete': return `${state.text}, ${state.note}`
      case 'value': return state.text
    }
    return ''
  })

  const ariaLabel = computed(() =>
    `${props.column.label} › ${props.column.title} for ${props.itemName} on ${props.holderName}: ${spoken.value}${interactive.value ? ', open to edit' : ''}`,
  )

  /** The full text, for the tooltip a truncated cell needs. */
  const tooltip = computed((): string => {
    const state = props.state
    switch (state.kind) {
      case 'loading': return 'Loading holding details'
      case 'error': return 'Holding details could not be read'
      case 'gap': return 'Not recorded'
      case 'optional': return state.hint ?? 'Nothing recorded'
      case 'incomplete': return `${state.text}: ${state.note}`
      case 'value': return state.text
    }
    return ''
  })

  const ringed = computed(() => props.state.kind === 'gap' || (props.state.kind === 'incomplete' && props.state.ringed))
</script>

<template>
  <span
    v-if="state.kind === 'loading'"
    aria-busy="true"
    :aria-label="ariaLabel"
    class="link-cell text-medium-emphasis"
    role="img"
  >…</span>
  <span
    v-else-if="state.kind === 'error'"
    :aria-label="ariaLabel"
    class="link-cell text-medium-emphasis"
    role="img"
    :title="tooltip"
  >?</span>
  <v-tooltip v-else location="top" :text="tooltip">
    <template #activator="{ props: tooltipProps }">
      <button
        v-bind="tooltipProps"
        :aria-label="ariaLabel"
        :class="['link-cell', 'link-cell--button', 'text-none', { 'link-cell--ring': ringed }]"
        :data-item-id="itemId"
        :data-key="column.key"
        data-link-opener="cell"
        type="button"
        @click="emit('open')"
      >
        <template v-if="state.kind === 'gap'">
          <span class="link-cell__text">Not recorded</span>
        </template>
        <template v-else-if="state.kind === 'optional'">
          <span class="link-cell__text text-medium-emphasis">—</span>
        </template>
        <template v-else-if="state.kind === 'incomplete'">
          <span class="link-cell__text">{{ state.text }}</span>
          <span class="link-cell__note text-medium-emphasis">{{ state.note }}</span>
        </template>
        <template v-else-if="state.kind === 'value'">
          <span class="link-cell__text">{{ state.text }}</span>
        </template>
      </button>
    </template>
  </v-tooltip>
</template>

<style scoped>
  /* The cell fills its column, whose width the table sets. */
  .link-cell {
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .link-cell--button {
    height: auto;
    padding: 2px 6px;
    text-align: left;
    border-radius: 4px;
    background: none;
    border: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .link-cell--button:hover,
  .link-cell--button:focus-visible {
    background: rgba(var(--v-theme-on-surface), 0.08);
  }
  .link-cell--button:focus-visible {
    outline: 2px solid rgb(var(--v-theme-secondary));
    outline-offset: 1px;
  }
  .link-cell--ring {
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-warning));
  }
  .link-cell__text,
  .link-cell__note {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .link-cell__note {
    font-size: 0.75rem;
  }
</style>
