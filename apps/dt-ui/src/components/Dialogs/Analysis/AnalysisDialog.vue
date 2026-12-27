<script setup lang="ts">
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
  import { useAnalysisStore } from '@/stores/analysisStore'
  import { Analysis } from '@dethernety/dt-core'
  import {
    phaseOf,
    PHASE_LABELS,
    PHASE_COLOR,
    PHASE_ICON,
    PHASE_PRIMARY,
    phaseShowsBadge,
    phaseShowsDelete,
    phaseShowsRerun,
    errorReason,
  } from '@/utils/analysisPhase'
  import { dateSortValue, formatDateTime, NO_DATE } from '@/utils/formatDateTime'
  import { formatRelative } from '@/utils/relativeTime'

  import { useRouter } from 'vue-router'
  import { useDate } from 'vuetify'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import AnalysisFlowDialog from '@/components/Dialogs/Analysis/AnalysisFlowDialog.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'

  interface Props {
    modelId: string
  }
  const props = defineProps<Props>()
  // Announced when the user leaves for an analysis's results. A host that floats
  // this list over the results page (ModelAnalysisDialog) has to dismiss itself —
  // the route watcher there cannot stand in, because re-selecting the analysis
  // already on screen pushes an identical query and never fires.
  const emit = defineEmits(['results:opened'])
  const showDeleteAnalysisDialog = ref<boolean>(false)
  const showAnalysisFlowDialog = ref<boolean>(false)
  const analysisIdToDelete = ref<string | undefined>(undefined)
  const analysisIdToShow = ref<string | undefined>(undefined)
  const analysisStore = useAnalysisStore()
  const router = useRouter()
  const fetchTimer = ref<ReturnType<typeof setInterval> | null>(null)
  const date = useDate()

  const isFirstFetch = ref(true)
  analysisStore.fetchAnalyses({ elementId: props.modelId }).finally(() => {
    isFirstFetch.value = false
  })

  onMounted(() => {
    fetchTimer.value = setInterval(() => {
      analysisStore.fetchAnalyses({ elementId: props.modelId })
    }, 5000)
  })

  onBeforeUnmount(() => {
    if (fetchTimer.value) {
      clearInterval(fetchTimer.value)
    }
  })

  const headers = [
    { title: 'Name', key: 'name' },
    // The dates sit under `status`; without `value`, sorting would read a top-level field that isn't there.
    { title: 'Created', key: 'createdAt', value: (item: Analysis) => dateSortValue(item.status?.createdAt) },
    { title: 'Updated', key: 'updatedAt', value: (item: Analysis) => dateSortValue(item.status?.updatedAt) },
    { title: 'Status', key: 'status' },
    { title: '', key: 'actions', sortable: false },
  ]

  const analysisClasses = computed(() => analysisStore.analysisClasses)

  // Short in the cell; the whole date is its tooltip.
  const shortDate = (value: unknown) =>
    formatDateTime(date, value) === NO_DATE ? NO_DATE : formatRelative(value instanceof Date ? value.toISOString() : String(value))

  // The placeholder shows only on the first load; the 5s polls refresh in place without
  // flashing it, on a model with no analyses too.
  const isInitialLoading = computed(() => isFirstFetch.value && analysisStore.analyses.length === 0)
  const countLine = computed(() => {
    const count = analysisStore.analyses.length
    return count === 0 ? '' : `${count} ${count === 1 ? 'analysis' : 'analyses'}`
  })

  // Track which item is being edited
  const editingNameItem = ref<string | null>(null)
  const editingDescriptionItem = ref<string | null>(null)
  const editedName = ref<string>('')
  const editedDescription = ref<string>('')

  const startEditingName = (item: Analysis) => {
    editingNameItem.value = item.id || null
    editingDescriptionItem.value = null
    editedName.value = item.name || ''
    editedDescription.value = item.description || ''
  }

  const startEditingDescription = (item: Analysis) => {
    editingDescriptionItem.value = item.id || null
    editingNameItem.value = null
    editedName.value = item.name || ''
    editedDescription.value = item.description || ''
  }

  // Esc leaves the field as it was, and the dialog open.
  const cancelEditing = () => {
    editingNameItem.value = null
    editingDescriptionItem.value = null
  }

  const finishEditingName = (item: Analysis) => {
    if (!editingNameItem.value) return
    // Create a copy to avoid mutating props
    const updatedAnalysis = { ...item, name: editedName.value, description: item.description }
    updateAnalysis(updatedAnalysis)
    editingNameItem.value = null
  }

  const finishEditingDescription = (item: Analysis) => {
    if (!editingDescriptionItem.value) return
    // Create a copy to avoid mutating props
    const updatedAnalysis = { ...item, name: item.name, description: editedDescription.value }
    updateAnalysis(updatedAnalysis)
    editingDescriptionItem.value = null
  }

  const createAnalysis = (analysisClassId: string) => {
    const analysisClass = analysisClasses.value.find(c => c.id === analysisClassId)
    analysisStore.createAnalysis({
      name: analysisClass?.name || 'New Analysis',
      description: analysisClass?.name || 'New Analysis',
      type: analysisClass?.type || '',
      category: analysisClass?.category || '',
      elementId: props.modelId,
      analysisClassId,
    })
  }

  const deleteAnalysis = (analysisId: string | undefined) => {
    if (!analysisId) return
    analysisStore.deleteAnalysis({ analysisId })
    showDeleteAnalysisDialog.value = false
    analysisIdToDelete.value = undefined
  }

  // Optimistic on-click feedback for the mutating primaries (Run/Retry):
  // the button disables immediately on click instead of waiting for the 5s poll,
  // so a user cannot double-click into a double-run. Local + bounded — pruned by
  // the watcher below once the poll shows the run started, and on submit failure.
  const pendingRun = ref<Set<string>>(new Set())
  const isPending = (id: string | undefined): boolean => !!id && pendingRun.value.has(id)
  const removePending = (id: string) => {
    if (!pendingRun.value.has(id)) return
    const next = new Set(pendingRun.value)
    next.delete(id)
    pendingRun.value = next
  }

  // Run/Retry (and the overflow Re-run). Decoupled from opening the flow dialog:
  // the row transitions to Working on the next poll; the user opens the flow
  // themselves via "View progress" if they want to watch.
  const triggerRun = (analysisId: string | undefined) => {
    if (!analysisId) return
    pendingRun.value = new Set(pendingRun.value).add(analysisId)
    analysisStore.runAnalysis({ analysisId }).catch(() => removePending(analysisId))
    // Safety net: self-heal the optimistic flag if the backend never reports a
    // phase change (e.g. a Retry that re-fails without ever passing through
    // Working), so the button can't spin forever. The watcher below clears it
    // sooner on the normal path; removePending is idempotent.
    setTimeout(() => removePending(analysisId), 15000)
  }

  // Clear the optimistic flag once the backend reports the run is no longer
  // Ready/Failed (i.e. it actually started or finished). Also prevents stale
  // membership from disabling a future Retry on a row that ran earlier.
  watch(() => analysisStore.analyses, list => {
    if (pendingRun.value.size === 0) return
    const next = new Set(pendingRun.value)
    let changed = false
    for (const id of pendingRun.value) {
      const found = list.find(a => a.id === id)
      const phase = found ? phaseOf(found.status) : undefined
      if (!found || (phase !== 'ready' && phase !== 'failed')) {
        next.delete(id)
        changed = true
      }
    }
    if (changed) pendingRun.value = next
  })

  // The phase's primary button dispatches to the right handler.
  const onPrimary = (item: Analysis) => {
    const action = PHASE_PRIMARY[phaseOf(item.status)].action
    switch (action) {
      case 'run':
      case 'retry':
        triggerRun(item.id)
        break
      case 'viewProgress':
      case 'answer':
        openAnalysisFlow(item.id)
        break
      case 'viewResults':
        openResults(item.id)
        break
    }
  }

  const updateAnalysis = (analysis: Analysis) => {
    analysisStore.updateAnalysis({
      analysisId: analysis.id || '',
      name: analysis.name || '',
      description: analysis.description || '',
      type: analysis.type || '',
      category: analysis.category || '',
    })
  }

  const openResults = (id: string | undefined) => {
    if (!id) return
    router.push({ path: '/analysisresults', query: { id } })
    emit('results:opened')
  }

  const openAnalysisFlow = (id: string | undefined) => {
    if (!id) return
    analysisIdToShow.value = id
    showAnalysisFlowDialog.value = true
  }

  const closeAnalysisFlow = () => {
    showAnalysisFlowDialog.value = false
    analysisIdToShow.value = undefined
  }

</script>

<template>
  <!-- eslint-disable vue/no-template-shadow -->
  <div class="analyses">
    <div class="analyses-bar d-flex align-center px-3 py-2">
      <span class="analyses-count">{{ countLine }}</span>
      <v-spacer />
      <v-menu>
        <template #activator="{ props }">
          <v-btn append-icon="mdi-chevron-down" color="secondary" prepend-icon="mdi-plus" variant="outlined" v-bind="props">New analysis</v-btn>
        </template>
        <v-list density="compact">
          <v-list-item
            v-for="analysisClass in analysisClasses"
            :key="analysisClass.id"
            :title="analysisClass.name"
            @click="createAnalysis(analysisClass.id)"
          />
        </v-list>
      </v-menu>
    </div>

    <v-skeleton-loader v-if="isInitialLoading" class="analyses-table" color="transparent" type="table-row@4" />
    <StateBlock
      v-else-if="analysisStore.analyses.length === 0"
      hint="Start one with New analysis"
      icon="mdi-creation-outline"
      title="No analyses on this model yet"
    />
    <!-- Every row is shown and only the rows scroll, so there is no pager. -->
    <v-data-table
      v-else
      class="analyses-table"
      fixed-header
      :headers="headers"
      hide-default-footer
      item-value="id"
      :items="analysisStore.analyses"
      items-per-page="-1"
    >
      <template #item.name="{ item }">
        <div class="py-2">
          <v-text-field
            v-if="editingNameItem === item.id"
            v-model="editedName"
            autofocus
            density="compact"
            hide-details
            label="Name"
            variant="outlined"
            @blur="finishEditingName(item)"
            @keydown.enter.prevent="finishEditingName(item)"
            @keydown.esc.stop="cancelEditing"
          />
          <div v-else class="text-truncate" :title="item.name">{{ item.name }}</div>
          <v-textarea
            v-if="editingDescriptionItem === item.id"
            v-model="editedDescription"
            autofocus
            class="mt-2"
            density="compact"
            hide-details
            label="Description"
            rows="3"
            variant="outlined"
            @blur="finishEditingDescription(item)"
            @keydown.esc.stop="cancelEditing"
          />
          <!-- A new analysis starts with its name as its description: said once. -->
          <div
            v-else-if="item.description && item.description !== item.name"
            class="analysis-description text-truncate"
            :title="item.description"
          >{{ item.description }}</div>
        </div>
      </template>
      <template #item.createdAt="{ item }">
        <span class="analysis-date" :title="formatDateTime(date, item.status?.createdAt)">{{ shortDate(item.status?.createdAt) }}</span>
      </template>
      <template #item.updatedAt="{ item }">
        <span class="analysis-date" :title="formatDateTime(date, item.status?.updatedAt)">{{ shortDate(item.status?.updatedAt) }}</span>
      </template>
      <template #item.status="{ item }">
        <v-tooltip :disabled="phaseOf(item.status) !== 'failed'" location="top" :text="errorReason(item.status)">
          <template #activator="{ props: tProps }">
            <span v-bind="tProps" class="analysis-status">
              <v-icon :color="PHASE_COLOR[phaseOf(item.status)] || undefined" :icon="PHASE_ICON[phaseOf(item.status)]" size="small" />
              {{ PHASE_LABELS[phaseOf(item.status)] }}
            </span>
          </template>
        </v-tooltip>
      </template>
      <template #item.actions="{ item }">
        <div class="d-flex justify-end align-center ga-1">
          <!-- The one thing to do next with this analysis. Run and Retry start something, so they are outlined and
               react at once to the click; a dot marks one that waits for an answer. -->
          <v-badge color="warning" dot :model-value="phaseShowsBadge(phaseOf(item.status))">
            <v-btn
              color="secondary"
              :disabled="PHASE_PRIMARY[phaseOf(item.status)].mutate && isPending(item.id)"
              :loading="PHASE_PRIMARY[phaseOf(item.status)].mutate && isPending(item.id)"
              :prepend-icon="PHASE_PRIMARY[phaseOf(item.status)].icon"
              :variant="PHASE_PRIMARY[phaseOf(item.status)].mutate ? 'outlined' : 'text'"
              @click="onPrimary(item)"
            >{{ PHASE_PRIMARY[phaseOf(item.status)].label }}</v-btn>
          </v-badge>
          <v-menu>
            <template #activator="{ props: menuProps }">
              <v-btn
                v-bind="menuProps"
                :aria-label="`More for ${item.name}`"
                color="foreground"
                icon="mdi-dots-vertical"
                size="small"
                variant="text"
              />
            </template>
            <v-list density="compact">
              <v-list-item
                v-if="phaseShowsRerun(phaseOf(item.status))"
                prepend-icon="mdi-refresh"
                title="Re-run"
                @click="triggerRun(item.id)"
              />
              <v-list-item prepend-icon="mdi-pencil-outline" title="Rename" @click="startEditingName(item)" />
              <v-list-item prepend-icon="mdi-text-box-edit-outline" title="Edit description" @click="startEditingDescription(item)" />
              <!-- Only when nothing is in flight. -->
              <v-list-item
                v-if="phaseShowsDelete(phaseOf(item.status))"
                base-color="error"
                prepend-icon="mdi-trash-can-outline"
                title="Delete"
                @click="analysisIdToDelete = item.id; showDeleteAnalysisDialog = true"
              />
            </v-list>
          </v-menu>
        </div>
      </template>
    </v-data-table>
  </div>
  <ConfirmDeleteDialog
    v-if="showDeleteAnalysisDialog"
    :message="`Delete the analysis ${analysisStore.analyses.find(analysis => analysis.id === analysisIdToDelete)?.name ?? ''}? This cannot be undone.`"
    title="Delete analysis"
    :show="showDeleteAnalysisDialog"
    @delete:canceled="showDeleteAnalysisDialog = false"
    @delete:confirmed="deleteAnalysis(analysisIdToDelete)"
  />
  <AnalysisFlowDialog
    :analysis-id="analysisIdToShow"
    :show="showAnalysisFlowDialog"
    @close="closeAnalysisFlow"
  />
</template>

<style scoped>
  .analyses {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }
  .analyses-bar {
    flex: 0 0 auto;
  }
  .analyses-count,
  .analysis-description {
    font-size: 0.8125rem;
    opacity: 0.7;
  }
  .analyses-table {
    flex: 1 1 auto;
    min-height: 0;
    background: transparent;
  }
  /* The name takes the width the other columns leave, and is cut there. */
  .analyses-table :deep(table) {
    table-layout: fixed;
  }
  .analyses-table :deep(th:nth-child(2)),
  .analyses-table :deep(th:nth-child(3)),
  .analyses-table :deep(th:nth-child(4)) {
    width: 124px;
  }
  .analyses-table :deep(th:nth-child(5)) {
    width: 250px;
  }
  .analysis-date,
  .analysis-status {
    white-space: nowrap;
  }
</style>
