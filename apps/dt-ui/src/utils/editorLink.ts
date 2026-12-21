import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
import { linkHolderTypeOf } from '@dethernety/dt-core/link-fields'
import { plainPath } from '@/router/returnPath'

/** The settings window's tabs, by their own `v-tab` values. */
export const SETTINGS_TABS = ['general', 'zoning', 'attributes', 'data', 'controls', 'exposures'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

const isNode = (item: Node | Edge | null | undefined): item is Node =>
  item !== null && typeof item === 'object' && 'type' in item && 'position' in item

/**
 * Whether the settings window shows `tab` for `item`. Only Zoning is conditional: it shows for a boundary that is not
 * the model's default (root) boundary.
 */
export function isSettingsTabShown(tab: SettingsTab, item: Node | Edge | null | undefined, defaultBoundaryId?: string): boolean {
  if (tab !== 'zoning') return true
  return isNode(item) && item.type === 'BOUNDARY' && item.id !== defaultBoundaryId
}

export interface EditorLinkTarget {
  item: Node | Edge
  /** A canvas node, a data flow (an edge), or the default boundary (not on the canvas). */
  kind: 'node' | 'edge' | 'default-boundary'
  /** The canvas nodes to frame: the node itself, or a flow's two endpoints; none for the default boundary. */
  focusNodeIds: string[]
  /** The settings tab to open on, when the link names one this element shows. */
  tab: SettingsTab | null
}

/** A query value that is one non-empty string; a repeated parameter (an array) or anything else is not. */
const single = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)

/**
 * What a `/dataflow?id=<model>&element=<id>&tab=<name>` link asks for, resolved against the loaded model only: an id
 * that is not one of its components, boundaries or data flows (another model's, a data item's, a deleted one) resolves
 * to nothing. Values are only compared, never used as keys or interpolated anywhere. A tab outside SETTINGS_TABS, or
 * one this element does not show, is dropped: the link then only selects.
 */
export function resolveEditorLink(
  query: { element?: unknown, tab?: unknown },
  model: { nodes: Node[], edges: Edge[], defaultBoundary: Node | null, defaultBoundaryId?: string },
): EditorLinkTarget | null {
  const element = single(query.element)
  if (!element) return null

  let target: Omit<EditorLinkTarget, 'tab'> | null = null
  const node = model.nodes.find(n => n.id === element)
  if (node) {
    target = { item: node, kind: 'node', focusNodeIds: [node.id] }
  } else {
    const edge = model.edges.find(e => e.id === element)
    if (edge) {
      target = { item: edge, kind: 'edge', focusNodeIds: [edge.source, edge.target] }
    } else if (
      model.defaultBoundaryId
      && model.defaultBoundaryId === element
      && model.defaultBoundary?.id === element
    ) {
      // Matched through the loaded model's own id: the store keeps the last root boundary object after a failed load.
      target = { item: model.defaultBoundary, kind: 'default-boundary', focusNodeIds: [] }
    }
  }
  if (!target) return null

  const requested = single(query.tab)
  const tab = requested && (SETTINGS_TABS as readonly string[]).includes(requested)
    && isSettingsTabShown(requested as SettingsTab, target.item, model.defaultBoundaryId)
    ? requested as SettingsTab
    : null
  return { ...target, tab }
}

/** A holding to open, and the question on it, when a finding names one. */
export interface HoldingTarget {
  itemId: string
  holderId: string
  key?: string
}

/**
 * A data item of the loaded model that `element=<id>` names. A data item is no canvas element, so resolveEditorLink
 * finds nothing for it; this tells such a link apart from one to an element the model does not have, and the editor
 * opens the item's dialog. The name is the model's own, never the link's text. `tab` is `exposures` when the link asks
 * for that tab, the one of the settings window's tab names the item's dialog is asked for; any other is the dialog's
 * default. Null for anything else.
 */
export function resolveLinkedDataItem(
  query: { element?: unknown, tab?: unknown },
  dataItems: readonly { id?: unknown, name?: unknown }[] | null | undefined,
): { id: string, name: string | null, tab: 'exposures' | null } | null {
  const element = single(query.element)
  if (!element || !Array.isArray(dataItems)) return null
  const item = dataItems.find(entry => entry?.id === element)
  if (!item) return null
  return {
    id: element,
    name: typeof item.name === 'string' && item.name.trim() !== '' ? item.name : null,
    tab: single(query.tab) === 'exposures' ? 'exposures' : null,
  }
}

/** The expanded view's one filter a link may ask for. */
export type LinkFilter = 'not-recorded'
/** The Data holdings view: grouped by holder or by data item. */
export type LinkGroup = 'holder' | 'item'

/**
 * How the Data holdings view shows its holdings: the search, the chips, the holder types, the value filters and the
 * grouping, and the holder (and item) whose name was followed. A link fills only `notRecorded` and `group`; a return
 * from a holder's Data tab fills it all, and the view opens that holder's group and focuses its name.
 */
export interface HoldingsView {
  search?: string
  notRecorded?: boolean
  /** The second Not recorded chip: the holdings not recorded where a value is optional. */
  notRecordedOptional?: boolean
  disagree?: boolean
  types?: string[]
  values?: Record<string, string>
  group?: LinkGroup
  /** The item classification filters: a sensitivity (or 'UNCLASSIFIED'), and credentials only. */
  sensitivity?: string
  credentials?: boolean
  holderId?: string
  itemId?: string
}

/** A way back to the module view a link came from: the route to go to, its path (for history), and its title. */
export interface BackLink {
  to: { name: string, query: Record<string, string | null | (string | null)[]> }
  path: string
  title: string
}

/** What a link asks of a holder's Data tab, and of the expanded view on top of it. */
export interface DataLink {
  /** The holder: the id of the element the link resolved to, never the query's own string. */
  holderId: string
  filter?: 'own'
  /** The item the Data tab lands on: one the holder holds. */
  itemId?: string
  /** The item the expanded view opens on: one the holder holds. */
  linkItem?: string
  linkFilter?: LinkFilter
  /** The link named an item the holder does not hold. */
  missingItem: boolean
}

/** What the editor hands the settings window for a holder's Data tab: the link's ask, and the way back for its view. */
export type DataLinkRequest = DataLink & { back?: BackLink }

/**
 * Where focus goes once the way back is dismissed, in this order, among the ones shown: the Data tab, the settings
 * window's card, the rail's model settings button (there only with a model), and the editor itself, which is always
 * there. Each component's own spec checks that its element carries its name here.
 */
export const BACK_FOCUS = Object.freeze({
  dataTabClass: 'data-tab',
  settingsClass: 'settings-window-card',
  modelSettingsLabel: 'Open model settings',
  /** The rail's Data holdings button: focus goes back to it once that dialog closes. */
  holdingsLabel: 'Open Data holdings',
  canvasClass: 'data-flow-root',
})

/** A value from a fixed set, or nothing. */
const oneOf = <T extends string>(value: unknown, set: readonly T[]): T | undefined => {
  const text = single(value)
  return text !== null && (set as readonly string[]).includes(text) ? text as T : undefined
}

/**
 * What a link asks of the Data tab of the holder it resolved to: `dataFilter=own`, `dataItem=<id>` (its page) and,
 * with `tab=data`, `linkItem=<id>` (the expanded view on it) and `linkFilter=not-recorded`. An item counts only when
 * the holder holds it; any other id is only reported as missing, never kept. Null for a data flow, an element of no
 * holder type, or a link with none of these.
 */
export function resolveDataLink(
  query: { dataFilter?: unknown, dataItem?: unknown, linkItem?: unknown, linkFilter?: unknown },
  target: EditorLinkTarget,
): DataLink | null {
  if (target.kind === 'edge' || !isNode(target.item)) return null
  const type = typeof target.item.type === 'string' ? target.item.type : null
  if (linkHolderTypeOf({ isBoundaryNode: type === 'BOUNDARY', componentType: type }) === null) return null
  const held: unknown[] = Array.isArray(target.item.data?.dataItems) ? target.item.data.dataItems : []
  const holds = (id: string | null): id is string => id !== null && held.some(entry => entry === id)
  const onDataTab = target.tab === 'data'

  const filter = oneOf(query.dataFilter, ['own'] as const)
  const askedItem = single(query.dataItem)
  const askedLinkItem = onDataTab ? single(query.linkItem) : null
  const linkFilter = onDataTab ? oneOf(query.linkFilter, ['not-recorded'] as const) : undefined
  const missingItem = (askedItem !== null && !holds(askedItem)) || (askedLinkItem !== null && !holds(askedLinkItem)) ||
    (query.dataItem !== undefined && askedItem === null) || (onDataTab && query.linkItem !== undefined && askedLinkItem === null)
  const linkItem = holds(askedLinkItem) ? askedLinkItem : undefined
  const itemId = holds(askedItem) ? askedItem : linkItem
  if (!filter && !itemId && !linkItem && !linkFilter && !missingItem) return null
  return { holderId: target.item.id, filter, itemId, linkItem, linkFilter, missingItem }
}

/** What `view=links` asks of the Data holdings view, with no element: its filter and grouping. Null otherwise. */
export function resolveHoldingsLink(
  query: { element?: unknown, view?: unknown, linkFilter?: unknown, group?: unknown },
): { filter?: LinkFilter, group?: LinkGroup } | null {
  if (query.element !== undefined || single(query.view) !== 'links') return null
  return { filter: oneOf(query.linkFilter, ['not-recorded'] as const), group: oneOf(query.group, ['holder', 'item'] as const) }
}

/**
 * What `view=item&dataItem=<id>` asks for, with no element: a data item's dialog. The id counts only when it is one
 * non-empty string and the loaded model has that item; any other ask is an item link whose item is missing (`item`
 * null). Null for anything that is not an item link. The answer is the model's own item: the query's id is only
 * compared, never kept.
 */
export function resolveItemLink<T extends { id: string }>(
  query: { element?: unknown, view?: unknown, dataItem?: unknown },
  dataItems: readonly T[],
): { item: T | null } | null {
  if (query.element !== undefined || single(query.view) !== 'item') return null
  const asked = single(query.dataItem)
  return { item: (asked === null ? undefined : dataItems.find(dataItem => dataItem.id === asked)) ?? null }
}

/** The pages a way back may lead to, by route name, with the title Back shows. */
const BACK_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  analysisresults: 'Analysis Results',
  modules: 'Modules',
})

type Resolve = (to: any) => { name?: unknown, query: Record<string, any>, fullPath: string }

/**
 * A `back=<path>` a link may carry: a plain router-relative path that the router resolves to an analysis result or
 * the modules page, and nothing else (no other origin, no other page, not the editor). The way back is the route the
 * router found, without the hash; its title comes from this list, never from the link.
 */
export function resolveBackLink(value: unknown, resolve: Resolve): BackLink | null {
  if (!plainPath(value)) return null
  try {
    // Only a route of an allow-listed name passes, so an unmatched path or a catch-all never does.
    const route = resolve(value)
    const name = typeof route.name === 'string' ? route.name : null
    if (name === null || !Object.prototype.hasOwnProperty.call(BACK_ROUTES, name)) return null
    const to = { name, query: { ...route.query } }
    return { to, path: resolve(to).fullPath, title: BACK_ROUTES[name] }
  } catch {
    return null
  }
}

/** A module's `back` as a location keeps it: only when the editor would take it as a way back. */
const allowedBack = (back: unknown, resolve: Resolve): string | undefined =>
  resolveBackLink(back, resolve) ? back as string : undefined

/** What a module asks for: a holder's link values (on an item), or the model's, and the way back to its view. */
export interface LinkValuesLinkOptions {
  modelId: string
  holderId?: string
  dataItemId?: string
  filter?: LinkFilter
  group?: LinkGroup
  back?: string
}

/**
 * A module's link onto link values, as a route location: a holder's Data tab with its own items (and, for an item,
 * its page with the expanded view on it), or, with no holder, the Data holdings view with its filter and grouping.
 * A field that is not a plain choice is left out, and so is a way back the editor would not take. The editor checks it
 * all again.
 */
export function linkValuesLocation(
  options: LinkValuesLinkOptions,
  resolve: Resolve,
): { path: '/dataflow', query: Record<string, string> } | null {
  const modelId = single(options?.modelId)
  if (!modelId) return null
  const holderId = single(options.holderId)
  const dataItemId = single(options.dataItemId)
  const filter = oneOf(options.filter, ['not-recorded'] as const)
  const back = allowedBack(options.back, resolve)
  const query: Record<string, string> = { id: modelId }
  if (holderId) {
    Object.assign(query, { element: holderId, tab: 'data', dataFilter: 'own' })
    if (dataItemId) Object.assign(query, { dataItem: dataItemId, linkItem: dataItemId })
    // A filter could hide the very item the link lands on.
    else if (filter) query.linkFilter = filter
  } else {
    query.view = 'links'
    if (filter) query.linkFilter = filter
    const group = oneOf(options.group, ['holder', 'item'] as const)
    if (group) query.group = group
  }
  if (back) query.back = back
  return { path: '/dataflow', query }
}

/** What a module asks for: a data item's dialog in its model, and the way back to its view. */
export interface DataItemLinkOptions {
  modelId: string
  dataItemId: string
  back?: string
}

/**
 * A module's link onto a data item's dialog, as a route location: the model in the editor, with the item's Data
 * dialog open on it (on General, where its secrecy is recorded). It carries ids only, and a way back the editor would
 * take; null without a model or an item. The editor checks it all again.
 */
export function dataItemLocation(
  options: DataItemLinkOptions,
  resolve: Resolve,
): { path: '/dataflow', query: Record<string, string> } | null {
  const modelId = single(options?.modelId)
  const dataItemId = single(options?.dataItemId)
  if (!modelId || !dataItemId) return null
  const query: Record<string, string> = { id: modelId, view: 'item', dataItem: dataItemId }
  const back = allowedBack(options.back, resolve)
  if (back) query.back = back
  return { path: '/dataflow', query }
}
