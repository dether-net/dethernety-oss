<!--
  ExposureDetails.vue: one exposure beside the table. What it is, where it sits, what usually helps, and at its foot what
  can be done with it. The decisions look alike, so that the report leans towards none; each is made by the platform's own
  service and saved at once. The advice comes with the kind of exposure: it is never a control in place.
-->
<template>
  <section class="tr-details" :aria-label="row ? row.finding.name : L.pick">
    <p v-if="!row" class="tr-pick">{{ L.pick }}</p>
    <template v-else>
      <div :key="row.id" class="tr-scroll">
        <h3 class="tr-title">{{ d.name }}</h3>
        <p class="tr-facts">{{ facts }}</p>
        <p class="tr-where">{{ L.onElement(row.element.type) }} <button type="button" class="tr-link" @click="$emit('drill', row.element.id)">{{ row.element.name }}</button><template v-if="canEdit"> · <button type="button" class="tr-link" @click="$emit('edit', row.element.id)">{{ L.openInEditor }}</button></template></p>
        <p v-if="d.about.length > 0" class="tr-p">{{ L.about(d.about) }}.</p>
        <ul class="tr-notes">
          <li v-if="row.element.jewels.length > 0">{{ L.route(row.element.jewels, row.element.jewelsInferredOnly) }}. <button type="button" class="tr-link" @click="$emit('routes')">{{ VIEW_LABELS.reachability }}</button></li>
          <li>{{ row.element.controls.length === 0 ? L.noControls : L.controls(row.element.controls) }}.<template v-if="unlinked.length > 0"> {{ L.unlinked(unlinked) }}.</template></li>
          <li v-if="row.element.claimWithoutControl" class="tr-warn"><v-icon icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" /> {{ L.claim }}.</li>
          <li v-if="whoRuns">{{ whoRuns }}</li>
        </ul>

        <template v-if="d.disposition">
          <h4 class="tr-h">{{ L.sections.decision }}</h4>
          <p v-if="d.disposition.stale" class="tr-p tr-warn"><v-icon icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" /> {{ L.again }}</p>
          <p class="tr-p">{{ L.decided({ ...d.disposition, when: whenOf(d.disposition.at) }) }}<template v-if="d.disposition.reason">: {{ d.disposition.reason }}</template></p>
        </template>

        <h4 class="tr-h">{{ L.sections.what }}</h4>
        <p class="tr-p tr-prose">{{ d.description || L.noDescription }}</p>

        <template v-if="row.techniques.length > 0">
          <h4 class="tr-h">{{ L.sections.techniques }}</h4>
          <ul class="tr-list">
            <!-- What the technique is, in the platform's dialog; and what the report knows on it, in its own tab. -->
            <li v-for="t in row.techniques" :key="t.techniqueId"><button type="button" class="tr-link" @click="$emit(hasMitre ? 'mitre' : 'technique', t.techniqueId)">{{ t.techniqueId }}{{ t.name ? ` ${t.name}` : '' }}</button><template v-if="hasMitre"> · <button type="button" class="tr-link" :aria-label="L.inTechniques(t.techniqueId)" @click="$emit('technique', t.techniqueId)">{{ VIEW_LABELS.coverage }}</button></template></li>
          </ul>
        </template>

        <template v-if="d.mitigationSuggestions.length > 0">
          <h4 class="tr-h">{{ L.sections.helps }}</h4>
          <p class="tr-faint">{{ L.helpsNote }}</p>
          <ul class="tr-list tr-bullets"><li v-for="m in d.mitigationSuggestions" :key="m">{{ m }}</li></ul>
        </template>

        <template v-if="d.detectionMethods.length > 0">
          <h4 class="tr-h">{{ L.sections.notice }}</h4>
          <ul class="tr-list tr-bullets"><li v-for="m in d.detectionMethods" :key="m">{{ m }}</li></ul>
        </template>

        <template v-if="others.length > 0">
          <h4 class="tr-h">{{ L.sections.also }}</h4>
          <ul class="tr-list">
            <li v-for="o in others" :key="o.id"><button type="button" class="tr-link" @click="$emit('select', o)">{{ o.element.name }}</button> <span class="tr-faint">{{ KIND_WORDS[o.element.type] }}{{ o.status === 'pending' ? '' : `, ${L.status[o.status].toLowerCase()}` }}</span></li>
          </ul>
        </template>

        <template v-if="d.references">
          <h4 class="tr-h">{{ L.sections.references }}</h4>
          <p class="tr-p tr-prose tr-faint">{{ d.references }}</p>
        </template>
      </div>

      <footer v-if="canDecide" class="tr-foot">
        <div class="tr-foot-row">
          <v-btn v-for="a in start" :key="a.key" variant="text" size="small" :color="a.key === 'delete' ? 'error' : 'secondary'" :title="L.hints[a.key]" @click="act(a)">{{ L.actions[a.key] }}</v-btn>
          <v-spacer />
          <v-btn v-for="a in decisions" :key="a.key" variant="outlined" size="small" :color="a.key === 'review' ? 'warning' : 'secondary'" :title="L.hints[a.key]" @click="act(a)">{{ L.actions[a.key] }}</v-btn>
        </div>
        <p v-if="decisions.length > 0" class="tr-faint tr-saved">{{ L.saved }}</p>
      </footer>
    </template>

    <v-dialog v-model="deleting" max-width="480" :aria-label="L.deleteTitle">
      <v-card v-if="row" class="pa-0 ma-0 rounded-lg overflow-hidden">
        <v-card-title class="bg-primary text-body-large pa-2">{{ L.deleteTitle }}</v-card-title>
        <v-card-text>{{ L.deleteQuestion(row.finding.name) }}</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" color="secondary" @click="deleting = false">{{ L.cancel }}</v-btn>
          <v-btn variant="flat" color="error" @click="confirmDelete">{{ L.actions.delete }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<script setup>
  import { computed, ref } from 'vue'
  import { useFocusBack } from './focusBack.js'
  import { EXPOSURES as L, KIND_WORDS } from '../lib/strings.js'
  import { VIEW_LABELS } from '../lib/reportNavigation.js'
  import { buildExposureDetail } from '../lib/exposureDetail.js'
  import { actionsFor } from '../lib/findingActions.js'

  const props = defineProps({
    /** A row of exposureRows, or null when none is selected. */
    row: { type: Object, default: null },
    /** The rows of the same exposure on other elements. */
    others: { type: Array, default: () => [] },
    whoRuns: { type: String, default: null },
    canDecide: { type: Boolean, default: false },
    canEdit: { type: Boolean, default: false },
    /** What the platform lets a report raise: 'issue', 'risk'. */
    raises: { type: Array, default: () => [] },
    /** Whether the platform shows a MITRE entry for a report; an older one does not. */
    hasMitre: { type: Boolean, default: false },
  })
  const emit = defineEmits(['select', 'drill', 'edit', 'routes', 'technique', 'mitre', 'act'])

  const d = computed(() => buildExposureDetail(props.row?.finding))
  const facts = computed(() =>
    [
      L.severity[d.value.band],
      d.value.score == null ? '' : L.score(d.value.score),
      L.vector(String(d.value.attackVector ?? '').toUpperCase()),
      L.raisedBy[d.value.provenance],
    ].filter(Boolean).join(' · '),
  )
  const unlinked = computed(() => props.row?.element.controls.filter((c) => c.unlinked) ?? [])
  const whenOf = (iso) => {
    const at = new Date(iso ?? '')
    return Number.isNaN(at.getTime()) ? iso : at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  }

  // The platform's own rules say what fits the exposure's state; the decisions stand at the right.
  const DECISIONS = ['dispose', 'affirm', 'add-note', 'edit', 'review']
  const actions = computed(() => actionsFor(props.row?.finding))
  const start = computed(() => [...props.raises.map((key) => ({ key, event: key })), ...actions.value.filter((a) => !DECISIONS.includes(a.key))])
  const decisions = computed(() => actions.value.filter((a) => DECISIONS.includes(a.key)).sort((a, b) => DECISIONS.indexOf(a.key) - DECISIONS.indexOf(b.key)))

  const deleting = ref(false)
  useFocusBack(() => deleting.value)
  const send = (event) => emit('act', event, { finding: props.row.finding, elementId: props.row.element.id })
  const act = (a) => {
    if (a.event === 'delete') deleting.value = true
    else send(a.event)
  }
  const confirmDelete = () => {
    deleting.value = false
    send('delete')
  }
</script>

<style scoped>
  .tr-where { margin: 0.35rem 0 0; }
  .tr-prose { white-space: pre-wrap; overflow-wrap: anywhere; }
  .tr-notes { list-style: none; margin: 0.35rem 0 0; padding: 0; font-size: 0.8125rem; }
  .tr-saved { text-align: right; }
</style>
<style scoped src="../styles/listDetails.css"></style>
