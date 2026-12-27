import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
import apolloClient from '@/plugins/apolloClient'
import { useFlowStore } from '@/stores/flowStore'
import {
  DtLinkValues,
  linkHolderTypeOf,
  linkValueAbsent,
  linkValueGap,
  linkValueIncomplete,
} from '@dethernety/dt-core'
import { compareByClassification, readHoldings } from '@dethernety/dt-core/holdings'
import type { HintRole, HoldingsInput, HoldingsItem, HoldingsReading } from '@dethernety/dt-core/holdings'
import { LINK_HOLDER_TYPES } from '@dethernety/dt-core/link-fields'
import { ZONE_LABEL } from '@/utils/zoneColor'
import { resolveEffectiveZone } from '@/utils/effectiveZone'
import type { BackLink } from '@/utils/editorLink'
import { countingValues, recordedAnswers } from '@/utils/linkEdits'
import { shortLabelOf, titleOf } from '@/utils/linkLabels'
import type {
  Class,
  LinkAttributeContribution,
  LinkFieldContributionEntry,
  LinkHolderType,
  LinkItemField,
  LinkItemValues,
  LinkValue,
  LinkValueRefusalEntry,
  LinkValuesEntry,
  LinkValuesRunResult,
} from '@dethernety/dt-core'

/** A link value as a form edits it. */
export type Scalar = string | number | boolean | null

/** One data item's changed fields, as the holding views write them: a value, or `null` to clear it. */
export interface ItemFieldWrite {
  dataItemId: string
  attributes: Record<string, Scalar>
}

/** What one item's write did. */
export interface ItemFieldWriteResult {
  dataItemId: string
  ok: boolean
  error?: string
}

/** A refused link as the expanded view keeps it: by its index in the save, with its code and the keys concerned. */
export type Refusal = Pick<LinkValueRefusalEntry, 'index' | 'code' | 'keys'>

/**
 * A field hidden by another field's value, while the person's change keeps it hidden: what the buffer held for each of
 * its keys (the field's, and its code key's), whether each was held as a heal, and the hiding field's value before.
 */
export interface HideEntry {
  keys: Record<string, { had: boolean, value?: Scalar, healed: boolean }>
  control: { key: string, had: boolean, value?: Scalar }
}
/** By the hidden field's key. */
export type HideMemory = Record<string, HideEntry>

/** What the expanded view holds for one item until it is saved or reverted. */
export interface ItemEdits {
  /** The edited keys, each over the shown value; null clears a key. */
  values: Record<string, Scalar>
  /** Keys sent even when equal to the shown value, so that every edge of the link takes them. */
  heals: string[]
  hidden: HideMemory
  /** Set by the last save: the reasons its links were refused. */
  refusals?: Refusal[]
  /** Set by the last save: its links were not sent. */
  unsent?: boolean
}

/**
 * The holding details of the open model: the values modules record on the `HANDLES` links between a holder (a
 * component of type STORE, PROCESS or EXTERNAL_ENTITY, or a boundary) and its data items, with the link fields the
 * loaded modules contribute, and a data item's own fields shown beside them.
 *
 * Kept apart from the flow store: it follows that store's actions instead (`$onAction`), so every caller of a model
 * load, an untick, a delete, a class change or an attribute write keeps it current without knowing about it.
 */

export type LinkReadStatus = 'idle' | 'loading' | 'error' | 'ready'

/** One link field shown as a column of the Data tab. */
export interface LinkColumn {
  key: string
  /** The property's title, else its key: the column heading. */
  title: string
  /** The contribution's label. */
  label: string
  /** "<label> › <title>": the heading's tooltip. */
  tooltip: string
  contribution: LinkAttributeContribution
}

/** What one cell shows. */
export type LinkCellState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'value', text: string }
  | { kind: 'incomplete', text: string, note: string, ringed: boolean }
  | { kind: 'gap' }
  | { kind: 'optional', hint?: string }

/** The control that asked for the expanded view: a cell (by item and key), the "not recorded" button, or the maximise. */
export type LinkValuesOpener =
  // A cell is on the request's item.
  | { kind: 'cell', key: string }
  | { kind: 'gap' }
  | { kind: 'expand' }

/** A request to open the expanded view of link fields, on one item or filtered, and what asked for it. */
export interface LinkValuesRequest {
  itemId?: string
  /** The question to open on, when a finding names one; a cell's own is in `opener`. */
  key?: string
  filter?: 'not-recorded'
  opener?: LinkValuesOpener
  /** The way back to the module view, when a link opened the view. */
  back?: BackLink
}

/** A recorded value no loaded module declares. */
export interface UndeclaredValue {
  key: string
  value: unknown
}

/** An owner's unsaved edits of one item's link on a holder, to read the values with them; none where it has none. */
export type Overlay = (itemId: string) => Record<string, unknown> | undefined

/** The values recorded on one link, as lines to list, and how many values they stand for. */
export interface RecordedValues {
  lines: string[]
  count: number
}

/** The values recorded on every link of one data item, by holder. */
export interface RecordedOnHolder extends RecordedValues {
  holderId: string
  holderName: string
}

/** A data item's classification as the holding views show it, and the rank they sort by (lower first). */
export interface ItemClassification {
  /** "Restricted · Credential · GDPR"; "Unclassified" when the item has none of them. */
  text: string
  /** The sensitivity as the model holds it, or null. */
  sensitivity: string | null
  isCredential: boolean
  regulatoryFlags: string[]
  /** The reader's item, for `compareByClassification`. */
  item: HoldingsItem
}

/** A holder of an item, with what the holding views show of it. */
export interface ItemHolder {
  holderId: string
  holderName: string
  holderType: LinkHolderType
}

/** A flow end that sends or receives an item it holds no link to, as the Not linked view lists it. */
export interface HintRow {
  key: string
  holderId: string
  holderName: string
  holderType: LinkHolderType
  zone: string
  itemId: string
  itemName: string
  via: { flowId: string, flowName: string, role: HintRole }[]
  /** What a Link records the holder as. */
  recordsAs: 'Stored in' | 'Handled by'
}

/** The flows carrying an item into and out of one of its holders, by name. */
export interface LinkFlows {
  in: { id: string, name: string }[]
  out: { id: string, name: string }[]
}

/** A holder–item pair a Link or an Undo acts on. */
export interface HoldingPair {
  holderId: string
  itemId: string
}

/** What one holder's Link or Undo did. */
export interface HolderLinkResult {
  holderId: string
  itemIds: string[]
  ok: boolean
}

/** What an Undo did: the pairs unlinked, and those kept with why. */
export interface UndoLinkedResult {
  unlinked: HoldingPair[]
  kept: (HoldingPair & { reason: 'values' | 'unreadable' | 'failed' })[]
}

const SENSITIVITY_LABEL: Record<string, string> = {
  RESTRICTED: 'Restricted',
  CONFIDENTIAL: 'Confidential',
  INTERNAL: 'Internal',
  PUBLIC: 'Public',
}

/** A recorded text is cut to this many code points in a list. */
const LINE_TEXT_MAX = 60

/** The key of one link, the two ids encoded apart: ids may hold any character, so they are never joined or parsed. */
export const pairKey = (holderId: string, dataItemId: string): string => JSON.stringify([holderId, dataItemId])

/** One link of the open model: a holder of a link holder type and an item of the model it ticks. */
export interface ModelLink {
  holder: Node
  itemId: string
}

const ownValue = (record: Record<string, unknown>, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined

const cut = (text: string): string => {
  const points = [...text]
  return points.length > LINE_TEXT_MAX ? `${points.slice(0, LINE_TEXT_MAX).join('')}…` : text
}

const isEdge = (item: Node | Edge | null | undefined): item is Edge =>
  !!item && typeof item === 'object' && 'source' in item && 'target' in item

/** The holder type of a selection: none for a data flow, or for a node of no holder type. */
export const holderTypeOf = (item: Node | Edge | null | undefined): LinkHolderType | null => {
  if (!item || isEdge(item)) return null
  const type = typeof item.type === 'string' ? item.type : null
  return linkHolderTypeOf({ isBoundaryNode: type === 'BOUNDARY', componentType: type })
}

export { shortLabelOf, titleOf }

/** Whether a contribution declares a key. */
export const declares = (contribution: LinkAttributeContribution, key: string): boolean =>
  typeof contribution.properties === 'object' && contribution.properties !== null &&
  Object.prototype.hasOwnProperty.call(contribution.properties, key)

/** What a link view says while the values are not read, and why nothing can be saved then. */
export const linkReadText = (state: 'loading' | 'error'): string =>
  state === 'error' ? 'Holding details could not be read' : 'Loading holding details…'
export const linkSaveBlockedReason = (state: 'loading' | 'error'): string =>
  state === 'error' ? 'Holding details could not be read' : 'Holding details are still loading'

/** A class read for its guide: its name and guide once read; none when the element has no class. */
type ClassGuide =
  | { state: 'loading' }
  | { state: 'read', name: string, guide: unknown }
  | { state: 'none' }
  | { state: 'error' }

/** The fields of a data item's own write that a finding about held data reads. */
const HELD_ITEM_INPUT = ['classId', 'sensitivity', 'isCredential', 'regulatoryFlags'] as const

/** A local drop: the links it removed, and when. A read begun before it must not bring them back. */
interface Drop {
  generation: number
  matches: (holderId: string, dataItemId: string) => boolean
}

export const useLinkValuesStore = defineStore('linkValues', () => {
  const flowStore = useFlowStore()
  const client = new DtLinkValues(apolloClient)

  /** The link fields the loaded modules contribute, by prefix: what the holding views show. */
  const contributions = shallowRef<LinkFieldContributionEntry[]>([])
  const contributionsStatus = ref<LinkReadStatus>('idle')
  const valuesStatus = ref<LinkReadStatus>('idle')
  const modelId = ref<string | undefined>(undefined)
  const byPair = ref(new Map<string, LinkValue>())
  /**
   * Holders whose links are being read again on their own, each with its latest read: only that read applies its answer
   * and ends the holder's wait. The model's status is left as it is meanwhile.
   */
  const holderLoading = ref(new Map<string, number>())
  /**
   * The data item fields the holding views show (none when no loaded module declares any), and each classified item's
   * values of them. Per item, not per holding.
   */
  const itemFields = shallowRef<LinkItemField[]>([])
  const itemValues = ref(new Map<string, LinkItemValues>())
  /** The item fields' own read: a failure there leaves the link values as they are, and only the item fields say so. */
  const itemsStatus = ref<LinkReadStatus>('idle')
  /**
   * Whether the flow store is loading a model: its nodes, flows and items are then partly in place, and the holdings
   * read nothing until the load ends. Only the latest load ends the wait.
   */
  const topologyLoading = ref(false)
  let topologyGeneration = 0
  /** The pairs the last Link made, for its Undo; none once a model loads, a later Link runs, or the Undo succeeds. */
  const lastLinked = ref<HoldingPair[]>([])
  /** Class guides read for fact guides, by `holder:<id>:<class id>` or `data:<class id>`, for the open model. */
  const classGuides = ref(new Map<string, ClassGuide>())
  // A guide read applies only while the model it began in is open.
  let guidesEpoch = 0

  /** Either read failed: error. Both read: ready. */
  const status = computed<LinkReadStatus>(() => {
    if (contributionsStatus.value === 'error' || valuesStatus.value === 'error') return 'error'
    if (contributionsStatus.value === 'ready' && valuesStatus.value === 'ready') return 'ready'
    if (contributionsStatus.value === 'loading' || valuesStatus.value === 'loading') return 'loading'
    return 'idle'
  })

  // A model read applies only while its generation is current: a later model read, or a model switch, supersedes it.
  let modelGeneration = 0
  let modelRead: Promise<void> | null = null
  // Local drops, by drop generation. A read compares its answer against the drops made since it began.
  let dropGeneration = 0
  let drops: Drop[] = []
  let readsInFlight = 0
  // An item fields read applies only while it is the latest one begun: a later read, or a model switch, supersedes it.
  let itemGeneration = 0
  // While the holding views write their own item changes, the flow store's attribute actions they call are not
  // followed one by one: the run reads once at its end.
  let ownItemRun = 0
  let contributionsRead: Promise<void> | null = null
  // Whether a view has asked for values (`ensure`). Until one has, a model load or a class change reads none: the rail
  // reads the contributions alone. Session-wide and never reset, so a reload of the same model after a save still reads.
  let valuesWanted = false

  const droppedSince = (values: LinkValue[], since: number): boolean =>
    drops.some(drop => drop.generation > since && values.some(value => drop.matches(value.holderId, value.dataItemId)))

  const readEnded = (): void => {
    readsInFlight--
    if (readsInFlight === 0) drops = []
  }

  const readContributions = (): Promise<void> => {
    if (contributionsRead) return contributionsRead
    contributionsStatus.value = 'loading'
    contributionsRead = client.getLinkFieldContributions()
      .then(entries => {
        contributions.value = [...entries].sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0))
        contributionsStatus.value = 'ready'
      })
      .catch(error => {
        console.error('Link field contributions could not be read', error)
        contributionsStatus.value = 'error'
      })
      .finally(() => { contributionsRead = null })
    return contributionsRead
  }

  /** Reads the item fields of the model; the answer applies only while this read is the latest and the model the same. */
  const readItems = async (id: string): Promise<void> => {
    const generation = ++itemGeneration
    itemsStatus.value = 'loading'
    try {
      const answer = await client.getLinkItemFieldValues(id)
      if (generation !== itemGeneration || id !== modelId.value) return
      itemFields.value = answer?.fields ?? []
      itemValues.value = new Map((answer?.items ?? []).map(item => [item.dataItemId, item]))
      itemsStatus.value = 'ready'
    } catch (error) {
      if (generation !== itemGeneration || id !== modelId.value) return
      itemsStatus.value = 'error'
      throw error
    }
  }

  /** Reads the item fields again on their own (Try again, or after a save); a failure is said by `itemsStatus`. */
  const refreshItems = async (id: string | undefined = modelId.value): Promise<void> => {
    if (!id) return
    try {
      await readItems(id)
    } catch (error) {
      console.error('Holding fields could not be read', error)
    }
  }

  const readModel = (id: string): Promise<void> => {
    const generation = ++modelGeneration
    const since = dropGeneration
    readsInFlight++
    valuesStatus.value = 'loading'
    const read = (async () => {
      try {
        // The item fields are read beside the links, and a failure there leaves the links as they are.
        void refreshItems(id)
        const values = await client.getLinkValues(id)
        if (generation !== modelGeneration) return
        // A link dropped here since the read began came back in its answer: the answer is older than the drop.
        if (droppedSince(values, since)) {
          await readModel(id)
          return
        }
        byPair.value = new Map(values.map(value => [pairKey(value.holderId, value.dataItemId), value]))
        valuesStatus.value = 'ready'
      } catch (error) {
        if (generation !== modelGeneration) return
        console.error('Link values could not be read', error)
        valuesStatus.value = 'error'
      } finally {
        readEnded()
        if (generation === modelGeneration) modelRead = null
      }
    })()
    modelRead = read
    return read
  }

  /**
   * Starts a read from a flow store action, so a failure there can never reach the action's caller. A safeguard: the
   * reads catch their own failures.
   */
  const start = (read: Promise<void>): void => {
    void read.catch(error => {
      console.error('Link values could not be read', error)
      valuesStatus.value = 'error'
    })
  }

  /** Reads what is not read yet: the contributions once a session, the values once a model. */
  const ensure = async (id: string | null | undefined): Promise<void> => {
    // The ask counts from the start, even with no model yet: the model's load reads the values once it ends.
    valuesWanted = true
    if (!id) return
    const reads: Promise<void>[] = []
    if (contributionsStatus.value !== 'ready') reads.push(readContributions())
    if (id !== modelId.value || valuesStatus.value === 'idle' || valuesStatus.value === 'error') {
      modelId.value = id
      reads.push(readModel(id))
    } else if (modelRead) {
      reads.push(modelRead)
    }
    await Promise.all(reads)
  }

  /** Reads the contributions alone, and no values: for the rail's Data holdings button. Again after a failure. */
  const ensureContributions = async (): Promise<void> => {
    if (contributionsStatus.value === 'ready') return
    await readContributions()
  }

  /** Reads everything again: the contributions if they failed, and the model's values. */
  const reload = async (): Promise<void> => {
    const reads: Promise<void>[] = []
    if (contributionsStatus.value !== 'ready') reads.push(readContributions())
    if (modelId.value) reads.push(readModel(modelId.value))
    await Promise.all(reads)
  }

  let holderReadCount = 0

  /**
   * Reads one holder's links again. It never supersedes a model read: while one is in flight, or when the values are
   * not read or failed, it reads the model instead, so what it was asked for is read after it was asked.
   */
  const reloadHolder = async (holderId: string): Promise<void> => {
    const id = modelId.value
    if (!id) return
    if (valuesStatus.value !== 'ready') {
      await readModel(id)
      return
    }
    const generation = modelGeneration
    const since = dropGeneration
    const sequence = ++holderReadCount
    const latest = (): boolean => holderLoading.value.get(holderId) === sequence
    holderLoading.value.set(holderId, sequence)
    readsInFlight++
    try {
      const values = await client.getLinkValues(id, holderId)
      // A model read begun since, or a later read of this holder, supersedes this one.
      if (generation !== modelGeneration || !latest()) return
      if (droppedSince(values, since)) {
        await reloadHolder(holderId)
        return
      }
      for (const [key, value] of byPair.value) {
        if (value.holderId === holderId) byPair.value.delete(key)
      }
      for (const value of values) byPair.value.set(pairKey(value.holderId, value.dataItemId), value)
    } catch (error) {
      if (generation !== modelGeneration || !latest()) return
      console.error('Link values could not be read', error)
      valuesStatus.value = 'error'
    } finally {
      readEnded()
      if (latest()) holderLoading.value.delete(holderId)
    }
  }

  /** Writes values, then reads again what it wrote: the one holder, or the model when it wrote to several. */
  const save = async (links: LinkValuesEntry[]): Promise<LinkValuesRunResult> => {
    const id = modelId.value
    if (!id) throw new Error('No model is open')
    const result = await client.setLinkValues(id, links)
    // The platform evaluated the findings about these holdings before it answered.
    flowStore.noteFindingsChanged()
    const holders = new Set(links.map(link => link.holderId))
    if (holders.size === 1) await reloadHolder([...holders][0])
    else await readModel(id)
    return result
  }

  /**
   * Writes the holding views' item changes through the platform's attribute write, one item at a time in order, each
   * with the class it is bound to; a failure does not stop the rest. Reads the item fields once at the end.
   */
  const saveItemFields = async (writes: ItemFieldWrite[]): Promise<ItemFieldWriteResult[]> => {
    const id = modelId.value
    if (!id) throw new Error('No model is open')
    const results: ItemFieldWriteResult[] = []
    ownItemRun++
    try {
      for (const { dataItemId, attributes } of writes) {
        const held = itemValues.value.get(dataItemId)
        if (!held?.writable) {
          results.push({ dataItemId, ok: false, error: 'These fields cannot be changed here.' })
          continue
        }
        try {
          const answer = await flowStore.setInstantiationAttributesWithStaleCount({ componentId: dataItemId, classId: held.classId, attributes })
          if (answer?.success) {
            // What was written shows at once, so a read after it that fails does not bring the old value back.
            const values = { ...held.values }
            for (const [key, value] of Object.entries(attributes)) {
              if (value === null) delete values[key]
              else values[key] = value
            }
            itemValues.value.set(dataItemId, { ...held, values })
            results.push({ dataItemId, ok: true })
          } else results.push({ dataItemId, ok: false, error: 'Not saved.' })
        } catch (error) {
          console.error('Holding fields could not be saved', error)
          results.push({ dataItemId, ok: false, error: 'Not saved.' })
        }
      }
    } finally {
      ownItemRun--
    }
    if (results.some(result => result.ok)) {
      flowStore.noteFindingsChanged()
      await refreshItems(id)
    }
    return results
  }

  const drop = (matches: Drop['matches']): void => {
    dropGeneration++
    drops.push({ generation: dropGeneration, matches })
    for (const [key, value] of byPair.value) {
      if (matches(value.holderId, value.dataItemId)) byPair.value.delete(key)
    }
  }

  // A node still being created takes its edits in a queue that the flow store writes once the node exists: until that
  // write is done the platform holds nothing to reconcile. The node leaves the pending list when it is, so its reconcile
  // waits for that, by temp id (see `reconcileFor`).
  const reconcileWhenCreated = new Map<string, string>()

  /** A model switch or a reset: nothing of the previous model is shown, and no read of it applies. */
  const beginModel = (id: string | undefined, next: LinkReadStatus): number => {
    const generation = ++modelGeneration
    itemGeneration++
    modelRead = null
    byPair.value = new Map()
    itemValues.value = new Map()
    itemsStatus.value = 'idle'
    modelId.value = id
    valuesStatus.value = next
    classGuides.value = new Map()
    guidesEpoch++
    // A reconcile waiting for a node of the previous load is dropped: a load reads the platform's state as it is.
    reconcileWhenCreated.clear()
    return generation
  }

  /** The holder as the flow store holds it: the root boundary, or a node. */
  const holderNode = (holderId: string): Node | null | undefined => (holderId === flowStore.defaultBoundaryId
    ? flowStore.defaultBoundary
    : flowStore.nodes.find(node => node.id === holderId))

  /**
   * Reads a class's guide, for the layers of a fact's guide: a holder's own class (keyed by holder and class, so a class
   * change reads the new one) or a data class (by class id). Once per key for the open model; again after a failed read.
   */
  const readGuide = async (key: string, read: () => Promise<Class | null | undefined>): Promise<void> => {
    const known = classGuides.value.get(key)
    if (known && known.state !== 'error') return
    const epoch = guidesEpoch
    classGuides.value.set(key, { state: 'loading' })
    try {
      const klass = await read()
      if (epoch !== guidesEpoch) return
      classGuides.value.set(key, klass ? { state: 'read', name: klass.name, guide: klass.guide } : { state: 'none' })
    } catch (error) {
      if (epoch !== guidesEpoch) return
      console.error('A class guide could not be read', error)
      classGuides.value.set(key, { state: 'error' })
    }
  }
  const holderGuideKey = (holderId: string): string | null => {
    const classId = holderNode(holderId)?.data?.classId
    return typeof classId === 'string' && classId !== '' ? `holder:${holderId}:${classId}` : null
  }
  const readHolderGuide = (holderId: string): Promise<void> => {
    const key = holderGuideKey(holderId)
    if (!key) return Promise.resolve()
    const boundary = holderNode(holderId)?.type === 'BOUNDARY'
    return readGuide(key, () => (boundary
      ? flowStore.getBoundaryClass({ boundaryId: holderId })
      : flowStore.getComponentClass({ componentId: holderId })))
  }
  const readDataClassGuide = (dataClassId: string): Promise<void> =>
    readGuide(`data:${dataClassId}`, () => flowStore.getDataClass({ dataClassId }))
  const guideOf = (key: string | null): { name: string, guide: unknown } | undefined => {
    const known = key ? classGuides.value.get(key) : undefined
    return known?.state === 'read' ? { name: known.name, guide: known.guide } : undefined
  }
  /** A holder's own class, with its guide, as read; none until read, with no class, or after an error. */
  const holderGuideOf = (holderId: string) => guideOf(holderGuideKey(holderId))
  /** Whether the last read of a holder's class failed; the next `readHolderGuide` reads it again. */
  const holderGuideFailed = (holderId: string): boolean => {
    const key = holderGuideKey(holderId)
    return key !== null && classGuides.value.get(key)?.state === 'error'
  }
  /** A data class, with its guide, as read. */
  const dataClassGuideOf = (dataClassId: string) => guideOf(`data:${dataClassId}`)

  // The reconciles asked for and not begun, by model: an ask while one is queued joins it, so a run of holdings
  // changes makes at most one call running and one queued.
  const reconcileQueued = new Set<string>()
  let reconcileTail: Promise<void> = Promise.resolve()

  /**
   * Asks the platform to bring a model's findings about held data up to date after its holdings changed. A failure is
   * logged only: the platform's own sweep repairs what a missed call leaves.
   */
  const reconcile = (id: string | null | undefined): Promise<void> => {
    if (!id) return Promise.resolve()
    if (reconcileQueued.has(id)) return reconcileTail
    reconcileQueued.add(id)
    reconcileTail = reconcileTail.then(async () => {
      if (!reconcileQueued.delete(id)) return
      try {
        await client.reconcileHeldFindings(id)
      } catch (error) {
        console.error('Findings about held data could not be brought up to date', error)
      }
      // After a failure too: the write this followed may have changed findings itself.
      if (flowStore.modelId === id) flowStore.noteFindingsChanged()
    })
    return reconcileTail
  }

  watch(() => flowStore.pendingNodes.size, () => {
    for (const [tempId, model] of reconcileWhenCreated) {
      if (flowStore.isPendingNode(tempId)) continue
      reconcileWhenCreated.delete(tempId)
      void reconcile(model)
    }
  })
  /** Reconciles after a holder's items changed: now, or once the node being created is written. */
  const reconcileFor = (nodeId: string, model: string | null | undefined, pending: boolean) => {
    if (pending && model) reconcileWhenCreated.set(nodeId, model)
    else void reconcile(model)
  }

  /** Whether a node is a holder of this model: the root boundary, or a node of a holder type. */
  const isHolder = (nodeId: string | undefined): boolean => !!nodeId && holderTypeOf(holderNode(nodeId)) !== null

  const guarded = (what: string, fn: () => void): void => {
    try {
      fn()
    } catch (error) {
      console.error(`Link values could not follow ${what}`, error)
    }
  }

  // Every handler is synchronous and caught: it never changes what the action returns or throws.
  flowStore.$onAction(({ name, args, after, onError }) => {
    guarded(name, () => {
      switch (name) {
        case 'fetchData': {
          const model = (args[0] as { model?: string } | undefined)?.model
          const generation = beginModel(model, 'loading')
          const topology = ++topologyGeneration
          topologyLoading.value = true
          lastLinked.value = []
          const loaded = () => guarded(name, () => {
            if (topology === topologyGeneration) topologyLoading.value = false
          })
          after(loaded)
          onError(loaded)
          // Whether values are wanted is judged as the load ends: a view may ask while it runs. With none wanted, the
          // values go back to not read, so a later ask reads them.
          after(result => guarded(name, () => {
            if (generation !== modelGeneration) return
            if (result == null || !model || !valuesWanted) {
              valuesStatus.value = 'idle'
              return
            }
            start(readModel(model))
          }))
          onError(() => guarded(name, () => {
            if (generation === modelGeneration) valuesStatus.value = 'idle'
          }))
          break
        }
        case 'resetStore':
          beginModel(undefined, 'idle')
          topologyGeneration++
          topologyLoading.value = false
          lastLinked.value = []
          break
        case 'updateNode': {
          const input = args[0] as
            { nodeId?: string, updates?: { type?: unknown, parentId?: unknown, data?: { dataItems?: unknown } } } | undefined
          const updates = input?.updates
          if (!input?.nodeId || !updates) break
          const nodeId = input.nodeId
          // The holder's list before the action merges the edit: only what it held and no longer keeps was removed.
          const realId = flowStore.getRealNodeId(nodeId)
          const held = realId === flowStore.defaultBoundaryId
            ? flowStore.defaultBoundary
            : flowStore.nodes.find(node => node.id === realId || node.id === nodeId)
          const kept = updates.data?.dataItems
          const baseline: unknown[] = Array.isArray(held?.data?.dataItems) ? [...held.data.dataItems] : []
          const removed = Array.isArray(kept) ? baseline.filter(item => !kept.includes(item)) : []
          const added = Array.isArray(kept) ? kept.filter(item => !baseline.includes(item)) : []
          // A new type, or a move into or out of a boundary, can start or stop the server's boundary skip. After a new
          // type, the findings are brought up to date when the element holds an item. After a move, they are brought up
          // to date when anything in the model holds one: the holder and the boundary holding the same item can be any
          // depth below and above the moved element, and the reconciles coalesce.
          const parentOf = (parentId: unknown) => (typeof parentId === 'string' && parentId !== '' ? parentId : flowStore.defaultBoundaryId)
          const holdsItem = (node: Node | null | undefined) => Array.isArray(node?.data?.dataItems) && node.data.dataItems.length > 0
          const retyped = updates.type !== undefined && updates.type !== held?.type
          const moved = 'parentId' in updates && parentOf(held?.parentId) !== parentOf(updates.parentId)
          const keepsItem = Array.isArray(kept) && kept.length > 0
          const structural = (retyped && (holdsItem(held) || keepsItem)) ||
            (moved && (keepsItem || holdsItem(flowStore.defaultBoundary) || flowStore.nodes.some(holdsItem)))
          if (!Array.isArray(kept) && !structural) break
          const model = flowStore.modelId
          const holds = isHolder(realId)
          const pending = flowStore.isPendingNode(nodeId)
          after(result => guarded(name, () => {
            if (result !== true) return
            if (structural || (holds && (removed.length > 0 || added.length > 0))) reconcileFor(nodeId, model, pending)
            if (removed.length === 0) return
            const holderId = flowStore.getRealNodeId(nodeId)
            drop((holder, item) => holder === holderId && removed.includes(item))
          }))
          break
        }
        // A data item created on a holder is a new holding.
        case 'createDataItem': {
          const elementId = (args[0] as { elementId?: string } | undefined)?.elementId
          if (!elementId || !isHolder(elementId)) break
          const model = flowStore.modelId
          const pending = flowStore.isPendingNode(elementId)
          after(result => guarded(name, () => {
            if (result) reconcileFor(elementId, model, pending)
          }))
          break
        }
        case 'deleteDataItem': {
          const itemId = (args[0] as { dataItemId?: string } | undefined)?.dataItemId
          if (!itemId) break
          const model = flowStore.modelId
          after(result => guarded(name, () => {
            if (result !== true) return
            drop((_holder, item) => item === itemId)
            void reconcile(model)
          }))
          break
        }
        case 'deleteComponentNode':
        case 'deleteBoundaryNode': {
          const input = args[0] as { componentId?: string, boundaryId?: string } | undefined
          const holderId = input?.componentId ?? input?.boundaryId
          if (!holderId) break
          // Its own findings go with it; a reconcile still re-evaluates a boundary whose copy it hid (a boundary's
          // holding is skipped while a holder inside it holds the same item).
          const node = flowStore.nodes.find(n => n.id === holderId)
          const heldData = isHolder(holderId) && Array.isArray(node?.data?.dataItems) && node.data.dataItems.length > 0
          const model = flowStore.modelId
          after(result => guarded(name, () => {
            if (result !== true) return
            drop(holder => holder === holderId)
            if (heldData) void reconcile(model)
          }))
          break
        }
        case 'updateNodeClass': {
          after(result => guarded(name, () => {
            const changed = (result as { success?: boolean } | null | undefined)?.success === true
            if (changed && modelId.value && valuesWanted) start(readModel(modelId.value))
          }))
          break
        }
        // A data item's fields saved elsewhere (the Data dialog's attributes): the holding views show them as saved.
        // Not the holding views' own writes, which read once at their end.
        case 'setInstantiationAttributes':
        case 'setInstantiationAttributesWithStaleCount': {
          const componentId = (args[0] as { componentId?: string } | undefined)?.componentId
          const saved = (result: unknown): boolean => (name === 'setInstantiationAttributes'
            ? result === true
            : (result as { success?: boolean } | null | undefined)?.success === true)
          if (ownItemRun > 0) break
          if (!componentId || !flowStore.dataItems.some(item => item.id === componentId)) break
          after(result => guarded(name, () => {
            if (!saved(result)) return
            // An item's attributes are read by the findings about it on its holders, evaluated before the answer.
            flowStore.noteFindingsChanged()
            if (modelId.value && valuesWanted) void refreshItems(modelId.value)
          }))
          break
        }
        // A data item's class changed: its fields went with the old class. A change to what a finding about held data
        // reads of the item (its class, sensitivity, credential flag or regulatory flags) is reconciled: those writes
        // bring nothing up to date themselves. A new name changes no finding, but the findings about the item show it.
        case 'updateDataItem': {
          const input = (args[0] ?? {}) as Record<string, unknown>
          const reclassed = input.classId !== undefined
          const renamed = input.name !== undefined
          const heldInput = HELD_ITEM_INPUT.some(key => input[key] !== undefined)
          if (!reclassed && !renamed && !heldInput) break
          const model = flowStore.modelId
          after(result => guarded(name, () => {
            if (result !== true) return
            // The reconcile has the findings read again when it ends.
            if (heldInput) void reconcile(model)
            else if (renamed) flowStore.noteFindingsChanged()
            if (reclassed && modelId.value && valuesWanted) void refreshItems(modelId.value)
          }))
          break
        }
      }
    })
  })

  const linkValue = (holderId: string, dataItemId: string): LinkValue | undefined =>
    byPair.value.get(pairKey(holderId, dataItemId))

  /** Every column of every loaded contribution. */
  const columns = computed((): LinkColumn[] => contributions.value.flatMap(({ contribution }) =>
    (contribution.columns ?? []).map(key => {
      const title = titleOf(contribution, key)
      return { key, title, label: contribution.label, tooltip: `${contribution.label} › ${title}`, contribution }
    }),
  ))

  /** The link columns for a selection: none for a data flow or a node of no holder type. */
  const columnsFor = (item: Node | Edge | null | undefined): LinkColumn[] =>
    (holderTypeOf(item) === null ? [] : columns.value)

  /** Values, a link's as read or with edits over them, without the answers whose question they do not ask. */
  const counting = (values: Record<string, unknown>): Record<string, unknown> =>
    countingValues(values, contributions.value.map(({ contribution }) => contribution))
  /** The answers one link holds as read, for what an edit of it changes (`recordedAnswers`). */
  const answersOf = (holderId: string, dataItemId: string): Record<string, unknown> =>
    recordedAnswers(linkValue(holderId, dataItemId) ?? { values: {} }, contributions.value.map(({ contribution }) => contribution))

  /**
   * A cell's state from the values given: the link's as read, or with edits over them. Its note says all that is missing
   * under the column: its own, and that of a follow-up it asks, which has no column to say it.
   */
  const cellStateOf = (stored: Record<string, unknown>, holder: Node, column: LinkColumn): LinkCellState => {
    if (status.value === 'error') return { kind: 'error' }
    if (status.value !== 'ready') return { kind: 'loading' }
    const values = counting(stored)
    const holderType = holderTypeOf(holder)
    const { contribution, key } = column
    const saidHere = (entryKey: string): boolean => entryKey === key ||
      (contribution.showWhen?.[entryKey]?.key === key && !(contribution.columns ?? []).includes(entryKey))
    const value = ownValue(values, key)
    if (!linkValueAbsent(value)) {
      const text = shortLabelOf(contribution, key, value)
      const incomplete = linkValueIncomplete(values, contribution).filter(entry => saidHere(entry.key))
      if (incomplete.length > 0) {
        const ringed = holderType !== null && contribution.gapHolderTypes.includes(holderType)
        return { kind: 'incomplete', text, note: incomplete.map(entry => entry.note).join(' '), ringed }
      }
      return { kind: 'value', text }
    }
    if (linkValueGap(values, holderType, contribution).includes(key)) return { kind: 'gap' }
    return { kind: 'optional', hint: contribution.optionalHint }
  }

  const cellState = (holder: Node, dataItemId: string, column: LinkColumn): LinkCellState =>
    cellStateOf(linkValue(holder.id, dataItemId)?.values ?? {}, holder, column)

  /**
   * Every link of the open model, holder by holder, the root's first: each holder of a link holder type with each item
   * it ticks that the model still holds.
   */
  const links = (): ModelLink[] => {
    const known = new Set(flowStore.dataItems.map((item: { id: string }) => item.id))
    const holders: Node[] = []
    const seen = new Set<string>()
    for (const node of [flowStore.defaultBoundary, ...flowStore.nodes] as (Node | null | undefined)[]) {
      if (!node || seen.has(node.id)) continue
      seen.add(node.id)
      holders.push(node)
    }
    return holders
      .filter(holder => holderTypeOf(holder) !== null)
      .flatMap(holder => {
        const ids = Array.isArray(holder.data?.dataItems) ? [...new Set(holder.data.dataItems as string[])] : []
        return ids.filter(itemId => known.has(itemId)).map(itemId => ({ holder, itemId }))
      })
  }

  /** The values of a link that count, with an owner's unsaved edits over them where it gives them (a null clears a key). */
  const valuesOver = (holderId: string, itemId: string, over?: Overlay): Record<string, unknown> => {
    const read = linkValue(holderId, itemId)?.values ?? {}
    const edits = over?.(itemId)
    return counting(edits ? { ...read, ...edits } : read)
  }

  /**
   * The ticked items with a value not recorded or incomplete, on the holder types where that is a gap. An id the model
   * no longer holds (a deleted item a holder still lists) is no gap. With `over`, the values are read with those edits.
   */
  const gapItemIds = (holder: Node | Edge | null | undefined, itemIds: readonly string[], over?: Overlay): string[] => {
    if (status.value !== 'ready' || !holder) return []
    const holderType = holderTypeOf(holder)
    if (holderType === null) return []
    const known = new Set(flowStore.dataItems.map((item: { id: string }) => item.id))
    return itemIds.filter(itemId => {
      if (!known.has(itemId)) return false
      const values = valuesOver(holder.id, itemId, over)
      return contributions.value.some(({ contribution }) =>
        contribution.gapHolderTypes.includes(holderType) &&
        (linkValueGap(values, holderType, contribution).length > 0 || linkValueIncomplete(values, contribution).length > 0),
      )
    })
  }

  /**
   * The ticked items the expanded view's "Not recorded" filter lists, on any holder type: a column of a loaded module
   * not recorded, or a value incomplete. Unlike `gapItemIds`, a holder type outside a module's gap types counts too.
   */
  const unrecordedItemIds = (holder: Node | Edge | null | undefined, itemIds: readonly string[], over?: Overlay): string[] => {
    if (status.value !== 'ready' || !holder || holderTypeOf(holder) === null) return []
    const known = new Set(flowStore.dataItems.map((item: { id: string }) => item.id))
    return itemIds.filter(itemId => {
      if (!known.has(itemId)) return false
      const values = valuesOver(holder.id, itemId, over)
      return contributions.value.some(({ contribution }) =>
        (contribution.columns ?? []).some(key => linkValueAbsent(ownValue(values, key))) ||
        linkValueIncomplete(values, contribution).length > 0,
      )
    })
  }

  /** The items whose link has edges that disagree on some key that counts. */
  const conflictedItemIds = (holderId: string, itemIds: readonly string[]): string[] =>
    itemIds.filter(itemId => {
      const read = linkValue(holderId, itemId)
      if (!read) return false
      const values = counting(read.values)
      return Object.keys(read.conflicts ?? {}).some(key => ownValue(values, key) !== undefined)
    })

  /** Recorded values no loaded module declares: a module not loaded, or a key its loaded version no longer has. */
  const undeclaredValues = (holderId: string, dataItemId: string): UndeclaredValue[] => {
    const values = linkValue(holderId, dataItemId)?.values ?? {}
    return Object.keys(values)
      .filter(key => !linkValueAbsent(values[key]) && !contributions.value.some(({ contribution }) => declares(contribution, key)))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map(key => ({ key, value: values[key] }))
  }

  /**
   * The values recorded on one link, as "<title>: <short label>", with those no loaded module declares summed. With
   * `over`, the values are read with those edits.
   */
  // `untitled` names a field whose line leaves its title off: a summary under one field needs no field name.
  const recorded = (holderId: string, dataItemId: string, over?: Overlay, untitled?: string): RecordedValues => {
    const values = valuesOver(holderId, dataItemId, over)
    const present = Object.keys(values).filter(key => !linkValueAbsent(values[key]))
    const lines: string[] = []
    const shown = new Set<string>()
    for (const { contribution } of contributions.value) {
      const mine = present.filter(key => declares(contribution, key) && !shown.has(key))
      const order = Object.keys(contribution.properties ?? {})
      mine.sort((a, b) => {
        const ia = order.indexOf(a)
        const ib = order.indexOf(b)
        return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib) || (a < b ? -1 : a > b ? 1 : 0)
      })
      for (const key of mine) {
        const text = cut(shortLabelOf(contribution, key, values[key]))
        lines.push(key === untitled ? text : `${titleOf(contribution, key)}: ${text}`)
        shown.add(key)
      }
    }
    const unloaded = present.length - shown.size
    if (unloaded > 0) {
      lines.push(`${unloaded} ${unloaded === 1 ? 'value' : 'values'} from a module that is not loaded or no longer declared`)
    }
    return { lines, count: present.length }
  }

  /** A holder's label, the root's through the default boundary; the fallback when it has none. */
  const holderName = (holderId: string, fallback = 'an element'): string => {
    const label = holderId === flowStore.defaultBoundaryId
      ? flowStore.defaultBoundary?.data?.label
      : flowStore.nodes.find(node => node.id === holderId)?.data?.label
    return typeof label === 'string' && label !== '' ? label : fallback
  }

  /** The values recorded on every link of one data item, grouped by holder: the root first, then the editor's order. */
  const recordedForItem = (dataItemId: string): RecordedOnHolder[] => {
    const holders: string[] = []
    for (const value of byPair.value.values()) {
      if (value.dataItemId === dataItemId && !holders.includes(value.holderId)) holders.push(value.holderId)
    }
    // As `links` lists them: the root first, then the editor's order, and any holder it does not know last. The order
    // the values were read in changes as single holders are read again, so it is never used.
    const order = new Map<string, number>()
    if (flowStore.defaultBoundaryId) order.set(flowStore.defaultBoundaryId, 0)
    for (const node of flowStore.nodes) if (!order.has(node.id)) order.set(node.id, order.size)
    const rank = (holderId: string): number => order.get(holderId) ?? order.size
    holders.sort((a, b) => rank(a) - rank(b))
    return holders
      .map(holderId => ({ holderId, holderName: holderName(holderId), ...recorded(holderId, dataItemId) }))
      .filter(entry => entry.count > 0)
  }

  /** A data item's holding fields: its class, the declared values it holds, and whether they may be written here. */
  const itemValuesOf = (dataItemId: string): LinkItemValues | undefined => itemValues.value.get(dataItemId)

  // HOLDINGS: who holds each item and the flow ends linked to none, read by dt-core's pure reader from what the flow
  // store holds: its nodes, flows, the items each lists and the items' classification. Never from `byPair`, which holds
  // only values read, so a Link shows at once, with or without a values read.

  /** The model's holders as the canvas holds them: the root boundary first, each node of a holder type once. */
  const holderNodes = (): Node[] => {
    const out: Node[] = []
    const seen = new Set<string>()
    for (const node of [flowStore.defaultBoundary, ...flowStore.nodes] as (Node | null | undefined)[]) {
      if (!node || seen.has(node.id) || holderTypeOf(node) === null) continue
      seen.add(node.id)
      out.push(node)
    }
    return out
  }

  /** An item as the reader takes it: a null credential flag is false, null regulatory flags are none. */
  const readerItem = (item: { id: string, sensitivity?: string | null, isCredential?: boolean | null, regulatoryFlags?: string[] | null }): HoldingsItem => ({
    id: item.id,
    sensitivity: typeof item.sensitivity === 'string' && item.sensitivity !== '' ? item.sensitivity : null,
    isCredential: item.isCredential === true,
    regulatoryFlags: Array.isArray(item.regulatoryFlags) ? item.regulatoryFlags : [],
  })

  /** Whether the flow store holds the whole model: loaded, and no node still being created under a temporary id. */
  const holdingsComplete = computed(() =>
    !!flowStore.modelId && !!flowStore.defaultBoundaryId && !topologyLoading.value && flowStore.pendingNodes.size === 0)

  const holdings = computed((): HoldingsReading => {
    const rootId = flowStore.defaultBoundaryId ?? ''
    const known = new Set(flowStore.dataItems.map((item: { id: string }) => item.id))
    const nodes = holderNodes()
    const input: HoldingsInput = {
      rootBoundaryId: rootId,
      complete: holdingsComplete.value,
      // A canvas node at the root has no parent: '' places it under the root, as the reader reads it.
      holders: nodes.map(node => ({
        id: node.id,
        type: holderTypeOf(node) as LinkHolderType,
        parentId: node.id === rootId ? '' : (typeof node.parentId === 'string' ? node.parentId : ''),
      })),
      flows: flowStore.edges.map(edge => ({
        id: edge.id,
        sourceIds: [edge.source],
        targetIds: [edge.target],
        itemIds: Array.isArray(edge.data?.dataItems) ? edge.data.dataItems as string[] : [],
      })),
      links: nodes.flatMap(node => (Array.isArray(node.data?.dataItems) ? node.data.dataItems as string[] : [])
        .filter(itemId => known.has(itemId))
        .map(itemId => ({ holderId: node.id, itemId }))),
      items: flowStore.dataItems.map(readerItem),
    }
    return readHoldings(input)
  })

  /** Whether the holdings are read: the model loaded whole. */
  const holdingsReady = computed(() => holdings.value.ready)

  /** Whether a module records anything on the holdings: a link column, or an item field. */
  const recordsValues = computed(() => columns.value.length > 0 || itemFields.value.length > 0)

  const classifications = computed(() => new Map(flowStore.dataItems.map((raw: any) => {
    const item = readerItem(raw)
    const sensitivity = item.sensitivity === null ? null : (SENSITIVITY_LABEL[item.sensitivity] ?? item.sensitivity)
    const parts = [
      ...(sensitivity ? [sensitivity] : []),
      ...(item.isCredential ? ['Credential'] : []),
      ...item.regulatoryFlags,
    ]
    const entry: ItemClassification = {
      text: parts.length > 0 ? parts.join(' · ') : 'Unclassified',
      sensitivity: item.sensitivity,
      isCredential: item.isCredential,
      regulatoryFlags: [...item.regulatoryFlags],
      item,
    }
    return [item.id, entry] as const
  })))

  /** A data item's classification, one text and one rank for the column, the group heading and the sort. */
  const classificationOf = (itemId: string): ItemClassification => classifications.value.get(itemId) ?? {
    text: 'Unclassified', sensitivity: null, isCredential: false, regulatoryFlags: [], item: readerItem({ id: itemId }),
  }

  /** Orders two items by their classification (a credential or a regulatory flag first, public last); 0 when equal. */
  const compareItems = (a: string, b: string): number => compareByClassification(classificationOf(a).item, classificationOf(b).item)

  const typeRank = (type: LinkHolderType): number => LINK_HOLDER_TYPES.indexOf(type)

  /** An item's holders: stores, boundaries, processes, external entities, each by name. None until the model is read. */
  const holdersOfItem = (itemId: string): ItemHolder[] => {
    const reading = holdings.value
    if (!reading.ready) return []
    return (reading.holdersByItem.get(itemId) ?? [])
      .map(holder => ({ holderId: holder.holderId, holderName: holderName(holder.holderId), holderType: holder.holderType }))
      .sort((a, b) => typeRank(a.holderType) - typeRank(b.holderType) ||
        a.holderName.localeCompare(b.holderName) || (a.holderId < b.holderId ? -1 : a.holderId > b.holderId ? 1 : 0))
  }

  /**
   * An item's holders as the item's own dialog lists them, read-only: "Stored in" the stores, "Within boundary" the
   * boundaries, "Handled by" the processes and external entities, each of those two named after its holder.
   */
  const holderListOf = (itemId: string): { label: string, holders: (ItemHolder & { suffix: string })[] }[] => {
    const holders = holdersOfItem(itemId)
    const of = (...types: LinkHolderType[]) => holders.filter(holder => types.includes(holder.holderType))
    return [
      { label: 'Stored in', holders: of('STORE').map(holder => ({ ...holder, suffix: '' })) },
      { label: 'Within boundary', holders: of('BOUNDARY').map(holder => ({ ...holder, suffix: '' })) },
      {
        label: 'Handled by',
        holders: of('PROCESS', 'EXTERNAL_ENTITY').map(holder => ({
          ...holder,
          suffix: holder.holderType === 'PROCESS' ? ' (process)' : ' (external entity)',
        })),
      },
    ].filter(group => group.holders.length > 0)
  }

  const flowName = (flowId: string): string => {
    const label = flowStore.edges.find(edge => edge.id === flowId)?.label
    return typeof label === 'string' && label !== '' ? label : 'a flow'
  }

  /** The flows carrying an item into and out of one of its holders. None for a boundary, or until the model is read. */
  const flowsOfLink = (holderId: string, itemId: string): LinkFlows => {
    const reading = holdings.value
    const holder = reading.ready ? reading.holdersByItem.get(itemId)?.find(h => h.holderId === holderId) : undefined
    return {
      in: (holder?.inFlowIds ?? []).map(id => ({ id, name: flowName(id) })),
      out: (holder?.outFlowIds ?? []).map(id => ({ id, name: flowName(id) })),
    }
  }

  /**
   * The zone a holder sits in, as the holding views label it: a boundary's own, else its parent boundary's. With no zone
   * declared up the chain, it says so, and names the tier that counts for it, as the zoning views keep the two apart. A
   * loop in the chain is read to its end, so "not set" is true of it too. A boundary up the chain that the store does
   * not hold (a child whose move failed while its boundary was deleted, until the next load) leaves the zone unknown:
   * the walk falls back to the default there, which would claim a zone was never set.
   */
  const zoneOf = (holder: Node): string => {
    const boundaryId = holderTypeOf(holder) === 'BOUNDARY' ? holder.id : (holder.parentId || flowStore.defaultBoundaryId || '')
    let missing = false
    const boundaryOf = (id: string) => {
      const boundary = flowStore.boundaryById(id)
      if (!boundary) missing = true
      return boundary
    }
    const effective = resolveEffectiveZone(boundaryId, boundaryOf, flowStore.defaultBoundaryId || '')
    const label = ZONE_LABEL[effective.zone] ?? ''
    if (effective.source !== 'default') return label
    return missing ? 'Unknown' : `Not set (${label})`
  }

  /** The flow ends that send or receive an item they hold no link to; none until the model is read. */
  const hintRows = computed((): HintRow[] => {
    const reading = holdings.value
    if (!reading.ready) return []
    const nodes = new Map(holderNodes().map(node => [node.id, node]))
    const names = new Map(flowStore.dataItems.map((item: { id: string, name?: string }) => [item.id, item.name || item.id]))
    return reading.hints.map(hint => {
      const holder = nodes.get(hint.holderId) as Node
      return {
        key: pairKey(hint.holderId, hint.itemId),
        holderId: hint.holderId,
        holderName: holderName(hint.holderId, hint.holderId),
        holderType: hint.holderType,
        zone: zoneOf(holder),
        itemId: hint.itemId,
        itemName: names.get(hint.itemId) ?? hint.itemId,
        via: hint.via.map(v => ({ flowId: v.flowId, flowName: flowName(v.flowId), role: v.role })),
        recordsAs: hint.holderType === 'STORE' ? 'Stored in' : 'Handled by',
      }
    })
  })

  /** How many flow ends are not linked to an item they send or receive; never part of a holdings count. */
  const hintCount = computed(() => hintRows.value.length)

  /** Flows with an end in the model that carry no data item. */
  const flowsWithoutItems = computed(() => (holdings.value.ready ? holdings.value.flowsWithoutItems : 0))

  /** A holder's current items, read from the flow store at the moment it is asked. */
  const itemsOfHolder = (holderId: string): string[] => {
    const node = holderId === flowStore.defaultBoundaryId
      ? flowStore.defaultBoundary
      : flowStore.nodes.find(n => n.id === holderId)
    return Array.isArray(node?.data?.dataItems) ? [...node.data.dataItems as string[]] : []
  }

  /** Pairs grouped by holder: in holder-type order, then by holder id, each holder's items in the order given. */
  const byHolder = (pairs: readonly HoldingPair[]): [string, string[]][] => {
    const groups = new Map<string, string[]>()
    for (const { holderId, itemId } of pairs) {
      const items = groups.get(holderId) ?? []
      if (!items.includes(itemId)) items.push(itemId)
      groups.set(holderId, items)
    }
    const types = new Map(holderNodes().map(node => [node.id, holderTypeOf(node) as LinkHolderType]))
    const rank = (id: string): number => {
      const type = types.get(id)
      return type === undefined ? LINK_HOLDER_TYPES.length : typeRank(type)
    }
    return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
  }

  /**
   * Links each holder to its ticked items: one `updateNode` per holder, each awaited before the next, so a failed save's
   * revert never meets another save of the same node. Saved at once; the pairs linked are kept for `undoLinked`.
   */
  const linkHints = async (pairs: readonly HoldingPair[]): Promise<HolderLinkResult[]> => {
    const results: HolderLinkResult[] = []
    const linked: HoldingPair[] = []
    for (const [holderId, itemIds] of byHolder(pairs)) {
      const current = itemsOfHolder(holderId)
      const added = itemIds.filter(itemId => !current.includes(itemId))
      if (added.length === 0) {
        results.push({ holderId, itemIds, ok: true })
        continue
      }
      const ok = await flowStore.updateNode({ nodeId: holderId, updates: { data: { dataItems: [...current, ...added] } } })
      results.push({ holderId, itemIds: added, ok })
      if (ok) linked.push(...added.map(itemId => ({ holderId, itemId })))
    }
    lastLinked.value = linked
    return results
  }

  /**
   * Takes back the last Link: only the pairs still linked, and only those with no value recorded on them, from any
   * module, loaded or not. The values are read first (the model's when none were read, else each holder's again);
   * when that read fails nothing is unlinked. One `updateNode` per holder, each awaited before the next.
   */
  const undoLinked = async (): Promise<UndoLinkedResult> => {
    const result: UndoLinkedResult = { unlinked: [], kept: [] }
    const pairs = lastLinked.value.filter(({ holderId, itemId }) => itemsOfHolder(holderId).includes(itemId))
    if (pairs.length === 0) {
      lastLinked.value = []
      return result
    }
    const holders = byHolder(pairs)
    if (valuesStatus.value === 'ready' && modelId.value === flowStore.modelId) {
      for (const [holderId] of holders) await reloadHolder(holderId)
    } else {
      await ensure(flowStore.modelId)
    }
    if (valuesStatus.value !== 'ready') {
      result.kept.push(...pairs.map(pair => ({ ...pair, reason: 'unreadable' as const })))
      return result
    }
    const hasValue = (holderId: string, itemId: string): boolean => {
      const values = linkValue(holderId, itemId)?.values ?? {}
      return Object.keys(values).some(key => !linkValueAbsent(values[key]))
    }
    for (const [holderId, itemIds] of holders) {
      const valued = itemIds.filter(itemId => hasValue(holderId, itemId))
      result.kept.push(...valued.map(itemId => ({ holderId, itemId, reason: 'values' as const })))
      const free = itemIds.filter(itemId => !valued.includes(itemId))
      if (free.length === 0) continue
      const kept = itemsOfHolder(holderId).filter(itemId => !free.includes(itemId))
      const ok = await flowStore.updateNode({ nodeId: holderId, updates: { data: { dataItems: kept } } })
      if (ok) result.unlinked.push(...free.map(itemId => ({ holderId, itemId })))
      else result.kept.push(...free.map(itemId => ({ holderId, itemId, reason: 'failed' as const })))
    }
    lastLinked.value = []
    return result
  }

  return {
    itemFields,
    itemValues,
    itemsStatus,
    itemValuesOf,
    refreshItems,
    saveItemFields,
    contributions,
    contributionsStatus,
    valuesStatus,
    status,
    modelId,
    byPair,
    holderLoading,
    ensure,
    ensureContributions,
    reload,
    reloadHolder,
    save,
    linkValue,
    columns,
    columnsFor,
    counting,
    answersOf,
    cellState,
    cellStateOf,
    links,
    gapItemIds,
    unrecordedItemIds,
    conflictedItemIds,
    undeclaredValues,
    recorded,
    recordedForItem,
    holderName,
    recordsValues,
    holdingsReady,
    classificationOf,
    compareItems,
    holdersOfItem,
    holderListOf,
    flowsOfLink,
    zoneOf,
    hintRows,
    hintCount,
    flowsWithoutItems,
    lastLinked,
    linkHints,
    undoLinked,
    readHolderGuide,
    readDataClassGuide,
    holderGuideOf,
    holderGuideFailed,
    dataClassGuideOf,
    reconcile,
  }
})
