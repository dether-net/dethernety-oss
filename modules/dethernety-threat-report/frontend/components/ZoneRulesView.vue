<!--
  ZoneRulesView.vue: the data flows that cross a boundary, judged by the zones the person set. Those that break a rule
  come first, then those worth a check; the rest are folded with their count, never called good. Beside the table, the
  selected flow: where it runs, why it is there and what would mend it. The approved channels and the notes on how the
  zones are set have lists of their own, shown only when they hold something.
-->
<template>
  <div class="tr-zones">
    <p class="tr-headline">{{ rows.length > 0 ? L.headline(rows) : noZoneRows(modelGraph, known) }}</p>
    <p class="tr-faint">{{ L.note }} <button type="button" class="tr-link" :aria-expanded="String(help)" @click="help = !help">{{ L.zonesTitle }}</button></p>
    <ul v-if="help" class="tr-help">
      <li v-for="[zone, text] in L.zones" :key="zone"><strong>{{ zoneWord(zone) }}</strong>: {{ text }}</li>
    </ul>
    <ul v-if="flags.length > 0" class="tr-flags">
      <li v-for="f in flags" :key="f"><v-icon icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" /> {{ f }}</li>
    </ul>
    <SegmentedChoice v-if="lists.length > 1" v-model="state.list" :label="L.listLabel" :options="lists" class="tr-lists" />

    <div v-if="shownList === 'flows' && rows.length > 0" class="tr-split">
      <div ref="list" class="tr-tablebox" @keydown="onKey">
        <table class="tr-table">
          <thead>
            <tr>
              <th scope="col" class="tr-main">{{ L.columns.flow }}</th>
              <th scope="col">{{ L.columns.zones }}</th>
              <th scope="col">{{ L.columns.carries }}</th>
              <th scope="col">{{ L.columns.exposures }}</th>
            </tr>
          </thead>
          <tbody v-for="g in groups" :key="g.key">
            <tr class="tr-band">
              <th scope="colgroup" colspan="4">{{ L.groups[g.key] }} <span class="tr-count">{{ g.rows.length }}</span>
                <button v-if="g.folds" type="button" class="tr-link tr-fold" :aria-expanded="String(state.rest)" @click="state.rest = !state.rest">{{ state.rest ? L.hideRest : L.showRest(g.rows.length) }}</button>
              </th>
            </tr>
            <template v-if="!g.folds || state.rest">
              <template v-for="(r, i) in g.drawn" :key="r.id">
              <!-- What the rules say, once over the flows they say it on. -->
              <tr v-if="r.say !== g.rows[i - 1]?.say" class="tr-say"><th scope="colgroup" colspan="4">{{ r.say }}</th></tr>
              <tr :class="['tr-row', { 'tr-row--on': r.id === selected?.id }]" @click="select(r.id)">
                <td class="tr-main">
                  <button type="button" class="tr-name" :data-id="r.id" :aria-current="r.id === selected?.id ? 'true' : undefined" @click.stop="select(r.id)">{{ r.name }}<span class="tr-second">{{ L.ends(r) }}</span></button>
                </td>
                <td>{{ L.zonePair(r.verdict) }}</td>
                <td>{{ carriedBy(r) }}</td>
                <td>{{ L.exposuresShort(r) }}</td>
              </tr>
              </template>
              <tr v-if="g.drawn.length < g.rows.length"><td colspan="4"><button type="button" class="tr-link" @click="parts.more(g.key, g.drawn.length, ROWS)">{{ L.showMore(g.rows.length - g.drawn.length) }}</button></td></tr>
            </template>
          </tbody>
        </table>
      </div>

      <section class="tr-details" :aria-label="selected ? selected.name : L.pick">
        <p v-if="!selected" class="tr-pick">{{ L.pick }}</p>
        <div v-else :key="selected.id" class="tr-scroll">
          <h3 class="tr-title">{{ selected.name }}</h3>
          <p class="tr-p">
            <button type="button" class="tr-link" @click="$emit('drill', selected.source.id)">{{ selected.source.name }}</button> →
            <button type="button" class="tr-link" @click="$emit('drill', selected.target.id)">{{ selected.target.name }}</button>
            <template v-if="canEdit"> · <button type="button" class="tr-link" @click="$emit('edit', selected.id, 'general')">{{ START.edit }}</button></template>
          </p>
          <PlaceMap small :near="START.mapFlow" class="tr-flowmap" :model-graph="modelGraph" :place="onMap" />

          <h4 class="tr-h">{{ L.sections.rules }}</h4>
          <p class="tr-p"><v-icon v-if="selected.group === 'break'" icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" /> {{ selected.say }}.</p>
          <p v-if="selected.illegalChannel" class="tr-p">{{ L.illegalChannel }}.</p>
          <template v-if="L.mend(selected.reason)">
            <h4 class="tr-h">{{ L.sections.mend }}</h4>
            <p class="tr-p">{{ L.mend(selected.reason) }}.</p>
            <p v-if="canEdit && mendAt" class="tr-p"><button type="button" class="tr-link" @click="$emit('edit', mendAt.id, 'zoning')">{{ L.approve(mendAt.name) }}</button></p>
          </template>

          <h4 class="tr-h">{{ L.sections.carries }}</h4>
          <p v-if="selected.data.length === 0" class="tr-p">{{ L.carriesNothing }}</p>
          <ul v-else class="tr-list">
            <li v-for="d in selected.data" :key="d.id"><button type="button" class="tr-link" @click="$emit('drill', d.id)">{{ d.name }}</button> <span class="tr-faint">{{ d.sensitivity ? L.sensitivity(d.sensitivity) : L.unclassified }}</span></li>
          </ul>

          <h4 class="tr-h">{{ L.sections.crosses }}</h4>
          <ul class="tr-list">
            <li v-for="b in selected.boundaries" :key="`${b.id}-${b.enters}`">{{ b.enters ? L.enters : L.leaves }} <button type="button" class="tr-link" @click="$emit('drill', b.id)">{{ b.name }}</button> <span class="tr-faint">{{ L.boundaryState(b) }}</span></li>
            <li v-if="selected.moreBoundaries > 0" class="tr-faint">{{ L.moreBoundaries(selected.moreBoundaries) }}</li>
          </ul>

          <h4 class="tr-h">{{ L.sections.exposures }}</h4>
          <p class="tr-p">{{ L.exposuresOn(selected) }} <button v-if="selected.openCount > 0" type="button" class="tr-link" @click="showExposures(selected)">{{ L.show }}</button></p>
          <p class="tr-p">{{ selected.hasControl ? L.control : L.noControl }}</p>
        </div>
        <!-- Not on a flow the rules have nothing against. -->
        <footer v-if="selected && selected.group !== 'rest' && raises.length > 0" class="tr-foot">
          <div class="tr-foot-row">
            <v-btn v-for="key in raises" :key="key" variant="text" size="small" color="secondary" :title="L.hints[key]" @click="raise(key)">{{ EXPOSURES.actions[key] }}</v-btn>
          </div>
        </footer>
      </section>
    </div>

    <ul v-else-if="shownList === 'channels'" class="tr-cards">
      <li v-for="c in channels" :key="c.key">
        <button type="button" class="tr-link" @click="$emit('drill', c.sourceId)">{{ c.sourceName }}</button> → <button type="button" class="tr-link" @click="$emit('drill', c.peerId)">{{ c.peerName }}</button>
        <template v-if="canEdit"> · <button type="button" class="tr-link" @click="$emit('edit', c.sourceId, 'zoning')">{{ L.openZoning }}</button></template>
        <p class="tr-p">{{ c.allowed ? L.channelUnused : L.channelNotAllowed }}. {{ c.justification ? L.channelReason(c.justification) : c.allowed ? L.channelNoReason : '' }}</p>
      </li>
    </ul>

    <div v-else-if="shownList === 'notes'" class="tr-cards">
      <section v-for="g in notes" :key="g.kind">
        <h4 class="tr-h">{{ L.noteKinds[g.kind][0] }}</h4>
        <p class="tr-faint">{{ L.noteKinds[g.kind][1] }}</p>
        <ul class="tr-list">
          <li v-for="it in g.items" :key="it.boundaryId">
            <button type="button" class="tr-link" @click="canEdit ? $emit('edit', it.boundaryId, 'zoning') : $emit('drill', it.boundaryId)">{{ it.name }}</button>
            <span class="tr-faint"> {{ zoneWord(zoning.effectiveZones?.[it.boundaryId]?.zone) }}</span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<script setup>
  import { computed, nextTick, onMounted, ref } from 'vue'
  import PlaceMap from './PlaceMap.vue'
  import SegmentedChoice from './SegmentedChoice.vue'
  import { useListParts } from './listParts.js'
  import { showId, stepInList } from './showIn.js'
  import { EXPOSURES, START, ZONES as L, zoneWord } from '../lib/strings.js'
  import { drawnBoundaries } from '../lib/modelLayout.js'
  import { carriedBy, noZoneRows, zoneFlags } from '../lib/reportWords.js'
  import { GROUPS, channelRows, mendedByChannel, zoneRows, zonesKnown } from '../lib/zoneRules.js'
  import { zoneNotes } from '../lib/zoningPolicy.js'

  const props = defineProps({
    modelGraph: { type: Object, required: true },
    crossings: { type: Object, required: true },
    zoning: { type: Object, required: true },
    /** newZonesState(), held and kept by the shell. */
    state: { type: Object, required: true },
    canEdit: { type: Boolean, default: false },
    /** What the platform lets a report raise: 'issue', 'risk'. */
    raises: { type: Array, default: () => [] },
  })
  const emit = defineEmits(['drill', 'edit', 'navigate', 'act'])

  const known = computed(() => zonesKnown(props.zoning, props.modelGraph))
  const rows = computed(() => (known.value ? zoneRows(props.crossings, props.modelGraph) : []))
  const channels = computed(() => (known.value ? channelRows(props.crossings) : []))
  const notes = computed(() => (known.value ? zoneNotes(props.zoning, props.modelGraph) : []))
  const noteCount = computed(() => notes.value.reduce((n, g) => n + g.items.length, 0))
  const lists = computed(() =>
    [['flows', rows.value.length], ['channels', channels.value.length], ['notes', noteCount.value]]
      .filter(([key, count]) => key === 'flows' || count > 0)
      .map(([value, count]) => ({ value, title: L.lists[value](count) })),
  )
  const shownList = computed(() => (lists.value.some((l) => l.value === props.state.list) ? props.state.list : 'flows'))
  const flags = computed(() => (known.value ? zoneFlags(props.crossings, rows.value, props.modelGraph, props.zoning) : []))

  const help = ref(false)
  // The flows of a group among very many: see listParts.js.
  const ROWS = 300
  const parts = useListParts()
  // The other crossings fold only under something that comes before them.
  const groups = computed(() => {
    const held = GROUPS.map((key) => ({ key, rows: rows.value.filter((r) => r.group === key) })).filter((g) => g.rows.length > 0)
    return held.map((g) => ({ ...g, folds: g.key === 'rest' && held.length > 1, drawn: parts.first(g.key, g.rows, ROWS, (r) => r.id === props.state.selectedId) }))
  })
  const selected = computed(() => rows.value.find((r) => r.id === props.state.selectedId) ?? rows.value[0] ?? null)
  const onMap = computed(() => {
    const r = selected.value
    const flow = { id: r.id, sourceId: r.source.id, targetId: r.target.id }
    return { id: null, name: r.name, flows: [flow], breaks: r.group === 'break' ? [flow] : [] }
  })
  /** Where an approved channel is set: the boundary the flow leaves. */
  const mendAt = computed(() => {
    const id = mendedByChannel(selected.value?.reason) ? selected.value.source.boundaryId : null
    // The model's own outermost boundary is not on the diagram and has no zoning to open.
    const boundary = drawnBoundaries(props.modelGraph).find((b) => b.id === id)
    return boundary ? { id, name: boundary.name || '(unnamed)' } : null
  })

  const list = ref(null)
  function select(id) {
    props.state.selectedId = id
    nextTick(() => showId(list.value, id))
  }
  /** Up and Down move over the flows in view. */
  function onKey(event) {
    const id = stepInList(event, list.value)
    if (id) select(id)
  }

  /** Both are linked to the flow, since a rule is nothing in the model. A risk starts with its cause alone. */
  function raise(key) {
    const r = selected.value
    const topic = L.issueName(r)
    emit('act', key, key === 'issue' ? { elementId: r.id, topic, finding: { id: `zone-rule:${r.id}`, name: topic, description: L.issueText(r) } } : { elementId: r.id, cause: L.cause(r) })
  }
  const showExposures = (r) => emit('navigate', { type: 'place', place: { name: r.name, elementIds: [r.id] } })
  // Come back to, or pointed at, from elsewhere: the selected one is in view.
  if (props.state.selectedId && selected.value?.group === 'rest') props.state.rest = true
  onMounted(() => { if (props.state.selectedId) select(props.state.selectedId) })
</script>

<style scoped>
  .tr-zones { height: 100%; display: flex; flex-direction: column; font-size: 0.875rem; }
  .tr-headline { flex: none; margin: 0.25rem 0 0; font-size: 1rem; }
  .tr-zones > .tr-faint { flex: none; }
  .tr-help, .tr-flags { flex: none; list-style: none; margin: 0.4rem 0 0; padding: 0; font-size: 0.8125rem; }
  .tr-help { display: grid; grid-template-columns: repeat(auto-fit, minmax(48ch, 1fr)); gap: 0 1.5rem; }
  .tr-lists { align-self: flex-start; margin-top: 8px; }
  .tr-split { margin-top: 8px; }
  .tr-table .tr-say th { white-space: normal; background: rgba(var(--v-theme-on-surface), 0.02); font-weight: 500; }
  .tr-second { display: block; font-size: 0.8125rem; opacity: 0.7; }
  .tr-count { opacity: 0.8; margin-left: 0.4rem; color: rgb(var(--v-theme-on-surface)); }
  .tr-fold { margin-left: 1rem; font-size: 0.8125rem; text-transform: none; letter-spacing: normal; font-weight: 400; }
  .tr-flowmap { margin-top: 0.2rem; }
  .tr-cards { flex: 1 1 0; min-height: 0; overflow-y: auto; list-style: none; margin: 8px 0 0; padding: 0 16px 12px; border: thin solid rgba(var(--v-border-color), 0.25); border-radius: 8px; }
  .tr-cards > li { padding: 10px 0; border-bottom: thin solid rgba(var(--v-border-color), 0.12); }
</style>
<style scoped src="../styles/listDetails.css"></style>
