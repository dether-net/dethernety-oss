<script setup lang="ts">
  /**
   * The risk matrix: likelihood (rows, most likely on top) by impact (columns, low to critical). Monochrome: the count
   * and its place carry the magnitude, with no ramp or heat. A populated cell is a button that sets the page's cell
   * filter; arrow keys move between populated cells. Risks with one rating are counted beside the grid, in their row or
   * column; the line under it counts the placed and the unassessed.
   *
   * Collapsed (`open` false), it is a narrow rail instead: one button, with the matrix's name, that brings it back. The
   * page owns `open`, since the column's width follows it; focus moves to the button that undoes the change.
   */
  import { computed, nextTick, ref, type ComponentPublicInstance } from 'vue'
  import type { RiskImpact, RiskLikelihood } from '@dethernety/dt-core'
  import { RISK_IMPACTS, RISK_LIKELIHOODS } from '@dethernety/dt-core/risk-register'
  import { IMPACT_LABELS, LIKELIHOOD_LABELS, RISK_COPY } from '@/utils/riskRegister/riskCopy'
  import { buildRiskMatrix, cellKey, type RiskMatrixInput } from '@/utils/riskRegister/riskMatrix'

  const props = defineProps<{ rows: readonly RiskMatrixInput[]; includeClosed: boolean; selectedCell: string | null }>()
  const emit = defineEmits<{ 'select-cell': [key: string | null] }>()
  const open = defineModel<boolean>('open', { default: true })

  const collapseButton = ref<ComponentPublicInstance | null>(null)
  const railButton = ref<HTMLButtonElement | null>(null)
  const setOpen = async (value: boolean) => {
    open.value = value
    await nextTick()
    if (value) (collapseButton.value?.$el as HTMLElement | undefined)?.focus()
    else railButton.value?.focus()
  }

  const likelihoods = [...RISK_LIKELIHOODS].reverse() as RiskLikelihood[]
  const impacts = [...RISK_IMPACTS] as RiskImpact[]
  const matrix = computed(() => buildRiskMatrix(props.rows, { includeClosed: props.includeClosed }))
  const count = (l: RiskLikelihood, i: RiskImpact) => matrix.value.cells[cellKey(l, i)] ?? 0
  const notes = computed(() =>
    [
      RISK_COPY.countLine(matrix.value.placed, matrix.value.unassessed),
      props.includeClosed ? RISK_COPY.populationAll : RISK_COPY.populationOpen,
    ].join(' · '),
  )

  /** The populated cells in reading order: the roving tab stops. */
  const populated = computed(() => {
    const keys: string[] = []
    for (const l of likelihoods) for (const i of impacts) if (count(l, i) > 0) keys.push(cellKey(l, i))
    return keys
  })
  const focusKey = ref<string | null>(null)
  const tabStop = computed(() =>
    focusKey.value && populated.value.includes(focusKey.value)
      ? focusKey.value
      : props.selectedCell && populated.value.includes(props.selectedCell)
        ? props.selectedCell
        : populated.value[0] ?? null,
  )

  const table = ref<HTMLElement | null>(null)
  const focusCell = async (key: string) => {
    focusKey.value = key
    await nextTick()
    table.value?.querySelector<HTMLButtonElement>(`button[data-cell="${key}"]`)?.focus()
  }

  const move = (from: string, dl: number, di: number) => {
    const [l, i] = from.split('|') as [RiskLikelihood, RiskImpact]
    let li = likelihoods.indexOf(l)
    let ii = impacts.indexOf(i)
    for (;;) {
      li += dl
      ii += di
      if (li < 0 || li >= likelihoods.length || ii < 0 || ii >= impacts.length) return
      const key = cellKey(likelihoods[li]!, impacts[ii]!)
      if (populated.value.includes(key)) {
        void focusCell(key)
        return
      }
    }
  }

  const onKey = (event: KeyboardEvent, key: string) => {
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    const step = moves[event.key]
    if (step) {
      event.preventDefault()
      move(key, step[0], step[1])
    }
  }

  const select = (key: string) => {
    focusKey.value = key
    emit('select-cell', props.selectedCell === key ? null : key)
  }
</script>

<template>
  <div v-if="!open" class="risk-matrix-rail">
    <button
      ref="railButton"
      aria-expanded="false"
      :aria-label="RISK_COPY.matrixShow"
      class="risk-rail-toggle"
      type="button"
      @click="setOpen(true)"
    >
      <v-icon aria-hidden="true" class="risk-rail-icon" icon="mdi-chevron-right" size="small" />
      <span aria-hidden="true" class="risk-rail-label">{{ RISK_COPY.matrixTitle }}</span>
    </button>
  </div>
  <section v-else :aria-label="RISK_COPY.matrixTitle" class="risk-matrix">
    <div class="risk-band">
      <!-- A v-btn defaults to secondary: these two take the band's medium emphasis instead. -->
      <v-tooltip location="bottom" :text="RISK_COPY.matrixHide">
        <template #activator="{ props: tip }">
          <v-btn
            v-bind="tip"
            ref="collapseButton"
            aria-expanded="true"
            :aria-label="RISK_COPY.matrixHide"
            class="risk-matrix-collapse"
            color="medium-emphasis"
            density="compact"
            icon="mdi-chevron-left"
            size="small"
            variant="text"
            @click="setOpen(false)"
          />
        </template>
      </v-tooltip>
      <span class="risk-band-title">{{ RISK_COPY.matrixTitle }}</span>
      <v-tooltip location="bottom" max-width="320" :text="RISK_COPY.ordinalOnly">
        <template #activator="{ props: tip }">
          <v-btn
            v-bind="tip"
            :aria-label="RISK_COPY.matrixAbout"
            class="risk-matrix-about"
            color="medium-emphasis"
            density="compact"
            icon="mdi-information-outline"
            size="small"
            variant="text"
          />
        </template>
      </v-tooltip>
    </div>
    <div class="risk-matrix-body">
      <table ref="table" class="risk-grid">
        <caption class="d-sr-only">{{ RISK_COPY.matrixCaption }}</caption>
        <thead>
          <tr>
            <td />
            <th class="risk-axis" :colspan="impacts.length" scope="colgroup">{{ RISK_COPY.axisImpact }}</th>
            <td />
          </tr>
          <tr>
            <th class="risk-axis risk-axis-rows" scope="col">{{ RISK_COPY.axisLikelihood }}</th>
            <th v-for="i in impacts" :key="i" class="risk-tick" scope="col">{{ IMPACT_LABELS[i] }}</th>
            <th scope="col"><span class="d-sr-only">{{ RISK_COPY.notAssessed }}</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in likelihoods" :key="l">
            <th class="risk-tick risk-tick-row" scope="row">{{ LIKELIHOOD_LABELS[l] }}</th>
            <td v-for="i in impacts" :key="i" class="risk-grid-cell">
              <button
                v-if="count(l, i) > 0"
                :aria-label="RISK_COPY.cellLabel(count(l, i), LIKELIHOOD_LABELS[l], IMPACT_LABELS[i])"
                :aria-pressed="selectedCell === cellKey(l, i) ? 'true' : 'false'"
                :class="['risk-cell', { 'risk-cell-on': selectedCell === cellKey(l, i) }]"
                :data-cell="cellKey(l, i)"
                :tabindex="tabStop === cellKey(l, i) ? 0 : -1"
                type="button"
                @click="select(cellKey(l, i))"
                @keydown="onKey($event, cellKey(l, i))"
              >{{ count(l, i) }}</button>
              <span v-else aria-hidden="true" class="risk-cell-empty" />
            </td>
            <td class="risk-side">
              <span v-if="matrix.likelihoodOnly[l]" :title="RISK_COPY.likelihoodOnly(matrix.likelihoodOnly[l]!, LIKELIHOOD_LABELS[l])">
                <span aria-hidden="true">{{ RISK_COPY.sideCount(matrix.likelihoodOnly[l]!) }}</span>
                <span class="d-sr-only">{{ RISK_COPY.likelihoodOnly(matrix.likelihoodOnly[l]!, LIKELIHOOD_LABELS[l]) }}</span>
              </span>
            </td>
          </tr>
          <tr>
            <th scope="row"><span class="d-sr-only">{{ RISK_COPY.notAssessed }}</span></th>
            <td v-for="i in impacts" :key="i" class="risk-side">
              <span v-if="matrix.impactOnly[i]" :title="RISK_COPY.impactOnly(matrix.impactOnly[i]!, IMPACT_LABELS[i])">
                <span aria-hidden="true">{{ RISK_COPY.sideCount(matrix.impactOnly[i]!) }}</span>
                <span class="d-sr-only">{{ RISK_COPY.impactOnly(matrix.impactOnly[i]!, IMPACT_LABELS[i]) }}</span>
              </span>
            </td>
            <td class="risk-side" />
          </tr>
        </tbody>
      </table>
      <p class="risk-count-line risk-faint">{{ notes }}</p>
    </div>
  </section>
</template>

<style scoped>
  /* The section band, as the editor's section headings: small capitals in the tertiary colour, with the dark theme's
     as a fallback, over a faint tint; the collapse button before the name, the information button after it. */
  .risk-band {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0;
    padding: 2px 6px;
    min-height: 30px;
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .risk-band-title,
  .risk-rail-label {
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  .risk-band-title {
    flex: 1 1 auto;
    min-width: 0;
  }
  .risk-matrix-collapse,
  .risk-matrix-about {
    flex: none;
  }
  .risk-matrix-collapse:focus-visible,
  .risk-matrix-about:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 1px;
  }
  /* The light theme's surface is blue-grey and it declares no tertiary: the band takes the on-surface colour there. */
  .v-theme--light .risk-band-title,
  .v-theme--light .risk-rail-label,
  .v-theme--light .risk-axis {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  /* Collapsed: a rail as tall as the column, tinted as the band, with one button at its top: the chevron, then the
     matrix's name read upwards. */
  .risk-matrix-rail {
    height: 100%;
    background: rgba(var(--v-theme-on-surface), 0.04);
  }
  .risk-rail-toggle {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 0 12px;
    border: 0;
    background: none;
    font: inherit;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    cursor: pointer;
  }
  .risk-rail-toggle:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  .risk-rail-toggle:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .risk-rail-label {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    white-space: nowrap;
  }
  /* Below 960px the column stacks above the table: the rail is a strip across, its name level, and the chevrons point
     down to open and up to close. */
  @media (max-width: 959.98px) {
    .risk-rail-toggle {
      flex-direction: row;
      padding: 6px 12px;
    }
    .risk-rail-label {
      writing-mode: horizontal-tb;
      transform: none;
    }
    .risk-rail-icon,
    .risk-matrix-collapse :deep(.v-icon) {
      transform: rotate(90deg);
    }
  }
  .risk-matrix-body {
    padding: 10px 6px 12px;
  }
  /* Separate cells, 2px apart: an empty cell is an outline, a populated one a tint, so the grid reads without a glyph. */
  .risk-grid {
    margin: 0 auto;
    border-collapse: separate;
    border-spacing: 2px;
    font-variant-numeric: tabular-nums;
  }
  .risk-grid th,
  .risk-grid td {
    padding: 0;
    text-align: center;
    font-weight: 400;
  }
  .risk-tick {
    font-size: 0.6875rem;
    line-height: 1.2;
    padding: 0 2px 2px;
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  .risk-grid .risk-tick-row {
    padding: 0 4px 0 0;
    text-align: right;
  }
  /* The axis names in the band's small capitals: IMPACT over the columns, LIKELIHOOD over the row names. */
  .risk-axis {
    font-size: 0.625rem;
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  .risk-grid .risk-axis-rows {
    padding: 0 4px 2px 0;
    text-align: right;
    vertical-align: bottom;
  }
  .risk-grid-cell {
    width: 44px;
    height: 36px;
  }
  .risk-cell,
  .risk-cell-empty {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-width: 44px;
    height: 36px;
    border-radius: 4px;
  }
  /* On the shell's blue-grey an outline at the border colour's usual 0.12 all but vanishes. */
  .risk-cell-empty {
    border: thin solid rgba(var(--v-border-color), 0.24);
  }
  .risk-cell {
    font: inherit;
    font-weight: 500;
    color: rgb(var(--v-theme-on-surface));
    background: rgba(var(--v-theme-on-surface), 0.06);
    border: 0;
    cursor: pointer;
  }
  .risk-cell:hover {
    background: rgba(var(--v-theme-on-surface), calc(0.06 + var(--v-hover-opacity)));
  }
  .risk-cell-on,
  .risk-cell-on:hover {
    background: rgba(var(--v-theme-secondary), 0.25);
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-secondary));
  }
  .risk-cell:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .risk-grid .risk-side {
    min-width: 16px;
    padding: 0 2px;
    font-size: 0.75rem;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  .risk-faint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .risk-count-line {
    margin: 8px 0 0;
    text-align: center;
  }
</style>
