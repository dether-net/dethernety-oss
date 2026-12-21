<script setup lang="ts">
  import { useFlowStore } from '@/stores/flowStore'
  import { useIssueStore } from '@/stores/issueStore'
  import DataItemHolders from '@/components/Dialogs/DataFlow/DataItemHolders.vue'
  import { computed, onMounted, onUnmounted, ref, shallowRef, useId, watch, nextTick } from 'vue'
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
  import { SECRECY_PERIOD_FACT, SECRET_UNTIL_FACT, type SecrecyPeriod } from '@dethernety/dt-core/protection-facts'
  import { factGuideLayers, type GuideEntry } from '@/utils/guide'
  import { NO_CLASS } from '@/utils/notAssessed'
  import FactGuideMenu from '@/components/DataFlow/FactGuideMenu.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
  import { RISK_COPY } from '@/utils/riskRegister/riskCopy'
  import type { RiskSubject } from '@/utils/riskRegister/riskForm'

  interface Props {
    show: boolean
    action: string
    id: string | null
    /** Whoever opened the dialog can show Data holdings: a holder's name in the holders list opens it there. */
    holdingLinks?: boolean
    /** The tab to open on, when not General: a link may ask for the item's Exposures. Read once, as the dialog opens. */
    initialTab?: 'exposures'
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

  // How long the content must stay secret: a period or a last year, one or the other, each cleared by setting the other.
  // Written apart from the item's other fields (`setDataProtectionFacts`), after them.
  const secrecyPeriod = ref<SecrecyPeriod | null>(null)
  const secretUntilText = ref('')
  const secrecyOptions = SECRECY_PERIOD_FACT.values.map(({ value, title }) => ({ value, title }))
  const factsRefusal = ref<string | null>(null)
  const factsRefusalId = `data-facts-refusal-${useId()}`
  // Each secrecy field keeps its own hint and messages (`<id>-messages`, as the field names them) linked, and adds the
  // refusal while one shows.
  const secrecyPeriodId = `data-secrecy-period-${useId()}`
  const secretUntilId = `data-secret-until-${useId()}`
  const factsDescribedBy = (inputId: string): string =>
    [`${inputId}-messages`, factsRefusal.value ? factsRefusalId : null].filter(Boolean).join(' ')
  // A year is four digits: `Number` alone would read `2e3` or `0x7D0` as 2000.
  const secretUntil = computed((): number | null => {
    const text = secretUntilText.value.trim()
    if (text === '') return null
    return /^\d{4}$/.test(text) ? Number(text) : Number.NaN
  })
  const secretUntilError = computed((): string | null => {
    const year = secretUntil.value
    if (year === null) return null
    return Number.isInteger(year) && year >= SECRET_UNTIL_FACT.minimum && year <= SECRET_UNTIL_FACT.maximum
      ? null
      : `A year from ${SECRET_UNTIL_FACT.minimum} to ${SECRET_UNTIL_FACT.maximum}`
  })
  const onSecrecyPeriod = (value: SecrecyPeriod | null) => {
    secrecyPeriod.value = value ?? null
    if (value) secretUntilText.value = ''
  }
  const onSecretUntil = (value: string | number | null) => {
    secretUntilText.value = value === null || value === undefined ? '' : String(value)
    if (secretUntilText.value.trim() !== '') secrecyPeriod.value = null
  }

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

  // `delete-data`: the item's Delete; the host confirms, deletes the item from the model, and closes the dialog.
  const emit = defineEmits(['update:show', 'data-added', 'cancel-data', 'redirect:issue', 'update:snackBar', 'delete-data', 'open-holding'])

  const props = defineProps<Props>()
  const tab = ref<string>(props.initialTab ?? 'general')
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
  // The item's own findings. An answer is dropped when a newer read overtook it, or when the dialog shows another item;
  // a failed read leaves the list as it is, or, when the findings were never read, says so in its place.
  let ownRead = 0
  let ownLoaded = false
  const ownFailed = ref(false)
  const readOwnExposures = async () => {
    const id = dataId.value
    if (!id) return
    const read = ++ownRead
    const current = () => read === ownRead && dataId.value === id
    try {
      const rows = await flowStore.getExposures({ elementId: id })
      if (!current()) return
      exposures.value = rows
      ownLoaded = true
      ownFailed.value = false
    } catch (error) {
      console.error('Could not read the findings of this item', error)
      if (current()) ownFailed.value = !ownLoaded
    }
  }
  // Try again goes with its line once the list is there: focus goes to the list's first control.
  const ownRoot = ref<HTMLElement | null>(null)
  const retryOwn = async () => {
    await readOwnExposures()
    if (ownFailed.value) return
    await nextTick()
    ownRoot.value?.querySelector<HTMLElement>('button')?.focus()
  }
  // Per-tab badge counts emitted by the reused <SettingsExposuresTab>.
  const exposureStaleCount = ref(0)
  const exposurePendingCount = ref(0)
  // The Exposures tab shows the item's own findings, or, for an item some element holds, the findings about it on its
  // holders: read when asked for, and again on Try again.
  const SHOW_OPTIONS = [{ value: 'own', title: 'Own' }, { value: 'about', title: 'About this item, on holders' }]
  const exposuresShow = ref<'own' | 'about'>('own')
  const isHeld = computed(() => {
    const id = dataId.value
    return !!id && [flowStore.defaultBoundary, ...(flowStore.nodes ?? [])]
      .some(node => ((node?.data?.dataItems ?? []) as string[]).includes(id))
  })
  // Once read, the rows stay shown while they are read again (after an action on one, or Try again), so the list, its
  // expanded view and their snackbars are not torn down; a failed read keeps what was shown, under the error line.
  const aboutExposures = ref<Exposure[]>([])
  const aboutLoading = ref(false)
  const aboutLoaded = ref(false)
  const aboutFailed = ref(false)
  let aboutRead = 0
  const readAbout = async () => {
    const id = dataId.value
    if (!id) return
    const read = ++aboutRead
    aboutLoading.value = true
    try {
      const rows = await flowStore.getExposuresAboutItem({ dataItemId: id })
      if (read !== aboutRead || dataId.value !== id) return
      aboutExposures.value = rows
      aboutLoaded.value = true
      aboutFailed.value = false
    } catch (error) {
      if (read !== aboutRead) return
      console.error('Could not read the findings about this item', error)
      aboutFailed.value = true
    } finally {
      if (read === aboutRead) aboutLoading.value = false
    }
  }
  // Try again keeps its line while it reads, so focus stays on it; once read, focus goes to the Show control's choice.
  const exposuresShowRoot = ref<HTMLElement | null>(null)
  const retryAbout = async () => {
    await readAbout()
    if (aboutFailed.value) return
    await nextTick()
    exposuresShowRoot.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
  }
  const onExposuresShow = (value: string) => {
    exposuresShow.value = value === 'about' ? 'about' : 'own'
    if (exposuresShow.value === 'about') void readAbout()
  }
  // A change made elsewhere can alter the item's findings, or those about it: what shows is read again, the fields stay.
  watch(() => flowStore.findingsRevision, () => {
    void readOwnExposures()
    if (exposuresShow.value === 'about') void readAbout()
  })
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
  /** The secrecy as stored, apart from `initialState`: it is written apart. */
  const initialFacts = ref<{ secrecyPeriod: SecrecyPeriod | null; secretUntil: number | null }>({ secrecyPeriod: null, secretUntil: null })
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

  /** The secrecy to write, when it differs from what is stored; null when it does not. */
  const factsEdit = () =>
    (secrecyPeriod.value !== initialFacts.value.secrecyPeriod || secretUntil.value !== initialFacts.value.secretUntil
      ? { secrecyPeriod: secrecyPeriod.value, secretUntil: secretUntil.value }
      : null)

  const isDirty = computed(() =>
    Object.keys(generalEdit()).length > 0 || factsEdit() !== null || attributesDirty.value
  )

  /** Writes the item's secrecy; a refusal is shown under the fields and the form keeps what was entered. */
  const saveFacts = async (dataItemId: string, facts: { secrecyPeriod: SecrecyPeriod | null; secretUntil: number | null }) => {
    factsRefusal.value = null
    const result = await flowStore.setDataProtectionFacts({ dataItemId, ...facts })
    if (result.success) {
      initialFacts.value = { ...facts }
      return true
    }
    factsRefusal.value = result.errorMessage || 'Could not save how long the item stays secret'
    return false
  }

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
      // Which rows are stale comes with the findings, read again as the store raises `findingsRevision` for this save (the
      // link values store, which every opener of an item sets up: the holders line uses it).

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
    secrecyPeriod.value = initialFacts.value.secrecyPeriod
    secretUntilText.value = initialFacts.value.secretUntil === null ? '' : String(initialFacts.value.secretUntil)
    factsRefusal.value = null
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
  // The secrecy fields' guides: the platform's text, then the data class's entry for each.
  const secrecyGuide = computed(() =>
    factGuideLayers(SECRECY_PERIOD_FACT.field, SECRECY_PERIOD_FACT.guide as GuideEntry, [currentItemClass.value]))
  const secretUntilGuide = computed(() =>
    factGuideLayers(SECRET_UNTIL_FACT.field, SECRET_UNTIL_FACT.guide as GuideEntry, [currentItemClass.value]))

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
          initialFacts.value = {
            secrecyPeriod: currentDataItem.secrecyPeriod ?? null,
            secretUntil: currentDataItem.secretUntil ?? null,
          }
          secrecyPeriod.value = initialFacts.value.secrecyPeriod
          secretUntilText.value = initialFacts.value.secretUntil === null ? '' : String(initialFacts.value.secretUntil)
        } catch (error) {
          console.error('Failed to get attributes from class relationship', error)
        }
        void readOwnExposures()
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

  /** Said over both lists of findings: the item's class asks what its own findings and those on its holders rest on. */
  const notAssessed = computed(() => (dataId.value && !initialState.value.dataClass ? [NO_CLASS] : []))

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
    if (!name.value) {
      return
    }
    // An edit needs no element on the canvas (Data holdings and links open an item with none selected); a create puts
    // the new item on the selected element.

    if (action.value === 'edit' && dataId.value) {
      // The same rule as the Controls tab: a save while another of this item is in flight could answer first and be
      // overwritten by the older answer. The edits stay in the form, so Save can be pressed again.
      if (itemSaving()) return refuseWhileSaving()
      try {
        const edit = generalEdit()
        let saved = false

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
          saved = true
        }

        // Save is disabled while the year is out of range, but a class change saves the item without it: such a year
        // is not sent, and its message stays under the field.
        const facts = factsEdit()
        if (facts && !secretUntilError.value && await saveFacts(dataId.value, facts)) saved = true
        // One message for the item's fields and its secrecy; a refused secrecy says so under its fields.
        if (saved) emit('update:snackBar', { show: true, message: 'Data entity updated successfully', color: 'success' })

        if (attributesDirty.value) {
          await saveAttributes()
        }
      } catch (error) {
        console.error('Failed to update data entity', error)
        emit('update:snackBar', { show: true, message: 'Failed to update data entity', color: 'error' })
      }
    } else if (action.value === 'create' && flowStore.selectedItem !== null) {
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

        // The secrecy is not written on create: it follows, once the item exists (Save is disabled while the year is
        // out of range). Refused, it is put back in the form after the refresh, with the refusal under it.
        const entered = factsEdit()
        const factsSaved = entered ? await saveFacts(newDataItem.id, entered) : true

        // Refresh the data to ensure we have the latest information
        await getCurrentDataItem()
        if (entered && !factsSaved) {
          secrecyPeriod.value = entered.secrecyPeriod
          secretUntilText.value = entered.secretUntil === null ? '' : String(entered.secretUntil)
        }
        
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
    secrecyPeriod, secretUntilText, secretUntilError, factsRefusal, initialFacts, isDirty, onSecrecyPeriod, onSecretUntil, revertPending, secrecyOptions,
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
                    <v-container class="data-general">
                      <v-row class="data-general-row">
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
                          <!-- How long the content must stay secret: a period or a last year, one clearing the other. -->
                          <div class="d-flex ga-4 align-start" data-fact="secrecy">
                            <div class="d-flex ga-1 align-start" style="flex: 0 0 56%">
                              <v-select
                                :id="secrecyPeriodId"
                                :aria-describedby="factsDescribedBy(secrecyPeriodId)"
                                class="secrecy-period"
                                clearable
                                :hint="SECRECY_PERIOD_FACT.description"
                                :items="secrecyOptions"
                                :label="SECRECY_PERIOD_FACT.title"
                                :model-value="secrecyPeriod"
                                persistent-placeholder
                                placeholder="Not recorded"
                                @update:model-value="onSecrecyPeriod"
                              />
                              <FactGuideMenu class="mt-2" :layers="secrecyGuide" :title="SECRECY_PERIOD_FACT.title" />
                            </div>
                            <div class="d-flex ga-1 align-start flex-grow-1">
                              <v-text-field
                                :id="secretUntilId"
                                :aria-describedby="factsDescribedBy(secretUntilId)"
                                class="secret-until flex-grow-1"
                                :error-messages="secretUntilError ?? undefined"
                                :hint="SECRET_UNTIL_FACT.description"
                                inputmode="numeric"
                                :label="SECRET_UNTIL_FACT.title"
                                :model-value="secretUntilText"
                                persistent-placeholder
                                placeholder="Not recorded"
                                @update:model-value="onSecretUntil"
                              />
                              <FactGuideMenu class="mt-2" :layers="secretUntilGuide" :title="SECRET_UNTIL_FACT.title" />
                            </div>
                          </div>
                          <div v-if="factsRefusal" :id="factsRefusalId" class="facts-refusal text-body-small text-error" role="alert">
                            {{ factsRefusal }}
                          </div>
                        </v-col>
                        <v-col class="data-general-class" cols="5">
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

                  <v-tabs-window-item value="exposures" :class="{ 'exposures-held': isHeld }">
                    <!-- Reuse the shared exposures component so a Data entity's
                         exposures get the same disposition / affirmation lifecycle
                         (provenance, affirm, dispose, supersede, lifecycle badge,
                         2×2 actions, pending/stale badges) as component exposures. -->
                    <div v-if="isHeld" ref="exposuresShowRoot" class="d-flex align-center ga-2 mb-2 exposures-show">
                      <SegmentedControl
                        label="Show"
                        :model-value="exposuresShow"
                        :options="SHOW_OPTIONS"
                        @update:model-value="onExposuresShow"
                      />
                    </div>
                    <div v-if="exposuresShow === 'own'" ref="ownRoot">
                      <div v-if="ownFailed" class="own-error d-flex align-center ga-2 text-body-small" role="alert">
                        <span class="text-error">Could not read the findings of this item</span>
                        <v-btn color="secondary" size="small" variant="text" @click="retryOwn">Try again</v-btn>
                      </div>
                      <!-- An action on a finding changes findings only: the list is read again, and the fields, with any
                           unsaved edit, are left alone. -->
                      <SettingsExposuresTab
                        v-else
                        :selected-item="dataExposureHost"
                        :exposures="exposures"
                        :not-assessed="notAssessed"
                        @updateForm="readOwnExposures"
                        @redirect:issue="emit('redirect:issue')"
                        @update:staleCount="exposureStaleCount = $event"
                        @update:pendingCount="exposurePendingCount = $event"
                      />
                    </div>
                    <template v-else>
                      <div v-if="aboutFailed" class="about-error d-flex align-center ga-2 text-body-small" role="alert">
                        <span class="text-error">Could not read the findings about this item</span>
                        <v-btn class="about-retry" :loading="aboutLoading" size="small" variant="text" @click="retryAbout">Try again</v-btn>
                      </div>
                      <v-progress-linear
                        v-if="aboutLoading && !aboutLoaded && !aboutFailed"
                        aria-label="Reading the findings about this item"
                        indeterminate
                      />
                      <!-- An action here is on a holder's finding, which the holder's own list may be showing under the dialog:
                           every view reads again through the store's counter, this one included. -->
                      <SettingsExposuresTab
                        v-if="aboutLoaded"
                        about
                        :exposures="aboutExposures"
                        :not-assessed="notAssessed"
                        :record-holdings="holdingLinks"
                        :selected-item="dataExposureHost"
                        @open-holding="openHolding($event.holderId)"
                        @redirect:issue="emit('redirect:issue')"
                        @updateForm="flowStore.noteFindingsChanged()"
                      />
                    </template>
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
              :disabled="(action === 'edit' && !isDirty) || secretUntilError !== null"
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
  /* As high as the window leaves room for, up to the General tab's whole content; 360px is the rest of the dialog and
     its margins. One number sets every tab: the shared Controls and Exposures tables take it through
     --settings-tab-height, and the Attributes form and the General tab's class card from --data-window-height. */
  .data-window {
    --data-window-height: clamp(260pt, calc(100vh - 360px), 460px);
    --settings-tab-height: var(--data-window-height);
    height: var(--data-window-height);
    overflow-y: auto;
  }

  /* General: at least the pane's height, so the class card on the right reaches its foot and its description scrolls
     inside the card. The card is the shared ClassPicker's, capped at 200px elsewhere; here it fills the column. Fields
     taller than the pane scroll it, as before, and the card stretches with them. */
  .data-general {
    min-height: var(--data-window-height);
    display: flex;
    flex-direction: column;
  }
  .data-general-row {
    flex: 1 1 auto;
  }
  .data-general-class {
    display: flex;
    flex-direction: column;
  }
  .data-general-class :deep(.class-picker),
  .data-general-class :deep(.current-class-preview) {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* Basis 0: the description's length adds nothing to the column's height, so a long one scrolls inside the card
     instead of growing the row and scrolling the pane. */
  .data-general-class :deep(.current-class-preview__box) {
    flex: 1 1 0;
    min-height: 0;
    max-height: none;
  }

  /* A held item's Exposures tab has the Show row over its table: the control's 30px buttons inside a 1px border top
     and bottom, and the row's 8px margin. */
  .exposures-held {
    --settings-tab-height: calc(var(--data-window-height) - 40px);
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
  /* The panels fill the pane; their inner caps keep the same distances below its height as before. */
  .attributes-form {
    flex: 1 1 auto;
    min-width: 0;
    height: var(--data-window-height) !important;
    overflow-y: auto;
  }
  .attributes-expand {
    flex: 0 0 auto;
  }

  .attributes-form :deep(.json-forms) {
    max-height: calc(var(--data-window-height) - 40px) !important;
    overflow-y: auto;
  }

  .attributes-form :deep(.v-col) {
    max-height: calc(var(--data-window-height) - 50px) !important;
    overflow-y: auto;
  }

  .attributes-form :deep(.v-container) {
    max-height: calc(var(--data-window-height) - 40px) !important;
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
