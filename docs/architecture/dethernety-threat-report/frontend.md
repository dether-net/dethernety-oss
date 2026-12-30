# Threat Report — Frontend Architecture

The Threat Report frontend is one Vue 3 application, bundled by Vite into one
file and registered into the host UI (`dt-ui`) as a runtime-loaded module
component. It renders the **stored report** (the snapshot the backend made at
generate time) in five tabs: **Start here**, **Exposures**, **Routes**,
**Zone rules** and **Techniques**. A window over the tabs shows one element. The
report is one mounted component; there is no router.

Everything about the model comes from the stored report. Two things are read
live, through the host: the **graded coverage facts** and **ATT&CK's own notes**
on the techniques. A third live read, the structural fingerprint, only tells
whether the model changed since.

**What this document covers:** how the bundle meets the host; the layers; how
data flows through the shell; state and navigation; each tab, the element window
and the map; the routes engine; hidden edges; decisions; the two exports; and
where each honesty rule lives.

For the system-level story see [`./architecture.md`](./architecture.md); for how
the snapshot is made see [`./backend.md`](./backend.md); for field shapes see
[`./data-model.md`](./data-model.md); for the reasons behind the honesty rules
see [`./design-principles.md`](./design-principles.md).

---

## Bundle and host integration

### One Vite bundle on the host's Vue

[`vite.config.mjs`](../../../modules/dethernety-threat-report/frontend/vite.config.mjs)
builds one ES library file, `bundle.js`, from `index.js`. The component CSS is
injected by the JavaScript, so the host loads no stylesheet.

The bundle carries no Vue. The config aliases `vue` to
[`externals/vue-shim.js`](../../../modules/dethernety-threat-report/frontend/externals/vue-shim.js),
which re-exports the host's runtime from
`window.__HOST_DEPENDENCIES__.__VUE__`. The components therefore live in the
host's component tree and share its reactivity. Without the host runtime, the
shim throws at load.

### Registration and the manifest

[`index.js`](../../../modules/dethernety-threat-report/frontend/index.js)
registers
[`ThreatReportShell.vue`](../../../modules/dethernety-threat-report/frontend/components/ThreatReportShell.vue)
under the key `threat_report_dashboard`. The key is a contract. It must be the
same in the document `getDocument` returns, in the `register()` call and in the
`components` of
[`frontend-manifest.json`](../../../modules/dethernety-threat-report/frontend/frontend-manifest.json):

```json
{
  "manifestVersion": 1,
  "components": ["threat_report_dashboard"],
  "hostApi": { "min": 2, "max": 2 }
}
```

The host loads the bundle only through this file, when a Threat Report analysis
is opened. `hostApi` `2`–`2` names the host the report is built for, Vuetify 4
included; another host version refuses the bundle. The loading flow and its
failure handling are in
[Dynamic Module System](../frontend/LLD/MODULE_SYSTEM.md#module-loading-flow).
[`frontendManifest.test.js`](../../../modules/dethernety-threat-report/frontend/__tests__/frontendManifest.test.js)
runs the real `install()` and fails unless it registers exactly the manifest's
keys.

```mermaid
graph LR
  Page["analysis-results page"] -->|"ensure threat_report_dashboard"| Loader["ModuleLoader"]
  Loader -->|getFrontendModuleManifest| Api["dt-ws"]
  Loader -->|"GET /module-bundles/…/bundle.js"| Api
  Loader -->|"install(hostDependencies)"| Entry["index.js"]
  Entry -->|register threat_report_dashboard| Reg["scoped componentRegistry"]
  Page -->|"registry lookup"| Shell["ThreatReportShell.vue"]
  Shell -->|"useHostContext()"| Ctx["host stores, utils, services, router"]
  Shell -->|imports vue| Shim["externals/vue-shim.js"]
  Shim -->|"__HOST_DEPENDENCIES__.__VUE__"| Host["dt-ui host"]
```

### The bundle checks

- **No GraphQL client.** The host owns the one client. The `no-apollo-client`
  plugin in `vite.config.mjs` fails the build on any `@apollo/` import.
- **The routes engine is in.**
  [`check-bundle.mjs`](../../../modules/dethernety-threat-report/frontend/check-bundle.mjs)
  fails the build when the bundle lacks `dt-core`'s graph-routes engine.

### What the report takes from the host

The shell calls `window.__HOST_DEPENDENCIES__.useHostContext()` once, in
`setup()`.

| From the host | Used for | Without it |
|---|---|---|
| `stores.analysisStore` | Making the report (`runAnalysis`) | **Generate** and **Recreate** say that the report cannot be made here |
| `utils.dtUtils` | Every GraphQL read; the module has no client and no `fetch` of its own | No live read: the freshness is not stated, and **Techniques** says that the techniques could not be read |
| `services` (disposition dialog, affirm, clear, supersede, delete, issue and risk dialogs) | [Decisions](#decisions) | Without `openDispositionDialog`, the exposure details offer no action; without the issue or the risk dialog, its button does not show |
| `router`, `route` | Opening an element in the editor, and the way back | No "Open in editor" link |
| `reporting`, the report kit (`window.__HOST_DEPENDENCIES__.reporting`) | The [printed report](#the-printed-report) | The export fails and says so |

---

## The layers

The report separates **what is worked out** from **what is said** and **what is
shown**.

| Layer | Where | Rule |
|---|---|---|
| **Logic** | `lib/*.js` | Plain functions over the stored report: no Vue, no network. The DOM is touched only to save an export file. Every rule about counting, ordering and what may be claimed is here, and is unit-tested in `__tests__/` |
| **Words** | [`lib/strings.js`](../../../modules/dethernety-threat-report/frontend/lib/strings.js), [`lib/reportWords.js`](../../../modules/dethernety-threat-report/frontend/lib/reportWords.js) | `strings.js` holds the texts of the header, the tabs, the element window and the printed report. `reportWords.js` picks the sentence that fits, for the tabs and the printed report alike, so the two cannot drift apart |
| **Components** | `components/*.vue` | They render view models and emit intents. They hold only what is about the screen: scrolling, what is unfolded, what the pointer is over |
| **Data access** | [`composables/useThreatReportData.js`](../../../modules/dethernety-threat-report/frontend/composables/useThreatReportData.js), [`graphql/queries.js`](../../../modules/dethernety-threat-report/frontend/graphql/queries.js) | The one place that reads anything live |
| **Shared styles** | `styles/*.css` | Included as scoped styles: `filterBar.css` (the row of search and filters), `listDetails.css` (a table with the details beside it), `window.css` (a window's frame) |

A few words live beside the rule they belong to: the disposition labels in
`aggregateLedger.js`, and the who-runs-it texts in `whoRunsIt.js`.

### The engines

These work out facts from the stored report. The tabs, the element window and
both exports share them, so one exposure or one route reads the same everywhere.

| Library | What it owns |
|---|---|
| [`aggregateLedger.js`](../../../modules/dethernety-threat-report/frontend/lib/aggregateLedger.js) | What is **live** (`isLiveKind`: no disposition, or `AFFIRMED`), the lifecycle (`pending`, `confirmed`, `disposed`), the score bands, who raised it, the open and set-aside parts, and the [set-apart rule](#hidden-edges-in-the-report) |
| [`boundaryCrossings.js`](../../../modules/dethernety-threat-report/frontend/lib/boundaryCrossings.js) | Which boundaries a flow leaves and enters (`computeCrossings`), from nesting alone; the posture of an element (`postureOf`); the sensitivity order |
| [`zoningPolicy.js`](../../../modules/dethernety-threat-report/frontend/lib/zoningPolicy.js) | The verdict on each crossing flow over the declared zones (`evaluateDataFlowPolicy`), the approved channels, and the notes on zone settings (`zoneNotes`) |
| [`reachability.js`](../../../modules/dethernety-threat-report/frontend/lib/reachability.js) | Everything about routes, over `dt-core`'s engine. See [The routes engine](#the-routes-engine) |
| [`route-graph.ts`](../../../modules/dethernety-threat-report/src/route-graph.ts) (in `src/`) | The stored model graph as the engine's input, and its read gaps. The backend tests import it too. It reads an older snapshot [with the same rules where it can](./data-model.md#snapshots-from-before-260) |
| [`coverageMatrix.js`](../../../modules/dethernety-threat-report/frontend/lib/coverageMatrix.js) | Whether the coverage facts can be read at all, the techniques of each exposure, the controls that match none of their element's techniques, and the coverage block of the data export. It draws no matrix |
| [`componentProfile.js`](../../../modules/dethernety-threat-report/frontend/lib/componentProfile.js) | All the report knows about one element, and where it is on the map |
| [`completenessFlags.js`](../../../modules/dethernety-threat-report/frontend/lib/completenessFlags.js) | [What the report could not see](#what-the-report-could-not-see) |
| [`findingActions.js`](../../../modules/dethernety-threat-report/frontend/lib/findingActions.js) | Which decisions fit an exposure's state |
| [`whoRunsIt.js`](../../../modules/dethernety-threat-report/frontend/lib/whoRunsIt.js), [`heldItems.js`](../../../modules/dethernety-threat-report/frontend/lib/heldItems.js), [`exposureDetail.js`](../../../modules/dethernety-threat-report/frontend/lib/exposureDetail.js), [`mitreText.js`](../../../modules/dethernety-threat-report/frontend/lib/mitreText.js) | Who runs an element; the data items an exposure is about; one exposure's details; MITRE's texts as plain text and the link to a technique's page |

### The tabs' own logic

Each tab has one file that turns the engines' results into its rows and groups:
[`startHere.js`](../../../modules/dethernety-threat-report/frontend/lib/startHere.js),
[`exposures.js`](../../../modules/dethernety-threat-report/frontend/lib/exposures.js),
[`routes.js`](../../../modules/dethernety-threat-report/frontend/lib/routes.js),
[`zoneRules.js`](../../../modules/dethernety-threat-report/frontend/lib/zoneRules.js)
and
[`techniques.js`](../../../modules/dethernety-threat-report/frontend/lib/techniques.js).
[`modelLayout.js`](../../../modules/dethernety-threat-report/frontend/lib/modelLayout.js)
places the elements for the map.

---

## Data flow through the shell

`ThreatReportShell.vue` is mounted with `analysisId`, `content` (the
`getDocument` payload) and `scopeId` (the model id). It owns when a report is
made, what the tabs read, which tab is shown and what each tab was left with.

```mermaid
flowchart TD
    DOC["content.threat_report_dashboard<br/>the stored report, without Vue's proxies"] --> RR["readReport<br/>each element once, set-apart findings marked"]
    ED["decisions made here since"] --> RR
    RR --> SNAP["snapshot"]

    SNAP --> CR["computeCrossings"]
    SNAP --> RE["outsideReach"]
    SNAP --> FL["computeCompletenessFlags"]
    RE --> FL
    COV["gradedCoverage<br/>(live)"] --> TI["buildExposureTechniqueIndex<br/>buildCoverageView"]
    NOTES["mitreAttackTechniques<br/>(live)"] --> TECH
    COV --> TECH

    FL --> HEAD["ReportHeader"]
    SNAP --> TABS
    CR --> TABS["Start here · Exposures · Zone rules · element window"]
    RE --> TABS
    TI --> TABS
    SNAP --> TECH["Techniques"]
    SNAP --> ROUTES["Routes<br/>(works out its own)"]
```

The `snapshot` value gives every absent part a default (empty lists, an empty
zoning block, no operation block), so the libraries never see `undefined`.
Duplicate ledger elements are dropped once, before anything is counted.

The **Routes** tab works out its own answers, because its question changes with
what a person chooses.

### The live reads

| Read | When | Rules |
|---|---|---|
| `threatReportFingerprint` | On mount, for another model, when a run has finished, after **Customize** | A failed read gives `null`; nothing is then claimed about freshness |
| `gradedCoverage` | On mount, for another model, when a run has finished, on **Try again** | Its state is one of the five below |
| `mitreAttackTechniques`, by the technique ids of the facts | After each coverage read | From the platform's own MITRE data, cache first. `null` when it could not be read, which the tab says, rather than showing a technique as if ATT&CK listed nothing |

The first two go through `dtUtils.withCancellableLatest`, keyed by model, so only
the latest answer counts.

`fetchGradedCoverage` tells why there are no facts. The shell adds two states of
its own:

| State | Meaning | The **Techniques** tab |
|---|---|---|
| `loading` | A read is under way and there are no facts yet | Says that it is reading |
| `ready` | The facts are there | Shows them |
| `absent` | The server's schema does not hold the field (`GRAPHQL_VALIDATION_FAILED`): the coverage module is not installed | Names the missing module |
| `incompatible` | The facts come from a coverage module before version 2, which gives tactics as bare names | Says which version it needs |
| `failed` | The read or its answer failed | Offers **Try again** |

Only this tab, and the technique names in **Exposures**, need the facts. The
facts describe the live model, so they can be ahead of the stored report.
**Techniques** counts an exposure the report does not know as "added since the
report was made" and lists it nowhere.

---

## State and lifecycle

### Making a report

`deriveLifecycle` in
[`useThreatReportState.js`](../../../modules/dethernety-threat-report/frontend/composables/useThreatReportState.js)
is the one place that names the state:

| State | When |
|---|---|
| `generating` | A run is under way; this overrides the others |
| `never` | There is no report yet |
| `stale` | The live fingerprint differs from the stored one |
| `fresh` | They are equal, or the live one is not known |

"Not known" counts as fresh so that the report never cries stale without
evidence, but the header writes "Up to date" only when the live fingerprint was
really read.

`generating`, the live fingerprint and the [decisions made
here](#decisions-made-since-the-report) are module-level state, not a Pinia store:
the host does not share its Pinia instance with bundles, and one report renders
at a time. The shell resets `generating` on mount and on unmount.

A run is single-flight. The shell sets `generating` before any `await`, calls
`runAnalysis`, and emits `update:content` so that the host fetches the document
again. A changed `generatedAt` is the sign that the new report has landed. The
shell then reads the live fingerprint **before** it releases `generating`, so no
false "stale" shows in between. If the new document does not come within five
seconds, it releases `generating` by itself. A failed run leaves the stored
report as it was, and the shell says so.

[`ReportHeader.vue`](../../../modules/dethernety-threat-report/frontend/components/ReportHeader.vue)
shows when the report was drawn from the model, whether the model changed since,
**Recreate**, **Export**, and under them [what the report could not
see](#what-the-report-could-not-see). Before the first report,
[`FirstReport.vue`](../../../modules/dethernety-threat-report/frontend/components/FirstReport.vue)
stands in for the tabs: what the report will tell, **Generate the report**, and
what in the model makes it tell more.

### Decisions made since the report

A decision made in the report changes the live model, not the stored report. The
shell keeps such decisions in memory and lays them over the ledger, from the
result the mutation returned, so a row changes at once. While there are any:

- a line under the header says how many decisions were made here since;
- **Export** is off, because an export holds the report as it was made;
- the stored `generatedAt` and fingerprint stay as they are.

The overlay outlives the component, so a trip to the editor and back does not seem
to lose what was saved. It belongs to one report: `keepEditsOf` drops it when
another report is opened, or when this one is made again, since that holds the
decisions.

### Navigation

[`reportNavigation.js`](../../../modules/dethernety-threat-report/frontend/lib/reportNavigation.js)
holds the navigation as pure transitions over three fields; the shell holds the
state.

| Field | Meaning |
|---|---|
| `activeView` | The tab: `posture`, `residual`, `reachability`, `boundary` or `coverage`, shown as **Start here**, **Exposures**, **Routes**, **Zone rules** and **Techniques** |
| `trail` | The ids of the open elements, the last one on top |
| `from` | The state that was left when a tab was reached from an open element, and that tab's own earlier state; else `null` |

```mermaid
stateDiagram-v2
  Tab: A tab, no element open
  Element: A tab with elements open over it
  Reached: A tab reached from an element

  [*] --> Tab
  Tab --> Tab: setView, goOn
  Tab --> Element: openElement
  Element --> Element: openElement, backElement
  Element --> Tab: closeElements, backElement on the first
  Element --> Reached: goOn, keeps the way back
  Reached --> Element: returnToElement, openElement
  Reached --> Tab: setView, goOn
```

An element opens in a window **over** the tab, so the tab stays as it was. When a
link in the window leads to another tab, **Back to …** beside the tabs returns to
that element with its trail, and gives the tab its earlier state back.

Each tab except **Start here** has a state object made by its library
(`newExposuresState`, `newRoutesState`, `newZonesState`, `newTechniquesState`):
filters, grouping, choices and the selected row. The shell keeps all four, so a
change of tab loses nothing.

Components do not change tabs themselves. They emit an **intent**, and the
shell's `onNavigate` carries it out:

| Intent | Goes to |
|---|---|
| `exposures` | **Exposures**, all of them |
| `jewels` | **Routes**, to the crown jewels from outside |
| `rules` | **Zone rules**, the data flows |
| `place` | **Exposures** of a place or a route, by element |
| `exposure` | **Exposures** of one element, with that exposure selected |
| `technique` | **Exposures** that name one technique, or none |
| `routes` | **Routes**, from one component |
| `toTechnique` | **Techniques**, with that technique selected |
| `zoneRule` | **Zone rules**, with that flow selected |

Each starts the target tab from a fresh state, so no earlier filter hides what was
asked for.

**To the editor and back.** "Open in editor" goes to the model's data flow editor
with the element and one of its settings tabs, and a `back` link to the report.
On the way back every tab is as it was left: `leaveWith` keeps the state of all five,
and `comeBack` gives it back once, to the same analysis. The link itself names the
tab, what was selected on it (not on **Routes**), and the
element that was open. After a reload of the page only these are restored.

**To another analysis.** The host page can keep the component when it goes to
another analysis. The shell then starts every tab afresh and reads the live data of
the new model, so nothing of the one before is shown with it.

---

## The tabs

**Exposures**, **Routes**, **Zone rules** and **Techniques** are built alike: a
table, and beside it the details of the selected row. The arrow keys move through
the table. An element's name leads to its [window](#the-element-window).

### Start here

[`StartHere.vue`](../../../modules/dethernety-threat-report/frontend/components/StartHere.vue)
opens with four statements on where the model stands: the open exposures, how many
are not reviewed and how many decisions are due again; whether a crown jewel can be
reached from outside; the broken zone rules; and how many elements have a control
recorded, with those where a "Compensating Control" decision has no control behind
it. They stay separate; nothing sums them up.

Under them are the **places to look at first**, from `computeStartHere`. A
**place** is one component with the data flows into it and those it sends to an
external entity. So each open exposure on a component or a flow is counted at
one place. What is at no place is counted in a line of its own: boundaries, data
items, external entities and the flows between them, and elements the model graph
had to leave out.

| Group | A place is in it when |
|---|---|
| **Outside comes straight in here** | An external entity has a drawn flow into it |
| **Between the outside and a crown jewel** | It is a crown jewel, or lies between the external entities and one |
| **Everywhere else** | Neither holds |

A place is in one of the first two groups only when it has an open critical or
high exposure, or a flow that breaks a zone rule. Within a group, places with
broken zone rules come first, then those with more **different** critical, then
high, exposures. The order is that of the drawing, never a likelihood, and no
place has a rank or a score. Each place says why it is there and what to do next
(`placeWhy`, `placeNext`). That every route from outside passes a place comes from
`waysToJewels`, and is said of drawn routes only when drawn flows alone lead there.

A click on a place shows it on the map beside the list. Its name also opens the
[element window](#the-element-window), and a broken rule leads to its flow in **Zone
rules**, where what mends it stands.

The tab ends with what the report cannot see.

### Exposures

[`ExposuresView.vue`](../../../modules/dethernety-threat-report/frontend/components/ExposuresView.vue)
lists every exposure of the ledger, from `exposureRows`: the open ones first,
then those that were set aside, muted and never dropped. They can be grouped **by
exposure**, where a name is read once and opens to the elements it is on, or **by
element**.

- **Filters.** Search, severity, status, kind of element, "Toward a crown jewel"
  and "No control recorded" all apply together. Each choice shows its count under
  the other filters. A place, a route or a technique that another tab pointed at
  shows as a chip that can be removed.
- **Status.** *Review again* when the platform marked the decision stale, else
  *Not reviewed* or *Confirmed* for an open exposure, and *Set aside* for a
  disposed one.
- **Severity** sorts the list. An exposure without a score reads "No score",
  never "Low".
- **Length.** A long table is drawn in parts: a part of the groups, and a part of
  the rows of each open group, each with a button that shows more. A selected row
  is always drawn. **Routes** and **Zone rules** do the same, all three with
  `useListParts` in
  [`listParts.js`](../../../modules/dethernety-threat-report/frontend/components/listParts.js).

[`ExposureDetails.vue`](../../../modules/dethernety-threat-report/frontend/components/ExposureDetails.vue)
tells one exposure: what it is, the element it is on, the crown jewels it lies
toward, the controls on that element, who runs it, the decision, the techniques,
and general advice. All of it is from the stored report, except the techniques
and which controls are linked to them. When the element lies toward a crown jewel
only by way of an accepted inferred path, it says so. Two statements keep controls
honest: a control linked to none of the techniques is named as such, and so is a
"Compensating Control" decision on an element without any control. The advice comes with the kind of exposure, and the tab says that it
is not a control in place. An exposure about held data names the data items.

A technique's name opens the platform's
[MITRE dialog](../frontend/FRONTEND_ARCHITECTURE.md#the-mitre-dialog) through the
host's `openMitreDialog`, and the **Techniques** link beside it leads to the
technique in that tab. An older host has no `openMitreDialog`: there the name leads
to the tab. In **Techniques**, **MITRE details** opens the same dialog, and on an
older host a link to attack.mitre.org stands in its place.

### Routes

[`RoutesView.vue`](../../../modules/dethernety-threat-report/frontend/components/RoutesView.vue)
answers three questions. Each answer is a sentence and a table; beside the table
are the selected route on the map, what every route between its ends passes, and
its steps.

| Question | Logic | Rows |
|---|---|---|
| **To a crown jewel**, from every external entity or from one component | `jewelGroups`, over `waysToJewels` and `modeAReachability` | One per start that reaches the jewel, with the components every route passes. Starts with no drawn route are named under the jewel |
| **Between two components** | `betweenRows`, over `modeBRoutes` | The shortest routes, at most 25 of up to 6 steps |
| **From one component** | `fromRows`, over `blastRadius` | What it reaches, the nearest first, over all steps or one |

The two components, or the one, can be chosen from
[`ComponentPicker.vue`](../../../modules/dethernety-threat-report/frontend/components/ComponentPicker.vue),
a list indented by the model's boundaries, or by a click on the map.

The wording follows the
[basis rule](./design-principles.md#principle-6--flow-routes-never-attack-paths):

| Outcome | The tab says |
|---|---|
| Routes | How many of up to 6 steps, and that only the shortest are listed when there are more |
| The shortest is longer than 6 steps | How long it is, and which routes are listed |
| Only accepted inferred paths lead there | That no drawn flow does |
| No drawn route | That this is what the drawing shows, not proof |
| The step budget ran out | That this could not be worked out, and that it does not mean there is no route |

When the read left something out, the tab says [what could not be
read](#what-the-report-could-not-see) beside its answer.

For every route the tab also says which components a control would have to be on
to stand on all of them, and that such a control does nothing about a way that is
not drawn, or about stolen credentials.

### Zone rules

[`ZoneRulesView.vue`](../../../modules/dethernety-threat-report/frontend/components/ZoneRulesView.vue)
lists the data flows that cross a boundary, from `zoneRows`. The verdicts are
those of `zoningPolicy.js`; `zoneRules.js` sorts them into what a person has to
do:

| Group | Verdict | Shown |
|---|---|---|
| **Breaks a rule** | `violation` | First |
| **Worth a check** | `warning`, `advisory` | Next |
| **Other flows that cross a boundary** | `allowed`, or none | Folded under the others, with their count; never called good |

Flows with the same reason stand together, the most frequent reason first. The
details say what the rules say (`reasonOf`), what mends it, what the flow
carries and which boundaries it crosses. An approved channel is offered only
where the rules ask for one: it does not allow a crossing the rules forbid
outright.

Two more lists show when they hold something: **Approved channels** that the
rules do not allow or that no drawn flow uses, and **Zone settings**, the notes
on how zones are set. The tab says that the rules judge the drawing and do not
prove what a network lets through. `zoneFlags` says what the numbers leave out:
flows with unclassified data, nesting that could not be followed, accepted inferred
paths that were not judged, and external entities that stand in an inner zone, which
the rules read as part of the operator's own system.

**A report without zones judges nothing.** When the snapshot holds no zone for any
boundary (`zonesKnown` is false), every flow would look allowed. So the tab, **Start
here** and the printed report say that this is not known, and list no flows.

### Techniques

[`TechniquesView.vue`](../../../modules/dethernety-threat-report/frontend/components/TechniquesView.vue)
lists the attack techniques the open exposures name, from `techniqueRows`: the
coverage facts joined to the ledger by exposure id.

What is recorded against a technique is judged **element by element**, because a
control only counts where it stands. A technique is as well off as its worst
element:

| State | Meaning |
|---|---|
| **Nothing is recorded against it** | No element has a linked control |
| **Recorded on some elements only** | At least one element has none |
| **Only a loose link** | At least one element has only a link inferred through MITRE D3FEND |
| **Can be noticed, not prevented** | At least one element has only a detecting link |
| **Meant to be prevented on each element** | Every element has a preventing link that is not a loose one |
| **On data items only: not judged** | What protects data usually stands on the elements that hold it |

The table can be grouped by this state, by tactic in ATT&CK's own order, or by
what helps: ATT&CK's mitigations, by how many of these techniques each is meant to
help against. The last needs ATT&CK's notes, and is a count, not an order of risk.
"Do Not Mitigate" (`M1055`) is left out, since it is no help. A technique for which
ATT&CK lists no mitigation, and one ATT&CK could not be read on, stand in groups of
their own.

What the table does not hold is said above it: open exposures that name no
technique, those set aside, those of accepted inferred paths, and those added
since. A control linked to none of the techniques is named too. No percentage and
no single "covered" count is given.

---

## The element window

[`ElementWindow.vue`](../../../modules/dethernety-threat-report/frontend/components/ElementWindow.vue)
shows one component, data flow, boundary or data item, from
`computeComponentProfile`.

- **At the left**, what it is and what it is connected to: its class; the way to
  its routes; the zone rule it breaks; its data flows or its two ends; the data it
  holds or carries, or for a data item where it is; a boundary's zone, business
  functions, planes and approved channels; what stands in a boundary; the
  boundaries around it; its controls; and who runs it.
- **At the right**, where it is on the map, its open exposures, and those set
  aside.

Each name leads on to that element. **Back** goes to the one before. The window
decides nothing: an exposure opens in **Exposures**.

An element's controls are its own. None is credited to the data it holds, and
none of the data's to the element. An element the report does not hold says so.

---

## The map

[`PlaceMap.vue`](../../../modules/dethernety-threat-report/frontend/components/PlaceMap.vue)
draws a place, a flow, a route or an element on the model's own layout. **Start
here**, **Routes**, **Zone rules** and the element window share it.

- `modelLayout` turns the stored positions, which are relative to the parent
  boundary, into absolute ones. The walk up the parents stops at a loop.
- The model's own outermost boundary is not drawn (`drawnBoundaries`), as in the
  editor.
- What is selected is drawn strong and named; the rest is faint. A flow that
  breaks a zone rule is dashed.
- The component nearest to the pointer shows its name and its boundary.
- **Enlarge the map** opens the same map in a window that zooms and moves. More
  names appear as there is room; with more than 200 components in view, only the
  selected ones are named.
- In **Routes**, a click chooses the component, in the enlarged map too.

---

## What the report could not see

The flags stand in the header, over every tab, so that they are read before any
number. The printed report puts them before its first number, and the data export
carries them as `completenessFlags`. All come from `computeCompletenessFlags`:

| Key | Severity | When |
|---|---|---|
| `no-boundaries` | `warning` | The model has components but no boundaries |
| `no-zones` | `warning` | The report holds no zones, so it cannot say which flows break the zone rules |
| `between-unknown` | `warning` | A crown jewel can be reached, but which elements lie between it and the outside could not be worked out |
| `under-analyzed-high-value` | `warning` | A crown jewel, or a data item with a sensitivity other than `PUBLIC`, has no exposure recorded: a gap in the model, not an all-clear |
| `orphan-components` | `warning` | Components stand in no boundary, in a model that has some |
| `read-gaps-unrecorded` | `info` | The report is from before 2.6.0, which did not record what it could not read |
| `read-dropped-flows` | `warning` | Flows were left out: each needs exactly one source and one target, two different components |
| `read-unroutable-flows` | `warning` | In a report from before 2.6.0, flows that do not join two different components |
| `read-dropped-elements` | `warning` | Elements were left out because of a missing or malformed id |
| `read-boundary-depth` | `warning` | Boundaries nest deeper than the 50 levels the read follows; the count is of the first level left out |
| `read-multi-parent` | `info` | Elements stand in several boundaries; nothing is lost, and a fixed rule places each |

The `read-*` flags come from the stored
[`modelGraph.readGaps`](./data-model.md#read-gaps), through `completenessOf`. The
routes, the zone rules and who runs an element are worked out over the model
graph and lose what it lost; the exposures are read for every element.

`routeGapNote` gives the sentence that the answers in **Routes** and in the printed
report carry when flows, elements or boundaries were left out: they may be
incomplete.

---

## The routes engine

`reachability.js` computes with `dt-core`'s **graph-routes engine**
(`@dethernety/dt-core/graph-routes`), the engine the graph tools answer with. It
is bundled into the report and runs in the browser. Its semantics — routes, hops,
outcomes, choke points, ceilings — are documented once, in the graph tools
[query contract](../dethernety-graph-tools/query-contract.md). This section covers
how the report uses it.

A report runs the engine copy it was built with, while the graph tools module and
the report's backend load the platform's `dt-core` at run time. After a platform
upgrade that changes the engine, a report that was not rebuilt can differ from the
module's answers (see its
[known limits](../dethernety-graph-tools/README.md#known-limits)).

```mermaid
flowchart LR
    MG["stored modelGraph"] --> RG["routeGraphOf<br/>(src/route-graph.ts)"]
    RG --> P["engine: project"]
    P --> E["engine queries<br/>reach · routes · dominators"]
    L["ledger"] --> V
    E --> V["reachability.js<br/>posture · names · view models"]
    V --> OUT["Start here · Exposures · Routes<br/>element window · exports"]
```

| Function | Answers |
|---|---|
| `modeAReachability` | Which crown jewels can be reached from the external entities, or from one component; how far; and which elements lie between |
| `waysToJewels` | The way from **each** external entity to **each** crown jewel: whether there is one, whether drawn flows alone lead there, the shortest, and the components every route passes. One dominator tree per start |
| `outsideReach` | Both of the above from every external entity, kept for the last report asked about, since several tabs ask |
| `modeBRoutes` | The shortest routes between two components |
| `chokePoints` | What every route between two components passes, and what an inferred path goes around |
| `blastRadius` | What one component reaches |
| `annotateRoute` | One route step by step, with the exposures, data and boundaries on it |

**Bounds.**

| Bound | Value | Where |
|---|---|---|
| Steps of a listed route | 6 | `DEFAULT_MAX_HOPS` |
| Routes listed between two components | 25 | `DEFAULT_MAX_ROUTES` |
| Step budget of one computation | 5,000,000 | `REPORT_STEP_BUDGET` |

- **Routes are component paths.** Parallel flows between two components are one
  step, which lists up to three flows and counts the rest. Routes are ordered by
  their number of steps and then by component ids, never by names.
- **A drawn route comes first.** Where one is as short as the shortest over every
  edge, it is the one shown, so a route is not marked as inferred without need.
- **Choke points are complete.** They come from dominator trees, not from the
  listed routes.
- **"Between", not "on".** `betweenOf` gives the components the starts reach
  without passing the target and that reach the target without passing a start.
  That is a little more than "on a route", so the report says that an element
  *lies between* the outside and a crown jewel.
- **An unfinished computation claims nothing.** When the budget runs out, the
  result says so: `outcome: 'not_computed'` or `computed: false`, never "no
  route".
- **Two budgets for the crown jewels.** `modeAReachability` works out which jewels
  are reached, and how far, under one budget, and what lies between under another.
  When only the second runs out, `postureComputed` is `false`: the jewels and
  steps stand, the counts on the way are `null`, and the map from elements to
  jewels (`routeElementToJewels`) is empty.

[`reachability-perf.test.js`](../../../modules/dethernety-threat-report/frontend/__tests__/reachability-perf.test.js)
holds each computation within its budget, and within a time bound, on a model at
the read caps. **Known limit:** what lies between costs jewels × the part of the
model between, so in a very large model with many crown jewels the second budget
can run out.

---

## Hidden edges in the report

A **hidden edge** is an inferred attack path an operator accepted, recorded as a
flow whose class is in the category `Hidden Edge`; the snapshot marks it with
[`hiddenEdge`](./data-model.md#hidden-edge-flows-and-set-apart-findings). The
interface calls it an **accepted inferred path**. The report applies the platform's
[hidden-edges analysis contract](../dethernety-hidden-edges/analysis-contract.md):
routes include it and say so, checks of the drawn model leave it out and count it,
and its own findings are set apart from every total.

- `isHiddenEdgeFlow(flow)` is true for any truthy `hiddenEdge`. A flow without the
  field is an ordinary flow.
- `markSetApart(ledger, modelGraph)` marks a finding `setApart` when its category
  is `Inferred Path` **and** its element is a hidden-edge flow. The shell applies
  it once; each engine applies it again over its own inputs.

| Surface | Hidden-edge flows | Set-apart findings |
|---|---|---|
| **Start here** | Never a way in from outside. The statement on the crown jewels says when one is reached only over such a path | In no count |
| **Exposures** | An element that lies toward a crown jewel only by way of one says so | Not listed; counted in one line |
| **Routes** | Part of the routes, and marked "accepted inferred path"; the step over one tells its tier and the privilege it grants | Never raise the exposures on a route |
| **Zone rules** | Never a crossing, never judged; named in one line | Never raise the exposures on a flow or a boundary |
| **Techniques** | An ordinary exposure on one is listed like any other | Counted under "Not here" |
| **Element window** | Marked beside the neighbour it leads to, and as in **Exposures** | Not listed; counted in one line |
| **Printed report** | As in the tabs | As in the tabs |
| **Data export** | Named and counted, see [The data export](#the-data-export) | `provenance.counts.inferredPathSetApart` and `coverage.offGrid.inferredPathSetApart` |

A step is inferred only when inferred edges alone cover it; a drawn flow beside
one makes it a drawn step. When every route would pass a component but an accepted
inferred path goes around it, `chokePoints` returns it in `bypassedChokePoints`
with the exact route around it, and **Routes** names the path. The facts an edge
records (its tier and the privilege it grants) are told on the step, in the element window, and in both exports.

---

## Decisions

The module owns no write path. The exposure details offer the actions that
`actionsFor` finds fitting, and the shell passes each to a host service that runs
the same mutation as the platform's own Exposures tab:

| Exposure | Actions |
|---|---|
| Added by a person | **Delete**, **Add issue**, **Add risk** |
| Raised by the platform, decision marked stale | **Review**, **Add issue**, **Add risk** |
| Not reviewed | **Affirm**, **Dispose**, **Customize**, **Add issue**, **Add risk** |
| Confirmed | **Add note**, **Customize**, **Add issue**, **Add risk** |
| Set aside | **Edit decision**, **Add issue**, **Add risk** |

An exposure about held data offers no **Customize**, because the platform makes no
editable copy of one.

**Affirm** offers an undo. **Customize** creates a copy the stored report does not
hold, so the shell also reads the live fingerprint again and the report reads
stale. **Delete** asks first.

**Add issue** and **Add risk** open the host's own dialogs, which save, and tell the
outcome, themselves. **Zone rules** has both too, on a flow that breaks a rule or is
worth a check. A rule is nothing in the model, so there both are linked to the data
flow, and the rule's words go into the issue's description and the risk's cause. The
element window has them for the element itself, and **Start here** once, under the map,
for the selected place's component. The
report fills in the cause of a risk and nothing else: what may happen, how likely
and how bad it is, and what to do about it are the person's to judge.

---

## Exports

Both exports hold the report **as it was made**, plus the coverage facts of the
moment, and both are off while there are [decisions made
since](#decisions-made-since-the-report). Both save
`threat-report-<generatedAt>` with `:` and `.` replaced by `-`.

### The printed report

[`reportHtml.js`](../../../modules/dethernety-threat-report/frontend/lib/reportHtml.js)
builds "Report to print or share (HTML)" through the platform's **report kit**.
There is no other form: without a kit of version 1 or later the export fails, and
the report says so. The kit's members and rules are in
[Dynamic Module System → Report Kit](../frontend/LLD/MODULE_SYSTEM.md#report-kit)
and [Module Interface → Report kit](../modules/DT_MODULE_INTERFACE.md#report-kit).

```mermaid
flowchart TD
    A["Export → HTML"] --> K{"report kit, version ≥ 1?"}
    K -- no --> F["the export fails, and the report says so"]
    K -- yes --> R["kit.brand() and kit.reportDetails.get(analysisId)<br/>a failed read gives none"]
    R --> B["buildKitReport<br/>the tabs' view models and sentences"]
    B --> S["kit.buildReport → kit.download"]
```

It says what the tabs say, over the same view models and with the same sentences.
What a tab folds away is written out, and each exposure is told once with all its
elements. The parts, in order: where you stand, the model, the places to look at
first, what the report cannot see, Exposures, Routes to the crown jewels, Zone
rules, Techniques, and Who runs it. The flags of
`computeCompletenessFlags` come before the first number.

- **Escaping.** Everything from the model is escaped where it is written (`e`),
  and only there.
- **Decisions** are told with what was decided, when and why, but not by whom: the
  report is made to be shared, and the platform keeps only the account id.
- **The diagram** comes from `kit.renderModelDiagram` over the **stored** model
  graph, with the crown jewels marked.
- **Style.** `reportCss` puts every rule under `.threat-report-report`, the kit's
  wrapper, so none reaches the kit's cover or footer.
- **Report details** (client, author, project, custom fields) come from the
  analysis at export time and go only to the kit's frame. The module never stores
  them, and `getDocument` never returns them, because agents read that payload.
  [`report-details-privacy.e2e.spec.ts`](../../../modules/dethernety-threat-report/test/report-details-privacy.e2e.spec.ts)
  checks this against a database.

When the coverage facts are missing, the Techniques part says why instead of being
left out.

### The data export

[`reportJson.js`](../../../modules/dethernety-threat-report/frontend/lib/reportJson.js)
builds "Data (JSON)", for a script to read. **Its field names are a contract:**
they stay when the words on the screen change.

| Key | Holds |
|---|---|
| `snapshot` | The stored report |
| `completenessFlags` | `computeCompletenessFlags`, as `{ key, label, severity }` |
| `coverage` | Counts by kind of link, and per technique its tactics, best link, function (`PREVENT`, `DETECT_ONLY` or `UNCOVERED`) and elements; `offGrid` counts what is on no technique row. `null` without readable facts |
| `reachability` | Per crown jewel the outcome, under `flowRoutes`, never "attack paths"; `null` for a model without components |
| `boundaryCrossings` | The verdicts, the crossed boundaries and the approved channels; `null` for a model without boundaries or flows |
| `provenance` | Where the data comes from, and the counts |

Unknown never reads as "none". When the crown jewels were not worked out,
`reachability.computed` is `false`. When only what lies between was not,
`postureComputed` is `false` and the fields of each reached jewel hold
`'not_computed'`. When the report holds no zones to judge by,
`boundaryCrossings.zonesKnown` is `false`, and `policy`, `conduitErrors` and each
verdict are `null`: a script that reads `policy.fails` gets no answer, never "it does
not fail". A `readGapNote` stands beside the routes when the read left
something out.

Hidden edges are in `reachability` (`inferredOnlyCount`, and per jewel
`viaInferredEdge`, `onlyViaInferredEdge`, `inferredEdgeLabel`, `inferredEdgeText`
and `inferredEdges`) and in `boundaryCrossings` (`setApartFlows`, and
`totals.hiddenEdgeFlowsSetApart`, or `hiddenEdgeFlowsSetApart` when no flow
crosses a boundary).

The `coverage` block and the **Techniques** tab read the same facts by different
rules. The block has rows for techniques on components and data flows only, takes
the best link, and counts an exposure the report does not know as open. The tab
judges boundaries too, takes the worst element, and counts such an exposure apart.

---

## Where the honesty rules live

| Rule | Where |
|---|---|
| Live means no disposition, or `AFFIRMED`; what is set aside stays listed and counted | `isLiveKind`, `aggregateLedger`, `groupRows` |
| No score reads "No score", never "low" | `scoreBand` |
| Data without a sensitivity is a gap, never low | `sensitivityLabel`, `zoneRows`, `carriedBy` |
| No total score, no percentage, no single "covered" count | `techniqueRows`, `coverageMatrix.js`, `reportJson.js` |
| A technique is as well off as its worst element; an inferred link never reads as prevention | `stateOf` and `overall` in `techniques.js` |
| What a table leaves out is counted | `apart` in `startHere.js`; the counts of `techniqueRows`; `offGrid` |
| "Not worked out" is never "no route" | `reachability.js`, `routes.js`, `jewelWords` |
| A route is called drawn only when drawn flows alone make it | `waysToJewels`, `onlyInferred`, `ROUTES.passes`, `START.passed` |
| Without zones, no flow is judged | `zonesKnown` |
| What could not be read comes before any number | `computeCompletenessFlags`, `ReportHeader.vue`, `standingHtml` in `reportHtml.js` |
| A verdict judges the drawing; a channel mends only what the rules ask one for | `zoningPolicy.js`, `mendedByChannel` |
| A missing or failed live read is named | `fetchGradedCoverage`, `fetchTechniqueNotes` |

The reasons are in [`./design-principles.md`](./design-principles.md).

---

## Related documentation

- [`./architecture.md`](./architecture.md) — system overview and the snapshot lifecycle.
- [`./backend.md`](./backend.md) — snapshot generation and persistence.
- [`./data-model.md`](./data-model.md) — the snapshot, coverage and ATT&CK-notes shapes.
- [`./design-principles.md`](./design-principles.md) — the honesty rules and their reasons.
- [Graph tools query contract](../dethernety-graph-tools/query-contract.md) — the graph-routes engine.
- [`./README.md`](./README.md) — the documentation index.
