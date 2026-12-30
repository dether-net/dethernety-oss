<script setup lang="ts">
  // The classes of a module whose id in the database is not the one the module gives them: an administrator picks the
  // ones to update to the module's id. They are updated one after the other. A row that is not done keeps its tick box,
  // so the same button does the first run, what was stopped, and what failed.
  import { computed, ref, useId, watch } from 'vue'
  import type { Module, RebindConflictDetail } from '@dethernety/dt-core'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import { useModulesStore } from '@/stores/modulesStore'

  const props = defineProps<{ show: boolean, module: Module | null }>()
  const emit = defineEmits<{ close: [], resolved: [] }>()

  interface Row {
    detail: RebindConflictDetail
    picked: boolean
    outcome: '' | 'waiting' | 'updating' | 'done' | 'failed'
    reason: string
  }

  const modulesStore = useModulesStore()
  const titleId = useId()

  const rows = ref<Row[]>([])
  const running = ref(false)
  const stopping = ref(false)
  const ranOnce = ref(false)

  watch(() => props.show, open => {
    if (!open) return
    rows.value = (props.module?.rebindConflicts ?? []).map(detail => ({ detail, picked: true, outcome: '', reason: '' }))
    running.value = false
    stopping.value = false
    ranOnce.value = false
  }, { immediate: true })

  const done = computed(() => rows.value.filter(row => row.outcome === 'done').length)
  const failed = computed(() => rows.value.filter(row => row.outcome === 'failed').length)
  const open = computed(() => rows.value.filter(row => row.outcome !== 'done'))
  const picked = computed(() => open.value.filter(row => row.picked))

  /** "ComponentClass" as "Component class". */
  const kindOf = (classKind: string) => {
    const words = classKind.replaceAll(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
  }

  // The server gives no reason in production, so this names the usual one.
  const NOT_UPDATED = 'It could not be updated. Another module may already have a class with this id.'

  const update = async () => {
    const moduleName = props.module?.name
    const targets = picked.value
    if (!moduleName || running.value || targets.length === 0) return
    running.value = true
    ranOnce.value = true
    for (const row of targets) {
      row.outcome = 'waiting'
      row.reason = ''
    }
    for (const row of targets) {
      if (stopping.value) {
        row.outcome = ''
        continue
      }
      row.outcome = 'updating'
      const { className, classKind, moduleDeclaredId: newId } = row.detail
      const updated = await modulesStore.migrateClassId({ moduleName, className, classKind, newId }).catch(() => false)
      row.outcome = updated ? 'done' : 'failed'
      if (!updated) row.reason = NOT_UPDATED
    }
    running.value = false
    stopping.value = false
    if (done.value > 0) emit('resolved')
  }

  /** While it runs, the class being updated is finished and the rest is left. */
  const cancel = () => {
    if (running.value) stopping.value = true
    else emit('close')
  }

  const summary = computed(() => {
    if (open.value.length === 0) return 'All ids are updated. Restart the platform, so that the module can update the classes.'
    return [
      done.value === 0 ? 'No id is updated.' : `${done.value} of ${rows.value.length} ids are updated.`,
      failed.value > 0 && `${failed.value} failed.`,
      done.value > 0 && 'Restart the platform, so that the module can update those classes.',
    ].filter(Boolean).join(' ')
  })
  const hint = computed(() => {
    if (stopping.value) return 'Stopping after this class'
    if (running.value) return `${done.value} of ${rows.value.length} done`
    if (open.value.length === 0) return ''
    if (picked.value.length === 0) return 'Select a class'
    return picked.value.length < open.value.length ? 'The others stay as they are' : ''
  })
  const cancelLabel = computed(() => {
    if (running.value) return stopping.value ? '' : 'Stop'
    return ranOnce.value ? 'Close' : 'Cancel'
  })
  const mainLabel = computed(() => {
    if (rows.value.length > 0 && open.value.length === 0) return ''
    if (!running.value && picked.value.length > 0 && picked.value.every(row => row.outcome === 'failed')) return 'Try again'
    return `Update ${picked.value.length} ${picked.value.length === 1 ? 'class' : 'classes'}`
  })
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="860"
    :model-value="show"
    :persistent="running"
    @update:model-value="value => { if (!value && !running) emit('close') }"
  >
    <v-card v-if="module" class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner
        :close-disabled="running"
        icon="mdi-identifier"
        :title="`Class ids of ${module.name}`"
        :title-id="titleId"
        @close="emit('close')"
      />
      <p v-if="ranOnce && !running" class="ids-text px-4 pt-3 mb-0 text-body-medium" role="status">
        <v-icon
          class="mr-1"
          :color="failed > 0 ? 'warning' : undefined"
          :icon="failed > 0 ? 'mdi-alert-outline' : done > 0 ? 'mdi-check' : 'mdi-information-outline'"
          size="small"
        />
        {{ summary }}
      </p>
      <p v-else class="ids-text px-4 pt-3 mb-0 text-body-medium">
        The module now gives these classes another id than the database has, so they were left as they were when it was
        installed. Update them to the module's id. Your models keep their classes.
      </p>
      <DialogBody flush>
        <table class="ids-table">
          <caption class="d-sr-only">Classes with two ids</caption>
          <thead>
            <tr>
              <th v-if="open.length > 0" class="ids-pick" scope="col"><span class="d-sr-only">Update</span></th>
              <th scope="col">Class</th>
              <th scope="col">Id in the database</th>
              <th scope="col">Id in the module</th>
              <th v-if="ranOnce" scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="`${row.detail.classKind} ${row.detail.className}`" class="ids-row">
              <td v-if="open.length > 0" class="ids-pick">
                <v-checkbox-btn
                  v-if="row.outcome !== 'done'"
                  v-model="row.picked"
                  :aria-label="`Update ${row.detail.className}`"
                  color="secondary"
                  :disabled="running"
                />
              </td>
              <td class="ids-class">
                <div class="ids-name">{{ row.detail.className }}</div>
                <div class="ids-faint">{{ kindOf(row.detail.classKind) }}</div>
                <div v-if="row.reason" class="ids-reason">{{ row.reason }}</div>
              </td>
              <td class="ids-id"><span class="text-truncate" :title="row.detail.dbId">{{ row.detail.dbId }}</span></td>
              <td class="ids-id"><span class="text-truncate" :title="row.detail.moduleDeclaredId">{{ row.detail.moduleDeclaredId }}</span></td>
              <td v-if="ranOnce" class="ids-result">
                <template v-if="row.outcome === 'done'"><v-icon icon="mdi-check" size="small" /> Updated</template>
                <template v-else-if="row.outcome === 'failed'"><v-icon color="error" icon="mdi-alert-circle-outline" size="small" /> Failed</template>
                <template v-else-if="row.outcome === 'updating'">
                  <v-progress-circular aria-hidden="true" color="secondary" indeterminate size="14" width="2" /> Updating
                </template>
                <span v-else class="ids-faint">{{ row.outcome === 'waiting' ? 'Waiting' : 'Not updated' }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </DialogBody>
      <DialogFoot
        :cancel-label="cancelLabel"
        :hint="hint"
        :main-disabled="running || picked.length === 0"
        :main-label="mainLabel"
        @cancel="cancel"
        @main="update"
      />
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .ids-text {
    flex: none;
  }
  .ids-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .ids-table th,
  .ids-table td {
    padding: 6px 12px;
    text-align: left;
    vertical-align: middle;
  }
  /* The rows scroll under it. */
  .ids-table th {
    position: sticky;
    top: 0;
    z-index: 1;
    font-weight: 500;
    white-space: nowrap;
    background: rgb(var(--v-theme-surface));
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .ids-row + .ids-row > td {
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .ids-table .ids-pick {
    width: 1px;
    padding-right: 0;
  }
  .ids-class {
    overflow-wrap: anywhere;
  }
  .ids-name {
    font-weight: 500;
  }
  .ids-faint {
    font-size: 0.8125rem;
    opacity: 0.7;
  }
  .ids-reason {
    color: rgb(var(--v-theme-error));
    font-size: 0.8125rem;
  }
  /* The start of an id tells it from the other one; the whole of it is its tooltip. */
  .ids-id {
    font-size: 0.8125rem;
    white-space: nowrap;
  }
  .ids-id span {
    display: inline-block;
    max-width: 24ch;
    vertical-align: bottom;
  }
  .ids-result {
    white-space: nowrap;
  }
</style>
