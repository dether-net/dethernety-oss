<script setup lang="ts">
  import { computed, nextTick, onMounted, ref, watch } from 'vue'
  import { useFolderStore } from '@/stores/folderStore'
  import { useModelsStore } from '@/stores/modelsStore'
  import { useControlsStore } from '@/stores/controlsStore'
  import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
  import type { Folder } from '@dethernety/dt-core'
  import { Control, Model } from '@dethernety/dt-core'
  import { getNewName } from '@/utils/dataFlowUtils'
  import { collapseTrail, folderAncestors } from '@/utils/breadcrumbs'
  import type { BrowserSearchResult } from '@/utils/browserSearch'
  import { useDisplay } from 'vuetify'
  import BrowserSearch from '@/components/Browser/BrowserSearch.vue'

  interface SnackBar {
    show: boolean
    message: string
    color: string
  }

  const showFolderDialog = ref(false)
  const folderDialogType = ref<'create' | 'edit'>('create')
  const folderStore = useFolderStore()
  const route = useRoute()
  const router = useRouter()
  const breadcrumbs = ref<{ title: string, to: string }[]>([])
  const showDeleteFolderDialog = ref(false)
  const showFolderSelectDialog = ref(false)
  const snackBar = ref<SnackBar>({ show: false, message: '', color: '' })
  const showModelDialog = ref(false)
  const showControlDialog = ref(false)
  const selectedControlId = ref<string | null>(null)

  const modelsStore = useModelsStore()
  const models = computed(() => modelsStore.models)
  const selectedModelId = ref<string | null>(null)

  const showImportModelDialog = ref(false)

  const controlsStore = useControlsStore()

  const controls = computed(() => controlsStore.controls)

  // Content (models + controls) skeleton, debounced. Folder navigation re-fetches
  // content while folders persist; showing skeletons instantly would flicker on
  // fast (warm-backend) switches. We only reveal skeletons if a fetch is still
  // in flight after a short grace period, so snappy navigations show no flash.
  const contentLoading = computed(() => modelsStore.isLoading || controlsStore.isLoading)
  const showContentSkeleton = ref(false)
  let contentSkeletonTimer: ReturnType<typeof setTimeout> | null = null

  watch(contentLoading, loading => {
    if (loading) {
      if (contentSkeletonTimer) return
      contentSkeletonTimer = setTimeout(() => {
        if (contentLoading.value) showContentSkeleton.value = true
        contentSkeletonTimer = null
      }, 150)
    } else {
      if (contentSkeletonTimer) {
        clearTimeout(contentSkeletonTimer)
        contentSkeletonTimer = null
      }
      showContentSkeleton.value = false
    }
  })

  const buildBreadcrumbs = (folder: Folder | undefined): { title: string, to: string }[] => [
    { title: '🏠 Home', to: '/browser?dir=root' },
    ...folderAncestors(folder?.id, folderStore.folders)
      .map(ancestor => ({ title: ancestor.name || '', to: `/browser?dir=${ancestor.id}` })),
  ]

  // The header's trail: Home, an ellipsis with a menu of the folders it hides, and the last two, when the path is deep.
  const trail = computed(() => collapseTrail(breadcrumbs.value))

  // Below this width the search is a magnifier button that opens the field, so the trail keeps its room.
  const { width: windowWidth } = useDisplay()
  const compactSearch = computed(() => windowWidth.value < 1100)

  // Set while a model picked in the search opens: the Browser's URL is first moved to the model's folder, so that the
  // way back (the Back button, or the rail's Browser link through the remembered folder) lands there, and that
  // navigation must not fetch a folder the page is about to leave.
  let leavingForModel = false

  // The folder the Browser shows, as the `dir` it navigates by.
  const shownDir = () => folderStore.selectedFolder?.id ?? 'root'

  const openFromSearch = async (result: BrowserSearchResult) => {
    if (result.kind === 'control') {
      selectedControlId.value = result.id
      showControlDialog.value = true
      return
    }
    const dir = result.folderId ?? 'root'
    const moveFirst = shownDir() !== dir
    leavingForModel = true
    folderStore.selectedFolder = result.folderId
      ? folderStore.folders.find(folder => folder.id === result.folderId)
      : undefined
    let failure: unknown
    try {
      if (moveFirst) await router.replace({ path: '/browser', query: { dir } })
      failure = await router.push({ path: '/dataflow', query: { id: result.id } })
    } catch (error) {
      // A navigation that throws (a guard, or the editor's code failing to load) rather than reporting a failure.
      failure = error
    }
    if (failure) {
      // Still here: show the folder the URL now names. The way out cleared the content (onBeforeRouteLeave) before
      // the navigation failed, so it is fetched again.
      leavingForModel = false
      loadFolderView()
    }
  }

  // "Show in folder": go to the item's folder and point at its tile for a moment, once the folder's content is in.
  const foundId = ref<string | null>(null)
  let foundTimer: ReturnType<typeof setTimeout> | null = null

  const showInFolder = (result: BrowserSearchResult) => {
    const dir = result.folderId ?? 'root'
    if (shownDir() !== dir) router.push({ path: '/browser', query: { dir } })
    // Through null, so that showing the same item again points at it again.
    foundId.value = null
    nextTick(() => { foundId.value = result.id })
  }

  watch([foundId, () => modelsStore.isLoading || controlsStore.isLoading], ([id, loading]) => {
    if (foundTimer) {
      clearTimeout(foundTimer)
      foundTimer = null
    }
    if (!id || loading) return
    nextTick(() => {
      document.querySelector(`[data-browser-item="${CSS.escape(id)}"]`)?.scrollIntoView?.({ block: 'nearest' })
    })
    foundTimer = setTimeout(() => { foundId.value = null }, 2500)
  })

  // Resolve selectedFolder from the URL + rebuild breadcrumbs. Pure state — no
  // network — so it can safely re-run whenever the folder list changes (rename /
  // async arrival) without re-triggering a fetch.
  const syncFolderSelection = () => {
    const dirId = route.query.dir as string || folderStore.selectedFolder?.id || undefined
    folderStore.selectedFolder = (dirId && dirId !== 'root')
      ? folderStore.folders.find(folder => folder.id === dirId) || undefined
      : undefined
    breadcrumbs.value = buildBreadcrumbs(folderStore.selectedFolder)
  }

  // The single fetch trigger for a folder navigation: resolve the folder, then
  // fetch its models + controls exactly once. Guarded to /browser so a late
  // navigation doesn't refetch after onBeforeRouteLeave has reset the store.
  const loadFolderView = () => {
    if (route.path !== '/browser') return
    syncFolderSelection()
    if (leavingForModel) return
    modelsStore.fetchModels({ folderId: folderStore.selectedFolder?.id || undefined })
    controlsStore.fetchControls({ folderId: folderStore.selectedFolder?.id || undefined })
  }

  onMounted(async () => {
    await folderStore.fetchFolders()

    modelsStore.fetchModules()
    controlsStore.fetchMitreAttackMitigations()
    controlsStore.fetchMitreDefendTactics()

    loadFolderView()
  })

  // Navigation is the sole models/controls fetch trigger. A separate selectedFolder
  // watcher used to fetch too, double-fetching on every navigation — removed.
  watch(() => route.query.dir, loadFolderView)

  // Folder-list changes (rename / async arrival) refresh selection + breadcrumbs
  // only — the object identity/name may have changed — but never refetch content.
  watch(() => folderStore.folders, syncFolderSelection)

  const folders = computed(() => folderStore.folders.filter(folder => folder.parentFolder?.id === folderStore.selectedFolder?.id))

  const deleteFolder = (folder: string) => {
    showDeleteFolderDialog.value = true
  }

  const moveToFolder = (destinationFolderId: string) => {
    if (!destinationFolderId) return
    let parentFolder: Folder | null = null
    if (destinationFolderId === 'root') {
      parentFolder = null
    } else {
      parentFolder = folderStore.folders.find(folder => folder.id === destinationFolderId) || null
    }
    const selectedFolder = folderStore.selectedFolder
    if (selectedFolder) {
      const updatedFolder: Folder = {
        ...selectedFolder,
        parentFolder: parentFolder || undefined,
      }
      folderStore.updateFolder(updatedFolder).then(() => {
        loadFolderView()
      })
    }
    showFolderSelectDialog.value = false
  }

  const onMoveItem = (folderId: string) => {
    showControlDialog.value = false
    selectedControlId.value = null
    showModelDialog.value = false
    selectedModelId.value = null

    modelsStore.fetchModels({ folderId })
    controlsStore.fetchControls({ folderId })

    folderStore.selectedFolder = folderStore.folders.find(folder => folder.id === folderId) || undefined
    router.push({ path: '/browser', query: { dir: folderId } })
  }

  const onFolderDelete = () => {
    // Defense-in-depth for the destructive path: never fire a delete with an empty id
    // (the button guard already disables this at the root, where there is no selection).
    if (!folderStore.selectedFolder?.id) {
      showDeleteFolderDialog.value = false
      return
    }
    const parentFolder = folderStore.selectedFolder?.parentFolder
    folderStore.deleteFolder(folderStore.selectedFolder?.id || '')
    if (parentFolder) {
      folderStore.selectedFolder = parentFolder
      router.push({ path: '/browser', query: { dir: parentFolder.id } })
    } else {
      folderStore.selectedFolder = undefined
      router.push({ path: '/browser', query: { dir: 'root' } })
    }
    showDeleteFolderDialog.value = false
  }

  const addModel = () => {
    modelsStore.createModel({
      name: getNewName({
        baseName: 'New Model',
        existingNames: models.value.map(model => model.name),
      }),
      description: 'A new model',
      modules: [],
      folderId: folderStore.selectedFolder?.id || undefined,
    }).then((result: Model | null) => {
      if (result) {
        selectedModelId.value = result.id
        showModelDialog.value = true
      } else {
        snackBar.value = {
          show: true,
          message: `Failed to create model: ${modelsStore.error}`,
          color: 'error',
        }
      }
    })
  }

  const onSaveModel = (success: boolean) => {
    snackBar.value = {
      show: true,
      message: success ? 'Model saved' : 'Failed to save model',
      color: success ? 'success' : 'error',
    }
  }

  const onModelDeleted = (result: boolean) => {
    snackBar.value = {
      show: true,
      message: result ? 'Model deleted successfully' : 'Failed to delete model',
      color: result ? 'success' : 'error',
    }
    showModelDialog.value = false
    selectedModelId.value = null
    modelsStore.fetchModels({ folderId: route.query.dir === 'root' ? undefined : (folderStore.selectedFolder?.id || undefined) })
  }

  function addControl () {
    controlsStore.createControl({
      newControl: {
        id: Math.random().toString(36).substring(2, 15),
        name: getNewName({
          baseName: 'New Control',
          existingNames: controls.value.map(control => control.name || ''),
        }),
        description: 'A new control',
      },
      classIds: [],
      folderId: folderStore.selectedFolder?.id || undefined,
    }).then((result: Control | null) => {
      if (result) {
        selectedControlId.value = result.id || null
        showControlDialog.value = true
      } else {
        snackBar.value = {
          show: true,
          message: 'Failed to create control',
          color: 'error',
        }
      }
    })
  }

  const onControlClosed = () => {
    showControlDialog.value = false
    selectedControlId.value = null
    controlsStore.fetchControls({ 
      folderId: folderStore.selectedFolder?.id || 
      ( route.query.dir === 'root' ? undefined : (route.query.dir as string | undefined)) })
  }

  const onControlDeleted = (result: boolean) => {
    showControlDialog.value = false
    selectedControlId.value = null
    snackBar.value = {
      show: true,
      message: result ? 'Control deleted successfully' : 'Failed to delete control',
      color: result ? 'success' : 'error',
    }
    controlsStore.fetchControls({
      folderId: folderStore.selectedFolder?.id ||
      (route.query.dir === 'root' ? undefined : (route.query.dir as string | undefined)) })
  }

  const redirectToIssue = () => {
    router.push({ path: '/issues' })
  }

  onBeforeRouteLeave(() => {
    if (contentSkeletonTimer) {
      clearTimeout(contentSkeletonTimer)
      contentSkeletonTimer = null
    }
    if (foundTimer) {
      clearTimeout(foundTimer)
      foundTimer = null
    }
    modelsStore.resetStore()
  })
</script>

<template>
  <!-- eslint-disable vue/no-lone-template -->
  <!-- eslint-disable vue/attribute-hyphenation -->
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <v-container class="pa-0 ma-0 container" fluid>
    <v-row class="ma-0 folders-row mt-5 mx-10 mb-3">
      <v-col class="pa-0 ma-0" cols="12">
        <v-card
          class="opacity-80 border-thin rounded-lg elevation-3 pa-1 folders"
          color="background"
        >
          <v-card-title>
            <!-- The trail takes the room that is left and gives way first; the search and the folder buttons keep
                 their width. -->
            <div class="d-flex flex-row align-center browser-header">
              <nav aria-label="Folder path" class="browser-trail">
                <v-breadcrumbs class="browser-breadcrumbs">
                  <template v-for="(crumb, i) in trail.shown" :key="crumb?.to ?? 'hidden'">
                    <v-breadcrumbs-divider v-if="i > 0" />
                    <v-menu v-if="crumb === null" location="bottom start">
                      <template #activator="{ props: menuProps }">
                        <v-btn
                          v-bind="menuProps"
                          aria-label="Show the folders in between"
                          class="browser-trail-more"
                          color="on-surface"
                          density="comfortable"
                          icon="mdi-dots-horizontal"
                          size="small"
                          variant="text"
                        />
                      </template>
                      <v-list density="compact">
                        <v-list-item v-for="hidden in trail.hidden" :key="hidden.to" :title="hidden.title" :to="hidden.to" />
                      </v-list>
                    </v-menu>
                    <v-breadcrumbs-item v-else :disabled="i === trail.shown.length - 1" :to="crumb.to">
                      <span class="browser-crumb" :title="crumb.title">{{ crumb.title }}</span>
                    </v-breadcrumbs-item>
                  </template>
                </v-breadcrumbs>
              </nav>
              <BrowserSearch
                :compact="compactSearch"
                @open="openFromSearch"
                @show="showInFolder"
              />
              <div class="px-2 pb-2 browser-folder-actions">
                <v-btn
                  class="mx-1"
                  color="secondary"
                  elevation="4"
                  icon="mdi-folder-plus-outline"
                  size="x-large"
                  variant="outlined"
                  @click="folderDialogType = 'create'; showFolderDialog = true"
                />
                <v-btn
                  class="mx-1"
                  color="secondary"
                  :disabled="!folderStore.selectedFolder"
                  elevation="4"
                  icon="mdi-folder-edit-outline"
                  size="x-large"
                  variant="outlined"
                  @click="folderDialogType = 'edit'; showFolderDialog = true"
                />
                <v-btn
                  class="mx-1"
                  color="secondary"
                  :disabled="!folderStore.selectedFolder"
                  elevation="4"
                  icon="mdi-folder-arrow-right-outline"
                  size="x-large"
                  variant="outlined"
                  @click="showFolderSelectDialog = true"
                />
                <v-btn
                  class="mx-1"
                  color="error"
                  :disabled="!folderStore.selectedFolder || (folderStore.selectedFolder?.childrenFolders?.length ?? 0) > 0"
                  elevation="4"
                  icon="mdi-trash-can-outline"
                  size="x-large"
                  variant="outlined"
                  @click="deleteFolder(folderStore.selectedFolder?.id || '')"
                />
              </div>
            </div>
            <v-divider />
          </v-card-title>
          <v-card-text>
            <div class="d-flex flex-wrap gap-2 folders-container overflow-y-auto">
              <!-- First-load only: the + card always renders, so skeletons are
                   only needed on a cold load where nothing else is visible yet. -->
              <v-skeleton-loader
                v-for="i in (folderStore.isLoading && folders.length === 0 ? 3 : 0)"
                :key="`folder-sk-${i}`"
                class="ma-2 folder-card-skeleton"
                type="image"
              />
              <template
                v-for="folder in folders.slice().sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))"
                :key="folder.id"
              >
                <v-card
                  class="ma-2 pt-1 pb-0 elevation-3 folder-card"
                  color="background"
                  height="80px"
                  rounded="lg"
                  width="150px"
                  @click="router.push({ path: '/browser', query: { dir: folder.id } })"
                >
                  <v-card-title class="ma-0 pa-0">
                    <div class="folder-tab" />
                  </v-card-title>
                  <v-card-text
                    class="pa-0 ma-0"
                  >
                    <v-sheet class="pa-0 pl-0 ma-0 rounded-e-lg d-flex justify-center align-center" color="tertiary" height="80px" variant="plain">
                      <span class="pa-2 ma-0 folder-text">{{ folder.name }}</span>
                    </v-sheet>
                  </v-card-text>
                </v-card>
              </template>
              <v-card
                class="ma-2 pt-1 pb-0 elevation-3 folder-card opacity-50"
                color="background"
                height="80px"
                rounded="lg"
                width="150px"
                @click="folderDialogType = 'create'; showFolderDialog = true"
              >
                <v-card-title class="ma-0 pa-0">
                  <div class="folder-tab" />
                </v-card-title>
                <v-card-text
                  class="pa-0 ma-0"
                >
                  <v-sheet class="pa-0 pt-0 ma-0 rounded-e-lg d-flex justify-center align-center" color="tertiary" height="80px" variant="plain">
                    <v-icon color="primary" size="x-large" variant="outlined">mdi-plus</v-icon>
                  </v-sheet>
                </v-card-text>
              </v-card>
            </div>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
    <v-row class="ma-0 content-row">
      <v-col class="pa-0 ma-0 position-relative" cols="12">
        <div class="position-absolute top-0 right-0 ">
          <v-speed-dial
            location="bottom center"
            transition="fade-transition"
          >
            <template #activator="{ props: activatorProps }">
              <v-fab
                v-bind="activatorProps"
                v-tooltip:start="'Create or import'"
                aria-label="Create or import"
                class="ma-2"
                color="secondary"
                elevation="4"
                icon="mdi-plus"
                size="x-large"
                variant="outlined"
              />
            </template>
            <v-btn
              key="1"
              v-tooltip:start="'New model'"
              aria-label="New model"
              color="quinary"
              elevation="4"
              icon="mdi-vector-polyline"
              size="x-large"
              variant="outlined"
              @click="addModel"
            />
            <v-btn
              key="2"
              v-tooltip:start="'New control'"
              aria-label="New control"
              color="quinary"
              elevation="4"
              icon="mdi-shield-sword-outline"
              size="x-large"
              variant="outlined"
              @click="addControl"
            />
            <v-btn
              key="3"
              v-tooltip:start="'Import model'"
              aria-label="Import model"
              color="quinary"
              elevation="4"
              icon="mdi-import"
              size="x-large"
              variant="outlined"
              @click="showImportModelDialog = true"
            />
          </v-speed-dial>
        </div>
        <v-sheet
          border="opacity-50 tertiary thin"
          class="d-flex flex-column pa-5 rounded-lg content-container "
          style="background-color: rgba(var(--v-theme-foreground), 0)"
        >
          <!-- Models -->
          <div class="d-flex flex-row flex-wrap gap-2">
            <!-- Loading -->
            <template v-if="modelsStore.isLoading && showContentSkeleton">
              <v-skeleton-loader
                v-for="i in 3"
                :key="`model-sk-${i}`"
                class="ma-2 context-card-skeleton"
                type="image"
              />
            </template>
            <!-- Fetch failed: surface the error + Retry instead of the misleading "No models yet" empty card. -->
            <template v-else-if="modelsStore.fetchModelsError">
              <div class="d-flex flex-column align-center text-center pa-6 ma-2">
                <v-icon class="mb-2" color="error" icon="mdi-alert-circle-outline" size="40" />
                <div class="text-body-medium mb-2">{{ modelsStore.fetchModelsError }}</div>
                <v-btn color="secondary" variant="tonal" @click="loadFolderView()">Retry</v-btn>
              </div>
            </template>
            <!-- Loaded: existing models, then a persistent single-click create card -->
            <template v-else>
              <template
                v-for="model in [...models].sort((a, b) => (a.name || '').localeCompare(b.name || ''))"
                :key="model.id"
              >
                <v-card
                  border="opacity-100 primary md"
                  class="ma-2 opacity-90 rounded-lg elevation-3 pa-0 context-card opacity-90"
                  :class="{ 'tile-found': foundId === model.id }"
                  color="surface"
                  :data-browser-item="model.id"
                  height="100px"
                  rounded="lg"
                  width="220px"
                  @click="router.push({ path: '/dataflow', query: { id: model.id } })"
                  @contextmenu.prevent="selectedModelId = model.id; showModelDialog = true"
                >
                  <v-card-title class="ma-0 pa-0">
                    <v-sheet class="pa-1 ma-0 text-body-large d-flex flex-row align-center justify-space-between" color="primary" density="compact" variant="plain">
                      <div class="d-flex align-center">
                        <v-icon color="tertiary" size="small">mdi-vector-polyline</v-icon>
                        <span class="ml-2 text-body-large">Model</span>
                      </div>
                      <!-- Same dialog the card's right-click opens; .stop keeps the
                           card's own click from navigating to the canvas instead. -->
                      <v-icon
                        aria-label="Open model settings"
                        class="tile-action-icon"
                        color="tertiary"
                        role="button"
                        size="small"
                        tabindex="0"
                        title="Model settings"
                        @click.stop="selectedModelId = model.id; showModelDialog = true"
                        @keydown.enter.stop.prevent="selectedModelId = model.id; showModelDialog = true"
                        @keydown.space.stop.prevent="selectedModelId = model.id; showModelDialog = true"
                      >mdi-receipt-text-edit-outline</v-icon>
                    </v-sheet>
                  </v-card-title>
                  <v-card-text class="pa-2 ma-0">
                    <span class="text-body-large">{{ model.name }}</span>
                  </v-card-text>
                </v-card>
              </template>
              <!-- Always available: single-click add, doubles as the empty-state affordance -->
              <v-card
                class="ma-2 rounded-lg context-card create-ghost-card d-flex align-center justify-center"
                color="surface"
                height="100px"
                variant="outlined"
                width="220px"
                @click="addModel"
              >
                <div class="d-flex flex-column align-center text-disabled">
                  <v-icon size="large">mdi-plus</v-icon>
                  <span class="text-body-small mt-1">{{ models.length === 0 ? 'No models yet — create one' : 'New model' }}</span>
                </div>
              </v-card>
            </template>
          </div>
          <!-- End Models -->
          <v-divider class="my-2" />

          <!-- Controls -->
          <div class="d-flex flex-row flex-wrap gap-2">
            <!-- Loading -->
            <template v-if="controlsStore.isLoading && showContentSkeleton">
              <v-skeleton-loader
                v-for="i in 3"
                :key="`control-sk-${i}`"
                class="ma-2 context-card-skeleton"
                type="image"
              />
            </template>
            <!-- Fetch failed: surface the error + Retry instead of the misleading "No controls yet" empty card. -->
            <template v-else-if="controlsStore.errors['fetchingControls']">
              <div class="d-flex flex-column align-center text-center pa-6 ma-2">
                <v-icon class="mb-2" color="error" icon="mdi-alert-circle-outline" size="40" />
                <div class="text-body-medium mb-2">{{ controlsStore.errors['fetchingControls'] }}</div>
                <v-btn color="secondary" variant="tonal" @click="loadFolderView()">Retry</v-btn>
              </div>
            </template>
            <!-- Loaded: existing controls, then a persistent single-click create card -->
            <template v-else>
              <template
                v-for="control in [...controls].sort((a, b) => (a.name || '').localeCompare(b.name || ''))"
                :key="control.id"
              >
                <v-card
                  border="opacity-100 secondary md"
                  class="ma-2 opacity-90 rounded-lg elevation-3 pa-0 context-card opacity-90"
                  :class="{ 'tile-found': foundId === control.id }"
                  color="surface"
                  :data-browser-item="control.id"
                  height="100px"
                  rounded="lg"
                  width="220px"
                  @click="selectedControlId = control.id || null; showControlDialog = true"
                >
                  <v-card-title class="ma-0 pa-0">
                    <v-sheet class="pa-1 ma-0" color="secondary" density="compact" variant="plain">
                      <v-icon color="foreground" size="small">mdi-shield-sword-outline</v-icon>
                      <span class="ml-2 text-body-large">Control</span>
                    </v-sheet>
                  </v-card-title>
                  <v-card-text class="pa-2 ma-0">
                    <span class="text-body-large">{{ control.name }}</span>
                  </v-card-text>
                </v-card>
              </template>
              <!-- Always available: single-click add, doubles as the empty-state affordance -->
              <v-card
                class="ma-2 rounded-lg context-card create-ghost-card d-flex align-center justify-center"
                color="surface"
                height="100px"
                variant="outlined"
                width="220px"
                @click="addControl"
              >
                <div class="d-flex flex-column align-center text-disabled">
                  <v-icon size="large">mdi-plus</v-icon>
                  <span class="text-body-small mt-1">{{ controls.length === 0 ? 'No controls yet — create one' : 'New control' }}</span>
                </div>
              </v-card>
            </template>
          </div>

        </v-sheet>
      </v-col>
    </v-row>
  </v-container>

  <!-- Dialogs -->
  <template>
    <FolderDialog
      v-if="showFolderDialog"
      :folder="folderStore.selectedFolder || undefined"
      :show="showFolderDialog"
      :type="folderDialogType"
      @close="showFolderDialog = false"
      @move="moveToFolder"
    />
  </template>
  <template>
    <ConfirmDeleteDialog
      v-if="showDeleteFolderDialog"
      :message="`Are you sure you want to delete this Folder: ${folderStore.selectedFolder?.name}?`"
      :show="showDeleteFolderDialog"
      @delete:canceled="showDeleteFolderDialog = false"
      @delete:confirmed="onFolderDelete"
    />
  </template>
  <template>
    <FolderSelectDialog
      v-if="showFolderSelectDialog"
      :current-folder-id="folderStore.selectedFolder?.id"
      :show="showFolderSelectDialog"
      @close="showFolderSelectDialog = false"
      @move="moveToFolder"
    />
  </template>

  <!-- Model Dialog -->
  <ModelDialog
    v-if="showModelDialog && selectedModelId !== null"
    :id="selectedModelId ?? ''"
    :show="showModelDialog && selectedModelId !== null"
    :show-file-actions="true"
    @model:closed="showModelDialog = false; selectedModelId = null"
    @model:deleted="onModelDeleted"
    @model:moved="onMoveItem"
    @model:saved="onSaveModel"
    @redirect:issue="redirectToIssue"
  />
  <!-- End Model Dialog -->

  <ImportModelDialog
    v-if="showImportModelDialog"
    :show="showImportModelDialog"
    @update:show="showImportModelDialog = false"
  />

  <!-- Control Dialog -->
  <ControlDialog
    v-if="showControlDialog && selectedControlId !== null"
    :id="selectedControlId ?? ''"
    :show="showControlDialog && selectedControlId !== null"
    :show-file-actions="true"
    @control:closed="onControlClosed"
    @control:deleted="onControlDeleted"
    @control:moved="onMoveItem"
  />

  <!-- End Control Dialog -->
  <v-snackbar v-model="snackBar.show" :color="snackBar.color" timeout="5000" top>
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style scoped>
.folder-text {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  max-width: 100%;
}

.folders-container {
  height: 200px;
  overflow-y: auto;
}

.content-container {
  height: calc(100vh - 420px);
  overflow-y: auto;
}

.content-row {
  padding: 15px 75px 0px 75px !important;
}
.folder-tab {
  position: absolute;
  top: 0;
  left: 0px;
  width: 60px;
  height: 8px;
  background: rgb(var(--v-theme-tertiary));
  border-radius: 8px 8px 0px 0;
  display: flex;
}

/* Skeleton ghosts match the real card geometry so content fills in place
   without shifting the divider or FAB. */
.folder-card-skeleton {
  width: 150px;
  height: 80px;
  border-radius: 8px;
  overflow: hidden;
}

.context-card-skeleton {
  width: 220px;
  height: 100px;
  border-radius: 8px;
  overflow: hidden;
}

.folder-card-skeleton :deep(.v-skeleton-loader__image),
.context-card-skeleton :deep(.v-skeleton-loader__image) {
  height: 100%;
}

/* Tile title-bar action: sits inline with the tile's own icon and label, so it
   keeps the small icon size rather than becoming a button that grows the bar. */
.tile-action-icon {
  cursor: pointer;
  opacity: 0.75;
}

.tile-action-icon:hover,
.tile-action-icon:focus-visible {
  opacity: 1;
}

/* Header: the trail shrinks (min-width 0) and clips; each crumb is cut with an ellipsis, its full name on hover. */
.browser-header {
  gap: 8px;
}

.browser-trail {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
}

.browser-breadcrumbs {
  flex-wrap: nowrap;
}

.browser-crumb {
  display: inline-block;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}

.browser-folder-actions {
  flex: 0 0 auto;
  white-space: nowrap;
}

/* The tile the search's "show in folder" points at, for a moment. */
.tile-found {
  outline: 3px solid rgb(var(--v-theme-warning));
  outline-offset: 3px;
}

/* Dashed outline distinguishes the empty-state create affordance from real cards. */
.create-ghost-card {
  border-style: dashed !important;
  cursor: pointer;
}
</style>
