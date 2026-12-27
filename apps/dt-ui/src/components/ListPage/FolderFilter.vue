<script setup lang="ts">
  // A filter by folder: one folder, which stands for all in it, the folders inside it too. The menu shows the folders as
  // a tree; while it is typed into, each match has its whole path, as the folder it is in may not be a match.
  import { computed, ref } from 'vue'
  import { countByFolder, HOME_ONLY, type FolderTreeRow } from '@/utils/folderTree'

  const props = defineProps<{
    folders: FolderTreeRow[]
    /** What is filtered: only folders that hold some are offered, with how many. */
    items: readonly { folderId?: string }[]
  }>()
  /** A folder's id, `HOME_ONLY`, or empty for all. */
  const model = defineModel<string>({ required: true })

  interface Option { value: string, name: string, path: string, level: number, count: number, icon?: string }

  const options = computed<Option[]>(() => {
    const counts = countByFolder(props.folders, props.items)
    const inHome = props.items.filter(item => !item.folderId).length
    const all: Option[] = [
      { value: '', name: 'All folders', path: 'All folders', level: 0, count: props.items.length },
      { value: HOME_ONLY, name: 'Home, not in a folder', path: 'Home, not in a folder', level: 0, count: inHome, icon: 'mdi-home-outline' },
      ...props.folders.map(({ id, name, path, level }) => ({ value: id, name, path, level, count: counts.get(id) ?? 0, icon: 'mdi-folder-outline' })),
    ]
    // The chosen one stays, also when a search leaves none in it, so that it can be seen and changed.
    return all.filter(option => option.value === '' || option.count > 0 || option.value === model.value)
  })

  const typed = ref('')
  const typing = computed(() => {
    const text = typed.value.trim()
    return text !== '' && text !== options.value.find(option => option.value === model.value)?.path
  })
  // The folder chosen before is replaced by what is typed, not added to.
  const selectText = (event: MouseEvent) => (event.currentTarget as HTMLElement).querySelector<HTMLInputElement>('input[role="combobox"]')?.select()
</script>

<template>
  <v-autocomplete
    aria-label="Folder"
    auto-select-first
    class="filter-select filter-select--block"
    density="compact"
    hide-details
    item-title="path"
    item-value="value"
    :items="options"
    :model-value="model || null"
    no-data-text="No folder matches"
    persistent-placeholder
    placeholder="All folders"
    variant="outlined"
    @click="selectText"
    @update:model-value="model = $event ?? ''"
    @update:search="typed = $event ?? ''"
  >
    <template #item="{ item, props: itemProps }">
      <v-list-item v-bind="itemProps" :active="item.value === model" role="option" :title="typing ? item.path : item.name">
        <template #prepend>
          <span class="folder-option-icon" :style="{ marginInlineStart: typing ? undefined : `${item.level * 24}px` }">
            <v-icon v-if="item.icon" color="tertiary" :icon="item.icon" size="18" />
          </span>
        </template>
        <template #append><span class="filter-count">{{ item.count }}</span></template>
      </v-list-item>
    </template>
  </v-autocomplete>
</template>

<style scoped src="./filterSelect.css"></style>

<style scoped>
  .folder-option-icon {
    display: inline-flex;
    width: 26px;
  }
</style>
