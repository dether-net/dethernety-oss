<script setup lang="ts">
  import { ref, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { Control, Model } from '@dethernety/dt-core'
  import ControlDialog from '@/components/Dialogs/Control/ControlDialog.vue'
  import ContentSelectDialog from '@/components/Dialogs/Browser/ContentSelectDialog.vue'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'

  // Props
  interface Props {
    // Only gates the table: an element panel passes its node or edge, the data dialog its data item.
    selectedItem: Node | Edge | { id: string } | null;
    selectedControlIds: string[];
    controls: Control[];
  }

  const props = defineProps<Props>()

  // Emits
  const emit = defineEmits<{
    'update:selectedControlIds': [value: string[]];
    'update:controls': [value: Control[]];
    'update:addControls': [value: Control[]];
  }>()

  // Control table headers: fixed widths, as the Data tab's, so one control is one line and nothing scrolls sideways;
  // Description has no width and no minimum of its own, so it takes only the room left. The name opens the control.
  const controlTableHeaders = [
    // The select cell, header and body, is padded less, as the Data tab's.
    { key: 'data-table-select', width: 36, cellProps: { class: 'st-cell-select' }, headerProps: { class: 'st-cell-select' } },
    { title: 'Name', key: 'name', width: 180 },
    { title: 'Description', key: 'description', minWidth: 0 },
    { title: 'Classes', key: 'controlClasses', width: 160 },
  ]
  /** A control's class names. Shown as one line of text, never chips, which would wrap the row. */
  const classNames = (item: Control): string[] => (item.controlClasses ?? []).map(cls => cls.name).filter(Boolean)

  // The table's page and page size, shared with its pager.
  const page = ref(1)
  const pageSize = ref(5)

  // Control-related refs
  const selectedControlId = ref<string | null>(null)
  const showControlDialog = ref(false)
  const showContentSelectDialog = ref(false)

  // Initialize controls based on selectedControlIds
  const initializeControls = () => {
    emit('update:controls', props.controls)
  }

  // Watch for changes in selectedControlIds and update controls
  watch(() => props.selectedControlIds, () => {
    initializeControls()
  }, { immediate: true })

  // Methods
  const updateSelectedControlIds = (value: string[]) => {
    emit('update:selectedControlIds', value)
  }

  const addControl = () => {
    showContentSelectDialog.value = true
  }

  const editControl = (id: string) => {
    selectedControlId.value = id
    showControlDialog.value = true
  }

  const onSelectContent = (selectedModels: Model[], selectedControls: Control[]) => {
    emit('update:addControls', selectedControls)
    showContentSelectDialog.value = false
  }

  // Initialize controls on component mount
  initializeControls()
</script>

<template>
  <div>
    <!-- Laid out as the Data tab: a toolbar with the add button over the table, whose rows alone scroll, and the
         shared pager. 40px round, a size in pixels, which the app's global density does not shrink. -->
    <div v-if="selectedItem" class="st-tab">
      <div class="st-main">
        <div class="st-toolbar">
          <v-btn
            aria-label="Add controls"
            class="controls-add"
            color="secondary"
            icon="mdi-shield-plus-outline"
            size="40"
            variant="outlined"
            @click="addControl"
          />
        </div>
        <v-data-table
          v-model:items-per-page="pageSize"
          v-model:page="page"
          class="st-table"
          density="compact"
          fixed-header
          :headers="controlTableHeaders"
          hide-default-footer
          item-key="id"
          :items="controls"
          :model-value="selectedControlIds"
          show-select
          @update:model-value="updateSelectedControlIds"
        >
          <!-- A row's box shows whether the element holds the control, as the Data tab's does: an untick only asks
               first, so the box stays ticked until the element's list changes. A shift-click ticks or unticks a range,
               and the empty update listener keeps the box drawn from the list alone. -->
          <template #item.data-table-select="{ internalItem, index, isSelected, toggleSelect }">
            <v-checkbox-btn
              aria-label="Select row"
              density="compact"
              :model-value="isSelected(internalItem)"
              @click.stop="toggleSelect(internalItem, index, $event)"
              @update:model-value="() => {}"
            />
          </template>
          <!-- The control's name opens it: a button of its own, not the row, whose checkbox keeps its own action. -->
          <template #item.name="{ item }">
            <v-tooltip v-if="item.name" location="top" :text="item.name">
              <template #activator="{ props: nameProps }">
                <button
                  v-bind="nameProps"
                  :aria-label="`Edit ${item.name}`"
                  class="d-block text-truncate name-link"
                  type="button"
                  @click="editControl(item.id ?? '')"
                >{{ item.name }}</button>
              </template>
            </v-tooltip>
            <button
              v-else
              aria-label="Edit Untitled control"
              class="d-block text-truncate name-link name-link--untitled"
              type="button"
              @click="editControl(item.id ?? '')"
            >Untitled</button>
          </template>
          <template #item.description="{ item }">
            <DescriptionCell :text="item.description" />
          </template>
          <!-- A name for one class, a count for several, with every name in the tooltip, one a line. A count takes focus,
               which opens its tooltip, and a screen reader hears every name in it. -->
          <template #item.controlClasses="{ item }">
            <span v-if="classNames(item).length === 0" class="control-no-class text-medium-emphasis">No class</span>
            <v-tooltip
              v-else
              content-class="control-classes-tooltip"
              location="top"
              :text="classNames(item).join('\n')"
            >
              <template #activator="{ props: classesProps }">
                <span
                  v-if="classNames(item).length > 1"
                  v-bind="classesProps"
                  class="control-classes control-classes--count d-block text-truncate"
                  tabindex="0"
                >
                  <span aria-hidden="true">{{ classNames(item).length }} classes</span>
                  <span class="d-sr-only">{{ classNames(item).length }} classes: {{ classNames(item).join(', ') }}</span>
                </span>
                <span v-else v-bind="classesProps" class="control-classes d-block text-truncate">{{ classNames(item)[0] }}</span>
              </template>
            </v-tooltip>
          </template>
          <template #bottom>
            <SettingsTablePager v-model:items-per-page="pageSize" v-model:page="page" :length="controls.length" />
          </template>
        </v-data-table>
      </div>
    </div>
    <v-alert v-else dismissible type="info">No item selected.</v-alert>

    <ControlDialog
      v-if="showControlDialog && selectedControlId !== null"
      :id="selectedControlId ?? ''"
      :show="showControlDialog && selectedControlId !== null"
      :show-file-actions="false"
      @control:closed="showControlDialog = false; selectedControlId = null"
    />
    <ContentSelectDialog
      v-if="showContentSelectDialog"
      content-type="Control"
      enable-create
      select-type="multiple"
      :show="showContentSelectDialog"
      @close="showContentSelectDialog = false"
      @select="onSelectContent"
    />
  </div>
</template>

<!-- The layout the settings tabs share: the 300px frame, the toolbar and the table at fixed widths. -->
<style scoped src="./settingsTable.css"></style>

<style scoped>
  /* The control's name, a link to its dialog: in the secondary colour at 500, underlined only on hover and focus. */
  .name-link {
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .name-link:hover,
  .name-link:focus-visible {
    text-decoration: underline;
  }
  .name-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: 2px;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: the on-surface colour, always underlined. */
  .v-theme--light .name-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* A count takes focus for its tooltip: the ring is drawn inside its box, which the cut text clips. */
  .control-classes--count:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: -2px;
  }
  /* The classes' tooltip: one class a line. Its content is teleported, so the rule is global and named. */
  :global(.control-classes-tooltip) {
    white-space: pre-line;
  }
  /* Untitled is not a name: medium emphasis, not the secondary colour, in either theme. */
  .name-link.name-link--untitled {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    font-style: italic;
    font-weight: 400;
  }
</style>
