<script setup lang="ts">
  import type { Module } from '@dethernety/dt-core'
  import { formatRelative } from '@/utils/relativeTime'

  // `recentlyResolvedModules` carries module names that just had a successful
  // ConflictResolutionDialog flow — surfaces the "restart dt-ws" hint until
  // the next page load (transient state in the parent).
  const props = defineProps<{
    modules: Module[]
    recentlyResolvedModules?: string[]
  }>()
  const emit = defineEmits<{ 'module-filter-selected': [moduleName: string] }>()

  // Healthy is neutral: only what needs attention or failed takes a colour.
  const statusMark = (status?: string): { icon: string, color?: string } => {
    if (status === 'authoritative') return { icon: 'mdi-check' }
    if (status === 'partial' || status === 'unavailable') return { icon: 'mdi-alert-outline', color: 'warning' }
    if (status === 'error') return { icon: 'mdi-alert-circle-outline', color: 'error' }
    return { icon: 'mdi-help-circle-outline' }
  }

  const conflictsCount = (m: Module): number => m.rebindConflicts?.length ?? 0

  // Surface the restart hint when (a) the operator just resolved this module's
  // conflicts in this session AND (b) the conflict list is now empty (i.e.
  // resolution was effective). Hides itself across a page reload.
  const showRestartHint = (m: Module): boolean =>
    conflictsCount(m) === 0 && Boolean(props.recentlyResolvedModules?.includes(m.name))
</script>

<template>
  <table class="ops-table">
    <caption class="d-sr-only">Module health</caption>
    <thead>
      <tr>
        <th scope="col">Module</th>
        <th scope="col">Policy</th>
        <th scope="col">Last install</th>
        <th scope="col">Constraints</th>
        <th scope="col">Conflicts</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="m in modules" :key="m.id" class="ops-row">
        <td class="health-name">{{ m.name }}</td>
        <td>{{ m.idRebindPolicy ?? '—' }}</td>
        <td class="ops-nowrap">
          <template v-if="m.lastAttemptedInstall">
            <v-icon
              aria-hidden="true"
              class="mr-1"
              :color="statusMark(m.lastInstallStatus).color"
              :icon="statusMark(m.lastInstallStatus).icon"
              size="small"
            />{{ m.lastInstallStatus ?? 'unknown' }}
            <span class="ops-faint ml-1">{{ formatRelative(m.lastAttemptedInstall) }}</span>
          </template>
          <span v-else class="ops-faint">Never installed</span>
        </td>
        <td class="ops-nowrap">
          <template v-if="m.constraintsHealthy">
            <v-icon aria-hidden="true" class="mr-1" icon="mdi-check" size="small" />in place
          </template>
          <template v-else>
            <v-icon aria-hidden="true" class="mr-1" color="warning" icon="mdi-alert-outline" size="small" />skipped
            <span class="ops-faint">see <code>dt-ws</code> logs</span>
          </template>
        </td>
        <td class="ops-nowrap">
          <button
            v-if="conflictsCount(m) > 0"
            :aria-label="`Show the identity events of ${m.name}, ${conflictsCount(m)} ${conflictsCount(m) === 1 ? 'conflict' : 'conflicts'}`"
            class="ops-link"
            type="button"
            @click="emit('module-filter-selected', m.name)"
          >{{ conflictsCount(m) }} {{ conflictsCount(m) === 1 ? 'conflict' : 'conflicts' }}</button>
          <span v-else-if="showRestartHint(m)" class="text-warning">
            Restart <code>dt-ws</code> to retry
          </span>
          <span v-else class="ops-faint">—</span>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped src="./opsTable.css"></style>
<style scoped>
  /* The names take what the other columns leave. */
  .ops-table .health-name {
    width: 100%;
    min-width: 16ch;
    overflow-wrap: anywhere;
  }
</style>
