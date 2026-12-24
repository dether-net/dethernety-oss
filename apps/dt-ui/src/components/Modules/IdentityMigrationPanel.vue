<script setup lang="ts">
  import { ref, computed, onUnmounted } from 'vue'
  import type { IdentityMigrationReport } from '@dethernety/dt-core'
  import { useModulesStore } from '@/stores/modulesStore'

  // "Advanced" panel for re-running the idempotent class-identity cleanup
  // migration. Dry-run defaults ON; the apply funnel is the natural path.
  // The server has no cancel hook — we make that explicit in the caption
  // rather than fake a cancel button. Renders `totalActions` + `details`
  // verbatim from the backend report.

  type PanelState =
    | 'idle'
    | 'dry-run-in-flight'
    | 'dry-run-complete'
    | 'apply-in-flight'
    | 'apply-complete'
    | 'error'

  const modulesStore = useModulesStore()

  const panelState = ref<PanelState>('idle')
  const dryRunMode = ref<boolean>(true)
  const lastReport = ref<IdentityMigrationReport | null>(null)
  const errorMessage = ref<string>('')
  const elapsedSeconds = ref<number>(0)
  let elapsedTimer: ReturnType<typeof setInterval> | null = null
  // Locked once the operator has at least one dry-run for this session,
  // so the "direct apply protection" only fires on truly-cold applies.
  const hasRunDryRunThisSession = ref<boolean>(false)
  const directApplyAcknowledged = ref<boolean>(false)

  const startElapsed = () => {
    elapsedSeconds.value = 0
    if (elapsedTimer) clearInterval(elapsedTimer)
    elapsedTimer = setInterval(() => {
      elapsedSeconds.value += 1
    }, 1000)
  }

  const stopElapsed = () => {
    if (elapsedTimer) {
      clearInterval(elapsedTimer)
      elapsedTimer = null
    }
  }

  onUnmounted(stopElapsed)

  const inFlight = computed(
    () => panelState.value === 'dry-run-in-flight' || panelState.value === 'apply-in-flight'
  )

  const longRunHint = computed(() => elapsedSeconds.value > 60)

  // The operator hasn't dry-run yet but is trying to flip the toggle off
  // (i.e. apply directly). Surface the warning and require an explicit
  // acknowledgement before the apply button appears unguarded.
  const directApplyWarning = computed(
    () => !dryRunMode.value && !hasRunDryRunThisSession.value && !directApplyAcknowledged.value
  )

  const runDryRun = async () => {
    panelState.value = 'dry-run-in-flight'
    errorMessage.value = ''
    startElapsed()
    try {
      lastReport.value = await modulesStore.runIdentityMigration({ dryRun: true })
      hasRunDryRunThisSession.value = true
      panelState.value = 'dry-run-complete'
    } catch (err) {
      errorMessage.value = (err as Error).message ?? 'Unknown error'
      panelState.value = 'error'
    } finally {
      stopElapsed()
    }
  }

  const runApply = async () => {
    panelState.value = 'apply-in-flight'
    errorMessage.value = ''
    startElapsed()
    try {
      lastReport.value = await modulesStore.runIdentityMigration({ dryRun: false })
      panelState.value = 'apply-complete'
    } catch (err) {
      errorMessage.value = (err as Error).message ?? 'Unknown error'
      panelState.value = 'error'
    } finally {
      stopElapsed()
    }
  }

  const discard = () => {
    lastReport.value = null
    errorMessage.value = ''
    panelState.value = 'idle'
  }

  const ackDirectApply = () => {
    directApplyAcknowledged.value = true
  }

  const cancelDirectApply = () => {
    dryRunMode.value = true
    directApplyAcknowledged.value = false
  }

  const actionCount = computed(() => {
    const total = lastReport.value?.totalActions ?? 0
    return `${total} ${total === 1 ? 'action' : 'actions'}`
  })
</script>

<template>
  <div class="migration">
    <p class="migration-note">
      Runs the class-identity cleanup against the database again. It is safe to run at any time: when there is nothing
      left to clean up, it reports no actions.
    </p>

    <!-- IDLE -->
    <template v-if="panelState === 'idle'">
      <v-switch
        v-model="dryRunMode"
        class="migration-switch"
        color="secondary"
        density="compact"
        hide-details
        label="Dry-run"
      />
      <p class="migration-note">
        {{ dryRunMode ? 'Shows what would change, without changing it.' : 'Off: the run writes to the database.' }}
      </p>

      <v-alert
        v-if="directApplyWarning"
        density="compact"
        icon="mdi-alert"
        type="warning"
        variant="tonal"
      >
        <strong>You are about to apply changes without seeing them first.</strong>
        A dry-run shows what will change.
        <div class="migration-actions mt-3">
          <v-btn color="secondary" variant="outlined" @click="cancelDirectApply">Go back to dry-run</v-btn>
          <v-btn class="text-none" color="secondary" variant="text" @click="ackDirectApply">Continue without dry-run</v-btn>
        </div>
      </v-alert>
      <div v-else class="migration-actions">
        <v-btn v-if="dryRunMode" color="secondary" variant="flat" @click="runDryRun">Run dry-run</v-btn>
        <v-btn v-else color="error" variant="flat" @click="runApply">Apply without dry-run</v-btn>
      </div>
    </template>

    <!-- IN-FLIGHT -->
    <div v-if="inFlight" role="status">
      <div class="migration-title">
        <v-progress-circular color="secondary" indeterminate size="20" width="2" />
        Running {{ panelState === 'dry-run-in-flight' ? 'the dry-run' : 'the migration' }}…
        <span aria-hidden="true" class="migration-note">{{ elapsedSeconds }}s</span>
      </div>
      <p class="migration-note">
        About 30 seconds on a typical database, longer on a large one. It cannot be cancelled: the server completes it
        even if you leave the page.
      </p>
      <p v-if="longRunHint" class="migration-note">
        Still running. The <code>dt-ws</code> logs show its progress. If there is no result after 5 minutes, reload the
        page.
      </p>
    </div>

    <!-- DRY-RUN-COMPLETE, APPLY-COMPLETE -->
    <template v-if="(panelState === 'dry-run-complete' || panelState === 'apply-complete') && lastReport">
      <div class="migration-title" role="status">
        <v-icon
          aria-hidden="true"
          :icon="panelState === 'apply-complete' ? 'mdi-check' : 'mdi-clipboard-text-outline'"
          size="small"
        />
        {{ panelState === 'apply-complete' ? `Migration applied: ${actionCount}` : `Dry-run: ${actionCount} to perform` }}
      </div>
      <ul v-if="lastReport.details.length > 0" class="migration-details">
        <li v-for="(line, idx) in lastReport.details" :key="idx">{{ line }}</li>
      </ul>
      <p v-else-if="panelState === 'dry-run-complete'" class="migration-note">
        Nothing to do: the database is already in the target state.
      </p>
      <p v-if="panelState === 'apply-complete'" class="migration-note">
        Run another dry-run to check that nothing is left.
      </p>
      <div class="migration-actions">
        <v-btn class="text-none" color="secondary" variant="text" @click="discard">Start over</v-btn>
        <v-btn
          v-if="panelState === 'dry-run-complete'"
          color="error"
          :disabled="lastReport.totalActions === 0"
          variant="flat"
          @click="runApply"
        >
          Apply these changes
        </v-btn>
      </div>
    </template>

    <!-- ERROR -->
    <template v-if="panelState === 'error'">
      <div class="migration-title" role="alert">
        <v-icon aria-hidden="true" color="error" icon="mdi-alert-circle-outline" size="small" />
        The run failed.
      </div>
      <p class="migration-note">{{ errorMessage }}</p>
      <div class="migration-actions">
        <v-btn class="text-none" color="secondary" variant="text" @click="discard">Start over</v-btn>
        <v-btn
          v-if="dryRunMode"
          color="secondary"
          variant="outlined"
          @click="runDryRun"
        >
          Run dry-run
        </v-btn>
        <v-btn v-else color="error" variant="flat" @click="runApply">Apply without dry-run</v-btn>
      </div>
    </template>
  </div>
</template>

<style scoped>
  .migration {
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-width: 90ch;
    padding: 16px;
    font-size: 0.875rem;
  }
  .migration-note {
    margin: 0;
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .migration-switch {
    flex: none;
  }
  .migration-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 500;
  }
  .migration-title + .migration-note {
    margin-top: 6px;
  }
  .migration-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .migration-details {
    margin: 0;
    padding: 8px 12px;
    list-style: none;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
</style>
