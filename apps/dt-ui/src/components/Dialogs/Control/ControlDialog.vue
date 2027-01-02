<script setup lang="ts">
  import { computed, nextTick, onMounted, ref, watch } from 'vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useControlsStore } from '@/stores/controlsStore'
  import { useClassSuggestionsStore } from '@/stores/classSuggestionsStore'
  import type { Class, Control, Countermeasure } from '@dethernety/dt-core'
  import { unflattenProperties, withClearedAttributes, withoutEmptiedListEntries } from '@/utils/dataFlowUtils'
  import { emitBindingChangeFeedback } from '@/utils/bindingChangeFeedback'
  import type { UISchemaElement } from '@jsonforms/core'
  import ClassChooserDialog from '@/components/DataFlow/ClassPicker/ClassChooserDialog.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import { snackbarColor } from '@/utils/snackbarColor'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import StaleBadge from '@/components/Disposition/StaleBadge.vue'
  import PendingBadge from '@/components/Disposition/PendingBadge.vue'
  import ClassesTab from '@/components/Dialogs/Control/ClassesTab.vue'
  import CountermeasuresTab from '@/components/Dialogs/Control/CountermeasuresTab.vue'
  import { lifecycleStatus, type SnackBarState } from '@/composables/useFindingDisposition'

  interface Props {
    show: boolean
    id: string
    showFileActions: boolean
  }

  const props = defineProps<Props>()
  const showControlDialog = ref(props.show)
  const id = ref(props.id)

  watch(
    () => props.show,
    newVal => {
      showControlDialog.value = newVal
    }
  )
  const emits = defineEmits(['control:deleted', 'control:moved', 'control:closed', 'control:saved'])

  const controlsStore = useControlsStore()

  const showClassControlDialog = ref(false)
  const selectedClassId = ref('')
  const currentItemClass = ref<Class | null>(null)
  const newName = ref('')
  const newDescription = ref('')
  const control = ref<Control | null>(null)
  const controlsToDelete = ref('')
  const form = ref<HTMLFormElement | null>(null)

  const nameRules = [
    (v: string) => !!v || 'Name is required',
    (v: string) => v.length <= 100 || 'Name must be less than 100 characters',
    (v: string) => v.length >= 3 || 'Name must be at least 3 characters',
  ]
  const showDeleteControlsDialog = ref(false)

  const snackBar = ref<Pick<SnackBarState, 'show' | 'message' | 'color'>>({ show: false, message: '', color: 'success' })
  const tab = ref('general')

  const showFolderSelectDialog = ref(false)

  const lastLoadedAttributes = ref<object>({})
  // The stored keys as loaded, flat. A save clears every one it no longer sends, so an answer the form cannot show
  // (`name[i]` entries stored by another client beside the whole list this dialog writes) does not outlive it.
  const storedAttributeKeys = ref<Record<string, unknown>>({})
  const attributesSchema = ref<object | null>(null)
  const attributesUiSchema = ref<UISchemaElement | null>(null)
  const attributesLoading = ref(false)
  const attributesTemplateWarning = ref(false)

  // Initialize selected class IDs
  const selectedClassIds = ref<string[]>([])

  // Class un-assignment confirm: cache populated on getControl by parallel-
  // fetching getAttributesFromClassRelationship for every assigned class.
  // Used by onClassSelectionChange to gate the prompt — only classes that
  // have stored attributes prompt on un-assign (those are the destructive
  // toggles). Maintained in sync by onAttributesSave.
  const classesWithAttributes = ref<Set<string>>(new Set())
  const showClassRemovalConfirmDialog = ref(false)
  const pendingRemovedClassIds = ref<string[]>([])
  const classesTab = ref<{ focusName: (id: string) => void, focusRemove: (id: string) => void } | null>(null)

  // --- Bound-list rendering ---
  // selectedClassIds (declared above) holds the WORKING DRAFT of bound class
  // ids. localClassInfo is the row-info lookup for the bound table — seeded
  // from control.controlClasses on load (server-resolved shape), augmented
  // on each picker commit (read from classSuggestionsStore).
  //
  // Why a separate map: control.value is loaded once by getControl and is
  // NOT refreshed after updateControl; selectedClassIds drives isDirty and
  // the un-assign-confirm machinery. Joining the two via a computed gives
  // an optimistic render that reflects edits before the server round-trip.

  const classStore = useClassSuggestionsStore()
  const CONTROL_STATE_KEY = 'CONTROL:_'  // classLabel:componentType key shape; CONTROL has no componentType

  interface BoundClassRow {
    id: string
    name: string
    description: string | null
    category: string | null
    module: { name: string }
  }

  const localClassInfo = ref<Map<string, BoundClassRow>>(new Map())
  const addingClasses = ref(false)

  const boundClasses = computed<BoundClassRow[]>(() =>
    // selectedClassIds is the reactivity trigger; localClassInfo is just a lookup.
    // Order: render in selectedClassIds order so user-added rows append visibly.
    selectedClassIds.value.flatMap(id => {
      const info = localClassInfo.value.get(id)
      return info ? [info] : []
    })
  )

  function seedLocalClassInfoFromControl(): void {
    for (const c of control.value?.controlClasses ?? []) {
      localClassInfo.value.set(c.id, {
        id: c.id,
        name: c.name ?? '',
        description: c.description ?? null,
        category: c.category ?? null,
        module: { name: c.module?.name ?? '' },
      })
    }
  }

  function onAddClass({ classId }: { classId: string }): void {
    if (selectedClassIds.value.includes(classId)) return  // no-op for double-pick
    // The dialog's rows come from listResults; an id it emits is in there at the
    // moment of commit. If lookup
    // somehow misses (torn store, race), warn and skip rather than render a
    // half-formed row — getControlClassById doesn't return module info, so a
    // fallback fetch can't fully populate the row anyway.
    const matched = classStore.listResults.get(CONTROL_STATE_KEY)?.items.find(c => c.classId === classId)
    if (!matched) {
      console.warn('[ControlDialog] onAddClass: classId not in suggestions store', classId)
      snackBar.value = {
        show: true,
        message: 'Failed to add class — please retry from the picker.',
        color: 'error',
      }
      return
    }
    localClassInfo.value.set(classId, {
      id: classId,
      name: matched.className,
      description: matched.classDescription ?? null,
      category: matched.classCategory ?? null,
      module: { name: matched.moduleName },
    })
    // selectedClassIds mutation is the reactivity trigger for boundClasses.
    // Replace (don't mutate) so v-data-table notices.
    selectedClassIds.value = [...selectedClassIds.value, classId]
    // The dialog stays open for the next one, until the user is done.
  }

  function onRemoveClass(classId: string): void {
    // Delegate to the existing un-assign-with-attributes confirm machinery.
    // It gates on classesWithAttributes and prompts when stored attrs would
    // be destroyed. localClassInfo is intentionally NOT pruned — cheap to
    // keep, and re-adding the same class short-circuits the store lookup.
    onClassSelectionChange(selectedClassIds.value.filter(id => id !== classId))
  }

  // Dirty tracking — initialState snapshot captured on getControl resolve and
  // refreshed on every successful save. Attributes deliberately excluded:
  // they're persisted via their own onAttributesChanged flow, so they're
  // "always clean" from the General/Classes buffer's perspective.
  const initialState = ref<{ name: string; description: string; classIds: string[] }>({
    name: '',
    description: '',
    classIds: [],
  })

  const setEqual = (a: string[], b: string[]) =>
    a.length === b.length && a.every(x => b.includes(x))

  const isDirty = computed(() =>
    newName.value !== initialState.value.name ||
    newDescription.value !== initialState.value.description ||
    !setEqual(selectedClassIds.value, initialState.value.classIds)
  )

  const showDiscardChangesDialog = ref(false)

  const onAttemptClose = () => {
    if (isDirty.value) {
      showDiscardChangesDialog.value = true
    } else {
      emits('control:closed')
    }
  }

  const onDiscardConfirmed = () => {
    showDiscardChangesDialog.value = false
    emits('control:closed')
  }

  const onDiscardCanceled = () => {
    showDiscardChangesDialog.value = false
  }

  /** Back to where the removal was asked for: the dialog that adds classes, or the class's button in the tab. */
  const classChooser = ref<InstanceType<typeof ClassChooserDialog> | null>(null)
  const focusKept = (id: string) => {
    if (addingClasses.value) classChooser.value?.focusSearch()
    else classesTab.value?.focusRemove(id)
  }

  const onClassSelectionChange = (newSelection: string[]) => {
    const oldSelection = selectedClassIds.value
    const removed = oldSelection.filter(id => !newSelection.includes(id))
    const removedWithAttrs = removed.filter(id => classesWithAttributes.value.has(id))

    if (removedWithAttrs.length === 0) {
      selectedClassIds.value = newSelection
      return
    }

    pendingRemovedClassIds.value = removedWithAttrs
    showClassRemovalConfirmDialog.value = true
  }

  const onClassRemovalConfirmed = () => {
    const removedIds = pendingRemovedClassIds.value
    // The saved classes without the removed one: other changes to the list, not saved yet, wait for Save.
    const newClassIds = initialState.value.classIds.filter(id => !removedIds.includes(id))
    pendingRemovedClassIds.value = []
    showClassRemovalConfirmDialog.value = false

    // Commit the un-assignment immediately. Use the persisted name /
    // description from initialState so this commits ONLY the class
    // change — any pending name / description edits stay dirty for the
    // user's main Save click.
    controlsStore.updateControl({
      controlId: control.value?.id || '',
      name: initialState.value.name,
      description: initialState.value.description,
      controlClasses: newClassIds,
      folderId: control.value?.folder?.id || undefined,
    }).then(ret => {
      const ok = ret.residualOk && !ret.bindingResult?.errorCode
      if (ok) {
        selectedClassIds.value = selectedClassIds.value.filter(id => !removedIds.includes(id))
        removedIds.forEach(id => classesWithAttributes.value.delete(id))
        initialState.value = {
          name: initialState.value.name,
          description: initialState.value.description,
          classIds: [...newClassIds],
        }
        snackBar.value = { show: true, message: 'Class removed', color: 'success' }
        fetchCountermeasures()
      } else {
        snackBar.value = { show: true, message: 'Failed to remove class', color: 'error' }
        focusKept(removedIds[0])
      }
    }).catch(() => {
      snackBar.value = { show: true, message: 'Failed to remove class', color: 'error' }
      focusKept(removedIds[0])
    })
  }

  const onClassRemovalCanceled = async () => {
    // ConfirmDeleteDialog double-fires delete:canceled (once from its
    // showDialog watcher, once from cancelDelete itself) — and ALSO
    // fires it as a side effect of confirm (showDialog flips to false
    // before the explicit confirm emit, tripping the watcher). Guard
    // makes this handler idempotent: only the first invocation does
    // work; subsequent firings short-circuit on the already-false flag.
    if (!showClassRemovalConfirmDialog.value) return
    const [kept] = pendingRemovedClassIds.value
    pendingRemovedClassIds.value = []
    showClassRemovalConfirmDialog.value = false
    await nextTick()
    focusKept(kept)
  }

  const countermeasures = ref<Countermeasure[]>([])
  const countermeasuresFailed = ref(false)
  const fetchCountermeasures = () => {
    controlsStore.getCountermeasuresFromControl({ controlId: props.id }).then(cm => {
      if (cm) {
        countermeasures.value = cm
      }
      countermeasuresFailed.value = !cm
    }).catch(() => {
      countermeasuresFailed.value = true
    })
  }

  // Stale count surfaced as the Countermeasures v-tab badge.
  const countermeasureStaleCount = computed(
    () => countermeasures.value.filter(cm => cm.dispositionStale === true).length,
  )

  // Pending (unreviewed) backlog count for the per-tab PendingBadge.
  const countermeasurePendingCount = computed(
    () => countermeasures.value.filter(cm => lifecycleStatus(cm) === 'pending').length,
  )

  const getControl = async () => {
    controlsStore.getControl({ controlId: props.id }).then(async controlData => {
      control.value = controlData
      newName.value = control.value?.name || ''
      newDescription.value = control.value?.description || ''
      selectedClassIds.value = control.value?.controlClasses?.map(cls => cls.id) || []
      seedLocalClassInfoFromControl()
      initialState.value = {
        name: newName.value,
        description: newDescription.value,
        classIds: [...selectedClassIds.value],
      }
      const classIds = control.value?.controlClasses?.map(cls => cls.id) || []
      if (classIds.length > 0) {
        // Until a class is read, and when its read fails, it counts as one with answers: removing it asks first.
        classesWithAttributes.value = new Set(classIds)
        // N+1: one `getAttributesFromClassRelationship` call per bound class.
        // Tolerable at typical control sizes (≤10 classes); revisit with a
        // batched resolver if a control's bound-list grows large enough to
        // produce visible load latency.
        const results = await Promise.all(
          classIds.map(classId =>
            controlsStore.getAttributesFromClassRelationship({
              classId,
              componentId: props.id,
            })
              .then(attrs => ({ classId, hasAttrs: Object.keys(attrs ?? {}).length > 0 }))
              .catch(() => ({ classId, hasAttrs: true }))
          )
        )
        classesWithAttributes.value = new Set(
          results.filter(r => r.hasAttrs).map(r => r.classId)
        )
      }
    })
  }

  onMounted(() => {
    controlsStore.fetchMitreAttackMitigations()
    controlsStore.fetchMitreDefendTactics()
    getControl()
    fetchCountermeasures()
  })

  // Each class load counts; a slower, earlier load that returns after a later one changes nothing.
  let classLoadRequest = 0
  // Per class, the last save still in flight, resolving with the baseline it leaves; the class's saves settle in order.
  // A class reopened meanwhile reads its answers only once it has settled, so the read cannot be served before a save
  // commits and bring back the answers it replaced.
  const savesInFlight = new Map<string, Promise<Record<string, unknown>>>()

  const showClassControl = async (classId: string) => {
    const request = ++classLoadRequest
    // Reset before load so a prior class's attributes/schema can't bleed into the new class's form.
    attributesLoading.value = true
    lastLoadedAttributes.value = {}
    storedAttributeKeys.value = {}
    attributesSchema.value = null
    attributesUiSchema.value = null
    attributesTemplateWarning.value = false
    try {
      selectedClassId.value = classId
      const loadedClass = await controlsStore.getClass({ classId })
      if (request !== classLoadRequest) return
      currentItemClass.value = loadedClass
      if (
        currentItemClass.value?.template &&
        typeof currentItemClass.value.template.schema === 'object' &&
        typeof currentItemClass.value.template.uischema === 'object'
      ) {
        attributesSchema.value = currentItemClass.value.template.schema
        attributesUiSchema.value = currentItemClass.value.template.uischema as UISchemaElement
        // AWAIT (was a fire-and-forget .then) so the dialog opens with the new class's data,
        // which the buffered-mode child then snapshots on mount — no stale bleed.
        await savesInFlight.get(classId)
        if (request !== classLoadRequest) return
        const attributes = await controlsStore.getAttributesFromClassRelationship({
          classId: classId,
          componentId: props.id,
        })
        if (request !== classLoadRequest) return
        if (attributes) {
          storedAttributeKeys.value = attributes as Record<string, unknown>
          lastLoadedAttributes.value = unflattenProperties(attributes)
        }
      } else {
        // No class or invalid/missing template — surface a warning, keep refs cleared (no stale schema).
        attributesTemplateWarning.value = true
      }
    } catch (error) {
      if (request !== classLoadRequest) return
      console.error('Error loading class control:', error)
      // Surface a warning instead of opening a silent blank form on a load failure.
      attributesTemplateWarning.value = true
    } finally {
      // Always show the dialog, even if there was an error loading the class (the latest load's, only).
      if (request === classLoadRequest) {
        attributesLoading.value = false
        showClassControlDialog.value = true
      }
    }
  }

  const saveAttributes = (pending: object): Promise<boolean> => {
    // A list row the user emptied is dropped rather than sent as null, which the server refuses.
    const attributes = withoutEmptiedListEntries(pending as Record<string, unknown>)
    // The control and class this save is for, and the load it was made from: by the time it returns, another class may
    // be shown, or this one reopened and read again.
    const forClass = selectedClassId.value
    const forComponent = props.id
    const forLoad = classLoadRequest
    // The form stays dirty until a save returns, so a second save of the class can start before the first settles. It
    // is sent once the first has settled, and clears from the baseline that one left, so a key only the first wrote and
    // the second no longer has is cleared.
    const earlier = savesInFlight.get(forClass)
      ?? Promise.resolve({ ...storedAttributeKeys.value, ...(lastLoadedAttributes.value as Record<string, unknown>) })
    const sent = earlier.then(async (baseline) => {
      try {
        const ok = await controlsStore.setInstantiationAttributes({
          classId: forClass,
          componentId: forComponent,
          // An answer taken back (Not answered) is sent as null, so the server clears it, and so is every other stored
          // key the save does not send. The map stays in its top-level shape, as the control library stores it: a list
          // is one value, replaced whole.
          attributes: withClearedAttributes(baseline, attributes),
        })
        return { ok, left: ok ? { ...attributes } : baseline }
      } catch {
        return { ok: false, left: baseline }
      }
    })
    const left = sent.then(({ left }) => left)
    savesInFlight.set(forClass, left)
    left.finally(() => {
      if (savesInFlight.get(forClass) === left) savesInFlight.delete(forClass)
    })
    return sent.then(({ ok }) => {
      if (ok) {
        // Adopted only if no load started since: a later load has reset the form and reads the answers itself.
        if (classLoadRequest === forLoad) {
          lastLoadedAttributes.value = attributes
          storedAttributeKeys.value = { ...attributes }
        }
        if (Object.keys(attributes).length > 0) {
          classesWithAttributes.value.add(forClass)
        } else {
          classesWithAttributes.value.delete(forClass)
        }
        snackBar.value = { show: true, message: 'Attributes saved', color: 'success' }
        fetchCountermeasures()
        return true
      }
      snackBar.value = { show: true, message: 'Failed to save attributes', color: 'error' }
      return false
    }).catch(() => {
      snackBar.value = { show: true, message: 'Failed to save attributes', color: 'error' }
      return false
    })
  }

  // The attributes dialog has no activator: when it closes, focus goes back to the class's name.
  watch(showClassControlDialog, async open => {
    if (open) return
    await nextTick()
    classesTab.value?.focusName(selectedClassId.value)
  })

  /** The attributes dialog's saves still running, for its Save button. */
  const attributesSaves = ref(0)
  const onAttributesSave = async (pending: object): Promise<boolean> => {
    attributesSaves.value += 1
    try {
      return await saveAttributes(pending)
    } finally {
      attributesSaves.value -= 1
    }
  }

  const onAttributesSaveAndClose = async (pending: object) => {
    const forLoad = classLoadRequest
    const success = await onAttributesSave(pending)
    // Closes the form it saved, not one opened since.
    if (success && classLoadRequest === forLoad) showClassControlDialog.value = false
  }

  const showDelete = (id: string) => {
    controlsToDelete.value = id
    showDeleteControlsDialog.value = true
  }

  const onControlDelete = () => {
    controlsStore.deleteControl({ controlId: props.id }).then(ret => {
      if (ret) {
        emits('control:deleted', true)
      } else {
        emits('control:deleted', false)
      }
    })
    showDeleteControlsDialog.value = false
  }

  const saving = ref(false)
  const onSubmit = async () => {
    if (!form.value) return
    const { valid } = await form.value.validate()
    if (saving.value) return
    if (!valid) {
      // The field may be on a tab that is not open.
      tab.value = 'general'
      snackBar.value = { show: true, message: 'Please fix the highlighted fields before saving.', color: 'warning' }
      return
    }
    saving.value = true
    // What this save sends: an edit made while it runs stays unsaved.
    const sent = { name: newName.value, description: newDescription.value, classIds: [...selectedClassIds.value] }
    await controlsStore.updateControl({
      controlId: control.value?.id || '',
      name: sent.name,
      description: sent.description,
      controlClasses: sent.classIds,
      folderId: control.value?.folder?.id || undefined,
    }).then(ret => {
      const bindingFailed = ret.bindingResult?.errorCode != null
      if (bindingFailed) {
        const toast = emitBindingChangeFeedback(ret.bindingResult, { kind: 'countermeasures' })
        snackBar.value = toast
          ? { show: true, message: toast.message, color: toast.color }
          : { show: true, message: 'Failed to update control', color: 'error' }
        emits('control:saved', false)
        return
      }

      const bindingToast = emitBindingChangeFeedback(ret.bindingResult, { kind: 'countermeasures' })
      if (ret.residualOk) {
        initialState.value = sent
        if (bindingToast?.kind === 'delta') {
          // What the changed classes did to the countermeasures. Unchanged classes say nothing: the name or the
          // description was saved.
          snackBar.value = { show: true, message: bindingToast.message, color: bindingToast.color }
        } else {
          snackBar.value = { show: true, message: 'Control updated', color: 'success' }
        }
        emits('control:saved', true)
        fetchCountermeasures()
      } else {
        // Partial-failure (binding applied, residual save failed). Surface
        // both outcomes atomically via a single composite warning toast —
        // a single-`snackBar`-ref setTimeout pattern would overwrite the
        // binding receipt before the user could see it. Branch on the
        // structural `kind` discriminator rather than substring-matching
        // the rendered copy so the logic survives copy or locale changes.
        initialState.value = { ...initialState.value, classIds: sent.classIds }
        const bindingFragment = bindingToast && bindingToast.kind === 'delta'
          ? `${bindingToast.message} `
          : ''
        snackBar.value = {
          show: true,
          message: `${bindingFragment}Could not save name / description — try saving again.`,
          color: 'warning',
        }
        emits('control:saved', false)
      }
    }).catch(() => {
      snackBar.value = { show: true, message: 'Failed to update control', color: 'error' }
      emits('control:saved', false)
    })
    saving.value = false
  }
  // Closes only once everything is saved; a save that fails says why and leaves the dialog open.
  const onSaveAndClose = async () => {
    showDiscardChangesDialog.value = false
    await onSubmit()
    if (!isDirty.value) emits('control:closed')
  }

  const moving = ref(false)
  const moveToFolder = (folderId: string) => {
    moving.value = true
    controlsStore.updateControl({
      controlId: props.id,
      name: newName.value,
      description: newDescription.value,
      controlClasses: selectedClassIds.value,
      folderId,
    }).then(ret => {
      const ok = ret.residualOk && !ret.bindingResult?.errorCode
      if (ok) {
        showFolderSelectDialog.value = false
        snackBar.value = { show: true, message: 'Control moved to folder', color: 'success' }
        emits('control:moved', folderId)
      } else {
        snackBar.value = { show: true, message: 'Failed to move control to folder', color: 'error' }
      }
    }).catch(() => {
      snackBar.value = { show: true, message: 'Failed to move control to folder', color: 'error' }
    }).finally(() => {
      // A failed move leaves the dialog open, to try again.
      moving.value = false
    })
  }

  // Test seam — expose the attributes lifecycle internals asserted by ControlDialog.test.ts
  // (dialog-open guards, attribute-reset-before-load, the save payload).
  defineExpose({
    showClassControl, showClassControlDialog,
    lastLoadedAttributes, storedAttributeKeys, attributesSchema, attributesUiSchema, attributesLoading, attributesTemplateWarning,
    saveAttributes, onAttributesSaveAndClose, initialState,
  })

  useUnloadWarning(() => showControlDialog.value && isDirty.value)
</script>

<template>
  <!-- eslint-disable vue/no-lone-template -->
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <!-- eslint-disable vue/attribute-hyphenation -->
  <v-dialog
    v-model="showControlDialog"
    class="pa-0 ma-0"
    max-width="75vw"
    :persistent="isDirty"
    @click:outside="onAttemptClose"
    @keydown.esc="onAttemptClose"
  >
    <v-form ref="form" @submit.prevent="onSubmit">
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <!-- A control opened from the Browser's search need not be in the store's folder list: then the name it was last
             saved with. -->
        <DialogBanner
          :dirty="isDirty"
          icon="mdi-shield-sword-outline"
          :title="`Control: ${controlsStore.controls.find(control => control.id === id)?.name ?? initialState.name}`"
          @close="onAttemptClose"
        >
          <template v-if="showFileActions" #actions>
            <v-btn
              class="mr-2"
              color="foreground"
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
              <v-tab prepend-icon="mdi-shape-outline" value="classes">Classes</v-tab>
              <v-tab prepend-icon="mdi-shield-check-outline" value="countermeasures">
                Countermeasures<StaleBadge :count="countermeasureStaleCount" /><PendingBadge :count="countermeasurePendingCount" />
              </v-tab>
            </v-tabs>
          </template>
                <v-tabs-window v-model="tab" class="model-tab w-100">
                  <!-- General Tab -->
                  <v-tabs-window-item value="general">
                    <v-container class="pa-2" fluid>
                      <v-row>
                        <v-col cols="12">
                          <v-text-field v-model="newName" label="Name" required :rules="nameRules" />
                        </v-col>
                      </v-row>
                      <v-row>
                        <!-- <v-col cols="5">
                          <v-text-field label="Version" />
                          <v-text-field label="Status" />
                        </v-col> -->
                        <v-col cols="12">
                          <v-textarea v-model="newDescription" label="Description" rows="6" />
                        </v-col>
                      </v-row>
                    </v-container>
                  </v-tabs-window-item>

                  <!-- Classes Tab -->
                  <v-tabs-window-item value="classes">
                    <ClassesTab
                      ref="classesTab"
                      :classes="boundClasses"
                      :saved-ids="initialState.classIds"
                      @add="addingClasses = true"
                      @open="showClassControl"
                      @remove="onRemoveClass"
                    />
                  </v-tabs-window-item>

                  <!-- Countermeasures Tab. Eager: it stays while another tab is shown, so the Undo in its message still
                       reads the list again. -->
                  <v-tabs-window-item eager value="countermeasures">
                    <CountermeasuresTab
                      :control-id="props.id"
                      :control-name="controlsStore.controls.find(control => control.id === id)?.name ?? initialState.name"
                      :countermeasures="countermeasures"
                      :failed="countermeasuresFailed"
                      @changed="fetchCountermeasures"
                    />
                  </v-tabs-window-item>
                </v-tabs-window>
        </DialogBody>
        <DialogFoot
          :hint="isDirty ? '' : 'No changes to save'"
          :main-disabled="!isDirty"
          main-icon="mdi-content-save-outline"
          main-type="submit"
          :saving="saving"
          @cancel="onAttemptClose"
        >
          <template v-if="showFileActions" #start>
            <v-btn color="error" prepend-icon="mdi-trash-can-outline" variant="text" @click="showDelete(props.id)">Delete</v-btn>
          </template>
        </DialogFoot>

        <v-snackbar v-model="snackBar.show" :color="snackbarColor(snackBar.color)" :timeout="8000" top>
          <span>{{ snackBar.message }}</span>
        </v-snackbar>
        <AttributesDialog
          v-if="showClassControlDialog"
          :attributes-data="lastLoadedAttributes"
          :attributes-loading="attributesLoading"
          :attributes-schema="attributesSchema"
          :attributes-template-warning="attributesTemplateWarning"
          :attributes-ui-schema="attributesUiSchema"
          :item-class="currentItemClass"
          :item-id="props.id ?? null"
          :item-name="controlsStore.controls.find(control => control.id === id)?.name ?? (initialState.name || null)"
          :saving="attributesSaves > 0"
          :show="showClassControlDialog"
          @attributes:save="onAttributesSave"
          @attributes:save-and-close="onAttributesSaveAndClose"
          @close="showClassControlDialog = false"
        />
        <ClassChooserDialog
          v-if="addingClasses"
          ref="classChooser"
          :added-ids="selectedClassIds"
          class-label="CONTROL"
          multiple
          :title="newName ? `Add classes: ${newName}` : 'Add classes'"
          @close="addingClasses = false"
          @commit-request="onAddClass"
          @remove-request="onRemoveClass"
        />
        <ConfirmDeleteDialog
          v-if="showDeleteControlsDialog"
          :message="`Delete ${control?.name || 'this control'}? This cannot be undone.`"
          :show="showDeleteControlsDialog"
          title="Delete control"
          @delete:canceled="showDeleteControlsDialog = false"
          @delete:confirmed="onControlDelete"
        />
        <FolderSelectDialog
          v-if="showFolderSelectDialog"
          :item-id="id"
          :item-name="initialState.name"
          kind="control"
          :moving="moving"
          :saves-edits="isDirty"
          :show="showFolderSelectDialog"
          @close="showFolderSelectDialog = false"
          @move="moveToFolder"
        />
        <UnsavedChangesPrompt
          changes="changes to this control"
          :show="showDiscardChangesDialog"
          @discard="onDiscardConfirmed"
          @keep-editing="onDiscardCanceled"
          @save-and-close="onSaveAndClose"
        />
        <ConfirmDeleteDialog
          v-if="showClassRemovalConfirmDialog"
          confirmIcon="mdi-trash-can-outline"
          confirmLabel="Remove"
          icon="mdi-shield-off-outline"
          :message="`Remove ${pendingRemovedClassIds.map(id => localClassInfo.get(id)?.name ?? id).join(', ')}? This happens at once, without Save, and deletes any answers stored for the class${pendingRemovedClassIds.length > 1 ? 'es' : ''}. It cannot be undone.`"
          :show="showClassRemovalConfirmDialog"
          title="Remove class"
          @delete:canceled="onClassRemovalCanceled"
          @delete:confirmed="onClassRemovalConfirmed"
        />
      </v-card>
    </v-form>
  </v-dialog>
</template>

<style scoped>
  /* The Classes and Countermeasures tabs are laid out to this height, and scroll their own rows. */
  .model-tab {
    height: 460px;
    overflow-y: auto;
  }
</style>
