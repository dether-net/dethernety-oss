<script setup lang="ts">
  // Every holding of the model in one table: grouped by holder or by data item, filtered, counted, and opened one at a
  // time in the shared detail pane. The edits belong to the Data holdings dialog, which saves them through its review
  // list; this view shows them and hands each change back. Only rendering waits for a read: its own state outlives it.
  import { computed, nextTick, ref, useId, watch } from 'vue'
  import type { CanvasNode as Node } from '@/utils/canvasModel'
  import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
  import { codePoints, linkValueAbsent, linkValueIncomplete, normalizeLinkText } from '@dethernety/dt-core/link-fields'
  import {
    bulkFollowUps, bulkReasonField, clearedAnswers, editsEqual, linkTextCode, NOT_RECORDED, planBulkEdit, sameLinkValue,
  } from '@/utils/linkEdits'
  import { useFlowStore } from '@/stores/flowStore'
  import {
    holderTypeOf, linkReadText, pairKey, titleOf, useLinkValuesStore, type ItemEdits, type LinkColumn,
    type Scalar,
  } from '@/stores/linkValuesStore'
  import type { useLinkEdits } from '@/composables/useLinkEdits'
  import type { useItemFieldEdits } from '@/composables/useItemFieldEdits'
  import { choicesOf, fieldText, fieldTitle } from '@/utils/itemFields'
  import { fieldChoices } from '@/utils/linkLabels'
  import { FOCUSABLE_FIELD } from '@/utils/focusable'
  import type { HoldingsView } from '@/utils/editorLink'
  import { nodeTypes } from '@/utils/dataFlowUtils'
  import LinkValueCell from '@/components/DataFlow/SettingsTabs/LinkValueCell.vue'
  import LinkValueDetail from '@/components/DataFlow/LinkValueDetail.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import LinkHintsTable, { type HintGroup, type HintListRow } from '@/components/DataFlow/LinkHintsTable.vue'
  import { LINK_HOLDER_TYPES } from '@dethernety/dt-core/link-fields'
  import type { HintRow } from '@/stores/linkValuesStore'

  type GroupBy = 'holder' | 'item'
  type HolderType = 'STORE' | 'BOUNDARY' | 'PROCESS' | 'EXTERNAL_ENTITY'
  type View = 'linked' | 'hints'

  interface Props {
    linkEdits: ReturnType<typeof useLinkEdits>
    /** A data item's own fields, edited with the holdings when a module asks the holding views to show them. */
    itemEdits: ReturnType<typeof useItemFieldEdits>
    /** Null once the values are read; else what the view says instead of the table. */
    readState: 'loading' | 'error' | null
    /** How to show the links at first: from a link, or as they were before a holder's name was followed. */
    initialView?: HoldingsView
  }
  const props = defineProps<Props>()
  // open-holder: a holder's name was followed, to its Data tab (on the item, when there is one), with the view as it
  // is, so a way back can show the links as they were.
  // edit-item: an item's name, or Edit on the item in the pane; its owner opens the item's Data dialog over the view.
  const emit = defineEmits<{
    save: [],
    cancel: [],
    retry: [],
    'open-holder': [target: { holderId: string, itemId?: string, view: HoldingsView }],
    'edit-item': [itemId: string],
    /** The name of a flow that carries the pane's item, with the view as it is, as for a holder's name. */
    'open-flow': [target: { flowId: string, view: HoldingsView }],
  }>()

  /** Above this many links, groups start collapsed. */
  const COLLAPSE_ABOVE = 50
  const TYPE_ORDER: readonly HolderType[] = LINK_HOLDER_TYPES
  /** Each holder type's icon, on its chip and on its groups. */
  const TYPE_ICON: Record<HolderType, string> = {
    STORE: 'mdi-cylinder',
    BOUNDARY: 'mdi-vector-square',
    PROCESS: 'mdi-cog-outline',
    EXTERNAL_ENTITY: 'mdi-account-box-outline',
  }
  const TYPE_CHIPS: { type: HolderType, label: string }[] = [
    { type: 'STORE', label: 'Stores' },
    { type: 'BOUNDARY', label: 'Boundaries' },
    { type: 'PROCESS', label: 'Processes' },
    { type: 'EXTERNAL_ENTITY', label: 'External entities' },
  ]

  const flowStore = useFlowStore()
  const store = useLinkValuesStore()
  const root = ref<HTMLElement | null>(null)
  const uid = `mlv-${useId()}`
  const edits = props.linkEdits
  const ready = computed(() => props.readState === null)
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

  const columns = computed((): LinkColumn[] => store.columns)

  // The rows, as read: no edit is in them, so typing never rebuilds the table.
  const itemsById = computed(() => new Map(flowStore.dataItems.map((item: { id: string, name?: string }) => [item.id, item])))
  const itemOrder = computed(() => new Map(flowStore.dataItems.map((item: { id: string }, index: number) => [item.id, index])))
  const holderLabel = (holder: Node): string => store.holderName(holder.id, holder.id)
  const zoneOf = (holder: Node): string => store.zoneOf(holder)
  /** Whether a module records values on the holdings: the controls that set, count or save them show only then. */
  const recordsValues = computed(() => store.recordsValues)
  const classOf = (itemId: string) => store.classificationOf(itemId)
  /** "2 in · 1 out": the flows carrying the item into and out of the holder; empty when there are none. */
  const flowsText = (row: { holderId: string, itemId: string }): string => {
    const flows = store.flowsOfLink(row.holderId, row.itemId)
    return [flows.in.length > 0 ? `${flows.in.length} in` : '', flows.out.length > 0 ? `${flows.out.length} out` : '']
      .filter(Boolean).join(' · ')
  }

  interface Row {
    key: string
    holder: Node
    holderId: string
    itemId: string
    holderName: string
    itemName: string
    holderType: HolderType
    saved: Record<string, unknown>
  }

  const rows = computed((): Row[] => store.links()
    .map(({ holder, itemId }) => {
      const saved = store.linkValue(holder.id, itemId)?.values ?? {}
      return {
        key: pairKey(holder.id, itemId),
        holder,
        holderId: holder.id,
        itemId,
        holderName: holderLabel(holder),
        itemName: (itemsById.value.get(itemId) as { name?: string } | undefined)?.name || itemId,
        holderType: holderTypeOf(holder) as HolderType,
        saved,
      }
    })
    .sort((a, b) =>
      TYPE_ORDER.indexOf(a.holderType) - TYPE_ORDER.indexOf(b.holderType) ||
      a.holderName.localeCompare(b.holderName) ||
      a.holderId.localeCompare(b.holderId) ||
      (itemOrder.value.get(a.itemId) ?? 0) - (itemOrder.value.get(b.itemId) ?? 0)))

  /** What a cell shows: the link as read, with its edits over it, and only the answers that count. */
  const shownOf = (row: Row): Record<string, unknown> =>
    store.counting({ ...row.saved, ...edits.editsOf(row.holderId, row.itemId).values })

  // The holdings not recorded, as gaps or as optional, read as the cells show them (the edits over the values), and
  // those whose edges disagree: by holder.
  const readSets = computed(() => {
    const gaps = new Set<string>()
    const unrecorded = new Set<string>()
    const disagreeing = new Set<string>()
    const byHolder = new Map<string, { holder: Node, items: string[] }>()
    for (const row of rows.value) {
      const entry = byHolder.get(row.holderId) ?? { holder: row.holder, items: [] }
      entry.items.push(row.itemId)
      byHolder.set(row.holderId, entry)
    }
    for (const { holder, items } of byHolder.values()) {
      for (const itemId of store.conflictedItemIds(holder.id, items)) disagreeing.add(pairKey(holder.id, itemId))
      const pending = (itemId: string) => edits.editsOf(holder.id, itemId).values
      for (const itemId of store.gapItemIds(holder, items, pending)) gaps.add(pairKey(holder.id, itemId))
      for (const itemId of store.unrecordedItemIds(holder, items, pending)) unrecorded.add(pairKey(holder.id, itemId))
    }
    return { gaps, unrecorded, disagreeing }
  })
  const gap = (row: Row) => readSets.value.gaps.has(row.key)
  const unrecorded = (row: Row) => readSets.value.unrecorded.has(row.key)
  const disagreeing = (row: Row) => readSets.value.disagreeing.has(row.key)
  // Every gap is also unrecorded, so the optional ones are the rest: the two never overlap.
  const optional = (row: Row) => unrecorded(row) && !gap(row)
  // Marks in the expanded view's words, read as part of a row's name. A disagreeing value and a refused save also show
  // as small marks by it; the rest show in the row (its bar) and its cells.
  const marksOf = (row: Row): { kind: string, text: string }[] => [
    edits.changed(row.holderId, row.itemId) ? { kind: 'dirty', text: 'Unsaved changes' } : null,
    edits.notSaved(row.holderId, row.itemId) ? { kind: 'notsaved', text: 'Not saved' } : null,
    disagreeing(row) ? { kind: 'disagree', text: 'Values disagree' } : null,
    gap(row) ? { kind: 'ring', text: 'Not recorded' } : unrecorded(row) ? { kind: 'unrecorded', text: 'Not recorded, optional' } : null,
  ].filter((mark): mark is { kind: string, text: string } => mark !== null)

  // Filters. The list is taken when a filter is chosen and when a read makes the values ready, never on an edit or a
  // save, so a row a person fixes stays in view until they choose a filter again.
  const search = ref('')
  const onlyNotRecorded = ref(false)
  const onlyOptional = ref(false)
  const onlyDisagree = ref(false)
  const onlyNotSaved = ref(false)
  const types = ref(new Set<HolderType>())
  const valueFilters = ref<Record<string, string>>({})
  // By the item's classification: its sensitivity (Unclassified for none, or a value not listed), and credentials only.
  const SENSITIVITY_OPTIONS = [
    { value: '', title: 'Any sensitivity' },
    { value: 'RESTRICTED', title: 'Restricted' },
    { value: 'CONFIDENTIAL', title: 'Confidential' },
    { value: 'INTERNAL', title: 'Internal' },
    { value: 'PUBLIC', title: 'Public' },
    { value: 'UNCLASSIFIED', title: 'Unclassified' },
  ]
  const LISTED_SENSITIVITY = new Set(['RESTRICTED', 'CONFIDENTIAL', 'INTERNAL', 'PUBLIC'])
  const sensitivity = ref('')
  const onlyCredentials = ref(false)
  /** The filters every view shares: the search (names and regulatory flags), holder type and classification. */
  const matchesShared = (itemId: string, itemName: string, holderName: string, holderType: HolderType): boolean => {
    const text = search.value.trim().toLowerCase()
    const cls = classOf(itemId)
    if (text && !itemName.toLowerCase().includes(text) && !holderName.toLowerCase().includes(text) &&
      !cls.regulatoryFlags.some(flag => flag.toLowerCase().includes(text))) return false
    if (types.value.size > 0 && !types.value.has(holderType)) return false
    if (onlyCredentials.value && !cls.isCredential) return false
    if (sensitivity.value === 'UNCLASSIFIED') return cls.sensitivity === null || !LISTED_SENSITIVITY.has(cls.sensitivity)
    return sensitivity.value === '' || cls.sensitivity === sensitivity.value
  }

  const incompleteEntries = (contribution: LinkAttributeContribution, key: string) =>
    (contribution.incompleteWhen ?? []).map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.key === key)
  const valueOptions = (column: LinkColumn) => {
    const labels = column.contribution.shortLabels?.[column.key] ?? {}
    return [
      { value: '', title: 'Any value' },
      ...Object.entries(labels).map(([value, title]) => ({ value, title })),
      // One value that is always incomplete filters the same rows as the value itself, listed above.
      ...incompleteEntries(column.contribution, column.key).filter(({ entry }) =>
        entry.missing !== undefined || entry.equals.length !== 1 || !(entry.equals[0] in labels)).map(({ entry, index }) => ({
        value: `incomplete:${index}`,
        title: `${entry.equals.map(v => labels[v] ?? v).join(' or ')}: ${entry.note}`,
      })),
      // Not "Not recorded": the chip's Not recorded means the gaps.
      { value: '__none', title: 'Nothing recorded' },
    ]
  }
  // Every value filter reads what the cell shows, as the chip and the footer count.
  const matchesValue = (row: Row, column: LinkColumn, filter: string): boolean => {
    if (filter === '') return true
    const shown = shownOf(row)
    if (filter === '__none') return linkValueAbsent(shown[column.key])
    if (filter.startsWith('incomplete:')) {
      const entry = column.contribution.incompleteWhen?.[Number(filter.slice('incomplete:'.length))]
      return !!entry && linkValueIncomplete(shown, { ...column.contribution, incompleteWhen: [entry] }).length > 0
    }
    return shown[column.key] === filter
  }

  const filtersActive = computed(() => search.value.trim() !== '' || onlyNotRecorded.value || onlyOptional.value || onlyDisagree.value ||
    onlyNotSaved.value || types.value.size > 0 || Object.values(valueFilters.value).some(v => v !== '') ||
    sensitivity.value !== '' || onlyCredentials.value)
  const matches = (row: Row): boolean => {
    if (!matchesShared(row.itemId, row.itemName, row.holderName, row.holderType)) return false
    // The two Not recorded chips list either kind: their sets never overlap.
    if ((onlyNotRecorded.value || onlyOptional.value) &&
      !((onlyNotRecorded.value && gap(row)) || (onlyOptional.value && optional(row)))) return false
    if (onlyDisagree.value && !disagreeing(row)) return false
    if (onlyNotSaved.value && !edits.notSaved(row.holderId, row.itemId)) return false
    return columns.value.every(column => matchesValue(row, column, valueFilters.value[column.key] ?? ''))
  }

  // A line of the view's own in the status line, until the next edit or filter.
  const notice = ref('')
  const taken = ref(new Set<string>())
  /** The Not linked view's hints this view linked since its list was taken: they stay in view, marked Linked. */
  const justLinked = ref(new Map<string, HintRow>())
  const takeList = () => {
    notice.value = ''
    // A hint linked since the list was last taken stays, marked, only until the list is taken again.
    justLinked.value = new Map()
    taken.value = new Set(rows.value.filter(matches).map(row => row.key))
    // A filter opens the groups it finds something in.
    if (filtersActive.value) {
      const open = new Set(rows.value.filter(row => taken.value.has(row.key)).map(groupKeyOf))
      collapsed.value = new Set([...collapsed.value].filter(key => !open.has(key)))
    }
  }
  const listed = computed(() => (filtersActive.value ? rows.value.filter(row => taken.value.has(row.key)) : rows.value))

  // The gaps: what the chip lists, and what the footer calls not recorded.
  const notRecordedCount = computed(() => readSets.value.gaps.size)
  // The optional ones not recorded: what the second chip lists, read as the cells show them, as the first chip's are.
  const optionalCount = computed(() => rows.value.filter(optional).length)
  const disagreeCount = computed(() => readSets.value.disagreeing.size)
  const notSavedCount = computed(() => rows.value.filter(row => edits.notSaved(row.holderId, row.itemId)).length)

  const toggleType = (type: HolderType) => {
    const next = new Set(types.value)
    if (next.has(type)) next.delete(type)
    else next.add(type)
    types.value = next
    takeList()
  }
  const setValueFilter = (key: string, value: string) => {
    valueFilters.value = { ...valueFilters.value, [key]: value }
    takeList()
  }
  // The main search, by its own class: the bulk reason field is styled as a search too.
  const focusSearch = async () => {
    await nextTick()
    root.value?.querySelector<HTMLElement>('.mlv-find')?.focus()
  }
  // Clear filters and an emptied Not saved chip take themselves away: focus goes to the search.
  const clearFilters = () => {
    search.value = ''
    onlyNotRecorded.value = false
    onlyOptional.value = false
    onlyDisagree.value = false
    onlyNotSaved.value = false
    types.value = new Set()
    valueFilters.value = {}
    sensitivity.value = ''
    onlyCredentials.value = false
    takeList()
    void focusSearch()
  }
  const setSensitivity = (value: string) => {
    sensitivity.value = value
    takeList()
  }
  const toggleCredentials = () => {
    onlyCredentials.value = !onlyCredentials.value
    takeList()
  }
  const toggleNotSaved = () => {
    onlyNotSaved.value = !onlyNotSaved.value
    takeList()
    if (!onlyNotSaved.value && notSavedCount.value === 0) void focusSearch()
  }
  // Not recorded, optional at zero is shown only while pressed: unpressed, it goes, and focus goes to the search.
  const toggleOptional = () => {
    onlyOptional.value = !onlyOptional.value
    takeList()
    if (!onlyOptional.value && optionalCount.value === 0) void focusSearch()
  }
  // Values disagree at zero is shown only while pressed: unpressed, it goes, and focus goes to the search.
  const toggleDisagree = () => {
    onlyDisagree.value = !onlyDisagree.value
    takeList()
    if (!onlyDisagree.value && disagreeCount.value === 0) void focusSearch()
  }

  // Grouping.
  const GROUP_OPTIONS = [
    { value: 'holder', title: 'Holder', class: 'mlv-group-by mlv-group-by-holder' },
    { value: 'item', title: 'Data item', class: 'mlv-group-by mlv-group-by-item' },
  ]
  const groupBy = ref<GroupBy>('holder')
  const groupKeyOf = (row: Row) => (groupBy.value === 'holder' ? `h:${row.holderId}` : `i:${row.itemId}`)
  const collapsed = ref(new Set<string>())
  const allGroupKeys = () => [...new Set(rows.value.map(groupKeyOf))]
  const collapseAll = () => { collapsed.value = new Set(allGroupKeys()) }
  const expandAll = () => { collapsed.value = new Set() }
  const toggleGroup = (key: string) => {
    const next = new Set(collapsed.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    collapsed.value = next
  }
  const setGroupBy = (next: GroupBy) => {
    if (next === groupBy.value) return
    groupBy.value = next
    collapsed.value = rows.value.length > COLLAPSE_ABOVE ? new Set(allGroupKeys()) : new Set()
    if (filtersActive.value) takeList()
  }

  // The view it opens with: set before the first read is ready, so that read takes the list and collapses the groups
  // with it.
  const KNOWN_TYPES = new Set<string>(TYPE_ORDER)
  if (props.initialView) {
    const view = props.initialView
    search.value = typeof view.search === 'string' ? view.search : ''
    onlyNotRecorded.value = view.notRecorded === true
    onlyOptional.value = view.notRecordedOptional === true
    onlyDisagree.value = view.disagree === true
    types.value = new Set((view.types ?? []).filter((type): type is HolderType => KNOWN_TYPES.has(type)))
    valueFilters.value = { ...(view.values ?? {}) }
    groupBy.value = view.group === 'item' ? 'item' : 'holder'
    sensitivity.value = typeof view.sensitivity === 'string' ? view.sensitivity : ''
    onlyCredentials.value = view.credentials === true
  }
  // A holder's name: its Data tab, on the item when there is one. The dialog asks first while edits are unsaved. The
  // view goes with it as it is now, with the holder (and item) followed, for a way back to it.
  const holderHintId = `${uid}-holder-hint`
  const paneHolderHintId = `${uid}-pane-holder-hint`
  const itemHintId = `${uid}-item-hint`
  const viewOn = (holderId: string, itemId?: string): HoldingsView => ({
    search: search.value,
    notRecorded: onlyNotRecorded.value,
    notRecordedOptional: onlyOptional.value,
    disagree: onlyDisagree.value,
    types: [...types.value],
    values: { ...valueFilters.value },
    group: groupBy.value,
    sensitivity: sensitivity.value,
    credentials: onlyCredentials.value,
    holderId,
    itemId,
  })
  const openHolder = (holderId: string, itemId?: string) => emit('open-holder', { holderId, itemId, view: viewOn(holderId, itemId) })

  interface Group { key: string, name: string, icon: string | null, detail: string, count: string, rows: Row[] }
  const groups = computed((): Group[] => {
    // Counted in one pass: every row per group, and the listed rows in it.
    const totals = new Map<string, number>()
    for (const row of rows.value) totals.set(groupKeyOf(row), (totals.get(groupKeyOf(row)) ?? 0) + 1)
    const byKey = new Map<string, Row[]>()
    for (const row of listed.value) {
      const key = groupKeyOf(row)
      const members = byKey.get(key)
      if (members) members.push(row)
      else byKey.set(key, [row])
    }
    const keys = [...byKey.keys()]
    if (groupBy.value === 'item') {
      // By classification (a credential or a regulatory flag first, public last), then as the model lists the items.
      keys.sort((a, b) => store.compareItems(a.slice(2), b.slice(2)) ||
        (itemOrder.value.get(a.slice(2)) ?? 0) - (itemOrder.value.get(b.slice(2)) ?? 0))
    }
    return keys.map(key => {
      const members = byKey.get(key)!
      const first = members[0]
      const total = totals.get(key) ?? members.length
      // As the footer counts: a gap is not recorded; a link not recorded on a holder where that is no gap is optional.
      const gaps = members.filter(gap).length
      const optionals = members.filter(optional).length
      const counted = groupBy.value === 'holder' ? plural(total, 'item') : plural(total, 'holder')
      return {
        key,
        name: groupBy.value === 'holder' ? first.holderName : first.itemName,
        icon: groupBy.value === 'holder' ? TYPE_ICON[first.holderType] ?? null : null,
        detail: groupBy.value === 'holder'
          ? [nodeTypes[first.holder.type ?? '']?.displayName, zoneOf(first.holder)].filter(Boolean).join(' · ')
          : classOf(first.itemId).text,
        count: `${members.length < total ? `${members.length} of ` : ''}${counted}` +
          `${gaps > 0 ? ` · ${gaps} not recorded` : ''}${optionals > 0 ? ` · ${optionals} optional` : ''}`,
        // Within a holder, by classification as the item groups are; the sort is stable, and the rows come in the model's
        // item order, so that order stays within a classification.
        rows: [...members].sort((a, b) => groupBy.value === 'holder' ? store.compareItems(a.itemId, b.itemId) : 0),
      }
    })
  })

  // The detail pane, on one link.
  const paneLink = ref<{ holderId: string, itemId: string, key: string } | null>(null)
  const paneRow = computed((): Row | null => {
    const link = paneLink.value
    if (!link) return null
    const key = pairKey(link.holderId, link.itemId)
    return rows.value.find(row => row.key === key) ?? null
  })
  const paneName = computed(() => (paneRow.value ? `${paneRow.value.itemName} at ${paneRow.value.holderName}` : 'One holding'))
  const paneHolder = computed((): Node | null => paneRow.value?.holder ?? null)
  // The pane follows the table in the page, so focus goes into it, on the field of the cell that opened it.
  const openPane = async (row: Row, key: string) => {
    paneLink.value = { holderId: row.holderId, itemId: row.itemId, key }
    await nextTick()
    const pane = root.value?.querySelector<HTMLElement>('.mlv-pane')
    const field = pane?.querySelector(`[data-field-key="${CSS.escape(key)}"]`)
    const target = field?.querySelector<HTMLElement>(FOCUSABLE_FIELD) ?? pane?.querySelector<HTMLElement>('.mlv-pane-close')
    target?.focus()
  }
  const closePane = async () => {
    const link = paneLink.value
    paneLink.value = null
    await nextTick()
    if (link) cellOf(link.holderId, link.itemId, link.key)?.focus()
  }
  const cellOf = (holderId: string, itemId: string, key?: string): HTMLElement | null => {
    const row = [...(root.value?.querySelectorAll<HTMLElement>('tr.mlv-row') ?? [])]
      .find(el => el.dataset.holder === holderId && el.dataset.item === itemId)
    const cells = [...(row?.querySelectorAll<HTMLElement>('.link-cell--button') ?? [])]
    return cells.find(cell => cell.dataset.key === key) ?? cells[0] ?? null
  }
  const onPaneEdits = (next: ItemEdits) => {
    if (paneLink.value) edits.setEdits(paneLink.value.holderId, paneLink.value.itemId, next)
  }
  const onPaneDiscard = async () => {
    const link = paneLink.value
    if (!link) return
    edits.discard(link.holderId, link.itemId)
    await nextTick()
    cellOf(link.holderId, link.itemId)?.focus()
  }
  // Whether the pane shows: its link, and that link still listed. A holding that leaves the list (an Undo of a Link)
  // takes the pane with it, and the columns the pane narrowed or dropped come back.
  const paneShown = computed(() => paneLink.value !== null && paneHolder.value !== null)
  const showZone = computed(() => groupBy.value === 'item' && !paneShown.value)
  /** Every column of the table: the tick (with a module), the name, the zone, the classification, the fields, a filler. */
  const span = computed(() => (recordsValues.value ? 1 : 0) + 1 + (showZone.value ? 1 : 0) +
    (groupBy.value === 'holder' ? 1 : 0) + columns.value.length + 1)
  const paneFlows = computed(() => (paneLink.value
    ? store.flowsOfLink(paneLink.value.holderId, paneLink.value.itemId)
    : { in: [], out: [] }))
  /** How many components the Not linked view names: the empty state's way to it. */
  const hintHolderCount = computed(() => new Set(store.hintRows.map(hint => hint.holderId)).size)

  // The footer: one sentence, from what the cells show, led by a word that it counts unsaved changes while there are
  // any. Not recorded counts the gaps, as the chip does, and how many of them hold an incomplete value; a holding not
  // recorded where a value is optional is a hint, not counted with them. A part with nothing in it is left out.
  const incompleteGap = (row: Row): boolean => {
    const shown = shownOf(row)
    return store.contributions.some(({ contribution }) =>
      contribution.gapHolderTypes.includes(row.holderType) && linkValueIncomplete(shown, contribution).length > 0)
  }
  const footer = computed(() => {
    const holders = new Set(rows.value.map(row => row.holderId)).size
    const gapRows = rows.value.filter(gap)
    const incomplete = gapRows.filter(incompleteGap).length
    const optionals = optionalCount.value
    const parts = [
      `${rows.value.length} linked`,
      plural(holders, 'holder'),
      recordsValues.value ? `${gapRows.length} not recorded${incomplete > 0 ? ` (${incomplete} incomplete)` : ''}` : null,
      recordsValues.value && optionals > 0 ? `${optionals} optional, not counted` : null,
    ].filter(Boolean)
    return `${edits.dirty.value ? 'Counts include unsaved changes: ' : ''}${parts.join(' · ')}`
  })

  // A read that makes the values ready takes the list again; the first one also collapses a long table. A read that a
  // save of this view started does not: the rows it fixed stay in view.
  let collapsedOnce = false
  watch(ready, isReady => {
    if (!isReady) return
    if (!collapsedOnce) {
      collapsedOnce = true
      if (rows.value.length > COLLAPSE_ABOVE) collapseAll()
      void openFollowed()
    }
    if (edits.saving.value) return
    takeList()
  }, { immediate: true })

  // Back to the view as it was: the group of the holder (or item) whose name was followed is open, and its name has
  // focus, found by comparing the ids the buttons carry.
  async function openFollowed () {
    const holderId = props.initialView?.holderId
    if (!holderId) return
    const itemId = props.initialView?.itemId
    const key = groupBy.value === 'holder' ? `h:${holderId}` : `i:${itemId ?? ''}`
    if (collapsed.value.has(key)) collapsed.value = new Set([...collapsed.value].filter(open => open !== key))
    await nextTick()
    const target = [...(root.value?.querySelectorAll<HTMLElement>('.mlv-holder-link') ?? [])]
      .find(el => el.dataset.holder === holderId && (groupBy.value === 'holder' || el.dataset.item === itemId))
    target?.focus()
  }

  // A data item's own fields, when a module asks the holding views to show them: edited once per item, in a row under
  // the item's group head when grouped by item; elsewhere read-only, with Edit on the item.
  const items = props.itemEdits
  // A failed read leaves it unknown whether a module declares any: the row says so, with Try again, and stays while
  // Try again reads, so its focus has somewhere to go.
  const retrying = ref(false)
  const showItemFields = computed(() =>
    groupBy.value === 'item' && (store.itemFields.length > 0 || store.itemsStatus === 'error' || retrying.value))
  /** Try again: the rows stay while it reads; focus goes back to the row's first field, or its Try again. */
  const retryItems = async (itemId: string) => {
    retrying.value = true
    try {
      await store.refreshItems()
    } finally {
      retrying.value = false
    }
    await nextTick()
    root.value?.querySelector<HTMLElement>(
      `tr.mlv-item-fields[data-item="${CSS.escape(itemId)}"] :is(select, input, .mlv-item-retry)`)?.focus()
  }
  // A number that cannot be read yet shows as nothing, so the text being typed is never written over.
  const numberText = (value: Scalar): string | number =>
    typeof value === 'number' && !Number.isFinite(value) ? '' : (value ?? '') as string | number
  /** An item's fields: editable, read-only (bound twice, or to a removed class), or none until it has a class. */
  const itemState = (itemId: string): 'edit' | 'read' | 'unclassified' => {
    const held = store.itemValuesOf(itemId)
    if (!held) return 'unclassified'
    return held.writable ? 'edit' : 'read'
  }
  const itemFieldValue = (itemId: string, key: string): Scalar => items.valueOf(itemId, key)
  const onItemChoice = (itemId: string, key: string, value: string) => items.set(itemId, key, value === '' ? null : value)
  // A number as typed: empty is Not set and a number is a number. Input the browser cannot read as a number reads as
  // empty, so it is told apart by its validity and kept as a value that fails its check, never taken as Not set.
  const onItemNumber = (itemId: string, key: string, input: HTMLInputElement) => {
    if (input.validity?.badInput) {
      items.set(itemId, key, Number.NaN)
      return
    }
    const trimmed = input.value.trim()
    items.set(itemId, key, trimmed === '' ? null : Number.isFinite(Number(trimmed)) ? Number(trimmed) : trimmed)
  }
  // Each field's own reason, and the item's save error, as the field's description.
  const reasonId = (itemId: string, key: string) => `${uid}-reason-${itemId}-${key}`
  const errorId = (itemId: string) => `${uid}-error-${itemId}`
  const describedBy = (itemId: string, key: string): string | undefined => {
    const ids = [
      items.reasonOf(itemId, key) ? reasonId(itemId, key) : null,
      items.errorOf(itemId) ? errorId(itemId) : null,
    ].filter(Boolean)
    return ids.length > 0 ? ids.join(' ') : undefined
  }
  /** A value the field's choices do not hold (a stored value it no longer offers). */
  const offMenu = (field: Parameters<typeof choicesOf>[0], value: Scalar): boolean =>
    typeof value === 'string' && value !== '' && !choicesOf(field).some(choice => choice.value === value)
  /** An item's own fields, after a save that did not write them: grouped by item, its group open, focus on its first. */
  const goToItemFields = async (itemId: string) => {
    setGroupBy('item')
    const key = `i:${itemId}`
    if (collapsed.value.has(key)) collapsed.value = new Set([...collapsed.value].filter(open => open !== key))
    await nextTick()
    root.value?.querySelector<HTMLElement>(`tr.mlv-item-fields[data-item="${CSS.escape(itemId)}"] :is(select, input)`)?.focus()
  }
  const anyDirty = computed(() => edits.dirty.value || items.dirty.value)
  const anySaving = computed(() => edits.saving.value || items.saving.value)
  const itemsStatus = computed((): string => {
    if (items.saving.value) return 'Saving…'
    if (items.savedLine.value) return items.savedLine.value
    const n = items.changedEntries.value.length
    return n === 0 ? '' : n === 1 ? '1 item has unsaved changes' : `${n} items have unsaved changes`
  })
  const footStatus = computed(() => edits.statusLine.value || itemsStatus.value)
  const footError = computed(() => edits.errorLine.value || items.errorLine.value || '')
  // Why a save is blocked changes as a value is typed: a line of its own, said politely.
  const footBlocked = computed(() => items.blockedReason.value ?? '')

  // The table goes while the values are not read; focus in it would fall to the page. It goes to Try again, else to the
  // status line, and from the status line on to Try again once a read that was loading fails.
  watch(() => props.readState, async state => {
    if (!state) return
    const active = document.activeElement
    const foot = root.value?.querySelector('.mlv-foot')
    const status = root.value?.querySelector('.mlv-status')
    if (!active || !root.value?.contains(active) || (foot?.contains(active) && active !== status)) return
    await nextTick()
    ;(root.value?.querySelector<HTMLElement>('.mlv-retry') ?? root.value?.querySelector<HTMLElement>('.mlv-status'))?.focus()
  })

  const focusStatus = async () => {
    await nextTick()
    root.value?.querySelector<HTMLElement>('.mlv-status')?.focus()
  }
  /** The foot's Save, unless it is disabled: then the status line. */
  const focusSave = async () => {
    await nextTick()
    const save = root.value?.querySelector<HTMLElement>('.mlv-save')
    if (save && !save.hasAttribute('disabled')) save.focus()
    else root.value?.querySelector<HTMLElement>('.mlv-status')?.focus()
  }

  // Revert takes back every edit: with more than one link changed it asks first. The question goes when the edits
  // change or a save starts, so it never shows a count that is no longer true.
  const confirmRevert = ref(false)
  // Bulk set's Undo: the edits and ticks before the last Set, until the next edit, Revert, save or a read that leaves
  // the values not read. The Set writes its own line and Undo after this watch has run for its change.
  const undoSnapshot = ref<{ edits: ReturnType<typeof edits.snapshot>, ticks: Set<string> } | null>(null)
  watch(() => edits.changedEntries.value, () => {
    confirmRevert.value = false
    notice.value = ''
    undoSnapshot.value = null
    // A Link's Undo too: an edit on a linked pair would outlive an Undo that unlinks it.
    linkUndoLabel.value = ''
  })
  watch(() => props.readState, state => { if (state) undoSnapshot.value = null })
  watch(() => edits.saving.value, saving => {
    if (!saving) return
    confirmRevert.value = false
    undoSnapshot.value = null
  })
  // Revert and Cancel put focus where they go themselves; while they do, the watch below leaves it.
  let revertPlacesFocus = false
  const revert = async () => {
    revertPlacesFocus = true
    try {
      if (!confirmRevert.value && edits.changedEntries.value.length + items.changedEntries.value.length > 1) {
        confirmRevert.value = true
        await nextTick()
        root.value?.querySelector<HTMLElement>('.mlv-revert-all')?.focus()
        return
      }
      confirmRevert.value = false
      undoSnapshot.value = null
      edits.clear()
      items.clear()
      await focusStatus()
    } finally {
      revertPlacesFocus = false
    }
  }
  const cancelRevert = async () => {
    revertPlacesFocus = true
    try {
      confirmRevert.value = false
      await nextTick()
      root.value?.querySelector<HTMLElement>('.mlv-revert')?.focus()
    } finally {
      revertPlacesFocus = false
    }
  }
  // The foot shows Revert only while something is unsaved, or its confirm in its place. When either goes away with
  // focus in it any other way (a save, or the confirm dropping), focus goes to the search. Run before the foot is
  // drawn again, while the element going away still holds the focus.
  const footRevert = computed(() => (confirmRevert.value ? 'confirm' : anyDirty.value ? 'revert' : 'none'))
  watch(footRevert, (_shown, was) => {
    if (revertPlacesFocus || was === 'none') return
    const going = root.value?.querySelector<HTMLElement>(was === 'confirm' ? '.mlv-revert-confirm' : '.mlv-revert')
    if (going?.contains(document.activeElement)) void focusSearch()
  }, { flush: 'pre' })
  // A save disables Revert, and a browser may drop the focus of a disabled button to the page: as the save starts with
  // focus on Revert, focus goes to the search.
  watch(() => edits.saving.value, saving => {
    if (!saving) return
    if (root.value?.querySelector<HTMLElement>('.mlv-revert')?.contains(document.activeElement)) void focusSearch()
  }, { flush: 'pre' })

  /** Esc in a search with text clears it there, and goes no further. */
  const onSearchEsc = (event: KeyboardEvent) => {
    if (search.value === '') return
    event.stopPropagation()
    search.value = ''
    takeList()
  }

  /**
   * After a save that did not write everything: the links it marked, beside the other filters, and the first of them.
   * A save that marked none (it timed out, or nothing was sent) leaves the filters, and focus goes to Save.
   */
  const revealNotSaved = async () => {
    if (notSavedCount.value === 0) {
      // Every link was written: an item that was not goes to its fields, grouped by item.
      const failed = items.changedEntries.value.find(entry => items.errorOf(entry.itemId))
      if (failed) {
        await goToItemFields(failed.itemId)
        return
      }
      await focusSave()
      return
    }
    onlyNotSaved.value = true
    takeList()
    await nextTick()
    const first = listed.value.find(row => edits.notSaved(row.holderId, row.itemId))
    if (first) {
      cellOf(first.holderId, first.itemId)?.focus()
      return
    }
    // The person's other filters hide every one: they stay, and the status line says so.
    const n = notSavedCount.value
    notice.value = `${n} not-saved ${n === 1 ? 'holding is' : 'holdings are'} hidden by other filters`
    await focusStatus()
  }
  // Ticks, by link, for bulk set. They outlive filters and collapsed groups; a read that drops a link drops its tick.
  const ticks = ref(new Set<string>())
  watch(rows, list => {
    const keys = new Set(list.map(row => row.key))
    if ([...ticks.value].some(key => !keys.has(key))) ticks.value = new Set([...ticks.value].filter(key => keys.has(key)))
  })
  const ticked = (row: Row) => ticks.value.has(row.key)
  const setTicks = (members: Row[], on: boolean) => {
    const next = new Set(ticks.value)
    for (const row of members) {
      if (on) next.add(row.key)
      else next.delete(row.key)
    }
    ticks.value = next
  }
  /**
   * A row ticked by its own box: the bar for ticked holdings takes its height from the list, so the row after it is
   * brought back into view, for the next tick; the row itself when it is the last.
   */
  const tickRow = async (row: Row, on: boolean) => {
    setTicks([row], on)
    if (!on) return
    await nextTick()
    // In the table's order, so the row after a group's last is the next group's first.
    const all = [...(root.value?.querySelectorAll<HTMLElement>('tr.mlv-row') ?? [])]
    const at = all.findIndex(tr => tr.dataset.holder === row.holderId && tr.dataset.item === row.itemId)
    if (at === -1) return
    ;(all[at + 1] ?? all[at]).scrollIntoView({ block: 'nearest' })
  }
  const tickLabel = (row: Row) => {
    const marks = marksOf(row).map(mark => mark.text)
    return `Tick ${row.itemName} at ${row.holderName}${marks.length > 0 ? `: ${marks.join(', ')}` : ''}`
  }
  const groupTickState = (group: Group) => {
    const n = group.rows.filter(ticked).length
    return { checked: n > 0 && n === group.rows.length, indeterminate: n > 0 && n < group.rows.length }
  }
  const tickAll = () => setTicks(listed.value, true)
  const tickedRows = computed(() => rows.value.filter(ticked))
  const bulkCount = computed(() => {
    const shown = new Set(listed.value.map(row => row.key))
    const hidden = tickedRows.value.filter(row => !shown.has(row.key)).length
    const inCollapsed = tickedRows.value.filter(row => shown.has(row.key) && collapsed.value.has(groupKeyOf(row))).length
    const parts = [
      inCollapsed > 0 ? `${inCollapsed} in collapsed groups` : null,
      hidden > 0 ? `${hidden} hidden by filters` : null,
    ].filter(Boolean)
    return `${tickedRows.value.length} ticked${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`
  })

  // The bar: a field, a value, for a value that asks follow-ups a value for each, or none to leave it as it is, and for
  // a value that shows a text field with templates, an optional reason.
  const contributionList = computed(() => store.contributions.map(({ contribution }) => contribution))
  const bulkField = ref('')
  const bulkValue = ref('')
  const bulkReason = ref('')
  const bulkColumn = computed((): LinkColumn | undefined =>
    columns.value.find(column => column.key === bulkField.value) ?? columns.value[0])
  // The field select always names the field the bar writes: the first column, until another is chosen or goes.
  watch(columns, list => {
    if (!list.some(column => column.key === bulkField.value)) bulkField.value = list[0]?.key ?? ''
  }, { immediate: true })
  const bulkFollowUp = ref<Record<string, string>>({})
  const clearBulk = () => {
    bulkValue.value = ''
    bulkReason.value = ''
    bulkFollowUp.value = {}
  }
  watch(bulkField, clearBulk)
  const bulkOptions = computed(() => {
    const column = bulkColumn.value
    if (!column) return []
    return [
      { value: '', title: 'Choose a value' }, { value: NOT_RECORDED, title: 'Not recorded (clear the value)' },
      ...fieldChoices(column.contribution, column.key),
    ]
  })
  const chosen = computed((): string | null => (bulkValue.value === NOT_RECORDED ? null : bulkValue.value))
  /** The questions the chosen value asks, each with its values; one left as it is keeps what each holding has. */
  const followUpFields = computed(() => {
    const column = bulkColumn.value
    if (!column) return []
    return bulkFollowUps(column.contribution, column.key, chosen.value).map(key => ({
      key,
      title: titleOf(column.contribution, key),
      items: [{ value: '', title: 'Leave as it is' }, ...fieldChoices(column.contribution, key)],
    }))
  })
  const setFollowUp = (key: string, value: unknown) => {
    bulkFollowUp.value = { ...bulkFollowUp.value, [key]: typeof value === 'string' ? value : '' }
  }
  const reasonSpec = computed(() => (bulkColumn.value
    ? bulkReasonField(bulkColumn.value.contribution, bulkColumn.value.key, chosen.value)
    : null))
  const norm = (text: string) => normalizeLinkText(text).trim()
  const typedReason = computed(() => (reasonSpec.value && norm(bulkReason.value) !== '' ? bulkReason.value : null))
  const reasonLength = computed(() => codePoints(normalizeLinkText(bulkReason.value)))
  const reasonOver = computed(() => !!reasonSpec.value?.maxLength && reasonLength.value > reasonSpec.value.maxLength)

  /**
   * What the Set will make of each ticked link (`planBulkEdit`): its edits before and after, and its values as shown
   * before and after. The lines said before the Set, and the Set itself, read these plans.
   */
  const plans = computed(() => {
    const column = bulkColumn.value
    if (!column || bulkValue.value === '') return []
    return tickedRows.value.map(row => {
      const current = edits.editsOf(row.holderId, row.itemId)
      const conflicts = (store.linkValue(row.holderId, row.itemId)?.conflicts ?? {}) as Record<string, { recorded: unknown[], missingOnSome: boolean }>
      const next = planBulkEdit({
        contributions: contributionList.value,
        saved: row.saved,
        edits: current,
        conflicts,
        column,
        chosen: chosen.value,
        reason: typedReason.value,
        followUps: bulkFollowUp.value,
      })
      return { row, current, next, conflicts, before: shownOf(row), after: store.counting({ ...row.saved, ...next.values }) }
    })
  })
  type Plan = (typeof plans.value)[number]
  const counted = (test: (plan: Plan) => boolean) => plans.value.filter(test).length

  // What the Set will do, said before it.
  const replaceLine = computed(() => {
    const column = bulkColumn.value
    if (!column || bulkValue.value === '') return ''
    // A disagreeing value counts only on a link the Set changes: one already healed to the value is not replaced again.
    const k = counted(({ current, next, before, after, conflicts }) =>
      (!linkValueAbsent(before[column.key]) && !sameLinkValue(after[column.key], before[column.key])) ||
      (!!conflicts[column.key]?.recorded.some(value => !sameLinkValue(value, chosen.value)) && !editsEqual(current, next)))
    const fate = chosen.value === null ? 'they will be cleared' : 'they will be replaced'
    return k > 0 ? `${k} of ${tickedRows.value.length} already have a value; ${fate}` : ''
  })
  const clearedLine = computed(() => {
    const column = bulkColumn.value
    if (!column) return ''
    const cleared = ({ row, current, next, conflicts }: Plan) =>
      clearedAnswers(contributionList.value, { values: row.saved, conflicts }, current, next).filter(key => key !== column.key)
    // A reason and its code are said as a reason; any other field the value hides is named by its title.
    const reasonKeys = new Set(contributionList.value.flatMap(contribution =>
      Object.entries(contribution.suggestions ?? {}).flatMap(([key, suggestion]) => [key, suggestion.codeKey])))
    const r = counted(plan => cleared(plan).some(key => reasonKeys.has(key)))
    const others = [...new Set(plans.value.flatMap(plan => cleared(plan).filter(key => !reasonKeys.has(key))))]
    return [
      r > 0 ? `${r} ${r === 1 ? 'reason will' : 'reasons will'} be cleared` : '',
      ...others.map(key => `${titleOf(column.contribution, key)} will be cleared on ${plural(counted(plan => cleared(plan).includes(key)), 'holding')}`),
    ].filter(Boolean).join('; ')
  })
  const reasonsLine = computed(() => {
    const spec = reasonSpec.value
    const reason = typedReason.value
    if (!spec || reason === null) return ''
    const code = linkTextCode(spec, reason)
    const r = counted(({ current, next, before, after, conflicts }) =>
      (!linkValueAbsent(before[spec.key]) &&
        (!sameLinkValue(before[spec.key], after[spec.key]) || before[spec.codeKey] !== after[spec.codeKey])) ||
      ((!linkValueAbsent(before[spec.key]) || !linkValueAbsent(before[spec.codeKey])) &&
        (!!conflicts[spec.key]?.recorded.some(text => !sameLinkValue(text, reason)) ||
          !!conflicts[spec.codeKey]?.recorded.some(value => value !== code)) && !editsEqual(current, next)))
    return r > 0 ? `${r} ${r === 1 ? 'reason will' : 'reasons will'} be replaced` : ''
  })
  const followUpsLine = computed(() => followUpFields.value
    .filter(({ key }) => bulkFollowUp.value[key])
    .map(({ key, title }) => {
      const n = counted(({ current, next, before, after, conflicts }) => !linkValueAbsent(before[key]) &&
        (!sameLinkValue(before[key], after[key]) ||
          (!!conflicts[key]?.recorded.some(value => !sameLinkValue(value, after[key])) && !editsEqual(current, next))))
      return n > 0 ? `${title} will be replaced on ${plural(n, 'holding')}` : ''
    })
    .filter(Boolean).join('; '))
  const incompleteLine = computed(() => {
    const column = bulkColumn.value
    if (!column || bulkValue.value === '') return ''
    const own = new Set([column.key, ...followUpFields.value.map(({ key }) => key)])
    const reasonKey = reasonSpec.value?.key
    const rules = (column.contribution.incompleteWhen ?? []).filter(entry => own.has(entry.key))
    // The Set heals a disagreeing chosen value on every edge, so the after values decide that; a reason missing on some
    // edges is not in them.
    const meets = ({ after, conflicts }: Plan, rule: (typeof rules)[number]): boolean =>
      linkValueIncomplete(after, { ...column.contribution, incompleteWhen: [rule] }).length > 0 ||
      (rule.missing !== undefined && rule.missing === reasonKey && typedReason.value === null &&
        rule.key === column.key && rule.equals.includes(chosen.value ?? '') && !!conflicts[rule.missing]?.missingOnSome)
    const met = rules.filter(rule => plans.value.some(plan => meets(plan, rule)))
    const n = counted(plan => met.some(rule => meets(plan, rule)))
    if (n === 0) return ''
    // Only a missing reason is one the bar's own reason field can fill; any other gap is said in the rules' own notes.
    if (met.every(rule => rule.missing !== undefined && rule.missing === reasonKey)) {
      return `Without a reason, ${n} ${n === 1 ? 'stays' : 'stay'} incomplete`
    }
    return `${n} will be incomplete: ${met.map(rule => rule.note).join(' ')}`
  })
  const keptLine = computed(() => {
    const spec = reasonSpec.value
    const left = [
      ...(spec && typedReason.value === null ? [{ key: spec.key, title: 'reason' }] : []),
      ...followUpFields.value.filter(({ key }) => !bulkFollowUp.value[key]),
    ]
    return left.map(({ key, title }) => {
      const c = counted(({ current, next, after }) => !editsEqual(current, next) && !linkValueAbsent(after[key]))
      return c > 0 ? `${c} ${c === 1 ? 'keeps its' : 'keep their'} recorded ${title}` : ''
    }).filter(Boolean).join('; ')
  })
  const canSet = computed(() => bulkValue.value !== '' && tickedRows.value.length > 0 && !reasonOver.value &&
    !edits.saving.value && ready.value)
  const lines = computed(() => [
    { id: `${uid}-replace`, kind: 'replace', text: replaceLine.value },
    { id: `${uid}-cleared`, kind: 'cleared', text: clearedLine.value },
    { id: `${uid}-followups`, kind: 'followups', text: followUpsLine.value },
    { id: `${uid}-reasons`, kind: 'reasons', text: reasonsLine.value },
    { id: `${uid}-kept`, kind: 'kept', text: keptLine.value },
    { id: `${uid}-incomplete`, kind: 'incomplete', text: incompleteLine.value },
  ].filter(line => line.text !== ''))
  const setDescribedBy = computed(() => lines.value.map(line => line.id).join(' ') || undefined)

  // The ticked total, said once per change from a line that is always there.
  const liveLine = ref('')
  watch(() => ticks.value.size, (n, before) => {
    if (n === before) return
    liveLine.value = n > 0 ? `${n} ticked` : 'No holdings ticked'
  })

  const undoLabel = ref('')
  const focusTickAll = async () => {
    await nextTick()
    root.value?.querySelector<HTMLElement>('.mlv-tick-all')?.focus()
  }
  const clearTicks = async () => {
    ticks.value = new Set()
    await focusTickAll()
  }
  /**
   * A quick pick fills the reason only when it is empty or holds a pick's text, so browsing never loses typing. The
   * select always goes back to empty; a refused pick says how to use one.
   */
  const templateRefused = ref(false)
  watch(bulkReason, () => { templateRefused.value = false })
  const pickTemplate = (value: unknown) => {
    const text = typeof value === 'string' ? value : ''
    const spec = reasonSpec.value
    if (!spec || text === '') return
    if (norm(bulkReason.value) === '' || spec.items.some(item => norm(item.text) === norm(bulkReason.value))) {
      bulkReason.value = text
      return
    }
    templateRefused.value = true
  }

  /**
   * Sets the plans on every ticked link that they change. With something changed, focus goes to the status line, so
   * Undo is next; with nothing, it stays on Tick all.
   */
  const setForTicked = async () => {
    const column = bulkColumn.value
    if (!column || !canSet.value) return
    const taken = { edits: edits.snapshot(), ticks: new Set(ticks.value) }
    let changed = 0
    // The fields the Set writes a value to, in the form's order: a follow-up alone, when the column already held the value.
    // From what it writes, not from what is shown: a stored answer a new value shows again was not set. A reason's code
    // key goes with its text.
    const codeKeys = new Set(Object.values(column.contribution.suggestions ?? {}).map(suggestion => suggestion.codeKey))
    const given = new Set<string>()
    for (const { row, current, next } of plans.value) {
      if (editsEqual(current, next)) continue
      edits.setEdits(row.holderId, row.itemId, next)
      changed++
      for (const [key, value] of Object.entries(next.values)) {
        if (codeKeys.has(key) || linkValueAbsent(value)) continue
        if (!sameLinkValue(value, current.values[key]) && !sameLinkValue(value, row.saved[key])) given.add(key)
      }
    }
    const titles = Object.keys(column.contribution.properties ?? {}).filter(key => given.has(key)).map(key => titleOf(column.contribution, key))
    const fields = titles.length === 0
      ? column.title
      : titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}`
    ticks.value = new Set()
    clearBulk()
    await nextTick()
    if (changed > 0) {
      // One undo at a time: a Set's takes the place of a Link's, which its edits ended (the edits watcher).
      undoSnapshot.value = taken
      notice.value = `${fields} set on ${plural(changed, 'holding')}, not saved`
      undoLabel.value = `Undo setting ${fields} on ${plural(changed, 'holding')}`
      await focusStatus()
    } else {
      // An earlier Set's Undo would sit beside a line about this one: it goes.
      undoSnapshot.value = null
      notice.value = 'Nothing to set: the ticked holdings already hold that value'
      await focusTickAll()
    }
  }
  const undoSet = async () => {
    const taken = undoSnapshot.value
    if (!taken) return
    edits.restore(taken.edits)
    ticks.value = new Set(taken.ticks)
    undoSnapshot.value = null
    await nextTick()
    notice.value = 'Set undone'
    await focusStatus()
  }

  // The item's Data dialog, over the view, opened by an item's name or by Edit on the item in the pane: focus goes back
  // to the name that opened it, found again by its item (and its row's holder), else to Edit on the item.
  let itemOpener: { itemId: string, holderId: string } | null = null
  const openItem = (itemId: string, holderId = '') => {
    itemOpener = { itemId, holderId }
    emit('edit-item', itemId)
  }
  const onPaneEditItem = (itemId: string) => {
    itemOpener = null
    emit('edit-item', itemId)
  }
  const focusEditItem = async () => {
    await nextTick()
    const opener = itemOpener
    const name = opener
      ? [...(root.value?.querySelectorAll<HTMLElement>('.mlv-item-link') ?? [])]
        .find(el => el.dataset.item === opener.itemId && (el.dataset.holder ?? '') === opener.holderId)
      : undefined
    ;(name ?? root.value?.querySelector<HTMLElement>('.mlv-pane .lv-edit-item'))?.focus()
  }
  // A delete from it: focus goes to the first cell of the next row shown after the item's first row that is not the
  // item's, else of the one before, else to the search, else (no holding left, and no search) to the line that says so.
  // Read while the item's rows are still shown.
  let afterDelete: { holderId: string, itemId: string } | null = null
  const itemDeleting = (itemId: string) => {
    const shown = [...(root.value?.querySelectorAll<HTMLElement>('tr.mlv-row') ?? [])]
      .map(row => ({ holderId: row.dataset.holder ?? '', itemId: row.dataset.item ?? '' }))
    const first = shown.findIndex(row => row.itemId === itemId)
    if (first === -1) {
      afterDelete = null
      return
    }
    afterDelete = shown.slice(first + 1).find(row => row.itemId !== itemId)
      ?? shown.slice(0, first).reverse().find(row => row.itemId !== itemId)
      ?? null
  }
  const itemDeleted = async (itemId: string, said: string) => {
    const target = afterDelete
    afterDelete = null
    // A Set's Undo puts back the edits from before it, which may hold one on the deleted item: a delete ends it.
    undoSnapshot.value = null
    if (paneLink.value?.itemId === itemId) paneLink.value = null
    // After the edits it dropped have cleared the line, so what it says stays.
    await nextTick()
    notice.value = said
    await nextTick()
    const cell = target ? cellOf(target.holderId, target.itemId) : null
    // No holding left: the line that says so, though the search stays for the Not linked view.
    ;(cell ?? root.value?.querySelector<HTMLElement>(rows.value.length === 0 ? '.mlv-empty' : '.mlv-find'))?.focus()
  }

  // NOT LINKED: the flow ends that send or receive an item they hold no link to. Its count is never a holdings count.
  const view = ref<View>('linked')
  const viewOptions = computed(() => [
    { value: 'linked', title: `Linked · ${rows.value.length}`, class: 'mlv-view mlv-view-linked' },
    // Counted once the model is read whole: a partly read model would count too few.
    { value: 'hints', title: `Not linked · ${store.holdingsReady ? store.hintCount : '…'}`, class: 'mlv-view mlv-view-hints' },
  ])
  const setView = (next: View) => {
    if (next === view.value) return
    view.value = next
    takeList()
  }
  /** Ordered by the item's classification, then holder type and name, then item name. */
  const compareHints = (a: HintRow, b: HintRow): number => store.compareItems(a.itemId, b.itemId) ||
    TYPE_ORDER.indexOf(a.holderType) - TYPE_ORDER.indexOf(b.holderType) ||
    a.holderName.localeCompare(b.holderName) || a.itemName.localeCompare(b.itemName)
  const hintList = computed((): HintListRow[] => {
    const current = store.hintRows.filter(hint => !justLinked.value.has(hint.key))
    return [
      ...current.map(hint => ({ ...hint, linked: false })),
      ...[...justLinked.value.values()].map(hint => ({ ...hint, linked: true })),
    ]
      .filter(hint => matchesShared(hint.itemId, hint.itemName, hint.holderName, hint.holderType))
      .sort(compareHints)
      .map(hint => ({ ...hint, classification: classOf(hint.itemId).text }))
  })
  const hintGroups = computed((): HintGroup[] => {
    const groupsByKey = new Map<string, HintGroup>()
    for (const hint of hintList.value) {
      const key = groupBy.value === 'holder' ? `h:${hint.holderId}` : `i:${hint.itemId}`
      let group = groupsByKey.get(key)
      if (!group) {
        group = groupBy.value === 'holder'
          ? { key, name: hint.holderName, icon: TYPE_ICON[hint.holderType] ?? null, detail: [nodeTypes[hint.holderType]?.displayName, hint.zone].filter(Boolean).join(' · '), rows: [] }
          : { key, name: hint.itemName, icon: null, detail: hint.classification, rows: [] }
        groupsByKey.set(key, group)
      }
      group.rows.push(hint)
    }
    return [...groupsByKey.values()]
  })
  // Ticks for Link: none at first, and none for a hint that is gone.
  const hintTicks = ref(new Set<string>())
  watch(() => store.hintRows, list => {
    const keys = new Set(list.map(hint => hint.key))
    if ([...hintTicks.value].some(key => !keys.has(key))) hintTicks.value = new Set([...hintTicks.value].filter(key => keys.has(key)))
  })
  const onHintTick = (keys: string[], on: boolean) => {
    const next = new Set(hintTicks.value)
    for (const key of keys) {
      if (on) next.add(key)
      else next.delete(key)
    }
    hintTicks.value = next
  }
  const linking = ref(false)
  const linkUndoLabel = ref('')
  const linkUndoShown = computed(() => linkUndoLabel.value !== '' && store.lastLinked.length > 0)
  /** Links the hints asked for at once, one holder after another. The Undo of the last Link takes the undo slot. */
  const linkHints = async (keys: string[]) => {
    const byKey = new Map(store.hintRows.map(hint => [hint.key, hint]))
    const chosen = keys.map(key => byKey.get(key)).filter((hint): hint is HintRow => !!hint)
    if (chosen.length === 0 || linking.value) return
    linking.value = true
    try {
      const results = await store.linkHints(chosen.map(({ holderId, itemId }) => ({ holderId, itemId })))
      const saved = new Set(results.filter(result => result.ok).map(result => result.holderId))
      const next = new Map(justLinked.value)
      for (const hint of chosen) if (saved.has(hint.holderId)) next.set(hint.key, hint)
      justLinked.value = next
      hintTicks.value = new Set([...hintTicks.value].filter(key => !keys.includes(key)))
      const n = store.lastLinked.length
      const failed = results.filter(result => !result.ok).map(result => store.holderName(result.holderId))
      undoSnapshot.value = null
      notice.value = [n > 0 ? `Linked ${n}` : '', failed.length > 0 ? `Not linked: ${failed.join(', ')}` : '']
        .filter(Boolean).join('. ')
      linkUndoLabel.value = n > 0 ? `Undo linking ${n}` : ''
    } finally {
      linking.value = false
    }
    await focusStatus()
  }
  /** Takes back the last Link: only the pairs that have no value yet; never while a save is writing values. */
  const undoLink = async () => {
    if (linking.value || anySaving.value) return
    linking.value = true
    try {
      const result = await store.undoLinked()
      const next = new Map(justLinked.value)
      for (const pair of result.unlinked) next.delete(pairKey(pair.holderId, pair.itemId))
      justLinked.value = next
      linkUndoLabel.value = ''
      const valued = result.kept.filter(kept => kept.reason === 'values').length
      const failed = result.kept.filter(kept => kept.reason === 'failed').length
      notice.value = result.kept.some(kept => kept.reason === 'unreadable')
        ? 'Nothing unlinked: holding details could not be read'
        : [
            `Unlinked ${result.unlinked.length}`,
            valued > 0 ? `${valued} kept: ${valued === 1 ? 'it has values' : 'they have values'}` : '',
            failed > 0 ? `${failed} could not be unlinked` : '',
          ].filter(Boolean).join('; ')
    } finally {
      linking.value = false
    }
    await focusStatus()
  }
  /** A linked hint's values: the holding in the Linked view, its detail open. */
  const recordValues = async (hint: HintListRow) => {
    setView('linked')
    await nextTick()
    const target = rows.value.find(row => row.key === hint.key)
    if (target) await openPane(target, columns.value[0]?.key ?? '')
  }

  /** One item's holding, from the item's holders list: Linked, grouped by item, its group open, the holder focused. */
  const focusHolding = async (itemId: string, holderId: string) => {
    setView('linked')
    setGroupBy('item')
    if (!listed.value.some(row => row.itemId === itemId && row.holderId === holderId)) clearFilters()
    const key = `i:${itemId}`
    if (collapsed.value.has(key)) collapsed.value = new Set([...collapsed.value].filter(open => open !== key))
    await nextTick()
    ;[...(root.value?.querySelectorAll<HTMLElement>('.mlv-holder-link') ?? [])]
      .find(el => el.dataset.holder === holderId && el.dataset.item === itemId)?.focus()
  }

  defineExpose({ revealNotSaved, focusStatus, focusSave, focusEditItem, itemDeleting, itemDeleted, focusHolding })
</script>

<template>
  <div ref="root" class="mlv-root">
    <div v-if="readState" class="mlv-read-state" role="status">
      <span>{{ linkReadText(readState) }}</span>
      <v-btn
        v-if="readState === 'error'"
        class="mlv-retry text-none"
        size="small"
        variant="outlined"
        @click="emit('retry')"
      >Try again</v-btn>
    </div>

    <template v-else>
      <div class="mlv-bar">
        <div class="mlv-bar-row">
          <SegmentedControl
            class="mlv-view-seg"
            label="Show the holdings"
            :model-value="view"
            :options="viewOptions"
            @update:model-value="setView($event as View)"
          />
          <input
              v-model="search"
              aria-label="Search items or holders"
              class="mlv-search mlv-find"
              placeholder="Search items or holders"
              type="search"
              @input="takeList"
              @keydown.esc="onSearchEsc"
            >
            <span class="mlv-faint">Group by</span>
            <SegmentedControl
              class="mlv-group-seg"
              label="Group rows by"
              :model-value="groupBy"
              :options="GROUP_OPTIONS"
              @update:model-value="setGroupBy($event as GroupBy)"
            />
            <span class="mlv-grow" />
            <button
              v-if="view === 'linked' && recordsValues && rows.length > 0"
              class="mlv-text-btn mlv-tick-all"
              type="button"
              @click="tickAll"
            >Tick all {{ listed.length }} matching</button>
            <button
              v-if="view === 'linked' && rows.length > 0"
              class="mlv-text-btn mlv-toggle-all"
              type="button"
              @click="collapsed.size > 0 ? expandAll() : collapseAll()"
            >{{ collapsed.size > 0 ? 'Expand all' : 'Collapse all' }}</button>
          </div>
          <div aria-label="Filter the holdings" class="mlv-bar-row" role="group">
            <button
              v-if="view === 'linked' && recordsValues"
              :aria-pressed="onlyNotRecorded ? 'true' : 'false'"
              class="mlv-chip mlv-chip-nr"
              type="button"
              @click="onlyNotRecorded = !onlyNotRecorded; takeList()"
            ><span aria-hidden="true" class="mlv-ring" />Not recorded · {{ notRecordedCount }}</button>
            <button
              v-if="view === 'linked' && recordsValues && (optionalCount > 0 || onlyOptional)"
              :aria-pressed="onlyOptional ? 'true' : 'false'"
              class="mlv-chip mlv-chip-optional"
              type="button"
              @click="toggleOptional"
            ><span aria-hidden="true" class="mlv-dash-ring" />Not recorded, optional · {{ optionalCount }}</button>
            <button
              v-if="view === 'linked' && (disagreeCount > 0 || onlyDisagree)"
              :aria-pressed="onlyDisagree ? 'true' : 'false'"
              class="mlv-chip mlv-chip-disagree"
              type="button"
              @click="toggleDisagree"
            >Values disagree · {{ disagreeCount }}</button>
            <button
              v-if="view === 'linked' && (notSavedCount > 0 || onlyNotSaved)"
              :aria-pressed="onlyNotSaved ? 'true' : 'false'"
              class="mlv-chip mlv-chip-notsaved"
              type="button"
              @click="toggleNotSaved"
            >Not saved · {{ notSavedCount }}</button>
            <span class="mlv-faint">Holder</span>
            <button
              v-for="chip in TYPE_CHIPS"
              :key="chip.type"
              :aria-pressed="types.has(chip.type) ? 'true' : 'false'"
              class="mlv-chip mlv-type"
              :data-type="chip.type"
              type="button"
              @click="toggleType(chip.type)"
            ><v-icon aria-hidden="true" class="mlv-type-icon" :icon="TYPE_ICON[chip.type]" size="x-small" />{{ chip.label }}</button>
            <v-select
              aria-label="Sensitivity"
              class="mlv-value mlv-sensitivity"
              density="compact"
              hide-details
              :items="SENSITIVITY_OPTIONS"
              label=""
              :model-value="sensitivity"
              variant="outlined"
              @update:model-value="setSensitivity(String($event ?? ''))"
            />
            <button
              :aria-pressed="onlyCredentials ? 'true' : 'false'"
              class="mlv-chip mlv-chip-credentials"
              type="button"
              @click="toggleCredentials"
            >Credentials</button>
            <!-- At chip height: the column's title as faint text before its field, which it also names. -->
            <template v-for="column in (view === 'linked' ? columns : [])" :key="column.key">
              <span aria-hidden="true" class="mlv-faint mlv-value-title">{{ column.title }}</span>
              <v-select
                :aria-label="column.title"
                class="mlv-value mlv-value-filter"
                :data-key="column.key"
                density="compact"
                hide-details
                :items="valueOptions(column)"
                label=""
                :model-value="valueFilters[column.key] ?? ''"
                variant="outlined"
                @update:model-value="setValueFilter(column.key, String($event ?? ''))"
              />
            </template>
            <button v-if="filtersActive" class="mlv-text-btn mlv-clear-filters" type="button" @click="clearFilters">Clear filters</button>
          </div>
        </div>

      <!-- Takes focus when a delete leaves nothing to show. The Not linked view stays one press away. -->
      <div v-if="view === 'linked' && rows.length === 0" class="mlv-empty-state">
        <p class="mlv-empty" tabindex="-1">No component or boundary is linked to a data item yet. Link one from its Data tab (Related).</p>
        <p v-if="hintHolderCount > 0">
          <button class="mlv-text-btn mlv-review-hints" type="button" @click="setView('hints')">{{
            `${plural(hintHolderCount, 'component')} ${hintHolderCount === 1 ? 'sends or receives' : 'send or receive'} data items by flows: review them`
          }}</button>
        </p>
        <p class="mlv-faint mlv-cannot-infer">The platform cannot infer backups, replicas, snapshots, log stores or caches filled out of band.</p>
      </div>

      <template v-else-if="view === 'linked'">
        <div :class="['mlv-body', { 'mlv-body--pane': paneShown }]">
          <div class="mlv-scroll">
            <div v-if="listed.length === 0" class="mlv-no-match">
              <span>No holdings match these filters</span>
              <button class="mlv-text-btn" type="button" @click="clearFilters">Clear filters</button>
            </div>
            <table v-else class="mlv-table">
              <caption class="mlv-sr">Data holdings of this model</caption>
              <!-- Fixed widths, so the columns never move and a value sits near its name: a filler takes what is left. -->
              <colgroup>
                <col v-if="recordsValues" class="mlv-col-tick">
                <col class="mlv-col-name">
                <col v-if="showZone" class="mlv-col-zone">
                <col v-if="groupBy === 'holder'" class="mlv-col-class">
                <col v-for="column in columns" :key="column.key" class="mlv-col-field">
                <col class="mlv-col-fill">
              </colgroup>
              <thead>
                <tr>
                  <th v-if="recordsValues" class="mlv-col-tick" scope="col"><span class="mlv-sr">Tick</span></th>
                  <th v-if="groupBy === 'holder'" scope="col">Data item</th>
                  <th v-else scope="col">Holder</th>
                  <th v-if="showZone" class="mlv-col-zone" scope="col">Zone</th>
                  <!-- Fixed, left of every contributed column, so a module's columns arriving never move it. -->
                  <th v-if="groupBy === 'holder'" class="mlv-col-class" scope="col">Classification</th>
                  <th v-for="column in columns" :key="column.key" scope="col">
                    <span class="mlv-col-module">{{ column.label }}</span>
                    <span class="mlv-col-title">{{ column.title }}</span>
                  </th>
                  <!-- Not a heading: the filler heads nothing. -->
                  <td aria-hidden="true" class="mlv-fill" />
                </tr>
              </thead>
              <tbody v-for="group in groups" :key="group.key">
                <tr class="mlv-group">
                  <th :colspan="span" scope="rowgroup">
                    <input
                      v-if="recordsValues"
                      :aria-label="`Tick the ${plural(group.rows.length, 'shown holding')} in ${group.name}`"
                      :checked="groupTickState(group).checked"
                      class="mlv-group-tick"
                      :indeterminate="groupTickState(group).indeterminate"
                      type="checkbox"
                      @change="setTicks(group.rows, ($event.target as HTMLInputElement).checked)"
                    >
                    <button
                      :aria-expanded="collapsed.has(group.key) ? 'false' : 'true'"
                      :aria-label="`${collapsed.has(group.key) ? 'Expand' : 'Collapse'} ${group.name}`"
                      :class="['mlv-caret', { 'mlv-caret--collapsed': collapsed.has(group.key) }]"
                      type="button"
                      @click="toggleGroup(group.key)"
                    ><svg aria-hidden="true" class="mlv-caret-icon" height="12" viewBox="0 0 12 12" width="12"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg></button>
                    <v-icon v-if="group.icon" aria-hidden="true" class="mlv-group-icon" :icon="group.icon" size="small" />
                    <span class="mlv-group-name">
                      <button
                        v-if="groupBy === 'holder'"
                        :aria-describedby="holderHintId"
                        class="mlv-holder-link"
                        :data-holder="group.rows[0].holderId"
                        title="Opens its Data tab and closes this dialog"
                        type="button"
                        @click="openHolder(group.rows[0].holderId)"
                      >{{ group.name }}<v-icon aria-hidden="true" class="mlv-holder-icon" icon="mdi-arrow-top-right" size="x-small" /></button>
                      <button
                        v-else
                        :aria-describedby="itemHintId"
                        class="mlv-item-link"
                        :data-item="group.rows[0].itemId"
                        title="Opens its Data dialog over this view"
                        type="button"
                        @click="openItem(group.rows[0].itemId)"
                      >{{ group.name }}</button>
                    </span>
                    <span v-if="group.detail" class="mlv-group-detail mlv-faint">{{ group.detail }}</span>
                    <span class="mlv-group-count mlv-faint">{{ group.count }}</span>
                  </th>
                </tr>
                <!-- The item's own fields, once per item: per item, not per holding, so they are not on its rows. -->
                <tr
                  v-if="showItemFields && !collapsed.has(group.key)"
                  class="mlv-item-fields"
                  :data-item="group.rows[0].itemId"
                >
                  <td :colspan="span">
                    <span class="mlv-item-label mlv-faint">{{ [...new Set(store.itemFields.map(field => field.label))].join(' · ') }}</span>
                    <!-- The item fields' own read failed: the links stay editable; only these wait for Try again. -->
                    <span v-if="store.itemsStatus === 'error'" class="mlv-item-unread">
                      <span class="mlv-faint">Could not be read</span> ·
                      <button class="mlv-text-btn mlv-item-retry" type="button" @click="retryItems(group.rows[0].itemId)">Try again</button>
                    </span>
                    <span v-else-if="retrying" class="mlv-faint">Reading…</span>
                    <span
                      v-else-if="itemState(group.rows[0].itemId) === 'unclassified'"
                      class="mlv-faint"
                    >Classify the item first: its fields come with its class.</span>
                    <template v-else-if="itemState(group.rows[0].itemId) === 'read'">
                      <span v-for="field in store.itemFields" :key="field.key" class="mlv-item-value">
                        {{ fieldTitle(field) }}: {{ fieldText(field, itemFieldValue(group.rows[0].itemId, field.key)) }}
                      </span>
                      <span class="mlv-faint">Shown, not edited here: the item has more than one class, or a class no module holds.</span>
                    </template>
                    <template v-else>
                      <label v-for="field in store.itemFields" :key="field.key" class="mlv-item-input">
                        <span aria-hidden="true" class="mlv-faint">{{ fieldTitle(field) }}</span>
                        <select
                          v-if="choicesOf(field).length > 0"
                          :aria-describedby="describedBy(group.rows[0].itemId, field.key)"
                          :aria-label="`${fieldTitle(field)} of ${group.name}`"
                          :class="['mlv-item-field', { 'mlv-item-field--dirty': items.changed(group.rows[0].itemId, field.key) }]"
                          :data-key="field.key"
                          :disabled="anySaving"
                          :value="itemFieldValue(group.rows[0].itemId, field.key) ?? ''"
                          @change="onItemChoice(group.rows[0].itemId, field.key, ($event.target as HTMLSelectElement).value)"
                        >
                          <option value="">Not set</option>
                          <!-- A stored value the field no longer offers: shown as it is, not as blank. -->
                          <option
                            v-if="offMenu(field, itemFieldValue(group.rows[0].itemId, field.key))"
                            disabled
                            :value="itemFieldValue(group.rows[0].itemId, field.key)"
                          >{{ itemFieldValue(group.rows[0].itemId, field.key) }}</option>
                          <option v-for="choice in choicesOf(field)" :key="choice.value" :value="choice.value">{{ choice.title }}</option>
                        </select>
                        <input
                          v-else
                          :aria-describedby="describedBy(group.rows[0].itemId, field.key)"
                          :aria-invalid="items.invalid(group.rows[0].itemId, field.key) ? 'true' : undefined"
                          :aria-label="`${fieldTitle(field)} of ${group.name}`"
                          :class="['mlv-item-field', 'mlv-item-number', {
                            'mlv-item-field--dirty': items.changed(group.rows[0].itemId, field.key),
                            'mlv-item-field--invalid': items.invalid(group.rows[0].itemId, field.key),
                          }]"
                          :data-key="field.key"
                          :disabled="anySaving"
                          :max="(field.schema as { maximum?: number }).maximum"
                          :min="(field.schema as { minimum?: number }).minimum"
                          :step="(field.schema as { type?: string }).type === 'integer' ? 1 : 'any'"
                          type="number"
                          :value="numberText(itemFieldValue(group.rows[0].itemId, field.key))"
                          @input="onItemNumber(group.rows[0].itemId, field.key, $event.target as HTMLInputElement)"
                        >
                        <span
                          v-if="items.reasonOf(group.rows[0].itemId, field.key)"
                          :id="reasonId(group.rows[0].itemId, field.key)"
                          class="mlv-item-reason"
                        >{{ items.reasonOf(group.rows[0].itemId, field.key) }}</span>
                      </label>
                      <span
                        v-if="items.errorOf(group.rows[0].itemId)"
                        :id="errorId(group.rows[0].itemId)"
                        class="mlv-item-error"
                      >{{ items.errorOf(group.rows[0].itemId) }}</span>
                    </template>
                  </td>
                </tr>
                <template v-if="!collapsed.has(group.key)">
                  <tr
                    v-for="row in group.rows"
                    :key="row.key"
                    :class="['mlv-row', {
                      'mlv-row--current': paneLink && paneLink.holderId === row.holderId && paneLink.itemId === row.itemId,
                      'mlv-row--ticked': ticked(row),
                      'mlv-row--dirty': edits.changed(row.holderId, row.itemId),
                    }]"
                    :data-holder="row.holderId"
                    :data-item="row.itemId"
                  >
                    <td v-if="recordsValues" class="mlv-tick-cell">
                      <input
                        :aria-label="tickLabel(row)"
                        :checked="ticked(row)"
                        class="mlv-tick"
                        type="checkbox"
                        @change="tickRow(row, ($event.target as HTMLInputElement).checked)"
                      >
                    </td>
                    <!-- The row's name, its marks said with it; a disagreeing value and a refused save also show by it. -->
                    <th class="mlv-name" scope="row">
                      <button
                        v-if="groupBy === 'item'"
                        :aria-describedby="holderHintId"
                        class="mlv-holder-link"
                        :data-holder="row.holderId"
                        :data-item="row.itemId"
                        title="Opens its Data tab and closes this dialog"
                        type="button"
                        @click="openHolder(row.holderId, row.itemId)"
                      >{{ row.holderName }}<v-icon aria-hidden="true" class="mlv-holder-icon" icon="mdi-arrow-top-right" size="x-small" /></button>
                      <button
                        v-else
                        :aria-describedby="itemHintId"
                        class="mlv-item-link"
                        :data-holder="row.holderId"
                        :data-item="row.itemId"
                        title="Opens its Data dialog over this view"
                        type="button"
                        @click="openItem(row.itemId, row.holderId)"
                      >{{ row.itemName }}</button>
                      <!-- Seen, with a tooltip; a screen reader hears them once, in the text after them. -->
                      <span
                        v-if="disagreeing(row)"
                        aria-hidden="true"
                        class="mlv-mark mlv-mark-disagree"
                        title="Values disagree"
                      ><v-icon icon="mdi-call-split" size="x-small" /></span>
                      <span
                        v-if="edits.notSaved(row.holderId, row.itemId)"
                        aria-hidden="true"
                        class="mlv-mark mlv-mark-notsaved"
                        title="Not saved"
                      ><v-icon icon="mdi-alert-circle-outline" size="x-small" /></span>
                      <span class="mlv-row-marks mlv-sr">{{ marksOf(row).map(mark => mark.text).join('; ') }}</span>
                      <!-- The flows carrying the item in and out: their names in the detail it opens. -->
                      <button
                        v-if="flowsText(row)"
                        :aria-label="`${flowsText(row)}: the flows of ${row.itemName} at ${row.holderName}`"
                        class="mlv-text-btn mlv-flows"
                        type="button"
                        @click="openPane(row, '')"
                      >{{ flowsText(row) }}</button>
                    </th>
                    <td v-if="showZone" class="mlv-zone">{{ zoneOf(row.holder) }}</td>
                    <td v-if="groupBy === 'holder'" class="mlv-class">{{ classOf(row.itemId).text }}</td>
                    <td v-for="column in columns" :key="column.key" class="mlv-cell">
                      <LinkValueCell
                        :column="column"
                        :holder-name="row.holderName"
                        :item-id="row.itemId"
                        :item-name="row.itemName"
                        :state="store.cellStateOf(shownOf(row), row.holder, column)"
                        @open="openPane(row, column.key)"
                      />
                    </td>
                    <td aria-hidden="true" class="mlv-fill" />
                  </tr>
                </template>
              </tbody>
            </table>
          </div>

          <aside
            v-if="paneLink && paneHolder"
            :aria-label="paneName"
            class="mlv-pane"
            @keydown.esc.stop="closePane"
          >
            <div v-if="paneFlows.in.length + paneFlows.out.length > 0" class="mlv-pane-flows">
              <div v-if="paneFlows.in.length > 0" class="mlv-pane-flows-in">
                <span class="mlv-faint">In by</span> {{ paneFlows.in.map(flow => flow.name).join(', ') }}
              </div>
              <div v-if="paneFlows.out.length > 0" class="mlv-pane-flows-out">
                <span class="mlv-faint">Out by</span> {{ paneFlows.out.map(flow => flow.name).join(', ') }}
              </div>
            </div>
            <LinkValueDetail
              :key="pairKey(paneLink.holderId, paneLink.itemId)"
              :edits="edits.editsOf(paneLink.holderId, paneLink.itemId)"
              :holder="paneHolder"
              :item-edits="items"
              :item-id="paneLink.itemId"
              :saving="edits.saving.value"
              @discard-item="onPaneDiscard"
              @edit-item="onPaneEditItem"
              @open-flow="emit('open-flow', { flowId: $event, view: viewOn(paneLink.holderId, paneLink.itemId) })"
              @update:edits="onPaneEdits"
            >
              <template #actions>
                <button
                  v-if="paneRow"
                  :aria-describedby="paneHolderHintId"
                  class="mlv-pane-holder mlv-text-btn"
                  type="button"
                  @click="openHolder(paneLink.holderId, paneLink.itemId)"
                >Open {{ paneRow.holderName }} on its Data tab</button>
                <button aria-label="Close the detail" class="mlv-pane-close mlv-text-btn" type="button" @click="closePane">Close</button>
              </template>
            </LinkValueDetail>
          </aside>
        </div>

        <div v-if="recordsValues && ticks.size > 0" aria-label="Set for ticked holdings" class="mlv-bulk" role="region">
          <div class="mlv-bar-row">
            <span class="mlv-bulk-count">{{ bulkCount }}</span>
            <v-select
              v-if="columns.length > 1"
              v-model="bulkField"
              class="mlv-value mlv-bulk-field"
              density="compact"
              hide-details
              :items="columns.map(column => ({ title: column.title, value: column.key }))"
              label="Field"
              variant="outlined"
            />
            <span v-else-if="columns.length === 1" class="mlv-bulk-field-name">{{ columns[0].title }}</span>
            <v-select
              v-model="bulkValue"
              class="mlv-value mlv-bulk-value"
              density="compact"
              hide-details
              item-props
              :items="bulkOptions"
              label="Value"
              :list-props="{ lines: false }"
              variant="outlined"
            />
            <v-select
              v-for="followUp in followUpFields"
              :key="followUp.key"
              class="mlv-value mlv-bulk-followup"
              :data-key="followUp.key"
              density="compact"
              hide-details
              item-props
              :items="followUp.items"
              :label="followUp.title"
              :list-props="{ lines: false }"
              :model-value="bulkFollowUp[followUp.key] ?? ''"
              variant="outlined"
              @update:model-value="setFollowUp(followUp.key, $event)"
            />
            <template v-if="reasonSpec">
              <input
                v-model="bulkReason"
                :aria-describedby="[`${uid}-reason-hint`, reasonSpec.maxLength ? `${uid}-counter` : null].filter(Boolean).join(' ')"
                :aria-invalid="reasonOver ? 'true' : undefined"
                aria-label="Reason for the ticked holdings"
                class="mlv-search mlv-bulk-reason"
                placeholder="Reason (optional)"
                type="text"
              >
              <span :id="`${uid}-reason-hint`" class="mlv-sr">Leave empty to keep each holding’s reason</span>
              <v-select
                :aria-describedby="templateRefused ? `${uid}-template-hint` : undefined"
                class="mlv-value mlv-bulk-template"
                density="compact"
                hide-details
                :items="reasonSpec.items.map(item => ({ title: item.text, value: item.text }))"
                label="Quick picks"
                :model-value="null"
                variant="outlined"
                @update:model-value="pickTemplate"
              />
              <span
                :id="`${uid}-template-hint`"
                aria-live="polite"
                class="mlv-bulk-template-hint mlv-faint"
              >{{ templateRefused ? 'Clear the reason to use a quick pick' : '' }}</span>
              <span
                v-if="reasonSpec.maxLength"
                :id="`${uid}-counter`"
                :class="['mlv-bulk-counter', 'mlv-faint', { 'mlv-over': reasonOver }]"
              >{{ reasonLength }}/{{ reasonSpec.maxLength }}{{ reasonOver ? ` · ${reasonLength - reasonSpec.maxLength} too long` : '' }}</span>
            </template>
            <span class="mlv-grow" />
            <button
              :aria-describedby="setDescribedBy"
              class="mlv-bulk-set"
              :disabled="!canSet"
              type="button"
              @click="setForTicked"
            >Set for ticked</button>
            <button class="mlv-text-btn mlv-bulk-clear" type="button" @click="clearTicks">Clear ticks</button>
          </div>
          <!-- What Set will do, each line its own, so two never run together. -->
          <ul v-if="lines.length > 0" class="mlv-bulk-lines">
            <li v-for="line in lines" :id="line.id" :key="line.kind" :class="['mlv-bulk-line', `mlv-bulk-${line.kind}`]">{{ line.text }}</li>
          </ul>
        </div>

        <div class="mlv-footer">{{ footer }}</div>
      </template>

      <div v-else class="mlv-body mlv-hints">
        <div class="mlv-scroll">
          <p v-if="store.flowsWithoutItems > 0" class="mlv-faint mlv-no-items">{{
            `${plural(store.flowsWithoutItems, 'flow')} ${store.flowsWithoutItems === 1 ? 'carries' : 'carry'} no data item`
          }}</p>
          <div v-if="hintTicks.size > 0" aria-label="Link the ticked flow ends" class="mlv-bar-row mlv-link-bar" role="region">
            <span class="mlv-bulk-count">{{ hintTicks.size }} ticked</span>
            <button
              class="mlv-bulk-set mlv-link-ticked"
              :disabled="linking"
              type="button"
              @click="linkHints([...hintTicks])"
            >Link {{ hintTicks.size }} (saved now, not part of Save)</button>
            <button class="mlv-text-btn mlv-link-clear" type="button" @click="hintTicks = new Set()">Clear ticks</button>
          </div>
          <p v-if="!store.holdingsReady" class="mlv-faint mlv-hints-reading" role="status">Reading the model…</p>
          <div v-else-if="hintGroups.length === 0" class="mlv-no-match">
            <template v-if="filtersActive">
              <span>No flow end matches these filters</span>
              <button class="mlv-text-btn" type="button" @click="clearFilters">Clear filters</button>
            </template>
            <span v-else>Every flow end is linked to the data items it sends or receives</span>
          </div>
          <LinkHintsTable
            v-else
            :busy="linking"
            :group-by="groupBy"
            :groups="hintGroups"
            :records-values="recordsValues"
            :ticks="hintTicks"
            @link="linkHints"
            @record="recordValues"
            @tick="onHintTick"
          />
        </div>
      </div>
    </template>

    <div class="mlv-foot">
      <span aria-live="polite" class="mlv-status" tabindex="-1">{{ notice || footStatus }}</span>
      <button v-if="undoSnapshot" class="mlv-text-btn mlv-undo" type="button" @click="undoSet">{{ undoLabel }}</button>
      <button
        v-else-if="linkUndoShown"
        class="mlv-text-btn mlv-undo mlv-undo-link"
        :disabled="linking || anySaving"
        type="button"
        @click="undoLink"
      >{{ linkUndoLabel }}</button>
      <span aria-live="polite" class="mlv-sr mlv-bulk-live">{{ liveLine }}</span>
      <!-- What a holder's name does, read after the name by each button it describes. -->
      <span :id="holderHintId" class="mlv-sr">opens its Data tab; closes this dialog</span>
      <span :id="paneHolderHintId" class="mlv-sr">closes this dialog</span>
      <!-- What an item's name does. -->
      <span :id="itemHintId" class="mlv-sr">opens its Data dialog</span>
      <span aria-live="assertive" class="mlv-error">{{ footError }}</span>
      <span aria-live="polite" class="mlv-blocked">{{ footBlocked }}</span>
      <span class="mlv-grow" />
      <span v-if="confirmRevert" class="mlv-revert-confirm" role="group">
        Revert {{ [
          edits.changedEntries.value.length > 0 ? plural(edits.changedEntries.value.length, 'holding') : '',
          items && items.changedEntries.value.length > 0 ? plural(items.changedEntries.value.length, 'item') : '',
        ].filter(Boolean).join(' and ') }}?
        <button class="mlv-text-btn mlv-revert-all" type="button" @click="revert">Revert all</button>
        <button class="mlv-text-btn mlv-revert-cancel" type="button" @click="cancelRevert">Cancel</button>
      </span>
      <v-btn
        v-else-if="recordsValues && anyDirty"
        class="mlv-revert"
        color="secondary"
        :disabled="anySaving || !ready"
        prepend-icon="mdi-undo"
        variant="text"
        @click="revert"
      >Revert</v-btn>
      <span v-else-if="recordsValues && ready" class="mlv-clean">No changes to save</span>
      <v-btn v-if="recordsValues" class="mlv-cancel" color="secondary" :disabled="anySaving" variant="text" @click="emit('cancel')">Cancel</v-btn>
      <v-btn
        v-if="recordsValues"
        class="mlv-save"
        color="secondary"
        :disabled="!anyDirty || anySaving || !ready || !!items.blockedReason.value"
        :loading="anySaving"
        prepend-icon="mdi-content-save-outline"
        variant="flat"
        @click="emit('save')"
      >Save</v-btn>
    </div>
  </div>
</template>

<style scoped>
  /* A link in the dialog's flex chain: it takes the height left under the header, and only its rows scroll. */
  .mlv-root {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
  }
  .mlv-sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  /* A holder's name, a link to its Data tab, and an item's name, which opens its Data dialog: in the secondary colour at
     500, underlined only on hover and focus. */
  .mlv-holder-link,
  .mlv-item-link {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .mlv-holder-link:hover,
  .mlv-holder-link:focus-visible,
  .mlv-item-link:hover,
  .mlv-item-link:focus-visible {
    text-decoration: underline;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: there the name takes the on-surface colour,
     underlined so it still reads as a link. */
  .v-theme--light .mlv-holder-link,
  .v-theme--light .mlv-item-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .mlv-holder-icon {
    margin-inline-start: 2px;
    opacity: 0.7;
  }
  /* On-surface reads on the surface; primary does not. At 1px out the ring stays inside the cell's 4px padding and
     clear of the caret, the icon and the marks beside the name. */
  .mlv-holder-link:focus-visible,
  .mlv-item-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 1px;
  }
  .mlv-read-state,
  .mlv-empty,
  .mlv-no-match {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px;
  }
  .mlv-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 0;
  }
  .mlv-bar-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .mlv-grow {
    flex: 1 1 auto;
  }
  .mlv-faint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .mlv-search {
    min-width: 220px;
    padding: 4px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 4px;
    color: inherit;
    background: transparent;
  }
  .mlv-chip,
  .mlv-text-btn,
  .mlv-caret,
  .mlv-value {
    font: inherit;
    font-size: 0.8125rem;
    color: inherit;
  }
  .mlv-chip {
    padding: 2px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 12px;
    background: transparent;
    cursor: pointer;
  }
  .mlv-chip[aria-pressed='true'] {
    background: rgba(var(--v-theme-secondary), 0.25);
    border-color: rgb(var(--v-theme-secondary));
  }
  /* Clear of the chip's own border, so a focused chip reads the same pressed or not; a text button takes the same
     ring, 4px out. The flows button and the Not linked bar get room for it below. */
  .mlv-chip:focus-visible,
  .mlv-text-btn:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* The flows button follows the row's name with no space between: room so its ring does not cover the name. */
  .mlv-flows {
    margin-inline-start: 6px;
  }
  /* The Not linked bar can be the first thing in the scrolling list, which would cut off its rings' top. */
  .mlv-link-bar {
    padding: 4px 0;
  }
  .mlv-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  /* The Not recorded chip's ring, as a gap's cell is ringed. */
  .mlv-ring {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1.5px rgb(var(--v-theme-warning));
  }
  /* The optional chip's ring, as an optional cell's line: dashed and neutral, the ring's size. */
  .mlv-dash-ring {
    display: inline-block;
    box-sizing: border-box;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1px dashed rgba(var(--v-theme-on-surface), 0.5);
  }
  .mlv-type-icon {
    opacity: 0.8;
  }
  .mlv-text-btn,
  .mlv-caret {
    border: none;
    background: none;
    cursor: pointer;
    padding: 2px 6px;
  }
  /* The compact selects: as wide as their value needs, from a floor, so "Any value" never stretches across the bar. */
  .mlv-value {
    flex: 0 1 auto;
    min-width: 150px;
    max-width: 240px;
  }
  /* A column's filter at chip height: about 30px, its title as text before it. */
  .mlv-value-filter :deep(.v-field) {
    --v-input-control-height: 30px;
  }
  .mlv-value-filter :deep(.v-field__input) {
    min-height: 30px;
    padding-top: 0;
    padding-bottom: 0;
  }
  .mlv-value-filter :deep(.v-field__append-inner) {
    padding-top: 0;
    align-items: center;
  }
  .mlv-body {
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
  }
  .mlv-scroll {
    flex: 1 1 auto;
    min-width: 0;
    overflow: auto;
  }
  .mlv-pane {
    flex: 0 0 45%;
    min-width: 0;
    overflow-y: auto;
    padding: 8px 12px;
    border-left: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  }
  /* Fixed widths (the colgroup): a value shows whole in its 170px cell, and no mark moves a column. */
  .mlv-table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .mlv-table th,
  .mlv-table td {
    padding: 4px 8px;
    text-align: left;
    vertical-align: middle;
  }
  .mlv-table thead th,
  .mlv-table thead td {
    position: sticky;
    top: 0;
    z-index: 1;
    background: rgb(var(--v-theme-surface));
    font-weight: 500;
  }
  /* A field's heading: its module in small tertiary capitals above its title. */
  .mlv-col-module {
    display: block;
    font-size: 0.6875rem;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  /* The light theme's surface is blue-grey and it declares no tertiary: a gold there would not reach 4.5:1 at this
     size, so the heading takes the theme's own on-surface colour. */
  .v-theme--light .mlv-col-module {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  .mlv-col-title {
    display: block;
  }
  /* The colgroup: a value sits near its name, and the filler at the end takes the rest of a wide dialog. */
  .mlv-table col.mlv-col-tick {
    width: 38px;
  }
  .mlv-table col.mlv-col-name {
    width: 300px;
  }
  .mlv-table col.mlv-col-zone {
    width: 130px;
  }
  .mlv-table col.mlv-col-field {
    width: 170px;
  }
  /* Its own width, as the others have: otherwise it takes what they leave, which a pane open beside the table cuts to a
     few letters. The table is then wider than its box, and the box scrolls sideways. */
  .mlv-table col.mlv-col-class {
    width: 190px;
  }
  /* With a holding open beside it, the list keeps about 600px: a narrower name leaves one field column in sight. */
  .mlv-body--pane .mlv-table col.mlv-col-name {
    width: 200px;
  }
  .mlv-class {
    overflow-wrap: normal;
    word-break: normal;
  }
  .mlv-table .mlv-fill {
    padding: 0;
  }
  /* A row's name in the body weight; a faint line between rows, and a tint under the pointer. */
  .mlv-name {
    font-weight: 400;
  }
  .mlv-row > * {
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .mlv-row:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  .mlv-group th {
    background: rgba(var(--v-theme-on-surface), 0.05);
    font-weight: 400;
  }
  .mlv-group th > * {
    vertical-align: middle;
  }
  .mlv-group-icon {
    margin: 0 4px;
    opacity: 0.8;
  }
  .mlv-group-name {
    font-weight: 500;
    margin-right: 8px;
  }
  .mlv-group-count {
    float: right;
    margin-left: 8px;
  }
  /* The caret is drawn: pointing down while the group is open, to the end while it is collapsed. */
  .mlv-caret-icon {
    display: block;
    transition: transform 0.15s;
  }
  .mlv-caret--collapsed .mlv-caret-icon {
    transform: rotate(-90deg);
  }
  .mlv-row--ticked {
    background: rgba(var(--v-theme-secondary), 0.08);
  }
  .mlv-row--current {
    background: rgba(var(--v-theme-on-surface), 0.08);
  }
  /* A row with unsaved changes: a bar at its start, in the warning colour. */
  .mlv-row--dirty > :first-child {
    box-shadow: inset 3px 0 0 rgb(var(--v-theme-warning));
  }
  .mlv-mark {
    margin-inline-start: 4px;
  }
  .mlv-mark-disagree {
    color: rgb(var(--v-theme-warning));
  }
  .mlv-mark-notsaved {
    color: rgb(var(--v-theme-error));
  }
  .mlv-footer {
    padding: 6px 0;
    font-size: 0.8125rem;
    border-top: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  }
  .mlv-foot {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    /* The line above it runs the dialog's whole width, over the body's 16px sides, as in every dialog's foot.
       With few rows, or none, the foot stays at the bottom. */
    margin: auto -16px 0;
    padding: 8px 16px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .mlv-error,
  .mlv-blocked,
  .mlv-over {
    color: rgb(var(--v-theme-error));
  }
  /* Why Save is off, as every dialog's foot says it. */
  .mlv-clean {
    font-size: 0.8125rem;
    opacity: 0.7;
  }
  /* The bar for the ticked holdings: a band in the secondary colour, its Set filled. */
  .mlv-bulk {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    font-size: 0.8125rem;
    border-radius: 6px;
    background: rgba(var(--v-theme-secondary), 0.14);
    border: thin solid rgba(var(--v-theme-secondary), 0.5);
  }
  .mlv-bulk-reason {
    width: 220px;
    min-width: 220px;
  }
  /* Dark text on the dark theme's secondary colour: white on it falls short of 4.5:1. */
  .mlv-bulk-set {
    padding: 4px 14px;
    border: none;
    border-radius: 4px;
    font: inherit;
    font-weight: 500;
    color: rgba(0, 0, 0, 0.87);
    background: rgb(var(--v-theme-secondary));
    cursor: pointer;
  }
  /* The light theme's secondary is a dark grey: there the label takes the theme's own on-secondary colour. */
  .v-theme--light .mlv-bulk-set {
    color: rgb(var(--v-theme-on-secondary));
  }
  .mlv-bulk-set:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .mlv-bulk-set:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* What Set will do: a list, one line each, under a rule. */
  .mlv-bulk-lines {
    margin: 0;
    padding: 6px 0 0;
    list-style: none;
    border-top: thin solid rgba(var(--v-theme-secondary), 0.4);
  }
  .mlv-bulk-line + .mlv-bulk-line {
    margin-top: 2px;
  }
  .mlv-bulk-replace,
  .mlv-bulk-reasons,
  .mlv-bulk-incomplete {
    color: rgb(var(--v-theme-warning));
  }
  /* An item's own fields: a quiet band under its group head, its inputs at chip height. */
  .mlv-item-fields td {
    padding: 4px 8px 6px 46px;
    background: rgba(var(--v-theme-on-surface), 0.025);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .mlv-item-label {
    margin-right: 12px;
  }
  .mlv-item-input {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 16px;
  }
  .mlv-item-value {
    margin-right: 16px;
  }
  .mlv-item-field {
    min-height: 30px;
    padding: 2px 6px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.3);
    border-radius: 4px;
    font: inherit;
    font-size: 0.8125rem;
    color: inherit;
    background: rgb(var(--v-theme-surface));
  }
  .mlv-item-number {
    width: 96px;
  }
  /* Unsaved: a bar at its start, in the warning colour, as a row with unsaved changes has. */
  .mlv-item-field--dirty {
    box-shadow: inset 3px 0 0 rgb(var(--v-theme-warning));
  }
  .mlv-item-field--invalid {
    border-color: rgb(var(--v-theme-error));
  }
  .mlv-item-reason,
  .mlv-item-error {
    color: rgb(var(--v-theme-error));
    font-size: 0.75rem;
  }
  .mlv-tick,
  .mlv-group-tick {
    accent-color: rgb(var(--v-theme-secondary));
  }
</style>
