<script setup lang="ts">
  /**
   * The Issues page's table: one native table sized by its content, the name taking what the other columns leave, with
   * a sticky header and one body per group. A row's name is the button that expands it; its checkbox ticks it and
   * never expands it. The page owns the state and gives the expanded row's content in the `detail` slot.
   */
  import { computed } from 'vue'
  import { useDate } from 'vuetify'
  import type { IssueRecord } from '@dethernety/dt-core'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { SEVERITY_COLOR } from '@/utils/issueSeverity'
  import { ISSUE_COPY, SEVERITY_LABELS } from '@/utils/issues/issueCopy'
  import { isIssueOverdue, modelLabel, type CappedGroup, type IssueSort, type IssueSortKey } from '@/utils/issues/issueFilters'
  import { linksSummary } from '@/utils/issues/issueLinks'
  import { statusLabel, timeAgo } from '@/utils/issues/issueText'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'

  const props = defineProps<{
    /** Each with the rows to draw and its full count. */
    groups: CappedGroup[]
    /** Whether the Model column shows. */
    showModel: boolean
    /** Today, as `todayLocal()` gives it: what overdue is measured against. */
    today: string
  }>()
  const sort = defineModel<IssueSort>('sort', { required: true })
  const expanded = defineModel<string[]>('expanded', { required: true })
  /** The groups folded away, by their key. */
  const collapsed = defineModel<string[]>('collapsed', { required: true })
  const selected = defineModel<string[]>('selected', { required: true })
  defineSlots<{ detail(props: { issue: IssueRecord }): unknown }>()

  const adapter = useDate()

  interface Column {
    key: 'select' | 'name' | 'severity' | 'model' | 'status' | 'owner' | 'due' | 'links' | 'expand'
    /** The heading; the checkbox and expand columns have an empty cell. */
    title?: string
    /** The order its heading sorts by, when it sorts. */
    sort?: IssueSortKey
  }
  /** The columns in order: the one source for the headings and the full-width cells' span. Widths come from the CSS. */
  const COLUMNS: readonly Column[] = [
    { key: 'select' },
    { key: 'name', title: ISSUE_COPY.colIssue, sort: 'name' },
    { key: 'severity', title: ISSUE_COPY.colSeverity, sort: 'severity' },
    { key: 'model', title: ISSUE_COPY.colModel, sort: 'model' },
    { key: 'status', title: ISSUE_COPY.colStatus, sort: 'status' },
    { key: 'owner', title: ISSUE_COPY.colOwner, sort: 'owner' },
    { key: 'due', title: ISSUE_COPY.colDue, sort: 'dueDate' },
    { key: 'links', title: ISSUE_COPY.colLinks },
    { key: 'expand' },
  ]
  const columns = computed(() => COLUMNS.filter((c) => c.key !== 'model' || props.showModel))
  const span = computed(() => columns.value.length)

  const ariaSort = (key: IssueSortKey) => (sort.value.key === key ? (sort.value.descending ? 'descending' : 'ascending') : undefined)
  /** The sorted column again turns its order round. Another starts ascending, severity with the most severe. */
  const sortBy = (key: IssueSortKey) => {
    sort.value = { key, descending: sort.value.key === key ? !sort.value.descending : key === 'severity' }
  }

  const without = (list: string[], value: string) => list.filter((v) => v !== value)
  const flipped = (list: string[], value: string) => (list.includes(value) ? without(list, value) : [...list, value])
  const toggle = (id: string) => {
    expanded.value = flipped(expanded.value, id)
  }
</script>

<template>
  <table class="issues-table">
    <caption class="d-sr-only">{{ ISSUE_COPY.pageTitle }}</caption>
    <thead>
      <tr>
        <template v-for="c in columns" :key="c.key">
          <th v-if="c.title" :aria-sort="c.sort ? ariaSort(c.sort) : undefined" :class="`issues-th-${c.key}`" scope="col">
            <button v-if="c.sort" class="issues-sort" type="button" @click="sortBy(c.sort)">
              {{ c.title }}
              <v-icon v-if="sort.key === c.sort" aria-hidden="true" :icon="sort.descending ? 'mdi-arrow-down' : 'mdi-arrow-up'" size="x-small" />
            </button>
            <template v-else>{{ c.title }}</template>
          </th>
          <td v-else aria-hidden="true" :class="`issues-th-${c.key}`" />
        </template>
      </tr>
    </thead>
    <tbody v-for="group in groups" :key="group.key" class="issues-group">
      <tr v-if="group.label">
        <th class="issues-group-header" :colspan="span" scope="rowgroup">
          <button
            :aria-expanded="collapsed.includes(group.key) ? 'false' : 'true'"
            :aria-label="ISSUE_COPY.groupToggle(collapsed.includes(group.key), group.label)"
            :class="['issues-caret', { 'issues-caret--collapsed': collapsed.includes(group.key) }]"
            type="button"
            @click="collapsed = flipped(collapsed, group.key)"
          ><svg aria-hidden="true" class="issues-caret-icon" height="12" viewBox="0 0 12 12" width="12"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg></button>
          <span class="issues-group-name">{{ group.label }}</span>
          <span class="issues-group-count">{{ group.count }}</span>
        </th>
      </tr>
      <template v-if="!collapsed.includes(group.key)">
        <template v-for="issue in group.rows" :key="issue.id">
          <tr class="issues-row" :data-issue="issue.id" @click="toggle(issue.id)">
            <!-- The whole cell is the checkbox's: a click beside the box ticks it too, and none of them expands the row. -->
            <td class="issues-select" @click.stop>
              <label class="issues-check">
                <input
                  :aria-label="ISSUE_COPY.select(issue.name)"
                  :checked="selected.includes(issue.id)"
                  type="checkbox"
                  @change="selected = flipped(selected, issue.id)"
                >
              </label>
            </td>
            <td class="issues-name-cell">
              <button
                :aria-expanded="expanded.includes(issue.id) ? 'true' : 'false'"
                class="issues-name"
                type="button"
                @click.stop="toggle(issue.id)"
              ><v-tooltip location="top" max-width="400" :text="issue.name">
                <template #activator="{ props: nameProps }">
                  <span v-bind="nameProps" class="issues-name-text">{{ issue.name }}</span>
                </template>
              </v-tooltip></button>
              <div class="issues-meta text-truncate">
                {{ issue.issueClass.name }} ·
                <span :title="formatDateTime(adapter, issue.updatedAt)">{{ ISSUE_COPY.changed(timeAgo(issue.updatedAt)) }}</span>
              </div>
            </td>
            <td class="issues-severity">
              <v-chip v-if="issue.severity" :color="SEVERITY_COLOR[issue.severity]" size="small" variant="flat">
                {{ SEVERITY_LABELS[issue.severity] }}
              </v-chip>
              <span v-else class="issues-none">{{ ISSUE_COPY.notRated }}</span>
            </td>
            <td v-if="showModel" class="issues-model">
              <DescriptionCell :class="{ 'issues-none': issue.models.length === 0 }" :text="modelLabel(issue)" />
            </td>
            <td class="issues-status">{{ statusLabel(issue) }}</td>
            <td class="issues-owner"><DescriptionCell :text="issue.owner" /></td>
            <td class="issues-due">
              <div v-if="issue.dueDate" :class="{ 'text-warning': isIssueOverdue(issue, today) }">
                {{ formatDateTime(adapter, issue.dueDate, 'fullDate') }}
              </div>
              <div v-if="isIssueOverdue(issue, today)" class="issues-overdue text-body-small text-warning">
                <v-icon aria-hidden="true" icon="mdi-calendar-alert" size="x-small" /> {{ ISSUE_COPY.overdue }}
              </div>
            </td>
            <td class="issues-links">
              <span v-if="issue.links.length === 0" class="issues-none">{{ ISSUE_COPY.noLinks }}</span>
              <template v-else>{{ linksSummary(issue.links).join('\u00a0· ') }}</template>
            </td>
            <td class="issues-chevron">
              <v-icon aria-hidden="true" :icon="expanded.includes(issue.id) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="small" />
            </td>
          </tr>
          <tr v-if="expanded.includes(issue.id)" class="issues-detail-row" :data-issue="issue.id">
            <td class="issues-detail-cell" :colspan="span">
              <div class="issues-detail-fit"><slot :issue="issue" name="detail" /></div>
            </td>
          </tr>
        </template>
      </template>
    </tbody>
  </table>
</template>

<style scoped>
  /*
   * One table sized by its content, so its columns line up across the group bodies. Widths are in `ch` or by content,
   * never in pixels, so they follow whatever font the table is set in. The name takes what the others leave.
   */
  .issues-table {
    width: 100%;
    table-layout: auto;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .issues-table th,
  .issues-table td {
    padding: 4px 8px;
    text-align: left;
    vertical-align: middle;
  }
  /* Sticky over the rows, on the page's solid blue-grey so no row shows through it. */
  .issues-table thead th,
  .issues-table thead td {
    position: sticky;
    top: 0;
    z-index: 1;
    background: rgb(var(--v-theme-background));
    font-weight: 500;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The light theme's shell keeps the surface, so its heading does too. */
  .v-theme--light .issues-table thead th,
  .v-theme--light .issues-table thead td {
    background: rgb(var(--v-theme-surface));
  }
  .issues-sort {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-weight: 500;
    color: inherit;
    cursor: pointer;
  }
  .issues-sort:focus-visible,
  .issues-caret:focus-visible,
  .issues-check input:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* A group: its row tinted, the caret, the name at 500 and the count, faint, at the end. */
  .issues-group-header {
    background: rgba(var(--v-theme-on-surface), 0.05);
    font-weight: 400;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .issues-group-header > * {
    vertical-align: middle;
  }
  .issues-caret {
    display: inline-block;
    padding: 2px 6px;
    border: none;
    background: none;
    color: inherit;
    cursor: pointer;
  }
  .issues-caret-icon {
    display: block;
    transition: transform 0.15s;
  }
  .issues-caret--collapsed .issues-caret-icon {
    transform: rotate(-90deg);
  }
  .issues-group-name {
    font-weight: 500;
    margin-right: 8px;
  }
  .issues-group-count {
    float: right;
    margin-left: 8px;
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .issues-row {
    cursor: pointer;
  }
  .issues-row > td,
  .issues-detail-row > td {
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .issues-row:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  .issues-table .issues-select {
    padding: 0;
    cursor: auto;
  }
  .issues-check {
    display: flex;
    padding: 12px;
    cursor: pointer;
  }
  .issues-check input {
    width: 1rem;
    height: 1rem;
    margin: 0;
    accent-color: rgb(var(--v-theme-secondary));
    cursor: pointer;
  }
  /*
   * The name takes every pixel the others leave, cut with its tooltip, but never narrower than 16 characters: the
   * floor sits on the cell, as the cell's max-width would clamp a floor on its content.
   */
  .issues-table td.issues-name-cell {
    width: 100%;
    max-width: 0;
    min-width: 16ch;
  }
  /* The name opens the row: in the secondary text colour at 500, underlined on hover and focus. */
  .issues-name {
    display: block;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  /* Up to two lines, then cut. */
  .issues-name-text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .issues-name:hover,
  .issues-name:focus-visible {
    text-decoration: underline;
  }
  .issues-name:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 1px;
  }
  /* The light theme's secondary is too faint on its surface; on-surface, always underlined. */
  .v-theme--light .issues-name {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .issues-meta,
  .issues-none {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .issues-severity,
  .issues-due,
  .issues-chevron {
    white-space: nowrap;
  }
  /* Wide enough for "In progress"; "Closed · Won't do" takes two lines, broken after its "·". */
  .issues-table td.issues-status {
    min-width: 13ch;
  }
  .issues-owner :deep(.description-cell),
  .issues-model :deep(.description-cell) {
    max-width: 14ch;
  }
  /* The links' reasons wrap rather than push the name together. */
  .issues-table td.issues-links {
    min-width: 22ch;
  }
  .issues-overdue {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .issues-chevron {
    text-align: center;
    opacity: 0.7;
  }
  .issues-table .issues-detail-cell {
    padding: 12px 16px;
    background: rgba(var(--v-theme-on-surface), 0.025);
    cursor: auto;
  }
  /*
   * As wide as the part of the table on screen, less the cell's padding, and held there: on a narrow window the
   * columns scroll sideways and the expanded issue does not. The page makes its scrolling part the container.
   */
  .issues-detail-fit {
    position: sticky;
    left: 16px;
    width: calc(100cqi - 32px);
  }
</style>
