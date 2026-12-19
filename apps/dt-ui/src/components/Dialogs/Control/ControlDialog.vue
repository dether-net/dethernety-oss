<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue'
  import { useControlsStore } from '@/stores/controlsStore'
  import { useClassSuggestionsStore } from '@/stores/classSuggestionsStore'
  import { Class, Control, Countermeasure, type DispositionMutationResult } from '@dethernety/dt-core'
  import { unflattenProperties, withClearedAttributes, withoutEmptiedListEntries } from '@/utils/dataFlowUtils'
  import { emitBindingChangeFeedback } from '@/utils/bindingChangeFeedback'
  import { mitreUrl } from '@/utils/mitreUrl'
  import type { UISchemaElement } from '@jsonforms/core'
  import ClassPickerSheet from '@/components/DataFlow/ClassPicker/ClassPickerSheet.vue'
  import DispositionDialog from '@/components/Dialogs/Exposure/DispositionDialog.vue'
  import StaleBadge from '@/components/Disposition/StaleBadge.vue'
  import PendingBadge from '@/components/Disposition/PendingBadge.vue'
  import LifecycleBadge from '@/components/Disposition/LifecycleBadge.vue'
  import UnresolvedReferencesBadge from '@/components/Disposition/UnresolvedReferencesBadge.vue'
  import {
    useFindingDisposition,
    emptyDispositionDialogState,
    dispositionStateFor,
    affirmDialogStateFor,
    type SnackBarState,
  } from '@/composables/useFindingDisposition'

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

  // Shared disposition surface (provenance, kind label, sort, dialog state) —
  // see useFindingDisposition. Same helpers the Exposure tab uses.
  const {
    provenanceInfo,
    isUserAuthored,
    dispositionKindLabel,
    lifecycleStatus,
    isLive,
    affirmReasonFor,
    partitionAndSort,
    rowClass,
    DISPOSE_ICON,
    AFFIRM_ICON,
    ERROR_MESSAGES,
  } = useFindingDisposition()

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
  const showCountermeasureDialog = ref(false)
  const showDeleteCountermeasureDialog = ref(false)
  const countermeasureAction = ref<'create' | 'update'>('create')
  const countermeasureId = ref<string | null>(null)
  const showDefendTechniqueDialog = ref(false)
  const d3fendId = ref('')

  const snackBar = ref<SnackBarState>({ show: false, message: '', color: 'success', action: null })
  const tab = ref('general')

  // Disposition dialog state (shape from useFindingDisposition).
  const dispositionDialog = ref(emptyDispositionDialogState())
  const showMitigationDialog = ref(false)
  const mitigationId = ref('')

  const showFolderSelectDialog = ref(false)

  const lastLoadedAttributes = ref<object>({})
  // The stored keys as loaded, flat. A save clears every one it no longer sends, so an answer the form cannot show
  // (`name[i]` entries stored by another client beside the whole list this dialog writes) does not outlive it.
  const storedAttributeKeys = ref<Record<string, unknown>>({})
  const attributesSchema = ref<object | null>(null)
  const attributesUiSchema = ref<UISchemaElement | null>(null)
  const attributesLoading = ref(false)
  const attributesTemplateWarning = ref(false)

  const itemsPerPage = [
    { value: 5, title: '5' },
    { value: 10, title: '10' },
    { value: 25, title: '25' },
    { value: 50, title: '50' },
    { value: -1, title: '$vuetify.dataFooter.itemsPerPageAll' },
  ]

  const countermeasuresHeaders = [
    { title: 'Name', key: 'name' },
    { title: 'Description', key: 'description' },
    { title: 'Type', key: 'type' },
    { title: 'Mitigations & Techniques', key: 'mitigations' },
    { title: '', key: 'actions' },
  ]

  // Initialize selected class IDs
  const selectedClassIds = ref<string[]>([])

  // Class un-assignment confirm: cache populated on getControl by parallel-
  // fetching getAttributesFromClassRelationship for every assigned class.
  // Used by onClassSelectionChange to gate the prompt — only classes that
  // have stored attributes prompt on un-assign (those are the destructive
  // toggles). Maintained in sync by onAttributesSave.
  const classesWithAttributes = ref<Set<string>>(new Set())
  const showClassRemovalConfirmDialog = ref(false)
  const pendingClassSelection = ref<string[]>([])
  const pendingRemovedClassIds = ref<string[]>([])
  // Bumped on cancel-removal so v-data-table fully re-mounts and reads
  // :model-value cleanly from selectedClassIds (which still reflects the
  // un-clicked selection). Vuetify's table doesn't reliably revert its
  // internal selection from a same-content prop reassign — a re-mount
  // is the surest reset.
  const classTableKey = ref(0)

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
  const showAddSheet = ref(false)
  const boundSearch = ref('')

  const boundHeaders = [
    { title: 'Name',        key: 'name' },
    { title: 'Description', key: 'description' },
    { title: 'Category',    key: 'category' },
    { title: 'Module',      key: 'module.name' },
    { title: '',            key: 'actions', sortable: false, width: '120px' },
  ]

  const boundClasses = computed<BoundClassRow[]>(() =>
    // selectedClassIds is the reactivity trigger; localClassInfo is just a lookup.
    // Order: render in selectedClassIds order so user-added rows append visibly.
    selectedClassIds.value.flatMap(id => {
      const info = localClassInfo.value.get(id)
      return info ? [info] : []
    })
  )

  const filteredBoundClasses = computed<BoundClassRow[]>(() => {
    const q = boundSearch.value.trim().toLowerCase()
    if (!q) return boundClasses.value
    return boundClasses.value.filter(c =>
      c.name.toLowerCase().includes(q)
      || (c.description?.toLowerCase().includes(q) ?? false)
    )
  })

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
    // Sheet renders rows from listResults/matchResults; a sheet-emitted id is
    // guaranteed to be in one of those maps at the moment of commit. If lookup
    // somehow misses (torn store, race), warn and skip rather than render a
    // half-formed row — getControlClassById doesn't return module info, so a
    // fallback fetch can't fully populate the row anyway.
    const matched =
      classStore.matchResults.get(CONTROL_STATE_KEY)?.find(c => c.classId === classId)
      ?? classStore.listResults.get(CONTROL_STATE_KEY)?.items.find(c => c.classId === classId)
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
    // Sheet stays open: parent does NOT flip showAddSheet here. The user closes
    // it via the sheet's Cancel button when done with the multi-pick session.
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

  const onClassSelectionChange = (newSelection: string[]) => {
    const oldSelection = selectedClassIds.value
    const removed = oldSelection.filter(id => !newSelection.includes(id))
    const removedWithAttrs = removed.filter(id => classesWithAttributes.value.has(id))

    if (removedWithAttrs.length === 0) {
      selectedClassIds.value = newSelection
      return
    }

    pendingClassSelection.value = newSelection
    pendingRemovedClassIds.value = removedWithAttrs
    showClassRemovalConfirmDialog.value = true
  }

  const onClassRemovalConfirmed = () => {
    const newClassIds = pendingClassSelection.value
    const removedIds = pendingRemovedClassIds.value
    pendingClassSelection.value = []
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
        selectedClassIds.value = newClassIds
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
        // Restore the table's checkbox to match the unchanged
        // selectedClassIds — re-mount via key bump (same reason as
        // onClassRemovalCanceled).
        classTableKey.value++
      }
    }).catch(() => {
      snackBar.value = { show: true, message: 'Failed to remove class', color: 'error' }
      classTableKey.value++
    })
  }

  const onClassRemovalCanceled = () => {
    // ConfirmDeleteDialog double-fires delete:canceled (once from its
    // showDialog watcher, once from cancelDelete itself) — and ALSO
    // fires it as a side effect of confirm (showDialog flips to false
    // before the explicit confirm emit, tripping the watcher). Guard
    // makes this handler idempotent: only the first invocation does
    // work; subsequent firings short-circuit on the already-false flag.
    if (!showClassRemovalConfirmDialog.value) return
    pendingClassSelection.value = []
    pendingRemovedClassIds.value = []
    showClassRemovalConfirmDialog.value = false
    // Force v-data-table to fully re-mount so the checkbox re-syncs to
    // selectedClassIds (which still reflects the un-clicked state).
    // Reassigning the array with the same content was insufficient —
    // Vuetify's selection logic doesn't reliably revert from a prop
    // change when the content compares equal.
    classTableKey.value++
  }

  const countermeasures = ref<Countermeasure[]>([])
  const fetchCountermeasures = () => {
    controlsStore.getCountermeasuresFromControl({ controlId: props.id }).then(cm => {
      if (cm) {
        countermeasures.value = cm
      }
    })
  }

  // Active first, disposed at bottom. Applied to the RENDERED
  // rows so it doesn't fight the Control parent's source ordering.
  const sortedCountermeasures = computed(() => partitionAndSort(countermeasures.value))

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
              .catch(() => ({ classId, hasAttrs: false }))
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

  const onCountermeasureUpdated = () => {
    fetchCountermeasures()
    snackBar.value = { show: true, message: 'Countermeasure updated', color: 'success' }
    countermeasureId.value = null
    showCountermeasureDialog.value = false
  }

  const onCountermeasureCreated = () => {
    fetchCountermeasures()
    snackBar.value = { show: true, message: 'Countermeasure created', color: 'success' }
    countermeasureId.value = null
    showCountermeasureDialog.value = false
  }

  const onCountermeasureFailed = () => {
    // Keep the countermeasure dialog mounted so the user's input survives a transient
    // save failure. The child (CounterMeasureDialog) shows its own create/update-correct
    // error snackbar, so the parent must not close the dialog or fire a second (wrong-worded) toast.
  }

  const onCountermeasureDelete = () => {
    // Pass the name so dt-core fires the USER-copy-delete
    // companion that flips dispositionStale on any SUPERSEDED countermeasure
    // whose reason references this USER copy.
    const deletedName = countermeasures.value.find(cm => cm.id === countermeasureId.value)?.name
    controlsStore.deleteCountermeasure({ countermeasureId: countermeasureId.value || '', countermeasureName: deletedName })
      .then(ret => {
        if (ret) {
          fetchCountermeasures()
          snackBar.value = { show: true, message: 'Countermeasure deleted', color: 'success' }
        }
      })
      .catch(() => {
        snackBar.value = { show: true, message: 'Failed to delete countermeasure', color: 'error' }
      })
      .finally(() => {
        showDeleteCountermeasureDialog.value = false
        countermeasureId.value = null
      })
  }

  // Dispose / re-affirm a SYSTEM countermeasure.
  const openDisposition = (item: Countermeasure) => {
    dispositionDialog.value = dispositionStateFor(item)
  }

  // One-click affirm a pending countermeasure as "in place". Awaits the mutation and
  // refreshes only on success, so a `success:false` leaves it pending (never a false
  // "in place"). Undo clears back to pending; "Add note…" is the affirm-edit dialog on
  // the now-confirmed row.
  const onAffirmCountermeasure = async (item: Countermeasure) => {
    const result = await controlsStore.disposeCountermeasure({
      countermeasureId: item.id,
      kind: 'AFFIRMED',
      reason: affirmReasonFor('COUNTERMEASURE'),
    })
    if (!result.success) {
      const reason = ERROR_MESSAGES[result.errorCode ?? ''] ?? 'an unexpected error'
      snackBar.value = {
        show: true, color: 'error',
        message: `Couldn't affirm "${item.name}" (${reason}).`,
        action: null,
      }
      return
    }
    fetchCountermeasures()
    snackBar.value = {
      show: true,
      color: 'success',
      message: `Affirmed "${item.name}" as in place.`,
      timeout: 6000,
      action: {
        label: 'Undo',
        handler: async () => {
          const undo = await controlsStore.clearCountermeasureDisposition({ countermeasureId: item.id })
          if (undo.success) {
            fetchCountermeasures()
          } else {
            const reason = ERROR_MESSAGES[undo.errorCode ?? ''] ?? 'an unexpected error'
            snackBar.value = {
              show: true, color: 'error',
              message: `Couldn't undo — "${item.name}" is still affirmed (${reason}).`,
              action: null,
            }
          }
        },
      },
    }
  }

  // Affirm-edit (re-affirm / "Add note…") — opens the dialog locked to AFFIRMED.
  const onAffirmEditCountermeasure = (item: Countermeasure) => {
    dispositionDialog.value = affirmDialogStateFor(item)
  }

  // A stale live row's Review re-affirms via the affirm-edit dialog when confirmed,
  // or the normal dispose dialog when it's a (stale) disposition.
  const onReviewCountermeasure = (item: Countermeasure) => {
    if (lifecycleStatus(item) === 'confirmed') onAffirmEditCountermeasure(item)
    else openDisposition(item)
  }

  const onDispositionSaved = (_result: DispositionMutationResult) => {
    dispositionDialog.value.show = false
    fetchCountermeasures()
  }

  const onDispositionCleared = (_result: DispositionMutationResult) => {
    dispositionDialog.value.show = false
    fetchCountermeasures()
  }

  const onDispositionDialogClose = () => {
    dispositionDialog.value.show = false
  }

  // Supersede a SYSTEM countermeasure — create a USER
  // copy on this Control and dispose the original as SUPERSEDED. Mirrors the
  // exposure-side onSupersede (SettingsExposuresTab) with the partial-failure
  // Retry snackbar.
  const onSupersedeCountermeasure = async (item: Countermeasure) => {
    try {
      const { userCopy, systemDispositionResult } = await controlsStore.supersedeCountermeasure({
        countermeasureId: item.id,
        controlId: props.id,
        countermeasure: item,
      })
      if (!systemDispositionResult.success) {
        const reason = ERROR_MESSAGES[systemDispositionResult.errorCode ?? ''] ?? 'an unexpected error'
        snackBar.value = {
          show: true,
          color: 'warning',
          message: `Your editable copy was created, but marking the original as superseded failed (${reason}).`,
          action: {
            label: 'Retry',
            handler: async () => {
              const retry = await controlsStore.disposeCountermeasure({
                countermeasureId: item.id,
                kind: 'SUPERSEDED',
                reason: `Superseded by user-authored countermeasure '${userCopy.name}'`,
              })
              if (!retry.success) {
                snackBar.value = {
                  show: true, color: 'error',
                  message: "Couldn't mark the original as superseded. You can dispose it manually from the actions column.",
                  action: null,
                }
              } else {
                snackBar.value = {
                  show: true, color: 'success',
                  message: `Marked the original "${item.name}" as superseded.`,
                  action: null,
                }
                fetchCountermeasures()
              }
            },
          },
        }
      } else {
        snackBar.value = {
          show: true, color: 'success',
          message: `Created your editable copy of "${item.name}". Edit it from this list.`,
          action: null,
        }
      }
      fetchCountermeasures()
    } catch (err) {
      snackBar.value = {
        show: true, color: 'error',
        message: `Supersede failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        action: null,
      }
    }
  }

  const showMitigation = (attackId: string) => {
    mitigationId.value = attackId
    showMitigationDialog.value = true
  }

  const showDefendTechnique = (d3fId: string) => {
    d3fendId.value = d3fId
    showDefendTechniqueDialog.value = true
  }

  const showDeleteCountermeasure = (id: string) => {
    countermeasureId.value = id
    showDeleteCountermeasureDialog.value = true
  }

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

  const onAttributesSave = (pending: object) => {
    saveAttributes(pending)
  }

  const onAttributesSaveAndClose = async (pending: object) => {
    const forLoad = classLoadRequest
    const success = await saveAttributes(pending)
    // Closes the form it saved, not one opened since.
    if (success && classLoadRequest === forLoad) showClassControlDialog.value = false
  }

  const showDelete = (id: string) => {
    controlsToDelete.value = id
    showDeleteControlsDialog.value = true
  }

  const showCountermeasure = (id: string | null) => {
    countermeasureAction.value = id ? 'update' : 'create'
    showCountermeasureDialog.value = true
    countermeasureId.value = id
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

  const onSubmit = async () => {
    if (!form.value) return
    const { valid } = await form.value.validate()
    if (!valid) return
    controlsStore.updateControl({
      controlId: control.value?.id || '',
      name: newName.value,
      description: newDescription.value,
      controlClasses: selectedClassIds.value,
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
        initialState.value = {
          name: newName.value,
          description: newDescription.value,
          classIds: [...selectedClassIds.value],
        }
        if (bindingToast) {
          // Binding had real deltas (or returned the identity-short-circuit
          // "No changes to apply." neutral) — surface as the primary toast.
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
  }

  const moveToFolder = (folderId: string) => {
    controlsStore.updateControl({
      controlId: props.id,
      name: newName.value,
      description: newDescription.value,
      controlClasses: selectedClassIds.value,
      folderId,
    }).then(ret => {
      const ok = ret.residualOk && !ret.bindingResult?.errorCode
      if (ok) {
        snackBar.value = { show: true, message: 'Control moved to folder', color: 'success' }
        emits('control:moved', folderId)
      } else {
        snackBar.value = { show: true, message: 'Failed to move control to folder', color: 'error' }
      }
      showFolderSelectDialog.value = false
    })
  }

  // Test seam — expose the countermeasure/attributes lifecycle internals asserted by
  // ControlDialog.test.ts (dialog-open guards, attribute-reset-before-load, the save payload).
  defineExpose({
    onCountermeasureFailed, onCountermeasureCreated, showCountermeasureDialog,
    showClassControl, showClassControlDialog,
    lastLoadedAttributes, storedAttributeKeys, attributesSchema, attributesUiSchema, attributesLoading, attributesTemplateWarning,
    saveAttributes, onAttributesSaveAndClose, initialState,
  })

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
    <v-card
      class="pa-0 ma-0 rounded-lg"
    >
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 text-body-large d-flex flex-row justify-space-between" color="primary" density="compact" variant="plain">
          <div>
            <!-- A control opened from the Browser's search need not be in the store's folder list: then the name it
                 was last saved with. -->
            <v-icon color="tertiary" size="small">mdi-shield-sword-outline</v-icon>
            <span class="ml-2 text-body-large">Control: {{ controlsStore.controls.find(control => control.id === id)?.name ?? initialState.name }}</span>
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
        <v-form ref="form" @submit.prevent="onSubmit">
          <v-card class="model-card border-thin elevation-3 mb-4">
            <v-container class="pa-5 px-10" fluid>
              <!-- Tabs -->
              <v-row>
                <v-tabs v-model="tab" color="secondary">
                  <v-tab prepend-icon="mdi-cog-outline" value="general">General</v-tab>
                  <v-tab prepend-icon="mdi-shield-sword-outline" value="classes">Control Classes</v-tab>
                  <v-tab prepend-icon="mdi-shield-check-outline" value="countermeasures">
                    Countermeasures<StaleBadge :count="countermeasureStaleCount" /><PendingBadge :count="countermeasurePendingCount" />
                  </v-tab>
                </v-tabs>
              </v-row>

              <!-- Tab Contents -->
              <v-row>
                <v-tabs-window v-model="tab" class="model-tab w-100">
                  <!-- General Tab -->
                  <v-tabs-window-item value="general">
                    <v-container fluid>
                      <v-row>
                        <v-text-field v-model="newName" class="pt-6 px-3" label="Name" required :rules="nameRules" />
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

                  <!-- Controls Tab -->
                  <!-- Bound-classes tab — bound-list table + picker-sheet add flow -->
                  <v-tabs-window-item class="pt-1" value="classes">
                    <div class="bound-classes-toolbar d-flex align-center justify-space-between mb-3">
                      <v-text-field
                        v-model="boundSearch"
                        append-inner-icon="mdi-magnify"
                        class="bound-search"
                        density="compact"
                        hide-details
                        label="Search bound classes"
                      />
                      <v-btn
                        class="ml-3"
                        color="secondary"
                        icon="mdi-plus"
                        variant="outlined"
                        size="x-large"
                        @click="showAddSheet = true"
                      />
                    </div>
                    <v-data-table
                      :key="classTableKey"
                      class="control-classes"
                      :headers="boundHeaders"
                      item-key="id"
                      :items="filteredBoundClasses"
                      items-per-page="5"
                      :items-per-page-options="itemsPerPage"
                    >
                      <template #item.actions="{ item }">
                        <v-btn
                          class="mr-2"
                          color="secondary"
                          icon="mdi-tune"
                          variant="plain"
                          @click="showClassControl(item.id)"
                        />
                        <v-btn
                          color="error"
                          icon="mdi-trash-can-outline"
                          variant="plain"
                          @click="onRemoveClass(item.id)"
                        />
                      </template>
                    </v-data-table>
                  </v-tabs-window-item>

                  <!-- Countermeasures Tab -->
                  <v-tabs-window-item value="countermeasures">
                    <v-data-table
                      :headers="countermeasuresHeaders"
                      :items="sortedCountermeasures"
                      :row-props="({ item }) => ({ class: rowClass(item) })"
                    >
                      <template #top>
                        <v-btn
                          class="ma-3"
                          color="secondary"
                          icon="mdi-plus"
                          size="large"
                          variant="outlined"
                          @click="showCountermeasure(null)"
                        />
                      </template>
                      <template #item.name="{ item }">
                        <div class="d-flex flex-column py-1">
                          <div class="d-flex align-center">
                            <v-tooltip
                              v-if="provenanceInfo(item).kind !== 'none'"
                              :text="provenanceInfo(item).tooltip"
                              location="top"
                            >
                              <template #activator="{ props: tooltipProps }">
                                <v-icon
                                  v-bind="tooltipProps"
                                  :color="provenanceInfo(item).iconColor"
                                  size="18"
                                  class="mr-2"
                                  :icon="provenanceInfo(item).iconName"
                                />
                              </template>
                            </v-tooltip>
                            <span>{{ item.name }}</span>
                          </div>
                          <LifecycleBadge :item="item" finding-type="COUNTERMEASURE" />
                        </div>
                      </template>
                      <template #item.mitigations="{ item }">
                        <v-chip
                          v-for="mitigation in item.mitigations"
                          :key="mitigation.id"
                          class="ma-1"
                          color="blue"
                          @click="showMitigation(mitigation.attack_id)"
                        >
                          {{ mitigation.name }} ({{ mitigation.attack_id }})
                        </v-chip>
                        <v-chip
                          v-for="technique in item.defendedTechniques"
                          :key="technique.id"
                          class="ma-1"
                          color="green"
                          @click="showDefendTechnique(technique.d3fendId)"
                        >
                          {{ technique.name }} ({{ technique.d3fendId }})
                        </v-chip>
                        <!-- ATLAS mitigations: shown with a link to atlas.mitre.org; there is no in-app ATLAS detail view. -->
                        <v-chip
                          v-for="mitigation in item.mitigationsAtlas || []"
                          :key="mitigation.id"
                          class="ma-1"
                          :href="mitreUrl(mitigation.atlas_id) ?? undefined"
                          rel="noopener noreferrer"
                          target="_blank"
                          variant="outlined"
                        >
                          {{ mitigation.name }} ({{ mitigation.atlas_id }})
                        </v-chip>
                        <UnresolvedReferencesBadge :references="item.unresolvedReferences" />
                      </template>
                      <template #item.actions="{ item }">
                        <!-- Compact 2-col grid (mirrors the exposures tab): the triage
                             pair leads, then structural. Pending → [Affirm Dispose] /
                             [Supersede]; fewer-action states degrade cleanly. -->
                        <div class="actions-grid">
                          <!-- USER: edit + delete (forked copies are freely editable) -->
                          <template v-if="isUserAuthored(item)">
                            <v-tooltip text="Edit countermeasure" location="top">
                              <template #activator="{ props: tProps }">
                                <v-btn
                                  v-bind="tProps"
                                  aria-label="Edit countermeasure"
                                  icon="mdi-pencil"
                                  variant="plain"
                                  @click="showCountermeasure(item.id)"
                                />
                              </template>
                            </v-tooltip>
                            <v-tooltip text="Delete countermeasure" location="top">
                              <template #activator="{ props: tProps }">
                                <v-btn
                                  v-bind="tProps"
                                  aria-label="Delete countermeasure"
                                  color="error"
                                  icon="mdi-trash-can"
                                  variant="plain"
                                  @click="showDeleteCountermeasure(item.id)"
                                />
                              </template>
                            </v-tooltip>
                          </template>
                          <!-- SYSTEM: lifecycle (leads) then supersede -->
                          <template v-else>
                            <!-- Lifecycle — Review (stale) | Affirm + Dispose (pending) |
                                 Add note (confirmed) | Edit disposition (disposed). -->
                            <v-tooltip
                              v-if="item.dispositionStale"
                              text="Model changed — review and re-affirm this disposition"
                              location="top"
                            >
                              <template #activator="{ props: tProps }">
                                <v-btn
                                  v-bind="tProps"
                                  aria-label="Review and re-affirm disposition"
                                  color="warning"
                                  variant="text"
                                  prepend-icon="mdi-refresh"
                                  @click="onReviewCountermeasure(item)"
                                >Review</v-btn>
                              </template>
                            </v-tooltip>
                            <template v-else-if="lifecycleStatus(item) === 'pending'">
                              <v-tooltip text="Affirm — confirm this countermeasure is in place" location="top">
                                <template #activator="{ props: tProps }">
                                  <v-btn
                                    v-bind="tProps"
                                    aria-label="Affirm countermeasure"
                                    :icon="AFFIRM_ICON"
                                    color="info"
                                    variant="plain"
                                    @click="onAffirmCountermeasure(item)"
                                  />
                                </template>
                              </v-tooltip>
                              <v-tooltip text="Dispose" location="top">
                                <template #activator="{ props: tProps }">
                                  <v-btn
                                    v-bind="tProps"
                                    aria-label="Dispose"
                                    :icon="DISPOSE_ICON"
                                    color="secondary"
                                    variant="plain"
                                    @click="openDisposition(item)"
                                  />
                                </template>
                              </v-tooltip>
                            </template>
                            <v-tooltip
                              v-else-if="lifecycleStatus(item) === 'confirmed'"
                              text="Add a note to this confirmation"
                              location="top"
                            >
                              <template #activator="{ props: tProps }">
                                <v-btn
                                  v-bind="tProps"
                                  aria-label="Add a note to this confirmation"
                                  icon="mdi-note-edit-outline"
                                  color="tertiary"
                                  variant="plain"
                                  @click="onAffirmEditCountermeasure(item)"
                                />
                              </template>
                            </v-tooltip>
                            <v-tooltip
                              v-else
                              :text="`Edit disposition (${dispositionKindLabel(item.dispositionKind)})`"
                              location="top"
                            >
                              <template #activator="{ props: tProps }">
                                <v-btn
                                  v-bind="tProps"
                                  aria-label="Edit disposition"
                                  :icon="DISPOSE_ICON"
                                  color="tertiary"
                                  variant="plain"
                                  @click="openDisposition(item)"
                                />
                              </template>
                            </v-tooltip>
                            <!-- Structural: customise — live rows only. -->
                            <v-tooltip v-if="isLive(item)" text="Customize as an editable copy" location="top">
                              <template #activator="{ props: tProps }">
                                <v-btn
                                  v-bind="tProps"
                                  aria-label="Customize as an editable copy"
                                  color="secondary"
                                  icon="mdi-content-duplicate"
                                  variant="plain"
                                  @click="onSupersedeCountermeasure(item)"
                                />
                              </template>
                            </v-tooltip>
                          </template>
                        </div>
                      </template>
                    </v-data-table>
                  </v-tabs-window-item>
                </v-tabs-window>
              </v-row>
            </v-container>
            <v-card-actions>
              <v-btn
                class="ma-3"
                color="success"
                :disabled="!isDirty"
                icon="mdi-content-save-outline"
                size="x-large"
                type="submit"
                variant="outlined"
              />
              <template v-if="showFileActions">
                <v-btn
                  class="ma-3"
                  color="secondary"
                  icon="mdi-file-move-outline"
                  size="x-large"
                  variant="outlined"
                  @click="showFolderSelectDialog = true"
                />
                <v-btn
                  class="mr-2"
                  color="error"
                  icon="mdi-trash-can-outline"
                  size="x-large"
                  variant="outlined"
                  @click="showDelete(props.id)"
                />
              </template>
            </v-card-actions>
          </v-card>
        </v-form>

        <!-- Snackbar (optional Retry action on supersede partial-failure) -->
        <v-snackbar v-model="snackBar.show" :color="snackBar.color" :timeout="snackBar.timeout ?? (snackBar.action ? -1 : 5000)" top>
          <span>{{ snackBar.message }}</span>
          <template v-if="snackBar.action" #actions>
            <v-btn color="foreground" variant="text" @click="snackBar.action?.handler()">{{ snackBar.action.label }}</v-btn>
          </template>
        </v-snackbar>
        <AttributesDialog
          v-if="showClassControlDialog"
          :attributes-data="lastLoadedAttributes"
          :attributes-loading="attributesLoading"
          :attributes-schema="attributesSchema"
          :attributes-template-warning="attributesTemplateWarning"
          :attributes-ui-schema="attributesUiSchema"
          buffered-mode
          :item-class="currentItemClass"
          :item-id="props.id ?? null"
          :item-name="controlsStore.controls.find(control => control.id === id)?.name ?? (initialState.name || null)"
          :show="showClassControlDialog"
          @attributes:save="onAttributesSave"
          @attributes:save-and-close="onAttributesSaveAndClose"
          @close="showClassControlDialog = false"
        />
        <ClassPickerSheet
          :bound-class-ids="selectedClassIds"
          class-label="CONTROL"
          :current-class-id="null"
          :initial-search="''"
          :model-value="showAddSheet"
          @commit-request="onAddClass"
          @update:model-value="showAddSheet = $event"
        />
        <ConfirmDeleteDialog
          v-if="showDeleteControlsDialog"
          :message="`Are you sure you want to delete this Control: ${control?.name ?? ''}?`"
          :show="showDeleteControlsDialog"
          @delete:canceled="showDeleteControlsDialog = false"
          @delete:confirmed="onControlDelete"
        />
        <AttackMitigationDialog
          v-if="showMitigationDialog"
          :attackId="mitigationId"
          :show="showMitigationDialog"
          @close="showMitigationDialog = false"
        />
        <DefendTechniqueDialog
          v-if="showDefendTechniqueDialog"
          :d3fendId="d3fendId"
          :show="showDefendTechniqueDialog"
          @close="showDefendTechniqueDialog = false"
        />
        <CounterMeasureDialog
          v-if="showCountermeasureDialog"
          :action="countermeasureAction"
          :controlId="props.id"
          :countermeasureId="countermeasureId"
          :showDialog="showCountermeasureDialog"
          @close="showCountermeasureDialog = false"
          @countermeasure:created="onCountermeasureCreated"
          @countermeasure:failed="onCountermeasureFailed"
          @countermeasure:updated="onCountermeasureUpdated"
        />
        <DispositionDialog
          v-if="dispositionDialog.show"
          :show-dialog="dispositionDialog.show"
          finding-type="COUNTERMEASURE"
          :finding-id="dispositionDialog.findingId"
          :finding-name="dispositionDialog.findingName"
          :initial-kind="dispositionDialog.initialKind"
          :initial-reason="dispositionDialog.initialReason"
          :is-stale="dispositionDialog.isStale"
          :lock-kind="dispositionDialog.lockKind"
          :initial-dispositioned-by="dispositionDialog.initialDispositionedBy"
          :initial-dispositioned-at="dispositionDialog.initialDispositionedAt"
          @close="onDispositionDialogClose"
          @saved="onDispositionSaved"
          @cleared="onDispositionCleared"
        />
        <ConfirmDeleteDialog
          v-if="showDeleteCountermeasureDialog"
          :message="`Are you sure you want to delete this Countermeasure: ${countermeasures.find(cm => cm.id === countermeasureId)?.name ?? ''}?`"
          :show="showDeleteCountermeasureDialog"
          @delete:canceled="showDeleteCountermeasureDialog = false"
          @delete:confirmed="onCountermeasureDelete"
        />
        <FolderSelectDialog
          v-if="showFolderSelectDialog"
          :show="showFolderSelectDialog"
          @close="showFolderSelectDialog = false"
          @move="moveToFolder"
        />
        <ConfirmDeleteDialog
          v-if="showDiscardChangesDialog"
          cancel-label="Keep Editing"
          confirm-label="Discard"
          confirmColor="warning"
          confirmIcon="mdi-close-circle-outline"
          icon="mdi-pencil-off-outline"
          message="You have unsaved changes. Are you sure you want to discard them?"
          :show="showDiscardChangesDialog"
          title="Discard unsaved changes?"
          @delete:canceled="onDiscardCanceled"
          @delete:confirmed="onDiscardConfirmed"
        />
        <ConfirmDeleteDialog
          v-if="showClassRemovalConfirmDialog"
          confirmColor="warning"
          confirmIcon="mdi-check-circle-outline"
          icon="mdi-shield-off-outline"
          :message="`Removing the following class${pendingRemovedClassIds.length > 1 ? 'es' : ''} will delete their stored attributes when you save: ${pendingRemovedClassIds.map(id => localClassInfo.get(id)?.name ?? id).join(', ')}. Continue?`"
          :show="showClassRemovalConfirmDialog"
          title="Remove class with stored attributes?"
          @delete:canceled="onClassRemovalCanceled"
          @delete:confirmed="onClassRemovalConfirmed"
        />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .moduleSelector {
    max-width: 300px;
  }

  .model-tab {
    /* Bumped from 380px to absorb the toolbar above the bound-list table
       (search + Add class), which was moved out of the table's #top slot
       in the ControlDialog redesign. Old budget = toolbar-in-slot; new
       budget = toolbar-outside + natural table. */
    height: 460px;
    overflow-y: auto;
  }

  /* .control-classes — no explicit height. The table is paginated at 5
     rows so its natural height is bounded; the .model-tab wrapper above
     handles any overflow without nesting a second scrollbar. */

  /* Yellow left border for stale dispositioned countermeasure
     rows — mirrors the exposure-side .row-stale treatment. */
  :deep(.row-stale) {
    border-left: 4px solid rgb(var(--v-theme-warning));
  }
  /* Row actions as a compact, right-aligned 2-column grid — mirrors the exposures
     tab. Pending → [Affirm Dispose] / [Supersede]; fewer actions degrade cleanly. */
  .actions-grid {
    display: inline-grid;
    grid-template-columns: repeat(2, min-content);
    align-items: center;
    justify-items: center;
    float: right;
  }
</style>
