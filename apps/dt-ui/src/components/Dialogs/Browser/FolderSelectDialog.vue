<script setup lang="ts">
  // Moves a folder, a model or a control: Home and the folders in one list, the place it is in now marked and not
  // offered. It only says where to; the host moves it.
  import { computed, onMounted, ref, useId } from 'vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import { useFolderStore } from '@/stores/folderStore'
  import { folderHolding, folderTreeRows } from '@/utils/folderTree'

  const props = withDefaults(defineProps<{
    show: boolean
    kind: 'folder' | 'model' | 'control'
    itemId: string
    itemName: string
    /** The host has unsaved edits, which the move saves too. */
    savesEdits?: boolean
    /** The move is running. */
    moving?: boolean
  }>(), { savesEdits: false, moving: false })
  /** `root` for Home. */
  const emit = defineEmits<{ close: [], move: [folderId: string] }>()

  const HOME = 'root'
  const titleId = `move-title-${useId()}`
  const folderStore = useFolderStore()

  // Read again on opening: the list also says which folder a model or a control is in.
  onMounted(() => { void folderStore.fetchFolders({ quiet: folderStore.folders.length > 0 }) })

  const hereNow = computed(() => {
    const id = props.kind === 'folder'
      ? folderStore.folders.find(folder => folder.id === props.itemId)?.parentFolder?.id
      : folderHolding(props.kind, props.itemId, folderStore.folders)
    return id ?? HOME
  })

  // A folder cannot go into itself, nor into a folder inside it.
  const rows = computed(() => folderTreeRows(folderStore.folders, props.kind === 'folder' ? props.itemId : undefined))
  const closed = ref<string[]>([])
  const toggle = (id: string) => {
    closed.value = closed.value.includes(id) ? closed.value.filter(other => other !== id) : [...closed.value, id]
  }
  const shown = computed(() => rows.value.filter(row => !row.within.some(id => closed.value.includes(id))))

  const picked = ref<string | null>(null)
  // Null too when a new read took the folder away, or showed that the item is there already.
  const target = computed(() => {
    if (picked.value === null || picked.value === hereNow.value) return null
    if (picked.value === HOME) return { id: HOME, path: 'Home' }
    return rows.value.find(row => row.id === picked.value) ?? null
  })

  const hint = computed(() => {
    // The store shows a folder in its new place at once, while the move runs: then there is nothing left to pick.
    if (props.moving) return ''
    if (target.value) return `To ${target.value.path}`
    return rows.value.length === 0 && hereNow.value === HOME ? '' : 'Pick where it goes'
  })

  const close = () => {
    if (!props.moving) emit('close')
  }
  const move = () => {
    if (target.value && !props.moving) emit('move', target.value.id)
  }
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="600"
    :model-value="show"
    :persistent="moving"
    @update:model-value="(open: boolean) => { if (!open) close() }"
  >
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner
        :close-disabled="moving"
        icon="mdi-folder-arrow-right-outline"
        :title="`Move ${kind}: ${itemName}`"
        :title-id="titleId"
        @close="close"
      />
      <DialogBody flush>
        <ul aria-label="Where to" class="move-list">
          <li :class="['move-row', { 'move-row--picked': target?.id === HOME }]">
            <span class="move-toggle" />
            <button
              :aria-pressed="target?.id === HOME"
              class="move-pick"
              :disabled="moving || hereNow === HOME"
              type="button"
              @click="picked = HOME"
            >
              <v-icon color="tertiary" icon="mdi-home-outline" size="20" />
              <span class="move-name">Home</span>
              <span v-if="hereNow === HOME" class="move-here">Here now</span>
              <v-icon v-else-if="target?.id === HOME" color="secondary" icon="mdi-check" size="20" />
            </button>
          </li>
          <li
            v-for="row in shown"
            :key="row.id"
            :class="['move-row', { 'move-row--picked': target?.id === row.id }]"
            :style="{ paddingInlineStart: `${row.level * 26}px` }"
          >
            <span class="move-toggle">
              <button
                v-if="row.hasChildren"
                :aria-expanded="!closed.includes(row.id)"
                :aria-label="`Folders in ${row.name}`"
                class="move-toggle-button"
                type="button"
                @click="toggle(row.id)"
              >
                <v-icon :icon="closed.includes(row.id) ? 'mdi-chevron-right' : 'mdi-chevron-down'" size="20" />
              </button>
            </span>
            <button
              :aria-pressed="target?.id === row.id"
              class="move-pick"
              :disabled="moving || hereNow === row.id"
              :title="row.path"
              type="button"
              @click="picked = row.id"
            >
              <v-icon color="tertiary" icon="mdi-folder-outline" size="20" />
              <span class="move-name">{{ row.name }}</span>
              <span v-if="hereNow === row.id" class="move-here">Here now</span>
              <v-icon v-else-if="target?.id === row.id" color="secondary" icon="mdi-check" size="20" />
            </button>
          </li>
          <li v-if="rows.length === 0" class="move-none">
            <template v-if="folderStore.isLoading">Loading the folders…</template>
            <span v-else-if="folderStore.fetchFoldersError" class="text-error" role="alert">{{ folderStore.fetchFoldersError }}</span>
            <template v-else>There is no other folder to move it to.</template>
          </li>
        </ul>
      </DialogBody>
      <DialogFoot
        :hint="hint"
        :main-disabled="!target"
        main-icon="mdi-folder-arrow-right-outline"
        :main-label="savesEdits ? 'Save and move here' : 'Move here'"
        :saving="moving"
        @cancel="close"
        @main="move"
      />
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .move-list {
    height: min(300px, 45vh);
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  .move-row {
    display: flex;
    align-items: stretch;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-left: 3px solid transparent;
  }
  .move-row--picked {
    background: rgba(var(--v-theme-secondary), 0.16);
    border-left-color: rgb(var(--v-theme-secondary));
  }
  .move-toggle {
    flex: 0 0 34px;
    display: flex;
    justify-content: flex-end;
  }
  .move-toggle-button {
    width: 28px;
    cursor: pointer;
  }
  .move-pick {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 41px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 14px 5px 6px;
    text-align: left;
    font-size: 0.875rem;
    cursor: pointer;
  }
  .move-pick:disabled {
    cursor: default;
  }
  .move-pick:disabled .move-name {
    opacity: 0.7;
  }
  .move-row:not(.move-row--picked):has(.move-pick:enabled:hover) {
    background: rgba(var(--v-theme-on-surface), 0.06);
  }
  .move-pick:focus-visible,
  .move-toggle-button:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .move-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .move-here {
    flex: none;
    padding: 0 9px;
    border-radius: 10px;
    font-size: 0.75rem;
    line-height: 20px;
    background: rgba(var(--v-theme-on-surface), 0.16);
  }
  .move-none {
    padding: 28px 16px;
    text-align: center;
    font-size: 0.875rem;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
</style>
