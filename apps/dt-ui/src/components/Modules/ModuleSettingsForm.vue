<script setup lang="ts">
  // A module's settings, as the form the module declares. The saved settings are read once, when the form is made: what
  // the user typed is theirs until they save or reset it, so a list read again underneath, or a failed save, leaves it.
  import { computed, markRaw, ref } from 'vue'
  import { JsonForms } from '@jsonforms/vue'
  import { extendedVuetifyRenderers } from '@jsonforms/vue-vuetify'
  import type { Module } from '@dethernety/dt-core'
  import { savedSettingsOf, type ModuleSettingsTemplate } from '@/utils/moduleSettings'

  const props = defineProps<{
    module: Module
    template: ModuleSettingsTemplate
    /** This module is being saved or reset. */
    busy: boolean
    /** Another module is: one at a time. */
    disabled: boolean
  }>()
  const emit = defineEmits<{ save: [attributes: string], reset: [] }>()

  const renderers = markRaw([...extendedVuetifyRenderers])
  const saved = savedSettingsOf(props.module)
  // JsonForms goes back to `data` when it is given another schema object, even one with the same content, as each read
  // of the module list brings. So the form keeps the ones it was made with.
  const { schema, uischema } = markRaw(props.template)

  /** The form's settings, once the form has checked them; null while a field is not valid. */
  const settings = ref<string | null>(null)
  const checked = ref(false)
  const invalid = computed(() => checked.value && settings.value === null)

  const onChange = (event: { data: object, errors?: unknown[] }) => {
    checked.value = true
    settings.value = event.errors?.length ? null : JSON.stringify(event.data)
  }

  const save = () => {
    if (settings.value !== null) emit('save', settings.value)
  }
</script>

<template>
  <div class="module-form">
    <json-forms
      :data="saved"
      :readonly="busy"
      :renderers="renderers"
      :schema="schema"
      :uischema="uischema"
      @change="onChange"
    />
    <div class="module-form-actions">
      <span v-if="invalid" class="module-form-hint">Correct the marked fields to save.</span>
      <v-spacer />
      <v-btn
        v-tooltip:top="'Load the module again and go back to its saved settings'"
        class="text-none"
        color="secondary"
        :disabled="busy || disabled"
        variant="text"
        @click="emit('reset')"
      >
        Reset
      </v-btn>
      <v-btn
        color="secondary"
        :disabled="settings === null || disabled"
        :loading="busy"
        variant="flat"
        @click="save"
      >
        Save
      </v-btn>
    </div>
  </div>
</template>

<style scoped>
  .module-form {
    padding: 12px 16px;
    background: rgba(var(--v-theme-on-surface), 0.025);
  }
  /* The form's own layout parts: as wide as the row, and a group is a bordered box, not a charcoal card. */
  .module-form :deep(.v-container) {
    max-width: none;
    padding: 0;
  }
  .module-form :deep(.v-card) {
    background: transparent;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    box-shadow: none;
  }
  .module-form :deep(.v-card-title) {
    font-size: 0.875rem;
    font-weight: 500;
  }
  .module-form-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }
  .module-form-hint {
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
</style>
