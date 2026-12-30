<!--
  ComponentPicker.vue: a component chosen from a list indented by the boundaries of the model. A boundary is a heading,
  never a choice. Typing finds a component by its own name or by a boundary around it, and keeps the headings it stands
  under.
-->
<template>
  <v-autocomplete
    :model-value="modelValue"
    :items="items"
    :label="label"
    :custom-filter="found"
    :clearable="clearable"
    :menu-props="{ maxHeight: 440, minWidth: 380 }"
    density="compact"
    variant="outlined"
    hide-details
    class="tr-picker"
    @click:control="selectChosen"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <template #item="{ item, props: choice }">
      <div v-if="item.heading" class="tr-heading" role="presentation" :style="indent(item)">{{ item.title }}</div>
      <v-list-item v-else v-bind="choice" density="compact" min-height="30" class="tr-choice" :style="indent(item)" />
    </template>
  </v-autocomplete>
</template>

<script setup>
  const props = defineProps({
    modelValue: { type: String, default: null },
    /** componentTree's entries: { value, title, depth, heading?, search }. */
    items: { type: Array, required: true },
    label: { type: String, required: true },
    clearable: { type: Boolean, default: false },
  })
  defineEmits(['update:modelValue'])

  /** A click selects the chosen name, as Tab does, so that typing searches instead of adding to it. A begun search is left. */
  const selectChosen = (event) => {
    const input = event.target.closest('.v-field')?.querySelector('input:not([type="hidden"])')
    if (input && input.value === props.items.find((i) => i.value === props.modelValue)?.title) input.select()
  }

  const indent = (item) => ({ paddingInlineStart: `${16 + item.depth * 14}px` })
  const found = (_title, query, item) => {
    const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    return words.every((w) => (item?.raw?.search ?? '').includes(w))
  }
</script>

<style scoped>
  .tr-picker { flex: 0 1 300px; }
  .tr-picker :deep(.v-field) { --v-input-control-height: 32px; font-size: 0.8125rem; }
  .tr-picker :deep(.v-field__input) { min-height: 32px; padding-top: 0; padding-bottom: 0; }
  .tr-picker :deep(.v-field__append-inner), .tr-picker :deep(.v-field__clearable) { padding-top: 0; align-items: center; }
  .tr-choice { padding-block: 2px; }
  .tr-choice :deep(.v-list-item-title) { font-size: 0.875rem; }
  .tr-heading { padding: 6px 16px 2px; font-size: 0.8125rem; color: rgba(var(--v-theme-on-surface), 0.7); }
</style>
