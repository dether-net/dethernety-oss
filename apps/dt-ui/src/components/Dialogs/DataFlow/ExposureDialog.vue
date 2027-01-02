<script setup lang="ts">
  import { ref, computed, watch } from 'vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useFlowStore } from '@/stores/flowStore'
  import { useTechniqueSuggestionsStore } from '@/stores/techniqueSuggestionsStore'
  import type { Exposure, MitreKind } from '@dethernety/dt-core'
  import TechniqueTab from '@/components/Mitre/TechniquePicker/TechniqueTab.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import { snackbarColor } from '@/utils/snackbarColor'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'

  /**
   * The ATT&CK and the ATLAS techniques that exploit the exposure are each picked in a tab of their own.
   *
   * Dirty tracking mirrors ControlDialog: snapshot initialState on load,
   * compare against current state for isDirty, gate close on confirm.
   *
   * mitreId ↔ internalId conversion: picker stores mitreIds (what the user sees).
   * Backend's `connect.where.node.id` expects the internal graph UUID.
   * - On load, we map exposure.exploitedBy and exploitedByAtlas (each has both ids) → mitreIds.
   * - On save, we map picker mitreIds → internalIds via the
   *   techniqueSuggestionsStore catalog (hydrated by the picker on mount).
   */

  interface Props {
    elementId: string | undefined
    exposureId: string | undefined
    showDialog: boolean
    action: 'create' | 'edit'
  }

  const props = defineProps<Props>()
  const elementId = ref(props.elementId)
  const exposureId = ref(props.exposureId)
  const showDialog = ref(props.showDialog)
  const snackBar = ref({
    show: false,
    color: 'success',
    message: '',
  })
  const emit = defineEmits(['update:showDialog', 'update:elementId', 'update:exposureCreated', 'update:exposureUpdated'])
  const flowStore = useFlowStore()
  const techniqueStore = useTechniqueSuggestionsStore()
  const tab = ref('information')
  const exposure = ref<Exposure>({
    id: '',
    name: '',
    description: '',
    type: '',
    category: '',
    score: 0,
  })

  const selectedTechniqueMitreIds = ref<string[]>([])
  const selectedAtlasMitreIds = ref<string[]>([])

  // Dirty tracking — initialState snapshot captured on load + refreshed after save.
  const initialState = ref<{ name: string; description: string; score: number; techniqueMitreIds: string[]; atlasMitreIds: string[] }>({
    name: '',
    description: '',
    score: 0,
    techniqueMitreIds: [],
    atlasMitreIds: [],
  })

  const setEqual = (a: string[], b: string[]) =>
    a.length === b.length && a.every(x => b.includes(x))

  const atlasChanged = computed(() => !setEqual(selectedAtlasMitreIds.value, initialState.value.atlasMitreIds))
  const isDirty = computed(() =>
    atlasChanged.value ||
    exposure.value.name !== initialState.value.name ||
    (exposure.value.description ?? '') !== initialState.value.description ||
    (exposure.value.score ?? 0) !== initialState.value.score ||
    !setEqual(selectedTechniqueMitreIds.value, initialState.value.techniqueMitreIds),
  )

  const showDiscardChangesDialog = ref(false)

  function mitreIdsToInternalIds(kind: MitreKind, mitreIds: string[]): string[] | null {
    const catalog = techniqueStore.catalog.get(kind) ?? []
    const lookup = new Map(catalog.map(e => [e.mitreId, e.internalId]))
    const out: string[] = []
    for (const m of mitreIds) {
      const internal = lookup.get(m)
      if (!internal) return null
      out.push(internal)
    }
    return out
  }

  watch(showDialog, newVal => {
    emit('update:showDialog', newVal)
  })

  watch(elementId, newVal => {
    emit('update:elementId', newVal)
  })

  const closeDialog = () => {
    emit('update:showDialog', false)
  }

  const onAttemptClose = () => {
    if (isDirty.value) {
      showDiscardChangesDialog.value = true
    } else {
      closeDialog()
    }
  }

  const onDiscardConfirmed = () => {
    showDiscardChangesDialog.value = false
    closeDialog()
  }

  const onDiscardCanceled = () => {
    showDiscardChangesDialog.value = false
  }

  function snapshotInitialState(): void {
    initialState.value = {
      name: exposure.value.name ?? '',
      description: exposure.value.description ?? '',
      score: exposure.value.score ?? 0,
      techniqueMitreIds: [...selectedTechniqueMitreIds.value],
      atlasMitreIds: [...selectedAtlasMitreIds.value],
    }
  }

  const loadExposure = async () => {
    if (exposureId.value) {
      const response = await flowStore.getExposure({ exposureId: exposureId.value })
      exposure.value = response
      selectedTechniqueMitreIds.value = (response.exploitedBy || []).map(t => t.attack_id)
      selectedAtlasMitreIds.value = (response.exploitedByAtlas || []).map(t => t.atlas_id)
      snapshotInitialState()
    }
  }

  watch(exposureId, newVal => {
    if (newVal) {
      loadExposure()
    }
  })

  const writeExposure = async () => {
    if (elementId.value) {
      // Guarantee the ATTACK_TECHNIQUE catalog is hydrated before mapping mitreIds→internalIds.
      // hydrateCatalog is idempotent (early-returns once ready), so this is a cheap no-op after
      // the picker (or a prior save) has hydrated it — and the only thing that makes the map
      // reliable when the user edited an exposure with existing techniques without ever opening
      // the (lazily-mounted) techniques tab. The null-guard below now fires only on a genuine
      // hydration failure, not the "loading forever" case.
      await techniqueStore.hydrateCatalog('ATTACK_TECHNIQUE')
      const attackTechniqueIds = mitreIdsToInternalIds('ATTACK_TECHNIQUE', selectedTechniqueMitreIds.value)
      // Only a changed selection is written, so an exposure can be saved where the ATLAS data is missing.
      let atlasTechniqueIds: string[] | null | undefined
      if (atlasChanged.value) {
        await techniqueStore.hydrateCatalog('ATLAS_TECHNIQUE')
        atlasTechniqueIds = mitreIdsToInternalIds('ATLAS_TECHNIQUE', selectedAtlasMitreIds.value)
      }
      if (attackTechniqueIds === null || atlasTechniqueIds === null) {
        snackBar.value.show = true
        snackBar.value.color = 'warning'
        snackBar.value.message = 'Technique catalog is still loading — please try again in a moment.'
        return
      }
      if (props.action === 'create') {
        const response = await flowStore.createExposure({
          exposure: exposure.value,
          elementId: elementId.value,
          attackTechniqueIds,
          atlasTechniqueIds,
        })
        if (response) {
          snackBar.value.show = true
          snackBar.value.color = 'success'
          snackBar.value.message = 'Exposure created successfully'
          snapshotInitialState()
          emit('update:exposureCreated', response)
          closeDialog()
        } else {
          sayFailed()
        }
      } else if (exposureId.value) {
        const response = await flowStore.updateExposure({
          exposureId: exposureId.value,
          exposure: exposure.value,
          attackTechniqueIds,
          atlasTechniqueIds,
        })
        if (response) {
          snackBar.value.show = true
          snackBar.value.color = 'success'
          snackBar.value.message = 'Exposure updated successfully'
          snapshotInitialState()
          emit('update:exposureUpdated', response)
          closeDialog()
        } else {
          sayFailed()
        }
      }
    }
  }

  const sayFailed = () => {
    snackBar.value.show = true
    snackBar.value.color = 'error'
    snackBar.value.message = props.action === 'create' ? 'Failed to create exposure' : 'Failed to update exposure'
  }

  // One save at a time: a second click while a create runs would add a second exposure.
  const saving = ref(false)
  const saveExposure = async () => {
    if (saving.value) return
    saving.value = true
    try {
      await writeExposure()
    } catch {
      sayFailed()
    } finally {
      saving.value = false
    }
  }

  const footHint = computed(() => {
    if (!exposure.value.name) return 'Give it a name to save it'
    return props.action === 'edit' && !isDirty.value ? 'No changes to save' : ''
  })

  // A save that works closes the dialog; one that fails says why and leaves it open.
  const onSaveAndClose = () => {
    showDiscardChangesDialog.value = false
    void saveExposure()
  }

  if (props.action === 'edit' && exposureId.value) {
    loadExposure()
  } else if (props.action === 'create') {
    // create flow starts with an empty exposure — snapshot the empty state so
    // typing anything flips the dirty bit.
    snapshotInitialState()
  }

  // Test seam — expose the save/dirty internals asserted by ExposureDialog.test.ts
  // (catalog-hydration-before-save, score dirty tracking).
  defineExpose({
    saveExposure, isDirty, exposure, selectedTechniqueMitreIds, selectedAtlasMitreIds, snapshotInitialState, initialState,
  })

  useUnloadWarning(() => showDialog.value && isDirty.value)
</script>

<template>
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <v-dialog
    v-model="showDialog"
    fluid
    width="60vw"
    :persistent="isDirty"
    @click:outside="onAttemptClose"
    @keydown.esc="onAttemptClose"
  >
    <v-form @submit.prevent="saveExposure">
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <DialogBanner
          :dirty="isDirty"
          icon="mdi-bug-outline"
          :title="action === 'create' ? 'New exposure' : `Exposure: ${initialState.name || 'Untitled exposure'}`"
          @close="onAttemptClose"
        />
        <DialogBody>
          <template #side>
            <v-tabs v-model="tab" color="secondary" direction="vertical">
              <v-tab prepend-icon="mdi-information-outline" text="Information" value="information" />
              <v-tab prepend-icon="mdi-fencing" text="ATT&CK Techniques" value="attack-techniques" />
              <v-tab prepend-icon="mdi-robot-outline" text="ATLAS Techniques" value="atlas-techniques" />
            </v-tabs>
          </template>
                    <v-tabs-window v-model="tab" class="settings-window">
                      <v-tabs-window-item value="information">
                        <v-container>
                          <v-row>
                            <v-col cols="6">
                              <v-text-field v-model="exposure.name" label="Name" />
                            </v-col>
                            <v-col cols="6">
                              <v-text-field v-model.number="exposure.score" label="Score" type="number" />
                            </v-col>
                          </v-row>
                          <v-row>
                            <v-col cols="12">
                              <v-textarea v-model="exposure.description" label="Description" />
                            </v-col>
                          </v-row>
                        </v-container>
                      </v-tabs-window-item>
                      <v-tabs-window-item value="attack-techniques">
                        <TechniqueTab v-model="selectedTechniqueMitreIds" :description="exposure.description" kind="ATTACK_TECHNIQUE" :model-id="flowStore.modelId" />
                      </v-tabs-window-item>
                      <v-tabs-window-item value="atlas-techniques">
                        <TechniqueTab v-model="selectedAtlasMitreIds" :description="exposure.description" kind="ATLAS_TECHNIQUE" :model-id="flowStore.modelId" />
                      </v-tabs-window-item>
                    </v-tabs-window>
        </DialogBody>
        <DialogFoot
          :hint="footHint"
          :main-disabled="footHint !== ''"
          main-icon="mdi-content-save-outline"
          :main-label="action === 'create' ? 'Create' : 'Save'"
          main-type="submit"
          :saving="saving"
          @cancel="onAttemptClose"
        />
      </v-card>
    </v-form>
    <UnsavedChangesPrompt
      changes="changes to this exposure"
      :save-blocked-reason="exposure.name ? undefined : 'It needs a name before it can be saved.'"
      :saving="saving"
      :show="showDiscardChangesDialog"
      @discard="onDiscardConfirmed"
      @keep-editing="onDiscardCanceled"
      @save-and-close="onSaveAndClose"
    />
  </v-dialog>
  <v-snackbar
    v-model="snackBar.show"
    :color="snackbarColor(snackBar.color)"
    timeout="8000"
    top
  >
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style scoped>
  .settings-window {
    height: 40vh;
    min-height: 400px;
  }
</style>
