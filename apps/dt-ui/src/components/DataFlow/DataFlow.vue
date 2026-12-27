<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, useAttrs, watch, Teleport } from 'vue'
  import { useTheme } from 'vuetify'
  import {
    type Connection,
    ConnectionMode,
    Controls,
    EdgeChangeset,
    MarkerType,
    NodeChangeset,
    type OnBeforeDelete,
    type PaddingWithUnit,
    type Rect,
    setupVueFlow,
    VueFlow,
  } from '@xyflow/vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { getId, getNewName, nodeTypes, useDragAndDrop } from '@/utils/dataFlowUtils'
  import { isKeyMove } from '@/utils/nodeMoves'
  import { snackbarColor } from '@/utils/snackbarColor'
  import {
    BACK_FOCUS, resolveBackLink, resolveDataLink, resolveEditorLink, resolveHoldingsLink,
    resolveItemLink, resolveLinkedDataItem,
  } from '@/utils/editorLink'
  import type { BackLink, DataLinkRequest, EditorLinkTarget, HoldingsView, SettingsTab } from '@/utils/editorLink'
  import { FLOW_ARROW_IN, FLOW_ARROW_OUT, neighbourhood, neighbourhoodCss, searchCss } from '@/utils/flowNeighbourhood'
  import type { CanvasSearchResult } from '@/utils/flowSearch'
  import CanvasSearch from '@/components/DataFlow/CanvasSearch.vue'
  import { useRoute, useRouter } from 'vue-router'

  import { useFlowStore } from '@/stores/flowStore'
  import DataFlowBackground from '@/components/DataFlow/DataFlowBackground.vue'
  import ProcessNode from '@/components/DataFlow/Nodes/ProcessNode.vue'
  import StoreNode from '@/components/DataFlow/Nodes/StoreNode.vue'
  import ExtEntNode from '@/components/DataFlow/Nodes/ExtEntNode.vue'
  import BoundaryNode from '@/components/DataFlow/Nodes/BoundaryNode.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import ConfirmEdgeRerouteDialog from '@/components/Dialogs/DataFlow/ConfirmEdgeRerouteDialog.vue'
  import ModelDialog from '@/components/Dialogs/Model/ModelDialog.vue'
  import LinkValuesOverviewDialog from '@/components/DataFlow/LinkValuesOverviewDialog.vue'
  import DataItemEditor, { type DataItemEditorOpen } from '@/components/Dialogs/DataFlow/DataItemEditor.vue'
  import LinkBackButton from '@/components/Dialogs/General/LinkBackButton.vue'
  import { useRecentModels } from '@/composables/useRecentModels'
  import { leaveTo, useLinkLeaveGuard } from '@/composables/useLinkLeaveGuard'

  interface SnackBar {
    show: boolean;
    message: string;
    color: string;
  }

  /** What a palette drag would drop: the node it would make, by its type and the area it would take. */
  interface DropGhost {
    id: string
    type: string
    rect: Rect
  }

  // A fit-view padding that frames as the editor always has. The padding was a fraction: the framed nodes were scaled to
  // the viewport divided by (1 + fraction). The canvas library reads a number as pixels, so the same frame is given as
  // the share of the viewport each side keeps free.
  const fitPadding = (fraction: number): PaddingWithUnit => `${((1 - 1 / (1 + fraction)) / 2) * 100}%`
  // The whole model, and one element or a flow's two ends.
  const MODEL_FIT_PADDING = fitPadding(0.1)
  const ELEMENT_FIT_PADDING = fitPadding(0.4)

  const showNodeDeleteDialog = ref(false)
  const showEdgeDeleteDialog = ref(false)
  const openSettings = ref(false)
  // Id of the most recently drag-dropped / connected element. SettingsWindow uses this to swap trash → "Discard new".
  const freshlyCreatedId = ref<string | null>(null)

  // This component renders the flow, so it sets the flow's store up: the instance here, the <VueFlow> below and the
  // palette's drag and drop (useDragAndDrop) all share it.
  const {
    onNodeDrag,
    onNodeDragStop,
    getIntersectingNodes,
    getInternalNode,
    getNodesBounds,
    onInit,
    onConnect,
    onNodeDoubleClick,
    onEdgeDoubleClick,
    getNodes,
    getEdges,
    addSelectedNodes,
    addSelectedEdges,
    screenToFlowPosition,
    fitView,
  } = setupVueFlow<Node, Edge>()

  // The canvas takes the app's light or dark theme, never the system's.
  const theme = useTheme()
  const colorMode = computed(() => (theme.global.current.value.dark ? 'dark' : 'light'))

  const {
    onDragOver,
    onDrop,
    onDragLeave,
    isDragOver,
    draggedType,
  } = useDragAndDrop()

  const route = useRoute()
  const modelId = ref<string | null>(route.query.id as string | null)
  // An editor link: `&element=<id>` selects and centres that element once the model has loaded, `&tab=<name>` also opens
  // its settings on that tab, and the link value parameters land on a holder's Data tab (and the expanded view on it).
  // Read once, like the model id, and applied to the first load of that model only: a later change of the query that
  // keeps the model applies nothing.
  const pendingLink = {
    element: route.query.element,
    tab: route.query.tab,
    dataFilter: route.query.dataFilter,
    dataItem: route.query.dataItem,
    linkItem: route.query.linkItem,
    linkFilter: route.query.linkFilter,
    view: route.query.view,
    group: route.query.group,
  }
  const linkedModelId = modelId.value
  let linkApplied = false
  const requestedTab = ref<SettingsTab | null>(null)
  // The one element that tab is asked for, when a flow's name was followed.
  const requestedTabElement = ref<string | null>(null)
  const onRequestedTabApplied = () => {
    requestedTab.value = null
    requestedTabElement.value = null
  }
  // What the link asks of a holder's Data tab: a new object for every link; cleared once the settings window took it.
  const requestedData = ref<DataLinkRequest | null>(null)
  const showModelDialog = ref(false)
  const showHoldings = ref(false)
  // What a link or a return asks of the Data holdings dialog it opens: set by openHoldingsLink, and cleared when the
  // rail opens it and by openModel, so the rail opens it with the default view.
  const holdingsLink = ref<{ initialView: HoldingsView, back?: BackLink, landing: boolean } | null>(null)
  // The Data holdings view as it was when a holder's name was followed: "Back to Data holdings" opens it so again.
  const returnView = ref<HoldingsView | null>(null)
  const router = useRouter()

  // THE WAY BACK to the module view the link came from. Resolved now, whatever the model does. It shows in one place:
  // in a view that carries it while one is open with it (`backCarried`), else in its own snackbar, once the link has
  // settled (the latest load ended, or there is no model to load). Only the snackbar's dismiss ends it. While a leave a
  // view started is under way it shows nowhere, so it does not flash up between the view's close and the leave; a
  // leave that fails or is cancelled gives it back.
  const backLink = resolveBackLink(route.query.back, to => router.resolve(to))
  // The expanded view says when it carries Back (through the settings window); the Data holdings dialog carries it
  // whenever it is open with it, which this component knows itself.
  const backCarriedByExpanded = ref(false)
  const backCarriedByHoldings = computed(() => showHoldings.value && !!holdingsLink.value?.back)
  const backCarried = computed(() => backCarriedByExpanded.value || backCarriedByHoldings.value)
  const backDismissed = ref(false)
  const backSettled = ref(false)
  const backLeaving = ref(false)
  // What the landing could not do, said beside Back while Back is there to show, so two snackbars never meet at the top.
  const backNote = ref('')
  // The way back to the module page, while it is offered; the snackbar also holds the way back to Data holdings.
  const routeBackOffered = computed(() => !!backLink && !backDismissed.value)
  const backShown = computed(() => (routeBackOffered.value || !!returnView.value) &&
    backSettled.value && !backCarried.value && !backLeaving.value)
  // True when it started the leave: the way-back button takes no second press until the leave has ended.
  const goBack = (): boolean => {
    if (!backLink) return false
    leaveTo(router, backLink)
    return true
  }
  // The leave is over once it failed, or once it ended in the editor still (browser Back or Forward to another model,
  // which keeps this component): only a leave out of the editor ends the visit, and with it the way back.
  const removeLeaveFailure = router.afterEach((to, _from, failure) => {
    if (failure || to.path === '/dataflow') backLeaving.value = false
  })
  const removeLeaveError = router.onError(() => { backLeaving.value = false })
  onBeforeUnmount(() => {
    removeLeaveFailure()
    removeLeaveError()
  })
  // Each load counts; only the settle of the latest one shows Back, so an overtaken load never shows it over the next.
  let loadSeq = 0
  // What a link opened, said once to a screen reader, from the names the model gives. For a link that asks for the
  // expanded view, it is said once where Back is known: in that view's header once it carries it, at the top right
  // once the landing says the view will not open.
  const linkLive = ref('')
  // A name the model gives (an element's label, an item's name), or what to say when it has none.
  const nameOr = (value: unknown, fallback: string): string => (typeof value === 'string' && value !== '' ? value : fallback)
  let liveAwaiting: { opened: string, inView: string } | null = null
  const flowRoot = ref<HTMLElement | null>(null)
  const flowStore = useFlowStore()
  const attrs = useAttrs()

  // A node's children, as the store holds them: the canvas's own list takes a store write only once it draws again, so
  // a node just moved into a boundary would not be among the boundary's children yet.
  const getChildNodes = (node: { id: string }): Node[] => flowStore.nodes.filter((n: Node) => n.parentId === node.id)

  const selectedItem = computed(() => flowStore.selectedItem)
  // The delete dialogs name the selection: a flow by its label, a node by the name it keeps in `data`.
  const selectedLabel = computed(() => {
    const item = selectedItem.value as { label?: unknown, data?: { label?: unknown } } | null
    const label = item?.label ?? item?.data?.label
    return label == null ? '' : String(label)
  })

  // The selection's neighbourhood: a component's flows in and out and the components at their other ends, or a flow's
  // two ends. The rest of the canvas dims (`.dt-flow-focus` in main.css). The lit elements are named by `data-id` in a
  // stylesheet of their own, so nothing is written to the store's elements or to their `class`, which the crown-jewel
  // and drag-intersection styles already use.
  const focus = computed(() => neighbourhood(selectedItem.value, flowStore.nodes, flowStore.edges))
  const arrows = [
    { id: FLOW_ARROW_IN, color: 'rgb(var(--v-theme-flow-in))' },
    { id: FLOW_ARROW_OUT, color: 'rgb(var(--v-theme-flow-out))' },
  ]

  // The canvas search (CanvasSearch.vue). While it is open with a query, its matches take the canvas over from the
  // selection's neighbourhood: they stay lit and the rest dims, or with no matches nothing dims. Closed, or with an
  // empty query, `searchMatches` is null and the neighbourhood shows again.
  const searchOpen = ref(false)
  const searchMatches = ref<CanvasSearchResult[] | null>(null)
  const rootLabel = computed(() => (flowStore.defaultBoundary?.data?.label as string | undefined) || 'Default boundary')

  const canvasCss = computed(() =>
    searchMatches.value ? searchCss(searchMatches.value) : neighbourhoodCss(focus.value))
  let focusStyle: HTMLStyleElement | null = null
  watch(canvasCss, css => {
    if (!css) {
      focusStyle?.remove()
      focusStyle = null
      return
    }
    if (!focusStyle) {
      focusStyle = document.createElement('style')
      focusStyle.dataset.dtFlowFocus = ''
      document.head.appendChild(focusStyle)
    }
    // textContent, never markup: the rules carry element ids.
    focusStyle.textContent = css
  }, { immediate: true })
  // Opening always puts the cursor in the field, also when the search is already open but the focus is elsewhere
  // (on the canvas, after a pan), so the shortcut and the rail button never do nothing.
  const canvasSearch = ref<{ focus: () => void } | null>(null)
  const openSearch = () => {
    searchOpen.value = true
    nextTick(() => canvasSearch.value?.focus())
  }

  // Ctrl/⌘F opens the search while the editor is showing. The F is the letter F on a Latin layout (on Dvorak the key
  // that types F, not the one where F sits on QWERTY, which types U); on a layout whose letters are not Latin, it is the
  // key in F's position. It stands down while typing elsewhere (an input, a text area, editable text) and while an
  // overlay that takes the keyboard is open (a dialog or a menu; a tooltip or a snackbar does not count), so it never
  // steals the browser's find from them. In the search's own field it stays the search's.
  const onSearchShortcut = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
    const isF = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'f' : e.code === 'KeyF'
    if (!isF) return
    const target = e.target as HTMLElement | null
    const inSearch = !!target?.closest?.('.canvas-search')
    if (!inSearch && target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
    if (!inSearch && document.querySelector('.v-overlay--active:not(.v-tooltip):not(.v-snackbar)')) return
    e.preventDefault()
    openSearch()
  }
  onMounted(() => document.addEventListener('keydown', onSearchShortcut))

  onBeforeUnmount(() => {
    document.removeEventListener('keydown', onSearchShortcut)
    focusStyle?.remove()
    focusStyle = null
  })

  // Selects a resolved element in the store (which the settings panel reads) and on the canvas (which draws the
  // selection; outside a Shift multi-select this clears any other), then frames it: a node on itself, a flow on its two
  // ends. The default boundary is no canvas node, so it is only selected, as a click on the empty canvas does.
  const selectAndFrame = (target: EditorLinkTarget) => {
    flowStore.setSelectedItem({ item: target.item })
    if (target.kind === 'node') addSelectedNodes(getNodes.value.filter(n => n.id === target.item.id))
    if (target.kind === 'edge') addSelectedEdges(getEdges.value.filter(e => e.id === target.item.id))
    if (target.focusNodeIds.length) {
      fitView({ nodes: target.focusNodeIds.map(id => ({ id })), padding: ELEMENT_FIT_PADDING, maxZoom: 1.5 })
    }
  }

  const onSearchPick = (result: CanvasSearchResult) => {
    const target = resolveEditorLink({ element: result.id }, loadedModel())
    if (target) selectAndFrame(target)
  }
  const snackBar = ref<SnackBar>({ show: false, message: '', color: '' })
  // Covers the canvas until the model is loaded AND framed, hiding both the
  // empty-canvas flash and the fitView() viewport jump on first paint.
  const isCanvasLoading = ref(true)
  flowStore.fetchMitreAttackTactics()

  // Load a model's data, then frame it with fitView before revealing the canvas.
  // The setTimeout gives the canvas a beat to measure the freshly-mounted nodes so
  // fitView centers on real dimensions rather than zero-sized placeholders.
  const loadAndFrame = async (model: string) => {
    isCanvasLoading.value = true
    const seq = ++loadSeq
    let loaded = false
    try {
      // null when a newer load overtook this one
      loaded = (await flowStore.fetchData({ model })) != null
    } finally {
      await nextTick()
      setTimeout(() => {
        fitView({ padding: MODEL_FIT_PADDING })
        // One attempt, on the first load of the linked model: a failed or overtaken load does not leave it for later.
        if (!linkApplied && model === linkedModelId) {
          linkApplied = true
          if (loaded) applyEditorLink()
        }
        if (seq === loadSeq) backSettled.value = true
        isCanvasLoading.value = false
      }, 100)
    }
  }

  /** The loaded model, as the link resolvers read it. */
  const loadedModel = () => ({
    nodes: flowStore.nodes,
    edges: flowStore.edges,
    defaultBoundary: flowStore.defaultBoundary,
    defaultBoundaryId: flowStore.defaultBoundaryId,
  })
  // Runs in loadAndFrame's settle timer, after the whole-model frame and before the overlay lifts, so the frame never
  // visibly jumps. Only against what that load of the linked model put in the store.
  const applyEditorLink = () => {
    if (flowStore.modelId !== linkedModelId) return
    const link = resolveEditorLink(pendingLink, loadedModel())
    if (!link) {
      // No element: a data item's dialog, when the link asks for one the model has.
      const itemLink = resolveItemLink(pendingLink, flowStore.dataItems ?? [])
      if (itemLink) {
        openItemLink(itemLink.item)
        return
      }
      // Data holdings, when the link asks for it; said once the dialog knows what became of the ask.
      const holdings = resolveHoldingsLink(pendingLink)
      if (holdings) {
        openHoldingsLink({ notRecorded: holdings.filter === 'not-recorded', group: holdings.group }, true)
        return
      }
      // A data item is in the model but not on the canvas: its dialog, as an item link opens it.
      const dataItem = resolveLinkedDataItem(pendingLink, flowStore.dataItems)
      if (dataItem) {
        openItemLink(dataItem, dataItem.tab)
        return
      }
      // A link to an element the model no longer has (deleted, or re-created under a new id) says so, rather than
      // looking like a link that did nothing.
      if (typeof pendingLink.element === 'string' && pendingLink.element) sayLanding('The linked element is not in this model.')
      return
    }
    selectAndFrame(link)
    const data = resolveDataLink(pendingLink, link)
    if (data) {
      // Named as the model names the holder: the element found, never the link's own text.
      const holder = nameOr((link.item as Node).data?.label, 'this element')
      if (data.missingItem) sayLanding(`The linked data item is no longer on ${holder}.`)
      const opensView = !!data.linkItem || !!data.linkFilter
      // The request carries the Data tab itself: no loose tab request beside it, which would land on whatever element
      // is selected if the settings window snapped the selection back.
      requestedData.value = { ...data, back: opensView && backLink ? backLink : undefined }
      if (!backLink) linkLive.value = `Opened ${holder}’s Data tab.`
      else if (opensView) liveAwaiting = { opened: `Opened ${holder}’s Data tab from ${backLink.title}`, inView: 'Back is in the expanded view’s header.' }
      else linkLive.value = `Opened ${holder}’s Data tab from ${backLink.title}. Back is at the top right.`
      openSettings.value = true
      return
    }
    if (link.tab) {
      requestedTab.value = link.tab
      openSettings.value = true
    }
  }
  // The asked-for view has opened with Back, or will not open: the landing line says where Back is.
  const sayWhereBackIs = (inView: boolean) => {
    const awaiting = liveAwaiting
    if (!awaiting) return
    liveAwaiting = null
    linkLive.value = `${awaiting.opened}. ${inView ? awaiting.inView : 'Back is at the top right.'}`
  }
  const onBackCarried = (carried: boolean) => {
    backCarriedByExpanded.value = carried
    if (carried) sayWhereBackIs(true)
  }
  const onLinkMessage = (message: string) => {
    sayWhereBackIs(false)
    sayLanding(message)
  }

  // DATA HOLDINGS, as a link or a return opens it, and its way to a holder.
  const openHoldingsLink = (view: HoldingsView, landing = false) => {
    holdingsLink.value = { initialView: view, back: routeBackOffered.value ? backLink! : undefined, landing }
    holdingsLanding = landing
    showHoldings.value = true
  }
  // From the rail: with the default view and no way back; a way back to Data holdings that was held goes. From an
  // item's holders list (a view given): on that holding, with no way back either.
  const openHoldings = (view?: HoldingsView) => {
    returnView.value = null
    if (view && typeof view === 'object') {
      holdingsLink.value = { initialView: view, back: undefined, landing: false }
      holdingsLanding = false
    } else {
      holdingsLink.value = null
    }
    showHoldings.value = true
  }
  // What became of a link's ask, said once it is known. The dialog says what it could not show, and carries Back
  // while it is open with it. A dialog that closes first, or another model, ends the wait; a hop's return sets it anew.
  let holdingsLanding = false
  const onHoldingsLanding = (outcome: 'shown' | 'unreadable') => {
    if (!holdingsLanding) return
    holdingsLanding = false
    const back = holdingsLink.value?.back
    const from = back ? ` from ${back.title}` : ''
    const where = back ? ' Back is in its header.' : ''
    const said = outcome === 'unreadable' ? ' Holding details could not be read.' : ''
    linkLive.value = `Opened Data holdings${from}.${said}${where}`
  }
  /** Focus on the first of these that is shown: the rail button named, the model settings button, the editor. */
  const focusRail = async (label: string) => {
    await nextTick()
    const target = [label, BACK_FOCUS.modelSettingsLabel]
      .map(name => document.querySelector<HTMLElement>(`[aria-label="${name}"]`))
      .find((button): button is HTMLElement => !!button && shown(button))
    ;(target ?? flowRoot.value)?.focus()
  }
  // The model settings are gone; focus goes to the button that opens them again.
  const onModelDialogGone = async () => {
    if (!showModelDialog.value) return
    showModelDialog.value = false
    await focusRail(BACK_FOCUS.modelSettingsLabel)
  }
  // Data holdings are gone; focus goes to the rail button that opens them again. A hop closes the dialog itself
  // before the dialog says so: that close is passed by, and focus is the hop's.
  const onHoldingsGone = async () => {
    if (!showHoldings.value) return
    showHoldings.value = false
    holdingsLanding = false
    await focusRail(BACK_FOCUS.holdingsLabel)
  }
  // A holder's name in the dialog: its Data tab, own items, on the item, in place. No navigation: the URL stays as it
  // was, and no route guard runs. The view as it was is kept for "Back to Data holdings", also when the holder is gone.
  const onOpenHolder = (target: { holderId: string, itemId?: string, view: HoldingsView }) => {
    showHoldings.value = false
    returnView.value = target.view
    const holder = landOnHolder(target.holderId, target.itemId, () => void focusRail(BACK_FOCUS.holdingsLabel))
    if (holder) linkLive.value = `Opened ${holder}’s Data tab. Back to Data holdings is at the top right.`
  }
  // A holder's Data tab, own items, on the item: the holder's name as the model gives it, or null when the model no
  // longer has the holder (said, and `gone` puts focus somewhere).
  const landOnHolder = (holderId: string, itemId: string | undefined, gone: () => void): string | null => {
    const link = resolveEditorLink({ element: holderId }, loadedModel())
    if (!link) {
      sayLanding('The linked element is not in this model.')
      gone()
      return null
    }
    selectAndFrame(link)
    const data = resolveDataLink({ dataFilter: 'own', dataItem: itemId }, link)
    if (data) {
      requestedData.value = { ...data, missingItem: false }
      openSettings.value = true
    }
    return nameOr((link.item as Node).data?.label, 'this element')
  }

  // A flow's name under a holding: its Attributes tab, where its connection answers are. Returns its name, or null when
  // the model no longer has it, as landOnHolder does.
  const landOnFlow = (flowId: string, gone: () => void): string | null => {
    const link = resolveEditorLink({ element: flowId }, loadedModel())
    if (!link) {
      sayLanding('The linked element is not in this model.')
      gone()
      return null
    }
    selectAndFrame(link)
    requestedTabElement.value = flowId
    requestedTab.value = 'attributes'
    openSettings.value = true
    return nameOr((link.item as Edge).label, 'this flow')
  }
  // From Data holdings: the dialog closes, and the view is kept for the way back, as with a holder's name.
  const onOpenFlow = (target: { flowId: string, view: HoldingsView }) => {
    showHoldings.value = false
    returnView.value = target.view
    const flow = landOnFlow(target.flowId, () => void focusRail(BACK_FOCUS.holdingsLabel))
    if (flow) linkLive.value = `Opened ${flow}’s Attributes tab. Back to Data holdings is at the top right.`
  }
  // From an element's own holding details, which have closed.
  const onHoldingFlow = (flowId: string) => {
    const flow = landOnFlow(flowId, () => flowRoot.value?.focus())
    if (flow) linkLive.value = `Opened ${flow}’s Attributes tab.`
  }

  // A boundary's name in the Zoning overview, which has closed: its Zoning tab.
  const onZonedBoundary = (boundaryId: string) => {
    const link = resolveEditorLink({ element: boundaryId }, loadedModel())
    if (!link) {
      sayLanding('The linked element is not in this model.')
      flowRoot.value?.focus()
      return
    }
    selectAndFrame(link)
    requestedTabElement.value = boundaryId
    requestedTab.value = 'zoning'
    openSettings.value = true
    linkLive.value = `Opened ${nameOr((link.item as Node).data?.label, 'this boundary')}’s Zoning tab.`
  }

  // A DATA ITEM'S DIALOG, from a link: over the model, with nothing selected. The item is one the loaded model has
  // (resolveItemLink, or resolveLinkedDataItem for a link that names it as its element); named as the model names it,
  // never by the link's text. On its Exposures tab when the link asks for it.
  const itemEditor = ref<{ open: (args: DataItemEditorOpen) => void } | null>(null)
  // The dialog is modal: Back, in its snackbar, can be reached once the dialog has closed.
  const openItemLink = (item: { id: string, name?: unknown } | null, tab: 'exposures' | null = null) => {
    if (!item) {
      sayLanding('The linked data item is not in this model.')
      return
    }
    itemEditor.value?.open({ action: 'edit', itemId: item.id, ...(tab && { tab }) })
    const name = nameOr(item.name, 'the data item')
    linkLive.value = backLink
      ? `Opened ${name}’s Data dialog from ${backLink.title}. Back is at the top right once it closes.`
      : `Opened ${name}’s Data dialog.`
  }
  // A holder's name in the dialog: its Data tab, on the item; the dialog has gone.
  const onItemHolding = (target: { itemId: string, holderId: string }) => {
    const holder = landOnHolder(target.holderId, target.itemId, () => flowRoot.value?.focus())
    if (holder) linkLive.value = `Opened ${holder}’s Data tab.`
  }
  // The dialog has gone (closed, or its item deleted): focus goes back to the editor.
  const onItemEditorGone = async () => {
    await nextTick()
    flowRoot.value?.focus()
  }
  // "Back to Data holdings": the dialog again, its view as it was; no route change.
  const backToHoldings = () => {
    const view = returnView.value
    if (!view) return
    returnView.value = null
    openHoldingsLink(view)
  }
  // What a landing could not do: beside Back while Back is there to show, else in the shared snackbar.
  const sayLanding = (message: string) => {
    if (routeBackOffered.value && !backCarried.value) backNote.value = message
    else snackBar.value = { show: true, message, color: 'warning' }
  }
  // Dismissed, Back is gone for this visit; focus goes where the person was working, never to the page: the first of
  // BACK_FOCUS's elements that is shown (a window item keeps a tab it showed mounted, hidden), else the editor itself.
  const shown = (element: HTMLElement): boolean =>
    typeof element.checkVisibility === 'function' ? element.checkVisibility() : element.offsetParent !== null
  const dismissBack = async () => {
    backDismissed.value = true
    backNote.value = ''
    returnView.value = null
    await nextTick()
    const target = [`.${BACK_FOCUS.dataTabClass}`, `.${BACK_FOCUS.settingsClass}`, `[aria-label="${BACK_FOCUS.modelSettingsLabel}"]`]
      .flatMap(selector => [...document.querySelectorAll<HTMLElement>(selector)])
      .find(shown)
    ;(target ?? flowRoot.value)?.focus()
  }

  const modelName = ref<string | null>(null)
  // The home page lists the models this user opened last; a model counts as opened once it has loaded here.
  const { recordOpen } = useRecentModels()

  const firstModelId = modelId.value
  flowStore.getModelData({ modelId: firstModelId || '' }).then(model => {
    // Another model opened from inside the editor before this load came back: that one is the open model.
    if (modelId.value !== firstModelId) return
    modelName.value = model.name
    recordOpen({ id: model?.id, name: model?.name })
  })

  // utility functions
  
  // Get all descendant nodes (children, grandchildren, etc.) recursively
  const getAllDescendantNodes = (node: { id: string }): Node[] => {
    const directChildren = getChildNodes(node)
    const allDescendants: Node[] = [...directChildren]

    for (const child of directChildren) {
      // Recursively get descendants of each child
      const childDescendants = getAllDescendantNodes(child)
      allDescendants.push(...childDescendants)
    }

    return allDescendants
  }
  // A node's size: the one it was given, else the one the canvas measured.
  const sizeOf = (node: Node) => {
    const measured = getInternalNode(node.id)?.measured
    return { width: node.width || measured?.width || 0, height: node.height || measured?.height || 0 }
  }
  // Where a node is on the canvas: its position within its parents, added up.
  const absolutePosition = (node: Node) => getInternalNode(node.id)?.internals.positionAbsolute ?? node.position
  const findInnermostBoundary = (boundaries: Node[]): Node | null => {
    return boundaries.reduce((innermost: Node | null, boundary: Node) => {
      const { width: boundaryWidth, height: boundaryHeight } = sizeOf(boundary)
      const area = boundaryWidth * boundaryHeight

      if (!innermost) return boundary

      const { width: innermostWidth, height: innermostHeight } = sizeOf(innermost)
      const innermostArea = innermostWidth * innermostHeight

      return area < innermostArea ? boundary : innermost
    }, null)
  }

  // The area a palette drop of `type` at `at` takes: the node's size, centred on the pointer.
  const dropRect = (type: string, at: { x: number, y: number }): Rect => {
    const width = nodeTypes[type]?.width || 100
    const height = nodeTypes[type]?.height || 100
    return { x: at.x - width / 2, y: at.y - height / 2, width, height }
  }

  // The boundary a node, or what a palette drag would drop, falls inside: the innermost one that holds it whole. A
  // boundary still being created has no id the server knows yet, so nothing goes into it.
  const findIntersectingBoundary = (node: Node | DropGhost) => {
    const intersections = getIntersectingNodes('rect' in node ? node.rect : node, false)
    const intersectionIds = intersections.map(intersection => intersection.id)

    // Get all descendant nodes of the current node (if it's a boundary with children)
    const descendantNodeIds = node.type === 'BOUNDARY' ? getAllDescendantNodes(node).map(child => child.id) : []

    // Filter out the node itself and its descendants from potential parent boundaries
    const containingBoundaries = getNodes.value.filter(boundaryNode => {
      return boundaryNode.type === 'BOUNDARY' && 
             intersectionIds.includes(boundaryNode.id) &&
             boundaryNode.id !== node.id &&
             !flowStore.isPendingNode(boundaryNode.id) &&
             !descendantNodeIds.includes(boundaryNode.id) // Don't include descendant boundaries as potential parents
    })

    if (containingBoundaries.length > 0) {
      const innermostBoundary = findInnermostBoundary(containingBoundaries)
      if (innermostBoundary) {
        // Get dimensions consistently
        const { width: nodeWidth, height: nodeHeight } = 'rect' in node ? node.rect : sizeOf(node)
        const { width: boundaryWidth, height: boundaryHeight } = sizeOf(innermostBoundary)
        
        // For non-boundary nodes, always assign the parent
        // For boundary nodes, only assign if the dropped boundary can fit within the potential parent
        if (
          node.type !== 'BOUNDARY' ||
          (
            nodeWidth > 0 &&
            boundaryWidth > 0 &&
            nodeHeight > 0 &&
            boundaryHeight > 0 &&
            nodeWidth < boundaryWidth &&
            nodeHeight < boundaryHeight
          )
        ) {
          // Additional check: ensure the potential parent is not already a descendant of the node being dropped
          // This prevents circular parent-child relationships in multi-level hierarchies
          if (node.type === 'BOUNDARY') {
            const allDescendantNodes = getAllDescendantNodes(node)
            const isCircularRelation = allDescendantNodes.some(descendant => descendant.id === innermostBoundary.id)
            if (isCircularRelation) {
              return null
            }
          }
          
          return innermostBoundary
        }
      } 
      return null
    }
    return null
  }

  // The size a boundary needs to hold its children, with a 10px margin. One that holds nothing has no minimum of its own
  // (null: the default applies). A node still being created is not counted: its create may fail, and once it answers
  // the boundary the node is in is saved again (onNodeDrop).
  const getMinDimensions = (boundary: Node) => {
    const childNodes = getChildNodes(boundary).filter(child => !flowStore.isPendingNode(child.id))
    if (!childNodes.length) return { minWidth: null, minHeight: null }
    const childNodesRect = getNodesBounds(childNodes)
    const boundaryPos = absolutePosition(boundary)
    const minWidth = childNodesRect.width + (childNodesRect.x - boundaryPos.x) + 10
    const minHeight = childNodesRect.height + (childNodesRect.y - boundaryPos.y) + 10

    return {
      minWidth,
      minHeight,
    }
  }

  // Drag feedback: the boundary a drag would drop into is marked `intersecting`; every other node keeps its own class
  // (crown-jewel or none). The mark rides the nodes handed to the canvas (canvasNodes), never the store's nodes or the
  // canvas's own state: the canvas takes its nodes again on every store write, and a drag writes the store every frame.
  const intersectingId = ref<string | null>(null)
  const markIntersecting = (boundaryId: string | null = null) => { intersectingId.value = boundaryId }
  const canvasNodes = computed(() => {
    const id = intersectingId.value
    return id
      ? flowStore.nodes.map(n => (n.id === id ? { ...toRaw(n), class: n.class ? `${n.class} intersecting` : 'intersecting' } : n))
      : flowStore.nodes
  })
  // A palette drag that ends, dropped or not, leaves no mark behind.
  watch(draggedType, type => { if (!type) markIntersecting() })

  // Saves the size a boundary needs to hold its children, as the store holds them now, when it differs from the
  // boundary's minimum. A throw (the canvas measuring a node it no longer holds) leaves the boundary as it was, and says
  // so.
  const saveMinimum = (boundaryId: string) => {
    const boundary: Node | undefined = flowStore.getNodeById({ nodeId: boundaryId })
    if (!boundary) return
    try {
      const { minWidth, minHeight } = getMinDimensions(boundary)
      if ((boundary.data?.minWidth ?? null) === minWidth && (boundary.data?.minHeight ?? null) === minHeight) return
      void flowStore.updateNode({ nodeId: boundary.id, updates: { data: { minWidth, minHeight } } })
    } catch (error) {
      console.error('Saving a boundary\'s minimum size failed:', error)
      snackBar.value = { show: true, message: 'The boundary\'s size could not be saved.', color: 'error' }
    }
  }

  // Starts the save of a moved node where it now is: in the innermost boundary that holds it, else at the root. Returns
  // the boundaries the move changes the minimum of (the one it is in and the one it left) and whether the save
  // succeeded: a failed move puts the node back. A throw before the store takes the move leaves the node where it was
  // moved, unsaved, and says so.
  const saveNodeMove = (node: Node): { boundaries: string[], saved: Promise<boolean> } => {
    const failed = (error: unknown) => {
      console.error('Saving a move failed:', error)
      snackBar.value = { show: true, message: 'The move could not be saved.', color: 'error' }
      return false
    }
    try {
      const boundary = findIntersectingBoundary(node)
      const nodePos = absolutePosition(node)
      const boundaryPos = boundary ? absolutePosition(boundary) : { x: 0, y: 0 }
      const saved = flowStore.updateNode({
        nodeId: node.id,
        updates: {
          parentId: boundary?.id ?? '',
          position: { x: nodePos.x - boundaryPos.x, y: nodePos.y - boundaryPos.y },
        },
      })
      return { boundaries: [boundary?.id, node.parentId].filter((id): id is string => !!id), saved: saved.catch(failed) }
    } catch (error) {
      return { boundaries: [], saved: Promise.resolve(failed(error)) }
    }
  }

  // Saves moved nodes, from a drop or the arrow keys, then the minimum of each boundary they entered or left, once, after
  // every move has answered, counting only the moves saved. `leaving`: the model is about to be cleared, so the
  // minimums are saved at once, from the moves as the store already shows them.
  const saveMoves = async (moved: Node[], leaving = false) => {
    markIntersecting()
    const moves = moved.map(saveNodeMove)
    const saved = leaving ? undefined : await Promise.all(moves.map(move => move.saved))
    const boundaries = new Set(moves.flatMap((move, i) => (!saved || saved[i] ? move.boundaries : [])))
    for (const id of boundaries) saveMinimum(id)
  }

  // Arrow keys move the selected nodes a step at a time (isKeyMove). The moves are saved as a drop is, once the keys have
  // rested for KEY_MOVE_SAVE_DELAY, or at once when the editor is left. A drag's last change is a key move too; the drop
  // that follows it at once takes its nodes off this list, and saves them itself. A node moved while it was being
  // created is noted under its temporary id, and found under the id its create gave it.
  const KEY_MOVE_SAVE_DELAY = 500
  const keyMoved = new Set<string>()
  let keyMoveTimer: ReturnType<typeof setTimeout> | undefined
  const takeKeyMoved = (): Node[] => {
    clearTimeout(keyMoveTimer)
    keyMoveTimer = undefined
    const ids = new Set([...keyMoved].map(id => flowStore.getRealNodeId(id)))
    keyMoved.clear()
    return [...ids].map(id => flowStore.getNodeById({ nodeId: id }) as Node | undefined).filter((node): node is Node => !!node)
  }
  const saveKeyMoves = () => {
    const moved = takeKeyMoved()
    if (moved.length) void saveMoves(moved)
  }
  // The editor is left or another model opened: the moves are saved now, with the minimums they change, before the
  // model is cleared.
  const flushKeyMovesBeforeLeave = () => {
    const moved = takeKeyMoved()
    if (moved.length) void saveMoves(moved, true)
  }
  const noteKeyMoves = (changes: NodeChangeset<Node>) => {
    const moved = changes.getByType('position').filter(isKeyMove)
    if (!moved.length) return
    for (const change of moved) keyMoved.add(change.id)
    clearTimeout(keyMoveTimer)
    keyMoveTimer = setTimeout(saveKeyMoves, KEY_MOVE_SAVE_DELAY)
  }
  onBeforeUnmount(() => clearTimeout(keyMoveTimer))

  // A node created in a boundary counts among its children once the canvas has measured it: the boundary's minimum is
  // saved then (node id → boundary id).
  const awaitingMeasure = new Map<string, string>()
  const saveMinimumOnceMeasured = (node: Node) => {
    if (!node.parentId) return
    if (getInternalNode(node.id)?.measured?.width) saveMinimum(node.parentId)
    else awaitingMeasure.set(node.id, node.parentId)
  }
  const noteMeasured = (changes: NodeChangeset<Node>) => {
    for (const change of changes.getByType('dimensions')) {
      const boundaryId = awaitingMeasure.get(change.id)
      if (!boundaryId) continue
      awaitingMeasure.delete(change.id)
      saveMinimum(boundaryId)
    }
  }

  // event handlers
  onInit(() => {
    if (modelId.value) {
      flowStore.setModelId({ newModelId: modelId.value })
      loadAndFrame(modelId.value)
      flowStore.fetchControls()
    } else {
      // Empty editor (no model in the route) — nothing to load, reveal the canvas.
      isCanvasLoading.value = false
      backSettled.value = true
    }
  })

  // The canvas runs controlled (:nodes, :edges): it draws what the store holds and reports each change here, and the
  // store applies it. A remove is never applied here: the delete key goes through onBeforeDelete, and the store
  // deletes once a dialog confirms.
  const onEdgesChange = (changes: EdgeChangeset<Edge>) => {
    flowStore.applyEdgeChanges(new EdgeChangeset(changes.toArray().filter(change => change.type !== 'remove')))
  }

  // A boundary resized from its top or left moves; the canvas library would move its children back, so that they keep
  // their place on the canvas. Here they keep their place in the boundary and move with it, as they always have: their
  // positions are relative to it, and a resize saves the boundary alone.
  //
  // The arrow keys move every selected node, a boundary and its children alike, and a child moves with its boundary
  // anyway: a child's own key move is dropped when an ancestor moves in the same changeset, as a drag does not move it
  // either.
  const onNodesChange = (changes: NodeChangeset<Node>) => {
    const resizing = new Set(changes.getByType('dimensions').filter(change => change.resizing).map(change => change.id))
    const moving = new Set(changes.getByType('position').map(change => change.id))
    const ancestorMoves = (id: string): boolean => {
      for (let parentId = getInternalNode(id)?.parentId; parentId; parentId = getInternalNode(parentId)?.parentId) {
        if (moving.has(parentId)) return true
      }
      return false
    }
    const kept = changes.toArray().filter(change => {
      if (change.type === 'remove') return false
      if (change.type !== 'position') return true
      if (isKeyMove(change) && ancestorMoves(change.id)) return false
      if (!resizing.size) return true
      const parentId = getInternalNode(change.id)?.parentId
      return !parentId || !resizing.has(parentId)
    })
    const changeset = new NodeChangeset(kept)
    flowStore.applyNodeChanges(changeset)
    noteKeyMoves(changeset)
    noteMeasured(changeset)
  }

  // The delete key deletes nothing itself. It asks to delete the selected nodes and flows (with a node's children and
  // flows); a node's delete, or else a flow's, is confirmed in its dialog and done by the store, for the selected
  // element. (The default boundary is no canvas node, so the key never reaches it.)
  const onBeforeDelete: OnBeforeDelete<Node, Edge> = async ({ nodes, edges }) => {
    if (nodes.length) {
      showNodeDeleteDialog.value = true
      showEdgeDeleteDialog.value = false
    } else if (edges.length) {
      showEdgeDeleteDialog.value = true
    }
    return false
  }

  onNodeDoubleClick(() => { openSettings.value = true })
  onEdgeDoubleClick(() => { openSettings.value = true })
  // The one leave guard: an open link view with unsaved values is asked first, and the model is cleared only once the
  // leave goes ahead. Arrow-key moves not yet saved are saved first, with the minimums of the boundaries they change.
  useLinkLeaveGuard(() => {
    flushKeyMovesBeforeLeave()
    awaitingMeasure.clear()
    flowStore.resetStore()
  })

  onNodeDrag(({ node: draggedNode }) => {
    if (selectedItem.value?.id !== draggedNode.id) {
      flowStore.setSelectedItem({ item: draggedNode })
    }
    markIntersecting(findIntersectingBoundary(draggedNode)?.id ?? null)
  })

  // A drag moves the grabbed node and every other selected node with it: each is saved, then the boundaries they entered
  // and left.
  onNodeDragStop(({ node: draggedNode, nodes: draggedNodes }) => {
    const moved = draggedNodes?.length ? draggedNodes : [draggedNode]
    const dropped = new Set(moved.map(node => flowStore.getRealNodeId(node.id)))
    for (const id of keyMoved) if (dropped.has(flowStore.getRealNodeId(id))) keyMoved.delete(id)
    void saveMoves(moved)
  })

  // As a resize starts, the boundary's minimum is brought up to date from its children, so the resize cannot cut through
  // one, whatever left it stale (a minimum save that failed, say).
  const onBoundaryResize = (boundaryId: string) => saveMinimum(boundaryId)
  // A boundary's saved resize changes the minimum of the boundary it is in.
  const onBoundaryResized = (boundaryId: string) => {
    const parentId = flowStore.getNodeById({ nodeId: boundaryId })?.parentId
    if (parentId) saveMinimum(parentId)
  }

  onConnect((connection: Connection) => {
    if (!connection.source || !connection.target) return
    const edgeId = getId()

    const newDataFlow = {
      id: edgeId,
      markerEnd: MarkerType.ArrowClosed,
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle,
      targetHandle: connection.targetHandle,
      label: getNewName({
        baseName: 'New Data Flow',
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore - Complex type inference issue
        existingNames: flowStore.edges.map((edge: { label: any }) => (edge.label as string) || ''),
      }),
      data: {
        description: 'New Data Flow',
      },
    }

    flowStore.createDataFlow({ newEdge: newDataFlow, classId: '' }).then((created) => {
      if (created) freshlyCreatedId.value = edgeId
      openSettings.value = true
    })
  })

  const onNodeDrop = (type: string, position: { x: number; y: number }) => {
    const nodeId = getId()

    // Created in the boundary it falls in, as the drag over the canvas marked it, with its position within it.
    const rect = dropRect(type, position)
    const { width, height } = rect
    const parent = findIntersectingBoundary({ id: nodeId, type, rect })
    markIntersecting()
    const parentPos = parent ? absolutePosition(parent) : { x: 0, y: 0 }
    const newNode: Node = {
      id: nodeId,
      type,
      position: { x: rect.x - parentPos.x, y: rect.y - parentPos.y },
      ...(parent ? { parentId: parent.id } : {}),
      data: {
        label: getNewName({
          baseName: `New ${nodeTypes[type].displayName}`,
          existingNames: flowStore.nodes.map((node: Node) => (node.data?.label as string) || ''),
        }),
        description: `New ${type}`,
      },
      width,
      height,
    }

    const onNodeCreated = (createdNode: Node | null) => {
      if (!createdNode) return
      freshlyCreatedId.value = createdNode.id
      // Counted in the boundary it is in now, as the store holds it: the user may have moved it while it was being
      // created, or deleted it.
      const current: Node | undefined = flowStore.getNodeById({ nodeId: createdNode.id })
      if (current) saveMinimumOnceMeasured(current)
      openSettings.value = true
    }

    if (type === 'BOUNDARY') {
      flowStore.createBoundaryNode({ newNode, classId: '' }).then(onNodeCreated)
    } else {
      flowStore.createComponentNode({ newNode, classId: '' }).then(onNodeCreated)
    }
  }

  const onNodeDelete = () => {
    // Reset before the guard — an early return here would leave the flag stuck
    // 'true', and the dialog could never reopen.
    showNodeDeleteDialog.value = false
    if (!selectedItem.value) return
    const { id, type, parentId } = selectedItem.value as Node
    const deleted = type === 'BOUNDARY'
      ? flowStore.deleteBoundaryNode({ boundaryId: id })
      : flowStore.deleteComponentNode({ componentId: id })
    // The boundary the node was in needs room for it no more, and takes a deleted boundary's children in its place: the
    // store moves them up before it deletes the boundary, so even a delete that fails may have changed it. A minimum
    // that did not change is not saved. A delete that throws has said so already (the store reports it).
    void deleted.catch(() => false).finally(() => { if (parentId) saveMinimum(parentId) })
    flowStore.setSelectedItem({ item: null })
  }

  const onEdgeDelete = () => {
    if (selectedItem.value) {
      flowStore.deleteDataFlow({ dataFlowId: selectedItem.value.id })
      flowStore.setSelectedItem({ item: null })
    }
    showEdgeDeleteDialog.value = false
  }

  const onNodeClick = (event: { node: Node }) => { flowStore.setSelectedItem({ item: event.node }) }
  const onEdgeClick = (event: { edge: Edge }) => { flowStore.setSelectedItem({ item: event.edge }) }

  const showRerouteDialog = ref(false)
  const pendingReroute = ref<{ edge: Edge; connection: Connection } | null>(null)

  const nodeLabelById = (id: string | null | undefined): string => {
    if (!id) return ''
    const node = flowStore.nodes.find(n => n.id === id)
    // Fall back to the id if the node was deleted mid-drag (rare but possible).
    return (node?.data?.label as string) || node?.id || id
  }

  const rerouteOldSource = computed(() => nodeLabelById(pendingReroute.value?.edge.source))
  const rerouteOldTarget = computed(() => nodeLabelById(pendingReroute.value?.edge.target))
  const rerouteNewSource = computed(() => nodeLabelById(pendingReroute.value?.connection.source))
  const rerouteNewTarget = computed(() => nodeLabelById(pendingReroute.value?.connection.target))
  const rerouteEdgeLabel = computed(() => (pendingReroute.value?.edge.label as string) ?? '')

  // An edge's end dragged to another handle: the reroute is confirmed in its dialog before it is saved.
  const onReconnect = ({ edge, connection }: { edge: Edge, connection: Connection }) => {
    if (edge.source === connection.source
        && edge.target === connection.target
        && edge.sourceHandle === connection.sourceHandle
        && edge.targetHandle === connection.targetHandle) {
      // No-op drag — endpoints didn't change.
      return
    }
    pendingReroute.value = { edge, connection }
    showRerouteDialog.value = true
  }

  const onRerouteConfirmed = async () => {
    if (!pendingReroute.value) return
    const { edge, connection } = pendingReroute.value
    showRerouteDialog.value = false
    pendingReroute.value = null
    await flowStore.updateDataFlow({
      edgeId: edge.id,
      updates: {
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      },
    })
  }

  const onRerouteCanceled = () => {
    showRerouteDialog.value = false
    pendingReroute.value = null
    // The edge is drawn at its prior ends.
    flowStore.redrawEdges()
  }

  const onPaneClick = () => {
    if (flowStore.defaultBoundaryId) {
      flowStore.setSelectedItem({ item: flowStore.defaultBoundary })
    }
  }

  const openModel = (updatedModelId: string) => {
    modelId.value = updatedModelId
    // freshlyCreatedId is component-local (not in flowStore.resetStore's scope).
    // Carry-over would point at a node that no longer exists in the new model.
    freshlyCreatedId.value = null
    // A search typed against the previous model would light the new one's matches for a query no one typed there.
    searchOpen.value = false
    // The way back to Data holdings was the previous model's, and so was what a link asked of its dialog.
    returnView.value = null
    holdingsLink.value = null
    holdingsLanding = false
    showHoldings.value = false
    flushKeyMovesBeforeLeave()
    awaitingMeasure.clear()
    flowStore.resetStore()
    loadAndFrame(updatedModelId)
    flowStore.fetchControls()
    flowStore.getModelData({ modelId: updatedModelId }).then(model => {
      if (modelId.value === updatedModelId) {
        modelName.value = model.name
        recordOpen({ id: model?.id, name: model?.name })
      }
    })
    openSettings.value = false
    router.push({
      path: '/dataflow',
      query: {
        id: updatedModelId,
      },
    })
  }

  // The model's settings; a way back to Data holdings that is held stays.
  const editModel = () => {
    showModelDialog.value = true
  }

  const onSaveModel = (success: boolean, error: string | undefined) => {
    snackBar.value = {
      show: true,
      // message: success ? 'Model saved' : 'Failed to save model',
      message: success ? 'Model saved' : error ? error : 'Failed to save model',
      color: success ? 'success' : 'error',
    }
    // Refused: the dialog stays, with what was typed in it.
    if (!success) return
    void onModelDialogGone()
    if (modelId.value) {
      const currentId = modelId.value
      flowStore.fetchData({ model: currentId })
      flowStore.getModelData({ modelId: currentId }).then(model => {
        if (modelId.value === currentId) {
          modelName.value = model.name
        }
      })
    }
    openSettings.value = false
  }

  // A drag from the palette is accepted on a locked canvas too: dropping it turns edit mode on (onCanvasDrop). Anything
  // else dragged over a locked canvas, a file from the desktop say, is refused.
  const handleDragOver = (event: DragEvent) => {
    if (!flowStore.editMode && !draggedType.value) return
    onDragOver(event)

    if (!draggedType.value) return

    const flowPosition = screenToFlowPosition({ x: event.clientX, y: event.clientY })

    // The node the drop would make, where onNodeDrop places it.
    const ghost: DropGhost = { id: 'temp-ghost-node', type: draggedType.value, rect: dropRect(draggedType.value, flowPosition) }

    markIntersecting(findIntersectingBoundary(ghost)?.id ?? null)
  }

  // Dropping an element from the palette is a deliberate edit, so on a locked canvas it turns edit mode on and says so,
  // rather than failing with no word of why. It is the drop that unlocks, not opening the palette or starting the drag,
  // so a cancelled drag changes nothing. Moving, resizing and connecting what is already there stay behind the lock.
  // A drag let go over the palette itself is taken back, locked or not: the panel sits on the canvas, and a drop there
  // would put the element where the panel hides it.
  const onCanvasDrop = (event: DragEvent) => {
    if ((event.target as Element | null)?.closest?.('.sidebar-container')) return
    if (!flowStore.editMode) {
      if (!draggedType.value) return
      flowStore.setEditMode(true)
      snackBar.value = { show: true, message: 'Edit mode is on. Click the padlock to lock the canvas again.', color: 'info' }
    }
    onDrop(event, onNodeDrop)
  }

  const handleDragLeave = () => {
    onDragLeave()
    markIntersecting()
  }
</script>

<template>
  <!-- eslint-disable vue/attribute-hyphenation -->
  <!-- eslint-disable vue/no-lone-template -->
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <div ref="flowRoot" class="data-flow-root dnd-flow" tabindex="-1" v-bind="attrs" @drop="onCanvasDrop">
    <!-- Controlled: the canvas draws flowStore's nodes (with the drag mark, canvasNodes) and edges and reports changes
         to the handlers. Loose connection mode: the nodes' handles have no source/target type, and flows join any two
         of them. The viewport does not pan by itself to a node that takes keyboard focus or to a selection box's edge:
         the editor behaves as it always has. The attribution panel is hidden; 1.x drew none. -->
    <VueFlow
      :auto-pan-on-node-focus="false"
      :auto-pan-on-selection="false"
      class="vue-flow"
      :class="{ 'dt-flow-focus': canvasCss !== '' }"
      :connection-line-marker-end="MarkerType.ArrowClosed"
      :connection-mode="ConnectionMode.Loose"
      :default-viewport="{ zoom: 1.5 }"
      :delete-key-code="flowStore.editMode ? 'Backspace' : null"
      :edges="flowStore.edges"
      :edges-reconnectable="flowStore.editMode"
      :elevate-edges-on-select="true"
      :force-color-mode="colorMode"
      :max-zoom="4"
      :min-zoom="0.2"
      :nodes="canvasNodes"
      :nodes-connectable="flowStore.editMode"
      :nodes-draggable="flowStore.editMode"
      :on-before-delete="onBeforeDelete"
      :pro-options="{ hideAttribution: true }"
      @dragleave="handleDragLeave"
      @dragover="handleDragOver"
      @edge-click="onEdgeClick"
      @edges-change="onEdgesChange"
      @keydown.esc="openSettings = false"
      @node-click="onNodeClick"
      @nodes-change="onNodesChange"
      @pane-click="onPaneClick"
      @reconnect="onReconnect"
    >
      <DataFlowBackground
        :freshlyCreatedId="freshlyCreatedId"
        :modelId="modelId"
        :backDismissed="backDismissed"
        :requestedData="requestedData"
        :requestedTab="requestedTab"
        :requestedTabElement="requestedTabElement"
        :modelName="modelName"
        :openSettings="openSettings"
        :style="{
          backgroundColor: isDragOver ? 'rgb(var(--v-theme-background))' : 'transparent',
          opacity: isDragOver ? 0.5 : 1,
          transition: 'background-color 0.2s ease',
        }"
        @clear-freshly-created="freshlyCreatedId = null"
        @delete:edge="onEdgeDelete"
        @delete:node="onNodeDelete"
        @edit-model="editModel"
        @open-flow="onHoldingFlow"
        @open-holdings="openHoldings"
        @open-model="openModel"
        @open-search="openSearch"
        @open-zoning="onZonedBoundary"
        @back-carried="onBackCarried"
        @link-leave="backLeaving = true"
        @link-message="onLinkMessage"
        @requested-data-applied="requestedData = null"
        @requested-tab-applied="onRequestedTabApplied"
        @update:open-settings="openSettings = $event"
        @update:snackBar="snackBar = $event"
      >
        <p v-if="isDragOver" style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); color: white;">Drop here</p>
      </DataFlowBackground>

      <template #node-PROCESS="props">
        <ProcessNode :id="props.id" :data="props.data" />
      </template>

      <template #node-STORE="props">
        <StoreNode :id="props.id" :data="props.data" />
      </template>

      <template #node-EXTERNAL_ENTITY="props">
        <ExtEntNode :id="props.id" :data="props.data" />
      </template>

      <template #node-BOUNDARY="props">
        <BoundaryNode :id="props.id" :data="props.data" @resize:end="onBoundaryResized" @resize:start="onBoundaryResize" />
      </template>

      <!-- Zoom in, zoom out and fit view, in a row. Vue Flow's own interactivity lock is hidden: the rail's edit lock
           (flowStore.editMode) is the one lock. Vue Flow's would unlock dragging and connecting in view mode,
           and lock selecting, which nothing turns back on. -->
      <Controls
        class="controls"
        :fit-view-options="{ padding: MODEL_FIT_PADDING }"
        orientation="horizontal"
        position="bottom-right"
        :show-interactive="false"
      />
    </VueFlow>

    <CanvasSearch
      ref="canvasSearch"
      v-model="searchOpen"
      :edges="flowStore.edges"
      :nodes="flowStore.nodes"
      :root-label="rootLabel"
      @matches="searchMatches = $event"
      @pick="onSearchPick"
    />

    <!-- The arrowheads of a focused component's flows, one per direction (`marker-end` in neighbourhoodCss). The size
         is fixed in canvas units, so a thicker focused line does not grow its arrow. -->
    <svg aria-hidden="true" class="dt-flow-markers" height="0" width="0">
      <defs>
        <marker
          v-for="arrow in arrows"
          :id="arrow.id"
          :key="arrow.id"
          markerHeight="25"
          markerUnits="userSpaceOnUse"
          markerWidth="25"
          orient="auto-start-reverse"
          refX="0"
          refY="0"
          viewBox="-10 -10 20 20"
        >
          <polyline
            points="-5,-4 0,0 -5,4 -5,-4"
            stroke-linecap="round"
            stroke-linejoin="round"
            :style="{ stroke: arrow.color, fill: arrow.color, strokeWidth: 1 }"
          />
        </marker>
      </defs>
    </svg>

    <Transition name="canvas-fade">
      <div v-if="isCanvasLoading" class="canvas-loading-overlay">
        <v-progress-circular color="secondary" indeterminate :size="48" :width="4" />
        <span class="canvas-loading-text">Loading model…</span>
      </div>
    </Transition>
  </div>

  <!-- Use Teleport to render dialogs at document root to prevent DOM connection issues -->
  <Teleport to="body">
    <ConfirmDeleteDialog
      v-if="showEdgeDeleteDialog"
      :message="`Delete ${selectedLabel || 'this flow'} from the model? This cannot be undone.`"
      title="Delete data flow"
      :show="showEdgeDeleteDialog"
      @delete:canceled="showEdgeDeleteDialog = false"
      @delete:confirmed="onEdgeDelete"
    />
    <ConfirmDeleteDialog
      v-if="showNodeDeleteDialog"
      :message="`Delete ${selectedLabel || 'this element'} from the model? This cannot be undone.`"
      title="Delete element"
      :show="showNodeDeleteDialog"
      @delete:canceled="showNodeDeleteDialog = false"
      @delete:confirmed="onNodeDelete"
    />
    <ConfirmEdgeRerouteDialog
      v-if="showRerouteDialog && pendingReroute"
      :edge-label="rerouteEdgeLabel"
      :new-source-name="rerouteNewSource"
      :new-target-name="rerouteNewTarget"
      :old-source-name="rerouteOldSource"
      :old-target-name="rerouteOldTarget"
      :show="showRerouteDialog"
      @cancel="onRerouteCanceled"
      @confirm="onRerouteConfirmed"
    />
    <ModelDialog
      v-if="showModelDialog && modelId !== null"
      :id="modelId ?? ''"
      :show="showModelDialog"
      :show-file-actions="false"
      @model:closed="onModelDialogGone"
      @model:saved="onSaveModel"
    />
    <!-- Mounted while open, under the editor, so the editor's route guard reaches its leave check. -->
    <LinkValuesOverviewDialog
      v-if="showHoldings && modelId !== null"
      :back="holdingsLink?.back"
      :initial-view="holdingsLink?.initialView"
      :landing="holdingsLink?.landing ?? false"
      :model-id="modelId ?? ''"
      :model-name="modelName ?? ''"
      @close="onHoldingsGone"
      @landing="onHoldingsLanding"
      @open-flow="onOpenFlow"
      @open-holder="onOpenHolder"
      @update:snack-bar="snackBar = $event"
    />
    <!-- A data item's dialog, opened by an item link. -->
    <DataItemEditor
      ref="itemEditor"
      holding-links
      @closed="onItemEditorGone"
      @deleted="onItemEditorGone"
      @open-holding="onItemHolding"
      @update:snack-bar="snackBar = $event"
    />
  </Teleport>

  <v-snackbar
    v-model="snackBar.show"
    class="dt-shared-snackbar"
    :color="snackbarColor(snackBar.color)"
    location="top"
    :timeout="8000"
  >
    {{ snackBar.message }}
  </v-snackbar>

  <!-- The way back to the module view a link came from: its own state, never written by the messages above, with no
       timeout. At the top end, left of the canvas sidebar, clear of the settings window and of the Undo snackbars at
       the bottom. What the landing could not do is its second line. -->
  <v-snackbar
    class="dt-back-snackbar"
    content-class="dt-back-snackbar-content"
    location="top end"
    :model-value="backShown"
    :timeout="-1"
  >
    <span class="dt-back-text">Opened from {{ routeBackOffered ? backLink?.title : 'Data holdings' }}</span>
    <span v-if="backNote && routeBackOffered" class="dt-back-note d-block">{{ backNote }}</span>
    <template #actions>
      <v-btn v-if="returnView" class="dt-back-links" color="foreground" prepend-icon="mdi-table-arrow-left" variant="text" @click="backToHoldings">Back to Data holdings</v-btn>
      <LinkBackButton v-if="routeBackOffered && backLink" :back="backLink" class="dt-back-action" color="foreground" :go="goBack" />
      <v-btn aria-label="Dismiss way back" class="dt-back-dismiss" color="foreground" icon="mdi-close" size="small" variant="text" @click="dismissBack" />
    </template>
  </v-snackbar>
  <!-- Always there, so a screen reader hears each landing as it is written. -->
  <span aria-live="polite" class="dt-link-live dt-sr">{{ linkLive }}</span>
</template>

<style>
  @import '@/components/DataFlow/Style/main.css';

  /* The Back snackbar keeps to the left of the canvas sidebar: its top offset is the sidebar's, and its end margin
     clears the sidebar's width and offset. Unscoped: the snackbar's content is teleported out of this component. */
  .v-snackbar .dt-back-snackbar-content {
    margin-top: var(--dt-sidebar-top);
    margin-inline-end: calc(var(--dt-sidebar-right) + var(--dt-sidebar-width) + 12px);
  }
  /* Read by a screen reader, not shown. */
  .dt-sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>

<style scoped>
/* The editor takes focus only as the last fallback after the way back is dismissed: a ring for the keyboard only. */
.data-flow-root:focus:not(:focus-visible) {
  outline: none;
}
.data-flow-root {
  width: 100%;
  height: 100%;
  display: flex;
  position: relative;
}

.canvas-loading-overlay {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  background-color: rgb(var(--v-theme-surface));
}

.canvas-loading-text {
  color: rgba(var(--v-theme-on-surface), 0.7);
  font-size: 0.9rem;
}

/* Only animate the leave — the overlay is present from first paint, so a fade-in
   would itself flash the empty canvas underneath. */
.canvas-fade-leave-active {
  transition: opacity 0.3s ease;
}

.canvas-fade-leave-to {
  opacity: 0;
}

.vue-flow {
  width: 100%;
  height: 100%;
}

.dt-flow-markers {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
  pointer-events: none;
}

.vue-flow__container {
  position: fixed !important;
}

.controls {
  background-color: rgb(var(--v-theme-surface));
  opacity: 0.9;
  transition: background-color 0.2s ease;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 10px;
  padding: 11px;
  margin: 10px;
  position: fixed;
  /* With the margin, its foot is level with the settings window's. */
  bottom: 2px;
  right: 25px;
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.2);
}
</style>
