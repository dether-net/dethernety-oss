<!--
  RoutesView.vue: the routes the drawn data flows make, for three questions: how a crown jewel can be reached, how two
  components are connected, and what one component can reach. Each answers in a sentence, then in one table; beside it
  the selected route on the map, what every route between its ends passes, and its steps. A route is never called an
  attack, no route is never called safe, and what could not be worked out is said to be unknown.
-->
<template>
  <div :class="['tr-routes', `tr-${state.mode}`]">
    <div class="tr-bar">
      <SegmentedChoice :model-value="state.mode" :label="L.modeLabel" :options="MODES" @update:model-value="setMode" />
      <template v-if="state.mode === 'jewels'">
        <ComponentPicker v-model="state.from" :items="starts" :label="L.from" />
      </template>
      <template v-else-if="state.mode === 'between'">
        <ComponentPicker v-model="state.a" :items="components" :label="L.from" clearable />
        <v-btn icon="mdi-swap-horizontal" size="small" variant="text" :title="L.swap" :aria-label="L.swap" :disabled="!state.a && !state.b" @click="swap" />
        <ComponentPicker v-model="state.b" :items="components" :label="L.to" clearable />
      </template>
      <template v-else>
        <ComponentPicker v-model="state.root" :items="components" :label="L.from" clearable />
        <SegmentedChoice v-model="state.scope" :label="L.scopeLabel" :options="SCOPES" />
      </template>
    </div>
    <p v-if="answer.headline" class="tr-headline" role="status">{{ answer.headline }}</p>
    <p v-for="t in answer.lines" :key="t" class="tr-faint">{{ t }}</p>
    <p class="tr-faint">{{ L.note }}</p>

    <div class="tr-split">
      <div ref="list" class="tr-tablebox" @keydown="onKey">
        <p v-if="rows.length === 0 && answer.groups.every((g) => !g.foot)" class="tr-empty">{{ answer.empty }}</p>
        <table v-else class="tr-table">
          <thead>
            <tr>
              <th scope="col" class="tr-main">{{ L.columns[state.mode].main }}</th>
              <th scope="col" class="tr-num">{{ L.columns.steps }}</th>
              <th scope="col">{{ L.columns[state.mode].side }}</th>
            </tr>
          </thead>
          <tbody v-for="g in drawnGroups" :key="g.key">
            <tr v-if="g.title" class="tr-over"><th scope="colgroup" colspan="3"><button type="button" class="tr-link" @click="$emit('drill', g.key)">{{ g.title }}</button> <span class="tr-faint">{{ g.note }}</span></th></tr>
            <tr v-for="r in g.drawn" :key="r.key" :class="['tr-row', { 'tr-row--on': r.key === selected?.key }]" @click="select(r.key)">
              <td class="tr-main">
                <button type="button" class="tr-name" :data-id="r.key" :aria-current="r.key === selected?.key ? 'true' : undefined" @click.stop="select(r.key)">{{ r.text }}<span v-if="r.crownJewel || r.inferred" class="tr-second">{{ [r.crownJewel ? L.jewelMark : '', r.inferred ? L.inferred : ''].filter(Boolean).join(', ') }}</span></button>
              </td>
              <td class="tr-num">{{ r.steps }}</td>
              <td class="tr-side">{{ r.side }}</td>
            </tr>
            <tr v-if="g.drawn.length < g.rows.length"><td colspan="3"><button type="button" class="tr-link" @click="parts.more(g.key, g.drawn.length, ROWS)">{{ L.showMore(g.rows.length - g.drawn.length) }}</button></td></tr>
            <tr v-if="g.foot"><td colspan="3" class="tr-foot-cell">{{ g.foot }}</td></tr>
          </tbody>
        </table>
        <button v-if="drawnGroups.length < answer.groups.length" type="button" class="tr-link tr-more" @click="parts.more('groups', drawnGroups.length, JEWELS)">{{ L.showMoreJewels(answer.groups.length - drawnGroups.length) }}</button>
      </div>

      <section class="tr-details" :aria-label="selected ? L.chip(nameOf(selected.a), nameOf(selected.b)) : START.mapWhole">
        <div ref="details" class="tr-scroll">
          <h3 v-if="selected" class="tr-title">{{ L.chip(nameOf(selected.a), nameOf(selected.b)) }}</h3>
          <h3 v-else-if="chosen.length > 0" class="tr-title"><template v-for="(id, i) in chosen" :key="id">{{ i > 0 ? ' → ' : '' }}<button type="button" class="tr-link" @click="$emit('drill', id)">{{ nameOf(id) }}</button></template></h3>
          <PlaceMap small :near="ROUTE_NEAR" :hint="hint" :model-graph="modelGraph" :place="onMap" :also="reached" :pickable="state.mode !== 'jewels'" @pick="pick" />
          <template v-if="selected && steps">
            <template v-if="steps.hopCount > 0 && shared">
              <h4 class="tr-h">{{ L.sections.passes }}</h4>
              <p v-if="shared.outcome === 'not_computed'" class="tr-p">{{ L.passesUnknown }}</p>
              <template v-else-if="shared.chokePoints.length > 0">
                <p class="tr-p">{{ L.passes(shared.chokePoints.map((c) => c.name), shared.reachableOverFlows) }}</p>
                <p class="tr-faint">{{ L.passesHint(shared.chokePoints.length) }}</p>
              </template>
              <p v-else class="tr-p">{{ shared.hasDirectFlow ? L.passesDirect : L.passesNone }}</p>
              <p v-for="b in shared.bypassedChokePoints" :key="b.id" class="tr-p">{{ L.bypassed(b.name, b.bypassedBy.map((e) => e.flowName || '(unnamed flow)').join(', ')) }}</p>
            </template>

            <h4 class="tr-h">{{ state.mode === 'between' ? L.sections.route : L.sections.way }}</h4>
            <ol class="tr-steps">
              <li v-for="(x, i) in steps.nodes" :key="x.id">
                <p class="tr-p"><button type="button" class="tr-link tr-node" @click="$emit('drill', x.id)">{{ x.name }}</button> <span class="tr-faint">{{ nodeFacts(x) }}</span></p>
                <p v-if="steps.hops[i]" class="tr-hop">
                  <v-icon icon="mdi-arrow-down" size="14" aria-hidden="true" />
                  <span><template v-for="(e, k) in steps.hops[i].edges" :key="e.flowId">{{ k > 0 ? ', ' : '' }}<button type="button" class="tr-link" @click="$emit('drill', e.flowId)">{{ e.flowName || '(unnamed flow)' }}</button></template>
                    <span class="tr-faint"> {{ hopFacts(steps.hops[i]) }}</span></span>
                </p>
              </li>
            </ol>
            <p class="tr-p"><button type="button" class="tr-link" @click="showExposures">{{ L.showExposures }}</button></p>
            <p v-if="state.mode !== 'between'" class="tr-p"><button type="button" class="tr-link" @click="between(selected.a, selected.b)">{{ L.allBetween }}</button></p>
            <p v-if="state.mode !== 'from' || selected.b !== state.root" class="tr-p"><button type="button" class="tr-link" @click="from(state.mode === 'from' ? selected.b : selected.a)">{{ L.startFrom(nameOf(state.mode === 'from' ? selected.b : selected.a)) }}</button></p>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
  import { computed, nextTick, ref, watch } from 'vue'
  import PlaceMap from './PlaceMap.vue'
  import SegmentedChoice from './SegmentedChoice.vue'
  import { useListParts } from './listParts.js'
  import { showId, stepInList } from './showIn.js'
  import { ROUTES as L, START } from '../lib/strings.js'
  import ComponentPicker from './ComponentPicker.vue'
  import { betweenRows, componentTree, fromRows, jewelGroups, namesOf, routeSteps } from '../lib/routes.js'
  import { chokePoints, crownJewelIds, externalEntryIds, routeFlowIds } from '../lib/reachability.js'
  import { routeGapNote } from '../lib/completenessFlags.js'

  const props = defineProps({
    modelGraph: { type: Object, required: true },
    ledger: { type: Array, default: () => [] },
    /** newRoutesState(), held and kept by the shell. */
    state: { type: Object, required: true },
  })
  const emit = defineEmits(['drill', 'navigate'])

  const MODES = Object.entries(L.modes).map(([value, title]) => ({ value, title }))
  const SCOPES = Object.entries(L.scopes).map(([value, title]) => ({ value, title }))
  const ROUTE_NEAR = L.sections.route

  const names = computed(() => namesOf(props.modelGraph))
  const nameOf = (id) => names.value(id)
  const components = computed(() => componentTree(props.modelGraph, L.loose))
  const starts = computed(() => [{ title: L.outside, value: null, depth: 0, search: L.outside.toLowerCase() }, ...components.value])
  const gap = computed(() => routeGapNote(props.modelGraph))
  const nothing = (empty) => ({ headline: '', lines: [], groups: [], empty })

  /** The answer to the question in view: a sentence, lines under it, the groups of the table, or why there is none. */
  const answer = computed(() => {
    const { mode, from, a, b, root, scope } = props.state
    const extra = gap.value ? [L.gap(gap.value)] : []
    if (mode === 'jewels') {
      if (crownJewelIds(props.modelGraph).length === 0) return nothing(L.noJewels)
      if (!from && externalEntryIds(props.modelGraph).length === 0) return nothing(L.noExternal)
      const { computed: known, ways, groups } = jewelGroups(props.modelGraph, props.ledger, from)
      if (!known) return nothing(L.notWorkedOut)
      const one = groups.length === 1 ? groups[0] : null
      const headline = from && one ? (one.isOrigin ? L.isJewel(one.name) : L.jewelFrom(one.name, nameOf(from), ways[0])) : L.jewelsHeadline(groups, ways)
      return {
        headline,
        lines: extra,
        empty: headline,
        groups: groups.map((g) => ({
          key: g.id,
          title: g.name,
          note: L.accepted(g),
          foot: g.noWay.length > 0 ? `${L.noWay(g.noWay)}.` : g.isOrigin ? (from ? L.isJewel(g.name) : `${START.jewelOutside(g.name)}.`) : '',
          rows: g.rows.map((r) => ({ ...r, text: r.name, side: L.passed(r.passes, r.steps) })),
        })),
      }
    }
    if (mode === 'between') {
      if (!a || !b) return nothing(L.pickTwo)
      if (a === b) return nothing(L.same)
      const { result, rows } = betweenRows(props.modelGraph, props.ledger, a, b)
      if (result.outcome === 'not_computed') return nothing(L.notWorkedOut)
      if (result.outcome === 'beyond_max_hops') return nothing(L.tooLong(result))
      if (result.outcome !== 'route') return { ...nothing(L.noRoute(nameOf(a), nameOf(b))), lines: extra }
      return { headline: L.betweenHeadline(result), lines: extra, empty: '', groups: [{ key: 'routes', rows: rows.map((r) => ({ ...r, text: L.via(r.via), side: L.worst(r.worst) })) }] }
    }
    if (!root) return nothing(L.pickOne)
    const { result, rows } = fromRows(props.modelGraph, props.ledger, root, scope)
    if (!result.computed) return nothing(L.notWorkedOut)
    if (rows.length === 0) return { ...nothing(L.reachesNothing(nameOf(root))), lines: extra }
    return {
      headline: L.fromHeadline(result),
      lines: [L.crosses(result.boundariesCrossed.map((x) => x.boundaryName)), ...extra],
      empty: '',
      groups: [{ key: 'reached', rows: rows.map((r) => ({ ...r, text: r.name, side: L.worst(r.worst) })) }],
    }
  })
  const rows = computed(() => answer.value.groups.flatMap((g) => g.rows))
  const selected = computed(() => rows.value.find((r) => r.key === props.state.selectedKey) ?? rows.value[0] ?? null)
  /** The components asked about, to open them when no route does. */
  const chosen = computed(() => {
    const { mode, from: start, a, b, root } = props.state
    return [...new Set({ jewels: [start], between: [a, b], from: [root] }[mode])].filter(Boolean)
  })
  const steps = computed(() => (selected.value ? routeSteps(props.modelGraph, props.ledger, selected.value.nodes) : null))
  const shared = computed(() => (selected.value ? chokePoints(props.modelGraph, props.ledger, selected.value.a, selected.value.b) : null))
  const everywhere = computed(() => new Set((shared.value?.chokePoints ?? []).map((c) => c.id)))
  const reached = computed(() => (props.state.mode === 'from' ? rows.value.map((r) => r.b) : []))
  const onMap = computed(() => {
    const r = selected.value
    if (!r) return { id: props.state.mode === 'between' ? props.state.a ?? props.state.b : props.state.mode === 'from' ? props.state.root : null, name: '', flows: [], breaks: [], legend: L.legendStart }
    const onRoute = new Set(routeFlowIds(props.modelGraph, r.nodes))
    return { id: r.b, name: L.chip(nameOf(r.a), nameOf(r.b)), flows: (props.modelGraph.flows ?? []).filter((f) => onRoute.has(f.id)), breaks: [], legend: L.legend }
  })

  /** What a click on the map does next. */
  const hint = computed(() => {
    const { mode, a, b } = props.state
    if (mode === 'jewels') return ''
    if (mode === 'from') return L.hints.from
    if (!a) return L.hints.start
    return b ? L.hints.again : L.hints.end(nameOf(a))
  })
  // Another route starts at its top; the map above stays, so an enlarged one stays open while two are chosen.
  const details = ref(null)
  watch(() => [props.state.mode, selected.value?.a, selected.value?.key], () => { if (details.value) details.value.scrollTop = 0 })

  const nodeFacts = (x) =>
    [x.crownJewel ? L.jewelMark : '', everywhere.value.has(x.id) ? L.onEvery : '', L.open(x.liveCount, x.worstBand), x.standIn ? L.standIn : ''].filter(Boolean).join(' · ')
  const hopFacts = (hop) => {
    const names = (direction) => hop.crossings.filter((c) => c.direction === direction).map((c) => c.boundaryName)
    const [out, into] = [names('EXIT'), names('ENTER')]
    return [
      hop.moreEdges > 0 ? L.moreFlows(hop.moreEdges) : '',
      ...new Set(hop.inferredEdges.map(L.inferredEdge)),
      hop.maxSensitivity ? L.carries(hop.maxSensitivity) : hop.unclassifiedInMotion ? L.carriesUnclassified : '',
      out.length > 0 ? L.leaves(out) : '',
      into.length > 0 ? L.enters(into) : '',
      hop.liveCount > 0 ? L.open(hop.liveCount, hop.worstBand) : '',
    ].filter(Boolean).join(' · ')
  }

  const set = (next) => Object.assign(props.state, { selectedKey: null, ...next })
  const between = (a, b) => set({ mode: 'between', a, b })
  const from = (root) => set({ mode: 'from', root })
  const swap = () => set({ a: props.state.b, b: props.state.a })
  /** Another question starts from what is selected, where it can. */
  function setMode(mode) {
    const r = selected.value
    if (mode === 'between' && !props.state.a && !props.state.b && r) between(r.a, r.b)
    else if (mode === 'from' && !props.state.root && r) from(r.a)
    else set({ mode })
  }
  function pick(id) {
    if (props.state.mode === 'from') from(id)
    else if (!props.state.a || (props.state.a && props.state.b)) set({ a: id, b: null })
    else set({ b: id })
  }

  const list = ref(null)
  function select(key) {
    props.state.selectedKey = key
    nextTick(() => showId(list.value, key))
  }
  /** Up and Down move over the routes. */
  function onKey(event) {
    const key = stepInList(event, list.value)
    if (key) select(key)
  }
  // A crown jewel, or the routes to one, among very many: see listParts.js.
  const [JEWELS, ROWS] = [50, 100]
  const parts = useListParts()
  const isSelected = (r) => r.key === selected.value?.key
  const drawnGroups = computed(() => parts.first('groups', answer.value.groups, JEWELS, (g) => g.rows.some(isSelected)).map((g) => ({ ...g, drawn: parts.first(g.key, g.rows, ROWS, isSelected) })))
  watch(() => [props.state.mode, props.state.from, props.state.a, props.state.b, props.state.root, props.state.scope], parts.reset)

  const showExposures = () =>
    emit('navigate', { type: 'place', place: { name: L.chip(nameOf(selected.value.a), nameOf(selected.value.b)), elementIds: steps.value.elementIds } })
</script>

<style scoped>
  .tr-routes { height: 100%; display: flex; flex-direction: column; font-size: 0.875rem; }
  .tr-bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 6px; }
  .tr-headline { flex: none; margin: 8px 0 0; font-size: 1rem; }
  .tr-routes > .tr-faint { flex: none; }
  .tr-split { margin-top: 8px; }
  .tr-table .tr-over th { background: rgba(var(--v-theme-on-surface), 0.05); font-weight: 500; }
  .tr-over .tr-faint { margin-left: 0.75rem; font-weight: 400; }
  .tr-second { display: block; font-size: 0.8125rem; opacity: 0.7; }
  .tr-table .tr-side { min-width: 24ch; white-space: normal; line-height: 1.35; padding-block: 6px; }
  .tr-jewels .tr-side { min-width: 40ch; }
  .tr-table .tr-foot-cell { white-space: normal; height: auto; padding-block: 8px; opacity: 0.8; }
  .tr-steps { list-style: none; margin: 0 0 0.75rem; padding: 0; }
  .tr-node { font-weight: 500; }
  .tr-hop { display: flex; gap: 0.5rem; margin: 0.1rem 0 0.1rem 0.25rem; }
  .tr-hop .tr-faint { margin-left: 0.4rem; }
</style>
<style scoped src="../styles/listDetails.css"></style>
