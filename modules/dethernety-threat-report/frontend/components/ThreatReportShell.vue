<!--
  ThreatReportShell.vue — the registered report root (registry/document key
  `threat_report_dashboard`, unchanged — the backend getDocument contract).

  Mounted by the platform analysis-results page (analysisresults.vue), which
  loads this module's frontend when it first needs 'threat_report_dashboard', resolves
  this component from the component registry, and passes:
    - analysis-id : the standing Analysis node's id
    - content     : the full getDocument({document:'index'}) payload, i.e.
                    { threat_report_dashboard: <snapshot doc> }
    - scope-id    : the model id
  and listens for @update:content (it re-fetches getDocument when we emit it).

  The shell owns when a report is made and whether it is still up to date (never / fresh / stale / generating, over the
  platform's runAnalysis), which tab is shown and which elements are open over it (lib/reportNavigation), and what each
  tab shows and how, so that a change of tab loses nothing. What the tabs show is worked out from the stored report in
  lib/; only the coverage facts and ATT&CK's notes are read live. What the report could not see stands in the header,
  over every tab, so that it is read before any number.
-->
<template>
  <div class="threat-report-shell">
    <ReportHeader
      :lifecycle="lifecycle"
      :checked="Boolean(liveFingerprint)"
      :generated-at="snapshot.generatedAt"
      :flags="flags"
      :made="snapshot.generated"
      :export-off="liveEditCount > 0 ? HEADER.exportOff(liveEditCount) : ''"
      @generate="handleGenerate"
      @export="handleExport"
    />

    <p v-if="errorMessage" class="trd-error" role="alert">{{ errorMessage }}</p>

    <!-- Also while the first one is being made: there is nothing to show under the tabs before it. -->
    <FirstReport v-if="!snapshot.generated" :generating="generating" @generate="handleGenerate" />
    <div v-else class="trd-snapshot">
      <!-- Honesty cue: rows reflect live edits made AFTER this snapshot was generated
           (optimistic in-place). The snapshot's own provenance is unchanged; Recreate
           folds them in and refreshes the derived views (coverage / reachability). -->
      <p v-if="liveEditCount > 0" class="trd-edited-note" role="status">
        {{ HEADER.edited(liveEditCount) }}
      </p>

      <!-- The report's views, pinned while the view under them scrolls. -->
      <div class="trd-tabs">
        <v-tabs :model-value="nav.activeView" color="secondary" aria-label="Report views" @update:model-value="onSetView">
          <v-tab v-for="v in VIEWS" :key="v" :value="v">{{ VIEW_LABELS[v] }}</v-tab>
        </v-tabs>
        <v-btn v-if="nav.from" variant="text" size="small" color="secondary" prepend-icon="mdi-arrow-left" class="trd-back" :title="ELEMENT.back(leftName)" @click="onReturn"><span class="text-truncate">{{ ELEMENT.back(leftName) }}</span></v-btn>
      </div>

      <div ref="viewEl" class="trd-view">
        <StartHere
          v-if="nav.activeView === 'posture'"
          :ledger="snapshot.ledger"
          :model-graph="snapshot.modelGraph"
          :crossings="crossings"
          :reachability="reachability"
          :ways="ways"
          :zones-known="known"
          :state="states.posture"
          :can-edit="canEdit"
          :raises="raises"
          @act="onAct"
          @drill="onDrill"
          @navigate="onNavigate"
          @edit="openInEditor"
        />
        <TechniquesView
          v-else-if="nav.activeView === 'coverage'"
          :status="coverageStatus"
          :coverage="coverageShown"
          :notes="techniqueNotes"
          :ledger="snapshot.ledger"
          :model-graph="snapshot.modelGraph"
          :state="states.coverage"
          :can-edit="canEdit"
          :has-mitre="Boolean(openMitreDialog)"
          @mitre="showMitre"
          @drill="onDrill"
          @edit="openInEditor"
          @navigate="onNavigate"
          @retry="refreshCoverage"
        />
        <RoutesView
          v-else-if="nav.activeView === 'reachability'"
          :model-graph="snapshot.modelGraph"
          :ledger="snapshot.ledger"
          :state="states.reachability"
          @drill="onDrill"
          @navigate="onNavigate"
        />
        <ZoneRulesView
          v-else-if="nav.activeView === 'boundary'"
          :model-graph="snapshot.modelGraph"
          :crossings="crossings"
          :zoning="snapshot.zoning"
          :state="states.boundary"
          :can-edit="canEdit"
          :raises="raises"
          @act="onAct"
          @drill="onDrill"
          @edit="openInEditor"
          @navigate="onNavigate"
        />
        <ExposuresView
          v-else-if="nav.activeView === 'residual'"
          :ledger="snapshot.ledger"
          :model-graph="snapshot.modelGraph"
          :reachability="reachability"
          :mismatch="coverageView.mismatchByElement"
          :technique-index="techniqueIndex"
          :operation="snapshot.operation"
          :state="states.residual"
          :can-dispose="canDispose"
          :raises="raises"
          :can-edit="canEdit"
          :has-mitre="Boolean(openMitreDialog)"
          @act="onAct"
          @edit="openInEditor"
          @drill="onDrill"
          @mitre="showMitre"
          @navigate="onNavigate"
        />
      </div>

      <!-- One element, in a window over the tab, so the tab under it stays as it was left. -->
      <v-dialog :model-value="Boolean(opened)" width="92vw" max-width="1280" height="88vh" :aria-label="opened ? elementName(opened) : undefined" @update:model-value="(open) => { if (!open) apply(closeElements(nav)) }">
        <ElementWindow
          v-if="opened"
          :element-id="opened"
          :back-to="nav.trail.length > 1 ? elementName(nav.trail[nav.trail.length - 2]) : ''"
          :ledger="snapshot.ledger"
          :model-graph="snapshot.modelGraph"
          :zoning="snapshot.zoning"
          :crossings="crossings"
          :reachability="reachability"
          :operation="snapshot.operation"
          :can-edit="canEdit"
          :raises="raises"
          @act="onAct"
          @back="apply(backElement(nav))"
          @close="apply(closeElements(nav))"
          @drill="onDrill"
          @edit="openInEditor"
          @navigate="onNavigate"
        />
      </v-dialog>

      <!-- Action feedback (affirm Undo, errors). Vuetify is
           available in the module runtime; mirrors the dt-ui exposures-tab snackbar. -->
      <v-snackbar
        v-model="snackBar.show"
        :color="snackBar.color === 'success' ? undefined : snackBar.color"
        :timeout="8000"
        location="bottom left"
      >
        <span>{{ snackBar.message }}</span>
        <template v-if="snackBar.action" #actions>
          <v-btn variant="text" @click="snackBar.action.handler()">{{ snackBar.action.label }}</v-btn>
        </template>
      </v-snackbar>
    </div>
  </div>
</template>

<script setup>
  import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, toRaw, watch } from 'vue'
  import ReportHeader from './ReportHeader.vue'
  import FirstReport from './FirstReport.vue'
  import StartHere from './StartHere.vue'
  import { newStartState } from '../lib/startHere.js'
  import TechniquesView from './TechniquesView.vue'
  import { newTechniquesState } from '../lib/techniques.js'
  import RoutesView from './RoutesView.vue'
  import { newRoutesState } from '../lib/routes.js'
  import ExposuresView from './ExposuresView.vue'
  import { newExposuresState } from '../lib/exposures.js'
  import { DONE, ELEMENT, HEADER } from '../lib/strings.js'
  import ZoneRulesView from './ZoneRulesView.vue'
  import { newZonesState, zonesKnown } from '../lib/zoneRules.js'
  import ElementWindow from './ElementWindow.vue'
  import { useFocusBack } from './focusBack.js'
  import { deriveLifecycle, useThreatReportState } from '../composables/useThreatReportState.js'
  import { fetchLiveFingerprint, fetchGradedCoverage, fetchTechniqueNotes } from '../composables/useThreatReportData.js'
  import { dedupeLedgerElements } from '../lib/aggregateLedger.js'
  import { readReport } from '../lib/report.js'
  import { outsideReach } from '../lib/reachability.js'
  import { computeCrossings } from '../lib/boundaryCrossings.js'
  import { buildExposureTechniqueIndex, buildCoverageView } from '../lib/coverageMatrix.js'
  import { exportJson } from '../lib/reportJson.js'
  import { exportHtml } from '../lib/reportHtml.js'
  import { computeCompletenessFlags } from '../lib/completenessFlags.js'
  import { VIEWS, VIEW_LABELS, backElement, closeElements, defaultNavState, goOn, openElement, openedElement, returnToElement, setView } from '../lib/reportNavigation.js'

  const props = defineProps({
    analysisId: { type: String, default: null },
    // The full getDocument payload: { threat_report_dashboard: <doc> }.
    content: { type: Object, default: null },
    scopeId: { type: String, default: null },
  })

  // Emitting update:content tells analysisresults.vue to re-fetch getDocument,
  // which flows a fresh `content` prop back to us.
  const emit = defineEmits(['update:content'])

  // Host bridge — resolved inside setup so the host's router/pinia are active.
  const host = window.__HOST_DEPENDENCIES__?.useHostContext?.() ?? {}
  const analysisStore = host.stores?.analysisStore
  const dtUtils = host.utils?.dtUtils
  // Reusable platform finding-action services (added to useHostContext for module
  // use). These wrap the SAME flowStore→dt-core mutations the dt-ui exposures tab
  // calls, so the report's actions can't drift from the platform's.
  const hostServices = host.services ?? {}
  const openDispositionDialog = hostServices.openDispositionDialog
  const affirmFinding = hostServices.affirmFinding
  const clearFindingDisposition = hostServices.clearFindingDisposition
  const supersedeFinding = hostServices.supersedeFinding
  const deleteFinding = hostServices.deleteFinding
  // The platform's issue dialog for a finding (a new issue, or add to an existing one), host-owned.
  const openFindingIssueSelector = hostServices.openFindingIssueSelector
  // Only offer the action affordances when the host actually exposes the services
  // (older host builds won't) — avoids silently-inert buttons.
  const canDispose = Boolean(openDispositionDialog)
  const canEdit = Boolean(host.router)
  // The platform's risk dialog, for a new risk in its register or an open one; an older host does not offer it.
  const openRiskDialog = hostServices.openRiskDialog
  const raises = [openFindingIssueSelector && 'issue', openRiskDialog && 'risk'].filter(Boolean)
  // The platform's dialog on a MITRE entry; on an older host the Techniques tab and MITRE's own page stand in for it.
  const openMitreDialog = hostServices.openMitreDialog
  const showMitre = (techniqueId) => openMitreDialog({ kind: 'technique', mitreId: techniqueId })

  // Action feedback (affirm Undo, errors).
  const snackBar = ref({ show: false, color: 'success', message: '', action: null })

  const { generating, liveFingerprint, edited: editedFindings, deleted: deletedFindingIds, keepEditsOf, holdsEditsOf, leaveWith, comeBack } = useThreatReportState()
  const errorMessage = ref('')
  // The LIVE graded-coverage facts (the Techniques tab). Fetched through the
  // merged schema from the sibling coverage-tools module; null when there are none,
  // and coverageRead says why. Coverage is live graph facts, independent of the
  // snapshot — drift vs the snapshot ledger is told by the header.
  const coverageData = shallowRef(null)
  const coverageRead = ref('loading')
  // What ATT&CK itself says on those techniques; null until read, and when it could not be.
  const techniqueNotes = shallowRef(null)

  // ---- Optimistic in-place reflect ----------------------------------------------
  // The report is a point-in-time snapshot, so a disposition/affirm made from it
  // would otherwise leave the snapshot stale (dimmed) until a manual Recreate —
  // brutal for triaging many exposures in a row. Instead we OVERLAY the just-made
  // change onto the in-memory ledger from the mutation's own result envelope (the
  // authoritative persisted disposition), so the row updates instantly (Confirmed
  // chip / partition move) with no stale dim and no Recreate. This reflects the
  // user's own decisions on the live model — accurate, not fabricated; the snapshot
  // metadata (generatedAt/fingerprint) is untouched and a non-blocking note (below)
  // keeps the "as of generation" provenance honest. Overlays belong to one report
  // (keepEditsOf): a fresh one already includes them.
  const liveEditCount = computed(() => editedFindings.size + deletedFindingIds.size)

  // Patch a finding from a DispositionMutationResult (affirm / dispose / add-note /
  // edit / undo) — the envelope carries the full persisted disposition. `report` is the
  // one it was made on: an answer that comes after another one was opened is not its own.
  const applyDispositionResult = (result, report) => {
    if (!result || !result.exposureId || !holdsEditsOf(report)) return
    deletedFindingIds.delete(result.exposureId)
    editedFindings.set(result.exposureId, {
      dispositionKind: result.dispositionKind ?? null,
      dispositionReason: result.dispositionReason ?? null,
      dispositionedBy: result.dispositionedBy ?? null,
      dispositionedAt: result.dispositionedAt ?? null,
      dispositionStale: result.dispositionStale ?? false,
    })
  }

  // Merge the overlays onto the snapshot's ledger (drop deleted, patch edited).
  const applyEdits = (ledger) => {
    if (editedFindings.size === 0 && deletedFindingIds.size === 0) return ledger
    return ledger.map((el) => ({
      ...el,
      findings: (el.findings ?? [])
        .filter((f) => !deletedFindingIds.has(f.id))
        .map((f) => (editedFindings.has(f.id) ? { ...f, ...editedFindings.get(f.id) } : f)),
    }))
  }

  // The page replaces the document whole and never writes into it, so it is read without Vue's proxies: over a large
  // model they make each calculation up to six times slower.
  const stored = computed(() => toRaw(props.content)?.threat_report_dashboard ?? {})
  const snapshot = computed(() => {
    const doc = stored.value
    return {
      generated: Boolean(doc.generated),
      generatedAt: doc.generatedAt ?? '',
      fingerprint: doc.fingerprint ?? '',
      ...readReport(doc, applyEdits),
      // Who runs each element, frozen with the report. Null on a report from before 2.2.0.
      operation: doc.operation ?? null,
    }
  })
  const modelId = computed(() => stored.value.modelId || props.scopeId || '')

  // Which report is shown. Another one, or this one made again, starts without the decisions laid over it, and without a
  // message whose Undo belongs to the one before.
  const reportShown = computed(() => (snapshot.value.generated ? `${props.analysisId} ${snapshot.value.generatedAt}` : null))
  watch(
    reportShown,
    (report) => {
      snackBar.value.show = false
      if (report) keepEditsOf(report)
    },
    { immediate: true, flush: 'sync' },
  )

  // How the crown jewels can be reached from the external entities, worked out in the browser over the stored report
  // (dt-core's graph-routes engine, under a step budget). The first tab, the Exposures tab and the element window read
  // it; the Routes tab works out its own, for the start a person chooses.
  const outside = computed(() => outsideReach(snapshot.value.modelGraph, snapshot.value.ledger))
  const reachability = computed(() => outside.value.reachability)

  // What the first tab reads beside it: the crossings with the zone rules, and the places every outside route passes.
  const crossings = computed(() => computeCrossings(snapshot.value.modelGraph, snapshot.value.ledger, snapshot.value.zoning))
  const ways = computed(() => outside.value.ways)

  // For the Techniques tab: without the exposures deleted here, which the live facts still hold until they are read again.
  const coverageShown = computed(() =>
    coverageData.value && deletedFindingIds.size > 0 ? { ...coverageData.value, exposures: (coverageData.value.exposures ?? []).filter((x) => !deletedFindingIds.has(x.exposureId)) } : coverageData.value,
  )

  // exposureId → resolved ATT&CK techniques, derived from the live coverage facts
  // (the ONLY source of exposure→technique mappings), for the Exposures tab. Empty
  // when coverage-tools isn't deployed: then no technique is named there.
  const techniqueIndex = computed(() => buildExposureTechniqueIndex(coverageData.value))

  // Whether the facts can be read at all, and which controls are linked to no technique of their element's exposures.
  const coverageView = computed(() => buildCoverageView(coverageData.value, snapshot.value.ledger, snapshot.value.modelGraph))

  const coverageStatus = computed(() => (coverageRead.value === 'ready' && coverageView.value.reason === 'incompatible' ? 'incompatible' : coverageRead.value))

  const lifecycle = computed(() =>
    deriveLifecycle({
      generated: snapshot.value.generated,
      stored: snapshot.value.fingerprint,
      live: liveFingerprint.value,
      generating: generating.value,
    }),
  )

  const known = computed(() => zonesKnown(snapshot.value.zoning, snapshot.value.modelGraph))
  const flags = computed(() => (snapshot.value.generated ? computeCompletenessFlags(snapshot.value.modelGraph, snapshot.value.ledger, snapshot.value.zoning, reachability.value) : []))

  // --- In-component navigation -------------------------------------------
  // Module-local nav state (pure reducers in lib/reportNavigation; this reactive
  // is the holder). The reducers return fresh snapshots; assign them back.
  const nav = reactive(defaultNavState())
  const apply = (next) => Object.assign(nav, next)
  // What each tab shows and how, by its view: kept here while the report is open, so that a tab change loses nothing.
  const NEW_STATES = { posture: newStartState, residual: newExposuresState, reachability: newRoutesState, boundary: newZonesState, coverage: newTechniquesState }
  const states = Object.fromEntries(VIEWS.map((view) => [view, reactive(NEW_STATES[view]())]))
  // The views share one scroller: a view opens at its top, not where the last one was left.
  const viewEl = ref(null)
  watch(() => nav.activeView, () => { if (viewEl.value) viewEl.value.scrollTop = 0 }, { flush: 'post' })

  const onSetView = (v) => apply(setView(nav, v))
  const opened = computed(() => openedElement(nav))
  useFocusBack(() => Boolean(opened.value))
  const onDrill = (elementId) => apply(openElement(nav, elementId))
  /** The element a tab was reached from, and the way back to it: the tab under it gets its own state back too. */
  const leftName = computed(() => (nav.from ? elementName(openedElement(nav.from)) : ''))
  const onReturn = () => {
    const { kept } = nav.from
    if (kept) Object.assign(states[nav.activeView], kept)
    apply(returnToElement(nav))
  }
  /** From one tab, or from an element, to what it points at in another; no filter is left there from before. */
  const onNavigate = (intent) => {
    const show = (view, values = {}) => {
      const kept = JSON.parse(JSON.stringify(states[view]))
      Object.assign(states[view], NEW_STATES[view](), values)
      apply(goOn(nav, view, kept))
    }
    const byElement = (place, selectedId = null) => show('residual', { place, group: 'element', selectedId })
    const to = {
      exposures: () => show('residual'),
      jewels: () => show('reachability'),
      rules: () => show('boundary'),
      place: () => byElement(intent.place),
      exposure: () => byElement({ name: intent.element.name, elementIds: [intent.element.id] }, intent.id),
      technique: () => show('residual', { technique: intent.technique }),
      routes: () => show('reachability', { mode: 'from', root: intent.root }),
      toTechnique: () => show('coverage', { selectedId: intent.id }),
      zoneRule: () => show('boundary', { selectedId: intent.flowId }),
    }
    to[intent.type]?.()
  }

  const onAct = (event, payload) => {
    const handler = { affirm: handleAffirm, dispose: handleDispose, supersede: handleSupersede, 'add-note': handleAddNote, delete: handleDelete, issue: handleIssue, risk: handleRisk }[event]
    handler?.(payload, reportShown.value)
  }

  const elementName = (id) => {
    const { modelGraph: mg, ledger } = snapshot.value
    const element = [mg.components, mg.boundaries, mg.dataNodes, mg.flows, ledger].reduce((found, list) => found ?? list.find((x) => x.id === id), undefined)
    return element?.name || '(unnamed)'
  }

  // An element on one of its tabs in the editor, with the way back to this report.
  const openInEditor = (elementId, tab = 'exposures') => {
    // The way back names the tab, what was selected on it and the element that was open; the editor returns to it whole.
    const { trView, trItem, trElement, ...rest } = host.route?.query ?? {}
    const item = states[nav.activeView].selectedId
    const query = { ...rest, trView: nav.activeView, ...(item ? { trItem: item } : {}), ...(opened.value ? { trElement: opened.value } : {}) }
    leaveWith(props.analysisId, states)
    const back = host.router?.resolve({ path: host.route?.path, query }).fullPath
    host.router?.push({ path: '/dataflow', query: { id: modelId.value, element: elementId, tab, ...(back ? { back } : {}) } })
  }
  /** Back from the editor: every tab as it was left. After a reload only what the address names: the tab, its selection. */
  const restoreView = () => {
    const { trView, trItem, trElement } = host.route?.query ?? {}
    const left = comeBack(props.analysisId)
    if (!VIEWS.includes(trView)) return
    for (const [view, state] of Object.entries(left ?? {})) Object.assign(states[view], state)
    if (typeof trItem === 'string' && 'selectedId' in states[trView]) states[trView].selectedId = trItem
    apply(setView(nav, trView))
    if (typeof trElement === 'string') onDrill(trElement)
  }

  const refreshLiveFingerprint = async () => {
    const id = modelId.value
    const fingerprint = await fetchLiveFingerprint(dtUtils, id)
    if (id === modelId.value) liveFingerprint.value = fingerprint
  }

  // Refresh the coverage facts of the model, then what ATT&CK says on their techniques. A failure is kept as a state
  // the Techniques tab names; it never throws into the lifecycle path.
  const refreshCoverage = async () => {
    const read = ++coverageReads
    if (!coverageData.value) coverageRead.value = 'loading'
    const answer = await fetchGradedCoverage(dtUtils, modelId.value)
    if (!answer || read !== coverageReads) return
    coverageData.value = answer.facts
    coverageRead.value = answer.state
    const ids = Object.keys(answer.facts?.techniques ?? {})
    if (ids.length === 0) return
    const notes = await fetchTechniqueNotes(dtUtils, ids)
    if (read === coverageReads) techniqueNotes.value = notes
  }
  // Only the answer of the last read counts.
  let coverageReads = 0

  // The page keeps this component when it goes to another analysis; nothing of the one before may be shown with it.
  watch(
    () => props.analysisId,
    () => {
      runToken++
      releaseGate()
      errorMessage.value = ''
      for (const view of VIEWS) Object.assign(states[view], NEW_STATES[view]())
      apply(defaultNavState())
    },
  )
  watch(modelId, () => {
    liveFingerprint.value = null
    coverageData.value = null
    techniqueNotes.value = null
    refreshLiveFingerprint()
    refreshCoverage()
  })

  // Monotonic run token + a fallback timer id, so a stale fallback from an
  // earlier run can never release a newer run's gate, and a pending timer is
  // cancelled on teardown.
  let runToken = 0
  let fallbackTimer = null
  // How long to wait for the host's content re-fetch before self-releasing.
  const GATE_FALLBACK_MS = 5000

  const releaseGate = () => {
    generating.value = false
    if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null }
  }

  // Single-flight Generate/Recreate. The host store does NOT dedup runs, so the
  // synchronous `generating` guard (set before any await) is the single-flight
  // gate. We keep `generating` true until the new snapshot actually lands as a
  // fresh `content` prop (the generatedAt watcher below) — never clearing early,
  // which would flash a false 'stale' in the gap between the run resolving and
  // the re-fetched content arriving.
  const handleGenerate = async () => {
    if (generating.value) return
    if (!analysisStore || !props.analysisId) {
      errorMessage.value = HEADER.noContext
      return
    }
    errorMessage.value = ''
    generating.value = true
    const token = ++runToken
    try {
      await analysisStore.runAnalysis({ analysisId: props.analysisId })
      // Ask the host to re-fetch the document; the watcher clears `generating`
      // when the fresh snapshot arrives.
      emit('update:content')
      // Fallback gate-release: the happy path is the generatedAt watcher, but the
      // host re-fetch (analysisresults.vue) is fire-and-forget with no error
      // surface — if it rejects or drops a falsy doc, the watcher never fires and
      // the gate would stick forever. Also covers the (near-impossible) identical
      // generatedAt where the watcher sees no value change. So if the watcher
      // hasn't released the gate within the grace period, self-release: the run
      // DID succeed (runAnalysis resolved), the snapshot is written; we just
      // couldn't confirm the content refresh.
      if (fallbackTimer) clearTimeout(fallbackTimer)
      fallbackTimer = setTimeout(() => {
        if (generating.value && token === runToken) {
          refreshLiveFingerprint().finally(releaseGate)
        }
      }, GATE_FALLBACK_MS)
    } catch (err) {
      // Keep-prior: the backend computes before writing, so a failed run leaves
      // the previous snapshot intact. Surface the error; restore interactivity.
      console.error('[threat-report] generate failed:', err)
      // A run of the analysis shown before says nothing on this one.
      if (token !== runToken) return
      errorMessage.value = HEADER.failed(snapshot.value.generated)
      releaseGate()
    }
  }

  // When a Generate/Recreate completes, the parent re-fetches and the snapshot's
  // generatedAt changes. That is our signal the new snapshot has landed: refresh
  // the live fingerprint, THEN release the gate. The order is load-bearing —
  // refreshing live AFTER the new stored fingerprint is visible keeps stored and
  // live in lockstep, so the brief post-generate window never derives a false
  // state. Do not reorder these two statements.
  watch(
    () => snapshot.value.generatedAt,
    async () => {
      if (generating.value) {
        await refreshLiveFingerprint()
        // The model changed; read the coverage facts again too, so the Techniques tab
        // reflects the just-generated snapshot (fire-and-forget — not gate-bearing).
        refreshCoverage()
        releaseGate()
      }
    },
  )

  // Export the current snapshot (JSON or self-contained HTML). Dedupe elements so a
  // duplicated source node never inflates the exported artefact's totals either.
  const handleExport = (format) => {
    // The export is the pristine point-in-time snapshot AS GENERATED. While optimistic
    // edits are pending (liveEditCount > 0) the on-screen ledger diverges from it, so
    // exporting would silently disagree with the screen under the same generatedAt /
    // fingerprint. Gate it behind Recreate (the buttons are disabled too) rather than
    // bake un-generated edits into a shareable artefact.
    if (liveEditCount.value > 0) return
    const doc = { ...stored.value, ledger: dedupeLedgerElements(stored.value.ledger ?? []) }
    if (format === 'json') {
      exportJson(doc, coverageData.value)
      return
    }
    exportHtml(doc, { status: coverageStatus.value, facts: coverageData.value, notes: techniqueNotes.value }, { analysisId: props.analysisId, stale: lifecycle.value === 'stale' }).catch(() =>
      notify('error', HEADER.exportFailed),
    )
  }

  // ---- Finding lifecycle actions -------------------------------------------------
  // The module owns no write path: each action routes through a centralized host
  // service (the SAME flowStore→dt-core mutation the dt-ui exposures tab calls, so
  // behaviour can't drift). A decision is laid over the report at once; only Customize,
  // which adds an exposure the report cannot show, reads the live fingerprint again, so
  // that the report asks to be recreated. findingType is always 'EXPOSURE' (every
  // ledger finding is an Exposure via HAS_EXPOSURE, regardless of host element).

  const notify = (color, message, action = null) => { snackBar.value = { show: true, color, message, action } }

  // Through the platform's dialog: dispose, edit a disposition or review a stale one; with `mode` 'affirm', where the
  // kind is pinned to AFFIRMED, a note on a confirmation.
  const decide = async (finding, report, mode) => {
    try {
      const result = await openDispositionDialog({ finding, findingType: 'EXPOSURE', mode })
      if (result?.success) applyDispositionResult(result, report)
    } catch (err) {
      console.error('[threat-report] decision failed:', err)
    }
  }
  const handleDispose = ({ finding }, report) => decide(finding, report)
  const handleAddNote = ({ finding }, report) => decide(finding, report, 'affirm')

  // One-click affirm: confirm a pending finding is a real, live risk. Awaits the
  // mutation and only refreshes on success — a success:false stays pending (no false
  // confirmation). Undo clears back to pending.
  const handleAffirm = async ({ finding }, report) => {
    if (!affirmFinding) return
    const before = editedFindings.get(finding.id)
    try {
      const result = await affirmFinding({ finding })
      if (!result?.success) {
        notify('error', DONE.affirmFailed(finding.name))
        return
      }
      applyDispositionResult(result, report)
      notify('success', DONE.affirmed(finding.name), { label: DONE.undo, handler: () => undoAffirm(finding, report, before) })
    } catch (err) {
      console.error('[threat-report] affirm failed:', err)
      notify('error', DONE.affirmFailed(finding.name))
    }
  }

  // Undecided again, as it was: so in the report itself, or by a decision taken back here `before`.
  const undoAffirm = async (finding, report, before) => {
    snackBar.value.show = false
    const undo = await clearFindingDisposition?.({ finding }).catch((err) => console.error('[threat-report] undo failed:', err))
    if (!undo?.success) notify('error', DONE.undoFailed(finding.name))
    else if (holdsEditsOf(report)) {
      if (before) editedFindings.set(finding.id, before)
      else editedFindings.delete(finding.id)
    }
  }

  // Supersede: create a USER-editable copy + mark the SYSTEM original SUPERSEDED.
  // Unlike the re-disposition actions, this INTRODUCES a new finding (the copy), which
  // can't be synthesised into the ledger locally — so we optimistically move the
  // original to its SUPERSEDED state (out of the open list) but DO mark the snapshot
  // stale so the user Recreates to see + edit the new copy.
  const handleSupersede = async ({ finding, elementId }, report) => {
    if (!supersedeFinding) return
    try {
      const { systemDispositionResult } = await supersedeFinding({ finding, elementId })
      if (!systemDispositionResult?.success) {
        notify('warning', DONE.copiedOnly(finding.name))
      } else {
        applyDispositionResult(systemDispositionResult, report)
        notify('success', DONE.copied(finding.name))
      }
      await refreshLiveFingerprint()
    } catch (err) {
      console.error('[threat-report] supersede failed:', err)
      notify('error', DONE.copyFailed(err instanceof Error ? err.message : null))
    }
  }

  // Delete a USER-authored finding (the leaf confirmed in place first). Optimistically
  // drop the row — no stale dim.
  const handleDelete = async ({ finding }, report) => {
    if (!deleteFinding) return
    const ok = await deleteFinding({ finding }).catch((err) => console.error('[threat-report] delete failed:', err))
    if (!ok) {
      notify('error', DONE.deleteFailed(finding.name))
      return
    }
    if (holdsEditsOf(report)) deletedFindingIds.add(finding.id)
    notify('success', DONE.deleted(finding.name))
  }

  // The platform's issue and risk dialogs, for an exposure, for a data flow the zone rules speak against (`topic`), or
  // for an element itself: a new one, or an open one to add it to. The host owns all their logic (no drift) and tells
  // the outcome. An issue without a finding names the element as its finding; the host knows the two by that. A risk
  // starts with its cause alone: what may happen, how bad it is and what to do about it are for the person to judge.
  const handleIssue = ({ finding, elementId, topic }) =>
    openFindingIssueSelector({ finding: finding ?? { id: elementId }, elementId, modelId: modelId.value, elementLabel: elementName(elementId), topic })
  const handleRisk = ({ finding, elementId, cause }) => openRiskDialog({ modelId: modelId.value, elementId, elementLabel: elementName(elementId), exposure: finding, cause })

  onMounted(() => {
    // Fresh mount: clear any leftover singleton state, then establish freshness.
    restoreView()
    generating.value = false
    refreshLiveFingerprint()
    refreshCoverage()
  })

  onUnmounted(() => {
    // Make the module singletons self-healing regardless of mount strategy: a
    // stranded `generating` from this instance must not bleed into the next.
    releaseGate()
  })
</script>

<style scoped>
  .threat-report-shell {
    padding: 0.75rem 1rem 0.5rem;
    /* The host analysis-results content area is fixed-height + overflow:hidden, so
       the report owns its own scroll. App-shell layout: the chrome (header, note,
       tabs) is pinned and the active VIEW is the single vertical scroller — no
       outer page-scroll stacking on top of an inner table-scroll (one scroll, not
       two). */
    height: 100%;
    overflow: hidden;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }
  /* Snapshot region fills below the pinned header; its own children (the note, the
     tabs) stay fixed and the view flexes to fill. flex-basis 0 so the scroller takes exactly the leftover space and never inflates its
     content height into shrink pressure on its siblings. */
  .trd-snapshot {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* Pinned: it never grows or shrinks. */
  .trd-tabs {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.8rem;
  }
  .trd-back { max-width: 44ch; text-transform: none; letter-spacing: normal; }
  /* The ONE vertical scroller. Start here scrolls here; the tabs with a table
     fill this height and scroll inside, so neither stacks a second scrollbar on the page. basis 0 = take the leftover. */
  .trd-view {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .trd-error {
    color: rgb(var(--v-theme-error));
    margin: 0 0 1rem;
  }
  /* Non-blocking "live edits since generation" note — informative, not alarming. */
  .trd-edited-note {
    flex: none;
    font-size: 0.8125rem;
    opacity: 0.8;
    margin: 0;
  }
</style>
