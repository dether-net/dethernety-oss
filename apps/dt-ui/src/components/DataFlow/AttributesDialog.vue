<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { Class } from '@dethernety/dt-core'
  import { useRouter } from 'vue-router'
  import { useIssueStore } from '@/stores/issueStore'
  import { getPageDisplayName } from '@/utils/dataFlowUtils'
  import { useFlowStore } from '@/stores/flowStore'
  import type { UISchemaElement } from '@jsonforms/core'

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
    itemId: null,
    itemName: null,
    itemClass: null,
  })

  const emit = defineEmits(['close', 'redirect:issue', 'attributes:changed', 'attributes:save', 'attributes:save-and-close'])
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
  const issueClass = ref<Class | null>(null)
  const showIssueDialog = ref(false)
  const router = useRouter()
  const issueStore = useIssueStore()
  const flowStore = useFlowStore()
  const issueName = ref<string>('')
  const issueDescription = ref<string>('')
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

  const onAddIssue = (data:{issueClass: Class, id: string, name: string, description: string}) => {
    issueClass.value = data.issueClass
    issueName.value = data.name + ' Issue on ' + (props.itemName as string)
    issueDescription.value = data.description
    showIssueDialog.value = true
  }

  const onCopyToIssue = (data:{id: string, name: string, description: string}) => {
    // Get current route information dynamically
    const currentRoute = router.currentRoute.value
    const returnTo = {
      name: getPageDisplayName(currentRoute.path),
      path: currentRoute.path,
      query: { ...currentRoute.query },
    }

    issueStore.setIssueDataClipboard(
      {
        name: data.name + ' Issue on ' + (props.itemName as string),
        description: data.description,
        elementIds: [props.itemId || '', flowStore.selectedItem?.id || '', flowStore.modelId || ''],
        returnTo,
      }
    )
    emit('redirect:issue')
  }

  const onIssueDialogClosed = () => {
    showIssueDialog.value = false
    issueClass.value = null
  }

  const onIssueAdded = () => {
    showIssueDialog.value = false
    issueClass.value = null
  }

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
                          color="primary"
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
                    <v-card
                      class="elevation-0"
                      v-for="item in filteredGuide"
                      :key="item.option_name"
                    >
                      <v-card-title>
                        <v-sheet class="elevation-0 w-100 pa-1 d-flex flex-row justify-start align-center" color="primary">
                          <div>
                            <IssueSelector
                              :id="item.option_name || ''"
                              :name="item.option_name || ''"
                              :description="item.option_description || ''"
                              @add:issue="onAddIssue"
                              @copy:issue="onCopyToIssue"
                            />
                            <span class="ml-2 text-body-large text-capitalize text-wrap">{{ item.option_name.replaceAll('_', ' ') }}</span>
                          </div>
                        </v-sheet>
                      </v-card-title>
                      <v-card-text>
                        <span class="text-body-small">{{ item.option_description }}</span><br>
                        <span class="text-body-small"><strong>Value Type:</strong> {{ item.value_type }}</span><br>
                        <span class="text-body-small"><strong>Security Impact:</strong> {{ item.security_impact }}</span>
                        <v-divider class="my-2" />
                        <v-expansion-panels class="elevation-0">
                          <v-expansion-panel v-for="howToObtain in item.how_to_obtain" :key="howToObtain.type" class="elevation-0">
                            <v-expansion-panel-title
                              class="text-body-small text-capitalize border-thin border-secondary rounded-lg elevation-1 my-1"
                              height="20px"
                              static
                            >
                              <span class="text-body-small text-capitalize">{{ howToObtain.type.replaceAll('_', ' ') }}</span>
                            </v-expansion-panel-title>
                            <v-expansion-panel-text class="elevation-0">
                              <v-sheet class="text-body-small elevation-0">
                                <div v-if="howToObtain.instruction">
                                  <span class="text-body-small"><strong>Instruction:</strong></span><br>
                                  <span class="text-body-small">{{ howToObtain.instruction }}</span><br><br>
                                </div>
                                <div v-if="howToObtain.command">
                                  <span class="text-body-small"><strong>Command:</strong></span><br>
                                  <span class="text-body-small text-code">{{ howToObtain.command }}</span><br><br>
                                </div>
                                <div v-if="howToObtain.file_path">
                                  <span class="text-body-small"><strong>File Path:</strong></span><br>
                                  <span class="text-body-small">{{ howToObtain.file_path }}</span><br><br>
                                </div>
                                <div v-if="howToObtain.navigation">
                                  <span class="text-body-small"><strong>Navigation:</strong></span><br>
                                  <span class="text-body-small">{{ howToObtain.navigation }}</span><br><br>
                                </div>
                                <div v-if="howToObtain.expected_output">
                                  <span class="text-body-small"><strong>Expected Output:</strong></span><br>
                                  <span class="text-body-small">{{ howToObtain.expected_output }}</span><br>
                                </div>
                              </v-sheet>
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
  <IssueDialog
    v-if="showIssueDialog"
    :element-ids="[ props.itemId || '', flowStore.selectedItem?.id || '', flowStore.modelId || '']"
    :issue-class="issueClass || undefined"
    :issue-name="issueName || undefined"
    :issue-description="issueDescription || undefined"
    :show="showIssueDialog"
    @cancel:issue="onIssueDialogClosed"
    @issue:added="onIssueAdded"
  />
  <v-dialog
    v-model="showDiscardAttributesDialog"
    max-width="500"
    persistent
  >
    <v-card class="pa-0 ma-0 rounded-lg">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 text-body-large d-flex flex-row justify-space-between" color="primary" density="compact" variant="plain">
          <div>
            <v-icon color="foreground" icon="mdi-pencil-off-outline" size="small" />
            <span class="ml-2 text-body-large">Unsaved attribute changes</span>
          </div>
          <v-btn
            color="foreground"
            icon="mdi-close"
            size="medium"
            variant="text"
            @click="onDiscardAttributesCanceled"
          />
        </v-sheet>
      </v-card-title>
      <v-card-text class="pa-0 px-5 pt-5 ma-2">
        <span class="text-body-large">You have unsaved attribute changes. Save them, discard them, or keep editing?</span>
      </v-card-text>
      <v-card-actions class="py-6 px-6 d-flex justify-end flex-wrap">
        <v-btn
          class="mr-2"
          color="grey"
          variant="text"
          @click="onDiscardAttributesCanceled"
        >
          Keep Editing
        </v-btn>
        <v-btn
          class="mr-2"
          color="warning"
          prepend-icon="mdi-close-circle-outline"
          variant="text"
          @click="onDiscardAttributesConfirmed"
        >
          Discard
        </v-btn>
        <v-btn
          color="success"
          prepend-icon="mdi-content-save-outline"
          variant="outlined"
          @click="onSaveAndClose"
        >
          Save &amp; Close
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .content-window {
    border-color: rgba(var(--v-theme-quinary), 1);
  }
  .text-code {
    font-family: 'JetBrains Mono', monospace;
    color: rgba(var(--v-theme-quinary), 1);
  }
</style>