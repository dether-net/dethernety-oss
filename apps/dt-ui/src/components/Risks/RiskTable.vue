<script setup lang="ts">
  /**
   * The Risks page's table: one native table sized by its content, the statement taking what the other columns leave,
   * with a sticky header and one body per group, so the columns line up across the groups. A row's ref is its one tab
   * stop and expands it into the risk's detail; the row keeps its pointer click. The page owns the state (sort,
   * expanded rows, folded groups) and every write; the table changes the state through its models and hands each
   * action on with its row.
   */
  import { computed } from 'vue'
  import { useDate } from 'vuetify'
  import type { RiskSummaryRow } from '@dethernety/dt-core'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { IMPACT_LABELS, LIKELIHOOD_LABELS, RISK_COPY, TREATMENT_LABELS } from '@/utils/riskRegister/riskCopy'
  import { overdueOf, type RiskSort, type RiskSortKey } from '@/utils/riskRegister/riskFilters'
  import { renderStatement } from '@/utils/riskRegister/riskStatement'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import RiskDetail from './RiskDetail.vue'

  export interface RiskTableGroup {
    /** The group's sort key, and its key when folded; empty for the one group of an ungrouped table. */
    sortKey: string
    /** The group row's name; empty for no group row. */
    label: string
    rows: RiskSummaryRow[]
  }

  const props = defineProps<{
    groups: RiskTableGroup[]
    /** Whether the Model column shows: not while the groups already name the model. */
    showModel: boolean
    /** Today, as `todayLocal()` gives it: what overdue is measured against. */
    today: string
    installedModules: ReadonlySet<string> | null
  }>()
  const sort = defineModel<RiskSort>('sort', { required: true })
  const expanded = defineModel<string[]>('expanded', { required: true })
  /** The groups folded away, by their sort key. */
  const collapsed = defineModel<string[]>('collapsed', { required: true })
  const emit = defineEmits<{
    edit: [row: RiskSummaryRow]
    'set-status': [row: RiskSummaryRow, status: 'open' | 'closed']
    delete: [row: RiskSummaryRow]
    unlink: [row: RiskSummaryRow, key: string]
    'open-model': [row: RiskSummaryRow, elementId: string | null, tab: 'general' | 'exposures' | null]
  }>()

  const adapter = useDate()
  const day = (iso: string | null | undefined) => formatDateTime(adapter, iso, 'fullDate')

  interface Column {
    key: 'ref' | 'statement' | 'model' | 'rating' | 'treatment' | 'owner' | 'due' | 'evidence' | 'expand'
    /** The heading; none for the expand column, which has an empty cell. */
    title?: string
    /** The order its heading sorts by, when it sorts. */
    sort?: RiskSortKey
  }
  /**
   * The table's columns in order: the one source for the headings and the full-width cells' span. Their widths come
   * from the body cells' CSS below, by content; a heading's `risks-th-{key}` class is a hook for its own style and the
   * tests.
   */
  const COLUMNS: readonly Column[] = [
    { key: 'ref', title: RISK_COPY.colRef, sort: 'refId' },
    { key: 'statement', title: RISK_COPY.colStatement },
    { key: 'model', title: RISK_COPY.colModel, sort: 'modelName' },
    { key: 'rating', title: RISK_COPY.colRating },
    { key: 'treatment', title: RISK_COPY.colTreatment, sort: 'treatment' },
    { key: 'owner', title: RISK_COPY.colOwner, sort: 'owner' },
    { key: 'due', title: RISK_COPY.colDue, sort: 'treatmentDue' },
    { key: 'evidence', title: RISK_COPY.colEvidence },
    { key: 'expand' },
  ]
  const columns = computed(() => COLUMNS.filter((c) => c.key !== 'model' || props.showModel))
  /** The span of a group row and an expanded row: every column. */
  const span = computed(() => columns.value.length)

  /** A column's order for assistive technology: only the column the table is sorted by has one. */
  const ariaSort = (key: RiskSortKey) => (sort.value.key === key ? (sort.value.descending ? 'descending' : 'ascending') : undefined)
  /** The sorted column again turns its order round; another column sorts ascending. */
  const sortBy = (key: RiskSortKey) => {
    sort.value = sort.value.key === key ? { key, descending: !sort.value.descending } : { key, descending: false }
  }

  /** The ratings as the table shows them: "Likely · High", a dash for a missing one, or "Not assessed". */
  const ratingOf = (row: RiskSummaryRow): { text: string; spoken: string; none: boolean } => {
    const l = row.assessedLikelihood ? LIKELIHOOD_LABELS[row.assessedLikelihood] : null
    const i = row.assessedImpact ? IMPACT_LABELS[row.assessedImpact] : null
    if (!l && !i) return { text: RISK_COPY.notAssessed, spoken: RISK_COPY.notAssessed, none: true }
    return {
      text: RISK_COPY.ratingPair(l ?? RISK_COPY.ratingMissing, i ?? RISK_COPY.ratingMissing),
      spoken: RISK_COPY.ratingSpoken(l ?? RISK_COPY.notAssessed, i ?? RISK_COPY.notAssessed),
      none: false,
    }
  }

  /** The evidence count's parts ("2 links", "1 gone", "1 dispositioned"): the cell breaks only between them. */
  const evidenceParts = (row: RiskSummaryRow): string[] => {
    const s = row.evidenceSummary
    if (!s || s.total === 0) return [RISK_COPY.noEvidence]
    const parts = [RISK_COPY.evidenceLinks(s.total)]
    if (s.live?.gone) parts.push(RISK_COPY.evidenceGone(s.live.gone))
    if (s.live?.dispositioned) parts.push(RISK_COPY.evidenceDispositioned(s.live.dispositioned))
    return parts
  }

  const toggleGroup = (key: string) => {
    collapsed.value = collapsed.value.includes(key) ? collapsed.value.filter((k) => k !== key) : [...collapsed.value, key]
  }

  const toggle = (riskId: string) => {
    expanded.value = expanded.value.includes(riskId) ? expanded.value.filter((id) => id !== riskId) : [...expanded.value, riskId]
  }
</script>

<template>
  <table class="risks-table">
    <caption class="d-sr-only">{{ RISK_COPY.pageTitle }}</caption>
    <thead>
      <tr>
        <template v-for="c in columns" :key="c.key">
          <th v-if="c.title" :aria-sort="c.sort ? ariaSort(c.sort) : undefined" :class="`risks-th-${c.key}`" scope="col">
            <button v-if="c.sort" class="risks-sort" type="button" @click="sortBy(c.sort)">
              {{ c.title }}
              <v-icon v-if="sort.key === c.sort" aria-hidden="true" :icon="sort.descending ? 'mdi-arrow-down' : 'mdi-arrow-up'" size="x-small" />
            </button>
            <template v-else>{{ c.title }}</template>
          </th>
          <td v-else aria-hidden="true" :class="`risks-th-${c.key}`" />
        </template>
      </tr>
    </thead>
    <tbody v-for="group in groups" :key="group.sortKey" class="risks-group">
      <tr v-if="group.label" class="risks-group-row">
        <th class="risks-group-header" :colspan="span" scope="rowgroup">
          <button
            :aria-expanded="collapsed.includes(group.sortKey) ? 'false' : 'true'"
            :aria-label="RISK_COPY.groupToggle(collapsed.includes(group.sortKey), group.label)"
            :class="['risks-caret', { 'risks-caret--collapsed': collapsed.includes(group.sortKey) }]"
            type="button"
            @click="toggleGroup(group.sortKey)"
          ><svg aria-hidden="true" class="risks-caret-icon" height="12" viewBox="0 0 12 12" width="12"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg></button>
          <span class="risks-group-name">{{ group.label }}</span>
          <span class="risks-group-count">{{ group.rows.length }}</span>
        </th>
      </tr>
      <template v-if="!collapsed.includes(group.sortKey)">
        <template v-for="item in group.rows" :key="item.riskId">
          <tr class="risks-row" :data-risk-row="item.riskId" @click="toggle(item.riskId)">
            <td class="risks-ref-cell">
              <div class="risks-ref-line">
                <button
                  :aria-expanded="expanded.includes(item.riskId) ? 'true' : 'false'"
                  :aria-label="expanded.includes(item.riskId) ? RISK_COPY.collapseRow(item.refId) : RISK_COPY.expandRow(item.refId)"
                  :class="['risks-ref', { 'risks-ref--none': !item.refId }]"
                  type="button"
                  @click.stop="toggle(item.riskId)"
                >{{ item.refId ?? RISK_COPY.noRefLabel }}</button>
                <span v-if="item.status === 'closed'" class="risks-closed text-medium-emphasis">
                  <v-icon aria-hidden="true" icon="mdi-lock-outline" size="x-small" />
                  <span class="d-sr-only">{{ RISK_COPY.closedMarker }}</span>
                  <v-tooltip activator="parent" location="top" :text="RISK_COPY.closedMarker" />
                </span>
              </div>
            </td>
            <td class="risks-statement"><DescriptionCell :text="renderStatement(item)" /></td>
            <td v-if="showModel" class="risks-model"><DescriptionCell :text="item.modelName ?? item.modelId" /></td>
            <td :class="['risks-rating', { 'risks-rating--wrap': item.assessedLikelihood === 'ALMOST_CERTAIN' }]">
              <span aria-hidden="true" :class="{ 'text-medium-emphasis': ratingOf(item).none }">{{ ratingOf(item).text }}</span>
              <span class="d-sr-only">{{ ratingOf(item).spoken }}</span>
            </td>
            <td class="risks-treatment">{{ TREATMENT_LABELS[item.treatment] ?? item.treatment }}</td>
            <td class="risks-owner"><DescriptionCell :text="item.owner" /></td>
            <td class="risks-due">
              <div v-if="item.treatmentDue" :class="['text-body-medium', { 'text-warning': overdueOf(item, today).treatment }]">
                {{ day(item.treatmentDue) }}
              </div>
              <div v-if="overdueOf(item, today).treatment" class="risks-overdue text-body-small text-warning">
                <v-icon aria-hidden="true" icon="mdi-calendar-alert" size="x-small" /> {{ RISK_COPY.overdue }}
              </div>
              <div v-if="overdueOf(item, today).review" class="risks-overdue text-body-small text-warning">
                <v-icon aria-hidden="true" icon="mdi-calendar-alert" size="x-small" /> {{ RISK_COPY.reviewOverdue }}
              </div>
            </td>
            <!-- The separator stays with the part before it: a line breaks only after it. -->
            <td class="risks-evidence">
              <template v-for="(part, i) in evidenceParts(item)" :key="i">
                {{ i > 0 ? `\u00a0${RISK_COPY.evidenceSeparator} ` : '' }}<span class="risks-evidence-part">{{ part }}</span>
              </template>
            </td>
            <td class="risks-chevron">
              <v-icon aria-hidden="true" :icon="expanded.includes(item.riskId) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="small" />
            </td>
          </tr>
          <tr v-if="expanded.includes(item.riskId)" class="risks-detail-row">
            <td class="risks-detail-cell" :colspan="span">
              <RiskDetail
                :installed-modules="installedModules"
                :row="item"
                @delete="emit('delete', item)"
                @edit="emit('edit', item)"
                @open-model="(id, tab) => emit('open-model', item, id, tab)"
                @set-status="(status) => emit('set-status', item, status)"
                @unlink="(key) => emit('unlink', item, key)"
              />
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
   * never in pixels, so they follow whatever font the table is set in. The statement takes what the others leave.
   */
  .risks-table {
    width: 100%;
    table-layout: auto;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .risks-table th,
  .risks-table td {
    padding: 4px 8px;
    text-align: left;
    vertical-align: middle;
  }
  /* Every heading alike: weight 500, sticky over the rows, on the page's solid blue-grey so no row shows through it
     under the shell's see-through fill. */
  .risks-table thead th,
  .risks-table thead td {
    position: sticky;
    top: 0;
    z-index: 1;
    background: rgb(var(--v-theme-background));
    font-weight: 500;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The light theme's shell keeps the surface (pages/risks.vue), so its heading does too. */
  .v-theme--light .risks-table thead th,
  .v-theme--light .risks-table thead td {
    background: rgb(var(--v-theme-surface));
  }
  .risks-sort {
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
  .risks-sort:focus-visible,
  .risks-caret:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* A group: its row tinted, the caret, the name at 500 and the count, faint, at the end. */
  .risks-group-header {
    background: rgba(var(--v-theme-on-surface), 0.05);
    font-weight: 400;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .risks-group-header > * {
    vertical-align: middle;
  }
  .risks-caret {
    display: inline-block;
    padding: 2px 6px;
    border: none;
    background: none;
    color: inherit;
    cursor: pointer;
  }
  /* The caret is drawn: pointing down while the group is open, to the end while it is collapsed. */
  .risks-caret-icon {
    display: block;
    transition: transform 0.15s;
  }
  .risks-caret--collapsed .risks-caret-icon {
    transform: rotate(-90deg);
  }
  .risks-group-name {
    font-weight: 500;
    margin-right: 8px;
  }
  .risks-group-count {
    float: right;
    margin-left: 8px;
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .risks-row {
    cursor: pointer;
  }
  .risks-row > td,
  .risks-detail-row > td {
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .risks-row:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  /* The ref and, for a closed risk, its lock marker after it. */
  .risks-ref-line {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .risks-closed {
    display: inline-flex;
    flex: none;
  }
  /* The ref opens the row: in the secondary text colour at 500, underlined on hover and focus. */
  .risks-ref {
    flex: none;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .risks-ref:hover,
  .risks-ref:focus-visible {
    text-decoration: underline;
  }
  .risks-ref:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 1px;
  }
  /* A link-styled button: the light theme's secondary is too faint on its surface; on-surface, always underlined. */
  .v-theme--light .risks-ref {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .risks-table .risks-ref--none {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  /* The compact columns take their content's width on one line: the ref is never cut. */
  .risks-ref-cell,
  .risks-rating,
  .risks-treatment,
  .risks-due,
  .risks-chevron {
    white-space: nowrap;
  }
  /*
   * "Almost certain · …" may take two lines, broken after its "·" (the copy's no-break spaces): the longest pair would
   * otherwise widen the column for every row.
   */
  .risks-table .risks-rating--wrap {
    white-space: normal;
  }
  /*
   * The statement takes every pixel the others leave, cut with its tooltip, but never narrower than 16 characters:
   * the floor sits on the cell, as the cell's max-width would clamp a floor on its content.
   */
  .risks-table td.risks-statement {
    width: 100%;
    max-width: 0;
    min-width: 16ch;
  }
  /* Owner and model at most about 14 characters each, cut with their tooltip. */
  .risks-owner :deep(.description-cell) {
    max-width: 14ch;
  }
  .risks-model :deep(.description-cell) {
    max-width: 14ch;
  }
  /* The evidence count takes its width and breaks only between its parts. */
  .risks-evidence-part {
    white-space: nowrap;
  }
  .risks-overdue {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .risks-chevron {
    text-align: center;
    opacity: 0.7;
  }
  .risks-table .risks-detail-cell {
    padding: 12px 16px;
    background: rgba(var(--v-theme-on-surface), 0.025);
    cursor: auto;
  }
</style>
