<script setup lang="ts">
  // The Not linked view's table: flow ends that send or receive a data item they hold no link to, grouped as the
  // Data holdings view groups. It shows what its owner gives it and says what was asked; it reads and writes nothing.
  import type { HintRow } from '@/stores/linkValuesStore'

  /** A hint as listed: linked by this view since the list was taken, it stays, marked. */
  export interface HintListRow extends HintRow {
    linked: boolean
    classification: string
  }
  export interface HintGroup {
    key: string
    name: string
    icon: string | null
    detail: string
    rows: HintListRow[]
  }

  const props = defineProps<{
    groups: HintGroup[]
    groupBy: 'holder' | 'item'
    ticks: Set<string>
    /** A module records values: a linked row offers to record them. */
    recordsValues: boolean
    /** A Link is being saved: nothing more can be linked meanwhile. */
    busy: boolean
  }>()
  const emit = defineEmits<{
    tick: [keys: string[], on: boolean]
    link: [keys: string[]]
    record: [row: HintListRow]
  }>()

  /** "receives by Pay, sends by Settle". */
  const why = (row: HintRow): string => row.via.map(v => `${v.role} by ${v.flowName}`).join(', ')
  const open = (group: HintGroup) => group.rows.filter(row => !row.linked)
  const groupState = (group: HintGroup) => {
    const rows = open(group)
    const n = rows.filter(row => props.ticks.has(row.key)).length
    return { checked: n > 0 && n === rows.length, indeterminate: n > 0 && n < rows.length, empty: rows.length === 0 }
  }
  const rowName = (row: HintRow) => (props.groupBy === 'holder' ? row.itemName : row.holderName)
</script>

<template>
  <table class="lht-table">
    <caption class="lht-sr">Flow ends not linked to a data item they send or receive</caption>
    <thead>
      <tr>
        <th class="lht-col-tick" scope="col"><span class="lht-sr">Tick</span></th>
        <th scope="col">{{ groupBy === 'holder' ? 'Data item' : 'Holder' }}</th>
        <th v-if="groupBy === 'holder'" class="lht-col-class" scope="col">Classification</th>
        <th v-else class="lht-col-zone" scope="col">Zone</th>
        <th scope="col">By flow</th>
        <th class="lht-col-action" scope="col"><span class="lht-sr">Link</span></th>
      </tr>
    </thead>
    <tbody v-for="group in groups" :key="group.key">
      <tr class="lht-group">
        <th colspan="5" scope="rowgroup">
          <input
            :aria-label="`Tick the ${open(group).length} not linked in ${group.name}`"
            :checked="groupState(group).checked"
            class="lht-group-tick"
            :disabled="groupState(group).empty || busy"
            :indeterminate="groupState(group).indeterminate"
            type="checkbox"
            @change="emit('tick', open(group).map(row => row.key), ($event.target as HTMLInputElement).checked)"
          >
          <v-icon v-if="group.icon" aria-hidden="true" class="lht-group-icon" :icon="group.icon" size="small" />
          <span class="lht-group-name">{{ group.name }}</span>
          <span v-if="group.detail" class="lht-faint lht-group-detail">{{ group.detail }}</span>
        </th>
      </tr>
      <tr
        v-for="row in group.rows"
        :key="row.key"
        :class="['lht-row', { 'lht-row--linked': row.linked }]"
        :data-holder="row.holderId"
        :data-item="row.itemId"
      >
        <td class="lht-tick-cell">
          <input
            :aria-label="`Tick ${row.itemName} at ${row.holderName}`"
            :checked="ticks.has(row.key)"
            class="lht-tick"
            :disabled="row.linked || busy"
            type="checkbox"
            @change="emit('tick', [row.key], ($event.target as HTMLInputElement).checked)"
          >
        </td>
        <th class="lht-name" scope="row">{{ rowName(row) }}</th>
        <td v-if="groupBy === 'holder'" class="lht-class">{{ row.classification }}</td>
        <td v-else class="lht-zone">{{ row.zone }}</td>
        <td class="lht-why">{{ why(row) }}</td>
        <td class="lht-action">
          <template v-if="row.linked">
            <span class="lht-linked">Linked</span>
            <button
              v-if="recordsValues"
              class="lht-text-btn lht-record"
              type="button"
              @click="emit('record', row)"
            >Record values</button>
          </template>
          <button
            v-else
            :aria-label="`Link ${row.itemName} as ${row.recordsAs} ${row.holderName}`"
            class="lht-text-btn lht-link"
            :disabled="busy"
            type="button"
            @click="emit('link', [row.key])"
          >Link as {{ row.recordsAs }}</button>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
  .lht-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .lht-sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .lht-table th,
  .lht-table td {
    padding: 4px 8px;
    text-align: start;
    vertical-align: middle;
  }
  .lht-col-tick { width: 32px; }
  .lht-col-class { width: 220px; }
  .lht-col-zone { width: 180px; }
  .lht-col-action { width: 190px; }
  .lht-group th {
    padding-top: 10px;
    font-weight: 500;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .lht-group-icon,
  .lht-group-tick { margin-inline-end: 6px; }
  .lht-faint,
  .lht-group-detail {
    margin-inline-start: 8px;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    font-weight: 400;
  }
  .lht-name { font-weight: 400; }
  .lht-why { color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)); }
  .lht-row--linked .lht-name,
  .lht-row--linked .lht-why { opacity: 0.7; }
  .lht-linked { margin-inline-end: 8px; }
  .lht-text-btn {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .lht-text-btn:disabled {
    cursor: default;
    opacity: 0.5;
  }
  .lht-text-btn:hover:not(:disabled),
  .lht-text-btn:focus-visible { text-decoration: underline; }
</style>
