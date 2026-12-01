<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, onMounted, ref, useAttrs, watch, Teleport } from 'vue'
  import { Controls } from '@vue-flow/controls'
  import {
    Connection,
    Edge,
    getRectOfNodes,
    MarkerType,
    type Node,
    useVueFlow,
    VueFlow,
  } from '@vue-flow/core'
  import { getId, getNewName, nodeTypes, useDragAndDrop } from '@/utils/dataFlowUtils'
  import { resolveEditorLink, type EditorLinkTarget, type SettingsTab } from '@/utils/editorLink'
  import { FLOW_ARROW_IN, FLOW_ARROW_OUT, neighbourhood, neighbourhoodCss, searchCss } from '@/utils/flowNeighbourhood'
  import type { CanvasSearchResult } from '@/utils/flowSearch'
  import CanvasSearch from '@/components/DataFlow/CanvasSearch.vue'
  import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'

  import { useFlowStore, crownJewelClass } from '@/stores/flowStore'
  import DataFlowBackground from '@/components/DataFlow/DataFlowBackground.vue'
  import ProcessNode from '@/components/DataFlow/Nodes/ProcessNode.vue'
  import StoreNode from '@/components/DataFlow/Nodes/StoreNode.vue'
  import ExtEntNode from '@/components/DataFlow/Nodes/ExtEntNode.vue'
  import BoundaryNode from '@/components/DataFlow/Nodes/BoundaryNode.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import ConfirmEdgeRerouteDialog from '@/components/Dialogs/DataFlow/ConfirmEdgeRerouteDialog.vue'
  import ModelDialog from '@/components/Dialogs/Model/ModelDialog.vue'
  import { useRecentModels } from '@/composables/useRecentModels'

  interface SnackBar {
    show: boolean;
    message: string;
    color: string;
  }

  interface NodeWithComputedPosition extends Node {
    computedPosition?: {
      x: number;
      y: number;
    };
  }

  const showNodeDeleteDialog = ref(false)
  const showEdgeDeleteDialog = ref(false)
  const newNodePosition = ref<{ x: number; y: number } | null>(null)
  const newNodeType = ref<string>('')
  const openSettings = ref(false)
  // Id of the most recently drag-dropped / connected element. SettingsWindow uses this to swap trash → "Discard new".
  const freshlyCreatedId = ref<string | null>(null)

  const {
    onNodeDrag,
    onNodeDragStop,
    getIntersectingNodes,
    updateNode,
    onInit,
    onConnect,
    onNodesChange,
    onEdgesChange,
    applyNodeChanges,
    onNodeDoubleClick,
    onEdgeDoubleClick,
    applyEdgeChanges,
    getNodes,
    getEdges,
    addSelectedNodes,
    addSelectedEdges,
    screenToFlowCoordinate,
    fitView,
  } = useVueFlow()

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
  // its settings on that tab. Read once, like the model id, and applied to the first load of that model only.
  const pendingLink = { element: route.query.element, tab: route.query.tab }
  const linkedModelId = modelId.value
  let linkApplied = false
  const requestedTab = ref<SettingsTab | null>(null)
  const showModelDialog = ref(false)
  const router = useRouter()
  const flowStore = useFlowStore()
  const attrs = useAttrs()

  const getChildNodes = (node: Node) => getNodes.value.filter(n => n.parentNode === node.id)

  const selectedItem = computed(() => flowStore.selectedItem)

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

  // Selects a resolved element in the store (which the settings panel reads) and in vue-flow (which draws the
  // selection; outside a Shift multi-select this clears any other), then frames it: a node on itself, a flow on its two
  // ends. The default boundary is no canvas node, so it is only selected, as a click on the empty canvas does.
  const selectAndFrame = (target: EditorLinkTarget) => {
    flowStore.setSelectedItem({ item: target.item })
    if (target.kind === 'node') addSelectedNodes(getNodes.value.filter(n => n.id === target.item.id))
    if (target.kind === 'edge') addSelectedEdges(getEdges.value.filter(e => e.id === target.item.id))
    if (target.focusNodeIds.length) fitView({ nodes: target.focusNodeIds, padding: 0.4, maxZoom: 1.5 })
  }

  const onSearchPick = (result: CanvasSearchResult) => {
    const target = resolveEditorLink({ element: result.id }, {
      nodes: flowStore.nodes,
      edges: flowStore.edges,
      defaultBoundary: flowStore.defaultBoundary,
      defaultBoundaryId: flowStore.defaultBoundaryId,
    })
    if (target) selectAndFrame(target)
  }
  const snackBar = ref<SnackBar>({ show: false, message: '', color: '' })
  // Covers the canvas until the model is loaded AND framed, hiding both the
  // empty-canvas flash and the fitView() viewport jump on first paint.
  const isCanvasLoading = ref(true)
  flowStore.fetchMitreAttackTactics()

  // Load a model's data, then frame it with fitView before revealing the canvas.
  // The setTimeout gives vue-flow a beat to measure the freshly-mounted nodes so
  // fitView centers on real dimensions rather than zero-sized placeholders.
  const loadAndFrame = async (model: string) => {
    isCanvasLoading.value = true
    let loaded = false
    try {
      // null when a newer load overtook this one
      loaded = (await flowStore.fetchData({ model })) != null
    } finally {
      await nextTick()
      setTimeout(() => {
        fitView()
        // One attempt, on the first load of the linked model: a failed or overtaken load does not leave it for later.
        if (!linkApplied && model === linkedModelId) {
          linkApplied = true
          if (loaded) applyEditorLink()
        }
        isCanvasLoading.value = false
      }, 100)
    }
  }

  // Runs in loadAndFrame's settle timer, after the whole-model frame and before the overlay lifts, so the frame never
  // visibly jumps. Only against what that load of the linked model put in the store.
  const applyEditorLink = () => {
    if (flowStore.modelId !== linkedModelId) return
    const link = resolveEditorLink(pendingLink, {
      nodes: flowStore.nodes,
      edges: flowStore.edges,
      defaultBoundary: flowStore.defaultBoundary,
      defaultBoundaryId: flowStore.defaultBoundaryId,
    })
    if (!link) {
      // A link to an element the model no longer has (deleted, or re-created under a new id) says so, rather than
      // looking like a link that did nothing.
      if (typeof pendingLink.element === 'string' && pendingLink.element) {
        snackBar.value = { show: true, message: 'The linked element is not in this model.', color: 'warning' }
      }
      return
    }
    selectAndFrame(link)
    if (link.tab) {
      requestedTab.value = link.tab
      openSettings.value = true
    }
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
  const getAllDescendantNodes = (node: Node): Node[] => {
    const directChildren = getChildNodes(node)
    const allDescendants: Node[] = [...directChildren]
    
    for (const child of directChildren) {
      // Recursively get descendants of each child
      const childDescendants = getAllDescendantNodes(child)
      allDescendants.push(...childDescendants)
    }
    
    return allDescendants
  }
  const findInnermostBoundary = (boundaries: Node[]): Node | null => {
    return boundaries.reduce((innermost: Node | null, boundary: Node) => {
      // Use width/height properties directly from Vue Flow Node
      const boundaryWidth = boundary.width || (boundary as any).dimensions?.width || 0
      const boundaryHeight = boundary.height || (boundary as any).dimensions?.height || 0
      const area = boundaryWidth * boundaryHeight
      
      if (!innermost) return boundary
      
      const innermostWidth = innermost.width || (innermost as any).dimensions?.width || 0
      const innermostHeight = innermost.height || (innermost as any).dimensions?.height || 0
      const innermostArea = innermostWidth * innermostHeight
      
      return area < innermostArea ? boundary : innermost
    }, null)
  }

  const findIntersectingBoundary = (node: Node) => {
    const intersections = getIntersectingNodes(node, false)
    const intersectionIds = intersections.map(intersection => intersection.id)

    // Get all descendant nodes of the current node (if it's a boundary with children)
    const descendantNodeIds = node.type === 'BOUNDARY' ? getAllDescendantNodes(node).map(child => child.id) : []

    // Filter out the node itself and its descendants from potential parent boundaries
    const containingBoundaries = getNodes.value.filter(boundaryNode => {
      return boundaryNode.type === 'BOUNDARY' && 
             intersectionIds.includes(boundaryNode.id) &&
             boundaryNode.id !== node.id &&
             !descendantNodeIds.includes(boundaryNode.id) // Don't include descendant boundaries as potential parents
    })

    if (containingBoundaries.length > 0) {
      const innermostBoundary = findInnermostBoundary(containingBoundaries)
      if (innermostBoundary) {
        // Get dimensions consistently
        const nodeWidth = node.width || (node as any).dimensions?.width || 0
        const nodeHeight = node.height || (node as any).dimensions?.height || 0
        const boundaryWidth = innermostBoundary.width || (innermostBoundary as any).dimensions?.width || 0
        const boundaryHeight = innermostBoundary.height || (innermostBoundary as any).dimensions?.height || 0
        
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

  const getMinDimensions = (boundary: Node) => {
    const childNodes = getChildNodes(boundary)
    const childNodesRect = getRectOfNodes(childNodes)
    const boundaryPos = (boundary as NodeWithComputedPosition).computedPosition || boundary.position
    const minWidth = childNodesRect.width + (childNodesRect.x - boundaryPos.x) + 10
    const minHeight = childNodesRect.height + (childNodesRect.y - boundaryPos.y) + 10

    return {
      minWidth,
      minHeight,
    }
  }

  const setParentBoundary = (node: Node) => {
    const intersectingBoundary = findIntersectingBoundary(node)

    for (const n of getNodes.value) {
      updateNode(n.id, { class: crownJewelClass(n.data) ?? '' })
    }

    if ( intersectingBoundary ) {
      const nodePos = (node as NodeWithComputedPosition).computedPosition || node.position
      const boundaryPos = (intersectingBoundary as NodeWithComputedPosition).computedPosition || intersectingBoundary.position
      flowStore.updateNode({
        nodeId: node.id,
        updates: {
          parentNode: intersectingBoundary.id,
          position: {
            x: nodePos.x - boundaryPos.x,
            y: nodePos.y - boundaryPos.y,
          },
        },
      })
      const { minWidth, minHeight } = getMinDimensions(intersectingBoundary)
      flowStore.updateNode({
        nodeId: intersectingBoundary.id,
        updates: {
          data: {
            minWidth,
            minHeight,
          },
        },
      })
    } else {
      const nodePos = (node as NodeWithComputedPosition).computedPosition || node.position
      flowStore.updateNode({
        nodeId: node.id,
        updates: {
          parentNode: '',
          position: {
            x: nodePos.x,
            y: nodePos.y,
          },
        },
      })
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
    }
  })

  onEdgesChange(async changes => {
    const nextChanges = []
    let defaultBoundaryDeleteAttempted = false

    for (const change of changes) {
      if (change.type === 'remove') {
        if (change.id === flowStore.defaultBoundary?.id) {
          defaultBoundaryDeleteAttempted = true
          continue
        }
        showEdgeDeleteDialog.value = true
      } else {
        nextChanges.push(change)
      }
    }

    if (defaultBoundaryDeleteAttempted) {
      snackBar.value = { show: true, message: 'Cannot delete the default boundary.', color: 'warning' }
    }

    applyEdgeChanges(nextChanges)
  })

  onNodeDoubleClick(() => { openSettings.value = true })
  onEdgeDoubleClick(() => { openSettings.value = true })
  onBeforeRouteLeave(() => { flowStore.resetStore() })

  onNodesChange(async changes => {
    const nextChanges = []
    let defaultBoundaryDeleteAttempted = false

    for (const change of changes) {
      if (change.type === 'remove') {
        if (change.id === flowStore.defaultBoundary?.id) {
          defaultBoundaryDeleteAttempted = true
          continue
        }
        showNodeDeleteDialog.value = true
        showEdgeDeleteDialog.value = false
      } else {
        nextChanges.push(change)
      }
    }

    if (defaultBoundaryDeleteAttempted) {
      snackBar.value = { show: true, message: 'Cannot delete the default boundary.', color: 'warning' }
    }

    applyNodeChanges(nextChanges)
  })

  onNodeDrag(({ node: draggedNode }: { node: Node }) => {
    if (selectedItem.value?.id !== draggedNode.id) {
      flowStore.setSelectedItem({ item: draggedNode })
    }
    const intersectingBoundary = findIntersectingBoundary(draggedNode)

    for (const node of getNodes.value) {
      updateNode(node.id, { class: crownJewelClass(node.data) ?? '' })
    }

    if (intersectingBoundary) {
      updateNode(intersectingBoundary.id, { class: 'intersecting' })
    } else {
      for (const node of getNodes.value) {
        updateNode(node.id, { class: crownJewelClass(node.data) ?? '' })
      }
    }
  })

  onNodeDragStop(({ node: draggedNode }: { node: Node }) => {
    setParentBoundary(draggedNode)
  })

  const onBoundaryResize = (boundaryId: string) => {
    const boundaryNode = getNodes.value.find(node => node.id === boundaryId)
    if (!boundaryNode) return
    const { minWidth, minHeight } = getMinDimensions(boundaryNode)
    flowStore.updateNode({
      nodeId: boundaryId,
      updates: {
        data: {
          minWidth,
          minHeight,
        },
      },
    })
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
    newNodeType.value = type
    newNodePosition.value = position
    const nodeId = getId()

    const newNode = {
      id: nodeId,
      type,
      position: {
        x: position.x - nodeTypes[type].width / 2,
        y: position.y - nodeTypes[type].height / 2,
      },
      data: {
        label: getNewName({
          baseName: `New ${nodeTypes[type].displayName}`,
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-ignore - Complex type inference issue with flowStore.nodes
          existingNames: flowStore.nodes.map((node: Node) => (node.data?.label as string) || ''),
        }),
        description: `New ${type}`,
      },
      width: nodeTypes[type].width,
      height: nodeTypes[type].height,
      parentNode: '',
    }

    const onNodeCreated = (createdNode: Node | null) => {
      if (!createdNode) return
      freshlyCreatedId.value = createdNode.id
      // 300 ms wait gives vue-flow enough time to settle the new node's computedPosition
      // before findIntersectingBoundary inspects it. A single nextTick was racy and
      // intermittently mis-assigned (or missed) the parent boundary on drop.
      setTimeout(() => {
        try {
          const node = getNodes.value.find(n => n.id === createdNode.id)
          if (node) {
            setParentBoundary(node)
          }
        } catch (error) {
          console.warn('Error setting parent boundary:', error)
          for (const node of getNodes.value) {
            updateNode(node.id, { class: crownJewelClass(node.data) ?? '' })
          }
        }
      }, 300)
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
    if (selectedItem.value.type === 'BOUNDARY') {
      flowStore.deleteBoundaryNode({ boundaryId: selectedItem.value.id })
    } else {
      flowStore.deleteComponentNode({ componentId: selectedItem.value.id })
    }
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

  const onEdgeUpdate = ({ edge, connection }: { edge: Edge, connection: Connection }) => {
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
    // Force vue-flow to re-bind from flowStore.edges so the visual endpoint snaps back to the prior position.
    flowStore.edges = [...flowStore.edges]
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

  const editModel = () => { showModelDialog.value = true }

  const onSaveModel = (success: boolean, error: string | undefined) => {
    snackBar.value = {
      show: true,
      // message: success ? 'Model saved' : 'Failed to save model',
      message: success ? 'Model saved' : error ? error : 'Failed to save model',
      color: success ? 'success' : 'error',
    }
    showModelDialog.value = false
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

    const position = {
      x: event.clientX,
      y: event.clientY,
    }
    const flowPosition = screenToFlowCoordinate(position)

    const nodeWidth = nodeTypes[draggedType.value]?.width || 100
    const nodeHeight = nodeTypes[draggedType.value]?.height || 100

    const tempNode = {
      id: 'temp-ghost-node',
      type: draggedType.value,
      position: {
        x: flowPosition.x - nodeWidth / 2,
        y: flowPosition.y - nodeHeight / 2,
      },
      dimensions: {
        width: nodeWidth,
        height: nodeHeight,
      },
      computedPosition: {
        x: flowPosition.x - nodeWidth / 2,
        y: flowPosition.y - nodeHeight / 2,
      },
    }

    for (const node of getNodes.value) {
      updateNode(node.id, { class: crownJewelClass(node.data) ?? '' })
    }

    const intersectingBoundary = findIntersectingBoundary(tempNode)

    if (intersectingBoundary) {
      updateNode(intersectingBoundary.id, { class: 'intersecting' })
    }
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
      flowStore.editMode = true
      snackBar.value = { show: true, message: 'Edit mode is on. Click the padlock to lock the canvas again.', color: 'info' }
    }
    onDrop(event, onNodeDrop)
  }

  const handleDragLeave = () => {
    onDragLeave()

    for (const node of getNodes.value) {
      updateNode(node.id, { class: crownJewelClass(node.data) ?? '' })
    }
  }

  const redirectToIssue = () => {
    router.push({ path: '/issues' })
  }
</script>

<template>
  <!-- eslint-disable vue/attribute-hyphenation -->
  <!-- eslint-disable vue/no-lone-template -->
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <div class="data-flow-root dnd-flow" v-bind="attrs" @drop="onCanvasDrop">
    <VueFlow
      :apply-default="false"
      class="vue-flow"
      :class="{ 'dt-flow-focus': canvasCss !== '' }"
      :connection-line-options="{ markerEnd: 'arrowclosed' }"
      :default-viewport="{ zoom: 1.5 }"
      :delete-key-code="flowStore.editMode ? 'Backspace' : null"
      :edges="flowStore.edges"
      :edges-updatable="flowStore.editMode"
      :elevate-edges-on-select="true"
      :max-zoom="4"
      :min-zoom="0.2"
      :nodes="flowStore.nodes"
      :nodes-connectable="flowStore.editMode"
      :nodes-draggable="flowStore.editMode"
      @dragleave="handleDragLeave"
      @dragover="handleDragOver"
      @edge-click="onEdgeClick"
      @edge-update="onEdgeUpdate"
      @keydown.esc="openSettings = false"
      @node-click="onNodeClick"
      @pane-click="onPaneClick"
    >
      <DataFlowBackground
        :freshlyCreatedId="freshlyCreatedId"
        :modelId="modelId"
        :requestedTab="requestedTab"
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
        @open-model="openModel"
        @open-search="openSearch"
        @redirect:issue="redirectToIssue"
        @requested-tab-applied="requestedTab = null"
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
        <BoundaryNode :id="props.id" :data="props.data" @resize:start="onBoundaryResize" />
      </template>

      <!-- Zoom in, zoom out and fit view. Vue Flow's own interactivity lock is hidden: the rail's edit lock
           (flowStore.editMode) is the one lock. Vue Flow's would unlock dragging and connecting in view mode,
           and lock selecting, which nothing turns back on. -->
      <Controls
        class="controls"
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
        <v-progress-circular color="primary" indeterminate :size="48" :width="4" />
        <span class="canvas-loading-text">Loading model…</span>
      </div>
    </Transition>
  </div>

  <!-- Use Teleport to render dialogs at document root to prevent DOM connection issues -->
  <Teleport to="body">
    <ConfirmDeleteDialog
      v-if="showEdgeDeleteDialog"
      :message="`Are you sure you want to delete the edge ${selectedItem?.label ?? ''}?`"
      :show="showEdgeDeleteDialog"
      @delete:canceled="showEdgeDeleteDialog = false"
      @delete:confirmed="onEdgeDelete"
    />
    <ConfirmDeleteDialog
      v-if="showNodeDeleteDialog"
      :message="`Are you sure you want to delete the node ${selectedItem?.label ?? ''}?`"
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
      @model:closed="showModelDialog = false"
      @model:saved="onSaveModel"
      @redirect:issue="redirectToIssue"
    />
  </Teleport>

  <v-snackbar
    v-model="snackBar.show"
    :color="snackBar.color"
    :timeout="5000"
    top
  >
    {{ snackBar.message }}
  </v-snackbar>
</template>

<style>
  @import '@/components/DataFlow/Style/main.css';
</style>

<style scoped>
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
  bottom: 35px;
  right: 25px;
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.2);
}
</style>
