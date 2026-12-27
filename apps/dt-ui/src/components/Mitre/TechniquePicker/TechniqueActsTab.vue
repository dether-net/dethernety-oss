<script setup lang="ts">
  // A tab of the countermeasure dialog that picks the techniques a countermeasure acts on: the picker, and under it a line
  // for each technique with what the countermeasure does to it. A technique always has at least one: without any it would
  // not be linked at all.
  import { computed, nextTick, ref } from 'vue'
  import type { CountermeasureAction } from '@dethernety/dt-core'
  import { useTechniqueSuggestionsStore } from '@/stores/techniqueSuggestionsStore'
  import { ACTION_HINTS, ACTION_LABELS, COVERAGE_GROUPS, inOrder, type TechniqueActs } from '@/utils/countermeasureActs'
  import MitreDialog from '@/components/Dialogs/Mitre/MitreDialog.vue'
  import TechniqueTab from './TechniqueTab.vue'

  const props = defineProps<{ kind: 'ATTACK_TECHNIQUE' | 'ATLAS_TECHNIQUE', modelId?: string, description?: string }>()
  const acts = defineModel<TechniqueActs[]>({ required: true })

  const store = useTechniqueSuggestionsStore()
  const names = computed(() => new Map((store.catalog.get(props.kind) ?? []).map(entry => [entry.mitreId, entry.name])))

  const ids = computed(() => acts.value.map(item => item.mitreId))
  const onPicked = (picked: string[]) => {
    acts.value = picked.map(mitreId => acts.value.find(item => item.mitreId === mitreId) ?? { mitreId, actions: ['mitigates'] })
  }
  const setActions = (mitreId: string, actions: CountermeasureAction[]) => {
    acts.value = acts.value.map(item => (item.mitreId === mitreId ? { mitreId, actions: inOrder(actions) } : item))
  }

  /** What is offered: for ATT&CK by how the coverage counts it. The only one ticked cannot be unticked. */
  const itemsOf = ({ actions }: TechniqueActs) => COVERAGE_GROUPS.flatMap(group => [
    ...(props.kind === 'ATTACK_TECHNIQUE' ? [{ type: 'subheader', title: group.title }] : []),
    ...group.actions.map(value => ({
      title: ACTION_LABELS[value],
      value,
      hint: ACTION_HINTS[value],
      props: { disabled: actions.length === 1 && actions[0] === value },
    })),
  ])

  const root = ref<HTMLElement | null>(null)
  const focusIn = async (selector: string, index = 0) => {
    await nextTick()
    const found = root.value?.querySelectorAll<HTMLElement>(selector) ?? []
    found[Math.min(index, found.length - 1)]?.focus()
  }
  // Focus goes to the line that takes its place, or to the search when none is left.
  const remove = (index: number) => {
    const left = acts.value.filter((_, i) => i !== index)
    acts.value = left
    void focusIn(left.length > 0 ? '.act-remove' : 'input', index)
  }

  const detail = ref<{ mitreId: string, index: number } | null>(null)
  const closeDetail = () => {
    const index = detail.value?.index
    detail.value = null
    void focusIn('.act-name', index)
  }
</script>

<template>
  <div ref="root">
    <TechniqueTab
      :chips="false"
      :description="description"
      :kind="kind"
      :model-id="modelId"
      :model-value="ids"
      @update:model-value="onPicked"
    >
      <ul v-if="acts.length > 0" class="act-list">
        <li v-for="(item, index) in acts" :key="item.mitreId" class="act-row">
          <button class="act-name" type="button" @click="detail = { mitreId: item.mitreId, index }">{{ item.mitreId }} {{ names.get(item.mitreId) }}</button>
          <v-select
            :aria-label="`What it does to ${item.mitreId}`"
            class="act-select"
            density="compact"
            hide-details
            :items="itemsOf(item)"
            :menu-props="{ maxHeight: 420 }"
            :model-value="item.actions"
            multiple
            variant="outlined"
            @update:model-value="setActions(item.mitreId, $event)"
          >
            <template #selection="{ item: action, index: at }">
              <span class="act-selection">{{ action.title }}{{ at < item.actions.length - 1 ? ',' : '' }}</span>
            </template>
            <template #item="{ item: action, props: itemProps }">
              <v-list-item v-bind="itemProps" class="act-item" role="option">
                <template #prepend="{ isSelected }">
                  <v-checkbox-btn aria-hidden="true" :model-value="isSelected" :ripple="false" tabindex="-1" @click.prevent />
                </template>
                <template #title>{{ action.title }} <span v-if="'hint' in action" class="act-hint">{{ action.hint }}</span></template>
              </v-list-item>
            </template>
          </v-select>
          <v-btn
            :aria-label="`Remove ${item.mitreId}`"
            class="act-remove"
            density="comfortable"
            icon="mdi-close"
            size="small"
            variant="text"
            @click="remove(index)"
          />
        </li>
      </ul>
    </TechniqueTab>
    <MitreDialog
      v-if="detail"
      :kind="kind === 'ATLAS_TECHNIQUE' ? 'atlas-technique' : 'technique'"
      :mitre-id="detail.mitreId"
      @close="closeDetail"
    />
  </div>
</template>

<style scoped>
  .act-list {
    margin: 16px 0 0;
    padding: 0;
    list-style: none;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .act-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 4px;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .act-name {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font: inherit;
    font-size: 0.875rem;
    font-weight: 500;
    text-align: start;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .act-name:hover,
  .act-name:focus-visible {
    text-decoration: underline;
  }
  .act-name:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .act-name {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .act-select {
    flex: 0 0 300px;
    min-width: 0;
  }
  .act-selection {
    font-size: 0.8125rem;
    white-space: pre;
  }
  .act-hint {
    margin-left: 4px;
    font-size: 0.75rem;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
</style>
