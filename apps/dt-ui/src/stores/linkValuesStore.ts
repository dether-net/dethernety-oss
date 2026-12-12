import { computed, ref, shallowRef } from 'vue'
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
import type { BackLink } from '@/utils/editorLink'
import type {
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

/** A key's title as its contribution declares it, else the key. */
export const titleOf = (contribution: LinkAttributeContribution, key: string): string => {
  const title = (contribution.properties?.[key] as { title?: unknown } | undefined)?.title
  return typeof title === 'string' && title.trim() !== '' ? title : key
}

/**
 * A value as a list or a cell shows it: Yes or No for a boolean; an enum's short label, else its title (short labels
 * are promised only for columns); else the value as text. Never a raw constant where the contribution names it.
 */
export const shortLabelOf = (contribution: LinkAttributeContribution, key: string, value: unknown): string => {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'string') return String(value)
  const short = contribution.shortLabels?.[key]?.[value]
  if (short !== undefined) return short
  const oneOf = (contribution.properties?.[key] as { oneOf?: { const?: unknown, title?: unknown }[] } | undefined)?.oneOf
  const title = Array.isArray(oneOf) ? oneOf.find(option => option.const === value)?.title : undefined
  return typeof title === 'string' && title !== '' ? title : value
}

/** Whether a contribution declares a key. */
export const declares = (contribution: LinkAttributeContribution, key: string): boolean =>
  typeof contribution.properties === 'object' && contribution.properties !== null &&
  Object.prototype.hasOwnProperty.call(contribution.properties, key)

/** What a link view says while the values are not read, and why nothing can be saved then. */
export const linkReadText = (state: 'loading' | 'error'): string =>
  state === 'error' ? 'Holding details could not be read' : 'Loading holding details…'
export const linkSaveBlockedReason = (state: 'loading' | 'error'): string =>
  state === 'error' ? 'Holding details could not be read' : 'Holding details are still loading'

/** A local drop: the links it removed, and when. A read begun before it must not bring them back. */
interface Drop {
  generation: number
  matches: (holderId: string, dataItemId: string) => boolean
}

export const useLinkValuesStore = defineStore('linkValues', () => {
  const flowStore = useFlowStore()
  const client = new DtLinkValues(apolloClient)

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
    if (results.some(result => result.ok)) await refreshItems(id)
    return results
  }

  const drop = (matches: Drop['matches']): void => {
    dropGeneration++
    drops.push({ generation: dropGeneration, matches })
    for (const [key, value] of byPair.value) {
      if (matches(value.holderId, value.dataItemId)) byPair.value.delete(key)
    }
  }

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
    return generation
  }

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
          break
        case 'updateNode': {
          const input = args[0] as { nodeId?: string, updates?: { data?: { dataItems?: unknown } } } | undefined
          const kept = input?.updates?.data?.dataItems
          if (!input?.nodeId || !Array.isArray(kept)) break
          const nodeId = input.nodeId
          // The holder's list before the action merges the edit: only what it held and no longer keeps was removed.
          const realId = flowStore.getRealNodeId(nodeId)
          const held = realId === flowStore.defaultBoundaryId
            ? flowStore.defaultBoundary
            : flowStore.nodes.find(node => node.id === realId || node.id === nodeId)
          const baseline: unknown[] = Array.isArray(held?.data?.dataItems) ? [...held.data.dataItems] : []
          const removed = baseline.filter(item => !kept.includes(item))
          after(result => guarded(name, () => {
            if (result !== true || removed.length === 0) return
            const holderId = flowStore.getRealNodeId(nodeId)
            drop((holder, item) => holder === holderId && removed.includes(item))
          }))
          break
        }
        case 'deleteDataItem': {
          const itemId = (args[0] as { dataItemId?: string } | undefined)?.dataItemId
          if (!itemId) break
          after(result => guarded(name, () => {
            if (result === true) drop((_holder, item) => item === itemId)
          }))
          break
        }
        case 'deleteComponentNode':
        case 'deleteBoundaryNode': {
          const input = args[0] as { componentId?: string, boundaryId?: string } | undefined
          const holderId = input?.componentId ?? input?.boundaryId
          if (!holderId) break
          after(result => guarded(name, () => {
            if (result === true) drop(holder => holder === holderId)
          }))
          break
        }
        case 'updateNodeClass':
          after(result => guarded(name, () => {
            const changed = (result as { success?: boolean } | null | undefined)?.success === true
            if (changed && modelId.value && valuesWanted) start(readModel(modelId.value))
          }))
          break
        // A data item's fields saved elsewhere (the Data dialog's attributes): the holding views show them as saved.
        // Not the holding views' own writes, which read once at their end.
        case 'setInstantiationAttributes':
        case 'setInstantiationAttributesWithStaleCount': {
          if (ownItemRun > 0) break
          const componentId = (args[0] as { componentId?: string } | undefined)?.componentId
          if (!componentId || !flowStore.dataItems.some(item => item.id === componentId)) break
          after(result => guarded(name, () => {
            const saved = name === 'setInstantiationAttributes'
              ? result === true
              : (result as { success?: boolean } | null | undefined)?.success === true
            if (saved && modelId.value && valuesWanted) void refreshItems(modelId.value)
          }))
          break
        }
        // A data item's class changed: its fields went with the old class.
        case 'updateDataItem': {
          if ((args[0] as { classId?: unknown } | undefined)?.classId === undefined) break
          after(result => guarded(name, () => {
            if (result === true && modelId.value && valuesWanted) void refreshItems(modelId.value)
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

  /** A cell's state from the values given: the link's as read, or with edits over them. */
  const cellStateOf = (values: Record<string, unknown>, holder: Node, column: LinkColumn): LinkCellState => {
    if (status.value === 'error') return { kind: 'error' }
    if (status.value !== 'ready') return { kind: 'loading' }
    const holderType = holderTypeOf(holder)
    const { contribution, key } = column
    const value = ownValue(values, key)
    if (!linkValueAbsent(value)) {
      const text = shortLabelOf(contribution, key, value)
      const incomplete = linkValueIncomplete(values, contribution).find(entry => entry.key === key)
      if (incomplete) {
        const ringed = holderType !== null && contribution.gapHolderTypes.includes(holderType)
        return { kind: 'incomplete', text, note: incomplete.note, ringed }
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

  /** A link's values as read, with an owner's unsaved edits over them where it gives them (a null clears a key). */
  const valuesOver = (holderId: string, itemId: string, over?: Overlay): Record<string, unknown> => {
    const read = linkValue(holderId, itemId)?.values ?? {}
    const edits = over?.(itemId)
    return edits ? { ...read, ...edits } : read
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

  /** The items whose link has edges that disagree on some key. */
  const conflictedItemIds = (holderId: string, itemIds: readonly string[]): string[] =>
    itemIds.filter(itemId => Object.keys(linkValue(holderId, itemId)?.conflicts ?? {}).length > 0)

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
  }
})
