<script setup lang="ts">
  // The Configuration tab: the modules that have settings first, each unfolding to its form, then the others as plain
  // rows. A form stays once it has been opened, only hidden while folded, so nothing typed in it is lost.
  import { computed, ref } from 'vue'
  import type { Module } from '@dethernety/dt-core'
  import { useModulesStore } from '@/stores/modulesStore'
  import { settingsTemplateOf } from '@/utils/moduleSettings'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import ModuleSettingsForm from './ModuleSettingsForm.vue'

  const props = defineProps<{ modules: Module[] }>()
  /** A module was saved or reset, and the module list read again without its identity data. */
  const emit = defineEmits<{ reloaded: [] }>()

  const modulesStore = useModulesStore()

  const rows = computed(() =>
    [...props.modules]
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
      .map(module => ({ module, template: settingsTemplateOf(module) })),
  )
  const withSettings = computed(() => rows.value.flatMap(({ module, template }) => (template ? [{ module, template }] : [])))
  const without = computed(() => rows.value.filter(row => !row.template).map(row => row.module))

  const open = ref<string[]>([])
  const opened = ref<string[]>([])
  const toggle = (id: string) => {
    if (open.value.includes(id)) {
      open.value = open.value.filter(other => other !== id)
      return
    }
    open.value = [...open.value, id]
    if (!opened.value.includes(id)) opened.value = [...opened.value, id]
  }

  const busyId = ref<string | null>(null)
  /** Raised by a reset: the form is keyed on it, so it is made again from the saved settings. */
  const resets = ref<Record<string, number>>({})

  // The store says how it went, success or failure; the page shows it.
  const run = async (id: string, action: () => Promise<unknown>) => {
    if (busyId.value) return
    busyId.value = id
    try {
      if (await action()) emit('reloaded')
    } catch {
      // Reported through the store's `error`.
    } finally {
      busyId.value = null
    }
  }
  const save = (id: string, attributes: string) => run(id, () => modulesStore.saveModule({ moduleId: id, attributes }))
  const reset = (id: string) => run(id, async () => {
    const done = await modulesStore.resetModule({ moduleId: id })
    if (done) resets.value[id] = (resets.value[id] ?? 0) + 1
    return done
  })
</script>

<template>
  <div>
    <section v-if="withSettings.length > 0" aria-labelledby="modules-with-settings">
      <h2 id="modules-with-settings" class="modules-group">
        With settings <span class="modules-group-count">{{ withSettings.length }}</span>
      </h2>
      <div v-for="{ module, template } in withSettings" :key="module.id" class="module-item">
        <button
          :aria-controls="`module-settings-${module.id}`"
          :aria-expanded="open.includes(module.id) ? 'true' : 'false'"
          class="module-row module-row--opens"
          type="button"
          @click="toggle(module.id)"
        >
          <v-icon :icon="open.includes(module.id) ? 'mdi-chevron-down' : 'mdi-chevron-right'" size="small" />
          <span class="module-name module-name--opens">{{ module.name }}</span>
          <span class="module-description"><DescriptionCell :text="module.description" /></span>
        </button>
        <div v-show="open.includes(module.id)" :id="`module-settings-${module.id}`">
          <ModuleSettingsForm
            v-if="opened.includes(module.id)"
            :key="resets[module.id] ?? 0"
            :busy="busyId === module.id"
            :disabled="busyId !== null && busyId !== module.id"
            :module="module"
            :template="template"
            @reset="reset(module.id)"
            @save="attributes => save(module.id, attributes)"
          />
        </div>
      </div>
    </section>

    <section v-if="without.length > 0" aria-labelledby="modules-without-settings">
      <h2 id="modules-without-settings" class="modules-group">
        No settings <span class="modules-group-count">{{ without.length }}</span>
      </h2>
      <div v-for="module in without" :key="module.id" class="module-item module-row">
        <span class="module-name">{{ module.name }}</span>
        <span class="module-description"><DescriptionCell :text="module.description" /></span>
      </div>
    </section>
  </div>
</template>

<style scoped>
  .modules-group {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    padding: 0 16px;
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary));
  }
  .modules-group-count {
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .module-item {
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .module-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 36px;
    padding: 4px 16px;
    font-size: 0.875rem;
    text-align: start;
  }
  .module-row--opens {
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 0.875rem;
    cursor: pointer;
  }
  .module-row--opens:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  /* Inside the row: the box around the list would cut an outline drawn outside it. */
  .module-row--opens:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .module-name {
    flex: 0 0 auto;
    width: 32ch;
    max-width: 45%;
    overflow-wrap: anywhere;
  }
  /* Narrower by the chevron (18px) and its gap, so the descriptions of both groups line up. */
  .module-name--opens {
    width: calc(32ch - 26px);
    max-width: calc(45% - 26px);
    font-weight: 500;
  }
  .module-description {
    flex: 1 1 0;
    min-width: 0;
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
</style>
