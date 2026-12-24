<script setup lang="ts">
  import { computed } from 'vue'
  import type { Module, TypeCount } from '@dethernety/dt-core'
  import { formatRelative } from '@/utils/relativeTime'
  import { orphanGroups, type OrphanRow } from '@/utils/orphanedClasses'
  import StateBlock from '@/components/ListPage/StateBlock.vue'

  // One table over all modules, grouped by the kind of class; each row names its module.
  const props = defineProps<{ modules: Module[] }>()
  const emit = defineEmits<{
    'revive-orphan': [{ classId: string; classKind: string }]
    'delete-orphan': [{
      id: string
      name: string
      kind: string
      incomingInstanceCount: number
      incomingInstancesByType: TypeCount[]
    }]
  }>()

  const groups = computed(() => orphanGroups(props.modules))

  const onDelete = (row: OrphanRow) => {
    emit('delete-orphan', {
      id: row.id,
      name: row.name,
      kind: row.classKind,
      incomingInstanceCount: row.incomingInstanceCount,
      incomingInstancesByType: row.incomingInstancesByType ?? []
    })
  }
</script>

<template>
  <StateBlock
    v-if="groups.length === 0"
    hint="Every class the modules declare is active."
    icon="mdi-ghost-outline"
    title="No orphaned classes."
  />
  <table v-else class="ops-table">
    <caption class="d-sr-only">Orphaned classes, grouped by kind</caption>
    <thead>
      <tr>
        <th scope="col">Class</th>
        <th scope="col">Module</th>
        <th scope="col">Orphaned</th>
        <th scope="col">In use</th>
        <th scope="col"><span class="d-sr-only">Actions</span></th>
      </tr>
    </thead>
    <tbody v-for="group in groups" :key="group.classKind">
      <tr>
        <th class="orphan-group" colspan="5" scope="rowgroup">
          {{ group.label }} <span class="orphan-group-count ops-faint">{{ group.rows.length }}</span>
        </th>
      </tr>
      <tr v-for="row in group.rows" :key="row.id" class="ops-row">
        <td class="orphan-name">{{ row.name }}</td>
        <td class="ops-nowrap">{{ row.moduleName }}</td>
        <td class="ops-nowrap">{{ row.orphanedAt ? formatRelative(row.orphanedAt) : 'unknown' }}</td>
        <td class="ops-nowrap" title="How many model elements still use the class">{{ row.incomingInstanceCount }}</td>
        <td class="ops-nowrap orphan-actions">
          <button
            :aria-label="`Revive ${row.name}`"
            class="ops-link"
            type="button"
            @click="emit('revive-orphan', { classId: row.id, classKind: row.classKind })"
          >Revive</button>
          <button
            :aria-label="`Delete ${row.name}`"
            class="ops-link ops-link--delete"
            type="button"
            @click="onDelete(row)"
          >Delete</button>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped src="./opsTable.css"></style>
<style scoped>
  .ops-table .orphan-group {
    background: rgba(var(--v-theme-on-surface), 0.05);
    font-weight: 500;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .orphan-group-count {
    float: right;
    font-weight: 400;
  }
  .ops-table .orphan-name {
    width: 100%;
    min-width: 16ch;
    overflow-wrap: anywhere;
  }
  .orphan-actions .ops-link + .ops-link {
    margin-left: 16px;
  }
</style>
