<script setup lang="ts">
  // Every boundary of the model in one table, nested as on the canvas: its trust zone, where that zone comes from, its
  // role and its approved channels. All but "Set by" is edited here, one by one or a zone on all the ticked rows;
  // nothing is stored before Save, and every way out asks first while there are unsaved changes.
  import { computed, nextTick, ref } from 'vue'
  import type { Conduit, Zone } from '@dethernety/dt-core'
  import { useLinkLeaveCheck } from '@/composables/useLinkLeaveGuard'
  import { useZoningEdits } from '@/composables/useZoningEdits'
  import { useFlowStore } from '@/stores/flowStore'
  import { buildBoundaryTree, type BoundaryTreeNode } from '@/utils/boundaryTree'
  import type { EffectiveZone } from '@/utils/effectiveZone'
  import { ROLE_LABEL, ROLE_ORDER, ZONE_CHOICES, ZONE_LABEL, zoneOfChoice, type Role, type ZoneChoice } from '@/utils/zoneColor'
  import ChannelDialog from '@/components/DataFlow/BoundaryPicker/ChannelDialog.vue'
  import ZoneSelect from '@/components/DataFlow/BoundaryZoning/ZoneSelect.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import FilterSearch from '@/components/ListPage/FilterSearch.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'

  // open-boundary: a boundary's name was followed, for its Zoning tab; the dialog closes after it.
  const emit = defineEmits<{ close: [], 'open-boundary': [boundaryId: string] }>()

  const flowStore = useFlowStore()
  const {
    zoneOf, roleOf, effectiveZone, conduitsOf, setZone, setRole, addChannels, removeChannel,
    changed, count, dirty, revert, saving, save,
  } = useZoningEdits()

  const plural = (n: number) => `${n} ${n === 1 ? 'boundary' : 'boundaries'}`

  // THE ROWS.
  interface Row {
    id: string
    name: string
    /** The boundary's own zone; null when it has none. */
    own: Zone | null
    zone: EffectiveZone
    role: Role
    channels: number
    /** No zone of its own, and none to inherit. */
    unset: boolean
  }
  const rows = computed<Row[]>(() => flowStore.allBoundaries().map(boundary => {
    const zone = effectiveZone(boundary.id)
    return {
      id: boundary.id,
      name: (boundary.data?.label as string) || boundary.id,
      own: zoneOf(boundary.id),
      zone,
      role: roleOf(boundary.id),
      channels: conduitsOf(boundary.id).length,
      unset: zone.source === 'default',
    }
  }))
  const unsetCount = computed(() => rows.value.filter(row => row.unset).length)

  // THE LIST: nested, or flat while it is filtered or searched. "Not set" keeps a row until its new zone is saved, so
  // that a row never goes away under the pointer.
  const view = ref<'all' | 'unset'>('all')
  const search = ref('')
  const viewOptions = computed(() => [
    { value: 'all', title: `All · ${rows.value.length}` },
    { value: 'unset', title: `Not set · ${unsetCount.value}` },
  ])
  const flat = computed(() => view.value === 'unset' || search.value.trim() !== '')

  const collapsed = ref<Set<string>>(new Set())
  const toggle = (id: string) => {
    const next = new Set(collapsed.value)
    if (!next.delete(id)) next.add(id)
    collapsed.value = next
  }

  interface ShownRow extends Row {
    depth: number
    parent: boolean
    /** How many boundaries without a zone a folded row hides. */
    unsetInside: number
  }
  const shownRows = computed<ShownRow[]>(() => {
    if (flat.value) {
      const text = search.value.trim().toLowerCase()
      return rows.value
        .filter(row => view.value === 'all' || row.unset || flowStore.effectiveZone(row.id).source === 'default')
        .filter(row => row.name.toLowerCase().includes(text))
        .map(row => ({ ...row, depth: 0, parent: false, unsetInside: 0 }))
    }
    const byId = new Map(rows.value.map(row => [row.id, row]))
    const unsetIn = (node: BoundaryTreeNode): number =>
      node.children.reduce((sum, child) => sum + (byId.get(child.id)?.unset ? 1 : 0) + unsetIn(child), 0)
    const shown: ShownRow[] = []
    const walk = (node: BoundaryTreeNode, depth: number) => {
      const row = byId.get(node.id)
      if (!row) return
      const folded = collapsed.value.has(node.id)
      shown.push({ ...row, depth, parent: node.children.length > 0, unsetInside: folded ? unsetIn(node) : 0 })
      if (!folded) node.children.forEach(child => walk(child, depth + 1))
    }
    buildBoundaryTree(flowStore.allBoundaries(), flowStore.defaultBoundaryId ?? '').forEach(node => walk(node, 0))
    return shown
  })
  const empty = computed(() => {
    if (rows.value.length === 0) return { icon: 'mdi-select-off', title: 'This model has no boundaries yet.' }
    if (search.value.trim() !== '') return { icon: 'mdi-magnify', title: 'No boundary matches the search.' }
    return { icon: 'mdi-check', title: 'Every boundary has a zone, its own or an inherited one.' }
  })

  // A ROW'S WORDS.
  const setBy = (row: Row): string => {
    if (row.unset) return `Not set, read as ${ZONE_LABEL[row.zone.zone]}`
    if (row.zone.source === 'declared') return 'This boundary'
    return `Inherited from ${flowStore.boundaryById(row.zone.from ?? '')?.data?.label || 'the parent'}`
  }

  const roleChoices = ROLE_ORDER.map(role => ({ title: ROLE_LABEL[role], value: role }))

  // THE TICKED ROWS. A ticked row stays ticked when it is folded or filtered away, and the count says so.
  const ticked = ref<Set<string>>(new Set())
  const tickedRows = computed(() => rows.value.filter(row => ticked.value.has(row.id)))
  const tickedShown = computed(() => shownRows.value.filter(row => ticked.value.has(row.id)).length)
  const tickedText = computed(() => {
    const hidden = tickedRows.value.length - tickedShown.value
    return `${tickedRows.value.length} selected${hidden > 0 ? ` (${hidden} not shown)` : ''}`
  })
  const allTicked = computed(() => shownRows.value.length > 0 && tickedShown.value === shownRows.value.length)
  const tick = (ids: string[], on: boolean) => {
    const next = new Set(ticked.value)
    ids.forEach(id => (on ? next.add(id) : next.delete(id)))
    ticked.value = next
  }

  // THE EDITS.
  const saveError = ref('')
  const savedText = ref('')
  const clearSaid = () => {
    saveError.value = ''
    savedText.value = ''
  }
  const onZone = (id: string, zone: Zone | null) => {
    clearSaid()
    setZone([id], zone)
  }
  const onRole = (id: string, role: Role) => {
    clearSaid()
    setRole(id, role)
  }
  const onZoneOnTicked = (choice: ZoneChoice) => {
    clearSaid()
    setZone(tickedRows.value.map(row => row.id), zoneOfChoice(choice))
    ticked.value = new Set()
  }
  // The boundary whose channels are open, and whether it had any then: the dialog shows those first.
  const channelsOf = ref<{ id: string, any: boolean } | null>(null)
  const onChannels = (row: Row) => {
    channelsOf.value = { id: row.id, any: row.channels > 0 }
  }
  const onAddChannels = (channels: Conduit[]) => {
    clearSaid()
    if (channelsOf.value) addChannels(channelsOf.value.id, channels)
  }
  const onRemoveChannel = (channel: Pick<Conduit, 'peerId' | 'direction'>) => {
    clearSaid()
    if (channelsOf.value) removeChannel(channelsOf.value.id, channel)
  }
  const onRevert = () => {
    clearSaid()
    revert()
  }
  const hint = computed(() => (dirty.value ? `${plural(count.value)} changed` : savedText.value || 'No changes to save'))

  /** True when everything was saved. A boundary that could not be saved stays changed, for another try. */
  const onSave = async (): Promise<boolean> => {
    if (saving.value || !dirty.value) return true
    clearSaid()
    const { saved, failed } = await save()
    if (failed > 0) saveError.value = `${plural(failed)} could not be saved. Try again.`
    else savedText.value = `${plural(saved)} saved`
    return failed === 0
  }

  // THE WAYS OUT.
  const pending = ref<(() => void) | null>(null)
  let returnFocus: Element | null = null
  const guard = (run: () => void) => {
    if (saving.value) return
    if (!dirty.value) return run()
    returnFocus = document.activeElement
    pending.value = run
  }
  const requestClose = () => guard(() => emit('close'))
  const onName = (id: string) => guard(() => emit('open-boundary', id))
  const keepEditing = async () => {
    pending.value = null
    await nextTick()
    if (returnFocus instanceof HTMLElement) returnFocus.focus()
  }
  const discardAndRun = () => {
    const run = pending.value
    pending.value = null
    revert()
    run?.()
  }
  const saveAndRun = async () => {
    const run = pending.value
    const all = await onSave()
    pending.value = null
    if (all) run?.()
  }
  // Leaving the editor's route: the editor's guard asks here first.
  useLinkLeaveCheck({ saving, dirty, ask: guard })
</script>

<template>
  <v-dialog
    aria-labelledby="zoning-overview-title"
    class="rounded-lg"
    :close-on-back="false"
    height="85vh"
    :model-value="true"
    :persistent="dirty || saving"
    width="90vw"
    @click:outside="requestClose"
    @keydown.esc="requestClose"
    @update:model-value="(open: boolean) => { if (!open) requestClose() }"
  >
    <v-card class="d-flex flex-column overflow-hidden pa-0 ma-0 rounded-lg boundary-zoning-overview">
      <DialogBanner
        :close-disabled="saving"
        :dirty="dirty"
        icon="mdi-shield-lock-outline"
        title="Zoning overview"
        title-id="zoning-overview-title"
        @close="requestClose"
      />

      <div class="zoning-bar">
        <SegmentedControl
          label="Show the boundaries"
          :model-value="view"
          :options="viewOptions"
          @update:model-value="view = $event as 'all' | 'unset'"
        />
        <FilterSearch v-model="search" label="Search boundaries" />
        <v-spacer />
        <template v-if="tickedRows.length > 0">
          <span aria-live="polite" class="zoning-ticked">{{ tickedText }}</span>
          <v-menu location="bottom end">
            <template #activator="{ props: menuProps }">
              <v-btn
                v-bind="menuProps"
                append-icon="mdi-menu-down"
                class="zoning-set"
                color="secondary"
                :disabled="saving"
                height="32"
                variant="outlined"
              >Set zone</v-btn>
            </template>
            <v-list density="compact">
              <template v-for="choice in ZONE_CHOICES" :key="choice.title">
                <v-list-subheader v-if="choice.type === 'subheader'">{{ choice.title }}</v-list-subheader>
                <v-list-item
                  v-else
                  class="zoning-set-choice"
                  :subtitle="choice.subtitle"
                  :title="choice.title"
                  @click="onZoneOnTicked(choice.value!)"
                />
              </template>
            </v-list>
          </v-menu>
        </template>
      </div>

      <DialogBody fill flush>
        <StateBlock v-if="shownRows.length === 0" :icon="empty.icon" :title="empty.title" />
        <!-- Only the rows scroll: the column headers stay in view. -->
        <v-table v-else class="zoning-table" density="compact" fixed-header>
          <colgroup>
            <col class="zoning-col-tick">
            <col>
            <col class="zoning-col-zone">
            <col class="zoning-col-from">
            <col class="zoning-col-role">
            <col class="zoning-col-channels">
          </colgroup>
          <thead>
            <tr>
              <th scope="col">
                <v-checkbox-btn
                  aria-label="Select all the boundaries shown"
                  density="compact"
                  :indeterminate="tickedShown > 0 && !allTicked"
                  :model-value="allTicked"
                  @update:model-value="tick(shownRows.map(row => row.id), !allTicked)"
                />
              </th>
              <th scope="col">Boundary</th>
              <th scope="col">Trust zone</th>
              <th scope="col">Set by</th>
              <th scope="col">Role</th>
              <th scope="col">Channels</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in shownRows"
              :key="row.id"
              :class="['zoning-row', { 'zoning-row--changed': changed(row.id) }]"
              :data-id="row.id"
            >
              <td>
                <v-checkbox-btn
                  :aria-label="`Select ${row.name}`"
                  density="compact"
                  :model-value="ticked.has(row.id)"
                  @update:model-value="tick([row.id], !ticked.has(row.id))"
                />
              </td>
              <td>
                <div class="zoning-name" :style="{ paddingInlineStart: `${row.depth * 22}px` }">
                  <button
                    v-if="row.parent"
                    :aria-expanded="!collapsed.has(row.id)"
                    :aria-label="`Boundaries inside ${row.name}`"
                    class="zoning-twisty"
                    type="button"
                    @click="toggle(row.id)"
                  ><v-icon :icon="collapsed.has(row.id) ? 'mdi-chevron-right' : 'mdi-chevron-down'" size="small" /></button>
                  <span v-else-if="!flat" class="zoning-twisty" />
                  <button class="zoning-link text-truncate" :title="row.name" type="button" @click="onName(row.id)">{{ row.name }}</button>
                  <span v-if="row.unsetInside > 0" class="zoning-unset zoning-unset-inside" title="Boundaries inside without a zone"><v-icon aria-hidden="true" icon="mdi-circle-outline" size="x-small" />{{ row.unsetInside }} not set<span class="zoning-sr"> inside</span></span>
                  <span v-if="changed(row.id)" class="zoning-sr">Changed, not saved</span>
                </div>
              </td>
              <td>
                <ZoneSelect
                  :aria-label="`Trust zone of ${row.name}`"
                  class="zoning-field zoning-zone"
                  density="compact"
                  :disabled="saving"
                  :own="row.own"
                  variant="outlined"
                  :zone="row.zone"
                  @update:own="onZone(row.id, $event)"
                />
              </td>
              <td>
                <span
                  :class="['zoning-from', 'text-truncate', { 'zoning-unset': row.unset, 'text-medium-emphasis': row.zone.source === 'inherited' }]"
                  :title="setBy(row)"
                ><v-icon v-if="row.unset" aria-hidden="true" icon="mdi-circle-outline" size="x-small" />{{ setBy(row) }}</span>
              </td>
              <td>
                <v-select
                  :aria-label="`Role of ${row.name}`"
                  class="zoning-field zoning-role"
                  density="compact"
                  :disabled="saving"
                  hide-details
                  :items="roleChoices"
                  :model-value="row.role"
                  variant="outlined"
                  @update:model-value="onRole(row.id, $event as Role)"
                >
                  <template #selection="{ item }">
                    <span :class="['text-truncate', { 'zoning-soft': row.role === 'UNDECIDED' }]">{{ item.title }}</span>
                  </template>
                </v-select>
              </td>
              <td>
                <button
                  :aria-label="row.channels > 0 ? `${row.channels} approved ${row.channels === 1 ? 'channel' : 'channels'} of ${row.name}` : `Add an approved channel to ${row.name}`"
                  class="zoning-link zoning-channels"
                  :disabled="saving"
                  type="button"
                  @click="onChannels(row)"
                >{{ row.channels || 'Add' }}</button>
              </td>
            </tr>
          </tbody>
        </v-table>
      </DialogBody>

      <DialogFoot
        :error="saveError"
        :hint="hint"
        :main-disabled="!dirty"
        main-icon="mdi-content-save-outline"
        :saving="saving"
        @cancel="requestClose"
        @main="onSave"
      >
        <template #end>
          <v-btn
            v-if="dirty"
            class="zoning-revert"
            color="secondary"
            :disabled="saving"
            prepend-icon="mdi-undo"
            variant="text"
            @click="onRevert"
          >Revert</v-btn>
        </template>
      </DialogFoot>
    </v-card>
  </v-dialog>

  <ChannelDialog
    v-if="channelsOf"
    :current-boundary-id="channelsOf.id"
    :existing-conduits="conduitsOf(channelsOf.id)"
    :role-of="roleOf"
    :show-approved="channelsOf.any"
    :zone-of="effectiveZone"
    @add="onAddChannels"
    @close="channelsOf = null"
    @remove="onRemoveChannel"
  />

  <UnsavedChangesPrompt
    changes="zoning changes"
    :detail="`${plural(count)} changed`"
    :saving="saving"
    :show="pending !== null"
    @discard="discardAndRun"
    @keep-editing="keepEditing"
    @save-and-close="saveAndRun"
  />
</template>

<style scoped>
  .zoning-bar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    min-height: 32px;
    margin: 12px 16px 0;
  }
  .zoning-ticked {
    font-size: 0.8125rem;
    opacity: 0.7;
  }

  .zoning-table {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }
  .zoning-table :deep(.v-table__wrapper) {
    flex: 1 1 auto;
    min-height: 0;
  }
  .zoning-table :deep(table) {
    min-width: 1140px;
    table-layout: fixed;
  }
  .zoning-table :deep(th),
  .zoning-table :deep(td) {
    padding: 0 8px !important;
    white-space: nowrap;
  }
  .zoning-table :deep(tbody td) {
    height: 44px !important;
  }
  .zoning-col-tick { width: 48px; }
  .zoning-col-zone { width: 325px; }
  .zoning-col-from { width: 280px; }
  .zoning-col-role { width: 305px; }
  .zoning-col-channels { width: 96px; }

  .zoning-row:hover {
    background: rgba(var(--v-theme-on-surface), 0.04);
  }
  /* The bar of an unsaved row, as in Data holdings. */
  .zoning-row--changed > :first-child {
    box-shadow: inset 3px 0 0 rgb(var(--v-theme-warning));
  }

  .zoning-name {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .zoning-twisty {
    flex: 0 0 24px;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: inherit;
  }
  button.zoning-twisty {
    cursor: pointer;
  }
  .zoning-link {
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .zoning-link:hover,
  .zoning-link:focus-visible {
    text-decoration: underline;
  }
  .zoning-link:focus-visible,
  .zoning-twisty:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .zoning-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }

  .zoning-from {
    display: block;
  }
  .zoning-unset {
    color: rgb(var(--v-theme-warning));
  }
  .zoning-unset .v-icon {
    margin-inline-end: 6px;
  }
  .zoning-unset-inside {
    flex: none;
    margin-inline-start: 8px;
    font-size: 0.8125rem;
  }

  /* A field reads as text until its row is pointed at or it has focus. */
  .zoning-field {
    margin-inline-start: -9px;
  }
  .zoning-field :deep(.v-field) {
    --v-field-padding-start: 8px;
    --v-field-padding-end: 4px;
    font-size: 0.875rem;
  }
  .zoning-field :deep(.v-field__input) {
    min-height: 32px;
    padding-block: 0;
    font-size: inherit;
    flex-wrap: nowrap;
  }
  .zoning-field :deep(.v-select__selection) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }
  .zoning-row:not(:hover) .zoning-field:not(:focus-within) :deep(.v-field__outline),
  .zoning-row:not(:hover) .zoning-field:not(:focus-within) :deep(.v-field__append-inner) {
    opacity: 0;
  }
  .zoning-soft {
    font-style: italic;
    opacity: 0.8;
  }

  .zoning-sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
