<script setup lang="ts">
  /**
   * The Risks page: the platform risk register across models, in one shell over the canvas. The filter bar on top (the
   * model filter drives the read; the others narrow it here), then the matrix as a column beside one table of the risks,
   * grouped as asked. A risk is something that may happen, judged by management; nothing on this page is computed into
   * a score, and nothing is coloured as an outcome.
   */
  import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import type { RiskFields, RiskSummaryRow } from '@dethernety/dt-core'
  import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
  import { useRiskDialogStore } from '@/stores/riskDialogStore'
  import { useModulesStore } from '@/stores/modulesStore'
  import { useFolderStore } from '@/stores/folderStore'
  import { RISK_COPY, riskErrorMessage, type RiskWriteFailure } from '@/utils/riskRegister/riskCopy'
  import {
    DEFAULT_RISK_FILTERS,
    DEFAULT_RISK_SORT,
    applyRiskFilters,
    distinctOwners,
    filtersActive,
    groupKeyOf,
    sortRiskRows,
    todayLocal,
    type RiskFilters,
    type RiskGroupBy,
    type RiskSort,
  } from '@/utils/riskRegister/riskFilters'
  import { hasRisksDeepLink, parseRisksDeepLink } from '@/utils/riskRegister/risksDeepLink'
  import RiskFilterBar from '@/components/Risks/RiskFilterBar.vue'
  import RiskMatrix from '@/components/Risks/RiskMatrix.vue'
  import RiskTable, { type RiskTableGroup } from '@/components/Risks/RiskTable.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'

  const route = useRoute()
  const router = useRouter()
  const register = useRiskRegisterStore()
  const riskDialog = useRiskDialogStore()
  const modulesStore = useModulesStore()
  const folderStore = useFolderStore()

  const filters = ref<RiskFilters>({ ...DEFAULT_RISK_FILTERS })
  const groupBy = ref<RiskGroupBy>('model')
  const modelIds = ref<string[]>([])
  const expanded = ref<string[]>([])
  /** The groups folded away, by their sort key. */
  const collapsed = ref<string[]>([])
  const sort = ref<RiskSort>({ ...DEFAULT_RISK_SORT })
  const today = ref(todayLocal())
  const indexModels = shallowRef<{ id: string; name: string }[]>([])
  const installedModules = shallowRef<ReadonlySet<string> | null>(null)

  /**
   * Whether the matrix column is open, or collapsed to a rail that gives the table its width. The choice is kept for
   * the next visit; below 960px, where the column stacks above the table, it starts collapsed whatever was kept.
   */
  const MATRIX_OPEN_KEY = 'dt-ui:risks:matrix-open'
  const readMatrixOpen = (): boolean => {
    try {
      if (globalThis.matchMedia?.('(max-width: 959.98px)').matches) return false
      return globalThis.localStorage?.getItem(MATRIX_OPEN_KEY) !== 'false'
    } catch {
      return true
    }
  }
  const matrixOpen = ref(readMatrixOpen())
  watch(matrixOpen, (value) => {
    try {
      globalThis.localStorage?.setItem(MATRIX_OPEN_KEY, String(value))
    } catch {
      // Storage unavailable: the choice lasts for this page only.
    }
  })

  /**
   * The page's one message: a write's outcome, with Reload after a stale write or Undo after a close. `seq` keys the
   * snackbar, so each message is a new one with its full timeout rather than the rest of the one it replaced.
   */
  interface Snack {
    show: boolean
    message: string
    reloadModel: string | null
    undo: { riskId: string; modelId: string } | null
    seq: number
  }
  const snack = ref<Snack>({ show: false, message: '', reloadModel: null, undo: null, seq: 0 })
  const say = (message: string, extra: Partial<Pick<Snack, 'reloadModel' | 'undo'>> = {}) => {
    snack.value = { show: true, message, reloadModel: null, undo: null, ...extra, seq: snack.value.seq + 1 }
  }
  const confirmDelete = shallowRef<RiskSummaryRow | null>(null)
  const confirmUnlink = shallowRef<{ row: RiskSummaryRow; key: string } | null>(null)

  /**
   * The rows read, narrowed to the models the filter asks for: while a read of other models runs, rows held from the
   * earlier models stay hidden instead of showing under the new filter.
   */
  const rows = computed(() => {
    const asked = modelIds.value
    if (asked.length === 0) return register.summaries
    return register.summaries.filter((r) => asked.includes(r.modelId))
  })
  const shown = computed(() => applyRiskFilters(rows.value, filters.value, today.value))
  const matrixRows = computed(() => applyRiskFilters(rows.value, { ...filters.value, cell: null }, today.value))
  const hidden = computed(() => rows.value.length - shown.value.length)
  const owners = computed(() => distinctOwners(rows.value))
  const modelCount = computed(() => new Set(shown.value.map((r) => r.modelId)).size)
  const effectiveGroupBy = computed<RiskGroupBy>(() => (groupBy.value === 'model' && modelCount.value <= 1 ? 'none' : groupBy.value))

  const modelItems = computed(() => {
    const byId = new Map<string, string>()
    for (const m of indexModels.value) byId.set(m.id, m.name || m.id)
    for (const r of rows.value) if (!byId.has(r.modelId)) byId.set(r.modelId, r.modelName ?? r.modelId)
    for (const id of modelIds.value) if (!byId.has(id)) byId.set(id, id)
    return [...byId.entries()].map(([value, title]) => ({ value, title })).sort((a, b) => a.title.localeCompare(b.title))
  })

  /**
   * One discriminant for the list region; `list` wins whenever rows are shown, so a refetch never blanks it. A failed
   * read with earlier rows still held keeps them, under the `refreshFailed` line.
   */
  const pageState = computed<'list' | 'loading' | 'forbidden' | 'failed' | 'empty' | 'filtered-empty'>(() => {
    if (register.listState === 'forbidden') return 'forbidden'
    if (shown.value.length > 0) return 'list'
    if (register.listState === 'loading' || register.listState === 'idle') return 'loading'
    if (rows.value.length === 0) return register.listState === 'failed' ? 'failed' : 'empty'
    return 'filtered-empty'
  })
  const refreshFailed = computed(() => register.listState === 'failed' && rows.value.length > 0)

  /** The default filters hide every risk read (all of them closed): Clear would change nothing, so it shows all. */
  const defaultsHideAll = computed(
    () => rows.value.length > 0 && applyRiskFilters(rows.value, { ...DEFAULT_RISK_FILTERS }, today.value).length === 0,
  )
  const clearLabel = computed(() => (defaultsHideAll.value ? RISK_COPY.showAll : RISK_COPY.clearFilters))
  /**
   * Whether Clear has anything to do: some filter is on, or the defaults hide every risk and the page does not
   * already show them all.
   */
  const clearShown = computed(() =>
    defaultsHideAll.value
      ? !(filters.value.status === 'all' && !filtersActive({ ...filters.value, status: DEFAULT_RISK_FILTERS.status }))
      : filtersActive(filters.value),
  )
  /** What each toggle chip would show, the other filters as they are. */
  const chipCounts = computed(() => ({
    unassessed: applyRiskFilters(rows.value, { ...filters.value, assessment: 'unassessed' }, today.value).length,
    assessed: applyRiskFilters(rows.value, { ...filters.value, assessment: 'assessed' }, today.value).length,
    overdue: applyRiskFilters(rows.value, { ...filters.value, overdueOnly: true }, today.value).length,
  }))

  const groups = computed<RiskTableGroup[]>(() => {
    if (effectiveGroupBy.value === 'none') return [{ sortKey: '', label: '', rows: sortRiskRows(shown.value, sort.value) }]
    const map = new Map<string, RiskTableGroup>()
    for (const row of shown.value) {
      const key = groupKeyOf(row, effectiveGroupBy.value)
      if (!map.has(key.sortKey)) map.set(key.sortKey, { ...key, rows: [] })
      map.get(key.sortKey)!.rows.push(row)
    }
    return [...map.values()]
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))
      .map((group) => ({ ...group, rows: sortRiskRows(group.rows, sort.value) }))
  })

  /** The model column shows only when the list holds more than one model and the groups do not already name it. */
  const showModel = computed(() => effectiveGroupBy.value !== 'model' && modelCount.value > 1)

  // Folded groups are keyed by the grouping: another grouping starts with every group open.
  watch(groupBy, () => {
    collapsed.value = []
  })

  /** The models the last read asked for, as one key: the model filter's watcher does not read them twice. */
  let lastAsked: string | null = null
  const keyOf = (ids: readonly string[]) => (ids.length > 0 ? [...ids].sort().join('\u0000') : '*')

  const read = () => {
    lastAsked = keyOf(modelIds.value)
    return register.fetchAll(modelIds.value.length > 0 ? [...modelIds.value] : undefined)
  }

  watch(modelIds, (ids) => {
    if (keyOf(ids) !== lastAsked) void read()
  })

  /** The hidden-rows line's action: every filter off, closed risks included, so nothing read stays hidden. */
  const showAll = () => {
    filters.value = { ...DEFAULT_RISK_FILTERS, status: 'all' }
  }

  /** Back to the default filters, or every risk when the defaults would hide them all. */
  const clearFilters = () => {
    if (defaultsHideAll.value) showAll()
    else filters.value = { ...DEFAULT_RISK_FILTERS }
  }

  const refresh = () => {
    today.value = todayLocal()
    void read()
  }

  const newRisk = () => {
    const only = modelIds.value.length === 1 ? modelIds.value[0]! : null
    const name = only ? modelItems.value.find((m) => m.value === only)?.title : undefined
    void riskDialog.open({ mode: 'add', subject: { kind: 'model', modelId: only, modelName: name } })
  }

  const showFailure = (reason: RiskWriteFailure | 'unlinkGone', modelId: string | null) => {
    say(riskErrorMessage(reason), { reloadModel: reason === 'stale' ? modelId : null })
  }

  const onSetStatus = async (row: RiskFields, status: 'open' | 'closed') => {
    const result = await register.setStatus(row, status)
    if (!result.ok) {
      showFailure(result.reason, row.modelId)
      return
    }
    // The default Open view drops a closed risk from the list: the message names it, with Undo to reopen it.
    if (status === 'closed') say(RISK_COPY.riskClosed(row.refId), { undo: { riskId: row.riskId, modelId: row.modelId } })
    else say(RISK_COPY.riskReopened(row.refId))
  }

  /**
   * Undo a close: reopen the risk at its current revision. The rows the store re-read after the close hold it, unless
   * the model filter changed since; then its model's register is read for it, and only a read without it is "gone".
   */
  const undoClose = async () => {
    const target = snack.value.undo
    snack.value.show = false
    if (!target) return
    let row: RiskFields | undefined = rows.value.find((r) => r.riskId === target.riskId)
    if (!row) {
      await register.fetchModelRegister(target.modelId)
      if (!(await register.whenRegisterSettled(target.modelId))) {
        showFailure('failed', null)
        return
      }
      row = register.registerOf(target.modelId)?.find((r) => r.riskId === target.riskId)
    }
    if (!row) {
      showFailure('gone', null)
      return
    }
    await onSetStatus(row, 'open')
  }

  const onDelete = async () => {
    const row = confirmDelete.value
    confirmDelete.value = null
    if (!row) return
    const result = await register.deleteRisk(row)
    if (!result.ok) showFailure(result.reason, row.modelId)
    else say(RISK_COPY.riskDeleted(row.refId))
  }

  const onUnlink = async () => {
    const target = confirmUnlink.value
    confirmUnlink.value = null
    if (!target) return
    const result = await register.unlinkEvidence(target.row.riskId, target.row.modelId, target.key)
    if (!result.ok) showFailure(result.reason === 'gone' ? 'unlinkGone' : result.reason, target.row.modelId)
  }

  const reloadModel = () => {
    const id = snack.value.reloadModel
    snack.value.show = false
    if (id) void register.refresh(id)
  }

  const openInModel = (row: RiskSummaryRow, elementId: string | null, tab: 'general' | 'exposures' | null) => {
    const query: Record<string, string> = { id: row.modelId }
    if (elementId) query.element = elementId
    if (elementId && tab) query.tab = tab
    void router.push({ path: '/dataflow', query })
  }

  let alive = true
  onUnmounted(() => {
    alive = false
  })

  /** Open a deep-linked risk in the rows the page's own read just returned. */
  const openLinked = async (riskId: string) => {
    const row = rows.value.find((r) => r.riskId === riskId)
    if (!row) return
    if (row.status === 'closed' && filters.value.status === 'open') filters.value = { ...filters.value, status: 'all' }
    expanded.value = [riskId]
    collapsed.value = []
    await nextTick()
    if (!alive) return
    document.querySelector(`[data-risk-row="${CSS.escape(riskId)}"]`)?.scrollIntoView?.({ block: 'center' })
  }

  onMounted(async () => {
    // A deep link (`?model=<id>&risk=<riskId>`) is applied once and then dropped from the address.
    const link = parseRisksDeepLink(route.query)
    if (hasRisksDeepLink(route.query)) {
      const query = { ...route.query }
      delete query.model
      delete query.risk
      void router.replace({ query })
    }
    // The read is awaited here, so the deep link opens in its answer, not in rows held from before; the model
    // filter's watcher sees the models this read asked for and does not read them again.
    if (link.model) modelIds.value = [link.model]
    const reading = read()
    // Best effort: what is installed only changes a line of module evidence.
    void modulesStore
      .fetchModules()
      .then((modules) => {
        installedModules.value = new Set(modules.map((m) => m.name).filter((n): n is string => Boolean(n)))
      })
      .catch(() => {})
    void folderStore.fetchContentIndex().then((index) => {
      indexModels.value = index?.models ?? []
    })
    await reading
    if (!link.risk) return
    // Open only from the latest read, and only when it succeeded: a read started meanwhile (a filter change, a write)
    // supersedes this one, and the rows held until it lands are older than the link.
    const settled = await register.whenListSettled()
    if (alive && settled) await openLinked(link.risk)
  })
</script>

<template>
  <v-container class="risks-page pa-0 ma-0" fluid>
    <v-card
      border="thin opacity-25"
      class="risks-shell mx-5 mt-2 pa-0 rounded-lg overflow-hidden d-flex flex-column"
      elevation="2"
    >
      <div class="risks-bar">
        <RiskFilterBar
          v-model:filters="filters"
          v-model:group-by="groupBy"
          v-model:model-ids="modelIds"
          :clear-label="clearLabel"
          :clear-shown="clearShown"
          :counts="chipCounts"
          :loading="register.listState === 'loading'"
          :models="modelItems"
          :owners="owners"
          @clear="clearFilters"
          @new-risk="newRisk"
          @refresh="refresh"
        />
        <div v-if="refreshFailed || (hidden > 0 && pageState === 'list') || register.truncated" class="risks-notes">
          <span v-if="refreshFailed" class="risks-refresh-failed" role="status">
            <span class="risks-faint">{{ RISK_COPY.refreshFailed }}</span>
            <v-btn class="risks-retry text-none ml-2" color="secondary" size="small" variant="text" @click="refresh">
              {{ RISK_COPY.tryAgain }}
            </v-btn>
          </span>
          <span v-if="hidden > 0 && pageState === 'list'" class="risks-hidden">
            <span class="risks-faint">{{ RISK_COPY.hiddenByFilters(hidden) }}</span>
            <v-btn class="risks-show-all text-none" color="secondary" size="small" variant="text" @click="showAll">{{ RISK_COPY.showAll }}</v-btn>
          </span>
          <span v-if="register.truncated" class="risks-truncated risks-faint">{{ RISK_COPY.truncated(register.limit) }}</span>
        </div>
      </div>

      <div class="risks-split">
        <aside
          v-if="pageState !== 'forbidden' && pageState !== 'failed'"
          :class="['risks-matrix-col', { 'risks-matrix-col--rail': !matrixOpen }]"
        >
          <RiskMatrix
            v-model:open="matrixOpen"
            :include-closed="filters.status !== 'open'"
            :rows="matrixRows"
            :selected-cell="filters.cell"
            @select-cell="(key) => (filters = { ...filters, cell: key })"
          />
        </aside>

        <div class="risks-main">
          <div v-if="pageState === 'forbidden'" class="risks-state risks-forbidden">
            <v-icon class="mb-3" icon="mdi-lock-outline" size="48" />
            <div class="text-body-large mb-1">{{ RISK_COPY.forbidden }}</div>
          </div>
          <div v-else-if="pageState === 'loading'" class="risks-loading pa-3">
            <v-skeleton-loader v-for="n in 5" :key="n" class="mb-1" type="list-item-two-line" />
          </div>
          <div v-else-if="pageState === 'failed'" class="risks-state risks-failed">
            <v-icon class="mb-3" color="error" icon="mdi-alert-circle-outline" size="48" />
            <div class="text-body-large mb-1">{{ RISK_COPY.loadFailed }}</div>
            <v-btn class="mt-3" color="secondary" variant="outlined" @click="refresh">{{ RISK_COPY.tryAgain }}</v-btn>
          </div>
          <div v-else-if="pageState === 'empty'" class="risks-state risks-empty">
            <v-icon class="mb-3" icon="mdi-scale-balance" size="48" />
            <div class="text-body-large mb-1">{{ RISK_COPY.empty }}</div>
            <div class="text-body-small text-disabled">{{ RISK_COPY.riskVsIssue }}</div>
            <v-btn class="mt-3" color="secondary" prepend-icon="mdi-plus" variant="outlined" @click="newRisk">{{ RISK_COPY.newRisk }}</v-btn>
          </div>
          <div v-else-if="pageState === 'filtered-empty'" class="risks-state risks-filtered-empty">
            <v-icon class="mb-3" icon="mdi-filter-variant-remove" size="48" />
            <div class="text-body-large mb-1">{{ RISK_COPY.filteredEmpty }}</div>
            <v-btn class="risks-clear mt-3" color="secondary" variant="outlined" @click="clearFilters">{{ clearLabel }}</v-btn>
          </div>

          <RiskTable
            v-else
            v-model:collapsed="collapsed"
            v-model:expanded="expanded"
            v-model:sort="sort"
            :groups="groups"
            :installed-modules="installedModules"
            :show-model="showModel"
            :today="today"
            @delete="(row) => (confirmDelete = row)"
            @edit="(row) => riskDialog.open({ mode: 'edit', row })"
            @open-model="openInModel"
            @set-status="onSetStatus"
            @unlink="(row, key) => (confirmUnlink = { row, key })"
          />
        </div>
      </div>
    </v-card>

    <ConfirmDeleteDialog
      :confirm-label="RISK_COPY.delete"
      :message="RISK_COPY.deleteMessage(confirmDelete?.refId ?? null)"
      :show="confirmDelete !== null"
      :title="RISK_COPY.deleteTitle"
      @delete:canceled="confirmDelete = null"
      @delete:confirmed="onDelete"
    />
    <ConfirmDeleteDialog
      confirm-color="secondary"
      confirm-icon="mdi-link-variant-off"
      :confirm-label="RISK_COPY.unlink"
      icon="mdi-link-variant-off"
      :message="RISK_COPY.unlinkMessage"
      :show="confirmUnlink !== null"
      :title="RISK_COPY.unlinkTitle"
      @delete:canceled="confirmUnlink = null"
      @delete:confirmed="onUnlink"
    />

    <v-snackbar :key="snack.seq" v-model="snack.show" class="risks-snackbar" timeout="8000">
      {{ snack.message }}
      <template v-if="snack.reloadModel || snack.undo" #actions>
        <v-btn v-if="snack.reloadModel" variant="text" @click="reloadModel">{{ RISK_COPY.reload }}</v-btn>
        <v-btn v-if="snack.undo" class="risks-undo" variant="text" @click="undoClose">{{ RISK_COPY.undo }}</v-btn>
      </template>
    </v-snackbar>
  </v-container>
</template>

<style scoped>
  /*
   * The one surface over the canvas, as tall as the window leaves: only its parts scroll, never the page. v-main pads
   * itself by the room the app bar takes (--v-layout-top, --v-layout-bottom), so the shell is the window less that
   * room, its 8px top margin and a 16px gap below: it ends 16px above the window's foot, at any window height.
   *
   * Its fill is the page's blue-grey at 85% (docs/architecture/frontend/DESIGN_LANGUAGE.md §3): only the fill lets the
   * dotted page through, never the text, so no opacity on the card itself.
   */
  .risks-shell {
    height: calc(100dvh - var(--v-layout-top, 0px) - var(--v-layout-bottom, 0px) - 24px);
    background-color: rgba(var(--v-theme-background), 0.85);
  }
  /* The light theme's background is a light grey under the surface's light text: the shell keeps the surface there. */
  .v-theme--light .risks-shell {
    background-color: rgb(var(--v-theme-surface));
  }
  /* Vuetify draws a secondary text or outlined button's label, and with it its border and icon, in the plain secondary,
     about 3.6:1 on the blue-grey: on the dark shell they take the secondary text colour (styles/main.scss). The light
     theme's buttons keep their own on-surface rules. */
  .v-theme--dark .risks-shell :deep(.v-btn.text-secondary) {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
  }
  .risks-bar {
    flex: none;
    padding: 12px 16px 8px;
  }
  .risks-notes {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 16px;
    margin-top: 6px;
  }
  .risks-faint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  /* The matrix beside the table, in one bordered box under the bar. */
  .risks-split {
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
    margin: 0 16px 12px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: hidden;
  }
  /* Both scrolling parts are positioned: the hidden texts (`d-sr-only`, absolute) in their rows then overflow the
     part that scrolls them, not the shell, which a scroll into view would otherwise move, cutting off the bar. */
  .risks-matrix-col {
    position: relative;
    flex: 0 0 300px;
    min-width: 0;
    border-right: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    overflow-y: auto;
  }
  /* Collapsed to its rail: the table takes the rest. */
  .risks-matrix-col--rail {
    flex-basis: 40px;
    overflow: hidden;
  }
  .risks-main {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    overflow: auto;
  }
  /* Below 960px the matrix stacks above the table. */
  @media (max-width: 959.98px) {
    .risks-split {
      flex-direction: column;
    }
    .risks-matrix-col,
    .risks-matrix-col--rail {
      flex: none;
      max-height: 50%;
      border-right: 0;
      border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    }
    .risks-main {
      min-height: 0;
    }
  }
  .risks-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 40px 16px;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
</style>
