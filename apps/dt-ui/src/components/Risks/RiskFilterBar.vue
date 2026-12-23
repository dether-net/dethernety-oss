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
  import FilterMultiSelect from '@/components/ListPage/FilterMultiSelect.vue'
  import FilterSearch from '@/components/ListPage/FilterSearch.vue'
  import ToggleChip from '@/components/ListPage/ToggleChip.vue'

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
</script>

<template>
  <div class="risk-filter-bar">
    <div class="risk-bar-row">
      <FilterSearch
        class="risk-search"
        :label="RISK_COPY.search"
        :model-value="filters.search"
        @update:model-value="set('search', $event)"
      />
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
      <FilterMultiSelect
        class="risk-filter-model"
        :items="models"
        :label="RISK_COPY.filterModel"
        :model-value="modelIds"
        searchable
        @update:model-value="emit('update:modelIds', $event)"
      />
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.filterTreatment }}</span>
      <FilterMultiSelect
        class="risk-filter-treatment"
        :items="treatmentItems"
        :label="RISK_COPY.filterTreatment"
        :model-value="filters.treatments"
        @update:model-value="set('treatments', $event as RiskTreatment[])"
      />
      <span aria-hidden="true" class="risk-faint">{{ RISK_COPY.filterOwner }}</span>
      <FilterMultiSelect
        class="risk-filter-owner"
        :items="ownerItems"
        :label="RISK_COPY.filterOwner"
        :model-value="filters.owners"
        @update:model-value="set('owners', $event)"
      />
      <ToggleChip class="risk-chip-unassessed" :pressed="filters.assessment === 'unassessed'" @click="toggleAssessment('unassessed')">
        {{ RISK_COPY.unassessedChip(counts.unassessed) }}
      </ToggleChip>
      <ToggleChip class="risk-chip-assessed" :pressed="filters.assessment === 'assessed'" @click="toggleAssessment('assessed')">
        {{ RISK_COPY.assessedChip(counts.assessed) }}
      </ToggleChip>
      <v-tooltip location="bottom" :text="RISK_COPY.overdueTooltip">
        <template #activator="{ props: tip }">
          <ToggleChip v-bind="tip" class="risk-chip-overdue" :pressed="filters.overdueOnly" @click="set('overdueOnly', !filters.overdueOnly)">
            {{ RISK_COPY.overdueChip(counts.overdue) }}
          </ToggleChip>
        </template>
      </v-tooltip>
      <ToggleChip
        v-if="cell"
        :aria-label="RISK_COPY.clearCellFilter(cell.full)"
        class="risk-cell-chip"
        pressed
        :title="cell.full"
        @click="set('cell', null)"
      >
        {{ cell.text }}<v-icon aria-hidden="true" class="risk-chip-close" icon="mdi-close" size="x-small" />
      </ToggleChip>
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
  .risk-chip-close {
    opacity: 0.8;
  }
  .risk-text-btn {
    padding: 2px 6px;
    border: none;
    background: none;
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 500;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    cursor: pointer;
  }
  .risk-text-btn:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* The light theme's secondary is too faint on its surface: the on-surface colour, underlined to read as an action. */
  .v-theme--light .risk-text-btn {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
</style>
