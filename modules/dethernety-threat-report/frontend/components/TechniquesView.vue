<!--
  TechniquesView.vue: the attack techniques the open exposures open the way for, the largest gap first, and beside the
  table the selected one: what it is, what is recorded against it, what ATT&CK suggests and where it could be used. The
  same techniques can stand under the tactic they serve, or under the mitigation meant to help against them. Why there
  is nothing to show is always said: still reading, not installed, too old, failed, or none.
-->
<template>
  <div class="tr-techniques">
    <p v-if="blocked" class="tr-empty" role="status">
      {{ L[blocked] }} <button v-if="blocked === 'failed'" type="button" class="tr-link" @click="$emit('retry')">{{ L.retry }}</button>
    </p>
    <template v-else>
      <p class="tr-headline">{{ all.rows.length > 0 ? L.headline(all.rows) : L.none }}</p>
      <p class="tr-faint">{{ grouping === 'help' ? L.helpNote : L.note }}</p>
      <ul v-if="all.unlinked.length > 0 && all.rows.length > 0" class="tr-flags">
        <li v-for="c in all.unlinked" :key="c.id"><v-icon icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" /> {{ L.unlinked(c) }} <button v-if="canEdit" type="button" class="tr-link" @click="$emit('edit', c.elements[0].id, 'controls')">{{ L.openControls }}</button></li>
      </ul>

      <div v-if="all.rows.length > 0" class="tr-bar">
        <input v-model="state.search" type="search" class="tr-search" :placeholder="L.search" :aria-label="L.search" />
        <v-select
          v-model="state.tactics"
          :items="tacticItems"
          :aria-label="L.tactic"
          :title="L.tacticTitle"
          :placeholder="L.any"
          multiple
          persistent-placeholder
          hide-details
          density="compact"
          variant="outlined"
          class="tr-select"
        >
          <template #prepend-inner><span class="tr-select-label">{{ L.tactic }}</span></template>
          <template #selection="{ item, index }">
            <span v-if="index === 0" class="tr-select-value">{{ tacticName(item.value ?? item) }}</span>
            <span v-else-if="index === 1" class="tr-select-more">+{{ state.tactics.length - 1 }}</span>
          </template>
        </v-select>
        <button v-if="mixed" type="button" class="tr-chip" :aria-pressed="String(state.gaps)" :title="L.gapsTitle" @click="state.gaps = !state.gaps">{{ L.gaps }}</button>
        <SegmentedChoice :model-value="grouping" :label="L.groupLabel" :options="groupings" class="tr-grouping" @update:model-value="regroup" />
      </div>
      <div class="tr-line">
        <span v-if="all.rows.length > 0" role="status">{{ L.count(visible.length, all.rows.length) }}</span>
        <button v-if="anyTechniqueFilter(state)" type="button" class="tr-link" @click="clear">{{ L.clear }}</button>
        <span v-if="leftOut || all.unmapped > 0" class="tr-leftout">{{ L.notHere }} <button v-if="all.unmapped > 0" type="button" class="tr-link" @click="showExposures(null)">{{ L.unmapped(all.unmapped) }}</button>{{ leftOut && all.unmapped > 0 ? ', ' : '' }}{{ leftOut }}</span>
      </div>

      <div v-if="all.rows.length > 0" class="tr-split">
        <div ref="list" class="tr-tablebox" @keydown="onKey">
          <p v-if="visible.length === 0" class="tr-empty">{{ L.noMatch }}</p>
          <table v-else class="tr-table">
            <thead>
              <tr>
                <th scope="col">{{ L.columns.id }}</th>
                <th scope="col" class="tr-main">{{ grouping === 'help' ? L.columns.help : L.columns.technique }}</th>
                <th scope="col">{{ grouping === 'help' ? L.columns.helps : L.columns.worst }}</th>
                <th scope="col">{{ L.columns.on }}</th>
                <th v-if="mixed" scope="col">{{ L.columns.against }}</th>
              </tr>
            </thead>
            <tbody v-for="g in groups" :key="g.key">
              <!-- A mitigation is a row that opens to its techniques; a state or a tactic is a heading over them. -->
              <tr v-if="grouping === 'help'" class="tr-row" @click="toggle(g)">
                <td class="tr-faint">{{ g.title ? g.key : '' }}</td>
                <td class="tr-main"><button type="button" class="tr-name" :data-help="g.key" :aria-expanded="String(isOpen(g))" @click.stop="toggle(g)">{{ g.title ?? L.withoutHelp[g.key] }}</button></td>
                <td><span class="tr-many"><v-icon :icon="isOpen(g) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="16" aria-hidden="true" />{{ L.techniques(g.rows.length) }}</span></td>
                <td>{{ L.elements(g.elements) }}</td>
                <td v-if="mixed" />
              </tr>
              <tr v-else-if="grouping === 'tactic' || groups.length > 1" class="tr-band">
                <th scope="colgroup" :colspan="mixed ? 5 : 4">{{ grouping === 'tactic' ? g.title ?? L.noTactic : L.states[g.key] }} <span class="tr-count">{{ g.rows.length }}</span></th>
              </tr>
              <template v-if="grouping !== 'help' || isOpen(g)">
                <tr v-for="r in g.rows" :key="r.id" :class="['tr-row', { 'tr-row--on': r.id === selected?.id, 'tr-row--child': grouping === 'help' }]" @click="select(r.id)">
                  <td class="tr-id">{{ r.id }}</td>
                  <td class="tr-main"><button type="button" class="tr-name" :data-id="r.id" :aria-current="r.id === selected?.id ? 'true' : undefined" @click.stop="select(r.id)">{{ r.name }}</button></td>
                  <td><Severity :band="r.band" /></td>
                  <td>{{ L.elements(r.elements.length) }}</td>
                  <td v-if="mixed">{{ L.against(r) }}</td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>

        <section class="tr-details" :aria-label="selected ? selected.name : L.pick">
          <p v-if="!selected" class="tr-pick">{{ L.pick }}</p>
          <div v-else :key="selected.id" class="tr-scroll">
            <h3 class="tr-title">{{ selected.name }}</h3>
            <p class="tr-facts">{{ [selected.id, ...selected.tactics.map((t) => t.name)].join(' · ') }}</p>

            <h4 class="tr-h">{{ L.sections.what }}</h4>
            <p class="tr-p tr-prose">{{ about || L.noDescription }}</p>
            <p class="tr-p">
              <button v-if="hasMitre" type="button" class="tr-link" @click="$emit('mitre', selected.id)">{{ L.mitre }}</button>
              <a v-else-if="attackUrl(selected.id)"class="tr-link tr-out" :href="attackUrl(selected.id)" target="_blank" rel="noopener noreferrer">{{ L.onAttack }}<v-icon icon="mdi-open-in-new" size="13" aria-hidden="true" /></a>
            </p>

            <h4 class="tr-h">{{ L.sections.against }}</h4>
            <p v-if="selected.controls.length === 0" class="tr-p">{{ selected.state === 'data' ? L.dataOnly : L.nothing }}</p>
            <ul v-else class="tr-list">
              <li v-for="c in selected.controls" :key="c.id">{{ c.name }}, {{ L.controlOn(c) }}<span class="tr-second">{{ L.control(c) }}</span></li>
            </ul>

            <h4 class="tr-h">{{ L.sections.help }}</h4>
            <p v-if="!selected.mitigations" class="tr-p">{{ L.helpUnknown }}</p>
            <p v-else-if="selected.mitigations.length === 0" class="tr-p">{{ L.helpNone }}</p>
            <template v-else>
              <p class="tr-faint">{{ L.helpNoteShort }}</p>
              <ul class="tr-list">
                <li v-for="m in suggested" :key="m.id"><button type="button" class="tr-link" @click="showHelp(m)">{{ m.name }}</button> <span v-if="m.others > 0" class="tr-faint">{{ L.helpsToo(m.others) }}</span></li>
              </ul>
            </template>

            <h4 class="tr-h">{{ L.sections.where }}</h4>
            <ul class="tr-list">
              <li v-for="e in selected.elements" :key="e.id"><button type="button" class="tr-link" @click="$emit('drill', e.id)">{{ e.name }}</button> <span class="tr-faint">{{ L.elementLine(e) }}<template v-if="mixed && e.state">, {{ L.elementState[e.state] }}</template></span></li>
            </ul>
            <p class="tr-p tr-after"><button type="button" class="tr-link" @click="showExposures(selected)">{{ L.showExposures(selected.exposureCount) }}</button></p>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<script setup>
  import { computed, nextTick, onMounted, ref } from 'vue'
  import SegmentedChoice from './SegmentedChoice.vue'
  import { showIn, stepInList } from './showIn.js'
  import { Severity } from './severityWord.js'
  import { TECHNIQUES as L } from '../lib/strings.js'
  import { attackUrl, firstParagraph } from '../lib/mitreText.js'
  import { anyTechniqueFilter, groupTechniques, matchesTechnique, newTechniquesState, techniqueRows } from '../lib/techniques.js'

  const props = defineProps({
    /** 'loading', 'ready', 'absent', 'incompatible' or 'failed'. */
    status: { type: String, required: true },
    coverage: { type: Object, default: null },
    /** fetchTechniqueNotes: null until read, and when it could not be. */
    notes: { type: Object, default: null },
    ledger: { type: Array, default: () => [] },
    modelGraph: { type: Object, required: true },
    /** newTechniquesState(), held and kept by the shell. */
    state: { type: Object, required: true },
    canEdit: { type: Boolean, default: false },
    /** Whether the platform shows a MITRE entry for a report; an older one does not. */
    hasMitre: { type: Boolean, default: false },
  })
  const emit = defineEmits(['drill', 'edit', 'navigate', 'mitre', 'retry'])

  const blocked = computed(() => (props.status === 'ready' ? null : props.status))
  const all = computed(() => techniqueRows(props.coverage ?? { exposures: [] }, props.ledger, props.modelGraph, props.notes))
  /** Whether the judged techniques differ in what is recorded against them; if not, the headline says it for all. */
  const mixed = computed(() => new Set(all.value.rows.map((r) => r.state).filter((s) => s !== 'data')).size > 1)
  const visible = computed(() => all.value.rows.filter((r) => matchesTechnique(r, props.state)))
  const groupings = computed(() => Object.entries(L.groups).filter(([key]) => key !== 'help' || props.notes).map(([value, title]) => ({ value, title })))
  const grouping = computed(() => (groupings.value.some((g) => g.value === props.state.group) ? props.state.group : 'state'))
  const groups = computed(() => groupTechniques(visible.value, grouping.value, all.value.tactics))
  const tacticName = (id) => all.value.tactics.find((t) => t.id === id)?.name ?? id
  const tacticItems = computed(() => all.value.tactics.map((t) => ({ value: t.id, title: `${t.name} (${all.value.rows.filter((r) => r.tactics.some((x) => x.id === t.id)).length})` })))
  /** What the table does not hold, so that no exposure goes missing unsaid. */
  const leftOut = computed(() => ['aside', 'inferred', 'newer'].filter((key) => all.value[key] > 0).map((key) => L[key](all.value[key])).join(', '))

  const selected = computed(() => visible.value.find((r) => r.id === props.state.selectedId) ?? visible.value[0] ?? null)
  /** The first paragraph says enough here; MITRE's whole text is one click away. */
  const about = computed(() => firstParagraph(selected.value?.description))

  /** The selected technique's mitigations, those that help against most of the others here first. */
  const suggested = computed(() =>
    selected.value.mitigations
      .map((m) => ({ ...m, others: all.value.rows.filter((r) => r.id !== selected.value.id && r.mitigations?.some((x) => x.id === m.id)).length }))
      .sort((a, b) => b.others - a.others || a.name.localeCompare(b.name)),
  )

  const isOpen = (g) => props.state.open.includes(g.key)
  function toggle(g) {
    if (isOpen(g)) props.state.open.splice(props.state.open.indexOf(g.key), 1)
    else {
      props.state.open.push(g.key)
      if (!g.rows.some((r) => r.id === selected.value?.id)) select(g.rows[0].id)
    }
  }
  const select = (id) => { props.state.selectedId = id }
  function regroup(group) {
    props.state.group = group
    list.value?.scrollTo({ top: 0 })
  }
  /** A mitigation with all it helps against, and nothing filtered away. */
  function showHelp(m) {
    clear()
    props.state.group = 'help'
    props.state.open = [m.id]
    nextTick(() => {
      const head = [...list.value.querySelectorAll('[data-help]')].find((b) => b.dataset.help === m.id)
      head?.focus({ preventScroll: true })
      showIn(list.value, head)
    })
  }
  function clear() {
    const { selectedId, group, open } = props.state
    Object.assign(props.state, newTechniquesState(), { selectedId, group, open })
  }

  const list = ref(null)
  /** Up and Down move over the names in view; one that stands for a technique selects it. */
  function onKey(event) {
    const id = stepInList(event, list.value)
    if (id) select(id)
  }

  const showExposures = (r) => emit('navigate', { type: 'technique', technique: r ? { id: r.id, name: r.name } : { id: null } })
  // Come back to, or pointed at, from elsewhere: the selected one is in view.
  onMounted(() => showIn(list.value, list.value?.querySelector('.tr-row--on')))
</script>

<style scoped>
  .tr-techniques { height: 100%; display: flex; flex-direction: column; font-size: 0.875rem; }
  .tr-headline { flex: none; margin: 0.25rem 0 0; font-size: 1rem; }
  .tr-techniques > .tr-faint { flex: none; }
  .tr-flags { flex: none; list-style: none; margin: 0.4rem 0 0; padding: 0; font-size: 0.8125rem; }
  .tr-bar { margin-top: 10px; }
  .tr-leftout { opacity: 0.8; margin-left: auto; }
  .tr-count { opacity: 0.8; margin-left: 0.4rem; color: rgb(var(--v-theme-on-surface)); }
  .tr-row--child .tr-id, .tr-row--child .tr-main { padding-left: 26px; }
  .tr-second { display: block; font-size: 0.8125rem; opacity: 0.7; }
  .tr-prose { white-space: pre-wrap; overflow-wrap: anywhere; }
  .tr-out { text-decoration: none; }
  .tr-out .v-icon { margin-left: 4px; }
  .tr-after { margin-top: 0.5rem; }
</style>
<style scoped src="../styles/listDetails.css"></style>
<style scoped src="../styles/filterBar.css"></style>
