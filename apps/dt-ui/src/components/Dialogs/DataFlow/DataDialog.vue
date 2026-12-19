<script setup lang="ts">
  import { useFlowStore } from '@/stores/flowStore'
  import { useIssueStore } from '@/stores/issueStore'
  import DataItemHolders from '@/components/Dialogs/DataFlow/DataItemHolders.vue'
  import { computed, onMounted, onUnmounted, ref, shallowRef, watch, nextTick } from 'vue'
  import type { UISchemaElement } from '@jsonforms/core'
  import { flattenProperties, unflattenProperties, withClearedAttributes } from '@/utils/dataFlowUtils'
  import { Exposure, ORIGIN_LEVELS, RECOMMENDED_REGULATORY_FLAGS } from '@dethernety/dt-core'
  import AttributesForm from '@/components/DataFlow/AttributesForm.vue'
  import AttributesDialog from '@/components/DataFlow/AttributesDialog.vue'
  import ClassPicker from '@/components/DataFlow/ClassPicker/ClassPicker.vue'
  import IssueDialog from '@/components/Dialogs/Issues/IssueDialog.vue'
  import SettingsExposuresTab from '@/components/DataFlow/SettingsTabs/SettingsExposuresTab.vue'
  import SettingsControlsTab from '@/components/DataFlow/SettingsTabs/SettingsControlsTab.vue'
  import StaleBadge from '@/components/Disposition/StaleBadge.vue'
  import PendingBadge from '@/components/Disposition/PendingBadge.vue'
  import { useRouter } from 'vue-router'
  import { Class, Control } from '@dethernety/dt-core'
  import { getPageDisplayName } from '@/utils/dataFlowUtils'
  import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
  import { RISK_COPY } from '@/utils/riskRegister/riskCopy'
  import type { RiskSubject } from '@/utils/riskRegister/riskForm'

  interface Props {
    show: boolean
    action: string
    id: string | null
    /** Whoever opened the dialog can show Data holdings: a holder's name in the holders list opens it there. */
    holdingLinks?: boolean
  }

  const flowStore = useFlowStore()
  const issueStore = useIssueStore()

  const name = ref('')
  const description = ref('')
  const dataClass = ref<string | null>(null)

  // Asset-context. sensitivity holds the platform enum token (PUBLIC/INTERNAL/
  // CONFIDENTIAL/RESTRICTED) or null (unclassified); dt-core's update is case-
  // insensitive on the way down. regulatoryFlags is a free-text tag list. Both
  // are seeded on load and always sent on save — dt-core uses REPLACE semantics,
  // so omitting them would clear the platform fields.
  const sensitivity = ref<string | null>(null)
  const regulatoryFlags = ref<string[]>([])
  const sensitivityOptions = [
    { value: 'PUBLIC', title: 'Public', color: 'success' },
    { value: 'INTERNAL', title: 'Internal', color: 'info' },
    { value: 'CONFIDENTIAL', title: 'Confidential', color: 'warning' },
    { value: 'RESTRICTED', title: 'Restricted', color: 'error' },
  ]
  // Suggested regulatory flags (free-text still allowed). Sourced from dt-core's
  // canonical set so the GUI suggestions stay aligned with the dethereal/AI path.
  const regulatoryFlagItems = RECOMMENDED_REGULATORY_FLAGS.map(f => f.flag)

  // Origin (who can write the content) holds the platform DataOrigin token or null (unclassified); the list
  // follows dt-core's ORIGIN_LEVELS, most to least trusted. isCredential is a tri-state: true, false, or null
  // (unknown). Both follow sensitivity: sent only when edited, and a cleared value travels as an explicit null.
  const origin = ref<string | null>(null)
  const isCredential = ref<boolean | null>(null)
  const originText: Record<(typeof ORIGIN_LEVELS)[number], { title: string; subtitle: string; untrusted: boolean }> = {
    authenticated_first_party: { title: 'Authenticated first party', subtitle: "Written only by the operator's own authenticated users or systems", untrusted: false },
    curated_internal: { title: 'Curated internal', subtitle: 'Internal content that passed a review or curation step', untrusted: false },
    agent_relayed: { title: 'Agent relayed', subtitle: 'Produced or forwarded by another agent; at most this trusted', untrusted: false },
    model_generated: { title: 'Model generated', subtitle: 'Written by a model and later read as input; at most this trusted', untrusted: false },
    third_party: { title: 'Third party', subtitle: 'Written by a known external party under an agreement', untrusted: true },
    arbitrary_public: { title: 'Arbitrary public', subtitle: 'Anyone can write it', untrusted: true },
    not_assessed: { title: 'Not assessed', subtitle: 'Answered as not established; treated as untrusted', untrusted: true },
  }
  const originOptions = ORIGIN_LEVELS.map(level => ({ value: level.toUpperCase(), ...originText[level] }))
  const credentialOptions = [
    { value: true, title: 'Yes — a credential' },
    { value: false, title: 'No' },
  ]
  const regulatoryFlagFramework: Record<string, string> = Object.fromEntries(
    RECOMMENDED_REGULATORY_FLAGS.map(f => [f.flag, f.framework])
  )

  // Attributes — buffered model matching SettingsWindow's pattern.
  // lastLoadedAttributes is the backend snapshot; pendingAttributes is the UI buffer that
  // AttributesForm / AttributesDialog bind to; commits flow back into lastLoadedAttributes
  // via saveAttributes. attributesDirty signals the Attributes-tab portion of isDirty.
  const lastLoadedAttributes = ref<object>({})
  // The stored keys as loaded, flat. A save clears every one it no longer sends, so an answer the form cannot show (a
  // whole list stored by another writer beside its `name[i]` keys, or a key the rebuild leaves out) does not outlive it.
  const storedAttributeKeys = ref<Record<string, unknown>>({})
  const pendingAttributes = ref<object>({})
  const attributesDirty = ref(false)
  const attributesSchema = shallowRef<object | null>(null)
  const attributesUiSchema = shallowRef<UISchemaElement | null>(null)
  const attributesLoading = ref(false)
  const attributesTemplateWarning = ref(false)

  const tab = ref('general')
  // `delete-data`: the item's Delete; the host confirms, deletes the item from the model, and closes the dialog.
  const emit = defineEmits(['update:show', 'data-added', 'cancel-data', 'redirect:issue', 'update:snackBar', 'delete-data', 'open-holding'])

  const props = defineProps<Props>()
  const showDialog = ref(props.show)
  const dataId = ref(props.id)
  const action = ref(props.action)
  // The risk the Add risk button raises: on this data item, once it exists.
  const riskSubject = computed<RiskSubject | null>(() =>
    action.value === 'edit' && dataId.value && flowStore.modelId
      ? { kind: 'element', modelId: flowStore.modelId, elementId: dataId.value, elementLabel: name.value || RISK_COPY.untitledDataItem }
      : null,
  )
  const exposures = ref<Exposure[]>([])
  // Per-tab badge counts emitted by the reused <SettingsExposuresTab>.
  const exposureStaleCount = ref(0)
  const exposurePendingCount = ref(0)
  const showAttributesDialog = ref(false)
  const showIssueDialog = ref(false)
  const issueClass = ref<Class | null>(null)
  const issueExposureId = ref('')
  const issueName = ref('')
  const issueDescription = ref('')

  // Dirty tracking — initialState mirrors the persisted (or default-empty) state of the General-tab
  // fields; attributesDirty (declared above) signals the Attributes-tab portion. isDirty drives
  // the close-guard at v-dialog level so the user can't lose edits via Esc / backdrop / X, and
  // gates the Save button enable + Revert button visibility in the toolbar.
  const initialState = ref<{ name: string; description: string; dataClass: string | null; sensitivity: string | null; regulatoryFlags: string[]; origin: string | null; isCredential: boolean | null }>({
    name: '',
    description: '',
    dataClass: null,
    sensitivity: null,
    regulatoryFlags: [],
    origin: null,
    isCredential: null,
  })
  const showDiscardChangesDialog = ref(false)

  // Class-change confirm — pendingClassId holds the picker's new selection while the confirm
  // dialog is open; on commit or discard the new id is applied to dataClass, on cancel the
  // picker re-binds to the unchanged dataClass via :model-value.
  const pendingClassId = ref<string | null>(null)
  const showClassChangeDialog = ref(false)

  // Order-sensitive flag comparison; the combobox preserves insertion order and
  // offers no reordering, so a plain JSON compare is a faithful dirty signal.
  const flagsEqual = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b)

  /**
   * What the user actually changed, as the payload to send.
   *
   * A field that matches `initialState` is not written. That matters beyond tidiness: everything in
   * `initialState` is a snapshot taken when the dialog opened, so writing it back asserts a view of the
   * item that may be minutes old — and for the asset-context pair the writer used to read an absence as
   * a CLEAR, which made sending them the only safe option and reverting somebody else's classification
   * the price of it.
   *
   * A cleared sensitivity travels as an explicit `null` and cleared flags as an empty list, because
   * those are edits rather than absences.
   */
  const generalEdit = () => ({
    ...(name.value !== initialState.value.name && { name: name.value }),
    ...(description.value !== initialState.value.description && { description: description.value }),
    ...(dataClass.value !== initialState.value.dataClass && { classId: dataClass.value }),
    ...(sensitivity.value !== initialState.value.sensitivity && { sensitivity: sensitivity.value }),
    ...(!flagsEqual(regulatoryFlags.value, initialState.value.regulatoryFlags) && {
      regulatoryFlags: [...regulatoryFlags.value],
    }),
    ...(origin.value !== initialState.value.origin && { origin: origin.value }),
    ...(isCredential.value !== initialState.value.isCredential && { isCredential: isCredential.value }),
  })

  const isDirty = computed(() =>
    Object.keys(generalEdit()).length > 0 || attributesDirty.value
  )

  const router = useRouter()


  watch(
    () => props.show,
    newVal => {
      showDialog.value = newVal
    }
  )

  // Attributes management functions (similar to SettingsWindow's buffered model)
  const initializeAttributes = async () => {
    // Set loading state to prevent rendering issues
    attributesLoading.value = true
    attributesSchema.value = null
    attributesUiSchema.value = null
    lastLoadedAttributes.value = {}
    storedAttributeKeys.value = {}
    pendingAttributes.value = {}
    attributesDirty.value = false
    attributesTemplateWarning.value = false

    // Add defensive check - wait a tick to ensure data is stable
    await nextTick()

    if (!dataId.value || !dataClass.value) {
      attributesLoading.value = false
      return
    }

    try {
      // Consume the cached class object — the merged dataClass watcher pre-populates
      // currentItemClass.value synchronously inside its tick, before triggering the
      // 100 ms debounce that invokes this function.
      const cls = currentItemClass.value
      if (cls?.template &&
          typeof cls.template.schema === 'object' &&
          typeof cls.template.uischema === 'object') {
        attributesSchema.value = cls.template.schema
        attributesUiSchema.value = cls.template.uischema as UISchemaElement
      } else {
        console.warn('Invalid or missing schema/uischema in the data class')
        attributesTemplateWarning.value = true
        attributesLoading.value = false
        return
      }

      // Fetch attributes from class relationship
      const rawProperties = await flowStore.getAttributesFromClassRelationship({
        componentId: dataId.value,
        classId: dataClass.value,
      })

      const loaded = unflattenProperties(rawProperties)
      storedAttributeKeys.value = (rawProperties ?? {}) as Record<string, unknown>
      lastLoadedAttributes.value = loaded
      pendingAttributes.value = loaded
      attributesDirty.value = false
    } catch (e) {
      console.error('DataDialog: Failed to fetch attributes data', e)
      attributesTemplateWarning.value = true
    } finally {
      attributesLoading.value = false
    }
  }

  const saveAttributes = async () => {
    if (!dataId.value || !dataClass.value || attributesLoading.value) return
    if (!attributesDirty.value) return

    // The item and class this save is for: the dialog may show another while it runs.
    const forId = dataId.value
    const forClass = dataClass.value
    try {
      // What this save sends. An edit made while it is in flight replaces pendingAttributes, so it stays unsaved.
      const sent = pendingAttributes.value
      // An answer taken back (Not answered) is sent as null, so the server clears it.
      const sentFlat = flattenProperties(sent)
      const flatAttributes = withClearedAttributes({ ...storedAttributeKeys.value, ...flattenProperties(lastLoadedAttributes.value) }, sentFlat)

      // setInstantiationAttributesWithStaleCount returns the
      // number of dispositioned exposures whose `dispositionStale` flipped to
      // true inside the same write transaction. Surface the count to the user
      // when non-zero.
      const result = await flowStore.setInstantiationAttributesWithStaleCount({
        componentId: forId,
        classId: forClass,
        attributes: flatAttributes,
      })
      // A save the server refused keeps the baseline, so a retry sends the same changes (cleared answers included).
      if (!result?.success) {
        emit('update:snackBar', { show: true, message: 'Failed to save attributes', color: 'error' })
        return
      }

      // What was saved becomes the baseline only for the item it was saved to: if the dialog shows another now, that
      // one's own baseline, loaded for it, stays.
      if (dataId.value === forId && dataClass.value === forClass) {
        lastLoadedAttributes.value = sent
        storedAttributeKeys.value = sentFlat
      }
      if (pendingAttributes.value === sent) attributesDirty.value = false
      // Refetch exposures so the row-level stale flags propagate to the
      // exposures table. The staleFlippedCount is the *count*, not the *which*
      // — refetch tells SettingsExposuresTab which rows to mark stale.
      flowStore.getExposures({ elementId: dataId.value }).then(exp => {
        exposures.value = exp
      })

      const staleCount = result?.staleFlippedCount ?? 0
      if (staleCount > 0) {
        emit('update:snackBar', {
          show: true,
          message: `Attributes saved. ${staleCount} disposition${staleCount === 1 ? '' : 's'} now need${staleCount === 1 ? 's' : ''} review.`,
          color: 'warning',
        })
      } else {
        emit('update:snackBar', { show: true, message: 'Attributes saved successfully', color: 'success' })
      }
    } catch (e) {
      console.error('Failed to save attributes', e)
      emit('update:snackBar', { show: true, message: 'Failed to save attributes', color: 'error' })
    }
  }

  const onAttributesChanged = (data: object) => {
    pendingAttributes.value = data
    attributesDirty.value = true
  }

  const revertPending = () => {
    name.value = initialState.value.name
    description.value = initialState.value.description
    dataClass.value = initialState.value.dataClass
    sensitivity.value = initialState.value.sensitivity
    regulatoryFlags.value = [...initialState.value.regulatoryFlags]
    origin.value = initialState.value.origin
    isCredential.value = initialState.value.isCredential
    // Attributes: authoritative re-fetch via the debounced init. If dataClass changed,
    // the watcher coalesces with this call (single initializeAttributes run after 100 ms).
    debouncedInitializeAttributes()
  }

  // Debounced attributes initialization
  let attributesInitTimer: ReturnType<typeof setTimeout> | null = null

  const debouncedInitializeAttributes = () => {
    if (attributesInitTimer) {
      clearTimeout(attributesInitTimer)
    }
    attributesInitTimer = setTimeout(async () => {
      await initializeAttributes()
    }, 100)
  }

  // Reactive reference to store the full class object — consumed by initializeAttributes
  // (template) and currentItemClass-driven children (AttributesForm, AttributesDialog).
  const currentItemClass = ref<any>(null)

  // Single dataClass watcher — fetches the class object once, sets currentItemClass,
  // schema/uischema, and triggers attributes re-init. Previously two watchers + a third
  // getDataClass call inside initializeAttributes fired per class change; now: one call.
  watch(dataClass, async (newDataClass) => {
    if (!newDataClass) {
      currentItemClass.value = null
      attributesSchema.value = null
      attributesUiSchema.value = null
      return
    }
    try {
      const cls = await flowStore.getDataClass({ dataClassId: newDataClass })
      currentItemClass.value = cls
      if (cls) {
        attributesSchema.value = cls.template?.schema ?? null
        attributesUiSchema.value = cls.template?.uischema as UISchemaElement ?? null
        if (dataId.value) {
          debouncedInitializeAttributes()
        }
      }
    } catch (error) {
      console.error('DataDialog: Failed to fetch class object', error)
      currentItemClass.value = null
      attributesSchema.value = null
      attributesUiSchema.value = null
    }
  }, { immediate: true })

  onMounted(async () => {
    await getCurrentDataItem()
  })

  const getCurrentDataItem = async () => {
    if (action.value === 'edit' && dataId.value) {
      const currentDataItem = flowStore.getDataItem({ dataItemId: dataId.value })
      if (currentDataItem) {
        try {
          name.value = currentDataItem.name
          description.value = currentDataItem.description
          dataClass.value = currentDataItem.dataClass?.id ?? null
          sensitivity.value = currentDataItem.sensitivity ?? null
          regulatoryFlags.value = currentDataItem.regulatoryFlags ? [...currentDataItem.regulatoryFlags] : []
          origin.value = currentDataItem.origin ?? null
          isCredential.value = currentDataItem.isCredential ?? null
          // Initialize attributes using our centralized function
          if (dataClass.value) {
            debouncedInitializeAttributes()
          }
          // Snapshot the persisted state so the dirty bit reads false until the user edits.
          // Re-runs after the create→edit transition (line ~424 below) keep this in sync.
          initialState.value = {
            name: currentDataItem.name,
            description: currentDataItem.description,
            dataClass: currentDataItem.dataClass?.id ?? null,
            sensitivity: currentDataItem.sensitivity ?? null,
            regulatoryFlags: currentDataItem.regulatoryFlags ? [...currentDataItem.regulatoryFlags] : [],
            origin: currentDataItem.origin ?? null,
            isCredential: currentDataItem.isCredential ?? null,
          }
        } catch (error) {
          console.error('Failed to get attributes from class relationship', error)
        }
        if (dataId.value) {
          flowStore.getExposures({ elementId: dataId.value }).then(exp => {
            exposures.value = exp
          })
        }
      }
    }
  }

  // The host element passed to the reused <SettingsExposuresTab>. A Data entity
  // surfaces exposures the same way a component does; only `id` (the supersede/create
  // target) and the display name are read. Exposure CRUD + the full disposition /
  // affirmation lifecycle now live in that shared component.
  const dataExposureHost = computed(() =>
    dataId.value ? { id: dataId.value, data: { label: name.value } } : null,
  )

  // Controls. The cached item is the baseline, as an element panel's selection is: the store replaces it with the
  // server's answer after every save, so it holds what this client last loaded. A pick from the picker and a confirmed
  // removal are each saved at once, as the delta from that baseline, so two people's saves compose.
  const cachedControls = computed<Control[]>(() =>
    dataId.value ? (flowStore.getDataItem({ dataItemId: dataId.value })?.controls ?? []) : [],
  )
  const idsOf = (controls: Control[]) => controls.map(c => c.id).filter((id): id is string => Boolean(id))
  const controlIds = computed(() => idsOf(cachedControls.value))
  // The catalogue's entry, which carries the control's classes, where there is one; else what the item carries.
  const controlRows = computed<Control[]>(() =>
    cachedControls.value.map(c => flowStore.controls.find(k => k.id === c.id) ?? c),
  )
  // The table's selection. A removal waits for confirmation, so the selection is reset to the saved list when it is
  // cancelled, and follows the saved list after every save.
  const selectedControlIds = ref<string[]>([])
  watch(controlIds, ids => { selectedControlIds.value = [...ids] }, { immediate: true })
  const showRemoveControlDialog = ref(false)
  const removeControlMessage = ref('')
  // The ids being removed, not the list the table proposed: the cached list can change while the confirmation is open
  // (a pick still saving lands, an element save returns the item), and the removal must apply to the list as it is
  // when it is confirmed.
  const pendingRemovedIds = ref<string[]>([])
  // The confirmation's title: one control is named in the message, several are counted.
  const removeControlTitle = computed(() => (pendingRemovedIds.value.length > 1 ? 'Remove controls' : 'Remove control'))

  // One save of this item at a time. Two in flight can answer out of order, and the older answer, landing last, would
  // put the older list back in the cache, so a re-pick would connect a control already attached: a parallel edge. A
  // pick or an untick made meanwhile is refused and the table put back.
  const itemSaving = () => Boolean(dataId.value) && flowStore.isOperationLoading(`updateDataItem-${dataId.value}`)
  const refuseWhileSaving = () => {
    selectedControlIds.value = [...controlIds.value]
    emit('update:snackBar', {
      show: true,
      message: 'A save of this data entity is still running. Try again when it is done; if it does not finish, reload the page.',
      color: 'warning',
    })
  }

  const saveControls = async (next: string[]) => {
    if (!dataId.value) return
    const success = await flowStore.updateDataItem({
      dataItemId: dataId.value,
      controls: next,
      baselineLinks: { controls: controlIds.value },
    })
    selectedControlIds.value = [...controlIds.value]
    emit('update:snackBar', success
      ? { show: true, message: 'Controls updated', color: 'success' }
      : { show: true, message: 'Failed to update controls', color: 'error' })
  }

  const onAddControls = async (picked: Control[]) => {
    if (itemSaving()) return refuseWhileSaving()
    const have = new Set(controlIds.value)
    const added = [...new Set(idsOf(picked))].filter(id => !have.has(id))
    if (added.length > 0) await saveControls([...have, ...added])
  }

  const onSelectedControlIds = (value: string[]) => {
    if (itemSaving()) return refuseWhileSaving()
    const removed = [...new Set(controlIds.value.filter(id => !value.includes(id)))]
    if (removed.length === 0) return
    pendingRemovedIds.value = removed
    removeControlMessage.value = removed.length === 1
      ? `Remove control '${cachedControls.value.find(c => c.id === removed[0])?.name ?? removed[0]}' from this data entity?`
      : `Remove ${removed.length} controls from this data entity?`
    showRemoveControlDialog.value = true
  }

  const onRemoveControlConfirmed = async () => {
    showRemoveControlDialog.value = false
    const removed = new Set(pendingRemovedIds.value)
    pendingRemovedIds.value = []
    if (itemSaving()) return refuseWhileSaving()
    await saveControls(controlIds.value.filter(id => !removed.has(id)))
  }

  const onRemoveControlCanceled = () => {
    showRemoveControlDialog.value = false
    pendingRemovedIds.value = []
    selectedControlIds.value = [...controlIds.value]
  }

  const onSubmit = async () => {
    if (!name.value || flowStore.selectedItem === null) {
      return
    }
    
    if (action.value === 'edit' && dataId.value) {
      // The same rule as the Controls tab: a save while another of this item is in flight could answer first and be
      // overwritten by the older answer. The edits stay in the form, so Save can be pressed again.
      if (itemSaving()) return refuseWhileSaving()
      try {
        const edit = generalEdit()

        if (Object.keys(edit).length > 0) {
          const success = await flowStore.updateDataItem({
            dataItemId: dataId.value,
            ...edit,
          })
          if (!success) {
            emit('update:snackBar', { show: true, message: 'Failed to update data entity', color: 'error' })
            return
          }
          // Refresh the snapshot so the dirty bit reads clean after a successful save.
          initialState.value = {
            name: name.value,
            description: description.value,
            dataClass: dataClass.value,
            sensitivity: sensitivity.value,
            regulatoryFlags: [...regulatoryFlags.value],
            origin: origin.value,
            isCredential: isCredential.value,
          }
          emit('update:snackBar', { show: true, message: 'Data entity updated successfully', color: 'success' })
        }

        if (attributesDirty.value) {
          await saveAttributes()
        }
      } catch (error) {
        console.error('Failed to update data entity', error)
        emit('update:snackBar', { show: true, message: 'Failed to update data entity', color: 'error' })
      }
    } else if (action.value === 'create') {
      // Create new DataItem first (without attributes)
      try {
        const newDataItem = await flowStore.createDataItem({
          name: name.value,
          description: description.value,
          classId: dataClass.value || null,
          elementId: flowStore.selectedItem.id,
          sensitivity: sensitivity.value,
          regulatoryFlags: regulatoryFlags.value,
          origin: origin.value,
          isCredential: isCredential.value,
          // Remove attributes from here - they're handled separately
        })
        
        if (!newDataItem) {
          emit('update:snackBar', { show: true, message: 'Failed to create data entity', color: 'error' })
          return
        }
        
        // Update local state to switch to edit mode
        dataId.value = newDataItem.id
        action.value = 'edit'
        
        // Update the dataClass if it was set from the created item
        if (newDataItem.dataClass?.id && !dataClass.value) {
          dataClass.value = newDataItem.dataClass.id
        }
        
        emit('update:snackBar', { show: true, message: 'Data entity created successfully - now in edit mode', color: 'success' })
        
        // Refresh the data to ensure we have the latest information
        await getCurrentDataItem()
        
        // Don't emit 'data-added' for create action to keep dialog open
        // The parent will be notified when the dialog is finally closed or when editing is done
      } catch (error) {
        console.error('Failed to create data entity', error)
        emit('update:snackBar', { show: true, message: 'Failed to create data entity', color: 'error' })
      }
    }
  }

  // A close is said to the owner once: a click outside or Esc runs onAttemptClose beside Vuetify's own close, which runs it
  // again through update:model-value. Shown again, the dialog can be closed again.
  let closeSaid = false
  watch(showDialog, open => { if (open) closeSaid = false })
  const onCancel = () => {
    if (closeSaid) return
    closeSaid = true
    // If we switched to edit mode (meaning we created something), notify parent on close
    if (action.value === 'edit' && dataId.value) {
      // eslint-disable-next-line vue/custom-event-name-casing
      emit('data-added')
    } else {
      // eslint-disable-next-line vue/custom-event-name-casing
      emit('cancel-data')
    }
  }

  const onAttemptClose = () => {
    if (isDirty.value) {
      showDiscardChangesDialog.value = true
    } else {
      onCancel()
    }
  }

  // A holder's name in the item's holders list opens the holding in Data holdings, where the opener can show it: the
  // dialog closes first, asking before it drops unsaved changes.
  let pendingHolding: string | null = null
  const sayHolding = () => {
    const holderId = pendingHolding
    pendingHolding = null
    if (!holderId || !dataId.value || closeSaid) return
    closeSaid = true
    emit('open-holding', { itemId: dataId.value, holderId })
  }
  const openHolding = (holderId: string) => {
    pendingHolding = holderId
    if (isDirty.value) showDiscardChangesDialog.value = true
    else sayHolding()
  }

  const onDiscardConfirmed = () => {
    showDiscardChangesDialog.value = false
    if (pendingHolding) sayHolding()
    else onCancel()
  }

  const onDiscardCanceled = () => {
    showDiscardChangesDialog.value = false
    pendingHolding = null
  }

  const onPickerCommitRequest = (payload: { classId: string }) => onClassPickerChange(payload.classId)

  const onClassPickerChange = (newId: string) => {
    if (newId === dataClass.value) return
    // Initial class pick: dataClass was never set, or the entity doesn't exist yet
    // (create mode before save). No existing class to lose, no attribute schema to
    // invalidate — skip the confirm dialog.
    if (!dataClass.value || !dataId.value) {
      dataClass.value = newId
      // Auto-persist when we have an entity to update. In pure create mode (no
      // dataId) the explicit Save creates the entity with the staged class.
      if (dataId.value) onSubmit()
      return
    }
    pendingClassId.value = newId
    showClassChangeDialog.value = true
  }

  const onClassChangeCommit = async () => {
    showClassChangeDialog.value = false
    if (pendingClassId.value) {
      dataClass.value = pendingClassId.value
      pendingClassId.value = null
    }
    // Single save persists the class change plus any pending name/description
    // edits — matches SettingsGeneralTab's behaviour where class picks flow
    // through the same auto-save machinery as every other field.
    if (isDirty.value) await onSubmit()
  }

  const onClassChangeDiscard = async () => {
    showClassChangeDialog.value = false
    // Discard ALL pending edits (not just name/description) before applying the new class —
    // otherwise onSubmit persists the very edits the user discarded: sensitivity/regulatoryFlags
    // leaked, and dirty attributes were written under the NEW class relationship. revertPending
    // restores every general field from initialState and re-initialises attributes.
    revertPending()
    // revertPending's attribute reset is debounced (100 ms); clear the dirty flag synchronously
    // so the immediate onSubmit below skips saveAttributes (which would otherwise flush the
    // discarded pendingAttributes under the new class before the debounced re-init runs).
    attributesDirty.value = false
    if (pendingClassId.value) {
      dataClass.value = pendingClassId.value
      pendingClassId.value = null
    }
    // After discarding pending edits, only the class is dirty — save it.
    if (isDirty.value) await onSubmit()
  }

  const onClassChangeCancel = () => {
    showClassChangeDialog.value = false
    pendingClassId.value = null
    // Picker is bound via :model-value="dataClass" so it auto-restores on next render.
  }

  onUnmounted(() => {
    if (attributesInitTimer) {
      clearTimeout(attributesInitTimer)
    }
  })

  const onAddIssue = (data: {issueClass: Class, id: string, name: string, description: string}) => {
    issueClass.value = data.issueClass
    issueExposureId.value = data.id
    // The selector is the data item's own: data.name is the item's name.
    issueName.value = data.name + ' Issue'
    issueDescription.value =  data.description
    showIssueDialog.value = true
  }

  const onCopyToIssue = (data: {id: string, name: string, description: string}) => {
    // Get current route information dynamically
    const currentRoute = router.currentRoute.value
    const returnTo = {
      name: getPageDisplayName(currentRoute.path),
      path: currentRoute.path,
      query: { ...currentRoute.query },
    }

    issueStore.setIssueDataClipboard({
      name: data.name,
      description: data.description,
      elementIds: [data.id, dataId.value || '', flowStore.selectedItem?.id || '', flowStore.modelId || ''],
      returnTo,
    })
    emit('redirect:issue')
  }

  const onIssueAdded = () => {
    showIssueDialog.value = false
    issueClass.value = null
    issueExposureId.value = ''
  }

  // Delete's own focus, for its host: back on it when the delete's confirm is cancelled or the delete fails.
  const deleteButton = ref<HTMLElement | { $el?: HTMLElement } | null>(null)
  const focusDelete = () => {
    const target = deleteButton.value
    ;(target instanceof HTMLElement ? target : target?.$el)?.focus()
  }

  // `focusDelete` is for the host. The rest is a test seam, the internals the dialog's specs drive: the discard and
  // revert path (which must revert every edited field, not just name and description) and the save itself, since what
  // a save carries is the thing under test and there is no other way to reach it from outside.
  defineExpose({
    focusDelete,
    onClassChangeDiscard, onSubmit, name, description, dataClass,
    sensitivity, regulatoryFlags, origin, isCredential, attributesDirty, pendingClassId, initialState,
    lastLoadedAttributes, storedAttributeKeys, pendingAttributes, saveAttributes, onAttributesChanged,
    tab, selectedControlIds, showRemoveControlDialog, onAddControls, onSelectedControlIds,
    onRemoveControlConfirmed, onRemoveControlCanceled,
  })

</script>

<template>
  <!-- eslint-disable vue/no-lone-template -->
  <!-- On Back, Vuetify stops the navigation while the dialog is on top, and closes it only when clean (it is persistent
       while dirty, so its edits stay). A close of Vuetify's own, by Back as by a click outside or Esc, goes through
       onAttemptClose, so the owner always hears of it. -->
  <v-dialog
    v-model="showDialog"
    max-width="1300px"
    :persistent="isDirty"
    @click:outside="onAttemptClose"
    @keydown.esc="onAttemptClose"
    @update:model-value="(open: boolean) => { if (!open) onAttemptClose() }"
  >
    <v-form @submit.prevent="onSubmit">
      <v-card class="overflow-hidden pa-0 ma-0 rounded-lg">
        <v-card-title class="pa-0">
          <v-sheet class="pa-2 ma-0 text-body-large d-flex flex-row justify-space-between" color="primary" density="compact" variant="plain">
            <div>
              <v-icon color="tertiary" size="small">mdi-vector-polyline</v-icon>
              <span class="ml-2 text-body-large">{{ action === 'create' ? 'Create New Data Entity' : 'Edit Data Entity' }}</span>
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
          <v-container class="pa-0" fluid>
            <v-row class="ma-2" no-gutters>
              <v-col cols="2">
                <v-tabs
                  v-model="tab"
                  background-color="transparent"
                  color="secondary"
                  direction="vertical"
                >
                  <v-tab prepend-icon="mdi-cog-outline" text="General" value="general" />
                  <v-tab prepend-icon="mdi-tune-vertical" text="Attributes" value="attributes" />
                  <!-- A data item that does not exist yet has no controls to edit; the tab appears once it is created. -->
                  <v-tab
                    v-if="action === 'edit' && dataId"
                    prepend-icon="mdi-shield-sword-outline"
                    text="Controls"
                    value="controls"
                  />
                  <v-tab prepend-icon="mdi-bug-outline" value="exposures">
                    Exposures<StaleBadge :count="exposureStaleCount" /><PendingBadge :count="exposurePendingCount" />
                  </v-tab>
                </v-tabs>
              </v-col>
              <v-col cols="10">
                <!-- Who holds the item, read-only, for an item that exists: above the tabs' pane, which scrolls, so no
                     field pushes it out of sight, and on every tab, as a fact of the item. -->
                <div v-if="action === 'edit' && dataId" class="data-holders-top">
                  <DataItemHolders :holding-links="holdingLinks" :item-id="dataId" @open="openHolding" />
                </div>
                <v-tabs-window v-model="tab" class="data-window elevation-3">

                  <v-tabs-window-item value="general">
                    <v-container>
                      <v-row>
                        <v-col cols="7">
                          <v-text-field
                            v-model="name"
                            label="Name"
                            required
                          />
                          <v-textarea
                            v-model="description"
                            label="Description"
                          />
                          <div class="d-flex ga-4 align-start">
                            <v-select
                              v-model="sensitivity"
                              clearable
                              :items="sensitivityOptions"
                              label="Sensitivity"
                              persistent-placeholder
                              placeholder="Unclassified"
                              style="flex: 0 0 38%"
                            >
                              <template #item="{ props: itemProps, internalItem: item }">
                                <v-list-item v-bind="itemProps">
                                  <template #prepend>
                                    <v-icon :color="item.raw.color" size="x-small">mdi-circle</v-icon>
                                  </template>
                                </v-list-item>
                              </template>
                              <template #selection="{ internalItem: item }">
                                <v-icon :color="item.raw.color" class="mr-2" size="x-small">mdi-circle</v-icon>
                                {{ item.title }}
                              </template>
                            </v-select>
                            <v-combobox
                              v-model="regulatoryFlags"
                              chips
                              class="flex-grow-1 regulatory-flags"
                              closable-chips
                              hint="Pick a recommended scope or type your own (e.g. PCI cardholder, PHI)"
                              :items="regulatoryFlagItems"
                              label="Regulatory flags"
                              multiple
                              style="min-width: 0"
                            >
                              <template #chip="{ props: chipProps }">
                                <v-chip v-bind="chipProps" size="small" />
                              </template>
                              <template #item="{ props: itemProps, internalItem: item }">
                                <v-list-item v-bind="itemProps" :subtitle="regulatoryFlagFramework[item.title]" />
                              </template>
                            </v-combobox>
                          </div>
                          <div class="d-flex ga-4 align-start">
                            <v-select
                              v-model="origin"
                              clearable
                              hint="Who can write this content, most to least trusted"
                              :items="originOptions"
                              label="Origin"
                              persistent-placeholder
                              placeholder="Unclassified"
                              style="flex: 0 0 56%"
                            >
                              <template #item="{ props: itemProps, internalItem: item }">
                                <v-list-item v-bind="itemProps" :subtitle="item.raw.subtitle">
                                  <template #append>
                                    <v-chip v-if="item.raw.untrusted" color="warning" size="x-small" variant="tonal">untrusted</v-chip>
                                  </template>
                                </v-list-item>
                              </template>
                            </v-select>
                            <v-select
                              v-model="isCredential"
                              clearable
                              :items="credentialOptions"
                              label="Credential"
                              persistent-placeholder
                              placeholder="Unknown"
                              class="flex-grow-1"
                            />
                          </div>
                        </v-col>
                        <v-col cols="5">
                          <ClassPicker
                            class-label="DATA"
                            :current-class-name="currentItemClass?.name ?? null"
                            :current-class-category="currentItemClass?.category ?? null"
                            :current-class-description="currentItemClass?.description ?? null"
                            :current-class-module-name="currentItemClass?.module?.name ?? null"
                            :element-description="description"
                            :element-name="name"
                            label="Class"
                            :model-id="flowStore.modelId"
                            :model-value="dataClass"
                            @commit-request="onPickerCommitRequest"
                          />
                        </v-col>
                      </v-row>
                    </v-container>
                  </v-tabs-window-item>

                  <v-tabs-window-item value="attributes">
                    <div class="attributes-row">
                      <v-sheet class="pa-4 attributes-form">
                        <AttributesForm
                          :item-id="dataId"
                          :item-class="currentItemClass"
                          :attributes-data="pendingAttributes"
                          :schema="attributesSchema"
                          :uischema="attributesUiSchema"
                          :is-loading="attributesLoading"
                          :template-warning="attributesTemplateWarning"
                          @attributes:changed="onAttributesChanged"
                        />
                      </v-sheet>
                      <!-- The expanded view, as the Exposures tab opens its own: beside the panels, so it can't cover them. -->
                      <div class="attributes-expand pt-3 pr-2">
                        <v-tooltip text="Open expanded view" location="top">
                          <template #activator="{ props: tProps }">
                            <v-btn
                              v-bind="tProps"
                              aria-label="Open expanded view"
                              color="secondary"
                              icon="mdi-window-maximize"
                              variant="text"
                              @click="showAttributesDialog = true"
                            />
                          </template>
                        </v-tooltip>
                      </div>
                    </div>
                  </v-tabs-window-item>

                  <v-tabs-window-item v-if="action === 'edit' && dataId" value="controls">
                    <SettingsControlsTab
                      :controls="controlRows"
                      :selected-control-ids="selectedControlIds"
                      :selected-item="dataExposureHost"
                      @update:addControls="onAddControls"
                      @update:selectedControlIds="onSelectedControlIds"
                    />
                  </v-tabs-window-item>

                  <v-tabs-window-item value="exposures">
                    <!-- Reuse the shared exposures component so a Data entity's
                         exposures get the same disposition / affirmation lifecycle
                         (provenance, affirm, dispose, supersede, lifecycle badge,
                         2×2 actions, pending/stale badges) as component exposures. -->
                    <SettingsExposuresTab
                      :selected-item="dataExposureHost"
                      :exposures="exposures"
                      @updateForm="getCurrentDataItem"
                      @redirect:issue="emit('redirect:issue')"
                      @update:staleCount="exposureStaleCount = $event"
                      @update:pendingCount="exposurePendingCount = $event"
                    />
                  </v-tabs-window-item>
                </v-tabs-window>
              </v-col>
            </v-row>
          </v-container>
        </v-card-text>
        <v-card-actions class="data-dialog-foot pb-5 mx-6 d-flex justify-end">
          <!-- Delete, at the foot's start and apart from Save, for an item that exists: it deletes the item from the
               model, after the host's confirm. -->
          <v-btn
            v-if="action === 'edit' && dataId"
            ref="deleteButton"
            :aria-label="`Delete ${initialState.name || 'Untitled data item'} from the model`"
            class="data-dialog-delete"
            color="error"
            icon
            size="x-large"
            variant="outlined"
            @click="emit('delete-data', dataId)"
          >
            <v-icon icon="mdi-trash-can" />
            <v-tooltip activator="parent" location="top" text="Delete this data item from the model" />
          </v-btn>
          <v-spacer />
          <div class="d-flex align-center">
            <!-- Only for a data item that exists: an issue or a risk links to its id. -->
            <IssueSelector
              v-if="action === 'edit' && dataId"
              :id="dataId"
              :name="name || RISK_COPY.untitledDataItem"
              :description="description"
              size="x-large"
              variant="outlined"
              @add:issue="onAddIssue"
              @copy:issue="onCopyToIssue"
            />
            <AddRiskButton
              v-if="riskSubject"
              class="ml-3"
              look="icon"
              :subject="riskSubject"
            />
            <!-- Apart from the commit buttons after it: the issue and risk controls add to other records. -->
            <v-divider v-if="action === 'edit' && dataId" class="ml-3" vertical />
            <v-btn
              v-if="isDirty"
              class="ml-3"
              color="warning"
              size="x-large"
              variant="text"
              @click="revertPending"
            >
              Revert
            </v-btn>
            <v-btn
              class="ml-3"
              color="secondary"
              :disabled="action === 'edit' && !isDirty"
              icon="mdi-content-save"
              size="x-large"
              type="submit"
              variant="outlined"
            />
          </div>
        </v-card-actions>
      </v-card>
    </v-form>
  </v-dialog>

  <ConfirmDeleteDialog
    v-if="showRemoveControlDialog"
    confirm-color="warning"
    confirm-icon="mdi-link-variant-off"
    icon="mdi-shield-remove-outline"
    :message="removeControlMessage"
    :show="showRemoveControlDialog"
    :title="removeControlTitle"
    @delete:canceled="onRemoveControlCanceled"
    @delete:confirmed="onRemoveControlConfirmed"
  />
  <ConfirmDeleteDialog
    v-if="showDiscardChangesDialog"
    cancel-label="Keep Editing"
    confirm-color="warning"
    confirm-icon="mdi-close-circle-outline"
    confirm-label="Discard"
    icon="mdi-pencil-off-outline"
    message="Discard unsaved changes?"
    :show="showDiscardChangesDialog"
    title="Discard unsaved changes?"
    @delete:canceled="onDiscardCanceled"
    @delete:confirmed="onDiscardConfirmed"
  />
  <ConfirmClassOrModelChangeDialog
    v-if="showClassChangeDialog"
    :has-dirty-edits="isDirty"
    :show="showClassChangeDialog"
    @cancel="onClassChangeCancel"
    @commit-and-change="onClassChangeCommit"
    @discard-and-change="onClassChangeDiscard"
  />
  <AttributesDialog
    v-if="showAttributesDialog"
    :show="showAttributesDialog"
    :item-class="currentItemClass"
    :item-id="dataId ?? null"
    :item-name="name ?? null"
    :attributes-data="pendingAttributes"
    :attributes-schema="attributesSchema"
    :attributes-ui-schema="attributesUiSchema"
    :attributes-loading="attributesLoading"
    :attributes-template-warning="attributesTemplateWarning"
    @attributes:changed="onAttributesChanged"
    @close="showAttributesDialog = false"
    @redirect:issue="emit('redirect:issue')"
  />
  <IssueDialog
    v-if="showIssueDialog"
    :element-ids="[dataId || '', flowStore.selectedItem?.id || '', flowStore.modelId || '', issueExposureId || '']"
    :issue-class="issueClass || undefined"
    :issue-description="issueDescription"
    :issue-name="issueName"
    :show="showIssueDialog"
    @cancel:issue="showIssueDialog = false"
    @issue:added="onIssueAdded"
  />
</template>

<style scoped>
  .data-window {
    height: 260pt;
    overflow-y: auto;
  }

  /* The holders line over the pane, apart from it by a little; with no holder, it takes no room. Its height is capped
     at about three lines and scrolls inside, so many holders never grow the dialog. */
  .data-holders-top {
    max-height: 4rem;
    overflow-y: auto;
  }
  .data-holders-top:not(:empty) {
    margin-bottom: 8px;
  }

  /* The panels and, beside them, the button that opens the expanded view. */
  .attributes-row {
    display: flex;
  }
  .attributes-form {
    flex: 1 1 auto;
    min-width: 0;
    height: 310px !important;
    overflow-y: auto;
  }
  .attributes-expand {
    flex: 0 0 auto;
  }

  .attributes-form :deep(.json-forms) {
    max-height: 270px !important;
    overflow-y: auto;
  }

  .attributes-form :deep(.v-col) {
    max-height: 260px !important;
    overflow-y: auto;
  } 

  .attributes-form :deep(.v-container) {
    max-height: 270px !important;
    overflow-y: hidden;
  }

  /* Regulatory-flags tag input: small chips wrap and grow the field naturally
     (no internal scroll); the taller .data-window absorbs the extra rows. */
  .regulatory-flags :deep(.v-field__input) {
    align-content: flex-start;
    max-height: 73px;
    overflow-y: auto;
  }
</style>
