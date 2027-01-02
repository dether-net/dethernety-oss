<script setup lang="ts">
  import { ref, computed, watch } from 'vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useControlsStore } from '@/stores/controlsStore'
  import { useFlowStore } from '@/stores/flowStore'
  import { useTechniqueSuggestionsStore } from '@/stores/techniqueSuggestionsStore'
  import type { Countermeasure, CountermeasureAct, MitreKind } from '@dethernety/dt-core'
  import { actsByTechnique, type TechniqueActs } from '@/utils/countermeasureActs'
  import TechniqueActsTab from '@/components/Mitre/TechniquePicker/TechniqueActsTab.vue'
  import TechniqueTab from '@/components/Mitre/TechniquePicker/TechniqueTab.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import { snackbarColor } from '@/utils/snackbarColor'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'

  /**
   * A countermeasure of one's own: what it is, the techniques it acts on, and the MITRE entries it puts in place, each kind
   * picked in its own tab.
   *
   * The pickers work with MITRE ids, the backend's links with the internal ones. Only a selection that changed is looked
   * up in the catalog, so a countermeasure can be saved without its other tabs being opened, or their data being there.
   */

  interface Props {
    showDialog: boolean
    controlId: string
    action: 'create' | 'update'
    countermeasureId: string | null
  }

  const props = defineProps<Props>()
  const showDialog = ref(props.showDialog)
  const countermeasureId = ref(props.countermeasureId)
  const action = ref(props.action)

  const tab = ref('information')
  const controlId = ref(props.controlId)
  const controlsStore = useControlsStore()
  const flowStore = useFlowStore()
  const techniqueStore = useTechniqueSuggestionsStore()
  const form = ref<HTMLFormElement | null>(null)

  const nameRules = [
    (v: string) => !!v || 'Name is required',
    (v: string) => v.length <= 100 || 'Name must be less than 100 characters',
    (v: string) => v.length >= 3 || 'Name must be at least 3 characters',
  ]

  const scoreRules = [
    (v: string | number) =>
      v === '' || v === null || Number.isFinite(Number(v)) || 'Score must be a number',
  ]

  const ACT_TABS: { framework: CountermeasureAct['framework'], kind: 'ATTACK_TECHNIQUE' | 'ATLAS_TECHNIQUE', title: string, icon: string }[] = [
    { framework: 'ATTACK', kind: 'ATTACK_TECHNIQUE', title: 'ATT&CK Techniques', icon: 'mdi-fencing' },
    { framework: 'ATLAS', kind: 'ATLAS_TECHNIQUE', title: 'ATLAS Techniques', icon: 'mdi-robot-outline' },
  ]
  /** The techniques acted on and how, by framework. */
  const acts = ref<Record<CountermeasureAct['framework'], TechniqueActs[]>>({ ATTACK: [], ATLAS: [] })

  type LinkField = 'mitigations' | 'defendedTechniques' | 'mitigationsAtlas'
  const LINK_TABS: { field: LinkField, kind: MitreKind, title: string, icon: string }[] = [
    { field: 'mitigations', kind: 'ATTACK_MITIGATION', title: 'ATT&CK Mitigations', icon: 'mdi-shield-star-outline' },
    { field: 'defendedTechniques', kind: 'DEFEND_TECHNIQUE', title: 'D3FEND Techniques', icon: 'mdi-shield-sun-outline' },
    { field: 'mitigationsAtlas', kind: 'ATLAS_MITIGATION', title: 'ATLAS Mitigations', icon: 'mdi-shield-star-outline' },
  ]
  /** The MITRE ids picked, by the field they are written to. */
  const selected = ref<Record<LinkField, string[]>>({ mitigations: [], defendedTechniques: [], mitigationsAtlas: [] })

  const countermeasure = ref<Countermeasure>({
    name: '',
    description: '',
    type: '',
    category: '',
    score: 0,
    id: '',
    references: '',
    addressedExposures: [],
    tags: [],
    mitigations: [],
    defendedTechniques: [],
    mitigationsAtlas: [],
    actsOn: [],
    control: {
      id: '',
      name: '',
      description: '',
    },
  })

  const emit = defineEmits(['close', 'countermeasure:updated', 'countermeasure:created', 'countermeasure:failed'])

  // Dirty tracking — initialState snapshot captured on load + refreshed after save.
  // Mirrors ControlDialog's pattern. We snapshot the full picker arrays + the
  // information-tab scalar fields so unsaved-changes warnings cover both tabs.
  const initialState = ref<{
    name: string
    description: string
    type: string
    score: number
    selected: Record<LinkField, string[]>
    acts: Record<CountermeasureAct['framework'], TechniqueActs[]>
  }>({
    name: '',
    description: '',
    type: '',
    score: 0,
    selected: { mitigations: [], defendedTechniques: [], mitigationsAtlas: [] },
    acts: { ATTACK: [], ATLAS: [] },
  })

  const setEqual = (a: string[], b: string[]) =>
    a.length === b.length && a.every(x => b.includes(x))

  const linksChanged = (field: LinkField): boolean => !setEqual(selected.value[field], initialState.value.selected[field])
  const flat = (list: TechniqueActs[]): string[] => list.flatMap(({ mitreId, actions }) => actions.map(action => `${mitreId} ${action}`))
  const actsChanged = (framework: CountermeasureAct['framework']): boolean =>
    !setEqual(flat(acts.value[framework]), flat(initialState.value.acts[framework]))

  const isDirty = computed(() =>
    (countermeasure.value.name ?? '') !== initialState.value.name
    || (countermeasure.value.description ?? '') !== initialState.value.description
    || (countermeasure.value.type ?? '') !== initialState.value.type
    || Number(countermeasure.value.score ?? 0) !== initialState.value.score
    || LINK_TABS.some(({ field }) => linksChanged(field))
    || ACT_TABS.some(({ framework }) => actsChanged(framework)),
  )

  const showDiscardChangesDialog = ref(false)

  function snapshotInitialState(): void {
    initialState.value = {
      name: countermeasure.value.name ?? '',
      description: countermeasure.value.description ?? '',
      type: countermeasure.value.type ?? '',
      score: Number(countermeasure.value.score ?? 0),
      selected: { ...selected.value },
      acts: { ...acts.value },
    }
  }

  watch(showDialog, newVal => {
    emit('close', newVal)
  })

  const closeDialog = () => {
    showDialog.value = false
    emit('close')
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

  /** The internal ids of the entries it was read with, by MITRE id: one of them may have left the catalog since. */
  let knownIds = new Map<string, string>()

  const loadCountermeasure = async () => {
    if (countermeasureId.value) {
      const response = await controlsStore.getCountermeasure({ countermeasureId: countermeasureId.value })
      if (response) {
        countermeasure.value = JSON.parse(JSON.stringify(response))
        selected.value = {
          mitigations: (response.mitigations ?? []).map(m => m.attack_id),
          defendedTechniques: (response.defendedTechniques ?? []).map(t => t.d3fendId),
          mitigationsAtlas: (response.mitigationsAtlas ?? []).map(m => m.atlas_id),
        }
        const actsOn = response.actsOn ?? []
        acts.value = {
          ATTACK: actsByTechnique(actsOn.filter(act => act.framework === 'ATTACK')),
          ATLAS: actsByTechnique(actsOn.filter(act => act.framework === 'ATLAS')),
        }
        // MITRE ids do not repeat across the kinds, so one map holds them all.
        knownIds = new Map([
          ...(response.mitigations ?? []).map(m => [m.attack_id, m.id] as const),
          ...(response.defendedTechniques ?? []).map(t => [t.d3fendId, t.id] as const),
          ...(response.mitigationsAtlas ?? []).map(m => [m.atlas_id, m.id] as const),
          ...actsOn.map(act => [act.technique.mitreId, act.technique.id] as const),
        ])
        snapshotInitialState()
      }
    } else {
      // Create flow — snapshot the empty defaults so typing flips isDirty.
      snapshotInitialState()
    }
  }

  watch(countermeasureId, newVal => {
    if (newVal) {
      loadCountermeasure()
    }
  })

  /** The internal ids of the entries picked, by MITRE id; null when one is not in the catalog, which could not be read then. */
  async function internalIdsOf(kind: MitreKind, mitreIds: string[]): Promise<Map<string, string> | null> {
    if (mitreIds.every(mitreId => knownIds.has(mitreId))) return knownIds
    await techniqueStore.hydrateCatalog(kind)
    const ids = new Map([...(techniqueStore.catalog.get(kind) ?? []).map(e => [e.mitreId, e.internalId] as const), ...knownIds])
    return mitreIds.every(mitreId => ids.has(mitreId)) ? ids : null
  }

  const sayNotRead = () => {
    snackBar.value = {
      show: true, color: 'warning',
      message: 'The MITRE data could not be read, so nothing is saved. Please try again in a moment.',
    }
  }

  // Inline snackbar for catalog-not-ready warning.
  const snackBar = ref({ show: false, color: 'warning', message: '' })

  // Re-entrancy guard. The save v-btn used to declare both `type="submit"`
  // and `@click="onSubmit"`, so a single click fired onSubmit twice — the
  // button handler ran, the form's submit event then re-entered. With the
  // dialog's `:persistent` flag the duplicate invocation became more visible
  // because both calls awaited the same mutex and the second one's terminal
  // `.then` ran against state the first had already mutated. We now drop the
  // redundant click handler in the template AND guard re-entry here.
  const isSubmitting = ref(false)

  const onSubmit = async () => {
    if (isSubmitting.value) return
    if (!form.value) return
    const { valid } = await form.value.validate()
    if (!valid) {
      snackBar.value = {
        show: true, color: 'warning',
        message: 'Please fix the highlighted fields before saving.',
      }
      return
    }

    isSubmitting.value = true
    try {
      const changed: Partial<Record<LinkField, Array<{ id: string }>>> = {}
      for (const { field, kind } of LINK_TABS) {
        // One that did not change keeps the entries it was read with.
        if (!linksChanged(field)) continue
        const ids = await internalIdsOf(kind, selected.value[field])
        if (ids === null) return sayNotRead()
        changed[field] = selected.value[field].map(mitreId => ({ id: ids.get(mitreId)! }))
      }
      let actsOn = countermeasure.value.actsOn ?? []
      for (const { framework, kind } of ACT_TABS) {
        if (!actsChanged(framework)) continue
        const picked = acts.value[framework]
        const ids = await internalIdsOf(kind, picked.map(item => item.mitreId))
        if (ids === null) return sayNotRead()
        actsOn = [
          ...actsOn.filter(act => act.framework !== framework),
          ...picked.flatMap(({ mitreId, actions }) =>
            actions.map(action => ({ action, framework, technique: { id: ids.get(mitreId)!, mitreId, name: '' } }))),
        ]
      }
      // A copy, once every one is found: after a save that fails, the links it was read with are still what the next
      // save starts from. Only the ids are written.
      const sent: Countermeasure = { ...countermeasure.value, ...changed, actsOn } as Countermeasure
      if (action.value === 'create') {
        const response = await controlsStore.createCountermeasure({
          controlId: controlId.value,
          countermeasure: sent,
        })
        if (response) {
          snapshotInitialState()
          emit('countermeasure:created')
          showDialog.value = false
        } else {
          snackBar.value = { show: true, color: 'error', message: 'Failed to create countermeasure.' }
          emit('countermeasure:failed')
        }
      } else if (action.value === 'update') {
        const response = await controlsStore.updateCountermeasure({
          countermeasureId: countermeasure.value.id,
          countermeasure: sent,
        })
        if (response) {
          snapshotInitialState()
          emit('countermeasure:updated')
          showDialog.value = false
        } else {
          snackBar.value = { show: true, color: 'error', message: 'Failed to update countermeasure.' }
          emit('countermeasure:failed')
        }
      }
    } catch (err) {
      // Surface previously-silent mutation errors. The dt-core layer rethrows
      // GraphQL / network errors after retry exhaustion; without this catch
      // the .then never fires and the save appears to do nothing.
      console.error('[CounterMeasureDialog] save failed', err)
      snackBar.value = {
        show: true, color: 'error',
        message: err instanceof Error ? err.message : 'Save failed — see console for details.',
      }
      emit('countermeasure:failed')
    } finally {
      isSubmitting.value = false
    }
  }

  const footHint = computed(() => {
    if (!countermeasure.value.name) return 'Give it a name to save it'
    return action.value === 'update' && !isDirty.value ? 'No changes to save' : ''
  })

  // A save that works closes the dialog; one that fails says why and leaves it open.
  const onSaveAndClose = () => {
    showDiscardChangesDialog.value = false
    void onSubmit()
  }

  loadCountermeasure()

  useUnloadWarning(() => showDialog.value && isDirty.value)
</script>

<template>
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <v-dialog
    v-model="showDialog"
    fluid
    width="80vw"
    :persistent="isDirty"
    @click:outside="onAttemptClose"
    @keydown.esc="onAttemptClose"
  >
    <v-form ref="form" @submit.prevent="onSubmit">
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <DialogBanner
          :dirty="isDirty"
          icon="mdi-shield-star-outline"
          :title="action === 'create' ? 'New countermeasure' : `Countermeasure: ${initialState.name || 'Untitled countermeasure'}`"
          @close="onAttemptClose"
        />
        <DialogBody>
          <template #side>
            <v-tabs v-model="tab" color="secondary" direction="vertical">
              <v-tab prepend-icon="mdi-information-outline" text="Information" value="information" />
              <v-tab v-for="act in ACT_TABS" :key="act.framework" :prepend-icon="act.icon" :text="act.title" :value="act.framework" />
              <v-tab v-for="link in LINK_TABS" :key="link.field" :prepend-icon="link.icon" :text="link.title" :value="link.field" />
            </v-tabs>
          </template>
                <v-container class="content-container pa-0" fluid>
                  <v-tabs-window v-model="tab" class="settings-window">
                    <v-tabs-window-item value="information">
                      <v-container>
                        <v-row>
                          <v-col cols="5">
                            <v-text-field v-model="countermeasure.name" label="Name" required :rules="nameRules" />
                          </v-col>
                          <v-col cols="3">
                            <v-text-field
                              :model-value="countermeasure.score"
                              label="Score"
                              required
                              :rules="scoreRules"
                              type="number"
                              @update:model-value="v => countermeasure.score = v === '' || v === null ? 0 : Number(v)"
                            />
                          </v-col>
                          <v-col cols="4">
                            <v-text-field v-model="countermeasure.type" label="Type" required />
                          </v-col>
                        </v-row>
                        <v-row>
                          <v-col cols="12">
                            <v-textarea v-model="countermeasure.description" label="Description" required />
                          </v-col>
                        </v-row>
                      </v-container>
                    </v-tabs-window-item>
                    <v-tabs-window-item v-for="act in ACT_TABS" :key="act.framework" :value="act.framework">
                      <TechniqueActsTab
                        v-model="acts[act.framework]"
                        :description="countermeasure.description"
                        :kind="act.kind"
                        :model-id="flowStore.modelId"
                      />
                    </v-tabs-window-item>
                    <v-tabs-window-item v-for="link in LINK_TABS" :key="link.field" :value="link.field">
                      <TechniqueTab
                        v-model="selected[link.field]"
                        :description="countermeasure.description"
                        :kind="link.kind"
                        :model-id="flowStore.modelId"
                      />
                    </v-tabs-window-item>
                  </v-tabs-window>
                </v-container>
        </DialogBody>
        <DialogFoot
          :hint="footHint"
          :main-disabled="footHint !== ''"
          main-icon="mdi-content-save-outline"
          :main-label="action === 'create' ? 'Create' : 'Save'"
          main-type="submit"
          :saving="isSubmitting"
          @cancel="onAttemptClose"
        />
      </v-card>
    </v-form>
    <UnsavedChangesPrompt
      changes="changes to this countermeasure"
      :save-blocked-reason="countermeasure.name ? undefined : 'It needs a name before it can be saved.'"
      :saving="isSubmitting"
      :show="showDiscardChangesDialog"
      @discard="onDiscardConfirmed"
      @keep-editing="onDiscardCanceled"
      @save-and-close="onSaveAndClose"
    />
  </v-dialog>
  <v-snackbar v-model="snackBar.show" :color="snackbarColor(snackBar.color)" timeout="8000" top>
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style scoped>
  .content-container {
    height: 60vh;
  }
</style>
