<script setup lang="ts">
  // A boundary's zoning: its trust zone, role and business function, and beside them the channels approved for it. The
  // settings window owns the values and saves them; every edit here hands the whole of them back.
  import { computed, nextTick, ref } from 'vue'
  import type { Conduit, ConduitDirection, Plane, Zone } from '@dethernety/dt-core'
  import ChannelDialog from '@/components/DataFlow/BoundaryPicker/ChannelDialog.vue'
  import ZoneSelect from '@/components/DataFlow/BoundaryZoning/ZoneSelect.vue'
  import DefinitionBox from '@/components/DataFlow/ClassPicker/DefinitionBox.vue'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import { useFlowStore } from '@/stores/flowStore'
  import type { CanvasNode as Node } from '@/utils/canvasModel'
  import { resolveEffectiveZone, type EffectiveZone } from '@/utils/effectiveZone'
  import { planesToRole, ROLE_HINT, ROLE_LABEL, ROLE_ORDER, roleToPlanes, ZONE_HINT, ZONE_LABEL, zonePill, type Role } from '@/utils/zoneColor'

  interface ZoningBuffer {
    zone: Zone | null
    domains: string[]
    planes: Plane[]
    conduits: Conduit[]
  }
  const props = defineProps<{ zoning: ZoningBuffer, boundaryId: string }>()
  const emit = defineEmits<{ 'update:zoning': [value: ZoningBuffer] }>()

  const flowStore = useFlowStore()
  const patch = (change: Partial<ZoningBuffer>) => emit('update:zoning', { ...props.zoning, ...change })
  const labelOf = (id: string) => flowStore.boundaryById(id)?.data?.label as string | undefined

  // THE ZONE, over what is not saved yet: a zone just taken away shows at once what the boundary inherits.
  const zoneOf = (id: string): EffectiveZone => resolveEffectiveZone(id, (at): Node | null => {
    const node = flowStore.boundaryById(at)
    if (!node || at !== props.boundaryId) return node ?? null
    return { ...node, data: { ...node.data, zone: props.zoning.zone } } as Node
  }, flowStore.defaultBoundaryId || '')
  const zone = computed(() => zoneOf(props.boundaryId))
  const zoneHint = computed(() => {
    const { source, from, zone: at } = zone.value
    if (source === 'declared') return ZONE_HINT[at]
    if (source === 'default') return `Not set, read as ${ZONE_LABEL[at]}`
    return `Inherited from ${labelOf(from ?? '') || 'the parent'}. ${ZONE_HINT[at]}`
  })

  // THE ROLE AND THE BUSINESS FUNCTION
  const role = computed<Role>(() => planesToRole(props.zoning.planes))
  const roleChoices = ROLE_ORDER.map(value => ({ title: ROLE_LABEL[value], value, props: { subtitle: ROLE_HINT[value] } }))
  // The functions of the other boundaries, by name, are offered with the boundaries that have them: the analysis reads
  // two boundaries as sharing a function only where both name it alike, in whatever case.
  const usedElsewhere = computed(() => {
    const functions = new Map<string, { name: string, on: string[] }>()
    for (const { id, data } of flowStore.allBoundaries()) {
      if (id === props.boundaryId) continue
      for (const name of (data?.domains ?? []) as string[]) {
        const at = functions.get(name.toLowerCase()) ?? { name, on: [] }
        at.on.push(data?.label || 'Untitled')
        functions.set(name.toLowerCase(), at)
      }
    }
    return functions
  })
  const functionChoices = computed(() => [...usedElsewhere.value.values()].map(({ name }) => name).sort((a, b) => a.localeCompare(b)))
  /** One typed in another case than on the other boundaries takes their spelling. */
  const onDomains = (domains: unknown) => {
    const names = Array.isArray(domains) ? domains.map(name => usedElsewhere.value.get(String(name).trim().toLowerCase())?.name ?? name) : []
    patch({ domains: [...new Set(names)] })
  }

  // THE CHANNELS
  const channels = computed(() => {
    const known = new Set(flowStore.allBoundaries().map(({ id }) => id))
    return props.zoning.conduits.map(conduit => ({
      key: `${conduit.peerId} ${conduit.direction}`,
      conduit,
      out: conduit.direction === 'OUTBOUND',
      name: labelOf(conduit.peerId) || conduit.peerName || conduit.peerId,
      // One the dialog does not list, as a boundary deleted since, is only named.
      known: known.has(conduit.peerId),
      pill: known.has(conduit.peerId) ? zonePill(zoneOf(conduit.peerId)) : null,
    }))
  })
  /** The channel dialog while it is open: on the channels with this boundary, or, with none, to add one. */
  const dialog = ref<{ openOn: string | null } | null>(null)

  // Both directions come in one event and go into one change: a second one would be made over the values before the first.
  const onAdd = (added: Conduit[]) => patch({ conduits: [...props.zoning.conduits, ...added] })
  const onRemove = ({ peerId, direction }: { peerId: string, direction: ConduitDirection }) =>
    patch({ conduits: props.zoning.conduits.filter(c => c.peerId !== peerId || c.direction !== direction) })

  // The button goes with its row: focus moves to the row that takes its place, or to Add.
  const box = ref<HTMLElement | null>(null)
  const removeRow = async (at: number) => {
    onRemove(channels.value[at].conduit)
    await nextTick()
    const buttons = [...(box.value?.querySelectorAll<HTMLElement>('.zoning-remove') ?? [])]
    ;(buttons[Math.min(at, buttons.length - 1)] ?? box.value?.querySelector<HTMLElement>('.zoning-add'))?.focus()
  }
</script>

<template>
  <v-card flat>
    <v-container class="zoning-tab">
      <div class="zoning-fields">
        <div>
          <ZoneSelect aria-describedby="zoning-zone-hint" density="comfortable" label="Trust zone" :own="zoning.zone" :zone="zone" @update:own="patch({ zone: $event })" />
          <p id="zoning-zone-hint" class="zoning-hint md-faint">{{ zoneHint }}</p>
        </div>
        <v-select
          class="zoning-role"
          density="comfortable"
          hide-details
          :items="roleChoices"
          label="Role"
          :model-value="role"
          @update:model-value="patch({ planes: roleToPlanes($event as Role) })"
        >
          <template #selection="{ item }">
            <span :class="['text-truncate', { 'zoning-undecided': role === 'UNDECIDED' }]">{{ item.title }}</span>
          </template>
        </v-select>
        <v-combobox
          chips
          class="zoning-function"
          closable-chips
          density="comfortable"
          hide-details
          hide-selected
          :items="functionChoices"
          label="Business function"
          :model-value="zoning.domains"
          multiple
          persistent-placeholder
          :placeholder="zoning.domains.length === 0 ? 'For example: payments' : undefined"
          @update:model-value="onDomains"
        >
          <template #item="{ props: itemProps, internalItem }">
            <v-list-item v-bind="itemProps" :subtitle="`On ${usedElsewhere.get(internalItem.title.toLowerCase())?.on.join(', ')}`" />
          </template>
        </v-combobox>
        <p class="zoning-intent md-faint">Your design intent, not verified evidence.</p>
      </div>

      <div ref="box" class="zoning-channels">
        <DefinitionBox aria-label="Approved channels">
          <header class="channels-head">
            <h3 class="md-heading">Approved channels</h3>
            <template v-if="channels.length > 0">
              <span class="md-faint">{{ channels.length }}</span>
              <v-btn
                aria-label="Add a channel"
                class="zoning-add ml-auto"
                color="secondary"
                prepend-icon="mdi-plus"
                size="small"
                variant="text"
                @click="dialog = { openOn: null }"
              >Add</v-btn>
            </template>
          </header>
          <ul v-if="channels.length > 0" class="channels-list">
            <li v-for="(channel, at) in channels" :key="channel.key" class="channel-row">
              <v-icon aria-hidden="true" class="channel-arrow" :icon="channel.out ? 'mdi-arrow-right' : 'mdi-arrow-left'" size="16" />
              <div class="channel-text">
                <div class="channel-end">
                  <span class="channel-way">{{ channel.out ? 'To' : 'From' }}</span>
                  <button
                    v-if="channel.known"
                    class="name-link text-truncate"
                    :title="channel.name"
                    type="button"
                    @click="dialog = { openOn: channel.conduit.peerId }"
                  >{{ channel.name }}</button>
                  <span v-else class="text-truncate" :title="channel.name">{{ channel.name }}</span>
                  <v-chip
                    v-if="channel.pill"
                    class="flex-shrink-0"
                    :color="channel.pill.color"
                    size="x-small"
                    :style="channel.pill.inherited ? { opacity: 0.6 } : undefined"
                    variant="flat"
                  >{{ channel.pill.word }}</v-chip>
                </div>
                <div class="md-faint"><DescriptionCell :text="channel.conduit.justification" /></div>
              </div>
              <v-btn
                :aria-label="`Remove the channel ${channel.out ? 'to' : 'from'} ${channel.name}`"
                class="zoning-remove"
                color="on-surface"
                density="comfortable"
                icon="mdi-close"
                size="x-small"
                variant="text"
                @click="removeRow(at)"
              />
            </li>
          </ul>
          <div v-else class="channels-none">
            <p class="mb-3 text-body-medium text-medium-emphasis">No channels yet. Approve the ones this boundary is meant to have.</p>
            <v-btn class="zoning-add" color="secondary" size="small" variant="outlined" @click="dialog = { openOn: null }">Add channel</v-btn>
          </div>
        </DefinitionBox>
      </div>
    </v-container>

    <ChannelDialog
      v-if="dialog"
      :current-boundary-id="boundaryId"
      :existing-conduits="zoning.conduits"
      :open-on="dialog.openOn"
      :show-approved="dialog.openOn !== null"
      :zone-of="zoneOf"
      @add="onAdd"
      @close="dialog = null"
      @remove="onRemove"
    />
  </v-card>
</template>

<style scoped src="../masterDetail.css"></style>
<style scoped src="./nameLink.css"></style>

<style scoped>
  /* The tab's height, which each side scrolls in by itself: many business functions leave the channels in view. */
  .zoning-tab {
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 5fr) minmax(0, 7fr);
    gap: 20px;
    height: var(--settings-tab-height, 300px);
  }
  .zoning-fields {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .zoning-fields :deep(.v-input) {
    flex: none;
  }
  .zoning-hint {
    margin: 4px 0 0 16px;
    font-size: 0.75rem;
    line-height: 1.35;
  }
  .zoning-undecided {
    font-style: italic;
    opacity: 0.8;
  }
  .zoning-intent {
    margin: auto 0 0;
    font-size: 0.75rem;
  }
  .zoning-channels {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .channels-head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 42px;
    padding: 0 6px 0 14px;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .channels-head > .md-heading {
    margin: 0;
  }
  .channels-list {
    flex: 1 1 0;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  .channel-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 8px 7px 14px;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    font-size: 0.875rem;
    line-height: 1.45;
  }
  .channel-arrow {
    align-self: flex-start;
    margin-top: 2px;
    opacity: 0.7;
  }
  .channel-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .channel-end {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .channel-way {
    flex: none;
    opacity: 0.7;
  }
  .channels-none {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 14px;
    text-align: center;
  }
  .channels-none > .zoning-add {
    height: 30px;
  }
</style>
