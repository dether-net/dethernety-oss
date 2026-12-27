<script setup lang="ts">
  // A control's classes, a line each, laid out as the Countermeasures tab beside it. A name opens the class's attributes.
  // The host holds the list, and what adding, removing and opening one do.
  import { nextTick, ref, watch } from 'vue'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'

  interface ClassRow {
    id: string
    name: string
    description: string | null
    category: string | null
    module: { name: string }
  }

  const props = defineProps<{
    classes: ClassRow[]
    /** The classes the control is saved with. Answers can be stored only for these, so only their names are links. */
    savedIds: string[]
  }>()
  const emit = defineEmits<{ add: [], open: [id: string], remove: [id: string] }>()

  // Fixed widths: one class is one line, and Description takes only the room left. The module is in the name's tooltip.
  const headers = [
    { title: 'Name', key: 'name', width: 320 },
    { title: 'Description', key: 'description', minWidth: 0 },
    { title: 'Category', key: 'category', width: 190 },
    { title: '', key: 'actions', sortable: false, width: 48 },
  ]
  const page = ref(1)
  const pageSize = ref(10)

  const isSaved = (item: ClassRow): boolean => props.savedIds.includes(item.id)
  const nameTooltip = (item: ClassRow): string => [
    item.name,
    item.module.name && `Module: ${item.module.name}`,
    !isSaved(item) && 'Save the control to set the attributes of this class.',
  ].filter(Boolean).join('\n')

  const root = ref<HTMLElement | null>(null)
  const focusIn = (selector: string, id: string) => {
    [...(root.value?.querySelectorAll<HTMLElement>(selector) ?? [])].find(el => el.dataset.classId === id)?.focus()
  }
  // A removed class takes its button with it: focus goes to Add class, unless it is elsewhere by then.
  watch(() => props.classes.length, async (count, before) => {
    if (count >= before) return
    await nextTick()
    if (!document.activeElement || document.activeElement === document.body) {
      root.value?.querySelector<HTMLElement>('.classes-add')?.focus()
    }
  })

  defineExpose({
    /** Back to the name whose attributes were open. */
    focusName: (id: string) => focusIn('.name-link', id),
    /** Back to the button of a class that was not removed after all. */
    focusRemove: (id: string) => focusIn('.classes-remove', id),
  })
</script>

<template>
  <div ref="root" class="st-tab classes-tab">
    <div class="st-main">
      <div class="st-toolbar">
        <v-btn
          class="classes-add"
          color="secondary"
          prepend-icon="mdi-plus"
          variant="outlined"
          @click="emit('add')"
        >Add class</v-btn>
      </div>
      <v-data-table
        v-model:items-per-page="pageSize"
        v-model:page="page"
        class="st-table"
        density="compact"
        fixed-header
        :headers="headers"
        hide-default-footer
        :items="classes"
        no-data-text="No classes yet"
      >
        <template #item.name="{ item }">
          <v-tooltip content-class="class-name-tooltip" location="top" max-width="400" :text="nameTooltip(item)">
            <template #activator="{ props: nameProps }">
              <button
                v-if="isSaved(item)"
                v-bind="nameProps"
                :aria-label="`Edit attributes of ${item.name}`"
                class="d-block text-truncate name-link"
                :data-class-id="item.id"
                type="button"
                @click="emit('open', item.id)"
              >{{ item.name }}</button>
              <!-- Not saved yet: a name, not a link. It takes focus, which opens the tooltip that says why. -->
              <span v-else v-bind="nameProps" class="class-unsaved d-flex align-center" tabindex="0">
                <span class="text-truncate">{{ item.name }}</span>
                <v-chip class="ml-2 flex-shrink-0" size="x-small" variant="tonal">Not saved</v-chip>
              </span>
            </template>
          </v-tooltip>
        </template>
        <template #item.description="{ item }">
          <DescriptionCell :text="item.description" />
        </template>
        <template #item.category="{ item }">
          <DescriptionCell :text="item.category" />
        </template>
        <template #item.actions="{ item }">
          <v-tooltip location="top" text="Remove class">
            <template #activator="{ props: removeProps }">
              <v-btn
                v-bind="removeProps"
                :aria-label="`Remove class ${item.name}`"
                class="classes-remove"
                color="error"
                :data-class-id="item.id"
                icon="mdi-trash-can-outline"
                size="32"
                variant="plain"
                @click="emit('remove', item.id)"
              />
            </template>
          </v-tooltip>
        </template>
        <template #bottom>
          <SettingsTablePager v-model:items-per-page="pageSize" v-model:page="page" :length="classes.length" />
        </template>
      </v-data-table>
    </div>
  </div>
</template>

<!-- The settings tabs' table layout, and the name as a link. -->
<style scoped src="../../DataFlow/SettingsTabs/settingsTable.css"></style>
<style scoped src="../../DataFlow/SettingsTabs/nameLink.css"></style>

<style scoped>
  /* The height of the control dialog's tabs. */
  .classes-tab {
    --settings-tab-height: 460px;
  }
  .class-unsaved {
    min-width: 0;
  }
  .class-unsaved:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  /* The name's tooltip: the module, and why it is no link, on lines of their own. Its content is teleported, so the
     rule is global and named. */
  :global(.class-name-tooltip) {
    white-space: pre-line;
  }
</style>
