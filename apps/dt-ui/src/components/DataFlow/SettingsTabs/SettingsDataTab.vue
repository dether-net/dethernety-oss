<script setup lang="ts">
  import { computed, nextTick, ref, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { useFlowStore } from '@/stores/flowStore'
  import DataItemEditor, { type DataItemEditorOpen } from '@/components/Dialogs/DataFlow/DataItemEditor.vue'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import LinkValueCell from '@/components/DataFlow/SettingsTabs/LinkValueCell.vue'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import { holderTypeOf, useLinkValuesStore, type LinkColumn, type LinkValuesRequest } from '@/stores/linkValuesStore'
  import type { HoldingsView } from '@/utils/editorLink'

  // Interfaces
  interface DataItem {
    id: string;
    name?: string;
    description?: string;
    dataClass?: {
      id: string;
      name: string;
    } | null;
  }

  /** Where a link lands on this tab: its own items, on one item. A new object for every link, even an identical one. */
  export interface DataTabRequest {
    filter?: 'own';
    itemId?: string;
    seq: number;
  }

  // Props
  interface Props {
    selectedItem: Node | Edge | null;
    selectedDataItemIds: string[];
    request?: DataTabRequest | null;
  }

  const props = defineProps<Props>()

  // Emits
  const emit = defineEmits<{
    'update:selectedDataItemIds': [value: string[]];
    'redirect:issue': [];
    'update:snackBar': [payload: { show: boolean; message: string; color: string }];
    'open-link-values': [request: LinkValuesRequest];
    // A holder's name in an item's holders list: Data holdings on that holding, once the window lets it go.
    'open-holdings': [view: HoldingsView];
    'request-applied': [];
  }>()
  const onOpenHolding = (target: { itemId: string, holderId: string }) =>
    emit('open-holdings', { group: 'item', itemId: target.itemId, holderId: target.holderId })

  // Stores
  const flowStore = useFlowStore()
  const linkValuesStore = useLinkValuesStore()

  // Link fields: one column per field a loaded module contributes, for a holder (a component or a boundary) only.
  const linkColumns = computed((): LinkColumn[] => linkValuesStore.columnsFor(props.selectedItem))
  const holderNode = computed((): Node | null =>
    holderTypeOf(props.selectedItem) !== null ? props.selectedItem as Node : null,
  )
  const holderName = computed((): string =>
    holderNode.value ? linkValuesStore.holderName(holderNode.value.id, 'this element') : 'this element',
  )
  const isTicked = (itemId: string): boolean => props.selectedDataItemIds.includes(itemId)
  const gapCount = computed(() => linkValuesStore.gapItemIds(holderNode.value, props.selectedDataItemIds).length)
  const linkReadFailed = computed(() => holderNode.value !== null && linkValuesStore.status === 'error')
  const openLinkValues = (request: LinkValuesRequest) => emit('open-link-values', request)

  // Data table headers. The table lays out at fixed widths, so one item is one row and nothing scrolls sideways:
  // every column but Description is sized for the editor's monospace font, and Name and Class take the room a link
  // column would. Description has no width and no minimum of its own, so it takes only the room left.
  const dataTableHeaders = computed(() => {
    const withLinks = linkColumns.value.length > 0
    return [
      // The select cell, header and body, is padded less: see .st-cell-select.
      { key: 'data-table-select', width: 36, cellProps: { class: 'st-cell-select' }, headerProps: { class: 'st-cell-select' } },
      { title: 'Name', key: 'name', width: withLinks ? 165 : 185 },
      { title: 'Description', key: 'description', minWidth: 0 },
      { title: 'Class', key: 'class', width: withLinks ? 112 : 150 },
      ...linkColumns.value.map(column => ({
        title: column.title,
        key: column.key,
        sortable: false,
        // The longest short label shows whole beside the cell's own padding and button.
        width: 200,
      })),
      // No actions column: the item's name opens it, and its Data dialog has Delete and the new issue.
    ]
  })

  const gapTooltip = computed(() => gapCount.value === 1
    ? '1 item has holding details not recorded or incomplete'
    : `${gapCount.value} items have holding details not recorded or incomplete`)

  // Data-related refs
  const dataSearch = ref('')
  // Filter mode controls which slice of dataItems shows in the table:
  //   'all'     — every data item in the model
  //   'related' — own + items on any edge incident to this element (default)
  //   'own'     — only items already linked to this element
  type DataFilterMode = 'all' | 'related' | 'own'
  const dataFilterMode = ref<DataFilterMode>('related')
  const filterModes: { value: DataFilterMode, title: string }[] = [
    { value: 'all', title: 'All' },
    { value: 'related', title: 'Related' },
    { value: 'own', title: 'Own' },
  ]

  // Type guards
  const isNode = (item: Node | Edge | null): item is Node => {
    return item !== null && typeof item === 'object' && 'type' in item && 'position' in item
  }

  const isEdge = (item: Node | Edge | null): item is Edge => {
    return item !== null && typeof item === 'object' && 'source' in item && 'target' in item
  }

  // Computed properties
  const searchMatches = computed(() => (dataItem: DataItem) => {
    const searchTerm = dataSearch.value.toLowerCase()
    const nameMatches = (dataItem.name ?? '').toLowerCase().includes(searchTerm)
    const descriptionMatches = (dataItem.description ?? '').toLowerCase().includes(searchTerm)
    const classMatch = (dataItem.dataClass?.name ?? '').toLowerCase().includes(searchTerm)
    return nameMatches || descriptionMatches || classMatch
  })

  const filterModeMatches = computed(() => (dataItem: DataItem) => {
    if (dataFilterMode.value === 'all') return true

    const ownIds = Array.isArray(props.selectedItem?.data?.dataItems)
      ? props.selectedItem!.data!.dataItems as string[]
      : []
    const isOwn = ownIds.includes(dataItem.id)

    if (dataFilterMode.value === 'own') return isOwn
    if (isOwn) return true

    // 'related' — own + any data item on an edge incident to this element.
    // For a node: edges arriving at OR leaving the node. For an edge:
    // dataItems held by the edge's source or target node.
    if (isNode(props.selectedItem) && props.selectedItem?.id) {
      const nodeId = props.selectedItem.id
      return flowStore.edges.some(e =>
        (e.target === nodeId || e.source === nodeId) &&
        Array.isArray(e.data?.dataItems) &&
        e.data.dataItems.includes(dataItem.id)
      )
    }

    if (isEdge(props.selectedItem) && props.selectedItem?.id) {
      const edge = props.selectedItem as Edge
      return flowStore.nodes.some(n =>
        (edge.source === n.id || edge.target === n.id) &&
        Array.isArray(n.data?.dataItems) &&
        n.data.dataItems.includes(dataItem.id)
      )
    }

    return false
  })

  const filteredDataItems = computed((): DataItem[] => {
    return flowStore.dataItems.filter(dataItem => {
      return filterModeMatches.value(dataItem) && searchMatches.value(dataItem)
    })
  })

  // The table's page and sort, bound so a link can land on the page of its item: the page is counted in the list's own
  // order, so a link takes away a sort the person chose.
  const page = ref(1)
  const pageSize = ref(5)
  const sortBy = ref<{ key: string, order?: boolean | 'asc' | 'desc' }[]>([])

  // A link that lands here: no search, the holder's own items, the item's page, its row marked until the next key or
  // pointer press, and focus on its first link cell. Immediate, because the tab mounts only once it is first shown,
  // with the request already set; every new request object applies, even an identical one.
  const root = ref<HTMLElement | null>(null)
  const linkedItemId = ref<string | null>(null)
  const rowProps = ({ item }: { item: DataItem }) => (item.id === linkedItemId.value ? { class: 'data-row--linked' } : {})
  const clearLinked = () => { linkedItemId.value = null }
  watch(() => props.request, async request => {
    if (!request) return
    dataSearch.value = ''
    sortBy.value = []
    if (request.filter === 'own') dataFilterMode.value = 'own'
    const index = request.itemId ? filteredDataItems.value.findIndex(item => item.id === request.itemId) : -1
    const size = pageSize.value > 0 ? pageSize.value : filteredDataItems.value.length || 1
    page.value = index >= 0 ? Math.floor(index / size) + 1 : 1
    linkedItemId.value = index >= 0 ? request.itemId! : null
    emit('request-applied')
    await nextTick()
    const cells = [...(root.value?.querySelectorAll<HTMLElement>('[data-link-opener="cell"]') ?? [])]
    const cell = linkedItemId.value ? cells.find(el => el.dataset.itemId === linkedItemId.value) : undefined
    ;(cell ?? root.value)?.focus()
  }, { immediate: true })

  // Methods
  const updateSelectedDataItemIds = (value: string[]) => {
    emit('update:selectedDataItemIds', value)
  }

  // The item's Data dialog, and its Delete, in the shared editor.
  const editor = ref<{ open: (args: DataItemEditorOpen) => void } | null>(null)
  const addDataItem = () => editor.value?.open({ action: 'create', itemId: null })
  const editDataItem = (id: string) => {
    if (id) editor.value?.open({ action: 'edit', itemId: id })
  }

  const onEditorClosed = () => {
    dataSearch.value = ''
  }

  /** The row names on screen, in the table's order. */
  const shownNames = (): HTMLElement[] => [...(root.value?.querySelectorAll<HTMLElement>('.name-link[data-item-id]') ?? [])]

  // Where focus goes once a deleted item is gone, chosen while its row is still shown: the next row's name, else the
  // previous row's, else New data item.
  let focusAfterDelete: string | null = null
  const onItemDeleting = (itemId: string) => {
    const ids = shownNames().map(el => el.dataset.itemId ?? '')
    const at = ids.indexOf(itemId)
    focusAfterDelete = at === -1 ? null : (ids[at + 1] ?? ids[at - 1] ?? null)
  }
  const onItemDeleted = async () => {
    const focusId = focusAfterDelete
    focusAfterDelete = null
    await nextTick()
    const target = (focusId ? shownNames().find(el => el.dataset.itemId === focusId) : null)
      ?? root.value?.querySelector<HTMLElement>('.data-add')
    target?.focus()
  }
</script>

<template>
  <div
    ref="root"
    class="data-tab st-tab"
    tabindex="-1"
    @keydown.capture="clearLinked"
    @pointerdown.capture="clearLinked"
  >
    <!-- The tab is a row: the toolbar over the table, and beside them a column of its own for the expanded view's
         button, so it never covers a column. -->
    <div v-if="selectedItem" class="data-main st-main">
      <v-alert
        v-if="linkReadFailed"
        class="mb-1 link-read-alert"
        density="compact"
        type="warning"
        variant="tonal"
      >
        Holding details could not be read.
        <v-btn class="ml-2 link-read-retry" size="small" variant="text" @click="linkValuesStore.reload()">Try again</v-btn>
      </v-alert>
      <div class="data-toolbar st-toolbar">
        <v-text-field
          v-model="dataSearch"
          append-inner-icon="mdi-magnify"
          aria-label="Search data items"
          class="data-search"
          density="compact"
          hide-details
          placeholder="Search"
          variant="outlined"
        />
        <SegmentedControl
          class="data-seg"
          label="Show"
          :model-value="dataFilterMode"
          :options="filterModes"
          @update:model-value="dataFilterMode = $event as DataFilterMode"
        />
        <v-tooltip v-if="gapCount > 0" location="top" :text="gapTooltip">
          <template #activator="{ props: gapProps }">
            <v-btn
              v-bind="gapProps"
              class="link-gap-button text-none"
              color="warning"
              data-link-opener="gap"
              prepend-icon="mdi-circle-outline"
              size="small"
              variant="tonal"
              @click="openLinkValues({ filter: 'not-recorded', opener: { kind: 'gap' } })"
            >{{ gapCount }} not recorded</v-btn>
          </template>
        </v-tooltip>
        <!-- 40px round, as the expanded view's button beside the table: a size in pixels, which the app's global density
             does not shrink. -->
        <v-btn
          aria-label="New data item"
          class="data-add"
          color="secondary"
          icon="mdi-plus"
          size="40"
          variant="outlined"
          @click="addDataItem"
        />
      </div>
      <v-data-table
        v-model:items-per-page="pageSize"
        v-model:page="page"
        v-model:sort-by="sortBy"
        class="st-table"
        density="compact"
        fixed-header
        :headers="dataTableHeaders"
        hide-default-footer
        item-key="id"
        :items="filteredDataItems"
        :model-value="selectedDataItemIds"
        :row-props="rowProps"
        show-select
        @update:model-value="updateSelectedDataItemIds"
      >
        <!-- A row's box shows whether the element holds the item, and nothing else: an untick only asks first, so the box
             stays ticked until the element's list changes, and a cancelled question leaves it as it was. Vuetify's own
             box keeps a state of its own once clicked. Its label is Vuetify's own, as the app is in English.
             The click toggles, with its row and the click itself, so a shift-click ticks or unticks a range, as Vuetify's
             own box does; the empty update listener keeps the box drawn from the list alone (with none, Vuetify's box
             keeps a state of its own). -->
        <template #item.data-table-select="{ internalItem, index, isSelected, toggleSelect }">
          <v-checkbox-btn
            aria-label="Select row"
            density="compact"
            :model-value="isSelected(internalItem)"
            @click.stop="toggleSelect(internalItem, index, $event)"
            @update:model-value="() => {}"
          />
        </template>
        <!-- The item's name opens it in the Data dialog: a button of its own, not the row, whose checkbox and link cells
             keep their own actions. -->
        <template #item.name="{ item }">
          <v-tooltip v-if="item.name" location="top" :text="item.name">
            <template #activator="{ props: nameProps }">
              <button
                v-bind="nameProps"
                :aria-label="`Edit ${item.name}`"
                class="d-block text-truncate name-link"
                :data-item-id="item.id"
                type="button"
                @click="editDataItem(item.id)"
              >{{ item.name }}</button>
            </template>
          </v-tooltip>
          <button
            v-else
            aria-label="Edit Untitled data item"
            class="d-block text-truncate name-link name-link--untitled"
            :data-item-id="item.id"
            type="button"
            @click="editDataItem(item.id)"
          >Untitled</button>
        </template>
        <template v-for="column in linkColumns" :key="column.key" #[`header.${column.key}`]>
          <v-tooltip location="top" :text="column.tooltip">
            <template #activator="{ props: headingProps }">
              <span v-bind="headingProps" :aria-label="column.tooltip" class="link-heading">{{ column.title }}</span>
            </template>
          </v-tooltip>
        </template>
        <template v-for="column in linkColumns" :key="column.key" #[`item.${column.key}`]="{ item }">
          <LinkValueCell
            v-if="holderNode && isTicked(item.id)"
            :column="column"
            :holder-name="holderName"
            :item-id="item.id"
            :item-name="item.name || item.id"
            :state="linkValuesStore.cellState(holderNode, item.id, column)"
            @open="openLinkValues({ itemId: item.id, opener: { kind: 'cell', key: column.key } })"
          />
        </template>
        <template #item.description="{ item }">
          <DescriptionCell :text="item.description" />
        </template>
        <!-- A chip only for a class with a name: an item with none says so in plain text, never as an empty chip. -->
        <template #item.class="{ item }">
          <v-chip
            v-if="item.dataClass?.name"
            class="data-class-chip"
            size="small"
            :title="item.dataClass.name"
          ><span class="text-truncate">{{ item.dataClass.name }}</span></v-chip>
          <span v-else class="data-no-class text-medium-emphasis">No class</span>
        </template>
        <template #bottom>
          <SettingsTablePager v-model:items-per-page="pageSize" v-model:page="page" :length="filteredDataItems.length" />
        </template>
      </v-data-table>
    </div>
    <div v-if="selectedItem && linkColumns.length > 0" class="data-expand-col st-aside">
      <v-tooltip location="top" text="Open expanded view of holdings">
        <template #activator="{ props: expandProps }">
          <v-btn
            v-bind="expandProps"
            aria-label="Open expanded view of holdings"
            class="link-expand"
            color="secondary"
            data-link-opener="expand"
            icon="mdi-window-maximize"
            size="40"
            variant="text"
            @click="openLinkValues({ opener: { kind: 'expand' } })"
          />
        </template>
      </v-tooltip>
    </div>

    <DataItemEditor
      ref="editor"
      holding-links
      @closed="onEditorClosed"
      @open-holding="onOpenHolding"
      @deleted="onItemDeleted"
      @deleting="onItemDeleting"
      @redirect:issue="emit('redirect:issue')"
      @update:snack-bar="emit('update:snackBar', $event)"
    />
  </div>
</template>

<!-- The layout the settings tabs share: the 300px frame, the toolbar, the expanded view's column, and the table. With
     the read alert shown, three rows fit. -->
<style scoped src="./settingsTable.css"></style>

<style scoped>
  .data-search {
    flex: 1 1 auto;
    min-width: 120px;
  }
  .data-add {
    flex: none;
  }
  /* A tight chip, so a short class name shows whole in its column; the full name is in its tooltip. */
  .data-class-chip {
    max-width: 100%;
    padding: 0 8px;
    font-size: 11.5px;
  }
  /* The chip's content is an inline flex box: it shrinks, and the name in it is cut, only with no minimum width. */
  .data-class-chip :deep(.v-chip__content) {
    min-width: 0;
  }
  /* The tab takes focus only as a fallback: a ring for the keyboard, none for a click. */
  .data-tab:focus {
    outline: none;
  }
  .data-tab:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: 2px;
  }
  /* The row a link landed on, until the next key or pointer press: a bar at its start and a tint, both in the
     on-surface colour, so it shows in the light theme as in the dark. */
  .data-tab :deep(.data-row--linked) {
    background: rgba(var(--v-theme-on-surface), 0.12);
    box-shadow: inset 3px 0 0 rgb(var(--v-theme-on-surface));
  }
  /* The item's name, a link to its Data dialog: in the secondary colour at 500, underlined only on hover and focus. */
  .name-link {
    max-width: 100%;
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
  .name-link:hover,
  .name-link:focus-visible {
    text-decoration: underline;
  }
  .name-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: 2px;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: there the name takes the on-surface colour,
     underlined so it still reads as a link. */
  .v-theme--light .name-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* Untitled is not a name: medium emphasis, not the secondary colour, in either theme. */
  .name-link.name-link--untitled {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    font-style: italic;
    font-weight: 400;
  }
  .link-heading {
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
