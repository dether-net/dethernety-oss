<script setup lang="ts">
  import { useRouter } from 'vue-router'
  import { useAnalysisStore } from '@/stores/analysisStore'
  import { useAuthStore } from '@/stores/authStore'
  import { useDispositionDialogStore } from '@/stores/dispositionDialogStore'
  import { useMitreDialogStore } from '@/stores/mitreDialogStore'
  import DispositionDialog from '@/components/Dialogs/Exposure/DispositionDialog.vue'
  // App-level home for classifying a data item, openable from module views via
  // useHostContext().services.classifyDataItem. Self-subscribes to its store.
  import ClassifyDataItemDialog from '@/components/Dialogs/DataFlow/ClassifyDataItemDialog.vue'
  import IssueEditorDialog from '@/components/Dialogs/Issues/IssueEditorDialog.vue'
  import MitreDialog from '@/components/Dialogs/Mitre/MitreDialog.vue'
  import RiskDialog from '@/components/Dialogs/Risks/RiskDialog.vue'
  import { RISK_COPY } from '@/utils/riskRegister/riskCopy'
  import { getConfig, getConfigSync, FrontendConfig } from '@/config/environment'

  const rail = ref(true)
  const theme = ref('dark')
  const route = useRoute()
  const router = useRouter()
  const analysisStore = useAnalysisStore()
  const authStore = useAuthStore()
  // App-level home for the shared disposition dialog so module-loaded analysis
  // components (which can't reach flowStore / dt-ui components) can open it via
  // useHostContext().services.openDispositionDialog.
  const dispositionDialogStore = useDispositionDialogStore()
  const mitreDialogStore = useMitreDialogStore()
  const config = ref<FrontendConfig | null>(getConfigSync())
  const configLoading = ref(true)
  const configError = ref<string | null>(null)

  function goToHome () {
    window.location.href = '/'
  }

  const mainContentClass = computed(() => {
    if (route.path.startsWith('/dataflow')) {
      return 'main-content no-background'
    } else {
      return 'main-content'
    }
  })

  // Load config asynchronously without making the component async
  onMounted(async () => {
    try {
      if (!config.value) {
        config.value = await getConfig()
      }
    } catch (error) {
      configError.value = error instanceof Error ? error.message : 'Failed to load configuration'
      console.error('Configuration loading error:', error)
    } finally {
      configLoading.value = false
    }
  })

  analysisStore.fetchAnalysisClasses({ classType: 'model_analysis' })
  // Token validity is ensured on mount by the Apollo authLink (ensureValidToken)
  // before the store fetch above goes out — no separate refresh call needed.
</script>

<template>
  <v-app :theme="theme">
    <!-- Navigation Drawer. Permanent and touchless: in a narrow window Vuetify would lay it over the page, and a swipe
         would close it, with nothing here to open it again. -->
    <v-navigation-drawer
      app
      expand-on-hover
      permanent
      :rail="rail"
      touchless
    >
      <!-- Drawer Content -->
      <v-list-item
        class="pa-4"
        nav
        prepend-icon="mdi-account-outline"
        :title="(authStore.user && 'name' in authStore.user) ? (authStore.user as any).name : 'User'"
      >
        <template #append>
          <v-icon 
            v-if="config?.userProfileUrl" 
            class="mr-2 text-medium-emphasis"
            icon="mdi-open-in-new" 
            size="small" 
            target="_blank"
            :href="config?.userProfileUrl"
          />
          <v-btn
            icon="mdi-logout"
            color="error"
            variant="text"
            @click="router.push('/auth/logout')"
          />
          <!-- <v-btn
            :icon="rail ? 'mdi-pin-off-outline' : 'mdi-pin-outline'"
            variant="text"
            @click.stop="rail = !rail"
          /> -->
        </template>
      </v-list-item>

      <v-divider />

      <v-list density="compact" nav>
        <!-- `exact`: every page is under Home's path, so without it Home is lit on all of them. -->
        <v-list-item exact prepend-icon="mdi-home-outline" title="Home" :to="{ name: 'home' }" value="home" />
        <v-list-item prepend-icon="mdi-file-tree-outline" title="Browser" :to="{ name: 'browser' }" value="browser" />
        <v-list-item prepend-icon="mdi-scale-balance" :title="RISK_COPY.nav" :to="{ name: 'risks' }" value="risks" />
        <v-list-item prepend-icon="mdi-alert-outline" title="Issues" :to="{ name: 'issues' }" value="issues" />
        <v-list-item prepend-icon="mdi-toy-brick-outline" title="Modules" :to="{ name: 'modules' }" value="modules" />
      </v-list>

      <!-- Optional deployment-configured external link, pinned to the bottom.
           Rendered only when settingsUrl is set; the platform is agnostic about
           the target. Uses v-list-item's native href (a real anchor). -->
      <template #append>
        <v-list v-if="config?.settingsUrl" density="compact" nav>
          <v-list-item
            prepend-icon="mdi-cog-outline"
            title="Settings"
            :href="config.settingsUrl"
            target="_blank"
            rel="noopener noreferrer"
          />
        </v-list>
      </template>
    </v-navigation-drawer>

    <!-- App Bar -->
    <v-app-bar app class="app-bar" style="height: 30px;">
      <div class="title page-title text-headline-small pa-2 px-5">
        <v-sheet
          class="d-flex flex-row flex-nowrap align-center text-headline-small pa-2 ma-2 px-2 pl-2"
          color="transparent"
          height="100%"
          width="30%"
          @click="goToHome"
        >
          <v-img
            alt="dethernety"
            class="mx-0 logo mr-5"
            height="35"
            src="/img/DT.png"
            style="width: 35px; height: 35px;"
          />
          <span class="text-headline-small">dethernety</span>
        </v-sheet>
      </div>
    </v-app-bar>

    <div v-if="!route.path.startsWith('/dataflow')" class="vignette-overlay" />
    <!-- Main Content -->
    <v-main :class="mainContentClass">
      <router-view />
    </v-main>

    <!-- Vignette Overlay -->

    <!-- App-level shared disposition dialog (openable from anywhere, incl.
         module-loaded analysis/report components — see dispositionDialogStore). -->
    <DispositionDialog
      :show-dialog="dispositionDialogStore.state.show"
      :finding-id="dispositionDialogStore.state.findingId"
      :finding-name="dispositionDialogStore.state.findingName"
      :finding-type="dispositionDialogStore.findingType"
      :initial-kind="dispositionDialogStore.state.initialKind"
      :initial-reason="dispositionDialogStore.state.initialReason"
      :is-stale="dispositionDialogStore.state.isStale"
      :lock-kind="dispositionDialogStore.state.lockKind"
      :initial-dispositioned-by="dispositionDialogStore.state.initialDispositionedBy"
      :initial-dispositioned-at="dispositionDialogStore.state.initialDispositionedAt"
      @saved="dispositionDialogStore.onSaved"
      @cleared="dispositionDialogStore.onCleared"
      @close="dispositionDialogStore.onClose"
    />

    <!-- App-level risk dialog (add, add to an existing risk, edit), openable from the editor, the model dialog and
         the Risks page — see riskDialogStore. Self-driven from the store; no props. -->
    <RiskDialog />

    <!-- App-level issue dialog (new, add to an existing issue, edit), openable from the Issues page, from what an
         issue is about, and from module views (useHostContext().services.openFindingIssueSelector) — see issueEditorStore. Self-driven from the store; no props. -->
    <IssueEditorDialog />

    <!-- App-level classification of a data item, openable from anywhere incl. module views — see
         classifyDataItemStore. Self-driven from the store; no props. -->
    <ClassifyDataItemDialog />

    <!-- App-level MITRE dialog, openable from module views (useHostContext().services.openMitreDialog) — see
         mitreDialogStore. Mounted anew for each entry, as everywhere it is used. -->
    <MitreDialog
      v-if="mitreDialogStore.entry"
      :key="mitreDialogStore.openCount"
      :kind="mitreDialogStore.entry.kind"
      :mitre-id="mitreDialogStore.entry.mitreId"
      @close="mitreDialogStore.close"
    />
  </v-app>
</template>

<style>
@import '@/styles/main.scss';

/* Ensure the app fills the viewport */
html,
body,
#app {
  margin: 0;
  padding: 0;
  height: 100%;
}

/* Main content area */
.main-content {
  z-index: 2 !important;
  background-color: var(--v-background-base);
  background-image: radial-gradient(circle, #7D7D7D 1px, transparent 1px);
  background-size: 20px 20px;
  background-repeat: repeat;
  min-height: calc(100vh - 60px);
}

.main-content.no-background {
  background: none;
}

.app-bar {
  background-color: rgba(255, 255, 255, 0) !important;
  box-shadow: none !important;
  width: 100%;
}

.page-title {
  background: linear-gradient(to right, rgb(var(--v-theme-surface)) 60%, transparent 100%);
  width: 30%;
  text-align: left;
  cursor: pointer;
}

.logo {
  width: 30px !important;
}

.vignette-overlay {
  z-index: 1 !important;
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 100vh;
  background: radial-gradient(
    ellipse at center,
    transparent 0%,
    transparent 30%,
    rgba(0, 0, 0, 0.15) 60%,
    rgba(0, 0, 0, 0.4) 85%,
    rgba(0, 0, 0, 0.6) 100%
  );
  pointer-events: none;
  z-index: 1;
}

</style>
