<script setup lang="ts">
  /**
   * The Issues page's filter bar, in two rows. The first: the search, the status, the grouping and the page's actions.
   * The second: the model, class, severity and owner filters, the toggle chips with the counts they would show, and
   * Clear while it has something to do.
   */
  import { computed, nextTick, ref } from 'vue'
  import { ISSUE_STATUSES } from '@dethernety/dt-core'
  import { DUE_LABELS, ISSUE_COPY, SEVERITY_LABELS, STATUS_LABELS } from '@/utils/issues/issueCopy'
  import {
    DUE_FILTERS,
    NOT_RATED,
    SEVERITY_FILTERS,
    UNFINISHED_ONLY_OFF,
    statusShown,
    type FilterItem,
    type IssueFilters,
    type IssueGroupBy,
    type IssueSeverityFilter,
  } from '@/utils/issues/issueFilters'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import FilterMultiSelect from '@/components/ListPage/FilterMultiSelect.vue'
  import FilterSearch from '@/components/ListPage/FilterSearch.vue'
  import ToggleChip from '@/components/ListPage/ToggleChip.vue'

  /** How many issues each choice would show, with the other filters as they are. */
  export interface IssueFilterCounts {
    severities: Record<IssueSeverityFilter, number>
    overdue: number
    noLiveExposure: number
  }

  const props = defineProps<{
    filters: IssueFilters
    groupBy: IssueGroupBy
    items: Record<'models' | 'classes' | 'owners', FilterItem[]>
    counts: IssueFilterCounts
    loading: boolean
    /** The Clear button's words: the page says "Show all" when the default filters would hide every issue. */
    clearLabel: string
    /** Whether Clear has anything to do. */
    clearShown: boolean
  }>()
  const emit = defineEmits<{
    'update:filters': [filters: IssueFilters]
    'update:groupBy': [groupBy: IssueGroupBy]
    clear: []
    refresh: []
    'new-issue': []
  }>()

  const set = (change: Partial<IssueFilters>) => emit('update:filters', { ...props.filters, ...change })

  const statusOptions = [
    { value: 'unfinished', title: ISSUE_COPY.statusUnfinished },
    { value: 'closed', title: ISSUE_COPY.statusClosed },
    { value: 'all', title: ISSUE_COPY.statusAll },
  ]
  const groupOptions = [
    { value: 'none', title: ISSUE_COPY.groupNone },
    { value: 'severity', title: ISSUE_COPY.groupSeverity },
    { value: 'model', title: ISSUE_COPY.groupModel },
    { value: 'class', title: ISSUE_COPY.groupClass },
  ]
  const severityItems = computed(() =>
    SEVERITY_FILTERS.map((value) => ({
      value,
      title: ISSUE_COPY.severityCount(
        value === NOT_RATED ? ISSUE_COPY.notRated : SEVERITY_LABELS[value],
        props.counts.severities[value],
      ),
    })),
  )

  /**
   * A status here takes the place of the single ones the side panel set. The due date and no live exposure are about
   * unfinished issues: with only closed ones listed they are let go of.
   */
  const setStatus = (status: IssueFilters['status']) =>
    set({ status, statuses: [], ...(status === 'closed' ? UNFINISHED_ONLY_OFF : {}) })
  const toggleOverdue = () => {
    const { due } = props.filters
    set({ due: due.includes('overdue') ? due.filter((d) => d !== 'overdue') : [...due, 'overdue'] })
  }

  /** What the side panel filters by and no control here shows: a chip each, which lets go of it. */
  const panelChips = computed(() => {
    const { statuses, due } = props.filters
    // The periods add up, so beside another one Overdue is named too.
    const dates = due.some((d) => d !== 'overdue') ? DUE_FILTERS.filter((d) => due.includes(d)) : []
    return [
      ...(statuses.length > 0
        ? [{
          key: 'status',
          text: ISSUE_COPY.panelFilter(ISSUE_COPY.filterStatus, ISSUE_STATUSES.filter((s) => statuses.includes(s)).map((s) => STATUS_LABELS[s])),
          clear: { statuses: [] } as Partial<IssueFilters>,
        }]
        : []),
      ...(dates.length > 0
        ? [{
          key: 'due',
          text: ISSUE_COPY.panelFilter(ISSUE_COPY.colDue, dates.map((d) => DUE_LABELS[d])),
          clear: { due: [] } as Partial<IssueFilters>,
        }]
        : []),
    ]
  })
  const chipRow = ref<HTMLElement | null>(null)
  /** The chip goes, and the focus on it: that moves to the last chip left. */
  const clearChip = async (event: MouseEvent, change: Partial<IssueFilters>) => {
    const hadFocus = document.activeElement === event.currentTarget
    set(change)
    await nextTick()
    if (hadFocus) [...(chipRow.value?.querySelectorAll<HTMLElement>('.toggle-chip:not(:disabled)') ?? [])].at(-1)?.focus()
  }
</script>

<template>
  <div class="issue-filter-bar">
    <div class="issue-bar-row">
      <FilterSearch class="issue-search" :label="ISSUE_COPY.search" :model-value="filters.search" @update:model-value="set({ search: $event })" />
      <span aria-hidden="true" class="issue-faint">{{ ISSUE_COPY.filterStatus }}</span>
      <SegmentedControl
        class="issue-filter-status"
        :label="ISSUE_COPY.filterStatus"
        :model-value="statusShown(filters)"
        :options="statusOptions"
        @update:model-value="setStatus($event as IssueFilters['status'])"
      />
      <span aria-hidden="true" class="issue-faint">{{ ISSUE_COPY.groupBy }}</span>
      <SegmentedControl
        class="issue-group-by"
        :label="ISSUE_COPY.groupBy"
        :model-value="groupBy"
        :options="groupOptions"
        @update:model-value="emit('update:groupBy', $event as IssueGroupBy)"
      />
      <span class="issue-grow" />
      <v-tooltip location="bottom" :text="ISSUE_COPY.refresh">
        <template #activator="{ props: tip }">
          <v-btn
            v-bind="tip"
            :aria-label="ISSUE_COPY.refresh"
            class="issue-refresh"
            color="secondary"
            icon="mdi-refresh"
            :loading="loading"
            size="small"
            variant="text"
            @click="emit('refresh')"
          />
        </template>
      </v-tooltip>
      <v-btn class="issue-new" color="secondary" prepend-icon="mdi-plus" variant="outlined" @click="emit('new-issue')">
        {{ ISSUE_COPY.newIssue }}
      </v-btn>
    </div>
    <div ref="chipRow" :aria-label="ISSUE_COPY.filterIssues" class="issue-bar-row" role="group">
      <span aria-hidden="true" class="issue-faint">{{ ISSUE_COPY.filterModel }}</span>
      <FilterMultiSelect
        :items="items.models"
        :label="ISSUE_COPY.filterModel"
        :model-value="filters.models"
        searchable
        @update:model-value="set({ models: $event })"
      />
      <span aria-hidden="true" class="issue-faint">{{ ISSUE_COPY.filterClass }}</span>
      <FilterMultiSelect
        :items="items.classes"
        :label="ISSUE_COPY.filterClass"
        :model-value="filters.classes"
        @update:model-value="set({ classes: $event })"
      />
      <span aria-hidden="true" class="issue-faint">{{ ISSUE_COPY.filterSeverity }}</span>
      <FilterMultiSelect
        :items="severityItems"
        :label="ISSUE_COPY.filterSeverity"
        :model-value="filters.severities"
        @update:model-value="set({ severities: $event as IssueSeverityFilter[] })"
      />
      <span aria-hidden="true" class="issue-faint">{{ ISSUE_COPY.filterOwner }}</span>
      <FilterMultiSelect
        :items="items.owners"
        :label="ISSUE_COPY.filterOwner"
        :model-value="filters.owners"
        @update:model-value="set({ owners: $event })"
      />
      <v-tooltip location="bottom" :text="ISSUE_COPY.overdueTooltip">
        <template #activator="{ props: tip }">
          <ToggleChip v-bind="tip" class="issue-chip-overdue" :pressed="filters.due.includes('overdue')" @click="toggleOverdue">
            {{ ISSUE_COPY.overdueChip(counts.overdue) }}
          </ToggleChip>
        </template>
      </v-tooltip>
      <v-tooltip location="bottom" max-width="400" :text="ISSUE_COPY.noLiveExposureTooltip">
        <template #activator="{ props: tip }">
          <ToggleChip
            v-bind="tip"
            class="issue-chip-no-live"
            :disabled="statusShown(filters) === 'closed'"
            :pressed="filters.noLiveExposure"
            @click="set({ noLiveExposure: !filters.noLiveExposure })"
          >
            {{ ISSUE_COPY.noLiveExposureChip(counts.noLiveExposure) }}
          </ToggleChip>
        </template>
      </v-tooltip>
      <v-tooltip v-for="chip in panelChips" :key="chip.key" location="bottom" :text="ISSUE_COPY.panelFilterTooltip">
        <template #activator="{ props: tip }">
          <ToggleChip v-bind="tip" :class="`issue-chip-${chip.key}`" pressed @click="clearChip($event, chip.clear)">{{ chip.text }}</ToggleChip>
        </template>
      </v-tooltip>
      <button v-if="clearShown" class="issue-text-btn issue-filter-clear" type="button" @click="emit('clear')">{{ clearLabel }}</button>
    </div>
  </div>
</template>

<style scoped>
  .issue-filter-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 0;
  }
  .issue-bar-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .issue-grow {
    flex: 1 1 auto;
  }
  .issue-faint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .issue-text-btn {
    padding: 2px 6px;
    border: none;
    background: none;
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 500;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    cursor: pointer;
  }
  .issue-text-btn:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* The light theme's secondary is too faint on its surface: the on-surface colour, underlined to read as an action. */
  .v-theme--light .issue-text-btn {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
</style>
