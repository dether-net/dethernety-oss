<script setup lang="ts">
  /**
   * The Issues page's side panel: how the listed issues spread over severity, status, model or due date, a bar for
   * each value. A row is a button that filters the list to its value, or lets go of it; several can be on. Only
   * severity has colours of its own, so the other bars are neutral.
   */
  import { computed, nextTick, ref } from 'vue'
  import type { IssueSeverity } from '@dethernety/dt-core'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import type { IssueSpreadBy, IssueSpreadRow } from '@/utils/issues/issueSpread'
  import { SEVERITY_COLOR } from '@/utils/issueSeverity'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import SidePanel from '@/components/ListPage/SidePanel.vue'

  const props = defineProps<{ rows: readonly IssueSpreadRow[] }>()
  const emit = defineEmits<{ toggle: [key: string] }>()
  const open = defineModel<boolean>('open', { required: true })
  const by = defineModel<IssueSpreadBy>('by', { required: true })

  const options = [
    { value: 'severity', title: ISSUE_COPY.colSeverity },
    { value: 'status', title: ISSUE_COPY.colStatus },
    { value: 'model', title: ISSUE_COPY.colModel },
    { value: 'due', title: ISSUE_COPY.colDue },
  ]
  const most = computed(() => Math.max(1, ...props.rows.map((r) => r.count)))
  const color = (key: string) => (by.value === 'severity' ? SEVERITY_COLOR[key as IssueSeverity] : undefined)
  const note = computed(() => (by.value === 'due' ? ISSUE_COPY.spreadDueNote : by.value === 'model' ? ISSUE_COPY.spreadModelNote : null))

  const body = ref<HTMLElement | null>(null)
  /** Pressing a row without issues does nothing, unless it is on. A model's then goes, and the focus moves to what is left. */
  const press = async (event: MouseEvent, row: IssueSpreadRow) => {
    if (row.count === 0 && !row.on) return
    const button = event.currentTarget as HTMLElement
    const hadFocus = document.activeElement === button
    emit('toggle', row.key)
    await nextTick()
    if (hadFocus && !button.isConnected) {
      const next = body.value?.querySelector<HTMLElement>('.issue-spread-row') ?? body.value?.querySelector<HTMLElement>('.issue-spread-by [aria-pressed="true"]')
      next?.focus()
    }
  }
</script>

<template>
  <SidePanel v-model:open="open" :hide-label="ISSUE_COPY.spreadHide" :show-label="ISSUE_COPY.spreadShow" :title="ISSUE_COPY.spreadTitle">
    <div ref="body" class="issue-spread">
      <SegmentedControl
        class="issue-spread-by"
        :label="ISSUE_COPY.spreadBy"
        :model-value="by"
        :options="options"
        @update:model-value="by = $event as IssueSpreadBy"
      />
      <p v-if="rows.length === 0" class="issue-spread-note">{{ ISSUE_COPY.filteredEmpty }}</p>
      <ul v-else class="issue-spread-rows">
        <li v-for="row in rows" :key="row.key">
          <button
            :aria-disabled="row.count === 0 && !row.on ? 'true' : undefined"
            :aria-label="ISSUE_COPY.spreadRow(row.label, row.count)"
            :aria-pressed="row.on ? 'true' : 'false'"
            class="issue-spread-row"
            :data-spread="row.key"
            type="button"
            @click="press($event, row)"
          >
            <span class="issue-spread-label" :title="row.label">{{ row.label }}</span>
            <span class="issue-spread-count">{{ row.count }}</span>
            <span class="issue-spread-track">
              <span
                v-if="row.count > 0"
                :class="['issue-spread-bar', color(row.key) ? `bg-${color(row.key)}` : 'issue-spread-bar--plain']"
                :style="{ width: `${(row.count / most) * 100}%` }"
              />
            </span>
          </button>
        </li>
      </ul>
      <p v-if="note" class="issue-spread-note">{{ note }}</p>
    </div>
  </SidePanel>
</template>

<style scoped>
  .issue-spread {
    padding: 10px 8px 12px;
  }
  .issue-spread-by {
    display: flex;
  }
  /* Four choices in the panel's width: they share it, closer set than in the bar. */
  .issue-spread-by :deep(button) {
    flex: 1 1 auto;
    padding: 0 4px;
    letter-spacing: 0.02em;
  }
  .issue-spread-rows {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  .issue-spread-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 8px;
    width: 100%;
    padding: 6px 8px 8px;
    border: 0;
    border-radius: 4px;
    background: none;
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    color: rgb(var(--v-theme-on-surface));
    cursor: pointer;
  }
  .issue-spread-row:hover:not([aria-disabled='true']) {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  .issue-spread-row[aria-pressed='true'],
  .issue-spread-row[aria-pressed='true']:hover {
    background: rgba(var(--v-theme-secondary), 0.25);
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-secondary));
  }
  .issue-spread-row:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .issue-spread-row[aria-disabled='true'] {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    cursor: default;
  }
  .issue-spread-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .issue-spread-count {
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .issue-spread-track {
    grid-column: 1 / -1;
    height: 6px;
    border-radius: 3px;
    background: rgba(var(--v-theme-on-surface), 0.08);
    overflow: hidden;
  }
  /* A count of one still shows beside a very long bar; the outline lifts the darker severity colours off the track. */
  .issue-spread-bar {
    display: block;
    min-width: 4px;
    box-shadow: inset 0 0 0 1px rgba(var(--v-theme-on-surface), 0.55);
    height: 100%;
    border-radius: 3px;
  }
  .issue-spread-bar--plain {
    background: rgba(var(--v-theme-on-surface), 0.55);
  }
  .issue-spread-note {
    margin: 8px 8px 0;
    opacity: 0.7;
    font-size: 0.75rem;
  }
</style>
