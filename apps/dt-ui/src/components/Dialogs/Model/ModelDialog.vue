<script setup lang="ts">
  import { computed, onMounted, ref, useId, watch } from 'vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { useModelsStore } from '@/stores/modelsStore'
  import { useRouter } from 'vue-router'
  import { Control, Model, ModelScopeLocal, RECOMMENDED_COMPLIANCE_DRIVERS, platformScopeToLocal } from '@dethernety/dt-core'
  import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
  import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import { snackbarColor } from '@/utils/snackbarColor'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import SettingsControlsTab from '@/components/DataFlow/SettingsTabs/SettingsControlsTab.vue'

  // The model's settings: General and Controls. Its data holdings have a view of their own, off the editor's rail.
  interface Props {
    show: boolean
    id: string
    showFileActions: boolean
  }

  interface SnackBar {
    show: boolean
    message: string
    color: string
  }

  const props = defineProps<Props>()
  const titleId = `model-title-${useId()}`
  const showModelDialog = ref(props.show)
  const modelId = ref(props.id)

  const tab = ref<string | unknown>('general')
  const router = useRouter()
  const modelsStore = useModelsStore()
  const issuesStore = useIssuesStore()
  const model = ref<Model | null>(null)
  const emits = defineEmits(['model:saved', 'model:open', 'model:moved', 'model:deleted', 'model:closed'])
  const showFolderSelectDialog = ref(false)
  const deleteModelDialog = ref(false)
  const exportModelDialog = ref(false)
  const snackBar = ref<SnackBar>({ show: false, message: '', color: '' })
  const newName = ref(model.value?.name || '')
  const newDescription = ref(model.value?.description || '')
  const controls = ref<Control[]>([])
  const modelName = ref<string>('')

  // Model names are rendered in fixed-width furniture — the 220px browser tiles
  // and the canvas overlay beside the toggle stack — so an unbounded name
  // degrades layout rather than merely reading long. Enforced in the UI only for
  // now; the platform accepts longer, and names predating this cap (or written
  // through any non-UI path) still render, which is why the canvas title
  // truncates on top of this rather than trusting it.
  const MODEL_NAME_MAX_LENGTH = 80

  // Model-level compliance drivers (e.g. PCI-DSS, SOC2). Free-text [String!] on the
  // platform; seeded on load and round-tripped on save. The other four scope fields
  // (depth, modelingIntent, exclusions, trustAssumptions) are not edited here but must
  // be preserved — DtModel.updateModel uses REPLACE semantics on the whole scope, so
  // buildScope() carries them through unchanged (see saveModel).
  const complianceDrivers = ref<string[]>([])
  const complianceDriverItems = RECOMMENDED_COMPLIANCE_DRIVERS.map(d => d.driver)
  const complianceTierLabel: Record<number, string> = {
    1: 'Full enrichment',
    2: 'Data classification',
    3: 'Declared only',
  }
  const complianceDriverSubtitle: Record<string, string> = Object.fromEntries(
    RECOMMENDED_COMPLIANCE_DRIVERS.map(d => [d.driver, complianceTierLabel[d.tier]])
  )

  // Preserve the four non-edited scope fields and override compliance drivers. The
  // transform boundary lives in dt-core; localScopeToPlatform (inside updateModel) drops
  // empties, so an all-empty scope becomes undefined (no wipe) and a cleared list clears.
  const buildScope = (): ModelScopeLocal => ({
    ...(platformScopeToLocal(model.value ?? {}) ?? {}),
    compliance_drivers: complianceDrivers.value,
  })

  const selectedControlIds = ref<string[]>([])

  // WHAT THIS DIALOG LOADED. A save sends the difference against this, never the whole of it: everything
  // here is a snapshot taken when the dialog opened, and asserting it back would revert whatever anybody
  // else changed in the meantime. It is re-pinned from the server's answer after each successful save,
  // so a second save is a difference against what is stored rather than against what was first seen.
  const seed = ref({
    name: '',
    description: '',
    complianceDrivers: [] as string[],
    controls: [] as string[],
  })

  /** Order carries no meaning in either list — a control selection and a driver list are both sets. */
  const sameMembers = (a: string[], b: string[]) =>
    a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000')

  const changedFields = () => ({
    ...(newName.value !== seed.value.name && { name: newName.value }),
    ...(newDescription.value !== seed.value.description && { description: newDescription.value }),
    ...(!sameMembers(complianceDrivers.value, seed.value.complianceDrivers) && { scope: buildScope() }),
    ...(!sameMembers(selectedControlIds.value, seed.value.controls) && {
      controls: selectedControlIds.value,
      // The control write is a delta against what was there before this edit, so one person attaching a
      // control no longer detaches one somebody else attached since this dialog opened.
      baselineControls: seed.value.controls,
    }),
  })

  const pinSeed = (saved: Model) => {
    // Merge rather than replace: the update response does not carry every field the dialog reads.
    model.value = { ...(model.value ?? {}), ...saved } as Model
    const previous = seed.value
    const answer = {
      name: saved.name ?? '',
      description: saved.description ?? '',
      complianceDrivers: saved.complianceDrivers ?? [],
      controls: saved.controls?.map(control => control.id || '') ?? [],
    }

    // THE FORM MOVES WITH THE SEED. Re-pinning the seed alone leaves a field the user never touched
    // holding this dialog's load-time copy while the seed holds the server's — so the next save reads
    // an untouched field as an edit and asserts the stale value, reverting whoever wrote it. For the
    // control list it is worse than a revert: the baseline moves forward while the list does not, so
    // the delta becomes an explicit disconnect of the control somebody else just attached.
    //
    // A field the user IS editing keeps their edit. The two cases are indistinguishable from here —
    // an edit made before this save and one made while it was in flight look the same — and losing
    // typing is the worse of the two errors. The cost is that a value the platform normalises is not
    // shown back until the dialog is reopened.
    if (newName.value === previous.name) newName.value = answer.name
    if (newDescription.value === previous.description) newDescription.value = answer.description
    if (sameMembers(complianceDrivers.value, previous.complianceDrivers)) {
      complianceDrivers.value = [...answer.complianceDrivers]
    }
    if (sameMembers(selectedControlIds.value, previous.controls)) {
      selectedControlIds.value = [...answer.controls]
      // The rows, not just the ids — the Controls tab renders these objects.
      controls.value = saved.controls ?? []
    }

    seed.value = answer
  }

  /**
   * Write what the user actually changed, and nothing else.
   *
   * `modules` is deliberately absent from every payload this dialog can build: nothing in it can change
   * a model's modules, so sending them could only ever overwrite somebody else's assignment with a
   * load-time copy. The same was true of the folder until a move began naming it explicitly.
   */
  // ONE WRITE AT A TIME. Two saves from this dialog do not serialise and do not join: the mutex and
  // the deduplication key both fold the serialised variables in, and a move carries a folder the other
  // save does not — so they run concurrently, each builds its delta against a seed neither has
  // re-pinned yet, and each emits the same control `connect`. A connect compiles to a bare
  // relationship create, so the second one leaves a parallel SUPPORTS edge that nothing surfaces
  // (the reads collapse it with DISTINCT) and no later save heals.
  //
  // The template disable is the fix; this refusal is the backstop for `moveToFolder`, which is driven
  // by another dialog's event rather than by a button this one can grey out.
  const saving = ref(false)

  const save = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
    if (saving.value) return false
    const edit = { ...changedFields(), ...extra }
    // Nothing to write. Reporting success is not a shortcut — it is what happened.
    if (Object.keys(edit).length === 0) return true
    saving.value = true
    try {
      const saved = await modelsStore.updateModel({ id: model.value?.id || '', ...edit })
      if (saved) pinSeed(saved)
      return Boolean(saved)
    } finally {
      saving.value = false
    }
  }

  // A save the server refuses throws; here it is a failed save like any other, with its reason in the store's `error`.
  const saveModel = async (): Promise<boolean> => {
    const ret = await save().catch(() => false)
    if (ret) {
      controls.value = controls.value.filter(control => selectedControlIds.value.includes(control.id || ''))
      modelName.value = newName.value
    }
    return ret
  }

  // A move carries the folder AND any edit still pending on the form, because that is what pressing
  // Move used to persist and losing a half-typed name to it would be a new defect, not a fix. With a
  // clean form it is one relationship operation and nothing else.
  const moveToFolder = async (folderId: string) => {
    try {
      emits('model:moved', (await save({ folderId })) ? folderId : null)
    } catch {
      emits('model:moved', null)
    }
  }

  onMounted(() => {
    modelsStore.getModel({ modelId: modelId.value }).then(modelData => {
      model.value = modelData
      modelName.value = model.value?.name || ''
      newName.value = model.value?.name || ''
      newDescription.value = model.value?.description || ''
      selectedControlIds.value = model.value?.controls?.map(control => control.id || '') || []
      controls.value = model.value?.controls || []
      complianceDrivers.value = model.value?.complianceDrivers ?? []
      seed.value = {
        name: newName.value,
        description: newDescription.value,
        complianceDrivers: [...complianceDrivers.value],
        controls: [...selectedControlIds.value],
      }
    })
  })

  const onSubmit = async () => {
    const success = await saveModel()
    if (success) emits('model:saved', true, undefined)
    else reportFailedSave()
  }

  const reportFailedSave = () => emits('model:saved', false, modelsStore.error)

  const onDeleteModel = () => {
    modelsStore.deleteModel({ modelId: modelId.value }).then(ret => {
      if (ret) {
        // Its issues went with it: a list already read still holds them.
        if (issuesStore.listState !== 'idle') void issuesStore.refresh()
        emits('model:deleted', true)
      } else {
        emits('model:deleted', false)
      }
    }, () => emits('model:deleted', false))
    deleteModelDialog.value = false
  }

  const exportModel = async () => {
    const success = await saveModel()
    if (success) {
      exportModelDialog.value = true
    } else {
      reportFailedSave()
    }
  }

  const openModel = async (id: string) => {
    const success = await saveModel()
    if (success) {
      router.push({ path: '/dataflow', query: { id } })
    } else {
      reportFailedSave()
    }
  }

  // Saved at once, with any other edit still pending. A control unticked before stays unticked, unless it is chosen again.
  const onAddControls = (added: Control[]) => {
    const newControls = added.filter(control => !controls.value.some(c => c.id === control.id))
    controls.value = [...controls.value, ...newControls]
    selectedControlIds.value = [...new Set([...selectedControlIds.value, ...added.map(control => control.id || '')])]
    saveModel().then(success => {
      if (success) emits('model:saved', true)
      else reportFailedSave()
    })
  }

  watch(
    () => props.show,
    newVal => {
      showModelDialog.value = newVal
    }
  )

  // The ways out, each at once: the parent closes the dialog.
  let closing = false
  const close = () => {
    if (closing) return
    closing = true
    emits('model:closed')
  }

  // Unsaved edits are asked about first.
  const isDirty = computed(() => model.value !== null && Object.keys(changedFields()).length > 0)
  const askUnsaved = ref(false)
  const attemptClose = () => {
    if (isDirty.value) askUnsaved.value = true
    else close()
  }
  const onModelValue = (open: boolean) => {
    if (!open) attemptClose()
  }
  const discard = () => {
    askUnsaved.value = false
    close()
  }
  const saveAndClose = async () => {
    askUnsaved.value = false
    if (await saveModel()) {
      emits('model:saved', true, undefined)
      close()
    } else {
      reportFailedSave()
    }
  }
  const revert = () => {
    newName.value = seed.value.name
    newDescription.value = seed.value.description
    complianceDrivers.value = [...seed.value.complianceDrivers]
    selectedControlIds.value = [...seed.value.controls]
    controls.value = model.value?.controls ?? []
  }

  useUnloadWarning(() => showModelDialog.value && isDirty.value)
</script>

<template>
  <!-- eslint-disable vue/attribute-hyphenation -->
  <v-dialog
    :aria-labelledby="titleId"
    attach="body"
    class="pa-0 ma-0"
    max-width="1100px"
    :model-value="showModelDialog"
    :persistent="isDirty"
    @click:outside="attemptClose"
    @keydown.esc="attemptClose"
    @update:model-value="onModelValue"
  >
    <v-form @submit.prevent="onSubmit">
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <DialogBanner
          :dirty="isDirty"
          icon="mdi-vector-polyline"
          :title="`Model: ${modelName}`"
          :title-id="titleId"
          @close="attemptClose"
        >
          <!-- What is done with the model as a whole, from the Browser and Home. Export and Open write unsaved edits
               first, and say so. -->
          <template v-if="showFileActions" #actions>
            <v-btn
              class="model-open"
              color="foreground"
              :disabled="saving"
              prepend-icon="mdi-vector-polyline-edit"
              size="small"
              variant="text"
              @click="modelId && openModel(modelId)"
            >{{ isDirty ? 'Save and open' : 'Open' }}</v-btn>
            <v-btn
              class="model-export"
              color="foreground"
              :disabled="saving"
              prepend-icon="mdi-download-outline"
              size="small"
              variant="text"
              @click="exportModel"
            >{{ isDirty ? 'Save and export' : 'Export' }}</v-btn>
            <v-btn
              class="model-move mr-2"
              color="foreground"
              :disabled="saving"
              prepend-icon="mdi-file-move-outline"
              size="small"
              variant="text"
              @click="showFolderSelectDialog = true"
            >Move</v-btn>
          </template>
        </DialogBanner>
        <DialogBody>
          <template #side>
            <v-tabs v-model="tab" color="secondary" direction="vertical">
              <v-tab prepend-icon="mdi-cog-outline" value="general">General</v-tab>
              <v-tab prepend-icon="mdi-shield-sword-outline" value="controls">Controls</v-tab>
            </v-tabs>
          </template>
                <v-tabs-window v-model="tab" class="model-tab w-100">
                  <!-- General Tab -->
                  <v-tabs-window-item class="model-general-item" value="general">
                    <v-container class="pa-2" fluid>
                      <v-row density="compact">
                        <v-col cols="12">
                          <v-text-field
                            v-model="newName"
                            counter
                            label="Name"
                            :maxlength="MODEL_NAME_MAX_LENGTH"
                          />
                        </v-col>
                      </v-row>
                      <v-row density="compact">
                        <v-col cols="12">
                          <v-textarea v-model="newDescription" label="Description" rows="6" />
                        </v-col>
                      </v-row>
                      <v-row density="compact">
                        <v-col cols="12">
                          <v-combobox
                            v-model="complianceDrivers"
                            chips
                            closable-chips
                            hint="Pick a recommended framework or type your own (e.g. PCI-DSS, SOC2)"
                            :items="complianceDriverItems"
                            label="Compliance drivers"
                            multiple
                          >
                            <template #chip="{ props: chipProps }">
                              <v-chip v-bind="chipProps" size="small" />
                            </template>
                            <template #item="{ props: itemProps, internalItem: item }">
                              <v-list-item v-bind="itemProps" :subtitle="complianceDriverSubtitle[item.title]" />
                            </template>
                          </v-combobox>
                        </v-col>
                      </v-row>
                    </v-container>
                  </v-tabs-window-item>

                  <!-- Controls Tab -->
                  <v-tabs-window-item value="controls">
                    <SettingsControlsTab
                      class="model-controls"
                      :controls="controls"
                      :selectedControlIds="selectedControlIds"
                      :selectedItem="{ id: modelId }"
                      @update:addControls="onAddControls"
                      @update:selectedControlIds="ids => { selectedControlIds = ids }"
                    />
                  </v-tabs-window-item>
                </v-tabs-window>
        </DialogBody>
        <!-- Every control that can start a write is disabled while one is in flight. Two overlapping saves from this
             dialog neither serialise nor join, and each would emit the same control connect — leaving a parallel edge
             nothing surfaces. -->
        <DialogFoot
          :hint="isDirty ? '' : 'No changes to save'"
          :main-disabled="!isDirty"
          main-icon="mdi-content-save-outline"
          main-type="submit"
          :saving="saving"
          @cancel="attemptClose"
        >
          <template #start>
            <template v-if="showFileActions">
              <v-btn
                class="model-delete"
                color="error"
                :disabled="saving"
                prepend-icon="mdi-trash-can-outline"
                variant="text"
                @click="deleteModelDialog = true"
              >Delete</v-btn>
            </template>
            <AddIssueButton
              v-if="modelId"
              :subject="{ finding: null, element: { id: modelId, name: modelName }, modelId, place: 'model' }"
            />
            <AddRiskButton v-if="modelId" :subject="{ kind: 'model', modelId, modelName: modelName || undefined }" />
          </template>
          <template #end>
            <v-btn v-if="isDirty" color="secondary" :disabled="saving" prepend-icon="mdi-undo" variant="text" @click="revert">Revert</v-btn>
          </template>
        </DialogFoot>

        <UnsavedChangesPrompt
          changes="changes to this model"
          :saving="saving"
          :show="askUnsaved"
          @discard="discard"
          @keep-editing="askUnsaved = false"
          @save-and-close="saveAndClose"
        />

        <ConfirmDeleteModelDialog
          v-if="deleteModelDialog"
          :model-id="modelId"
          :model-name="model?.name || ''"
          :show="deleteModelDialog"
          @delete:canceled="deleteModelDialog = false"
          @delete:confirmed="onDeleteModel"
        />

        <ExportModelDialog
          v-if="exportModelDialog"
          :modelId="modelId || ''"
          :show="exportModelDialog"
          @update:show="exportModelDialog = false"
        />

        <FolderSelectDialog
          v-if="showFolderSelectDialog"
          :item-id="modelId || ''"
          :item-name="modelName"
          kind="model"
          :moving="saving"
          :saves-edits="isDirty"
          :show="showFolderSelectDialog"
          @close="showFolderSelectDialog = false"
          @move="moveToFolder"
        />

        <v-snackbar v-model="snackBar.show" :color="snackbarColor(snackBar.color)" timeout="8000" top>
          {{ snackBar.message }}
        </v-snackbar>
      </v-card>
    </v-form>
  </v-dialog>

</template>

<style scoped>
.model-tab {
  height: 400px;
  overflow-y: auto;
}
/* The Controls tab fills it, and scrolls its own rows. */
.model-controls {
  --settings-tab-height: 400px;
}
</style>
