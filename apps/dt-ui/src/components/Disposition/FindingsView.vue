<script setup lang="ts" generic="T extends FindingRow">
  // The body and the foot of a dialog that shows findings, an element's exposures or a control's countermeasures: the
  // list, the details of the selected one, and in the foot what can be done with it, by its state. What each action does
  // is its host's: nothing is changed here. Every decision takes effect at once, so there is no Save.
  import { computed, nextTick, ref, watch } from 'vue'
  import LifecycleBadge from '@/components/Disposition/LifecycleBadge.vue'
  import UnresolvedReferencesBadge from '@/components/Disposition/UnresolvedReferencesBadge.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import { useFindingDisposition, type FindingType } from '@/composables/useFindingDisposition'
  import { findingFacts, findingName, type FindingRow, type MitreGroup, type MitreRow } from '@/utils/findingRows'
  import { mitreSummary } from '@/utils/mitreText'

  const props = withDefaults(defineProps<{
    /** In the order shown. */
    findings: T[]
    findingType: FindingType
    /** The words of this kind of finding: "exposure", and the list's count. */
    noun: string
    countText: string
    emptyText: string
    emptyIcon: string
    /** The finding to open on; the first when it is not in the list. */
    initialId?: string | null
    canCreate?: boolean
    /** Whether a live platform finding can be copied to edit. */
    canCustomize?: (item: T) => boolean
    /** The MITRE entries of a finding, in groups. */
    mitreOf: (item: T) => MitreGroup[]
    /** What they are called together, and the heading when there is none. */
    mitreTitle: string
    mitreNone: string
    /** What a finding is on or about, when that is not plain from the title: a line under its name. */
    lineOf?: (item: T) => string
  }>(), { initialId: null, canCreate: true, canCustomize: () => true, lineOf: () => '' })

  const emit = defineEmits<{
    create: []
    edit: [item: T]
    delete: [item: T]
    customize: [item: T]
    affirm: [item: T]
    /** Dispose of it, or edit the disposition it has. */
    dispose: [item: T]
    'add-note': [item: T]
    /** Decide again: its facts changed since the decision. */
    review: [item: T]
    /** Open a MITRE entry's dialog; `refocus` gives focus back when it closes. */
    'open-mitre': [entry: MitreRow, refocus: () => void]
  }>()

  defineSlots<{
    /** At the start of the foot, after Delete. */
    start?: (scope: { item: T }) => unknown
    /** Before the foot's own actions. */
    first?: (scope: { item: T }) => unknown
  }>()

  const { provenanceInfo, isUserAuthored, dispositionKindLabel, lifecycleStatus, DISPOSE_ICON, AFFIRM_ICON } = useFindingDisposition()

  // THE SELECTION, by id: every action reads the list again, as new objects.
  const selectedId = ref<string | null>(null)
  const selected = computed<T | null>(() => props.findings.find(f => f.id === selectedId.value) ?? null)
  // The selected finding left the list (deleted, or replaced as its facts changed): nothing is selected until the person
  // picks one, so no action lands on another finding that took its place.
  const selectionGone = ref(false)
  const listRoot = ref<HTMLElement | null>(null)
  const detailRoot = ref<HTMLElement | null>(null)
  const foot = ref<{ $el?: unknown } | null>(null)
  const select = (id: string) => {
    selectionGone.value = false
    selectedId.value = id
  }
  const rows = (): HTMLElement[] => [...(listRoot.value?.querySelectorAll<HTMLElement>('[data-finding-id]') ?? [])]
  watch(() => props.findings, list => {
    if (selectionGone.value) return
    if (selectedId.value) {
      if (list.some(f => f.id === selectedId.value)) return
      // Before the details and their actions in the foot are taken down: focus in either, or on nothing (its
      // confirmation has closed), goes to the list.
      const active = document.activeElement
      const refocus = active === null || active === document.body
        || [detailRoot.value, foot.value?.$el].some(part => part instanceof HTMLElement && part.contains(active))
      selectionGone.value = true
      selectedId.value = null
      if (refocus) void nextTick(() => rows()[0]?.focus())
      return
    }
    selectedId.value = list.find(f => f.id === props.initialId)?.id ?? list[0]?.id ?? null
  }, { immediate: true })

  // THE FILTER. The one shown stays listed when it is decided, so it does not go from under the person.
  const filter = ref<'all' | 'pending'>('all')
  const isPending = (item: T): boolean => lifecycleStatus(item) === 'pending'
  const pendingCount = computed(() => props.findings.filter(isPending).length)
  const listed = computed(() =>
    filter.value === 'all' ? props.findings : props.findings.filter(f => isPending(f) || f.id === selectedId.value))
  const setFilter = (value: string) => {
    filter.value = value === 'pending' ? 'pending' : 'all'
    if (filter.value !== 'pending' || !selected.value || isPending(selected.value)) return
    const first = props.findings.find(isPending)
    if (first) select(first.id)
  }

  /** What a finding still needs from the person; null when it is decided. */
  const openStateOf = (item: T): { text: string, icon: string } | null => {
    if (item.dispositionStale) return { text: 'Needs review', icon: 'mdi-refresh' }
    return isPending(item) ? { text: 'Pending', icon: 'mdi-circle-outline' } : null
  }
  /** The decision is shown when it counts: one without a known author does not, and leaves the finding pending. */
  const showDisposition = (item: T): boolean => item.dispositionKind != null && !isPending(item)
  const formatDate = (iso: string): string => {
    const date = new Date(iso)
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
  }
  const mitreGroups = computed((): MitreGroup[] => {
    const groups = selected.value ? props.mitreOf(selected.value) : []
    return groups.length > 0 ? groups : [{ title: props.mitreTitle, entries: [] }]
  })
  const openMitre = (entry: MitreRow, event: Event) => {
    const opener = event.currentTarget
    emit('open-mitre', entry, () => { if (opener instanceof HTMLElement) opener.focus() })
  }

  defineExpose({
    /** Focus on the selected finding in the list: for a host that opened on one, once its dialog has entered. */
    focusSelected: () => rows().find(row => row.dataset.findingId === selectedId.value)?.focus(),
    /** Drops the filter: a finding of your own is never pending, so a new one would not show under it. */
    showAll: () => { filter.value = 'all' },
  })
</script>

<template>
  <div class="findings-view">
    <div v-if="findings.length > 0" class="md-body">
      <nav :aria-label="`${noun.charAt(0).toUpperCase()}${noun.slice(1)}s`" class="findings-list md-master">
        <div class="md-master-head">
          <div class="findings-list-top">
            <span class="md-faint">{{ countText }}</span>
            <v-btn
              v-if="canCreate"
              class="findings-add"
              color="secondary"
              prepend-icon="mdi-plus"
              variant="outlined"
              @click="emit('create')"
            >New {{ noun }}</v-btn>
          </div>
          <SegmentedControl
            :label="`Filter the ${noun}s`"
            :model-value="filter"
            :options="[{ value: 'all', title: `All · ${findings.length}` }, { value: 'pending', title: `Pending · ${pendingCount}` }]"
            @update:model-value="setFilter"
          />
        </div>
        <p v-if="filter === 'pending' && pendingCount === 0" class="findings-none-pending md-faint px-3 py-2">No {{ noun }} is pending.</p>
        <div ref="listRoot">
          <button
            v-for="item in listed"
            :key="item.id"
            :aria-current="item.id === selectedId ? 'true' : undefined"
            :class="['md-row', { 'md-row--active': item.id === selectedId }]"
            :data-finding-id="item.id"
            type="button"
            @click="select(item.id)"
          >
            <span class="md-row-name">
              <v-icon
                v-if="provenanceInfo(item).kind !== 'none'"
                class="mr-1"
                :color="provenanceInfo(item).iconColor"
                :icon="provenanceInfo(item).iconName"
                size="16"
              />{{ findingName(item) }}</span>
            <span v-if="lineOf(item)" class="findings-line md-faint">{{ lineOf(item) }}</span>
            <span class="md-row-line">
              <span class="md-faint">{{ findingFacts(item).slice(0, 2).join(' · ') }}</span>
              <span v-if="openStateOf(item)" class="md-open"><v-icon :icon="openStateOf(item)!.icon" size="x-small" />{{ openStateOf(item)!.text }}</span>
              <LifecycleBadge v-else :finding-type="findingType" inline :item="item" />
            </span>
          </button>
        </div>
      </nav>

      <div ref="detailRoot" class="findings-detail md-pane pa-3">
        <!-- Always there, so a screen reader hears its text change. -->
        <p :class="['findings-gone', 'text-medium-emphasis', { 'pa-1': selectionGone }]" role="status">{{ selectionGone ? 'This finding is no longer listed. Select another one.' : '' }}</p>
        <template v-if="selected">
          <header class="mb-3">
            <h2 class="md-name text-title-large">
              <v-tooltip v-if="provenanceInfo(selected).kind !== 'none'" location="top" :text="provenanceInfo(selected).tooltip">
                <template #activator="{ props: tProps }">
                  <v-icon
                    v-bind="tProps"
                    class="mr-1"
                    :color="provenanceInfo(selected).iconColor"
                    :icon="provenanceInfo(selected).iconName"
                    size="20"
                  />
                </template>
              </v-tooltip>{{ findingName(selected) }}</h2>
            <div class="d-flex align-center flex-wrap ga-2 text-body-medium text-medium-emphasis">
              <span v-if="findingFacts(selected).length > 0" class="findings-facts">{{ findingFacts(selected).join(' · ') }}</span>
              <LifecycleBadge :finding-type="findingType" inline :item="selected" />
              <span v-if="openStateOf(selected)" class="md-open">
                <v-icon :icon="openStateOf(selected)!.icon" size="x-small" />{{ openStateOf(selected)!.text }}
              </span>
            </div>
            <p v-if="lineOf(selected)" class="findings-detail-line text-body-medium text-medium-emphasis mb-0">{{ lineOf(selected) }}</p>
          </header>

          <!-- Keyed: another finding starts at its top. -->
          <section :key="selected.id" class="md-section">
            <div class="findings-main md-main text-body-medium">
              <!-- The decision first: the record that Review and Edit disposition act on. -->
              <div v-if="showDisposition(selected)">
                <h3 class="md-heading">Disposition</h3>
                <p class="mb-0">{{ dispositionKindLabel(selected.dispositionKind) }}<template v-if="selected.dispositionReason">: {{ selected.dispositionReason }}</template></p>
                <p v-if="selected.dispositionedBy || selected.dispositionedAt" class="md-faint mb-0">
                  by {{ selected.dispositionedBy || 'unknown' }}<span v-if="selected.dispositionedAt"> · {{ formatDate(selected.dispositionedAt) }}</span>
                </p>
              </div>
              <div>
                <h3 class="md-heading">Description</h3>
                <p v-if="selected.description" class="mb-0">{{ selected.description }}</p>
                <p v-else class="md-faint mb-0">No description</p>
              </div>
              <div v-if="selected.mitigationSuggestions?.length">
                <h3 class="md-heading">Suggested mitigations</h3>
                <p class="md-faint mb-1">Generic suggestions for this {{ noun }} type — not controls applied to this element.</p>
                <ul class="ml-4">
                  <li v-for="(m, i) in selected.mitigationSuggestions" :key="i">{{ m }}</li>
                </ul>
              </div>
              <div v-if="selected.detectionMethods?.length">
                <h3 class="md-heading">Detection methods</h3>
                <ul class="ml-4">
                  <li v-for="(d, i) in selected.detectionMethods" :key="i">{{ d }}</li>
                </ul>
              </div>
              <div v-if="selected.tags?.length">
                <h3 class="md-heading">Tags</h3>
                <v-chip v-for="(tag, i) in selected.tags" :key="i" class="mr-1" size="x-small">{{ tag }}</v-chip>
              </div>
            </div>
            <aside :aria-label="mitreTitle" class="md-aside">
              <div v-for="(group, i) in mitreGroups" :key="group.title" class="findings-group">
                <h3 class="md-heading">{{ group.title }}</h3>
                <UnresolvedReferencesBadge v-if="i === 0" :references="selected.unresolvedReferences" />
                <p v-if="group.entries.length === 0" class="md-faint">{{ mitreNone }}</p>
                <div v-for="entry in group.entries" :key="entry.key" class="findings-mitre">
                  <button class="mitre-link" type="button" @click="openMitre(entry, $event)">{{ entry.id }} {{ entry.name }}</button>
                  <!-- MITRE's own text is cut short: its dialog has all of it. -->
                  <p v-if="entry.reason" class="mb-0">{{ entry.reason }}</p>
                  <p v-else-if="entry.description" class="findings-mitre-text mb-0">{{ mitreSummary(entry.description) }}</p>
                </div>
              </div>
            </aside>
          </section>
        </template>
      </div>
    </div>
    <StateBlock v-else class="md-body" :icon="emptyIcon" :title="emptyText">
      <v-btn
        v-if="canCreate"
        class="mt-3"
        color="secondary"
        prepend-icon="mdi-plus"
        variant="outlined"
        @click="emit('create')"
      >New {{ noun }}</v-btn>
    </StateBlock>

    <DialogFoot
      ref="foot"
      cancel-label=""
      class="findings-foot"
      :hint="selected && !isUserAuthored(selected) ? 'Each decision is saved right away' : ''"
      main-label=""
    >
      <template #start>
        <template v-if="selected">
          <v-btn
            v-if="isUserAuthored(selected)"
            color="error"
            prepend-icon="mdi-trash-can-outline"
            variant="text"
            @click="emit('delete', selected)"
          >Delete</v-btn>
          <slot :item="selected" name="start" />
        </template>
      </template>
      <!-- What fits the finding's state: stale before pending. None is filled: the dialog does not lean towards one
           answer. -->
      <template #end>
        <div v-if="selected" class="d-flex align-center flex-wrap ga-2">
          <slot :item="selected" name="first" />
          <v-btn
            v-if="!isUserAuthored(selected) && lifecycleStatus(selected) !== 'disposed' && canCustomize(selected)"
            color="secondary"
            prepend-icon="mdi-content-duplicate"
            variant="text"
            @click="emit('customize', selected)"
          >Customize</v-btn>
          <v-btn
            v-if="isUserAuthored(selected)"
            color="secondary"
            prepend-icon="mdi-pencil"
            variant="outlined"
            @click="emit('edit', selected)"
          >Edit</v-btn>
          <v-btn
            v-else-if="selected.dispositionStale"
            color="warning"
            prepend-icon="mdi-refresh"
            variant="outlined"
            @click="emit('review', selected)"
          >Review</v-btn>
          <template v-else-if="isPending(selected)">
            <v-btn color="secondary" :prepend-icon="DISPOSE_ICON" variant="outlined" @click="emit('dispose', selected)">Dispose</v-btn>
            <v-btn color="secondary" :prepend-icon="AFFIRM_ICON" variant="outlined" @click="emit('affirm', selected)">Affirm</v-btn>
          </template>
          <v-btn
            v-else-if="lifecycleStatus(selected) === 'confirmed'"
            color="secondary"
            prepend-icon="mdi-note-edit-outline"
            variant="outlined"
            @click="emit('add-note', selected)"
          >Add note</v-btn>
          <v-btn
            v-else
            color="secondary"
            :prepend-icon="DISPOSE_ICON"
            variant="outlined"
            @click="emit('dispose', selected)"
          >Edit disposition</v-btn>
        </div>
      </template>
    </DialogFoot>
  </div>
</template>

<!-- The list and the details, laid out as in the attributes dialog. -->
<style scoped src="../DataFlow/masterDetail.css"></style>

<style scoped>
  /* The height the dialog has left under its title bar. */
  .findings-view {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* Wider than the attributes view's, for the longer names. */
  .findings-list {
    flex-basis: 340px;
  }
  .findings-list-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    align-self: stretch;
  }
  .findings-gone {
    margin: 0;
  }
  /* Its first heading level with the one beside it. */
  .findings-main {
    padding-top: 10px;
  }
  .findings-main > div + div {
    margin-top: 14px;
  }
  .findings-group + .findings-group {
    margin-top: 16px;
  }
  .findings-mitre {
    padding: 8px 0 10px;
  }
  .findings-mitre p {
    margin-top: 4px;
  }
  .findings-mitre-text {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
  .findings-mitre + .findings-mitre {
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .mitre-link {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .mitre-link:hover,
  .mitre-link:focus-visible {
    text-decoration: underline;
  }
  .mitre-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .mitre-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* As high without a button in it, while no finding is selected. */
  .findings-foot {
    min-height: 49px;
  }
</style>
