<script setup lang="ts">
  import { computed, onMounted, onUnmounted, ref } from 'vue'
  import { useRouter } from 'vue-router'
  import type { ContentIndex, Control, Issue, Model } from '@dethernety/dt-core'
  import { useFolderStore } from '@/stores/folderStore'
  import { useIssueStore } from '@/stores/issueStore'
  import { useModelsStore } from '@/stores/modelsStore'
  import { useRecentModels } from '@/composables/useRecentModels'
  import { getNewName } from '@/utils/dataFlowUtils'

  interface SnackBar {
    show: boolean
    message: string
    color: string
  }

  const router = useRouter()
  const folderStore = useFolderStore()
  const issueStore = useIssueStore()
  const modelsStore = useModelsStore()
  const { recent, reconcile } = useRecentModels()

  const snackBar = ref<SnackBar>({ show: false, message: '', color: '' })

  // Every model and control across all folders: the counts, the empty-workspace check, and the
  // reconcile that drops deleted models from the recent list and picks up renames.
  const contentIndex = ref<ContentIndex | null>(null)
  const indexLoading = ref(true)
  const indexFailed = ref(false)

  const openIssues = ref<Issue[] | null>(null)
  const issuesLoading = ref(true)
  const issuesFailed = ref(false)

  const isEmptyWorkspace = computed(() => contentIndex.value !== null && contentIndex.value.models.length === 0)

  // A load that comes back after the page has gone must not reconcile: a model opened since then is not in it.
  let unmounted = false
  onUnmounted(() => { unmounted = true })

  const loadIndex = async (): Promise<void> => {
    indexLoading.value = true
    indexFailed.value = false
    const index = await folderStore.fetchContentIndex()
    if (unmounted) return
    contentIndex.value = index
    indexFailed.value = index === null
    if (index) reconcile(index.models)
    indexLoading.value = false
  }

  const loadIssues = async (): Promise<void> => {
    issuesLoading.value = true
    issuesFailed.value = false
    try {
      openIssues.value = await issueStore.findIssues({ issueStatus: 'open' })
    } catch (err) {
      console.error('Home page issues:', err)
      openIssues.value = null
      issuesFailed.value = true
    } finally {
      issuesLoading.value = false
    }
  }

  const loadAll = (): Promise<unknown> => Promise.all([loadIndex(), loadIssues()])

  onMounted(loadAll)

  // Open model: the model picker, then the editor.
  const showContentSelectDialog = ref(false)
  const onSelectContent = (selectedModels: Model[], _selectedControls: Control[]) => {
    showContentSelectDialog.value = false
    const id = selectedModels[0]?.id
    if (id) router.push({ path: '/dataflow', query: { id } })
  }

  // New model: created at the root folder, then the model dialog opens on it, with the same actions as in the
  // Browser. Its "Open data flow editor" button goes to the editor; closing it stays here.
  const newModelId = ref<string | null>(null)
  const isCreating = ref(false)

  const createModel = async (): Promise<void> => {
    if (isCreating.value) return
    isCreating.value = true
    try {
      const existingNames = contentIndex.value?.models.map(m => m.name) ?? []
      const model = await modelsStore.createModel({
        name: getNewName({ baseName: 'New Model', existingNames }),
        description: 'A new model',
        modules: [],
        folderId: undefined,
      })
      if (model) {
        newModelId.value = model.id
      } else {
        snackBar.value = { show: true, message: `Failed to create model: ${modelsStore.error}`, color: 'error' }
      }
    } finally {
      isCreating.value = false
    }
  }

  // The new model is in the counts from now on, whatever the dialog did with it.
  const closeNewModel = () => {
    newModelId.value = null
    loadIndex()
  }

  const onNewModelSaved = (success: boolean, error?: string) => {
    snackBar.value = success
      ? { show: true, message: 'Model saved', color: 'success' }
      : { show: true, message: error || 'Failed to save model', color: 'error' }
  }

  const onNewModelMoved = (folderId: string | null) => {
    snackBar.value = folderId
      ? { show: true, message: 'Model moved', color: 'success' }
      : { show: true, message: 'Failed to move model', color: 'error' }
    if (folderId) closeNewModel()
  }

  const onNewModelDeleted = (deleted: boolean) => {
    snackBar.value = deleted
      ? { show: true, message: 'Model deleted', color: 'success' }
      : { show: true, message: 'Failed to delete model', color: 'error' }
    if (deleted) closeNewModel()
  }

  // Import (offered on an empty workspace): the dialog shows its own result and warnings, so the imported model
  // opens in the editor once the user closes it.
  const showImportModelDialog = ref(false)
  const importedModelId = ref<string | null>(null)
  const onImported = (modelId?: string) => {
    importedModelId.value = modelId ?? null
  }
  const onImportClosed = () => {
    showImportModelDialog.value = false
    const id = importedModelId.value
    importedModelId.value = null
    if (id) router.push({ path: '/dataflow', query: { id } })
    else loadIndex()
  }
</script>

<template>
  <v-container class="pa-6 pa-md-10" fluid>
    <!-- Header band -->
    <v-sheet class="header-band elevation-3 mb-6" rounded="lg">
      <v-img
        alt=""
        class="header-image"
        cover
        gradient="to right, rgba(0,0,0,0.8), rgba(0,0,0,0.45)"
        height="100%"
        src="/img/main.jpg"
      />
      <div class="header-content d-flex flex-wrap align-center justify-space-between px-6 py-4 ga-4">
        <div>
          <div class="wordmark text-headline-large font-weight-bold">dethernety</div>
          <div class="text-body-medium text-medium-emphasis">Built to analyse, at the pace of change.</div>
        </div>
        <div class="d-flex flex-wrap ga-2">
          <v-btn color="secondary" :loading="isCreating" prepend-icon="mdi-plus" variant="flat" @click="createModel">
            New model
          </v-btn>
          <v-btn color="secondary" prepend-icon="mdi-folder-open-outline" variant="tonal" @click="showContentSelectDialog = true">
            Open model
          </v-btn>
          <v-btn color="secondary" prepend-icon="mdi-file-tree-outline" to="/browser" variant="tonal">
            Browse
          </v-btn>
        </div>
      </div>
    </v-sheet>

    <!-- Empty workspace -->
    <v-sheet
      v-if="isEmptyWorkspace"
      class="pa-10 opacity-80 border-thin rounded-lg elevation-3 text-center"
      color="background"
    >
      <v-icon class="mb-4" color="secondary" icon="mdi-vector-polyline" size="56" />
      <div class="text-headline-small mb-2">Create your first model</div>
      <p class="text-medium-emphasis mb-6">
        Draw your system as a data flow diagram, or import a model you already have.
      </p>
      <div class="d-flex justify-center flex-wrap ga-2">
        <v-btn color="secondary" :loading="isCreating" prepend-icon="mdi-plus" variant="flat" @click="createModel">
          New model
        </v-btn>
        <v-btn color="secondary" prepend-icon="mdi-import" variant="tonal" @click="showImportModelDialog = true">
          Import
        </v-btn>
      </div>
    </v-sheet>

    <!-- The workspace: framed like the Issues page's list, with the counts in its header -->
    <v-sheet
      v-else
      border="opacity-50 quinary thin"
      class="pa-4 pa-md-6 rounded-lg"
      color="transparent"
    >
      <div class="d-flex flex-wrap align-center justify-space-between ga-2 mb-4">
        <h2 class="text-label-medium text-uppercase text-medium-emphasis">Your workspace</h2>
        <WorkspaceCounts
          v-if="!indexLoading && !issuesLoading"
          :controls="contentIndex?.controls.length ?? null"
          :models="contentIndex?.models.length ?? null"
          :open-issues="openIssues?.length ?? null"
        />
      </div>
      <v-row>
        <v-col cols="12" md="6">
          <RecentModelsCard
            :failed="indexFailed"
            :loading="indexLoading"
            :recent="recent"
            @open-model="showContentSelectDialog = true"
            @retry="loadIndex"
          />
        </v-col>
        <v-col cols="12" md="6">
          <OpenIssuesCard :failed="issuesFailed" :issues="openIssues" :loading="issuesLoading" @retry="loadIssues" />
        </v-col>
      </v-row>
    </v-sheet>
  </v-container>

  <ContentSelectDialog
    v-if="showContentSelectDialog"
    content-type="Model"
    select-type="single"
    :show="showContentSelectDialog"
    @close="showContentSelectDialog = false"
    @select="onSelectContent"
  />

  <ModelDialog
    v-if="newModelId !== null"
    :id="newModelId"
    :show="newModelId !== null"
    :show-file-actions="true"
    @model:closed="closeNewModel"
    @model:deleted="onNewModelDeleted"
    @model:moved="onNewModelMoved"
    @model:saved="onNewModelSaved"
    @redirect:issue="router.push({ path: '/issues' })"
  />

  <ImportModelDialog
    v-if="showImportModelDialog"
    :show="showImportModelDialog"
    @import:success="onImported"
    @update:show="onImportClosed"
  />

  <v-snackbar v-model="snackBar.show" :color="snackBar.color" :timeout="3000">
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style scoped>
.header-band {
  position: relative;
  overflow: hidden;
  min-height: 120px;
  background-color: #363640;
}

.header-image {
  position: absolute;
  inset: 0;
}

:deep(.header-image .v-img__img--cover) {
  object-position: center 65%;
}

.header-content {
  position: relative;
  z-index: 1;
  min-height: 120px;
  color: white;
}

.wordmark {
  font-family: 'JetBrains Mono', monospace !important;
}
</style>
