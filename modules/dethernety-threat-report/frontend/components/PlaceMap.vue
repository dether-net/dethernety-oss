<!--
  PlaceMap.vue: one place, flow or route on the model's own layout. What is selected is drawn strong and named; the rest
  is faint and without names, so nothing overprints. The component nearest to the pointer says its name and boundary at
  once, and that is the one a click chooses. Enlarged, the map zooms and moves, and more names appear as there is room.
-->
<template>
  <figure ref="figure" :class="['tr-map', { 'tr-map--small': small, 'tr-map--large': large }]">
    <figcaption class="tr-map-head">
      <span v-if="hint" class="tr-map-hint" role="status">{{ hint }}</span>
      <span v-else-if="!small" class="tr-map-title">{{ place.name ? START.map(place.name) : '' }}</span>
      <span class="tr-map-tools">
        <button v-if="!large && focused" type="button" class="tr-link" @click="show(!whole)">{{ whole ? near : START.mapWhole }}</button>
        <template v-if="large">
          <button v-if="focused" type="button" class="tr-link" @click="show(false)">{{ near }}</button>
          <button type="button" class="tr-link" @click="show(true)">{{ START.mapWhole }}</button>
          <v-btn icon="mdi-minus" size="small" density="comfortable" variant="text" :title="START.zoomOut" :aria-label="START.zoomOut" @click="zoom(1.4)" />
          <v-btn icon="mdi-plus" size="small" density="comfortable" variant="text" :title="START.zoomIn" :aria-label="START.zoomIn" @click="zoom(1 / 1.4)" />
        </template>
        <v-btn v-else icon="mdi-arrow-expand" size="small" density="comfortable" variant="text" :title="START.enlarge" :aria-label="START.enlarge" @click="enlarged = true" />
      </span>
    </figcaption>
    <svg
      ref="svg"
      :viewBox="`${view.x} ${view.y} ${view.w} ${view.h}`"
      :class="['tr-map-svg', { 'tr-map-svg--pick': pickable && hovered, 'tr-map-svg--drag': large && !(pickable && hovered) }]"
      role="img"
      :aria-label="place.name ? START.map(place.name) : START.mapWhole"
      preserveAspectRatio="xMidYMid meet"
      @pointermove="onMove"
      @pointerleave="onLeave"
      @pointerdown="onDown"
      @pointerup="onUp"
      @pointercancel="onCancel"
      @wheel="onWheel"
    >
      <defs>
        <marker v-for="k in ['flow', 'break']" :id="`${uid}-${k}`" :key="k" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
          <path d="M0,0 L7,3 L0,6 z" :class="`tr-arrow-${k}`" />
        </marker>
      </defs>
      <!-- All shapes, drawn again only when one of them changes: not while the pointer moves over them. -->
      <g v-memo="[drawn, chosen, others]">
        <rect v-for="b in layout.boundaries" :key="b.id" :x="b.x" :y="b.y" :width="b.w" :height="b.h" :rx="4 * unit" :class="['tr-boundary', { 'tr-boundary--on': chosen.has(b.id) }]" />
        <line
          v-for="f in drawn.flows"
          :key="f.id"
          :x1="f.x1"
          :y1="f.y1"
          :x2="f.x2"
          :y2="f.y2"
          :class="['tr-flow', f.kind && `tr-flow--${f.kind}`]"
          :marker-end="f.kind ? `url(#${uid}-${f.kind === 'break' ? 'break' : 'flow'})` : undefined"
        />
        <rect
          v-for="c in drawn.components"
          :key="c.id"
          :x="c.x - c.hw"
          :y="c.y - c.hh"
          :width="2 * c.hw"
          :height="2 * c.hh"
          :rx="Math.min(3 * unit, c.hh / 2)"
          :class="['tr-node', c.kind ? `tr-node--${c.kind}` : others.has(c.id) && 'tr-node--also']"
        />
      </g>
      <rect v-if="hovered" :x="hovered.x - hovered.hw - 3 * unit" :y="hovered.y - hovered.hh - 3 * unit" :width="2 * hovered.hw + 6 * unit" :height="2 * hovered.hh + 6 * unit" :rx="4 * unit" class="tr-hovered" />
      <text v-for="t in names" :key="t.key" :x="t.x" :y="t.y" :font-size="t.size * unit" :text-anchor="t.anchor" :class="t.boundary ? 'tr-boundary-name' : 'tr-node-name'">{{ t.text }}</text>
    </svg>
    <div v-if="tip" class="tr-tip" :style="{ left: `${tip.left}px`, top: `${tip.top}px` }">{{ tip.name }}<span v-if="tip.boundary" class="tr-tip-where">{{ tip.boundary }}</span></div>
    <ul v-if="!small" class="tr-legend">
      <li v-if="place.id"><span class="tr-key tr-key--place" aria-hidden="true" />{{ place.legend?.place ?? START.legend.place }}</li>
      <li v-if="place.flows.length > place.breaks.length"><span class="tr-key tr-key--flow" aria-hidden="true" />{{ place.legend?.into ?? START.legend.into }}</li>
      <li v-if="place.breaks.length > 0"><span class="tr-key tr-key--break" aria-hidden="true" />{{ START.legend.breaks }}</li>
      <li v-if="large" class="tr-map-how">{{ START.mapHow }}</li>
    </ul>

    <v-dialog v-if="!large" v-model="enlarged" width="94vw" height="90vh" :aria-label="place.name || START.mapWhole">
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden tr-window">
        <div class="tr-window-bar bg-primary">
          <v-icon icon="mdi-map-outline" size="small" color="tertiary" aria-hidden="true" />
          <span class="text-body-large text-truncate">{{ place.name || START.mapWhole }}</span>
          <v-spacer />
          <v-btn icon="mdi-close" size="small" variant="text" color="foreground" :title="START.close" :aria-label="START.close" @click="enlarged = false" />
        </div>
        <PlaceMap large :model-graph="modelGraph" :place="place" :near="near" :also="also" :pickable="pickable" :hint="hint" class="tr-window-body" @pick="$emit('pick', $event)" />
      </v-card>
    </v-dialog>
  </figure>
</template>

<script setup>
  import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
  import { useFocusBack } from './focusBack.js'
  import { START } from '../lib/strings.js'
  import { modelLayout } from '../lib/modelLayout.js'

  defineOptions({ name: 'PlaceMap' })
  const props = defineProps({
    modelGraph: { type: Object, required: true },
    /** What is selected: { id, name, flows, breaks, legend?, at?, boundaries? }. A component with its flows, or without an
     *  id one flow by itself; `at` holds more components, `boundaries` the ids of boundaries to draw strong. */
    place: { type: Object, required: true },
    /** Without its title and legend, where what is beside it says both. */
    small: { type: Boolean, default: false },
    /** Filling a dialog: it zooms and moves. */
    large: { type: Boolean, default: false },
    /** The words that zoom back to what is selected. */
    near: { type: String, default: START.mapPlace },
    /** Components to outline without a name: what a component reaches, beyond the route shown. */
    also: { type: Array, default: () => [] },
    pickable: { type: Boolean, default: false },
    hint: { type: String, default: '' },
  })
  const emit = defineEmits(['pick'])

  const uid = `tr${useId()}`
  const enlarged = ref(false)
  useFocusBack(() => enlarged.value)
  const short = (name, max) => (name && name.length > max ? `${name.slice(0, max - 1)}…` : name || '')
  /** The font is monospaced: a name's width from its length. */
  const CHAR = 0.62
  /** With more components than this in view no name fits beside its neighbours, so only the selected ones are named. */
  const NAMED_AT_MOST = 200
  /** How near, in screen pixels, the pointer finds a component. */
  const REACH = 26

  // ── The panel's size on the screen, so that marks and names keep theirs at any zoom ──
  const figure = ref(null)
  const svg = ref(null)
  const size = ref({ w: 440, h: props.small ? 190 : 320 })
  let observer = null
  onMounted(() => {
    observer = new ResizeObserver(() => {
      if (svg.value?.clientWidth > 0) size.value = { w: svg.value.clientWidth, h: svg.value.clientHeight }
    })
    observer.observe(svg.value)
  })
  onBeforeUnmount(() => observer?.disconnect())

  const layout = computed(() => modelLayout(props.modelGraph))
  const byId = computed(() => new Map(layout.value.components.map((c) => [c.id, c])))
  const boundaryName = computed(() => new Map(layout.value.boundaries.map((b) => [b.id, b.name])))
  const flowIds = computed(() => new Set(props.place.flows.map((f) => f.id)))
  const breakIds = computed(() => new Set(props.place.breaks.map((f) => f.id)))
  const ends = computed(() => new Set([...props.place.flows.flatMap((f) => [f.sourceId, f.targetId]), ...(props.place.at ?? [])]))
  const chosen = computed(() => new Set(props.place.boundaries ?? []))
  const others = computed(() => new Set(props.also))
  /** Whether there is something to zoom to: a component alone shows itself on the whole model. */
  const focused = computed(() => ends.value.size > 0 || chosen.value.size > 0)

  // ── What is in view: the place with room around it, or the whole model; enlarged, also where the person went ──
  const whole = ref(false)
  const moved = shallowRef(null)
  const fitted = computed(() => {
    const all = layout.value.bounds
    if (whole.value || !focused.value) return all
    const boxes = layout.value.boundaries.filter((b) => chosen.value.has(b.id))
    const here = [...layout.value.components.filter((c) => c.id === props.place.id || ends.value.has(c.id)), ...boxes, ...boxes.map((b) => ({ x: b.x + b.w, y: b.y + b.h }))]
    if (here.length === 0) return all
    const xs = here.map((p) => p.x)
    const ys = here.map((p) => p.y)
    const room = Math.max(all.w, all.h) * 0.08
    const w = Math.max(Math.max(...xs) - Math.min(...xs) + 2 * room, all.w / 3)
    const h = Math.max(Math.max(...ys) - Math.min(...ys) + 2 * room, all.h / 3)
    return { x: (Math.max(...xs) + Math.min(...xs)) / 2 - w / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 - h / 2, w, h }
  })
  const view = computed(() => moved.value ?? fitted.value)
  /** One screen pixel in the model's own units. */
  const unit = computed(() => Math.max(view.value.w / size.value.w, view.value.h / size.value.h))
  /** All the panel shows: the view, with what its other proportions leave at the sides. */
  const area = computed(() => {
    const v = view.value
    const [w, h] = [size.value.w * unit.value, size.value.h * unit.value]
    return { x: v.x + (v.w - w) / 2, y: v.y + (v.h - h) / 2, w, h }
  })
  function show(all) {
    whole.value = all
    moved.value = null
  }

  // ── What is drawn ──
  const drawn = computed(() => {
    const u = unit.value
    const components = layout.value.components.map((c) => {
      const kind = c.id === props.place.id ? 'place' : ends.value.has(c.id) ? 'end' : ''
      // Never larger than in the diagram, where the neighbours have their room; what is selected stays findable.
      const hw = Math.min(13 * u, 36)
      return { ...c, kind, hw: kind ? Math.max(hw, 7 * u) : hw, hh: (kind ? Math.max(hw, 7 * u) : hw) * 0.7 }
    })
    const flows = (props.modelGraph.flows ?? [])
      .map((f) => {
        const a = byId.value.get(f.sourceId)
        const b = byId.value.get(f.targetId)
        if (!a || !b || a === b) return null
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
        const cut = Math.min(17 * u, 46, len / 3)
        const dx = ((b.x - a.x) / len) * cut
        const dy = ((b.y - a.y) / len) * cut
        const kind = breakIds.value.has(f.id) ? 'break' : flowIds.value.has(f.id) ? 'into' : ''
        return { id: f.id, kind, x1: a.x + dx, y1: a.y + dy, x2: b.x - dx, y2: b.y - dy }
      })
      .filter(Boolean)
      .sort((p, q) => Number(p.kind !== '') - Number(q.kind !== ''))
    return { components, flows }
  })

  /** The names that have room: the selected ones first, then their boundaries; enlarged, the others in view too. */
  const names = computed(() => {
    const u = unit.value
    const v = area.value
    const taken = []
    const free = (x, y, half) => taken.every((t) => Math.abs(t.y - y) > 12 * u || Math.abs(t.x - x) > t.half + half)
    const rank = { place: 2, end: 1 }
    const seen = drawn.value.components.filter((c) => c.x > v.x && c.x < v.x + v.w && c.y > v.y && c.y < v.y + v.h)
    const wanted = (props.large && seen.length <= NAMED_AT_MOST ? seen : seen.filter((c) => c.kind)).sort((a, b) => (rank[b.kind] ?? 0) - (rank[a.kind] ?? 0))
    const out = []
    const named = (c) => {
      const text = short(c.name, props.large ? 44 : 22)
      const half = (text.length * CHAR * 11 * u) / 2
      const x = Math.min(Math.max(c.x, v.x + half), v.x + v.w - half)
      const y = [c.y + c.hh + 12 * u, c.y - c.hh - 4 * u].find((at) => free(x, at, half))
      if (y === undefined) return
      taken.push({ x, y, half })
      out.push({ key: c.id, x, y, text, size: 11, anchor: 'middle' })
    }
    wanted.filter((c) => c.kind).forEach(named)
    const homes = new Set([...chosen.value, ...(props.place.id ? [props.place.id] : [...ends.value]).map((id) => byId.value.get(id)?.boundaryId)])
    for (const b of layout.value.boundaries) {
      if (!homes.has(b.id) && !props.large) continue
      const text = short(b.name, 30)
      const width = text.length * CHAR * 10 * u
      if (!homes.has(b.id) && width > b.w) continue
      const x = Math.max(b.x, v.x + 4 * u)
      const y = Math.max(b.y - 5 * u, v.y + 11 * u)
      // Only over what is left of the boundary in view.
      if (x + width > Math.min(b.x + Math.max(b.w, width), v.x + v.w) || y > Math.min(b.y + b.h, v.y + v.h)) continue
      if (props.large && !free(x + width / 2, y, width / 2)) continue
      taken.push({ x: x + width / 2, y, half: width / 2 })
      out.push({ key: `b-${b.id}`, x, y, text, size: 10, anchor: 'start', boundary: true })
    }
    wanted.filter((c) => !c.kind).forEach(named)
    return out
  })

  // ── The pointer: it finds the nearest component, says its name, and enlarged also moves the map ──
  const hovered = shallowRef(null)
  const tip = ref(null)
  let drag = null
  const spot = (event) => {
    const m = svg.value.getScreenCTM()
    return { x: (event.clientX - m.e) / m.a, y: (event.clientY - m.f) / m.d }
  }
  function find(event) {
    const p = spot(event)
    let best = null
    let bestAt = REACH * unit.value
    for (const c of drawn.value.components) {
      const at = Math.hypot(Math.max(Math.abs(c.x - p.x) - c.hw, 0), Math.max(Math.abs(c.y - p.y) - c.hh, 0))
      if (at < bestAt) {
        best = c
        bestAt = at
      }
    }
    if (best?.id === hovered.value?.id) return
    hovered.value = best
    if (!best) {
      tip.value = null
      return
    }
    const m = svg.value.getScreenCTM()
    const box = figure.value.getBoundingClientRect()
    const above = (best.y - best.hh) * m.d + m.f - box.top
    tip.value = {
      name: best.name || '(unnamed)',
      boundary: boundaryName.value.get(best.boundaryId) ?? '',
      left: Math.min(Math.max(best.x * m.a + m.e - box.left, 90), box.width - 90),
      top: above,
    }
  }
  function onMove(event) {
    if (drag?.view) {
      if (event.pointerId !== drag.id) return
      const m = svg.value.getScreenCTM()
      const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y]
      if (!drag.moving && Math.hypot(dx, dy) < 5) return
      drag.moving = true
      hovered.value = null
      tip.value = null
      moved.value = { ...drag.view, x: drag.view.x - dx / m.a, y: drag.view.y - dy / m.d }
      return
    }
    find(event)
  }
  function onDown(event) {
    // A second finger neither moves the map nor chooses.
    if (event.button !== 0 || drag) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, view: props.large ? { ...view.value } : null, moving: false }
    if (props.large) svg.value.setPointerCapture(event.pointerId)
  }
  function onCancel(event) {
    if (event.pointerId === drag?.id) drag = null
  }
  function onUp(event) {
    if (!drag || event.pointerId !== drag.id) return
    const dragged = drag.moving
    drag = null
    if (dragged) return
    // A touch has no hover before it.
    find(event)
    if (!props.pickable || !hovered.value) return
    // Enlarged, the map stays where the person looks, whatever the choice selects.
    if (props.large) moved.value = { ...view.value }
    emit('pick', hovered.value.id)
  }
  function onLeave() {
    if (drag?.view) return
    drag = null
    hovered.value = null
    tip.value = null
  }

  /** Zoom by a factor, around a point that stays where it is: the pointer, or the middle. */
  function zoom(factor, at = null) {
    const v = view.value
    const all = layout.value.bounds
    const w = Math.min(Math.max(v.w * factor, 200), Math.max(all.w, all.h) * 2)
    const k = w / v.w
    const c = at ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 }
    moved.value = { x: c.x - (c.x - v.x) * k, y: c.y - (c.y - v.y) * k, w, h: v.h * k }
    hovered.value = null
    tip.value = null
  }
  function onWheel(event) {
    if (!props.large) return
    event.preventDefault()
    zoom(Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * 0.004), spot(event))
  }
</script>

<style scoped>
  .tr-map { margin: 0; position: relative; }
  .tr-map-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; min-height: 32px; font-size: 0.875rem; }
  .tr-map-tools { flex: none; display: inline-flex; align-items: center; gap: 0.75rem; margin-left: auto; }
  .tr-map-title { font-weight: 500; }
  .tr-map-hint { font-size: 0.8125rem; opacity: 0.8; }
  .tr-map-svg {
    display: block; width: 100%; height: 320px; border: 1px solid rgba(var(--v-border-color), 0.25); border-radius: 8px;
    font-family: inherit; user-select: none;
  }
  .tr-map--small .tr-map-svg { height: 190px; }
  .tr-map-svg--pick { cursor: pointer; }
  .tr-map-svg--drag { cursor: grab; }
  .tr-map--large { display: flex; flex-direction: column; padding: 4px 16px 12px; }
  .tr-map--large .tr-map-svg { flex: 1 1 0; min-height: 0; height: auto; touch-action: none; }
  .tr-boundary { fill: rgba(var(--v-theme-on-surface), 0.025); stroke: rgba(var(--v-theme-on-surface), 0.28); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .tr-boundary--on { fill: rgba(var(--v-theme-secondary), 0.14); stroke: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); stroke-width: 2; }
  .tr-boundary-name { fill: rgba(var(--v-theme-on-surface), 0.8); paint-order: stroke; stroke: rgb(var(--v-theme-surface)); stroke-width: 3px; vector-effect: non-scaling-stroke; }
  .tr-flow { stroke: rgba(var(--v-theme-on-surface), 0.16); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .tr-flow--into { stroke: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); stroke-width: 2; }
  .tr-flow--break { stroke: rgb(var(--v-theme-warning)); stroke-width: 2; stroke-dasharray: 6 3; }
  .tr-arrow-flow { fill: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); }
  .tr-arrow-break { fill: rgb(var(--v-theme-warning)); }
  .tr-node { fill: rgba(var(--v-theme-on-surface), 0.12); stroke: rgba(var(--v-theme-on-surface), 0.3); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .tr-node--end { fill: rgb(var(--v-theme-surface)); stroke: rgba(var(--v-theme-on-surface), 0.85); }
  .tr-node--also { stroke: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); stroke-width: 1.5; }
  .tr-node--place { fill: rgb(var(--v-theme-secondary)); stroke: rgb(var(--v-theme-on-surface)); stroke-width: 2; }
  .tr-hovered { fill: none; stroke: rgb(var(--v-theme-on-surface)); stroke-width: 2; vector-effect: non-scaling-stroke; pointer-events: none; }
  .tr-node-name { fill: rgb(var(--v-theme-on-surface)); paint-order: stroke; stroke: rgb(var(--v-theme-surface)); stroke-width: 3px; vector-effect: non-scaling-stroke; }
  .tr-tip {
    position: absolute; z-index: 2; transform: translate(-50%, calc(-100% - 8px)); pointer-events: none; padding: 4px 10px; border-radius: 4px;
    font-size: 0.8125rem; line-height: 1.35; white-space: nowrap; color: rgb(var(--v-theme-surface)); background: rgb(var(--v-theme-on-surface));
  }
  .tr-tip-where { display: block; opacity: 0.75; }
  .tr-legend { list-style: none; display: flex; flex-wrap: wrap; gap: 0.2rem 1.2rem; margin: 0.5rem 0 0; padding: 0; font-size: 0.8125rem; opacity: 0.8; }
  .tr-map-how { margin-left: auto; }
  .tr-key { display: inline-block; width: 18px; margin-right: 0.45rem; vertical-align: middle; }
  .tr-key--place { height: 10px; border-radius: 2px; background: rgb(var(--v-theme-secondary)); }
  .tr-key--flow { border-top: 2px solid rgb(var(--dt-secondary-text, var(--v-theme-secondary))); }
  .tr-key--break { border-top: 2px dashed rgb(var(--v-theme-warning)); }
  .tr-link { background: none; border: 0; padding: 0; font: inherit; font-size: 0.8125rem; cursor: pointer; color: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); }
  .tr-link:hover { text-decoration: underline; text-underline-offset: 2px; }
  .tr-link:focus-visible { outline: 2px solid rgb(var(--v-theme-on-surface)); outline-offset: 2px; }
</style>
<style scoped src="../styles/window.css"></style>
