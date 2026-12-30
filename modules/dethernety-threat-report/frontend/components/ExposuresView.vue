<!--
  ExposuresView.vue: every exposure of the model in one table, with its details and decisions beside it. By exposure, a
  name is read once and opens to the elements it is on; by element, each element has its own rows. What was set aside
  comes last and is never left out unasked. The state (filters, grouping, selection) is the shell's, so a tab change
  keeps it. Arrow keys move through the rows.
-->
<template>
  <div class="tr-exposures">
    <div class="tr-bar">
      <input v-model="state.search" type="search" class="tr-search" :placeholder="L.search" :aria-label="L.search" />
      <v-select
        v-for="key in ['severity', 'status', 'kinds']"
        :key="key"
        v-model="state[key]"
        :items="items[key]"
        :aria-label="L.filters[key]"
        :placeholder="L.any"
        multiple
        persistent-placeholder
        hide-details
        density="compact"
        variant="outlined"
        class="tr-select"
      >
        <template #prepend-inner><span class="tr-select-label">{{ L.filters[key] }}</span></template>
        <template #selection="{ item, index }">
          <span v-if="index === 0" class="tr-select-value">{{ L[key][item.value ?? item] }}</span>
          <span v-else-if="index === 1" class="tr-select-more">+{{ state[key].length - 1 }}</span>
        </template>
      </v-select>
      <button type="button" class="tr-chip" :aria-pressed="String(state.onRoute)" :disabled="!routesKnown" :title="routesKnown ? L.onRouteTitle : L.onRouteOff" @click="state.onRoute = !state.onRoute">{{ L.onRoute }}</button>
      <button type="button" class="tr-chip" :aria-pressed="String(state.noControl)" :title="L.noControlTitle" @click="state.noControl = !state.noControl">{{ L.noControl }}</button>
    </div>
    <div class="tr-line">
      <span role="status">{{ L.count(visible.length, rows.length, names) }}</span>
      <span v-if="state.place" class="tr-chip tr-chip--on">{{ L.place(state.place.name) }}<button type="button" :aria-label="L.removePlace" :title="L.removePlace" @click="state.place = null"><v-icon icon="mdi-close" size="14" /></button></span>
      <span v-if="state.technique" class="tr-chip tr-chip--on">{{ L.technique(state.technique) }}<button type="button" :aria-label="L.removeTechnique" :title="L.removeTechnique" @click="state.technique = null"><v-icon icon="mdi-close" size="14" /></button></span>
      <button v-if="anyFilter(state)" type="button" class="tr-link" @click="clear">{{ L.clear }}</button>
      <span v-if="inferred > 0" class="tr-faint">{{ L.inferred(inferred) }}</span>
      <SegmentedChoice v-model="state.group" :label="L.groupLabel" :options="GROUPINGS" class="tr-grouping" />
    </div>

    <div class="tr-split">
      <div ref="list" class="tr-tablebox" @keydown="onKey">
        <p v-if="visible.length === 0" class="tr-empty">{{ rows.length === 0 ? L.none : L.noMatch }}</p>
        <table v-else class="tr-table">
          <thead>
            <tr>
              <th scope="col">{{ L.columns.severity }}</th>
              <th scope="col" class="tr-num">{{ L.columns.score }}</th>
              <th scope="col" class="tr-main">{{ L.columns.exposure }}</th>
              <th scope="col">{{ byExposure ? L.columns.on : L.columns.techniques }}</th>
              <th v-if="anyState" scope="col">{{ L.columns.state }}</th>
            </tr>
          </thead>
          <tbody v-for="(g, gi) in listed" :key="g.key">
            <tr v-if="!g.live && groups[gi - 1]?.live !== false" class="tr-band"><th scope="colgroup" :colspan="cols">{{ L.aside }}</th></tr>
            <!-- By element: its name over its rows. -->
            <tr v-if="!byExposure" class="tr-groupband">
              <th scope="colgroup" :colspan="cols">
                <button type="button" class="tr-link" :title="g.title" @click="$emit('drill', g.element.id)">{{ g.title }}</button>
                <span class="tr-faint">{{ KIND_WORDS[g.element.type] }} · {{ L.groupCount(g.rows) }}</span>
              </th>
            </tr>
            <!-- By exposure, on several elements: one row that opens to them. -->
            <tr v-if="byExposure && g.rows.length > 1" :class="['tr-row', { 'tr-row--aside': !g.live, 'tr-row--on': !isOpen(g) && holds(g) }]" @click="toggle(g)">
              <td><Severity :band="g.rows[0].finding.band" /></td>
              <td class="tr-num">{{ scoreOf(g.rows[0]) }}</td>
              <td class="tr-main"><button type="button" class="tr-name" :title="g.title" :aria-expanded="String(isOpen(g))" @click.stop="toggle(g)">{{ g.title }}</button></td>
              <td><span class="tr-many"><v-icon :icon="isOpen(g) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="16" aria-hidden="true" />{{ L.elements(g.rows.length) }}</span></td>
              <td v-if="anyState" class="tr-state">{{ groupState(g) }}</td>
            </tr>
            <template v-if="!byExposure || g.rows.length === 1 || isOpen(g)">
              <tr v-for="r in g.drawn" :key="r.id" :class="['tr-row', { 'tr-row--aside': !r.finding.live, 'tr-row--on': r.id === state.selectedId, 'tr-row--child': byExposure && g.rows.length > 1 }]" @click="select(r)">
                <template v-if="byExposure && g.rows.length > 1">
                  <td colspan="2" />
                  <td class="tr-main"><button type="button" class="tr-name" :data-id="r.id" :aria-current="r.id === state.selectedId ? 'true' : undefined" :title="r.element.name" @click.stop="select(r)">{{ r.element.name }}</button></td>
                  <td class="tr-faint">{{ KIND_WORDS[r.element.type] }}</td>
                </template>
                <template v-else>
                  <td><Severity :band="r.finding.band" /></td>
                  <td class="tr-num">{{ scoreOf(r) }}</td>
                  <td class="tr-main"><button type="button" class="tr-name" :data-id="r.id" :aria-current="r.id === state.selectedId ? 'true' : undefined" :title="r.finding.name" @click.stop="select(r)">{{ r.finding.name }}</button></td>
                  <td class="tr-on" :title="byExposure ? r.element.name : undefined">{{ byExposure ? r.element.name : r.techniques.map((t) => t.techniqueId).join(', ') }}</td>
                </template>
                <td v-if="anyState" class="tr-state">{{ stateWord(r) }}</td>
              </tr>
              <tr v-if="g.drawn.length < g.rows.length"><td :colspan="cols"><button type="button" class="tr-link" @click="parts.more(g.key, g.drawn.length, ROWS)">{{ L.showMore(g.rows.length - g.drawn.length) }}</button></td></tr>
            </template>
          </tbody>
        </table>
        <button v-if="more > 0" type="button" class="tr-link tr-more" @click="parts.more('groups', listed.length, GROUPS)">{{ L.showMore(more) }}</button>
      </div>
      <ExposureDetails
        class="tr-detailbox"
        :row="selected"
        :others="others"
        :who-runs="selected ? whoRunsItLine(operation, selected.element.id) : null"
        :can-decide="canDispose"
        :can-edit="canEdit"
        :raises="raises"
        :has-mitre="hasMitre"
        @mitre="$emit('mitre', $event)"
        @select="select"
        @drill="$emit('drill', $event)"
        @edit="$emit('edit', $event)"
        @routes="$emit('navigate', { type: 'jewels' })"
        @technique="$emit('navigate', { type: 'toTechnique', id: $event })"
        @act="(event, payload) => $emit('act', event, payload)"
      />
    </div>
  </div>
</template>

<script setup>
  import { computed, nextTick, onMounted, ref, watch } from 'vue'
  import ExposureDetails from './ExposureDetails.vue'
  import SegmentedChoice from './SegmentedChoice.vue'
  import { useListParts } from './listParts.js'
  import { showId, stepInList } from './showIn.js'
  import { Severity } from './severityWord.js'
  import { EXPOSURES as L, KIND_WORDS } from '../lib/strings.js'
  import { anyFilter, choicesOf, exposureRows, groupRows, matches, newExposuresState } from '../lib/exposures.js'
  import { dispositionKindLabel, isSetApart } from '../lib/aggregateLedger.js'
  import { whoRunsItLine } from '../lib/whoRunsIt.js'

  const props = defineProps({
    ledger: { type: Array, default: () => [] },
    modelGraph: { type: Object, required: true },
    reachability: { type: Object, required: true },
    /** The controls linked to no technique of their element's exposures, by element; without the coverage facts none. */
    mismatch: { type: Object, default: undefined },
    techniqueIndex: { type: Object, default: () => ({}) },
    operation: { type: Object, default: null },
    /** newExposuresState(), held and kept by the shell. */
    state: { type: Object, required: true },
    canDispose: { type: Boolean, default: false },
    canEdit: { type: Boolean, default: false },
    /** What the platform lets a report raise: 'issue', 'risk'. */
    raises: { type: Array, default: () => [] },
    /** Whether the platform shows a MITRE entry for a report; an older one does not. */
    hasMitre: { type: Boolean, default: false },
  })
  defineEmits(['navigate', 'drill', 'edit', 'mitre', 'act'])

  const GROUPINGS = Object.entries(L.groups).map(([value, title]) => ({ value, title }))

  const rows = computed(() =>
    exposureRows({
      ledger: props.ledger,
      modelGraph: props.modelGraph,
      reachability: props.reachability,
      mismatchByElement: props.mismatch,
      techniqueIndex: props.techniqueIndex,
    }),
  )
  /** Those of accepted inferred paths: they describe a route, not a weakness as drawn, so they are only counted. */
  const inferred = computed(() => props.ledger.flatMap((el) => el.findings ?? []).filter(isSetApart).length)
  // The selected one stays listed when a decision takes it out of the filter, so it does not go from under the person.
  const visible = computed(() => rows.value.filter((r) => r.id === kept.value || matches(r, props.state)))
  const names = computed(() => new Set(visible.value.map((r) => r.finding.name)).size)
  const byExposure = computed(() => props.state.group === 'exposure')
  const groups = computed(() => groupRows(visible.value, props.state.group))
  // The groups, and the rows of one, among very many: see listParts.js.
  const [GROUPS, ROWS] = [200, 100]
  const parts = useListParts()
  const listed = computed(() => parts.first('groups', groups.value, GROUPS, holds).map((g) => ({ ...g, drawn: parts.first(g.key, g.rows, ROWS, (r) => r.id === props.state.selectedId) })))
  const more = computed(() => visible.value.length - listed.value.reduce((n, g) => n + g.rows.length, 0))
  const items = computed(() =>
    Object.fromEntries(['severity', 'status', 'kinds'].map((key) => [key, choicesOf(rows.value, props.state, key).map((c) => ({ value: c.value, title: `${L[key][c.value]} (${c.count})` }))])),
  )
  const routesKnown = computed(() => (props.reachability.routeElementToJewels?.size ?? 0) > 0)
  // Without a decision yet the column would be empty in every row.
  const anyState = computed(() => visible.value.some((r) => r.status !== 'pending'))
  const cols = computed(() => (anyState.value ? 5 : 4))
  const scoreOf = (r) => r.finding.score ?? '–'
  const stateWord = (r) => (r.status === 'pending' ? '' : r.status === 'aside' ? dispositionKindLabel(r.finding.dispositionKind) : L.status[r.status])

  /** One word when all its elements stand alike, else how many are decided. */
  const groupState = (g) => {
    const words = new Set(g.rows.map(stateWord))
    if (words.size === 1) return [...words][0]
    return L.decidedOf(g.rows.filter((r) => r.status === 'confirmed' || r.status === 'aside').length, g.rows.length)
  }

  const kept = ref(null)
  const selected = computed(() => rows.value.find((r) => r.id === props.state.selectedId) ?? null)
  const others = computed(() => (selected.value ? rows.value.filter((r) => r.id !== selected.value.id && r.finding.name === selected.value.finding.name) : []))
  const isOpen = (g) => props.state.open.includes(g.key)
  const holds = (g) => g.rows.some((r) => r.id === props.state.selectedId)
  const list = ref(null)

  function select(r) {
    kept.value = r.id
    props.state.selectedId = r.id
    // An element out of the list (from "Also on") is shown in it.
    if (!visible.value.some((v) => v.id === r.id)) clear()
    if (byExposure.value) {
      const g = groups.value.find((x) => x.rows.some((v) => v.id === r.id))
      if (g && g.rows.length > 1 && !isOpen(g)) props.state.open.push(g.key)
    }
    nextTick(() => showId(list.value, r.id))
  }
  function toggle(g) {
    if (isOpen(g)) props.state.open.splice(props.state.open.indexOf(g.key), 1)
    else {
      props.state.open.push(g.key)
      if (!holds(g)) select(g.rows[0])
    }
  }

  // Come back to, or pointed at, from elsewhere: the selected one is in view.
  onMounted(() => { if (selected.value) select(selected.value) })

  /** Up and Down move over the names in view; one that stands for an exposure selects it. */
  function onKey(event) {
    const id = stepInList(event, list.value)
    if (id) select(rows.value.find((r) => r.id === id))
  }

  function clear() {
    const { selectedId, group, open } = props.state
    Object.assign(props.state, newExposuresState(), { selectedId, group, open })
  }

  // A changed filter starts afresh: the one kept for its decision may go, and the first match is selected if none is.
  watch(
    () => [props.state.search, props.state.severity, props.state.status, props.state.kinds, props.state.onRoute, props.state.noControl, props.state.place, props.state.technique, props.state.group],
    () => {
      kept.value = null
      parts.reset()
      if (!visible.value.some((r) => r.id === props.state.selectedId)) props.state.selectedId = groups.value[0]?.rows[0]?.id ?? null
    },
    { immediate: true, deep: true },
  )
</script>

<style scoped>
  .tr-exposures { height: 100%; display: flex; flex-direction: column; font-size: 0.875rem; }
  .tr-table .tr-on { max-width: 20ch; overflow: hidden; text-overflow: ellipsis; }
  .tr-row--aside { color: rgba(var(--v-theme-on-surface), 0.7); }
  .tr-row--child .tr-main { padding-left: 26px; }
  .tr-groupband th { background: rgba(var(--v-theme-on-surface), 0.05); }
  .tr-groupband .tr-link { font-weight: 500; margin-right: 0.75rem; }
  .tr-state { font-size: 0.8125rem; }</style>
<style scoped src="../styles/listDetails.css"></style>
<style scoped src="../styles/filterBar.css"></style>
