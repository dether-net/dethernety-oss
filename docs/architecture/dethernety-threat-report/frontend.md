# Threat Report — Frontend Architecture

The Threat Report frontend is a single Vue 3 application, bundled by Vite into one
file and registered into the host UI (`dt-ui`) as a runtime-loaded module
component. It renders a **point-in-time snapshot** of a threat model — a document
the backend produces at generation time — into a set of analyst-facing views:
posture, MITRE ATT&CK coverage, flow reachability, boundary crossings, residual
risk, and a per-element drill-down. It does **not** live-query the model graph to
draw those views; everything it renders comes from the snapshot it was handed,
with one narrow, optional exception (live MITRE coverage facts, fetched through
the host). The whole report is one mounted component switching between views in
place — there is no router.

**What this document covers:** how the bundle integrates with the host, the
pure-library / thin-component layering that the whole module is built on, the
shell and each view surface, the in-component navigation model, the shared UI
building blocks, the snapshot lifecycle and staleness machinery, and export.

For the system-level snapshot story see [`./architecture.md`](./architecture.md);
for snapshot generation and persistence see [`./backend.md`](./backend.md); for
the exact field shapes of the snapshot document and the coverage payload see
[`./data-model.md`](./data-model.md); and for the rationale behind the honesty
rules these components enforce see
[`./design-principles.md`](./design-principles.md).

---

## 1. Bundle and host integration

### A single Vite library bundle

The frontend is built as a single-file ES library
([`vite.config.mjs`](../../../modules/dethernety-threat-report/frontend/vite.config.mjs)):
one entry (`index.js`), one output (`bundle.js`), `inlineDynamicImports: true`
and `manualChunks: undefined` so nothing splits, and `cssCodeSplit: false` with
`vite-plugin-css-injected-by-js` so the component CSS rides inside the JS and is
injected at runtime — there is no separate stylesheet for the host to load.

### Borrowing the host's Vue runtime

The bundle deliberately does **not** ship its own copy of Vue. The Vite config
aliases `vue` to
[`externals/vue-shim.js`](../../../modules/dethernety-threat-report/frontend/externals/vue-shim.js),
which reads the runtime the host published on
`window.__HOST_DEPENDENCIES__.__VUE__` and re-exports every reactivity primitive,
lifecycle hook, and SFC-compiler helper from it. Every `import { ref } from 'vue'`
in the module therefore resolves to the *host's* Vue instance. This is what lets
the module's components mount inside the host's component tree, share its
reactivity system, and live under its router and Pinia without the dual-Vue
breakage two runtime copies would cause. If the host runtime is missing, the shim
throws immediately at load — a loud failure rather than a silent second Vue.

### Registration under `threat_report_dashboard`

[`index.js`](../../../modules/dethernety-threat-report/frontend/index.js) is the
module entry. The host imports the bundle's default export and calls
`install(hostDependencies)`; the module pulls `componentRegistry` from
`hostDependencies.services` and registers the shell component under the key
`threat_report_dashboard`, tagged with the module id so `uninstall()` can remove
the whole module's registrations in one call.

That key is a contract with the backend. The backend declares a "Threat Report"
analysis class and serves its document under the same `threat_report_dashboard`
key; the platform's analysis-results page looks the key up in the component
registry and renders the shell. The key appears in three places that must stay
identical: the document key, the `register()` call, and the manifest's
`components`. Changing one without the others breaks the mount.

### The manifest and loading

[`frontend-manifest.json`](../../../modules/dethernety-threat-report/frontend/frontend-manifest.json)
sits beside the bundle:

```json
{
  "manifestVersion": 1,
  "components": ["threat_report_dashboard"],
  "hostApi": { "min": 2, "max": 2 }
}
```

The host loads the bundle only through this file. dt-ui fetches no module
frontend before it mounts. When a Threat Report analysis is opened, the
analysis-results page starts loading this module's frontend (the analysis class's
module) alongside the index document, then asks the loader for
`threat_report_dashboard`. The loader finds the owning module in the manifest
query, fetches `bundle.js` from its hash-addressed URL, checks the bytes against
the hash (where `crypto.subtle` exists), and calls `install()`. Until the shell is registered the page shows a
loading state; on a failure, an error with **Retry**.

`install()` receives a component registry scoped to the keys the manifest
declares, so the module can register `threat_report_dashboard` and nothing else.
`hostApi` `2`–`2` names the host the shell is built for: the host dependency
shape described here, and Vuetify 4, whose components and styles the shell
renders with. A host on another version refuses the bundle. The loading flow and its failure handling are in
[Dynamic Module System](../frontend/LLD/MODULE_SYSTEM.md#module-loading-flow).

The contract test
[`__tests__/frontendManifest.test.js`](../../../modules/dethernety-threat-report/frontend/__tests__/frontendManifest.test.js)
runs the real `install()` through `assertFrontendManifest` from
`@dethernety/dt-module/frontend-manifest`, which fails unless it registers
exactly the manifest's keys, each once. It runs in the module's vitest suite.

The build copies `frontend/dist/bundle.js` to `frontend/bundle.js`
(`build:frontend`), and the packager takes `frontend/bundle.js` and
`frontend/frontend-manifest.json` into the package; it refuses a `frontend/`
missing either.

### The bundle check

The bundle carries `dt-core`'s graph-routes engine
(`@dethernety/dt-core/graph-routes`), which the Reachability view computes with,
and must never carry a GraphQL client: the host owns the one client, and a second
copy would bypass it. Two checks hold this:

- **The build refuses the Apollo client.** The `no-apollo-client` plugin in
  [`vite.config.mjs`](../../../modules/dethernety-threat-report/frontend/vite.config.mjs)
  fails `vite build` on any `@apollo/` import, direct or through a dependency,
  naming the importer.
- **The bundle must carry the engine.** `build:frontend` runs
  [`check-bundle.mjs`](../../../modules/dethernety-threat-report/frontend/check-bundle.mjs)
  after `vite build` and before the copy. It fails the build when the bundle
  lacks the engine: it looks for a message only the engine's choke-point
  computation throws, because minification keeps strings, never names.

```mermaid
graph LR
  Page["analysis-results page"] -->|"ensure threat_report_dashboard"| Loader["ModuleLoader"]
  Loader -->|getFrontendModuleManifest| Api["dt-ws"]
  Loader -->|"GET /module-bundles/…/bundle.js"| Api
  Loader -->|"install(hostDependencies)"| Entry["index.js"]
  Entry -->|register threat_report_dashboard| Reg["scoped componentRegistry"]
  Page -->|"registry lookup"| Shell["ThreatReportShell.vue"]
  Shell -->|"window.__HOST_DEPENDENCIES__.useHostContext()"| Ctx["host stores / utils / services"]
  Shell -->|imports vue| Shim["externals/vue-shim.js"]
  Shim -->|"window.__HOST_DEPENDENCIES__.__VUE__"| Host["dt-ui host"]
```

### Reaching the host: `useHostContext()` and `dtUtils`

Inside `setup()`, the shell resolves the host bridge once:
`window.__HOST_DEPENDENCIES__.useHostContext()`. From it the module takes only
what it needs:

- `stores.analysisStore` — to trigger a snapshot run (`runAnalysis`).
- `utils.dtUtils` — the **single data-access seam**. Every graph read goes through
  `dtUtils.performQuery(...)`; the module never instantiates its own GraphQL
  client and never hand-rolls `fetch`.
- `services.openDispositionDialog` — the host's reusable disposition dialog,
  used to triage a finding (the module owns no write path).

The HTML export also reads the host's report kit, at
`window.__HOST_DEPENDENCIES__.reporting`, when the user exports (see
[Export](#7-export)).

### Graceful degradation

The bridge is treated as best-effort. `openDispositionDialog` may be absent on an
older host; the shell sets `canDispose = Boolean(openDispositionDialog)` and the
views hide the Review/Edit affordance rather than rendering a silently-inert
button. If `analysisStore` or the analysis id is missing, Generate surfaces a
clear error instead of throwing. The live coverage and fingerprint fetches both
degrade to `null` on any failure — the report still renders, just without the
optional data. Without the report kit, or with a kit older than version 1, the
HTML export keeps its own standalone form. This "missing evidence is not a failure" posture runs through the
whole frontend.

---

## 2. The layered architecture: pure libraries, thin components

The single most important pattern in this frontend is the separation of **pure
compute libraries** (`lib/*.js`) from **thin presentational Vue components**
(`components/*.vue`).

- The libraries are plain JavaScript: no Vue import, no network, no DOM. They take
  the snapshot document (and, for coverage, the parsed coverage facts) and return
  view models. They are unit-tested directly against fixtures (see the
  `__tests__/` suite).
- The components are **encoding-only**. They take a view model from a library and
  render it. All bucketing, partitioning, sorting, and — critically — all of the
  honesty rules live in the libraries, in one place, where they can be tested
  exhaustively without mounting a component.

This keeps the rules ("never imply a coverage percentage", "a null score is
*unknown*, never *low*", "dispositioned findings are muted, never dropped")
auditable in isolation, and keeps the components small enough that what they show
is obvious from reading them. The deep rationale for those rules lives in
[`./design-principles.md`](./design-principles.md); this document treats them as a
given and describes where they are enforced.

### Library inventory

| Library | Purpose |
|---|---|
| [`aggregateLedger.js`](../../../modules/dethernety-threat-report/frontend/lib/aggregateLedger.js) | The base aggregation over the snapshot `ledger`: per-element live/dispositioned partition, score-band annotation, USER/SYSTEM provenance, control-consistency audit. Also **derives each finding's lifecycle** (`pending \| confirmed \| disposed`) from `dispositionKind` + provenance — never stored, recomputed at view time, mirroring the dt-ui `useFindingDisposition` composable so report and editor agree. The rules: `AFFIRMED` with an attributed actor → **confirmed**; `AFFIRMED` with a null actor → **pending** (an unattributed affirm is not a real confirmation); no disposition + USER-authored → **confirmed**; no disposition + SYSTEM-authored (or null) → **pending**; any muting kind → **disposed**. **AFFIRMED is treated as live** (`isLive` = `dispositionKind` is null **or** `=== 'AFFIRMED'`). It also owns the hidden-edge helpers every engine shares (`isHiddenEdgeFlow`, `hiddenEdgeFlowIds`, `isInferredPath`, `markSetApart`, `isSetApart`); see [Hidden edges in the report](#hidden-edges-in-the-report). The shared substrate the other engines reuse. |
| [`postureSummary.js`](../../../modules/dethernety-threat-report/frontend/lib/postureSummary.js) | Composes the ledger aggregation plus the boundary-crossing counts into the Posture Summary roll-up. The only aggregating surface; introduces no new analysis. |
| [`coverageMatrix.js`](../../../modules/dethernety-threat-report/frontend/lib/coverageMatrix.js) | The MITRE ATT&CK coverage presentation/honesty layer: joins live coverage facts to the ledger for disposition, buckets by tactic × tier × prevent/detect, and accounts for everything held off the grid. |
| [`reachability.js`](../../../modules/dethernety-threat-report/frontend/lib/reachability.js) | The Reachability view models over `dt-core`'s graph-routes engine, run in the browser over the snapshot's model graph (adapted by `routeGraphOf`): crown-jewel reachability (`modeAReachability`), the k shortest routes between two components (`modeBRoutes`), their choke points (`chokePoints`, from dominator trees), and a node's forward blast radius (`blastRadius`). The engine does the traversal; this file keeps the report's own on-route posture, set-apart marking, Data handled, names, labels and view models. Every computation runs under a step budget. Hidden-edge flows are routes here, and every result that uses one labels it (`inferredEdgeName`, `inferredEdgeText`, `jewelInferredText`). See [The Reachability engine](#the-reachability-engine). |
| [`src/route-graph.ts`](../../../modules/dethernety-threat-report/src/route-graph.ts) | `routeGraphOf`, the snapshot's `modelGraph` as the engine's input, and `completenessOf`, its read gaps. Pure and typed against dt-core only, so the frontend and the backend tests both import it. A snapshot from 2.6.0 on passes through unchanged; an older one is read [with the same rules where it can](./data-model.md#snapshots-from-before-260). |
| [`boundaryCrossings.js`](../../../modules/dethernety-threat-report/frontend/lib/boundaryCrossings.js) | The boundary-crossing engine, now in **two layers**: a *structural* layer (ancestor-stack resolution, the EXIT/ENTER symmetric-difference membrane model, on-flow and crossed-boundary posture) and a *policy* layer (the per-flow declared-zone verdict from `zoningPolicy.js`, folded in). `computeCrossings` takes the snapshot `zoning` block, ranks the worklist **verdict-severity first**, and returns the per-flow verdicts, `conduitErrors`, `deadConduits`, and the policy rollup alongside the structural crossings. Hidden-edge flows are never crossings: it returns them, named, in `setApartFlows`. |
| [`zoningPolicy.js`](../../../modules/dethernety-threat-report/frontend/lib/zoningPolicy.js) | The **declared-zone data-flow policy engine**. `evaluateDataFlowPolicy(modelGraph, zoning)` classifies each crossing flow against the operator's declared zones / domains / planes / conduits, in a deterministic first-match order (type axis → plane gate → direction gate → domain split + zone-pair matrix → conduit reconciliation), returning per-flow verdicts (`violation` / `warning` / `advisory` / `allowed`), conduit errors and dead conduits, a fail rollup, and `hiddenEdgeFlowsSetApart` (hidden-edge flows get no verdict and keep no conduit live). `zoningAdvisories` groups the per-boundary advisory findings for the ledger; `tierClass` maps a zone to its chip class. A verdict asserts "the model as drawn encodes an illegal crossing," never "we verified the flow cannot occur." |
| [`componentProfile.js`](../../../modules/dethernety-threat-report/frontend/lib/componentProfile.js) | Synthesises a single element's residual-risk profile: boundary context (now with each ancestor boundary's effective-zone chip), handled data, exposures, controls, 1-hop neighbours, and — for a SecurityBoundary target — a dedicated **trust-zoning block** (effective zone + source, planes, domains, in/outbound conduits) joined from the snapshot `zoning` block. For a Component or SecurityBoundary target it also carries the **who-runs-it block** from `whoRunsIt.js`. |
| [`whoRunsIt.js`](../../../modules/dethernety-threat-report/frontend/lib/whoRunsIt.js) | The words for who runs an element, over the snapshot `operation` block: the profile block (`whoRunsItView`), the exposure detail line (`whoRunsItLine`), and the HTML export's rows (`entryTexts`, `hasOperationToShow`). Free of dt-core values: the rules ran in the backend. It states a declaration and how it was decided, never a judgement. |
| [`completenessFlags.js`](../../../modules/dethernety-threat-report/frontend/lib/completenessFlags.js) | Model-wide "silent-green" guards: under-analyzed high-value elements, orphan components outside any boundary, and the read-gap flags (`readGapFlags`) for what the model read left out. Surfaced banner-first, and carried into both exports. `routeGapNote` gives the note a "no route" or "reaches nothing" result carries when the read left something out. |
| [`reportNavigation.js`](../../../modules/dethernety-threat-report/frontend/lib/reportNavigation.js) | Pure state-transition reducers for the in-component navigation (views, drills, filter chips). |
| [`exportReport.js`](../../../modules/dethernety-threat-report/frontend/lib/exportReport.js) | Builders for the JSON export and the two forms of the HTML export: the standalone document (`buildHtmlExport`) and the report built through the host's report kit (`buildKitReport`, with its scoped CSS from `kitCss`). `exportHtml` picks the form; `downloadBlob` is the single DOM touch of the standalone form. See [Export](#7-export). |
| [`heldItems.js`](../../../modules/dethernety-threat-report/frontend/lib/heldItems.js) | The words for a finding about held data (`heldData`, `about`; see [data-model.md](./data-model.md#ledgerfinding)): `heldItemNames` (the items' names in name order, an unnamed item by its id) and `heldAboutText`, the short line "about A", "about A and B", "about A, B and C" or "about A, B, C and 2 more", and `''` for any other finding. `aggregateLedger`'s per-finding annotation carries it as `aboutText`. |
| [`moduleInfo.js`](../../../modules/dethernety-threat-report/frontend/lib/moduleInfo.js) | `MODULE_NAME` and `MODULE_VERSION`, the module as the export's cover names it. A test keeps `MODULE_VERSION` equal to the version in `package.json`. |

### How the engines reuse each other

The libraries compose rather than duplicate, which is why a finding's posture
reads identically wherever it appears:

- `postureSummary` is *only* composition — it runs `aggregateLedger` for exposure
  bands, dispositions, and controls, and reuses the already-computed
  `computeCrossings` result for the boundary-crossing count. No second analysis.
- `boundaryCrossings` exports the shared primitives — `makeStackResolver` (the
  memoized component → ancestor-boundary walk), `postureOf`, and the sensitivity
  helpers — that the other topology engines build on.
- `componentProfile` imports `makeStackResolver` and `postureOf` from
  `boundaryCrossings`. The profile's per-element exposure partition is literally
  `aggregateLedger` run over a single element, so its posture is identical to the
  residual-risk view's by construction.
- `reachability` takes `postureOf` and the sensitivity helpers from
  `boundaryCrossings` and the set-apart helpers from `aggregateLedger`, so a
  route's posture reads as it does in Boundary Crossings. Its boundary stacks and
  crossings come from the graph-routes engine (`makeBoundaryStacks`,
  `crossingsBetween`), in the same `EXIT`/`ENTER` vocabulary.
- `boundaryCrossings` composes `zoningPolicy` rather than duplicating zone logic:
  `computeCrossings` calls `evaluateDataFlowPolicy` over the same `modelGraph` and
  the snapshot's declared effective zones, then folds each flow's verdict into its
  crossing group so the structural membranes and the declared-zone policy line
  ride together on one flow. `componentProfile` and the Residual Risk ledger read
  the same `zoning` block directly — `componentProfile` for its per-boundary
  trust-zoning join, the ledger via `zoningAdvisories` for its advisory block — so
  every zoning read resolves against the one snapshot block.
- `exportReport` builds its coverage section from the same `buildCoverageView`
  honesty layer and its reachability section from the same `modeAReachability`
  engine the live views use — the exported artifact and the on-screen report
  apply the same rules.

---

## 3. The shell and the surfaces

[`ThreatReportShell.vue`](../../../modules/dethernety-threat-report/frontend/components/ThreatReportShell.vue)
is the registered root. The analysis-results page mounts it with three props —
`analysisId` (the standing Analysis node), `content` (the full
`getDocument` payload, `{ threat_report_dashboard: <snapshot> }`), and `scopeId`
(the model id) — and listens for `@update:content`, which the shell emits to ask
the host to re-fetch the document.

The shell normalizes the raw document into a `snapshot` computed that always
presents the four graph keys (`boundaries`, `components`, `flows`, `dataNodes`)
and a `ledger`, defaulting any absent key so the pure libraries never see
`undefined`. It de-duplicates the ledger's elements, overlays optimistic edits,
and marks the set-apart findings once for every view (`markSetApart`, see
[Hidden edges in the report](#hidden-edges-in-the-report)). It owns three concerns: lifecycle gating, the banner, and the
view/drill switch.

### Lifecycle gating

The shell renders one of three shapes depending on the derived lifecycle
(see [State and lifecycle](#6-state-and-lifecycle)):

- **never** — no snapshot has ever been generated. The banner carries the
  Generate call to action and the body shows an empty-state hint.
- **fresh / stale / generating** — the full report surface renders. A stale
  snapshot is dimmed and its banner explains why.

### The scope and completeness banner

[`ScopeBanner.vue`](../../../modules/dethernety-threat-report/frontend/components/ScopeBanner.vue)
is pinned *above* the view switch. This placement is intentional: a reviewer must
learn that a snapshot is stale, that a model has no boundaries, or that
high-value elements went un-analyzed **before** reading any reassuring count.
The banner is presentational — the shell computes `completenessFlags` by
combining freshness, a no-boundaries check, and the model-wide guards from
`computeCompletenessFlags`, then hands the list to the banner. The banner also
emits `generate`.

**Read-gap flags.** `readGapFlags` turns the snapshot's
[`modelGraph.readGaps`](./data-model.md#read-gaps) into flags, one per
non-zero kind, because reachability, zoning, the operation block and the boundary
crossings run over the model graph and lose what the read left out (the ledger
reads every element). The wording uses the names the report shows (Reachability,
zones, Boundary Crossings, who runs it). The operation block is per element, so
the dropped-flows flag does not name it:

| Key | Severity | Says |
|---|---|---|
| `read-gaps-unrecorded` | `info` | This report was generated before threat report 2.6.0: what the model read left out was not recorded, and components standing in for another model are not marked — Recreate to check |
| `read-dropped-flows` | `warning` | N data flows were left out of the model graph — each needs exactly one source and one target, two different components of this model; Reachability, zones and Boundary Crossings do not include them (their findings stay in the ledger) |
| `read-unroutable-flows` | `warning` | N data flows in this report do not join two different components of the model; Reachability does not include them — regenerate the report to read the model again |
| `read-dropped-elements` | `warning` | N elements were left out of the model graph (a missing or malformed id); Reachability, zones, who runs it and Boundary Crossings do not include them |
| `read-boundary-depth` | `warning` | The model nests deeper than the 50 levels the read follows: the N boundaries one level past them are left out of the model graph, with everything inside. N counts that level only |
| `read-multi-parent` | `info` | N elements sit in several boundaries; the report places each in one of them by a fixed rule (a component in the boundary with the lowest id; a boundary under its outermost parent, then the lowest id), so crossings and zones follow that one: \<up to three names\>… |

`read-multi-parent` is information, not a warning: nothing is lost, a placement
rule was applied. It names up to three of the elements (by name, or id when
unnamed), with "…" when there are more.

`read-gaps-unrecorded` and `read-unroutable-flows` are for a snapshot from before
2.6.0, which recorded no gaps. The first fires on any such snapshot with
components. The second counts the flows `routeGraphOf` leaves out beyond those the
snapshot recorded; the boundary crossings still read those flows. No other
read-gap flag fires on such a snapshot, so no flag there is no proof that nothing
was left out.

**Read gaps beside results.** A result that reads "no route" or "reaches
nothing" may be one only because the read left something out. When the read left
flows, elements or too-deep boundaries out, `routeGapNote(modelGraph)` gives a
note the Reachability view puts beside each such result: a jewel row's "no
modeled flow route", pick two's "No modeled flow route connects …", the blast
radius's "reaches nothing downstream", and the choke-point note (a left-out flow
could go around a choke point). It reads "N data flows, N elements, N boundaries
too deep, with what is inside left out of the model graph, so this result may be
incomplete — see the scope banner", naming only the kinds that are non-zero.
Elements in several boundaries are not counted: nothing is lost. Without a gap, a
jewel row and pick two keep their plain pointer to the scope banner, and the blast
radius and the choke-point note add nothing.

### The segmented view switch and export

A segmented control (`role="tablist"`) switches between the five views in
`VIEWS`, in place — no routes, no remount. Below it sits an export action that
serializes the current snapshot to JSON or printable HTML (see [Export](#7-export)). A breadcrumb
row renders the active filter chips with per-chip removal.

### The surfaces

Each view is a thin component over one engine. The drill target overlays whichever
view is active.

| Surface | Component | Driven by |
|---|---|---|
| **Posture Summary** (default landing) | [`PostureSummary.vue`](../../../modules/dethernety-threat-report/frontend/components/PostureSummary.vue) | `computePostureSummary` |
| **Coverage & Gaps** | [`CoverageMatrix.vue`](../../../modules/dethernety-threat-report/frontend/components/CoverageMatrix.vue) | `buildCoverageView` |
| **Reachability** | [`ReachabilityView.vue`](../../../modules/dethernety-threat-report/frontend/components/ReachabilityView.vue) | `reachability.js` |
| **Boundary Crossings** | [`BoundaryCrossings.vue`](../../../modules/dethernety-threat-report/frontend/components/BoundaryCrossings.vue) | `computeCrossings` |
| **Residual Risk** | [`FindingsLedger.vue`](../../../modules/dethernety-threat-report/frontend/components/FindingsLedger.vue) | `aggregateLedger` |
| **Component Profile** (drill target) | [`ComponentProfile.vue`](../../../modules/dethernety-threat-report/frontend/components/ComponentProfile.vue) | `computeComponentProfile` |

**Posture Summary** is the default landing view and the only aggregating roll-up.
It composes the ledger aggregation with the boundary-crossing totals into
at-a-glance tiles: live-exposure bands, disposition counts, boundary-crossing
count, and a separate defense-in-depth line (controls are a positive line of
their own, never folded into a coverage number). Every stat is a deep-link — it
emits a `navigate` intent the shell turns into a filtered view or a drill, so no
number on the summary is a dead end. When the live coverage facts and the
reachability rollup are present they light additional blocks; when absent, those
blocks simply do not render (no dead "unavailable" tiles).

**Coverage & Gaps** renders the MITRE ATT&CK coverage matrix. It consumes the
live graded-coverage facts joined to the snapshot ledger through
`buildCoverageView`, with rows = techniques the model's live exposures map to and
columns = ATT&CK tactics. Columns are keyed by tactic id, labelled by tactic
name, and ordered by the ATT&CK matrix position the coverage facts carry for
each tactic (then by id); there is no built-in tactic list, so a new ATT&CK
release that renames, adds, or moves tactics (v19 renamed Defense Evasion to
Stealth and added Defense Impairment) reorders the columns without a code
change. Clicking a column header filters the rows to that tactic, matched by id.
The encoding is deliberately
constrained: tier is conveyed by fill, prevent/detect by a single glyph, and the
grid stays monochrome so it never reads as a traffic-light dashboard. The library
also does the off-grid accounting — data exposures and boundary exposures that do
not belong in a technique cell are counted into completeness lines rather than
rendered as false UNCOVERED cells, and a class-wide structural gap collapses into
a single completeness line instead of N empty cells. When the coverage module is
not deployed the view renders a no-coverage affordance rather than an empty grid.

**Reachability** is the flow-route view over `reachability.js` and the
graph-routes engine (see [The Reachability engine](#the-reachability-engine)). It
offers three modes sharing one engine and one minimap: a **crown-jewel** mode that,
from a selectable origin (external entry points by default, or any node as an
assumed-breach origin), reports which crown jewels are reachable, in how few hops,
and what threats sit on the route; a **pick-two** mode where two pickers (or the
expanded minimap as a click-to-pick surface) choose an origin and a target, listing
the k shortest routes between them, with a **choke-point** strip (`chokePoints()`)
above the routes — the target's dominators, the components *every* modeled route
must pass, from the engine's dominator trees rather than from the route list, so it
stays complete when the list is capped; in chain order from the origin, with the
direct-flow case special-cased and "no choke point" surfaced as at least two
internally disjoint routes, never as a segmentation verdict; and a
**blast-radius** mode (`blastRadius()`) — the containment lens —
that takes one node and shows its forward flow-reachable set (the inverse framing
of crown-jewel mode: same assumed-breach origin, but the *entire forward cone*
instead of just the jewels). Blast radius carries a **scope toggle** — *full*
forward reach (the true blast radius) vs *direct* 1-hop
neighbours — and is forward-only; each reachable node is annotated with its
min-hops, the **first hop** out of the origin toward it (`firstFlow` — the
shortest route's first hop, its flows, and the data they carry *in motion*), the **net**
origin→node boundary crossings (EXIT/ENTER, drillable, the
Boundary Crossings vocabulary — not the per-hop path sum), worst live band,
crown-jewel flag and carried data, plus a radius-level "crosses N trust
boundaries" containment row (or "no modeled flow leaves its boundary"). The
worst-in-radius band counts threats on in-cone flows too (not just components),
matching mode A. An onward-pivot ("set as origin") re-anchors to trace any
reachable node's own radius. The view's wording follows the
[basis rule](./design-principles.md#principle-6--flow-routes-never-attack-paths):
these are *flow routes*; an unreachable crown jewel, or a node outside a blast
radius, is a modeling gap, **never** "safe" or "isolated"; and a route beyond the
hop cap, or a computation the budget stopped, is never "no route". When only the
on-route threats of crown-jewel mode were not computed, the jewels and their hops
are still shown and the threats read "not computed", never "none".

The crown-jewel headline reads "N of M crown jewels reachable …", adding
"· K only via inferred edge" and "· K unreachable (no modeled flow route)" when
either is non-zero; the Posture Summary tile and the export use the same words. A
jewel whose shortest route crosses a component standing in for another model
reads "· passes through a stand-in" (`passesThroughStandIn`). Only the components
strictly between the route's ends count: a jewel that is itself a stand-in, or a
stand-in origin, does not mark it. A blast-radius node that is itself a stand-in
reads "· stands in for another model" (`standIn`). The blast radius's intro says
it follows modeled flows and accepted inferred edges. A hop with more than one flow, on a pick-two route or a
blast-radius first hop, shows "(+N more)"; that mark is focusable and names every
flow of the hop in its title and `aria-label` (`allEdgesLabel`).

**No external entry.** With crown jewels but no external entry-points modeled, the
view, the Posture Summary tile, the Residual Risk ledger and the export each say
"Crown-jewel reachability from external entry: not assessed — no external
entry-points are modeled", then their own call to action: the view invites
picking a node as an assumed-breach origin, the tile to "pick an origin in
Reachability", and the ledger notes that no finding carries the crown-jewel route
mark, so a finding without it may still sit on a route to one.

**Boundary Crossings** renders the crossings from `computeCrossings`, which now
carries **two layers per flow**. The *structural* layer is unchanged: a crossing is
the symmetric difference of the two flow endpoints' ancestor-boundary stacks,
expressed as EXIT/ENTER containment steps — pure nesting, never a trust gradient.
The *policy* layer is the **declared-zone data-flow verdict** from `zoningPolicy.js`
— one zone-pair per flow, judged against the operator's declared zones, domains,
planes, and conduits, and rendered as a separate "declared" policy line with a
verdict word (VIOLATION / WARNING / ADVISORY). A verdict means "the model as drawn
encodes an illegal crossing," never "we verified the flow cannot occur." Verdict
severity is the **primary** worklist rank — a policy violation on an otherwise
signal-free flow surfaces to the top rather than sinking — with carried-data
sensitivity and boundary posture as secondary signals; there is still no single
risk score. A flow enters the worklist if it carries a structural signal **or** a
policy escalation; the rest collapse into one muted "under-modeled" tail (present,
never dropped). Two conduit surfaces sit beside the worklist: **conduit errors**
(a declared conduit that authorizes an illegal crossing — a conduit never
legalizes a violation) and **dead conduits** (a legally-declared conduit with no
matching modeled flow — dead intent, surfaced muted). The pinned minimap is the
spatial home — clicking a crossing highlights its flow's endpoints on the map.

**Residual Risk** is the findings ledger from `aggregateLedger`, grouped by
element and partitioned into open versus dispositioned findings (dispositioned
ones muted with who/when/why, never removed). The score band is presented as a
triage sort-aid, not a risk rating. It honors the in-view facet filters and the
deep-link filters from Posture (band, live, provenance, element type), renders the
technique chips on each finding, and offers the per-finding **FindingActions**
(Affirm / Dispose / Supersede / Issue) that route to the host's real finding-action
services. Below the scored ledger it also renders a compact **zoning advisories**
block from `zoningAdvisories(zoning, modelGraph)` — the per-boundary,
conduit-independent zoning findings (unclassified boundaries, under-protected asset
holders, management plane on an exposed tier, shared-domain cross-tier coupling),
grouped by kind and explicitly un-scored (advisory, never a coverage claim). The
crossing-oriented zoning findings are deliberately left to the per-flow policy in
Boundary Crossings rather than duplicated here.

**Component Profile** is the per-element drill target from
`computeComponentProfile`, reachable for a Component, SecurityBoundary, DataFlow,
or Data node. It synthesises one element's residual risk: ancestor-boundary
context with each boundary's own posture **and its declared effective-zone chip**,
the data it handles as a finding-bearing sub-block, its live-vs-dispositioned
exposures with uncovered ones highlighted, supporting controls as muted context,
1-hop flow neighbours (each itself drillable), and a minimap. For a Data target it
inverts to show the elements that *handle* the data. For a **SecurityBoundary**
target it adds a dedicated **Trust zoning** block — the resolved effective zone and
its source (declared / inherited-from / default), the boundary's declared planes
and domains, and its declared conduits (outbound plus the re-derived inbound
mirror, each drillable) — framed explicitly as declared intent, not an enforced
permission. The zone chips and the block default cleanly to absent on a pre-zoning
snapshot.

### The Reachability engine

Reachability computes with `dt-core`'s **graph-routes engine**
(`@dethernety/dt-core/graph-routes`), the engine the graph tools answer with,
bundled into the frontend and run on the main thread over the snapshot. The
engine's semantics — routes, hops, outcomes, choke points, the counting ceilings —
are documented once, in the graph tools
[query contract](../dethernety-graph-tools/query-contract.md); this section covers
how the report uses them.

The engine is bundled at build time, so a report runs the engine copy it was built
with, while the [graph-tools module](../dethernety-graph-tools/README.md) and the
report's backend read load the platform's dt-core at run time. After a platform
upgrade that changes the engine, a report not rebuilt can give different results from
the module's answers (see the graph tools' [known limits](../dethernety-graph-tools/README.md#known-limits)).

```mermaid
flowchart LR
    MG["snapshot modelGraph"] --> RG["routeGraphOf<br/>(src/route-graph.ts)"]
    RG --> P["engine: project"]
    P --> E["engine queries<br/>reach · routes · choke points"]
    L["snapshot ledger"] --> V
    E --> V["reachability.js<br/>posture · labels · view models"]
    V --> VIEW["ReachabilityView.vue<br/>Posture Summary · export"]
```

**Bounds.**

| Bound | Value | Where |
|---|---|---|
| Hop cap (pick two) | 6 | `DEFAULT_MAX_HOPS` |
| Routes listed (pick two, k) | 25 | `DEFAULT_MAX_ROUTES` |
| Counting ceiling | 2000 routes or 100000 search steps per target | the engine's default |
| Step budget per computation | 5,000,000 steps | `REPORT_STEP_BUDGET` |

**Routes.** A route is a component path. **Parallel flows** between two components
are one hop: a hop lists up to three of its flows and counts the rest, shown as
"a, b, c (+M more)" (`edgesLabel`, `moreEdges`), and its posture and sensitivity
cover every flow of the hop. A hop is **declared** when any modeled flow covers
it, and **inferred** only when inferred edges alone do ([Routes and hops](../dethernety-graph-tools/query-contract.md#routes-and-hops)).
**Pick two** lists the true k shortest routes within the hop cap, ordered by hop
count and then by component ids, never by names, which are not unique. Elsewhere
in the view models, a name used for ordering is compared by code unit (never by
locale) and a tie always falls to the id, so the order is the same on every
machine. `annotateRoute` takes such a component path and builds the
subway strip's view model. A route through a component that stands in for another
model carries `passesThroughStandIn`, and the strip says "passes through a
stand-in". Only the components strictly between the route's ends count; each
node still carries its own `standIn`.

**Outcomes.** `modeBRoutes` returns the engine's outcome for the pair, taken from
the exact shortest distance, never from the listing
([Outcomes](../dethernety-graph-tools/query-contract.md#outcomes)):

| Outcome | The view says |
|---|---|
| `route` | The routes, with "Showing N of M routes." when more exist than are listed, or "N shown; more routes exist." when the count passed its ceiling (`ceilingHit`, `total: null`). When no modeled flow route connects the pair (`reachableOverFlows: false`), "N routes found, only via inferred edges — no modeled flow route connects them.", or, under a capped list, "Only via inferred edges — no modeled flow route connects them." |
| `beyond_max_hops` | "Routes exist; the shortest is N hops, beyond the cap of M." (`shortestHops`); with no modeled flow route, "Routes exist, only via inferred edges (no modeled flow route); the shortest is …" |
| `no_route` | "No modeled flow route connects … — not a segmentation assessment", with the [read-gap note](#the-scope-and-completeness-banner) when the read left something out |
| `not_computed` | "Routes were not computed … this is not "no route"" |

**Choke points.** `chokePoints` takes the engine's dominator-tree result, computed
over every edge and again over modeled flows alone. A modeled-route choke point
(one every modeled route passes) that an inferred edge goes around is returned in
`bypassedChokePoints` with its exact **witness** route — the shortest route that avoids it — annotated like any other
route, and the edges named are the inferred edges on that witness.
`bypassedTotal` counts them all; when it is larger than the list, the view says
"N of M bypassed choke points shown."

**Between, not on.** The elements "between" the origins and a target
(`betweenOf`) are the components the origins reach without passing the target and
that reach the target without passing an origin, with the flows joining them. The
first half is read off the engine's dominator tree from the origins (`dominanceOf`):
a component is between only if the target does not dominate it. So loops back
through the target, or into an origin, are left out. It is still an
over-approximation of "on a simple route", so it is worded "between", never "on".
Crown-jewel reachability uses it for the on-route posture and the Residual Risk
join, and pick two uses it for the inferred edges it names for the pair.

**Modeled route shown when as short.** When a modeled route is as short as the
shortest route over every edge, crown-jewel reachability (and so the minimap's
painted route) and the blast radius take the modeled one. The blast radius marks a
first hop that inferred edges alone cover as inferred (`firstFlow.inferred`), and
its first-hop chip shows the mark, "inferred edge (…)".

**The painted route.** A jewel's `shortestPath` is `{ nodes }` only, the
components of its shortest route. The minimap derives the flows of the one
highlighted jewel's route with `routeFlowIds(modelGraph, nodes)`: every flow of
each hop, parallel ones included, in id order. No jewel carries a model-sized
list of flows.

**Two budgets in crown-jewel reachability.** `modeAReachability` computes in two
parts, each under its own step budget of `REPORT_STEP_BUDGET`:

1. **Outcomes** — which jewels are reachable, their hop counts and shortest
   routes, with crossings along the shortest route.
2. **On-route posture** — the worst live threat and the risk-accepted findings on
   the elements between the origins and each reached jewel, and the
   `routeElementToJewels` join behind the Residual Risk crown-jewel-route marks.
   Its cost is jewels × the part of the model between.

When only the second budget runs out, the result is `computed: true`,
`postureComputed: false`: the outcomes, hops and routes stand, the posture fields
(`worstOnRoute.liveCount`, `riskAccepted`, `staleRiskAccepted`) are `null` —
unknown, never "none" — and the join maps are empty.

**Not computed.** The step budget stops a computation rather than freezing the
page, and a stopped computation claims nothing:

| Computation | When the budget stops it |
|---|---|
| Crown-jewel reachability (`modeAReachability`), outcomes | `computed: false`, counts `null`, every jewel `not_computed`; the view, the Posture Summary tile and the export say it was not computed (not "no route") |
| Crown-jewel reachability, on-route posture | `postureComputed: false`; the view notes "The live findings on the routes to each crown jewel were not computed: … Which jewels are reachable, and how far, is complete; the worst threat and the risk-accepted findings on their routes are unknown, not "none"." and each reached jewel reads "live threats on its routes not computed" |
| Pick-two routes (`modeBRoutes`) | `outcome: 'not_computed'` |
| Choke points (`chokePoints`) | `outcome: 'not_computed'`: not "no choke point" |
| Blast radius (`blastRadius`) | `computed: false`: not "reaches nothing" |

When crown-jewel reachability or its on-route posture was not computed, the
Residual Risk ledger (`FindingsLedger.vue`) notes "Which findings sit on a route
to a crown jewel was not computed: … A finding without the crown-jewel mark may
still sit on one."

The report's warning text reads in the light and the dark theme: across the
views it is a lighter amber (`#e8a838`), readable on dark surfaces. In the
Reachability view the warning banners (not computed, a capped route list) and the
inferred-edge chips take the theme's text colour instead; an amber left border
marks a warning banner, and a dashed violet border an inferred-edge chip
(0.72rem). The exports keep their own colours.

**Cost.** Measured on a model at the read caps (5000 components, 12000 flows
including Hidden Edge flows, 50 crown jewels): reach about 10 ms, pick-two routes
about 25 ms, choke points about 60 ms, the blast radius about 45 ms; the outcomes
of crown-jewel reachability about 30 ms, and with its on-route posture about
0.6 s.
[`reachability-perf.test.js`](../../../modules/dethernety-threat-report/frontend/__tests__/reachability-perf.test.js)
holds each computation within the step budget on such a model, and also with a
ledger and 10000 data nodes, with 250 crown jewels, and with a hub fed by 5000
parallel flows and 4990 crown jewels behind it. **Known limit:** at the read caps
the on-route posture costs about 11 ms per crown jewel when every jewel's routes
span the whole model, so past roughly 100 such jewels it stops (after about
0.8 s) and says so, while reachability, hops and routes are still shown.

### Hidden edges in the report

A **hidden edge** is an inferred attack path an operator accepted, recorded as a
flow whose class is in the category `Hidden Edge`; the snapshot marks it with
`hiddenEdge` on the flow (see
[data-model.md](./data-model.md#hidden-edge-flows-and-set-apart-findings)). Its own
findings, one per path technique, are in the category `Inferred Path`. The
report applies the platform-wide
[hidden-edges analysis contract](../dethernety-hidden-edges/analysis-contract.md):
reachability includes the edge and labels it, the checks that judge the model as
drawn leave it out and count it, and its own findings are set apart from every
total.

**Recognising one.** `isHiddenEdgeFlow(flow)` is true for any truthy `hiddenEdge`:
the facts object (`{ kind, tier, grantedPrivilege }`) or, on an older snapshot,
`true`. A flow with no `hiddenEdge` is an ordinary flow, so a snapshot generated
before the field existed reads every flow as ordinary until it is regenerated.

**The set-apart rule.** `markSetApart(ledger, modelGraph)` marks a finding
`setApart: true` when its `category` is `Inferred Path` **and** its element is a
hidden-edge flow; both facts, never one alone. It is idempotent, and a ledger
with no hidden-edge flow comes back as it was. The shell applies it once; each
engine applies it again over its own inputs, so it stays correct when used on its
own. `isSetApart(finding)` is the test every engine uses to leave a finding out.

| Surface | Hidden-edge flows | Set-apart findings |
|---|---|---|
| **Residual Risk** (`aggregateLedger(ledger, modelGraph)`) | — | In none of the totals or groups; `totals.inferredPathSetApart` counts them, and the header reads "· N inferred-path finding(s) set apart". A crown-jewel cross-reference reached only through an inferred edge reads "\<jewel\> (only via inferred edge)", from `routeElementToJewelsViaInferredOnly` |
| **Posture Summary** (`computePostureSummary`) | Left out of the defense-in-depth line, whose controls are never graded | Out of every band and count; `inferredPathSetApart` and a "· N inferred-path finding(s) set apart" line. The reachability block adds "· N only via inferred edge" |
| **Coverage & Gaps** (`buildCoverageView(coverage, ledger, modelGraph)`) | Left out of structural gaps, defense-in-depth and the mismatch flags: a hidden-edge flow is not an element whose controls are graded | Off the grid: `offGrid.inferredPathSetApart` is the coverage facts' own `meta.inferredPathSetApart` plus any such exposure the live facts still carry, shown as one off-grid line and summary chip |
| **Reachability** (`reachability.js`) | Included as routes and labelled (below) | Never raise on-route posture or the risk-accepted counts (`postureOf` and `riskAcceptedOf` skip them) |
| **Boundary Crossings** (`computeCrossings`) | Never a crossing and never given a policy verdict; `setApartFlows` names them (`{ flowId, flowName, kind }`, by name), `totals.hiddenEdgeFlowsSetApart` counts them, and the view lists them, drillable | Never raise on-flow or crossed-boundary posture |
| **Component Profile** (`computeComponentProfile`) | A 1-hop neighbour reached through one carries `inferred: true` and reads "via \<flow\> · inferred" | Out of the element's totals |

**Labels.** Every reachability result that uses a hidden edge says so, with what
the edge records:

| Text | Built by | Example |
|---|---|---|
| One edge | `inferredEdgeName(edge)` | `inferred edge (high, grants admin)`; `inferred edge` when it records nothing |
| The edges a route, jewel or radius uses | `inferredEdgeText(edges)` | `via inferred edge (high, grants admin)`; several edges list their distinct details, `via inferred edges (high, grants admin; medium, grants user)` |
| A crown jewel's chip, in the view and the export | `jewelInferredText(jewel, postureComputed)` | `only via inferred edge (…)` when no modeled flow route reaches it; with the on-route posture computed, `inferred edge (…) between` (one lies between the origins and the jewel; the shortest route may not use it); without it, `shortest route via inferred edge (…)` |

**Reachability fields.**

- `routeGraphOf` keeps hidden-edge flows with their facts, and the engine marks
  each such edge `inferred`.
- `annotateRoute` (over a component path): each hop carries `inferred` (true only
  when inferred edges alone cover it), `inferredEdge`, `inferredEdges` and
  `inferredLabel`, and each listed flow its own `inferred` and `inferredLabel`, so
  an inferred edge parallel to a modeled flow is still named; the route carries
  `viaInferredEdge`, `inferredEdges` and `inferredLabel`. `modeBRoutes` adds
  `viaInferredEdge` over all routes.
- `modeAReachability`: each jewel carries `viaInferredEdge` (some route between the
  origins and it rides one), `onlyViaInferredEdge` (no modeled flow route reaches
  it at all), `shortestViaInferredEdge` (its shortest route rides one),
  `inferredEdges` and `inferredLabel` (the inferred edges between, on hops that
  inferred edges alone cover: one beside a modeled flow on the same hop is not
  counted, as a hop a modeled flow covers is declared; the choke-point view lists
  the inferred edges between its pair by the same rule). When the
  on-route posture was not computed, `inferredEdges` and `inferredLabel` come from
  the inferred edges on the shortest route instead, so the label never goes blank,
  and `viaInferredEdge` is true when the shortest route rides one or no modeled
  route reaches the jewel. The rollup adds
  `inferredOnlyCount`. Beside `routeElementToJewels`, the in-memory
  `routeElementToJewelsViaInferredOnly` maps each element to the jewels it leads to
  only through an inferred edge. Both maps hold jewel **ids**, so two jewels with
  one name stay apart; the Residual Risk ledger names them.
- `chokePoints`: the choke points are computed over every edge, and again over
  modeled flows alone. A modeled-route choke point that an inferred edge goes around is
  returned in `bypassedChokePoints` (`{ id, name, bypassedBy, witness, text }`, the
  text reading "modeled-route choke point \<name\> is bypassed by inferred edge (…)
  \<flow\>") instead of silently vanishing; `witness` is the exact route that goes
  around it, and `bypassedBy` the inferred edges on that route. `hasDirectFlow` is true for a **modeled** direct
  flow only; a direct inferred edge is `directInferredEdge`. `viaInferredEdge`,
  `inferredEdges` and `inferredLabel` describe the inferred edges
  [between](#the-reachability-engine) the two, so an edge on a loop back through
  the target or into the origin is not named. The view then reads "Every route (incl. inferred edges) passes
  through" instead of "Every modeled route passes through".
- `blastRadius`: each node carries `viaInferredEdge` (in the radius only through an
  inferred edge; the view reads "only via inferred edge (…)"),
  `shortestViaInferredEdge` (its shortest route rides an inferred edge, though a
  longer modeled route reaches it too; the view reads "shortest route via inferred
  edge (…)"), `firstFlow.inferred` (the first hop is inferred; the first-hop chip
  reads "inferred edge (…)") and the `inferredLabel` of the edges its shortest route
  rides; the
  radius carries `viaInferredEdge`, `inferredEdges`, `inferredLabel` and
  `inferredOnlyCount`.

The Reachability view's caveat says so too: these flow routes do not model
credential reuse or token theft, **except as an inferred edge an operator
accepted**, which every route using one names.

**In the exports.** See [What every format shares](#what-every-format-shares).

---

## 4. Navigation model

The report is one component, so navigation is module-local state, not URL state.
[`reportNavigation.js`](../../../modules/dethernety-threat-report/frontend/lib/reportNavigation.js)
holds the navigation as **pure reducers** — `(state, args) → newState`, no Vue,
no side effects, unit-tested. The shell keeps the state in a `reactive()` cell and
applies each reducer's result back onto it. This is the same pure-logic /
reactive-holder split as the lifecycle derivation.

The state has three fields:

- `activeView` — which of the segmented-control `VIEWS` is showing.
- `drill` — the Component Profile target overlaid on the active view, or `null`.
- `filters` — the active filter chips.

### Views versus the drill overlay

A segmented-control click (`setView`) is treated as a fresh, unfiltered view: it
clears both the drill and any filters, so a manual tab switch never silently
carries a prior view's filter chip. The Component Profile is *not* a sixth view —
it is a drill **target** rendered as a dialog overlay (`v-dialog`) on top of the
active view. Because it overlays rather than replaces, the view underneath stays
mounted and keeps its scroll position, expanded rows, and reachability
selections; closing the dialog (via the ✕, Esc, or scrim-click, all routed
through `popDrill`) returns the analyst to exactly where they were. A drill from
inside a drill (a neighbour link in one profile to another) preserves the
*original* return view, so closing always lands back on the list view rather than
an intermediate profile.

### The filter-chip model

Filters are a single uniform model shared by the deep-links, the in-view facet
bar, and the removable breadcrumb chips:

- **single-select per key** — applying a new value for an existing key replaces it.
- **toggle** — clicking the same key+value again removes it.
- **AND-combined across keys** — different keys accumulate.
- **deep-link** — a Posture stat can jump straight to a view *with* a filter
  applied (`gotoFilteredView`), e.g. a high-band tile opens Residual Risk filtered
  to high.

The shell derives the Residual Risk view's `filter` prop from the active chips
(band, live, provenance, element type).

```mermaid
stateDiagram-v2
  [*] --> Posture
  Posture --> Coverage: setView
  Posture --> Reachability: setView
  Posture --> Boundary: setView
  Posture --> Residual: setView / gotoFilteredView (with chip)
  Coverage --> Posture: setView
  Residual --> Posture: setView

  state "Component Profile (overlay)" as Profile
  Residual --> Profile: drillTo
  Coverage --> Profile: drillTo
  Boundary --> Profile: drillTo
  Reachability --> Profile: drillTo
  Profile --> Profile: drillTo (neighbour, keeps original fromView)
  Profile --> Residual: popDrill (returns to fromView, filters intact)
```

---

## 5. Shared UI building blocks

### The model minimap

[`ModelMinimap.vue`](../../../modules/dethernety-threat-report/frontend/components/ModelMinimap.vue)
is a faithful, read-only SVG rendering of the threat model that uses the model's
*real* canvas coordinates (parent-relative positions walked through the boundary
nesting chain) — a small copy of the hand-laid diagram, not an auto-layout. It
draws DFD-typed node shapes, flow edges, and boundary rectangles, and highlights
nodes via `highlightIds` and specific edges via `highlightEdgeIds` (a precise
flow-id list, so a chord between two highlighted nodes that is not on the route
stays un-highlighted). It is presentational by default (selection driven by the
parent) and *optionally* interactive: with `selectable` set it emits
`pick(componentId)` on a node click and renders `pendingIds` nodes with a dashed
stroke for the pick-two first-click state. Boundary Crossings uses it pinned and
non-interactive; Reachability uses both the sidebar and an expanded interactive
variant.

The walk up the nesting chain stops at a loop in the parent links and treats the
boundary as top-level, instead of overflowing. Since 2.6.0 the model read places
every boundary under a parent one level up, so the links form a forest; a loop is
possible only in a snapshot generated before that.

### The shared ATT&CK technique dialog and chips

[`TechniqueChips.vue`](../../../modules/dethernety-threat-report/frontend/components/TechniqueChips.vue)
renders one small monospace chip per technique resolved for an exposure (from
`buildExposureTechniqueIndex`) and emits `show(technique)`; it renders nothing
when there are no techniques. A chip is deliberately an **identity plus a
launcher** — it is *not* tinted by coverage tier, because coverage encoding lives
only in the Coverage & Gaps matrix and a chip must never double as a coverage
claim.
[`TechniqueInfoDialog.vue`](../../../modules/dethernety-threat-report/frontend/components/TechniqueInfoDialog.vue)
is the one shared dialog the chips launch — it resolves an opaque attack id to the
ATT&CK name, tactics, and cleaned description, and is reused by the coverage
matrix, the Component Profile, and the Residual Risk ledger so the affordance is
identical everywhere. It is a Vuetify `v-dialog` so it stacks correctly above the
Component Profile dialog.

### The shared exposure detail dialog

A residual-risk row shows only an exposure's name, score band, and ATT&CK chips.
[`ExposureDetailDialog.vue`](../../../modules/dethernety-threat-report/frontend/components/ExposureDetailDialog.vue)
opens its **full** detail when a finding name is clicked: description,
type/category, suggested mitigations, detection methods, references, tags, the
element it sits on (with a drill-through), resolved ATT&CK techniques (its own
nested `TechniqueChips` → `TechniqueInfoDialog`, stacked one higher again),
provenance, and the disposition history. It is **read-only** — disposition
*actions* stay on the [per-finding action grid](#the-per-finding-action-grid);
this surfaces the frozen-snapshot detail only. Like the technique dialog it is one
shared component, launched from both the Residual Risk ledger and the Component
Profile (live and dispositioned rows); the Reachability strip reaches it via
drill-to-profile.

The view-model is built by the pure, unit-tested
[`exposureDetail.js`](../../../modules/dethernety-threat-report/frontend/lib/exposureDetail.js)
(`buildExposureDetail`), keeping the `.vue` a thin presentational shell. The same
`cleanProse` helper there strips citation/markdown/tag noise (a fixpoint tag-strip
as defense-in-depth on top of mustache escaping). Honesty: suggested mitigations
are framed as class-authored suggestions for the exposure **type** — never controls
applied to this element and never a coverage claim. The detail fields are
snapshot-baked (see [data-model.md](./data-model.md)), so an exposure detail is
frozen point-in-time with the report and travels into the export; a snapshot taken
before the fields existed degrades gracefully to empty sections.

**Findings about held data.** A finding the platform marks `heldData` names the data
items it is about. The short line (`aboutText`, from `heldItems.js`) shows, muted,
under the finding's name in the Residual Risk ledger and the Component Profile (own
findings, live and dispositioned rows), and beside the name in the Posture Summary's
top residual risks (`findingAbout`). The detail dialog lists every item, "About data
this element holds: A, B, C" (`buildExposureDetail(...).about`).

### The per-finding action grid

[`FindingActions.vue`](../../../modules/dethernety-threat-report/frontend/components/FindingActions.vue)
is the lifecycle-aware action surface rendered on each finding in the Residual Risk
ledger and the Component Profile — **Affirm · Dispose · Supersede · Issue** (replacing
the old single **"Review →" / "Edit →"** button). It is presentational: each action
emits an intent the shell routes to the host's finding-action services
(`affirmFinding`, `openDispositionDialog`, `supersedeFinding`,
`openFindingIssueSelector`) — the module owns no write path. **Issue** opens the
platform's issue dialog, which links the finding and tells the outcome itself. The action set adapts to
the derived lifecycle from `aggregateLedger` (a **confirmed** finding offers an Undo of
its affirm; a **pending** one offers a one-click Affirm), and Affirm is rendered with an
info accent, never green. `actionsFor` offers no **Customize** (supersede) on a finding
with `heldData === true`, pending or confirmed: the platform refuses to supersede a
finding about held data, and its own Exposures view does not offer it either. Affirm,
Dispose, Add note and Issue stay.

### Sensitivity and score-band encoding

Two ordinal scales are shared through the libraries. Data sensitivity
(`PUBLIC < INTERNAL < CONFIDENTIAL < RESTRICTED`) is ranked in `boundaryCrossings`,
with a null/absent level rendered as *unknown* — never silently treated as low; an
unclassified flow in motion is a flagged modeling gap. The exposure score band
(`critical / high / medium / low / unknown`, derived from the platform's 0–10
score in `aggregateLedger`) is a presentation sort/group aid only, never a risk
verdict, and again a null score lands in *unknown*, never *low*.

---

## 6. State and lifecycle

### A module-scoped reactive singleton

[`useThreatReportState.js`](../../../modules/dethernety-threat-report/frontend/composables/useThreatReportState.js)
holds the lifecycle state — `generating` and `liveFingerprint` — as module-level
refs, **not** a Pinia store. The host does not expose its Pinia instance to module
bundles, and a module-local Pinia would be a separate, unsynced instance, so a
plain shared cell is the correct tool. Exactly one report renders at a time (the
analysis-results page), and the shell resets this state on mount and releases it
on unmount, so the singleton is safe and self-healing across mounts.

### `deriveLifecycle`

The same file exports `deriveLifecycle`, a pure function that is the single source
of truth for which state the report is in:

- **generating** — a run is in flight (overrides everything else).
- **never** — `generated` is false; show the Generate CTA.
- **stale** — a snapshot exists but the live fingerprint no longer matches the
  stored one; the model changed since generation, so offer Recreate.
- **fresh** — a snapshot exists and still matches.

A `null` live fingerprint (not yet fetched, or the fetch failed) is treated as
*assume fresh* — the report never cries stale on missing evidence.

### The live-fingerprint staleness comparison

[`useThreatReportData.js`](../../../modules/dethernety-threat-report/frontend/composables/useThreatReportData.js)
is the data seam that backs staleness. `fetchLiveFingerprint` queries the model's
current structural fingerprint through `dtUtils.performQuery` (network-only),
wrapped in `dtUtils.withCancellableLatest` keyed by model so a fast Recreate's
older in-flight call is superseded rather than racing the newer one; a superseded
or failed call resolves to `null`. The shell compares this live fingerprint
against the fingerprint baked into the snapshot, and `deriveLifecycle` turns a
mismatch into `stale`.

The Generate/Recreate flow is single-flight, gated synchronously on `generating`
before any `await`. After `runAnalysis` resolves, the shell emits
`update:content`; the host re-fetches the document and the new snapshot's
`generatedAt` changing is the signal that it landed. A watcher on `generatedAt`
then refreshes the live fingerprint **before** releasing the gate — keeping stored
and live in lockstep so the post-generate window never derives a false state — and
refreshes coverage. A bounded fallback timer releases the gate if the host's
fire-and-forget re-fetch never produces a fresh document, so the gate can never
stick. Disposing a finding goes through the host dialog and, on success,
re-checks the live fingerprint — the model has changed, so the report reads
*stale* and prompts a Recreate to fold the disposition into a fresh snapshot.

> The coverage facts (`fetchGradedCoverage`) flow through the same seam and the
> same cancel/dedup discipline, but they are **live graph facts, independent of
> the snapshot**. Any drift between live coverage and the snapshot ledger is owned
> by the staleness banner, not papered over in the matrix.

---

## 7. Export

[`exportReport.js`](../../../modules/dethernety-threat-report/frontend/lib/exportReport.js)
produces two artifacts from the current snapshot: JSON and printable HTML. The
HTML export has two forms, picked when the user exports. The builders are
unit-tested: `buildJsonExport` and `buildHtmlExport` are pure (string in, string
out), and `buildKitReport` is pure except for the kit it is handed.

### JSON

A structured serialization of the snapshot for downstream tooling. In its
coverage section, `tactics` (top level, and on each technique) are ATT&CK tactic
objects `{ id, name, order }` in matrix order, the same shape the coverage facts
carry (see [`Tactic`](../dethernety-coverage-tools/coverage-facts.md#tactic)).
Since 2.3.0 the snapshot carries the model's name (`modelName`, see
[`SnapshotDoc`](./data-model.md#snapshotdoc)), so the JSON export does too. Since
2.6.0 it has a top-level `completenessFlags` array beside `snapshot`: the
model-wide flags of `computeCompletenessFlags` (`{ key, label, severity }`, the
read-gap flags among them), so a reader learns them before any count. It carries
none of the analysis's report details.

### HTML: two paths

`exportHtml` checks for the host's report kit at
`window.__HOST_DEPENDENCIES__.reporting`. The kit's members and the rules for a
module's report are in
[Module Interface → Report kit](../modules/DT_MODULE_INTERFACE.md#report-kit) and
[Dynamic Module System → Report Kit](../frontend/LLD/MODULE_SYSTEM.md#report-kit);
this section covers only how the Threat Report uses it.

```mermaid
flowchart TD
    A[User exports HTML] --> B{"reporting kit present<br/>and version >= 1?"}
    B -- no --> S["buildHtmlExport + downloadBlob<br/>(standalone document)"]
    B -- yes --> R["kit.brand() + kit.reportDetails.get(analysisId)<br/>(a failed read gives none)"]
    R --> K["buildKitReport → kit.buildReport"]
    K --> D[kit.download]
```

| Path | When | What the file has |
|---|---|---|
| Report kit | The host provides the kit at version 1 or later | The installation's brand, the analysis's report details, the model diagram, and the module's name and version |
| Standalone | No kit, or a kit below version 1 (an older host) | The standalone document, unchanged |

Both paths save `threat-report-<generatedAt>.html`.

### Through the report kit

At the click, `exportHtml` takes the export time and reads two things in
parallel: the installation's brand (`kit.brand()`) and the analysis's report
details (`kit.reportDetails.get(analysisId)`). A read that fails gives no brand or
no report details, and the export goes ahead. `buildKitReport` then hands
`kit.buildReport` the report:

- **Sections, in order:** Summary, Model, MITRE Coverage & Gaps, Crown-Jewel
  Reachability, Boundary Crossings, Who runs it, and the Residual-Risk Ledger,
  which starts on a new page. Each section other than Model has the same content
  as in the standalone form, and is left out when its inputs are absent, as there.
- **Cover and footer facts:** the model's name from the snapshot, the model id,
  the client name from the report details, the module's name and version (from
  [`moduleInfo.js`](../../../modules/dethernety-threat-report/frontend/lib/moduleInfo.js)),
  the generation time and fingerprint, the export time, who exported (from
  `kit.currentUser()`), and whether the report is stale (the shell passes the
  lifecycle's stale state). A fact the module does not have is left out: a
  snapshot from before 2.3.0, or of a model without a name, has no model name,
  and the model id identifies the model instead. The provenance note goes on the cover.
- **Report details:** since 2.4.0, `buildKitReport` also passes the report
  details as the kit read them (`meta.reportDetails`). The kit's frame prints the
  project and the author on the cover and in the closing block, where an author
  replaces **Exported by**, and the custom fields in a Report details block on the
  cover (see
  [Dynamic Module System → Rules for a module's report](../frontend/LLD/MODULE_SYSTEM.md#rules-for-a-modules-report)).
  A host whose kit predates `meta.reportDetails` ignores it; the client still goes
  in as `clientName`, so such a kit still prints it.
- **Outlined severity bands:** the band chips are outlined (`band-o`) rather than
  filled, so a band still reads when the page is printed without background
  graphics. The standalone form keeps filled chips.
- **Scoped CSS:** `kitCss()` scopes every rule the sections share under
  `.threat-report-report`, the wrapper the kit puts around the sections, so no
  rule can restyle the kit's cover or footer. The standalone form's page rules
  (body, title, footer) are not passed to the kit.
- **Tables with separate borders:** in the kit form, each table line is drawn
  once, inside its own cell. Collapsed borders straddle the table's edge, which
  print clips, and WebKit draws some shared lines twice as heavy.
- **Summary boxes stay whole:** a summary box is short, so it is never split
  across a page break. For the kit's own print rules, see
  [Dynamic Module System → Printing](../frontend/LLD/MODULE_SYSTEM.md#printing).

### The model diagram

The Model section comes from `kit.renderModelDiagram`, drawn from the model graph
frozen in the snapshot (`modelGraph`), never from the live model. Its caption
reads "Layout as of `<generatedAt>`", the time printed in UTC in the kit's own
format (`formatUtc`), for example "Layout as of 15 Nov 2026, 10:00 UTC". Crown
jewels are marked. A model taller than a printed page prints as several figures,
with the caption under the last (see
[Dynamic Module System → The model diagram](../frontend/LLD/MODULE_SYSTEM.md#the-model-diagram)). A snapshot
without a model graph shows "Recreate the report to include the model diagram."
in its place. When the kit draws nothing, the section is left out.

### The report details

The report details (the client, the author, the project and the custom fields)
come only from the analysis, read through the kit at export, and reach only the
kit's frame. None of them goes into the module's own sections. The module never
writes them into the snapshot, and `getDocument` never returns them: agents read
that payload (see
[Module Interface → Report kit](../modules/DT_MODULE_INTERFACE.md#report-kit)).
The JSON export carries none of them either. An end-to-end test that runs against a
database in CI
([`report-details-privacy.e2e.spec.ts`](../../../modules/dethernety-threat-report/test/report-details-privacy.e2e.spec.ts))
sets a client, an author, a project and a custom field on an analysis, generates
the report, and checks that none of them is in the stored snapshot or the
`getDocument` payload, while the model name is in both. It also checks that renaming the model leaves the fingerprint, and so
the report's freshness, unchanged.

### The standalone form

Without the kit, the export is a fully self-contained document: inline `<style>`,
hard-coded hex colors (a standalone file cannot resolve the host theme tokens),
and no external assets. `downloadBlob` saves it. It opens anywhere and prints to
PDF via the browser's Print dialog.

### What every format shares

Every format builds its coverage section from the same `buildCoverageView`
honesty layer, its reachability from the same `modeAReachability` engine, and its
**Boundary Crossings** section from the same `computeCrossings` engine — the
declared-zone data-flow policy — as the live views (each section is omitted when
its inputs are absent: coverage when the coverage module is not deployed,
boundary crossings when the model has no boundaries or flows). The
boundary-crossings payload carries the per-flow declared-zone verdicts
(violation / warning / advisory, allowed staying silent), the conduit-error and
dead-conduit surfaces, and the same honesty caveat the view shows — a verdict is
declared intent as drawn, never verified enforcement. Every format applies the
[hidden-edge rules](#hidden-edges-in-the-report) as the live views do.

Every format also carries the model-wide **completeness flags** the banner shows
(since 2.6.0): the JSON export as `completenessFlags`, both HTML forms printed
before the summary counts. In the HTML a `warning` flag carries "⚠"; an `info`
flag is printed muted, without it (class `flag-info`).

Since 2.7.0 both HTML forms print a held finding's short line under its name
(`<div class="about">about …</div>`), and the JSON export carries `heldData` and
`about` as stored, since it is the raw snapshot.

The reachability section's headline in the HTML adds "· K only via inferred edge"
and "· K unreachable (no modeled flow route)", as the view does. With no external
entry modeled it reads "Crown-jewel reachability from external entry: not
assessed — no external entry-points are modeled." When the read left something out, the JSON carries the
[read-gap note](#the-scope-and-completeness-banner) as `reachability.readGapNote`
and the HTML prints it under the headline. Each reachable jewel's row in the HTML
reads "reachable", then its inferred-edge text and "· passes through a stand-in"
when they apply; each `flowRoutes` row in the JSON carries `inferredEdgeText` (the
words the view shows, from `jewelInferredText`, or `null`) and
`passesThroughStandIn`.

When the step budget stopped crown-jewel reachability, the reachability section
says so instead of listing jewels — in the JSON as `computed: false` with a
note — and never reads as "no route". When only the on-route posture was not
computed, the jewels are listed: the JSON carries
`reachability.postureComputed: false` and a `postureNote`, and each reachable
row that is not an origin carries `'not_computed'` (never `null`) in
`worstOnRoute`, `riskAcceptedOnRoute` and `staleRiskAcceptedOnRoute`; the HTML
prints the note and "not computed" in the *Worst on route* and *Risk-accepted on route*
cells of each reachable jewel. A jewel that is itself an origin has no route, so
its two cells read "—"; each `flowRoutes` row carries `isOrigin` to say so. A
computed export carries `postureComputed: true` and no note.

The hidden-edge lines:

| Format | Hidden-edge lines |
|---|---|
| JSON | `provenance.totals.inferredPathSetApart`; the coverage view's `offGrid.inferredPathSetApart`; in `reachability`, `inferredOnlyCount` and, per jewel, `viaInferredEdge`, `onlyViaInferredEdge`, `inferredEdgeLabel`, `inferredEdgeText` and `inferredEdges`; in `boundaryCrossings`, `setApartFlows` and `totals.hiddenEdgeFlowsSetApart` (or `hiddenEdgeFlowsSetApart` beside the no-crossings note) |
| HTML (both forms) | "N inferred-path finding(s) set apart" under the summary; "N inferred-path exposure(s) set apart" among the coverage off-grid lines; a reachable jewel reads "reachable · only via inferred edge (…)", "reachable · inferred edge (…) between" or "reachable · shortest route via inferred edge (…)", the words the view shows; Boundary Crossings names "N hidden-edge flow(s) set apart: \<flow\> (\<kind\>), …" |

The reachability caveat in every format adds that an inferred edge an operator
accepted is the one exception to "does not model credential reuse or token
theft". Every format also states
plainly what the artifact is: a point-in-time snapshot of the *modeled* posture —
not a live or deployed-state scan — with findings deliberately not rolled into a
single risk score and no coverage percentage implied. The JSON carries this in
its `provenance` block, the standalone HTML in its footer, and the kit's report
as a note on its cover.

### When an export fails

If the HTML export fails, the report shows "The report could not be exported.
Try again." A failed brand or report-details read is not a failure: the export
goes ahead without it.

---

## Related documentation

- [`./architecture.md`](./architecture.md) — system overview and the snapshot lifecycle.
- [`./backend.md`](./backend.md) — snapshot generation and persistence.
- [`./data-model.md`](./data-model.md) — the snapshot document and coverage payload field shapes.
- [`./design-principles.md`](./design-principles.md) — the honesty and encoding contracts these components enforce.
- [Graph tools query contract](../dethernety-graph-tools/query-contract.md) — the graph-routes engine's routes, outcomes, choke points and ceilings.
- [`./README.md`](./README.md) — the Threat Report documentation index.
