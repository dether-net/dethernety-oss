# Threat Report — Design Principles

> Why the report is built to under-claim: the accuracy and honesty contracts behind every tab.

A security report is read for reassurance, and that is its danger. A clean-looking screen is taken as "we are safe" when the truth is often "we did not look at the risky parts" or "this cannot be judged here". The Dethernety Threat Report is built against that failure. It renders over a point-in-time snapshot of a threat model held in a Bolt/Cypher graph (Neo4j or Memgraph), and at every step it prefers an honest gap to a flattering aggregate. This document is the *why* beside the structural docs: [`./architecture.md`](./architecture.md), [`./backend.md`](./backend.md), [`./frontend.md`](./frontend.md) and [`./data-model.md`](./data-model.md) describe how the report is assembled and shaped; this one names the contracts those shapes serve, and the code that holds each one.

**What this document covers:** twelve named principles. Each states the rule, why it matters to a security reader, and how the code makes it true. It closes with a principle-to-enforcement map. The principles overlap at the edges on purpose: honesty is defended in depth, not at one point.

---

## The reader the report is calibrated for

Two people read this report. A **practitioner** wants a worklist: what is exposed, what has nothing recorded against it, what to do next. A **reviewer or auditor** wants to know whether the report can be trusted as a statement about the system and, above all, what it does *not* claim. Every principle below protects the second reader from a report that quietly promises too much, without slowing down the first.

The common stance: **the report describes the model, not the running system, and it never lets the absence of a finding read as the presence of safety.** An empty list, a crown jewel no route leads to, a flow with unclassified data: each is a statement about the model, not a clean bill of health.

---

## Principle 1 — Snapshot-faithful, with explicit staleness

**The principle.** The report shows the model as it stood when the snapshot was generated. It never shows live model data as if it were part of the snapshot, and it never presents a stale report as fresh. Staleness is detected from the model's structure, not guessed from a clock.

**Why it matters.** A report that quietly folds in live changes, or hides that the model has moved on, is worse than a stale one: the reader cannot tell which state they are looking at. The same snapshot must read the same way every time it is opened.

**How the code enforces it.** What the tabs say about the model is worked out from the persisted snapshot document (its `ledger`, `modelGraph`, `zoning` and `operation`). Three things are read live, and each is kept apart:

- **The structural fingerprint** of the model's current report-relevant content. `deriveLifecycle` compares it to the one in the snapshot and gives `fresh`, `stale`, `never` or `generating`. When the two differ, `ReportHeader.vue` says "The model changed since". It says "Up to date" only when the live fingerprint was really read; without it, nothing is claimed.
- **The graded coverage facts**, joined to the snapshot by exposure id. An exposure the snapshot does not know is counted as added since the report was made.
- **ATT&CK's own notes** on the techniques, which are the same for every model.

A decision made in the report changes the live model. It is laid over the screen at once, a line says how many such decisions there are, and exporting is off until the report is made again, so an exported report never disagrees with its own date.

The fingerprint signs disposition, score, sensitivity, data handling, controls, component types, flow classes and stand-ins, not only which elements exist. So a new decision or a re-classification turns the report stale, while a save that changes nothing does not. Every report generated before 2.6.0 on a model with components reads stale once after the upgrade; **Recreate** clears it.

---

## Principle 2 — No false aggregate

**The principle.** The report has no total risk score, no coverage percentage, and no single "Covered: N". Where it counts several things, it keeps the counts apart.

**Why it matters.** One number invites one judgment ("87% covered, good enough"). It hides distinctions that matter: a technique a control was linked to by hand and one reached through a broad inference are not the same, and averaging them makes false confidence. Security posture is not a single value.

**How the code enforces it.** `aggregateLedger` gives separate totals by score band, by who raised the exposure, by lifecycle and by disposition kind, and never a composite. Its `scoreBand` is a sort and group aid, not a verdict; a missing score is `unknown`, never `low`. **Start here** opens with four separate statements (exposures, crown jewels, zone rules, controls) and never combines them. Its places are ordered by where they sit in the drawing (`computeStartHere`), and none has a rank or a score. **Techniques** counts techniques by state and gives no percentage. The data export carries tier-segregated counts (`bucketsByTier`) and says in its caveat that no percentage and no single total is implied.

---

## Principle 3 — Dispositions are never dropped

**The principle.** An exposure that was set aside (marked Not Applicable, Risk Accepted, False Positive, and so on) never disappears. It moves to a muted part that is still listed and counted. An exposure is **live** when it has no disposition, or when its disposition is **Affirmed**: a person confirmed that it applies, which keeps it open. A decision made before the model changed is flagged for another look.

**Why it matters.** Dropping decided exposures would let a model launder its risk: accept everything, and the report turns clean. Keeping them listed preserves the audit trail: a reviewer can always see what was decided away, when and why.

**How the code enforces it.** `isLiveKind(kind)` is the one definition: `kind == null || kind === 'AFFIRMED'`. `aggregateLedger` splits each element's findings by it into `live` and `dispositioned`, and counts both. **Exposures** lists the set-aside ones last, in groups of their own; the element window and the printed report list them too, and **Techniques** counts them as "set aside". A stale decision reads "Review again".

`lifecycleStatus` adds a guard: an `AFFIRMED` finding without a recorded actor reads as not reviewed, because an unattributed confirmation is not one. One more check keeps decisions honest: a "Compensating Control" decision on an element with no control recorded is a claim with nothing behind it (`compensatingClaimNoControl`), and the exposure's details say so.

The lifecycle itself is platform behavior; see [ADR-007](../decisions/007-finding-disposition-lifecycle.md) and [ADR-010](../decisions/010-finding-affirmation-lifecycle.md).

---

## Principle 4 — Coverage is tier-segregated and function-classified

**The principle.** What is recorded against a technique is never one number. A control linked directly, a control linked through an ATT&CK mitigation, and a control linked only by an inference through D3FEND are kept apart. Preventing and noticing are kept apart too: a technique that is seen but not stopped says so.

**Why it matters.** "Covered" can mean very different things. A control its author linked to a technique is not the same as a control that merely touches a shared artifact. Blending them makes confidence the model does not support. And a control that only watches an attack must never read as prevention.

**How the code enforces it.** `techniques.js` judges each element by itself, because a control only counts where it stands:

- `stateOf` gives an element *nothing*, *a loose link*, *can be noticed* or *meant to be prevented*. A D3FEND link alone is a loose link, whatever it claims to do.
- `overall` takes the **worst** element for the technique as a whole. When some elements have nothing, the technique reads "Recorded on some elements only".

The words stay careful: a control is "meant to" prevent a technique, and the tab says that a link does not prove that the control works.

The data export keeps the raw tiers. `reduceTiers` in `coverageMatrix.js` reduces a technique to its best tier and `PREVENT`, `DETECT_ONLY` or `UNCOVERED`, and treats any covered technique without a preventing link as `DETECT_ONLY`.

---

## Principle 5 — Off-grid accounting: never a green grid by omission

**The principle.** What a view cannot place or judge is counted and said, never left out in silence. This covers open exposures that name no technique, exposures on data items, exposures set aside or added since, and exposures that belong to no place on **Start here**.

**Why it matters.** The cheapest way to fake an all-clear is to leave the risky parts off the chart. An exposure without a technique is *unknown*, not *good*. A control can stand on a data item, but most models put data protection on the elements that hold the data, so judging data items would invent a gap that stays open however well the holders are defended.

**How the code enforces it.**

- `techniqueRows` counts what it does not list (`unmapped`, `aside`, `inferred`, `newer`), and **Techniques** shows the counts above the table. A technique found only on data items is listed as "not judged". When no exposure names a technique, the tab says that this is what is recorded, not proof.
- `computeStartHere` counts the open exposures that stand at no place (`apart`), so the sums stay whole.
- `buildCoverageView` does the same for the data export (`offGrid`), and names the element classes that have no control anywhere in the model (`structuralGaps`).
- A missing coverage module, or one that is too old, is named as the reason. The tab never shows an empty or all-clear table in its place.

---

## Principle 6 — Flow routes, never attack paths

**The principle.** This is the **basis rule** the wording on routes rests on. The report shows **flow routes** through the drawn model and the exposures on them, never "attack paths". Each of its words follows from that:

- **A number of steps is proximity**, never effort or likelihood.
- **Route order is not likelihood.** Routes are ordered by their number of steps and then by component ids, nothing else.
- **No route is never "segmented" or "safe".** Where no drawn flow leads, the report says that this is what the drawing shows, not proof.
- **Too long and not worked out are never "no route".** When routes exist but are longer than the cap, the report gives the shortest length. A computation the step budget stopped claims nothing.
- **What every route passes is about drawn routes only**, not flows that are not drawn, shared credentials, or movement outside flows. That nothing is on every route does not mean the model is well segmented.

It does not model credential reuse or token theft, except as an inferred path an operator accepted, which is marked on the route that uses it.

**Why it matters.** Calling a route an "attack path" implies that the tool reasons about exploitability, which it does not. The most dangerous misread is the opposite one: taking a crown jewel that no route leads to as *protected*. A missing flow is far more often an incomplete model than a real gap in the network, and calling it "safe" would turn the report's biggest blind spot into its most reassuring claim.

**How the code enforces it.** The traversal is `dt-core`'s graph-routes engine. Its outcomes are apart by construction: `route`, `beyond_max_hops` (with `shortestHops`), `no_route` and `not_computed`, each taken from the exact shortest distance, never from a listing (see the [query contract, *Outcomes*](../dethernety-graph-tools/query-contract.md#outcomes)). `reachability.js` passes them on: `modeBRoutes` and `chokePoints` return `not_computed`, and `modeAReachability`, `waysToJewels` and `blastRadius` return `computed: false`. **Routes** has a sentence of its own for each, and `jewelWords` does the same for **Start here** and the printed report. `modeAReachability` works out what lies between under a budget of its own: when only that one runs out, it returns `postureComputed: false` with `null` counts, a flag in the header says that nothing is known on it, and the data export writes `'not_computed'`, never "none". The components every route passes come from dominator trees, so they are complete even when the list of routes is cut.

---

## Principle 7 — Structural, not trust-based

**The principle.** Which boundaries a flow crosses is derived from boundary nesting alone (`EXIT` and `ENTER`). Where outside comes in is derived from external entities, or from a component a person chooses. Neither comes from an *inferred* trust gradient, and nothing ranks on a boundary's numeric trust level. What does rank the crossing flows is the verdict of the **declared** zones, which the operator set (see Principle 12). Unclassified data is a gap in the model, never low sensitivity.

**Why it matters.** Ranking by a trust level the model does not hold would give a confident order built on nothing. A declared zone is a fact the operator stated, so ranking on its verdict is honest. And reading unclassified data as "low" hides the riskiest case of all: sensitive data moving across a boundary that nobody has classified yet.

**How the code enforces it.** In `boundaryCrossings.js`, a crossing is the symmetric difference of the two ends' boundary stacks (`makeStackResolver`): containment, nothing else. `flowRankKey` leads with the verdict, then takes the sensitivity carried, the exposures on the flow and on the crossed boundaries, and missing controls. `zoneRows` then puts the flows into three groups by verdict and keeps those with the same reason together. In `SENSITIVITY_RANK` a missing level ranks 0, and `sensitivityLabel` calls it "unknown". A flow with unclassified data reads "Not classified", and the tab counts such flows. Nesting that could not be followed is said too.

---

## Principle 8 — No silent green: scope honesty surfaced first

**The principle.** What the report could not see is said before any reassuring number.

**Why it matters.** Reading order is part of honesty. A reviewer who reads "0 critical" before learning that the crown jewels have no exposure recorded at all already has a false impression.

**How the code enforces it.** `completenessFlags.js` works out the flags over the whole model. `ReportHeader.vue` shows them over every tab, the printed report puts them before its first number, and the data export has them at the top level. Two kinds are central:

- **Valuable but unexplored.** A crown jewel, or a data item classified as more than public, without a single exposure is named: "a gap in the model and not an all-clear".
- **What the read left out** (`readGapFlags`): malformed flows and elements, boundaries deeper than 50 levels, elements in several boundaries. The routes, the zone rules and who runs an element are worked out over what the read kept, and would otherwise present a part of the model as the whole.

Further flags tell of a model without boundaries, a report without zones, components that stand in no boundary, and elements toward a crown jewel that could not be worked out. All of them are in [frontend.md](./frontend.md#what-the-report-could-not-see). A route answer that finds nothing repeats, beside itself, what could not be read (`routeGapNote`).

---

## Principle 9 — Controls are context, not coverage

**The principle.** A control on an element is shown as what is recorded there, never as a claim that the element is covered.

**Why it matters.** A control is evidence of effort, not proof that it helps against this exposure. Reading "has a control" as "is covered" is what lets a model look defended while its exposures stay open.

**How the code enforces it.** The exposure details list the controls of the element and claim nothing about them. `mismatchByElement` finds the controls linked to none of the techniques of their element's exposures, and the details say to check whether they help here. **Techniques** names the controls linked to none of its techniques and says that they do not count there. A control that only detects still counts as linked, so a real control is never called a mismatch; whether it prevents or notices is told by the technique's state. **Start here** says how many elements have a control recorded and, when they are few, that controls may be missing or may not be in the model yet. The general advice on an exposure and ATT&CK's mitigations both carry a line saying that they are not controls in place.

---

## Principle 10 — One encoding legend (visual discipline)

**The principle.** What a person must know about the model is said in words. Color only adds to the words, to ask for attention: the two worst severities have one, and so has what is broken, stale or doubtful. What is recorded against a technique never has one. (Links and the selected row use the app's accent color, which says nothing about the model.)

**Why it matters.** When green, shades, glyphs and tints all compete to mean different things, a reader guesses. A colored "covered" would be a claim the report does not make. Words also survive a printer and a reader who does not see the difference between two colors.

**How the code enforces it.** `severityWord.js` always writes the severity and colors only `critical` and `high`. The states of a technique are words ("Nothing", "On 2 of 5", "Loose link", "Notices it", "Prevents it") in the ordinary text color. The warning color marks broken zone rules, decisions to look at again, stale reports and completeness warnings, always beside words. On the map, a flow that breaks a rule is dashed as well as colored. The decision buttons of an exposure look alike, so the report leans toward none; only **Review**, for a decision that is due again, stands out. Nothing in the report is green.

---

## Principle 11 — A pure, testable honesty layer

**The principle.** The rules live in pure, unit-tested libraries, not in view components, and the words live apart from both. The components show; the libraries decide.

**Why it matters.** A rule that lives in markup cannot be checked and drifts with every change of the screen. In a pure function it becomes a test case: "what was set aside is not in the open list but is counted", "an inferred link never reads as prevention", "a stopped computation is not 'no route'".

**How the code enforces it.** Every rule above is a function in `frontend/lib/` over plain snapshot data: no Vue, no network, no Cypher. The sentences are in `strings.js`, and `reportWords.js` picks them for the tabs and the printed report alike. The route engine is `dt-core`'s, run in the browser over the snapshot, so its results do not depend on a database's traversal; ties are broken by id, never by name. A step budget bounds each computation, and `reachability-perf.test.js` holds them within it on a model at the read caps. The backend follows the same discipline, with application-side hashing and scalar-only queries, so the report rests on the same snapshot on either supported database (see [`./backend.md`](./backend.md)).

---

## Principle 12 — Declared zones are authoritative; a cross-zone link is a policy question, not a re-classification

**The principle.** Trust zones, with their planes, domains and approved channels (conduits), are the **operator's declared** classification of the model. The report reads them; it never recomputes or overrides them. When a flow crosses between zones in a way the rules do not allow, that is a **verdict to flag** ("the model as drawn encodes an illegal crossing"), **not** a reason to re-classify either end. An approved channel is *declared intent*: it records that a channel was approved, never that it was built or that isolation was checked. And the report shows the **declared effective zone**, never the engine's separate topological *proposal*.

**Why it matters.** A report that silently "corrects" a boundary's zone would launder the operator's own statement and hide the very thing worth seeing: a link the declared design forbids. The honest move is to name it and leave the declaration standing, so that the operator mends the model or decides on the exception. Reading a channel as *enforcement* would be the same over-claim in another place.

**How the code enforces it.** The snapshot's zone map is the declared effective zone from `dt-core`'s `resolveEffectiveZone` (`declared`, `inherited` or `default`), **not** the `determineZoneTier` proposal, which the report never calls (see [`./backend.md`](./backend.md#declared-effective-zones-not-the-topological-proposal)). Over that map, `evaluateDataFlowPolicy` in `zoningPolicy.js` returns a verdict per crossing flow and changes no zone. A channel counts only where the rules ask for one. A channel over a crossing the rules forbid is itself listed as an error, and one that no drawn flow uses is listed for review. **Zone rules** says that the rules judge the drawing and do not prove what a network lets through. A snapshot that holds no zones judges no flow (`zonesKnown`): its flows would all look allowed. The element window tells whether a boundary's zone was set on it, taken over from one around it, or read as Internal because none is set.

---

## Principle-to-enforcement map

| Principle | Where it shows | Enforcing code |
|---|---|---|
| 1 — Snapshot-faithful, explicit staleness | Header, exports | `deriveLifecycle`, `ReportHeader.vue`; the overlay of decisions and the export gate in `ThreatReportShell.vue`; `newer` in `techniqueRows` |
| 2 — No false aggregate | Start here, Techniques, exports | `aggregateLedger` (separate totals), `computeStartHere`, `bucketsByTier` |
| 3 — Dispositions never dropped | Exposures, element window, exports | `isLiveKind`, `lifecycleStatus`, `aggregateLedger`, `groupRows`, `compensatingClaimNoControl` |
| 4 — Tier-segregated, function-classified coverage | Techniques, data export | `stateOf`, `overall` (`techniques.js`); `reduceTiers`, `TIER_RANK` (`coverageMatrix.js`) |
| 5 — Off-grid accounting | Techniques, Start here, data export | the counts of `techniqueRows`; `apart` in `computeStartHere`; `offGrid`, `structuralGaps` in `buildCoverageView`; the states of `fetchGradedCoverage` |
| 6 — Flow routes, never attack paths (the basis rule) | Routes, Start here, exports | graph-routes outcomes; `modeBRoutes`, `chokePoints`, `waysToJewels`, `modeAReachability` (`computed`, `postureComputed`), `blastRadius`; `jewelWords` |
| 7 — Structural, not trust-based | Zone rules, Routes | `makeStackResolver`, `flowRankKey`, `SENSITIVITY_RANK`, `zoneRows`; external entities or a chosen component as starts |
| 8 — No silent green, scope first | Header, exports | `computeCompletenessFlags`, `readGapFlags`, `routeGapNote` |
| 9 — Controls are context, not coverage | Exposures, Techniques, Start here | `mismatchByElement`, `unlinkedControls`, `START.controls` |
| 10 — One encoding legend | All tabs | `severityWord.js`, `TECHNIQUES.against`, `PlaceMap.vue`, `ExposureDetails.vue` |
| 11 — Pure, testable honesty layer | All | `frontend/lib/*.js`; the step-budgeted graph-routes engine |
| 12 — Declared zones authoritative; cross-zone link is a policy question | Zone rules, element window | `resolveEffectiveZone` (not `determineZoneTier`); `evaluateDataFlowPolicy`; `channelRows`, `zoneNotes` |

---

## Related documentation

| Document | Description |
|---|---|
| [`./README.md`](./README.md) | Threat Report documentation index |
| [`./architecture.md`](./architecture.md) | System overview and the snapshot lifecycle at a glance |
| [`./backend.md`](./backend.md) | How the snapshot is gathered and served |
| [`./frontend.md`](./frontend.md) | How the tabs work over the snapshot |
| [`./data-model.md`](./data-model.md) | Snapshot and coverage payload contracts (field-level) |
| [Graph tools query contract](../dethernety-graph-tools/query-contract.md) | The graph-routes engine's outcomes, routes and choke points that Principle 6 rests on |
| [ADR-007: Finding disposition lifecycle](../decisions/007-finding-disposition-lifecycle.md) | The platform disposition model the open and set-aside split builds on |
| [ADR-010: Finding affirmation lifecycle](../decisions/010-finding-affirmation-lifecycle.md) | Why an affirmed finding stays live |
| [ADR-008: Embedding-based MITRE technique matching](../decisions/008-embedding-technique-matching.md) | How exposures acquire the technique mappings coverage joins on |
| [Platform Architecture](../README.md) | Graph-native platform overview |
