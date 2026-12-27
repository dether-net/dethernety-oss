<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { Class } from '@dethernety/dt-core'
  import { useFlowStore } from '@/stores/flowStore'
  import type { UISchemaElement } from '@jsonforms/core'
  import GuideStepText from '@/components/DataFlow/GuideStepText.vue'
  import { flowEndGuideEntry, type FlowEnd } from '@/utils/guide'
  import type { IssueSubject } from '@/utils/issues/issueForm'
  import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'

  interface Props {
    itemId: string | null;
    itemName: string | null;
    itemClass: Class | null;
    show: boolean;
    attributesData?: object;
    attributesSchema?: object | null;
    attributesUiSchema?: UISchemaElement | null;
    attributesLoading?: boolean;
    attributesTemplateWarning?: boolean;
    bufferedMode?: boolean;
    /** For a flow: its ends, whose classes may have help for its questions. */
    flowEnds?: FlowEnd[];
  }

  interface Guide {
    option_name: string
    option_description: string
    how_to_obtain: {
      type: string
      instruction: string
      command: string
      file_path: string
      navigation: string
      expected_output: string
    }[]
    value_type: string
    typical_values: string[]
    security_impact: string
  }

  const props = withDefaults(defineProps<Props>(), {
    attributesData: () => ({}),
    attributesSchema: null,
    attributesUiSchema: null,
    attributesLoading: false,
    attributesTemplateWarning: false,
    bufferedMode: false,
    flowEnds: () => [],
    itemId: null,
    itemName: null,
    itemClass: null,
  })

  const emit = defineEmits(['close', 'attributes:changed', 'attributes:save', 'attributes:save-and-close'])
  const showAttributesDialog = ref(props.show)

  // Buffered-mode internal state (Path 1). When bufferedMode is true,
  // AttributesDialog owns its own attribute buffer and exposes Save/Revert
  // instead of forwarding per-keystroke @attributes:changed to the parent.
  // ControlDialog opts in via :buffered-mode; DataDialog and SettingsWindow
  // leave it false so their existing per-keystroke / parent-side-buffer
  // flows are unaffected.
  const lastLoadedAttributesInternal = ref<object>({})
  const pendingAttributes = ref<object>({})

  const attributesDirty = computed(() =>
    JSON.stringify(pendingAttributes.value) !== JSON.stringify(lastLoadedAttributesInternal.value)
  )

  const showDiscardAttributesDialog = ref(false)

  const guide = ref<Guide[] | null>(props.itemClass?.guide as Guide[] | null)
  const flowStore = useFlowStore()
  const filteredGuide = ref<Guide[] | null>(null)

  const filteredGuideInfo = (eventData: any) => {
    const keyWords = eventData.variableKeys
    // Filter the guide only if it is not null or undefined
    if (guide.value) {
      filteredGuide.value = guide.value.filter((item: Guide) => keyWords.includes(item.option_name))
    } else {
      filteredGuide.value = null
    }
  }

  /** The questions shown, each with the ends of the flow whose class has help for it. */
  const guideCards = computed(() => (filteredGuide.value ?? []).map(item => ({
    item,
    ends: props.flowEnds.flatMap(flowEnd => {
      const entry = flowEndGuideEntry(flowEnd.guide, flowEnd.end, item.option_name)
      if (!entry) return []
      const spoken = [`Help for the flow's ${flowEnd.end}`, flowEnd.name, flowEnd.className].filter(Boolean).join(', ')
      return [{ ...flowEnd, entry, spoken }]
    }),
  })))
  /** The elements whose class could not be read, each once: an element can be both ends. */
  const unreadEnds = computed(() =>
    [...new Map(props.flowEnds.filter(({ failed }) => failed).map(({ elementId, name }) => [elementId, name]))])

  /** The schema's title for a guide entry's field, when it has one: a field's own name may be a prefixed key. */
  const guideTitle = (optionName: string): string | null => {
    const properties = (props.attributesSchema as { properties?: unknown } | null)?.properties
    if (typeof properties !== 'object' || properties === null || !Object.hasOwn(properties, optionName)) return null
    const property: unknown = (properties as Record<string, unknown>)[optionName]
    if (typeof property !== 'object' || property === null) return null
    const title: unknown = (property as { title?: unknown }).title
    return typeof title === 'string' && title.trim() !== '' ? title : null
  }

  // Panel opened handler

  const handlePanelClosed = (eventData: any) => {
    filteredGuide.value = null
  }

  const onAttributesChanged = (data: object) => {
    if (props.bufferedMode) {
      pendingAttributes.value = data
    } else {
      emit('attributes:changed', data)
    }
  }

  const onSaveAttributes = () => {
    emit('attributes:save', pendingAttributes.value)
  }

  const onSaveAndClose = () => {
    showDiscardAttributesDialog.value = false
    emit('attributes:save-and-close', pendingAttributes.value)
  }

  const onRevertAttributes = () => {
    pendingAttributes.value = JSON.parse(JSON.stringify(lastLoadedAttributesInternal.value))
  }

  const onAttemptClose = () => {
    if (props.bufferedMode && attributesDirty.value) {
      showDiscardAttributesDialog.value = true
    } else {
      showAttributesDialog.value = false
      emit('close')
    }
  }

  const onDiscardAttributesConfirmed = () => {
    showDiscardAttributesDialog.value = false
    showAttributesDialog.value = false
    emit('close')
  }

  const onDiscardAttributesCanceled = () => {
    showDiscardAttributesDialog.value = false
  }

  /** An issue raised from a guide entry: on the item, and named for what the entry is about. */
  const issueSubject = (id: string, entry: Guide): IssueSubject => ({
    finding: null,
    element: { id, name: props.itemName ?? '' },
    modelId: flowStore.modelId ?? null,
    topic: guideTitle(entry.option_name) ?? entry.option_name,
    description: entry.option_description,
  })

  watch(() => props.show, newVal => {
    showAttributesDialog.value = newVal
  })

  // Buffered-mode prop watcher. When the parent updates :attributes-data
  // (initial load, or refresh after a successful save), re-snapshot both
  // baseline and pending so attributesDirty reads clean. Deep-clone via
  // JSON parse to avoid prop aliasing — staging into pendingAttributes
  // would otherwise mutate the parent's prop.
  watch(() => props.attributesData, newData => {
    if (props.bufferedMode) {
      const cloned = JSON.parse(JSON.stringify(newData ?? {}))
      lastLoadedAttributesInternal.value = cloned
      pendingAttributes.value = JSON.parse(JSON.stringify(cloned))
    }
  }, { deep: true, immediate: true })

  watch(() => props.itemClass, newVal => {
    if (newVal) {
      guide.value = newVal.guide as Guide[]
    } else {
      guide.value = null
    }
  })
</script>

<template>
  <v-dialog
    v-model="showAttributesDialog"
    class="rounded-lg"
    height="85vh"
    :persistent="bufferedMode && attributesDirty"
    width="90vw"
    @click:outside="onAttemptClose"
    @keydown.esc="onAttemptClose"
    @update:model-value="(val) => { if (!val) onAttemptClose() }"
  >
    <v-card class="overflow-hidden pa-0 ma-0 rounded-lg opacity-90">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 text-body-large d-flex flex-row justify-space-between" color="primary" density="compact" variant="plain">
          <div>
            <v-icon
              class="mr-2"
              color="tertiary"
              icon="mdi-tune-vertical"
              size="small"
            />
            <span class="ml-2 text-body-large">Attributes of {{ props.itemName }}</span>
          </div>
          <v-btn
            color="foreground"
            icon="mdi-close"
            size="medium"
            variant="text"
            @click="onAttemptClose"
          />
        </v-sheet>
      </v-card-title>
      <v-card-text>
        <v-container class="mt-2 mb-5 px-5 rounded-lg elevation-0 border-thin border-opacity-100 border-primary" height="100%" fluid>
          <v-row>
            <v-col cols="8">
              <v-card class="elevation-0 d-flex flex-column">
                <v-card-title class="d-flex justify-space-between flex-shrink-0">
                  <div>
                    <v-icon
                      class="mr-2"
                      color="tertiary"
                      icon="mdi-tune-vertical"
                      size="x-large"
                    />
                    <span class="text-title-large">Attributes</span>
                  </div>
                </v-card-title>
                <v-card-text class="flex-grow-1 d-flex flex-column pa-0">
                  <v-row class="ma-0 flex-grow-1">
                    <v-col cols="12" class="pa-0 d-flex flex-column">
                      <v-sheet class="overflow-y-auto flex-grow-1 pa-4" :style="`max-height: calc(85vh - ${bufferedMode ? 280 : 200}px);`">
                        <AttributesForm
                          v-if="props.itemId && props.itemClass && !props.attributesLoading"
                          class="json-forms"
                          :item-id="props.itemId"
                          :item-class="props.itemClass"
                          :attributes-data="props.bufferedMode ? pendingAttributes : props.attributesData"
                          :schema="props.attributesSchema"
                          :uischema="props.attributesUiSchema"
                          :is-loading="props.attributesLoading"
                          :template-warning="props.attributesTemplateWarning"
                          @attributes:changed="onAttributesChanged"
                          @form:panel-opened="filteredGuideInfo"
                          @form:info-clicked="filteredGuideInfo"
                          @form:panel-closed="handlePanelClosed"
                        />
                        <v-progress-circular
                          v-else-if="props.attributesLoading"
                          class="ma-4"
                          color="secondary"
                          indeterminate
                        />
                        <v-alert v-else-if="!props.itemId" type="info">
                          No item selected.
                        </v-alert>
                        <v-alert v-else-if="!props.itemClass" type="info">
                          No class information available for this item.
                        </v-alert>
                        <v-alert v-else-if="props.attributesTemplateWarning" type="warning">
                          Form could not be rendered due to missing or invalid schema.
                        </v-alert>
                      </v-sheet>
                    </v-col>
                  </v-row>
                </v-card-text>
              </v-card>
            </v-col>
            <v-col cols="4">
              <v-card class="elevation-0">
                <v-card-title class="d-flex justify-space-between">
                  <div>
                    <v-icon
                      class="mr-2"
                      color="tertiary"
                      icon="mdi-book-open-variant-outline"
                      size="x-large"
                    />
                    <span class="text-title-large">Guide</span>
                  </div>
                </v-card-title>
                <v-card-text class="flex-grow-1 d-flex flex-column pa-0">
                  <v-sheet class="overflow-y-auto flex-grow-1 pa-1" :style="`max-height: calc(85vh - ${bufferedMode ? 280 : 200}px);`">
                    <div role="status">
                      <template v-if="guideCards.length > 0">
                        <p v-for="[elementId, name] in unreadEnds" :key="elementId" class="guide-faint text-body-small px-4 pb-2">
                          The help of {{ name }} could not be read.
                        </p>
                      </template>
                    </div>
                    <v-card
                      class="elevation-0"
                      v-for="{ item, ends } in guideCards"
                      :key="item.option_name"
                    >
                      <v-card-title>
                        <v-sheet class="elevation-0 w-100 pa-1 d-flex flex-row justify-start align-center" color="primary">
                          <div>
                            <span v-if="guideTitle(item.option_name)" class="ml-2 text-body-large text-wrap">{{ guideTitle(item.option_name) }}</span>
                            <span v-else class="ml-2 text-body-large text-capitalize text-wrap">{{ item.option_name.replaceAll('_', ' ') }}</span>
                          </div>
                        </v-sheet>
                      </v-card-title>
                      <v-card-text>
                        <span class="text-body-small">{{ item.option_description }}</span><br>
                        <span class="text-body-small"><strong>Value Type:</strong> {{ item.value_type }}</span><br>
                        <span class="text-body-small"><strong>Security Impact:</strong> {{ item.security_impact }}</span>
                        <!-- Not on the entry's title: the button's colour barely shows on that banner. -->
                        <div v-if="props.itemId">
                          <AddIssueButton :subject="issueSubject(props.itemId, item)" />
                        </div>
                        <v-divider class="my-2" />
                        <template v-if="ends.length > 0">
                          <div class="guide-band">For this flow's ends</div>
                          <v-expansion-panels class="elevation-0">
                            <v-expansion-panel
                              v-for="flowEnd in ends"
                              :key="`${flowEnd.end}:${flowEnd.elementId}`"
                              class="elevation-0"
                              :data-flow-end="flowEnd.end"
                            >
                              <v-expansion-panel-title
                                :aria-label="flowEnd.spoken"
                                class="text-body-small border-thin border-secondary rounded-lg elevation-1 my-1 py-2"
                                static
                              >
                                <div class="guide-end">
                                  <div class="text-body-small" data-flow-end-line>
                                    <span class="guide-faint">{{ flowEnd.end === 'target' ? 'To' : 'From' }}</span> {{ flowEnd.name }}
                                  </div>
                                  <div v-if="flowEnd.className" class="text-body-small guide-faint" data-flow-end-line>{{ flowEnd.className }}</div>
                                </div>
                              </v-expansion-panel-title>
                              <v-expansion-panel-text class="elevation-0">
                                <p v-if="flowEnd.entry.option_description" class="text-body-small mb-2">{{ flowEnd.entry.option_description }}</p>
                                <p v-if="flowEnd.entry.security_impact" class="text-body-small mb-2">
                                  <strong>Security Impact:</strong> {{ flowEnd.entry.security_impact }}
                                </p>
                                <GuideStepText v-for="(step, i) in flowEnd.entry.how_to_obtain" :key="i" class="guide-step" :step="step" />
                              </v-expansion-panel-text>
                            </v-expansion-panel>
                          </v-expansion-panels>
                          <div v-if="item.how_to_obtain?.length" class="guide-band">General steps</div>
                        </template>
                        <v-expansion-panels class="elevation-0">
                          <v-expansion-panel v-for="(howToObtain, i) in item.how_to_obtain" :key="i" class="elevation-0">
                            <v-expansion-panel-title
                              class="text-body-small text-capitalize border-thin border-secondary rounded-lg elevation-1 my-1"
                              height="20px"
                              static
                            >
                              <span class="text-body-small text-capitalize">{{ howToObtain.type.replaceAll('_', ' ') }}</span>
                            </v-expansion-panel-title>
                            <v-expansion-panel-text class="elevation-0">
                              <GuideStepText :step="howToObtain" />
                            </v-expansion-panel-text>
                          </v-expansion-panel>
                        </v-expansion-panels>
                      </v-card-text>
                    </v-card>
                  </v-sheet>
                </v-card-text>
              </v-card>
            </v-col>
          </v-row>
        </v-container>
      </v-card-text>
      <v-card-actions v-if="props.bufferedMode" class="px-5 py-3">
        <v-spacer />
        <v-btn
          v-if="attributesDirty"
          class="mr-2"
          color="warning"
          prepend-icon="mdi-undo"
          variant="text"
          @click="onRevertAttributes"
        >
          Revert
        </v-btn>
        <v-btn
          color="success"
          :disabled="!attributesDirty"
          prepend-icon="mdi-content-save-outline"
          variant="outlined"
          @click="onSaveAttributes"
        >
          Save Attributes
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  <UnsavedChangesPrompt
    :show="showDiscardAttributesDialog"
    changes="attribute changes"
    @discard="onDiscardAttributesConfirmed"
    @keep-editing="onDiscardAttributesCanceled"
    @save-and-close="onSaveAndClose"
  />
</template>

<style scoped>
  .content-window {
    border-color: rgba(var(--v-theme-quinary), 1);
  }
  .guide-band {
    margin: 12px 0 4px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  /* The light theme declares no tertiary, so its section titles take the on-surface colour. */
  .v-theme--light .guide-band {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  .guide-end {
    min-width: 0;
    padding-inline-end: 8px;
    overflow-wrap: anywhere;
  }
  .guide-step + .guide-step {
    margin-top: 8px;
    padding-top: 8px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .guide-faint {
    opacity: 0.7;
  }
</style>