<script setup lang="ts">
  // The approved channels between a boundary and the others: the other boundary, the directions, and why. Channels are
  // approved and taken away one after the other; each goes to the host at once, which keeps them until the zoning is
  // saved. It does not judge a channel: the analysis does.
  import { computed, ref, useId, watch } from 'vue'
  import type { Conduit, ConduitDirection, Plane } from '@dethernety/dt-core'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import ChooserDetail from '@/components/Dialogs/General/ChooserDetail.vue'
  import ChooserDialog from '@/components/Dialogs/General/ChooserDialog.vue'
  import { useFlowStore } from '@/stores/flowStore'
  import { buildBoundaryTree, flattenBoundaryTree, isAncestorBoundary } from '@/utils/boundaryTree'
  import { countText, matchRank, type ChooserRow } from '@/utils/chooser'
  import type { EffectiveZone } from '@/utils/effectiveZone'
  import { planesToRole, ROLE_LABEL, ZONE_PILL_WORD, zonePill, type Role } from '@/utils/zoneColor'

  const props = withDefaults(defineProps<{
    currentBoundaryId: string
    existingConduits?: Conduit[]
    /** Opens on the boundaries with an approved channel. */
    showApproved?: boolean
    /** The one of those that is selected then; else the first. */
    openOn?: string | null
    /** The zones and the roles, from a host that has unsaved ones; else the saved ones. */
    zoneOf?: (id: string) => EffectiveZone
    roleOf?: (id: string) => Role
  }>(), { existingConduits: () => [], showApproved: false, openOn: null, zoneOf: undefined, roleOf: undefined })
  // Both directions come in one event: the host adds them to its list at once.
  const emit = defineEmits<{
    close: []
    add: [channels: Conduit[]]
    remove: [channel: { peerId: string, direction: ConduitDirection }]
  }>()

  const flowStore = useFlowStore()
  interface BoundaryData { label?: string, description?: string, domains?: string[], planes?: Plane[] }
  const dataOf = (id: string) => (flowStore.boundaryById(id)?.data ?? {}) as BoundaryData
  const nameOf = (id: string) => dataOf(id).label || id
  const here = computed(() => nameOf(props.currentBoundaryId))
  const effectiveZone = (id: string) => (props.zoneOf ?? flowStore.effectiveZone)(id)

  // THE BOUNDARIES, nested as they are in the model; searched, or only those with a channel, one flat list.
  const search = ref('')
  const view = ref<'all' | 'approved'>(props.showApproved ? 'approved' : 'all')
  const boundaries = computed(() => flattenBoundaryTree(buildBoundaryTree(flowStore.allBoundaries(), flowStore.defaultBoundaryId ?? '')))
  const approvedOne = (id: string, direction: ConduitDirection) =>
    props.existingConduits.find(conduit => conduit.peerId === id && conduit.direction === direction)
  const anyApproved = (id: string) => props.existingConduits.some(conduit => conduit.peerId === id)
  const badgeOf = (id: string) => {
    if (id === props.currentBoundaryId) return 'This boundary'
    return anyApproved(id) ? 'Approved' : undefined
  }
  const views = computed(() => [
    { value: 'all', title: `All · ${boundaries.value.length}` },
    { value: 'approved', title: `Approved · ${boundaries.value.filter(({ id }) => anyApproved(id)).length}` },
  ])

  const firstApproved = () => boundaries.value.find(({ id }) => anyApproved(id))?.id ?? null
  const peer = ref<string | null>(props.showApproved ? props.openOn ?? firstApproved() : null)
  const rows = computed<ChooserRow[]>(() => boundaries.value
    // The selected one stays when its channel is taken away, so that it can be put back.
    .filter(({ id }) => view.value === 'all' || anyApproved(id) || id === peer.value)
    .filter(({ title }) => matchRank(search.value, { names: [title] }) > 0)
    .map(({ id, title, depth }) => ({
      id,
      name: title,
      depth: view.value === 'all' && search.value.trim() === '' ? depth : 0,
      badge: badgeOf(id),
      disabled: id === props.currentBoundaryId,
    })))
  const emptyText = computed(() =>
    (view.value === 'approved' && search.value.trim() === '' ? 'No channel is approved yet.' : 'No boundary matches.'))
  const pillOf = (id: string) => zonePill(effectiveZone(id))

  // THE CHANNEL. An approved direction is taken away with its own button; the others are ticked and added.
  const wanted = ref<ConduitDirection[]>([])
  const why = ref('')
  watch(peer, id => {
    wanted.value = id && !anyApproved(id) ? ['OUTBOUND'] : []
    why.value = ''
  })
  const directions = computed(() => {
    const id = peer.value
    if (!id) return []
    return ([['OUTBOUND', here.value, nameOf(id)], ['INBOUND', nameOf(id), here.value]] as const)
      .map(([direction, from, to]) => ({ direction, text: `${from} → ${to}`, approved: approvedOne(id, direction) }))
  })
  const open = computed(() => directions.value.filter(item => !item.approved))
  const added = computed(() => open.value.filter(item => wanted.value.includes(item.direction)))
  const want = (direction: ConduitDirection, on: boolean) => {
    wanted.value = [...wanted.value.filter(item => item !== direction), ...(on ? [direction] : [])]
  }

  const about = computed(() => {
    const id = peer.value
    if (!id) return []
    const zone = effectiveZone(id)
    const from = { declared: '', inherited: ' (inherited)', default: ' (default)' }[zone.source]
    const { planes, domains, description } = dataOf(id)
    return [
      { title: 'Trust zone', text: `${ZONE_PILL_WORD[zone.zone]}${from}` },
      { title: 'Role', text: ROLE_LABEL[props.roleOf?.(id) ?? planesToRole(planes)] },
      { title: 'Business function', text: domains?.join(', ') || 'Not set' },
      { title: 'Description', text: description || 'No description' },
    ]
  })

  /** A channel between a boundary and one inside it says little. It is said, not refused. */
  const nesting = computed<{ needed: boolean, text: string } | null>(() => {
    const id = peer.value
    if (!id) return null
    if (isAncestorBoundary(id, props.currentBoundaryId, flowStore.boundaryById)) {
      return {
        needed: false,
        text: `${here.value} is inside this boundary, so the channel is probably not needed. Add it only if the two have different trust zones.`,
      }
    }
    if (!isAncestorBoundary(props.currentBoundaryId, id, flowStore.boundaryById)) return null
    return effectiveZone(id).zone === effectiveZone(props.currentBoundaryId).zone
      ? { needed: false, text: `This boundary is inside ${here.value} and has the same trust zone, so the channel is probably not needed.` }
      : { needed: true, text: `This boundary is inside ${here.value}. If the traffic comes from somewhere else, model that source as its own boundary.` }
  })

  const hint = computed(() => {
    if (!peer.value) return 'Select a boundary'
    if (open.value.length === 0) return 'Both directions are approved'
    return added.value.length > 0 ? 'Kept with the zoning when you save' : 'Tick a direction to add it'
  })
  const chooser = ref<InstanceType<typeof ChooserDialog> | null>(null)
  const confirm = () => {
    const id = peer.value
    if (!id || added.value.length === 0) return
    const justification = why.value.trim()
    emit('add', added.value.map(({ direction }) => ({
      peerId: id, peerName: nameOf(id), direction, ...(justification ? { justification } : {}),
    })))
    wanted.value = []
    why.value = ''
  }
  const remove = (direction: ConduitDirection) => {
    // The button goes with the channel: focus leaves it first.
    chooser.value?.focusSearch()
    if (peer.value) emit('remove', { peerId: peer.value, direction })
  }
  const whyId = `channel-why-${useId()}`
</script>

<template>
  <ChooserDialog
    ref="chooser"
    v-model:search="search"
    v-model:selected="peer"
    cancel-label="Done"
    :count="countText(rows.length, boundaries.length, boundaries.length === 1 ? 'boundary' : 'boundaries')"
    :empty-text="emptyText"
    :filtered="false"
    :hint="hint"
    icon="mdi-transit-connection-variant"
    :main-disabled="added.length === 0"
    main-label="Add channel"
    :pick-first="false"
    :rows="rows"
    search-label="Search boundaries"
    :title="`Approved channels: ${here}`"
    @close="emit('close')"
    @confirm="confirm"
  >
    <template #filters>
      <SegmentedControl
        class="channel-views"
        label="Show the boundaries"
        :model-value="view"
        :options="views"
        @update:model-value="view = $event as 'all' | 'approved'"
      />
    </template>
    <template #row-end="{ row }">
      <v-chip
        v-if="pillOf(row.id)"
        class="channel-zone ml-auto"
        :color="pillOf(row.id)!.color"
        size="x-small"
        :style="pillOf(row.id)!.inherited ? { opacity: 0.6 } : undefined"
        variant="flat"
      >{{ pillOf(row.id)!.word }}</v-chip>
    </template>
    <template #detail>
      <ChooserDetail v-if="peer" line="The other end of the channel" :name="nameOf(peer)">
        <template #mark>
          <v-chip v-if="pillOf(peer)" :color="pillOf(peer)!.color" size="x-small" variant="flat">{{ pillOf(peer)!.word }}</v-chip>
        </template>
        <section class="channel-section md-section">
          <div class="md-main">
            <h3 class="md-heading">Directions</h3>
            <template v-for="item in directions" :key="item.direction">
              <div v-if="item.approved" class="channel-approved">
                <v-icon class="channel-approved-icon" icon="mdi-check" size="18" />
                <div class="channel-approved-text">
                  <div>{{ item.text }}</div>
                  <div class="channel-reason md-faint">{{ item.approved.justification ? `Approved: ${item.approved.justification}` : 'Approved' }}</div>
                </div>
                <v-btn
                  :aria-label="`Remove ${item.text}`"
                  class="channel-remove"
                  color="secondary"
                  density="compact"
                  prepend-icon="mdi-close"
                  size="small"
                  variant="text"
                  @click="remove(item.direction)"
                >Remove</v-btn>
              </div>
              <v-checkbox
                v-else
                class="channel-direction"
                density="compact"
                hide-details
                :model-value="wanted.includes(item.direction)"
                @update:model-value="want(item.direction, $event === true)"
              >
                <template #label>{{ item.text }}</template>
              </v-checkbox>
            </template>
            <template v-if="added.length > 0">
              <h3 :id="whyId" class="channel-why md-heading">{{ added.length > 1 ? 'Why, for both directions (optional)' : 'Why (optional)' }}</h3>
              <v-textarea
                v-model="why"
                :aria-labelledby="whyId"
                density="compact"
                hide-details
                maxlength="500"
                placeholder="For example: pulls packages for the build"
                rows="3"
                variant="outlined"
              />
            </template>
            <!-- Always there, so a screen reader hears its text change. -->
            <div class="channel-nesting" role="status">
              <template v-if="nesting">
                <v-icon
                  :color="nesting.needed ? undefined : 'warning'"
                  :icon="nesting.needed ? 'mdi-information-outline' : 'mdi-alert-outline'"
                  size="18"
                />
                <span>{{ nesting.text }}</span>
              </template>
            </div>
          </div>
          <aside aria-label="About the other boundary" class="md-aside">
            <div v-for="fact in about" :key="fact.title" class="channel-fact">
              <h3 class="md-heading">{{ fact.title }}</h3>
              <p>{{ fact.text }}</p>
            </div>
          </aside>
        </section>
      </ChooserDetail>
      <p v-else class="md-faint">Select the boundary at the other end of the channel.</p>
    </template>
  </ChooserDialog>
</template>

<style scoped src="../masterDetail.css"></style>

<style scoped>
  .channel-section {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  }
  .channel-direction :deep(.v-label) {
    font-size: 0.84375rem;
    line-height: 1.4;
    opacity: 1;
  }
  .channel-section :deep(textarea) {
    font-size: 0.8125rem;
    line-height: 1.45;
  }
  .channel-views {
    align-self: flex-start;
  }
  /* An approved direction, its text in line with that of a direction to tick. */
  .channel-approved {
    display: flex;
    align-items: flex-start;
    padding-block: 7px;
    font-size: 0.84375rem;
    line-height: 1.4;
  }
  .channel-approved-icon {
    flex: none;
    margin-inline: 5px;
  }
  .channel-approved-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .channel-reason {
    font-size: 0.8125rem;
    white-space: pre-line;
  }
  .channel-remove {
    flex: none;
  }
  .channel-why {
    margin: 14px 0 6px;
  }
  .channel-nesting {
    display: flex;
    gap: 8px;
    margin-top: 14px;
    font-size: 0.8125rem;
    line-height: 1.45;
  }
  .channel-fact + .channel-fact {
    margin-top: 14px;
  }
  .channel-fact p {
    margin: 0;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
</style>
