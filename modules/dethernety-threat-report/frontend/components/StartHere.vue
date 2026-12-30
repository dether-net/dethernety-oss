<!--
  StartHere.vue: the report's first tab. Four sentences on where the model stands, each leading to its tab, then the
  places to look at first, in groups ordered by where they sit in the drawing. The map beside the list shows the
  selected place. The groups carry the order: no place has a rank, a score or a likelihood.
-->
<template>
  <div class="tr-start">
    <section class="tr-standing" :aria-label="START.standing">
      <p class="tr-line">
        <button type="button" class="tr-fact" @click="$emit('navigate', { type: 'exposures' })">{{ START.exposures(s) }}</button>
        {{ START.reviewed(s) }}
      </p>
      <p class="tr-line">
        <template v-if="!jewel.reached">{{ jewel.lead }}</template>
        <template v-else>
          <button type="button" class="tr-fact" @click="$emit('navigate', { type: 'jewels' })">{{ jewel.lead }}</button><template v-if="jewel.path">: {{ jewel.path }}.</template>{{ jewel.inferred ? ` ${jewel.inferred}` : '' }}
        </template>
      </p>
      <p class="tr-line">
        <!-- The link is on what there is to look at: the broken rules, else what is worth a check. -->
        <template v-for="(text, i) in [rules.lead, ...rules.more]" :key="text">{{ i > 0 ? ' ' : '' }}<button v-if="i === rulesLink" type="button" class="tr-fact" @click="$emit('navigate', { type: 'rules' })">{{ text }}</button><template v-else>{{ text }}</template></template>
      </p>
      <p class="tr-line"><strong class="tr-plain">{{ START.controls(s) }}</strong><template v-if="s.withControl < s.elements / 2">{{ ' ' }}{{ START.controlsWhy }}</template><template v-if="s.claims > 0">{{ ' ' }}{{ START.claims(s.claims) }}</template></p>
    </section>

    <div class="tr-body">
      <section class="tr-places" :aria-label="START.heading">
        <h3 class="tr-h">{{ START.heading }}</h3>
        <p class="tr-faint">{{ START.order }} {{ START.place }}</p>

        <section v-for="g in data.groups" :key="g.key" class="tr-group" :aria-labelledby="`${uid}-${g.key}`">
          <h4 :id="`${uid}-${g.key}`" class="tr-band">{{ START.groups[g.key] }} <span class="tr-band-count">{{ g.places.length }}</span></h4>
          <ul class="tr-list">
            <li v-for="p in shown(g)" :key="p.id" :class="['tr-place', { 'tr-place--on': p.id === selected?.id }]" @click="select(p)">
              <div class="tr-place-head">
                <button type="button" class="tr-name" :aria-current="p.id === selected?.id ? 'true' : undefined" @click.stop="openPlace(p)">{{ p.name }}</button>
                <span class="tr-actions">
                  <button v-if="p.openCount > 0" type="button" class="tr-link" @click.stop="showExposures(p)">{{ START.show(p.openCount) }}</button>
                  <button v-if="canEdit" type="button" class="tr-link" @click.stop="$emit('edit', p.id)">{{ START.edit }}</button>
                </span>
              </div>
              <p v-if="placeWhy(p)" class="tr-why">{{ placeWhy(p) }}</p>
              <p class="tr-counts">{{ START.on(p) }}</p>
              <p v-if="p.breaks.length > 0" class="tr-break">
                <v-icon icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" />
                <span><button type="button" class="tr-link" :title="START.toRule" @click.stop="$emit('navigate', { type: 'zoneRule', flowId: p.breaks[0].id })">{{ START.breakLine(p.breaks[0], reasonOf(p.breaks[0].verdict)) }}</button><template v-if="p.breaks.length > 1">, {{ START.moreBreaks(p.breaks.length - 1) }}</template>.</span>
              </p>
              <p><span class="tr-label">{{ START.next }}</span> {{ placeNext(p) }}.</p>
            </li>
          </ul>
          <button v-if="g.places.length > limitOf(g)" type="button" class="tr-link tr-more" :aria-expanded="String(open.has(g.key))" @click="toggle(g.key)">
            {{ open.has(g.key) ? START.hideRest : START.showRest(g.places.length - limitOf(g)) }}
          </button>
        </section>

        <p v-if="apart" class="tr-faint tr-apart">{{ apart }}</p>
        <section class="tr-limits">
          <h4 class="tr-band">{{ START.limitsHeading }}</h4>
          <ul>
            <li v-for="l in START.limits" :key="l">{{ l }}</li>
          </ul>
        </section>
      </section>

      <!-- What can be made of the selected place stands once, under the map that names it, and not on every item. -->
      <aside v-if="selected" class="tr-side">
        <PlaceMap :model-graph="modelGraph" :place="selected" />
        <div v-if="raises.length > 0" class="tr-raise" role="group" :aria-label="selected.name">
          <v-btn v-for="key in raises" :key="key" variant="text" size="small" color="secondary" :title="ELEMENT.hints[key]" @click="$emit('act', key, { elementId: selected.id })">{{ EXPOSURES.actions[key] }}</v-btn>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup>
  import { computed, reactive, useId } from 'vue'
  import PlaceMap from './PlaceMap.vue'
  import { ELEMENT, EXPOSURES, START } from '../lib/strings.js'
  import { jewelWords, placeNext, placeWhy, zoneWords } from '../lib/reportWords.js'
  import { namesOf } from '../lib/routes.js'
  import { reasonOf } from '../lib/zoneRules.js'
  import { computeStartHere } from '../lib/startHere.js'

  const props = defineProps({
    ledger: { type: Array, default: () => [] },
    modelGraph: { type: Object, required: true },
    crossings: { type: Object, required: true },
    reachability: { type: Object, required: true },
    ways: { type: Array, default: () => [] },
    /** False when the report holds no zones: then nothing is said on the rules. */
    zonesKnown: { type: Boolean, default: true },
    /** newStartState(), held and kept by the shell. */
    state: { type: Object, required: true },
    canEdit: { type: Boolean, default: false },
    /** What the platform lets a report raise: 'issue', 'risk'. */
    raises: { type: Array, default: () => [] },
  })
  const emit = defineEmits(['navigate', 'edit', 'drill', 'act'])

  const uid = useId()
  const data = computed(() => computeStartHere(props))
  const s = computed(() => data.value.standing)
  const jewel = computed(() => jewelWords(props.reachability, data.value.hasExternal, namesOf(props.modelGraph)))
  const rules = computed(() => zoneWords(s.value, props.modelGraph, props.zonesKnown))
  const rulesLink = computed(() => (!rules.value.judged ? -1 : s.value.breaks > 0 ? 0 : s.value.toCheck > 0 ? 1 : -1))
  const apart = computed(() => START.apart(data.value.apart))

  // Five of a group at first, or six where only one more would be hidden; of the last group none, only its count.
  const open = reactive(new Set())
  const limitOf = (g) => {
    if (g.key === 'elsewhere' && data.value.groups.length > 1) return 0
    return g.places.length === 6 ? 6 : 5
  }
  const shown = (g) => (open.has(g.key) ? g.places : g.places.slice(0, limitOf(g)))
  const toggle = (key) => (open.has(key) ? open.delete(key) : open.add(key))

  const all = computed(() => data.value.groups.flatMap((g) => g.places))
  const selected = computed(() => all.value.find((p) => p.id === props.state.selectedId) ?? all.value[0] ?? null)
  const select = (p) => { props.state.selectedId = p.id }
  /** Its window, and under it the map already on it. */
  const openPlace = (p) => {
    select(p)
    emit('drill', p.id)
  }

  const showExposures = (p) =>
    emit('navigate', { type: 'place', place: { name: p.name, elementIds: p.elementIds } })
</script>

<style scoped>
  .tr-start { font-size: 0.875rem; line-height: 1.5; padding-right: 0.75rem; }
  .tr-standing { margin: 0.25rem 0 1.25rem; }
  .tr-line { margin: 0 0 0.2rem; font-size: 1rem; }
  .tr-fact {
    background: none; border: 0; padding: 0; font: inherit; font-weight: 500; text-align: start; cursor: pointer;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
  }
  .tr-fact:hover { text-decoration: underline; text-underline-offset: 3px; }
  .tr-plain { font-weight: 500; }
  .tr-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 440px); gap: 1.5rem; align-items: start; }
  .tr-side { position: sticky; top: 0; }
  .tr-raise { display: flex; gap: 6px; margin: 0.5rem 0 0 -10px; }
  @media (max-width: 960px) {
    .tr-body { grid-template-columns: minmax(0, 1fr); }
    .tr-side { position: static; order: -1; }
  }
  .tr-h { font-size: 1rem; font-weight: 500; margin: 0 0 0.15rem; }
  .tr-faint { font-size: 0.8125rem; opacity: 0.7; margin: 0; max-width: 75ch; }
  .tr-group { margin-top: 1rem; }
  .tr-band {
    display: flex; align-items: center; gap: 0.6rem; min-height: 30px; margin: 0; padding: 0 0.75rem;
    font-size: 0.71875rem; font-weight: 500; text-transform: uppercase; letter-spacing: 0.07em; color: rgb(var(--v-theme-tertiary));
    background: rgba(var(--v-theme-on-surface), 0.04); border-bottom: 1px solid rgba(var(--v-border-color), 0.2);
  }
  .tr-band-count { color: rgb(var(--v-theme-on-surface)); opacity: 0.7; }
  .tr-list { list-style: none; margin: 0; padding: 0; }
  .tr-place { padding: 0.65rem 0.75rem; border-bottom: 1px solid rgba(var(--v-border-color), 0.15); cursor: pointer; }
  .tr-place:hover { background: rgba(var(--v-theme-on-surface), 0.04); }
  .tr-place--on, .tr-place--on:hover { background: rgba(var(--v-theme-secondary), 0.14); box-shadow: inset 0 0 0 1px rgb(var(--v-theme-secondary)); }
  .tr-place p { margin: 0; }
  .tr-place-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 0 1.5rem; }
  .tr-name { background: none; border: 0; padding: 0; font: inherit; font-size: 1rem; font-weight: 500; color: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); cursor: pointer; text-align: start; }
  .tr-name:hover { text-decoration: underline; text-underline-offset: 3px; }
  .tr-why { opacity: 0.8; }
  .tr-break { display: flex; align-items: baseline; gap: 0.4rem; }
  .tr-label { font-size: 0.71875rem; font-weight: 500; text-transform: uppercase; letter-spacing: 0.07em; color: rgb(var(--v-theme-tertiary)); margin-right: 0.35rem; }
  .tr-actions { display: inline-flex; gap: 1.25rem; }
  .tr-link { background: none; border: 0; padding: 0; font: inherit; cursor: pointer; color: rgb(var(--dt-secondary-text, var(--v-theme-secondary))); }
  .tr-link:hover { text-decoration: underline; text-underline-offset: 2px; }
  .tr-more { margin: 0.5rem 0.75rem; }
  .tr-fact:focus-visible, .tr-name:focus-visible, .tr-link:focus-visible { outline: 2px solid rgb(var(--v-theme-on-surface)); outline-offset: 2px; }
  .tr-apart { margin-top: 1rem; }
  .tr-limits { margin: 1.25rem 0 1rem; }
  .tr-limits ul { margin: 0.5rem 0 0; padding-left: 1.75rem; font-size: 0.8125rem; opacity: 0.8; }
</style>
