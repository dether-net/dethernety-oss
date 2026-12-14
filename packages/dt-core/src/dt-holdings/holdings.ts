/**
 * Holdings: which holders (components and boundaries) hold each data item through their `HANDLES` links, and the ends
 * of the flows that send or receive an item they hold no link to. Pure: it reads only what the caller gives it and
 * issues no query, so a browser store and a server-side gather run the same rules on their own data.
 *
 * A flow carries items; it is never a holder. A holder counts only when the walk up its parents reaches the model's
 * root boundary, so a link from a holder the caller did not place in the model is left out.
 */
import { LINK_HOLDER_TYPES, type LinkHolderType } from '../dt-link-values/link-fields.js'

/** The end of a flow a hint names: its target receives, its source sends. */
export type HintRole = 'receives' | 'sends'

/** A component or a boundary. `parentId` '' or the root boundary's id means the root. */
export interface HoldingsHolder {
  id: string
  type: LinkHolderType
  parentId: string
}

/** A flow and the items it carries. The ends are lists: one each on a canvas, possibly more in a server-side gather. */
export interface HoldingsFlow {
  id: string
  sourceIds: readonly string[]
  targetIds: readonly string[]
  itemIds: readonly string[]
}

/** A holder's link to a data item. */
export interface HoldingsLink {
  holderId: string
  itemId: string
}

/**
 * A data item and its classification. The schema allows a null credential flag and null regulatory flags: the caller
 * gives a null credential flag as `false` and null regulatory flags as `[]`.
 */
export interface HoldingsItem {
  id: string
  sensitivity: string | null
  isCredential: boolean
  regulatoryFlags: readonly string[]
}

export interface HoldingsInput {
  /** The model's root boundary. */
  rootBoundaryId: string
  /** False while the caller's topology or links are partly loaded: the reading is then `{ ready: false }`. */
  complete: boolean
  /** Components and boundaries, the root boundary included or not. */
  holders: readonly HoldingsHolder[]
  flows: readonly HoldingsFlow[]
  links: readonly HoldingsLink[]
  /** The model's items. A link or a flow naming any other item leaves that item out. */
  items: readonly HoldingsItem[]
  /** Applied to each item before a flow's ends are turned into hints; never to holdings. Absent: every item. */
  hintItemFilter?: (itemId: string) => boolean
}

/** A holder of an item, with the flows carrying that item into and out of it (none for a boundary). */
export interface LinkedHolder {
  holderId: string
  holderType: LinkHolderType
  inFlowIds: string[]
  outFlowIds: string[]
}

/** A flow end that sends or receives an item it holds no link to: each flow and the end it is. */
export interface HoldingHint {
  holderId: string
  holderType: LinkHolderType
  itemId: string
  /** By flow id, then receives before sends. */
  via: { flowId: string; role: HintRole }[]
}

export type HoldingsReading =
  | { ready: false }
  | {
      ready: true
      /** Item id to its holders, for the items with a link, by item id. Holders by holder type, then id. */
      holdersByItem: ReadonlyMap<string, readonly LinkedHolder[]>
      /** By holder id, then item id. */
      hints: HoldingHint[]
      /** Flows with an end in the model that carry no item of the input. */
      flowsWithoutItems: number
    }

/** Code-unit order, never the locale's: the same on every machine. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Two ids as one key, encoded apart: an id may hold any character. */
const pairKey = (holderId: string, itemId: string): string => JSON.stringify([holderId, itemId])

/** The holder types a flow end can be. */
const COMPONENT_TYPES: ReadonlySet<LinkHolderType> = new Set<LinkHolderType>(['STORE', 'PROCESS', 'EXTERNAL_ENTITY'])

const ROLE_ORDER: readonly HintRole[] = ['receives', 'sends']

/**
 * The holders placed in the model, by id: the walk up from each reaches the root through boundaries of the input. A
 * walk that comes back to an id it has seen, or reaches a parent that is not a boundary of the input, leaves every holder
 * on it unplaced.
 */
function placedHolders(input: HoldingsInput): Map<string, LinkHolderType> {
  const byId = new Map<string, HoldingsHolder>()
  for (const holder of input.holders) if (!byId.has(holder.id)) byId.set(holder.id, holder)
  const settled = new Map<string, boolean>()
  const walk = (start: string): boolean => {
    const path: string[] = []
    const seen = new Set<string>()
    let current = start
    let placed: boolean
    for (;;) {
      if (current === input.rootBoundaryId) { placed = true; break }
      const holder = byId.get(current)
      if (!holder || (current !== start && holder.type !== 'BOUNDARY')) { placed = false; break }
      const known = settled.get(current)
      if (known !== undefined) { placed = known; break }
      if (seen.has(current)) { placed = false; break }
      seen.add(current)
      path.push(current)
      if (holder.parentId === '') { placed = true; break }
      current = holder.parentId
    }
    for (const id of path) settled.set(id, placed)
    return placed
  }
  const out = new Map<string, LinkHolderType>()
  for (const [id, holder] of byId) if (walk(id)) out.set(id, holder.type)
  return out
}

export function readHoldings(input: HoldingsInput): HoldingsReading {
  if (!input.complete) return { ready: false }

  const placed = placedHolders(input)
  const itemIds = new Set(input.items.map((item) => item.id))
  const isEnd = (id: string): boolean => {
    const type = placed.get(id)
    return type !== undefined && COMPONENT_TYPES.has(type)
  }

  // The links of placed holders to known items, each pair once.
  const linked = new Set<string>()
  const itemHolders = new Map<string, string[]>()
  for (const { holderId, itemId } of input.links) {
    if (!placed.has(holderId) || !itemIds.has(itemId)) continue
    const key = pairKey(holderId, itemId)
    if (linked.has(key)) continue
    linked.add(key)
    const holders = itemHolders.get(itemId)
    if (holders) holders.push(holderId)
    else itemHolders.set(itemId, [holderId])
  }

  const flows = new Map<string, HoldingsFlow>()
  for (const flow of input.flows) if (!flows.has(flow.id)) flows.set(flow.id, flow)

  const inFlows = new Map<string, Set<string>>()
  const outFlows = new Map<string, Set<string>>()
  const hints = new Map<string, { holderId: string; itemId: string; via: Set<string> }>()
  const keep = input.hintItemFilter
  let flowsWithoutItems = 0

  for (const flow of flows.values()) {
    const ends: [string, HintRole][] = [
      ...[...new Set(flow.targetIds)].filter(isEnd).map((id): [string, HintRole] => [id, 'receives']),
      ...[...new Set(flow.sourceIds)].filter(isEnd).map((id): [string, HintRole] => [id, 'sends']),
    ]
    const items = [...new Set(flow.itemIds)].filter((id) => itemIds.has(id))
    if (ends.length > 0 && items.length === 0) flowsWithoutItems++
    for (const itemId of items) {
      const hinted = keep === undefined || keep(itemId)
      for (const [holderId, role] of ends) {
        const key = pairKey(holderId, itemId)
        if (linked.has(key)) {
          const side = role === 'receives' ? inFlows : outFlows
          const ids = side.get(key) ?? new Set<string>()
          ids.add(flow.id)
          side.set(key, ids)
          continue
        }
        if (!hinted) continue
        const hint = hints.get(key) ?? { holderId, itemId, via: new Set<string>() }
        hint.via.add(JSON.stringify([flow.id, role]))
        hints.set(key, hint)
      }
    }
  }

  const typeRank = (id: string): number => LINK_HOLDER_TYPES.indexOf(placed.get(id) as LinkHolderType)
  const holdersByItem = new Map<string, LinkedHolder[]>()
  for (const itemId of [...itemHolders.keys()].sort(byCode)) {
    const holders = [...(itemHolders.get(itemId) as string[])].sort((a, b) => typeRank(a) - typeRank(b) || byCode(a, b))
    holdersByItem.set(itemId, holders.map((holderId) => {
      const key = pairKey(holderId, itemId)
      return {
        holderId,
        holderType: placed.get(holderId) as LinkHolderType,
        inFlowIds: [...(inFlows.get(key) ?? [])].sort(byCode),
        outFlowIds: [...(outFlows.get(key) ?? [])].sort(byCode),
      }
    }))
  }

  const hintList: HoldingHint[] = [...hints.values()]
    .sort((a, b) => byCode(a.holderId, b.holderId) || byCode(a.itemId, b.itemId))
    .map(({ holderId, itemId, via }) => ({
      holderId,
      holderType: placed.get(holderId) as LinkHolderType,
      itemId,
      via: [...via]
        .map((entry) => {
          const [flowId, role] = JSON.parse(entry) as [string, HintRole]
          return { flowId, role }
        })
        .sort((a, b) => byCode(a.flowId, b.flowId) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)),
    }))

  return { ready: true, holdersByItem, hints: hintList, flowsWithoutItems }
}

/** Sensitivity from high to low; unclassified (none, or a value not listed) sits between internal and public. */
const SENSITIVITY_RANK: ReadonlyMap<string, number> = new Map([
  ['RESTRICTED', 1],
  ['CONFIDENTIAL', 2],
  ['INTERNAL', 3],
  ['PUBLIC', 5],
])
const UNCLASSIFIED_RANK = 4

const classificationRank = (item: HoldingsItem): number => {
  if (item.isCredential || item.regulatoryFlags.length > 0) return 0
  return (item.sensitivity === null ? undefined : SENSITIVITY_RANK.get(item.sensitivity)) ?? UNCLASSIFIED_RANK
}

/**
 * Orders items by how much their holdings matter: a credential or any regulatory flag first, then restricted,
 * confidential, internal, unclassified, public. Equal ranks give 0, so a stable sort keeps the caller's order.
 */
export function compareByClassification(a: HoldingsItem, b: HoldingsItem): number {
  return classificationRank(a) - classificationRank(b)
}
