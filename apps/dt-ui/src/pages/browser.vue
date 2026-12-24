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
  import { useIssuesStore } from '@/stores/issuesStore'
  import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
  import { useRecentModels } from '@/composables/useRecentModels'
  import { useSnackbar } from '@/composables/useSnackbar'
  import {
    controlFacts,
    deleteFolderMessage,
    folderFacts,
    issueCountsByModel,
    modelFacts,
    openRisksByModel,
  } from '@/utils/browserFacts'
  import BrowserSearch from '@/components/Browser/BrowserSearch.vue'
  import BrowserSection from '@/components/Browser/BrowserSection.vue'
  import BrowserTile from '@/components/Browser/BrowserTile.vue'
  import PageShell from '@/components/ListPage/PageShell.vue'

  const byName = <T extends { name?: string | null }>(items: T[]): T[] =>
    [...items].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))

  const showFolderDialog = ref(false)
  const folderDialogType = ref<'create' | 'edit'>('create')
  const folderStore = useFolderStore()
  const route = useRoute()
  const router = useRouter()
  const breadcrumbs = ref<{ title: string, to: string }[]>([])
  const showDeleteFolderDialog = ref(false)
  const showFolderSelectDialog = ref(false)
  const { snackBar, say, fail } = useSnackbar()
  const showModelDialog = ref(false)
  const showControlDialog = ref(false)
  const selectedControlId = ref<string | null>(null)

  const modelsStore = useModelsStore()
  const models = computed(() => byName(modelsStore.models))
  const selectedModelId = ref<string | null>(null)

  const showImportModelDialog = ref(false)

  const controlsStore = useControlsStore()

  const controls = computed(() => byName(controlsStore.controls))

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
    { title: 'Home', to: '/browser?dir=root' },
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

  // Before the first content read, and once the way out has cleared the store, an empty list does not mean an empty folder.
  const contentAsked = ref(false)

  // The single fetch trigger for a folder navigation: resolve the folder, then
  // fetch its models + controls exactly once. Guarded to /browser so a late
  // navigation doesn't refetch after onBeforeRouteLeave has reset the store.
  const loadFolderView = () => {
    if (route.path !== '/browser') return
    syncFolderSelection()
    if (leavingForModel) return
    contentAsked.value = true
    modelsStore.fetchModels({ folderId: folderStore.selectedFolder?.id || undefined })
    controlsStore.fetchControls({ folderId: folderStore.selectedFolder?.id || undefined })
  }

  // The facts on the tiles. A list that is not in, was cut short or covers only some models (the Risks page can ask for
  // those) would give wrong counts, so it gives none.
  const issuesStore = useIssuesStore()
  const riskStore = useRiskRegisterStore()
  const { recent } = useRecentModels()
  const issueCounts = computed(() =>
    issuesStore.listState === 'ready' && !issuesStore.truncated ? issueCountsByModel(issuesStore.issues) : null,
  )
  const riskCounts = computed(() =>
    riskStore.listState === 'ready' && !riskStore.truncated && riskStore.readModelIds === null
      ? openRisksByModel(riskStore.summaries)
      : null,
  )

  const factsOfModel = (id: string) => modelFacts({
    issues: issueCounts.value?.get(id),
    risks: riskCounts.value?.get(id),
    openedAt: recent.value.find(model => model.id === id)?.openedAt,
  })
  const factsOfFolder = (folder: Folder) => folderFacts({
    folders: folderStore.folders.filter(other => other.parentFolder?.id === folder.id).length,
    models: folder.models?.length ?? 0,
    controls: folder.controls?.length ?? 0,
  })
  const factsOfControl = (control: Control) =>
    controlFacts((control.controlClasses ?? []).map(controlClass => controlClass.name ?? '').filter(Boolean))

  // The folder list carries what each folder holds: read again when that changes, for the counts on the folder tiles.
  const refreshFolderCounts = () => { void folderStore.fetchFolders({ quiet: true }) }

  onMounted(async () => {
    void issuesStore.fetchAll()
    void riskStore.fetchAll()
    await folderStore.fetchFolders()

    modelsStore.fetchModules()
    controlsStore.fetchMitreAttackMitigations()
    controlsStore.fetchMitreDefendTactics()

    loadFolderView()
  })

  // The folder the URL names could not be found while the folders were missing: its content is read again with them.
  const retryFolders = async () => {
    await folderStore.fetchFolders()
    loadFolderView()
  }

  // Navigation is the sole models/controls fetch trigger. A separate selectedFolder
  // watcher used to fetch too, double-fetching on every navigation — removed.
  watch(() => route.query.dir, loadFolderView)

  // Folder-list changes (rename / async arrival) refresh selection + breadcrumbs
  // only — the object identity/name may have changed — but never refetch content.
  watch(() => folderStore.folders, syncFolderSelection)

  const folders = computed(() =>
    byName(folderStore.folders.filter(folder => folder.parentFolder?.id === folderStore.selectedFolder?.id)),
  )

  const openFolderDialog = (type: 'create' | 'edit') => {
    folderDialogType.value = type
    showFolderDialog.value = true
  }

  const openModelDialog = (id: string) => {
    selectedModelId.value = id
    showModelDialog.value = true
  }

  // By the folders on show, not the selected folder's own list of children: the store does not keep that one up to date
  // when a subfolder is created, moved or deleted.
  const hasSubfolders = computed(() => folders.value.length > 0)
  const deleteFolderHint = computed(() =>
    hasSubfolders.value ? 'Delete folder: move or delete its subfolders first' : 'Delete folder',
  )

  // With what the folder on show holds, once that is known.
  const deleteFolderText = computed(() => {
    const known = contentAsked.value && !contentLoading.value
      && !modelsStore.fetchModelsError && !controlsStore.errors['fetchingControls']
    return deleteFolderMessage(
      folderStore.selectedFolder?.name ?? '',
      known ? { models: models.value.length, controls: controls.value.length } : null,
    )
  })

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
        say(`Folder moved to ${parentFolder?.name ?? 'Home'}`)
        loadFolderView()
      }, () => fail(folderStore.error))
    }
    showFolderSelectDialog.value = false
  }

  // A dialog reports a failed move as null: it stays open, where the user can try again.
  const onMoveItem = (kind: 'model' | 'control', folderId: string | null) => {
    if (!folderId) return fail(`Failed to move ${kind}`)
    const target = folderStore.folders.find(folder => folder.id === folderId)
    say(`${kind === 'model' ? 'Model' : 'Control'} moved to ${target?.name ?? 'Home'}`)
    refreshFolderCounts()
    showControlDialog.value = false
    selectedControlId.value = null
    showModelDialog.value = false
    selectedModelId.value = null

    // Home is 'root' in the address, and no folder at all in a read.
    modelsStore.fetchModels({ folderId: target?.id || undefined })
    controlsStore.fetchControls({ folderId: target?.id || undefined })

    folderStore.selectedFolder = target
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
    // A failed delete puts the folder back in its parent, which is on show by then.
    // What it held is in Home only once the delete is done, so the folder on show is read again then.
    folderStore.deleteFolder(folderStore.selectedFolder.id).then(() => {
      say('Folder deleted')
      loadFolderView()
    }, () => fail(folderStore.error))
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
    // The store throws when the server refuses and returns null when the request is not valid; `error` has the reason.
    const failed = () => fail(modelsStore.error)
    modelsStore.createModel({
      name: getNewName({
        baseName: 'New Model',
        existingNames: models.value.map(model => model.name),
      }),
      description: '',
      modules: [],
      folderId: folderStore.selectedFolder?.id || undefined,
    }).then((result: Model | null) => {
      if (result) {
        refreshFolderCounts()
        selectedModelId.value = result.id
        showModelDialog.value = true
      } else {
        failed()
      }
    }, failed)
  }

  const onSaveModel = (success: boolean, error?: string) => {
    if (success) say('Model saved')
    else fail(error || 'Failed to save model')
  }

  const onModelDeleted = (result: boolean) => {
    if (result) say('Model deleted')
    else fail('Failed to delete model')
    refreshFolderCounts()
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
        refreshFolderCounts()
        selectedControlId.value = result.id || null
        showControlDialog.value = true
      } else {
        fail('Failed to create control')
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
    if (result) say('Control deleted')
    else fail('Failed to delete control')
    refreshFolderCounts()
    controlsStore.fetchControls({
      folderId: folderStore.selectedFolder?.id ||
      (route.query.dir === 'root' ? undefined : (route.query.dir as string | undefined)) })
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
    contentAsked.value = false
    modelsStore.resetStore()
  })
</script>

<template>
  <!-- eslint-disable vue/attribute-hyphenation -->
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <v-container class="pa-0 ma-0" fluid>
    <PageShell>
      <!-- The trail gives way first; the folder's buttons, the search and New keep their width. -->
      <div class="browser-bar">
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
                <v-icon v-if="i === 0" aria-hidden="true" class="mr-1" icon="mdi-home-circle-outline" size="small" />
                <span class="browser-crumb" :title="crumb.title">{{ crumb.title }}</span>
              </v-breadcrumbs-item>
            </template>
          </v-breadcrumbs>
        </nav>

        <div v-if="folderStore.selectedFolder" class="browser-folder-actions">
          <v-btn
            v-tooltip:bottom="'Edit folder'"
            aria-label="Edit folder"
            density="comfortable"
            icon="mdi-folder-edit-outline"
            size="small"
            variant="text"
            @click="openFolderDialog('edit')"
          />
          <v-btn
            v-tooltip:bottom="'Move folder'"
            aria-label="Move folder"
            density="comfortable"
            icon="mdi-folder-arrow-right-outline"
            size="small"
            variant="text"
            @click="showFolderSelectDialog = true"
          />
          <!-- A disabled button gets no hover, so the tooltip that says why sits on the span around it. -->
          <span v-tooltip:bottom="deleteFolderHint">
            <v-btn
              :aria-label="deleteFolderHint"
              density="comfortable"
              :disabled="hasSubfolders"
              icon="mdi-trash-can-outline"
              size="small"
              variant="text"
              @click="showDeleteFolderDialog = true"
            />
          </span>
        </div>

        <v-spacer />

        <BrowserSearch
          :compact="compactSearch"
          @open="openFromSearch"
          @show="showInFolder"
        />

        <v-menu location="bottom end">
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              append-icon="mdi-chevron-down"
              class="browser-new"
              color="secondary"
              prepend-icon="mdi-plus"
              variant="outlined"
            >
              New
            </v-btn>
          </template>
          <v-list class="browser-new-menu" density="compact">
            <v-list-item prepend-icon="mdi-folder-plus-outline" title="Folder" @click="openFolderDialog('create')" />
            <v-list-item prepend-icon="mdi-vector-polyline" title="Model" @click="addModel" />
            <v-list-item prepend-icon="mdi-shield-sword-outline" title="Control" @click="addControl" />
            <v-list-item prepend-icon="mdi-import" title="Import model" @click="showImportModelDialog = true" />
          </v-list>
        </v-menu>
      </div>

      <div class="browser-box">
        <BrowserSection
          :count="folders.length"
          create-label="New folder"
          empty-text="No folders here."
          :error="folderStore.fetchFoldersError"
          :loading="folderStore.isLoading"
          :skeleton="folderStore.isLoading && folders.length === 0"
          title="Folders"
          @create="openFolderDialog('create')"
          @retry="retryFolders"
        >
          <BrowserTile
            v-for="folder in folders"
            :key="folder.id"
            :description="folder.description"
            :facts="factsOfFolder(folder)"
            icon="mdi-folder-outline"
            :name="folder.name || 'Untitled folder'"
            @open="router.push({ path: '/browser', query: { dir: folder.id } })"
          />
        </BrowserSection>

        <BrowserSection
          :count="models.length"
          create-label="New model"
          empty-text="No models here."
          :error="modelsStore.fetchModelsError"
          :loading="modelsStore.isLoading || !contentAsked"
          :skeleton="modelsStore.isLoading && showContentSkeleton"
          title="Models"
          @create="addModel"
          @retry="loadFolderView"
        >
          <!-- The settings button opens the same dialog as a right-click. -->
          <BrowserTile
            v-for="model in models"
            :key="model.id"
            :class="{ 'tile-found': foundId === model.id }"
            :data-browser-item="model.id"
            :description="model.description"
            :facts="factsOfModel(model.id)"
            icon="mdi-vector-polyline"
            :name="model.name || 'Untitled model'"
            @contextmenu.prevent="openModelDialog(model.id)"
            @open="router.push({ path: '/dataflow', query: { id: model.id } })"
          >
            <v-btn
              v-tooltip:bottom="'Model settings'"
              :aria-label="`Model settings: ${model.name || 'Untitled model'}`"
              class="mr-1"
              density="comfortable"
              icon="mdi-receipt-text-edit-outline"
              size="small"
              variant="text"
              @click="openModelDialog(model.id)"
            />
          </BrowserTile>
        </BrowserSection>

        <BrowserSection
          :count="controls.length"
          create-label="New control"
          empty-text="No controls here."
          :error="controlsStore.errors['fetchingControls']"
          :loading="controlsStore.isLoading || !contentAsked"
          :skeleton="controlsStore.isLoading && showContentSkeleton"
          title="Controls"
          @create="addControl"
          @retry="loadFolderView"
        >
          <BrowserTile
            v-for="control in controls"
            :key="control.id"
            :class="{ 'tile-found': foundId === control.id }"
            :data-browser-item="control.id"
            :description="control.description"
            :facts="factsOfControl(control)"
            icon="mdi-shield-sword-outline"
            :name="control.name || 'Untitled control'"
            @open="selectedControlId = control.id || null; showControlDialog = true"
          />
        </BrowserSection>
      </div>
    </PageShell>
  </v-container>

  <!-- Dialogs -->
  <FolderDialog
    v-if="showFolderDialog"
    :folder="folderStore.selectedFolder || undefined"
    :show="showFolderDialog"
    :type="folderDialogType"
    @close="showFolderDialog = false"
    @error="fail(folderStore.error)"
    @move="moveToFolder"
    @saved="say(folderDialogType === 'create' ? 'Folder created' : 'Folder saved')"
  />

  <ConfirmDeleteDialog
    v-if="showDeleteFolderDialog"
    confirm-label="Delete folder"
    :message="deleteFolderText"
    :show="showDeleteFolderDialog"
    title="Delete folder"
    @delete:canceled="showDeleteFolderDialog = false"
    @delete:confirmed="onFolderDelete"
  />

  <FolderSelectDialog
    v-if="showFolderSelectDialog"
    :current-folder-id="folderStore.selectedFolder?.id"
    :show="showFolderSelectDialog"
    @close="showFolderSelectDialog = false"
    @move="moveToFolder"
  />

  <!-- Model Dialog -->
  <ModelDialog
    v-if="showModelDialog && selectedModelId !== null"
    :id="selectedModelId ?? ''"
    :show="showModelDialog && selectedModelId !== null"
    :show-file-actions="true"
    @model:closed="showModelDialog = false; selectedModelId = null"
    @model:deleted="onModelDeleted"
    @model:moved="onMoveItem('model', $event)"
    @model:saved="onSaveModel"
  />
  <!-- End Model Dialog -->

  <ImportModelDialog
    v-if="showImportModelDialog"
    :show="showImportModelDialog"
    @update:show="showImportModelDialog = false; refreshFolderCounts()"
  />

  <!-- Control Dialog -->
  <ControlDialog
    v-if="showControlDialog && selectedControlId !== null"
    :id="selectedControlId ?? ''"
    :show="showControlDialog && selectedControlId !== null"
    :show-file-actions="true"
    @control:closed="onControlClosed"
    @control:deleted="onControlDeleted"
    @control:moved="onMoveItem('control', $event)"
  />

  <!-- End Control Dialog -->
  <v-snackbar :key="snackBar.seq" v-model="snackBar.show" :color="snackBar.color" timeout="8000">
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style scoped>
.browser-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px 8px;
}

/* The one part that scrolls. Positioned, so that hidden texts in it overflow it and not the shell. */
.browser-box {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  margin: 0 16px 12px;
  border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
  overflow-y: auto;
}

/* The trail shrinks (min-width 0) and clips; each crumb is cut with an ellipsis, its full name on hover. */
.browser-trail {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
}

.browser-breadcrumbs {
  flex-wrap: nowrap;
  padding: 0;
  white-space: nowrap;
}

.browser-crumb {
  display: inline-block;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}

.browser-folder-actions,
.browser-new {
  flex: none;
}

.browser-folder-actions {
  white-space: nowrap;
}

/* The tile the search's "show in folder" points at, for a moment. */
.tile-found {
  outline: 3px solid rgb(var(--v-theme-warning));
  outline-offset: 3px;
}
</style>
