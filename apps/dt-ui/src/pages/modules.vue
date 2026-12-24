<script setup lang="ts">
  import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
  import type { Module, TypeCount } from '@dethernety/dt-core'
  import { useModulesStore } from '@/stores/modulesStore'
  import { useClassIdentityStore } from '@/stores/classIdentityStore'
  import { useAuthStore } from '@/stores/authStore'
  import { useSnackbar } from '@/composables/useSnackbar'
  import { orphanCount } from '@/utils/orphanedClasses'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import PageShell from '@/components/ListPage/PageShell.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'
  import BlockedInstallsBanner from '@/components/Modules/BlockedInstallsBanner.vue'
  import IdentityEventTimeline from '@/components/Modules/IdentityEventTimeline.vue'
  import IdentityMigrationPanel from '@/components/Modules/IdentityMigrationPanel.vue'
  import ModuleConfigList from '@/components/Modules/ModuleConfigList.vue'
  import ModuleHealthTable from '@/components/Modules/ModuleHealthTable.vue'
  import OrphanedClassesPanel from '@/components/Modules/OrphanedClassesPanel.vue'

  // Props for CascadeDeleteDialog — emitted from OrphanedClassesPanel.
  interface DeleteTarget {
    id: string
    name: string
    kind: string
    incomingInstanceCount: number
    incomingInstancesByType: TypeCount[]
  }

  const modulesStore = useModulesStore()
  const classIdentityStore = useClassIdentityStore()
  const authStore = useAuthStore()

  const { snackBar, say, fail } = useSnackbar()
  const tab = ref<'config' | 'ops'>('config')

  const isAdmin = computed(() => authStore.hasRole('admin'))

  let listRead: Promise<unknown> | undefined
  const readList = (force = false) => {
    listRead = modulesStore.fetchModules({ force })
  }
  onMounted(() => {
    // What ended after the page was left last time is no news now, and would keep the same message from showing again.
    modulesStore.clearSuccess()
    readList()
  })

  watch(() => modulesStore.error, (newError) => {
    if (newError) {
      fail(newError)
      modulesStore.clearError()
    }
  })

  watch(() => modulesStore.successMessage, (newSuccess) => {
    if (newSuccess) {
      say(newSuccess)
      modulesStore.clearSuccess()
    }
  })

  // ---- Operations ---------------------------------------------------------

  type OpsPart = 'health' | 'orphans' | 'events' | 'migration'
  const part = ref<OpsPart>('health')

  // Whether the modules on show carry their identity data. A save or a reset on the Configuration tab reads the plain
  // list, without it, so the Operations tab reads again when it is next opened.
  const identityLoaded = ref(false)
  /** Not the stores' own flags: the events are read every 10 seconds when asked for, and the button would spin. */
  const refreshing = ref(false)

  const refreshOps = async () => {
    refreshing.value = true
    // Not beside a read of the plain list: that one, ending later, would take the identity data away again.
    await listRead
    await Promise.all([
      modulesStore.fetchModulesWithIdentity({ force: true }),
      classIdentityStore.fetchEvents(),
    ])
    refreshing.value = false
    // A failed refresh leaves the data already on show, with the message.
    if (!modulesStore.fetchIdentityError) identityLoaded.value = true
    // The events part says so itself, but it may not be the one on show.
    if (classIdentityStore.error) fail(classIdentityStore.error)
  }

  watch(tab, (current) => {
    if (current === 'ops' && isAdmin.value && !identityLoaded.value) refreshOps()
  })

  // A save that ends while the Operations tab is already open reads its data back at once.
  const onReloaded = () => {
    identityLoaded.value = false
    if (tab.value === 'ops' && isAdmin.value) refreshOps()
  }

  const parts = computed(() => [
    { value: 'health', title: `Module health ${modulesStore.modules.length}` },
    { value: 'orphans', title: `Orphaned classes ${orphanCount(modulesStore.modules)}` },
    // No count after a failed read: it would be an old one, or a zero that is not known.
    { value: 'events', title: classIdentityStore.error ? 'Identity events' : `Identity events ${classIdentityStore.filteredEvents.length}` },
    { value: 'migration', title: 'Identity migration' },
  ])

  // Events are read again every 10s while asked for and on show.
  const eventsPollingEnabled = ref(false)
  let eventsPollTimer: ReturnType<typeof setInterval> | null = null
  const stopEventsPolling = () => {
    if (eventsPollTimer) clearInterval(eventsPollTimer)
    eventsPollTimer = null
  }
  watch(eventsPollingEnabled, (enabled) => {
    stopEventsPolling()
    if (!enabled) return
    eventsPollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && tab.value === 'ops' && part.value === 'events') {
        classIdentityStore.fetchEvents()
      }
    }, 10000)
  })
  onUnmounted(stopEventsPolling)

  const onModuleFilterSelected = (moduleName: string) => {
    classIdentityStore.setModuleFilter(moduleName)
    classIdentityStore.fetchEvents()
    part.value = 'events'
  }

  // ---- Destructive-action wiring ----------------------------------------
  // Two dialogs, each opened from a child component's emitted event.
  // The child re-fetch happens inside each store action, so on close we
  // just clear the open flag.

  const conflictDialogOpen = ref(false)
  const conflictDialogModule = ref<Module | null>(null)

  const cascadeDeleteOpen = ref(false)
  const cascadeDeleteTarget = ref<DeleteTarget | null>(null)

  // Module names whose conflicts were just resolved this session — drives the
  // "Restart dt-ws to retry" hint in ModuleHealthTable. Transient by design;
  // resets on page reload.
  const recentlyResolvedModules = ref<string[]>([])

  const openConflictDialog = (module: Module) => {
    conflictDialogModule.value = module
    conflictDialogOpen.value = true
  }

  const closeConflictDialog = () => {
    conflictDialogOpen.value = false
    conflictDialogModule.value = null
  }

  const onConflictResolved = () => {
    const name = conflictDialogModule.value?.name
    if (name && !recentlyResolvedModules.value.includes(name)) recentlyResolvedModules.value.push(name)
  }

  const openCascadeDelete = (target: DeleteTarget) => {
    cascadeDeleteTarget.value = target
    cascadeDeleteOpen.value = true
  }

  const closeCascadeDelete = () => {
    cascadeDeleteOpen.value = false
    cascadeDeleteTarget.value = null
  }

  const onReviveOrphan = async (args: { classId: string; classKind: string }) => {
    try {
      await modulesStore.reviveOrphanedClass(args)
    } catch {
      // Snackbar surfaces via the store's error → watcher above.
    }
  }
</script>

<template>
  <v-container class="pa-0 ma-0" fluid>
    <PageShell>
      <div class="modules-bar">
        <v-tabs v-model="tab" class="modules-tabs" color="secondary">
          <v-tab prepend-icon="mdi-tune-vertical" value="config">Configuration</v-tab>
          <v-tab prepend-icon="mdi-shield-key-outline" value="ops">
            Operations
            <v-chip class="ml-2" color="secondary" size="x-small" variant="tonal">Admin</v-chip>
          </v-tab>
        </v-tabs>
        <v-btn
          v-if="tab === 'ops' && isAdmin"
          class="modules-refresh"
          color="secondary"
          :loading="refreshing"
          prepend-icon="mdi-refresh"
          variant="outlined"
          @click="refreshOps"
        >
          Refresh
        </v-btn>
      </div>

      <!-- Hidden, not removed: a form being filled in stays as it is while the other tab is on show. -->
      <div v-show="tab === 'config'" class="modules-box modules-config">
        <ModuleConfigList v-if="modulesStore.modules.length > 0" :modules="modulesStore.modules" @reloaded="onReloaded" />
        <div v-else-if="modulesStore.isLoading.fetchModules" class="pa-4">
          <v-skeleton-loader v-for="n in 5" :key="n" class="mb-1" color="transparent" type="list-item" />
        </div>
        <StateBlock v-else-if="modulesStore.fetchModulesError" failed icon="mdi-alert-circle-outline" :title="modulesStore.fetchModulesError">
          <v-btn class="mt-3" color="secondary" variant="outlined" @click="readList(true)">Try again</v-btn>
        </StateBlock>
        <StateBlock v-else icon="mdi-package-variant" title="No modules installed." />
      </div>

      <div v-if="tab === 'ops' && !isAdmin" class="modules-box">
        <StateBlock
          hint="It shows how modules installed, classes they no longer declare, and identity events. Ask your administrator for access."
          icon="mdi-lock-outline"
          title="Operations needs the admin role."
        />
      </div>

      <div v-if="isAdmin" v-show="tab === 'ops'" class="modules-ops">
        <div v-if="!identityLoaded" class="modules-box">
          <StateBlock
            v-if="modulesStore.fetchIdentityError && !modulesStore.isLoading.fetchModulesWithIdentity"
            failed
            icon="mdi-alert-circle-outline"
            :title="modulesStore.fetchIdentityError"
          >
            <v-btn class="mt-3" color="secondary" variant="outlined" @click="refreshOps">Try again</v-btn>
          </StateBlock>
          <div v-else class="pa-4">
            <v-skeleton-loader v-for="n in 5" :key="n" class="mb-1" color="transparent" type="list-item" />
          </div>
        </div>

        <!-- Hidden, not removed, like the parts below: a migration may be running in one of them. -->
        <div v-show="identityLoaded" class="modules-ops">
          <BlockedInstallsBanner
            class="modules-blocked"
            :modules="modulesStore.modules"
            @review-conflicts="openConflictDialog"
          />
          <div class="modules-parts">
            <SegmentedControl
              label="Part of Operations"
              :model-value="part"
              :options="parts"
              @update:model-value="value => (part = value as OpsPart)"
            />
          </div>
          <div class="modules-box">
            <ModuleHealthTable
              v-show="part === 'health'"
              :modules="modulesStore.modules"
              :recently-resolved-modules="recentlyResolvedModules"
              @module-filter-selected="onModuleFilterSelected"
            />
            <OrphanedClassesPanel
              v-show="part === 'orphans'"
              :modules="modulesStore.modules"
              @delete-orphan="openCascadeDelete"
              @revive-orphan="onReviveOrphan"
            />
            <IdentityEventTimeline v-show="part === 'events'" v-model:polling-enabled="eventsPollingEnabled" />
            <IdentityMigrationPanel v-show="part === 'migration'" />
          </div>
        </div>
      </div>
    </PageShell>
  </v-container>

  <!-- Admin destructive-action dialogs -->
  <ConflictResolutionDialog
    :module="conflictDialogModule"
    :show="conflictDialogOpen"
    @close="closeConflictDialog"
    @resolved="onConflictResolved"
  />
  <CascadeDeleteDialog
    :show="cascadeDeleteOpen"
    :target-class="cascadeDeleteTarget"
    @close="closeCascadeDelete"
    @deleted="closeCascadeDelete"
  />

  <v-snackbar :key="snackBar.seq" v-model="snackBar.show" :color="snackBar.color" timeout="8000">
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style scoped>
  .modules-bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
  }
  .modules-tabs {
    flex: 1 1 auto;
    min-width: 0;
  }
  .modules-refresh {
    flex: none;
  }
  /* The one part that scrolls. Positioned, so that hidden texts in it overflow it and not the shell. */
  .modules-box {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    margin: 0 16px 12px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow-y: auto;
  }
  .modules-ops {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .modules-blocked {
    flex: none;
    margin: 0 16px 8px;
  }
  /* In a narrow window the control scrolls sideways in its row. */
  .modules-parts {
    flex: none;
    margin: 0 16px 8px;
    overflow-x: auto;
  }
</style>
