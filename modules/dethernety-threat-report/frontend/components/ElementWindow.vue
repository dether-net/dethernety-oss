<!--
  ElementWindow.vue: one element of the model, whatever kind it is. At the left what it is and what it is connected to,
  each name leading on to that element; at the right where it is on the model and its exposures. It decides nothing: an
  exposure opens in the Exposures tab, where decisions are made. An issue or a risk raised here is about the element
  itself. Back goes to the element before it.
-->
<template>
  <v-card class="pa-0 ma-0 rounded-lg overflow-hidden tr-window">
    <div class="tr-window-bar bg-primary">
      <v-btn v-if="backTo" icon="mdi-arrow-left" size="small" variant="text" color="foreground" :title="L.back(backTo)" :aria-label="L.back(backTo)" @click="$emit('back')" />
      <v-icon :icon="ICONS[el.type] ?? 'mdi-help'" size="small" color="tertiary" aria-hidden="true" />
      <h2 class="text-body-large text-truncate tr-window-name">{{ el.name }}</h2>
      <v-spacer />
      <v-btn v-if="canEdit && el.found" variant="text" size="small" color="foreground" @click="$emit('edit', el.id, 'general')">{{ L.edit }}</v-btn>
      <v-btn icon="mdi-close" size="small" variant="text" color="foreground" :title="START.close" :aria-label="START.close" @click="$emit('close')" />
    </div>

    <p v-if="!el.found" class="tr-empty">{{ L.gone }}</p>
    <div v-else class="tr-window-body tr-panes">
      <div :key="el.id" class="tr-scroll">
        <p class="tr-facts">{{ [L.kinds[el.type], el.inferred ? ROUTES.inferredEdge(el.inferred) : '', el.className, el.type === 'Data' ? sensitivity(el.sensitivity) : ''].filter(Boolean).join(' · ') }}</p>
        <p v-if="el.description" class="tr-p tr-prose">{{ el.description }}</p>
        <template v-if="el.classDescription">
          <button type="button" class="tr-link" :aria-expanded="String(aboutClass === el.id)" @click="aboutClass = aboutClass === el.id ? null : el.id">{{ aboutClass === el.id ? L.hideClass : L.showClass(el.className) }}</button>
          <p v-if="aboutClass === el.id" class="tr-p tr-prose tr-faint">{{ el.classDescription }}</p>
        </template>

        <ul class="tr-list tr-notes">
          <li v-if="el.crownJewel">{{ START.isJewel }}. <button type="button" class="tr-link" @click="go({ type: 'jewels' })">{{ L.waysTo }}</button></li>
          <li v-if="jewels.length > 0">{{ EXPOSURES.route(jewels, onlyInferred(reachability, el.id)) }}. <button type="button" class="tr-link" @click="go({ type: 'jewels' })">{{ L.waysThrough }}</button></li>
          <li v-if="el.type === 'Component'"><button type="button" class="tr-link" @click="go({ type: 'routes', root: el.id })">{{ L.reaches }}</button></li>
          <li v-if="ownBreak" class="tr-warn"><v-icon icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" /> {{ ownBreak.say }}. <button type="button" class="tr-link" @click="go({ type: 'zoneRule', flowId: el.id })">{{ L.toRule }}</button></li>
        </ul>

        <template v-if="ends.length > 0">
          <h4 class="tr-h">{{ L.sections.ends }}</h4>
          <p class="tr-p"><template v-for="(e, i) in ends" :key="e.neighbourId">{{ i > 0 ? ' → ' : '' }}<ElementName :id="e.neighbourId" :name="e.neighbourName" :known="e.neighbourResolved" @open="$emit('drill', $event)" /></template></p>
        </template>

        <template v-if="flows.length > 0">
          <h4 class="tr-h">{{ L.sections.flows }} <span class="tr-count">{{ flows.length }}</span></h4>
          <ul class="tr-list">
            <li v-for="f in flows" :key="`${f.flowId}-${f.direction}`">
              {{ L.direction[f.direction] }} <ElementName :id="f.neighbourId" :name="f.neighbourName" :known="f.neighbourResolved" @open="$emit('drill', $event)" />
              <span class="tr-second"><button type="button" class="tr-link" @click="$emit('drill', f.flowId)">{{ f.flowName || '(unnamed flow)' }}</button>{{ f.inferred ? `, ${ROUTES.inferred}` : '' }}{{ f.maxSensitivity ? `, ${ROUTES.carries(f.maxSensitivity)}` : '' }}<template v-if="breaks.get(f.flowId)">, <v-icon icon="mdi-alert-outline" size="14" color="warning" aria-hidden="true" /> {{ L.breaks }}</template></span>
            </li>
          </ul>
        </template>

        <template v-if="profile.dataHandled.length > 0">
          <h4 class="tr-h">{{ el.type === 'DataFlow' ? L.sections.carries : L.sections.holds }}</h4>
          <ul class="tr-list">
            <li v-for="d in profile.dataHandled" :key="d.id"><ElementName :id="d.id" :name="d.name" known @open="$emit('drill', $event)" /> <span class="tr-faint">{{ sensitivity(d.sensitivity) }}, {{ L.open(d.liveCount) }}</span></li>
          </ul>
        </template>

        <template v-if="el.type === 'Data'">
          <h4 class="tr-h">{{ L.sections.heldBy }}</h4>
          <p v-if="profile.handledByElements.length === 0" class="tr-p">{{ L.heldByNone }}</p>
          <ul v-else class="tr-list">
            <li v-for="h in profile.handledByElements" :key="h.id"><ElementName :id="h.id" :name="h.name" :known="h.resolved" @open="$emit('drill', $event)" /> <span class="tr-faint">{{ standing(h, KIND_WORDS[h.type]) }}</span></li>
          </ul>
        </template>

        <template v-if="zone">
          <h4 class="tr-h">{{ L.sections.zone }}</h4>
          <p class="tr-p">{{ zone.effectiveZone ? L.zone(zone) : L.zoneUnknown }}<template v-if="canEdit"> · <button type="button" class="tr-link" @click="$emit('edit', el.id, 'zoning')">{{ ZONES.openZoning }}</button></template></p>
          <p v-if="zone.domains.length > 0" class="tr-p">{{ L.functions(zone.domains) }}</p>
          <p v-if="zone.planes.length > 0" class="tr-p">{{ L.planes(zone.planes) }}</p>
          <ul v-if="channels.length > 0" class="tr-list">
            <li v-for="c in channels" :key="`${c.out}-${c.peerId}`">{{ c.out ? L.channelTo : L.channelFrom }} <ElementName :id="c.peerId" :name="c.peerName" :known="c.peerResolved" @open="$emit('drill', $event)" /><span class="tr-second">{{ c.justification ? ZONES.channelReason(c.justification) : ZONES.channelNoReason }}</span></li>
          </ul>
        </template>

        <template v-if="inside.length > 0">
          <h4 class="tr-h">{{ L.sections.inside }} <span class="tr-count">{{ inside.length }}</span></h4>
          <ul class="tr-list"><li v-for="x in inside" :key="x.id"><ElementName :id="x.id" :name="x.name" known @open="$emit('drill', $event)" /> <span class="tr-faint">{{ standing(x, KIND_WORDS[x.type]) }}</span></li></ul>
        </template>

        <template v-if="around.length > 0">
          <h4 class="tr-h">{{ L.sections.around }}</h4>
          <ul class="tr-list"><li v-for="b in around" :key="b.id"><ElementName :id="b.id" :name="b.name" known @open="$emit('drill', $event)" /> <span class="tr-faint">{{ standing(b, zoneWord(b.zone)) }}</span></li></ul>
        </template>

        <h4 class="tr-h">{{ L.sections.controls }}</h4>
        <p v-if="profile.controls.length === 0" class="tr-p">{{ L.noControls }}</p>
        <ul v-else class="tr-list"><li v-for="c in profile.controls" :key="c.id">{{ c.name }}</li></ul>
        <p v-if="canEdit" class="tr-p"><button type="button" class="tr-link" @click="$emit('edit', el.id, 'controls')">{{ L.openControls }}</button></p>

        <template v-if="profile.whoRuns">
          <h4 class="tr-h">{{ WHO_RUNS_COPY.title }}</h4>
          <p v-for="text in profile.whoRuns.texts" :key="text" class="tr-p">{{ text }}</p>
        </template>
      </div>

      <div :key="`${el.id}-at`" class="tr-scroll tr-right">
        <PlaceMap small :near="L.near" :model-graph="modelGraph" :place="onMap" />
        <h4 class="tr-h">{{ L.sections.exposures }} <span class="tr-count">{{ own.liveCount }}</span></h4>
        <p v-if="own.setApartCount > 0" class="tr-p">{{ L.setApart(own.setApartCount) }}</p>
        <p v-else-if="own.liveCount === 0" class="tr-p">{{ L.noExposure }}</p>
        <template v-if="own.liveCount > 0">
          <p class="tr-faint">{{ L.decideThere }}</p>
          <ExposureRows :rows="own.live" @open="openExposure" />
        </template>
        <template v-if="own.dispositionedCount > 0">
          <h4 class="tr-h">{{ EXPOSURES.aside }} <span class="tr-count">{{ own.dispositionedCount }}</span></h4>
          <ExposureRows :rows="own.dispositioned" @open="openExposure" />
        </template>
      </div>
    </div>
    <footer v-if="el.found && raises.length > 0" class="tr-foot">
      <div class="tr-foot-row">
        <v-btn v-for="key in raises" :key="key" variant="text" size="small" color="secondary" :title="L.hints[key]" @click="$emit('act', key, { elementId: el.id })">{{ EXPOSURES.actions[key] }}</v-btn>
      </div>
    </footer>
  </v-card>
</template>

<script setup>
  import { computed, h, ref } from 'vue'
  import PlaceMap from './PlaceMap.vue'
  import { Severity } from './severityWord.js'
  import { ELEMENT as L, EXPOSURES, KIND_WORDS, ROUTES, START, ZONES, zoneWord } from '../lib/strings.js'
  import { computeComponentProfile, mapPlace } from '../lib/componentProfile.js'
  import { dispositionKindLabel } from '../lib/aggregateLedger.js'
  import { onlyInferred } from '../lib/exposures.js'
  import { drawnBoundaries } from '../lib/modelLayout.js'
  import { zoneRows } from '../lib/zoneRules.js'
  import { WHO_RUNS_COPY } from '../lib/whoRunsIt.js'

  const props = defineProps({
    elementId: { type: String, required: true },
    /** The name of the element Back returns to; empty without one. */
    backTo: { type: String, default: '' },
    ledger: { type: Array, required: true },
    modelGraph: { type: Object, required: true },
    zoning: { type: Object, required: true },
    crossings: { type: Object, required: true },
    reachability: { type: Object, required: true },
    operation: { type: Object, default: null },
    canEdit: { type: Boolean, default: false },
    /** What the platform lets a report raise: 'issue', 'risk'. */
    raises: { type: Array, default: () => [] },
  })
  const emit = defineEmits(['back', 'close', 'drill', 'edit', 'navigate', 'act'])

  const ICONS = { Component: 'mdi-cube-outline', DataFlow: 'mdi-arrow-right-bold-outline', SecurityBoundary: 'mdi-select', Data: 'mdi-database-outline' }

  /** An element's name that opens it, or plain text for one the report does not hold. */
  const ElementName = ({ id, name, known }, { emit: send }) => (known ? h('button', { type: 'button', class: 'tr-link', onClick: () => send('open', id) }, name) : h('span', name))
  ElementName.props = { id: String, name: String, known: Boolean }
  ElementName.emits = ['open']

  /** The exposures as rows: severity, score, name, and the decision where there is one. */
  const ExposureRows = ({ rows }, { emit: send }) =>
    h('ul', { class: 'tr-rows' }, rows.map((f) =>
      h('li', { key: f.id }, [
        h(Severity, { band: f.band }),
        h('span', { class: 'tr-score' }, f.score ?? '–'),
        h('span', [
          h('button', { type: 'button', class: 'tr-link', onClick: () => send('open', f) }, f.name),
          f.live && f.lifecycle !== 'confirmed' ? null : h('span', { class: 'tr-faint' }, ` ${f.live ? EXPOSURES.status.confirmed : dispositionKindLabel(f.dispositionKind)}`),
        ]),
      ]),
    ))
  ExposureRows.props = ['rows']
  ExposureRows.emits = ['open']

  const profile = computed(() => computeComponentProfile(props.elementId, { ledger: props.ledger, modelGraph: props.modelGraph, zoning: props.zoning, operation: props.operation }))
  const el = computed(() => profile.value.element)
  const own = computed(() => profile.value.ownExposures)
  const zone = computed(() => profile.value.zoning)
  /** The broken zone rules by flow. */
  const breaks = computed(() => new Map(zoneRows(props.crossings, props.modelGraph).filter((r) => r.group === 'break').map((r) => [r.id, r])))
  const ownBreak = computed(() => breaks.value.get(el.value.id) ?? null)
  const ends = computed(() => (el.value.type === 'DataFlow' ? profile.value.neighbours : []))
  const flows = computed(() => (el.value.type === 'Component' ? profile.value.neighbours : []))
  // The model's own outermost boundary is not on the diagram, so it is no place to stand in.
  const drawn = computed(() => new Set(drawnBoundaries(props.modelGraph).map((b) => b.id)))
  const around = computed(() => profile.value.boundaryContext.filter((b) => b.id !== el.value.id && drawn.value.has(b.id)))
  const inside = computed(() => profile.value.inside)
  const channels = computed(() => (zone.value ? [...zone.value.outboundConduits.map((c) => ({ ...c, out: true })), ...zone.value.inboundConduits.map((c) => ({ ...c, out: false }))] : []))
  const jewels = computed(() => {
    const names = new Map((props.reachability.jewels ?? []).map((j) => [j.jewelId, j.jewelName || '(unnamed)']))
    return [...(props.reachability.routeElementToJewels?.get(el.value.id) ?? [])].filter((id) => id !== el.value.id).map((id) => names.get(id) ?? '(unnamed)')
  })
  const onMap = computed(() => mapPlace(profile.value, props.modelGraph, new Set(breaks.value.keys())))

  const sensitivity = (level) => (level ? ZONES.sensitivity(level) : ZONES.unclassified)
  const standing = (x, first) => [first, L.open(x.liveCount, x.worstBand), x.hasControl ? L.hasControl : ''].filter(Boolean).join(', ')

  const aboutClass = ref(null)
  const go = (intent) => emit('navigate', intent)
  const openExposure = (f) => go({ type: 'exposure', id: f.id, element: { id: el.value.id, name: el.value.name } })
</script>

<style scoped>
  .tr-window-name { font-weight: 400; margin: 0; }
  .tr-panes { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); line-height: 1.5; }
  .tr-panes > .tr-scroll { height: 100%; }
  .tr-right { border-left: thin solid rgba(var(--v-border-color), 0.25); }
  @media (max-width: 960px) {
    .tr-panes { grid-template-columns: minmax(0, 1fr); overflow-y: auto; }
    .tr-panes > .tr-scroll { height: auto; overflow: visible; }
    .tr-right { border-left: 0; }
  }
  .tr-prose { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 0.35rem; }
  .tr-notes { margin-top: 0.6rem; }
  .tr-list > li { padding: 2px 0; }
  .tr-second { display: block; font-size: 0.8125rem; color: rgba(var(--v-theme-on-surface), 0.7); }
  .tr-count { opacity: 0.8; margin-left: 0.4rem; color: rgb(var(--v-theme-on-surface)); }
  .tr-panes :deep(.tr-rows) { list-style: none; margin: 0.35rem 0 0; padding: 0; }
  .tr-panes :deep(.tr-rows li) { display: grid; grid-template-columns: 9ch 4ch minmax(0, 1fr); gap: 0.75rem; padding: 6px 0; border-bottom: thin solid rgba(var(--v-border-color), 0.12); }
  .tr-panes :deep(.tr-rows button) { background: none; border: 0; padding: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; }
  .tr-panes :deep(.tr-rows button:hover) { text-decoration: underline; text-underline-offset: 2px; }
  .tr-panes :deep(.tr-rows button:focus-visible) { outline: 2px solid rgb(var(--v-theme-on-surface)); outline-offset: 1px; }
  .tr-panes :deep(.tr-rows li:hover) { background: rgba(var(--v-theme-on-surface), 0.04); }
  .tr-panes :deep(.tr-score) { text-align: right; font-variant-numeric: tabular-nums; }
  .tr-panes :deep(.tr-rows .tr-faint) { margin-left: 0.4rem; }
</style>
<style scoped src="../styles/listDetails.css"></style>
<style scoped src="../styles/window.css"></style>
