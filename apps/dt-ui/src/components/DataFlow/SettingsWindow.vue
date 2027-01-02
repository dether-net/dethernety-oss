<script setup lang="ts">
  import { computed, ref, shallowRef, watch, nextTick, onMounted, onUnmounted } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { useFlowStore } from '@/stores/flowStore'
  import { Class, Control, Exposure, Model } from '@dethernety/dt-core'
  import type { ChangeElementBindingResult, Zone, Plane, Conduit } from '@dethernety/dt-core'
  import { flattenProperties, unflattenProperties, withClearedAttributes } from '@/utils/dataFlowUtils'
  import { emitBindingChangeFeedback } from '@/utils/bindingChangeFeedback'
  import { focusOpener } from '@/utils/focusable'
  import { isSettingsTabShown, type SettingsTab } from '@/utils/editorLink'
  import type { BackLink, DataLink, DataLinkRequest, HoldingsView, HoldingTarget } from '@/utils/editorLink'
  import type { DataTabRequest } from '@/components/DataFlow/SettingsTabs/SettingsDataTab.vue'
  import type { UISchemaElement } from '@jsonforms/core'
  import FlowAnswersOffer from '@/components/DataFlow/SettingsTabs/FlowAnswersOffer.vue'
  import { connectionBlockOf } from '@/utils/connectionAnswers'
  import { notAssessedOf } from '@/utils/notAssessed'
  import SettingsGeneralTab from '@/components/DataFlow/SettingsTabs/SettingsGeneralTab.vue'
  import SettingsZoningTab from '@/components/DataFlow/SettingsTabs/SettingsZoningTab.vue'
  import SettingsAttributesTab from '@/components/DataFlow/SettingsTabs/SettingsAttributesTab.vue'
  import SettingsDataTab from '@/components/DataFlow/SettingsTabs/SettingsDataTab.vue'
  import SettingsControlsTab from '@/components/DataFlow/SettingsTabs/SettingsControlsTab.vue'
  import SettingsExposuresTab from '@/components/DataFlow/SettingsTabs/SettingsExposuresTab.vue'
  import StaleBadge from '@/components/Disposition/StaleBadge.vue'
  import PendingBadge from '@/components/Disposition/PendingBadge.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import ConfirmUnlinkDataDialog from '@/components/Dialogs/DataFlow/ConfirmUnlinkDataDialog.vue'
  import LinkGapCount from '@/components/DataFlow/SettingsTabs/LinkGapCount.vue'
  import { holderTypeOf, useLinkValuesStore, type LinkValuesRequest } from '@/stores/linkValuesStore'
  import LinkValuesDialog from '@/components/Dialogs/DataFlow/LinkValuesDialog.vue'
  import { elementName } from '@/utils/elementName'
  import type { FlowEnd } from '@/utils/guide'
  import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
  import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
  import type { IssueSubject } from '@/utils/issues/issueForm'
  import type { RiskSubject } from '@/utils/riskRegister/riskForm'

  // Interfaces
  interface FormData {
    name: string;
    class: string;
    model: string;
    modelName: string;
    description: string;
    category: string;
  }

  // Component initialization
  const flowStore = useFlowStore()
  const selectedItem = computed(() => flowStore.selectedItem)
  // Link values: read when the window opens and when the model changes, so the Data tab's count shows before the tab
  // is opened.
  const linkValuesStore = useLinkValuesStore()
  watch(() => flowStore.modelId, id => { void linkValuesStore.ensure(id) }, { immediate: true })
  const dataGapCount = computed(() => {
    const item = selectedItem.value
    const ids = Array.isArray(item?.data?.dataItems) ? item.data.dataItems as string[] : []
    return linkValuesStore.gapItemIds(item, ids).length
  })
  // A request to open the expanded view of link fields, from the Data tab; the expanded view mounts on it, with the
  // holder selected at that moment, which it keeps whatever the selection does.
  const linkValuesRequest = ref<LinkValuesRequest | null>(null)
  const linkValuesHolder = ref<Node | null>(null)
  const windowCard = ref<HTMLElement | { $el?: HTMLElement } | null>(null)
  const onOpenLinkValues = (request: LinkValuesRequest) => {
    const item = selectedItem.value
    if (holderTypeOf(item) === null) return
    linkValuesHolder.value = item as Node
    linkValuesRequest.value = request
  }
  /** Whether a holding of this element can be opened from a finding: not once no loaded module is known to ask anything. */
  const opensHoldings = computed(() => holderTypeOf(selectedItem.value) !== null &&
    (linkValuesStore.contributionsStatus !== 'ready' || linkValuesStore.columnsFor(selectedItem.value).length > 0))
  // A finding about held data, from the Exposures tab: Data holdings of this holder, on the item and on the question the
  // finding names, when it names one.
  const onExposureHolding = ({ itemId, holderId, key }: HoldingTarget) => {
    if (holderId !== selectedItem.value?.id) return
    onOpenLinkValues({ itemId, key, opener: { kind: 'expand' } })
  }
  // THE ATTRIBUTES DIALOG, where the element's questions are answered: at a category, from its row in the tab, or at a
  // question. Unsaved answers stay. Closed, focus goes back to what opened it, else to the tab.
  const showAttributesDialog = ref(false)
  const attributesStart = ref<{ category?: number, key?: string } | null>(null)
  let attributesOpener: Element | null = null
  const openAttributes = (start: { category?: number, key?: string } | null) => {
    attributesOpener = attributesRoot.value?.contains(document.activeElement) ? document.activeElement : null
    attributesStart.value = start
    showAttributesDialog.value = true
  }
  const closeAttributes = () => {
    showAttributesDialog.value = false
    if (attributesOpener?.isConnected) void focusOpener(attributesOpener)
    else void focusTab('attributes')
  }
  // A finding about the element's own answers: the question it names. Not over answers that were never read: the tab
  // says so instead.
  const onOpenAnswers = (key: string) => {
    tab.value = 'attributes'
    if (attributesFailed.value) void focusTab('attributes')
    else openAttributes({ key })
  }
  // Focus goes back to the control that opened the expanded view, found again by what it is (a re-render may have
  // replaced the element); else to the maximise; else to the Data tab. From a finding, the Data tab is not the one shown:
  // to the findings' own maximise.
  const onLinkValuesClosed = async () => {
    const opener = linkValuesRequest.value?.opener
    const itemId = linkValuesRequest.value?.itemId
    linkValuesRequest.value = null
    linkValuesHolder.value = null
    await nextTick()
    const card = windowCard.value
    const root = card instanceof HTMLElement ? card : card?.$el
    if (!(root instanceof HTMLElement)) return
    const findings = tab.value === 'exposures' ? root.querySelector<HTMLElement>('.exposures-maximize') : null
    if (findings) {
      findings.focus()
      return
    }
    const openers = [...root.querySelectorAll<HTMLElement>('[data-link-opener]')]
    const match = opener && openers.find(el => el.dataset.linkOpener === opener.kind &&
      (opener.kind !== 'cell' || (el.dataset.itemId === itemId && el.dataset.key === opener.key)))
    const target = match || openers.find(el => el.dataset.linkOpener === 'expand') || root.querySelector<HTMLElement>('.data-tab')
    target?.focus()
  }

  const form = ref<HTMLFormElement | null>(null)
  const valid = ref(false)

  // Data
  const itemClass = ref<Class | null>(null)
  const representedModel = ref<Model | null>(null)
  const tab = ref<SettingsTab>('general')
  const controls = ref<Control[]>([])
  const exposures = ref<Exposure[]>([])
  // Stale-disposition count emitted by SettingsExposuresTab; drives the
  // Exposures tab badge (mirrors the Countermeasures sub-table badge).
  const exposureStaleCount = ref(0)
  // Pending (unreviewed) count emitted by SettingsExposuresTab; drives the
  // "awaiting review" badge on the Exposures tab.
  const exposurePendingCount = ref(0)

  // Attributes data management — lastLoadedAttributes is the backend snapshot; pendingAttributes (declared below) is the UI buffer.
  const lastLoadedAttributes = ref<object>({})
  // The stored keys as loaded, flat. A save clears every one it no longer sends, so an answer the form cannot show (a
  // whole list stored by another writer beside its `name[i]` keys, or a key the rebuild leaves out) does not outlive it.
  const storedAttributeKeys = ref<Record<string, unknown>>({})
  const attributesSchema = shallowRef<object | null>(null)
  const attributesUiSchema = shallowRef<UISchemaElement | null>(null)
  const attributesLoading = ref(false)
  // The selected element's class (with its template) is still loading after a change of selection.
  const classLoading = ref(false)
  /** The shown element's class was read: none then means it has none. */
  const classRead = ref(false)
  /** The shown element's class could not be read: whether it has one is not known. */
  const classFailed = ref(false)
  const attributesFormLoading = computed(() => attributesLoading.value || classLoading.value)
  const attributesTemplateWarning = ref(false)

  // Dialogs
  const showNodeDeleteDialog = ref(false)
  const showEdgeDeleteDialog = ref(false)

  // Form data — pendingFormData is the UI buffer; commits apply it to the store via saveItem.
  const pendingFormData = ref<FormData>({ name: '', class: '', model: '', modelName: '', description: '', category: '' })

  // Pending attributes buffer — what the Attributes tab and dialog show; commits flow back into lastLoadedAttributes via saveAttributes.
  const pendingAttributes = ref<object>({})

  // Dirty tab tracking — the toolbar Save / Revert buttons key off isDirty; tab labels show a marker per tab id.
  type TabId = 'general' | 'zoning' | 'attributes' | 'data' | 'controls' | 'exposures'
  const dirtyTabs = ref<Set<TabId>>(new Set())
  const isDirty = computed(() => dirtyTabs.value.size > 0)
  const markDirty = (id: TabId) => { dirtyTabs.value.add(id); dirtyTabs.value = new Set(dirtyTabs.value) }
  const clearDirty = (id: TabId) => { dirtyTabs.value.delete(id); dirtyTabs.value = new Set(dirtyTabs.value) }
  const clearAllDirty = () => { dirtyTabs.value = new Set() }

  const isFromClass = ref(true)
  // Crown-jewel flag for the selected component (boundaries never set it). Seeded
  // from the node on selection; persisted immediately on toggle via saveItem.
  const crownJewel = ref(false)
  // requestedTab: the tab an editor link asks for (DataFlow passes it once; it is cleared on requested-tab-applied).
  // requestedData: what a link asks of a holder's Data tab (and of the expanded view on it); consumed the same way, on
  // requested-data-applied.
  const props = defineProps<{
    freshlyCreatedId?: string | null,
    requestedTab?: SettingsTab | null,
    // The one element the tab is asked for; without it, the tab is asked for whichever is selected.
    requestedTabElement?: string | null,
    requestedData?: DataLinkRequest | null,
    // The way back was dismissed: a view opened later shows none.
    backDismissed?: boolean,
  }>()
  const emit = defineEmits(['openModel', 'update:open-settings', 'delete:node', 'delete:edge', 'clear-freshly-created', 'update:snackBar', 'requested-tab-applied', 'requested-data-applied', 'back-carried', 'link-leave', 'link-message', 'open-holdings', 'open-flow', 'update:dirty'])
  // The title bar, which the host draws, marks unsaved changes.
  watch(isDirty, dirty => emit('update:dirty', dirty))

  // Snackbar messages flow up to the canvas-level v-snackbar via update:snackBar — no local snackbar in this component.
  const showSnackbar = (message: string, color: 'success' | 'error' | 'warning' | 'info') => {
    emit('update:snackBar', { show: true, message, color })
  }

  // Class / model changes go through their own confirm dialog (proceedWithClassChange) and
  // shouldn't be treated as buffered General edits. Only name / description changes mark the
  // tab dirty; everything else is a tracking field for the dialog flow.
  const onPendingFormDataUpdate = (v: FormData) => {
    const prev = pendingFormData.value
    pendingFormData.value = v
    if (v.name !== prev.name || v.description !== prev.description) {
      markDirty('general')
    }
  }

  // True while the current selection is the most recently created element and hasn't been saved yet.
  const isFreshlyCreated = computed(() =>
    selectedItem.value?.id != null && selectedItem.value.id === props.freshlyCreatedId,
  )

  // The risk the Add risk button raises: on this element. None for an element not yet saved.
  const riskSubject = computed<RiskSubject | null>(() => {
    const item = selectedItem.value
    if (!item?.id || !flowStore.modelId || isFreshlyCreated.value) return null
    // A flow's name is its label; elementName reads either.
    return { kind: 'element', modelId: flowStore.modelId, elementId: item.id, elementLabel: elementName(item) ?? '' }
  })
  // The Add issue button's, under the same rule.
  const issueSubject = computed<IssueSubject | null>(() => {
    const item = selectedItem.value
    if (!item?.id || !flowStore.modelId || isFreshlyCreated.value) return null
    return { finding: null, element: { id: item.id, name: elementName(item) ?? '' }, modelId: flowStore.modelId }
  })

  // A newly dropped element — or a newly drawn data flow — opens on General.
  //
  // The panel otherwise keeps whatever tab the *previous* selection was resting on, so
  // dropping a component while parked on Exposures or Controls lands the user on a tab
  // that has nothing to show for a brand-new element, with the name and description they
  // came to fill in hidden a click away.
  //
  // Keyed to the freshly-created id rather than folded into updateForm(): both creation
  // paths set that id once their store create resolves, which is not ordered against the
  // selection change, so watching it holds whichever lands first. Firing on the id (not on
  // isFreshlyCreated) also means re-selecting the still-unsaved element later does not yank
  // the tab back to General under the user — and isFreshlyCreated is not usable here anyway,
  // because for a data flow the published id is the client's while the selected edge carries
  // the server's (dt-dataflow.ts reassigns newEdge.id from the mutation result).
  //
  // The !isDirty gate is what keeps this on the element actually on screen. Creating a
  // component selects an optimistic temp node synchronously, which trips the dirty
  // navigation guard: the guard snaps the selection back to the element being edited and
  // raises the discard prompt, and the store's later re-point is skipped because the
  // selection no longer holds the temp id. The create still resolves and still publishes an
  // id, so without this gate the tab would jump to General on the element the user never
  // left — behind the open modal, where the jump isn't even visible. The guard only fires
  // when dirty, so !isDirty means the selection did land on the new element.
  watch(() => props.freshlyCreatedId, id => {
    if (id && !isDirty.value) tab.value = 'general'
  })

  // An editor link opens the panel on a tab. Immediate, because the panel mounts lazily and may mount with the request
  // already set; keyed to the selection too, since the link selects the element in the same tick. Applied only when the
  // element shows that tab (the link resolver has checked it already; this keeps the two from disagreeing). The request
  // is consumed either way, so it never lands on a later selection. One asked for an element is takeElementTab's.
  watch(() => [props.requestedTab, selectedItem.value?.id] as const, ([requested]) => {
    if (!requested || props.requestedTabElement) return
    if (isSettingsTabShown(requested, selectedItem.value, flowStore.defaultBoundaryId)) tab.value = requested
    emit('requested-tab-applied')
  }, { immediate: true })

  // Type guards
  const isNode = (item: Node | Edge | null): item is Node => {
    return item !== null && typeof item === 'object' && 'type' in item && 'position' in item
  }

  const isEdge = (item: Node | Edge | null): item is Edge => {
    return item !== null && typeof item === 'object' && 'source' in item && 'target' in item
  }

  // The selected flow's ends, for what their classes say about its questions; the target first, since most of the
  // questions are about the server. Read when the expanded view opens; an end with no class, or not read yet, is left out.
  const flowEndIds = computed<Pick<FlowEnd, 'end' | 'elementId'>[]>(() => {
    const flow = selectedItem.value
    return isEdge(flow) ? [{ end: 'target', elementId: flow.target }, { end: 'source', elementId: flow.source }] : []
  })
  watch(() => (showAttributesDialog.value ? flowEndIds.value : []), ends => {
    for (const { elementId } of ends) void linkValuesStore.readHolderGuide(elementId)
  })
  const flowEnds = computed<FlowEnd[]>(() => flowEndIds.value.flatMap(({ end, elementId }) => {
    const read = linkValuesStore.holderGuideOf(elementId)
    const failed = linkValuesStore.holderGuideFailed(elementId)
    if (!read && !failed) return []
    const name = elementName(flowStore.nodes.find(node => node.id === elementId)) ?? 'an unnamed element'
    return [{ end, elementId, name, className: read?.name, guide: read?.guide, failed }]
  }))

  // ── Zoning tab (boundary-only) ──
  interface ZoningBuffer {
    zone: Zone | null;
    domains: string[];
    planes: Plane[];
    conduits: Conduit[];
  }
  const isBoundary = computed(() => isNode(selectedItem.value) && selectedItem.value.type === 'BOUNDARY')
  // The Zoning tab is gated off the default/root boundary: the model dump reads only its zone, not its planes, domains
  // or conduits, and a save doesn't re-pin it to server truth, so an edit there would be lost on reload. Real boundaries
  // inherit from it, and it has no editable zone.
  const showZoningTab = computed(() => isSettingsTabShown('zoning', selectedItem.value, flowStore.defaultBoundaryId))
  // Pending zoning buffer — the Zoning tab binds to this; saveZoning commits it via the store path.
  const pendingZoning = ref<ZoningBuffer>({ zone: null, domains: [], planes: [], conduits: [] })

  // Re-seed the buffer from the selected boundary's node data (server truth). A light reset — does NOT
  // re-fetch class/attributes (unlike the full updateForm), so it's safe to call after a zoning save.
  const seedZoningFromSelected = () => {
    const d = isNode(selectedItem.value) ? selectedItem.value.data : null
    pendingZoning.value = {
      zone: (d?.zone as Zone | null) ?? null,
      domains: [...(d?.domains ?? [])],
      planes: [...(d?.planes ?? [])],
      conduits: [...(d?.conduits ?? [])],
    }
  }

  /** The tab's channels with what changed in the stored ones; a channel the tab has edited stays as it is there. */
  const withStoredChannels = (mine: Conduit[], before: Conduit[], now: Conduit[]): Conduit[] => {
    const find = (list: Conduit[], { peerId, direction }: Conduit) => list.find(c => c.peerId === peerId && c.direction === direction)
    const why = (channel?: Conduit) => channel?.justification ?? ''
    return [
      ...mine.flatMap(channel => {
        const was = find(before, channel)
        if (!was || why(was) !== why(channel)) return [channel]
        return find(now, channel) ?? []
      }),
      ...now.filter(channel => !find(before, channel) && !find(mine, channel)),
    ]
  }

  // The boundary's stored zoning changed under the tab. With nothing unsaved the tab takes all of it; else only the
  // zone, the role and the channels it has not edited, so that a later save does not write the ones before back. Not
  // during the tab's own save: that shows the tab's edits as stored, and takes them back when it fails.
  let savingZoning = false
  const takeStoredZoning = (before: Node | Edge) => {
    if (savingZoning || !isNode(before) || !isNode(selectedItem.value)) return
    if (!dirtyTabs.value.has('zoning')) {
      seedZoningFromSelected()
      return
    }
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const { zone, planes, conduits } = pendingZoning.value
    const now = selectedItem.value.data
    const next = {
      zone: same(zone, before.data?.zone ?? null) ? (now?.zone as Zone | null) ?? null : zone,
      planes: same(planes, before.data?.planes ?? []) ? [...(now?.planes ?? [])] : planes,
      conduits: withStoredChannels(conduits, before.data?.conduits ?? [], now?.conduits ?? []),
    }
    if (!same(next, { zone, planes, conduits })) pendingZoning.value = { ...pendingZoning.value, ...next }
  }

  const onPendingZoningUpdate = (v: ZoningBuffer) => {
    pendingZoning.value = v
    markDirty('zoning')
  }

  // Save-disable while a boundary save is in flight: dt-core's `update-boundary-<id>` deduplicationKey
  // shares the in-flight promise, so a second overlapping Save would silently drop its edit.
  const isBoundarySaving = computed(() =>
    isBoundary.value &&
    !!selectedItem.value &&
    flowStore.isOperationLoading('updateBoundary-' + selectedItem.value.id),
  )

  const saveZoning = async (): Promise<boolean> => {
    if (!selectedItem.value || !isNode(selectedItem.value)) return false

    // Strip conduits whose peer boundary no longer exists (e.g. a freshly-added peer deleted before Save).
    // A zero-match nested `connect` would otherwise error the WHOLE mutation — rolling back the user's
    // zone/domains/planes edits too. Mutate the buffer (not the node) so Revert restores.
    const liveIds = new Set(
      [...flowStore.allBoundaries().map(b => b.id), flowStore.defaultBoundaryId].filter(Boolean) as string[],
    )
    const liveConduits = pendingZoning.value.conduits.filter(c => liveIds.has(c.peerId))
    if (liveConduits.length !== pendingZoning.value.conduits.length) {
      const dropped = pendingZoning.value.conduits.length - liveConduits.length
      pendingZoning.value = { ...pendingZoning.value, conduits: liveConduits }
      showSnackbar(
        `${dropped} channel${dropped === 1 ? '' : 's'} to a removed boundary ${dropped === 1 ? 'was' : 'were'} dropped`,
        'warning',
      )
    }

    // Captured before the await: if the node is still mid-creation the edit is
    // safely deferred (applied once the create resolves), not persisted now — so
    // don't claim outright success for it.
    const deferred = flowStore.isPendingNode(selectedItem.value.id)
    const sentZoning = pendingZoning.value
    savingZoning = true
    const res = await flowStore.updateNode({
      nodeId: selectedItem.value.id,
      updates: {
        data: {
          zone: pendingZoning.value.zone,
          domains: pendingZoning.value.domains,
          planes: pendingZoning.value.planes,
          conduits: pendingZoning.value.conduits,
        },
      },
    })
    // The store's last change of the boundary reaches the window a tick later.
    await nextTick()
    savingZoning = false
    if (res) {
      // A zoning edit made while this save was in flight replaced the buffer; it stays, and stays dirty.
      if (pendingZoning.value === sentZoning) {
        clearDirty('zoning')
        seedZoningFromSelected()
      }
      if (isFreshlyCreated.value) emit('clear-freshly-created')
      showSnackbar(
        deferred ? 'Zoning will be applied once the item finishes saving' : 'Zoning saved successfully',
        deferred ? 'info' : 'success',
      )
    } else {
      // Buffer stays dirty so the user can retry without losing their edit.
      showSnackbar('Failed to save zoning', 'error')
    }
    return res
  }

  // Reads the element's findings, and nothing else of the window: unsaved edits stay. An answer is dropped when a newer
  // read overtook it, or when its element or model is no longer shown. A failed read leaves the list as it is, or, when
  // this element's findings were never read, says so in its place: an empty list would look like no findings.
  let exposuresRequest = 0
  let exposuresRead = false
  const exposuresFailed = ref(false)
  const loadExposures = async () => {
    const elementId = selectedItem.value?.id
    if (!elementId) return
    const request = ++exposuresRequest
    const forModel = flowStore.modelId
    const current = () => request === exposuresRequest && selectedItem.value?.id === elementId && flowStore.modelId === forModel
    try {
      const loaded = await flowStore.getExposures({ elementId })
      if (!current()) return
      exposures.value = loaded
      exposuresRead = true
      exposuresFailed.value = false
    } catch (error) {
      console.error('Findings could not be read', error)
      if (current()) exposuresFailed.value = !exposuresRead
    }
  }
  // Try again goes with its line once the list is there: focus goes to the list's first control.
  const exposuresRoot = ref<HTMLElement | null>(null)
  const retryExposures = async () => {
    await loadExposures()
    if (exposuresFailed.value) return
    await nextTick()
    exposuresRoot.value?.querySelector<HTMLElement>('button')?.focus()
  }
  // A change made elsewhere can alter this element's findings: a holding saved in another view, another element moved.
  watch(() => flowStore.findingsRevision, () => { void loadExposures() })

  // Each attributes read takes the next number; only the latest one sets the attributes and ends the loading state.
  let attributesRequest = 0
  // The element's stored answers could not be read: the tab says so in place of its form, and nothing of it is saved.
  const attributesFailed = ref(false)
  // Try again: once the answers are read, focus goes to the tab's first button; when they fail again, back to Try
  // again. Neither when another element or read has come since: focus may be elsewhere by then.
  const attributesRoot = ref<HTMLElement | null>(null)
  const retryAttributes = async () => {
    const forItem = selectedItem.value?.id
    const reading = initializeAttributes()
    const request = attributesRequest
    await reading
    if (request !== attributesRequest || selectedItem.value?.id !== forItem) return
    await nextTick()
    const target = attributesFailed.value
      ? attributesRoot.value?.querySelector<HTMLElement>('.attributes-error button')
      : attributesRoot.value?.querySelector<HTMLElement>('.attributes-overview button')
    target?.focus()
  }
  // An expanded view open when a read fails would show an empty form to type over the unread answers: it closes.
  watch(attributesFailed, failed => { if (failed) showAttributesDialog.value = false })

  const initializeAttributes = async () => {
    // An answer from an older read, or for an element or class no longer shown, is dropped.
    const request = ++attributesRequest
    const forItem = selectedItem.value?.id
    const forClass = itemClass.value?.id
    const stillShown = () => selectedItem.value?.id === forItem && itemClass.value?.id === forClass

    // Set loading state to prevent rendering issues
    attributesLoading.value = true
    attributesSchema.value = null
    attributesUiSchema.value = null
    lastLoadedAttributes.value = {}
    storedAttributeKeys.value = {}
    pendingAttributes.value = {}
    clearDirty('attributes')
    attributesTemplateWarning.value = false
    attributesFailed.value = false

    // Add defensive check - wait a tick to ensure props are stable
    await nextTick()

    if (!selectedItem.value?.id || !itemClass.value) {
      if (request === attributesRequest) attributesLoading.value = false
      return
    }

    try {
      // Set up schema and uischema from itemClass template
      if (
        itemClass.value?.template &&
        typeof itemClass.value.template.schema === 'object' &&
        typeof itemClass.value.template.uischema === 'object'
      ) {
        attributesSchema.value = itemClass.value.template.schema
        attributesUiSchema.value = itemClass.value.template.uischema as UISchemaElement
      } else {
        console.warn('Invalid or missing schema/uischema in the class')
        attributesTemplateWarning.value = true
        return
      }

      // Fetch attributes from class relationship
      const rawProperties = await flowStore.getAttributesFromClassRelationship({
        componentId: selectedItem.value.id,
        classId: itemClass.value.id,
      })
      if (request !== attributesRequest || !stillShown()) return

      const loaded = unflattenProperties(rawProperties)
      storedAttributeKeys.value = (rawProperties ?? {}) as Record<string, unknown>
      lastLoadedAttributes.value = loaded
      pendingAttributes.value = loaded
      clearDirty('attributes')
    } catch (e) {
      if (request !== attributesRequest || !stillShown()) return
      console.error('Failed to fetch attributes data', e)
      // Said as what it is: the answers could not be read. The schema warning is for a class without a usable form.
      attributesFailed.value = true
    } finally {
      if (request === attributesRequest) attributesLoading.value = false
    }
  }

  // Offers a flow's saved connection answers to the other flows to its server that have none.
  const flowAnswersOffer = ref<InstanceType<typeof FlowAnswersOffer> | null>(null)
  const saveAttributes = async (): Promise<boolean> => {
    // Nothing is written over stored answers that were never read.
    if (!selectedItem.value?.id || !itemClass.value || attributesFormLoading.value || attributesFailed.value) return false

    // The element and class this save is for: the selection may move while it runs.
    const forItem = selectedItem.value.id
    const forClass = itemClass.value.id
    try {
      // What this save sends. An edit made while it is in flight replaces pendingAttributes, so it stays unsaved.
      const sent = pendingAttributes.value
      // An answer taken back (Not answered) is sent as null, so the server clears it.
      const sentFlat = flattenProperties(sent)
      const heldFlat: Record<string, unknown> = { ...storedAttributeKeys.value, ...flattenProperties(lastLoadedAttributes.value) }
      const flatAttributes = withClearedAttributes(heldFlat, sentFlat)
      const connectionChanged = isEdge(selectedItem.value) &&
        (connectionBlockOf(itemClass.value)?.questions ?? []).some(({ key }) => (heldFlat[key] ?? null) !== (sentFlat[key] ?? null))

      // setInstantiationAttributesWithStaleCount returns the
      // number of dispositioned exposures whose `dispositionStale` flipped to
      // true inside the same write transaction. Surface the count to the user
      // when non-zero.
      const result = await flowStore.setInstantiationAttributesWithStaleCount({
        componentId: forItem,
        classId: forClass,
        attributes: flatAttributes,
      })
      // A save the server refused keeps the baseline, so a retry sends the same changes (cleared answers included).
      if (!result?.success) {
        showSnackbar('Failed to save attributes', 'error')
        return false
      }

      // What was saved becomes the baseline only for the element it was saved to: if another element is shown now, its
      // own baseline, loaded for it, stays.
      if (selectedItem.value?.id === forItem && itemClass.value?.id === forClass) {
        lastLoadedAttributes.value = sent
        storedAttributeKeys.value = sentFlat
        if (connectionChanged) void flowAnswersOffer.value?.offer()
      }
      // Refetch exposures so row-level stale flags propagate; the count is
      // the headline, the refetch tells the table which rows to highlight.
      await loadExposures()
      if (pendingAttributes.value === sent) clearDirty('attributes')
      if (isFreshlyCreated.value) emit('clear-freshly-created')

      const staleCount = result?.staleFlippedCount ?? 0
      if (staleCount > 0) {
        showSnackbar(
          `Attributes saved. ${staleCount} disposition${staleCount === 1 ? '' : 's'} now need${staleCount === 1 ? 's' : ''} review.`,
          'warning',
        )
      } else {
        showSnackbar('Attributes saved successfully', 'success')
      }
      return true
    } catch (e) {
      console.error('Failed to save attributes', e)
      // Buffer stays at the user's edit so they can retry; auto-save is gone, no fresh-reference dance needed.
      showSnackbar('Failed to save attributes', 'error')
      return false
    }
  }

  const onAttributesChanged = (data: object) => {
    pendingAttributes.value = data
    markDirty('attributes')
  }

  // The expanded view's Save: the answers alone. A save that fails leaves them unsaved here, and the dialog open.
  const attributesSaving = ref(false)
  const onAttributesDialogSave = async (data: object): Promise<boolean> => {
    if (attributesSaving.value) return false
    attributesSaving.value = true
    try {
      onAttributesChanged(data)
      return await saveAttributes()
    } finally {
      attributesSaving.value = false
    }
  }
  const onAttributesDialogSaveAndClose = async (data: object) => {
    if (await onAttributesDialogSave(data)) closeAttributes()
  }

  // A new element: its class loads first, and until it does the previous element's form, model and exposures must
  // neither show nor be saved (the null class stops saveAttributes), and its class must not be changed unconfirmed.
  // Not in updateForm itself, which also runs after a save of the same element, while that save may still go on to
  // send its attributes.
  const loadNewSelection = () => {
    itemClass.value = null
    representedModel.value = null
    classRead.value = false
    classFailed.value = false
    classLoading.value = true
    exposures.value = []
    exposuresRead = false
    exposuresFailed.value = false
    // The line is about the element that was shown: the new one's attributes have not been read yet.
    attributesFailed.value = false
    updateForm()
  }

  // Each updateForm call takes the next number, and an answer for an older call is dropped: a slow class read
  // for the previous selection must not land on the current one.
  let formRequest = 0

  const updateForm = async () => {
    const request = ++formRequest
    pendingFormData.value = { name: '', class: '', model: '', modelName: '', description: '', category: '' }

    if (!selectedItem.value) {
      classLoading.value = false
      return
    }
    // Name, description, crown jewel and controls are the element's own, not its class's: seeded before the class
    // read, so a save while it runs sends what the element holds instead of empty fields or another element's
    // controls, and an edit made meanwhile stays.
    resetPendingFormDataFromSelectedItem()
    initializeControls()
    clearDirty('general')
    // Don't auto-mark fresh drafts dirty — that artificial dirt makes the navigation guard fire
    // on every click-away even when the user hasn't typed anything. The Save button stays
    // enabled via isFreshlyCreated on its disabled binding; saveAll also keys off it.
    // Seed the zoning buffer from the boundary's node data, unless it holds an unsaved edit (saves reload the form
    // only when nothing is left unsaved, but other reloads, such as a class change's, can come while an edit is
    // pending). For non-boundaries leave the tab inert, and never let the active tab rest on the (now-hidden)
    // zoning tab.
    if (!dirtyTabs.value.has('zoning')) seedZoningFromSelected()
    if (!showZoningTab.value && tab.value === 'zoning') tab.value = 'general'

    await readClass(request)
  }

  // The element's class or represented model, and the attributes that rest on it. The findings do not rest on it, so
  // they are read either way.
  const readClass = async (request: number) => {
    try {
      let fetchedClass = null
      let fetchedRepresentedModel = null

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore - Complex type inference issue
      if (isNode(selectedItem.value)) {
        if (selectedItem.value.type === 'BOUNDARY') {
          // Boundary node
          fetchedClass = await flowStore.getBoundaryClass({ boundaryId: selectedItem.value.id })
          fetchedRepresentedModel = await flowStore.getBoundaryRepresentedModel({ boundaryId: selectedItem.value.id })
        } else {
          // Component node
          fetchedClass = await flowStore.getComponentClass({ componentId: selectedItem.value.id })
          fetchedRepresentedModel = await flowStore.getComponentRepresentedModel({ componentId: selectedItem.value.id })
        }
      } else if (isEdge(selectedItem.value)) {
        // Data flow edge
        fetchedClass = await flowStore.getDataFlowClass({ dataFlowId: selectedItem.value.id })
      } else {
        console.warn('Invalid item type')
        return
      }
      if (request !== formRequest) return
      itemClass.value = fetchedClass || null
      representedModel.value = fetchedRepresentedModel || null
      classRead.value = true
      classFailed.value = false

      resetPendingPickFromBinding()
      pendingFormData.value.category = itemClass.value?.category || ''
      loadExposures()
      // Initialize attributes after loading the class
      initializeAttributes()
    } catch (e) {
      if (request !== formRequest) return
      console.warn('Failed to fetch item data or class', e)
      classFailed.value = !classRead.value
      loadExposures()
    } finally {
      if (request === formRequest) classLoading.value = false
    }
  }
  // Reads the class only, so unsaved edits stay. Its line goes once the class is there: focus goes to the open tab.
  const retryClass = async () => {
    const request = ++formRequest
    classLoading.value = true
    await readClass(request)
    if (request === formRequest && !classFailed.value) void focusOpenTab()
  }

  // Confirm-on-remove state for Controls/Data unlinking. Adds bypass the dialog.
  const showRemoveControlDialog = ref(false)
  const showRemoveDataItemDialog = ref(false)
  // The controls an untick removes: one is named, several are counted (the header box unticks a whole page).
  const pendingRemoveControlIds = ref<string[]>([])
  const removeControlTitle = computed(() => (pendingRemoveControlIds.value.length > 1 ? 'Remove controls' : 'Remove control'))
  const removeControlMessage = computed(() => {
    const ids = pendingRemoveControlIds.value
    if (ids.length > 1) return `Remove ${ids.length} controls from this element?`
    const name = flowStore.controls.find(c => c.id === ids[0])?.name ?? ids[0] ?? ''
    return `Remove control '${name}' from this element?`
  })
  const pendingRemoveDataItemIds = ref<string[]>([])
  const pendingRemovalProposedValue = ref<string[]>([])

  // The ticked ids the Data and Controls tables show, as a copy of the element's list; the element is the store's and is
  // not written here. A row's box shows only this list, so after a cancelled removal it is ticked as it was.
  const selectedDataItemIds = computed<string[]>(() => [...(selectedItem.value?.data?.dataItems || [])])
  const selectedControlIds = computed<string[]>(() => [...(selectedItem.value?.data?.controls || [])])

  const updateSelectedDataItemIds = (value: string[]) => {
    if (!selectedItem.value?.data) return
    const currentIds: string[] = selectedItem.value.data.dataItems || []
    const removed = currentIds.filter(id => !value.includes(id))
    if (removed.length === 0) {
      // Pure add — auto-save. saveItem() (not saveAll()) because saveAll gates on
      // dirtyTabs.has('general'), and toggling a checkbox doesn't mark general dirty.
      //
      // The list is NOT written onto the selection here. The store applies it, and it has to be the
      // one to do it: it reads what the list held before the edit to work out what changed, and an
      // edit applied behind its back would make that read return the new value — an empty change, and
      // an attachment that is never written.
      saveItem({ dataItems: value })
      return
    }
    // Every removed item is named: a page's header checkbox removes many at once.
    pendingRemoveDataItemIds.value = removed
    pendingRemovalProposedValue.value = value
    showRemoveDataItemDialog.value = true
  }

  const initializeControls = () => {
    try {
      if (selectedItem.value?.data?.controls && Array.isArray(selectedItem.value.data.controls)) {
        controls.value = flowStore.controls.filter(control =>
          selectedItem.value!.data.controls.includes(control.id)
        )
      } else {
        controls.value = []
      }
    } catch (error) {
      console.warn('Error initializing controls:', error)
      controls.value = []
    }
  }

  const updateSelectedControlIds = (value: string[]) => {
    try {
      if (!selectedItem.value?.data) return
      const currentIds: string[] = selectedItem.value.data.controls || []
      const removed = currentIds.filter(id => !value.includes(id))
      if (removed.length === 0) {
        // Pure add — auto-save via saveItem (not saveAll, which gates on general-tab dirty). The
        // store applies the list; see updateSelectedDataItemIds for why it must.
        saveItem({ controls: value })
        return
      }
      pendingRemoveControlIds.value = removed
      pendingRemovalProposedValue.value = value
      showRemoveControlDialog.value = true
    } catch (error) {
      console.warn('Error updating selected control IDs:', error)
    }
  }

  const onRemoveControlConfirmed = () => {
    if (selectedItem.value?.data) {
      // The proposed value is read into the save before the reset below: the argument is evaluated
      // at call time and saveItem runs synchronously into the store's merge, and the reset assigns
      // a fresh array to the ref rather than emptying this one.
      saveItem({ controls: pendingRemovalProposedValue.value })
    }
    showRemoveControlDialog.value = false
    pendingRemoveControlIds.value = []
    pendingRemovalProposedValue.value = []
  }

  const onRemoveControlCanceled = () => {
    showRemoveControlDialog.value = false
    pendingRemoveControlIds.value = []
    pendingRemovalProposedValue.value = []
  }

  const onRemoveDataItemConfirmed = () => {
    if (selectedItem.value?.data) {
      saveItem({ dataItems: pendingRemovalProposedValue.value })
    }
    showRemoveDataItemDialog.value = false
    pendingRemoveDataItemIds.value = []
    pendingRemovalProposedValue.value = []
  }

  const onRemoveDataItemCanceled = () => {
    showRemoveDataItemDialog.value = false
    pendingRemoveDataItemIds.value = []
    pendingRemovalProposedValue.value = []
  }

  const updateSelectedControls = (value: Control[]) => {
    try {
      const newControls = value.filter(control => !controls.value.some(c => c.id === control.id))
      controls.value.push(...newControls)
      const newSelectedControlIds = controls.value.map(control => control.id)
      if (selectedItem.value?.data) {
        saveItem({ controls: newSelectedControlIds })
      }
    } catch (error) {
      console.warn('Error updating selected controls:', error)
    }
  }

  const deleteNode = () => {
    if (selectedItem.value && selectedItem.value !== flowStore.defaultBoundary) {
      if (isNode(selectedItem.value)) {
        showNodeDeleteDialog.value = true
      } else if (isEdge(selectedItem.value)) {
        showEdgeDeleteDialog.value = true
      }
    }
  }

  // The control / data-item links a caller is changing, named so they travel in `updates`.
  //
  // A control id is optional on the shared Control type — a split-file model may carry a reference by
  // name alone — so a list built from control objects can hold an undefined entry. It travels here
  // exactly as it does today: an id that never resolves is a hazard where the mutation is built, not
  // something to quietly drop on the way there.
  type LinkEdit = { controls?: (string | undefined)[], dataItems?: string[] }

  // A save sends what the user actually changed, and nothing else.
  //
  // `updates` is the only part of the payload that states intent; the rest is the element as this
  // client last loaded it. So a link edit must be NAMED here rather than left to ride a whole-object
  // send — and for the same reason the General fields are each gated on having moved. Naming a field
  // the user did not touch asserts this client's load-time copy over whatever anybody else has
  // written since, which reverts their edit with no error to either party: ticking a control used to
  // undo a peer's rename, and a crown-jewel toggle used to undo their description.
  //
  // THE SELECTION IS THE BASELINE, and no second copy of it is kept. `updateForm` and
  // `resetPendingFormDataFromSelectedItem` seed the form from `selectedItem`, and the store re-pins
  // `selectedItem` from the server's answer after every save — so it already holds exactly "what this
  // client last loaded", moving forward as writes land. The `|| ''` normalisation mirrors that
  // seeding: without it a null description would read as an edit on every save, forever.
  //
  // `data` stays present even when it ends up empty. `editPaths` gives an object with no keys no
  // path at all, so the projection narrows to the id and a no-op save stays a no-op instead of
  // widening back to the whole element. The call is still made: it is what clears a fresh draft.
  //
  // Both branches take the links — the Data and Controls tabs render for a data flow just as they do
  // for a node, and dt-core reads the association off the merged edge as it does off the merged node.
  //
  // `reload: false` leaves the form as it is, for a caller that saves more before it reloads the form once.
  const saveItem = async (links?: LinkEdit, { reload = true }: { reload?: boolean } = {}): Promise<boolean> => {
    if (!selectedItem.value) return false
    let res = false
    // What this save sends from the General tab; an edit made while it is in flight keeps the tab dirty. Compared field
    // by field, since a class or model pick also replaces pendingFormData, and crown jewel is a ref of its own (a
    // toggle in flight must keep the form from reloading over it).
    const sentGeneral = { name: pendingFormData.value.name, description: pendingFormData.value.description, crownJewel: crownJewel.value }

    // Captured before the await: a node still mid-creation has its edit safely
    // deferred (applied once the create resolves), not persisted now — so the
    // success toast below must not claim outright success for it.
    const deferred = isNode(selectedItem.value) && flowStore.isPendingNode(selectedItem.value.id)

    if (isNode(selectedItem.value)) {
      const loaded = selectedItem.value.data
      res = await flowStore.updateNode({
        nodeId: selectedItem.value.id,
        updates: {
          data: {
            ...(pendingFormData.value.name !== (loaded.label || '') && { label: pendingFormData.value.name }),
            ...(pendingFormData.value.description !== (loaded.description || '') && { description: pendingFormData.value.description }),
            ...(crownJewel.value !== (loaded?.crownJewel === true) && { crownJewel: crownJewel.value }),
            ...links,
          },
        },
      })
    } else if (isEdge(selectedItem.value)) {
      const loadedLabel = typeof selectedItem.value.label === 'string' ? selectedItem.value.label : ''
      const loadedDescription = selectedItem.value.data?.description || ''
      res = await flowStore.updateDataFlow({
        edgeId: selectedItem.value.id,
        updates: {
          ...(pendingFormData.value.name !== loadedLabel && { label: pendingFormData.value.name }),
          data: {
            ...(pendingFormData.value.description !== loadedDescription && { description: pendingFormData.value.description }),
            ...links,
          },
        },
      })
    }

    if (res) {
      const generalUnchanged =
        pendingFormData.value.name === sentGeneral.name &&
        pendingFormData.value.description === sentGeneral.description &&
        crownJewel.value === sentGeneral.crownJewel
      if (generalUnchanged) clearDirty('general')
      if (isFreshlyCreated.value) emit('clear-freshly-created')
      showSnackbar(
        deferred ? 'Changes will be applied once the item finishes saving' : 'Item updated successfully',
        deferred ? 'info' : 'success',
      )
      if (reload) reloadFormIfClean()
    } else {
      // Buffer stays dirty so the user can retry without losing their edit.
      showSnackbar('Failed to update item', 'error')
    }
    return res
  }

  // Crown jewel is a direct action: flip the flag and persist immediately (it
  // rides saveItem's data payload through to Component.crownJewel).
  const onCrownJewelToggle = async (value: boolean) => {
    crownJewel.value = value
    await saveItem()
  }

  // Reload the form from the element after a save, unless an edit is still unsaved: the reload would reset it, so a
  // failed save, or an edit made while a save was in flight, would be lost. The controls list is reseeded either
  // way, since a link save changes it.
  const reloadFormIfClean = () => {
    if (dirtyTabs.value.size === 0) updateForm()
    else initializeControls()
  }

  // Event handlers
  // Asked for with Save or Enter, or by leaving a field on the General tab, which says nothing about an invalid one: the
  // field itself does, and the user may be on the way to another tab.
  // Kept while it runs: leaving a field for another element saves it and moves the selection in one click.
  let runningSave: Promise<boolean> | null = null
  const onSubmit = ({ asked = false }: { asked?: boolean } = {}) => {
    const save = saveAll({ showInvalid: asked }).finally(() => {
      if (runningSave === save) runningSave = null
    })
    runningSave = save
  }
  // Whether something is unsaved once the save that is running has ended.
  const dirtyAfterRunningSave = async () => {
    try {
      await runningSave
    } catch {
      // Whatever it did not save is still dirty.
    }
    return isDirty.value
  }

  // Saves every dirty tab. `reload: false` is for a caller that reloads the form itself afterwards.
  // Returns whether every save it ran succeeded.
  // `showInvalid` is for a save the user asked for: the field that stops it may be on a tab that is not open.
  const saveAll = async ({ reload = true, showInvalid = false }: { reload?: boolean, showInvalid?: boolean } = {}): Promise<boolean> => {
    if (!form.value) return false
    const { valid: isValid } = await form.value.validate()
    if (!isValid) {
      if (showInvalid) {
        tab.value = 'general'
        showSnackbar('Please fix the highlighted fields before saving.', 'warning')
      }
      return false
    }

    // Commit cheaper General first, then Attributes — independent calls; partial success leaves the cheaper edit in place.
    // Fresh drafts always commit General even with no user edits — that's the path that emits
    // clear-freshly-created and transitions the node out of draft state.
    // The General save's form reload waits for the other saves: run alongside them, it would read the attributes
    // before their save commits, and reset the zoning edit that is still to be saved.
    let generalSaved = false
    let allSaved = true
    if (dirtyTabs.value.has('general') || isFreshlyCreated.value) {
      generalSaved = await saveItem(undefined, { reload: false })
      allSaved &&= generalSaved
    }
    if (dirtyTabs.value.has('attributes')) {
      allSaved = (await saveAttributes()) && allSaved
    }
    if (dirtyTabs.value.has('zoning')) {
      allSaved = (await saveZoning()) && allSaved
    }
    if (reload && generalSaved) reloadFormIfClean()
    return allSaved
  }

  const resetPendingFormDataFromSelectedItem = () => {
    if (!selectedItem.value) return
    if (isNode(selectedItem.value)) {
      pendingFormData.value.name = selectedItem.value.data.label || ''
      pendingFormData.value.description = selectedItem.value.data.description || ''
      crownJewel.value = selectedItem.value.data?.crownJewel === true
    } else if (isEdge(selectedItem.value)) {
      pendingFormData.value.name = typeof selectedItem.value.label === 'string' ? selectedItem.value.label : ''
      pendingFormData.value.description = selectedItem.value.data?.description || ''
    }
  }

  // Put the class or model pick back to what the element is bound to, leaving the other unsaved edits alone.
  const resetPendingPickFromBinding = () => {
    pendingFormData.value.class = itemClass.value?.id || ''
    pendingFormData.value.model = representedModel.value?.id || ''
    pendingFormData.value.modelName = representedModel.value?.name || ''
    if (itemClass.value || isEdge(selectedItem.value)) isFromClass.value = true
    else if (representedModel.value) isFromClass.value = false
  }

  const resetPendingAttributesFromLoaded = () => {
    // Authoritative reload from the backend — bypasses the in-memory snapshot so we don't have
    // to reason about JsonForms reference sharing with lastLoadedAttributes.
    initializeAttributes()
  }

  const revertPending = () => {
    resetPendingFormDataFromSelectedItem()
    resetPendingAttributesFromLoaded()
    seedZoningFromSelected()
    clearAllDirty()
  }

  // What a class or model change applies, and to which element: the pick, whether the element is to follow a class
  // or a model, and the class and the model it was bound to when picked.
  type ClassChangeTarget = Pick<FormData, 'class' | 'model' | 'modelName'> & {
    fromClass: boolean
    elementId?: string
    boundClassId?: string
    boundModelId?: string
  }
  const currentClassChangeTarget = (): ClassChangeTarget => ({
    class: pendingFormData.value.class,
    model: pendingFormData.value.model,
    modelName: pendingFormData.value.modelName,
    fromClass: isFromClass.value,
    elementId: selectedItem.value?.id,
    boundClassId: itemClass.value?.id,
    boundModelId: representedModel.value?.id,
  })
  // Whether the selection is still the element the target was taken for. A node created moments ago may have
  // swapped its temporary id for its real one meanwhile; that is still the same element.
  const targetsSelection = (target: ClassChangeTarget) =>
    !!target.elementId && !!selectedItem.value &&
    flowStore.getRealNodeId(target.elementId) === flowStore.getRealNodeId(selectedItem.value.id)

  const proceedWithClassChange = async (target: ClassChangeTarget = currentClassChangeTarget()) => {
    let res: ChangeElementBindingResult | null = null
    // Defence in depth: never apply one element's pick to another (onClassChangeCommit checks first).
    if (!targetsSelection(target)) return

    if (target.class &&
      selectedItem.value &&
      target.fromClass &&
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore - Complex type inference issue
      (isNode(selectedItem.value) || isEdge(selectedItem.value))
    ) {
      // Class change
      if (isNode(selectedItem.value)) {
        res = await flowStore.updateNodeClass({
          nodeId: selectedItem.value.id,
          classId: target.class,
        })
      } else if (isEdge(selectedItem.value)) {
        res = await flowStore.updateDataFlowClass({
          dataFlowId: selectedItem.value.id,
          classId: target.class,
        })
      }
      if (res?.success) {
        if (isFreshlyCreated.value) emit('clear-freshly-created')
        const toast = emitBindingChangeFeedback(res, { kind: 'exposures' })
        if (toast) showSnackbar(toast.message, toast.color)
      } else {
        const toast = emitBindingChangeFeedback(res, { kind: 'exposures' })
        showSnackbar(toast?.message ?? 'Failed to update class', 'error')
      }
      updateForm()
    } else if (
      !target.class &&
      target.boundClassId &&
      target.fromClass &&
      selectedItem.value &&
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore - Complex type inference issue
      (isNode(selectedItem.value) || isEdge(selectedItem.value))
    ) {
      // Class removal (unassign). Only the Remove-class flow clears formData.class
      // while a class is still bound — the picker flow always sets it. The store
      // sends a NONE rebind; the backend sweeps auto-generated exposures.
      if (isNode(selectedItem.value)) {
        res = await flowStore.updateNodeClass({
          nodeId: selectedItem.value.id,
          classId: null,
        })
      } else if (isEdge(selectedItem.value)) {
        res = await flowStore.updateDataFlowClass({
          dataFlowId: selectedItem.value.id,
          classId: null,
        })
      }
      if (res?.success) {
        if (isFreshlyCreated.value) emit('clear-freshly-created')
        const toast = emitBindingChangeFeedback(res, { kind: 'exposures', transition: 'class-removed' })
        if (toast) showSnackbar(toast.message, toast.color)
      } else {
        const toast = emitBindingChangeFeedback(res, { kind: 'exposures' })
        showSnackbar(toast?.message ?? 'Failed to remove class', 'error')
      }
      updateForm()
    } else if (
      target.model &&
      selectedItem.value &&
      isNode(selectedItem.value)
    ) {
      // Model change
      if (isNode(selectedItem.value)) {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore - Complex type inference issue
        res = await flowStore.updateRepresentedModel({
          nodeId: selectedItem.value.id,
          modelId: target.model,
        })
      }
      if (res?.success) {
        if (isFreshlyCreated.value) emit('clear-freshly-created')
        const toast = emitBindingChangeFeedback(res, {
          kind: 'exposures',
          transition: 'class-to-model',
          modelName: target.modelName,
        })
        if (toast) showSnackbar(toast.message, toast.color)
      } else {
        const toast = emitBindingChangeFeedback(res, { kind: 'exposures' })
        showSnackbar(toast?.message ?? 'Failed to update represented model', 'error')
      }
      updateForm()
    } else if (
      !target.model &&
      target.boundModelId &&
      !target.fromClass &&
      selectedItem.value &&
      isNode(selectedItem.value)
    ) {
      // Model removal. As for a class: only Remove clears formData.model while a model is still bound, and the store's
      // NONE rebind takes away either.
      res = await flowStore.updateNodeClass({ nodeId: selectedItem.value.id, classId: null })
      const toast = emitBindingChangeFeedback(res, { kind: 'exposures', transition: 'model-removed' })
      if (res?.success) {
        if (toast) showSnackbar(toast.message, toast.color)
      } else {
        showSnackbar(toast?.message ?? 'Failed to remove the model', 'error')
      }
      updateForm()
    } else {
      console.warn('Invalid class or model')
      showSnackbar('Nothing to change: no class or model was picked.', 'warning')
      updateForm()
    }
  }

  const onClassChangeCommit = async () => {
    // The pick is taken before the saves. The change reloads the form itself.
    const target = currentClassChangeTarget()
    // If anything else is dirty, commit it first; on commit failure, bail out and surface the failure.
    if (isDirty.value) {
      const allSaved = await saveAll({ reload: false })
      if (isDirty.value) {
        // Either a save failed, or an edit was made while they ran; the change waits for a clean form either way.
        if (allSaved) showSnackbar('An edit was made while saving; the class change was not applied. Choose it again.', 'warning')
        else showSnackbar('Could not commit pending edits; class change cancelled.', 'error')
        resetPendingPickFromBinding()
        return
      }
    }
    // The selection can move while the edits are saved; the change was confirmed for the element it was picked on.
    if (!targetsSelection(target)) {
      showSnackbar('The selection changed while saving; class change cancelled.', 'warning')
      return
    }
    await proceedWithClassChange(target)
  }

  const onClassChangeDiscard = async () => {
    resetPendingFormDataFromSelectedItem()
    resetPendingAttributesFromLoaded()
    clearAllDirty()
    await proceedWithClassChange()
  }

  const onClassChangeCancel = () => {
    // User backed out — revert any class/model picker change in the buffer, and only that.
    resetPendingPickFromBinding()
  }

  const onNodeDelete = () => {
    // Close before emitting: the parent owns the actual delete, so nothing else
    // resets this flag and a stuck 'true' would stop the dialog reopening.
    showNodeDeleteDialog.value = false
    if (!selectedItem.value) return
    emit('delete:node')
  }

  const onEdgeDelete = () => {
    showEdgeDeleteDialog.value = false
    if (!selectedItem.value) return
    emit('delete:edge')
  }

  const onOpenModel = (modelId: string) => {
    emit('openModel', modelId)
  }

  // Navigation guard: when dirty, intercept selection changes; snap back, prompt, defer to user.
  const showDiscardChangesDialog = ref(false)
  const pendingSelectionTarget = ref<Node | Edge | null>(null)
  // True while we're forcing selection back to the prior element so the watcher's re-fire is a no-op.
  let snappingBack = false
  // Counts the ways out asked for, so that only the last one is taken.
  let leaveRequest = 0

  watch(selectedItem, async (newValue, oldValue) => {
    if (newValue === oldValue) return
    if (snappingBack) {
      snappingBack = false
      return
    }
    // The store re-refs selectedItem to a fresh object after our own save (same id, new ref).
    // That's not a navigation, so don't gate it — and don't re-run updateForm either, since
    // the save that caused it reloads the form when the form needs it (saveItem, saveAll after all of its saves, or
    // the class change). Only its zoning is taken: the Zoning overview saves that without this window.
    if (newValue && oldValue && newValue.id === oldValue.id) {
      takeStoredZoning(oldValue)
      return
    }
    if (isDirty.value && oldValue !== null) {
      pendingSelectionTarget.value = newValue
      snappingBack = true
      flowStore.setSelectedItem({ item: oldValue })
      const waiting = ++leaveRequest
      const dirty = runningSave ? await dirtyAfterRunningSave() : true
      // Another element was picked while waiting: that pick asks for itself.
      if (waiting !== leaveRequest) return
      if (dirty) showDiscardChangesDialog.value = true
      else goToPending()
      return
    }
    // This element was picked last: an earlier pick that still waits for a save is dropped.
    leaveRequest++
    pendingSelectionTarget.value = null
    loadNewSelection()
  })

  // Data holdings on one holding, asked from an item's holders list: with unsaved changes, the same question first.
  const pendingHoldings = ref<HoldingsView | null>(null)
  const onOpenHoldings = async (view: HoldingsView) => {
    if (isDirty.value) {
      const waiting = ++leaveRequest
      const dirty = runningSave ? await dirtyAfterRunningSave() : true
      if (waiting !== leaveRequest) return
      if (dirty) {
        pendingHoldings.value = view
        showDiscardChangesDialog.value = true
        return
      }
    }
    emit('open-holdings', view)
  }

  const onDiscardConfirmed = () => {
    showDiscardChangesDialog.value = false
    goToPending()
  }

  // Where the user was going, with whatever is unsaved dropped.
  const goToPending = () => {
    const holdings = pendingHoldings.value
    if (holdings) {
      pendingHoldings.value = null
      // The element stays selected: its form goes back to what the element holds, so a later Save never writes the
      // discarded edits.
      revertPending()
      emit('open-holdings', holdings)
      return
    }
    const target = pendingSelectionTarget.value
    pendingSelectionTarget.value = null
    clearAllDirty()
    flowStore.setSelectedItem({ item: target })
    // The watcher fires on the new selection; isDirty is now false so it falls through to loadNewSelection().
  }

  // Saved first, then the same way on. A save that fails says why, and the element stays with its edits.
  const leaveSaving = ref(false)
  const onSaveAndLeave = async () => {
    leaveSaving.value = true
    let saved = false
    try {
      saved = await saveAll({ reload: false, showInvalid: true })
    } finally {
      leaveSaving.value = false
    }
    if (saved && !isDirty.value) onDiscardConfirmed()
    else onDiscardCanceled()
  }

  const onDiscardCanceled = () => {
    showDiscardChangesDialog.value = false
    pendingSelectionTarget.value = null
    pendingHoldings.value = null
    // Selection is already snapped back to the prior element; nothing else to do.
  }

  // A TAB ASKED FOR ONE ELEMENT, from a name followed in a dialog that has closed: taken once the element is selected,
  // with focus on the tab. It waits and is dropped as a holder's request below, for the same reasons.
  const focusInWindow = async (selector: string) => {
    await nextTick()
    const card = windowCard.value
    const root = card instanceof HTMLElement ? card : card?.$el
    root?.querySelector<HTMLElement>(selector)?.focus()
  }
  const focusTab = (of: SettingsTab) => focusInWindow(`[data-settings-tab="${of}"]`)
  const focusOpenTab = () => focusInWindow('[role="tab"][aria-selected="true"]')
  const takeElementTab = (requested: SettingsTab) => {
    const shown = isSettingsTabShown(requested, selectedItem.value, flowStore.defaultBoundaryId)
    if (shown) tab.value = requested
    emit('requested-tab-applied')
    if (shown) void focusTab(requested)
  }
  watch(() => [props.requestedTab, props.requestedTabElement, selectedItem.value?.id, pendingSelectionTarget.value?.id] as const, ([requested, element, selectedId, pendingId]) => {
    if (!requested || !element) return
    if (selectedId === element) takeElementTab(requested)
    else if (pendingId !== element) emit('requested-tab-applied')
  }, { immediate: true })
  // What no check has looked at, said over the findings. An element that stands for a model has no class to look for, nor
  // has the model's root.
  const notAssessed = computed(() => {
    const unasked = representedModel.value !== null || selectedItem.value?.id === flowStore.defaultBoundaryId
    return notAssessedOf(selectedItem.value, {
      edges: flowStore.edges,
      hasClass: classRead.value && !unasked ? itemClass.value !== null : null,
    })
  })
  const onLinkData = () => {
    tab.value = 'data'
    void focusTab('data')
  }
  // A flow's name in the expanded view: the view closes, then the editor selects the flow. Unsaved changes here are asked
  // about by the selection guard above.
  const onOpenFlow = async (flowId: string) => {
    await onLinkValuesClosed()
    emit('open-flow', flowId)
  }

  // A LINK ONTO A HOLDER'S DATA TAB. Declared after the selection guard above, and at the default (pre) flush, not
  // sync: on a selection change both run, and this one must see what the guard made of it (the snap-back, and the
  // target it keeps while it asks), never the selection for the moment before the snap-back.
  // - The selection is the holder: the Data tab takes the request, as a new object every time.
  // - The guard is asking about a move to the holder: the request waits; Discard selects the holder, Cancel drops it.
  // - Otherwise the request is dropped: nothing lands on another element.
  const dataRequest = ref<DataTabRequest | null>(null)
  let dataRequestHolder: string | null = null
  let dataRequestSeq = 0
  let takenRequest: typeof props.requestedData = null
  // The expanded view a taken request asks for, until the link fields are read.
  const pendingExpand = ref<{ holderId: string, itemId?: string, filter?: 'not-recorded', back?: BackLink } | null>(null)
  const asksExpand = (request: DataLink) => !!request.linkItem || !!request.linkFilter
  watch(() => [props.requestedData, selectedItem.value?.id, pendingSelectionTarget.value?.id] as const, ([request, selectedId, pendingId]) => {
    if (!request || request === takenRequest) return
    if (selectedId === request.holderId) {
      takenRequest = request
      dataRequest.value = { filter: request.filter, itemId: request.itemId, seq: ++dataRequestSeq }
      dataRequestHolder = request.holderId
      pendingExpand.value = asksExpand(request)
        ? { holderId: request.holderId, itemId: request.linkItem, filter: request.linkFilter, back: request.back }
        : null
      // A read of the link fields that failed earlier is tried again for the view the link asks for.
      if (pendingExpand.value) void linkValuesStore.ensure(flowStore.modelId)
      tab.value = 'data'
      emit('requested-data-applied')
      return
    }
    if (pendingId === request.holderId) return
    takenRequest = request
    emit('requested-data-applied')
  }, { immediate: true })
  // The Data tab has landed: the expanded view, when asked for, opens over it once the link fields are read. What the
  // landing could not do goes up on its own (`link-message`), so the editor says it beside its way back.
  const onDataRequestApplied = () => { dataRequest.value = null }
  watch(() => [pendingExpand.value, dataRequest.value, linkValuesStore.contributionsStatus] as const, ([expand, landing, status]) => {
    if (!expand || landing) return
    if (status === 'error') {
      pendingExpand.value = null
      emit('link-message', 'Holding details could not be read.')
      return
    }
    if (status !== 'ready') return
    pendingExpand.value = null
    const holder = selectedItem.value
    const columns = holder?.id === expand.holderId ? linkValuesStore.columnsFor(holder) : []
    if (columns.length === 0) {
      emit('link-message', 'Data holdings are not available here: no module that records them is loaded.')
      return
    }
    onOpenLinkValues({
      itemId: expand.itemId,
      filter: expand.filter,
      opener: expand.itemId ? { kind: 'cell', key: columns[0].key } : { kind: 'expand' },
      back: props.backDismissed ? undefined : expand.back,
    })
  })
  // Another element selected: what the link asked of the holder no longer applies.
  watch(() => selectedItem.value?.id, id => {
    if (dataRequest.value && id !== dataRequestHolder) dataRequest.value = null
    if (pendingExpand.value && id !== pendingExpand.value.holderId) pendingExpand.value = null
  })
  // The way back is carried by the expanded view while one is mounted with it: the editor shows it nowhere else then.
  watch(() => !!(linkValuesRequest.value?.back && linkValuesHolder.value), carried => emit('back-carried', carried))

  const discardFreshlyCreated = async () => {
    if (!selectedItem.value || !isFreshlyCreated.value) return
    const item = selectedItem.value
    // Clear dirty BEFORE the delete so the store's selectedItem change mid-await doesn't trip
    // the navigation guard — the user has already given their intent by clicking "Discard new".
    clearAllDirty()
    if (isNode(item)) {
      if (item.type === 'BOUNDARY') {
        await flowStore.deleteBoundaryNode({ boundaryId: item.id })
      } else {
        await flowStore.deleteComponentNode({ componentId: item.id })
      }
    } else if (isEdge(item)) {
      await flowStore.deleteDataFlow({ dataFlowId: item.id })
    }
    flowStore.setSelectedItem({ item: null })
    emit('clear-freshly-created')
  }

  const onWindowKeydown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !isFreshlyCreated.value) return
    // While any Vuetify dialog / overlay is open, Escape belongs to the topmost overlay
    // (it closes the dialog). Don't also discard the fresh draft underneath.
    if (document.querySelector('.v-overlay--active')) return
    discardFreshlyCreated()
  }
  onMounted(() => window.addEventListener('keydown', onWindowKeydown))
  onUnmounted(() => {
    window.removeEventListener('keydown', onWindowKeydown)
  })
  
  loadNewSelection()

  // Test seam — the attribute save and its baseline, asserted by SettingsWindow.namedEdits.test.ts and
  // SettingsWindow.classLoading.test.ts and SettingsWindow.classChangeCommit.test.ts.
  defineExpose({ saveAttributes, onAttributesChanged, isDirty, lastLoadedAttributes, storedAttributeKeys, pendingAttributes, itemClass })
</script>

<template>
  <!-- eslint-disable vue/no-lone-template -->
  <!-- eslint-disable vue/attribute-hyphenation -->
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <v-card
    ref="windowCard"
    class="settings-window-card"
    flat
    tabindex="-1"
    @keydown.esc="emit('update:open-settings', false)"
  >
    <v-form ref="form" v-model="valid" @submit.prevent="onSubmit({ asked: true })">
      <DialogBody class="settings-body" flush>
        <!-- Vertical tabs, as wide as the widest; the tab content takes the rest. -->
        <template #side>
          <v-tabs v-model="tab" color="secondary" direction="vertical">
            <v-tab prepend-icon="mdi-cog-outline" value="general">
              General<span v-if="dirtyTabs.has('general')" class="dirty-dot" aria-label="Unsaved changes">●</span>
            </v-tab>
            <v-tab v-if="showZoningTab" prepend-icon="mdi-shield-lock-outline" value="zoning">
              Zoning<span v-if="dirtyTabs.has('zoning')" class="dirty-dot" aria-label="Unsaved changes">●</span>
            </v-tab>
            <v-tab data-settings-tab="attributes" prepend-icon="mdi-tune-vertical" value="attributes">
              Attributes<span v-if="dirtyTabs.has('attributes')" class="dirty-dot" aria-label="Unsaved changes">●</span>
            </v-tab>
            <v-tab class="data-tab" data-settings-tab="data" prepend-icon="mdi-database-outline" value="data">
              Data<LinkGapCount :count="dataGapCount" /><span v-if="dirtyTabs.has('data')" class="dirty-dot" aria-label="Unsaved changes">●</span>
            </v-tab>
            <v-tab prepend-icon="mdi-shield-sword-outline" value="controls">
              Controls<span v-if="dirtyTabs.has('controls')" class="dirty-dot" aria-label="Unsaved changes">●</span>
            </v-tab>
            <v-tab prepend-icon="mdi-bug-outline" value="exposures">
              Exposures<StaleBadge :count="exposureStaleCount" /><PendingBadge :count="exposurePendingCount" /><span v-if="dirtyTabs.has('exposures')" class="dirty-dot" aria-label="Unsaved changes">●</span>
            </v-tab>
          </v-tabs>
        </template>

          <div v-if="classFailed" class="class-error d-flex align-center ga-2 pa-3 text-body-small" role="alert">
            <span class="text-error">Could not read the class of this element</span>
            <v-btn color="secondary" :loading="classLoading" size="small" variant="text" @click="retryClass">Try again</v-btn>
          </div>
          <v-tabs-window v-model="tab" class="settings-window">
            <v-tabs-window-item value="general">
              <div class="settings-general">
                <SettingsGeneralTab
                  :formData="pendingFormData"
                  :hasDirtyEdits="isDirty"
                  :isFromClass="isFromClass"
                  :crownJewel="crownJewel"
                  :itemClass="itemClass"
                  :representedModel="representedModel"
                  :classLoading="classLoading || classFailed"
                  @class-change-cancel="onClassChangeCancel"
                  @class-change-commit="onClassChangeCommit"
                  @class-change-discard="onClassChangeDiscard"
                  @openModel="onOpenModel"
                  @saveItem="onSubmit()"
                  @update:formData="onPendingFormDataUpdate"
                  @update:isFromClass="isFromClass = $event"
                  @update:crownJewel="onCrownJewelToggle"
                />
              </div>
            </v-tabs-window-item>

            <v-tabs-window-item v-if="showZoningTab" value="zoning">
              <SettingsZoningTab
                :zoning="pendingZoning"
                :boundaryId="selectedItem?.id ?? ''"
                @update:zoning="onPendingZoningUpdate"
              />
            </v-tabs-window-item>

            <v-tabs-window-item value="attributes">
              <div ref="attributesRoot" class="attributes-tab">
                <div v-if="attributesFailed" class="attributes-error d-flex align-center ga-2 pa-3 text-body-small" role="alert">
                  <span class="text-error">Could not read the attributes of this element</span>
                  <v-btn color="secondary" size="small" variant="text" @click="retryAttributes">Try again</v-btn>
                </div>
                <FlowAnswersOffer
                  v-if="selectedItem && isEdge(selectedItem)"
                  ref="flowAnswersOffer"
                  :flow-id="selectedItem.id"
                  :notify="showSnackbar"
                  @dismissed="focusTab('attributes')"
                />
                <!-- Not over answers that were never read: the line above says so instead. -->
                <SettingsAttributesTab
                  v-if="!attributesFailed"
                  :answers="pendingAttributes"
                  :itemClass="itemClass"
                  :loading="attributesFormLoading"
                  :notice="selectedItem ? '' : 'Select an element on the canvas to see its settings.'"
                  :schema="attributesSchema"
                  :templateWarning="attributesTemplateWarning"
                  :uischema="attributesUiSchema"
                  @open="(category?: number) => openAttributes(category === undefined ? null : { category })"
                />
              </div>
            </v-tabs-window-item>

            <v-tabs-window-item value="data">
              <SettingsDataTab
                :request="dataRequest"
                :selectedDataItemIds="selectedDataItemIds"
                :selectedItem="selectedItem"
                @request-applied="onDataRequestApplied"
                @update:selectedDataItemIds="updateSelectedDataItemIds"
                @update:snackBar="emit('update:snackBar', $event)"
                @open-link-values="onOpenLinkValues"
                @open-holdings="onOpenHoldings"
              />
            </v-tabs-window-item>

            <v-tabs-window-item value="controls">
              <SettingsControlsTab
                :controls="controls"
                :selectedControlIds="selectedControlIds"
                :selectedItem="selectedItem"
                @update:addControls="updateSelectedControls"
                @update:selectedControlIds="updateSelectedControlIds"
              />
            </v-tabs-window-item>

            <v-tabs-window-item value="exposures">
              <div ref="exposuresRoot">
                <div v-if="exposuresFailed" class="exposures-error d-flex align-center ga-2 pa-3 text-body-small" role="alert">
                  <span class="text-error">Could not read the findings of this element</span>
                  <v-btn color="secondary" size="small" variant="text" @click="retryExposures">Try again</v-btn>
                </div>
                <!-- An action on a finding changes findings only: the lists are read again, and the form, with any
                     unsaved edit, is left alone. -->
                <SettingsExposuresTab
                  v-else
                  :exposures="exposures"
                  :not-assessed="notAssessed"
                  :open-answers="isEdge(selectedItem)"
                  :record-holdings="opensHoldings"
                  :selectedItem="selectedItem"
                  @link-data="onLinkData"
                  @open-answers="onOpenAnswers"
                  @open-holding="onExposureHolding"
                  @update:staleCount="exposureStaleCount = $event"
                  @update:pendingCount="exposurePendingCount = $event"
                  @updateForm="loadExposures"
                />
              </div>
            </v-tabs-window-item>
          </v-tabs-window>
      </DialogBody>
      <DialogFoot
        cancel-label=""
        :hint="isDirty || isFreshlyCreated ? '' : 'No changes to save'"
        :main-disabled="(!isDirty && !isFreshlyCreated) || isBoundarySaving"
        main-icon="mdi-content-save-outline"
        main-type="submit"
      >
        <template #start>
          <v-btn
            v-if="isFreshlyCreated"
            class="settings-discard"
            color="error"
            prepend-icon="mdi-close-circle-outline"
            variant="text"
            @click="discardFreshlyCreated"
          >Discard</v-btn>
          <!-- The model's own boundary holds everything else and is never deleted. -->
          <v-btn
            v-else-if="flowStore.selectedItem && flowStore.selectedItem !== flowStore.defaultBoundary"
            class="settings-delete"
            color="error"
            prepend-icon="mdi-trash-can-outline"
            variant="text"
            @click="deleteNode"
          >Delete</v-btn>
          <!-- Not offered before the element is saved. -->
          <AddIssueButton v-if="issueSubject" :subject="issueSubject" />
          <AddRiskButton v-if="riskSubject" :subject="riskSubject" />
        </template>
        <template #end>
          <!-- The press keeps the focus in the field: leaving the name or the description saves it, before the click. -->
          <v-btn
            v-if="isDirty"
            class="settings-revert"
            color="secondary"
            prepend-icon="mdi-undo"
            variant="text"
            @click="revertPending"
            @mousedown.prevent
          >Revert</v-btn>
        </template>
      </DialogFoot>
    </v-form>
  </v-card>

  <UnsavedChangesPrompt
    :changes="`changes to ${elementName(selectedItem) || 'this element'}`"
    save-label="Save & Continue"
    :saving="leaveSaving"
    :show="showDiscardChangesDialog"
    @discard="onDiscardConfirmed"
    @keep-editing="onDiscardCanceled"
    @save-and-close="onSaveAndLeave"
  />
  <ConfirmDeleteDialog
    v-if="showRemoveControlDialog"
    confirm-color="secondary"
    confirm-icon="mdi-link-variant-off"
    confirm-label="Unlink"
    icon="mdi-shield-remove-outline"
    :message="removeControlMessage"
    :show="showRemoveControlDialog"
    :title="removeControlTitle"
    @delete:canceled="onRemoveControlCanceled"
    @delete:confirmed="onRemoveControlConfirmed"
  />
  <ConfirmUnlinkDataDialog
    v-if="showRemoveDataItemDialog"
    :holder="selectedItem"
    :item-ids="pendingRemoveDataItemIds"
    mode="untick"
    :show="showRemoveDataItemDialog"
    @canceled="onRemoveDataItemCanceled"
    @confirmed="onRemoveDataItemConfirmed"
  />
  <ConfirmDeleteDialog
    v-if="showEdgeDeleteDialog"
    :message="`Delete ${elementName(selectedItem) || 'this flow'} from the model? This cannot be undone.`"
    title="Delete data flow"
    :show="showEdgeDeleteDialog"
    @delete:canceled="showEdgeDeleteDialog = false"
    @delete:confirmed="onEdgeDelete"
  />
  <ConfirmDeleteDialog
    v-if="showNodeDeleteDialog"
    :message="`Delete ${elementName(selectedItem) || 'this element'} from the model? This cannot be undone.`"
    title="Delete element"
    :show="showNodeDeleteDialog"
    @delete:canceled="showNodeDeleteDialog = false"
    @delete:confirmed="onNodeDelete"
  />
  <AttributesDialog
    v-if="showAttributesDialog"
    :show="showAttributesDialog"
    :item-class="itemClass"
    :item-id="selectedItem?.id ?? null"
    :item-name="elementName(selectedItem)"
    :attributes-data="pendingAttributes"
    :attributes-schema="attributesSchema"
    :attributes-ui-schema="attributesUiSchema"
    :attributes-loading="attributesFormLoading"
    :attributes-template-warning="attributesTemplateWarning"
    :flow-ends="flowEnds"
    :saving="attributesSaving"
    :start="attributesStart"
    :unsaved="dirtyTabs.has('attributes')"
    @attributes:save="onAttributesDialogSave"
    @attributes:save-and-close="onAttributesDialogSaveAndClose"
    @close="closeAttributes"
  />
  <LinkValuesDialog
    v-if="linkValuesRequest && linkValuesHolder"
    :back="linkValuesRequest.back"
    :holder="linkValuesHolder"
    :initial-filter="linkValuesRequest.filter"
    @leave="emit('link-leave')"
    :initial-item-id="linkValuesRequest.itemId"
    :initial-key="linkValuesRequest.opener?.kind === 'cell' ? linkValuesRequest.opener.key : linkValuesRequest.key"
    :opener="linkValuesRequest.opener?.kind ?? 'expand'"
    @close="onLinkValuesClosed"
    @open-flow="onOpenFlow"
    @update:snack-bar="emit('update:snackBar', $event)"
  />
</template>

<style>
@import '@jsonforms/vue-vuetify/lib/jsonforms-vue-vuetify.css';
</style>

<style scoped>
  /* The tabs' height comes from the frame (--settings-tab-height, set by the window's fixed height); 300px where none is given. */
  .settings-window {
    height: var(--settings-tab-height, 300px);
    overflow-y: hidden;
  }

  /* The window cuts off what is taller than it: General scrolls inside it, as the other tabs do in their own way. */
  .settings-general {
    height: var(--settings-tab-height, 300px);
    overflow-y: auto;
  }

  /* The table and, over it, when there is one, the offer to a server's other flows, which takes its height from the
     table: its rows scroll, so nothing is cut off. */
  .attributes-tab {
    display: flex;
    flex-direction: column;
    height: var(--settings-tab-height, 300px);
  }
  .attributes-tab :deep(.attributes-overview) {
    flex: 1 1 auto;
    height: auto;
    min-height: 0;
  }

  /* Closer to the title and the foot than in a dialog: the window's height is the canvas's loss. */
  .settings-body {
    margin: 8px 16px;
  }
  .settings-window :deep(.st-tab) {
    padding-left: 8px;
  }

  .dirty-dot {
    color: rgb(var(--v-theme-warning));
    font-size: 1.1em;
    margin-left: 0.25rem;
    line-height: 1;
  }

</style>
