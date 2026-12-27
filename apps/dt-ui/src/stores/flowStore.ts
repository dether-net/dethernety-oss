// useFlowStore.ts

import { defineStore } from 'pinia'
import { nextTick, ref, toRaw } from 'vue'
import apolloClient from '@/plugins/apolloClient'
import type { EdgeChangeset, NodeChangeset } from '@xyflow/vue'
import { resolveEffectiveZone } from '@/utils/effectiveZone'
import { mergeEdit, projectEdit } from '@/utils/editProjection'
import { isUserMove } from '@/utils/nodeMoves'
import {
  canvasParentOf, canvasSize, toCanvasEdge, toCanvasNode, toModelEdge, toModelEdgeEdit, toModelNode, toModelNodeEdit,
} from '@/utils/canvasModel'
import type { CanvasEdge as Edge, CanvasNode as Node, CanvasNodeEdit } from '@/utils/canvasModel'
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
  HeldExposureAbout, ProtectionFactsResult,
} from '@dethernety/dt-core'
import type { SecrecyPeriod } from '@dethernety/dt-core/protection-facts'

/** A data item's protection facts, absent until recorded. */
type ItemFacts = Partial<Pick<DataItem, 'secrecyPeriod' | 'secretUntil'>>
const ITEM_FACT_KEYS = ['secrecyPeriod', 'secretUntil'] as const
/**
 * A data item as the server answered a write, with the protection facts kept from the cached copy where the answer does
 * not carry them: they are written apart (`setDataProtectionFacts`) and not every answer selects them.
 */
const withCachedFacts = (fresh: DataItem, cached: DataItem | undefined): DataItem => {
  if (!cached) return fresh
  const kept: ItemFacts = {}
  for (const key of ITEM_FACT_KEYS) {
    if (!(key in fresh) && key in cached) (kept as Record<string, unknown>)[key] = cached[key]
  }
  return Object.keys(kept).length > 0 ? { ...fresh, ...kept } : fresh
}

// Crown-jewel components carry a `crown-jewel` class on the canvas node's wrapper so the
// gold treatment (main.css) can render. Riding `node.class` (not a manual DOM class)
// keeps it across re-renders. Derived purely from `data.crownJewel` wherever a
// component node is (re)built — boundaries never set it. Exported so the canvas's
// drag handlers (which reset `node.class` for boundary-intersection feedback) can
// preserve it rather than clobber it.
export const crownJewelClass = (data: any): string | undefined =>
  data?.crownJewel === true ? 'crown-jewel' : undefined
// A component's node with its crown-jewel class following its data; a boundary as it is.
const withCrownJewelClass = (node: Node): Node =>
  node.type === 'BOUNDARY' ? node : { ...node, class: crownJewelClass(node.data) }

// A holder can be joined to one data item by more than one link, and the platform then lists the item once per link.
// An element's data items enter the store here, as the model loads and as a save answers, each id once, so no view
// lists, counts or names an item twice.
const uniqueIds = (ids: string[] | undefined): string[] | undefined => (ids ? [...new Set(ids)] : ids)
const withUniqueDataItems = <T extends { data?: any }>(element: T): T =>
  Array.isArray(element.data?.dataItems)
    ? { ...element, data: { ...element.data, dataItems: uniqueIds(element.data.dataItems) } }
    : element

// A node's place: its position within its parent, and the parent (none at the default boundary).
type NodeOrigin = Pick<Node, 'position' | 'parentId'>
const placeOf = (node: Node): NodeOrigin => ({ position: node.position, parentId: node.parentId })
// The same place: the position by value, and the parent, none and '' alike meaning the default boundary.
const samePlace = (a: NodeOrigin, b: NodeOrigin): boolean =>
  sameValue(a.position, b.position) && (a.parentId || undefined) === (b.parentId || undefined)

/** A save's answer: the server's fields laid over an element. */
type Answer<T> = (base: T) => T

type Element = { data?: Record<string, any> }

/**
 * Overlapping saves of the elements of one kind. Two saves of one node or flow can be in flight at once (dt-core does
 * not queue them) and answer in either order. Each element with a save in flight has a confirmed state: the element as
 * it was when the first of its saves began, with each answered save's edit and then its answer laid over it, in the
 * order the answers come (each answer is the element as the server holds it then). What the element shows is that
 * state with the edits of the saves still in flight laid over it, in the order they began: an older answer does not
 * replace a newer edit, a failure takes back only its own edit, and an edit the server does not return (crownJewel)
 * shows only once confirmed.
 */
function saveTracker<T extends Element> () {
  type Track = { pending: Map<number, object>, confirmed: T | undefined, answered: boolean, written: T | undefined }
  const tracks = new Map<string, Track>()
  let seq = 0
  // What the tracker shows: the edits in flight over the confirmed state.
  const shown = (track: Track): T | undefined =>
    track.confirmed && [...track.pending.values()].reduce<T>((element, edit) => mergeEdit(element, edit), track.confirmed)
  return {
    /**
     * Starts a save of an element with edit `updates`. `before` is the element as last saved, used when no other save is
     * in flight. What the tracker shows then is what the store means the element to be (`written`): anything else the
     * element holds is a change made in the store that the saves do not carry, such as a move not saved yet.
     */
    begin (id: string, before: T | undefined, updates: object): number {
      let track = tracks.get(id)
      if (!track) {
        track = { pending: new Map(), confirmed: before, answered: false, written: undefined }
        tracks.set(id, track)
      }
      track.pending.set(++seq, updates)
      track.written = shown(track)
      return seq
    },
    /** Whether a save of the element is in flight. */
    has (id: string): boolean {
      return tracks.has(id)
    },
    /** The confirmed state of an element with a save in flight. */
    confirmed (id: string): T | undefined {
      return tracks.get(id)?.confirmed
    },
    /**
     * Records what the store meant to show for a settled save: the saved state, without what it kept of the store's
     * changes, so a kept change (a move not saved yet) still reads as one at the next settle.
     */
    wrote (id: string, element: T) {
      const track = tracks.get(id)
      if (track) track.written = element
    },
    /**
     * Settles save `save`, with its answer if it succeeded. `saved`: what the element shows now, before what changed in
     * the store since `written` (see keepStoreChanges). `settled`: the element's saves have all answered, and
     * `answered` whether any of them succeeded.
     */
    settle (id: string, save: number, answer?: Answer<T>) {
      const track = tracks.get(id)
      const updates = track?.pending.get(save)
      if (!track || !updates) return undefined // settled already, or begun before a reset
      track.pending.delete(save)
      if (answer && track.confirmed) {
        track.confirmed = answer(mergeEdit(track.confirmed, updates))
        track.answered = true
      }
      const saved = shown(track)
      if (!track.pending.size) tracks.delete(id)
      return { saved, written: track.written, confirmed: track.confirmed, settled: !track.pending.size, answered: track.answered }
    },
    clear () {
      tracks.clear()
    },
  }
}

// What only the canvas holds of an element: its selection and its measured, dragged or resized state.
const CANVAS_OWNED = ['selected', 'dragging', 'resizing', 'measured']

// Equal by value; a key holding undefined counts as absent.
const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = (value: object) => Object.keys(value).filter(key => (value as Record<string, unknown>)[key] !== undefined)
  const keysA = keys(a)
  return keysA.length === keys(b).length &&
    keysA.every(key => sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/**
 * The saved state of an element with what changed in the store that the saves do not carry (what differs from
 * `written`, what the store means the element to be) kept: a move or a resize on the canvas, a class binding, a data
 * item added. Fields are compared by value; a node's position and parent are one place and are kept together. What only
 * the canvas holds is always taken from the element as it is now.
 */
function keepStoreChanges<T extends Element> (saved: T, now: T, written: T | undefined): T {
  const out: Record<string, any> = { ...saved }
  const nowRec = now as Record<string, any>
  for (const key of CANVAS_OWNED) {
    if (key in nowRec) out[key] = nowRec[key]
    else delete out[key]
  }
  if (!written) return out as T
  const writtenRec = written as Record<string, any>
  for (const key of Object.keys(nowRec)) {
    if (key !== 'data' && key !== 'parentId' && !CANVAS_OWNED.includes(key) && !sameValue(nowRec[key], writtenRec[key])) {
      out[key] = nowRec[key]
    }
  }
  if ('position' in nowRec && !samePlace(nowRec as NodeOrigin, writtenRec as NodeOrigin)) {
    out.position = nowRec.position
    out.parentId = nowRec.parentId
  }
  const changed = Object.keys(now.data ?? {}).filter(key => !sameValue(now.data![key], written.data?.[key]))
  if (changed.length) out.data = { ...saved.data, ...Object.fromEntries(changed.map(key => [key, now.data![key]])) }
  return out as T
}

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
  const setEditMode = (on: boolean) => { editMode.value = on }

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

  // Saves in flight, counted per operation key (`updateDataItem-<id>`, `updateBoundary-<id>`): the key's loading flag
  // stays up until the last of them answers, so a caller that waits for the element to be idle (a disabled Save) is
  // not let through by the first answer while another save still runs.
  const savesInFlight = new Map<string, number>()
  // Each data-item save is numbered as it starts, so an element save can tell which item saves overlapped it. Not
  // reset with the store: an element save sent before a reset must still see the saves that start after it.
  let dataItemSaveSeq = 0
  const lastDataItemSaveStart = new Map<string, number>()
  // A reset starts a new generation; a save of an earlier one that answers afterwards writes nothing into this one.
  let storeEpoch = 0

  /**
   * Goes up when a write may have changed findings elsewhere than on what was edited: a holding's values, the items an
   * element holds or a flow carries, a move, an item's secrecy. A view that shows findings watches it and reads its own
   * again. The platform's answer is already up to date when it goes up.
   */
  const findingsRevision = ref(0)
  const noteFindingsChanged = () => { findingsRevision.value++ }

  /** Counts a save of `key` in; the function returned counts it out. A save begun before a reset touches no count after it. */
  const beginCountedSave = (key: string): (() => void) => {
    const epoch = storeEpoch
    savesInFlight.set(key, (savesInFlight.get(key) ?? 0) + 1)
    setOperationLoading(key, true)
    return () => {
      if (epoch !== storeEpoch) return
      const left = (savesInFlight.get(key) ?? 1) - 1
      if (left > 0) savesInFlight.set(key, left)
      else savesInFlight.delete(key)
      setOperationLoading(key, left > 0)
    }
  }

  /**
   * What an element save must leave alone in its answer: the data items with a save in flight when it was sent, and
   * those whose save started since. An element save never writes a data item's own fields, so its copy of such an
   * item can only be older than that item's own save, whose answer re-pins it.
   */
  const dataItemSyncMark = () => ({
    seq: dataItemSaveSeq,
    busy: new Set([...savesInFlight.keys()].filter(key => key.startsWith('updateDataItem-'))),
    epoch: storeEpoch,
  })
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
      let nodeUpdates: object = {}
      batch.forEach(({ updates: update }) => {
        if ('classId' in update) {
          classId = (update as any).classId
        } else {
          nodeUpdates = mergeEdit(nodeUpdates, update)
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
        dataItems.value.splice(index, 1, withCachedFacts(dataItem, dataItems.value[index]))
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
    savesInFlight.clear()
    lastDataItemSaveStart.clear()
    storeEpoch++
    
    // Clear temporary node tracking
    pendingNodes.value.clear()
    tempNodeMapping.value.clear()
    deferredUpdates.value.clear()
    notYetLoaded.clear()
    loadedModelId = null
    forgetDrags()
    nodeSaves.clear()
    edgeSaves.clear()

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
    // Counted (beginCountedSave): the flag stays up until the last of overlapping calls answers.
    let endSave: (() => void) | undefined

    try {
      clearError(operationKey)
      endSave = beginCountedSave(operationKey)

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

      const result = await dtClass.changeElementBinding({
        elementId: nodeId,
        target: { kind: 'REPRESENTED_MODEL', modelId },
      })
      if (result.success) writeLocalBinding(nodeId, { representedModelId: modelId })
      return result
    } catch (error) {
      const errorMessage = handleApiError(error as Error, 'update represented model')
      setError(operationKey, errorMessage)
      dtUtils.handleError({ action: 'updateRepresentedModel', error })
      return null
    } finally {
      endSave?.()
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
  // Canvas changes
  // The canvas runs controlled: it reports what the user did (a drag, a resize, a measurement, a selection) as a
  // changeset and draws only what these arrays hold, so every change it reports lands here as a new array. The changes
  // apply to the raw array: through the reactive one, a copied element would carry reactive proxies of its nested
  // objects (data, position) in place of the objects themselves.
  const applyNodeChanges = (changes: NodeChangeset<Node>) => {
    if (changes.isEmpty()) return
    recordDragOrigins(changes)
    nodes.value = changes.applyTo(toRaw(nodes.value))
    repinSelection()
    if (dropWaiters.size) releaseDropped()
  }
  const applyEdgeChanges = (changes: EdgeChangeset<Edge>) => {
    if (changes.isEmpty()) return
    edges.value = changes.applyTo(toRaw(edges.value))
    repinSelection()
  }
  // Hands the canvas the edges afresh, so it draws each at the ends the store holds (a reroute that was not confirmed).
  const redrawEdges = () => { edges.value = [...toRaw(edges.value)] }

  // Where a drag found each node it moves: a drag moves the node in the store as it goes, so the save of the drop cannot
  // take the node's place before the drag from the node itself. Recorded on the node's first move by a drag or an arrow
  // key (isUserMove); updateNode takes it as the place a failed save of a move puts the node back to, and clears it. A
  // move begun while a save of the node is in flight starts from the node's last confirmed place, and the entry follows
  // the server's answer once the node's saves have settled (settleNodeSave). A node moved and not saved keeps its entry,
  // which still holds its last saved place.
  const dragOrigins = new Map<string, NodeOrigin>()
  const recordDragOrigins = (changes: NodeChangeset<Node>) => {
    for (const change of changes.getByType('position')) {
      if (!isUserMove(change) || dragOrigins.has(change.id)) continue
      const node: Node | undefined = nodeSaves.confirmed(change.id) ?? getNodeById({ nodeId: change.id })
      if (node) dragOrigins.set(change.id, placeOf(node))
    }
  }

  // A node being created that the user is dragging when its create answers: its swap to the created node waits for the
  // drop. The canvas drags a node by its id, and a node replaced under another id mid-drag drops out of the drag.
  const dropWaiters = new Map<string, () => void>()
  const untilDropped = async (nodeId: string): Promise<void> => {
    if (!getNodeById({ nodeId })?.dragging) return
    await new Promise<void>(resolve => dropWaiters.set(nodeId, resolve))
  }
  // Lets the swaps of nodes no longer dragged (dropped, or gone) go ahead.
  const releaseDropped = () => {
    for (const [nodeId, resolve] of dropWaiters) {
      if (getNodeById({ nodeId })?.dragging) continue
      dropWaiters.delete(nodeId)
      resolve()
    }
  }
  // The nodes are cleared (a reset, a load): where they were moved from is no place of the nodes that come next, even
  // under the same ids, and no swap waits for a drop any more.
  const forgetDrags = () => {
    dragOrigins.clear()
    for (const resolve of dropWaiters.values()) resolve()
    dropWaiters.clear()
  }

  // The nodes and flows this client created, or is creating, that no load of the model has returned yet, each with the
  // last load begun before it was placed (null for a temp node; a created node is placed at the swap, which waits for a
  // drop, and a flow as its create answers). A load begun before then may have read the model before the create was
  // saved, and must not take the element off the canvas; a load begun after holds it, unless it was deleted since
  // (fetchData). A temp node's entry passes to the created node at the swap.
  const notYetLoaded = new Map<string, number | null>()
  let loadSeq = 0
  // The model the nodes were last loaded for: a reload of it keeps the canvas as it is until the answer (fetchData).
  let loadedModelId: string | null = null

  // Overlapping saves of one node, or of one flow (see saveTracker).
  const nodeSaves = saveTracker<Node>()
  const edgeSaves = saveTracker<Edge>()

  /// ////////////////////////////////
  // Element replacement
  // An element changes by being replaced: a new object in a new array, every other element kept as it is. The canvas
  // marks the store's elements raw as it takes them, so a write into one in place reaches neither the canvas nor any
  // other reader. The default boundary is no canvas node and is held on its own, but changes the same way. The
  // selection follows the element it shows.
  const replaceNode = (nodeId: string, next: Node): void => {
    if (nodeId === defaultBoundaryId.value) defaultBoundary.value = next
    else nodes.value = toRaw(nodes.value).map(n => (n.id === nodeId ? next : n))
    if (selectedItem.value && selectedItem.value.id === nodeId) selectedItem.value = next
  }
  const replaceEdge = (edgeId: string, next: Edge): void => {
    edges.value = toRaw(edges.value).map(e => (e.id === edgeId ? next : e))
    if (selectedItem.value && selectedItem.value.id === edgeId) selectedItem.value = next
  }

  // The store's current object for an element. An object handed in (a canvas event's node, a selection kept to go back
  // to) may be an older copy of it; one the store does not hold is taken as it is.
  const currentElement = (item: Node | Edge): Node | Edge => {
    if (item.id === defaultBoundaryId.value && defaultBoundary.value) return defaultBoundary.value
    return nodes.value.find(n => n.id === item.id) ?? edges.value.find(e => e.id === item.id) ?? item
  }
  const repinSelection = () => {
    if (selectedItem.value) selectedItem.value = currentElement(selectedItem.value)
  }

  /// ////////////////////////////////
  // Node operations
  const getNodeById = ({ nodeId }: { nodeId: string }): any => {
    return nodes.value.find((node: any) => node.id === nodeId)
  }
  const getNodeIndexById = ({ nodeId }: { nodeId: string }): number => { return nodes.value.findIndex(node => node.id === nodeId) }
  const setSelectedItem = ({ item }: { item: Node | Edge | null }) => { selectedItem.value = item ? currentElement(item) : null }
  const getDataItemIndexById = ({ dataItemId }: { dataItemId: string }): number => { return dataItems.value.findIndex(dataItem => dataItem.id === dataItemId) }
  const getControlIndexById = ({ controlId }: { controlId: string | undefined }): number => { return controls.value.findIndex(control => control.id === controlId) }
  const getComponentRepresentedModel = ({ componentId }: { componentId: string }) => { return dtComponent.getComponentRepresentedModel({ componentId }) }
  const getBoundaryRepresentedModel = ({ boundaryId }: { boundaryId: string }) => { return dtBoundary.getBoundaryRepresentedModel({ boundaryId }) }

  // A failed create: the temp node goes, with the selection and everything tracked for it.
  const dropTempNode = (tempId: string) => {
    nodes.value = nodes.value.filter(n => n.id !== tempId)
    selectedItem.value = null
    pendingNodes.value.delete(tempId)
    deferredUpdates.value.delete(tempId)
    tempNodeMapping.value.delete(tempId)
    dragOrigins.delete(tempId)
    notYetLoaded.delete(tempId)
  }

  // Puts the created node in place of the temp node. One the user moved while the create was in flight keeps the place
  // the user gave it, and its drag origin: the save of that move is queued for the created node (applyDeferredUpdates).
  const swapCreated = (tempId: string, sent: Node, created: Node) => {
    const temp: Node | undefined = getNodeById({ nodeId: tempId })
    notYetLoaded.delete(tempId)
    if (!temp) {
      dragOrigins.delete(tempId)
      return
    }
    // A reload while the create was in flight may have found the created node already, and shown it beside the temp
    // node until now. The reloaded copy, which may carry edits since, is put at the temp node's place, as the user may
    // have moved the temp node, and is shown once.
    const loaded: Node | undefined = getNodeById({ nodeId: created.id })
    if (loaded) nodes.value = toRaw(nodes.value).filter(n => n.id !== created.id)
    else notYetLoaded.set(created.id, loadSeq)
    const base = loaded ?? created
    const placed = samePlace(temp, sent) ? base : atOrigin(base, placeOf(temp))
    // The canvas's selection of the temp node carries over, so the swap doesn't drop its highlight.
    const selected = temp.selected || loaded?.selected
    replaceNode(tempId, withCrownJewelClass(selected ? { ...placed, selected: true } : placed))
    repinSelection()
    tempNodeMapping.value.set(tempId, created.id)
    const origin = dragOrigins.get(tempId)
    if (origin) {
      dragOrigins.delete(tempId)
      dragOrigins.set(created.id, origin)
    }
  }

  const createComponentNode = async ({ newNode, classId }: { newNode: Node, classId: string }): Promise<Node | null> => {
    const operationKey = 'createComponent'
    
    // Optimistic update
    const tempId = `temp-${Date.now()}`
    const optimisticNode = {
      id: tempId,
      type: newNode.type,
      position: newNode.position,
      ...(newNode.parentId ? { parentId: newNode.parentId } : {}),
      data: {
        ...newNode.data,
        pending: true,
        label: newNode.data?.label || 'Creating...'
      }
    } as any
    let endSave: (() => void) | undefined

    try {
      clearError(operationKey)
      endSave = beginCountedSave(operationKey)
      
      // Track pending node
      pendingNodes.value.add(tempId)
      notYetLoaded.set(tempId, null)

      // Add optimistic node immediately
      nodes.value = [...toRaw(nodes.value), optimisticNode]
      selectedItem.value = optimisticNode

      const created = await dtComponent.createComponentNode({
        newNode: toModelNode(newNode),
        classId,
        defaultBoundaryId: defaultBoundaryId.value || ''
      })
      const createdComponent = created ? toCanvasNode(created) : null

      if (createdComponent) {
        // Replace optimistic update with real data, once the node is not being dragged (the selection follows it)
        await untilDropped(tempId)
        swapCreated(tempId, optimisticNode, createdComponent)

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
      dropTempNode(tempId)
      const errorMessage = handleApiError(error as Error, 'create component')
      setError(operationKey, errorMessage)
      return null
    } finally {
      endSave?.()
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
      ...(newNode.parentId ? { parentId: newNode.parentId } : {}),
      data: {
        ...newNode.data,
        pending: true,
        label: newNode.data?.label || 'Creating boundary...'
      }
    } as any
    let endSave: (() => void) | undefined

    try {
      clearError(operationKey)
      endSave = beginCountedSave(operationKey)
      
      // Track pending node
      pendingNodes.value.add(tempId)
      notYetLoaded.set(tempId, null)

      // Add optimistic node immediately
      nodes.value = [...toRaw(nodes.value), optimisticNode]
      selectedItem.value = optimisticNode

      const created = await dtBoundary.createBoundaryNode({
        newNode: toModelNode(newNode),
        classId,
        defaultBoundaryId: defaultBoundaryId.value || ''
      })
      const createdBoundary = created ? toCanvasNode(created) : null

      if (createdBoundary) {
        // Replace optimistic update with real data, once the node is not being dragged (the selection follows it)
        await untilDropped(tempId)
        swapCreated(tempId, optimisticNode, createdBoundary)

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
      dropTempNode(tempId)
      const errorMessage = handleApiError(error as Error, 'create boundary')
      setError(operationKey, errorMessage)
      return null
    } finally {
      endSave?.()
    }
  }

  // Deep-clone a node or edge for the optimistic-revert snapshot, and to hand
  // dt-core a detached copy so its in-place merge can never touch the live
  // reactive object. structuredClone is correct for these plain GraphQL/JSON-
  // derived objects (the canvas library's computed internals live in its own
  // store, not in `nodes.value`/`edges.value`); the JSON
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

  // Puts the outcome of save `save` of a node in place (`answer`: the server's answer; none: the save failed): the node
  // shows what saveTracker says, so an unsaved optimistic edit never lingers. What changed in the store since it last
  // wrote the node stays (keepStoreChanges), such as an arrow key pressed while the save was in flight: the save of that
  // move is still to come. A component's crown-jewel class follows its data. The node is looked up afresh, and one
  // removed meanwhile is never resurrected.
  const settleNodeSave = (id: string, save: number, answer: Answer<Node> | null): boolean => {
    const outcome = nodeSaves.settle(id, save, answer ?? undefined)
    if (!outcome) return false
    if (outcome.settled && outcome.answered && outcome.confirmed && dragOrigins.has(id)) {
      dragOrigins.set(id, placeOf(outcome.confirmed))
    }
    const now: Node | null | undefined = id === defaultBoundaryId.value ? defaultBoundary.value : getNodeById({ nodeId: id })
    if (!now) return false
    if (outcome.saved) {
      replaceNode(id, withCrownJewelClass(keepStoreChanges(outcome.saved, toRaw(now), outcome.written)))
      nodeSaves.wrote(id, outcome.saved)
    }
    return answer !== null
  }

  // The snapshot of a node with its place put back to `origin`.
  const atOrigin = (snapshot: Node, origin: NodeOrigin): Node => {
    const { parentId: _moved, ...rest } = snapshot
    return { ...rest, position: origin.position, ...(origin.parentId ? { parentId: origin.parentId } : {}) }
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
    // Check if this is a temporary node from optimistic update. A move of it leaves its drag origin in place: the origin
    // passes to the created node with the swap, for the save the queued move becomes (applyDeferredUpdates).
    if (!skipDeferredQueue && isPendingNode(nodeId)) {
      queueUpdateForTempNode(nodeId, updates)

      // Also update the optimistic node in the UI for immediate feedback
      const tempNode = getNodeById({ nodeId })
      if (tempNode) replaceNode(nodeId, withCrownJewelClass(mergeEdit(tempNode, updates)))

      return true // Return true to indicate the update was handled
    }

    // Translate a stale temp id to its real id if the create already resolved
    // (mapping set, node no longer pending), so a late edit lands on the real
    // node instead of re-queueing into a map that will never flush again.
    const targetId = getRealNodeId(nodeId)

    // A move takes the place the drag began from, if a drag moved the node (see dragOrigins). A resize also names a
    // position, but its size is already in the store, so it keeps the snapshot as is rather than mixing old and new.
    // A save that names no place starts from the node's last saved place as well, leaving the origin to the move's own
    // save: a move not saved yet then reads as the user's (keepStoreChanges) and outlives this save's answer.
    const isResize = 'width' in updates || 'height' in updates
    const namesPlace = 'position' in updates
    const origin = namesPlace ? (isResize ? undefined : dragOrigins.get(targetId)) : dragOrigins.get(targetId)
    if (origin !== undefined && namesPlace) dragOrigins.delete(targetId)

    const node: Node | null | undefined = targetId === defaultBoundaryId.value ? defaultBoundary.value : getNodeById({ nodeId: targetId })
    if (node) {
      // Snapshot the conduits BEFORE the optimistic merge — this is the only correct baseline for the
      // dt-core conduit delta. It also makes a position-only save a conduit no-op (buffer === baseline),
      // so a drag never re-connects an existing peer (CONDUIT connect is not idempotent → duplicate edge).
      const baselineConduits = node.type === 'BOUNDARY' && Array.isArray(node.data?.conduits)
        ? [...node.data.conduits]
        : undefined
      // Snapshot prior server truth before the optimistic merge. `updateNode` NEVER rejects: on a failed
      // save (throw or falsy return) it reverts the node to its last confirmed state (see saveTracker) — this
      // snapshot unless another save of the node was already in flight — and returns false. On success the
      // server's answer is laid over the node (settleNodeSave).
      const baselineLinks = linkBaseline(node)
      const cloned = safeClone(node)
      const snapshot = cloned && origin ? atOrigin(cloned, origin) : cloned
      const merged = withCrownJewelClass(mergeEdit(node, updates))
      const save = nodeSaves.begin(targetId, snapshot, updates)
      replaceNode(targetId, merged)

      // The merge above is what the canvas renders. What gets SENT is narrowed to the fields this edit
      // names, so a save cannot rewrite a field the user did not touch — and cannot revert one another
      // user changed since this client loaded the model. The response carries the whole element back,
      // so the local node still converges onto their edits below.
      const edited = projectEdit(merged, updates)

      let answer: Answer<Node> | null = null
      try {
        answer = node.type === 'BOUNDARY'
          ? await updateBoundaryNode({ updatedNode: edited, baselineConduits, baselineLinks })
          : await updateComponentNode({ updatedNode: edited, baselineLinks })
      } catch (error) {
        console.error(`updateNode: save failed for ${targetId}, reverting to server truth`, error)
      }
      return settleNodeSave(targetId, save, answer)
    } else {
      console.error(`Node with ID ${targetId} not found`)
    }
    return false
  }

  // An element has a class or represents a model, never both: setting either clears the other.
  const writeLocalBinding = (nodeId: string, binding: { classId?: string | null, representedModelId?: string | null }): void => {
    const cur: Node | null | undefined = nodeId === defaultBoundaryId.value ? defaultBoundary.value : getNodeById({ nodeId })
    if (cur) replaceNode(nodeId, mergeEdit(cur, { data: { classId: null, representedModelId: null, ...binding } }))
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
        if (result.success) writeLocalBinding(targetId, { classId })
        return result
      }
    } catch (error) {
      dtUtils.handleError({ action: 'updateNodeClass', error })
    }
    return null
  }

  // Saves a component and returns the server's answer, to be laid over the node (settleNodeSave); null if it failed.
  const updateComponentNode = async (
    { updatedNode, baselineLinks }: { updatedNode: CanvasNodeEdit, baselineLinks?: LinkBaselines },
  ): Promise<Answer<Node> | null> => {
    const syncMark = dataItemSyncMark()
    const updatedComponent = await dtComponent.updateComponent({ updatedNode: toModelNodeEdit(updatedNode), defaultBoundaryId: defaultBoundaryId.value || '', baselineLinks })
    if (!updatedComponent) return null
    syncDataItems(updatedComponent.dataItems || [], syncMark)
    syncControls(updatedComponent.controls || [])
    return base => {
      const data = {
        ...base.data,
        label: updatedComponent.name,
        description: updatedComponent.description,
        controls: updatedComponent.controls?.map((control: Control) => control.id),
        dataItems: uniqueIds(updatedComponent.dataItems?.map((dataItem: DataItem) => dataItem.id)),
      }
      return {
        ...base,
        id: updatedComponent.id,
        type: updatedComponent.type,
        // Derived from the base's crownJewel: UPDATE_COMPONENT does not return it.
        class: crownJewelClass(data),
        data,
        position: { x: updatedComponent.positionX, y: updatedComponent.positionY },
        parentId: canvasParentOf(updatedComponent.parentBoundary?.id, defaultBoundaryId.value),
      }
    }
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

    for (const op of ops) {
      const node = nodes.value.find((n: any) => n.id === op.peerId && n.type === 'BOUNDARY')
      if (!node) continue // peer isn't a canvas boundary node (e.g. the default boundary) — nothing to show
      const existing: Conduit[] = Array.isArray(node.data?.conduits) ? node.data.conduits : []
      // Replace any existing entry for this (peerId, direction), then re-add unless removing.
      const filtered = existing.filter(c => !(c.peerId === op.mirror.peerId && c.direction === op.mirror.direction))
      const next = op.remove ? filtered : [...filtered, op.mirror]
      replaceNode(op.peerId, mergeEdit(node, { data: { conduits: next } }))
    }
  }

  const updateBoundaryNode = async (
    { updatedNode, baselineConduits, baselineLinks }:
    { updatedNode: CanvasNodeEdit, baselineConduits?: Conduit[], baselineLinks?: LinkBaselines },
  ): Promise<Answer<Node> | null> => {
    // The UI binds this flag to disable Save while a save of the boundary is in flight; counted, as a settings save and
    // a minimum save can overlap.
    const endSave = beginCountedSave(`updateBoundary-${updatedNode.id}`)
    try {
      const syncMark = dataItemSyncMark()
      const updatedBoundary = await dtBoundary.updateBoundaryNode({ updatedNode: toModelNodeEdit(updatedNode), defaultBoundaryId: defaultBoundaryId.value || '', baselineConduits, baselineLinks })
      if (!updatedBoundary) return null
      const position = { x: updatedBoundary.positionX || 0, y: updatedBoundary.positionY || 0 }
      const width = canvasSize(updatedBoundary.dimensionsWidth)
      const height = canvasSize(updatedBoundary.dimensionsHeight)
      if (updatedNode.id === defaultBoundaryId.value) {
        return base => ({
          ...base,
          id: updatedBoundary.id,
          data: { ...base.data, label: updatedBoundary.name, description: updatedBoundary.description },
          position,
          width,
          height,
        })
      }
      syncDataItems(updatedBoundary.dataItems || [], syncMark)
      syncControls(updatedBoundary.controls || [])
      // Mirror the conduit delta onto peer boundaries so their settings reflect the new/removed edge
      // without a full reload (the server response only re-pins this boundary).
      syncPeerConduits(updatedBoundary.id, updatedBoundary.name, baselineConduits ?? [], updatedBoundary.conduits ?? [])
      return base => ({
        ...base,
        id: updatedBoundary.id,
        data: {
          ...base.data,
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
        position,
        width,
        height,
        parentId: canvasParentOf(updatedBoundary.parentBoundary?.id, defaultBoundaryId.value),
      })
    } finally {
      endSave()
    }
  }

  // ── boundary zoning getters (read-only; consumed by the Zoning tab, picker, and diagram pill) ──
  const boundaryById = (id: string): Node | null | undefined =>
    id === defaultBoundaryId.value
      ? defaultBoundary.value
      : nodes.value.find(n => n.id === id && n.type === 'BOUNDARY')

  // A function (not a computed) to match the store's convention and sidestep the deeply-generic
  // canvas Node type under computed(); stays reactive when read inside a consumer's computed/render.
  const allBoundaries = (): Node[] => nodes.value.filter((n: any) => n.type === 'BOUNDARY')

  const effectiveZone = (boundaryId: string) =>
    resolveEffectiveZone(boundaryId, boundaryById, defaultBoundaryId.value || '')

  const deleteComponentNode = async ({ componentId }: { componentId: string }) => {
    if (await dtComponent.deleteComponent({ componentId })) {
      nodes.value = nodes.value.filter(node => node.id !== componentId)
      // The selection goes to the model's root, which is held apart from the canvas nodes.
      selectedItem.value = defaultBoundary.value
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

            // Adjust position by adding parent boundary's position to current position
            const newPosition = {
              x: parentPosition.x + currentNode.position.x,
              y: parentPosition.y + currentNode.position.y,
            }
            const updates = {
              // The grandparent boundary is the new parent; at the default boundary, the edit names the root ('').
              parentId: canvasParentOf(nodeData.parentBoundary?.parentBoundary?.id, defaultBoundaryId.value) ?? '',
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
        selectedItem.value = defaultBoundary.value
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
    const created = await dtDataflow.createDataFlow({ newEdge: toModelEdge(newEdge), classId })
    if (created) {
      const createdDataFlow = toCanvasEdge(created)
      if (modelId.value === originModelId) {
        edges.value = [...toRaw(edges.value), createdDataFlow]
        notYetLoaded.set(createdDataFlow.id, loadSeq)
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
      // The merged edge replaces the live one at once, and the last confirmed state comes back on failure —
      // mirroring updateNode, overlapping saves included (saveTracker). This edge is what the settings panel
      // renders an association from, so without an optimistic merge the checkbox a user has just ticked clears
      // itself until the server answers.
      //
      // The merge happens HERE rather than in dt-core so that the edge can be narrowed to the fields
      // this edit names before it is sent. It cannot be narrowed inside the writer: import and update
      // share it, and they pass a fully-built edge with an `updates` that names little or nothing, so
      // narrowing there would send almost nothing. dt-core still merges what it is given — an empty
      // object now — which leaves the projected edge as the whole of the input. `projectEdit` builds a
      // fresh object, so the writer never receives the store's edge.
      const merged = mergeEdit(live, updates)
      const save = edgeSaves.begin(edgeId, snapshot, updates)
      replaceEdge(edgeId, merged)
      let answer: Answer<Edge> | null = null
      try {
        const syncMark = dataItemSyncMark()
        const updatedDataFlow = await dtDataflow.updateDataFlow({
          edge: toModelEdgeEdit(projectEdit(merged, updates)),
          updates: {},
          baselineLinks,
        })
        if (updatedDataFlow) {
          syncDataItems(updatedDataFlow.dataItems || [], syncMark)
          syncControls(updatedDataFlow.controls || [])
          answer = base => ({
            ...base,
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
          })
        }
      } catch (error) {
        console.error(`updateDataFlow: save failed for ${edgeId}, reverting the optimistic edit`, error)
      }
      // As for a node (settleNodeSave): the flow shows what saveTracker says, with what changed in the store since it
      // last wrote the flow kept. With no usable answer, the optimistic merge comes back off. A flow removed meanwhile
      // is never resurrected.
      const outcome = edgeSaves.settle(edgeId, save, answer ?? undefined)
      const now = edges.value.find(edge => edge.id === edgeId)
      if (!outcome || !now) return false
      if (outcome.saved) {
        const next = keepStoreChanges(outcome.saved, toRaw(now), outcome.written)
        replaceEdge(edgeId, next)
        edgeSaves.wrote(edgeId, outcome.saved)
      }
      return answer !== null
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
    let endSave: (() => void) | undefined

    try {
      // Validate input data
      const validationErrors = validateDataItem({ name, description, elementId }, { nameRequired: true })
      if (validationErrors.length > 0) {
        throw new Error(`Validation failed: ${validationErrors.join(', ')}`)
      }

      clearError(operationKey)
      endSave = beginCountedSave(operationKey)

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
        // authoritative link target. The holder is replaced with its data items extended (the
        // selection follows it), so the canvas, SettingsDataTab and every other reader see the new id
        // without waiting for a full model refetch.
        const listing = (element: Node | Edge) => ({ data: { dataItems: [...(element.data?.dataItems ?? []), createdDataItem.id] } })
        const node: Node | null | undefined = elementId === defaultBoundaryId.value ? defaultBoundary.value : getNodeById({ nodeId: elementId })
        const edge = node ? undefined : edges.value.find(e => e.id === elementId)
        if (node) replaceNode(elementId, mergeEdit(node, listing(node)))
        else if (edge) replaceEdge(elementId, mergeEdit(edge, listing(edge)))
      }

      return createdDataItem
    } catch (error) {
      const errorMessage = handleApiError(error as Error, 'create data item')
      setError(operationKey, errorMessage)
      return null
    } finally {
      // A create that failed validation never started, and must not clear the flag of one that did.
      endSave?.()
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
    let endSave: (() => void) | undefined

    try {
      // Validate input data
      const validationErrors = validateDataItem({ name, description, elementId: dataItemId }, { nameRequired: false })
      if (validationErrors.length > 0) {
        throw new Error(`Validation failed: ${validationErrors.join(', ')}`)
      }
      
      clearError(operationKey)
      endSave = beginCountedSave(operationKey)
      lastDataItemSaveStart.set(operationKey, ++dataItemSaveSeq)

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
        dataItems.value.splice(idx, 1, withCachedFacts(updatedDataItem, dataItems.value[idx]))
        dataItems.value = [...dataItems.value]
      }
      
      return true
    } catch (error) {
      const errorMessage = handleApiError(error as Error, 'update data item')
      if (epoch === storeEpoch) setError(operationKey, errorMessage)
      dtUtils.handleError({ action: 'updateData', error })
      return false
    } finally {
      // A save that failed validation never started, and must not clear the flag of one that did.
      endSave?.()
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
  // Protection facts of data items, written through their own mutation

  /**
   * How long an item must stay secret, as a period or as a last year: one or the other. Both are sent, the one not set
   * as null, so the platform clears it. On success the item shows them; a refusal changes nothing.
   */
  const setDataProtectionFacts = async (
    { dataItemId, secrecyPeriod, secretUntil }: { dataItemId: string, secrecyPeriod: SecrecyPeriod | null, secretUntil: number | null }
  ): Promise<ProtectionFactsResult> => {
    const facts: ItemFacts = secretUntil !== null
      ? { secrecyPeriod: null, secretUntil }
      : { secrecyPeriod, secretUntil: null }
    const epoch = storeEpoch
    try {
      const result = await dtDataItem.setDataProtectionFacts({ dataItemId, ...facts })
      if (result.success) noteFindingsChanged()
      const index = epoch === storeEpoch ? dataItems.value.findIndex(data => data.id === dataItemId) : -1
      if (result.success && index !== -1) {
        dataItems.value.splice(index, 1, { ...dataItems.value[index], ...facts } as DataItem)
        dataItems.value = [...dataItems.value]
      }
      return result
    } catch (error) {
      dtUtils.handleError({ action: 'setDataProtectionFacts', error })
      return { success: false, errorCode: 'FAILED', errorMessage: 'Could not save how long the item stays secret' }
    }
  }

  /// ////////////////////////////////
  // Exposures

  const getExposures = async ({ elementId }: { elementId: string }): Promise<Exposure[]> => {
    return dtExposure.getExposures({ elementId })
  }

  /** The findings about held data that name an item, each with the holder it is on. Throws as `getExposures` does. */
  const getExposuresAboutItem = async ({ dataItemId }: { dataItemId: string }): Promise<HeldExposureAbout[]> => {
    return dtExposure.getHeldExposuresAbout({ dataItemId })
  }

  const getExposure = async ({ exposureId }: { exposureId: string }): Promise<Exposure> => {
    return dtExposure.getExposure({ exposureId })
  }

  const createExposure = async (
    { exposure, elementId, attackTechniqueIds, atlasTechniqueIds }:
    { exposure: Exposure, elementId: string, attackTechniqueIds: string[], atlasTechniqueIds?: string[] }
  ): Promise<Exposure> => {
    return dtExposure.createExposure({
      exposure, elementId, attackTechniqueIds, atlasTechniqueLinks: atlasTechniqueIds?.map(id => ({ id })),
    })
  }

  /** `atlasTechniqueIds` left out: the exposure's ATLAS techniques stay as they are. */
  const updateExposure = async (
    { exposureId, exposure, attackTechniqueIds, atlasTechniqueIds }:
    { exposureId: string, exposure: Exposure, attackTechniqueIds: string[], atlasTechniqueIds?: string[] }
  ): Promise<Exposure> => {
    return dtExposure.updateExposure({ exposureId, exposure, attackTechniqueIds, atlasTechniqueIds })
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
    const seq = ++loadSeq
    // A reload of the model last loaded keeps the canvas as it is until the answer replaces it; any other load starts
    // empty.
    const fresh = model !== loadedModelId
    if (fresh) {
      nodes.value = []
      edges.value = []
      forgetDrags()
      notYetLoaded.clear()
      defaultBoundaryId.value = undefined
    }
    modelId.value = model

    const results = await dtModel.dumpModelData({ modelId: model || '' })
    // A newer load superseded this one, of the same model or another (or a reset came between): its answer is the newer
    // one's to write, and this older read would overwrite it.
    if (activeModelLoad !== model || seq !== loadSeq) return null

    if (results) {
      defaultBoundaryId.value = results.defaultBoundary?.id || ''
      // The root is a holder too: an item it holds through parallel edges is listed once, as on any other element. With a
      // save in flight it stays as the store holds it, as any node does (see below).
      const root = results.defaultBoundary ? withUniqueDataItems(toCanvasNode(results.defaultBoundary)) : null
      const rootNow = defaultBoundary.value
      defaultBoundary.value = root && rootNow?.id === root.id && nodeSaves.has(root.id) ? rootNow : root
      const loaded = [
        ...results.components.map(n => withUniqueDataItems({ ...toCanvasNode(n), class: crownJewelClass(n.data) })),
        ...results.boundaries.map(n => withUniqueDataItems(toCanvasNode(n))),
      ]
      const loadedEdges = results.dataFlows.map(e => withUniqueDataItems(toCanvasEdge(e)))
      for (const element of [...loaded, ...loadedEdges]) notYetLoaded.delete(element.id)
      // What this client created that the load does not hold stays if the load began before it was placed: its read may
      // have been taken before the create was saved, and a node still being created is put in place by its create
      // (swapCreated). One placed before the load began, and missing from it, was deleted since.
      for (const [id, since] of [...notYetLoaded]) if (since !== null && since < seq) notYetLoaded.delete(id)
      const keptNodes = toRaw(nodes.value).filter(n => notYetLoaded.has(n.id))
      // An element with a save in flight stays as the store holds it: the save's answer settles it, and the load's
      // copy, read before that answer, would be taken for a change made since (keepStoreChanges). So does a node moved
      // and not saved yet (it has a drag origin): the save of the move is still to come. Any other loaded element keeps
      // the canvas's selection and drag or resize state of the one it replaces. Not its measured size: the canvas
      // measures the loaded copy afresh, and a boundary drawn larger than its saved size grows back to its minimum then
      // (BoundaryNode).
      const reloaded = <T extends { id: string }>(now: T[], held: (id: string) => boolean) => {
        const byId = new Map(now.map(element => [element.id, element]))
        return (element: T): T => {
          const current = byId.get(element.id)
          if (!current) return element
          if (held(element.id)) return current
          const out: Record<string, any> = { ...element }
          for (const key of ['selected', 'dragging', 'resizing']) {
            if (key in current) out[key] = (current as Record<string, any>)[key]
          }
          return out as T
        }
      }
      const moved = new Set(dragOrigins.keys())
      nodes.value = [
        ...loaded.map(reloaded(toRaw(nodes.value), id => nodeSaves.has(id) || moved.has(id))),
        ...keptNodes,
      ]
      // The drag state stays for the nodes the reload keeps: a drag origin is that of a node moved and not saved yet,
      // and a drop wait that of a node still being created, both kept as the store holds them. A node the reload no
      // longer holds (deleted elsewhere) has no place to go back to.
      for (const id of moved) if (!getNodeById({ nodeId: id })) dragOrigins.delete(id)
      loadedModelId = model
      // Set once per model opened, not by a reload of it: a reload keeps the palette and the edit lock as they are.
      // `components`/`boundaries` are descendants of the root boundary, so a pristine model is genuinely length 0 — the
      // default boundary is carried separately and must not count as an element.
      if (fresh) {
        openedEmpty.value = loaded.length === 0
        // An empty canvas has nothing to protect, and the only thing to do with one is add to it — so open it unlocked
        // rather than making the user find the lock first. A model is opened after a reset (resetStore), which locks it.
        if (openedEmpty.value) editMode.value = true
      }
      await nextTick()
      const keptEdges = toRaw(edges.value).filter(e => notYetLoaded.has(e.id))
      edges.value = [...loadedEdges.map(reloaded(toRaw(edges.value), id => edgeSaves.has(id))), ...keptEdges]
      repinSelection()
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
    findingsRevision, noteFindingsChanged,

    // UI preferences
    editMode, openedEmpty, setEditMode,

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

    // Canvas changes
    applyNodeChanges, applyEdgeChanges, redrawEdges,
    
    // Module functions
    resetModule, getModuleByName, getModuleById,
    
    // Model functions
    getModels, getComponentRepresentedModel, getBoundaryRepresentedModel,
    updateRepresentedModel,
    
    // Node functions
    createComponentNode, createBoundaryNode, updateNode, updateNodeClass, deleteComponentNode, deleteBoundaryNode,

    // Boundary zoning getters
    boundaryById, allBoundaries, effectiveZone,

    // Edge / DataFlow functions
    createDataFlow, updateDataFlow, updateDataFlowClass, deleteDataFlow,
    
    // Data functions
    createDataItem, getDataItem, updateDataItem, deleteDataItem, setDataProtectionFacts,
    
    // Exposures
    getExposures, getExposuresAboutItem, getExposure, createExposure, updateExposure, deleteExposure,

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
