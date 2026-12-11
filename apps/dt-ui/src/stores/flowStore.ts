// useFlowStore.ts

import { defineStore } from 'pinia'
import { nextTick, ref, toRaw } from 'vue'
import apolloClient from '@/plugins/apolloClient'
import { Edge, Node } from '@vue-flow/core'
import { resolveEffectiveZone } from '@/utils/effectiveZone'
import { projectEdit } from '@/utils/editProjection'
import type { LinkBaselines } from '@dethernety/dt-core'
import {
  // Core classes
  DtBoundary, DtClass, DtComponent, DtControl, DtDataflow, DtDataItem,
  DtExposure, DtMitreAttack, DtModel, DtModule, DtUtils,

  // Supersede orchestration helper (pure, Vue-free).
  executeSupersedeFlow,

  // Core types
  Exposure, Class, Control, DataItem, DirectDescendant, Model, Module,
  MitreAttackTactic, MitreAttackTechnique,
  ChangeElementBindingResult,
  DispositionKind, DispositionMutationResult, Conduit,
} from '@dethernety/dt-core'

// Crown-jewel components carry a `crown-jewel` class on the vue-flow wrapper so the
// gold treatment (main.css) can render. Riding `node.class` (not a manual DOM class)
// keeps it across re-renders. Derived purely from `data.crownJewel` wherever a
// component node is (re)built — boundaries never set it. Exported so the canvas's
// drag handlers (which reset `node.class` for boundary-intersection feedback) can
// preserve it rather than clobber it.
export const crownJewelClass = (data: any): string | undefined =>
  data?.crownJewel === true ? 'crown-jewel' : undefined

// A holder can be joined to one data item by more than one link, and the platform then lists the item once per link.
// An element's data items enter the store here, as the model loads and as a save answers, each id once, so no view
// lists, counts or names an item twice.
const uniqueIds = (ids: string[] | undefined): string[] | undefined => (ids ? [...new Set(ids)] : ids)
const withUniqueDataItems = <T extends { data?: any }>(element: T): T =>
  Array.isArray(element.data?.dataItems)
    ? { ...element, data: { ...element.data, dataItems: uniqueIds(element.data.dataItems) } }
    : element

export const useFlowStore = defineStore('flow', () => {
  // === DEPENDENCIES ===
  const dtUtils = new DtUtils(apolloClient)
  const dtModel = new DtModel(apolloClient)
  const dtModule = new DtModule(apolloClient)
  const dtComponent = new DtComponent(apolloClient)
  const dtBoundary = new DtBoundary(apolloClient)
  const dtDataflow = new DtDataflow(apolloClient)
  const dtDataItem = new DtDataItem(apolloClient)
  const dtExposure = new DtExposure(apolloClient)
  const dtClass = new DtClass(apolloClient)
  const dtMitreAttack = new DtMitreAttack(apolloClient)
  const dtControl = new DtControl(apolloClient)

  // === STATE VARIABLES ===
  const nodes = ref<Node[]>([])
  const edges = ref<Edge[]>([])
  const controls = ref<Control[]>([])
  const dataItems = ref<DataItem[]>([])
  const modules = ref<Module[]>([])

  const modelId = ref<string | undefined>(undefined)
  const currentModel = ref<Model | null>(null)
  const defaultBoundary = ref<Node | null>(null)
  const defaultBoundaryId = ref<string | undefined>(undefined)
  const selectedItem = ref<Node | Edge | null>(null)
  const mitreAttackTactics = ref<MitreAttackTactic[]>([])

  // === UI PREFERENCES ===
  const editMode = ref(false)
  // Set once per load: did THIS model open with no elements? A pristine canvas
  // gets a different starting posture (unlocked, palette open) from a populated
  // one. Deliberately a load-time fact, not a computed over `nodes` — adding the
  // first element must not undo that posture.
  const openedEmpty = ref(false)

  // === ERROR AND LOADING STATES ===
  const errors = ref<Record<string, string>>({})
  const isLoading = ref(false)
  const operationStates = ref<Record<string, boolean>>({})
  
  // === TEMPORARY NODE TRACKING ===
  const pendingNodes = ref<Set<string>>(new Set())
  const tempNodeMapping = ref<Map<string, string>>(new Map()) // temp ID -> real ID
  const deferredUpdates = ref<Map<string, Array<{ updates: object; timestamp: number }>>>(new Map()) // temp ID -> queued updates

  // === IN-FLIGHT MODEL LOAD ===
  // Plain let (not a ref) — in-flight metadata, not reactive state.
  let activeModelLoad: string | null = null

  // === ERROR HANDLING ===
  const handleApiError = (error: Error, action: string): string => {
    const errorMessage = error.message || error.toString()
    
    if (errorMessage.includes('401') || errorMessage.includes('unauthorized')) {
      return 'Please log in again to continue'
    }
    if (errorMessage.includes('403') || errorMessage.includes('forbidden')) {
      return 'Access denied to this resource'
    }
    if (errorMessage.includes('404') || errorMessage.includes('not found')) {
      return 'Resource not found'
    }
    if (errorMessage.includes('network') || errorMessage.includes('fetch')) {
      return 'Connection failed. Please check your internet connection.'
    }
    if (errorMessage.includes('timeout')) {
      return 'Request timed out. Please try again.'
    }
    
    return `Failed to ${action}. Please try again.`
  }

  const setError = (key: string, message: string) => {
    errors.value = { ...errors.value, [key]: message }
  }

  const clearError = (key: string) => {
    const newErrors = { ...errors.value }
    delete newErrors[key]
    errors.value = newErrors
  }

  const clearAllErrors = () => {
    errors.value = {}
  }

  // === LOADING STATE MANAGEMENT ===
  const setOperationLoading = (operation: string, loading: boolean) => {
    operationStates.value = { ...operationStates.value, [operation]: loading }
  }

  const isOperationLoading = (operation: string): boolean => {
    return operationStates.value[operation] || false
  }

  // Saves of one data item in flight, counted: its loading flag stays up until the last of them answers, so a caller
  // that waits for the item to be idle is not let through by the first answer while another save still runs.
  const dataItemSavesInFlight = new Map<string, number>()
  // Each data-item save is numbered as it starts, so an element save can tell which item saves overlapped it. Not
  // reset with the store: an element save sent before a reset must still see the saves that start after it.
  let dataItemSaveSeq = 0
  const lastDataItemSaveStart = new Map<string, number>()
  // A reset starts a new generation; a save of an earlier one that answers afterwards writes nothing into this one.
  let storeEpoch = 0

  /**
   * What an element save must leave alone in its answer: the data items with a save in flight when it was sent, and
   * those whose save started since. An element save never writes a data item's own fields, so its copy of such an
   * item can only be older than that item's own save, whose answer re-pins it.
   */
  const dataItemSyncMark = () => ({ seq: dataItemSaveSeq, busy: new Set(dataItemSavesInFlight.keys()), epoch: storeEpoch })
  type DataItemSyncMark = ReturnType<typeof dataItemSyncMark>

  // === TEMPORARY NODE HELPERS ===
  const isPendingNode = (nodeId: string): boolean => {
    // Only genuinely mid-creation nodes are pending. A temp id whose create has
    // resolved is no longer pending — updateNode translates it via getRealNodeId.
    return pendingNodes.value.has(nodeId)
  }

  const getRealNodeId = (nodeId: string): string => {
    return tempNodeMapping.value.get(nodeId) || nodeId
  }

  const queueUpdateForTempNode = (tempId: string, updates: object) => {
    if (!deferredUpdates.value.has(tempId)) {
      deferredUpdates.value.set(tempId, [])
    }
    deferredUpdates.value.get(tempId)!.push({ updates, timestamp: Date.now() })
  }

  // Owns the tail of a temp node's lifecycle: flush every queued update to the
  // real node, then clear the pending flag. Clearing pendingNodes HERE (rather
  // than in the create flow after the await) makes stop-accepting atomic with
  // the final drain — see the cleanup note below.
  const applyDeferredUpdates = async (tempId: string, realId: string) => {
    const initial = deferredUpdates.value.get(tempId)
    if (!initial || initial.length === 0) {
      // Nothing queued during creation — still retire the pending flag.
      pendingNodes.value.delete(tempId)
      deferredUpdates.value.delete(tempId)
      return
    }

    // Small delay to ensure the real node is fully created and in the store.
    await new Promise(resolve => setTimeout(resolve, 100))

    // Verify the real node exists before applying updates.
    const realNodeExists = getNodeById({ nodeId: realId }) || realId === defaultBoundaryId.value
    if (!realNodeExists) {
      console.warn(`Real node ${realId} not found when applying deferred updates. Skipping.`)
      pendingNodes.value.delete(tempId)
      deferredUpdates.value.delete(tempId)
      return
    }

    // Drain loop: re-check the queue after every network round-trip so updates
    // queued DURING the awaits (while the node is still pending) are applied,
    // not dropped. `processed` advances monotonically over the stable array
    // instance (queueUpdateForTempNode only ever pushes), so nothing is
    // double-applied or skipped.
    const MAX_FLUSH_ITERATIONS = 50 // runaway backstop
    let processed = 0
    let iterations = 0
    while (true) {
      const queue = deferredUpdates.value.get(tempId)
      if (!queue || queue.length === processed) break
      if (++iterations > MAX_FLUSH_ITERATIONS) {
        console.warn(`applyDeferredUpdates for ${tempId} exceeded ${MAX_FLUSH_ITERATIONS} iterations; abandoning remaining updates`)
        break
      }
      const batch = queue.slice(processed)
      processed = queue.length

      // Fold this batch: latest class update wins; node updates deep-merge.
      let classId: string | undefined
      const nodeUpdates: any = {}
      batch.forEach(({ updates: update }) => {
        if ('classId' in update) {
          classId = (update as any).classId
        } else {
          dtUtils.deepMerge(nodeUpdates, update)
        }
      })

      if (classId) {
        // updateNodeClass surfaces its own failures via dtUtils.handleError; the
        // try/catch is defensive only (it should not throw).
        try {
          await updateNodeClass({ nodeId: realId, classId })
        } catch (error) {
          dtUtils.handleError({ action: 'applyDeferredUpdates', error })
        }
      }
      if (Object.keys(nodeUpdates).length > 0) {
        try {
          // updateNode reverts and returns false (silently) on failure — surface it
          // here so a deferred write that fails isn't swallowed after we told the
          // user "will be applied once the item finishes saving".
          const ok = await updateNode({ nodeId: realId, updates: nodeUpdates, skipDeferredQueue: true })
          if (!ok) {
            dtUtils.handleError({ action: 'applyDeferredUpdates', error: new Error(`Deferred update to ${realId} was not applied`) })
          }
        } catch (error) {
          dtUtils.handleError({ action: 'applyDeferredUpdates', error })
        }
      }
    }

    // Stop accepting new deferred writes for this temp id, atomically with the
    // terminal length-check above (no await between): a late write either
    // landed before the check (so it was flushed) or runs after (so it sees
    // pendingNodes cleared and updateNode translates temp -> real directly).
    pendingNodes.value.delete(tempId)
    deferredUpdates.value.delete(tempId)
  }

  // === STATE SYNCHRONIZATION HELPERS ===
  const syncDataItems = (newDataItems: DataItem[], mark?: DataItemSyncMark) => {
    // An element save sent before a reset answers for the model as it was.
    if (mark !== undefined && mark.epoch !== storeEpoch) return
    newDataItems?.forEach((dataItem: DataItem) => {
      const index = getDataItemIndexById({ dataItemId: dataItem.id })
      // An item whose own save overlapped the element save is left as it is (see dataItemSyncMark); the loading test
      // also covers a caller without a mark. An item not cached yet is still added: its own save only ever replaces a
      // cached copy.
      const key = `updateDataItem-${dataItem.id}`
      const overlapped = isOperationLoading(key)
        || (mark !== undefined && (mark.busy.has(key) || (lastDataItemSaveStart.get(key) ?? 0) > mark.seq))
      if (index !== -1 && overlapped) return
      if (index !== -1) {
        dataItems.value.splice(index, 1, dataItem)
      } else {
        dataItems.value.push(dataItem)
      }
    })
    dataItems.value = [...dataItems.value]
  }

  const syncControls = (newControls: Control[]) => {
    newControls?.forEach((control: Control) => {
      const index = getControlIndexById({ controlId: control.id })
      if (index !== -1) {
        controls.value.splice(index, 1, control)
      } else {
        controls.value.push(control)
      }
    })
    controls.value = [...controls.value]
  }

  // === DATA VALIDATION ===
  /**
   * `nameRequired` is the difference between the two callers rather than a flag for its own sake. A
   * create must have a name. An update is partial, so a name that is not being written has nothing to
   * validate — but one that IS written still cannot be blank, and neither caller may skip that.
   */
  const validateDataItem = (
    data: { name?: string, description?: string, elementId: string },
    { nameRequired }: { nameRequired: boolean },
  ): string[] => {
    const errors: string[] = []
    
    if (nameRequired && data.name === undefined) {
      errors.push('Name is required')
    } else if (data.name !== undefined) {
      if (!data.name.trim()) {
        errors.push('Name is required')
      } else if (data.name.length > 100) {
        errors.push('Name must be 100 characters or less')
      }
    }
    
    if (!data.elementId?.trim()) {
      errors.push('Element ID is required')
    }
    
    if (data.description && data.description.length > 500) {
      errors.push('Description must be 500 characters or less')
    }
    
    return errors
  }

  // Validation for node data (available for future use)
  // const validateNodeData = (data: { label?: string, description?: string }): string[] => {
  //   const errors: string[] = []
  //   
  //   if (data.label && data.label.length > 100) {
  //     errors.push('Label must be 100 characters or less')
  //   }
  //   
  //   if (data.description && data.description.length > 500) {
  //     errors.push('Description must be 500 characters or less')
  //   }
  //   
  //   return errors
  // }
  const resetStore = () => {
    nodes.value = []
    edges.value = []
    controls.value = []
    dataItems.value = []
    modules.value = []

    modelId.value = undefined
    currentModel.value = null
    defaultBoundaryId.value = undefined
    selectedItem.value = null
    mitreAttackTactics.value = []
    activeModelLoad = null
    
    // Clear error and loading states
    clearAllErrors()
    isLoading.value = false
    operationStates.value = {}
    dataItemSavesInFlight.clear()
    lastDataItemSaveStart.clear()
    storeEpoch++
    
    // Clear temporary node tracking
    pendingNodes.value.clear()
    tempNodeMapping.value.clear()
    deferredUpdates.value.clear()

    // Reset UI preferences
    editMode.value = false
    openedEmpty.value = false
  }

  const setModelId = ({ newModelId }: { newModelId: string }) => { modelId.value = newModelId }
  const getModels = () => { return dtModel.getNotRepresentingModels({ modelId: modelId.value || '' }) }
  const getModelData = async ({ modelId }: { modelId: string }): Promise<any> => { return dtModel.getModelData({ modelId }) }

  const updateRepresentedModel = async (
    { nodeId, modelId }: { nodeId: string, modelId: string }
  ): Promise<ChangeElementBindingResult | null> => {
    const operationKey = `updateRepresentedModel-${nodeId}`

    try {
      clearError(operationKey)
      setOperationLoading(operationKey, true)

      let node: Node | null = null
      if (nodeId === defaultBoundaryId.value) {
        // @ts-ignore
        node = defaultBoundary.value
      } else {
        node = getNodeById({ nodeId }) || null
      }

      // @ts-ignore - Type instantiation issue with Node
      if (!node) {
        throw new Error('Node not found')
      }

      return await dtClass.changeElementBinding({
        elementId: nodeId,
        target: { kind: 'REPRESENTED_MODEL', modelId },
      })
    } catch (error) {
      const errorMessage = handleApiError(error as Error, 'update represented model')
      setError(operationKey, errorMessage)
      dtUtils.handleError({ action: 'updateRepresentedModel', error })
      return null
    } finally {
      setOperationLoading(operationKey, false)
    }
  }

  /// ////////////////////////////////
  // Module operations
  const getModuleByName = async ({ moduleName }: { moduleName: string }): Promise<Module> => {
    return dtModule.getModuleByName(moduleName)
  }
  const getModuleById = async ({ moduleId }: { moduleId: string }): Promise<Module> => {
    return dtModule.getModuleById(moduleId)
  }
  const resetModule = async ({ moduleId }: { moduleId: string}): Promise<Boolean> => {
    if (!moduleId) return false
    return dtModule.resetModule(moduleId)
  }

  /// ////////////////////////////////
  // Node operations
  const getNodeById = ({ nodeId }: { nodeId: string }): any => { 
    return nodes.value.find((node: any) => node.id === nodeId) 
  }
  const getNodeIndexById = ({ nodeId }: { nodeId: string }): number => { return nodes.value.findIndex(node => node.id === nodeId) }
  const setSelectedItem = ({ item }: { item: Node | Edge | null }) => { selectedItem.value = item }
  const getDataItemIndexById = ({ dataItemId }: { dataItemId: string }): number => { return dataItems.value.findIndex(dataItem => dataItem.id === dataItemId) }
  const getControlIndexById = ({ controlId }: { controlId: string | undefined }): number => { return controls.value.findIndex(control => control.id === controlId) }
  const getComponentRepresentedModel = ({ componentId }: { componentId: string }) => { return dtComponent.getComponentRepresentedModel({ componentId }) }
  const getBoundaryRepresentedModel = ({ boundaryId }: { boundaryId: string }) => { return dtBoundary.getBoundaryRepresentedModel({ boundaryId }) }

  const createComponentNode = async ({ newNode, classId }: { newNode: Node, classId: string }): Promise<Node | null> => {
    const operationKey = 'createComponent'
    
    // Optimistic update
    const tempId = `temp-${Date.now()}`
    const optimisticNode = {
      id: tempId,
      type: newNode.type,
      position: newNode.position,
      data: {
        ...newNode.data,
        pending: true,
        label: newNode.data?.label || 'Creating...'
      }
    } as any
    
    try {
      clearError(operationKey)
      setOperationLoading(operationKey, true)
      
      // Track pending node
      pendingNodes.value.add(tempId)
      
      // Add optimistic node immediately
      nodes.value.push(optimisticNode)
      selectedItem.value = optimisticNode
      
      const createdComponent = await dtComponent.createComponentNode({ 
        newNode, 
        classId, 
        defaultBoundaryId: defaultBoundaryId.value || '' 
      })
      
      if (createdComponent) {
        // Replace optimistic update with real data
        const index = nodes.value.findIndex((n: any) => n.id === tempId)
        if (index !== -1) {
          // Replace the temporary node with the created component, preserving type safety
          // @ts-ignore
          nodes.value.splice(index, 1, createdComponent)
          // Update mapping for any pending operations
          tempNodeMapping.value.set(tempId, createdComponent.id)
          // Update selection if it was pointing to temp node
          if (selectedItem.value && (selectedItem.value as any).id === tempId) {
            selectedItem.value = createdComponent
          }
          // Ensure reactivity
          nodes.value = nodes.value.slice()
        }
        
        // Apply any deferred updates that were queued while the node was being created.
        // applyDeferredUpdates retires pendingNodes[tempId] atomically with its final
        // drain (closing the queue-vs-stop-accepting race), so no delete is needed here.
        await applyDeferredUpdates(tempId, createdComponent.id)

        // Clean up mapping after a delay to handle any race conditions
        setTimeout(() => tempNodeMapping.value.delete(tempId), 1000)
        
        return createdComponent
      }
      
      throw new Error('Failed to create component')
    } catch (error) {
      // Remove failed optimistic update
      nodes.value = nodes.value.filter(n => n.id !== tempId)
      selectedItem.value = null
      
      // Clean up tracking and deferred updates
      pendingNodes.value.delete(tempId)
      deferredUpdates.value.delete(tempId)
      tempNodeMapping.value.delete(tempId)
      
      const errorMessage = handleApiError(error as Error, 'create component')
      setError(operationKey, errorMessage)
      return null
    } finally {
      setOperationLoading(operationKey, false)
    }
  }

  const createBoundaryNode = async ({ newNode, classId }: { newNode: Node, classId: string }): Promise<Node | null> => {
    const operationKey = 'createBoundary'
    
    // Optimistic update
    const tempId = `temp-${Date.now()}`
    const optimisticNode = {
      id: tempId,
      type: newNode.type,
      position: newNode.position,
      data: {
        ...newNode.data,
        pending: true,
        label: newNode.data?.label || 'Creating boundary...'
      }
    } as any
    
    try {
      clearError(operationKey)
      setOperationLoading(operationKey, true)
      
      // Track pending node
      pendingNodes.value.add(tempId)
      
      // Add optimistic node immediately
      nodes.value.push(optimisticNode)
      selectedItem.value = optimisticNode
      
      const createdBoundary = await dtBoundary.createBoundaryNode({ 
        newNode, 
        classId, 
        defaultBoundaryId: defaultBoundaryId.value || '' 
      })
      
      if (createdBoundary) {
        // Replace optimistic update with real data
        const index = nodes.value.findIndex(n => n.id === tempId)
        if (index !== -1) {
          nodes.value.splice(index, 1, createdBoundary)
          // Update mapping for any pending operations
          tempNodeMapping.value.set(tempId, createdBoundary.id)
          // Update selection if it was pointing to temp node
          if (selectedItem.value && selectedItem.value.id === tempId) {
            selectedItem.value = createdBoundary
          }
          // Ensure reactivity
          nodes.value = nodes.value.slice()
        }
        
        // Apply any deferred updates that were queued while the node was being created.
        // applyDeferredUpdates retires pendingNodes[tempId] atomically with its final
        // drain (closing the queue-vs-stop-accepting race), so no delete is needed here.
        await applyDeferredUpdates(tempId, createdBoundary.id)

        // Clean up mapping after a delay to handle any race conditions
        setTimeout(() => tempNodeMapping.value.delete(tempId), 1000)
        
        return createdBoundary
      }
      
      throw new Error('Failed to create boundary')
    } catch (error) {
      // Remove failed optimistic update
      nodes.value = nodes.value.filter(n => n.id !== tempId)
            selectedItem.value = null
      
      // Clean up tracking and deferred updates
      pendingNodes.value.delete(tempId)
      deferredUpdates.value.delete(tempId)
      tempNodeMapping.value.delete(tempId)

      const errorMessage = handleApiError(error as Error, 'create boundary')
      setError(operationKey, errorMessage)
      return null
    } finally {
      setOperationLoading(operationKey, false)
    }
  }

  // Deep-clone a node or edge for the optimistic-revert snapshot, and to hand
  // dt-core a detached copy so its in-place merge can never touch the live
  // reactive object. structuredClone is correct for these plain GraphQL/JSON-
  // derived objects (Vue Flow's function-bearing internals live in its own
  // GraphNode/GraphEdge store, not in `nodes.value`/`edges.value`); the JSON
  // fallback + undefined degrade are latent-footgun insurance so a future
  // function-valued field can never throw *before* the network call and brick
  // the save.
  const safeClone = <T>(value: T): T | undefined => {
    try {
      return structuredClone(toRaw(value))
    } catch {
      try {
        return JSON.parse(JSON.stringify(toRaw(value)))
      } catch {
        return undefined
      }
    }
  }

  // Re-pin local state to the pre-merge snapshot after a failed save (throw or falsy return), so the
  // unsaved optimistic edit never lingers. Re-resolves the index fresh (a concurrent delete/create/sync
  // could have shifted it) and skips the revert if the node was concurrently removed — never resurrects it.
  const revertNode = (nodeId: string, isDefault: boolean, snapshot: Node | undefined): void => {
    if (!snapshot) return // safeClone failed → best-effort no-op rather than pinning a half-merged object
    if (isDefault) {
      defaultBoundary.value = snapshot
      if (selectedItem.value && selectedItem.value.id === nodeId) selectedItem.value = snapshot
      return
    }
    const i = getNodeIndexById({ nodeId })
    if (i === -1) return // concurrently deleted — do not re-insert
    nodes.value.splice(i, 1, snapshot)
    nodes.value = [...nodes.value]
    if (selectedItem.value && selectedItem.value.id === nodeId) selectedItem.value = snapshot
  }

  // Re-pin an edge to its pre-merge snapshot after a failed save, mirroring revertNode. The index is
  // re-resolved because a concurrent delete or sync could have shifted it, and a concurrently removed
  // edge is left removed rather than resurrected.
  const revertEdge = (edgeId: string, snapshot: Edge | undefined): void => {
    if (!snapshot) return
    const i = edges.value.findIndex(e => e.id === edgeId)
    if (i === -1) return
    edges.value.splice(i, 1, snapshot)
    edges.value = [...edges.value]
    if (selectedItem.value && selectedItem.value.id === edgeId) selectedItem.value = snapshot
  }

  // What this client believed the element's links to be, read BEFORE the optimistic merge. This is the
  // only correct baseline for the association delta, and it is only correct while nothing else writes
  // to the element out of band — which is why the settings panel names its edit instead of assigning
  // to the selection. An edit applied here first would make the baseline equal the new value, the
  // delta empty, and the attachment would never be written at all.
  const linkBaseline = (element: Node | Edge) => ({
    controls: Array.isArray(element.data?.controls) ? [...element.data.controls] : undefined,
    dataItems: Array.isArray(element.data?.dataItems) ? [...element.data.dataItems] : undefined,
  })

  const updateNode = async ({ nodeId, updates, skipDeferredQueue = false }: { nodeId: string, updates: object, skipDeferredQueue?: boolean }): Promise<boolean> => {
    // Check if this is a temporary node from optimistic update
    if (!skipDeferredQueue && isPendingNode(nodeId)) {
      queueUpdateForTempNode(nodeId, updates)

      // Also update the optimistic node in the UI for immediate feedback
      const tempNodeIndex = nodes.value.findIndex(n => n.id === nodeId)
      if (tempNodeIndex !== -1) {
        const tempNode = nodes.value[tempNodeIndex]
        dtUtils.deepMerge(tempNode, updates)
        // Trigger reactivity
        nodes.value = nodes.value.slice()
      }

      return true // Return true to indicate the update was handled
    }

    // Translate a stale temp id to its real id if the create already resolved
    // (mapping set, node no longer pending), so a late edit lands on the real
    // node instead of re-queueing into a map that will never flush again.
    const targetId = getRealNodeId(nodeId)
    const index = getNodeIndexById({ nodeId: targetId })
    if (index !== -1 || targetId === defaultBoundaryId.value) {
      const isDefault = targetId === defaultBoundaryId.value
      const node = isDefault ? defaultBoundary.value : nodes.value[index]
      if (!node) return false
      // Snapshot the conduits BEFORE the optimistic merge — this is the only correct baseline for the
      // dt-core conduit delta. It also makes a position-only save a conduit no-op (buffer === baseline),
      // so a drag never re-connects an existing peer (CONDUIT connect is not idempotent → duplicate edge).
      const baselineConduits = node.type === 'BOUNDARY' && Array.isArray(node.data?.conduits)
        ? [...node.data.conduits]
        : undefined
      // Snapshot prior server truth before the optimistic merge. `updateNode` NEVER rejects: on a failed
      // save (throw or falsy return) it reverts the node to this snapshot and returns false. On success the
      // downstream updateBoundaryNode/updateComponentNode re-pin to the fresh server node, so no revert runs.
      const baselineLinks = linkBaseline(node)
      const snapshot = safeClone(node)
      dtUtils.deepMerge(node, updates)

      // The merge above is what the canvas renders. What gets SENT is narrowed to the fields this edit
      // names, so a save cannot rewrite a field the user did not touch — and cannot revert one another
      // user changed since this client loaded the model. The response carries the whole element back,
      // so the local node still converges onto their edits below.
      const edited = projectEdit(node, updates)

      try {
        const ok = node.type === 'BOUNDARY'
          ? await updateBoundaryNode({ updatedNode: edited, baselineConduits, baselineLinks })
          : await updateComponentNode({ updatedNode: edited, baselineLinks })
        if (!ok) revertNode(targetId, isDefault, snapshot)
        return ok
      } catch (error) {
        console.error(`updateNode: save failed for ${targetId}, reverting to server truth`, error)
        revertNode(targetId, isDefault, snapshot)
        return false
      }
    } else {
      console.error(`Node with ID ${targetId} not found`)
    }
    return false
  }

  const writeLocalClassId = (nodeId: string, classId: string | null): void => {
    if (nodeId === defaultBoundaryId.value && defaultBoundary.value) {
      // In place: the root stays the object selectedItem holds, which is how the window knows not to offer to delete it.
      defaultBoundary.value.data = { ...defaultBoundary.value.data, classId }
      return
    }
    const idx = getNodeIndexById({ nodeId })
    if (idx === -1) return
    const cur = nodes.value[idx]
    nodes.value.splice(idx, 1, { ...cur, data: { ...cur.data, classId } })
    nodes.value = [...nodes.value]
  }

  const updateNodeClass = async (
    { nodeId, classId }:
    { nodeId: string, classId: string | null }
  ): Promise<ChangeElementBindingResult | null> => {
    // Check if this is a temporary node from optimistic update.
    // A queued null is safe: temp nodes are created unbound, so the deferred
    // flush's `if (classId)` gate skipping it converges on the correct end state.
    if (isPendingNode(nodeId)) {
      queueUpdateForTempNode(nodeId, { classId })
      return null
    }

    // Translate a stale temp id to its real id if the create already resolved
    // (mirrors updateNode) — otherwise a late class update to a replaced temp id
    // silently no-ops (node lookup misses).
    const targetId = getRealNodeId(nodeId)

    try {
      let node: any = null
      if (targetId === defaultBoundaryId.value) {
        node = defaultBoundary.value
      } else {
        node = getNodeById({ nodeId: targetId }) || null
      }
      if (node) {
        // null classId = unassign. The backend NONE rebind clears the class edge
        // and sweeps SYSTEM-derived exposures (user-authored ones are preserved).
        const result = await dtClass.changeElementBinding({
          elementId: targetId,
          target: classId
            ? { kind: 'CLASS', classIds: [classId] }
            : { kind: 'NONE' },
        })
        if (result.success) writeLocalClassId(targetId, classId)
        return result
      }
    } catch (error) {
      dtUtils.handleError({ action: 'updateNodeClass', error })
    }
    return null
  }

  const updateComponentNode = async (
    { updatedNode, baselineLinks }: { updatedNode: Node, baselineLinks?: LinkBaselines },
  ): Promise<boolean> => {
    const syncMark = dataItemSyncMark()
    const updatedComponent = await dtComponent.updateComponent({ updatedNode, defaultBoundaryId: defaultBoundaryId.value || '', baselineLinks })
    if (updatedComponent) {
      const index = getNodeIndexById({ nodeId: updatedComponent.id })
      if (index !== -1) {
        // @ts-ignore
        const newNode: Node = {
          ...nodes.value[index],
          id: updatedComponent.id,
          type: updatedComponent.type,
          // Re-derive from the (already deep-merged) in-memory crownJewel — the spread
          // above keeps the stale class, and UPDATE_COMPONENT does not return crownJewel.
          class: crownJewelClass(nodes.value[index].data),
          data: {
            ...nodes.value[index].data,
            label: updatedComponent.name,
            description: updatedComponent.description,
            controls: updatedComponent.controls?.map((control: Control) => control.id),
            dataItems: uniqueIds(updatedComponent.dataItems?.map((dataItem: DataItem) => dataItem.id)),
          },
          position: {
            x: updatedComponent.positionX,
            y: updatedComponent.positionY,
          },
          parentNode:
            updatedComponent.parentBoundary &&
            updatedComponent.parentBoundary.id !== defaultBoundaryId.value
              ? updatedComponent.parentBoundary.id
              : '',
        }
        nodes.value.splice(index, 1, newNode)
        nodes.value = [...nodes.value]

        // Update selectedItem if it's pointing to the old node
        if (selectedItem.value && selectedItem.value.id === updatedComponent.id) {
          selectedItem.value = newNode
        }

        // Use synchronization helpers
        syncDataItems(updatedComponent.dataItems || [], syncMark)
        syncControls(updatedComponent.controls || [])
        return true
      }
    }
    return false
  }

  // Mirror a saved boundary's conduit delta onto its peer boundaries in memory. A CONDUIT is ONE directed
  // edge, so a peer sees the same edge from the opposite direction (the read path flattens both connections).
  // The mutation re-pins only the saved boundary, so without this a peer's settings would show a stale
  // conduit list until a full model reload. We synthesise the mirror entry (no refetch): the mirror's
  // peerName is the saved boundary's label; the peer node's own data is otherwise untouched.
  const syncPeerConduits = (selfId: string, selfLabel: string, baseline: Conduit[], current: Conduit[]) => {
    const mirrorDir = (d: Conduit['direction']): Conduit['direction'] => (d === 'OUTBOUND' ? 'INBOUND' : 'OUTBOUND')
    const ckey = (c: Conduit) => `${c.peerId}|${c.direction}`
    const baseMap = new Map(baseline.map(c => [ckey(c), c]))
    const curMap = new Map(current.map(c => [ckey(c), c]))

    const ops: { peerId: string; mirror: Conduit; remove: boolean }[] = []
    // Added or justification-changed → upsert the mirror on the peer.
    for (const [k, c] of curMap) {
      const prev = baseMap.get(k)
      if (!prev || prev.justification !== c.justification) {
        ops.push({
          peerId: c.peerId,
          remove: false,
          mirror: { peerId: selfId, peerName: selfLabel, direction: mirrorDir(c.direction), justification: c.justification, controlRefs: c.controlRefs },
        })
      }
    }
    // Removed → drop the mirror on the peer.
    for (const [k, c] of baseMap) {
      if (!curMap.has(k)) ops.push({ peerId: c.peerId, remove: true, mirror: { peerId: selfId, direction: mirrorDir(c.direction) } })
    }
    if (!ops.length) return

    let changed = false
    for (const op of ops) {
      const idx = nodes.value.findIndex((n: any) => n.id === op.peerId && n.type === 'BOUNDARY')
      if (idx === -1) continue // peer isn't a canvas boundary node (e.g. the default boundary) — nothing to show
      const node = nodes.value[idx]
      const existing: Conduit[] = Array.isArray(node.data?.conduits) ? node.data.conduits : []
      // Replace any existing entry for this (peerId, direction), then re-add unless removing.
      const filtered = existing.filter(c => !(c.peerId === op.mirror.peerId && c.direction === op.mirror.direction))
      const next = op.remove ? filtered : [...filtered, op.mirror]
      const newNode = { ...node, data: { ...node.data, conduits: next } }
      nodes.value.splice(idx, 1, newNode)
      if (selectedItem.value && selectedItem.value.id === op.peerId) selectedItem.value = newNode
      changed = true
    }
    if (changed) nodes.value = [...nodes.value]
  }

  const updateBoundaryNode = async (
    { updatedNode, baselineConduits, baselineLinks }:
    { updatedNode: Node, baselineConduits?: Conduit[], baselineLinks?: LinkBaselines },
  ): Promise<boolean> => {
    // Gate concurrent saves of the same boundary: dt-core's `update-boundary-<id>` deduplicationKey shares
    // the in-flight promise, so a second overlapping save would resolve to the first's result and silently
    // drop its own edit. The UI binds this flag to disable Save while a save is in flight.
    const saveOp = `updateBoundary-${updatedNode.id}`
    setOperationLoading(saveOp, true)
    try {
    const syncMark = dataItemSyncMark()
    const updatedBoundary = await dtBoundary.updateBoundaryNode({ updatedNode, defaultBoundaryId: defaultBoundaryId.value || '', baselineConduits, baselineLinks })
    if (updatedBoundary) {
      if (updatedNode.id === defaultBoundaryId.value) {
        // @ts-ignore
        defaultBoundary.value = {
          ...defaultBoundary.value,
          id: updatedBoundary.id,
          data: {
            ...(defaultBoundary.value ? defaultBoundary.value.data : {}),
            label: updatedBoundary.name,
            description: updatedBoundary.description,
          },
          position: {
            x: updatedBoundary.positionX || 0,
            y: updatedBoundary.positionY || 0,
          },
          width: updatedBoundary.dimensionsWidth || 0,
          height: updatedBoundary.dimensionsHeight || 0,
        }

        // Update selectedItem if it's pointing to the old default boundary
        if (selectedItem.value && selectedItem.value.id === defaultBoundaryId.value) {
          selectedItem.value = defaultBoundary.value
        }

        return true
      } else {
        const index = getNodeIndexById({ nodeId: updatedBoundary.id })
        if (index !== -1) {
          const newNode: Node = {
            ...nodes.value[index],
            id: updatedBoundary.id,
            data: {
              ...nodes.value[index].data,
              label: updatedBoundary.name,
              description: updatedBoundary.description,
              minWidth: updatedBoundary.dimensionsMinWidth,
              minHeight: updatedBoundary.dimensionsMinHeight,
              controls: updatedBoundary.controls?.map((control: Control) => control.id),
              dataItems: uniqueIds(updatedBoundary.dataItems?.map((dataItem: DataItem) => dataItem.id)),
              // Re-pin zoning to server truth so the next save's baseline snapshot is correct.
              zone: updatedBoundary.zone,
              domains: updatedBoundary.domains,
              planes: updatedBoundary.planes,
              conduits: updatedBoundary.conduits,
            },
            position: {
              x: updatedBoundary.positionX || 0,
              y: updatedBoundary.positionY || 0,
            },
            width: updatedBoundary.dimensionsWidth || 0,
            height: updatedBoundary.dimensionsHeight || 0,
            parentNode:
              updatedBoundary.parentBoundary &&
              updatedBoundary.parentBoundary.id !== defaultBoundaryId.value
                ? updatedBoundary.parentBoundary.id
                : '',
          }
          nodes.value.splice(index, 1, newNode)
          nodes.value = [...nodes.value]

          // Update selectedItem if it's pointing to the old node
          if (selectedItem.value && selectedItem.value.id === updatedBoundary.id) {
            selectedItem.value = newNode
          }
          // Use synchronization helpers
          syncDataItems(updatedBoundary.dataItems || [], syncMark)
          syncControls(updatedBoundary.controls || [])
          // Mirror the conduit delta onto peer boundaries so their settings reflect the new/removed edge
          // without a full reload (the server response only re-pins this boundary).
          syncPeerConduits(updatedBoundary.id, updatedBoundary.name, baselineConduits ?? [], updatedBoundary.conduits ?? [])
          return true
        }
      }
    }
    return false
    } finally {
      setOperationLoading(saveOp, false)
    }
  }

  // ── boundary zoning getters (read-only; consumed by the Zoning tab, picker, and diagram pill) ──
  const boundaryById = (id: string): Node | null | undefined =>
    id === defaultBoundaryId.value
      ? defaultBoundary.value
      : nodes.value.find(n => n.id === id && n.type === 'BOUNDARY')

  // A function (not a computed) to match the store's convention and sidestep the deeply-generic
  // Vue-Flow Node type under computed(); stays reactive when read inside a consumer's computed/render.
  const allBoundaries = (): Node[] => nodes.value.filter((n: any) => n.type === 'BOUNDARY')

  const effectiveZone = (boundaryId: string) =>
    resolveEffectiveZone(boundaryId, boundaryById, defaultBoundaryId.value || '')

  const deleteComponentNode = async ({ componentId }: { componentId: string }) => {
    if (await dtComponent.deleteComponent({ componentId })) {
      nodes.value = nodes.value.filter(node => node.id !== componentId)
      selectedItem.value = defaultBoundaryId.value ? getNodeById({ nodeId: defaultBoundaryId.value }) || null : null
      return true
    }
    return false
  }

  const deleteBoundaryNode = async ({ boundaryId }: { boundaryId: string }): Promise<boolean> => {
    try {
      const descendants = await dtBoundary.getDescendants({ boundaryId })

      if (descendants) {
        const components: DirectDescendant[] = descendants.components
        const securityBoundaries: DirectDescendant[] = descendants.securityBoundaries

        const nodesToUpdate = [...components, ...securityBoundaries]

        for (const nodeData of nodesToUpdate) {
          const index = getNodeIndexById({ nodeId: nodeData.id })
          if (index !== -1) {
            const currentNode = nodes.value[index]

            // Parent boundary's position (the boundary being deleted)
            const parentPosition = {
              x: nodeData.parentBoundary?.positionX || 0,
              y: nodeData.parentBoundary?.positionY || 0,
            }

            // Grandparent boundary's ID (new parent after deletion)
            const grandparentId = nodeData.parentBoundary?.parentBoundary?.id || defaultBoundaryId.value || ''
            // Adjust position by adding parent boundary's position to current position
            const newPosition = {
              x: parentPosition.x + currentNode.position.x,
              y: parentPosition.y + currentNode.position.y,
            }
            const updates = {
              parentNode: grandparentId,
              position: newPosition,
            }

            // Update the node with new parent and adjusted position
            await updateNode({ nodeId: nodeData.id, updates })
          }
        }
      }

      // Delete the boundary after updating child nodes
      if (await dtBoundary.deleteBoundary({ boundaryId })) {
        nodes.value = nodes.value.filter(node => node.id !== boundaryId)
        selectedItem.value = defaultBoundaryId.value ? getNodeById({ nodeId: defaultBoundaryId.value }) || null : null
        return true
      }
      return false
    } catch (error) {
      dtUtils.handleError({ action: 'deleteBoundaryNode', error })
      throw error
    }
  }

  /// ////////////////////////////////
  // Edge operations

  const createDataFlow = async ({ newEdge, classId }: { newEdge: Edge, classId: string }): Promise<boolean> => {
    // Snapshot the model identity so a create that resolves after a model switch
    // (mirrors fetchData's activeModelLoad guard) doesn't inject the previous
    // model's edge into the new canvas.
    const originModelId = modelId.value
    const createdDataFlow = await dtDataflow.createDataFlow({ newEdge, classId })
    if (createdDataFlow) {
      if (modelId.value === originModelId) {
        edges.value.push(createdDataFlow)
        selectedItem.value = createdDataFlow
      }
      return true
    }
    return false
  }

  const updateDataFlow = async ({ edgeId, updates }: { edgeId: string, updates: object }): Promise<boolean> => {
    const index = edges.value.findIndex(edge => edge.id === edgeId)
    if (index !== -1) {
      const live = edges.value[index]
      const baselineLinks = linkBaseline(live)
      const snapshot = safeClone(live)
      if (!snapshot) return false
      try {
        // Merge into the LIVE edge, then revert on failure — mirroring updateNode. This edge is what
        // the settings panel renders an association from, so without an optimistic merge the checkbox
        // a user has just ticked clears itself until the server answers.
        //
        // The merge happens HERE rather than in dt-core so that the edge can be narrowed to the fields
        // this edit names before it is sent. It cannot be narrowed inside the writer: import and update
        // share it, and they pass a fully-built edge with an `updates` that names little or nothing, so
        // narrowing there would send almost nothing. dt-core still merges what it is given — an empty
        // object now — which leaves the projected edge as the whole of the input. `projectEdit` builds a
        // fresh object, so the writer never receives the live reactive edge.
        dtUtils.deepMerge(live, updates)
        const syncMark = dataItemSyncMark()
        const updatedDataFlow = await dtDataflow.updateDataFlow({
          edge: projectEdit(live, updates),
          updates: {},
          baselineLinks,
        })

        if (updatedDataFlow) {
          const idx = edges.value.findIndex(edge => edge.id === updatedDataFlow.id)
          if (idx !== -1) {
            const newEdge: Edge = {
              ...edges.value[idx],
              id: updatedDataFlow.id,
              label: updatedDataFlow.name,
              data: {
                description: updatedDataFlow.description,
                controls: updatedDataFlow.controls?.map((control: Control) => control.id),
                dataItems: uniqueIds(updatedDataFlow.dataItems?.map((dataItem: DataItem) => dataItem.id)),
              },
              source: updatedDataFlow.source.id,
              target: updatedDataFlow.target.id,
              sourceHandle: updatedDataFlow.sourceHandle,
              targetHandle: updatedDataFlow.targetHandle,
              markerEnd: 'arrowclosed',
            }
            edges.value.splice(idx, 1, newEdge)
            edges.value = [...edges.value]

            // Update selectedItem if it's pointing to the old edge
            if (selectedItem.value && selectedItem.value.id === updatedDataFlow.id) {
              selectedItem.value = newEdge
            }

            // Use synchronization helpers
            syncDataItems(updatedDataFlow.dataItems || [], syncMark)
            syncControls(updatedDataFlow.controls || [])
            return true
          }
        }
        // Reached only when the save resolved without a usable result: the optimistic merge stands on
        // the canvas and nothing was written, so it has to come back off.
        revertEdge(edgeId, snapshot)
      } catch (error) {
        console.error(`updateDataFlow: save failed for ${edgeId}, reverting the optimistic edit`, error)
        revertEdge(edgeId, snapshot)
      }
    }
    return false
  }

  const updateDataFlowClass = async (
    { dataFlowId, classId }: { dataFlowId: string, classId: string | null }
  ): Promise<ChangeElementBindingResult | null> => {
    try {
      // null classId = unassign (NONE rebind — see updateNodeClass).
      return await dtClass.changeElementBinding({
        elementId: dataFlowId,
        target: classId
          ? { kind: 'CLASS', classIds: [classId] }
          : { kind: 'NONE' },
      })
    } catch (error) {
      dtUtils.handleError({ action: 'updateDataFlowClass', error })
      return null
    }
  }

  const deleteDataFlow = async ({ dataFlowId }: { dataFlowId: string }) => {
    if (await dtDataflow.deleteDataFlow({ dataFlowId })) {
      edges.value = edges.value.filter(edge => edge.id !== dataFlowId)
      dataItems.value = dataItems.value.filter(data => !data.elements?.some(element => element.id === dataFlowId))
      controls.value = controls.value.filter(control => !control.controlClasses?.some(cls => cls.id === dataFlowId))
      return true
    }
    return false
  }

  /// ////////////////////////////////
  // DataItem functions
  const createDataItem = async (
    { name, description, classId, elementId, sensitivity, regulatoryFlags, origin, isCredential }:
    { name: string, description: string, elementId: string, classId: string | null, sensitivity?: string | null, regulatoryFlags?: string[], origin?: string | null, isCredential?: boolean | null }
  ): Promise<DataItem | null> => {
    const operationKey = 'createDataItem'
    
    try {
      // Validate input data
      const validationErrors = validateDataItem({ name, description, elementId }, { nameRequired: true })
      if (validationErrors.length > 0) {
        throw new Error(`Validation failed: ${validationErrors.join(', ')}`)
      }
      
      clearError(operationKey)
      setOperationLoading(operationKey, true)

      // Snapshot the model identity so a create that resolves after a model switch
      // (mirrors fetchData's activeModelLoad guard) doesn't inject the previous
      // model's item into the new canvas. The create itself still succeeds — we
      // only gate the local store mutations and return the item truthfully.
      const originModelId = modelId.value

      const createdDataItem = await dtDataItem.createDataItem({
        name,
        description,
        classId,
        elementId,
        modelId: modelId.value || '',
        sensitivity: sensitivity ?? undefined,
        regulatoryFlags,
        origin: origin ?? undefined,
        isCredential: isCredential ?? undefined,
      })

      if (!createdDataItem) {
        throw new Error('Failed to create data item')
      }

      if (modelId.value === originModelId) {
        dataItems.value.push(createdDataItem)

        // ADD_DATA_ITEM doesn't return `elements` in its selection set, so we can't loop on
        // createdDataItem.elements — use the elementId we passed into the mutation as the
        // authoritative link target. Update node.data.dataItems / edge.data.dataItems via
        // fresh-array reassignment so Vue's reactivity picks up the change in
        // SettingsDataTab's `incomingDataMatches` filter.
        const nodeIdx = nodes.value.findIndex(n => n.id === elementId)
        if (nodeIdx !== -1) {
          const node = nodes.value[nodeIdx]
          node.data.dataItems = [...(node.data.dataItems ?? []), createdDataItem.id]
        } else {
          const edgeIdx = edges.value.findIndex(e => e.id === elementId)
          if (edgeIdx !== -1) {
            const edge = edges.value[edgeIdx]
            edge.data.dataItems = [...(edge.data.dataItems ?? []), createdDataItem.id]
          }
        }
        // selectedItem may be a different reference path than nodes.value[i] / edges.value[i]
        // (vue-flow's internal model can hand back the same logical node via a distinct ref).
        // Keep it in sync so children binding through props.selectedItem.data.dataItems also
        // see the new id without waiting for a full model refetch.
        if (selectedItem.value && selectedItem.value.id === elementId) {
          const sel = selectedItem.value as Node | Edge
          sel.data = { ...sel.data, dataItems: [...(sel.data?.dataItems ?? []), createdDataItem.id] }
        }
      }

      return createdDataItem
    } catch (error) {
      const errorMessage = handleApiError(error as Error, 'create data item')
      setError(operationKey, errorMessage)
      return null
    } finally {
      setOperationLoading(operationKey, false)
    }
  }

  const getDataItem = ({ dataItemId }: { dataItemId: string }): DataItem | undefined => {
    return dataItems.value.find(data => data.id === dataItemId)
  }

  /**
   * Write PART of a data item. A field that is not supplied is not written, so a caller can send the
   * one thing the user edited instead of everything it loaded — and stop reverting what somebody else
   * changed in between. An explicit `null` sensitivity or empty flag list is still a CLEAR.
   *
   * `controls` is the item's control ids; with `baselineLinks` the write is the change from that baseline, the way the
   * element panels write their links, and without it the list replaces the item's controls.
   */
  const updateDataItem = async (
    { dataItemId, name, description, classId, sensitivity, regulatoryFlags, origin, isCredential, controls, baselineLinks }:
    { dataItemId: string | null, name?: string, description?: string, classId?: string | null, sensitivity?: string | null, regulatoryFlags?: string[], origin?: string | null, isCredential?: boolean | null, controls?: string[], baselineLinks?: LinkBaselines }
  ): Promise<boolean> => {
    if (!dataItemId) return false
    
    const operationKey = `updateDataItem-${dataItemId}`
    const epoch = storeEpoch
    let started = false
    
    try {
      // Validate input data
      const validationErrors = validateDataItem({ name, description, elementId: dataItemId }, { nameRequired: false })
      if (validationErrors.length > 0) {
        throw new Error(`Validation failed: ${validationErrors.join(', ')}`)
      }
      
      clearError(operationKey)
      started = true
      dataItemSavesInFlight.set(operationKey, (dataItemSavesInFlight.get(operationKey) ?? 0) + 1)
      lastDataItemSaveStart.set(operationKey, ++dataItemSaveSeq)
      setOperationLoading(operationKey, true)
      
      const { dataItem: updatedDataItem, bindingResult, residualOk } = await dtDataItem.updateDataItem({
        dataItemId,
        // Spread rather than pass through: a key present and undefined is not the same thing to read as
        // a key that is absent, and the writer branches on presence.
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(classId !== undefined && { classId }),
        // Asset-context rides the same update, and the three states are distinct all the way down: a
        // value writes it, an explicit `null` CLEARS it, and an absence leaves it alone. Flattening the
        // null into an absence here would turn the dialog's "clear the classification" into a no-op.
        ...(sensitivity !== undefined && { sensitivity }),
        ...(regulatoryFlags !== undefined && { regulatoryFlags }),
        ...(origin !== undefined && { origin }),
        ...(isCredential !== undefined && { isCredential }),
        ...(controls !== undefined && { controls, baselineLinks }),
      })

      if (bindingResult?.errorCode) {
        throw new Error(bindingResult.errorMessage ?? `Failed to update data item binding (${bindingResult.errorCode})`)
      }
      if (!residualOk || !updatedDataItem) {
        throw new Error('Failed to update data item')
      }

      // An answer from before a reset belongs to the model as it was; this one may be another, or the same reopened.
      const idx = epoch === storeEpoch ? dataItems.value.findIndex(data => data.id === dataItemId) : -1
      if (idx !== -1) {
        dataItems.value.splice(idx, 1, updatedDataItem)
        dataItems.value = [...dataItems.value]
      }
      
      return true
    } catch (error) {
      const errorMessage = handleApiError(error as Error, 'update data item')
      if (epoch === storeEpoch) setError(operationKey, errorMessage)
      dtUtils.handleError({ action: 'updateData', error })
      return false
    } finally {
      // A save that failed validation never started, and must not clear the flag of one that did; nor may a save of
      // an earlier generation touch this one's count.
      if (started && epoch === storeEpoch) {
        const left = (dataItemSavesInFlight.get(operationKey) ?? 1) - 1
        if (left > 0) dataItemSavesInFlight.set(operationKey, left)
        else dataItemSavesInFlight.delete(operationKey)
        setOperationLoading(operationKey, left > 0)
      }
    }
  }

  const deleteDataItem = async ({ dataItemId }: { dataItemId: string }): Promise<boolean> => {
    if (await dtDataItem.deleteDataItem({ dataItemId })) {
      dataItems.value = dataItems.value.filter(data => data.id !== dataItemId)
      return true
    }
    return false
  }

  /// ////////////////////////////////
  // Exposures

  const getExposures = async ({ elementId }: { elementId: string }): Promise<Exposure[]> => {
    return dtExposure.getExposures({ elementId })
  }

  const getExposure = async ({ exposureId }: { exposureId: string }): Promise<Exposure> => {
    return dtExposure.getExposure({ exposureId })
  }

  const createExposure = async (
    { exposure, elementId, attackTechniqueIds }:
    { exposure: Exposure, elementId: string, attackTechniqueIds: string[] }
  ): Promise<Exposure> => {
    return dtExposure.createExposure({ exposure, elementId, attackTechniqueIds })
  }

  const updateExposure = async (
    { exposureId, exposure, attackTechniqueIds }:
    { exposureId: string, exposure: Exposure, attackTechniqueIds: string[] }
  ): Promise<Exposure> => {
    return dtExposure.updateExposure({ exposureId, exposure, attackTechniqueIds })
  }

  /**
   * Delete an exposure.
   *
   * For USER-authored deletes, the dt-core wrapper fires
   * a fire-and-forget companion `updateExposures` that flips `dispositionStale`
   * on any SYSTEM exposure whose disposition reason names the deleted USER copy.
   * The store captures the exposure name before delete and passes it through.
   */
  const deleteExposure = async (
    { exposureId, exposureName }: { exposureId: string, exposureName?: string }
  ): Promise<boolean> => {
    return dtExposure.deleteExposure({ exposureId, exposureName })
  }

  /**
   * Author or replace a disposition on an exposure.
   * dt-core returns a result envelope — domain errors (validation, not-found)
   * come back with success=false + errorCode; transport errors propagate.
   */
  const disposeExposure = async (
    { exposureId, kind, reason }:
    { exposureId: string, kind: DispositionKind, reason: string }
  ): Promise<DispositionMutationResult> => {
    return dtExposure.disposeExposure({ exposureId, kind, reason })
  }

  /**
   * Clear a disposition. Idempotent.
   */
  const clearDisposition = async (
    { exposureId }: { exposureId: string }
  ): Promise<DispositionMutationResult> => {
    return dtExposure.clearDisposition({ exposureId })
  }

  /**
   * Supersede flow — frontend-orchestrated.
   *
   * Composes createExposure + disposeExposure(SUPERSEDED) via the pure dt-core
   * helper. Returns the full result so the caller (SettingsExposuresTab) can
   * render the partial-failure snackbar with a Retry action when step 2 fails
   * but step 1 succeeded.
   */
  const supersedeExposure = async (
    { exposureId, elementId, exposure }:
    { exposureId: string, elementId: string, exposure: Exposure }
  ): Promise<{ userCopy: Exposure, systemDispositionResult: DispositionMutationResult }> => {
    return executeSupersedeFlow({
      systemExposureId: exposureId,
      systemExposure: exposure,
      elementId,
      dtExposure,
    })
  }

  /// ////////////////////////////////
  // Class related functions

  const getComponentClass = async ({ componentId }: { componentId: string }): Promise<Class | undefined> => { return dtClass.getComponentClass({ componentId }) }
  const getBoundaryClass = async ({ boundaryId }: { boundaryId: string }): Promise<Class | undefined> => { return dtClass.getBoundaryClass({ boundaryId }) }
  const getDataFlowClass = async ({ dataFlowId }: { dataFlowId: string }): Promise<Class | undefined> => { return dtClass.getDataFlowClass({ dataFlowId }) }
  const getDataClass = async ({ dataClassId }: { dataClassId: string }): Promise<Class | undefined> => { return dtClass.getDataClass({ dataClassId }) }

  const setInstantiationAttributes = async ({ componentId, classId, attributes }: { componentId: string, classId: string, attributes: object }): Promise<boolean> => {
    return dtClass.setInstantiationAttributes({ componentId, classId, attributes })
  }

  /**
   * Picker save path needs `staleFlippedCount` to
   * drive the "N need review" badge on SettingsExposuresTab without a
   * follow-up exposures refetch. Wraps the dt-core sibling method that
   * selects the extra field.
   */
  const setInstantiationAttributesWithStaleCount = async (
    { componentId, classId, attributes }:
    { componentId: string, classId: string, attributes: object }
  ): Promise<{ success: boolean, staleFlippedCount: number | null }> => {
    return dtClass.setInstantiationAttributesWithStaleCount({ componentId, classId, attributes })
  }
  const getAttributesFromClassRelationship = async ({ componentId, classId }: { componentId: string, classId: string }): Promise<object> => {
    return dtClass.getAttributesFromClassRelationship({ componentId, classId })
  }

  /// ////////////////////////////////
  // Mitre Attack functions

  const getMitreAttackTechniquesByTactic = async ({ tacticId }: { tacticId: string }): Promise<MitreAttackTechnique[]> => {
    return dtMitreAttack.getMitreAttackTechniquesByTactic({ tacticId })
  }

  const findMitreAttackTechniques = async ({ query }: { query: object }): Promise<MitreAttackTechnique[]> => {
    return dtMitreAttack.findMitreAttackTechniques({ query })
  }

  const fetchMitreAttackTactics = async (): Promise<MitreAttackTactic[]> => {
    const tactics = await dtMitreAttack.getMitreAttackTactics()
    if (tactics) {
      mitreAttackTactics.value = tactics
      return tactics
    }
    return []
  }

  // Data fetching

  const fetchData = async ({ model }: { model: string }) => {
    activeModelLoad = model
    nodes.value = []
    edges.value = []
    defaultBoundaryId.value = undefined
    modelId.value = model

    const results = await dtModel.dumpModelData({ modelId: model || '' })
    // A newer fetchData superseded us; drop the write to avoid corrupting the store.
    if (activeModelLoad !== model) return null

    if (results) {
      defaultBoundaryId.value = results.defaultBoundary?.id || ''
      // The root is a holder too: an item it holds through parallel edges is listed once, as on any other element.
      defaultBoundary.value = results.defaultBoundary ? withUniqueDataItems(results.defaultBoundary) : null
      nodes.value = [
        ...results.components.map((n: Node) => withUniqueDataItems({ ...n, class: crownJewelClass(n.data) })),
        ...results.boundaries.map((n: Node) => withUniqueDataItems(n)),
      ]
      // `components`/`boundaries` are descendants of the root boundary, so a
      // pristine model is genuinely length 0 — the default boundary is carried
      // separately and must not count as an element.
      openedEmpty.value = nodes.value.length === 0
      // An empty canvas has nothing to protect, and the only thing to do with one
      // is add to it — so open it unlocked rather than making the user find the
      // lock first. Every caller resets editMode to false beforehand (resetStore).
      if (openedEmpty.value) editMode.value = true
      await nextTick()
      edges.value = results.dataFlows.map((e: Edge) => withUniqueDataItems(e))
      await nextTick()
      dataItems.value = results.dataItems
      modules.value = results.modules
      return results
    }
    return null
  }

  const fetchControls = async () => {
    controls.value = await dtControl.getControls({ folderId: 'all' })
  }

  return {
    // State variables
    nodes, edges, defaultBoundary, defaultBoundaryId, selectedItem, currentModel, modelId,
    controls, dataItems, modules, mitreAttackTactics,

    // UI preferences
    editMode, openedEmpty,

    // Error and loading states
    errors, isLoading, operationStates,

    // Error handling functions
    setError, clearError, clearAllErrors,
    
    // Loading state functions
    setOperationLoading, isOperationLoading,
    
    // Temporary node helpers (maps exposed for the lifecycle helpers and tests)
    isPendingNode, getRealNodeId, queueUpdateForTempNode, applyDeferredUpdates,
    pendingNodes, tempNodeMapping,
    
    // Utility functions
    setSelectedItem, getNodeById, resetStore,
    
    // Module functions
    resetModule, getModuleByName, getModuleById,
    
    // Model functions
    getModels, getComponentRepresentedModel, getBoundaryRepresentedModel,
    updateRepresentedModel,
    
    // Node functions
    createComponentNode, createBoundaryNode, updateNode, updateNodeClass, updateComponentNode,
    updateBoundaryNode, deleteComponentNode, deleteBoundaryNode,

    // Boundary zoning getters
    boundaryById, allBoundaries, effectiveZone,

    // Edge / DataFlow functions
    createDataFlow, updateDataFlow, updateDataFlowClass, deleteDataFlow,
    
    // Data functions
    createDataItem, getDataItem, updateDataItem, deleteDataItem,
    
    // Exposures
    getExposures, getExposure, createExposure, updateExposure, deleteExposure,

    // Disposition + supersede surface
    disposeExposure, clearDisposition, supersedeExposure,

    // Class related functions
    getComponentClass, getBoundaryClass, getDataFlowClass, getDataClass,
    setInstantiationAttributes, setInstantiationAttributesWithStaleCount,
    getAttributesFromClassRelationship,
    
    // Data fetching
    getModelData, setModelId, fetchData, fetchControls,
    
    // Mitre Attack functions
    getMitreAttackTechniquesByTactic, findMitreAttackTechniques, fetchMitreAttackTactics,
  }
})
