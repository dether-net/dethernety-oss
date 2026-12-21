<script setup lang="ts">
  /**
   * The Risks page's filter bar, in two rows. The first: the search, the status, the grouping and the page's actions.
   * The second: the model filter (which drives the read), the treatment and owner filters, the toggle chips with the
   * counts they would show, the matrix cell when one is chosen, and Clear while any filter is on.
   */
  import { computed } from 'vue'
  import type { RiskTreatment } from '@dethernety/dt-core'
  import { RISK_TREATMENTS } from '@dethernety/dt-core/risk-register'
  import { IMPACT_LABELS, LIKELIHOOD_LABELS, RISK_COPY, STATUS_LABELS, TREATMENT_LABELS } from '@/utils/riskRegister/riskCopy'
  import { NO_OWNER, type RiskFilters, type RiskGroupBy } from '@/utils/riskRegister/riskFilters'
  import { parseCellKey } from '@/utils/riskRegister/riskMatrix'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'

  const props = withDefaults(
    defineProps<{
      filters: RiskFilters
      groupBy: RiskGroupBy
      modelIds: string[]
      models: { value: string; title: string }[]
      owners: string[]
      loading: boolean
      /** How many risks each toggle chip would show, with the other filters as they are. */
      counts?: { assessed: number; unassessed: number; overdue: number }
      /** The Clear button's words: the page says "Show all" when the default filters would hide every risk. */
      clearLabel?: string
      /** Whether Clear has anything to do. */
      clearShown?: boolean
    }>(),
    { counts: () => ({ assessed: 0, unassessed: 0, overdue: 0 }), clearLabel: RISK_COPY.clearFilters, clearShown: false },
  )
  const emit = defineEmits<{
    'update:filters': [filters: RiskFilters]
    'update:groupBy': [groupBy: RiskGroupBy]
    'update:modelIds': [ids: string[]]
    clear: []
    refresh: []
    'new-risk': []
  }>()

  const set = <K extends keyof RiskFilters>(key: K, value: RiskFilters[K]) => emit('update:filters', { ...props.filters, [key]: value })

  const treatmentItems = RISK_TREATMENTS.map((value) => ({ value, title: TREATMENT_LABELS[value as RiskTreatment] }))
  const statusOptions = [
    { value: 'open', title: STATUS_LABELS.open },
    { value: 'closed', title: STATUS_LABELS.closed },
    { value: 'all', title: RISK_COPY.statusAll },
  ]
  const groupOptions = [
    { value: 'model', title: RISK_COPY.groupModel },
    { value: 'impact', title: RISK_COPY.groupImpact },
    { value: 'likelihood', title: RISK_COPY.groupLikelihood },
    { value: 'cell', title: RISK_COPY.groupCell },
    { value: 'none', title: RISK_COPY.groupNone },
  ]
  const ownerItems = computed(() => props.owners.map((o) => ({ value: o, title: o === NO_OWNER ? RISK_COPY.noOwner : o })))

  const cell = computed(() => {
    if (!props.filters.cell) return null
    const { likelihood, impact } = parseCellKey(props.filters.cell)
    return {
      text: RISK_COPY.ratingPair(LIKELIHOOD_LABELS[likelihood], IMPACT_LABELS[impact]),
      full: RISK_COPY.cellChip(LIKELIHOOD_LABELS[likelihood], IMPACT_LABELS[impact]),
    }
  })

  /** Assessed and Unassessed are one filter: pressing one lets go of the other, pressing it again of both. */
  const toggleAssessment = (value: 'assessed' | 'unassessed') => set('assessment', props.filters.assessment === value ? 'all' : value)

  const onSearchKey = (event: KeyboardEvent) => {
    if (props.filters.search === '') return
    event.stopPropagation()
    set('search', '')
  }
</script>

<template>
  <div class="risk-filter-bar">
    <div class="risk-bar-row">
      <input
        :aria-label="RISK_COPY.search"
        class="risk-search"
        :placeholder="RISK_COPY.search"
        :style="{ '--risk-search-chars': RISK_COPY.search.length }"
        type="search"
        :value="filters.search"
        @input="set('search', ($event.target as HTMLInputElement).value)"
        @keydown.esc="onSearchKey"
      >
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.filterStatus }}</span>
      <SegmentedControl
        class="risk-filter-status"
        :label="RISK_COPY.filterStatus"
        :model-value="filters.status"
        :options="statusOptions"
        @update:model-value="set('status', $event as RiskFilters['status'])"
      />
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.groupBy }}</span>
      <SegmentedControl
        class="risk-group-by"
        :label="RISK_COPY.groupBy"
        :model-value="groupBy"
        :options="groupOptions"
        @update:model-value="emit('update:groupBy', $event as RiskGroupBy)"
      />
      <span class="risk-grow" />
      <v-tooltip location="bottom" :text="RISK_COPY.refresh">
        <template #activator="{ props: tip }">
          <v-btn
            v-bind="tip"
            :aria-label="RISK_COPY.refresh"
            class="risk-refresh"
            color="secondary"
            icon="mdi-refresh"
            :loading="loading"
            size="small"
            variant="text"
            @click="emit('refresh')"
          />
        </template>
      </v-tooltip>
      <v-btn class="risk-new" color="secondary" prepend-icon="mdi-plus" variant="outlined" @click="emit('new-risk')">
        {{ RISK_COPY.newRisk }}
      </v-btn>
    </div>
    <div :aria-label="RISK_COPY.filterRisks" class="risk-bar-row" role="group">
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.filterModel }}</span>
      <v-autocomplete
        :aria-label="RISK_COPY.filterModel"
        class="risk-select risk-filter-model"
        density="compact"
        hide-details
        :items="models"
        :model-value="modelIds"
        multiple
        persistent-placeholder
        :placeholder="RISK_COPY.filterAll"
        variant="outlined"
        @update:model-value="emit('update:modelIds', $event as string[])"
      >
        <template #selection="{ item, index }">
          <span v-if="index === 0" class="text-truncate">{{ item.title }}</span>
          <span v-else-if="index === 1" class="risk-faint risk-more">{{ RISK_COPY.filterMore(modelIds.length - 1) }}</span>
        </template>
      </v-autocomplete>
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.filterTreatment }}</span>
      <v-select
        :aria-label="RISK_COPY.filterTreatment"
        class="risk-select risk-filter-treatment"
        density="compact"
        hide-details
        :items="treatmentItems"
        :model-value="filters.treatments"
        multiple
        persistent-placeholder
        :placeholder="RISK_COPY.filterAll"
        variant="outlined"
        @update:model-value="set('treatments', $event as RiskTreatment[])"
      >
        <template #selection="{ item, index }">
          <span v-if="index === 0" class="text-truncate">{{ item.title }}</span>
          <span v-else-if="index === 1" class="risk-faint risk-more">{{ RISK_COPY.filterMore(filters.treatments.length - 1) }}</span>
        </template>
      </v-select>
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.filterOwner }}</span>
      <v-select
        :aria-label="RISK_COPY.filterOwner"
        class="risk-select risk-filter-owner"
        density="compact"
        hide-details
        :items="ownerItems"
        :model-value="filters.owners"
        multiple
        persistent-placeholder
        :placeholder="RISK_COPY.filterAll"
        variant="outlined"
        @update:model-value="set('owners', $event as string[])"
      >
        <template #selection="{ item, index }">
          <span v-if="index === 0" class="text-truncate">{{ item.title }}</span>
          <span v-else-if="index === 1" class="risk-faint risk-more">{{ RISK_COPY.filterMore(filters.owners.length - 1) }}</span>
        </template>
      </v-select>
      <button
        :aria-pressed="filters.assessment === 'unassessed' ? 'true' : 'false'"
        class="risk-chip risk-chip-unassessed"
        type="button"
        @click="toggleAssessment('unassessed')"
      >{{ RISK_COPY.unassessedChip(counts.unassessed) }}</button>
      <button
        :aria-pressed="filters.assessment === 'assessed' ? 'true' : 'false'"
        class="risk-chip risk-chip-assessed"
        type="button"
        @click="toggleAssessment('assessed')"
      >{{ RISK_COPY.assessedChip(counts.assessed) }}</button>
      <v-tooltip location="bottom" :text="RISK_COPY.overdueTooltip">
        <template #activator="{ props: tip }">
          <button
            v-bind="tip"
            :aria-pressed="filters.overdueOnly ? 'true' : 'false'"
            class="risk-chip risk-chip-overdue"
            type="button"
            @click="set('overdueOnly', !filters.overdueOnly)"
          >{{ RISK_COPY.overdueChip(counts.overdue) }}</button>
        </template>
      </v-tooltip>
      <button
        v-if="cell"
        :aria-label="RISK_COPY.clearCellFilter(cell.full)"
        aria-pressed="true"
        class="risk-chip risk-cell-chip"
        :title="cell.full"
        type="button"
        @click="set('cell', null)"
      >{{ cell.text }}<v-icon aria-hidden="true" class="risk-chip-close" icon="mdi-close" size="x-small" /></button>
      <button v-if="clearShown" class="risk-text-btn risk-filter-clear" type="button" @click="emit('clear')">{{ clearLabel }}</button>
    </div>
  </div>
</template>

<style scoped>
  .risk-filter-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 0;
  }
  .risk-bar-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .risk-grow {
    flex: 1 1 auto;
  }
  .risk-faint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  /*
   * The search grows into the row's free room: never narrower than its whole placeholder (a character more, plus its
   * padding and border), at most a dozen characters wider.
   */
  .risk-search {
    flex: 1 1 auto;
    min-width: calc((var(--risk-search-chars) + 1) * 1ch + 18px);
    max-width: calc((var(--risk-search-chars) + 12) * 1ch + 18px);
    padding: 4px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 4px;
    font: inherit;
    font-size: 0.8125rem;
    color: inherit;
    background: transparent;
  }
  .risk-search:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .risk-chip,
  .risk-text-btn {
    font: inherit;
    font-size: 0.8125rem;
    color: inherit;
    cursor: pointer;
  }
  .risk-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 12px;
    background: transparent;
  }
  .risk-chip[aria-pressed='true'] {
    background: rgba(var(--v-theme-secondary), 0.25);
    border-color: rgb(var(--v-theme-secondary));
  }
  .risk-chip:focus-visible,
  .risk-text-btn:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .risk-chip-close {
    opacity: 0.8;
  }
  .risk-text-btn {
    padding: 2px 6px;
    border: none;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font-weight: 500;
  }
  /* The light theme's secondary is too faint on its surface: the on-surface colour, underlined to read as an action. */
  .v-theme--light .risk-text-btn {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* The compact selects: as wide as their value needs, from a floor, so "All" never stretches across the bar. */
  .risk-select {
    flex: 0 1 auto;
    min-width: 150px;
    max-width: 240px;
  }
  .risk-select :deep(.v-field) {
    --v-input-control-height: 30px;
    font-size: 0.8125rem;
  }
  .risk-select :deep(.v-field__input) {
    min-height: 30px;
    padding-top: 0;
    padding-bottom: 0;
    flex-wrap: nowrap;
  }
  /* A select's input, which holds the "All" placeholder, is positioned absolutely at the top of the field (Vuetify's
     select CSS), where the autocomplete's sits in the flow, centred: centring it lines the three placeholders up. */
  .risk-select :deep(.v-field__input > input) {
    align-self: center;
  }
  .risk-select :deep(.v-field__append-inner) {
    padding-top: 0;
    align-items: center;
  }
  .risk-more {
    margin-inline-start: 4px;
    white-space: nowrap;
  }
</style>
